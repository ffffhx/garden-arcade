import { SynthAudio } from './audio';
import {
  closestPointOnSegment,
  dist,
  fracturePolygonToShards,
  lineIntersectConvexPolygon,
  makeInitialPolygon,
  pointInConvexPolygon,
  polygonArea,
  polygonCentroid,
  randomPointInConvexPolygon,
  resolveBallInConvexPolygon,
  splitConvexPolygon,
} from './geometry';
import { CAMPAIGN_LEVELS, getLevelConfig } from './levels';
import { GameRenderer } from './renderer';
import { loadStats, saveStats } from './storage';
import {
  ARENA_INITIAL_AREA,
  ARENA_RECT,
  ActiveCut,
  BULLET_TIME_DURATION,
  BULLET_TIME_SCALE,
  Ball,
  CoinParticle,
  FloatingText,
  GRAZE_THRESHOLD_PX,
  GameMode,
  GamePhase,
  GoldVault,
  HIT_STOP_GOLDEN,
  HIT_STOP_NORMAL,
  LOGICAL_H,
  LOGICAL_W,
  LevelConfig,
  MAX_SHIELDS,
  Pickup,
  Shard,
  Shockwave,
  SlashTrail,
  SliceGreedStats,
  SliceResult,
  SparkParticle,
  Vec2,
} from './types';

export interface HudCallbacks {
  onPhaseChange: (phase: GamePhase) => void;
  onHudUpdate: () => void;
  onStatsChange: (stats: SliceGreedStats) => void;
}

