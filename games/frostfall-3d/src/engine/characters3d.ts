import * as THREE from 'three';
import {
  BUNKER_BOUNDS,
  FLARE_SPEC,
  FOOTPRINT_WARMTH_SPEC,
  RESCUABLE_SURVIVOR_BLUEPRINTS,
  RESCUE_LANDING,
  RESOURCE_META,
  SURVIVOR_BLUEPRINTS,
} from '../config';
import { sampleSnowHeight } from './world3d';
import type {
  DistressSurvivorState,
  GameEvent,
  GameStateSnapshot,
  InteractableHit,
  ResourceType,
  SurvivorJob,
  SurvivorState,
} from '../types';

type BadgeKey =
  | 'food'
  | 'sick'
  | 'cold'
  | 'happy'
  | 'job_stoke'
  | 'job_repair'
  | 'job_cook'
  | 'job_patrol'
  | 'job_rest'
  | 'sos'
  | 'follow'
  | 'rescue_heli'
  | 'rescue_cheer'
  | 'dog_paw'
  | 'dog_bark'
  | 'dog_heart'
  | 'dog_sniff';

type ToolKind = 'shovel' | 'hammer' | 'ladle' | 'lantern' | null;

interface BoxPartSpec {
  pos: [number, number, number];
  scale: [number, number, number];
  rot?: [number, number, number];
  color: number;
}

interface BreathPuff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  windFactor: number;
  curlPhase: number;
  life: number;
  maxLife: number;
  baseScale: number;
  expandScale: number;
  peakOpacity: number;
  isBreath: boolean;
}

interface SparkleParticle {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

interface HumanoidRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  torsoPivot: THREE.Group;
  headPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
}

interface NpcPartBinding {
  pivot: THREE.Object3D;
  localMat: THREE.Matrix4;
  instanceIndex: number;
}

interface PooledNpcRig extends HumanoidRig {
  toolPivot: THREE.Group;
  parts: NpcPartBinding[];
  toolStartIndex: number;
  glowSlotIndex: number;
  lastTool: ToolKind;
  wasVisible: boolean;
  smoothedFacing: number;
  hasInitTransform: boolean;
}

interface SurvivorRig extends PooledNpcRig {
  id: string;
  phaseOffset: number;
  upperBunk: boolean;
  bedX: number;
  bedZ: number;
  badgeSprite: THREE.Sprite;
  badgeMat: THREE.SpriteMaterial;
  activeBadge: BadgeKey | null;
  coughTimer: number;
  breathTimer: number;
  hitbox: THREE.Mesh;
}

interface DistressRig extends PooledNpcRig {
  id: string;
  phaseOffset: number;
  badgeSprite: THREE.Sprite;
  badgeMat: THREE.SpriteMaterial;
  activeBadge: BadgeKey | null;
  breathTimer: number;
  hitbox: THREE.Mesh;
}

interface ToolPartBaked {
  localMat: THREE.Matrix4;
  color: number;
}

interface HuskyRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  tailPivot: THREE.Group;
  scarfTailPivot: THREE.Group;
  flPivot: THREE.Group;
  frPivot: THREE.Group;
  blPivot: THREE.Group;
  brPivot: THREE.Group;
}

const BREATH_POOL_SIZE = 64;
const SPARKLE_POOL_SIZE = 64;
const CARGO_CAPACITY = 8;
const SLED_CARGO_CAPACITY = 9;
const TOOL_SLOTS_PER_NPC = 4;
const MAX_NPC_SLOTS = 6; // 4 bunker survivors + 2 outdoor distress/escort figures

// Semi-circle victory celebration slots right beside the landed chopper's open cabin doorway in the searchlight
const BOARDED_CHEER_SLOTS: readonly [number, number][] = [
  [-1.55, 1.05],
  [-0.85, 1.65],
  [0.15, 1.8],
  [-2.05, 0.15],
];

const BREATH_BILLBOARD_VERT = /* glsl */ `
attribute float aOpacity;
varying vec2 vUv;
varying float vOpacity;
void main() {
  vUv = uv;
  vOpacity = aOpacity;
  vec3 center = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float scale = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
  vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
  mvCenter.xy += position.xy * scale;
  gl_Position = projectionMatrix * mvCenter;
}
`;

const BREATH_BILLBOARD_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uColor;
varying vec2 vUv;
varying float vOpacity;
void main() {
  if (vOpacity <= 0.004) discard;
  vec4 tex = texture2D(uMap, vUv);
  float a = tex.a * vOpacity;
  if (a <= 0.004) discard;
  gl_FragColor = vec4(uColor * tex.rgb, a);
}
`;

const DOG_GUARD_RING_VERT = /* glsl */ `
varying vec2 vLocalXZ;
void main() {
  vLocalXZ = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const DOG_GUARD_RING_FRAG = /* glsl */ `
uniform float uTime;
uniform float uBarkPulse;
uniform float uJoyPulse;
uniform float uSniffPulse;
uniform float uOuterRadius;
varying vec2 vLocalXZ;
void main() {
  float r = length(vLocalXZ) / max(0.001, uOuterRadius);
  if (r > 1.0 || r < 0.14) discard;
  float ang = atan(vLocalXZ.y, vLocalXZ.x);

  // Subtle loyal warm-cyan outer halo ring
  float subtleRim = exp(-pow((r - 0.54) / 0.065, 2.0));
  float dash = 0.62 + 0.38 * sin(ang * 10.0 - uTime * 2.8);
  float baseAlpha = subtleRim * dash * (0.28 + 0.10 * sin(uTime * 3.4));

  // Expanding shockwave pulse when barking at frost wolves
  float waveR = 0.28 + fract(uTime * 1.45) * 0.70;
  float shockRing = exp(-pow((r - waveR) / 0.075, 2.0)) * (1.0 - smoothstep(0.65, 1.0, waveR));
  float outerShock = exp(-pow((r - 0.88) / 0.055, 2.0)) * (0.72 + 0.28 * sin(ang * 14.0 + uTime * 6.5));
  float barkBoost = clamp(uBarkPulse, 0.0, 1.0);
  float barkAlpha = (shockRing * 1.15 + outerShock * 0.82) * barkBoost;

  // v8.0 Warm rose-gold pulsing joy ring when petted ('pet_joy')
  float joyBoost = clamp(uJoyPulse, 0.0, 1.0);
  float joyWaveR = 0.22 + fract(uTime * 1.15) * 0.72;
  float joyWave = exp(-pow((r - joyWaveR) / 0.08, 2.0)) * (1.0 - smoothstep(0.68, 1.0, joyWaveR));
  float joyRim = exp(-pow((r - 0.76) / 0.058, 2.0)) * (0.74 + 0.26 * sin(ang * 8.0 + uTime * 4.8));
  float joyCore = (1.0 - smoothstep(0.0, 0.54, r)) * (0.22 + 0.12 * sin(uTime * 7.5));
  float joyAlpha = (joyRim * 0.96 + joyWave * 0.92 + joyCore) * joyBoost;

  // v8.0 Bright golden treasure-sniff aura ring ('sniff_cache')
  float sniffBoost = clamp(uSniffPulse, 0.0, 1.0);
  float sniffWaveR = 0.20 + fract(uTime * 1.35) * 0.76;
  float sniffWave = exp(-pow((r - sniffWaveR) / 0.072, 2.0)) * (1.0 - smoothstep(0.70, 1.0, sniffWaveR));
  float sniffRim = exp(-pow((r - 0.84) / 0.052, 2.0)) * (0.72 + 0.28 * sin(ang * 12.0 - uTime * 5.2));
  float sniffCore = (1.0 - smoothstep(0.0, 0.60, r)) * (0.24 + 0.14 * sin(uTime * 6.8));
  float sniffAlpha = (sniffRim * 1.05 + sniffWave * 0.98 + sniffCore) * sniffBoost;

  float specialBoost = clamp(max(barkBoost, max(joyBoost, sniffBoost)), 0.0, 1.0);
  float alpha = clamp(baseAlpha * (1.0 - specialBoost * 0.55) + barkAlpha + joyAlpha + sniffAlpha, 0.0, 0.95);
  if (alpha < 0.015) discard;

  vec3 loyalCyan = vec3(0.26, 0.84, 0.98);
  vec3 warmFlash = vec3(0.76, 0.97, 1.0);
  vec3 col = mix(loyalCyan, warmFlash, clamp(shockRing * barkBoost * 0.85, 0.0, 1.0));

  vec3 roseGold = mix(vec3(1.0, 0.44, 0.62), vec3(1.0, 0.84, 0.46), clamp(joyWave * 0.72 + 0.28 * (0.5 + 0.5 * sin(ang * 4.0 + uTime * 3.5)), 0.0, 1.0));
  vec3 sniffGold = mix(vec3(1.0, 0.74, 0.12), vec3(1.0, 0.96, 0.56), clamp(sniffWave * 0.75 + sniffRim * 0.35, 0.0, 1.0));

  col = mix(col, roseGold, joyBoost);
  col = mix(col, sniffGold, sniffBoost);
  gl_FragColor = vec4(col * (1.05 + specialBoost * 0.42), alpha);
}
`;

function createSoftPuffTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.45, 'rgba(230,244,255,0.55)');
    grad.addColorStop(1, 'rgba(220,240,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(canvas);
}

