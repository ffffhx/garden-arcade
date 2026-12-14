import {
  ACTION_COSTS,
  BRAZIER_BLUEPRINTS,
  BRAZIER_SPEC,
  BUNKER_BOUNDS,
  BURIED_CACHE_BLUEPRINTS,
  BURIED_CACHE_SPEC,
  CHECKPOINT_SPEC,
  DIFFICULTY_PROFILES,
  ENDLESS_WAVE_SPEC,
  FLARE_SPEC,
  ICE_CRACK_SLOTS,
  INITIAL_STOCKPILE,
  LANDMARK_BLUEPRINTS,
  METRO_SHELTER_SPEC,
  MUTATOR_DEFS,
  ONBOARDING_SPEC,
  OVERPASS_SPEC,
  RADAR_STATION_SPEC,
  RADIO_TOWER_SPEC,
  RESCUABLE_SURVIVOR_BLUEPRINTS,
  RESCUE_LANDING,
  RESOURCE_META,
  SLED_DOG_SPEC,
  SLED_SPEC,
  SURVIVAL_LOG_MAX_ENTRIES,
  SURVIVOR_BANTER_LINES,
  SURVIVOR_BANTER_SPEC,
  SURVIVOR_BLUEPRINTS,
  SURVIVOR_JOB_META,
  SURVIVOR_JOB_ORDER,
  UPGRADE_SPECS,
  WINDOW_BLUEPRINTS,
  WOLF_BLUEPRINTS,
  WORLD_CONFIG,
  computeMutatorScoreMult,
  computeOutsideTempC,
  formatGameHourClock,
} from '../config';
import {
  computeDailySeedInfo,
  createStatefulMulberry32,
  getTodayDateString,
  type StatefulPrng,
} from '../prng';
import { sanitizeMutators } from '../storage';
import type {
  ActionHint,
  BuriedCacheState,
  CheckpointMeta,
  DailySeedInfo,
  DefeatReason,
  DifficultyMode,
  DistressSurvivorState,
  EndlessState,
  FacilityKey,
  FrostfallCheckpointV1,
  GameEvent,
  GameStateSnapshot,
  HeatBrazierState,
  IceCrackState,
  InteractableHit,
  MoveInput,
  MutatorId,
  OnboardingState,
  PlayerActionRequest,
  RadarStationState,
  RandomEventId,
  RandomEventState,
  ResourceBag,
  ResourceNodeState,
  ResourceType,
  SledDogState,
  SurvivalLogEntry,
  SurvivalLogTone,
  SurvivorBanterItem,
  SurvivorBanterTrigger,
  SurvivorJob,
  SurvivorState,
  WindowState,
  WolfState,
} from '../types';

interface Vec2 {
  x: number;
  z: number;
}

interface WallBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const PLAYER_RADIUS = 0.38;
const FURNACE_COLLIDER_RADIUS = 0.86;
const RESOURCE_KEYS: ResourceType[] = ['coal', 'wood', 'food', 'meds'];
const BASE_ICEQUAKE_HOURS = [30, 52, 64] as const;
const RANDOM_EVENT_BASE_HOURS = [15, 33, 50] as const;
const RANDOM_EVENT_TTL_SEC = 36;
const BASE_SURGE_WINDOWS: ReadonlyArray<readonly [number, number]> = [
  [11, 14.5],
  [27, 31.5],
  [40, 44.5],
  [53, 58.5],
  [63.5, 70.5],
];

const BUNKER_WALL_BOXES: WallBox[] = [
  // West wall
  {
    minX: BUNKER_BOUNDS.minX - 0.18,
    maxX: BUNKER_BOUNDS.minX + 0.18,
    minZ: BUNKER_BOUNDS.minZ - 0.18,
    maxZ: BUNKER_BOUNDS.maxZ + 0.18,
  },
  // East wall
  {
    minX: BUNKER_BOUNDS.maxX - 0.18,
    maxX: BUNKER_BOUNDS.maxX + 0.18,
    minZ: BUNKER_BOUNDS.minZ - 0.18,
    maxZ: BUNKER_BOUNDS.maxZ + 0.18,
  },
  // North wall
  {
    minX: BUNKER_BOUNDS.minX - 0.18,
    maxX: BUNKER_BOUNDS.maxX + 0.18,
    minZ: BUNKER_BOUNDS.minZ - 0.18,
    maxZ: BUNKER_BOUNDS.minZ + 0.18,
  },
  // South-west wall (left of doorway)
  {
    minX: BUNKER_BOUNDS.minX - 0.18,
    maxX: BUNKER_BOUNDS.doorCenterX - BUNKER_BOUNDS.doorHalfWidth,
    minZ: BUNKER_BOUNDS.maxZ - 0.18,
    maxZ: BUNKER_BOUNDS.maxZ + 0.18,
  },
  // South-east wall (right of doorway)
  {
    minX: BUNKER_BOUNDS.doorCenterX + BUNKER_BOUNDS.doorHalfWidth,
    maxX: BUNKER_BOUNDS.maxX + 0.18,
    minZ: BUNKER_BOUNDS.maxZ - 0.18,
    maxZ: BUNKER_BOUNDS.maxZ + 0.18,
  },
];

export function isInsideBunker(x: number, z: number): boolean {
  return (
    x > BUNKER_BOUNDS.minX + 0.12 &&
    x < BUNKER_BOUNDS.maxX - 0.12 &&
    z > BUNKER_BOUNDS.minZ + 0.12 &&
    z < BUNKER_BOUNDS.maxZ - 0.04
  );
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function emptyBag(): ResourceBag {
  return { coal: 0, wood: 0, food: 0, meds: 0 };
}

function createInitialNodes(
  difficulty: DifficultyMode,
  dailySeed: DailySeedInfo | null
): ResourceNodeState[] {
  const profile = DIFFICULTY_PROFILES[difficulty];
  const yieldScale = profile.resourceYieldMult * (dailySeed ? dailySeed.landmarkYieldMult : 1.0);
  return LANDMARK_BLUEPRINTS.map((bp) => {
    let cap = Math.max(4, Math.round(bp.maxRemaining * yieldScale));
    if (dailySeed && bp.kind === dailySeed.featuredLandmark) {
      cap = Math.max(cap + 2, Math.round(cap * 1.25));
    }
    return {
      id: bp.id,
      kind: bp.kind,
      label: bp.label,
      resource: bp.resource,
      bonusResource: bp.bonusResource,
      x: bp.x,
      z: bp.z,
      radius: bp.radius,
      remaining: cap,
      maxRemaining: cap,
      respawnTimer: 0,
      active: bp.startsActive,
      gatherProgress: 0,
      dropProgress: bp.startsActive ? 1 : 0,
      yieldPerCycle: bp.yieldPerCycle ?? (bp.farLandmark ? 2 : 1),
      farLandmark: Boolean(bp.farLandmark),
    };
  });
}

function createInitialWindows(): WindowState[] {
  return WINDOW_BLUEPRINTS.map((bp) => ({
    id: bp.id,
    label: bp.label,
    side: bp.side,
    x: bp.x,
    z: bp.z,
    integrity: 100,
    broken: false,
    planksApplied: 0,
  }));
}

function createInitialSurvivors(): SurvivorState[] {
  return SURVIVOR_BLUEPRINTS.map((bp, idx) => ({
    id: bp.id,
    name: bp.name,
    role: bp.role,
    homeX: bp.x,
    homeZ: bp.z,
    x: bp.x,
    z: bp.z,
    targetX: bp.x,
    targetZ: bp.z,
    facing: bp.facing,
    health: 96,
    hunger: 82,
    warmth: 88,
    sick: false,
    alive: true,
    mood: 'warming',
    job: bp.defaultJob,
    isMoving: false,
    workActive: false,
    workPhase: idx * 1.4,
    workCooldown: 2.2 + idx * 0.8,
    happyTimer: 0,
    coatColor: bp.coatColor,
    joinedHour: 0,
    boarded: false,
  }));
}

function createInitialBraziers(): HeatBrazierState[] {
  return BRAZIER_BLUEPRINTS.map((bp) => ({
    id: bp.id,
    label: bp.label,
    x: bp.x,
    z: bp.z,
    built: false,
    fuel: 0,
    heatOutput: 0,
    meltRadius: 0,
  }));
}

function createInitialDistress(): DistressSurvivorState[] {
  return RESCUABLE_SURVIVOR_BLUEPRINTS.map((bp) => ({
    id: bp.distressId,
    survivorId: bp.survivorId,
    name: bp.name,
    role: bp.role,
    coatColor: bp.coatColor,
    defaultJob: bp.defaultJob,
    spawnX: bp.spawnX,
    spawnZ: bp.spawnZ,
    x: bp.spawnX,
    z: bp.spawnZ,
    facing: 0,
    walkPhase: 0,
    status: 'inactive',
    flareActive: false,
    triggerHour: bp.triggerHour,
  }));
}

function createInitialWolves(): WolfState[] {
  return WOLF_BLUEPRINTS.map((bp) => ({
    id: bp.id,
    x: bp.homeX,
    z: bp.homeZ,
    facing: 0,
    behavior: 'inactive',
    alertLevel: 0,
    runPhase: 0,
    fleeTimer: 0,
    homeX: bp.homeX,
    homeZ: bp.homeZ,
  }));
}

function createInitialCracks(): IceCrackState[] {
  return ICE_CRACK_SLOTS.map((slot) => ({
    id: slot.id,
    x: slot.x,
    z: slot.z,
    angle: slot.angle,
    length: slot.length,
    intensity: 0,
  }));
}

function createInitialEndless(difficulty: DifficultyMode): EndlessState {
  const isEndless = difficulty === 'endless';
  return {
    active: isEndless,
    wave: 0,
    continuedFromVictory: false,
    nextWaveHour: ENDLESS_WAVE_SPEC.startHour,
    iceTideActive: false,
  };
}

function createInitialRadarStation(): RadarStationState {
  return {
    x: RADAR_STATION_SPEC.x,
    z: RADAR_STATION_SPEC.z,
    calibrated: false,
    calibratedCount: 0,
    nextReadyHour: 0,
    scanPulse: 0,
    forecastSurgeSec: null,
    forecastIcequakeSec: null,
    forecastAirdropSec: null,
    forecastUntilHour: 0,
  };
}

function createInitialSledDog(): SledDogState {
  return {
    adopted: false,
    x: 1.2,
    z: 6.1,
    facing: 0.25,
    behavior: 'inactive',
    animPhase: 0,
    barkPulse: 0,
    barkCooldown: 0,
    targetWolfId: null,
    insideBunker: false,
    wolvesDeterred: 0,
    petJoyTimer: 0,
    petCooldown: 0,
    petCount: 0,
    targetCacheId: null,
    cachesFound: 0,
  };
}

function createInitialBuriedCaches(): BuriedCacheState[] {
  return BURIED_CACHE_BLUEPRINTS.map((bp, idx) => ({
    id: bp.id,
    label: bp.label,
    x: bp.x,
    z: bp.z,
    active: true,
    discovered: false,
    dug: false,
    coal: bp.coal,
    meds: bp.meds,
    food: bp.food,
    wood: bp.wood,
    pulsePhase: idx * 1.35,
  }));
}

function createInitialOnboarding(): OnboardingState {
  return {
    stepGather: false,
    stepStoke: false,
    stepSurvive: false,
    dismissed: false,
    elapsedSec: 0,
  };
}

function createInitialStockpile(hasResourceDrought: boolean): ResourceBag {
  if (!hasResourceDrought) {
    return { ...INITIAL_STOCKPILE };
  }
  return {
    coal: Math.max(1, Math.floor(INITIAL_STOCKPILE.coal * 0.8)),
    wood: Math.max(1, Math.floor(INITIAL_STOCKPILE.wood * 0.8)),
    food: Math.max(1, Math.floor(INITIAL_STOCKPILE.food * 0.8)),
    meds: Math.max(1, Math.floor(INITIAL_STOCKPILE.meds * 0.8)),
  };
}

function createFreshState(
  autoStart: boolean,
  difficulty: DifficultyMode = 'normal',
  dailySeed: DailySeedInfo | null = null,
  mutators: MutatorId[] = []
): GameStateSnapshot {
  const startZ = autoStart ? 5.2 : 5.4;
  const profile = DIFFICULTY_PROFILES[difficulty];
  const activeMutators = sanitizeMutators(mutators);
  const mutatorScoreMult = computeMutatorScoreMult(activeMutators);
  const hasWhiteout = activeMutators.includes('whiteout_marathon');
  const hasDrought = activeMutators.includes('resource_drought');
  const endless = createInitialEndless(difficulty);
  const startTemp = computeOutsideTempC(
    0,
    false,
    false,
    difficulty,
    0,
    (dailySeed?.tempOffsetC ?? 0) + (hasWhiteout ? -6.0 : 0),
    false
  );
  const firstIcequakeHour = clamp(
    BASE_ICEQUAKE_HOURS[0] + (dailySeed?.icequakeOffsetHours ?? 0),
    16,
    70
  );
  const firstAirdropHour = clamp(24 + (dailySeed?.airdropHourShift ?? 0), 18, 30);

  const baseToastText =
    difficulty === 'extreme'
      ? '❄️ 极寒硬核 -100°C 启动！燃煤加速，务必早建热网与远端探索'
      : difficulty === 'endless'
        ? '🌌 无尽极寒启动！72h 后每 24h 将袭来更强极夜冰潮'
        : difficulty === 'daily' && dailySeed
          ? `📅 每日种子 ${dailySeed.code} · ${dailySeed.tagline}`
          : '暴雪降临！外出拾荒、分配分工、守住72小时';
  const startToastText =
    activeMutators.length > 0
      ? `${baseToastText} · 挑战 ×${mutatorScoreMult.toFixed(2)}`
      : baseToastText;

  return {
    mode: autoStart ? 'playing' : 'title',
    difficulty,
    mutators: [...activeMutators],
    mutatorScoreMult,
    dailySeed,
    endless,
    radarStation: createInitialRadarStation(),
    defeatReason: null,
    elapsedRealSec: 0,
    rescueTimer: 0,
    forceIndoorView: false,
    cutawayTarget: 0,
    weather: {
      day: 1,
      hours: 0,
      hourOfDay: 0,
      outsideTempC: startTemp,
      insideTempC: 18.5,
      stormIntensity: difficulty === 'extreme' ? 0.34 : 0.28,
      windX: 0.72,
      windZ: 0.28,
      surgeActive: false,
    },
    furnace: {
      fuel: 68,
      heatOutput: 0.76,
      stokeFlare: 0,
      meltRadius: 10.6,
    },
    stockpile: createInitialStockpile(hasDrought),
    facilities: {
      furnace: 1,
      walls: 1,
      beds: 1,
      radioTower: false,
      sled: false,
    },
    sled: {
      built: false,
      x: 1.45,
      z: 4.55,
      facing: 0.25,
      speed: 0,
      cargoLoad: 0,
      carvingTracks: false,
    },
    flare: {
      unlocked: false,
      launched: false,
      elapsedSec: 0,
      altitude: 0,
      x: FLARE_SPEC.launchX,
      y: FLARE_SPEC.launchY,
      z: FLARE_SPEC.launchZ,
      glowIntensity: 0,
    },
    boarding: {
      padX: RESCUE_LANDING.padX,
      padZ: RESCUE_LANDING.padZ,
      heliLanded: 0,
      playerBoarded: false,
      survivorsBoarded: 0,
      survivorsTotal: SURVIVOR_BLUEPRINTS.length,
    },
    braziers: createInitialBraziers(),
    distress: createInitialDistress(),
    wolves: createInitialWolves(),
    icequake: {
      active: false,
      warningSec: null,
      intensity: 0,
      remainingSec: 0,
      cracks: createInitialCracks(),
    },
    radioChoice: null,
    randomEvent: null,
    sledDogAdopted: false,
    sledDog: createInitialSledDog(),
    buriedCaches: createInitialBuriedCaches(),
    onboarding: createInitialOnboarding(),
    paused: false,
    survivalLog: [],
    banters: [],
    radioIntel: {
      nextColdFrontSec: Math.ceil(firstIcequakeHour * WORLD_CONFIG.secondsPerGameHour),
      nextAirdropSec: Math.ceil(firstAirdropHour * WORLD_CONFIG.secondsPerGameHour),
      nextSurgeSec: Math.ceil(BASE_SURGE_WINDOWS[0][0] * WORLD_CONFIG.secondsPerGameHour),
      activeDistressCount: 0,
      activeWolvesCount: 0,
    },
    player: {
      x: 0,
      z: startZ,
      vx: 0,
      vz: 0,
      facing: 0.25,
      speed: 5.8,
      insideBunker: false,
      inBrazierWarmth: false,
      inMetroShelter: false,
      bodyWarmth: 96,
      bodyTempC: 36.6,
      backpack: emptyBag(),
      backpackCount: 0,
      backpackCapacity: SLED_SPEC.baseCapacity,
      walkPhase: 0,
      harvestingNodeId: null,
      actionTimer: 0,
      animState: 'idle',
      moveTarget: null,
    },
    windows: createInitialWindows(),
    survivors: createInitialSurvivors(),
    nodes: createInitialNodes(difficulty, dailySeed),
    metrics: {
      hoursSurvived: 0,
      dayReached: 1,
      coalBurned: 0,
      resourcesGathered: 0,
      windowsRepaired: 0,
      upgradesBuilt: 0,
      braziersBuilt: 0,
      survivorsRescued: 0,
      wolvesRepelled: 0,
      survivorsAlive: 2,
      lowestOutsideTempC: startTemp,
      sledBuilt: false,
      flareLaunched: false,
      radarCalibrated: false,
      difficulty: profile.id,
      dailySeedDate: dailySeed?.dateStr ?? null,
      dailySeedCode: dailySeed?.code ?? null,
      endlessWaveReached: 0,
      stokedCount: 0,
      icequakesSurvived: 0,
      hadSurvivorInjury: false,
      sledDogAdopted: false,
      cachesDug: 0,
      dogPets: 0,
      mutators: [...activeMutators],
      mutatorScoreMult,
      score: 0,
    },
    activeToast: autoStart
      ? {
          text: startToastText,
          tone: difficulty === 'extreme' ? 'ice' : 'warm',
          ttl: 4.2,
        }
      : null,
  };
}

function segmentIntersectsRect(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number
): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-6) {
      return q >= 0;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  return (
    clip(-dx, ax - minX) &&
    clip(dx, maxX - ax) &&
    clip(-dz, az - minZ) &&
    clip(dz, maxZ - az)
  );
}

function distToCrackSegment(px: number, pz: number, crack: IceCrackState): number {
  const half = crack.length * 0.5;
  const cosA = Math.cos(crack.angle);
  const sinA = Math.sin(crack.angle);
  const dx = px - crack.x;
  const dz = pz - crack.z;
  const along = clamp(dx * cosA + dz * sinA, -half, half);
  const cx = crack.x + cosA * along;
  const cz = crack.z + sinA * along;
  return Math.hypot(px - cx, pz - cz);
}

function smoothAngle(cur: number, target: number, alpha: number): number {
  let delta = target - cur;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return cur + delta * clamp(alpha, 0, 1);
}

export class FrostfallSimulation {
  public state: GameStateSnapshot;
  private prng: StatefulPrng = createStatefulMulberry32(0x5f3759df);
  private rng = (): number => this.prng.next();
  private selectedDifficulty: DifficultyMode = 'normal';
  private selectedMutators: MutatorId[] = [];
  private runSeed = 0x5f3759df;
  private events: GameEvent[] = [];
  private waypoints: Vec2[] = [];
  private pendingAction: PlayerActionRequest | null = null;
  private footstepTimer = 0;
  private chopSoundTimer = 0;
  private actionLockTimer = 0;
  private breachCooldown = 25;
  private shelterFreezeTimer = 0;
  private airdropDay2Triggered = false;
  private airdropDay3Triggered = false;
  private airdropDay2Hour = 24;
  private airdropDay3Hour = 48;
  private icequakeSchedule: number[] = [...BASE_ICEQUAKE_HOURS];
  private surgeSchedule: Array<[number, number]> = BASE_SURGE_WINDOWS.map(([s, e]) => [s, e]);
  private iceTideRemainingSec = 0;
  private prevSurgeActive = false;
  private gatherSwingCount = 0;
  private wolvesDay2Triggered = false;
  private wolvesDay3Triggered = false;
  private wolfBiteCooldown = 0;
  private icequakeTriggered = new Set<number>();
  private radioPulseTimer = 10;
  private patrolLootParity = 0;
  private flareUnlockToasted = false;
  private boardingFirstCheered = false;
  private boardingAllCheered = false;
  private randomEventSchedule: Array<{ id: RandomEventId; hour: number }> = [];
  private randomEventsTriggered = new Set<RandomEventId>();
  private randomEventScoreBonus = 0;
  private thunderTimer = 14;
  private nextLogId = 1;
  private lastDogWolfLogHour = -99;
  private lastDogPetLogHour = -99;
  private onboardingCompletedTimer = 0;
  private dogNapEmitted = false;
  private dogVictoryBarked = false;
  private lastAutoSaveBucket = 0;
  private autoSaveDue = false;
  private nextBanterId = 1;
  private banterGlobalCooldown = 0;
  private banterSurvivorCooldowns = new Map<string, number>();
  private banterAmbientTimer: number = SURVIVOR_BANTER_SPEC.ambientIntervalSec;
  private banterCursor = 0;

  constructor() {
    this.state = createFreshState(false, 'normal', null, []);
    this.configureSchedulesAndSeed('normal', null, undefined, []);
  }

  private configureSchedulesAndSeed(
    difficulty: DifficultyMode,
    dailySeed: DailySeedInfo | null,
    customSeed?: number,
    mutators: readonly MutatorId[] = this.selectedMutators
  ): void {
    const seed =
      typeof customSeed === 'number' && Number.isFinite(customSeed)
        ? customSeed >>> 0
        : difficulty === 'daily' && dailySeed
          ? dailySeed.seedNumber
          : ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1337;
    this.runSeed = seed;
    this.prng = createStatefulMulberry32(seed);

    const iqOffset = dailySeed?.icequakeOffsetHours ?? 0;
    const baseIq = difficulty === 'extreme' ? [22, 42, 56, 67] : [...BASE_ICEQUAKE_HOURS];
    this.icequakeSchedule = baseIq.map((h) => clamp(h + iqOffset, 15, 70));

    const dropShift = dailySeed?.airdropHourShift ?? 0;
    this.airdropDay2Hour = clamp(24 + dropShift, 18, 30);
    this.airdropDay3Hour = clamp(48 + dropShift, 42, 54);

    // Deterministic slight surge timing variation from this.rng()
    // When 'whiteout_marathon' is OFF, this consumes the exact same RNG sequence and produces identical windows as v9.0.
    const whiteoutMarathon = mutators.includes('whiteout_marathon');
    this.surgeSchedule = BASE_SURGE_WINDOWS.map(([s, e]) => {
      const jitter = (this.rng() - 0.5) * 1.4;
      const startH = Math.max(6, Math.round((s + jitter) * 10) / 10);
      const dur = whiteoutMarathon ? (e - s) * 1.35 : e - s;
      return [startH, Math.min(71.2, Math.round((startH + dur) * 10) / 10)];
    });
    if (whiteoutMarathon) {
      this.surgeSchedule.push([20.0, 24.0]);
      this.surgeSchedule.sort((a, b) => a[0] - b[0]);
    }

    // Deterministic Day 1-3 random crisis event schedule (~15h, ~33h, ~50h)
    const eventPool: RandomEventId[] = ['frozen_tanker', 'arcing_lamp', 'stray_sled_dog'];
    for (let i = eventPool.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      const tmp = eventPool[i];
      eventPool[i] = eventPool[j];
      eventPool[j] = tmp;
    }
    this.randomEventSchedule = eventPool.map((id, idx) => {
      const baseH = RANDOM_EVENT_BASE_HOURS[idx] ?? 50;
      const jitter = (this.rng() - 0.5) * 2.8;
      return {
        id,
        hour: Math.round(clamp(baseH + jitter, 12, 58) * 10) / 10,
      };
    });
  }

  public getState(): GameStateSnapshot {
    return this.state;
  }

  public getSnapshot(): GameStateSnapshot {
    return this.state;
  }

  public setPaused(p: boolean): void {
    if (this.state.mode !== 'playing') {
      this.state.paused = false;
      return;
    }
    this.state.paused = Boolean(p);
  }

  public togglePause(force?: boolean): boolean {
    if (this.state.mode !== 'playing') {
      this.state.paused = false;
      return false;
    }
    this.state.paused = typeof force === 'boolean' ? force : !this.state.paused;
    return this.state.paused;
  }

  public dismissOnboarding(): void {
    this.state.onboarding.dismissed = true;
  }

  public getRunSeed(): number {
    return this.runSeed;
  }

  public setDifficulty(mode: DifficultyMode): void {
    this.selectedDifficulty = mode;
    const dailySeed = mode === 'daily' ? computeDailySeedInfo(getTodayDateString()) : null;
    if (this.state.mode === 'title') {
      this.reset(false, mode);
    } else {
      this.state.difficulty = mode;
      this.state.dailySeed = dailySeed;
      this.state.metrics.difficulty = mode;
      this.state.metrics.dailySeedDate = dailySeed?.dateStr ?? null;
      this.state.metrics.dailySeedCode = dailySeed?.code ?? null;
    }
  }

  public getSelectedMutators(): MutatorId[] {
    return [...this.selectedMutators];
  }

  public setSelectedMutators(ids: MutatorId[]): MutatorId[] {
    const sanitized = sanitizeMutators(ids);
    this.selectedMutators = sanitized;
    if (this.state.mode === 'title') {
      const mult = computeMutatorScoreMult(sanitized);
      const hasWhiteout = sanitized.includes('whiteout_marathon');
      const hasDrought = sanitized.includes('resource_drought');
      this.state.mutators = [...sanitized];
      this.state.mutatorScoreMult = mult;
      this.state.metrics.mutators = [...sanitized];
      this.state.metrics.mutatorScoreMult = mult;
      const startTemp = computeOutsideTempC(
        0,
        false,
        false,
        this.state.difficulty,
        0,
        (this.state.dailySeed?.tempOffsetC ?? 0) + (hasWhiteout ? -6.0 : 0),
        false
      );
      this.state.weather.outsideTempC = startTemp;
      this.state.metrics.lowestOutsideTempC = startTemp;
      this.state.stockpile = createInitialStockpile(hasDrought);
    }
    return [...this.selectedMutators];
  }

  public toggleMutator(id: MutatorId): MutatorId[] {
    const exists = this.selectedMutators.includes(id);
    const next = exists
      ? this.selectedMutators.filter((m) => m !== id)
      : [...this.selectedMutators, id];
    return this.setSelectedMutators(next);
  }

  public hasMutator(id: MutatorId): boolean {
    return this.state.mutators.includes(id);
  }

  private getWolfFleeMult(): number {
    return this.hasMutator('wolfpack_frenzy') ? 0.65 : 1.0;
  }

  public start(mode?: DifficultyMode, mutators?: MutatorId[]): void {
    this.reset(true, mode ?? this.selectedDifficulty, undefined, mutators);
  }

  public startGame(difficulty?: DifficultyMode, mutators?: MutatorId[]): void {
    this.reset(true, difficulty ?? this.selectedDifficulty, undefined, mutators);
  }

  public startNewRun(mode?: DifficultyMode, mutators?: MutatorId[]): void {
    this.reset(true, mode ?? this.selectedDifficulty, undefined, mutators);
  }

  public restart(mode?: DifficultyMode): void {
    this.reset(true, mode ?? this.selectedDifficulty);
  }

