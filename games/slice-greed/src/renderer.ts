import {
  ARENA_H,
  ARENA_RECT,
  ARENA_W,
  ActiveCut,
  Ball,
  CoinParticle,
  FloatingText,
  GRAZE_THRESHOLD_PX,
  GoldVault,
  LOGICAL_H,
  LOGICAL_W,
  Pickup,
  Shard,
  Shockwave,
  SlashTrail,
  SparkParticle,
  Vec2,
} from './types';
import { closestPointOnSegment, dist, polygonCentroid } from './geometry';

export interface RenderState {
  time: number;
  polygon: Vec2[];
  balls: Ball[];
  pickups: Pickup[];
  goldVault: GoldVault | null;
  activeCut: ActiveCut | null;
  shards: Shard[];
  coins: CoinParticle[];
  sparks: SparkParticle[];
  slashTrails: SlashTrail[];
  shockwaves: Shockwave[];
  floatingTexts: FloatingText[];
  slowMoTimer: number;
  cryoTimer: number;
  dangerFlash: number;
  goldenFlash: number;
  shakeX: number;
  shakeY: number;
  cutCount: number;
  level: number;
  cutPct: number;
  targetPct: number;
  showGuide: boolean;
}

export class GameRenderer {
  private hexPattern: CanvasPattern | null = null;

  private ensureHexPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
    if (this.hexPattern) return this.hexPattern;
    const tile = document.createElement('canvas');
    tile.width = 36;
    tile.height = 31.18;
    const tctx = tile.getContext('2d');
    if (!tctx) return null;

