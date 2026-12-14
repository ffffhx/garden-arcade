import * as THREE from 'three';
import {
  ACHIEVEMENT_DEFS,
  ACTION_COSTS,
  BRAZIER_SPEC,
  DAILY_CALENDAR_HEATMAP_DAYS,
  DAILY_CALENDAR_STRIP_DAYS,
  DIFFICULTY_ORDER,
  DIFFICULTY_PROFILES,
  FLARE_SPEC,
  FULL_MUTATOR_SCORE_MULT,
  MUTATOR_DEFS,
  MUTATOR_ORDER,
  PHOTO_FILTERS,
  PHOTO_FILTER_ORDER,
  RADAR_STATION_SPEC,
  RADIO_TOWER_SPEC,
  RESOURCE_META,
  SLED_SPEC,
  SURVIVOR_JOB_META,
  UPGRADE_SPECS,
  WORLD_CONFIG,
  computeMutatorScoreMult,
} from '../config';
import { computeDailySeedInfo, getTodayDateString } from '../prng';
import { getRecentDailyCheckInDays, loadFrostfallStats } from '../storage';
import type {
  AchievementDef,
  AchievementWallTab,
  ActionHint,
  CheckpointMeta,
  CompassThermalDebugState,
  DailyCalendarRange,
  DefeatReason,
  DifficultyMode,
  FacilityKey,
  FarLandmarkKind,
  GameMode,
  GameStateSnapshot,
  HighlightSnapshot,
  HudSettingsState,
  MutatorId,
  PhotoFilterId,
  PhotoModeState,
  PlayerActionRequest,
  RenderQualityMode,
  ResourceType,
  ShareCardLayout,
  SurvivalLogEntry,
} from '../types';
import { TacticalCompass } from './compass';
import {
  CHRONICLE_HEIGHT,
  POSTCARD_HEIGHT,
  POSTCARD_WIDTH,
  copyShareSummaryText,
  preloadHighlightImages,
  renderSurvivalPostcard,
  shareOrDownloadSurvivalPostcard,
} from './shareCard';

export type WorldPopupTone = 'resource' | 'warm' | 'good' | 'upgrade' | 'danger';

export interface WorldPopupRequest {
  text: string;
  x: number;
  y?: number;
  z: number;
  tone?: WorldPopupTone;
  duration?: number;
}

interface WorldPopupSlot {
  el: HTMLElement;
  active: boolean;
  wx: number;
  wy: number;
  wz: number;
  age: number;
  duration: number;
  riseY: number;
  offsetX: number;
  offsetY: number;
  tone: WorldPopupTone;
}

interface EdgeArrowSlot {
  el: HTMLElement;
  chevronEl: HTMLElement;
  iconEl: HTMLElement;
  labelEl: HTMLElement;
  distEl: HTMLElement;
  visible: boolean;
}

export interface BanterBubbleRenderItem {
  id: number;
  survivorName: string;
  text: string;
  screenX: number;
  screenY: number;
  opacity: number;
  visible: boolean;
}

interface BanterBubbleSlot {
  el: HTMLDivElement;
  speakerEl: HTMLSpanElement;
  textEl: HTMLSpanElement;
  visible: boolean;
  lastSpeaker: string;
  lastText: string;
}

interface SurvivorChipRefs {
  root: HTMLDivElement;
  statusEl: HTMLSpanElement;
  nameEl: HTMLSpanElement;
  barFillEl: HTMLSpanElement;
  jobBtn: HTMLButtonElement;
}

const MAX_WORLD_POPUPS = 16;
const MAX_EDGE_ARROWS = 6;
const MAX_BANTER_BUBBLES = 2;
const MAX_COMPASS_CACHES = 6;
const COMPASS_MAP_RADIUS = 37.5;
const COMPASS_WORLD_EXTENT = WORLD_CONFIG.playRadius + 1.5;
const COMPASS_MAP_SCALE = COMPASS_MAP_RADIUS / COMPASS_WORLD_EXTENT;
const SVG_NS = 'http://www.w3.org/2000/svg';

function buildFrostRimSvgMarkup(): string {
  return `
<svg id="frost-rim-svg" class="frost-rim-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
  <defs>
    <linearGradient id="frost-crystal-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#f0f9ff" stop-opacity="0.92"/>
      <stop offset="55%" stop-color="#bae6fd" stop-opacity="0.58"/>
      <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.06"/>
    </linearGradient>
    <linearGradient id="frost-needle-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
      <stop offset="65%" stop-color="#7dd3fc" stop-opacity="0.65"/>
      <stop offset="100%" stop-color="#0284c7" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <!-- Outer corner crystalline frost ferns (strictly within outer 12% perimeter; central >85% clear) -->
  <g class="frost-rim-outer" fill="none" stroke="url(#frost-crystal-grad)" stroke-linecap="round" stroke-linejoin="round">
    <!-- Top-Left corner cluster -->
    <polygon points="0,0 135,0 82,34 40,78 0,132" fill="rgba(186,230,253,0.16)" stroke="none"/>
    <path d="M0,0 L108,88 M44,36 L82,22 M44,36 L26,76 M74,60 L104,48 M74,60 L58,92" stroke-width="2.4"/>
    <path d="M0,48 L72,42 M32,45 L52,24 M32,45 L50,64" stroke-width="1.7" opacity="0.82"/>
    <path d="M48,0 L42,74 M45,32 L24,52 M45,32 L66,50" stroke-width="1.7" opacity="0.82"/>

    <!-- Top-Right corner cluster -->
    <polygon points="1000,0 865,0 918,34 960,78 1000,132" fill="rgba(186,230,253,0.16)" stroke="none"/>
    <path d="M1000,0 L892,88 M956,36 L918,22 M956,36 L974,76 M926,60 L896,48 M926,60 L942,92" stroke-width="2.4"/>
    <path d="M1000,48 L928,42 M968,45 L948,24 M968,45 L950,64" stroke-width="1.7" opacity="0.82"/>
    <path d="M952,0 L958,74 M955,32 L976,52 M955,32 L934,50" stroke-width="1.7" opacity="0.82"/>

    <!-- Bottom-Left corner cluster -->
    <polygon points="0,1000 135,1000 82,966 40,922 0,868" fill="rgba(186,230,253,0.18)" stroke="none"/>
    <path d="M0,1000 L108,912 M44,964 L82,978 M44,964 L26,924 M74,940 L104,952 M74,940 L58,908" stroke-width="2.4"/>
    <path d="M0,952 L72,958 M32,955 L52,976 M32,955 L50,936" stroke-width="1.7" opacity="0.82"/>
    <path d="M48,1000 L42,926 M45,968 L24,948 M45,968 L66,950" stroke-width="1.7" opacity="0.82"/>

    <!-- Bottom-Right corner cluster -->
    <polygon points="1000,1000 865,1000 918,966 960,922 1000,868" fill="rgba(186,230,253,0.18)" stroke="none"/>
    <path d="M1000,1000 L892,912 M956,964 L918,978 M956,964 L974,924 M926,940 L896,952 M926,940 L942,908" stroke-width="2.4"/>
    <path d="M1000,952 L928,958 M968,955 L948,976 M968,955 L950,936" stroke-width="1.7" opacity="0.82"/>
    <path d="M952,1000 L958,926 M955,968 L976,948 M955,968 L934,950" stroke-width="1.7" opacity="0.82"/>

    <!-- Delicate mid-edge rime whiskers (strictly < 5% depth) -->
    <path d="M240,0 L256,34 L274,0 M500,0 L500,32 M486,18 L500,32 L514,18 M726,0 L744,34 L760,0" stroke-width="1.4" opacity="0.62"/>
    <path d="M240,1000 L256,966 L274,1000 M500,1000 L500,968 M486,982 L500,968 L514,982 M726,1000 L744,966 L760,1000" stroke-width="1.4" opacity="0.62"/>
    <path d="M0,290 L32,306 L0,322 M0,500 L30,500 M16,486 L30,500 L16,514 M0,678 L32,694 L0,710" stroke-width="1.4" opacity="0.62"/>
    <path d="M1000,290 L968,306 L1000,322 M1000,500 L970,500 M984,486 L970,500 L984,514 M1000,678 L968,694 L1000,710" stroke-width="1.4" opacity="0.62"/>
  </g>

  <!-- Sharp crystalline ice-crystal needles (emerge <35% warmth, pulse <25%) -->
  <g class="frost-rim-needles" fill="url(#frost-needle-grad)" stroke="rgba(240,249,255,0.75)" stroke-width="0.9">
    <!-- Top-Left needles -->
    <polygon points="0,0 164,14 96,42"/>
    <polygon points="0,0 44,96 14,164"/>
    <polygon points="56,0 116,74 88,48"/>
    <polygon points="0,56 76,114 48,86"/>
    <!-- Top-Right needles -->
    <polygon points="1000,0 836,14 904,42"/>
    <polygon points="1000,0 956,96 986,164"/>
    <polygon points="944,0 884,74 912,48"/>
    <polygon points="1000,56 924,114 952,86"/>
    <!-- Bottom-Left needles -->
    <polygon points="0,1000 164,986 96,958"/>
    <polygon points="0,1000 44,904 14,836"/>
    <polygon points="56,1000 116,926 88,952"/>
    <polygon points="0,944 76,886 48,914"/>
    <!-- Bottom-Right needles -->
    <polygon points="1000,1000 836,986 904,958"/>
    <polygon points="1000,1000 956,904 986,836"/>
    <polygon points="944,1000 884,926 912,952"/>
    <polygon points="1000,944 924,886 952,914"/>
    <!-- Perimeter ice shards -->
    <polygon points="340,0 352,48 364,0" opacity="0.68"/>
    <polygon points="636,0 648,48 660,0" opacity="0.68"/>
    <polygon points="340,1000 352,952 364,1000" opacity="0.68"/>
    <polygon points="636,1000 648,952 660,1000" opacity="0.68"/>
    <polygon points="0,395 46,406 0,418" opacity="0.65"/>
    <polygon points="0,582 46,594 0,605" opacity="0.65"/>
    <polygon points="1000,395 954,406 1000,418" opacity="0.65"/>
    <polygon points="1000,582 954,594 1000,605" opacity="0.65"/>
  </g>
</svg>`;
}

export interface HudCallbacks {
  onStart: (mode?: DifficultyMode) => void;
  onRestart: (mode?: DifficultyMode) => void;
  onSelectMode?: (mode: DifficultyMode) => void;
  onToggleMutator?: (id: MutatorId) => void;
  onToggleThermalVision?: () => void;
  onContinueEndless?: () => void;
  onAction: (req: PlayerActionRequest) => void;
  onToggleMute?: () => boolean;
  onVolumeChange?: (volume: number) => void;
  onQualityChange?: (quality: RenderQualityMode) => void;
  onCompassToggle?: (visible: boolean) => void;
  onEnterPhotoMode?: () => void;
  onExitPhotoMode?: () => void;
  onPhotoFilterChange?: (filter: PhotoFilterId) => void;
  onPhotoWatermarkToggle?: (enabled: boolean) => void;
  onPhotoCapture?: () => Promise<void> | void;
  onResolveRandomEvent?: (optionId: string) => void;
  onTogglePause?: () => void;
  onDismissOnboarding?: () => void;
  onResumeCheckpoint?: () => void;
  onClearCheckpoint?: () => void;
  onSaveCheckpoint?: () => CheckpointMeta | null;
  onOpenPolaroidGallery?: () => void;
  onReducedMotionChange?: (reduced: boolean) => void;
  getAchievements?: () => Array<AchievementDef & { unlocked: boolean }>;
  getSettings?: () => HudSettingsState;
}

export type HudControllerCallbacks = HudCallbacks;

const FACILITY_META: Record<FacilityKey, { icon: string; name: string }> = {
  furnace: { icon: '🔥', name: '熔炉' },
  walls: { icon: '🧱', name: '防寒墙' },
  beds: { icon: '🛏️', name: '保暖床' },
};

const FEATURED_LANDMARK_NAMES: Record<FarLandmarkKind, string> = {
  overpass: '高架断桥',
  metro: '地下铁入口',
  radar_station: '气象雷达站',
};

const RESOURCE_ORDER: ResourceType[] = ['coal', 'wood', 'food', 'meds'];
const FACILITY_ORDER: FacilityKey[] = ['furnace', 'walls', 'beds'];

function formatClock(
  hours: number,
  isEndless = false
): { dayLabel: string; timeStr: string; progressPct: number } {
  const safeHours = Math.max(0, isEndless ? hours : Math.min(WORLD_CONFIG.targetHours, hours));
  if (!isEndless && safeHours >= WORLD_CONFIG.targetHours) {
    return { dayLabel: 'D3', timeStr: '24:00', progressPct: 100 };
  }
  const day = Math.floor(safeHours / 24) + 1;
  const hourInDay = safeHours % 24;
  const hh = Math.floor(hourInDay);
  const mm = Math.floor((hourInDay - hh) * 60);
  const progressPct =
    isEndless && safeHours >= WORLD_CONFIG.targetHours
      ? (((safeHours - WORLD_CONFIG.targetHours) % 24) / 24) * 100
      : Math.min(100, (safeHours / WORLD_CONFIG.targetHours) * 100);
  return {
    dayLabel: `D${day}`,
    timeStr: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    progressPct,
  };
}

function describeDefeatReason(reason: DefeatReason): string {
  switch (reason) {
    case 'player_frozen':
      return '主角在暴雪中失温冻僵，未能回到避难所';
    case 'shelter_frozen':
      return '避难所炉火熄灭，室内全面冰封失温';
    case 'survivors_lost':
      return '避难所内所有幸存者均未能熬过严寒';
    default:
      return '极寒吞噬了最后的避难所';
  }
}

const LOG_TONE_PRIORITY: Record<SurvivalLogEntry['tone'], number> = {
  epic: 5,
  good: 4,
  warm: 3,
  warn: 2,
  ice: 1,
};

