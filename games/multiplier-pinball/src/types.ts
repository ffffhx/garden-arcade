// Shared canonical types, layout constants, and balance config for
// 《弹球印钞机：倍率弹珠台》 (Multiplier Pinball)

export const LOGICAL_W = 450;
export const LOGICAL_H = 800;

// Playfield geometry inside the 450x800 logical canvas
export const FIELD_LEFT = 14;
export const FIELD_RIGHT = 436;
export const FIELD_TOP = 92;
export const FIELD_BOTTOM = 724;
export const FIELD_W = FIELD_RIGHT - FIELD_LEFT; // 422
export const FIELD_H = FIELD_BOTTOM - FIELD_TOP; // 632

// Brick grid layout (7 columns, 6 safe rows; row 6 breaches DANGER_LINE_Y)
export const GRID_COLS = 7;
export const GRID_PAD_X = 6;
export const GRID_GAP = 7;
export const CELL_W = (FIELD_W - GRID_PAD_X * 2 - GRID_GAP * (GRID_COLS - 1)) / GRID_COLS; // ~52.57
export const CELL_H = 62;
export const GRID_ROW_STEP = CELL_H + GRID_GAP; // 69
export const GRID_TOP_Y = FIELD_TOP + 12; // 104
export const DANGER_BREACH_ROW = 6; // rows 0..5 safe; row 6 bottom (104 + 6*69 + 62 = 580) breaches line
export const DANGER_LINE_Y = 578; // bricks touching/crossing >= this Y trigger immediate game over
export const LAUNCHER_Y = 698;
export const LAUNCHER_MIN_X = FIELD_LEFT + 34;
export const LAUNCHER_MAX_X = FIELD_RIGHT - 34;

// Gadget drag bounds (player can place contraptions cleanly in the active arena above danger line)
export const GADGET_MIN_X = FIELD_LEFT + 38;
export const GADGET_MAX_X = FIELD_RIGHT - 38;
export const GADGET_MIN_Y = FIELD_TOP + 92;
export const GADGET_MAX_Y = DANGER_LINE_Y - 22;

export const BALL_RADIUS = 5.4;
export const BASE_BALL_SPEED = 590; // px/s
export const GRAVITY_Y = 145; // subtle pinball gravity for natural arc & perpetual loops
export const HARD_BALL_CAP = 300;
export const MAX_SIM_DT = 1 / 30;

export type BrickKind =
  | 'rect'
  | 'tri_tl'
  | 'tri_tr'
  | 'tri_bl'
  | 'tri_br'
  | 'armor'
  | 'vault';

export interface Brick {
  id: number;
  col: number;
  row: number; // integer row index (0 = top spawn row, advances +1 each wave)
  spanCols: number; // 1 for standard, 2 for vault mega-brick
  x: number;
  y: number;
  w: number;
  h: number;
  kind: BrickKind;
  hp: number;
  maxHp: number;
  shield: number; // energy shield hits to crack before HP takes damage
  maxShield: number;
  armorReduce: number; // flat damage reduction for 'armor' bricks (e.g. 1..3)
  cashValue: number;
  flashTimer: number; // 0..1 white hit flash
  shakeX: number;
  shakeY: number;
  spawnAnim: number; // 0..1 pop-in
  /** Visual target y for smooth row descent */
  targetY: number;
}

export type GadgetKind =
  | 'gate_x2'
  | 'gate_x3'
  | 'turbo'
  | 'prism'
  | 'bumper'
  | 'bomb'
  | 'magnet';

export interface Gadget {
  id: number;
  kind: GadgetKind;
  x: number;
  y: number;
  angle: number; // radians; gates & turbo can be rotated by tapping
  radius: number; // used for circular gadgets (prism, bumper, bomb, magnet)
  halfW: number; // used for bar gadgets (gate_x2, gate_x3, turbo)
  halfH: number;
  /** Splits remaining this wave (for gate_x2, gate_x3, prism) */
  splitsLeft: number;
  splitsMax: number;
  /** Charge progress (for bomb: triggers every 4 hits) */
  charge: number;
  chargeMax: number;
  /** Visual pulse 0..1 when triggered */
  pulse: number;
  /** Total triggers this wave */
  waveHits: number;
  /** Level / tier if stacked */
  level: number;
}

export interface BallTrailPoint {
  x: number;
  y: number;
}

export interface Ball {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  pierceLeft: number;
  isLaser: boolean;
  isOverdrive: boolean; // boosted by turbo or maxed gate
  overdriveTimer: number;
  shieldBounce: number; // extra floor bounce granted by magnet ring
  age: number;
  /** Cooldown map per gadget id so a ball cannot re-trigger same gate every frame */
  gadgetCooldowns: Map<number, number>;
  /** Trail ring buffer */
  trail: BallTrailPoint[];
  hue: number; // 185 cyan, 320 magenta, 45 gold, 150 emerald
  alive: boolean;
}

export type CardId =
  | 'gadget_gate_x2'
  | 'gadget_gate_x3'
  | 'gadget_turbo'
  | 'gadget_prism'
  | 'gadget_bumper'
  | 'gadget_bomb'
  | 'gadget_magnet'
  | 'passive_add_balls'
  | 'passive_pierce_laser'
  | 'passive_crit_double'
  | 'passive_combo_airstrike'
  | 'passive_gate_cap_up'
  | 'passive_damage_up'
  | 'passive_fever_boost';

