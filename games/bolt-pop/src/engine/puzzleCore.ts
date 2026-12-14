import { PALETTE, SCREW_COLORS } from '../levels/palette';
import {
  circleIntersectsPolygon,
  getPlateLocalVertices,
  getPlateWorldVertices,
  transformVertices,
} from '../levels/shapes';
import type { LevelSpec, PlateSpec, ScrewColor, ScrewSpec, Vec2 } from '../types';

export const BOARD_SAFE_MIN_X = 50;
export const BOARD_SAFE_MAX_X = 400;
export const BOARD_SAFE_MIN_Y = 276;
export const BOARD_SAFE_MAX_Y = 678;
export const MIN_SCREW_DIST_STRICT = 32;
/** Collision margin around screw center for upper-plate occlusion */
export const OCCLUSION_MARGIN = 10;
/** Minimum horizontal/vertical lever arm for deterministic single-pin gravity swing */
export const SWING_MIN_LEVER = 14;

export interface SimBox {
  color: ScrewColor;
  filled: number;
}

export interface PuzzleState {
  removed: boolean[];
  /** Remaining ice charges for each screw (0 = unfrozen / normal) */
  freezeLeft: number[];
  /** Remaining bomb countdown moves for each screw (0 = not an active bomb) */
  bombTimers: number[];
  /** Active twin-wire partner index (-1 if none or already severed) */
  pairPartner: number[];
  /** Active collector boxes (up to 2) */
  boxes: SimBox[];
  /** Remaining FIFO collector box queue */
  queue: ScrewColor[];
  /** Screws currently in temporary dock */
  dock: ScrewColor[];
  /** Maximum dock capacity (5 normally, 6/7 if extraDock used) */
  dockCapacity: number;
  /** Total steps taken */
  steps: number;
  /** Number of boxes completed */
  boxesCleared: number;
}

export interface PrecomputedLevel {
  spec: LevelSpec;
  platePolys: Vec2[][];
  plateLocalPolys: Vec2[][];
  plateScrews: number[][];
  plateIndexById: Map<string, number>;
  screwPlates: number[][];
  pairPartnerInit: number[];
  /** Static occlusion when all plates are in their initial pinned poses */
  staticOccluders: number[][];
}

export interface SwingTransform {
  swings: boolean;
  pivotX: number;
  pivotY: number;
  targetX: number;
  targetY: number;
  targetAngle: number;
  deltaAngle: number;
  worldVertices: Vec2[];
}

export interface StepOutcome {
  ok: boolean;
  nextState: PuzzleState;
  outcome: 'continue' | 'win' | 'dock_full' | 'bomb_exploded' | 'deadlock';
  droppedPlates: number[];
  swungPlates: number[];
  unlockedScrews: number[];
  thawedScrews: number[];
  severedPartner: number;
  boxesCompleted: number;
  defusedBomb: boolean;
  wentToBox: boolean;
}

export interface SolverResult {
  solvable: boolean;
  solution: number[];
  statesExplored: number;
  firstMoveIndex: number;
  hintText: string;
}

export interface BotStats {
  trials: number;
  wins: number;
  winRate: number;
  dockFullLosses: number;
  bombLosses: number;
  deadlockLosses: number;
}

export interface PuzzleVerificationResult {
  valid: boolean;
  solvable: boolean;
  errors: string[];
  colorCounts: Record<string, number>;
  solutionSteps: number;
  statesExplored: number;
  initialOccludedCount: number;
  swingPlateCount: number;
  bombCount: number;
  frozenCount: number;
  wirePairCount: number;
}

export function normalizeAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

/**
 * Computes the deterministic gravity-hanging equilibrium transform for a plate
 * held by a single remaining screw at (pinX, pinY).
 * Shared by both PuzzleCore (solver) and PhysicsWorld (Matter.js) so physics
 * causality and solver logic agree 100%.
 */
export function computeSinglePinSwingTransform(
  plate: PlateSpec,
  pinX: number,
  pinY: number
): SwingTransform {
  const initAngle = plate.angle ?? 0;
  const localVerts = getPlateLocalVertices(plate);
  const dx = plate.x - pinX;
  const dy = plate.y - pinY;
  const lever = Math.hypot(dx, dy);

  // If pinned directly at center of mass, plate does not swing appreciably
  if (lever < SWING_MIN_LEVER || (Math.abs(dx) < 8 && dy > 0)) {
    return {
      swings: false,
      pivotX: pinX,
      pivotY: pinY,
      targetX: plate.x,
      targetY: plate.y,
      targetAngle: initAngle,
      deltaAngle: 0,
      worldVertices: transformVertices(localVerts, plate.x, plate.y, initAngle),
    };
  }

  // Gravity pulls center of mass straight below pivot (+PI/2 in canvas coords where +Y is down)
  const curAngle = Math.atan2(dy, dx);
  let deltaAngle = normalizeAngle(Math.PI * 0.5 - curAngle);
  // Break exact top-dead-center symmetry deterministically by zLayer
  if (Math.abs(Math.abs(deltaAngle) - Math.PI) < 0.05) {
    deltaAngle = plate.zLayer % 2 === 0 ? Math.PI : -Math.PI;
  }

  const targetAngle = initAngle + deltaAngle;
  const cos = Math.cos(deltaAngle);
  const sin = Math.sin(deltaAngle);
  const targetX = pinX + dx * cos - dy * sin;
  const targetY = pinY + dx * sin + dy * cos;

  return {
    swings: true,
    pivotX: pinX,
    pivotY: pinY,
    targetX,
    targetY,
    targetAngle,
    deltaAngle,
    worldVertices: transformVertices(localVerts, targetX, targetY, targetAngle),
  };
}

