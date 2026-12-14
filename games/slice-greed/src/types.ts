export interface Vec2 {
  x: number;
  y: number;
}

export type BallKind = 'energy' | 'sawblade' | 'splitter' | 'seeker';

export interface Ball {
  id: number;
  kind: BallKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  baseSpeed: number;
  angle: number;
  spinSpeed: number;
  hasSplit: boolean;
  isChild: boolean;
  trail: Vec2[];
  pulsePhase: number;
  magnetActive: boolean;
}

export type PickupKind = 'slow' | 'shield';

export interface Pickup {
  id: number;
  kind: PickupKind;
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
  phase: number;
}

export interface GoldVault {
  id: number;
  x: number;
  y: number;
  radius: number;
  reward: number;
  life: number;
  maxLife: number;
  phase: number;
}

export interface Shard {
  vertices: Vec2[]; // local coords around (x, y)
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  vAngle: number;
  life: number;
  maxLife: number;
  golden: boolean;
  tint: string;
}

export interface CoinParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetX: number;
  targetY: number;
  life: number;
  maxLife: number;
  size: number;
  golden: boolean;
  phase: number;
}

export interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

export interface SlashTrail {
  a: Vec2;
  b: Vec2;
  life: number;
  maxLife: number;
  golden: boolean;
  width: number;
}

export interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface FloatingText {
  text: string;
  subtext?: string;
  x: number;
  y: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  scale: number;
}

export interface ActiveCut {
  pointerId: number;
  start: Vec2;
  current: Vec2;
  entered: boolean;
  entryPt: Vec2 | null;
  tipPt: Vec2 | null;
  previewExit: Vec2 | null;
  minSurfaceDist: number;
  nearestBallId: number | null;
  grazing: boolean;
  startedInside: boolean;
}

export interface BallSpec {
  kind: BallKind;
  speed: number;
  radius: number;
}

export interface LevelConfig {
  level: number;
  name: string;
  targetPct: number; // 0.75 .. 0.90
  balls: BallSpec[];
  goldVaultInterval: number; // 0 if disabled
  pickupInterval: number; // 0 if disabled
  hint: string;
}

export type GameMode = 'campaign' | 'endless';
export type GamePhase = 'title' | 'playing' | 'level_clear' | 'game_over';

export interface SliceGreedStats {
  bestScore: number;
  bestLevel: number;
  maxCombo: number;
  goldenSlices: number;
  totalPlays: number;
  updatedAt: number;
}

export interface SliceResult {
  success: boolean;
  severed: boolean;
  golden: boolean;
  cutAreaPct: number;
  totalCutPct: number;
  minSurfaceDist: number;
  scoreGained: number;
  crushedBalls: number;
}

export const LOGICAL_W = 450;
export const LOGICAL_H = 800;

export const ARENA_RECT = {
  left: 24,
  top: 118,
  right: 426,
  bottom: 702,
} as const;

export const ARENA_W = ARENA_RECT.right - ARENA_RECT.left; // 402
export const ARENA_H = ARENA_RECT.bottom - ARENA_RECT.top; // 584
export const ARENA_INITIAL_AREA = ARENA_W * ARENA_H;

export const GRAZE_THRESHOLD_PX = 15;
export const BULLET_TIME_DURATION = 0.25;
export const BULLET_TIME_SCALE = 0.22;
export const HIT_STOP_GOLDEN = 0.048;
export const HIT_STOP_NORMAL = 0.018;
export const MAX_SHIELDS = 3;
