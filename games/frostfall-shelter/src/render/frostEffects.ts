import { LOGICAL_H, LOGICAL_W } from '../engine/config.ts';

export interface SnowParticle {
  x: number;
  y: number;
  r: number;
  speed: number;
  layer: 0 | 1 | 2;
  phase: number;
}

export function createSnowPool(count = 110): SnowParticle[] {
  const pool: SnowParticle[] = [];
  for (let i = 0; i < count; i++) {
    const layer = (i % 3) as 0 | 1 | 2;
    pool.push({
      x: Math.random() * LOGICAL_W,
      y: Math.random() * LOGICAL_H,
      r: layer === 2 ? 2.4 + Math.random() * 1.6 : layer === 1 ? 1.5 + Math.random() * 1.0 : 0.9 + Math.random() * 0.7,
      speed: layer === 2 ? 175 + Math.random() * 85 : layer === 1 ? 115 + Math.random() * 50 : 65 + Math.random() * 35,
      layer,
      phase: Math.random() * Math.PI * 2,
    });
  }
  return pool;
}

export function updateAndDrawSnow(
  ctx: CanvasRenderingContext2D,
  pool: SnowParticle[],
  dt: number,
  intensity: number,
  windAngle = 0.42,
  clipOutsideRect?: { x: number; y: number; w: number; h: number }
): void {
  const activeCount = Math.floor(pool.length * Math.min(1, 0.35 + intensity * 0.65));
  const speedMult = 0.75 + intensity * 1.35;
  const vxBase = -Math.sin(windAngle) * 190 * (0.6 + intensity * 0.9);

  ctx.save();
  if (clipOutsideRect) {
    ctx.beginPath();
    ctx.rect(0, 0, LOGICAL_W, LOGICAL_H);
    ctx.rect(clipOutsideRect.x, clipOutsideRect.y, clipOutsideRect.w, clipOutsideRect.h);
    ctx.clip('evenodd');
  }

  for (let i = 0; i < activeCount; i++) {
    const s = pool[i];
    s.phase += dt * 2.5;
    s.x += (vxBase * (0.55 + s.layer * 0.32) + Math.sin(s.phase) * 18) * dt;
    s.y += s.speed * speedMult * dt;

    if (s.y > LOGICAL_H + 8) {
      s.y = -8;
      s.x = Math.random() * (LOGICAL_W + 140);
    }
    if (s.x < -12) s.x = LOGICAL_W + 10;
    if (s.x > LOGICAL_W + 150) s.x = -8;

    const alpha = s.layer === 2 ? 0.85 : s.layer === 1 ? 0.6 : 0.35;
    ctx.fillStyle = `rgba(230, 245, 255, ${alpha})`;
    if (intensity > 0.6 && s.layer >= 1) {
      ctx.strokeStyle = `rgba(220, 242, 255, ${alpha * 0.85})`;
      ctx.lineWidth = s.r * 0.85;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x + vxBase * 0.035, s.y + s.speed * 0.032);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Draws crystalline ice frost encroaching from screen edges as temperature drops */
export function drawFrostVignette(ctx: CanvasRenderingContext2D, frost: number, time: number): void {
  if (frost <= 0.02) return;
  const f = Math.min(1, frost);
  ctx.save();

  // Radial icy border glow
  const grad = ctx.createRadialGradient(
    LOGICAL_W * 0.5,
    LOGICAL_H * 0.5,
    LOGICAL_W * (0.56 - f * 0.28),
    LOGICAL_W * 0.5,
    LOGICAL_H * 0.5,
    LOGICAL_H * 0.68
  );
  grad.addColorStop(0, 'rgba(160, 224, 255, 0)');
  grad.addColorStop(0.65, `rgba(140, 215, 255, ${f * 0.16})`);
  grad.addColorStop(1, `rgba(205, 242, 255, ${f * 0.62})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

  // Crystalline frost spikes along corners & edges
  const pulse = 0.92 + Math.sin(time * 3.2) * 0.08;
  ctx.strokeStyle = `rgba(225, 248, 255, ${f * 0.72 * pulse})`;
  ctx.lineCap = 'round';

  const corners: Array<[number, number, number]> = [
    [0, 0, Math.PI * 0.25],
    [LOGICAL_W, 0, Math.PI * 0.75],
    [0, LOGICAL_H, -Math.PI * 0.25],
    [LOGICAL_W, LOGICAL_H, -Math.PI * 0.75],
  ];

  for (const [cx, cy, baseAng] of corners) {
    const branches = 5;
    for (let i = 0; i < branches; i++) {
      const spread = ((i / (branches - 1)) - 0.5) * 1.15;
      const ang = baseAng + spread;
      const len = (32 + (i % 2) * 28) * f * 1.6;
      const ex = cx + Math.cos(ang) * len;
      const ey = cy + Math.sin(ang) * len;

      ctx.lineWidth = 2.0 * f;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      // Side fern crystal twigs
      const midX = cx + Math.cos(ang) * len * 0.58;
      const midY = cy + Math.sin(ang) * len * 0.58;
      const twigLen = len * 0.36;
      ctx.lineWidth = 1.2 * f;
      ctx.beginPath();
      ctx.moveTo(midX, midY);
      ctx.lineTo(midX + Math.cos(ang + 0.55) * twigLen, midY + Math.sin(ang + 0.55) * twigLen);
      ctx.moveTo(midX, midY);
      ctx.lineTo(midX + Math.cos(ang - 0.55) * twigLen, midY + Math.sin(ang - 0.55) * twigLen);
      ctx.stroke();
    }
  }

  ctx.restore();
}

export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}
