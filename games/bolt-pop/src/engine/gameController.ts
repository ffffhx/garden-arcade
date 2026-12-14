import { getBoxHolePos, getDockHolePos, SCREW_HIT_RADIUS } from '../layout';
import { CAMPAIGN_LEVELS, generateDailyLevel } from '../levels/levels';
import { PALETTE } from '../levels/palette';
import { pointInPolygon } from '../levels/shapes';
import {
  buildBoxQueue,
  precomputeLevel,
  pullNextBoxColor,
  settleBoxesAndDock,
  solveFromState,
  type PrecomputedLevel,
  type PuzzleState,
} from './puzzleCore';
import { LAYOUT } from '../types';
import { PhysicsWorld, type PhysicsPlateSnapshot } from './physics';
import type {
  CollectorBox,
  DockSlot,
  ElectricArcEffect,
  FloatingCallout,
  FlyingScrew,
  GameEvent,
  GameMode,
  GamePhase,
  GameSnapshot,
  LevelSpec,
  PersistedProgress,
  PowerupInventory,
  PowerupType,
  RuntimePlate,
  RuntimeScrew,
  ScrewColor,
  ScrewKind,
  ShockwaveRing,
  WireLinkVisual,
} from '../types';

const STORAGE_KEY = 'bolt_pop_puzzle_progress_v2';
const INITIAL_DOCK_SLOTS = 5;
const MAX_DOCK_SLOTS = 7;
const BOX_CLOSE_DURATION = 0.34;
const BOX_ENTER_DURATION = 0.22;
const FLIGHT_DURATION_BOARD_BOX = 0.24;
const FLIGHT_DURATION_BOARD_DOCK = 0.22;
const FLIGHT_DURATION_DOCK_BOX = 0.2;

interface UndoSnapshot {
  screws: RuntimeScrew[];
  plates: PhysicsPlateSnapshot[];
  activeBoxes: CollectorBox[];
  boxQueue: ScrewColor[];
  dockSlots: DockSlot[];
  flyingScrews: FlyingScrew[];
  score: number;
  combo: number;
  movesCount: number;
  defusedBombs: number;
  dominoChains: number;
  boxesCleared: number;
}

function getTodayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function defaultProgress(): PersistedProgress {
  return {
    highestClearedLevel: 0,
    currentStreak: 0,
    bestStreak: 0,
    dailyDate: getTodayDateStr(),
    dailyRound: 1,
    dailyBestRound: 0,
    muted: false,
    totalScore: 0,
  };
}

function loadProgress(): PersistedProgress {
  const base = defaultProgress();
  try {
    const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined;
    if (!storage) return base;
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<PersistedProgress>;
    const today = getTodayDateStr();
    const sameDay = parsed.dailyDate === today;
    return {
      highestClearedLevel: Math.max(0, Math.floor(parsed.highestClearedLevel ?? 0)),
      currentStreak: Math.max(0, Math.floor(parsed.currentStreak ?? 0)),
      bestStreak: Math.max(0, Math.floor(parsed.bestStreak ?? 0)),
      dailyDate: today,
      dailyRound: sameDay ? Math.max(1, Math.floor(parsed.dailyRound ?? 1)) : 1,
      dailyBestRound: Math.max(0, Math.floor(parsed.dailyBestRound ?? 0)),
      muted: Boolean(parsed.muted),
      totalScore: Math.max(0, Math.floor(parsed.totalScore ?? 0)),
    };
  } catch {
    return base;
  }
}

