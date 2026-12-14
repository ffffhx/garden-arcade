// Core deterministic simulation & physics engine for
// 《弹球印钞机：倍率弹珠台》 (Multiplier Pinball)
// Zero DOM dependencies — runs identically in Browser and Node (Monte Carlo sim).

import { DRAFT_CARDS, GADGET_META } from './cards';
import { SeededRNG, generateRandomSeed, getTodaySeedString } from './prng';
import { SpatialHashGrid } from './spatialHash';
import { buildShareCode } from './storage';
import {
  BALL_RADIUS,
  BASE_BALL_SPEED,
  CELL_H,
  CELL_W,
  DANGER_BREACH_ROW,
  DANGER_LINE_Y,
  DEFAULT_BALANCE,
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
  GRAVITY_Y,
  GRID_COLS,
  GRID_GAP,
  GRID_PAD_X,
  GRID_ROW_STEP,
  GRID_TOP_Y,
  HARD_BALL_CAP,
  LAUNCHER_MAX_X,
  LAUNCHER_MIN_X,
  LAUNCHER_Y,
  MAX_SIM_DT,
  type AimPreview,
  type BalanceConfig,
  type Ball,
  type Brick,
  type BrickKind,
  type CardId,
  type DraftCard,
  type Gadget,
  type GadgetKind,
  type GamePhase,
  type GameSnapshot,
  type MetaUpgrades,
  type RunPassives,
  type SimEvent
} from './types';

const AIM_MIN_ANGLE = -Math.PI + 0.14;
const AIM_MAX_ANGLE = -0.14;
const LAUNCH_INTERVAL = 0.048;
const AIRSTRIKE_COMBO_STEP = 55;
const ROTATE_ANGLE = 0.42; // ~24 degrees
const MIN_NORMAL_SPEED = 420;
const MAX_NORMAL_SPEED = 940;
const MIN_OVERDRIVE_SPEED = 620;
const MAX_OVERDRIVE_SPEED = 1100;
const MIN_ABS_VY = 65;

interface CollisionHit {
  hit: boolean;
  nx: number;
  ny: number;
  pen: number;
}

interface RayHit {
  hit: boolean;
  t: number;
  nx: number;
  ny: number;
}

interface TriVerts {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  cx: number;
  cy: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function defaultUpgrades(): MetaUpgrades {
  return {
    startBalls: 0,
    baseDamage: 0,
    splitCap: 0,
    startGadget: 0
  };
}

function defaultPassives(): RunPassives {
  return {
    bonusBalls: 0,
    bonusDamage: 0,
    laserChance: 0,
    laserPierce: 2,
    critChance: 0,
    critMult: 2.2,
    airstrikeLevel: 0,
    gateCapBonus: 0,
    maxBallsBonus: 0,
    feverBoostLevel: 0
  };
}

function isTriangleKind(kind: BrickKind): boolean {
  return kind === 'tri_tl' || kind === 'tri_tr' || kind === 'tri_bl' || kind === 'tri_br';
}

/**
 * Returns triangle vertices in clockwise order in screen coordinates (+X right, +Y down)
 * so that for any edge E = B - A, the outward normal is (Ey, -Ex).
 */
function fillTriangleVerts(b: Brick, out: TriVerts): void {
  const x = b.x;
  const y = b.y;
  const x2 = x + b.w;
  const y2 = y + b.h;
  switch (b.kind) {
    case 'tri_tl':
      // right-angle at top-left (x,y); hypotenuse bottom-right
      out.ax = x;
      out.ay = y;
      out.bx = x2;
      out.by = y;
      out.cx = x;
      out.cy = y2;
      break;
    case 'tri_tr':
      // right-angle at top-right (x+w,y); hypotenuse bottom-left
      out.ax = x;
      out.ay = y;
      out.bx = x2;
      out.by = y;
      out.cx = x2;
      out.cy = y2;
      break;
    case 'tri_bl':
      // right-angle at bottom-left (x,y+h); hypotenuse top-right
      out.ax = x;
      out.ay = y;
      out.bx = x2;
      out.by = y2;
      out.cx = x;
      out.cy = y2;
      break;
    case 'tri_br':
    default:
      // right-angle at bottom-right (x+w,y+h); hypotenuse top-left
      out.ax = x2;
      out.ay = y;
      out.bx = x2;
      out.by = y2;
      out.cx = x;
      out.cy = y2;
      break;
  }
}

function circleVsAABB(
  cx: number,
  cy: number,
  r: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  out: CollisionHit
): boolean {
  const qx = clamp(cx, bx, bx + bw);
  const qy = clamp(cy, by, by + bh);
  const dx = cx - qx;
  const dy = cy - qy;
  const d2 = dx * dx + dy * dy;

  if (d2 >= r * r) {
    out.hit = false;
    return false;
  }

  if (d2 > 1e-8) {
    const d = Math.sqrt(d2);
    out.hit = true;
    out.nx = dx / d;
    out.ny = dy / d;
    out.pen = r - d;
    return true;
  }

  // Center inside AABB: push out along nearest face
  const dLeft = cx - bx;
  const dRight = bx + bw - cx;
  const dTop = cy - by;
  const dBottom = by + bh - cy;
  const m = Math.min(dLeft, dRight, dTop, dBottom);
  out.hit = true;
  if (m === dTop) {
    out.nx = 0;
    out.ny = -1;
    out.pen = r + dTop;
  } else if (m === dBottom) {
    out.nx = 0;
    out.ny = 1;
    out.pen = r + dBottom;
  } else if (m === dLeft) {
    out.nx = -1;
    out.ny = 0;
    out.pen = r + dLeft;
  } else {
    out.nx = 1;
    out.ny = 0;
    out.pen = r + dRight;
  }
  return true;
}

function closestPointOnSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): [number, number, number] {
  const ex = x2 - x1;
  const ey = y2 - y1;
  const len2 = ex * ex + ey * ey;
  if (len2 <= 1e-10) {
    const dx = px - x1;
    const dy = py - y1;
    return [x1, y1, dx * dx + dy * dy];
  }
  const t = clamp(((px - x1) * ex + (py - y1) * ey) / len2, 0, 1);
  const qx = x1 + ex * t;
  const qy = y1 + ey * t;
  const dx = px - qx;
  const dy = py - qy;
  return [qx, qy, dx * dx + dy * dy];
}

function circleVsTriangle(
  cx: number,
  cy: number,
  r: number,
  v: TriVerts,
  out: CollisionHit
): boolean {
  const { ax, ay, bx, by, cx: vx, cy: vy } = v;

  // Test all 3 edges
  const [q0x, q0y, d0] = closestPointOnSegment(cx, cy, ax, ay, bx, by);
  const [q1x, q1y, d1] = closestPointOnSegment(cx, cy, bx, by, vx, vy);
  const [q2x, q2y, d2] = closestPointOnSegment(cx, cy, vx, vy, ax, ay);

  let bestQx = q0x;
  let bestQy = q0y;
  let bestD2 = d0;
  let bestEdge = 0;

  if (d1 < bestD2) {
    bestD2 = d1;
    bestQx = q1x;
    bestQy = q1y;
    bestEdge = 1;
  }
  if (d2 < bestD2) {
    bestD2 = d2;
    bestQx = q2x;
    bestQy = q2y;
    bestEdge = 2;
  }

  // Check if circle center is inside the clockwise triangle
  const c0 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const c1 = (vx - bx) * (cy - by) - (vy - by) * (cx - bx);
  const c2 = (ax - vx) * (cy - vy) - (ay - vy) * (cx - vx);
  const inside = c0 >= 0 && c1 >= 0 && c2 >= 0;

  if (!inside && bestD2 >= r * r) {
    out.hit = false;
    return false;
  }

  if (!inside && bestD2 > 1e-8) {
    const d = Math.sqrt(bestD2);
    out.hit = true;
    out.nx = (cx - bestQx) / d;
    out.ny = (cy - bestQy) / d;
    out.pen = r - d;
    return true;
  }

  // Inside or directly on boundary: push out along nearest edge's outward normal
  let ex: number;
  let ey: number;
  if (bestEdge === 0) {
    ex = bx - ax;
    ey = by - ay;
  } else if (bestEdge === 1) {
    ex = vx - bx;
    ey = vy - by;
  } else {
    ex = ax - vx;
    ey = ay - vy;
  }
  const len = Math.hypot(ex, ey) || 1;
  out.hit = true;
  out.nx = ey / len;
  out.ny = -ex / len;
  out.pen = r + Math.sqrt(bestD2);
  return true;
}

function raycastCircle(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  cx: number,
  cy: number,
  r: number,
  maxT: number,
  best: RayHit
): void {
  const fx = ox - cx;
  const fy = oy - cy;
  const b = fx * dx + fy * dy;
  const c = fx * fx + fy * fy - r * r;
  if (c <= 0) return; // already inside
  if (b > 0) return; // moving away
  const disc = b * b - c;
  if (disc < 0) return;
  const t = -b - Math.sqrt(disc);
  if (t >= 0 && t < best.t && t <= maxT) {
    const hx = ox + dx * t;
    const hy = oy + dy * t;
    const nx = hx - cx;
    const ny = hy - cy;
    const inv = 1 / (Math.hypot(nx, ny) || 1);
    best.hit = true;
    best.t = t;
    best.nx = nx * inv;
    best.ny = ny * inv;
  }
}

function raycastOffsetEdge(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: number,
  maxT: number,
  best: RayHit
): void {
  const ex = x2 - x1;
  const ey = y2 - y1;
  const len2 = ex * ex + ey * ey;
  if (len2 <= 1e-8) return;
  const len = Math.sqrt(len2);
  const nx = ey / len;
  const ny = -ex / len;

  const denom = dx * nx + dy * ny;
  if (denom >= -1e-6) return; // moving away or parallel

  const ax = x1 + nx * r;
  const ay = y1 + ny * r;
  const t = ((ax - ox) * nx + (ay - oy) * ny) / denom;
  if (t < 0 || t >= best.t || t > maxT) return;

  const hx = ox + dx * t;
  const hy = oy + dy * t;
  const u = ((hx - ax) * ex + (hy - ay) * ey) / len2;
  if (u < 0 || u > 1) return;

  best.hit = true;
  best.t = t;
  best.nx = nx;
  best.ny = ny;
}

