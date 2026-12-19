// main.js — Skyward Vale game orchestration: screens and state machine, keyboard/mouse
// input, mission objective building (ring courses, deliveries, rescue, race, tour),
// scoring, stars, coins, unlocks, achievements, particles, rival and ghost pilots,
// localStorage persistence, and the deterministic ?shot=1..4 screenshot scenes.
// Rendering lives in render.js, menus in ui.js, physics in flight.js, sound in audio.js.

import { clamp, lerp, wrapAngle, angleDelta, makeRng, formatTime, DEG } from './util.js';
import { AIRCRAFT, MISSIONS, UPGRADES, WEATHERS, aircraftById, effectiveStats } from './data.js';
import { terrainHeight, groundHeight, onRunway, isWater, weatherPalette, PALETTES, RUNWAY, CITY, LAKE, WATER_LEVEL } from './world.js';
import { createFlight, stepFlight, altitudeAgl } from './flight.js';
import { Renderer } from './render.js';
import { SoundEngine } from './audio.js';
import {
  drawTitle, drawMissions, drawBriefing, drawHangar, drawCodex, drawAchievements,
  drawSetup, drawPause, drawVictory, drawGameOver,
} from './ui.js';

const SAVE_KEY = 'skyward-vale-save-v1';
const GHOST_KEY = 'skyward-vale-ghost-v1';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusLine = document.getElementById('status');
const renderer = new Renderer();
const sound = new SoundEngine();

let viewWidth = 1280;
let viewHeight = 720;

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.6);
  viewWidth = window.innerWidth;
  viewHeight = window.innerHeight;
  canvas.width = Math.round(viewWidth * dpr);
  canvas.height = Math.round(viewHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

// ------------------------------------------------------------------ save game
function defaultSave() {
  return {
    coins: 120,
    stars: {},
    unlocked: ['sparrow'],
    selectedPlane: 'sparrow',
    upgrades: { engine: 0, wing: 0, armor: 0, tank: 0 },
    achievements: [],
    bestTimes: {},
    muted: false,
    stats: { rings: 0, flights: 0, landings: 0 },
    dailyDone: '',
  };
}

function loadSave() {
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return defaultSave();
    const parsed = JSON.parse(raw);
    return { ...defaultSave(), ...parsed, stats: { ...defaultSave().stats, ...(parsed.stats || {}) } };
  } catch {
    return defaultSave();
  }
}

const params = new URLSearchParams(window.location.search);
const shotMode = params.get('shot');

const game = {
  screen: 'title', // title | missions | briefing | hangar | codex | achievements | setup | play | pause | victory | gameover
  save: shotMode ? defaultSave() : loadSave(),
  buttons: [],
  mouse: { x: -999, y: -999, down: false },
  elapsed: 0,
  codexPage: 0,
  setup: { time: 'dusk', weather: 'clear' },
  briefingMission: null,
  cameraMode: 'chase',
  // current run
  mode: null, // mission | free | timetrial | daily | endless
  mission: null,
  missionName: '',
  timeId: 'dusk',
  weatherId: 'clear',
  flight: null,
  objectives: [],
  objectiveIndex: 0,
  score: 0,
  missionTime: 0,
  timeLeft: 0,
  ringsFlown: 0,
  floaters: [],
  particles: [],
  rival: null,
  ghost: null,
  ghostSamples: null,
  recording: [],
  recordTimer: 0,
  crate: null,
  crateReady: false,
  chaseCam: { heading: 0, pitch: 0, roll: 0, distance: 26, height: 5 },
  input: { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, brake: false },
  result: null,
  finishTimer: -1,
  crashTimer: -1,
  scenicPhase: 2.4,
  dailyLabel: '',
  messageCooldown: 0,
};

function persist() {
  if (shotMode) return;
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(game.save));
  } catch { /* storage unavailable: play on without saving */ }
}

Object.defineProperty(game, 'selectedPlane', {
  get() { return aircraftById(game.save.selectedPlane); },
});
Object.defineProperty(game, 'totalStars', {
  get() { return Object.values(game.save.stars).reduce((sum, n) => sum + n, 0); },
});

const today = new Date();
game.dailyLabel = `${today.getDate()}/${today.getMonth() + 1}`;
const dailySeed = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();

function announce(text) {
  if (statusLine) statusLine.textContent = text;
}

function awardAchievement(id) {
  if (game.save.achievements.includes(id)) return;
  game.save.achievements.push(id);
  addFloater('🏅 Badge earned!', '#ffe9b0', true, 1);
  sound.coin();
  persist();
}

function addFloater(text, color = '#ffd166', big = false, lane = 0) {
  game.floaters.push({ text, color, big, lane, age: 0, maxAge: big ? 2.4 : 1.7 });
  if (game.floaters.length > 5) game.floaters.shift();
}

// ------------------------------------------------------------------ particles
function spawnParticles(x, y, z, count, options = {}) {
  const rng = Math.random;
  for (let i = 0; i < count; i += 1) {
    const angle = rng() * Math.PI * 2;
    const spread = options.spread ?? 6;
    game.particles.push({
      x, y, z,
      vx: Math.cos(angle) * spread * rng() + (options.vx || 0),
      vy: (rng() - 0.3) * spread * 0.8 + (options.vy || 0),
      vz: Math.sin(angle) * spread * rng() + (options.vz || 0),
      life: 0,
      maxLife: (options.life || 1.1) * (0.6 + rng() * 0.8),
      size: options.size || 1.6,
      color: options.color || [255, 220, 130],
      alpha: options.alpha ?? 0.85,
      gravity: options.gravity ?? 2.5,
    });
  }
  if (game.particles.length > 900) game.particles.splice(0, game.particles.length - 900);
}

function updateParticles(dt) {
  for (const particle of game.particles) {
    particle.life += dt;
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.z += particle.vz * dt;
    particle.vy -= particle.gravity * dt;
    particle.vx *= (1 - dt * 0.7);
    particle.vz *= (1 - dt * 0.7);
  }
  game.particles = game.particles.filter((particle) => particle.life < particle.maxLife);
}

// ------------------------------------------------------------------ courses
function ringAt(x, z, heightAboveGround, radius = 27) {
  const ground = Math.max(terrainHeight(x, z), WATER_LEVEL);
  return { type: 'ring', x, y: ground + heightAboveGround, z, radius, heading: 0, done: false, active: false };
}

function assignRingHeadings(objectives) {
  objectives.forEach((objective, index) => {
    if (objective.type !== 'ring') return;
    const prev = objectives[index - 1];
    const next = objectives[index + 1];
    const from = prev && prev.type === 'ring' ? prev : objective;
    const to = next && next.type === 'ring' ? next : objective;
    if (from !== to) objective.heading = Math.atan2(to.x - from.x, -(to.z - from.z));
  });
}

