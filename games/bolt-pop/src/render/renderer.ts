import {
  getBoxHolePos,
  getBoxRect,
  getDockHolePos,
  getQueuePreviewPos,
  SCREW_RADIUS,
} from '../layout';
import { PALETTE, STEEL_STYLE } from '../levels/palette';
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  LAYOUT,
  type CollectorBox,
  type ElectricArcEffect,
  type FloatingCallout,
  type FlyingScrew,
  type GameEvent,
  type GameSnapshot,
  type RuntimePlate,
  type RuntimeScrew,
  type ScrewColor,
  type ShockwaveRing,
  type Vec2,
  type WireLinkVisual,
} from '../types';
import { ParticleSystem } from './particles';

interface ScrewDrawOptions {
  radius?: number;
  clickable?: boolean;
  occluded?: boolean;
  isFrozen?: boolean;
  freezeCount?: number;
  wireLocked?: boolean;
  hasWire?: boolean;
  kind?: 'normal' | 'frozen' | 'bomb';
  bombCountdown?: number;
  bombMax?: number;
  thawFlash?: number;
  unlockFlash?: number;
  time?: number;
  phase?: number;
  shadowScale?: number;
  elevated?: boolean;
}

export class GameRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly particles = new ParticleSystem();

  // Viewport transform (CSS pixels -> logical 450x800)
  private cssWidth = CANVAS_WIDTH;
  private cssHeight = CANVAS_HEIGHT;
  private dpr = 1;
  private viewScale = 1;
  private offsetX = 0;
  private offsetY = 0;

  // Offscreen texture caches for 60fps rendering
  private walnutCache: HTMLCanvasElement | null = null;
  private carbonCache: HTMLCanvasElement | null = null;
  private frostedPattern: CanvasPattern | null = null;
  private brushedSteelPattern: CanvasPattern | null = null;
  private patternsInitialized = false;
  private lastLevelKey = '';
  private lastPhase = '';

  // Title backdrop showcase spark positions
  private readonly titleMotes: Array<{
    x: number;
    y: number;
    r: number;
    speed: number;
    phase: number;
    color: string;
  }>;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to initialize 2D canvas context');
    }
    this.ctx = ctx;

    this.titleMotes = Array.from({ length: 24 }, (_, i) => ({
      x: (i * 53 + 29) % CANVAS_WIDTH,
      y: (i * 79 + 41) % CANVAS_HEIGHT,
      r: 1.4 + (i % 4) * 0.75,
      speed: 12 + (i % 5) * 6,
      phase: i * 0.9,
      color: i % 3 === 0 ? '#ffe082' : i % 3 === 1 ? '#8cf0ff' : '#ff9eb5',
    }));

    this.resize();
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width > 1 ? rect.width : CANVAS_WIDTH;
    const h = rect.height > 1 ? rect.height : CANVAS_HEIGHT;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);

    this.cssWidth = w;
    this.cssHeight = h;
    this.dpr = dpr;

    const targetW = Math.max(1, Math.round(w * dpr));
    const targetH = Math.max(1, Math.round(h * dpr));
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const scale = Math.min(w / CANVAS_WIDTH, h / CANVAS_HEIGHT);
    this.viewScale = scale;
    this.offsetX = (w - CANVAS_WIDTH * scale) * 0.5;
    this.offsetY = (h - CANVAS_HEIGHT * scale) * 0.5;
  }

  public screenToLogical(clientX: number, clientY: number): Vec2 {
    this.syncViewportIfNeeded();
    const rect = this.canvas.getBoundingClientRect();
    const cssX = clientX - rect.left;
    const cssY = clientY - rect.top;
    return {
      x: (cssX - this.offsetX) / this.viewScale,
      y: (cssY - this.offsetY) / this.viewScale,
    };
  }

  public handleEvent(event: GameEvent): void {
    switch (event.type) {
      case 'screw_unscrew':
        if (event.x !== undefined && event.y !== undefined && event.color) {
          this.particles.spawnUnscrewSparks(event.x, event.y, event.color);
        }
        break;
      case 'screw_land_box':
        if (event.x !== undefined && event.y !== undefined && event.color) {
          this.particles.spawnUnscrewSparks(event.x, event.y, event.color);
        }
        break;
      case 'box_clear': {
        let bx = event.x;
        let by = event.y;
        if ((bx === undefined || by === undefined) && event.slotIndex !== undefined) {
          const rect = getBoxRect(event.slotIndex);
          bx = rect.x + rect.w * 0.5;
          by = rect.y + rect.h * 0.5;
        }
        if (bx !== undefined && by !== undefined && event.color) {
          this.particles.spawnBoxClear(bx, by, event.color);
        }
        break;
      }
      case 'ice_shatter':
        if (event.x !== undefined && event.y !== undefined) {
          this.particles.spawnIceShatter(event.x, event.y);
        }
        break;
      case 'bomb_defuse':
        if (event.x !== undefined && event.y !== undefined) {
          this.particles.spawnBoxClear(event.x, event.y, 'emerald');
        }
        break;
      case 'wire_sever':
        if (event.x !== undefined && event.y !== undefined) {
          this.particles.spawnUnscrewSparks(event.x, event.y, 'cyan');
        }
        if (event.x2 !== undefined && event.y2 !== undefined) {
          this.particles.spawnUnscrewSparks(event.x2, event.y2, 'amber');
        }
        break;
      case 'bomb_chain':
        if (event.x !== undefined && event.y !== undefined) {
          this.particles.spawnBombChain(event.x, event.y);
        }
        break;
      case 'plate_drop':
        if (event.x !== undefined && event.y !== undefined) {
          this.particles.spawnPlateDust(event.x, event.y, Boolean(event.heavy));
        }
        break;
      case 'level_win':
        this.particles.spawnWinCelebration();
        break;
      case 'level_lose':
        if (event.reason === 'bomb_exploded') {
          this.particles.spawnBombExplosion(event.x ?? 225, event.y ?? 450);
        } else {
          this.particles.spawnDockAlert(event.x ?? 225, event.y ?? LAYOUT.dockY);
        }
        break;
      default:
        break;
    }
  }

  /** Animated polished showcase backdrop rendered behind the translucent title card. */
  public renderTitleBackdrop(time: number): void {
    this.syncViewportIfNeeded();
    this.ensurePatterns();

    const ctx = this.ctx;
    ctx.save();
    this.beginLogicalFrame(ctx, 'walnut', 0, 0);

    // Subtle decorative empty sockets across the workshop backboard
    const ambientHoles: Vec2[] = [
      { x: 82, y: 292 },
      { x: 368, y: 292 },
      { x: 96, y: 638 },
      { x: 356, y: 638 },
      { x: 225, y: 470 },
    ];
    for (const h of ambientHoles) {
      this.drawEmptyBoardSocket(ctx, h.x, h.y);
    }

    // 3 gently swaying translucent frosted acrylic plates + 1 brushed heavy steel plate
    const sway1 = Math.sin(time * 0.85) * 0.045;
    const sway2 = Math.sin(time * 0.72 + 1.4) * 0.05;
    const sway3 = Math.cos(time * 0.65 + 0.6) * 0.042;
    const sway4 = Math.sin(time * 0.9 + 2.5) * 0.035;

    const rubyPlate: RuntimePlate = {
      id: 'title-ruby',
      tint: 'red',
      material: 'acrylic',
      shape: 'shield',
      zLayer: 1,
      width: 190,
      height: 120,
      localVertices: [
        { x: -92, y: -56 },
        { x: 92, y: -56 },
        { x: 92, y: 20 },
        { x: 0, y: 64 },
        { x: -92, y: 20 },
      ],
      localHoles: [
        { x: -56, y: -26 },
        { x: 56, y: -26 },
      ],
      x: 132,
      y: 150 + Math.sin(time * 0.9) * 3,
      angle: -0.16 + sway1,
      worldVertices: [],
      screwIds: [],
      status: 'pinned',
      fallAge: 0,
      impactFlash: 0,
      highlightFlash: 0,
      highlightShake: 0,
      pivotScrewId: null,
      targetSwingAngle: null,
    };

    const cyanPlate: RuntimePlate = {
      id: 'title-cyan',
      tint: 'cyan',
      material: 'acrylic',
      shape: 'hex',
      zLayer: 2,
      width: 196,
      height: 118,
      localVertices: [
        { x: -72, y: -56 },
        { x: 72, y: -56 },
        { x: 100, y: 0 },
        { x: 72, y: 56 },
        { x: -72, y: 56 },
        { x: -100, y: 0 },
      ],
      localHoles: [
        { x: -50, y: 0 },
        { x: 50, y: 0 },
      ],
      x: 318,
      y: 184 + Math.cos(time * 0.8) * 3,
      angle: 0.14 + sway2,
      worldVertices: [],
      screwIds: [],
      status: 'pinned',
      fallAge: 0,
      impactFlash: 0,
      highlightFlash: 0,
      highlightShake: 0,
      pivotScrewId: null,
      targetSwingAngle: null,
    };

    const amberPlate: RuntimePlate = {
      id: 'title-amber',
      tint: 'amber',
      material: 'acrylic',
      shape: 'bar',
      zLayer: 2,
      width: 246,
      height: 78,
      localVertices: [
        { x: -122, y: -38 },
        { x: 122, y: -38 },
        { x: 122, y: 38 },
        { x: -122, y: 38 },
      ],
      localHoles: [
        { x: -84, y: 0 },
        { x: 84, y: 0 },
      ],
      x: 224,
      y: 716 + Math.sin(time * 0.75 + 1.1) * 3,
      angle: -0.05 + sway3,
      worldVertices: [],
      screwIds: [],
      status: 'pinned',
      fallAge: 0,
      impactFlash: 0,
      highlightFlash: 0,
      highlightShake: 0,
      pivotScrewId: null,
      targetSwingAngle: null,
    };

    const steelPlate: RuntimePlate = {
      id: 'title-steel',
      tint: 'steel',
      material: 'steel',
      shape: 'rect',
      zLayer: 3,
      width: 218,
      height: 88,
      localVertices: [
        { x: -108, y: -44 },
        { x: 108, y: -44 },
        { x: 108, y: 44 },
        { x: -108, y: 44 },
      ],
      localHoles: [
        { x: -76, y: 0 },
        { x: 76, y: 0 },
      ],
      x: 225,
      y: 88 + Math.sin(time * 0.6 + 2.2) * 2.5,
      angle: 0.04 + sway4,
      worldVertices: [],
      screwIds: [],
      status: 'pinned',
      fallAge: 0,
      impactFlash: 0,
      highlightFlash: 0,
      highlightShake: 0,
      pivotScrewId: null,
      targetSwingAngle: null,
    };

    // Draw lower hidden screws peek-through beneath frosted acrylic
    this.drawScrew(ctx, 198, 428, 'purple', time * 0.2, {
      occluded: true,
      time,
      phase: 1.1,
    });
    this.drawScrew(ctx, 272, 472, 'emerald', -time * 0.15, {
      occluded: true,
      time,
      phase: 2.3,
    });

    // Interleaved title showcase plates & screws
    const plates: Array<{
      plate: RuntimePlate;
      screws: Array<{ color: ScrewColor; frozen?: boolean; bomb?: boolean }>;
    }> = [
      {
        plate: rubyPlate,
        screws: [{ color: 'red' }, { color: 'coral', bomb: true }],
      },
      {
        plate: cyanPlate,
        screws: [{ color: 'cyan', frozen: true }, { color: 'emerald' }],
      },
      {
        plate: amberPlate,
        screws: [{ color: 'amber' }, { color: 'purple' }],
      },
      {
        plate: steelPlate,
        screws: [{ color: 'amber' }, { color: 'red' }],
      },
    ];

    for (const item of plates) {
      this.drawPlate(ctx, item.plate, time, false);
      const cos = Math.cos(item.plate.angle);
      const sin = Math.sin(item.plate.angle);
      item.plate.localHoles.forEach((h, idx) => {
        const wx = item.plate.x + h.x * cos - h.y * sin;
        const wy = item.plate.y + h.x * sin + h.y * cos;
        const spec = item.screws[idx];
        this.drawScrew(ctx, wx, wy, spec.color, idx * 0.7 + Math.sin(time * 0.5 + idx) * 0.25, {
          clickable: !spec.frozen,
          isFrozen: Boolean(spec.frozen),
          kind: spec.bomb ? 'bomb' : spec.frozen ? 'frozen' : 'normal',
          bombCountdown: 5,
          bombMax: 6,
          time,
          phase: idx * 1.3 + item.plate.zLayer,
        });
      });
    }

    // Gentle floating workshop bokeh sparkles
    ctx.save();
    for (const mote of this.titleMotes) {
      const y = (mote.y - time * mote.speed) % (CANVAS_HEIGHT + 40);
      const drawY = y < -20 ? y + CANVAS_HEIGHT + 40 : y;
      const drawX = mote.x + Math.sin(time * 1.1 + mote.phase) * 14;
      const pulse = 0.28 + 0.52 * (0.5 + 0.5 * Math.sin(time * 2.4 + mote.phase));

      ctx.globalAlpha = pulse;
      ctx.fillStyle = mote.color;
      ctx.beginPath();
      ctx.arc(drawX, drawY, mote.r, 0, Math.PI * 2);
      ctx.fill();

      // Tiny star cross glint on brighter motes
      if (mote.r > 2.4) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(drawX - mote.r * 2.1, drawY);
        ctx.lineTo(drawX + mote.r * 2.1, drawY);
        ctx.moveTo(drawX, drawY - mote.r * 2.1);
        ctx.lineTo(drawX, drawY + mote.r * 2.1);
        ctx.stroke();
      }
    }
    ctx.restore();

    ctx.restore();
  }

  /** Main 60fps gameplay renderer. */
  public render(snapshot: GameSnapshot, dt: number): void {
    this.syncViewportIfNeeded();
    this.ensurePatterns();

    const levelKey = `${snapshot.mode}:${snapshot.levelId}:${snapshot.boxesTotal}`;
    if (
      levelKey !== this.lastLevelKey ||
      (snapshot.phase === 'playing' && this.lastPhase !== 'playing')
    ) {
      this.particles.clear();
      this.lastLevelKey = levelKey;
    }
    this.lastPhase = snapshot.phase;

    this.particles.update(dt);

    const ctx = this.ctx;
    ctx.save();

    // Decaying camera screen shake
    let shakeX = 0;
    let shakeY = 0;
    if (snapshot.shakeIntensity > 0.15) {
      const mag = Math.min(16, snapshot.shakeIntensity);
      shakeX = (Math.sin(snapshot.time * 73) * 0.65 + (Math.random() - 0.5) * 0.7) * mag;
      shakeY = (Math.cos(snapshot.time * 61) * 0.65 + (Math.random() - 0.5) * 0.7) * mag;
    }

    this.beginLogicalFrame(ctx, snapshot.theme, shakeX, shakeY);

    // 1. Empty threaded backboard bolt holes (shows where screws were unscrewed)
    for (const s of snapshot.screws) {
      this.drawEmptyBoardSocket(ctx, s.x, s.y);
    }

    // 2. Interleaved depth pass: plates & board screws sorted by zLayer ascending
    let maxZ = 0;
    let topAttachedZ = -1;
    for (const p of snapshot.plates) {
      if (p.zLayer > maxZ) maxZ = p.zLayer;
      if ((p.status === 'pinned' || p.status === 'swinging') && p.zLayer > topAttachedZ) {
        topAttachedZ = p.zLayer;
      }
    }
    for (const s of snapshot.screws) {
      if (s.layer > maxZ) maxZ = s.layer;
    }

    for (let z = 0; z <= maxZ; z++) {
      // Attached plates at zLayer === z
      for (const plate of snapshot.plates) {
        if (plate.status === 'gone' || plate.status === 'falling') continue;
        if (plate.zLayer !== z) continue;
        const isHammerTarget = snapshot.hammerArmed && plate.zLayer === topAttachedZ;
        this.drawPlate(ctx, plate, snapshot.time, isHammerTarget);
      }

      // Board screws at layer === z (drawn ON TOP of plate z, UNDER plates > z)
      for (const screw of snapshot.screws) {
        if (screw.status !== 'board') continue;
        if (screw.layer !== z) continue;
        this.drawBoardScrew(ctx, screw, snapshot.time, snapshot.hammerArmed);
      }
    }

    // 3. Falling plates drawn on top of pinned layers with expanded shadow & motion sheen
    for (const plate of snapshot.plates) {
      if (plate.status !== 'falling') continue;
      this.drawPlate(ctx, plate, snapshot.time, false);
    }

    // 3b. Twin-wire copper conduit links & crackling sever arcs
    if (snapshot.wires.length > 0) {
      this.drawWireLinks(ctx, snapshot.wires, snapshot.time);
    }
    if (snapshot.electricArcs.length > 0) {
      this.drawElectricArcs(ctx, snapshot.electricArcs);
    }

    // 3c. Translucent X-ray countdown glow for occluded ticking bombs so players can plan!
    for (const screw of snapshot.screws) {
      if (screw.status === 'board' && screw.kind === 'bomb' && screw.occluded && screw.bombCountdown > 0) {
        this.drawOccludedBombXray(ctx, screw, snapshot.time);
      }
    }

    // 3d. Solver-driven tactical hint target beacon
    if (snapshot.hintScrewId && snapshot.phase === 'playing') {
      const hintScrew = snapshot.screws.find((s) => s.id === snapshot.hintScrewId && s.status === 'board');
      if (hintScrew) {
        this.drawHintBeacon(ctx, hintScrew, snapshot.time);
      }
    }

    // 4. Hammer-armed targeting reticle overlay for crisp affordance
    if (snapshot.hammerArmed) {
      this.drawHammerOverlay(ctx, snapshot);
    }

    // 5. Collector boxes (top) + right next-box queue preview
    this.drawCollectorArea(ctx, snapshot);

    // 6. Middle 5/6-slot dock bar
    this.drawDockTray(ctx, snapshot);

    // 7. Flying screws arcing smoothly with spinning heads & glowing trails
    for (const flying of snapshot.flyingScrews) {
      this.drawFlyingScrew(ctx, flying, snapshot.time);
    }

    // 8. Shockwave rings
    for (const wave of snapshot.shockwaves) {
      this.drawShockwave(ctx, wave);
    }

    // 9. High-juice particles (ice shards, sparks, confetti, dust)
    this.particles.render(ctx);

    // 10. Floating Chinese callouts
    for (const callout of snapshot.callouts) {
      this.drawCallout(ctx, callout);
    }

    // 11. Urgent danger red border strobe when any active bomb is <= 2 moves OR dock is critically full
    const hasUrgentBomb =
      snapshot.phase === 'playing' &&
      snapshot.screws.some(
        (s) => s.status === 'board' && s.kind === 'bomb' && s.bombCountdown > 0 && s.bombCountdown <= 2
      );
    if (hasUrgentBomb) {
      const strobe = 0.5 + 0.5 * Math.sin(snapshot.time * 18);
      ctx.save();
      const edgeGrad = ctx.createRadialGradient(
        CANVAS_WIDTH * 0.5,
        CANVAS_HEIGHT * 0.5,
        CANVAS_WIDTH * 0.34,
        CANVAS_WIDTH * 0.5,
        CANVAS_HEIGHT * 0.5,
        CANVAS_HEIGHT * 0.62,
      );
      edgeGrad.addColorStop(0, 'rgba(255, 24, 56, 0)');
      edgeGrad.addColorStop(1, `rgba(255, 24, 56, ${0.18 + strobe * 0.24})`);
      ctx.fillStyle = edgeGrad;
      ctx.fillRect(-20, -20, CANVAS_WIDTH + 40, CANVAS_HEIGHT + 40);
      ctx.restore();
    }

    // 12. Brief hitstop / smash / lose screen flash overlay
    if (snapshot.flashAlpha > 0.005) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.65, snapshot.flashAlpha);
      const grad = ctx.createRadialGradient(
        CANVAS_WIDTH * 0.5,
        CANVAS_HEIGHT * 0.5,
        40,
        CANVAS_WIDTH * 0.5,
        CANVAS_HEIGHT * 0.5,
        CANVAS_HEIGHT * 0.65,
      );
      grad.addColorStop(0, snapshot.flashColor || '#ffffff');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(-30, -30, CANVAS_WIDTH + 60, CANVAS_HEIGHT + 60);
      ctx.restore();
    }

    ctx.restore();
  }

  private syncViewportIfNeeded(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    if (
      rect.width > 1 &&
      rect.height > 1 &&
      (Math.abs(rect.width - this.cssWidth) > 0.5 ||
        Math.abs(rect.height - this.cssHeight) > 0.5 ||
        dpr !== this.dpr)
    ) {
      this.resize();
    }
  }

  /**
   * Paints edge-to-edge backboard bleed so tall/wide screens have zero black bars,
   * then applies uniform DPR + logical 450x800 transform + camera shake.
   */
  private beginLogicalFrame(
    ctx: CanvasRenderingContext2D,
    theme: 'walnut' | 'carbon',
    shakeX: number,
    shakeY: number,
  ): void {
    const bgCanvas = this.getBackboardCanvas(theme);

    // Full-canvas bleed background in device pixels
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = theme === 'walnut' ? '#24140d' : '#0e1118';
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    // Subtle full-bleed stretch of outer wood/carbon tone when aspect differs (e.g. 390x844)
    if (this.offsetX > 0.5 || this.offsetY > 0.5) {
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.drawImage(bgCanvas, 0, 0, this.cssWidth, this.cssHeight);
      ctx.restore();
    }

    // Enter logical 450x800 world coordinate system
    ctx.translate(this.offsetX + shakeX * this.viewScale, this.offsetY + shakeY * this.viewScale);
    ctx.scale(this.viewScale, this.viewScale);

    // Crisp logical backboard (includes recessed board tray, 4 brass corner bolts, grid, spotlight)
    ctx.drawImage(bgCanvas, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  }

  // ---------------------------------------------------------------------------
  // Offscreen Texture Caches (Walnut Wood, Carbon Fiber, Frosted Grain, Steel)
  // ---------------------------------------------------------------------------

  private ensurePatterns(): void {
    if (this.patternsInitialized) return;
    this.patternsInitialized = true;

    // 1. Frosted acrylic micro-grain tile (96x96)
    const frostCanvas = document.createElement('canvas');
    frostCanvas.width = 96;
    frostCanvas.height = 96;
    const fCtx = frostCanvas.getContext('2d');
    if (fCtx) {
      let seed = 1337;
      const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
      };
      for (let i = 0; i < 1600; i++) {
        const x = rand() * 96;
        const y = rand() * 96;
        const bright = rand() > 0.45;
        fCtx.fillStyle = bright
          ? `rgba(255,255,255,${0.12 + rand() * 0.25})`
          : `rgba(12,18,28,${0.08 + rand() * 0.16})`;
        fCtx.fillRect(x, y, 1.25, 1.25);
      }
      this.frostedPattern = this.ctx.createPattern(frostCanvas, 'repeat');
    }

    // 2. Brushed steel horizontal hairline streaks tile (128x128)
    const steelCanvas = document.createElement('canvas');
    steelCanvas.width = 128;
    steelCanvas.height = 128;
    const sCtx = steelCanvas.getContext('2d');
    if (sCtx) {
      let seed = 4242;
      const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
      };
      for (let y = 0; y < 128; y++) {
        const alpha = 0.04 + rand() * 0.11;
        sCtx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(8,12,18,${alpha})`;
        sCtx.fillRect(0, y, 128, 1);
      }
      for (let i = 0; i < 90; i++) {
        const x = rand() * 128;
        const y = rand() * 128;
        const w = 18 + rand() * 54;
        sCtx.fillStyle =
          rand() > 0.45 ? 'rgba(235,245,255,0.16)' : 'rgba(10,14,20,0.18)';
        sCtx.fillRect(x, y, w, 1);
      }
      this.brushedSteelPattern = this.ctx.createPattern(steelCanvas, 'repeat');
    }
  }

  private getBackboardCanvas(theme: 'walnut' | 'carbon'): HTMLCanvasElement {
    if (theme === 'walnut') {
      if (!this.walnutCache) {
        this.walnutCache = this.buildBackboardCanvas('walnut');
      }
      return this.walnutCache;
    }
    if (!this.carbonCache) {
      this.carbonCache = this.buildBackboardCanvas('carbon');
    }
    return this.carbonCache;
  }

  private buildBackboardCanvas(theme: 'walnut' | 'carbon'): HTMLCanvasElement {
    const scale = 2; // 900x1600 crisp cached texture
    const off = document.createElement('canvas');
    off.width = CANVAS_WIDTH * scale;
    off.height = CANVAS_HEIGHT * scale;
    const ctx = off.getContext('2d');
    if (!ctx) return off;

    ctx.scale(scale, scale);

    if (theme === 'walnut') {
      this.paintWalnutSurface(ctx);
    } else {
      this.paintCarbonSurface(ctx);
    }

    // Recessed machined board tray bezel + technical grid + 4 brass corner bolts
    this.paintBoardRecess(ctx, theme);

    // Warm or cool overhead studio spotlight vignette
    const spot = ctx.createRadialGradient(
      CANVAS_WIDTH * 0.5,
      CANVAS_HEIGHT * 0.42,
      40,
      CANVAS_WIDTH * 0.5,
      CANVAS_HEIGHT * 0.48,
      CANVAS_HEIGHT * 0.66,
    );
    if (theme === 'walnut') {
      spot.addColorStop(0, 'rgba(255, 222, 175, 0.13)');
      spot.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
      spot.addColorStop(1, 'rgba(8, 4, 2, 0.62)');
    } else {
      spot.addColorStop(0, 'rgba(145, 215, 255, 0.09)');
      spot.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
      spot.addColorStop(1, 'rgba(4, 6, 12, 0.68)');
    }
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    return off;
  }

  private paintWalnutSurface(ctx: CanvasRenderingContext2D): void {
    // Rich warm walnut base gradient
    const base = ctx.createLinearGradient(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    base.addColorStop(0, '#4d2e1d');
    base.addColorStop(0.35, '#5c3823');
    base.addColorStop(0.7, '#3f2416');
    base.addColorStop(1, '#2b170e');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // Handcrafted walnut planks subtle vertical seams
    const plankW = 90;
    for (let x = 0; x < CANVAS_WIDTH; x += plankW) {
      const plankShade = ((x / plankW) % 2 === 0 ? 1 : -1) * 0.04;
      ctx.fillStyle = plankShade > 0 ? 'rgba(255,205,155,0.045)' : 'rgba(15,6,2,0.08)';
      ctx.fillRect(x, 0, plankW, CANVAS_HEIGHT);
      if (x > 0) {
        ctx.fillStyle = 'rgba(18, 8, 3, 0.28)';
        ctx.fillRect(x - 0.5, 0, 1.2, CANVAS_HEIGHT);
        ctx.fillStyle = 'rgba(255, 212, 165, 0.06)';
        ctx.fillRect(x + 0.8, 0, 1, CANVAS_HEIGHT);
      }
    }

    // Organic flowing walnut wood grain fibers
    ctx.save();
    for (let i = 0; i < 95; i++) {
      const baseX = (i / 95) * CANVAS_WIDTH;
      const freq = 0.008 + (i % 7) * 0.0022;
      const amp = 4 + (i % 5) * 3.2;
      const phase = i * 0.63;
      const dark = i % 3 !== 0;

      ctx.strokeStyle = dark
        ? `rgba(26, 12, 5, ${0.14 + (i % 4) * 0.045})`
        : `rgba(148, 96, 56, ${0.11 + (i % 3) * 0.04})`;
      ctx.lineWidth = 0.8 + (i % 4) * 0.65;
      ctx.beginPath();
      for (let y = 0; y <= CANVAS_HEIGHT; y += 16) {
        const wave =
          Math.sin(y * freq + phase) * amp + Math.cos(y * freq * 0.45 - phase) * (amp * 0.4);
        const px = baseX + wave;
        if (y === 0) ctx.moveTo(px, y);
        else ctx.lineTo(px, y);
      }
      ctx.stroke();
    }

    // Subtle organic wood knots
    const knots = [
      { x: 96, y: 170, rx: 14, ry: 42 },
      { x: 358, y: 540, rx: 16, ry: 48 },
      { x: 145, y: 695, rx: 11, ry: 32 },
    ];
    for (const k of knots) {
      for (let r = 1; r <= 4; r++) {
        ctx.strokeStyle = `rgba(24, 11, 4, ${0.16 - r * 0.03})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(k.x, k.y, k.rx * (r * 0.36), k.ry * (r * 0.36), 0.08, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private paintCarbonSurface(ctx: CanvasRenderingContext2D): void {
    // Sleek dark tactical base
    const base = ctx.createLinearGradient(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    base.addColorStop(0, '#181e29');
    base.addColorStop(0.5, '#121721');
    base.addColorStop(1, '#0c0f16');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // Procedural 2x2 diagonal twill carbon-fiber weave pattern
    const tile = document.createElement('canvas');
    tile.width = 12;
    tile.height = 12;
    const tCtx = tile.getContext('2d');
    if (tCtx) {
      tCtx.fillStyle = '#11151e';
      tCtx.fillRect(0, 0, 12, 12);

      // Horizontal weft cells
      const drawWeft = (x: number, y: number) => {
        const g = tCtx.createLinearGradient(x, y, x + 6, y);
        g.addColorStop(0, '#181e2a');
        g.addColorStop(0.5, '#2b3446');
        g.addColorStop(1, '#151a24');
        tCtx.fillStyle = g;
        tCtx.fillRect(x, y, 6, 3);
      };
      // Vertical warp cells
      const drawWarp = (x: number, y: number) => {
        const g = tCtx.createLinearGradient(x, y, x, y + 6);
        g.addColorStop(0, '#171d29');
        g.addColorStop(0.5, '#242d3d');
        g.addColorStop(1, '#121620');
        tCtx.fillStyle = g;
        tCtx.fillRect(x, y, 3, 6);
      };

      drawWeft(0, 0);
      drawWeft(6, 6);
      drawWeft(3, 3);
      drawWeft(9, 9);
      drawWeft(-3, 9);
      drawWarp(6, 0);
      drawWarp(0, 6);
      drawWarp(9, 3);
      drawWarp(3, 9);

      const pat = ctx.createPattern(tile, 'repeat');
      if (pat) {
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
        ctx.restore();
      }
    }

    // Diagonal metallic brushed sheen sweep
    const sheen = ctx.createLinearGradient(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT * 0.75);
    sheen.addColorStop(0, 'rgba(130, 180, 240, 0.06)');
    sheen.addColorStop(0.45, 'rgba(255, 255, 255, 0.03)');
    sheen.addColorStop(0.55, 'rgba(0, 0, 0, 0.08)');
    sheen.addColorStop(1, 'rgba(56, 228, 255, 0.04)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  }

  private paintBoardRecess(ctx: CanvasRenderingContext2D, theme: 'walnut' | 'carbon'): void {
    const bx = LAYOUT.boardX;
    const by = LAYOUT.boardY;
    const bw = LAYOUT.boardWidth;
    const bh = LAYOUT.boardHeight;
    const r = 20;

    // Outer machined metallic/brass trim bezel
    ctx.save();
    this.roundedRectPath(ctx, bx - 4, by - 4, bw + 8, bh + 8, r + 3);
    const bezelGrad = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
    if (theme === 'walnut') {
      bezelGrad.addColorStop(0, '#8f693e');
      bezelGrad.addColorStop(0.3, '#4a311e');
      bezelGrad.addColorStop(0.7, '#2d1c11');
      bezelGrad.addColorStop(1, '#7a5934');
    } else {
      bezelGrad.addColorStop(0, '#4c5a70');
      bezelGrad.addColorStop(0.35, '#232a36');
      bezelGrad.addColorStop(0.7, '#141821');
      bezelGrad.addColorStop(1, '#3e4d63');
    }
    ctx.fillStyle = bezelGrad;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 5;
    ctx.fill();
    ctx.restore();

    // Recessed dark inner board cavity
    ctx.save();
    this.roundedRectPath(ctx, bx, by, bw, bh, r);
    ctx.clip();

    const cavityGrad = ctx.createLinearGradient(bx, by, bx, by + bh);
    if (theme === 'walnut') {
      cavityGrad.addColorStop(0, 'rgba(22, 11, 6, 0.56)');
      cavityGrad.addColorStop(0.18, 'rgba(34, 18, 10, 0.34)');
      cavityGrad.addColorStop(0.85, 'rgba(26, 14, 8, 0.38)');
      cavityGrad.addColorStop(1, 'rgba(18, 9, 4, 0.52)');
    } else {
      cavityGrad.addColorStop(0, 'rgba(7, 10, 16, 0.64)');
      cavityGrad.addColorStop(0.2, 'rgba(12, 17, 26, 0.42)');
      cavityGrad.addColorStop(0.85, 'rgba(10, 14, 22, 0.48)');
      cavityGrad.addColorStop(1, 'rgba(6, 9, 14, 0.62)');
    }
    ctx.fillStyle = cavityGrad;
    ctx.fillRect(bx, by, bw, bh);

    // Subtle engraved technical grid lines inside recessed board
    const gridStep = 32;
    ctx.strokeStyle =
      theme === 'walnut' ? 'rgba(255, 222, 180, 0.06)' : 'rgba(120, 215, 255, 0.065)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = bx + 20; x < bx + bw; x += gridStep) {
      ctx.moveTo(x, by);
      ctx.lineTo(x, by + bh);
    }
    for (let y = by + 22; y < by + bh; y += gridStep) {
      ctx.moveTo(bx, y);
      ctx.lineTo(bx + bw, y);
    }
    ctx.stroke();

    // Fine crosshair registration marks at center & quadrants
    ctx.strokeStyle =
      theme === 'walnut' ? 'rgba(255, 215, 160, 0.12)' : 'rgba(110, 225, 255, 0.13)';
    ctx.lineWidth = 1;
    const marks: Vec2[] = [
      { x: bx + bw * 0.5, y: by + bh * 0.5 },
      { x: bx + bw * 0.25, y: by + bh * 0.25 },
      { x: bx + bw * 0.75, y: by + bh * 0.25 },
      { x: bx + bw * 0.25, y: by + bh * 0.75 },
      { x: bx + bw * 0.75, y: by + bh * 0.75 },
    ];
    for (const m of marks) {
      ctx.beginPath();
      ctx.moveTo(m.x - 7, m.y);
      ctx.lineTo(m.x + 7, m.y);
      ctx.moveTo(m.x, m.y - 7);
      ctx.lineTo(m.x, m.y + 7);
      ctx.stroke();
    }

    // Inner recessed bevel shadow (top/left dark, bottom/right subtle catch-light)
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.62)';
    ctx.lineWidth = 4;
    this.roundedRectPath(ctx, bx + 1, by + 2, bw - 2, bh - 2, r);
    ctx.stroke();

    ctx.restore();

    // Subtle bottom-right inner rim highlight
    ctx.save();
    this.roundedRectPath(ctx, bx, by, bw, bh, r);
    ctx.strokeStyle =
      theme === 'walnut' ? 'rgba(255, 214, 162, 0.18)' : 'rgba(160, 215, 255, 0.16)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    // 4 machined brass corner bolts anchoring the board bezel
    const inset = 12;
    const corners: Vec2[] = [
      { x: bx + inset, y: by + inset },
      { x: bx + bw - inset, y: by + inset },
      { x: bx + inset, y: by + bh - inset },
      { x: bx + bw - inset, y: by + bh - inset },
    ];
    corners.forEach((c, i) => {
      this.drawCornerBrassBolt(ctx, c.x, c.y, 0.4 + i * 0.8);
    });
  }

  private drawCornerBrassBolt(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    slotAngle: number,
  ): void {
    ctx.save();
    ctx.translate(x, y);

    // Contact shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.arc(0.8, 1.4, 6.4, 0, Math.PI * 2);
    ctx.fill();

    // Brass head dome
    const g = ctx.createRadialGradient(-2, -2, 0.5, 0, 0, 6);
    g.addColorStop(0, '#fff0be');
    g.addColorStop(0.5, '#c99746');
    g.addColorStop(1, '#5d3e14');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 5.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 240, 195, 0.45)';
    ctx.lineWidth = 0.7;
    ctx.stroke();

    // Slotted screwdriver groove
    ctx.rotate(slotAngle);
    ctx.strokeStyle = 'rgba(42, 24, 6, 0.82)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-3.6, 0);
    ctx.lineTo(3.6, 0);
    ctx.stroke();

    ctx.restore();
  }

  private drawEmptyBoardSocket(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.save();
    ctx.translate(x, y);

    // Outer recessed bevel ring
    const ring = ctx.createLinearGradient(-11, -11, 11, 11);
    ring.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
    ring.addColorStop(1, 'rgba(255, 230, 195, 0.16)');
    ctx.fillStyle = ring;
    ctx.beginPath();
    ctx.arc(0, 0, 11.2, 0, Math.PI * 2);
    ctx.fill();

    // Deep dark threaded bore
    const bore = ctx.createRadialGradient(1, 1.5, 1, 0, 0, 9.2);
    bore.addColorStop(0, '#070609');
    bore.addColorStop(0.7, '#141117');
    bore.addColorStop(1, '#26212a');
    ctx.fillStyle = bore;
    ctx.beginPath();
    ctx.arc(0, 0, 8.8, 0, Math.PI * 2);
    ctx.fill();

    // Subtle internal metallic thread rings
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(0, 0, 6.2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 3.8, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Plates: Multi-Layer Frosted Translucent Acrylic & Heavy Brushed Steel
  // ---------------------------------------------------------------------------

  private drawPlate(
    ctx: CanvasRenderingContext2D,
    plate: RuntimePlate,
    time: number,
    isHammerTarget: boolean,
  ): void {
    const pts = plate.localVertices.length >= 3 ? plate.localVertices : null;
    if (!pts && plate.worldVertices.length < 3) return;

    ctx.save();

    let blockShakeX = 0;
    let blockShakeY = 0;
    if (plate.highlightShake > 0) {
      const mag = 4.2 * Math.min(1, plate.highlightShake * 4);
      blockShakeX = Math.sin(plate.highlightShake * 68) * mag;
      blockShakeY = Math.cos(plate.highlightShake * 52) * mag * 0.45;
    }

    if (pts) {
      ctx.translate(plate.x + blockShakeX, plate.y + blockShakeY);
      ctx.rotate(plate.angle);
    }
    const drawPts = pts ?? plate.worldVertices;
    const bounds = this.computeBounds(drawPts, plate.width, plate.height);
    const cornerRadius = plate.shape === 'hex' || plate.shape === 'cross' ? 6 : 3.5;

    const isFalling = plate.status === 'falling';
    const fallT = isFalling ? Math.min(1, plate.fallAge * 3.2) : 0;

    // 1. Layered 3D Drop Shadow (scales dynamically with zLayer & expands when falling)
    ctx.save();
    this.traceRoundedPolygon(ctx, drawPts, cornerRadius);
    const shadowOffsetY = isFalling ? 18 + fallT * 14 : 4.5 + plate.zLayer * 4.5;
    const shadowOffsetX = isFalling ? 5 + fallT * 4 : 2 + plate.zLayer * 1.6;
    const shadowBlur = isFalling ? 24 + fallT * 12 : 9 + plate.zLayer * 5;
    ctx.shadowColor = isFalling
      ? 'rgba(0, 0, 0, 0.54)'
      : `rgba(0, 0, 0, ${Math.min(0.55, 0.34 + plate.zLayer * 0.055)})`;
    ctx.shadowOffsetX = shadowOffsetX;
    ctx.shadowOffsetY = shadowOffsetY;
    ctx.shadowBlur = shadowBlur;
    ctx.fillStyle = plate.material === 'steel' ? 'rgba(20, 24, 32, 0.62)' : 'rgba(10, 8, 16, 0.22)';
    ctx.fill();
    ctx.restore();

    // 2. Plate Material Fill & Surface Details (clipped to plate silhouette)
    ctx.save();
    this.traceRoundedPolygon(ctx, drawPts, cornerRadius);
    ctx.clip();

    if (plate.material === 'steel') {
      this.paintSteelPlateInterior(ctx, plate, bounds);
    } else {
      this.paintAcrylicPlateInterior(ctx, plate, bounds);
    }

    // Impact or blocking highlight surface sheen!
    const flashBoost = Math.max(plate.impactFlash, plate.highlightFlash * 0.55);
    if (flashBoost > 0.01) {
      ctx.fillStyle = `rgba(255, 242, 185, ${Math.min(0.68, flashBoost * 0.6)})`;
      ctx.fillRect(bounds.minX - 6, bounds.minY - 6, bounds.w + 12, bounds.h + 12);
    }

    // Subtle inner top-left bright bevel & bottom-right shadow bevel
    ctx.save();
    ctx.translate(1.4, 1.6);
    this.traceRoundedPolygon(ctx, drawPts, cornerRadius);
    ctx.strokeStyle =
      plate.material === 'steel'
        ? STEEL_STYLE.highlight
        : PALETTE[plate.tint === 'steel' ? 'cyan' : plate.tint].acrylicHighlight;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.translate(-1.5, -1.8);
    this.traceRoundedPolygon(ctx, drawPts, cornerRadius);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.38)';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.restore();

    ctx.restore(); // end clip

    // 3. Crisp Outer Edge Bevel Stroke
    ctx.save();
    this.traceRoundedPolygon(ctx, drawPts, cornerRadius);
    if (plate.material === 'steel') {
      ctx.strokeStyle = isFalling ? '#ffd166' : STEEL_STYLE.border;
      ctx.lineWidth = isFalling ? 2.4 : 2;
    } else {
      const pal = PALETTE[plate.tint === 'steel' ? 'cyan' : plate.tint];
      ctx.strokeStyle = isFalling ? '#ffffff' : pal.acrylicBorder;
      ctx.lineWidth = isFalling ? 2.2 : 1.75;
    }
    ctx.stroke();

    // Bright blocking-plate highlight flash when player taps an occluded screw beneath this plate!
    if (plate.highlightFlash > 0.02) {
      const a = Math.min(1, plate.highlightFlash * 1.15);
      ctx.strokeStyle = `rgba(255, 214, 70, ${a})`;
      ctx.lineWidth = 4.2;
      ctx.shadowColor = '#ffd166';
      ctx.shadowBlur = 18;
      ctx.stroke();
    }

    // Hammer-armed targeting highlight pulse on top plates
    if (isHammerTarget) {
      const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(time * 7));
      ctx.strokeStyle = `rgba(56, 228, 255, ${pulse})`;
      ctx.lineWidth = 3.2;
      ctx.shadowColor = '#38e4ff';
      ctx.shadowBlur = 12;
      ctx.stroke();
    }
    ctx.restore();

    // 4. Machined Brass Grommet Rings around every localHole
    if (pts && plate.localHoles.length > 0) {
      for (const h of plate.localHoles) {
        this.drawPlateGrommet(ctx, h.x, h.y, plate.material === 'steel');
      }
    }

    ctx.restore();
  }

  private paintAcrylicPlateInterior(
    ctx: CanvasRenderingContext2D,
    plate: RuntimePlate,
    bounds: { minX: number; minY: number; maxX: number; maxY: number; w: number; h: number },
  ): void {
    const pal = PALETTE[plate.tint === 'steel' ? 'cyan' : plate.tint];

    // Translucent jewel gradient fill
    const grad = ctx.createLinearGradient(bounds.minX, bounds.minY, bounds.maxX * 0.4, bounds.maxY);
    grad.addColorStop(0, pal.acrylicFillTop);
    grad.addColorStop(1, pal.acrylicFillBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(bounds.minX - 4, bounds.minY - 4, bounds.w + 8, bounds.h + 8);

    // Subtle milky frosted inner wash so underlying occluded screws feel blurred behind frosted glass
    const frostWash = ctx.createLinearGradient(0, bounds.minY, 0, bounds.maxY);
    frostWash.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    frostWash.addColorStop(0.5, 'rgba(255, 255, 255, 0.05)');
    frostWash.addColorStop(1, 'rgba(10, 12, 22, 0.14)');
    ctx.fillStyle = frostWash;
    ctx.fillRect(bounds.minX - 4, bounds.minY - 4, bounds.w + 8, bounds.h + 8);

    // Frosted micro-grain texture overlay
    if (this.frostedPattern) {
      ctx.save();
      ctx.globalAlpha = 0.24;
      ctx.fillStyle = this.frostedPattern;
      ctx.fillRect(bounds.minX - 4, bounds.minY - 4, bounds.w + 8, bounds.h + 8);
      ctx.restore();
    }

    // Crisp diagonal glass specular reflection bands
    ctx.save();
    ctx.rotate(-0.42);
    const diagSpan = Math.hypot(bounds.w, bounds.h);
    const band1 = ctx.createLinearGradient(0, -diagSpan * 0.45, 0, -diagSpan * 0.05);
    band1.addColorStop(0, 'rgba(255, 255, 255, 0)');
    band1.addColorStop(0.35, 'rgba(255, 255, 255, 0.26)');
    band1.addColorStop(0.55, 'rgba(255, 255, 255, 0.09)');
    band1.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = band1;
    ctx.fillRect(-diagSpan, -diagSpan * 0.42, diagSpan * 2, diagSpan * 0.36);

    // Thin razor highlight stripe
    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.fillRect(-diagSpan, -diagSpan * 0.03, diagSpan * 2, 6);
    ctx.restore();
  }

  private paintSteelPlateInterior(
    ctx: CanvasRenderingContext2D,
    plate: RuntimePlate,
    bounds: { minX: number; minY: number; maxX: number; maxY: number; w: number; h: number },
  ): void {
    // Brushed metallic gunmetal gradient
    const grad = ctx.createLinearGradient(bounds.minX, bounds.minY, bounds.minX, bounds.maxY);
    grad.addColorStop(0, STEEL_STYLE.fillTop);
    grad.addColorStop(0.32, '#5c697d');
    grad.addColorStop(0.52, STEEL_STYLE.fillMid);
    grad.addColorStop(0.84, '#394252');
    grad.addColorStop(1, STEEL_STYLE.fillBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(bounds.minX - 4, bounds.minY - 4, bounds.w + 8, bounds.h + 8);

    // Fine horizontal brushed streaks
    if (this.brushedSteelPattern) {
      ctx.save();
      ctx.globalAlpha = 0.38;
      ctx.fillStyle = this.brushedSteelPattern;
      ctx.fillRect(bounds.minX - 4, bounds.minY - 4, bounds.w + 8, bounds.h + 8);
      ctx.restore();
    }

    // Diagonal steel glare sheen
    ctx.save();
    ctx.rotate(-0.32);
    const span = Math.hypot(bounds.w, bounds.h);
    const sheen = ctx.createLinearGradient(-span * 0.5, 0, span * 0.5, 0);
    sheen.addColorStop(0, 'rgba(255,255,255,0)');
    sheen.addColorStop(0.45, 'rgba(225,240,255,0.14)');
    sheen.addColorStop(0.55, 'rgba(255,255,255,0.03)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(-span, -span, span * 2, span * 2);
    ctx.restore();

    // Bold yellow-and-black diagonal hazard chevron strips along top & bottom edges
    const stripH = Math.min(11, Math.max(7, bounds.h * 0.14));
    this.drawHazardStrip(ctx, bounds.minX - 4, bounds.minY, bounds.w + 8, stripH);
    this.drawHazardStrip(ctx, bounds.minX - 4, bounds.maxY - stripH, bounds.w + 8, stripH);

    // Small industrial steel rivets inset near edges
    const rivetYTop = bounds.minY + stripH + 6;
    const rivetYBot = bounds.maxY - stripH - 6;
    if (bounds.h > 52 && bounds.w > 70) {
      const rivetXs = [bounds.minX + 14, bounds.maxX - 14];
      for (const rx of rivetXs) {
        this.drawTinySteelRivet(ctx, rx, rivetYTop);
        this.drawTinySteelRivet(ctx, rx, rivetYBot);
      }
    }

    // Subtle industrial steel corner rivets only (keep center clear so buried bombs/screws shine through!)
    void plate;
  }

  private drawHazardStrip(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    ctx.fillStyle = STEEL_STYLE.hazardDark;
    ctx.fillRect(x, y, w, h);

    ctx.fillStyle = STEEL_STYLE.hazardYellow;
    const stripeW = 11;
    const period = stripeW * 2;
    for (let sx = x - h - period; sx < x + w + period; sx += period) {
      ctx.beginPath();
      ctx.moveTo(sx, y + h);
      ctx.lineTo(sx + h * 0.9, y);
      ctx.lineTo(sx + h * 0.9 + stripeW, y);
      ctx.lineTo(sx + stripeW, y + h);
      ctx.closePath();
      ctx.fill();
    }

    // Subtle dark divider line along strip edge
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.fillRect(x, y + h - 1, w, 1);
    ctx.fillRect(x, y, w, 1);
    ctx.restore();
  }

  private drawTinySteelRivet(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.beginPath();
    ctx.arc(x + 0.5, y + 0.8, 2.7, 0, Math.PI * 2);
    ctx.fill();

    const g = ctx.createRadialGradient(x - 0.8, y - 0.8, 0.3, x, y, 2.6);
    g.addColorStop(0, '#eef5ff');
    g.addColorStop(0.6, '#7a889c');
    g.addColorStop(1, '#2a323f');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawPlateGrommet(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    isSteel: boolean,
  ): void {
    ctx.save();
    ctx.translate(x, y);

    // Outer recessed bevel ring
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.arc(0, 0.8, 13.6, 0, Math.PI * 2);
    ctx.fill();

    // Machined brass (or steel-brass) grommet washer ring
    const washer = ctx.createLinearGradient(-12, -12, 12, 12);
    if (isSteel) {
      washer.addColorStop(0, '#eef4fc');
      washer.addColorStop(0.45, '#9aa8bc');
      washer.addColorStop(0.8, '#4a5566');
      washer.addColorStop(1, '#c8d6e8');
    } else {
      washer.addColorStop(0, '#fff0be');
      washer.addColorStop(0.42, '#cfa04e');
      washer.addColorStop(0.78, '#6e4c18');
      washer.addColorStop(1, '#e8c274');
    }
    ctx.fillStyle = washer;
    ctx.beginPath();
    ctx.arc(0, 0, 12.6, 0, Math.PI * 2);
    ctx.fill();

    // Inner dark bore shadow
    ctx.fillStyle = '#0e0c12';
    ctx.beginPath();
    ctx.arc(0, 0, 8.2, 0, Math.PI * 2);
    ctx.fill();

    // Fine metallic inner lip highlight
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(0, 0, 12.2, -Math.PI * 0.85, Math.PI * 0.15);
    ctx.stroke();

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // 3D-Shaded Metallic Screws, Frozen Ice Prisms & Bomb Rivets
  // ---------------------------------------------------------------------------

  private drawBoardScrew(
    ctx: CanvasRenderingContext2D,
    screw: RuntimeScrew,
    time: number,
    hammerArmed: boolean,
  ): void {
    let wobbleX = 0;
    if (screw.shakeTimer > 0) {
      wobbleX = Math.sin(screw.shakeTimer * 56) * 3.8 * Math.min(1, screw.shakeTimer * 5);
    }

    const phase = (screw.x * 0.03 + screw.y * 0.02) % (Math.PI * 2);
    const clickable = !screw.occluded && !screw.isFrozen && !screw.wireLocked;

    this.drawScrew(ctx, screw.x + wobbleX, screw.y, screw.color, screw.headAngle, {
      radius: SCREW_RADIUS,
      clickable,
      occluded: screw.occluded,
      isFrozen: screw.isFrozen,
      freezeCount: screw.freezeCount,
      wireLocked: screw.wireLocked,
      hasWire: screw.pairId !== null,
      kind: screw.kind,
      bombCountdown: screw.bombCountdown,
      bombMax: screw.bombMax,
      thawFlash: screw.thawFlash,
      unlockFlash: screw.unlockFlash,
      time,
      phase,
    });

    // Extra glowing target ring if hammer is armed and this screw is frozen
    if (hammerArmed && screw.isFrozen) {
      const pulse = 0.55 + 0.45 * Math.sin(time * 8);
      ctx.save();
      ctx.strokeStyle = `rgba(56, 228, 255, ${pulse})`;
      ctx.lineWidth = 2.6;
      ctx.shadowColor = '#38e4ff';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(screw.x + wobbleX, screw.y, SCREW_RADIUS + 8 + pulse * 2.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawScrew(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    color: ScrewColor,
    headAngle: number,
    opts: ScrewDrawOptions = {},
  ): void {
    const r = opts.radius ?? SCREW_RADIUS;
    const pal = PALETTE[color];
    const time = opts.time ?? 0;
    const phase = opts.phase ?? 0;
    const occluded = Boolean(opts.occluded);
    const clickable = Boolean(opts.clickable);
    const isFrozen = Boolean(opts.isFrozen);
    const isBomb = opts.kind === 'bomb';
    const shadowScale = opts.shadowScale ?? 1;

    ctx.save();
    ctx.translate(x, y);

    // 1. Soft contact shadow beneath screw head
    ctx.save();
    const sOffY = opts.elevated ? 9 * shadowScale : 3.2 * shadowScale;
    const sOffX = opts.elevated ? 3 * shadowScale : 1.4 * shadowScale;
    const sRad = r * (opts.elevated ? 1.38 : 1.16);
    const sGrad = ctx.createRadialGradient(sOffX, sOffY, r * 0.25, sOffX, sOffY, sRad);
    sGrad.addColorStop(0, opts.elevated ? 'rgba(0,0,0,0.48)' : 'rgba(0,0,0,0.56)');
    sGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sGrad;
    ctx.beginPath();
    ctx.arc(sOffX, sOffY, sRad, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 2. Clickable warm breathing rim pulse (subtle luminous halo)
    if (clickable && !occluded && !isBomb) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 3.8 + phase);
      ctx.save();
      ctx.strokeStyle = pal.metalRim;
      ctx.globalAlpha = 0.16 + pulse * 0.24;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, r + 2.2 + pulse * 1.4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Bomb tactical hazard collar behind the screw head
    if (isBomb) {
      this.drawBombCollar(
        ctx,
        r,
        opts.bombCountdown ?? 6,
        opts.bombMax ?? 6,
        time,
      );
    }

    // 4. Chamfered brushed metallic outer bezel ring
    const bezelGrad = ctx.createLinearGradient(-r, -r, r, r);
    bezelGrad.addColorStop(0, occluded ? pal.metalLight : '#ffffff');
    bezelGrad.addColorStop(0.32, pal.metalRim);
    bezelGrad.addColorStop(0.68, pal.metalBase);
    bezelGrad.addColorStop(1, pal.metalDark);
    ctx.fillStyle = bezelGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Fine outer metallic rim edge
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // 5. Radial 3D metallic highlight dome
    const domeR = r * 0.84;
    const domeGrad = ctx.createRadialGradient(
      -domeR * 0.34,
      -domeR * 0.36,
      domeR * 0.08,
      0,
      0,
      domeR,
    );
    domeGrad.addColorStop(0, occluded ? pal.metalBase : pal.metalLight);
    domeGrad.addColorStop(0.55, pal.metalBase);
    domeGrad.addColorStop(1, pal.metalDark);
    ctx.fillStyle = domeGrad;
    ctx.beginPath();
    ctx.arc(0, 0, domeR, 0, Math.PI * 2);
    ctx.fill();

    // Top-left specular crescent rim highlight
    if (!occluded) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
      ctx.lineWidth = Math.max(1.2, r * 0.11);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, domeR * 0.84, -Math.PI * 0.82, -Math.PI * 0.28);
      ctx.stroke();
      ctx.restore();
    }

    // 6. Physically rotating recessed Phillips cross-slot (or hex socket on bombs)
    ctx.save();
    ctx.rotate(headAngle);
    if (isBomb) {
      // Tactical hex socket
      const hr = r * 0.46;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        const px = Math.cos(a) * hr;
        const py = Math.sin(a) * hr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(18, 12, 18, 0.78)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    } else {
      // Machined Phillips cross-slot
      const armL = r * 0.54;
      const armW = Math.max(2.6, r * 0.21);

      // Subtle bright lower-right metallic chamfer behind the recessed groove
      ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
      this.drawCrossPath(ctx, 0.7, 0.9, armL, armW);
      ctx.fill();

      // Deep dark machined cross recess
      const slotGrad = ctx.createLinearGradient(-armL, -armL, armL, armL);
      slotGrad.addColorStop(0, 'rgba(10, 8, 14, 0.86)');
      slotGrad.addColorStop(1, 'rgba(32, 22, 34, 0.68)');
      ctx.fillStyle = slotGrad;
      this.drawCrossPath(ctx, 0, 0, armL, armW);
      ctx.fill();
    }
    ctx.restore();

    // 7. Crisp white specular glint dot when clickable
    if (!occluded && !isFrozen) {
      const glintAlpha = clickable ? 0.88 : 0.62;
      ctx.fillStyle = `rgba(255, 255, 255, ${glintAlpha})`;
      ctx.beginPath();
      ctx.ellipse(-r * 0.36, -r * 0.38, r * 0.16, r * 0.1, -0.65, 0, Math.PI * 2);
      ctx.fill();
    }

    // 8. Bomb countdown badge + sizzling fuse spark (on top of screw head for instant legibility)
    if (isBomb) {
      this.drawBombBadgeAndFuse(
        ctx,
        r,
        opts.bombCountdown ?? 6,
        time,
      );
    }

    // 9. Frozen Screw: faceted translucent cyan-white crystalline hexagonal ice prism + charge badge
    if (isFrozen) {
      this.drawIceCrystalOverlay(ctx, r, time, phase, opts.freezeCount ?? 1);
    }

    // 9b. Occluded dimmed press-lock veil so player unmistakably sees "blocked under upper plate"
    if (occluded) {
      ctx.save();
      ctx.fillStyle = 'rgba(10, 12, 18, 0.36)';
      ctx.beginPath();
      ctx.arc(0, 0, r + 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.setLineDash([3.5, 3]);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, r + 2.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 9c. Unlock flash ring right after an upper plate swings/drops off this screw!
    if ((opts.unlockFlash ?? 0) > 0.02) {
      const f = Math.min(1, opts.unlockFlash ?? 0);
      ctx.save();
      ctx.strokeStyle = `rgba(255, 224, 112, ${f * 0.95})`;
      ctx.lineWidth = 3 * f + 1;
      ctx.shadowColor = '#ffd166';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(0, 0, r + (1 - f) * 18 + 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 10. Ice thaw flash burst right after shattering
    if ((opts.thawFlash ?? 0) > 0.02) {
      const f = Math.min(1, opts.thawFlash ?? 0);
      ctx.save();
      ctx.globalAlpha = f * 0.85;
      const glow = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 1.65);
      glow.addColorStop(0, '#ffffff');
      glow.addColorStop(0.5, '#7ceeff');
      glow.addColorStop(1, 'rgba(56, 228, 255, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.65, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  private drawCrossPath(
    ctx: CanvasRenderingContext2D,
    ox: number,
    oy: number,
    armL: number,
    armW: number,
  ): void {
    const hw = armW * 0.5;
    ctx.beginPath();
    ctx.moveTo(ox - hw, oy - armL);
    ctx.lineTo(ox + hw, oy - armL);
    ctx.lineTo(ox + hw, oy - hw);
    ctx.lineTo(ox + armL, oy - hw);
    ctx.lineTo(ox + armL, oy + hw);
    ctx.lineTo(ox + hw, oy + hw);
    ctx.lineTo(ox + hw, oy + armL);
    ctx.lineTo(ox - hw, oy + armL);
    ctx.lineTo(ox - hw, oy + hw);
    ctx.lineTo(ox - armL, oy + hw);
    ctx.lineTo(ox - armL, oy - hw);
    ctx.lineTo(ox - hw, oy - hw);
    ctx.closePath();
  }

  private drawBombCollar(
    ctx: CanvasRenderingContext2D,
    r: number,
    countdown: number,
    maxMoves: number,
    time: number,
  ): void {
    const critical = countdown <= 2;
    const urgent = countdown <= 3;
    const pulse = 0.5 + 0.5 * Math.sin(time * (critical ? 22 : urgent ? 12 : 4.8));
    const outerR = r * (critical ? 1.38 : 1.32);

    // Urgent crimson warning aura glow (intense rapid red flash when <= 2)
    ctx.save();
    const auraR = outerR + (critical ? 15 + pulse * 6 : urgent ? 9 : 4);
    const aura = ctx.createRadialGradient(0, 0, r * 0.75, 0, 0, auraR);
    aura.addColorStop(
      0,
      critical
        ? `rgba(255, 20, 56, ${0.58 + pulse * 0.4})`
        : urgent
          ? `rgba(255, 36, 68, ${0.42 + pulse * 0.35})`
          : 'rgba(255, 65, 85, 0.25)',
    );
    aura.addColorStop(1, 'rgba(255, 30, 60, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, auraR, 0, Math.PI * 2);
    ctx.fill();

    // Expanding red strobe ring when countdown <= 2
    if (critical) {
      const ringPhase = (time * 2.8) % 1;
      ctx.strokeStyle = `rgba(255, 45, 75, ${(1 - ringPhase) * 0.9})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, outerR + ringPhase * 16, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Dark tactical charcoal-red notched collar
    ctx.fillStyle = critical && pulse > 0.5 ? '#4a0d1c' : '#1b1419';
    ctx.beginPath();
    ctx.arc(0, 0, outerR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = critical ? '#ff2a55' : urgent ? '#ff4d6d' : '#7a2538';
    ctx.lineWidth = critical ? 2.1 : 1.4;
    ctx.stroke();

    // Glowing LED countdown progress arc
    const ratio = Math.max(0, Math.min(1, countdown / Math.max(1, maxMoves)));
    ctx.strokeStyle = critical
      ? `rgba(255, 40, 72, ${0.82 + pulse * 0.18})`
      : urgent
        ? `rgba(255, 64, 92, ${0.72 + pulse * 0.28})`
        : '#ff6b4a';
    ctx.lineWidth = critical ? 3.2 : 2.6;
    ctx.lineCap = 'round';
    ctx.shadowColor = '#ff2a55';
    ctx.shadowBlur = critical ? 14 : urgent ? 10 : 5;
    ctx.beginPath();
    ctx.arc(0, 0, outerR - 2.1, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * ratio);
    ctx.stroke();
    ctx.restore();
  }

  private drawBombBadgeAndFuse(
    ctx: CanvasRenderingContext2D,
    r: number,
    countdown: number,
    time: number,
  ): void {
    const urgent = countdown <= 3;
    const pulse = 0.5 + 0.5 * Math.sin(time * (urgent ? 12 : 5));

    // Sizzling golden-orange fuse nub on upper-right rim
    ctx.save();
    const fx = r * 0.78;
    const fy = -r * 0.78;
    ctx.strokeStyle = '#5c4940';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(r * 0.55, -r * 0.55);
    ctx.quadraticCurveTo(fx + 2, fy - 4, fx + 4, fy - 5);
    ctx.stroke();

    // Flickering sizzling spark at fuse tip
    const sx = fx + 4;
    const sy = fy - 5;
    const sparkR = 3.2 + Math.sin(time * 28) * 1.1;
    const spGrad = ctx.createRadialGradient(sx, sy, 0.4, sx, sy, sparkR * 2.2);
    spGrad.addColorStop(0, '#ffffff');
    spGrad.addColorStop(0.4, '#ffd166');
    spGrad.addColorStop(0.75, '#ff5a1f');
    spGrad.addColorStop(1, 'rgba(255, 80, 20, 0)');
    ctx.fillStyle = spGrad;
    ctx.beginPath();
    ctx.arc(sx, sy, sparkR * 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Tiny darting ember ticks
    ctx.strokeStyle = '#ffe588';
    ctx.lineWidth = 1.1;
    for (let i = 0; i < 4; i++) {
      const a = time * 11 + i * 1.57;
      ctx.beginPath();
      ctx.moveTo(sx + Math.cos(a) * 1.8, sy + Math.sin(a) * 1.8);
      ctx.lineTo(sx + Math.cos(a) * (4.5 + (i % 2) * 2), sy + Math.sin(a) * (4.5 + (i % 2) * 2));
      ctx.stroke();
    }

    // Crisp high-contrast countdown digit pill centered on screw
    const critical = countdown <= 2;
    const badgeR = r * (critical ? 0.64 : 0.58);
    ctx.fillStyle = critical
      ? `rgba(220, 12, 44, ${0.92 + pulse * 0.08})`
      : urgent
        ? `rgba(185, 16, 44, ${0.9 + pulse * 0.1})`
        : 'rgba(20, 14, 22, 0.9)';
    ctx.beginPath();
    ctx.arc(0, 0, badgeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = critical ? '#ffffff' : urgent ? '#ffccd5' : '#ff9f43';
    ctx.lineWidth = critical ? 1.8 : 1.3;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${Math.round(r * (critical ? 0.84 : 0.76))}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.max(0, countdown)), 0, 0.8);
    ctx.restore();
  }

  private drawIceCrystalOverlay(
    ctx: CanvasRenderingContext2D,
    r: number,
    time: number,
    phase: number,
    freezeCount = 1,
  ): void {
    const iceR = r * 1.38;
    const verts: Vec2[] = [];
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI * 0.5 + (Math.PI / 3) * i + 0.12;
      const rad = iceR * (i % 2 === 0 ? 1.04 : 0.94);
      verts.push({ x: Math.cos(a) * rad, y: Math.sin(a) * rad });
    }

    ctx.save();

    // Soft glacial aura around ice prism
    ctx.shadowColor = 'rgba(56, 228, 255, 0.55)';
    ctx.shadowBlur = 10;

    // Main translucent hexagonal ice crystal body
    ctx.beginPath();
    verts.forEach((v, i) => (i === 0 ? ctx.moveTo(v.x, v.y) : ctx.lineTo(v.x, v.y)));
    ctx.closePath();

    const iceGrad = ctx.createLinearGradient(-iceR, -iceR, iceR, iceR);
    iceGrad.addColorStop(0, 'rgba(232, 253, 255, 0.78)');
    iceGrad.addColorStop(0.45, 'rgba(130, 234, 255, 0.54)');
    iceGrad.addColorStop(1, 'rgba(18, 138, 190, 0.62)');
    ctx.fillStyle = iceGrad;
    ctx.fill();
    ctx.shadowBlur = 0;

    // Distinct faceted crystal bevel triangles (top-left bright glacier facet)
    ctx.beginPath();
    ctx.moveTo(verts[0].x, verts[0].y);
    ctx.lineTo(verts[5].x, verts[5].y);
    ctx.lineTo(-2, -1);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.44)';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(verts[0].x, verts[0].y);
    ctx.lineTo(verts[1].x, verts[1].y);
    ctx.lineTo(-2, -1);
    ctx.closePath();
    ctx.fillStyle = 'rgba(195, 248, 255, 0.28)';
    ctx.fill();

    // Bottom-right deeper crystalline facet
    ctx.beginPath();
    ctx.moveTo(verts[2].x, verts[2].y);
    ctx.lineTo(verts[3].x, verts[3].y);
    ctx.lineTo(-2, -1);
    ctx.closePath();
    ctx.fillStyle = 'rgba(12, 96, 146, 0.34)';
    ctx.fill();

    // Internal frost fracture lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-2, -1);
    ctx.lineTo(verts[0].x * 0.75, verts[0].y * 0.75);
    ctx.moveTo(-2, -1);
    ctx.lineTo(verts[2].x * 0.72, verts[2].y * 0.72);
    ctx.moveTo(-2, -1);
    ctx.lineTo(verts[4].x * 0.78, verts[4].y * 0.78);
    ctx.moveTo(verts[5].x * 0.5, verts[5].y * 0.5);
    ctx.lineTo(verts[1].x * 0.42, verts[1].y * 0.42);
    ctx.stroke();

    // Crisp outer specular rim
    ctx.beginPath();
    verts.forEach((v, i) => (i === 0 ? ctx.moveTo(v.x, v.y) : ctx.lineTo(v.x, v.y)));
    ctx.closePath();
    ctx.strokeStyle = 'rgba(235, 254, 255, 0.92)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Tiny orbiting frost sparkles
    for (let i = 0; i < 2; i++) {
      const a = time * 1.45 + phase + i * Math.PI;
      const sx = Math.cos(a) * (iceR + 2.5);
      const sy = Math.sin(a) * (iceR + 2.5);
      const sp = 1.6 + 1.1 * (0.5 + 0.5 * Math.sin(time * 5 + i * 2));
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(sx, sy - sp * 1.7);
      ctx.lineTo(sx + sp * 0.55, sy - sp * 0.55);
      ctx.lineTo(sx + sp * 1.7, sy);
      ctx.lineTo(sx + sp * 0.55, sy + sp * 0.55);
      ctx.lineTo(sx, sy + sp * 1.7);
      ctx.lineTo(sx - sp * 0.55, sy + sp * 0.55);
      ctx.lineTo(sx - sp * 1.7, sy);
      ctx.lineTo(sx - sp * 0.55, sy - sp * 0.55);
      ctx.closePath();
      ctx.fill();
    }

    // Small crisp ice-lock charge badge (❄️1 / ❄️2) at bottom-right of crystal
    const bx = r * 0.82;
    const by = r * 0.78;
    ctx.fillStyle = 'rgba(8, 36, 58, 0.92)';
    ctx.beginPath();
    ctx.arc(bx, by, 7.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#9cf5ff';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.max(1, freezeCount)), bx, by + 0.5);

    ctx.restore();
  }

  private drawWireLinks(
    ctx: CanvasRenderingContext2D,
    wires: WireLinkVisual[],
    time: number,
  ): void {
    for (const w of wires) {
      const mx = (w.x1 + w.x2) * 0.5;
      const my = (w.y1 + w.y2) * 0.5;
      const dx = w.x2 - w.x1;
      const dy = w.y2 - w.y1;
      const len = Math.max(1, Math.hypot(dx, dy));
      // Slight perpendicular bow so wires look like real routed copper cables
      const bow = Math.min(28, len * 0.14);
      const cx = mx - (dy / len) * bow;
      const cy = my + (dx / len) * bow;

      const flashBoost = w.flash > 0 ? w.flash : 0;
      const ready = w.ready;

      ctx.save();
      // Outer insulating dark shadow
      ctx.strokeStyle = 'rgba(10, 8, 14, 0.72)';
      ctx.lineWidth = 6.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(w.x1, w.y1);
      ctx.quadraticCurveTo(cx, cy, w.x2, w.y2);
      ctx.stroke();

      // Braided copper/electric core
      ctx.strokeStyle =
        flashBoost > 0.1
          ? '#ff4d6d'
          : ready
            ? '#38e4ff'
            : '#e08e36';
      ctx.lineWidth = 3.2 + flashBoost * 1.6;
      ctx.shadowColor = flashBoost > 0.1 ? '#ff4d6d' : ready ? '#38e4ff' : '#ff9f1c';
      ctx.shadowBlur = ready || flashBoost > 0.1 ? 12 : 6;
      ctx.beginPath();
      ctx.moveTo(w.x1, w.y1);
      ctx.quadraticCurveTo(cx, cy, w.x2, w.y2);
      ctx.stroke();

      // Animated traveling energy pulse bead along the quadratic curve
      const pulseT = (time * (ready ? 1.35 : 0.75)) % 1;
      const pPos = evalQuadBezier(w.x1, w.y1, cx, cy, w.x2, w.y2, pulseT);
      ctx.fillStyle = ready ? '#ffffff' : '#ffe082';
      ctx.beginPath();
      ctx.arc(pPos.x, pPos.y, ready ? 3.5 : 2.6, 0, Math.PI * 2);
      ctx.fill();

      // Terminal collars at both screw endpoints
      for (const pt of [
        { x: w.x1, y: w.y1 },
        { x: w.x2, y: w.y2 },
      ]) {
        ctx.strokeStyle = ready ? '#7ceeff' : '#ffb830';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, SCREW_RADIUS + 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Midpoint link badge (⚡ when ready, 🔒 when locked)
      const midPt = evalQuadBezier(w.x1, w.y1, cx, cy, w.x2, w.y2, 0.5);
      ctx.shadowBlur = 0;
      ctx.fillStyle = ready ? 'rgba(10, 42, 56, 0.92)' : 'rgba(42, 22, 10, 0.92)';
      ctx.beginPath();
      ctx.arc(midPt.x, midPt.y, 10.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = flashBoost > 0.1 ? '#ff4d6d' : ready ? '#38e4ff' : '#ffb830';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ready ? '⚡' : '🔗', midPt.x, midPt.y + 0.5);

      ctx.restore();
    }
  }

  private drawElectricArcs(ctx: CanvasRenderingContext2D, arcs: ElectricArcEffect[]): void {
    for (const arc of arcs) {
      const t = clamp01(arc.age / Math.max(0.01, arc.duration));
      const alpha = 1 - t;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#ffffff';
      ctx.shadowColor = arc.color;
      ctx.shadowBlur = 14;
      ctx.lineWidth = 2.8 * alpha + 0.8;
      ctx.beginPath();
      const segs = 7;
      for (let i = 0; i <= segs; i++) {
        const f = i / segs;
        const bx = arc.x1 + (arc.x2 - arc.x1) * f;
        const by = arc.y1 + (arc.y2 - arc.y1) * f;
        const jitter = i === 0 || i === segs ? 0 : (Math.sin(i * 19 + arc.age * 70) * 14);
        if (i === 0) ctx.moveTo(bx, by);
        else ctx.lineTo(bx + jitter, by - jitter * 0.6);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawOccludedBombXray(
    ctx: CanvasRenderingContext2D,
    screw: RuntimeScrew,
    time: number,
  ): void {
    const critical = screw.bombCountdown <= 2;
    const pulse = 0.5 + 0.5 * Math.sin(time * (critical ? 16 : 6));
    ctx.save();
    ctx.translate(screw.x, screw.y);
    ctx.globalAlpha = 0.82 + pulse * 0.16;

    // Subtle glowing crimson X-ray indicator so buried bombs are always legible through upper plates
    ctx.fillStyle = critical ? 'rgba(225, 16, 48, 0.92)' : 'rgba(28, 14, 22, 0.88)';
    ctx.beginPath();
    ctx.arc(0, 0, 11.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = critical ? '#ffffff' : '#ff6b6b';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 12.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(screw.bombCountdown), 0, 0.8);
    ctx.restore();
  }

  private drawHintBeacon(
    ctx: CanvasRenderingContext2D,
    screw: RuntimeScrew,
    time: number,
  ): void {
    const pulse = 0.5 + 0.5 * Math.sin(time * 7.5);
    const bounce = Math.sin(time * 6.5) * 4;

    ctx.save();
    ctx.translate(screw.x, screw.y);

    // Expanding golden beacon ring
    ctx.strokeStyle = `rgba(255, 214, 70, ${0.7 + pulse * 0.3})`;
    ctx.lineWidth = 3.2;
    ctx.shadowColor = '#ffd166';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(0, 0, SCREW_RADIUS + 7 + pulse * 3.5, 0, Math.PI * 2);
    ctx.stroke();

    // Bouncing downward golden pill arrow above the recommended screw
    const ay = -SCREW_RADIUS - 22 + bounce;
    this.roundedRectPath(ctx, -20, ay - 11, 40, 18, 9);
    ctx.fillStyle = '#ffd166';
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#1b1005';
    ctx.font = '900 10.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('拆这颗', 0, ay - 1.5);

    // Triangle tip
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.moveTo(-5, ay + 7);
    ctx.lineTo(5, ay + 7);
    ctx.lineTo(0, ay + 13);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Top Collector Boxes & Right Queue Preview
  // ---------------------------------------------------------------------------

  private drawCollectorArea(ctx: CanvasRenderingContext2D, snapshot: GameSnapshot): void {
    // Active collector boxes (2 slots)
    for (const box of snapshot.activeBoxes) {
      this.drawCollectorBox(ctx, box, snapshot.time);
    }

    // Compact right-side queue preview
    this.drawQueuePreview(ctx, snapshot.boxQueue);
  }

  private drawCollectorBox(
    ctx: CanvasRenderingContext2D,
    box: CollectorBox,
    time: number,
  ): void {
    const rect = getBoxRect(box.slotIndex);
    const pal = PALETTE[box.color];

    let offsetX = 0;
    let offsetY = 0;
    let scale = 1;
    let alpha = 1;
    let lidCloseT = 0;
    let latchFlash = 0;

    if (box.state === 'entering') {
      const p = clamp01(box.animProgress);
      const ease = easeOutBack(p);
      offsetX = (1 - ease) * 44;
      scale = 0.84 + 0.16 * ease;
      alpha = Math.min(1, p * 2.2);
    } else if (box.state === 'closing') {
      const p = clamp01(box.animProgress);
      if (p < 0.52) {
        lidCloseT = easeInOutCubic(p / 0.52);
        if (p > 0.36) {
          latchFlash = (p - 0.36) / 0.16;
        }
      } else {
        lidCloseT = 1;
        const popT = (p - 0.52) / 0.48;
        latchFlash = Math.max(0, 1 - popT * 2.4);
        offsetY = -popT * 28;
        scale = 1 + Math.sin(popT * Math.PI * 0.45) * 0.08 - popT * 0.32;
        alpha = Math.max(0, 1 - popT * 1.15);
      }
    }

    if (alpha <= 0.01) return;

    const cx = rect.x + rect.w * 0.5;
    const cy = rect.y + rect.h * 0.5;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx + offsetX, cy + offsetY);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);

    // Subtle open lid resting behind the top edge when active
    if (lidCloseT < 0.15) {
      ctx.save();
      this.roundedRectPath(ctx, rect.x + 8, rect.y - 7, rect.w - 16, 12, 5);
      ctx.fillStyle = pal.boxDark;
      ctx.fill();
      ctx.strokeStyle = pal.boxLight;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    // Molded color-coded tray body with soft elevation shadow
    ctx.save();
    this.roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 14);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.52)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 6;
    const trayGrad = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
    trayGrad.addColorStop(0, pal.boxLight);
    trayGrad.addColorStop(0.18, pal.boxMain);
    trayGrad.addColorStop(0.84, pal.boxDark);
    trayGrad.addColorStop(1, '#1a0c14');
    ctx.fillStyle = trayGrad;
    ctx.fill();
    ctx.restore();

    // Top glossy specular reflection band on tray
    ctx.save();
    this.roundedRectPath(ctx, rect.x + 2, rect.y + 2, rect.w - 4, rect.h * 0.36, 12);
    const sheen = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h * 0.36);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fill();
    ctx.restore();

    // Recessed inner socket well
    ctx.save();
    this.roundedRectPath(ctx, rect.x + 8, rect.y + 12, rect.w - 16, rect.h - 22, 10);
    ctx.fillStyle = 'rgba(10, 8, 16, 0.42)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // 3 deeply recessed screw sockets + seated screws
    for (let i = 0; i < LAYOUT.boxSlots; i++) {
      const pos = getBoxHolePos(box.slotIndex, i);

      // Deep machined socket bore
      ctx.save();
      const sock = ctx.createRadialGradient(pos.x, pos.y + 1, 2, pos.x, pos.y, 16.5);
      sock.addColorStop(0, '#09070d');
      sock.addColorStop(0.75, '#191421');
      sock.addColorStop(1, pal.boxDark);
      ctx.fillStyle = sock;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 16, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.restore();

      // Seated 3D screw if filled
      if (i < box.filled) {
        this.drawScrew(ctx, pos.x, pos.y, box.color, 0.3 + i * 0.55, {
          radius: SCREW_RADIUS * 0.86,
          clickable: false,
          time,
        });
      }
    }

    // Metallic front badge strip at bottom lip
    ctx.save();
    const stripW = 46;
    const stripH = 7;
    const sx = cx - stripW * 0.5;
    const sy = rect.y + rect.h - 8.5;
    this.roundedRectPath(ctx, sx, sy, stripW, stripH, 3.5);
    const badgeGrad = ctx.createLinearGradient(sx, sy, sx + stripW, sy);
    badgeGrad.addColorStop(0, '#9eaab8');
    badgeGrad.addColorStop(0.5, '#f2f6fb');
    badgeGrad.addColorStop(1, '#7a8798');
    ctx.fillStyle = badgeGrad;
    ctx.fill();
    ctx.restore();

    // Animated hinged lid snapping shut when state === 'closing'
    if (lidCloseT > 0.01) {
      const lidH = Math.max(8, (rect.h - 4) * lidCloseT);
      ctx.save();
      this.roundedRectPath(ctx, rect.x + 1, rect.y + 1, rect.w - 2, lidH, 13);
      const lidGrad = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + lidH);
      lidGrad.addColorStop(0, pal.boxLight);
      lidGrad.addColorStop(0.5, pal.boxMain);
      lidGrad.addColorStop(1, pal.boxDark);
      ctx.fillStyle = lidGrad;
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Bright golden flash seam as lid snaps shut!
      if (latchFlash > 0.02) {
        const seamY = rect.y + lidH - 2;
        ctx.strokeStyle = `rgba(255, 240, 160, ${Math.min(1, latchFlash)})`;
        ctx.lineWidth = 3.5;
        ctx.shadowColor = '#ffd166';
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.moveTo(rect.x + 8, seamY);
        ctx.lineTo(rect.x + rect.w - 8, seamY);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Outer crisp rim highlight
    ctx.save();
    this.roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 14);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  private drawQueuePreview(ctx: CanvasRenderingContext2D, boxQueue: ScrewColor[]): void {
    const labelX = CANVAS_WIDTH - 46;
    const labelY = LAYOUT.boxesY - 29;

    ctx.save();
    // Recessed preview badge panel on the right
    this.roundedRectPath(ctx, CANVAS_WIDTH - 80, LAYOUT.boxesY - 38, 68, 76, 12);
    ctx.fillStyle = 'rgba(14, 12, 20, 0.56)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 214, 120, 0.28)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = '#ffd980';
    ctx.font = '800 10px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('下一箱', labelX, labelY);

    const previewCount = Math.min(2, boxQueue.length);
    for (let i = 0; i < previewCount; i++) {
      const color = boxQueue[i];
      const pal = PALETTE[color];
      const pos = getQueuePreviewPos(i);
      const isNext = i === 0;
      const w = isNext ? 52 : 40;
      const h = isNext ? 24 : 14;

      ctx.save();
      ctx.globalAlpha = isNext ? 1 : 0.72;
      this.roundedRectPath(ctx, pos.x - w * 0.5, pos.y - h * 0.5, w, h, isNext ? 7 : 5);
      const g = ctx.createLinearGradient(pos.x, pos.y - h * 0.5, pos.x, pos.y + h * 0.5);
      g.addColorStop(0, pal.boxLight);
      g.addColorStop(0.45, pal.boxMain);
      g.addColorStop(1, pal.boxDark);
      ctx.fillStyle = g;
      ctx.shadowColor = isNext ? pal.glow : 'rgba(0, 0, 0, 0.4)';
      ctx.shadowBlur = isNext ? 9 : 4;
      ctx.shadowOffsetY = 2;
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.strokeStyle = isNext ? 'rgba(255, 255, 255, 0.72)' : 'rgba(255, 255, 255, 0.32)';
      ctx.lineWidth = isNext ? 1.4 : 0.9;
      ctx.stroke();

      // 3 tiny socket dots on mini-tray
      const dotSpread = isNext ? 13 : 10;
      const dotR = isNext ? 3.5 : 2.3;
      for (let d = -1; d <= 1; d++) {
        ctx.fillStyle = 'rgba(10, 8, 16, 0.58)';
        ctx.beginPath();
        ctx.arc(pos.x + d * dotSpread, pos.y + 0.5, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if (boxQueue.length === 0) {
      const pos = getQueuePreviewPos(0);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText('已排空', pos.x, pos.y + 4);
    }

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Middle 5/6-Slot Anodized Aluminum Dock Tray
  // ---------------------------------------------------------------------------

  private drawDockTray(ctx: CanvasRenderingContext2D, snapshot: GameSnapshot): void {
    const total = snapshot.dockSlots.length;
    if (total === 0) return;

    const first = getDockHolePos(0, total);
    const last = getDockHolePos(total - 1, total);
    const padX = 34;
    const barX = first.x - padX;
    const barW = last.x - first.x + padX * 2;
    const barH = LAYOUT.dockHeight;
    const barY = LAYOUT.dockY - barH * 0.5;

    let filledCount = 0;
    for (const s of snapshot.dockSlots) {
      if (s.screwId !== null || s.reserved) filledCount++;
    }
    const isDanger = filledCount >= total - 1;
    const dangerPulse = isDanger ? 0.5 + 0.5 * Math.sin(snapshot.time * 7.5) : 0;

    ctx.save();

    // Pulsing ruby danger glow when dock is nearly full!
    if (isDanger) {
      ctx.save();
      this.roundedRectPath(ctx, barX - 2, barY - 2, barW + 4, barH + 4, 17);
      ctx.shadowColor = `rgba(255, 52, 86, ${0.55 + dangerPulse * 0.4})`;
      ctx.shadowBlur = 18 + dangerPulse * 10;
      ctx.strokeStyle = `rgba(255, 77, 109, ${0.55 + dangerPulse * 0.45})`;
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.restore();
    }

    // Recessed dark anodized aluminum bar
    this.roundedRectPath(ctx, barX, barY, barW, barH, 15);
    const barGrad = ctx.createLinearGradient(barX, barY, barX, barY + barH);
    barGrad.addColorStop(0, '#2a303c');
    barGrad.addColorStop(0.25, '#1d222c');
    barGrad.addColorStop(0.85, '#141720');
    barGrad.addColorStop(1, '#0e1017');
    ctx.fillStyle = barGrad;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    ctx.fill();
    ctx.shadowBlur = 0;

    // Inner recessed track
    this.roundedRectPath(ctx, barX + 5, barY + 5, barW - 10, barH - 10, 11);
    ctx.fillStyle = isDanger
      ? `rgba(74, 16, 28, ${0.28 + dangerPulse * 0.22})`
      : 'rgba(8, 10, 15, 0.52)';
    ctx.fill();

    // Outer anodized rim
    this.roundedRectPath(ctx, barX, barY, barW, barH, 15);
    ctx.strokeStyle = isDanger
      ? `rgba(255, 92, 120, ${0.65 + dangerPulse * 0.35})`
      : 'rgba(210, 224, 245, 0.22)';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // Circular machined dock sockets + seated screws
    for (const slot of snapshot.dockSlots) {
      const pos = getDockHolePos(slot.index, total);

      // Machined ring chamfer
      ctx.save();
      const outerGrad = ctx.createLinearGradient(pos.x - 16, pos.y - 16, pos.x + 16, pos.y + 16);
      outerGrad.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
      outerGrad.addColorStop(1, 'rgba(220, 232, 250, 0.22)');
      ctx.fillStyle = outerGrad;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 18.2, 0, Math.PI * 2);
      ctx.fill();

      // Deep dark hole bore
      const bore = ctx.createRadialGradient(pos.x, pos.y + 1.5, 2, pos.x, pos.y, 16);
      bore.addColorStop(0, '#07080c');
      bore.addColorStop(0.8, '#141822');
      bore.addColorStop(1, '#222836');
      ctx.fillStyle = bore;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 15.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Seated dock screw
      if (slot.screwId && slot.color) {
        this.drawScrew(ctx, pos.x, pos.y, slot.color, slot.index * 0.45, {
          radius: SCREW_RADIUS * 0.88,
          clickable: false,
          time: snapshot.time,
        });
      }
    }

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Flying Screws, Shockwaves, Hammer Overlay & Floating Callouts
  // ---------------------------------------------------------------------------

  private drawFlyingScrew(
    ctx: CanvasRenderingContext2D,
    f: FlyingScrew,
    time: number,
  ): void {
    const t = clamp01(f.progress);
    const pos = evalQuadBezier(f.fromX, f.fromY, f.ctrlX, f.ctrlY, f.toX, f.toY, t);
    const pal = PALETTE[f.color];

    // Luminous comet trail sampled along Bezier arc behind current position
    ctx.save();
    const trailSteps = 5;
    for (let i = trailSteps; i >= 1; i--) {
      const bt = clamp01(t - i * 0.042);
      const bp = evalQuadBezier(f.fromX, f.fromY, f.ctrlX, f.ctrlY, f.toX, f.toY, bt);
      const frac = 1 - i / (trailSteps + 1);
      ctx.globalAlpha = frac * 0.42;
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(bp.x, bp.y, SCREW_RADIUS * (0.35 + frac * 0.48), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Dynamic 3D pop arc scale
    const arcLift = Math.sin(t * Math.PI);
    const scale = 1 + arcLift * 0.28;

    this.drawScrew(ctx, pos.x, pos.y, f.color, f.angle, {
      radius: SCREW_RADIUS * scale,
      clickable: true,
      elevated: true,
      shadowScale: 1 + arcLift * 0.65,
      time,
    });
  }

  private drawShockwave(ctx: CanvasRenderingContext2D, wave: ShockwaveRing): void {
    const t = clamp01(wave.age / Math.max(0.001, wave.duration));
    const ease = 1 - Math.pow(1 - t, 3);
    const radius = wave.radius + (wave.maxRadius - wave.radius) * ease;
    const alpha = Math.max(0, 1 - t);

    ctx.save();
    // Outer soft glowing halo ring
    ctx.globalAlpha = alpha * 0.45;
    ctx.strokeStyle = wave.color;
    ctx.lineWidth = Math.max(2, (1 - t) * 14);
    ctx.beginPath();
    ctx.arc(wave.x, wave.y, radius, 0, Math.PI * 2);
    ctx.stroke();

    // Crisp bright inner core shockwave ring
    ctx.globalAlpha = alpha * 0.92;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1.2, (1 - t) * 4.2);
    ctx.beginPath();
    ctx.arc(wave.x, wave.y, radius * 0.96, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawHammerOverlay(ctx: CanvasRenderingContext2D, snapshot: GameSnapshot): void {
    const pulse = 0.5 + 0.5 * Math.sin(snapshot.time * 7);
    ctx.save();

    // Subtle cyan targeting banner pulse at top edge of board
    const cx = CANVAS_WIDTH * 0.5;
    const cy = LAYOUT.boardY + 14;
    this.roundedRectPath(ctx, cx - 102, cy - 12, 204, 24, 12);
    ctx.fillStyle = `rgba(12, 26, 38, ${0.78 + pulse * 0.14})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(56, 228, 255, ${0.65 + pulse * 0.35})`;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = '#d6fbff';
    ctx.font = '800 11.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🔨 点击冰封螺丝 / 炸弹 / 顶层板击碎', cx, cy + 0.5);
    ctx.restore();
  }

  private drawCallout(ctx: CanvasRenderingContext2D, c: FloatingCallout): void {
    const t = clamp01(c.age / Math.max(0.001, c.duration));
    // Elastic pop-in (0..0.18), steady float, smooth fade out (0.7..1.0)
    const popScale =
      t < 0.18 ? easeOutBack(t / 0.18) : 1 + Math.sin((t - 0.18) * 3) * 0.02;
    const alpha = t > 0.68 ? Math.max(0, 1 - (t - 0.68) / 0.32) : 1;
    const riseY = -t * 52;

    if (alpha <= 0.01) return;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(c.x, c.y + riseY);
    const totalScale = (c.scale || 1) * popScale;
    ctx.scale(totalScale, totalScale);

    ctx.font = '900 20px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    // Thick dark comic/arcade outline + soft shadow
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.strokeStyle = '#140c1a';
    ctx.lineWidth = 5.5;
    ctx.strokeText(c.text, 0, 0);

    // Bright glossy top-lit fill
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    const textGrad = ctx.createLinearGradient(0, -11, 0, 11);
    textGrad.addColorStop(0, '#ffffff');
    textGrad.addColorStop(0.38, c.color || '#ffd166');
    textGrad.addColorStop(1, c.color || '#ff9f1c');
    ctx.fillStyle = textGrad;
    ctx.fillText(c.text, 0, 0);

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Geometry Utilities
  // ---------------------------------------------------------------------------

  private traceRoundedPolygon(
    ctx: CanvasRenderingContext2D,
    pts: Vec2[],
    radius: number,
  ): void {
    const n = pts.length;
    if (n < 3) return;

    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const next = pts[(i + 1) % n];

      const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
      const d2 = Math.hypot(next.x - curr.x, next.y - curr.y);
      const r = Math.min(radius, d1 * 0.35, d2 * 0.35);

      const startX = curr.x + ((prev.x - curr.x) / (d1 || 1)) * r;
      const startY = curr.y + ((prev.y - curr.y) / (d1 || 1)) * r;
      const endX = curr.x + ((next.x - curr.x) / (d2 || 1)) * r;
      const endY = curr.y + ((next.y - curr.y) / (d2 || 1)) * r;

      if (i === 0) {
        ctx.moveTo(startX, startY);
      } else {
        ctx.lineTo(startX, startY);
      }
      ctx.quadraticCurveTo(curr.x, curr.y, endX, endY);
    }
    ctx.closePath();
  }

  private roundedRectPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  private computeBounds(
    pts: Vec2[],
    fallbackW: number,
    fallbackH: number,
  ): { minX: number; minY: number; maxX: number; maxY: number; w: number; h: number } {
    if (pts.length === 0) {
      return {
        minX: -fallbackW * 0.5,
        minY: -fallbackH * 0.5,
        maxX: fallbackW * 0.5,
        maxY: fallbackH * 0.5,
        w: fallbackW,
        h: fallbackH,
      };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function evalQuadBezier(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  t: number,
): Vec2 {
  const inv = 1 - t;
  return {
    x: inv * inv * x0 + 2 * inv * t * cx + t * t * x1,
    y: inv * inv * y0 + 2 * inv * t * cy + t * t * y1,
  };
}
