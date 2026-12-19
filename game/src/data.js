// data.js — every catalogue the game is built from: aircraft, upgrades, the twelve-mission
// campaign, achievements and the pilot codex. Pure data; the rules that consume it live in
// flight.js (physics), main.js (objectives and progression) and ui.js (menus).

export const GAME_TITLE = 'SKYWARD VALE';
export const GAME_SUBTITLE = 'A little flight game over one big valley';

// ---------------------------------------------------------------- aircraft
// speed/accel in m/s and m/s^2, stall in m/s, turn/agility are multipliers, fuel in minutes
// of full-throttle flight, armor soaks crash damage before the airframe gives up.
export const AIRCRAFT = [
  {
    id: 'sparrow', name: 'Sparrow Trainer', kind: 'prop', price: 0,
    blurb: 'Forgiving school plane. Slow to stall, easy to land, honest in a crosswind.',
    maxSpeed: 62, accel: 9, stall: 17, turn: 1.0, agility: 1.0, armor: 60, fuel: 9,
    body: [232, 84, 60], accent: [250, 240, 220], wingSpan: 11, length: 8.4,
  },
  {
    id: 'kite', name: 'Kite Stunt', kind: 'biplane', price: 300,
    blurb: 'Two wings, no fear. Rolls like a top and threads canyon rings for fun.',
    maxSpeed: 68, accel: 11, stall: 15, turn: 1.35, agility: 1.5, armor: 42, fuel: 7,
    body: [245, 178, 44], accent: [120, 40, 90], wingSpan: 9.2, length: 7.2,
  },
  {
    id: 'gull', name: 'Gull Seaplane', kind: 'seaplane', price: 500,
    blurb: 'Floats instead of wheels: the lake and the sea are runways to a Gull.',
    maxSpeed: 58, accel: 8, stall: 16, turn: 0.92, agility: 0.9, armor: 70, fuel: 11,
    body: [64, 160, 190], accent: [240, 248, 250], wingSpan: 12.4, length: 9.6,
  },
  {
    id: 'albatross', name: 'Albatross Cargo', kind: 'cargo', price: 700,
    blurb: 'A flying barn with two engines. Carries anything, shrugs off hard arrivals.',
    maxSpeed: 66, accel: 8.5, stall: 20, turn: 0.8, agility: 0.75, armor: 120, fuel: 16,
    body: [96, 120, 84], accent: [230, 220, 180], wingSpan: 15.5, length: 13.5,
  },
  {
    id: 'falcon', name: 'Falcon Jet', kind: 'jet', price: 900,
    blurb: 'A small, loud arrow. Blisteringly fast, stalls just as fast. Respect it.',
    maxSpeed: 118, accel: 17, stall: 34, turn: 1.05, agility: 1.15, armor: 55, fuel: 8,
    body: [70, 78, 96], accent: [255, 120, 40], wingSpan: 9.8, length: 12.8,
  },
];

export function aircraftById(id) {
  return AIRCRAFT.find((plane) => plane.id === id) || AIRCRAFT[0];
}

// ---------------------------------------------------------------- upgrades
export const UPGRADES = [
  { id: 'engine', name: 'Engine tuning', icon: 'ENG', max: 3, costs: [120, 260, 520],
    blurb: '+8% top speed and climb per level.' },
  { id: 'wing', name: 'Wing kit', icon: 'WNG', max: 3, costs: [100, 220, 460],
    blurb: 'Lower stall speed, sharper turns per level.' },
  { id: 'armor', name: 'Airframe plating', icon: 'ARM', max: 3, costs: [90, 200, 420],
    blurb: '+35% damage tolerance per level.' },
  { id: 'tank', name: 'Long-range tank', icon: 'TNK', max: 3, costs: [80, 180, 380],
    blurb: '+40% fuel per level.' },
];

/** Apply owned upgrade levels to a base aircraft, returning effective flight stats. */
export function effectiveStats(plane, upgrades) {
  const engine = upgrades.engine || 0;
  const wing = upgrades.wing || 0;
  const armor = upgrades.armor || 0;
  const tank = upgrades.tank || 0;
  return {
    ...plane,
    maxSpeed: plane.maxSpeed * (1 + 0.08 * engine),
    accel: plane.accel * (1 + 0.1 * engine),
    stall: plane.stall * (1 - 0.07 * wing),
    turn: plane.turn * (1 + 0.09 * wing),
    agility: plane.agility * (1 + 0.07 * wing),
    armor: plane.armor * (1 + 0.35 * armor),
    fuel: plane.fuel * (1 + 0.4 * tank),
  };
}