/** A seeded wandering ring course from a start point, staying over flyable ground. */
function wanderingCourse(seed, count, startX, startZ, startHeading, options = {}) {
  const rng = makeRng(seed);
  const rings = [];
  let x = startX;
  let z = startZ;
  let heading = startHeading;
  const step = options.step || 760;
  for (let i = 0; i < count; i += 1) {
    heading += (rng() - 0.5) * (options.turn || 1.05);
    // Steer back toward the valley heart if the course drifts too far out.
    const distHome = Math.hypot(x, z);
    if (distHome > 3400) {
      const homeHeading = Math.atan2(-x, z);
      heading += angleDelta(heading, homeHeading) * 0.55;
    }
    x += Math.sin(heading) * step * (0.85 + rng() * 0.35);
    z += -Math.cos(heading) * step * (0.85 + rng() * 0.35);
    const height = (options.height || 130) + rng() * (options.heightSpread || 130);
    rings.push(ringAt(x, z, height, options.radius || 27));
  }
  return rings;
}

function riverCourse(count) {
  const rings = [];
  for (let i = 0; i < count; i += 1) {
    const x = 1500 - i * 780;
    const z = 420 * Math.sin(x / 950) + 180 * Math.sin(x / 380 + 1.7) - 500;
    rings.push(ringAt(x, z, 62 + (i % 3) * 16, 26));
  }
  return rings;
}

function canyonCourse(count) {
  const rings = [];
  for (let i = 0; i < count; i += 1) {
    const z = -1250 - i * 620;
    const x = Math.sin(i * 1.15) * 780 + 150;
    rings.push(ringAt(x, z, 105 + (i % 2) * 55, 25));
  }
  return rings;
}

function slalomCourse(count) {
  const rings = [];
  for (let i = 0; i < count; i += 1) {
    const x = -1900 + i * 430;
    const z = 2300 + Math.sin(i * 1.5) * 520;
    rings.push(ringAt(x, z, 74 + (i % 3) * 22, 24));
  }
  return rings;
}

function tourCourse(count) {
  const anchors = [
    [-1500, 500], [-2700, -300], [-2100, -1500], [-700, -2300], [700, -2900],
    [1900, -1900], [2400, -500], [1900, 700], [1500, 1500], [500, 2100],
    [-700, 1900], [-1600, 1000],
  ];
  const rings = [];
  for (let i = 0; i < count; i += 1) {
    const anchor = anchors[Math.floor((i / count) * anchors.length) % anchors.length];
    const jitter = ((i * 137) % 300) - 150;
    rings.push(ringAt(anchor[0] + jitter, anchor[1] + jitter * 0.6, 150 + (i % 4) * 45, 29));
  }
  return rings;
}

function raceCourse(count) {
  const rings = [];
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    const x = Math.cos(angle) * 1750 + 250;
    const z = Math.sin(angle) * 1350 - 150;
    rings.push(ringAt(x, z, 105 + Math.sin(i * 2.1) * 38, 28));
  }
  return rings;
}

function landObjective(x, z, radius, label) {
  return {
    type: 'land', x, y: groundHeight(x, z) + 12, z, radius, heading: Math.PI / 2,
    done: false, active: false, label,
  };
}

function buildMissionObjectives(mission) {
  const objectives = [];
  if (mission.start === 'runway') {
    objectives.push({
      type: 'takeoff', x: RUNWAY.length / 2, y: RUNWAY.elevation + 30, z: 0,
      radius: 220, heading: Math.PI / 2, done: false, active: false,
    });
  }
  let rings = [];
  switch (mission.id) {
    case 'm01': rings = wanderingCourse(101, mission.rings, 500, -350, Math.PI / 3, { height: 95, step: 680 }); break;
    case 'm02': rings = riverCourse(mission.rings); break;
    case 'm03': rings = wanderingCourse(303, mission.rings, 500, 250, 2.2, { height: 130 }); break;
    case 'm04': rings = canyonCourse(mission.rings); break;
    case 'm05': rings = wanderingCourse(505, mission.rings, -900, -700, -0.8, { height: 66, radius: 25 }); break;
    case 'm06': rings = wanderingCourse(606, mission.rings, -1300, 700, 1.1, { height: 140 }); break;
    case 'm07': rings = wanderingCourse(707, mission.rings, 450, 420, 2.5, { height: 120 }); break;
    case 'm08': rings = slalomCourse(mission.rings); break;
    case 'm09': rings = canyonCourse(mission.rings).map((ring) => ({ ...ring, y: ring.y + 190 })); break;
    case 'm10': rings = raceCourse(mission.rings); break;
    case 'm11': rings = tourCourse(mission.rings); break;
    case 'm12': rings = wanderingCourse(1212, mission.rings, -1500, -900, 0.9, { height: 150, turn: 1.25 }); break;
    default: rings = wanderingCourse(999, mission.rings, 0, -800, 0, {});
  }
  objectives.push(...rings);
  if (mission.kind === 'delivery') {
    const pad = mission.id === 'm03'
      ? { x: CITY.x, z: CITY.z }
      : mission.id === 'm07'
        ? { x: CITY.x - 780, z: CITY.z + 420 }
        : { x: 900, z: -3400 };
    objectives.push({
      type: 'drop', x: pad.x, y: Math.max(terrainHeight(pad.x, pad.z), WATER_LEVEL) + 26, z: pad.z,
      radius: 95, heading: 0, done: false, active: false,
    });
  }
  if (mission.kind === 'rescue') {
    objectives.push({
      type: 'zone', x: LAKE.x + 420, y: WATER_LEVEL + 42, z: LAKE.z + 260,
      radius: 150, heading: 0, done: false, active: false,
    });
  }
  if (mission.finish === 'land') {
    if (mission.id === 'm05') objectives.push(landObjective(LAKE.x + 560, LAKE.z + 330, 620, 'Land by Pine Lake'));
    else objectives.push(landObjective(0, 0, 640, 'Land at Vale Field'));
  }
  assignRingHeadings(objectives);
  return objectives;
}