/**
 * Builds the deterministic FIFO queue of 3-slot collector boxes for a level.
 */
export function buildBoxQueue(spec: LevelSpec): ScrewColor[] {
  const counts: Record<ScrewColor, number> = {
    red: 0,
    amber: 0,
    cyan: 0,
    purple: 0,
    emerald: 0,
    coral: 0,
  };
  for (const s of spec.screws) {
    counts[s.color] += 1;
  }

  const needed: Record<ScrewColor, number> = {
    red: Math.floor(counts.red / 3),
    amber: Math.floor(counts.amber / 3),
    cyan: Math.floor(counts.cyan / 3),
    purple: Math.floor(counts.purple / 3),
    emerald: Math.floor(counts.emerald / 3),
    coral: Math.floor(counts.coral / 3),
  };

  const queue: ScrewColor[] = [];
  for (const c of spec.boxOrder) {
    if (needed[c] > 0) {
      queue.push(c);
      needed[c] -= 1;
    }
  }

  let added = true;
  while (added) {
    added = false;
    for (const c of SCREW_COLORS) {
      if (needed[c] > 0) {
        queue.push(c);
        needed[c] -= 1;
        added = true;
      }
    }
  }

  return queue;
}

export function pullNextBoxColor(boxQueue: ScrewColor[]): ScrewColor | null {
  if (boxQueue.length === 0) return null;
  return boxQueue.shift() ?? null;
}

export function precomputeLevel(spec: LevelSpec): PrecomputedLevel {
  const plateIndexById = new Map<string, number>();
  const plateLocalPolys: Vec2[][] = [];
  const platePolys: Vec2[][] = [];
  const plateScrews: number[][] = [];

  spec.plates.forEach((p, idx) => {
    plateIndexById.set(p.id, idx);
    plateLocalPolys.push(getPlateLocalVertices(p));
    platePolys.push(getPlateWorldVertices(p));
    plateScrews.push([]);
  });

  const screwPlates: number[][] = spec.screws.map(() => []);
  const pairGroups = new Map<string, number[]>();

  spec.screws.forEach((s, i) => {
    for (const pid of s.plateIds) {
      const pIdx = plateIndexById.get(pid);
      if (pIdx !== undefined) {
        plateScrews[pIdx].push(i);
        screwPlates[i].push(pIdx);
      }
    }
    if (s.pairId) {
      const arr = pairGroups.get(s.pairId) ?? [];
      arr.push(i);
      pairGroups.set(s.pairId, arr);
    }
  });

  const pairPartnerInit = new Array<number>(spec.screws.length).fill(-1);
  for (const indices of pairGroups.values()) {
    if (indices.length === 2) {
      pairPartnerInit[indices[0]] = indices[1];
      pairPartnerInit[indices[1]] = indices[0];
    }
  }

  const staticOccluders: number[][] = spec.screws.map((s) => {
    const list: number[] = [];
    for (let pIdx = 0; pIdx < spec.plates.length; pIdx++) {
      const plate = spec.plates[pIdx];
      if (plate.zLayer <= s.layer) continue;
      if (s.plateIds.includes(plate.id)) continue;
      if (circleIntersectsPolygon(s.x, s.y, OCCLUSION_MARGIN, platePolys[pIdx])) {
        list.push(pIdx);
      }
    }
    return list;
  });

  return {
    spec,
    platePolys,
    plateLocalPolys,
    plateScrews,
    plateIndexById,
    screwPlates,
    pairPartnerInit,
    staticOccluders,
  };
}

export function createInitialState(pre: PrecomputedLevel, dockCapacity = 5): PuzzleState {
  const { spec, pairPartnerInit } = pre;
  const state: PuzzleState = {
    removed: new Array<boolean>(spec.screws.length).fill(false),
    freezeLeft: spec.screws.map((s) =>
      s.kind === 'frozen' ? Math.max(1, s.freezeCount ?? 1) : 0
    ),
    bombTimers: spec.screws.map((s) => (s.kind === 'bomb' ? Math.max(1, s.bombMoves ?? 6) : 0)),
    pairPartner: pairPartnerInit.slice(),
    boxes: [],
    queue: buildBoxQueue(spec),
    dock: [],
    dockCapacity,
    steps: 0,
    boxesCleared: 0,
  };
  settleBoxesAndDock(state);
  return state;
}

