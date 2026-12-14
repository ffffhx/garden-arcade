import type {
  AchievementDef,
  DifficultyMode,
  FacilityKey,
  LandmarkKind,
  MutatorDef,
  MutatorId,
  PhotoFilterId,
  PolaroidFilterDef,
  PolaroidFilterId,
  PolaroidFrameStyleDef,
  PolaroidFrameStyleId,
  ResourceBag,
  ResourceType,
  SurvivorBanterTrigger,
  SurvivorJob,
  UpgradeSpec,
} from './types';

export const WORLD_CONFIG = {
  /** Playable snowfield half-extent expanded in v5.0 to reach 3 far 3D expedition landmarks */
  playRadius: 31.5,
  /** Total visual snow terrain size */
  terrainSize: 112,
  /** Standard survival goal in in-game hours */
  targetHours: 72,
  /** Real seconds per in-game hour (72h = 216s = 3m36s crisp flagship run) */
  secondsPerGameHour: 3.0,
} as const;

export interface DifficultyProfile {
  id: DifficultyMode;
  label: string;
  shortLabel: string;
  badge: string;
  subtitle: string;
  targetHours: number;
  isEndless: boolean;
  tempOffsetC: number;
  fuelBurnMult: number;
  coldDrainMult: number;
  hazardRateMult: number;
  resourceYieldMult: number;
  scoreMult: number;
}

export const DIFFICULTY_PROFILES: Record<DifficultyMode, DifficultyProfile> = {
  normal: {
    id: 'normal',
    label: '标准 72h',
    shortLabel: '标准 72h',
    badge: 'STANDARD 72H',
    subtitle: '经典三日极寒 · 72h 救援直升机降落',
    targetHours: 72,
    isEndless: false,
    tempOffsetC: 0,
    fuelBurnMult: 1.0,
    coldDrainMult: 1.0,
    hazardRateMult: 1.0,
    resourceYieldMult: 1.0,
    scoreMult: 1.0,
  },
  extreme: {
    id: 'extreme',
    label: '极寒硬核 -100°C',
    shortLabel: '硬核 -100°C',
    badge: 'EXTREME -100°C',
    subtitle: '骤冷 -100°C+ · 燃煤加速 · 暴雪危机频发 · 1.65×积分',
    targetHours: 72,
    isEndless: false,
    tempOffsetC: -12.0,
    fuelBurnMult: 1.14,
    coldDrainMult: 1.14,
    hazardRateMult: 1.25,
    resourceYieldMult: 1.0,
    scoreMult: 1.65,
  },
  endless: {
    id: 'endless',
    label: '无尽极寒',
    shortLabel: '无尽极寒',
    badge: 'ENDLESS FROST',
    subtitle: '72h 后每 24h 袭来更强「极夜冰潮」与补给空投 · 冲刺极限小时数',
    targetHours: Number.POSITIVE_INFINITY,
    isEndless: true,
    tempOffsetC: -2,
    fuelBurnMult: 1.04,
    coldDrainMult: 1.04,
    hazardRateMult: 1.08,
    resourceYieldMult: 1.05,
    scoreMult: 1.25,
  },
  daily: {
    id: 'daily',
    label: '每日暴雪种子',
    shortLabel: '每日种子',
    badge: 'DAILY SEED',
    subtitle: '按当日日期锁定地标倍率、冷锋排期与每日生存徽章 · 1.35×积分',
    targetHours: 72,
    isEndless: false,
    tempOffsetC: 0,
    fuelBurnMult: 1.02,
    coldDrainMult: 1.02,
    hazardRateMult: 1.05,
    resourceYieldMult: 1.0,
    scoreMult: 1.35,
  },
};

export const DIFFICULTY_ORDER: DifficultyMode[] = ['normal', 'extreme', 'endless', 'daily'];

export const MUTATOR_ORDER: MutatorId[] = [
  'whiteout_marathon',
  'wolfpack_frenzy',
  'resource_drought',
];

export const MUTATOR_DEFS: Record<MutatorId, MutatorDef> = {
  whiteout_marathon: {
    id: 'whiteout_marathon',
    label: '极夜白化',
    shortLabel: '极夜白化',
    icon: '❄️',
    scoreBonus: 0.25,
    desc: '暴雪寒潮更密集猛烈 · 额外骤冷 -6°C · 结算积分 +25%',
  },
  wolfpack_frenzy: {
    id: 'wolfpack_frenzy',
    label: '群狼环伺',
    shortLabel: '群狼环伺',
    icon: '🐺',
    scoreBonus: 0.25,
    desc: '雪狼更早出没且刷新间隔缩短 35% · 结算积分 +25%',
  },
  resource_drought: {
    id: 'resource_drought',
    label: '物资枯竭',
    shortLabel: '物资枯竭',
    icon: '⛽',
    scoreBonus: 0.3,
    desc: '初始储备 -20% · 资源点再生放缓 · 结算积分 +30%',
  },
};