// ---------------------------------------------------------------- weather & time
export const WEATHERS = {
  clear: { name: 'Clear', fog: 15000, gust: 0.6, rain: 0, wind: 2 },
  breeze: { name: 'Breeze', fog: 12000, gust: 1.6, rain: 0, wind: 5 },
  fog: { name: 'Valley fog', fog: 2600, gust: 0.4, rain: 0, wind: 1.5 },
  rain: { name: 'Rain', fog: 5200, gust: 2.4, rain: 0.6, wind: 7 },
  storm: { name: 'Storm', fog: 3400, gust: 4.5, rain: 1, wind: 12 },
};

export const TIMES = {
  dawn: { name: 'Dawn', sunAngle: 0.12 },
  day: { name: 'Midday', sunAngle: 0.95 },
  dusk: { name: 'Sunset', sunAngle: 0.1 },
  night: { name: 'Night', sunAngle: -0.35 },
};

// ---------------------------------------------------------------- campaign
// kind drives the objective builder in main.js: rings / delivery / rescue / race / tour.
// par = seconds for three stars, twoStar = seconds for two; finishing at all earns one.
export const MISSIONS = [
  { id: 'm01', name: 'First Wings', kind: 'rings', rings: 3, start: 'runway', finish: 'land',
    time: 'day', weather: 'clear', par: 150, twoStar: 230, reward: 120,
    brief: 'Take off from Vale Field, thread three gold rings over the meadow, and bring her home to the runway.' },
  { id: 'm02', name: 'River Run', kind: 'rings', rings: 6, start: 'air', finish: 'none',
    time: 'day', weather: 'breeze', par: 110, twoStar: 170, reward: 150,
    brief: 'Six rings hug the river bends. Stay low, stay smooth, mind the pine trees on the banks.' },
  { id: 'm03', name: 'City Delivery', kind: 'delivery', rings: 3, start: 'runway', finish: 'land',
    time: 'dusk', weather: 'clear', par: 190, twoStar: 280, reward: 200,
    brief: 'Carry the medicine crate over Port Sable and drop it on the lit pad (X), then land back at Vale Field.' },
  { id: 'm04', name: 'Canyon Rush', kind: 'rings', rings: 8, start: 'air', finish: 'none',
    time: 'day', weather: 'breeze', par: 130, twoStar: 200, reward: 220,
    brief: 'Eight rings snake through the northern canyon. The walls are close and the gusts are rude.' },
  { id: 'm05', name: 'Rescue at Pine Lake', kind: 'rescue', rings: 4, start: 'air', finish: 'land',
    time: 'dawn', weather: 'fog', par: 210, twoStar: 300, reward: 240,
    brief: 'A hiker waits by Pine Lake in the fog. Fly the low gates slowly, then land on the shore strip.' },
  { id: 'm06', name: 'Night Landing', kind: 'rings', rings: 4, start: 'air', finish: 'land',
    time: 'night', weather: 'clear', par: 170, twoStar: 250, reward: 260,
    brief: 'Four rings by moonlight, then a landing on the lamp-lit runway. Trust your instruments.' },
  { id: 'm07', name: 'Storm Courier', kind: 'delivery', rings: 5, start: 'runway', finish: 'none',
    time: 'day', weather: 'rain', par: 180, twoStar: 260, reward: 300,
    brief: 'The lighthouse crew needs supplies and the rain does not care. Drop the crate (X) through the squall.' },
  { id: 'm08', name: 'Sunset Slalom', kind: 'rings', rings: 10, start: 'air', finish: 'none',
    time: 'dusk', weather: 'clear', par: 140, twoStar: 210, reward: 320,
    brief: 'Ten tight rings over the vineyards as the sun goes down. A clean line is a fast line.' },
  { id: 'm09', name: 'Mountain Post', kind: 'delivery', rings: 6, start: 'air', finish: 'none',
    time: 'day', weather: 'breeze', par: 200, twoStar: 290, reward: 360,
    brief: 'Mail for the snow-peak observatory. Climb high, thread the summit rings, drop the sack (X).' },
  { id: 'm10', name: 'Race the Kite', kind: 'race', rings: 8, start: 'air', finish: 'none',
    time: 'day', weather: 'clear', par: 125, twoStar: 170, reward: 400,
    brief: 'Rival pilot Vex flies the same eight rings. Beat her to the last one — she does not lift off.' },
  { id: 'm11', name: 'Grand Tour of the Vale', kind: 'tour', rings: 14, start: 'runway', finish: 'land',
    time: 'day', weather: 'breeze', par: 320, twoStar: 450, reward: 500,
    brief: 'The full postcard: sea cliffs, the city, the river, the peaks, and home before your fuel complains.' },
  { id: 'm12', name: 'Midnight Storm', kind: 'rings', rings: 10, start: 'air', finish: 'land',
    time: 'night', weather: 'storm', par: 240, twoStar: 340, reward: 650,
    brief: 'The final exam. Ten rings in a midnight storm, then land on a wet runway. Earn your wings.' },
];