function raycastSweptCircleVsAABB(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  r: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  maxT: number,
  best: RayHit
): void {
  const x2 = bx + bw;
  const y2 = by + bh;
  // 4 clockwise edges (top, right, bottom, left)
  raycastOffsetEdge(ox, oy, dx, dy, bx, by, x2, by, r, maxT, best);
  raycastOffsetEdge(ox, oy, dx, dy, x2, by, x2, y2, r, maxT, best);
  raycastOffsetEdge(ox, oy, dx, dy, x2, y2, bx, y2, r, maxT, best);
  raycastOffsetEdge(ox, oy, dx, dy, bx, y2, bx, by, r, maxT, best);
  // 4 corner caps
  raycastCircle(ox, oy, dx, dy, bx, by, r, maxT, best);
  raycastCircle(ox, oy, dx, dy, x2, by, r, maxT, best);
  raycastCircle(ox, oy, dx, dy, x2, y2, r, maxT, best);
  raycastCircle(ox, oy, dx, dy, bx, y2, r, maxT, best);
}

function raycastSweptCircleVsTriangle(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  r: number,
  v: TriVerts,
  maxT: number,
  best: RayHit
): void {
  raycastOffsetEdge(ox, oy, dx, dy, v.ax, v.ay, v.bx, v.by, r, maxT, best);
  raycastOffsetEdge(ox, oy, dx, dy, v.bx, v.by, v.cx, v.cy, r, maxT, best);
  raycastOffsetEdge(ox, oy, dx, dy, v.cx, v.cy, v.ax, v.ay, r, maxT, best);
  raycastCircle(ox, oy, dx, dy, v.ax, v.ay, r, maxT, best);
  raycastCircle(ox, oy, dx, dy, v.bx, v.by, r, maxT, best);
  raycastCircle(ox, oy, dx, dy, v.cx, v.cy, r, maxT, best);
}

function raycastOBB(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  gx: number,
  gy: number,
  angle: number,
  halfW: number,
  halfH: number,
  maxT: number
): number {
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  const rx = ox - gx;
  const ry = oy - gy;
  const lox = rx * cos - ry * sin;
  const loy = rx * sin + ry * cos;
  const ldx = dx * cos - dy * sin;
  const ldy = dx * sin + dy * cos;

  let tMin = 0;
  let tMax = maxT;

  if (Math.abs(ldx) < 1e-7) {
    if (lox < -halfW || lox > halfW) return -1;
  } else {
    const inv = 1 / ldx;
    let t1 = (-halfW - lox) * inv;
    let t2 = (halfW - lox) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return -1;
  }

  if (Math.abs(ldy) < 1e-7) {
    if (loy < -halfH || loy > halfH) return -1;
  } else {
    const inv = 1 / ldy;
    let t1 = (-halfH - loy) * inv;
    let t2 = (halfH - loy) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return -1;
  }

  return tMin;
}

export class GameEngine {
  public phase: GamePhase = 'title';
  public mode: 'standard' | 'daily' = 'standard';
  public seed = '';
  public wave = 1;
  public score = 0;
  public runCash = 0;
  public combo = 0;
  public maxCombo = 0;
  public bricks: Brick[] = [];
  public gadgets: Gadget[] = [];
  public balls: Ball[] = [];
  public launcherX = (FIELD_LEFT + FIELD_RIGHT) * 0.5;
  public nextLauncherX = (FIELD_LEFT + FIELD_RIGHT) * 0.5;
  public speedMult: 1 | 2 | 4 = 1;
  public feverActive = false;
  public feverTimer = 0;
  public feverMultiplier = DEFAULT_BALANCE.feverBaseMultiplier;
  public passives: RunPassives = defaultPassives();
  public draftCards: DraftCard[] = [];
  public selectedGadgetId: number | null = null;
  public draggingGadgetId: number | null = null;
  public peakBalls = 0;
  public peakBallsWave = 0;
  public hasFiredOnce = false;
  public placedFirstGadget = false;
  public balance: BalanceConfig;
  public upgrades: MetaUpgrades;
  public queuedBalls = 0;
  public totalLaunchBalls = DEFAULT_BALANCE.baseStartBalls;
  public airstrikeCounter = 0;
  public time = 0;

  private rng: SeededRNG;
  private nextEntityId = 1;
  private launchAngle = -Math.PI * 0.5;
  private launchTimer = 0;
  private launchIndex = 0;
  private firstReturnCaptured = false;
  private emptyClearTimer = 0;
  private feverTriggeredThisWave = false;
  private brickGrid = new SpatialHashGrid(48);
  private brickMap = new Map<number, Brick>();
  private brickGridDirty = true;
  private querySet = new Set<number>();
  private hitBuf: CollisionHit = { hit: false, nx: 0, ny: 0, pen: 0 };
  private triBuf: TriVerts = { ax: 0, ay: 0, bx: 0, by: 0, cx: 0, cy: 0 };

  constructor(
    upgrades?: MetaUpgrades,
    options?: {
      mode?: 'standard' | 'daily';
      seed?: string;
      balance?: Partial<BalanceConfig>;
      startImmediately?: boolean;
    }
  ) {
    this.upgrades = upgrades ? { ...upgrades } : defaultUpgrades();
    this.balance = { ...DEFAULT_BALANCE, ...(options?.balance || {}) };
    this.mode = options?.mode ?? 'standard';
    this.seed =
      options?.seed ?? (this.mode === 'daily' ? getTodaySeedString() : generateRandomSeed());
    this.rng = new SeededRNG(this.seed);
    this.feverMultiplier = this.balance.feverBaseMultiplier;

    this.startRun(this.upgrades, { mode: this.mode, seed: this.seed });
    if (!options?.startImmediately) {
      this.phase = 'title';
    }
  }

  public startRun(
    upgrades: MetaUpgrades,
    options?: { mode?: 'standard' | 'daily'; seed?: string }
  ): void {
    this.upgrades = { ...upgrades };
    this.mode = options?.mode ?? 'standard';
    this.seed =
      options?.seed ?? (this.mode === 'daily' ? getTodaySeedString() : generateRandomSeed());
    this.rng = new SeededRNG(this.seed);

    this.nextEntityId = 1;
    this.wave = 1;
    this.score = 0;
    this.runCash = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.bricks = [];
    this.brickMap.clear();
    this.gadgets = [];
    this.balls = [];
    this.launcherX = (FIELD_LEFT + FIELD_RIGHT) * 0.5;
    this.nextLauncherX = this.launcherX;
    this.speedMult = 1;
    this.feverActive = false;
    this.feverTimer = 0;
    this.feverMultiplier = this.balance.feverBaseMultiplier;
    this.passives = defaultPassives();
    this.draftCards = [];
    this.selectedGadgetId = null;
    this.draggingGadgetId = null;
    this.peakBalls = 0;
    this.peakBallsWave = 0;
    this.hasFiredOnce = false;
    this.placedFirstGadget = false;
    this.queuedBalls = 0;
    this.totalLaunchBalls = this.computeWaveLaunchBalls();
    this.airstrikeCounter = 0;
    this.time = 0;
    this.launchAngle = -Math.PI * 0.5;
    this.launchTimer = 0;
    this.launchIndex = 0;
    this.firstReturnCaptured = false;
    this.emptyClearTimer = 0;
    this.feverTriggeredThisWave = false;

    // Starter gadgets for instant Wave 1 dopamine
    const centerKind: GadgetKind = this.upgrades.startGadget >= 3 ? 'gate_x3' : 'gate_x2';
    this.gadgets.push(this.createGadget(centerKind, 225, 452, 0));

    if (this.upgrades.startGadget >= 1) {
      this.gadgets.push(this.createGadget('bumper', 150, 388, 0));
    }
    if (this.upgrades.startGadget >= 2) {
      this.gadgets.push(this.createGadget('gate_x2', 305, 384, 0));
    }

    // Wave 1 spawns 3 inviting rows (rows 0, 1, 2) with crisp low HP so Shot 1 shatters 5+ bricks!
    this.spawnBrickRow(0, 1, true);
    this.spawnBrickRow(1, 1, true);
    this.spawnBrickRow(2, 1, true);
    this.brickGridDirty = true;

    this.phase = 'aiming';
  }

  public getSnapshot(): GameSnapshot {
    const ballThresh = this.getFeverBallThreshold();
    const comboThresh = this.getFeverComboThreshold();
    const feverProgress = this.feverActive
      ? 1
      : clamp(Math.max(this.balls.length / ballThresh, this.combo / comboThresh), 0, 1);

    return {
      phase: this.phase,
      mode: this.mode,
      seed: this.seed,
      wave: this.wave,
      score: Math.floor(this.score),
      runCash: Math.floor(this.runCash),
      combo: this.combo,
      maxCombo: this.maxCombo,
      activeBalls: this.balls.length,
      queuedBalls: this.queuedBalls,
      totalLaunchBalls: this.totalLaunchBalls,
      peakBalls: this.peakBalls,
      peakBallsWave: this.peakBallsWave,
      maxBallsCap: this.getMaxActiveBalls(),
      feverActive: this.feverActive,
      feverMultiplier: this.feverMultiplier,
      feverProgress,
      speedMult: this.speedMult,
      launcherX: this.launcherX,
      bricksCount: this.bricks.length,
      gadgetsCount: this.gadgets.length,
      dangerProximity: this.getDangerProximity(),
      dangerRowsLeft: this.getMinRowsToDanger(),
      dangerLevel: this.getDangerLevel(),
      airstrikeCharge:
        this.passives.airstrikeLevel > 0
          ? (this.airstrikeCounter % AIRSTRIKE_COMBO_STEP) / AIRSTRIKE_COMBO_STEP
          : 0,
      airstrikeEnabled: this.passives.airstrikeLevel > 0,
      draftCards: this.draftCards.slice(),
      passives: { ...this.passives },
      shareCode: buildShareCode({
        seed: this.seed,
        wave: this.wave,
        score: this.score,
        maxBalls: this.peakBalls
      }),
      hasFiredOnce: this.hasFiredOnce,
      placedFirstGadget: this.placedFirstGadget
    };
  }

  public computeAimPreview(angleRad: number): AimPreview {
    const angle = clamp(angleRad, AIM_MIN_ANGLE, AIM_MAX_ANGLE);
    const ox = this.launcherX;
    const oy = LAUNCHER_Y;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);

    const primary = this.castPreviewRay(ox, oy, dx, dy, 1200);
    const hx = ox + dx * primary.t;
    const hy = oy + dy * primary.t;