export function computeMutatorScoreMult(mutators?: readonly MutatorId[]): number {
  if (!mutators || mutators.length === 0) return 1;
  const seen = new Set<MutatorId>();
  let bonus = 0;
  for (const id of mutators) {
    if (seen.has(id)) continue;
    const def = MUTATOR_DEFS[id];
    if (def) {
      seen.add(id);
      bonus += def.scoreBonus;
    }
  }
  return Math.round((1 + bonus) * 100) / 100;
}

export const FULL_MUTATOR_SCORE_MULT = 1.8;

export function isFullMutatorCombo(mutators?: readonly MutatorId[]): boolean {
  if (!mutators || mutators.length < MUTATOR_ORDER.length) return false;
  const set = new Set(mutators);
  return MUTATOR_ORDER.every((id) => set.has(id));
}

export const THERMAL_VISION_SPEC = {
  transitionDurationSec: 0.35,
} as const;

export const HIGHLIGHT_SNAPSHOT_SPEC = {
  maxCount: 3,
  width: 320,
  height: 200,
  jpegQuality: 0.78,
} as const;

export const POLAROID_EXPORT_SPEC = {
  width: 640,
  height: 460,
  maxGalleryFrames: 3,
} as const;

export const POLAROID_CONTACT_SHEET_SPEC = {
  width: 1280,
  height: 960,
  frameCodes: ['01A', '02A', '03A', 'LOG'] as const,
} as const;

export const POLAROID_AVATAR_MEDAL_SPEC = {
  size: 720,
  safeRadiusRatio: 0.455,
} as const;

export const POLAROID_STORY_POSTER_SPEC = {
  width: 1080,
  height: 1920,
} as const;

export const FOOTPRINT_WARMTH_SPEC = {
  exitWarmWindowSec: 3.5,
  brazierWarmWindowSec: 3.0,
  coolDurationSec: 4.5,
  breathThresholdTempC: -40,
} as const;

export const DAILY_WIN_HISTORY_MAX_DAYS = 30;
export const DAILY_CALENDAR_STRIP_DAYS = 7;
export const DAILY_CALENDAR_HEATMAP_DAYS = 30;

export const POLAROID_FRAME_STYLE_ORDER: PolaroidFrameStyleId[] = [
  'classic_ivory',
  'darkroom_noir',
  'aurora_frost',
];

export const POLAROID_FRAME_STYLES: Record<PolaroidFrameStyleId, PolaroidFrameStyleDef> = {
  classic_ivory: {
    id: 'classic_ivory',
    label: '经典白边',
    shortLabel: '经典白边',
    borderBg: '#f6f2e8',
    borderStroke: '#e2d7c3',
    innerStroke: '#1e293b',
    captionColor: '#1e293b',
    stampColor: '#64748b',
    accentGlow: 'rgba(246, 242, 232, 0.34)',
  },
  darkroom_noir: {
    id: 'darkroom_noir',
    label: '暗房黑边',
    shortLabel: '暗房黑边',
    borderBg: '#12161f',
    borderStroke: '#3b485e',
    innerStroke: '#475569',
    captionColor: '#f8fafc',
    stampColor: '#f59e0b',
    accentGlow: 'rgba(245, 158, 11, 0.30)',
  },
  aurora_frost: {
    id: 'aurora_frost',
    label: '极光霜边',
    shortLabel: '极光霜边',
    borderBg: '#0c233a',
    borderStroke: '#38bdf8',
    innerStroke: '#2dd4bf',
    captionColor: '#e0f7ff',
    stampColor: '#5eead4',
    accentGlow: 'rgba(56, 242, 200, 0.36)',
  },
};

export const POLAROID_FILTER_ORDER: PolaroidFilterId[] = [
  'original',
  'arctic_cyan',
  'hearth_gold',
  'noir_film',
];