export function clonePuzzleState(s: PuzzleState): PuzzleState {
  return {
    removed: s.removed.slice(),
    freezeLeft: s.freezeLeft.slice(),
    bombTimers: s.bombTimers.slice(),
    pairPartner: s.pairPartner.slice(),
    boxes: s.boxes.map((b) => ({ color: b.color, filled: b.filled })),
    queue: s.queue.slice(),
    dock: s.dock.slice(),
    dockCapacity: s.dockCapacity,
    steps: s.steps,
    boxesCleared: s.boxesCleared,
  };
}

/**
 * Computes active plate world polygons for a given PuzzleState, including
 * deterministic single-pin gravity swing when exactly 1 screw remains on a plate.
 */
export function getActivePlatePolys(pre: PrecomputedLevel, state: PuzzleState): (Vec2[] | null)[] {
  const { spec, plateScrews, platePolys } = pre;
  const out: (Vec2[] | null)[] = new Array(spec.plates.length).fill(null);

  for (let pIdx = 0; pIdx < spec.plates.length; pIdx++) {
    const screws = plateScrews[pIdx];
    let remainingCount = 0;
    let lastScrewIdx = -1;
    for (let k = 0; k < screws.length; k++) {
      const sIdx = screws[k];
      if (!state.removed[sIdx]) {
        remainingCount += 1;
        lastScrewIdx = sIdx;
      }
    }
    if (remainingCount === 0) {
      out[pIdx] = null;
    } else if (remainingCount >= 2) {
      out[pIdx] = platePolys[pIdx];
    } else {
      const pin = spec.screws[lastScrewIdx];
      const swing = computeSinglePinSwingTransform(spec.plates[pIdx], pin.x, pin.y);
      out[pIdx] = swing.worldVertices;
    }
  }
  return out;
}

/**
 * Computes occluded flags and clickable flags for every screw in `state`.
 */
export function computeBoardStatus(
  pre: PrecomputedLevel,
  state: PuzzleState
): {
  occluded: boolean[];
  wireLocked: boolean[];
  clickable: boolean[];
  blockingPlates: number[][];
} {
  const { spec } = pre;
  const n = spec.screws.length;
  const activePolys = getActivePlatePolys(pre, state);
  const occluded = new Array<boolean>(n).fill(false);
  const blockingPlates: number[][] = Array.from({ length: n }, () => []);

  for (let i = 0; i < n; i++) {
    if (state.removed[i]) continue;
    const s = spec.screws[i];
    for (let pIdx = 0; pIdx < spec.plates.length; pIdx++) {
      const poly = activePolys[pIdx];
      if (!poly) continue;
      const plate = spec.plates[pIdx];
      if (plate.zLayer <= s.layer) continue;
      if (s.plateIds.includes(plate.id)) continue;
      if (circleIntersectsPolygon(s.x, s.y, OCCLUSION_MARGIN, poly)) {
        occluded[i] = true;
        blockingPlates[i].push(pIdx);
      }
    }
  }

  const wireLocked = new Array<boolean>(n).fill(false);
  const clickable = new Array<boolean>(n).fill(false);

  for (let i = 0; i < n; i++) {
    if (state.removed[i]) continue;
    if (occluded[i] || state.freezeLeft[i] > 0) continue;

    const partner = state.pairPartner[i];
    if (partner >= 0 && !state.removed[partner]) {
      if (occluded[partner] || state.freezeLeft[partner] > 0) {
        wireLocked[i] = true;
        continue;
      }
    }
    clickable[i] = true;
  }

  return { occluded, wireLocked, clickable, blockingPlates };
}

/**
 * Resolves full boxes, spawns FIFO replacement boxes, auto-transfers matching
 * dock screws into active boxes, and returns how many boxes completed.
 */
export function settleBoxesAndDock(state: PuzzleState): number {
  let totalCompleted = 0;
  let changed = true;
  while (changed) {
    changed = false;

    for (let i = state.boxes.length - 1; i >= 0; i--) {
      if (state.boxes[i].filled >= 3) {
        state.boxes.splice(i, 1);
        state.boxesCleared += 1;
        totalCompleted += 1;
        changed = true;
      }
    }

    while (state.boxes.length < 2 && state.queue.length > 0) {
      const nextColor = pullNextBoxColor(state.queue);
      if (!nextColor) break;
      state.boxes.push({ color: nextColor, filled: 0 });
      changed = true;
    }

    for (const box of state.boxes) {
      while (box.filled < 3) {
        const idx = state.dock.indexOf(box.color);
        if (idx === -1) break;
        state.dock.splice(idx, 1);
        box.filled += 1;
        changed = true;
      }
    }
  }
  return totalCompleted;
}

