export type ScrewColor = 'red' | 'amber' | 'cyan' | 'purple' | 'emerald' | 'coral';

export type ScrewKind = 'normal' | 'frozen' | 'bomb';

export type PlateMaterial = 'acrylic' | 'steel';

export type PlateShape = 'rect' | 'bar' | 'lshape' | 'shield' | 'hex' | 'cross';

export type PowerupType = 'extraDock' | 'hammer' | 'undo';

export type GameMode = 'campaign' | 'daily';

export type GamePhase = 'title' | 'playing' | 'won' | 'lost';

export interface Vec2 {
  x: number;
  y: number;
}

/**
 * Logical canvas coordinate layout (450 x 800 portrait).
 * All level designs & renderer positions use this unified coordinate system.
 */
export const CANVAS_WIDTH = 450;
export const CANVAS_HEIGHT = 800;

export const LAYOUT = {
  /** Top HUD occupies y: 0..54 (HTML overlay) */
  boxesY: 127,
  boxWidth: 156,
  boxHeight: 66,
  boxSlots: 3,
  activeBoxCount: 2,
  dockY: 208,
  dockHeight: 54,
  boardX: 20,
  boardY: 252,
  boardWidth: 410,
  boardHeight: 452,
  /** Bottom powerup bar occupies y: 716..800 (HTML overlay) */
} as const;

export interface ScrewSpec {
  id: string;
  color: ScrewColor;
  /** Logical canvas coordinates (inside board area: x in [52..398], y in [286..674]) */
  x: number;
  y: number;
  /** Z-layer of the screw itself (higher = pinned on upper plates) */
  layer: number;
  /** Optional kind: normal, frozen (cracks on box clear or plate drop), bomb (countdown moves) */
  kind?: ScrewKind;
  /** Initial countdown moves for bomb rivets (default 6) */
  bombMoves?: number;
  /** Number of ice/shield charges to break before unlocking (default 1 when kind === 'frozen') */
  freezeCount?: number;
  /** Twin-wire linkage pair ID; both paired screws must be exposed simultaneously to unscrew */
  pairId?: string;
  /** IDs of plates this screw pins to the backboard */
  plateIds: string[];
}

export interface PlateSpec {
  id: string;
  /** Visual tint color of the acrylic plate, or steel dark tint */
  tint: ScrewColor | 'steel';
  material: PlateMaterial;
  shape: PlateShape;
  /** Center position in logical canvas coordinates */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Initial rotation in radians */
  angle?: number;
  /** Z-order layer (higher renders on top and occludes lower screws) */
  zLayer: number;
  /** Custom polygon vertices relative to (0,0) center in logical px, if omitted generated from shape/width/height */
  vertices?: Vec2[];
}

export interface LevelSpec {
  id: number;
  name: string;
  tag: string;
  hint?: string;
  theme: 'walnut' | 'carbon';
  /** Preferred initial box color order (auto-completed from remaining colors) */
  boxOrder: ScrewColor[];
  plates: PlateSpec[];
  screws: ScrewSpec[];
  /** Seed used if procedurally generated */
  seed?: number;
}

export interface RuntimeScrew {
  id: string;
  color: ScrewColor;
  x: number;
  y: number;
  layer: number;
  kind: ScrewKind;
  /** True while still encased in ice/shield (cannot be tapped directly until freezeCount === 0) */
  isFrozen: boolean;
  /** Remaining box-clears or plate-drops needed to break ice shield */
  freezeCount: number;
  /** Remaining moves before bomb explodes (only when kind === 'bomb' and still on board) */
  bombCountdown: number;
  /** Max bomb countdown for progress display */
  bombMax: number;
  /** Optional twin-wire pair ID (cleared once severed) */
  pairId: string | null;
  /** True when twin-wire partner is still on board and blocked (occluded or frozen) */
  wireLocked: boolean;
  /** Attached plate IDs still pinned by this screw */
  plateIds: string[];
  /** Current lifecycle status */
  status: 'board' | 'flying' | 'box' | 'dock' | 'cleared';
  /** Whether currently occluded by a higher-layer attached plate */
  occluded: boolean;
  /** IDs of higher-layer plates currently occluding this screw */
  blockingPlateIds: string[];
  /** Brief wobble timer when tapped while blocked */
  shakeTimer: number;
  /** Ice crack / defuse / unlock visual flash (0..1) */
  thawFlash: number;
  /** Golden unlock ring flash when upper plate moves off this screw (0..1) */
  unlockFlash: number;
  /** Electric wire flash timer when tapped while wire-locked (0..1) */
  wireFlash: number;
  /** Hex/cross head rotation angle for unscrew spin */
  headAngle: number;
}