export const POLAROID_FILTERS: Record<PolaroidFilterId, PolaroidFilterDef> = {
  original: {
    id: 'original',
    label: '原片写实',
    shortLabel: '原片',
    cssFilter: 'none',
    vignetteRgba: 'rgba(15, 23, 42, 0.14)',
    vignetteStrength: 0.14,
  },
  arctic_cyan: {
    id: 'arctic_cyan',
    label: '极寒蓝调',
    shortLabel: '极寒蓝调',
    cssFilter: 'contrast(1.12) saturate(1.16) hue-rotate(-10deg) brightness(1.01)',
    vignetteRgba: 'rgba(8, 36, 78, 0.42)',
    vignetteStrength: 0.42,
  },
  hearth_gold: {
    id: 'hearth_gold',
    label: '炉火暖金',
    shortLabel: '炉火暖金',
    cssFilter: 'contrast(1.08) saturate(1.26) sepia(0.28) brightness(1.04)',
    vignetteRgba: 'rgba(86, 36, 8, 0.36)',
    vignetteStrength: 0.36,
  },
  noir_film: {
    id: 'noir_film',
    label: '胶片高反差',
    shortLabel: '高反差',
    cssFilter: 'grayscale(0.76) contrast(1.38) brightness(0.96)',
    vignetteRgba: 'rgba(6, 8, 14, 0.50)',
    vignetteStrength: 0.5,
  },
};

export const POLAROID_CAPTION_PRESETS: readonly string[] = [
  '-85°C 炉火未熄',
  '暴雪破晓 · 幸存见证',
  '1.80× 满词条远征',
];

export const POLAROID_CAPTION_MAX_LEN = 28;

export const HUD_SETTINGS_STORAGE_KEY = 'frostfall_3d_hud_settings_v1';

export const BUNKER_BOUNDS = {
  minX: -4.4,
  maxX: 4.4,
  minZ: -3.6,
  maxZ: 3.6,
  wallHeight: 3.1,
  roofPeakY: 5.1,
  doorCenterX: 0,
  doorHalfWidth: 1.15,
  doorZ: 3.6,
  furnaceX: 0,
  furnaceZ: -1.1,
  stockpileX: -2.7,
  stockpileZ: 1.5,
  kitchenX: 2.35,
  kitchenZ: 1.5,
} as const;

export const INITIAL_STOCKPILE: ResourceBag = {
  coal: 10,
  wood: 8,
  food: 6,
  meds: 2,
};

export const ACTION_COSTS = {
  addCoalAmount: 2,
  addCoalFuelGain: 28,
  repairWindowWood: 2,
  feedSurvivorFood: 2,
  healSurvivorMeds: 1,
  brazierBuildWood: 4,
  brazierBuildCoal: 3,
  brazierStokeCoal: 1,
  radioTowerWood: 8,
  radioTowerCoal: 6,
  sledBuildWood: 4,
  sledBuildCoal: 2,
  flareLaunchCoal: 2,
  flareLaunchWood: 1,
} as const;

export const RADAR_STATION_SPEC = {
  id: 'radar_north',
  x: 0,
  z: -24.5,
  interactRadius: 5.0,
  fuelPackCoal: 8,
  fuelPackMeds: 2,
  forecastDurationHours: 24,
  recalibrateCooldownHours: 24,
  scoreBonus: 320,
  title: '北极气象雷达站',
  benefit: '校准后揭示未来 24h 暴雪/冰震/空投精准倒计时 + 高能燃料包 (+8🪨 +2💊)',
} as const;

export const METRO_SHELTER_SPEC = {
  id: 'metro_se',
  x: 20.5,
  z: 18.5,
  shelterRadius: 5.4,
  /** Reduces outdoor warmth loss by 45% inside sunken metro entrance */
  warmthDrainMultiplier: 0.55,
  title: '冰封地下铁入口',
  benefit: '下沉罩棚避风减缓 45% 失温 · 产出高价值军粮罐头与急救药包',
} as const;

export const OVERPASS_SPEC = {
  id: 'overpass_nw',
  x: -21.5,
  z: -18.5,
  title: '冰封高架断桥',
  benefit: '远端高风险高回报 · 工业废料与精煤箱 (双倍采集效率)',
} as const;

export const ENDLESS_WAVE_SPEC = {
  startHour: 72,
  waveIntervalHours: 24,
  tempDropPerWaveC: -11.5,
  iceTideDurationSec: 18,
  iceTideTempPenaltyC: -8.5,
  waveScoreBonus: 350,
} as const;

