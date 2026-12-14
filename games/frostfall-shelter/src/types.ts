export type ResourceId = 'coal' | 'wood' | 'food' | 'meds' | 'tools';

export type Phase = 'TITLE' | 'DAY' | 'NIGHT' | 'VICTORY' | 'DEFEAT';

export type FailReason = 'OUTDOOR_FREEZE' | 'INDOOR_FREEZE' | 'SURVIVOR_LOST';

export type FacilityId = 'stove' | 'window' | 'bed';

export type PoiKind = 'market' | 'gas' | 'lumber' | 'pharmacy' | 'airdrop';

export type SfxEvent =
  | 'footstep'
  | 'loot_tick'
  | 'loot_collect'
  | 'stash_deposit'
  | 'coal_add'
  | 'bellows'
  | 'window_crack'
  | 'hammer_hit'
  | 'window_fixed'
  | 'feed'
  | 'heal'
  | 'upgrade'
  | 'door_knock'
  | 'trade_ok'
  | 'phase_night'
  | 'phase_day'
  | 'alert_cold'
  | 'victory_heli'
  | 'defeat';

export interface ResourceCounts {
  coal: number;
  wood: number;
  food: number;
  meds: number;
  tools: number;
}

export interface LootPoi {
  id: string;
  kind: PoiKind;
  name: string;
  x: number;
  y: number;
  radius: number;
  resource: ResourceId;
  yieldPerCharge: number;
  bonusDrops?: ResourceId[];
  charges: number;
  maxCharges: number;
  gatherTime: number;
  respawnTimer: number;
  tier: 1 | 2 | 3; // distance risk tier
}

export interface WorldObstacle {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'building' | 'car' | 'pine' | 'lamp';
  color?: string;
  roofColor?: string;
  label?: string;
}

export interface Footprint {
  x: number;
  y: number;
  angle: number;
  life: number;
  maxLife: number;
  side: -1 | 1;
}

export interface FlyingLoot {
  id: number;
  resource: ResourceId;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  t: number;
  duration: number;
  space: 'world' | 'screen';
}

export interface DayPlayer {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number;
  stridePhase: number;
  footstepAccum: number;
  bodyTemp: number; // 0..100 (100 = 37.0°C, 0 = 28.0°C hypothermia collapse)
  backpack: ResourceId[];
  maxBackpack: number;
  gatherTargetId: string | null;
  gatherProgress: number; // 0..1
  inSafeZone: boolean;
  doorOpenTimer: number;
  shiverPhase: number;
}

export interface JoystickState {
  active: boolean;
  pointerId: number | null;
  originX: number;
  originY: number;
  curX: number;
  curY: number;
  dx: number;
  dy: number;
}

export interface DayWorldState {
  width: number;
  height: number;
  cameraX: number;
  cameraY: number;
  shelterX: number;
  shelterY: number;
  doorX: number;
  doorY: number;
  safeRadius: number;
  player: DayPlayer;
  pois: LootPoi[];
  obstacles: WorldObstacle[];
  footprints: Footprint[];
  flyingLoot: FlyingLoot[];
  moveTarget: { x: number; y: number; pulse: number } | null;
  joystick: JoystickState;
  depositFlashTimer: number;
  screenFrost: number; // 0..1
}

export interface WindowBreach {
  id: 'left_win' | 'right_win';
  x: number;
  y: number;
  w: number;
  h: number;
  broken: boolean;
  damage: number; // 0..100 (0 = intact, >0 = leaking cold)
  hitsNeeded: number;
  hitsDone: number;
  hammerAnim: number; // 0..1 decay
  crackSeed: number;
}

export interface ShelterSurvivor {
  id: string;
  name: string;
  coatColor: string;
  scarfColor: string;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  facing: -1 | 1;
  walkPhase: number;
  health: number; // 0..100
  hunger: number; // 0..100 (100 = full, <42 = hungry bubble)
  warmth: number; // 0..100
  sick: boolean;
  coughTimer: number;
  happyTimer: number;
  shiverPhase: number;
  idleTimer: number;
  bubble: 'food' | 'meds' | 'cold' | null;
}

export interface KnockOffer {
  id: string;
  giveRes: ResourceId;
  giveQty: number;
  getRes: ResourceId;
  getQty: number;
  bonusRes?: ResourceId;
  bonusQty?: number;
  timer: number;
  maxTimer: number;
}

export interface ShelterParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  kind: 'woodchip' | 'spark' | 'heart' | 'mist' | 'smoke' | 'ring' | 'snow' | 'flare';
}

export interface FloatingPop {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  scale?: number;
}

export interface DragItemState {
  active: boolean;
  pointerId: number | null;
  resource: ResourceId | null;
  x: number; // logical canvas x
  y: number; // logical canvas y
  hoverTarget: 'stove' | 'left_win' | 'right_win' | string | null;
}

export interface NightShelterState {
  indoorTemp: number; // -25..30 °C
  fireHeat: number; // 0..100
  coalBurstTimer: number; // 0..1.5s flame & light expansion burst
  bellowsCooldown: number; // seconds remaining
  bellowsAnim: number; // 0..1
  bellowsBoostTimer: number; // extra heat output duration
  breaches: WindowBreach[];
  survivors: ShelterSurvivor[];
  upgrades: Record<FacilityId, 1 | 2 | 3>;
  selectedFacility: FacilityId | null;
  knockOffer: KnockOffer | null;
  knockSpawnedTonight: boolean;
  nextWaveTimer: number;
  wavesTriggered: number;
  stormGust: number; // 0..1
  freezeDangerTimer: number; // seconds indoorTemp <= 0
  screenFrost: number; // 0..1
  screenShake: number; // 0..1
  drag: DragItemState;
  particles: ShelterParticle[];
  pops: FloatingPop[];
}

export interface GameStats {
  coalBurned: number;
  woodUsed: number;
  foodFed: number;
  medsUsed: number;
  lootCollected: number;
  upgradesBuilt: number;
  breachesRepaired: number;
  tradesDone: number;
  lowestOutdoorTemp: number;
  lowestIndoorTemp: number;
}

export interface GameState {
  phase: Phase;
  day: 1 | 2 | 3;
  totalHours: number; // 0..72
  phaseElapsed: number;
  phaseDuration: number;
  outdoorTemp: number; // -25, -55, -85
  resources: ResourceCounts;
  dayWorld: DayWorldState;
  night: NightShelterState;
  failReason: FailReason | null;
  failDetail: string;
  rescueTimer: number; // animation clock during VICTORY
  transitionBanner: { text: string; sub: string; timer: number } | null;
  muted: boolean;
  stats: GameStats;
}
