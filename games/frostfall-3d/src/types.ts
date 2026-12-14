export type GameMode = 'title' | 'playing' | 'victory' | 'defeat';

export type DifficultyMode = 'normal' | 'extreme' | 'endless' | 'daily';

export type MutatorId = 'whiteout_marathon' | 'wolfpack_frenzy' | 'resource_drought';

export interface MutatorDef {
  id: MutatorId;
  label: string;
  shortLabel: string;
  icon: string;
  /** Additive score multiplier bonus (e.g. 0.25 = +25%) */
  scoreBonus: number;
  desc: string;
}

export interface ThermalVisionDebugInfo {
  enabled: boolean;
  /** 0..1 smooth GLSL uThermalVision blend */
  blend: number;
  furnaceHeatRadius: number;
  activeBraziers: number;
  brokenWindows: number;
  metroShelterActive: boolean;
}

export type HighlightSlotKind =
  | 'facility_or_brazier'
  | 'cache_or_rescue'
  | 'flare_or_victory'
  | 'manual';

export interface HighlightSnapshot {
  hour: number;
  timeLabel: string;
  label: string;
  kind: HighlightSlotKind;
  dataUrl: string;
}

export type DefeatReason =
  | 'player_frozen'
  | 'shelter_frozen'
  | 'survivors_lost'
  | null;

export type ResourceType = 'coal' | 'wood' | 'food' | 'meds';

export type ResourceBag = Record<ResourceType, number>;

export type LandmarkKind =
  | 'supermarket'
  | 'coal_pit'
  | 'timber_yard'
  | 'pharmacy'
  | 'airdrop'
  | 'overpass'
  | 'metro'
  | 'radar_station';

export type FarLandmarkKind = 'overpass' | 'metro' | 'radar_station';

export interface DailySeedInfo {
  dateStr: string;
  seedNumber: number;
  code: string;
  tagline: string;
  tempOffsetC: number;
  landmarkYieldMult: number;
  featuredLandmark: FarLandmarkKind;
  wolfAggressionMult: number;
  icequakeOffsetHours: number;
  airdropHourShift: number;
}

export interface EndlessState {
  active: boolean;
  /** 0 before 72h, 1 at 72..96h, 2 at 96..120h, etc. */
  wave: number;
  /** True when player chose to keep surviving past the 72h rescue helicopter */
  continuedFromVictory: boolean;
  /** In-game hour when the next Polar Night Ice-Tide & Airdrop wave triggers */
  nextWaveHour: number;
  /** True during an active Polar Night Ice-Tide burst */
  iceTideActive: boolean;
}

export interface RadarStationState {
  x: number;
  z: number;
  calibrated: boolean;
  calibratedCount: number;
  /** In-game hour until next calibration high-energy fuel pack can be claimed */
  nextReadyHour: number;
  /** 0..1 active sweep pulse intensity after calibration */
  scanPulse: number;
  /** Revealed 24h forecast countdowns (seconds) while calibration forecast is active */
  forecastSurgeSec: number | null;
  forecastIcequakeSec: number | null;
  forecastAirdropSec: number | null;
  /** Game hour until which radar forecast remains active */
  forecastUntilHour: number;
}

export interface ResourceNodeState {
  id: string;
  kind: LandmarkKind;
  label: string;
  resource: ResourceType;
  bonusResource?: ResourceType;
  x: number;
  z: number;
  radius: number;
  remaining: number;
  maxRemaining: number;
  respawnTimer: number;
  active: boolean;
  /** 0..1 progress of current gather cycle */
  gatherProgress: number;
  /** Used for airdrop descent animation 0..1 */
  dropProgress: number;
  /** Primary units gathered per harvest cycle (1 default, 2 for far high-reward landmarks) */
  yieldPerCycle?: number;
  /** Marks one of the 3 v5.0 far expedition landmarks */
  farLandmark?: boolean;
}

