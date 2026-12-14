/**
 * Pure-code procedural animated Canvas posters for all 6 Garden Arcade games + Hero banner.
 * Lightweight, DPR-aware, and automatically pausable while playing a game.
 */

function prepCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function drawHeroBackdrop(canvas, t) {
  const { ctx, w, h } = prepCanvas(canvas);
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#071426');
  grad.addColorStop(0.48, '#0f1c38');
  grad.addColorStop(1, '#26130b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Polar aurora ribbons + warm ember stream
  const ribbons = [
    { color: 'rgba(16, 185, 129, 0.36)', amp: 24, freq: 0.0075, speed: 0.65, yBase: h * 0.28 },
    { color: 'rgba(56, 189, 248, 0.34)', amp: 28, freq: 0.006, speed: 0.52, yBase: h * 0.42 },
    { color: 'rgba(249, 115, 22, 0.34)', amp: 18, freq: 0.009, speed: 0.8, yBase: h * 0.66 },
  ];
  for (const r of ribbons) {
    ctx.beginPath();
    for (let x = 0; x <= w; x += 10) {
      const y =
        r.yBase +
        Math.sin(x * r.freq + t * r.speed) * r.amp +
        Math.cos(x * 0.003 - t * 0.4) * 10;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = r.color;
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }

  // Right-side furnace glow for Flagship Frostfall 3D
  const fx = w * 0.78;
  const fy = h * 0.52;
  const furnaceGlow = ctx.createRadialGradient(fx, fy, 4, fx, fy, Math.min(w, h) * 0.52);
  furnaceGlow.addColorStop(0, 'rgba(251, 146, 60, 0.38)');
  furnaceGlow.addColorStop(0.45, 'rgba(249, 115, 22, 0.14)');
  furnaceGlow.addColorStop(1, 'transparent');
  ctx.fillStyle = furnaceGlow;
  ctx.beginPath();
  ctx.arc(fx, fy, Math.min(w, h) * 0.52, 0, Math.PI * 2);
  ctx.fill();

  // Falling polar snowflakes + embers
  for (let i = 0; i < 24; i++) {
    const seed = i * 1.618;
    const x = ((i * 53 + t * (28 + (i % 4) * 9)) % (w + 30)) - 15;
    const y = ((i * 37 + t * (18 + (i % 3) * 7)) % (h + 20)) - 10;
    const radius = 1.4 + (i % 3) * 0.9;
    const alpha = 0.25 + 0.45 * Math.abs(Math.sin(t * 1.4 + seed));
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle =
      i % 4 === 0
        ? `rgba(251, 146, 60, ${alpha})`
        : i % 3 === 0
          ? `rgba(52, 211, 153, ${alpha})`
          : `rgba(224, 242, 254, ${alpha})`;
    ctx.fill();
  }
}

function drawFrostfall3DPoster(canvas, t) {
  const { ctx, w, h } = prepCanvas(canvas);
  // Arctic night sky with aurora borealis
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#040c1c');
  bg.addColorStop(0.48, '#0b1d36');
  bg.addColorStop(1, '#1a110d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Flowing Aurora curtain across top sky
  for (let band = 0; band < 2; band++) {
    ctx.beginPath();
    for (let x = 0; x <= w; x += 8) {
      const y =
        h * (0.2 + band * 0.08) +
        Math.sin(x * 0.014 + t * (0.9 + band * 0.35) + band) * 14 +
        Math.cos(x * 0.007 - t * 0.5) * 6;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = band === 0 ? 'rgba(52, 211, 153, 0.52)' : 'rgba(56, 189, 248, 0.42)';
    ctx.lineWidth = band === 0 ? 5 : 3;
    ctx.shadowColor = band === 0 ? '#10b981' : '#38bdf8';
    ctx.shadowBlur = 16;
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // Far glacier peaks silhouette
  ctx.beginPath();
  ctx.moveTo(0, h * 0.64);
  ctx.lineTo(w * 0.14, h * 0.44);
  ctx.lineTo(w * 0.28, h * 0.56);
  ctx.lineTo(w * 0.44, h * 0.39);
  ctx.lineTo(w * 0.62, h * 0.55);
  ctx.lineTo(w * 0.8, h * 0.41);
  ctx.lineTo(w, h * 0.58);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fillStyle = 'rgba(14, 30, 54, 0.85)';
  ctx.fill();

  // Isometric snow ridge foreground
  ctx.beginPath();
  ctx.moveTo(0, h * 0.68);
  ctx.quadraticCurveTo(w * 0.5, h * 0.58, w, h * 0.72);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  const snowGrad = ctx.createLinearGradient(0, h * 0.58, 0, h);
  snowGrad.addColorStop(0, '#162b47');
  snowGrad.addColorStop(1, '#091222');
  ctx.fillStyle = snowGrad;
  ctx.fill();

  // 3D Shelter Dome + Blazing Furnace Core in center
  const cx = w * 0.52;
  const cy = h * 0.6;
  const pulse = 1 + 0.08 * Math.sin(t * 4.2);

  // Expanding warm heat aura
  for (let i = 0; i < 3; i++) {
    const p = (t * 0.4 + i * 0.33) % 1;
    const rx = 20 + p * w * 0.34;
    const ry = 10 + p * h * 0.2;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 4, rx, ry, 0, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(251, 146, 60, ${(1 - p) * 0.58})`;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Warm furnace glow
  const glow = ctx.createRadialGradient(cx, cy, 3, cx, cy, 52 * pulse);
  glow.addColorStop(0, '#fff7ed');
  glow.addColorStop(0.28, '#fb923c');
  glow.addColorStop(0.62, 'rgba(234, 88, 12, 0.32)');
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, 52 * pulse, 0, Math.PI * 2);
  ctx.fill();

  // Bunker silhouette + chimney embers
  ctx.fillStyle = '#0f172a';
  ctx.strokeStyle = 'rgba(251, 146, 60, 0.75)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(cx - 28, cy + 8);
  ctx.lineTo(cx - 22, cy - 12);
  ctx.lineTo(cx, cy - 22);
  ctx.lineTo(cx + 24, cy - 11);
  ctx.lineTo(cx + 28, cy + 8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Glowing bunker window
  ctx.fillStyle = '#fde68a';
  ctx.shadowColor = '#f97316';
  ctx.shadowBlur = 12;
  ctx.fillRect(cx - 8, cy - 8, 16, 8);
  ctx.shadowBlur = 0;

  // v15.0 Warm-carry amber footprints trail in snow
  for (let f = 0; f < 6; f++) {
    const fx = cx - 42 - f * 11;
    const fy = cy + 12 + (f % 2 === 0 ? -2 : 2) + f * 2;
    const a = Math.max(0.15, 0.8 - f * 0.11) * (0.75 + 0.25 * Math.sin(t * 3 - f));
    ctx.beginPath();
    ctx.ellipse(fx, fy, 3.6, 2.2, -0.2, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(251, 146, 60, ${a})`;
    ctx.fill();
  }

  // Rising chimney embers
  for (let e = 0; e < 7; e++) {
    const ep = (t * 0.7 + e * 0.15) % 1;
    const ex = cx + 10 + Math.sin(t * 4 + e) * 6 + ep * 10;
    const ey = cy - 20 - ep * 38;
    ctx.beginPath();
    ctx.arc(ex, ey, 1.8 * (1 - ep * 0.6), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(253, 186, 116, ${1 - ep})`;
    ctx.fill();
  }

  // Blizzard diagonal snow streaks
  ctx.strokeStyle = 'rgba(224, 242, 254, 0.48)';
  ctx.lineWidth = 1.25;
  for (let s = 0; s < 30; s++) {
    const sx = ((s * 43 + t * 115) % (w + 40)) - 20;
    const sy = ((s * 29 + t * 62) % (h + 30)) - 15;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx - 10, sy + 5);
    ctx.stroke();
  }

  // Temperature readout
  ctx.fillStyle = 'rgba(254, 215, 170, 0.92)';
  ctx.font = '800 12px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'right';
  ctx.fillText('-100°C · 3D', w - 16, h * 0.4);
}

function drawPinballPoster(canvas, t) {
  const { ctx, w, h } = prepCanvas(canvas);
  const bg = ctx.createRadialGradient(w * 0.72, h * 0.25, 10, w * 0.5, h * 0.5, w * 0.9);
  bg.addColorStop(0, '#0f3b32');
  bg.addColorStop(0.55, '#071722');
  bg.addColorStop(1, '#050814');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(16, 185, 129, 0.14)';
  ctx.lineWidth = 1;
  for (let i = -2; i < 9; i++) {
    ctx.beginPath();
    ctx.moveTo(i * (w / 7), 0);
    ctx.lineTo(i * (w / 7) + 36, h);
    ctx.stroke();
  }

  const pegs = [
    { x: 0.22, y: 0.36, label: '×2', color: '#10b981' },
    { x: 0.48, y: 0.28, label: '×4', color: '#fbbf24' },
    { x: 0.74, y: 0.38, label: '+$', color: '#06b6d4' },
    { x: 0.34, y: 0.62, label: '×8', color: '#34d399' },
    { x: 0.63, y: 0.58, label: 'FEVER', color: '#f59e0b' },
  ];

  pegs.forEach((p, idx) => {
    const px = p.x * w;
    const py = p.y * h;
    const pulse = 1 + 0.1 * Math.sin(t * 3.1 + idx * 1.3);
    const r = (idx === 4 ? 22 : 17) * pulse;

    const glow = ctx.createRadialGradient(px, py, 2, px, py, r * 2.1);
    glow.addColorStop(0, `${p.color}66`);
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(px, py, r * 2.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(6, 14, 24, 0.82)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = p.color;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${idx === 4 ? 9 : 11}px -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.label, px, py + 0.5);
  });

  for (let b = 0; b < 4; b++) {
    const phase = t * (1.8 + b * 0.28) + b * 1.9;
    const bx = w * (0.16 + 0.68 * (0.5 + 0.48 * Math.sin(phase * 0.85)));
    const by = h * (0.18 + 0.56 * Math.abs(Math.sin(phase * 1.25)));

    for (let tr = 1; tr <= 6; tr++) {
      const pt = phase - tr * 0.08;
      const tx = w * (0.16 + 0.68 * (0.5 + 0.48 * Math.sin(pt * 0.85)));
      const ty = h * (0.18 + 0.56 * Math.abs(Math.sin(pt * 1.25)));
      ctx.beginPath();
      ctx.arc(tx, ty, 5.5 - tr * 0.7, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(251, 191, 36, ${0.32 - tr * 0.045})`;
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(bx, by, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#fef3c7';
    ctx.shadowColor = '#fbbf24';
    ctx.shadowBlur = 12;
    ctx.fill();
    ctx.shadowBlur = 0;
  }
}

function drawBoltPopPoster(canvas, t) {
  const { ctx, w, h } = prepCanvas(canvas);
  const bg = ctx.createRadialGradient(w * 0.28, h * 0.3, 12, w * 0.5, h * 0.5, w * 0.9);
  bg.addColorStop(0, '#3a1222');
  bg.addColorStop(0.55, '#191220');
  bg.addColorStop(1, '#0d0a12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const plates = [
    { x: w * 0.18, y: h * 0.24, pw: w * 0.46, ph: h * 0.38, rot: -0.09 + Math.sin(t * 1.1) * 0.02, fill: 'rgba(56, 189, 248, 0.22)', stroke: '#38bdf8' },
    { x: w * 0.38, y: h * 0.3, pw: w * 0.46, ph: h * 0.38, rot: 0.08 + Math.cos(t * 1.3) * 0.02, fill: 'rgba(255, 77, 109, 0.24)', stroke: '#ff4d6d' },
    { x: w * 0.28, y: h * 0.44, pw: w * 0.42, ph: h * 0.32, rot: -0.02, fill: 'rgba(245, 158, 11, 0.2)', stroke: '#fbbf24' },
  ];

  for (const pl of plates) {
    ctx.save();
    ctx.translate(pl.x + pl.pw / 2, pl.y + pl.ph / 2);
    ctx.rotate(pl.rot);
    ctx.beginPath();
    ctx.roundRect(-pl.pw / 2, -pl.ph / 2, pl.pw, pl.ph, 12);
    ctx.fillStyle = pl.fill;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = pl.stroke;
    ctx.stroke();
    ctx.restore();
  }

  const bolts = [
    { x: 0.27, y: 0.35, color: '#38bdf8' },
    { x: 0.51, y: 0.31, color: '#ff4d6d' },
    { x: 0.72, y: 0.42, color: '#fbbf24' },
    { x: 0.41, y: 0.56, color: '#a855f7' },
    { x: 0.62, y: 0.58, color: '#10b981' },
  ];

  bolts.forEach((b, i) => {
    const bx = b.x * w;
    const by = b.y * h + (i === 1 ? Math.sin(t * 3.5) * 4 : 0);
    const r = 13;

    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(t * (i % 2 === 0 ? 0.9 : -1.2) + i);

    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = b.color;
    ctx.shadowColor = b.color;
    ctx.shadowBlur = 14;
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = 'rgba(10, 12, 20, 0.72)';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-5.5, 0);
    ctx.lineTo(5.5, 0);
    ctx.moveTo(0, -5.5);
    ctx.lineTo(0, 5.5);
    ctx.stroke();
    ctx.restore();
  });

  const sparkX = w * 0.76 + Math.sin(t * 5) * 2;
  const sparkY = h * 0.25;
  ctx.beginPath();
  ctx.arc(sparkX, sparkY, 3 + Math.abs(Math.sin(t * 9)) * 3.5, 0, Math.PI * 2);
  ctx.fillStyle = '#fef08a';
  ctx.shadowColor = '#f59e0b';
  ctx.shadowBlur = 16;
  ctx.fill();
  ctx.shadowBlur = 0;
}

function drawFrostfallPoster(canvas, t) {
  const { ctx, w, h } = prepCanvas(canvas);
  const bg = ctx.createRadialGradient(w * 0.52, h * 0.54, 8, w * 0.52, h * 0.5, w * 0.75);
  bg.addColorStop(0, '#3a1a0c');
  bg.addColorStop(0.28, '#10243d');
  bg.addColorStop(0.7, '#071326');
  bg.addColorStop(1, '#040914');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const cx = w * 0.52;
  const cy = h * 0.5;

  for (let i = 0; i < 4; i++) {
    const prog = (t * 0.35 + i * 0.25) % 1;
    const rad = 16 + prog * Math.min(w, h) * 0.46;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(56, 189, 248, ${(1 - prog) * 0.55})`;
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(cx, cy, Math.min(w, h) * 0.37, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(249, 115, 22, 0.35)';
  ctx.setLineDash([6, 6]);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.setLineDash([]);

  const corePulse = 1 + 0.08 * Math.sin(t * 4.5);
  const coreGlow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 38 * corePulse);
  coreGlow.addColorStop(0, '#fef3c7');
  coreGlow.addColorStop(0.35, '#fb923c');
  coreGlow.addColorStop(0.7, 'rgba(234, 88, 12, 0.3)');
  coreGlow.addColorStop(1, 'transparent');
  ctx.fillStyle = coreGlow;
  ctx.beginPath();
  ctx.arc(cx, cy, 38 * corePulse, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(224, 242, 254, 0.42)';
  ctx.lineWidth = 1.3;
  for (let s = 0; s < 26; s++) {
    const sx = ((s * 47 + t * 95) % (w + 40)) - 20;
    const sy = ((s * 31 + t * 55) % (h + 30)) - 15;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx - 9, sy + 5);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(186, 230, 253, 0.85)';
  ctx.font = '800 12px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'right';
  ctx.fillText('-68°C · 2D', w - 16, h * 0.42);
}

function drawSliceGreedPoster(canvas, t) {
  const { ctx, w, h } = prepCanvas(canvas);
  const bg = ctx.createRadialGradient(w * 0.65, h * 0.3, 10, w * 0.5, h * 0.5, w * 0.9);
  bg.addColorStop(0, '#3b1033');
  bg.addColorStop(0.55, '#170c26');
  bg.addColorStop(1, '#090612');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const cx = w * 0.52;
  const cy = h * 0.46;
  const split = Math.max(0, Math.sin(t * 2.2)) * 11;

  ctx.save();
  ctx.translate(cx - split, cy - split * 0.4);
  ctx.beginPath();
  ctx.moveTo(-48, -32);
  ctx.lineTo(14, -36);
  ctx.lineTo(-10, 34);
  ctx.lineTo(-54, 16);
  ctx.closePath();
  ctx.fillStyle = 'rgba(236, 72, 153, 0.35)';
  ctx.strokeStyle = '#f472b6';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.translate(cx + split, cy + split * 0.4);
  ctx.beginPath();
  ctx.moveTo(20, -34);
  ctx.lineTo(56, -8);
  ctx.lineTo(42, 36);
  ctx.lineTo(-4, 34);
  ctx.closePath();
  ctx.fillStyle = 'rgba(190, 242, 100, 0.25)';
  ctx.strokeStyle = '#bef264';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx + 34, cy - 64);
  ctx.lineTo(cx - 26, cy + 62);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.6;
  ctx.shadowColor = '#ec4899';
  ctx.shadowBlur = 18;
  ctx.stroke();
  ctx.restore();

  const pct = (50.0 + Math.sin(t * 1.4) * 0.8).toFixed(1);
  ctx.fillStyle = '#d9f99d';
  ctx.font = '800 13px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`${pct}%`, 16, h * 0.42);
}

function drawMagnetRushPoster(canvas, t) {
  const { ctx, w, h } = prepCanvas(canvas);
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.36, 8, w * 0.5, h * 0.5, w * 0.9);
  bg.addColorStop(0, '#1e1b4b');
  bg.addColorStop(0.55, '#0c122e');
  bg.addColorStop(1, '#050817');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const vx = w * 0.5;
  const vy = h * 0.36;

  ctx.strokeStyle = 'rgba(99, 102, 241, 0.28)';
  ctx.lineWidth = 1;
  for (let i = -5; i <= 5; i++) {
    ctx.beginPath();
    ctx.moveTo(vx + i * 10, vy);
    ctx.lineTo(vx + i * (w * 0.18), h + 10);
    ctx.stroke();
  }

  for (let r = 0; r < 6; r++) {
    const z = ((r / 6) + (t * 0.38)) % 1;
    const scale = 0.14 + z * z * 1.05;
    const rw = w * 0.62 * scale;
    const rh = h * 0.52 * scale;
    const ry = vy + z * z * (h * 0.45);
    const isNorth = r % 2 === 0;

    ctx.strokeStyle = isNorth
      ? `rgba(34, 211, 238, ${0.15 + z * 0.65})`
      : `rgba(244, 63, 94, ${0.15 + z * 0.65})`;
    ctx.lineWidth = 1.2 + z * 1.8;
    ctx.beginPath();
    ctx.roundRect(vx - rw / 2, ry - rh / 2, rw, rh, 8 * scale + 2);
    ctx.stroke();
  }

  const laneX = vx + Math.sin(t * 2.6) * (w * 0.16);
  const laneY = h * 0.64;
  const polar = Math.sin(t * 2.6) >= 0;
  const orbColor = polar ? '#22d3ee' : '#f43f5e';
  ctx.beginPath();
  ctx.arc(laneX, laneY, 10, 0, Math.PI * 2);
  ctx.fillStyle = orbColor;
  ctx.shadowColor = orbColor;
  ctx.shadowBlur = 18;
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 10px -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(polar ? 'N' : 'S', laneX, laneY + 0.5);
}

const RENDERERS = {
  hero: drawHeroBackdrop,
  frostfall3d: drawFrostfall3DPoster,
  pinball: drawPinballPoster,
  boltpop: drawBoltPopPoster,
  frostfall: drawFrostfallPoster,
  slicegreed: drawSliceGreedPoster,
  magnetrush: drawMagnetRushPoster,
};

export class PosterAnimator {
  constructor() {
    this.targets = new Map();
    this.rafId = null;
    this.paused = false;
    this.startTime = performance.now();
    this.loop = this.loop.bind(this);
  }

  register(id, canvas, theme) {
    if (!canvas || !RENDERERS[theme]) return;
    this.targets.set(id, { canvas, theme });
    RENDERERS[theme](canvas, (performance.now() - this.startTime) / 1000);
    this.ensureRunning();
  }

  clearCards() {
    for (const key of Array.from(this.targets.keys())) {
      if (key !== 'hero') this.targets.delete(key);
    }
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (!this.paused) {
      this.ensureRunning();
    } else if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  ensureRunning() {
    if (!this.paused && this.rafId === null) {
      this.rafId = requestAnimationFrame(this.loop);
    }
  }

  loop(now) {
    if (this.paused) {
      this.rafId = null;
      return;
    }
    const t = (now - this.startTime) / 1000;
    for (const { canvas, theme } of this.targets.values()) {
      if (canvas.isConnected) {
        RENDERERS[theme](canvas, t);
      }
    }
    this.rafId = requestAnimationFrame(this.loop);
  }
}
