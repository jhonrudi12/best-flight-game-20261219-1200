// ui.js — every menu screen drawn over the live 3D valley: title, mission board,
// hangar (aircraft shop and upgrades), pilot codex, achievements, free-flight setup,
// mission briefing, pause, victory and game-over. Buttons register themselves into
// game.buttons each frame; main.js dispatches the action strings on click.

import { clamp, formatTime } from './util.js';
import { AIRCRAFT, UPGRADES, MISSIONS, ACHIEVEMENTS, CODEX, WEATHERS, TIMES, GAME_TITLE, GAME_SUBTITLE } from './data.js';

export function panel(ctx, x, y, w, h, options = {}) {
  ctx.fillStyle = options.fill || 'rgba(10,18,30,0.78)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, options.radius || 16);
  ctx.fill();
  ctx.strokeStyle = options.stroke || 'rgba(150,195,235,0.4)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

export function drawButton(ctx, game, x, y, w, h, label, action, options = {}) {
  const hovered = game.mouse.x >= x && game.mouse.x <= x + w && game.mouse.y >= y && game.mouse.y <= y + h;
  const disabled = options.disabled;
  ctx.fillStyle = disabled
    ? 'rgba(52,64,80,0.72)'
    : options.primary
      ? (hovered ? '#ffb84d' : '#f59e2e')
      : hovered
        ? 'rgba(64,104,150,0.92)'
        : 'rgba(24,42,64,0.88)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 11);
  ctx.fill();
  ctx.strokeStyle = options.primary ? 'rgba(255,225,170,0.9)' : 'rgba(150,195,235,0.55)';
  ctx.lineWidth = hovered && !disabled ? 2.4 : 1.4;
  ctx.stroke();
  ctx.fillStyle = disabled ? 'rgba(190,205,222,0.55)' : options.primary ? '#2a1a05' : '#eaf3fc';
  ctx.font = `${options.primary ? 800 : 700} ${options.fontSize || 17}px system-ui, sans-serif`;
  ctx.textAlign = options.align || 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, options.align === 'left' ? x + 18 : x + w / 2, y + h / 2 + 1);
  ctx.textBaseline = 'alphabetic';
  if (!disabled) game.buttons.push({ x, y, w, h, action });
  return hovered;
}