export interface WindowState {
  id: string;
  label: string;
  side: 'west' | 'east' | 'south_east';
  x: number;
  z: number;
  /** 0 = shattered/leaking cold, 100 = intact */
  integrity: number;
  broken: boolean;
  planksApplied: number;
}

export type SurvivorMood =
  | 'warming'
  | 'shivering'
  | 'coughing'
  | 'happy'
  | 'sleeping'
  | 'down';

export type SurvivorJob = 'stoke' | 'repair' | 'cook' | 'patrol' | 'rest';

export interface SurvivorState {
  id: string;
  name: string;
  role: string;
  /** Original home/bed slot inside bunker */
  homeX: number;
  homeZ: number;
  /** Live animated world XZ position (inside bunker or doorway porch during patrol) */
  x: number;
  z: number;
  /** Current AI waypoint XZ */
  targetX: number;
  targetZ: number;
  facing: number;
  /** 0..100 */
  health: number;
  /** 0..100 (higher = fuller) */
  hunger: number;
  /** 0..100 (higher = warmer) */
  warmth: number;
  sick: boolean;
  alive: boolean;
  mood: SurvivorMood;
  /** Assigned AI work role */
  job: SurvivorJob;
  /** True while walking toward station */
  isMoving: boolean;
  /** True while actively performing work animation (shoveling/hammering/stirring/scouting) */
  workActive: boolean;
  /** Continuous walk/work animation clock */
  workPhase: number;
  /** Internal cooldown until next automated job output */
  workCooldown: number;
  /** Seconds remaining for happy jump celebration */
  happyTimer: number;
  /** Accent coat color hex */
  coatColor: number;
  /** In-game hour when this survivor joined (0 for initial duo) */
  joinedHour: number;
  /** True once survivor reached the rescue helicopter searchlight / cabin during 72h victory boarding */
  boarded: boolean;
}

export type FacilityKey = 'furnace' | 'walls' | 'beds';

export type FacilityTier = 1 | 2 | 3 | 4;

export interface FacilityLevels {
  furnace: FacilityTier;
  walls: FacilityTier;
  beds: FacilityTier;
  /** Rooftop 3D Radio Tower built (unlocks radar pulse & hazard/airdrop/SOS intel) */
  radioTower: boolean;
  /** Craftable 3D towed wooden snow sled built (backpack 24 -> 36) */
  sled: boolean;
}

export interface SledState {
  built: boolean;
  /** Live towed sled world XZ position (trails behind hero via rope constraint) */
  x: number;
  z: number;
  /** Sled world heading yaw (radians) */
  facing: number;
  /** Current trailing speed (world units/s) */
  speed: number;
  /** Normalized cargo fill 0..1 (drives stacked 3D wood/coal/meds crates on sled) */
  cargoLoad: number;
  /** True when outdoors and moving so dual runner snow tracks are carved */
  carvingTracks: boolean;
}

export interface SignalFlareState {
  /** Unlocked at Hour 66 to guide the rescue helicopter */
  unlocked: boolean;
  /** Launched from rooftop/doorway flare mount */
  launched: boolean;
  /** Seconds elapsed since flare ignition */
  elapsedSec: number;
  /** 0..1 normalized ascent height */
  altitude: number;
  /** Live 3D flare world position */
  x: number;
  y: number;
  z: number;
  /** 0..1 crimson sky illumination glow intensity */
  glowIntensity: number;
}

export interface RescueBoardingState {
  /** Rescue helicopter landing zone XZ in front of bunker */
  padX: number;
  padZ: number;
  /** 0..1 helicopter approach & touchdown progress */
  heliLanded: number;
  /** True once hero reached the helicopter boarding zone */
  playerBoarded: boolean;
  /** Living survivors who have reached the chopper */
  survivorsBoarded: number;
  /** Total living survivors eligible to board */
  survivorsTotal: number;
}

