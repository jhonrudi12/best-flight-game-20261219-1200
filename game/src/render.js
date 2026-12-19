// render.js — the whole visual world on a plain 2D canvas: a small software 3D pipeline
// (camera basis, near-plane polygon clipping, painter's sorting) drawing a seeded
// heightfield with snow peaks, river, sea and lake; Port Sable's lit buildings; pine
// forests; Vale Field's runway with lamps and PAPI lights; target rings; a polygonal
// aircraft model per type; clouds, rain and particles; then the cockpit instruments
// and the chase-camera HUD (compass tape, speed/altitude tapes, minimap, warnings).

import { clamp, lerp, wrapAngle, hash2, shadeColor, rgba, headingDegrees, compassLabel, formatTime } from './util.js';
import {
  terrainHeight, terrainColor, cityBuildings, treeInCell, cloudInCell,
  RUNWAY, CITY, LAKE, OBSERVATORY, WATER_LEVEL,
} from './world.js';
import { altitudeAgl, flightWarnings } from './flight.js';

// ------------------------------------------------------------------ camera
export class Camera {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.cx = width / 2;
    this.cy = height / 2;
    this.focal = height * 0.92;
    this.pos = [0, 0, 0];
    this.right = [1, 0, 0];
    this.up = [0, 1, 0];
    this.fwd = [0, 0, -1];
  }

  /** Place the camera at pos looking along heading/pitch with roll (radians). */
  set(pos, heading, pitch, roll) {
    this.pos = pos;
    const cp = Math.cos(pitch);
    this.fwd = [Math.sin(heading) * cp, Math.sin(pitch), -Math.cos(heading) * cp];
    let right = [-this.fwd[2], 0, this.fwd[0]];
    const rl = Math.hypot(right[0], right[2]) || 1;
    right = [right[0] / rl, 0, right[2] / rl];
    const up = [
      right[1] * this.fwd[2] - right[2] * this.fwd[1],
      right[2] * this.fwd[0] - right[0] * this.fwd[2],
      right[0] * this.fwd[1] - right[1] * this.fwd[0],
    ];
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    this.right = [
      right[0] * cr - up[0] * sr,
      right[1] * cr - up[1] * sr,
      right[2] * cr - up[2] * sr,
    ];
    this.up = [
      right[0] * sr + up[0] * cr,
      right[1] * sr + up[1] * cr,
      right[2] * sr + up[2] * cr,
    ];
  }

  /** World point -> camera space [right, up, depth]. */
  toCamera(x, y, z) {
    const dx = x - this.pos[0];
    const dy = y - this.pos[1];
    const dz = z - this.pos[2];
    return [
      dx * this.right[0] + dy * this.right[1] + dz * this.right[2],
      dx * this.up[0] + dy * this.up[1] + dz * this.up[2],
      dx * this.fwd[0] + dy * this.fwd[1] + dz * this.fwd[2],
    ];
  }

  projectCam(point) {
    const depth = Math.max(point[2], 0.1);
    return {
      x: this.cx + (point[0] / depth) * this.focal,
      y: this.cy - (point[1] / depth) * this.focal,
      depth,
      scale: this.focal / depth,
    };
  }

  project(x, y, z) {
    const cam = this.toCamera(x, y, z);
    if (cam[2] < 0.5) return null;
    return this.projectCam(cam);
  }
}

/** Clip a camera-space polygon against the near plane; returns screen points. */
function clipAndProject(camera, points3d) {
  let poly = points3d.map((p) => camera.toCamera(p[0], p[1], p[2]));
  const near = 1.2;
  const clipped = [];
  for (let i = 0; i < poly.length; i += 1) {
    const current = poly[i];
    const previous = poly[(i + poly.length - 1) % poly.length];
    const currentIn = current[2] >= near;
    const previousIn = previous[2] >= near;
    if (currentIn !== previousIn) {
      const t = (near - previous[2]) / (current[2] - previous[2]);
      clipped.push([
        lerp(previous[0], current[0], t),
        lerp(previous[1], current[1], t),
        near,
      ]);
    }
    if (currentIn) clipped.push(current);
  }
  poly = clipped;
  if (poly.length < 3) return null;
  return poly.map((p) => camera.projectCam(p));
}

function fillPolygon(ctx, screenPoints, fillStyle) {
  ctx.beginPath();
  ctx.moveTo(screenPoints[0].x, screenPoints[0].y);
  for (let i = 1; i < screenPoints.length; i += 1) ctx.lineTo(screenPoints[i].x, screenPoints[i].y);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
}

function fogMix(color, fogColor, distance, fogDistance) {
  const t = clamp(1 - Math.exp(-distance / (fogDistance * 0.62)), 0, 1);
  if (t < 0.01) return color;
  return [
    lerp(color[0], fogColor[0], t),
    lerp(color[1], fogColor[1], t),
    lerp(color[2], fogColor[2], t),
  ];
}

function rgbString(color) {
  return `rgb(${Math.round(color[0])},${Math.round(color[1])},${Math.round(color[2])})`;
}

// ------------------------------------------------------------------ renderer
export class Renderer {
  constructor() {
    this.nearGrid = this.makeGrid(78, 52);
    this.farGrid = this.makeGrid(430, 40);
    this.minimapCache = null;
    this.minimapKey = '';
    this.frame = 0;
  }

  makeGrid(spacing, cells) {
    const order = [];
    for (let j = 0; j < cells; j += 1) {
      for (let i = 0; i < cells; i += 1) {
        const dx = i - cells / 2;
        const dz = j - cells / 2;
        order.push({ i, j, dist: Math.hypot(dx, dz) });
      }
    }
    order.sort((a, b) => b.dist - a.dist);
    return {
      spacing, cells, order,
      centerX: null, centerZ: null,
      heights: new Float32Array((cells + 1) * (cells + 1)),
      colors: new Array(cells * cells).fill(null),
      colorKey: '',
    };
  }

  refreshGrid(grid, focusX, focusZ, palette, paletteKey) {
    const centerX = Math.round(focusX / grid.spacing) * grid.spacing;
    const centerZ = Math.round(focusZ / grid.spacing) * grid.spacing;
    const moved = grid.centerX !== centerX || grid.centerZ !== centerZ;
    if (!moved && grid.colorKey === paletteKey) return;
    const { cells, spacing } = grid;
    const originX = centerX - (cells / 2) * spacing;
    const originZ = centerZ - (cells / 2) * spacing;
    if (moved) {
      for (let j = 0; j <= cells; j += 1) {
        for (let i = 0; i <= cells; i += 1) {
          grid.heights[j * (cells + 1) + i] = terrainHeight(originX + i * spacing, originZ + j * spacing);
        }
      }
      grid.centerX = centerX;
      grid.centerZ = centerZ;
      grid.originX = originX;
      grid.originZ = originZ;
    }
    // Cell colours depend on the palette, so rebuild them when either changes.
    for (let j = 0; j < cells; j += 1) {
      for (let i = 0; i < cells; i += 1) {
        const h00 = grid.heights[j * (cells + 1) + i];
        const h10 = grid.heights[j * (cells + 1) + i + 1];
        const h01 = grid.heights[(j + 1) * (cells + 1) + i];
        const h11 = grid.heights[(j + 1) * (cells + 1) + i + 1];
        const avg = (h00 + h10 + h01 + h11) / 4;
        const slope = Math.max(Math.abs(h10 - h00), Math.abs(h01 - h00)) / spacing;
        const wx = grid.originX + (i + 0.5) * spacing;
        const wz = grid.originZ + (j + 0.5) * spacing;
        let color;
        if (avg < WATER_LEVEL - 0.5) {
          const depthT = clamp((WATER_LEVEL - avg) / 26, 0, 1);
          color = [
            lerp(palette.water[0], palette.waterDeep[0], depthT),
            lerp(palette.water[1], palette.waterDeep[1], depthT),
            lerp(palette.water[2], palette.waterDeep[2], depthT),
          ];
          // A hint of sparkle so big water does not read as flat paint.
          const sparkle = 0.96 + hash2(i + Math.round(grid.originX), j + Math.round(grid.originZ), 7) * 0.09;
          color = [color[0] * sparkle, color[1] * sparkle, color[2] * sparkle];
        } else {
          color = terrainColor(avg, slope, palette, wx, wz);
          const shade = clamp(1 - ((h10 - h00) / spacing) * 0.55 - ((h01 - h00) / spacing) * 0.4, 0.58, 1.22);
          const light = shade * (0.55 + palette.ambient * 0.5);
          const patch = avg < 260 ? 0.88 + hash2(Math.floor(wx / 340), Math.floor(wz / 340), 23) * 0.26 : 1;
          color = [color[0] * light * patch, color[1] * light * patch, color[2] * light * (2 - patch) * 0.96];
        }
        grid.colors[j * cells + i] = color;
      }
    }
    grid.colorKey = paletteKey;
  }

  drawGrid(ctx, camera, grid, palette, fogDistance) {
    const { cells, spacing } = grid;
    for (const cell of grid.order) {
      const { i, j } = cell;
      const x0 = grid.originX + i * spacing;
      const z0 = grid.originZ + j * spacing;
      const x1 = x0 + spacing;
      const z1 = z0 + spacing;
      const h00 = grid.heights[j * (cells + 1) + i];
      const h10 = grid.heights[j * (cells + 1) + i + 1];
      const h01 = grid.heights[(j + 1) * (cells + 1) + i];
      const h11 = grid.heights[(j + 1) * (cells + 1) + i + 1];
      const centreDepth = camera.toCamera(x0 + spacing / 2, (h00 + h11) / 2, z0 + spacing / 2)[2];
      if (centreDepth < -spacing * 1.6) continue;
      const screen = clipAndProject(camera, [
        [x0, h00, z0], [x1, h10, z0], [x1, h11, z1], [x0, h01, z1],
      ]);
      if (!screen) continue;
      const distance = Math.hypot(x0 + spacing / 2 - camera.pos[0], z0 + spacing / 2 - camera.pos[2]);
      const color = fogMix(grid.colors[j * cells + i], palette.fog, distance, fogDistance);
      fillPolygon(ctx, screen, rgbString(color));
    }
  }