export function drawStars(ctx, cx, cy, earned, size = 13) {
  for (let i = 0; i < 3; i += 1) {
    const x = cx + (i - 1) * (size * 2.3);
    ctx.save();
    ctx.translate(x, cy);
    ctx.beginPath();
    for (let point = 0; point < 10; point += 1) {
      const radius = point % 2 === 0 ? size : size * 0.46;
      const angle = -Math.PI / 2 + (point / 10) * Math.PI * 2;
      const px = Math.cos(angle) * radius;
      const py = Math.sin(angle) * radius;
      if (point === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = i < earned ? '#ffd166' : 'rgba(160,180,205,0.32)';
    ctx.fill();
    ctx.strokeStyle = i < earned ? '#c98f1d' : 'rgba(160,180,205,0.5)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }
}

/** Side-profile aircraft silhouette for hangar cards and the title screen. */
export function drawPlaneProfile(ctx, cx, cy, scale, plane) {
  const body = `rgb(${plane.body[0]},${plane.body[1]},${plane.body[2]})`;
  const accent = `rgb(${plane.accent[0]},${plane.accent[1]},${plane.accent[2]})`;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  // Fuselage.
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-52, 2);
  ctx.quadraticCurveTo(-58, -6, -44, -8);
  ctx.lineTo(18, -9);
  ctx.quadraticCurveTo(44, -8, 56, -16);
  ctx.lineTo(58, -4);
  ctx.quadraticCurveTo(40, 4, 10, 6);
  ctx.lineTo(-38, 7);
  ctx.quadraticCurveTo(-50, 7, -52, 2);
  ctx.closePath();
  ctx.fill();
  // Tail fin.
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(38, -8);
  ctx.lineTo(52, -26);
  ctx.lineTo(58, -25);
  ctx.lineTo(56, -8);
  ctx.closePath();
  ctx.fill();
  // Wing(s).
  ctx.fillStyle = body;
  const wingY = plane.kind === 'jet' || plane.kind === 'cargo' ? 4 : -10;
  ctx.beginPath();
  ctx.moveTo(-16, wingY);
  ctx.lineTo(16, wingY + (plane.kind === 'jet' ? 3 : 0));
  ctx.lineTo(24, wingY + 7);
  ctx.lineTo(-8, wingY + 7);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.fillRect(14, wingY + 1, 9, 6);
  if (plane.kind === 'biplane') {
    ctx.fillStyle = body;
    ctx.fillRect(-18, 8, 40, 5);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-12, -3);
    ctx.lineTo(-8, 8);
    ctx.moveTo(12, -3);
    ctx.lineTo(16, 8);
    ctx.stroke();
  }
  // Canopy.
  ctx.fillStyle = 'rgba(90,150,195,0.95)';
  ctx.beginPath();
  ctx.ellipse(-8, -10, 13, 6, 0, Math.PI, 0);
  ctx.fill();
  if (plane.kind === 'jet') {
    ctx.fillStyle = 'rgba(255,150,60,0.9)';
    ctx.beginPath();
    ctx.moveTo(57, -2);
    ctx.lineTo(72, 1);
    ctx.lineTo(57, 5);
    ctx.closePath();
    ctx.fill();
  } else {
    // Propeller.
    ctx.strokeStyle = 'rgba(28,30,36,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-56, -20);
    ctx.lineTo(-56, 16);
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(-54, -2, 4.4, 0, Math.PI * 2);
    ctx.fill();
  }
  if (plane.kind === 'seaplane') {
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(-34, 17, 62, 7, 3.5);
    ctx.fill();
    ctx.strokeStyle = body;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-16, 6);
    ctx.lineTo(-14, 17);
    ctx.moveTo(14, 6);
    ctx.lineTo(16, 17);
    ctx.stroke();
  } else {
    ctx.strokeStyle = 'rgba(40,44,52,0.9)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-12, 7);
    ctx.lineTo(-14, 16);
    ctx.moveTo(16, 7);
    ctx.lineTo(18, 16);
    ctx.stroke();
    ctx.fillStyle = '#22262e';
    ctx.beginPath();
    ctx.arc(-14, 18, 5, 0, Math.PI * 2);
    ctx.arc(18, 18, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function statBar(ctx, x, y, w, label, fraction, color) {
  ctx.fillStyle = 'rgba(215,232,248,0.92)';
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(label, x, y + 4);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.beginPath();
  ctx.roundRect(x + 74, y - 6, w - 74, 11, 5);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x + 74, y - 6, Math.max(6, (w - 74) * clamp(fraction, 0, 1)), 11, 5);
  ctx.fill();
}

export function planeStatFractions(plane) {
  return {
    speed: plane.maxSpeed / 125,
    agility: plane.agility / 1.6,
    armor: plane.armor / 130,
    fuel: plane.fuel / 17,
  };
}

// ------------------------------------------------------------------ title
export function drawTitle(ctx, width, height, game) {
  // Soft darkening on the left so the menu reads over any sky.
  const shade = ctx.createLinearGradient(0, 0, width * 0.62, 0);
  shade.addColorStop(0, 'rgba(6,12,22,0.62)');
  shade.addColorStop(1, 'rgba(6,12,22,0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);

  const left = Math.max(42, width * 0.055);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd166';
  ctx.font = '800 19px system-ui, sans-serif';
  ctx.fillText('✈  VALE FIELD FLYING CLUB', left, height * 0.115);
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${Math.min(84, width * 0.068)}px system-ui, sans-serif`;
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 4;
  ctx.fillText(GAME_TITLE, left - 3, height * 0.115 + Math.min(84, width * 0.068) * 0.98);
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = 'rgba(226,240,252,0.95)';
  ctx.font = '500 19px system-ui, sans-serif';
  ctx.fillText(GAME_SUBTITLE, left, height * 0.115 + Math.min(84, width * 0.068) * 1.42);

  const menuY = height * 0.405;
  const buttonW = 320;
  const buttonH = 45;
  const gap = 8;
  const entries = [
    ['▶  Campaign missions', 'missions', true],
    ['Free flight', 'setup-free', false],
    ['Time trial vs ghost', 'timetrial', false],
    [`Daily challenge · ${game.dailyLabel}`, 'daily', false],
    ['Endless rings', 'endless', false],
    ['Hangar & upgrades', 'hangar', false],
  ];
  entries.forEach(([label, action, primary], index) => {
    drawButton(ctx, game, left, menuY + index * (buttonH + gap), buttonW, buttonH, label, action,
      { primary, align: 'left', fontSize: 17 });
  });
  const smallY = menuY + entries.length * (buttonH + gap) + 4;
  drawButton(ctx, game, left, smallY, 154, 40, '📖 Codex', 'codex', { fontSize: 15 });
  drawButton(ctx, game, left + 166, smallY, 154, 40, '🏅 Badges', 'achievements', { fontSize: 15 });

  // Pilot card, bottom right: coins, stars, selected aircraft.
  const cardW = 348;
  const cardH = 196;
  const cardX = width - cardW - 36;
  const cardY = height - cardH - 36;
  panel(ctx, cardX, cardY, cardW, cardH);
  const plane = game.selectedPlane;
  ctx.fillStyle = '#ffd166';
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('YOUR AIRCRAFT', cardX + 20, cardY + 30);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 23px system-ui, sans-serif';
  ctx.fillText(plane.name, cardX + 20, cardY + 58);
  drawPlaneProfile(ctx, cardX + cardW - 74, cardY + 50, 0.72, plane);
  const fractions = planeStatFractions(plane);
  statBar(ctx, cardX + 20, cardY + 88, cardW - 40, 'Speed', fractions.speed, '#ffd166');
  statBar(ctx, cardX + 20, cardY + 112, cardW - 40, 'Agility', fractions.agility, '#54c8e8');
  statBar(ctx, cardX + 20, cardY + 136, cardW - 40, 'Armor', fractions.armor, '#9fe8a8');
  ctx.fillStyle = '#ffe9b0';
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.fillText(`🪙 ${game.save.coins} coins`, cardX + 20, cardY + 172);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'right';
  ctx.fillText(`★ ${game.totalStars} / ${MISSIONS.length * 3}`, cardX + cardW - 20, cardY + 172);
  ctx.textAlign = 'left';

  ctx.fillStyle = 'rgba(226,240,252,0.85)';
  ctx.font = '500 14px system-ui, sans-serif';
  ctx.fillText('W/S pitch · A/D bank · Shift/Ctrl throttle · G gear · F flaps · C camera · M mute',
    left, height - 24);
}

// ------------------------------------------------------------------ missions
export function drawMissions(ctx, width, height, game) {
  ctx.fillStyle = 'rgba(6,12,22,0.55)';
  ctx.fillRect(0, 0, width, height);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 40px system-ui, sans-serif';
  ctx.fillText('Campaign missions', 48, 64);
  ctx.fillStyle = 'rgba(226,240,252,0.9)';
  ctx.font = '500 16px system-ui, sans-serif';
  ctx.fillText(`Twelve jobs around the Vale. Stars are for speed and a clean airframe.   🪙 ${game.save.coins}`, 50, 92);

  const cols = 3;
  const cardW = (width - 96 - (cols - 1) * 18) / cols;
  const cardH = (height - 232) / 4;
  MISSIONS.forEach((mission, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = 48 + col * (cardW + 18);
    const y = 112 + row * (cardH + 14);
    const unlocked = index === 0 || (game.save.stars[MISSIONS[index - 1].id] || 0) > 0;
    const earned = game.save.stars[mission.id] || 0;
    panel(ctx, x, y, cardW, cardH, {
      fill: unlocked ? 'rgba(12,24,40,0.86)' : 'rgba(16,22,32,0.72)',
      stroke: earned === 3 ? 'rgba(255,209,102,0.85)' : 'rgba(150,195,235,0.4)',
    });
    ctx.fillStyle = unlocked ? '#ffd166' : 'rgba(180,198,220,0.6)';
    ctx.font = '800 13px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${String(index + 1).padStart(2, '0')} · ${TIMES[mission.time].name.toUpperCase()} · ${WEATHERS[mission.weather].name.toUpperCase()}`, x + 16, y + 24);
    ctx.fillStyle = unlocked ? '#ffffff' : 'rgba(200,214,232,0.6)';
    ctx.font = '800 20px system-ui, sans-serif';
    ctx.fillText(unlocked ? mission.name : '🔒 Locked', x + 16, y + 50);
    ctx.fillStyle = 'rgba(215,232,248,0.88)';
    ctx.font = '500 13.5px system-ui, sans-serif';
    const brief = unlocked ? mission.brief : 'Finish the previous mission to unlock.';
    wrapText(ctx, brief, x + 16, y + 72, cardW - 32, 18, 2);
    drawStars(ctx, x + 52, y + cardH - 22, earned, 11);
    ctx.fillStyle = '#ffe9b0';
    ctx.font = '700 13.5px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`🪙 ${mission.reward} · par ${formatTime(mission.par)}`, x + cardW - 16, y + cardH - 17);
    ctx.textAlign = 'left';
    if (unlocked) game.buttons.push({ x, y, w: cardW, h: cardH, action: `mission:${mission.id}` });
  });
  drawButton(ctx, game, 48, height - 64, 170, 44, '← Back', 'back');
}