export interface AudioDebugInfo {
  enabled: boolean;
  muted: boolean;
  volume: number;
  contextState: string;
  indoors: boolean;
  lowpassCutoffHz: number;
  outdoorPan: number;
  hearthPan: number;
  musicMood: 'warm_indoor' | 'tense_outdoor' | 'rescue_triumph' | 'idle';
  activeLoopNodes: number;
  hapticsSupported: boolean;
  hapticsTriggeredCount: number;
}

export interface HeatBrazierState {
  id: string;
  label: string;
  x: number;
  z: number;
  built: boolean;
  /** 0..100 fuel reserve */
  fuel: number;
  /** 0..1 normalized heat output */
  heatOutput: number;
  /** Current ground snow melt radius in world units */
  meltRadius: number;
}

export type DistressStatus = 'inactive' | 'waiting' | 'following' | 'rescued' | 'dismissed';

export interface DistressSurvivorState {
  id: string;
  survivorId: string;
  name: string;
  role: string;
  coatColor: number;
  defaultJob: SurvivorJob;
  spawnX: number;
  spawnZ: number;
  /** Live position: at spawn while waiting, smoothly follows player while escorting */
  x: number;
  z: number;
  facing: number;
  walkPhase: number;
  status: DistressStatus;
  /** Orange smoke / signal flare active while waiting */
  flareActive: boolean;
  /** In-game hour when this SOS node activates */
  triggerHour: number;
}

export type WolfBehavior = 'inactive' | 'prowl' | 'stalk' | 'flee';

export interface WolfState {
  id: string;
  x: number;
  z: number;
  facing: number;
  behavior: WolfBehavior;
  /** 0..1 ground warning ring & eye glow intensity */
  alertLevel: number;
  /** Continuous stride animation phase */
  runPhase: number;
  /** Seconds remaining in flee state */
  fleeTimer: number;
  homeX: number;
  homeZ: number;
}

export interface IceCrackState {
  id: string;
  x: number;
  z: number;
  angle: number;
  length: number;
  /** 0..1 opening & frost-mist intensity */
  intensity: number;
}

export interface IcequakeState {
  active: boolean;
  /** Seconds remaining before next cold-front / icequake hits (null if none imminent) */
  warningSec: number | null;
  /** 0..1 visual intensity for 3D fissures, cold front wall & tremor */
  intensity: number;
  /** Active event remaining seconds */
  remainingSec: number;
  /** Pooled 3D ground ice fissures (up to 4) */
  cracks: IceCrackState[];
}

export interface RadioChoiceOption {
  id: string;
  label: string;
  desc: string;
  costText: string;
  enabled: boolean;
}

export interface RadioChoiceState {
  id: string;
  title: string;
  body: string;
  options: RadioChoiceOption[];
  ttl: number;
}

export interface RadioIntelState {
  nextColdFrontSec: number | null;
  nextAirdropSec: number | null;
  nextSurgeSec: number | null;
  activeDistressCount: number;
  activeWolvesCount: number;
}

export interface PlayerState {
  x: number;
  z: number;
  vx: number;
  vz: number;
  facing: number;
  speed: number;
  insideBunker: boolean;
  /** True when outdoors inside any lit Heat Brazier warmth circle */
  inBrazierWarmth: boolean;
  /** True when inside the Frozen Metro Entrance windbreak zone (reduces cold drain ~45%) */
  inMetroShelter: boolean;
  /** 0..100 body warmth; 100 = 37°C, 0 = frozen solid */
  bodyWarmth: number;
  /** Current body temp in °C (28.0 .. 37.2) */
  bodyTempC: number;
  backpack: ResourceBag;
  backpackCount: number;
  backpackCapacity: number;
  /** Moving walk cycle phase */
  walkPhase: number;
  /** Currently harvesting node id or null */
  harvestingNodeId: string | null;
  /** 0..1 swing animation phase */
  actionTimer: number;
  /** 'idle' | 'walk' | 'chop' | 'hammer' | 'stoke' | 'frozen' */
  animState: 'idle' | 'walk' | 'chop' | 'hammer' | 'stoke' | 'frozen';
  /** Active click-to-move target in world XZ */
  moveTarget: { x: number; z: number } | null;
}