  public reset(
    autoStart = false,
    mode?: DifficultyMode,
    customSeed?: number,
    mutators?: MutatorId[]
  ): void {
    const resolvedMode: DifficultyMode = mode ?? this.selectedDifficulty ?? 'normal';
    this.selectedDifficulty = resolvedMode;
    if (mutators !== undefined) {
      this.selectedMutators = sanitizeMutators(mutators);
    }
    const activeMutators = [...this.selectedMutators];
    const dailySeed =
      resolvedMode === 'daily' ? computeDailySeedInfo(getTodayDateString()) : null;
    this.configureSchedulesAndSeed(resolvedMode, dailySeed, customSeed, activeMutators);
    this.state = createFreshState(autoStart, resolvedMode, dailySeed, activeMutators);
    this.events = [];
    this.waypoints = [];
    this.pendingAction = null;
    this.footstepTimer = 0;
    this.chopSoundTimer = 0;
    this.actionLockTimer = 0;
    this.breachCooldown = 25 / DIFFICULTY_PROFILES[resolvedMode].hazardRateMult;
    this.shelterFreezeTimer = 0;
    this.airdropDay2Triggered = false;
    this.airdropDay3Triggered = false;
    this.iceTideRemainingSec = 0;
    this.prevSurgeActive = false;
    this.gatherSwingCount = 0;
    this.wolvesDay2Triggered = false;
    this.wolvesDay3Triggered = false;
    this.wolfBiteCooldown = 0;
    this.icequakeTriggered.clear();
    this.radioPulseTimer = 10;
    this.patrolLootParity = 0;
    this.flareUnlockToasted = false;
    this.boardingFirstCheered = false;
    this.boardingAllCheered = false;
    this.randomEventsTriggered.clear();
    this.randomEventScoreBonus = 0;
    this.thunderTimer = 14;
    this.nextLogId = 1;
    this.lastDogWolfLogHour = -99;
    this.lastDogPetLogHour = -99;
    this.onboardingCompletedTimer = 0;
    this.dogNapEmitted = false;
    this.dogVictoryBarked = false;
    this.lastAutoSaveBucket = 0;
    this.autoSaveDue = false;
    this.nextBanterId = 1;
    this.banterGlobalCooldown = 0;
    this.banterSurvivorCooldowns.clear();
    this.banterAmbientTimer = SURVIVOR_BANTER_SPEC.ambientIntervalSec;
    this.banterCursor = 0;
    if (autoStart) {
      const modeDetail =
        resolvedMode === 'daily' && dailySeed
          ? `${DIFFICULTY_PROFILES[resolvedMode].label} · ${dailySeed.code}`
          : DIFFICULTY_PROFILES[resolvedMode].label;
      if (activeMutators.length > 0) {
        const mutNames = activeMutators.map((id) => MUTATOR_DEFS[id].shortLabel).join(' + ');
        const mult = computeMutatorScoreMult(activeMutators);
        this.addLog(
          '❄️',
          '极寒 72 小时守望开启',
          `${modeDetail} · 挑战词条：${mutNames} (×${mult.toFixed(2)})`,
          'epic'
        );
      } else {
        this.addLog('❄️', '极寒 72 小时守望开启', modeDetail, 'ice');
      }
    }
    this.updateRadioIntel();
  }

  public consumeAutoSaveDue(): boolean {
    if (!this.autoSaveDue) return false;
    this.autoSaveDue = false;
    return true;
  }

  public serializeCheckpoint(): FrostfallCheckpointV1 | null {
    if (this.state.mode !== 'playing') {
      return null;
    }

    const savedAt = new Date().toISOString();
    const clonedState = JSON.parse(
      JSON.stringify(this.state, (_key, value) =>
        typeof value === 'number' && !Number.isFinite(value) ? 0 : value
      )
    ) as GameStateSnapshot;

    const safeMutators = sanitizeMutators(this.state.mutators);
    const safeMutatorMult = computeMutatorScoreMult(safeMutators);
    clonedState.mutators = [...safeMutators];
    clonedState.mutatorScoreMult = safeMutatorMult;
    if (clonedState.metrics) {
      clonedState.metrics.mutators = [...safeMutators];
      clonedState.metrics.mutatorScoreMult = safeMutatorMult;
    }

    const hours = Number(Math.max(0, this.state.weather.hours).toFixed(2));
    const hourOfDay = Number.isFinite(this.state.weather.hourOfDay)
      ? ((this.state.weather.hourOfDay % 24) + 24) % 24
      : ((hours % 24) + 24) % 24;
    const totalDayMinutes = Math.floor(hourOfDay * 60 + 1e-4);
    const hh = Math.floor(totalDayMinutes / 60) % 24;
    const mm = totalDayMinutes % 60;
    const timeLabel = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    const survivorsAlive = this.state.survivors.filter((s) => s.alive).length;

    const meta: CheckpointMeta = {
      version: CHECKPOINT_SPEC.version,
      savedAt,
      difficulty: this.state.difficulty,
      day: this.state.weather.day,
      hours,
      timeLabel,
      outsideTempC: this.state.weather.outsideTempC,
      survivorsAlive,
      furnaceLevel: this.state.facilities.furnace,
      dailySeedCode: this.state.dailySeed?.code ?? null,
      mutators: [...safeMutators],
      mutatorScoreMult: safeMutatorMult,
    };

    return {
      version: 1,
      savedAt,
      meta,
      runSeed: this.runSeed,
      prngState: this.prng.getState(),
      state: clonedState,
      internals: {
        footstepTimer: this.footstepTimer,
        chopSoundTimer: this.chopSoundTimer,
        actionLockTimer: this.actionLockTimer,
        breachCooldown: this.breachCooldown,
        shelterFreezeTimer: this.shelterFreezeTimer,
        airdropDay2Triggered: this.airdropDay2Triggered,
        airdropDay3Triggered: this.airdropDay3Triggered,
        airdropDay2Hour: this.airdropDay2Hour,
        airdropDay3Hour: this.airdropDay3Hour,
        icequakeSchedule: [...this.icequakeSchedule],
        surgeSchedule: this.surgeSchedule.map(([s, e]) => [s, e] as [number, number]),
        iceTideRemainingSec: this.iceTideRemainingSec,
        prevSurgeActive: this.prevSurgeActive,
        gatherSwingCount: this.gatherSwingCount,
        wolvesDay2Triggered: this.wolvesDay2Triggered,
        wolvesDay3Triggered: this.wolvesDay3Triggered,
        wolfBiteCooldown: this.wolfBiteCooldown,
        icequakeTriggered: Array.from(this.icequakeTriggered),
        radioPulseTimer: this.radioPulseTimer,
        patrolLootParity: this.patrolLootParity,
        flareUnlockToasted: this.flareUnlockToasted,
        boardingFirstCheered: this.boardingFirstCheered,
        boardingAllCheered: this.boardingAllCheered,
        randomEventSchedule: this.randomEventSchedule.map((item) => ({
          id: item.id,
          hour: item.hour,
        })),
        randomEventsTriggered: Array.from(this.randomEventsTriggered),
        randomEventScoreBonus: this.randomEventScoreBonus,
        thunderTimer: this.thunderTimer,
        nextLogId: this.nextLogId,
        lastDogWolfLogHour: this.lastDogWolfLogHour,
        lastDogPetLogHour: this.lastDogPetLogHour,
        onboardingCompletedTimer: this.onboardingCompletedTimer,
        dogNapEmitted: this.dogNapEmitted,
        dogVictoryBarked: this.dogVictoryBarked,
        lastAutoSaveBucket: this.lastAutoSaveBucket,
      },
    };
  }

  public restoreCheckpoint(cp: FrostfallCheckpointV1): boolean {
    if (
      !cp ||
      cp.version !== 1 ||
      !cp.state ||
      cp.state.mode !== 'playing' ||
      !cp.internals
    ) {
      return false;
    }

    let clonedState: GameStateSnapshot;
    try {
      clonedState = JSON.parse(JSON.stringify(cp.state)) as GameStateSnapshot;
    } catch {
      return false;
    }

    if (!clonedState || !clonedState.player || !clonedState.weather || !clonedState.furnace) {
      return false;
    }

    clonedState.paused = false;
    clonedState.player.moveTarget = null;
    clonedState.banters = Array.isArray(cp.state.banters)
      ? cp.state.banters.map((b) => ({ ...b }))
      : [];
    clonedState.activeToast = null;

    const restoredMutators = sanitizeMutators(clonedState.mutators ?? cp.meta?.mutators ?? []);
    const restoredMutatorScoreMult = computeMutatorScoreMult(restoredMutators);
    clonedState.mutators = [...restoredMutators];
    clonedState.mutatorScoreMult = restoredMutatorScoreMult;
    if (clonedState.metrics) {
      clonedState.metrics.mutators = [...restoredMutators];
      clonedState.metrics.mutatorScoreMult = restoredMutatorScoreMult;
    }

    this.state = clonedState;
    this.selectedDifficulty = clonedState.difficulty;
    this.selectedMutators = [...restoredMutators];

    const safeSeed = (Number.isFinite(cp.runSeed) ? cp.runSeed : 0x5f3759df) >>> 0;
    this.runSeed = safeSeed;
    this.prng = createStatefulMulberry32(safeSeed);
    this.prng.setState(cp.prngState);

    const intr = cp.internals;
    this.footstepTimer = Number.isFinite(intr.footstepTimer) ? intr.footstepTimer : 0;
    this.chopSoundTimer = Number.isFinite(intr.chopSoundTimer) ? intr.chopSoundTimer : 0;
    this.actionLockTimer = Number.isFinite(intr.actionLockTimer) ? intr.actionLockTimer : 0;
    this.breachCooldown = Number.isFinite(intr.breachCooldown) ? intr.breachCooldown : 25;
    this.shelterFreezeTimer = Number.isFinite(intr.shelterFreezeTimer) ? intr.shelterFreezeTimer : 0;
    this.airdropDay2Triggered = Boolean(intr.airdropDay2Triggered);
    this.airdropDay3Triggered = Boolean(intr.airdropDay3Triggered);
    this.airdropDay2Hour = Number.isFinite(intr.airdropDay2Hour) ? intr.airdropDay2Hour : 24;
    this.airdropDay3Hour = Number.isFinite(intr.airdropDay3Hour) ? intr.airdropDay3Hour : 48;
    this.icequakeSchedule = Array.isArray(intr.icequakeSchedule)
      ? intr.icequakeSchedule.filter((h) => Number.isFinite(h))
      : [...BASE_ICEQUAKE_HOURS];
    this.surgeSchedule = Array.isArray(intr.surgeSchedule)
      ? intr.surgeSchedule.map(([s, e]) => [s, e] as [number, number])
      : BASE_SURGE_WINDOWS.map(([s, e]) => [s, e]);
    this.iceTideRemainingSec = Number.isFinite(intr.iceTideRemainingSec)
      ? intr.iceTideRemainingSec
      : 0;
    this.prevSurgeActive = Boolean(intr.prevSurgeActive);
    this.gatherSwingCount = Number.isFinite(intr.gatherSwingCount) ? intr.gatherSwingCount : 0;
    this.wolvesDay2Triggered = Boolean(intr.wolvesDay2Triggered);
    this.wolvesDay3Triggered = Boolean(intr.wolvesDay3Triggered);
    this.wolfBiteCooldown = Number.isFinite(intr.wolfBiteCooldown) ? intr.wolfBiteCooldown : 0;
    this.icequakeTriggered = new Set<number>(
      Array.isArray(intr.icequakeTriggered) ? intr.icequakeTriggered : []
    );
    this.radioPulseTimer = Number.isFinite(intr.radioPulseTimer) ? intr.radioPulseTimer : 10;
    this.patrolLootParity = Number.isFinite(intr.patrolLootParity) ? intr.patrolLootParity : 0;
    this.flareUnlockToasted = Boolean(intr.flareUnlockToasted);
    this.boardingFirstCheered = Boolean(intr.boardingFirstCheered);
    this.boardingAllCheered = Boolean(intr.boardingAllCheered);
    this.randomEventSchedule = Array.isArray(intr.randomEventSchedule)
      ? intr.randomEventSchedule.map((item) => ({ id: item.id, hour: item.hour }))
      : [];
    this.randomEventsTriggered = new Set<RandomEventId>(
      Array.isArray(intr.randomEventsTriggered) ? intr.randomEventsTriggered : []
    );
    this.randomEventScoreBonus = Number.isFinite(intr.randomEventScoreBonus)
      ? intr.randomEventScoreBonus
      : 0;
    this.thunderTimer = Number.isFinite(intr.thunderTimer) ? intr.thunderTimer : 14;
    this.nextLogId = Number.isFinite(intr.nextLogId) ? intr.nextLogId : 1;
    this.lastDogWolfLogHour = Number.isFinite(intr.lastDogWolfLogHour)
      ? intr.lastDogWolfLogHour
      : -99;
    this.lastDogPetLogHour = Number.isFinite(intr.lastDogPetLogHour) ? intr.lastDogPetLogHour : -99;
    this.onboardingCompletedTimer = Number.isFinite(intr.onboardingCompletedTimer)
      ? intr.onboardingCompletedTimer
      : 0;
    this.dogNapEmitted = Boolean(intr.dogNapEmitted);
    this.dogVictoryBarked = Boolean(intr.dogVictoryBarked);
    this.lastAutoSaveBucket = Number.isFinite(intr.lastAutoSaveBucket)
      ? intr.lastAutoSaveBucket
      : Math.floor(clonedState.weather.hours / CHECKPOINT_SPEC.autoSaveIntervalHours);

    this.waypoints = [];
    this.pendingAction = null;
    this.events = [];
    this.autoSaveDue = false;

    const maxRestoredBanterId = clonedState.banters.reduce(
      (maxId, item) => (Number.isFinite(item.id) ? Math.max(maxId, item.id) : maxId),
      0
    );
    this.nextBanterId = Math.max(1, maxRestoredBanterId + 1);
    this.banterGlobalCooldown = 0;
    this.banterSurvivorCooldowns.clear();
    this.banterAmbientTimer = SURVIVOR_BANTER_SPEC.ambientIntervalSec;
    this.banterCursor = 0;

    this.syncFurnaceOutputs();
    return true;
  }

  public continueEndless(): GameStateSnapshot {
    const st = this.state;
    if (st.mode !== 'victory' && !st.endless.active) {
      if (st.mode === 'title') {
        this.reset(true, 'endless');
        return this.state;
      }
    }

    st.mode = 'playing';
    st.paused = false;
    st.defeatReason = null;
    st.rescueTimer = 0;
    st.endless.active = true;
    st.endless.continuedFromVictory = true;
    st.endless.wave = 0;
    st.endless.nextWaveHour = Math.max(ENDLESS_WAVE_SPEC.startHour, Math.floor(st.weather.hours));
    st.endless.iceTideActive = false;

    // Restore hero cleanly outside the bunker doorway with safe warmth
    st.player.x = 0;
    st.player.z = BUNKER_BOUNDS.doorZ + 1.25;
    st.player.vx = 0;
    st.player.vz = 0;
    st.player.facing = 0.25;
    st.player.insideBunker = false;
    st.player.inMetroShelter = false;
    st.player.bodyWarmth = Math.max(st.player.bodyWarmth, 85);
    st.player.bodyTempC = Number((28.0 + (st.player.bodyWarmth / 100) * 9.0).toFixed(1));
    st.player.moveTarget = null;
    st.player.animState = 'idle';
    this.waypoints = [];
    this.pendingAction = null;

    // Reset boarding state & restore living survivors inside bunker to resume indoor AI jobs
    st.boarding.heliLanded = 0;
    st.boarding.playerBoarded = false;
    st.boarding.survivorsBoarded = 0;
    for (const s of st.survivors) {
      s.boarded = false;
      if (s.alive) {
        s.x = s.homeX;
        s.z = s.homeZ;
        s.targetX = s.homeX;
        s.targetZ = s.homeZ;
        s.isMoving = false;
        s.workActive = false;
        s.workCooldown = 1.5;
        s.mood = 'warming';
      }
    }
    st.cutawayTarget = st.forceIndoorView ? 1 : 0;
    if (st.sledDog.adopted) {
      st.sledDog.behavior = 'follow';
      st.sledDog.insideBunker = false;
      st.sledDog.x = st.player.x + 1.2;
      st.sledDog.z = st.player.z + 0.85;
      st.sledDog.facing = st.player.facing;
      st.sledDog.barkPulse = 0;
      st.sledDog.targetWolfId = null;
      st.sledDog.targetCacheId = null;
      st.sledDog.petJoyTimer = 0;
      this.dogNapEmitted = false;
      this.dogVictoryBarked = false;
    }

    // Ensure wave 1 launches immediately with nextWaveHour = 96, airdrop & far landmark replenishment
    st.weather.hours = Math.max(st.weather.hours, ENDLESS_WAVE_SPEC.startHour);
    st.weather.day = Math.floor(st.weather.hours / 24) + 1;
    st.weather.hourOfDay = st.weather.hours % 24;
    this.triggerEndlessWave();
    this.updateRadioIntel();
    this.updateMetrics();
    return this.state;
  }

  public calibrateRadarStation(): GameStateSnapshot {
    this.actionCalibrateRadar();
    return this.state;
  }

  public focusLandmark(id: string): GameStateSnapshot {
    const st = this.state;
    if (st.mode !== 'playing') {
      this.start();
    }
    let tx = 0;
    let tz = 6.0;
    let lookX = 0;
    let lookZ = 0;

    if (id === OVERPASS_SPEC.id || id === 'overpass') {
      tx = -18.5;
      tz = -15.5;
      lookX = OVERPASS_SPEC.x;
      lookZ = OVERPASS_SPEC.z;
    } else if (id === METRO_SHELTER_SPEC.id || id === 'metro') {
      tx = 18.0;
      tz = 16.5;
      lookX = METRO_SHELTER_SPEC.x;
      lookZ = METRO_SHELTER_SPEC.z;
    } else if (id === RADAR_STATION_SPEC.id || id === 'radar_station') {
      tx = 0;
      tz = -22.6;
      lookX = RADAR_STATION_SPEC.x;
      lookZ = RADAR_STATION_SPEC.z;
    } else {
      const node = st.nodes.find((n) => n.id === id || n.kind === id);
      if (node) {
        tx = node.x * 0.88;
        tz = node.z * 0.88;
        lookX = node.x;
        lookZ = node.z;
      }
    }

    this.setPlayerPos(tx, tz);
    st.player.facing = Math.atan2(lookX - st.player.x, lookZ - st.player.z);
    return this.state;
  }

  public handleInteractable(target: InteractableHit): void {
    this.handlePick(target);
  }

  public drainEvents(): GameEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  private emit(ev: GameEvent): void {
    this.events.push(ev);
  }

  private showToast(text: string, tone: 'warm' | 'ice' | 'warn' | 'good', ttl = 3.2): void {
    this.state.activeToast = { text, tone, ttl };
  }

  private addLog(
    icon: string,
    title: string,
    detail?: string,
    tone: SurvivalLogTone = 'ice'
  ): void {
    const hours = Number(Math.max(0, this.state.weather.hours).toFixed(2));
    const log = this.state.survivalLog;
    for (let i = log.length - 1; i >= 0; i--) {
      const entry = log[i];
      if (hours - entry.hours > 0.15) break;
      if (entry.title === title && entry.icon === icon) {
        return;
      }
    }
    log.push({
      id: this.nextLogId++,
      hours,
      timeLabel: formatGameHourClock(hours),
      icon,
      title,
      detail,
      tone,
    });
    if (log.length > SURVIVAL_LOG_MAX_ENTRIES) {
      log.splice(0, log.length - SURVIVAL_LOG_MAX_ENTRIES);
    }
  }

  public getSurvivalLog(): SurvivalLogEntry[] {
    return this.state.survivalLog.map((entry) => ({ ...entry }));
  }

  public recordAchievementLog(title: string, icon = '🏆'): void {
    this.addLog(icon, `解锁成就：${title}`, '极寒勋章已铭刻', 'epic');
  }

  public adoptSledDog(): boolean {
    const st = this.state;
    if (st.sledDog.adopted) {
      return false;
    }
    const p = st.player;
    st.sledDogAdopted = true;
    st.metrics.sledDogAdopted = true;

    const dog = st.sledDog;
    dog.adopted = true;
    const rawX = p.x + 1.2;
    const rawZ = p.z + 0.9;
    if (p.insideBunker) {
      dog.x = clamp(rawX, BUNKER_BOUNDS.minX + 0.7, BUNKER_BOUNDS.maxX - 0.7);
      dog.z = clamp(rawZ, BUNKER_BOUNDS.minZ + 0.7, BUNKER_BOUNDS.maxZ - 0.7);
      dog.insideBunker = true;
      dog.behavior = 'hearth_nap';
    } else {
      const clamped = this.clampToPlayRadius(rawX, rawZ);
      dog.x = clamped.x;
      dog.z = clamped.z;
      if (isInsideBunker(dog.x, dog.z)) {
        dog.z = BUNKER_BOUNDS.doorZ + 0.9;
      }
      dog.insideBunker = false;
      dog.behavior = 'follow';
    }
    dog.facing = p.facing;
    dog.barkPulse = 0.9;
    dog.barkCooldown = 0;
    dog.targetWolfId = null;
    dog.petJoyTimer = 0;
    dog.petCooldown = 0;
    dog.targetCacheId = null;
    this.dogNapEmitted = false;
    this.dogVictoryBarked = false;

    this.emit({
      type: 'sled_dog',
      x: dog.x,
      z: dog.z,
      label: `🐕 极地雪橇犬「${SLED_DOG_SPEC.name}」加入营地`,
    });
    this.emit({
      type: 'dog_bark',
      x: dog.x,
      z: dog.z,
      label: `🐾 ${SLED_DOG_SPEC.name}入队欢呼`,
    });
    this.addLog(
      '🐾',
      `收留极地雪橇犬「${SLED_DOG_SPEC.name}」`,
      '室外护卫驱狼 · 室内烤火陪伴',
      'good'
    );
    this.showToast(
      `🐾 极地雪橇犬「${SLED_DOG_SPEC.name}」已入队！随行驱狼与炉旁守望`,
      'good',
      4.2
    );
    return true;
  }

  public toggleCutawayView(): void {
    this.state.forceIndoorView = !this.state.forceIndoorView;
    this.state.cutawayTarget =
      this.state.player.insideBunker || this.state.forceIndoorView ? 1 : 0;
  }

  public handlePick(target: InteractableHit): void {
    if (this.state.mode !== 'playing') return;
    const st = this.state;

    if (target.kind === 'furnace') {
      this.actionStokeFurnace();
      return;
    }
    if (target.kind === 'window') {
      const win = st.windows.find((w) => w.id === target.id);
      if (win?.broken) {
        this.actionRepairNearestWindow(win.id);
      } else {
        this.setRoute(target.x * 0.72, target.z * 0.72);
      }
      return;
    }
    if (target.kind === 'survivor') {
      const surv = st.survivors.find((s) => s.id === target.id);
      if (surv && surv.alive) {
        if (surv.sick && st.stockpile.meds >= ACTION_COSTS.healSurvivorMeds) {
          this.actionHealSurvivor(surv.id);
          return;
        }
        if (surv.hunger < 75 && st.stockpile.food >= ACTION_COSTS.feedSurvivorFood) {
          this.actionFeedSurvivor(surv.id);
          return;
        }
        this.actionCycleSurvivorJob(surv.id);
        return;
      }
      this.setRoute(target.x, target.z + 0.9);
      return;
    }
    if (target.kind === 'facility' && target.facility) {
      this.actionUpgradeFacility(target.facility);
      return;
    }
    if (target.kind === 'brazier') {
      const b = st.braziers.find((item) => item.id === target.id);
      if (b) {
        const dist = Math.hypot(st.player.x - b.x, st.player.z - b.z);
        if (!b.built) {
          if (dist <= 6.5) {
            this.actionBuildBrazier(b.id);
          } else {
            this.pendingAction = { type: 'build_brazier', targetId: b.id };
            this.setRoute(b.x, b.z + 1.1);
          }
        } else if (dist <= 5.5) {
          this.actionStokeBrazier(b.id);
        } else {
          this.pendingAction = { type: 'stoke_brazier', targetId: b.id };
          this.setRoute(b.x, b.z + 1.1);
        }
        return;
      }
    }
    if (target.kind === 'radio_tower') {
      if (!st.facilities.radioTower) {
        this.actionBuildRadioTower();
      } else {
        this.emit({ type: 'radio_pulse', x: 0, z: -1.8 });
        const cold = st.radioIntel.nextColdFrontSec;
        const drop = st.radioIntel.nextAirdropSec;
        this.showToast(
          `📡 雷达扫描：${cold !== null ? `冷锋 ${cold}s` : '极寒持续'}${drop !== null ? ` · 空投 ${drop}s` : ''}`,
          'ice',
          2.8
        );
      }
      return;
    }
    if (target.kind === 'flare_launcher') {
      this.actionLaunchFlare();
      return;
    }
    if (target.kind === 'radar_station') {
      const dist = Math.hypot(
        st.player.x - RADAR_STATION_SPEC.x,
        st.player.z - RADAR_STATION_SPEC.z
      );
      if (dist <= RADAR_STATION_SPEC.interactRadius + 1.5) {
        if (st.weather.hours >= st.radarStation.nextReadyHour) {
          this.actionCalibrateRadar();
        } else {
          this.emit({ type: 'radio_pulse', x: RADAR_STATION_SPEC.x, z: RADAR_STATION_SPEC.z });
          const surge = st.radarStation.forecastSurgeSec;
          const cold = st.radarStation.forecastIcequakeSec;
          this.showToast(
            `📡 极地雷达在线：${surge !== null ? `暴雪 ${surge}s` : '风雪稳定'}${cold !== null ? ` · 冰震 ${cold}s` : ''}`,
            'ice',
            2.8
          );
        }
      } else {
        if (st.weather.hours >= st.radarStation.nextReadyHour) {
          this.pendingAction = { type: 'calibrate_radar' };
        }
        this.setRoute(RADAR_STATION_SPEC.x, RADAR_STATION_SPEC.z + 2.8);
      }
      return;
    }
    if (target.kind === 'distress') {
      const d = st.distress.find((item) => item.id === target.id);
      if (d && (d.status === 'waiting' || d.status === 'following')) {
        this.setRoute(d.x, d.z);
        return;
      }
    }
    if (target.kind === 'wolf') {
      const w = st.wolves.find((item) => item.id === target.id);
      if (w && w.behavior !== 'inactive') {
        const dist = Math.hypot(st.player.x - w.x, st.player.z - w.z);
        if (dist <= 8.5) {
          this.actionRepelWolf();
        } else {
          this.pendingAction = { type: 'repel_wolf', targetId: w.id };
          this.setRoute(w.x, w.z);
        }
        return;
      }
    }
    if (target.kind === 'sled_dog') {
      const dog = st.sledDog;
      if (dog.adopted) {
        const dist = Math.hypot(st.player.x - dog.x, st.player.z - dog.z);
        if (dist <= SLED_DOG_SPEC.petRadius + 1.2) {
          this.petSledDog(false);
        } else {
          this.pendingAction = { type: 'pet_sled_dog' };
          this.setRoute(dog.x, dog.z);
        }
        return;
      }
    }
    if (target.kind === 'buried_cache') {
      const cache = st.buriedCaches.find((c) => c.id === target.id && c.active && !c.dug);
      if (cache) {
        const dist = Math.hypot(st.player.x - cache.x, st.player.z - cache.z);
        if (dist <= BURIED_CACHE_SPEC.digRadius + 0.6) {
          this.actionDigCache(cache.id, false);
        } else {
          this.pendingAction = { type: 'dig_cache', targetId: cache.id };
          this.setRoute(cache.x, cache.z);
        }
        return;
      }
    }
    if (target.kind === 'door') {
      if (st.player.insideBunker) {
        this.setRoute(0, 5.4);
      } else {
        this.setRoute(0, 1.5);
      }
      return;
    }
    this.setRoute(target.x, target.z);
  }