// ------------------------------------------------------------------ briefing
export function drawBriefing(ctx, width, height, game) {
  ctx.fillStyle = 'rgba(6,12,22,0.5)';
  ctx.fillRect(0, 0, width, height);
  const mission = game.briefingMission;
  const panelW = Math.min(680, width - 80);
  const panelH = 430;
  const x = (width - panelW) / 2;
  const y = (height - panelH) / 2;
  panel(ctx, x, y, panelW, panelH);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd166';
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.fillText(`${TIMES[mission.time].name.toUpperCase()} · ${WEATHERS[mission.weather].name.toUpperCase()} · ${mission.rings} RINGS`, x + 34, y + 46);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 38px system-ui, sans-serif';
  ctx.fillText(mission.name, x + 34, y + 90);
  ctx.fillStyle = 'rgba(226,240,252,0.95)';
  ctx.font = '500 17.5px system-ui, sans-serif';
  wrapText(ctx, mission.brief, x + 34, y + 126, panelW - 68, 25, 3);
  const plane = game.selectedPlane;
  drawPlaneProfile(ctx, x + panelW - 118, y + 196, 1.05, plane);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 16px system-ui, sans-serif';
  ctx.fillText(`Aircraft: ${plane.name}`, x + 34, y + 212);
  ctx.fillStyle = 'rgba(215,232,248,0.9)';
  ctx.font = '500 15px system-ui, sans-serif';
  ctx.fillText(`Three stars under ${formatTime(mission.par)} · two under ${formatTime(mission.twoStar)}`, x + 34, y + 240);
  ctx.fillText(`Reward 🪙 ${mission.reward} plus ring bonuses`, x + 34, y + 266);
  if (mission.kind === 'delivery') ctx.fillText('Press X over the lit pad to drop the crate.', x + 34, y + 292);
  if (mission.finish === 'land') ctx.fillText('Finish by landing on the Vale Field runway and stopping.', x + 34, y + 292);
  if (mission.kind === 'race') ctx.fillText('Vex flies the same rings — first through the last one wins.', x + 34, y + 292);
  drawStars(ctx, x + 76, y + 330, game.save.stars[mission.id] || 0, 14);
  ctx.fillStyle = 'rgba(215,232,248,0.85)';
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillText('best so far', x + 132, y + 335);
  drawButton(ctx, game, x + 34, y + panelH - 76, 200, 50, '← Missions', 'missions');
  drawButton(ctx, game, x + panelW - 264, y + panelH - 76, 230, 50, 'Take off ▶', `start:${mission.id}`,
    { primary: true, fontSize: 19 });
}