export interface FurnaceState {
  /** 0..100 fuel reserve */
  fuel: number;
  /** 0..1 normalized heat output */
  heatOutput: number;
  /** 0..1 burst flare timer when coal is added */
  stokeFlare: number;
  /** Ground melted snow radius in world units */
  meltRadius: number;
}

export interface WeatherState {
  /** Day 1, 2, 3 (and 4, 5+ in Endless Frost mode) */
  day: number;
  /** In-game hours (0..72 in standard/extreme/daily, 0..∞ in endless) */
  hours: number;
  /** 0..24 hour of current day */
  hourOfDay: number;
  /** Current outside temperature in °C (-25 -> -85, or -100°C+ in Extreme/Endless) */
  outsideTempC: number;
  /** Current indoor shelter temperature in °C */
  insideTempC: number;
  /** 0..1 blizzard intensity */
  stormIntensity: number;
  /** Wind vector XZ */
  windX: number;
  windZ: number;
  /** Whether a blizzard gust surge is happening */
  surgeActive: boolean;
}

export type GameEventType =
  | 'footstep'
  | 'chop'
  | 'pickup'
  | 'deposit'
  | 'stoke'
  | 'hammer'
  | 'window_crack'
  | 'feed'
  | 'heal'
  | 'upgrade'
  | 'airdrop'
  | 'blizzard_surge'
  | 'survivor_sick'
  | 'survivor_down'
  | 'victory'
  | 'defeat'
  | 'brazier_built'
  | 'brazier_stoked'
  | 'radio_tower_built'
  | 'radio_pulse'
  | 'job_changed'
  | 'npc_work'
  | 'distress_signal'
  | 'survivor_escort'
  | 'survivor_rescued'
  | 'wolf_howl'
  | 'wolf_repel'
  | 'wolf_bite'
  | 'icequake_start'
  | 'sled_built'
  | 'flare_launched'
  | 'boarding_cheer'
  | 'radar_calibrated'
  | 'endless_wave'
  | 'random_event'
  | 'sled_dog'
  | 'achievement_unlock'
  | 'blizzard_thunder'
  | 'photo_shutter'
  | 'dog_bark'
  | 'dog_nap'
  | 'dog_happy'
  | 'cache_sniff'
  | 'snow_dig'
  | 'save_chime'
  | 'banter_pop'
  | 'thermal_toggle'
  | 'polaroid_snap';

export interface GameEvent {
  type: GameEventType;
  x?: number;
  z?: number;
  resource?: ResourceType;
  amount?: number;
  facility?: FacilityKey;
  level?: number;
  targetId?: string;
  label?: string;
}

export interface MoveInput {
  /** -1..1 */
  moveX: number;
  /** -1..1 (positive = +Z / south on screen) */
  moveZ: number;
  /** Optional click-to-move world target */
  clickTarget?: { x: number; z: number } | null;
}

export type PlayerActionType =
  | 'add_coal'
  | 'repair_window'
  | 'feed_survivor'
  | 'heal_survivor'
  | 'upgrade_furnace'
  | 'upgrade_walls'
  | 'upgrade_beds'
  | 'build_radio_tower'
  | 'build_sled'
  | 'launch_flare'
  | 'build_brazier'
  | 'stoke_brazier'
  | 'cycle_survivor_job'
  | 'repel_wolf'
  | 'resolve_radio_choice'
  | 'toggle_indoor_view'
  | 'calibrate_radar'
  | 'continue_endless'
  | 'resolve_random_event'
  | 'pet_sled_dog'
  | 'dig_cache';

export interface PlayerActionRequest {
  type: PlayerActionType;
  targetId?: string;
}

export interface ActionHint {
  type: PlayerActionType;
  label: string;
  icon: string;
  costText: string;
  enabled: boolean;
  urgent: boolean;
  targetId?: string;
}