function pickHighlightLogEntries(entries: SurvivalLogEntry[], limit = 3): SurvivalLogEntry[] {
  if (entries.length <= limit) {
    return entries.slice();
  }
  const scored = entries.map((entry, idx) => {
    const isLast = idx === entries.length - 1;
    const isFirst = idx === 0;
    const score =
      LOG_TONE_PRIORITY[entry.tone] * 10 +
      (isLast ? 18 : 0) +
      (isFirst ? 2 : 0) +
      idx * 0.05;
    return { entry, idx, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored
    .slice(0, limit)
    .sort((a, b) => a.idx - b.idx)
    .map((item) => item.entry);
}

function formatSurvivalLogPlainText(
  entries: SurvivalLogEntry[],
  state: GameStateSnapshot | null
): string {
  const header = state
    ? `【极寒72小时 3D · 生存日志】${DIFFICULTY_PROFILES[state.difficulty].label} · ${state.metrics.hoursSurvived.toFixed(1)}h · 评分 ${state.metrics.score}`
    : '【极寒72小时 3D · 72h 生存日志】';
  if (entries.length === 0) {
    return `${header}\n暂无生存记录`;
  }
  const lines = entries.map(
    (e) => `[${e.timeLabel}] ${e.icon} ${e.title}${e.detail ? ` — ${e.detail}` : ''}`
  );
  return `${header}\n${lines.join('\n')}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export class HudController {
  private readonly root: HTMLElement;
  private readonly frostEl: HTMLElement;
  private readonly warmthEl: HTMLElement;
  private readonly cb: HudCallbacks;

  // Live HUD containers
  private readonly worldFxLayer: HTMLElement;
  private readonly popupSlots: WorldPopupSlot[] = [];
  private readonly arrowSlots: EdgeArrowSlot[] = [];
  private readonly banterSlots: BanterBubbleSlot[] = [];
  private readonly projVec = new THREE.Vector3();
  private readonly viewVec = new THREE.Vector3();
  private readonly topBar: HTMLElement;
  private readonly midLeft: HTMLElement;
  private readonly bottomBar: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly radioChoiceEl: HTMLElement;
  private readonly radioChoiceTitleEl: HTMLElement;
  private readonly radioChoiceBodyEl: HTMLElement;
  private readonly radioChoiceActionsEl: HTMLElement;

  // v6.0 Tactical Compass, Random Event Strip, Settings Drawer, Achievements & Photo Mode
  private readonly compass: TacticalCompass;
  private readonly randomEventEl: HTMLElement;
  private readonly randomEventIconEl: HTMLElement;
  private readonly randomEventTitleEl: HTMLElement;
  private readonly randomEventBodyEl: HTMLElement;
  private readonly randomEventActionsEl: HTMLElement;
  private readonly settingsBtn: HTMLButtonElement;
  private readonly settingsMuteBadgeEl: HTMLElement;
  private readonly settingsDrawer: HTMLElement;
  private readonly volumeSliderEl: HTMLInputElement;
  private readonly volumeValEl: HTMLElement;
  private readonly qualityAutoBtn: HTMLButtonElement;
  private readonly qualityLowBtn: HTMLButtonElement;
  private readonly compassToggleBtn: HTMLButtonElement;
  private readonly reducedMotionToggleBtn: HTMLButtonElement;
  private readonly reducedMotionStateEl: HTMLSpanElement;
  private readonly achievementBannerEl: HTMLElement;
  private readonly achievementBannerIconEl: HTMLElement;
  private readonly achievementBannerTitleEl: HTMLElement;
  private readonly achievementBannerTierEl: HTMLElement;
  private readonly achievementModal: HTMLElement;
  private readonly achievementModalBodyEl: HTMLElement;
  private readonly achievementProgressTextEl: HTMLElement;
  private readonly achievementProgressFillEl: HTMLElement;
  private readonly achievementTabBarEl: HTMLElement;
  private readonly achievementTabBadgesBtn: HTMLButtonElement;
  private readonly achievementTabMutatorsBtn: HTMLButtonElement;
  private readonly achievementBadgesPanelEl: HTMLElement;
  private readonly achievementMutatorsPanelEl: HTMLElement;
  private readonly achievementGridEl: HTMLElement;
  private readonly photoOverlayEl: HTMLElement;
  private readonly photoWatermarkPreviewEl: HTMLElement;
  private readonly photoWatermarkSubEl: HTMLElement;
  private readonly photoFilterBtns: Map<PhotoFilterId, HTMLButtonElement> = new Map();
  private readonly photoWatermarkBtn: HTMLButtonElement;
  private readonly photoCaptureBtn: HTMLButtonElement;
  private readonly photoShutterFlashEl: HTMLElement;

  // Top bar refs
  private readonly dayTagEl: HTMLElement;
  private readonly timeTextEl: HTMLElement;
  private readonly clockFillEl: HTMLElement;
  private readonly modePillEl: HTMLElement;
  private readonly tempOutEl: HTMLElement;
  private readonly tempInEl: HTMLElement;
  private readonly surgePillEl: HTMLElement;
  private readonly radioIntelEl: HTMLElement;
  private readonly resValueEls: Record<ResourceType, HTMLElement>;
  private readonly resItemEls: Record<ResourceType, HTMLElement>;
  private readonly viewBtn: HTMLButtonElement;
  private readonly thermalBtn: HTMLButtonElement;
  private readonly thermalLegendEl: HTMLElement;
  private readonly muteBtn: HTMLButtonElement;

  // Mid-left refs
  private readonly bodyValEl: HTMLElement;
  private readonly bodyBarEl: HTMLElement;
  private readonly metroShelterPillEl: HTMLElement;
  private readonly fuelValEl: HTMLElement;
  private readonly fuelBarEl: HTMLElement;
  private readonly survChipMap: Map<string, SurvivorChipRefs> = new Map();
  private readonly survChipsWrap: HTMLElement;

  // Bottom refs
  private readonly joyZone: HTMLElement;
  private readonly joyBase: HTMLElement;
  private readonly joyArc: HTMLElement;
  private readonly joyKnob: HTMLElement;
  private readonly backpackPill: HTMLElement;
  private readonly backpackText: HTMLElement;
  private readonly contextRow: HTMLElement;
  private readonly radarCalibBtn: HTMLButtonElement;
  private readonly radarCalibCostEl: HTMLElement;
  private readonly flareBtn: HTMLButtonElement;
  private readonly flareCostEl: HTMLElement;
  private readonly wolfRepelBtn: HTMLButtonElement;
  private readonly brazierCtxBtn: HTMLButtonElement;
  private readonly brazierCtxIconEl: HTMLElement;
  private readonly brazierCtxLabelEl: HTMLElement;
  private readonly brazierCtxCostEl: HTMLElement;
  private readonly dogCacheCtxBtn: HTMLButtonElement;
  private readonly dogCacheCtxIconEl: HTMLElement;
  private readonly dogCacheCtxLabelEl: HTMLElement;
  private readonly dogCacheCtxCostEl: HTMLElement;
  private readonly coalBtn: HTMLButtonElement;
  private readonly coalCostEl: HTMLElement;
  private readonly repairBtn: HTMLButtonElement;
  private readonly repairLabelEl: HTMLElement;
  private readonly careBtn: HTMLButtonElement;
  private readonly careIconEl: HTMLElement;
  private readonly careLabelEl: HTMLElement;
  private readonly careCostEl: HTMLElement;
  private readonly upgradeToggleBtn: HTMLButtonElement;
  private readonly upgradeDotEl: HTMLElement;
  private readonly upgradePopover: HTMLElement;
  private readonly flareUpgradeCard: {
    cardEl: HTMLElement;
    titleEl: HTMLElement;
    subEl: HTMLElement;
    btn: HTMLButtonElement;
  };
  private readonly upgradeCards: Record<
    FacilityKey,
    {
      titleEl: HTMLElement;
      subEl: HTMLElement;
      btn: HTMLButtonElement;
    }
  >;
  private readonly sledUpgradeCard: {
    titleEl: HTMLElement;
    subEl: HTMLElement;
    btn: HTMLButtonElement;
  };
  private readonly radioTowerCard: {
    titleEl: HTMLElement;
    subEl: HTMLElement;
    btn: HTMLButtonElement;
  };
  private readonly brazierUpgradeCard: {
    titleEl: HTMLElement;
    subEl: HTMLElement;
    btn: HTMLButtonElement;
  };

  // Overlays
  private readonly titleOverlay: HTMLElement;
  private readonly titleModeBtns: Map<DifficultyMode, HTMLButtonElement> = new Map();
  private readonly titleModeDetailEl: HTMLElement;
  private readonly titleMutatorsRow: HTMLElement;
  private readonly titleMutatorBtns: Map<MutatorId, HTMLButtonElement> = new Map();
  private readonly titleResumeRow: HTMLDivElement;
  private readonly titleResumeBtn: HTMLButtonElement;
  private readonly titleResumeClearBtn: HTMLButtonElement;
  private readonly titleStartBtn: HTMLButtonElement;
  private readonly titleAchBtn: HTMLButtonElement;
  private readonly titleHonorRow: HTMLDivElement;
  private readonly titleCrownBadgeEl: HTMLDivElement;
  private readonly titleDailyStreakBadgeEl: HTMLDivElement;
  private titleDailyPillStreakEl: HTMLSpanElement | null = null;
  private readonly titleRecordEl: HTMLElement;
  private readonly endOverlay: HTMLElement;
  private readonly endCardEl: HTMLElement;
  private readonly endBadgeEl: HTMLElement;
  private readonly endTitleEl: HTMLElement;
  private readonly endSubEl: HTMLElement;
  private readonly endStatHoursEl: HTMLElement;
  private readonly endStatSurvEl: HTMLElement;
  private readonly endStatCoalEl: HTMLElement;
  private readonly endStatScoreEl: HTMLElement;
  private readonly endBonusesEl: HTMLElement;
  private readonly endTimelineEl: HTMLElement;
  private readonly endTimelineListEl: HTMLElement;
  private readonly endTimelineToggleBtn: HTMLButtonElement;
  private readonly endTimelineCopyBtn: HTMLButtonElement;
  private readonly endRecordEl: HTMLElement;
  private readonly continueEndlessBtn: HTMLButtonElement;
  private readonly shareCardBtn: HTMLButtonElement;
  private readonly restartBtn: HTMLButtonElement;

  // Shareable Survival Postcard modal (v8.0 dual-layout: compact + chronicle)
  private readonly shareModal: HTMLElement;
  private readonly shareCanvasWrap: HTMLElement;
  private readonly shareCanvas: HTMLCanvasElement;
  private readonly shareFeedbackEl: HTMLElement;
  private readonly shareLayoutBtns: Map<ShareCardLayout, HTMLButtonElement> = new Map();

  // v7.0 72h Survival Log Modal
  private readonly logModal: HTMLElement;
  private readonly logModalTitleEl: HTMLElement;
  private readonly logModalCopyBtn: HTMLButtonElement;
  private readonly logModalListEl: HTMLElement;

  // v8.0 Onboarding Capsule, Glassmorphic Pause Menu & Compass Buried Cache Markers
  private readonly onboardingCapsule: HTMLElement;
  private readonly onboardingStepEls: {
    gather: { root: HTMLElement; badge: HTMLElement };
    stoke: { root: HTMLElement; badge: HTMLElement };
    survive: { root: HTMLElement; badge: HTMLElement };
  };
  private readonly pauseModal: HTMLElement;
  private readonly pauseStatusPillEl: HTMLElement;
  private readonly pauseSaveBtn: HTMLButtonElement;
  private readonly pauseSaveHintEl: HTMLDivElement;
  private readonly compassCacheMarkers: SVGGElement[] = [];

  // Internal state
  private selectedDifficulty: DifficultyMode = 'normal';
  private selectedMutators: MutatorId[] = [];
  private thermalVisionActive = false;
  private thermalBlend = 0;
  private lastCameraYaw = 0;
  private highlightSnapshots: HighlightSnapshot[] = [];
  private checkpointMeta: CheckpointMeta | null = null;
  private lastSnapshot: GameStateSnapshot | null = null;
  private shareModalOpen = false;
  private shareCardLayout: ShareCardLayout = 'compact';
  private achievementModalOpen = false;
  private activeAchievementsTab: AchievementWallTab = 'badges';
  private dailyCalendarRange: DailyCalendarRange = '7d';
  private logModalOpen = false;
  private pauseModalOpen = false;
  private localOnboardingDismissed = false;
  private endTimelineExpanded = false;
  private lastRenderedLogCount = -1;
  private logCopyFeedbackTimer: number | null = null;
  private endLogCopyFeedbackTimer: number | null = null;
  private settingsDrawerOpen = false;
  private photoModeState: PhotoModeState = {
    active: false,
    filter: 'arctic_blue',
    watermark: true,
  };
  private settingsState: HudSettingsState = {
    volume: 0.75,
    muted: false,
    quality: 'auto',
    compassVisible: true,
    reducedMotion: false,
  };
  private achievementQueue: AchievementDef[] = [];
  private achievementBannerTimer: number | null = null;
  private achievementBannerBusy = false;
  private photoShutterTimer: number | null = null;
  private joyVec = { x: 0, z: 0 };
  private joyPointerId: number | null = null;
  private joyAnchorX = 0;
  private joyAnchorY = 0;
  private upgradeOpen = false;
  private lastMode: GameMode | null = null;
  private muted = false;
  private activeCareAction: PlayerActionRequest = { type: 'feed_survivor' };
  private activeRepairTargetId: string | undefined;
  private activeBrazierAction: PlayerActionRequest = { type: 'build_brazier' };
  private activeDogCacheAction: PlayerActionRequest = { type: 'pet_sled_dog' };
  private lastRadioChoiceKey = '';
  private lastRandomEventKey = '';
  private readonly boundDocPointerDown: (e: PointerEvent) => void;
  private readonly boundKeyDown: (e: KeyboardEvent) => void;

  constructor(root: HTMLElement, frostEl: HTMLElement, callbacks: HudCallbacks) {
    this.root = root;
    this.frostEl = frostEl;
    this.cb = callbacks;

    // Mount 0-WebGL-draw-call pure SVG crystalline frost-rim vignette inside #frost-vignette
    this.frostEl.innerHTML = buildFrostRimSvgMarkup();
    this.frostEl.style.setProperty('--frost-level', '0');
    this.frostEl.style.setProperty('--frost-needles', '0');
    this.frostEl.dataset.frostLevel = '0';

    // Create screen-edge warmth pulse layer next to frost vignette
    const existingWarmth = document.getElementById('warmth-pulse');
    if (existingWarmth) {
      this.warmthEl = existingWarmth;
    } else {
      this.warmthEl = document.createElement('div');
      this.warmthEl.id = 'warmth-pulse';
      this.warmthEl.setAttribute('aria-hidden', 'true');
      frostEl.parentElement?.insertBefore(this.warmthEl, frostEl.nextSibling);
    }

    this.root.innerHTML = '';

    // 0. World-projected floating popups & edge directional arrows layer (pooled, pointer-events: none)
    this.worldFxLayer = document.createElement('div');
    this.worldFxLayer.className = 'world-fx-layer';
    this.worldFxLayer.setAttribute('aria-hidden', 'true');

    for (let i = 0; i < MAX_WORLD_POPUPS; i++) {
      const el = document.createElement('div');
      el.className = 'world-popup';
      el.style.visibility = 'hidden';
      el.style.opacity = '0';
      this.worldFxLayer.appendChild(el);
      this.popupSlots.push({
        el,
        active: false,
        wx: 0,
        wy: 0,
        wz: 0,
        age: 0,
        duration: 1.2,
        riseY: 1.5,
        offsetX: 0,
        offsetY: 0,
        tone: 'resource',
      });
    }

    for (let i = 0; i < MAX_EDGE_ARROWS; i++) {
      const el = document.createElement('div');
      el.className = 'edge-arrow';
      el.style.visibility = 'hidden';
      el.style.opacity = '0';

      const compass = document.createElement('span');
      compass.className = 'edge-arrow-compass';
      const chevronEl = document.createElement('span');
      chevronEl.className = 'edge-arrow-chevron';
      chevronEl.innerHTML =
        '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M2.5 2.5 L14 8 L2.5 13.5 L5.6 8 Z" fill="currentColor"/></svg>';
      compass.appendChild(chevronEl);

      const iconEl = document.createElement('span');
      iconEl.className = 'edge-arrow-icon';
      const labelEl = document.createElement('span');
      labelEl.className = 'edge-arrow-label';
      const distEl = document.createElement('span');
      distEl.className = 'edge-arrow-dist';

      el.append(compass, iconEl, labelEl, distEl);
      this.worldFxLayer.appendChild(el);
      this.arrowSlots.push({
        el,
        chevronEl,
        iconEl,
        labelEl,
        distEl,
        visible: false,
      });
    }

    // Pre-allocated fixed 2-slot DOM pool for indoor survivor contextual dialogue bubbles (0 WebGL draw calls)
    for (let i = 0; i < MAX_BANTER_BUBBLES; i++) {
      const el = document.createElement('div');
      el.className = 'survivor-banter-bubble hidden';
      el.dataset.qa = 'survivor-banter';
      el.style.visibility = 'hidden';
      el.style.opacity = '0';

      const speakerEl = document.createElement('span');
      speakerEl.className = 'banter-speaker';
      const textEl = document.createElement('span');
      textEl.className = 'banter-text';

      el.append(speakerEl, textEl);
      this.worldFxLayer.appendChild(el);
      this.banterSlots.push({
        el,
        speakerEl,
        textEl,
        visible: false,
        lastSpeaker: '',
        lastText: '',
      });
    }

    // 1. Top compact HUD bar
    this.topBar = document.createElement('div');
    this.topBar.className = 'hud-top';

    const leftCluster = document.createElement('div');
    leftCluster.className = 'hud-cluster';

    const clockPill = document.createElement('div');
    clockPill.className = 'hud-pill clock';
    this.dayTagEl = document.createElement('span');
    this.dayTagEl.className = 'day-tag';
    this.dayTagEl.textContent = 'D1';
    this.timeTextEl = document.createElement('span');
    this.timeTextEl.textContent = '00:00';
    const clockTrack = document.createElement('span');
    clockTrack.className = 'clock-track';
    this.clockFillEl = document.createElement('span');
    this.clockFillEl.className = 'clock-fill';
    clockTrack.appendChild(this.clockFillEl);
    clockPill.append(this.dayTagEl, this.timeTextEl, clockTrack);

    const tempPill = document.createElement('div');
    tempPill.className = 'hud-pill';
    this.tempOutEl = document.createElement('span');
    this.tempOutEl.className = 'temp-out';
    this.tempOutEl.textContent = '❄ -25°C';
    const sep = document.createElement('span');
    sep.className = 'hud-sep';
    sep.textContent = '|';
    this.tempInEl = document.createElement('span');
    this.tempInEl.className = 'temp-in';
    this.tempInEl.textContent = '🔥 +19°C';
    tempPill.append(this.tempOutEl, sep, this.tempInEl);

    this.modePillEl = document.createElement('div');
    this.modePillEl.id = 'hud-mode-pill';
    this.modePillEl.className = 'hud-pill mode-pill';
    this.modePillEl.style.display = 'none';

    this.surgePillEl = document.createElement('div');
    this.surgePillEl.className = 'hud-pill surge';
    this.surgePillEl.textContent = '⚡ 暴雪突袭';
    this.surgePillEl.style.display = 'none';

    this.radioIntelEl = document.createElement('div');
    this.radioIntelEl.id = 'hud-radar-pill';
    this.radioIntelEl.className = 'hud-pill radio-intel radar-pill';
    this.radioIntelEl.textContent = '📡 雷达扫描中';
    this.radioIntelEl.style.display = 'none';

    leftCluster.append(
      clockPill,
      this.modePillEl,
      tempPill,
      this.surgePillEl,
      this.radioIntelEl
    );

    const rightCluster = document.createElement('div');
    rightCluster.className = 'hud-cluster hud-top-right';

    const resBar = document.createElement('div');
    resBar.className = 'res-bar';
    const resValueEls = {} as Record<ResourceType, HTMLElement>;
    const resItemEls = {} as Record<ResourceType, HTMLElement>;
    for (const key of RESOURCE_ORDER) {
      const item = document.createElement('span');
      item.className = 'res-item';
      item.title = RESOURCE_META[key].label;
      const icon = document.createElement('span');
      icon.textContent = RESOURCE_META[key].icon;
      const val = document.createElement('span');
      val.textContent = '0';
      item.append(icon, val);
      resBar.appendChild(item);
      resItemEls[key] = item;
      resValueEls[key] = val;
    }
    this.resValueEls = resValueEls;
    this.resItemEls = resItemEls;

    this.viewBtn = document.createElement('button');
    this.viewBtn.id = 'btn-toggle-view';
    this.viewBtn.type = 'button';
    this.viewBtn.className = 'hud-icon-btn';
    this.viewBtn.textContent = '🏠 透视';
    this.viewBtn.title = '切换室内透视 (V)';
    this.viewBtn.addEventListener('click', () => {
      this.cb.onAction({ type: 'toggle_indoor_view' });
    });

    this.thermalBtn = document.createElement('button');
    this.thermalBtn.id = 'btn-thermal-toggle';
    this.thermalBtn.dataset.qa = 'thermal-toggle-btn';
    this.thermalBtn.type = 'button';
    this.thermalBtn.className = 'hud-icon-btn thermal-toggle-btn';
    this.thermalBtn.textContent = '🌡️ 热力';
    this.thermalBtn.title = '切换热力视觉透视 (H)';
    this.thermalBtn.setAttribute('aria-pressed', 'false');
    this.thermalBtn.addEventListener('click', () => {
      if (this.cb.onToggleThermalVision) {
        this.cb.onToggleThermalVision();
      } else {
        this.setThermalVisionActive(!this.thermalVisionActive);
      }
    });

    this.thermalLegendEl = document.createElement('div');
    this.thermalLegendEl.id = 'thermal-legend';
    this.thermalLegendEl.dataset.qa = 'thermal-legend';
    this.thermalLegendEl.className = 'thermal-legend hidden';
    this.thermalLegendEl.setAttribute('aria-hidden', 'true');
    this.thermalLegendEl.innerHTML = `
      <span class="thermal-legend-chip chip-hot"><span class="thermal-dot dot-hot"></span><span>🔥 热核</span></span>
      <span class="thermal-legend-chip chip-safe"><span class="thermal-dot dot-safe"></span><span>🛡️ 避风</span></span>
      <span class="thermal-legend-chip chip-cold"><span class="thermal-dot dot-cold"></span><span>❄️ 漏寒</span></span>
    `;

    this.settingsBtn = document.createElement('button');
    this.settingsBtn.id = 'btn-settings';
    this.settingsBtn.dataset.qa = 'settings-btn';
    this.settingsBtn.type = 'button';
    this.settingsBtn.className = 'hud-icon-btn settings-gear-btn';
    this.settingsBtn.title = '快捷设置 / 拍照 / 成就';
    this.settingsBtn.setAttribute('aria-label', '快捷设置');
    const gearIcon = document.createElement('span');
    gearIcon.textContent = '⚙️';
    this.settingsMuteBadgeEl = document.createElement('span');
    this.settingsMuteBadgeEl.className = 'settings-mute-dot';
    this.settingsMuteBadgeEl.textContent = '🔇';
    this.settingsMuteBadgeEl.style.display = 'none';
    this.settingsBtn.append(gearIcon, this.settingsMuteBadgeEl);
    this.settingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openSettingsDrawer(!this.settingsDrawerOpen);
    });

    rightCluster.append(resBar, this.viewBtn, this.thermalBtn, this.settingsBtn);
    this.topBar.append(leftCluster, rightCluster);

    // 1b. Settings Quick Drawer (Audio Mute/Volume + Render Quality + Compass + Photo Mode + Achievements)
    this.settingsDrawer = document.createElement('div');
    this.settingsDrawer.id = 'settings-drawer';
    this.settingsDrawer.dataset.qa = 'settings-drawer';
    this.settingsDrawer.className = 'settings-drawer';
    this.settingsDrawer.setAttribute('aria-hidden', 'true');

    const drawerHeader = document.createElement('div');
    drawerHeader.className = 'settings-drawer-header';
    const drawerTitle = document.createElement('span');
    drawerTitle.className = 'settings-drawer-title';
    drawerTitle.textContent = '⚙️ 快捷设置 · v15.0';
    const drawerCloseBtn = document.createElement('button');
    drawerCloseBtn.type = 'button';
    drawerCloseBtn.className = 'settings-close-btn';
    drawerCloseBtn.setAttribute('aria-label', '关闭快捷设置');
    drawerCloseBtn.textContent = '✕';
    drawerCloseBtn.addEventListener('click', () => this.openSettingsDrawer(false));
    drawerHeader.append(drawerTitle, drawerCloseBtn);

    // Mute + Volume block
    const audioBlock = document.createElement('div');
    audioBlock.className = 'settings-section';
    const audioRow = document.createElement('div');
    audioRow.className = 'settings-row';
    this.muteBtn = document.createElement('button');
    this.muteBtn.id = 'btn-toggle-mute';
    this.muteBtn.dataset.qa = 'mute-toggle-btn';
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'settings-toggle-btn active';
    this.muteBtn.textContent = '🔊 音效：开启';
    this.muteBtn.addEventListener('click', () => {
      const enabled = this.cb.onToggleMute ? this.cb.onToggleMute() : this.muted;
      this.setMuted(!enabled);
    });
    audioRow.appendChild(this.muteBtn);

    const volWrap = document.createElement('div');
    volWrap.className = 'settings-slider-wrap';
    const volLabel = document.createElement('span');
    volLabel.className = 'settings-label';
    volLabel.textContent = '主音量';
    this.volumeSliderEl = document.createElement('input');
    this.volumeSliderEl.id = 'settings-volume-slider';
    this.volumeSliderEl.dataset.qa = 'volume-slider';
    this.volumeSliderEl.type = 'range';
    this.volumeSliderEl.min = '0';
    this.volumeSliderEl.max = '100';
    this.volumeSliderEl.step = '5';
    this.volumeSliderEl.value = String(Math.round(this.settingsState.volume * 100));
    this.volumeSliderEl.className = 'settings-slider';
    this.volumeValEl = document.createElement('span');
    this.volumeValEl.className = 'settings-val';
    this.volumeValEl.textContent = `${this.volumeSliderEl.value}%`;
    this.volumeSliderEl.addEventListener('input', () => {
      const pct = Number(this.volumeSliderEl.value);
      const norm = Math.max(0, Math.min(1, pct / 100));
      this.settingsState.volume = norm;
      this.volumeValEl.textContent = `${pct}%`;
      this.cb.onVolumeChange?.(norm);
    });
    volWrap.append(volLabel, this.volumeSliderEl, this.volumeValEl);
    audioBlock.append(audioRow, volWrap);

    // Render Quality toggle block
    const qualityBlock = document.createElement('div');
    qualityBlock.className = 'settings-section';
    const qualityLbl = document.createElement('div');
    qualityLbl.className = 'settings-label';
    qualityLbl.textContent = '渲染画质';
    const qualitySeg = document.createElement('div');
    qualitySeg.className = 'settings-seg-group';
    this.qualityAutoBtn = document.createElement('button');
    this.qualityAutoBtn.type = 'button';
    this.qualityAutoBtn.className = 'settings-seg-btn active';
    this.qualityAutoBtn.dataset.quality = 'auto';
    this.qualityAutoBtn.textContent = '✨ 标准高清 Auto';
    this.qualityAutoBtn.addEventListener('click', () => {
      this.applyQualityUi('auto');
      this.cb.onQualityChange?.('auto');
    });
    this.qualityLowBtn = document.createElement('button');
    this.qualityLowBtn.type = 'button';
    this.qualityLowBtn.className = 'settings-seg-btn';
    this.qualityLowBtn.dataset.quality = 'low_power';
    this.qualityLowBtn.textContent = '🔋 省电流畅 1.0×';
    this.qualityLowBtn.addEventListener('click', () => {
      this.applyQualityUi('low_power');
      this.cb.onQualityChange?.('low_power');
    });
    qualitySeg.append(this.qualityAutoBtn, this.qualityLowBtn);
    qualityBlock.append(qualityLbl, qualitySeg);

    // Tactical Compass toggle
    const compassBlock = document.createElement('div');
    compassBlock.className = 'settings-section';
    this.compassToggleBtn = document.createElement('button');
    this.compassToggleBtn.id = 'btn-toggle-compass';
    this.compassToggleBtn.dataset.qa = 'compass-toggle-btn';
    this.compassToggleBtn.type = 'button';
    this.compassToggleBtn.className = 'settings-toggle-btn active';
    this.compassToggleBtn.textContent = '🧭 战术雪原罗盘：显示';
    this.compassToggleBtn.addEventListener('click', () => {
      const next = !this.compass.isVisible();
      this.setCompassVisible(next);
      this.cb.onCompassToggle?.(next);
    });
    compassBlock.appendChild(this.compassToggleBtn);

    // v11.0 Accessibility: Reduced Motion (减弱震屏) toggle
    const reducedMotionBlock = document.createElement('div');
    reducedMotionBlock.className = 'settings-section';
    this.reducedMotionToggleBtn = document.createElement('button');
    this.reducedMotionToggleBtn.id = 'btn-setting-reduced-motion';
    this.reducedMotionToggleBtn.dataset.qa = 'reduced-motion-toggle-btn';
    this.reducedMotionToggleBtn.type = 'button';
    this.reducedMotionToggleBtn.className = 'settings-toggle-btn settings-reduced-motion-btn';
    this.reducedMotionToggleBtn.setAttribute('aria-pressed', 'false');
    const rmLabel = document.createElement('span');
    rmLabel.className = 'settings-toggle-label';
    rmLabel.textContent = '🫨 减弱震屏';
    this.reducedMotionStateEl = document.createElement('span');
    this.reducedMotionStateEl.className = 'settings-state-pill';
    this.reducedMotionStateEl.textContent = '关闭';
    this.reducedMotionToggleBtn.append(rmLabel, this.reducedMotionStateEl);
    this.reducedMotionToggleBtn.addEventListener('click', () => {
      const next = !this.settingsState.reducedMotion;
      this.setReducedMotion(next);
      this.cb.onReducedMotionChange?.(next);
    });
    reducedMotionBlock.appendChild(this.reducedMotionToggleBtn);

    // Quick Action row: Photo Mode, Achievement Wall, Survival Log, Pause & Polaroid Film Gallery
    const quickRow = document.createElement('div');
    quickRow.className = 'settings-quick-row';

    const enterPhotoBtn = document.createElement('button');
    enterPhotoBtn.id = 'btn-enter-photo-mode';
    enterPhotoBtn.dataset.qa = 'enter-photo-btn';
    enterPhotoBtn.type = 'button';
    enterPhotoBtn.className = 'settings-action-btn photo-btn';
    enterPhotoBtn.textContent = '📷 拍照模式';
    enterPhotoBtn.addEventListener('click', () => {
      this.openSettingsDrawer(false);
      if (this.cb.onEnterPhotoMode) {
        this.cb.onEnterPhotoMode();
      } else {
        this.setPhotoMode({ ...this.photoModeState, active: true });
      }
    });

    const openAchBtn = document.createElement('button');
    openAchBtn.id = 'btn-open-achievements';
    openAchBtn.dataset.qa = 'drawer-achievements-btn';
    openAchBtn.type = 'button';
    openAchBtn.className = 'settings-action-btn ach-btn';
    openAchBtn.textContent = '🏆 成就勋章墙';
    openAchBtn.addEventListener('click', () => {
      this.openSettingsDrawer(false);
      this.openAchievementModal();
    });

    const openLogBtn = document.createElement('button');
    openLogBtn.id = 'btn-open-survival-log';
    openLogBtn.dataset.qa = 'drawer-log-btn';
    openLogBtn.type = 'button';
    openLogBtn.className = 'settings-action-btn log-btn';
    openLogBtn.textContent = '📖 生存日志';
    openLogBtn.addEventListener('click', () => {
      this.openSettingsDrawer(false);
      this.openLogModal(true);
    });

    const drawerPauseBtn = document.createElement('button');
    drawerPauseBtn.id = 'btn-drawer-pause';
    drawerPauseBtn.dataset.qa = 'drawer-pause-btn';
    drawerPauseBtn.type = 'button';
    drawerPauseBtn.className = 'settings-action-btn pause-btn';
    drawerPauseBtn.textContent = '⏸ 暂停';
    drawerPauseBtn.addEventListener('click', () => {
      this.openSettingsDrawer(false);
      this.cb.onTogglePause?.();
    });

    const drawerPolaroidBtn = document.createElement('button');
    drawerPolaroidBtn.id = 'btn-settings-polaroid-gallery';
    drawerPolaroidBtn.dataset.qa = 'settings-polaroid-gallery-btn';
    drawerPolaroidBtn.type = 'button';
    drawerPolaroidBtn.className = 'settings-action-btn polaroid-btn';
    drawerPolaroidBtn.textContent = '🎞️ 本局胶片';
    drawerPolaroidBtn.addEventListener('click', () => {
      this.openSettingsDrawer(false);
      this.cb.onOpenPolaroidGallery?.();
    });

    quickRow.append(enterPhotoBtn, openAchBtn, openLogBtn, drawerPauseBtn, drawerPolaroidBtn);

    const shortcutsStrip = document.createElement('div');
    shortcutsStrip.className = 'settings-shortcuts-strip desktop-shortcuts-bar';
    shortcutsStrip.dataset.qa = 'shortcuts-legend';
    shortcutsStrip.innerHTML =
      '<span><kbd>Space/E</kbd> 互动</span><span><kbd>C</kbd> 透视</span><span><kbd>H</kbd> 热力</span><span><kbd>M</kbd> 罗盘</span><span><kbd>K</kbd> 拍照</span><span><kbd>L</kbd> 日志</span><span><kbd>P/Esc</kbd> 暂停</span>';

    this.settingsDrawer.append(
      drawerHeader,
      audioBlock,
      qualityBlock,
      compassBlock,
      reducedMotionBlock,
      quickRow,
      shortcutsStrip
    );

    // 1c. v8.0 Non-Intrusive 3-Step New-Run Onboarding Capsule
    this.onboardingCapsule = document.createElement('div');
    this.onboardingCapsule.id = 'onboarding-capsule';
    this.onboardingCapsule.dataset.qa = 'onboarding-capsule';
    this.onboardingCapsule.className = 'onboarding-capsule';
    this.onboardingCapsule.style.display = 'none';

    const mkOnboardingStep = (stepKey: string, numGlyph: string, text: string) => {
      const wrap = document.createElement('span');
      wrap.className = 'onboarding-step';
      wrap.dataset.step = stepKey;
      const badge = document.createElement('span');
      badge.className = 'onboarding-badge';
      badge.textContent = numGlyph;
      const label = document.createElement('span');
      label.className = 'onboarding-step-label';
      label.textContent = text;
      wrap.append(badge, label);
      return { root: wrap, badge };
    };

    const stepGather = mkOnboardingStep('gather', '①', '采木煤');
    const stepStoke = mkOnboardingStep('stoke', '②', '回屋添火');
    const stepSurvive = mkOnboardingStep('survive', '③', '坚守72h迎救援');
    this.onboardingStepEls = {
      gather: stepGather,
      stoke: stepStoke,
      survive: stepSurvive,
    };

    const arrow1 = document.createElement('span');
    arrow1.className = 'onboarding-arrow';
    arrow1.textContent = '→';
    const arrow2 = document.createElement('span');
    arrow2.className = 'onboarding-arrow';
    arrow2.textContent = '→';

    const dismissOnboardingBtn = document.createElement('span');
    dismissOnboardingBtn.id = 'btn-dismiss-onboarding';
    dismissOnboardingBtn.dataset.qa = 'dismiss-onboarding-btn';
    dismissOnboardingBtn.className = 'onboarding-dismiss';
    dismissOnboardingBtn.setAttribute('role', 'button');
    dismissOnboardingBtn.setAttribute('tabindex', '0');
    dismissOnboardingBtn.setAttribute('aria-label', '关闭新手引导');
    dismissOnboardingBtn.textContent = '×';
    const handleDismissOnboarding = (e: Event) => {
      e.stopPropagation();
      this.localOnboardingDismissed = true;
      this.onboardingCapsule.style.display = 'none';
      this.root.classList.remove('has-onboarding');
      this.cb.onDismissOnboarding?.();
    };
    dismissOnboardingBtn.addEventListener('click', handleDismissOnboarding);
    dismissOnboardingBtn.addEventListener('keydown', (e) => {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        handleDismissOnboarding(e);
      }
    });

    this.onboardingCapsule.append(
      stepGather.root,
      arrow1,
      stepStoke.root,
      arrow2,
      stepSurvive.root,
      dismissOnboardingBtn
    );

    // 2. Compact mid-left status meters & survivor chips (up to 4)
    this.midLeft = document.createElement('div');
    this.midLeft.className = 'hud-mid-left';

    const bodyMeter = document.createElement('div');
    bodyMeter.className = 'mini-meter';
    this.bodyValEl = document.createElement('span');
    this.bodyValEl.className = 'meter-label';
    this.bodyValEl.textContent = '♥ 36.6°C';
    const bodyTrack = document.createElement('div');
    bodyTrack.className = 'bar-track';
    this.bodyBarEl = document.createElement('div');
    this.bodyBarEl.className = 'bar-fill body';
    this.bodyBarEl.style.width = '96%';
    bodyTrack.appendChild(this.bodyBarEl);
    bodyMeter.append(this.bodyValEl, bodyTrack);

    const fuelMeter = document.createElement('div');
    fuelMeter.className = 'mini-meter';
    this.fuelValEl = document.createElement('span');
    this.fuelValEl.className = 'meter-label';
    this.fuelValEl.textContent = '🔥 68%';
    const fuelTrack = document.createElement('div');
    fuelTrack.className = 'bar-track';
    this.fuelBarEl = document.createElement('div');
    this.fuelBarEl.className = 'bar-fill fuel';
    this.fuelBarEl.style.width = '68%';
    fuelTrack.appendChild(this.fuelBarEl);
    fuelMeter.append(this.fuelValEl, fuelTrack);

    this.metroShelterPillEl = document.createElement('div');
    this.metroShelterPillEl.id = 'hud-metro-shelter';
    this.metroShelterPillEl.className = 'metro-shelter-pill';
    this.metroShelterPillEl.textContent = '🚇 地铁避风 -45%失温';
    this.metroShelterPillEl.style.display = 'none';

    this.survChipsWrap = document.createElement('div');
    this.survChipsWrap.className = 'survivor-chips';

    this.midLeft.append(bodyMeter, this.metroShelterPillEl, fuelMeter, this.survChipsWrap);

    // 2b. Compact non-blocking Radio SOS Choice Card (mid-right)
    this.radioChoiceEl = document.createElement('div');
    this.radioChoiceEl.className = 'radio-choice-card';
    this.radioChoiceEl.style.display = 'none';
    this.radioChoiceTitleEl = document.createElement('div');
    this.radioChoiceTitleEl.className = 'radio-choice-title';
    this.radioChoiceBodyEl = document.createElement('div');
    this.radioChoiceBodyEl.className = 'radio-choice-body';
    this.radioChoiceActionsEl = document.createElement('div');
    this.radioChoiceActionsEl.className = 'radio-choice-actions';
    this.radioChoiceEl.append(
      this.radioChoiceTitleEl,
      this.radioChoiceBodyEl,
      this.radioChoiceActionsEl
    );

    // 2c. Non-blocking Random Crisis Event Strip (compact bottom choice bar)
    this.randomEventEl = document.createElement('div');
    this.randomEventEl.id = 'random-event-strip';
    this.randomEventEl.dataset.qa = 'random-event-strip';
    this.randomEventEl.className = 'random-event-strip';
    this.randomEventEl.style.display = 'none';

    const randomHead = document.createElement('div');
    randomHead.className = 'random-event-head';
    this.randomEventIconEl = document.createElement('span');
    this.randomEventIconEl.className = 'random-event-icon';
    const randomMeta = document.createElement('div');
    randomMeta.className = 'random-event-meta';
    this.randomEventTitleEl = document.createElement('div');
    this.randomEventTitleEl.className = 'random-event-title';
    this.randomEventBodyEl = document.createElement('div');
    this.randomEventBodyEl.className = 'random-event-body';
    randomMeta.append(this.randomEventTitleEl, this.randomEventBodyEl);
    randomHead.append(this.randomEventIconEl, randomMeta);

    this.randomEventActionsEl = document.createElement('div');
    this.randomEventActionsEl.className = 'random-event-actions';
    this.randomEventEl.append(randomHead, this.randomEventActionsEl);

    // 3. Toast alert banner
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'hud-toast';

    // 3b. Top Golden Achievement Unlock Banner (non-blocking, queued)
    this.achievementBannerEl = document.createElement('div');
    this.achievementBannerEl.id = 'achievement-banner';
    this.achievementBannerEl.dataset.qa = 'achievement-banner';
    this.achievementBannerEl.className = 'achievement-banner';
    this.achievementBannerEl.setAttribute('aria-live', 'polite');
    this.achievementBannerIconEl = document.createElement('span');
    this.achievementBannerIconEl.className = 'achievement-banner-icon';
    const achBannerText = document.createElement('div');
    achBannerText.className = 'achievement-banner-text';
    const achBannerKicker = document.createElement('div');
    achBannerKicker.className = 'achievement-banner-kicker';
    achBannerKicker.textContent = '成就解锁';
    this.achievementBannerTitleEl = document.createElement('div');
    this.achievementBannerTitleEl.className = 'achievement-banner-title';
    achBannerText.append(achBannerKicker, this.achievementBannerTitleEl);
    this.achievementBannerTierEl = document.createElement('span');
    this.achievementBannerTierEl.className = 'achievement-banner-tier';
    this.achievementBannerEl.append(
      this.achievementBannerIconEl,
      achBannerText,
      this.achievementBannerTierEl
    );

    // 4. Bottom dock: joystick + backpack + action cluster
    this.bottomBar = document.createElement('div');
    this.bottomBar.className = 'hud-bottom';

    this.joyZone = document.createElement('div');
    this.joyZone.className = 'joystick-zone';
    this.joyBase = document.createElement('div');
    this.joyBase.className = 'joystick-base';
    this.joyArc = document.createElement('div');
    this.joyArc.className = 'joystick-arc';
    this.joyArc.innerHTML =
      '<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M 27 17 A 42 42 0 0 1 73 17" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg>';
    this.joyKnob = document.createElement('div');
    this.joyKnob.className = 'joystick-knob';
    const joyHint = document.createElement('div');
    joyHint.className = 'joystick-hint';
    joyHint.textContent = '拖动 / WASD';
    this.joyBase.append(this.joyArc, this.joyKnob, joyHint);
    this.joyZone.appendChild(this.joyBase);
    this.bindJoystickEvents();

    const centerDock = document.createElement('div');
    centerDock.className = 'center-dock';
    this.backpackPill = document.createElement('div');
    this.backpackPill.className = 'backpack-pill';
    this.backpackText = document.createElement('span');
    this.backpackText.textContent = `🎒 0/${SLED_SPEC.baseCapacity}`;
    this.backpackPill.appendChild(this.backpackText);
    centerDock.appendChild(this.backpackPill);

    const actionDock = document.createElement('div');
    actionDock.className = 'action-dock';

    // Upgrade popover (Hour-66 Flare + Lv1->Lv4 facilities + Snow Sled + Radio Tower + Heat Brazier)
    this.upgradePopover = document.createElement('div');
    this.upgradePopover.className = 'upgrade-popover';

    // Hour-66 Rooftop Signal Flare urgent row (top of drawer when unlocked)
    {
      const card = document.createElement('div');
      card.className = 'upgrade-card flare-card';
      card.style.display = 'none';
      const info = document.createElement('div');
      info.className = 'upgrade-card-info';
      const titleEl = document.createElement('div');
      titleEl.className = 'upgrade-card-title';
      titleEl.textContent = `🚨 ${FLARE_SPEC.title}`;
      const subEl = document.createElement('div');
      subEl.className = 'upgrade-card-sub';
      subEl.textContent = FLARE_SPEC.benefit;
      info.append(titleEl, subEl);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'upgrade-go-btn flare-go-btn';
      btn.dataset.upgrade = 'flare';
      btn.textContent = `🪨${FLARE_SPEC.coal} 🪵${FLARE_SPEC.wood}`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cb.onAction({ type: 'launch_flare' });
      });

      card.append(info, btn);
      this.upgradePopover.appendChild(card);
      this.flareUpgradeCard = { cardEl: card, titleEl, subEl, btn };
    }

    const upgradeCards = {} as Record<
      FacilityKey,
      { titleEl: HTMLElement; subEl: HTMLElement; btn: HTMLButtonElement }
    >;

    for (const key of FACILITY_ORDER) {
      const card = document.createElement('div');
      card.className = 'upgrade-card';
      const info = document.createElement('div');
      info.className = 'upgrade-card-info';
      const titleEl = document.createElement('div');
      titleEl.className = 'upgrade-card-title';
      titleEl.textContent = `${FACILITY_META[key].icon} ${FACILITY_META[key].name} Lv.1`;
      const subEl = document.createElement('div');
      subEl.className = 'upgrade-card-sub';
      subEl.textContent = UPGRADE_SPECS[key][2].benefit;
      info.append(titleEl, subEl);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'upgrade-go-btn';
      btn.dataset.upgrade = key;
      btn.textContent = '升级';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const type =
          key === 'furnace'
            ? 'upgrade_furnace'
            : key === 'walls'
              ? 'upgrade_walls'
              : 'upgrade_beds';
        this.cb.onAction({ type });
      });

      card.append(info, btn);
      this.upgradePopover.appendChild(card);
      upgradeCards[key] = { titleEl, subEl, btn };
    }
    this.upgradeCards = upgradeCards;

    // Craftable Snow Sled row (backpack 24 -> 36)
    {
      const card = document.createElement('div');
      card.className = 'upgrade-card';
      const info = document.createElement('div');
      info.className = 'upgrade-card-info';
      const titleEl = document.createElement('div');
      titleEl.className = 'upgrade-card-title';
      titleEl.textContent = `🛷 ${SLED_SPEC.title}`;
      const subEl = document.createElement('div');
      subEl.className = 'upgrade-card-sub';
      subEl.textContent = SLED_SPEC.benefit;
      info.append(titleEl, subEl);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'upgrade-go-btn';
      btn.dataset.upgrade = 'sled';
      btn.textContent = `🪵${SLED_SPEC.wood} 🪨${SLED_SPEC.coal}`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cb.onAction({ type: 'build_sled' });
      });

      card.append(info, btn);
      this.upgradePopover.appendChild(card);
      this.sledUpgradeCard = { titleEl, subEl, btn };
    }

    // Rooftop Radio Tower row
    {
      const card = document.createElement('div');
      card.className = 'upgrade-card';
      const info = document.createElement('div');
      info.className = 'upgrade-card-info';
      const titleEl = document.createElement('div');
      titleEl.className = 'upgrade-card-title';
      titleEl.textContent = `📡 ${RADIO_TOWER_SPEC.title}`;
      const subEl = document.createElement('div');
      subEl.className = 'upgrade-card-sub';
      subEl.textContent = RADIO_TOWER_SPEC.benefit;
      info.append(titleEl, subEl);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'upgrade-go-btn';
      btn.dataset.upgrade = 'radio_tower';
      btn.textContent = `🪵${RADIO_TOWER_SPEC.wood} 🪨${RADIO_TOWER_SPEC.coal}`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cb.onAction({ type: 'build_radio_tower' });
      });

      card.append(info, btn);
      this.upgradePopover.appendChild(card);
      this.radioTowerCard = { titleEl, subEl, btn };
    }

    // Outdoor Heat Brazier quick-build row
    {
      const card = document.createElement('div');
      card.className = 'upgrade-card';
      const info = document.createElement('div');
      info.className = 'upgrade-card-info';
      const titleEl = document.createElement('div');
      titleEl.className = 'upgrade-card-title';
      titleEl.textContent = `🔥 ${BRAZIER_SPEC.title} (0/4)`;
      const subEl = document.createElement('div');
      subEl.className = 'upgrade-card-sub';
      subEl.textContent = BRAZIER_SPEC.benefit;
      info.append(titleEl, subEl);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'upgrade-go-btn';
      btn.dataset.upgrade = 'brazier';
      btn.textContent = `🪵${BRAZIER_SPEC.wood} 🪨${BRAZIER_SPEC.coal}`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cb.onAction({ type: 'build_brazier' });
      });

      card.append(info, btn);
      this.upgradePopover.appendChild(card);
      this.brazierUpgradeCard = { titleEl, subEl, btn };
    }

    // Contextual action row (Radar calibration, Hour-66 flare, wolf nearby, or brazier nearby)
    this.contextRow = document.createElement('div');
    this.contextRow.className = 'action-row context-row';

    this.radarCalibBtn = document.createElement('button');
    this.radarCalibBtn.id = 'btn-calibrate-radar';
    this.radarCalibBtn.type = 'button';
    this.radarCalibBtn.className = 'action-btn urgent radar-calib-btn';
    this.radarCalibBtn.style.display = 'none';
    const radarCalibIcon = document.createElement('span');
    radarCalibIcon.textContent = '📡';
    const radarCalibLabel = document.createElement('span');
    radarCalibLabel.textContent = '校准气象雷达';
    this.radarCalibCostEl = document.createElement('span');
    this.radarCalibCostEl.className = 'cost';
    this.radarCalibCostEl.textContent = `+${RADAR_STATION_SPEC.fuelPackCoal}🪨+${RADAR_STATION_SPEC.fuelPackMeds}💊`;
    this.radarCalibBtn.append(radarCalibIcon, radarCalibLabel, this.radarCalibCostEl);
    this.radarCalibBtn.addEventListener('click', () => {
      this.cb.onAction({ type: 'calibrate_radar' });
    });

    this.flareBtn = document.createElement('button');
    this.flareBtn.id = 'btn-launch-flare';
    this.flareBtn.type = 'button';
    this.flareBtn.className = 'action-btn urgent flare-btn';
    this.flareBtn.style.display = 'none';
    const flareIcon = document.createElement('span');
    flareIcon.textContent = '🚨';
    const flareLabel = document.createElement('span');
    flareLabel.textContent = '发射信号弹';
    this.flareCostEl = document.createElement('span');
    this.flareCostEl.className = 'cost';
    this.flareCostEl.textContent = `🪨${FLARE_SPEC.coal}🪵${FLARE_SPEC.wood}`;
    this.flareBtn.append(flareIcon, flareLabel, this.flareCostEl);
    this.flareBtn.addEventListener('click', () => {
      this.cb.onAction({ type: 'launch_flare' });
    });

    this.wolfRepelBtn = document.createElement('button');
    this.wolfRepelBtn.id = 'btn-repel-wolf';
    this.wolfRepelBtn.type = 'button';
    this.wolfRepelBtn.className = 'action-btn urgent';
    this.wolfRepelBtn.style.display = 'none';
    this.wolfRepelBtn.innerHTML = '<span>🔥</span><span>驱离雪狼</span><span class="cost">火把</span>';
    this.wolfRepelBtn.addEventListener('click', () => {
      this.cb.onAction({ type: 'repel_wolf' });
    });

    this.brazierCtxBtn = document.createElement('button');
    this.brazierCtxBtn.id = 'btn-brazier-ctx';
    this.brazierCtxBtn.type = 'button';
    this.brazierCtxBtn.className = 'action-btn brazier-btn';
    this.brazierCtxBtn.style.display = 'none';
    this.brazierCtxIconEl = document.createElement('span');
    this.brazierCtxIconEl.textContent = '🔥';
    this.brazierCtxLabelEl = document.createElement('span');
    this.brazierCtxLabelEl.textContent = '建暖炉灯柱';
    this.brazierCtxCostEl = document.createElement('span');
    this.brazierCtxCostEl.className = 'cost';
    this.brazierCtxCostEl.textContent = `🪵${BRAZIER_SPEC.wood}🪨${BRAZIER_SPEC.coal}`;
    this.brazierCtxBtn.append(
      this.brazierCtxIconEl,
      this.brazierCtxLabelEl,
      this.brazierCtxCostEl
    );
    this.brazierCtxBtn.addEventListener('click', () => {
      this.cb.onAction(this.activeBrazierAction);
    });

    this.dogCacheCtxBtn = document.createElement('button');
    this.dogCacheCtxBtn.id = 'btn-dog-cache-ctx';
    this.dogCacheCtxBtn.type = 'button';
    this.dogCacheCtxBtn.className = 'action-btn dog-cache-btn';
    this.dogCacheCtxBtn.style.display = 'none';
    this.dogCacheCtxIconEl = document.createElement('span');
    this.dogCacheCtxIconEl.textContent = '🐾';
    this.dogCacheCtxLabelEl = document.createElement('span');
    this.dogCacheCtxLabelEl.textContent = '抚摸风雪';
    this.dogCacheCtxCostEl = document.createElement('span');
    this.dogCacheCtxCostEl.className = 'cost';
    this.dogCacheCtxCostEl.textContent = '+体温';
    this.dogCacheCtxBtn.append(
      this.dogCacheCtxIconEl,
      this.dogCacheCtxLabelEl,
      this.dogCacheCtxCostEl
    );
    this.dogCacheCtxBtn.addEventListener('click', () => {
      this.cb.onAction(this.activeDogCacheAction);
    });

    this.contextRow.append(
      this.radarCalibBtn,
      this.flareBtn,
      this.wolfRepelBtn,
      this.dogCacheCtxBtn,
      this.brazierCtxBtn
    );

    // Core action buttons row
    const actionRow = document.createElement('div');
    actionRow.className = 'action-row';

    this.coalBtn = document.createElement('button');
    this.coalBtn.id = 'btn-add-coal';
    this.coalBtn.type = 'button';
    this.coalBtn.className = 'action-btn primary';
    const coalIcon = document.createElement('span');
    coalIcon.textContent = '🔥';
    const coalLabel = document.createElement('span');
    coalLabel.textContent = '添煤';
    this.coalCostEl = document.createElement('span');
    this.coalCostEl.className = 'cost';
    this.coalCostEl.textContent = `🪨${ACTION_COSTS.addCoalAmount}`;
    this.coalBtn.append(coalIcon, coalLabel, this.coalCostEl);
    this.coalBtn.addEventListener('click', () => {
      this.cb.onAction({ type: 'add_coal' });
    });

    this.repairBtn = document.createElement('button');
    this.repairBtn.id = 'btn-repair-window';
    this.repairBtn.type = 'button';
    this.repairBtn.className = 'action-btn';
    const repairIcon = document.createElement('span');
    repairIcon.textContent = '🔨';
    this.repairLabelEl = document.createElement('span');
    this.repairLabelEl.textContent = '修窗';
    const repairCost = document.createElement('span');
    repairCost.className = 'cost';
    repairCost.textContent = `🪵${ACTION_COSTS.repairWindowWood}`;
    this.repairBtn.append(repairIcon, this.repairLabelEl, repairCost);
    this.repairBtn.addEventListener('click', () => {
      this.cb.onAction({ type: 'repair_window', targetId: this.activeRepairTargetId });
    });

    this.careBtn = document.createElement('button');
    this.careBtn.id = 'btn-care-survivor';
    this.careBtn.type = 'button';
    this.careBtn.className = 'action-btn';
    this.careIconEl = document.createElement('span');
    this.careIconEl.textContent = '🥫';
    this.careLabelEl = document.createElement('span');
    this.careLabelEl.textContent = '喂食';
    this.careCostEl = document.createElement('span');
    this.careCostEl.className = 'cost';
    this.careCostEl.textContent = `🥫${ACTION_COSTS.feedSurvivorFood}`;
    this.careBtn.append(this.careIconEl, this.careLabelEl, this.careCostEl);
    this.careBtn.addEventListener('click', () => {
      this.cb.onAction(this.activeCareAction);
    });

    this.upgradeToggleBtn = document.createElement('button');
    this.upgradeToggleBtn.id = 'btn-toggle-upgrade';
    this.upgradeToggleBtn.type = 'button';
    this.upgradeToggleBtn.className = 'action-btn';
    this.upgradeToggleBtn.innerHTML = '<span>⬆️</span><span>建设</span>';
    this.upgradeDotEl = document.createElement('span');
    this.upgradeDotEl.className = 'upgrade-dot';
    this.upgradeToggleBtn.appendChild(this.upgradeDotEl);
    this.upgradeToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.upgradeOpen = !this.upgradeOpen;
      this.upgradePopover.classList.toggle('open', this.upgradeOpen);
    });

    actionRow.append(this.coalBtn, this.repairBtn, this.careBtn, this.upgradeToggleBtn);
    actionDock.append(this.upgradePopover, this.contextRow, actionRow);

    this.bottomBar.append(this.joyZone, centerDock, actionDock);

    // 5. Title overlay (split top/bottom framing so live 3D glowing bunker shines in center!)
    this.titleOverlay = document.createElement('div');
    this.titleOverlay.className = 'overlay-backdrop title-mode';

    const titleHeader = document.createElement('div');
    titleHeader.className = 'title-hero-top';
    titleHeader.innerHTML = `
      <span class="overlay-badge">FROSTFALL · LAST SHELTER 3D · v15.0</span>
      <h1 class="overlay-title">极寒72小时 3D</h1>
      <p class="overlay-sub">余温脚印 × 9:16战报海报 × 30日热力 × 极光夜空 · 守住最后灯火</p>
    `;

    const titleFooter = document.createElement('div');
    titleFooter.className = 'title-hero-bottom';

    const modeSelector = document.createElement('div');
    modeSelector.className = 'mode-selector';
    modeSelector.setAttribute('role', 'radiogroup');
    modeSelector.setAttribute('aria-label', '选择生存模式');
    for (const modeId of DIFFICULTY_ORDER) {
      const prof = DIFFICULTY_PROFILES[modeId];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `btn-mode-${modeId}`;
      btn.className = `mode-capsule${modeId === this.selectedDifficulty ? ' active' : ''}`;
      btn.dataset.mode = modeId;
      btn.setAttribute('aria-pressed', modeId === this.selectedDifficulty ? 'true' : 'false');
      const modeIcon =
        modeId === 'normal'
          ? '🔥'
          : modeId === 'extreme'
            ? '❄️'
            : modeId === 'endless'
              ? '🌌'
              : '📅';
      btn.innerHTML = `<span class="mode-capsule-icon">${modeIcon}</span><span class="mode-capsule-label">${prof.shortLabel}</span>`;
      if (modeId === 'daily') {
        const pillStreak = document.createElement('span');
        pillStreak.id = 'daily-pill-streak';
        pillStreak.dataset.qa = 'daily-pill-streak';
        pillStreak.className = 'mode-capsule-streak';
        pillStreak.style.display = 'none';
        pillStreak.setAttribute('aria-hidden', 'true');
        btn.appendChild(pillStreak);
        this.titleDailyPillStreakEl = pillStreak;
      }
      btn.addEventListener('click', () => {
        this.setSelectedDifficulty(modeId);
        this.cb.onSelectMode?.(modeId);
      });
      modeSelector.appendChild(btn);
      this.titleModeBtns.set(modeId, btn);
    }

    this.titleModeDetailEl = document.createElement('div');
    this.titleModeDetailEl.id = 'title-mode-detail';
    this.titleModeDetailEl.className = 'title-mode-detail';

    // v10.0 Challenge Mutators 3-pill strip directly below mode description
    this.titleMutatorsRow = document.createElement('div');
    this.titleMutatorsRow.id = 'title-mutators-row';
    this.titleMutatorsRow.dataset.qa = 'title-mutators-row';
    this.titleMutatorsRow.className = 'title-mutators-row';
    this.titleMutatorsRow.setAttribute('role', 'group');
    this.titleMutatorsRow.setAttribute('aria-label', '挑战词条');

    for (const mutId of MUTATOR_ORDER) {
      const def = MUTATOR_DEFS[mutId];
      const bonusPct = Math.round(def.scoreBonus * 100);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `btn-mutator-${mutId}`;
      btn.className = 'mutator-pill';
      btn.dataset.mutator = mutId;
      btn.title = def.desc;
      btn.setAttribute('aria-pressed', 'false');
      btn.innerHTML = `<span class="mutator-pill-top"><span class="mutator-pill-icon">${def.icon}</span><span class="mutator-pill-name">${def.shortLabel}</span></span><span class="mutator-pill-bonus">+${bonusPct}%</span>`;
      btn.addEventListener('click', () => {
        const nextSet = new Set(this.selectedMutators);
        if (nextSet.has(mutId)) {
          nextSet.delete(mutId);
        } else {
          nextSet.add(mutId);
        }
        const ordered = MUTATOR_ORDER.filter((id) => nextSet.has(id));
        this.setSelectedMutators(ordered);
        this.cb.onToggleMutator?.(mutId);
      });
      this.titleMutatorsRow.appendChild(btn);
      this.titleMutatorBtns.set(mutId, btn);
    }

    this.titleHonorRow = document.createElement('div');
    this.titleHonorRow.className = 'title-honor-row';
    this.titleHonorRow.style.display = 'none';

    this.titleCrownBadgeEl = document.createElement('div');
    this.titleCrownBadgeEl.id = 'title-crown-badge';
    this.titleCrownBadgeEl.dataset.qa = 'title-crown-badge';
    this.titleCrownBadgeEl.className = 'title-crown-badge';
    this.titleCrownBadgeEl.style.display = 'none';
    this.titleCrownBadgeEl.setAttribute('aria-hidden', 'true');

    this.titleDailyStreakBadgeEl = document.createElement('div');
    this.titleDailyStreakBadgeEl.id = 'title-daily-streak-badge';
    this.titleDailyStreakBadgeEl.dataset.qa = 'title-daily-streak-badge';
    this.titleDailyStreakBadgeEl.className = 'title-daily-streak-badge';
    this.titleDailyStreakBadgeEl.style.display = 'none';
    this.titleDailyStreakBadgeEl.setAttribute('aria-hidden', 'true');

    this.titleRecordEl = document.createElement('div');
    this.titleRecordEl.id = 'title-stats';
    this.titleRecordEl.className = 'title-record-pill';

    this.titleHonorRow.append(
      this.titleCrownBadgeEl,
      this.titleDailyStreakBadgeEl,
      this.titleRecordEl
    );

    // v9.0 One-Tap Resume Checkpoint Row (shown above primary CTA when a valid checkpoint exists)
    this.titleResumeRow = document.createElement('div');
    this.titleResumeRow.id = 'title-resume-row';
    this.titleResumeRow.dataset.qa = 'title-resume-row';
    this.titleResumeRow.className = 'title-resume-row hidden';
    this.titleResumeRow.setAttribute('aria-hidden', 'true');

    this.titleResumeBtn = document.createElement('button');
    this.titleResumeBtn.id = 'btn-resume-checkpoint';
    this.titleResumeBtn.dataset.qa = 'resume-checkpoint-btn';
    this.titleResumeBtn.type = 'button';
    this.titleResumeBtn.className = 'cta-btn title-resume-btn';
    this.titleResumeBtn.textContent = '▶ 继续上次坚守';
    this.titleResumeBtn.addEventListener('click', () => {
      this.cb.onResumeCheckpoint?.();
    });

    this.titleResumeClearBtn = document.createElement('button');
    this.titleResumeClearBtn.id = 'btn-clear-checkpoint';
    this.titleResumeClearBtn.dataset.qa = 'clear-checkpoint-btn';
    this.titleResumeClearBtn.type = 'button';
    this.titleResumeClearBtn.className = 'title-resume-clear-btn';
    this.titleResumeClearBtn.title = '清除存档';
    this.titleResumeClearBtn.setAttribute('aria-label', '清除上次存档');
    this.titleResumeClearBtn.textContent = '×';
    this.titleResumeClearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onClearCheckpoint?.();
      this.setCheckpointMeta(null);
    });

    this.titleResumeRow.append(this.titleResumeBtn, this.titleResumeClearBtn);

    const titleCtaRow = document.createElement('div');
    titleCtaRow.className = 'title-cta-row';

    this.titleStartBtn = document.createElement('button');
    this.titleStartBtn.id = 'btn-start';
    this.titleStartBtn.dataset.testid = 'start-btn';
    this.titleStartBtn.type = 'button';
    this.titleStartBtn.className = 'cta-btn title-cta';
    this.titleStartBtn.textContent = '开始求生';
    this.titleStartBtn.addEventListener('click', () => {
      this.cb.onStart(this.selectedDifficulty);
    });

    this.titleAchBtn = document.createElement('button');
    this.titleAchBtn.id = 'btn-title-achievements';
    this.titleAchBtn.dataset.qa = 'title-achievements-btn';
    this.titleAchBtn.type = 'button';
    this.titleAchBtn.className = 'cta-btn secondary-cta title-ach-btn';
    this.titleAchBtn.textContent = `🏆 勋章 0/${ACHIEVEMENT_DEFS.length}`;
    this.titleAchBtn.addEventListener('click', () => {
      this.openAchievementModal();
    });

    titleCtaRow.append(this.titleStartBtn, this.titleAchBtn);

    titleFooter.append(
      modeSelector,
      this.titleModeDetailEl,
      this.titleMutatorsRow,
      this.titleHonorRow,
      this.titleResumeRow,
      titleCtaRow
    );
    this.titleOverlay.append(titleHeader, titleFooter);

    // 6. Endgame settlement overlay (victory / defeat)
    this.endOverlay = document.createElement('div');
    this.endOverlay.className = 'overlay-backdrop hidden';

    this.endCardEl = document.createElement('div');
    this.endCardEl.className = 'overlay-card';
    this.endBadgeEl = document.createElement('span');
    this.endBadgeEl.className = 'overlay-badge';
    this.endTitleEl = document.createElement('h2');
    this.endTitleEl.className = 'overlay-title';
    this.endSubEl = document.createElement('p');
    this.endSubEl.className = 'overlay-sub';

    const statsGrid = document.createElement('div');
    statsGrid.className = 'overlay-stats';
    const mkStat = (label: string): HTMLElement => {
      const box = document.createElement('div');
      box.className = 'stat-box';
      const lbl = document.createElement('div');
      lbl.className = 'stat-label';
      lbl.textContent = label;
      const val = document.createElement('div');
      val.className = 'stat-val';
      val.textContent = '0';
      box.append(lbl, val);
      statsGrid.appendChild(box);
      return val;
    };
    this.endStatHoursEl = mkStat('存活时长');
    this.endStatSurvEl = mkStat('幸存者');
    this.endStatCoalEl = mkStat('消耗煤炭');
    this.endStatScoreEl = mkStat('生存评分');

    this.endBonusesEl = document.createElement('div');
    this.endBonusesEl.className = 'end-bonuses';

    // Compact Highlight Timeline inside victory/defeat settlement card
    this.endTimelineEl = document.createElement('div');
    this.endTimelineEl.className = 'end-timeline';
    this.endTimelineEl.dataset.qa = 'end-timeline';
    this.endTimelineEl.style.display = 'none';

    const endTimelineHead = document.createElement('div');
    endTimelineHead.className = 'end-timeline-header';
    const endTimelineTitle = document.createElement('span');
    endTimelineTitle.className = 'end-timeline-title';
    endTimelineTitle.textContent = '📖 本局高光时间轴';

    const endTimelineBtns = document.createElement('div');
    endTimelineBtns.className = 'end-timeline-btns';

    this.endTimelineCopyBtn = document.createElement('button');
    this.endTimelineCopyBtn.id = 'btn-end-copy-log';
    this.endTimelineCopyBtn.dataset.qa = 'end-copy-log-btn';
    this.endTimelineCopyBtn.type = 'button';
    this.endTimelineCopyBtn.className = 'end-timeline-btn';
    this.endTimelineCopyBtn.textContent = '📋 复制';
    this.endTimelineCopyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const entries = this.lastSnapshot?.survivalLog ?? [];
      void copyTextToClipboard(formatSurvivalLogPlainText(entries, this.lastSnapshot)).then(() => {
        this.endTimelineCopyBtn.textContent = '✅ 已复制';
        if (this.endLogCopyFeedbackTimer !== null) {
          window.clearTimeout(this.endLogCopyFeedbackTimer);
        }
        this.endLogCopyFeedbackTimer = window.setTimeout(() => {
          this.endTimelineCopyBtn.textContent = '📋 复制';
          this.endLogCopyFeedbackTimer = null;
        }, 2000);
      });
    });

    this.endTimelineToggleBtn = document.createElement('button');
    this.endTimelineToggleBtn.id = 'btn-end-toggle-log';
    this.endTimelineToggleBtn.dataset.qa = 'end-toggle-log-btn';
    this.endTimelineToggleBtn.type = 'button';
    this.endTimelineToggleBtn.className = 'end-timeline-btn toggle-btn';
    this.endTimelineToggleBtn.textContent = '展开全部';
    this.endTimelineToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.endTimelineExpanded = !this.endTimelineExpanded;
      if (this.lastSnapshot) {
        this.renderEndTimeline(this.lastSnapshot.survivalLog);
      }
    });

    endTimelineBtns.append(this.endTimelineCopyBtn, this.endTimelineToggleBtn);
    endTimelineHead.append(endTimelineTitle, endTimelineBtns);

    this.endTimelineListEl = document.createElement('div');
    this.endTimelineListEl.className = 'end-timeline-list';
    this.endTimelineEl.append(endTimelineHead, this.endTimelineListEl);

    this.endRecordEl = document.createElement('div');
    this.endRecordEl.className = 'end-record-line';

    const endActions = document.createElement('div');
    endActions.className = 'end-actions';

    this.continueEndlessBtn = document.createElement('button');
    this.continueEndlessBtn.id = 'btn-continue-endless';
    this.continueEndlessBtn.dataset.testid = 'continue-endless-btn';
    this.continueEndlessBtn.type = 'button';
    this.continueEndlessBtn.className = 'cta-btn endless-cta';
    this.continueEndlessBtn.textContent = '🌌 继续坚守无尽模式 (72h+)';
    this.continueEndlessBtn.style.display = 'none';
    this.continueEndlessBtn.addEventListener('click', () => {
      this.closeShareCard();
      if (this.cb.onContinueEndless) {
        this.cb.onContinueEndless();
      } else {
        this.cb.onAction({ type: 'continue_endless' });
      }
    });

    const endSubRow = document.createElement('div');
    endSubRow.className = 'end-actions-row';

    this.shareCardBtn = document.createElement('button');
    this.shareCardBtn.id = 'btn-share-card';
    this.shareCardBtn.dataset.testid = 'share-card-btn';
    this.shareCardBtn.type = 'button';
    this.shareCardBtn.className = 'cta-btn secondary-cta';
    this.shareCardBtn.textContent = '🖼️ 生成战绩卡';
    this.shareCardBtn.addEventListener('click', () => {
      if (this.lastSnapshot) {
        this.openShareCard(this.lastSnapshot);
      }
    });

    this.restartBtn = document.createElement('button');
    this.restartBtn.id = 'btn-restart';
    this.restartBtn.dataset.testid = 'restart-btn';
    this.restartBtn.type = 'button';
    this.restartBtn.className = 'cta-btn';
    this.restartBtn.textContent = '再来一局';
    this.restartBtn.addEventListener('click', () => {
      this.closeShareCard();
      this.upgradeOpen = false;
      this.upgradePopover.classList.remove('open');
      this.cb.onRestart(this.selectedDifficulty);
    });

    endSubRow.append(this.shareCardBtn, this.restartBtn);
    endActions.append(this.continueEndlessBtn, endSubRow);

    this.endCardEl.append(
      this.endBadgeEl,
      this.endTitleEl,
      this.endSubEl,
      statsGrid,
      this.endBonusesEl,
      this.endTimelineEl,
      this.endRecordEl,
      endActions
    );
    this.endOverlay.appendChild(this.endCardEl);

    // 7. Shareable Survival Postcard Modal (pure Canvas 2D, offline PNG + clipboard copy)
    this.shareModal = document.createElement('div');
    this.shareModal.id = 'share-card-modal';
    this.shareModal.className = 'share-modal-backdrop hidden';
    this.shareModal.setAttribute('aria-hidden', 'true');

    const shareDialog = document.createElement('div');
    shareDialog.className = 'share-modal-dialog';

    const shareHeader = document.createElement('div');
    shareHeader.className = 'share-modal-header';
    const shareTitle = document.createElement('div');
    shareTitle.className = 'share-modal-title';
    shareTitle.textContent = '🖼️ 极寒生存战绩明信片';
    const shareTopClose = document.createElement('button');
    shareTopClose.id = 'btn-share-close-x';
    shareTopClose.type = 'button';
    shareTopClose.className = 'share-close-x';
    shareTopClose.setAttribute('aria-label', '关闭明信片预览');
    shareTopClose.textContent = '✕';
    shareTopClose.addEventListener('click', () => this.closeShareCard());
    shareHeader.append(shareTitle, shareTopClose);

    const shareLayoutToggle = document.createElement('div');
    shareLayoutToggle.className = 'share-layout-toggle';
    shareLayoutToggle.dataset.qa = 'share-layout-toggle';
    shareLayoutToggle.setAttribute('role', 'tablist');
    shareLayoutToggle.setAttribute('aria-label', '选择战绩卡版式');

    const layoutOptions: Array<{ id: ShareCardLayout; btnId: string; label: string }> = [
      { id: 'compact', btnId: 'btn-share-layout-compact', label: '精简明信片 (1080×1350)' },
      { id: 'chronicle', btnId: 'btn-share-layout-chronicle', label: '72h 胶片编年史 (1080×1880)' },
    ];
    for (const opt of layoutOptions) {
      const btn = document.createElement('button');
      btn.id = opt.btnId;
      btn.type = 'button';
      btn.className = `share-layout-btn${opt.id === this.shareCardLayout ? ' active' : ''}`;
      btn.dataset.layout = opt.id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', opt.id === this.shareCardLayout ? 'true' : 'false');
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        this.setShareCardLayout(opt.id);
      });
      shareLayoutToggle.appendChild(btn);
      this.shareLayoutBtns.set(opt.id, btn);
    }

    this.shareCanvasWrap = document.createElement('div');
    this.shareCanvasWrap.className = 'share-canvas-wrap';
    this.shareCanvas = document.createElement('canvas');
    this.shareCanvas.id = 'share-card-canvas';
    this.shareCanvas.width = POSTCARD_WIDTH;
    this.shareCanvas.height = POSTCARD_HEIGHT;
    this.shareCanvas.className = 'share-card-canvas';
    this.shareCanvasWrap.appendChild(this.shareCanvas);

    this.shareFeedbackEl = document.createElement('div');
    this.shareFeedbackEl.className = 'share-feedback';
    this.shareFeedbackEl.textContent = '纯 Canvas 2D 本地渲染 · 1080×1350 高清无水印';

    const shareActions = document.createElement('div');
    shareActions.className = 'share-modal-actions';

    const downloadBtn = document.createElement('button');
    downloadBtn.id = 'btn-download-postcard';
    downloadBtn.type = 'button';
    downloadBtn.className = 'cta-btn share-btn-primary';
    downloadBtn.textContent = '📤 分享 PNG';
    downloadBtn.addEventListener('click', () => {
      if (!this.lastSnapshot) return;
      void shareOrDownloadSurvivalPostcard(
        this.shareCanvas,
        this.lastSnapshot,
        this.shareCardLayout
      ).then((res) => {
        this.shareFeedbackEl.textContent =
          res.mode === 'shared'
            ? `✅ 已调用系统分享 · ${res.filename}`
            : `✅ 已导出 ${res.filename}`;
      });
    });

    const copyBtn = document.createElement('button');
    copyBtn.id = 'btn-copy-summary';
    copyBtn.type = 'button';
    copyBtn.className = 'cta-btn secondary-cta share-btn-copy';
    copyBtn.textContent = '📋 复制战绩文案';
    copyBtn.addEventListener('click', () => {
      if (!this.lastSnapshot) return;
      void copyShareSummaryText(this.lastSnapshot).then((ok) => {
        this.shareFeedbackEl.textContent = ok
          ? '✅ 战绩文案已复制到剪贴板！'
          : 'ℹ️ 当前环境受限，请直接下载 PNG 明信片';
      });
    });

    const sharePolaroidBtn = document.createElement('button');
    sharePolaroidBtn.id = 'btn-share-polaroid-gallery';
    sharePolaroidBtn.dataset.qa = 'share-polaroid-gallery-btn';
    sharePolaroidBtn.type = 'button';
    sharePolaroidBtn.className = 'cta-btn secondary-cta share-btn-polaroid';
    sharePolaroidBtn.textContent = '🎞️ 本局胶片';
    sharePolaroidBtn.addEventListener('click', () => {
      this.cb.onOpenPolaroidGallery?.();
    });

    const closeBtn = document.createElement('button');
    closeBtn.id = 'btn-close-share-card';
    closeBtn.type = 'button';
    closeBtn.className = 'cta-btn share-btn-close';
    closeBtn.textContent = '关闭';
    closeBtn.addEventListener('click', () => this.closeShareCard());

    shareActions.append(downloadBtn, copyBtn, sharePolaroidBtn, closeBtn);
    shareDialog.append(
      shareHeader,
      shareLayoutToggle,
      this.shareCanvasWrap,
      this.shareFeedbackEl,
      shareActions
    );
    this.shareModal.appendChild(shareDialog);
    this.shareModal.addEventListener('click', (e) => {
      if (e.target === this.shareModal) this.closeShareCard();
    });

    // 8. Dual-Tab Achievement Wall & Mutator Mastery Modal (v15.0)
    this.achievementModal = document.createElement('div');
    this.achievementModal.id = 'achievement-modal';
    this.achievementModal.dataset.qa = 'achievement-modal';
    this.achievementModal.className = 'ach-modal-backdrop hidden';
    this.achievementModal.setAttribute('aria-hidden', 'true');

    const achDialog = document.createElement('div');
    achDialog.className = 'ach-modal-dialog';

    const achHeader = document.createElement('div');
    achHeader.className = 'ach-modal-header';
    const achTitleWrap = document.createElement('div');
    achTitleWrap.className = 'ach-modal-title-wrap';
    const achTitle = document.createElement('div');
    achTitle.className = 'ach-modal-title';
    achTitle.textContent = '🏆 极寒成就勋章墙';
    this.achievementProgressTextEl = document.createElement('div');
    this.achievementProgressTextEl.className = 'ach-progress-text';
    this.achievementProgressTextEl.textContent = `已解锁 0 / ${ACHIEVEMENT_DEFS.length}`;
    achTitleWrap.append(achTitle, this.achievementProgressTextEl);

    const achCloseBtn = document.createElement('button');
    achCloseBtn.id = 'btn-close-achievements';
    achCloseBtn.dataset.qa = 'close-achievements-btn';
    achCloseBtn.type = 'button';
    achCloseBtn.className = 'share-close-x';
    achCloseBtn.setAttribute('aria-label', '关闭成就勋章墙');
    achCloseBtn.textContent = '✕';
    achCloseBtn.addEventListener('click', () => this.closeAchievementModal());
    achHeader.append(achTitleWrap, achCloseBtn);

    // Dual-tab switcher (#ach-tab-bar)
    this.achievementTabBarEl = document.createElement('div');
    this.achievementTabBarEl.id = 'ach-tab-bar';
    this.achievementTabBarEl.dataset.qa = 'ach-tab-bar';
    this.achievementTabBarEl.className = 'ach-tab-bar';
    this.achievementTabBarEl.setAttribute('role', 'tablist');
    this.achievementTabBarEl.setAttribute('aria-label', '荣誉勋章与词条精通切换');

    this.achievementTabBadgesBtn = document.createElement('button');
    this.achievementTabBadgesBtn.id = 'btn-ach-tab-badges';
    this.achievementTabBadgesBtn.dataset.qa = 'ach-tab-badges';
    this.achievementTabBadgesBtn.dataset.achTab = 'badges';
    this.achievementTabBadgesBtn.type = 'button';
    this.achievementTabBadgesBtn.className = 'ach-tab-btn active';
    this.achievementTabBadgesBtn.setAttribute('role', 'tab');
    this.achievementTabBadgesBtn.setAttribute('aria-selected', 'true');
    this.achievementTabBadgesBtn.setAttribute('aria-controls', 'ach-badges-panel');
    this.achievementTabBadgesBtn.textContent = `🏆 生存勋章 (0/${ACHIEVEMENT_DEFS.length})`;
    this.achievementTabBadgesBtn.addEventListener('click', () => {
      this.setAchievementsTab('badges');
    });

    this.achievementTabMutatorsBtn = document.createElement('button');
    this.achievementTabMutatorsBtn.id = 'btn-ach-tab-mutators';
    this.achievementTabMutatorsBtn.dataset.qa = 'ach-tab-mutators';
    this.achievementTabMutatorsBtn.dataset.achTab = 'mutators';
    this.achievementTabMutatorsBtn.type = 'button';
    this.achievementTabMutatorsBtn.className = 'ach-tab-btn';
    this.achievementTabMutatorsBtn.setAttribute('role', 'tab');
    this.achievementTabMutatorsBtn.setAttribute('aria-selected', 'false');
    this.achievementTabMutatorsBtn.setAttribute('aria-controls', 'ach-mutators-panel');
    this.achievementTabMutatorsBtn.textContent = '⚔️ 词条精通 (3+宗师)';
    this.achievementTabMutatorsBtn.addEventListener('click', () => {
      this.setAchievementsTab('mutators');
    });

    this.achievementTabBarEl.append(
      this.achievementTabBadgesBtn,
      this.achievementTabMutatorsBtn
    );

    this.achievementModalBodyEl = document.createElement('div');
    this.achievementModalBodyEl.className = 'ach-modal-body';

    // Tab 1: 12-Badge Survival Achievement Wall (#ach-badges-panel)
    this.achievementBadgesPanelEl = document.createElement('div');
    this.achievementBadgesPanelEl.id = 'ach-badges-panel';
    this.achievementBadgesPanelEl.dataset.qa = 'ach-badges-panel';
    this.achievementBadgesPanelEl.className = 'ach-tab-panel';
    this.achievementBadgesPanelEl.setAttribute('role', 'tabpanel');
    this.achievementBadgesPanelEl.setAttribute('aria-labelledby', 'btn-ach-tab-badges');

    const achBarTrack = document.createElement('div');
    achBarTrack.className = 'ach-progress-track';
    this.achievementProgressFillEl = document.createElement('div');
    this.achievementProgressFillEl.className = 'ach-progress-fill';
    this.achievementProgressFillEl.style.width = '0%';
    achBarTrack.appendChild(this.achievementProgressFillEl);

    this.achievementGridEl = document.createElement('div');
    this.achievementGridEl.className = 'ach-grid';
    this.achievementGridEl.dataset.qa = 'achievement-grid';

    this.achievementBadgesPanelEl.append(achBarTrack, this.achievementGridEl);

    // Tab 2: Mutator Mastery & Personal Records Matrix (#ach-mutators-panel)
    this.achievementMutatorsPanelEl = document.createElement('div');
    this.achievementMutatorsPanelEl.id = 'ach-mutators-panel';
    this.achievementMutatorsPanelEl.dataset.qa = 'ach-mutators-panel';
    this.achievementMutatorsPanelEl.className = 'ach-tab-panel ach-mutators-panel hidden';
    this.achievementMutatorsPanelEl.setAttribute('role', 'tabpanel');
    this.achievementMutatorsPanelEl.setAttribute('aria-labelledby', 'btn-ach-tab-mutators');
    this.achievementMutatorsPanelEl.setAttribute('aria-hidden', 'true');

    this.achievementModalBodyEl.append(
      this.achievementBadgesPanelEl,
      this.achievementMutatorsPanelEl
    );

    achDialog.append(achHeader, this.achievementTabBarEl, this.achievementModalBodyEl);
    this.achievementModal.appendChild(achDialog);
    this.achievementModal.addEventListener('click', (e) => {
      if (e.target === this.achievementModal) this.closeAchievementModal();
    });

    // 8b. v7.0 72h Survival Log Modal
    this.logModal = document.createElement('div');
    this.logModal.id = 'survival-log-modal';
    this.logModal.dataset.qa = 'survival-log-modal';
    this.logModal.className = 'log-modal-backdrop hidden';
    this.logModal.setAttribute('aria-hidden', 'true');

    const logDialog = document.createElement('div');
    logDialog.className = 'log-modal-dialog';

    const logHeader = document.createElement('div');
    logHeader.className = 'log-modal-header';

    this.logModalTitleEl = document.createElement('div');
    this.logModalTitleEl.className = 'log-modal-title';
    this.logModalTitleEl.textContent = '📖 生存日志 · 0条';

    const logHeaderActions = document.createElement('div');
    logHeaderActions.className = 'log-modal-header-actions';

    this.logModalCopyBtn = document.createElement('button');
    this.logModalCopyBtn.id = 'btn-copy-survival-log';
    this.logModalCopyBtn.dataset.qa = 'copy-log-btn';
    this.logModalCopyBtn.type = 'button';
    this.logModalCopyBtn.className = 'log-copy-btn';
    this.logModalCopyBtn.textContent = '📋 复制日志';
    this.logModalCopyBtn.addEventListener('click', () => {
      const entries = this.lastSnapshot?.survivalLog ?? [];
      void copyTextToClipboard(formatSurvivalLogPlainText(entries, this.lastSnapshot)).then(() => {
        this.logModalCopyBtn.textContent = '✅ 已复制';
        this.logModalCopyBtn.classList.add('copied');
        if (this.logCopyFeedbackTimer !== null) {
          window.clearTimeout(this.logCopyFeedbackTimer);
        }
        this.logCopyFeedbackTimer = window.setTimeout(() => {
          this.logModalCopyBtn.textContent = '📋 复制日志';
          this.logModalCopyBtn.classList.remove('copied');
          this.logCopyFeedbackTimer = null;
        }, 2200);
      });
    });

    const logCloseBtn = document.createElement('button');
    logCloseBtn.id = 'btn-close-survival-log';
    logCloseBtn.dataset.qa = 'close-log-btn';
    logCloseBtn.type = 'button';
    logCloseBtn.className = 'share-close-x';
    logCloseBtn.setAttribute('aria-label', '关闭生存日志');
    logCloseBtn.textContent = '✕';
    logCloseBtn.addEventListener('click', () => this.openLogModal(false));

    logHeaderActions.append(this.logModalCopyBtn, logCloseBtn);
    logHeader.append(this.logModalTitleEl, logHeaderActions);

    this.logModalListEl = document.createElement('div');
    this.logModalListEl.className = 'log-timeline-list';
    this.logModalListEl.dataset.qa = 'survival-log-list';

    logDialog.append(logHeader, this.logModalListEl);
    this.logModal.appendChild(logDialog);
    this.logModal.addEventListener('click', (e) => {
      if (e.target === this.logModal) this.openLogModal(false);
    });

    // 8c. v8.0 Glassmorphic Pause Menu Modal
    this.pauseModal = document.createElement('div');
    this.pauseModal.id = 'pause-modal';
    this.pauseModal.dataset.qa = 'pause-modal';
    this.pauseModal.className = 'pause-modal-backdrop hidden';
    this.pauseModal.setAttribute('aria-hidden', 'true');

    const pauseDialog = document.createElement('div');
    pauseDialog.className = 'pause-modal-dialog';

    const pauseTitle = document.createElement('div');
    pauseTitle.className = 'pause-modal-title';
    pauseTitle.textContent = '⏸ 守望已暂停';

    this.pauseStatusPillEl = document.createElement('div');
    this.pauseStatusPillEl.id = 'pause-status-pill';
    this.pauseStatusPillEl.className = 'pause-status-pill';
    this.pauseStatusPillEl.textContent = 'D1 · 00:00 · ❄ -25°C';

    const pauseActions = document.createElement('div');
    pauseActions.className = 'pause-modal-actions';

    const pauseResumeBtn = document.createElement('button');
    pauseResumeBtn.id = 'btn-pause-resume';
    pauseResumeBtn.dataset.qa = 'pause-resume-btn';
    pauseResumeBtn.type = 'button';
    pauseResumeBtn.className = 'cta-btn pause-btn-primary';
    pauseResumeBtn.textContent = '▶ 继续游戏';
    pauseResumeBtn.addEventListener('click', () => {
      this.cb.onTogglePause?.();
    });

    this.pauseSaveBtn = document.createElement('button');
    this.pauseSaveBtn.id = 'btn-pause-save';
    this.pauseSaveBtn.dataset.qa = 'pause-save-btn';
    this.pauseSaveBtn.type = 'button';
    this.pauseSaveBtn.className = 'cta-btn secondary-cta pause-btn-save';
    this.pauseSaveBtn.textContent = '💾 立即存档';
    this.pauseSaveBtn.addEventListener('click', () => {
      const meta = this.cb.onSaveCheckpoint?.();
      if (meta) {
        this.showPauseSaveHint(meta);
      }
    });

    this.pauseSaveHintEl = document.createElement('div');
    this.pauseSaveHintEl.id = 'pause-save-hint';
    this.pauseSaveHintEl.dataset.qa = 'pause-save-hint';
    this.pauseSaveHintEl.className = 'pause-save-hint hidden';
    this.pauseSaveHintEl.setAttribute('aria-live', 'polite');

    const pausePhotoBtn = document.createElement('button');
    pausePhotoBtn.id = 'btn-pause-photo';
    pausePhotoBtn.dataset.qa = 'pause-photo-btn';
    pausePhotoBtn.type = 'button';
    pausePhotoBtn.className = 'cta-btn secondary-cta pause-btn-secondary';
    pausePhotoBtn.textContent = '📷 拍照模式';
    pausePhotoBtn.addEventListener('click', () => {
      if (this.cb.onEnterPhotoMode) {
        this.cb.onEnterPhotoMode();
      } else {
        this.setPhotoMode({ ...this.photoModeState, active: true });
      }
    });

    const pauseLogBtn = document.createElement('button');
    pauseLogBtn.id = 'btn-pause-log';
    pauseLogBtn.dataset.qa = 'pause-log-btn';
    pauseLogBtn.type = 'button';
    pauseLogBtn.className = 'cta-btn secondary-cta pause-btn-secondary';
    pauseLogBtn.textContent = '📖 生存日志';
    pauseLogBtn.addEventListener('click', () => {
      this.openLogModal(true);
    });

    const pausePolaroidBtn = document.createElement('button');
    pausePolaroidBtn.id = 'btn-pause-polaroid-gallery';
    pausePolaroidBtn.dataset.qa = 'pause-polaroid-gallery-btn';
    pausePolaroidBtn.type = 'button';
    pausePolaroidBtn.className = 'cta-btn secondary-cta pause-btn-polaroid';
    pausePolaroidBtn.textContent = '🎞️ 本局胶片';
    pausePolaroidBtn.addEventListener('click', () => {
      this.cb.onOpenPolaroidGallery?.();
    });

    const pauseRestartBtn = document.createElement('button');
    pauseRestartBtn.id = 'btn-pause-restart';
    pauseRestartBtn.dataset.qa = 'pause-restart-btn';
    pauseRestartBtn.type = 'button';
    pauseRestartBtn.className = 'cta-btn pause-btn-danger';
    pauseRestartBtn.textContent = '🔄 重新开始';
    pauseRestartBtn.addEventListener('click', () => {
      this.closeShareCard();
      this.openLogModal(false);
      this.upgradeOpen = false;
      this.upgradePopover.classList.remove('open');
      this.cb.onRestart(this.selectedDifficulty);
    });

    pauseActions.append(
      pauseResumeBtn,
      this.pauseSaveBtn,
      this.pauseSaveHintEl,
      pausePhotoBtn,
      pauseLogBtn,
      pausePolaroidBtn,
      pauseRestartBtn
    );
    pauseDialog.append(pauseTitle, this.pauseStatusPillEl, pauseActions);
    this.pauseModal.appendChild(pauseDialog);

    // 9. 3D Cinema Photo Mode Floating UI + Shutter Flash
    this.photoShutterFlashEl = document.createElement('div');
    this.photoShutterFlashEl.id = 'photo-shutter-flash';
    this.photoShutterFlashEl.className = 'photo-shutter-flash';
    this.photoShutterFlashEl.setAttribute('aria-hidden', 'true');

    this.photoOverlayEl = document.createElement('div');
    this.photoOverlayEl.id = 'photo-mode-overlay';
    this.photoOverlayEl.dataset.qa = 'photo-mode-overlay';
    this.photoOverlayEl.className = 'photo-mode-overlay';
    this.photoOverlayEl.setAttribute('aria-hidden', 'true');

    const photoHintPill = document.createElement('div');
    photoHintPill.className = 'photo-hint-pill';
    photoHintPill.textContent = '📷 拖拽 360° 环绕 · 滚轮/双指缩放';

    this.photoWatermarkPreviewEl = document.createElement('div');
    this.photoWatermarkPreviewEl.id = 'photo-watermark-preview';
    this.photoWatermarkPreviewEl.dataset.qa = 'photo-watermark-preview';
    this.photoWatermarkPreviewEl.className = 'photo-watermark-preview';
    const wmTitle = document.createElement('div');
    wmTitle.className = 'photo-wm-title';
    wmTitle.textContent = 'FROSTFALL 3D';
    this.photoWatermarkSubEl = document.createElement('div');
    this.photoWatermarkSubEl.className = 'photo-wm-sub';
    this.photoWatermarkSubEl.textContent = 'DAY 1 · -25°C · STANDARD 72H';
    this.photoWatermarkPreviewEl.append(wmTitle, this.photoWatermarkSubEl);

    const photoToolbar = document.createElement('div');
    photoToolbar.className = 'photo-toolbar';
    photoToolbar.dataset.qa = 'photo-toolbar';

    const photoFilterRow = document.createElement('div');
    photoFilterRow.className = 'photo-filter-row';
    for (const fid of PHOTO_FILTER_ORDER) {
      const fspec = PHOTO_FILTERS[fid];
      const fbtn = document.createElement('button');
      fbtn.type = 'button';
      fbtn.className = `photo-filter-btn${fid === this.photoModeState.filter ? ' active' : ''}`;
      fbtn.dataset.photoFilter = fid;
      fbtn.textContent = fspec.label;
      fbtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setPhotoMode({ ...this.photoModeState, filter: fid });
        this.cb.onPhotoFilterChange?.(fid);
      });
      photoFilterRow.appendChild(fbtn);
      this.photoFilterBtns.set(fid, fbtn);
    }

    const photoActionRow = document.createElement('div');
    photoActionRow.className = 'photo-action-row';

    this.photoWatermarkBtn = document.createElement('button');
    this.photoWatermarkBtn.id = 'btn-photo-watermark';
    this.photoWatermarkBtn.dataset.qa = 'photo-watermark-btn';
    this.photoWatermarkBtn.type = 'button';
    this.photoWatermarkBtn.className = 'photo-tool-btn active';
    this.photoWatermarkBtn.textContent = '🏷️ 水印 开';
    this.photoWatermarkBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = !this.photoModeState.watermark;
      this.setPhotoMode({ ...this.photoModeState, watermark: next });
      this.cb.onPhotoWatermarkToggle?.(next);
    });

    this.photoCaptureBtn = document.createElement('button');
    this.photoCaptureBtn.id = 'btn-photo-capture';
    this.photoCaptureBtn.dataset.qa = 'photo-capture-btn';
    this.photoCaptureBtn.type = 'button';
    this.photoCaptureBtn.className = 'photo-tool-btn capture-btn';
    this.photoCaptureBtn.textContent = '📸 保存高清 PNG';
    this.photoCaptureBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.flashPhotoShutter();
      void this.cb.onPhotoCapture?.();
    });

    const photoExitBtn = document.createElement('button');
    photoExitBtn.id = 'btn-photo-exit';
    photoExitBtn.dataset.qa = 'photo-exit-btn';
    photoExitBtn.type = 'button';
    photoExitBtn.className = 'photo-tool-btn exit-btn';
    photoExitBtn.textContent = '✕ 退出';
    photoExitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.cb.onExitPhotoMode) {
        this.cb.onExitPhotoMode();
      } else {
        this.setPhotoMode({ ...this.photoModeState, active: false });
      }
    });

    photoActionRow.append(this.photoWatermarkBtn, this.photoCaptureBtn, photoExitBtn);
    photoToolbar.append(photoFilterRow, photoActionRow);
    this.photoOverlayEl.append(photoHintPill, this.photoWatermarkPreviewEl, photoToolbar);

    this.root.append(
      this.worldFxLayer,
      this.topBar,
      this.onboardingCapsule,
      this.settingsDrawer,
      this.midLeft,
      this.radioChoiceEl,
      this.randomEventEl,
      this.toastEl,
      this.achievementBannerEl,
      this.thermalLegendEl,
      this.bottomBar,
      this.photoOverlayEl,
      this.photoShutterFlashEl,
      this.titleOverlay,
      this.endOverlay,
      this.pauseModal,
      this.shareModal,
      this.achievementModal,
      this.logModal
    );

    // Mount 0-draw-call SVG Tactical Snowfield Micro-Compass + Buried Cache pulsing gold diamonds
    this.compass = new TacticalCompass(this.root);
    this.initCompassBuriedCacheLayer();

    // Close upgrade popover, settings drawer, or modals on outside click / Escape
    this.boundDocPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        this.upgradeOpen &&
        !this.upgradePopover.contains(target) &&
        !this.upgradeToggleBtn.contains(target)
      ) {
        this.upgradeOpen = false;
        this.upgradePopover.classList.remove('open');
      }
      if (
        this.settingsDrawerOpen &&
        !this.settingsDrawer.contains(target) &&
        !this.settingsBtn.contains(target)
      ) {
        this.openSettingsDrawer(false);
      }
    };
    this.boundKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        if (this.photoModeState.active) {
          if (this.cb.onExitPhotoMode) {
            this.cb.onExitPhotoMode();
          } else {
            this.setPhotoMode({ ...this.photoModeState, active: false });
          }
        } else if (this.logModalOpen) {
          this.openLogModal(false);
        } else if (this.achievementModalOpen) {
          this.closeAchievementModal();
        } else if (this.shareModalOpen) {
          this.closeShareCard();
        } else if (this.settingsDrawerOpen) {
          this.openSettingsDrawer(false);
        } else if (this.upgradeOpen) {
          this.upgradeOpen = false;
          this.upgradePopover.classList.remove('open');
        }
      }
    };
    window.addEventListener('pointerdown', this.boundDocPointerDown);
    window.addEventListener('keydown', this.boundKeyDown);

    this.syncSettings();
    this.refreshTitleModeDetail();
    this.refreshTitleRecord();
    this.refreshAchievements();
  }

  private bindJoystickEvents(): void {
    const DEADZONE = 0.12;

    const getMetrics = () => {
      const zoneRect = this.joyZone.getBoundingClientRect();
      const baseSize = Math.max(84, this.joyBase.offsetWidth || 98);
      const baseR = baseSize * 0.5;
      const maxR = Math.max(28, baseR * 0.72);
      return { zoneRect, baseR, maxR };
    };

    const setBasePosition = (localX: number, localY: number) => {
      this.joyBase.style.left = `${localX.toFixed(1)}px`;
      this.joyBase.style.top = `${localY.toFixed(1)}px`;
    };

    const resetBaseToHome = () => {
      this.joyBase.style.left = '';
      this.joyBase.style.top = '';
    };

    const updateFromPointer = (clientX: number, clientY: number) => {
      const { zoneRect, maxR } = getMetrics();
      const localX = clientX - zoneRect.left;
      const localY = clientY - zoneRect.top;
      const dx = localX - this.joyAnchorX;
      const dy = localY - this.joyAnchorY;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(maxR, dist);
      const rawNorm = clamped / maxR;

      if (dist > 1e-4) {
        const ux = dx / dist;
        const uy = dy / dist;
        this.joyKnob.style.transform = `translate(${(ux * clamped).toFixed(1)}px, ${(uy * clamped).toFixed(1)}px)`;

        if (rawNorm <= DEADZONE) {
          this.joyVec.x = 0;
          this.joyVec.z = 0;
          this.joyArc.style.opacity = '0';
        } else {
          const remapped = (rawNorm - DEADZONE) / (1 - DEADZONE);
          // Smooth cubic-blended curve: fine precision near center, crisp full speed at rim
          const curved = 0.42 * remapped + 0.58 * remapped * remapped * remapped;
          this.joyVec.x = ux * curved;
          this.joyVec.z = uy * curved;
          const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
          this.joyArc.style.transform = `rotate(${angleDeg.toFixed(1)}deg)`;
          this.joyArc.style.opacity = (0.35 + remapped * 0.65).toFixed(2);
        }
      } else {
        this.joyVec.x = 0;
        this.joyVec.z = 0;
        this.joyKnob.style.transform = 'translate(0px, 0px)';
        this.joyArc.style.opacity = '0';
      }
    };

    const resetJoy = () => {
      this.joyPointerId = null;
      this.joyVec.x = 0;
      this.joyVec.z = 0;
      this.joyZone.classList.remove('active');
      this.joyBase.classList.remove('active');
      this.joyKnob.style.transform = 'translate(0px, 0px)';
      this.joyArc.style.opacity = '0';
      resetBaseToHome();
    };

    this.joyZone.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.joyPointerId = e.pointerId;
      try {
        this.joyZone.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events without active capture
      }

      const { zoneRect, baseR } = getMetrics();
      const pad = baseR + 4;
      const rawX = e.clientX - zoneRect.left;
      const rawY = e.clientY - zoneRect.top;
      this.joyAnchorX = Math.max(pad, Math.min(zoneRect.width - pad, rawX));
      this.joyAnchorY = Math.max(pad, Math.min(zoneRect.height - pad, rawY));

      this.joyZone.classList.add('active');
      this.joyBase.classList.add('active');
      setBasePosition(this.joyAnchorX, this.joyAnchorY);
      updateFromPointer(e.clientX, e.clientY);
    });

    this.joyZone.addEventListener('pointermove', (e) => {
      if (this.joyPointerId !== e.pointerId) return;
      e.stopPropagation();
      updateFromPointer(e.clientX, e.clientY);
    });

    this.joyZone.addEventListener('pointerup', (e) => {
      if (this.joyPointerId !== e.pointerId) return;
      e.stopPropagation();
      resetJoy();
    });

    this.joyZone.addEventListener('pointercancel', (e) => {
      if (this.joyPointerId !== e.pointerId) return;
      resetJoy();
    });
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.settingsState.muted = muted;
    this.muteBtn.textContent = this.muted ? '🔇 音效：已静音' : '🔊 音效：开启';
    this.muteBtn.classList.toggle('active', !this.muted);
    this.settingsMuteBadgeEl.style.display = this.muted ? 'inline-flex' : 'none';
    this.settingsBtn.classList.toggle('is-muted', this.muted);
  }

  private applyQualityUi(quality: RenderQualityMode): void {
    this.settingsState.quality = quality;
    this.qualityAutoBtn.classList.toggle('active', quality === 'auto');
    this.qualityLowBtn.classList.toggle('active', quality === 'low_power');
  }

  public syncSettings(override?: Partial<HudSettingsState>): void {
    const src = this.cb.getSettings ? this.cb.getSettings() : this.settingsState;
    const merged: HudSettingsState = {
      volume: override?.volume ?? src.volume,
      muted: override?.muted ?? src.muted,
      quality: override?.quality ?? src.quality,
      compassVisible: override?.compassVisible ?? src.compassVisible,
      reducedMotion: override?.reducedMotion ?? src.reducedMotion ?? false,
    };
    this.settingsState = merged;
    const pct = Math.max(0, Math.min(100, Math.round(merged.volume * 100)));
    this.volumeSliderEl.value = String(pct);
    this.volumeValEl.textContent = `${pct}%`;
    this.setMuted(merged.muted);
    this.applyQualityUi(merged.quality);
    this.setCompassVisible(merged.compassVisible);
    this.setReducedMotion(merged.reducedMotion);
  }

  public setReducedMotion(reduced: boolean): void {
    const enabled = Boolean(reduced);
    this.settingsState.reducedMotion = enabled;
    this.reducedMotionToggleBtn.classList.toggle('active', enabled);
    this.reducedMotionToggleBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    this.reducedMotionStateEl.textContent = enabled ? '已开启' : '关闭';
    this.reducedMotionStateEl.classList.toggle('active', enabled);
    this.root.classList.toggle('reduced-motion', enabled);
  }

  public isReducedMotion(): boolean {
    return this.settingsState.reducedMotion;
  }

  public setThermalBlend(blend: number): void {
    const clamped = Number.isFinite(blend) ? Math.max(0, Math.min(1, blend)) : 0;
    this.thermalBlend = clamped;
    if (this.lastSnapshot) {
      this.compass.update(this.lastSnapshot, this.lastCameraYaw, this.thermalBlend);
    }
  }

  public getCompassThermalState(): CompassThermalDebugState {
    return this.compass.getThermalDebugState();
  }

  public openSettingsDrawer(open?: boolean): void {
    const next = open === undefined ? !this.settingsDrawerOpen : Boolean(open);
    if (next) {
      this.syncSettings();
      if (this.upgradeOpen) {
        this.upgradeOpen = false;
        this.upgradePopover.classList.remove('open');
      }
    }
    this.settingsDrawerOpen = next;
    this.settingsDrawer.classList.toggle('open', next);
    this.settingsDrawer.setAttribute('aria-hidden', next ? 'false' : 'true');
    this.settingsBtn.classList.toggle('active', next);
  }

  public isSettingsDrawerOpen(): boolean {
    return this.settingsDrawerOpen;
  }

  public setCompassVisible(visible: boolean): void {
    this.settingsState.compassVisible = visible;
    this.compass.setVisible(visible);
    this.root.classList.toggle('compass-hidden', !visible);
    this.compassToggleBtn.textContent = visible ? '🧭 战术雪原罗盘：显示' : '🧭 战术雪原罗盘：隐藏';
    this.compassToggleBtn.classList.toggle('active', visible);
  }

  public isCompassVisible(): boolean {
    return this.compass.isVisible();
  }

  private renderLogEntriesInto(
    container: HTMLElement,
    entries: SurvivalLogEntry[],
    compact: boolean
  ): void {
    container.innerHTML = '';
    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'log-empty';
      empty.textContent = '尚无生存记录，开启极寒 72 小时守望后将自动铭刻里程碑';
      container.appendChild(empty);
      return;
    }
    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = `${compact ? 'end-timeline-item' : 'log-entry'} tone-${entry.tone}`;
      row.dataset.logId = String(entry.id);
      row.dataset.tone = entry.tone;

      const timeEl = document.createElement('span');
      timeEl.className = compact ? 'end-timeline-time' : 'log-time-pill';
      timeEl.textContent = entry.timeLabel;

      const iconEl = document.createElement('span');
      iconEl.className = compact ? 'end-timeline-icon' : 'log-icon';
      iconEl.textContent = entry.icon;

      if (compact) {
        const textEl = document.createElement('span');
        textEl.className = 'end-timeline-text';
        textEl.textContent = entry.title;
        row.append(timeEl, iconEl, textEl);
      } else {
        const body = document.createElement('div');
        body.className = 'log-content';
        const titleEl = document.createElement('div');
        titleEl.className = 'log-title';
        titleEl.textContent = entry.title;
        body.appendChild(titleEl);
        if (entry.detail) {
          const detailEl = document.createElement('div');
          detailEl.className = 'log-detail';
          detailEl.textContent = entry.detail;
          body.appendChild(detailEl);
        }
        row.append(timeEl, iconEl, body);
      }
      container.appendChild(row);
    }
  }

  public refreshSurvivalLogModal(): void {
    const entries = this.lastSnapshot?.survivalLog ?? [];
    this.lastRenderedLogCount = entries.length;
    this.logModalTitleEl.textContent = `📖 生存日志 · ${entries.length}条`;
    this.renderLogEntriesInto(this.logModalListEl, entries, false);
  }

  public openLogModal(open?: boolean): void {
    const next = open === undefined ? true : Boolean(open);
    if (next) {
      this.openSettingsDrawer(false);
      this.refreshSurvivalLogModal();
    }
    this.logModalOpen = next;
    this.logModal.classList.toggle('hidden', !next);
    this.logModal.setAttribute('aria-hidden', next ? 'false' : 'true');
    if (this.lastSnapshot) {
      this.syncPauseModalVisibility(this.lastSnapshot);
    }
    this.syncThermalLegendVisibility();
  }

  public isLogModalOpen(): boolean {
    return this.logModalOpen;
  }

  private renderEndTimeline(entries: SurvivalLogEntry[]): void {
    if (!entries || entries.length === 0) {
      this.endTimelineEl.style.display = 'none';
      return;
    }
    this.endTimelineEl.style.display = 'flex';
    const hasMore = entries.length > 3;
    const shown = this.endTimelineExpanded ? entries : pickHighlightLogEntries(entries, 3);
    this.endTimelineListEl.classList.toggle('expanded', this.endTimelineExpanded);
    this.renderLogEntriesInto(this.endTimelineListEl, shown, true);

    if (hasMore) {
      this.endTimelineToggleBtn.style.display = 'inline-flex';
      this.endTimelineToggleBtn.textContent = this.endTimelineExpanded
        ? '收起'
        : `展开全部 (${entries.length})`;
    } else {
      this.endTimelineToggleBtn.style.display = 'none';
    }
  }

  private resolveAchievementsList(): Array<AchievementDef & { unlocked: boolean }> {
    if (this.cb.getAchievements) {
      return this.cb.getAchievements();
    }
    const unlockedSet = new Set(loadFrostfallStats().achievements);
    return ACHIEVEMENT_DEFS.map((def) => ({
      ...def,
      unlocked: unlockedSet.has(def.id),
    }));
  }

  public refreshAchievements(): void {
    const list = this.resolveAchievementsList();
    const unlockedCount = list.filter((a) => a.unlocked).length;
    const total = list.length || ACHIEVEMENT_DEFS.length;
    const pct = total > 0 ? Math.round((unlockedCount / total) * 100) : 0;

    this.titleAchBtn.textContent = `🏆 勋章 ${unlockedCount}/${total}`;
    this.achievementTabBadgesBtn.textContent = `🏆 生存勋章 (${unlockedCount}/${total})`;
    this.achievementTabMutatorsBtn.textContent = '⚔️ 词条精通 (3+宗师)';
    this.achievementProgressFillEl.style.width = `${pct}%`;

    const tierLabelMap: Record<AchievementDef['tier'], string> = {
      bronze: '青铜',
      silver: '白银',
      gold: '黄金',
      legend: '传说',
    };

    this.achievementGridEl.innerHTML = '';
    for (const item of list) {
      const card = document.createElement('div');
      card.className = `ach-card tier-${item.tier} ${item.unlocked ? 'unlocked' : 'locked'}`;
      card.dataset.achievementId = item.id;
      card.dataset.unlocked = item.unlocked ? '1' : '0';

      const top = document.createElement('div');
      top.className = 'ach-card-top';
      const icon = document.createElement('span');
      icon.className = 'ach-card-icon';
      icon.textContent = item.icon;
      const tier = document.createElement('span');
      tier.className = `ach-card-tier tier-${item.tier}`;
      tier.textContent = item.unlocked ? `✓ ${tierLabelMap[item.tier]}` : tierLabelMap[item.tier];
      top.append(icon, tier);

      const title = document.createElement('div');
      title.className = 'ach-card-title';
      title.textContent = item.title;

      const desc = document.createElement('div');
      desc.className = 'ach-card-desc';
      desc.textContent = item.desc;

      card.append(top, title, desc);
      this.achievementGridEl.appendChild(card);
    }

    const masterySummary = this.refreshMutatorMastery();
    this.achievementProgressTextEl.textContent =
      this.activeAchievementsTab === 'mutators'
        ? masterySummary
        : `已解锁 ${unlockedCount} / ${total}`;
  }

  private refreshMutatorMastery(): string {
    const stats = loadFrostfallStats();
    const mStats = stats.mutatorStats;
    const totalMutators = MUTATOR_ORDER.length;
    const clearedCount = MUTATOR_ORDER.filter((id) => (mStats[id]?.clears ?? 0) > 0).length;
    const fullVictories = Math.max(0, Math.floor(stats.fullMutatorVictories || 0));
    const isCrowned = fullVictories > 0;
    const bestMult = Math.max(1, Number(stats.bestMutatorMult) || 1);
    const bestMutScore = Math.max(0, Math.round(Number(stats.bestMutatorScore) || 0));
    const progressPct = isCrowned
      ? 100
      : Math.round((clearedCount / Math.max(1, totalMutators)) * 100);

    this.achievementMutatorsPanelEl.innerHTML = '';

    // 1. Grandmaster 1.80x Crown Progress Banner
    const crownCard = document.createElement('div');
    crownCard.className = `mutator-mastery-crown-card${isCrowned ? ' is-crowned' : ''}`;
    crownCard.dataset.qa = 'mutator-mastery-crown-card';
    crownCard.dataset.crowned = isCrowned ? '1' : '0';

    const crownHead = document.createElement('div');
    crownHead.className = 'mutator-crown-head';

    const crownTitle = document.createElement('div');
    crownTitle.className = 'mutator-crown-title';
    crownTitle.textContent = `👑 ${FULL_MUTATOR_SCORE_MULT.toFixed(2)}× 满词条宗师`;

    const crownBadge = document.createElement('span');
    crownBadge.className = `mutator-crown-status${isCrowned ? ' crowned' : ''}`;
    crownBadge.textContent = isCrowned
      ? `已加冕 · 满词条通关 ${fullVictories} 次`
      : '未加冕 · 冲击三词条 72h 救援';
    crownHead.append(crownTitle, crownBadge);

    const crownTrack = document.createElement('div');
    crownTrack.className = 'mutator-crown-bar-track';
    const crownFill = document.createElement('div');
    crownFill.className = `mutator-crown-bar-fill${isCrowned ? ' crowned' : ''}`;
    crownFill.style.width = `${progressPct}%`;
    crownTrack.appendChild(crownFill);

    const crownMeta = document.createElement('div');
    crownMeta.className = 'mutator-crown-meta';
    const clearedSpan = document.createElement('span');
    clearedSpan.className = 'mutator-crown-cleared';
    clearedSpan.textContent = `${clearedCount}/${totalMutators} 项词条已通关`;
    const bestSpan = document.createElement('span');
    bestSpan.className = 'mutator-crown-best';
    bestSpan.textContent = `最高倍率 ${bestMult.toFixed(2)}× · 词条最高分 ${bestMutScore}`;
    crownMeta.append(clearedSpan, bestSpan);

    crownCard.append(crownHead, crownTrack, crownMeta);

    // 2. 3 Individual Mutator Mastery Cards
    const masteryList = document.createElement('div');
    masteryList.className = 'mutator-mastery-list';
    masteryList.dataset.qa = 'mutator-mastery-list';

    for (const mutId of MUTATOR_ORDER) {
      const def = MUTATOR_DEFS[mutId];
      const rec = mStats[mutId] ?? { bestHours: 0, bestScore: 0, clears: 0, plays: 0 };
      const stars =
        rec.clears >= 2 ? 3 : rec.clears >= 1 ? 2 : rec.bestHours >= 24 || rec.plays >= 1 ? 1 : 0;
      const starGlyphs = `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;
      const bonusPct = Math.round(def.scoreBonus * 100);

      const card = document.createElement('div');
      card.className = `mutator-mastery-card${
        stars >= 3 ? ' mastery-3' : stars === 2 ? ' mastery-2' : stars === 1 ? ' mastery-1' : ' mastery-0'
      }`;
      card.dataset.mutatorId = mutId;
      card.dataset.stars = String(stars);

      const head = document.createElement('div');
      head.className = 'mutator-card-head';

      const idGroup = document.createElement('div');
      idGroup.className = 'mutator-card-id';
      const iconEl = document.createElement('span');
      iconEl.className = 'mutator-card-icon';
      iconEl.textContent = def.icon;
      const nameEl = document.createElement('span');
      nameEl.className = 'mutator-card-name';
      nameEl.textContent = def.label;
      const bonusEl = document.createElement('span');
      bonusEl.className = 'mutator-card-bonus';
      bonusEl.textContent = `+${bonusPct}%`;
      idGroup.append(iconEl, nameEl, bonusEl);

      const starsEl = document.createElement('span');
      starsEl.className = `mutator-card-stars stars-${stars}`;
      starsEl.setAttribute('aria-label', `精通星级 ${stars}/3`);
      starsEl.textContent = starGlyphs;

      head.append(idGroup, starsEl);

      const descEl = document.createElement('div');
      descEl.className = 'mutator-card-desc';
      descEl.textContent = def.desc;

      const statsRow = document.createElement('div');
      statsRow.className = 'mutator-card-stats';
      const cellItems = [
        { label: '最长存活', val: `${rec.bestHours.toFixed(1)}h` },
        { label: '最高分', val: `${rec.bestScore}` },
        { label: '72h通关', val: `${rec.clears}次` },
      ];
      for (const item of cellItems) {
        const cell = document.createElement('div');
        cell.className = 'mutator-stat-cell';
        const lbl = document.createElement('span');
        lbl.className = 'mutator-stat-label';
        lbl.textContent = item.label;
        const val = document.createElement('span');
        val.className = 'mutator-stat-val';
        val.textContent = item.val;
        cell.append(lbl, val);
        statsRow.appendChild(cell);
      }

      card.append(head, descEl, statsRow);
      masteryList.appendChild(card);
    }

    // 3. 4-Mode Career Bests Strip (#ach-mode-bests-section)
    const dailyStreak = Math.max(0, Math.floor(stats.dailyStreak || 0));
    const bestDailyStreak = Math.max(dailyStreak, Math.floor(stats.bestDailyStreak || 0));

    const modeBestsSection = document.createElement('div');
    modeBestsSection.id = 'ach-mode-bests-section';
    modeBestsSection.className = 'mode-bests-section';
    modeBestsSection.dataset.qa = 'ach-mode-bests-section';

    const modeBestsHead = document.createElement('div');
    modeBestsHead.className = 'mode-bests-head';

    const modeBestsTitle = document.createElement('div');
    modeBestsTitle.className = 'mode-bests-title';
    modeBestsTitle.textContent = '🏅 四模式生涯最佳纪录';

    const streakPill = document.createElement('span');
    streakPill.id = 'ach-daily-streak-badge';
    streakPill.dataset.qa = 'ach-daily-streak-badge';
    streakPill.dataset.streak = String(dailyStreak);
    streakPill.dataset.bestStreak = String(bestDailyStreak);
    streakPill.className = `ach-daily-streak-badge${dailyStreak > 0 ? ' is-active' : ''}`;
    streakPill.textContent =
      bestDailyStreak > 0
        ? `🔥 每日连胜×${dailyStreak} · 最高×${bestDailyStreak}`
        : '🔥 每日连胜 0 天';

    modeBestsHead.append(modeBestsTitle, streakPill);

    const modeBestsGrid = document.createElement('div');
    modeBestsGrid.className = 'mode-bests-grid';
    modeBestsGrid.dataset.qa = 'ach-mode-bests-grid';

    const modeIconMap: Record<DifficultyMode, string> = {
      normal: '🔥',
      extreme: '❄️',
      endless: '🌌',
      daily: '📅',
    };

    for (const modeId of DIFFICULTY_ORDER) {
      const prof = DIFFICULTY_PROFILES[modeId];
      const rec = stats.modeBests?.[modeId] ?? {
        bestHours: 0,
        bestScore: 0,
        victories: 0,
        plays: 0,
      };

      const mCard = document.createElement('div');
      mCard.className = `mode-best-card${rec.plays > 0 ? ' has-record' : ''}`;
      mCard.dataset.modeBest = modeId;
      mCard.dataset.played = rec.plays > 0 ? '1' : '0';

      const mHead = document.createElement('div');
      mHead.className = 'mode-best-head';

      const mName = document.createElement('span');
      mName.className = 'mode-best-name';
      mName.textContent = `${modeIconMap[modeId]} ${prof.shortLabel}`;

      const mRatio = document.createElement('span');
      mRatio.className = 'mode-best-record';
      mRatio.textContent = `${rec.victories}胜/${rec.plays}局`;

      mHead.append(mName, mRatio);

      const mHours = document.createElement('div');
      mHours.className = 'mode-best-hours';
      mHours.textContent = `${rec.bestHours.toFixed(1)}h`;

      const mScore = document.createElement('div');
      mScore.className = 'mode-best-score';
      mScore.textContent = `${Math.round(rec.bestScore).toLocaleString('en-US')} 分`;

      mCard.append(mHead, mHours, mScore);
      modeBestsGrid.appendChild(mCard);
    }

    modeBestsSection.append(modeBestsHead, modeBestsGrid);

    // 3b. 7-Day / 30-Day Arctic Check-In Calendar & Heatmap Section (#ach-daily-calendar-section)
    const todayStr = getTodayDateString();
    const isHeatmap30d = this.dailyCalendarRange === '30d';
    const rangeDays = isHeatmap30d ? DAILY_CALENDAR_HEATMAP_DAYS : DAILY_CALENDAR_STRIP_DAYS;
    const recentCheckInDays = getRecentDailyCheckInDays(stats.dailyWinHistory, todayStr, rangeDays);
    const recentCheckedCount = recentCheckInDays.filter((d) => d.checked).length;
    const todayChecked = Boolean(recentCheckInDays[recentCheckInDays.length - 1]?.checked);

    const dailyCalSection = document.createElement('div');
    dailyCalSection.id = 'ach-daily-calendar-section';
    dailyCalSection.className = `daily-cal-section${isHeatmap30d ? ' is-range-30d' : ' is-range-7d'}`;
    dailyCalSection.dataset.qa = 'ach-daily-calendar-section';
    dailyCalSection.dataset.range = this.dailyCalendarRange;
    dailyCalSection.dataset.checkedCount = String(recentCheckedCount);
    dailyCalSection.dataset.totalDays = String(rangeDays);
    dailyCalSection.dataset.todayChecked = todayChecked ? '1' : '0';

    const dailyCalHead = document.createElement('div');
    dailyCalHead.className = 'daily-cal-head';

    const dailyCalHeadLeft = document.createElement('div');
    dailyCalHeadLeft.className = 'daily-cal-head-left';

    const dailyCalTitle = document.createElement('div');
    dailyCalTitle.id = 'ach-daily-calendar-title';
    dailyCalTitle.className = 'daily-cal-title';
    dailyCalTitle.textContent = isHeatmap30d ? '📅 近30日极寒热力' : '📅 近7日极寒打卡';

    const dailyCalToggle = document.createElement('div');
    dailyCalToggle.id = 'ach-daily-cal-toggle';
    dailyCalToggle.dataset.qa = 'ach-daily-cal-toggle';
    dailyCalToggle.className = 'daily-cal-toggle';
    dailyCalToggle.setAttribute('role', 'group');
    dailyCalToggle.setAttribute('aria-label', '极寒打卡周期切换');

    const btn7d = document.createElement('button');
    btn7d.id = 'btn-daily-cal-7d';
    btn7d.type = 'button';
    btn7d.dataset.range = '7d';
    btn7d.dataset.qa = 'btn-daily-cal-7d';
    btn7d.className = `daily-cal-toggle-btn${!isHeatmap30d ? ' active' : ''}`;
    btn7d.setAttribute('aria-pressed', !isHeatmap30d ? 'true' : 'false');
    btn7d.textContent = '7日';
    btn7d.addEventListener('click', () => {
      if (this.dailyCalendarRange !== '7d') {
        this.setDailyCalendarRange('7d');
      }
    });

    const btn30d = document.createElement('button');
    btn30d.id = 'btn-daily-cal-30d';
    btn30d.type = 'button';
    btn30d.dataset.range = '30d';
    btn30d.dataset.qa = 'btn-daily-cal-30d';
    btn30d.className = `daily-cal-toggle-btn${isHeatmap30d ? ' active' : ''}`;
    btn30d.setAttribute('aria-pressed', isHeatmap30d ? 'true' : 'false');
    btn30d.textContent = '30日';
    btn30d.addEventListener('click', () => {
      if (this.dailyCalendarRange !== '30d') {
        this.setDailyCalendarRange('30d');
      }
    });

    dailyCalToggle.append(btn7d, btn30d);
    dailyCalHeadLeft.append(dailyCalTitle, dailyCalToggle);

    const dailyCalSummary = document.createElement('span');
    dailyCalSummary.id = 'ach-daily-calendar-summary';
    dailyCalSummary.dataset.qa = 'ach-daily-calendar-summary';
    dailyCalSummary.className = `daily-cal-summary${
      todayChecked ? ' is-today-checked' : recentCheckedCount > 0 ? ' has-checkins' : ''
    }`;
    const rangeLabel = isHeatmap30d ? '近30日' : '近7日';
    if (dailyStreak > 0 && recentCheckedCount > 0) {
      dailyCalSummary.textContent = `${rangeLabel} ${recentCheckedCount}/${rangeDays} 天 · 连胜×${dailyStreak}`;
    } else if (recentCheckedCount > 0) {
      dailyCalSummary.textContent = `${rangeLabel} ${recentCheckedCount}/${rangeDays} 天 · ${
        todayChecked ? '今日已打卡' : '今日待打卡'
      }`;
    } else {
      dailyCalSummary.textContent = `今日待打卡 · 0/${rangeDays}`;
    }
    dailyCalHead.append(dailyCalHeadLeft, dailyCalSummary);

    if (!isHeatmap30d) {
      const dailyCalGrid = document.createElement('div');
      dailyCalGrid.className = 'daily-cal-grid';
      dailyCalGrid.dataset.qa = 'ach-daily-calendar-grid';
      dailyCalGrid.setAttribute('role', 'list');
      dailyCalGrid.setAttribute('aria-label', '近7日极寒每日打卡日历');

      for (const day of recentCheckInDays) {
        const cell = document.createElement('div');
        cell.className = `daily-cal-cell${day.checked ? ' is-checked' : ' is-unchecked'}${
          day.isToday ? ' is-today' : ''
        }`;
        cell.setAttribute('role', 'listitem');
        cell.dataset.date = day.dateStr;
        cell.dataset.checked = day.checked ? '1' : '0';
        cell.dataset.today = day.isToday ? '1' : '0';
        cell.title = `${day.dateStr} (${day.weekdayLabel})${day.isToday ? ' · 今日' : ''} · ${
          day.checked ? '已通关打卡' : '待打卡'
        }`;

        if (day.isToday) {
          const todayTag = document.createElement('span');
          todayTag.className = 'daily-cal-today-tag';
          todayTag.textContent = '今';
          cell.appendChild(todayTag);
        }

        const weekdayEl = document.createElement('span');
        weekdayEl.className = 'daily-cal-weekday';
        weekdayEl.textContent = day.weekdayLabel;

        const dateEl = document.createElement('span');
        dateEl.className = 'daily-cal-date';
        dateEl.textContent = day.shortDate;

        const markEl = document.createElement('span');
        markEl.className = `daily-cal-mark${day.checked ? ' is-checked' : ''}`;
        if (day.checked) {
          markEl.textContent = '🔥✓';
          markEl.setAttribute('aria-label', '已打卡');
        } else {
          const dotEl = document.createElement('span');
          dotEl.className = 'daily-cal-dot';
          dotEl.setAttribute('aria-hidden', 'true');
          markEl.appendChild(dotEl);
          markEl.setAttribute('aria-label', '未打卡');
        }

        cell.append(weekdayEl, dateEl, markEl);
        dailyCalGrid.appendChild(cell);
      }

      dailyCalSection.append(dailyCalHead, dailyCalGrid);
    } else {
      // Compute active trailing streak indices (ending at today or yesterday) for molten-gold depth
      const activeStreakIndices = new Set<number>();
      let cursor = recentCheckInDays.length - 1;
      if (cursor >= 0 && !recentCheckInDays[cursor].checked) {
        cursor -= 1;
      }
      while (cursor >= 0 && recentCheckInDays[cursor].checked) {
        activeStreakIndices.add(cursor);
        cursor -= 1;
      }

      const heatmapGrid = document.createElement('div');
      heatmapGrid.id = 'ach-daily-heatmap-grid';
      heatmapGrid.className = 'daily-heatmap-grid';
      heatmapGrid.dataset.qa = 'ach-daily-heatmap-grid';
      heatmapGrid.setAttribute('role', 'list');
      heatmapGrid.setAttribute('aria-label', '近30日极寒打卡热力图');

      const recentWindowStart = Math.max(0, recentCheckInDays.length - DAILY_CALENDAR_STRIP_DAYS);
      recentCheckInDays.forEach((day, idx) => {
        const isGoldTier =
          day.checked && (idx >= recentWindowStart || activeStreakIndices.has(idx));
        const tierClass = !day.checked
          ? ' is-unchecked'
          : isGoldTier
            ? ' is-checked is-tier-gold'
            : ' is-checked is-tier-ice';
        const cell = document.createElement('div');
        cell.className = `daily-heatmap-cell${tierClass}${day.isToday ? ' is-today' : ''}`;
        cell.setAttribute('role', 'listitem');
        cell.dataset.date = day.dateStr;
        cell.dataset.checked = day.checked ? '1' : '0';
        cell.dataset.today = day.isToday ? '1' : '0';
        if (day.checked) {
          cell.dataset.tier = isGoldTier ? 'gold' : 'ice';
        }
        const label = `${day.dateStr} (${day.weekdayLabel})${day.isToday ? ' · 今日' : ''} · ${
          day.checked ? '已通关打卡' : '未打卡'
        }`;
        cell.title = label;
        cell.setAttribute('aria-label', label);

        const dayNumEl = document.createElement('span');
        dayNumEl.className = 'daily-heatmap-day';
        dayNumEl.textContent = day.isToday ? '今' : day.shortDate.slice(3);
        cell.appendChild(dayNumEl);

        heatmapGrid.appendChild(cell);
      });

      const heatmapFooter = document.createElement('div');
      heatmapFooter.className = 'daily-heatmap-footer';

      const anchorsEl = document.createElement('div');
      anchorsEl.className = 'daily-heatmap-anchors';
      const firstDay = recentCheckInDays[0];
      const midDay = recentCheckInDays[Math.floor(recentCheckInDays.length / 2)];
      const lastDay = recentCheckInDays[recentCheckInDays.length - 1];
      anchorsEl.textContent = `${firstDay?.shortDate ?? ''} → ${midDay?.shortDate ?? ''} → 今 ${
        lastDay?.shortDate ?? ''
      }`;

      const legendEl = document.createElement('div');
      legendEl.className = 'daily-heatmap-legend';
      legendEl.setAttribute('aria-label', '热力图图例');
      legendEl.innerHTML =
        '<span class="daily-heatmap-legend-item"><span class="daily-heatmap-swatch is-unchecked" aria-hidden="true"></span>未打卡</span>' +
        '<span class="daily-heatmap-legend-item"><span class="daily-heatmap-swatch is-tier-ice" aria-hidden="true"></span><span class="daily-heatmap-swatch is-tier-gold" aria-hidden="true"></span>已通关</span>' +
        '<span class="daily-heatmap-legend-item"><span class="daily-heatmap-swatch is-today" aria-hidden="true"></span>今日</span>';

      heatmapFooter.append(anchorsEl, legendEl);
      dailyCalSection.append(dailyCalHead, heatmapGrid, heatmapFooter);
    }

    // 4. Personal Records Matrix (6-col single row desktop / 3x2 tablet / 2x3 mobile)
    const recordsSection = document.createElement('div');
    recordsSection.id = 'ach-career-strip';
    recordsSection.className = 'personal-records-matrix';
    recordsSection.dataset.qa = 'personal-records-matrix';

    const recordsTitle = document.createElement('div');
    recordsTitle.className = 'personal-records-title';
    recordsTitle.textContent = '📊 个人极寒生涯总览';

    const recordsGrid = document.createElement('div');
    recordsGrid.className = 'personal-records-grid';

    const recordItems = [
      { label: '最长存活', val: `${stats.bestHours.toFixed(1)}h` },
      { label: '历史最高分', val: `${stats.bestScore}` },
      { label: '无尽极限', val: `${stats.bestEndlessHours.toFixed(1)}h` },
      { label: '硬核 -100°C', val: `${stats.extremeVictories}次` },
      { label: '每日最佳', val: `${stats.dailySeedBest}` },
      { label: '胜场 / 总场', val: `${stats.victories}/${stats.plays}` },
    ];

    for (const rec of recordItems) {
      const cell = document.createElement('div');
      cell.className = 'personal-record-cell';
      const lbl = document.createElement('span');
      lbl.className = 'personal-record-label';
      lbl.textContent = rec.label;
      const val = document.createElement('span');
      val.className = 'personal-record-val';
      val.textContent = rec.val;
      cell.append(lbl, val);
      recordsGrid.appendChild(cell);
    }

    recordsSection.append(recordsTitle, recordsGrid);
    this.achievementMutatorsPanelEl.append(
      crownCard,
      masteryList,
      modeBestsSection,
      dailyCalSection,
      recordsSection
    );

    return isCrowned
      ? `👑 满词条通关 ${fullVictories} 次 · 词条已通关 ${clearedCount}/${totalMutators}`
      : `词条已通关 ${clearedCount}/${totalMutators} · 最高倍率 ${bestMult.toFixed(2)}×`;
  }

  private setAchievementsTab(tab: AchievementWallTab): void {
    const next: AchievementWallTab = tab === 'mutators' ? 'mutators' : 'badges';
    this.activeAchievementsTab = next;
    const isBadges = next === 'badges';

    this.achievementTabBadgesBtn.classList.toggle('active', isBadges);
    this.achievementTabBadgesBtn.setAttribute('aria-selected', isBadges ? 'true' : 'false');
    this.achievementTabMutatorsBtn.classList.toggle('active', !isBadges);
    this.achievementTabMutatorsBtn.setAttribute('aria-selected', !isBadges ? 'true' : 'false');

    this.achievementBadgesPanelEl.classList.toggle('hidden', !isBadges);
    this.achievementBadgesPanelEl.setAttribute('aria-hidden', isBadges ? 'false' : 'true');
    this.achievementMutatorsPanelEl.classList.toggle('hidden', isBadges);
    this.achievementMutatorsPanelEl.setAttribute('aria-hidden', isBadges ? 'true' : 'false');

    this.refreshAchievements();
    this.achievementModalBodyEl.scrollTop = 0;
  }

  public openAchievementsTab(tab: AchievementWallTab): void {
    this.setAchievementsTab(tab);
    this.achievementModalOpen = true;
    this.achievementModal.classList.remove('hidden');
    this.achievementModal.setAttribute('aria-hidden', 'false');
    if (this.lastSnapshot) {
      this.syncPauseModalVisibility(this.lastSnapshot);
    }
    this.syncThermalLegendVisibility();
  }

  public getAchievementsTab(): AchievementWallTab {
    return this.activeAchievementsTab;
  }

  public setDailyCalendarRange(range: DailyCalendarRange): DailyCalendarRange {
    const next: DailyCalendarRange = range === '30d' ? '30d' : '7d';
    this.dailyCalendarRange = next;
    this.refreshMutatorMastery();
    return this.dailyCalendarRange;
  }

  public getDailyCalendarRange(): DailyCalendarRange {
    return this.dailyCalendarRange;
  }

  public openAchievementModal(): void {
    this.openAchievementsTab(this.activeAchievementsTab);
  }

  public closeAchievementModal(): void {
    this.achievementModalOpen = false;
    this.achievementModal.classList.add('hidden');
    this.achievementModal.setAttribute('aria-hidden', 'true');
    if (this.lastSnapshot) {
      this.syncPauseModalVisibility(this.lastSnapshot);
    }
    this.syncThermalLegendVisibility();
  }

  public isAchievementModalOpen(): boolean {
    return this.achievementModalOpen;
  }

  public showAchievementUnlock(def: AchievementDef): void {
    this.achievementQueue.push(def);
    this.refreshAchievements();
    if (!this.achievementBannerBusy) {
      this.playNextAchievementBanner();
    }
  }

  private playNextAchievementBanner(): void {
    const next = this.achievementQueue.shift();
    if (!next) {
      this.achievementBannerBusy = false;
      this.achievementBannerEl.classList.remove('visible');
      this.root.classList.remove('has-achievement-banner');
      return;
    }
    this.achievementBannerBusy = true;
    this.root.classList.add('has-achievement-banner');
    const tierNames: Record<AchievementDef['tier'], string> = {
      bronze: '青铜',
      silver: '白银',
      gold: '黄金',
      legend: '传说',
    };
    this.achievementBannerIconEl.textContent = next.icon;
    this.achievementBannerTitleEl.textContent = next.title;
    this.achievementBannerTierEl.textContent = tierNames[next.tier];
    this.achievementBannerEl.className = `achievement-banner tier-${next.tier} visible`;

    if (this.achievementBannerTimer !== null) {
      window.clearTimeout(this.achievementBannerTimer);
    }
    this.achievementBannerTimer = window.setTimeout(() => {
      this.achievementBannerEl.classList.remove('visible');
      this.root.classList.remove('has-achievement-banner');
      this.achievementBannerTimer = window.setTimeout(() => {
        this.achievementBannerTimer = null;
        this.playNextAchievementBanner();
      }, 260);
    }, 2800);
  }

  public setPhotoMode(state: PhotoModeState): void {
    this.photoModeState = { ...state };
    const active = this.photoModeState.active;
    this.root.classList.toggle('photo-mode-active', active);
    this.photoOverlayEl.classList.toggle('active', active);
    this.photoOverlayEl.setAttribute('aria-hidden', active ? 'false' : 'true');

    if (active) {
      this.openSettingsDrawer(false);
      this.openLogModal(false);
      if (this.upgradeOpen) {
        this.upgradeOpen = false;
        this.upgradePopover.classList.remove('open');
      }
      this.updatePhotoWatermarkPreview();
    }

    for (const [fid, btn] of this.photoFilterBtns.entries()) {
      btn.classList.toggle('active', fid === this.photoModeState.filter);
    }
    this.photoWatermarkBtn.classList.toggle('active', this.photoModeState.watermark);
    this.photoWatermarkBtn.textContent = this.photoModeState.watermark ? '🏷️ 水印 开' : '🏷️ 水印 关';
    this.photoWatermarkPreviewEl.style.display = this.photoModeState.watermark ? 'flex' : 'none';
    if (this.lastSnapshot) {
      this.syncPauseModalVisibility(this.lastSnapshot);
    }
    this.syncThermalLegendVisibility();
  }

  public isPhotoModeActive(): boolean {
    return this.photoModeState.active;
  }

  public flashPhotoShutter(): void {
    this.photoShutterFlashEl.classList.remove('flash');
    // Force reflow so rapid captures re-trigger cleanly
    void this.photoShutterFlashEl.offsetWidth;
    this.photoShutterFlashEl.classList.add('flash');
    if (this.photoShutterTimer !== null) {
      window.clearTimeout(this.photoShutterTimer);
    }
    this.photoShutterTimer = window.setTimeout(() => {
      this.photoShutterFlashEl.classList.remove('flash');
      this.photoShutterTimer = null;
    }, 280);
  }

  private updatePhotoWatermarkPreview(): void {
    if (!this.lastSnapshot) return;
    const st = this.lastSnapshot;
    const modeBadge = st.endless.active
      ? `ENDLESS W${st.endless.wave}`
      : DIFFICULTY_PROFILES[st.difficulty].badge;
    this.photoWatermarkSubEl.textContent = `DAY ${st.weather.day} · ${Math.round(st.weather.outsideTempC)}°C · ${modeBadge}`;
  }

  public setSelectedDifficulty(mode: DifficultyMode): void {
    this.selectedDifficulty = mode;
    for (const [m, btn] of this.titleModeBtns.entries()) {
      const active = m === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    this.refreshTitleModeDetail();
  }

  public getSelectedDifficulty(): DifficultyMode {
    return this.selectedDifficulty;
  }

  public setSelectedMutators(mutators: readonly MutatorId[]): void {
    const valid = new Set(mutators);
    this.selectedMutators = MUTATOR_ORDER.filter((id) => valid.has(id));
    for (const [id, btn] of this.titleMutatorBtns.entries()) {
      const active = valid.has(id);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    this.refreshTitleModeDetail();
  }

  public getSelectedMutators(): MutatorId[] {
    return this.selectedMutators.slice();
  }

  private syncThermalLegendVisibility(): void {
    const show =
      this.thermalVisionActive &&
      this.lastMode === 'playing' &&
      !this.photoModeState.active;
    this.thermalLegendEl.classList.toggle('hidden', !show);
    this.thermalLegendEl.setAttribute('aria-hidden', show ? 'false' : 'true');
  }

  public setThermalVisionActive(active: boolean): void {
    this.thermalVisionActive = Boolean(active);
    this.thermalBtn.classList.toggle('active', this.thermalVisionActive);
    this.thermalBtn.setAttribute('aria-pressed', this.thermalVisionActive ? 'true' : 'false');
    this.syncThermalLegendVisibility();
  }

  public isThermalVisionActive(): boolean {
    return this.thermalVisionActive;
  }

  public setCheckpointMeta(meta: CheckpointMeta | null): void {
    this.checkpointMeta = meta;
    if (!meta) {
      this.titleResumeRow.classList.add('hidden');
      this.titleResumeRow.setAttribute('aria-hidden', 'true');
      return;
    }
    const modeShort = DIFFICULTY_PROFILES[meta.difficulty]?.shortLabel ?? meta.difficulty;
    const mutSuffix =
      meta.mutators && meta.mutators.length > 0
        ? ` · ${(meta.mutatorScoreMult && meta.mutatorScoreMult > 1 ? meta.mutatorScoreMult : computeMutatorScoreMult(meta.mutators)).toFixed(2)}×`
        : '';
    this.titleResumeBtn.textContent = `▶ 继续上次坚守 · Day ${meta.day} ${meta.timeLabel} (${modeShort}${mutSuffix})`;
    this.titleResumeRow.classList.remove('hidden');
    this.titleResumeRow.setAttribute('aria-hidden', 'false');
  }

  public getCheckpointMeta(): CheckpointMeta | null {
    return this.checkpointMeta;
  }

  public showPauseSaveHint(meta: CheckpointMeta): void {
    this.pauseSaveHintEl.textContent = `已保存 · Day ${meta.day} ${meta.timeLabel}`;
    this.pauseSaveHintEl.classList.remove('hidden');
  }

  private hidePauseSaveHint(): void {
    if (!this.pauseSaveHintEl.classList.contains('hidden')) {
      this.pauseSaveHintEl.classList.add('hidden');
    }
    this.pauseSaveHintEl.textContent = '';
  }

  private refreshTitleModeDetail(): void {
    const mode = this.selectedDifficulty;
    const prof = DIFFICULTY_PROFILES[mode];
    const hasMutators = this.selectedMutators.length > 0;
    const mutMult = computeMutatorScoreMult(this.selectedMutators);
    const mutSummaryHtml = hasMutators
      ? `<div class="title-mutator-mult" id="title-mutator-mult">⚡ 词条总倍率 <strong>${mutMult.toFixed(2)}×</strong> · ${this.selectedMutators
          .map((id) => `${MUTATOR_DEFS[id].icon}${MUTATOR_DEFS[id].shortLabel}`)
          .join(' ')}</div>`
      : '';

    this.titleModeDetailEl.parentElement?.classList.toggle('has-daily-detail', mode === 'daily');

    if (mode === 'daily') {
      const todayStr = getTodayDateString();
      const seed = computeDailySeedInfo(todayStr);
      const stats = loadFrostfallStats();
      const recentDays = getRecentDailyCheckInDays(stats.dailyWinHistory, todayStr, 7);
      const checkedCount = recentDays.filter((d) => d.checked).length;
      const todayChecked = Boolean(recentDays[recentDays.length - 1]?.checked);
      const tempSign = seed.tempOffsetC >= 0 ? '+' : '';
      const feat = FEATURED_LANDMARK_NAMES[seed.featuredLandmark];
      const dotsHtml = recentDays
        .map(
          (day) =>
            `<span class="title-daily-cal-dot${day.checked ? ' is-checked' : ''}${
              day.isToday ? ' is-today' : ''
            }" data-date="${day.dateStr}" data-checked="${day.checked ? '1' : '0'}" data-today="${
              day.isToday ? '1' : '0'
            }" title="${day.dateStr} (${day.weekdayLabel})${day.isToday ? ' · 今日' : ''} · ${
              day.checked ? '已打卡' : '待打卡'
            }"><span class="title-daily-cal-orb" aria-hidden="true">${
              day.checked ? '✓' : ''
            }</span><span class="title-daily-cal-date">${day.shortDate}</span></span>`
        )
        .join('');
      this.titleModeDetailEl.className = 'title-mode-detail is-daily';
      this.titleModeDetailEl.innerHTML = `
        <div class="daily-seed-top">
          <span class="daily-seed-code">📅 ${seed.dateStr} · ${seed.code}</span>
          <span class="daily-seed-tag">${seed.tagline}</span>
        </div>
        <div class="daily-seed-mods">
          <span class="daily-mod">🌡 ${tempSign}${seed.tempOffsetC}°C</span>
          <span class="daily-mod">📦 ${seed.landmarkYieldMult.toFixed(2)}×</span>
          <span class="daily-mod">⭐ ${feat}+25%</span>
          <span class="daily-mod">🐺 ${seed.wolfAggressionMult.toFixed(2)}×</span>
        </div>
        <div id="title-daily-calendar-strip" class="title-daily-cal-strip" data-qa="title-daily-calendar-strip" data-checked-count="${checkedCount}" data-today-checked="${todayChecked ? '1' : '0'}">
          <span class="title-daily-cal-label">📅 近7日</span>
          <div class="title-daily-cal-dots" role="list" aria-label="近7日每日挑战打卡进度">${dotsHtml}</div>
          <span class="title-daily-cal-count">${checkedCount}/7</span>
        </div>
        ${mutSummaryHtml}
      `;
      this.titleStartBtn.textContent = `挑战每日 · ${seed.code}`;
    } else {
      this.titleModeDetailEl.className = `title-mode-detail is-${mode}${hasMutators ? ' has-mutators' : ''}`;
      if (hasMutators) {
        this.titleModeDetailEl.innerHTML = `<div class="mode-detail-line">${prof.subtitle}</div>${mutSummaryHtml}`;
      } else {
        this.titleModeDetailEl.textContent = prof.subtitle;
      }
      this.titleStartBtn.textContent =
        mode === 'normal' ? '开始求生' : `开始求生 · ${prof.shortLabel}`;
    }
  }

  private initCompassBuriedCacheLayer(): void {
    const svg = this.compass.getElement().querySelector('svg');
    if (!svg) return;
    const layer = document.createElementNS(SVG_NS, 'g');
    layer.setAttribute('data-compass-part', 'buried-caches');

    for (let i = 0; i < MAX_COMPASS_CACHES; i++) {
      const group = document.createElementNS(SVG_NS, 'g');
      group.setAttribute('visibility', 'hidden');
      group.setAttribute('class', 'compass-beacon beacon-cache');

      const pulse = document.createElementNS(SVG_NS, 'polygon');
      pulse.setAttribute('points', '0,-4.8 4.8,0 0,4.8 -4.8,0');
      pulse.setAttribute('fill', 'none');
      pulse.setAttribute('stroke', '#fde047');
      pulse.setAttribute('stroke-width', '1.05');
      pulse.setAttribute('class', 'compass-beacon-pulse');

      const diamond = document.createElementNS(SVG_NS, 'polygon');
      diamond.setAttribute('points', '0,-2.8 2.8,0 0,2.8 -2.8,0');
      diamond.setAttribute('fill', '#facc15');
      diamond.setAttribute('stroke', '#fffbeb');
      diamond.setAttribute('stroke-width', '0.8');

      group.append(pulse, diamond);
      layer.appendChild(group);
      this.compassCacheMarkers.push(group);
    }

    const heroGroup = svg.querySelector('[data-compass-part="hero"]');
    if (heroGroup) {
      svg.insertBefore(layer, heroGroup);
    } else {
      svg.appendChild(layer);
    }
  }

  private updateCompassBuriedCaches(state: GameStateSnapshot, cameraYaw: number): void {
    if (this.compassCacheMarkers.length === 0) return;
    if (!this.compass.isVisible() || state.mode !== 'playing') {
      for (const marker of this.compassCacheMarkers) {
        marker.setAttribute('visibility', 'hidden');
      }
      return;
    }

    const cosYaw = Math.cos(cameraYaw);
    const sinYaw = Math.sin(cameraYaw);
    const clampRadius = COMPASS_MAP_RADIUS + 1.5;
    let idx = 0;
    const caches = state.buriedCaches ?? [];

    for (const c of caches) {
      if (!c.active || !c.discovered || c.dug) continue;
      if (idx >= this.compassCacheMarkers.length) break;
      let sx = (c.x * cosYaw - c.z * sinYaw) * COMPASS_MAP_SCALE;
      let sy = (c.x * sinYaw + c.z * cosYaw) * COMPASS_MAP_SCALE;
      const dist = Math.hypot(sx, sy);
      if (dist > clampRadius && dist > 1e-4) {
        const k = clampRadius / dist;
        sx *= k;
        sy *= k;
      }
      const marker = this.compassCacheMarkers[idx++];
      marker.setAttribute('visibility', 'visible');
      marker.setAttribute('transform', `translate(${sx.toFixed(1)},${sy.toFixed(1)})`);
    }

    for (let i = idx; i < this.compassCacheMarkers.length; i++) {
      this.compassCacheMarkers[i].setAttribute('visibility', 'hidden');
    }
  }

  private updateOnboardingCapsule(state: GameStateSnapshot): void {
    const ob = state.onboarding;
    if (ob && !ob.dismissed && ob.elapsedSec < 1.5) {
      this.localOnboardingDismissed = false;
    }
    const shouldShow = Boolean(
      state.mode === 'playing' &&
        !state.paused &&
        !this.photoModeState.active &&
        ob &&
        !ob.dismissed &&
        !this.localOnboardingDismissed
    );
    this.onboardingCapsule.style.display = shouldShow ? 'inline-flex' : 'none';
    this.root.classList.toggle('has-onboarding', shouldShow);
    if (!shouldShow || !ob) return;

    const applyStep = (
      el: { root: HTMLElement; badge: HTMLElement },
      done: boolean,
      numGlyph: string
    ) => {
      el.root.classList.toggle('done', done);
      el.badge.textContent = done ? '✓' : numGlyph;
    };
    applyStep(this.onboardingStepEls.gather, ob.stepGather, '①');
    applyStep(this.onboardingStepEls.stoke, ob.stepStoke, '②');
    applyStep(this.onboardingStepEls.survive, ob.stepSurvive, '③');
  }

  private syncPauseModalVisibility(state: GameStateSnapshot): void {
    const shouldShow = Boolean(
      state.mode === 'playing' &&
        state.paused &&
        !this.photoModeState.active &&
        !this.logModalOpen &&
        !this.achievementModalOpen &&
        !this.shareModalOpen
    );
    if (shouldShow && !this.pauseModalOpen) {
      this.openSettingsDrawer(false);
      this.hidePauseSaveHint();
      if (this.upgradeOpen) {
        this.upgradeOpen = false;
        this.upgradePopover.classList.remove('open');
      }
    } else if (!shouldShow && this.pauseModalOpen) {
      this.hidePauseSaveHint();
    }
    this.pauseModalOpen = shouldShow;
    this.pauseModal.classList.toggle('hidden', !shouldShow);
    this.pauseModal.setAttribute('aria-hidden', shouldShow ? 'false' : 'true');
    if (shouldShow) {
      const { dayLabel, timeStr } = formatClock(state.weather.hours, state.endless.active);
      const inRound = Math.round(state.weather.insideTempC);
      this.pauseStatusPillEl.textContent = `${dayLabel} · ${timeStr} · ❄ ${Math.round(state.weather.outsideTempC)}°C · 🔥 ${inRound >= 0 ? '+' : ''}${inRound}°C`;
    }
  }

  public isPauseModalOpen(): boolean {
    return this.pauseModalOpen;
  }

  private getShareLayoutCaption(layout: ShareCardLayout): string {
    return layout === 'chronicle'
      ? '纯 Canvas 2D 本地渲染 · 1080×1880 胶片编年史长卡'
      : '纯 Canvas 2D 本地渲染 · 1080×1350 高清无水印';
  }

  public setHighlightSnapshots(highlights: readonly HighlightSnapshot[]): void {
    this.highlightSnapshots = highlights ? highlights.slice(0, 3) : [];
    void preloadHighlightImages(this.highlightSnapshots);
    if (this.shareModalOpen && this.lastSnapshot) {
      renderSurvivalPostcard(
        this.shareCanvas,
        this.lastSnapshot,
        this.shareCardLayout,
        this.highlightSnapshots
      );
    }
  }

  public setShareCardLayout(layout: ShareCardLayout): void {
    const next: ShareCardLayout = layout === 'chronicle' ? 'chronicle' : 'compact';
    this.shareCardLayout = next;
    const isChronicle = next === 'chronicle';

    for (const [id, btn] of this.shareLayoutBtns.entries()) {
      const active = id === next;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }

    this.shareCanvasWrap.classList.toggle('is-chronicle', isChronicle);
    this.shareCanvas.classList.toggle('is-chronicle', isChronicle);
    this.shareCanvas.width = POSTCARD_WIDTH;
    this.shareCanvas.height = isChronicle ? CHRONICLE_HEIGHT : POSTCARD_HEIGHT;

    if (this.lastSnapshot) {
      renderSurvivalPostcard(
        this.shareCanvas,
        this.lastSnapshot,
        next,
        this.highlightSnapshots
      );
    }
    this.shareFeedbackEl.textContent = this.getShareLayoutCaption(next);
    this.shareCanvasWrap.scrollTop = 0;
  }

  public getShareCardLayout(): ShareCardLayout {
    return this.shareCardLayout;
  }

  public openShareCard(
    layout?: ShareCardLayout,
    highlights?: HighlightSnapshot[]
  ): boolean;
  public openShareCard(
    state?: GameStateSnapshot,
    layout?: ShareCardLayout,
    highlights?: HighlightSnapshot[]
  ): boolean;
  public openShareCard(
    arg1?: GameStateSnapshot | ShareCardLayout,
    arg2?: ShareCardLayout | HighlightSnapshot[],
    arg3?: HighlightSnapshot[]
  ): boolean {
    let target: GameStateSnapshot | null = this.lastSnapshot;
    let nextLayout: ShareCardLayout | undefined;
    let nextHighlights: HighlightSnapshot[] | undefined;

    if (typeof arg1 === 'string') {
      nextLayout = arg1;
      if (Array.isArray(arg2)) {
        nextHighlights = arg2;
      }
    } else if (arg1 && typeof arg1 === 'object') {
      target = arg1;
      if (typeof arg2 === 'string') {
        nextLayout = arg2;
      } else if (Array.isArray(arg2)) {
        nextHighlights = arg2;
      }
      if (Array.isArray(arg3)) {
        nextHighlights = arg3;
      }
    } else if (Array.isArray(arg2)) {
      nextHighlights = arg2;
    }

    if (nextHighlights) {
      this.highlightSnapshots = nextHighlights.slice(0, 3);
      void preloadHighlightImages(this.highlightSnapshots);
    }

    if (!target) return false;
    this.lastSnapshot = target;
    this.setShareCardLayout(nextLayout ?? this.shareCardLayout);
    this.shareModalOpen = true;
    this.shareModal.classList.remove('hidden');
    this.shareModal.setAttribute('aria-hidden', 'false');
    this.syncPauseModalVisibility(target);
    return true;
  }

  public closeShareCard(): void {
    this.shareModalOpen = false;
    this.shareModal.classList.add('hidden');
    this.shareModal.setAttribute('aria-hidden', 'true');
    if (this.lastSnapshot) {
      this.syncPauseModalVisibility(this.lastSnapshot);
    }
    this.syncThermalLegendVisibility();
  }

  public isShareCardOpen(): boolean {
    return this.shareModalOpen;
  }

  public getJoystickVector(): { x: number; z: number } {
    return { x: this.joyVec.x, z: this.joyVec.z };
  }

  public spawnWorldPopup(req: WorldPopupRequest): void {
    // Deduplicate identical popups spawned at the same spot within a short window
    const existing = this.popupSlots.find(
      (s) =>
        s.active &&
        s.age < 0.9 &&
        s.el.textContent === req.text &&
        Math.hypot(s.wx - req.x, s.wz - req.z) < 3.6
    );
    let slot = existing ?? this.popupSlots.find((s) => !s.active);
    if (!slot) {
      slot = this.popupSlots.reduce(
        (oldest, cur) => (cur.age > oldest.age ? cur : oldest),
        this.popupSlots[0]
      );
    }

    let nearbyRecent = 0;
    for (const s of this.popupSlots) {
      if (!s.active || s === slot) continue;
      if (s.age < 0.34 && Math.hypot(s.wx - req.x, s.wz - req.z) < 2.6) {
        nearbyRecent++;
      }
    }

    const tone: WorldPopupTone = req.tone ?? 'resource';
    slot.active = true;
    slot.wx = req.x;
    slot.wy = req.y ?? 1.75;
    slot.wz = req.z;
    slot.age = 0;
    slot.duration = req.duration ?? (tone === 'upgrade' || tone === 'danger' ? 1.55 : 1.25);
    slot.riseY = tone === 'upgrade' || tone === 'danger' ? 1.95 : 1.55;
    slot.offsetX =
      nearbyRecent === 0
        ? 0
        : (nearbyRecent % 2 === 1 ? 1 : -1) * Math.min(34, 16 + nearbyRecent * 7);
    slot.offsetY = -nearbyRecent * 20;
    slot.tone = tone;

    slot.el.textContent = req.text;
    slot.el.className = `world-popup tone-${tone}`;
    slot.el.dataset.active = '1';
    slot.el.dataset.tone = tone;
  }

  public clearWorldOverlays(): void {
    for (const slot of this.popupSlots) {
      if (!slot.active && slot.el.style.visibility === 'hidden') continue;
      slot.active = false;
      slot.age = 0;
      slot.el.style.opacity = '0';
      slot.el.style.visibility = 'hidden';
      delete slot.el.dataset.active;
    }
    this.hideAllEdgeArrows();
    this.hideAllBanterBubbles();
  }

  private hideAllBanterBubbles(): void {
    for (const slot of this.banterSlots) {
      if (!slot.visible && slot.el.classList.contains('hidden')) continue;
      slot.visible = false;
      slot.el.classList.add('hidden');
      slot.el.style.opacity = '0';
      slot.el.style.visibility = 'hidden';
      delete slot.el.dataset.visible;
      delete slot.el.dataset.banterId;
    }
  }

  public updateBanterBubbles(items: BanterBubbleRenderItem[]): void {
    if (
      this.photoModeState.active ||
      this.lastMode === 'title' ||
      this.lastMode === 'victory' ||
      this.lastMode === 'defeat'
    ) {
      this.hideAllBanterBubbles();
      return;
    }

    const activeItems: BanterBubbleRenderItem[] = [];
    for (const item of items) {
      if (!item || !item.visible || item.opacity <= 0.01 || !item.text) continue;
      activeItems.push(item);
      if (activeItems.length >= MAX_BANTER_BUBBLES) break;
    }

    if (activeItems.length === 0) {
      this.hideAllBanterBubbles();
      return;
    }

    const vw = window.innerWidth;
    const vh = Math.max(1, window.innerHeight);
    const isMobile = vw <= 600;
    const minX = 86;
    const maxX = Math.max(minX, vw - 86);
    const minTopY = isMobile ? 112 : 104;
    const maxBottomY = Math.max(minTopY + 48, vh - 128);
    // Bubble is centered via translate(-50%, -50%) with ~42px height; keep full rect inside safe margins
    const halfH = 22;
    const minCenterY = minTopY + halfH;
    const maxCenterY = Math.max(minCenterY, maxBottomY - halfH);

    const clampX = (x: number): number => Math.max(minX, Math.min(maxX, x));
    const clampY = (y: number): number => Math.max(minCenterY, Math.min(maxCenterY, y));

    const positions = activeItems.map((item) => ({
      x: clampX(item.screenX),
      // Offset above survivor head & overhead job badge so they never collide
      y: clampY(item.screenY - 54),
    }));

    // Anti-overlap between the 2 simultaneous bubbles
    if (positions.length === 2) {
      const p0 = positions[0];
      const p1 = positions[1];
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      if (Math.abs(dx) < 165 && Math.abs(dy) < 44) {
        const sepY = 48;
        const upY = p0.y - sepY;
        const downY = p0.y + sepY;
        if (dy <= 0 && upY >= minCenterY) {
          p1.y = upY;
        } else if (downY <= maxCenterY) {
          p1.y = downY;
        } else if (upY >= minCenterY) {
          p1.y = upY;
        } else {
          const pushDir = dx >= 0 ? 1 : -1;
          p1.x = clampX(p0.x + pushDir * 172);
        }
      }
    }

    for (let i = 0; i < MAX_BANTER_BUBBLES; i++) {
      const slot = this.banterSlots[i];
      if (i >= activeItems.length) {
        if (slot.visible || !slot.el.classList.contains('hidden')) {
          slot.visible = false;
          slot.el.classList.add('hidden');
          slot.el.style.opacity = '0';
          slot.el.style.visibility = 'hidden';
          delete slot.el.dataset.visible;
          delete slot.el.dataset.banterId;
        }
        continue;
      }

      const item = activeItems[i];
      const pos = positions[i];
      if (slot.lastSpeaker !== item.survivorName) {
        slot.speakerEl.textContent = item.survivorName;
        slot.lastSpeaker = item.survivorName;
      }
      if (slot.lastText !== item.text) {
        slot.textEl.textContent = item.text;
        slot.lastText = item.text;
      }
      slot.visible = true;
      slot.el.classList.remove('hidden');
      slot.el.dataset.visible = '1';
      slot.el.dataset.banterId = String(item.id);
      slot.el.style.visibility = 'visible';
      slot.el.style.opacity = Math.max(0, Math.min(1, item.opacity)).toFixed(3);
      slot.el.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
    }
  }

  private hideAllEdgeArrows(): void {
    for (const arrow of this.arrowSlots) {
      if (!arrow.visible && arrow.el.style.visibility === 'hidden') continue;
      arrow.visible = false;
      arrow.el.style.opacity = '0';
      arrow.el.style.visibility = 'hidden';
      delete arrow.el.dataset.visible;
      delete arrow.el.dataset.arrowKind;
    }
  }

  public updateWorldOverlays(
    state: GameStateSnapshot,
    camera: THREE.PerspectiveCamera,
    dt: number
  ): void {
    if (state.mode !== 'playing' || this.photoModeState.active) {
      this.clearWorldOverlays();
      return;
    }

    const vw = window.innerWidth;
    const vh = Math.max(1, window.innerHeight);

    // 1. Update pooled 3D world-projected floating popups
    for (const slot of this.popupSlots) {
      if (!slot.active) continue;
      slot.age += dt;
      if (slot.age >= slot.duration) {
        slot.active = false;
        slot.el.style.opacity = '0';
        slot.el.style.visibility = 'hidden';
        delete slot.el.dataset.active;
        continue;
      }

      const p = Math.min(1, slot.age / slot.duration);
      const easedRise = 1 - Math.pow(1 - p, 2.2);
      const curY = slot.wy + slot.riseY * easedRise;

      this.viewVec.set(slot.wx, curY, slot.wz).applyMatrix4(camera.matrixWorldInverse);
      if (this.viewVec.z > -0.1) {
        slot.el.style.opacity = '0';
        slot.el.style.visibility = 'hidden';
        continue;
      }

      this.projVec.set(slot.wx, curY, slot.wz).project(camera);
      const sx = (this.projVec.x * 0.5 + 0.5) * vw + slot.offsetX;
      const sy = (-this.projVec.y * 0.5 + 0.5) * vh + slot.offsetY;

      if (sx < -90 || sx > vw + 90 || sy < -60 || sy > vh + 60) {
        slot.el.style.opacity = '0';
        slot.el.style.visibility = 'hidden';
        continue;
      }

      let alpha = 1;
      let scale = 1;
      if (p < 0.14) {
        const k = p / 0.14;
        alpha = k;
        scale = 0.72 + k * 0.36;
      } else if (p < 0.28) {
        const k = (p - 0.14) / 0.14;
        scale = 1.08 - k * 0.08;
      } else if (p > 0.64) {
        const k = (p - 0.64) / 0.36;
        alpha = Math.max(0, 1 - k * k);
        scale = 1 - k * 0.07;
      }

      slot.el.style.visibility = 'visible';
      slot.el.style.opacity = alpha.toFixed(3);
      slot.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
    }

    // 2. Update pooled off-screen / distant edge directional arrows
    const isNarrow = vw <= 600;
    const halfBadgeW = isNarrow ? 54 : 62;
    const halfBadgeH = 16;
    const minX = (isNarrow ? 12 : 18) + halfBadgeW;
    const maxX = Math.max(minX + 10, vw - (isNarrow ? 12 : 18) - halfBadgeW);
    const minY = (isNarrow ? 104 : 74) + halfBadgeH;
    const maxY = Math.max(minY + 10, vh - (isNarrow ? 196 : 168) - halfBadgeH);
    const safeCx = (minX + maxX) * 0.5;
    const safeCy = (minY + maxY) * 0.5;
    const safeHalfW = Math.max(20, (maxX - minX) * 0.5);
    const safeHalfH = Math.max(20, (maxY - minY) * 0.5);

    const midLeftAvoidX = isNarrow ? 204 + halfBadgeW : 254 + halfBadgeW;
    const midLeftAvoidY = isNarrow ? 276 + halfBadgeH : 244 + halfBadgeH;

    let radioRect: DOMRect | null = null;
    if (state.radioChoice && this.radioChoiceEl.style.display !== 'none') {
      const r = this.radioChoiceEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        radioRect = r;
      }
    }

    interface ArrowCandidate {
      kind: 'flare' | 'airdrop' | 'window' | 'distress' | 'wolf' | 'radar';
      icon: string;
      label: string;
      distM: number;
      edgeX: number;
      edgeY: number;
      angleDeg: number;
      angleRad: number;
    }

    const candidates: ArrowCandidate[] = [];

    const projectToEdge = (
      wx: number,
      wy: number,
      wz: number
    ): {
      inFront: boolean;
      inCentralView: boolean;
      edgeX: number;
      edgeY: number;
      angleRad: number;
    } => {
      this.viewVec.set(wx, wy, wz).applyMatrix4(camera.matrixWorldInverse);
      const inFront = this.viewVec.z < -0.05;
      this.projVec.set(wx, wy, wz).project(camera);

      let ndcX = this.projVec.x;
      let ndcY = this.projVec.y;
      if (!inFront) {
        ndcX = -ndcX;
        ndcY = -ndcY;
        const mag = Math.hypot(ndcX, ndcY);
        if (mag > 1e-4) {
          ndcX = (ndcX / mag) * 2.2;
          ndcY = (ndcY / mag) * 2.2;
        } else {
          ndcX = 0;
          ndcY = -2.2;
        }
      }

      const sx = (ndcX * 0.5 + 0.5) * vw;
      const sy = (-ndcY * 0.5 + 0.5) * vh;

      const centralMarginX = isNarrow ? 28 : 42;
      const centralMarginY = isNarrow ? 24 : 32;
      const inCentralView =
        inFront &&
        sx >= minX - halfBadgeW + centralMarginX &&
        sx <= maxX + halfBadgeW - centralMarginX &&
        sy >= minY - halfBadgeH + centralMarginY &&
        sy <= maxY + halfBadgeH - centralMarginY;

      let dx = sx - safeCx;
      let dy = sy - safeCy;
      if (Math.hypot(dx, dy) < 1e-3) {
        dx = 0;
        dy = -1;
      }

      const angleRad = Math.atan2(dy, dx);
      const tx = Math.abs(dx) > 1e-5 ? safeHalfW / Math.abs(dx) : Infinity;
      const ty = Math.abs(dy) > 1e-5 ? safeHalfH / Math.abs(dy) : Infinity;
      const t = Math.min(tx, ty);

      let edgeX = safeCx + dx * t;
      let edgeY = safeCy + dy * t;

      if (edgeX < midLeftAvoidX && edgeY < midLeftAvoidY) {
        if (Math.abs(dy) > Math.abs(dx) && edgeY <= minY + 6) {
          edgeX = Math.min(maxX, midLeftAvoidX);
        } else {
          edgeY = Math.min(maxY, midLeftAvoidY);
        }
      }

      if (state.radioChoice) {
        if (radioRect && !isNarrow) {
          const pad = 10;
          const radioLeftBound = radioRect.left - halfBadgeW - pad;
          const radioTopBound = radioRect.top - halfBadgeH - pad;
          const radioBottomBound = radioRect.bottom + halfBadgeH + pad;
          if (edgeX > radioLeftBound && edgeY > radioTopBound && edgeY < radioBottomBound) {
            if (radioBottomBound <= maxY) {
              edgeY = radioBottomBound;
            } else {
              edgeX = Math.max(minX, radioLeftBound);
            }
          }
        } else if (radioRect && isNarrow) {
          const pad = 8;
          const radioTopBound = radioRect.top - halfBadgeH - pad;
          const radioBottomBound = radioRect.bottom + halfBadgeH + pad;
          if (edgeY > radioTopBound && edgeY < radioBottomBound) {
            edgeY = Math.max(minY, radioTopBound);
          }
        } else {
          const radioAvoidX = vw - (isNarrow ? 218 : 272) - halfBadgeW;
          const radioAvoidY = (isNarrow ? 225 : 432) + halfBadgeH;
          if (edgeX > radioAvoidX && edgeY < radioAvoidY) {
            edgeY = Math.min(maxY, radioAvoidY);
          }
        }
      } else if (this.compass.isVisible()) {
        const compassAvoidX = vw - (isNarrow ? 104 : 120) - halfBadgeW;
        const compassTop = isNarrow ? 94 : 62;
        const compassBottom = (isNarrow ? 196 : 176) + halfBadgeH;
        if (edgeX > compassAvoidX && edgeY > compassTop && edgeY < compassBottom) {
          edgeY = Math.min(maxY, compassBottom);
        }
      }

      if (state.activeToast) {
        const toastHalfW = (isNarrow ? 148 : 215) + halfBadgeW;
        const hasOnboarding = this.root.classList.contains('has-onboarding');
        const toastClearY = (isNarrow ? (hasOnboarding ? 236 : 206) : (hasOnboarding ? 138 : 112)) + halfBadgeH;
        if (Math.abs(edgeX - vw * 0.5) < toastHalfW && edgeY < toastClearY) {
          if (edgeX >= vw * 0.5) {
            const shiftedX = vw * 0.5 + toastHalfW + 8;
            if (shiftedX <= maxX) {
              edgeX = shiftedX;
            } else {
              edgeY = Math.min(maxY, toastClearY);
            }
          } else {
            const shiftedX = vw * 0.5 - toastHalfW - 8;
            if (shiftedX >= Math.max(minX, midLeftAvoidX)) {
              edgeX = shiftedX;
            } else {
              edgeY = Math.min(maxY, toastClearY);
            }
          }
        }
      }

      return { inFront, inCentralView, edgeX, edgeY, angleRad };
    };

    // 0. Hour-66 Rooftop Signal Flare urgent beacon
    if (state.flare.unlocked && !state.flare.launched) {
      const distM = Math.max(
        1,
        Math.round(
          Math.hypot(FLARE_SPEC.launchX - state.player.x, FLARE_SPEC.launchZ - state.player.z)
        )
      );
      const proj = projectToEdge(FLARE_SPEC.launchX, FLARE_SPEC.launchY, FLARE_SPEC.launchZ);
      candidates.push({
        kind: 'flare',
        icon: '🚨',
        label: '发射信号弹',
        distM,
        edgeX: proj.edgeX,
        edgeY: proj.edgeY,
        angleDeg: (proj.angleRad * 180) / Math.PI,
        angleRad: proj.angleRad,
      });
    }

    // A. Snowfield Distress SOS beacons
    for (const d of state.distress) {
      if (d.status !== 'waiting') continue;
      const distM = Math.max(1, Math.round(Math.hypot(d.x - state.player.x, d.z - state.player.z)));
      const proj = projectToEdge(d.x, 1.9, d.z);
      if (!proj.inCentralView || distM > 7) {
        candidates.push({
          kind: 'distress',
          icon: '🆘',
          label: `雪地求救·${d.name}`,
          distM,
          edgeX: proj.edgeX,
          edgeY: proj.edgeY,
          angleDeg: (proj.angleRad * 180) / Math.PI,
          angleRad: proj.angleRad,
        });
      }
    }

    // B. Stalking Frost Wolves offscreen warning
    for (const w of state.wolves) {
      if (w.behavior !== 'stalk') continue;
      const distM = Math.max(1, Math.round(Math.hypot(w.x - state.player.x, w.z - state.player.z)));
      const proj = projectToEdge(w.x, 1.1, w.z);
      if (!proj.inCentralView) {
        candidates.push({
          kind: 'wolf',
          icon: '🐺',
          label: '雪狼逼近',
          distM,
          edgeX: proj.edgeX,
          edgeY: proj.edgeY,
          angleDeg: (proj.angleRad * 180) / Math.PI,
          angleRad: proj.angleRad,
        });
      }
    }

    // C. Active Military Parachute Airdrop beacon
    const airdrop = state.nodes.find((n) => n.kind === 'airdrop' && n.active && n.remaining > 0);
    if (airdrop) {
      const distM = Math.max(
        1,
        Math.round(Math.hypot(airdrop.x - state.player.x, airdrop.z - state.player.z))
      );
      const dropY = 1.8 + Math.max(0, 1 - airdrop.dropProgress) * 6.5;
      const proj = projectToEdge(airdrop.x, dropY, airdrop.z);
      if (!proj.inCentralView || distM > 8) {
        candidates.push({
          kind: 'airdrop',
          icon: '🪂',
          label: '空投',
          distM,
          edgeX: proj.edgeX,
          edgeY: proj.edgeY,
          angleDeg: (proj.angleRad * 180) / Math.PI,
          angleRad: proj.angleRad,
        });
      }
    }

    // D. Broken bunker windows
    const brokenWindows = state.windows
      .filter((w) => w.broken)
      .map((w) => ({
        win: w,
        distM: Math.max(1, Math.round(Math.hypot(w.x - state.player.x, w.z - state.player.z))),
      }))
      .sort((a, b) => a.distM - b.distM);

    const groupedWindowArrows: { cand: ArrowCandidate; count: number }[] = [];
    for (const item of brokenWindows) {
      const proj = projectToEdge(item.win.x, 1.75, item.win.z);
      const shouldShow = !state.player.insideBunker || !proj.inCentralView;
      if (!shouldShow) continue;

      const existing = groupedWindowArrows.find((g) => {
        let diff = Math.abs(g.cand.angleRad - proj.angleRad);
        if (diff > Math.PI) diff = Math.PI * 2 - diff;
        return diff < 0.44;
      });
      if (existing) {
        existing.count += 1;
        existing.cand.label = `破窗×${existing.count}`;
      } else {
        const cand: ArrowCandidate = {
          kind: 'window',
          icon: '❄️',
          label: '破窗抢修',
          distM: item.distM,
          edgeX: proj.edgeX,
          edgeY: proj.edgeY,
          angleDeg: (proj.angleRad * 180) / Math.PI,
          angleRad: proj.angleRad,
        };
        groupedWindowArrows.push({ cand, count: 1 });
      }
    }
    for (const g of groupedWindowArrows) {
      candidates.push(g.cand);
    }

    // E. Northern Weather Radar Station hint ONLY when exploring north outdoors & uncalibrated
    if (
      !state.player.insideBunker &&
      !state.radarStation.calibrated &&
      state.player.z < -9 &&
      candidates.length < MAX_EDGE_ARROWS
    ) {
      const distM = Math.max(
        1,
        Math.round(
          Math.hypot(
            RADAR_STATION_SPEC.x - state.player.x,
            RADAR_STATION_SPEC.z - state.player.z
          )
        )
      );
      const proj = projectToEdge(RADAR_STATION_SPEC.x, 3.2, RADAR_STATION_SPEC.z);
      if (!proj.inCentralView && distM > 6) {
        candidates.push({
          kind: 'radar',
          icon: '📡',
          label: '气象雷达站',
          distM,
          edgeX: proj.edgeX,
          edgeY: proj.edgeY,
          angleDeg: (proj.angleRad * 180) / Math.PI,
          angleRad: proj.angleRad,
        });
      }
    }

    // Render candidates into pooled arrow slots (with same-side de-overlap pass)
    const visibleCount = Math.min(MAX_EDGE_ARROWS, candidates.length);
    const arrowSepX = isNarrow ? 108 : 124;
    const arrowSepY = 38;
    const compassClearMinY = this.compass.isVisible()
      ? (isNarrow ? 196 : 172) + halfBadgeH
      : minY;
    const compassClearX = vw - (isNarrow ? 104 : 120) - halfBadgeW;
    const radioClearX =
      radioRect && !isNarrow ? radioRect.left - halfBadgeW - 10 : vw + 100;
    const radioClearMinY =
      radioRect && !isNarrow ? radioRect.bottom + halfBadgeH + 10 : minY;

    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < visibleCount; i++) {
        const a = candidates[i];
        for (let j = i + 1; j < visibleCount; j++) {
          const b = candidates[j];
          const dx = Math.abs(a.edgeX - b.edgeX);
          const dy = Math.abs(a.edgeY - b.edgeY);
          if (dx < arrowSepX && dy < 36) {
            const pinnedTopOrBottom =
              (Math.abs(a.edgeY - minY) < 8 && Math.abs(b.edgeY - minY) < 8) ||
              (Math.abs(a.edgeY - maxY) < 8 && Math.abs(b.edgeY - maxY) < 8);
            if (pinnedTopOrBottom) {
              const dirX = b.edgeX >= a.edgeX ? 1 : -1;
              const shiftedX = a.edgeX + dirX * arrowSepX;
              if (shiftedX >= minX && shiftedX <= maxX) {
                b.edgeX = shiftedX;
                continue;
              }
            }
            let effMinY = b.edgeX > compassClearX ? Math.max(minY, compassClearMinY) : minY;
            if (b.edgeX > radioClearX) {
              effMinY = Math.max(effMinY, radioClearMinY);
            }
            const dirY = b.edgeY >= a.edgeY ? 1 : -1;
            let nextY = a.edgeY + dirY * arrowSepY;
            if (nextY > maxY) {
              nextY = a.edgeY - arrowSepY;
            } else if (nextY < effMinY) {
              nextY = a.edgeY + arrowSepY;
            }
            b.edgeY = Math.max(effMinY, Math.min(maxY, nextY));
          }
        }
      }
    }

    for (let i = 0; i < MAX_EDGE_ARROWS; i++) {
      const slot = this.arrowSlots[i];
      if (i >= visibleCount) {
        if (slot.visible || slot.el.style.visibility !== 'hidden') {
          slot.visible = false;
          slot.el.style.opacity = '0';
          slot.el.style.visibility = 'hidden';
          delete slot.el.dataset.visible;
          delete slot.el.dataset.arrowKind;
        }
        continue;
      }

      const c = candidates[i];
      slot.visible = true;
      slot.el.className = `edge-arrow kind-${c.kind}`;
      slot.el.dataset.visible = '1';
      slot.el.dataset.arrowKind = c.kind;
      slot.el.dataset.dist = String(c.distM);
      slot.iconEl.textContent = c.icon;
      slot.labelEl.textContent = c.label;
      slot.distEl.textContent = `${c.distM}m`;
      slot.chevronEl.style.transform = `rotate(${c.angleDeg.toFixed(1)}deg)`;
      slot.el.style.visibility = 'visible';
      slot.el.style.opacity = '1';
      slot.el.style.transform = `translate3d(${c.edgeX.toFixed(1)}px, ${c.edgeY.toFixed(1)}px, 0) translate(-50%, -50%)`;
    }
  }

  public refreshTitleStats(): void {
    this.refreshTitleRecord();
    this.refreshTitleModeDetail();
    this.refreshAchievements();
  }

  private refreshTitleRecord(): void {
    const stats = loadFrostfallStats();
    const today = getTodayDateString();
    const crownCount = Math.max(0, Math.floor(stats.fullMutatorVictories || 0));
    const hasCrown = crownCount > 0;
    if (hasCrown) {
      this.titleCrownBadgeEl.style.display = 'inline-flex';
      this.titleCrownBadgeEl.setAttribute('aria-hidden', 'false');
      this.titleCrownBadgeEl.dataset.count = String(crownCount);
      this.titleCrownBadgeEl.textContent =
        crownCount > 1 ? `👑 1.80× 满词条宗师 · ×${crownCount}` : '👑 1.80× 满词条宗师';
      const scoreSuffix =
        stats.bestMutatorScore > 0 ? ` · 词条最高分 ${stats.bestMutatorScore}` : '';
      this.titleCrownBadgeEl.title = `已完成 ${crownCount} 次三词条全开 (1.80×) 极寒通关${scoreSuffix}`;
    } else {
      this.titleCrownBadgeEl.style.display = 'none';
      this.titleCrownBadgeEl.setAttribute('aria-hidden', 'true');
      this.titleCrownBadgeEl.dataset.count = '0';
      this.titleCrownBadgeEl.textContent = '';
    }

    const dailyStreak = Math.max(0, Math.floor(stats.dailyStreak || 0));
    const bestDailyStreak = Math.max(dailyStreak, Math.floor(stats.bestDailyStreak || 0));
    const hasDailyStreak = dailyStreak > 0;
    if (hasDailyStreak) {
      this.titleDailyStreakBadgeEl.style.display = 'inline-flex';
      this.titleDailyStreakBadgeEl.setAttribute('aria-hidden', 'false');
      this.titleDailyStreakBadgeEl.dataset.streak = String(dailyStreak);
      this.titleDailyStreakBadgeEl.textContent = `🔥 连胜×${dailyStreak}`;
      const bestSuffix = bestDailyStreak > dailyStreak ? ` · 历史最高 ${bestDailyStreak} 天` : '';
      this.titleDailyStreakBadgeEl.title = `每日种子连续通关 ${dailyStreak} 天${bestSuffix}`;
      if (this.titleDailyPillStreakEl) {
        this.titleDailyPillStreakEl.style.display = 'inline-flex';
        this.titleDailyPillStreakEl.setAttribute('aria-hidden', 'false');
        this.titleDailyPillStreakEl.textContent = `🔥×${dailyStreak}`;
      }
    } else {
      this.titleDailyStreakBadgeEl.style.display = 'none';
      this.titleDailyStreakBadgeEl.setAttribute('aria-hidden', 'true');
      this.titleDailyStreakBadgeEl.dataset.streak = '0';
      this.titleDailyStreakBadgeEl.textContent = '';
      if (this.titleDailyPillStreakEl) {
        this.titleDailyPillStreakEl.style.display = 'none';
        this.titleDailyPillStreakEl.setAttribute('aria-hidden', 'true');
        this.titleDailyPillStreakEl.textContent = '';
      }
    }

    const hasRecord = stats.plays > 0;
    if (hasRecord) {
      const parts = [
        `🏆 最佳 ${stats.bestHours.toFixed(1)}h`,
        `最高分 ${stats.bestScore}`,
        `通关 ${stats.victories}次`,
      ];
      if (stats.bestEndlessHours > 72) {
        parts.push(`无尽 ${stats.bestEndlessHours.toFixed(1)}h`);
      }
      if (stats.extremeVictories > 0) {
        parts.push(`硬核×${stats.extremeVictories}`);
      }
      if (stats.dailySeedBest > 0 && stats.dailySeedDate === today) {
        parts.push(`今日种子 ${stats.dailySeedBest}`);
      }
      this.titleRecordEl.style.display = 'inline-flex';
      this.titleRecordEl.textContent = parts.join(' · ');
    } else {
      this.titleRecordEl.style.display = 'none';
    }

    this.titleHonorRow.style.display = hasCrown || hasDailyStreak || hasRecord ? 'flex' : 'none';
  }

  public update(
    state: GameStateSnapshot,
    hints: ActionHint[],
    cameraYaw = 0,
    thermalBlend?: number
  ): void {
    this.lastSnapshot = state;
    this.lastCameraYaw = cameraYaw;
    if (thermalBlend !== undefined && Number.isFinite(thermalBlend)) {
      this.thermalBlend = Math.max(0, Math.min(1, thermalBlend));
    }

    // 1. Mode visibility transitions
    if (state.mode !== this.lastMode) {
      this.lastMode = state.mode;
      const isPlaying = state.mode === 'playing';
      const isTitle = state.mode === 'title';
      const isEnd = state.mode === 'victory' || state.mode === 'defeat';

      this.topBar.style.display = isPlaying ? 'flex' : 'none';
      this.midLeft.style.display = isPlaying ? 'flex' : 'none';
      this.bottomBar.style.display = isPlaying ? 'flex' : 'none';
      if (!isPlaying) {
        this.radioChoiceEl.style.display = 'none';
        this.randomEventEl.style.display = 'none';
        this.lastRandomEventKey = '';
        this.openSettingsDrawer(false);
        if (this.photoModeState.active) {
          this.setPhotoMode({ ...this.photoModeState, active: false });
        }
      }
      if (isPlaying || isTitle) {
        this.closeShareCard();
        this.openLogModal(false);
      }
      this.titleOverlay.classList.toggle('hidden', !isTitle);
      this.endOverlay.classList.toggle('hidden', !isEnd);

      if (isTitle) {
        if (state.difficulty !== this.selectedDifficulty) {
          this.setSelectedDifficulty(state.difficulty);
        }
        if (state.mutators) {
          this.setSelectedMutators(state.mutators);
        }
        this.refreshTitleRecord();
        this.refreshTitleModeDetail();
        this.refreshAchievements();
      }
      this.syncThermalLegendVisibility();
      if (!isPlaying && this.upgradeOpen) {
        this.upgradeOpen = false;
        this.upgradePopover.classList.remove('open');
      }
      if (isEnd) {
        this.populateEndCard(state);
      }
    }

    // Keep 0-draw-call tactical compass & buried cache diamonds synced on every frame
    this.compass.setShifted(Boolean(state.radioChoice));
    this.compass.update(state, cameraYaw, this.thermalBlend);
    this.updateCompassBuriedCaches(state, cameraYaw);
    this.updateOnboardingCapsule(state);
    this.syncPauseModalVisibility(state);
    if (this.logModalOpen && state.survivalLog.length !== this.lastRenderedLogCount) {
      this.refreshSurvivalLogModal();
    }
    if (this.photoModeState.active) {
      this.updatePhotoWatermarkPreview();
    }

    // 2. Dynamic Crystalline Frost-Rim Vignette (0 WebGL draw calls, >85% central viewport clear) & warmth pulse
    let frostOpacity = 0;
    let frostNeedles = 0;
    let frostCritical = false;
    if (state.mode === 'defeat' && state.defeatReason === 'player_frozen') {
      frostOpacity = 0.96;
      frostNeedles = 0.95;
      frostCritical = true;
    } else if (state.mode === 'playing' && !this.photoModeState.active) {
      const warmth = state.player.bodyWarmth;
      if (warmth > 55) {
        frostOpacity = 0;
        frostNeedles = 0;
      } else if (warmth >= 35) {
        if (warmth > 45) {
          const t = (55 - warmth) / 10;
          frostOpacity = t * 0.24;
          frostNeedles = t * 0.08;
        } else {
          const t = (45 - warmth) / 10;
          frostOpacity = 0.24 + t * 0.34;
          frostNeedles = 0.08 + t * 0.36;
        }
      } else {
        const t = Math.min(1, (35 - warmth) / 35);
        frostOpacity = 0.58 + t * 0.38;
        frostNeedles = 0.44 + t * 0.54;
        frostCritical = warmth < 25;
      }
    }
    this.frostEl.style.opacity = frostOpacity.toFixed(3);
    this.frostEl.style.setProperty('--frost-level', frostOpacity.toFixed(3));
    this.frostEl.style.setProperty('--frost-needles', frostNeedles.toFixed(3));
    this.frostEl.dataset.frostLevel = frostOpacity.toFixed(3);
    this.frostEl.classList.toggle('frost-critical', frostCritical);

    const brazierWarmGlow = state.player.inBrazierWarmth ? 0.22 : 0;
    const warmthOpacity =
      state.mode === 'playing'
        ? Math.min(0.75, Math.max(state.furnace.stokeFlare * 0.72, brazierWarmGlow))
        : 0;
    this.warmthEl.style.opacity = warmthOpacity.toFixed(3);

    // 3. Toast alert
    if (state.activeToast && state.mode === 'playing') {
      this.toastEl.textContent = state.activeToast.text;
      this.toastEl.className = `hud-toast visible ${state.activeToast.tone}`;
    } else {
      this.toastEl.className = 'hud-toast';
    }

    if (state.mode === 'title') {
      return;
    }

    // 4. Top bar: clock, mode pill, temperatures, surge/icequake/ice-tide, radar intel, resources, view toggle
    const { dayLabel, timeStr, progressPct } = formatClock(
      state.weather.hours,
      state.endless.active
    );
    this.dayTagEl.textContent = dayLabel;
    this.timeTextEl.textContent = timeStr;
    this.clockFillEl.style.width = `${progressPct.toFixed(1)}%`;

    if (state.endless.active) {
      this.modePillEl.style.display = 'inline-flex';
      this.modePillEl.className = 'hud-pill mode-pill mode-endless';
      this.modePillEl.textContent =
        state.endless.wave > 0 ? `🌌 无尽 W${state.endless.wave}` : '🌌 无尽极寒';
    } else if (state.difficulty === 'extreme') {
      this.modePillEl.style.display = 'inline-flex';
      this.modePillEl.className = 'hud-pill mode-pill mode-extreme';
      this.modePillEl.textContent = '❄️ -100°C';
    } else if (state.difficulty === 'daily') {
      this.modePillEl.style.display = 'inline-flex';
      this.modePillEl.className = 'hud-pill mode-pill mode-daily';
      this.modePillEl.textContent = `📅 ${state.dailySeed?.code ?? '种子'}`;
    } else {
      this.modePillEl.style.display = 'none';
    }

    this.tempOutEl.textContent = `❄ ${Math.round(state.weather.outsideTempC)}°C`;
    const inRound = Math.round(state.weather.insideTempC);
    this.tempInEl.textContent = `🔥 ${inRound >= 0 ? '+' : ''}${inRound}°C`;
    this.tempInEl.classList.toggle('cold', inRound < 6);

    if (state.endless.iceTideActive) {
      this.surgePillEl.style.display = 'inline-flex';
      this.surgePillEl.textContent = `🌌 极夜冰潮 W${state.endless.wave}`;
    } else if (state.icequake.active) {
      this.surgePillEl.style.display = 'inline-flex';
      this.surgePillEl.textContent = '⚡ 冰震冷锋';
    } else if (state.weather.surgeActive) {
      this.surgePillEl.style.display = 'inline-flex';
      this.surgePillEl.textContent = '⚡ 暴雪突袭';
    } else {
      this.surgePillEl.style.display = 'none';
    }

    const radarForecastActive =
      state.radarStation.calibrated && state.weather.hours <= state.radarStation.forecastUntilHour;
    const hasRadar = (state.facilities.radioTower || radarForecastActive) && state.mode === 'playing';
    this.root.classList.toggle('has-radar', hasRadar);
    if (hasRadar) {
      const parts: string[] = [];
      const surgeSec = radarForecastActive
        ? state.radarStation.forecastSurgeSec
        : state.radioIntel.nextSurgeSec;
      const coldSec = radarForecastActive
        ? state.radarStation.forecastIcequakeSec
        : state.radioIntel.nextColdFrontSec;
      const dropSec = radarForecastActive
        ? state.radarStation.forecastAirdropSec
        : state.radioIntel.nextAirdropSec;

      if (coldSec !== null && coldSec > 0) {
        parts.push(`冷锋 ${coldSec}s`);
      } else if (state.icequake.active) {
        parts.push('冷锋过境');
      }
      if (radarForecastActive && surgeSec !== null && surgeSec > 0) {
        parts.push(`暴雪 ${surgeSec}s`);
      }
      if (state.radioIntel.activeDistressCount > 0) {
        parts.push(`🆘 ${state.radioIntel.activeDistressCount}`);
      } else if (dropSec !== null && dropSec > 0) {
        parts.push(`空投 ${dropSec}s`);
      }
      if (state.radioIntel.activeWolvesCount > 0 && parts.length < 3) {
        parts.push(`🐺 ${state.radioIntel.activeWolvesCount}`);
      }
      const joinedThree = parts.slice(0, 3).join(' · ');
      const compactRadar = joinedThree.length > 18 ? parts.slice(0, 2).join(' · ') : joinedThree;
      this.radioIntelEl.textContent =
        parts.length > 0 ? `📡 ${compactRadar}` : '📡 雷达扫描中';
      this.radioIntelEl.style.display = 'inline-flex';
    } else {
      this.radioIntelEl.style.display = 'none';
    }

    for (const key of RESOURCE_ORDER) {
      const amount = state.stockpile[key];
      this.resValueEls[key].textContent = String(amount);
      const lowThresh = key === 'meds' ? 1 : 2;
      this.resItemEls[key].classList.toggle('low', amount < lowThresh);
    }

    this.viewBtn.classList.toggle('active', state.forceIndoorView);
    this.viewBtn.textContent = state.forceIndoorView ? '🧱 屋顶' : '🏠 透视';

    if (state.mode !== 'playing') {
      if (state.mode === 'victory') {
        this.updateVictoryBoardingDisplay(state);
      }
      return;
    }

    // 5. Mid-left body temp, metro shelter indicator, furnace fuel, and clickable survivor chips
    this.bodyValEl.textContent = state.player.inBrazierWarmth
      ? `🔥 ${state.player.bodyTempC.toFixed(1)}°C`
      : state.player.inMetroShelter
        ? `🚇 ${state.player.bodyTempC.toFixed(1)}°C`
        : `♥ ${state.player.bodyTempC.toFixed(1)}°C`;
    this.bodyBarEl.style.width = `${Math.max(0, Math.min(100, state.player.bodyWarmth)).toFixed(0)}%`;
    this.bodyBarEl.classList.toggle('critical', state.player.bodyWarmth < 35);
    this.metroShelterPillEl.style.display = state.player.inMetroShelter ? 'inline-flex' : 'none';

    const fuelPct = Math.round(state.furnace.fuel);
    this.fuelValEl.textContent = `🔥 ${fuelPct}%`;
    this.fuelBarEl.style.width = `${fuelPct}%`;

    this.updateSurvivorChips(state);
    this.updateRadioChoiceCard(state);
    this.updateRandomEventStrip(state);

    // 6. Backpack pill (with snow sled indicator when built)
    const full = state.player.backpackCount >= state.player.backpackCapacity;
    const hasSled = state.sled.built;
    this.backpackPill.classList.toggle('full', full);
    this.backpackPill.classList.toggle('has-sled', hasSled);
    const packIcon = hasSled ? '🛷' : '🎒';
    const sledTag = hasSled ? ' 🛷' : '';
    this.backpackText.textContent = full
      ? `${packIcon} ${state.player.backpackCount}/${state.player.backpackCapacity} 回屋卸货`
      : hasSled
        ? `🎒 ${state.player.backpackCount}/${state.player.backpackCapacity}${sledTag}`
        : `🎒 ${state.player.backpackCount}/${state.player.backpackCapacity}`;

    // 7. Action buttons from simulation hints
    const radarHint = hints.find((h) => h.type === 'calibrate_radar');
    const flareHint = hints.find((h) => h.type === 'launch_flare');
    const coalHint = hints.find((h) => h.type === 'add_coal');
    const repairHint = hints.find((h) => h.type === 'repair_window');
    const healHint = hints.find((h) => h.type === 'heal_survivor');
    const feedHint = hints.find((h) => h.type === 'feed_survivor');
    const wolfHint = hints.find((h) => h.type === 'repel_wolf');
    const dogCacheHint =
      hints.find((h) => h.type === 'dig_cache') ??
      hints.find((h) => h.type === 'pet_sled_dog');
    const brazierHint =
      hints.find((h) => h.type === 'stoke_brazier') ??
      hints.find((h) => h.type === 'build_brazier');

    if (radarHint) {
      this.radarCalibBtn.style.display = 'inline-flex';
      this.radarCalibBtn.disabled = !radarHint.enabled;
      this.radarCalibCostEl.textContent = radarHint.costText;
    } else {
      this.radarCalibBtn.style.display = 'none';
    }

    if (flareHint) {
      this.flareBtn.style.display = 'inline-flex';
      this.flareBtn.disabled = !flareHint.enabled;
      this.flareCostEl.textContent = flareHint.costText;
    } else {
      this.flareBtn.style.display = 'none';
    }

    this.wolfRepelBtn.style.display = wolfHint ? 'inline-flex' : 'none';

    if (dogCacheHint) {
      this.activeDogCacheAction = { type: dogCacheHint.type, targetId: dogCacheHint.targetId };
      this.dogCacheCtxIconEl.textContent = dogCacheHint.icon;
      this.dogCacheCtxLabelEl.textContent = dogCacheHint.label;
      this.dogCacheCtxCostEl.textContent = dogCacheHint.costText;
      this.dogCacheCtxBtn.disabled = !dogCacheHint.enabled;
      this.dogCacheCtxBtn.classList.toggle('urgent', dogCacheHint.urgent);
      this.dogCacheCtxBtn.classList.toggle('is-cache', dogCacheHint.type === 'dig_cache');
      this.dogCacheCtxBtn.style.display = 'inline-flex';
    } else {
      this.dogCacheCtxBtn.style.display = 'none';
    }

    if (brazierHint) {
      this.activeBrazierAction = { type: brazierHint.type, targetId: brazierHint.targetId };
      this.brazierCtxIconEl.textContent = brazierHint.icon;
      this.brazierCtxLabelEl.textContent = brazierHint.label;
      this.brazierCtxCostEl.textContent = brazierHint.costText;
      this.brazierCtxBtn.disabled = !brazierHint.enabled;
      this.brazierCtxBtn.classList.toggle('urgent', brazierHint.urgent);
      this.brazierCtxBtn.style.display = 'inline-flex';
    } else {
      this.brazierCtxBtn.style.display = 'none';
    }

    if (coalHint) {
      this.coalBtn.disabled = !coalHint.enabled;
      this.coalBtn.classList.toggle('urgent', coalHint.urgent);
      this.coalBtn.classList.toggle('primary', !coalHint.urgent);
      this.coalCostEl.textContent = coalHint.costText;
    }

    if (repairHint) {
      this.activeRepairTargetId = repairHint.targetId;
      this.repairLabelEl.textContent = repairHint.label;
      this.repairBtn.disabled = !repairHint.enabled;
      this.repairBtn.classList.toggle('urgent', repairHint.urgent);
    }

    const preferHeal = Boolean(
      healHint && (healHint.urgent || (healHint.enabled && !feedHint?.urgent))
    );
    const careHint = preferHeal ? healHint : feedHint;
    if (careHint) {
      this.activeCareAction = { type: careHint.type, targetId: careHint.targetId };
      this.careIconEl.textContent = careHint.icon;
      this.careLabelEl.textContent = careHint.label;
      this.careCostEl.textContent = careHint.costText;
      this.careBtn.disabled = !careHint.enabled;
      this.careBtn.classList.toggle('urgent', careHint.urgent);
    }

    // 8. Upgrade cards (Hour-66 Flare + Lv1 -> Lv4 + Snow Sled + Radio Tower + Outdoor Heat Brazier)
    let anyUpgradeReady = false;

    // Hour-66 Signal Flare card (visible once unlocked)
    if (state.flare.unlocked) {
      this.flareUpgradeCard.cardEl.style.display = 'flex';
      if (state.flare.launched) {
        this.flareUpgradeCard.titleEl.textContent = `🚨 ${FLARE_SPEC.title} (已升空)`;
        this.flareUpgradeCard.subEl.textContent = `赤红信标已锁定直升机 · +${FLARE_SPEC.scoreBonus}分`;
        this.flareUpgradeCard.btn.textContent = '已发射';
        this.flareUpgradeCard.btn.disabled = true;
      } else {
        const canAffordFlare =
          state.stockpile.coal >= FLARE_SPEC.coal && state.stockpile.wood >= FLARE_SPEC.wood;
        if (canAffordFlare) anyUpgradeReady = true;
        this.flareUpgradeCard.titleEl.textContent = `🚨 ${FLARE_SPEC.title}`;
        this.flareUpgradeCard.subEl.textContent = FLARE_SPEC.benefit;
        this.flareUpgradeCard.btn.textContent = `🪨${FLARE_SPEC.coal} 🪵${FLARE_SPEC.wood}`;
        this.flareUpgradeCard.btn.disabled = !canAffordFlare;
      }
    } else {
      this.flareUpgradeCard.cardEl.style.display = 'none';
    }

    for (const key of FACILITY_ORDER) {
      const lv = state.facilities[key];
      const card = this.upgradeCards[key];
      const meta = FACILITY_META[key];
      if (lv >= 4) {
        card.titleEl.textContent = `${meta.icon} ${meta.name} Lv.4 (满级)`;
        card.subEl.textContent = '已达最高极寒核心等级';
        card.btn.textContent = '满级';
        card.btn.disabled = true;
      } else {
        const nextLv = (lv + 1) as 2 | 3 | 4;
        const spec = UPGRADE_SPECS[key][nextLv];
        const canAfford = state.stockpile.wood >= spec.wood && state.stockpile.coal >= spec.coal;
        if (canAfford) anyUpgradeReady = true;
        card.titleEl.textContent = `${meta.icon} ${meta.name} Lv.${lv}→${nextLv}`;
        card.subEl.textContent = spec.benefit;
        card.btn.textContent = `🪵${spec.wood} 🪨${spec.coal}`;
        card.btn.disabled = !canAfford;
      }
    }

    // Snow Sled card
    if (state.facilities.sled) {
      this.sledUpgradeCard.titleEl.textContent = `🛷 ${SLED_SPEC.title} (已建)`;
      this.sledUpgradeCard.subEl.textContent = `背包扩容至 ${SLED_SPEC.sledCapacity} · 室外双轨拖行`;
      this.sledUpgradeCard.btn.textContent = '已建成';
      this.sledUpgradeCard.btn.disabled = true;
    } else {
      const canAffordSled =
        state.stockpile.wood >= SLED_SPEC.wood && state.stockpile.coal >= SLED_SPEC.coal;
      if (canAffordSled) anyUpgradeReady = true;
      this.sledUpgradeCard.titleEl.textContent = `🛷 ${SLED_SPEC.title}`;
      this.sledUpgradeCard.subEl.textContent = SLED_SPEC.benefit;
      this.sledUpgradeCard.btn.textContent = `🪵${SLED_SPEC.wood} 🪨${SLED_SPEC.coal}`;
      this.sledUpgradeCard.btn.disabled = !canAffordSled;
    }

    // Radio Tower card
    if (state.facilities.radioTower) {
      this.radioTowerCard.titleEl.textContent = `📡 ${RADIO_TOWER_SPEC.title} (已建)`;
      this.radioTowerCard.subEl.textContent = '雷达脉冲持续追踪冷锋与空投';
      this.radioTowerCard.btn.textContent = '已上线';
      this.radioTowerCard.btn.disabled = true;
    } else {
      const canAffordRadio =
        state.stockpile.wood >= RADIO_TOWER_SPEC.wood &&
        state.stockpile.coal >= RADIO_TOWER_SPEC.coal;
      if (canAffordRadio) anyUpgradeReady = true;
      this.radioTowerCard.titleEl.textContent = `📡 ${RADIO_TOWER_SPEC.title}`;
      this.radioTowerCard.subEl.textContent = RADIO_TOWER_SPEC.benefit;
      this.radioTowerCard.btn.textContent = `🪵${RADIO_TOWER_SPEC.wood} 🪨${RADIO_TOWER_SPEC.coal}`;
      this.radioTowerCard.btn.disabled = !canAffordRadio;
    }

    // Heat Brazier card
    const builtCount = state.braziers.filter((b) => b.built).length;
    const totalBraziers = state.braziers.length;
    if (builtCount >= totalBraziers) {
      this.brazierUpgradeCard.titleEl.textContent = `🔥 ${BRAZIER_SPEC.title} (${builtCount}/${totalBraziers})`;
      this.brazierUpgradeCard.subEl.textContent = '雪原四路热网已全线点亮';
      this.brazierUpgradeCard.btn.textContent = '已全建';
      this.brazierUpgradeCard.btn.disabled = true;
    } else {
      const canAffordBrazier =
        state.stockpile.wood >= BRAZIER_SPEC.wood && state.stockpile.coal >= BRAZIER_SPEC.coal;
      if (canAffordBrazier) anyUpgradeReady = true;
      this.brazierUpgradeCard.titleEl.textContent = `🔥 ${BRAZIER_SPEC.title} (${builtCount}/${totalBraziers})`;
      this.brazierUpgradeCard.subEl.textContent = BRAZIER_SPEC.benefit;
      this.brazierUpgradeCard.btn.textContent = `🪵${BRAZIER_SPEC.wood} 🪨${BRAZIER_SPEC.coal}`;
      this.brazierUpgradeCard.btn.disabled = !canAffordBrazier;
    }

    this.upgradeDotEl.style.display = anyUpgradeReady ? 'block' : 'none';
  }

  private updateRadioChoiceCard(state: GameStateSnapshot): void {
    const choice = state.radioChoice;
    if (!choice) {
      if (this.radioChoiceEl.style.display !== 'none') {
        this.radioChoiceEl.style.display = 'none';
        this.lastRadioChoiceKey = '';
      }
      return;
    }

    this.radioChoiceEl.style.display = 'flex';
    const key = `${choice.id}|${choice.options.map((o) => `${o.id}:${o.enabled ? 1 : 0}`).join(',')}`;
    if (key === this.lastRadioChoiceKey) return;
    this.lastRadioChoiceKey = key;

    this.radioChoiceTitleEl.textContent = choice.title;
    this.radioChoiceBodyEl.textContent = choice.body;
    this.radioChoiceActionsEl.innerHTML = '';

    for (const opt of choice.options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'radio-choice-btn';
      btn.dataset.choiceId = opt.id;
      btn.disabled = !opt.enabled;
      const lbl = document.createElement('span');
      lbl.textContent = opt.label;
      const cost = document.createElement('span');
      cost.className = 'radio-choice-cost';
      cost.textContent = opt.costText;
      btn.append(lbl, cost);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cb.onAction({ type: 'resolve_radio_choice', targetId: opt.id });
      });
      this.radioChoiceActionsEl.appendChild(btn);
    }
  }

  private updateRandomEventStrip(state: GameStateSnapshot): void {
    const ev = state.randomEvent;
    if (!ev || state.mode !== 'playing') {
      if (this.randomEventEl.style.display !== 'none') {
        this.randomEventEl.style.display = 'none';
        this.lastRandomEventKey = '';
        this.root.classList.remove('has-random-event');
      }
      return;
    }

    this.randomEventEl.style.display = 'flex';
    this.root.classList.add('has-random-event');
    this.randomEventEl.classList.toggle('stacked-above-radio', Boolean(state.radioChoice));

    const key = `${ev.id}|${ev.options.map((o) => `${o.id}:${o.enabled ? 1 : 0}`).join(',')}`;
    if (key === this.lastRandomEventKey) return;
    this.lastRandomEventKey = key;

    this.randomEventEl.dataset.eventId = ev.id;
    this.randomEventIconEl.textContent = ev.icon;
    this.randomEventTitleEl.textContent = ev.title;
    this.randomEventBodyEl.textContent = ev.body;
    this.randomEventActionsEl.innerHTML = '';

    for (const opt of ev.options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `random-event-btn${opt.accent ? ` accent-${opt.accent}` : ''}`;
      btn.dataset.randomOpt = opt.id;
      btn.disabled = !opt.enabled;

      const lbl = document.createElement('span');
      lbl.className = 'random-event-btn-label';
      lbl.textContent = opt.label;
      const cost = document.createElement('span');
      cost.className = 'random-event-btn-cost';
      cost.textContent = opt.costText || opt.desc;
      btn.append(lbl, cost);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.cb.onResolveRandomEvent) {
          this.cb.onResolveRandomEvent(opt.id);
        } else {
          this.cb.onAction({ type: 'resolve_random_event', targetId: opt.id });
        }
      });
      this.randomEventActionsEl.appendChild(btn);
    }
  }

  private updateSurvivorChips(state: GameStateSnapshot): void {
    const activeIds = new Set(state.survivors.map((s) => s.id));
    // Clean up stale survivor chips (e.g. after restart() resets back to 2 survivors)
    for (const [id, refs] of this.survChipMap.entries()) {
      if (!activeIds.has(id)) {
        refs.root.remove();
        this.survChipMap.delete(id);
      }
    }

    for (const s of state.survivors) {
      let refs = this.survChipMap.get(s.id);
      if (!refs) {
        const root = document.createElement('div');
        root.className = 'surv-chip';
        root.dataset.survivorId = s.id;

        const infoCol = document.createElement('div');
        infoCol.className = 'surv-chip-info';

        const top = document.createElement('div');
        top.className = 'surv-chip-top';
        const statusEl = document.createElement('span');
        statusEl.className = 'surv-status';
        const nameEl = document.createElement('span');
        nameEl.className = 'surv-name';
        top.append(statusEl, nameEl);

        const barTrack = document.createElement('div');
        barTrack.className = 'surv-mini-bar';
        const barFillEl = document.createElement('span');
        barFillEl.className = 'surv-mini-fill';
        barTrack.appendChild(barFillEl);

        infoCol.append(top, barTrack);

        const jobBtn = document.createElement('button');
        jobBtn.type = 'button';
        jobBtn.className = 'surv-job-badge';
        jobBtn.dataset.jobBtn = s.id;
        jobBtn.title = '点击切换 AI 岗位分工';
        jobBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (root.dataset.alive !== '1') return;
          this.cb.onAction({ type: 'cycle_survivor_job', targetId: s.id });
        });

        root.append(infoCol, jobBtn);

        root.addEventListener('click', () => {
          if (root.dataset.alive !== '1') return;
          if (root.dataset.sick === '1') {
            this.cb.onAction({ type: 'heal_survivor', targetId: s.id });
          } else if (root.dataset.hungry === '1') {
            this.cb.onAction({ type: 'feed_survivor', targetId: s.id });
          } else {
            this.cb.onAction({ type: 'cycle_survivor_job', targetId: s.id });
          }
        });

        refs = { root, statusEl, nameEl, barFillEl, jobBtn };
        this.survChipMap.set(s.id, refs);
        this.survChipsWrap.appendChild(root);
      }

      refs.root.dataset.alive = s.alive ? '1' : '0';
      refs.root.dataset.sick = s.sick ? '1' : '0';
      refs.root.dataset.hungry = s.hunger < 55 ? '1' : '0';
      refs.root.dataset.job = s.job;

      if (!s.alive) {
        refs.statusEl.textContent = '💀';
        refs.nameEl.textContent = s.name;
        refs.jobBtn.textContent = '倒下';
        refs.jobBtn.disabled = true;
        refs.barFillEl.style.width = '0%';
        refs.root.className = 'surv-chip down';
        continue;
      }

      const statusIcon = s.sick
        ? '🤒'
        : s.hunger < 50
          ? '🥫'
          : s.warmth < 42
            ? '🥶'
            : s.mood === 'happy'
              ? '😊'
              : '♥';
      const urgent = s.sick || s.hunger < 45 || s.warmth < 38 || s.health < 45;
      const jobMeta = SURVIVOR_JOB_META[s.job];
      const barPct = Math.round(Math.min(s.health, Math.max(s.warmth, 15)));

      refs.statusEl.textContent = statusIcon;
      refs.nameEl.textContent = s.name;
      refs.jobBtn.disabled = false;
      refs.jobBtn.textContent = `${jobMeta.icon}${jobMeta.label}`;
      refs.jobBtn.style.borderColor = `${jobMeta.color}88`;
      refs.barFillEl.style.width = `${Math.max(4, Math.min(100, barPct))}%`;
      refs.barFillEl.classList.toggle('low', barPct < 45);
      refs.root.className = urgent ? 'surv-chip urgent' : 'surv-chip';
    }
  }

  private updateVictoryBoardingDisplay(state: GameStateSnapshot): void {
    const boarded = state.boarding.survivorsBoarded;
    const total = Math.max(1, state.boarding.survivorsTotal);
    const label = `全员登机 ${boarded}/${total}`;
    this.endStatSurvEl.textContent = label;
    this.endStatScoreEl.textContent = String(state.metrics.score);
    const badge = this.endBonusesEl.querySelector('[data-boarding-badge]');
    if (badge) {
      badge.textContent = `🚁 ${label}`;
    }
  }

  private populateEndCard(state: GameStateSnapshot): void {
    const won = state.mode === 'victory';
    const prof = DIFFICULTY_PROFILES[state.difficulty];
    const isEndlessEnd = !won && (state.endless.active || state.metrics.endlessWaveReached > 0);
    this.endOverlay.className = `overlay-backdrop ${won ? 'victory-mode' : 'defeat-mode'}`;
    this.endCardEl.className = `overlay-card ${won ? 'victory' : 'defeat'}`;

    if (won) {
      this.endBadgeEl.textContent = `${prof.badge} · 72H CLEARED`;
      this.endTitleEl.textContent =
        state.difficulty === 'extreme'
          ? '🚁 征服 -100°C · 救援抵达'
          : state.difficulty === 'daily'
            ? `🚁 每日种子通关 · ${state.dailySeed?.code ?? ''}`
            : '🚁 救援抵达 · 存活72h';
      this.endSubEl.textContent = `在 ${Math.round(state.metrics.lowestOutsideTempC)}°C 极端寒潮中守住了最后灯火，救援直升机已降落避难所前方，全员正在登机！`;
    } else if (isEndlessEnd) {
      this.endBadgeEl.textContent = `ENDLESS FROST · WAVE ${state.metrics.endlessWaveReached}`;
      this.endTitleEl.textContent = `🌌 无尽极寒 · 坚守 ${state.metrics.hoursSurvived.toFixed(1)}h`;
      this.endSubEl.textContent = `${describeDefeatReason(state.defeatReason)}（最高抵御至极夜冰潮 第${state.metrics.endlessWaveReached}波）`;
    } else {
      this.endBadgeEl.textContent = `${prof.badge} · SHELTER LOST`;
      this.endTitleEl.textContent = '❄️ 极寒吞噬 · 求生失败';
      this.endSubEl.textContent = describeDefeatReason(state.defeatReason);
    }

    this.endStatHoursEl.textContent =
      state.endless.active || state.metrics.hoursSurvived > 72
        ? `${state.metrics.hoursSurvived.toFixed(1)}h · D${state.metrics.dayReached}`
        : `${state.metrics.hoursSurvived.toFixed(1)}h / 72h`;
    this.endStatSurvEl.textContent = won
      ? `全员登机 ${state.boarding.survivorsBoarded}/${Math.max(1, state.boarding.survivorsTotal)}`
      : `${state.metrics.survivorsAlive} / ${state.survivors.length}`;
    this.endStatCoalEl.textContent = `${state.metrics.coalBurned} 煤`;
    this.endStatScoreEl.textContent = String(state.metrics.score);

    // Show "继续坚守无尽模式 (72h+)" on Victory (non-endless), hide on Defeat
    this.continueEndlessBtn.style.display = won && !state.endless.active ? 'block' : 'none';
    this.restartBtn.textContent = won ? '再来一局' : '重新开始';

    const bonusHtml: string[] = [];
    if (state.mutators && state.mutators.length > 0) {
      const mult =
        state.mutatorScoreMult && state.mutatorScoreMult > 1
          ? state.mutatorScoreMult
          : computeMutatorScoreMult(state.mutators);
      bonusHtml.push(
        `<span class="end-bonus-pill mutator-bonus">⚡ 挑战词条 ${mult.toFixed(2)}×</span>`
      );
    }
    if (won && state.metrics.flareLaunched) {
      bonusHtml.push(
        `<span class="end-bonus-pill flare-bonus">🚨 信号弹锁定 +${FLARE_SPEC.scoreBonus}</span>`
      );
    }
    if (state.metrics.radarCalibrated) {
      bonusHtml.push('<span class="end-bonus-pill radar-bonus">📡 气象雷达已校准</span>');
    }
    if (state.metrics.sledBuilt) {
      bonusHtml.push('<span class="end-bonus-pill sled-bonus">🛷 蒸汽雪橇已建成</span>');
    }
    if (state.metrics.sledDogAdopted) {
      bonusHtml.push('<span class="end-bonus-pill dog-bonus">🐾 雪橇犬「风雪」同行</span>');
    }
    if (
      state.metrics.lowestOutsideTempC <= -98 ||
      (state.difficulty === 'extreme' && won)
    ) {
      bonusHtml.push('<span class="end-bonus-pill extreme-bonus">❄️ -100°C 征服者</span>');
    }
    if (state.difficulty === 'daily' && won) {
      bonusHtml.push('<span class="end-bonus-pill daily-bonus">📅 每日种子徽章</span>');
    }
    if (state.metrics.endlessWaveReached > 0) {
      bonusHtml.push(
        `<span class="end-bonus-pill endless-bonus">🌌 极夜冰潮 W${state.metrics.endlessWaveReached}</span>`
      );
    }
    if (won) {
      bonusHtml.push(
        `<span class="end-bonus-pill boarding-bonus" data-boarding-badge="1">🚁 全员登机 ${state.boarding.survivorsBoarded}/${Math.max(1, state.boarding.survivorsTotal)}</span>`
      );
    }
    if (bonusHtml.length > 0) {
      this.endBonusesEl.style.display = 'flex';
      this.endBonusesEl.innerHTML = bonusHtml.join('');
    } else {
      this.endBonusesEl.style.display = 'none';
      this.endBonusesEl.innerHTML = '';
    }

    this.endTimelineExpanded = false;
    this.renderEndTimeline(state.survivalLog);

    const best = loadFrostfallStats();
    const recParts = [
      `历史最佳 ${best.bestHours.toFixed(1)}h`,
      `最高分 ${best.bestScore}`,
      `通关 ${best.victories}次`,
    ];
    if (best.bestEndlessHours > 72) {
      recParts.push(`无尽 ${best.bestEndlessHours.toFixed(1)}h`);
    }
    if (best.extremeVictories > 0) {
      recParts.push(`硬核×${best.extremeVictories}`);
    }
    if (best.fullMutatorVictories > 0) {
      recParts.push(`👑满词条×${best.fullMutatorVictories}`);
    }
    recParts.push(`勋章 ${best.achievements.length}/${ACHIEVEMENT_DEFS.length}`);
    this.endRecordEl.textContent = recParts.join(' · ');
  }

  public dispose(): void {
    window.removeEventListener('pointerdown', this.boundDocPointerDown);
    window.removeEventListener('keydown', this.boundKeyDown);
    if (this.achievementBannerTimer !== null) {
      window.clearTimeout(this.achievementBannerTimer);
      this.achievementBannerTimer = null;
    }
    if (this.photoShutterTimer !== null) {
      window.clearTimeout(this.photoShutterTimer);
      this.photoShutterTimer = null;
    }
    if (this.logCopyFeedbackTimer !== null) {
      window.clearTimeout(this.logCopyFeedbackTimer);
      this.logCopyFeedbackTimer = null;
    }
    if (this.endLogCopyFeedbackTimer !== null) {
      window.clearTimeout(this.endLogCopyFeedbackTimer);
      this.endLogCopyFeedbackTimer = null;
    }
  }
}