// ------------------------------------------------------------------ hangar
export function drawHangar(ctx, width, height, game) {
  ctx.fillStyle = 'rgba(6,12,22,0.58)';
  ctx.fillRect(0, 0, width, height);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 40px system-ui, sans-serif';
  ctx.fillText('Hangar', 48, 64);
  ctx.fillStyle = '#ffe9b0';
  ctx.font = '800 19px system-ui, sans-serif';
  ctx.fillText(`🪙 ${game.save.coins} coins`, 50, 94);

  const cardW = (width - 96 - 4 * 14) / 5;
  const cardH = 274;
  AIRCRAFT.forEach((plane, index) => {
    const x = 48 + index * (cardW + 14);
    const y = 116;
    const owned = game.save.unlocked.includes(plane.id);
    const selected = game.save.selectedPlane === plane.id;
    panel(ctx, x, y, cardW, cardH, {
      fill: selected ? 'rgba(38,58,28,0.9)' : 'rgba(12,24,40,0.88)',
      stroke: selected ? 'rgba(140,230,140,0.9)' : 'rgba(150,195,235,0.4)',
    });
    drawPlaneProfile(ctx, x + cardW / 2, y + 62, Math.min(1.15, cardW / 150), plane);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 17px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(plane.name, x + cardW / 2, y + 118);
    const fractions = planeStatFractions(plane);
    statBar(ctx, x + 16, y + 142, cardW - 32, 'Speed', fractions.speed, '#ffd166');
    statBar(ctx, x + 16, y + 164, cardW - 32, 'Agility', fractions.agility, '#54c8e8');
    statBar(ctx, x + 16, y + 186, cardW - 32, 'Armor', fractions.armor, '#9fe8a8');
    statBar(ctx, x + 16, y + 208, cardW - 32, 'Fuel', fractions.fuel, '#f2a0c0');
    if (selected) {
      drawButton(ctx, game, x + 16, y + cardH - 44, cardW - 32, 34, '✓ Selected', 'none',
        { disabled: true, fontSize: 14 });
    } else if (owned) {
      drawButton(ctx, game, x + 16, y + cardH - 44, cardW - 32, 34, 'Select', `plane:${plane.id}`, { fontSize: 14 });
    } else {
      drawButton(ctx, game, x + 16, y + cardH - 44, cardW - 32, 34, `Buy 🪙 ${plane.price}`,
        `buy-plane:${plane.id}`, { fontSize: 14, disabled: game.save.coins < plane.price, primary: game.save.coins >= plane.price });
    }
    ctx.textAlign = 'left';
  });

  const plane = game.selectedPlane;
  ctx.fillStyle = 'rgba(226,240,252,0.92)';
  ctx.font = 'italic 500 15.5px system-ui, sans-serif';
  ctx.fillText(`${plane.name} — ${plane.blurb}`, 50, 116 + cardH + 30);

  // Upgrades row.
  const upY = 116 + cardH + 52;
  const upW = (width - 96 - 3 * 14) / 4;
  UPGRADES.forEach((upgrade, index) => {
    const x = 48 + index * (upW + 14);
    const level = game.save.upgrades[upgrade.id] || 0;
    panel(ctx, x, upY, upW, 118);
    ctx.fillStyle = '#ffd166';
    ctx.font = '800 13px system-ui, sans-serif';
    ctx.fillText(upgrade.icon, x + 16, upY + 26);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 17px system-ui, sans-serif';
    ctx.fillText(upgrade.name, x + 68, upY + 27);
    ctx.fillStyle = 'rgba(215,232,248,0.88)';
    ctx.font = '500 13px system-ui, sans-serif';
    wrapText(ctx, upgrade.blurb, x + 16, upY + 48, upW - 32, 17, 2);
    for (let pip = 0; pip < upgrade.max; pip += 1) {
      ctx.beginPath();
      ctx.arc(x + 24 + pip * 22, upY + 88, 7, 0, Math.PI * 2);
      ctx.fillStyle = pip < level ? '#ffd166' : 'rgba(160,180,205,0.35)';
      ctx.fill();
    }
    if (level >= upgrade.max) {
      ctx.fillStyle = '#9fe8a8';
      ctx.font = '800 14px system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('MAX', x + upW - 16, upY + 93);
      ctx.textAlign = 'left';
    } else {
      const cost = upgrade.costs[level];
      drawButton(ctx, game, x + upW - 118, upY + 72, 102, 34, `🪙 ${cost}`,
        `upgrade:${upgrade.id}`, { fontSize: 14, disabled: game.save.coins < cost });
    }
  });
  drawButton(ctx, game, 48, height - 64, 170, 44, '← Back', 'back');
}