export interface RunMetrics {
  hoursSurvived: number;
  dayReached: number;
  coalBurned: number;
  resourcesGathered: number;
  windowsRepaired: number;
  upgradesBuilt: number;
  braziersBuilt: number;
  survivorsRescued: number;
  wolvesRepelled: number;
  survivorsAlive: number;
  lowestOutsideTempC: number;
  sledBuilt: boolean;
  flareLaunched: boolean;
  radarCalibrated: boolean;
  difficulty: DifficultyMode;
  dailySeedDate: string | null;
  dailySeedCode: string | null;
  endlessWaveReached: number;
  stokedCount: number;
  icequakesSurvived: number;
  hadSurvivorInjury: boolean;
  sledDogAdopted: boolean;
  cachesDug: number;
  dogPets: number;
  mutators: MutatorId[];
  mutatorScoreMult: number;
  score: number;
}

export type AchievementId =
  | 'first_flame'
  | 'steam_fortress'
  | 'snow_savior'
  | 'heat_network'
  | 'steam_sled'
  | 'lone_radar'
  | 'signal_sky'
  | 'hardcore_icebreaker'
  | 'century_watch'
  | 'flawless_rescue'
  | 'daily_champion'
  | 'icequake_survivor';

export interface AchievementDef {
  id: AchievementId;
  title: string;
  desc: string;
  icon: string;
  tier: 'bronze' | 'silver' | 'gold' | 'legend';
}

export type RandomEventId = 'frozen_tanker' | 'arcing_lamp' | 'stray_sled_dog';

export interface RandomEventOption {
  id: string;
  label: string;
  desc: string;
  costText: string;
  enabled: boolean;
  accent?: 'warm' | 'ice' | 'good' | 'warn';
}

export interface RandomEventState {
  id: RandomEventId;
  icon: string;
  title: string;
  body: string;
  options: RandomEventOption[];
  ttl: number;
}

export type PhotoFilterId = 'arctic_blue' | 'hearth_gold' | 'film_contrast';

export interface PhotoModeState {
  active: boolean;
  filter: PhotoFilterId;
  watermark: boolean;
}

export type RenderQualityMode = 'auto' | 'low_power';

export type SledDogBehavior =
  | 'inactive'
  | 'follow'
  | 'bark_wolf'
  | 'hearth_nap'
  | 'boarding_celebrate'
  | 'pet_joy'
  | 'sniff_cache';

export interface SledDogState {
  adopted: boolean;
  x: number;
  z: number;
  facing: number;
  behavior: SledDogBehavior;
  /** Continuous trot / tail-wag / hearth-breath animation clock */
  animPhase: number;
  /** 0..1 active bark shockwave & loyal cyan guard ring intensity */
  barkPulse: number;
  /** Remaining cooldown seconds until next wolf bark deterrence */
  barkCooldown: number;
  /** Target wolf id when charging/barking */
  targetWolfId: string | null;
  /** True when inside the shelter curling beside the stove */
  insideBunker: boolean;
  /** Total frost wolves deterred by the husky this run */
  wolvesDeterred: number;
  /** Remaining seconds in 'pet_joy' joyful 360° spin animation */
  petJoyTimer: number;
  /** Remaining cooldown seconds before next pet warmth/morale bonus */
  petCooldown: number;
  /** Total times player petted the husky this run */
  petCount: number;
  /** Buried supply cache id currently being sniffed/dug at by husky */
  targetCacheId: string | null;
  /** Total buried caches discovered by the husky */
  cachesFound: number;
}

export interface BuriedCacheState {
  id: string;
  label: string;
  x: number;
  z: number;
  /** True while snow-mound is active on the map (undug) */
  active: boolean;
  /** True once husky "风雪" sniffed within 10m and highlighted it with a golden ring */
  discovered: boolean;
  /** True once dug up by the player */
  dug: boolean;
  coal: number;
  meds: number;
  food: number;
  wood: number;
  pulsePhase: number;
}