// ------------------------------------------------------------------ run setup
function spawnFor(startKind, firstObjective) {
  if (startKind === 'runway') {
    return { x: -RUNWAY.length / 2 + 70, y: RUNWAY.elevation + 1.6, z: 0, heading: Math.PI / 2, speed: 0 };
  }
  // Air start: a few hundred metres before the first ring, aimed at it.
  const target = firstObjective || { x: 0, y: 260, z: -900 };
  const heading = Math.atan2(target.x - (-900), -(target.z - 500));
  const back = 620;
  const x = target.x - Math.sin(heading) * back;
  const z = target.z + Math.cos(heading) * back;
  const y = Math.max(target.y + 26, terrainHeight(x, z) + 120);
  return { x, y, z, heading, speed: 46 };
}

function startRun(config) {
  const stats = effectiveStats(game.selectedPlane, game.save.upgrades);
  game.mode = config.mode;
  game.mission = config.mission || null;
  game.missionName = config.name;
  game.timeId = config.time;
  game.weatherId = config.weather;
  game.objectives = config.objectives || [];
  game.objectiveIndex = 0;
  game.score = 0;
  game.missionTime = 0;
  game.timeLeft = config.timeLeft || 0;
  game.ringsFlown = 0;
  game.floaters = [];
  game.particles = [];
  game.crate = null;
  game.crateReady = false;
  game.finishTimer = -1;
  game.crashTimer = -1;
  game.result = null;
  game.recording = [];
  game.recordTimer = 0;
  const firstRing = game.objectives.find((objective) => objective.type === 'ring');
  const spawn = config.spawn || spawnFor(config.start, firstRing || game.objectives[0]);
  game.flight = createFlight(stats, config.start, spawn);
  game.chaseCam.heading = spawn.heading;
  game.chaseCam.pitch = 0;
  game.chaseCam.roll = 0;
  game.chaseCam.distance = 12.5 + stats.length * 0.95;
  game.chaseCam.height = 3.1 + stats.length * 0.13;
  activateObjective(0);
  // Rival Vex for the race mission.
  game.rival = null;
  if (config.rival) {
    const rivalStats = effectiveStats(aircraftById('kite'), {});
    const rivalSpawn = spawnFor('air', firstRing);
    game.rival = {
      ...rivalSpawn, x: rivalSpawn.x + 60, z: rivalSpawn.z + 40,
      pitch: 0, roll: 0, speed: 47, throttle: 0.9, gearDown: false,
      propAngle: 0, stats: rivalStats, targetIndex: 0, finishedAt: 0,
    };
  }
  // Ghost of the best time-trial run.
  game.ghost = null;
  game.ghostSamples = null;
  if (config.ghost) {
    try {
      const raw = window.localStorage.getItem(GHOST_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.samples) && parsed.samples.length > 4) game.ghostSamples = parsed.samples;
      }
    } catch { /* no ghost yet */ }
  }
  game.screen = 'play';
  game.save.stats.flights += 1;
  persist();
  announce(`${config.name}. ${objectiveText()}`);
  sound.ensure();
  sound.stopPad();
}

function startMission(mission) {
  startRun({
    mode: 'mission',
    mission,
    name: mission.name,
    time: mission.time,
    weather: mission.weather,
    start: mission.start,
    objectives: buildMissionObjectives(mission),
    rival: mission.kind === 'race',
  });
}

function startFreeFlight() {
  startRun({
    mode: 'free', name: 'Free flight', time: game.setup.time, weather: game.setup.weather,
    start: 'runway', objectives: [],
  });
}

function startTimeTrial() {
  const objectives = raceCourse(8);
  assignRingHeadings(objectives);
  startRun({
    mode: 'timetrial', name: 'Time trial', time: 'day', weather: 'clear',
    start: 'air', objectives, ghost: true,
  });
}

function startDaily() {
  const objectives = wanderingCourse(dailySeed, 8, -600, 500, 0.7, { height: 125, turn: 1.15 });
  assignRingHeadings(objectives);
  startRun({
    mode: 'daily', name: `Daily challenge ${game.dailyLabel}`, time: 'dawn', weather: 'breeze',
    start: 'air', objectives,
  });
}

function startEndless() {
  const objectives = wanderingCourse(424242, 1, -500, 300, 0.5, { height: 120 });
  assignRingHeadings(objectives);
  startRun({
    mode: 'endless', name: 'Endless rings', time: 'dusk', weather: 'clear',
    start: 'air', objectives, timeLeft: 75,
  });
}

function activateObjective(index) {
  game.objectives.forEach((objective, i) => { objective.active = i === index; });
  const current = game.objectives[index];
  game.crateReady = Boolean(current && current.type === 'drop');
}

function currentObjective() {
  return game.objectives[game.objectiveIndex] || null;
}

function objectiveText() {
  const objective = currentObjective();
  if (!objective) {
    if (game.mode === 'free') return 'Free flight — explore the Vale (P for menu)';
    return '';
  }
  const total = game.objectives.filter((o) => o.type === 'ring').length;
  const doneRings = game.objectives.filter((o) => o.type === 'ring' && o.done).length;
  switch (objective.type) {
    case 'takeoff': return 'Throttle up (Shift) and take off east';
    case 'ring': return `Ring ${doneRings + 1} of ${total} — fly through the gold ring`;
    case 'drop': return game.crate ? 'Crate away…' : 'Over the lit pad, press X to drop the crate';
    case 'zone': return 'Fly low through the rescue zone';
    case 'land': return `${objective.label} and stop`;
    default: return '';
  }
}

function progressText() {
  if (game.mode === 'endless') return `⏳ ${Math.ceil(game.timeLeft)}s · ${game.ringsFlown} rings`;
  if (game.rival) {
    const rivalRings = game.rival.targetIndex;
    return `You ${game.ringsFlown} · Vex ${rivalRings}`;
  }
  const total = game.objectives.filter((o) => o.type === 'ring').length;
  if (total) return `${game.ringsFlown}/${total} rings`;
  return '';
}

// ------------------------------------------------------------------ scenic title flight
function scenicFlight() {
  const stats = effectiveStats(game.selectedPlane, game.save.upgrades);
  const phase = game.scenicPhase;
  const centreX = 150;
  const centreZ = -250;
  const radius = 1450;
  const x = centreX + Math.cos(phase) * radius;
  const z = centreZ + Math.sin(phase) * radius;
  const heading = Math.atan2(-Math.sin(phase), -Math.cos(phase));
  return {
    x, y: Math.max(330 + Math.sin(phase * 2.3) * 55, terrainHeight(x, z) + 150), z,
    heading: wrapAngle(heading), pitch: 0.03, roll: -0.3, speed: 47, vy: 0,
    throttle: 0.68, fuel: 0.8, damage: 0, gearDown: false, flaps: 0,
    onGround: false, stalled: false, engineOut: false,
    propAngle: game.elapsed * 34, time: game.elapsed, stats,
  };
}