// ------------------------------------------------------------------ codex & badges
export function drawCodex(ctx, width, height, game) {
  ctx.fillStyle = 'rgba(6,12,22,0.58)';
  ctx.fillRect(0, 0, width, height);
  const panelW = Math.min(820, width - 80);
  const panelH = Math.min(540, height - 110);
  const x = (width - panelW) / 2;
  const y = (height - panelH) / 2;
  panel(ctx, x, y, panelW, panelH);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd166';
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.fillText(`PILOT CODEX · PAGE ${game.codexPage + 1} / ${CODEX.length}`, x + 36, y + 48);
  const page = CODEX[game.codexPage];
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 36px system-ui, sans-serif';
  ctx.fillText(page.title, x + 36, y + 94);
  ctx.fillStyle = 'rgba(230,242,252,0.96)';
  ctx.font = '500 17.5px system-ui, sans-serif';
  page.body.forEach((line, index) => {
    ctx.fillText(line, x + 36, y + 140 + index * 32);
  });
  drawButton(ctx, game, x + 36, y + panelH - 72, 150, 46, '← Prev', 'codex-prev',
    { disabled: game.codexPage === 0 });
  drawButton(ctx, game, x + 200, y + panelH - 72, 150, 46, 'Next →', 'codex-next',
    { disabled: game.codexPage >= CODEX.length - 1 });
  drawButton(ctx, game, x + panelW - 186, y + panelH - 72, 150, 46, 'Close', 'back', { primary: true });
}