function createBadgeTexture(
  emoji: string,
  borderColor: string,
  bgColor: string,
  subLabel?: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);

    ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;

    ctx.fillStyle = bgColor;
    ctx.beginPath();
    ctx.arc(64, 54, 44, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(52, 94);
    ctx.lineTo(64, 114);
    ctx.lineTo(76, 94);
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(64, 54, 42, 0, Math.PI * 2);
    ctx.stroke();

    const compactSub = Boolean(subLabel && subLabel.length > 3);
    ctx.font = subLabel
      ? compactSub
        ? '38px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'
        : '42px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'
      : '52px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, 64, subLabel ? (compactSub ? 42 : 44) : 56);

    if (subLabel) {
      ctx.fillStyle = '#ecfdf5';
      ctx.font = compactSub
        ? 'bold 16px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
        : 'bold 20px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
      ctx.fillText(subLabel, 64, compactSub ? 76 : 78);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function bakeLocalMatrix(spec: BoxPartSpec): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler(spec.rot ? spec.rot[0] : 0, spec.rot ? spec.rot[1] : 0, spec.rot ? spec.rot[2] : 0);
  q.setFromEuler(e);
  m.compose(
    new THREE.Vector3(spec.pos[0], spec.pos[1], spec.pos[2]),
    q,
    new THREE.Vector3(spec.scale[0], spec.scale[1], spec.scale[2]),
  );
  return m;
}

const JOB_BADGE_MAP: Record<SurvivorJob, BadgeKey> = {
  stoke: 'job_stoke',
  repair: 'job_repair',
  cook: 'job_cook',
  patrol: 'job_patrol',
  rest: 'job_rest',
};

const JOB_TOOL_MAP: Record<SurvivorJob, ToolKind> = {
  stoke: 'shovel',
  repair: 'hammer',
  cook: 'ladle',
  patrol: 'lantern',
  rest: null,
};

export class Characters3D {
  readonly interactables: THREE.Object3D[] = [];

  private readonly scene: THREE.Scene;
  private readonly root = new THREE.Group();
  private readonly textures: THREE.Texture[] = [];
  private readonly badgeTextures: Record<BadgeKey, THREE.CanvasTexture>;
  private readonly puffTex: THREE.CanvasTexture;

  // Shared primitive geometries & materials (dramatic geometry & draw call reduction)
  private readonly unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly unitSphereGeo = new THREE.SphereGeometry(0.5, 8, 8);
  private readonly scarfCollarGeo = new THREE.CylinderGeometry(0.23, 0.25, 0.13, 10);
  private readonly hoodFurGeo = new THREE.TorusGeometry(0.22, 0.065, 8, 14);
  private readonly charBatchMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.08,
  });
  private readonly bootMat = new THREE.MeshStandardMaterial({
    color: 0x1a1e24,
    roughness: 0.75,
    metalness: 0.15,
  });
  private readonly hitboxMat = new THREE.MeshBasicMaterial({ visible: false });

  // Reusable scratch objects (zero per-frame allocations)
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly cargoItemsBuffer: ResourceType[] = [];
  private readonly sledCargoBuffer: ResourceType[] = [];
  private readonly activeSurvivorIds = new Set<string>();
  private readonly activeDistressIds = new Set<string>();

  // Hero rig (batched body parts into 1 single heroBatchMesh -> saves 7 draw calls on every frame!)
  private readonly hero: HumanoidRig;
  private readonly heroParts: NpcPartBinding[] = [];
  private heroBatchMesh!: THREE.InstancedMesh;
  private readonly heroToolGroup = new THREE.Group();
  private readonly heroFrozenShell = new THREE.Group();
  private cargoMat!: THREE.MeshStandardMaterial;
  private cargoMesh!: THREE.InstancedMesh;
  private lastCargoSig = '';
  private heroBreathTimer = 0.6;
  private heroSwingPhase = 0;
  private smoothedHeroFacing = 0;
  private hasInitFacing = false;

  // v4.0 Craftable 3D Towed Steampunk Snow Sled (all pre-allocated, 0 draw calls before built!)
  private readonly sledGroup = new THREE.Group();
  private sledRopeMesh!: THREE.InstancedMesh;
  private sledCargoMesh!: THREE.InstancedMesh;
  private lastSledCargoSig = '';
  private smoothedSledX = 0;
  private smoothedSledZ = 0;
  private smoothedSledFacing = 0;
  private hasInitSled = false;

  // Unified pooled InstancedMesh for ALL 6 NPCs (4 bunker survivors + 2 distress/escort + ALL held 3D tools = 1 draw call!)
  private npcBatchMesh!: THREE.InstancedMesh;
  private npcGlowMesh!: THREE.InstancedMesh;
  private readonly toolTemplates: Record<Exclude<ToolKind, null>, ToolPartBaked[]>;
  private readonly lanternGlowLocalMat: THREE.Matrix4;
  private readonly survivors = new Map<string, SurvivorRig>();
  private readonly distressRigs = new Map<string, DistressRig>();

  // v7.0/v8.0 Pre-allocated 3D Articulated Arctic Husky Companion (<= +2 draw calls when active, 0 when inactive!)
  private dogRig!: HuskyRig;
  private readonly dogParts: NpcPartBinding[] = [];
  private dogBatchMesh!: THREE.InstancedMesh;
  private dogGuardRingMesh!: THREE.Mesh;
  private dogGuardRingMat!: THREE.ShaderMaterial;
  private dogBadgeSprite!: THREE.Sprite;
  private dogBadgeMat!: THREE.SpriteMaterial;
  private dogHitbox!: THREE.Mesh;
  private dogActiveBadge: BadgeKey | null = null;
  private smoothedDogX = 0;
  private smoothedDogZ = 0;
  private smoothedDogFacing = 0;
  private hasInitDog = false;
  private lastDogAnimPhase = 0;
  private dogMoveBlend = 0;
  private dogBreathTimer = 0.5;
  private dogJoySpinElapsed = 0;
  private dogJoySparkleTimer = 0;
  private dogSniffPuffTimer = 0;

  // Pre-allocated pooled billboard breath puffs (1 draw call, zero runtime allocations)
  private readonly puffs: BreathPuff[] = [];
  private puffMesh!: THREE.InstancedMesh;
  private puffOpacityAttr!: THREE.InstancedBufferAttribute;
  private puffCursor = 0;
  private reducedMotion = false;
  private prevHeroBreathEligible = false;
  private prevDogBreathEligible = false;
  private huskyBreathActive = false;
  private survivorBreathActive = false;
  private readonly breathDebugScratch = {
    activeBreathPuffs: 0,
    huskyBreathActive: false,
    survivorBreathActive: false,
    reducedMotionDamped: false,
  };

  // Pre-allocated pooled sparkle bursts (1 draw call, zero runtime allocations)
  private readonly sparkles: SparkleParticle[] = [];
  private sparkleMesh!: THREE.InstancedMesh;
  private sparkleCursor = 0;

  private time = 0;
  private lastStateElapsed = -1;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root.name = 'Characters3D';
    this.scene.add(this.root);

    this.puffTex = createSoftPuffTexture();
    // Pre-build ALL overhead badge textures once in constructor (zero per-frame allocations)
    this.badgeTextures = {
      food: createBadgeTexture('🍽️', '#f59e0b', 'rgba(32, 22, 14, 0.92)'),
      sick: createBadgeTexture('🤒', '#ef4444', 'rgba(34, 16, 20, 0.92)'),
      cold: createBadgeTexture('🥶', '#38bdf8', 'rgba(14, 28, 44, 0.92)'),
      happy: createBadgeTexture('✨', '#facc15', 'rgba(34, 28, 12, 0.92)'),
      job_stoke: createBadgeTexture('🔥', '#fb923c', 'rgba(30, 18, 12, 0.88)'),
      job_repair: createBadgeTexture('🔨', '#60a5fa', 'rgba(14, 24, 38, 0.88)'),
      job_cook: createBadgeTexture('🍲', '#34d399', 'rgba(12, 30, 24, 0.88)'),
      job_patrol: createBadgeTexture('🧭', '#facc15', 'rgba(30, 26, 12, 0.88)'),
      job_rest: createBadgeTexture('💤', '#a78bfa', 'rgba(22, 18, 36, 0.88)'),
      sos: createBadgeTexture('🆘', '#ef4444', 'rgba(52, 12, 14, 0.95)'),
      follow: createBadgeTexture('🏃', '#22c55e', 'rgba(12, 34, 22, 0.94)', '跟随'),
      rescue_heli: createBadgeTexture('🚁', '#facc15', 'rgba(30, 24, 10, 0.94)'),
      rescue_cheer: createBadgeTexture('🎉', '#4ade80', 'rgba(12, 34, 22, 0.94)'),
      dog_paw: createBadgeTexture('🐾', '#38bdf8', 'rgba(12, 28, 44, 0.92)'),
      dog_bark: createBadgeTexture('🐾', '#22d3ee', 'rgba(8, 38, 54, 0.96)', '🔊汪!'),
      dog_heart: createBadgeTexture('❤️', '#fb7185', 'rgba(54, 14, 28, 0.96)'),
      dog_sniff: createBadgeTexture('👃', '#facc15', 'rgba(42, 28, 8, 0.96)', '嗅到补给!'),
    };
    this.textures.push(this.puffTex, ...Object.values(this.badgeTextures));

    // Pre-bake compact 3D held job tools (rendered inside the SAME npcBatchMesh -> 0 extra draw calls!)
    this.toolTemplates = {
      shovel: [
        { localMat: bakeLocalMatrix({ pos: [0, 0, 0.24], scale: [0.046, 0.046, 0.72], color: 0x8b5a2b }), color: 0x8b5a2b },
        { localMat: bakeLocalMatrix({ pos: [0, 0, -0.14], scale: [0.13, 0.042, 0.055], color: 0x6b4226 }), color: 0x6b4226 },
        { localMat: bakeLocalMatrix({ pos: [0, -0.02, 0.64], scale: [0.24, 0.036, 0.28], rot: [0.14, 0, 0], color: 0x475569 }), color: 0x475569 },
        { localMat: bakeLocalMatrix({ pos: [0, 0.035, 0.64], scale: [0.15, 0.09, 0.15], color: 0x1e2228 }), color: 0x1e2228 },
      ],
      hammer: [
        { localMat: bakeLocalMatrix({ pos: [0, 0, 0.2], scale: [0.046, 0.046, 0.46], color: 0x9a6534 }), color: 0x9a6534 },
        { localMat: bakeLocalMatrix({ pos: [0, 0.02, 0.42], scale: [0.09, 0.24, 0.11], color: 0x64748b }), color: 0x64748b },
        { localMat: bakeLocalMatrix({ pos: [0, 0, 0.35], scale: [0.065, 0.065, 0.06], color: 0xdca74d }), color: 0xdca74d },
      ],
      ladle: [
        { localMat: bakeLocalMatrix({ pos: [0, 0, 0.26], scale: [0.038, 0.038, 0.56], color: 0xb87b44 }), color: 0xb87b44 },
        { localMat: bakeLocalMatrix({ pos: [0, -0.04, 0.54], scale: [0.14, 0.1, 0.14], color: 0x94a3b8 }), color: 0x94a3b8 },
        { localMat: bakeLocalMatrix({ pos: [0, 0.015, 0.54], scale: [0.1, 0.03, 0.1], color: 0xf59e0b }), color: 0xf59e0b },
      ],
      lantern: [
        { localMat: bakeLocalMatrix({ pos: [0, -0.04, 0.12], scale: [0.04, 0.12, 0.04], color: 0x334155 }), color: 0x334155 },
        { localMat: bakeLocalMatrix({ pos: [0, -0.12, 0.14], scale: [0.17, 0.05, 0.17], color: 0x262930 }), color: 0x262930 },
        { localMat: bakeLocalMatrix({ pos: [0, -0.22, 0.14], scale: [0.12, 0.16, 0.12], color: 0xfde047 }), color: 0xfde047 },
        { localMat: bakeLocalMatrix({ pos: [0, -0.32, 0.14], scale: [0.17, 0.05, 0.17], color: 0x262930 }), color: 0x262930 },
      ],
    };
    this.lanternGlowLocalMat = bakeLocalMatrix({
      pos: [0, -0.22, 0.14],
      scale: [0.135, 0.15, 0.135],
      color: 0xffe066,
    });

    this.hero = this.buildPlayerHero();
    this.root.add(this.hero.root);

    this.buildTowedSled();
    this.buildSledDog();
    this.buildPooledNpcs();
    this.buildVfxPools();
  }

  private createBatchedBoxes(
    specs: BoxPartSpec[],
    parent: THREE.Object3D,
    castShadow = true,
  ): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(this.unitBoxGeo, this.charBatchMat, specs.length);
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      this.dummy.position.set(s.pos[0], s.pos[1], s.pos[2]);
      this.dummy.scale.set(s.scale[0], s.scale[1], s.scale[2]);
      if (s.rot) {
        this.dummy.rotation.set(s.rot[0], s.rot[1], s.rot[2]);
      } else {
        this.dummy.rotation.set(0, 0, 0);
      }
      this.dummy.updateMatrix();
      inst.setMatrixAt(i, this.dummy.matrix);
      this.tmpColor.setHex(s.color);
      inst.setColorAt(i, this.tmpColor);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.castShadow = castShadow;
    inst.frustumCulled = false;
    parent.add(inst);
    return inst;
  }

  private zeroAllInstances(mesh: THREE.InstancedMesh): void {
    this.dummy.position.set(0, -100, 0);
    this.dummy.scale.set(0, 0, 0);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < mesh.count; i++) {
      mesh.setMatrixAt(i, this.dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  private buildVfxPools(): void {
    // 1. Breath Puff Billboard Pool (64 instances -> 1 draw call, +0 extra draw calls)
    const puffGeo = new THREE.PlaneGeometry(1, 1);
    const puffOpacities = new Float32Array(BREATH_POOL_SIZE);
    this.puffOpacityAttr = new THREE.InstancedBufferAttribute(puffOpacities, 1);
    puffGeo.setAttribute('aOpacity', this.puffOpacityAttr);

    const puffMat = new THREE.ShaderMaterial({
      vertexShader: BREATH_BILLBOARD_VERT,
      fragmentShader: BREATH_BILLBOARD_FRAG,
      uniforms: {
        uMap: { value: this.puffTex },
        uColor: { value: new THREE.Color(0xe8f6ff) },
      },
      transparent: true,
      depthWrite: false,
    });
    this.puffMesh = new THREE.InstancedMesh(puffGeo, puffMat, BREATH_POOL_SIZE);
    this.puffMesh.frustumCulled = false;
    this.puffMesh.renderOrder = 6;
    this.puffMesh.visible = false;
    this.zeroAllInstances(this.puffMesh);
    this.root.add(this.puffMesh);

    for (let i = 0; i < BREATH_POOL_SIZE; i++) {
      this.puffs.push({
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        windFactor: 0.34,
        curlPhase: 0,
        life: 0,
        maxLife: 1,
        baseScale: 0.2,
        expandScale: 0.55,
        peakOpacity: 0.68,
        isBreath: false,
      });
    }

    // 2. Sparkle Particle Pool (56 instances -> 1 draw call, zero runtime allocations)
    const sparkleGeo = new THREE.OctahedronGeometry(0.075, 0);
    const sparkleMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.sparkleMesh = new THREE.InstancedMesh(sparkleGeo, sparkleMat, SPARKLE_POOL_SIZE);
    this.sparkleMesh.frustumCulled = false;
    this.sparkleMesh.visible = false;
    this.tmpColor.setHex(0xffffff);
    for (let i = 0; i < SPARKLE_POOL_SIZE; i++) {
      this.sparkleMesh.setColorAt(i, this.tmpColor);
      this.sparkles.push({
        x: 0,
        y: -100,
        z: 0,
        rx: 0,
        ry: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
      });
    }
    if (this.sparkleMesh.instanceColor) this.sparkleMesh.instanceColor.needsUpdate = true;
    this.zeroAllInstances(this.sparkleMesh);
    this.root.add(this.sparkleMesh);
  }

  private createArticulatedHeroRig(opts: {
    coatColor: number;
    trimColor: number;
    pantsColor: number;
    scarfColor: number;
    furColor: number;
    skinColor: number;
    extraTorsoBoxes?: BoxPartSpec[];
  }): HumanoidRig {
    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    const stagedColors: number[] = [];
    const addPart = (pivot: THREE.Object3D, spec: BoxPartSpec): void => {
      const idx = stagedColors.length;
      stagedColors.push(spec.color);
      this.heroParts.push({
        pivot,
        localMat: bakeLocalMatrix(spec),
        instanceIndex: idx,
      });
    };

    const furMat = new THREE.MeshStandardMaterial({
      color: opts.furColor,
      roughness: 0.94,
    });
    const scarfMat = new THREE.MeshStandardMaterial({
      color: opts.scarfColor,
      roughness: 0.88,
    });

    const leftLegPivot = new THREE.Group();
    leftLegPivot.position.set(-0.14, 0.62, 0);
    const rightLegPivot = new THREE.Group();
    rightLegPivot.position.set(0.14, 0.62, 0);
    bodyPivot.add(leftLegPivot, rightLegPivot);
    for (const lp of [leftLegPivot, rightLegPivot]) {
      addPart(lp, { pos: [0, -0.22, 0], scale: [0.18, 0.44, 0.2], color: opts.pantsColor });
      addPart(lp, { pos: [0, -0.51, 0.04], scale: [0.2, 0.22, 0.28], color: 0x1a1e24 });
    }

    const torsoPivot = new THREE.Group();
    torsoPivot.position.set(0, 0.62, 0);
    bodyPivot.add(torsoPivot);

    addPart(torsoPivot, { pos: [0, 0.32, 0], scale: [0.56, 0.64, 0.36], color: opts.coatColor });
    addPart(torsoPivot, { pos: [0, 0.04, 0], scale: [0.6, 0.16, 0.4], color: opts.trimColor });
    addPart(torsoPivot, { pos: [0, 0.32, 0.185], scale: [0.08, 0.58, 0.03], color: opts.trimColor });
    addPart(torsoPivot, { pos: [0, 0.15, 0], scale: [0.58, 0.08, 0.38], color: opts.trimColor });
    addPart(torsoPivot, {
      pos: [0.14, 0.48, 0.2],
      scale: [0.12, 0.3, 0.06],
      rot: [0, 0, -0.15],
      color: opts.scarfColor,
    });
    if (opts.extraTorsoBoxes) {
      for (const eb of opts.extraTorsoBoxes) addPart(torsoPivot, eb);
    }

    const scarfCollar = new THREE.Mesh(this.scarfCollarGeo, scarfMat);
    scarfCollar.position.set(0, 0.65, 0);
    torsoPivot.add(scarfCollar);

    const hoodFur = new THREE.Mesh(this.hoodFurGeo, furMat);
    hoodFur.rotation.x = Math.PI / 2 - 0.35;
    hoodFur.position.set(0, 0.72, -0.04);
    torsoPivot.add(hoodFur);

    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-0.36, 0.56, 0);
    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.36, 0.56, 0);
    torsoPivot.add(leftArmPivot, rightArmPivot);
    for (const ap of [leftArmPivot, rightArmPivot]) {
      addPart(ap, { pos: [0, -0.18, 0], scale: [0.17, 0.44, 0.18], color: opts.coatColor });
      addPart(ap, { pos: [0, -0.4, 0], scale: [0.19, 0.07, 0.2], color: opts.furColor });
      addPart(ap, { pos: [0, -0.48, 0.02], scale: [0.16, 0.16, 0.18], color: 0x1a1e24 });
    }

    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.72, 0);
    torsoPivot.add(headPivot);

    addPart(headPivot, { pos: [0, 0.18, 0], scale: [0.34, 0.34, 0.34], color: opts.skinColor });
    addPart(headPivot, { pos: [-0.075, 0.19, 0.172], scale: [0.045, 0.055, 0.02], color: 0x18181b });
    addPart(headPivot, { pos: [0.075, 0.19, 0.172], scale: [0.045, 0.055, 0.02], color: 0x18181b });
    addPart(headPivot, { pos: [-0.075 * 1.45, 0.13, 0.17], scale: [0.06, 0.035, 0.015], color: 0xf48c8c });
    addPart(headPivot, { pos: [0.075 * 1.45, 0.13, 0.17], scale: [0.06, 0.035, 0.015], color: 0xf48c8c });
    addPart(headPivot, { pos: [0, 0.3, -0.02], scale: [0.4, 0.24, 0.4], color: opts.coatColor });
    addPart(headPivot, { pos: [0, 0.34, 0.17], scale: [0.42, 0.075, 0.1], color: opts.furColor });
    addPart(headPivot, { pos: [0, 0.29, 0], scale: [0.42, 0.07, 0.38], color: opts.trimColor });

    const visorMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color(0x0284c7),
      emissiveIntensity: 0.35,
      roughness: 0.15,
      metalness: 0.65,
    });
    const visor = new THREE.Mesh(this.unitBoxGeo, visorMat);
    visor.scale.set(0.32, 0.11, 0.07);
    visor.position.set(0, 0.29, 0.19);
    headPivot.add(visor);

    // Unified single InstancedMesh for ALL Hero articulated body boxes (1 draw call instead of 8!)
    this.heroBatchMesh = new THREE.InstancedMesh(this.unitBoxGeo, this.charBatchMat, stagedColors.length);
    this.heroBatchMesh.castShadow = true;
    this.heroBatchMesh.receiveShadow = true;
    this.heroBatchMesh.frustumCulled = false;
    for (let i = 0; i < stagedColors.length; i++) {
      this.tmpColor.setHex(stagedColors[i]);
      this.heroBatchMesh.setColorAt(i, this.tmpColor);
    }
    if (this.heroBatchMesh.instanceColor) this.heroBatchMesh.instanceColor.needsUpdate = true;
    this.root.add(this.heroBatchMesh);

    return {
      root,
      bodyPivot,
      torsoPivot,
      headPivot,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
    };
  }

  private buildPlayerHero(): HumanoidRig {
    const hero = this.createArticulatedHeroRig({
      coatColor: 0xff5a1f,
      trimColor: 0x242933,
      pantsColor: 0x26303d,
      scarfColor: 0xfef3c7,
      furColor: 0xf8f3e6,
      skinColor: 0xf4c29f,
      extraTorsoBoxes: [
        { pos: [0, 0.42, 0], scale: [0.57, 0.055, 0.37], color: 0xe2e8f0 },
        { pos: [0, 0.34, -0.27], scale: [0.42, 0.46, 0.22], color: 0x3b424c },
        { pos: [0, 0.24, -0.4], scale: [0.32, 0.18, 0.08], color: 0x5c3c24 },
      ],
    });

    // Live 3D Expedition Backpack Cargo Stack (8 cubes -> 1 InstancedMesh)
    const packGroup = new THREE.Group();
    packGroup.position.set(0, 0.34, -0.27);
    hero.torsoPivot.add(packGroup);

    this.cargoMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.6,
      metalness: 0.15,
    });
    this.cargoMesh = new THREE.InstancedMesh(this.unitBoxGeo, this.cargoMat, CARGO_CAPACITY);
    this.cargoMesh.castShadow = true;
    this.cargoMesh.frustumCulled = false;
    this.cargoMesh.count = 0;
    this.cargoMesh.visible = false;
    this.tmpColor.setHex(RESOURCE_META.coal.hex);
    for (let i = 0; i < CARGO_CAPACITY; i++) {
      this.cargoMesh.setColorAt(i, this.tmpColor);
    }
    if (this.cargoMesh.instanceColor) this.cargoMesh.instanceColor.needsUpdate = true;
    packGroup.add(this.cargoMesh);

    // Survival Hatchet-Hammer Tool in Right Hand (batched into 1 InstancedMesh -> saves 2 draw calls!)
    this.heroToolGroup.position.set(0, -0.46, 0.1);
    this.createBatchedBoxes(
      [
        { pos: [0, 0, 0.22], scale: [0.055, 0.055, 0.64], color: 0x8b5a2b },
        { pos: [0, 0.02, 0.48], scale: [0.08, 0.24, 0.14], color: 0x64748b },
        { pos: [0, -0.14, 0.48], scale: [0.055, 0.16, 0.14], rot: [0.22, 0, 0], color: 0x94a3b8 },
      ],
      this.heroToolGroup,
      true,
    );
    this.heroToolGroup.visible = false;
    hero.rightArmPivot.add(this.heroToolGroup);

    // Frozen Ice Crystal Shell (1 octahedron + 4 batched spikes -> 2 draw calls)
    const iceMat = new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      emissive: new THREE.Color(0x0284c7),
      emissiveIntensity: 0.45,
      roughness: 0.12,
      metalness: 0.18,
      transparent: true,
      opacity: 0.62,
    });
    const mainCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.68, 0), iceMat);
    mainCrystal.scale.set(0.82, 1.38, 0.82);
    mainCrystal.position.set(0, 0.92, 0);
    this.heroFrozenShell.add(mainCrystal);

    const spikeInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.22, 0.65, 5), iceMat, 4);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + 0.4;
      this.dummy.position.set(Math.cos(a) * 0.35, 0.45, Math.sin(a) * 0.35);
      this.dummy.rotation.set(Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      spikeInst.setMatrixAt(i, this.dummy.matrix);
    }
    spikeInst.instanceMatrix.needsUpdate = true;
    spikeInst.frustumCulled = false;
    this.heroFrozenShell.add(spikeInst);

    this.heroFrozenShell.visible = false;
    hero.root.add(this.heroFrozenShell);

    return hero;
  }

  /**
   * v4.0 Pre-allocated Steampunk Wooden Hand-Sled:
   * curved forged-iron runners, slatted timber deck, brass side rails, front pull-bar (1 InstancedMesh),
   * dynamic taut dual tow ropes (1 InstancedMesh), and 9 stacked 3D cargo crate blocks (1 InstancedMesh).
   * Hidden (0 draw calls) until state.sled.built === true. Zero runtime allocations!
   */
  private buildTowedSled(): void {
    this.sledGroup.name = 'TowedSnowSled';
    this.sledGroup.visible = false;
    this.root.add(this.sledGroup);

    const sledSpecs: BoxPartSpec[] = [
      // Left & Right main forged-iron ski runners (local +Z = front tow end)
      { pos: [-0.34, 0.05, -0.05], scale: [0.065, 0.07, 1.24], color: 0x222730 },
      { pos: [0.34, 0.05, -0.05], scale: [0.065, 0.07, 1.24], color: 0x222730 },
      // Curved upturned front ski tips (2 segments each side)
      { pos: [-0.34, 0.11, 0.61], scale: [0.065, 0.065, 0.26], rot: [-0.54, 0, 0], color: 0x222730 },
      { pos: [0.34, 0.11, 0.61], scale: [0.065, 0.065, 0.26], rot: [-0.54, 0, 0], color: 0x222730 },
      { pos: [-0.34, 0.22, 0.72], scale: [0.065, 0.06, 0.18], rot: [-1.15, 0, 0], color: 0xdca74d },
      { pos: [0.34, 0.22, 0.72], scale: [0.065, 0.06, 0.18], rot: [-1.15, 0, 0], color: 0xdca74d },
      // 4 forged-iron runner stanchions
      { pos: [-0.32, 0.14, -0.38], scale: [0.06, 0.16, 0.07], color: 0x2d3540 },
      { pos: [0.32, 0.14, -0.38], scale: [0.06, 0.16, 0.07], color: 0x2d3540 },
      { pos: [-0.32, 0.14, 0.34], scale: [0.06, 0.16, 0.07], color: 0x2d3540 },
      { pos: [0.32, 0.14, 0.34], scale: [0.06, 0.16, 0.07], color: 0x2d3540 },
      // Cross deck bolsters
      { pos: [0, 0.19, -0.38], scale: [0.76, 0.055, 0.09], color: 0x4b2f1a },
      { pos: [0, 0.19, 0.34], scale: [0.76, 0.055, 0.09], color: 0x4b2f1a },
      // 5 slatted weathered oak deck planks
      { pos: [-0.28, 0.23, -0.02], scale: [0.11, 0.045, 1.18], color: 0x8b5a2b },
      { pos: [-0.14, 0.23, -0.02], scale: [0.11, 0.045, 1.18], color: 0x7c4f26 },
      { pos: [0.0, 0.23, -0.02], scale: [0.11, 0.045, 1.18], color: 0x9a6534 },
      { pos: [0.14, 0.23, -0.02], scale: [0.11, 0.045, 1.18], color: 0x7c4f26 },
      { pos: [0.28, 0.23, -0.02], scale: [0.11, 0.045, 1.18], color: 0x8b5a2b },
      // Brass steampunk side rails + rear cargo guard + front tow crossbar
      { pos: [-0.37, 0.36, -0.04], scale: [0.048, 0.052, 1.12], color: 0xdca74d },
      { pos: [0.37, 0.36, -0.04], scale: [0.048, 0.052, 1.12], color: 0xdca74d },
      { pos: [-0.37, 0.3, -0.54], scale: [0.05, 0.16, 0.05], color: 0xc8743c },
      { pos: [0.37, 0.3, -0.54], scale: [0.05, 0.16, 0.05], color: 0xc8743c },
      { pos: [-0.37, 0.3, 0.44], scale: [0.05, 0.16, 0.05], color: 0xc8743c },
      { pos: [0.37, 0.3, 0.44], scale: [0.05, 0.16, 0.05], color: 0xc8743c },
      { pos: [0, 0.37, -0.56], scale: [0.76, 0.06, 0.055], color: 0xdca74d },
      // Front iron/brass tow pull-bar where dual tow ropes attach
      { pos: [0, 0.26, 0.64], scale: [0.78, 0.06, 0.065], color: 0xe2b150 },
    ];
    this.createBatchedBoxes(sledSpecs, this.sledGroup, true);

    // 9 Pre-allocated 3D Cargo Crates stacked in 2 layers on the sled deck (1 InstancedMesh)
    this.sledCargoMesh = new THREE.InstancedMesh(this.unitBoxGeo, this.cargoMat, SLED_CARGO_CAPACITY);
    this.sledCargoMesh.castShadow = true;
    this.sledCargoMesh.receiveShadow = true;
    this.sledCargoMesh.frustumCulled = false;
    this.sledCargoMesh.count = 0;
    this.sledCargoMesh.visible = false;
    this.tmpColor.setHex(RESOURCE_META.wood.hex);
    for (let i = 0; i < SLED_CARGO_CAPACITY; i++) {
      this.sledCargoMesh.setColorAt(i, this.tmpColor);
    }
    if (this.sledCargoMesh.instanceColor) this.sledCargoMesh.instanceColor.needsUpdate = true;
    this.sledGroup.add(this.sledCargoMesh);

    // Taut Dual Tow Ropes (2 instances in world space, updated each frame with 0 allocations!)
    const ropeMat = new THREE.MeshStandardMaterial({
      color: 0xc89f65,
      roughness: 0.9,
      metalness: 0.05,
    });
    this.sledRopeMesh = new THREE.InstancedMesh(this.unitBoxGeo, ropeMat, 2);
    this.sledRopeMesh.castShadow = false;
    this.sledRopeMesh.frustumCulled = false;
    this.sledRopeMesh.visible = false;
    this.zeroAllInstances(this.sledRopeMesh);
    this.root.add(this.sledRopeMesh);
  }

  /**
   * v7.0 Pre-allocated 3D Articulated Arctic Husky Companion ("风雪"):
   * - 1 InstancedMesh (24 sculpted boxes sharing unitBoxGeo + charBatchMat with setColorAt)
   * - 1 loyal warm-cyan RingGeometry guard/bark halo pulsing flat on snow
   * - 1 pre-allocated overhead emoji badge sprite reusing cached badgeTextures
   * Total draw calls: 0 when inactive, <= +2 during normal follow / hearth nap / victory celebration!
   */
  private buildSledDog(): void {
    const root = new THREE.Group();
    root.name = 'ArcticHuskyCompanion';
    root.position.set(0, -100, 0);
    this.root.add(root);

    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.48, 0.32);
    bodyPivot.add(headPivot);

    const scarfTailPivot = new THREE.Group();
    scarfTailPivot.position.set(0, 0.45, 0.22);
    bodyPivot.add(scarfTailPivot);

    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.47, -0.32);
    bodyPivot.add(tailPivot);

    const flPivot = new THREE.Group();
    flPivot.position.set(-0.125, 0.30, 0.22);
    const frPivot = new THREE.Group();
    frPivot.position.set(0.125, 0.30, 0.22);
    const blPivot = new THREE.Group();
    blPivot.position.set(-0.125, 0.30, -0.21);
    const brPivot = new THREE.Group();
    brPivot.position.set(0.125, 0.30, -0.21);
    bodyPivot.add(flPivot, frPivot, blPivot, brPivot);

    this.dogRig = {
      root,
      bodyPivot,
      headPivot,
      tailPivot,
      scarfTailPivot,
      flPivot,
      frPivot,
      blPivot,
      brPivot,
    };

    const stagedColors: number[] = [];
    const addPart = (pivot: THREE.Object3D, spec: BoxPartSpec): void => {
      const idx = stagedColors.length;
      stagedColors.push(spec.color);
      this.dogParts.push({
        pivot,
        localMat: bakeLocalMatrix(spec),
        instanceIndex: idx,
      });
    };

    const charcoalFur = 0x333e4f;
    const slateFur = 0x475569;
    const snowWhite = 0xf8fafc;
    const bellyWhite = 0xf1f5f9;
    const scarfRed = 0xef4444;
    const scarfDeepRed = 0xdc2626;
    const scarfCream = 0xfef3c7;
    const noseDark = 0x111827;
    const eyeSkyBlue = 0x38bdf8;
    const earDark = 0x26303d;

    // 1..4 Torso, snow-white belly, fluffy chest ruff, bright red arctic scarf collar
    addPart(bodyPivot, { pos: [0, 0.425, -0.02], scale: [0.31, 0.21, 0.62], color: charcoalFur });
    addPart(bodyPivot, { pos: [0, 0.295, -0.01], scale: [0.27, 0.11, 0.54], color: bellyWhite });
    addPart(bodyPivot, { pos: [0, 0.385, 0.25], scale: [0.33, 0.23, 0.20], color: snowWhite });
    addPart(bodyPivot, { pos: [0, 0.47, 0.24], scale: [0.35, 0.10, 0.17], rot: [0.18, 0, 0], color: scarfRed });

    // 5..6 Trailing red arctic scarf tail + warm cream stripe
    addPart(scarfTailPivot, { pos: [0.15, -0.03, -0.13], scale: [0.088, 0.052, 0.24], rot: [0.14, -0.26, -0.14], color: scarfDeepRed });
    addPart(scarfTailPivot, { pos: [0.19, -0.06, -0.26], scale: [0.082, 0.046, 0.09], rot: [0.20, -0.30, -0.18], color: scarfCream });

    // 7..14 Sculpted husky head, white facial mask, snout, dark nose, twin sky-blue eyes, twin pointed ears
    addPart(headPivot, { pos: [0, 0.14, 0.05], scale: [0.28, 0.21, 0.25], color: charcoalFur });
    addPart(headPivot, { pos: [0, 0.085, 0.12], scale: [0.26, 0.145, 0.155], color: snowWhite });
    addPart(headPivot, { pos: [0, 0.072, 0.225], scale: [0.145, 0.105, 0.155], color: snowWhite });
    addPart(headPivot, { pos: [0, 0.098, 0.308], scale: [0.065, 0.050, 0.044], color: noseDark });
    addPart(headPivot, { pos: [-0.082, 0.15, 0.182], scale: [0.052, 0.052, 0.032], color: eyeSkyBlue });
    addPart(headPivot, { pos: [0.082, 0.15, 0.182], scale: [0.052, 0.052, 0.032], color: eyeSkyBlue });
    addPart(headPivot, { pos: [-0.095, 0.275, 0.02], scale: [0.082, 0.13, 0.072], rot: [0.10, 0, 0.22], color: earDark });
    addPart(headPivot, { pos: [0.095, 0.275, 0.02], scale: [0.082, 0.13, 0.072], rot: [0.10, 0, -0.22], color: earDark });

    // 15..16 Fluffy curled husky tail (base + snow-white curled plume)
    addPart(tailPivot, { pos: [0, 0.10, -0.09], scale: [0.105, 0.21, 0.115], rot: [-0.62, 0, 0], color: slateFur });
    addPart(tailPivot, { pos: [0, 0.225, -0.06], scale: [0.118, 0.145, 0.175], rot: [0.35, 0, 0], color: snowWhite });

    // 17..24 Four articulated trotting legs + snow-white paws (paw bottom at y = 0.025 when standing)
    for (const lp of [flPivot, frPivot, blPivot, brPivot]) {
      addPart(lp, { pos: [0, -0.10, 0], scale: [0.092, 0.18, 0.10], color: slateFur });
      addPart(lp, { pos: [0, -0.23, 0.022], scale: [0.098, 0.09, 0.125], color: snowWhite });
    }

    this.dogBatchMesh = new THREE.InstancedMesh(this.unitBoxGeo, this.charBatchMat, stagedColors.length);
    this.dogBatchMesh.name = 'ArcticHuskyInstanced';
    this.dogBatchMesh.castShadow = true;
    this.dogBatchMesh.receiveShadow = true;
    this.dogBatchMesh.frustumCulled = false;
    this.dogBatchMesh.visible = false;
    for (let i = 0; i < stagedColors.length; i++) {
      this.tmpColor.setHex(stagedColors[i]);
      this.dogBatchMesh.setColorAt(i, this.tmpColor);
    }
    if (this.dogBatchMesh.instanceColor) this.dogBatchMesh.instanceColor.needsUpdate = true;
    this.zeroAllInstances(this.dogBatchMesh);
    this.root.add(this.dogBatchMesh);

    // Loyal warm-cyan guard / bark shockwave ring (flat RingGeometry on snow)
    const ringOuterRadius = 1.38;
    const ringGeo = new THREE.RingGeometry(0.22, ringOuterRadius, 32);
    ringGeo.rotateX(-Math.PI / 2);
    this.dogGuardRingMat = new THREE.ShaderMaterial({
      vertexShader: DOG_GUARD_RING_VERT,
      fragmentShader: DOG_GUARD_RING_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uBarkPulse: { value: 0 },
        uJoyPulse: { value: 0 },
        uSniffPulse: { value: 0 },
        uOuterRadius: { value: ringOuterRadius },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.dogGuardRingMesh = new THREE.Mesh(ringGeo, this.dogGuardRingMat);
    this.dogGuardRingMesh.name = 'HuskyGuardRing';
    this.dogGuardRingMesh.renderOrder = 5;
    this.dogGuardRingMesh.visible = false;
    this.root.add(this.dogGuardRingMesh);

    // Pre-allocated overhead emoji status sprite reusing cached badgeTextures
    this.dogBadgeMat = new THREE.SpriteMaterial({
      map: this.badgeTextures.dog_paw,
      transparent: true,
      depthTest: false,
    });
    this.dogBadgeSprite = new THREE.Sprite(this.dogBadgeMat);
    this.dogBadgeSprite.name = 'HuskyStatusBadge';
    this.dogBadgeSprite.position.set(0, 1.32, 0);
    this.dogBadgeSprite.scale.set(0.62, 0.62, 1);
    this.dogBadgeSprite.renderOrder = 21;
    this.dogBadgeSprite.visible = false;
    root.add(this.dogBadgeSprite);

    // v8.0 Pre-allocated clickable raycast hitbox for petting Arctic Husky "风雪" (0 draw calls)
    this.dogHitbox = new THREE.Mesh(this.unitBoxGeo, this.hitboxMat);
    this.dogHitbox.name = 'Hitbox_SledDog';
    this.dogHitbox.scale.set(1.25, 1.2, 1.4);
    this.dogHitbox.position.set(0, 0.56, 0);
    this.dogHitbox.visible = false;
    const dogHitData: InteractableHit = {
      kind: 'sled_dog',
      x: 0,
      z: 0,
    };
    this.dogHitbox.userData.interactable = dogHitData;
    root.add(this.dogHitbox);
    this.interactables.push(this.dogHitbox);
  }

  private buildPooledNpcs(): void {
    // Stage all 6 articulated NPCs (4 bunker survivors + 2 distress/escort figures) into ONE shared InstancedMesh!
    const stagedColors: number[] = [];
    let cursor = 0;
    let glowCursor = 0;

    const createPooledHumanoid = (opts: {
      coatColor: number;
      trimColor: number;
      pantsColor: number;
      scarfColor: number;
      furColor: number;
      skinColor: number;
      scaleX: number;
      scaleY: number;
      hatStyle: 'hood_goggles' | 'trapper' | 'beanie';
      medicBand?: boolean;
    }): PooledNpcRig => {
      const root = new THREE.Group();
      const bodyPivot = new THREE.Group();
      bodyPivot.scale.set(opts.scaleX, opts.scaleY, opts.scaleX);
      root.add(bodyPivot);

      const leftLegPivot = new THREE.Group();
      leftLegPivot.position.set(-0.14, 0.62, 0);
      const rightLegPivot = new THREE.Group();
      rightLegPivot.position.set(0.14, 0.62, 0);
      bodyPivot.add(leftLegPivot, rightLegPivot);

      const torsoPivot = new THREE.Group();
      torsoPivot.position.set(0, 0.62, 0);
      bodyPivot.add(torsoPivot);

      const leftArmPivot = new THREE.Group();
      leftArmPivot.position.set(-0.36, 0.56, 0);
      const rightArmPivot = new THREE.Group();
      rightArmPivot.position.set(0.36, 0.56, 0);
      torsoPivot.add(leftArmPivot, rightArmPivot);

      const toolPivot = new THREE.Group();
      toolPivot.position.set(0, -0.46, 0.08);
      rightArmPivot.add(toolPivot);

      const headPivot = new THREE.Group();
      headPivot.position.set(0, 0.72, 0);
      torsoPivot.add(headPivot);

      const parts: NpcPartBinding[] = [];
      const addPart = (pivot: THREE.Object3D, spec: BoxPartSpec): void => {
        const idx = cursor++;
        stagedColors.push(spec.color);
        parts.push({
          pivot,
          localMat: bakeLocalMatrix(spec),
          instanceIndex: idx,
        });
      };

      // Legs
      for (const legPivot of [leftLegPivot, rightLegPivot]) {
        addPart(legPivot, { pos: [0, -0.22, 0], scale: [0.18, 0.44, 0.2], color: opts.pantsColor });
        addPart(legPivot, { pos: [0, -0.51, 0.04], scale: [0.2, 0.22, 0.28], color: 0x1a1e24 });
      }

      // Torso + collar + fur hood rim
      addPart(torsoPivot, { pos: [0, 0.32, 0], scale: [0.56, 0.64, 0.36], color: opts.coatColor });
      addPart(torsoPivot, { pos: [0, 0.04, 0], scale: [0.6, 0.16, 0.4], color: opts.trimColor });
      addPart(torsoPivot, { pos: [0, 0.32, 0.185], scale: [0.08, 0.58, 0.03], color: opts.trimColor });
      addPart(torsoPivot, { pos: [0, 0.15, 0], scale: [0.58, 0.08, 0.38], color: opts.trimColor });
      addPart(torsoPivot, {
        pos: [0.14, 0.48, 0.2],
        scale: [0.12, 0.3, 0.06],
        rot: [0, 0, -0.15],
        color: opts.scarfColor,
      });
      addPart(torsoPivot, { pos: [0, 0.65, 0], scale: [0.46, 0.13, 0.44], color: opts.scarfColor });
      addPart(torsoPivot, { pos: [0, 0.72, -0.05], scale: [0.48, 0.11, 0.42], color: opts.furColor });

      // Arms + mittens (+ optional medic armband on left arm)
      for (const [armPivot, isLeft] of [
        [leftArmPivot, true],
        [rightArmPivot, false],
      ] as [THREE.Group, boolean][]) {
        addPart(armPivot, { pos: [0, -0.18, 0], scale: [0.17, 0.44, 0.18], color: opts.coatColor });
        addPart(armPivot, { pos: [0, -0.4, 0], scale: [0.19, 0.07, 0.2], color: opts.furColor });
        addPart(armPivot, { pos: [0, -0.48, 0.02], scale: [0.16, 0.16, 0.18], color: 0x1a1e24 });
        if (opts.medicBand && isLeft) {
          addPart(armPivot, { pos: [0, -0.16, 0], scale: [0.185, 0.11, 0.195], color: 0xf8fafc });
          addPart(armPivot, { pos: [-0.094, -0.16, 0], scale: [0.02, 0.07, 0.07], color: 0xef4444 });
        }
      }

      // Head + face + hat style
      addPart(headPivot, { pos: [0, 0.18, 0], scale: [0.34, 0.34, 0.34], color: opts.skinColor });
      addPart(headPivot, { pos: [-0.075, 0.19, 0.172], scale: [0.045, 0.055, 0.02], color: 0x18181b });
      addPart(headPivot, { pos: [0.075, 0.19, 0.172], scale: [0.045, 0.055, 0.02], color: 0x18181b });
      addPart(headPivot, { pos: [-0.108, 0.13, 0.17], scale: [0.06, 0.035, 0.015], color: 0xf48c8c });
      addPart(headPivot, { pos: [0.108, 0.13, 0.17], scale: [0.06, 0.035, 0.015], color: 0xf48c8c });

      if (opts.hatStyle === 'trapper') {
        addPart(headPivot, { pos: [0, 0.32, 0], scale: [0.39, 0.2, 0.39], color: opts.trimColor });
        addPart(headPivot, { pos: [0, 0.31, 0.18], scale: [0.36, 0.11, 0.09], color: opts.furColor });
        addPart(headPivot, { pos: [-0.19, 0.18, 0], scale: [0.06, 0.22, 0.16], color: opts.furColor });
        addPart(headPivot, { pos: [0.19, 0.18, 0], scale: [0.06, 0.22, 0.16], color: opts.furColor });
        addPart(headPivot, { pos: [0, 0.07, 0.17], scale: [0.24, 0.09, 0.05], color: 0x5c5550 });
      } else if (opts.hatStyle === 'hood_goggles') {
        addPart(headPivot, { pos: [0, 0.3, -0.02], scale: [0.4, 0.24, 0.4], color: opts.coatColor });
        addPart(headPivot, { pos: [0, 0.34, 0.17], scale: [0.42, 0.075, 0.1], color: opts.furColor });
        addPart(headPivot, { pos: [0, 0.29, 0], scale: [0.42, 0.07, 0.38], color: opts.trimColor });
        addPart(headPivot, { pos: [0, 0.29, 0.19], scale: [0.32, 0.11, 0.07], color: 0x38bdf8 });
      } else {
        addPart(headPivot, { pos: [0, 0.31, 0], scale: [0.38, 0.2, 0.38], color: opts.coatColor });
        addPart(headPivot, { pos: [0, 0.25, 0], scale: [0.4, 0.08, 0.4], color: opts.furColor });
        addPart(headPivot, { pos: [0, 0.43, -0.02], scale: [0.14, 0.14, 0.14], color: opts.furColor });
      }

      // Reserve 4 held-tool slots inside the SAME InstancedMesh (0 extra draw calls!)
      const toolStartIndex = cursor;
      for (let t = 0; t < TOOL_SLOTS_PER_NPC; t++) {
        cursor++;
        stagedColors.push(0xffffff);
      }

      const glowSlotIndex = glowCursor++;

      return {
        root,
        bodyPivot,
        torsoPivot,
        headPivot,
        leftArmPivot,
        rightArmPivot,
        leftLegPivot,
        rightLegPivot,
        toolPivot,
        parts,
        toolStartIndex,
        glowSlotIndex,
        lastTool: null,
        wasVisible: false,
        smoothedFacing: 0,
        hasInitTransform: false,
      };
    };

    // 1. Build 4 Bunker Survivor Rigs (2 initial + 2 rescuable)
    const survivorSpecs = [
      {
        id: SURVIVOR_BLUEPRINTS[0].id,
        x: SURVIVOR_BLUEPRINTS[0].x,
        z: SURVIVOR_BLUEPRINTS[0].z,
        facing: SURVIVOR_BLUEPRINTS[0].facing,
        coatColor: SURVIVOR_BLUEPRINTS[0].coatColor,
        pantsColor: 0x2b313a,
        scarfColor: 0xd97706,
        furColor: 0xd6cfc2,
        skinColor: 0xe7b690,
        scaleX: 1.03,
        scaleY: 0.99,
        hatStyle: 'trapper' as const,
        medicBand: false,
        bedX: -2.7,
        bedZ: -2.0,
        upperBunk: false,
      },
      {
        id: SURVIVOR_BLUEPRINTS[1].id,
        x: SURVIVOR_BLUEPRINTS[1].x,
        z: SURVIVOR_BLUEPRINTS[1].z,
        facing: SURVIVOR_BLUEPRINTS[1].facing,
        coatColor: SURVIVOR_BLUEPRINTS[1].coatColor,
        pantsColor: 0x263238,
        scarfColor: 0xfef3c7,
        furColor: 0xf8fafc,
        skinColor: 0xf6cbb0,
        scaleX: 0.94,
        scaleY: 0.94,
        hatStyle: 'beanie' as const,
        medicBand: true,
        bedX: 2.7,
        bedZ: -2.0,
        upperBunk: false,
      },
      {
        id: RESCUABLE_SURVIVOR_BLUEPRINTS[0].survivorId,
        x: RESCUABLE_SURVIVOR_BLUEPRINTS[0].homeX,
        z: RESCUABLE_SURVIVOR_BLUEPRINTS[0].homeZ,
        facing: 0.6,
        coatColor: RESCUABLE_SURVIVOR_BLUEPRINTS[0].coatColor,
        pantsColor: 0x334155,
        scarfColor: 0xfde68a,
        furColor: 0xf8fafc,
        skinColor: 0xf5c8a8,
        scaleX: 0.93,
        scaleY: 0.93,
        hatStyle: 'beanie' as const,
        medicBand: false,
        bedX: -2.7,
        bedZ: -2.0,
        upperBunk: true,
      },
      {
        id: RESCUABLE_SURVIVOR_BLUEPRINTS[1].survivorId,
        x: RESCUABLE_SURVIVOR_BLUEPRINTS[1].homeX,
        z: RESCUABLE_SURVIVOR_BLUEPRINTS[1].homeZ,
        facing: -0.6,
        coatColor: RESCUABLE_SURVIVOR_BLUEPRINTS[1].coatColor,
        pantsColor: 0x1f2937,
        scarfColor: 0xdc2626,
        furColor: 0xe5e0d5,
        skinColor: 0xe2b18c,
        scaleX: 1.02,
        scaleY: 1.0,
        hatStyle: 'hood_goggles' as const,
        medicBand: false,
        bedX: 2.7,
        bedZ: -2.0,
        upperBunk: true,
      },
    ];

    survivorSpecs.forEach((sp, i) => {
      const base = createPooledHumanoid({
        coatColor: sp.coatColor,
        trimColor: 0x1e2530,
        pantsColor: sp.pantsColor,
        scarfColor: sp.scarfColor,
        furColor: sp.furColor,
        skinColor: sp.skinColor,
        scaleX: sp.scaleX,
        scaleY: sp.scaleY,
        hatStyle: sp.hatStyle,
        medicBand: sp.medicBand,
      });

      base.root.position.set(0, -100, 0);
      base.root.rotation.y = sp.facing;
      this.root.add(base.root);

      const badgeMat = new THREE.SpriteMaterial({
        map: this.badgeTextures.job_stoke,
        transparent: true,
        depthTest: false,
      });
      const badgeSprite = new THREE.Sprite(badgeMat);
      badgeSprite.position.set(0, 2.42, 0);
      badgeSprite.scale.set(0.74, 0.74, 1);
      badgeSprite.renderOrder = 20;
      badgeSprite.visible = false;
      base.root.add(badgeSprite);

      const hitbox = new THREE.Mesh(this.unitBoxGeo, this.hitboxMat);
      hitbox.scale.set(1.15, 2.1, 1.15);
      hitbox.position.set(0, 1.05, 0);
      hitbox.visible = false;
      const hitData: InteractableHit = {
        kind: 'survivor',
        id: sp.id,
        x: sp.x,
        z: sp.z,
      };
      hitbox.userData.interactable = hitData;
      base.root.add(hitbox);
      this.interactables.push(hitbox);

      this.survivors.set(sp.id, {
        ...base,
        id: sp.id,
        phaseOffset: i * 1.73,
        upperBunk: sp.upperBunk,
        bedX: sp.bedX,
        bedZ: sp.bedZ,
        badgeSprite,
        badgeMat,
        activeBadge: null,
        coughTimer: 1.0 + i * 0.7,
        breathTimer: 0.32 + i * 0.26,
        hitbox,
      });
    });

    // 2. Build 2 Outdoor Distress / Escort Figures sharing the EXACT SAME pooled InstancedMesh!
    RESCUABLE_SURVIVOR_BLUEPRINTS.forEach((bp, idx) => {
      const isAmei = idx === 0;
      const base = createPooledHumanoid({
        coatColor: bp.coatColor,
        trimColor: 0x1e2530,
        pantsColor: isAmei ? 0x334155 : 0x1f2937,
        scarfColor: isAmei ? 0xfde68a : 0xdc2626,
        furColor: isAmei ? 0xf8fafc : 0xe5e0d5,
        skinColor: isAmei ? 0xf5c8a8 : 0xe2b18c,
        scaleX: isAmei ? 0.93 : 1.02,
        scaleY: isAmei ? 0.93 : 1.0,
        hatStyle: isAmei ? 'beanie' : 'hood_goggles',
      });

      base.root.position.set(0, -100, 0);
      this.root.add(base.root);

      const badgeMat = new THREE.SpriteMaterial({
        map: this.badgeTextures.sos,
        transparent: true,
        depthTest: false,
      });
      const badgeSprite = new THREE.Sprite(badgeMat);
      badgeSprite.position.set(0, 2.52, 0);
      badgeSprite.scale.set(0.84, 0.84, 1);
      badgeSprite.renderOrder = 22;
      badgeSprite.visible = false;
      base.root.add(badgeSprite);

      const hitbox = new THREE.Mesh(this.unitBoxGeo, this.hitboxMat);
      hitbox.scale.set(1.4, 2.2, 1.4);
      hitbox.position.set(0, 1.1, 0);
      hitbox.visible = false;
      const hitData: InteractableHit = {
        kind: 'distress',
        id: bp.distressId,
        x: bp.spawnX,
        z: bp.spawnZ,
      };
      hitbox.userData.interactable = hitData;
      base.root.add(hitbox);
      this.interactables.push(hitbox);

      this.distressRigs.set(bp.distressId, {
        ...base,
        id: bp.distressId,
        phaseOffset: idx * 2.4 + 0.8,
        badgeSprite,
        badgeMat,
        activeBadge: null,
        breathTimer: 0.28 + idx * 0.38,
        hitbox,
      });
    });

    // Allocate the ONE unified NPC InstancedMesh (all 6 NPCs + all held tools = 1 draw call!)
    this.npcBatchMesh = new THREE.InstancedMesh(this.unitBoxGeo, this.charBatchMat, cursor);
    this.npcBatchMesh.castShadow = true;
    this.npcBatchMesh.receiveShadow = true;
    this.npcBatchMesh.frustumCulled = false;
    for (let i = 0; i < cursor; i++) {
      this.tmpColor.setHex(stagedColors[i]);
      this.npcBatchMesh.setColorAt(i, this.tmpColor);
    }
    if (this.npcBatchMesh.instanceColor) this.npcBatchMesh.instanceColor.needsUpdate = true;
    this.zeroAllInstances(this.npcBatchMesh);
    this.root.add(this.npcBatchMesh);

    // 1 tiny shared unlit glow InstancedMesh for patrol lantern cores & distress flares (1 draw call!)
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.npcGlowMesh = new THREE.InstancedMesh(this.unitBoxGeo, glowMat, MAX_NPC_SLOTS);
    this.npcGlowMesh.frustumCulled = false;
    this.tmpColor.setHex(0xffe066);
    for (let i = 0; i < MAX_NPC_SLOTS; i++) {
      this.npcGlowMesh.setColorAt(i, this.tmpColor);
    }
    if (this.npcGlowMesh.instanceColor) this.npcGlowMesh.instanceColor.needsUpdate = true;
    this.zeroAllInstances(this.npcGlowMesh);
    this.npcGlowMesh.visible = false;
    this.root.add(this.npcGlowMesh);
  }

  private writeNpcInstances(
    rig: PooledNpcRig,
    visible: boolean,
    activeTool: ToolKind,
    glowMode: 'none' | 'lantern' | 'flare',
    flareX = 0,
    flareZ = 0,
  ): { matrixDirty: boolean; colorDirty: boolean; glowActive: boolean } {
    let matrixDirty = false;
    let colorDirty = false;
    let glowActive = false;

    if (!visible) {
      if (rig.wasVisible) {
        rig.wasVisible = false;
        rig.hasInitTransform = false;
        rig.lastTool = null;
        rig.root.position.set(0, -100, 0);
        for (let i = 0; i < rig.parts.length; i++) {
          this.npcBatchMesh.setMatrixAt(rig.parts[i].instanceIndex, this.zeroMat);
        }
        for (let t = 0; t < TOOL_SLOTS_PER_NPC; t++) {
          this.npcBatchMesh.setMatrixAt(rig.toolStartIndex + t, this.zeroMat);
        }
        this.npcGlowMesh.setMatrixAt(rig.glowSlotIndex, this.zeroMat);
        matrixDirty = true;
      }
      return { matrixDirty, colorDirty, glowActive };
    }

    rig.wasVisible = true;
    rig.root.updateMatrixWorld(true);

    // Write articulated humanoid body parts
    for (let i = 0; i < rig.parts.length; i++) {
      const part = rig.parts[i];
      this.tmpMat.multiplyMatrices(part.pivot.matrixWorld, part.localMat);
      this.npcBatchMesh.setMatrixAt(part.instanceIndex, this.tmpMat);
    }

    // Write held job tool parts inside the SAME InstancedMesh
    const toolChanged = rig.lastTool !== activeTool;
    if (toolChanged) {
      rig.lastTool = activeTool;
    }
    if (activeTool) {
      const tpl = this.toolTemplates[activeTool];
      for (let t = 0; t < TOOL_SLOTS_PER_NPC; t++) {
        const slotIdx = rig.toolStartIndex + t;
        if (t < tpl.length) {
          this.tmpMat.multiplyMatrices(rig.toolPivot.matrixWorld, tpl[t].localMat);
          this.npcBatchMesh.setMatrixAt(slotIdx, this.tmpMat);
          if (toolChanged) {
            this.tmpColor.setHex(tpl[t].color);
            this.npcBatchMesh.setColorAt(slotIdx, this.tmpColor);
            colorDirty = true;
          }
        } else {
          this.npcBatchMesh.setMatrixAt(slotIdx, this.zeroMat);
        }
      }
    } else {
      for (let t = 0; t < TOOL_SLOTS_PER_NPC; t++) {
        this.npcBatchMesh.setMatrixAt(rig.toolStartIndex + t, this.zeroMat);
      }
    }

    // Optional unlit glowing core for patrol lantern or waiting SOS flare
    if (glowMode === 'lantern') {
      this.tmpMat.multiplyMatrices(rig.toolPivot.matrixWorld, this.lanternGlowLocalMat);
      this.npcGlowMesh.setMatrixAt(rig.glowSlotIndex, this.tmpMat);
      const flick = 0.88 + 0.12 * Math.sin(this.time * 12 + rig.glowSlotIndex * 2.1);
      this.tmpColor.setRGB(1.0, 0.84 * flick, 0.34);
      this.npcGlowMesh.setColorAt(rig.glowSlotIndex, this.tmpColor);
      glowActive = true;
    } else if (glowMode === 'flare') {
      const pulse = 0.78 + 0.32 * Math.sin(this.time * 10 + rig.glowSlotIndex * 1.9);
      this.dummy.position.set(flareX + 0.42, 0.16, flareZ + 0.32);
      this.dummy.rotation.set(0, this.time * 2.5, 0);
      this.dummy.scale.set(0.18 * pulse, 0.22 * pulse, 0.18 * pulse);
      this.dummy.updateMatrix();
      this.npcGlowMesh.setMatrixAt(rig.glowSlotIndex, this.dummy.matrix);
      this.tmpColor.setHex(0xff551a);
      this.npcGlowMesh.setColorAt(rig.glowSlotIndex, this.tmpColor);
      glowActive = true;
    } else {
      this.npcGlowMesh.setMatrixAt(rig.glowSlotIndex, this.zeroMat);
    }

    matrixDirty = true;
    return { matrixDirty, colorDirty, glowActive };
  }

  private isBreathCold(state: GameStateSnapshot): boolean {
    return state.weather.outsideTempC <= FOOTPRINT_WARMTH_SPEC.breathThresholdTempC;
  }

  private isOutdoorsXZ(x: number, z: number): boolean {
    return (
      x < BUNKER_BOUNDS.minX - 0.05 ||
      x > BUNKER_BOUNDS.maxX + 0.05 ||
      z < BUNKER_BOUNDS.minZ - 0.05 ||
      z > BUNKER_BOUNDS.maxZ + 0.05
    );
  }

  /**
   * v15.0 Syncs reduced-motion damping for -40°C cold-breath plumes (slower cadence & gentler drift/expansion).
   */
  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = Boolean(enabled);
  }

  /**
   * v15.0 Zero-allocation debug readout for -40°C wind-drifted cold-breath mist plumes (+0 draw calls).
   */
  public getBreathDebug(): {
    activeBreathPuffs: number;
    huskyBreathActive: boolean;
    survivorBreathActive: boolean;
    reducedMotionDamped: boolean;
  } {
    let active = 0;
    for (let i = 0; i < BREATH_POOL_SIZE; i++) {
      const p = this.puffs[i];
      if (p.life > 0 && p.isBreath) {
        active++;
      }
    }
    this.breathDebugScratch.activeBreathPuffs = active;
    this.breathDebugScratch.huskyBreathActive = this.huskyBreathActive;
    this.breathDebugScratch.survivorBreathActive = this.survivorBreathActive;
    this.breathDebugScratch.reducedMotionDamped = this.reducedMotion;
    return this.breathDebugScratch;
  }

  private spawnPuff(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    baseScale = 0.22,
    maxLife = 1.35,
    expandScale = 0.55,
    peakOpacity = 0.68,
    windFactor = 0.34,
    isBreath = true,
  ): void {
    let slotIdx = -1;
    for (let i = 0; i < BREATH_POOL_SIZE; i++) {
      const idx = (this.puffCursor + i) % BREATH_POOL_SIZE;
      if (this.puffs[idx].life <= 0) {
        slotIdx = idx;
        break;
      }
    }
    if (slotIdx < 0) {
      slotIdx = this.puffCursor;
    }
    this.puffCursor = (slotIdx + 1) % BREATH_POOL_SIZE;

    const p = this.puffs[slotIdx];
    p.maxLife = maxLife;
    p.life = maxLife;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.windFactor = windFactor;
    p.curlPhase = (slotIdx * 1.37) % (Math.PI * 2);
    p.baseScale = baseScale;
    p.expandScale = expandScale;
    p.peakOpacity = peakOpacity;
    p.isBreath = isBreath;
  }

  private spawnSparkles(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    count: number,
    upSpeed = 2.4,
  ): void {
    this.tmpColor.setHex(colorHex);
    for (let i = 0; i < count; i++) {
      const idx = this.sparkleCursor;
      this.sparkleCursor = (this.sparkleCursor + 1) % SPARKLE_POOL_SIZE;
      const sp = this.sparkles[idx];
      sp.x = x + (Math.random() - 0.5) * 0.5;
      sp.y = y + Math.random() * 0.4;
      sp.z = z + (Math.random() - 0.5) * 0.5;
      sp.rx = Math.random() * Math.PI;
      sp.ry = Math.random() * Math.PI;
      const a = Math.random() * Math.PI * 2;
      const r = 0.5 + Math.random() * 1.1;
      sp.vx = Math.cos(a) * r;
      sp.vy = upSpeed * (0.6 + Math.random() * 0.7);
      sp.vz = Math.sin(a) * r;
      sp.maxLife = 1.0;
      sp.life = 0.65 + Math.random() * 0.35;
      this.sparkleMesh.setColorAt(idx, this.tmpColor);
    }
    if (this.sparkleMesh.instanceColor) this.sparkleMesh.instanceColor.needsUpdate = true;
  }

  consumeEvents(events: GameEvent[], state: GameStateSnapshot): void {
    for (const ev of events) {
      if (ev.type === 'feed' || ev.type === 'heal') {
        const rig = ev.targetId ? this.survivors.get(ev.targetId) : undefined;
        const sx = rig && rig.wasVisible ? rig.root.position.x : (ev.x ?? 0);
        const sz = rig && rig.wasVisible ? rig.root.position.z : (ev.z ?? 0);
        const color = ev.type === 'heal' ? 0x4ade80 : 0xfbbf24;
        this.spawnSparkles(sx, 1.35, sz, color, 10, 2.2);
      } else if (ev.type === 'chop') {
        const px = ev.x ?? state.player.x + Math.sin(state.player.facing) * 0.7;
        const pz = ev.z ?? state.player.z + Math.cos(state.player.facing) * 0.7;
        const resColor = ev.resource ? RESOURCE_META[ev.resource].hex : 0xd97706;
        this.spawnSparkles(px, 0.9, pz, resColor, 7, 2.8);
      } else if (ev.type === 'pickup') {
        const resColor = ev.resource ? RESOURCE_META[ev.resource].hex : 0xfde047;
        this.spawnSparkles(state.player.x, 1.25, state.player.z, resColor, 6, 2.0);
      } else if (ev.type === 'job_changed' || ev.type === 'npc_work') {
        const rig = ev.targetId ? this.survivors.get(ev.targetId) : undefined;
        const sx = rig && rig.wasVisible ? rig.root.position.x : (ev.x ?? 0);
        const sz = rig && rig.wasVisible ? rig.root.position.z : (ev.z ?? 0);
        const col = ev.type === 'job_changed' ? 0x38bdf8 : 0xfde047;
        this.spawnSparkles(sx, 1.3, sz, col, ev.type === 'job_changed' ? 7 : 5, 1.9);
      } else if (ev.type === 'survivor_escort') {
        const px = ev.x ?? state.player.x;
        const pz = ev.z ?? state.player.z;
        this.spawnSparkles(px, 1.4, pz, 0x22c55e, 10, 2.5);
      } else if (ev.type === 'survivor_rescued') {
        const px = ev.x ?? 0;
        const pz = ev.z ?? 1.8;
        this.spawnSparkles(px, 1.5, pz, 0xfacc15, 14, 2.8);
      } else if (ev.type === 'sled_built') {
        const sx = ev.x ?? state.sled?.x ?? state.player.x;
        const sz = ev.z ?? state.sled?.z ?? state.player.z;
        this.spawnSparkles(sx, 0.78, sz, 0xfbbf24, 14, 2.6);
      } else if (ev.type === 'flare_launched') {
        const fx = ev.x ?? FLARE_SPEC.launchX;
        const fz = ev.z ?? FLARE_SPEC.launchZ;
        this.spawnSparkles(fx, FLARE_SPEC.launchY + 0.35, fz, 0xff2e44, 18, 3.6);
      } else if (ev.type === 'boarding_cheer') {
        const bx = ev.x ?? state.boarding?.padX ?? RESCUE_LANDING.padX;
        const bz = ev.z ?? state.boarding?.padZ ?? RESCUE_LANDING.padZ;
        this.spawnSparkles(bx, 1.45, bz, 0xfacc15, 12, 3.0);
        this.spawnSparkles(bx, 1.35, bz, 0x4ade80, 10, 2.6);
      } else if (ev.type === 'dog_bark') {
        const dx = ev.x ?? state.sledDog?.x ?? state.player.x;
        const dz = ev.z ?? state.sledDog?.z ?? state.player.z;
        this.spawnSparkles(dx, 0.72, dz, 0x38bdf8, 10, 2.5);
      } else if (ev.type === 'sled_dog') {
        const dx = ev.x ?? state.sledDog?.x ?? state.player.x;
        const dz = ev.z ?? state.sledDog?.z ?? state.player.z;
        this.spawnSparkles(dx, 0.8, dz, 0xfbbf24, 12, 2.4);
      } else if (ev.type === 'dog_happy') {
        const dx = ev.x ?? state.sledDog?.x ?? state.player.x;
        const dz = ev.z ?? state.sledDog?.z ?? state.player.z;
        const dy = (state.sledDog?.insideBunker ? 0.08 : sampleSnowHeight(dx, dz)) + 0.78;
        this.spawnSparkles(dx, dy, dz, 0xfb7185, 8, 2.3);
        this.spawnSparkles(dx, dy + 0.14, dz, 0xfde047, 5, 1.9);
      } else if (ev.type === 'cache_sniff') {
        const sx = ev.x ?? state.sledDog?.x ?? state.player.x;
        const sz = ev.z ?? state.sledDog?.z ?? state.player.z;
        const sy = sampleSnowHeight(sx, sz);
        this.spawnSparkles(sx, sy + 0.55, sz, 0xfacc15, 8, 2.2);
        this.spawnPuff(
          sx,
          sy + 0.25,
          sz,
          state.weather.windX * 0.2,
          0.45,
          state.weather.windZ * 0.2,
          0.24,
          0.85,
          0.42,
          0.48,
          0.18,
          false,
        );
      } else if (ev.type === 'snow_dig') {
        const cx = ev.x ?? state.player.x;
        const cz = ev.z ?? state.player.z;
        const cy = sampleSnowHeight(cx, cz);
        this.spawnSparkles(cx, cy + 0.65, cz, 0xfacc15, 10, 2.9);
        this.spawnSparkles(cx, cy + 0.5, cz, 0x38bdf8, 6, 2.4);
      }
    }
  }

  public reset(): void {
    this.resetTransientState();
    this.lastStateElapsed = -1;
  }

  private resetTransientState(): void {
    this.hasInitFacing = false;
    this.hasInitSled = false;
    this.hasInitDog = false;
    this.dogMoveBlend = 0;
    this.lastDogAnimPhase = 0;
    this.dogJoySpinElapsed = 0;
    this.dogJoySparkleTimer = 0;
    this.dogSniffPuffTimer = 0;
    this.dogActiveBadge = null;
    this.dogBatchMesh.visible = false;
    this.zeroAllInstances(this.dogBatchMesh);
    this.dogGuardRingMesh.visible = false;
    this.dogGuardRingMat.uniforms.uBarkPulse.value = 0;
    this.dogGuardRingMat.uniforms.uJoyPulse.value = 0;
    this.dogGuardRingMat.uniforms.uSniffPulse.value = 0;
    this.dogBadgeSprite.visible = false;
    this.dogHitbox.visible = false;
    this.dogHitbox.scale.set(0, 0, 0);
    this.dogRig.root.position.set(0, -100, 0);
    this.lastCargoSig = '';
    this.lastSledCargoSig = '';
    this.sledGroup.visible = false;
    this.sledRopeMesh.visible = false;
    this.sledCargoMesh.count = 0;
    this.sledCargoMesh.visible = false;

    this.heroBreathTimer = 0.22;
    this.dogBreathTimer = 0.25;
    this.prevHeroBreathEligible = false;
    this.prevDogBreathEligible = false;
    this.huskyBreathActive = false;
    this.survivorBreathActive = false;
    this.puffCursor = 0;
    let sIdx = 0;
    for (const rig of this.survivors.values()) {
      rig.breathTimer = 0.32 + sIdx * 0.26;
      sIdx++;
    }
    let dIdx = 0;
    for (const rig of this.distressRigs.values()) {
      rig.breathTimer = 0.28 + dIdx * 0.38;
      dIdx++;
    }

    for (let i = 0; i < BREATH_POOL_SIZE; i++) {
      this.puffs[i].life = 0;
      this.puffs[i].isBreath = false;
      this.puffOpacityAttr.setX(i, 0);
    }
    this.puffMesh.visible = false;
    this.zeroAllInstances(this.puffMesh);
    this.puffOpacityAttr.needsUpdate = true;

    for (let i = 0; i < SPARKLE_POOL_SIZE; i++) {
      this.sparkles[i].life = 0;
    }
    this.sparkleMesh.visible = false;
    this.zeroAllInstances(this.sparkleMesh);
  }

  update(state: GameStateSnapshot, dt: number, cutawayAlpha = 1, reducedMotion?: boolean): void {
    if (reducedMotion !== undefined && reducedMotion !== this.reducedMotion) {
      this.reducedMotion = Boolean(reducedMotion);
    }
    const safeDt = Math.min(dt, 0.1);
    this.time += safeDt;

    if (this.lastStateElapsed > 0.5 && state.elapsedRealSec < 0.25) {
      this.resetTransientState();
    }
    this.lastStateElapsed = state.elapsedRealSec;

    this.updateHero(state, safeDt);
    this.updateTowedSled(state, safeDt);
    this.updateSledDog(state, safeDt, cutawayAlpha);
    this.updateAllNpcs(state, safeDt, cutawayAlpha);
    this.updatePuffs(safeDt, state.weather.windX, state.weather.windZ);
    this.updateSparkles(safeDt);
  }

  private updateHero(state: GameStateSnapshot, dt: number): void {
    const p = state.player;
    const isVictory = state.mode === 'victory';
    const playerBoarded = isVictory && Boolean(state.boarding?.playerBoarded);
    const groundY = p.insideBunker ? 0 : sampleSnowHeight(p.x, p.z);
    this.hero.root.position.set(p.x, groundY, p.z);

    if (!this.hasInitFacing) {
      this.smoothedHeroFacing = p.facing;
      this.hasInitFacing = true;
    } else {
      let diff = p.facing - this.smoothedHeroFacing;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.smoothedHeroFacing += diff * (1 - Math.exp(-16 * dt));
    }
    this.hero.root.rotation.y = this.smoothedHeroFacing;

    this.hero.bodyPivot.position.set(0, 0, 0);
    this.hero.bodyPivot.rotation.set(0, 0, 0);
    this.hero.torsoPivot.rotation.set(0, 0, 0);
    this.hero.headPivot.rotation.set(0, 0, 0);
    this.hero.leftArmPivot.rotation.set(0, 0, 0);
    this.hero.rightArmPivot.rotation.set(0, 0, 0);
    this.hero.leftLegPivot.rotation.set(0, 0, 0);
    this.hero.rightLegPivot.rotation.set(0, 0, 0);

    const anim = p.animState;
    this.heroToolGroup.visible = !isVictory && (anim === 'chop' || anim === 'hammer');
    this.heroFrozenShell.visible = !isVictory && anim === 'frozen';

    if (playerBoarded) {
      // Energetic victory celebration jump with both arms raised inside the chopper searchlight!
      const hop = Math.abs(Math.sin(this.time * 8.2));
      const wave = Math.sin(this.time * 14.5);
      this.hero.bodyPivot.position.y = hop * 0.28;
      this.hero.leftArmPivot.rotation.set(-2.65, 0, 0.36 + wave * 0.34);
      this.hero.rightArmPivot.rotation.set(-2.65, 0, -0.36 + wave * 0.34);
      this.hero.leftLegPivot.rotation.x = hop * 0.26;
      this.hero.rightLegPivot.rotation.x = -hop * 0.26;
      this.hero.headPivot.rotation.x = -0.14;
    } else if (anim === 'walk') {
      const stride = Math.sin(p.walkPhase);
      const bounce = Math.abs(Math.sin(p.walkPhase)) * 0.065;
      this.hero.bodyPivot.position.y = bounce;
      this.hero.torsoPivot.rotation.x = 0.14;
      this.hero.torsoPivot.rotation.y = stride * 0.09;
      this.hero.leftLegPivot.rotation.x = stride * 0.72;
      this.hero.rightLegPivot.rotation.x = -stride * 0.72;
      this.hero.leftArmPivot.rotation.x = -stride * 0.62;
      this.hero.rightArmPivot.rotation.x = stride * 0.62;
      this.hero.headPivot.rotation.x = -0.06;
    } else if (anim === 'chop' || anim === 'hammer') {
      this.heroSwingPhase += dt * (anim === 'hammer' ? 11.5 : 8.5);
      const cycle = p.actionTimer > 0 ? p.actionTimer * Math.PI * 2 : this.heroSwingPhase;
      const swing = Math.sin(cycle);
      this.hero.bodyPivot.position.y = -Math.max(0, -swing) * 0.07;
      this.hero.torsoPivot.rotation.x = 0.24 - swing * 0.22;
      this.hero.torsoPivot.rotation.y = -0.22 + swing * 0.35;
      this.hero.rightArmPivot.rotation.x = -1.65 - swing * 1.15;
      this.hero.rightArmPivot.rotation.z = -0.18;
      this.hero.leftArmPivot.rotation.x = -1.35 - swing * 0.95;
      this.hero.leftArmPivot.rotation.z = 0.32;
      this.hero.leftLegPivot.rotation.x = 0.18;
      this.hero.rightLegPivot.rotation.x = -0.18;
    } else if (anim === 'stoke') {
      const push = Math.sin(this.time * 9.5);
      this.hero.torsoPivot.rotation.x = 0.32 + push * 0.08;
      this.hero.leftArmPivot.rotation.x = -0.95 + push * 0.25;
      this.hero.rightArmPivot.rotation.x = -0.95 - push * 0.25;
      this.hero.leftArmPivot.rotation.z = 0.2;
      this.hero.rightArmPivot.rotation.z = -0.2;
    } else if (anim === 'frozen') {
      const tremor = Math.sin(this.time * 24) * 0.015;
      this.hero.bodyPivot.position.set(tremor, -0.06, 0);
      this.hero.torsoPivot.rotation.x = 0.38;
      this.hero.headPivot.rotation.x = 0.26;
      this.hero.leftArmPivot.rotation.set(-0.9, 0, 0.55);
      this.hero.rightArmPivot.rotation.set(-0.9, 0, -0.55);
    } else {
      const breath = Math.sin(this.time * 2.4);
      this.hero.bodyPivot.position.y = breath * 0.018;
      this.hero.headPivot.rotation.y = Math.sin(this.time * 0.9) * 0.16;
      this.hero.leftArmPivot.rotation.z = 0.08 + breath * 0.02;
      this.hero.rightArmPivot.rotation.z = -0.08 - breath * 0.02;
      if (p.bodyWarmth < 35) {
        this.hero.bodyPivot.position.x = Math.sin(this.time * 34) * 0.02;
      }
    }

    // Update live 3D backpack cargo InstancedMesh (only uploads when backpack changes)
    const cCoal = Math.max(0, Math.floor(p.backpack.coal));
    const cWood = Math.max(0, Math.floor(p.backpack.wood));
    const cFood = Math.max(0, Math.floor(p.backpack.food));
    const cMeds = Math.max(0, Math.floor(p.backpack.meds));
    const cargoSig = `${cCoal}|${cWood}|${cFood}|${cMeds}`;

    if (cargoSig !== this.lastCargoSig) {
      this.lastCargoSig = cargoSig;
      this.cargoItemsBuffer.length = 0;
      const counts: [ResourceType, number][] = [
        ['coal', cCoal],
        ['wood', cWood],
        ['food', cFood],
        ['meds', cMeds],
      ];
      for (const [res, amt] of counts) {
        for (let c = 0; c < amt && this.cargoItemsBuffer.length < CARGO_CAPACITY; c++) {
          this.cargoItemsBuffer.push(res);
        }
      }

      const count = this.cargoItemsBuffer.length;
      this.cargoMesh.count = count;
      this.cargoMesh.visible = count > 0;
      for (let i = 0; i < count; i++) {
        const res = this.cargoItemsBuffer[i];
        const col = i % 2;
        const row = Math.floor(i / 2);
        this.dummy.position.set(col === 0 ? -0.095 : 0.095, 0.26 + row * 0.145, -0.01);
        this.dummy.rotation.set(0, ((i % 3) - 1) * 0.08, 0);
        if (res === 'wood') {
          this.dummy.scale.set(0.17 * 1.1, 0.13 * 0.78, 0.16 * 1.15);
        } else if (res === 'meds') {
          this.dummy.scale.set(0.17 * 0.95, 0.13 * 0.85, 0.16 * 0.85);
        } else {
          this.dummy.scale.set(0.17, 0.13, 0.16);
        }
        this.dummy.updateMatrix();
        this.cargoMesh.setMatrixAt(i, this.dummy.matrix);
        this.tmpColor.setHex(RESOURCE_META[res].hex);
        this.cargoMesh.setColorAt(i, this.tmpColor);
      }
      if (count > 0) {
        this.cargoMesh.instanceMatrix.needsUpdate = true;
        if (this.cargoMesh.instanceColor) this.cargoMesh.instanceColor.needsUpdate = true;
      }
    }

    // Sync unified Hero articulated body InstancedMesh (1 draw call!)
    this.hero.root.updateMatrixWorld(true);
    for (let i = 0; i < this.heroParts.length; i++) {
      const part = this.heroParts[i];
      this.tmpMat.multiplyMatrices(part.pivot.matrixWorld, part.localMat);
      this.heroBatchMesh.setMatrixAt(part.instanceIndex, this.tmpMat);
    }
    this.heroBatchMesh.instanceMatrix.needsUpdate = true;

    // v15.0 -40°C rhythmic wind-drifted cold-breath mist plumes outdoors (hidden indoors)
    const coldBreath = !p.insideBunker && this.isBreathCold(state) && anim !== 'frozen';
    if (coldBreath) {
      if (!this.prevHeroBreathEligible) {
        this.heroBreathTimer = Math.min(this.heroBreathTimer, 0.18);
      }
      this.heroBreathTimer -= dt;
      if (this.heroBreathTimer <= 0) {
        const cadenceMult = this.reducedMotion ? 1.75 : 1.0;
        const coldDepth = THREE.MathUtils.clamp((-state.weather.outsideTempC - 40) / 45, 0, 1);
        this.heroBreathTimer = (1.28 + Math.random() * 0.24) * cadenceMult;
        const fx = Math.sin(this.smoothedHeroFacing);
        const fz = Math.cos(this.smoothedHeroFacing);
        const mouthX = p.x + fx * 0.28;
        const mouthY = groundY + 1.44;
        const mouthZ = p.z + fz * 0.28;
        this.spawnPuff(
          mouthX,
          mouthY,
          mouthZ,
          fx * 0.44,
          0.26,
          fz * 0.44,
          0.28 + coldDepth * 0.08,
          1.42,
          0.58 + coldDepth * 0.18,
          0.70 + coldDepth * 0.14,
          0.34,
          true,
        );
        if (!this.reducedMotion) {
          this.spawnPuff(
            mouthX + fx * 0.1,
            mouthY + 0.05,
            mouthZ + fz * 0.1,
            fx * 0.56,
            0.34,
            fz * 0.56,
            0.19 + coldDepth * 0.05,
            1.12,
            0.44 + coldDepth * 0.12,
            0.54 + coldDepth * 0.1,
            0.42,
            true,
          );
        }
      }
    }
    this.prevHeroBreathEligible = coldBreath;
  }

  /**
   * v4.0 Updates the 3D Towed Steampunk Snow Sled, dynamic taut dual tow ropes,
   * and up to 9 stacked 3D cargo crate blocks (0 draw calls before built, 0 allocations!).
   */
  private updateTowedSled(state: GameStateSnapshot, dt: number): void {
    const sled = state.sled;
    if (!sled || !sled.built) {
      this.sledGroup.visible = false;
      this.sledRopeMesh.visible = false;
      this.hasInitSled = false;
      return;
    }

    this.sledGroup.visible = true;

    // Snap immediately on first build or large teleport; smooth follow otherwise
    const distFromPrev = Math.hypot(sled.x - this.smoothedSledX, sled.z - this.smoothedSledZ);
    if (!this.hasInitSled || distFromPrev > 4.5) {
      this.hasInitSled = true;
      this.smoothedSledX = sled.x;
      this.smoothedSledZ = sled.z;
      this.smoothedSledFacing = sled.facing;
    } else {
      const posAlpha = 1 - Math.exp(-15 * dt);
      const faceAlpha = 1 - Math.exp(-12 * dt);
      this.smoothedSledX += (sled.x - this.smoothedSledX) * posAlpha;
      this.smoothedSledZ += (sled.z - this.smoothedSledZ) * posAlpha;
      this.smoothedSledFacing = this.lerpFacing(this.smoothedSledFacing, sled.facing, faceAlpha);
    }

    const speedRatio = Math.min(1, sled.speed / 4.2);
    const bobY = Math.abs(Math.sin(this.time * 7.8)) * 0.026 * speedRatio;
    const pitchGlide = Math.sin(this.time * 7.8) * 0.035 * speedRatio;
    const rollGlide = Math.cos(this.time * 5.4) * 0.042 * speedRatio;
    const snowY = sampleSnowHeight(this.smoothedSledX, this.smoothedSledZ);

    this.sledGroup.position.set(this.smoothedSledX, snowY + bobY, this.smoothedSledZ);
    this.sledGroup.rotation.set(pitchGlide, this.smoothedSledFacing, rollGlide);

    // Update taut dual tow ropes stretching from Hero waist harness to Sled front crossbar (0 allocations!)
    const p = state.player;
    const heroSledDist = Math.hypot(p.x - this.smoothedSledX, p.z - this.smoothedSledZ);
    const showRopes = heroSledDist >= 0.32 && heroSledDist <= 4.8 && !p.insideBunker;
    this.sledRopeMesh.visible = showRopes;
    if (showRopes) {
      const heroY = sampleSnowHeight(p.x, p.z) + 0.78;
      const hSin = Math.sin(this.smoothedHeroFacing);
      const hCos = Math.cos(this.smoothedHeroFacing);
      const sSin = Math.sin(this.smoothedSledFacing);
      const sCos = Math.cos(this.smoothedSledFacing);

      for (let r = 0; r < 2; r++) {
        const side = r === 0 ? -1 : 1;
        // Hero waist-hip anchor (slightly behind torso)
        const hx = p.x + hCos * (side * 0.22) - hSin * 0.16;
        const hz = p.z - hSin * (side * 0.22) - hCos * 0.16;
        // Sled front crossbar attach point (local: side * 0.26, 0.26, 0.64)
        const sx = this.smoothedSledX + sCos * (side * 0.26) + sSin * 0.64;
        const sy = snowY + bobY + 0.26;
        const sz = this.smoothedSledZ - sSin * (side * 0.26) + sCos * 0.64;

        this.tmpVecA.set(hx, heroY, hz);
        this.tmpVecB.set(sx, sy, sz);
        this.tmpVecC.subVectors(this.tmpVecB, this.tmpVecA);
        const len = Math.max(0.05, this.tmpVecC.length());
        this.tmpVecC.divideScalar(len);
        this.tmpQuat.setFromUnitVectors(this.upAxis, this.tmpVecC);

        this.dummy.position.lerpVectors(this.tmpVecA, this.tmpVecB, 0.5);
        this.dummy.quaternion.copy(this.tmpQuat);
        this.dummy.scale.set(0.034, len, 0.034);
        this.dummy.updateMatrix();
        this.sledRopeMesh.setMatrixAt(r, this.dummy.matrix);
      }
      this.sledRopeMesh.instanceMatrix.needsUpdate = true;
    }

    // Update up to 9 stacked 3D cargo crate blocks reflecting player.backpack & sled.cargoLoad
    const bp = p.backpack;
    const cCoal = Math.max(0, Math.floor(bp.coal));
    const cWood = Math.max(0, Math.floor(bp.wood));
    const cFood = Math.max(0, Math.floor(bp.food));
    const cMeds = Math.max(0, Math.floor(bp.meds));
    const totalItems = cCoal + cWood + cFood + cMeds;
    const loadSlots = sled.cargoLoad > 0.015 ? Math.ceil(sled.cargoLoad * SLED_CARGO_CAPACITY) : 0;
    const targetCrates = Math.min(
      SLED_CARGO_CAPACITY,
      Math.max(loadSlots, totalItems > 0 ? Math.min(SLED_CARGO_CAPACITY, Math.ceil(totalItems / 4)) : 0),
    );
    const sledSig = `${targetCrates}|${cCoal}|${cWood}|${cFood}|${cMeds}`;

    if (sledSig !== this.lastSledCargoSig) {
      this.lastSledCargoSig = sledSig;
      this.sledCargoBuffer.length = 0;

      if (targetCrates > 0) {
        if (totalItems > 0) {
          // Distribute the 9 sled crate colors proportionally across carried resources
          const resList: [ResourceType, number][] = [
            ['wood', cWood],
            ['coal', cCoal],
            ['food', cFood],
            ['meds', cMeds],
          ];
          for (const [res, amt] of resList) {
            if (amt <= 0) continue;
            const share = Math.max(1, Math.round((amt / totalItems) * targetCrates));
            for (let k = 0; k < share && this.sledCargoBuffer.length < targetCrates; k++) {
              this.sledCargoBuffer.push(res);
            }
          }
          // Fill any rounding remainder with most abundant resource
          while (this.sledCargoBuffer.length < targetCrates) {
            const fallback: ResourceType =
              cWood >= cCoal && cWood >= cFood && cWood >= cMeds
                ? 'wood'
                : cCoal >= cFood && cCoal >= cMeds
                  ? 'coal'
                  : cFood >= cMeds
                    ? 'food'
                    : 'meds';
            this.sledCargoBuffer.push(fallback);
          }
        } else {
          const fallbackOrder: ResourceType[] = ['wood', 'coal', 'food', 'meds'];
          for (let k = 0; k < targetCrates; k++) {
            this.sledCargoBuffer.push(fallbackOrder[k % fallbackOrder.length]);
          }
        }
      }

      const count = this.sledCargoBuffer.length;
      this.sledCargoMesh.count = count;
      this.sledCargoMesh.visible = count > 0;

      // 2 neat stacked layers: 6 bottom crates (2x3) + 3 upper crates centered on top
      const crateSlots: readonly [number, number, number, number][] = [
        [-0.16, 0.36, -0.32, 0.04],
        [0.16, 0.36, -0.32, -0.05],
        [-0.16, 0.36, 0.0, -0.03],
        [0.16, 0.36, 0.0, 0.06],
        [-0.16, 0.36, 0.32, 0.05],
        [0.16, 0.36, 0.32, -0.04],
        [-0.13, 0.58, -0.18, -0.07],
        [0.14, 0.58, -0.02, 0.08],
        [-0.02, 0.58, 0.22, -0.05],
      ];

      for (let i = 0; i < count; i++) {
        const res = this.sledCargoBuffer[i];
        const [cx, cy, cz, ry] = crateSlots[i];
        this.dummy.position.set(cx, cy, cz);
        this.dummy.rotation.set(0, ry, 0);
        if (res === 'wood') {
          this.dummy.scale.set(0.28, 0.19, 0.28);
        } else if (res === 'coal') {
          this.dummy.scale.set(0.26, 0.22, 0.25);
        } else if (res === 'meds') {
          this.dummy.scale.set(0.24, 0.18, 0.22);
        } else {
          this.dummy.scale.set(0.26, 0.21, 0.25);
        }
        this.dummy.updateMatrix();
        this.sledCargoMesh.setMatrixAt(i, this.dummy.matrix);
        // Coal gets a warm ember-tinted dark charcoal so it pops clearly on the oak deck
        this.tmpColor.setHex(res === 'coal' ? 0x2d3340 : RESOURCE_META[res].hex);
        this.sledCargoMesh.setColorAt(i, this.tmpColor);
      }

      if (count > 0) {
        this.sledCargoMesh.instanceMatrix.needsUpdate = true;
        if (this.sledCargoMesh.instanceColor) this.sledCargoMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /**
   * v7.0 Updates the 3D Articulated Arctic Husky companion ("风雪"):
   * smooth follow trot, wolf-barking deterrence crouch & cyan shockwave ring,
   * cozy hearth nap curling beside the stove (cutaway-aware), and helicopter boarding celebration.
   */
  private updateSledDog(state: GameStateSnapshot, dt: number, cutawayAlpha: number): void {
    const dog = state.sledDog;
    if (!dog || !dog.adopted || dog.behavior === 'inactive') {
      if (this.dogBatchMesh.visible) {
        this.dogBatchMesh.visible = false;
        this.zeroAllInstances(this.dogBatchMesh);
      }
      this.dogGuardRingMesh.visible = false;
      this.dogBadgeSprite.visible = false;
      this.dogHitbox.visible = false;
      this.dogHitbox.scale.set(0, 0, 0);
      this.dogActiveBadge = null;
      this.hasInitDog = false;
      this.dogMoveBlend = 0;
      this.dogJoySpinElapsed = 0;
      this.huskyBreathActive = false;
      this.prevDogBreathEligible = false;
      return;
    }

    const rig = this.dogRig;
    const distFromPrev = Math.hypot(dog.x - this.smoothedDogX, dog.z - this.smoothedDogZ);
    if (!this.hasInitDog || distFromPrev > 5.0) {
      this.hasInitDog = true;
      this.smoothedDogX = dog.x;
      this.smoothedDogZ = dog.z;
      this.smoothedDogFacing = dog.facing;
      this.lastDogAnimPhase = dog.animPhase;
      this.dogMoveBlend = 0;
    } else {
      const posAlpha = 1 - Math.exp(-13.5 * dt);
      const faceAlpha = 1 - Math.exp(-14.0 * dt);
      this.smoothedDogX += (dog.x - this.smoothedDogX) * posAlpha;
      this.smoothedDogZ += (dog.z - this.smoothedDogZ) * posAlpha;
      this.smoothedDogFacing = this.lerpFacing(this.smoothedDogFacing, dog.facing, faceAlpha);
    }

    const phaseSpeed = dt > 0.0001 ? Math.abs(dog.animPhase - this.lastDogAnimPhase) / dt : 0;
    this.lastDogAnimPhase = dog.animPhase;
    const rawMove = Math.min(1, Math.max(distFromPrev * 4.5, (phaseSpeed - 0.8) / 5.0));
    this.dogMoveBlend += (rawMove - this.dogMoveBlend) * Math.min(1, dt * 10.0);

    const isInside = dog.insideBunker || dog.behavior === 'hearth_nap';
    const groundY = isInside ? 0.08 : sampleSnowHeight(this.smoothedDogX, this.smoothedDogZ);
    rig.root.position.set(this.smoothedDogX, groundY, this.smoothedDogZ);
    rig.root.rotation.set(0, this.smoothedDogFacing, 0);

    // Reset articulated joints to neutral standing pose before applying state pose
    rig.bodyPivot.position.set(0, 0, 0);
    rig.bodyPivot.rotation.set(0, 0, 0);
    rig.bodyPivot.scale.set(1, 1, 1);
    rig.headPivot.position.set(0, 0.48, 0.32);
    rig.headPivot.rotation.set(0, 0, 0);
    rig.tailPivot.position.set(0, 0.47, -0.32);
    rig.tailPivot.rotation.set(0, 0, 0);
    rig.scarfTailPivot.rotation.set(0, 0, 0);
    rig.flPivot.rotation.set(0, 0, 0);
    rig.frPivot.rotation.set(0, 0, 0);
    rig.blPivot.rotation.set(0, 0, 0);
    rig.brPivot.rotation.set(0, 0, 0);

    const t = this.time;
    const barkPulse = Math.max(0, Math.min(1, dog.barkPulse));
    let showRing = false;
    let ringScale = 0.82;
    let ringBarkUniform = 0;
    let ringJoyUniform = 0;
    let ringSniffUniform = 0;
    let badgeKey: BadgeKey | null = null;
    let badgeUrgent = false;

    if (dog.behavior !== 'pet_joy') {
      this.dogJoySpinElapsed = 0;
    }

    if (dog.behavior === 'pet_joy') {
      // v8.0 Joyful 360° spin in place + bouncy vertical hop + high-frequency tail wag + warm rose-gold ring & ❤️ badge!
      this.dogJoySpinElapsed += dt;
      const spinYaw = this.dogJoySpinElapsed * Math.PI * 2.25;
      const hop = Math.abs(Math.sin(t * 10.6));
      rig.bodyPivot.position.set(0, hop * 0.24, 0);
      rig.bodyPivot.rotation.set(-0.12 * hop, spinYaw, Math.sin(t * 10.6) * 0.08);

      // Playfully tucked paws during joyful bounce
      rig.flPivot.rotation.set(-0.36 - hop * 0.42, 0, 0.08);
      rig.frPivot.rotation.set(-0.36 - hop * 0.42, 0, -0.08);
      rig.blPivot.rotation.set(0.24 + hop * 0.26, 0, 0.05);
      rig.brPivot.rotation.set(0.24 + hop * 0.26, 0, -0.05);

      // Happy upward head tilt + rapid tail wag + fluttering arctic scarf
      rig.headPivot.rotation.set(-0.24 - hop * 0.10, Math.sin(t * 8.0) * 0.16, Math.sin(t * 11.2) * 0.12);
      rig.tailPivot.rotation.set(-0.22, 0, Math.sin(t * 26.0) * 0.65);
      rig.scarfTailPivot.rotation.set(-0.14 - hop * 0.12, Math.sin(t * 18.0) * 0.42, 0);

      showRing = !isInside || cutawayAlpha > 0.35;
      ringJoyUniform = 1.0;
      ringScale = 0.96 + hop * 0.18;
      badgeKey = 'dog_heart';
      badgeUrgent = true;

      // Occasional warm rose-gold heart sparkle while spinning (zero new allocations)
      this.dogJoySparkleTimer -= dt;
      if (this.dogJoySparkleTimer <= 0) {
        this.dogJoySparkleTimer = 0.36;
        this.spawnSparkles(this.smoothedDogX, groundY + 0.72, this.smoothedDogZ, 0xfb7185, 3, 2.0);
      }
    } else if (dog.behavior === 'sniff_cache') {
      // v8.0 Nose pitched down sniffing snow + alternating rapid front-paw digging motion + golden aura ring & 👃 嗅到补给! badge
      const digL = Math.sin(t * 21.0);
      const digR = Math.sin(t * 21.0 + Math.PI);
      const digBounce = Math.abs(digL) * 0.026;
      rig.bodyPivot.position.set(0, -0.052 + digBounce, 0);
      rig.bodyPivot.rotation.set(0.18, 0, digL * 0.045);

      // Nose pitched down toward snow sweeping left-right sniffing buried supply cache
      rig.headPivot.position.set(0, 0.39, 0.35);
      rig.headPivot.rotation.set(0.58 + Math.sin(t * 14.5) * 0.09, Math.sin(t * 8.2) * 0.22, 0);

      // Alternating rapid front-paw digging motion; hind legs braced on snow
      rig.flPivot.rotation.set(-0.52 + digL * 0.64, 0, 0.08);
      rig.frPivot.rotation.set(-0.52 + digR * 0.64, 0, -0.08);
      rig.blPivot.rotation.set(0.28, 0, 0.06);
      rig.brPivot.rotation.set(0.28, 0, -0.06);

      // Excited high tail wag + lively scarf flutter
      rig.tailPivot.rotation.set(-0.20, 0, Math.sin(t * 19.5) * 0.48);
      rig.scarfTailPivot.rotation.set(0.08, Math.sin(t * 15.0) * 0.26, 0);

      showRing = !isInside;
      ringSniffUniform = 1.0;
      ringScale = 1.12 + Math.sin(t * 6.5) * 0.10;
      badgeKey = 'dog_sniff';
      badgeUrgent = true;

      // Subtle kicked-up snow puff behind front paws using pooled breath puffs (0 allocations!)
      if (!isInside) {
        this.dogSniffPuffTimer -= dt;
        if (this.dogSniffPuffTimer <= 0) {
          this.dogSniffPuffTimer = 0.32 + Math.random() * 0.14;
          const fx = Math.sin(this.smoothedDogFacing);
          const fz = Math.cos(this.smoothedDogFacing);
          this.spawnPuff(
            this.smoothedDogX + fx * 0.18 + (Math.random() - 0.5) * 0.22,
            groundY + 0.16,
            this.smoothedDogZ + fz * 0.18 + (Math.random() - 0.5) * 0.22,
            -fx * 0.85 + state.weather.windX * 0.18,
            0.55 + Math.random() * 0.25,
            -fz * 0.85 + state.weather.windZ * 0.18,
            0.16,
            0.65,
            0.34,
            0.44,
            0.16,
            false,
          );
        }
      }
    } else if (dog.behavior === 'hearth_nap') {
      // Curled snugly on warm indoor wood/hearth floor (belly resting around y ~ 0.15-0.19)
      const breath = Math.sin(t * 1.85);
      rig.bodyPivot.position.set(0, -0.175, 0);
      rig.bodyPivot.rotation.set(0, 0.25, 0.05);
      rig.bodyPivot.scale.set(1.04 + breath * 0.032, 0.92 - breath * 0.024, 0.96 + breath * 0.025);

      // Legs tucked neatly alongside belly so paws stay cleanly above the floor
      rig.flPivot.rotation.set(-1.32, 0, 0.14);
      rig.frPivot.rotation.set(-1.32, 0, -0.14);
      rig.blPivot.rotation.set(1.32, 0, 0.14);
      rig.brPivot.rotation.set(1.32, 0, -0.14);

      // Head curled gently to the side, resting comfortably
      rig.headPivot.position.set(0.06, 0.39, 0.29);
      rig.headPivot.rotation.set(0.32 + breath * 0.03, -0.58, 0.14);

      // Tail curled softly around flank
      rig.tailPivot.rotation.set(0.52, 0.62, 0.44 + breath * 0.05);
      rig.scarfTailPivot.rotation.set(0.18, 0.15, 0);

      showRing = false;
      badgeKey = 'job_rest';
    } else if (dog.behavior === 'bark_wolf') {
      // Crouched forward facing wolf, head tilted up barking rhythmically!
      const barkWave = Math.max(0, Math.sin(t * 16.5));
      const lungeBounce = barkWave * 0.045;
      rig.bodyPivot.position.set(0, -0.025 + lungeBounce, 0);
      rig.bodyPivot.rotation.set(0.13 - barkWave * 0.05, 0, 0);

      // Braced stance with paws firmly planted on snow
      rig.flPivot.rotation.set(-0.24, 0, 0.08);
      rig.frPivot.rotation.set(-0.24, 0, -0.08);
      rig.blPivot.rotation.set(0.24, 0, 0.06);
      rig.brPivot.rotation.set(0.24, 0, -0.06);

      // Head tilted up barking + rapid scarf flutter + alert wagging tail
      rig.headPivot.rotation.set(-0.28 - barkWave * 0.28, Math.sin(t * 9.0) * 0.08, 0);
      rig.tailPivot.rotation.set(-0.18, 0, Math.sin(t * 17.5) * 0.42);
      rig.scarfTailPivot.rotation.set(-0.12 - barkWave * 0.15, Math.sin(t * 19.0) * 0.36, 0);

      showRing = !isInside;
      ringBarkUniform = Math.max(0.55, barkPulse);
      ringScale = 1.05 + barkPulse * 0.52;
      badgeKey = 'dog_bark';
      badgeUrgent = true;
    } else if (dog.behavior === 'boarding_celebrate') {
      // Joyful hopping & rapid tail wagging right near the hero & rescue helicopter!
      const hop = Math.abs(Math.sin(t * 9.2));
      rig.bodyPivot.position.set(0, hop * 0.23, 0);
      rig.bodyPivot.rotation.set(-0.14 * hop, 0, Math.sin(t * 9.2) * 0.06);
      rig.flPivot.rotation.set(-0.32 - hop * 0.44, 0, 0);
      rig.frPivot.rotation.set(-0.32 - hop * 0.44, 0, 0);
      rig.blPivot.rotation.set(0.24 + hop * 0.28, 0, 0);
      rig.brPivot.rotation.set(0.24 + hop * 0.28, 0, 0);
      rig.headPivot.rotation.set(-0.22 - hop * 0.12, Math.sin(t * 6.5) * 0.18, 0);
      rig.tailPivot.rotation.set(-0.15, 0, Math.sin(t * 19.0) * 0.55);
      rig.scarfTailPivot.rotation.set(-0.1, Math.sin(t * 14.0) * 0.32, 0);

      showRing = false;
      badgeKey = 'rescue_cheer';
      badgeUrgent = true;
    } else {
      // 'follow': Jaunty bouncy trot synced to animPhase, diagonal quadruped stride, perked ears & wagging tail
      const stride = Math.sin(dog.animPhase);
      const move = this.dogMoveBlend;
      const bounce = Math.abs(stride) * 0.052 * move + Math.sin(t * 2.8) * 0.01;
      rig.bodyPivot.position.set(0, Math.max(0, bounce), 0);
      rig.bodyPivot.rotation.set(0.05 * move, 0, stride * 0.035 * move);

      const swing = stride * 0.56 * move;
      rig.flPivot.rotation.x = swing;
      rig.brPivot.rotation.x = swing;
      rig.frPivot.rotation.x = -swing;
      rig.blPivot.rotation.x = -swing;

      rig.headPivot.rotation.set(
        -0.06 + Math.sin(dog.animPhase * 2) * 0.04 * move,
        Math.sin(t * 1.45) * 0.18 * (1 - move * 0.65),
        0,
      );
      rig.tailPivot.rotation.set(
        -0.08,
        0,
        Math.sin(t * (5.8 + move * 5.2)) * (0.30 + move * 0.16),
      );
      rig.scarfTailPivot.rotation.set(
        -0.05 * move,
        Math.sin(t * (6.0 + move * 7.5)) * (0.14 + move * 0.18),
        0,
      );

      showRing = !isInside;
      ringBarkUniform = barkPulse;
      ringScale = 0.84 + barkPulse * 0.65;
      if (barkPulse > 0.08) {
        badgeKey = 'dog_bark';
        badgeUrgent = true;
      }
    }

    // v15.0 -40°C rhythmic panting/breathing icy-white puffs from husky snout outdoors (hidden indoors)
    const dogBreathEligible = !isInside && this.isBreathCold(state);
    this.huskyBreathActive = dogBreathEligible;
    if (dogBreathEligible) {
      if (!this.prevDogBreathEligible) {
        this.dogBreathTimer = Math.min(this.dogBreathTimer, 0.2);
      }
      this.dogBreathTimer -= dt;
      if (this.dogBreathTimer <= 0) {
        const cadenceMult = this.reducedMotion ? 1.75 : 1.0;
        const coldDepth = THREE.MathUtils.clamp((-state.weather.outsideTempC - 40) / 45, 0, 1);
        const isBarking = dog.behavior === 'bark_wolf';
        const baseInterval = isBarking
          ? 0.52 + Math.random() * 0.16
          : 0.78 + Math.random() * 0.22;
        this.dogBreathTimer = baseInterval * cadenceMult;
        const fx = Math.sin(this.smoothedDogFacing);
        const fz = Math.cos(this.smoothedDogFacing);
        const snoutY =
          dog.behavior === 'sniff_cache'
            ? groundY + 0.42
            : isBarking
              ? groundY + 0.68
              : groundY + 0.58;
        const snoutFwd = dog.behavior === 'sniff_cache' ? 0.56 : 0.5;
        this.spawnPuff(
          this.smoothedDogX + fx * snoutFwd,
          snoutY,
          this.smoothedDogZ + fz * snoutFwd,
          fx * (isBarking ? 0.68 : 0.36),
          isBarking ? 0.34 : 0.22,
          fz * (isBarking ? 0.68 : 0.36),
          0.17 + coldDepth * 0.05,
          1.02,
          0.34 + coldDepth * 0.1,
          0.64 + coldDepth * 0.12,
          0.32,
          true,
        );
      }
    }
    this.prevDogBreathEligible = dogBreathEligible;

    // Sync clickable 3D husky raycast hitbox (0 draw calls; zero-scaled when hidden so Raycaster never hits through closed roof)
    const dogInteractable =
      state.mode === 'playing' && (!isInside || cutawayAlpha > 0.25);
    this.dogHitbox.visible = dogInteractable;
    if (dogInteractable) {
      this.dogHitbox.scale.set(1.25, 1.2, 1.4);
    } else {
      this.dogHitbox.scale.set(0, 0, 0);
    }
    const dogHitInfo = this.dogHitbox.userData.interactable as InteractableHit | undefined;
    if (dogHitInfo) {
      dogHitInfo.x = this.smoothedDogX;
      dogHitInfo.z = this.smoothedDogZ;
    }

    // Sync unified Husky InstancedMesh (1 draw call for all 24 parts!)
    rig.root.updateMatrixWorld(true);
    for (let i = 0; i < this.dogParts.length; i++) {
      const part = this.dogParts[i];
      this.tmpMat.multiplyMatrices(part.pivot.matrixWorld, part.localMat);
      this.dogBatchMesh.setMatrixAt(part.instanceIndex, this.tmpMat);
    }
    this.dogBatchMesh.visible = true;
    this.dogBatchMesh.instanceMatrix.needsUpdate = true;

    // Update loyal warm-cyan / rose-gold joy / golden sniff ring flat on snow
    this.dogGuardRingMesh.visible = showRing;
    if (showRing) {
      this.dogGuardRingMesh.position.set(this.smoothedDogX, groundY + 0.048, this.smoothedDogZ);
      this.dogGuardRingMesh.scale.set(ringScale, 1, ringScale);
      this.dogGuardRingMat.uniforms.uTime.value = t;
      this.dogGuardRingMat.uniforms.uBarkPulse.value = ringBarkUniform;
      this.dogGuardRingMat.uniforms.uJoyPulse.value = ringJoyUniform;
      this.dogGuardRingMat.uniforms.uSniffPulse.value = ringSniffUniform;
    }

    // Update pre-allocated overhead status badge (strictly cutaway-aware indoors!)
    const roofVisibility = isInside
      ? Math.max(0, Math.min(1, (cutawayAlpha - 0.25) / 0.4))
      : 1;
    if (!badgeKey || roofVisibility <= 0.02) {
      this.dogBadgeSprite.visible = false;
    } else {
      if (this.dogActiveBadge !== badgeKey) {
        this.dogActiveBadge = badgeKey;
        this.dogBadgeMat.map = this.badgeTextures[badgeKey];
        this.dogBadgeMat.needsUpdate = true;
      }
      this.dogBadgeSprite.visible = true;
      this.dogBadgeMat.opacity = roofVisibility * (badgeUrgent ? 1.0 : 0.92);
      const bob = Math.sin(t * (badgeUrgent ? 6.0 : 2.8)) * (badgeUrgent ? 0.08 : 0.04);
      const baseSc = badgeUrgent ? 0.72 : 0.56;
      const pulse = badgeUrgent ? 1 + Math.sin(t * 8.5) * 0.08 : 1;
      const yBase = dog.behavior === 'hearth_nap' ? 0.95 : 1.28;
      this.dogBadgeSprite.position.set(0, yBase + bob, 0);
      this.dogBadgeSprite.scale.set(baseSc * pulse, baseSc * pulse, 1);
    }
  }

  private resetRigJoints(rig: HumanoidRig): void {
    rig.bodyPivot.position.set(0, 0, 0);
    rig.bodyPivot.rotation.set(0, 0, 0);
    rig.torsoPivot.rotation.set(0, 0, 0);
    rig.headPivot.rotation.set(0, 0, 0);
    rig.leftArmPivot.rotation.set(0, 0, 0);
    rig.rightArmPivot.rotation.set(0, 0, 0);
    rig.leftLegPivot.rotation.set(0, 0, 0);
    rig.rightLegPivot.rotation.set(0, 0, 0);
  }

  private lerpFacing(current: number, target: number, alpha: number): number {
    let diff = target - current;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return current + diff * alpha;
  }

  private updateAllNpcs(state: GameStateSnapshot, dt: number, cutawayAlpha: number): void {
    let anyMatrixDirty = false;
    let anyColorDirty = false;
    let anyGlowActive = false;

    this.activeSurvivorIds.clear();
    const posLerp = 1 - Math.exp(-8.5 * dt);
    const faceLerp = 1 - Math.exp(-12 * dt);

    // 1. Active Bunker Survivors (up to 4) — plus 72h Victory Boarding Run & Celebration!
    const isVictory = state.mode === 'victory';
    const coldBreath = this.isBreathCold(state);
    const coldDepth = THREE.MathUtils.clamp((-state.weather.outsideTempC - 40) / 45, 0, 1);
    const cadenceMult = this.reducedMotion ? 1.75 : 1.0;
    let anySurvivorBreathActive = false;
    const padX = state.boarding?.padX ?? RESCUE_LANDING.padX;
    const padZ = state.boarding?.padZ ?? RESCUE_LANDING.padZ;
    let boardedSlotCounter = 0;

    for (let i = 0; i < state.survivors.length; i++) {
      const s = state.survivors[i];
      const rig = this.survivors.get(s.id);
      if (!rig) continue;

      this.activeSurvivorIds.add(s.id);
      rig.hitbox.visible = !isVictory;
      this.resetRigJoints(rig);

      const isBoarded = isVictory && s.alive && Boolean(s.boarded);
      const isSleeping = !isVictory && s.alive && !s.isMoving && s.mood === 'sleeping';

      let targetX = isSleeping ? rig.bedX : s.x;
      let targetZ = isSleeping ? rig.bedZ : s.z;
      let targetFacing = isSleeping ? Math.PI / 2 : s.facing;

      if (isBoarded) {
        // Position boarded survivors in a crisp semi-circle right at the chopper's open cabin doorway & golden searchlight!
        const slot = BOARDED_CHEER_SLOTS[boardedSlotCounter % BOARDED_CHEER_SLOTS.length];
        boardedSlotCounter++;
        targetX = padX + slot[0];
        targetZ = padZ + slot[1];
        // Face slightly toward the helicopter doorway / camera so celebratory jumps read clearly
        targetFacing = Math.atan2(padX - targetX, padZ - targetZ) * 0.45 + 0.35;
      }

      const groundY =
        targetZ > BUNKER_BOUNDS.maxZ + 0.1 ? sampleSnowHeight(targetX, targetZ) : 0;

      if (!rig.hasInitTransform) {
        rig.hasInitTransform = true;
        rig.root.position.set(targetX, groundY, targetZ);
        rig.smoothedFacing = targetFacing;
      } else {
        rig.root.position.x += (targetX - rig.root.position.x) * posLerp;
        rig.root.position.y = groundY;
        rig.root.position.z += (targetZ - rig.root.position.z) * posLerp;
        rig.smoothedFacing = this.lerpFacing(rig.smoothedFacing, targetFacing, faceLerp);
      }
      rig.root.rotation.y = rig.smoothedFacing;

      const hitData = rig.hitbox.userData.interactable as InteractableHit | undefined;
      if (hitData) {
        hitData.x = rig.root.position.x;
        hitData.z = rig.root.position.z;
      }

      const t = this.time + rig.phaseOffset;
      let activeTool: ToolKind = null;
      let glowMode: 'none' | 'lantern' | 'flare' = 'none';

      if (!s.alive || s.mood === 'down') {
        rig.bodyPivot.position.set(0, 0.22, 0);
        rig.bodyPivot.rotation.x = Math.PI / 2;
        rig.leftArmPivot.rotation.z = 0.4;
        rig.rightArmPivot.rotation.z = -0.5;
      } else if (isBoarded) {
        // Joyful arms-up victory cheer jump right beside the rescue chopper!
        const hop = Math.abs(Math.sin(t * 7.6));
        const wave = Math.sin(t * 13.5);
        rig.bodyPivot.position.y = hop * 0.28;
        rig.leftArmPivot.rotation.set(-2.65, 0, 0.38 + wave * 0.34);
        rig.rightArmPivot.rotation.set(-2.65, 0, -0.38 + wave * 0.34);
        rig.leftLegPivot.rotation.x = hop * 0.26;
        rig.rightLegPivot.rotation.x = -hop * 0.26;
        rig.headPivot.rotation.x = -0.15;
      } else if (s.isMoving || isVictory) {
        // Real walking/sprinting stride driven by s.workPhase
        const stride = Math.sin(s.workPhase);
        const sprintBoost = isVictory ? 1.18 : 1.0;
        rig.bodyPivot.position.y = Math.abs(stride) * 0.065 * sprintBoost;
        rig.torsoPivot.rotation.x = isVictory ? 0.2 : 0.12;
        rig.torsoPivot.rotation.y = stride * 0.09;
        rig.leftLegPivot.rotation.x = stride * 0.72 * sprintBoost;
        rig.rightLegPivot.rotation.x = -stride * 0.72 * sprintBoost;
        rig.leftArmPivot.rotation.x = -stride * 0.62 * sprintBoost;
        rig.rightArmPivot.rotation.x = stride * 0.62 * sprintBoost;

        if (!isVictory) {
          // Carry job tool neatly while walking to work station
          activeTool = JOB_TOOL_MAP[s.job];
          if (activeTool === 'lantern') {
            rig.rightArmPivot.rotation.x = -0.68 + stride * 0.18;
            glowMode = 'lantern';
          }
        }
      } else if (s.mood === 'happy' || s.happyTimer > 0) {
        const hop = Math.abs(Math.sin(t * 7.8));
        const wave = Math.sin(t * 14);
        rig.bodyPivot.position.y = hop * 0.26;
        rig.leftArmPivot.rotation.set(-2.6, 0, 0.35 + wave * 0.32);
        rig.rightArmPivot.rotation.set(-2.6, 0, -0.35 + wave * 0.32);
        rig.leftLegPivot.rotation.x = hop * 0.24;
        rig.rightLegPivot.rotation.x = -hop * 0.24;
      } else if (s.workActive) {
        // Job-specific 3D animations at station!
        const wp = s.workPhase;
        if (s.job === 'stoke') {
          // Leaning forward with 3D coal shovel scooping & tossing coal toward furnace
          activeTool = 'shovel';
          const scoop = Math.sin(wp * 1.15);
          rig.bodyPivot.position.y = -Math.max(0, -scoop) * 0.04;
          rig.torsoPivot.rotation.x = 0.28 + scoop * 0.16;
          rig.torsoPivot.rotation.y = -0.16 + scoop * 0.28;
          rig.rightArmPivot.rotation.set(-1.12 - scoop * 0.52, 0.08, -0.14);
          rig.leftArmPivot.rotation.set(-1.02 - scoop * 0.44, -0.12, 0.26);
          rig.leftLegPivot.rotation.x = 0.16;
          rig.rightLegPivot.rotation.x = -0.16;
        } else if (s.job === 'repair') {
          // Raising & swinging 3D wooden hammer hammering planks at window
          activeTool = 'hammer';
          const swing = Math.sin(wp * 1.45);
          rig.bodyPivot.position.y = -Math.max(0, -swing) * 0.05;
          rig.torsoPivot.rotation.x = 0.16 - swing * 0.14;
          rig.torsoPivot.rotation.y = -0.18 + swing * 0.24;
          rig.rightArmPivot.rotation.set(-1.72 - swing * 1.05, 0, -0.18);
          rig.leftArmPivot.rotation.set(-0.96, 0.12, 0.34);
          rig.leftLegPivot.rotation.x = 0.14;
          rig.rightLegPivot.rotation.x = -0.14;
        } else if (s.job === 'cook') {
          // Holding 3D ladle stirring in smooth circular motion over the soup pot
          activeTool = 'ladle';
          const cx = Math.cos(wp * 1.1);
          const cz = Math.sin(wp * 1.1);
          rig.torsoPivot.rotation.x = 0.24 + cx * 0.05;
          rig.torsoPivot.rotation.y = cz * 0.12;
          rig.headPivot.rotation.x = 0.18;
          rig.rightArmPivot.rotation.set(-1.12 + cx * 0.22, cz * 0.3, -0.16 + cz * 0.16);
          rig.leftArmPivot.rotation.set(-0.76, 0, 0.22);
        } else if (s.job === 'patrol') {
          // Alert scanning look left/right by doorway with glowing lantern in hand
          activeTool = 'lantern';
          glowMode = 'lantern';
          const scan = Math.sin(wp * 0.65);
          rig.headPivot.rotation.y = scan * 0.54;
          rig.torsoPivot.rotation.y = scan * 0.18;
          rig.rightArmPivot.rotation.set(-1.1 + Math.sin(wp * 1.3) * 0.08, 0, -0.12);
          rig.leftArmPivot.rotation.set(-0.22, 0, 0.1);
        } else {
          // Rest near beds: cozy warming or sleeping
          this.applyMoodPose(rig, s, state, t, dt);
        }
      } else {
        this.applyMoodPose(rig, s, state, t, dt);
        // If patrolling/idling at station while not moving, keep lantern lit if job is patrol
        if (s.job === 'patrol' && s.mood !== 'sleeping' && s.mood !== 'coughing') {
          activeTool = 'lantern';
          glowMode = 'lantern';
          rig.rightArmPivot.rotation.set(-0.95, 0, -0.12);
        }
      }

      const res = this.writeNpcInstances(rig, true, activeTool, glowMode);
      if (res.matrixDirty) anyMatrixDirty = true;
      if (res.colorDirty) anyColorDirty = true;
      if (res.glowActive) anyGlowActive = true;

      // v15.0 -40°C rhythmic cold-breath plumes for any living survivor outdoors (victory boarding / outdoor porch)
      if (
        coldBreath &&
        s.alive &&
        s.mood !== 'down' &&
        this.isOutdoorsXZ(rig.root.position.x, rig.root.position.z)
      ) {
        anySurvivorBreathActive = true;
        rig.breathTimer -= dt;
        if (rig.breathTimer <= 0) {
          rig.breathTimer = (1.35 + Math.random() * 0.35) * cadenceMult;
          const fx = Math.sin(rig.smoothedFacing);
          const fz = Math.cos(rig.smoothedFacing);
          this.spawnPuff(
            rig.root.position.x + fx * 0.26,
            rig.root.position.y + 1.42,
            rig.root.position.z + fz * 0.26,
            fx * 0.38,
            0.26,
            fz * 0.38,
            0.24 + coldDepth * 0.06,
            1.32,
            0.5 + coldDepth * 0.14,
            0.64 + coldDepth * 0.14,
            0.34,
            true,
          );
        }
      }

      this.updateSurvivorBadge(rig, s, cutawayAlpha, isVictory);
    }

    // Hide any pre-allocated bunker survivors not yet rescued into state.survivors
    for (const [id, rig] of this.survivors) {
      if (!this.activeSurvivorIds.has(id)) {
        rig.hitbox.visible = false;
        rig.badgeSprite.visible = false;
        rig.activeBadge = null;
        const res = this.writeNpcInstances(rig, false, null, 'none');
        if (res.matrixDirty) anyMatrixDirty = true;
      }
    }

    // 2. Outdoor Distress / Escort Figures (up to 2)
    this.activeDistressIds.clear();
    for (let i = 0; i < state.distress.length; i++) {
      const d = state.distress[i];
      if (d.status !== 'waiting' && d.status !== 'following') continue;

      const rig = this.distressRigs.get(d.id);
      if (!rig) continue;

      this.activeDistressIds.add(d.id);
      rig.hitbox.visible = true;
      this.resetRigJoints(rig);

      if (!rig.hasInitTransform) {
        rig.hasInitTransform = true;
        rig.root.position.set(d.x, 0, d.z);
        rig.smoothedFacing = d.facing;
      } else {
        rig.root.position.x += (d.x - rig.root.position.x) * posLerp;
        rig.root.position.y = 0;
        rig.root.position.z += (d.z - rig.root.position.z) * posLerp;
        rig.smoothedFacing = this.lerpFacing(rig.smoothedFacing, d.facing, faceLerp);
      }
      rig.root.rotation.y = rig.smoothedFacing;

      const hitData = rig.hitbox.userData.interactable as InteractableHit | undefined;
      if (hitData) {
        hitData.x = rig.root.position.x;
        hitData.z = rig.root.position.z;
      }

      const t = this.time + rig.phaseOffset;
      let glowMode: 'none' | 'lantern' | 'flare' = 'none';

      if (d.status === 'waiting') {
        // Shivering & urgently waving overhead for rescue
        const wave = Math.sin(t * 7.8);
        const tremor = Math.sin(t * 32) * 0.022;
        rig.bodyPivot.position.x = tremor;
        rig.torsoPivot.rotation.x = 0.14;
        rig.torsoPivot.rotation.z = Math.sin(t * 24) * 0.03;
        rig.headPivot.rotation.y = Math.sin(t * 2.2) * 0.25;
        rig.rightArmPivot.rotation.set(-2.65, 0, -0.32 + wave * 0.42);
        rig.leftArmPivot.rotation.set(-0.98, 0.28, 0.56);

        if (d.flareActive) {
          glowMode = 'flare';
        }
      } else {
        // Following: jogging eagerly behind the hero!
        const stride = Math.sin(d.walkPhase);
        const bounce = Math.abs(stride) * 0.08;
        rig.bodyPivot.position.y = bounce;
        rig.torsoPivot.rotation.x = 0.22;
        rig.torsoPivot.rotation.y = stride * 0.11;
        rig.leftLegPivot.rotation.x = stride * 0.84;
        rig.rightLegPivot.rotation.x = -stride * 0.84;
        rig.leftArmPivot.rotation.x = -stride * 0.78;
        rig.rightArmPivot.rotation.x = stride * 0.78;
        rig.headPivot.rotation.x = -0.08;
      }

      // v15.0 -40°C staggered rhythmic wind-drifted cold-breath plumes for waiting & escorting outdoor distress survivors
      if (coldBreath && this.isOutdoorsXZ(rig.root.position.x, rig.root.position.z)) {
        anySurvivorBreathActive = true;
        rig.breathTimer -= dt;
        if (rig.breathTimer <= 0) {
          const baseInt =
            d.status === 'following'
              ? 1.15 + Math.random() * 0.28
              : 1.42 + Math.random() * 0.34;
          rig.breathTimer = baseInt * cadenceMult;
          const fx = Math.sin(rig.smoothedFacing);
          const fz = Math.cos(rig.smoothedFacing);
          this.spawnPuff(
            rig.root.position.x + fx * 0.26,
            rig.root.position.y + 1.42,
            rig.root.position.z + fz * 0.26,
            fx * 0.38,
            0.28,
            fz * 0.38,
            0.24 + coldDepth * 0.06,
            1.32,
            0.5 + coldDepth * 0.14,
            0.66 + coldDepth * 0.14,
            0.34,
            true,
          );
        }
      }

      const res = this.writeNpcInstances(
        rig,
        true,
        null,
        glowMode,
        rig.root.position.x,
        rig.root.position.z,
      );
      if (res.matrixDirty) anyMatrixDirty = true;
      if (res.colorDirty) anyColorDirty = true;
      if (res.glowActive) anyGlowActive = true;

      this.updateDistressBadge(rig, d);
    }

    // Hide inactive / rescued / dismissed distress figures
    for (const [id, rig] of this.distressRigs) {
      if (!this.activeDistressIds.has(id)) {
        rig.hitbox.visible = false;
        rig.badgeSprite.visible = false;
        rig.activeBadge = null;
        const res = this.writeNpcInstances(rig, false, null, 'none');
        if (res.matrixDirty) anyMatrixDirty = true;
      }
    }

    this.survivorBreathActive = anySurvivorBreathActive;

    if (anyMatrixDirty) {
      this.npcBatchMesh.instanceMatrix.needsUpdate = true;
    }
    if (anyColorDirty && this.npcBatchMesh.instanceColor) {
      this.npcBatchMesh.instanceColor.needsUpdate = true;
    }

    this.npcGlowMesh.visible = anyGlowActive;
    if (anyGlowActive || anyMatrixDirty) {
      this.npcGlowMesh.instanceMatrix.needsUpdate = true;
      if (this.npcGlowMesh.instanceColor) this.npcGlowMesh.instanceColor.needsUpdate = true;
    }
  }

  private applyMoodPose(
    rig: SurvivorRig,
    s: SurvivorState,
    state: GameStateSnapshot,
    t: number,
    dt: number,
  ): void {
    if (s.mood === 'warming') {
      const rub = Math.sin(t * 14);
      rig.torsoPivot.rotation.x = 0.16 + Math.sin(t * 2.2) * 0.03;
      rig.headPivot.rotation.x = -0.08;
      rig.leftArmPivot.rotation.set(-1.15 + rub * 0.14, 0, 0.42 + rub * 0.08);
      rig.rightArmPivot.rotation.set(-1.15 - rub * 0.14, 0, -0.42 + rub * 0.08);
    } else if (s.mood === 'shivering') {
      const tremor = Math.sin(t * 38) * 0.028;
      rig.bodyPivot.position.x = tremor;
      rig.torsoPivot.rotation.x = 0.28;
      rig.torsoPivot.rotation.z = Math.sin(t * 32) * 0.04;
      rig.headPivot.rotation.x = 0.22;
      rig.leftArmPivot.rotation.set(-1.05, 0.35, 0.68);
      rig.rightArmPivot.rotation.set(-1.05, -0.35, -0.68);
    } else if (s.mood === 'coughing') {
      const cycle = t % 2.4;
      const spasm = cycle < 0.55 ? Math.sin((cycle / 0.55) * Math.PI * 2) : 0;
      rig.torsoPivot.rotation.x = 0.34 + Math.max(0, spasm) * 0.26;
      rig.headPivot.rotation.x = 0.18 + Math.max(0, spasm) * 0.2;
      rig.rightArmPivot.rotation.set(-1.45, -0.25, -0.42);
      rig.leftArmPivot.rotation.set(-0.4, 0, 0.25);

      rig.coughTimer -= dt;
      if (rig.coughTimer <= 0) {
        rig.coughTimer = 2.2 + Math.random() * 0.4;
        const fx = Math.sin(rig.root.rotation.y);
        const fz = Math.cos(rig.root.rotation.y);
        this.spawnPuff(
          rig.root.position.x + fx * 0.32,
          1.28,
          rig.root.position.z + fz * 0.32,
          fx * 0.55,
          0.25,
          fz * 0.55,
          0.24,
          1.1,
          0.42,
          0.42,
          0.0,
          false,
        );
      }
    } else if (s.mood === 'sleeping') {
      const bedTopY =
        rig.upperBunk && state.facilities.beds >= 3
          ? 1.7
          : state.facilities.beds >= 2
            ? 0.72
            : 0.28;
      rig.bodyPivot.position.set(0, bedTopY, 0);
      rig.bodyPivot.rotation.x = Math.PI / 2;
      rig.bodyPivot.rotation.z = 0.25;
      rig.torsoPivot.rotation.x = Math.sin(t * 1.6) * 0.04;
      rig.leftArmPivot.rotation.set(-0.6, 0, 0.3);
      rig.rightArmPivot.rotation.set(-0.6, 0, -0.3);
    } else {
      const breath = Math.sin(t * 2.4);
      rig.bodyPivot.position.y = breath * 0.015;
      rig.headPivot.rotation.y = Math.sin(t * 0.85) * 0.14;
      rig.leftArmPivot.rotation.z = 0.08 + breath * 0.02;
      rig.rightArmPivot.rotation.z = -0.08 - breath * 0.02;
    }
  }

  private updateSurvivorBadge(
    rig: SurvivorRig,
    s: SurvivorState,
    cutawayAlpha: number,
    isVictory = false,
  ): void {
    // During victory keep celebratory 🚁/🎉 badges visible outdoors (and running out doorway);
    // during gameplay strictly fade/hide indoor sprites when cutawayAlpha < 0.25 so nothing pokes through roof.
    const isIndoors = rig.root.position.z < BUNKER_BOUNDS.maxZ - 0.15;
    const roofVisibility = isVictory
      ? 1
      : isIndoors
        ? Math.max(0, Math.min(1, (cutawayAlpha - 0.25) / 0.4))
        : 1;

    if (!s.alive || s.mood === 'down' || roofVisibility <= 0.02) {
      rig.badgeSprite.visible = false;
      if (!s.alive || s.mood === 'down') rig.activeBadge = null;
      return;
    }

    // Priority: victory celebration -> urgent health/cold/hunger status -> happy -> current assigned job icon!
    let badge: BadgeKey;
    let urgent = false;
    if (isVictory) {
      badge = s.boarded ? 'rescue_cheer' : 'rescue_heli';
      urgent = true;
    } else if (s.sick) {
      badge = 'sick';
      urgent = true;
    } else if (s.warmth < 40) {
      badge = 'cold';
      urgent = true;
    } else if (s.hunger < 45) {
      badge = 'food';
      urgent = true;
    } else if (!s.workActive && (s.mood === 'happy' || s.happyTimer > 0)) {
      badge = 'happy';
    } else {
      badge = JOB_BADGE_MAP[s.job];
    }

    if (rig.activeBadge !== badge) {
      rig.activeBadge = badge;
      rig.badgeMat.map = this.badgeTextures[badge];
      rig.badgeMat.needsUpdate = true;
    }

    rig.badgeSprite.visible = true;
    rig.badgeMat.opacity = roofVisibility * (urgent ? 1.0 : 0.92);
    const bob = Math.sin(this.time * (urgent ? 5.2 : 3.2) + rig.phaseOffset) * (urgent ? 0.09 : 0.05);
    const baseScale = urgent ? 0.78 : 0.64;
    const pulse = urgent ? 1 + Math.sin(this.time * 7.2) * 0.08 : 1;
    const extraY = s.mood === 'sleeping' && rig.upperBunk ? 0.75 : 0;
    rig.badgeSprite.position.set(0, 2.38 + extraY + bob, 0);
    rig.badgeSprite.scale.set(baseScale * pulse, baseScale * pulse, 1);
  }

  private updateDistressBadge(rig: DistressRig, d: DistressSurvivorState): void {
    const badge: BadgeKey = d.status === 'waiting' ? 'sos' : 'follow';
    if (rig.activeBadge !== badge) {
      rig.activeBadge = badge;
      rig.badgeMat.map = this.badgeTextures[badge];
      rig.badgeMat.needsUpdate = true;
    }

    rig.badgeSprite.visible = true;
    rig.badgeMat.opacity = 1.0;
    const isSos = d.status === 'waiting';
    const bob = Math.sin(this.time * (isSos ? 6.0 : 4.2) + rig.phaseOffset) * (isSos ? 0.12 : 0.06);
    const pulse = isSos ? 1 + Math.sin(this.time * 8.5) * 0.1 : 1.0;
    const baseScale = isSos ? 0.88 : 0.78;
    rig.badgeSprite.position.set(0, 2.52 + bob, 0);
    rig.badgeSprite.scale.set(baseScale * pulse, baseScale * pulse, 1);
  }

  private updatePuffs(dt: number, windX: number, windZ: number): void {
    let anyPuff = false;
    let dirty = false;
    for (let i = 0; i < BREATH_POOL_SIZE; i++) {
      const p = this.puffs[i];
      if (p.life > 0) {
        dirty = true;
        p.life -= dt;
        if (p.life <= 0) {
          p.life = 0;
          p.isBreath = false;
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.puffMesh.setMatrixAt(i, this.dummy.matrix);
          this.puffOpacityAttr.setX(i, 0);
        } else {
          anyPuff = true;
          const prog = 1 - p.life / p.maxLife;
          const motionDamp = p.isBreath && this.reducedMotion ? 0.55 : 1.0;
          const driftX = windX * p.windFactor * (0.45 + prog * 0.85) * motionDamp;
          const driftZ = windZ * p.windFactor * (0.45 + prog * 0.85) * motionDamp;
          const curlUp = p.isBreath ? (0.14 + 0.16 * Math.sin(prog * Math.PI)) * motionDamp : 0;
          const curlSway = p.isBreath
            ? Math.sin(prog * Math.PI * 2.0 + p.curlPhase) * 0.09 * motionDamp
            : 0;
          p.x += (p.vx * (1 - prog * 0.55) + driftX + curlSway) * dt;
          p.y += (p.vy * (1 - prog * 0.25) + curlUp) * dt;
          p.z += (p.vz * (1 - prog * 0.55) + driftZ) * dt;
          const sc = p.baseScale + prog * p.expandScale * motionDamp;
          this.dummy.position.set(p.x, p.y, p.z);
          this.dummy.scale.set(sc, sc, sc);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.puffMesh.setMatrixAt(i, this.dummy.matrix);
          const fadeIn = Math.min(1, prog / 0.16);
          const fadeOut = Math.pow(Math.max(0, 1 - prog), 1.15);
          this.puffOpacityAttr.setX(i, p.peakOpacity * fadeIn * fadeOut);
        }
      }
    }
    this.puffMesh.visible = anyPuff;
    if (dirty) {
      this.puffMesh.instanceMatrix.needsUpdate = true;
      this.puffOpacityAttr.needsUpdate = true;
    }
  }

  private updateSparkles(dt: number): void {
    let anySparkle = false;
    let dirty = false;
    for (let i = 0; i < SPARKLE_POOL_SIZE; i++) {
      const sp = this.sparkles[i];
      if (sp.life > 0) {
        dirty = true;
        sp.life -= dt;
        if (sp.life <= 0) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.sparkleMesh.setMatrixAt(i, this.dummy.matrix);
        } else {
          anySparkle = true;
          sp.vy -= 3.8 * dt;
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
          sp.z += sp.vz * dt;
          sp.ry += 7 * dt;
          sp.rx += 5 * dt;
          const sc = Math.max(0.05, sp.life / sp.maxLife);
          this.dummy.position.set(sp.x, sp.y, sp.z);
          this.dummy.rotation.set(sp.rx, sp.ry, 0);
          this.dummy.scale.setScalar(sc);
          this.dummy.updateMatrix();
          this.sparkleMesh.setMatrixAt(i, this.dummy.matrix);
        }
      }
    }
    this.sparkleMesh.visible = anySparkle;
    if (dirty) {
      this.sparkleMesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    this.scene.remove(this.root);

    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();

    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Sprite) {
        if (obj instanceof THREE.Mesh && obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mat = obj.material;
        if (Array.isArray(mat)) {
          for (const m of mat) {
            if (!disposedMats.has(m)) {
              disposedMats.add(m);
              m.dispose();
            }
          }
        } else if (mat && !disposedMats.has(mat)) {
          disposedMats.add(mat);
          mat.dispose();
        }
      }
    });

    for (const g of [
      this.unitBoxGeo,
      this.unitSphereGeo,
      this.scarfCollarGeo,
      this.hoodFurGeo,
    ]) {
      if (!disposedGeos.has(g)) {
        disposedGeos.add(g);
        g.dispose();
      }
    }
    for (const m of [this.charBatchMat, this.bootMat, this.hitboxMat]) {
      if (!disposedMats.has(m)) {
        disposedMats.add(m);
        m.dispose();
      }
    }

    for (const tex of this.textures) {
      tex.dispose();
    }
    this.interactables.length = 0;
  }
}