export interface OnboardingState {
  /** Step 1: Gathered wood or coal outdoors */
  stepGather: boolean;
  /** Step 2: Stoked the shelter furnace */
  stepStoke: boolean;
  /** Step 3: Shelter heat stabilized / progressing toward 72h rescue */
  stepSurvive: boolean;
  /** True once dismissed by player, completed, or 45s elapsed */
  dismissed: boolean;
  /** Real seconds elapsed since run start */
  elapsedSec: number;
}

export type ShareCardLayout = 'compact' | 'chronicle';

export type SurvivalLogTone = 'warm' | 'ice' | 'warn' | 'good' | 'epic';

export type SurvivorBanterTrigger =
  | 'blizzard'
  | 'stoke'
  | 'pet_dog'
  | 'rescue'
  | 'flare'
  | 'endless'
  | 'ambient';

export interface SurvivorBanterItem {
  id: number;
  survivorId: string;
  survivorName: string;
  text: string;
  trigger: SurvivorBanterTrigger;
  /** Remaining seconds visible */
  ttl: number;
  /** Initial duration seconds for smooth fade-in/out */
  duration: number;
  /** Live world anchor XZ inside shelter */
  x: number;
  z: number;
}

export interface RoofMeltDebugInfo {
  snowThickness: number;
  meltRadius: number;
  meltIntensity: number;
  furnaceLevel: FacilityTier;
  cutawayAmount: number;
  eavesMistActive: boolean;
  chimneySparksActive: number;
}

export interface CheckpointMeta {
  version: number;
  savedAt: string;
  difficulty: DifficultyMode;
  day: number;
  hours: number;
  timeLabel: string;
  outsideTempC: number;
  survivorsAlive: number;
  furnaceLevel: FacilityTier;
  dailySeedCode: string | null;
  mutators?: MutatorId[];
  mutatorScoreMult?: number;
}

export interface FrostfallCheckpointV1 {
  version: 1;
  savedAt: string;
  meta: CheckpointMeta;
  runSeed: number;
  prngState: number;
  state: GameStateSnapshot;
  internals: {
    footstepTimer: number;
    chopSoundTimer: number;
    actionLockTimer: number;
    breachCooldown: number;
    shelterFreezeTimer: number;
    airdropDay2Triggered: boolean;
    airdropDay3Triggered: boolean;
    airdropDay2Hour: number;
    airdropDay3Hour: number;
    icequakeSchedule: number[];
    surgeSchedule: Array<[number, number]>;
    iceTideRemainingSec: number;
    prevSurgeActive: boolean;
    gatherSwingCount: number;
    wolvesDay2Triggered: boolean;
    wolvesDay3Triggered: boolean;
    wolfBiteCooldown: number;
    icequakeTriggered: number[];
    radioPulseTimer: number;
    patrolLootParity: number;
    flareUnlockToasted: boolean;
    boardingFirstCheered: boolean;
    boardingAllCheered: boolean;
    randomEventSchedule: Array<{ id: RandomEventId; hour: number }>;
    randomEventsTriggered: RandomEventId[];
    randomEventScoreBonus: number;
    thunderTimer: number;
    nextLogId: number;
    lastDogWolfLogHour: number;
    lastDogPetLogHour: number;
    onboardingCompletedTimer: number;
    dogNapEmitted: boolean;
    dogVictoryBarked: boolean;
    lastAutoSaveBucket: number;
  };
}

export interface SurvivalLogEntry {
  id: number;
  /** In-game hour when event occurred (0..72+) */
  hours: number;
  /** Formatted timestamp HH:MM (e.g. "04:12", "66:00", "76:30") */
  timeLabel: string;
  icon: string;
  title: string;
  detail?: string;
  tone: SurvivalLogTone;
}

export interface HudSettingsState {
  volume: number;
  muted: boolean;
  quality: RenderQualityMode;
  compassVisible: boolean;
  reducedMotion: boolean;
}

