import { GADGET_META } from './cards';
import {
  DANGER_BREACH_ROW,
  DANGER_LINE_Y,
  FIELD_BOTTOM,
  FIELD_H,
  FIELD_LEFT,
  FIELD_RIGHT,
  FIELD_TOP,
  FIELD_W,
  GADGET_MAX_X,
  GADGET_MAX_Y,
  GADGET_MIN_X,
  GADGET_MIN_Y,
  LAUNCHER_Y,
  LOGICAL_H,
  LOGICAL_W,
  type AimPreview,
  type AirstrikeBeam,
  type Ball,
  type Brick,
  type FloatingText,
  type Gadget,
  type GamePhase,
  type Particle,
  type Shockwave,
  type SimEvent
} from './types';

export interface RenderableEngine {
  phase: GamePhase;
  wave: number;
  score: number;
  runCash: number;
  combo: number;
  bricks: Brick[];
  gadgets: Gadget[];
  balls: Ball[];
  launcherX: number;
  speedMult: 1 | 2 | 4;
  feverActive: boolean;
  feverMultiplier: number;
  feverTimer: number;
  queuedBalls: number;
  totalLaunchBalls: number;
  time: number;
  hasFiredOnce: boolean;
  placedFirstGadget: boolean;
  getDangerProximity(): number;
  getDangerLevel(): 0 | 1 | 2 | 3;
  getMinRowsToDanger(): number | null;
}

export interface AimRenderState {
  active: boolean;
  angle: number;
  preview: AimPreview | null;
  pointerX: number;
  pointerY: number;
  draggingGadgetId: number | null;
  selectedGadgetId: number | null;
}

type BallSpriteVariant = 'cyan' | 'magenta' | 'gold' | 'emerald' | 'laser';

interface BrickPalette {
  border: string;
  fillTop: string;
  fillBot: string;
  glow: string;
  text: string;
}

interface AmbientMote {
  x: number;
  y: number;
  r: number;
  vy: number;
  alpha: number;
  phase: number;
}

const MAX_PARTICLES = 280;
const MAX_FLOATING_TEXTS = 48;
const MAX_SHOCKWAVES = 28;
const MAX_BEAMS = 10;
const MAX_SHAKE_PX = 10;
const BALL_SPRITE_LOGICAL_SIZE = 24;
const BALL_SPRITE_CANVAS_SIZE = 48;