export class SliceGreedEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private renderer = new GameRenderer();
  public audio = new SynthAudio();
  private callbacks: HudCallbacks;

  private rafId = 0;
  private lastFrameTs = 0;
  private elapsedTime = 0;
  private nextEntityId = 1;

  // Game state
  public phase: GamePhase = 'title';
  public mode: GameMode = 'campaign';
  public level = 1;
  public levelConfig: LevelConfig = getLevelConfig(1, false);
  public score = 0;
  public levelScore = 0;
  public shields = MAX_SHIELDS;
  public combo = 0;
  public maxRunCombo = 0;
  public comboDecayTimer = 0;
  public goldenCountLevel = 0;
  public goldenCountRun = 0;
  public cutCount = 0;
  public cutPct = 0;
  public highestClearedLevel = 0;
  public stats: SliceGreedStats = loadStats();
  public lastFailReason = '激光线在闭合前被高速弹球撞断';
  public lastSliceResult: SliceResult | null = null;

  // World entities
  public polygon: Vec2[] = makeInitialPolygon();
  public balls: Ball[] = [];
  public pickups: Pickup[] = [];
  public goldVault: GoldVault | null = null;
  public activeCut: ActiveCut | null = null;

  // Spawners
  private vaultSpawnTimer = 0;
  private pickupSpawnTimer = 0;

  // Juice / FX timers
  private hitStopTimer = 0;
  private slowMoTimer = 0;
  private cryoTimer = 0;
  private dangerFlash = 0;
  private goldenFlash = 0;
  private shakeTime = 0;
  private shakeIntensity = 0;
  private severCooldown = 0;
  private pendingClearTimer = 0;

  private shards: Shard[] = [];
  private coins: CoinParticle[] = [];
  private sparks: SparkParticle[] = [];
  private slashTrails: SlashTrail[] = [];
  private shockwaves: Shockwave[] = [];
  private floatingTexts: FloatingText[] = [];

  constructor(canvas: HTMLCanvasElement, callbacks: HudCallbacks) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to initialize 2D canvas context');
    }
    this.ctx = ctx;
    this.callbacks = callbacks;

    this.resizeCanvas();
    window.addEventListener('resize', this.resizeCanvas);
    this.bindPointerEvents();
    this.setupDemoTitleScene();
    this.startLoop();
  }

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.resizeCanvas);
    this.audio.stopLaserHum();
  }

  private resizeCanvas = (): void => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(LOGICAL_W * dpr);
    this.canvas.height = Math.round(LOGICAL_H * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  private clientToLogical(clientX: number, clientY: number): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * LOGICAL_W;
    const y = ((clientY - rect.top) / Math.max(1, rect.height)) * LOGICAL_H;
    return { x, y };
  }

  private bindPointerEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.phase !== 'playing' || this.pendingClearTimer > 0) return;
      if (this.activeCut) return;
      this.audio.unlock();
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events without capture
      }
      const pt = this.clientToLogical(e.clientX, e.clientY);
      this.onPointerStart(e.pointerId, pt);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.phase !== 'playing' || !this.activeCut) return;
      if (this.activeCut.pointerId !== e.pointerId) return;
      const pt = this.clientToLogical(e.clientX, e.clientY);
      this.onPointerMove(pt);
    });

    const finishPointer = (e: PointerEvent) => {
      if (!this.activeCut || this.activeCut.pointerId !== e.pointerId) return;
      const pt = this.clientToLogical(e.clientX, e.clientY);
      this.onPointerEnd(pt);
    };

    this.canvas.addEventListener('pointerup', finishPointer);
    this.canvas.addEventListener('pointercancel', finishPointer);
  }

  private setupDemoTitleScene(): void {
    this.polygon = makeInitialPolygon();
    this.balls = [];
    this.pickups = [];
    this.goldVault = null;
    this.activeCut = null;
    this.shards = [];
    this.coins = [];
    this.sparks = [];
    this.slashTrails = [];
    this.shockwaves = [];
    this.floatingTexts = [];
    this.cutPct = 0;

    // Lively demo balls bouncing behind the title overlay
    this.spawnBall({ kind: 'energy', speed: 165, radius: 15 });
    this.spawnBall({ kind: 'sawblade', speed: 210, radius: 14 });
    this.spawnBall({ kind: 'splitter', speed: 175, radius: 16 });
  }

  public startNewGame(mode: GameMode, startLevel = 1): void {
    this.audio.unlock();
    this.mode = mode;
    this.level = startLevel;
    this.score = 0;
    this.combo = 0;
    this.maxRunCombo = 0;
    this.goldenCountRun = 0;
    this.highestClearedLevel = 0;
    this.shields = MAX_SHIELDS;
    this.stats = saveStats({ incrementPlays: true });
    this.callbacks.onStatsChange(this.stats);
    this.loadLevel(startLevel, true);
  }

  public retryCurrentLevel(): void {
    this.audio.unlock();
    this.shields = MAX_SHIELDS;
    this.combo = 0;
    this.loadLevel(this.level, false);
  }

  public nextLevel(): void {
    this.audio.unlock();
    if (this.mode === 'campaign' && this.level >= CAMPAIGN_LEVELS.length) {
      this.mode = 'endless';
      this.level = 1;
    } else {
      this.level += 1;
    }
    // Restore 1 shield on advancing if damaged, rewarding progression
    if (this.shields < MAX_SHIELDS) {
      this.shields = Math.min(MAX_SHIELDS, this.shields + 1);
    }
    this.loadLevel(this.level, false);
  }

  public returnToTitle(): void {
    this.phase = 'title';
    this.activeCut = null;
    this.audio.stopLaserHum();
    this.setupDemoTitleScene();
    this.callbacks.onPhaseChange('title');
    this.callbacks.onHudUpdate();
  }

  public loadLevel(levelNum: number, resetScore: boolean): void {
    this.level = levelNum;
    this.levelConfig = getLevelConfig(levelNum, this.mode === 'endless');
    if (resetScore) {
      this.score = 0;
    }
    this.levelScore = 0;
    this.goldenCountLevel = 0;
    this.cutCount = 0;
    this.cutPct = 0;
    this.comboDecayTimer = 0;
    this.hitStopTimer = 0;
    this.slowMoTimer = 0;
    this.cryoTimer = 0;
    this.dangerFlash = 0;
    this.goldenFlash = 0;
    this.severCooldown = 0;
    this.pendingClearTimer = 0;
    this.lastSliceResult = null;

    this.polygon = makeInitialPolygon();
    this.balls = [];
    this.pickups = [];
    this.goldVault = null;
    this.activeCut = null;
    this.shards = [];
    this.coins = [];
    this.sparks = [];
    this.slashTrails = [];
    this.shockwaves = [];
    this.floatingTexts = [];

    for (const spec of this.levelConfig.balls) {
      this.spawnBall(spec);
    }

    this.vaultSpawnTimer =
      this.levelConfig.goldVaultInterval > 0 ? Math.min(4.2, this.levelConfig.goldVaultInterval * 0.5) : 0;
    this.pickupSpawnTimer =
      this.levelConfig.pickupInterval > 0 ? Math.min(5.5, this.levelConfig.pickupInterval * 0.55) : 0;

    this.phase = 'playing';
    this.callbacks.onPhaseChange('playing');
    this.callbacks.onHudUpdate();
  }

  private spawnBall(spec: { kind: Ball['kind']; speed: number; radius: number }): void {
    const cx = (ARENA_RECT.left + ARENA_RECT.right) * 0.5;
    const cy = (ARENA_RECT.top + ARENA_RECT.bottom) * 0.5;
    let pos: Vec2 = { x: cx, y: cy };
    for (let i = 0; i < 20; i++) {
      const candidate = randomPointInConvexPolygon(this.polygon, spec.radius + 32);
      if (candidate && this.balls.every((b) => dist(b, candidate) > b.radius + spec.radius + 36)) {
        pos = candidate;
        break;
      }
    }

    // Avoid pure horizontal/vertical angles so bouncing stays lively
    const baseAngle =
      (Math.floor(Math.random() * 4) * Math.PI) / 2 + 0.35 + Math.random() * 0.85;

    this.balls.push({
      id: this.nextEntityId++,
      kind: spec.kind,
      x: pos.x,
      y: pos.y,
      vx: Math.cos(baseAngle) * spec.speed,
      vy: Math.sin(baseAngle) * spec.speed,
      radius: spec.radius,
      baseSpeed: spec.speed,
      angle: Math.random() * Math.PI * 2,
      spinSpeed: spec.kind === 'sawblade' ? 7.5 : 2.2,
      hasSplit: false,
      isChild: false,
      trail: [],
      pulsePhase: Math.random() * Math.PI * 2,
      magnetActive: false,
    });
  }

  private onPointerStart(pointerId: number, pt: Vec2): void {
    const inside = pointInConvexPolygon(pt, this.polygon, 2);
    this.activeCut = {
      pointerId,
      start: { ...pt },
      current: { ...pt },
      entered: false,
      entryPt: null,
      tipPt: null,
      previewExit: null,
      minSurfaceDist: Infinity,
      nearestBallId: null,
      grazing: false,
      startedInside: inside,
    };
  }

  private onPointerMove(pt: Vec2): void {
    if (!this.activeCut || this.phase !== 'playing') return;
    const cut = this.activeCut;
    cut.current = { ...pt };

    const dragLen = dist(cut.start, cut.current);
    if (dragLen < 10) return;

    const hits = lineIntersectConvexPolygon(this.polygon, cut.start, cut.current);
    if (hits.length < 2) {
      // Line doesn't cross polygon
      if (cut.entered) {
        // Keep previously locked entry if still aiming
        cut.tipPt = pt;
      }
      return;
    }

    const h0 = hits[0];
    const h1 = hits[1];

    if (cut.startedInside) {
      // Started inside polygon: anchor entry behind start (tLine <= 0) and exit ahead (tLine >= 0)
      if (!cut.entered) {
        cut.entered = true;
        cut.entryPt = h0.pt;
      }
      cut.entryPt = h0.pt;
      cut.previewExit = h1.pt;

      if (h1.tLine <= 1.02) {
        // Exited boundary! Validate full chord and commit cut.
        this.attemptCommitCut(h0.pt, h1.pt);
      } else {
        cut.tipPt = { ...pt };
        this.evaluateLiveLaserRisk();
      }
      return;
    }

    // Started outside polygon: entry is h0 (first hit forward along drag), exit is h1
    if (h0.tLine < -0.02 || h0.tLine > 1.0) {
      // Haven't entered polygon along forward drag yet
      cut.entered = false;
      cut.entryPt = null;
      cut.tipPt = null;
      cut.previewExit = null;
      return;
    }

    cut.entered = true;
    cut.entryPt = h0.pt;
    cut.previewExit = h1.pt;

    if (h1.tLine <= 1.02) {
      // Pointer has cleanly traversed across the opposite boundary!
      this.attemptCommitCut(h0.pt, h1.pt);
    } else {
      cut.tipPt = { ...pt };
      this.evaluateLiveLaserRisk();
    }
  }

  private onPointerEnd(pt: Vec2): void {
    if (!this.activeCut) return;
    const cut = this.activeCut;
    cut.current = { ...pt };

    // Final check in case pointerup itself jumped across exit boundary
    if (this.phase === 'playing' && dist(cut.start, cut.current) >= 16) {
      const hits = lineIntersectConvexPolygon(this.polygon, cut.start, cut.current);
      if (hits.length === 2) {
        const [h0, h1] = hits;
        const crossed = cut.startedInside
          ? h1.tLine <= 1.05
          : h0.tLine >= -0.05 && h0.tLine <= 1.05 && h1.tLine <= 1.05;
        if (crossed) {
          this.attemptCommitCut(h0.pt, h1.pt);
          return;
        }
      }
    }

    // Safe retraction if released before crossing far boundary
    this.activeCut = null;
    this.audio.stopLaserHum();
  }

  private evaluateLiveLaserRisk(): boolean {
    const cut = this.activeCut;
    if (!cut || !cut.entered || !cut.entryPt || !cut.tipPt) return false;
    if (dist(cut.entryPt, cut.tipPt) < 4) return false;

    let minSurf = Infinity;
    let nearestId: number | null = null;
    let hitBall: Ball | null = null;
    let hitPt: Vec2 = cut.tipPt;

    for (const ball of this.balls) {
      const cp = closestPointOnSegment({ x: ball.x, y: ball.y }, cut.entryPt, cut.tipPt);
      const surfDist = cp.dist - ball.radius;
      if (surfDist < minSurf) {
        minSurf = surfDist;
        nearestId = ball.id;
      }
      if (surfDist <= 1.2) {
        hitBall = ball;
        hitPt = cp.pt;
        break;
      }
    }

    if (hitBall) {
      this.triggerLaserSever(hitPt, hitBall);
      return true;
    }

    if (minSurf < cut.minSurfaceDist) {
      cut.minSurfaceDist = minSurf;
      cut.nearestBallId = nearestId;
    }
    cut.grazing = minSurf <= GRAZE_THRESHOLD_PX || cut.minSurfaceDist <= GRAZE_THRESHOLD_PX;
    return false;
  }

  private triggerLaserSever(impactPt: Vec2, ball: Ball): void {
    if (this.severCooldown > 0 || this.phase !== 'playing') return;
    this.severCooldown = 0.25;
    this.activeCut = null;
    this.combo = 0;
    this.comboDecayTimer = 0;
    this.shields = Math.max(0, this.shields - 1);
    this.dangerFlash = 1.0;
    this.triggerShake(13, 0.34);
    this.audio.playLaserSever();

    // Sparks explosion at impact point
    for (let i = 0; i < 34; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 90 + Math.random() * 260;
      this.sparks.push({
        x: impactPt.x,
        y: impactPt.y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
        color: i % 3 === 0 ? '#ffffff' : i % 2 === 0 ? '#ff4f79' : '#ffb84d',
        size: 2.2 + Math.random() * 3.2,
      });
    }

    this.shockwaves.push({
      x: impactPt.x,
      y: impactPt.y,
      radius: 8,
      maxRadius: 92,
      life: 0.36,
      maxLife: 0.36,
      color: '#ff4f79',
    });

    const kindLabel =
      ball.kind === 'sawblade'
        ? '高速锯齿球'
        : ball.kind === 'splitter'
          ? '分裂球'
          : ball.kind === 'seeker'
            ? '磁力追踪球'
            : '能量弹球';

    this.floatingTexts.push({
      text: this.shields > 0 ? '激光撞断! -1 护盾' : '护盾归零!',
      subtext: `被${kindLabel}截断`,
      x: Math.max(85, Math.min(LOGICAL_W - 85, impactPt.x)),
      y: Math.max(ARENA_RECT.top + 36, impactPt.y - 16),
      vy: -48,
      life: 1.05,
      maxLife: 1.05,
      color: '#ff5d87',
      scale: 1.05,
    });

    this.lastSliceResult = {
      success: false,
      severed: true,
      golden: false,
      cutAreaPct: 0,
      totalCutPct: this.cutPct,
      minSurfaceDist: 0,
      scoreGained: 0,
      crushedBalls: 0,
    };

    this.callbacks.onHudUpdate();

    if (this.shields <= 0) {
      this.lastFailReason = `激光未闭合前被${kindLabel}撞断，3 颗护盾全部耗尽`;
      this.triggerGameOver();
    }
  }

  private attemptCommitCut(entryPt: Vec2, exitPt: Vec2): void {
    const cut = this.activeCut;
    this.activeCut = null;
    this.audio.stopLaserHum();

    if (dist(entryPt, exitPt) < 14) return;

    // 1. Check full chord against all balls (handles ultra-fast flicks too!)
    let chordMinSurf = cut ? cut.minSurfaceDist : Infinity;
    for (const ball of this.balls) {
      const cp = closestPointOnSegment({ x: ball.x, y: ball.y }, entryPt, exitPt);
      const surf = cp.dist - ball.radius;
      if (surf <= 1.2) {
        this.triggerLaserSever(cp.pt, ball);
        return;
      }
      if (surf < chordMinSurf) {
        chordMinSurf = surf;
      }
    }

    // 2. Split convex polygon cleanly
    const split = splitConvexPolygon(this.polygon, entryPt, exitPt);
    if (!split) return;
    const [polyA, polyB] = split;

    const ballsInA = this.balls.filter((b) => pointInConvexPolygon({ x: b.x, y: b.y }, polyA, -1));
    const ballsInB = this.balls.filter((b) => pointInConvexPolygon({ x: b.x, y: b.y }, polyB, -1));
    const areaA = polygonArea(polyA);
    const areaB = polygonArea(polyB);

    let keptPoly: Vec2[];
    let droppedPoly: Vec2[];
    let keptBalls: Ball[];
    let crushedBalls: Ball[];

    if (ballsInA.length === 0 && ballsInB.length > 0) {
      keptPoly = polyB;
      droppedPoly = polyA;
      keptBalls = ballsInB;
      crushedBalls = [];
    } else if (ballsInB.length === 0 && ballsInA.length > 0) {
      keptPoly = polyA;
      droppedPoly = polyB;
      keptBalls = ballsInA;
      crushedBalls = [];
    } else if (areaA >= areaB) {
      // Both sides have balls -> shatter smaller side & crush trapped balls!
      keptPoly = polyA;
      droppedPoly = polyB;
      keptBalls = ballsInA.length > 0 ? ballsInA : this.balls;
      crushedBalls = ballsInA.length > 0 ? ballsInB : [];
    } else {
      keptPoly = polyB;
      droppedPoly = polyA;
      keptBalls = ballsInB.length > 0 ? ballsInB : this.balls;
      crushedBalls = ballsInB.length > 0 ? ballsInA : [];
    }

    const droppedArea = polygonArea(droppedPoly);
    const cutGainPct = droppedArea / ARENA_INITIAL_AREA;
    if (cutGainPct < 0.004) return; // Ignore microscopic grazing sliver

    // 3. Apply new polygon & clamp surviving balls inside
    this.polygon = keptPoly;
    this.balls = keptBalls;
    for (const ball of this.balls) {
      resolveBallInConvexPolygon(ball, this.polygon);
    }

    const remainingArea = polygonArea(this.polygon);
    this.cutPct = Math.max(0, Math.min(1, 1 - remainingArea / ARENA_INITIAL_AREA));
    this.cutCount += 1;

    // 4. Determine Golden Blade (<= 15px graze!) & Combo
    const isGolden = chordMinSurf <= GRAZE_THRESHOLD_PX;
    if (isGolden) {
      this.combo += 1;
      this.goldenCountLevel += 1;
      this.goldenCountRun += 1;
      this.comboDecayTimer = 6.5;
    } else if (cutGainPct >= 0.14) {
      this.combo += 1;
      this.comboDecayTimer = 4.5;
    } else {
      this.combo = Math.max(1, this.combo);
      this.comboDecayTimer = 3.5;
    }
    this.maxRunCombo = Math.max(this.maxRunCombo, this.combo);

    // 5. Score calculation (big cuts + Golden Blade x3 + combo + crushed balls)
    const areaBase = Math.round(cutGainPct * 1200);
    const greedyHalfBonus = cutGainPct >= 0.35 ? Math.round(cutGainPct * 500) : 0;
    const comboMult = 1 + Math.min(this.combo - 1, 8) * 0.25;
    const goldenMult = isGolden ? 3 : 1;
    const crushBonus = crushedBalls.length * 320;
    const scoreGained = Math.round((areaBase + greedyHalfBonus) * comboMult * goldenMult) + crushBonus;

    this.score += scoreGained;
    this.levelScore += scoreGained;

    // 6. Trigger visual & audio juice!
    const dropCenter = polygonCentroid(droppedPoly);
    const cutMid = { x: (entryPt.x + exitPt.x) * 0.5, y: (entryPt.y + exitPt.y) * 0.5 };

    this.shards.push(...fracturePolygonToShards(droppedPoly, entryPt, exitPt, isGolden));
    this.slashTrails.push({
      a: { ...entryPt },
      b: { ...exitPt },
      life: isGolden ? 0.56 : 0.28,
      maxLife: isGolden ? 0.56 : 0.28,
      golden: isGolden,
      width: isGolden ? 10 : 6,
    });

    if (isGolden) {
      // Signature 0.25s Bullet Time + Hit-Stop + Golden Aura!
      this.hitStopTimer = HIT_STOP_GOLDEN;
      this.slowMoTimer = BULLET_TIME_DURATION;
      this.goldenFlash = 1.0;
      this.triggerShake(10, 0.28);
      this.audio.playGoldenBulletTime(this.combo);

      this.shockwaves.push({
        x: cutMid.x,
        y: cutMid.y,
        radius: 12,
        maxRadius: 175,
        life: 0.48,
        maxLife: 0.48,
        color: '#ffd15c',
      });

      const grazePx = Math.max(1, Math.round(chordMinSurf));
      this.floatingTexts.push({
        text: `⚡ 金刀暴击 ×3! +${scoreGained}`,
        subtext: `擦球 ${grazePx}px · 子弹时间 · ${this.combo} 连击`,
        x: Math.max(110, Math.min(LOGICAL_W - 110, dropCenter.x)),
        y: Math.max(ARENA_RECT.top + 48, Math.min(ARENA_RECT.bottom - 48, dropCenter.y)),
        vy: -42,
        life: 1.25,
        maxLife: 1.25,
        color: '#ffe378',
        scale: 1.15,
      });
    } else {
      this.hitStopTimer = HIT_STOP_NORMAL;
      this.triggerShake(cutGainPct > 0.25 ? 6.5 : 3.5, 0.16);
      this.audio.playCrystalShatter(cutGainPct, this.combo);

      const pctLabel = `${(cutGainPct * 100).toFixed(1)}%`;
      this.floatingTexts.push({
        text: cutGainPct >= 0.35 ? `贪心巨切 ${pctLabel}! +${scoreGained}` : `+${scoreGained}`,
        subtext:
          crushedBalls.length > 0
            ? `压碎 ${crushedBalls.length} 球 +${crushBonus}`
            : cutGainPct >= 0.2
              ? `一刀削去 ${pctLabel}`
              : undefined,
        x: Math.max(92, Math.min(LOGICAL_W - 92, dropCenter.x)),
        y: Math.max(ARENA_RECT.top + 42, Math.min(ARENA_RECT.bottom - 42, dropCenter.y)),
        vy: -46,
        life: 0.92,
        maxLife: 0.92,
        color: cutGainPct >= 0.35 ? '#ffd875' : '#6cf2ff',
        scale: cutGainPct >= 0.35 ? 1.08 : 0.94,
      });
    }

    // Burst of flying gold coins from shattered region toward HUD score
    const coinCount = Math.min(28, Math.max(5, Math.round(cutGainPct * 34) * (isGolden ? 2 : 1)));
    this.spawnCoinBurst(dropCenter, coinCount, isGolden);

    // Crushed balls burst
    for (const cb of crushedBalls) {
      this.shockwaves.push({
        x: cb.x,
        y: cb.y,
        radius: 6,
        maxRadius: 72,
        life: 0.35,
        maxLife: 0.35,
        color: '#ff9b54',
      });
      for (let i = 0; i < 16; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 80 + Math.random() * 190;
        this.sparks.push({
          x: cb.x,
          y: cb.y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          life: 0.45,
          maxLife: 0.45,
          color: '#ffd15c',
          size: 3,
        });
      }
    }

    // 7. Capture Timed Gold Vault & Power-up Pickups if sliced off or directly cleaved
    this.checkCapturedObjects(droppedPoly, entryPt, exitPt, isGolden);

    // 8. Check Splitter orb frenzy trigger once territory is cut past 45%
    this.checkSplitterTriggers();

    // 9. Update live high-score stats
    this.stats = saveStats({
      score: this.score,
      combo: this.maxRunCombo,
      goldenSlicesDelta: isGolden ? 1 : 0,
    });
    this.callbacks.onStatsChange(this.stats);

    this.lastSliceResult = {
      success: true,
      severed: false,
      golden: isGolden,
      cutAreaPct: cutGainPct,
      totalCutPct: this.cutPct,
      minSurfaceDist: chordMinSurf,
      scoreGained,
      crushedBalls: crushedBalls.length,
    };

    this.callbacks.onHudUpdate();

    // 10. Check Level Clear (allow 0.55s to savor final shatter / Golden Blade FX!)
    if (this.cutPct >= this.levelConfig.targetPct && this.pendingClearTimer <= 0) {
      this.pendingClearTimer = isGolden ? 0.62 : 0.45;
    }
  }

  private checkCapturedObjects(
    droppedPoly: Vec2[],
    cutA: Vec2,
    cutB: Vec2,
    goldenCut: boolean
  ): void {
    // Timed Gold Vault
    if (this.goldVault) {
      const v = this.goldVault;
      const inDropped = pointInConvexPolygon({ x: v.x, y: v.y }, droppedPoly, -v.radius * 0.4);
      const hitByBlade = closestPointOnSegment({ x: v.x, y: v.y }, cutA, cutB).dist <= v.radius + 8;
      if (inDropped || hitByBlade) {
        const bonus = v.reward * (goldenCut ? 2 : 1);
        this.score += bonus;
        this.levelScore += bonus;
        this.audio.playPickup('vault');
        this.spawnCoinBurst({ x: v.x, y: v.y }, 20, true);
        this.shockwaves.push({
          x: v.x,
          y: v.y,
          radius: 10,
          maxRadius: 120,
          life: 0.42,
          maxLife: 0.42,
          color: '#ffd15c',
        });
        this.floatingTexts.push({
          text: `💰 金库劫掠 +${bonus}!`,
          subtext: goldenCut ? '金刀双倍掠夺' : undefined,
          x: Math.max(96, Math.min(LOGICAL_W - 96, v.x)),
          y: Math.max(ARENA_RECT.top + 38, v.y),
          vy: -52,
          life: 1.15,
          maxLife: 1.15,
          color: '#ffe378',
          scale: 1.1,
        });
        this.goldVault = null;
      } else if (!pointInConvexPolygon({ x: v.x, y: v.y }, this.polygon, 6)) {
        this.goldVault = null;
      }
    }

    // Pickups (Cryo-Slow / Aegis Shield)
    const remainingPickups: Pickup[] = [];
    for (const p of this.pickups) {
      const inDropped = pointInConvexPolygon({ x: p.x, y: p.y }, droppedPoly, -p.radius * 0.5);
      const hitByBlade = closestPointOnSegment({ x: p.x, y: p.y }, cutA, cutB).dist <= p.radius + 8;
      if (inDropped || hitByBlade) {
        if (p.kind === 'slow') {
          this.cryoTimer = 4.8;
          this.audio.playPickup('slow');
          this.floatingTexts.push({
            text: '❄ 冰霜减速 4.8s!',
            x: Math.max(90, Math.min(LOGICAL_W - 90, p.x)),
            y: Math.max(ARENA_RECT.top + 36, p.y),
            vy: -46,
            life: 1.05,
            maxLife: 1.05,
            color: '#7ef2ff',
            scale: 1.02,
          });
        } else {
          this.audio.playPickup('shield');
          if (this.shields < MAX_SHIELDS) {
            this.shields += 1;
            this.floatingTexts.push({
              text: '🛡 护盾修复 +1!',
              x: Math.max(90, Math.min(LOGICAL_W - 90, p.x)),
              y: Math.max(ARENA_RECT.top + 36, p.y),
              vy: -46,
              life: 1.05,
              maxLife: 1.05,
              color: '#4effb2',
              scale: 1.02,
            });
          } else {
            this.score += 500;
            this.levelScore += 500;
            this.floatingTexts.push({
              text: '🛡 满盾溢流 +500!',
              x: Math.max(90, Math.min(LOGICAL_W - 90, p.x)),
              y: Math.max(ARENA_RECT.top + 36, p.y),
              vy: -46,
              life: 1.05,
              maxLife: 1.05,
              color: '#4effb2',
              scale: 1.02,
            });
          }
        }
        this.shockwaves.push({
          x: p.x,
          y: p.y,
          radius: 8,
          maxRadius: 85,
          life: 0.34,
          maxLife: 0.34,
          color: p.kind === 'slow' ? '#67e8ff' : '#4effb2',
        });
      } else if (pointInConvexPolygon({ x: p.x, y: p.y }, this.polygon, 6)) {
        remainingPickups.push(p);
      }
    }
    this.pickups = remainingPickups;
  }

  private checkSplitterTriggers(): void {
    if (this.cutPct < 0.42 || this.balls.length >= 7) return;
    const toAdd: Ball[] = [];
    for (const b of this.balls) {
      if (b.kind === 'splitter' && !b.hasSplit && !b.isChild) {
        b.hasSplit = true;
        b.radius = 12.5;
        b.baseSpeed *= 1.16;
        const angle = Math.atan2(b.vy, b.vx);
        const speed = Math.hypot(b.vx, b.vy) * 1.16;
        b.vx = Math.cos(angle + 0.55) * speed;
        b.vy = Math.sin(angle + 0.55) * speed;

        const child: Ball = {
          id: this.nextEntityId++,
          kind: 'splitter',
          x: b.x + Math.cos(angle - 0.55) * 10,
          y: b.y + Math.sin(angle - 0.55) * 10,
          vx: Math.cos(angle - 0.55) * speed,
          vy: Math.sin(angle - 0.55) * speed,
          radius: 12.5,
          baseSpeed: b.baseSpeed,
          angle: 0,
          spinSpeed: 4.5,
          hasSplit: true,
          isChild: true,
          trail: [],
          pulsePhase: Math.random() * Math.PI * 2,
          magnetActive: false,
        };
        resolveBallInConvexPolygon(child, this.polygon);
        toAdd.push(child);

        this.shockwaves.push({
          x: b.x,
          y: b.y,
          radius: 8,
          maxRadius: 80,
          life: 0.38,
          maxLife: 0.38,
          color: '#c55cff',
        });
        this.floatingTexts.push({
          text: '⚡ 分裂加速!',
          x: Math.max(85, Math.min(LOGICAL_W - 85, b.x)),
          y: Math.max(ARENA_RECT.top + 36, b.y - 16),
          vy: -38,
          life: 0.9,
          maxLife: 0.9,
          color: '#e59bff',
          scale: 0.95,
        });
      }
    }
    this.balls.push(...toAdd);
  }

  private triggerLevelClear(): void {
    this.phase = 'level_clear';
    this.activeCut = null;
    this.audio.playLevelClear();

    const shieldBonus = this.shields * 150;
    const overshootBonus = Math.round(Math.max(0, this.cutPct - this.levelConfig.targetPct) * 2400);
    const totalBonus = shieldBonus + overshootBonus;
    this.score += totalBonus;
    this.levelScore += totalBonus;

    const clearedCount =
      this.mode === 'campaign' ? this.level : CAMPAIGN_LEVELS.length + this.level;
    this.highestClearedLevel = Math.max(this.highestClearedLevel, clearedCount);

    this.stats = saveStats({
      score: this.score,
      clearedLevel: clearedCount,
      combo: this.maxRunCombo,
    });
    this.callbacks.onStatsChange(this.stats);
    this.callbacks.onPhaseChange('level_clear');
    this.callbacks.onHudUpdate();
  }

  private triggerGameOver(): void {
    this.phase = 'game_over';
    this.activeCut = null;
    this.audio.playGameOver();

    this.stats = saveStats({
      score: this.score,
      combo: this.maxRunCombo,
    });
    this.callbacks.onStatsChange(this.stats);
    this.callbacks.onPhaseChange('game_over');
    this.callbacks.onHudUpdate();
  }

  private spawnCoinBurst(origin: Vec2, count: number, golden: boolean): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 190;
      this.coins.push({
        x: origin.x + (Math.random() - 0.5) * 32,
        y: origin.y + (Math.random() - 0.5) * 32,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 45,
        targetX: LOGICAL_W * 0.5,
        targetY: 34,
        life: 0.65 + Math.random() * 0.35,
        maxLife: 1.0,
        size: golden ? 6.2 : 5,
        golden,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  private triggerShake(intensity: number, duration: number): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTime = Math.max(this.shakeTime, duration);
  }

  private startLoop(): void {
    this.lastFrameTs = performance.now();
    const tick = (now: number) => {
      const realDt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTs) / 1000));
      this.lastFrameTs = now;
      this.update(realDt);
      this.draw();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private update(realDt: number): void {
    this.elapsedTime += realDt;

    if (this.severCooldown > 0) this.severCooldown = Math.max(0, this.severCooldown - realDt);
    if (this.pendingClearTimer > 0 && this.phase === 'playing') {
      this.pendingClearTimer = Math.max(0, this.pendingClearTimer - realDt);
      if (this.pendingClearTimer === 0) {
        this.triggerLevelClear();
      }
    }
    if (this.dangerFlash > 0) this.dangerFlash = Math.max(0, this.dangerFlash - realDt * 2.4);
    if (this.goldenFlash > 0) this.goldenFlash = Math.max(0, this.goldenFlash - realDt * 2.8);
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - realDt);
      if (this.shakeTime === 0) this.shakeIntensity = 0;
    }

    // Hit-stop pauses simulation briefly for crisp impact punch
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - realDt);
      return;
    }

    // Bullet time runs for exact 0.25s real time
    let simScale = 1;
    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - realDt);
      simScale = BULLET_TIME_SCALE;
    }

    const simDt = realDt * simScale;

    if (this.cryoTimer > 0 && this.phase === 'playing') {
      this.cryoTimer = Math.max(0, this.cryoTimer - realDt);
    }

    if (this.comboDecayTimer > 0 && this.phase === 'playing') {
      this.comboDecayTimer = Math.max(0, this.comboDecayTimer - realDt);
      if (this.comboDecayTimer === 0 && this.combo > 0) {
        this.combo = 0;
        this.callbacks.onHudUpdate();
      }
    }

    // Update balls (both on title demo & playing)
    if (this.phase === 'playing' || this.phase === 'title') {
      const cryoMult = this.cryoTimer > 0 ? 0.45 : 1;
      const ballDt = simDt * cryoMult;

      for (const b of this.balls) {
        // Magnetic Seeker steers gently toward active laser tip!
        b.magnetActive = false;
        if (
          this.phase === 'playing' &&
          b.kind === 'seeker' &&
          this.activeCut?.entered &&
          this.activeCut.tipPt
        ) {
          const tx = this.activeCut.tipPt.x - b.x;
          const ty = this.activeCut.tipPt.y - b.y;
          const d = Math.hypot(tx, ty);
          if (d > 8 && d < 240) {
            b.magnetActive = true;
            const speed = Math.hypot(b.vx, b.vy) || b.baseSpeed;
            const pull = 2.35 * ballDt;
            const nvx = b.vx + (tx / d) * speed * pull;
            const nvy = b.vy + (ty / d) * speed * pull;
            const nLen = Math.hypot(nvx, nvy) || 1;
            b.vx = (nvx / nLen) * speed;
            b.vy = (nvy / nLen) * speed;
          }
        }

        b.x += b.vx * ballDt;
        b.y += b.vy * ballDt;
        b.angle += b.spinSpeed * ballDt;

        const bounced = resolveBallInConvexPolygon(b, this.polygon);
        if (bounced && b.kind === 'splitter' && !b.hasSplit) {
          // Splitter subtly builds momentum on bounces up to 1.25x
          const curSpd = Math.hypot(b.vx, b.vy);
          const cap = b.baseSpeed * 1.25;
          if (curSpd < cap && curSpd > 1) {
            const nextSpd = Math.min(cap, curSpd * 1.03);
            b.vx = (b.vx / curSpd) * nextSpd;
            b.vy = (b.vy / curSpd) * nextSpd;
          }
        }

        b.trail.push({ x: b.x, y: b.y });
        if (b.trail.length > 8) {
          b.trail.shift();
        }
      }

      // Live laser collision check against moving balls
      if (this.phase === 'playing' && this.activeCut?.entered && this.activeCut.entryPt && this.activeCut.tipPt) {
        const severed = this.evaluateLiveLaserRisk();
        if (!severed && this.activeCut?.entryPt && this.activeCut.tipPt) {
          const lenNorm = Math.min(1, dist(this.activeCut.entryPt, this.activeCut.tipPt) / 360);
          this.audio.updateLaserHum(true, lenNorm, this.activeCut.grazing);
        }
      } else {
        this.audio.updateLaserHum(false, 0, false);
      }
    }

    // Update Gold Vault & Pickups (playing only)
    if (this.phase === 'playing') {
      this.updateSpawners(realDt);
    }

    // Update FX particles
    this.updateEffects(simDt, realDt);
  }

  private updateSpawners(dt: number): void {
    // Timed Gold Vault
    if (this.goldVault) {
      this.goldVault.life -= dt;
      if (this.goldVault.life <= 0) {
        this.goldVault = null;
      }
    } else if (this.levelConfig.goldVaultInterval > 0 && this.cutPct < this.levelConfig.targetPct - 0.08) {
      this.vaultSpawnTimer -= dt;
      if (this.vaultSpawnTimer <= 0) {
        const pt = randomPointInConvexPolygon(this.polygon, 32);
        if (pt) {
          this.goldVault = {
            id: this.nextEntityId++,
            x: pt.x,
            y: pt.y,
            radius: 23,
            reward: 500 + this.level * 60,
            life: 8.5,
            maxLife: 8.5,
            phase: Math.random() * Math.PI * 2,
          };
        }
        this.vaultSpawnTimer = this.levelConfig.goldVaultInterval;
      }
    }

    // Pickups (Cryo-Slow / Shield)
    this.pickups = this.pickups.filter((p) => {
      p.life -= dt;
      return p.life > 0;
    });

    if (
      this.levelConfig.pickupInterval > 0 &&
      this.pickups.length < 1 &&
      this.cutPct < this.levelConfig.targetPct - 0.08
    ) {
      this.pickupSpawnTimer -= dt;
      if (this.pickupSpawnTimer <= 0) {
        const pt = randomPointInConvexPolygon(this.polygon, 28);
        if (pt) {
          const kind = this.shields < MAX_SHIELDS && Math.random() < 0.55 ? 'shield' : 'slow';
          this.pickups.push({
            id: this.nextEntityId++,
            kind,
            x: pt.x,
            y: pt.y,
            radius: 17,
            life: 9.5,
            maxLife: 9.5,
            phase: Math.random() * Math.PI * 2,
          });
        }
        this.pickupSpawnTimer = this.levelConfig.pickupInterval;
      }
    }
  }

  private updateEffects(simDt: number, realDt: number): void {
    this.shards = this.shards.filter((s) => {
      s.life -= realDt;
      s.x += s.vx * simDt;
      s.y += s.vy * simDt;
      s.vy += 320 * simDt;
      s.angle += s.vAngle * simDt;
      return s.life > 0;
    });

    this.coins = this.coins.filter((c) => {
      c.life -= realDt;
      c.phase += realDt * 18;
      // Homing arc up toward HUD score
      const dx = c.targetX - c.x;
      const dy = c.targetY - c.y;
      c.vx += dx * 4.2 * realDt;
      c.vy += dy * 4.2 * realDt;
      c.vx *= 0.94;
      c.vy *= 0.94;
      c.x += c.vx * realDt;
      c.y += c.vy * realDt;
      return c.life > 0;
    });

    this.sparks = this.sparks.filter((sp) => {
      sp.life -= realDt;
      sp.x += sp.vx * simDt;
      sp.y += sp.vy * simDt;
      sp.vx *= 0.96;
      sp.vy *= 0.96;
      return sp.life > 0;
    });

    this.slashTrails = this.slashTrails.filter((tr) => {
      tr.life -= realDt;
      return tr.life > 0;
    });

    this.shockwaves = this.shockwaves.filter((w) => {
      w.life -= realDt;
      const p = 1 - Math.max(0, w.life / w.maxLife);
      w.radius = 8 + (w.maxRadius - 8) * (1 - Math.pow(1 - p, 2));
      return w.life > 0;
    });

    this.floatingTexts = this.floatingTexts.filter((ft) => {
      ft.life -= realDt;
      ft.y += ft.vy * realDt;
      ft.vy *= 0.95;
      return ft.life > 0;
    });
  }

  private draw(): void {
    const shakeX = this.shakeIntensity > 0 ? (Math.random() * 2 - 1) * this.shakeIntensity : 0;
    const shakeY = this.shakeIntensity > 0 ? (Math.random() * 2 - 1) * this.shakeIntensity : 0;

    this.renderer.render(this.ctx, {
      time: this.elapsedTime,
      polygon: this.polygon,
      balls: this.balls,
      pickups: this.pickups,
      goldVault: this.goldVault,
      activeCut: this.activeCut,
      shards: this.shards,
      coins: this.coins,
      sparks: this.sparks,
      slashTrails: this.slashTrails,
      shockwaves: this.shockwaves,
      floatingTexts: this.floatingTexts,
      slowMoTimer: this.slowMoTimer,
      cryoTimer: this.cryoTimer,
      dangerFlash: this.dangerFlash,
      goldenFlash: this.goldenFlash,
      shakeX,
      shakeY,
      cutCount: this.cutCount,
      level: this.level,
      cutPct: this.cutPct,
      targetPct: this.levelConfig.targetPct,
      showGuide: this.phase === 'playing' && this.mode === 'campaign' && this.level === 1 && this.cutCount === 0,
    });
  }

  public getStatusLabel(): string {
    if (this.slowMoTimer > 0) return '⚡ 子弹时间金刀 ×3!';
    if (this.cryoTimer > 0) return `❄ 冰霜减速 ${this.cryoTimer.toFixed(1)}s`;
    if (this.goldVault) return `💰 金库区 ${this.goldVault.life.toFixed(1)}s`;
    if (this.pickups.length > 0) {
      return this.pickups[0].kind === 'slow' ? '❄ 场地出现减速核' : '🛡 场地出现护盾核';
    }
    return this.levelConfig.hint;
  }

  public getDebugSnapshot() {
    return {
      phase: this.phase,
      mode: this.mode,
      level: this.level,
      levelName: this.levelConfig.name,
      score: this.score,
      levelScore: this.levelScore,
      shields: this.shields,
      combo: this.combo,
      maxRunCombo: this.maxRunCombo,
      goldenCountLevel: this.goldenCountLevel,
      goldenCountRun: this.goldenCountRun,
      cutCount: this.cutCount,
      cutPct: Number(this.cutPct.toFixed(4)),
      targetPct: this.levelConfig.targetPct,
      slowMoTimer: Number(this.slowMoTimer.toFixed(3)),
      cryoTimer: Number(this.cryoTimer.toFixed(3)),
      polygon: this.polygon.map((p) => ({ x: Number(p.x.toFixed(2)), y: Number(p.y.toFixed(2)) })),
      balls: this.balls.map((b) => ({
        id: b.id,
        kind: b.kind,
        x: Number(b.x.toFixed(2)),
        y: Number(b.y.toFixed(2)),
        vx: Number(b.vx.toFixed(2)),
        vy: Number(b.vy.toFixed(2)),
        radius: b.radius,
      })),
      lastSliceResult: this.lastSliceResult,
      stats: this.stats,
    };
  }
}