export interface CompassThermalDebugState {
  thermalActive: boolean;
  thermalBlend: number;
  litBrazierHeatBlobs: number;
  metroZoneActive: boolean;
  coldAlertArcActive: boolean;
  coldAlertReason: 'window' | 'cold_front' | 'both' | 'none';
}

export interface PolaroidExportResult {
  index: number;
  width: number;
  height: number;
  dataUrl: string;
  timeLabel: string;
  label: string;
  filter: PolaroidFilterId;
  frameStyle: PolaroidFrameStyleId;
  caption: string;
}

export interface PolaroidSurvivorBadge {
  id: string;
  name: string;
  alive: boolean;
  rescued: boolean;
}

export interface PolaroidContactSheetResult {
  width: number;
  height: number;
  dataUrl: string;
  frameCount: number;
  filter: PolaroidFilterId;
  frameStyle?: PolaroidFrameStyleId;
  selectedIndex: number;
  caption: string;
  frameCodes: string[];
  dailyStreak: number;
  isFullMutatorMaster: boolean;
  survivors?: PolaroidSurvivorBadge[];
  sledDogAdopted?: boolean;
}

export interface PolaroidAvatarMedalResult {
  index: number;
  width: number;
  height: number;
  dataUrl: string;
  filter: PolaroidFilterId;
  timeLabel: string;
  label: string;
  hoursSurvived: number;
  score: number;
  survivorsAlive: number;
  survivorsTotal: number;
  dailyStreak: number;
  isFullMutatorMaster: boolean;
  sledDogAdopted: boolean;
}

export interface PolaroidStoryPosterResult {
  index: number;
  width: number;
  height: number;
  dataUrl: string;
  filter: PolaroidFilterId;
  frameStyle: PolaroidFrameStyleId;
  caption: string;
  timeLabel: string;
  hoursSurvived: number;
  score: number;
  survivorsAlive: number;
  survivorsTotal: number;
  dailyStreak: number;
  isFullMutatorMaster: boolean;
  sledDogAdopted: boolean;
  recentDaysChecked: number;
}

export interface AuroraReflectionDebugInfo {
  auroraIntensity: number;
  porchReflectionStrength: number;
  fissureReflectionStrength: number;
  extraDrawCalls: number;
  reducedMotionDamped: boolean;
}

export interface FootprintBreathDebugInfo {
  warmFootprintCount: number;
  coldFootprintCount: number;
  activeBreathPuffs: number;
  huskyBreathActive: boolean;
  survivorBreathActive: boolean;
  heroWarmCarryRemainingSec: number;
  extraDrawCalls: number;
  reducedMotionDamped: boolean;
}

export type DailyCalendarRange = '7d' | '30d';

export interface DailyCheckInDay {
  dateStr: string;
  shortDate: string;
  weekdayLabel: string;
  checked: boolean;
  isToday: boolean;
}

export type PolaroidFilterId = 'original' | 'arctic_cyan' | 'hearth_gold' | 'noir_film';

export type PolaroidFrameStyleId = 'classic_ivory' | 'darkroom_noir' | 'aurora_frost';

export interface PolaroidFrameStyleDef {
  id: PolaroidFrameStyleId;
  label: string;
  shortLabel: string;
  borderBg: string;
  borderStroke: string;
  innerStroke: string;
  captionColor: string;
  stampColor: string;
  accentGlow: string;
}

export interface PolaroidFilterDef {
  id: PolaroidFilterId;
  label: string;
  shortLabel: string;
  cssFilter: string;
  vignetteRgba: string;
  vignetteStrength: number;
}

export interface PolaroidGalleryState {
  open: boolean;
  selectedIndex: number;
  frameCount: number;
  filter: PolaroidFilterId;
  frameStyle: PolaroidFrameStyleId;
  customCaption: string;
  effectiveCaption: string;
}