    // Detect whether the primary ray passes through a multiplier gate (or hits a prism)
    let targetGateId: number | undefined = primary.prismId;
    let closestGateT = primary.t;
    for (let i = 0; i < this.gadgets.length; i++) {
      const g = this.gadgets[i];
      if (g.kind !== 'gate_x2' && g.kind !== 'gate_x3') continue;
      const tGate = raycastOBB(
        ox,
        oy,
        dx,
        dy,
        g.x,
        g.y,
        g.angle,
        g.halfW + BALL_RADIUS,
        g.halfH + BALL_RADIUS,
        closestGateT
      );
      if (tGate >= 0 && tGate < closestGateT) {
        closestGateT = tGate;
        targetGateId = g.id;
      }
    }

    const points: Array<{ x: number; y: number }> = [
      { x: ox, y: oy },
      { x: hx, y: hy }
    ];

    if (!primary.hit) {
      return { points, targetGateId };
    }

    // Compute reflection segment (~150px), clamped by any second obstacle
    const dot = dx * primary.nx + dy * primary.ny;
    const rx = dx - 2 * dot * primary.nx;
    const ry = dy - 2 * dot * primary.ny;
    const rLen = Math.hypot(rx, ry) || 1;
    const rdx = rx / rLen;
    const rdy = ry / rLen;

    const bounceOriginX = hx + primary.nx * 0.6;
    const bounceOriginY = hy + primary.ny * 0.6;
    const bounceDist = 152;
    const secondary = this.castPreviewRay(bounceOriginX, bounceOriginY, rdx, rdy, bounceDist);
    const segLen = secondary.hit ? Math.min(bounceDist, secondary.t) : bounceDist;
    points.push({
      x: bounceOriginX + rdx * segLen,
      y: bounceOriginY + rdy * segLen
    });

