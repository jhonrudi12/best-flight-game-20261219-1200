// world.js — the Vale itself, one seeded valley to learn by heart: snow peaks north, a river
// winding to the sea in the west, Pine Lake, the town of Port Sable, Vale Field runway),
// plus the colour palettes for dawn, day, dusk and night. Terrain height is an analytic
// function, so physics, rendering and the minimap all agree without storing a heightmap.

import { clamp, lerp, smoothstep, fractalNoise, ridgedNoise, hash2, makeRng } from './util.js';

export const WORLD_SEED = 20261219;
export const WATER_LEVEL = 3;

// Vale Field: runway runs east-west (heading 090 / 270) centred on the origin.
export const RUNWAY = {
  x: 0, z: 0, length: 900, width: 46, heading: Math.PI / 2, elevation: 26,
};

// Port Sable, the little harbour town south-east of the field.
export const CITY = { x: 1500, z: 1150, radius: 620 };

// Pine Lake, north-west, with its shore strip for the rescue mission.
export const LAKE = { x: -1900, z: -1500, radius: 520 };

// The observatory on the highest northern peak.
export const OBSERVATORY = { x: 900, z: -3400 };

/** Distance from a point to the river centreline (a sine meander flowing west to the sea). */
export function riverDistance(x, z) {
  const centreZ = 420 * Math.sin(x / 950) + 180 * Math.sin(x / 380 + 1.7) - 500;
  return Math.abs(z - centreZ);
}

/** Raw rolling-hills height before landmarks flatten or carve it. */
function baseHeight(x, z) {
  const hills = fractalNoise(x / 1500 + 40, z / 1500 + 40, 4, WORLD_SEED);
  let height = 18 + hills * 130;
  // Northern range: ridged peaks that grow with distance north of the valley.
  const northness = smoothstep(-900, -3600, z);
  const ridge = ridgedNoise(x / 1100 + 9, z / 1100 + 9, WORLD_SEED + 7);
  height += northness * (120 + ridge * 780);
  // Eastern foothills, gentler.
  const eastness = smoothstep(2200, 5200, x);
  height += eastness * (60 + ridgedNoise(x / 1300, z / 1300, WORLD_SEED + 13) * 330);
  // Southern vineyard terraces: soft, low.
  const southness = smoothstep(1600, 4200, z);
  height += southness * fractalNoise(x / 900, z / 900, 3, WORLD_SEED + 21) * 90;
  // The sea in the west: land falls away under the water.
  const westness = smoothstep(-2400, -4600, x);
  height = lerp(height, -26, westness);
  return height;
}

/** Terrain height in metres at (x, z). The single source of truth for ground collision. */
export function terrainHeight(x, z) {
  let height = baseHeight(x, z);
  // River valley carve.
  const river = riverDistance(x, z);
  const riverBlend = smoothstep(260, 40, river);
  height = lerp(height, WATER_LEVEL - 2, riverBlend * 0.92);
  // Pine Lake basin.
  const lakeDist = Math.hypot(x - LAKE.x, z - LAKE.z);
  const lakeBlend = smoothstep(LAKE.radius + 260, LAKE.radius * 0.55, lakeDist);
  height = lerp(height, WATER_LEVEL - 4, lakeBlend);
  // Airport plateau: flat grass apron around the runway.
  const airDist = Math.hypot(x - RUNWAY.x, (z - RUNWAY.z) * 1.35);
  const airBlend = smoothstep(1550, 720, airDist);
  height = lerp(height, RUNWAY.elevation, airBlend);
  // Town plateau for Port Sable.
  const cityDist = Math.hypot(x - CITY.x, z - CITY.z);
  const cityBlend = smoothstep(CITY.radius + 320, CITY.radius * 0.7, cityDist);
  height = lerp(height, 30, cityBlend * 0.94);
  return height;
}

/** True when the point is over open water (sea, lake or river surface). */
export function isWater(x, z) {
  return terrainHeight(x, z) < WATER_LEVEL;
}

/** True when (x, z) is on the paved runway strip itself. */
export function onRunway(x, z) {
  return Math.abs(x - RUNWAY.x) <= RUNWAY.length / 2 && Math.abs(z - RUNWAY.z) <= RUNWAY.width / 2;
}

/** Ground surface height an aircraft rests on: runway slab, water, or terrain. */
export function groundHeight(x, z) {
  if (onRunway(x, z)) return RUNWAY.elevation + 0.4;
  const terrain = terrainHeight(x, z);
  return Math.max(terrain, WATER_LEVEL);
}