const FONT_UI = '"Inter", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
const FONT_NUM = '"JetBrains Mono", "DIN Alternate", "SF Mono", "Inter", monospace';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function formatHp(hp: number): string {
  const n = Math.max(0, Math.ceil(hp));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

function getBrickPalette(hp: number): BrickPalette {
  if (hp <= 4) {
    return {
      border: '#00f5a0',
      fillTop: '#0b382a',
      fillBot: '#051a15',
      glow: 'rgba(0, 245, 160, 0.35)',
      text: '#e8fff6'
    };
  }
  if (hp <= 12) {
    return {
      border: '#00e5ff',
      fillTop: '#0a3347',
      fillBot: '#051726',
      glow: 'rgba(0, 229, 255, 0.36)',
      text: '#ebfcff'
    };
  }
  if (hp <= 28) {
    return {
      border: '#3b8bff',
      fillTop: '#102954',
      fillBot: '#07142e',
      glow: 'rgba(59, 139, 255, 0.36)',
      text: '#edf4ff'
    };
  }
  if (hp <= 60) {
    return {
      border: '#b366ff',
      fillTop: '#2b164d',
      fillBot: '#150a29',
      glow: 'rgba(179, 102, 255, 0.36)',
      text: '#f7eeff'
    };
  }
  if (hp <= 130) {
    return {
      border: '#ff2e97',
      fillTop: '#4a1034',
      fillBot: '#24071a',
      glow: 'rgba(255, 46, 151, 0.38)',
      text: '#ffedf6'
    };
  }
  if (hp <= 260) {
    return {
      border: '#ff852b',
      fillTop: '#4c220a',
      fillBot: '#261005',
      glow: 'rgba(255, 133, 43, 0.38)',
      text: '#fff4eb'
    };
  }
  return {
    border: '#ff2a4f',
    fillTop: '#520c1d',
    fillBot: '#28050e',
    glow: 'rgba(255, 42, 79, 0.42)',
    text: '#ffecef'
  };
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export class GameRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private dpr = 1;

  private readonly ballSprites: Record<BallSpriteVariant, HTMLCanvasElement>;
  private readonly motes: AmbientMote[] = [];

  private particles: Particle[] = [];
  private floatingTexts: FloatingText[] = [];
  private shockwaves: Shockwave[] = [];
  private airstrikeBeams: AirstrikeBeam[] = [];

  private shakeIntensity = 0;
  private feverFlash = 0;
  private dangerFlash = 0;
  private lastSplitPopupTime = -10;
  private lastCritPopupTime = -10;
  private internalTime = 0;
  private lastFeverActive = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Failed to initialize 2D canvas context');
    }
    this.ctx = ctx;

    this.ballSprites = {
      cyan: this.createBallSprite('#00f0ff', '#a8fbff', false),
      magenta: this.createBallSprite('#ff2e97', '#ffb5dd', false),
      gold: this.createBallSprite('#ffd84d', '#fff4b8', false),
      emerald: this.createBallSprite('#00ff9d', '#b8ffe3', false),
      laser: this.createBallSprite('#00f6ff', '#ffffff', true)
    };

    for (let i = 0; i < 24; i++) {
      this.motes.push({
        x: FIELD_LEFT + Math.random() * FIELD_W,
        y: FIELD_TOP + Math.random() * FIELD_H,
        r: 0.9 + Math.random() * 1.6,
        vy: -(8 + Math.random() * 16),
        alpha: 0.1 + Math.random() * 0.22,
        phase: Math.random() * Math.PI * 2
      });
    }

    this.resize();
  }

  public resize(): void {
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2.5) : 1;
    this.dpr = dpr;
    const targetW = Math.round(LOGICAL_W * dpr);
    const targetH = Math.round(LOGICAL_H * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  public resetFx(): void {
    this.particles.length = 0;
    this.floatingTexts.length = 0;
    this.shockwaves.length = 0;
    this.airstrikeBeams.length = 0;
    this.shakeIntensity = 0;
    this.feverFlash = 0;
    this.dangerFlash = 0;
    this.lastSplitPopupTime = -10;
    this.lastCritPopupTime = -10;
  }

  public screenToLogical(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return { x: LOGICAL_W * 0.5, y: LOGICAL_H * 0.5 };
    }
    const x = ((clientX - rect.left) / rect.width) * LOGICAL_W;
    const y = ((clientY - rect.top) / rect.height) * LOGICAL_H;
    return { x, y };
  }

  public ingestEvents(events: SimEvent[]): void {
    if (events.length === 0) return;

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const activeBalls = ev.activeBalls ?? 0;

      switch (ev.type) {
        case 'brick_hit': {
          const count = activeBalls > 90 ? 1 : 2;
          this.spawnSparks(ev.x, ev.y, ev.color ?? '#00f0ff', count, 70, 170, 0.22);
          if (this.lastFeverActive && Math.random() < 0.08) {
            this.spawnBills(ev.x, ev.y, 1);
          }
          break;
        }

        case 'brick_break': {
          const color = ev.color ?? '#00f0ff';
          this.spawnShards(ev.x, ev.y, color, activeBalls > 100 ? 5 : 8);
          this.spawnShockwave(ev.x, ev.y, 34, color, 2.2);
          if (ev.value && ev.value > 0) {
            this.spawnText(ev.x, ev.y - 6, `+$${Math.round(ev.value)}`, '#ffe573', 0.92, 0.72);
          }
          if (this.lastFeverActive && Math.random() < 0.35) {
            this.spawnBills(ev.x, ev.y, 2);
          }
          this.addShake(1.4);
          break;
        }

        case 'vault_break': {
          this.spawnShards(ev.x, ev.y, '#ffd84d', 16);
          this.spawnBills(ev.x, ev.y, 10);
          this.spawnShockwave(ev.x, ev.y, 95, '#ffd84d', 3.6);
          this.spawnShockwave(ev.x, ev.y, 58, '#ffffff', 2.4);
          const cashLabel = ev.value ? `+$${Math.round(ev.value)} 金库爆破!` : '金库爆破!';
          this.spawnText(ev.x, ev.y - 10, cashLabel, '#ffe36e', 1.28, 1.05);
          this.addShake(5.2);
          break;
        }

        case 'gate_split': {
          const isTriple = (ev.value ?? 1) >= 2 || ev.color === '#ff2e97';
          const color = ev.color ?? (isTriple ? '#ff2e97' : '#00f0ff');
          this.spawnSparks(ev.x, ev.y, color, isTriple ? 6 : 4, 90, 220, 0.28);
          this.spawnShockwave(ev.x, ev.y, isTriple ? 36 : 26, color, 2);
          if (this.internalTime - this.lastSplitPopupTime > 0.14) {
            this.lastSplitPopupTime = this.internalTime;
            this.spawnText(ev.x, ev.y - 14, isTriple ? '×3' : '×2', color, isTriple ? 1.15 : 1.0, 0.58);
          }
          if (this.lastFeverActive && Math.random() < 0.22) {
            this.spawnBills(ev.x, ev.y, 1);
          }
          break;
        }

        case 'gate_overdrive': {
          this.spawnSparks(ev.x, ev.y, '#ff6b4a', 4, 85, 190, 0.24);
          this.spawnShockwave(ev.x, ev.y, 24, '#ff6b4a', 1.8);
          break;
        }

        case 'prism_split': {
          const color = ev.color ?? '#b47cff';
          this.spawnSparks(ev.x, ev.y, '#00f0ff', 3, 95, 220, 0.28);
          this.spawnSparks(ev.x, ev.y, '#ff2e97', 3, 95, 220, 0.28);
          this.spawnShockwave(ev.x, ev.y, 32, color, 2.1);
          break;
        }

        case 'bumper_hit': {
          const color = ev.color ?? '#ff8a2a';
          this.spawnSparks(ev.x, ev.y, color, 6, 110, 240, 0.28);
          this.spawnShockwave(ev.x, ev.y, ev.radius ?? 46, color, 2.8);
          this.addShake(1.7);
          break;
        }

        case 'turbo_boost': {
          this.spawnSparks(ev.x, ev.y, '#00ff9d', 5, 110, 260, 0.26);
          break;
        }

        case 'bomb_explode': {
          const rad = ev.radius ?? 115;
          this.spawnShards(ev.x, ev.y, '#ff3b5c', 16);
          this.spawnSparks(ev.x, ev.y, '#ffd84d', 12, 140, 340, 0.42);
          this.spawnShockwave(ev.x, ev.y, rad, '#ff3b5c', 4.0);
          this.spawnShockwave(ev.x, ev.y, rad * 0.65, '#ffd84d', 2.6);
          this.spawnText(ev.x, ev.y - 12, ev.text ?? 'BOOM!', '#ff647f', 1.25, 0.85);
          this.addShake(6.0);
          break;
        }

        case 'magnet_curve': {
          this.spawnSparks(ev.x, ev.y, '#6c7dff', 3, 45, 120, 0.25);
          break;
        }

        case 'airstrike': {
          if (this.airstrikeBeams.length >= MAX_BEAMS) {
            this.airstrikeBeams.shift();
          }
          this.airstrikeBeams.push({
            x: ev.x,
            width: Math.max(44, (ev.radius ?? 28) * 1.65),
            life: 0.48,
            maxLife: 0.48,
            color: ev.color ?? '#ff4fd8'
          });
          for (let y = FIELD_TOP + 24; y < FIELD_BOTTOM - 40; y += 64) {
            this.spawnSparks(ev.x, y, '#ff4fd8', 2, 70, 220, 0.34);
          }
          this.spawnShockwave(ev.x, ev.y, 72, '#ff4fd8', 3.4);
          this.spawnText(ev.x, FIELD_TOP + 86, ev.text ?? '轨道空袭!', '#ff7ae6', 1.22, 0.95);
          this.addShake(5.4);
          break;
        }

        case 'fever_start': {
          this.feverFlash = 0.85;
          this.spawnBills(LOGICAL_W * 0.5, FIELD_TOP + FIELD_H * 0.42, 20);
          this.spawnShockwave(LOGICAL_W * 0.5, FIELD_TOP + FIELD_H * 0.45, 220, '#ffd84d', 4.2);
          this.spawnShockwave(LOGICAL_W * 0.5, FIELD_TOP + FIELD_H * 0.45, 150, '#ff2e97', 3.0);
          this.spawnText(
            LOGICAL_W * 0.5,
            FIELD_TOP + FIELD_H * 0.36,
            ev.text ?? 'FEVER 印钞狂潮!',
            '#ffe066',
            1.42,
            1.25
          );
          this.addShake(4.8);
          break;
        }

        case 'crit_hit': {
          this.spawnSparks(ev.x, ev.y, '#ffd84d', 4, 90, 200, 0.24);
          if (this.internalTime - this.lastCritPopupTime > 0.13) {
            this.lastCritPopupTime = this.internalTime;
            const label = ev.value ? `CRIT ${Math.round(ev.value)}` : 'CRIT!';
            this.spawnText(ev.x, ev.y - 10, label, '#ffe066', 0.98, 0.58);
          }
          break;
        }

        case 'shield_bounce': {
          this.spawnShockwave(ev.x, ev.y, 30, '#6c7dff', 2.4);
          this.spawnSparks(ev.x, ev.y, '#98a6ff', 5, 80, 180, 0.26);
          break;
        }

        case 'shield_crack': {
          const broken = (ev.value ?? 0) <= 0;
          this.spawnSparks(ev.x, ev.y, '#58f7ff', broken ? 9 : 5, 95, 220, 0.3);
          this.spawnShockwave(ev.x, ev.y, broken ? 38 : 24, '#38f6ff', broken ? 2.6 : 1.8);
          if (broken) {
            this.spawnText(ev.x, ev.y - 8, '破盾!', '#7cfaff', 0.96, 0.6);
          }
          break;
        }

        case 'danger_warning': {
          const lvl = ev.value ?? 1;
          this.dangerFlash = Math.max(this.dangerFlash, lvl >= 2 ? 0.52 : 0.28);
          this.addShake(lvl >= 2 ? 3.2 : 1.8);
          this.spawnText(
            LOGICAL_W * 0.5,
            DANGER_LINE_Y - 26,
            lvl >= 2 ? '⚠ 距红线仅剩 1 格！' : '⚠ 砖块逼近红线！',
            '#ff5274',
            1.12,
            0.95
          );
          break;
        }

        case 'danger_breach': {
          this.dangerFlash = 1.0;
          this.addShake(9.8);
          this.spawnShards(ev.x, ev.y, '#ff244c', 18);
          this.spawnShockwave(ev.x, ev.y, 175, '#ff244c', 4.5);
          this.spawnShockwave(ev.x, ev.y, 105, '#ffd84d', 3.0);
          this.spawnText(LOGICAL_W * 0.5, DANGER_LINE_Y - 32, '⚠ 防线失守 · 熔毁！', '#ff3b5c', 1.38, 1.2);
          break;
        }

        case 'wave_clear': {
          this.spawnBills(LOGICAL_W * 0.5, FIELD_TOP + 180, 10);
          this.spawnText(LOGICAL_W * 0.5, FIELD_TOP + 150, ev.text ?? '清场奖励!', '#00ff9d', 1.25, 1.05);
          break;
        }

        case 'ball_launch': {
          this.spawnSparks(ev.x, ev.y, '#78f5ff', 2, 50, 130, 0.16);
          break;
        }
      }
    }
  }

  public render(engine: RenderableEngine, dt: number, aimState: AimRenderState): void {
    const safeDt = clamp(dt, 0, 0.05);
    this.internalTime += safeDt;
    this.lastFeverActive = engine.feverActive;
    this.updateFx(safeDt, engine.feverActive);

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Subtle clamped micro screen shake
    if (this.shakeIntensity > 0.08) {
      const mag = Math.min(MAX_SHAKE_PX, this.shakeIntensity);
      const sx = (Math.random() * 2 - 1) * mag;
      const sy = (Math.random() * 2 - 1) * mag;
      ctx.translate(sx, sy);
    }

    const dangerProx = clamp(engine.getDangerProximity(), 0, 1);
    const dangerLevel = engine.getDangerLevel();
    const dangerRowsLeft = engine.getMinRowsToDanger();

    // 1. Cyber-Vault Arena Backdrop & FEVER Plasma Aurora
    this.drawBackdrop(ctx, engine, dangerProx, dangerLevel);

    // 2. Danger Laser Line
    this.drawDangerLine(ctx, engine.time, dangerProx, dangerLevel, dangerRowsLeft);

    // 3. Valid Gadget Build Zone (when dragging)
    if (engine.phase === 'aiming' && aimState.draggingGadgetId !== null) {
      this.drawBuildZoneHighlight(ctx, engine.time);
    }

    // 4. Orbital Airstrike Beams (behind bricks/balls core)
    this.drawAirstrikeBeams(ctx);

    // 5. High-Contrast Beveled Neon Bricks
    for (let i = 0; i < engine.bricks.length; i++) {
      this.drawBrick(ctx, engine.bricks[i], engine.time);
    }

    // 6. Kinetic Recharge Link Tethers (bumper/turbo within 110px of a multiplier gate/prism)
    this.drawKineticLinks(ctx, engine.gadgets, engine.time);

    // 7. Holographic Gadgets + Drag/Select Feedback
    const targetGateId = aimState.active ? aimState.preview?.targetGateId : undefined;
    for (let i = 0; i < engine.gadgets.length; i++) {
      const g = engine.gadgets[i];
      const isSelected = engine.phase === 'aiming' && aimState.selectedGadgetId === g.id;
      const isDragging = engine.phase === 'aiming' && aimState.draggingGadgetId === g.id;
      const isLockedTarget = targetGateId === g.id;
      this.drawGadget(ctx, g, engine.time, engine.phase === 'aiming', isSelected, isDragging, isLockedTarget);
    }

    // 7. Zero-Tutorial First Shot Cue (Wave 1 before first shot)
    if (
      !engine.hasFiredOnce &&
      engine.phase === 'aiming' &&
      !aimState.active &&
      aimState.draggingGadgetId === null
    ) {
      this.drawFirstShotCue(ctx, engine);
    }

    // 8. Aim Trajectory Laser
    if (engine.phase === 'aiming' && aimState.active && aimState.preview && aimState.preview.points.length >= 2) {
      this.drawAimPreview(ctx, aimState.preview, engine.time);
    }

    // 9. Launcher Cyber Rail Turret
    this.drawLauncher(ctx, engine, aimState);

    // 10. Ball Trails & Offscreen Pre-rendered Glowing Ball Sprites
    this.drawBalls(ctx, engine.balls);

    // 11. Shockwaves, Particles & Floating Popups
    this.drawShockwaves(ctx);
    this.drawParticles(ctx);
    this.drawFloatingTexts(ctx);

    // 12. Brief FEVER Start Flash Overlay
    if (this.feverFlash > 0.01) {
      const g = ctx.createRadialGradient(
        LOGICAL_W * 0.5,
        LOGICAL_H * 0.45,
        30,
        LOGICAL_W * 0.5,
        LOGICAL_H * 0.45,
        LOGICAL_H * 0.65
      );
      g.addColorStop(0, `rgba(255, 224, 102, ${this.feverFlash * 0.24})`);
      g.addColorStop(0.6, `rgba(255, 46, 151, ${this.feverFlash * 0.14})`);
      g.addColorStop(1, 'rgba(0, 240, 255, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
    }

    // 13. Red Alert / Meltdown Breach Flash Overlay
    if (this.dangerFlash > 0.01) {
      const dg = ctx.createRadialGradient(
        LOGICAL_W * 0.5,
        DANGER_LINE_Y,
        40,
        LOGICAL_W * 0.5,
        LOGICAL_H * 0.5,
        LOGICAL_H * 0.72
      );
      dg.addColorStop(0, `rgba(255, 30, 68, ${this.dangerFlash * 0.36})`);
      dg.addColorStop(0.55, `rgba(255, 24, 58, ${this.dangerFlash * 0.46})`);
      dg.addColorStop(1, `rgba(180, 0, 32, ${this.dangerFlash * 0.62})`);
      ctx.fillStyle = dg;
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
    }

    ctx.restore();
  }

  // --- Offscreen Ball Sprite Pre-render (Zero per-ball shadowBlur) ---

  private createBallSprite(glowHex: string, midHex: string, isLaser: boolean): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = BALL_SPRITE_CANVAS_SIZE;
    c.height = BALL_SPRITE_CANVAS_SIZE;
    const ctx = c.getContext('2d');
    if (!ctx) return c;

    const half = BALL_SPRITE_CANVAS_SIZE * 0.5;
    // Outer soft radial halo
    const grad = ctx.createRadialGradient(half, half, 2, half, half, half);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.24, midHex);
    grad.addColorStop(0.45, glowHex);
    grad.addColorStop(0.72, this.hexToRgba(glowHex, 0.28));
    grad.addColorStop(1, this.hexToRgba(glowHex, 0));

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(half, half, half, 0, Math.PI * 2);
    ctx.fill();

    // Crisp luminous core
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(half, half, isLaser ? 8.2 : 7.2, 0, Math.PI * 2);
    ctx.fill();

    // Inner colored ring for crisp contrast
    ctx.strokeStyle = glowHex;
    ctx.lineWidth = isLaser ? 2.8 : 2.2;
    ctx.beginPath();
    ctx.arc(half, half, isLaser ? 9.4 : 8.4, 0, Math.PI * 2);
    ctx.stroke();

    if (isLaser) {
      // Crossed laser flare glint
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(half - 16, half);
      ctx.lineTo(half + 16, half);
      ctx.moveTo(half, half - 16);
      ctx.lineTo(half, half + 16);
      ctx.stroke();
    }

    return c;
  }

  private hexToRgba(hex: string, alpha: number): string {
    const clean = hex.replace('#', '');
    const n = parseInt(clean, 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  // --- Backdrop & Arena ---

  private drawBackdrop(
    ctx: CanvasRenderingContext2D,
    engine: RenderableEngine,
    dangerProx: number,
    dangerLevel: 0 | 1 | 2 | 3
  ): void {
    const t = engine.time;

    // Deep cyber-navy radial gradient
    const bgGrad = ctx.createRadialGradient(
      LOGICAL_W * 0.5,
      LOGICAL_H * 0.36,
      30,
      LOGICAL_W * 0.5,
      LOGICAL_H * 0.5,
      LOGICAL_H * 0.72
    );
    bgGrad.addColorStop(0, engine.feverActive ? '#141236' : '#0b1228');
    bgGrad.addColorStop(0.58, '#070c1c');
    bgGrad.addColorStop(1, '#050814');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    // Playfield recessed cyber glass surface
    roundRectPath(ctx, FIELD_LEFT, FIELD_TOP, FIELD_W, FIELD_H, 12);
    ctx.fillStyle = 'rgba(5, 10, 24, 0.72)';
    ctx.fill();

    ctx.save();
    roundRectPath(ctx, FIELD_LEFT, FIELD_TOP, FIELD_W, FIELD_H, 12);
    ctx.clip();

    // 28px precision blueprint grid
    const gridSize = 28;
    ctx.strokeStyle = engine.feverActive ? 'rgba(255, 178, 70, 0.065)' : 'rgba(56, 146, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = FIELD_LEFT + gridSize; x < FIELD_RIGHT; x += gridSize) {
      ctx.moveTo(Math.round(x) + 0.5, FIELD_TOP);
      ctx.lineTo(Math.round(x) + 0.5, FIELD_BOTTOM);
    }
    for (let y = FIELD_TOP + gridSize; y < FIELD_BOTTOM; y += gridSize) {
      ctx.moveTo(FIELD_LEFT, Math.round(y) + 0.5);
      ctx.lineTo(FIELD_RIGHT, Math.round(y) + 0.5);
    }
    ctx.stroke();

    // Subtle cross-ticks at major grid intersections
    ctx.fillStyle = engine.feverActive ? 'rgba(255, 216, 77, 0.14)' : 'rgba(0, 240, 255, 0.12)';
    for (let x = FIELD_LEFT + gridSize * 2; x < FIELD_RIGHT; x += gridSize * 2) {
      for (let y = FIELD_TOP + gridSize * 2; y < FIELD_BOTTOM; y += gridSize * 2) {
        ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    }

    // Subtle floating vault motes
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      const pulse = 0.55 + 0.45 * Math.sin(t * 1.8 + m.phase);
      ctx.fillStyle = engine.feverActive
        ? `rgba(255, 216, 77, ${m.alpha * pulse * 1.4})`
        : `rgba(80, 210, 255, ${m.alpha * pulse})`;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Faint cyber scanline texture
    ctx.fillStyle = 'rgba(255, 255, 255, 0.016)';
    for (let y = FIELD_TOP; y < FIELD_BOTTOM; y += 6) {
      ctx.fillRect(FIELD_LEFT, y, FIELD_W, 1);
    }

    // FEVER 印钞狂潮: Iridescent plasma aurora along walls + glowing center watermark
    if (engine.feverActive) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 6.5);
      const shift = Math.sin(t * 2.4) * 90;

      // Left wall plasma aurora
      const leftGrad = ctx.createLinearGradient(FIELD_LEFT, FIELD_TOP + shift, FIELD_LEFT + 54, FIELD_BOTTOM);
      leftGrad.addColorStop(0, `rgba(255, 46, 151, ${0.18 + pulse * 0.1})`);
      leftGrad.addColorStop(0.5, `rgba(255, 216, 77, ${0.14 + pulse * 0.08})`);
      leftGrad.addColorStop(1, 'rgba(0, 240, 255, 0)');
      ctx.fillStyle = leftGrad;
      ctx.fillRect(FIELD_LEFT, FIELD_TOP, 58, FIELD_H);

      // Right wall plasma aurora
      const rightGrad = ctx.createLinearGradient(FIELD_RIGHT, FIELD_TOP - shift, FIELD_RIGHT - 54, FIELD_BOTTOM);
      rightGrad.addColorStop(0, `rgba(0, 240, 255, ${0.18 + pulse * 0.1})`);
      rightGrad.addColorStop(0.5, `rgba(255, 46, 151, ${0.14 + pulse * 0.08})`);
      rightGrad.addColorStop(1, 'rgba(255, 216, 77, 0)');
      ctx.fillStyle = rightGrad;
      ctx.fillRect(FIELD_RIGHT - 58, FIELD_TOP, 58, FIELD_H);

      // Top plasma crown wash
      const topGrad = ctx.createLinearGradient(0, FIELD_TOP, 0, FIELD_TOP + 80);
      topGrad.addColorStop(0, `rgba(255, 216, 77, ${0.2 + pulse * 0.08})`);
      topGrad.addColorStop(1, 'rgba(255, 216, 77, 0)');
      ctx.fillStyle = topGrad;
      ctx.fillRect(FIELD_LEFT, FIELD_TOP, FIELD_W, 80);

      // Center-back low-opacity glowing FEVER watermark
      const wmAlpha = 0.11 + 0.05 * Math.sin(t * 5.2);
      const cx = FIELD_LEFT + FIELD_W * 0.5;
      const cy = FIELD_TOP + FIELD_H * 0.5;

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 44px ${FONT_NUM}`;
      ctx.fillStyle = `rgba(255, 216, 77, ${wmAlpha})`;
      ctx.fillText(`FEVER ×${engine.feverMultiplier.toFixed(1)}`, cx, cy - 8);

      ctx.font = `800 13px ${FONT_UI}`;
      ctx.fillStyle = `rgba(255, 110, 199, ${wmAlpha * 1.15})`;
      ctx.fillText('印 钞 狂 潮  ·  倍 率 超 频 中', cx, cy + 24);

      // Sleek accent lines flanking watermark
      ctx.strokeStyle = `rgba(255, 216, 77, ${wmAlpha * 0.9})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx - 120, cy - 36);
      ctx.lineTo(cx + 120, cy - 36);
      ctx.moveTo(cx - 95, cy + 40);
      ctx.lineTo(cx + 95, cy + 40);
      ctx.stroke();
      ctx.restore();
    }

    // Danger red floor glow when bricks get within 1-2 rows of DANGER_LINE_Y
    if (dangerLevel >= 1 || dangerProx > 0.48) {
      const intensity =
        dangerLevel >= 3 ? 1 : dangerLevel === 2 ? 0.92 : dangerLevel === 1 ? 0.58 : clamp((dangerProx - 0.48) / 0.52, 0, 0.42);
      const pulseSpeed = dangerLevel >= 2 ? 10.5 : dangerLevel === 1 ? 6.2 : 4.2;
      const pulse = 0.55 + 0.45 * Math.sin(t * pulseSpeed);
      const dg = ctx.createLinearGradient(0, DANGER_LINE_Y - 110, 0, FIELD_BOTTOM);
      dg.addColorStop(0, 'rgba(255, 32, 70, 0)');
      dg.addColorStop(0.58, `rgba(255, 32, 70, ${intensity * 0.2 * pulse})`);
      dg.addColorStop(1, `rgba(255, 24, 60, ${intensity * 0.36 * pulse})`);
      ctx.fillStyle = dg;
      ctx.fillRect(FIELD_LEFT, DANGER_LINE_Y - 110, FIELD_W, FIELD_BOTTOM - (DANGER_LINE_Y - 110));
    }

    ctx.restore();

    // Arena border frame (subtle neon strobe in FEVER)
    roundRectPath(ctx, FIELD_LEFT, FIELD_TOP, FIELD_W, FIELD_H, 12);
    if (engine.feverActive) {
      const strobe = 0.55 + 0.45 * Math.sin(t * 8.5);
      const borderGrad = ctx.createLinearGradient(FIELD_LEFT, FIELD_TOP, FIELD_RIGHT, FIELD_BOTTOM);
      borderGrad.addColorStop(0, `rgba(255, 216, 77, ${0.55 + strobe * 0.35})`);
      borderGrad.addColorStop(0.5, `rgba(255, 46, 151, ${0.55 + strobe * 0.35})`);
      borderGrad.addColorStop(1, `rgba(0, 240, 255, ${0.55 + strobe * 0.35})`);
      ctx.strokeStyle = borderGrad;
      ctx.lineWidth = 2.2;
    } else {
      ctx.strokeStyle = 'rgba(0, 212, 255, 0.24)';
      ctx.lineWidth = 1.5;
    }
    ctx.stroke();

    // Crisp cyber corner brackets framing FIELD_LEFT..FIELD_RIGHT, FIELD_TOP..FIELD_BOTTOM
    const bLen = 16;
    const bColor = engine.feverActive ? '#ffd84d' : '#00f0ff';
    ctx.strokeStyle = bColor;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    // Top-left
    ctx.moveTo(FIELD_LEFT, FIELD_TOP + bLen);
    ctx.lineTo(FIELD_LEFT, FIELD_TOP + 3);
    ctx.lineTo(FIELD_LEFT + bLen, FIELD_TOP + 3);
    // Top-right
    ctx.moveTo(FIELD_RIGHT - bLen, FIELD_TOP + 3);
    ctx.lineTo(FIELD_RIGHT, FIELD_TOP + 3);
    ctx.lineTo(FIELD_RIGHT, FIELD_TOP + bLen);
    // Bottom-left
    ctx.moveTo(FIELD_LEFT, FIELD_BOTTOM - bLen);
    ctx.lineTo(FIELD_LEFT, FIELD_BOTTOM - 3);
    ctx.lineTo(FIELD_LEFT + bLen, FIELD_BOTTOM - 3);
    // Bottom-right
    ctx.moveTo(FIELD_RIGHT - bLen, FIELD_BOTTOM - 3);
    ctx.lineTo(FIELD_RIGHT, FIELD_BOTTOM - 3);
    ctx.lineTo(FIELD_RIGHT, FIELD_BOTTOM - bLen);
    ctx.stroke();
  }

  private drawDangerLine(
    ctx: CanvasRenderingContext2D,
    time: number,
    dangerProx: number,
    dangerLevel: 0 | 1 | 2 | 3,
    rowsLeft: number | null
  ): void {
    const alertBoost = dangerLevel >= 3 ? 1 : dangerLevel === 2 ? 0.95 : dangerLevel === 1 ? 0.62 : 0;
    const effDanger = Math.max(dangerProx, alertBoost);
    const pulseSpeed = dangerLevel >= 2 ? 12.5 : dangerLevel === 1 ? 7.2 : 3.6;
    const pulse = 0.5 + 0.5 * Math.sin(time * pulseSpeed);
    const alpha = clamp(0.56 + effDanger * 0.36 + pulse * (0.14 + alertBoost * 0.22), 0, 1);

    ctx.save();

    // Subtle crimson hazard band directly beneath the line
    const bandH = dangerLevel >= 2 ? 22 : 14;
    const bandGrad = ctx.createLinearGradient(0, DANGER_LINE_Y, 0, DANGER_LINE_Y + bandH);
    bandGrad.addColorStop(0, `rgba(255, 36, 74, ${0.14 + alertBoost * 0.22 * (0.6 + 0.4 * pulse)})`);
    bandGrad.addColorStop(1, 'rgba(255, 36, 74, 0)');
    ctx.fillStyle = bandGrad;
    ctx.fillRect(FIELD_LEFT + 2, DANGER_LINE_Y, FIELD_W - 4, bandH);

    // Wide outer crimson laser bloom
    ctx.strokeStyle = `rgba(255, 32, 72, ${(0.28 + alertBoost * 0.32) * (0.72 + 0.28 * pulse)})`;
    ctx.lineWidth = 7 + alertBoost * 6;
    ctx.beginPath();
    ctx.moveTo(FIELD_LEFT + 6, DANGER_LINE_Y);
    ctx.lineTo(FIELD_RIGHT - 6, DANGER_LINE_Y);
    ctx.stroke();

    // Crisp animated dashed crimson laser beam
    ctx.strokeStyle = dangerLevel >= 2 ? `rgba(255, 92, 118, ${alpha})` : `rgba(255, 56, 92, ${alpha})`;
    ctx.lineWidth = 2.1 + alertBoost * 1.1;
    ctx.setLineDash([10, 6]);
    ctx.lineDashOffset = -time * (22 + alertBoost * 52);
    ctx.beginPath();
    ctx.moveTo(FIELD_LEFT + 6, DANGER_LINE_Y);
    ctx.lineTo(FIELD_RIGHT - 6, DANGER_LINE_Y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Endcap laser emitter chevrons on left & right walls
    ctx.fillStyle = `rgba(255, 62, 102, ${alpha})`;
    ctx.beginPath();
    ctx.moveTo(FIELD_LEFT + 2, DANGER_LINE_Y - 5);
    ctx.lineTo(FIELD_LEFT + 10, DANGER_LINE_Y);
    ctx.lineTo(FIELD_LEFT + 2, DANGER_LINE_Y + 5);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(FIELD_RIGHT - 2, DANGER_LINE_Y - 5);
    ctx.lineTo(FIELD_RIGHT - 10, DANGER_LINE_Y);
    ctx.lineTo(FIELD_RIGHT - 2, DANGER_LINE_Y + 5);
    ctx.closePath();
    ctx.fill();

    // High-contrast warning pill badge: DANGER LINE / 危险红线
    const labelText =
      dangerLevel >= 3
        ? '⚠ DANGER LINE · 防线失守!'
        : dangerLevel === 2
          ? `⚠ 危险警报 · 距红线 ${Math.max(1, rowsLeft ?? 1)} 格!`
          : dangerLevel === 1
            ? '⚠ DANGER LINE · 距红线 2 格'
            : 'DANGER LINE · 危险红线';

    ctx.font = `800 10px ${FONT_UI}`;
    const textW = ctx.measureText(labelText).width;
    const pillW = textW + 16;
    const pillH = 17;
    const pillX = FIELD_RIGHT - 12 - pillW;
    const pillY = DANGER_LINE_Y + 4;

    roundRectPath(ctx, pillX, pillY, pillW, pillH, 8.5);
    ctx.fillStyle =
      dangerLevel >= 2
        ? `rgba(110, 10, 28, ${0.86 + pulse * 0.14})`
        : dangerLevel === 1
          ? 'rgba(72, 10, 24, 0.88)'
          : 'rgba(38, 9, 20, 0.84)';
    ctx.fill();

    ctx.strokeStyle =
      dangerLevel >= 2
        ? `rgba(255, 96, 126, ${0.75 + pulse * 0.25})`
        : `rgba(255, 58, 94, ${0.55 + alertBoost * 0.35})`;
    ctx.lineWidth = dangerLevel >= 2 ? 1.5 : 1.1;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = dangerLevel >= 2 ? '#ffe3e9' : '#ff9cb0';
    ctx.fillText(labelText, pillX + pillW * 0.5, pillY + pillH * 0.5 + 0.4);
    ctx.restore();
  }

  private drawBuildZoneHighlight(ctx: CanvasRenderingContext2D, time: number): void {
    const x = GADGET_MIN_X - 24;
    const y = GADGET_MIN_Y - 20;
    const w = GADGET_MAX_X - GADGET_MIN_X + 48;
    const h = GADGET_MAX_Y - GADGET_MIN_Y + 40;
    const pulse = 0.55 + 0.45 * Math.sin(time * 5);

    ctx.save();
    roundRectPath(ctx, x, y, w, h, 10);
    ctx.fillStyle = `rgba(0, 240, 255, ${0.035 + pulse * 0.02})`;
    ctx.fill();

    ctx.strokeStyle = `rgba(0, 240, 255, ${0.28 + pulse * 0.22})`;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([7, 5]);
    ctx.lineDashOffset = -time * 24;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = `600 10px ${FONT_UI}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(130, 242, 255, 0.78)';
    ctx.fillText('机关布置区 · 自由拖放搭建刷球通道', FIELD_LEFT + FIELD_W * 0.5, y + 6);
    ctx.restore();
  }

  // --- High-Contrast Beveled Neon Bricks ---

  private drawBrick(ctx: CanvasRenderingContext2D, brick: Brick, time: number): void {
    const cx = brick.x + brick.w * 0.5 + brick.shakeX;
    const cy = brick.y + brick.h * 0.5 + brick.shakeY;

    // Pop-in spawn scale
    const s = brick.spawnAnim < 1 ? 0.72 + 0.28 * this.easeOutBack(clamp(brick.spawnAnim, 0, 1)) : 1;

    ctx.save();
    ctx.translate(cx, cy);
    if (s !== 1) ctx.scale(s, s);
    ctx.translate(-brick.w * 0.5, -brick.h * 0.5);

    if (brick.kind === 'vault') {
      this.drawVaultBrick(ctx, brick, time);
    } else if (brick.kind === 'armor') {
      this.drawArmorBrick(ctx, brick);
    } else if (
      brick.kind === 'tri_tl' ||
      brick.kind === 'tri_tr' ||
      brick.kind === 'tri_bl' ||
      brick.kind === 'tri_br'
    ) {
      this.drawTriangleBrick(ctx, brick);
    } else {
      this.drawRectBrick(ctx, brick);
    }

    // Energy shield barrier overlay for shielded bricks
    if (brick.shield > 0) {
      this.drawBrickShieldOverlay(ctx, brick, time);
    }

    // Pulsing red danger alarm overlay when brick is within 1-2 rows of DANGER_LINE_Y (or breached)
    const rowsToDanger = DANGER_BREACH_ROW - brick.row;
    if (rowsToDanger <= 2 || brick.targetY + brick.h >= DANGER_LINE_Y) {
      const isBreached = rowsToDanger <= 0 || brick.targetY + brick.h >= DANGER_LINE_Y;
      const isCritical = rowsToDanger <= 1;
      const pulse = 0.5 + 0.5 * Math.sin(time * (isCritical ? 13 : 7.5) + brick.col * 0.7);
      const redFillAlpha = isBreached ? 0.36 + pulse * 0.22 : isCritical ? 0.22 + pulse * 0.22 : 0.1 + pulse * 0.12;
      const redStrokeAlpha = isCritical ? 0.72 + pulse * 0.28 : 0.45 + pulse * 0.35;

      roundRectPath(ctx, 0.5, 0.5, brick.w - 1, brick.h - 1, 7);
      ctx.fillStyle = `rgba(255, 28, 68, ${redFillAlpha})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(255, 72, 108, ${redStrokeAlpha})`;
      ctx.lineWidth = isCritical ? 2.6 : 1.9;
      ctx.stroke();

      if (isCritical) {
        // Flashing red '!' hazard pip on top-right corner
        const bx = brick.w - 9;
        const by = 9;
        ctx.fillStyle = `rgba(255, 36, 74, ${0.82 + pulse * 0.18})`;
        ctx.beginPath();
        ctx.arc(bx, by, 6.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = `900 9.5px ${FONT_NUM}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#ffffff';
        ctx.fillText('!', bx, by + 0.5);
      }
    }

    ctx.restore();
  }

  private drawBrickShieldOverlay(ctx: CanvasRenderingContext2D, brick: Brick, time: number): void {
    const { w, h, shield } = brick;
    const shimmer = 0.65 + 0.35 * Math.sin(time * 6 + brick.id);

    ctx.save();
    roundRectPath(ctx, 1.5, 1.5, w - 3, h - 3, 7);
    ctx.strokeStyle = `rgba(80, 246, 255, ${0.75 + shimmer * 0.22})`;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    roundRectPath(ctx, 2, 2, w - 4, h - 4, 6);
    ctx.fillStyle = `rgba(0, 232, 255, ${0.12 + shimmer * 0.08})`;
    ctx.fill();

    // Small cyan shield badge in top-left corner showing remaining shield hits
    const pillW = shield > 1 ? 22 : 16;
    roundRectPath(ctx, 4, 4, pillW, 13, 6.5);
    ctx.fillStyle = 'rgba(4, 24, 44, 0.92)';
    ctx.fill();
    ctx.strokeStyle = '#58f7ff';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.font = `900 8.5px ${FONT_NUM}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#9cfaff';
    ctx.fillText(shield > 1 ? `🛡${shield}` : '🛡', 4 + pillW * 0.5, 10.8);
    ctx.restore();
  }

  private drawRectBrick(ctx: CanvasRenderingContext2D, brick: Brick): void {
    const { w, h } = brick;
    const pal = getBrickPalette(brick.hp);

    // Dark glassy inner fill
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, pal.fillTop);
    grad.addColorStop(1, pal.fillBot);

    roundRectPath(ctx, 0.5, 0.5, w - 1, h - 1, 7);
    ctx.fillStyle = grad;
    ctx.fill();

    // Top specular glass sheen
    ctx.save();
    roundRectPath(ctx, 2, 2, w - 4, h - 4, 5);
    ctx.clip();
    const sheen = ctx.createLinearGradient(0, 0, 0, h * 0.5);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, h * 0.46);

    // Subtle bottom HP progress bar
    if (brick.maxHp > 0 && brick.hp < brick.maxHp) {
      const ratio = clamp(brick.hp / brick.maxHp, 0, 1);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.fillRect(4, h - 5.5, w - 8, 2.5);
      ctx.fillStyle = pal.border;
      ctx.fillRect(4, h - 5.5, (w - 8) * ratio, 2.5);
    }
    ctx.restore();

    // Outer neon border + inner bevel highlight
    roundRectPath(ctx, 1, 1, w - 2, h - 2, 7);
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = 2;
    ctx.stroke();

    roundRectPath(ctx, 2.5, 2.5, w - 5, h - 5, 5.5);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Hit flash overlay
    if (brick.flashTimer > 0.01) {
      roundRectPath(ctx, 0.5, 0.5, w - 1, h - 1, 7);
      ctx.fillStyle = `rgba(255, 255, 255, ${clamp(brick.flashTimer, 0, 1) * 0.72})`;
      ctx.fill();
    }

    // Crisp bold centered HP label
    this.drawBrickHpText(ctx, formatHp(brick.hp), w * 0.5, h * 0.5, pal.text, w >= 52 ? 15 : 13.5);
  }

  private drawTriangleBrick(ctx: CanvasRenderingContext2D, brick: Brick): void {
    const { w, h, kind } = brick;
    const pal = getBrickPalette(brick.hp);

    let p0: [number, number];
    let p1: [number, number];
    let p2: [number, number];
    let tx: number;
    let ty: number;

    switch (kind) {
      case 'tri_tl':
        p0 = [1.5, 1.5];
        p1 = [w - 1.5, 1.5];
        p2 = [1.5, h - 1.5];
        tx = w * 0.33;
        ty = h * 0.36;
        break;
      case 'tri_tr':
        p0 = [1.5, 1.5];
        p1 = [w - 1.5, 1.5];
        p2 = [w - 1.5, h - 1.5];
        tx = w * 0.67;
        ty = h * 0.36;
        break;
      case 'tri_bl':
        p0 = [1.5, 1.5];
        p1 = [1.5, h - 1.5];
        p2 = [w - 1.5, h - 1.5];
        tx = w * 0.33;
        ty = h * 0.66;
        break;
      default: // tri_br
        p0 = [w - 1.5, 1.5];
        p1 = [w - 1.5, h - 1.5];
        p2 = [1.5, h - 1.5];
        tx = w * 0.67;
        ty = h * 0.66;
        break;
    }

    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, pal.fillTop);
    grad.addColorStop(1, pal.fillBot);

    ctx.beginPath();
    ctx.moveTo(p0[0], p0[1]);
    ctx.lineTo(p1[0], p1[1]);
    ctx.lineTo(p2[0], p2[1]);
    ctx.closePath();

    ctx.fillStyle = grad;
    ctx.fill();

    // Specular edge sheen
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(0, 0, w, h * 0.38);
    ctx.restore();

    ctx.strokeStyle = pal.border;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    if (brick.flashTimer > 0.01) {
      ctx.fillStyle = `rgba(255, 255, 255, ${clamp(brick.flashTimer, 0, 1) * 0.72})`;
      ctx.fill();
    }

    this.drawBrickHpText(ctx, formatHp(brick.hp), tx, ty, pal.text, 12.5);
  }

  private drawArmorBrick(ctx: CanvasRenderingContext2D, brick: Brick): void {
    const { w, h } = brick;
    const ch = 7;

    const traceChamfer = (inset: number): void => {
      const i = inset;
      ctx.beginPath();
      ctx.moveTo(i + ch, i);
      ctx.lineTo(w - i - ch, i);
      ctx.lineTo(w - i, i + ch);
      ctx.lineTo(w - i, h - i - ch);
      ctx.lineTo(w - i - ch, h - i);
      ctx.lineTo(i + ch, h - i);
      ctx.lineTo(i, h - i - ch);
      ctx.lineTo(i, i + ch);
      ctx.closePath();
    };

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#2a3e54');
    grad.addColorStop(0.5, '#19283a');
    grad.addColorStop(1, '#0f1926');

    traceChamfer(0.5);
    ctx.fillStyle = grad;
    ctx.fill();

    // Diagonal hazard hatching inside plate
    ctx.save();
    traceChamfer(2);
    ctx.clip();
    ctx.strokeStyle = 'rgba(148, 210, 255, 0.11)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = -h; x < w + h; x += 11) {
      ctx.moveTo(x, h);
      ctx.lineTo(x + h, 0);
    }
    ctx.stroke();

    // Top metallic bevel light
    ctx.fillStyle = 'rgba(200, 238, 255, 0.16)';
    ctx.fillRect(0, 0, w, 6);
    ctx.restore();

    // Bright metallic slate-cyan border
    traceChamfer(1);
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 2.1;
    ctx.stroke();

    traceChamfer(3);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // Small crisp vector shield icon on top-left corner
    ctx.save();
    ctx.translate(10, 10);
    ctx.fillStyle = '#bae6fd';
    ctx.beginPath();
    ctx.moveTo(0, -4.5);
    ctx.lineTo(4, -2.8);
    ctx.lineTo(3.4, 1.8);
    ctx.lineTo(0, 4.8);
    ctx.lineTo(-3.4, 1.8);
    ctx.lineTo(-4, -2.8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    if (brick.flashTimer > 0.01) {
      traceChamfer(0.5);
      ctx.fillStyle = `rgba(255, 255, 255, ${clamp(brick.flashTimer, 0, 1) * 0.72})`;
      ctx.fill();
    }

    this.drawBrickHpText(ctx, formatHp(brick.hp), w * 0.54, h * 0.54, '#f0f9ff', 14.5);
  }

  private drawVaultBrick(ctx: CanvasRenderingContext2D, brick: Brick, time: number): void {
    const { w, h } = brick;

    // Opulent dark vault interior
    const fillGrad = ctx.createLinearGradient(0, 0, w, h);
    fillGrad.addColorStop(0, '#3a2807');
    fillGrad.addColorStop(0.5, '#211504');
    fillGrad.addColorStop(1, '#120b02');

    roundRectPath(ctx, 0.5, 0.5, w - 1, h - 1, 8);
    ctx.fillStyle = fillGrad;
    ctx.fill();

    ctx.save();
    roundRectPath(ctx, 2, 2, w - 4, h - 4, 6);
    ctx.clip();

    // Inner vault door architectural frame lines
    ctx.strokeStyle = 'rgba(255, 216, 77, 0.25)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(6, 5, w - 12, h - 10);

    // Side locking bolt notches
    ctx.fillStyle = 'rgba(255, 200, 60, 0.45)';
    ctx.fillRect(3, 10, 4, 5);
    ctx.fillRect(3, h - 15, 4, 5);
    ctx.fillRect(w - 7, 10, 4, 5);
    ctx.fillRect(w - 7, h - 15, 4, 5);

    // Subtle '$' watermark flanking left/right
    ctx.font = `900 24px ${FONT_NUM}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255, 216, 77, 0.16)';
    ctx.fillText('$', 18, h * 0.52);
    ctx.fillText('$', w - 18, h * 0.52);

    // Animated sparkling shimmer sweep
    const sweepPos = ((time * 0.65 + brick.id * 0.23) % 1.8) - 0.4;
    const sx = sweepPos * (w + 60) - 30;
    const shimmerGrad = ctx.createLinearGradient(sx - 20, 0, sx + 20, h);
    shimmerGrad.addColorStop(0, 'rgba(255, 245, 190, 0)');
    shimmerGrad.addColorStop(0.5, 'rgba(255, 245, 190, 0.28)');
    shimmerGrad.addColorStop(1, 'rgba(255, 245, 190, 0)');
    ctx.fillStyle = shimmerGrad;
    ctx.fillRect(0, 0, w, h);

    // Bottom HP bar
    if (brick.maxHp > 0 && brick.hp < brick.maxHp) {
      const ratio = clamp(brick.hp / brick.maxHp, 0, 1);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fillRect(8, h - 6, w - 16, 3);
      ctx.fillStyle = '#ffd84d';
      ctx.fillRect(8, h - 6, (w - 16) * ratio, 3);
    }
    ctx.restore();

    // Metallic gold border gradient
    const borderGrad = ctx.createLinearGradient(0, 0, w, h);
    borderGrad.addColorStop(0, '#fff2a6');
    borderGrad.addColorStop(0.45, '#ffd84d');
    borderGrad.addColorStop(1, '#ff991f');

    roundRectPath(ctx, 1.2, 1.2, w - 2.4, h - 2.4, 8);
    ctx.strokeStyle = borderGrad;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    if (brick.flashTimer > 0.01) {
      roundRectPath(ctx, 0.5, 0.5, w - 1, h - 1, 8);
      ctx.fillStyle = `rgba(255, 252, 230, ${clamp(brick.flashTimer, 0, 1) * 0.78})`;
      ctx.fill();
    }

    this.drawBrickHpText(ctx, formatHp(brick.hp), w * 0.5, h * 0.5, '#fff7cc', 18);
  }

  private drawBrickHpText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    color: string,
    fontSize: number
  ): void {
    ctx.font = `800 ${fontSize}px ${FONT_NUM}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillText(text, x, y + 1.2);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  // --- Kinetic Recharge Link Tethers ---

  private drawKineticLinks(ctx: CanvasRenderingContext2D, gadgets: Gadget[], time: number): void {
    const maxD2 = 110 * 110;
    ctx.save();
    for (let i = 0; i < gadgets.length; i++) {
      const src = gadgets[i];
      if (src.kind !== 'bumper' && src.kind !== 'turbo') continue;

      let best: Gadget | null = null;
      let bestD2 = maxD2;
      for (let j = 0; j < gadgets.length; j++) {
        const dst = gadgets[j];
        if (dst.kind !== 'gate_x2' && dst.kind !== 'gate_x3' && dst.kind !== 'prism') continue;
        const dx = dst.x - src.x;
        const dy = dst.y - src.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = dst;
        }
      }
      if (!best) continue;

      const color = src.kind === 'turbo' ? 'rgba(0, 255, 157, 0.48)' : 'rgba(255, 154, 60, 0.48)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 5]);
      ctx.lineDashOffset = -time * 28;
      ctx.beginPath();
      ctx.moveTo(src.x, src.y);
      ctx.lineTo(best.x, best.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  // --- Holographic Gadgets ---

  private drawGadget(
    ctx: CanvasRenderingContext2D,
    g: Gadget,
    time: number,
    isAiming: boolean,
    isSelected: boolean,
    isDragging: boolean,
    isLockedTarget: boolean
  ): void {
    const meta = GADGET_META[g.kind];
    const pulse = clamp(g.pulse, 0, 1);

    // Subtle dotted grab-ring during aiming so players immediately know gadgets are draggable
    if (isAiming) {
      const grabR =
        g.kind === 'gate_x2' || g.kind === 'gate_x3' || g.kind === 'turbo'
          ? Math.max(g.halfW + 10, 32)
          : Math.max(g.radius + 10, 26);

      ctx.save();
      ctx.translate(g.x, g.y);

      if (isSelected || isDragging) {
        // Luminous selection halo
        const haloPulse = 0.75 + 0.25 * Math.sin(time * 7);
        ctx.strokeStyle = isDragging
          ? 'rgba(255, 224, 102, 0.92)'
          : `rgba(0, 240, 255, ${0.65 * haloPulse})`;
        ctx.lineWidth = isDragging ? 2.4 : 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, grabR + (isDragging ? 4 : 2), 0, Math.PI * 2);
        ctx.stroke();

        // 4 corner reticles
        const r = grabR + 6;
        const tick = 7;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        const corners: Array<[number, number]> = [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1]
        ];
        for (const [sx, sy] of corners) {
          ctx.beginPath();
          ctx.moveTo(sx * r, sy * (r - tick));
          ctx.lineTo(sx * r, sy * r);
          ctx.lineTo(sx * (r - tick), sy * r);
          ctx.stroke();
        }
      } else {
        ctx.strokeStyle = 'rgba(180, 232, 255, 0.2)';
        ctx.lineWidth = 1.1;
        ctx.setLineDash([3, 5]);
        ctx.beginPath();
        ctx.arc(0, 0, grabR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    // Target lock glow when aiming straight through a multiplier gate
    if (isLockedTarget) {
      ctx.save();
      ctx.translate(g.x, g.y);
      const lockPulse = 0.55 + 0.45 * Math.sin(time * 12);
      ctx.strokeStyle = `rgba(255, 216, 77, ${0.55 + lockPulse * 0.4})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(g.halfW + 12, g.radius + 14), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    switch (g.kind) {
      case 'gate_x2':
      case 'gate_x3':
        this.drawMultiplierGate(ctx, g, time, pulse);
        break;
      case 'turbo':
        this.drawTurboPad(ctx, g, time, pulse);
        break;
      case 'prism':
        this.drawPrism(ctx, g, time, pulse);
        break;
      case 'bumper':
        this.drawBumper(ctx, g, time, pulse);
        break;
      case 'bomb':
        this.drawBombCore(ctx, g, time, pulse);
        break;
      case 'magnet':
        this.drawMagnetRing(ctx, g, time, pulse);
        break;
    }

    // Floating selection / drag instruction tag
    if (isAiming && (isSelected || isDragging)) {
      const label = meta.rotatable ? '拖动调位 · 点击旋转' : '拖动调位';
      const offsetY =
        g.kind === 'gate_x2' || g.kind === 'gate_x3' || g.kind === 'turbo'
          ? Math.max(g.halfH, 16) + 26
          : g.radius + 24;
      const tagY = Math.max(FIELD_TOP + 18, g.y - offsetY);
      this.drawFloatingPill(ctx, g.x, tagY, label, isDragging ? '#ffd84d' : '#00f0ff');
    }
  }

  private drawMultiplierGate(ctx: CanvasRenderingContext2D, g: Gadget, time: number, pulse: number): void {
    const isTriple = g.kind === 'gate_x3';
    const isOverloaded = g.splitsLeft <= 0;
    const isLow = !isOverloaded && g.splitsLeft <= 3;
    const hw = Math.max(26, g.halfW);
    const accent = isOverloaded ? '#ff5c5c' : isLow ? '#ffb84d' : isTriple ? '#ff2e97' : '#00f0ff';
    const softAccent = isOverloaded
      ? 'rgba(255, 72, 72, 0.16)'
      : isTriple
        ? 'rgba(255, 46, 151, 0.24)'
        : 'rgba(0, 240, 255, 0.24)';

    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.rotate(g.angle);

    // Translucent plasma field band between emitter posts
    const bandH = isOverloaded ? 8 : 12 + pulse * 6;
    const bandGrad = ctx.createLinearGradient(0, -bandH * 0.5, 0, bandH * 0.5);
    bandGrad.addColorStop(0, 'rgba(255,255,255,0)');
    bandGrad.addColorStop(0.5, softAccent);
    bandGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = bandGrad;
    ctx.fillRect(-hw + 4, -bandH * 0.5, (hw - 4) * 2, bandH);

    // Dual animated energy plasma filaments (dim dashed line when overloaded)
    if (isOverloaded) {
      ctx.strokeStyle = 'rgba(255, 92, 92, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(-hw + 6, 0);
      ctx.lineTo(hw - 6, 0);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      for (let strand = 0; strand < 2; strand++) {
        ctx.beginPath();
        const freq = strand === 0 ? 0.14 : 0.21;
        const amp = (strand === 0 ? 3.2 : 2.1) + pulse * 2.5;
        const dir = strand === 0 ? 1 : -1;
        for (let x = -hw + 5; x <= hw - 5; x += 5) {
          const y = Math.sin(x * freq + time * 11 * dir + strand * 2) * amp;
          if (x === -hw + 5) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = strand === 0 ? accent : 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = strand === 0 ? 2.4 + pulse * 1.4 : 1.1;
        ctx.stroke();
      }
    }

    // Dual glowing emitter posts at -hw and +hw
    const postXs = [-hw, hw];
    for (const px of postXs) {
      const pGrad = ctx.createRadialGradient(px, 0, 1, px, 0, 13 + pulse * 4);
      pGrad.addColorStop(0, isOverloaded ? '#ffd0d0' : '#ffffff');
      pGrad.addColorStop(0.38, accent);
      pGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = pGrad;
      ctx.beginPath();
      ctx.arc(px, 0, 13 + pulse * 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#0c162c';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, 0, 6.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isOverloaded ? '#ff8f8f' : '#ffffff';
      ctx.beginPath();
      ctx.arc(px, 0, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Center rotated pill badge with explicit multiplier
    const badgeText = isOverloaded ? '过载休眠' : isTriple ? '×3' : '×2';
    const badgeW = isOverloaded ? 54 : 34;
    const badgeH = 19;
    roundRectPath(ctx, -badgeW * 0.5, -badgeH * 0.5, badgeW, badgeH, 9.5);
    ctx.fillStyle = isOverloaded ? 'rgba(54, 10, 16, 0.94)' : 'rgba(8, 15, 34, 0.92)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.6 + pulse * 0.8;
    ctx.stroke();

    ctx.font = `900 ${isOverloaded ? 9.5 : 12.5}px ${FONT_NUM}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isOverloaded ? '#ff9ea8' : '#ffffff';
    ctx.fillText(badgeText, 0, 0.5);

    // Remaining-splits charge bar + crisp numeric readout (e.g. 10/10 -> 0/10)
    const barW = Math.min(hw * 1.25, 52);
    const barH = 3.6;
    const barY = 12.5;
    const ratio = g.splitsMax > 0 ? clamp(g.splitsLeft / g.splitsMax, 0, 1) : 0;

    roundRectPath(ctx, -barW * 0.5, barY, barW, barH, 1.8);
    ctx.fillStyle = 'rgba(8, 14, 28, 0.9)';
    ctx.fill();

    if (!isOverloaded && ratio > 0) {
      roundRectPath(ctx, -barW * 0.5, barY, Math.max(3, barW * ratio), barH, 1.8);
      ctx.fillStyle = accent;
      ctx.fill();
    }

    // Explicit remaining split count pill right under bar
    const countLabel = isOverloaded ? `0/${g.splitsMax}` : `${g.splitsLeft}/${g.splitsMax}`;
    ctx.font = `800 9px ${FONT_NUM}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.fillText(countLabel, 0, barY + 5.5);
    ctx.fillStyle = isOverloaded ? '#ff7d8a' : isLow ? '#ffd275' : '#ccf8ff';
    ctx.fillText(countLabel, 0, barY + 4.8);

    ctx.restore();
  }

  private drawTurboPad(ctx: CanvasRenderingContext2D, g: Gadget, time: number, pulse: number): void {
    const hw = Math.max(28, g.halfW);
    const hh = Math.max(11, g.halfH + 3);

    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.rotate(g.angle);

    // Subtle upward thrust glow along local -Y (exact launch direction: (sin(angle), -cos(angle)))
    const jetGrad = ctx.createLinearGradient(0, hh, 0, -hh - 16);
    jetGrad.addColorStop(0, 'rgba(0, 255, 157, 0.04)');
    jetGrad.addColorStop(0.55, `rgba(0, 255, 157, ${0.22 + pulse * 0.2})`);
    jetGrad.addColorStop(1, 'rgba(0, 255, 157, 0)');
    ctx.fillStyle = jetGrad;
    ctx.fillRect(-hw * 0.85, -hh - 16, hw * 1.7, hh * 2 + 16);

    // Outer booster pad frame
    roundRectPath(ctx, -hw, -hh, hw * 2, hh * 2, 6);
    const padGrad = ctx.createLinearGradient(0, hh, 0, -hh);
    padGrad.addColorStop(0, 'rgba(4, 30, 24, 0.92)');
    padGrad.addColorStop(0.55, 'rgba(7, 56, 40, 0.94)');
    padGrad.addColorStop(1, 'rgba(0, 255, 157, 0.34)');
    ctx.fillStyle = padGrad;
    ctx.fill();

    ctx.strokeStyle = pulse > 0.1 ? '#c8ffea' : '#00ff9d';
    ctx.lineWidth = 1.9 + pulse * 1.2;
    ctx.stroke();

    // 3 columns of animated scrolling neon chevrons pointing along local -Y (launch direction)
    ctx.save();
    roundRectPath(ctx, -hw + 2, -hh + 2, hw * 2 - 4, hh * 2 - 4, 4);
    ctx.clip();

    const scrollPeriod = hh * 1.15;
    const scroll = (time * 42) % scrollPeriod;
    const colOffsets = [-hw * 0.56, 0, hw * 0.56];
    const chevHalfW = 7.5;
    const chevTipH = 4.6;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let c = 0; c < colOffsets.length; c++) {
      const cx = colOffsets[c];
      for (let row = -1; row <= 2; row++) {
        const cy = hh + 2 - (row * scrollPeriod + scroll);
        const norm = clamp((hh - cy) / (hh * 2), 0, 1);
        const alpha = Math.sin(norm * Math.PI) * (0.72 + pulse * 0.28);
        if (alpha <= 0.05) continue;

        ctx.strokeStyle = `rgba(0, 255, 157, ${alpha})`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(cx - chevHalfW, cy + chevTipH);
        ctx.lineTo(cx, cy - chevTipH);
        ctx.lineTo(cx + chevHalfW, cy + chevTipH);
        ctx.stroke();

        ctx.strokeStyle = `rgba(232, 255, 246, ${alpha * 0.8})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    }
    ctx.restore();

    // Forward directional apex indicator pointing strictly along local -Y
    ctx.fillStyle = '#00ff9d';
    ctx.beginPath();
    ctx.moveTo(0, -hh - 6.5);
    ctx.lineTo(-6, -hh + 0.5);
    ctx.lineTo(6, -hh + 0.5);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  private drawPrism(ctx: CanvasRenderingContext2D, g: Gadget, time: number, pulse: number): void {
    const r = Math.max(15, g.radius);
    const isOverdrive = g.splitsLeft <= 0;
    const scale = 1 + pulse * 0.16;

    ctx.save();
    ctx.translate(g.x, g.y);

    // Ambient refraction halo
    const halo = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 1.65);
    halo.addColorStop(0, isOverdrive ? 'rgba(255, 216, 77, 0.36)' : 'rgba(180, 124, 255, 0.38)');
    halo.addColorStop(1, 'rgba(180, 124, 255, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.65, 0, Math.PI * 2);
    ctx.fill();

    // Rotating faceted crystal diamond
    ctx.save();
    ctx.rotate(time * 0.75 + pulse * 0.35);
    ctx.scale(scale, scale);

    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.86, 0);
    ctx.lineTo(0, r);
    ctx.lineTo(-r * 0.86, 0);
    ctx.closePath();

    const bodyGrad = ctx.createLinearGradient(-r, -r, r, r);
    bodyGrad.addColorStop(0, isOverdrive ? '#4a3309' : '#2d1854');
    bodyGrad.addColorStop(0.5, '#131632');
    bodyGrad.addColorStop(1, '#30103a');
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    ctx.strokeStyle = isOverdrive ? '#ffd84d' : '#c69bff';
    ctx.lineWidth = 2.1;
    ctx.stroke();

    // Bright cyan & magenta inner refraction lines
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = '#00f0ff';
    ctx.beginPath();
    ctx.moveTo(0, -r + 3);
    ctx.lineTo(-r * 0.36, 0);
    ctx.lineTo(0, r - 3);
    ctx.stroke();

    ctx.strokeStyle = '#ff2e97';
    ctx.beginPath();
    ctx.moveTo(0, -r + 3);
    ctx.lineTo(r * 0.36, 0);
    ctx.lineTo(0, r - 3);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-r * 0.75, 0);
    ctx.lineTo(r * 0.75, 0);
    ctx.stroke();

    // Center star glint
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 3.2 + pulse * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Mini split bar + numeric remaining splits underneath
    const barW = 34;
    const barY = r + 6;
    const ratio = g.splitsMax > 0 ? clamp(g.splitsLeft / g.splitsMax, 0, 1) : 0;
    roundRectPath(ctx, -barW * 0.5, barY, barW, 3.2, 1.6);
    ctx.fillStyle = 'rgba(10, 14, 28, 0.9)';
    ctx.fill();
    if (!isOverdrive && ratio > 0) {
      roundRectPath(ctx, -barW * 0.5, barY, Math.max(2, barW * ratio), 3.2, 1.6);
      ctx.fillStyle = '#b47cff';
      ctx.fill();
    }

    ctx.font = `800 8.5px ${FONT_NUM}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = isOverdrive ? '#ff7d8a' : '#e0c6ff';
    ctx.fillText(isOverdrive ? '过载' : `${g.splitsLeft}/${g.splitsMax}`, 0, barY + 4.5);

    ctx.restore();
  }

  private drawBumper(ctx: CanvasRenderingContext2D, g: Gadget, time: number, pulse: number): void {
    const r = Math.max(15, g.radius);
    const scale = 1 + pulse * 0.18;

    ctx.save();
    ctx.translate(g.x, g.y);

    // Expanding neon shock ring on pulse
    if (pulse > 0.02) {
      const expandR = r + (1 - pulse) * 18;
      ctx.strokeStyle = `rgba(255, 160, 60, ${pulse * 0.85})`;
      ctx.lineWidth = 2.6 * pulse + 0.8;
      ctx.beginPath();
      ctx.arc(0, 0, expandR, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.scale(scale, scale);

    // Outer ambient glow
    const glow = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r * 1.5);
    glow.addColorStop(0, 'rgba(255, 138, 42, 0.45)');
    glow.addColorStop(1, 'rgba(255, 138, 42, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.5, 0, Math.PI * 2);
    ctx.fill();

    // Base mushroom cap body
    const capGrad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, 2, 0, 0, r);
    capGrad.addColorStop(0, '#ffe399');
    capGrad.addColorStop(0.45, '#ff8a2a');
    capGrad.addColorStop(0.82, '#5a1e06');
    capGrad.addColorStop(1, '#260b02');
    ctx.fillStyle = capGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Outer neon bumper ring
    ctx.strokeStyle = pulse > 0.2 ? '#fff4cc' : '#ff9f43';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Inner concentric ring + spoke ticks
    ctx.strokeStyle = 'rgba(255, 232, 166, 0.72)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
    ctx.stroke();

    const spokes = 6;
    const rot = time * 0.9;
    ctx.strokeStyle = 'rgba(255, 210, 120, 0.55)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < spokes; i++) {
      const a = rot + (i * Math.PI * 2) / spokes;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r * 0.66, Math.sin(a) * r * 0.66);
      ctx.lineTo(Math.cos(a) * r * 0.92, Math.sin(a) * r * 0.92);
      ctx.stroke();
    }

    // Bright center dome
    ctx.fillStyle = '#fff3cf';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawBombCore(ctx: CanvasRenderingContext2D, g: Gadget, time: number, pulse: number): void {
    const r = Math.max(15, g.radius);
    const maxSegs = Math.max(1, g.chargeMax || 4);
    const filled = clamp(g.charge, 0, maxSegs);
    const nearDetonate = filled >= maxSegs - 1;
    const corePulse = 0.5 + 0.5 * Math.sin(time * (nearDetonate ? 14 : 5.5));

    ctx.save();
    ctx.translate(g.x, g.y);

    // Crimson plasma aura
    const aura = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 1.75);
    aura.addColorStop(0, `rgba(255, 59, 92, ${0.42 + corePulse * 0.22})`);
    aura.addColorStop(1, 'rgba(255, 59, 92, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.75, 0, Math.PI * 2);
    ctx.fill();

    // Dark bomb housing
    const bodyGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 0.86);
    bodyGrad.addColorStop(0, nearDetonate ? '#ffd84d' : '#ff6984');
    bodyGrad.addColorStop(0.5, '#6e0d24');
    bodyGrad.addColorStop(1, '#1d050c');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.86 + pulse * 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#ff3b5c';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Segmented circular charge arcs (4 arcs filling up to detonation)
    const arcR = r + 4;
    const gap = 0.18;
    const segSpan = (Math.PI * 2) / maxSegs - gap;
    ctx.lineCap = 'round';

    for (let i = 0; i < maxSegs; i++) {
      const startA = -Math.PI * 0.5 + i * ((Math.PI * 2) / maxSegs) + gap * 0.5;
      const endA = startA + segSpan;
      const isCharged = i < filled;

      ctx.beginPath();
      ctx.arc(0, 0, arcR, startA, endA);
      ctx.strokeStyle = isCharged
        ? nearDetonate
          ? '#ffd84d'
          : '#ff4b6e'
        : 'rgba(255, 90, 120, 0.22)';
      ctx.lineWidth = isCharged ? 3.4 : 2.2;
      ctx.stroke();
    }

    // Center pulsing plasma core & remaining charge counter
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 11px ${FONT_NUM}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${filled}/${maxSegs}`, 0, 0.5);

    ctx.restore();
  }

  private drawMagnetRing(ctx: CanvasRenderingContext2D, g: Gadget, time: number, pulse: number): void {
    const r = Math.max(16, g.radius);

    ctx.save();
    ctx.translate(g.x, g.y);

    // Subtle gravitational vortex field
    const fieldGrad = ctx.createRadialGradient(0, 0, 4, 0, 0, r * 1.9);
    fieldGrad.addColorStop(0, 'rgba(108, 125, 255, 0.26)');
    fieldGrad.addColorStop(0.6, 'rgba(0, 240, 255, 0.08)');
    fieldGrad.addColorStop(1, 'rgba(108, 125, 255, 0)');
    ctx.fillStyle = fieldGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.9, 0, Math.PI * 2);
    ctx.fill();

    // Outer rotating dashed orbital ring
    ctx.save();
    ctx.rotate(time * 1.4);
    ctx.strokeStyle = '#7e8eff';
    ctx.lineWidth = 2.0 + pulse * 1.0;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, r + pulse * 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 3 inward swirl arrows along outer ring
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      const ax = Math.cos(a) * (r + 1);
      const ay = Math.sin(a) * (r + 1);
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(a + Math.PI * 0.72);
      ctx.fillStyle = '#a8b5ff';
      ctx.beginPath();
      ctx.moveTo(4.5, 0);
      ctx.lineTo(-3, -3.2);
      ctx.lineTo(-1.5, 0);
      ctx.lineTo(-3, 3.2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    // Inner counter-rotating dashed orbital ring
    ctx.save();
    ctx.rotate(-time * 2.1);
    ctx.strokeStyle = '#00f0ff';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.64, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Center glowing magnetic core
    ctx.fillStyle = '#141c44';
    ctx.strokeStyle = '#9aa8ff';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#e8f0ff';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.14, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawFloatingPill(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    text: string,
    accent: string
  ): void {
    ctx.save();
    ctx.font = `700 10.5px ${FONT_UI}`;
    const textW = ctx.measureText(text).width;
    const w = textW + 18;
    const h = 22;
    const clampedX = clamp(x, FIELD_LEFT + w * 0.5 + 8, FIELD_RIGHT - w * 0.5 - 8);

    roundRectPath(ctx, clampedX - w * 0.5, y - h * 0.5, w, h, 11);
    ctx.fillStyle = 'rgba(7, 13, 30, 0.92)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f2faff';
    ctx.fillText(text, clampedX, y + 0.5);
    ctx.restore();
  }

  // --- Zero-Tutorial First Shot Cue ---

  private drawFirstShotCue(ctx: CanvasRenderingContext2D, engine: RenderableEngine): void {
    // Point from launcher straight through the Wave 1 ×2 gate
    const gate =
      engine.gadgets.find((g) => g.kind === 'gate_x2' || g.kind === 'gate_x3') ??
      engine.gadgets[0] ??
      null;
    const gx = gate ? gate.x : LOGICAL_W * 0.5;
    const gy = gate ? gate.y : 440;

    const dx = gx - engine.launcherX;
    const dy = gy - LAUNCHER_Y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;

    // Extend slightly beyond gate toward bricks
    const endX = gx + ux * 115;
    const endY = Math.max(FIELD_TOP + 36, gy + uy * 115);

    const pulse = 0.55 + 0.45 * Math.sin(engine.time * 4.5);

    ctx.save();
    // Subtle glowing dashed arc/line
    ctx.strokeStyle = `rgba(0, 240, 255, ${0.32 + pulse * 0.3})`;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([7, 7]);
    ctx.lineDashOffset = -engine.time * 44;
    ctx.beginPath();
    ctx.moveTo(engine.launcherX, LAUNCHER_Y - 18);
    ctx.lineTo(endX, endY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Animated traveling luminous beads along path
    for (let i = 0; i < 3; i++) {
      const f = (engine.time * 0.65 + i / 3) % 1;
      const bx = engine.launcherX + (endX - engine.launcherX) * f;
      const by = LAUNCHER_Y - 18 + (endY - (LAUNCHER_Y - 18)) * f;
      const alpha = Math.sin(f * Math.PI) * 0.9;
      ctx.fillStyle = `rgba(255, 224, 102, ${alpha})`;
      ctx.beginPath();
      ctx.arc(bx, by, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Clean floating pill prompt
    const pillY = clamp((LAUNCHER_Y + gy) * 0.5 + 18, FIELD_TOP + 120, DANGER_LINE_Y - 26);
    const pillX = clamp((engine.launcherX + gx) * 0.5, FIELD_LEFT + 115, FIELD_RIGHT - 115);
    this.drawFloatingPill(ctx, pillX, pillY, '按住拖动瞄准 · 穿 ×2 门裂变', '#00f0ff');
    ctx.restore();
  }

  // --- Aim Trajectory Laser ---

  private drawAimPreview(ctx: CanvasRenderingContext2D, preview: AimPreview, time: number): void {
    const pts = preview.points;
    if (pts.length < 2) return;

    const hitsGate = preview.targetGateId !== undefined;
    const primaryColor = hitsGate ? '#ffd84d' : '#00f0ff';
    const glowColor = hitsGate ? 'rgba(255, 216, 77, 0.28)' : 'rgba(0, 240, 255, 0.24)';

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Soft laser glow underlay for primary segment
    ctx.strokeStyle = glowColor;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.stroke();

    // Crisp marching-ants primary ray
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([9, 6]);
    ctx.lineDashOffset = -time * 75;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.stroke();

    // Reflection ray(s) with smooth alpha fade
    if (pts.length >= 3) {
      for (let i = 1; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const segGrad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
        segGrad.addColorStop(0, hitsGate ? 'rgba(255, 216, 77, 0.78)' : 'rgba(0, 240, 255, 0.72)');
        segGrad.addColorStop(1, 'rgba(0, 240, 255, 0.05)');
        ctx.strokeStyle = segGrad;
        ctx.lineWidth = 1.9;
        ctx.setLineDash([6, 6]);
        ctx.lineDashOffset = -time * 75;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);

    // Bright target reticle at first bounce point
    const hit = pts[1];
    const rPulse = 1 + 0.16 * Math.sin(time * 11);

    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(hit.x, hit.y, 7.5 * rPulse, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(hit.x, hit.y, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Tiny normal reflection tick if provided
    if (preview.hitNormal) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(hit.x, hit.y);
      ctx.lineTo(hit.x + preview.hitNormal.x * 13, hit.y + preview.hitNormal.y * 13);
      ctx.stroke();
    }

    ctx.restore();
  }

  // --- Launcher Cyber Rail Turret ---

  private drawLauncher(ctx: CanvasRenderingContext2D, engine: RenderableEngine, aimState: AimRenderState): void {
    const x = engine.launcherX;
    const y = LAUNCHER_Y;
    const aimAngle = aimState.active ? aimState.angle : -Math.PI * 0.5;
    const accent = engine.feverActive ? '#ffd84d' : '#00f0ff';

    ctx.save();

    // Horizontal cyber rail track
    const railY = y + 8;
    const railGrad = ctx.createLinearGradient(FIELD_LEFT + 16, 0, FIELD_RIGHT - 16, 0);
    railGrad.addColorStop(0, 'rgba(0, 240, 255, 0.05)');
    railGrad.addColorStop(0.5, 'rgba(0, 240, 255, 0.28)');
    railGrad.addColorStop(1, 'rgba(0, 240, 255, 0.05)');
    ctx.strokeStyle = railGrad;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(FIELD_LEFT + 18, railY);
    ctx.lineTo(FIELD_RIGHT - 18, railY);
    ctx.stroke();

    // Ambient reactor glow beneath turret
    const halo = ctx.createRadialGradient(x, y, 2, x, y, 30);
    halo.addColorStop(0, engine.feverActive ? 'rgba(255, 216, 77, 0.42)' : 'rgba(0, 240, 255, 0.36)');
    halo.addColorStop(1, 'rgba(0, 240, 255, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, 30, 0, Math.PI * 2);
    ctx.fill();

    // Directional railgun barrel
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(aimAngle);

    // Dual neon rail guides
    ctx.fillStyle = '#0d1a35';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.6;
    roundRectPath(ctx, -2, -6.5, 26, 13, 4);
    ctx.fill();
    ctx.stroke();

    // Inner glowing energy channel
    ctx.fillStyle = accent;
    ctx.fillRect(6, -2, 16, 4);

    // Muzzle spark tip
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(23.5, 0, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Turret armored chassis
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#0b142a';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-18, 9);
    ctx.lineTo(-13, -7);
    ctx.lineTo(13, -7);
    ctx.lineTo(18, 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Glowing reactor core
    const corePulse = 0.78 + 0.22 * Math.sin(engine.time * 6);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(0, 1, 5.2 * corePulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 1, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Crisp remaining balls pill badge
    const displayCount =
      engine.phase === 'firing' ? engine.queuedBalls : engine.totalLaunchBalls;
    if (displayCount > 0 || engine.phase !== 'firing') {
      const badgeText = `×${displayCount}`;
      const bx = clamp(x + 36, FIELD_LEFT + 34, FIELD_RIGHT - 34);
      const by = y + 3;
      const bw = Math.max(36, badgeText.length * 8 + 14);
      const bh = 18;

      roundRectPath(ctx, bx - bw * 0.5, by - bh * 0.5, bw, bh, 9);
      ctx.fillStyle = 'rgba(7, 14, 32, 0.92)';
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.font = `800 11px ${FONT_NUM}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f2fbff';
      ctx.fillText(badgeText, bx, by + 0.5);
    }

    ctx.restore();
  }

  // --- Balls & Tapered Neon Trails (300 balls @ 60fps) ---

  private drawBalls(ctx: CanvasRenderingContext2D, balls: Ball[]): void {
    if (balls.length === 0) return;

    const halfSprite = BALL_SPRITE_LOGICAL_SIZE * 0.5;
    const denseMode = balls.length > 140;

    // Pass 1: Tapered Neon Ball Trails
    ctx.lineCap = 'round';
    for (let i = 0; i < balls.length; i++) {
      const ball = balls[i];
      if (!ball.alive) continue;
      const trail = ball.trail;
      const len = trail.length;
      if (len < 2) continue;

      const maxSegs = ball.isOverdrive || ball.isLaser ? 7 : denseMode ? 3 : 5;
      const startIdx = Math.max(0, len - maxSegs - 1);
      const segCount = len - 1 - startIdx;
      if (segCount <= 0) continue;

      const trailRgb = this.getBallTrailRgb(ball);
      const baseAlpha = ball.isOverdrive || ball.isLaser ? 0.62 : 0.42;

      for (let j = startIdx; j < len - 1; j++) {
        const t = (j - startIdx + 1) / segCount; // 0..1 toward head
        const p0 = trail[j];
        const p1 = trail[j + 1];
        ctx.strokeStyle = `rgba(${trailRgb}, ${(t * t * baseAlpha).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.1, ball.radius * (0.35 + t * 1.15));
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    // Pass 2: Blit Pre-rendered Offscreen Glowing Sprites
    for (let i = 0; i < balls.length; i++) {
      const ball = balls[i];
      if (!ball.alive) continue;

      const variant = this.getBallSpriteVariant(ball);
      const sprite = this.ballSprites[variant];
      const scale = ball.isOverdrive ? 1.16 : ball.isLaser ? 1.14 : 1.0;
      const drawSize = BALL_SPRITE_LOGICAL_SIZE * scale;
      const offset = halfSprite * scale;

      ctx.drawImage(sprite, ball.x - offset, ball.y - offset, drawSize, drawSize);

      // Subtle shield ring if granted by magnet ring
      if (ball.shieldBounce > 0) {
        ctx.strokeStyle = 'rgba(130, 148, 255, 0.82)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(ball.x, ball.y, ball.radius + 3.2, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  private getBallSpriteVariant(ball: Ball): BallSpriteVariant {
    if (ball.isLaser) return 'laser';
    if (ball.isOverdrive) return 'gold';
    const h = ((ball.hue % 360) + 360) % 360;
    if (h >= 275 || h < 20) return 'magenta';
    if (h >= 20 && h <= 78) return 'gold';
    if (h >= 115 && h <= 168) return 'emerald';
    return 'cyan';
  }

  private getBallTrailRgb(ball: Ball): string {
    if (ball.isLaser) return '120, 250, 255';
    if (ball.isOverdrive) return '255, 216, 77';
    const h = ((ball.hue % 360) + 360) % 360;
    if (h >= 275 || h < 20) return '255, 46, 151';
    if (h >= 20 && h <= 78) return '255, 216, 77';
    if (h >= 115 && h <= 168) return '0, 255, 157';
    return '0, 240, 255';
  }

  // --- FX Simulation & Drawing ---

  private updateFx(dt: number, feverActive: boolean): void {
    // Decay shake & flash
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 20);
    this.feverFlash = Math.max(0, this.feverFlash - dt * 2.4);
    this.dangerFlash = Math.max(0, this.dangerFlash - dt * 1.9);

    // Update ambient motes
    const moteSpeed = feverActive ? 2.2 : 1.0;
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      m.y += m.vy * moteSpeed * dt;
      if (m.y < FIELD_TOP - 4) {
        m.y = FIELD_BOTTOM + 4;
        m.x = FIELD_LEFT + Math.random() * FIELD_W;
      }
    }

    // Update particles (in-place compact)
    let pWrite = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      if (p.shape === 'bill') {
        p.vx += Math.sin(this.internalTime * 6 + p.rotation) * 28 * dt;
        p.vx *= 0.985;
      } else {
        p.vx *= 0.96;
        p.vy *= 0.96;
      }
      p.rotation += p.vRot * dt;
      p.alpha = clamp(p.life / p.maxLife, 0, 1);
      this.particles[pWrite++] = p;
    }
    this.particles.length = pWrite;

    // Update shockwaves
    let sWrite = 0;
    for (let i = 0; i < this.shockwaves.length; i++) {
      const s = this.shockwaves[i];
      s.radius += (s.maxRadius - s.radius) * Math.min(1, dt * 13) + dt * 45;
      s.alpha -= dt * 3.0;
      if (s.alpha <= 0.02 || s.radius >= s.maxRadius) continue;
      this.shockwaves[sWrite++] = s;
    }
    this.shockwaves.length = sWrite;

    // Update airstrike beams
    let bWrite = 0;
    for (let i = 0; i < this.airstrikeBeams.length; i++) {
      const b = this.airstrikeBeams[i];
      b.life -= dt;
      if (b.life <= 0) continue;
      this.airstrikeBeams[bWrite++] = b;
    }
    this.airstrikeBeams.length = bWrite;

    // Update floating texts
    let tWrite = 0;
    for (let i = 0; i < this.floatingTexts.length; i++) {
      const ft = this.floatingTexts[i];
      ft.life -= dt;
      if (ft.life <= 0) continue;
      ft.y += ft.vy * dt;
      ft.vy *= 0.95;
      this.floatingTexts[tWrite++] = ft;
    }
    this.floatingTexts.length = tWrite;
  }

  private drawAirstrikeBeams(ctx: CanvasRenderingContext2D): void {
    if (this.airstrikeBeams.length === 0) return;

    ctx.save();
    roundRectPath(ctx, FIELD_LEFT, FIELD_TOP, FIELD_W, FIELD_H, 12);
    ctx.clip();

    for (let i = 0; i < this.airstrikeBeams.length; i++) {
      const b = this.airstrikeBeams[i];
      const ratio = clamp(b.life / b.maxLife, 0, 1);
      const curW = b.width * (0.45 + 0.55 * ratio);

      const grad = ctx.createLinearGradient(b.x - curW * 0.5, 0, b.x + curW * 0.5, 0);
      grad.addColorStop(0, 'rgba(255, 79, 216, 0)');
      grad.addColorStop(0.25, `rgba(255, 79, 216, ${0.42 * ratio})`);
      grad.addColorStop(0.5, `rgba(255, 255, 255, ${0.95 * ratio})`);
      grad.addColorStop(0.75, `rgba(0, 240, 255, ${0.42 * ratio})`);
      grad.addColorStop(1, 'rgba(0, 240, 255, 0)');

      ctx.fillStyle = grad;
      ctx.fillRect(b.x - curW * 0.5, FIELD_TOP, curW, FIELD_H);
    }

    ctx.restore();
  }

  private drawShockwaves(ctx: CanvasRenderingContext2D): void {
    if (this.shockwaves.length === 0) return;

    ctx.save();
    for (let i = 0; i < this.shockwaves.length; i++) {
      const s = this.shockwaves[i];
      ctx.globalAlpha = clamp(s.alpha, 0, 1);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(1, s.lineWidth * s.alpha);
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    if (this.particles.length === 0) return;

    ctx.save();
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      ctx.globalAlpha = p.alpha;

      if (p.shape === 'spark') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1.2, p.size * 0.55);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.028, p.y - p.vy * 0.028);
        ctx.stroke();
      } else if (p.shape === 'bill') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        const bw = p.size * 1.75;
        const bh = p.size;
        ctx.fillStyle = '#0f3d28';
        ctx.strokeStyle = '#4bffa5';
        ctx.lineWidth = 1.2;
        ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);
        ctx.strokeRect(-bw * 0.5, -bh * 0.5, bw, bh);

        ctx.fillStyle = '#ffe066';
        ctx.font = `900 ${Math.max(8, p.size * 0.85)}px ${FONT_NUM}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('$', 0, 0.5);
        ctx.restore();
      } else if (p.shape === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * 0.5, -p.size * 0.5, p.size, p.size);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  private drawFloatingTexts(ctx: CanvasRenderingContext2D): void {
    if (this.floatingTexts.length === 0) return;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < this.floatingTexts.length; i++) {
      const ft = this.floatingTexts[i];
      const progress = 1 - clamp(ft.life / ft.maxLife, 0, 1);
      const pop = progress < 0.16 ? 0.72 + (progress / 0.16) * 0.38 : 1.1 - progress * 0.15;
      const alpha = progress > 0.65 ? clamp((1 - progress) / 0.35, 0, 1) : 1;

      ctx.globalAlpha = alpha;
      const fontSize = Math.round(13.5 * ft.scale * pop);
      ctx.font = `900 ${fontSize}px ${FONT_NUM}`;

      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fillText(ft.text, ft.x, ft.y + 1.5);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }

    ctx.restore();
  }

  // --- Spawners ---

  private pushParticle(p: Particle): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push(p);
  }

  private spawnSparks(
    x: number,
    y: number,
    color: string,
    count: number,
    minSpeed: number,
    maxSpeed: number,
    life: number
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = minSpeed + Math.random() * (maxSpeed - minSpeed);
      const maxLife = life * (0.75 + Math.random() * 0.5);
      this.pushParticle({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 2.2 + Math.random() * 1.8,
        color,
        alpha: 1,
        life: maxLife,
        maxLife,
        gravity: 160,
        shape: 'spark',
        rotation: 0,
        vRot: 0
      });
    }
  }

  private spawnShards(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 75 + Math.random() * 210;
      const maxLife = 0.32 + Math.random() * 0.28;
      this.pushParticle({
        x: x + (Math.random() - 0.5) * 14,
        y: y + (Math.random() - 0.5) * 10,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 35,
        size: 3.5 + Math.random() * 4.2,
        color: i % 3 === 0 ? '#ffffff' : color,
        alpha: 1,
        life: maxLife,
        maxLife,
        gravity: 340,
        shape: 'square',
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 12
      });
    }
  }

  private spawnBills(x: number, y: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const maxLife = 0.85 + Math.random() * 0.55;
      this.pushParticle({
        x: x + (Math.random() - 0.5) * 44,
        y: y + (Math.random() - 0.5) * 24,
        vx: (Math.random() - 0.5) * 95,
        vy: -(55 + Math.random() * 115),
        size: 8.5 + Math.random() * 3,
        color: '#4bffa5',
        alpha: 1,
        life: maxLife,
        maxLife,
        gravity: 125,
        shape: 'bill',
        rotation: (Math.random() - 0.5) * 0.7,
        vRot: (Math.random() - 0.5) * 4.5
      });
    }
  }

  private spawnShockwave(x: number, y: number, maxRadius: number, color: string, lineWidth: number): void {
    if (this.shockwaves.length >= MAX_SHOCKWAVES) {
      this.shockwaves.shift();
    }
    this.shockwaves.push({
      x,
      y,
      radius: 6,
      maxRadius,
      color,
      alpha: 0.92,
      lineWidth
    });
  }

  private spawnText(
    x: number,
    y: number,
    text: string,
    color: string,
    scale: number,
    duration: number
  ): void {
    if (this.floatingTexts.length >= MAX_FLOATING_TEXTS) {
      this.floatingTexts.shift();
    }
    this.floatingTexts.push({
      x: clamp(x, FIELD_LEFT + 44, FIELD_RIGHT - 44),
      y: clamp(y, FIELD_TOP + 24, FIELD_BOTTOM - 24),
      vy: -44,
      text,
      color,
      scale,
      life: duration,
      maxLife: duration
    });
  }

  private addShake(amount: number): void {
    this.shakeIntensity = Math.min(MAX_SHAKE_PX, Math.max(this.shakeIntensity, amount));
  }

  private easeOutBack(t: number): number {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }
}