/**
 * Applies a single player move (unscrewing `screwIdx`) using exact unified game rules.
 */
export function applyMove(
  pre: PrecomputedLevel,
  state: PuzzleState,
  screwIdx: number
): StepOutcome {
  const { spec, plateScrews, screwPlates } = pre;
  const n = spec.screws.length;
  const beforeStatus = computeBoardStatus(pre, state);

  if (screwIdx < 0 || screwIdx >= n || state.removed[screwIdx] || !beforeStatus.clickable[screwIdx]) {
    return {
      ok: false,
      nextState: state,
      outcome: 'continue',
      droppedPlates: [],
      swungPlates: [],
      unlockedScrews: [],
      thawedScrews: [],
      severedPartner: -1,
      boxesCompleted: 0,
      defusedBomb: false,
      wentToBox: false,
    };
  }

  const screw = spec.screws[screwIdx];
  const next = clonePuzzleState(state);

  // Determine target: matching active box (prefer fuller box) or dock
  let targetBox: SimBox | null = null;
  for (const b of next.boxes) {
    if (b.color === screw.color && b.filled < 3) {
      if (!targetBox || b.filled > targetBox.filled) {
        targetBox = b;
      }
    }
  }

  if (!targetBox && next.dock.length >= next.dockCapacity) {
    return {
      ok: false,
      nextState: state,
      outcome: 'dock_full',
      droppedPlates: [],
      swungPlates: [],
      unlockedScrews: [],
      thawedScrews: [],
      severedPartner: -1,
      boxesCompleted: 0,
      defusedBomb: false,
      wentToBox: false,
    };
  }

  next.removed[screwIdx] = true;
  next.steps += 1;

  const defusedBomb = next.bombTimers[screwIdx] > 0;
  next.bombTimers[screwIdx] = 0;

  // Sever twin-wire link if active
  let severedPartner = -1;
  const partner = next.pairPartner[screwIdx];
  if (partner >= 0) {
    severedPartner = partner;
    next.pairPartner[screwIdx] = -1;
    next.pairPartner[partner] = -1;
  }

  // Place into box or dock
  let wentToBox = false;
  if (targetBox) {
    targetBox.filled += 1;
    wentToBox = true;
  } else {
    next.dock.push(screw.color);
  }

  // Detect plate swings and full plate drops
  const droppedPlates: number[] = [];
  const swungPlates: number[] = [];
  for (const pIdx of screwPlates[screwIdx]) {
    let rem = 0;
    for (const sIdx of plateScrews[pIdx]) {
      if (!next.removed[sIdx]) rem += 1;
    }
    if (rem === 0) {
      droppedPlates.push(pIdx);
    } else if (rem === 1) {
      swungPlates.push(pIdx);
    }
  }

  // Resolve full boxes + FIFO spawn + auto-dock vacuum
  const boxesCompleted = settleBoxesAndDock(next);

  // Ice/shield thaw: each completed box OR dropped plate cracks 1 layer of ice on all board frozen screws!
  const thawCharges = droppedPlates.length + boxesCompleted;
  const thawedScrews: number[] = [];
  if (thawCharges > 0) {
    for (let i = 0; i < n; i++) {
      if (!next.removed[i] && next.freezeLeft[i] > 0) {
        next.freezeLeft[i] = Math.max(0, next.freezeLeft[i] - thawCharges);
        if (next.freezeLeft[i] === 0) {
          thawedScrews.push(i);
        }
      }
    }
  }

  // Decrement countdown on all remaining on-board bombs
  let bombExploded = false;
  for (let i = 0; i < n; i++) {
    if (!next.removed[i] && next.bombTimers[i] > 0) {
      next.bombTimers[i] -= 1;
      if (next.bombTimers[i] <= 0) {
        bombExploded = true;
      }
    }
  }

  const afterStatus = computeBoardStatus(pre, next);
  const unlockedScrews: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!next.removed[i] && beforeStatus.occluded[i] && !afterStatus.occluded[i]) {
      unlockedScrews.push(i);
    }
  }

  if (bombExploded) {
    return {
      ok: true,
      nextState: next,
      outcome: 'bomb_exploded',
      droppedPlates,
      swungPlates,
      unlockedScrews,
      thawedScrews,
      severedPartner,
      boxesCompleted,
      defusedBomb,
      wentToBox,
    };
  }

  // Check win
  const anyRemaining = next.removed.some((r) => !r);
  if (!anyRemaining && next.dock.length === 0 && next.boxes.length === 0) {
    return {
      ok: true,
      nextState: next,
      outcome: 'win',
      droppedPlates,
      swungPlates,
      unlockedScrews,
      thawedScrews,
      severedPartner,
      boxesCompleted,
      defusedBomb,
      wentToBox,
    };
  }

  // Strict dock-full check (after settleBoxesAndDock already auto-vacuumed any matches)
  if (anyRemaining && next.dock.length >= next.dockCapacity) {
    return {
      ok: true,
      nextState: next,
      outcome: 'dock_full',
      droppedPlates,
      swungPlates,
      unlockedScrews,
      thawedScrews,
      severedPartner,
      boxesCompleted,
      defusedBomb,
      wentToBox,
    };
  }

  // Deadlock check (no clickable screw left while screws remain)
  if (anyRemaining && !afterStatus.clickable.some(Boolean)) {
    return {
      ok: true,
      nextState: next,
      outcome: 'deadlock',
      droppedPlates,
      swungPlates,
      unlockedScrews,
      thawedScrews,
      severedPartner,
      boxesCompleted,
      defusedBomb,
      wentToBox,
    };
  }

  return {
    ok: true,
    nextState: next,
    outcome: 'continue',
    droppedPlates,
    swungPlates,
    unlockedScrews,
    thawedScrews,
    severedPartner,
    boxesCompleted,
    defusedBomb,
    wentToBox,
  };
}

