export type GameMode = 'title' | 'playing' | 'victory' | 'defeat';

export type GateOp = 'add' | 'mul' | 'sub' | 'div' | 'rapid';

export interface GateSpec {
  id: string;
  lane: 'left' | 'right';
  x: number;
  width: number;
  z: number;
  op: GateOp;
  value: number;
  positive: boolean;
  label: string;
  rowId: number;
}

export interface GateRuntime extends GateSpec {
  triggered: boolean;
  shatterTimer: number;
}

export type ObstacleKind = 'barrel' | 'shieldWall' | 'eliteSquad';

export interface ObstacleSpec {
  id: string;
  kind: ObstacleKind;
  x: number;
  z: number;
  width: number;
  hp: number;
  shield: number;
  rewardSquad: number;
  damageOnCollide: number;
}

export interface ObstacleRuntime extends ObstacleSpec {
  maxHp: number;
  maxShield: number;
  destroyed: boolean;
  hitFlash: number;
  passed: boolean;
}

export interface BossSpec {
  name: string;
  title: string;
  z: number;
  maxShield: number;
  maxHp: number;
  approachSpeed: number;
  shieldRegenRate: number;
  primaryColor: number;
  accentColor: number;
}

export interface BossRuntime extends BossSpec {
  shield: number;
  hp: number;
  currentZ: number;
  engaged: boolean;
  defeated: boolean;
  hitFlash: number;
  shieldFlash: number;
  staggerTimer: number;
  fireCooldown: number;
}

export interface LevelTheme {
  zoneName: string;
  skyTop: number;
  fogColor: number;
  gridColor: number;
  railColor: number;
  ambientColor: number;
}

export interface LevelConfig {
  level: number;
  length: number;
  runSpeed: number;
  startSquad: number;
  theme: LevelTheme;
  gates: GateSpec[];
  obstacles: ObstacleSpec[];
  boss: BossSpec;
}

export interface BulletEntity {
  id: number;
  x: number;
  y: number;
  z: number;
  vz: number;
  damage: number;
  color: number;
  alive: boolean;
}

export interface EnemyShotEntity {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  damage: number;
  alive: boolean;
}

export interface BeamVisual {
  x: number;
  zStart: number;
  zEnd: number;
  power: number;
  timer: number;
  maxTimer: number;
}

export interface SimEvent {
  type:
    | 'gate_good'
    | 'gate_bad'
    | 'dual_gate'
    | 'rapid_boost'
    | 'railgun'
    | 'gunshot'
    | 'obstacle_destroy'
    | 'obstacle_collide'
    | 'shield_hit'
    | 'shield_break'
    | 'boss_engaged'
    | 'boss_hit'
    | 'boss_defeated'
    | 'squad_damage'
    | 'defeat';
  x?: number;
  z?: number;
  value?: number;
  text?: string;
  color?: number;
}

export interface RunMetrics {
  level: number;
  score: number;
  peakSquad: number;
  beamsFired: number;
  dualGatesHit: number;
  gatesHit: number;
  obstaclesDestroyed: number;
  bossDefeated: boolean;
  failReason: '' | 'squad_wiped' | 'boss_breach';
}

export interface MagnetRushStats {
  highestLevel: number;
  clearedLevel: number;
  bestScore: number;
  maxSquad: number;
  plays: number;
  updatedAt: string;
}

export interface InputState {
  targetX: number;
  holdingSpread: boolean;
}