// ------------------------------------------------------------------ gameplay update
function windVector() {
  const weather = WEATHERS[game.weatherId];
  // A steady westerly with a slow veer, stronger in bad weather.
  const direction = 1.15 + Math.sin(game.elapsed * 0.05) * 0.35;
  return {
    windX: Math.sin(direction) * weather.wind,
    windZ: -Math.cos(direction) * weather.wind,
    gust: weather.gust,
    heading: direction,
  };
}

function completeObjective(objective, bonusText, points) {
  objective.done = true;
  objective.active = false;
  game.score += points;
  if (bonusText) addFloater(bonusText, '#ffd166', points >= 250);
  sound.objectiveDone();
  game.objectiveIndex += 1;
  activateObjective(game.objectiveIndex);
  if (game.objectiveIndex >= game.objectives.length && game.mode !== 'free' && game.mode !== 'endless') {
    finishRun(true);
  }
}

function checkObjectives(dt) {
  const flight = game.flight;
  const objective = currentObjective();
  if (!objective || flight.crashed) return;
  const dx = flight.x - objective.x;
  const dy = flight.y - objective.y;
  const dz = flight.z - objective.z;
  const distance = Math.hypot(dx, dy, dz);
  if (objective.type === 'takeoff') {
    if (!flight.onGround && altitudeAgl(flight) > 16) {
      completeObjective(objective, 'Airborne! +50', 50);
    }
  } else if (objective.type === 'ring') {
    if (distance < objective.radius) {
      const centreBonus = Math.round(100 * clamp(1 - distance / objective.radius, 0, 1));
      game.ringsFlown += 1;
      game.save.stats.rings += 1;
      spawnParticles(objective.x, objective.y, objective.z, 34, {
        color: [255, 209, 102], spread: 13, size: 1.5, life: 1.2, gravity: 1.2,
      });
      sound.ringChime(centreBonus > 55);
      if (game.save.stats.rings >= 25) awardAchievement('rings-25');
      if (game.save.stats.rings >= 150) awardAchievement('rings-150');
      if (game.mode === 'endless') {
        game.timeLeft += 9;
        objective.done = true;
        game.score += 100 + centreBonus;
        addFloater(`+${100 + centreBonus} · +9s`, '#ffd166', centreBonus > 55);
        // Chain a fresh ring ahead of the aircraft.
        const next = wanderingCourse(
          9000 + game.ringsFlown * 37, 1, flight.x, flight.z, flight.heading,
          { height: 110 + (game.ringsFlown % 5) * 26, step: 820 },
        )[0];
        next.heading = flight.heading;
        game.objectives = [next];
        game.objectiveIndex = 0;
        activateObjective(0);
      } else {
        completeObjective(objective, `Ring! +${100 + centreBonus}`, 100 + centreBonus);
      }
      persist();
    }
  } else if (objective.type === 'zone') {
    if (Math.hypot(dx, dz) < objective.radius && flight.y < objective.y + 90) {
      completeObjective(objective, 'Rescue zone reached! +200', 200);
    }
  } else if (objective.type === 'land') {
    if (flight.landed && flight.onGround && flight.speed < 0.6) {
      const distToSpot = Math.hypot(dx, dz);
      const runwayOk = objective.x === 0 && objective.z === 0
        ? Math.abs(flight.z) < 150 && Math.abs(flight.x) < RUNWAY.length / 2 + 160
        : distToSpot < objective.radius;
      if (runwayOk) {
        const qualityBonus = flight.touchdownSink < 1.2 ? 250 : flight.touchdownSink < 3 ? 140 : 60;
        completeObjective(objective, `Landed! +${qualityBonus}`, qualityBonus);
      } else if (game.messageCooldown <= 0) {
        addFloater('Not the landing spot — take off and try again', '#ffb347');
        game.messageCooldown = 6;
        flight.landed = false;
      }
    }
  }
  void dt;
}

function dropCrate() {
  const objective = currentObjective();
  if (!objective || objective.type !== 'drop' || game.crate || game.flight.onGround) return;
  const flight = game.flight;
  game.crate = {
    x: flight.x, y: flight.y - 3, z: flight.z,
    vx: Math.sin(flight.heading) * flight.speed * 0.55,
    vy: -2,
    vz: -Math.cos(flight.heading) * flight.speed * 0.55,
  };
  game.crateReady = false;
  addFloater('Crate away!', '#8fd8ff');
  sound.click();
}

function updateCrate(dt) {
  if (!game.crate) return;
  const crate = game.crate;
  const wind = windVector();
  crate.vy = Math.max(crate.vy - 9.81 * dt, -7.5); // parachute terminal velocity
  crate.vx = lerp(crate.vx, wind.windX * 0.7, dt * 0.8);
  crate.vz = lerp(crate.vz, wind.windZ * 0.7, dt * 0.8);
  crate.x += crate.vx * dt;
  crate.y += crate.vy * dt;
  crate.z += crate.vz * dt;
  const ground = groundHeight(crate.x, crate.z);
  if (crate.y <= ground + 1) {
    const objective = currentObjective();
    const dist = objective ? Math.hypot(crate.x - objective.x, crate.z - objective.z) : 9999;
    spawnParticles(crate.x, ground + 2, crate.z, 18, { color: [210, 190, 150], spread: 5, size: 1.8 });
    game.crate = null;
    if (objective && objective.type === 'drop' && dist < objective.radius * 1.35) {
      const accuracy = Math.round(150 * clamp(1 - dist / (objective.radius * 1.35), 0, 1));
      completeObjective(objective, `Delivery made! +${300 + accuracy}`, 300 + accuracy);
    } else {
      addFloater('Missed the pad — another crate loaded', '#ffb347');
      game.crateReady = true;
      game.score = Math.max(0, game.score - 40);
    }
  }
}

function updateRival(dt) {
  const rival = game.rival;
  if (!rival || rival.finishedAt) return;
  const rings = game.objectives.filter((objective) => objective.type === 'ring');
  const target = rings[rival.targetIndex];
  if (!target) {
    rival.finishedAt = game.missionTime;
    addFloater('Vex finished! Beat her time…', '#ff6b9d', true);
    return;
  }
  const desiredHeading = Math.atan2(target.x - rival.x, -(target.z - rival.z));
  const turn = clamp(angleDelta(rival.heading, desiredHeading), -0.55 * dt, 0.55 * dt);
  rival.heading = wrapAngle(rival.heading + turn);
  rival.roll = lerp(rival.roll, clamp(angleDelta(rival.heading, desiredHeading) * -1.4, -0.75, 0.75), dt * 3);
  rival.pitch = lerp(rival.pitch, clamp((target.y - rival.y) * 0.004, -0.3, 0.3), dt * 2);
  rival.speed = 46.5 + Math.sin(game.elapsed * 0.7) * 1.6;
  rival.x += Math.sin(rival.heading) * rival.speed * dt;
  rival.z += -Math.cos(rival.heading) * rival.speed * dt;
  rival.y = lerp(rival.y, Math.max(target.y, terrainHeight(rival.x, rival.z) + 55), dt * 0.75);
  rival.propAngle += dt * 40;
  if (Math.hypot(rival.x - target.x, rival.y - target.y, rival.z - target.z) < target.radius + 6) {
    rival.targetIndex += 1;
  }
}