function encodeState(s: PuzzleState): string {
  const n = s.removed.length;
  let rem = '';
  for (let i = 0; i < n; i++) {
    if (s.removed[i]) rem += '1';
    else if (s.freezeLeft[i] > 0) rem += `f${s.freezeLeft[i]}`;
    else rem += '0';
  }
  const boxesKey = s.boxes
    .map((b) => `${b.color[0]}${b.filled}`)
    .sort()
    .join(',');
  const dockKey = [...s.dock].sort().map((c) => c[0]).join('');
  let bombKey = '';
  for (let i = 0; i < n; i++) {
    if (!s.removed[i] && s.bombTimers[i] > 0) {
      bombKey += `${i}:${s.bombTimers[i]},`;
    }
  }
  return `${rem}|${boxesKey}|${dockKey}|${bombKey}`;
}

/**
 * Generates a concise Chinese tactical explanation for why `screwIdx` is the optimal next move.
 */
export function explainMove(
  pre: PrecomputedLevel,
  state: PuzzleState,
  screwIdx: number
): string {
  const screw = pre.spec.screws[screwIdx];
  const colorName = PALETTE[screw.color].name.slice(0, 1); // 红/琥/冰/紫/翡/珊 -> use short clear color
  const shortColorMap: Record<ScrewColor, string> = {
    red: '红',
    amber: '黄',
    cyan: '青',
    purple: '紫',
    emerald: '绿',
    coral: '橘',
  };
  const c = shortColorMap[screw.color];

  const step = applyMove(pre, state, screwIdx);
  if (!step.ok) return '点击高亮螺丝继续拆解';

  if (step.defusedBomb) {
    return `立即拆除${c}色炸弹，解除倒计时危机！`;
  }

  // Check if dropping/swinging a plate exposed a bomb!
  const unlockedBomb = step.unlockedScrews.find((idx) => step.nextState.bombTimers[idx] > 0);
  if (unlockedBomb !== undefined) {
    const bc = shortColorMap[pre.spec.screws[unlockedBomb].color];
    if (step.droppedPlates.length > 0) {
      return `先拧${c}钉掉板，露出下方${bc}色炸弹！`;
    }
    return `先拧这颗${c}钉让压板摆开，露出${bc}色炸弹！`;
  }

  if (step.droppedPlates.length > 0 && step.unlockedScrews.length > 0) {
    return `拧下${c}钉让顶板掉落，解锁下方压住的螺丝`;
  }

  if (step.swungPlates.length > 0 && step.unlockedScrews.length > 0) {
    return `先拆这侧${c}钉，利用重力摆板露出底层螺丝`;
  }

  if (step.boxesCompleted > 0 && step.thawedScrews.length > 0) {
    return `凑满顶部${c}箱，顺势震裂冰封锁！`;
  }

  if (step.boxesCompleted > 0 && state.dock.length > 0) {
    const nextColor = state.queue[0];
    if (nextColor && state.dock.includes(nextColor)) {
      return `封满${c}箱唤出${shortColorMap[nextColor]}箱，自动清空暂存槽！`;
    }
    return `装满${c}色箱封箱，推进下一箱队列`;
  }

  if (step.severedPartner >= 0) {
    return `双生导线已就绪，先拆这颗${c}钉切断联动锁`;
  }

  if (!step.wentToBox) {
    const nextColor = state.queue[0];
    if (nextColor === screw.color) {
      return `先将${c}钉暂存槽位，下一箱正是${c}色！`;
    }
    if (step.droppedPlates.length > 0) {
      return `暂存这颗${c}钉拆掉压板，打开下层通道`;
    }
    return `先腾出这颗${c}钉，为后续拆板与封箱铺路`;
  }

  if (step.thawedScrews.length > 0) {
    return `拧下${c}钉破除冰锁，解锁关键螺丝`;
  }

  return `优先拧下高亮${c}色螺丝，直入顶部收纳箱`;
}