  drawSky(ctx, width, height, camera, view) {
    const { palette, timeId } = view;
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, rgbString(palette.skyTop));
    gradient.addColorStop(0.52, rgbString(palette.skyMid));
    gradient.addColorStop(0.78, rgbString(palette.skyLow));
    gradient.addColorStop(1, rgbString(palette.fog));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    // Stars, pinned to the sky sphere so they wheel as you turn.
    if (palette.stars > 0.03) {
      ctx.fillStyle = `rgba(255,255,255,${0.85 * palette.stars})`;
      for (let i = 0; i < 220; i += 1) {
        const azimuth = hash2(i, 3, 101) * Math.PI * 2;
        const elevation = 0.06 + hash2(i, 5, 103) * 1.25;
        const dir = [
          Math.sin(azimuth) * Math.cos(elevation),
          Math.sin(elevation),
          -Math.cos(azimuth) * Math.cos(elevation),
        ];
        const point = camera.project(
          camera.pos[0] + dir[0] * 9000,
          camera.pos[1] + dir[1] * 9000,
          camera.pos[2] + dir[2] * 9000,
        );
        if (!point || point.x < 0 || point.x > width || point.y < 0 || point.y > height * 0.8) continue;
        const size = hash2(i, 7, 107) > 0.9 ? 2 : 1.2;
        ctx.fillRect(point.x, point.y, size, size);
      }
    }