function updateGhost() {
  if (!game.ghostSamples) { game.ghost = null; return; }
  const samples = game.ghostSamples;
  const index = Math.floor(game.missionTime / 0.25);
  if (index >= samples.length - 1) { game.ghost = null; return; }
  const a = samples[index];
  const b = samples[index + 1];
  const t = (game.missionTime - index * 0.25) / 0.25;
  game.ghost = {
    x: lerp(a[0], b[0], t), y: lerp(a[1], b[1], t), z: lerp(a[2], b[2], t),
    heading: a[3] + angleDelta(a[3], b[3]) * t,
    pitch: lerp(a[4], b[4], t), roll: lerp(a[5], b[5], t),
    speed: 48, throttle: 0.8, gearDown: false, propAngle: game.elapsed * 34,
    stats: effectiveStats(game.selectedPlane, game.save.upgrades),
  };
}

function finishRun(success, reason = '') {
  if (game.finishTimer >= 0 || game.crashTimer >= 0) return;
  const flight = game.flight;
  if (!success) {
    game.crashTimer = 1.7;
    game.result = {
      title: game.missionName, reason, time: game.missionTime,
      rings: game.ringsFlown, score: game.score,
    };
    spawnParticles(flight.x, flight.y + 1, flight.z, 90, {
      color: [255, 140, 60], spread: 15, size: 2.6, life: 1.8, alpha: 0.95,
    });
    spawnParticles(flight.x, flight.y + 2, flight.z, 60, {
      color: [70, 70, 76], spread: 8, size: 3.4, life: 2.6, alpha: 0.6, vy: 5,
    });
    sound.crashNoise();
    sound.silenceFlight();
    return;
  }
  game.finishTimer = 1.0;
  const mission = game.mission;
  let stars = 0;
  let coins = 0;
  let note = '';
  if (game.mode === 'mission' && mission) {
    const previousBest = game.save.stars[mission.id] || 0;
    if (game.missionTime <= mission.par && flight.damage < 0.4) stars = 3;
    else if (game.missionTime <= mission.twoStar) stars = 2;
    else stars = 1;
    if (mission.kind === 'race') {
      const rivalDone = game.rival && game.rival.finishedAt && game.rival.finishedAt < game.missionTime;
      if (rivalDone) {
        stars = Math.min(stars, 1);
        note = `Vex beat you by ${formatTime(game.missionTime - game.rival.finishedAt)}. Rematch?`;
      } else {
        note = 'You beat Vex! 🏆';
        awardAchievement('race-winner');
      }
    }
    coins = Math.round((previousBest > 0 ? mission.reward * 0.35 : mission.reward) + game.score / 25);
    game.save.stars[mission.id] = Math.max(previousBest, stars);
    if (!game.save.bestTimes[mission.id] || game.missionTime < game.save.bestTimes[mission.id]) {
      game.save.bestTimes[mission.id] = game.missionTime;
    }
    if (game.timeId === 'night') awardAchievement('night-owl');
    if (game.weatherId === 'storm') awardAchievement('storm-rider');
    if (MISSIONS.every((m) => (game.save.stars[m.id] || 0) > 0)) awardAchievement('vale-legend');
  } else if (game.mode === 'daily') {
    stars = game.missionTime < 150 ? 3 : game.missionTime < 220 ? 2 : 1;
    coins = 180 + Math.round(game.score / 20);
    game.save.dailyDone = String(dailySeed);
    awardAchievement('daily-pilot');
    note = 'Same course for every pilot today. Come back tomorrow!';
  } else if (game.mode === 'timetrial') {
    stars = game.missionTime < 130 ? 3 : game.missionTime < 180 ? 2 : 1;
    coins = 120 + Math.round(game.score / 25);
    const previous = game.save.bestTimes.timetrial;
    if (!previous || game.missionTime < previous) {
      game.save.bestTimes.timetrial = game.missionTime;
      note = previous ? 'New personal best — ghost updated!' : 'Ghost recorded for your next run.';
      if (!shotMode) {
        try {
          window.localStorage.setItem(GHOST_KEY, JSON.stringify({
            time: game.missionTime,
            samples: game.recording.slice(0, 2400),
          }));
        } catch { /* ghost too large for storage */ }
      }
    } else {
      note = `Best remains ${formatTime(previous)}.`;
    }
  } else if (game.mode === 'endless') {
    stars = game.ringsFlown >= 14 ? 3 : game.ringsFlown >= 8 ? 2 : 1;
    coins = game.ringsFlown * 22 + Math.round(game.score / 30);
    note = `${game.ringsFlown} rings before the clock ran out.`;
  }
  game.save.coins += coins;
  persist();
  const missionIndex = mission ? MISSIONS.findIndex((m) => m.id === mission.id) : -1;
  game.result = {
    title: game.missionName, stars, coins, note,
    time: game.missionTime, score: game.score, rings: game.ringsFlown,
    maxSpeed: flight.maxSpeed, maxAltitude: flight.maxAltitude, damage: flight.damage,
    nextMissionId: missionIndex >= 0 && missionIndex < MISSIONS.length - 1
      ? MISSIONS[missionIndex + 1].id : null,
  };
  sound.victoryFanfare(stars);
  announce(`Mission complete. ${stars} stars, ${coins} coins.`);
}