/**
 * Bounded Best-First / A* puzzle solver shared between verification scripts and
 * the live in-game「💡 思路提示」button.
 */
export function solveFromState(
  pre: PrecomputedLevel,
  initial: PuzzleState,
  maxExpansions = 45000
): SolverResult {
  const { spec } = pre;
  const n = spec.screws.length;

  // Already won?
  if (!initial.removed.some((r) => !r) && initial.dock.length === 0) {
    return {
      solvable: true,
      solution: [],
      statesExplored: 0,
      firstMoveIndex: -1,
      hintText: '本关已完成！',
    };
  }

  const nextBoxColorBonus = (s: PuzzleState): number => {
    const nextC = s.queue[0];
    if (!nextC) return 0;
    let cnt = 0;
    for (const c of s.dock) if (c === nextC) cnt += 1;
    return cnt;
  };

  function heuristic(s: PuzzleState): number {
    let remaining = 0;
    let frozenRem = 0;
    let bombUrgency = 0;
    for (let i = 0; i < n; i++) {
      if (!s.removed[i]) {
        remaining += 1;
        if (s.freezeLeft[i] > 0) frozenRem += s.freezeLeft[i];
        if (s.bombTimers[i] > 0) {
          if (s.bombTimers[i] <= 2) bombUrgency += (4 - s.bombTimers[i]) * 22;
          else if (s.bombTimers[i] <= 4) bombUrgency += (5 - s.bombTimers[i]) * 6;
        }
      }
    }
    const boxProgress = s.boxes.reduce((acc, b) => acc + b.filled, 0);
    const stagedNext = nextBoxColorBonus(s);
    const dockRisk =
      s.dock.length >= s.dockCapacity - 1 ? s.dock.length * 14 : s.dock.length * 8;
    return (
      remaining * 13 +
      dockRisk -
      boxProgress * 5 -
      stagedNext * 4 +
      frozenRem * 5 +
      bombUrgency
    );
  }

  interface Node {
    score: number;
    state: PuzzleState;
    parent: Node | null;
    move: number;
  }

  const heap: Node[] = [];
  const push = (node: Node) => {
    heap.push(node);
    let idx = heap.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (heap[parent].score <= heap[idx].score) break;
      const tmp = heap[parent];
      heap[parent] = heap[idx];
      heap[idx] = tmp;
      idx = parent;
    }
  };
  const pop = (): Node | undefined => {
    if (heap.length === 0) return undefined;
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let idx = 0;
      const len = heap.length;
      while (true) {
        const l = idx * 2 + 1;
        const r = idx * 2 + 2;
        let smallest = idx;
        if (l < len && heap[l].score < heap[smallest].score) smallest = l;
        if (r < len && heap[r].score < heap[smallest].score) smallest = r;
        if (smallest === idx) break;
        const tmp = heap[idx];
        heap[idx] = heap[smallest];
        heap[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  };

  const visited = new Set<string>();
  visited.add(encodeState(initial));
  push({ score: heuristic(initial), state: initial, parent: null, move: -1 });

  let expansions = 0;
  let goalNode: Node | null = null;

  while (heap.length > 0 && expansions < maxExpansions) {
    const node = pop()!;
    expansions += 1;

    const status = computeBoardStatus(pre, node.state);
    const candidates: number[] = [];
    for (let i = 0; i < n; i++) {
      if (status.clickable[i]) candidates.push(i);
    }

    for (const pick of candidates) {
      const res = applyMove(pre, node.state, pick);
      if (!res.ok) continue;

      if (res.outcome === 'win') {
        goalNode = { score: 0, state: res.nextState, parent: node, move: pick };
        break;
      }
      if (res.outcome !== 'continue') {
        continue;
      }

      const key = encodeState(res.nextState);
      if (visited.has(key)) continue;
      visited.add(key);

      push({
        score: heuristic(res.nextState) + res.nextState.steps * 0.25,
        state: res.nextState,
        parent: node,
        move: pick,
      });
    }

    if (goalNode) break;
  }

  if (!goalNode) {
    return {
      solvable: false,
      solution: [],
      statesExplored: expansions,
      firstMoveIndex: -1,
      hintText: '当前局面已入死局，建议点击 ↶ 撤回一步 或重开！',
    };
  }

  const solution: number[] = [];
  let cur: Node | null = goalNode;
  while (cur && cur.move >= 0) {
    solution.push(cur.move);
    cur = cur.parent;
  }
  solution.reverse();

  const firstMove = solution[0] ?? -1;
  return {
    solvable: true,
    solution,
    statesExplored: expansions,
    firstMoveIndex: firstMove,
    hintText: firstMove >= 0 ? explainMove(pre, initial, firstMove) : '继续拆解！',
  };
}

export function solveLevel(spec: LevelSpec, maxExpansions = 45000): SolverResult {
  const pre = precomputeLevel(spec);
  const init = createInitialState(pre, 5);
  return solveFromState(pre, init, maxExpansions);
}

/**
 * Validates structural integrity and exact 0-powerup solvability of a LevelSpec.
 */
export function verifyPuzzleSpec(spec: LevelSpec): PuzzleVerificationResult {
  const errors: string[] = [];
  const colorCounts: Record<string, number> = {};

  if (spec.screws.length === 0) {
    errors.push('Level has no screws');
  }

  const screwIds = new Set<string>();
  const plateMap = new Map<string, PlateSpec>();
  const platePolys = new Map<string, Vec2[]>();
  const plateScrewCounts = new Map<string, number>();
  const pairGroups = new Map<string, string[]>();

  for (const plate of spec.plates) {
    if (plateMap.has(plate.id)) errors.push(`Duplicate plate id: ${plate.id}`);
    plateMap.set(plate.id, plate);
    platePolys.set(plate.id, getPlateWorldVertices(plate));
    plateScrewCounts.set(plate.id, 0);
  }

  for (const s of spec.screws) {
    if (screwIds.has(s.id)) errors.push(`Duplicate screw id: ${s.id}`);
    screwIds.add(s.id);
    colorCounts[s.color] = (colorCounts[s.color] ?? 0) + 1;

    if (
      s.x < BOARD_SAFE_MIN_X ||
      s.x > BOARD_SAFE_MAX_X ||
      s.y < BOARD_SAFE_MIN_Y ||
      s.y > BOARD_SAFE_MAX_Y
    ) {
      errors.push(`Screw ${s.id} out of board bounds (${s.x}, ${s.y})`);
    }

    for (const pid of s.plateIds) {
      const plate = plateMap.get(pid);
      if (!plate) {
        errors.push(`Screw ${s.id} references unknown plate ${pid}`);
        continue;
      }
      plateScrewCounts.set(pid, (plateScrewCounts.get(pid) ?? 0) + 1);
      if (!circleIntersectsPolygon(s.x, s.y, 12, platePolys.get(pid)!)) {
        errors.push(`Screw ${s.id} (${s.x},${s.y}) does not lie on plate ${pid}`);
      }
    }

    if (s.pairId) {
      const arr = pairGroups.get(s.pairId) ?? [];
      arr.push(s.id);
      pairGroups.set(s.pairId, arr);
    }
  }

  for (const [color, count] of Object.entries(colorCounts)) {
    if (count % 3 !== 0) {
      errors.push(`Color "${color}" count is ${count}, not a multiple of 3`);
    }
  }

  for (let i = 0; i < spec.screws.length; i++) {
    for (let j = i + 1; j < spec.screws.length; j++) {
      const dist = Math.hypot(spec.screws[i].x - spec.screws[j].x, spec.screws[i].y - spec.screws[j].y);
      if (dist < MIN_SCREW_DIST_STRICT) {
        errors.push(
          `Screws ${spec.screws[i].id} and ${spec.screws[j].id} too close (${dist.toFixed(1)}px)`
        );
      }
    }
  }

  for (const plate of spec.plates) {
    const cnt = plateScrewCounts.get(plate.id) ?? 0;
    if (cnt < 2) {
      errors.push(`Plate ${plate.id} has only ${cnt} screw(s) (minimum 2 required)`);
    }
  }

  for (const [pid, ids] of pairGroups.entries()) {
    if (ids.length !== 2) {
      errors.push(`Wire pair "${pid}" must have exactly 2 screws, found ${ids.length}`);
    }
  }

  const pre = precomputeLevel(spec);
  const initState = createInitialState(pre, 5);
  const initStatus = computeBoardStatus(pre, initState);
  const initialOccludedCount = initStatus.occluded.filter(Boolean).length;

  let swingPlateCount = 0;
  for (let pIdx = 0; pIdx < spec.plates.length; pIdx++) {
    const screws = pre.plateScrews[pIdx];
    const canSwing = screws.some((sIdx) => {
      const s = spec.screws[sIdx];
      return computeSinglePinSwingTransform(spec.plates[pIdx], s.x, s.y).swings;
    });
    if (canSwing) swingPlateCount += 1;
  }

  const bombCount = spec.screws.filter((s) => s.kind === 'bomb').length;
  const frozenCount = spec.screws.filter((s) => s.kind === 'frozen').length;
  const wirePairCount = pairGroups.size;

  if (errors.length > 0) {
    return {
      valid: false,
      solvable: false,
      errors,
      colorCounts,
      solutionSteps: -1,
      statesExplored: 0,
      initialOccludedCount,
      swingPlateCount,
      bombCount,
      frozenCount,
      wirePairCount,
    };
  }

  const solved = solveFromState(pre, initState, 60000);
  if (!solved.solvable) {
    errors.push(`Unsolvable without powerups (explored ${solved.statesExplored} states)`);
  } else {
    // Replay solution step by step to double-verify 100% integrity
    let replayState = initState;
    let won = false;
    for (const move of solved.solution) {
      const res = applyMove(pre, replayState, move);
      if (!res.ok) {
        errors.push(`Replay illegal move at screw index ${move}`);
        break;
      }
      replayState = res.nextState;
      if (res.outcome === 'win') {
        won = true;
        break;
      }
      if (res.outcome !== 'continue') {
        errors.push(`Replay ended prematurely with ${res.outcome}`);
        break;
      }
    }
    if (!won) {
      errors.push('Replay did not reach win state');
    }
  }

  return {
    valid: errors.length === 0,
    solvable: errors.length === 0 && solved.solvable,
    errors,
    colorCounts,
    solutionSteps: solved.solvable ? solved.solution.length : -1,
    statesExplored: solved.statesExplored,
    initialOccludedCount,
    swingPlateCount,
    bombCount,
    frozenCount,
    wirePairCount,
  };
}

function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Mindless Bot A: Pure Random Bot — taps a uniformly random clickable screw every turn.
 */
export function simulateRandomBot(spec: LevelSpec, trials = 200): BotStats {
  const pre = precomputeLevel(spec);
  const rand = makePrng(spec.id * 2654435761 + 101);
  let wins = 0;
  let dockFullLosses = 0;
  let bombLosses = 0;
  let deadlockLosses = 0;

  for (let t = 0; t < trials; t++) {
    let state = createInitialState(pre, 5);
    let outcome: StepOutcome['outcome'] = 'deadlock';

    for (let step = 0; step < spec.screws.length + 2; step++) {
      const status = computeBoardStatus(pre, state);
      const clickable: number[] = [];
      for (let i = 0; i < spec.screws.length; i++) {
        if (status.clickable[i]) clickable.push(i);
      }
      if (clickable.length === 0) {
        outcome = 'deadlock';
        break;
      }
      const pick = clickable[Math.floor(rand() * clickable.length)];
      const res = applyMove(pre, state, pick);
      state = res.nextState;
      outcome = res.outcome;
      if (outcome !== 'continue') break;
    }

    if (outcome === 'win') wins += 1;
    else if (outcome === 'bomb_exploded') bombLosses += 1;
    else if (outcome === 'dock_full') dockFullLosses += 1;
    else deadlockLosses += 1;
  }

  return {
    trials,
    wins,
    winRate: wins / Math.max(1, trials),
    dockFullLosses,
    bombLosses,
    deadlockLosses,
  };
}

/**
 * Mindless Bot B: Greedy Match Bot — always taps a clickable screw matching one of the
 * active top collector boxes (randomly among matches, zero occlusion/bomb/next-box planning);
 * if no clickable screw matches an active box, taps a random clickable screw.
 */
export function simulateGreedyBot(spec: LevelSpec, trials = 200): BotStats {
  const pre = precomputeLevel(spec);
  const rand = makePrng(spec.id * 1597334677 + 777);
  let wins = 0;
  let dockFullLosses = 0;
  let bombLosses = 0;
  let deadlockLosses = 0;

  for (let t = 0; t < trials; t++) {
    let state = createInitialState(pre, 5);
    let outcome: StepOutcome['outcome'] = 'deadlock';

    for (let step = 0; step < spec.screws.length + 2; step++) {
      const status = computeBoardStatus(pre, state);
      const activeColors = new Set(state.boxes.filter((b) => b.filled < 3).map((b) => b.color));
      const matching: number[] = [];
      const fallback: number[] = [];
      for (let i = 0; i < spec.screws.length; i++) {
        if (!status.clickable[i]) continue;
        if (activeColors.has(spec.screws[i].color)) matching.push(i);
        else fallback.push(i);
      }
      const pool = matching.length > 0 ? matching : fallback;
      if (pool.length === 0) {
        outcome = 'deadlock';
        break;
      }
      const pick = pool[Math.floor(rand() * pool.length)];
      const res = applyMove(pre, state, pick);
      state = res.nextState;
      outcome = res.outcome;
      if (outcome !== 'continue') break;
    }

    if (outcome === 'win') wins += 1;
    else if (outcome === 'bomb_exploded') bombLosses += 1;
    else if (outcome === 'dock_full') dockFullLosses += 1;
    else deadlockLosses += 1;
  }

  return {
    trials,
    wins,
    winRate: wins / Math.max(1, trials),
    dockFullLosses,
    bombLosses,
    deadlockLosses,
  };
}