export const UPGRADE_SPECS: Record<FacilityKey, Record<2 | 3 | 4, UpgradeSpec>> = {
  furnace: {
    2: {
      level: 2,
      wood: 6,
      coal: 6,
      title: '铸铁加压炉 Lv.2',
      benefit: '热力+45% · 融雪圈扩大',
    },
    3: {
      level: 3,
      wood: 10,
      coal: 10,
      title: '双管蒸汽锅炉 Lv.3',
      benefit: '抵御 -85°C · 极速回温',
    },
    4: {
      level: 4,
      wood: 14,
      coal: 16,
      title: '高压双罐蒸汽核心 Lv.4',
      benefit: '热网全开 · 压力阀增压 · 外炉续热',
    },
  },
  walls: {
    2: {
      level: 2,
      wood: 8,
      coal: 3,
      title: '钢木保温墙 Lv.2',
      benefit: '漏热-38% · 抗裂翻倍',
    },
    3: {
      level: 3,
      wood: 12,
      coal: 6,
      title: '铆钉装甲防寒墙 Lv.3',
      benefit: '漏热-65% · 暴雪坚壁',
    },
    4: {
      level: 4,
      wood: 16,
      coal: 10,
      title: '暖管钢甲堡垒墙 Lv.4',
      benefit: '漏热-82% · 暖气环管 · 抗冰震',
    },
  },
  beds: {
    2: {
      level: 2,
      wood: 6,
      coal: 2,
      title: '厚毡行军床 Lv.2',
      benefit: '幸存者抗寒与回血+50%',
    },
    3: {
      level: 3,
      wood: 10,
      coal: 4,
      title: '双层保暖营床 Lv.3',
      benefit: '极寒免疫感冒 · 高效休养',
    },
    4: {
      level: 4,
      wood: 14,
      coal: 8,
      title: '恒温医疗双层床 Lv.4',
      benefit: '医疗支架 · 全员恒温疾速回血',
    },
  },
};

export const RADIO_TOWER_SPEC = {
  wood: ACTION_COSTS.radioTowerWood,
  coal: ACTION_COSTS.radioTowerCoal,
  title: '屋顶无线电求救塔',
  benefit: '雷达脉冲 · 提前预警冷锋/空投/遇险者',
} as const;

export const SLED_SPEC = {
  wood: ACTION_COSTS.sledBuildWood,
  coal: ACTION_COSTS.sledBuildCoal,
  baseCapacity: 24,
  sledCapacity: 36,
  speedMultiplier: 0.91,
  ropeLength: 1.48,
  title: '蒸汽木制手拉雪橇',
  benefit: '背包容量 24→36 · 双滑轨拖行 · 雪地滑行惯性',
} as const;

export const FLARE_SPEC = {
  unlockHour: 66,
  coal: ACTION_COSTS.flareLaunchCoal,
  wood: ACTION_COSTS.flareLaunchWood,
  scoreBonus: 450,
  launchX: 0,
  launchY: 4.85,
  launchZ: 2.35,
  peakY: 22.5,
  flightDurationSec: 4.2,
  glowDurationSec: 26.0,
  title: '发射屋顶信号弹',
  benefit: '照亮暴雪夜空 · 锁定救援直升机 · +450 救援分',
} as const;

export const SLED_DOG_SPEC = {
  name: '风雪',
  barkRadius: 8.5,
  barkCooldownSec: 14.0,
  sniffRadius: 10.0,
  petRadius: 3.4,
  petCooldownSec: 25.0,
  petJoyDurationSec: 2.6,
  petWarmthBonus: 4.5,
  petSurvivorWarmthBonus: 3.5,
  followDist: 1.55,
  runSpeed: 6.4,
  hearthNapX: 1.25,
  hearthNapZ: 0.35,
} as const;

export interface BuriedCacheBlueprint {
  id: string;
  label: string;
  x: number;
  z: number;
  coal: number;
  meds: number;
  food: number;
  wood: number;
}

export const BURIED_CACHE_SPEC = {
  digRadius: 3.1,
  scoreBonus: 140,
  maxSlots: 3,
} as const;

/** 3 outer-snowfield buried supply cache snow-mounds discoverable by Arctic Husky "风雪" */
export const BURIED_CACHE_BLUEPRINTS: BuriedCacheBlueprint[] = [
  {
    id: 'cache_east_drift',
    label: '东坡雪下补给箱',
    x: 10.2,
    z: 11.4,
    coal: 4,
    meds: 1,
    food: 2,
    wood: 1,
  },
  {
    id: 'cache_west_ridge',
    label: '西岭掩埋军需箱',
    x: -15.5,
    z: 0.8,
    coal: 3,
    meds: 2,
    food: 2,
    wood: 2,
  },
  {
    id: 'cache_north_hollow',
    label: '北坳冰封急救箱',
    x: -5.8,
    z: -14.8,
    coal: 4,
    meds: 2,
    food: 3,
    wood: 0,
  },
];

export const ONBOARDING_SPEC = {
  autoDismissSec: 45,
  completeDismissDelaySec: 4.5,
} as const;

export const SURVIVAL_LOG_MAX_ENTRIES = 40;