function updatePlay(dt) {
  const flight = game.flight;
  game.missionTime += dt;
  game.messageCooldown = Math.max(0, game.messageCooldown - dt);
  const wind = windVector();
  const input = readInput();
  game.input = input;

  if (game.finishTimer >= 0) {
    // Victory lap: hands off, gentle climb while the panel approaches.
    input.pitch = 0.12;
    input.roll = 0;
    input.throttleDelta = -0.25;
    game.finishTimer -= dt;
    if (game.finishTimer < 0) {
      game.screen = 'victory';
      sound.silenceFlight();
      sound.startPad();
    }
  }
  if (game.crashTimer >= 0) {
    game.crashTimer -= dt;
    if (game.crashTimer < 0) {
      game.screen = 'gameover';
      sound.startPad();
    }
  }

  const subSteps = Math.max(1, Math.ceil(dt / (1 / 90)));
  const subDt = dt / subSteps;
  for (let i = 0; i < subSteps; i += 1) {
    const events = stepFlight(flight, input, subDt, wind);
    handleFlightEvents(events);
  }
  sound.updateFlight(flight, WEATHERS[game.weatherId].rain);
  if (flight.stalled) sound.stallHorn(game.elapsed);

  // Contrails, smoke and spray.
  if (!flight.onGround && flight.speed > 34 && Math.abs(flight.roll) > 0.45) {
    for (const side of [-1, 1]) {
      const tipX = flight.x + Math.cos(flight.heading) * side * flight.stats.wingSpan * 0.48;
      const tipZ = flight.z + Math.sin(flight.heading) * side * flight.stats.wingSpan * 0.48;
      spawnParticles(tipX, flight.y, tipZ, 1, {
        color: [245, 250, 255], spread: 0.4, size: 1.1, life: 1.5, alpha: 0.4, gravity: -0.4,
      });
    }
  }
  if (flight.damage > 0.38 && !flight.crashed && Math.random() < dt * 22) {
    spawnParticles(flight.x, flight.y + 0.5, flight.z, 2, {
      color: [60, 60, 66], spread: 1.4, size: 1.9, life: 1.9, alpha: 0.55, vy: 2,
    });
  }
  if (!flight.onGround && isWater(flight.x, flight.z) && altitudeAgl(flight) < 9 && flight.speed > 24) {
    spawnParticles(flight.x, WATER_LEVEL + 1, flight.z, 2, {
      color: [220, 240, 250], spread: 5, size: 1.3, life: 0.8, alpha: 0.7, vy: 4,
    });
  }
  if (flight.y > 1200) awardAchievement('high-flyer');
  if (flight.speed > 100) awardAchievement('speed-demon');

  checkObjectives(dt);
  updateCrate(dt);
  updateRival(dt);
  if (game.mode === 'timetrial') {
    game.recordTimer += dt;
    if (game.recordTimer >= 0.25) {
      game.recordTimer = 0;
      game.recording.push([
        Math.round(flight.x * 10) / 10, Math.round(flight.y * 10) / 10,
        Math.round(flight.z * 10) / 10, Math.round(flight.heading * 1000) / 1000,
        Math.round(flight.pitch * 1000) / 1000, Math.round(flight.roll * 1000) / 1000,
      ]);
    }
    updateGhost();
  }
  if (game.mode === 'endless' && game.finishTimer < 0) {
    game.timeLeft -= dt;
    if (game.timeLeft <= 0) {
      game.timeLeft = 0;
      finishRun(true);
    }
  }
  if (flight.crashed && game.crashTimer < 0 && game.finishTimer < 0) {
    finishRun(false, flight.crashReason);
  }

  // Chase camera easing.
  const cam = game.chaseCam;
  cam.heading += angleDelta(cam.heading, flight.heading) * clamp(dt * 3.4, 0, 1);
  cam.pitch = lerp(cam.pitch, flight.pitch * 0.55, clamp(dt * 3, 0, 1));
  cam.roll = lerp(cam.roll, flight.roll, clamp(dt * 3.2, 0, 1));
}

function handleFlightEvents(events) {
  const flight = game.flight;
  if (events.liftoff) {
    addFloater('Airborne!', '#9fe8a8');
    awardAchievement('first-flight');
    spawnParticles(flight.x, flight.y - 1, flight.z, 14, {
      color: [216, 200, 168], spread: 6, size: 1.8, life: 1,
    });
  }
  if (events.touchdown) {
    sound.touchdownThump(events.touchdown.sink);
    spawnParticles(flight.x, flight.y - 1, flight.z, 22, {
      color: events.touchdown.water ? [220, 240, 250] : [216, 200, 168],
      spread: 7, size: 1.9, life: 1.1,
    });
    if (events.touchdown.quality === 'butter') {
      addFloater('Butter landing! 🧈', '#9fe8a8', true);
      awardAchievement('butter');
      game.score += 120;
    } else if (events.touchdown.quality === 'hard') {
      addFloater('Hard arrival!', '#ffb347');
    } else if (events.touchdown.quality === 'belly') {
      addFloater('Belly landing — gear next time!', '#ff9a86', true);
    }
    if (events.touchdown.onRunway) {
      game.save.stats.landings += 1;
      awardAchievement('first-landing');
    }
  }
  if (events.engineOut) addFloater('Engine out — glide home!', '#ff9a86', true);
  if (events.scrape && Math.random() < 0.3) {
    spawnParticles(flight.x, flight.y - 1, flight.z, 3, {
      color: [255, 190, 90], spread: 5, size: 0.9, life: 0.5,
    });
  }
}

// ------------------------------------------------------------------ input
const keys = new Set();

function readInput() {
  let pitch = 0;
  let roll = 0;
  let yaw = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) pitch += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) pitch -= 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) roll -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) roll += 1;
  if (keys.has('KeyQ')) yaw -= 1;
  if (keys.has('KeyE')) yaw += 1;
  let throttleDelta = 0;
  if (keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('Equal') || keys.has('PageUp')) throttleDelta += 0.55;
  if (keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('Minus') || keys.has('PageDown')) throttleDelta -= 0.55;
  // Mouse steering while the button is held: offset from centre is the stick.
  if (game.mouse.down && game.screen === 'play') {
    const offsetX = (game.mouse.x - viewWidth / 2) / (viewWidth * 0.32);
    const offsetY = (viewHeight / 2 - game.mouse.y) / (viewHeight * 0.32);
    if (Math.abs(offsetX) > 0.08) roll = clamp(offsetX, -1, 1);
    if (Math.abs(offsetY) > 0.08) pitch = clamp(offsetY, -1, 1);
  }
  return {
    pitch: clamp(pitch, -1, 1),
    roll: clamp(roll, -1, 1),
    yaw,
    throttleDelta,
    brake: keys.has('KeyB') || keys.has('Space'),
  };
}