  public performAction(req: PlayerActionRequest): boolean {
    if (req.type === 'toggle_indoor_view') {
      this.toggleCutawayView();
      return true;
    }
    if (req.type === 'continue_endless') {
      if (this.state.mode === 'victory' || this.state.mode === 'title') {
        this.continueEndless();
        return true;
      }
      return false;
    }
    if (this.state.mode !== 'playing') return false;

    switch (req.type) {
      case 'add_coal':
        return this.actionStokeFurnace();
      case 'repair_window':
        return this.actionRepairNearestWindow(req.targetId);
      case 'feed_survivor':
        return this.actionFeedSurvivor(req.targetId);
      case 'heal_survivor':
        return this.actionHealSurvivor(req.targetId);
      case 'upgrade_furnace':
        return this.actionUpgradeFacility('furnace');
      case 'upgrade_walls':
        return this.actionUpgradeFacility('walls');
      case 'upgrade_beds':
        return this.actionUpgradeFacility('beds');
      case 'build_radio_tower':
        return this.actionBuildRadioTower();
      case 'build_sled':
        return this.actionBuildSled();
      case 'launch_flare':
        return this.actionLaunchFlare();
      case 'build_brazier':
        return this.actionBuildBrazier(req.targetId);
      case 'stoke_brazier':
        return this.actionStokeBrazier(req.targetId);
      case 'cycle_survivor_job':
        return this.actionCycleSurvivorJob(req.targetId);
      case 'repel_wolf':
        return this.actionRepelWolf();
      case 'resolve_radio_choice':
        return this.actionResolveRadioChoice(req.targetId);
      case 'resolve_random_event':
        return this.actionResolveRandomEvent(req.targetId);
      case 'calibrate_radar':
        return this.actionCalibrateRadar();
      case 'pet_sled_dog':
        return this.petSledDog(false);
      case 'dig_cache':
        return this.actionDigCache(req.targetId, false);
    }
  }

  public petSledDog(force = false): boolean {
    const st = this.state;
    if (force && st.mode !== 'playing') {
      this.start();
    }
    if (!force && st.mode !== 'playing') return false;
    if (force && !st.sledDog.adopted) {
      this.adoptSledDog();
    }
    const dog = st.sledDog;
    if (!dog.adopted) return false;

    const p = st.player;
    const dist = Math.hypot(p.x - dog.x, p.z - dog.z);
    if (!force && dist > SLED_DOG_SPEC.petRadius + 1.2) {
      return false;
    }

    if (force) {
      dog.petCooldown = 0;
    }

    dog.behavior = 'pet_joy';
    dog.petJoyTimer = SLED_DOG_SPEC.petJoyDurationSec;
    dog.targetCacheId = null;
    dog.petCount += 1;
    st.metrics.dogPets += 1;

    this.emit({
      type: 'dog_happy',
      x: dog.x,
      z: dog.z,
      label: `❤️ ${SLED_DOG_SPEC.name}开心转圈`,
    });

    if (dog.petCooldown <= 0) {
      p.bodyWarmth = Math.min(100, p.bodyWarmth + SLED_DOG_SPEC.petWarmthBonus);
      p.bodyTempC = Number((28.0 + (p.bodyWarmth / 100) * 9.0).toFixed(1));
      for (const s of st.survivors) {
        if (!s.alive) continue;
        s.warmth = Math.min(100, s.warmth + SLED_DOG_SPEC.petSurvivorWarmthBonus);
        s.happyTimer = Math.max(s.happyTimer, 2.4);
        s.mood = 'happy';
      }
      dog.petCooldown = SLED_DOG_SPEC.petCooldownSec;
      this.showToast('❤️ 风雪开心转圈！全员士气回暖', 'warm', 3.2);
      if (dog.petCount === 1 || st.weather.hours - this.lastDogPetLogHour >= 4.0) {
        this.lastDogPetLogHour = st.weather.hours;
        this.addLog(
          '❤️',
          `安抚雪橇犬「${SLED_DOG_SPEC.name}」`,
          `体温 +${SLED_DOG_SPEC.petWarmthBonus} · 全员回暖`,
          'warm'
        );
      }
    } else {
      this.showToast(`🐾 ${SLED_DOG_SPEC.name}摇着尾巴开心转圈！`, 'warm', 2.2);
    }

    this.maybeEmitBanter('pet_dog');
    return true;
  }

  public actionPetSledDog(force = false): boolean {
    return this.petSledDog(force);
  }

  public actionDigCache(cacheId?: string, force = false): boolean {
    const st = this.state;
    if (force && st.mode !== 'playing') {
      this.start();
    }
    if (st.mode !== 'playing') return false;

    const p = st.player;
    let target: BuriedCacheState | null = null;
    if (cacheId) {
      target = st.buriedCaches.find((c) => c.id === cacheId && c.active && !c.dug) ?? null;
    } else if (force) {
      target = this.findNearestDiggableCache(Infinity);
    } else {
      target = this.findNearestDiggableCache(BURIED_CACHE_SPEC.digRadius + 0.6);
    }

    if (!target) return false;

    const dist = Math.hypot(p.x - target.x, p.z - target.z);
    if (!force && (p.insideBunker || dist > BURIED_CACHE_SPEC.digRadius + 0.6)) {
      return false;
    }

    target.discovered = true;
    target.dug = true;
    target.active = false;
    if (st.sledDog.targetCacheId === target.id) {
      st.sledDog.targetCacheId = null;
    }
    st.metrics.cachesDug += 1;

    const rewards: Array<[ResourceType, number]> = [
      ['coal', target.coal],
      ['meds', target.meds],
      ['food', target.food],
      ['wood', target.wood],
    ];
    let totalLoot = 0;
    let overflowed = false;
    for (const [res, amt] of rewards) {
      if (amt <= 0) continue;
      totalLoot += amt;
      const free = Math.max(0, p.backpackCapacity - p.backpackCount);
      const toBag = Math.min(free, amt);
      const toStock = amt - toBag;
      if (toBag > 0) {
        p.backpack[res] += toBag;
        p.backpackCount += toBag;
      }
      if (toStock > 0) {
        st.stockpile[res] += toStock;
        overflowed = true;
      }
    }
    st.metrics.resourcesGathered += totalLoot;

    if (!p.insideBunker) {
      p.facing = Math.atan2(target.x - p.x, target.z - p.z);
      p.animState = 'chop';
      p.actionTimer = 0;
      this.actionLockTimer = 0.5;
    }

    this.updateMetrics();

    this.emit({
      type: 'snow_dig',
      x: target.x,
      z: target.z,
      targetId: target.id,
      label: target.label,
    });

    const detailText = `+${target.coal}煤 +${target.meds}药 +${target.food}粮${target.wood > 0 ? ` +${target.wood}木` : ''}`;
    this.addLog('⛏️', `挖出${target.label}`, detailText, 'good');
    this.showToast(
      `⛏️ 挖出${target.label}！${detailText}${overflowed ? '（超出部分已入库）' : ''}（+${BURIED_CACHE_SPEC.scoreBonus}分）`,
      'good',
      4.0
    );
    return true;
  }

  public actionCalibrateRadar(): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    const rs = st.radarStation;
    if (st.weather.hours < rs.nextReadyHour) {
      const waitH = Math.max(1, Math.ceil(rs.nextReadyHour - st.weather.hours));
      this.showToast(`📡 气象雷达已校准，约 ${waitH}h 后可再次领取燃料包`, 'ice', 2.4);
      return false;
    }

    // Grant high-energy fuel pack (+8 coal, +2 meds) directly into stockpile so player never loses it
    st.stockpile.coal += RADAR_STATION_SPEC.fuelPackCoal;
    st.stockpile.meds += RADAR_STATION_SPEC.fuelPackMeds;
    st.metrics.resourcesGathered +=
      RADAR_STATION_SPEC.fuelPackCoal + RADAR_STATION_SPEC.fuelPackMeds;

    rs.calibrated = true;
    rs.calibratedCount += 1;
    rs.scanPulse = 1.0;
    rs.nextReadyHour = st.weather.hours + RADAR_STATION_SPEC.recalibrateCooldownHours;
    rs.forecastUntilHour = st.weather.hours + RADAR_STATION_SPEC.forecastDurationHours;
    st.metrics.radarCalibrated = true;

    this.updateRadioIntel();
    this.updateMetrics();