    // Sun by day, moon by night: azimuth follows the time of day.
    const sunAzimuth = { dawn: Math.PI / 2, day: Math.PI * 0.92, dusk: -Math.PI / 2, night: Math.PI / 3 }[timeId];
    const sunElevation = { dawn: 0.1, day: 0.82, dusk: 0.07, night: 0.55 }[timeId];
    const sunDir = [
      Math.sin(sunAzimuth) * Math.cos(sunElevation),
      Math.sin(sunElevation),
      -Math.cos(sunAzimuth) * Math.cos(sunElevation),
    ];
    const sunPoint = camera.project(
      camera.pos[0] + sunDir[0] * 9000,
      camera.pos[1] + sunDir[1] * 9000,
      camera.pos[2] + sunDir[2] * 9000,
    );
    if (sunPoint) {
      const radius = timeId === 'night' ? height * 0.035 : height * 0.052;
      const glow = ctx.createRadialGradient(sunPoint.x, sunPoint.y, 0, sunPoint.x, sunPoint.y, radius * 7);
      glow.addColorStop(0, rgba(palette.sunGlow, timeId === 'night' ? 0.35 : 0.75));
      glow.addColorStop(1, rgba(palette.sunGlow, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(sunPoint.x - radius * 7, sunPoint.y - radius * 7, radius * 14, radius * 14);
      ctx.beginPath();
      ctx.arc(sunPoint.x, sunPoint.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = rgbString(palette.sun);
      ctx.fill();
      if (timeId === 'night') {
        // Crescent shadow bite.
        ctx.beginPath();
        ctx.arc(sunPoint.x + radius * 0.45, sunPoint.y - radius * 0.2, radius * 0.86, 0, Math.PI * 2);
        ctx.fillStyle = rgbString(palette.skyTop);
        ctx.fill();
      }
    }
  }

  /** The sea sheet to the horizon, drawn under the terrain grids. */
  drawSeaSheet(ctx, camera, palette) {
    const reach = 26000;
    const cx = camera.pos[0];
    const cz = camera.pos[2];
    const screen = clipAndProject(camera, [
      [cx - reach, WATER_LEVEL, cz - reach],
      [cx + reach, WATER_LEVEL, cz - reach],
      [cx + reach, WATER_LEVEL, cz + reach],
      [cx - reach, WATER_LEVEL, cz + reach],
    ]);
    if (screen) fillPolygon(ctx, screen, rgbString(palette.waterDeep));
  }

  drawBox(ctx, camera, box, palette, fogDistance, view) {
    // box: {x,z,w,d,h,tone,roof,seed,lighthouse}; ground sits at town plateau ~30.
    const groundY = box.lighthouse ? 6 : 29;
    const x0 = box.x - box.w / 2;
    const x1 = box.x + box.w / 2;
    const z0 = box.z - box.d / 2;
    const z1 = box.z + box.d / 2;
    const y0 = groundY;
    const y1 = groundY + box.h;
    const distance = Math.hypot(box.x - camera.pos[0], box.z - camera.pos[2]);
    if (distance > fogDistance * 1.15) return;
    let wall;
    let roofColor;
    if (box.lighthouse) {
      wall = [238, 236, 230];
      roofColor = [196, 52, 48];
    } else {
      const tones = [
        [196, 178, 158], [176, 160, 150], [150, 158, 172], [206, 188, 166],
        [168, 142, 128], [140, 156, 168], [188, 170, 146], [158, 150, 160],
      ];
      wall = tones[Math.floor(box.tone * tones.length) % tones.length];
      roofColor = box.roof > 0.6 ? [128, 74, 60] : [92, 96, 108];
    }
    const light = 0.45 + palette.ambient * 0.62;
    const faces = [];
    // West / east / north / south walls, only those facing the camera.
    if (camera.pos[0] < box.x) faces.push({ pts: [[x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1]], shade: 0.78, side: 'w' });
    if (camera.pos[0] > box.x) faces.push({ pts: [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], shade: 0.92, side: 'e' });
    if (camera.pos[2] < box.z) faces.push({ pts: [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], shade: 1.0, side: 'n' });
    if (camera.pos[2] > box.z) faces.push({ pts: [[x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1]], shade: 0.66, side: 's' });
    for (const face of faces) {
      const screen = clipAndProject(camera, face.pts);
      if (!screen) continue;
      const color = fogMix(
        [wall[0] * face.shade * light, wall[1] * face.shade * light, wall[2] * face.shade * light],
        palette.fog, distance, fogDistance,
      );
      fillPolygon(ctx, screen, rgbString(color));
      if (box.lighthouse) {
        // Red bands.
        for (let band = 0; band < 3; band += 1) {
          const t0 = 0.18 + band * 0.3;
          const t1 = t0 + 0.15;
          const bandPts = face.pts.map((p, idx) => [p[0], lerp(y0, y1, idx < 2 ? t0 : t1), p[2]]);
          const bandScreen = clipAndProject(camera, bandPts);
          if (bandScreen) fillPolygon(ctx, bandScreen, rgbString(fogMix([196, 52, 48], palette.fog, distance, fogDistance)));
        }
      } else if (distance < 2400) {
        this.drawWindows(ctx, camera, box, face, y0, y1, palette, view);
      }
    }
    const roofScreen = clipAndProject(camera, [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]);
    if (roofScreen) {
      const color = fogMix(
        [roofColor[0] * light * 1.05, roofColor[1] * light * 1.05, roofColor[2] * light * 1.05],
        palette.fog, distance, fogDistance,
      );
      fillPolygon(ctx, roofScreen, rgbString(color));
    }
    if (box.lighthouse && palette.lights > 0.2) {
      // Rotating beam sweeping the harbour at dusk and night.
      const top = camera.project(box.x, y1 + 4, box.z);
      if (top) {
        const beamAngle = view.elapsed * 0.55;
        const beamEnd = camera.project(
          box.x + Math.sin(beamAngle) * 900, y1 - 30, box.z - Math.cos(beamAngle) * 900,
        );
        if (beamEnd) {
          const grad = ctx.createLinearGradient(top.x, top.y, beamEnd.x, beamEnd.y);
          grad.addColorStop(0, `rgba(255,240,180,${0.5 * palette.lights})`);
          grad.addColorStop(1, 'rgba(255,240,180,0)');
          ctx.strokeStyle = grad;
          ctx.lineWidth = Math.max(2, top.scale * 7);
          ctx.beginPath();
          ctx.moveTo(top.x, top.y);
          ctx.lineTo(beamEnd.x, beamEnd.y);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(top.x, top.y, Math.max(2, top.scale * 3.2), 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,244,190,0.95)';
        ctx.fill();
      }
    }
  }

  drawWindows(ctx, camera, box, face, y0, y1, palette, view) {
    const floors = clamp(Math.floor(box.h / 11), 2, 12);
    const cols = clamp(Math.floor(box.w / 11), 2, 7);
    const lit = palette.lights;
    for (let floor = 0; floor < floors; floor += 1) {
      for (let col = 0; col < cols; col += 1) {
        const seed = box.seed + floor * 131 + col * 17 + face.side.charCodeAt(0);
        const isLit = hash2(seed, 3, 5) < 0.62;
        if (lit < 0.15 && !isLit) continue;
        const u = (col + 0.5) / cols;
        const v = (floor + 0.55) / floors;
        // Interpolate on the face quad (bottom-left, bottom-right, top-right, top-left order
        // is not guaranteed, so rebuild from the box geometry per side).
        let wx;
        let wz;
        if (face.side === 'w') { wx = box.x - box.w / 2 - 0.15; wz = lerp(box.z + box.d / 2, box.z - box.d / 2, u); }
        else if (face.side === 'e') { wx = box.x + box.w / 2 + 0.15; wz = lerp(box.z - box.d / 2, box.z + box.d / 2, u); }
        else if (face.side === 'n') { wx = lerp(box.x - box.w / 2, box.x + box.w / 2, u); wz = box.z - box.d / 2 - 0.15; }
        else { wx = lerp(box.x + box.w / 2, box.x - box.w / 2, u); wz = box.z + box.d / 2 + 0.15; }
        const wy = lerp(y0 + 4, y1 - 3, v);
        const point = camera.project(wx, wy, wz);
        if (!point) continue;
        const size = clamp(point.scale * 2.6, 0.7, 7);
        if (lit > 0.15 && isLit) {
          ctx.fillStyle = `rgba(255,${196 + Math.floor(hash2(seed, 9, 5) * 40)},110,${0.55 + lit * 0.45})`;
        } else {
          ctx.fillStyle = 'rgba(38,54,72,0.75)';
        }
        ctx.fillRect(point.x - size / 2, point.y - size * 0.7, size, size * 1.4);
      }
    }
    void view;
  }

  drawCity(ctx, camera, palette, fogDistance, view) {
    const buildings = cityBuildings()
      .map((box) => ({ box, dist: Math.hypot(box.x - camera.pos[0], box.z - camera.pos[2]) }))
      .filter((entry) => entry.dist < fogDistance * 1.2)
      .sort((a, b) => b.dist - a.dist);
    for (const entry of buildings) this.drawBox(ctx, camera, entry.box, palette, fogDistance, view);
    // Harbour cranes and moored boats as simple silhouettes near the water.
    if (Math.hypot(CITY.x - camera.pos[0], CITY.z - camera.pos[2]) < fogDistance) {
      for (let i = 0; i < 3; i += 1) {
        const cx = CITY.x - 560 + i * 90;
        const cz = CITY.z + 560 - i * 40;
        const base = camera.project(cx, 30, cz);
        const top = camera.project(cx, 86, cz);
        const jib = camera.project(cx - 58, 80, cz);
        if (base && top && jib) {
          ctx.strokeStyle = rgba([70, 76, 88], 0.9);
          ctx.lineWidth = Math.max(1, base.scale * 1.6);
          ctx.beginPath();
          ctx.moveTo(base.x, base.y);
          ctx.lineTo(top.x, top.y);
          ctx.lineTo(jib.x, jib.y);
          ctx.stroke();
        }
      }
    }
  }

  drawTrees(ctx, camera, palette, fogDistance, focus) {
    const cell = 130;
    const radiusCells = 15;
    const centreCellX = Math.floor(focus.x / cell);
    const centreCellZ = Math.floor(focus.z / cell);
    const trees = [];
    for (let cz = centreCellZ - radiusCells; cz <= centreCellZ + radiusCells; cz += 1) {
      for (let cx = centreCellX - radiusCells; cx <= centreCellX + radiusCells; cx += 1) {
        const tree = treeInCell(cx, cz);
        if (!tree) continue;
        const dist = Math.hypot(tree.x - camera.pos[0], tree.z - camera.pos[2]);
        if (dist > Math.min(fogDistance, 2600)) continue;
        trees.push({ tree, dist });
      }
    }
    trees.sort((a, b) => b.dist - a.dist);
    const light = 0.5 + palette.ambient * 0.6;
    for (const { tree, dist } of trees.slice(0, 420)) {
      const trunkTop = camera.project(tree.x, tree.y + 3.2 * tree.size, tree.z);
      const base = camera.project(tree.x, tree.y, tree.z);
      if (!base || !trunkTop) continue;
      const width = clamp(base.scale * 6.4 * tree.size, 0.6, 110);
      const heightPx = clamp(base.scale * 19 * tree.size, 1, 280);
      const toneMix = tree.tone;
      const foliage = fogMix([
        lerp(palette.treeDark[0], palette.tree[0], toneMix) * light,
        lerp(palette.treeDark[1], palette.tree[1], toneMix) * light,
        lerp(palette.treeDark[2], palette.tree[2], toneMix) * light,
      ], palette.fog, dist, fogDistance);
      ctx.fillStyle = rgbString(fogMix([92, 66, 46], palette.fog, dist, fogDistance));
      ctx.fillRect(base.x - width * 0.07, trunkTop.y, width * 0.14, base.y - trunkTop.y);
      // Two stacked cones read as a pine at any distance.
      ctx.fillStyle = rgbString(foliage);
      for (let layer = 0; layer < 2; layer += 1) {
        const layerWidth = width * (1 - layer * 0.34);
        const layerBaseY = base.y - heightPx * (0.16 + layer * 0.34);
        const layerTopY = base.y - heightPx * (0.66 + layer * 0.34);
        ctx.beginPath();
        ctx.moveTo(base.x - layerWidth / 2, layerBaseY);
        ctx.lineTo(base.x + layerWidth / 2, layerBaseY);
        ctx.lineTo(base.x, layerTopY);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  drawClouds(ctx, camera, palette, focus, view) {
    const cell = 900;
    const centreCellX = Math.floor(focus.x / cell);
    const centreCellZ = Math.floor(focus.z / cell);
    const clouds = [];
    for (let cz = centreCellZ - 4; cz <= centreCellZ + 4; cz += 1) {
      for (let cx = centreCellX - 4; cx <= centreCellX + 4; cx += 1) {
        const cloud = cloudInCell(cx, cz);
        if (!cloud) continue;
        const driftX = ((view.elapsed * 6) % cell);
        const x = cloud.x + driftX;
        const dist = Math.hypot(x - camera.pos[0], cloud.z - camera.pos[2]);
        clouds.push({ ...cloud, x, dist });
      }
    }
    clouds.sort((a, b) => b.dist - a.dist);
    const alpha = view.weatherId === 'storm' || view.weatherId === 'rain' ? 0.9 : 0.7;
    for (const cloud of clouds) {
      const centre = camera.project(cloud.x, cloud.y, cloud.z);
      if (!centre) continue;
      const radius = clamp(centre.scale * cloud.scale, 4, 620);
      for (let puff = 0; puff < cloud.puffs; puff += 1) {
        const offsetX = (hash2(cloud.seed, puff, 3) - 0.5) * radius * 1.7;
        const offsetY = (hash2(cloud.seed, puff, 5) - 0.5) * radius * 0.34;
        const puffRadius = radius * (0.42 + hash2(cloud.seed, puff, 7) * 0.4);
        const shade = hash2(cloud.seed, puff, 11);
        const color = [
          lerp(palette.cloudShade[0], palette.cloud[0], shade),
          lerp(palette.cloudShade[1], palette.cloud[1], shade),
          lerp(palette.cloudShade[2], palette.cloud[2], shade),
        ];
        ctx.beginPath();
        ctx.ellipse(centre.x + offsetX, centre.y + offsetY, puffRadius, puffRadius * 0.42, 0, 0, Math.PI * 2);
        ctx.fillStyle = rgba(color, alpha * 0.75);
        ctx.fill();
      }
    }
    // Flying through a cloud deck whites the world out briefly.
    if (focus.y > 520 && focus.y < 980 && view.weatherId !== 'clear') {
      ctx.fillStyle = `rgba(235,240,245,${view.weatherId === 'storm' ? 0.34 : 0.2})`;
      ctx.fillRect(0, 0, camera.width, camera.height);
    }
  }

  drawRunway(ctx, camera, palette, fogDistance, view) {
    const distance = Math.hypot(camera.pos[0] - RUNWAY.x, camera.pos[2] - RUNWAY.z);
    if (distance > fogDistance * 1.25) return;
    const y = RUNWAY.elevation + 0.45;
    const halfL = RUNWAY.length / 2;
    const halfW = RUNWAY.width / 2;
    const asphalt = fogMix([52, 54, 60].map((c) => c * (0.5 + palette.ambient * 0.6)), palette.fog, distance, fogDistance);
    const strip = clipAndProject(camera, [
      [-halfL, y, -halfW], [halfL, y, -halfW], [halfL, y, halfW], [-halfL, y, halfW],
    ]);
    if (strip) fillPolygon(ctx, strip, rgbString(asphalt));
    // Apron and taxiway.
    const apron = clipAndProject(camera, [
      [-190, y - 0.05, halfW], [210, y - 0.05, halfW], [210, y - 0.05, halfW + 130], [-190, y - 0.05, halfW + 130],
    ]);
    if (apron) fillPolygon(ctx, apron, rgbString(fogMix([96, 98, 102], palette.fog, distance, fogDistance)));

    const paint = (points, color) => {
      const screen = clipAndProject(camera, points);
      if (screen) fillPolygon(ctx, screen, color);
    };
    const white = rgbString(fogMix([240, 242, 240], palette.fog, distance, fogDistance));
    // Edge lines.
    paint([[-halfL, y + 0.06, -halfW + 1.6], [halfL, y + 0.06, -halfW + 1.6], [halfL, y + 0.06, -halfW + 2.6], [-halfL, y + 0.06, -halfW + 2.6]], white);
    paint([[-halfL, y + 0.06, halfW - 2.6], [halfL, y + 0.06, halfW - 2.6], [halfL, y + 0.06, halfW - 1.6], [-halfL, y + 0.06, halfW - 1.6]], white);
    // Centreline dashes.
    for (let x = -halfL + 40; x < halfL - 40; x += 62) {
      paint([[x, y + 0.06, -0.9], [x + 34, y + 0.06, -0.9], [x + 34, y + 0.06, 0.9], [x, y + 0.06, 0.9]], white);
    }
    // Threshold piano keys at both ends.
    for (const endSign of [-1, 1]) {
      for (let key = 0; key < 6; key += 1) {
        const z = -halfW + 5 + key * ((RUNWAY.width - 10) / 6);
        const x0 = endSign * (halfL - 58);
        const x1 = endSign * (halfL - 12);
        paint([[x0, y + 0.06, z], [x1, y + 0.06, z], [x1, y + 0.06, z + 3.4], [x0, y + 0.06, z + 3.4]], white);
      }
    }
    // Runway numbers, laid flat-ish toward approaching pilots.
    for (const [label, nx, flip] of [['09', -halfL + 105, 1], ['27', halfL - 105, -1]]) {
      const point = camera.project(nx, y + 0.2, 0);
      if (point && point.depth < 1600) {
        ctx.save();
        ctx.translate(point.x, point.y);
        ctx.scale(flip, 0.55);
        ctx.font = `700 ${clamp(point.scale * 17, 4, 90)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(240,242,240,0.85)';
        ctx.fillText(label, 0, 0);
        ctx.restore();
      }
    }
    // Edge lamps: always visible, glowing as the light fades.
    const lampGlow = 0.25 + palette.lights * 0.75;
    for (let x = -halfL; x <= halfL; x += 75) {
      for (const side of [-1, 1]) {
        const point = camera.project(x, y + 0.8, side * (halfW + 2.5));
        if (!point) continue;
        const radius = clamp(point.scale * 0.85, 0.8, 6);
        if (palette.lights > 0.1) {
          ctx.beginPath();
          ctx.arc(point.x, point.y, radius * 3.4, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255,214,120,${0.16 * lampGlow})`;
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255,226,150,${lampGlow})`;
        ctx.fill();
      }
    }
    // PAPI glide-path lights beside the 09 threshold.
    for (let i = 0; i < 4; i += 1) {
      const point = camera.project(-halfL + 150, y + 1, -halfW - 9 - i * 4.5);
      if (!point) continue;
      const tooLow = view.flight && view.flight.y - RUNWAY.elevation < 34;
      const isWhite = tooLow ? i < 1 : i < 2;
      ctx.beginPath();
      ctx.arc(point.x, point.y, clamp(point.scale * 1.1, 1, 7), 0, Math.PI * 2);
      ctx.fillStyle = isWhite ? 'rgba(255,255,245,0.95)' : 'rgba(255,70,50,0.95)';
      ctx.fill();
    }
    this.drawAirportBuildings(ctx, camera, palette, fogDistance, view);
  }

  drawAirportBuildings(ctx, camera, palette, fogDistance, view) {
    const y = RUNWAY.elevation;
    const light = 0.5 + palette.ambient * 0.58;
    const box = (cx, cz, w, d, h, color, roof) => {
      const faces = [];
      const x0 = cx - w / 2; const x1 = cx + w / 2;
      const z0 = cz - d / 2; const z1 = cz + d / 2;
      if (camera.pos[0] < cx) faces.push({ pts: [[x0, y, z1], [x0, y, z0], [x0, y + h, z0], [x0, y + h, z1]], shade: 0.8 });
      if (camera.pos[0] > cx) faces.push({ pts: [[x1, y, z0], [x1, y, z1], [x1, y + h, z1], [x1, y + h, z0]], shade: 0.94 });
      if (camera.pos[2] < cz) faces.push({ pts: [[x0, y, z0], [x1, y, z0], [x1, y + h, z0], [x0, y + h, z0]], shade: 1 });
      if (camera.pos[2] > cz) faces.push({ pts: [[x1, y, z1], [x0, y, z1], [x0, y + h, z1], [x1, y + h, z1]], shade: 0.68 });
      for (const face of faces) {
        const screen = clipAndProject(camera, face.pts);
        if (screen) {
          fillPolygon(ctx, screen, rgbString(fogMix(
            color.map((c) => c * face.shade * light), palette.fog, 300, fogDistance,
          )));
        }
      }
      const roofScreen = clipAndProject(camera, [[x0, y + h, z0], [x1, y + h, z0], [x1, y + h, z1], [x0, y + h, z1]]);
      if (roofScreen) fillPolygon(ctx, roofScreen, rgbString(roof.map((c) => c * light)));
    };
    // Two hangars with arched roofs suggested by a lighter ridge strip.
    box(-90, 128, 86, 54, 17, [168, 150, 128], [110, 96, 84]);
    box(70, 132, 72, 48, 15, [150, 158, 164], [96, 104, 112]);
    // Control tower with a glass cab that glows at night.
    box(196, 96, 15, 15, 42, [206, 200, 188], [90, 96, 104]);
    box(196, 96, 21, 21, 8, palette.lights > 0.2 ? [255, 206, 120] : [70, 110, 140], [60, 66, 76]);
    // Fuel drums and crates on the apron.
    for (let i = 0; i < 6; i += 1) {
      box(-160 + i * 9, 74 + (i % 2) * 8, 4.5, 4.5, 5, i % 2 ? [196, 84, 52] : [84, 120, 150], [70, 70, 70]);
    }
    // Windsock, swinging with the wind.
    const poleBase = camera.project(-250, y, 58);
    const poleTop = camera.project(-250, y + 13, 58);
    if (poleBase && poleTop) {
      ctx.strokeStyle = 'rgba(230,230,230,0.9)';
      ctx.lineWidth = Math.max(1, poleBase.scale * 0.5);
      ctx.beginPath();
      ctx.moveTo(poleBase.x, poleBase.y);
      ctx.lineTo(poleTop.x, poleTop.y);
      ctx.stroke();
      const sockEnd = camera.project(
        -250 + Math.sin(view.windHeading || 0) * 9,
        y + 12 - (view.weatherId === 'storm' ? 0.4 : 1.6),
        58 - Math.cos(view.windHeading || 0) * 9,
      );
      if (sockEnd) {
        ctx.strokeStyle = 'rgba(245,120,40,0.95)';
        ctx.lineWidth = Math.max(1.4, poleBase.scale * 1.5);
        ctx.beginPath();
        ctx.moveTo(poleTop.x, poleTop.y);
        ctx.lineTo(sockEnd.x, sockEnd.y);
        ctx.stroke();
      }
    }
    // Observatory dome on the northern peak.
    const obsY = terrainHeight(OBSERVATORY.x, OBSERVATORY.z);
    const obsDist = Math.hypot(OBSERVATORY.x - camera.pos[0], OBSERVATORY.z - camera.pos[2]);
    if (obsDist < fogDistance * 1.2) {
      const base = camera.project(OBSERVATORY.x, obsY, OBSERVATORY.z);
      const dome = camera.project(OBSERVATORY.x, obsY + 26, OBSERVATORY.z);
      if (base && dome) {
        ctx.fillStyle = rgbString(fogMix([228, 228, 232], palette.fog, obsDist, fogDistance));
        ctx.fillRect(base.x - base.scale * 11, dome.y, base.scale * 22, base.y - dome.y);
        ctx.beginPath();
        ctx.arc(dome.x, dome.y, Math.max(2, dome.scale * 12), Math.PI, 0);
        ctx.fill();
      }
    }
  }

  drawRing(ctx, camera, objective, palette, view) {
    const radius = objective.radius || 26;
    const heading = objective.heading || 0;
    const right = [Math.cos(heading), 0, Math.sin(heading)];
    const segments = 30;
    const points = [];
    for (let i = 0; i <= segments; i += 1) {
      const angle = (i / segments) * Math.PI * 2;
      const px = objective.x + right[0] * Math.cos(angle) * radius;
      const pz = objective.z + right[2] * Math.cos(angle) * radius;
      const py = objective.y + Math.sin(angle) * radius;
      points.push(camera.project(px, py, pz));
    }
    const centre = camera.project(objective.x, objective.y, objective.z);
    if (!centre) return;
    const active = objective.active;
    const pulse = active ? 0.75 + Math.sin(view.elapsed * 5) * 0.25 : 1;
    const color = objective.done
      ? 'rgba(120,220,140,0.35)'
      : active
        ? `rgba(255,${Math.round(196 * pulse)},64,0.98)`
        : 'rgba(90,210,235,0.55)';
    // Faint membrane so the target reads as a gate, not just a hoop.
    if (!objective.done) {
      ctx.beginPath();
      let started = false;
      for (const point of points) {
        if (!point) continue;
        if (!started) { ctx.moveTo(point.x, point.y); started = true; }
        else ctx.lineTo(point.x, point.y);
      }
      ctx.closePath();
      ctx.fillStyle = active ? 'rgba(255,205,80,0.17)' : 'rgba(90,210,235,0.07)';
      ctx.fill();
    }
    ctx.lineJoin = 'round';
    for (let i = 0; i < segments; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      if (!a || !b) continue;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = color;
      ctx.lineWidth = clamp(centre.scale * (active ? 3.6 : 1.9), 1.6, 30);
      ctx.stroke();
    }
    // Chevrons pointing through the active ring.
    if (active && centre.depth < 2200) {
      const size = clamp(centre.scale * 7, 6, 46);
      ctx.fillStyle = 'rgba(255,220,110,0.95)';
      for (const offset of [-1.7, 1.7]) {
        const cx = centre.x;
        const cy = centre.y + offset * size;
        ctx.beginPath();
        ctx.moveTo(cx - size * 0.7, cy - size * 0.32 * Math.sign(offset));
        ctx.lineTo(cx + size * 0.7, cy - size * 0.32 * Math.sign(offset));
        ctx.lineTo(cx, cy + size * 0.42 * Math.sign(offset));
        ctx.closePath();
        ctx.fill();
      }
    }
    void palette;
  }

  drawBeacon(ctx, camera, objective, view) {
    // Light column over drop / rescue zones so they can be found from far away.
    const groundY = Math.max(terrainHeight(objective.x, objective.z), WATER_LEVEL);
    const base = camera.project(objective.x, groundY, objective.z);
    const top = camera.project(objective.x, groundY + 340, objective.z);
    if (!base || !top) return;
    const width = clamp(base.scale * (objective.radius || 60), 3, 220);
    const gradient = ctx.createLinearGradient(0, top.y, 0, base.y);
    gradient.addColorStop(0, 'rgba(120,230,255,0)');
    gradient.addColorStop(1, `rgba(120,230,255,${0.34 + Math.sin(view.elapsed * 3) * 0.1})`);
    ctx.fillStyle = gradient;
    ctx.fillRect(base.x - width / 2, top.y, width, base.y - top.y);
    // Target circle on the ground.
    const ringPoints = [];
    for (let i = 0; i <= 24; i += 1) {
      const angle = (i / 24) * Math.PI * 2;
      ringPoints.push([
        objective.x + Math.cos(angle) * (objective.radius || 60),
        groundY + 1.2,
        objective.z + Math.sin(angle) * (objective.radius || 60),
      ]);
    }
    const screen = clipAndProject(camera, ringPoints);
    if (screen) {
      ctx.beginPath();
      screen.forEach((point, idx) => (idx === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y)));
      ctx.closePath();
      ctx.strokeStyle = 'rgba(140,240,255,0.9)';
      ctx.lineWidth = clamp(base.scale * 1.6, 1.2, 8);
      ctx.stroke();
      ctx.fillStyle = 'rgba(120,230,255,0.12)';
      ctx.fill();
    }
  }

  drawParticles(ctx, camera, particles) {
    const sorted = particles
      .map((particle) => ({ particle, point: camera.project(particle.x, particle.y, particle.z) }))
      .filter((entry) => entry.point)
      .sort((a, b) => b.point.depth - a.point.depth);
    for (const { particle, point } of sorted) {
      const lifeT = clamp(particle.life / particle.maxLife, 0, 1);
      const radius = clamp(point.scale * particle.size * (1.6 - lifeT * 0.6), 0.6, 90);
      ctx.beginPath();
      ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = rgba(particle.color, particle.alpha * lifeT);
      ctx.fill();
    }
  }

  drawRain(ctx, width, height, view) {
    const amount = view.weather.rain || 0;
    if (amount <= 0) return;
    const count = Math.floor(240 * amount);
    const speed = view.flight ? view.flight.speed : 30;
    const slant = clamp(speed * 0.16, 4, 22);
    ctx.strokeStyle = 'rgba(200,222,240,0.42)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (let i = 0; i < count; i += 1) {
      const seedX = hash2(i, Math.floor(view.elapsed * 2.2), 17);
      const seedY = hash2(i, Math.floor(view.elapsed * 2.2), 19);
      const x = ((seedX * width + view.elapsed * slant * 26) % (width + 60)) - 30;
      const y = ((seedY * height + view.elapsed * 780) % (height + 40)) - 20;
      ctx.moveTo(x, y);
      ctx.lineTo(x - slant * 0.55, y + 15 + amount * 9);
    }
    ctx.stroke();
  }

  /**
   * Polygonal aircraft model. Local axes: x right, y up, z toward the tail (nose at -z).
   * The same builder draws the player, rival Vex, the ghost and parked aircraft, with
   * per-type silhouettes: biplane double wing, seaplane floats, cargo twin engines,
   * jet swept wing and exhaust, trainer high wing.
   */
  drawAircraft(ctx, camera, craft, palette, view, options = {}) {
    const stats = craft.stats;
    const span = stats.wingSpan;
    const length = stats.length;
    const body = options.ghost ? [170, 220, 255] : stats.body;
    const accent = options.ghost ? [220, 245, 255] : stats.accent;
    const alpha = options.ghost ? 0.42 : 1;
    const light = 0.5 + palette.ambient * 0.58;

    const cosH = Math.cos(craft.heading);
    const sinH = Math.sin(craft.heading);
    const cosP = Math.cos(craft.pitch);
    const sinP = Math.sin(craft.pitch);
    const cosR = Math.cos(craft.roll);
    const sinR = Math.sin(craft.roll);
    const transform = (local) => {
      let [x, y, z] = local;
      // Roll about the longitudinal (z) axis, then pitch about x, then heading about y.
      const rx = x * cosR - y * sinR;
      const ry = x * sinR + y * cosR;
      x = rx; y = ry;
      const py = y * cosP - z * sinP;
      const pz = y * sinP + z * cosP;
      y = py; z = pz;
      // Local -z is the nose; heading 0 faces north (-z world).
      const wx = x * cosH - z * sinH;
      const wz = x * sinH + z * cosH;
      return [craft.x + wx, craft.y + y, craft.z + wz];
    };

    const parts = [];
    const addPart = (points, color, shade = 1) => {
      const world = points.map(transform);
      const centreDepth = camera.toCamera(
        world.reduce((sum, p) => sum + p[0], 0) / world.length,
        world.reduce((sum, p) => sum + p[1], 0) / world.length,
        world.reduce((sum, p) => sum + p[2], 0) / world.length,
      )[2];
      parts.push({ world, color: color.map((c) => clamp(c * shade * light, 0, 255)), depth: centreDepth });
    };
    const boxPart = (cx, cy, cz, w, h, d, color) => {
      const x0 = cx - w / 2; const x1 = cx + w / 2;
      const y0 = cy - h / 2; const y1 = cy + h / 2;
      const z0 = cz - d / 2; const z1 = cz + d / 2;
      addPart([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], color, 1.12); // top
      addPart([[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]], color, 0.82); // left
      addPart([[x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [x1, y0, z0]], color, 0.94); // right
      addPart([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], color, 0.7); // tail face
    };

    const fuselageR = length * 0.085;
    // Fuselage: three tapered segments from nose to tail.
    const segments = [
      { z0: -length * 0.5, z1: -length * 0.18, r0: fuselageR * 0.55, r1: fuselageR },
      { z0: -length * 0.18, z1: length * 0.16, r0: fuselageR, r1: fuselageR * 0.92 },
      { z0: length * 0.16, z1: length * 0.5, r0: fuselageR * 0.92, r1: fuselageR * 0.34 },
    ];
    for (const segment of segments) {
      const corners = (z, r) => [[-r, r * 0.8, z], [r, r * 0.8, z], [r, -r * 0.8, z], [-r, -r * 0.8, z]];
      const front = corners(segment.z0, segment.r0);
      const back = corners(segment.z1, segment.r1);
      addPart([front[0], front[1], back[1], back[0]], body, 1.14);
      addPart([front[3], front[0], back[0], back[3]], body, 0.84);
      addPart([front[1], front[2], back[2], back[1]], body, 0.96);
      addPart([front[2], front[3], back[3], back[2]], body, 0.66);
    }
    // Accent cheatline along the cabin.
    boxPart(0, fuselageR * 0.18, -length * 0.02, fuselageR * 2.04, fuselageR * 0.3, length * 0.5, accent);
    // Canopy.
    boxPart(0, fuselageR * 1.02, -length * 0.1, fuselageR * 1.25, fuselageR * 0.85, length * 0.26,
      palette.lights > 0.3 ? [120, 170, 205] : [52, 92, 122]);

    const wingY = stats.kind === 'jet' || stats.kind === 'cargo' ? -fuselageR * 0.25 : fuselageR * 1.05;
    const wingZ = stats.kind === 'jet' ? length * 0.08 : -length * 0.04;
    const chord = length * (stats.kind === 'jet' ? 0.32 : 0.24);
    const sweep = stats.kind === 'jet' ? length * 0.22 : length * 0.02;
    const wing = (y, z, spanScale, color, chordScale = 1) => {
      const half = (span * spanScale) / 2;
      const localChord = chord * chordScale;
      addPart([
        [-half, y, z - localChord / 2 + sweep], [0, y + 0.12, z - localChord / 2],
        [half, y, z - localChord / 2 + sweep], [half, y - 0.14, z + localChord / 2 + sweep],
        [0, y - 0.02, z + localChord / 2], [-half, y - 0.14, z + localChord / 2 + sweep],
      ], color, 1.08);
      // Underside, so the wing has visible thickness from behind and below.
      addPart([
        [-half, y - 0.2, z - localChord / 2 + sweep], [0, y - 0.08, z - localChord / 2],
        [half, y - 0.2, z - localChord / 2 + sweep], [half, y - 0.32, z + localChord / 2 + sweep],
        [0, y - 0.2, z + localChord / 2], [-half, y - 0.32, z + localChord / 2 + sweep],
      ], color, 0.72);
      // Accent wingtips.
      for (const side of [-1, 1]) {
        addPart([
          [side * half * 0.88, y + 0.02, z - localChord / 2 + sweep * 0.85],
          [side * half, y + 0.02, z - localChord / 2 + sweep],
          [side * half, y - 0.12, z + localChord / 2 + sweep],
          [side * half * 0.88, y - 0.12, z + localChord / 2 + sweep * 0.85],
        ], accent, 1.05);
      }
    };
    wing(wingY, wingZ, 1, body);
    if (stats.kind === 'biplane') {
      wing(wingY - length * 0.17, wingZ + length * 0.02, 0.92, body);
      for (const side of [-1, 1]) {
        boxPart(side * span * 0.34, wingY - length * 0.085, wingZ, 0.14, length * 0.17, 0.14, accent);
      }
    }
    // Tailplane and fin.
    wing(fuselageR * 0.55, length * 0.44, 0.34, accent, 0.48);
    addPart([
      [0, fuselageR * 0.4, length * 0.3], [0, fuselageR * 2.5, length * 0.47],
      [0, fuselageR * 0.5, length * 0.52],
    ], accent, 0.95);
    addPart([
      [0.09, fuselageR * 0.4, length * 0.3], [0.09, fuselageR * 2.5, length * 0.47],
      [0.09, fuselageR * 0.5, length * 0.52],
    ], accent, 0.8);

    if (stats.kind === 'cargo') {
      for (const side of [-1, 1]) {
        boxPart(side * span * 0.27, wingY - fuselageR * 0.5, wingZ - chord * 0.42,
          fuselageR * 1.1, fuselageR * 1.1, length * 0.3, accent);
      }
    }
    // Landing gear or floats.
    const gearDown = craft.gearDown !== false;
    if (stats.kind === 'seaplane') {
      for (const side of [-1, 1]) {
        boxPart(side * span * 0.16, -fuselageR * 2.5, -length * 0.02, 0.55, 0.55, length * 0.52, accent);
        boxPart(side * span * 0.16, -fuselageR * 1.5, -length * 0.12, 0.14, fuselageR * 1.6, 0.14, body);
        boxPart(side * span * 0.16, -fuselageR * 1.5, length * 0.1, 0.14, fuselageR * 1.6, 0.14, body);
      }
    } else if (gearDown) {
      for (const side of [-1, 1]) {
        boxPart(side * span * 0.13, -fuselageR * 1.7, wingZ + length * 0.03, 0.16, fuselageR * 1.9, 0.16, [60, 60, 66]);
        boxPart(side * span * 0.13, -fuselageR * 2.75, wingZ + length * 0.03, 0.42, 0.62, 0.62, [28, 28, 32]);
      }
      boxPart(0, -fuselageR * 1.6, -length * 0.36, 0.14, fuselageR * 1.7, 0.14, [60, 60, 66]);
      boxPart(0, -fuselageR * 2.55, -length * 0.36, 0.34, 0.5, 0.5, [28, 28, 32]);
    }

    parts.sort((a, b) => b.depth - a.depth);
    ctx.save();
    ctx.globalAlpha = alpha;
    for (const part of parts) {
      const screen = clipAndProject(camera, part.world);
      if (screen) fillPolygon(ctx, screen, rgbString(part.color));
    }
    // Propeller disc and blades, or jet exhaust glow.
    const nose = camera.project(...transform([0, 0, -length * 0.53]));
    if (nose && stats.kind !== 'jet') {
      const propRadius = clamp(nose.scale * span * 0.088, 1, 120);
      ctx.beginPath();
      ctx.arc(nose.x, nose.y, propRadius, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(30,32,38,0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(24,24,28,0.75)';
      ctx.lineWidth = clamp(nose.scale * 0.32, 1, 7);
      const bladeAngle = craft.propAngle || view.elapsed * 30;
      for (let blade = 0; blade < 2; blade += 1) {
        const angle = bladeAngle + blade * Math.PI / 2;
        ctx.beginPath();
        ctx.moveTo(nose.x - Math.cos(angle) * propRadius, nose.y - Math.sin(angle) * propRadius);
        ctx.lineTo(nose.x + Math.cos(angle) * propRadius, nose.y + Math.sin(angle) * propRadius);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(nose.x, nose.y, clamp(nose.scale * 0.42, 1.2, 12), 0, Math.PI * 2);
      ctx.fillStyle = rgbString(accent.map((c) => c * light));
      ctx.fill();
    }
    if (stats.kind === 'jet') {
      const tail = camera.project(...transform([0, 0, length * 0.54]));
      if (tail) {
        const glowRadius = clamp(tail.scale * (1.1 + (craft.throttle || 0.6) * 1.7), 1, 42);
        const glow = ctx.createRadialGradient(tail.x, tail.y, 0, tail.x, tail.y, glowRadius * 2.4);
        glow.addColorStop(0, 'rgba(255,190,90,0.9)');
        glow.addColorStop(0.4, 'rgba(255,110,40,0.45)');
        glow.addColorStop(1, 'rgba(255,80,20,0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(tail.x, tail.y, glowRadius * 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Navigation lights: red left, green right, white tail, blinking strobe.
    const blink = Math.sin(view.elapsed * 6) > 0.55;
    const navLights = [
      { local: [-span / 2, wingY, wingZ], color: 'rgba(255,60,50,0.95)' },
      { local: [span / 2, wingY, wingZ], color: 'rgba(60,255,110,0.95)' },
      { local: [0, fuselageR * 0.6, length * 0.52], color: blink ? 'rgba(255,255,255,1)' : 'rgba(255,255,255,0.35)' },
    ];
    for (const nav of navLights) {
      const point = camera.project(...transform(nav.local));
      if (!point) continue;
      const radius = clamp(point.scale * 0.15, 0.9, 3.6) * (palette.lights > 0.2 ? 1.5 : 1);
      ctx.beginPath();
      ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = nav.color;
      ctx.fill();
    }
    ctx.restore();
  }

  /** Compose one frame of the 3D world (no HUD). */
  drawScene(ctx, width, height, view) {
    this.frame += 1;
    const camera = new Camera(width, height);
    const flight = view.flight;
    const palette = view.palette;
    const fogDistance = view.weather.fog;

    if (view.cameraMode === 'cockpit') {
      const eye = [
        flight.x + Math.sin(flight.heading) * 0.4,
        flight.y + 1.25,
        flight.z - Math.cos(flight.heading) * 0.4,
      ];
      camera.set(eye, flight.heading, flight.pitch, flight.roll);
    } else {
      const cam = view.chaseCam;
      const shake = flight.stalled ? Math.sin(view.elapsed * 43) * 0.14 : 0;
      const backX = Math.sin(cam.heading) * Math.cos(cam.pitch);
      const backZ = -Math.cos(cam.heading) * Math.cos(cam.pitch);
      const pos = [
        flight.x - backX * cam.distance,
        flight.y - Math.sin(cam.pitch) * cam.distance + cam.height + shake,
        flight.z - backZ * cam.distance,
      ];
      // Never let the chase camera sink under the terrain.
      pos[1] = Math.max(pos[1], terrainHeight(pos[0], pos[2]) + 2.2);
      camera.set(pos, cam.heading, cam.pitch + 0.045, cam.roll * 0.55);
    }
    view.camera = camera;

    this.drawSky(ctx, width, height, camera, view);
    this.drawSeaSheet(ctx, camera, palette);
    const paletteKey = `${view.timeId}:${view.weatherId}`;
    this.refreshGrid(this.farGrid, flight.x, flight.z, palette, paletteKey);
    this.refreshGrid(this.nearGrid, flight.x, flight.z, palette, paletteKey);
    this.drawGrid(ctx, camera, this.farGrid, palette, fogDistance);
    this.drawGrid(ctx, camera, this.nearGrid, palette, fogDistance);
    this.drawRunway(ctx, camera, palette, fogDistance, view);
    this.drawCity(ctx, camera, palette, fogDistance, view);
    this.drawTrees(ctx, camera, palette, fogDistance, flight);
    for (const objective of view.objectives || []) {
      if (objective.type === 'zone' || objective.type === 'drop') {
        if (objective.active) this.drawBeacon(ctx, camera, objective, view);
      }
    }
    // Rings far-to-near so the gold one paints over cyan ones behind it.
    const rings = (view.objectives || [])
      .filter((objective) => objective.type === 'ring')
      .sort((a, b) => Math.hypot(b.x - flight.x, b.z - flight.z) - Math.hypot(a.x - flight.x, a.z - flight.z));
    for (const ring of rings) this.drawRing(ctx, camera, ring, palette, view);
    if (view.crate) {
      // The dropped crate under its little parachute.
      const cratePoint = camera.project(view.crate.x, view.crate.y, view.crate.z);
      if (cratePoint) {
        const size = clamp(cratePoint.scale * 1.6, 2, 34);
        ctx.fillStyle = 'rgba(250,244,230,0.95)';
        ctx.beginPath();
        ctx.arc(cratePoint.x, cratePoint.y - size * 1.5, size * 1.25, Math.PI, 0);
        ctx.fill();
        ctx.strokeStyle = 'rgba(90,80,70,0.8)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cratePoint.x - size * 1.25, cratePoint.y - size * 1.5);
        ctx.lineTo(cratePoint.x, cratePoint.y);
        ctx.moveTo(cratePoint.x + size * 1.25, cratePoint.y - size * 1.5);
        ctx.lineTo(cratePoint.x, cratePoint.y);
        ctx.stroke();
        ctx.fillStyle = 'rgb(150,104,58)';
        ctx.fillRect(cratePoint.x - size / 2, cratePoint.y, size, size * 0.8);
      }
    }
    this.drawClouds(ctx, camera, palette, flight, view);
    if (view.ghost) this.drawAircraft(ctx, camera, view.ghost, palette, view, { ghost: true });
    if (view.rival) this.drawAircraft(ctx, camera, view.rival, palette, view);
    if (view.cameraMode !== 'cockpit' && view.showPlayer !== false) {
      this.drawAircraft(ctx, camera, flight, palette, view);
    }
    this.drawParticles(ctx, camera, view.particles || []);
    // Horizon fog band to melt terrain into sky.
    const fogGradient = ctx.createLinearGradient(0, height * 0.42, 0, height * 0.78);
    fogGradient.addColorStop(0, rgba(palette.fog, 0));
    fogGradient.addColorStop(1, rgba(palette.fog, view.weatherId === 'fog' ? 0.5 : 0.1));
    ctx.fillStyle = fogGradient;
    ctx.fillRect(0, height * 0.42, width, height * 0.36);
    this.drawRain(ctx, width, height, view);
    return camera;
  }

  // ---------------------------------------------------------------- cockpit
  drawGauge(ctx, cx, cy, radius, label, valueText, needleAngle, options = {}) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#10151d';
    ctx.fill();
    ctx.lineWidth = Math.max(2, radius * 0.07);
    ctx.strokeStyle = options.rim || '#3d4a5c';
    ctx.stroke();
    // Tick marks around the dial.
    ctx.strokeStyle = 'rgba(220,232,245,0.75)';
    ctx.lineWidth = Math.max(1, radius * 0.035);
    for (let i = 0; i <= 10; i += 1) {
      const angle = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
      const inner = radius * (i % 5 === 0 ? 0.72 : 0.82);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
      ctx.lineTo(cx + Math.cos(angle) * radius * 0.92, cy + Math.sin(angle) * radius * 0.92);
      ctx.stroke();
    }
    if (options.redFrom !== undefined) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 0.86, Math.PI * 0.75 + options.redFrom * Math.PI * 1.5, Math.PI * 2.25);
      ctx.strokeStyle = 'rgba(255,80,60,0.9)';
      ctx.lineWidth = Math.max(2, radius * 0.09);
      ctx.stroke();
    }
    // Needle.
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(needleAngle) * radius * 0.16, cy - Math.sin(needleAngle) * radius * 0.16);
    ctx.lineTo(cx + Math.cos(needleAngle) * radius * 0.8, cy + Math.sin(needleAngle) * radius * 0.8);
    ctx.strokeStyle = options.needle || '#ffd166';
    ctx.lineWidth = Math.max(2, radius * 0.06);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.1, 0, Math.PI * 2);
    ctx.fillStyle = '#dfe9f5';
    ctx.fill();
    ctx.fillStyle = 'rgba(200,216,235,0.9)';
    ctx.font = `600 ${Math.max(8, radius * 0.185)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(label, cx, cy + radius * 0.56);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.max(11, radius * 0.34)}px system-ui, sans-serif`;
    ctx.fillText(valueText, cx, cy - radius * 0.34);
  }

  drawAttitudeIndicator(ctx, cx, cy, radius, flight) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-flight.roll);
    const pitchOffset = clamp(flight.pitch, -0.7, 0.7) * radius * 1.15;
    ctx.fillStyle = '#3f7fbf';
    ctx.fillRect(-radius * 1.6, -radius * 1.6 + pitchOffset, radius * 3.2, radius * 1.6);
    ctx.fillStyle = '#8a6844';
    ctx.fillRect(-radius * 1.6, pitchOffset, radius * 3.2, radius * 1.6);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-radius * 1.6, pitchOffset - 1.5, radius * 3.2, 3);
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 2;
    for (const step of [-2, -1, 1, 2]) {
      const y = pitchOffset + step * radius * 0.34;
      const half = radius * (step % 2 === 0 ? 0.42 : 0.26);
      ctx.beginPath();
      ctx.moveTo(-half, y);
      ctx.lineTo(half, y);
      ctx.stroke();
    }
    ctx.restore();
    // Fixed aircraft symbol and rim.
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = Math.max(2.5, radius * 0.07);
    ctx.beginPath();
    ctx.moveTo(cx - radius * 0.62, cy);
    ctx.lineTo(cx - radius * 0.18, cy);
    ctx.lineTo(cx, cy + radius * 0.14);
    ctx.lineTo(cx + radius * 0.18, cy);
    ctx.lineTo(cx + radius * 0.62, cy);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = '#3d4a5c';
    ctx.lineWidth = Math.max(2, radius * 0.07);
    ctx.stroke();
    ctx.fillStyle = 'rgba(200,216,235,0.9)';
    ctx.font = `600 ${Math.max(9, radius * 0.24)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('ATTITUDE', cx, cy + radius * 0.7);
  }

  /** Full cockpit: pillars, glareshield, six-pack gauges, throttle quadrant, yoke. */
  drawCockpit(ctx, width, height, view) {
    const flight = view.flight;
    const palette = view.palette;
    const dashTop = height * 0.665;
    // Window pillars and roof.
    ctx.fillStyle = '#141a23';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(width * 0.085, 0);
    ctx.lineTo(width * 0.045, dashTop + 6);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(width, 0);
    ctx.lineTo(width * 0.915, 0);
    ctx.lineTo(width * 0.955, dashTop + 6);
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(0, 0, width, height * 0.035);
    // Centre post.
    ctx.fillRect(width / 2 - 3, 0, 6, height * 0.16);
    // Glareshield and panel.
    const panelGradient = ctx.createLinearGradient(0, dashTop, 0, height);
    panelGradient.addColorStop(0, '#232c39');
    panelGradient.addColorStop(0.14, '#171e29');
    panelGradient.addColorStop(1, '#0d1219');
    ctx.fillStyle = panelGradient;
    ctx.beginPath();
    ctx.moveTo(0, height);
    ctx.lineTo(0, dashTop + height * 0.045);
    ctx.quadraticCurveTo(width * 0.5, dashTop - height * 0.035, width, dashTop + height * 0.045);
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(140,170,205,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, dashTop + height * 0.045);
    ctx.quadraticCurveTo(width * 0.5, dashTop - height * 0.035, width, dashTop + height * 0.045);
    ctx.stroke();
    // Engine cowling hint below the windscreen centre.
    ctx.fillStyle = shadeColor(flight.stats.body, 0.55 + palette.ambient * 0.4);
    ctx.beginPath();
    ctx.moveTo(width * 0.455, dashTop + height * 0.02);
    ctx.quadraticCurveTo(width * 0.5, dashTop - height * 0.04, width * 0.545, dashTop + height * 0.02);
    ctx.lineTo(width * 0.545, dashTop + height * 0.05);
    ctx.lineTo(width * 0.455, dashTop + height * 0.05);
    ctx.closePath();
    ctx.fill();

    const gaugeY = height * 0.845;
    const radius = Math.min(width, height) * 0.082;
    const speedKmh = Math.round(flight.speed * 3.6);
    const altitude = Math.round(flight.y);
    const headingDeg = headingDegrees(flight.heading);
    const gaugeAngle = (fraction) => Math.PI * 0.75 + clamp(fraction, 0, 1) * Math.PI * 1.5;
    this.drawGauge(ctx, width * 0.215, gaugeY, radius, 'SPEED km/h', String(speedKmh),
      gaugeAngle(flight.speed / (flight.stats.maxSpeed * 1.3)), { redFrom: 0.78 });
    this.drawAttitudeIndicator(ctx, width * 0.365, gaugeY, radius * 1.06, flight);
    this.drawGauge(ctx, width * 0.515, gaugeY, radius, 'ALTITUDE m', String(altitude),
      gaugeAngle((altitude % 1000) / 1000));
    this.drawGauge(ctx, width * 0.655, gaugeY, radius, 'HEADING', `${String(Math.round(headingDeg)).padStart(3, '0')}°`,
      gaugeAngle(headingDeg / 360), { needle: '#8fd8ff' });
    this.drawGauge(ctx, width * 0.785, gaugeY, radius * 0.82, 'V/S m/s',
      `${flight.vy >= 0 ? '+' : ''}${flight.vy.toFixed(1)}`,
      gaugeAngle(0.5 + clamp(flight.vy / 30, -0.5, 0.5)), { needle: '#9fe8a8' });
    this.drawGauge(ctx, width * 0.885, gaugeY, radius * 0.82, 'FUEL', `${Math.round(flight.fuel * 100)}%`,
      gaugeAngle(flight.fuel), { needle: flight.fuel < 0.15 ? '#ff6b57' : '#ffd166' });

    // Warning lamps row above the gauges.
    const lamps = [
      { label: 'STALL', on: flight.stalled, color: '#ff5040' },
      { label: 'GEAR', on: flight.gearDown, color: '#54e08a' },
      { label: 'FLAP', on: flight.flaps > 0, color: '#ffd166' },
      { label: 'FUEL', on: flight.fuel < 0.15, color: '#ffb347' },
      { label: 'ENG', on: flight.engineOut, color: '#ff5040' },
    ];
    lamps.forEach((lamp, index) => {
      const lx = width * 0.3 + index * width * 0.085;
      const ly = height * 0.715;
      ctx.fillStyle = lamp.on ? lamp.color : 'rgba(70,84,102,0.55)';
      ctx.beginPath();
      ctx.roundRect(lx - 26, ly - 11, 52, 22, 5);
      ctx.fill();
      ctx.fillStyle = lamp.on ? '#10151d' : 'rgba(190,205,225,0.6)';
      ctx.font = '700 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lamp.label, lx, ly + 0.5);
    });
    ctx.textBaseline = 'alphabetic';

    // Throttle quadrant on the left of the panel.
    const quadX = width * 0.085;
    const quadTop = height * 0.72;
    const quadHeight = height * 0.2;
    ctx.fillStyle = '#0d1219';
    ctx.beginPath();
    ctx.roundRect(quadX - 17, quadTop - 12, 34, quadHeight + 24, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(140,170,205,0.4)';
    ctx.stroke();
    ctx.fillStyle = '#26313f';
    ctx.fillRect(quadX - 3, quadTop, 6, quadHeight);
    const leverY = quadTop + (1 - flight.throttle) * quadHeight;
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.roundRect(quadX - 14, leverY - 8, 28, 16, 6);
    ctx.fill();
    ctx.fillStyle = 'rgba(200,216,235,0.9)';
    ctx.font = '600 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('THR', quadX, quadTop - 18);

    // Yoke that tilts and turns with the controls.
    const yokeX = width * 0.5;
    const yokeY = height * 0.965;
    ctx.save();
    ctx.translate(yokeX, yokeY);
    ctx.rotate((view.input ? view.input.roll : 0) * 0.5);
    ctx.strokeStyle = '#2c3747';
    ctx.lineWidth = Math.max(7, height * 0.014);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-width * 0.055, 0);
    ctx.quadraticCurveTo(0, -height * 0.035, width * 0.055, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, height * 0.01);
    ctx.lineTo(0, height * 0.06);
    ctx.stroke();
    ctx.restore();
  }

  // ---------------------------------------------------------------- HUD
  buildMinimap(paletteKey, palette) {
    if (this.minimapCache && this.minimapKey === paletteKey) return this.minimapCache;
    const size = 180;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const range = 6500;
    const step = 6;
    for (let py = 0; py < size; py += step) {
      for (let px = 0; px < size; px += step) {
        const wx = (px / size - 0.5) * range * 2;
        const wz = (py / size - 0.5) * range * 2;
        const height = terrainHeight(wx, wz);
        let color;
        if (height < WATER_LEVEL) color = palette.water;
        else color = terrainColor(height, 0.25, palette, wx, wz);
        ctx.fillStyle = rgbString(color.map((c) => c * (0.75 + palette.ambient * 0.35)));
        ctx.fillRect(px, py, step, step);
      }
    }
    this.minimapCache = canvas;
    this.minimapKey = paletteKey;
    return canvas;
  }

  drawMinimap(ctx, cx, cy, radius, view) {
    const flight = view.flight;
    const palette = view.palette;
    const map = this.buildMinimap(`${view.timeId}:${view.weatherId}`, palette);
    const range = 6500;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(map, cx - radius, cy - radius, radius * 2, radius * 2);
    ctx.fillStyle = 'rgba(8,14,22,0.18)';
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    const toMap = (x, z) => [
      cx + (x / (range * 2)) * radius * 2,
      cy + (z / (range * 2)) * radius * 2,
    ];
    // Runway strip.
    const [rx0, ry0] = toMap(-RUNWAY.length / 2, 0);
    const [rx1] = toMap(RUNWAY.length / 2, 0);
    ctx.fillStyle = '#e8ecf2';
    ctx.fillRect(rx0, ry0 - 1.6, rx1 - rx0, 3.2);
    // Objectives.
    for (const objective of view.objectives || []) {
      if (objective.done) continue;
      const [ox, oy] = toMap(objective.x, objective.z);
      ctx.beginPath();
      ctx.arc(ox, oy, objective.active ? 4.6 : 3, 0, Math.PI * 2);
      ctx.fillStyle = objective.active ? '#ffd166' : 'rgba(120,220,245,0.9)';
      ctx.fill();
      if (objective.active) {
        ctx.beginPath();
        ctx.arc(ox, oy, 7.5 + Math.sin(view.elapsed * 4) * 1.6, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,209,102,0.85)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }
    if (view.rival) {
      const [vx, vy] = toMap(view.rival.x, view.rival.z);
      ctx.beginPath();
      ctx.arc(vx, vy, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#ff6b9d';
      ctx.fill();
    }
    // Player arrow.
    const [px, py] = toMap(flight.x, flight.z);
    ctx.save();
    ctx.translate(clamp(px, cx - radius + 6, cx + radius - 6), clamp(py, cy - radius + 6, cy + radius - 6));
    ctx.rotate(flight.heading);
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(5.4, 6);
    ctx.lineTo(0, 3.2);
    ctx.lineTo(-5.4, 6);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#12304d';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(190,220,245,0.75)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', cx, cy - radius - 5);
  }

  drawCompassTape(ctx, width, flight) {
    const tapeWidth = Math.min(460, width * 0.44);
    const cx = width / 2;
    const y = 16;
    ctx.fillStyle = 'rgba(8,16,26,0.52)';
    ctx.beginPath();
    ctx.roundRect(cx - tapeWidth / 2, y, tapeWidth, 34, 8);
    ctx.fill();
    const headingDeg = headingDegrees(flight.heading);
    const pixelsPerDegree = tapeWidth / 90;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cx - tapeWidth / 2, y, tapeWidth, 34, 8);
    ctx.clip();
    ctx.textAlign = 'center';
    for (let offset = -50; offset <= 50; offset += 5) {
      const deg = ((Math.round((headingDeg + offset) / 5) * 5) % 360 + 360) % 360;
      const x = cx + (deg - headingDeg > 180 ? deg - headingDeg - 360 : deg - headingDeg < -180 ? deg - headingDeg + 360 : deg - headingDeg) * pixelsPerDegree;
      if (x < cx - tapeWidth / 2 - 20 || x > cx + tapeWidth / 2 + 20) continue;
      const major = deg % 45 === 0;
      ctx.fillStyle = major ? '#ffffff' : 'rgba(210,228,245,0.75)';
      ctx.fillRect(x - 1, y + (major ? 16 : 22), 2, major ? 12 : 7);
      if (major) {
        ctx.font = '700 14px system-ui, sans-serif';
        ctx.fillText(compassLabel(deg), x, y + 14);
      } else if (deg % 30 === 0) {
        ctx.font = '600 10px system-ui, sans-serif';
        ctx.fillText(String(deg / 10), x, y + 13);
      }
    }
    ctx.restore();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.moveTo(cx - 7, y + 34);
    ctx.lineTo(cx + 7, y + 34);
    ctx.lineTo(cx, y + 44);
    ctx.closePath();
    ctx.fill();
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${String(Math.round(headingDeg)).padStart(3, '0')}°`, cx, y + 60);
  }

  drawTape(ctx, x, cy, height, value, step, format, label, accent) {
    const tapeWidth = 74;
    ctx.fillStyle = 'rgba(8,16,26,0.52)';
    ctx.beginPath();
    ctx.roundRect(x, cy - height / 2, tapeWidth, height, 9);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, cy - height / 2, tapeWidth, height, 9);
    ctx.clip();
    const pixelsPerUnit = height / (step * 6);
    const firstTick = Math.floor((value - step * 3.4) / step) * step;
    ctx.textAlign = 'center';
    for (let tick = firstTick; tick <= value + step * 3.4; tick += step) {
      if (tick < 0) continue;
      const y = cy - (tick - value) * pixelsPerUnit;
      ctx.fillStyle = 'rgba(215,232,248,0.8)';
      ctx.fillRect(x + tapeWidth - 13, y - 1, 9, 2);
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.fillStyle = '#eaf3fc';
      ctx.fillText(format(tick), x + tapeWidth / 2 - 6, y + 4);
    }
    ctx.restore();
    // Current value box.
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(x + 4, cy - 16, tapeWidth - 8, 32, 7);
    ctx.fill();
    ctx.fillStyle = '#0c1622';
    ctx.font = '800 17px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(format(Math.round(value)), x + tapeWidth / 2, cy + 6);
    ctx.fillStyle = 'rgba(220,236,250,0.92)';
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.fillText(label, x + tapeWidth / 2, cy - height / 2 - 8);
  }

  /** Chase/cockpit HUD: compass, tapes, objective banner, bars, warnings, floaters. */
  drawHud(ctx, width, height, view) {
    const flight = view.flight;
    this.drawCompassTape(ctx, width, flight);
    if (view.cameraMode !== 'cockpit') {
      const tapeHeight = Math.min(300, height * 0.44);
      this.drawTape(ctx, 18, height * 0.46, tapeHeight, flight.speed * 3.6, 20,
        (v) => String(Math.round(v)), 'SPEED km/h', '#ffd166');
      this.drawTape(ctx, width - 92, height * 0.46, tapeHeight, flight.y, 50,
        (v) => String(Math.round(v)), 'ALTITUDE m', '#8fd8ff');
      // Artificial horizon mini, bottom centre-left of the minimap cluster.
      this.drawAttitudeIndicator(ctx, width - 128, height - 108, 44, flight);
    }
    if (view.cameraMode === 'cockpit') this.drawMinimap(ctx, 96, 158, 68, view);
    else this.drawMinimap(ctx, 104, height - 104, 82, view);

    // Objective banner under the compass.
    if (view.objectiveText) {
      ctx.font = '700 17px system-ui, sans-serif';
      const textWidth = ctx.measureText(view.objectiveText).width;
      const boxWidth = textWidth + 44;
      ctx.fillStyle = 'rgba(8,16,26,0.58)';
      ctx.beginPath();
      ctx.roundRect(width / 2 - boxWidth / 2, 88, boxWidth, 36, 10);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,209,102,0.65)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#ffe9b0';
      ctx.textAlign = 'center';
      ctx.fillText(view.objectiveText, width / 2, 111);
    }
    // Score and mission clock, top right.
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(8,16,26,0.5)';
    ctx.beginPath();
    ctx.roundRect(width - 196, 14, 182, view.progressText ? 74 : 50, 10);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 20px system-ui, sans-serif';
    ctx.fillText(`${view.score || 0} pts`, width - 28, 40);
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(215,232,248,0.95)';
    ctx.fillText(`⏱ ${formatTime(view.missionTime || 0)}`, width - 28, 62);
    if (view.progressText) ctx.fillText(view.progressText, width - 28, 82);

    // Throttle / fuel / damage bars, bottom centre.
    const barWidth = Math.min(300, width * 0.3);
    const barX = width / 2 - barWidth / 2;
    const barY = height - 58;
    const drawBar = (y, fraction, color, label) => {
      ctx.fillStyle = 'rgba(8,16,26,0.55)';
      ctx.beginPath();
      ctx.roundRect(barX, y, barWidth, 15, 7);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(barX + 2, y + 2, Math.max(0, (barWidth - 4) * clamp(fraction, 0, 1)), 11, 5);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(label, barX + 8, y + 11.5);
    };
    if (view.cameraMode !== 'cockpit') {
      drawBar(barY, flight.throttle, '#ffd166', `THROTTLE ${Math.round(flight.throttle * 100)}%`);
      drawBar(barY + 21, flight.fuel, flight.fuel < 0.15 ? '#ff6b57' : '#54c8e8', `FUEL ${Math.round(flight.fuel * 100)}%`);
      if (flight.damage > 0.03) {
        drawBar(barY - 21, 1 - flight.damage, flight.damage > 0.55 ? '#ff5040' : '#ffb347',
          `AIRFRAME ${Math.round((1 - flight.damage) * 100)}%`);
      }
      // Gear / flap indicators.
      ctx.font = '700 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = flight.gearDown ? '#54e08a' : 'rgba(200,215,232,0.65)';
      ctx.fillText(flight.gearDown ? 'GEAR ▼' : 'GEAR ▲', width / 2 - barWidth / 2 - 52, barY + 13);
      ctx.fillStyle = flight.flaps > 0 ? '#ffd166' : 'rgba(200,215,232,0.65)';
      ctx.fillText(`FLAP ${flight.flaps}`, width / 2 + barWidth / 2 + 46, barY + 13);
    }

    // Warnings, centre screen, flashing when dangerous.
    const warnings = flightWarnings(flight);
    warnings.slice(0, 2).forEach((warning, index) => {
      const flash = warning.level !== 'danger' || Math.sin(view.elapsed * 9) > -0.25;
      if (!flash) return;
      ctx.font = '800 27px system-ui, sans-serif';
      const textWidth = ctx.measureText(warning.text).width;
      const y = height * 0.3 + index * 44;
      ctx.fillStyle = warning.level === 'danger' ? 'rgba(160,22,14,0.78)' : 'rgba(146,96,10,0.78)';
      ctx.beginPath();
      ctx.roundRect(width / 2 - textWidth / 2 - 22, y - 30, textWidth + 44, 42, 10);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.fillText(warning.text, width / 2, y);
    });

    // Target marker with distance and an off-screen edge arrow.
    const target = (view.objectives || []).find((objective) => objective.active);
    if (target && view.camera) {
      const distance = Math.hypot(target.x - flight.x, target.y - flight.y, target.z - flight.z);
      const point = view.camera.project(target.x, target.y, target.z);
      ctx.font = '700 14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      if (point && point.x > 40 && point.x < width - 40 && point.y > 60 && point.y < height - 40) {
        ctx.save();
        ctx.translate(point.x, point.y);
        ctx.rotate(Math.PI / 4);
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 2.4;
        ctx.strokeRect(-11, -11, 22, 22);
        ctx.restore();
        ctx.fillStyle = '#ffe9b0';
        ctx.fillText(`${Math.round(distance)} m`, point.x, point.y - 24);
      } else {
        // Bearing arrow at the screen edge.
        const bearing = Math.atan2(target.x - flight.x, -(target.z - flight.z));
        const relative = wrapAngle(bearing - flight.heading);
        const edgeX = clamp(width / 2 + Math.sin(relative) * width * 0.42, 54, width - 54);
        const edgeY = Math.abs(relative) > Math.PI / 2 ? height - 120 : 150;
        ctx.save();
        ctx.translate(edgeX, edgeY);
        ctx.rotate(relative);
        ctx.fillStyle = '#ffd166';
        ctx.beginPath();
        ctx.moveTo(0, -17);
        ctx.lineTo(11, 10);
        ctx.lineTo(0, 4);
        ctx.lineTo(-11, 10);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        ctx.fillStyle = '#ffe9b0';
        ctx.fillText(`${Math.round(distance)} m`, edgeX, edgeY + 32);
      }
    }

    // Score floaters rising from the middle of the screen.
    for (const floater of view.floaters || []) {
      const t = floater.age / floater.maxAge;
      ctx.globalAlpha = clamp(1 - t, 0, 1);
      ctx.font = `800 ${floater.big ? 30 : 21}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = floater.color || '#ffd166';
      ctx.strokeStyle = 'rgba(10,18,28,0.65)';
      ctx.lineWidth = 4;
      const y = height * 0.42 - t * 74 + (floater.lane || 0) * 30;
      ctx.strokeText(floater.text, width / 2, y);
      ctx.fillText(floater.text, width / 2, y);
      ctx.globalAlpha = 1;
    }

    // Damage vignette and speed streaks for feel.
    if (flight.damage > 0.35 && !flight.crashed) {
      const vignette = ctx.createRadialGradient(width / 2, height / 2, height * 0.42, width / 2, height / 2, height * 0.85);
      vignette.addColorStop(0, 'rgba(180,20,10,0)');
      vignette.addColorStop(1, `rgba(180,20,10,${(flight.damage - 0.35) * 0.55})`);
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);
    }
    void altitudeAgl;
  }
}