export interface RuntimePlate {
  id: string;
  tint: ScrewColor | 'steel';
  material: PlateMaterial;
  shape: PlateShape;
  zLayer: number;
  width: number;
  height: number;
  /** Local polygon vertices around centroid */
  localVertices: Vec2[];
  /** Local bolt hole positions relative to body center */
  localHoles: Vec2[];
  /** World transform updated from Matter.js every frame */
  x: number;
  y: number;
  angle: number;
  /** World vertices updated from Matter.js */
  worldVertices: Vec2[];
  /** Remaining active screw IDs pinning this plate */
  screwIds: string[];
  /** Status of plate in physics world */
  status: 'pinned' | 'swinging' | 'falling' | 'gone';
  /** Time since detached (for trail/fade effects) */
  fallAge: number;
  /** Glow intensity on smash/impact */
  impactFlash: number;
  /** Bright rim highlight timer when player taps an occluded screw beneath this plate (0..1) */
  highlightFlash: number;
  /** Micro-shake timer when blocking a tapped screw (seconds) */
  highlightShake: number;
  /** Remaining pivot screw ID when swinging on a single pin */
  pivotScrewId: string | null;
  /** Deterministic equilibrium angle for single-pin gravity swing */
  targetSwingAngle: number | null;
}

export interface WireLinkVisual {
  pairId: string;
  fromScrewId: string;
  toScrewId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** True when both paired screws are simultaneously exposed and clickable */
  ready: boolean;
  /** Flash intensity when tapped while locked */
  flash: number;
}

export interface ElectricArcEffect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  age: number;
  duration: number;
  color: string;
}

export interface CollectorBox {
  id: string;
  color: ScrewColor;
  /** Filled screw colors / IDs (length 0..3) */
  filled: number;
  /** Reserved slots (including screws currently in flight to this box) */
  reserved: number;
  /** Visual slot index (0 = left, 1 = right) */
  slotIndex: number;
  /** Closing & flying-out animation state */
  state: 'active' | 'closing' | 'entering';
  /** Animation progress 0..1 */
  animProgress: number;
}

export interface DockSlot {
  index: number;
  screwId: string | null;
  color: ScrewColor | null;
  /** Whether a screw is currently in flight targeting this dock slot */
  reserved: boolean;
}

export interface FlyingScrew {
  id: string;
  screwId: string;
  color: ScrewColor;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  /** Control point for parabolic arc */
  ctrlX: number;
  ctrlY: number;
  progress: number;
  duration: number;
  targetType: 'box' | 'dock' | 'blast';
  targetIndex: number;
  boxId?: string;
  spinSpeed: number;
  angle: number;
}

export interface FloatingCallout {
  id: number;
  text: string;
  x: number;
  y: number;
  color: string;
  scale: number;
  age: number;
  duration: number;
}

export interface ShockwaveRing {
  x: number;
  y: number;
  color: string;
  radius: number;
  maxRadius: number;
  age: number;
  duration: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  rotation: number;
  vRot: number;
  age: number;
  life: number;
  gravity: number;
  kind: 'shard' | 'spark' | 'confetti' | 'dust' | 'ice';
}

export interface PowerupInventory {
  extraDock: number;
  hammer: number;
  undo: number;
}

export interface PersistedProgress {
  highestClearedLevel: number;
  currentStreak: number;
  bestStreak: number;
  dailyDate: string;
  dailyRound: number;
  dailyBestRound: number;
  muted: boolean;
  totalScore: number;
}

export interface GameSnapshot {
  phase: GamePhase;
  mode: GameMode;
  levelId: number;
  levelName: string;
  levelTag: string;
  hint?: string;
  theme: 'walnut' | 'carbon';
  score: number;
  combo: number;
  movesCount: number;
  defusedBombs: number;
  dominoChains: number;
  boxesCleared: number;
  boxesTotal: number;
  remainingScrews: number;
  activeBoxes: CollectorBox[];
  boxQueue: ScrewColor[];
  dockSlots: DockSlot[];
  plates: RuntimePlate[];
  screws: RuntimeScrew[];
  wires: WireLinkVisual[];
  electricArcs: ElectricArcEffect[];
  flyingScrews: FlyingScrew[];
  powerups: PowerupInventory;
  hammerArmed: boolean;
  hintScrewId: string | null;
  hintMessage: string | null;
  loseReason: 'dock_full' | 'bomb_exploded' | 'deadlock' | null;
  progress: PersistedProgress;
  /** Juice effects */
  hitstopTimer: number;
  shakeIntensity: number;
  flashAlpha: number;
  flashColor: string;
  callouts: FloatingCallout[];
  shockwaves: ShockwaveRing[];
  time: number;
}

export type GameEventType =
  | 'screw_unscrew'
  | 'screw_unlock'
  | 'screw_land_box'
  | 'screw_land_dock'
  | 'box_clear'
  | 'plate_swing'
  | 'plate_drop'
  | 'ice_shatter'
  | 'bomb_defuse'
  | 'bomb_chain'
  | 'bomb_tick'
  | 'wire_sever'
  | 'wire_blocked'
  | 'dock_warning'
  | 'blocked_tap'
  | 'hint_shown'
  | 'powerup_used'
  | 'level_win'
  | 'level_lose';

export interface GameEvent {
  type: GameEventType;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  color?: ScrewColor;
  combo?: number;
  heavy?: boolean;
  slotIndex?: number;
  reason?: 'dock_full' | 'bomb_exploded' | 'deadlock';
  label?: string;
  countdown?: number;
  urgent?: boolean;
}
