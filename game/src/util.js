// util.js — small math, seeded randomness and value-noise helpers shared by every module.
// Everything in the game is deterministic from a seed: the world, the daily challenge and the
// screenshot scenes all rebuild identically on every machine, with no assets and no network.

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export function clamp(value, low, high) {
  return value < low ? low : value > high ? high : value;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Wrap an angle to [-PI, PI). */
export function wrapAngle(angle) {
  let a = angle % TAU;
  if (a >= Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  return a;
}

/** Shortest signed turn from one heading to another, in radians. */
export function angleDelta(from, to) {
  return wrapAngle(to - from);
}

export function distance2d(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return Math.sqrt(dx * dx + dz * dz);
}

export function distance3d(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Deterministic 32-bit hash of two integers, returning a float in [0, 1). */
export function hash2(ix, iz, seed = 0) {
  let h = (ix * 374761393 + iz * 668265263 + seed * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Seeded PRNG (mulberry32) for course generation and decoration placement. */
export function makeRng(seed) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fade(t) {
  return t * t * (3 - 2 * t);
}

/** Smooth value noise in [0, 1) sampled at any scale; the backbone of the terrain. */
export function valueNoise(x, z, seed = 0) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  const ux = fade(fx);
  const uz = fade(fz);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

/** Fractal noise: several octaves of value noise summed, still in roughly [0, 1). */
export function fractalNoise(x, z, octaves, seed = 0) {
  let sum = 0;
  let amplitude = 0.55;
  let frequency = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise(x * frequency, z * frequency, seed + i * 101) * amplitude;
    norm += amplitude;
    amplitude *= 0.52;
    frequency *= 2.13;
  }
  return sum / norm;
}

/** Ridged noise in [0, 1]: sharp crests, used for the snow-capped mountain ranges. */
export function ridgedNoise(x, z, seed = 0) {
  const n = fractalNoise(x, z, 4, seed);
  const ridge = 1 - Math.abs(2 * n - 1);
  return ridge * ridge;
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--';
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

export function formatClock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  const tenth = Math.floor((seconds - total) * 10);
  return `${minutes}:${String(rest).padStart(2, '0')}.${tenth}`;
}

/** Heading in degrees, 0 = north, clockwise, padded to three digits for the compass tape. */
export function headingDegrees(headingRad) {
  const deg = ((headingRad / DEG) % 360 + 360) % 360;
  return deg;
}

export function compassLabel(deg) {
  const points = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return points[Math.round(deg / 45) % 8];
}

/** Mix two [r,g,b] colours; returns a CSS rgb() string. */
export function mixColor(a, b, t) {
  const r = Math.round(lerp(a[0], b[0], t));
  const g = Math.round(lerp(a[1], b[1], t));
  const bl = Math.round(lerp(a[2], b[2], t));
  return `rgb(${r},${g},${bl})`;
}

export function shadeColor(rgb, factor) {
  const r = clamp(Math.round(rgb[0] * factor), 0, 255);
  const g = clamp(Math.round(rgb[1] * factor), 0, 255);
  const b = clamp(Math.round(rgb[2] * factor), 0, 255);
  return `rgb(${r},${g},${b})`;
}

export function rgba(rgb, alpha) {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;
}

/** Ease-out cubic for UI panel entrances and score floaters. */
export function easeOutCubic(t) {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}