export function drawAchievements(ctx, width, height, game) {
  ctx.fillStyle = 'rgba(6,12,22,0.58)';
  ctx.fillRect(0, 0, width, height);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 40px system-ui, sans-serif';
  ctx.fillText('Pilot badges', 48, 64);
  ctx.fillStyle = 'rgba(226,240,252,0.9)';
  ctx.font = '500 16px system-ui, sans-serif';
  ctx.fillText(`${game.save.achievements.length} of ${ACHIEVEMENTS.length} earned`, 50, 92);
  const cols = 3;
  const cardW = (width - 96 - (cols - 1) * 16) / cols;
  const cardH = 104;
  ACHIEVEMENTS.forEach((achievement, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = 48 + col * (cardW + 16);
    const y = 116 + row * (cardH + 14);
    const earned = game.save.achievements.includes(achievement.id);
    panel(ctx, x, y, cardW, cardH, {
      fill: earned ? 'rgba(52,44,14,0.9)' : 'rgba(12,24,40,0.82)',
      stroke: earned ? 'rgba(255,209,102,0.9)' : 'rgba(150,195,235,0.35)',
    });
    ctx.font = '30px system-ui, sans-serif';
    ctx.fillText(earned ? '🏅' : '☆', x + 18, y + 48);
    ctx.fillStyle = earned ? '#ffe9b0' : 'rgba(215,232,248,0.75)';
    ctx.font = '800 17.5px system-ui, sans-serif';
    ctx.fillText(achievement.name, x + 64, y + 40);
    ctx.fillStyle = 'rgba(215,232,248,0.88)';
    ctx.font = '500 13.5px system-ui, sans-serif';
    wrapText(ctx, achievement.desc, x + 64, y + 64, cardW - 82, 18, 2);
  });
  drawButton(ctx, game, 48, height - 64, 170, 44, '← Back', 'back');
}

