// flight.js — the flight model. A deliberately honest arcade simulation: throttle and
// drag set the speed, pitch trades speed for height, lift fails below the stall, banking
// turns the aircraft, wind and gusts push it around, fuel burns, and the ground is
// unforgiving. stepFlight advances one fixed timestep and reports events (touchdown,
// crash, stall onset) for the game layer to score.

import { clamp, lerp, wrapAngle, DEG } from './util.js';
import { terrainHeight, groundHeight, onRunway, isWater, WATER_LEVEL, RUNWAY } from './world.js';

export const GRAVITY = 9.81;

/** Fresh flight state. start: 'runway' (parked, engine idling) or 'air' (already flying). */
export function createFlight(stats, start, spawn) {
  const onRunwayStart = start === 'runway';
  return {
    x: spawn.x, y: spawn.y, z: spawn.z,
    heading: spawn.heading || 0, // radians, 0 = north, clockwise
    pitch: 0, // radians, positive = nose up
    roll: 0, // radians, positive = banked right
    speed: onRunwayStart ? 0 : (spawn.speed || 42),
    vy: 0,
    throttle: onRunwayStart ? 0 : 0.72,
    fuel: 1, // fraction of tank
    damage: 0, // 0..1 of armor
    gearDown: true,
    flaps: 0, // 0, 1, 2 stages
    onGround: onRunwayStart,
    stalled: false,
    engineOut: false,
    propAngle: 0,
    time: 0,
    maxAltitude: spawn.y,
    maxSpeed: 0,
    distanceFlown: 0,
    touchdownSink: 0,
    landed: false, // came to a stop on a surface after being airborne
    crashed: false,
    crashReason: '',
    stats,
  };
}

/** Stall speed right now, lowered by flaps, raised in a steep bank (load factor). */
export function currentStallSpeed(flight) {
  const flapFactor = [1, 0.88, 0.78][flight.flaps];
  const loadFactor = 1 / Math.max(0.45, Math.cos(flight.roll));
  return flight.stats.stall * flapFactor * Math.sqrt(loadFactor);
}

/**
 * Advance the simulation by dt seconds.
 * input: { pitch, roll, yaw } each -1..1, throttleDelta, brake boolean.
 * env: { windX, windZ, gust } — wind vector in m/s and turbulence strength.
 * Returns an events object: { touchdown, crash, stallStart, scrape, splash }.
 */