    tctx.strokeStyle = 'rgba(110, 224, 255, 0.085)';
    tctx.lineWidth = 1;
    const r = 10;
    const drawHex = (cx: number, cy: number) => {
      tctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) tctx.moveTo(x, y);
        else tctx.lineTo(x, y);
      }
      tctx.closePath();
      tctx.stroke();
    };
    drawHex(0, 0);
    drawHex(36, 0);
    drawHex(18, 15.59);
    drawHex(0, 31.18);
    drawHex(36, 31.18);

    this.hexPattern = ctx.createPattern(tile, 'repeat');
    return this.hexPattern;
  }

  public render(ctx: CanvasRenderingContext2D, state: RenderState): void {
    ctx.save();
    ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);

    // 1. Deep industrial obsidian backdrop
    this.drawBackdrop(ctx, state);

    // Camera shake offset for arena & combat elements
    ctx.save();
    ctx.translate(state.shakeX, state.shakeY);

    // 2. Recessed outer arena frame (shows carved-away territory clearly)
    this.drawArenaVoidFrame(ctx, state);

    // 3. Active crystal territory polygon
    this.drawTerritoryPolygon(ctx, state);

    // 4. First-cut onboarding guide (L1 before first cut)
    if (state.showGuide && !state.activeCut) {
      this.drawSwipeGuide(ctx, state.time);
    }

    // 5. Timed Gold Vault & Power-up Pickups
    if (state.goldVault) {
      this.drawGoldVault(ctx, state.goldVault, state.time);
    }
    for (const p of state.pickups) {
      this.drawPickup(ctx, p, state.time);
    }

    // 6. Crystal Shards (shattered cut-off pieces)
    this.drawShards(ctx, state.shards);

    // 7. Shockwaves & Golden Afterimage Slash Trails
    this.drawShockwaves(ctx, state.shockwaves);
    this.drawSlashTrails(ctx, state.slashTrails);

    // 8. Active Balls
    for (const b of state.balls) {
      this.drawBall(ctx, b, state.time, state.cryoTimer > 0, state.slowMoTimer > 0);
    }

    // 9. Active Laser Beam + Live 15px Graze Telemetry
    if (state.activeCut) {
      this.drawActiveCut(ctx, state.activeCut, state.balls, state.time);
    }

    // 10. Sparks & Flying Gold Coins
    this.drawSparks(ctx, state.sparks);
    this.drawCoins(ctx, state.coins);

    // 11. Floating Crit / Score Callouts
    this.drawFloatingTexts(ctx, state.floatingTexts);

    ctx.restore();

    // 12. Full-screen Bullet-Time Golden Glow / Cryo Rim / Danger Flash
    this.drawScreenOverlays(ctx, state);

    ctx.restore();
  }

  private drawBackdrop(ctx: CanvasRenderingContext2D, state: RenderState): void {
    const bg = ctx.createLinearGradient(0, 0, 0, LOGICAL_H);
    bg.addColorStop(0, '#070d1b');
    bg.addColorStop(0.5, '#0a1224');
    bg.addColorStop(1, '#050912');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    // Ambient volumetric glow behind arena
    const rad = ctx.createRadialGradient(
      LOGICAL_W * 0.5,
      LOGICAL_H * 0.46,
      40,
      LOGICAL_W * 0.5,
      LOGICAL_H * 0.46,
      360
    );
    if (state.slowMoTimer > 0) {
      rad.addColorStop(0, 'rgba(255, 206, 78, 0.22)');
      rad.addColorStop(1, 'rgba(255, 160, 30, 0)');
    } else if (state.cryoTimer > 0) {
      rad.addColorStop(0, 'rgba(92, 225, 255, 0.2)');
      rad.addColorStop(1, 'rgba(40, 140, 255, 0)');
    } else {
      rad.addColorStop(0, 'rgba(38, 134, 255, 0.14)');
      rad.addColorStop(1, 'rgba(12, 34, 78, 0)');
    }
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
  }

  private drawArenaVoidFrame(ctx: CanvasRenderingContext2D, state: RenderState): void {
    const { left, top, right, bottom } = ARENA_RECT;

    // Recessed industrial dark plate (represents already sliced-off void)
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(left - 2, top - 2, ARENA_W + 4, ARENA_H + 4, 8);
    ctx.fillStyle = '#050811';
    ctx.fill();

    // Subtle etched technical grid in the void
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, ARENA_W, ARENA_H);
    ctx.clip();

    ctx.strokeStyle = 'rgba(72, 118, 178, 0.11)';
    ctx.lineWidth = 1;
    const step = 28;
    for (let x = left + step; x < right; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.stroke();
    }
    for (let y = top + step; y < bottom; y += step) {
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
    }

    // Subtle diagonal hazard etching on the carved void floor
    ctx.strokeStyle = 'rgba(56, 232, 255, 0.045)';
    ctx.lineWidth = 1;
    for (let d = -ARENA_H; d < ARENA_W + ARENA_H; d += 36) {
      ctx.beginPath();
      ctx.moveTo(left + d, top);
      ctx.lineTo(left + d - ARENA_H * 0.45, bottom);
      ctx.stroke();
    }

    // Center watermark showing carved percentage in the void floor
    ctx.fillStyle = 'rgba(104, 152, 208, 0.13)';
    ctx.font = '800 44px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.round(state.cutPct * 100)}%`, (left + right) * 0.5, (top + bottom) * 0.5);

    ctx.restore();

    // Outer metallic chassis bezel + corner brackets
    ctx.strokeStyle = 'rgba(84, 152, 224, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(left - 1, top - 1, ARENA_W + 2, ARENA_H + 2);

    const bLen = 14;
    ctx.strokeStyle = state.slowMoTimer > 0 ? 'rgba(255, 214, 98, 0.85)' : 'rgba(56, 232, 255, 0.65)';
    ctx.lineWidth = 2.5;
    const corners: [number, number, number, number][] = [
      [left - 2, top - 2, 1, 1],
      [right + 2, top - 2, -1, 1],
      [right + 2, bottom + 2, -1, -1],
      [left - 2, bottom + 2, 1, -1],
    ];
    for (const [cx, cy, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * bLen, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * bLen);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawTerritoryPolygon(ctx: CanvasRenderingContext2D, state: RenderState): void {
    const poly = state.polygon;
    if (poly.length < 3) return;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(poly[0].x, poly[0].y);
    for (let i = 1; i < poly.length; i++) {
      ctx.lineTo(poly[i].x, poly[i].y);
    }
    ctx.closePath();

    // Frosted cyber-crystal glass fill
    const grad = ctx.createLinearGradient(ARENA_RECT.left, ARENA_RECT.top, ARENA_RECT.right, ARENA_RECT.bottom);
    if (state.slowMoTimer > 0) {
      grad.addColorStop(0, 'rgba(46, 40, 24, 0.92)');
      grad.addColorStop(0.5, 'rgba(28, 36, 58, 0.94)');
      grad.addColorStop(1, 'rgba(54, 42, 18, 0.92)');
    } else if (state.cryoTimer > 0) {
      grad.addColorStop(0, 'rgba(18, 52, 88, 0.92)');
      grad.addColorStop(0.5, 'rgba(14, 38, 72, 0.94)');
      grad.addColorStop(1, 'rgba(20, 62, 102, 0.92)');
    } else {
      grad.addColorStop(0, 'rgba(18, 37, 68, 0.92)');
      grad.addColorStop(0.52, 'rgba(12, 26, 52, 0.95)');
      grad.addColorStop(1, 'rgba(16, 42, 74, 0.92)');
    }
    ctx.fillStyle = grad;
    ctx.fill();

    // Clipped internal micro-hex pattern + frosted diagonal specular sheen
    ctx.save();
    ctx.clip();

    const pat = this.ensureHexPattern(ctx);
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(ARENA_RECT.left, ARENA_RECT.top, ARENA_W, ARENA_H);
    }

    // Subtle moving glass specular band
    const sweep = ((state.time * 42) % (ARENA_W + 280)) - 140;
    const sheen = ctx.createLinearGradient(
      ARENA_RECT.left + sweep - 70,
      ARENA_RECT.top,
      ARENA_RECT.left + sweep + 70,
      ARENA_RECT.bottom
    );
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(0.5, state.slowMoTimer > 0 ? 'rgba(255, 230, 130, 0.09)' : 'rgba(160, 235, 255, 0.065)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(ARENA_RECT.left, ARENA_RECT.top, ARENA_W, ARENA_H);

    // Inner ambient rim bevel
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.restore();

    // Dual-layer neon border
    const borderGlow =
      state.slowMoTimer > 0
        ? '#ffd15c'
        : state.dangerFlash > 0.05
          ? '#ff4f79'
          : state.cryoTimer > 0
            ? '#7ef2ff'
            : '#38e8ff';

    ctx.shadowColor = borderGlow;
    ctx.shadowBlur = state.slowMoTimer > 0 ? 18 : 12;
    ctx.strokeStyle = borderGlow;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(235, 252, 255, 0.92)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Luminous vertex rivets
    for (const v of poly) {
      ctx.beginPath();
      ctx.arc(v.x, v.y, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#e8fbff';
      ctx.fill();
    }

    ctx.restore();
  }

  private drawSwipeGuide(ctx: CanvasRenderingContext2D, time: number): void {
    const cycle = (time * 0.7) % 1;
    const y = ARENA_RECT.top + ARENA_H * 0.28;
    const x0 = ARENA_RECT.left - 8;
    const x1 = ARENA_RECT.right + 8;
    const curX = x0 + (x1 - x0) * Math.min(1, cycle * 1.25);
    const alpha = cycle < 0.8 ? 0.85 : Math.max(0, (1 - cycle) * 4.25);

    ctx.save();
    ctx.globalAlpha = alpha * 0.85;
    ctx.setLineDash([7, 7]);
    ctx.strokeStyle = 'rgba(56, 232, 255, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Moving finger/laser indicator dot
    ctx.shadowColor = '#38e8ff';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#d6fbff';
    ctx.beginPath();
    ctx.arc(curX, y, 6.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.font = '700 12px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = 'rgba(218, 245, 255, 0.92)';
    ctx.textAlign = 'center';
    ctx.fillText('跨边一划 · 切掉无球领地', (x0 + x1) * 0.5, y - 16);
    ctx.restore();
  }

  private drawGoldVault(ctx: CanvasRenderingContext2D, vault: GoldVault, time: number): void {
    const ratio = Math.max(0, vault.life / vault.maxLife);
    const pulse = 1 + Math.sin(time * 7 + vault.phase) * 0.08;

    ctx.save();
    ctx.translate(vault.x, vault.y);

    // Outer pulsing golden aura
    const aura = ctx.createRadialGradient(0, 0, 4, 0, 0, vault.radius * 1.75);
    aura.addColorStop(0, 'rgba(255, 214, 86, 0.48)');
    aura.addColorStop(1, 'rgba(255, 180, 40, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, vault.radius * 1.75, 0, Math.PI * 2);
    ctx.fill();

    // Rotating hexagonal bullion frame
    ctx.save();
    ctx.rotate(time * 0.9);
    ctx.scale(pulse, pulse);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      const rx = Math.cos(a) * vault.radius;
      const ry = Math.sin(a) * vault.radius;
      if (i === 0) ctx.moveTo(rx, ry);
      else ctx.lineTo(rx, ry);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 200, 62, 0.24)';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#ffd86b';
    ctx.shadowColor = '#ffb700';
    ctx.shadowBlur = 12;
    ctx.stroke();
    ctx.restore();

    // Countdown arc
    ctx.beginPath();
    ctx.arc(0, 0, vault.radius + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
    ctx.strokeStyle = ratio < 0.3 ? '#ff6a6a' : '#fff0a8';
    ctx.lineWidth = 2.8;
    ctx.stroke();

    // Bullion bar icon + value
    ctx.fillStyle = '#fff3b8';
    ctx.font = '900 11px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('GOLD', 0, -4);
    ctx.font = '800 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = '#ffd15c';
    ctx.fillText(`+${vault.reward}`, 0, 8);

    ctx.restore();
  }

  private drawPickup(ctx: CanvasRenderingContext2D, p: Pickup, time: number): void {
    const isSlow = p.kind === 'slow';
    const primary = isSlow ? '#67e8ff' : '#4effb2';
    const glow = isSlow ? 'rgba(103, 232, 255, 0.5)' : 'rgba(78, 255, 178, 0.5)';
    const bob = Math.sin(time * 5 + p.phase) * 3;
    const ratio = Math.max(0, p.life / p.maxLife);

    ctx.save();
    ctx.translate(p.x, p.y + bob);

    // Glow
    const rad = ctx.createRadialGradient(0, 0, 2, 0, 0, p.radius * 1.8);
    rad.addColorStop(0, glow);
    rad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rad;
    ctx.beginPath();
    ctx.arc(0, 0, p.radius * 1.8, 0, Math.PI * 2);
    ctx.fill();

    // Diamond shell
    ctx.save();
    ctx.rotate(Math.PI / 4 + Math.sin(time * 2.5) * 0.15);
    ctx.fillStyle = isSlow ? 'rgba(20, 74, 118, 0.88)' : 'rgba(18, 86, 62, 0.88)';
    ctx.strokeStyle = primary;
    ctx.lineWidth = 2.2;
    ctx.shadowColor = primary;
    ctx.shadowBlur = 10;
    const s = p.radius * 1.15;
    ctx.beginPath();
    ctx.roundRect(-s * 0.5, -s * 0.5, s, s, 4);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Countdown ring
    ctx.beginPath();
    ctx.arc(0, 0, p.radius + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
    ctx.strokeStyle = primary;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Label
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 11px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isSlow ? '❄' : '🛡', 0, 0.5);

    ctx.font = '700 9.5px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = primary;
    ctx.fillText(isSlow ? '减速' : '+护盾', 0, p.radius + 14);

    ctx.restore();
  }

  private drawBall(
    ctx: CanvasRenderingContext2D,
    b: Ball,
    time: number,
    cryo: boolean,
    slowMo: boolean
  ): void {
    // Motion trail
    if (b.trail.length > 1) {
      for (let i = 0; i < b.trail.length; i++) {
        const pt = b.trail[i];
        const frac = (i + 1) / b.trail.length;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, b.radius * (0.28 + frac * 0.55), 0, Math.PI * 2);
        const trailColor =
          b.kind === 'sawblade'
            ? `rgba(255, 108, 64, ${frac * 0.24})`
            : b.kind === 'splitter'
              ? `rgba(196, 94, 255, ${frac * 0.24})`
              : b.kind === 'seeker'
                ? `rgba(255, 68, 114, ${frac * 0.26})`
                : `rgba(56, 232, 255, ${frac * 0.22})`;
        ctx.fillStyle = trailColor;
        ctx.fill();
      }
    }

    ctx.save();
    ctx.translate(b.x, b.y);

    // Subtle graze halo ring (shows exact +15px Golden Blade sweet spot when slow-mo or close)
    if (slowMo) {
      ctx.beginPath();
      ctx.arc(0, 0, b.radius + GRAZE_THRESHOLD_PX, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 214, 92, 0.28)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (b.kind === 'sawblade') {
      // Spinning industrial plasma sawblade
      ctx.save();
      ctx.rotate(b.angle);
      const teeth = 10;
      ctx.beginPath();
      for (let i = 0; i < teeth * 2; i++) {
        const a = (Math.PI / teeth) * i;
        const r = i % 2 === 0 ? b.radius + 3.2 : b.radius - 2.6;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, b.radius + 3);
      grad.addColorStop(0, '#fff2cf');
      grad.addColorStop(0.45, '#ff7847');
      grad.addColorStop(1, '#d62849');
      ctx.fillStyle = grad;
      ctx.shadowColor = '#ff5b36';
      ctx.shadowBlur = 14;
      ctx.fill();
      ctx.strokeStyle = '#ffd2b8';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Inner metallic hub
      ctx.beginPath();
      ctx.arc(0, 0, b.radius * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = '#1b0d16';
      ctx.fill();
      ctx.strokeStyle = '#ffbf87';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    } else if (b.kind === 'splitter') {
      // Violet twin-nuclei crystalline splitter orb
      const grad = ctx.createRadialGradient(-3, -3, 2, 0, 0, b.radius);
      grad.addColorStop(0, '#fae8ff');
      grad.addColorStop(0.45, '#c55cff');
      grad.addColorStop(1, '#581c9c');
      ctx.beginPath();
      ctx.arc(0, 0, b.radius, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.shadowColor = '#c55cff';
      ctx.shadowBlur = 14;
      ctx.fill();
      ctx.strokeStyle = '#f0b8ff';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Twin orbiting nuclei
      const orbitR = b.radius * 0.36;
      const a = time * 4.6 + b.pulsePhase;
      ctx.shadowBlur = 0;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(Math.cos(a) * orbitR * s, Math.sin(a) * orbitR * s, b.radius * 0.24, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
    } else if (b.kind === 'seeker') {
      // Magnetic Seeker crimson-gold orb with pulsing magnetic waves
      const pulseR = b.radius + 4 + ((time * 26 + b.pulsePhase * 10) % 14);
      const pulseAlpha = Math.max(0, 1 - (pulseR - b.radius) / 18) * (b.magnetActive ? 0.72 : 0.35);
      ctx.beginPath();
      ctx.arc(0, 0, pulseR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 86, 128, ${pulseAlpha})`;
      ctx.lineWidth = b.magnetActive ? 2.2 : 1.3;
      ctx.stroke();

      const grad = ctx.createRadialGradient(-3, -3, 2, 0, 0, b.radius);
      grad.addColorStop(0, '#fff5d6');
      grad.addColorStop(0.42, '#ff4d7d');
      grad.addColorStop(1, '#8c1038');
      ctx.beginPath();
      ctx.arc(0, 0, b.radius, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.shadowColor = '#ff3b6e';
      ctx.shadowBlur = 15;
      ctx.fill();

      // Magnetic reticle crosshair
      ctx.shadowBlur = 0;
      ctx.rotate(b.angle);
      ctx.strokeStyle = '#ffd878';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius * 0.62, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const a = (Math.PI / 2) * i;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * (b.radius * 0.45), Math.sin(a) * (b.radius * 0.45));
        ctx.lineTo(Math.cos(a) * (b.radius + 1.5), Math.sin(a) * (b.radius + 1.5));
        ctx.stroke();
      }
    } else {
      // Classic Luminous Cyan Energy Orb
      const grad = ctx.createRadialGradient(-3, -3, 2, 0, 0, b.radius);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.45, '#4eeeff');
      grad.addColorStop(1, '#0e62c8');
      ctx.beginPath();
      ctx.arc(0, 0, b.radius, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.shadowColor = '#38e8ff';
      ctx.shadowBlur = 14;
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.rotate(b.angle);
      ctx.strokeStyle = 'rgba(224, 252, 255, 0.82)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, b.radius * 0.85, b.radius * 0.36, 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Cryo-Slow frost ring overlay
    if (cryo) {
      ctx.beginPath();
      ctx.arc(0, 0, b.radius + 3.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(134, 240, 255, 0.85)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawActiveCut(
    ctx: CanvasRenderingContext2D,
    cut: ActiveCut,
    balls: Ball[],
    time: number
  ): void {
    ctx.save();

    // Pointer origin reticle
    ctx.beginPath();
    ctx.arc(cut.start.x, cut.start.y, 5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(56, 232, 255, 0.6)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (!cut.entered || !cut.entryPt || !cut.tipPt) {
      // Faint aiming line while still outside boundary
      ctx.setLineDash([5, 6]);
      ctx.strokeStyle = 'rgba(128, 224, 255, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cut.start.x, cut.start.y);
      ctx.lineTo(cut.current.x, cut.current.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      return;
    }

    const a = cut.entryPt;
    const b = cut.tipPt;
    const isGolden = cut.grazing || cut.minSurfaceDist <= GRAZE_THRESHOLD_PX;

    // 1. Dashed trajectory preview from tip to projected exit edge
    if (cut.previewExit && dist(b, cut.previewExit) > 6) {
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = isGolden ? 'rgba(255, 214, 92, 0.62)' : 'rgba(84, 236, 255, 0.44)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(cut.previewExit.x, cut.previewExit.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Target exit anchor dot
      ctx.beginPath();
      ctx.arc(cut.previewExit.x, cut.previewExit.y, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = isGolden ? '#ffd15c' : '#38e8ff';
      ctx.fill();
    }

    // 2. Main live laser beam (outer plasma bloom + white-hot core)
    ctx.lineCap = 'round';
    ctx.shadowColor = isGolden ? '#ffc83b' : '#2be4ff';
    ctx.shadowBlur = isGolden ? 24 : 16;
    ctx.strokeStyle = isGolden ? 'rgba(255, 206, 72, 0.92)' : 'rgba(56, 232, 255, 0.9)';
    ctx.lineWidth = isGolden ? 6.5 : 5;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = isGolden ? '#fffbe0' : '#f0feff';
    ctx.lineWidth = isGolden ? 2.6 : 2;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    // Entry anchor plasma ring & moving tip flare
    for (const pt of [a, b]) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt === b ? 6 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = isGolden ? '#fff4b8' : '#e6feff';
      ctx.shadowColor = isGolden ? '#ffbe2e' : '#38e8ff';
      ctx.shadowBlur = 12;
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    // 3. Live <=15px Golden Graze electric arc + proximity badge!
    if (isGolden) {
      let nearestBall: Ball | null = null;
      let bestSurf = Infinity;
      let bestProj: Vec2 = b;

      for (const ball of balls) {
        const cp = closestPointOnSegment({ x: ball.x, y: ball.y }, a, b);
        const surf = cp.dist - ball.radius;
        if (surf < bestSurf) {
          bestSurf = surf;
          nearestBall = ball;
          bestProj = cp.pt;
        }
      }

      if (nearestBall && bestSurf <= GRAZE_THRESHOLD_PX + 10) {
        // Golden lock ring around grazed ball
        ctx.beginPath();
        ctx.arc(nearestBall.x, nearestBall.y, nearestBall.radius + GRAZE_THRESHOLD_PX, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 214, 88, 0.72)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Crackling lightning arc between ball surface and laser beam
        ctx.beginPath();
        ctx.moveTo(nearestBall.x, nearestBall.y);
        const midX = (nearestBall.x + bestProj.x) * 0.5 + Math.sin(time * 60) * 6;
        const midY = (nearestBall.y + bestProj.y) * 0.5 + Math.cos(time * 55) * 6;
        ctx.lineTo(midX, midY);
        ctx.lineTo(bestProj.x, bestProj.y);
        ctx.strokeStyle = '#fff1a8';
        ctx.lineWidth = 2;
        ctx.shadowColor = '#ffc83b';
        ctx.shadowBlur = 10;
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      // Live "金刀锁定 ×3" chip near tip
      const tagX = Math.max(70, Math.min(LOGICAL_W - 70, b.x));
      const tagY = Math.max(ARENA_RECT.top + 20, b.y - 24);
      ctx.fillStyle = 'rgba(34, 24, 6, 0.9)';
      ctx.strokeStyle = '#ffd15c';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(tagX - 54, tagY - 12, 108, 22, 999);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#fff2b0';
      ctx.font = '800 11px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`⚡ 金刀锁定 ×3`, tagX, tagY - 0.5);
    }

    ctx.restore();
  }

  private drawShards(ctx: CanvasRenderingContext2D, shards: Shard[]): void {
    for (const s of shards) {
      const alpha = Math.max(0, Math.min(1, s.life / s.maxLife));
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.angle);
      ctx.globalAlpha = alpha;

      ctx.beginPath();
      ctx.moveTo(s.vertices[0].x, s.vertices[0].y);
      for (let i = 1; i < s.vertices.length; i++) {
        ctx.lineTo(s.vertices[i].x, s.vertices[i].y);
      }
      ctx.closePath();

      ctx.fillStyle = s.tint;
      ctx.fill();
      ctx.strokeStyle = s.golden ? '#fff2b5' : '#a8f6ff';
      ctx.lineWidth = s.golden ? 2 : 1.4;
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawShockwaves(ctx: CanvasRenderingContext2D, waves: Shockwave[]): void {
    for (const w of waves) {
      const t = 1 - w.life / w.maxLife;
      const alpha = Math.max(0, 1 - t);
      ctx.save();
      ctx.globalAlpha = alpha * 0.75;
      ctx.beginPath();
      ctx.arc(w.x, w.y, w.radius, 0, Math.PI * 2);
      ctx.strokeStyle = w.color;
      ctx.lineWidth = 3.5 * (1 - t * 0.6);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawSlashTrails(ctx: CanvasRenderingContext2D, trails: SlashTrail[]): void {
    for (const tr of trails) {
      const alpha = Math.max(0, tr.life / tr.maxLife);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.globalAlpha = alpha;

      if (tr.golden) {
        // Multi-layer golden katana afterimage blade
        ctx.shadowColor = '#ffc836';
        ctx.shadowBlur = 26;
        ctx.strokeStyle = 'rgba(255, 206, 72, 0.9)';
        ctx.lineWidth = tr.width * (0.6 + alpha * 0.7);
        ctx.beginPath();
        ctx.moveTo(tr.a.x, tr.a.y);
        ctx.lineTo(tr.b.x, tr.b.y);
        ctx.stroke();

        // Parallel golden echo ghosts
        const dx = tr.b.x - tr.a.x;
        const dy = tr.b.y - tr.a.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const offset = (1 - alpha) * 16;

        ctx.shadowBlur = 10;
        ctx.strokeStyle = `rgba(255, 232, 138, ${alpha * 0.65})`;
        ctx.lineWidth = 2.4;
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(tr.a.x + nx * offset * s, tr.a.y + ny * offset * s);
          ctx.lineTo(tr.b.x + nx * offset * s, tr.b.y + ny * offset * s);
          ctx.stroke();
        }

        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.5, tr.width * 0.32 * alpha);
        ctx.beginPath();
        ctx.moveTo(tr.a.x, tr.a.y);
        ctx.lineTo(tr.b.x, tr.b.y);
        ctx.stroke();
      } else {
        ctx.shadowColor = '#38e8ff';
        ctx.shadowBlur = 16;
        ctx.strokeStyle = '#5ef2ff';
        ctx.lineWidth = tr.width * alpha;
        ctx.beginPath();
        ctx.moveTo(tr.a.x, tr.a.y);
        ctx.lineTo(tr.b.x, tr.b.y);
        ctx.stroke();

        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1, tr.width * 0.35 * alpha);
        ctx.beginPath();
        ctx.moveTo(tr.a.x, tr.a.y);
        ctx.lineTo(tr.b.x, tr.b.y);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private drawSparks(ctx: CanvasRenderingContext2D, sparks: SparkParticle[]): void {
    for (const sp of sparks) {
      const alpha = Math.max(0, sp.life / sp.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = sp.color;
      ctx.shadowColor = sp.color;
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.size * (0.4 + alpha * 0.6), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawCoins(ctx: CanvasRenderingContext2D, coins: CoinParticle[]): void {
    for (const c of coins) {
      const alpha = Math.min(1, c.life * 2.6);
      const spin = Math.abs(Math.cos(c.phase));
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.globalAlpha = alpha;

      ctx.fillStyle = c.golden ? '#ffe169' : '#ffd15c';
      ctx.shadowColor = '#ffb700';
      ctx.shadowBlur = c.golden ? 10 : 6;
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(2, c.size * spin), c.size, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#fff7cc';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawFloatingTexts(ctx: CanvasRenderingContext2D, texts: FloatingText[]): void {
    for (const ft of texts) {
      const p = 1 - ft.life / ft.maxLife;
      const alpha = p < 0.72 ? 1 : Math.max(0, (1 - p) / 0.28);
      const pop = p < 0.14 ? 0.8 + (p / 0.14) * 0.34 : 1.04;
      ctx.save();
      ctx.translate(ft.x, ft.y);
      ctx.scale(ft.scale * pop, ft.scale * pop);
      ctx.globalAlpha = alpha;

      ctx.font = '900 18px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(5, 10, 22, 0.88)';
      ctx.strokeText(ft.text, 0, 0);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, 0, 0);

      if (ft.subtext) {
        ctx.font = '800 11.5px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.strokeText(ft.subtext, 0, 18);
        ctx.fillStyle = '#fff5cc';
        ctx.fillText(ft.subtext, 0, 18);
      }
      ctx.restore();
    }
  }

  private drawScreenOverlays(ctx: CanvasRenderingContext2D, state: RenderState): void {
    // Bullet-Time Molten Golden Vignette
    if (state.slowMoTimer > 0 || state.goldenFlash > 0.02) {
      const intensity = Math.max(state.slowMoTimer / 0.25, state.goldenFlash);
      const vig = ctx.createRadialGradient(
        LOGICAL_W * 0.5,
        LOGICAL_H * 0.5,
        LOGICAL_W * 0.24,
        LOGICAL_W * 0.5,
        LOGICAL_H * 0.5,
        LOGICAL_H * 0.62
      );
      vig.addColorStop(0, 'rgba(255, 210, 75, 0)');
      vig.addColorStop(1, `rgba(255, 186, 36, ${0.34 * intensity})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

      // Subtle bullet-time top banner pulse inside arena
      if (state.slowMoTimer > 0) {
        const c = polygonCentroid(state.polygon);
        ctx.save();
        ctx.globalAlpha = Math.min(1, intensity * 1.1);
        ctx.strokeStyle = 'rgba(255, 226, 120, 0.28)';
        ctx.lineWidth = 1.5;
        for (let i = 0; i < 12; i++) {
          const a = (Math.PI * 2 * i) / 12 + state.time * 0.6;
          ctx.beginPath();
          ctx.moveTo(c.x + Math.cos(a) * 160, c.y + Math.sin(a) * 160);
          ctx.lineTo(c.x + Math.cos(a) * 280, c.y + Math.sin(a) * 280);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // Danger red shield-break vignette
    if (state.dangerFlash > 0.01) {
      const vig = ctx.createRadialGradient(
        LOGICAL_W * 0.5,
        LOGICAL_H * 0.5,
        LOGICAL_W * 0.18,
        LOGICAL_W * 0.5,
        LOGICAL_H * 0.5,
        LOGICAL_H * 0.6
      );
      vig.addColorStop(0, 'rgba(255, 42, 86, 0)');
      vig.addColorStop(1, `rgba(255, 42, 86, ${0.52 * state.dangerFlash})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
    }
  }
}