// ------------------------------------------------------------------ free-flight setup
export function drawSetup(ctx, width, height, game) {
  ctx.fillStyle = 'rgba(6,12,22,0.5)';
  ctx.fillRect(0, 0, width, height);
  const panelW = Math.min(620, width - 80);
  const panelH = 420;
  const x = (width - panelW) / 2;
  const y = (height - panelH) / 2;
  panel(ctx, x, y, panelW, panelH);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 36px system-ui, sans-serif';
  ctx.fillText('Free flight', x + 34, y + 58);
  ctx.fillStyle = 'rgba(226,240,252,0.92)';
  ctx.font = '500 16px system-ui, sans-serif';
  wrapText(ctx, 'No rings, no clock. Pick the light and the weather, take off from Vale Field, and wander the whole valley — peaks, river, lake, sea and Port Sable.',
    x + 34, y + 90, panelW - 68, 23, 3);
  ctx.fillStyle = '#ffd166';
  ctx.font = '800 14px system-ui, sans-serif';
  ctx.fillText('TIME OF DAY', x + 34, y + 176);
  Object.entries(TIMES).forEach(([id, time], index) => {
    drawButton(ctx, game, x + 34 + index * ((panelW - 68) / 4), y + 190, (panelW - 68) / 4 - 8, 44,
      time.name, `setup-time:${id}`, { primary: game.setup.time === id, fontSize: 15 });
  });
  ctx.fillStyle = '#ffd166';
  ctx.font = '800 14px system-ui, sans-serif';
  ctx.fillText('WEATHER', x + 34, y + 272);
  Object.entries(WEATHERS).forEach(([id, weather], index) => {
    drawButton(ctx, game, x + 34 + index * ((panelW - 68) / 5), y + 286, (panelW - 68) / 5 - 8, 44,
      weather.name, `setup-weather:${id}`, { primary: game.setup.weather === id, fontSize: 13.5 });
  });
  drawButton(ctx, game, x + 34, y + panelH - 72, 170, 48, '← Back', 'back');
  drawButton(ctx, game, x + panelW - 264, y + panelH - 72, 230, 48, 'Take off ▶', 'start-free',
    { primary: true, fontSize: 18 });
}

// ------------------------------------------------------------------ pause / results
export function drawPause(ctx, width, height, game) {
  ctx.fillStyle = 'rgba(6,12,22,0.55)';
  ctx.fillRect(0, 0, width, height);
  const panelW = 400;
  const panelH = 400;
  const x = (width - panelW) / 2;
  const y = (height - panelH) / 2;
  panel(ctx, x, y, panelW, panelH);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 38px system-ui, sans-serif';
  ctx.fillText('Paused', width / 2, y + 62);
  ctx.fillStyle = 'rgba(226,240,252,0.9)';
  ctx.font = '500 15px system-ui, sans-serif';
  ctx.fillText(game.missionName || 'Free flight', width / 2, y + 92);
  const buttonX = x + 55;
  const buttonW = panelW - 110;
  drawButton(ctx, game, buttonX, y + 118, buttonW, 48, 'Resume ▶', 'resume', { primary: true });
  drawButton(ctx, game, buttonX, y + 178, buttonW, 48, 'Restart', 'restart');
  drawButton(ctx, game, buttonX, y + 238, buttonW, 48,
    game.cameraMode === 'cockpit' ? 'Camera: cockpit' : 'Camera: chase', 'camera');
  drawButton(ctx, game, buttonX, y + 298, buttonW, 48,
    game.save.muted ? 'Sound: off' : 'Sound: on', 'mute');
  drawButton(ctx, game, buttonX, y + 352 - 8, buttonW, 42, 'Quit to title', 'quit');
}