export function stepFlight(flight, input, dt, env) {
  const events = {};
  const stats = flight.stats;
  flight.time += dt;
  flight.propAngle += dt * (4 + flight.throttle * 46) * (flight.engineOut ? 0.12 : 1);

  // ---- throttle & fuel -------------------------------------------------
  flight.throttle = clamp(flight.throttle + (input.throttleDelta || 0) * dt, 0, 1);
  if (!flight.engineOut) {
    const burn = (0.25 + flight.throttle * 0.95) / (stats.fuel * 60);
    flight.fuel = Math.max(0, flight.fuel - burn * dt);
    if (flight.fuel <= 0) {
      flight.engineOut = true;
      events.engineOut = true;
    }
  }
  const thrust = flight.engineOut ? 0 : flight.throttle;

  // ---- attitude control ------------------------------------------------
  const controlAuthority = flight.onGround
    ? clamp(flight.speed / (stats.stall * 1.15), 0, 1)
    : clamp(flight.speed / (stats.stall * 1.6), 0.25, 1);
  const pitchRate = 0.62 * stats.agility * controlAuthority;
  const rollRate = 1.6 * stats.agility * controlAuthority;
  flight.pitch = clamp(flight.pitch + input.pitch * pitchRate * dt, -0.95, 0.8);
  flight.roll = clamp(flight.roll + input.roll * rollRate * dt, -1.25, 1.25);
  // Dihedral stability: the wings slowly level themselves when hands are off.
  if (Math.abs(input.roll) < 0.05 && !flight.onGround) {
    flight.roll = lerp(flight.roll, 0, dt * 0.55 * stats.agility);
  }
  if (Math.abs(input.pitch) < 0.05 && !flight.onGround && !flight.stalled) {
    flight.pitch = lerp(flight.pitch, 0.02, dt * 0.35);
  }
  flight.heading = wrapAngle(flight.heading + (input.yaw || 0) * 0.32 * controlAuthority * dt);

  // ---- stall -----------------------------------------------------------
  const stallSpeed = currentStallSpeed(flight);
  const wasStalled = flight.stalled;
  flight.stalled = !flight.onGround && flight.speed < stallSpeed;
  if (flight.stalled && !wasStalled) events.stallStart = true;
  if (flight.stalled) {
    // The nose drops on its own and the wing stops holding the aircraft up.
    flight.pitch = lerp(flight.pitch, -0.42, dt * 1.6);
    flight.roll += Math.sin(flight.time * 7.3) * dt * 0.35;
  }

  // ---- speed: thrust, drag, gravity along the flight path --------------
  // Drag is calibrated so full throttle in level flight settles near maxSpeed;
  // flaps and lowered gear add their share on top.
  const flapDrag = [0, 0.25, 0.55][flight.flaps];
  const gearDrag = flight.gearDown && !flight.onGround ? 0.2 : 0;
  const dragCoefficient = (stats.accel / (stats.maxSpeed * stats.maxSpeed)) * (1 + flapDrag + gearDrag);
  let acceleration = thrust * stats.accel
    - dragCoefficient * flight.speed * flight.speed
    - Math.sin(flight.pitch) * GRAVITY * (flight.onGround ? 0 : 1);
  if (flight.onGround) {
    acceleration -= 0.35; // rolling resistance
    if (input.brake) acceleration -= 7.5;
    if (flight.speed <= 0.01 && thrust < 0.08) acceleration = Math.min(acceleration, 0);
  }
  flight.speed = clamp(flight.speed + acceleration * dt, 0, stats.maxSpeed * 1.45);
  if (flight.onGround && flight.speed < 0.05 && thrust < 0.05) flight.speed = 0;
  flight.maxSpeed = Math.max(flight.maxSpeed, flight.speed);

  // ---- turning: banked lift curves the flight path ---------------------
  if (!flight.onGround && flight.speed > 4) {
    const turnRate = (GRAVITY * Math.tan(clamp(flight.roll, -1.1, 1.1)) / flight.speed) * stats.turn;
    flight.heading = wrapAngle(flight.heading + turnRate * dt);
  } else if (flight.onGround && flight.speed > 1) {
    // Nose-wheel steering while taxiing.
    flight.heading = wrapAngle(flight.heading + input.roll * 0.5 * dt * clamp(flight.speed / 12, 0, 1));
  }

  // ---- vertical motion --------------------------------------------------
  const liftFactor = clamp(flight.speed / (stallSpeed * 1.25), 0, 1);
  let targetVy;
  if (flight.onGround) {
    targetVy = 0;
  } else if (flight.stalled) {
    targetVy = Math.sin(flight.pitch) * flight.speed - 9 * (1 - liftFactor) - 2.5;
  } else {
    targetVy = Math.sin(flight.pitch) * flight.speed * (0.35 + 0.65 * liftFactor)
      - (1 - liftFactor) * 4.5;
  }
  flight.vy = lerp(flight.vy, targetVy, clamp(dt * 3.2, 0, 1));

  // ---- position, wind and gusts ----------------------------------------
  const forwardX = Math.sin(flight.heading);
  const forwardZ = -Math.cos(flight.heading);
  const gustPhase = flight.time * 1.7;
  const gustX = Math.sin(gustPhase * 1.31 + flight.z * 0.004) * env.gust;
  const gustZ = Math.cos(gustPhase * 1.13 + flight.x * 0.004) * env.gust;
  const gustY = Math.sin(gustPhase * 2.2 + flight.x * 0.01) * env.gust * 0.55;
  const horizontalSpeed = flight.speed * Math.cos(flight.pitch);
  const moveX = (forwardX * horizontalSpeed + env.windX + gustX) * dt;
  const moveZ = (forwardZ * horizontalSpeed + env.windZ + gustZ) * dt;
  flight.x += moveX;
  flight.z += moveZ;
  flight.distanceFlown += Math.hypot(moveX, moveZ);
  if (!flight.onGround) {
    flight.y += (flight.vy + gustY) * dt;
  }
  flight.maxAltitude = Math.max(flight.maxAltitude, flight.y);

  // Turbulence also rocks the wings in rough air.
  if (!flight.onGround && env.gust > 1.2) {
    flight.roll += Math.sin(flight.time * 5.1) * dt * env.gust * 0.045;
    flight.pitch += Math.cos(flight.time * 4.3) * dt * env.gust * 0.02;
  }

  // ---- ground contact ---------------------------------------------------
  const ground = groundHeight(flight.x, flight.z);
  const gearHeight = flight.gearDown || stats.kind === 'seaplane' ? 1.6 : 0.9;
  const bellyY = ground + gearHeight;

  if (flight.onGround) {
    flight.y = bellyY;
    flight.vy = 0;
    flight.pitch = clamp(lerp(flight.pitch, flight.speed > stats.stall * 0.92 ? flight.pitch : 0.01, dt * 4), -0.04, 0.38);
    flight.roll = lerp(flight.roll, 0, dt * 5);
    // Liftoff: enough speed and a nose-up command (or a bump of lift at high speed).
    const canLift = flight.speed > stallSpeed * 1.04 && (input.pitch > 0.25 || flight.pitch > 0.1);
    if (canLift) {
      flight.onGround = false;
      flight.landed = false;
      flight.vy = 1.2;
      flight.y = bellyY + 0.4;
      events.liftoff = true;
    }
    // Rolling off the runway onto rough grass at speed shakes the airframe.
    if (!onRunway(flight.x, flight.z) && !isWater(flight.x, flight.z) && flight.speed > 26) {
      flight.damage += dt * 0.05;
      events.scrape = true;
    }
    if (flight.speed < 0.4 && flight.time > 4 && flight.distanceFlown > 120) {
      flight.landed = true;
    }
  } else if (flight.y <= bellyY) {
    // Touchdown: judge it by sink rate, attitude, gear and surface.
    const sink = -flight.vy;
    const overWater = isWater(flight.x, flight.z) && terrainHeight(flight.x, flight.z) < WATER_LEVEL;
    const onStrip = onRunway(flight.x, flight.z);
    const gentle = sink < 3.2 && Math.abs(flight.roll) < 0.32 && flight.pitch > -0.18;
    const survivable = sink < 7.5 && Math.abs(flight.roll) < 0.7;
    flight.touchdownSink = sink;
    if (overWater && stats.kind !== 'seaplane') {
      flight.crashed = true;
      flight.crashReason = 'Ditched in the water — only the Gull seaplane can land there.';
      events.crash = true;
    } else if (!flight.gearDown && stats.kind !== 'seaplane' && !overWater) {
      if (survivable && sink < 4) {
        flight.damage += 0.55;
        flight.onGround = true;
        flight.y = bellyY;
        events.touchdown = { sink, quality: 'belly', onRunway: onStrip };
      } else {
        flight.crashed = true;
        flight.crashReason = 'Belly-first arrival with the gear up.';
        events.crash = true;
      }
    } else if (gentle || survivable) {
      const roughness = onStrip || overWater ? 0 : 0.16; // fields and meadows bite
      flight.damage += clamp((sink - 2.2) * 0.09, 0, 0.6) + roughness;
      flight.onGround = true;
      flight.y = bellyY;
      flight.vy = 0;
      flight.pitch = Math.min(flight.pitch, 0.08);
      events.touchdown = {
        sink,
        quality: sink < 1.2 && onStrip ? 'butter' : sink < 3.2 ? 'good' : 'hard',
        onRunway: onStrip,
        water: overWater,
      };
    } else {
      flight.crashed = true;
      flight.crashReason = sink >= 7.5
        ? 'Came down far too fast — flare before touchdown.'
        : 'Touched down banked over and cartwheeled.';
      events.crash = true;
    }
    if (flight.crashed) {
      flight.y = Math.max(bellyY - 0.5, ground + 0.6);
      flight.speed = 0;
    }
  }

  // Flying into a hillside counts as a crash even at a shallow angle.
  if (!flight.onGround && !flight.crashed) {
    const terrain = terrainHeight(flight.x, flight.z);
    if (flight.y < terrain + 0.7 && terrain > WATER_LEVEL) {
      flight.crashed = true;
      flight.crashReason = 'Flew straight into the hillside.';
      flight.y = terrain + 0.7;
      events.crash = true;
    }
  }

  // Overspeed stress and damage bookkeeping.
  if (flight.speed > stats.maxSpeed * 1.28) {
    flight.damage += dt * 0.08;
    events.overspeed = true;
  }
  flight.damage = clamp(flight.damage, 0, 1.4);
  if (flight.damage >= 1 && !flight.crashed) {
    flight.crashed = true;
    flight.crashReason = 'The airframe took more than it could give.';
    events.crash = true;
  }

  return events;
}