export interface WindVaneDebugInfo {
  vaneYawRad: number;
  targetYawRad: number;
  cupSpinSpeedRad: number;
  vaneVisibility: number;
  activeRibbons: number;
  totalRibbons: number;
  risingAroundHeatCount: number;
  stormIntensity: number;
  reducedMotion: boolean;
}

export interface EaveMeltDebugInfo {
  activeDrips: number;
  maxDrips: number;
  activeSplashes: number;
  meltRate: number;
  porchWarmGlow: number;
  furnaceLevel: FacilityTier;
  cutawayHidden: boolean;
  reducedMotion: boolean;
  dripSpeedScale: number;
}

export interface MutatorMasteryRecord {
  bestHours: number;
  bestScore: number;
  clears: number;
  plays: number;
}

export type MutatorStatsMap = Record<MutatorId, MutatorMasteryRecord>;

export interface ModeBestRecord {
  bestHours: number;
  bestScore: number;
  victories: number;
  plays: number;
}

export type ModeBestsMap = Record<DifficultyMode, ModeBestRecord>;

export type AchievementWallTab = 'badges' | 'mutators';

export interface GameStateSnapshot {
  mode: GameMode;
  difficulty: DifficultyMode;
  mutators: MutatorId[];
  mutatorScoreMult: number;
  dailySeed: DailySeedInfo | null;
  endless: EndlessState;
  radarStation: RadarStationState;
  defeatReason: DefeatReason;
  elapsedRealSec: number;
  /** 0..1 helicopter victory cinematic progress */
  rescueTimer: number;
  /** Manual camera cutaway override */
  forceIndoorView: boolean;
  /** Computed cutaway target 0..1 */
  cutawayTarget: number;
  weather: WeatherState;
  furnace: FurnaceState;
  stockpile: ResourceBag;
  facilities: FacilityLevels;
  sled: SledState;
  flare: SignalFlareState;
  boarding: RescueBoardingState;
  braziers: HeatBrazierState[];
  distress: DistressSurvivorState[];
  wolves: WolfState[];
  icequake: IcequakeState;
  radioChoice: RadioChoiceState | null;
  randomEvent: RandomEventState | null;
  sledDogAdopted: boolean;
  sledDog: SledDogState;
  buriedCaches: BuriedCacheState[];
  onboarding: OnboardingState;
  paused: boolean;
  survivalLog: SurvivalLogEntry[];
  banters: SurvivorBanterItem[];
  radioIntel: RadioIntelState;
  player: PlayerState;
  windows: WindowState[];
  survivors: SurvivorState[];
  nodes: ResourceNodeState[];
  metrics: RunMetrics;
  activeToast: { text: string; tone: 'warm' | 'ice' | 'warn' | 'good'; ttl: number } | null;
}

export interface Frostfall3DStats {
  bestHours: number;
  bestScore: number;
  victories: number;
  plays: number;
  bestSurvivorsAlive: number;
  bestEndlessHours: number;
  extremeVictories: number;
  dailySeedBest: number;
  dailySeedDate: string;
  dailyBadges: number;
  dailyStreak: number;
  bestDailyStreak: number;
  lastDailyWinDate: string;
  dailyWinHistory: string[];
  modeBests: ModeBestsMap;
  bestMutatorMult: number;
  bestMutatorScore: number;
  fullMutatorVictories: number;
  mutatorStats: MutatorStatsMap;
  achievements: AchievementId[];
  updatedAt: string;
}

export interface UpgradeSpec {
  level: 2 | 3 | 4;
  wood: number;
  coal: number;
  title: string;
  benefit: string;
}

export interface InteractableHit {
  kind:
    | 'furnace'
    | 'window'
    | 'survivor'
    | 'facility'
    | 'door'
    | 'node'
    | 'ground'
    | 'brazier'
    | 'radio_tower'
    | 'flare_launcher'
    | 'distress'
    | 'wolf'
    | 'radar_station'
    | 'sled_dog'
    | 'buried_cache';
  id?: string;
  facility?: FacilityKey;
  x: number;
  z: number;
}