export type CardRarity = 'common' | 'rare' | 'epic';

export interface DraftCard {
  id: CardId;
  category: 'gadget' | 'passive';
  gadgetKind?: GadgetKind;
  title: string;
  badge: string;
  desc: string;
  rarity: CardRarity;
  accent: string;
  icon: string;
}

export interface RunPassives {
  bonusBalls: number;
  bonusDamage: number;
  laserChance: number; // 0..0.75
  laserPierce: number; // default 2
  critChance: number; // 0..0.85
  critMult: number; // default 2.2
  airstrikeLevel: number; // 0 = off, >=1 triggers every 60 combo
  gateCapBonus: number; // extra splits per wave per gate
  maxBallsBonus: number; // added to active ball cap up to HARD_BALL_CAP
  feverBoostLevel: number; // boosts fever multiplier & lowers threshold
}

export interface MetaUpgrades {
  startBalls: number; // 0..8
  baseDamage: number; // 0..8
  splitCap: number; // 0..8
  startGadget: number; // 0..3
}

export interface LeaderboardEntry {
  score: number;
  wave: number;
  maxBalls: number;
  cash: number;
  mode: 'standard' | 'daily';
  seed: string;
  date: string;
  code: string;
}

export interface SaveProfile {
  version: number;
  bankCash: number;
  upgrades: MetaUpgrades;
  bestScore: number;
  bestWave: number;
  bestMaxBalls: number;
  dailyBest: Record<string, { score: number; wave: number; maxBalls: number; code: string }>;
  history: LeaderboardEntry[];
  muted: boolean;
  totalRuns: number;
}

export type GamePhase =
  | 'title'
  | 'aiming'
  | 'firing'
  | 'draft'
  | 'gameover';

export type SimEventType =
  | 'brick_hit'
  | 'brick_break'
  | 'gate_split'
  | 'gate_overdrive'
  | 'prism_split'
  | 'bumper_hit'
  | 'turbo_boost'
  | 'bomb_explode'
  | 'magnet_curve'
  | 'airstrike'
  | 'fever_start'
  | 'wave_clear'
  | 'ball_launch'
  | 'crit_hit'
  | 'vault_break'
  | 'shield_bounce'
  | 'shield_crack'
  | 'danger_warning'
  | 'danger_breach';

export interface SimEvent {
  type: SimEventType;
  x: number;
  y: number;
  value?: number;
  combo?: number;
  color?: string;
  radius?: number;
  text?: string;
  activeBalls?: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  shape: 'square' | 'spark' | 'ring' | 'bill';
  rotation: number;
  vRot: number;
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

export interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  alpha: number;
  lineWidth: number;
}

export interface AirstrikeBeam {
  x: number;
  width: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface AimPreview {
  points: Array<{ x: number; y: number }>;
  hitNormal?: { x: number; y: number };
  targetGateId?: number;
}

export interface BalanceConfig {
  baseStartBalls: number;
  baseBallDamage: number;
  baseActiveBallCap: number;
  gateX2BaseSplits: number;
  gateX3BaseSplits: number;
  prismBaseSplits: number;
  feverBallThreshold: number;
  feverComboThreshold: number;
  feverBaseMultiplier: number;
  /** Wave HP growth function parameters */
  waveHpBase: number;
  waveHpLinear: number;
  waveHpExpBase: number;
  waveHpExpStart: number;
  waveHpQuad: number;
}

export const DEFAULT_BALANCE: BalanceConfig = {
  baseStartBalls: 8,
  baseBallDamage: 1,
  baseActiveBallCap: 220,
  gateX2BaseSplits: 7,
  gateX3BaseSplits: 10,
  prismBaseSplits: 7,
  feverBallThreshold: 45,
  feverComboThreshold: 38,
  feverBaseMultiplier: 2.5,
  waveHpBase: 4,
  waveHpLinear: 14,
  waveHpQuad: 3.0,
  waveHpExpBase: 1.32,
  waveHpExpStart: 12
};

export interface GameSnapshot {
  phase: GamePhase;
  mode: 'standard' | 'daily';
  seed: string;
  wave: number;
  score: number;
  runCash: number;
  combo: number;
  maxCombo: number;
  activeBalls: number;
  queuedBalls: number;
  totalLaunchBalls: number;
  peakBalls: number;
  peakBallsWave: number;
  maxBallsCap: number;
  feverActive: boolean;
  feverMultiplier: number;
  feverProgress: number; // 0..1
  speedMult: 1 | 2 | 4;
  launcherX: number;
  bricksCount: number;
  gadgetsCount: number;
  dangerProximity: number; // 0..1 how close lowest brick is to danger line
  dangerRowsLeft: number | null; // integer rows remaining before breaching DANGER_LINE_Y
  dangerLevel: 0 | 1 | 2 | 3; // 0=safe, 1=2 rows left, 2=1 row left, 3=breached
  airstrikeCharge: number; // 0..1
  airstrikeEnabled: boolean;
  draftCards: DraftCard[];
  passives: RunPassives;
  shareCode: string;
  hasFiredOnce: boolean;
  placedFirstGadget: boolean;
}