/** Altitude above the ground directly below, in metres. */
export function altitudeAgl(flight) {
  return Math.max(0, flight.y - groundHeight(flight.x, flight.z));
}

/** Human-readable warnings for the HUD, most urgent first. */
export function flightWarnings(flight) {
  const warnings = [];
  if (flight.crashed) return warnings;
  if (flight.stalled) warnings.push({ text: 'STALL', level: 'danger' });
  if (flight.engineOut) warnings.push({ text: 'ENGINE OUT — GLIDE', level: 'danger' });
  else if (flight.fuel < 0.14) warnings.push({ text: 'LOW FUEL', level: 'warn' });
  if (!flight.onGround && altitudeAgl(flight) < 26 && flight.vy < -4) {
    warnings.push({ text: 'PULL UP', level: 'danger' });
  }
  if (!flight.gearDown && !flight.onGround && altitudeAgl(flight) < 90 && flight.speed < flight.stats.stall * 2.1) {
    warnings.push({ text: 'GEAR UP', level: 'warn' });
  }
  if (flight.speed > flight.stats.maxSpeed * 1.22) warnings.push({ text: 'OVERSPEED', level: 'warn' });
  if (flight.damage > 0.55) warnings.push({ text: 'AIRFRAME DAMAGE', level: 'warn' });
  return warnings;
}

export { RUNWAY, DEG };