// ------------------------------------------------------------ decoration fields
// Buildings, trees and clouds are generated from cell hashes on demand, so the world is
// endless-looking yet identical every visit, and nothing needs to be stored.

const buildingCache = new Map();

/** Port Sable's buildings: a seeded street grid with harbour blocks near the water. */
export function cityBuildings() {
  if (buildingCache.has('city')) return buildingCache.get('city');
  const rng = makeRng(WORLD_SEED + 555);
  const buildings = [];
  for (let gx = -5; gx <= 5; gx += 1) {
    for (let gz = -5; gz <= 5; gz += 1) {
      const bx = CITY.x + gx * 108 + (rng() - 0.5) * 26;
      const bz = CITY.z + gz * 108 + (rng() - 0.5) * 26;
      const dist = Math.hypot(bx - CITY.x, bz - CITY.z);
      if (dist > CITY.radius) continue;
      if (rng() < 0.16) continue; // little parks and empty lots
      const downtown = 1 - dist / CITY.radius;
      const height = 16 + rng() * 26 + downtown * downtown * 95;
      buildings.push({
        x: bx, z: bz,
        w: 34 + rng() * 30, d: 34 + rng() * 30,
        h: height,
        tone: rng(),
        roof: rng(),
        seed: Math.floor(rng() * 100000),
      });
    }
  }
  // The lighthouse on the harbour point, west of town.
  buildings.push({ x: CITY.x - 780, z: CITY.z + 420, w: 16, d: 16, h: 74, tone: 0.95, roof: 0.1, seed: 777, lighthouse: true });
  buildingCache.set('city', buildings);
  return buildings;
}

/** Deterministic pine trees in a 130 m cell, or null where the land is bare. */
export function treeInCell(cellX, cellZ) {
  const roll = hash2(cellX, cellZ, WORLD_SEED + 31);
  if (roll > 0.42) return null;
  const x = cellX * 130 + hash2(cellX, cellZ, 41) * 130;
  const z = cellZ * 130 + hash2(cellX, cellZ, 43) * 130;
  const height = terrainHeight(x, z);
  if (height < WATER_LEVEL + 2 || height > 430) return null; // no trees in water or on peaks
  if (onRunway(x, z) || Math.hypot(x, z * 1.6) < 620) return null; // keep the field clear
  if (Math.hypot(x - CITY.x, z - CITY.z) < CITY.radius + 40) return null;
  const size = 0.75 + hash2(cellX, cellZ, 47) * 0.9;
  return { x, z, y: height, size, tone: hash2(cellX, cellZ, 53) };
}

/** Clouds live on a coarse grid and wrap around the aircraft; positions are pure hashes. */
export function cloudInCell(cellX, cellZ) {
  const roll = hash2(cellX, cellZ, WORLD_SEED + 61);
  if (roll > 0.55) return null;
  return {
    x: cellX * 900 + hash2(cellX, cellZ, 67) * 900,
    z: cellZ * 900 + hash2(cellX, cellZ, 71) * 900,
    y: 560 + hash2(cellX, cellZ, 73) * 340,
    scale: 130 + hash2(cellX, cellZ, 79) * 220,
    puffs: 4 + Math.floor(hash2(cellX, cellZ, 83) * 4),
    seed: Math.floor(hash2(cellX, cellZ, 89) * 10000),
  };
}