window.addEventListener('keydown', (event) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(event.code)) {
    event.preventDefault();
  }
  if (event.repeat) return;
  keys.add(event.code);
  sound.ensure();
  const code = event.code;
  if (game.screen === 'play') {
    if (code === 'KeyG' && game.flight && !game.flight.onGround) {
      game.flight.gearDown = !game.flight.gearDown;
      addFloater(game.flight.gearDown ? 'Gear down' : 'Gear up', '#8fd8ff');
      sound.click();
    }
    if (code === 'KeyF' && game.flight) {
      game.flight.flaps = (game.flight.flaps + 1) % 3;
      addFloater(`Flaps ${game.flight.flaps}`, '#8fd8ff');
      sound.click();
    }
    if (code === 'KeyC') toggleCamera();
    if (code === 'KeyX') dropCrate();
    if (code === 'KeyM') toggleMute();
    if (code === 'KeyP' || code === 'Escape') {
      game.screen = 'pause';
      sound.silenceFlight();
    }
  } else if (game.screen === 'pause') {
    if (code === 'KeyP' || code === 'Escape' || code === 'Enter') game.screen = 'play';
    if (code === 'KeyC') toggleCamera();
    if (code === 'KeyM') toggleMute();
  } else if (code === 'Escape') {
    if (game.screen !== 'title') game.screen = 'title';
  } else if (code === 'KeyM') {
    toggleMute();
  }
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear());

function toggleCamera() {
  game.cameraMode = game.cameraMode === 'cockpit' ? 'chase' : 'cockpit';
  addFloater(game.cameraMode === 'cockpit' ? 'Cockpit view' : 'Chase view', '#8fd8ff');
  sound.click();
}

function toggleMute() {
  game.save.muted = !game.save.muted;
  sound.ensure();
  sound.setMuted(game.save.muted);
  persist();
}

canvas.addEventListener('mousemove', (event) => {
  game.mouse.x = event.clientX;
  game.mouse.y = event.clientY;
});
canvas.addEventListener('mousedown', (event) => {
  game.mouse.x = event.clientX;
  game.mouse.y = event.clientY;
  game.mouse.down = true;
  sound.ensure();
  if (game.screen !== 'play') {
    const button = [...game.buttons].reverse().find((candidate) => (
      event.clientX >= candidate.x && event.clientX <= candidate.x + candidate.w
      && event.clientY >= candidate.y && event.clientY <= candidate.y + candidate.h
    ));
    if (button) {
      sound.click();
      dispatchAction(button.action);
    }
  }
});
window.addEventListener('mouseup', () => { game.mouse.down = false; });
canvas.addEventListener('wheel', (event) => {
  if (game.screen === 'play' && game.flight) {
    game.flight.throttle = clamp(game.flight.throttle - Math.sign(event.deltaY) * 0.07, 0, 1);
  }
}, { passive: true });

function dispatchAction(action) {
  if (!action || action === 'none') return;
  const [verb, arg] = action.split(':');
  switch (verb) {
    case 'missions': game.screen = 'missions'; break;
    case 'hangar': game.screen = 'hangar'; break;
    case 'codex': game.screen = 'codex'; break;
    case 'achievements': game.screen = 'achievements'; break;
    case 'setup-free': game.screen = 'setup'; break;
    case 'back': game.screen = 'title'; break;
    case 'codex-prev': game.codexPage = Math.max(0, game.codexPage - 1); break;
    case 'codex-next': game.codexPage = Math.min(5, game.codexPage + 1); break;
    case 'mission': {
      const mission = MISSIONS.find((m) => m.id === arg);
      if (mission) {
        game.briefingMission = mission;
        game.screen = 'briefing';
      }
      break;
    }
    case 'start': {
      const mission = MISSIONS.find((m) => m.id === arg);
      if (mission) startMission(mission);
      break;
    }
    case 'start-free': startFreeFlight(); break;
    case 'timetrial': startTimeTrial(); break;
    case 'daily': startDaily(); break;
    case 'endless': startEndless(); break;
    case 'setup-time': game.setup.time = arg; break;
    case 'setup-weather': game.setup.weather = arg; break;
    case 'plane':
      game.save.selectedPlane = arg;
      persist();
      break;
    case 'buy-plane': {
      const plane = aircraftById(arg);
      if (game.save.coins >= plane.price && !game.save.unlocked.includes(arg)) {
        game.save.coins -= plane.price;
        game.save.unlocked.push(arg);
        game.save.selectedPlane = arg;
        sound.coin();
        persist();
      }
      break;
    }
    case 'upgrade': {
      const upgrade = UPGRADES.find((u) => u.id === arg);
      const level = game.save.upgrades[arg] || 0;
      if (upgrade && level < upgrade.max && game.save.coins >= upgrade.costs[level]) {
        game.save.coins -= upgrade.costs[level];
        game.save.upgrades[arg] = level + 1;
        sound.coin();
        persist();
      }
      break;
    }
    case 'resume': game.screen = 'play'; break;
    case 'restart':
      if (game.mode === 'mission' && game.mission) startMission(game.mission);
      else if (game.mode === 'free') startFreeFlight();
      else if (game.mode === 'timetrial') startTimeTrial();
      else if (game.mode === 'daily') startDaily();
      else if (game.mode === 'endless') startEndless();
      break;
    case 'camera': toggleCamera(); break;
    case 'mute': toggleMute(); break;
    case 'quit':
      game.screen = 'title';
      game.mode = null;
      sound.silenceFlight();
      sound.startPad();
      break;
    default: break;
  }
}

// ------------------------------------------------------------------ frame
function currentView(flight, options = {}) {
  const palette = weatherPalette(PALETTES[game.timeId], game.weatherId);
  return {
    flight,
    palette,
    timeId: game.timeId,
    weatherId: game.weatherId,
    weather: WEATHERS[game.weatherId],
    cameraMode: options.cameraMode || game.cameraMode,
    chaseCam: game.chaseCam,
    objectives: options.objectives ?? game.objectives,
    particles: game.particles,
    rival: options.rival ?? game.rival,
    ghost: options.ghost ?? game.ghost,
    crate: game.crate,
    elapsed: game.elapsed,
    score: game.score,
    missionTime: game.missionTime,
    objectiveText: options.objectiveText ?? (game.screen === 'play' || game.screen === 'pause' ? objectiveText() : ''),
    progressText: progressText(),
    floaters: game.floaters,
    input: game.input,
    windHeading: windVector().heading,
    showPlayer: options.showPlayer,
  };
}

let lastTimestamp = performance.now();
function frame(timestamp) {
  const dt = clamp((timestamp - lastTimestamp) / 1000, 0, 0.05);
  lastTimestamp = timestamp;
  if (!shotMode) {
    game.elapsed += dt;
    game.floaters.forEach((floater) => { floater.age += dt; });
    game.floaters = game.floaters.filter((floater) => floater.age < floater.maxAge);
    updateParticles(dt);
    if (game.screen === 'play') updatePlay(dt);
    else if (['title', 'missions', 'briefing', 'hangar', 'codex', 'achievements', 'setup'].includes(game.screen)) {
      game.scenicPhase += dt * 0.021;
      game.timeId = game.screen === 'setup' ? game.setup.time : 'dusk';
      game.weatherId = game.screen === 'setup' ? game.setup.weather : 'clear';
    }
  }
  draw();
  requestAnimationFrame(frame);
}

