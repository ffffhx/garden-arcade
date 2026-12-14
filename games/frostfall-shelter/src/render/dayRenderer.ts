import type { GameState, LootPoi, WorldObstacle } from '../types.ts';
import { DAY_CONFIGS, LOGICAL_H, LOGICAL_W, RESOURCE_META } from '../engine/config.ts';
import {
  createSnowPool,
  drawFrostVignette,
  roundRectPath,
  updateAndDrawSnow,
} from './frostEffects.ts';

export class DayRenderer {
  private snow = createSnowPool(115);
  private time = 0;

  public render(ctx: CanvasRenderingContext2D, state: GameState, dt: number): void {
    this.time += dt;
    const dw = state.dayWorld;
    const p = dw.player;
    const cfg = DAY_CONFIGS[state.day];

    ctx.save();
    // Base snow ground
    ctx.fillStyle = state.day === 3 ? '#b5cde2' : state.day === 2 ? '#c4d9eb' : '#d5e6f4';
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    // Camera transform
    ctx.save();
    ctx.translate(-dw.cameraX, -dw.cameraY);

    this.drawNeighborhoodGround(ctx, dw.width, dw.height, state.day);
    this.drawFootprints(ctx, state);
    this.drawShelter(ctx, state);

    // Draw move tap target ripple
    if (dw.moveTarget) {
      const r = 10 + dw.moveTarget.pulse * 18;
      ctx.strokeStyle = `rgba(255, 198, 92, ${1 - dw.moveTarget.pulse})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(dw.moveTarget.x, dw.moveTarget.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Draw POIs
    for (const poi of dw.pois) {
      this.drawPoi(ctx, poi, p.gatherTargetId === poi.id ? p.gatherProgress : 0);
    }

    // Depth-sorted obstacles & player
    const drawables: Array<{ y: number; draw: () => void }> = [];
    for (const obs of dw.obstacles) {
      drawables.push({
        y: obs.y + obs.h,
        draw: () => this.drawObstacle(ctx, obs),
      });
    }
    drawables.push({
      y: p.y + 12,
      draw: () => this.drawPlayer(ctx, state),
    });
    drawables.sort((a, b) => a.y - b.y);
    for (const d of drawables) d.draw();

    // Flying loot arcs (world space)
    this.drawFlyingLoot(ctx, state);

    ctx.restore(); // end camera transform

    // Blizzard snow streaks over viewport
    const dayProgress = Math.min(1, state.phaseElapsed / Math.max(1, state.phaseDuration));
    const snowIntensity = Math.min(1, cfg.snowIntensity + dayProgress * 0.45);
    updateAndDrawSnow(ctx, this.snow, dt, snowIntensity, 0.48);

    // Subtle cold atmospheric tint on Day 2 & Day 3
    if (state.day >= 2) {
      ctx.fillStyle = state.day === 3 ? 'rgba(20, 48, 86, 0.24)' : 'rgba(22, 46, 80, 0.12)';
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
    }

    // Screen-edge frost vignette as body temp drops
    drawFrostVignette(ctx, dw.screenFrost, this.time);

    // Edge directional pointers (to Shelter when loaded/cold, and to Airdrop)
    this.drawEdgePointers(ctx, state);

    // Compact Mini-Radar (top-right below HUD)
    this.drawMiniRadar(ctx, state);

    // Virtual Joystick visual overlay
    if (dw.joystick.active) {
      this.drawJoystick(ctx, dw.joystick);
    }

    ctx.restore();
  }

  private drawNeighborhoodGround(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    day: 1 | 2 | 3
  ): void {
    // Soft snowdrift contour patches
    ctx.fillStyle = day === 3 ? 'rgba(225, 240, 252, 0.45)' : 'rgba(255, 255, 255, 0.5)';
    const drifts = [
      [140, 140, 120, 50],
      [780, 160, 130, 52],
      [170, 680, 110, 44],
      [810, 650, 125, 48],
      [480, 390, 140, 46],
      [250, 960, 130, 54],
      [750, 970, 130, 52],
    ];
    for (const [x, y, rx, ry] of drifts) {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, -0.15, 0, Math.PI * 2);
      ctx.fill();
    }

    // Snow-dusted main north-south avenue
    ctx.fillStyle = 'rgba(72, 92, 118, 0.46)';
    roundRectPath(ctx, 412, 80, 156, h - 140, 14);
    ctx.fill();

    // Cross avenues (mid & upper)
    roundRectPath(ctx, 90, 505, w - 180, 92, 14);
    ctx.fill();
    roundRectPath(ctx, 110, 245, w - 220, 74, 14);
    ctx.fill();

    // Dashed road lane markings partially covered by snow
    ctx.save();
    ctx.strokeStyle = 'rgba(235, 245, 255, 0.45)';
    ctx.lineWidth = 3;
    ctx.setLineDash([18, 22]);
    ctx.beginPath();
    ctx.moveTo(490, 110);
    ctx.lineTo(490, 860);
    ctx.moveTo(120, 551);
    ctx.lineTo(w - 120, 551);
    ctx.moveTo(140, 282);
    ctx.lineTo(w - 140, 282);
    ctx.stroke();
    ctx.restore();

    // World boundary snow fence border
    ctx.strokeStyle = 'rgba(78, 108, 142, 0.45)';
    ctx.lineWidth = 5;
    roundRectPath(ctx, 22, 38, w - 44, h - 72, 18);
    ctx.stroke();
  }

  private drawFootprints(ctx: CanvasRenderingContext2D, state: GameState): void {
    for (const fp of state.dayWorld.footprints) {
      const alpha = Math.max(0, (fp.life / fp.maxLife) * 0.42);
      ctx.save();
      ctx.translate(fp.x, fp.y);
      ctx.rotate(fp.angle);
      ctx.fillStyle = `rgba(60, 88, 120, ${alpha})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, 4.5, 2.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawShelter(ctx: CanvasRenderingContext2D, state: GameState): void {
    const dw = state.dayWorld;
    const sx = dw.shelterX;
    const sy = dw.shelterY;
    const dx = dw.doorX;
    const dy = dw.doorY;
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 4.2);

    // Warm golden snow-melt safe zone ring
    const grad = ctx.createRadialGradient(dx, dy, 10, dx, dy, dw.safeRadius + 24);
    grad.addColorStop(0, `rgba(255, 168, 66, ${0.46 + dw.depositFlashTimer * 0.35})`);
    grad.addColorStop(0.62, 'rgba(255, 145, 52, 0.22)');
    grad.addColorStop(1, 'rgba(255, 145, 52, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(dx, dy, dw.safeRadius + 24, 0, Math.PI * 2);
    ctx.fill();

    // Dashed warm safe drop-off circle
    ctx.save();
    ctx.strokeStyle = `rgba(255, 200, 105, ${0.55 + pulse * 0.35})`;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.arc(dx, dy, dw.safeRadius - 10, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Cabin drop shadow
    ctx.fillStyle = 'rgba(20, 38, 62, 0.34)';
    roundRectPath(ctx, sx - 64, sy - 38, 134, 72, 10);
    ctx.fill();

    // Cabin walls (2.5D front face)
    ctx.fillStyle = '#5a3a25';
    roundRectPath(ctx, sx - 62, sy - 24, 124, 52, 6);
    ctx.fill();
    ctx.strokeStyle = '#332013';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Warm glowing cabin windows
    ctx.fillStyle = '#ffd170';
    roundRectPath(ctx, sx - 48, sy - 6, 22, 16, 3);
    ctx.fill();
    roundRectPath(ctx, sx + 26, sy - 6, 22, 16, 3);
    ctx.fill();

    // Heavy iron door (opens with warm glow when depositing!)
    const doorOpen = dw.player.doorOpenTimer > 0;
    ctx.fillStyle = doorOpen ? '#ffba52' : '#4a5568';
    roundRectPath(ctx, sx - 16, sy - 10, 32, 36, 4);
    ctx.fill();
    ctx.strokeStyle = '#1f2937';
    ctx.lineWidth = 2;
    ctx.stroke();
    if (!doorOpen) {
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(sx + 9, sy + 10, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Snow-laden pitched roof
    ctx.fillStyle = '#e7f2fc';
    ctx.beginPath();
    ctx.moveTo(sx - 72, sy - 18);
    ctx.lineTo(sx, sy - 62);
    ctx.lineTo(sx + 72, sy - 18);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#9bb8d4';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Chimney + warm smoke puffs
    ctx.fillStyle = '#4a3d38';
    ctx.fillRect(sx + 28, sy - 62, 16, 26);
    for (let i = 0; i < 3; i++) {
      const t = (this.time * 0.7 + i * 0.33) % 1;
      ctx.fillStyle = `rgba(235, 240, 248, ${(1 - t) * 0.45})`;
      ctx.beginPath();
      ctx.arc(sx + 36 - t * 24, sy - 66 - t * 34, 6 + t * 10, 0, Math.PI * 2);
      ctx.fill();
    }

    // Clear visual tag on safe zone
    ctx.fillStyle = 'rgba(20, 28, 42, 0.78)';
    roundRectPath(ctx, dx - 44, dy + 22, 88, 22, 11);
    ctx.fill();
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(dw.depositFlashTimer > 0 ? '✅ 已入库!' : '🏠 安全入库', dx, dy + 33);
  }

  private drawPoi(ctx: CanvasRenderingContext2D, poi: LootPoi, gatherProgress: number): void {
    const meta = RESOURCE_META[poi.resource];
    const depleted = poi.charges <= 0;
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 4.5 + poi.x);

    ctx.save();
    ctx.translate(poi.x, poi.y);

    // Ground highlight ring
    if (!depleted) {
      ctx.fillStyle = poi.kind === 'airdrop' ? 'rgba(92, 210, 255, 0.24)' : 'rgba(255, 255, 255, 0.28)';
      ctx.beginPath();
      ctx.arc(0, 0, poi.radius - 4 + pulse * 3, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = poi.kind === 'airdrop' ? '#56d8ff' : meta.color;
      ctx.lineWidth = poi.kind === 'airdrop' ? 3 : 2;
      ctx.setLineDash(poi.kind === 'airdrop' ? [] : [6, 5]);
      ctx.beginPath();
      ctx.arc(0, 0, poi.radius - 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Prop illustration per POI type
    ctx.globalAlpha = depleted ? 0.38 : 1;
    if (poi.kind === 'gas') {
      // Dark coal mound with glowing nuggets
      ctx.fillStyle = '#242933';
      ctx.beginPath();
      ctx.arc(-8, 4, 14, Math.PI, 0);
      ctx.arc(8, 5, 13, Math.PI, 0);
      ctx.arc(0, -3, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff9234';
      ctx.beginPath();
      ctx.arc(-4, -2, 3, 0, Math.PI * 2);
      ctx.arc(6, 2, 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (poi.kind === 'lumber') {
      // Stacked timber logs
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#a96c38' : '#c9894b';
        roundRectPath(ctx, -20, -8 + i * 7, 40, 8, 3);
        ctx.fill();
        ctx.strokeStyle = '#5e391a';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    } else if (poi.kind === 'market') {
      // Supermarket crate / shelf
      ctx.fillStyle = '#334e6f';
      roundRectPath(ctx, -20, -14, 40, 26, 5);
      ctx.fill();
      ctx.fillStyle = '#f7c948';
      ctx.fillRect(-15, -9, 10, 9);
      ctx.fillStyle = '#ef476f';
      ctx.fillRect(-3, -9, 10, 9);
      ctx.fillStyle = '#06d6a0';
      ctx.fillRect(9, -9, 7, 9);
    } else if (poi.kind === 'pharmacy') {
      // Medical supply counter with green cross
      ctx.fillStyle = '#edf6f9';
      roundRectPath(ctx, -18, -14, 36, 26, 6);
      ctx.fill();
      ctx.strokeStyle = '#2ec4b6';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#10b981';
      ctx.fillRect(-3, -9, 6, 16);
      ctx.fillRect(-8, -4, 16, 6);
    } else if (poi.kind === 'airdrop') {
      // Parachute + high-value glowing airdrop crate!
      ctx.fillStyle = 'rgba(255, 107, 53, 0.85)';
      ctx.beginPath();
      ctx.arc(-18, -14, 16, Math.PI * 0.85, Math.PI * 1.95);
      ctx.fill();
      ctx.fillStyle = '#2563eb';
      roundRectPath(ctx, -18, -14, 36, 28, 5);
      ctx.fill();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      // Flashing red/cyan rescue beacon light
      ctx.fillStyle = pulse > 0.5 ? '#ff4d6d' : '#56d8ff';
      ctx.beginPath();
      ctx.arc(0, -16, 4.5 + pulse * 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Floating crisp icon badge
    if (!depleted) {
      const bob = Math.sin(this.time * 3.8 + poi.y) * 3;
      ctx.fillStyle = 'rgba(13, 24, 40, 0.85)';
      ctx.beginPath();
      ctx.arc(0, -28 + bob, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = meta.color;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(meta.icon, 0, -27 + bob);

      // Charge pips & short landmark pill below
      const pipGap = 8;
      const startX = -((poi.maxCharges - 1) * pipGap) / 2;
      for (let i = 0; i < poi.maxCharges; i++) {
        ctx.fillStyle = i < poi.charges ? meta.color : 'rgba(255,255,255,0.22)';
        ctx.beginPath();
        ctx.arc(startX + i * pipGap, 22, 3, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = 'rgba(10, 20, 36, 0.78)';
      roundRectPath(ctx, -30, 28, 60, 16, 8);
      ctx.fill();
      ctx.fillStyle = '#f1f5f9';
      ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(poi.name.slice(0, 4), 0, 36);
    }

    // Radial gather progress ring!
    if (gatherProgress > 0 && !depleted) {
      ctx.strokeStyle = 'rgba(12, 22, 36, 0.72)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(0, 0, poi.radius + 5, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, poi.radius + 5, -Math.PI / 2, -Math.PI / 2 + gatherProgress * Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawObstacle(ctx: CanvasRenderingContext2D, obs: WorldObstacle): void {
    ctx.save();
    if (obs.kind === 'building') {
      // Shadow
      ctx.fillStyle = 'rgba(22, 38, 60, 0.3)';
      roundRectPath(ctx, obs.x + 8, obs.y + 10, obs.w, obs.h, 8);
      ctx.fill();
      // Wall
      ctx.fillStyle = obs.color || '#2b3d57';
      roundRectPath(ctx, obs.x, obs.y + 14, obs.w, obs.h - 14, 6);
      ctx.fill();
      // Snow-capped roof
      ctx.fillStyle = obs.roofColor || '#dcebfb';
      roundRectPath(ctx, obs.x - 4, obs.y, obs.w + 8, obs.h - 24, 8);
      ctx.fill();
      ctx.strokeStyle = '#8aa9c7';
      ctx.lineWidth = 2;
      ctx.stroke();
      // Sign label
      if (obs.label) {
        ctx.fillStyle = '#1b2c44';
        ctx.font = 'bold 13px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(obs.label, obs.x + obs.w / 2, obs.y + 22);
      }
    } else if (obs.kind === 'car') {
      ctx.fillStyle = 'rgba(20, 35, 56, 0.3)';
      roundRectPath(ctx, obs.x + 4, obs.y + 5, obs.w, obs.h, 7);
      ctx.fill();
      ctx.fillStyle = obs.color || '#52657c';
      roundRectPath(ctx, obs.x, obs.y, obs.w, obs.h, 7);
      ctx.fill();
      // Snow cap on windshield/roof
      ctx.fillStyle = '#e7f2fc';
      roundRectPath(ctx, obs.x + 11, obs.y + 4, obs.w - 22, obs.h - 8, 4);
      ctx.fill();
    } else if (obs.kind === 'pine') {
      const cx = obs.x + obs.w / 2;
      const cy = obs.y + obs.h / 2;
      ctx.fillStyle = 'rgba(20, 38, 62, 0.25)';
      ctx.beginPath();
      ctx.ellipse(cx + 4, cy + 12, 16, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#244b48';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 22);
      ctx.lineTo(cx - 17, cy + 10);
      ctx.lineTo(cx + 17, cy + 10);
      ctx.closePath();
      ctx.fill();
      // Snow cap on pine
      ctx.fillStyle = '#e8f4ff';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 22);
      ctx.lineTo(cx - 10, cy - 4);
      ctx.lineTo(cx + 10, cy - 4);
      ctx.closePath();
      ctx.fill();
    } else if (obs.kind === 'lamp') {
      const cx = obs.x + 6;
      const cy = obs.y + 6;
      const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, 46);
      g.addColorStop(0, 'rgba(255, 214, 120, 0.42)');
      g.addColorStop(1, 'rgba(255, 214, 120, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, 46, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#334155';
      ctx.fillRect(cx - 2, cy - 18, 4, 20);
      ctx.fillStyle = '#ffe599';
      ctx.beginPath();
      ctx.arc(cx, cy - 19, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawPlayer(ctx: CanvasRenderingContext2D, state: GameState): void {
    const p = state.dayWorld.player;
    const moving = Math.hypot(p.vx, p.vy) > 8;
    const bob = moving ? Math.abs(Math.sin(p.stridePhase)) * 3.5 : Math.sin(this.time * 3) * 0.8;
    const shiver = p.bodyTemp < 45 && !p.inSafeZone ? Math.sin(p.shiverPhase) * 1.8 : 0;

    ctx.save();
    ctx.translate(p.x + shiver, p.y);

    // Shadow
    ctx.fillStyle = 'rgba(18, 34, 54, 0.36)';
    ctx.beginPath();
    ctx.ellipse(0, 12, 13, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Boots stride
    const legSwing = moving ? Math.sin(p.stridePhase) * 5 : 0;
    ctx.fillStyle = '#272c38';
    ctx.beginPath();
    ctx.arc(-5, 9 + legSwing * 0.5, 4, 0, Math.PI * 2);
    ctx.arc(5, 9 - legSwing * 0.5, 4, 0, Math.PI * 2);
    ctx.fill();

    // Visible physical backpack stacked behind survivor!
    const bagCount = p.backpack.length;
    ctx.fillStyle = '#4a3728';
    roundRectPath(ctx, -13, -13 - bob, 11, 20, 4);
    ctx.fill();
    ctx.strokeStyle = '#261a11';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Visible stacked loot dots peeking from backpack
    for (let i = 0; i < Math.min(bagCount, 5); i++) {
      const res = p.backpack[bagCount - 1 - i];
      ctx.fillStyle = RESOURCE_META[res].color;
      ctx.beginPath();
      ctx.arc(-11 - (i % 2) * 3, -10 - i * 4 - bob, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Bright tangerine-orange winter parka (#ff6b2b)
    ctx.fillStyle = '#ff6b2b';
    roundRectPath(ctx, -11, -13 - bob, 22, 22, 9);
    ctx.fill();
    ctx.strokeStyle = '#b83c0c';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Fur collar trim
    ctx.fillStyle = '#f8f2e8';
    ctx.beginPath();
    ctx.ellipse(0, -12 - bob, 11, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Head + knitted beanie
    ctx.fillStyle = '#ffdfc4';
    ctx.beginPath();
    ctx.arc(0, -19 - bob, 8.2, 0, Math.PI * 2);
    ctx.fill();

    // Orange/charcoal winter hood/beanie
    ctx.fillStyle = '#d9480f';
    ctx.beginPath();
    ctx.arc(0, -21 - bob, 8.6, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(0, -29 - bob, 3, 0, Math.PI * 2);
    ctx.fill();

    // Eyes facing direction
    const lookX = Math.cos(p.facing) * 2.5;
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(-2.5 + lookX, -18.5 - bob, 1.3, 0, Math.PI * 2);
    ctx.arc(2.5 + lookX, -18.5 - bob, 1.3, 0, Math.PI * 2);
    ctx.fill();

    // Overhead LIVE Body Temperature Bar!
    const barW = 46;
    const barH = 7;
    const barY = -44 - bob;
    const ratio = p.bodyTemp / 100;
    const tempC = 28 + ratio * 9;

    ctx.fillStyle = 'rgba(10, 18, 30, 0.84)';
    roundRectPath(ctx, -barW / 2 - 2, barY - 2, barW + 4, barH + 4, 5);
    ctx.fill();

    const barColor =
      ratio > 0.6 ? '#4ade80' : ratio > 0.35 ? '#fbbf24' : '#38bdf8';
    ctx.fillStyle = barColor;
    roundRectPath(ctx, -barW / 2, barY, Math.max(2, barW * ratio), barH, 3.5);
    ctx.fill();

    // Tiny temp label above bar with dark outline for crisp contrast over snow
    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    const tempTxt = p.inSafeZone ? '🔥 回温' : `${tempC.toFixed(1)}°C`;
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = 'rgba(10, 18, 30, 0.88)';
    ctx.strokeText(tempTxt, 0, barY - 6);
    ctx.fillStyle = ratio < 0.35 ? '#7ce0ff' : '#ffffff';
    ctx.fillText(tempTxt, 0, barY - 6);

    ctx.restore();
  }

  private drawFlyingLoot(ctx: CanvasRenderingContext2D, state: GameState): void {
    for (const fl of state.dayWorld.flyingLoot) {
      if (fl.t < 0) continue;
      const u = Math.min(1, fl.t / fl.duration);
      const x = fl.fromX + (fl.toX - fl.fromX) * u;
      const y = fl.fromY + (fl.toY - fl.fromY) * u - Math.sin(u * Math.PI) * 38;
      const meta = RESOURCE_META[fl.resource];
      ctx.save();
      ctx.fillStyle = 'rgba(14, 24, 38, 0.88)';
      ctx.beginPath();
      ctx.arc(x, y, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = meta.color;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(meta.icon, x, y + 1);
      ctx.restore();
    }
  }

  private drawEdgePointers(ctx: CanvasRenderingContext2D, state: GameState): void {
    const dw = state.dayWorld;
    const p = dw.player;

    const drawPointer = (wx: number, wy: number, label: string, color: string) => {
      const sx = wx - dw.cameraX;
      const sy = wy - dw.cameraY;
      if (sx > 30 && sx < LOGICAL_W - 30 && sy > 95 && sy < LOGICAL_H - 125) return;

      const cx = LOGICAL_W / 2;
      const cy = LOGICAL_H * 0.48;
      const ang = Math.atan2(sy - cy, sx - cx);
      const px = Math.max(36, Math.min(LOGICAL_W - 36, cx + Math.cos(ang) * 185));
      const py = Math.max(108, Math.min(LOGICAL_H - 135, cy + Math.sin(ang) * 290));

      ctx.save();
      ctx.translate(px, py);
      ctx.fillStyle = 'rgba(12, 22, 36, 0.88)';
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Direction caret
      ctx.save();
      ctx.rotate(ang);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(25, 0);
      ctx.lineTo(17, -6);
      ctx.lineTo(17, 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.font = '15px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 0, 1);
      ctx.restore();
    };

    // Always point back to Shelter when outside safe zone
    if (!p.inSafeZone) {
      const urgent = p.bodyTemp < 50 || p.backpack.length >= p.maxBackpack;
      drawPointer(dw.doorX, dw.doorY, '🏠', urgent ? '#ff7b29' : '#ffd166');
    }

    // Point to Airdrop if it still has charges
    const airdrop = dw.pois.find((poi) => poi.kind === 'airdrop' && poi.charges > 0);
    if (airdrop) {
      drawPointer(airdrop.x, airdrop.y, '🧰', '#56d8ff');
    }
  }

  private drawMiniRadar(ctx: CanvasRenderingContext2D, state: GameState): void {
    const dw = state.dayWorld;
    const rx = LOGICAL_W - 88;
    const ry = 88;
    const rw = 74;
    const rh = 86;

    ctx.save();
    ctx.fillStyle = 'rgba(10, 20, 34, 0.72)';
    roundRectPath(ctx, rx, ry, rw, rh, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(150, 205, 255, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const sx = rw / dw.width;
    const sy = rh / dw.height;

    // POIs
    for (const poi of dw.pois) {
      if (poi.charges <= 0) continue;
      ctx.fillStyle = poi.kind === 'airdrop' ? '#56d8ff' : RESOURCE_META[poi.resource].color;
      ctx.beginPath();
      ctx.arc(rx + poi.x * sx, ry + poi.y * sy, poi.kind === 'airdrop' ? 3.5 : 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Shelter gold square
    ctx.fillStyle = '#ffd166';
    ctx.fillRect(rx + dw.shelterX * sx - 4, ry + dw.shelterY * sy - 3, 8, 6);

    // Player pulsing orange dot
    ctx.fillStyle = '#ff6b2b';
    ctx.beginPath();
    ctx.arc(rx + dw.player.x * sx, ry + dw.player.y * sy, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.restore();
  }

  private drawJoystick(ctx: CanvasRenderingContext2D, js: GameState['dayWorld']['joystick']): void {
    ctx.save();
    ctx.fillStyle = 'rgba(16, 28, 44, 0.35)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(js.originX, js.originY, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 138, 61, 0.85)';
    ctx.beginPath();
    ctx.arc(js.curX, js.curY, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
}