// ---------------------------------------------------------------- achievements
export const ACHIEVEMENTS = [
  { id: 'first-flight', name: 'First Flight', desc: 'Take off for the first time.' },
  { id: 'first-landing', name: 'Wheels Down', desc: 'Land on the runway and stop.' },
  { id: 'butter', name: 'Butter Landing', desc: 'Touch down slower than 1.2 m/s sink.' },
  { id: 'rings-25', name: 'Ring Runner', desc: 'Fly through 25 rings in total.' },
  { id: 'rings-150', name: 'Ring Master', desc: 'Fly through 150 rings in total.' },
  { id: 'night-owl', name: 'Night Owl', desc: 'Complete a mission at night.' },
  { id: 'storm-rider', name: 'Storm Rider', desc: 'Complete a mission in a storm.' },
  { id: 'high-flyer', name: 'High Flyer', desc: 'Climb above 1,200 m.' },
  { id: 'speed-demon', name: 'Speed Demon', desc: 'Exceed 100 m/s (360 km/h).' },
  { id: 'race-winner', name: 'Beat Vex', desc: 'Win the race against rival pilot Vex.' },
  { id: 'daily-pilot', name: 'Daily Pilot', desc: 'Complete a daily seeded challenge.' },
  { id: 'vale-legend', name: 'Legend of the Vale', desc: 'Finish all twelve campaign missions.' },
];

// ---------------------------------------------------------------- codex / help
export const CODEX = [
  { title: 'Controls', body: [
    'W / S or Arrow Up / Down — climb and descend (nose up / nose down).',
    'A / D or Arrow Left / Right — bank left and right. Banking is how you turn.',
    'Q / E — rudder yaw for fine alignment on final approach.',
    'Shift / Ctrl or mouse wheel — throttle up and down. B — wheel brakes.',
    'G — landing gear. F — flaps (slower stall, more drag). C — chase / cockpit camera.',
    'X — drop the cargo crate on delivery missions. P or Esc — pause. M — mute.',
    'Mouse: hold the left button and move to steer; click menus to choose.',
  ] },
  { title: 'Staying airborne', body: [
    'Lift comes from speed. Below the stall speed the wing gives up: the nose drops,',
    'the horn sounds, and you sink. Lower the nose, add throttle, regain speed.',
    'Flaps lower the stall speed for landing but add drag — use them on approach.',
    'Steep climbs bleed speed; steep dives build it. Watch the airspeed tape.',
    'Fuel burns faster at full throttle. An empty tank means a quiet glide home.',
  ] },
  { title: 'Landing', body: [
    'Line up with the runway from far out, gear down, flaps out, throttle low.',
    'Aim for the white threshold stripes. Touch down gently, nose slightly up,',
    'sink under 3 m/s. Roll out and brake with B. Seaplanes may land on water.',
    'The PAPI lights beside the runway show your glide path: two white, two red',
    'is perfect; all red means you are too low, all white too high.',
  ] },
  { title: 'Weather & time', body: [
    'Fog shrinks the world to a grey room — fly the compass and the minimap.',
    'Rain and storms bring gusts that shove the airframe; correct early, gently.',
    'At dusk and night the city, runway lamps and your own nav lights come on.',
    'Wind pushes you sideways on approach. Crab into it, then straighten late.',
  ] },
  { title: 'Rings, stars & coins', body: [
    'Gold ring next, cyan rings after. Fly through the middle for a score bonus.',
    'Missions award one to three stars for speed and a clean airframe.',
    'Coins buy new aircraft and upgrades in the hangar. They persist between visits.',
    'The daily challenge is seeded by the date: same course for every pilot today.',
  ] },
];

export const RIVAL_NAME = 'Vex';