function draw() {
  game.buttons = [];
  const inRun = ['play', 'pause', 'victory', 'gameover'].includes(game.screen) && game.flight;
  const flight = inRun ? game.flight : scenicFlight();
  if (!inRun) {
    game.chaseCam.heading = flight.heading;
    game.chaseCam.pitch = -0.02;
    game.chaseCam.roll = flight.roll;
    game.chaseCam.distance = 24;
    game.chaseCam.height = 5.5;
  }
  const view = currentView(flight, inRun ? {} : { objectives: [], rival: null, ghost: null, objectiveText: '' });
  renderer.drawScene(ctx, viewWidth, viewHeight, view);
  if (inRun) {
    if (view.cameraMode === 'cockpit') renderer.drawCockpit(ctx, viewWidth, viewHeight, view);
    if (game.screen === 'play' || game.screen === 'pause') {
      renderer.drawHud(ctx, viewWidth, viewHeight, view);
    }
  }
  switch (game.screen) {
    case 'title': drawTitle(ctx, viewWidth, viewHeight, game); break;
    case 'missions': drawMissions(ctx, viewWidth, viewHeight, game); break;
    case 'briefing': drawBriefing(ctx, viewWidth, viewHeight, game); break;
    case 'hangar': drawHangar(ctx, viewWidth, viewHeight, game); break;
    case 'codex': drawCodex(ctx, viewWidth, viewHeight, game); break;
    case 'achievements': drawAchievements(ctx, viewWidth, viewHeight, game); break;
    case 'setup': drawSetup(ctx, viewWidth, viewHeight, game); break;
    case 'pause': drawPause(ctx, viewWidth, viewHeight, game); break;
    case 'victory': drawVictory(ctx, viewWidth, viewHeight, game); break;
    case 'gameover': drawGameOver(ctx, viewWidth, viewHeight, game); break;
    default: break;
  }
}

// ------------------------------------------------------------------ screenshot scenes
function stageShot(name) {
  game.elapsed = 12.34;
  game.save.coins = 640;
  game.save.stars = { m01: 3, m02: 2, m03: 3 };
  const stats = effectiveStats(game.selectedPlane, game.save.upgrades);
  if (name === '1' || name === 'play' || name === 'cover') {
    // Cover: chase view banking toward the gold ring, runway and Port Sable ahead.
    game.screen = 'play';
    game.mode = 'mission';
    game.missionName = 'City Delivery';
    game.timeId = 'day';
    game.weatherId = 'clear';
    const objectives = [
      { type: 'ring', x: -620, y: 312, z: 360, radius: 30, heading: 1.21, done: false, active: true },
      { type: 'ring', x: 100, y: 335, z: 120, radius: 30, heading: 1.3, done: false, active: false },
      { type: 'ring', x: 1250, y: 380, z: 620, radius: 30, heading: 2.2, done: false, active: false },
    ];
    game.objectives = objectives;
    game.objectiveIndex = 0;
    game.score = 150;
    game.missionTime = 38;
    game.ringsFlown = 0;
    game.flight = createFlight(stats, 'air', { x: -1050, y: 300, z: 520, heading: 1.21, speed: 52 });
    game.flight.pitch = 0.04;
    game.flight.roll = 0.24;
    game.flight.throttle = 0.82;
    game.flight.gearDown = false;
    game.chaseCam = { heading: 1.21, pitch: 0.0, roll: 0.2, distance: 19.5, height: 3.0 };
    game.cameraMode = 'chase';
  } else if (name === '3' || name === 'cockpit') {
    // Cockpit at sunset, instruments lit, ring and city ahead.
    game.screen = 'play';
    game.mode = 'mission';
    game.missionName = 'City Delivery';
    game.timeId = 'dusk';
    game.weatherId = 'clear';
    game.objectives = [
      { type: 'ring', x: 760, y: 330, z: 700, radius: 34, heading: 2.1, done: false, active: true },
      { type: 'ring', x: 1500, y: 300, z: 1150, radius: 32, heading: 2.35, done: false, active: false },
    ];
    game.objectiveIndex = 0;
    game.score = 250;
    game.missionTime = 96;
    game.ringsFlown = 0;
    game.flight = createFlight(stats, 'air', { x: 300, y: 322, z: 430, heading: 2.1, speed: 49 });
    game.flight.pitch = -0.03;
    game.flight.roll = -0.06;
    game.flight.throttle = 0.74;
    game.flight.gearDown = false;
    game.flight.fuel = 0.62;
    game.cameraMode = 'cockpit';
  } else if (name === '4' || name === 'end' || name === 'victory') {
    // Victory panel over the dusk valley.
    game.screen = 'victory';
    game.mode = 'mission';
    game.missionName = 'Sunset Slalom';
    game.timeId = 'dusk';
    game.weatherId = 'clear';
    game.objectives = [];
    game.flight = createFlight(stats, 'air', { x: -500, y: 340, z: 900, heading: 1.4, speed: 50 });
    game.flight.roll = 0.18;
    game.flight.gearDown = false;
    game.chaseCam = { heading: 1.4, pitch: 0, roll: 0.15, distance: 25, height: 5.4 };
    game.result = {
      title: 'Sunset Slalom', stars: 3, coins: 412, note: 'Clean airframe, fast line. The club applauds.',
      time: 132, score: 1840, rings: 10, maxSpeed: 71, maxAltitude: 486, damage: 0.04,
      nextMissionId: 'm09',
    };
  } else {
    // Title over the scenic dusk circuit.
    game.screen = 'title';
    game.timeId = 'dusk';
    game.weatherId = 'clear';
    game.scenicPhase = 1.15;
  }
  draw();
}

sound.setMuted(game.save.muted);
if (shotMode) {
  stageShot(shotMode);
} else {
  announce('Skyward Vale. Campaign missions, free flight, hangar and codex are on the menu.');
}
requestAnimationFrame(frame);

// A small handle for automated play-testing and curious pilots in the console.
window.__skyward = {
  game,
  startMission: (id) => {
    const mission = MISSIONS.find((m) => m.id === id);
    if (mission) startMission(mission);
  },
  dispatchAction,
  aircraft: AIRCRAFT,
  missions: MISSIONS,
};