export function drawVictory(ctx, width, height, game) {
  const result = game.result;
  ctx.fillStyle = 'rgba(6,12,22,0.42)';
  ctx.fillRect(0, 0, width, height);
  const panelW = Math.min(600, width - 80);
  const panelH = 512;
  const x = (width - panelW) / 2;
  const y = (height - panelH) / 2;
  panel(ctx, x, y, panelW, panelH, { stroke: 'rgba(255,209,102,0.85)' });
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd166';
  ctx.font = '800 16px system-ui, sans-serif';
  ctx.fillText('MISSION COMPLETE', width / 2, y + 44);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 40px system-ui, sans-serif';
  ctx.fillText(result.title, width / 2, y + 90);
  drawStars(ctx, width / 2, y + 140, result.stars, 30);
  const rows = [
    ['Time', formatTime(result.time)],
    ['Score', `${result.score} pts`],
    ['Rings', `${result.rings}`],
    ['Top speed', `${Math.round(result.maxSpeed * 3.6)} km/h`],
    ['Highest point', `${Math.round(result.maxAltitude)} m`],
    ['Airframe', `${Math.round((1 - result.damage) * 100)}%`],
    ['Coins earned', `🪙 ${result.coins}`],
  ];
  rows.forEach(([label, value], index) => {
    const rowY = y + 192 + index * 29;
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(215,232,248,0.9)';
    ctx.font = '500 16.5px system-ui, sans-serif';
    ctx.fillText(label, x + 70, rowY);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 16.5px system-ui, sans-serif';
    ctx.fillText(value, x + panelW - 70, rowY);
  });
  if (result.note) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#9fe8a8';
    ctx.font = '700 15.5px system-ui, sans-serif';
    ctx.fillText(result.note, width / 2, y + 192 + rows.length * 29 + 10);
  }
  drawButton(ctx, game, x + 40, y + panelH - 72, 160, 48, 'Title', 'quit');
  drawButton(ctx, game, x + 216, y + panelH - 72, 160, 48, 'Fly again', 'restart');
  if (result.nextMissionId) {
    drawButton(ctx, game, x + panelW - 216, y + panelH - 72, 176, 48, 'Next ▶',
      `mission:${result.nextMissionId}`, { primary: true });
  } else {
    drawButton(ctx, game, x + panelW - 216, y + panelH - 72, 176, 48, 'Missions', 'missions',
      { primary: true });
  }
}

export function drawGameOver(ctx, width, height, game) {
  const result = game.result;
  ctx.fillStyle = 'rgba(30,6,6,0.5)';
  ctx.fillRect(0, 0, width, height);
  const panelW = Math.min(580, width - 80);
  const panelH = 380;
  const x = (width - panelW) / 2;
  const y = (height - panelH) / 2;
  panel(ctx, x, y, panelW, panelH, { stroke: 'rgba(255,120,100,0.8)' });
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ff9a86';
  ctx.font = '800 16px system-ui, sans-serif';
  ctx.fillText('AIRCRAFT DOWN', width / 2, y + 48);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 38px system-ui, sans-serif';
  ctx.fillText(result.title, width / 2, y + 94);
  ctx.fillStyle = 'rgba(240,226,220,0.95)';
  ctx.font = '500 17px system-ui, sans-serif';
  wrapText(ctx, result.reason || 'The Vale claims another airframe.', x + 50, y + 134, panelW - 100, 24, 3, 'center');
  ctx.fillStyle = 'rgba(215,232,248,0.9)';
  ctx.font = '600 15.5px system-ui, sans-serif';
  ctx.fillText(`Flew ${formatTime(result.time)} · ${result.rings} rings · ${result.score} pts`, width / 2, y + 224);
  ctx.fillText('The flying club will tow her home. No charge — this time.', width / 2, y + 252);
  drawButton(ctx, game, x + 50, y + panelH - 76, 180, 50, 'Title', 'quit');
  drawButton(ctx, game, x + panelW - 280, y + panelH - 76, 230, 50, 'Try again ▶', 'restart',
    { primary: true, fontSize: 18 });
}

/** Word-wrap helper; returns the y after the last line. */
export function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 99, align = 'left') {
  const words = text.split(' ');
  let line = '';
  let lines = 0;
  const previousAlign = ctx.textAlign;
  ctx.textAlign = align;
  const drawX = align === 'center' ? x + maxWidth / 2 : x;
  for (const word of words) {
    const trial = line ? `${line} ${word}` : word;
    if (ctx.measureText(trial).width > maxWidth && line) {
      ctx.fillText(line, drawX, y + lines * lineHeight);
      lines += 1;
      if (lines >= maxLines) {
        ctx.textAlign = previousAlign;
        return y + lines * lineHeight;
      }
      line = word;
    } else {
      line = trial;
    }
  }
  if (line && lines < maxLines) ctx.fillText(line, drawX, y + lines * lineHeight);
  ctx.textAlign = previousAlign;
  return y + (lines + 1) * lineHeight;
}