export function formatGameHourClock(hours: number): string {
  const safe = Math.max(0, Number.isFinite(hours) ? hours : 0);
  const totalMinutes = Math.floor(safe * 60 + 1e-4);
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export const RESCUE_LANDING = {
  padX: 1.6,
  padZ: 8.4,
  boardRadius: 1.55,
} as const;

export const BRAZIER_SPEC = {
  wood: ACTION_COSTS.brazierBuildWood,
  coal: ACTION_COSTS.brazierBuildCoal,
  stokeCoal: ACTION_COSTS.brazierStokeCoal,
  maxMeltRadius: 4.9,
  warmthRadius: 5.1,
  wolfRepelRadius: 6.4,
  title: '室外暖炉灯柱',
  benefit: '融出热网暖圈 · 减缓失温 · 驱离雪狼',
} as const;

export interface BrazierBlueprint {
  id: string;
  label: string;
  x: number;
  z: number;
}

/** Up to 4 outdoor Steam Heat Brazier slots forming a Frostpunk heat network */
export const BRAZIER_BLUEPRINTS: BrazierBlueprint[] = [
  { id: 'brazier_west', label: '西路暖炉灯柱', x: -8.2, z: 4.8 },
  { id: 'brazier_east', label: '东路暖炉灯柱', x: 8.6, z: 4.2 },
  { id: 'brazier_south', label: '南街暖炉灯柱', x: -1.8, z: 10.6 },
  { id: 'brazier_north', label: '北坡暖炉灯柱', x: 8.8, z: -6.8 },
];

export interface LandmarkBlueprint {
  id: string;
  kind: LandmarkKind;
  label: string;
  resource: ResourceType;
  bonusResource?: ResourceType;
  x: number;
  z: number;
  radius: number;
  maxRemaining: number;
  startsActive: boolean;
  yieldPerCycle?: number;
  farLandmark?: boolean;
}

export const LANDMARK_BLUEPRINTS: LandmarkBlueprint[] = [
  {
    id: 'timber_west',
    kind: 'timber_yard',
    label: '工地原木堆',
    resource: 'wood',
    x: -11.5,
    z: 6.5,
    radius: 3.1,
    maxRemaining: 14,
    startsActive: true,
    yieldPerCycle: 1,
  },
  {
    id: 'coal_east',
    kind: 'coal_pit',
    label: '露天煤矿堆',
    resource: 'coal',
    x: 11.8,
    z: 5.2,
    radius: 3.2,
    maxRemaining: 16,
    startsActive: true,
    yieldPerCycle: 1,
  },
  {
    id: 'market_south',
    kind: 'supermarket',
    label: '废弃超市货架',
    resource: 'food',
    bonusResource: 'wood',
    x: -3.2,
    z: 14.5,
    radius: 3.4,
    maxRemaining: 12,
    startsActive: true,
    yieldPerCycle: 1,
  },
  {
    id: 'coal_north_east',
    kind: 'coal_pit',
    label: '北坡焦炭堆',
    resource: 'coal',
    bonusResource: 'wood',
    x: 14.5,
    z: -10.5,
    radius: 3.1,
    maxRemaining: 16,
    startsActive: true,
    yieldPerCycle: 1,
  },
  {
    id: 'pharmacy_north_west',
    kind: 'pharmacy',
    label: '药房废墟',
    resource: 'meds',
    bonusResource: 'food',
    x: -14.8,
    z: -9.8,
    radius: 3.2,
    maxRemaining: 8,
    startsActive: true,
    yieldPerCycle: 1,
  },
  {
    id: 'airdrop_far',
    kind: 'airdrop',
    label: '军用降落伞空投箱',
    resource: 'coal',
    bonusResource: 'food',
    x: 16.5,
    z: 16.0,
    radius: 3.4,
    maxRemaining: 12,
    startsActive: false,
    yieldPerCycle: 1,
  },
  // === v5.0 3 Far 3D Expedition Landmarks ===
  {
    id: OVERPASS_SPEC.id,
    kind: 'overpass',
    label: '冰封高架桥 · 精煤箱',
    resource: 'coal',
    bonusResource: 'wood',
    x: OVERPASS_SPEC.x,
    z: OVERPASS_SPEC.z,
    radius: 4.2,
    maxRemaining: 22,
    startsActive: true,
    yieldPerCycle: 2,
    farLandmark: true,
  },
  {
    id: METRO_SHELTER_SPEC.id,
    kind: 'metro',
    label: '地下铁入口 · 军粮药箱',
    resource: 'food',
    bonusResource: 'meds',
    x: METRO_SHELTER_SPEC.x,
    z: METRO_SHELTER_SPEC.z,
    radius: 4.2,
    maxRemaining: 16,
    startsActive: true,
    yieldPerCycle: 2,
    farLandmark: true,
  },
  {
    id: RADAR_STATION_SPEC.id,
    kind: 'radar_station',
    label: '气象雷达站 · 高能燃料',
    resource: 'coal',
    bonusResource: 'meds',
    x: RADAR_STATION_SPEC.x,
    z: RADAR_STATION_SPEC.z,
    radius: 4.5,
    maxRemaining: 14,
    startsActive: true,
    yieldPerCycle: 2,
    farLandmark: true,
  },
];

export const WINDOW_BLUEPRINTS = [
  {
    id: 'win_west',
    label: '西侧防寒窗',
    side: 'west' as const,
    x: -4.4,
    z: 0.2,
  },
  {
    id: 'win_east',
    label: '东侧防寒窗',
    side: 'east' as const,
    x: 4.4,
    z: 0.2,
  },
  {
    id: 'win_south_east',
    label: '南侧观察窗',
    side: 'south_east' as const,
    x: 2.5,
    z: 3.6,
  },
];

export const SURVIVOR_JOB_ORDER: SurvivorJob[] = ['stoke', 'repair', 'cook', 'patrol', 'rest'];

export const SURVIVOR_JOB_META: Record<
  SurvivorJob,
  { label: string; icon: string; shortDesc: string; color: string }
> = {
  stoke: {
    label: '添煤',
    icon: '🔥',
    shortDesc: '燃料偏低自动添煤',
    color: '#fb923c',
  },
  repair: {
    label: '修窗',
    icon: '🔨',
    shortDesc: '破窗自动挥锤钉板',
    color: '#60a5fa',
  },
  cook: {
    label: '做饭',
    icon: '🍲',
    shortDesc: '熬热汤降饥饿微回温',
    color: '#34d399',
  },
  patrol: {
    label: '巡逻',
    icon: '🧭',
    shortDesc: '门口侦察带回煤木',
    color: '#facc15',
  },
  rest: {
    label: '休息',
    icon: '💤',
    shortDesc: '卧床休养快速保暖',
    color: '#a78bfa',
  },
};

export const SURVIVOR_BLUEPRINTS = [
  {
    id: 'surv_chen',
    name: '老陈',
    role: '锅炉工',
    x: -1.7,
    z: -0.9,
    facing: 1.2,
    coatColor: 0x3b82f6,
    defaultJob: 'stoke' as SurvivorJob,
  },
  {
    id: 'surv_lin',
    name: '小林',
    role: '医护员',
    x: 1.8,
    z: -0.7,
    facing: -1.3,
    coatColor: 0x10b981,
    defaultJob: 'cook' as SurvivorJob,
  },
];

export interface RescuableSurvivorBlueprint {
  distressId: string;
  survivorId: string;
  name: string;
  role: string;
  homeX: number;
  homeZ: number;
  coatColor: number;
  defaultJob: SurvivorJob;
  spawnX: number;
  spawnZ: number;
  triggerHour: number;
}

/** Up to 2 snowfield distress survivors who can be rescued and escorted into the bunker */
export const RESCUABLE_SURVIVOR_BLUEPRINTS: RescuableSurvivorBlueprint[] = [
  {
    distressId: 'distress_amei',
    survivorId: 'surv_amei',
    name: '阿梅',
    role: '木工厨娘',
    homeX: -1.55,
    homeZ: -2.25,
    coatColor: 0xe879f9,
    defaultJob: 'repair',
    spawnX: -12.6,
    spawnZ: 12.4,
    triggerHour: 22,
  },
  {
    distressId: 'distress_zhou',
    survivorId: 'surv_zhou',
    name: '老周',
    role: '极地侦察员',
    homeX: 1.65,
    homeZ: -2.25,
    coatColor: 0xf59e0b,
    defaultJob: 'patrol',
    spawnX: 13.6,
    spawnZ: -3.4,
    triggerHour: 40,
  },
];

export const WOLF_BLUEPRINTS = [
  { id: 'wolf_1', homeX: -14.2, homeZ: 2.0 },
  { id: 'wolf_2', homeX: 14.5, homeZ: 9.8 },
  { id: 'wolf_3', homeX: 4.5, homeZ: -14.2 },
];

export const ICE_CRACK_SLOTS = [
  { id: 'crack_1', x: -7.6, z: 9.2, angle: 0.42, length: 6.2 },
  { id: 'crack_2', x: 9.4, z: 8.6, angle: -0.58, length: 6.8 },
  { id: 'crack_3', x: -10.4, z: -5.4, angle: 1.15, length: 6.0 },
  { id: 'crack_4', x: 7.2, z: -11.2, angle: -0.25, length: 6.5 },
];

export const ACHIEVEMENT_DEFS: AchievementDef[] = [
  {
    id: 'first_flame',
    title: '薪火初燃',
    desc: '首次向避难所主炉添加煤炭，点亮极寒火种',
    icon: '🔥',
    tier: 'bronze',
  },
  {
    id: 'steam_fortress',
    title: '蒸汽堡垒 Lv4',
    desc: '主炉、防寒墙与营床全部升级至 Lv.4 蒸汽终态',
    icon: '🏰',
    tier: 'gold',
  },
  {
    id: 'snow_savior',
    title: '雪地救星',
    desc: '营救全部雪原遇险者并让 4 名幸存者全员存活',
    icon: '🆘',
    tier: 'silver',
  },
  {
    id: 'heat_network',
    title: '极寒热网',
    desc: '建成并同时点亮全部 4 座室外暖炉灯柱',
    icon: '🏮',
    tier: 'silver',
  },
  {
    id: 'steam_sled',
    title: '蒸汽雪橇',
    desc: '打造蒸汽木制手拉雪橇，将单次载重扩至 36',
    icon: '🛷',
    tier: 'bronze',
  },
  {
    id: 'lone_radar',
    title: '孤胆雷达',
    desc: '深入极北暴雪成功校准北极气象雷达站',
    icon: '📡',
    tier: 'silver',
  },
  {
    id: 'signal_sky',
    title: '信号冲天',
    desc: '在 66 小时后成功发射屋顶求救信号弹',
    icon: '🎆',
    tier: 'silver',
  },
  {
    id: 'hardcore_icebreaker',
    title: '硬核破冰 -100°C',
    desc: '在「极寒硬核 -100°C」模式下坚持 72 小时通关',
    icon: '🧊',
    tier: 'legend',
  },
  {
    id: 'century_watch',
    title: '百小时守夜人',
    desc: '在无尽极寒中单局坚持达到 100 小时以上',
    icon: '🌌',
    tier: 'legend',
  },
  {
    id: 'flawless_rescue',
    title: '零伤完美救援',
    desc: '72 小时获胜时全员存活且无任何人员重伤或倒下',
    icon: '🏅',
    tier: 'gold',
  },
  {
    id: 'daily_champion',
    title: '每日冠军',
    desc: '在「每日暴雪种子」模式下完成 72 小时救援通关',
    icon: '🏆',
    tier: 'gold',
  },
  {
    id: 'icequake_survivor',
    title: '冰震幸存者',
    desc: '成功挺过极地冰震冷锋且无幸存者阵亡',
    icon: '⚡',
    tier: 'bronze',
  },
];

export const PHOTO_FILTERS: Record<
  PhotoFilterId,
  { id: PhotoFilterId; label: string; cssFilter: string; tintColor: string; tintAlpha: number }
> = {
  arctic_blue: {
    id: 'arctic_blue',
    label: '极寒蓝调',
    cssFilter: 'contrast(1.1) saturate(1.12) hue-rotate(-8deg) brightness(1.02)',
    tintColor: 'rgba(56, 189, 248, 0.12)',
    tintAlpha: 0.12,
  },
  hearth_gold: {
    id: 'hearth_gold',
    label: '炉火暖金',
    cssFilter: 'contrast(1.08) saturate(1.22) sepia(0.18) brightness(1.04)',
    tintColor: 'rgba(251, 146, 60, 0.14)',
    tintAlpha: 0.14,
  },
  film_contrast: {
    id: 'film_contrast',
    label: '胶片高反差',
    cssFilter: 'contrast(1.28) saturate(0.86) brightness(0.98)',
    tintColor: 'rgba(15, 23, 42, 0.12)',
    tintAlpha: 0.12,
  },
};

export const PHOTO_FILTER_ORDER: PhotoFilterId[] = ['arctic_blue', 'hearth_gold', 'film_contrast'];

export const RESOURCE_META: Record<
  ResourceType,
  { label: string; icon: string; color: string; hex: number }
> = {
  coal: { label: '煤炭', icon: '🪨', color: '#f97316', hex: 0x262930 },
  wood: { label: '木材', icon: '🪵', color: '#d97706', hex: 0x8b5a2b },
  food: { label: '食物', icon: '🥫', color: '#22c55e', hex: 0x22c55e },
  meds: { label: '药品', icon: '💊', color: '#ef4444', hex: 0xef4444 },
};

export const CHECKPOINT_SPEC = {
  storageKey: 'frostfall_3d_checkpoint_v1',
  version: 1 as const,
  autoSaveIntervalHours: 6,
} as const;

export const SURVIVOR_BANTER_SPEC = {
  maxActive: 2,
  globalCooldownSec: 6.5,
  perSurvivorCooldownSec: 16,
  ambientIntervalSec: 18,
  durationSec: 4.4,
} as const;

/** Personality-driven Chinese indoor dialogue lines (<= 12 chars) for all 4 survivors */
export const SURVIVOR_BANTER_LINES: Record<
  string,
  Record<SurvivorBanterTrigger, readonly string[]>
> = {
  surv_chen: {
    blizzard: ['炉压稳住了，别怕', '风再大也吹不灭这炉'],
    stoke: ['这煤够旺，屋里暖多了', '火势起来了，好极！'],
    pet_dog: ['风雪这小子真机灵', '烤暖了再去巡一圈'],
    rescue: ['进来烤火，大伙搭把手', '多双厚手，炉子更稳'],
    flare: ['信号冲天了！直升机稳了', '撑住最后几小时！'],
    endless: ['极夜又来？咱接着扛！', '锅炉满压，不怕冰潮'],
    ambient: ['炉压稳住了，别怕', '听这蒸汽声多踏实'],
  },
  surv_lin: {
    blizzard: ['外头好冷，快喝口热汤', '窗户封紧些，别着凉'],
    stoke: ['热汤出锅，快暖暖！', '炉火一旺，汤都香了'],
    pet_dog: ['乖风雪，留块肉干给你', '小家伙毛都烤蓬松啦'],
    rescue: ['快坐下，先喝碗姜汤！', '太好了，又救回一位！'],
    flare: ['红光照亮屋顶了！有救啦', '大家收拾行李准备撤！'],
    endless: ['口粮够吃，我继续守灶', '越冷越得吃口热乎的'],
    ambient: ['热汤出锅，快暖暖！', '锅里一直温着姜汤呢'],
  },
  surv_mei: {
    blizzard: ['外头这风真够呛', '木板钉牢了，放心吧'],
    stoke: ['总算暖和了，手都僵了', '这炉火烧得真解气'],
    pet_dog: ['嘿，别蹭我一裤腿雪', '风雪比咱还抗冻呢'],
    rescue: ['又添新伙计，屋里热闹了', '搭把手把门栓顶稳！'],
    flare: ['信号弹真亮，总算熬出头', '这回肯定能飞出雪原！'],
    endless: ['极夜算啥，墙还结实着', '冰潮再狠我也顶得住'],
    ambient: ['外头这风真够呛', '门窗缝我都细细查过了'],
  },
  surv_zhou: {
    blizzard: ['这寒潮得有八级风了', '风向偏北，出门贴紧炉圈'],
    stoke: ['暖流散开了，视野都清了', '锅炉满档，能见度好多了'],
    pet_dog: ['风雪鼻子比雷达还灵！', '有这好搭档雪地不慌'],
    rescue: ['幸亏定位准，大伙齐了', '全员到齐，士气拉满！'],
    flare: ['雷达锁住航线了，准备登机', '红焰穿透云层了！'],
    endless: ['雷达扫到补给点了！', '极夜波次逼近，我盯紧外头'],
    ambient: ['雷达扫到补给点了！', '北坡气压有点不对劲'],
  },
};

/**
 * Temperature curve across 0..72h+ supporting Normal, Extreme (-100°C+), Endless Frost waves & Daily Seed offsets.
 * Day 1: -23 -> -35°C | Day 2: -35 -> -63°C | Day 3: -63 -> -88°C | Endless 72h+: progressive Polar Night drops.
 */
export function computeOutsideTempC(
  hours: number,
  surgeActive: boolean,
  icequakeActive = false,
  difficulty: DifficultyMode = 'normal',
  endlessWave = 0,
  dailyTempOffset = 0,
  iceTideActive = false
): number {
  const h = Math.max(0, hours);
  let base: number;
  if (h < 24) {
    const t = h / 24;
    base = -23 - t * 12;
  } else if (h < 48) {
    const t = (h - 24) / 24;
    base = -35 - t * 28;
  } else if (h <= 72) {
    const t = (h - 48) / 24;
    base = -63 - t * 25;
  } else {
    // Endless Frost beyond 72h: progressive Polar Night chill every 24h wave (capped cleanly at -180°C)
    const extraHours = h - 72;
    const waveDrop = Math.max(0, endlessWave) * ENDLESS_WAVE_SPEC.tempDropPerWaveC;
    const gradual = -Math.min(24, (extraHours / 24) * 3.8);
    base = Math.max(-180, -88 + gradual + waveDrop * 0.95);
  }

  const profileOffset = DIFFICULTY_PROFILES[difficulty]?.tempOffsetC ?? 0;
  const hourOfDay = h % 24;
  const nightWave = Math.cos(((hourOfDay - 3) / 24) * Math.PI * 2);
  const diurnal = nightWave > 0 ? -nightWave * 5.5 : 0;
  const surge = surgeActive ? -9.5 : 0;
  const quake = icequakeActive ? -7.5 : 0;
  const tide = iceTideActive ? ENDLESS_WAVE_SPEC.iceTideTempPenaltyC : 0;
  return Math.round((base + profileOffset + dailyTempOffset + diurnal + surge + quake + tide) * 10) / 10;
}