function saveProgress(progress: PersistedProgress): void {
  try {
    const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined;
    if (!storage) return;
    storage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

export interface BoltPopDebugApi {
  getSnapshot: () => GameSnapshot;
  loadLevel: (id: number) => void;
  startCampaign: (id?: number) => void;
  startDaily: (round?: number) => void;
  restartLevel: () => void;
  nextLevel: () => void;
  handleTap: (x: number, y: number) => boolean;
  usePowerup: (type: PowerupType) => boolean;
  requestHint: () => { solvable: boolean; screwId: string | null; message: string };
  getPlayableScrews: () => Array<{
    id: string;
    color: ScrewColor;
    x: number;
    y: number;
    kind: ScrewKind;
    bombCountdown: number;
    matchesActiveBox: boolean;
  }>;
  getBlockedScrews: () => Array<{
    id: string;
    color: ScrewColor;
    x: number;
    y: number;
    occluded: boolean;
    isFrozen: boolean;
    wireLocked: boolean;
    blockingPlateIds: string[];
  }>;
}

export class GameController {
  private physics = new PhysicsWorld();
  private listeners = new Set<(e: GameEvent) => void>();
  private progress: PersistedProgress = loadProgress();

  private phase: GamePhase = 'title';
  private mode: GameMode = 'campaign';
  private currentLevel: LevelSpec = CAMPAIGN_LEVELS[0];
  private precomputed: PrecomputedLevel = precomputeLevel(CAMPAIGN_LEVELS[0]);
  private dailyRound = 1;

  private screws: RuntimeScrew[] = [];
  private plates: RuntimePlate[] = [];
  private activeBoxes: CollectorBox[] = [];
  private boxQueue: ScrewColor[] = [];
  private dockSlots: DockSlot[] = [];
  private flyingScrews: FlyingScrew[] = [];
  private electricArcs: ElectricArcEffect[] = [];

  private score = 0;
  private combo = 0;
  private comboDecayTimer = 0;
  private movesCount = 0;
  private defusedBombs = 0;
  private dominoChains = 0;
  private boxesCleared = 0;
  private boxesTotal = 0;
  private powerups: PowerupInventory = { extraDock: 1, hammer: 1, undo: 1 };
  private hammerArmed = false;
  private hintScrewId: string | null = null;
  private hintMessage: string | null = null;
  private loseReason: 'dock_full' | 'bomb_exploded' | 'deadlock' | null = null;

  private hitstopTimer = 0;
  private shakeIntensity = 0;
  private flashAlpha = 0;
  private flashColor = '#ffffff';
  private callouts: FloatingCallout[] = [];
  private shockwaves: ShockwaveRing[] = [];
  private time = 0;

  private nextBoxUid = 1;
  private nextFlightUid = 1;
  private nextCalloutUid = 1;
  private undoStack: UndoSnapshot[] = [];

  constructor() {
    const nextId = Math.min(CAMPAIGN_LEVELS.length, Math.max(1, this.progress.highestClearedLevel + 1));
    this.setupLevel(this.getCampaignSpec(nextId), 'campaign', 'title');
  }

  public onEvent(cb: (e: GameEvent) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private emit(event: GameEvent): void {
    for (const cb of this.listeners) {
      cb(event);
    }
  }

  public getProgress(): PersistedProgress {
    return { ...this.progress };
  }

  public setMuted(muted: boolean): void {
    this.progress.muted = muted;
    saveProgress(this.progress);
  }

  public getCampaignCount(): number {
    return CAMPAIGN_LEVELS.length;
  }

  private getCampaignSpec(levelId: number): LevelSpec {
    const clamped = Math.max(1, Math.min(CAMPAIGN_LEVELS.length, Math.floor(levelId)));
    return CAMPAIGN_LEVELS[clamped - 1];
  }

  public startCampaign(levelId?: number): void {
    const id =
      levelId !== undefined
        ? levelId
        : Math.min(CAMPAIGN_LEVELS.length, Math.max(1, this.progress.highestClearedLevel + 1));
    this.setupLevel(this.getCampaignSpec(id), 'campaign', 'playing');
  }

  public loadLevel(levelId: number): void {
    this.setupLevel(this.getCampaignSpec(levelId), 'campaign', 'playing');
  }

  public startDaily(round?: number): void {
    const today = getTodayDateStr();
    if (this.progress.dailyDate !== today) {
      this.progress.dailyDate = today;
      this.progress.dailyRound = 1;
      saveProgress(this.progress);
    }
    this.dailyRound = round !== undefined ? Math.max(1, Math.floor(round)) : this.progress.dailyRound;
    const spec = generateDailyLevel(today, this.dailyRound);
    this.setupLevel(spec, 'daily', 'playing');
  }

  public restartLevel(): void {
    this.setupLevel(this.currentLevel, this.mode, 'playing');
  }

  public nextLevel(): void {
    if (this.mode === 'daily') {
      this.startDaily(this.dailyRound + 1);
      return;
    }
    const nextId = this.currentLevel.id < CAMPAIGN_LEVELS.length ? this.currentLevel.id + 1 : 1;
    this.setupLevel(this.getCampaignSpec(nextId), 'campaign', 'playing');
  }

  public returnToTitle(): void {
    this.phase = 'title';
    this.hammerArmed = false;
    this.clearHint();
  }

  private clearHint(): void {
    this.hintScrewId = null;
    this.hintMessage = null;
  }

  private setupLevel(spec: LevelSpec, mode: GameMode, phase: GamePhase): void {
    this.currentLevel = spec;
    this.precomputed = precomputeLevel(spec);
    this.mode = mode;
    this.phase = phase;
    this.score = 0;
    this.combo = 0;
    this.comboDecayTimer = 0;
    this.movesCount = 0;
    this.defusedBombs = 0;
    this.dominoChains = 0;
    this.boxesCleared = 0;
    this.loseReason = null;
    this.hammerArmed = false;
    this.clearHint();
    this.hitstopTimer = 0;
    this.shakeIntensity = 0;
    this.flashAlpha = 0;
    this.callouts = [];
    this.shockwaves = [];
    this.flyingScrews = [];
    this.electricArcs = [];
    this.undoStack = [];
    this.powerups = { extraDock: 1, hammer: 1, undo: 1 };

    this.screws = spec.screws.map((s) => ({
      id: s.id,
      color: s.color,
      x: s.x,
      y: s.y,
      layer: s.layer,
      kind: s.kind ?? 'normal',
      isFrozen: s.kind === 'frozen',
      freezeCount: s.kind === 'frozen' ? Math.max(1, s.freezeCount ?? 1) : 0,
      bombCountdown: s.kind === 'bomb' ? Math.max(1, s.bombMoves ?? 6) : 0,
      bombMax: s.kind === 'bomb' ? Math.max(1, s.bombMoves ?? 6) : 0,
      pairId: s.pairId ?? null,
      wireLocked: false,
      plateIds: [...s.plateIds],
      status: 'board',
      occluded: false,
      blockingPlateIds: [],
      shakeTimer: 0,
      thawFlash: 0,
      unlockFlash: 0,
      wireFlash: 0,
      headAngle: ((s.x * 13 + s.y * 7) % 360) * (Math.PI / 180),
    }));

    this.plates = this.physics.init(spec.plates, this.screws);

    this.dockSlots = Array.from({ length: INITIAL_DOCK_SLOTS }, (_, index) => ({
      index,
      screwId: null,
      color: null,
      reserved: false,
    }));

    this.boxQueue = buildBoxQueue(spec);
    this.boxesTotal = this.boxQueue.length;
    this.activeBoxes = [];

    for (let slotIndex = 0; slotIndex < 2; slotIndex++) {
      const color = this.boxQueue.shift();
      if (!color) break;
      this.activeBoxes.push({
        id: `box_${this.nextBoxUid++}`,
        color,
        filled: 0,
        reserved: 0,
        slotIndex,
        state: 'entering',
        animProgress: 0,
      });
    }
  }

  /**
   * Builds a pure PuzzleState mirroring the live board (including settled in-flight screws)
   * so the shared A* solver can compute exact tactical hints from any mid-game state.
   */
  private buildLivePuzzleState(): PuzzleState {
    const idToIdx = new Map<string, number>();
    this.currentLevel.screws.forEach((s, i) => idToIdx.set(s.id, i));

    const removed = this.screws.map((s) => s.status !== 'board');
    const freezeLeft = this.screws.map((s) => (s.status === 'board' && s.isFrozen ? s.freezeCount : 0));
    const bombTimers = this.screws.map((s) =>
      s.status === 'board' && s.kind === 'bomb' ? s.bombCountdown : 0
    );

    const pairPartner = new Array<number>(this.screws.length).fill(-1);
    const activePairs = new Map<string, number[]>();
    this.screws.forEach((s, idx) => {
      if (s.status === 'board' && s.pairId) {
        const arr = activePairs.get(s.pairId) ?? [];
        arr.push(idx);
        activePairs.set(s.pairId, arr);
      }
    });
    for (const pair of activePairs.values()) {
      if (pair.length === 2) {
        pairPartner[pair[0]] = pair[1];
        pairPartner[pair[1]] = pair[0];
      }
    }

    const boxes = this.activeBoxes
      .filter((b) => b.state !== 'closing')
      .map((b) => ({ color: b.color, filled: Math.min(3, b.reserved) }));

    const dock: ScrewColor[] = [];
    for (const d of this.dockSlots) {
      if (d.screwId !== null && d.color !== null) {
        dock.push(d.color);
      }
    }

    const state: PuzzleState = {
      removed,
      freezeLeft,
      bombTimers,
      pairPartner,
      boxes,
      queue: [...this.boxQueue],
      dock,
      dockCapacity: this.dockSlots.length,
      steps: this.movesCount,
      boxesCleared: this.boxesCleared,
    };
    settleBoxesAndDock(state);
    return state;
  }

  /**
   * Solver-driven「💡 思路提示」button:
   * Computes a real winning step from the current live state via the shared A* solver,
   * highlights the recommended screw, and displays a concise tactical explanation.
   */
  public requestHint(): { solvable: boolean; screwId: string | null; message: string } {
    if (this.phase !== 'playing') {
      return { solvable: false, screwId: null, message: '' };
    }

    const liveState = this.buildLivePuzzleState();
    const solved = solveFromState(this.precomputed, liveState, 35000);

    if (solved.solvable && solved.firstMoveIndex >= 0) {
      const target = this.screws[solved.firstMoveIndex];
      this.hintScrewId = target ? target.id : null;
      this.hintMessage = `💡 ${solved.hintText}`;
      if (target) {
        this.addShockwave(target.x, target.y, '#ffd166', 64);
        this.emit({ type: 'hint_shown', x: target.x, y: target.y, color: target.color });
      }
      return { solvable: true, screwId: this.hintScrewId, message: this.hintMessage };
    }

    this.hintScrewId = null;
    this.hintMessage = `💡 ${solved.hintText}`;
    this.addCallout('当前已入死局，建议撤回!', 225, 300, '#ff6b81', 0.96);
    this.emit({ type: 'blocked_tap', x: 225, y: 300 });
    return { solvable: false, screwId: null, message: this.hintMessage };
  }

  private addCallout(text: string, x: number, y: number, color = '#ffffff', scale = 1): void {
    this.callouts.push({
      id: this.nextCalloutUid++,
      text,
      x,
      y,
      color,
      scale,
      age: 0,
      duration: 1.05,
    });
  }

  private addShockwave(x: number, y: number, color: string, maxRadius = 110): void {
    this.shockwaves.push({
      x,
      y,
      color,
      radius: 10,
      maxRadius,
      age: 0,
      duration: 0.42,
    });
  }

  private captureUndoSnapshot(): UndoSnapshot {
    return {
      screws: this.screws.map((s) => ({
        ...s,
        plateIds: [...s.plateIds],
        blockingPlateIds: [...s.blockingPlateIds],
      })),
      plates: this.physics.captureSnapshot(),
      activeBoxes: this.activeBoxes.map((b) => ({ ...b })),
      boxQueue: [...this.boxQueue],
      dockSlots: this.dockSlots.map((d) => ({ ...d })),
      flyingScrews: this.flyingScrews.map((f) => ({ ...f })),
      score: this.score,
      combo: this.combo,
      movesCount: this.movesCount,
      defusedBombs: this.defusedBombs,
      dominoChains: this.dominoChains,
      boxesCleared: this.boxesCleared,
    };
  }

  private pushUndoSnapshot(): void {
    this.undoStack.push(this.captureUndoSnapshot());
    if (this.undoStack.length > 25) {
      this.undoStack.shift();
    }
  }

  public usePowerup(type: PowerupType): boolean {
    const canRescueFromLoss =
      this.phase === 'lost' &&
      (type === 'undo' || (type === 'extraDock' && this.loseReason === 'dock_full'));
    if (this.phase !== 'playing' && !canRescueFromLoss) {
      return false;
    }

    this.clearHint();

    if (type === 'extraDock') {
      if (this.powerups.extraDock <= 0 || this.dockSlots.length >= MAX_DOCK_SLOTS) {
        this.addCallout('暂存槽已达上限', 225, 224, '#ffd166', 0.9);
        this.emit({ type: 'blocked_tap', x: 225, y: 204 });
        return false;
      }
      this.powerups.extraDock -= 1;
      this.dockSlots.push({
        index: this.dockSlots.length,
        screwId: null,
        color: null,
        reserved: false,
      });
      this.hammerArmed = false;
      if (this.phase === 'lost' && this.loseReason === 'dock_full') {
        this.phase = 'playing';
        this.loseReason = null;
      }
      this.addCallout('+1 临时暂存槽!', 225, 198, '#38e4ff', 1.05);
      this.emit({ type: 'powerup_used', x: 225, y: 204, label: 'extraDock' });
      return true;
    }

    if (type === 'hammer') {
      if (this.powerups.hammer <= 0) {
        this.emit({ type: 'blocked_tap', x: 225, y: 480 });
        return false;
      }
      this.hammerArmed = !this.hammerArmed;
      if (this.hammerArmed) {
        this.addCallout('碎板锤就绪：点击任意压板或冰锁', 225, 286, '#ffb830', 0.92);
      }
      return true;
    }

    if (type === 'undo') {
      if (this.powerups.undo <= 0 || this.undoStack.length === 0) {
        this.addCallout('无可撤回步数', 225, 286, '#ffd166', 0.9);
        this.emit({ type: 'blocked_tap', x: 225, y: 480 });
        return false;
      }
      const snap = this.undoStack.pop()!;
      this.powerups.undo -= 1;
      this.hammerArmed = false;
      this.screws = snap.screws.map((s) => ({
        ...s,
        plateIds: [...s.plateIds],
        blockingPlateIds: [...s.blockingPlateIds],
      }));
      this.plates = this.physics.restoreFromSnapshot(
        this.currentLevel.plates,
        snap.plates,
        this.screws
      );
      this.activeBoxes = snap.activeBoxes.map((b) => ({ ...b }));
      this.boxQueue = [...snap.boxQueue];
      this.dockSlots = snap.dockSlots.map((d) => ({ ...d }));
      this.flyingScrews = snap.flyingScrews.map((f) => ({ ...f }));
      this.score = snap.score;
      this.combo = snap.combo;
      this.movesCount = snap.movesCount;
      this.defusedBombs = snap.defusedBombs;
      this.dominoChains = snap.dominoChains;
      this.boxesCleared = snap.boxesCleared;
      this.phase = 'playing';
      this.loseReason = null;
      this.addCallout('已撤回一步', 225, 290, '#8cf0ff', 1.0);
      this.emit({ type: 'powerup_used', x: 225, y: 440, label: 'undo' });
      return true;
    }

    return false;
  }

  public handleTap(logicalX: number, logicalY: number): boolean {
    if (this.phase !== 'playing') return false;

    if (this.hammerArmed) {
      return this.handleHammerTap(logicalX, logicalY);
    }

    const dockCompletelyClaimed = this.dockSlots.every((d) => d.screwId !== null || d.reserved);
    const anyBoxTransitioning = this.activeBoxes.some(
      (b) => b.state === 'closing' || b.state === 'entering'
    );
    const anyDockMatchesBox = this.dockSlots.some(
      (d) => d.color !== null && this.findMatchingBoxForColor(d.color) !== null
    );
    if (dockCompletelyClaimed && !anyBoxTransitioning && !anyDockMatchesBox) {
      return false;
    }

    const screw = this.findTappedScrew(logicalX, logicalY);
    if (!screw) return false;

    // 1. Occluded by higher-layer plate -> flash & micro-shake the exact blocking upper plate(s) + metallic clang!
    if (screw.occluded) {
      screw.shakeTimer = 0.36;
      this.physics.flashBlockingPlates(screw.blockingPlateIds);
      this.addCallout('被上层压板压住！先拆上方板', screw.x, screw.y - 26, '#ffd166', 0.88);
      this.emit({ type: 'blocked_tap', x: screw.x, y: screw.y, color: screw.color });
      return false;
    }

    // 2. Frozen / ice-shield locked -> explain box-clear or plate-drop unlock condition
    if (screw.isFrozen) {
      screw.shakeTimer = 0.38;
      this.addCallout(
        `❄️ 冰封(${screw.freezeCount}层)：封箱或掉板破冰!`,
        screw.x,
        screw.y - 26,
        '#8cf0ff',
        0.88
      );
      this.emit({ type: 'blocked_tap', x: screw.x, y: screw.y, color: screw.color });
      return false;
    }

    // 3. Twin-wire locked because partner screw is still occluded or frozen
    if (screw.wireLocked && screw.pairId) {
      screw.shakeTimer = 0.38;
      screw.wireFlash = 1.0;
      const partner = this.screws.find(
        (s) => s.id !== screw.id && s.status === 'board' && s.pairId === screw.pairId
      );
      if (partner) {
        partner.shakeTimer = 0.38;
        partner.wireFlash = 1.0;
        if (partner.blockingPlateIds.length > 0) {
          this.physics.flashBlockingPlates(partner.blockingPlateIds);
        }
      }
      this.addCallout('🔗 导线联动锁：先露出另一端!', screw.x, screw.y - 26, '#ffb830', 0.88);
      this.emit({ type: 'wire_blocked', x: screw.x, y: screw.y, color: screw.color });
      return false;
    }

    // 4. Determine target: matching active box OR free dock slot
    const targetBox = this.findMatchingBoxForColor(screw.color);
    const freeDock = targetBox ? null : this.findFreeDockSlot();

    if (!targetBox && !freeDock) {
      screw.shakeTimer = 0.35;
      this.addCallout('5 槽暂存已满!', screw.x, screw.y - 24, '#ff6b6b', 0.95);
      this.emit({ type: 'blocked_tap', x: screw.x, y: screw.y, color: screw.color });
      this.checkWinLose();
      return false;
    }

    // Valid move! Clear active hint & record undo snapshot before mutating
    this.clearHint();
    this.pushUndoSnapshot();
    this.movesCount += 1;

    this.extractScrewFromBoard(screw, targetBox, freeDock);
    this.tickBombCountdowns();

    return true;
  }

  private findTappedScrew(x: number, y: number): RuntimeScrew | null {
    let best: RuntimeScrew | null = null;
    let bestScore = -Infinity;

    for (const s of this.screws) {
      if (s.status !== 'board') continue;
      const dist = Math.hypot(s.x - x, s.y - y);
      if (dist <= SCREW_HIT_RADIUS) {
        // Prefer clickable top-layer screws, then highest z-layer, then closest center
        const clickableBonus = !s.occluded ? 100 : 0;
        const score = clickableBonus + s.layer * 10 - dist * 0.1;
        if (score > bestScore) {
          best = s;
          bestScore = score;
        }
      }
    }
    return best;
  }

  private handleHammerTap(x: number, y: number): boolean {
    const screw = this.findTappedScrew(x, y);

    // 1. Hammer on frozen screw -> break all ice layers immediately
    if (screw && screw.isFrozen) {
      this.pushUndoSnapshot();
      this.powerups.hammer -= 1;
      this.hammerArmed = false;
      screw.freezeCount = 0;
      screw.isFrozen = false;
      screw.thawFlash = 1;
      this.physics.computeOccludedScrews(this.screws, false);
      this.addShockwave(screw.x, screw.y, '#38e4ff', 110);
      this.addCallout('🔨 碎锤破冰!', screw.x, screw.y - 24, '#8cf0ff', 1.15);
      this.emit({ type: 'powerup_used', x: screw.x, y: screw.y, label: 'hammer' });
      this.emit({ type: 'ice_shatter', x: screw.x, y: screw.y, color: screw.color, heavy: true });
      return true;
    }

    // 2. Hammer on any attached plate -> violently knock off the plate!
    let targetPlate: RuntimePlate | null = null;
    const activePlates = this.plates
      .filter((p) => p.status === 'pinned' || p.status === 'swinging')
      .sort((a, b) => b.zLayer - a.zLayer);

    for (const p of activePlates) {
      if (pointInPolygon({ x, y }, p.worldVertices)) {
        targetPlate = p;
        break;
      }
    }
    if (!targetPlate && screw && screw.plateIds.length > 0) {
      targetPlate = activePlates.find((p) => screw.plateIds.includes(p.id)) ?? null;
    }
    if (!targetPlate && activePlates.length > 0) {
      targetPlate = activePlates[0];
    }

    if (!targetPlate) {
      this.hammerArmed = false;
      return false;
    }

    this.pushUndoSnapshot();
    this.powerups.hammer -= 1;
    this.hammerArmed = false;

    const knocked = this.physics.hammerKnockPlate(targetPlate.id);
    if (knocked) {
      for (const s of this.screws) {
        s.plateIds = s.plateIds.filter((pid) => pid !== targetPlate!.id);
      }
      const unlocked = this.physics.computeOccludedScrews(this.screws, true);
      this.handleUnlockedScrews(unlocked);
      this.crackAllFrozenScrews(1, '掉板破冰!');

      this.hitstopTimer = 0.08;
      this.shakeIntensity = 11;
      this.flashAlpha = 0.24;
      this.flashColor = '#ffb830';
      this.addShockwave(targetPlate.x, targetPlate.y, '#ffb830', 120);
      this.addCallout('🔨 碎板锤掀板!', targetPlate.x, targetPlate.y - 16, '#ffd166', 1.15);
      this.emit({ type: 'powerup_used', x: targetPlate.x, y: targetPlate.y, label: 'hammer' });
      this.emit({ type: 'plate_drop', x: targetPlate.x, y: targetPlate.y, heavy: true });
      return true;
    }

    return false;
  }

  private findMatchingBoxForColor(color: ScrewColor): CollectorBox | null {
    let best: CollectorBox | null = null;
    for (const box of this.activeBoxes) {
      if (box.state === 'closing') continue;
      if (box.color !== color) continue;
      if (box.reserved >= 3) continue;
      if (!best || box.reserved > best.reserved) {
        best = box;
      }
    }
    return best;
  }

  private findFreeDockSlot(): DockSlot | null {
    return this.dockSlots.find((d) => d.screwId === null && !d.reserved) ?? null;
  }

  private getFreeDockCount(): number {
    let count = 0;
    for (const d of this.dockSlots) {
      if (d.screwId === null && !d.reserved) count += 1;
    }
    return count;
  }

  private handleUnlockedScrews(unlocked: RuntimeScrew[]): void {
    if (unlocked.length === 0) return;
    for (const s of unlocked) {
      this.addShockwave(s.x, s.y, '#ffd166', 44);
    }
    const first = unlocked[0];
    this.emit({ type: 'screw_unlock', x: first.x, y: first.y, color: first.color });
  }

  /**
   * Cracks `charges` layers of ice on all currently frozen board screws
   * (triggered whenever a plate drops OR a collector box completes!).
   */
  private crackAllFrozenScrews(charges: number, calloutPrefix: string): void {
    if (charges <= 0) return;
    let shatteredAny = false;
    let crackedAny = false;
    let firstTarget: RuntimeScrew | null = null;

    for (const s of this.screws) {
      if (s.status !== 'board' || !s.isFrozen) continue;
      s.freezeCount = Math.max(0, s.freezeCount - charges);
      s.thawFlash = 1.0;
      crackedAny = true;
      if (!firstTarget) firstTarget = s;

      if (s.freezeCount <= 0) {
        s.isFrozen = false;
        s.unlockFlash = 1.0;
        shatteredAny = true;
        this.dominoChains += 1;
        this.score += 120;
        this.addShockwave(s.x, s.y, '#38e4ff', 88);
        this.addCallout(`❄️ ${calloutPrefix}`, s.x, s.y - 26, '#8cf0ff', 1.06);
        this.emit({ type: 'ice_shatter', x: s.x, y: s.y, color: s.color, heavy: false });
      }
    }

    if (crackedAny) {
      this.physics.computeOccludedScrews(this.screws, false);
      if (!shatteredAny && firstTarget) {
        this.addCallout('❄️ 冰层裂纹 -1', firstTarget.x, firstTarget.y - 24, '#8cf0ff', 0.9);
      }
    }
  }

  private extractScrewFromBoard(
    screw: RuntimeScrew,
    targetBox: CollectorBox | null,
    targetDock: DockSlot | null
  ): void {
    const wasBomb = screw.kind === 'bomb' && screw.bombCountdown > 0;
    const activePairId = screw.pairId;

    screw.status = 'flying';
    screw.occluded = false;
    screw.blockingPlateIds = [];
    screw.isFrozen = false;
    screw.freezeCount = 0;
    screw.wireLocked = false;
    screw.pairId = null;

    if (wasBomb) {
      screw.bombCountdown = 0;
      this.defusedBombs += 1;
      this.score += 200;
      this.shakeIntensity = Math.max(this.shakeIntensity, 5);
      this.addShockwave(screw.x, screw.y, '#2ee59d', 95);
      this.addCallout('✓ 拆弹成功! +200', screw.x, screw.y - 28, '#2ee59d', 1.15);
      this.emit({ type: 'bomb_defuse', x: screw.x, y: screw.y, color: screw.color });
    }

    // Sever twin-wire link & spawn electric arc!
    if (activePairId) {
      const partner = this.screws.find(
        (s) => s.id !== screw.id && s.status === 'board' && s.pairId === activePairId
      );
      if (partner) {
        partner.pairId = null;
        partner.wireLocked = false;
        partner.thawFlash = 1.0;
        partner.unlockFlash = 1.0;
        this.dominoChains += 1;
        this.score += 150;
        this.electricArcs.push({
          x1: screw.x,
          y1: screw.y,
          x2: partner.x,
          y2: partner.y,
          age: 0,
          duration: 0.48,
          color: '#38e4ff',
        });
        this.addShockwave(partner.x, partner.y, '#ffd166', 68);
        this.addCallout('⚡ 导线解耦!', (screw.x + partner.x) * 0.5, (screw.y + partner.y) * 0.5 - 16, '#ffd166', 1.08);
        this.emit({
          type: 'wire_sever',
          x: screw.x,
          y: screw.y,
          x2: partner.x,
          y2: partner.y,
          color: screw.color,
        });
      }
    }

    // Release Matter.js pin constraints
    const { swungPlates, droppedPlates } = this.physics.releaseScrew(screw.id, this.screws);
    const newlyUnlocked = this.physics.computeOccludedScrews(this.screws, true);
    this.handleUnlockedScrews(newlyUnlocked);

    this.emit({
      type: 'screw_unscrew',
      x: screw.x,
      y: screw.y,
      color: screw.color,
    });

    for (const p of swungPlates) {
      this.emit({
        type: 'plate_swing',
        x: p.x,
        y: p.y,
        heavy: p.material === 'steel',
      });
    }

    if (droppedPlates.length > 0) {
      for (const p of droppedPlates) {
        this.shakeIntensity = Math.max(this.shakeIntensity, p.material === 'steel' ? 6.5 : 4);
        this.dominoChains += 1;
        this.emit({
          type: 'plate_drop',
          x: p.x,
          y: p.y,
          heavy: p.material === 'steel',
        });
      }
      this.crackAllFrozenScrews(droppedPlates.length, '掉板破冰!');
    }

    if (targetBox) {
      const holeIdx = targetBox.reserved;
      targetBox.reserved += 1;
      const dest = getBoxHolePos(targetBox.slotIndex, Math.min(2, holeIdx));
      this.launchFlight(
        screw,
        screw.x,
        screw.y,
        dest.x,
        dest.y,
        'box',
        holeIdx,
        targetBox.id,
        FLIGHT_DURATION_BOARD_BOX
      );
      this.score += 30;
    } else if (targetDock) {
      targetDock.reserved = true;
      targetDock.screwId = screw.id;
      targetDock.color = screw.color;
      const dest = getDockHolePos(targetDock.index, this.dockSlots.length);
      this.launchFlight(
        screw,
        screw.x,
        screw.y,
        dest.x,
        dest.y,
        'dock',
        targetDock.index,
        undefined,
        FLIGHT_DURATION_BOARD_DOCK
      );
      this.score += 10;

      const remainingFree = this.getFreeDockCount();
      if (remainingFree === 1) {
        this.flashAlpha = Math.max(this.flashAlpha, 0.18);
        this.flashColor = '#ff3b5c';
        this.addCallout('⚠ 仅剩 1 格暂存槽!', 225, LAYOUT.dockY - 30, '#ff6b81', 1.0);
        this.emit({ type: 'dock_warning', x: 225, y: LAYOUT.dockY });
      }
    }
  }

  private launchFlight(
    screw: RuntimeScrew,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    targetType: 'box' | 'dock' | 'blast',
    targetIndex: number,
    boxId: string | undefined,
    duration: number
  ): void {
    const midX = (fromX + toX) * 0.5;
    const arcLift = Math.min(115, Math.max(46, Math.hypot(toX - fromX, toY - fromY) * 0.28));
    const ctrlX = midX + (fromX < toX ? -22 : 22);
    const ctrlY = Math.min(fromY, toY) - arcLift;

    this.flyingScrews.push({
      id: `fly_${this.nextFlightUid++}`,
      screwId: screw.id,
      color: screw.color,
      fromX,
      fromY,
      toX,
      toY,
      ctrlX,
      ctrlY,
      progress: 0,
      duration,
      targetType,
      targetIndex,
      boxId,
      spinSpeed: 18,
      angle: screw.headAngle,
    });
  }

  private tickBombCountdowns(): void {
    let urgentBomb: RuntimeScrew | null = null;
    let tickedBomb: RuntimeScrew | null = null;

    for (const s of this.screws) {
      if (s.status !== 'board' || s.kind !== 'bomb') continue;
      if (s.bombCountdown <= 0) continue;

      s.bombCountdown -= 1;
      if (s.bombCountdown <= 0) {
        this.triggerLose('bomb_exploded', s.x, s.y);
        return;
      }

      if (s.bombCountdown <= 2) {
        if (!urgentBomb || s.bombCountdown < urgentBomb.bombCountdown) {
          urgentBomb = s;
        }
      } else if (!tickedBomb) {
        tickedBomb = s;
      }
    }

    if (urgentBomb) {
      this.flashAlpha = Math.max(this.flashAlpha, 0.24);
      this.flashColor = '#ff2244';
      this.shakeIntensity = Math.max(this.shakeIntensity, 4.5);
      this.addCallout(
        `⚠ 炸弹倒计时 ${urgentBomb.bombCountdown}!`,
        urgentBomb.x,
        urgentBomb.y - 30,
        '#ff4d6d',
        1.08
      );
      this.emit({
        type: 'bomb_tick',
        x: urgentBomb.x,
        y: urgentBomb.y,
        countdown: urgentBomb.bombCountdown,
        urgent: true,
      });
    } else if (tickedBomb) {
      this.emit({
        type: 'bomb_tick',
        x: tickedBomb.x,
        y: tickedBomb.y,
        countdown: tickedBomb.bombCountdown,
        urgent: false,
      });
    }
  }

  public update(dtSeconds: number): void {
    const dt = Math.min(Math.max(dtSeconds, 0), 0.05);
    this.time += dt;

    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 36);
    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.9);

    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.age += dt;
      c.y -= dt * 34;
      if (c.age >= c.duration) {
        this.callouts.splice(i, 1);
      }
    }
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.age += dt;
      const t = Math.min(1, sw.age / sw.duration);
      const easeOut = 1 - (1 - t) * (1 - t);
      sw.radius = 12 + (sw.maxRadius - 12) * easeOut;
      if (sw.age >= sw.duration) {
        this.shockwaves.splice(i, 1);
      }
    }
    for (let i = this.electricArcs.length - 1; i >= 0; i--) {
      this.electricArcs[i].age += dt;
      if (this.electricArcs[i].age >= this.electricArcs[i].duration) {
        this.electricArcs.splice(i, 1);
      }
    }

    for (const s of this.screws) {
      if (s.shakeTimer > 0) s.shakeTimer = Math.max(0, s.shakeTimer - dt);
      if (s.thawFlash > 0) s.thawFlash = Math.max(0, s.thawFlash - dt * 2.2);
      if (s.unlockFlash > 0) s.unlockFlash = Math.max(0, s.unlockFlash - dt * 1.9);
      if (s.wireFlash > 0) s.wireFlash = Math.max(0, s.wireFlash - dt * 2.4);
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      return;
    }

    if (this.combo > 0) {
      this.comboDecayTimer -= dt;
      if (this.comboDecayTimer <= 0) {
        this.combo = 0;
      }
    }

    if (this.phase !== 'playing') {
      for (const box of this.activeBoxes) {
        if (box.state === 'entering') {
          box.animProgress = Math.min(1, box.animProgress + dt / BOX_ENTER_DURATION);
          if (box.animProgress >= 1) box.state = 'active';
        }
      }
      return;
    }

    // 1. Step Matter.js physics & detect dynamic unlocks (e.g. from swinging plates!)
    const newlyUnlocked = this.physics.step(dt, this.screws);
    this.handleUnlockedScrews(newlyUnlocked);

    // 2. Step flying screws
    for (let i = this.flyingScrews.length - 1; i >= 0; i--) {
      const f = this.flyingScrews[i];
      f.progress = Math.min(1, f.progress + dt / f.duration);
      f.angle += f.spinSpeed * dt;
      if (f.progress >= 1) {
        this.flyingScrews.splice(i, 1);
        this.handleFlightArrival(f);
      }
    }

    // 3. Step active box animations
    for (let i = this.activeBoxes.length - 1; i >= 0; i--) {
      const box = this.activeBoxes[i];
      if (box.state === 'entering') {
        box.animProgress = Math.min(1, box.animProgress + dt / BOX_ENTER_DURATION);
        if (box.animProgress >= 1) {
          box.state = 'active';
          this.tryAutoTransferFromDock();
        }
      } else if (box.state === 'closing') {
        box.animProgress = Math.min(1, box.animProgress + dt / BOX_CLOSE_DURATION);
        if (box.animProgress >= 1) {
          const slotIndex = box.slotIndex;
          this.activeBoxes.splice(i, 1);
          this.boxesCleared += 1;
          this.spawnReplacementBox(slotIndex);
        }
      }
    }

    // 4. Evaluate win / lose
    this.checkWinLose();
  }

  private handleFlightArrival(flight: FlyingScrew): void {
    const screw = this.screws.find((s) => s.id === flight.screwId);
    if (!screw) return;

    if (flight.targetType === 'box') {
      screw.status = 'box';
      const box = this.activeBoxes.find((b) => b.id === flight.boxId);
      if (box) {
        box.filled += 1;
        this.emit({
          type: 'screw_land_box',
          x: flight.toX,
          y: flight.toY,
          color: flight.color,
          slotIndex: box.slotIndex,
        });

        if (box.filled >= 3 && box.state !== 'closing') {
          box.state = 'closing';
          box.animProgress = 0;
          this.combo += 1;
          this.comboDecayTimer = 3.0;
          const pts = 150 * Math.min(this.combo, 6);
          this.score += pts;
          this.shakeIntensity = Math.max(this.shakeIntensity, 5.5);

          const label =
            this.combo >= 2 ? `连消 ×${this.combo}! +${pts}` : `咔嚓封箱! +${pts}`;
          this.addCallout(
            label,
            flight.toX,
            flight.toY - 26,
            PALETTE[box.color].boxLight,
            this.combo >= 2 ? 1.18 : 1.05
          );
          this.emit({
            type: 'box_clear',
            x: flight.toX,
            y: flight.toY,
            color: box.color,
            combo: this.combo,
            slotIndex: box.slotIndex,
          });

          // Completing a box cracks 1 layer of ice on all frozen board screws!
          this.crackAllFrozenScrews(1, '封箱破冰!');
        }
      }
      return;
    }

    if (flight.targetType === 'dock') {
      screw.status = 'dock';
      const slot = this.dockSlots[flight.targetIndex];
      if (slot) {
        slot.reserved = false;
        slot.screwId = screw.id;
        slot.color = screw.color;
      }
      this.emit({
        type: 'screw_land_dock',
        x: flight.toX,
        y: flight.toY,
        color: flight.color,
        slotIndex: flight.targetIndex,
      });

      this.tryAutoTransferFromDock();
    }
  }

  private spawnReplacementBox(slotIndex: number): void {
    const nextColor = pullNextBoxColor(this.boxQueue);
    if (!nextColor) return;

    const newBox: CollectorBox = {
      id: `box_${this.nextBoxUid++}`,
      color: nextColor,
      filled: 0,
      reserved: 0,
      slotIndex,
      state: 'entering',
      animProgress: 0,
    };
    this.activeBoxes.push(newBox);
    this.activeBoxes.sort((a, b) => a.slotIndex - b.slotIndex);

    this.tryAutoTransferFromDock();
  }

  private tryAutoTransferFromDock(): void {
    for (const box of this.activeBoxes) {
      if (box.state === 'closing') continue;
      while (box.reserved < 3) {
        const dockSlot = this.dockSlots.find(
          (d) => d.screwId !== null && !d.reserved && d.color === box.color
        );
        if (!dockSlot || !dockSlot.screwId) break;

        const screw = this.screws.find((s) => s.id === dockSlot.screwId);
        const fromPos = getDockHolePos(dockSlot.index, this.dockSlots.length);

        dockSlot.screwId = null;
        dockSlot.color = null;
        dockSlot.reserved = false;

        if (!screw) continue;
        screw.status = 'flying';

        const holeIdx = box.reserved;
        box.reserved += 1;
        const toPos = getBoxHolePos(box.slotIndex, Math.min(2, holeIdx));

        this.launchFlight(
          screw,
          fromPos.x,
          fromPos.y,
          toPos.x,
          toPos.y,
          'box',
          holeIdx,
          box.id,
          FLIGHT_DURATION_DOCK_BOX
        );
      }
    }
  }

  private checkWinLose(): void {
    if (this.phase !== 'playing') return;

    if (this.flyingScrews.length > 0) return;
    if (this.activeBoxes.some((b) => b.state === 'closing' || b.state === 'entering')) return;

    const boardScrews = this.screws.filter((s) => s.status === 'board');
    const dockScrews = this.screws.filter((s) => s.status === 'dock');

    if (boardScrews.length === 0 && dockScrews.length === 0 && this.activeBoxes.length === 0 && this.boxQueue.length === 0) {
      this.triggerWin();
      return;
    }

    // Wait while any plate is still falling or actively swinging past threshold
    const anyPlateInMotion = this.plates.some((p) => p.status === 'falling');
    if (anyPlateInMotion) return;

    // Auto-transfer if any dock screw matches an active box
    for (const d of this.dockSlots) {
      if (d.color && this.findMatchingBoxForColor(d.color)) {
        this.tryAutoTransferFromDock();
        return;
      }
    }

    const allDockOccupied = this.dockSlots.every((d) => d.screwId !== null && !d.reserved);
    if (allDockOccupied && boardScrews.length > 0) {
      this.triggerLose('dock_full', 225, LAYOUT.dockY);
      return;
    }

    // Deadlock check: board screws remain, no swinging plate still rotating significantly,
    // and zero screws are clickable
    if (boardScrews.length > 0) {
      const anyClickable = boardScrews.some((s) => !s.occluded && !s.isFrozen && !s.wireLocked);
      if (!anyClickable) {
        const anySwingingStillMoving = this.plates.some(
          (p) => p.status === 'swinging' && p.targetSwingAngle !== null && Math.abs(p.angle - p.targetSwingAngle) > 0.12
        );
        if (!anySwingingStillMoving) {
          this.triggerLose('deadlock', 225, 480);
        }
      }
    }
  }

  private triggerWin(): void {
    this.phase = 'won';
    this.hammerArmed = false;
    this.clearHint();

    for (const s of this.screws) {
      s.status = 'cleared';
    }

    this.progress.currentStreak += 1;
    if (this.progress.currentStreak > this.progress.bestStreak) {
      this.progress.bestStreak = this.progress.currentStreak;
    }
    this.progress.totalScore += this.score;

    if (this.mode === 'campaign') {
      if (this.currentLevel.id > this.progress.highestClearedLevel) {
        this.progress.highestClearedLevel = this.currentLevel.id;
      }
    } else {
      if (this.dailyRound > this.progress.dailyBestRound) {
        this.progress.dailyBestRound = this.dailyRound;
      }
      this.progress.dailyRound = this.dailyRound + 1;
    }
    saveProgress(this.progress);

    this.flashAlpha = 0.28;
    this.flashColor = '#2ee59d';
    this.emit({
      type: 'level_win',
      x: 225,
      y: 380,
      combo: this.combo,
    });
  }

  private triggerLose(reason: 'dock_full' | 'bomb_exploded' | 'deadlock', x: number, y: number): void {
    if (this.phase !== 'playing') return;
    this.phase = 'lost';
    this.loseReason = reason;
    this.hammerArmed = false;
    this.clearHint();

    if (reason === 'bomb_exploded') {
      this.shakeIntensity = 22;
      this.flashAlpha = 0.65;
      this.flashColor = '#ff2a3c';
      this.addShockwave(x, y, '#ff5a1f', 215);
      this.addShockwave(x, y, '#ff1e42', 140);
      this.addCallout('💥 炸弹引爆!', x, y - 24, '#ff5268', 1.42);
    } else if (reason === 'deadlock') {
      this.shakeIntensity = 14;
      this.flashAlpha = 0.45;
      this.flashColor = '#ff9f1c';
      this.addCallout('⚠ 机关死锁!', x, y - 24, '#ffd166', 1.3);
    } else {
      this.shakeIntensity = 16;
      this.flashAlpha = 0.54;
      this.flashColor = '#ff2244';
      this.addShockwave(x, y, '#ff3b5c', 180);
      this.addCallout('⚠ 5 槽暂存已满!', x, y - 24, '#ff5268', 1.35);
    }

    this.progress.currentStreak = 0;
    saveProgress(this.progress);

    this.emit({
      type: 'level_lose',
      x,
      y,
      reason,
    });
  }

  private buildWireVisuals(): WireLinkVisual[] {
    const groups = new Map<string, RuntimeScrew[]>();
    for (const s of this.screws) {
      if (s.status === 'board' && s.pairId) {
        const arr = groups.get(s.pairId) ?? [];
        arr.push(s);
        groups.set(s.pairId, arr);
      }
    }
    const out: WireLinkVisual[] = [];
    for (const [pairId, list] of groups.entries()) {
      if (list.length !== 2) continue;
      const [a, b] = list;
      out.push({
        pairId,
        fromScrewId: a.id,
        toScrewId: b.id,
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        ready: !a.occluded && !a.isFrozen && !b.occluded && !b.isFrozen,
        flash: Math.max(a.wireFlash, b.wireFlash),
      });
    }
    return out;
  }

  public getSnapshot(): GameSnapshot {
    let remainingScrews = 0;
    for (const s of this.screws) {
      if (s.status === 'board' || s.status === 'dock' || s.status === 'flying') {
        remainingScrews += 1;
      }
    }

    return {
      phase: this.phase,
      mode: this.mode,
      levelId: this.currentLevel.id,
      levelName: this.currentLevel.name,
      levelTag: this.currentLevel.tag,
      hint: this.hintMessage ?? this.currentLevel.hint,
      theme: this.currentLevel.theme,
      score: this.score,
      combo: this.combo,
      movesCount: this.movesCount,
      defusedBombs: this.defusedBombs,
      dominoChains: this.dominoChains,
      boxesCleared: this.boxesCleared,
      boxesTotal: this.boxesTotal,
      remainingScrews,
      activeBoxes: this.activeBoxes,
      boxQueue: this.boxQueue,
      dockSlots: this.dockSlots,
      plates: this.plates,
      screws: this.screws,
      wires: this.buildWireVisuals(),
      electricArcs: this.electricArcs,
      flyingScrews: this.flyingScrews,
      powerups: { ...this.powerups },
      hammerArmed: this.hammerArmed,
      hintScrewId: this.hintScrewId,
      hintMessage: this.hintMessage,
      loseReason: this.loseReason,
      progress: { ...this.progress },
      hitstopTimer: this.hitstopTimer,
      shakeIntensity: this.shakeIntensity,
      flashAlpha: this.flashAlpha,
      flashColor: this.flashColor,
      callouts: this.callouts,
      shockwaves: this.shockwaves,
      time: this.time,
    };
  }

  public getDebugApi(): BoltPopDebugApi {
    return {
      getSnapshot: () => this.getSnapshot(),
      loadLevel: (id: number) => this.loadLevel(id),
      startCampaign: (id?: number) => this.startCampaign(id),
      startDaily: (round?: number) => this.startDaily(round),
      restartLevel: () => this.restartLevel(),
      nextLevel: () => this.nextLevel(),
      handleTap: (x: number, y: number) => this.handleTap(x, y),
      usePowerup: (type: PowerupType) => this.usePowerup(type),
      requestHint: () => this.requestHint(),
      getPlayableScrews: () => {
        const activeColors = new Set(
          this.activeBoxes.filter((b) => b.state !== 'closing' && b.reserved < 3).map((b) => b.color)
        );
        return this.screws
          .filter((s) => s.status === 'board' && !s.occluded && !s.isFrozen && !s.wireLocked)
          .map((s) => ({
            id: s.id,
            color: s.color,
            x: s.x,
            y: s.y,
            kind: s.kind,
            bombCountdown: s.bombCountdown,
            matchesActiveBox: activeColors.has(s.color),
          }));
      },
      getBlockedScrews: () =>
        this.screws
          .filter((s) => s.status === 'board' && (s.occluded || s.isFrozen || s.wireLocked))
          .map((s) => ({
            id: s.id,
            color: s.color,
            x: s.x,
            y: s.y,
            occluded: s.occluded,
            isFrozen: s.isFrozen,
            wireLocked: s.wireLocked,
            blockingPlateIds: [...s.blockingPlateIds],
          })),
    };
  }
}