// ------------------------------------------------------------ palettes
// Each time of day is a full palette: sky gradient, fog, sun, terrain ramp, water, lights.
export const PALETTES = {
  dawn: {
    skyTop: [58, 74, 128], skyMid: [196, 138, 122], skyLow: [252, 196, 140],
    fog: [232, 178, 150], sun: [255, 190, 120], sunGlow: [255, 160, 90],
    grassLow: [86, 128, 70], grassHigh: [128, 142, 82], rock: [112, 96, 92], snow: [250, 240, 238],
    sand: [214, 190, 140], water: [70, 110, 140], waterDeep: [44, 78, 112],
    tree: [44, 86, 52], treeDark: [30, 62, 40], cloud: [252, 224, 205], cloudShade: [206, 168, 168],
    ambient: 0.82, lights: 0.55, stars: 0.15,
  },
  day: {
    skyTop: [52, 118, 196], skyMid: [110, 172, 228], skyLow: [196, 228, 246],
    fog: [190, 220, 240], sun: [255, 248, 220], sunGlow: [255, 240, 190],
    grassLow: [74, 140, 66], grassHigh: [140, 168, 84], rock: [122, 112, 104], snow: [252, 252, 255],
    sand: [226, 204, 150], water: [46, 128, 178], waterDeep: [28, 92, 148],
    tree: [36, 98, 52], treeDark: [24, 72, 40], cloud: [255, 255, 255], cloudShade: [206, 222, 238],
    ambient: 1.0, lights: 0.0, stars: 0.0,
  },
  dusk: {
    skyTop: [44, 48, 104], skyMid: [150, 84, 110], skyLow: [252, 150, 84],
    fog: [226, 150, 118], sun: [255, 150, 80], sunGlow: [255, 110, 60],
    grassLow: [70, 104, 58], grassHigh: [116, 118, 66], rock: [104, 84, 84], snow: [246, 220, 214],
    sand: [206, 172, 126], water: [62, 92, 134], waterDeep: [38, 62, 102],
    tree: [36, 72, 46], treeDark: [24, 52, 34], cloud: [250, 196, 170], cloudShade: [170, 122, 138],
    ambient: 0.74, lights: 0.85, stars: 0.35,
  },
  night: {
    skyTop: [6, 10, 30], skyMid: [16, 26, 56], skyLow: [34, 48, 82],
    fog: [26, 36, 60], sun: [226, 234, 248], sunGlow: [150, 170, 210],
    grassLow: [30, 52, 40], grassHigh: [44, 66, 46], rock: [52, 54, 66], snow: [196, 208, 228],
    sand: [96, 92, 76], water: [18, 38, 66], waterDeep: [10, 26, 50],
    tree: [18, 40, 30], treeDark: [12, 30, 22], cloud: [52, 62, 88], cloudShade: [34, 42, 64],
    ambient: 0.5, lights: 1.0, stars: 1.0,
  },
};

/** Blend a palette toward grey murk for fog, rain and storm. */
export function weatherPalette(base, weatherId) {
  if (weatherId === 'clear' || weatherId === 'breeze') return base;
  const grey = weatherId === 'fog' ? [168, 176, 182] : [96, 106, 118];
  const amount = weatherId === 'fog' ? 0.55 : weatherId === 'rain' ? 0.42 : 0.55;
  const mixed = { ...base };
  for (const key of Object.keys(base)) {
    if (Array.isArray(base[key])) {
      mixed[key] = base[key].map((channel, i) => Math.round(lerp(channel, grey[i], amount * (key.startsWith('sky') || key === 'fog' ? 1 : 0.55))));
    }
  }
  mixed.ambient = base.ambient * (weatherId === 'storm' ? 0.78 : 0.88);
  mixed.stars = 0;
  return mixed;
}

/** Terrain colour for a height/slope, before fog and slope shading. */
export function terrainColor(height, slope, palette, x, z) {
  if (height < WATER_LEVEL + 1.5) {
    // Shoreline sand, then the renderer draws the water sheet above the bed.
    return palette.sand;
  }
  let color;
  if (height < 120) {
    color = palette.grassLow;
  } else if (height < 300) {
    const t = (height - 120) / 180;
    color = [
      lerp(palette.grassLow[0], palette.grassHigh[0], t),
      lerp(palette.grassLow[1], palette.grassHigh[1], t),
      lerp(palette.grassLow[2], palette.grassHigh[2], t),
    ];
  } else if (height < 520) {
    const t = (height - 300) / 220;
    color = [
      lerp(palette.grassHigh[0], palette.rock[0], t),
      lerp(palette.grassHigh[1], palette.rock[1], t),
      lerp(palette.grassHigh[2], palette.rock[2], t),
    ];
  } else {
    color = palette.rock;
  }
  // Snow settles on high, flatter ground; steep faces stay bare rock.
  const snowLine = 500 + fractalNoise(x / 700, z / 700, 2, WORLD_SEED + 97) * 160;
  if (height > snowLine && slope < 0.85) {
    const t = clamp((height - snowLine) / 140, 0, 1) * (1 - slope * 0.55);
    color = [
      lerp(color[0], palette.snow[0], t),
      lerp(color[1], palette.snow[1], t),
      lerp(color[2], palette.snow[2], t),
    ];
  }
  // Vineyard stripes on the southern terraces.
  if (z > 1700 && height > WATER_LEVEL + 4 && height < 240) {
    const stripe = Math.sin((x + z * 0.35) / 46) > 0 ? 0.92 : 1.06;
    color = [color[0] * stripe, color[1] * stripe, color[2] * stripe];
  }
  // Steep ground reads as rock regardless of altitude.
  if (slope > 0.9) {
    const t = clamp((slope - 0.9) / 0.9, 0, 0.8);
    color = [
      lerp(color[0], palette.rock[0], t),
      lerp(color[1], palette.rock[1], t),
      lerp(color[2], palette.rock[2], t),
    ];
  }
  return color;
}