    this.emit({
      type: 'radar_calibrated',
      x: rs.x,
      z: rs.z,
      amount: RADAR_STATION_SPEC.scoreBonus,
      label: `📡 雷达已校准 +${RADAR_STATION_SPEC.fuelPackCoal}🪨+${RADAR_STATION_SPEC.fuelPackMeds}💊`,
    });
    this.addLog('📡', '校准北极气象雷达站', '解锁 24h 极寒预警', 'epic');
    this.showToast(
      `📡 气象雷达校准成功！未来24h天象已揭示，高能燃料包 +${RADAR_STATION_SPEC.fuelPackCoal}🪨 +${RADAR_STATION_SPEC.fuelPackMeds}💊 入库（+${RADAR_STATION_SPEC.scoreBonus}分）`,
      'good',
      4.4
    );
    return true;
  }

  public actionStokeFurnace(): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    if (st.furnace.fuel >= 99) {
      this.showToast('🔥 熔炉燃料已满', 'warm', 2.0);
      return false;
    }
    if (st.stockpile.coal < ACTION_COSTS.addCoalAmount) {
      this.showToast(`🪨 煤炭不足（需要 ${ACTION_COSTS.addCoalAmount}）`, 'warn', 2.4);
      return false;
    }

    const beforeHeat = st.furnace.heatOutput;
    st.stockpile.coal -= ACTION_COSTS.addCoalAmount;
    st.furnace.fuel = Math.min(100, st.furnace.fuel + ACTION_COSTS.addCoalFuelGain);
    st.furnace.stokeFlare = 1.0;
    st.metrics.coalBurned += ACTION_COSTS.addCoalAmount;
    st.metrics.stokedCount += 1;
    this.syncFurnaceOutputs();

    const wallRetention = 1 + (st.facilities.walls - 1) * 0.22;
    const rawTempGain =
      (st.furnace.heatOutput - beforeHeat) * (54 + (st.facilities.furnace - 1) * 16) * wallRetention;
    const tempDelta = Math.max(12, Math.min(22, Math.round(rawTempGain > 0 ? rawTempGain : 15)));

    if (st.player.insideBunker) {
      st.player.animState = 'stoke';
      st.player.actionTimer = 0;
      this.actionLockTimer = 0.48;
    }

    this.emit({
      type: 'stoke',
      x: BUNKER_BOUNDS.furnaceX,
      z: BUNKER_BOUNDS.furnaceZ,
      amount: tempDelta,
      label: '添煤升温',
    });
    this.maybeEmitBanter('stoke');
    this.showToast(`🔥 已添煤！燃料 +${ACTION_COSTS.addCoalFuelGain}%`, 'warm', 2.2);
    return true;
  }

  public actionRepairNearestWindow(windowId?: string): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    let target: WindowState | undefined;
    if (windowId) {
      target = st.windows.find((w) => w.id === windowId && (w.broken || w.integrity < 100));
    }
    if (!target) {
      const damaged = st.windows
        .filter((w) => w.broken || w.integrity < 100)
        .sort((a, b) => a.integrity - b.integrity);
      target = damaged[0];
    }
    if (!target) {
      this.showToast('✅ 所有防寒窗密封完好', 'good', 2.0);
      return false;
    }
    if (st.stockpile.wood < ACTION_COSTS.repairWindowWood) {
      this.showToast(`🪵 木材不足（需要 ${ACTION_COSTS.repairWindowWood}）`, 'warn', 2.4);
      return false;
    }

    st.stockpile.wood -= ACTION_COSTS.repairWindowWood;
    target.integrity = 100;
    target.broken = false;
    target.planksApplied += 1;
    st.metrics.windowsRepaired += 1;

    if (st.player.insideBunker) {
      st.player.animState = 'hammer';
      st.player.actionTimer = 0;
      this.actionLockTimer = 0.52;
    }

    this.emit({
      type: 'hammer',
      x: target.x,
      z: target.z,
      amount: ACTION_COSTS.repairWindowWood,
      targetId: target.id,
      label: target.label,
    });
    this.showToast(`🔨 ${target.label} 已加固密封！`, 'good', 2.4);
    return true;
  }

  public actionFeedSurvivor(id?: string): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    const candidates = st.survivors.filter((s) => s.alive);
    if (candidates.length === 0) return false;

    const target = id
      ? candidates.find((s) => s.id === id)
      : [...candidates].sort((a, b) => a.hunger - b.hunger)[0];
    if (!target) return false;

    if (target.hunger >= 95 && target.health >= 95) {
      this.showToast(`🥫 ${target.name} 现在状态良好`, 'good', 1.8);
      return false;
    }
    if (st.stockpile.food < ACTION_COSTS.feedSurvivorFood) {
      this.showToast(`🥫 食物不足（需要 ${ACTION_COSTS.feedSurvivorFood}）`, 'warn', 2.4);
      return false;
    }

    st.stockpile.food -= ACTION_COSTS.feedSurvivorFood;
    target.hunger = Math.min(100, target.hunger + 46);
    target.health = Math.min(100, target.health + 12);
    target.happyTimer = 2.6;
    target.mood = 'happy';

    this.emit({
      type: 'feed',
      x: target.x,
      z: target.z,
      resource: 'food',
      amount: 46,
      targetId: target.id,
      label: target.name,
    });
    this.showToast(`🥫 已给 ${target.name} 补充热食`, 'good', 2.2);
    return true;
  }

  public actionHealSurvivor(id?: string): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    const candidates = st.survivors.filter((s) => s.alive);
    if (candidates.length === 0) return false;

    let target = id ? candidates.find((s) => s.id === id) : candidates.find((s) => s.sick);
    if (!target) {
      target = [...candidates].sort((a, b) => a.health - b.health)[0];
    }
    if (!target) return false;

    if (!target.sick && target.health >= 92) {
      this.showToast(`💊 ${target.name} 无需用药`, 'good', 1.8);
      return false;
    }
    if (st.stockpile.meds < ACTION_COSTS.healSurvivorMeds) {
      this.showToast(`💊 药品不足（需要 ${ACTION_COSTS.healSurvivorMeds}）`, 'warn', 2.4);
      return false;
    }

    st.stockpile.meds -= ACTION_COSTS.healSurvivorMeds;
    target.sick = false;
    target.health = Math.min(100, target.health + 38);
    target.happyTimer = 2.6;
    target.mood = 'happy';

    this.emit({
      type: 'heal',
      x: target.x,
      z: target.z,
      resource: 'meds',
      amount: 38,
      targetId: target.id,
      label: target.name,
    });
    this.showToast(`💊 已为 ${target.name} 退烧治疗`, 'good', 2.2);
    return true;
  }

  public actionCycleSurvivorJob(survivorId?: string): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    const target = survivorId
      ? st.survivors.find((s) => s.id === survivorId && s.alive)
      : st.survivors.find((s) => s.alive);
    if (!target) return false;

    const curIdx = SURVIVOR_JOB_ORDER.indexOf(target.job);
    const nextJob = SURVIVOR_JOB_ORDER[(curIdx + 1) % SURVIVOR_JOB_ORDER.length];
    return this.setSurvivorJob(target.id, nextJob);
  }

  public setSurvivorJob(survivorId: string, job: SurvivorJob): boolean {
    const target = this.state.survivors.find((s) => s.id === survivorId && s.alive);
    if (!target) return false;

    target.job = job;
    target.workActive = false;
    target.workCooldown = Math.min(target.workCooldown, 1.5);
    const meta = SURVIVOR_JOB_META[job];

    this.emit({
      type: 'job_changed',
      x: target.x,
      z: target.z,
      targetId: target.id,
      label: `${meta.icon} ${meta.label}`,
    });
    this.showToast(`${target.name} 切换岗位: ${meta.icon} ${meta.label}`, 'warm', 2.2);
    return true;
  }

  public actionUpgradeFacility(facility: FacilityKey): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    const curLevel = st.facilities[facility];
    if (curLevel >= 4) {
      this.showToast('✨ 该设施已升至满级 Lv.4', 'good', 2.0);
      return false;
    }

    const nextLevel = (curLevel + 1) as 2 | 3 | 4;
    const spec = UPGRADE_SPECS[facility][nextLevel];
    if (st.stockpile.wood < spec.wood || st.stockpile.coal < spec.coal) {
      this.showToast(`资源不足：需 🪵${spec.wood} 🪨${spec.coal}`, 'warn', 2.5);
      return false;
    }

    st.stockpile.wood -= spec.wood;
    st.stockpile.coal -= spec.coal;
    st.facilities[facility] = nextLevel;
    st.metrics.upgradesBuilt += 1;

    if (facility === 'furnace') {
      st.furnace.fuel = Math.min(100, st.furnace.fuel + 18);
      st.furnace.stokeFlare = 1.0;
      this.syncFurnaceOutputs();
      if (nextLevel === 4) {
        for (const b of st.braziers) {
          if (b.built) {
            b.fuel = Math.min(100, b.fuel + 25);
          }
        }
      }
    } else if (facility === 'walls') {
      for (const win of st.windows) {
        win.integrity = Math.min(100, win.integrity + (nextLevel === 4 ? 100 : 35));
        if (win.integrity >= 50) {
          win.broken = false;
        }
      }
    } else if (facility === 'beds') {
      for (const s of st.survivors) {
        if (s.alive) {
          s.warmth = Math.min(100, s.warmth + 20);
          s.health = Math.min(100, s.health + 20);
          if (nextLevel >= 3) {
            s.sick = false;
          }
          s.happyTimer = 2.6;
          s.mood = 'happy';
        }
      }
    }

    // Preserve backpack capacity (24 base, 36 with towed snow sled)
    st.player.backpackCapacity = st.facilities.sled
      ? SLED_SPEC.sledCapacity
      : SLED_SPEC.baseCapacity;

    const upgradeX = facility === 'furnace' ? BUNKER_BOUNDS.furnaceX : 0;
    const upgradeZ =
      facility === 'furnace'
        ? BUNKER_BOUNDS.furnaceZ
        : facility === 'walls'
          ? BUNKER_BOUNDS.minZ + 0.45
          : -1.0;

    this.emit({
      type: 'upgrade',
      x: upgradeX,
      z: upgradeZ,
      facility,
      level: nextLevel,
      label: spec.title,
    });
    const facIcon = facility === 'furnace' ? '🔥' : facility === 'walls' ? '🧱' : '🛏️';
    const facName = facility === 'furnace' ? '主炉' : facility === 'walls' ? '防寒墙' : '营床';
    const facTone: SurvivalLogTone =
      nextLevel >= 4 ? 'epic' : facility === 'furnace' ? 'warm' : facility === 'beds' ? 'good' : 'ice';
    this.addLog(facIcon, `${facName}升至 Lv.${nextLevel}`, spec.title, facTone);
    this.showToast(`⬆️ 升级完成：${spec.title}`, 'warm', 3.0);
    return true;
  }

  public actionBuildRadioTower(): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    if (st.facilities.radioTower) {
      this.showToast('📡 屋顶无线电求救塔已建成', 'good', 2.0);
      return false;
    }
    if (st.stockpile.wood < RADIO_TOWER_SPEC.wood || st.stockpile.coal < RADIO_TOWER_SPEC.coal) {
      this.showToast(
        `资源不足：需 🪵${RADIO_TOWER_SPEC.wood} 🪨${RADIO_TOWER_SPEC.coal}`,
        'warn',
        2.5
      );
      return false;
    }

    st.stockpile.wood -= RADIO_TOWER_SPEC.wood;
    st.stockpile.coal -= RADIO_TOWER_SPEC.coal;
    st.facilities.radioTower = true;
    st.metrics.upgradesBuilt += 1;
    this.radioPulseTimer = 1.2;
    this.updateRadioIntel();

    this.emit({
      type: 'radio_tower_built',
      x: 0,
      z: -1.8,
      label: RADIO_TOWER_SPEC.title,
    });
    this.addLog('📡', '屋顶无线电塔建成', '冷锋与空投预警上线', 'ice');
    this.showToast('📡 屋顶无线电求救塔已上线！冷锋与空投预警开启', 'good', 3.4);
    return true;
  }

  public actionBuildSled(): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    if (st.facilities.sled) {
      this.showToast('🛷 蒸汽手拉雪橇已建成', 'good', 2.0);
      return false;
    }
    if (st.stockpile.wood < SLED_SPEC.wood || st.stockpile.coal < SLED_SPEC.coal) {
      this.showToast(`资源不足：需 🪵${SLED_SPEC.wood} 🪨${SLED_SPEC.coal}`, 'warn', 2.5);
      return false;
    }

    st.stockpile.wood -= SLED_SPEC.wood;
    st.stockpile.coal -= SLED_SPEC.coal;
    st.facilities.sled = true;
    st.sled.built = true;
    st.player.backpackCapacity = SLED_SPEC.sledCapacity;
    st.metrics.sledBuilt = true;
    st.metrics.upgradesBuilt += 1;

    if (st.player.insideBunker) {
      st.sled.x = 1.45;
      st.sled.z = 4.55;
      st.sled.facing = 0.25;
    } else {
      const bx = st.player.x - Math.sin(st.player.facing) * SLED_SPEC.ropeLength;
      const bz = st.player.z - Math.cos(st.player.facing) * SLED_SPEC.ropeLength;
      const clamped = this.clampToPlayRadius(bx, bz);
      st.sled.x = clamped.x;
      st.sled.z = clamped.z;
      st.sled.facing = st.player.facing;
    }
    st.sled.speed = 0;
    st.sled.cargoLoad = clamp(
      st.player.backpackCount / Math.max(1, st.player.backpackCapacity),
      0,
      1
    );
    st.sled.carvingTracks = false;

    this.emit({
      type: 'sled_built',
      x: st.sled.x,
      z: st.sled.z,
      label: SLED_SPEC.title,
    });
    this.addLog('🛷', '蒸汽雪橇打造完成', `单次载重扩容至 ${SLED_SPEC.sledCapacity}`, 'warm');
    this.showToast('🛷 蒸汽手拉雪橇建成！背包容量 24→36', 'warm', 3.4);
    return true;
  }

  public actionLaunchFlare(): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    if (!st.flare.unlocked) {
      this.showToast(`🚨 屋顶信号弹将在第 ${FLARE_SPEC.unlockHour} 小时解锁`, 'ice', 2.2);
      return false;
    }
    if (st.flare.launched) {
      this.showToast('🚨 屋顶信号弹已升空，正在引导救援直升机！', 'warm', 2.2);
      return false;
    }
    if (st.stockpile.coal < FLARE_SPEC.coal || st.stockpile.wood < FLARE_SPEC.wood) {
      this.showToast(
        `资源不足：发射信号弹需 🪨${FLARE_SPEC.coal} 🪵${FLARE_SPEC.wood}`,
        'warn',
        2.6
      );
      return false;
    }

    st.stockpile.coal -= FLARE_SPEC.coal;
    st.stockpile.wood -= FLARE_SPEC.wood;
    st.flare.launched = true;
    st.flare.elapsedSec = 0;
    st.flare.altitude = 0;
    st.flare.x = FLARE_SPEC.launchX;
    st.flare.y = FLARE_SPEC.launchY;
    st.flare.z = FLARE_SPEC.launchZ;
    st.flare.glowIntensity = 0.85;
    st.metrics.flareLaunched = true;
    this.updateMetrics();

    this.emit({
      type: 'flare_launched',
      x: FLARE_SPEC.launchX,
      z: FLARE_SPEC.launchZ,
      amount: FLARE_SPEC.scoreBonus,
      label: `🚨 信号弹升空 +${FLARE_SPEC.scoreBonus}`,
    });
    this.maybeEmitBanter('flare');
    this.addLog('🎆', '发射屋顶求救信号弹', '锁定救援直升机', 'epic');
    this.showToast(
      `🚨 屋顶信号弹升空！赤红光芒锁住救援直升机！（+${FLARE_SPEC.scoreBonus}分）`,
      'warm',
      4.2
    );
    return true;
  }

  public actionBuildBrazier(targetId?: string): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    let target: HeatBrazierState | undefined;
    if (targetId) {
      target = st.braziers.find((b) => b.id === targetId && !b.built);
    }
    if (!target) {
      target = [...st.braziers]
        .filter((b) => !b.built)
        .sort(
          (a, b) =>
            Math.hypot(a.x - st.player.x, a.z - st.player.z) -
            Math.hypot(b.x - st.player.x, b.z - st.player.z)
        )[0];
    }
    if (!target) {
      this.showToast('🔥 室外暖炉热网已全部建成', 'good', 2.0);
      return false;
    }
    if (st.stockpile.wood < BRAZIER_SPEC.wood || st.stockpile.coal < BRAZIER_SPEC.coal) {
      this.showToast(`资源不足：需 🪵${BRAZIER_SPEC.wood} 🪨${BRAZIER_SPEC.coal}`, 'warn', 2.5);
      return false;
    }

    st.stockpile.wood -= BRAZIER_SPEC.wood;
    st.stockpile.coal -= BRAZIER_SPEC.coal;
    target.built = true;
    target.fuel = 100;
    target.heatOutput = 1;
    target.meltRadius = BRAZIER_SPEC.maxMeltRadius;
    st.metrics.braziersBuilt += 1;

    this.emit({
      type: 'brazier_built',
      x: target.x,
      z: target.z,
      targetId: target.id,
      label: target.label,
    });
    this.addLog('🏮', `点亮${target.label}`, '室外热网暖圈扩张', 'warm');
    this.showToast(`🔥 已建成 ${target.label}！雪原暖圈扩展`, 'warm', 2.8);
    return true;
  }

  public actionStokeBrazier(targetId?: string): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    let target: HeatBrazierState | undefined;
    if (targetId) {
      target = st.braziers.find((b) => b.id === targetId && b.built);
    }
    if (!target) {
      target = [...st.braziers]
        .filter((b) => b.built && b.fuel < 96)
        .sort(
          (a, b) =>
            Math.hypot(a.x - st.player.x, a.z - st.player.z) -
            Math.hypot(b.x - st.player.x, b.z - st.player.z)
        )[0];
    }
    if (!target) {
      this.showToast('🔥 室外暖炉燃料充足', 'warm', 1.8);
      return false;
    }
    if (target.fuel >= 99) {
      this.showToast(`🔥 ${target.label} 燃料已满`, 'warm', 1.8);
      return false;
    }
    if (st.stockpile.coal < BRAZIER_SPEC.stokeCoal) {
      this.showToast(`🪨 煤炭不足（需要 ${BRAZIER_SPEC.stokeCoal}）`, 'warn', 2.2);
      return false;
    }

    st.stockpile.coal -= BRAZIER_SPEC.stokeCoal;
    target.fuel = 100;
    target.heatOutput = 1;
    target.meltRadius = BRAZIER_SPEC.maxMeltRadius;
    st.metrics.coalBurned += BRAZIER_SPEC.stokeCoal;

    this.emit({
      type: 'brazier_stoked',
      x: target.x,
      z: target.z,
      targetId: target.id,
      label: target.label,
    });
    this.showToast(`🔥 ${target.label} 已加满煤炭！`, 'warm', 2.2);
    return true;
  }

  public actionRepelWolf(): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    const p = st.player;

    let repelled = 0;
    for (const w of st.wolves) {
      if (w.behavior === 'inactive' || w.behavior === 'flee') continue;
      const dist = Math.hypot(w.x - p.x, w.z - p.z);
      if (dist <= 7.5 || (w.behavior === 'stalk' && dist <= 9.5)) {
        w.behavior = 'flee';
        w.fleeTimer = 8.5 * this.getWolfFleeMult();
        w.alertLevel = 0;
        repelled += 1;
      }
    }

    p.animState = 'stoke';
    p.actionTimer = 0;
    this.actionLockTimer = 0.45;

    if (repelled > 0) {
      st.metrics.wolvesRepelled += repelled;
      this.emit({
        type: 'wolf_repel',
        x: p.x,
        z: p.z,
        amount: repelled,
        label: '🔥 驱离雪狼',
      });
      this.showToast(`🔥 挥舞火把驱离了 ${repelled} 只极地雪狼！`, 'warm', 2.6);
      return true;
    }

    this.showToast('🐺 附近暂无逼近的雪狼', 'ice', 1.8);
    return false;
  }

  public actionResolveRadioChoice(optionId?: string): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    const choice = st.radioChoice;
    if (!choice || !optionId) return false;

    const [verb, distressId] = optionId.split(':');
    const distress = st.distress.find((d) => d.id === distressId);

    if (verb === 'rescue') {
      st.radioChoice = null;
      if (distress && distress.status === 'waiting') {
        if (!st.player.insideBunker) {
          this.setRoute(distress.x, distress.z);
        }
        this.showToast(`🆘 已锁定 ${distress.name} 求救信标，前往雪原接应！`, 'warm', 3.2);
      }
      return true;
    }

    if (verb === 'trade') {
      if (st.stockpile.food < 2) {
        this.showToast('🥫 食物不足（需要 2）', 'warn', 2.4);
        return false;
      }
      st.stockpile.food -= 2;
      st.stockpile.coal += 4;
      st.stockpile.meds += 1;
      if (distress && distress.status === 'waiting') {
        distress.status = 'dismissed';
        distress.flareActive = false;
      }
      st.radioChoice = null;
      this.emit({
        type: 'deposit',
        x: BUNKER_BOUNDS.stockpileX,
        z: BUNKER_BOUNDS.stockpileZ,
        resource: 'coal',
        amount: 4,
      });
      this.showToast('📦 空投2食物完成交易！获得 🪨+4 💊+1', 'good', 3.2);
      return true;
    }

    return false;
  }

  private getTotalResource(resource: ResourceType): number {
    return this.state.stockpile[resource] + this.state.player.backpack[resource];
  }

  private consumeResource(resource: ResourceType, amount: number): boolean {
    const st = this.state;
    if (this.getTotalResource(resource) < amount) return false;
    let remaining = amount;
    const fromStockpile = Math.min(st.stockpile[resource], remaining);
    st.stockpile[resource] -= fromStockpile;
    remaining -= fromStockpile;
    if (remaining > 0) {
      const fromBackpack = Math.min(st.player.backpack[resource], remaining);
      st.player.backpack[resource] -= fromBackpack;
      st.player.backpackCount = Math.max(0, st.player.backpackCount - fromBackpack);
      remaining -= fromBackpack;
    }
    return remaining === 0;
  }

  private createRandomEventState(id: RandomEventId): RandomEventState {
    if (id === 'frozen_tanker') {
      return {
        id: 'frozen_tanker',
        icon: '⛽',
        title: '冻结油罐车 · 冒险抽油',
        body: '雪原边缘发现一辆冻裂的燃料油罐车，强行抽油可获大量煤炭，但刺骨寒风会令体温骤降。',
        options: [
          {
            id: 'siphon_coal',
            label: '冒险抽油',
            desc: '+5 煤炭 · 体温-14',
            costText: '高回报',
            enabled: true,
            accent: 'warm',
          },
          {
            id: 'skip_tanker',
            label: '谨慎撤离',
            desc: '顺手拾 +1 煤炭 · 无失温',
            costText: '安全',
            enabled: true,
            accent: 'ice',
          },
        ],
        ttl: RANDOM_EVENT_TTL_SEC,
      };
    }

    if (id === 'arcing_lamp') {
      return {
        id: 'arcing_lamp',
        icon: '⚡',
        title: '暴雪路灯电弧危机',
        body: '强风吹断了高压防寒路灯，电弧在雪面闪烁。用木板绝缘抢修可回收精煤电池，或选择安全绕行。',
        options: [
          {
            id: 'repair_lamp',
            label: '抢修护网',
            desc: '耗 1🪵 → +3 精煤 +200分',
            costText: '1🪵',
            enabled: this.getTotalResource('wood') >= 1,
            accent: 'good',
          },
          {
            id: 'bypass_lamp',
            label: '绕行避险',
            desc: '避开漏电区安全通过',
            costText: '免费',
            enabled: true,
            accent: 'ice',
          },
        ],
        ttl: RANDOM_EVENT_TTL_SEC,
      };
    }

    return {
      id: 'stray_sled_dog',
      icon: '🐕',
      title: '流浪极地雪橇犬投靠',
      body: '一只毛色厚实的极地雪橇犬冒着风雪来到营地外徘徊，喂食收留后将永久震慑雪狼并协助巡逻。',
      options: [
        {
          id: 'adopt_dog',
          label: '喂食收留',
          desc: '耗 2🥫 → 永久驱狼+巡逻增益',
          costText: '2🥫',
          enabled: this.getTotalResource('food') >= 2,
          accent: 'good',
        },
        {
          id: 'wave_goodbye',
          label: '挥手送行',
          desc: '获雪原祝福 +120分',
          costText: '免费',
          enabled: true,
          accent: 'ice',
        },
      ],
      ttl: RANDOM_EVENT_TTL_SEC,
    };
  }

  private triggerRandomEvent(id: RandomEventId): void {
    const st = this.state;
    const ev = this.createRandomEventState(id);
    st.randomEvent = ev;
    this.randomEventsTriggered.add(id);
    this.emit({
      type: 'random_event',
      x: st.player.x,
      z: st.player.z,
      targetId: id,
      label: ev.title,
    });
  }

  private stepRandomEvents(dt: number): void {
    const st = this.state;

    if (st.randomEvent) {
      st.randomEvent.ttl -= dt;
      for (const opt of st.randomEvent.options) {
        if (opt.id === 'repair_lamp') {
          opt.enabled = this.getTotalResource('wood') >= 1;
        } else if (opt.id === 'adopt_dog') {
          opt.enabled = this.getTotalResource('food') >= 2;
        }
      }
      if (st.randomEvent.ttl <= 0) {
        st.randomEvent = null;
      }
      return;
    }

    if (st.radioChoice || st.weather.hours >= FLARE_SPEC.unlockHour) {
      return;
    }

    for (const scheduled of this.randomEventSchedule) {
      if (this.randomEventsTriggered.has(scheduled.id)) continue;
      if (st.weather.hours >= scheduled.hour) {
        this.triggerRandomEvent(scheduled.id);
        break;
      }
    }
  }

  public actionResolveRandomEvent(optionId?: string): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;
    const ev = st.randomEvent;
    if (!ev || !optionId) return false;

    if (ev.id === 'frozen_tanker') {
      if (optionId === 'siphon_coal') {
        st.stockpile.coal += 5;
        st.metrics.resourcesGathered += 5;
        st.player.bodyWarmth = Math.max(18, st.player.bodyWarmth - 14);
        st.player.bodyTempC = Number((28.0 + (st.player.bodyWarmth / 100) * 9.0).toFixed(1));
        this.randomEventScoreBonus += 150;
        st.randomEvent = null;
        this.updateMetrics();
        this.emit({
          type: 'deposit',
          x: st.player.x,
          z: st.player.z,
          resource: 'coal',
          amount: 5,
          label: '⛽ 抽油 +5🪨',
        });
        this.showToast('⛽ 冒险抽油成功！煤炭 +5，体温下降（+150分）', 'warm', 3.4);
        return true;
      }
      if (optionId === 'skip_tanker') {
        st.stockpile.coal += 1;
        st.metrics.resourcesGathered += 1;
        this.randomEventScoreBonus += 30;
        st.randomEvent = null;
        this.updateMetrics();
        this.emit({
          type: 'pickup',
          x: st.player.x,
          z: st.player.z,
          resource: 'coal',
          amount: 1,
          label: '顺手拾煤 +1🪨',
        });
        this.showToast('🧊 谨慎撤离，顺手带回煤炭 +1（+30分）', 'ice', 2.8);
        return true;
      }
      return false;
    }

    if (ev.id === 'arcing_lamp') {
      if (optionId === 'repair_lamp') {
        if (!this.consumeResource('wood', 1)) {
          this.showToast('🪵 木材不足（需要 1）', 'warn', 2.4);
          return false;
        }
        st.stockpile.coal += 3;
        st.metrics.resourcesGathered += 3;
        this.randomEventScoreBonus += 200;
        st.randomEvent = null;
        this.updateMetrics();
        this.emit({
          type: 'hammer',
          x: st.player.x,
          z: st.player.z,
          amount: 1,
          label: '⚡ 抢修护网',
        });
        this.emit({
          type: 'deposit',
          x: st.player.x,
          z: st.player.z,
          resource: 'coal',
          amount: 3,
          label: '精煤 +3🪨',
        });
        this.showToast('⚡ 护网抢修成功！回收精煤 +3（+200分）', 'good', 3.4);
        return true;
      }
      if (optionId === 'bypass_lamp') {
        this.randomEventScoreBonus += 40;
        st.randomEvent = null;
        this.updateMetrics();
        this.showToast('🧊 已避开漏电区安全通过（+40分）', 'ice', 2.8);
        return true;
      }
      return false;
    }

    if (ev.id === 'stray_sled_dog') {
      if (optionId === 'adopt_dog' || optionId === 'adopt') {
        if (!this.consumeResource('food', 2)) {
          this.showToast('🥫 食物不足（需要 2）', 'warn', 2.4);
          return false;
        }
        this.randomEventScoreBonus += 180;
        st.randomEvent = null;
        this.adoptSledDog();
        this.updateMetrics();
        return true;
      }
      if (optionId === 'wave_goodbye') {
        this.randomEventScoreBonus += 120;
        st.randomEvent = null;
        this.updateMetrics();
        this.showToast('🐾 挥手送行雪橇犬，获雪原祝福（+120分）', 'ice', 3.0);
        return true;
      }
      return false;
    }

    return false;
  }

  public actionContextInteract(): boolean {
    if (this.state.mode !== 'playing') return false;
    const st = this.state;

    // 1. Repel nearby stalking wolf first when outdoors
    if (!st.player.insideBunker && this.findNearbyThreatWolf(7.5)) {
      return this.actionRepelWolf();
    }

    // 1a. Calibrate Northern Weather Radar Station when standing near it & ready
    if (
      !st.player.insideBunker &&
      st.weather.hours >= st.radarStation.nextReadyHour &&
      Math.hypot(
        st.player.x - RADAR_STATION_SPEC.x,
        st.player.z - RADAR_STATION_SPEC.z
      ) <= RADAR_STATION_SPEC.interactRadius
    ) {
      return this.actionCalibrateRadar();
    }

    // 1a2. Dig nearby buried snowfield supply cache when outdoors
    if (!st.player.insideBunker) {
      const nearCache = this.findNearestDiggableCache(BURIED_CACHE_SPEC.digRadius);
      if (nearCache) {
        return this.actionDigCache(nearCache.id, false);
      }
    }

    // 1b. Urgent Hour-66 rooftop signal flare
    if (
      st.flare.unlocked &&
      !st.flare.launched &&
      st.stockpile.coal >= FLARE_SPEC.coal &&
      st.stockpile.wood >= FLARE_SPEC.wood
    ) {
      return this.actionLaunchFlare();
    }

    // 2. Broken window
    const broken = st.windows.find((w) => w.broken);
    if (broken && st.stockpile.wood >= ACTION_COSTS.repairWindowWood) {
      return this.actionRepairNearestWindow(broken.id);
    }

    // 3. Sick or hungry survivor
    const sick = st.survivors.find((s) => s.alive && s.sick);
    if (sick && st.stockpile.meds >= ACTION_COSTS.healSurvivorMeds) {
      return this.actionHealSurvivor(sick.id);
    }
    const hungry = st.survivors.find((s) => s.alive && s.hunger < 58);
    if (hungry && st.stockpile.food >= ACTION_COSTS.feedSurvivorFood) {
      return this.actionFeedSurvivor(hungry.id);
    }

    // 4. Outdoor nearby brazier build / stoke
    if (!st.player.insideBunker) {
      const nearBuilt = this.findNearestBrazier(true, 4.5);
      if (nearBuilt && nearBuilt.fuel < 75 && st.stockpile.coal >= BRAZIER_SPEC.stokeCoal) {
        return this.actionStokeBrazier(nearBuilt.id);
      }
      const nearUnbuilt = this.findNearestBrazier(false, 5.5);
      if (
        nearUnbuilt &&
        st.stockpile.wood >= BRAZIER_SPEC.wood &&
        st.stockpile.coal >= BRAZIER_SPEC.coal
      ) {
        return this.actionBuildBrazier(nearUnbuilt.id);
      }
    }

    if (st.furnace.fuel < 85 && st.stockpile.coal >= ACTION_COSTS.addCoalAmount) {
      return this.actionStokeFurnace();
    }

    if (!st.player.insideBunker) {
      const nearNode = this.findNearestActiveNode(st.player.x, st.player.z, 7.5);
      if (nearNode) {
        this.setRoute(nearNode.x, nearNode.z);
        return true;
      }
    }

    return this.actionStokeFurnace();
  }

  private findNearbyThreatWolf(maxDist: number): WolfState | null {
    const p = this.state.player;
    let best: WolfState | null = null;
    let bestDist = Infinity;
    for (const w of this.state.wolves) {
      if (w.behavior === 'inactive' || w.behavior === 'flee') continue;
      const d = Math.hypot(w.x - p.x, w.z - p.z);
      if (d <= maxDist && d < bestDist) {
        best = w;
        bestDist = d;
      }
    }
    return best;
  }

  private findNearestBrazier(built: boolean, maxDist = Infinity): HeatBrazierState | null {
    const p = this.state.player;
    let best: HeatBrazierState | null = null;
    let bestDist = Infinity;
    for (const b of this.state.braziers) {
      if (b.built !== built) continue;
      const d = Math.hypot(b.x - p.x, b.z - p.z);
      if (d <= maxDist && d < bestDist) {
        best = b;
        bestDist = d;
      }
    }
    return best;
  }

  private findNearestDiggableCache(
    maxDist: number = BURIED_CACHE_SPEC.digRadius
  ): BuriedCacheState | null {
    const p = this.state.player;
    let best: BuriedCacheState | null = null;
    let bestDist = Infinity;
    for (const c of this.state.buriedCaches) {
      if (!c.active || c.dug) continue;
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d <= maxDist) {
        if (
          !best ||
          (c.discovered && !best.discovered) ||
          (c.discovered === best.discovered && d < bestDist)
        ) {
          best = c;
          bestDist = d;
        }
      }
    }
    return best;
  }

  public getActionHints(): ActionHint[] {
    const st = this.state;
    const brokenWin = st.windows.find((w) => w.broken);
    const brokenCount = st.windows.filter((w) => w.broken).length;
    const damagedWin = st.windows.find((w) => w.integrity < 100);

    const aliveSurvivors = st.survivors.filter((s) => s.alive);
    const sickSurv = aliveSurvivors.find((s) => s.sick);
    const hurtSurv = aliveSurvivors.find((s) => s.health < 85);
    const hungriest = [...aliveSurvivors].sort((a, b) => a.hunger - b.hunger)[0];
    const needsFood = Boolean(hungriest && hungriest.hunger < 85);

    const hints: ActionHint[] = [
      {
        type: 'add_coal',
        label: '添煤',
        icon: '🔥',
        costText: `🪨${ACTION_COSTS.addCoalAmount}`,
        enabled: st.stockpile.coal >= ACTION_COSTS.addCoalAmount && st.furnace.fuel < 99,
        urgent: st.furnace.fuel < 35,
      },
      {
        type: 'repair_window',
        label: brokenCount > 1 ? `修窗(${brokenCount})` : '修窗',
        icon: '🔨',
        costText: `🪵${ACTION_COSTS.repairWindowWood}`,
        enabled: Boolean(damagedWin) && st.stockpile.wood >= ACTION_COSTS.repairWindowWood,
        urgent: Boolean(brokenWin),
        targetId: brokenWin?.id ?? damagedWin?.id,
      },
      {
        type: 'heal_survivor',
        label: '治疗',
        icon: '💊',
        costText: `💊${ACTION_COSTS.healSurvivorMeds}`,
        enabled: Boolean(sickSurv || hurtSurv) && st.stockpile.meds >= ACTION_COSTS.healSurvivorMeds,
        urgent: Boolean(sickSurv),
        targetId: sickSurv?.id ?? hurtSurv?.id,
      },
      {
        type: 'feed_survivor',
        label: '喂食',
        icon: '🥫',
        costText: `🥫${ACTION_COSTS.feedSurvivorFood}`,
        enabled: needsFood && st.stockpile.food >= ACTION_COSTS.feedSurvivorFood,
        urgent: Boolean(hungriest && hungriest.hunger < 45),
        targetId: hungriest?.id,
      },
    ];

    // Urgent Hour-66 Rooftop Signal Flare hint
    if (st.flare.unlocked && !st.flare.launched) {
      hints.push({
        type: 'launch_flare',
        label: '发射信号弹',
        icon: '🚨',
        costText: `🪨${FLARE_SPEC.coal}🪵${FLARE_SPEC.wood}`,
        enabled: st.stockpile.coal >= FLARE_SPEC.coal && st.stockpile.wood >= FLARE_SPEC.wood,
        urgent: true,
      });
    }

    // Contextual Northern Weather Radar Station calibration when near radar_north & ready
    if (
      !st.player.insideBunker &&
      st.weather.hours >= st.radarStation.nextReadyHour &&
      Math.hypot(
        st.player.x - RADAR_STATION_SPEC.x,
        st.player.z - RADAR_STATION_SPEC.z
      ) <= RADAR_STATION_SPEC.interactRadius + 1.5
    ) {
      hints.push({
        type: 'calibrate_radar',
        label: '校准气象雷达',
        icon: '📡',
        costText: `+${RADAR_STATION_SPEC.fuelPackCoal}🪨+${RADAR_STATION_SPEC.fuelPackMeds}💊`,
        enabled: true,
        urgent: true,
      });
    }

    // Contextual Wolf Repel when wolf is stalking nearby outdoors
    const threatWolf = !st.player.insideBunker ? this.findNearbyThreatWolf(9.2) : null;
    if (threatWolf) {
      hints.push({
        type: 'repel_wolf',
        label: '驱离雪狼',
        icon: '🔥',
        costText: '火把',
        enabled: true,
        urgent: true,
        targetId: threatWolf.id,
      });
    }

    // Contextual Buried Cache digging when outdoors near an active undug snow mound
    if (!st.player.insideBunker) {
      const nearCache = this.findNearestDiggableCache(BURIED_CACHE_SPEC.digRadius);
      if (nearCache) {
        hints.push({
          type: 'dig_cache',
          label: '挖开雪下补给',
          icon: '⛏️',
          costText: '免费',
          enabled: true,
          urgent: nearCache.discovered,
          targetId: nearCache.id,
        });
      }
    }

    // Contextual Husky Petting (indoors or outdoors when near adopted husky & cooldown ready)
    if (st.sledDog.adopted && st.sledDog.petCooldown <= 0) {
      const distToDog = Math.hypot(st.player.x - st.sledDog.x, st.player.z - st.sledDog.z);
      if (distToDog <= SLED_DOG_SPEC.petRadius) {
        hints.push({
          type: 'pet_sled_dog',
          label: '摸摸风雪',
          icon: '🐾',
          costText: '暖心回温',
          enabled: true,
          urgent: false,
        });
      }
    }

    // Contextual Heat Brazier build or stoke when outdoors
    if (!st.player.insideBunker) {
      const nearBuiltLow = this.findNearestBrazier(true, 4.8);
      if (nearBuiltLow && nearBuiltLow.fuel < 82) {
        hints.push({
          type: 'stoke_brazier',
          label: '灯柱添煤',
          icon: '🏮',
          costText: `🪨${BRAZIER_SPEC.stokeCoal}`,
          enabled: st.stockpile.coal >= BRAZIER_SPEC.stokeCoal,
          urgent: nearBuiltLow.fuel < 28,
          targetId: nearBuiltLow.id,
        });
      } else {
        const nearUnbuilt = this.findNearestBrazier(false, 6.8);
        if (nearUnbuilt) {
          hints.push({
            type: 'build_brazier',
            label: '建暖炉灯柱',
            icon: '🔥',
            costText: `🪵${BRAZIER_SPEC.wood}🪨${BRAZIER_SPEC.coal}`,
            enabled:
              st.stockpile.wood >= BRAZIER_SPEC.wood && st.stockpile.coal >= BRAZIER_SPEC.coal,
            urgent: false,
            targetId: nearUnbuilt.id,
          });
        }
      }
    }

    return hints;
  }

  public step(dt: number, moveInput: MoveInput, cameraYaw = 0): void {
    const st = this.state;
    if (st.paused && st.mode === 'playing') {
      return;
    }

    const safeDt = clamp(dt, 0, 0.1);
    st.elapsedRealSec += safeDt;

    if (st.activeToast) {
      st.activeToast.ttl -= safeDt;
      if (st.activeToast.ttl <= 0) {
        st.activeToast = null;
      }
    }

    if (st.mode === 'title') {
      st.furnace.stokeFlare = Math.max(0, st.furnace.stokeFlare - safeDt * 1.4);
      st.weather.windX = 0.72 + Math.sin(st.elapsedRealSec * 0.6) * 0.16;
      st.weather.windZ = 0.28 + Math.cos(st.elapsedRealSec * 0.45) * 0.1;
      st.cutawayTarget = st.forceIndoorView ? 1 : 0;
    if (st.sledDog.adopted) {
      st.sledDog.behavior = 'follow';
      st.sledDog.insideBunker = false;
      st.sledDog.x = st.player.x + 1.2;
      st.sledDog.z = st.player.z + 0.85;
      st.sledDog.facing = st.player.facing;
      st.sledDog.barkPulse = 0;
      st.sledDog.targetWolfId = null;
      st.sledDog.targetCacheId = null;
      st.sledDog.petJoyTimer = 0;
      this.dogNapEmitted = false;
      this.dogVictoryBarked = false;
    }
      return;
    }

    if (st.mode === 'victory') {
      st.rescueTimer = Math.min(1, st.rescueTimer + safeDt / 4.2);
      st.boarding.heliLanded = Math.min(1, st.boarding.heliLanded + safeDt / 2.4);
      st.furnace.stokeFlare = Math.max(0, st.furnace.stokeFlare - safeDt * 1.2);
      st.weather.stormIntensity = Math.max(0.22, st.weather.stormIntensity - safeDt * 0.14);
      this.stepFlare(safeDt);
      this.stepVictoryBoarding(safeDt);
      this.stepSled(safeDt);
      this.stepSledDog(safeDt);
      return;
    }

    if (st.mode === 'defeat') {
      st.furnace.stokeFlare = Math.max(0, st.furnace.stokeFlare - safeDt * 1.5);
      st.player.vx = 0;
      st.player.vz = 0;
      st.player.animState = st.defeatReason === 'player_frozen' ? 'frozen' : 'idle';
      return;
    }

    // 1. Advance 72-hour clock, weather, blizzard surges, and icequake
    this.stepIcequake(safeDt);
    this.stepWeather(safeDt);

    // 2. Furnace fuel burn, outdoor heat braziers, and indoor temperature
    this.stepFurnaceAndIndoorTemp(safeDt);
    this.stepBraziers(safeDt);

    // 3. Storm pressure & window breaches
    this.stepWindows(safeDt);

    // 4. Player movement, collisions, cutaway, auto-deposit, scavenging, brazier warmth, snow sled
    this.stepPlayer(safeDt, moveInput, cameraYaw);
    this.stepSled(safeDt);
    this.stepFlare(safeDt);

    // 5. Resource node respawn, airdrop descent & buried supply cache shimmer
    this.stepNodes(safeDt);
    this.stepBuriedCaches(safeDt);

    // 6. Snowfield distress survivors & escort rescue + radio choice/intel + mid-run random events
    this.stepDistress(safeDt);
    this.stepRadio(safeDt);
    this.stepRandomEvents(safeDt);

    // 7. Frost wolves prowl / stalk / heat-repel / flee + Arctic Husky companion state machine
    this.stepWolves(safeDt);
    this.stepSledDog(safeDt);

    // 8. Survivors AI waypoint movement, automated job work, hunger/warmth/health & contextual banter
    this.stepSurvivors(safeDt);
    this.stepBanters(safeDt);

    // 9. Metrics, onboarding checklist, win/loss checks & 6h auto-save cadence
    this.updateMetrics();
    this.stepOnboarding(safeDt);
    this.checkEndConditions(safeDt);

    if (this.state.mode === 'playing') {
      const saveBucket = Math.floor(
        this.state.weather.hours / CHECKPOINT_SPEC.autoSaveIntervalHours
      );
      if (saveBucket > this.lastAutoSaveBucket) {
        this.lastAutoSaveBucket = saveBucket;
        this.autoSaveDue = true;
      }
    }
  }

  private maybeEmitBanter(
    trigger: SurvivorBanterTrigger,
    preferredSurvivorId?: string,
    force = false,
    customText?: string
  ): SurvivorBanterItem | null {
    const st = this.state;
    if (!force && st.mode !== 'playing') {
      return null;
    }
    if (!force && this.banterGlobalCooldown > 0) {
      return null;
    }
    if (!force && st.banters.length >= SURVIVOR_BANTER_SPEC.maxActive) {
      return null;
    }

    const activeIds = new Set(st.banters.map((b) => b.survivorId));
    const indoorAwake = st.survivors.filter(
      (s) => s.alive && s.mood !== 'sleeping' && s.mood !== 'down' && isInsideBunker(s.x, s.z)
    );

    const matchPreferred = (list: SurvivorState[]): SurvivorState | undefined => {
      if (!preferredSurvivorId) return undefined;
      return list.find(
        (s) =>
          s.id === preferredSurvivorId ||
          (preferredSurvivorId === 'surv_mei' && s.id === 'surv_amei') ||
          (preferredSurvivorId === 'surv_amei' && s.id === 'surv_mei')
      );
    };

    let chosen: SurvivorState | undefined;
    if (force) {
      const preferredAwake = matchPreferred(indoorAwake);
      if (preferredAwake) {
        chosen = preferredAwake;
      } else if (preferredSurvivorId) {
        chosen = matchPreferred(st.survivors.filter((s) => s.alive));
      }
      if (!chosen) {
        const available = indoorAwake.filter((s) => !activeIds.has(s.id));
        const pool =
          available.length > 0
            ? available
            : indoorAwake.length > 0
              ? indoorAwake
              : st.survivors.filter((s) => s.alive);
        if (pool.length === 0) return null;
        chosen = pool[this.banterCursor % pool.length];
        this.banterCursor += 1;
      }
    } else {
      const eligible = indoorAwake.filter(
        (s) => !activeIds.has(s.id) && (this.banterSurvivorCooldowns.get(s.id) ?? 0) <= 0
      );
      if (eligible.length === 0) return null;
      chosen = matchPreferred(eligible);
      if (!chosen) {
        chosen = eligible[this.banterCursor % eligible.length];
        this.banterCursor += 1;
      }
    }

    if (!chosen) return null;

    if (force) {
      // Keep forced QA banter visible even if triggered during night sleep hours (23:00-05:00)
      if (chosen.mood === 'sleeping') {
        chosen.mood = 'happy';
        chosen.happyTimer = Math.max(chosen.happyTimer, SURVIVOR_BANTER_SPEC.durationSec);
      }
      // Prevent duplicate bubbles on the same survivor and respect maxActive
      for (let i = st.banters.length - 1; i >= 0; i--) {
        if (st.banters[i].survivorId === chosen.id) {
          st.banters.splice(i, 1);
        }
      }
      while (st.banters.length >= SURVIVOR_BANTER_SPEC.maxActive) {
        st.banters.shift();
      }
    }

    const lineBank =
      SURVIVOR_BANTER_LINES[chosen.id] ??
      (chosen.id === 'surv_amei' ? SURVIVOR_BANTER_LINES.surv_mei : undefined) ??
      SURVIVOR_BANTER_LINES.surv_chen;
    const lines = lineBank?.[trigger] ?? SURVIVOR_BANTER_LINES.surv_chen[trigger];
    const text =
      typeof customText === 'string' && customText.trim().length > 0
        ? customText.trim()
        : lines[(this.nextBanterId + this.banterCursor) % lines.length];

    const item: SurvivorBanterItem = {
      id: this.nextBanterId++,
      survivorId: chosen.id,
      survivorName: chosen.name,
      text,
      trigger,
      ttl: SURVIVOR_BANTER_SPEC.durationSec,
      duration: SURVIVOR_BANTER_SPEC.durationSec,
      x: chosen.x,
      z: chosen.z,
    };

    st.banters.push(item);
    this.banterGlobalCooldown = SURVIVOR_BANTER_SPEC.globalCooldownSec;
    this.banterSurvivorCooldowns.set(chosen.id, SURVIVOR_BANTER_SPEC.perSurvivorCooldownSec);

    this.emit({
      type: 'banter_pop',
      x: chosen.x,
      z: chosen.z,
      targetId: chosen.id,
      label: text,
    });
    return item;
  }

  private stepBanters(dt: number): void {
    const st = this.state;
    this.banterGlobalCooldown = Math.max(0, this.banterGlobalCooldown - dt);

    for (const [id, remaining] of this.banterSurvivorCooldowns.entries()) {
      const next = remaining - dt;
      if (next <= 0) {
        this.banterSurvivorCooldowns.delete(id);
      } else {
        this.banterSurvivorCooldowns.set(id, next);
      }
    }

    for (let i = st.banters.length - 1; i >= 0; i--) {
      const b = st.banters[i];
      b.ttl -= dt;
      const surv = st.survivors.find((s) => s.id === b.survivorId);
      if (b.ttl <= 0 || !surv || !surv.alive || surv.mood === 'sleeping' || surv.mood === 'down') {
        st.banters.splice(i, 1);
      } else {
        b.x = surv.x;
        b.z = surv.z;
      }
    }

    if (st.cutawayTarget > 0.5) {
      this.banterAmbientTimer -= dt;
      if (this.banterAmbientTimer <= 0) {
        this.banterAmbientTimer = SURVIVOR_BANTER_SPEC.ambientIntervalSec;
        this.maybeEmitBanter('ambient');
      }
    }
  }

  public triggerBanter(
    survivorId?: string,
    text?: string,
    trigger: SurvivorBanterTrigger = 'ambient'
  ): SurvivorBanterItem | null {
    return this.maybeEmitBanter(trigger, survivorId, true, text);
  }

  private stepBuriedCaches(dt: number): void {
    for (const c of this.state.buriedCaches) {
      if (!c.active || c.dug) continue;
      c.pulsePhase += dt * (c.discovered ? 3.2 : 1.4);
    }
  }

  private stepOnboarding(dt: number): void {
    const st = this.state;
    const ob = st.onboarding;
    if (ob.dismissed) return;

    ob.elapsedSec += dt;
    if (!ob.stepGather && st.metrics.resourcesGathered > 0) {
      ob.stepGather = true;
    }
    if (!ob.stepStoke && st.metrics.stokedCount > 0) {
      ob.stepStoke = true;
    }
    if (
      !ob.stepSurvive &&
      ob.stepGather &&
      ob.stepStoke &&
      (st.weather.hours >= 4 || st.furnace.fuel >= 65)
    ) {
      ob.stepSurvive = true;
    }

    if (ob.stepGather && ob.stepStoke && ob.stepSurvive) {
      this.onboardingCompletedTimer += dt;
      if (this.onboardingCompletedTimer >= ONBOARDING_SPEC.completeDismissDelaySec) {
        ob.dismissed = true;
      }
    }

    if (ob.elapsedSec >= ONBOARDING_SPEC.autoDismissSec) {
      ob.dismissed = true;
    }
  }

  private computeCurrentOutsideTemp(hours: number, surge: boolean, quake: boolean): number {
    const st = this.state;
    const whiteoutOffset = this.hasMutator('whiteout_marathon') ? -6.0 : 0;
    return computeOutsideTempC(
      hours,
      surge,
      quake,
      st.difficulty,
      st.endless.wave,
      (st.dailySeed?.tempOffsetC ?? 0) + whiteoutOffset,
      st.endless.iceTideActive
    );
  }

  private isInSurgeWindow(hours: number): boolean {
    for (const [startH, endH] of this.surgeSchedule) {
      if (hours >= startH && hours <= endH) return true;
    }
    if (hours > WORLD_CONFIG.targetHours) {
      const hInDay = hours % 24;
      if (this.hasMutator('whiteout_marathon')) {
        if ((hInDay >= 6 && hInDay <= 12.1) || (hInDay >= 17 && hInDay <= 23.1)) {
          return true;
        }
      } else if ((hInDay >= 7 && hInDay <= 11.5) || (hInDay >= 18 && hInDay <= 22.5)) {
        return true;
      }
    }
    return false;
  }

  private getNextSurgeSec(hours: number, surgeActive: boolean): number | null {
    if (surgeActive) return 0;
    for (const [startH] of this.surgeSchedule) {
      if (startH > hours) {
        return Math.ceil((startH - hours) * WORLD_CONFIG.secondsPerGameHour);
      }
    }
    if (this.state.endless.active || hours >= WORLD_CONFIG.targetHours) {
      const dayBase = Math.floor(hours / 24) * 24;
      const candidates = this.hasMutator('whiteout_marathon')
        ? [dayBase + 6, dayBase + 17, dayBase + 30]
        : [dayBase + 7, dayBase + 18, dayBase + 31];
      for (const c of candidates) {
        if (c > hours) {
          return Math.ceil((c - hours) * WORLD_CONFIG.secondsPerGameHour);
        }
      }
    }
    return null;
  }

  private triggerEndlessWave(): void {
    const st = this.state;
    st.endless.active = true;
    st.endless.wave += 1;
    st.endless.nextWaveHour =
      ENDLESS_WAVE_SPEC.startHour + st.endless.wave * ENDLESS_WAVE_SPEC.waveIntervalHours;
    st.endless.iceTideActive = true;
    this.iceTideRemainingSec = ENDLESS_WAVE_SPEC.iceTideDurationSec;
    st.metrics.endlessWaveReached = Math.max(st.metrics.endlessWaveReached, st.endless.wave);

    // Schedule an endless-wave icequake 10h into the new wave
    const waveQuakeHour =
      ENDLESS_WAVE_SPEC.startHour + (st.endless.wave - 1) * ENDLESS_WAVE_SPEC.waveIntervalHours + 10;
    if (!this.icequakeSchedule.includes(waveQuakeHour)) {
      this.icequakeSchedule.push(waveQuakeHour);
    }

    // Replenish all 3 far expedition landmarks
    for (const node of st.nodes) {
      if (node.farLandmark) {
        node.active = true;
        node.remaining = node.maxRemaining;
        node.respawnTimer = 0;
        node.gatherProgress = 0;
      }
    }

    // Ensure wolves remain active in endless waves
    for (const w of st.wolves) {
      if (w.behavior === 'inactive') {
        w.behavior = 'prowl';
      }
    }

    // Spawn a fresh military supply airdrop (emit event without overwriting the endless wave toast)
    const drop = st.nodes.find((n) => n.kind === 'airdrop');
    if (drop) {
      drop.active = true;
      drop.remaining = drop.maxRemaining;
      drop.gatherProgress = 0;
      drop.respawnTimer = 0;
      drop.dropProgress = 0;
      this.emit({ type: 'airdrop', x: drop.x, z: drop.z, label: drop.label });
    }

    this.emit({
      type: 'endless_wave',
      x: 0,
      z: 0,
      amount: st.endless.wave,
      label: `🌌 极夜冰潮 第${st.endless.wave}波`,
    });
    this.maybeEmitBanter('endless');
    this.addLog('🌌', `无尽极夜第 ${st.endless.wave} 波冰潮`, '远端地标与空投已刷新', 'epic');
    this.showToast(`🌌 极夜冰潮 第${st.endless.wave}波来袭！空投已投放`, 'ice', 4.8);
  }

  private stepWeather(dt: number): void {
    const st = this.state;
    const w = st.weather;
    const maxHours = st.endless.active ? 999 : WORLD_CONFIG.targetHours;
    w.hours = Math.min(maxHours, w.hours + dt / WORLD_CONFIG.secondsPerGameHour);
    w.day = Math.floor(w.hours / 24) + 1;
    w.hourOfDay = w.hours % 24;

    // Decay radar scan pulse & Polar Night Ice-Tide timer
    st.radarStation.scanPulse = Math.max(0, st.radarStation.scanPulse - dt * 0.45);
    if (st.endless.iceTideActive) {
      this.iceTideRemainingSec = Math.max(0, this.iceTideRemainingSec - dt);
      if (this.iceTideRemainingSec <= 0) {
        st.endless.iceTideActive = false;
      }
    }

    // Endless Frost 24h waves starting at Hour 72
    if (st.endless.active && w.hours >= st.endless.nextWaveHour) {
      this.triggerEndlessWave();
    }

    // Periodic dramatic blizzard surges across 72h+ arc
    const surgeWindow = this.isInSurgeWindow(w.hours);

    w.surgeActive = surgeWindow;
    if (w.surgeActive && !this.prevSurgeActive) {
      this.emit({ type: 'blizzard_surge', label: '暴雪突袭' });
      this.maybeEmitBanter('blizzard');
      if (w.day >= 2) {
        this.emit({ type: 'blizzard_thunder', x: 0, z: 0, label: '暴雪雷鸣' });
        this.thunderTimer = 16;
      }
      this.showToast('❄️ 暴雪强风突袭！留意防寒窗与炉温', 'ice', 3.4);
    }
    this.prevSurgeActive = w.surgeActive;

    if (w.surgeActive || st.endless.iceTideActive) {
      this.thunderTimer -= dt;
      if (this.thunderTimer <= 0) {
        this.thunderTimer = 16;
        this.emit({ type: 'blizzard_thunder', x: 0, z: 0, label: '暴雪雷鸣' });
      }
    }

    w.outsideTempC = this.computeCurrentOutsideTemp(w.hours, w.surgeActive, st.icequake.active);
    st.metrics.lowestOutsideTempC = Math.min(st.metrics.lowestOutsideTempC, w.outsideTempC);

    const progress = Math.min(1.25, w.hours / WORLD_CONFIG.targetHours);
    w.stormIntensity = clamp(
      0.26 +
        progress * 0.56 +
        (w.surgeActive ? 0.2 : 0) +
        (st.icequake.active ? 0.14 : 0) +
        (st.endless.iceTideActive ? 0.18 : 0),
      0,
      1
    );

    const windPower = 0.65 + w.stormIntensity * 1.15;
    w.windX = windPower * (0.86 + Math.sin(st.elapsedRealSec * 0.7) * 0.18);
    w.windZ = windPower * (0.34 + Math.cos(st.elapsedRealSec * 0.55) * 0.14);

    // Day 2 & Day 3 military airdrop triggers (shifted deterministically in Daily Seed mode)
    if (w.hours >= this.airdropDay2Hour && !this.airdropDay2Triggered) {
      this.airdropDay2Triggered = true;
      this.triggerAirdrop('🪂 第二日军用空投已落至东南雪原！');
    } else if (w.hours >= this.airdropDay3Hour && !this.airdropDay3Triggered) {
      this.airdropDay3Triggered = true;
      this.triggerAirdrop('🪂 第三日紧急空投抵达东南雪原！');
    }

    // Hour-66 Rooftop Signal Flare unlock
    if (w.hours >= FLARE_SPEC.unlockHour && !st.flare.unlocked) {
      st.flare.unlocked = true;
      if (!this.flareUnlockToasted) {
        this.flareUnlockToasted = true;
        this.showToast(
          st.endless.active
            ? '🚨 屋顶信号弹已解锁！发射可点亮极夜并获得 +450 积分！'
            : '🚨 距离救援仅剩 6 小时！发射屋顶信号弹锁定直升机！',
          'warn',
          4.6
        );
      }
    }
  }

  private stepFlare(dt: number): void {
    const fl = this.state.flare;
    if (!fl.launched) {
      fl.x = FLARE_SPEC.launchX;
      fl.y = FLARE_SPEC.launchY;
      fl.z = FLARE_SPEC.launchZ;
      fl.altitude = 0;
      fl.glowIntensity = 0;
      return;
    }

    fl.elapsedSec += dt;
    const t = clamp(fl.elapsedSec / FLARE_SPEC.flightDurationSec, 0, 1);
    const eased = 1 - Math.pow(1 - t, 2.4);
    fl.altitude = eased;
    fl.y = FLARE_SPEC.launchY + (FLARE_SPEC.peakY - FLARE_SPEC.launchY) * eased;

    const driftT = fl.elapsedSec;
    const w = this.state.weather;
    fl.x =
      FLARE_SPEC.launchX +
      w.windX * Math.min(driftT, 12) * 0.28 +
      Math.sin(driftT * 1.4) * 0.25;
    fl.z =
      FLARE_SPEC.launchZ +
      w.windZ * Math.min(driftT, 12) * 0.22 +
      Math.cos(driftT * 1.1) * 0.18;

    if (fl.elapsedSec < 1.1) {
      fl.glowIntensity = clamp(0.68 + (fl.elapsedSec / 1.1) * 0.32, 0, 1);
    } else {
      const glowAge = fl.elapsedSec - 1.1;
      const fade = clamp(1 - glowAge / FLARE_SPEC.glowDurationSec, 0, 1);
      fl.glowIntensity = Number((fade * (0.9 + 0.1 * Math.sin(driftT * 7.5))).toFixed(3));
    }
  }

  private stepSled(dt: number): void {
    const st = this.state;
    const sled = st.sled;
    if (!sled.built) return;

    const p = st.player;
    sled.cargoLoad = clamp(p.backpackCount / Math.max(1, p.backpackCapacity), 0, 1);

    if (p.insideBunker) {
      // Park neatly outside the front porch doorway so sled never clips indoors
      const parkX = 1.45;
      const parkZ = 4.55;
      const dx = parkX - sled.x;
      const dz = parkZ - sled.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.05) {
        const parkStep = Math.min(dist, Math.max(2.4, dist * 4.5) * dt);
        sled.x += (dx / dist) * parkStep;
        sled.z += (dz / dist) * parkStep;
        sled.facing = smoothAngle(sled.facing, Math.atan2(dx, dz), dt * 6);
        sled.speed = parkStep / Math.max(dt, 1e-4);
      } else {
        sled.x = parkX;
        sled.z = parkZ;
        sled.facing = smoothAngle(sled.facing, 0.28, dt * 4);
        sled.speed = 0;
      }
      sled.carvingTracks = false;
      return;
    }

    const prevX = sled.x;
    const prevZ = sled.z;
    const dx = p.x - sled.x;
    const dz = p.z - sled.z;
    const dist = Math.hypot(dx, dz);

    if (dist > SLED_SPEC.ropeLength) {
      const targetX = p.x - (dx / dist) * SLED_SPEC.ropeLength;
      const targetZ = p.z - (dz / dist) * SLED_SPEC.ropeLength;
      const pullAlpha = 1 - Math.exp(-dt * 15);
      sled.x += (targetX - sled.x) * pullAlpha;
      sled.z += (targetZ - sled.z) * pullAlpha;

      // Hard rope slack limit so tow rope never visually over-stretches
      const ndx = p.x - sled.x;
      const ndz = p.z - sled.z;
      const ndist = Math.hypot(ndx, ndz);
      const maxSlack = SLED_SPEC.ropeLength * 1.12;
      if (ndist > maxSlack) {
        sled.x = p.x - (ndx / ndist) * maxSlack;
        sled.z = p.z - (ndz / ndist) * maxSlack;
      }
      sled.facing = smoothAngle(sled.facing, Math.atan2(p.x - sled.x, p.z - sled.z), dt * 11);
    } else if (dist < 0.72) {
      const backX = -Math.sin(p.facing);
      const backZ = -Math.cos(p.facing);
      const push = (0.72 - dist) * clamp(dt * 8, 0, 1);
      sled.x += backX * push;
      sled.z += backZ * push;
    }

    if (isInsideBunker(sled.x, sled.z)) {
      sled.z = Math.max(sled.z, BUNKER_BOUNDS.doorZ + 0.68);
    }
    const clamped = this.clampToPlayRadius(sled.x, sled.z);
    sled.x = clamped.x;
    sled.z = clamped.z;
    sled.speed = Math.hypot(sled.x - prevX, sled.z - prevZ) / Math.max(dt, 1e-4);
    sled.carvingTracks = sled.speed > 0.35;
  }

  private stepVictoryBoarding(dt: number): void {
    const st = this.state;
    const b = st.boarding;
    const p = st.player;
    const living = st.survivors.filter((s) => s.alive);
    b.survivorsTotal = living.length;
    st.cutawayTarget = 0;

    if (b.heliLanded <= 0.35) {
      p.vx = 0;
      p.vz = 0;
      p.animState = 'idle';
      p.facing = smoothAngle(p.facing, Math.atan2(b.padX - p.x, b.padZ - p.z), dt * 6);
      return;
    }

    // 1. Sprint hero out through doorway to helicopter boarding circle
    const heroSlotX = b.padX - 0.92;
    const heroSlotZ = b.padZ + 0.48;
    if (!b.playerBoarded) {
      const heroInside = isInsideBunker(p.x, p.z);
      const wpX = heroInside ? BUNKER_BOUNDS.doorCenterX : heroSlotX;
      const wpZ = heroInside ? BUNKER_BOUNDS.doorZ + 0.6 : heroSlotZ;
      const dx = wpX - p.x;
      const dz = wpZ - p.z;
      const dist = Math.hypot(dx, dz);
      const speed = 5.6;
      if (dist > 0.1) {
        const stepDist = Math.min(dist, speed * dt);
        p.vx = (dx / dist) * speed;
        p.vz = (dz / dist) * speed;
        p.x += (dx / dist) * stepDist;
        p.z += (dz / dist) * stepDist;
        p.facing = smoothAngle(p.facing, Math.atan2(dx, dz), dt * 11);
        p.walkPhase += speed * dt * 2.2;
        p.animState = 'walk';
      }
      p.insideBunker = isInsideBunker(p.x, p.z);
      if (!p.insideBunker && Math.hypot(p.x - b.padX, p.z - b.padZ) <= RESCUE_LANDING.boardRadius) {
        b.playerBoarded = true;
        p.vx = 0;
        p.vz = 0;
        p.animState = 'idle';
      }
    } else {
      const dx = heroSlotX - p.x;
      const dz = heroSlotZ - p.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.06) {
        p.x += (dx / d) * Math.min(d, 2.8 * dt);
        p.z += (dz / d) * Math.min(d, 2.8 * dt);
      }
      p.vx = 0;
      p.vz = 0;
      p.animState = 'idle';
      p.insideBunker = false;
      p.walkPhase += dt * 3.0;
      p.facing = smoothAngle(p.facing, Math.atan2(b.padX - p.x, b.padZ - p.z), dt * 6);
    }

    // 2. Sprint every living survivor out through doorway (0, 3.6) onto the boarding arc
    let boardedCount = 0;
    const arcCount = Math.max(1, living.length);
    for (let idx = 0; idx < living.length; idx++) {
      const s = living[idx];
      const angle = -0.82 + (arcCount > 1 ? (idx / (arcCount - 1)) * 1.64 : 0);
      const slotX = b.padX + Math.sin(angle) * 1.28;
      const slotZ = b.padZ + Math.cos(angle) * 1.18;

      s.mood = 'happy';
      s.happyTimer = Math.max(s.happyTimer, 2.2);
      s.workActive = false;

      if (!s.boarded) {
        const inside = isInsideBunker(s.x, s.z);
        const wpX = inside ? BUNKER_BOUNDS.doorCenterX : slotX;
        const wpZ = inside ? BUNKER_BOUNDS.doorZ + 0.55 : slotZ;
        const dx = wpX - s.x;
        const dz = wpZ - s.z;
        const dist = Math.hypot(dx, dz);
        const speed = 4.6 + (idx % 2) * 0.38;
        if (dist > 0.1) {
          const stepDist = Math.min(dist, speed * dt);
          s.x += (dx / dist) * stepDist;
          s.z += (dz / dist) * stepDist;
          s.facing = smoothAngle(s.facing, Math.atan2(dx, dz), dt * 10);
          s.isMoving = true;
          s.workPhase += dt * 9;
        }
        const distToPad = Math.hypot(s.x - b.padX, s.z - b.padZ);
        if (
          !inside &&
          (distToPad <= RESCUE_LANDING.boardRadius || Math.hypot(s.x - slotX, s.z - slotZ) <= 0.35)
        ) {
          s.boarded = true;
          s.isMoving = false;
          s.facing = Math.atan2(b.padX - s.x, b.padZ - s.z);
        }
      } else {
        const dx = slotX - s.x;
        const dz = slotZ - s.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.05) {
          s.x += (dx / d) * Math.min(d, 2.8 * dt);
          s.z += (dz / d) * Math.min(d, 2.8 * dt);
        }
        s.isMoving = false;
        s.workPhase += dt * 6.5;
        s.facing = smoothAngle(s.facing, Math.atan2(b.padX - s.x, b.padZ - s.z), dt * 6);
      }

      if (s.boarded) boardedCount += 1;
    }

    b.survivorsBoarded = boardedCount;
    if (boardedCount >= 1 && !this.boardingFirstCheered) {
      this.boardingFirstCheered = true;
      this.emit({
        type: 'boarding_cheer',
        x: b.padX,
        z: b.padZ,
        amount: boardedCount,
        label: `🚁 登机中 ${boardedCount}/${living.length}`,
      });
    }
    if (living.length > 0 && boardedCount >= living.length && !this.boardingAllCheered) {
      this.boardingAllCheered = true;
      this.emit({
        type: 'boarding_cheer',
        x: b.padX,
        z: b.padZ,
        amount: boardedCount,
        label: `🎉 全员登机 ${boardedCount}/${living.length}`,
      });
    }
  }

  private triggerAirdrop(message: string): void {
    const drop = this.state.nodes.find((n) => n.kind === 'airdrop');
    if (!drop) return;
    drop.active = true;
    drop.remaining = drop.maxRemaining;
    drop.gatherProgress = 0;
    drop.respawnTimer = 0;
    drop.dropProgress = 0;
    this.emit({ type: 'airdrop', x: drop.x, z: drop.z, label: drop.label });
    this.showToast(message, 'good', 4.0);
  }

  private syncFurnaceOutputs(): void {
    const st = this.state;
    const lv = st.facilities.furnace;
    const f = st.furnace;
    if (f.fuel > 0.01) {
      const baseHeat = (0.3 + 0.7 * (f.fuel / 100)) * (1 + (lv - 1) * 0.16);
      f.heatOutput = clamp(baseHeat + f.stokeFlare * 0.14, 0, 1);
    } else {
      f.heatOutput = 0;
    }
    f.meltRadius = 4.8 + f.heatOutput * (5.2 + lv * 1.9);
  }

  private stepFurnaceAndIndoorTemp(dt: number): void {
    const st = this.state;
    const lv = st.facilities.furnace;
    const wallsLv = st.facilities.walls;
    const day = Math.min(st.weather.day, 6);
    const fuelBurnMult = DIFFICULTY_PROFILES[st.difficulty].fuelBurnMult;

    const burnRate =
      ((0.95 +
        (day - 1) * 0.36 +
        (st.weather.surgeActive ? 0.14 : 0) +
        (st.endless.iceTideActive ? 0.16 : 0) +
        st.endless.wave * 0.4) /
        (1 + (lv - 1) * 0.2)) *
      fuelBurnMult;
    st.furnace.fuel = Math.max(0, st.furnace.fuel - burnRate * dt);
    st.furnace.stokeFlare = Math.max(0, st.furnace.stokeFlare - dt * 1.45);
    this.syncFurnaceOutputs();

    const brokenCount = st.windows.filter((w) => w.broken).length;
    const insulationBonus = wallsLv * 4.5;
    const wallRetention = 1 + (wallsLv - 1) * 0.22;
    const quakeIndoorLeak = st.icequake.active ? (wallsLv >= 4 ? 1.0 : 3.5) : 0;
    const heatBoost = st.furnace.heatOutput * (54 + (lv - 1) * 16.5) * wallRetention;
    const targetInside = clamp(
      st.weather.outsideTempC + insulationBonus + heatBoost - brokenCount * 12.5 - quakeIndoorLeak,
      st.weather.outsideTempC,
      27.0
    );

    const rate = 1 - Math.exp(-dt * 0.75);
    st.weather.insideTempC = Number(
      (st.weather.insideTempC + (targetInside - st.weather.insideTempC) * rate).toFixed(1)
    );
  }

  private stepBraziers(dt: number): void {
    const st = this.state;
    const day = Math.min(st.weather.day, 6);
    const fuelBurnMult = DIFFICULTY_PROFILES[st.difficulty].fuelBurnMult;
    const burnRate =
      (0.65 + (day - 1) * 0.22 + (st.weather.surgeActive ? 0.12 : 0)) * fuelBurnMult;
    const furnaceLv4Trickle =
      st.facilities.furnace >= 4 && st.furnace.heatOutput > 0.25 ? 0.85 : 0;

    for (const b of st.braziers) {
      if (!b.built) continue;
      b.fuel = clamp(b.fuel + (furnaceLv4Trickle - burnRate) * dt, 0, 100);
      if (b.fuel > 0.05) {
        b.heatOutput = clamp(0.28 + 0.72 * (b.fuel / 100), 0, 1);
        b.meltRadius = 1.9 + b.heatOutput * (BRAZIER_SPEC.maxMeltRadius - 1.9);
      } else {
        b.heatOutput = 0;
        b.meltRadius = 0;
      }
    }
  }

  private stepWindows(dt: number): void {
    const st = this.state;
    const wallsLv = st.facilities.walls;
    const hazardRateMult = DIFFICULTY_PROFILES[st.difficulty].hazardRateMult;
    const wallFactor =
      wallsLv === 1 ? 1.0 : wallsLv === 2 ? 0.62 : wallsLv === 3 ? 0.38 : 0.2;
    const pressure =
      (1 +
        (Math.min(st.weather.day, 6) - 1) * 0.35 +
        (st.weather.surgeActive ? 0.55 : 0) +
        (st.icequake.active ? 0.45 : 0) +
        (st.endless.iceTideActive ? 0.35 : 0)) *
      wallFactor *
      hazardRateMult;

    this.breachCooldown -= dt * pressure;
    if (this.breachCooldown <= 0) {
      const intact = st.windows.filter((w) => !w.broken);
      const maxSimultaneous = st.weather.day === 1 ? 1 : 2;
      const brokenCount = st.windows.length - intact.length;

      if (intact.length > 0 && brokenCount < maxSimultaneous) {
        const pick = intact[Math.floor(this.rng() * intact.length)];
        this.damageWindow(pick);
      }
      this.breachCooldown = (23 + (wallsLv - 1) * 6.5) / Math.max(0.85, hazardRateMult * 0.92);
    }
  }

  private damageWindow(win: WindowState): void {
    win.integrity = 18;
    win.broken = true;
    this.emit({
      type: 'window_crack',
      x: win.x,
      z: win.z,
      targetId: win.id,
      label: win.label,
    });
    this.showToast(`💥 ${win.label} 被暴雪震裂！寒风灌入`, 'warn', 3.4);
  }

  private isOnOpenIceCrack(x: number, z: number): boolean {
    if (!this.state.icequake.active && this.state.icequake.intensity < 0.35) return false;
    for (const c of this.state.icequake.cracks) {
      if (c.intensity < 0.35) continue;
      if (distToCrackSegment(x, z, c) < 0.95) {
        return true;
      }
    }
    return false;
  }

  private stepIcequake(dt: number): void {
    const st = this.state;
    const iq = st.icequake;
    const hours = st.weather.hours;

    // Check scheduled triggers & countdown warning
    let nextUpcomingSec: number | null = null;
    for (const h of this.icequakeSchedule) {
      if (this.icequakeTriggered.has(h)) continue;
      if (hours >= h) {
        this.icequakeTriggered.add(h);
        this.triggerIcequake(16);
      } else {
        const secLeft = (h - hours) * WORLD_CONFIG.secondsPerGameHour;
        if (nextUpcomingSec === null || secLeft < nextUpcomingSec) {
          nextUpcomingSec = secLeft;
        }
      }
    }

    if (iq.active) {
      iq.remainingSec = Math.max(0, iq.remainingSec - dt);
      iq.warningSec = null;
      const targetIntensity = iq.remainingSec < 2.5 ? iq.remainingSec / 2.5 : 1.0;
      iq.intensity += (targetIntensity - iq.intensity) * clamp(dt * 3.5, 0, 1);
      for (let i = 0; i < iq.cracks.length; i++) {
        const c = iq.cracks[i];
        const stagger = clamp((16 - iq.remainingSec - i * 0.45) * 1.4, 0, 1);
        const cTarget = iq.remainingSec < 2.5 ? iq.remainingSec / 2.5 : stagger;
        c.intensity += (cTarget - c.intensity) * clamp(dt * 4.0, 0, 1);
      }
      if (iq.remainingSec <= 0) {
        iq.active = false;
        if (st.survivors.length > 0 && st.survivors.every((s) => s.alive)) {
          st.metrics.icequakesSurvived += 1;
          this.addLog('⚡', '抵御极地冰震冷锋', '全员平安渡过冰缝裂潮', 'ice');
        } else {
          this.addLog('⚡', '抵御极地冰震冷锋', '寒潮震裂渐息', 'warn');
        }
      }
    } else {
      iq.warningSec =
        nextUpcomingSec !== null && nextUpcomingSec <= 12 ? Math.ceil(nextUpcomingSec) : null;
      iq.intensity = Math.max(0, iq.intensity - dt * 0.85);
      for (const c of iq.cracks) {
        c.intensity = Math.max(0, c.intensity - dt * 0.85);
      }
    }
  }

  private triggerIcequake(durationSec = 16): void {
    const iq = this.state.icequake;
    iq.active = true;
    iq.remainingSec = durationSec;
    iq.warningSec = null;
    iq.intensity = Math.max(iq.intensity, 0.4);
    this.emit({
      type: 'icequake_start',
      x: 0,
      z: 0,
      label: '⚡ 暴雪冰震冷锋',
    });
    this.showToast('⚡ 冰震冷锋来袭！雪面裂开冰缝，室外骤降 -7.5°C！', 'ice', 4.2);
  }

  private stepDistress(dt: number): void {
    const st = this.state;
    const p = st.player;

    for (const d of st.distress) {
      if (d.status === 'inactive' && st.weather.hours >= d.triggerHour) {
        this.activateDistress(d);
      }

      if (d.status === 'waiting') {
        d.walkPhase += dt * 1.9;
        d.facing = smoothAngle(d.facing, Math.atan2(p.x - d.x, p.z - d.z), dt * 5);
        const distToHero = Math.hypot(p.x - d.x, p.z - d.z);
        if (distToHero <= 2.6) {
          d.status = 'following';
          d.flareActive = false;
          if (st.radioChoice?.id === `sos_${d.id}`) {
            st.radioChoice = null;
          }
          this.emit({
            type: 'survivor_escort',
            x: d.x,
            z: d.z,
            targetId: d.id,
            label: `护送 ${d.name}`,
          });
          this.showToast(`🤝 已接应 ${d.name}！请带回避难所大门`, 'good', 3.4);
        }
      } else if (d.status === 'following') {
        const dx = p.x - d.x;
        const dz = p.z - d.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 1.3) {
          const speed = Math.min(6.2, 4.4 + (dist - 1.3) * 1.45);
          const stepDist = Math.min(dist - 1.25, speed * dt);
          d.x += (dx / dist) * stepDist;
          d.z += (dz / dist) * stepDist;
          d.facing = smoothAngle(d.facing, Math.atan2(dx, dz), dt * 10);
          d.walkPhase += speed * dt * 2.1;
        }

        const nearDoor = Math.hypot(d.x, d.z - 2.6) < 2.2;
        const heroInsideNear =
          p.insideBunker && Math.hypot(d.x, d.z - BUNKER_BOUNDS.doorZ) < 3.5;
        if (nearDoor || heroInsideNear) {
          this.completeRescueSurvivor(d);
        }
      }
    }
  }

  private activateDistress(d: DistressSurvivorState): void {
    const st = this.state;
    d.status = 'waiting';
    d.flareActive = true;
    d.x = d.spawnX;
    d.z = d.spawnZ;

    this.emit({
      type: 'distress_signal',
      x: d.x,
      z: d.z,
      targetId: d.id,
      label: `🆘 ${d.name} 求救`,
    });
    this.showToast(`🆘 收到雪原求救：${d.name}（${d.role}）释放了橙色信号弹！`, 'warm', 4.2);

    st.radioChoice = {
      id: `sos_${d.id}`,
      title: `📡 无线电求救 · ${d.name}`,
      body: `${d.name}（${d.role}）被困雪原。亲自接回可加入分工，或投送食物换取煤炭与药品。`,
      options: [
        {
          id: `rescue:${d.id}`,
          label: '🆘 锁定信标营救',
          desc: '前往雪原护送回棚',
          costText: '免费',
          enabled: true,
        },
        {
          id: `trade:${d.id}`,
          label: '📦 投送2食物换物资',
          desc: '立即获得 🪨+4 💊+1',
          costText: '🥫2',
          enabled: st.stockpile.food >= 2,
        },
      ],
      ttl: 42,
    };
  }

  private completeRescueSurvivor(d: DistressSurvivorState): void {
    const st = this.state;
    d.status = 'rescued';
    d.flareActive = false;

    const bp = RESCUABLE_SURVIVOR_BLUEPRINTS.find((b) => b.distressId === d.id);
    if (!st.survivors.some((s) => s.id === d.survivorId)) {
      const homeX = bp?.homeX ?? -1.55;
      const homeZ = bp?.homeZ ?? -2.25;
      st.survivors.push({
        id: d.survivorId,
        name: d.name,
        role: d.role,
        homeX,
        homeZ,
        x: 0,
        z: 2.2,
        targetX: homeX,
        targetZ: homeZ,
        facing: Math.PI,
        health: 86,
        hunger: 74,
        warmth: 78,
        sick: false,
        alive: true,
        mood: 'happy',
        job: d.defaultJob,
        isMoving: true,
        workActive: false,
        workPhase: 0,
        workCooldown: 2.0,
        happyTimer: 3.5,
        coatColor: d.coatColor,
        joinedHour: Math.round(st.weather.hours),
        boarded: false,
      });
    }

    st.metrics.survivorsRescued += 1;
    if (st.radioChoice?.id === `sos_${d.id}`) {
      st.radioChoice = null;
    }

    const jobMeta = SURVIVOR_JOB_META[d.defaultJob];
    this.emit({
      type: 'survivor_rescued',
      x: 0,
      z: 2.1,
      targetId: d.survivorId,
      label: `🎉 ${d.name} 加入避难所`,
    });
    this.maybeEmitBanter('rescue', d.survivorId);
    this.addLog('🆘', `成功营救 ${d.name}`, '加入避难所分工', 'good');
    this.showToast(
      `🎉 成功营救 ${d.name}！已分配默认岗位 ${jobMeta.icon}${jobMeta.label}`,
      'good',
      4.0
    );
  }

  private stepRadio(dt: number): void {
    const st = this.state;
    if (st.radioChoice) {
      st.radioChoice.ttl -= dt;
      // Keep trade button affordability live
      for (const opt of st.radioChoice.options) {
        if (opt.id.startsWith('trade:')) {
          opt.enabled = st.stockpile.food >= 2;
        }
      }
      if (st.radioChoice.ttl <= 0) {
        st.radioChoice = null;
      }
    }

    this.updateRadioIntel();

    if (st.facilities.radioTower) {
      this.radioPulseTimer -= dt;
      if (this.radioPulseTimer <= 0) {
        this.radioPulseTimer = 14;
        this.emit({ type: 'radio_pulse', x: 0, z: -1.8 });
      }
    }
  }

  private updateRadioIntel(): void {
    const st = this.state;
    const hours = st.weather.hours;

    let nextColdFrontSec: number | null = null;
    if (st.icequake.active) {
      nextColdFrontSec = 0;
    } else {
      for (const h of this.icequakeSchedule) {
        if (!this.icequakeTriggered.has(h) && h > hours) {
          nextColdFrontSec = Math.ceil((h - hours) * WORLD_CONFIG.secondsPerGameHour);
          break;
        }
      }
    }

    let nextAirdropSec: number | null = null;
    if (!this.airdropDay2Triggered && hours < this.airdropDay2Hour) {
      nextAirdropSec = Math.ceil((this.airdropDay2Hour - hours) * WORLD_CONFIG.secondsPerGameHour);
    } else if (!this.airdropDay3Triggered && hours < this.airdropDay3Hour) {
      nextAirdropSec = Math.ceil((this.airdropDay3Hour - hours) * WORLD_CONFIG.secondsPerGameHour);
    } else if (st.endless.active && st.endless.nextWaveHour > hours) {
      nextAirdropSec = Math.ceil(
        (st.endless.nextWaveHour - hours) * WORLD_CONFIG.secondsPerGameHour
      );
    }

    const nextSurgeSec = this.getNextSurgeSec(hours, st.weather.surgeActive);

    st.radioIntel = {
      nextColdFrontSec,
      nextAirdropSec,
      nextSurgeSec,
      activeDistressCount: st.distress.filter(
        (d) => d.status === 'waiting' || d.status === 'following'
      ).length,
      activeWolvesCount: st.wolves.filter((w) => w.behavior !== 'inactive').length,
    };

    if (st.radarStation.calibrated && hours <= st.radarStation.forecastUntilHour) {
      st.radarStation.forecastSurgeSec = nextSurgeSec;
      st.radarStation.forecastIcequakeSec = nextColdFrontSec;
      st.radarStation.forecastAirdropSec = nextAirdropSec;
    } else {
      st.radarStation.forecastSurgeSec = null;
      st.radarStation.forecastIcequakeSec = null;
      st.radarStation.forecastAirdropSec = null;
    }
  }

  private isInHeatZoneForWolf(x: number, z: number): boolean {
    const st = this.state;
    if (
      st.furnace.heatOutput > 0.15 &&
      Math.hypot(x - BUNKER_BOUNDS.furnaceX, z - BUNKER_BOUNDS.furnaceZ) <
        st.furnace.meltRadius + 1.8
    ) {
      return true;
    }
    for (const b of st.braziers) {
      if (
        b.built &&
        b.heatOutput > 0.15 &&
        Math.hypot(x - b.x, z - b.z) < BRAZIER_SPEC.wolfRepelRadius
      ) {
        return true;
      }
    }
    return false;
  }

  private stepWolves(dt: number): void {
    const st = this.state;
    const p = st.player;
    this.wolfBiteCooldown = Math.max(0, this.wolfBiteCooldown - dt);

    const wolfFrenzy = this.hasMutator('wolfpack_frenzy');
    const wolfWave1Hour = wolfFrenzy ? 12 : 34;
    const wolfWave2Hour = wolfFrenzy ? 30 : 50;
    const wolfFleeMult = this.getWolfFleeMult();

    // Day 2 night (or Day 1 Hour 12 under Wolfpack Frenzy): activate 2 wolves
    if (st.weather.hours >= wolfWave1Hour && !this.wolvesDay2Triggered) {
      this.wolvesDay2Triggered = true;
      for (let i = 0; i < Math.min(2, st.wolves.length); i++) {
        if (st.wolves[i].behavior === 'inactive') {
          st.wolves[i].behavior = 'prowl';
        }
      }
      this.emit({ type: 'wolf_howl', x: st.wolves[0]?.x ?? -14, z: st.wolves[0]?.z ?? 2 });
      this.showToast('🐺 夜幕降临，雪原出现极地雪狼！靠近暖炉可驱离', 'warn', 3.8);
    }

    // Day 3 (or Day 2 Hour 6 under Wolfpack Frenzy): activate all 3 wolves
    if (st.weather.hours >= wolfWave2Hour && !this.wolvesDay3Triggered) {
      this.wolvesDay3Triggered = true;
      for (const w of st.wolves) {
        if (w.behavior === 'inactive') {
          w.behavior = 'prowl';
        }
      }
      this.emit({ type: 'wolf_howl', x: st.wolves[2]?.x ?? 4, z: st.wolves[2]?.z ?? -14 });
    }

    const playerInHeat =
      p.insideBunker ||
      p.inBrazierWarmth ||
      (st.furnace.heatOutput > 0.15 &&
        Math.hypot(p.x - BUNKER_BOUNDS.furnaceX, p.z - BUNKER_BOUNDS.furnaceZ) <=
          st.furnace.meltRadius);

    const wolfAggression =
      (st.dailySeed?.wolfAggressionMult ?? 1.0) * (st.difficulty === 'extreme' ? 1.12 : 1.0);
    const dogDeterrence = st.sledDogAdopted ? 0.55 : 1.0;
    const frenzySpeedMult = wolfFrenzy ? 1.08 : 1.0;
    const stalkTriggerDist = 11.0 * clamp(wolfAggression, 0.85, 1.3) * dogDeterrence;
    const stalkSpeed =
      3.85 * clamp(wolfAggression, 0.88, 1.25) * (st.sledDogAdopted ? 0.82 : 1.0) * frenzySpeedMult;
    const prowlSpeed = 2.65 * clamp(wolfAggression, 0.9, 1.2) * frenzySpeedMult;

    for (let i = 0; i < st.wolves.length; i++) {
      const w = st.wolves[i];
      if (w.behavior === 'inactive') continue;

      // Auto heat-zone repel
      if (w.behavior !== 'flee' && this.isInHeatZoneForWolf(w.x, w.z)) {
        w.behavior = 'flee';
        w.fleeTimer = 8.0 * wolfFleeMult;
        w.alertLevel = 0;
      }

      const distToPlayer = Math.hypot(p.x - w.x, p.z - w.z);
      let moveSpeed = 0;

      if (w.behavior === 'flee') {
        w.fleeTimer -= dt;
        w.alertLevel = Math.max(0, w.alertLevel - dt * 2.5);
        // Run away from player & bunker center toward outer perimeter
        const awayX = w.x - p.x * 0.4;
        const awayZ = w.z - p.z * 0.4;
        const awayMag = Math.hypot(awayX, awayZ) || 1;
        const tx = (awayX / awayMag) * 20.5;
        const tz = (awayZ / awayMag) * 20.5;
        const dx = tx - w.x;
        const dz = tz - w.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.3) {
          moveSpeed = 6.4;
          w.x += (dx / d) * moveSpeed * dt;
          w.z += (dz / d) * moveSpeed * dt;
          w.facing = smoothAngle(w.facing, Math.atan2(dx, dz), dt * 9);
        }
        if (w.fleeTimer <= 0) {
          w.behavior = 'prowl';
        }
      } else if (w.behavior === 'prowl') {
        w.alertLevel = Math.max(0, w.alertLevel - dt * 1.4);
        const orbitAngle = st.elapsedRealSec * (0.28 + i * 0.06) + i * 2.1;
        let tx = w.homeX + Math.cos(orbitAngle) * 3.8;
        let tz = w.homeZ + Math.sin(orbitAngle) * 3.8;
        const r = Math.hypot(tx, tz);
        if (r < 11.5) {
          const s = 11.5 / Math.max(0.1, r);
          tx *= s;
          tz *= s;
        }
        const dx = tx - w.x;
        const dz = tz - w.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.2) {
          moveSpeed = prowlSpeed;
          w.x += (dx / d) * moveSpeed * dt;
          w.z += (dz / d) * moveSpeed * dt;
          w.facing = smoothAngle(w.facing, Math.atan2(dx, dz), dt * 6);
        }

        if (!playerInHeat && distToPlayer < stalkTriggerDist) {
          w.behavior = 'stalk';
        }
      } else if (w.behavior === 'stalk') {
        if (playerInHeat || distToPlayer > stalkTriggerDist + 3.5) {
          w.behavior = 'prowl';
        } else {
          w.alertLevel = Math.min(1, w.alertLevel + dt * 1.25);
          const dx = p.x - w.x;
          const dz = p.z - w.z;
          const d = Math.hypot(dx, dz);
          if (d > 0.15) {
            moveSpeed = stalkSpeed;
            w.x += (dx / d) * moveSpeed * dt;
            w.z += (dz / d) * moveSpeed * dt;
            w.facing = smoothAngle(w.facing, Math.atan2(dx, dz), dt * 8);
          }

          if (d < 1.35 && this.wolfBiteCooldown <= 0) {
            const biteDamage = Math.round(10 * clamp(wolfAggression, 0.9, 1.25));
            p.bodyWarmth = Math.max(0, p.bodyWarmth - biteDamage);
            this.wolfBiteCooldown = st.sledDogAdopted ? 4.8 : 2.6;
            w.behavior = 'flee';
            w.fleeTimer = (st.sledDogAdopted ? 9.5 : 6.0) * wolfFleeMult;
            w.alertLevel = 0;
            this.emit({
              type: 'wolf_bite',
              x: p.x,
              z: p.z,
              targetId: w.id,
              label: `雪狼扑咬 -${biteDamage}体温`,
            });
            this.showToast('🐺 被雪狼咬伤失温！快用火把驱离或退入暖圈', 'warn', 3.0);
          }
        }
      }

      const clamped = this.clampToPlayRadius(w.x, w.z);
      w.x = clamped.x;
      w.z = clamped.z;
      w.runPhase += moveSpeed * dt * 2.2;
    }
  }

  private stepSledDog(dt: number): void {
    const st = this.state;
    const dog = st.sledDog;
    if (!dog.adopted) {
      dog.behavior = 'inactive';
      return;
    }

    const p = st.player;
    dog.barkCooldown = Math.max(0, dog.barkCooldown - dt);
    dog.barkPulse = Math.max(0, dog.barkPulse - dt / 1.4);
    dog.petCooldown = Math.max(0, dog.petCooldown - dt);
    dog.petJoyTimer = Math.max(0, dog.petJoyTimer - dt);
    if (dog.barkPulse <= 0.08) {
      dog.targetWolfId = null;
    }

    // 1. Victory boarding celebration
    if (st.mode === 'victory') {
      dog.behavior = 'boarding_celebrate';
      dog.targetCacheId = null;
      const targetX = RESCUE_LANDING.padX - 1.35;
      const targetZ = RESCUE_LANDING.padZ - 1.1;
      const dogInside = isInsideBunker(dog.x, dog.z);
      const wpX = dogInside ? BUNKER_BOUNDS.doorCenterX : targetX;
      const wpZ = dogInside ? BUNKER_BOUNDS.doorZ + 0.65 : targetZ;
      const dx = wpX - dog.x;
      const dz = wpZ - dog.z;
      const dist = Math.hypot(dx, dz);
      const speed = SLED_DOG_SPEC.runSpeed * 1.06;
      if (dist > 0.14) {
        const stepDist = Math.min(dist, speed * dt);
        dog.x += (dx / dist) * stepDist;
        dog.z += (dz / dist) * stepDist;
        dog.facing = smoothAngle(dog.facing, Math.atan2(dx, dz), dt * 11);
        dog.animPhase += speed * dt * 2.8;
      } else {
        dog.facing = smoothAngle(
          dog.facing,
          Math.atan2(RESCUE_LANDING.padX - dog.x, RESCUE_LANDING.padZ - dog.z),
          dt * 7
        );
        dog.animPhase += dt * 9.5;
        if (!this.dogVictoryBarked) {
          this.dogVictoryBarked = true;
          dog.barkPulse = 1.0;
          this.emit({
            type: 'dog_bark',
            x: dog.x,
            z: dog.z,
            label: `🐾 ${SLED_DOG_SPEC.name}欢呼登机`,
          });
        }
      }
      dog.insideBunker = false;
      this.dogNapEmitted = false;
      return;
    }

    // 1b. Joyful 360° petting spin (works both indoors and outdoors)
    if (dog.petJoyTimer > 0) {
      dog.behavior = 'pet_joy';
      dog.targetCacheId = null;
      dog.facing = (dog.facing + dt * 7.8) % (Math.PI * 2);
      dog.animPhase += dt * 11.5;
      dog.insideBunker = isInsideBunker(dog.x, dog.z);
      return;
    }

    // 2. Indoors hearth nap when player is inside bunker
    if (p.insideBunker) {
      dog.behavior = 'hearth_nap';
      dog.targetCacheId = null;
      const dogInside = isInsideBunker(dog.x, dog.z);
      let wpX: number = SLED_DOG_SPEC.hearthNapX;
      let wpZ: number = SLED_DOG_SPEC.hearthNapZ;

      if (!dogInside) {
        if (dog.z < BUNKER_BOUNDS.minZ) {
          wpX = dog.x >= 0 ? BUNKER_BOUNDS.maxX + 1.0 : BUNKER_BOUNDS.minX - 1.0;
          wpZ = BUNKER_BOUNDS.minZ - 0.8;
        } else if (
          dog.z < BUNKER_BOUNDS.doorZ + 0.25 &&
          Math.abs(dog.x) > BUNKER_BOUNDS.doorHalfWidth * 0.9
        ) {
          wpX = dog.x >= 0 ? BUNKER_BOUNDS.maxX + 1.0 : BUNKER_BOUNDS.minX - 1.0;
          wpZ = BUNKER_BOUNDS.doorZ + 0.95;
        } else {
          wpX = BUNKER_BOUNDS.doorCenterX;
          wpZ = BUNKER_BOUNDS.doorZ - 0.55;
        }
      }

      const dx = wpX - dog.x;
      const dz = wpZ - dog.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.14) {
        const speed = dogInside ? 3.9 : SLED_DOG_SPEC.runSpeed * 0.92;
        const stepDist = Math.min(dist, speed * dt);
        dog.x += (dx / dist) * stepDist;
        dog.z += (dz / dist) * stepDist;
        dog.facing = smoothAngle(dog.facing, Math.atan2(dx, dz), dt * 10);
        dog.animPhase += speed * dt * 2.2;
      } else if (dogInside) {
        dog.x = SLED_DOG_SPEC.hearthNapX;
        dog.z = SLED_DOG_SPEC.hearthNapZ;
        const hearthAngle = Math.atan2(
          BUNKER_BOUNDS.furnaceX - dog.x,
          BUNKER_BOUNDS.furnaceZ - dog.z
        );
        dog.facing = smoothAngle(dog.facing, hearthAngle, dt * 6);
        dog.animPhase += dt * 1.45;
        if (!this.dogNapEmitted) {
          this.dogNapEmitted = true;
          this.emit({
            type: 'dog_nap',
            x: dog.x,
            z: dog.z,
            label: `🐾 ${SLED_DOG_SPEC.name}烤火小憩`,
          });
        }
      }
      dog.insideBunker = isInsideBunker(dog.x, dog.z);
      return;
    }

    this.dogNapEmitted = false;

    // 3. Outdoors frost wolf threat detection & loyal bark deterrence
    let threatWolf: WolfState | null = null;
    let bestThreatDist = Infinity;
    for (const w of st.wolves) {
      if (w.behavior !== 'prowl' && w.behavior !== 'stalk') continue;
      const dPlayer = Math.hypot(w.x - p.x, w.z - p.z);
      const dDog = Math.hypot(w.x - dog.x, w.z - dog.z);
      const minD = Math.min(dPlayer, dDog);
      if (minD <= SLED_DOG_SPEC.barkRadius && minD < bestThreatDist) {
        threatWolf = w;
        bestThreatDist = minD;
      }
    }

    if (threatWolf && dog.barkCooldown <= 0) {
      dog.behavior = 'bark_wolf';
      dog.targetWolfId = threatWolf.id;
      dog.targetCacheId = null;
      dog.barkPulse = 1.0;
      dog.barkCooldown = SLED_DOG_SPEC.barkCooldownSec;

      threatWolf.behavior = 'flee';
      threatWolf.fleeTimer = 9.5 * this.getWolfFleeMult();
      threatWolf.alertLevel = 0;

      st.metrics.wolvesRepelled += 1;
      dog.wolvesDeterred += 1;

      const wdx = threatWolf.x - dog.x;
      const wdz = threatWolf.z - dog.z;
      const wDist = Math.hypot(wdx, wdz) || 1;
      const lunge = Math.min(1.15, wDist * 0.28);
      if (!isInsideBunker(dog.x, dog.z)) {
        const nextX = dog.x + (wdx / wDist) * lunge;
        const nextZ = dog.z + (wdz / wDist) * lunge;
        if (!isInsideBunker(nextX, nextZ)) {
          const clamped = this.clampToPlayRadius(nextX, nextZ);
          dog.x = clamped.x;
          dog.z = clamped.z;
        }
      }
      dog.facing = Math.atan2(wdx, wdz);
      dog.insideBunker = isInsideBunker(dog.x, dog.z);
      dog.animPhase += dt * 11;

      this.emit({
        type: 'dog_bark',
        x: dog.x,
        z: dog.z,
        targetId: threatWolf.id,
        label: `🐾 ${SLED_DOG_SPEC.name}驱狼`,
      });
      this.showToast(`🐾 ${SLED_DOG_SPEC.name}冲前狂吠！震慑驱离了靠近的雪狼`, 'warm', 3.2);
      if (dog.wolvesDeterred === 1 || st.weather.hours - this.lastDogWolfLogHour >= 2.0) {
        this.lastDogWolfLogHour = st.weather.hours;
        this.addLog(
          '🐾',
          `${SLED_DOG_SPEC.name}冲前狂吠驱离雪狼`,
          `护卫主人 · 累计驱狼 ${dog.wolvesDeterred} 次`,
          'warm'
        );
      }
      return;
    }

    if (dog.barkPulse > 0.08 && dog.targetWolfId) {
      dog.behavior = 'bark_wolf';
      dog.targetCacheId = null;
      const tw = st.wolves.find((w) => w.id === dog.targetWolfId);
      if (tw) {
        const wdx = tw.x - dog.x;
        const wdz = tw.z - dog.z;
        if (Math.hypot(wdx, wdz) > 0.1) {
          dog.facing = smoothAngle(dog.facing, Math.atan2(wdx, wdz), dt * 12);
        }
      }
      dog.animPhase += dt * 9.0;
      dog.insideBunker = isInsideBunker(dog.x, dog.z);
      return;
    }

    // 3b. Outdoors snowfield buried supply cache sniffing & pawing
    let sniffCache: BuriedCacheState | null = null;
    let bestCacheDist = Infinity;
    for (const cache of st.buriedCaches) {
      if (!cache.active || cache.dug) continue;
      const dPlayer = Math.hypot(cache.x - p.x, cache.z - p.z);
      const dDog = Math.hypot(cache.x - dog.x, cache.z - dog.z);
      const minD = Math.min(dPlayer, dDog);
      if (minD <= SLED_DOG_SPEC.sniffRadius) {
        if (!cache.discovered) {
          cache.discovered = true;
          dog.cachesFound += 1;
          this.emit({
            type: 'cache_sniff',
            x: cache.x,
            z: cache.z,
            targetId: cache.id,
            label: cache.label,
          });
          this.showToast('🐾 风雪在雪下嗅到了掩埋补给！靠近即可挖出', 'warm', 3.6);
          this.addLog('🐾', `风雪嗅到${cache.label}`, '雪下藏有极地高价值补给', 'warm');
        }
      }
      if (cache.discovered && dPlayer <= 11.5 && dPlayer < bestCacheDist) {
        sniffCache = cache;
        bestCacheDist = dPlayer;
      }
    }

    if (sniffCache) {
      dog.behavior = 'sniff_cache';
      dog.targetCacheId = sniffCache.id;
      const dogInsideCache = isInsideBunker(dog.x, dog.z);
      if (dogInsideCache) {
        const dx = BUNKER_BOUNDS.doorCenterX - dog.x;
        const dz = BUNKER_BOUNDS.doorZ + 0.85 - dog.z;
        const dist = Math.hypot(dx, dz) || 1;
        const stepDist = Math.min(dist, SLED_DOG_SPEC.runSpeed * dt);
        dog.x += (dx / dist) * stepDist;
        dog.z += (dz / dist) * stepDist;
        dog.facing = smoothAngle(dog.facing, Math.atan2(dx, dz), dt * 10);
        dog.animPhase += stepDist * 2.6;
      } else {
        const cdx = sniffCache.x - dog.x;
        const cdz = sniffCache.z - dog.z;
        const cDist = Math.hypot(cdx, cdz);
        const edgeOffset = 1.05;
        if (cDist > edgeOffset + 0.12) {
          const desiredSpeed = clamp((cDist - edgeOffset) * 3.8, 2.4, SLED_DOG_SPEC.runSpeed);
          const stepDist = Math.min(cDist - edgeOffset, desiredSpeed * dt);
          const nx = dog.x + (cdx / cDist) * stepDist;
          let nz = dog.z + (cdz / cDist) * stepDist;
          if (isInsideBunker(nx, nz)) {
            nz = Math.max(nz, BUNKER_BOUNDS.doorZ + 0.55);
          }
          const clamped = this.clampToPlayRadius(nx, nz);
          const moved = Math.hypot(clamped.x - dog.x, clamped.z - dog.z);
          dog.x = clamped.x;
          dog.z = clamped.z;
          dog.facing = smoothAngle(dog.facing, Math.atan2(cdx, cdz), dt * 10);
          dog.animPhase += Math.max(moved * 2.8, dt * 2.2);
        } else {
          // Enthusiastically pawing at the snow mound edge
          dog.facing = smoothAngle(dog.facing, Math.atan2(cdx, cdz), dt * 8);
          dog.animPhase += dt * 10.5;
        }
      }
      dog.insideBunker = isInsideBunker(dog.x, dog.z);
      return;
    }

    // 4. Outdoors playful flank follow (never collides with hero or towed sled)
    dog.behavior = 'follow';
    dog.targetCacheId = null;
    const dogInside = isInsideBunker(dog.x, dog.z);
    let targetX: number;
    let targetZ: number;
    if (dogInside) {
      targetX = BUNKER_BOUNDS.doorCenterX;
      targetZ = BUNKER_BOUNDS.doorZ + 0.85;
    } else {
      const fwdX = Math.sin(p.facing);
      const fwdZ = Math.cos(p.facing);
      const rightX = fwdZ;
      const rightZ = -fwdX;
      const flankBack = SLED_DOG_SPEC.followDist * 0.55;
      const flankSide = SLED_DOG_SPEC.followDist * 0.9;
      targetX = p.x - fwdX * flankBack + rightX * flankSide;
      targetZ = p.z - fwdZ * flankBack + rightZ * flankSide;
      if (isInsideBunker(targetX, targetZ)) {
        targetZ = BUNKER_BOUNDS.doorZ + 0.95;
      }
      const clampedTarget = this.clampToPlayRadius(targetX, targetZ);
      targetX = clampedTarget.x;
      targetZ = clampedTarget.z;
    }

    const dx = targetX - dog.x;
    const dz = targetZ - dog.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.24) {
      const desiredSpeed = clamp(dist * 3.4, 2.2, SLED_DOG_SPEC.runSpeed);
      const stepDist = Math.min(dist, desiredSpeed * dt);
      let nx = dog.x + (dx / dist) * stepDist;
      let nz = dog.z + (dz / dist) * stepDist;
      if (!dogInside && isInsideBunker(nx, nz)) {
        nz = Math.max(nz, BUNKER_BOUNDS.doorZ + 0.55);
      }
      const clamped = this.clampToPlayRadius(nx, nz);
      const moved = Math.hypot(clamped.x - dog.x, clamped.z - dog.z);
      dog.x = clamped.x;
      dog.z = clamped.z;
      dog.facing = smoothAngle(dog.facing, Math.atan2(dx, dz), dt * 10);
      dog.animPhase += Math.max(moved * 2.6, dt * 1.8);
    } else {
      dog.facing = smoothAngle(dog.facing, p.facing, dt * 4.5);
      dog.animPhase += dt * 2.2;
    }
    dog.insideBunker = isInsideBunker(dog.x, dog.z);
  }

  private setRoute(targetX: number, targetZ: number): void {
    const clamped = this.clampToPlayRadius(targetX, targetZ);
    const p = this.state.player;
    const startInside = isInsideBunker(p.x, p.z);
    const endInside = isInsideBunker(clamped.x, clamped.z);

    const pts: Vec2[] = [];
    const doorOut: Vec2 = { x: BUNKER_BOUNDS.doorCenterX, z: BUNKER_BOUNDS.doorZ + 1.05 };
    const doorIn: Vec2 = { x: BUNKER_BOUNDS.doorCenterX, z: BUNKER_BOUNDS.doorZ - 1.05 };

    if (startInside && !endInside) {
      if (p.z < BUNKER_BOUNDS.doorZ - 1.4 || Math.abs(p.x) > 1.0) {
        pts.push(doorIn);
      }
      pts.push(doorOut);
      if (clamped.z < BUNKER_BOUNDS.doorZ + 0.5) {
        const sideX = clamped.x >= 0 ? BUNKER_BOUNDS.maxX + 1.05 : BUNKER_BOUNDS.minX - 1.05;
        pts.push({ x: sideX, z: BUNKER_BOUNDS.doorZ + 1.05 });
        if (clamped.z < BUNKER_BOUNDS.minZ) {
          pts.push({ x: sideX, z: BUNKER_BOUNDS.minZ - 1.05 });
        }
      }
      pts.push(clamped);
    } else if (!startInside && endInside) {
      if (p.z < BUNKER_BOUNDS.doorZ + 0.4) {
        const sideX = p.x >= 0 ? BUNKER_BOUNDS.maxX + 1.05 : BUNKER_BOUNDS.minX - 1.05;
        if (p.z < BUNKER_BOUNDS.minZ) {
          pts.push({ x: sideX, z: BUNKER_BOUNDS.minZ - 1.05 });
        }
        pts.push({ x: sideX, z: BUNKER_BOUNDS.doorZ + 1.05 });
      }
      pts.push(doorOut);
      pts.push(doorIn);
      pts.push(clamped);
    } else if (!startInside && !endInside) {
      const pad = 0.7;
      if (
        segmentIntersectsRect(
          p.x,
          p.z,
          clamped.x,
          clamped.z,
          BUNKER_BOUNDS.minX - pad,
          BUNKER_BOUNDS.maxX + pad,
          BUNKER_BOUNDS.minZ - pad,
          BUNKER_BOUNDS.maxZ + pad
        )
      ) {
        const goRight = p.x + clamped.x >= 0;
        const sideX = goRight ? BUNKER_BOUNDS.maxX + 1.1 : BUNKER_BOUNDS.minX - 1.1;
        const midZ = p.z > clamped.z ? BUNKER_BOUNDS.maxZ + 1.0 : BUNKER_BOUNDS.minZ - 1.0;
        const otherZ = p.z > clamped.z ? BUNKER_BOUNDS.minZ - 1.0 : BUNKER_BOUNDS.maxZ + 1.0;
        pts.push({ x: sideX, z: midZ });
        if (
          (p.z > BUNKER_BOUNDS.maxZ && clamped.z < BUNKER_BOUNDS.minZ) ||
          (p.z < BUNKER_BOUNDS.minZ && clamped.z > BUNKER_BOUNDS.maxZ)
        ) {
          pts.push({ x: sideX, z: otherZ });
        }
      }
      pts.push(clamped);
    } else {
      pts.push(clamped);
    }

    this.waypoints = pts;
    this.state.player.moveTarget = clamped;
  }

  private clampToPlayRadius(x: number, z: number): Vec2 {
    const dist = Math.hypot(x, z);
    if (dist > WORLD_CONFIG.playRadius) {
      const scale = WORLD_CONFIG.playRadius / dist;
      return { x: x * scale, z: z * scale };
    }
    return { x, z };
  }

  private resolveCollisions(x: number, z: number): Vec2 {
    let px = x;
    let pz = z;

    for (const box of BUNKER_WALL_BOXES) {
      const closestX = clamp(px, box.minX, box.maxX);
      const closestZ = clamp(pz, box.minZ, box.maxZ);
      const dx = px - closestX;
      const dz = pz - closestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq < PLAYER_RADIUS * PLAYER_RADIUS) {
        const dist = Math.sqrt(distSq);
        if (dist > 1e-5) {
          const push = PLAYER_RADIUS - dist;
          px += (dx / dist) * push;
          pz += (dz / dist) * push;
        } else {
          const leftPen = Math.abs(px - box.minX);
          const rightPen = Math.abs(box.maxX - px);
          const topPen = Math.abs(pz - box.minZ);
          const botPen = Math.abs(box.maxZ - pz);
          const minPen = Math.min(leftPen, rightPen, topPen, botPen);
          if (minPen === leftPen) px = box.minX - PLAYER_RADIUS;
          else if (minPen === rightPen) px = box.maxX + PLAYER_RADIUS;
          else if (minPen === topPen) pz = box.minZ - PLAYER_RADIUS;
          else pz = box.maxZ + PLAYER_RADIUS;
        }
      }
    }

    // Furnace obstacle collider inside bunker
    const fdx = px - BUNKER_BOUNDS.furnaceX;
    const fdz = pz - BUNKER_BOUNDS.furnaceZ;
    const fDist = Math.hypot(fdx, fdz);
    const minFurnaceDist = FURNACE_COLLIDER_RADIUS + PLAYER_RADIUS;
    if (fDist < minFurnaceDist) {
      if (fDist > 1e-5) {
        px = BUNKER_BOUNDS.furnaceX + (fdx / fDist) * minFurnaceDist;
        pz = BUNKER_BOUNDS.furnaceZ + (fdz / fDist) * minFurnaceDist;
      } else {
        pz = BUNKER_BOUNDS.furnaceZ + minFurnaceDist;
      }
    }

    return this.clampToPlayRadius(px, pz);
  }

  private stepPlayer(dt: number, moveInput: MoveInput, cameraYaw: number): void {
    const st = this.state;
    const p = st.player;

    let dirX = moveInput.moveX;
    let dirZ = moveInput.moveZ;
    if (cameraYaw !== 0) {
      const cosY = Math.cos(cameraYaw);
      const sinY = Math.sin(cameraYaw);
      const rx = dirX * cosY + dirZ * sinY;
      const rz = -dirX * sinY + dirZ * cosY;
      dirX = rx;
      dirZ = rz;
    }

    const manualMag = Math.hypot(dirX, dirZ);
    let moveX = 0;
    let moveZ = 0;

    if (manualMag > 0.08) {
      const clampedMag = Math.min(1, manualMag);
      moveX = (dirX / manualMag) * clampedMag;
      moveZ = (dirZ / manualMag) * clampedMag;
      this.waypoints = [];
      p.moveTarget = null;
      this.pendingAction = null;
    } else {
      if (moveInput.clickTarget) {
        this.setRoute(moveInput.clickTarget.x, moveInput.clickTarget.z);
      }
      if (this.waypoints.length > 0) {
        const wp = this.waypoints[0];
        const dx = wp.x - p.x;
        const dz = wp.z - p.z;
        const dist = Math.hypot(dx, dz);
        const isLast = this.waypoints.length === 1;

        let stopDist = isLast ? 0.48 : 0.55;
        if (isLast && !isInsideBunker(wp.x, wp.z)) {
          const targetNode = this.findNearestActiveNode(wp.x, wp.z, 1.4);
          if (targetNode) {
            stopDist = Math.max(1.2, targetNode.radius * 0.62);
          }
        }

        if (dist <= stopDist) {
          this.waypoints.shift();
          if (this.waypoints.length === 0) {
            p.moveTarget = null;
            if (this.pendingAction) {
              const act = this.pendingAction;
              this.pendingAction = null;
              this.performAction(act);
            }
          }
        } else {
          moveX = dx / dist;
          moveZ = dz / dist;
        }
      }
    }

    // Check outdoor brazier warmth circle & ice crack hazard
    let inBrazier = false;
    if (!p.insideBunker) {
      for (const b of st.braziers) {
        if (
          b.built &&
          b.heatOutput > 0.15 &&
          Math.hypot(p.x - b.x, p.z - b.z) <= BRAZIER_SPEC.warmthRadius
        ) {
          inBrazier = true;
          break;
        }
      }
    }
    p.inBrazierWarmth = inBrazier;

    const onCrack = !p.insideBunker && this.isOnOpenIceCrack(p.x, p.z);
    const distFromFurnace = Math.hypot(p.x - BUNKER_BOUNDS.furnaceX, p.z - BUNKER_BOUNDS.furnaceZ);
    const inDeepSnow = !p.insideBunker && !inBrazier && distFromFurnace > st.furnace.meltRadius;
    let effectiveSpeed = inDeepSnow ? (st.weather.surgeActive ? 4.85 : 5.3) : 6.0;
    if (onCrack) effectiveSpeed *= 0.72;
    if (st.sled.built && !p.insideBunker) {
      effectiveSpeed *= SLED_SPEC.speedMultiplier;
    }
    p.speed = effectiveSpeed;

    const targetVx = moveX * effectiveSpeed;
    const targetVz = moveZ * effectiveSpeed;
    if (st.sled.built && !p.insideBunker) {
      // Smooth snow-runner inertia/glide damping while towing the snow sled outdoors
      const glideRate = manualMag > 0.08 || this.waypoints.length > 0 ? 7.8 : 5.4;
      const alpha = 1 - Math.exp(-dt * glideRate);
      p.vx += (targetVx - p.vx) * alpha;
      p.vz += (targetVz - p.vz) * alpha;
      if (Math.hypot(p.vx, p.vz) < 0.08 && Math.hypot(targetVx, targetVz) < 0.01) {
        p.vx = 0;
        p.vz = 0;
      }
    } else {
      p.vx = targetVx;
      p.vz = targetVz;
    }

    const nextPos = this.resolveCollisions(p.x + p.vx * dt, p.z + p.vz * dt);
    const actualSpeed = Math.hypot(nextPos.x - p.x, nextPos.z - p.z) / Math.max(dt, 1e-4);
    p.x = nextPos.x;
    p.z = nextPos.z;
    p.insideBunker = isInsideBunker(p.x, p.z);
    if (p.insideBunker) {
      p.inBrazierWarmth = false;
      p.inMetroShelter = false;
    } else {
      const distToMetro = Math.hypot(p.x - METRO_SHELTER_SPEC.x, p.z - METRO_SHELTER_SPEC.z);
      p.inMetroShelter = distToMetro <= METRO_SHELTER_SPEC.shelterRadius;
    }
    st.cutawayTarget = p.insideBunker || st.forceIndoorView ? 1 : 0;

    if (actualSpeed > 0.3) {
      const targetFacing = Math.atan2(p.vx, p.vz);
      p.facing = smoothAngle(p.facing, targetFacing, dt * 12);
      p.walkPhase += actualSpeed * dt * 2.15;

      if (!p.insideBunker) {
        this.footstepTimer -= dt;
        if (this.footstepTimer <= 0) {
          this.footstepTimer = 0.36;
          this.emit({ type: 'footstep', x: p.x, z: p.z });
        }
      }
    }

    // Auto-unload backpack upon entering bunker
    if (p.insideBunker && p.backpackCount > 0) {
      this.unloadBackpack();
    }

    // Outdoor auto-scavenging when inside node radius and moving slowly
    p.harvestingNodeId = null;
    if (!p.insideBunker && p.backpackCount < p.backpackCapacity && actualSpeed < 1.6) {
      const node = this.findNearestActiveNode(p.x, p.z, 0, true);
      if (node) {
        p.harvestingNodeId = node.id;
        p.facing = Math.atan2(node.x - p.x, node.z - p.z);
        p.actionTimer = (p.actionTimer + dt * 2.6) % 1;

        this.chopSoundTimer -= dt;
        if (this.chopSoundTimer <= 0) {
          this.chopSoundTimer = 0.42;
          this.emit({ type: 'chop', x: node.x, z: node.z, resource: node.resource });
        }

        // Auto-calibrate Northern Weather Radar Station when harvesting at radar_north if ready
        if (
          node.id === RADAR_STATION_SPEC.id &&
          st.weather.hours >= st.radarStation.nextReadyHour
        ) {
          this.actionCalibrateRadar();
        }

        node.gatherProgress += dt / (node.farLandmark ? 0.75 : 0.6);
        if (node.gatherProgress >= 1) {
          node.gatherProgress = 0;
          this.gatherSwingCount += 1;
          const freeSpace = p.backpackCapacity - p.backpackCount;
          const profile = DIFFICULTY_PROFILES[st.difficulty];
          const yieldMult =
            profile.resourceYieldMult * (st.dailySeed ? st.dailySeed.landmarkYieldMult : 1.0);
          const baseUnits = node.yieldPerCycle ?? (node.farLandmark ? 2 : 1);
          const extraUnit = yieldMult > 1.0 && this.rng() < yieldMult - 1.0 ? 1 : 0;
          const take = Math.min(baseUnits + extraUnit, node.remaining, freeSpace);
          if (take > 0) {
            node.remaining -= take;
            p.backpack[node.resource] += take;
            p.backpackCount += take;
            st.metrics.resourcesGathered += take;
            this.emit({
              type: 'pickup',
              x: node.x,
              z: node.z,
              resource: node.resource,
              amount: take,
            });
          }

          const bonusChance = (node.farLandmark ? 0.78 : 0.48) * clamp(yieldMult, 0.75, 1.35);
          if (
            node.bonusResource &&
            p.backpackCount < p.backpackCapacity &&
            this.rng() < bonusChance
          ) {
            p.backpack[node.bonusResource] += 1;
            p.backpackCount += 1;
            st.metrics.resourcesGathered += 1;
            this.emit({
              type: 'pickup',
              x: node.x,
              z: node.z,
              resource: node.bonusResource,
              amount: 1,
            });
          }

          if (p.backpackCount >= p.backpackCapacity) {
            this.showToast('🎒 背包已满！回避难所自动卸货', 'warm', 2.8);
          }

          if (node.remaining <= 0) {
            if (node.kind === 'airdrop') {
              node.active = false;
              this.showToast('🪂 空投物资已搜刮完毕！', 'good', 2.6);
            } else {
              node.respawnTimer = this.hasMutator('resource_drought') ? 26 * 1.3 : 26;
            }
          }
        }
      }
    }

    // Update animation state
    if (this.actionLockTimer > 0) {
      this.actionLockTimer = Math.max(0, this.actionLockTimer - dt);
      p.actionTimer = (p.actionTimer + dt * 3.0) % 1;
    } else if (p.harvestingNodeId) {
      p.animState = 'chop';
    } else if (actualSpeed > 0.3) {
      p.animState = 'walk';
    } else {
      p.animState = 'idle';
    }

    // Body warmth & temperature
    const coldDrainMult =
      DIFFICULTY_PROFILES[st.difficulty].coldDrainMult * (1 + st.endless.wave * 0.18);
    const whiteoutStormMult =
      this.hasMutator('whiteout_marathon') &&
      (st.weather.surgeActive ||
        st.icequake.active ||
        st.endless.iceTideActive ||
        st.weather.stormIntensity >= 0.55)
        ? 1.12
        : 1.0;
    const outdoorColdDrainMult = coldDrainMult * whiteoutStormMult;
    const metroMult = p.inMetroShelter ? METRO_SHELTER_SPEC.warmthDrainMultiplier : 1.0;
    if (p.insideBunker) {
      if (st.weather.insideTempC >= 8) {
        p.bodyWarmth = Math.min(100, p.bodyWarmth + (11 + (st.weather.insideTempC - 8) * 0.65) * dt);
      } else if (st.weather.insideTempC >= 0) {
        p.bodyWarmth = Math.min(100, p.bodyWarmth + 3.6 * dt);
      } else {
        p.bodyWarmth = Math.max(
          0,
          p.bodyWarmth - Math.abs(st.weather.insideTempC) * 0.32 * coldDrainMult * dt
        );
      }
    } else {
      const dist = Math.hypot(p.x - BUNKER_BOUNDS.furnaceX, p.z - BUNKER_BOUNDS.furnaceZ);
      if (dist <= st.furnace.meltRadius && st.furnace.heatOutput > 0.12) {
        p.bodyWarmth = Math.min(100, p.bodyWarmth + 2.8 * st.furnace.heatOutput * dt);
      } else if (p.inBrazierWarmth) {
        if (st.weather.day <= 2 && !st.icequake.active && !st.endless.iceTideActive) {
          p.bodyWarmth = Math.min(100, p.bodyWarmth + 1.65 * dt);
        } else {
          const coldFactor = Math.max(0.35, (-st.weather.outsideTempC - 16) / 38);
          const rawDrain = 2.0 + coldFactor * 3.0 + (st.weather.surgeActive ? 1.45 : 0);
          p.bodyWarmth = Math.max(
            0,
            p.bodyWarmth - rawDrain * 0.22 * outdoorColdDrainMult * metroMult * dt
          );
        }
      } else {
        const coldFactor = Math.max(0.35, (-st.weather.outsideTempC - 16) / 38);
        const distFactor = 1 + Math.min(0.65, Math.max(0, dist - st.furnace.meltRadius) * 0.025);
        const drain =
          (2.0 + coldFactor * 3.0 + (st.weather.surgeActive ? 1.45 : 0)) *
          distFactor *
          outdoorColdDrainMult *
          metroMult;
        p.bodyWarmth = Math.max(0, p.bodyWarmth - drain * dt);
      }

      if (onCrack) {
        p.bodyWarmth = Math.max(0, p.bodyWarmth - 4.0 * outdoorColdDrainMult * dt);
      }
    }

    p.bodyTempC = Number((28.0 + (p.bodyWarmth / 100) * 9.0).toFixed(1));
  }

  private unloadBackpack(): void {
    const p = this.state.player;
    const parts: string[] = [];
    for (const key of RESOURCE_KEYS) {
      const amt = p.backpack[key];
      if (amt > 0) {
        this.state.stockpile[key] += amt;
        p.backpack[key] = 0;
        parts.push(`${RESOURCE_META[key].icon}+${amt}`);
        this.emit({
          type: 'deposit',
          x: BUNKER_BOUNDS.stockpileX,
          z: BUNKER_BOUNDS.stockpileZ,
          resource: key,
          amount: amt,
        });
      }
    }
    p.backpackCount = 0;
    if (parts.length > 0) {
      this.showToast(`📦 物资已入库：${parts.join(' ')}`, 'good', 2.6);
    }
  }

  private findNearestActiveNode(
    x: number,
    z: number,
    maxDist: number,
    useNodeRadius = false
  ): ResourceNodeState | null {
    let best: ResourceNodeState | null = null;
    let bestDist = Infinity;
    for (const node of this.state.nodes) {
      if (!node.active || node.remaining <= 0 || node.dropProgress < 0.92) continue;
      const d = Math.hypot(node.x - x, node.z - z);
      const limit = useNodeRadius ? node.radius : maxDist;
      if (d <= limit && d < bestDist) {
        best = node;
        bestDist = d;
      }
    }
    return best;
  }

  private stepNodes(dt: number): void {
    for (const node of this.state.nodes) {
      if (node.kind === 'airdrop' && node.active && node.dropProgress < 1) {
        node.dropProgress = Math.min(1, node.dropProgress + dt * 0.42);
      }
      if (node.active && node.remaining <= 0 && node.kind !== 'airdrop') {
        node.respawnTimer -= dt;
        if (node.respawnTimer <= 0) {
          node.remaining = node.maxRemaining;
          node.respawnTimer = 0;
          node.gatherProgress = 0;
        }
      }
      if (this.state.player.harvestingNodeId !== node.id && node.gatherProgress > 0) {
        node.gatherProgress = Math.max(0, node.gatherProgress - dt * 0.6);
      }
    }
  }

  private getSurvivorStation(
    s: SurvivorState,
    slotIndex: number,
    damagedWin: WindowState | undefined
  ): { x: number; z: number; facing: number; hasWorkTask: boolean } {
    switch (s.job) {
      case 'stoke': {
        const side = slotIndex % 2 === 0 ? -0.95 : 0.95;
        const z = -0.25 + (slotIndex >= 2 ? 0.55 : 0);
        return {
          x: side,
          z,
          facing: Math.atan2(BUNKER_BOUNDS.furnaceX - side, BUNKER_BOUNDS.furnaceZ - z),
          hasWorkTask: true,
        };
      }
      case 'repair': {
        if (damagedWin) {
          if (damagedWin.id === 'win_west') {
            return { x: -3.35, z: 0.2, facing: -Math.PI * 0.5, hasWorkTask: true };
          }
          if (damagedWin.id === 'win_east') {
            return { x: 3.35, z: 0.2, facing: Math.PI * 0.5, hasWorkTask: true };
          }
          return { x: 2.4, z: 2.65, facing: 0, hasWorkTask: true };
        }
        return {
          x: 2.8,
          z: 0.3 + (slotIndex % 2) * 0.5,
          facing: Math.PI * 0.5,
          hasWorkTask: false,
        };
      }
      case 'cook': {
        const z = BUNKER_BOUNDS.kitchenZ + (slotIndex % 2 === 0 ? 0 : -0.55);
        return {
          x: BUNKER_BOUNDS.kitchenX - 0.55,
          z,
          facing: Math.PI * 0.5,
          hasWorkTask: true,
        };
      }
      case 'patrol': {
        const side = slotIndex % 2 === 0 ? -0.85 : 0.85;
        return {
          x: side,
          z: 2.45,
          facing: 0,
          hasWorkTask: true,
        };
      }
      case 'rest':
      default:
        return {
          x: s.homeX,
          z: s.homeZ,
          facing: Math.atan2(BUNKER_BOUNDS.furnaceX - s.homeX, BUNKER_BOUNDS.furnaceZ - s.homeZ),
          hasWorkTask: false,
        };
    }
  }

  private stepSurvivors(dt: number): void {
    const st = this.state;
    const bedsLv = st.facilities.beds;
    const bedsMult =
      bedsLv === 1 ? 1.0 : bedsLv === 2 ? 1.45 : bedsLv === 3 ? 1.9 : 2.45;
    const inTemp = st.weather.insideTempC;

    const damagedWin =
      st.windows.find((w) => w.broken) ?? st.windows.find((w) => w.integrity < 100);
    const hasActiveCook = st.survivors.some(
      (s) => s.alive && s.job === 'cook' && s.workActive
    );

    const jobSlotCounts: Record<SurvivorJob, number> = {
      stoke: 0,
      repair: 0,
      cook: 0,
      patrol: 0,
      rest: 0,
    };

    for (const s of st.survivors) {
      if (!s.alive) {
        st.metrics.hadSurvivorInjury = true;
        s.isMoving = false;
        s.workActive = false;
        continue;
      }

      s.happyTimer = Math.max(0, s.happyTimer - dt);
      s.workCooldown = Math.max(0, s.workCooldown - dt);

      // 1. AI Waypoint movement inside bunker
      const slotIdx = jobSlotCounts[s.job]++;
      const station = this.getSurvivorStation(s, slotIdx, damagedWin);
      s.targetX = station.x;
      s.targetZ = station.z;

      const dx = station.x - s.x;
      const dz = station.z - s.z;
      const dist = Math.hypot(dx, dz);

      if (dist > 0.25) {
        s.isMoving = true;
        s.workActive = false;
        const speed = 2.3;
        const stepDist = Math.min(dist, speed * dt);
        let nx = s.x + (dx / dist) * stepDist;
        let nz = s.z + (dz / dist) * stepDist;

        // Avoid clipping through central furnace
        const fdx = nx - BUNKER_BOUNDS.furnaceX;
        const fdz = nz - BUNKER_BOUNDS.furnaceZ;
        const fDist = Math.hypot(fdx, fdz);
        const minFurnace = 1.08;
        if (fDist < minFurnace && fDist > 1e-4) {
          nx = BUNKER_BOUNDS.furnaceX + (fdx / fDist) * minFurnace;
          nz = BUNKER_BOUNDS.furnaceZ + (fdz / fDist) * minFurnace;
        }
        s.x = clamp(nx, BUNKER_BOUNDS.minX + 0.65, BUNKER_BOUNDS.maxX - 0.65);
        s.z = clamp(nz, BUNKER_BOUNDS.minZ + 0.65, BUNKER_BOUNDS.maxZ - 0.65);
        s.facing = smoothAngle(s.facing, Math.atan2(dx, dz), dt * 9);
        s.workPhase += dt * 4.8;
      } else {
        s.isMoving = false;
        s.workActive = station.hasWorkTask;
        s.facing = smoothAngle(s.facing, station.facing, dt * 8);
        s.workPhase += dt * (s.workActive ? 3.2 : 1.4);

        // 2. Automated Job Outputs
        if (s.workCooldown <= 0) {
          if (s.job === 'stoke') {
            if (st.furnace.fuel < 48 && st.stockpile.coal >= 1) {
              st.stockpile.coal -= 1;
              st.furnace.fuel = Math.min(100, st.furnace.fuel + 16);
              st.furnace.stokeFlare = Math.max(st.furnace.stokeFlare, 0.72);
              st.metrics.coalBurned += 1;
              this.syncFurnaceOutputs();
              s.workCooldown = 5.0;
              this.emit({
                type: 'stoke',
                x: BUNKER_BOUNDS.furnaceX,
                z: BUNKER_BOUNDS.furnaceZ,
                amount: 9,
                targetId: s.id,
                label: '自动添煤',
              });
              this.emit({
                type: 'npc_work',
                x: s.x,
                z: s.z,
                targetId: s.id,
                label: '🔥 自动添煤',
              });
            }
          } else if (s.job === 'repair') {
            const winNow =
              st.windows.find((w) => w.broken) ?? st.windows.find((w) => w.integrity < 100);
            if (winNow && st.stockpile.wood >= 1) {
              st.stockpile.wood -= 1;
              const wasBroken = winNow.broken;
              winNow.integrity = Math.min(100, winNow.integrity + 50);
              if (winNow.integrity >= 65) {
                winNow.broken = false;
              }
              if (wasBroken && !winNow.broken) {
                winNow.planksApplied += 1;
                st.metrics.windowsRepaired += 1;
              } else if (winNow.integrity >= 100) {
                winNow.planksApplied += 1;
              }
              s.workCooldown = 4.5;
              this.emit({
                type: 'hammer',
                x: winNow.x,
                z: winNow.z,
                amount: 1,
                targetId: winNow.id,
                label: `${s.name} 修窗`,
              });
              this.emit({
                type: 'npc_work',
                x: s.x,
                z: s.z,
                targetId: s.id,
                label: '🔨 自动修窗',
              });
            }
          } else if (s.job === 'cook') {
            for (const other of st.survivors) {
              if (!other.alive) continue;
              other.warmth = Math.min(100, other.warmth + 5);
              other.hunger = Math.min(100, other.hunger + 4);
            }
            s.workCooldown = 9.0;
            this.emit({
              type: 'npc_work',
              x: s.x,
              z: s.z,
              targetId: s.id,
              label: '🍲 热汤回温',
            });
          } else if (s.job === 'patrol') {
            const loot: ResourceType = this.patrolLootParity % 2 === 0 ? 'coal' : 'wood';
            this.patrolLootParity += 1;
            const patrolAmount = st.sledDogAdopted ? 2 : 1;
            st.stockpile[loot] += patrolAmount;
            st.metrics.resourcesGathered += patrolAmount;
            s.workCooldown = st.sledDogAdopted ? 8.6 : 11.0;

            // Low ~10% chill chance on Day 2+ so players still watch over scouts (deterministic PRNG)
            const hazardMult = DIFFICULTY_PROFILES[st.difficulty].hazardRateMult;
            if (st.weather.day >= 2 && this.rng() < 0.1 * hazardMult) {
              s.warmth = Math.max(0, s.warmth - 12);
            }

            this.emit({
              type: 'npc_work',
              x: s.x,
              z: s.z,
              targetId: s.id,
              resource: loot,
              amount: patrolAmount,
              label: st.sledDogAdopted
                ? `🐕 巡逻带回 ${RESOURCE_META[loot].icon}+${patrolAmount}`
                : `🧭 巡逻带回 ${RESOURCE_META[loot].icon}+${patrolAmount}`,
            });
          }
        }
      }

      // 3. Hunger drain (Cook slows all survivors' hunger drain by 42%)
      const cookMult = hasActiveCook ? 0.58 : 1.0;
      const hungerDrain = (0.46 / (1 + (bedsLv - 1) * 0.14)) * cookMult;
      s.hunger = Math.max(0, s.hunger - hungerDrain * dt);

      // 4. Warmth response to indoor temp (Rest recovers warmth faster)
      const restWarmthBoost = s.job === 'rest' && !s.isMoving ? 1.65 : 1.0;
      if (inTemp >= 12) {
        s.warmth = Math.min(100, s.warmth + 4.8 * bedsMult * restWarmthBoost * dt);
      } else if (inTemp >= 4) {
        s.warmth = Math.min(100, s.warmth + 1.5 * bedsMult * restWarmthBoost * dt);
      } else {
        const chill = Math.max(1.4, (8 - inTemp) * 0.28) / (bedsMult * (s.job === 'rest' ? 1.3 : 1));
        s.warmth = Math.max(0, s.warmth - chill * dt);
      }

      // 5. Chance of catching cold when cold (immune at Beds Lv.3+, deterministic PRNG)
      if (!s.sick && bedsLv < 3) {
        const hazardMult = DIFFICULTY_PROFILES[st.difficulty].hazardRateMult;
        if (s.warmth < 38 && this.rng() < dt * 0.12 * hazardMult) {
          s.sick = true;
          this.emit({ type: 'survivor_sick', x: s.x, z: s.z, targetId: s.id, label: s.name });
          this.showToast(`🤒 ${s.name} 受寒感冒了！需用药品治疗`, 'warn', 3.4);
        } else if (st.weather.day >= 2 && s.warmth < 64 && this.rng() < dt * 0.015 * hazardMult) {
          s.sick = true;
          this.emit({ type: 'survivor_sick', x: s.x, z: s.z, targetId: s.id, label: s.name });
          this.showToast(`🤒 ${s.name} 出现发烧症状！`, 'warn', 3.4);
        }
      }

      // 6. Health delta
      let healthDelta = 0;
      if (s.warmth < 24) healthDelta -= 1.45;
      if (s.hunger < 18) healthDelta -= 1.25;
      if (s.sick) healthDelta -= 0.85;
      if (s.warmth > 58 && s.hunger > 42 && !s.sick) {
        const restHealBoost = s.job === 'rest' && !s.isMoving ? 1.55 : 1.0;
        healthDelta += 1.2 * bedsMult * restHealBoost;
      }
      s.health = clamp(s.health + healthDelta * dt, 0, 100);
      if (s.health < 25) {
        st.metrics.hadSurvivorInjury = true;
      }

      if (s.health <= 0) {
        s.alive = false;
        st.metrics.hadSurvivorInjury = true;
        s.mood = 'down';
        s.isMoving = false;
        s.workActive = false;
        this.emit({ type: 'survivor_down', x: s.x, z: s.z, targetId: s.id, label: s.name });
        this.showToast(`💔 ${s.name} 没能撑过极寒...`, 'warn', 4.0);
        continue;
      }

      if (s.happyTimer > 0) {
        s.mood = 'happy';
      } else if (s.sick) {
        s.mood = 'coughing';
      } else if (s.warmth < 42) {
        s.mood = 'shivering';
      } else if (s.job === 'rest' || st.weather.hourOfDay >= 23 || st.weather.hourOfDay < 5) {
        s.mood = 'sleeping';
      } else {
        s.mood = 'warming';
      }
    }
  }

  private updateMetrics(): void {
    const st = this.state;
    const alive = st.survivors.filter((s) => s.alive).length;
    const profile = DIFFICULTY_PROFILES[st.difficulty];
    st.metrics.hoursSurvived = Number(
      (st.endless.active
        ? st.weather.hours
        : Math.min(WORLD_CONFIG.targetHours, st.weather.hours)
      ).toFixed(1)
    );
    st.metrics.dayReached = st.weather.day;
    st.metrics.survivorsAlive = alive;
    st.metrics.radarCalibrated = st.radarStation.calibratedCount > 0;
    st.metrics.difficulty = st.difficulty;
    st.metrics.dailySeedDate = st.dailySeed?.dateStr ?? null;
    st.metrics.dailySeedCode = st.dailySeed?.code ?? null;
    st.metrics.endlessWaveReached = Math.max(st.metrics.endlessWaveReached, st.endless.wave);
    if (st.survivors.some((s) => !s.alive || s.health < 25)) {
      st.metrics.hadSurvivorInjury = true;
    }

    const mutatorScoreMult = computeMutatorScoreMult(st.mutators);
    st.mutatorScoreMult = mutatorScoreMult;
    st.metrics.mutators = [...st.mutators];
    st.metrics.mutatorScoreMult = mutatorScoreMult;

    const rawScore =
      st.weather.hours * 16 +
      alive * 360 +
      st.metrics.upgradesBuilt * 200 +
      st.metrics.windowsRepaired * 65 +
      st.metrics.braziersBuilt * 140 +
      st.metrics.survivorsRescued * 420 +
      st.metrics.wolvesRepelled * 95 +
      st.metrics.resourcesGathered * 4 +
      (st.metrics.flareLaunched ? FLARE_SPEC.scoreBonus : 0) +
      st.radarStation.calibratedCount * RADAR_STATION_SPEC.scoreBonus +
      st.metrics.cachesDug * BURIED_CACHE_SPEC.scoreBonus +
      st.endless.wave * ENDLESS_WAVE_SPEC.waveScoreBonus +
      this.randomEventScoreBonus;

    st.metrics.score = Math.round(rawScore * profile.scoreMult * mutatorScoreMult);
  }

  private checkEndConditions(dt: number): void {
    const st = this.state;
    if (!st.endless.active && st.weather.hours >= WORLD_CONFIG.targetHours) {
      this.enterVictory();
      return;
    }
    if (st.player.bodyWarmth <= 0) {
      this.enterDefeat('player_frozen');
      return;
    }
    if (st.metrics.survivorsAlive <= 0) {
      this.enterDefeat('survivors_lost');
      return;
    }
    if (st.weather.insideTempC <= -16 && st.furnace.fuel <= 0.01) {
      this.shelterFreezeTimer += dt;
      if (this.shelterFreezeTimer >= 10) {
        this.enterDefeat('shelter_frozen');
      }
    } else {
      this.shelterFreezeTimer = Math.max(0, this.shelterFreezeTimer - dt * 2);
    }
  }

  private enterVictory(): void {
    const st = this.state;
    st.mode = 'victory';
    st.paused = false;
    st.defeatReason = null;
    st.radioChoice = null;
    st.randomEvent = null;
    st.banters = [];
    if (!st.onboarding.dismissed) {
      st.onboarding.stepSurvive = true;
    }
    st.weather.hours = WORLD_CONFIG.targetHours;
    st.weather.day = 3;
    st.rescueTimer = 0.02;
    st.forceIndoorView = false;
    st.cutawayTarget = 0;
    const aliveCount = st.survivors.filter((s) => s.alive).length;
    st.boarding = {
      padX: RESCUE_LANDING.padX,
      padZ: RESCUE_LANDING.padZ,
      heliLanded: 0,
      playerBoarded: false,
      survivorsBoarded: 0,
      survivorsTotal: aliveCount,
    };
    this.boardingFirstCheered = false;
    this.boardingAllCheered = false;
    this.dogVictoryBarked = false;
    for (const s of st.survivors) {
      s.boarded = false;
      if (s.alive) {
        s.mood = 'happy';
        s.workActive = false;
      }
    }
    this.updateMetrics();
    this.addLog(
      '🚁',
      '72 小时救援直升机抵达',
      `全员迎光登机 · 评分 ${st.metrics.score}`,
      'epic'
    );
    this.emit({ type: 'victory', x: RESCUE_LANDING.padX, z: RESCUE_LANDING.padZ, label: '救援抵达' });
    this.showToast('🚁 撑过极寒72小时！救援直升机正在降落，全员冲出避难所登机！', 'good', 6.0);
  }

  private enterDefeat(reason: DefeatReason): void {
    const st = this.state;
    st.mode = 'defeat';
    st.paused = false;
    st.defeatReason = reason ?? 'player_frozen';
    st.radioChoice = null;
    st.randomEvent = null;
    st.banters = [];
    if (st.defeatReason === 'player_frozen') {
      st.player.bodyWarmth = 0;
      st.player.bodyTempC = 28.0;
      st.player.animState = 'frozen';
    }
    this.updateMetrics();
    const defeatDetail =
      st.defeatReason === 'player_frozen'
        ? '主角在暴雪中失温冻僵'
        : st.defeatReason === 'shelter_frozen'
          ? '避难所炉火熄灭全面冰封'
          : st.defeatReason === 'survivors_lost'
            ? '所有幸存者均未能熬过严寒'
            : '极寒吞噬了最后的防线';
    this.addLog('🧊', '避难所失守', defeatDetail, 'warn');
    this.emit({ type: 'defeat', x: st.player.x, z: st.player.z, label: '求生失败' });
    this.showToast('❄️ 极寒吞噬了最后的防线...', 'ice', 5.0);
  }

  // Deterministic QA & Debug helpers
  public setPlayerPos(x: number, z: number): void {
    const clamped = this.clampToPlayRadius(x, z);
    const p = this.state.player;
    p.x = clamped.x;
    p.z = clamped.z;
    p.vx = 0;
    p.vz = 0;
    p.moveTarget = null;
    this.waypoints = [];
    this.pendingAction = null;
    p.insideBunker = isInsideBunker(p.x, p.z);
    p.inMetroShelter =
      !p.insideBunker &&
      Math.hypot(p.x - METRO_SHELTER_SPEC.x, p.z - METRO_SHELTER_SPEC.z) <=
        METRO_SHELTER_SPEC.shelterRadius;
    this.state.cutawayTarget = p.insideBunker || this.state.forceIndoorView ? 1 : 0;
    if (p.insideBunker && p.backpackCount > 0) {
      this.unloadBackpack();
    }
    const dog = this.state.sledDog;
    if (dog.adopted && Math.hypot(dog.x - p.x, dog.z - p.z) > 10) {
      dog.targetCacheId = null;
      if (p.insideBunker) {
        dog.x = SLED_DOG_SPEC.hearthNapX;
        dog.z = SLED_DOG_SPEC.hearthNapZ;
        dog.insideBunker = true;
        dog.behavior = 'hearth_nap';
      } else {
        const clampedDog = this.clampToPlayRadius(p.x + 1.25, p.z + 0.85);
        dog.x = clampedDog.x;
        dog.z = isInsideBunker(clampedDog.x, clampedDog.z)
          ? BUNKER_BOUNDS.doorZ + 0.9
          : clampedDog.z;
        dog.insideBunker = false;
        dog.behavior = 'follow';
      }
    }
  }

  public debugTeleportPlayer(x: number, z: number): void {
    this.setPlayerPos(x, z);
  }

  public advanceHours(hours: number): void {
    const st = this.state;
    const w = st.weather;
    const maxHours = st.endless.active ? 999 : WORLD_CONFIG.targetHours;
    w.hours = clamp(w.hours + hours, 0, maxHours);
    w.day = Math.floor(w.hours / 24) + 1;
    w.hourOfDay = w.hours % 24;

    if (st.endless.active) {
      while (w.hours >= st.endless.nextWaveHour) {
        this.triggerEndlessWave();
      }
    }

    w.outsideTempC = this.computeCurrentOutsideTemp(w.hours, w.surgeActive, st.icequake.active);
    st.metrics.lowestOutsideTempC = Math.min(st.metrics.lowestOutsideTempC, w.outsideTempC);
    w.stormIntensity = clamp(
      0.26 + Math.min(1.25, w.hours / WORLD_CONFIG.targetHours) * 0.56,
      0,
      1
    );

    if (w.hours >= this.airdropDay2Hour && !this.airdropDay2Triggered) {
      this.airdropDay2Triggered = true;
      this.triggerAirdrop('🪂 第二日军用空投已落至东南雪原！');
    }
    if (w.hours >= this.airdropDay3Hour && !this.airdropDay3Triggered) {
      this.airdropDay3Triggered = true;
      this.triggerAirdrop('🪂 第三日紧急空投抵达东南雪原！');
    }
    if (w.hours >= FLARE_SPEC.unlockHour && !st.flare.unlocked) {
      st.flare.unlocked = true;
      if (!this.flareUnlockToasted) {
        this.flareUnlockToasted = true;
        this.showToast('🚨 距离救援仅剩 6 小时！发射屋顶信号弹锁定直升机！', 'warn', 4.6);
      }
    }

    this.updateRadioIntel();
    this.updateMetrics();
    if (st.mode === 'playing' && !st.endless.active && w.hours >= WORLD_CONFIG.targetHours) {
      this.enterVictory();
    }
  }

  public debugAdvanceHours(hours: number): void {
    this.advanceHours(hours);
  }

  public forceAirdrop(): void {
    const drop = this.state.nodes.find((n) => n.kind === 'airdrop');
    if (!drop) return;
    drop.active = true;
    drop.remaining = drop.maxRemaining;
    drop.gatherProgress = 0;
    drop.respawnTimer = 0;
    drop.dropProgress = 0.65;
    this.emit({ type: 'airdrop', x: drop.x, z: drop.z, label: drop.label });
    this.showToast('🪂 紧急军用空投正在降落东南雪原！', 'good', 4.0);
  }

  public forceDamageWindow(windowId?: string): void {
    const win =
      (windowId ? this.state.windows.find((w) => w.id === windowId) : undefined) ??
      this.state.windows.find((w) => !w.broken) ??
      this.state.windows[0];
    if (win) {
      this.damageWindow(win);
    }
  }

  public debugTriggerBreach(windowId?: string): void {
    this.forceDamageWindow(windowId);
  }

  public forceDistress(index = 0): void {
    const d = this.state.distress[clamp(Math.floor(index), 0, this.state.distress.length - 1)];
    if (!d) return;
    if (d.status !== 'waiting' || !this.state.radioChoice) {
      this.activateDistress(d);
    }
    this.updateRadioIntel();
  }

  public forceRescueSurvivor(index = 0): void {
    const d = this.state.distress[clamp(Math.floor(index), 0, this.state.distress.length - 1)];
    if (!d) return;
    this.completeRescueSurvivor(d);
    this.updateRadioIntel();
    this.updateMetrics();
  }

  public buildAllBraziers(): void {
    const st = this.state;
    for (const b of st.braziers) {
      if (b.built) continue;
      st.stockpile.wood = Math.max(st.stockpile.wood, BRAZIER_SPEC.wood);
      st.stockpile.coal = Math.max(st.stockpile.coal, BRAZIER_SPEC.coal);
      this.actionBuildBrazier(b.id);
    }
    this.updateMetrics();
  }

  public upgradeAllLv4(): void {
    const st = this.state;
    const keys: FacilityKey[] = ['furnace', 'walls', 'beds'];
    for (const key of keys) {
      while (st.facilities[key] < 4) {
        const nextLv = (st.facilities[key] + 1) as 2 | 3 | 4;
        const spec = UPGRADE_SPECS[key][nextLv];
        st.stockpile.wood = Math.max(st.stockpile.wood, spec.wood);
        st.stockpile.coal = Math.max(st.stockpile.coal, spec.coal);
        this.actionUpgradeFacility(key);
      }
    }
    if (!st.facilities.radioTower) {
      st.stockpile.wood = Math.max(st.stockpile.wood, RADIO_TOWER_SPEC.wood);
      st.stockpile.coal = Math.max(st.stockpile.coal, RADIO_TOWER_SPEC.coal);
      this.actionBuildRadioTower();
    }
    this.updateMetrics();
  }

  public forceWolves(): void {
    const st = this.state;
    const p = st.player;
    this.wolvesDay2Triggered = true;
    this.wolvesDay3Triggered = true;

    const isSafeWolfSpot = (x: number, z: number): boolean => {
      if (Math.hypot(x, z) < st.furnace.meltRadius + 2.2) return false;
      for (const b of st.braziers) {
        if (b.built && b.heatOutput > 0.15 && Math.hypot(x - b.x, z - b.z) < BRAZIER_SPEC.wolfRepelRadius + 0.6) {
          return false;
        }
      }
      return true;
    };

    st.wolves.forEach((w, idx) => {
      if (idx === 0) {
        const candidates: [number, number][] = [
          [p.x + 5.8, p.z + 4.4],
          [p.x - 5.2, p.z + 5.2],
          [-6.2, 16.4],
          [6.8, 15.8],
          [-15.4, 9.2],
        ];
        let chosen = candidates[0];
        for (const cand of candidates) {
          const c = this.clampToPlayRadius(cand[0], cand[1]);
          if (isSafeWolfSpot(c.x, c.z)) {
            chosen = [c.x, c.z];
            break;
          }
        }
        const clamped = this.clampToPlayRadius(chosen[0], chosen[1]);
        w.x = clamped.x;
        w.z = clamped.z;
        w.behavior = 'stalk';
        w.alertLevel = 0.88;
        w.fleeTimer = 0;
        w.facing = Math.atan2(p.x - w.x, p.z - w.z);
      } else {
        const clamped = this.clampToPlayRadius(w.homeX, w.homeZ);
        w.x = clamped.x;
        w.z = clamped.z;
        w.behavior = 'prowl';
        w.alertLevel = 0.42;
        w.fleeTimer = 0;
      }
    });

    this.emit({ type: 'wolf_howl', x: st.wolves[0]?.x ?? -6, z: st.wolves[0]?.z ?? 10 });
    this.showToast('🐺 3只极地雪狼正在逼近！快用火把驱离或躲入暖圈', 'warn', 3.6);
    this.updateRadioIntel();
  }

  public forceIcequake(): void {
    this.triggerIcequake(18);
    const iq = this.state.icequake;
    iq.intensity = 0.95;
    for (const c of iq.cracks) {
      c.intensity = 0.95;
    }
    this.state.weather.outsideTempC = this.computeCurrentOutsideTemp(
      this.state.weather.hours,
      this.state.weather.surgeActive,
      true
    );
    this.updateRadioIntel();
  }

  public forceRandomEvent(id: RandomEventId): void {
    if (this.state.mode !== 'playing') {
      this.start();
    }
    this.state.radioChoice = null;
    this.triggerRandomEvent(id);
  }

  public buildSled(): void {
    const st = this.state;
    if (st.mode !== 'playing') {
      this.start();
    }
    if (!this.state.facilities.sled) {
      this.state.stockpile.wood = Math.max(this.state.stockpile.wood, SLED_SPEC.wood);
      this.state.stockpile.coal = Math.max(this.state.stockpile.coal, SLED_SPEC.coal);
      this.actionBuildSled();
    }
    // Ensure hero is outdoors with sample cargo so towed sled + crates are clearly visible in QA
    if (this.state.player.insideBunker) {
      this.setPlayerPos(0, 6.2);
    }
    const p = this.state.player;
    if (p.backpackCount === 0) {
      p.backpack.wood += 6;
      p.backpack.coal += 6;
      p.backpackCount = 12;
    }
    const bx = p.x - Math.sin(p.facing) * SLED_SPEC.ropeLength;
    const bz = p.z - Math.cos(p.facing) * SLED_SPEC.ropeLength;
    const clamped = this.clampToPlayRadius(bx, bz);
    this.state.sled.x = clamped.x;
    this.state.sled.z = clamped.z;
    this.state.sled.facing = p.facing;
    this.state.sled.cargoLoad = clamp(p.backpackCount / Math.max(1, p.backpackCapacity), 0, 1);
    this.state.sled.carvingTracks = true;
    this.updateMetrics();
  }

  public launchFlare(): void {
    if (this.state.mode !== 'playing') {
      this.start();
    }
    if (this.state.weather.hours < FLARE_SPEC.unlockHour) {
      this.advanceHours(FLARE_SPEC.unlockHour - this.state.weather.hours + 0.5);
    }
    this.state.flare.unlocked = true;
    if (!this.state.flare.launched) {
      this.state.stockpile.coal = Math.max(this.state.stockpile.coal, FLARE_SPEC.coal);
      this.state.stockpile.wood = Math.max(this.state.stockpile.wood, FLARE_SPEC.wood);
      this.actionLaunchFlare();
    }
    // Advance flare mid-sky so crimson beacon illuminates the blizzard immediately
    if (this.state.flare.elapsedSec < 1.8) {
      this.stepFlare(1.8 - this.state.flare.elapsedSec);
    }
    this.updateMetrics();
  }

  public triggerVictoryBoarding(): void {
    if (this.state.mode !== 'victory') {
      this.enterVictory();
    }
    for (let i = 0; i < 95; i++) {
      this.step(0.04, { moveX: 0, moveZ: 0 });
    }
  }

  public revealBuriedCache(cacheId?: string): BuriedCacheState | null {
    const st = this.state;
    if (st.mode !== 'playing') {
      this.start();
    }
    if (!st.sledDog.adopted) {
      this.adoptSledDog();
    }
    const cache = cacheId
      ? st.buriedCaches.find((c) => c.id === cacheId && c.active && !c.dug) ?? null
      : st.buriedCaches.find((c) => c.active && !c.dug) ?? null;
    if (!cache) return null;

    const dog = st.sledDog;
    const wasDiscovered = cache.discovered;
    cache.discovered = true;
    if (!wasDiscovered) {
      dog.cachesFound += 1;
    }

    const dogPos = this.clampToPlayRadius(cache.x - 1.15, cache.z + 0.45);
    dog.x = dogPos.x;
    dog.z = isInsideBunker(dogPos.x, dogPos.z) ? BUNKER_BOUNDS.doorZ + 0.9 : dogPos.z;
    dog.facing = Math.atan2(cache.x - dog.x, cache.z - dog.z);
    dog.insideBunker = false;
    dog.behavior = 'sniff_cache';
    dog.targetCacheId = cache.id;
    dog.petJoyTimer = 0;

    this.emit({
      type: 'cache_sniff',
      x: cache.x,
      z: cache.z,
      targetId: cache.id,
      label: cache.label,
    });
    this.showToast('🐾 风雪在雪下嗅到了掩埋补给！靠近即可挖出', 'warm', 3.6);
    this.addLog('🐾', `风雪嗅到${cache.label}`, '雪下藏有极地高价值补给', 'warm');
    return cache;
  }

  public digNearestCache(force = false): boolean {
    const st = this.state;
    if (force && st.mode !== 'playing') {
      this.start();
    }
    const nearest = this.findNearestDiggableCache(
      force ? Infinity : BURIED_CACHE_SPEC.digRadius + 0.6
    );
    if (!nearest) return false;
    return this.actionDigCache(nearest.id, force);
  }

  public forceVictory(): void {
    this.enterVictory();
  }

  public debugSetVictory(): void {
    this.forceVictory();
  }

  public forceDefeat(reason: DefeatReason = 'player_frozen'): void {
    this.enterDefeat(reason ?? 'player_frozen');
  }

  public debugSetDefeat(reason: DefeatReason): void {
    this.forceDefeat(reason);
  }
}

export { FrostfallSimulation as GameSimulation };