    return {
      points,
      hitNormal: { x: primary.nx, y: primary.ny },
      targetGateId
    };
  }

  public fire(angleRad: number): boolean {
    if (this.phase !== 'aiming') return false;

    const clamped = clamp(angleRad, AIM_MIN_ANGLE, AIM_MAX_ANGLE);
    this.launchAngle = clamped;
    this.phase = 'firing';
    this.hasFiredOnce = true;
    this.selectedGadgetId = null;
    this.draggingGadgetId = null;

    // Snap bricks to exact targetY so collisions are deterministic during the wave
    for (let i = 0; i < this.bricks.length; i++) {
      this.bricks[i].y = this.bricks[i].targetY;
      this.bricks[i].spawnAnim = 1;
    }
    this.brickGridDirty = true;

    this.totalLaunchBalls = this.computeWaveLaunchBalls();
    this.queuedBalls = this.totalLaunchBalls;
    this.launchTimer = 0;
    this.launchIndex = 0;
    this.combo = 0;
    this.feverActive = false;
    this.feverTimer = 0;
    this.feverTriggeredThisWave = false;
    this.firstReturnCaptured = false;
    this.nextLauncherX = this.launcherX;
    this.emptyClearTimer = 0;

    // Refresh gadget wave split budgets
    for (let i = 0; i < this.gadgets.length; i++) {
      const g = this.gadgets[i];
      g.splitsMax = this.computeGadgetSplitsMax(g.kind);
      g.splitsLeft = g.splitsMax;
      if (g.kind === 'gate_x2' || g.kind === 'gate_x3' || g.kind === 'prism') {
        g.charge = 0;
      }
      g.waveHits = 0;
      g.pulse = 0;
    }

    return true;
  }

  public step(dtSec: number): SimEvent[] {
    const events: SimEvent[] = [];
    const clampedDt = clamp(dtSec, 0, MAX_SIM_DT);
    this.time += clampedDt;

    // Always update smooth visual animations (brick slide, flash, shake, gadget pulse)
    this.updateVisualTimers(clampedDt);

    if (this.phase !== 'firing') {
      return events;
    }

    const simDt = clampedDt * this.speedMult;
    if (simDt <= 0) return events;

    if (this.brickGridDirty) {
      this.rebuildBrickGrid();
    }

    // Dynamic substepping so no ball moves more than BALL_RADIUS * 0.65 per substep
    let maxSpd = BASE_BALL_SPEED;
    for (let i = 0; i < this.balls.length; i++) {
      const b = this.balls[i];
      const spd = Math.hypot(b.vx, b.vy);
      if (spd > maxSpd) maxSpd = spd;
    }
    const maxStepDist = BALL_RADIUS * 0.65;
    const substeps = clamp(Math.ceil((Math.max(maxSpd, 700) * simDt) / maxStepDist), 2, 12);
    const subDt = simDt / substeps;

    let finishedEarly = false;

    for (let s = 0; s < substeps; s++) {
      // 1. Launch queued balls (respect HARD_BALL_CAP so active balls never exceed 300)
      if (this.queuedBalls > 0) {
        this.launchTimer -= subDt;
        while (
          this.queuedBalls > 0 &&
          this.launchTimer <= 0 &&
          this.balls.length < HARD_BALL_CAP
        ) {
          this.launchOneBall(events);
          this.queuedBalls--;
          this.launchTimer += LAUNCH_INTERVAL;
        }
        if (this.launchTimer < 0) {
          this.launchTimer = 0;
        }
      }

      // 2. Step all active balls (iterate only over balls present at substep start)
      const count = this.balls.length;
      for (let i = 0; i < count; i++) {
        const b = this.balls[i];
        if (!b.alive) continue;
        this.stepBall(b, subDt, events);
      }

      // 3. Compact dead balls in-place
      this.compactBalls();

      // Track peak active balls
      if (this.balls.length > this.peakBalls) {
        this.peakBalls = this.balls.length;
        this.peakBallsWave = this.wave;
      }

      // 4. FEVER check
      this.checkFever(subDt, events);

      // 5. Early clear when all bricks are shattered
      if (this.bricks.length === 0) {
        this.queuedBalls = 0;
        this.emptyClearTimer += subDt;
        if (this.emptyClearTimer >= 0.35) {
          if (!this.firstReturnCaptured && this.balls.length > 0) {
            this.firstReturnCaptured = true;
            this.nextLauncherX = clamp(this.balls[0].x, LAUNCHER_MIN_X, LAUNCHER_MAX_X);
          }
          this.balls.length = 0;
          this.finishWave(events);
          finishedEarly = true;
          break;
        }
      }
    }

    if (!finishedEarly) {
      // Record trail points once per rendered frame
      const maxTrail = this.balls.length > 160 ? 4 : 6;
      for (let i = 0; i < this.balls.length; i++) {
        const b = this.balls[i];
        const tr = b.trail;
        if (tr.length >= maxTrail) {
          // Shift oldest out in-place (small fixed array)
          for (let k = 0; k < tr.length - 1; k++) {
            tr[k].x = tr[k + 1].x;
            tr[k].y = tr[k + 1].y;
          }
          tr[tr.length - 1].x = b.x;
          tr[tr.length - 1].y = b.y;
        } else {
          tr.push({ x: b.x, y: b.y });
        }
      }

      if (this.queuedBalls === 0 && this.balls.length === 0) {
        this.finishWave(events);
      }
    }

    return events;
  }

  public setSpeedMult(mult: 1 | 2 | 4): void {
    this.speedMult = mult;
  }

  public cycleSpeedMult(): 1 | 2 | 4 {
    if (this.speedMult === 1) this.speedMult = 2;
    else if (this.speedMult === 2) this.speedMult = 4;
    else this.speedMult = 1;
    return this.speedMult;
  }

  public recallBalls(): SimEvent[] {
    if (this.phase !== 'firing') return [];
    const events: SimEvent[] = [];
    this.queuedBalls = 0;
    if (!this.firstReturnCaptured && this.balls.length > 0) {
      this.firstReturnCaptured = true;
      this.nextLauncherX = clamp(this.balls[0].x, LAUNCHER_MIN_X, LAUNCHER_MAX_X);
    }
    this.balls.length = 0;
    this.finishWave(events);
    return events;
  }

  public pickDraftCard(cardId: CardId): { ok: boolean; newGadgetId?: number } {
    if (this.phase !== 'draft') return { ok: false };
    const card = this.draftCards.find((c) => c.id === cardId);
    if (!card) return { ok: false };

    let newGadgetId: number | undefined;

    if (card.category === 'gadget' && card.gadgetKind) {
      const pos = this.findSmartGadgetPosition(card.gadgetKind);
      const gadget = this.createGadget(card.gadgetKind, pos.x, pos.y, 0);
      this.gadgets.push(gadget);
      this.selectedGadgetId = gadget.id;
      newGadgetId = gadget.id;
    } else {
      this.applyPassiveCard(card.id);
    }

    this.draftCards = [];
    this.phase = 'aiming';
    return { ok: true, newGadgetId };
  }

  public hitTestGadget(x: number, y: number, pad = 10): Gadget | null {
    for (let i = this.gadgets.length - 1; i >= 0; i--) {
      const g = this.gadgets[i];
      if (g.halfW > 0) {
        const cos = Math.cos(-g.angle);
        const sin = Math.sin(-g.angle);
        const rx = x - g.x;
        const ry = y - g.y;
        const lx = rx * cos - ry * sin;
        const ly = rx * sin + ry * cos;
        if (Math.abs(lx) <= g.halfW + pad && Math.abs(ly) <= g.halfH + pad + 8) {
          return g;
        }
      } else {
        const dist = Math.hypot(x - g.x, y - g.y);
        if (dist <= g.radius + pad) {
          return g;
        }
      }
    }
    return null;
  }

  public moveGadget(id: number, x: number, y: number): boolean {
    if (this.phase !== 'aiming') return false;
    const g = this.gadgets.find((item) => item.id === id);
    if (!g) return false;
    g.x = clamp(x, GADGET_MIN_X, GADGET_MAX_X);
    g.y = clamp(y, GADGET_MIN_Y, GADGET_MAX_Y);
    this.placedFirstGadget = true;
    return true;
  }

  public rotateGadget(id: number): boolean {
    if (this.phase !== 'aiming') return false;
    const g = this.gadgets.find((item) => item.id === id);
    if (!g) return false;
    if (!GADGET_META[g.kind].rotatable) return false;

    if (Math.abs(g.angle) < 0.05) {
      g.angle = ROTATE_ANGLE;
    } else if (g.angle > 0) {
      g.angle = -ROTATE_ANGLE;
    } else {
      g.angle = 0;
    }
    g.pulse = 0.65;
    return true;
  }

  public getMaxActiveBalls(): number {
    return Math.min(
      HARD_BALL_CAP,
      this.balance.baseActiveBallCap + this.upgrades.splitCap * 20 + this.passives.maxBallsBonus
    );
  }

  public getMinRowsToDanger(): number | null {
    if (this.bricks.length === 0) return null;
    let minRows = Infinity;
    for (let i = 0; i < this.bricks.length; i++) {
      const b = this.bricks[i];
      const byRow = DANGER_BREACH_ROW - b.row;
      const byY = b.targetY + b.h >= DANGER_LINE_Y ? 0 : byRow;
      const eff = Math.min(byRow, byY);
      if (eff < minRows) minRows = eff;
    }
    return minRows === Infinity ? null : minRows;
  }

  public getDangerLevel(): 0 | 1 | 2 | 3 {
    const rows = this.getMinRowsToDanger();
    if (rows === null || rows > 2) return 0;
    if (rows === 2) return 1;
    if (rows === 1) return 2;
    return 3;
  }

  public getDangerProximity(): number {
    if (this.bricks.length === 0) return 0;
    let maxBottom = 0;
    for (let i = 0; i < this.bricks.length; i++) {
      const b = this.bricks[i];
      const bot = b.targetY + b.h;
      if (bot > maxBottom) maxBottom = bot;
    }
    const baseBottom = GRID_TOP_Y + CELL_H;
    return clamp((maxBottom - baseBottom) / (DANGER_LINE_Y - baseBottom), 0, 1);
  }

  public spawnDebugBalls(count: number): void {
    const requested = Math.max(0, Math.floor(count));
    if (this.phase !== 'firing') {
      this.phase = 'firing';
      for (let i = 0; i < this.bricks.length; i++) {
        this.bricks[i].y = this.bricks[i].targetY;
      }
      this.brickGridDirty = true;
    }

    const toAdd = Math.min(requested, Math.max(0, HARD_BALL_CAP - this.balls.length));
    const hues = [185, 320, 45, 150, 275];
    const baseDmg = this.getBaseBallDamage();
    for (let i = 0; i < toAdd; i++) {
      const angle = this.rng.range(-Math.PI + 0.35, -0.35);
      const speed = this.rng.range(540, 780);
      const x = this.rng.range(FIELD_LEFT + 32, FIELD_RIGHT - 32);
      const y = this.rng.range(FIELD_TOP + 220, FIELD_BOTTOM - 60);
      this.balls.push({
        id: this.nextEntityId++,
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: BALL_RADIUS,
        damage: baseDmg,
        pierceLeft: 0,
        isLaser: false,
        isOverdrive: false,
        overdriveTimer: 0,
        shieldBounce: 0,
        age: 0,
        gadgetCooldowns: new Map(),
        trail: [{ x, y }],
        hue: hues[i % hues.length],
        alive: true
      });
    }
    if (this.balls.length > this.peakBalls) {
      this.peakBalls = this.balls.length;
      this.peakBallsWave = this.wave;
    }
  }

  // ==================== Internal Helpers ====================

  private computeWaveLaunchBalls(): number {
    return (
      this.balance.baseStartBalls +
      this.upgrades.startBalls +
      this.passives.bonusBalls
    );
  }

  private getBaseBallDamage(): number {
    return (
      this.balance.baseBallDamage +
      this.upgrades.baseDamage * 0.5 +
      this.passives.bonusDamage
    );
  }

  private computeGadgetSplitsMax(kind: GadgetKind): number {
    const bonus = this.upgrades.splitCap * 3 + this.passives.gateCapBonus;
    if (kind === 'gate_x2') return this.balance.gateX2BaseSplits + bonus;
    if (kind === 'gate_x3') return this.balance.gateX3BaseSplits + bonus;
    if (kind === 'prism') return this.balance.prismBaseSplits + bonus;
    return 0;
  }

  private getFeverBallThreshold(): number {
    return Math.max(18, this.balance.feverBallThreshold - this.passives.feverBoostLevel * 8);
  }

  private getFeverComboThreshold(): number {
    return Math.max(18, this.balance.feverComboThreshold - this.passives.feverBoostLevel * 8);
  }

  private createGadget(kind: GadgetKind, x: number, y: number, angle: number): Gadget {
    let radius = 0;
    let halfW = 0;
    let halfH = 0;
    let chargeMax = 0;

    switch (kind) {
      case 'gate_x2':
      case 'gate_x3':
        halfW = 40;
        halfH = 8;
        chargeMax = 36; // max kinetic recharges per wave from linked bumper/turbo loop
        break;
      case 'turbo':
        halfW = 34;
        halfH = 9;
        break;
      case 'prism':
        radius = 18;
        chargeMax = 28;
        break;
      case 'bumper':
        radius = 20;
        break;
      case 'bomb':
        radius = 18;
        chargeMax = 4;
        break;
      case 'magnet':
        radius = 30;
        break;
    }

    const splitsMax = this.computeGadgetSplitsMax(kind);
    return {
      id: this.nextEntityId++,
      kind,
      x: clamp(x, GADGET_MIN_X, GADGET_MAX_X),
      y: clamp(y, GADGET_MIN_Y, GADGET_MAX_Y),
      angle,
      radius,
      halfW,
      halfH,
      splitsLeft: splitsMax,
      splitsMax,
      charge: 0,
      chargeMax,
      pulse: 1,
      waveHits: 0,
      level: 1
    };
  }

  private applyPassiveCard(cardId: CardId): void {
    switch (cardId) {
      case 'passive_add_balls':
        this.passives.bonusBalls += 4;
        this.totalLaunchBalls = this.computeWaveLaunchBalls();
        break;
      case 'passive_pierce_laser':
        this.passives.laserChance = Math.min(0.75, this.passives.laserChance + 0.24);
        break;
      case 'passive_crit_double':
        this.passives.critChance = Math.min(0.85, this.passives.critChance + 0.22);
        break;
      case 'passive_combo_airstrike':
        this.passives.airstrikeLevel += 1;
        break;
      case 'passive_gate_cap_up':
        this.passives.gateCapBonus += 10;
        this.passives.maxBallsBonus += 50;
        for (let i = 0; i < this.gadgets.length; i++) {
          const g = this.gadgets[i];
          if (g.kind === 'gate_x2' || g.kind === 'gate_x3' || g.kind === 'prism') {
            g.splitsMax = this.computeGadgetSplitsMax(g.kind);
            g.splitsLeft = g.splitsMax;
          }
        }
        break;
      case 'passive_damage_up':
        this.passives.bonusDamage += 1;
        break;
      case 'passive_fever_boost':
        this.passives.feverBoostLevel += 1;
        this.feverMultiplier = Number(
          (this.balance.feverBaseMultiplier + this.passives.feverBoostLevel * 0.6).toFixed(2)
        );
        break;
      default:
        break;
    }
  }

  private findSmartGadgetPosition(kind: GadgetKind): { x: number; y: number } {
    const isBar = kind === 'gate_x2' || kind === 'gate_x3' || kind === 'turbo';
    const minClear = isBar ? 58 : 48;

    // Place newly drafted gadgets on spaced outer staging slots (>120px apart) cleanly above DANGER_LINE_Y
    const candidateYs = [508, 368, 232];
    const candidateXs = [78, 372, 104, 346];

    let bestX = 78;
    let bestY = 508;
    let bestScore = -1e9;

    for (let yi = 0; yi < candidateYs.length; yi++) {
      const cy = clamp(candidateYs[yi], GADGET_MIN_Y, GADGET_MAX_Y);
      for (let xi = 0; xi < candidateXs.length; xi++) {
        const cx = clamp(candidateXs[xi], GADGET_MIN_X, GADGET_MAX_X);

        let minGadgetDist = 999;
        for (let i = 0; i < this.gadgets.length; i++) {
          const g = this.gadgets[i];
          const d = Math.hypot(cx - g.x, cy - g.y);
          if (d < minGadgetDist) minGadgetDist = d;
        }

        let overlapsBrick = false;
        for (let i = 0; i < this.bricks.length; i++) {
          const b = this.bricks[i];
          if (
            cx + 42 > b.x &&
            cx - 42 < b.x + b.w &&
            cy + 24 > b.targetY &&
            cy - 24 < b.targetY + b.h
          ) {
            overlapsBrick = true;
            break;
          }
        }

        let score = Math.min(minGadgetDist, 160);
        if (minGadgetDist < Math.max(minClear, 120)) score -= 320;
        if (overlapsBrick) score -= 350;
        // Prefer side staging wings away from center so auto-spawn never accidentally forms a linked machine
        score += Math.abs(cx - 225) * 0.25;
        score -= Math.abs(cy - 485) * 0.06;

        if (score > bestScore) {
          bestScore = score;
          bestX = cx;
          bestY = cy;
        }
      }
    }

    return { x: bestX, y: bestY };
  }

  private computeWaveBaseHp(wave: number): number {
    if (wave <= 1) return this.balance.waveHpBase;
    if (wave === 2) return 11;
    // Sharp Wave 3+ staircase: easy onboarding Waves 1-2, brutal pressure on blind shots from Wave 3+,
    // while scaling smoothly enough for skilled multi-gate FEVER machines to push Wave 12-25+!
    const w = wave - 2;
    let hp =
      50 +
      (w - 1) * this.balance.waveHpLinear +
      (w - 1) * (w - 1) * this.balance.waveHpQuad;
    if (wave >= this.balance.waveHpExpStart) {
      hp *= Math.pow(this.balance.waveHpExpBase, wave - this.balance.waveHpExpStart + 1);
    }
    return hp;
  }

  private spawnBrickRow(
    row: number,
    waveNum: number,
    initialPlacement: boolean,
    hpScale = 1
  ): void {
    const baseHp = this.computeWaveBaseHp(waveNum) * hpScale;
    const occupied = new Array<boolean>(GRID_COLS).fill(false);
    const targetY = GRID_TOP_Y + row * GRID_ROW_STEP;
    const startY = initialPlacement ? targetY : GRID_TOP_Y - CELL_H * 0.65;

    // Golden 2-col vault mega-brick (Wave 2, Wave 3, and every 2 waves from Wave 4+)
    const shouldSpawnVault =
      waveNum >= 2 &&
      row === 0 &&
      (waveNum === 2 || waveNum === 3 || waveNum % 2 === 0);

    if (shouldSpawnVault) {
      const vaultCol = this.rng.int(1, GRID_COLS - 3); // columns 1..4 so it fits comfortably
      occupied[vaultCol] = true;
      occupied[vaultCol + 1] = true;

      const x = FIELD_LEFT + GRID_PAD_X + vaultCol * (CELL_W + GRID_GAP);
      const w = CELL_W * 2 + GRID_GAP;
      const hp = Math.max(14, Math.round(baseHp * this.rng.range(2.3, 2.7)));
      const baseCash = Math.max(1, Math.round(1.6 + waveNum * 0.42));
      const vaultShield = waveNum >= 7 ? 2 : waveNum >= 4 ? 1 : 0;
      const brick: Brick = {
        id: this.nextEntityId++,
        col: vaultCol,
        row,
        spanCols: 2,
        x,
        y: startY,
        w,
        h: CELL_H,
        kind: 'vault',
        hp,
        maxHp: hp,
        shield: vaultShield,
        maxShield: vaultShield,
        armorReduce: 0,
        cashValue: Math.round(baseCash * 3.6 + 12),
        flashTimer: 0,
        shakeX: 0,
        shakeY: 0,
        spawnAnim: initialPlacement ? 1 : 0,
        targetY
      };
      this.bricks.push(brick);
      this.brickMap.set(brick.id, brick);
    }

    // Fill remaining columns with high-tension density from Wave 3+
    const minCols = waveNum === 1 ? (row === 0 ? 5 : 4) : waveNum === 2 ? 4 : Math.min(6, 5 + Math.floor(waveNum / 7));
    const maxCols = waveNum === 1 ? 5 : waveNum === 2 ? 5 : 6;
    const targetCount = this.rng.int(minCols, maxCols);

    const freeCols: number[] = [];
    for (let c = 0; c < GRID_COLS; c++) {
      if (!occupied[c]) freeCols.push(c);
    }
    this.rng.shuffle(freeCols);

    const alreadyUsed = occupied.filter(Boolean).length;
    const toSpawn = Math.max(1, Math.min(freeCols.length, targetCount - alreadyUsed));
    const triKinds: readonly BrickKind[] = ['tri_tl', 'tri_tr', 'tri_bl', 'tri_br'];

    for (let i = 0; i < toSpawn; i++) {
      const col = freeCols[i];
      const x = FIELD_LEFT + GRID_PAD_X + col * (CELL_W + GRID_GAP);

      let kind: BrickKind = 'rect';
      if (waveNum >= 3 && this.rng.chance(Math.min(0.34, 0.16 + (waveNum - 2) * 0.02))) {
        kind = 'armor';
      } else if (waveNum >= 2 && this.rng.chance(0.22)) {
        kind = this.rng.pick(triKinds);
      }

      let hp: number;
      if (waveNum === 1) {
        // Wave 1: inviting crisp low HP (2-5) so shot 1 shatters a joyful cascade of bricks!
        hp = row === 2 ? this.rng.int(2, 3) : row === 1 ? this.rng.int(3, 4) : this.rng.int(4, 6);
      } else if (waveNum === 2) {
        const mult = isTriangleKind(kind) ? 0.8 : this.rng.range(0.85, 1.15);
        hp = Math.max(6, Math.round(baseHp * mult));
      } else {
        let mult = this.rng.range(0.9, 1.25);
        if (isTriangleKind(kind)) mult *= 0.85;
        else if (kind === 'armor') mult *= 2.0; // Double-HP armored brick from Wave 3+
        hp = Math.max(20, Math.round(baseHp * mult));
      }

      // Shielded bricks appear from Wave 3+ (forces multi-ball bursts instead of stray single hits)
      let shield = 0;
      if (waveNum >= 3 && kind !== 'armor') {
        const shieldChance = Math.min(0.36, 0.2 + (waveNum - 3) * 0.02);
        if (this.rng.chance(shieldChance)) {
          shield = waveNum >= 11 ? 3 : waveNum >= 6 ? 2 : 1;
        }
      }

      const baseCash = Math.max(1, Math.round(1.3 + waveNum * 0.35));
      const cashValue = kind === 'armor' ? Math.round(baseCash * 1.8) : shield > 0 ? Math.round(baseCash * 1.4) : baseCash;
      const armorReduce = kind === 'armor' ? (waveNum >= 11 ? 3 : waveNum >= 7 ? 2 : 1) : 0;

      const brick: Brick = {
        id: this.nextEntityId++,
        col,
        row,
        spanCols: 1,
        x,
        y: startY,
        w: CELL_W,
        h: CELL_H,
        kind,
        hp,
        maxHp: hp,
        shield,
        maxShield: shield,
        armorReduce,
        cashValue,
        flashTimer: 0,
        shakeX: 0,
        shakeY: 0,
        spawnAnim: initialPlacement ? 1 : 0,
        targetY
      };
      this.bricks.push(brick);
      this.brickMap.set(brick.id, brick);
    }
  }

  private rebuildBrickGrid(): void {
    this.brickGrid.clear();
    for (let i = 0; i < this.bricks.length; i++) {
      const b = this.bricks[i];
      if (b.hp > 0) {
        this.brickGrid.insertAABB(b.id, b.x, b.y, b.x + b.w, b.y + b.h);
      }
    }
    this.brickGridDirty = false;
  }

  private updateVisualTimers(dt: number): void {
    const lerpRate = Math.min(1, dt * 14);
    const shakeDecay = Math.max(0, 1 - dt * 22);

    for (let i = 0; i < this.bricks.length; i++) {
      const b = this.bricks[i];
      if (Math.abs(b.targetY - b.y) > 0.25) {
        b.y += (b.targetY - b.y) * lerpRate;
      } else {
        b.y = b.targetY;
      }
      if (b.flashTimer > 0) b.flashTimer = Math.max(0, b.flashTimer - dt * 5.5);
      if (b.shakeX !== 0) b.shakeX *= shakeDecay;
      if (b.shakeY !== 0) b.shakeY *= shakeDecay;
      if (b.spawnAnim < 1) b.spawnAnim = Math.min(1, b.spawnAnim + dt * 5.5);
    }

    for (let i = 0; i < this.gadgets.length; i++) {
      const g = this.gadgets[i];
      if (g.pulse > 0) g.pulse = Math.max(0, g.pulse - dt * 4.0);
    }
  }

  private launchOneBall(events: SimEvent[]): void {
    const jitter =
      this.launchIndex === 0 ? 0 : (((this.launchIndex % 5) - 2) * 0.0032);
    this.launchIndex++;

    const angle = clamp(this.launchAngle + jitter, AIM_MIN_ANGLE, AIM_MAX_ANGLE);
    const isLaser =
      this.passives.laserChance > 0 && this.rng.chance(this.passives.laserChance);
    const vx = Math.cos(angle) * BASE_BALL_SPEED;
    const vy = Math.sin(angle) * BASE_BALL_SPEED;

    const ball: Ball = {
      id: this.nextEntityId++,
      x: this.launcherX,
      y: LAUNCHER_Y,
      vx,
      vy,
      radius: BALL_RADIUS,
      damage: this.getBaseBallDamage(),
      pierceLeft: isLaser ? this.passives.laserPierce : 0,
      isLaser,
      isOverdrive: false,
      overdriveTimer: 0,
      shieldBounce: 0,
      age: 0,
      gadgetCooldowns: new Map(),
      trail: [{ x: this.launcherX, y: LAUNCHER_Y }],
      hue: isLaser ? 195 : 185,
      alive: true
    };
    this.balls.push(ball);

    events.push({
      type: 'ball_launch',
      x: this.launcherX,
      y: LAUNCHER_Y,
      activeBalls: this.balls.length
    });
  }

  private spawnCloneBall(
    parent: Ball,
    angleOffsetRad: number,
    gateId: number,
    cooldownSec: number,
    hue: number
  ): Ball {
    const cos = Math.cos(angleOffsetRad);
    const sin = Math.sin(angleOffsetRad);
    let vx = parent.vx * cos - parent.vy * sin;
    let vy = parent.vx * sin + parent.vy * cos;

    // Guard against near-horizontal velocity after split
    if (Math.abs(vy) < MIN_ABS_VY) {
      vy = vy < 0 ? -MIN_ABS_VY : MIN_ABS_VY;
    }

    const isLaser =
      parent.isLaser ||
      (this.passives.laserChance > 0 && this.rng.chance(this.passives.laserChance));

    const cooldowns = new Map<number, number>();
    cooldowns.set(gateId, cooldownSec);

    const clone: Ball = {
      id: this.nextEntityId++,
      x: parent.x,
      y: parent.y,
      vx,
      vy,
      radius: BALL_RADIUS,
      damage: this.getBaseBallDamage(),
      pierceLeft: isLaser ? this.passives.laserPierce : 0,
      isLaser,
      isOverdrive: parent.isOverdrive,
      overdriveTimer: parent.overdriveTimer,
      shieldBounce: parent.shieldBounce,
      age: 0,
      gadgetCooldowns: cooldowns,
      trail: [{ x: parent.x, y: parent.y }],
      hue: isLaser ? 195 : hue,
      alive: true
    };
    this.balls.push(clone);
    return clone;
  }

  private preventHorizontalLock(b: Ball): void {
    if (Math.abs(b.vy) < MIN_ABS_VY) {
      const sign = b.vy < 0 ? -1 : b.vy > 0 ? 1 : b.y > (FIELD_TOP + FIELD_BOTTOM) * 0.5 ? -1 : 1;
      const spd = Math.hypot(b.vx, b.vy) || BASE_BALL_SPEED;
      b.vy = sign * MIN_ABS_VY;
      const rem = Math.sqrt(Math.max(100, spd * spd - b.vy * b.vy));
      b.vx = (b.vx < 0 ? -1 : 1) * rem;
    }
  }

  private clampBallSpeed(b: Ball): void {
    const minSpd = b.isOverdrive ? MIN_OVERDRIVE_SPEED : MIN_NORMAL_SPEED;
    const maxSpd = b.isOverdrive ? MAX_OVERDRIVE_SPEED : MAX_NORMAL_SPEED;
    const spd2 = b.vx * b.vx + b.vy * b.vy;
    if (spd2 < minSpd * minSpd) {
      const spd = Math.sqrt(spd2) || 1;
      const scale = minSpd / spd;
      b.vx *= scale;
      b.vy *= scale;
    } else if (spd2 > maxSpd * maxSpd) {
      const spd = Math.sqrt(spd2);
      const scale = maxSpd / spd;
      b.vx *= scale;
      b.vy *= scale;
    }
  }

  private stepBall(b: Ball, subDt: number, events: SimEvent[]): void {
    b.age += subDt;

    if (b.overdriveTimer > 0) {
      b.overdriveTimer -= subDt;
      if (b.overdriveTimer <= 0) {
        b.overdriveTimer = 0;
        b.isOverdrive = false;
      }
    }

    if (b.gadgetCooldowns.size > 0) {
      for (const [gid, cd] of b.gadgetCooldowns) {
        const next = cd - subDt;
        if (next <= 0) b.gadgetCooldowns.delete(gid);
        else b.gadgetCooldowns.set(gid, next);
      }
    }

    // Subtle pinball gravity + straggler safety net after 14s sim age
    const effGravity =
      b.age > 14 ? GRAVITY_Y + (b.age - 14) * 145 : GRAVITY_Y;
    b.vy += effGravity * subDt;

    this.clampBallSpeed(b);

    const prevX = b.x;
    const prevY = b.y;
    b.x += b.vx * subDt;
    b.y += b.vy * subDt;

    // Wall collisions
    if (b.x - b.radius < FIELD_LEFT) {
      b.x = FIELD_LEFT + b.radius;
      b.vx = Math.abs(b.vx);
      this.preventHorizontalLock(b);
    } else if (b.x + b.radius > FIELD_RIGHT) {
      b.x = FIELD_RIGHT - b.radius;
      b.vx = -Math.abs(b.vx);
      this.preventHorizontalLock(b);
    }

    if (b.y - b.radius < FIELD_TOP) {
      b.y = FIELD_TOP + b.radius;
      b.vy = Math.abs(b.vy);
      this.preventHorizontalLock(b);
    }

    // Bottom drain (or magnet shield bounce)
    if (b.y + b.radius >= FIELD_BOTTOM) {
      if (b.shieldBounce > 0) {
        b.shieldBounce--;
        b.y = FIELD_BOTTOM - b.radius;
        b.vy = -Math.max(Math.abs(b.vy), 580);
        // Gently guide toward center if near corners
        b.vx += ((FIELD_LEFT + FIELD_RIGHT) * 0.5 - b.x) * 0.35;
        this.clampBallSpeed(b);
        events.push({
          type: 'shield_bounce',
          x: b.x,
          y: FIELD_BOTTOM,
          color: '#6c7dff'
        });
      } else {
        if (!this.firstReturnCaptured) {
          this.firstReturnCaptured = true;
          this.nextLauncherX = clamp(b.x, LAUNCHER_MIN_X, LAUNCHER_MAX_X);
        }
        b.alive = false;
        return;
      }
    }

    // Gadget interactions
    this.handleBallGadgets(b, prevX, prevY, subDt, events);

    // Brick collisions via SpatialHashGrid
    this.handleBallBricks(b, events);
  }

  private handleBallGadgets(
    b: Ball,
    prevX: number,
    prevY: number,
    subDt: number,
    events: SimEvent[]
  ): void {
    const gadgets = this.gadgets;
    for (let i = 0; i < gadgets.length; i++) {
      const g = gadgets[i];

      if (g.kind === 'magnet') {
        const dx = b.x - g.x;
        const dy = b.y - g.y;
        const d2 = dx * dx + dy * dy;
        const pullR = g.radius + b.radius + 16;
        if (d2 < pullR * pullR) {
          // Softly curve velocity upward toward brick zone / center
          b.vy -= 520 * subDt;
          b.vx += ((FIELD_LEFT + FIELD_RIGHT) * 0.5 - b.x) * 1.1 * subDt;

          const innerR = g.radius + b.radius;
          if (d2 < innerR * innerR && !b.gadgetCooldowns.has(g.id)) {
            b.gadgetCooldowns.set(g.id, 0.45);
            b.shieldBounce = Math.max(b.shieldBounce, 1);
            g.pulse = 1;
            g.waveHits++;
            events.push({
              type: 'magnet_curve',
              x: g.x,
              y: g.y,
              color: '#6c7dff'
            });
          }
        }
        continue;
      }

      if (b.gadgetCooldowns.has(g.id)) continue;

      if (g.kind === 'gate_x2' || g.kind === 'gate_x3' || g.kind === 'turbo') {
        if (!this.testBarCrossing(g, prevX, prevY, b.x, b.y, b.radius)) continue;

        if (g.kind === 'turbo') {
          b.gadgetCooldowns.set(g.id, 0.25);
          const nx = Math.sin(g.angle);
          const ny = -Math.cos(g.angle);
          const curSpd = Math.hypot(b.vx, b.vy) || BASE_BALL_SPEED;
          const boosted = clamp(curSpd * 1.45, 700, MAX_OVERDRIVE_SPEED);
          // Tangent vector perpendicular to normal
          const tx = -ny;
          const ty = nx;
          const tanComp = (b.vx * tx + b.vy * ty) * 0.32;
          b.vx = nx * boosted + tx * tanComp;
          b.vy = ny * boosted + ty * tanComp;
          b.isOverdrive = true;
          b.overdriveTimer = Math.max(b.overdriveTimer, 2.1);
          b.hue = 150;
          this.clampBallSpeed(b);
          g.pulse = 1;
          g.waveHits++;
          this.rechargeNearestGate(g.x, g.y);
          events.push({
            type: 'turbo_boost',
            x: g.x,
            y: g.y,
            color: '#00ff9d'
          });
        } else {
          // Multiplier gate: gate_x2 or gate_x3
          b.gadgetCooldowns.set(g.id, 0.22);
          g.pulse = 1;
          g.waveHits++;

          const maxCap = this.getMaxActiveBalls();
          const wantClones = g.kind === 'gate_x3' ? 2 : 1;
          if (g.splitsLeft > 0 && this.balls.length < maxCap) {
            const canSpawn = Math.min(wantClones, maxCap - this.balls.length);
            g.splitsLeft--;

            const spreadDeg = this.rng.range(11, 16);
            const spreadRad = (spreadDeg * Math.PI) / 180;
            const cloneHue = g.kind === 'gate_x3' ? 320 : 185;

            if (canSpawn === 1) {
              // Fan both balls cleanly in opposite directions for broad brick coverage
              const dir = this.rng.chance(0.5) ? 1 : -1;
              this.spawnCloneBall(b, dir * spreadRad, g.id, 0.22, cloneHue);
              const rot = -dir * spreadRad * 0.55;
              const c = Math.cos(rot);
              const s = Math.sin(rot);
              const nvx = b.vx * c - b.vy * s;
              const nvy = b.vx * s + b.vy * c;
              b.vx = nvx;
              b.vy = nvy;
              this.preventHorizontalLock(b);
            } else {
              this.spawnCloneBall(b, -spreadRad, g.id, 0.22, cloneHue);
              this.spawnCloneBall(b, spreadRad, g.id, 0.22, cloneHue);
            }

            events.push({
              type: 'gate_split',
              x: g.x,
              y: g.y,
              value: canSpawn,
              color: g.kind === 'gate_x3' ? '#ff2e97' : '#00f0ff',
              activeBalls: this.balls.length
            });
          } else {
            // Gate has hit its single-wave split overload cap: no free splits or infinite +45% damage!
            events.push({
              type: 'gate_overdrive',
              x: g.x,
              y: g.y,
              color: '#ff6b4a'
            });
          }
        }
        continue;
      }

      // Circular solid gadgets: prism, bumper, bomb
      const dx = b.x - g.x;
      const dy = b.y - g.y;
      const minDist = g.radius + b.radius;
      const d2 = dx * dx + dy * dy;
      if (d2 >= minDist * minDist) continue;

      const dist = Math.sqrt(d2) || 0.001;
      const nx = dx / dist;
      const ny = dy / dist;
      const pen = minDist - dist;
      b.x += nx * pen;
      b.y += ny * pen;

      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        b.vx -= 2 * vn * nx;
        b.vy -= 2 * vn * ny;
      }

      if (g.kind === 'prism') {
        b.gadgetCooldowns.set(g.id, 0.18);
        g.pulse = 1;
        g.waveHits++;
        this.preventHorizontalLock(b);

        const maxCap = this.getMaxActiveBalls();
        if (g.splitsLeft > 0 && this.balls.length < maxCap) {
          g.splitsLeft--;
          const diverge = (26 * Math.PI) / 180;
          this.spawnCloneBall(b, diverge, g.id, 0.18, 275);
          const c = Math.cos(-diverge);
          const s = Math.sin(-diverge);
          const nvx = b.vx * c - b.vy * s;
          const nvy = b.vx * s + b.vy * c;
          b.vx = nvx;
          b.vy = nvy;
          this.preventHorizontalLock(b);
          events.push({
            type: 'prism_split',
            x: g.x,
            y: g.y,
            value: 1,
            color: '#b47cff',
            activeBalls: this.balls.length
          });
        } else {
          // Prism overloaded for this wave — stops splitting until next wave
          events.push({
            type: 'gate_overdrive',
            x: g.x,
            y: g.y,
            color: '#ff6b4a'
          });
        }
      } else if (g.kind === 'bumper') {
        b.gadgetCooldowns.set(g.id, 0.12);
        g.pulse = 1;
        g.waveHits++;

        // Strong elastic bounce with upward pinball lift at speed >= 640
        const spd = Math.max(Math.hypot(b.vx, b.vy) * 1.15, 650);
        const dirX = nx;
        const dirY = ny - 0.25;
        const dLen = Math.hypot(dirX, dirY) || 1;
        b.vx = (dirX / dLen) * spd;
        b.vy = (dirY / dLen) * spd;
        this.clampBallSpeed(b);
        this.preventHorizontalLock(b);

        this.addCombo(2, events);
        const mult = this.feverActive ? this.feverMultiplier : 1;
        this.score += Math.round(35 * mult);
        this.runCash += Math.max(1, Math.round(0.25 * mult));

        // Splash damage to nearby bricks within 78px + kinetic recharge to linked gates
        this.rechargeNearestGate(g.x, g.y);
        const splashRadius = 78;
        const splashDmg = Math.ceil(this.getBaseBallDamage() * 1.4);
        this.applyAoEDamage(g.x, g.y, splashRadius, splashDmg, events, false);

        events.push({
          type: 'bumper_hit',
          x: g.x,
          y: g.y,
          radius: splashRadius,
          combo: this.combo,
          color: '#ff8a2a'
        });
      } else if (g.kind === 'bomb') {
        b.gadgetCooldowns.set(g.id, 0.14);
        g.pulse = 1;
        g.waveHits++;
        this.preventHorizontalLock(b);

        g.charge++;
        if (g.charge >= g.chargeMax) {
          g.charge = 0;
          const aoeRadius = 118;
          const aoeDmg = Math.ceil(this.getBaseBallDamage() * 5 + this.wave * 1.8);
          this.applyAoEDamage(g.x, g.y, aoeRadius, aoeDmg, events, true);
          events.push({
            type: 'bomb_explode',
            x: g.x,
            y: g.y,
            radius: aoeRadius,
            value: aoeDmg,
            color: '#ff3b5c'
          });
        }
      }
    }
  }

  private rechargeNearestGate(fromX: number, fromY: number): void {
    // Tight kinetic link (<= 110px): deliberately linking a bumper/turbo next to a gate pumps +1 split charge back in!
    let best: Gadget | null = null;
    let bestD2 = 110 * 110;
    for (let i = 0; i < this.gadgets.length; i++) {
      const g = this.gadgets[i];
      if (g.kind !== 'gate_x2' && g.kind !== 'gate_x3' && g.kind !== 'prism') continue;
      if (g.splitsLeft >= g.splitsMax || g.charge >= g.chargeMax) continue;
      const dx = g.x - fromX;
      const dy = g.y - fromY;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = g;
      }
    }
    if (best) {
      const add = Math.min(2, best.splitsMax - best.splitsLeft, best.chargeMax - best.charge);
      if (add > 0) {
        best.splitsLeft += add;
        best.charge += add;
        best.pulse = Math.max(best.pulse, 0.55);
      }
    }
  }

  private testBarCrossing(
    g: Gadget,
    prevX: number,
    prevY: number,
    currX: number,
    currY: number,
    r: number
  ): boolean {
    const cos = Math.cos(-g.angle);
    const sin = Math.sin(-g.angle);
    const hw = g.halfW + r;
    const hh = g.halfH + r;

    const dx1 = currX - g.x;
    const dy1 = currY - g.y;
    const lx1 = dx1 * cos - dy1 * sin;
    const ly1 = dx1 * sin + dy1 * cos;

    if (Math.abs(lx1) <= hw && Math.abs(ly1) <= hh) {
      return true;
    }

    // Swept segment crossing check against local y = 0 line segment [-hw, hw]
    const dx0 = prevX - g.x;
    const dy0 = prevY - g.y;
    const lx0 = dx0 * cos - dy0 * sin;
    const ly0 = dx0 * sin + dy0 * cos;

    if ((ly0 <= 0 && ly1 >= 0) || (ly0 >= 0 && ly1 <= 0)) {
      const denom = ly1 - ly0;
      if (Math.abs(denom) > 1e-6) {
        const t = -ly0 / denom;
        const ix = lx0 + (lx1 - lx0) * t;
        if (Math.abs(ix) <= hw) return true;
      }
    }
    return false;
  }

  private handleBallBricks(b: Ball, events: SimEvent[]): void {
    this.brickGrid.queryAABB(
      b.x - b.radius,
      b.y - b.radius,
      b.x + b.radius,
      b.y + b.radius,
      this.querySet
    );

    if (this.querySet.size === 0) return;

    for (const brickId of this.querySet) {
      const brick = this.brickMap.get(brickId);
      if (!brick || brick.hp <= 0) continue;

      // Prevent a piercing laser ball from hitting the same brick multiple substeps in a row
      const pierceKey = -brick.id;
      if (b.isLaser && b.gadgetCooldowns.has(pierceKey)) continue;

      let collided: boolean;
      if (isTriangleKind(brick.kind)) {
        fillTriangleVerts(brick, this.triBuf);
        collided = circleVsTriangle(b.x, b.y, b.radius, this.triBuf, this.hitBuf);
      } else {
        collided = circleVsAABB(
          b.x,
          b.y,
          b.radius,
          brick.x,
          brick.y,
          brick.w,
          brick.h,
          this.hitBuf
        );
      }

      if (!collided) continue;

      // Calculate damage
      let rawDmg = b.damage;
      if (b.isOverdrive) rawDmg *= 1.65;
      let isCrit = false;
      if (this.passives.critChance > 0 && this.rng.chance(this.passives.critChance)) {
        isCrit = true;
        rawDmg *= this.passives.critMult;
      }
      let finalDmg = Math.max(1, Math.round(rawDmg));
      if (brick.armorReduce > 0 && !isCrit) {
        finalDmg = Math.max(1, finalDmg - brick.armorReduce);
      }

      const piercing = b.isLaser && b.pierceLeft > 0;
      if (piercing) {
        b.pierceLeft--;
        b.gadgetCooldowns.set(pierceKey, 0.09);
      } else {
        b.x += this.hitBuf.nx * this.hitBuf.pen;
        b.y += this.hitBuf.ny * this.hitBuf.pen;
        const vn = b.vx * this.hitBuf.nx + b.vy * this.hitBuf.ny;
        if (vn < 0) {
          b.vx -= 2 * vn * this.hitBuf.nx;
          b.vy -= 2 * vn * this.hitBuf.ny;
        }
        this.preventHorizontalLock(b);
      }

      this.damageBrick(brick, finalDmg, b.x, b.y, isCrit, events, true);

      if (!piercing) {
        // Resolve one solid bounce per substep for crisp reflection stability
        break;
      }
    }
  }

  private damageBrick(
    brick: Brick,
    dmg: number,
    hitX: number,
    hitY: number,
    isCrit: boolean,
    events: SimEvent[],
    countCombo: boolean
  ): void {
    if (brick.hp <= 0) return;

    // Energy shield absorbs hits before HP is damaged (crits crack 2 layers)
    if (brick.shield > 0) {
      const crack = isCrit ? 2 : 1;
      brick.shield = Math.max(0, brick.shield - crack);
      brick.flashTimer = 0.85;
      brick.shakeX = this.rng.range(-2.6, 2.6);
      brick.shakeY = this.rng.range(-1.8, 1.8);
      if (countCombo) {
        this.addCombo(1, events);
      }
      const mult = this.feverActive ? this.feverMultiplier : 1;
      this.score += Math.round(10 * mult);
      events.push({
        type: 'shield_crack',
        x: hitX,
        y: hitY,
        value: brick.shield,
        combo: this.combo,
        color: '#38f6ff'
      });
      return;
    }

    brick.hp -= dmg;
    brick.flashTimer = 1;
    brick.shakeX = this.rng.range(-3.2, 3.2);
    brick.shakeY = this.rng.range(-2.2, 2.2);

    if (countCombo) {
      this.addCombo(1, events);
    }

    const mult = this.feverActive ? this.feverMultiplier : 1;
    this.score += Math.round(dmg * 6 * mult);

    if (isCrit) {
      events.push({
        type: 'crit_hit',
        x: hitX,
        y: hitY,
        value: dmg,
        combo: this.combo,
        color: '#ffd84d'
      });
    } else {
      events.push({
        type: 'brick_hit',
        x: hitX,
        y: hitY,
        value: dmg,
        combo: this.combo
      });
    }

    if (brick.hp <= 0) {
      brick.hp = 0;
      const cx = brick.x + brick.w * 0.5;
      const cy = brick.y + brick.h * 0.5;
      const scoreGain = Math.round((Math.min(brick.maxHp, 600) * 12 + Math.min(this.combo, 300) * 3) * mult);
      const cashGain = Math.max(1, Math.round(brick.cashValue * (this.feverActive ? 1.6 : 1)));
      this.score += scoreGain;
      this.runCash += cashGain;

      // Remove brick from active list & map
      this.brickMap.delete(brick.id);
      const idx = this.bricks.indexOf(brick);
      if (idx !== -1) {
        this.bricks.splice(idx, 1);
      }
      this.brickGridDirty = true;

      events.push({
        type: 'brick_break',
        x: cx,
        y: cy,
        value: cashGain,
        combo: this.combo,
        color: brick.kind === 'vault' ? '#ffd84d' : undefined
      });

      if (brick.kind === 'vault') {
        events.push({
          type: 'vault_break',
          x: cx,
          y: cy,
          value: cashGain,
          color: '#ffd84d'
        });
      }
    }
  }

  private applyAoEDamage(
    cx: number,
    cy: number,
    radius: number,
    dmg: number,
    events: SimEvent[],
    countCombo: boolean
  ): void {
    const r2 = radius * radius;
    // Snapshot list because damageBrick splices destroyed bricks
    const targets: Brick[] = [];
    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i];
      if (br.hp <= 0) continue;
      const qx = clamp(cx, br.x, br.x + br.w);
      const qy = clamp(cy, br.y, br.y + br.h);
      const dx = cx - qx;
      const dy = cy - qy;
      if (dx * dx + dy * dy <= r2) {
        targets.push(br);
      }
    }

    for (let i = 0; i < targets.length; i++) {
      const br = targets[i];
      if (br.hp <= 0) continue;
      const effDmg = br.armorReduce > 0 ? Math.max(1, dmg - br.armorReduce) : dmg;
      this.damageBrick(
        br,
        effDmg,
        br.x + br.w * 0.5,
        br.y + br.h * 0.5,
        false,
        events,
        countCombo
      );
    }

    if (this.brickGridDirty) {
      this.rebuildBrickGrid();
    }
  }

  private addCombo(delta: number, events: SimEvent[]): void {
    this.combo += delta;
    if (this.combo > this.maxCombo) {
      this.maxCombo = this.combo;
    }

    if (this.passives.airstrikeLevel > 0) {
      this.airstrikeCounter += delta;
      while (this.airstrikeCounter >= AIRSTRIKE_COMBO_STEP && this.bricks.length > 0) {
        this.airstrikeCounter -= AIRSTRIKE_COMBO_STEP;
        this.triggerAirstrike(events);
      }
    }
  }

  private triggerAirstrike(events: SimEvent[]): void {
    if (this.bricks.length === 0) return;

    // Target column containing the lowest (most dangerous) brick; tie-break by highest HP
    let worst = this.bricks[0];
    for (let i = 1; i < this.bricks.length; i++) {
      const br = this.bricks[i];
      const worstBot = worst.targetY + worst.h;
      const brBot = br.targetY + br.h;
      if (brBot > worstBot + 1 || (Math.abs(brBot - worstBot) <= 1 && br.hp > worst.hp)) {
        worst = br;
      }
    }

    const col = worst.col;
    const colCenterX = FIELD_LEFT + GRID_PAD_X + col * (CELL_W + GRID_GAP) + CELL_W * 0.5;
    const dmg = Math.ceil(
      (this.getBaseBallDamage() * 7 + this.wave * 3) * this.passives.airstrikeLevel
    );

    const targets: Brick[] = [];
    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i];
      if (br.col <= col && col < br.col + br.spanCols) {
        targets.push(br);
      }
    }

    events.push({
      type: 'airstrike',
      x: colCenterX,
      y: FIELD_TOP + FIELD_H * 0.5,
      value: dmg,
      radius: CELL_W,
      color: '#ff4fd8'
    });

    for (let i = 0; i < targets.length; i++) {
      const br = targets[i];
      if (br.hp <= 0) continue;
      this.damageBrick(
        br,
        dmg,
        colCenterX,
        br.y + br.h * 0.5,
        true,
        events,
        false
      );
    }

    if (this.brickGridDirty) {
      this.rebuildBrickGrid();
    }
  }

  private checkFever(subDt: number, events: SimEvent[]): void {
    const ballThresh = this.getFeverBallThreshold();
    const comboThresh = this.getFeverComboThreshold();

    if (!this.feverActive && (this.balls.length >= ballThresh || this.combo >= comboThresh)) {
      this.feverActive = true;
      this.feverMultiplier = Number(
        (this.balance.feverBaseMultiplier + this.passives.feverBoostLevel * 0.6).toFixed(2)
      );
      if (!this.feverTriggeredThisWave) {
        this.feverTriggeredThisWave = true;
        events.push({
          type: 'fever_start',
          x: FIELD_LEFT + FIELD_W * 0.5,
          y: FIELD_TOP + FIELD_H * 0.36,
          value: this.feverMultiplier,
          combo: this.combo,
          activeBalls: this.balls.length,
          color: '#ffd84d'
        });
      }
    }

    if (this.feverActive) {
      this.feverTimer += subDt;
    }
  }

  private compactBalls(): void {
    let write = 0;
    const balls = this.balls;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (b.alive) {
        if (write !== i) balls[write] = b;
        write++;
      }
    }
    balls.length = write;
  }

  private finishWave(events: SimEvent[]): void {
    const clearedWave = this.wave;

    this.launcherX = this.nextLauncherX;
    this.feverActive = false;
    this.feverTimer = 0;

    // Advance surviving bricks down by 1 row BEFORE checking danger line
    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i];
      br.row += 1;
      br.targetY = GRID_TOP_Y + br.row * GRID_ROW_STEP;
    }
    this.brickGridDirty = true;

    // Strict danger-line breach check: any brick touching or crossing DANGER_LINE_Y fails immediately!
    let breachingBrick: Brick | null = null;
    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i];
      if (br.row >= DANGER_BREACH_ROW || br.targetY + br.h >= DANGER_LINE_Y) {
        if (!breachingBrick || br.targetY > breachingBrick.targetY) {
          breachingBrick = br;
        }
      }
    }

    if (breachingBrick) {
      // Snap all bricks visibly onto their breached targetY so player sees exact line breach
      for (let i = 0; i < this.bricks.length; i++) {
        this.bricks[i].y = this.bricks[i].targetY;
      }
      events.push({
        type: 'danger_breach',
        x: breachingBrick.x + breachingBrick.w * 0.5,
        y: DANGER_LINE_Y,
        value: clearedWave,
        color: '#ff244c',
        text: '防线失守!'
      });
      this.phase = 'gameover';
      this.draftCards = [];
      return;
    }

    const wasBoardCleared = this.bricks.length === 0;
    if (wasBoardCleared) {
      events.push({
        type: 'wave_clear',
        x: FIELD_LEFT + FIELD_W * 0.5,
        y: FIELD_TOP + FIELD_H * 0.42,
        value: clearedWave,
        text: '全清奖励!'
      });
    }

    // Refresh gadget charges immediately for the upcoming aiming phase so gates don't look overloaded before firing
    for (let i = 0; i < this.gadgets.length; i++) {
      const g = this.gadgets[i];
      g.splitsMax = this.computeGadgetSplitsMax(g.kind);
      g.splitsLeft = g.splitsMax;
      if (g.kind === 'gate_x2' || g.kind === 'gate_x3' || g.kind === 'prism') {
        g.charge = 0;
      }
    }

    this.wave += 1;

    // Spawn 1 new top row (or 2 fresh rows on full clear from Wave 2+ to sustain tension & targets)
    this.spawnBrickRow(0, this.wave, false);
    if (wasBoardCleared && this.wave >= 2) {
      this.spawnBrickRow(1, this.wave, false, 0.78);
    }
    this.brickGridDirty = true;

    // Check if any brick is now within 1-2 rows of the red danger line -> trigger warning pulse & sound!
    const dangerLevel = this.getDangerLevel();
    if (dangerLevel === 1 || dangerLevel === 2) {
      events.push({
        type: 'danger_warning',
        x: FIELD_LEFT + FIELD_W * 0.5,
        y: DANGER_LINE_Y,
        value: dangerLevel,
        color: '#ff2a4f'
      });
    }

    this.totalLaunchBalls = this.computeWaveLaunchBalls();
    this.draftCards = this.generateDraftCards(clearedWave);
    this.phase = 'draft';
  }

  private generateDraftCards(clearedWave: number): DraftCard[] {
    const gadgetCards = DRAFT_CARDS.filter((c) => c.category === 'gadget');
    const passiveCards = DRAFT_CARDS.filter((c) => c.category === 'passive');
    const chosen: DraftCard[] = [];
    const chosenIds = new Set<CardId>();

    const pickWeighted = (pool: DraftCard[]): DraftCard | null => {
      const available = pool.filter((c) => !chosenIds.has(c.id));
      if (available.length === 0) return null;
      let total = 0;
      const weights = available.map((c) => {
        let w = c.rarity === 'common' ? 10 : c.rarity === 'rare' ? 6.5 : 3.5;
        // Slightly boost epic gate_x3 and airstrike once past wave 2
        if (c.id === 'gadget_gate_x3' && clearedWave >= 3) w += 3;
        if (c.id === 'passive_combo_airstrike' && clearedWave >= 3) w += 2.5;
        // Avoid over-offering maxed-out passives
        if (c.id === 'passive_pierce_laser' && this.passives.laserChance >= 0.72) w *= 0.15;
        if (c.id === 'passive_crit_double' && this.passives.critChance >= 0.82) w *= 0.15;
        total += w;
        return w;
      });
      let roll = this.rng.range(0, total);
      for (let i = 0; i < available.length; i++) {
        roll -= weights[i];
        if (roll <= 0) return available[i];
      }
      return available[available.length - 1];
    };

    const addCard = (card: DraftCard | null): void => {
      if (!card || chosenIds.has(card.id)) return;
      chosenIds.add(card.id);
      chosen.push(card);
    };

    if (clearedWave <= 4) {
      // Early waves 1-4: ALWAYS at least 2 placeable gadgets, with >= 1 multiplier gate/prism!
      const multiplierPool = gadgetCards.filter(
        (c) =>
          c.id === 'gadget_gate_x2' ||
          c.id === 'gadget_prism' ||
          (c.id === 'gadget_gate_x3' && clearedWave >= 2)
      );
      addCard(pickWeighted(multiplierPool));
      addCard(pickWeighted(gadgetCards));
      // 3rd card: weighted toward impactful passives or a 3rd gadget
      const thirdPool = this.rng.chance(0.65) ? passiveCards : gadgetCards;
      addCard(pickWeighted(thirdPool));
    } else {
      // Mid/late waves: guarantee mix of gadgets & build passives
      const boardFull = this.gadgets.length >= 10;
      if (!boardFull) {
        addCard(pickWeighted(gadgetCards));
      } else {
        addCard(pickWeighted(passiveCards));
      }
      addCard(pickWeighted(passiveCards));
      const allPool = boardFull ? passiveCards : [...DRAFT_CARDS];
      addCard(pickWeighted(allPool));
    }

    // Fallback fill if any pool exhausted
    while (chosen.length < 3) {
      const extra = pickWeighted([...DRAFT_CARDS]);
      if (!extra) break;
      addCard(extra);
    }

    return this.rng.shuffle(chosen);
  }

  private castPreviewRay(
    ox: number,
    oy: number,
    dx: number,
    dy: number,
    maxDist: number
  ): { hit: boolean; t: number; nx: number; ny: number; prismId?: number } {
    const best: RayHit = { hit: false, t: maxDist, nx: 0, ny: 1 };
    let prismId: number | undefined;

    // 1. Playfield walls (offset inward by BALL_RADIUS)
    if (dx < -1e-6) {
      const t = (FIELD_LEFT + BALL_RADIUS - ox) / dx;
      if (t >= 0 && t < best.t) {
        best.hit = true;
        best.t = t;
        best.nx = 1;
        best.ny = 0;
      }
    } else if (dx > 1e-6) {
      const t = (FIELD_RIGHT - BALL_RADIUS - ox) / dx;
      if (t >= 0 && t < best.t) {
        best.hit = true;
        best.t = t;
        best.nx = -1;
        best.ny = 0;
      }
    }

    if (dy < -1e-6) {
      const t = (FIELD_TOP + BALL_RADIUS - oy) / dy;
      if (t >= 0 && t < best.t) {
        best.hit = true;
        best.t = t;
        best.nx = 0;
        best.ny = 1;
      }
    } else if (dy > 1e-6) {
      const t = (FIELD_BOTTOM - BALL_RADIUS - oy) / dy;
      if (t >= 0 && t < best.t) {
        best.hit = true;
        best.t = t;
        best.nx = 0;
        best.ny = -1;
      }
    }

    // 2. Bricks (using targetY so preview matches exact firing geometry)
    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i];
      if (br.hp <= 0) continue;
      if (isTriangleKind(br.kind)) {
        const savedY = br.y;
        br.y = br.targetY;
        fillTriangleVerts(br, this.triBuf);
        br.y = savedY;
        raycastSweptCircleVsTriangle(ox, oy, dx, dy, BALL_RADIUS, this.triBuf, maxDist, best);
      } else {
        raycastSweptCircleVsAABB(
          ox,
          oy,
          dx,
          dy,
          BALL_RADIUS,
          br.x,
          br.targetY,
          br.w,
          br.h,
          maxDist,
          best
        );
      }
    }

    // 3. Solid circular gadgets (prism, bumper, bomb)
    for (let i = 0; i < this.gadgets.length; i++) {
      const g = this.gadgets[i];
      if (g.kind !== 'prism' && g.kind !== 'bumper' && g.kind !== 'bomb') continue;
      const prevT = best.t;
      raycastCircle(ox, oy, dx, dy, g.x, g.y, g.radius + BALL_RADIUS, maxDist, best);
      if (best.t < prevT) {
        prismId = g.kind === 'prism' ? g.id : undefined;
      }
    }

    return { hit: best.hit, t: best.t, nx: best.nx, ny: best.ny, prismId };
  }
}
