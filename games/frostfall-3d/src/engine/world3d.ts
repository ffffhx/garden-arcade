import * as THREE from 'three';
import {
  BRAZIER_BLUEPRINTS,
  BUNKER_BOUNDS,
  BURIED_CACHE_BLUEPRINTS,
  BURIED_CACHE_SPEC,
  FOOTPRINT_WARMTH_SPEC,
  ICE_CRACK_SLOTS,
  LANDMARK_BLUEPRINTS,
  METRO_SHELTER_SPEC,
  OVERPASS_SPEC,
  RADAR_STATION_SPEC,
  RESCUABLE_SURVIVOR_BLUEPRINTS,
  RESOURCE_META,
  WINDOW_BLUEPRINTS,
  WOLF_BLUEPRINTS,
  WORLD_CONFIG,
  type LandmarkBlueprint,
} from '../config';
import type {
  AuroraReflectionDebugInfo,
  EaveMeltDebugInfo,
  GameEvent,
  GameStateSnapshot,
  InteractableHit,
  ResourceNodeState,
  ResourceType,
  WindVaneDebugInfo,
} from '../types';
import { getPbrTextures } from './textures';
import type { Bunker3D } from './bunker3d';
import {
  computeAuroraBounceStrength,
  type Weather3D,
  type WindRibbonHeatSource,
} from './weather3d';

/** Deterministic PRNG for reproducible city ruins and snow props */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Deterministic snowdrift height field.
 * Strictly flat (0) across both the central bunker pad and furnace melt zone (r <= 12.2),
 * south door corridor, and landmark pads so bunker, door approach, landmarks, and melt ring never clip.
 */
export function sampleSnowHeight(x: number, z: number): number {
  const rCenter = Math.hypot(x, z);
  const rFurnace = Math.hypot(x - BUNKER_BOUNDS.furnaceX, z - BUNKER_BOUNDS.furnaceZ);
  const rFlat = Math.min(rCenter, rFurnace);
  if (rFlat <= 12.2) return 0;

  let mask = smoothstep(12.2, 15.8, rFlat);

  // Keep south bunker approach corridor clean & flat
  if (z >= 3.2 && z <= 11.2 && Math.abs(x) <= 4.4) {
    const xFade = smoothstep(2.6, 4.4, Math.abs(x));
    const zFade = z > 9.2 ? smoothstep(9.2, 11.2, z) : 0;
    mask *= Math.max(xFade, zFade);
  }

  // Keep every landmark harvest pad level (extra-wide flat pads for v5.0 far landmarks)
  let farPadMask = 1.0;
  for (let i = 0; i < LANDMARK_BLUEPRINTS.length; i++) {
    const bp = LANDMARK_BLUEPRINTS[i];
    const dist = Math.hypot(x - bp.x, z - bp.z);
    if (bp.farLandmark) {
      const flatR = bp.radius + 2.5;
      const fadeEnd = flatR + 2.8;
      if (dist < fadeEnd) {
        const m = smoothstep(flatR, fadeEnd, dist);
        mask *= m;
        farPadMask *= m;
      }
    } else if (dist < bp.radius + 2.4) {
      mask *= smoothstep(bp.radius + 0.5, bp.radius + 2.4, dist);
    }
  }

  // Ensure Metro shelter windbreak radius (5.4) is strictly flat across full shelter footprint
  const distMetro = Math.hypot(x - METRO_SHELTER_SPEC.x, z - METRO_SHELTER_SPEC.z);
  if (distMetro < METRO_SHELTER_SPEC.shelterRadius + 4.0) {
    const mMetro = smoothstep(
      METRO_SHELTER_SPEC.shelterRadius + 1.5,
      METRO_SHELTER_SPEC.shelterRadius + 4.0,
      distMetro,
    );
    mask *= mMetro;
    farPadMask *= mMetro;
  }

  // Keep every Heat Brazier melt zone flat (radius ~5.2) so snowbanks never clip melt rings
  for (let i = 0; i < BRAZIER_BLUEPRINTS.length; i++) {
    const bp = BRAZIER_BLUEPRINTS[i];
    const dist = Math.hypot(x - bp.x, z - bp.z);
    if (dist < 6.8) {
      mask *= smoothstep(5.2, 6.8, dist);
    }
  }

  // Keep snowfield distress rescue beacon pads level so SOS rings sit flush
  for (let i = 0; i < RESCUABLE_SURVIVOR_BLUEPRINTS.length; i++) {
    const ds = RESCUABLE_SURVIVOR_BLUEPRINTS[i];
    const dist = Math.hypot(x - ds.spawnX, z - ds.spawnZ);
    if (dist < 4.6) {
      mask *= smoothstep(2.8, 4.6, dist);
    }
  }

  // Keep v8.0 buried supply cache pads level so snow mounds & treasure rings sit flush
  for (let i = 0; i < BURIED_CACHE_BLUEPRINTS.length; i++) {
    const bc = BURIED_CACHE_BLUEPRINTS[i];
    const dist = Math.hypot(x - bc.x, z - bc.z);
    if (dist < 3.6) {
      mask *= smoothstep(2.1, 3.6, dist);
    }
  }

  // Natural wind-sculpted snowdrifts
  const driftA = Math.sin(x * 0.14 + z * 0.09) * Math.cos(z * 0.12 - x * 0.06);
  const driftB = Math.sin(x * 0.29 - z * 0.22 + 1.3) * 0.45;
  const micro = Math.cos(x * 0.55 + z * 0.48) * 0.14;
  let h = (driftA * 0.42 + driftB * 0.24 + micro * 0.12 + 0.18) * mask;

  // Perimeter snowbanks outside expanded playable arena framing the basin (masked clear of far landmark pads)
  if (rCenter > WORLD_CONFIG.playRadius + 1.2) {
    const outerT = smoothstep(
      WORLD_CONFIG.playRadius + 1.2,
      WORLD_CONFIG.playRadius + 16.5,
      rCenter,
    );
    const ridge = 0.7 + 0.5 * Math.sin(Math.atan2(z, x) * 7.0 + rCenter * 0.18);
    h += outerT * ridge * 2.25 * farPadMask;
  }

  return Math.max(0, h);
}

interface LandmarkVisual {
  id: string;
  slotIndex: number;
  blueprint: LandmarkBlueprint;
  root: THREE.Group;
  pileGroup: THREE.Group;
  hitbox: THREE.Mesh;
  accentYaw: number;
  recoilTimer: number;
  progressMesh: THREE.Mesh;
  progressUniforms: {
    uProgress: { value: number };
    uColor: { value: THREE.Color };
    uPulse: { value: number };
  };
  beaconMat?: THREE.MeshBasicMaterial;
  beaconLight?: THREE.PointLight;
  parachuteGroup?: THREE.Group;
  crateGroup?: THREE.Group;
  flareBeam?: THREE.Mesh;
  flareBeamMat?: THREE.MeshBasicMaterial;
  metroFloorUniforms?: {
    uTime: { value: number };
    uSheltered: { value: number };
  };
  radarDomeGroup?: THREE.Group;
  radarDomeMat?: THREE.MeshStandardMaterial;
  radarSweepGroup?: THREE.Group;
  radarSweepUniforms?: {
    uTime: { value: number };
    uPulse: { value: number };
    uCalibrated: { value: number };
  };
  radarPulseMesh?: THREE.Mesh;
  radarPulseUniforms?: {
    uTime: { value: number };
    uPulse: { value: number };
    uCalibrated: { value: number };
  };
  radarHitbox?: THREE.Mesh;
  baseY: number;
}

interface StaticBoxRecord {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rx?: number;
  ry?: number;
  rz?: number;
  color: number;
}

interface StaticCylRecord {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
  rx?: number;
  ry?: number;
  rz?: number;
  color: number;
}

interface FootprintSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  facing: number;
  age: number;
  maxAge: number;
  baseAlpha: number;
  baseScaleX: number;
  baseScaleZ: number;
  warm: boolean;
  initialWarmth: number;
  warmth: number;
  warmAge: number;
  coldFactor: number;
}

interface SledTrackSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  facing: number;
  age: number;
  maxAge: number;
  baseAlpha: number;
}

interface SteamSlot {
  active: boolean;
  isRim: boolean;
  isBrazierShimmer?: boolean;
  brazierIndex?: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  baseScale: number;
  maxScale: number;
  roll: number;
  rollSpeed: number;
  baseAlpha: number;
  angle: number;
  phase: number;
  speed: number;
  radialOffset: number;
}

interface FlyingPickupSlot {
  active: boolean;
  age: number;
  duration: number;
  startX: number;
  startY: number;
  startZ: number;
  arcHeight: number;
  rotX: number;
  rotY: number;
  spinX: number;
  spinY: number;
  colorHex: number;
  toSled: boolean;
}

interface ChopChipSlot {
  active: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotY: number;
  spinX: number;
  spinY: number;
  baseScale: number;
  colorHex: number;
}

interface GroundShaderUniforms {
  uTime: { value: number };
  uHeatSources: { value: THREE.Vector4[] };
  uStokeFlare: { value: number };
  uColdFactor: { value: number };
  uStormIntensity: { value: number };
  uWindDir: { value: THREE.Vector2 };
  uCloudOffset: { value: THREE.Vector2 };
  uCloudShadowStrength: { value: number };
  uAuroraPhase: { value: number };
  uAuroraStrength: { value: number };
  uAuroraGlow: { value: number };
  uAuroraReduced: { value: number };
  uCobbleMap: { value: THREE.Texture };
  uCobbleBumpMap: { value: THREE.Texture };
  uThermalVision: { value: number };
  uThermalMetro: { value: THREE.Vector4 };
  uThermalWindows: { value: THREE.Vector4[] };
}

interface DistressSmokeSlot {
  siteIndex: number;
  phase: number;
  speed: number;
  swirlPhase: number;
  swirlAmp: number;
  baseScale: number;
  maxScale: number;
  roll: number;
  rollSpeed: number;
}

interface IceSteamSlot {
  crackIndex: number;
  alongT: number;
  phase: number;
  speed: number;
  lateralOffset: number;
  baseScale: number;
  maxScale: number;
  roll: number;
  rollSpeed: number;
}

/**
 * Concave boot-sole indentation texture:
 * crisp recessed inner sole + subtle pressed snow rim highlight so footprints read sharply on bright snow.
 */
function createFootprintTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    // Subtle outer pressed-snow rim (soft shadow ring)
    ctx.save();
    ctx.fillStyle = 'rgba(205, 225, 245, 0.34)';
    ctx.beginPath();
    ctx.ellipse(32, 21, 14.5, 17.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(32, 46, 12.2, 12.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Deep concave recessed forefoot indentation (tinted by instanceColor)
    const foreGrad = ctx.createRadialGradient(31, 20, 2, 32, 21, 15);
    foreGrad.addColorStop(0.0, 'rgba(130, 145, 165, 0.98)');
    foreGrad.addColorStop(0.55, 'rgba(175, 190, 210, 0.92)');
    foreGrad.addColorStop(0.84, 'rgba(225, 235, 248, 0.58)');
    foreGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = foreGrad;
    ctx.beginPath();
    ctx.ellipse(32, 21, 12.5, 15.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Deep concave heel indentation
    const heelGrad = ctx.createRadialGradient(31, 45, 2, 32, 46, 11.5);
    heelGrad.addColorStop(0.0, 'rgba(120, 138, 160, 0.98)');
    heelGrad.addColorStop(0.6, 'rgba(175, 190, 210, 0.90)');
    heelGrad.addColorStop(0.86, 'rgba(225, 235, 248, 0.55)');
    heelGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = heelGrad;
    ctx.beginPath();
    ctx.ellipse(32, 46, 10.2, 10.6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Crisp boot tread ribs inside concavity
    ctx.fillStyle = 'rgba(75, 90, 112, 0.42)';
    for (let y = 13; y <= 27; y += 5) {
      ctx.fillRect(24, y, 16, 2);
    }
    ctx.fillRect(25, 43, 14, 2);
    ctx.fillRect(26, 48, 12, 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Dual-runner sled track groove texture:
 * crisp parallel dark-blue carved ski ruts with subtle frosted snow lip highlights.
 */
function createSledTrackTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const drawGroove = (cx: number) => {
      // Soft pressed snow ridges on outer edges of each runner groove
      const rimGrad = ctx.createLinearGradient(cx - 9, 0, cx + 9, 0);
      rimGrad.addColorStop(0.0, 'rgba(210, 232, 250, 0.0)');
      rimGrad.addColorStop(0.18, 'rgba(210, 232, 250, 0.36)');
      rimGrad.addColorStop(0.32, 'rgba(130, 152, 180, 0.94)');
      rimGrad.addColorStop(0.5, 'rgba(92, 118, 152, 1.0)');
      rimGrad.addColorStop(0.68, 'rgba(130, 152, 180, 0.94)');
      rimGrad.addColorStop(0.82, 'rgba(210, 232, 250, 0.36)');
      rimGrad.addColorStop(1.0, 'rgba(210, 232, 250, 0.0)');
      ctx.fillStyle = rimGrad;
      ctx.fillRect(cx - 9, 2, 18, size - 4);
    };
    drawGroove(12);
    drawGroove(52);

    // Soft longitudinal end-feathering so adjacent track segments blend seamlessly
    ctx.globalCompositeOperation = 'destination-in';
    const vertFade = ctx.createLinearGradient(0, 0, 0, size);
    vertFade.addColorStop(0.0, 'rgba(255,255,255,0.0)');
    vertFade.addColorStop(0.16, 'rgba(255,255,255,1.0)');
    vertFade.addColorStop(0.84, 'rgba(255,255,255,1.0)');
    vertFade.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = vertFade;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createHazardStripeTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#18181b';
    for (let i = -size; i < size * 2; i += 28) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 14, 0);
      ctx.lineTo(i + 14 - size, size);
      ctx.lineTo(i - size, size);
      ctx.closePath();
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSoftPuffTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0.0, 'rgba(255, 255, 255, 0.92)');
    g.addColorStop(0.45, 'rgba(248, 252, 255, 0.48)');
    g.addColorStop(0.8, 'rgba(235, 245, 255, 0.14)');
    g.addColorStop(1.0, 'rgba(235, 245, 255, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createLampGlowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.12)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Single icy backlit rooftop signboard texture for the v5.0 Frozen Metro Entrance ("M  METRO / 地铁").
 */
function createMetroSignTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 160;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Deep frosted subway steel backing
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0c2033');
    bg.addColorStop(0.5, '#091827');
    bg.addColorStop(1, '#06101c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle glowing backlit teal-cyan frame border
    ctx.strokeStyle = '#38d9c0';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, w - 16, h - 16);

    // Glowing emerald-teal "M" circle emblem on left
    ctx.save();
    ctx.shadowColor = '#2dd4bf';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#0f766e';
    ctx.beginPath();
    ctx.arc(76, h * 0.5, 44, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#5eead4';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.fillStyle = '#ecfeff';
    ctx.font = 'bold 54px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('M', 76, h * 0.53);
    ctx.restore();

    // Backlit icy "METRO  地铁" typography
    ctx.save();
    ctx.shadowColor = '#2dd4bf';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#e0f7ff';
    ctx.font = '900 54px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('METRO', 142, 62);

    ctx.shadowColor = '#34d399';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#99f6e4';
    ctx.font = 'bold 40px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
    ctx.fillText('地铁 · 避风入口', 144, 118);
    ctx.restore();

    // Frosted snow crust along top edge & icy corner sheen
    const frostGrad = ctx.createLinearGradient(0, 0, 0, 34);
    frostGrad.addColorStop(0, 'rgba(220, 240, 255, 0.52)');
    frostGrad.addColorStop(1, 'rgba(220, 240, 255, 0.0)');
    ctx.fillStyle = frostGrad;
    ctx.fillRect(10, 10, w - 20, 30);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a single-material vertex-colored log cylinder geometry:
 * dark wood bark along the cylinder barrel, warm pale end-grain on both end caps.
 * Allows all 10 timber logs to render in 1 single InstancedMesh draw call instead of 30!
 */
function createVertexColoredLogGeometry(): THREE.BufferGeometry {
  const raw = new THREE.CylinderGeometry(0.24, 0.24, 2.8, 10, 1, false);
  raw.rotateZ(Math.PI / 2);
  const geo = raw.toNonIndexed();
  raw.dispose();

  const normals = geo.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(normals.count * 3);
  const barkCol = new THREE.Color(0x6b4423);
  const endCol = new THREE.Color(0xdeb887);

  for (let i = 0; i < normals.count; i++) {
    // After rotateZ(PI/2), caps face ±X (|nx| > 0.7)
    const isCap = Math.abs(normals.getX(i)) > 0.7;
    const c = isCap ? endCol : barkCol;
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Single-mesh vertex-colored alternating orange/white parachute dome (1 draw call instead of 8!).
 */
function createStripedParachuteGeometry(): THREE.BufferGeometry {
  const raw = new THREE.SphereGeometry(2.35, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.48);
  const geo = raw.toNonIndexed();
  raw.dispose();

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const orange = new THREE.Color(0xf97316);
  const white = new THREE.Color(0xf8fafc);

  // Color per triangle based on centroid azimuth so stripe seams stay razor-sharp
  for (let i = 0; i < pos.count; i += 3) {
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    let angle = Math.atan2(cz, cx);
    if (angle < 0) angle += Math.PI * 2;
    const sector = Math.floor((angle / (Math.PI * 2)) * 8) % 8;
    const c = sector % 2 === 0 ? orange : white;
    for (let k = 0; k < 3; k++) {
      const idx = (i + k) * 3;
      colors[idx] = c.r;
      colors[idx + 1] = c.g;
      colors[idx + 2] = c.b;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function getRingHexForResource(res: ResourceType): number {
  switch (res) {
    case 'coal':
      return 0xf97316;
    case 'wood':
      return 0xf59e0b;
    case 'food':
      return 0x22c55e;
    case 'meds':
      return 0xef4444;
  }
}

export class World3D {
  public readonly groundPlane: THREE.Mesh;
  public readonly interactables: THREE.Object3D[] = [];

  private readonly scene: THREE.Scene;
  private readonly root = new THREE.Group();

  private readonly groundUniforms: GroundShaderUniforms;
  private readonly lampHaloUniforms: { uTime: { value: number } };

  private currentMeltRadius = 8.2;
  private readonly brazierMeltRadii = [0, 0, 0, 0];
  private elapsedTime = 0;
  private lastStateElapsed = -1;
  private cloudOffsetX = 0;
  private cloudOffsetZ = 0;
  private auroraIceTideBlend = 0;
  private auroraReflectionPhase = 0;
  private lastWeatherAuroraPhase = -1;
  private lastAuroraIntensity = 0;
  private lastPorchReflectionBase = 0;
  private lastFissureReflectionBase = 0;
  private thermalVisionBlend = 0;
  private reducedMotion = false;

  // v12.0 + v13.0 + v14.0 Optional bunker/weather subsystem bindings (0 extra draw calls / 0 per-frame allocations)
  private windBunkerRef: Pick<
    Bunker3D,
    'getWindVaneState' | 'setReducedMotion' | 'getEaveMeltDebug' | 'getCutawayAlpha'
  > | null = null;
  private windWeatherRef: Pick<
    Weather3D,
    'getWindRibbonDebug' | 'setReducedMotion' | 'getAuroraState'
  > | null = null;
  private readonly litBraziersPool: WindRibbonHeatSource[] = Array.from({ length: 4 }, () => ({
    x: 0,
    z: 0,
    heatOutput: 0,
  }));
  private readonly litBraziersView: WindRibbonHeatSource[] = [];
  private lastStormIntensity = 0;
  private lastWindTargetYaw = Math.atan2(-3.5, 1.8);

  // Bunker exit & brazier thermal carry-over tracking (v15.0)
  private prevInsideBunker = false;
  private heroWarmCarrySec = 0;
  private warmExitSteamTimer = 0;
  private warmExitDuration = 0;
  private readonly warmFootprintDebugScratch = {
    warmFootprintCount: 0,
    coldFootprintCount: 0,
    heroWarmCarryRemainingSec: 0,
  };

  private readonly landmarks = new Map<string, LandmarkVisual>();

  // Batched Landmark Ground & Accent Rings (2 draw calls total instead of 12!)
  private readonly landmarkGroundRingMesh: THREE.InstancedMesh;
  private readonly landmarkGroundRingAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly landmarkAccentRingMesh: THREE.InstancedMesh;
  private readonly landmarkAccentRingAlphaAttr: THREE.InstancedBufferAttribute;

  // Pooled InstancedMesh: Persistent snow footprints + tiny husky pawprints (220 slots, 1 draw call)
  private readonly footprintCapacity = 220;
  private readonly footprintSlots: FootprintSlot[] = [];
  private readonly footprintMesh: THREE.InstancedMesh;
  private readonly footprintAlphas: THREE.InstancedBufferAttribute;
  private readonly footprintWarmths: THREE.InstancedBufferAttribute;
  private footprintCursor = 0;
  private footprintSideToggle = 1;
  private footprintsDirty = false;
  private hasLastDogPaw = false;
  private lastDogPawX = 0;
  private lastDogPawZ = 0;
  private dogPawSideToggle = 1;

  // v4.0 Pooled InstancedMesh: Dual-runner snow sled tracks (160 pairs, 0-1 draw call)
  private readonly sledTrackCapacity = 160;
  private readonly sledTrackSlots: SledTrackSlot[] = [];
  private readonly sledTrackMesh: THREE.InstancedMesh;
  private readonly sledTrackAlphas: THREE.InstancedBufferAttribute;
  private sledTrackCursor = 0;
  private sledTracksDirty = false;
  private hasLastSledTrack = false;
  private lastSledTrackX = 0;
  private lastSledTrackZ = 0;

  // Pooled InstancedMesh: Unified rim steam (20) + lit brazier top shimmer (8) + warm-exit steam puffs (52) = 80 slots, 1 draw call!
  private readonly rimSteamCount = 20;
  private readonly brazierShimmerCount = 8;
  private readonly exitSteamStart = 28;
  private readonly steamCapacity = 80;
  private readonly steamSlots: SteamSlot[] = [];
  private readonly steamMesh: THREE.InstancedMesh;
  private readonly steamMetaAttr: THREE.InstancedBufferAttribute; // vec2(alpha, roll)
  private exitSteamCursor = 28;

  // Pooled InstancedMesh: Flying pickups (40 slots, 0-1 draw call)
  private readonly pickupCapacity = 40;
  private readonly pickupSlots: FlyingPickupSlot[] = [];
  private readonly pickupMesh: THREE.InstancedMesh;
  private pickupSledToggle = 0;

  // Pooled InstancedMesh: Chop burst chips (84 slots, 0-1 draw call)
  private readonly chopChipCapacity = 84;
  private readonly chopChipSlots: ChopChipSlot[] = [];
  private readonly chopChipMesh: THREE.InstancedMesh;

  // v3.0 Pooled Distress Signal & Rescue Beacons (up to 2 sites, 0-4 draw calls)
  private readonly distressCapacity = RESCUABLE_SURVIVOR_BLUEPRINTS.length;
  private readonly distressRingUniforms: { uTime: { value: number } };
  private readonly distressRingMesh: THREE.InstancedMesh;
  private readonly distressPropMesh: THREE.InstancedMesh;
  private readonly distressBulbMesh: THREE.InstancedMesh;
  private readonly distressSmokePuffsPerSite = 14;
  private readonly distressSmokeSlots: DistressSmokeSlot[] = [];
  private readonly distressSmokeMesh: THREE.InstancedMesh;
  private readonly distressSmokeMetaAttr: THREE.InstancedBufferAttribute; // vec2(alpha, roll)
  private readonly distressHitboxes = new Map<string, THREE.Mesh>();

  // v3.0 Pooled 3D Frost Wolves Pack (3 wolves, 0-3 draw calls)
  private readonly wolfCapacity = WOLF_BLUEPRINTS.length;
  private readonly wolfPartsPerWolf = 11;
  private readonly wolfBodyMesh: THREE.InstancedMesh;
  private readonly wolfEyeMesh: THREE.InstancedMesh;
  private readonly wolfRingUniforms: { uTime: { value: number } };
  private readonly wolfRingMesh: THREE.InstancedMesh;
  private readonly wolfRingAttr: THREE.InstancedBufferAttribute; // vec2(alertLevel, alpha)
  private readonly wolfHitboxes = new Map<string, THREE.Mesh>();

  // v3.0 + v14.0 Pooled 3D Icequake Ground Fissures (4 cracks, 0-3 draw calls, +0 aurora reflection DC)
  private readonly iceCrackCapacity = ICE_CRACK_SLOTS.length;
  private readonly iceCrackUniforms: {
    uTime: { value: number };
    uAuroraGlow: { value: number };
    uAuroraPhase: { value: number };
    uAuroraReduced: { value: number };
  };
  private readonly iceCrackMesh: THREE.InstancedMesh;
  private readonly iceCrackMetaAttr: THREE.InstancedBufferAttribute; // vec2(intensity, seed)
  private readonly iceShardMesh: THREE.InstancedMesh;
  private readonly iceSteamPerCrack = 8;
  private readonly iceSteamSlots: IceSteamSlot[] = [];
  private readonly iceSteamMesh: THREE.InstancedMesh;
  private readonly iceSteamMetaAttr: THREE.InstancedBufferAttribute; // vec2(alpha, roll)

  // v8.0 Pooled 3D Buried Supply Caches (3 slots: snow mound + tilted steel crate corner + indicator ring = <= +3 draw calls)
  private readonly buriedCacheCapacity = BURIED_CACHE_SPEC.maxSlots;
  private readonly buriedCacheRingUniforms: { uTime: { value: number } };
  private readonly buriedCacheMoundMesh: THREE.InstancedMesh;
  private readonly buriedCacheCrateMesh: THREE.InstancedMesh;
  private readonly buriedCacheRingMesh: THREE.InstancedMesh;
  private readonly buriedCacheRingMetaAttr: THREE.InstancedBufferAttribute; // vec3(discovered, pulsePhase, alpha)
  private readonly buriedCacheHitboxes = new Map<string, THREE.Mesh>();
  private readonly buriedCacheHitScratch: InteractableHit = {
    kind: 'buried_cache',
    id: '',
    x: 0,
    z: 0,
  };

  // Reusable scratch objects (zero runtime allocations)
  private readonly tmpDummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpMatrixA = new THREE.Matrix4();
  private readonly tmpMatrixB = new THREE.Matrix4();
  private readonly tmpMatrixC = new THREE.Matrix4();
  private readonly tmpColdFpColor = new THREE.Color(0x284e7d);
  private readonly tmpDeepColdFpColor = new THREE.Color(0x1a3a66);
  private readonly tmpFootprintColdColor = new THREE.Color(0x85a9cf);
  private readonly tmpFootprintDeepColdColor = new THREE.Color(0x6f96c2);
  private readonly tmpWarmFpColor = new THREE.Color(0xff9838);
  private readonly tmpWarmHotFpColor = new THREE.Color(0xffb357);
  private readonly tmpFpColdScratch = new THREE.Color();
  private readonly tmpFpWarmScratch = new THREE.Color();
  private readonly tmpRimSteamColor = new THREE.Color(0xffdfc2);
  private readonly tmpBrazierShimmerColor = new THREE.Color(0xff9f40);
  private readonly tmpExitSteamColor = new THREE.Color(0xf4f9ff);
  private readonly tmpDistressSmokeBase = new THREE.Color(0xff5a14);
  private readonly tmpDistressSmokeTop = new THREE.Color(0xff9b3d);
  private readonly tmpIceSteamCyan = new THREE.Color(0x7dd3fc);
  private readonly tmpIceSteamPale = new THREE.Color(0xe0f7ff);

  // Collectors for static prop batching during constructor
  private readonly staticMatteBoxes: StaticBoxRecord[] = [];
  private readonly staticConcreteBoxes: StaticBoxRecord[] = [];
  private readonly staticMetroTileBoxes: StaticBoxRecord[] = [];
  private readonly staticMetalBoxes: StaticBoxRecord[] = [];
  private readonly staticGlassBoxes: StaticBoxRecord[] = [];
  private readonly staticCylinders: StaticCylRecord[] = [];
  private readonly staticIcicles: StaticCylRecord[] = [];
  private readonly extraSnowCaps: StaticBoxRecord[] = [];
  private readonly extraCoalRocks: Array<{
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    rx: number;
    ry: number;
    rz: number;
    color: number;
  }> = [];

  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];
  private readonly disposableTextures: THREE.Texture[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root.name = 'World3D';
    this.scene.add(this.root);

    // 1. Custom GLSL Dynamic Multi-Heat-Source Melt / Wet Cobblestone / Snow Sparkle Ground Plane (1 draw call)
    const heatSources: THREE.Vector4[] = [
      new THREE.Vector4(0.0, 0.0, this.currentMeltRadius, 0.75),
    ];
    for (let i = 0; i < 4; i++) {
      const bp = BRAZIER_BLUEPRINTS[i];
      heatSources.push(new THREE.Vector4(bp ? bp.x : 0, bp ? bp.z : 0, 0.0, 0.0));
    }
    const thermalWindows: THREE.Vector4[] = [];
    for (let i = 0; i < 3; i++) {
      const wbp = WINDOW_BLUEPRINTS[i];
      const sideCode = wbp?.side === 'east' ? 1.0 : wbp?.side === 'south_east' ? 2.0 : 0.0;
      thermalWindows.push(new THREE.Vector4(wbp ? wbp.x : 0, wbp ? wbp.z : 0, 0.0, sideCode));
    }
    const pbr = getPbrTextures();
    this.groundUniforms = {
      uTime: { value: 0 },
      uHeatSources: { value: heatSources },
      uStokeFlare: { value: 0 },
      uColdFactor: { value: 0.08 },
      uStormIntensity: { value: 0.28 },
      uWindDir: { value: new THREE.Vector2(-0.88, 0.46) },
      uCloudOffset: { value: new THREE.Vector2(0, 0) },
      uCloudShadowStrength: { value: 0.55 },
      uAuroraPhase: { value: 0 },
      uAuroraStrength: { value: 0 },
      uAuroraGlow: { value: 0 },
      uAuroraReduced: { value: 0 },
      uCobbleMap: { value: pbr.cobbleMap },
      uCobbleBumpMap: { value: pbr.cobbleBumpMap },
      uThermalVision: { value: 0 },
      uThermalMetro: {
        value: new THREE.Vector4(
          METRO_SHELTER_SPEC.x,
          METRO_SHELTER_SPEC.z,
          METRO_SHELTER_SPEC.shelterRadius,
          1.0,
        ),
      },
      uThermalWindows: { value: thermalWindows },
    };
    this.groundPlane = this.buildGroundPlane();
    this.root.add(this.groundPlane);

    // 2. Bunker threshold & cracked avenue patches (batched)
    this.collectBunkerThresholdProps();

    // 3. Open blizzard ruins district (batched InstancedMeshes)
    this.lampHaloUniforms = { uTime: { value: 0 } };
    this.buildRuinsDistrict();

    // 3b. v11.0 Far Arctic Glacier Mountain Skyline Ring (1 static merged BufferGeometry = exact +1 draw call, 0 leaks)
    this.buildGlacierMountainRing();

    // 4. Bespoke 5+ Landmark Scavenge Zones (static structures + ground rings batched into InstancedMeshes)
    for (let i = 0; i < LANDMARK_BLUEPRINTS.length; i++) {
      const bp = LANDMARK_BLUEPRINTS[i];
      const visual = this.buildLandmark(bp, i);
      this.landmarks.set(bp.id, visual);
      this.root.add(visual.root);
      this.interactables.push(visual.hitbox);
    }

    const landmarkRings = this.buildLandmarkRingBatches();
    this.landmarkGroundRingMesh = landmarkRings.groundMesh;
    this.landmarkGroundRingAlphaAttr = landmarkRings.groundAlphaAttr;
    this.landmarkAccentRingMesh = landmarkRings.accentMesh;
    this.landmarkAccentRingAlphaAttr = landmarkRings.accentAlphaAttr;
    this.root.add(this.landmarkGroundRingMesh, this.landmarkAccentRingMesh);

    // 5. Finalize global static prop InstancedMeshes (matte boxes, metal boxes, cylinders)
    this.flushStaticPropBatches();

    // 6. Tactile pooled InstancedMeshes: footprints, dual sled tracks, unified steam, flying pickups, chop chips
    const fpBuilt = this.buildFootprintPool();
    this.footprintMesh = fpBuilt.mesh;
    this.footprintAlphas = fpBuilt.alphaAttr;
    this.footprintWarmths = fpBuilt.warmthAttr;
    this.root.add(this.footprintMesh);

    const sledTrackBuilt = this.buildSledTrackPool();
    this.sledTrackMesh = sledTrackBuilt.mesh;
    this.sledTrackAlphas = sledTrackBuilt.alphaAttr;
    this.root.add(this.sledTrackMesh);

    const steamBuilt = this.buildUnifiedSteamPool();
    this.steamMesh = steamBuilt.mesh;
    this.steamMetaAttr = steamBuilt.metaAttr;
    this.root.add(this.steamMesh);

    this.pickupMesh = this.buildPickupPool();
    this.root.add(this.pickupMesh);

    this.chopChipMesh = this.buildChopChipPool();
    this.root.add(this.chopChipMesh);

    // 7. v3.0 Pooled Distress Signal & Rescue Beacons (0-4 draw calls)
    this.distressRingUniforms = { uTime: { value: 0 } };
    const distressBuilt = this.buildDistressBeaconPools();
    this.distressRingMesh = distressBuilt.ringMesh;
    this.distressPropMesh = distressBuilt.propMesh;
    this.distressBulbMesh = distressBuilt.bulbMesh;
    this.distressSmokeMesh = distressBuilt.smokeMesh;
    this.distressSmokeMetaAttr = distressBuilt.smokeMetaAttr;
    this.root.add(
      this.distressRingMesh,
      this.distressPropMesh,
      this.distressBulbMesh,
      this.distressSmokeMesh,
    );

    // 8. v3.0 Pooled 3D Frost Wolves Pack (0-3 draw calls)
    this.wolfRingUniforms = { uTime: { value: 0 } };
    const wolfBuilt = this.buildWolfPackPools();
    this.wolfBodyMesh = wolfBuilt.bodyMesh;
    this.wolfEyeMesh = wolfBuilt.eyeMesh;
    this.wolfRingMesh = wolfBuilt.ringMesh;
    this.wolfRingAttr = wolfBuilt.ringAttr;
    this.root.add(this.wolfBodyMesh, this.wolfEyeMesh, this.wolfRingMesh);

    // 9. v3.0 + v14.0 Pooled 3D Icequake Ground Fissures (0-3 draw calls, +0 aurora reflection DC)
    this.iceCrackUniforms = {
      uTime: { value: 0 },
      uAuroraGlow: { value: 0 },
      uAuroraPhase: { value: 0 },
      uAuroraReduced: { value: 0 },
    };
    const crackBuilt = this.buildIcequakeFissurePools();
    this.iceCrackMesh = crackBuilt.crackMesh;
    this.iceCrackMetaAttr = crackBuilt.crackMetaAttr;
    this.iceShardMesh = crackBuilt.shardMesh;
    this.iceSteamMesh = crackBuilt.steamMesh;
    this.iceSteamMetaAttr = crackBuilt.steamMetaAttr;
    this.root.add(this.iceCrackMesh, this.iceShardMesh, this.iceSteamMesh);

    // 10. v8.0 Pooled 3D Buried Supply Caches (3 slots, <= +3 draw calls, 0 when all dug)
    this.buriedCacheRingUniforms = { uTime: { value: 0 } };
    const cacheBuilt = this.buildBuriedCachePools();
    this.buriedCacheMoundMesh = cacheBuilt.moundMesh;
    this.buriedCacheCrateMesh = cacheBuilt.crateMesh;
    this.buriedCacheRingMesh = cacheBuilt.ringMesh;
    this.buriedCacheRingMetaAttr = cacheBuilt.ringMetaAttr;
    this.root.add(
      this.buriedCacheMoundMesh,
      this.buriedCacheCrateMesh,
      this.buriedCacheRingMesh,
    );
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.disposableGeometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.disposableMaterials.push(mat);
    return mat;
  }

  private trackTex<T extends THREE.Texture>(tex: T): T {
    this.disposableTextures.push(tex);
    return tex;
  }

  private buildGroundPlane(): THREE.Mesh {
    const size = WORLD_CONFIG.terrainSize;
    const geo = this.trackGeo(new THREE.PlaneGeometry(size, size, 108, 108));
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const crestColor = new THREE.Color(0xeaf4ff);
    const midColor = new THREE.Color(0xc5ddf5);
    const troughColor = new THREE.Color(0x88b0dc);
    const outerColor = new THREE.Color(0x6d93bf);
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = sampleSnowHeight(x, z);
      pos.setY(i, y);

      const r = Math.hypot(x, z);
      const heightT = Math.max(0, Math.min(1, y / 1.15));
      if (heightT > 0.45) {
        c.copy(midColor).lerp(crestColor, (heightT - 0.45) / 0.55);
      } else {
        c.copy(troughColor).lerp(midColor, heightT / 0.45);
      }

      const outerFade = smoothstep(WORLD_CONFIG.playRadius - 2, size * 0.5, r);
      c.lerp(outerColor, outerFade * 0.55);

      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const pbr = getPbrTextures();
    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 1.0,
        metalness: 0.04,
        bumpMap: pbr.snowBumpMap,
        bumpScale: 0.26,
        roughnessMap: pbr.snowRoughnessMap,
      }),
    );

    const uniforms = this.groundUniforms;
    mat.customProgramCacheKey = () => 'frostfall-ground-melt-v14';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uHeatSources = uniforms.uHeatSources;
      shader.uniforms.uStokeFlare = uniforms.uStokeFlare;
      shader.uniforms.uColdFactor = uniforms.uColdFactor;
      shader.uniforms.uStormIntensity = uniforms.uStormIntensity;
      shader.uniforms.uWindDir = uniforms.uWindDir;
      shader.uniforms.uCloudOffset = uniforms.uCloudOffset;
      shader.uniforms.uCloudShadowStrength = uniforms.uCloudShadowStrength;
      shader.uniforms.uAuroraPhase = uniforms.uAuroraPhase;
      shader.uniforms.uAuroraStrength = uniforms.uAuroraStrength;
      shader.uniforms.uAuroraGlow = uniforms.uAuroraGlow;
      shader.uniforms.uAuroraReduced = uniforms.uAuroraReduced;
      shader.uniforms.uCobbleMap = uniforms.uCobbleMap;
      shader.uniforms.uCobbleBumpMap = uniforms.uCobbleBumpMap;
      shader.uniforms.uThermalVision = uniforms.uThermalVision;
      shader.uniforms.uThermalMetro = uniforms.uThermalMetro;
      shader.uniforms.uThermalWindows = uniforms.uThermalWindows;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying vec3 vGroundWorldPos;
          varying vec3 vGroundWorldNormal;
          `,
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `
          #include <worldpos_vertex>
          vec4 ffWorldPos = modelMatrix * vec4( transformed, 1.0 );
          vGroundWorldPos = ffWorldPos.xyz;
          vGroundWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );
          `,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uTime;
          uniform vec4 uHeatSources[5];
          uniform float uStokeFlare;
          uniform float uColdFactor;
          uniform float uStormIntensity;
          uniform vec2 uWindDir;
          uniform vec2 uCloudOffset;
          uniform float uCloudShadowStrength;
          uniform float uAuroraPhase;
          uniform float uAuroraStrength;
          uniform float uAuroraGlow;
          uniform float uAuroraReduced;
          uniform sampler2D uCobbleMap;
          uniform sampler2D uCobbleBumpMap;
          uniform float uThermalVision;
          uniform vec4 uThermalMetro;
          uniform vec4 uThermalWindows[3];

          varying vec3 vGroundWorldPos;
          varying vec3 vGroundWorldNormal;

          float ffHash21(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
          }

          float ffNoise2D(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = ffHash21(i);
            float b = ffHash21(i + vec2(1.0, 0.0));
            float c = ffHash21(i + vec2(0.0, 1.0));
            float d = ffHash21(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          float ffFbm2D(vec2 p) {
            float v = 0.0;
            v += 0.56 * ffNoise2D(p);
            v += 0.29 * ffNoise2D(p * 2.13 + vec2(4.7, 1.9));
            v += 0.15 * ffNoise2D(p * 4.31 - vec2(2.3, 5.1));
            return v;
          }

          float ffSmin(float a, float b, float k) {
            float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
            return mix(b, a, h) - k * h * (1.0 - h);
          }
          `,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>

          // Combine up to 5 simultaneous heat sources (slot 0 = bunker furnace, slots 1..4 = braziers)
          float ffMinSD = 99.0;
          float ffHeatWeighted = 0.0;
          float ffWeightSum = 0.0001;
          float ffCenterWarm = 0.0;

          for (int i = 0; i < 5; i++) {
            vec4 hs = uHeatSources[i];
            if (hs.z > 0.05) {
              float ffDist = length(vGroundWorldPos.xz - hs.xy);
              float ffSd = ffDist - hs.z;
              ffMinSD = ffSmin(ffMinSD, ffSd, 1.65);

              float ffSrcHeat = (i == 0)
                ? clamp(0.22 + hs.w * 0.88 + uStokeFlare * 0.72, 0.14, 1.85)
                : clamp(hs.w * 1.12, 0.0, 1.35);
              float ffW = exp(-max(0.0, ffSd + 1.2) * 0.72);
              ffHeatWeighted += ffSrcHeat * ffW;
              ffWeightSum += ffW;

              float ffRNormI = ffDist / max(1.0, hs.z);
              float ffLocalWarm = (1.0 - smoothstep(0.0, 0.92, ffRNormI)) * clamp(hs.w * 1.15 + (i == 0 ? 0.15 : 0.0), 0.0, 1.25);
              ffCenterWarm = max(ffCenterWarm, ffLocalWarm);
            }
          }

          float ffHeatStrength = clamp(ffHeatWeighted / ffWeightSum, 0.0, 1.85);

          // Continuous world-space organic melt edge perturbation across all merged heat circles
          float ffEdgeNoise = (ffFbm2D(vGroundWorldPos.xz * 0.28 + vec2(uTime * 0.032, -uTime * 0.024)) - 0.5) * 0.82;
          float ffSD = ffMinSD + ffEdgeNoise;

          // Melt interior mask (1 inside thawed cobblestone network, 0 outside on arctic snow)
          float ffMeltMask = 1.0 - smoothstep(-1.05, -0.05, ffSD);
          // Dark wet slush / refreeze puddle band hugging the merged melt perimeter
          float ffSlushBand = smoothstep(-1.75, -0.65, ffSD) * (1.0 - smoothstep(-0.25, 0.55, ffSD));

          // === 1. Wet Cobblestone / Slate Tiles inside melted heat network (procedural PBR textured) ===
          vec2 ffCobbleUv = vGroundWorldPos.xz * 0.36;
          vec3 ffCobbleTex = texture2D(uCobbleMap, ffCobbleUv).rgb;
          float ffCobbleHeight = texture2D(uCobbleBumpMap, ffCobbleUv).r;
          float ffCobbleFace = smoothstep(0.18, 0.56, ffCobbleHeight);
          float ffStoneGrain = ffNoise2D(vGroundWorldPos.xz * 4.2 + ffCobbleHeight * 3.5);

          // Blend textured masonry relief with wet darkened mortar & subtle hearth warmth variation
          vec3 ffMortarCol = vec3(0.048, 0.054, 0.066);
          vec3 ffSlateBase = ffCobbleTex * (0.64 + ffStoneGrain * 0.24) + vec3(0.032, 0.026, 0.022) * ffCobbleFace;
          vec3 ffCobbleCol = mix(ffMortarCol, ffSlateBase, ffCobbleFace);

          // Subtle directional stone bevel sheen across cobble crests
          float ffCobbleSlope = clamp((ffCobbleHeight - texture2D(uCobbleBumpMap, ffCobbleUv + vec2(0.012, 0.012)).r) * 3.2, -0.25, 0.35);
          ffCobbleCol += vec3(0.06, 0.07, 0.085) * max(0.0, ffCobbleSlope) * ffCobbleFace;

          // Dark wet puddle patches glistening across melted cobblestone
          float ffPuddle = smoothstep(0.50, 0.78, ffFbm2D(vGroundWorldPos.xz * 0.52 + vec2(3.1, -1.7)));
          ffCobbleCol = mix(ffCobbleCol, ffCobbleCol * 0.58, ffPuddle * 0.58);

          // Dark icy wet slush transition right at melt perimeter
          vec3 ffSlushCol = mix(vec3(0.10, 0.14, 0.20), vec3(0.22, 0.29, 0.38), ffStoneGrain);

          // === 2. Layered Wind-Sculpted Arctic Snow outside heat network ===
          vec2 ffWindUV = vec2(
            dot(vGroundWorldPos.xz, uWindDir),
            dot(vGroundWorldPos.xz, vec2(-uWindDir.y, uWindDir.x))
          );
          float ffSastrugi = ffFbm2D(vec2(ffWindUV.x * 0.14, ffWindUV.y * 0.42) + vec2(1.4, 2.8));
          float ffFineDrift = ffNoise2D(vGroundWorldPos.xz * 1.45);
          float ffTroughMask = smoothstep(0.56, 0.22, ffSastrugi) * (1.0 - smoothstep(0.0, 0.85, vGroundWorldPos.y));

          // Temperature-driven frost blue-shift & snow thickening (Day 1 -25C -> Day 3 -85C)
          vec3 ffSnowBase = diffuseColor.rgb;
          vec3 ffDay1Tint = vec3(0.96, 0.99, 1.03);
          vec3 ffDay3Tint = vec3(0.68, 0.84, 1.06);
          ffSnowBase *= mix(ffDay1Tint, ffDay3Tint, uColdFactor);

          // Darker wind-swept snow troughs & crisp wind-packed crests
          vec3 ffTroughCol = mix(vec3(0.45, 0.62, 0.84), vec3(0.26, 0.44, 0.72), uColdFactor);
          ffSnowBase = mix(ffSnowBase, ffTroughCol, ffTroughMask * (0.28 + uColdFactor * 0.24));
          ffSnowBase += vec3(0.07, 0.09, 0.11) * smoothstep(0.58, 0.86, ffSastrugi) * (0.7 + ffFineDrift * 0.5);

          // Blend snow -> slush -> wet cobblestone
          vec3 ffCombined = mix(ffSnowBase, ffCobbleCol, ffMeltMask);
          ffCombined = mix(ffCombined, ffSlushCol, ffSlushBand * 0.68);

          // === 2b. v7.0 GLSL Dynamic Drifting Blizzard Cloud Shadows (world-space 3-octave FBM) ===
          vec2 ffCloudUv = (vGroundWorldPos.xz - uCloudOffset) * 0.052;
          float ffCloudA = ffFbm2D(ffCloudUv);
          float ffCloudB = ffFbm2D(ffCloudUv * 1.95 + vec2(3.7, -2.1) - uCloudOffset * 0.018);
          float ffCloudRaw = ffCloudA * 0.68 + ffCloudB * 0.32;
          float ffCloudLight = smoothstep(0.32, 0.69, ffCloudRaw);
          float ffCloudShade = 1.0 - ffCloudLight;
          // Strongly attenuate cloud shadow inside warm hearth & brazier cobblestone melt rings
          float ffCloudProtect = clamp(ffMeltMask * 0.92 + ffSlushBand * 0.45, 0.0, 0.95);
          float ffCloudInfluence = (1.0 - ffCloudProtect) * clamp(uCloudShadowStrength, 0.0, 1.0);
          float ffCloudMod = mix(1.0, mix(1.08, 0.56, ffCloudShade), ffCloudInfluence);
          vec3 ffCloudIndigoTint = vec3(0.54, 0.68, 0.94);
          ffCombined *= ffCloudMod;
          ffCombined = mix(ffCombined, ffCombined * ffCloudIndigoTint, ffCloudShade * ffCloudInfluence * 0.40);

          diffuseColor.rgb = ffCombined;

          // === 3. View-dependent wet amber reflection, melt rim glow & snow micro-glint ===
          vec3 ffViewDir = normalize(cameraPosition - vGroundWorldPos);
          vec3 ffWorldN = normalize(vGroundWorldNormal);
          float ffFresnel = pow(1.0 - clamp(dot(ffWorldN, ffViewDir), 0.0, 1.0), 2.4);

          ffCenterWarm *= ffMeltMask;
          float ffWetGlint = (0.35 + 0.65 * ffCobbleFace) * (0.45 + 0.55 * ffPuddle) * (0.35 + 0.85 * ffFresnel);

          // Warm furnace / brazier amber sheen reflected on wet tiles
          vec3 ffAmberReflect = mix(vec3(0.95, 0.36, 0.06), vec3(1.0, 0.68, 0.24), clamp(ffCenterWarm, 0.0, 1.0));
          vec3 ffMeltEmissive = ffAmberReflect * ffCenterWarm * (0.22 + ffWetGlint * 0.38) * ffHeatStrength;

          // Glowing warm-orange / dark-wet transition rim right along the merged melt perimeter
          float ffRimWave = 0.55 + 0.45 * sin(vGroundWorldPos.x * 0.85 + vGroundWorldPos.z * 0.85 - uTime * 2.1 + ffEdgeNoise * 4.5);
          float ffRimBroad = exp(-pow((ffSD + 0.50) / 0.46, 2.0));
          float ffRimSharp = exp(-pow((ffSD + 0.42) / 0.14, 2.0));
          vec3 ffRimColor = mix(vec3(1.0, 0.34, 0.05), vec3(1.0, 0.78, 0.32), ffRimSharp * 0.72 + ffRimWave * 0.25);
          ffMeltEmissive += ffRimColor * (ffRimBroad * 0.58 + ffRimSharp * 0.95) * ffHeatStrength * (0.78 + 0.22 * ffRimWave);

          // Snow micro-glint / sparkle outside melt zone (jittered sub-cell crystalline pinpoints, zero blocky tiles)
          vec2 ffSparkUv = vGroundWorldPos.xz * 9.5;
          vec2 ffSparkCell = floor(ffSparkUv);
          vec2 ffSparkFrac = fract(ffSparkUv);
          float ffSpA = ffHash21(ffSparkCell);
          float ffSpB = ffHash21(ffSparkCell + vec2(37.2, 17.9));
          vec2 ffSparkCenter = vec2(0.22 + 0.56 * ffSpA, 0.22 + 0.56 * ffSpB);
          float ffSparkDot = smoothstep(0.16, 0.02, length(ffSparkFrac - ffSparkCenter));
          vec3 ffCrystalN = normalize(vec3((ffSpA - 0.5) * 1.15, 1.0, (ffSpB - 0.5) * 1.15));
          vec3 ffHalfVec = normalize(normalize(vec3(0.45, 0.78, 0.38)) + ffViewDir);
          float ffSparkSpec = pow(max(0.0, dot(ffCrystalN, ffHalfVec)), 20.0);
          float ffSparkGate = step(0.66, ffHash21(ffSparkCell + vec2(91.3, 53.1)));
          float ffSparkTwinkle = 0.55 + 0.45 * sin(uTime * 3.1 + ffSpA * 24.0);
          float ffSnowSparkle = ffSparkDot * ffSparkSpec * ffSparkGate * ffSparkTwinkle * (1.0 - ffMeltMask) * (1.0 - ffSlushBand) * (0.65 + uColdFactor * 0.5) * (1.0 - uStormIntensity * 0.25) * (0.58 + 0.42 * ffCloudLight);

          vec3 ffTotalGroundEmissive = ffMeltEmissive + vec3(0.84, 0.95, 1.0) * ffSnowSparkle * 1.15;

          // === 3b. v8.0 Polar Aurora Bounce Lighting on Snow Slopes (+0 Draw Calls) ===
          if (uAuroraStrength > 0.005) {
            // Smooth flowing curtain waves projected onto snow slopes in phase with sky aurora
            float ffAuWaveA = sin(vGroundWorldPos.x * 0.14 + vGroundWorldPos.z * 0.08 + uAuroraPhase * 0.42);
            float ffAuWaveB = cos(vGroundWorldPos.z * 0.12 - vGroundWorldPos.x * 0.09 - uAuroraPhase * 0.28);
            float ffAuWaveC = sin(vGroundWorldPos.x * 0.22 - vGroundWorldPos.z * 0.17 + uAuroraPhase * 0.68);
            float ffAuCurtain = smoothstep(-0.32, 0.88, ffAuWaveA * ffAuWaveB + 0.38 * ffAuWaveC);
            float ffAuShimmer = 0.5 + 0.5 * sin(vGroundWorldPos.x * 0.31 + vGroundWorldPos.z * 0.21 + uAuroraPhase * 0.95);

            // Modulate by snowdrift surface slope, facing, and grazing Fresnel sheen
            float ffSlopeTilt = clamp(1.0 - ffWorldN.y, 0.0, 0.55);
            float ffSlopeFace = clamp(0.64 + dot(ffWorldN.xz, vec2(-0.45, -0.89)) * 0.95, 0.30, 1.38);
            float ffSlopeCatch = (0.58 + ffSlopeTilt * 2.3 + ffFresnel * 0.44) * ffSlopeFace;

            // Teal-cyan (#24f5c7) + soft polar-violet (#a361ff) palette
            vec3 ffAuTeal = vec3(0.141, 0.961, 0.780);
            vec3 ffAuViolet = vec3(0.639, 0.380, 1.000);
            vec3 ffAuCol = mix(ffAuTeal, ffAuViolet, smoothstep(0.18, 0.85, ffAuShimmer * 0.65 + (1.0 - ffAuCurtain) * 0.35));

            // Yield naturally to warm orange furnace/brazier firelight inside bunker & outdoor heat melt circles
            float ffInBunkerX = 1.0 - smoothstep(4.0, 5.4, abs(vGroundWorldPos.x));
            float ffInBunkerZ = 1.0 - smoothstep(3.2, 4.6, abs(vGroundWorldPos.z));
            float ffBunkerMask = ffInBunkerX * ffInBunkerZ;
            float ffWarmYield = (1.0 - smoothstep(0.02, 0.62, ffMeltMask)) * (1.0 - smoothstep(0.05, 0.72, ffSlushBand)) * (1.0 - ffBunkerMask);

            float ffAuBand = (0.42 + 0.68 * ffAuCurtain) * ffSlopeCatch * ffWarmYield * uAuroraStrength;
            diffuseColor.rgb += ffAuCol * ffAuBand * 0.24;
            ffTotalGroundEmissive += ffAuCol * ffAuBand * (0.44 + 0.22 * ffSnowSparkle + 0.12 * ffCloudLight);
          }

          // === 3b-ii. v14.0 Liquid Fresnel Aurora Reflection Shimmer on Wet Cobble Porch & Melt Ring (+0 Draw Calls) ===
          float ffAuroraWetGloss = 0.0;
          if (uAuroraGlow > 0.004) {
            // Strictly exclude indoor shelter floor footprint (|x| < 4.4, |z| < 3.6)
            float ffOutdoorX = smoothstep(4.12, 4.58, abs(vGroundWorldPos.x));
            float ffOutdoorZ = smoothstep(3.32, 3.74, abs(vGroundWorldPos.z));
            float ffOutdoorMask = clamp(max(ffOutdoorX, ffOutdoorZ), 0.0, 1.0);

            // Focal wet cobblestone porch zone directly outside the south shelter doorway
            vec2 ffPorchRel = vec2(vGroundWorldPos.x / 4.6, (vGroundWorldPos.z - 5.55) / 2.75);
            float ffPorchZone = (1.0 - smoothstep(0.42, 1.18, length(ffPorchRel))) * smoothstep(3.48, 3.88, vGroundWorldPos.z);

            // Thawed wet cobblestones, dark meltwater puddles, and warm stove snow-melt wet stone rim
            float ffWetTileMask = ffMeltMask * (0.42 + 0.58 * ffPuddle) * (0.58 + 0.42 * ffCobbleFace);
            float ffWetRingRim = ffSlushBand * 0.96;
            float ffWetReflMask = clamp(ffWetTileMask + ffWetRingRim, 0.0, 1.0) * ffOutdoorMask;

            if (ffWetReflMask > 0.004) {
              // Cobblestone micro-normal from procedural bump derivatives + subtle liquid ripple wave
              float ffCobbleHx = texture2D(uCobbleBumpMap, ffCobbleUv + vec2(0.014, 0.0)).r;
              float ffCobbleHz = texture2D(uCobbleBumpMap, ffCobbleUv + vec2(0.0, 0.014)).r;
              float ffReduced = clamp(uAuroraReduced, 0.0, 1.0);
              float ffRippleAmp = mix(0.072, 0.022, ffReduced);
              float ffRippleX = sin(vGroundWorldPos.x * 3.3 + vGroundWorldPos.z * 2.0 + uAuroraPhase * 1.45) * ffRippleAmp;
              float ffRippleZ = cos(vGroundWorldPos.z * 3.0 - vGroundWorldPos.x * 2.3 - uAuroraPhase * 1.15) * ffRippleAmp;
              float ffMicroScale = mix(1.95, 0.88, ffPuddle);
              vec3 ffWetN = normalize(vec3(
                (ffCobbleHeight - ffCobbleHx) * ffMicroScale + ffRippleX,
                1.0,
                (ffCobbleHeight - ffCobbleHz) * ffMicroScale + ffRippleZ
              ));

              // Grazing view-angle Fresnel catch + wet stone bevel highlight
              float ffNdotV = clamp(dot(ffWetN, ffViewDir), 0.0, 1.0);
              float ffLiquidFresnel = pow(1.0 - ffNdotV, 2.05);
              float ffBevelCatch = clamp(abs(ffCobbleHeight - ffCobbleHx) + abs(ffCobbleHeight - ffCobbleHz), 0.0, 0.45) * 1.65;
              float ffFresnelWeight = (0.28 + 0.92 * ffLiquidFresnel + ffBevelCatch * 0.42) * (0.72 + 0.58 * ffPuddle);

              // Flowing emerald-cyan (#38f2c8) -> arctic-violet (#8b5cf6) reflected sky ribbon wave
              vec3 ffReflDir = reflect(-ffViewDir, ffWetN);
              vec2 ffRibUv = vGroundWorldPos.xz * 0.24 + ffReflDir.xz * 2.35;
              float ffRibA = sin(ffRibUv.x * 1.55 + ffRibUv.y * 0.88 + uAuroraPhase * 0.72);
              float ffRibB = cos(ffRibUv.y * 1.32 - ffRibUv.x * 0.96 - uAuroraPhase * 0.48);
              float ffRibC = sin(ffRibUv.x * 2.55 - ffRibUv.y * 1.85 + uAuroraPhase * 1.08);
              float ffRibBand = smoothstep(-0.26, 0.90, ffRibA * 0.58 + ffRibB * 0.42 + ffRibC * 0.28);

              float ffShimmerRaw = 0.5 + 0.5 * sin(ffRibUv.x * 3.2 + ffRibUv.y * 2.1 + uAuroraPhase * 1.62);
              float ffShimmer = mix(ffShimmerRaw, 0.52 + (ffShimmerRaw - 0.5) * 0.34, ffReduced);
              float ffColorMix = smoothstep(0.14, 0.86, ffShimmer * 0.56 + (0.5 + 0.5 * ffRibB) * 0.44);

              vec3 ffAuEmerald = vec3(0.220, 0.949, 0.784);      // #38f2c8
              vec3 ffAuArcticViolet = vec3(0.545, 0.361, 0.965); // #8b5cf6
              vec3 ffAuReflCol = mix(ffAuEmerald, ffAuArcticViolet, ffColorMix);

              // Preserve warm orange doorway lantern & fiery melt-ring seam contrast
              float ffLanternBalance = 1.0 - clamp(ffRimSharp * 0.46 + uStokeFlare * 0.22, 0.0, 0.54);
              float ffPorchBoost = 1.0 + ffPorchZone * 0.78;
              float ffReducedPeak = mix(1.0, 0.78, ffReduced);
              float ffReflIntensity =
                ffWetReflMask *
                ffFresnelWeight *
                (0.38 + 0.78 * ffRibBand) *
                ffLanternBalance *
                ffPorchBoost *
                ffReducedPeak *
                uAuroraGlow;

              diffuseColor.rgb += ffAuReflCol * ffReflIntensity * 0.16;
              ffTotalGroundEmissive += ffAuReflCol * ffReflIntensity * (0.48 + 0.24 * ffShimmer);
              ffAuroraWetGloss = clamp(ffWetReflMask * uAuroraGlow * 0.45, 0.0, 0.45);
            }
          }

          float ffWetness = clamp(ffMeltMask * (0.68 + ffPuddle * 0.32) + ffSlushBand * 0.85, 0.0, 1.0);

          // === 3c. v10.0 Frostpunk Real-Time GLSL Thermal Vision Overlay (+0 Draw Calls) ===
          float ffThermalBlend = clamp(uThermalVision, 0.0, 1.0);
          if (ffThermalBlend > 0.001) {
            // 1. Tactical cobalt-blue / polar-indigo cold snowfield base + elevation & grid contours
            float ffThDriftMod = clamp(ffSastrugi * 0.55 + vGroundWorldPos.y * 0.28 + (1.0 - uColdFactor) * 0.12, 0.0, 1.0);
            vec3 ffThDeepCobalt = vec3(0.035, 0.078, 0.212);   // #091436
            vec3 ffThPolarIndigo = vec3(0.094, 0.161, 0.361);  // #18295c
            vec3 ffThBase = mix(ffThDeepCobalt, ffThPolarIndigo, ffThDriftMod);

            float ffThDistOrigin = length(vGroundWorldPos.xz);
            float ffThGridFade = 1.0 - smoothstep(26.0, 48.0, ffThDistOrigin);
            vec2 ffThMajorG = abs(fract(vGroundWorldPos.xz * 0.25 + 0.5) - 0.5);
            float ffThMajorLine = 1.0 - smoothstep(0.012, 0.030, min(ffThMajorG.x, ffThMajorG.y));
            vec2 ffThMinorG = abs(fract(vGroundWorldPos.xz * 1.0 + 0.5) - 0.5);
            float ffThMinorLine = 1.0 - smoothstep(0.018, 0.044, min(ffThMinorG.x, ffThMinorG.y));
            float ffThElevRing = (1.0 - smoothstep(0.025, 0.075, abs(fract(vGroundWorldPos.y * 2.2) - 0.5))) * smoothstep(0.04, 0.16, vGroundWorldPos.y);
            float ffThGridMask = clamp(ffThMajorLine * 0.52 + ffThMinorLine * 0.16 + ffThElevRing * 0.42, 0.0, 1.0) * ffThGridFade;

            // 2. Unified Furnace (slot 0) + 4 Outdoor Braziers (slots 1..4) thermal field
            float ffThHeat = 0.0;
            float ffThHeatSD = 99.0;
            for (int ti = 0; ti < 5; ti++) {
              vec4 ths = uHeatSources[ti];
              if (ths.z > 0.05) {
                float tDist = length(vGroundWorldPos.xz - ths.xy);
                float tRad = ths.z * (ti == 0 ? 1.24 : 1.18);
                float tPower = (ti == 0)
                  ? clamp(0.18 + ths.w * 0.94 + uStokeFlare * 0.45, 0.0, 1.38)
                  : clamp(ths.w * 1.15, 0.0, 1.22);
                if (tPower > 0.02) {
                  float tRNorm = tDist / max(1.0, tRad);
                  float tCoreHeat = pow(clamp(1.0 - tRNorm, 0.0, 1.0), 1.26) * tPower;
                  float tHaloHeat = (1.0 - smoothstep(0.72, 1.46, tRNorm)) * tPower * 0.28;
                  ffThHeat = clamp(ffThHeat + tCoreHeat * (1.0 - ffThHeat * 0.36) + tHaloHeat * (1.0 - ffThHeat * 0.62), 0.0, 1.38);
                  ffThHeatSD = ffSmin(ffThHeatSD, tDist - tRad, 1.85);
                }
              }
            }

            // Multi-stop Frostpunk thermal ramp: cobalt -> violet -> crimson-amber -> fiery orange -> rich molten gold
            vec3 ffThViolet = vec3(0.245, 0.085, 0.485);
            vec3 ffThCrimson = vec3(0.785, 0.120, 0.185);
            vec3 ffThOrange = vec3(0.985, 0.295, 0.035);
            vec3 ffThGold = vec3(1.000, 0.615, 0.085);
            vec3 ffThCoreGold = vec3(1.000, 0.825, 0.265);

            vec3 ffThCol = ffThBase;
            ffThCol = mix(ffThCol, ffThViolet, smoothstep(0.05, 0.24, ffThHeat));
            ffThCol = mix(ffThCol, ffThCrimson, smoothstep(0.24, 0.50, ffThHeat));
            ffThCol = mix(ffThCol, ffThOrange, smoothstep(0.50, 0.78, ffThHeat));
            ffThCol = mix(ffThCol, ffThGold, smoothstep(0.78, 1.04, ffThHeat));
            ffThCol = mix(ffThCol, ffThCoreGold, smoothstep(1.04, 1.34, ffThHeat));

            // Add subtle tactical cobalt grid lines on cold terrain & gently tint inside warm zones
            vec3 ffThGridCol = mix(vec3(0.20, 0.48, 0.90), vec3(1.0, 0.70, 0.26), smoothstep(0.28, 0.86, ffThHeat));
            ffThCol += ffThGridCol * ffThGridMask * (0.28 - 0.14 * smoothstep(0.2, 0.9, ffThHeat));

            // Crisp concentric isotherm contour rings & glowing heat-network perimeter band
            float ffIsoFract = abs(fract(ffThHeat * 5.0) - 0.5);
            float ffIsoLine = (1.0 - smoothstep(0.015, 0.068, ffIsoFract)) * smoothstep(0.09, 0.22, ffThHeat);
            float ffPerimRing = exp(-pow(ffThHeatSD / 0.17, 2.0));
            float ffPerimWave = exp(-pow(fract(-ffThHeatSD * 0.22 + uTime * 0.24) - 0.5, 2.0) * 65.0) * smoothstep(-3.8, -0.2, ffThHeatSD) * (1.0 - smoothstep(-0.1, 0.6, ffThHeatSD));
            vec3 ffIsoCol = mix(vec3(1.0, 0.48, 0.10), vec3(1.0, 0.84, 0.34), smoothstep(0.35, 0.95, ffThHeat));
            vec3 ffThAccentGlow = ffIsoCol * (ffIsoLine * 0.20 + ffPerimRing * 0.36 + ffPerimWave * 0.18);
            ffThCol = mix(ffThCol, ffIsoCol, clamp(ffIsoLine * 0.34 + ffPerimRing * 0.48, 0.0, 0.65));

            // 3. Metro Windbreak Insulated Thermal Refuge (#10d8a8 emerald-teal + crisp pulsing ring)
            if (uThermalMetro.w > 0.5) {
              float ffMetroDist = length(vGroundWorldPos.xz - uThermalMetro.xy);
              float ffMetroR = max(0.5, uThermalMetro.z);
              float ffMetroFill = 1.0 - smoothstep(ffMetroR * 0.72, ffMetroR + 0.15, ffMetroDist);
              float ffMetroCore = 1.0 - smoothstep(0.0, ffMetroR * 0.85, ffMetroDist);
              float ffMetroPulse = 0.76 + 0.24 * sin(uTime * 3.4);
              float ffMetroBorder = exp(-pow((ffMetroDist - ffMetroR) / 0.20, 2.0));
              float ffMetroInnerIso = (1.0 - smoothstep(0.02, 0.08, abs(fract(ffMetroDist * 0.55 - uTime * 0.18) - 0.5))) * ffMetroFill;
              vec3 ffMetroDeep = vec3(0.035, 0.340, 0.310);
              vec3 ffMetroTeal = vec3(0.063, 0.847, 0.659); // #10d8a8
              vec3 ffMetroCol = mix(ffMetroDeep, ffMetroTeal, 0.38 + 0.48 * ffMetroCore);
              ffThCol = mix(ffThCol, ffMetroCol, ffMetroFill * 0.86);
              ffThCol = mix(ffThCol, vec3(0.38, 1.0, 0.86), clamp(ffMetroBorder * 0.82 + ffMetroInnerIso * 0.26, 0.0, 0.9));
              ffThAccentGlow += ffMetroTeal * (ffMetroBorder * 0.58 * ffMetroPulse + ffMetroInnerIso * 0.18 + ffMetroFill * 0.12);
            }

            // 4. Broken Window Directional Cold-Draft Fan Plumes (electric-cyan #22e5ff -> ice-white #c8f8ff)
            float ffColdDraft = 0.0;
            float ffColdRipples = 0.0;
            for (int wi = 0; wi < 3; wi++) {
              vec4 tw = uThermalWindows[wi];
              if (tw.z > 0.5) {
                vec2 wDir = (tw.w < 0.5)
                  ? vec2(-1.0, 0.0)
                  : ((tw.w < 1.5) ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
                vec2 wTan = vec2(-wDir.y, wDir.x);
                vec2 dWin = vGroundWorldPos.xz - tw.xy;
                float fwd = dot(dWin, wDir);
                float lat = dot(dWin, wTan);
                float halfSpread = 0.84 + max(0.0, fwd) * 0.54;
                float fwdMask = smoothstep(-0.45, 0.18, fwd) * (1.0 - smoothstep(4.8, 6.8, fwd));
                float latMask = 1.0 - smoothstep(halfSpread * 0.34, halfSpread, abs(lat));
                float waveA = 0.5 + 0.5 * sin(fwd * 4.4 - uTime * 8.2 + abs(lat) * 2.1);
                float waveB = 0.5 + 0.5 * cos(fwd * 7.8 - uTime * 11.6 - lat * 2.9);
                float draftNoise = ffNoise2D(vec2(fwd * 1.35 - uTime * 3.8, lat * 1.85));
                float plume = fwdMask * latMask * (0.72 + 0.24 * waveA + 0.14 * waveB) * (0.80 + 0.30 * draftNoise);
                float chevron = smoothstep(0.66, 0.95, waveA) * fwdMask * latMask;
                float sillOrigin = exp(-dot(dWin, dWin) * 0.72);
                ffColdDraft = max(ffColdDraft, clamp(plume * 1.24 + sillOrigin * 1.08, 0.0, 1.35));
                ffColdRipples = max(ffColdRipples, chevron + sillOrigin * 0.82);
              }
            }
            if (ffColdDraft > 0.01) {
              vec3 ffColdEdge = vec3(0.025, 0.285, 0.720);   // Deep icy cobalt rim to cut through orange heat
              vec3 ffCyanOuter = vec3(0.020, 0.840, 1.000);  // Vivid electric cyan
              vec3 ffIceWhite = vec3(0.840, 0.990, 1.000);   // Crisp frost white core
              vec3 ffDraftCol = mix(ffColdEdge, ffCyanOuter, smoothstep(0.08, 0.45, ffColdDraft));
              ffDraftCol = mix(ffDraftCol, ffIceWhite, clamp(ffColdRipples * 0.65 + smoothstep(0.62, 1.15, ffColdDraft) * 0.42, 0.0, 1.0));
              float ffDraftMix = clamp(smoothstep(0.03, 0.35, ffColdDraft) * 0.98, 0.0, 0.99);
              ffThCol = mix(ffThCol, ffDraftCol, ffDraftMix);
              ffThAccentGlow = mix(ffThAccentGlow, ffDraftCol * (0.58 + 0.38 * ffColdRipples), ffDraftMix);
            }

            // Controlled diffuse + emissive split: prevents point-light beige blowout while keeping rich Frostpunk saturation
            vec3 ffThermalDiffuse = ffThCol * 0.15;
            vec3 ffThermalEmissive = min(ffThCol * 0.74 + ffThAccentGlow * 0.78, vec3(1.06));
            diffuseColor.rgb = mix(diffuseColor.rgb, ffThermalDiffuse, ffThermalBlend);
            ffTotalGroundEmissive = mix(ffTotalGroundEmissive, ffThermalEmissive, ffThermalBlend);
          }
          `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
          #include <roughnessmap_fragment>
          // Preserve procedural snowRoughnessMap crystalline glints outside melt zone,
          // and transition cleanly into glistening wet cobblestone masonry inside heat network.
          float ffSnowRough = clamp(roughnessFactor * mix(1.02, 0.82, uColdFactor), 0.18, 0.96);
          float ffCobbleRough = mix(0.76, 0.20, ffCobbleFace) * mix(1.0, 0.48, ffPuddle);
          roughnessFactor = mix(ffSnowRough, ffCobbleRough, ffMeltMask);
          roughnessFactor = mix(roughnessFactor, 0.16, ffSlushBand * 0.82);
          roughnessFactor = max(0.08, roughnessFactor - ffAuroraWetGloss * 0.14);
          roughnessFactor = mix(roughnessFactor, 0.88, ffThermalBlend);
          `,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          /* glsl */ `
          #include <metalnessmap_fragment>
          metalnessFactor = mix(0.03 + uColdFactor * 0.04, 0.18, ffWetness);
          metalnessFactor = mix(metalnessFactor, 0.04, ffThermalBlend);
          `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `
          #include <emissivemap_fragment>
          totalEmissiveRadiance += ffTotalGroundEmissive;
          `,
        );
    };

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'SnowfieldGround';
    mesh.position.set(0, 0, 0);
    mesh.receiveShadow = true;
    const hit: InteractableHit = { kind: 'ground', x: 0, z: 0 };
    mesh.userData.interactable = hit;
    return mesh;
  }

  private collectBunkerThresholdProps(): void {
    // Stepping stone slabs outside south door guiding toward the snowfield -> batched into staticMatteBoxes
    const coords: Array<[number, number, number]> = [
      [0, 4.1, 0.02],
      [-0.25, 4.95, -0.05],
      [0.2, 5.8, 0.04],
      [-0.1, 6.75, -0.03],
    ];
    for (const [sx, sz, rot] of coords) {
      this.staticMatteBoxes.push({
        x: sx,
        y: 0.015,
        z: sz,
        sx: 1.15,
        sy: 0.07,
        sz: 0.62,
        ry: rot,
        color: 0x4b5563,
      });
    }

    // Frozen cracked asphalt avenue patches strictly outside the melt ring with soft feathered edges (1 draw call)
    const roadAlphaCanvas = document.createElement('canvas');
    roadAlphaCanvas.width = 128;
    roadAlphaCanvas.height = 128;
    const roadCtx = roadAlphaCanvas.getContext('2d');
    if (roadCtx) {
      roadCtx.clearRect(0, 0, 128, 128);
      const grad = roadCtx.createRadialGradient(64, 64, 14, 64, 64, 58);
      grad.addColorStop(0.0, 'rgba(255,255,255,0.85)');
      grad.addColorStop(0.55, 'rgba(255,255,255,0.48)');
      grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
      roadCtx.fillStyle = grad;
      roadCtx.fillRect(0, 0, 128, 128);
    }
    const roadAlphaTex = this.trackTex(new THREE.CanvasTexture(roadAlphaCanvas));
    const roadGeo = this.trackGeo(new THREE.PlaneGeometry(4.2, 2.8));
    roadGeo.rotateX(-Math.PI / 2);
    const roadMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c718c,
        alphaMap: roadAlphaTex,
        roughness: 0.94,
        metalness: 0.04,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      }),
    );
    const patches: Array<[number, number, number]> = [
      [-1.0, 12.6, 0.08],
      [1.4, 15.8, -0.14],
      [11.8, 4.6, -0.18],
      [-11.6, 4.9, 0.22],
      // Subtle expedition road cues leading toward the 3 v5.0 far landmarks (0 extra draw calls)
      [-17.2, -13.6, 0.72],
      [15.4, 13.8, -0.78],
      [0.4, -18.2, 0.05],
    ];
    const roadMesh = new THREE.InstancedMesh(roadGeo, roadMat, patches.length);
    roadMesh.receiveShadow = true;
    for (let i = 0; i < patches.length; i++) {
      const [px, pz, rot] = patches[i];
      this.tmpDummy.position.set(px, sampleSnowHeight(px, pz) + 0.022, pz);
      this.tmpDummy.rotation.set(0, rot, 0);
      this.tmpDummy.scale.set(1, 1, 1);
      this.tmpDummy.updateMatrix();
      roadMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    roadMesh.instanceMatrix.needsUpdate = true;
    this.root.add(roadMesh);
  }

  private isClearForProp(x: number, z: number, minRadiusFromLandmarks = 2.6): boolean {
    const r = Math.hypot(x, z);
    // Keep bunker & immediate yard clear
    if (r < 8.4) return false;
    // Keep south approach corridor completely unobstructed
    if (Math.abs(x) < 3.8 && z > 3.2 && z < 11.0) return false;
    // Keep all landmark zones clear (generous exclusion around v5.0 far landmarks so props never clip)
    for (const bp of LANDMARK_BLUEPRINTS) {
      const clearR = bp.farLandmark ? bp.radius + Math.max(3.6, minRadiusFromLandmarks + 1.4) : bp.radius + minRadiusFromLandmarks;
      if (Math.hypot(x - bp.x, z - bp.z) < clearR) {
        return false;
      }
    }
    if (Math.hypot(x - OVERPASS_SPEC.x, z - OVERPASS_SPEC.z) < 8.6) return false;
    if (Math.hypot(x - METRO_SHELTER_SPEC.x, z - METRO_SHELTER_SPEC.z) < 7.8) return false;
    if (Math.hypot(x - RADAR_STATION_SPEC.x, z - RADAR_STATION_SPEC.z) < 7.6) return false;
    // Keep all Heat Brazier & Distress Rescue beacon pads unobstructed
    for (const bp of BRAZIER_BLUEPRINTS) {
      if (Math.hypot(x - bp.x, z - bp.z) < 2.8) {
        return false;
      }
    }
    for (const ds of RESCUABLE_SURVIVOR_BLUEPRINTS) {
      if (Math.hypot(x - ds.spawnX, z - ds.spawnZ) < 2.8) {
        return false;
      }
    }
    // Keep icequake fissure zones clear of rocks/pines
    for (const cr of ICE_CRACK_SLOTS) {
      if (Math.hypot(x - cr.x, z - cr.z) < 3.4) {
        return false;
      }
    }
    // Keep v8.0 buried supply cache snow-mounds clear of rocks/pines
    for (const bc of BURIED_CACHE_BLUEPRINTS) {
      if (Math.hypot(x - bc.x, z - bc.z) < 2.6) {
        return false;
      }
    }
    return true;
  }

  /**
   * v11.0 Far Arctic Glacier Mountain Skyline Ring (1 single static merged BufferGeometry = +1 draw call ONLY, 0 leaks).
   * Sits strictly outside playRadius (31.5), safely behind all 3 far landmarks and outer ruined city silhouettes,
   * with dramatic taller Nordic glacier ridges in the N/NW/NE backdrop framing the 3s opening dive camera.
   */
  private buildGlacierMountainRing(): void {
    const rng = createRng(20261111);
    const ANG_SEG = 96;
    const RAD_RINGS = 6;
    const SPUR_COUNT = 26;
    const SPUR_SIDES = 6;

    // Precompute ring grid coordinates (ANG_SEG x RAD_RINGS)
    const ringX = new Float32Array(ANG_SEG * RAD_RINGS);
    const ringY = new Float32Array(ANG_SEG * RAD_RINGS);
    const ringZ = new Float32Array(ANG_SEG * RAD_RINGS);
    const ringNormH = new Float32Array(ANG_SEG * RAD_RINGS);

    // Deterministic angular jitter & multi-peak alpine profile per azimuth slice
    const ridgeHeights = new Float32Array(ANG_SEG);
    const ridgeRadii = new Float32Array(ANG_SEG);
    const ridgeJitter = new Float32Array(ANG_SEG);

    for (let i = 0; i < ANG_SEG; i++) {
      const a = (i / ANG_SEG) * Math.PI * 2;
      const sinA = Math.sin(a);
      const cosA = Math.cos(a);
      // North is -Z (sinA < 0); South is +Z (sinA > 0)
      const northWeight = Math.max(0, -sinA);
      const southWeight = Math.max(0, sinA);
      // Extra drama along N / NW / NE horizon (where dive camera and outdoor cameras look)
      const nwBoost = Math.pow(Math.max(0, -sinA * 0.82 - cosA * 0.57), 1.6);
      const neBoost = Math.pow(Math.max(0, -sinA * 0.82 + cosA * 0.57), 1.6);

      // Sharp serrated alpine ridgeline via folded harmonics (no soft sinusoidal hills)
      const ridgeA = 1.0 - Math.abs(Math.sin(a * 5.0 + 0.45));
      const ridgeB = 1.0 - Math.abs(Math.sin(a * 11.0 - 0.9));
      const ridgeC = 1.0 - Math.abs(Math.cos(a * 19.0 + 1.4));
      const jagged = Math.pow(ridgeA, 1.35) * 0.52 + Math.pow(ridgeB, 1.55) * 0.32 + ridgeC * 0.16;

      // Peak height: ~12-16m in South, ~23-35m in North / NW / NE so snow-capped ridges crown above perimeter ruins
      const baseH = 11.4 + northWeight * 10.6 + (nwBoost + neBoost) * 5.2 - southWeight * 1.6;
      const peakH = Math.min(35.5, Math.max(11.5, baseH + jagged * (7.2 + northWeight * 5.4) + (rng() - 0.35) * 2.4));
      ridgeHeights[i] = peakH;

      // Ridge crest radius: ~52.5..56.0m (pushed slightly further in South so opening dive camera stays well inside)
      ridgeRadii[i] = 52.8 + southWeight * 3.6 + (rng() - 0.5) * 2.4 + (1.0 - ridgeA) * 1.4;
      ridgeJitter[i] = (rng() - 0.5) * 0.032;
    }

    // Smoothly couple adjacent ridge slices slightly while keeping crisp alpine crags
    for (let i = 0; i < ANG_SEG; i++) {
      const a = (i / ANG_SEG) * Math.PI * 2 + ridgeJitter[i];
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const southWeight = Math.max(0, sinA);
      const crestR = ridgeRadii[i];
      const crestH = ridgeHeights[i];
      const subRidgeA = 0.25 + 0.11 * Math.abs(Math.sin(a * 14.0 + 0.6));
      const subRidgeB = 0.58 + 0.14 * Math.abs(Math.cos(a * 17.0 - 0.8));

      // 6 radial profile stations from inner snowfield skirt -> summit ridge -> outer back skirt
      const radii = [
        Math.max(46.2, crestR - 6.2 - southWeight * 0.4), // Ring 0: inner foot tucked under ground
        crestR - 3.9,                                     // Ring 1: granite/talus foothills
        crestR - 1.9,                                     // Ring 2: mid glacier-blue slope
        crestR,                                           // Ring 3: primary jagged snow ridge crest
        crestR + 4.4,                                     // Ring 4: outer shoulder
        crestR + 10.6,                                    // Ring 5: outer base tucked below horizon
      ];
      const heights = [
        -0.65,
        crestH * subRidgeA,
        crestH * subRidgeB,
        crestH,
        crestH * 0.48,
        -1.2,
      ];
      const normHs = [0.0, subRidgeA, subRidgeB, 1.0, 0.48, 0.0];

      for (let r = 0; r < RAD_RINGS; r++) {
        const idx = i * RAD_RINGS + r;
        ringX[idx] = cosA * radii[r];
        ringY[idx] = heights[r];
        ringZ[idx] = sinA * radii[r];
        ringNormH[idx] = normHs[r];
      }
    }

    // Total triangles: continuous ring quads + merged jagged secondary alpine pinnacle spurs
    const ringTris = ANG_SEG * (RAD_RINGS - 1) * 2;
    const spurTris = SPUR_COUNT * SPUR_SIDES;
    const totalVerts = (ringTris + spurTris) * 3;
    const positions = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);

    const colGranite = new THREE.Color(0x1b2a3f);
    const colGlacierDeep = new THREE.Color(0x2f537c);
    const colGlacierMid = new THREE.Color(0x5e8fba);
    const colSnowSlope = new THREE.Color(0xbcdcf5);
    const colSnowCrest = new THREE.Color(0xe6f5ff);
    const colAuroraRim = new THREE.Color(0xbef4f2);
    const tmpCol = new THREE.Color();

    let vCursor = 0;
    const pushVertex = (x: number, y: number, z: number, normH: number, toneBias: number): void => {
      const p3 = vCursor * 3;
      positions[p3] = x;
      positions[p3 + 1] = y;
      positions[p3 + 2] = z;

      const h = Math.max(0, Math.min(1, normH + toneBias * 0.08));
      if (h < 0.22) {
        tmpCol.copy(colGranite).lerp(colGlacierDeep, h / 0.22);
      } else if (h < 0.54) {
        tmpCol.copy(colGlacierDeep).lerp(colGlacierMid, (h - 0.22) / 0.32);
      } else if (h < 0.8) {
        tmpCol.copy(colGlacierMid).lerp(colSnowSlope, (h - 0.54) / 0.26);
      } else {
        const crestT = (h - 0.8) / 0.2;
        tmpCol.copy(colSnowSlope).lerp(colSnowCrest, crestT);
        // Subtle luminous aurora-teal / ice-silver rim highlight on upper ridge crests
        tmpCol.lerp(colAuroraRim, crestT * 0.24);
      }

      // Slight cool facet variation
      const shade = 0.94 + toneBias * 0.1;
      colors[p3] = Math.min(1, tmpCol.r * shade);
      colors[p3 + 1] = Math.min(1, tmpCol.g * shade);
      colors[p3 + 2] = Math.min(1, tmpCol.b * shade);
      vCursor++;
    };

    // 1. Continuous 360° glacial mountain ring (CCW inward/upward winding verified for front faces)
    for (let i = 0; i < ANG_SEG; i++) {
      const nextI = (i + 1) % ANG_SEG;
      for (let r = 0; r < RAD_RINGS - 1; r++) {
        const i00 = i * RAD_RINGS + r;
        const i10 = nextI * RAD_RINGS + r;
        const i01 = i * RAD_RINGS + (r + 1);
        const i11 = nextI * RAD_RINGS + (r + 1);
        const facetVarA = (rng() - 0.5) * 0.9;
        const facetVarB = (rng() - 0.5) * 0.9;

        // Triangle 1: (P00, P10, P01)
        pushVertex(ringX[i00], ringY[i00], ringZ[i00], ringNormH[i00], facetVarA);
        pushVertex(ringX[i10], ringY[i10], ringZ[i10], ringNormH[i10], facetVarA);
        pushVertex(ringX[i01], ringY[i01], ringZ[i01], ringNormH[i01], facetVarA);

        // Triangle 2: (P10, P11, P01)
        pushVertex(ringX[i10], ringY[i10], ringZ[i10], ringNormH[i10], facetVarB);
        pushVertex(ringX[i11], ringY[i11], ringZ[i11], ringNormH[i11], facetVarB);
        pushVertex(ringX[i01], ringY[i01], ringZ[i01], ringNormH[i01], facetVarB);
      }
    }

    // 2. Merged low-poly secondary alpine pinnacle spurs along inner flanks (same BufferGeometry = 0 extra draw calls)
    for (let s = 0; s < SPUR_COUNT; s++) {
      const baseAngle = (s / SPUR_COUNT) * Math.PI * 2 + (rng() - 0.5) * 0.16;
      const sinA = Math.sin(baseAngle);
      const northWeight = Math.max(0, -sinA);
      const southWeight = Math.max(0, sinA);
      const dist = 50.0 + southWeight * 3.4 + rng() * 3.8;
      const cx = Math.cos(baseAngle) * dist;
      const cz = Math.sin(baseAngle) * dist;
      const baseY = -0.6;
      const peakH = 10.5 + northWeight * 12.2 + rng() * 5.8 - southWeight * 2.0;
      const radX = 3.2 + rng() * 2.4;
      const radZ = 3.2 + rng() * 2.4;
      const apexLeanX = (rng() - 0.5) * 1.4;
      const apexLeanZ = (rng() - 0.5) * 1.4;
      const yaw = rng() * Math.PI * 2;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);

      for (let k = 0; k < SPUR_SIDES; k++) {
        const t0 = (k / SPUR_SIDES) * Math.PI * 2;
        const t1 = ((k + 1) / SPUR_SIDES) * Math.PI * 2;
        const lx0 = Math.cos(t0) * radX;
        const lz0 = Math.sin(t0) * radZ;
        const lx1 = Math.cos(t1) * radX;
        const lz1 = Math.sin(t1) * radZ;
        const bx0 = cx + lx0 * cosY - lz0 * sinY;
        const bz0 = cz + lx0 * sinY + lz0 * cosY;
        const bx1 = cx + lx1 * cosY - lz1 * sinY;
        const bz1 = cz + lx1 * sinY + lz1 * cosY;
        const fVar = (rng() - 0.5) * 0.85;

        // Outward-upward winding: (B[k], Apex, B[k+1])
        pushVertex(bx0, baseY, bz0, 0.04, fVar);
        pushVertex(cx + apexLeanX, peakH, cz + apexLeanZ, 0.96, fVar);
        pushVertex(bx1, baseY, bz1, 0.04, fVar);
      }
    }

    const geo = this.trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.08,
        fog: true,
        flatShading: true,
      }),
    );
    const groundUniforms = this.groundUniforms;
    mat.customProgramCacheKey = () => 'frostfall-glacier-skyline-v1';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uAuroraStrength = groundUniforms.uAuroraStrength;
      shader.uniforms.uAuroraPhase = groundUniforms.uAuroraPhase;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying vec3 vGlacierWorldPos;
          `,
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `
          #include <worldpos_vertex>
          vGlacierWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          `,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uAuroraStrength;
          uniform float uAuroraPhase;
          varying vec3 vGlacierWorldPos;
          `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `
          #include <emissivemap_fragment>
          float ridgeRim = smoothstep(13.5, 30.0, vGlacierWorldPos.y);
          float auroraWave = 0.5 + 0.5 * sin(vGlacierWorldPos.x * 0.075 - vGlacierWorldPos.z * 0.055 + uAuroraPhase * 0.36);
          vec3 iceSilver = vec3(0.80, 0.93, 1.0);
          vec3 auroraTeal = mix(vec3(0.20, 0.90, 0.84), vec3(0.46, 0.82, 1.0), auroraWave);
          float auroraAmt = clamp(uAuroraStrength, 0.0, 1.45);
          totalEmissiveRadiance += ridgeRim * (iceSilver * 0.11 + auroraTeal * auroraAmt * (0.14 + 0.075 * auroraWave));
          `,
        );
    };

    const mountainRing = new THREE.Mesh(geo, mat);
    mountainRing.name = 'ArcticGlacierMountainRing';
    mountainRing.castShadow = false;
    mountainRing.receiveShadow = false;
    mountainRing.matrixAutoUpdate = false;
    mountainRing.updateMatrix();
    this.root.add(mountainRing);
  }

  private buildRuinsDistrict(): void {
    const rng = createRng(20261214);
    const dummy = this.tmpDummy;

    // --- A. Outer Ruined City Skyline (batched into unified textured staticConcreteBoxes -> saves 1 draw call!) ---
    const buildingCount = 54;
    const winGeo = this.trackGeo(new THREE.PlaneGeometry(0.62, 0.85));
    const winMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
      }),
    );
    const maxWindows = buildingCount * 8;
    const winMesh = new THREE.InstancedMesh(winGeo, winMat, maxWindows);
    let winIdx = 0;

    const bldgColor = new THREE.Color();
    const winColor = new THREE.Color();

    for (let i = 0; i < buildingCount; i++) {
      const baseAngle = (i / buildingCount) * Math.PI * 2 + (rng() - 0.5) * 0.1;
      const southFactor = Math.max(0, Math.sin(baseAngle)); // +Z is south
      const radius = 38.5 + rng() * 11.5 + southFactor * 3.0;
      const bx = Math.cos(baseAngle) * radius;
      const bz = Math.sin(baseAngle) * radius;
      const groundY = sampleSnowHeight(bx, bz);

      const bw = 3.8 + rng() * 4.8;
      const bd = 3.6 + rng() * 4.6;
      const bh = (6.5 + rng() * 13.5) * (1 - southFactor * 0.32);
      const yaw = -baseAngle + (rng() - 0.5) * 0.45;
      const tiltX = (rng() - 0.5) * 0.06;
      const tiltZ = (rng() - 0.5) * 0.06;

      bldgColor.setHSL(0.58 + (rng() - 0.5) * 0.04, 0.18, 0.28 + rng() * 0.14);
      this.staticConcreteBoxes.push({
        x: bx,
        y: groundY + bh * 0.5 - 0.6,
        z: bz,
        sx: bw,
        sy: bh,
        sz: bd,
        rx: tiltX,
        ry: yaw,
        rz: tiltZ,
        color: bldgColor.getHex(),
      });

      // Collect roof snow cap for unified snowCap InstancedMesh
      this.extraSnowCaps.push({
        x: bx,
        y: groundY + bh - 0.55,
        z: bz,
        sx: bw * 1.04,
        sy: 0.38,
        sz: bd * 1.04,
        rx: tiltX,
        ry: yaw,
        rz: tiltZ,
        color: 0xd6e8fb,
      });

      // Distant frost-lit or dim amber windows on the arena-facing side
      const faceDirX = -Math.cos(baseAngle);
      const faceDirZ = -Math.sin(baseAngle);
      const rightX = -faceDirZ;
      const rightZ = faceDirX;
      const faceYaw = Math.atan2(faceDirX, faceDirZ);
      const floors = Math.min(4, Math.max(1, Math.floor(bh / 3.4)));
      for (let f = 0; f < floors && winIdx < maxWindows; f++) {
        for (let col = -1; col <= 1 && winIdx < maxWindows; col += 2) {
          if (rng() < 0.45) continue;
          const wy = groundY + 2.1 + f * 2.9;
          const along = col * (bw * 0.22);
          const wx = bx + faceDirX * (bd * 0.51) + rightX * along;
          const wz = bz + faceDirZ * (bd * 0.51) + rightZ * along;
          dummy.position.set(wx, wy, wz);
          dummy.rotation.set(0, faceYaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          winMesh.setMatrixAt(winIdx, dummy.matrix);
          if (rng() < 0.18) {
            winColor.setHex(0xd99b52);
          } else {
            winColor.setHex(0x6ba6d6);
          }
          winMesh.setColorAt(winIdx, winColor);
          winIdx++;
        }
      }
    }

    winMesh.count = winIdx;
    winMesh.instanceMatrix.needsUpdate = true;
    if (winMesh.instanceColor) winMesh.instanceColor.needsUpdate = true;
    this.root.add(winMesh);

    // --- B. Snow-Covered Dead Pine Trees (3 InstancedMeshes: trunks, merged 2-tier foliage, snow caps) ---
    const treePositions: Array<{ x: number; z: number; s: number; rot: number; lean: number }> = [];
    for (let attempt = 0; attempt < 340 && treePositions.length < 66; attempt++) {
      const angle = rng() * Math.PI * 2;
      const r = 13.5 + rng() * 22.5;
      const tx = Math.cos(angle) * r;
      const tz = Math.sin(angle) * r;
      if (!this.isClearForProp(tx, tz, 2.5)) continue;
      if (treePositions.some((p) => Math.hypot(p.x - tx, p.z - tz) < 2.6)) continue;
      treePositions.push({
        x: tx,
        z: tz,
        s: 0.78 + rng() * 0.72,
        rot: rng() * Math.PI * 2,
        lean: (rng() - 0.5) * 0.12,
      });
    }

    const trunkGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.22, 1.8, 6));
    const trunkMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3e2d24, roughness: 0.95 }),
    );
    const foliageGeo = this.trackGeo(new THREE.ConeGeometry(1.15, 2.7, 7));
    const foliageMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 }),
    );
    const treeSnowGeo = this.trackGeo(new THREE.ConeGeometry(0.92, 1.5, 7));
    const treeSnowMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xdcecff, roughness: 0.82 }),
    );

    const nTrees = treePositions.length;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, nTrees);
    const foliage = new THREE.InstancedMesh(foliageGeo, foliageMat, nTrees * 2);
    const topSnow = new THREE.InstancedMesh(treeSnowGeo, treeSnowMat, nTrees);
    trunks.castShadow = true;
    foliage.castShadow = true;
    foliage.receiveShadow = true;
    topSnow.receiveShadow = true;

    const foliageColor = new THREE.Color();
    for (let i = 0; i < nTrees; i++) {
      const p = treePositions[i];
      const gy = sampleSnowHeight(p.x, p.z);

      dummy.position.set(p.x, gy + 0.85 * p.s, p.z);
      dummy.rotation.set(p.lean, p.rot, p.lean * 0.5);
      dummy.scale.set(p.s, p.s, p.s);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);

      // Lower foliage tier
      dummy.position.set(p.x, gy + 2.25 * p.s, p.z);
      dummy.scale.set(p.s * 1.05, p.s, p.s * 1.05);
      dummy.updateMatrix();
      foliage.setMatrixAt(i * 2, dummy.matrix);
      foliageColor.setHSL(0.51 + (rng() - 0.5) * 0.03, 0.31, 0.19 + rng() * 0.05);
      foliage.setColorAt(i * 2, foliageColor);

      // Upper foliage tier (merged into same InstancedMesh!)
      dummy.position.set(p.x, gy + 3.55 * p.s, p.z);
      dummy.scale.set(p.s * 0.72, p.s * 0.78, p.s * 0.72);
      dummy.updateMatrix();
      foliage.setMatrixAt(i * 2 + 1, dummy.matrix);
      foliageColor.offsetHSL(0, 0, 0.03);
      foliage.setColorAt(i * 2 + 1, foliageColor);

      // Snow cap
      dummy.position.set(p.x, gy + 4.18 * p.s, p.z);
      dummy.scale.set(p.s * 0.64, p.s * 0.7, p.s * 0.64);
      dummy.updateMatrix();
      topSnow.setMatrixAt(i, dummy.matrix);
    }
    trunks.instanceMatrix.needsUpdate = true;
    foliage.instanceMatrix.needsUpdate = true;
    if (foliage.instanceColor) foliage.instanceColor.needsUpdate = true;
    topSnow.instanceMatrix.needsUpdate = true;
    this.root.add(trunks, foliage, topSnow);

    // --- C. Snow-Dusted Street Boulders + Sculpted Snow Mounds (1 InstancedMesh) ---
    for (let attempt = 0; attempt < 240 && this.extraCoalRocks.length < 44; attempt++) {
      const angle = rng() * Math.PI * 2;
      const r = 10.5 + rng() * 23.0;
      const rx = Math.cos(angle) * r;
      const rz = Math.sin(angle) * r;
      if (!this.isClearForProp(rx, rz, 2.2)) continue;
      const sy = 0.4 + rng() * 0.65;
      const rot = rng() * Math.PI * 2;
      const shade = rng();
      const col = shade < 0.35 ? 0x56687e : shade < 0.7 ? 0x62748a : 0x768ba3;
      this.extraCoalRocks.push({
        x: rx,
        y: sampleSnowHeight(rx, rz) + sy * 0.35,
        z: rz,
        sx: 0.55 + rng() * 1.0,
        sy,
        sz: 0.55 + rng() * 0.95,
        rx: rot * 0.3,
        ry: rot,
        rz: rot * 0.2,
        color: col,
      });
    }
    // Add 18 wind-sculpted icy snow mounds framing outer snowfield (zero extra draw calls!)
    for (let attempt = 0; attempt < 120 && this.extraCoalRocks.length < 62; attempt++) {
      const angle = rng() * Math.PI * 2;
      const r = 16.0 + rng() * 17.5;
      const mx = Math.cos(angle) * r;
      const mz = Math.sin(angle) * r;
      if (!this.isClearForProp(mx, mz, 2.5)) continue;
      const sy = 0.35 + rng() * 0.45;
      this.extraCoalRocks.push({
        x: mx,
        y: sampleSnowHeight(mx, mz) + sy * 0.2,
        z: mz,
        sx: 1.4 + rng() * 1.6,
        sy,
        sz: 1.1 + rng() * 1.3,
        rx: 0,
        ry: rng() * Math.PI * 2,
        rz: 0,
        color: 0xcbe0f7,
      });
    }

    // --- D. Concrete Highway Barriers + Ruined Pillars (batched into textured staticConcreteBoxes -> saves 1 draw call!) ---
    const barrierCount = 30;
    for (let i = 0; i < barrierCount; i++) {
      const angle = (i / barrierCount) * Math.PI * 2 + 0.08;
      const r = Math.max(33.2, WORLD_CONFIG.playRadius + 2.0) + rng() * 1.6;
      const bx = Math.cos(angle) * r;
      const bz = Math.sin(angle) * r;
      // Keep far landmark surroundings completely clear so players can walk freely around them
      if (
        Math.hypot(bx - OVERPASS_SPEC.x, bz - OVERPASS_SPEC.z) < 8.4 ||
        Math.hypot(bx - METRO_SHELTER_SPEC.x, bz - METRO_SHELTER_SPEC.z) < 7.8 ||
        Math.hypot(bx - RADAR_STATION_SPEC.x, bz - RADAR_STATION_SPEC.z) < 7.6
      ) {
        continue;
      }
      const gy = sampleSnowHeight(bx, bz);
      this.staticConcreteBoxes.push({
        x: bx,
        y: gy + 0.38,
        z: bz,
        sx: 2.4,
        sy: 0.95,
        sz: 0.58,
        rx: (rng() - 0.5) * 0.12,
        ry: -angle + Math.PI * 0.5 + (rng() - 0.5) * 0.28,
        rz: (rng() - 0.5) * 0.14,
        color: 0x8a97a6,
      });
    }

    // Add 14 ruined concrete pillars in outer ruins -> batched into staticConcreteBoxes (0 extra draw calls)
    for (let i = 0; i < 14; i++) {
      const angle = (i / 14) * Math.PI * 2 + 0.24;
      const r = 21.5 + rng() * 9.5;
      const px = Math.cos(angle) * r;
      const pz = Math.sin(angle) * r;
      if (!this.isClearForProp(px, pz, 2.2)) continue;
      const ph = 1.6 + rng() * 2.4;
      this.staticConcreteBoxes.push({
        x: px,
        y: sampleSnowHeight(px, pz) + ph * 0.45,
        z: pz,
        sx: 0.65 + rng() * 0.35,
        sy: ph,
        sz: 0.65 + rng() * 0.35,
        rx: (rng() - 0.5) * 0.16,
        ry: rng() * Math.PI,
        rz: (rng() - 0.5) * 0.16,
        color: 0x6b7a8c,
      });
    }

    // --- E. Tilted Frozen Streetlamps (batched poles/arms/hoods + 1 InstancedMesh bulbs + 1 InstancedMesh halos) ---
    const lampSpecs: Array<{ x: number; z: number; rotY: number; warm: boolean; tilt: number }> = [
      { x: -4.8, z: 7.4, rotY: 0.65, warm: true, tilt: 0.08 },
      { x: 4.9, z: 7.1, rotY: -0.75, warm: true, tilt: -0.07 },
      { x: -8.2, z: 12.6, rotY: 0.35, warm: false, tilt: 0.14 },
      { x: 7.8, z: 11.8, rotY: -0.95, warm: false, tilt: -0.16 },
      { x: -9.5, z: -6.2, rotY: 1.9, warm: false, tilt: 0.12 },
      { x: 9.2, z: -7.5, rotY: -2.1, warm: false, tilt: -0.11 },
    ];

    const bulbGeo = this.trackGeo(new THREE.SphereGeometry(0.14, 10, 8));
    const bulbMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const bulbMesh = new THREE.InstancedMesh(bulbGeo, bulbMat, lampSpecs.length);

    const lampGlowTex = this.trackTex(createLampGlowTexture());
    const haloGeo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    const haloPhases = new Float32Array(lampSpecs.length * 2); // (phase, baseOpacity)
    const haloMetaAttr = new THREE.InstancedBufferAttribute(haloPhases, 2);
    haloGeo.setAttribute('aHaloMeta', haloMetaAttr);

    const haloMat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uMap: { value: lampGlowTex },
          uTime: this.lampHaloUniforms.uTime,
        },
        vertexShader: /* glsl */ `
          attribute vec2 aHaloMeta;
          varying vec2 vUv;
          varying vec3 vCol;
          varying vec2 vMeta;
          void main() {
            vUv = uv;
            vMeta = aHaloMeta;
            #ifdef USE_INSTANCING_COLOR
              vCol = instanceColor;
            #else
              vCol = vec3(1.0);
            #endif
            vec4 worldCenter = modelMatrix * vec4(instanceMatrix[3].xyz, 1.0);
            vec4 mvCenter = viewMatrix * worldCenter;
            float sx = length(instanceMatrix[0].xyz);
            float sy = length(instanceMatrix[1].xyz);
            mvCenter.xy += position.xy * vec2(sx, sy);
            gl_Position = projectionMatrix * mvCenter;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uMap;
          uniform float uTime;
          varying vec2 vUv;
          varying vec3 vCol;
          varying vec2 vMeta;
          void main() {
            vec4 tex = texture2D(uMap, vUv);
            float flick = 0.85 + 0.15 * sin(uTime * (3.7 + vMeta.x * 1.3) + vMeta.x * 2.1);
            float alpha = tex.a * vMeta.y * flick;
            if (alpha < 0.005) discard;
            gl_FragColor = vec4(vCol * tex.rgb * alpha, alpha);
          }
        `,
      }),
    );
    const haloMesh = new THREE.InstancedMesh(haloGeo, haloMat, lampSpecs.length);
    haloMesh.renderOrder = 6;

    const lampParentMat = new THREE.Matrix4();
    const lampLocalMat = new THREE.Matrix4();
    const lampWorldMat = new THREE.Matrix4();
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpScale = new THREE.Vector3();
    const tmpEuler = new THREE.Euler();

    for (let i = 0; i < lampSpecs.length; i++) {
      const ls = lampSpecs[i];
      const gy = sampleSnowHeight(ls.x, ls.z);
      dummy.position.set(ls.x, gy, ls.z);
      dummy.rotation.set(ls.tilt * 0.6, ls.rotY, ls.tilt);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lampParentMat.copy(dummy.matrix);

      // Pole -> staticCylinders
      lampLocalMat.makeTranslation(0, 2.25, 0);
      lampWorldMat.multiplyMatrices(lampParentMat, lampLocalMat);
      lampWorldMat.decompose(tmpPos, tmpQuat, tmpScale);
      tmpEuler.setFromQuaternion(tmpQuat);
      this.staticCylinders.push({
        x: tmpPos.x,
        y: tmpPos.y,
        z: tmpPos.z,
        radius: 0.085,
        height: 4.6,
        rx: tmpEuler.x,
        ry: tmpEuler.y,
        rz: tmpEuler.z,
        color: 0x364152,
      });

      // Arm -> staticMetalBoxes
      lampLocalMat.makeTranslation(0, 4.48, 0.48);
      lampWorldMat.multiplyMatrices(lampParentMat, lampLocalMat);
      lampWorldMat.decompose(tmpPos, tmpQuat, tmpScale);
      tmpEuler.setFromQuaternion(tmpQuat);
      this.staticMetalBoxes.push({
        x: tmpPos.x,
        y: tmpPos.y,
        z: tmpPos.z,
        sx: 0.08,
        sy: 0.08,
        sz: 1.1,
        rx: tmpEuler.x,
        ry: tmpEuler.y,
        rz: tmpEuler.z,
        color: 0x364152,
      });

      // Hood -> staticMetalBoxes
      lampLocalMat.makeTranslation(0, 4.46, 0.96);
      lampWorldMat.multiplyMatrices(lampParentMat, lampLocalMat);
      lampWorldMat.decompose(tmpPos, tmpQuat, tmpScale);
      tmpEuler.setFromQuaternion(tmpQuat);
      this.staticMetalBoxes.push({
        x: tmpPos.x,
        y: tmpPos.y,
        z: tmpPos.z,
        sx: 0.32,
        sy: 0.12,
        sz: 0.52,
        rx: tmpEuler.x,
        ry: tmpEuler.y,
        rz: tmpEuler.z,
        color: 0x364152,
      });

      // Bulb -> bulbMesh
      const bulbHex = ls.warm ? 0xffb347 : 0x7dd3fc;
      lampLocalMat.makeTranslation(0, 4.35, 0.96);
      lampWorldMat.multiplyMatrices(lampParentMat, lampLocalMat);
      bulbMesh.setMatrixAt(i, lampWorldMat);
      this.tmpColor.setHex(bulbHex);
      bulbMesh.setColorAt(i, this.tmpColor);

      // Halo -> haloMesh
      lampLocalMat.makeTranslation(0, 4.32, 0.96);
      lampWorldMat.multiplyMatrices(lampParentMat, lampLocalMat);
      lampWorldMat.decompose(tmpPos, tmpQuat, tmpScale);
      const hSize = ls.warm ? 1.55 : 1.25;
      dummy.position.copy(tmpPos);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(hSize, hSize, 1);
      dummy.updateMatrix();
      haloMesh.setMatrixAt(i, dummy.matrix);
      haloMesh.setColorAt(i, this.tmpColor);
      haloPhases[i * 2] = i;
      haloPhases[i * 2 + 1] = ls.warm ? 0.42 : 0.24;
    }

    bulbMesh.instanceMatrix.needsUpdate = true;
    if (bulbMesh.instanceColor) bulbMesh.instanceColor.needsUpdate = true;
    haloMesh.instanceMatrix.needsUpdate = true;
    if (haloMesh.instanceColor) haloMesh.instanceColor.needsUpdate = true;
    haloMetaAttr.needsUpdate = true;
    this.root.add(bulbMesh, haloMesh);

    // --- F. Snow-Buried Abandoned Cars (all parts batched into global InstancedMeshes!) ---
    const carSpecs: Array<{ x: number; z: number; rotY: number; color: number }> = [
      { x: 6.8, z: 16.2, rotY: 0.52, color: 0x5c3a3a },
      { x: -16.8, z: 13.4, rotY: -0.78, color: 0x3b5266 },
      { x: 18.6, z: -2.6, rotY: 1.42, color: 0x4d5b49 },
      { x: -18.4, z: -1.8, rotY: -1.15, color: 0x6b5b45 },
      { x: 2.2, z: -16.8, rotY: 0.25, color: 0x475569 },
    ];

    const validCars = carSpecs.filter((cs) => this.isClearForProp(cs.x, cs.z, 2.0));
    const carParentMat = new THREE.Matrix4();
    const carLocalMat = new THREE.Matrix4();
    const carWorldMat = new THREE.Matrix4();
    const wheelSpinQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);

    for (let i = 0; i < validCars.length; i++) {
      const cs = validCars[i];
      const gy = sampleSnowHeight(cs.x, cs.z);
      dummy.position.set(cs.x, gy + 0.18, cs.z);
      dummy.rotation.set(0.06, cs.rotY, -0.09);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      carParentMat.copy(dummy.matrix);

      // Chassis -> staticMatteBoxes
      carLocalMat.makeTranslation(0, 0.36, 0);
      carWorldMat.multiplyMatrices(carParentMat, carLocalMat);
      carWorldMat.decompose(tmpPos, tmpQuat, tmpScale);
      tmpEuler.setFromQuaternion(tmpQuat);
      this.staticMatteBoxes.push({
        x: tmpPos.x,
        y: tmpPos.y,
        z: tmpPos.z,
        sx: 1.75,
        sy: 0.62,
        sz: 3.55,
        rx: tmpEuler.x,
        ry: tmpEuler.y,
        rz: tmpEuler.z,
        color: cs.color,
      });

      // Cabin -> batched into unified staticGlassBoxes (0 extra draw calls!)
      carLocalMat.makeTranslation(0, 0.88, -0.15);
      carWorldMat.multiplyMatrices(carParentMat, carLocalMat);
      carWorldMat.decompose(tmpPos, tmpQuat, tmpScale);
      tmpEuler.setFromQuaternion(tmpQuat);
      this.staticGlassBoxes.push({
        x: tmpPos.x,
        y: tmpPos.y,
        z: tmpPos.z,
        sx: 1.5,
        sy: 0.54,
        sz: 1.85,
        rx: tmpEuler.x,
        ry: tmpEuler.y,
        rz: tmpEuler.z,
        color: 0xaad4f5,
      });

      // Roof snow -> extraSnowCaps
      carLocalMat.makeTranslation(0, 1.18, -0.15);
      carWorldMat.multiplyMatrices(carParentMat, carLocalMat);
      carWorldMat.decompose(tmpPos, tmpQuat, tmpScale);
      tmpEuler.setFromQuaternion(tmpQuat);
      this.extraSnowCaps.push({
        x: tmpPos.x,
        y: tmpPos.y,
        z: tmpPos.z,
        sx: 1.56,
        sy: 0.16,
        sz: 1.9,
        rx: tmpEuler.x,
        ry: tmpEuler.y,
        rz: tmpEuler.z,
        color: 0xd6e8fb,
      });

      // 4 Wheels -> staticCylinders
      for (const wx of [-0.82, 0.82]) {
        for (const wz of [-1.05, 1.05]) {
          carLocalMat.makeTranslation(wx, 0.18, wz);
          carWorldMat.multiplyMatrices(carParentMat, carLocalMat);
          carWorldMat.decompose(tmpPos, tmpQuat, tmpScale);
          tmpQuat.multiply(wheelSpinQ);
          tmpEuler.setFromQuaternion(tmpQuat);
          this.staticCylinders.push({
            x: tmpPos.x,
            y: tmpPos.y,
            z: tmpPos.z,
            radius: 0.32,
            height: 0.22,
            rx: tmpEuler.x,
            ry: tmpEuler.y,
            rz: tmpEuler.z,
            color: 0x181c22,
          });
        }
      }
    }
  }

  private buildLandmark(bp: LandmarkBlueprint, slotIndex: number): LandmarkVisual {
    const root = new THREE.Group();
    root.name = `Landmark_${bp.id}`;
    const baseY = sampleSnowHeight(bp.x, bp.z);
    root.position.set(bp.x, baseY, bp.z);
    root.visible = bp.startsActive;

    const pileGroup = new THREE.Group();
    root.add(pileGroup);

    const ringHex = getRingHexForResource(bp.resource);

    // Floating 3D circular arc progress gauge (shader-driven, hidden unless harvesting)
    const progressUniforms = {
      uProgress: { value: 0 },
      uColor: { value: new THREE.Color(ringHex) },
      uPulse: { value: 0 },
    };
    const progressGeo = this.trackGeo(new THREE.PlaneGeometry(1.65, 1.65));
    const progressMat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: progressUniforms,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv * 2.0 - 1.0;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uProgress;
          uniform vec3 uColor;
          uniform float uPulse;
          varying vec2 vUv;
          void main() {
            float r = length(vUv);
            float track = smoothstep(0.56, 0.60, r) * (1.0 - smoothstep(0.84, 0.88, r));
            if (track < 0.01) discard;
            float angle = atan(vUv.x, vUv.y);
            float norm = fract(angle / 6.2831853);
            float filled = step(norm, clamp(uProgress, 0.0, 1.0));
            vec3 bgCol = vec3(0.06, 0.11, 0.18);
            vec3 fgCol = uColor * (1.15 + 0.25 * sin(uPulse * 6.0));
            vec3 col = mix(bgCol, fgCol, filled);
            float alpha = mix(0.55, 0.96, filled) * track;
            gl_FragColor = vec4(col, alpha);
          }
        `,
      }),
    );
    const progressMesh = new THREE.Mesh(progressGeo, progressMat);
    progressMesh.position.set(0, 3.25, 0);
    progressMesh.rotation.x = -0.68;
    progressMesh.visible = false;
    progressMesh.renderOrder = 10;
    root.add(progressMesh);

    // Hitbox for clicking/raycasting (material.visible = false => 0 draw calls, 100% raycastable!)
    const hitboxGeo = this.trackGeo(new THREE.CylinderGeometry(bp.radius, bp.radius, 2.8, 12));
    const hitboxMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        visible: false,
      }),
    );
    const hitbox = new THREE.Mesh(hitboxGeo, hitboxMat);
    hitbox.name = `Hitbox_${bp.id}`;
    hitbox.position.set(0, bp.startsActive ? 1.4 : -200, 0);
    hitbox.visible = bp.startsActive;
    const hit: InteractableHit = { kind: 'node', id: bp.id, x: bp.x, z: bp.z };
    hitbox.userData.interactable = hit;
    root.add(hitbox);

    const visual: LandmarkVisual = {
      id: bp.id,
      slotIndex,
      blueprint: bp,
      root,
      pileGroup,
      hitbox,
      accentYaw: slotIndex * 0.85,
      recoilTimer: 0,
      progressMesh,
      progressUniforms,
      baseY,
    };

    switch (bp.kind) {
      case 'supermarket':
        this.populateSupermarket(root, pileGroup, visual);
        break;
      case 'coal_pit':
        this.populateCoalPit(root, pileGroup, visual);
        break;
      case 'timber_yard':
        this.populateTimberYard(root, pileGroup, visual);
        break;
      case 'pharmacy':
        this.populatePharmacy(root, pileGroup, visual);
        break;
      case 'airdrop':
        this.populateAirdrop(root, pileGroup, visual);
        break;
      case 'overpass':
        this.populateOverpass(root, pileGroup, visual);
        break;
      case 'metro':
        this.populateMetro(root, pileGroup, visual);
        break;
      case 'radar_station':
        this.populateRadarStation(root, pileGroup, visual);
        break;
    }

    return visual;
  }

  private populateSupermarket(
    root: THREE.Group,
    pileGroup: THREE.Group,
    visual: LandmarkVisual,
  ): void {
    const ox = visual.blueprint.x;
    const oy = visual.baseY;
    const oz = visual.blueprint.z;

    // Static steel posts -> batched into staticMetalBoxes
    for (const px of [-1.8, 0, 1.8]) {
      this.staticMetalBoxes.push({
        x: ox + px,
        y: oy + 1.35,
        z: oz - 1.35,
        sx: 0.18,
        sy: 2.7,
        sz: 0.18,
        color: 0x475569,
      });
    }

    // Static awning -> batched into staticMatteBoxes; awning snow -> extraSnowCaps
    this.staticMatteBoxes.push({
      x: ox,
      y: oy + 2.72,
      z: oz - 0.95,
      sx: 4.1,
      sy: 0.24,
      sz: 1.45,
      rx: 0.24,
      rz: -0.04,
      color: 0x0f766e,
    });
    this.extraSnowCaps.push({
      x: ox,
      y: oy + 2.86,
      z: oz - 0.92,
      sx: 4.0,
      sy: 0.14,
      sz: 1.3,
      rx: 0.24,
      rz: -0.04,
      color: 0xe2f0ff,
    });

    // Shattered storefront glass pane -> batched into unified staticGlassBoxes (0 extra draw calls!)
    this.staticGlassBoxes.push({
      x: ox - 0.9,
      y: oy + 1.55,
      z: oz - 1.35,
      sx: 1.4,
      sy: 1.1,
      sz: 0.08,
      rz: -0.08,
      color: 0x93c5fd,
    });

    // Glowing emerald neon sign bar (1 draw call)
    const neonMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x34d399 }));
    const neonBar = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.6, 0.24, 0.12)), neonMat);
    neonBar.position.set(0, 2.68, -0.22);
    neonBar.rotation.z = -0.04;
    root.add(neonBar);
    visual.beaconMat = neonMat;

    // PileGroup: 2 shelves + 6 colored supply crates -> 1 single InstancedMesh!
    const crateColors = [0x22c55e, 0xf97316, 0x38bdf8, 0xfacc15, 0xef4444];
    const crateCoords: Array<[number, number, number, number]> = [
      [-0.35, 0.22, 0.55, 0.2],
      [0.32, 0.22, 0.62, -0.35],
      [0.02, 0.64, 0.52, 0.12],
      [-1.25, 0.22, 0.85, 0.6],
      [0.88, 0.22, -0.68, -0.25],
      [-0.18, 0.22, -0.42, 0.45],
    ];
    const pileGeo = this.trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const pileMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.18 }),
    );
    const pileInst = new THREE.InstancedMesh(pileGeo, pileMat, 2 + crateCoords.length);
    pileInst.castShadow = true;
    pileInst.receiveShadow = true;

    const dummy = this.tmpDummy;
    // Shelf A
    dummy.position.set(-0.95, 0.92, -0.25);
    dummy.rotation.set(0.08, 0.28, -0.14);
    dummy.scale.set(1.5, 1.85, 0.55);
    dummy.updateMatrix();
    pileInst.setMatrixAt(0, dummy.matrix);
    pileInst.setColorAt(0, this.tmpColor.setHex(0x475569));

    // Shelf B
    dummy.position.set(1.05, 0.72, 0.15);
    dummy.rotation.set(-0.22, -0.45, 0.42);
    dummy.scale.set(1.5, 1.85, 0.55);
    dummy.updateMatrix();
    pileInst.setMatrixAt(1, dummy.matrix);
    pileInst.setColorAt(1, this.tmpColor.setHex(0x475569));

    // Crates
    for (let i = 0; i < crateCoords.length; i++) {
      const [cx, cy, cz, ry] = crateCoords[i];
      dummy.position.set(cx, cy, cz);
      dummy.rotation.set(0, ry, 0);
      dummy.scale.set(0.58, 0.44, 0.48);
      dummy.updateMatrix();
      pileInst.setMatrixAt(2 + i, dummy.matrix);
      pileInst.setColorAt(2 + i, this.tmpColor.setHex(crateColors[i % crateColors.length]));
    }
    pileInst.instanceMatrix.needsUpdate = true;
    if (pileInst.instanceColor) pileInst.instanceColor.needsUpdate = true;
    pileGroup.add(pileInst);
  }

  private populateCoalPit(
    root: THREE.Group,
    pileGroup: THREE.Group,
    visual: LandmarkVisual,
  ): void {
    const ox = visual.blueprint.x;
    const oy = visual.baseY;
    const oz = visual.blueprint.z;

    // PileGroup: 6 faceted coal chunks -> 1 single InstancedMesh!
    const moundGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.15, 0));
    const coalMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x261004,
        emissiveIntensity: 0.35,
        roughness: 0.48,
        metalness: 0.32,
      }),
    );
    const chunks: Array<[number, number, number, number, number, number, boolean]> = [
      [0, 0.55, 0, 1.35, 0.92, 1.25, false],
      [-0.95, 0.38, 0.42, 0.82, 0.62, 0.88, true],
      [0.85, 0.42, -0.35, 0.92, 0.68, 0.84, false],
      [0.25, 0.88, -0.1, 0.68, 0.58, 0.64, true],
      [-0.45, 0.32, -0.82, 0.72, 0.5, 0.74, false],
      [0.65, 0.28, 0.85, 0.62, 0.42, 0.65, false],
    ];
    const coalInst = new THREE.InstancedMesh(moundGeo, coalMat, chunks.length);
    coalInst.castShadow = true;
    coalInst.receiveShadow = true;
    const dummy = this.tmpDummy;
    for (let i = 0; i < chunks.length; i++) {
      const [x, y, z, sx, sy, sz, glint] = chunks[i];
      dummy.position.set(x, y, z);
      dummy.scale.set(sx, sy, sz);
      dummy.rotation.set(i * 0.5, i * 1.1, i * 0.3);
      dummy.updateMatrix();
      coalInst.setMatrixAt(i, dummy.matrix);
      coalInst.setColorAt(i, this.tmpColor.setHex(glint ? 0x3b4152 : 0x1e222b));
    }
    coalInst.instanceMatrix.needsUpdate = true;
    if (coalInst.instanceColor) coalInst.instanceColor.needsUpdate = true;
    pileGroup.add(coalInst);

    // Static minecart, wheels, shovel handle & stake -> batched into global InstancedMeshes!
    const cartParent = new THREE.Matrix4();
    const localM = new THREE.Matrix4();
    const worldM = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const euler = new THREE.Euler();
    const wheelSpinQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);

    dummy.position.set(ox - 1.55, oy, oz + 1.15);
    dummy.rotation.set(0.08, 0.65, -0.14);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    cartParent.copy(dummy.matrix);

    // Cart body -> staticMetalBoxes
    localM.makeTranslation(0, 0.52, 0);
    worldM.multiplyMatrices(cartParent, localM);
    worldM.decompose(pos, quat, scale);
    euler.setFromQuaternion(quat);
    this.staticMetalBoxes.push({
      x: pos.x,
      y: pos.y,
      z: pos.z,
      sx: 0.95,
      sy: 0.62,
      sz: 1.35,
      rx: euler.x,
      ry: euler.y,
      rz: euler.z,
      color: 0x4b5563,
    });

    // Cart coal -> extraCoalRocks
    localM.makeTranslation(0, 0.84, 0);
    worldM.multiplyMatrices(cartParent, localM);
    worldM.decompose(pos, quat, scale);
    euler.setFromQuaternion(quat);
    this.extraCoalRocks.push({
      x: pos.x,
      y: pos.y,
      z: pos.z,
      sx: 0.52,
      sy: 0.3,
      sz: 0.72,
      rx: euler.x,
      ry: euler.y,
      rz: euler.z,
      color: 0x1e222b,
    });

    // Cart wheels -> staticCylinders
    for (const wx of [-0.48, 0.48]) {
      for (const wz of [-0.42, 0.42]) {
        localM.makeTranslation(wx, 0.18, wz);
        worldM.multiplyMatrices(cartParent, localM);
        worldM.decompose(pos, quat, scale);
        quat.multiply(wheelSpinQ);
        euler.setFromQuaternion(quat);
        this.staticCylinders.push({
          x: pos.x,
          y: pos.y,
          z: pos.z,
          radius: 0.18,
          height: 0.12,
          rx: euler.x,
          ry: euler.y,
          rz: euler.z,
          color: 0x4b5563,
        });
      }
    }

    // Wooden shovel handle & beacon stake -> staticCylinders
    this.staticCylinders.push({
      x: ox + 1.25,
      y: oy + 0.68,
      z: oz + 0.95,
      radius: 0.035,
      height: 1.45,
      rx: 0.32,
      ry: 0.2,
      rz: -0.42,
      color: 0x7c4a26,
    });
    this.staticCylinders.push({
      x: ox + 1.55,
      y: oy + 1.05,
      z: oz - 1.15,
      radius: 0.065,
      height: 2.15,
      color: 0x7c4a26,
    });

    // Glowing amber beacon (1 draw call)
    const beaconMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xf59e0b }));
    const beacon = new THREE.Mesh(this.trackGeo(new THREE.OctahedronGeometry(0.24, 0)), beaconMat);
    beacon.position.set(1.55, 2.25, -1.15);
    root.add(beacon);
    visual.beaconMat = beaconMat;
  }

  private populateTimberYard(
    root: THREE.Group,
    pileGroup: THREE.Group,
    visual: LandmarkVisual,
  ): void {
    const ox = visual.blueprint.x;
    const oy = visual.baseY;
    const oz = visual.blueprint.z;

    // PileGroup: 10 logs with vertex-colored bark + pale end-grain -> 1 single InstancedMesh (down from 30 draw calls!)
    const logGeo = this.trackGeo(createVertexColoredLogGeometry());
    const logMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.88,
      }),
    );
    const logOffsets: Array<[number, number, number]> = [
      [0, 0.24, -0.78],
      [0, 0.24, -0.26],
      [0, 0.24, 0.26],
      [0, 0.24, 0.78],
      [0.05, 0.66, -0.52],
      [-0.04, 0.66, 0.0],
      [0.03, 0.66, 0.52],
      [-0.02, 1.08, -0.25],
      [0.04, 1.08, 0.26],
      [0, 1.48, 0.0],
    ];
    const logInst = new THREE.InstancedMesh(logGeo, logMat, logOffsets.length);
    logInst.castShadow = true;
    logInst.receiveShadow = true;
    const dummy = this.tmpDummy;
    for (let i = 0; i < logOffsets.length; i++) {
      const [lx, ly, lz] = logOffsets[i];
      dummy.position.set(lx, ly, lz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      logInst.setMatrixAt(i, dummy.matrix);
    }
    logInst.instanceMatrix.needsUpdate = true;
    pileGroup.add(logInst);

    // Sawhorse (beam + 4 legs) + 3 stacked pallets -> batched into staticMatteBoxes!
    const shParent = new THREE.Matrix4();
    const localM = new THREE.Matrix4();
    const worldM = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const euler = new THREE.Euler();

    dummy.position.set(ox + 1.55, oy, oz + 1.25);
    dummy.rotation.set(0, -0.55, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    shParent.copy(dummy.matrix);

    localM.makeTranslation(0, 0.85, 0);
    worldM.multiplyMatrices(shParent, localM);
    worldM.decompose(pos, quat, scale);
    euler.setFromQuaternion(quat);
    this.staticMatteBoxes.push({
      x: pos.x,
      y: pos.y,
      z: pos.z,
      sx: 1.35,
      sy: 0.14,
      sz: 0.16,
      rx: euler.x,
      ry: euler.y,
      rz: euler.z,
      color: 0xf97316,
    });

    const legSpecs: Array<[number, number, number]> = [
      [-0.5, -0.18, 0.22],
      [-0.5, 0.18, -0.22],
      [0.5, -0.18, 0.22],
      [0.5, 0.18, -0.22],
    ];
    for (const [lx, lz, rx] of legSpecs) {
      dummy.position.set(lx, 0.44, lz);
      dummy.rotation.set(rx, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      worldM.multiplyMatrices(shParent, dummy.matrix);
      worldM.decompose(pos, quat, scale);
      euler.setFromQuaternion(quat);
      this.staticMatteBoxes.push({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        sx: 0.1,
        sy: 0.92,
        sz: 0.1,
        rx: euler.x,
        ry: euler.y,
        rz: euler.z,
        color: 0xf97316,
      });
    }

    for (let i = 0; i < 3; i++) {
      this.staticMatteBoxes.push({
        x: ox - 1.45,
        y: oy + 0.08 + i * 0.17,
        z: oz + 1.25,
        sx: 1.3,
        sy: 0.16,
        sz: 1.1,
        ry: 0.22 + i * 0.09,
        color: 0x9c6d3b,
      });
    }

    // Beacon lamp (1 draw call)
    const beaconMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xfbbf24 }));
    const lamp = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.2, 0.2, 0.2)), beaconMat);
    lamp.position.set(1.55, 1.04, 1.25);
    root.add(lamp);
    visual.beaconMat = beaconMat;
  }

  private populatePharmacy(
    root: THREE.Group,
    pileGroup: THREE.Group,
    visual: LandmarkVisual,
  ): void {
    const ox = visual.blueprint.x;
    const oy = visual.baseY;
    const oz = visual.blueprint.z;

    // Static clinic walls, stripe & snow -> batched into global staticMatteBoxes / extraSnowCaps!
    this.staticMatteBoxes.push(
      {
        x: ox,
        y: oy + 1.38,
        z: oz - 1.15,
        sx: 3.5,
        sy: 2.75,
        sz: 0.42,
        color: 0xe2e8f0,
      },
      {
        x: ox,
        y: oy + 2.38,
        z: oz - 1.15,
        sx: 3.54,
        sy: 0.34,
        sz: 0.45,
        color: 0xb91c1c,
      },
      {
        x: ox - 1.62,
        y: oy + 0.95,
        z: oz - 0.35,
        sx: 0.38,
        sy: 1.9,
        sz: 1.65,
        color: 0xe2e8f0,
      },
    );
    this.extraSnowCaps.push({
      x: ox,
      y: oy + 2.86,
      z: oz - 1.15,
      sx: 3.65,
      sy: 0.22,
      sz: 0.65,
      color: 0xe4f1ff,
    });

    // Iconic red neon pharmacy cross (1 InstancedMesh of 2 bars = 1 draw call)
    const neonRedMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xff3b3b }));
    const crossInst = new THREE.InstancedMesh(
      this.trackGeo(new THREE.BoxGeometry(1, 1, 1)),
      neonRedMat,
      2,
    );
    const dummy = this.tmpDummy;
    dummy.position.set(0, 1.72, -0.88);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0.28, 1.02, 0.14);
    dummy.updateMatrix();
    crossInst.setMatrixAt(0, dummy.matrix);
    dummy.scale.set(1.02, 0.28, 0.14);
    dummy.updateMatrix();
    crossInst.setMatrixAt(1, dummy.matrix);
    crossInst.instanceMatrix.needsUpdate = true;
    root.add(crossInst);
    visual.beaconMat = neonRedMat;

    // PileGroup: cabinet + 4 white first-aid kits + 4 red marks -> 1 single InstancedMesh!
    const kits: Array<[number, number, number, number]> = [
      [-0.55, 0.16, 0.55, 0.25],
      [0.12, 0.16, 0.72, -0.4],
      [-0.32, 0.48, 0.6, 0.1],
      [-0.95, 0.16, -0.18, 0.7],
    ];
    const pileInst = new THREE.InstancedMesh(
      this.trackGeo(new THREE.BoxGeometry(1, 1, 1)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.68 })),
      1 + kits.length * 2,
    );
    pileInst.castShadow = true;
    pileInst.receiveShadow = true;

    // Medical cabinet
    dummy.position.set(0.75, 0.72, 0.15);
    dummy.rotation.set(0, -0.32, 0);
    dummy.scale.set(1.15, 1.45, 0.55);
    dummy.updateMatrix();
    pileInst.setMatrixAt(0, dummy.matrix);
    pileInst.setColorAt(0, this.tmpColor.setHex(0xcbd5e1));

    for (let i = 0; i < kits.length; i++) {
      const [kx, ky, kz, ry] = kits[i];
      dummy.position.set(kx, ky, kz);
      dummy.rotation.set(0, ry, 0);
      dummy.scale.set(0.55, 0.32, 0.42);
      dummy.updateMatrix();
      pileInst.setMatrixAt(1 + i * 2, dummy.matrix);
      pileInst.setColorAt(1 + i * 2, this.tmpColor.setHex(0xe2e8f0));

      dummy.position.set(kx, ky + 0.17, kz);
      dummy.rotation.set(0, ry, 0);
      dummy.scale.set(0.22, 0.04, 0.08);
      dummy.updateMatrix();
      pileInst.setMatrixAt(2 + i * 2, dummy.matrix);
      pileInst.setColorAt(2 + i * 2, this.tmpColor.setHex(0xb91c1c));
    }
    pileInst.instanceMatrix.needsUpdate = true;
    if (pileInst.instanceColor) pileInst.instanceColor.needsUpdate = true;
    pileGroup.add(pileInst);
  }

  private populateAirdrop(
    _root: THREE.Group,
    pileGroup: THREE.Group,
    visual: LandmarkVisual,
  ): void {
    const crateGroup = new THREE.Group();
    pileGroup.add(crateGroup);
    visual.crateGroup = crateGroup;

    const oliveMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x4b5d3b, roughness: 0.72, metalness: 0.22 }),
    );
    const frameMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x272c33, roughness: 0.55, metalness: 0.65 }),
    );
    const hazardTex = this.trackTex(createHazardStripeTexture());
    const hazardMat = this.trackMat(
      new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.62 }),
    );

    const crate = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.75, 1.35, 1.45)), oliveMat);
    crate.position.y = 0.68;
    crate.castShadow = true;
    crate.receiveShadow = true;
    crateGroup.add(crate);

    const band = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.8, 0.26, 1.5)), hazardMat);
    band.position.y = 0.68;
    crateGroup.add(band);

    // 4 metal corner bumpers -> 1 InstancedMesh!
    const cornersInst = new THREE.InstancedMesh(
      this.trackGeo(new THREE.BoxGeometry(0.18, 1.42, 0.18)),
      frameMat,
      4,
    );
    const dummy = this.tmpDummy;
    let ci = 0;
    for (const cx of [-0.84, 0.84]) {
      for (const cz of [-0.69, 0.69]) {
        dummy.position.set(cx, 0.69, cz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        cornersInst.setMatrixAt(ci++, dummy.matrix);
      }
    }
    cornersInst.instanceMatrix.needsUpdate = true;
    crateGroup.add(cornersInst);

    const flareMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
    const flareCan = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.1, 0.12, 0.32, 8)),
      flareMat,
    );
    flareCan.position.set(0.42, 1.48, 0.25);
    crateGroup.add(flareCan);
    visual.beaconMat = flareMat;

    const beaconLight = new THREE.PointLight(0xff3b30, 0, 12, 1.8);
    beaconLight.position.set(0.42, 1.9, 0.25);
    crateGroup.add(beaconLight);
    visual.beaconLight = beaconLight;

    const beamGeo = this.trackGeo(new THREE.CylinderGeometry(0.22, 0.65, 14, 12, 1, true));
    const beamMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff4d3d,
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const flareBeam = new THREE.Mesh(beamGeo, beamMat);
    flareBeam.position.set(0.42, 7.6, 0.25);
    flareBeam.renderOrder = 6;
    crateGroup.add(flareBeam);
    visual.flareBeam = flareBeam;
    visual.flareBeamMat = beamMat;

    const parachuteGroup = new THREE.Group();
    crateGroup.add(parachuteGroup);
    visual.parachuteGroup = parachuteGroup;

    // Single vertex-colored alternating orange/white parachute canopy (1 draw call instead of 8!)
    const canopyGeo = this.trackGeo(createStripedParachuteGeometry());
    const canopyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.78,
        side: THREE.DoubleSide,
      }),
    );
    const canopy = new THREE.Mesh(canopyGeo, canopyMat);
    canopy.position.y = 4.4;
    canopy.castShadow = true;
    parachuteGroup.add(canopy);

    const cordMat = this.trackMat(
      new THREE.LineBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.78 }),
    );
    const cordPoints: THREE.Vector3[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const topX = Math.cos(a) * 2.15;
      const topZ = Math.sin(a) * 2.15;
      const botX = Math.sign(topX || 1) * 0.76;
      const botZ = Math.sign(topZ || 1) * 0.62;
      cordPoints.push(new THREE.Vector3(topX, 4.55, topZ), new THREE.Vector3(botX, 1.35, botZ));
    }
    const cordGeo = this.trackGeo(new THREE.BufferGeometry().setFromPoints(cordPoints));
    const cords = new THREE.LineSegments(cordGeo, cordMat);
    parachuteGroup.add(cords);
  }

  /**
   * Helper for constructor-time local-to-world static batch emission (0 runtime allocations).
   */
  private makeLocalBatchEmitter(ox: number, oy: number, oz: number, yaw: number) {
    const parentMat = new THREE.Matrix4();
    const localMat = new THREE.Matrix4();
    const worldMat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const euler = new THREE.Euler();
    const dummy = this.tmpDummy;

    dummy.position.set(ox, oy, oz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    parentMat.copy(dummy.matrix);

    const decomposeLocal = (
      lx: number,
      ly: number,
      lz: number,
      rx = 0,
      ry = 0,
      rz = 0,
    ): { x: number; y: number; z: number; rx: number; ry: number; rz: number } => {
      dummy.position.set(lx, ly, lz);
      dummy.rotation.set(rx, ry, rz);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      localMat.copy(dummy.matrix);
      worldMat.multiplyMatrices(parentMat, localMat);
      worldMat.decompose(pos, quat, scale);
      euler.setFromQuaternion(quat);
      return { x: pos.x, y: pos.y, z: pos.z, rx: euler.x, ry: euler.y, rz: euler.z };
    };

    const pushBox = (
      target: StaticBoxRecord[],
      lx: number,
      ly: number,
      lz: number,
      sx: number,
      sy: number,
      sz: number,
      color: number,
      rx = 0,
      ry = 0,
      rz = 0,
    ) => {
      const t = decomposeLocal(lx, ly, lz, rx, ry, rz);
      target.push({ x: t.x, y: t.y, z: t.z, sx, sy, sz, rx: t.rx, ry: t.ry, rz: t.rz, color });
    };

    const pushCyl = (
      target: StaticCylRecord[],
      lx: number,
      ly: number,
      lz: number,
      radius: number,
      height: number,
      color: number,
      rx = 0,
      ry = 0,
      rz = 0,
    ) => {
      const t = decomposeLocal(lx, ly, lz, rx, ry, rz);
      target.push({
        x: t.x,
        y: t.y,
        z: t.z,
        radius,
        height,
        rx: t.rx,
        ry: t.ry,
        rz: t.rz,
        color,
      });
    };

    const pushVehicle = (
      lx: number,
      ly: number,
      lz: number,
      rx: number,
      ry: number,
      rz: number,
      bodyHex: number,
      isTruck = false,
    ) => {
      const vParent = new THREE.Matrix4();
      dummy.position.set(lx, ly, lz);
      dummy.rotation.set(rx, ry, rz);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      vParent.multiplyMatrices(parentMat, dummy.matrix);

      const vWorld = new THREE.Matrix4();
      const wheelSpinQ = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 0, 1),
        Math.PI / 2,
      );

      const addVBox = (
        target: StaticBoxRecord[],
        vx: number,
        vy: number,
        vz: number,
        sx: number,
        sy: number,
        sz: number,
        col: number,
      ) => {
        localMat.makeTranslation(vx, vy, vz);
        vWorld.multiplyMatrices(vParent, localMat);
        vWorld.decompose(pos, quat, scale);
        euler.setFromQuaternion(quat);
        target.push({
          x: pos.x,
          y: pos.y,
          z: pos.z,
          sx,
          sy,
          sz,
          rx: euler.x,
          ry: euler.y,
          rz: euler.z,
          color: col,
        });
      };

      if (isTruck) {
        // Cab + cargo box + roof snow
        addVBox(this.staticMatteBoxes, 0, 0.62, 1.45, 1.9, 1.15, 1.45, bodyHex);
        addVBox(this.staticGlassBoxes, 0, 0.88, 1.85, 1.65, 0.52, 0.72, 0xaad4f5);
        addVBox(this.staticMatteBoxes, 0, 1.15, -0.75, 2.08, 1.75, 2.95, 0x475569);
        addVBox(this.extraSnowCaps, 0, 2.08, -0.75, 2.02, 0.24, 2.9, 0xd8eafc);
        addVBox(this.extraSnowCaps, 0, 1.24, 1.45, 1.85, 0.16, 1.4, 0xd8eafc);
      } else {
        // Sedan chassis + frosted glass cabin + snow roof
        addVBox(this.staticMatteBoxes, 0, 0.36, 0, 1.72, 0.6, 3.45, bodyHex);
        addVBox(this.staticGlassBoxes, 0, 0.86, -0.14, 1.48, 0.52, 1.8, 0xaad4f5);
        addVBox(this.extraSnowCaps, 0, 1.16, -0.14, 1.54, 0.16, 1.86, 0xd8eafc);
      }

      const zWheels = isTruck ? [-1.6, 0.1, 1.45] : [-1.02, 1.02];
      const wxOff = isTruck ? 0.94 : 0.8;
      for (const wx of [-wxOff, wxOff]) {
        for (const wz of zWheels) {
          localMat.makeTranslation(wx, 0.22, wz);
          vWorld.multiplyMatrices(vParent, localMat);
          vWorld.decompose(pos, quat, scale);
          quat.multiply(wheelSpinQ);
          euler.setFromQuaternion(quat);
          this.staticCylinders.push({
            x: pos.x,
            y: pos.y,
            z: pos.z,
            radius: isTruck ? 0.38 : 0.31,
            height: 0.24,
            rx: euler.x,
            ry: euler.y,
            rz: euler.z,
            color: 0x181c22,
          });
        }
      }
    };

    return { pushBox, pushCyl, pushVehicle, decomposeLocal };
  }

  /**
   * v5.0 Landmark 1 — 冰封高架桥 (Frozen Overpass) at (-21.5, -18.5).
   * Towering broken concrete viaduct piers & crossbeams, tilted fractured highway deck slabs,
   * hanging icicles, 3 half-snow-buried vehicles, exposed rebar/guardrails, glowing coal salvage pad.
   * Net extra draw calls: only 2 (harvestable pile InstancedMesh + amber hazard beacon)!
   */
  private populateOverpass(
    root: THREE.Group,
    pileGroup: THREE.Group,
    visual: LandmarkVisual,
  ): void {
    const ox = visual.blueprint.x;
    const oy = visual.baseY;
    const oz = visual.blueprint.z;
    const yaw = 0.44;
    const emit = this.makeLocalBatchEmitter(ox, oy, oz, yaw);

    const concreteDark = 0x4b5563;
    const concreteMid = 0x64748b;
    const concreteLight = 0x7b8898;
    const asphaltHex = 0x242e3b;
    const rustSteel = 0x52413a;
    const guardSteel = 0x475569;

    // 1. Twin massive viaduct piers + T-cap crossbeams (batched into PBR textured staticConcreteBoxes)
    const pierSpecs: Array<{ x: number; h: number; tiltZ: number }> = [
      { x: -3.9, h: 5.5, tiltZ: 0.02 },
      { x: 2.8, h: 5.05, tiltZ: -0.04 },
    ];
    for (const pier of pierSpecs) {
      for (const pz of [-3.35, -0.85]) {
        // Column shaft + concrete footing plinth
        emit.pushBox(this.staticConcreteBoxes, pier.x, pier.h * 0.5, pz, 0.92, pier.h, 0.92, concreteMid, 0, 0, pier.tiltZ);
        emit.pushBox(this.staticConcreteBoxes, pier.x, 0.32, pz, 1.38, 0.64, 1.38, concreteDark, 0, 0, 0);
      }
      // Heavy T-cap crossbeam bridging both columns
      emit.pushBox(this.staticConcreteBoxes, pier.x, pier.h + 0.15, -2.1, 1.24, 0.88, 4.55, concreteLight, 0, 0, pier.tiltZ);
      // Lower transverse concrete tie beam
      emit.pushBox(this.staticConcreteBoxes, pier.x, 2.35, -2.1, 0.55, 0.48, 2.4, concreteDark, 0, 0, pier.tiltZ);
    }

    // Broken far-east crumbled pier stump where the viaduct snapped
    emit.pushBox(this.staticConcreteBoxes, 7.1, 1.1, -2.0, 1.05, 2.35, 1.1, concreteDark, 0.08, 0.12, -0.22);

    // 2. Main elevated highway deck slab (slightly tilted) + asphalt + parapets + dashed yellow road markings + snow
    emit.pushBox(this.staticConcreteBoxes, -0.85, 5.95, -2.1, 10.2, 0.66, 4.45, concreteMid, 0.03, 0, -0.055);
    emit.pushBox(this.staticConcreteBoxes, -0.85, 6.32, -2.1, 9.8, 0.1, 3.65, asphaltHex, 0.03, 0, -0.055);
    // Side concrete Jersey parapets along elevated deck
    emit.pushBox(this.staticConcreteBoxes, -1.0, 6.66, -4.12, 9.6, 0.68, 0.34, concreteLight, 0.03, 0, -0.055);
    emit.pushBox(this.staticConcreteBoxes, -1.4, 6.62, -0.08, 8.2, 0.66, 0.34, concreteLight, 0.03, 0, -0.055);
    // Faded yellow center dashes on roadway
    for (const dx of [-3.6, -1.2, 1.2]) {
      emit.pushBox(this.staticMatteBoxes, dx, 6.39 + dx * -0.055, -2.1, 1.35, 0.05, 0.18, 0xd99b26, 0.03, 0, -0.055);
    }
    // Thick windswept snow drifts blanketing the elevated highway deck
    emit.pushBox(this.extraSnowCaps, -1.3, 6.46, -2.95, 8.8, 0.24, 1.75, 0xdcecff, 0.03, 0, -0.055);
    emit.pushBox(this.extraSnowCaps, -2.6, 6.54, -1.15, 5.2, 0.2, 1.45, 0xe4f2ff, 0.03, 0, -0.055);

    // 3. Dramatically collapsed / fractured highway ramp slab plunging down into the snowbank!
    emit.pushBox(this.staticConcreteBoxes, 5.75, 3.35, -2.05, 6.8, 0.62, 4.25, concreteMid, 0.05, 0, -0.56);
    emit.pushBox(this.staticConcreteBoxes, 5.88, 3.66, -2.05, 6.4, 0.1, 3.5, asphaltHex, 0.05, 0, -0.56);
    emit.pushBox(this.staticConcreteBoxes, 5.95, 3.92, -3.95, 6.2, 0.58, 0.32, concreteLight, 0.05, 0, -0.56);
    emit.pushBox(this.extraSnowCaps, 5.45, 3.85, -2.65, 5.6, 0.22, 1.65, 0xdcecff, 0.05, 0, -0.56);

    // Concrete rubble boulders piled where collapsed deck smashed into the snow
    const rubbleCoords: Array<[number, number, number, number]> = [
      [7.4, 0.45, -1.1, 1.15],
      [6.8, 0.35, -3.3, 0.95],
      [5.5, 0.28, -0.2, 0.8],
      [-5.6, 0.32, -2.6, 1.0],
    ];
    for (let i = 0; i < rubbleCoords.length; i++) {
      const [rx, ry, rz, sc] = rubbleCoords[i];
      const t = emit.decomposeLocal(rx, ry, rz, i * 0.4, i * 1.1, 0.2);
      this.extraCoalRocks.push({
        x: t.x,
        y: t.y,
        z: t.z,
        sx: sc * 1.25,
        sy: sc * 0.65,
        sz: sc,
        rx: t.rx,
        ry: t.ry,
        rz: t.rz,
        color: i % 2 === 0 ? 0x627082 : 0xcbe0f7,
      });
    }

    // 4. Exposed twisted rebar rods & crumpled steel guardrails (0 extra draw calls -> staticMetalBoxes)
    for (let i = 0; i < 6; i++) {
      const rz = -3.4 + i * 0.52;
      // West snapped deck jagged rebar
      emit.pushBox(this.staticMetalBoxes, -6.25, 6.22 + (i % 2) * 0.12, rz, 1.45, 0.07, 0.07, rustSteel, 0, (i - 2.5) * 0.08, 0.12 - (i % 3) * 0.14);
      // Fracture seam twisted rebar between elevated span & collapsed ramp
      emit.pushBox(this.staticMetalBoxes, 3.85, 5.35 - (i % 2) * 0.18, rz, 1.15, 0.07, 0.07, rustSteel, 0, (i - 2) * 0.1, -0.35);
    }
    // Steel guardrail beam & bent highway signpost on deck
    emit.pushBox(this.staticMetalBoxes, 1.2, 6.85, 0.05, 4.6, 0.26, 0.08, guardSteel, 0.04, 0.05, -0.12);
    emit.pushCyl(this.staticCylinders, -3.4, 7.65, -4.15, 0.09, 2.2, guardSteel, 0, 0, -0.18);
    emit.pushBox(this.staticMetalBoxes, -3.25, 8.35, -4.15, 1.95, 0.72, 0.08, 0x166534, 0, 0, -0.18);

    // 5. Hanging icicle clusters underneath elevated deck & tilted collapsed slab (shared staticIcicles batch!)
    const icicleSpecs: Array<[number, number, number, number, number]> = [
      [-4.8, 5.15, -0.15, 0.16, 1.55],
      [-3.1, 5.25, -0.1, 0.14, 1.35],
      [-1.9, 5.0, -0.05, 0.19, 1.95],
      [-0.4, 5.15, -0.12, 0.15, 1.5],
      [0.9, 4.85, -0.08, 0.2, 2.05],
      [2.1, 5.05, -0.1, 0.14, 1.45],
      [-2.8, 5.1, -4.0, 0.18, 1.8],
      [-0.6, 5.0, -4.05, 0.15, 1.6],
      [1.4, 4.9, -3.95, 0.17, 1.75],
      // Under pier crossbeam & collapsed ramp underside
      [-3.9, 4.65, -2.1, 0.18, 1.7],
      [2.8, 4.25, -2.1, 0.16, 1.5],
      [4.3, 3.65, -0.25, 0.15, 1.4],
      [5.4, 2.95, -0.35, 0.17, 1.55],
      [6.4, 2.35, -0.45, 0.13, 1.2],
      [4.9, 3.3, -3.85, 0.16, 1.45],
      [6.1, 2.55, -3.75, 0.14, 1.25],
    ];
    for (const [ix, iy, iz, ir, ih] of icicleSpecs) {
      // ConeGeometry points up by default; rotateX(PI) points icicle tip straight downward!
      emit.pushCyl(this.staticIcicles, ix, iy, iz, ir, ih, 0xcbeeff, Math.PI, 0, 0);
    }

    // 6. 3 Half-snow-buried abandoned vehicles (on collapsed ramp, truck beneath span, sedan by pier)
    // Car 1 perched precariously on the tilted collapsed highway ramp
    emit.pushVehicle(5.1, 4.18, -1.75, 0.04, 1.42, -0.54, 0x7c2d2d, false);
    // Truck 2 half-buried beneath the shaded viaduct span
    emit.pushVehicle(-0.85, 0.06, -2.15, 0.06, 0.32, -0.11, 0x3b4d3e, true);
    // Car 3 nose-down in snowdrift by the west pier
    emit.pushVehicle(-5.2, 0.02, 1.25, 0.16, -0.68, 0.08, 0x354f6b, false);

    // 7. Pulsing amber hazard strobe atop fractured deck edge (1 draw call)
    const beaconMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xf59e0b }));
    const beaconPos = emit.decomposeLocal(1.4, 7.05, 0.05);
    const beacon = new THREE.Mesh(this.trackGeo(new THREE.OctahedronGeometry(0.32, 0)), beaconMat);
    beacon.position.set(beaconPos.x - ox, beaconPos.y - oy, beaconPos.z - oz);
    root.add(beacon);
    visual.beaconMat = beaconMat;

    // 8. Harvestable Pile (1 InstancedMesh): glowing industrial scrap & refined coal crates at open foreground pad
    const crateSpecs: Array<[number, number, number, number, number, number, number, number]> = [
      // Refined coal industrial bins + glowing orange coal top layers
      [-0.75, 0.36, 1.45, 1.15, 0.72, 0.92, 0.28, 0x334155],
      [-0.75, 0.78, 1.45, 0.95, 0.24, 0.74, 0.28, 0xf97316],
      [0.65, 0.34, 1.32, 1.05, 0.68, 0.88, -0.35, 0x1f2937],
      [0.65, 0.74, 1.32, 0.86, 0.22, 0.7, -0.35, 0xfb923c],
      [-0.08, 0.88, 1.62, 0.88, 0.56, 0.72, 0.12, 0x475569],
      [-0.08, 1.2, 1.62, 0.72, 0.16, 0.56, 0.12, 0xf59e0b],
      // Heavy industrial salvage crate + stacked steel/wood pallets
      [1.45, 0.28, 0.55, 0.88, 0.56, 0.68, 0.52, 0x92400e],
      [-1.55, 0.24, 0.68, 0.96, 0.48, 0.64, -0.44, 0xb45309],
      [0.12, 0.22, 2.25, 0.76, 0.44, 0.54, 0.18, 0xd97706],
    ];
    const pileInst = new THREE.InstancedMesh(
      this.trackGeo(new THREE.BoxGeometry(1, 1, 1)),
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: 0x2a1204,
          emissiveIntensity: 0.38,
          roughness: 0.54,
          metalness: 0.34,
        }),
      ),
      crateSpecs.length,
    );
    pileInst.castShadow = true;
    pileInst.receiveShadow = true;
    const dummy = this.tmpDummy;
    for (let i = 0; i < crateSpecs.length; i++) {
      const [cx, cy, cz, sx, sy, sz, ry, hex] = crateSpecs[i];
      dummy.position.set(cx, cy, cz);
      dummy.rotation.set(0, ry, 0);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      pileInst.setMatrixAt(i, dummy.matrix);
      pileInst.setColorAt(i, this.tmpColor.setHex(hex));
    }
    pileInst.instanceMatrix.needsUpdate = true;
    if (pileInst.instanceColor) pileInst.instanceColor.needsUpdate = true;
    pileGroup.add(pileInst);
  }

  /**
   * v5.0 Landmark 2 — 地下铁入口 (Frozen Metro Entrance) at (20.5, 18.5).
   * Sunken snow-lined stairwell descending into frosted concrete canopy hood, steel railings,
   * glowing green/amber emergency exit lights, icy backlit "METRO / 地铁" rooftop signboard,
   * warm-teal windbreak shelter glow (r=5.4), and military ration + first-aid crates under canopy.
   * Net extra draw calls: only 4 (signboard + emergency lights InstancedMesh + windbreak floor + pile)!
   */
  private populateMetro(
    root: THREE.Group,
    pileGroup: THREE.Group,
    visual: LandmarkVisual,
  ): void {
    const ox = visual.blueprint.x;
    const oy = visual.baseY;
    const oz = visual.blueprint.z;
    // Open mouth faces NW-West toward bunker & camera so stairwell & glowing lights read immediately
    const yaw = -0.58;
    const emit = this.makeLocalBatchEmitter(ox, oy, oz, yaw);

    const concreteWall = 0x526072;
    const concreteRoof = 0x64748b;
    const concreteTrim = 0x7c8ea3;
    const stepDark = 0x263140;
    const voidDark = 0x060c15;
    const steelHex = 0x94a3b8;

    // 1. Vintage subway ceramic-tiled canopy hood & side walls (batched into PBR textured staticMetroTileBoxes)
    // Left & right thick sheltered tiled walls
    emit.pushBox(this.staticMetroTileBoxes, -2.42, 1.7, -0.35, 0.44, 3.4, 5.5, concreteWall);
    emit.pushBox(this.staticMetroTileBoxes, 2.42, 1.7, -0.35, 0.44, 3.4, 5.5, concreteWall);
    // Back bulkhead wall + recessed pitch-dark underground tunnel void
    emit.pushBox(this.staticMetroTileBoxes, 0, 1.7, -2.95, 5.28, 3.4, 0.46, concreteWall);
    emit.pushBox(this.staticMatteBoxes, 0, 1.38, -2.62, 4.3, 2.55, 0.22, voidDark);
    // Sloped cantilevered canopy roof + front fascia beam
    emit.pushBox(this.staticMetroTileBoxes, 0, 3.45, -0.15, 5.55, 0.44, 6.2, concreteRoof, -0.08, 0, 0);
    emit.pushBox(this.staticMetroTileBoxes, 0, 3.55, 2.85, 5.65, 0.56, 0.36, concreteTrim);
    // Heavy overhanging snow blanket on canopy roof
    emit.pushBox(this.extraSnowCaps, 0, 3.74, -0.25, 5.45, 0.28, 5.85, 0xdcecff, -0.08, 0, 0);

    // Side frosted glass skylight strips along canopy sides (shared staticGlassBoxes -> 0 extra draw calls!)
    emit.pushBox(this.staticGlassBoxes, -2.44, 2.68, 0.25, 0.48, 0.58, 3.6, 0x93c5fd);
    emit.pushBox(this.staticGlassBoxes, 2.44, 2.68, 0.25, 0.48, 0.58, 3.6, 0x93c5fd);

    // 2. Sunken snow-lined descending stairwell treads & flanking retaining curbs (metro ceramic tile PBR)
    for (let s = 0; s < 6; s++) {
      const sz = 2.15 - s * 0.72;
      const sy = 0.07 + (5 - s) * 0.015;
      const shade = s >= 4 ? 0x1e2b3c : s >= 2 ? 0x28374c : stepDark;
      emit.pushBox(this.staticMetroTileBoxes, 0, sy, sz, 4.3, 0.12, 0.64, shade);
      // Frost lip along front step nosing
      emit.pushBox(this.staticMatteBoxes, 0, sy + 0.065, sz + 0.28, 4.26, 0.03, 0.07, 0x9fb8d1);
    }
    // Snow-lined low tiled parapet curbs extending forward along the stairwell approach
    emit.pushBox(this.staticMetroTileBoxes, -2.42, 0.42, 3.25, 0.42, 0.84, 1.85, concreteTrim);
    emit.pushBox(this.staticMetroTileBoxes, 2.42, 0.42, 3.25, 0.42, 0.84, 1.85, concreteTrim);
    emit.pushBox(this.extraSnowCaps, -2.42, 0.9, 3.25, 0.48, 0.16, 1.9, 0xe2f0ff);
    emit.pushBox(this.extraSnowCaps, 2.42, 0.9, 3.25, 0.48, 0.16, 1.9, 0xe2f0ff);

    // 3. Steel handrails, half-lowered security shutter grille, roof sign mounting brackets
    for (const hx of [-2.02, 0.0, 2.02]) {
      // Slanted handrail pipe descending toward portal
      emit.pushCyl(this.staticCylinders, hx, 0.98, 1.15, 0.045, 4.3, steelHex, Math.PI * 0.47, 0, 0);
      // Vertical steel stanchions
      for (const pz of [2.95, 1.15, -0.75]) {
        emit.pushCyl(this.staticCylinders, hx, 0.52, pz, 0.04, 0.98, steelHex);
      }
    }
    // Half-pulled-down corrugated security roll-up shutter at tunnel portal mouth
    emit.pushBox(this.staticMetalBoxes, 0, 2.65, -2.42, 4.32, 0.78, 0.14, 0x334155);
    for (let r = 0; r < 3; r++) {
      emit.pushBox(this.staticMetalBoxes, 0, 2.38 + r * 0.24, -2.34, 4.28, 0.06, 0.05, 0x64748b);
    }
    // Signboard steel backing frame & stanchions atop front canopy fascia
    emit.pushBox(this.staticMetalBoxes, 0, 4.42, 2.75, 4.55, 1.48, 0.22, 0x1e293b);
    emit.pushBox(this.extraSnowCaps, 0, 5.22, 2.75, 4.58, 0.14, 0.28, 0xe2f0ff);
    emit.pushCyl(this.staticCylinders, -1.65, 3.82, 2.75, 0.07, 0.75, 0x334155);
    emit.pushCyl(this.staticCylinders, 1.65, 3.82, 2.75, 0.07, 0.75, 0x334155);

    // Hanging icicle clusters along front canopy overhang (shared staticIcicles batch!)
    const metroIcicles: Array<[number, number, number, number, number]> = [
      [-2.35, 3.02, 2.95, 0.11, 0.92],
      [-1.55, 3.12, 2.98, 0.09, 0.75],
      [-0.65, 3.05, 2.96, 0.12, 0.98],
      [0.45, 3.15, 2.97, 0.09, 0.7],
      [1.35, 3.04, 2.95, 0.12, 0.95],
      [2.25, 3.1, 2.96, 0.1, 0.82],
    ];
    for (const [ix, iy, iz, ir, ih] of metroIcicles) {
      emit.pushCyl(this.staticIcicles, ix, iy, iz, ir, ih, 0xcbeeff, Math.PI, 0, 0);
    }

    // 4. Icy backlit "METRO / 地铁" rooftop signboard (1 draw call)
    const signTex = this.trackTex(createMetroSignTexture());
    const signMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: signTex,
        side: THREE.DoubleSide,
      }),
    );
    const signMesh = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(4.35, 1.36)), signMat);
    const signT = emit.decomposeLocal(0, 4.42, 2.88);
    signMesh.position.set(signT.x - ox, signT.y - oy, signT.z - oz);
    signMesh.rotation.set(signT.rx, signT.ry, signT.rz);
    root.add(signMesh);

    // 5. Glowing green/amber emergency exit light strips under canopy (1 InstancedMesh = 1 draw call)
    const exitLightMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const exitLightInst = new THREE.InstancedMesh(
      this.trackGeo(new THREE.BoxGeometry(1, 1, 1)),
      exitLightMat,
      4,
    );
    const exitSpecs: Array<[number, number, number, number, number, number, number]> = [
      // 2 bright emerald-green overhead emergency EXIT strips
      [0, 3.16, 2.25, 2.15, 0.14, 0.24, 0x34d399],
      [0, 3.02, -0.55, 2.35, 0.12, 0.22, 0x2dd4bf],
      // 2 warm-amber shelter wall sconces flanking stairwell
      [-2.14, 2.05, 1.85, 0.12, 0.42, 0.26, 0xfbbf24],
      [2.14, 2.05, 1.85, 0.12, 0.42, 0.26, 0xfbbf24],
    ];
    const dummy = this.tmpDummy;
    for (let i = 0; i < exitSpecs.length; i++) {
      const [lx, ly, lz, sx, sy, sz, hex] = exitSpecs[i];
      const t = emit.decomposeLocal(lx, ly, lz);
      dummy.position.set(t.x - ox, t.y - oy, t.z - oz);
      dummy.rotation.set(t.rx, t.ry, t.rz);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      exitLightInst.setMatrixAt(i, dummy.matrix);
      exitLightInst.setColorAt(i, this.tmpColor.setHex(hex));
    }
    exitLightInst.instanceMatrix.needsUpdate = true;
    if (exitLightInst.instanceColor) exitLightInst.instanceColor.needsUpdate = true;
    root.add(exitLightInst);
    visual.beaconMat = exitLightMat;

    // 6. Subtle warm-teal windbreak floor glow showing METRO_SHELTER_SPEC.shelterRadius = 5.4 (1 draw call)
    const metroFloorUniforms = {
      uTime: { value: 0 },
      uSheltered: { value: 0 },
    };
    const floorSize = METRO_SHELTER_SPEC.shelterRadius * 2;
    const floorGeo = this.trackGeo(new THREE.PlaneGeometry(floorSize, floorSize));
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: metroFloorUniforms,
        vertexShader: /* glsl */ `
          varying vec2 vLocal;
          void main() {
            vLocal = uv * 2.0 - 1.0;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uSheltered;
          varying vec2 vLocal;
          void main() {
            float r = length(vLocal);
            if (r > 1.0) discard;
            float angle = atan(vLocal.y, vLocal.x);
            float breathe = 0.78 + 0.22 * sin(uTime * 2.4);
            float rim = exp(-pow((r - 0.94) / 0.032, 2.0));
            float dash = 0.55 + 0.45 * sin(angle * 12.0 - uTime * 1.1);
            float innerWash = (1.0 - smoothstep(0.0, 0.92, r)) * (0.14 + uSheltered * 0.14);
            vec3 tealCol = mix(vec3(0.14, 0.78, 0.68), vec3(0.32, 0.96, 0.78), rim * 0.6 + uSheltered * 0.35);
            float a = (rim * 0.42 * dash + innerWash) * breathe * (1.0 + uSheltered * 0.45);
            if (a < 0.008) discard;
            gl_FragColor = vec4(tealCol * a, clamp(a, 0.0, 0.65));
          }
        `,
      }),
    );
    const floorGlow = new THREE.Mesh(floorGeo, floorMat);
    floorGlow.position.set(0, 0.042, 0);
    floorGlow.renderOrder = 3;
    root.add(floorGlow);
    visual.metroFloorUniforms = metroFloorUniforms;

    // 7. Harvestable Pile (1 InstancedMesh): stacked military ration cans & red-cross first-aid crates under canopy
    const supplySpecs: Array<[number, number, number, number, number, number, number, number]> = [
      // Olive military ration crates
      [-1.12, 0.28, 1.12, 0.86, 0.52, 0.64, 0.18, 0x3f6212],
      [-1.08, 0.68, 1.08, 0.72, 0.32, 0.52, -0.14, 0x4d7c0f],
      [-0.35, 0.24, 1.85, 0.68, 0.44, 0.48, 0.32, 0x22c55e],
      // Stacked ration tin boxes
      [-0.32, 0.56, 1.82, 0.32, 0.22, 0.32, 0.1, 0xd97706],
      [-0.58, 0.56, 1.92, 0.28, 0.22, 0.28, -0.25, 0xca8a04],
      // White first-aid medical crates + crisp red-cross accent bars
      [1.08, 0.26, 1.05, 0.78, 0.46, 0.56, -0.22, 0xf1f5f9],
      [1.08, 0.51, 1.05, 0.32, 0.05, 0.1, -0.22, 0xef4444],
      [1.08, 0.51, 1.05, 0.1, 0.05, 0.32, -0.22, 0xef4444],
      [1.18, 0.66, 0.92, 0.58, 0.36, 0.44, 0.16, 0xe2e8f0],
      [1.18, 0.86, 0.92, 0.24, 0.04, 0.08, 0.16, 0xdc2626],
    ];
    const pileInst = new THREE.InstancedMesh(
      this.trackGeo(new THREE.BoxGeometry(1, 1, 1)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0.16 })),
      supplySpecs.length,
    );
    pileInst.castShadow = true;
    pileInst.receiveShadow = true;
    for (let i = 0; i < supplySpecs.length; i++) {
      const [lx, ly, lz, sx, sy, sz, ry, hex] = supplySpecs[i];
      const t = emit.decomposeLocal(lx, ly, lz, 0, ry, 0);
      dummy.position.set(t.x - ox, t.y - oy, t.z - oz);
      dummy.rotation.set(t.rx, t.ry, t.rz);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      pileInst.setMatrixAt(i, dummy.matrix);
      pileInst.setColorAt(i, this.tmpColor.setHex(hex));
    }
    pileInst.instanceMatrix.needsUpdate = true;
    if (pileInst.instanceColor) pileInst.instanceColor.needsUpdate = true;
    pileGroup.add(pileInst);
  }

  /**
   * v5.0 Landmark 3 — 气象雷达站 (Arctic Weather Radar Station) at (0, -24.5).
   * Elevated highland steel truss quad-leg stilts, insulated polar control cabin,
   * slowly rotating 3D white geodesic radar dome + wireframe ribs, blinking cyan aviation beacon,
   * continuously rotating blue-white radar sweep beam + expanding cyan ground pulse ring on calibration,
   * plus dedicated invisible `radar_station` calibration hitbox in `this.interactables`.
   * Net extra draw calls: 5 idle / 6 while radar ground pulse active!
   */
  private populateRadarStation(
    root: THREE.Group,
    pileGroup: THREE.Group,
    visual: LandmarkVisual,
  ): void {
    const ox = visual.blueprint.x;
    const oy = visual.baseY;
    const oz = visual.blueprint.z;
    const emit = this.makeLocalBatchEmitter(ox, oy, oz, 0);

    const concreteFoot = 0x526072;
    const trussSteel = 0x3b485a;
    const deckSteel = 0x475569;
    const cabinWhite = 0xdce7f5;
    const polarOrange = 0xea580c;

    // 1. Concrete footings, quad-leg steel truss stilts & diagonal X-bracing (0 extra draw calls)
    const legFootCoords: Array<[number, number]> = [
      [-2.15, -1.75],
      [2.15, -1.75],
      [-2.15, 1.75],
      [2.15, 1.75],
    ];
    for (const [fx, fz] of legFootCoords) {
      // Concrete snow plinth
      emit.pushBox(this.staticMatteBoxes, fx, 0.28, fz, 0.95, 0.56, 0.95, concreteFoot);
      // Angled heavy steel leg stilt tapering gently inward toward deck
      const tiltX = fz > 0 ? -0.09 : 0.09;
      const tiltZ = fx > 0 ? 0.09 : -0.09;
      emit.pushCyl(this.staticCylinders, fx * 0.92, 2.0, fz * 0.92, 0.14, 3.65, trussSteel, tiltX, 0, tiltZ);
    }

    // Horizontal truss girders & criss-cross diagonal steel X-bracing
    emit.pushBox(this.staticMetalBoxes, 0, 1.85, -1.62, 4.1, 0.16, 0.16, trussSteel);
    emit.pushBox(this.staticMetalBoxes, 0, 1.85, 1.62, 4.1, 0.16, 0.16, trussSteel);
    emit.pushBox(this.staticMetalBoxes, -1.98, 1.85, 0, 0.16, 0.16, 3.3, trussSteel);
    emit.pushBox(this.staticMetalBoxes, 1.98, 1.85, 0, 0.16, 0.16, 3.3, trussSteel);
    // Diagonal X-braces on back and side bays (keeping front south bay accessible for fuel pad!)
    emit.pushBox(this.staticMetalBoxes, 0, 1.9, -1.62, 4.45, 0.11, 0.11, trussSteel, 0, 0, 0.62);
    emit.pushBox(this.staticMetalBoxes, 0, 1.9, -1.62, 4.45, 0.11, 0.11, trussSteel, 0, 0, -0.62);
    emit.pushBox(this.staticMetalBoxes, -1.98, 1.9, 0, 0.11, 0.11, 3.85, trussSteel, 0.66, 0, 0);
    emit.pushBox(this.staticMetalBoxes, 1.98, 1.9, 0, 0.11, 0.11, 3.85, trussSteel, -0.66, 0, 0);

    // Elevated steel platform deck + safety perimeter railings + exterior access ladder
    emit.pushBox(this.staticMetalBoxes, 0, 3.72, 0, 5.45, 0.3, 4.65, deckSteel);
    emit.pushBox(this.extraSnowCaps, -2.15, 3.92, 0, 0.95, 0.12, 4.2, 0xe2f0ff);
    emit.pushBox(this.staticMetalBoxes, 0, 4.55, 2.24, 5.4, 0.08, 0.08, 0x94a3b8);
    emit.pushBox(this.staticMetalBoxes, 0, 4.55, -2.24, 5.4, 0.08, 0.08, 0x94a3b8);
    emit.pushBox(this.staticMetalBoxes, -2.64, 4.55, 0, 0.08, 0.08, 4.5, 0x94a3b8);
    emit.pushBox(this.staticMetalBoxes, 2.64, 4.55, 0, 0.08, 0.08, 4.5, 0x94a3b8);
    for (const rx of [-2.62, 0, 2.62]) {
      emit.pushCyl(this.staticCylinders, rx, 4.18, 2.24, 0.04, 0.82, 0x94a3b8);
      emit.pushCyl(this.staticCylinders, rx, 4.18, -2.24, 0.04, 0.82, 0x94a3b8);
    }
    // Inclined steel access stairs on east side
    emit.pushBox(this.staticMetalBoxes, 2.95, 1.92, 0.85, 0.12, 4.35, 0.82, 0x64748b, 0, 0, -0.45);

    // 2. Insulated Arctic Control Cabin on elevated deck (polar white + high-vis orange band)
    emit.pushBox(this.staticMatteBoxes, 0, 5.05, -0.15, 3.95, 2.38, 3.25, cabinWhite);
    emit.pushBox(this.staticMatteBoxes, 0, 4.62, -0.15, 4.02, 0.44, 3.32, polarOrange);
    emit.pushBox(this.extraSnowCaps, 0, 6.32, -0.15, 4.08, 0.2, 3.38, 0xe4f2ff);
    // Frosted panoramic control cabin windows (shared staticGlassBoxes!)
    emit.pushBox(this.staticGlassBoxes, 0, 5.42, 1.5, 2.65, 0.72, 0.1, 0x7dd3fc);
    emit.pushBox(this.staticGlassBoxes, -2.0, 5.42, -0.15, 0.1, 0.72, 1.8, 0x7dd3fc);
    emit.pushBox(this.staticGlassBoxes, 2.0, 5.42, -0.15, 0.1, 0.72, 1.8, 0x7dd3fc);
    // Side comms masts + radar turret pedestal ring
    emit.pushCyl(this.staticCylinders, -2.18, 7.2, -1.25, 0.055, 2.8, 0x94a3b8);
    emit.pushCyl(this.staticCylinders, 2.18, 6.95, -1.25, 0.045, 2.2, 0x94a3b8);
    emit.pushCyl(this.staticCylinders, 0, 6.62, -0.15, 1.32, 0.65, 0x334155);

    // Hanging icicles underneath the elevated steel deck (shared staticIcicles!)
    for (let i = 0; i < 6; i++) {
      const ix = -2.1 + i * 0.84;
      emit.pushCyl(this.staticIcicles, ix, 3.15, 2.2, 0.09 + (i % 2) * 0.03, 0.85 + (i % 3) * 0.28, 0xcbeeff, Math.PI, 0, 0);
    }

    // 3. Slowly rotating 3D White Geodesic Radar Dome + Wireframe Ribs (2 draw calls)
    const domeGroup = new THREE.Group();
    domeGroup.position.set(0, 8.22, -0.15);
    root.add(domeGroup);
    visual.radarDomeGroup = domeGroup;

    const domeGeo = this.trackGeo(new THREE.IcosahedronGeometry(1.88, 1));
    const domeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf1f5f9,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.18,
        roughness: 0.38,
        metalness: 0.15,
        flatShading: true,
      }),
    );
    const domeMesh = new THREE.Mesh(domeGeo, domeMat);
    domeMesh.castShadow = true;
    domeMesh.receiveShadow = true;
    domeGroup.add(domeMesh);
    visual.radarDomeMat = domeMat;

    const ribGeo = this.trackGeo(new THREE.EdgesGeometry(domeGeo, 1));
    const ribMat = this.trackMat(
      new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.62,
      }),
    );
    const ribLines = new THREE.LineSegments(ribGeo, ribMat);
    ribLines.scale.setScalar(1.008);
    domeGroup.add(ribLines);

    // 4. Blinking cyan aviation beacon atop geodesic dome (1 draw call)
    const beaconMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
    const beacon = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.24, 10, 8)), beaconMat);
    beacon.position.set(0, 10.35, -0.15);
    root.add(beacon);
    visual.beaconMat = beaconMat;

    // 5. Blue-white pulsing radar sweep beam (1 draw call, rotates continuously & flares on calibration/pulse)
    const sweepGroup = new THREE.Group();
    sweepGroup.position.set(0, 8.22, -0.15);
    root.add(sweepGroup);
    visual.radarSweepGroup = sweepGroup;

    const sweepUniforms = {
      uTime: { value: 0 },
      uPulse: { value: 0 },
      uCalibrated: { value: 0 },
    };
    // Cone tip at origin (0,0,0), opening outward along +Z (14m long volumetric beam)
    const sweepGeo = this.trackGeo(new THREE.ConeGeometry(3.4, 14.0, 18, 1, true));
    sweepGeo.translate(0, -7.0, 0); // move apex to origin, base to y = -14
    sweepGeo.rotateX(-Math.PI / 2); // point base outward along +Z
    const sweepMat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: sweepUniforms,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying vec3 vNormalDir;
          varying vec3 vViewDir;
          void main() {
            vUv = uv;
            vec4 wPos = modelMatrix * vec4(position, 1.0);
            vNormalDir = normalize(mat3(modelMatrix) * normal);
            vViewDir = normalize(cameraPosition - wPos.xyz);
            gl_Position = projectionMatrix * viewMatrix * wPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uPulse;
          uniform float uCalibrated;
          varying vec2 vUv;
          varying vec3 vNormalDir;
          varying vec3 vViewDir;
          void main() {
            // vUv.y = 1 at apex near dome, 0 at far outer beam tip
            float distFade = smoothstep(0.0, 0.72, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
            float rimSoft = pow(abs(dot(normalize(vNormalDir), normalize(vViewDir))), 0.65);
            float scanline = 0.75 + 0.25 * sin(vUv.y * 28.0 + uTime * 7.0);
            float boost = 1.0 + uCalibrated * 0.65 + uPulse * 1.45;
            vec3 col = mix(vec3(0.22, 0.78, 1.0), vec3(0.88, 0.98, 1.0), clamp(vUv.y * 0.65 + uPulse * 0.45, 0.0, 1.0));
            float alpha = distFade * rimSoft * scanline * (0.14 + uCalibrated * 0.1 + uPulse * 0.24);
            alpha = clamp(alpha, 0.0, 0.56);
            if (alpha < 0.005) discard;
            gl_FragColor = vec4(col * alpha * boost, alpha);
          }
        `,
      }),
    );
    const sweepBeam = new THREE.Mesh(sweepGeo, sweepMat);
    sweepBeam.rotation.x = 0.28; // tilt beam slightly downward toward snowfield
    sweepBeam.renderOrder = 7;
    sweepGroup.add(sweepBeam);
    visual.radarSweepUniforms = sweepUniforms;

    // 6. Expanding cyan ground pulse ring when calibrated / scanPulse > 0 (0-1 draw call)
    const pulseUniforms = {
      uTime: { value: 0 },
      uPulse: { value: 0 },
      uCalibrated: { value: 0 },
    };
    const pulseGeo = this.trackGeo(new THREE.PlaneGeometry(24, 24));
    pulseGeo.rotateX(-Math.PI / 2);
    const pulseMat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: pulseUniforms,
        vertexShader: /* glsl */ `
          varying vec2 vLocal;
          void main() {
            vLocal = uv * 2.0 - 1.0;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uPulse;
          uniform float uCalibrated;
          varying vec2 vLocal;
          void main() {
            float r = length(vLocal);
            if (r > 1.0) discard;
            float angle = atan(vLocal.y, vLocal.x);
            // Two staggered expanding cyan sonar waves
            float w1 = fract(uTime * (0.38 + uPulse * 0.42));
            float w2 = fract(w1 + 0.5);
            float ring1 = exp(-pow((r - w1) / 0.036, 2.0)) * (1.0 - w1);
            float ring2 = exp(-pow((r - w2) / 0.036, 2.0)) * (1.0 - w2);
            // Rotating radar sweep sector line
            float sweepAng = fract((angle + uTime * 1.15) / 6.2831853);
            float sector = smoothstep(0.86, 1.0, sweepAng) * (1.0 - smoothstep(0.32, 0.96, r));
            float strength = clamp(uCalibrated * 0.58 + uPulse * 1.0, 0.0, 1.25);
            float a = (ring1 * 0.85 + ring2 * 0.62 + sector * 0.45) * strength;
            if (a < 0.01) discard;
            vec3 col = mix(vec3(0.16, 0.76, 1.0), vec3(0.84, 0.98, 1.0), clamp(ring1 + uPulse * 0.4, 0.0, 1.0));
            gl_FragColor = vec4(col * a, clamp(a, 0.0, 0.85));
          }
        `,
      }),
    );
    const pulseMesh = new THREE.Mesh(pulseGeo, pulseMat);
    pulseMesh.position.set(0, 0.068, 0);
    pulseMesh.visible = false;
    pulseMesh.renderOrder = 4;
    root.add(pulseMesh);
    visual.radarPulseMesh = pulseMesh;
    visual.radarPulseUniforms = pulseUniforms;

    // 7. Harvestable High-Energy Fuel Pack Pile (1 InstancedMesh at open south pad z = +2.3)
    const fuelSpecs: Array<[number, number, number, number, number, number, number, number]> = [
      // High-energy refined coal / plasma fuel drums & canisters
      [-0.75, 0.34, 2.32, 0.72, 0.68, 0.64, 0.2, 0x1e293b],
      [-0.75, 0.72, 2.32, 0.54, 0.16, 0.48, 0.2, 0x38bdf8],
      [0.12, 0.38, 2.52, 0.82, 0.76, 0.68, -0.15, 0x0f172a],
      [0.12, 0.8, 2.52, 0.62, 0.18, 0.52, -0.15, 0xf97316],
      [0.95, 0.28, 2.25, 0.72, 0.56, 0.54, 0.32, 0xe2e8f0],
      [0.95, 0.58, 2.25, 0.28, 0.05, 0.1, 0.32, 0xef4444],
      [-0.18, 0.24, 3.05, 0.64, 0.46, 0.46, -0.38, 0x0284c7],
    ];
    const pileInst = new THREE.InstancedMesh(
      this.trackGeo(new THREE.BoxGeometry(1, 1, 1)),
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: 0x082f49,
          emissiveIntensity: 0.35,
          roughness: 0.46,
          metalness: 0.38,
        }),
      ),
      fuelSpecs.length,
    );
    pileInst.castShadow = true;
    pileInst.receiveShadow = true;
    const dummy = this.tmpDummy;
    for (let i = 0; i < fuelSpecs.length; i++) {
      const [fx, fy, fz, sx, sy, sz, ry, hex] = fuelSpecs[i];
      dummy.position.set(fx, fy, fz);
      dummy.rotation.set(0, ry, 0);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      pileInst.setMatrixAt(i, dummy.matrix);
      pileInst.setColorAt(i, this.tmpColor.setHex(hex));
    }
    pileInst.instanceMatrix.needsUpdate = true;
    if (pileInst.instanceColor) pileInst.instanceColor.needsUpdate = true;
    pileGroup.add(pileInst);

    // 8. Dedicated invisible clickable radar calibration hitbox (0 draw calls, covers elevated cabin + geodesic dome)
    const radarHitGeo = this.trackGeo(new THREE.CylinderGeometry(3.4, 3.4, 7.2, 12));
    const radarHitMat = this.trackMat(new THREE.MeshBasicMaterial({ visible: false }));
    const radarHitbox = new THREE.Mesh(radarHitGeo, radarHitMat);
    radarHitbox.name = `Hitbox_RadarStation_${RADAR_STATION_SPEC.id}`;
    radarHitbox.position.set(0, 6.4, -0.15);
    radarHitbox.visible = visual.blueprint.startsActive;
    const radarHit: InteractableHit = {
      kind: 'radar_station',
      id: RADAR_STATION_SPEC.id,
      x: RADAR_STATION_SPEC.x,
      z: RADAR_STATION_SPEC.z,
    };
    radarHitbox.userData.interactable = radarHit;
    root.add(radarHitbox);
    this.interactables.push(radarHitbox);
    visual.radarHitbox = radarHitbox;
  }

  /**
   * Builds the unified global static InstancedMeshes collected from ruins, streetlamps, cars,
   * bunker stepping slabs, and permanent landmarks (only 5 draw calls total for all of them!).
   */
  private flushStaticPropBatches(): void {
    const dummy = this.tmpDummy;
    const pbr = getPbrTextures();
    const unitBoxGeo = this.trackGeo(new THREE.BoxGeometry(1, 1, 1));

    // 1. Matte static boxes (slabs, car chassis, landmark walls/awnings/sawhorse/pallets)
    if (this.staticMatteBoxes.length > 0) {
      const mat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84, metalness: 0.08 }),
      );
      const mesh = new THREE.InstancedMesh(unitBoxGeo, mat, this.staticMatteBoxes.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      for (let i = 0; i < this.staticMatteBoxes.length; i++) {
        const b = this.staticMatteBoxes[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(b.rx ?? 0, b.ry ?? 0, b.rz ?? 0);
        dummy.scale.set(b.sx, b.sy, b.sz);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, this.tmpColor.setHex(b.color));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.root.add(mesh);
    }

    // 1b. Weathered cracked industrial concrete boxes (Overpass piers & tilted deck, barriers, skyline, pillars)
    // Replaces separate skyline & barrier InstancedMeshes -> net 0 draw call delta!
    if (this.staticConcreteBoxes.length > 0) {
      const mat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: pbr.concreteMap,
          bumpMap: pbr.concreteBumpMap,
          bumpScale: 0.14,
          roughness: 0.9,
          metalness: 0.06,
        }),
      );
      const mesh = new THREE.InstancedMesh(unitBoxGeo, mat, this.staticConcreteBoxes.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      for (let i = 0; i < this.staticConcreteBoxes.length; i++) {
        const b = this.staticConcreteBoxes[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(b.rx ?? 0, b.ry ?? 0, b.rz ?? 0);
        dummy.scale.set(b.sx, b.sy, b.sz);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, this.tmpColor.setHex(b.color));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.root.add(mesh);
    }

    // 1c. Mottled vintage subway ceramic tile boxes (Frozen Metro Entrance canopy, walls & stairwell)
    if (this.staticMetroTileBoxes.length > 0) {
      const mat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: pbr.metroTileMap,
          bumpMap: pbr.metroTileBumpMap,
          bumpScale: 0.12,
          roughness: 0.64,
          metalness: 0.1,
        }),
      );
      const mesh = new THREE.InstancedMesh(unitBoxGeo, mat, this.staticMetroTileBoxes.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      for (let i = 0; i < this.staticMetroTileBoxes.length; i++) {
        const b = this.staticMetroTileBoxes[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(b.rx ?? 0, b.ry ?? 0, b.rz ?? 0);
        dummy.scale.set(b.sx, b.sy, b.sz);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, this.tmpColor.setHex(b.color));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.root.add(mesh);
    }

    // 2. Metallic static boxes (lamp arms/hoods, supermarket posts, coal minecart bodies)
    if (this.staticMetalBoxes.length > 0) {
      const mat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.54, metalness: 0.56 }),
      );
      const mesh = new THREE.InstancedMesh(unitBoxGeo, mat, this.staticMetalBoxes.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      for (let i = 0; i < this.staticMetalBoxes.length; i++) {
        const b = this.staticMetalBoxes[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(b.rx ?? 0, b.ry ?? 0, b.rz ?? 0);
        dummy.scale.set(b.sx, b.sy, b.sz);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, this.tmpColor.setHex(b.color));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.root.add(mesh);
    }

    // 3. Static roof/awning/car snow caps (1 draw call for skyline + cars + landmarks)
    if (this.extraSnowCaps.length > 0) {
      const mat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84, metalness: 0.03 }),
      );
      const mesh = new THREE.InstancedMesh(unitBoxGeo, mat, this.extraSnowCaps.length);
      mesh.receiveShadow = true;
      for (let i = 0; i < this.extraSnowCaps.length; i++) {
        const b = this.extraSnowCaps[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(b.rx ?? 0, b.ry ?? 0, b.rz ?? 0);
        dummy.scale.set(b.sx, b.sy, b.sz);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, this.tmpColor.setHex(b.color));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.root.add(mesh);
    }

    // 4. Static cylinders (streetlamp poles, car wheels, coal cart wheels, handles, stakes)
    if (this.staticCylinders.length > 0) {
      const cylGeo = this.trackGeo(new THREE.CylinderGeometry(1, 1, 1, 8));
      const cylMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0.28 }),
      );
      const mesh = new THREE.InstancedMesh(cylGeo, cylMat, this.staticCylinders.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      for (let i = 0; i < this.staticCylinders.length; i++) {
        const c = this.staticCylinders[i];
        dummy.position.set(c.x, c.y, c.z);
        dummy.rotation.set(c.rx ?? 0, c.ry ?? 0, c.rz ?? 0);
        dummy.scale.set(c.radius, c.height, c.radius);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, this.tmpColor.setHex(c.color));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.root.add(mesh);
    }

    // 5. Boulders + snow mounds + coal-cart coal mounds (1 draw call)
    if (this.extraCoalRocks.length > 0) {
      const rockGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.85, 0));
      const rockMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.06 }),
      );
      const rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, this.extraCoalRocks.length);
      rockMesh.castShadow = true;
      rockMesh.receiveShadow = true;
      for (let i = 0; i < this.extraCoalRocks.length; i++) {
        const rc = this.extraCoalRocks[i];
        dummy.position.set(rc.x, rc.y, rc.z);
        dummy.rotation.set(rc.rx, rc.ry, rc.rz);
        dummy.scale.set(rc.sx, rc.sy, rc.sz);
        dummy.updateMatrix();
        rockMesh.setMatrixAt(i, dummy.matrix);
        rockMesh.setColorAt(i, this.tmpColor.setHex(rc.color));
      }
      rockMesh.instanceMatrix.needsUpdate = true;
      if (rockMesh.instanceColor) rockMesh.instanceColor.needsUpdate = true;
      this.root.add(rockMesh);
    }

    // 6. Unified Frosted Glass Boxes (abandoned car cabins, storefront panes, metro skylights, radar windows: 1 draw call!)
    if (this.staticGlassBoxes.length > 0) {
      const glassMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.24,
          metalness: 0.26,
          emissive: 0x0b2540,
          emissiveIntensity: 0.22,
        }),
      );
      const glassMesh = new THREE.InstancedMesh(unitBoxGeo, glassMat, this.staticGlassBoxes.length);
      glassMesh.castShadow = true;
      glassMesh.receiveShadow = true;
      for (let i = 0; i < this.staticGlassBoxes.length; i++) {
        const g = this.staticGlassBoxes[i];
        dummy.position.set(g.x, g.y, g.z);
        dummy.rotation.set(g.rx ?? 0, g.ry ?? 0, g.rz ?? 0);
        dummy.scale.set(g.sx, g.sy, g.sz);
        dummy.updateMatrix();
        glassMesh.setMatrixAt(i, dummy.matrix);
        glassMesh.setColorAt(i, this.tmpColor.setHex(g.color));
      }
      glassMesh.instanceMatrix.needsUpdate = true;
      if (glassMesh.instanceColor) glassMesh.instanceColor.needsUpdate = true;
      this.root.add(glassMesh);
    }

    // 7. Unified Hanging Glacial Icicles across Overpass, Metro & Radar Station (1 draw call!)
    if (this.staticIcicles.length > 0) {
      const icicleGeo = this.trackGeo(new THREE.ConeGeometry(1, 1, 5));
      const icicleMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: 0x38bdf8,
          emissiveIntensity: 0.24,
          roughness: 0.16,
          metalness: 0.12,
        }),
      );
      const icicleMesh = new THREE.InstancedMesh(icicleGeo, icicleMat, this.staticIcicles.length);
      icicleMesh.castShadow = false;
      icicleMesh.receiveShadow = true;
      for (let i = 0; i < this.staticIcicles.length; i++) {
        const ic = this.staticIcicles[i];
        dummy.position.set(ic.x, ic.y, ic.z);
        dummy.rotation.set(ic.rx ?? 0, ic.ry ?? 0, ic.rz ?? 0);
        dummy.scale.set(ic.radius, ic.height, ic.radius);
        dummy.updateMatrix();
        icicleMesh.setMatrixAt(i, dummy.matrix);
        icicleMesh.setColorAt(i, this.tmpColor.setHex(ic.color));
      }
      icicleMesh.instanceMatrix.needsUpdate = true;
      if (icicleMesh.instanceColor) icicleMesh.instanceColor.needsUpdate = true;
      this.root.add(icicleMesh);
    }

    // Release temporary constructor build arrays
    this.staticMatteBoxes.length = 0;
    this.staticConcreteBoxes.length = 0;
    this.staticMetroTileBoxes.length = 0;
    this.staticMetalBoxes.length = 0;
    this.staticGlassBoxes.length = 0;
    this.staticCylinders.length = 0;
    this.staticIcicles.length = 0;
    this.extraSnowCaps.length = 0;
    this.extraCoalRocks.length = 0;
  }

  /**
   * Pre-allocated 220-slot InstancedMesh ring buffer for persistent concave snow footprints (1 draw call).
   * Supports per-instance color & thermal carry-over glow (icy blue-slate <-> luminous warm amber) and smooth alpha fade.
   */
  private buildFootprintPool(): {
    mesh: THREE.InstancedMesh;
    alphaAttr: THREE.InstancedBufferAttribute;
    warmthAttr: THREE.InstancedBufferAttribute;
  } {
    const tex = this.trackTex(createFootprintTexture());
    const geo = this.trackGeo(new THREE.PlaneGeometry(0.5, 0.68));
    geo.rotateX(-Math.PI / 2);

    const alphaArray = new Float32Array(this.footprintCapacity);
    const alphaAttr = new THREE.InstancedBufferAttribute(alphaArray, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFpAlpha', alphaAttr);

    const warmthArray = new Float32Array(this.footprintCapacity);
    const warmthAttr = new THREE.InstancedBufferAttribute(warmthArray, 1);
    warmthAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFpWarmth', warmthAttr);

    const mat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: tex,
        color: 0xffffff,
        transparent: true,
        opacity: 1,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    mat.customProgramCacheKey = () => 'frostfall-footprints-instanced-v3';
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          attribute float aFpAlpha;
          attribute float aFpWarmth;
          varying float vFpAlpha;
          varying float vFpWarmth;
          `,
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          vFpAlpha = aFpAlpha;
          vFpWarmth = aFpWarmth;
          `,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying float vFpAlpha;
          varying float vFpWarmth;
          `,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>
          if (vFpWarmth > 0.001) {
            float w = clamp(vFpWarmth, 0.0, 1.0);
            vec2 fpCentered = vMapUv - vec2(0.5);
            float fpRad = length(fpCentered * vec2(2.15, 1.85));
            float warmHalo = (1.0 - smoothstep(0.28, 0.96, fpRad)) * w;
            vec3 warmEmber = mix(vec3(1.18, 0.42, 0.06), vec3(1.65, 0.86, 0.20), w);
            float texLuma = clamp(max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)), 0.0, 1.0);
            diffuseColor.rgb = mix(diffuseColor.rgb, warmEmber * (0.76 + texLuma * 0.92), clamp(w * 0.94 + warmHalo * 0.25, 0.0, 1.0));
            diffuseColor.a = clamp(max(diffuseColor.a * (1.0 + w * 0.35), warmHalo * 0.52), 0.0, 1.0);
          }
          diffuseColor.a *= vFpAlpha;
          if (diffuseColor.a < 0.01) discard;
          `,
        );
    };

    const mesh = new THREE.InstancedMesh(geo, mat, this.footprintCapacity);
    mesh.name = 'SnowFootprintsInstanced';
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;

    const dummy = this.tmpDummy;
    dummy.position.set(0, -100, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();

    for (let i = 0; i < this.footprintCapacity; i++) {
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, this.tmpFootprintColdColor);
      alphaArray[i] = 0;
      warmthArray[i] = 0;
      this.footprintSlots.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        facing: 0,
        age: 0,
        maxAge: 22,
        baseAlpha: 0.78,
        baseScaleX: 1.0,
        baseScaleZ: 1.0,
        warm: false,
        initialWarmth: 0,
        warmth: 0,
        warmAge: 0,
        coldFactor: 0,
      });
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    alphaAttr.needsUpdate = true;
    warmthAttr.needsUpdate = true;

    return { mesh, alphaAttr, warmthAttr };
  }

  /**
   * Batches all 6 landmarks' outer ground rings + rotating inner accent arcs into just 2 InstancedMeshes
   * (down from 12 draw calls -> 2 draw calls across every scene!).
   */
  private buildLandmarkRingBatches(): {
    groundMesh: THREE.InstancedMesh;
    groundAlphaAttr: THREE.InstancedBufferAttribute;
    accentMesh: THREE.InstancedMesh;
    accentAlphaAttr: THREE.InstancedBufferAttribute;
  } {
    const cap = Math.max(1, LANDMARK_BLUEPRINTS.length);
    const makeRingMat = (): THREE.ShaderMaterial =>
      this.trackMat(
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          vertexShader: /* glsl */ `
            attribute float aRingAlpha;
            varying float vAlpha;
            varying vec3 vColor;
            void main() {
              vAlpha = aRingAlpha;
              #ifdef USE_INSTANCING_COLOR
                vColor = instanceColor;
              #else
                vColor = vec3(1.0);
              #endif
              vec4 wPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
              gl_Position = projectionMatrix * viewMatrix * wPos;
            }
          `,
          fragmentShader: /* glsl */ `
            varying float vAlpha;
            varying vec3 vColor;
            void main() {
              if (vAlpha < 0.01) discard;
              gl_FragColor = vec4(vColor, vAlpha);
            }
          `,
        }),
      );

    const groundGeo = this.trackGeo(new THREE.RingGeometry(0.93, 1.0, 48));
    groundGeo.rotateX(-Math.PI / 2);
    const groundAlphas = new Float32Array(cap);
    const groundAlphaAttr = new THREE.InstancedBufferAttribute(groundAlphas, 1);
    groundAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    groundGeo.setAttribute('aRingAlpha', groundAlphaAttr);

    const groundMesh = new THREE.InstancedMesh(groundGeo, makeRingMat(), cap);
    groundMesh.name = 'LandmarkGroundRingsInstanced';
    groundMesh.frustumCulled = false;
    groundMesh.renderOrder = 3;

    const accentGeo = this.trackGeo(new THREE.RingGeometry(0.83, 0.89, 32, 1, 0, Math.PI * 1.35));
    accentGeo.rotateX(-Math.PI / 2);
    const accentAlphas = new Float32Array(cap);
    const accentAlphaAttr = new THREE.InstancedBufferAttribute(accentAlphas, 1);
    accentAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    accentGeo.setAttribute('aRingAlpha', accentAlphaAttr);

    const accentMesh = new THREE.InstancedMesh(accentGeo, makeRingMat(), cap);
    accentMesh.name = 'LandmarkAccentRingsInstanced';
    accentMesh.frustumCulled = false;
    accentMesh.renderOrder = 4;

    const dummy = this.tmpDummy;
    for (let i = 0; i < LANDMARK_BLUEPRINTS.length; i++) {
      const bp = LANDMARK_BLUEPRINTS[i];
      const by = sampleSnowHeight(bp.x, bp.z);
      const col = getRingHexForResource(bp.resource);
      this.tmpColor.setHex(col);

      if (bp.startsActive) {
        dummy.position.set(bp.x, by + 0.05, bp.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(bp.radius, 1, bp.radius);
        dummy.updateMatrix();
        groundMesh.setMatrixAt(i, dummy.matrix);
        groundAlphas[i] = 0.45;

        dummy.position.set(bp.x, by + 0.06, bp.z);
        dummy.updateMatrix();
        accentMesh.setMatrixAt(i, dummy.matrix);
        accentAlphas[i] = 0.22;
      } else {
        dummy.position.set(0, -100, 0);
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        groundMesh.setMatrixAt(i, dummy.matrix);
        accentMesh.setMatrixAt(i, dummy.matrix);
        groundAlphas[i] = 0;
        accentAlphas[i] = 0;
      }
      groundMesh.setColorAt(i, this.tmpColor);
      accentMesh.setColorAt(i, this.tmpColor);
    }
    groundMesh.instanceMatrix.needsUpdate = true;
    accentMesh.instanceMatrix.needsUpdate = true;
    if (groundMesh.instanceColor) groundMesh.instanceColor.needsUpdate = true;
    if (accentMesh.instanceColor) accentMesh.instanceColor.needsUpdate = true;
    groundAlphaAttr.needsUpdate = true;
    accentAlphaAttr.needsUpdate = true;

    return { groundMesh, groundAlphaAttr, accentMesh, accentAlphaAttr };
  }

  /**
   * v4.0 Pre-allocated 160-pair InstancedMesh ring buffer for dual-runner snow sled tracks (0-1 draw call).
   */
  private buildSledTrackPool(): {
    mesh: THREE.InstancedMesh;
    alphaAttr: THREE.InstancedBufferAttribute;
  } {
    const tex = this.trackTex(createSledTrackTexture());
    const geo = this.trackGeo(new THREE.PlaneGeometry(0.92, 0.66));
    geo.rotateX(-Math.PI / 2);

    const alphaArray = new Float32Array(this.sledTrackCapacity);
    const alphaAttr = new THREE.InstancedBufferAttribute(alphaArray, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aTrackAlpha', alphaAttr);

    const mat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: tex,
        color: 0xffffff,
        transparent: true,
        opacity: 1,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    mat.customProgramCacheKey = () => 'frostfall-sled-tracks-instanced-v4';
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          attribute float aTrackAlpha;
          varying float vTrackAlpha;
          `,
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          vTrackAlpha = aTrackAlpha;
          `,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying float vTrackAlpha;
          `,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>
          diffuseColor.a *= vTrackAlpha;
          if (diffuseColor.a < 0.01) discard;
          `,
        );
    };

    const mesh = new THREE.InstancedMesh(geo, mat, this.sledTrackCapacity);
    mesh.name = 'SledRunnerTracksInstanced';
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    mesh.visible = false;

    const dummy = this.tmpDummy;
    dummy.position.set(0, -100, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();

    for (let i = 0; i < this.sledTrackCapacity; i++) {
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, this.tmpColdFpColor);
      alphaArray[i] = 0;
      this.sledTrackSlots.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        facing: 0,
        age: 0,
        maxAge: 26,
        baseAlpha: 0.84,
      });
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    alphaAttr.needsUpdate = true;

    return { mesh, alphaAttr };
  }

  /**
   * Unified 72-slot billboarded InstancedMesh pool for BOTH:
   * - Melted perimeter rim steam wisps (slots 0..19)
   * - Rising warm-air white mist/steam puffs when player exits the warm bunker (slots 20..71)
   * Total: 1 draw call, zero runtime allocations!
   */
  private buildUnifiedSteamPool(): {
    mesh: THREE.InstancedMesh;
    metaAttr: THREE.InstancedBufferAttribute;
  } {
    const tex = this.trackTex(createSoftPuffTexture());
    const geo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    const metaArray = new Float32Array(this.steamCapacity * 2); // (alpha, roll)
    const metaAttr = new THREE.InstancedBufferAttribute(metaArray, 2);
    metaAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSteamMeta', metaAttr);

    const mat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uMap: { value: tex },
        },
        vertexShader: /* glsl */ `
          attribute vec2 aSteamMeta;
          varying vec2 vUv;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vUv = uv;
            vAlpha = aSteamMeta.x;
            #ifdef USE_INSTANCING_COLOR
              vColor = instanceColor;
            #else
              vColor = vec3(1.0);
            #endif
            vec4 worldCenter = modelMatrix * vec4(instanceMatrix[3].xyz, 1.0);
            vec4 mvCenter = viewMatrix * worldCenter;
            float sx = length(instanceMatrix[0].xyz);
            float sy = length(instanceMatrix[1].xyz);
            float c = cos(aSteamMeta.y);
            float s = sin(aSteamMeta.y);
            vec2 corner = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
            mvCenter.xy += corner * vec2(sx, sy);
            gl_Position = projectionMatrix * mvCenter;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uMap;
          varying vec2 vUv;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            if (vAlpha < 0.005) discard;
            vec4 tex = texture2D(uMap, vUv);
            float a = tex.a * vAlpha;
            if (a < 0.005) discard;
            gl_FragColor = vec4(vColor * tex.rgb, a);
          }
        `,
      }),
    );

    const mesh = new THREE.InstancedMesh(geo, mat, this.steamCapacity);
    mesh.name = 'UnifiedSteamPool';
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;

    const dummy = this.tmpDummy;
    dummy.position.set(0, -100, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();

    for (let i = 0; i < this.steamCapacity; i++) {
      const isRim = i < this.rimSteamCount;
      const isBrazierShimmer = !isRim && i < this.exitSteamStart;
      const brazierIndex = isBrazierShimmer ? Math.floor((i - this.rimSteamCount) / 2) : undefined;
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(
        i,
        isRim
          ? this.tmpRimSteamColor
          : isBrazierShimmer
            ? this.tmpBrazierShimmerColor
            : this.tmpExitSteamColor,
      );
      metaArray[i * 2] = 0;
      metaArray[i * 2 + 1] = (i * 0.71) % (Math.PI * 2);

      this.steamSlots.push({
        active: isRim || isBrazierShimmer,
        isRim,
        isBrazierShimmer,
        brazierIndex,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 1.5,
        baseScale: 0.6,
        maxScale: 1.8,
        roll: (i * 0.71) % (Math.PI * 2),
        rollSpeed: (i % 2 === 0 ? 1 : -1) * 0.45,
        baseAlpha: 0.25,
        angle: isRim ? (i / this.rimSteamCount) * Math.PI * 2 : 0,
        phase: isRim
          ? (i * 0.37) % 1
          : isBrazierShimmer
            ? ((i - this.rimSteamCount) * 0.5 + (brazierIndex ?? 0) * 0.23) % 1
            : 0,
        speed: isBrazierShimmer ? 0.38 + (i % 2) * 0.09 : 0.16 + (i % 4) * 0.035,
        radialOffset: ((i % 3) - 1) * 0.38,
      });
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    metaAttr.needsUpdate = true;

    return { mesh, metaAttr };
  }

  /**
   * Pre-allocated 40-slot InstancedMesh pool for flying resource pickup cubes (0-1 draw call).
   */
  private buildPickupPool(): THREE.InstancedMesh {
    const geo = this.trackGeo(new THREE.BoxGeometry(0.32, 0.32, 0.32));
    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x222222,
        emissiveIntensity: 0.62,
        roughness: 0.3,
        metalness: 0.16,
      }),
    );
    const mesh = new THREE.InstancedMesh(geo, mat, this.pickupCapacity);
    mesh.name = 'FlyingPickupsInstanced';
    mesh.castShadow = true;
    mesh.frustumCulled = false;

    const dummy = this.tmpDummy;
    dummy.position.set(0, -100, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
    this.tmpColor.setHex(0xffffff);

    for (let i = 0; i < this.pickupCapacity; i++) {
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, this.tmpColor);
      this.pickupSlots.push({
        active: false,
        age: 0,
        duration: 0.56,
        startX: 0,
        startY: 1,
        startZ: 0,
        arcHeight: 2.45,
        rotX: 0,
        rotY: 0,
        spinX: 6,
        spinY: 8,
        colorHex: 0xffffff,
        toSled: false,
      });
    }
    mesh.count = 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return mesh;
  }

  /**
   * Pre-allocated 64-slot InstancedMesh pool for chop/harvest burst chips (0-1 draw call).
   */
  private buildChopChipPool(): THREE.InstancedMesh {
    const geo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.11, 0.18));
    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.58,
        metalness: 0.12,
      }),
    );
    const mesh = new THREE.InstancedMesh(geo, mat, this.chopChipCapacity);
    mesh.name = 'ChopChipsInstanced';
    mesh.frustumCulled = false;

    const dummy = this.tmpDummy;
    dummy.position.set(0, -100, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
    this.tmpColor.setHex(0xffffff);

    for (let i = 0; i < this.chopChipCapacity; i++) {
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, this.tmpColor);
      this.chopChipSlots.push({
        active: false,
        age: 0,
        maxAge: 0.65,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rotX: 0,
        rotY: 0,
        spinX: 0,
        spinY: 0,
        baseScale: 1,
        colorHex: 0xffffff,
      });
    }
    mesh.count = 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return mesh;
  }

  /**
   * Public zero-leak reset helper for run restarts (preserves all pre-allocated pooled meshes).
   */
  public reset(): void {
    this.resetDynamicPools();
    this.lastStateElapsed = -1;
  }

  private resetDynamicPools(): void {
    const dummy = this.tmpDummy;
    dummy.position.set(0, -100, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();

    const fpArr = this.footprintAlphas.array as Float32Array;
    const fpWarmArr = this.footprintWarmths.array as Float32Array;
    for (let i = 0; i < this.footprintCapacity; i++) {
      const fp = this.footprintSlots[i];
      fp.active = false;
      fp.warm = false;
      fp.initialWarmth = 0;
      fp.warmth = 0;
      fp.warmAge = 0;
      fp.coldFactor = 0;
      fpArr[i] = 0;
      fpWarmArr[i] = 0;
      this.footprintMesh.setMatrixAt(i, dummy.matrix);
      this.footprintMesh.setColorAt(i, this.tmpFootprintColdColor);
    }
    this.footprintCursor = 0;
    this.footprintsDirty = false;
    this.hasLastDogPaw = false;
    this.cloudOffsetX = 0;
    this.cloudOffsetZ = 0;
    this.footprintMesh.instanceMatrix.needsUpdate = true;
    if (this.footprintMesh.instanceColor) {
      this.footprintMesh.instanceColor.needsUpdate = true;
    }
    this.footprintAlphas.needsUpdate = true;
    this.footprintWarmths.needsUpdate = true;

    const trackArr = this.sledTrackAlphas.array as Float32Array;
    for (let i = 0; i < this.sledTrackCapacity; i++) {
      this.sledTrackSlots[i].active = false;
      trackArr[i] = 0;
      this.sledTrackMesh.setMatrixAt(i, dummy.matrix);
    }
    this.sledTrackCursor = 0;
    this.sledTracksDirty = false;
    this.hasLastSledTrack = false;
    this.sledTrackMesh.visible = false;
    this.sledTrackMesh.instanceMatrix.needsUpdate = true;
    this.sledTrackAlphas.needsUpdate = true;

    for (const visual of this.landmarks.values()) {
      visual.recoilTimer = 0;
      visual.pileGroup.position.set(0, 0, 0);
    }

    const steamArr = this.steamMetaAttr.array as Float32Array;
    for (let i = this.rimSteamCount; i < this.steamCapacity; i++) {
      if (i >= this.exitSteamStart) {
        this.steamSlots[i].active = false;
      }
      steamArr[i * 2] = 0;
      this.steamMesh.setMatrixAt(i, dummy.matrix);
    }
    this.exitSteamCursor = this.exitSteamStart;
    this.steamMesh.instanceMatrix.needsUpdate = true;
    this.steamMetaAttr.needsUpdate = true;

    for (let i = 0; i < this.pickupCapacity; i++) {
      this.pickupSlots[i].active = false;
    }
    this.pickupMesh.count = 0;

    for (let i = 0; i < this.chopChipCapacity; i++) {
      this.chopChipSlots[i].active = false;
    }
    this.chopChipMesh.count = 0;

    for (let i = 0; i < 4; i++) {
      this.brazierMeltRadii[i] = 0;
      this.groundUniforms.uHeatSources.value[i + 1].z = 0;
      this.groundUniforms.uHeatSources.value[i + 1].w = 0;
    }
    for (let i = 0; i < 3; i++) {
      this.groundUniforms.uThermalWindows.value[i].z = 0;
    }

    this.distressRingMesh.count = 0;
    this.distressRingMesh.visible = false;
    this.distressPropMesh.count = 0;
    this.distressPropMesh.visible = false;
    this.distressBulbMesh.count = 0;
    this.distressBulbMesh.visible = false;
    this.distressSmokeMesh.count = 0;
    this.distressSmokeMesh.visible = false;
    for (const hb of this.distressHitboxes.values()) {
      hb.visible = false;
      hb.position.set(0, -200, 0);
      hb.scale.set(0, 0, 0);
    }

    this.wolfBodyMesh.count = 0;
    this.wolfBodyMesh.visible = false;
    this.wolfEyeMesh.count = 0;
    this.wolfEyeMesh.visible = false;
    this.wolfRingMesh.count = 0;
    this.wolfRingMesh.visible = false;
    for (const hb of this.wolfHitboxes.values()) {
      hb.visible = false;
      hb.position.set(0, -200, 0);
      hb.scale.set(0, 0, 0);
    }

    this.iceCrackMesh.count = 0;
    this.iceCrackMesh.visible = false;
    this.iceShardMesh.count = 0;
    this.iceShardMesh.visible = false;
    this.iceSteamMesh.count = 0;
    this.iceSteamMesh.visible = false;

    this.buriedCacheMoundMesh.count = 0;
    this.buriedCacheMoundMesh.visible = false;
    this.buriedCacheCrateMesh.count = 0;
    this.buriedCacheCrateMesh.visible = false;
    this.buriedCacheRingMesh.count = 0;
    this.buriedCacheRingMesh.visible = false;
    for (const hb of this.buriedCacheHitboxes.values()) {
      hb.visible = false;
      hb.position.set(0, -200, 0);
      hb.scale.set(0, 0, 0);
    }

    this.auroraIceTideBlend = 0;
    this.auroraReflectionPhase = 0;
    this.lastWeatherAuroraPhase = -1;
    this.lastAuroraIntensity = 0;
    this.lastPorchReflectionBase = 0;
    this.lastFissureReflectionBase = 0;
    this.groundUniforms.uAuroraStrength.value = 0;
    this.groundUniforms.uAuroraGlow.value = 0;
    this.groundUniforms.uAuroraPhase.value = 0;
    this.groundUniforms.uAuroraReduced.value = this.reducedMotion ? 1.0 : 0.0;
    this.iceCrackUniforms.uAuroraGlow.value = 0;
    this.iceCrackUniforms.uAuroraPhase.value = 0;
    this.iceCrackUniforms.uAuroraReduced.value = this.reducedMotion ? 1.0 : 0.0;
    this.prevInsideBunker = false;
    this.heroWarmCarrySec = 0;
    this.warmExitDuration = 0;
    this.warmExitSteamTimer = 0;
  }

  /**
   * v3.0 Pooled Distress Signal & Rescue Beacons (0-4 draw calls when active, 0 when inactive).
   * Renders pulsing orange SOS ground ring, upright flare canister + snow bivouac/pack props,
   * flashing red-orange strobe bulb, and 28-puff rising orange signal smoke column.
   */
  private buildDistressBeaconPools(): {
    ringMesh: THREE.InstancedMesh;
    propMesh: THREE.InstancedMesh;
    bulbMesh: THREE.InstancedMesh;
    smokeMesh: THREE.InstancedMesh;
    smokeMetaAttr: THREE.InstancedBufferAttribute;
  } {
    const cap = Math.max(1, this.distressCapacity);
    const dummy = this.tmpDummy;
    dummy.position.set(0, -100, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();

    // 1. Pulsing bright orange ground SOS beacon ring (1 draw call when active)
    const ringGeo = this.trackGeo(new THREE.PlaneGeometry(5.8, 5.8));
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide,
        uniforms: this.distressRingUniforms,
        vertexShader: /* glsl */ `
          varying vec2 vLocal;
          void main() {
            vLocal = uv * 2.0 - 1.0;
            vec4 wPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * viewMatrix * wPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          varying vec2 vLocal;
          void main() {
            float r = length(vLocal);
            if (r > 1.0) discard;
            float angle = atan(vLocal.y, vLocal.x);

            // Crisp outer beacon ring + rotating dashed tactical inner arc
            float outerRing = exp(-pow((r - 0.84) / 0.045, 2.0));
            float dash = smoothstep(-0.1, 0.15, sin(angle * 8.0 + uTime * 2.4));
            float innerArc = exp(-pow((r - 0.56) / 0.032, 2.0)) * dash;

            // Expanding SOS pulse wave sweeping outward
            float waveR = fract(uTime * 0.65);
            float wave = exp(-pow((r - waveR) / 0.06, 2.0)) * (1.0 - waveR);

            // Soft warm core halo
            float coreGlow = (1.0 - smoothstep(0.0, 0.42, r)) * (0.22 + 0.14 * sin(uTime * 6.5));

            float pulse = 0.72 + 0.28 * sin(uTime * 5.2);
            float intensity = outerRing * 0.92 * pulse + innerArc * 0.65 + wave * 0.95 + coreGlow;
            if (intensity < 0.02) discard;

            vec3 col = mix(vec3(1.0, 0.34, 0.04), vec3(1.0, 0.76, 0.24), clamp(outerRing + wave * 0.7, 0.0, 1.0));
            gl_FragColor = vec4(col * intensity, clamp(intensity * 0.88, 0.0, 0.95));
          }
        `,
      }),
    );
    const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, cap);
    ringMesh.name = 'DistressSOSRings';
    ringMesh.frustumCulled = false;
    ringMesh.renderOrder = 4;
    for (let i = 0; i < cap; i++) ringMesh.setMatrixAt(i, dummy.matrix);
    ringMesh.count = 0;
    ringMesh.visible = false;
    ringMesh.instanceMatrix.needsUpdate = true;

    // 2. Distress camp props + upright flare canister (6 boxes per site, 1 draw call when active)
    const propGeo = this.trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const propMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.74, metalness: 0.18 }),
    );
    const propMesh = new THREE.InstancedMesh(propGeo, propMat, cap * 6);
    propMesh.name = 'DistressCampProps';
    propMesh.castShadow = true;
    propMesh.receiveShadow = true;
    propMesh.frustumCulled = false;
    this.tmpColor.setHex(0xffffff);
    for (let i = 0; i < cap * 6; i++) {
      propMesh.setMatrixAt(i, dummy.matrix);
      propMesh.setColorAt(i, this.tmpColor);
    }
    propMesh.count = 0;
    propMesh.visible = false;
    propMesh.instanceMatrix.needsUpdate = true;
    if (propMesh.instanceColor) propMesh.instanceColor.needsUpdate = true;

    // 3. Glowing red-orange strobe bulb atop flare canister (1 draw call when active)
    const bulbGeo = this.trackGeo(new THREE.SphereGeometry(0.16, 10, 8));
    const bulbMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const bulbMesh = new THREE.InstancedMesh(bulbGeo, bulbMat, cap);
    bulbMesh.name = 'DistressStrobeBulbs';
    bulbMesh.frustumCulled = false;
    bulbMesh.renderOrder = 6;
    for (let i = 0; i < cap; i++) {
      bulbMesh.setMatrixAt(i, dummy.matrix);
      bulbMesh.setColorAt(i, this.tmpDistressSmokeBase);
    }
    bulbMesh.count = 0;
    bulbMesh.visible = false;
    bulbMesh.instanceMatrix.needsUpdate = true;
    if (bulbMesh.instanceColor) bulbMesh.instanceColor.needsUpdate = true;

    // 4. Pooled rising orange signal smoke column (28 smoke puffs + 2 flare tip strobe halos = 30 slots, 1 draw call)
    const totalSmokeSlots = cap * (this.distressSmokePuffsPerSite + 1);
    const smokeTex = this.trackTex(createSoftPuffTexture());
    const smokeGeo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    const smokeMetaArr = new Float32Array(totalSmokeSlots * 2);
    const smokeMetaAttr = new THREE.InstancedBufferAttribute(smokeMetaArr, 2);
    smokeMetaAttr.setUsage(THREE.DynamicDrawUsage);
    smokeGeo.setAttribute('aDistressMeta', smokeMetaAttr);

    const smokeMat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uMap: { value: smokeTex },
        },
        vertexShader: /* glsl */ `
          attribute vec2 aDistressMeta;
          varying vec2 vUv;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vUv = uv;
            vAlpha = aDistressMeta.x;
            #ifdef USE_INSTANCING_COLOR
              vColor = instanceColor;
            #else
              vColor = vec3(1.0, 0.45, 0.1);
            #endif
            vec4 worldCenter = modelMatrix * vec4(instanceMatrix[3].xyz, 1.0);
            vec4 mvCenter = viewMatrix * worldCenter;
            float sx = length(instanceMatrix[0].xyz);
            float sy = length(instanceMatrix[1].xyz);
            float c = cos(aDistressMeta.y);
            float s = sin(aDistressMeta.y);
            vec2 corner = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
            mvCenter.xy += corner * vec2(sx, sy);
            gl_Position = projectionMatrix * mvCenter;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uMap;
          varying vec2 vUv;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            if (vAlpha < 0.005) discard;
            vec4 tex = texture2D(uMap, vUv);
            float a = tex.a * vAlpha;
            if (a < 0.005) discard;
            gl_FragColor = vec4(vColor * tex.rgb, a);
          }
        `,
      }),
    );

    const smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, totalSmokeSlots);
    smokeMesh.name = 'DistressSignalSmoke';
    smokeMesh.frustumCulled = false;
    smokeMesh.renderOrder = 7;

    for (let s = 0; s < cap; s++) {
      for (let p = 0; p < this.distressSmokePuffsPerSite; p++) {
        this.distressSmokeSlots.push({
          siteIndex: s,
          phase: p / this.distressSmokePuffsPerSite,
          speed: 0.24 + (p % 4) * 0.025,
          swirlPhase: s * 3.1 + p * 1.17,
          swirlAmp: 0.16 + (p % 3) * 0.07,
          baseScale: 0.52 + (p % 3) * 0.1,
          maxScale: 2.35 + (p % 4) * 0.28,
          roll: (p * 0.93) % (Math.PI * 2),
          rollSpeed: (p % 2 === 0 ? 1 : -1) * 0.42,
        });
      }
    }
    for (let i = 0; i < totalSmokeSlots; i++) {
      smokeMesh.setMatrixAt(i, dummy.matrix);
      smokeMesh.setColorAt(i, this.tmpDistressSmokeBase);
      smokeMetaArr[i * 2] = 0;
      smokeMetaArr[i * 2 + 1] = 0;
    }
    smokeMesh.count = 0;
    smokeMesh.visible = false;
    smokeMesh.instanceMatrix.needsUpdate = true;
    if (smokeMesh.instanceColor) smokeMesh.instanceColor.needsUpdate = true;
    smokeMetaAttr.needsUpdate = true;

    // 5. Interactable raycast hitboxes (0 draw calls, hidden off-world while inactive)
    const hitGeo = this.trackGeo(new THREE.CylinderGeometry(2.2, 2.2, 2.6, 10));
    const hitMat = this.trackMat(new THREE.MeshBasicMaterial({ visible: false }));
    for (let i = 0; i < RESCUABLE_SURVIVOR_BLUEPRINTS.length; i++) {
      const bp = RESCUABLE_SURVIVOR_BLUEPRINTS[i];
      const hitbox = new THREE.Mesh(hitGeo, hitMat);
      hitbox.name = `Hitbox_${bp.distressId}`;
      hitbox.position.set(0, -200, 0);
      hitbox.scale.set(0, 0, 0);
      hitbox.visible = false;
      const hit: InteractableHit = {
        kind: 'distress',
        id: bp.distressId,
        x: bp.spawnX,
        z: bp.spawnZ,
      };
      hitbox.userData.interactable = hit;
      this.root.add(hitbox);
      this.interactables.push(hitbox);
      this.distressHitboxes.set(bp.distressId, hitbox);
    }

    return { ringMesh, propMesh, bulbMesh, smokeMesh, smokeMetaAttr };
  }

  /**
   * v3.0 Pooled 3D Frost Wolves Pack (3 articulated wolves, 0-3 draw calls when active, 0 when inactive).
   */
  private buildWolfPackPools(): {
    bodyMesh: THREE.InstancedMesh;
    eyeMesh: THREE.InstancedMesh;
    ringMesh: THREE.InstancedMesh;
    ringAttr: THREE.InstancedBufferAttribute;
  } {
    const cap = Math.max(1, this.wolfCapacity);
    const dummy = this.tmpDummy;
    dummy.position.set(0, -100, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();

    // 1. Batched articulated wolf body parts (11 boxes x 3 wolves = 33 instances, 1 draw call)
    const bodyGeo = this.trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const bodyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.78,
        metalness: 0.08,
      }),
    );
    const bodyMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, cap * this.wolfPartsPerWolf);
    bodyMesh.name = 'FrostWolvesBody';
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    bodyMesh.frustumCulled = false;
    this.tmpColor.setHex(0x475569);
    for (let i = 0; i < cap * this.wolfPartsPerWolf; i++) {
      bodyMesh.setMatrixAt(i, dummy.matrix);
      bodyMesh.setColorAt(i, this.tmpColor);
    }
    bodyMesh.count = 0;
    bodyMesh.visible = false;
    bodyMesh.instanceMatrix.needsUpdate = true;
    if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;

    // 2. Eerie glowing neon-green wolf eyes (2 eyes x 3 wolves = 6 instances, 1 draw call)
    const eyeGeo = this.trackGeo(new THREE.BoxGeometry(0.085, 0.065, 0.07));
    const eyeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4ade80,
        emissive: 0x4ade80,
        emissiveIntensity: 3.2,
        roughness: 0.15,
        metalness: 0.0,
      }),
    );
    const eyeMesh = new THREE.InstancedMesh(eyeGeo, eyeMat, cap * 2);
    eyeMesh.name = 'FrostWolvesEyes';
    eyeMesh.frustumCulled = false;
    for (let i = 0; i < cap * 2; i++) eyeMesh.setMatrixAt(i, dummy.matrix);
    eyeMesh.count = 0;
    eyeMesh.visible = false;
    eyeMesh.instanceMatrix.needsUpdate = true;

    // 3. Pooled ground telegraph warning rings (turns pulsing ice-blue -> crimson red by alertLevel, 1 draw call)
    const ringGeo = this.trackGeo(new THREE.PlaneGeometry(4.0, 4.0));
    ringGeo.rotateX(-Math.PI / 2);
    const ringData = new Float32Array(cap * 2); // (alertLevel, alpha)
    const ringAttr = new THREE.InstancedBufferAttribute(ringData, 2);
    ringAttr.setUsage(THREE.DynamicDrawUsage);
    ringGeo.setAttribute('aWolfRing', ringAttr);

    const ringMat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: this.wolfRingUniforms,
        vertexShader: /* glsl */ `
          attribute vec2 aWolfRing;
          varying vec2 vLocal;
          varying vec2 vRingMeta;
          void main() {
            vLocal = uv * 2.0 - 1.0;
            vRingMeta = aWolfRing;
            vec4 wPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * viewMatrix * wPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          varying vec2 vLocal;
          varying vec2 vRingMeta;
          void main() {
            float alphaIn = vRingMeta.y;
            if (alphaIn < 0.01) discard;
            float r = length(vLocal);
            if (r > 1.0) discard;

            float alert = clamp(vRingMeta.x, 0.0, 1.0);
            float angle = atan(vLocal.y, vLocal.x);
            float pulseRate = mix(3.2, 9.5, alert);
            float pulse = 0.65 + 0.35 * sin(uTime * pulseRate);

            // Sharp outer telegraph ring + rotating threat notches + inner danger halo
            float outer = exp(-pow((r - 0.86) / 0.055, 2.0));
            float ticks = smoothstep(0.15, 0.45, sin(angle * 6.0 - uTime * (1.8 + alert * 3.5)));
            float midArc = exp(-pow((r - 0.62) / 0.04, 2.0)) * ticks;
            float innerFill = (1.0 - smoothstep(0.15, 0.84, r)) * (0.14 + alert * 0.22);

            vec3 iceBlue = vec3(0.22, 0.76, 0.99);
            vec3 crimson = vec3(0.98, 0.14, 0.20);
            vec3 col = mix(iceBlue, crimson, smoothstep(0.22, 0.82, alert));
            col *= (1.05 + alert * 0.35);

            float a = (outer * 0.92 + midArc * 0.58 + innerFill) * pulse * alphaIn;
            if (a < 0.015) discard;
            gl_FragColor = vec4(col, clamp(a, 0.0, 0.92));
          }
        `,
      }),
    );

    const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, cap);
    ringMesh.name = 'FrostWolvesTelegraphRings';
    ringMesh.frustumCulled = false;
    ringMesh.renderOrder = 4;
    for (let i = 0; i < cap; i++) ringMesh.setMatrixAt(i, dummy.matrix);
    ringMesh.count = 0;
    ringMesh.visible = false;
    ringMesh.instanceMatrix.needsUpdate = true;
    ringAttr.needsUpdate = true;

    // 4. Wolf interactable hitboxes (0 draw calls, updated to active wolf world positions)
    const hitGeo = this.trackGeo(new THREE.CylinderGeometry(1.45, 1.45, 1.8, 10));
    const hitMat = this.trackMat(new THREE.MeshBasicMaterial({ visible: false }));
    for (let i = 0; i < WOLF_BLUEPRINTS.length; i++) {
      const bp = WOLF_BLUEPRINTS[i];
      const hitbox = new THREE.Mesh(hitGeo, hitMat);
      hitbox.name = `Hitbox_${bp.id}`;
      hitbox.position.set(0, -200, 0);
      hitbox.scale.set(0, 0, 0);
      hitbox.visible = false;
      const hit: InteractableHit = {
        kind: 'wolf',
        id: bp.id,
        x: bp.homeX,
        z: bp.homeZ,
      };
      hitbox.userData.interactable = hit;
      this.root.add(hitbox);
      this.interactables.push(hitbox);
      this.wolfHitboxes.set(bp.id, hitbox);
    }

    return { bodyMesh, eyeMesh, ringMesh, ringAttr };
  }

  /**
   * v3.0 Pooled 3D Icequake Ground Fissures (4 cracks, 0-3 draw calls when active, 0 when inactive).
   * Renders jagged dark-abyssal glowing cyan-blue (0x38bdf8) trenches flush on ground +
   * fractured glacial rim crystals + rising frost steam shards.
   */
  private buildIcequakeFissurePools(): {
    crackMesh: THREE.InstancedMesh;
    crackMetaAttr: THREE.InstancedBufferAttribute;
    shardMesh: THREE.InstancedMesh;
    steamMesh: THREE.InstancedMesh;
    steamMetaAttr: THREE.InstancedBufferAttribute;
  } {
    const cap = Math.max(1, this.iceCrackCapacity);
    const dummy = this.tmpDummy;
    dummy.position.set(0, -100, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();

    // 1. Jagged dark-abyssal glowing cyan-blue ice fissures (1 draw call when active)
    const crackGeo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    crackGeo.rotateX(-Math.PI / 2);
    const crackMetaArr = new Float32Array(cap * 2); // (intensity, seed)
    const crackMetaAttr = new THREE.InstancedBufferAttribute(crackMetaArr, 2);
    crackMetaAttr.setUsage(THREE.DynamicDrawUsage);
    crackGeo.setAttribute('aCrackMeta', crackMetaAttr);

    const crackMat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
        uniforms: this.iceCrackUniforms,
        vertexShader: /* glsl */ `
          attribute vec2 aCrackMeta;
          varying vec2 vUv;
          varying vec2 vMeta;
          varying vec3 vWorldPos;
          void main() {
            vUv = uv;
            vMeta = aCrackMeta;
            vec4 wPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vWorldPos = wPos.xyz;
            gl_Position = projectionMatrix * viewMatrix * wPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uAuroraGlow;
          uniform float uAuroraPhase;
          uniform float uAuroraReduced;
          varying vec2 vUv;
          varying vec2 vMeta;
          varying vec3 vWorldPos;

          float icZig(float x, float seed) {
            float z1 = abs(fract(x * 3.5 + seed * 0.71) - 0.5) - 0.25;
            float z2 = abs(fract(x * 8.0 + seed * 1.93) - 0.5) - 0.25;
            float z3 = abs(fract(x * 17.0 - seed * 2.41) - 0.5) - 0.25;
            return z1 * 0.34 + z2 * 0.16 + z3 * 0.06;
          }

          void main() {
            float intensity = clamp(vMeta.x, 0.0, 1.0);
            if (intensity < 0.01) discard;
            float seed = vMeta.y;

            // Taper cleanly to razor-sharp tips at both ends of fissure
            float endTaper = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265);
            float widthEnv = pow(max(0.0, endTaper), 0.72) * (0.28 + intensity * 0.72);
            if (widthEnv < 0.01) discard;

            // Main jagged tectonic centerline
            float centerY = 0.5 + icZig(vUv.x, seed) * 0.52;
            float dMain = abs(vUv.y - centerY) / max(0.02, widthEnv);

            // Two angular branching offshoot cracks
            float b1T = clamp((vUv.x - 0.28) * 3.8, 0.0, 1.0);
            float b1Mask = step(0.28, vUv.x) * (1.0 - smoothstep(0.46, 0.58, vUv.x));
            float b1Y = centerY + b1T * 0.26 + icZig(vUv.x * 1.4, seed + 2.3) * 0.12;
            float dB1 = b1Mask > 0.01 ? abs(vUv.y - b1Y) / max(0.02, (0.22 * b1Mask * intensity)) : 9.0;

            float b2T = clamp((0.74 - vUv.x) * 3.8, 0.0, 1.0);
            float b2Mask = step(0.46, vUv.x) * step(vUv.x, 0.74) * (1.0 - smoothstep(0.46, 0.54, 1.0 - vUv.x));
            float b2Y = centerY - b2T * 0.24 - icZig(vUv.x * 1.6, seed + 4.7) * 0.11;
            float dB2 = b2Mask > 0.01 ? abs(vUv.y - b2Y) / max(0.02, (0.20 * b2Mask * intensity)) : 9.0;

            float d = min(dMain, min(dB1, dB2));

            // Abyssal core, glowing 0x38bdf8 cyan inner chasm wall, fractured ice-white outer rim
            float abyssMask = 1.0 - smoothstep(0.06, 0.14, d);
            float cyanWall = smoothstep(0.08, 0.16, d) * (1.0 - smoothstep(0.20, 0.34, d));
            float frostLip = smoothstep(0.22, 0.30, d) * (1.0 - smoothstep(0.36, 0.48, d));

            float reduced = clamp(uAuroraReduced, 0.0, 1.0);
            float pulseAmp = mix(0.22, 0.08, reduced);
            float pulse = (1.0 - pulseAmp) + pulseAmp * sin(uAuroraPhase * 5.2 + vUv.x * 14.0 + seed * 3.0);
            vec3 abyssCol = vec3(0.012, 0.045, 0.095);
            vec3 cyanGlow = vec3(0.22, 0.74, 0.97) * (1.45 + 0.45 * pulse);
            vec3 iceRim = vec3(0.84, 0.96, 1.0);

            vec3 col = abyssCol * abyssMask + cyanGlow * cyanWall + iceRim * frostLip * 0.78;
            // Inner fissure shimmer inside abyss
            col += vec3(0.14, 0.58, 0.88) * abyssMask * (0.25 + 0.3 * pulse) * (1.0 - smoothstep(0.0, 0.09, d));

            // v14.0 Animated emerald-cyan (#38f2c8) -> arctic-violet (#8b5cf6) aurora specular bands on ice rims & glacial crevices
            if (uAuroraGlow > 0.004) {
              vec3 viewDir = normalize(cameraPosition - vWorldPos);
              float rimSign = vUv.y >= centerY ? 1.0 : -1.0;
              float facetTilt = (cyanWall * 0.42 + frostLip * 0.62) * rimSign;
              float microFacet = sin(vUv.x * 38.0 + seed * 5.1) * 0.24;
              vec3 iceN = normalize(vec3(microFacet, 1.0, facetTilt));
              float iceFresnel = pow(1.0 - clamp(dot(iceN, viewDir), 0.0, 1.0), 1.85);

              float bandCoord = vWorldPos.x * 0.34 + vWorldPos.z * 0.28 + vUv.x * 3.8 + seed * 1.4;
              float auWaveA = sin(bandCoord * 1.45 + uAuroraPhase * 0.92);
              float auWaveB = cos(bandCoord * 2.35 - vUv.y * 4.2 - uAuroraPhase * 0.68);
              float specBand = smoothstep(-0.18, 0.92, auWaveA * 0.60 + auWaveB * 0.40);
              float shimmerRaw = 0.5 + 0.5 * sin(bandCoord * 3.1 + uAuroraPhase * 1.75);
              float shimmer = mix(shimmerRaw, 0.52 + (shimmerRaw - 0.5) * 0.34, reduced);

              vec3 auEmerald = vec3(0.220, 0.949, 0.784);      // #38f2c8
              vec3 auViolet = vec3(0.545, 0.361, 0.965);       // #8b5cf6
              vec3 auCol = mix(auEmerald, auViolet, smoothstep(0.15, 0.85, shimmer * 0.55 + (0.5 + 0.5 * auWaveB) * 0.45));

              float reducedPeak = mix(1.0, 0.78, reduced);
              float rimSpec = (frostLip * 1.18 + cyanWall * 0.84) * (0.45 + 0.85 * iceFresnel) * (0.35 + 0.85 * specBand);
              float creviceCaustic = abyssMask * (0.28 + 0.54 * specBand) * (0.45 + 0.55 * shimmer);
              col += auCol * (rimSpec * 0.90 + creviceCaustic * 0.54) * uAuroraGlow * reducedPeak;
            }

            float alpha = clamp((abyssMask * 0.96 + cyanWall * 0.92 + frostLip * 0.58) * smoothstep(0.01, 0.22, intensity), 0.0, 0.96);
            if (alpha < 0.015) discard;
            gl_FragColor = vec4(col, alpha);
          }
        `,
      }),
    );

    const crackMesh = new THREE.InstancedMesh(crackGeo, crackMat, cap);
    crackMesh.name = 'IcequakeFissures';
    crackMesh.frustumCulled = false;
    crackMesh.renderOrder = 3;
    for (let i = 0; i < cap; i++) crackMesh.setMatrixAt(i, dummy.matrix);
    crackMesh.count = 0;
    crackMesh.visible = false;
    crackMesh.instanceMatrix.needsUpdate = true;
    crackMetaAttr.needsUpdate = true;

    // 2. Jagged glacial crystal shards erupting along crack rims (6 per crack = 24 instances, 1 draw call, +0 aurora DC)
    const shardGeo = this.trackGeo(new THREE.OctahedronGeometry(0.24, 0));
    const shardMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xdff6ff,
        emissive: 0x38bdf8,
        emissiveIntensity: 1.45,
        roughness: 0.22,
        metalness: 0.14,
      }),
    );
    const crackUniforms = this.iceCrackUniforms;
    shardMat.customProgramCacheKey = () => 'frostfall-ice-shard-aurora-v14';
    shardMat.onBeforeCompile = (shader) => {
      shader.uniforms.uAuroraGlow = crackUniforms.uAuroraGlow;
      shader.uniforms.uAuroraPhase = crackUniforms.uAuroraPhase;
      shader.uniforms.uAuroraReduced = crackUniforms.uAuroraReduced;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying vec3 vIceShardWorldPos;
          varying vec3 vIceShardWorldNormal;
          `,
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `
          #include <worldpos_vertex>
          vec4 ffShardPos = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            ffShardPos = instanceMatrix * ffShardPos;
          #endif
          ffShardPos = modelMatrix * ffShardPos;
          vIceShardWorldPos = ffShardPos.xyz;
          vec3 ffShardN = objectNormal;
          #ifdef USE_INSTANCING
            ffShardN = mat3( instanceMatrix ) * ffShardN;
          #endif
          vIceShardWorldNormal = normalize( mat3( modelMatrix ) * ffShardN );
          `,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uAuroraGlow;
          uniform float uAuroraPhase;
          uniform float uAuroraReduced;
          varying vec3 vIceShardWorldPos;
          varying vec3 vIceShardWorldNormal;
          `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `
          #include <emissivemap_fragment>
          if (uAuroraGlow > 0.004) {
            float ffShRed = clamp(uAuroraReduced, 0.0, 1.0);
            vec3 ffShView = normalize(cameraPosition - vIceShardWorldPos);
            vec3 ffShN = normalize(vIceShardWorldNormal);
            float ffShFresnel = pow(1.0 - clamp(abs(dot(ffShN, ffShView)), 0.0, 1.0), 1.9);
            float ffShWave = 0.5 + 0.5 * sin(vIceShardWorldPos.x * 0.72 + vIceShardWorldPos.z * 0.58 + vIceShardWorldPos.y * 2.4 + uAuroraPhase * 1.15);
            float ffShBand = mix(ffShWave, 0.52 + (ffShWave - 0.5) * 0.35, ffShRed);
            vec3 ffShCol = mix(vec3(0.220, 0.949, 0.784), vec3(0.545, 0.361, 0.965), ffShBand);
            float ffShPeak = mix(1.0, 0.78, ffShRed);
            totalEmissiveRadiance += ffShCol * (0.28 + 0.92 * ffShFresnel) * (0.42 + 0.58 * ffShBand) * uAuroraGlow * 0.72 * ffShPeak;
          }
          `,
        );
    };
    const shardMesh = new THREE.InstancedMesh(shardGeo, shardMat, cap * 6);
    shardMesh.name = 'IcequakeCrystalShards';
    shardMesh.frustumCulled = false;
    for (let i = 0; i < cap * 6; i++) shardMesh.setMatrixAt(i, dummy.matrix);
    shardMesh.count = 0;
    shardMesh.visible = false;
    shardMesh.instanceMatrix.needsUpdate = true;

    // 3. Rising frost steam shards billowing out of fissures (8 per crack = 32 instances, 1 draw call)
    const totalSteam = cap * this.iceSteamPerCrack;
    const steamTex = this.trackTex(createSoftPuffTexture());
    const steamGeo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    const steamMetaArr = new Float32Array(totalSteam * 2);
    const steamMetaAttr = new THREE.InstancedBufferAttribute(steamMetaArr, 2);
    steamMetaAttr.setUsage(THREE.DynamicDrawUsage);
    steamGeo.setAttribute('aIceSteam', steamMetaAttr);

    const steamMat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uMap: { value: steamTex },
        },
        vertexShader: /* glsl */ `
          attribute vec2 aIceSteam;
          varying vec2 vUv;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vUv = uv;
            vAlpha = aIceSteam.x;
            #ifdef USE_INSTANCING_COLOR
              vColor = instanceColor;
            #else
              vColor = vec3(0.49, 0.83, 0.99);
            #endif
            vec4 worldCenter = modelMatrix * vec4(instanceMatrix[3].xyz, 1.0);
            vec4 mvCenter = viewMatrix * worldCenter;
            float sx = length(instanceMatrix[0].xyz);
            float sy = length(instanceMatrix[1].xyz);
            float c = cos(aIceSteam.y);
            float s = sin(aIceSteam.y);
            vec2 corner = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
            mvCenter.xy += corner * vec2(sx, sy);
            gl_Position = projectionMatrix * mvCenter;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uMap;
          varying vec2 vUv;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            if (vAlpha < 0.005) discard;
            vec4 tex = texture2D(uMap, vUv);
            float a = tex.a * vAlpha;
            if (a < 0.005) discard;
            gl_FragColor = vec4(vColor * tex.rgb * a, a);
          }
        `,
      }),
    );

    const steamMesh = new THREE.InstancedMesh(steamGeo, steamMat, totalSteam);
    steamMesh.name = 'IcequakeFrostSteam';
    steamMesh.frustumCulled = false;
    steamMesh.renderOrder = 6;

    for (let c = 0; c < cap; c++) {
      for (let s = 0; s < this.iceSteamPerCrack; s++) {
        this.iceSteamSlots.push({
          crackIndex: c,
          alongT: -0.4 + (s / Math.max(1, this.iceSteamPerCrack - 1)) * 0.8,
          phase: (s / this.iceSteamPerCrack + c * 0.21) % 1,
          speed: 0.42 + (s % 3) * 0.09,
          lateralOffset: ((s % 3) - 1) * 0.16,
          baseScale: 0.45 + (s % 3) * 0.12,
          maxScale: 1.55 + (s % 4) * 0.24,
          roll: (s * 1.13 + c) % (Math.PI * 2),
          rollSpeed: (s % 2 === 0 ? 1 : -1) * 0.65,
        });
      }
    }
    for (let i = 0; i < totalSteam; i++) {
      steamMesh.setMatrixAt(i, dummy.matrix);
      steamMesh.setColorAt(i, this.tmpIceSteamCyan);
      steamMetaArr[i * 2] = 0;
      steamMetaArr[i * 2 + 1] = 0;
    }
    steamMesh.count = 0;
    steamMesh.visible = false;
    steamMesh.instanceMatrix.needsUpdate = true;
    if (steamMesh.instanceColor) steamMesh.instanceColor.needsUpdate = true;
    steamMetaAttr.needsUpdate = true;

    return { crackMesh, crackMetaAttr, shardMesh, steamMesh, steamMetaAttr };
  }

  /**
   * v8.0 Pooled 3D Buried Supply Caches (3 pre-allocated slots, <= +3 draw calls when active, 0 when all dug).
   * Renders sculpted snow mound domes, protruding tilted military metal supply crate corners,
   * and ground indicator rings (subtle pulsing ice-cyan while undiscovered -> bright glowing gold when discovered).
   */
  private buildBuriedCachePools(): {
    moundMesh: THREE.InstancedMesh;
    crateMesh: THREE.InstancedMesh;
    ringMesh: THREE.InstancedMesh;
    ringMetaAttr: THREE.InstancedBufferAttribute;
  } {
    const cap = Math.max(1, this.buriedCacheCapacity);
    const dummy = this.tmpDummy;
    dummy.position.set(0, -100, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();

    // 1. Sculpted snow mound dome (1 draw call)
    const moundGeo = this.trackGeo(
      new THREE.SphereGeometry(1.02, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.56),
    );
    const moundMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.86,
        metalness: 0.04,
      }),
    );
    const moundMesh = new THREE.InstancedMesh(moundGeo, moundMat, cap);
    moundMesh.name = 'BuriedCacheSnowMounds';
    moundMesh.castShadow = true;
    moundMesh.receiveShadow = true;
    moundMesh.frustumCulled = false;
    this.tmpColor.setHex(0xdceeff);
    for (let i = 0; i < cap; i++) {
      moundMesh.setMatrixAt(i, dummy.matrix);
      moundMesh.setColorAt(i, this.tmpColor);
    }
    moundMesh.count = 0;
    moundMesh.visible = false;
    moundMesh.instanceMatrix.needsUpdate = true;
    if (moundMesh.instanceColor) moundMesh.instanceColor.needsUpdate = true;

    // 2. Protruding tilted metal supply crate corner + dark steel rim + brass clasp (3 boxes/slot, 1 draw call)
    const crateGeo = this.trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const crateMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.48,
        metalness: 0.44,
      }),
    );
    const crateMesh = new THREE.InstancedMesh(crateGeo, crateMat, cap * 3);
    crateMesh.name = 'BuriedCacheCrateCorners';
    crateMesh.castShadow = true;
    crateMesh.receiveShadow = true;
    crateMesh.frustumCulled = false;
    this.tmpColor.setHex(0x4b5d52);
    for (let i = 0; i < cap * 3; i++) {
      crateMesh.setMatrixAt(i, dummy.matrix);
      crateMesh.setColorAt(i, this.tmpColor);
    }
    crateMesh.count = 0;
    crateMesh.visible = false;
    crateMesh.instanceMatrix.needsUpdate = true;
    if (crateMesh.instanceColor) crateMesh.instanceColor.needsUpdate = true;

    // 3. Pooled ground indicator ring: subtle ice-cyan while undiscovered -> glowing gold treasure ring when discovered (1 draw call)
    const ringGeo = this.trackGeo(new THREE.PlaneGeometry(4.2, 4.2));
    ringGeo.rotateX(-Math.PI / 2);
    const ringData = new Float32Array(cap * 3); // (discovered, pulsePhase, alpha)
    const ringMetaAttr = new THREE.InstancedBufferAttribute(ringData, 3);
    ringMetaAttr.setUsage(THREE.DynamicDrawUsage);
    ringGeo.setAttribute('aCacheRing', ringMetaAttr);

    const ringMat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide,
        uniforms: this.buriedCacheRingUniforms,
        vertexShader: /* glsl */ `
          attribute vec3 aCacheRing;
          varying vec2 vLocal;
          varying vec3 vRingMeta;
          void main() {
            vLocal = uv * 2.0 - 1.0;
            vRingMeta = aCacheRing;
            vec4 wPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * viewMatrix * wPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          varying vec2 vLocal;
          varying vec3 vRingMeta;
          void main() {
            float alphaIn = vRingMeta.z;
            if (alphaIn < 0.01) discard;
            float r = length(vLocal);
            if (r > 1.0) discard;

            float discovered = clamp(vRingMeta.x, 0.0, 1.0);
            float phase = vRingMeta.y;
            float angle = atan(vLocal.y, vLocal.x);

            // Undiscovered: subtle pulsing ice-cyan frost ring
            float cyanPulse = 0.62 + 0.38 * sin(uTime * 2.6 + phase);
            float cyanRim = exp(-pow((r - 0.72) / 0.055, 2.0));
            float cyanDash = 0.52 + 0.48 * sin(angle * 8.0 + uTime * 1.4 + phase);
            float cyanInner = (1.0 - smoothstep(0.18, 0.72, r)) * 0.10;
            float cyanAlpha = (cyanRim * cyanDash * 0.54 + cyanInner) * cyanPulse;

            // Discovered: bright glowing gold treasure ring with expanding ripple wave & compass ticks
            float goldPulse = 0.74 + 0.26 * sin(uTime * 5.8 + phase);
            float goldOuter = exp(-pow((r - 0.84) / 0.052, 2.0));
            float goldMid = exp(-pow((r - 0.58) / 0.036, 2.0)) * smoothstep(-0.15, 0.25, sin(angle * 10.0 - uTime * 3.0));
            float waveR = 0.22 + fract(uTime * 0.78 + phase * 0.16) * 0.76;
            float goldWave = exp(-pow((r - waveR) / 0.068, 2.0)) * (1.0 - smoothstep(0.68, 1.0, waveR));
            float goldCore = (1.0 - smoothstep(0.0, 0.56, r)) * (0.24 + 0.14 * sin(uTime * 6.5 + phase));
            float goldAlpha = (goldOuter * 1.02 + goldMid * 0.68 + goldWave * 0.96 + goldCore) * goldPulse;

            vec3 iceCyan = vec3(0.22, 0.82, 0.98);
            vec3 treasureGold = mix(vec3(0.98, 0.60, 0.06), vec3(1.0, 0.88, 0.34), clamp(goldOuter * 0.65 + goldWave * 0.7, 0.0, 1.0));

            vec3 col = mix(iceCyan, treasureGold, discovered);
            float a = mix(cyanAlpha, goldAlpha * 0.92, discovered) * alphaIn;
            if (a < 0.014) discard;
            gl_FragColor = vec4(col, clamp(a, 0.0, 0.92));
          }
        `,
      }),
    );

    const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, cap);
    ringMesh.name = 'BuriedCacheIndicatorRings';
    ringMesh.frustumCulled = false;
    ringMesh.renderOrder = 4;
    for (let i = 0; i < cap; i++) ringMesh.setMatrixAt(i, dummy.matrix);
    ringMesh.count = 0;
    ringMesh.visible = false;
    ringMesh.instanceMatrix.needsUpdate = true;
    ringMetaAttr.needsUpdate = true;

    // 4. Raycastable interactable hitboxes (0 draw calls, hidden off-world once dug)
    const hitGeo = this.trackGeo(new THREE.CylinderGeometry(1.85, 1.85, 1.65, 10));
    const hitMat = this.trackMat(new THREE.MeshBasicMaterial({ visible: false }));
    for (let i = 0; i < BURIED_CACHE_BLUEPRINTS.length; i++) {
      const bp = BURIED_CACHE_BLUEPRINTS[i];
      const hitbox = new THREE.Mesh(hitGeo, hitMat);
      hitbox.name = `Hitbox_${bp.id}`;
      hitbox.position.set(0, -200, 0);
      hitbox.scale.set(0, 0, 0);
      hitbox.visible = false;
      const hit: InteractableHit = {
        kind: 'buried_cache',
        id: bp.id,
        x: bp.x,
        z: bp.z,
      };
      hitbox.userData.interactable = hit;
      this.root.add(hitbox);
      this.interactables.push(hitbox);
      this.buriedCacheHitboxes.set(bp.id, hitbox);
    }

    return { moundMesh, crateMesh, ringMesh, ringMetaAttr };
  }

  private spawnExitSteamPuff(
    x: number,
    y: number,
    z: number,
    scaleMul = 1.0,
    alphaMul = 1.0,
  ): void {
    const idx = this.exitSteamCursor;
    this.exitSteamCursor++;
    if (this.exitSteamCursor >= this.steamCapacity) {
      this.exitSteamCursor = this.exitSteamStart;
    }
    const slot = this.steamSlots[idx];
    slot.active = true;
    slot.isRim = false;
    slot.x = x + (Math.random() - 0.5) * 0.32;
    slot.y = y + Math.random() * 0.14;
    slot.z = z + (Math.random() - 0.5) * 0.32;
    slot.vx = (Math.random() - 0.5) * 0.45;
    slot.vy = 0.72 + Math.random() * 0.58;
    slot.vz = (Math.random() - 0.5) * 0.45;
    slot.age = 0;
    slot.maxAge = 1.05 + Math.random() * 0.65;
    slot.baseScale = (0.42 + Math.random() * 0.22) * scaleMul;
    slot.maxScale = (1.35 + Math.random() * 0.55) * scaleMul;
    slot.roll = Math.random() * Math.PI * 2;
    slot.rollSpeed = (Math.random() > 0.5 ? 1 : -1) * (0.4 + Math.random() * 0.5);
    slot.baseAlpha = (0.34 + Math.random() * 0.16) * alphaMul;

    // Crisp bright warm-air white mist puff
    this.tmpColor.copy(this.tmpExitSteamColor);
    if (Math.random() < 0.35) {
      this.tmpColor.lerp(this.tmpRimSteamColor, 0.28);
    }
    this.steamMesh.setColorAt(idx, this.tmpColor);
    if (this.steamMesh.instanceColor) this.steamMesh.instanceColor.needsUpdate = true;
  }

  private isShelterWarm(state: GameStateSnapshot): boolean {
    return state.furnace.heatOutput > 0.08 || state.weather.insideTempC > -5;
  }

  private isPlayerInLitBrazierWarmth(state: GameStateSnapshot): boolean {
    if (state.player.insideBunker) return false;
    if (state.player.inBrazierWarmth) return true;
    const braziers = state.braziers;
    if (!braziers) return false;
    const px = state.player.x;
    const pz = state.player.z;
    for (let i = 0; i < braziers.length; i++) {
      const b = braziers[i];
      if (!b || !b.built || b.fuel <= 0.5 || b.heatOutput <= 0.06) continue;
      const warmRadius = Math.max(b.meltRadius, 4.2);
      if (Math.hypot(px - b.x, pz - b.z) <= warmRadius) {
        return true;
      }
    }
    return false;
  }

  private applyFootprintColor(idx: number, warmth: number, coldFactor: number): void {
    const clampedWarmth = THREE.MathUtils.clamp(warmth, 0, 1);
    this.tmpFpColdScratch
      .copy(this.tmpFootprintColdColor)
      .lerp(this.tmpFootprintDeepColdColor, THREE.MathUtils.clamp(coldFactor, 0, 1));
    if (clampedWarmth > 0.001) {
      const hotMix = THREE.MathUtils.clamp((clampedWarmth - 0.35) / 0.65, 0, 1);
      this.tmpFpWarmScratch
        .copy(this.tmpWarmFpColor)
        .lerp(this.tmpWarmHotFpColor, hotMix);
      this.tmpColor.copy(this.tmpFpColdScratch).lerp(this.tmpFpWarmScratch, clampedWarmth);
    } else {
      this.tmpColor.copy(this.tmpFpColdScratch);
    }
    this.footprintMesh.setColorAt(idx, this.tmpColor);
    (this.footprintWarmths.array as Float32Array)[idx] = clampedWarmth;
  }

  private spawnFootprint(
    x: number,
    z: number,
    facing: number,
    coldFactor: number,
  ): void {
    if (
      x > BUNKER_BOUNDS.minX - 0.28 &&
      x < BUNKER_BOUNDS.maxX + 0.28 &&
      z > BUNKER_BOUNDS.minZ - 0.28 &&
      z < BUNKER_BOUNDS.maxZ + 0.28
    ) {
      return;
    }

    const idx = this.footprintCursor;
    this.footprintCursor = (this.footprintCursor + 1) % this.footprintCapacity;
    this.footprintSideToggle *= -1;

    const lateralOffset = 0.17 * this.footprintSideToggle;
    const fx = x + Math.cos(facing) * lateralOffset;
    const fz = z - Math.sin(facing) * lateralOffset;
    const fy = sampleSnowHeight(fx, fz) + 0.036;

    const hasWarmCarry = this.heroWarmCarrySec > 0.001;
    const initialWarmth = hasWarmCarry
      ? THREE.MathUtils.clamp(
          0.45 + 0.55 * (this.heroWarmCarrySec / FOOTPRINT_WARMTH_SPEC.exitWarmWindowSec),
          0.5,
          1.0,
        )
      : 0;
    const isWarmStep = initialWarmth > 0.12;

    const fpScale = isWarmStep ? 1.32 + initialWarmth * 0.24 : 1.04;
    const slot = this.footprintSlots[idx];
    slot.active = true;
    slot.x = fx;
    slot.y = fy;
    slot.z = fz;
    slot.facing = facing;
    slot.age = 0;
    slot.maxAge = isWarmStep ? 24.0 : 21.0;
    slot.baseAlpha = isWarmStep ? 0.98 : 0.82;
    slot.baseScaleX = fpScale;
    slot.baseScaleZ = fpScale;
    slot.warm = isWarmStep;
    slot.initialWarmth = initialWarmth;
    slot.warmth = initialWarmth;
    slot.warmAge = 0;
    slot.coldFactor = coldFactor;

    this.tmpDummy.position.set(fx, fy, fz);
    this.tmpDummy.rotation.set(0, facing, 0);
    this.tmpDummy.scale.set(fpScale, 1, fpScale);
    this.tmpDummy.updateMatrix();
    this.footprintMesh.setMatrixAt(idx, this.tmpDummy.matrix);
    this.footprintMesh.instanceMatrix.needsUpdate = true;

    this.applyFootprintColor(idx, initialWarmth, coldFactor);
    if (this.footprintMesh.instanceColor) {
      this.footprintMesh.instanceColor.needsUpdate = true;
    }
    this.footprintWarmths.needsUpdate = true;

    if (isWarmStep && (!this.reducedMotion || this.footprintSideToggle > 0)) {
      const steamScale = this.reducedMotion ? 0.52 + initialWarmth * 0.2 : 0.72 + initialWarmth * 0.35;
      const steamAlpha = this.reducedMotion ? 0.55 : 0.85;
      this.spawnExitSteamPuff(fx, fy + 0.08, fz, steamScale, steamAlpha);
    }

    (this.footprintAlphas.array as Float32Array)[idx] = slot.baseAlpha;
    this.footprintAlphas.needsUpdate = true;
    this.footprintsDirty = true;
  }

  /**
   * v7.0 Reuses the existing snow footprint InstancedMesh pool (ZERO extra draw calls!)
   * to stamp compact twin-pad husky pawprints behind the sled dog outdoors.
   */
  private spawnDogPawprint(
    x: number,
    z: number,
    facing: number,
    coldFactor: number,
  ): void {
    if (
      x > BUNKER_BOUNDS.minX - 0.28 &&
      x < BUNKER_BOUNDS.maxX + 0.28 &&
      z > BUNKER_BOUNDS.minZ - 0.28 &&
      z < BUNKER_BOUNDS.maxZ + 0.28
    ) {
      return;
    }

    const idx = this.footprintCursor;
    this.footprintCursor = (this.footprintCursor + 1) % this.footprintCapacity;
    this.dogPawSideToggle *= -1;

    const lateralOffset = 0.115 * this.dogPawSideToggle;
    const fx = x + Math.cos(facing) * lateralOffset;
    const fz = z - Math.sin(facing) * lateralOffset;
    const fy = sampleSnowHeight(fx, fz) + 0.035;

    const slot = this.footprintSlots[idx];
    slot.active = true;
    slot.x = fx;
    slot.y = fy;
    slot.z = fz;
    slot.facing = facing;
    slot.age = 0;
    slot.maxAge = 16.5;
    slot.baseAlpha = 0.72;
    slot.baseScaleX = 0.44;
    slot.baseScaleZ = 0.36;
    slot.warm = false;
    slot.initialWarmth = 0;
    slot.warmth = 0;
    slot.warmAge = 0;
    slot.coldFactor = coldFactor * 0.85;

    this.tmpDummy.position.set(fx, fy, fz);
    this.tmpDummy.rotation.set(0, facing, 0);
    this.tmpDummy.scale.set(slot.baseScaleX, 1, slot.baseScaleZ);
    this.tmpDummy.updateMatrix();
    this.footprintMesh.setMatrixAt(idx, this.tmpDummy.matrix);
    this.footprintMesh.instanceMatrix.needsUpdate = true;

    this.applyFootprintColor(idx, 0, slot.coldFactor);
    if (this.footprintMesh.instanceColor) {
      this.footprintMesh.instanceColor.needsUpdate = true;
    }
    this.footprintWarmths.needsUpdate = true;

    (this.footprintAlphas.array as Float32Array)[idx] = slot.baseAlpha;
    this.footprintAlphas.needsUpdate = true;
    this.footprintsDirty = true;
  }

  private spawnSledTrack(x: number, z: number, facing: number, coldFactor: number): void {
    if (
      x > BUNKER_BOUNDS.minX - 0.35 &&
      x < BUNKER_BOUNDS.maxX + 0.35 &&
      z > BUNKER_BOUNDS.minZ - 0.35 &&
      z < BUNKER_BOUNDS.maxZ + 0.35
    ) {
      return;
    }

    const idx = this.sledTrackCursor;
    this.sledTrackCursor = (this.sledTrackCursor + 1) % this.sledTrackCapacity;

    const ty = sampleSnowHeight(x, z) + 0.035;
    const slot = this.sledTrackSlots[idx];
    slot.active = true;
    slot.x = x;
    slot.y = ty;
    slot.z = z;
    slot.facing = facing;
    slot.age = 0;
    slot.maxAge = 26.0;
    slot.baseAlpha = 0.86;

    this.tmpDummy.position.set(x, ty, z);
    this.tmpDummy.rotation.set(0, facing, 0);
    this.tmpDummy.scale.set(1, 1, 1);
    this.tmpDummy.updateMatrix();
    this.sledTrackMesh.setMatrixAt(idx, this.tmpDummy.matrix);
    this.sledTrackMesh.instanceMatrix.needsUpdate = true;

    this.tmpColor.copy(this.tmpColdFpColor).lerp(this.tmpDeepColdFpColor, 0.35 + coldFactor * 0.65);
    this.sledTrackMesh.setColorAt(idx, this.tmpColor);
    if (this.sledTrackMesh.instanceColor) {
      this.sledTrackMesh.instanceColor.needsUpdate = true;
    }

    (this.sledTrackAlphas.array as Float32Array)[idx] = slot.baseAlpha;
    this.sledTrackAlphas.needsUpdate = true;
    this.sledTrackMesh.visible = true;
    this.sledTracksDirty = true;
  }

  private spawnPickup(
    x: number,
    z: number,
    resource: ResourceType,
    amount: number,
    sledBuilt: boolean,
  ): void {
    const count = Math.max(1, Math.min(3, Math.round(amount)));
    const meta = RESOURCE_META[resource];
    const displayHex = resource === 'coal' ? 0xf97316 : meta.hex;

    for (let n = 0; n < count; n++) {
      let slot: FlyingPickupSlot | undefined;
      for (let i = 0; i < this.pickupCapacity; i++) {
        if (!this.pickupSlots[i].active) {
          slot = this.pickupSlots[i];
          break;
        }
      }
      if (!slot) break;
      const jitterX = (Math.random() - 0.5) * 0.72;
      const jitterZ = (Math.random() - 0.5) * 0.72;
      slot.active = true;
      slot.age = -n * 0.065;
      slot.duration = 0.56 + Math.random() * 0.14;
      slot.startX = x + jitterX;
      slot.startY = sampleSnowHeight(x, z) + 0.92 + Math.random() * 0.28;
      slot.startZ = z + jitterZ;
      // v4.0 High parabolic arc (~2.25-2.75m peak)
      slot.arcHeight = 2.25 + Math.random() * 0.5;
      slot.rotX = Math.random() * Math.PI;
      slot.rotY = Math.random() * Math.PI;
      slot.spinX = 6.5 + Math.random() * 7;
      slot.spinY = 7.5 + Math.random() * 7;
      slot.colorHex = displayHex;
      slot.toSled = sledBuilt && this.pickupSledToggle++ % 2 === 1;
    }
  }

  private spawnChopChips(x: number, z: number, resource?: ResourceType): void {
    const burstCount = 12;
    const baseY = sampleSnowHeight(x, z) + 0.85;
    let mainHex = 0xd9a066;
    let sparkHex = 0xffb347;
    if (resource === 'coal') {
      mainHex = 0x262b36;
      sparkHex = 0xf97316;
    } else if (resource === 'food') {
      mainHex = 0x4ade80;
      sparkHex = 0xe0f2fe;
    } else if (resource === 'meds') {
      mainHex = 0xf8fafc;
      sparkHex = 0xef4444;
    }

    for (let i = 0; i < burstCount; i++) {
      let slot: ChopChipSlot | undefined;
      for (let j = 0; j < this.chopChipCapacity; j++) {
        if (!this.chopChipSlots[j].active) {
          slot = this.chopChipSlots[j];
          break;
        }
      }
      if (!slot) break;
      const angle = (i / burstCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.55;
      const speed = 2.2 + Math.random() * 3.1;
      const isSnowChunk = i >= burstCount - 4;
      const isSpark = !isSnowChunk && i >= burstCount - 6;

      slot.active = true;
      slot.age = 0;
      slot.maxAge = 0.5 + Math.random() * 0.28;
      slot.x = x + (Math.random() - 0.5) * 0.45;
      slot.y = baseY + (Math.random() - 0.5) * 0.25;
      slot.z = z + (Math.random() - 0.5) * 0.45;
      slot.vx = Math.cos(angle) * speed;
      slot.vy = (isSnowChunk ? 3.4 : 2.9) + Math.random() * 2.6;
      slot.vz = Math.sin(angle) * speed;
      slot.rotX = Math.random() * Math.PI;
      slot.rotY = Math.random() * Math.PI;
      slot.spinX = (Math.random() - 0.5) * 16;
      slot.spinY = (Math.random() - 0.5) * 16;
      slot.baseScale = isSnowChunk
        ? 0.8 + Math.random() * 0.45
        : isSpark
          ? 0.72
          : 0.9 + Math.random() * 0.55;
      slot.colorHex = isSnowChunk ? (i % 2 === 0 ? 0xeaf5ff : 0xbae6fd) : isSpark ? sparkHex : mainHex;
    }
  }

  /**
   * v8.0 Snow-digging celebratory snow & golden treasure fleck burst reusing pooled chopChipSlots (0 allocations).
   */
  private spawnSnowDigBurst(x: number, z: number): void {
    const burstCount = 16;
    const baseY = sampleSnowHeight(x, z) + 0.42;
    for (let i = 0; i < burstCount; i++) {
      let slot: ChopChipSlot | undefined;
      for (let j = 0; j < this.chopChipCapacity; j++) {
        if (!this.chopChipSlots[j].active) {
          slot = this.chopChipSlots[j];
          break;
        }
      }
      if (!slot) break;
      const angle = (i / burstCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const speed = 2.0 + Math.random() * 3.4;
      const isGoldSpark = i % 4 === 0;
      const isCrateFleck = i % 5 === 1;

      slot.active = true;
      slot.age = 0;
      slot.maxAge = 0.56 + Math.random() * 0.3;
      slot.x = x + (Math.random() - 0.5) * 0.65;
      slot.y = baseY + Math.random() * 0.28;
      slot.z = z + (Math.random() - 0.5) * 0.65;
      slot.vx = Math.cos(angle) * speed;
      slot.vy = (isGoldSpark ? 4.4 : 3.5) + Math.random() * 2.6;
      slot.vz = Math.sin(angle) * speed;
      slot.rotX = Math.random() * Math.PI;
      slot.rotY = Math.random() * Math.PI;
      slot.spinX = (Math.random() - 0.5) * 16;
      slot.spinY = (Math.random() - 0.5) * 16;
      slot.baseScale = isGoldSpark ? 0.82 : 0.95 + Math.random() * 0.55;
      slot.colorHex = isGoldSpark
        ? 0xfacc15
        : isCrateFleck
          ? 0xd9a066
          : i % 2 === 0
            ? 0xf0f9ff
            : 0xbae6fd;
    }
  }

  /**
   * v10.0 Sets Frostpunk GLSL real-time thermal vision blend (0..1) on the existing ground shader (+0 draw calls).
   */
  public setThermalVision(blend: number): void {
    const clamped = THREE.MathUtils.clamp(blend, 0, 1);
    this.thermalVisionBlend = clamped;
    this.groundUniforms.uThermalVision.value = clamped;
  }

  /**
   * v8.0 Explicitly syncs ground snow-slope aurora bounce uniforms from Weather3D.getAuroraBounceParams(state).
   */
  public setAuroraBounceParams(strength: number, phase: number): void {
    this.groundUniforms.uAuroraStrength.value = THREE.MathUtils.clamp(strength, 0, 1.5);
    this.groundUniforms.uAuroraPhase.value = phase;
    this.iceCrackUniforms.uAuroraPhase.value = phase;
  }

  /**
   * v8.0 Inspection readout for ground snow-slope aurora bounce lighting.
   */
  public getAuroraDebug(): { strength: number; phase: number } {
    return {
      strength: Number(this.groundUniforms.uAuroraStrength.value.toFixed(3)),
      phase: Number(this.groundUniforms.uAuroraPhase.value.toFixed(3)),
    };
  }

  /**
   * v15.0 Zero-allocation debug readout for warm/cold snow footprints and hero thermal carry-over timer (+0 draw calls).
   */
  public getWarmFootprintDebug(): {
    warmFootprintCount: number;
    coldFootprintCount: number;
    heroWarmCarryRemainingSec: number;
  } {
    let warmCount = 0;
    let coldCount = 0;
    for (let i = 0; i < this.footprintCapacity; i++) {
      const fp = this.footprintSlots[i];
      if (!fp.active) continue;
      if (fp.warmth > 0.12) {
        warmCount++;
      } else {
        coldCount++;
      }
    }
    this.warmFootprintDebugScratch.warmFootprintCount = warmCount;
    this.warmFootprintDebugScratch.coldFootprintCount = coldCount;
    this.warmFootprintDebugScratch.heroWarmCarryRemainingSec = Number(
      Math.max(0, this.heroWarmCarrySec).toFixed(3),
    );
    return this.warmFootprintDebugScratch;
  }

  /**
   * v14.0 Live telemetry readout for wet-cobble porch & icequake fissure aurora reflection shaders (+0 draw calls).
   */
  public getAuroraReflectionDebug(): AuroraReflectionDebugInfo {
    const reducedDamp = this.reducedMotion ? 0.78 : 1.0;
    return {
      auroraIntensity: Number(this.lastAuroraIntensity.toFixed(3)),
      porchReflectionStrength: Number(
        THREE.MathUtils.clamp(this.lastPorchReflectionBase * reducedDamp, 0, 1.45).toFixed(3),
      ),
      fissureReflectionStrength: Number(
        THREE.MathUtils.clamp(this.lastFissureReflectionBase * reducedDamp, 0, 1.45).toFixed(3),
      ),
      extraDrawCalls: 0,
      reducedMotionDamped: this.reducedMotion,
    };
  }

  /**
   * v12.0 + v14.0 Binds Bunker3D & Weather3D subsystems so World3D can expose unified wind,
   * eave-melt, and aurora-reflection telemetry and sync reducedMotion with zero extra draw calls.
   */
  public bindWindSystems(
    bunker: Pick<
      Bunker3D,
      'getWindVaneState' | 'setReducedMotion' | 'getEaveMeltDebug' | 'getCutawayAlpha'
    > | null,
    weather: Pick<Weather3D, 'getWindRibbonDebug' | 'setReducedMotion' | 'getAuroraState'> | null,
  ): void {
    this.windBunkerRef = bunker;
    this.windWeatherRef = weather;
    if (this.windBunkerRef) this.windBunkerRef.setReducedMotion(this.reducedMotion);
    if (this.windWeatherRef) this.windWeatherRef.setReducedMotion(this.reducedMotion);
  }

  /**
   * v12.0 + v14.0 Syncs reduced-motion state to bound subsystems and aurora reflection damping uniforms.
   */
  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = Boolean(enabled);
    const reducedVal = this.reducedMotion ? 1.0 : 0.0;
    this.groundUniforms.uAuroraReduced.value = reducedVal;
    this.iceCrackUniforms.uAuroraReduced.value = reducedVal;
    if (this.windBunkerRef) this.windBunkerRef.setReducedMotion(this.reducedMotion);
    if (this.windWeatherRef) this.windWeatherRef.setReducedMotion(this.reducedMotion);
  }

  /**
   * v12.0 Returns a zero-allocation view of active lit outdoor Heat Braziers for Weather3D updraft ribbons.
   */
  public getLitBrazierHeatSources(state: GameStateSnapshot): ReadonlyArray<WindRibbonHeatSource> {
    this.litBraziersView.length = 0;
    const braziers = state.braziers;
    if (!braziers) return this.litBraziersView;
    let outIdx = 0;
    for (let i = 0; i < braziers.length && outIdx < this.litBraziersPool.length; i++) {
      const b = braziers[i];
      if (!b || !b.built || b.fuel <= 0.5 || b.heatOutput <= 0.04) continue;
      const entry = this.litBraziersPool[outIdx++];
      entry.x = b.x;
      entry.z = b.z;
      entry.heatOutput = b.heatOutput;
      this.litBraziersView.push(entry);
    }
    return this.litBraziersView;
  }

  /**
   * v12.0 Unified debug readout combining Bunker3D weather vane + Weather3D wind-stream ribbons.
   */
  public getWindVaneDebug(): WindVaneDebugInfo {
    const vane = this.windBunkerRef?.getWindVaneState() ?? {
      vaneYawRad: Number(this.lastWindTargetYaw.toFixed(4)),
      targetYawRad: Number(this.lastWindTargetYaw.toFixed(4)),
      cupSpinSpeedRad: 0,
      vaneVisibility: 1,
    };
    const ribbons = this.windWeatherRef?.getWindRibbonDebug() ?? {
      activeRibbons: 0,
      totalRibbons: 28,
      risingAroundHeatCount: 0,
      stormIntensity: Number(this.lastStormIntensity.toFixed(3)),
      reducedMotion: this.reducedMotion,
    };
    return {
      vaneYawRad: vane.vaneYawRad,
      targetYawRad: vane.targetYawRad,
      cupSpinSpeedRad: vane.cupSpinSpeedRad,
      vaneVisibility: vane.vaneVisibility,
      activeRibbons: ribbons.activeRibbons,
      totalRibbons: ribbons.totalRibbons,
      risingAroundHeatCount: ribbons.risingAroundHeatCount,
      stormIntensity: ribbons.stormIntensity,
      reducedMotion: ribbons.reducedMotion,
    };
  }

  /**
   * v13.0 Forwards eave meltwater drips, warm splash rings, and porch lantern glow debug readout from Bunker3D.
   */
  public getEaveMeltDebug(): EaveMeltDebugInfo {
    if (this.windBunkerRef) {
      return this.windBunkerRef.getEaveMeltDebug();
    }
    const reduced = this.reducedMotion;
    return {
      activeDrips: 0,
      maxDrips: 18,
      activeSplashes: 0,
      meltRate: 0,
      porchWarmGlow: 0,
      furnaceLevel: 1,
      cutawayHidden: false,
      reducedMotion: reduced,
      dripSpeedScale: reduced ? 0.38 : 1.0,
    };
  }

  /**
   * v8.0 Proximity pick helper for active buried supply caches (returns null if none near worldXZ).
   */
  public getBuriedCacheHit(
    worldX: number,
    worldZ: number,
    state?: GameStateSnapshot,
  ): InteractableHit | null {
    const pickRadius = 2.25;
    if (state?.buriedCaches) {
      let bestDist = pickRadius;
      let bestId = '';
      let bestX = 0;
      let bestZ = 0;
      for (let i = 0; i < state.buriedCaches.length; i++) {
        const c = state.buriedCaches[i];
        if (!c || !c.active || c.dug) continue;
        const d = Math.hypot(c.x - worldX, c.z - worldZ);
        if (d < bestDist) {
          bestDist = d;
          bestId = c.id;
          bestX = c.x;
          bestZ = c.z;
        }
      }
      if (bestId) {
        this.buriedCacheHitScratch.id = bestId;
        this.buriedCacheHitScratch.x = bestX;
        this.buriedCacheHitScratch.z = bestZ;
        return this.buriedCacheHitScratch;
      }
      return null;
    }

    let bestDist = pickRadius;
    let bestHit: InteractableHit | null = null;
    for (const hb of this.buriedCacheHitboxes.values()) {
      if (!hb.visible) continue;
      const info = hb.userData.interactable as InteractableHit | undefined;
      if (!info) continue;
      const d = Math.hypot(info.x - worldX, info.z - worldZ);
      if (d < bestDist) {
        bestDist = d;
        bestHit = info;
      }
    }
    return bestHit;
  }

  public consumeEvents(events: GameEvent[], state: GameStateSnapshot): void {
    const coldFactor = THREE.MathUtils.clamp((-state.weather.outsideTempC - 22) / 63, 0, 1);

    // Sync hero thermal carry-over before stamping same-frame footsteps (consumeEvents runs prior to update)
    if (state.player.insideBunker && this.isShelterWarm(state)) {
      this.heroWarmCarrySec = Math.max(
        this.heroWarmCarrySec,
        FOOTPRINT_WARMTH_SPEC.exitWarmWindowSec,
      );
    } else if (!state.player.insideBunker) {
      if (this.prevInsideBunker && this.isShelterWarm(state)) {
        this.heroWarmCarrySec = Math.max(
          this.heroWarmCarrySec,
          FOOTPRINT_WARMTH_SPEC.exitWarmWindowSec,
        );
      }
      if (this.isPlayerInLitBrazierWarmth(state)) {
        this.heroWarmCarrySec = Math.max(
          this.heroWarmCarrySec,
          FOOTPRINT_WARMTH_SPEC.brazierWarmWindowSec,
        );
      }
    }

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev.type === 'footstep') {
        if (!state.player.insideBunker && ev.x !== undefined && ev.z !== undefined) {
          this.spawnFootprint(ev.x, ev.z, state.player.facing, coldFactor);
        }
      } else if (ev.type === 'pickup') {
        const px = ev.x ?? state.player.x;
        const pz = ev.z ?? state.player.z;
        const res: ResourceType = ev.resource ?? 'coal';
        this.spawnPickup(px, pz, res, ev.amount ?? 1, Boolean(state.sled?.built));
      } else if (ev.type === 'snow_dig') {
        const cache = ev.targetId
          ? state.buriedCaches?.find((c) => c.id === ev.targetId)
          : undefined;
        const dx = ev.x ?? cache?.x ?? state.player.x;
        const dz = ev.z ?? cache?.z ?? state.player.z;
        const dy = sampleSnowHeight(dx, dz);
        const sledBuilt = Boolean(state.sled?.built);

        // Celebratory burst of 4-6 parabolic flying resource crates from the cache toward hero/sled!
        let launched = 0;
        if (cache) {
          const pairs: readonly [ResourceType, number][] = [
            ['coal', cache.coal],
            ['meds', cache.meds],
            ['food', cache.food],
            ['wood', cache.wood],
          ];
          for (let k = 0; k < pairs.length && launched < 6; k++) {
            const [res, amt] = pairs[k];
            if (amt <= 0) continue;
            const burst = Math.min(2, amt, 6 - launched);
            this.spawnPickup(dx, dz, res, burst, sledBuilt);
            launched += burst;
          }
        }
        if (launched < 4) {
          const fallback: readonly ResourceType[] = ['coal', 'meds', 'food', 'wood', 'coal'];
          for (let k = launched; k < 5; k++) {
            this.spawnPickup(dx, dz, fallback[k % fallback.length], 1, sledBuilt);
          }
        }

        // Snow-puff plume + flying snow chunks & golden treasure glints (100% pooled!)
        this.spawnSnowDigBurst(dx, dz);
        for (let p = 0; p < 6; p++) {
          const ang = (p / 6) * Math.PI * 2;
          this.spawnExitSteamPuff(
            dx + Math.cos(ang) * 0.42,
            dy + 0.25 + (p % 2) * 0.18,
            dz + Math.sin(ang) * 0.42,
            0.95 + (p % 3) * 0.22,
            1.15,
          );
        }
      } else if (ev.type === 'cache_sniff') {
        const sx = ev.x ?? state.sledDog?.x ?? state.player.x;
        const sz = ev.z ?? state.sledDog?.z ?? state.player.z;
        const sy = sampleSnowHeight(sx, sz);
        for (let p = 0; p < 3; p++) {
          this.spawnExitSteamPuff(sx, sy + 0.18, sz, 0.55 + p * 0.14, 0.85);
        }
      } else if (ev.type === 'chop') {
        const cx = ev.x ?? state.player.x;
        const cz = ev.z ?? state.player.z;
        let res = ev.resource;
        let targetVisual: LandmarkVisual | undefined = ev.targetId
          ? this.landmarks.get(ev.targetId)
          : undefined;
        if (!targetVisual) {
          let bestDist = 5.5;
          for (const vis of this.landmarks.values()) {
            if (!vis.root.visible) continue;
            const d = Math.hypot(vis.blueprint.x - cx, vis.blueprint.z - cz);
            if (d < bestDist) {
              bestDist = d;
              targetVisual = vis;
            }
          }
        }
        if (targetVisual) {
          targetVisual.recoilTimer = 0.28;
          if (!res) res = targetVisual.blueprint.resource;
        }
        this.spawnChopChips(cx, cz, res);
      }
    }
  }

  public update(state: GameStateSnapshot, dt: number, reducedMotion?: boolean): void {
    if (reducedMotion !== undefined && reducedMotion !== this.reducedMotion) {
      this.setReducedMotion(reducedMotion);
    }
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.elapsedTime += safeDt;
    this.lastStormIntensity = THREE.MathUtils.clamp(state.weather.stormIntensity, 0, 1);
    const wx = state.weather.windX === 0 && state.weather.windZ === 0 ? -3.5 : state.weather.windX;
    const wz = state.weather.windX === 0 && state.weather.windZ === 0 ? 1.8 : state.weather.windZ;
    this.lastWindTargetYaw = Math.atan2(wx, wz);

    // Detect fresh run restart and clear transient pools with zero allocations
    if (this.lastStateElapsed > 0.5 && state.elapsedRealSec < 0.25) {
      this.resetDynamicPools();
      this.prevInsideBunker = state.player.insideBunker;
    }
    this.lastStateElapsed = state.elapsedRealSec;

    // 1. Update Custom GLSL Multi-Heat-Source Dynamic Ground Shader Uniforms
    const targetMelt = Math.max(4.6, state.furnace.meltRadius);
    this.currentMeltRadius += (targetMelt - this.currentMeltRadius) * Math.min(1, safeDt * 3.2);

    const coldFactor = THREE.MathUtils.clamp((-state.weather.outsideTempC - 22) / 63, 0, 1);
    const windLen = Math.hypot(state.weather.windX, state.weather.windZ);
    const windDirX = windLen > 0.01 ? state.weather.windX / windLen : -0.88;
    const windDirZ = windLen > 0.01 ? state.weather.windZ / windLen : 0.46;

    this.groundUniforms.uTime.value = this.elapsedTime;
    // Slot 0 = main bunker furnace (0, 0, meltRadius, heatOutput)
    this.groundUniforms.uHeatSources.value[0].set(
      0.0,
      0.0,
      this.currentMeltRadius,
      state.furnace.heatOutput,
    );
    // Slots 1..4 = up to 4 outdoor Heat Braziers
    const braziers = state.braziers ?? [];
    for (let bi = 0; bi < 4; bi++) {
      const b = braziers[bi];
      const targetR = b && b.built ? Math.max(0, b.meltRadius) : 0.0;
      const curR = this.brazierMeltRadii[bi];
      const nextR = curR + (targetR - curR) * Math.min(1, safeDt * 3.8);
      this.brazierMeltRadii[bi] = nextR < 0.01 && targetR <= 0 ? 0 : nextR;
      const heatOut = b && b.built ? b.heatOutput : 0.0;
      const bx = b ? b.x : (BRAZIER_BLUEPRINTS[bi]?.x ?? 0);
      const bz = b ? b.z : (BRAZIER_BLUEPRINTS[bi]?.z ?? 0);
      this.groundUniforms.uHeatSources.value[bi + 1].set(bx, bz, this.brazierMeltRadii[bi], heatOut);
    }

    this.groundUniforms.uStokeFlare.value = state.furnace.stokeFlare;
    this.groundUniforms.uColdFactor.value = coldFactor;
    this.groundUniforms.uStormIntensity.value = state.weather.stormIntensity;
    this.groundUniforms.uWindDir.value.set(windDirX, windDirZ);
    this.groundUniforms.uThermalVision.value = this.thermalVisionBlend;
    const stateWindows = state.windows ?? [];
    for (let wi = 0; wi < 3; wi++) {
      const win = stateWindows[wi];
      const wbp = WINDOW_BLUEPRINTS[wi];
      const wx = win ? win.x : (wbp?.x ?? 0);
      const wz = win ? win.z : (wbp?.z ?? 0);
      const broken01 = win && win.broken ? 1.0 : 0.0;
      const side = win ? win.side : wbp?.side;
      const sideCode = side === 'east' ? 1.0 : side === 'south_east' ? 2.0 : 0.0;
      this.groundUniforms.uThermalWindows.value[wi].set(wx, wz, broken01, sideCode);
    }

    // v7.0 Drift GLSL blizzard cloud shadows along wind vector
    const stormNorm = THREE.MathUtils.clamp(state.weather.stormIntensity, 0, 1);
    const surgeCloudBoost = state.weather.surgeActive ? 1.55 : 1.0;
    const tideCloudBoost = state.endless?.iceTideActive ? 1.45 : 1.0;
    const cloudSpeed = (1.35 + stormNorm * 2.4) * surgeCloudBoost * tideCloudBoost;
    this.cloudOffsetX += windDirX * cloudSpeed * safeDt;
    this.cloudOffsetZ += windDirZ * cloudSpeed * safeDt;
    if (this.cloudOffsetX > 2000 || this.cloudOffsetX < -2000) this.cloudOffsetX %= 2000;
    if (this.cloudOffsetZ > 2000 || this.cloudOffsetZ < -2000) this.cloudOffsetZ %= 2000;
    this.groundUniforms.uCloudOffset.value.set(this.cloudOffsetX, this.cloudOffsetZ);
    this.groundUniforms.uCloudShadowStrength.value = THREE.MathUtils.clamp(
      0.46 +
        stormNorm * 0.42 +
        (state.weather.surgeActive ? 0.16 : 0) +
        (state.endless?.iceTideActive ? 0.14 : 0),
      0.38,
      1.0,
    );

    // v8.0 + v14.0 Live in-phase aurora bounce & wet-cobble / ice-fissure reflection shimmer (+0 Draw Calls)
    const targetAuroraTide = state.endless?.iceTideActive ? 1.0 : 0.0;
    this.auroraIceTideBlend += (targetAuroraTide - this.auroraIceTideBlend) * Math.min(1, safeDt * 2.2);
    const auroraPhaseStep = safeDt * (this.reducedMotion ? 0.28 : 1.0);
    this.auroraReflectionPhase += auroraPhaseStep;

    const weatherAurora = this.windWeatherRef?.getAuroraState(state);
    const rawAuroraIntensity = THREE.MathUtils.clamp(
      weatherAurora
        ? weatherAurora.intensity
        : computeAuroraBounceStrength(state, this.auroraIceTideBlend),
      0,
      1.45,
    );
    let auroraPhase = this.auroraReflectionPhase;
    if (weatherAurora) {
      if (weatherAurora.phase !== this.lastWeatherAuroraPhase) {
        auroraPhase = weatherAurora.phase;
        this.auroraReflectionPhase = weatherAurora.phase;
        this.lastWeatherAuroraPhase = weatherAurora.phase;
      }
    }

    const bunkerCutaway = this.windBunkerRef
      ? THREE.MathUtils.clamp(this.windBunkerRef.getCutawayAlpha(), 0, 1)
      : -1;
    const stateCutaway =
      state.player.insideBunker || state.forceIndoorView
        ? 1.0
        : THREE.MathUtils.clamp(state.cutawayTarget, 0, 1);
    const liveCutaway =
      bunkerCutaway >= 0 ? Math.max(bunkerCutaway, stateCutaway) : stateCutaway;
    const cutawayAttenuation = 1 - smoothstep(0.35, 0.72, liveCutaway);
    const thermalAttenuation = 1 - THREE.MathUtils.clamp(this.thermalVisionBlend, 0, 1);
    const reducedVal = this.reducedMotion ? 1.0 : 0.0;

    const effectiveAuroraGlow = rawAuroraIntensity * cutawayAttenuation * thermalAttenuation;

    this.groundUniforms.uAuroraPhase.value = auroraPhase;
    this.groundUniforms.uAuroraStrength.value = rawAuroraIntensity;
    this.groundUniforms.uAuroraGlow.value = effectiveAuroraGlow;
    this.groundUniforms.uAuroraReduced.value = reducedVal;

    this.iceCrackUniforms.uTime.value = this.elapsedTime;
    this.iceCrackUniforms.uAuroraGlow.value = effectiveAuroraGlow;
    this.iceCrackUniforms.uAuroraPhase.value = auroraPhase;
    this.iceCrackUniforms.uAuroraReduced.value = reducedVal;

    const porchMeltFactor = smoothstep(
      BUNKER_BOUNDS.doorZ - 0.4,
      BUNKER_BOUNDS.doorZ + 2.4,
      this.currentMeltRadius,
    );
    const porchWetActivity =
      porchMeltFactor *
      (0.58 + 0.42 * THREE.MathUtils.clamp(state.furnace.heatOutput, 0, 1));
    let maxCrackIntensity = 0;
    const cracks = state.icequake?.cracks;
    if (cracks) {
      const cap = Math.min(this.iceCrackCapacity, cracks.length);
      for (let ci = 0; ci < cap; ci++) {
        const crack = cracks[ci];
        if (crack && crack.intensity > maxCrackIntensity) {
          maxCrackIntensity = Math.min(1, crack.intensity);
        }
      }
    }
    this.lastAuroraIntensity = rawAuroraIntensity;
    this.lastPorchReflectionBase = THREE.MathUtils.clamp(
      effectiveAuroraGlow * porchWetActivity,
      0,
      1.45,
    );
    this.lastFissureReflectionBase = THREE.MathUtils.clamp(
      effectiveAuroraGlow * maxCrackIntensity,
      0,
      1.45,
    );

    this.lampHaloUniforms.uTime.value = this.elapsedTime;
    this.distressRingUniforms.uTime.value = this.elapsedTime;
    this.wolfRingUniforms.uTime.value = this.elapsedTime;
    this.buriedCacheRingUniforms.uTime.value = this.elapsedTime;

    // 2. Track shelter & lit brazier thermal carry-over window (v15.0) + doorway mist burst
    const nowInside = state.player.insideBunker;
    const shelterWarm = this.isShelterWarm(state);
    const inLitBrazier = !nowInside && this.isPlayerInLitBrazierWarmth(state);

    if (nowInside) {
      if (shelterWarm) {
        this.heroWarmCarrySec = Math.max(
          this.heroWarmCarrySec,
          FOOTPRINT_WARMTH_SPEC.exitWarmWindowSec,
        );
      } else {
        this.heroWarmCarrySec = Math.max(0, this.heroWarmCarrySec - safeDt);
      }
      this.warmExitDuration = 0;
    } else {
      if (this.prevInsideBunker && shelterWarm && state.mode === 'playing') {
        this.heroWarmCarrySec = Math.max(
          this.heroWarmCarrySec,
          FOOTPRINT_WARMTH_SPEC.exitWarmWindowSec,
        );
        this.warmExitDuration = FOOTPRINT_WARMTH_SPEC.exitWarmWindowSec;
        this.warmExitSteamTimer = 0;
        const py = sampleSnowHeight(state.player.x, state.player.z);
        const burstCount = this.reducedMotion ? 3 : 6;
        for (let b = 0; b < burstCount; b++) {
          this.spawnExitSteamPuff(
            state.player.x + (Math.random() - 0.5) * 0.55,
            py + 0.35 + Math.random() * 0.85,
            state.player.z + (Math.random() - 0.5) * 0.45,
            (this.reducedMotion ? 0.65 : 0.95) + Math.random() * 0.45,
            this.reducedMotion ? 0.65 : 1.05,
          );
        }
      }

      if (inLitBrazier) {
        this.heroWarmCarrySec = Math.max(
          this.heroWarmCarrySec,
          FOOTPRINT_WARMTH_SPEC.brazierWarmWindowSec,
        );
      } else {
        this.heroWarmCarrySec = Math.max(0, this.heroWarmCarrySec - safeDt);
      }
    }
    this.prevInsideBunker = nowInside;

    if (this.warmExitDuration > 0 && !nowInside) {
      this.warmExitDuration = Math.max(0, this.warmExitDuration - safeDt);
      this.warmExitSteamTimer -= safeDt;
      if (this.warmExitSteamTimer <= 0) {
        this.warmExitSteamTimer = this.reducedMotion ? 0.28 : 0.16;
        const warmthRatio =
          this.warmExitDuration / Math.max(0.01, FOOTPRINT_WARMTH_SPEC.exitWarmWindowSec);
        const py = sampleSnowHeight(state.player.x, state.player.z);
        this.spawnExitSteamPuff(
          state.player.x,
          py + 0.55 + Math.random() * 0.6,
          state.player.z,
          (this.reducedMotion ? 0.55 : 0.75) + warmthRatio * 0.45,
          (this.reducedMotion ? 0.45 : 0.65) + warmthRatio * 0.45,
        );
      }
    }

    // 3. Update Unified Steam InstancedMesh (Rim steam around main furnace + built braziers + warm-exit steam)
    const steamEnergy = Math.max(0, state.furnace.heatOutput - 0.12);
    const steamArr = this.steamMetaAttr.array as Float32Array;
    const dummy = this.tmpDummy;

    for (let i = 0; i < this.steamCapacity; i++) {
      const s = this.steamSlots[i];
      if (s.isRim) {
        s.phase = (s.phase + safeDt * s.speed) % 1;
        // Assign slots 12..19 to the 4 outdoor braziers (2 per brazier) whenever built & active
        let centerX = 0.0;
        let centerZ = 0.0;
        let radius = this.currentMeltRadius * 0.93 + s.radialOffset;
        let localEnergy = steamEnergy;
        if (i >= 12) {
          const bIdx = Math.floor((i - 12) / 2);
          const b = braziers[bIdx];
          if (b && b.built && this.brazierMeltRadii[bIdx] > 0.8 && b.heatOutput > 0.1) {
            centerX = b.x;
            centerZ = b.z;
            radius = this.brazierMeltRadii[bIdx] * 0.9 + s.radialOffset * 0.5;
            localEnergy = Math.max(0, b.heatOutput - 0.08);
          }
        }
        const driftX = state.weather.windX * s.phase * 0.45;
        const driftZ = state.weather.windZ * s.phase * 0.45;
        const sx = centerX + Math.cos(s.angle) * radius + driftX;
        const sz = centerZ + Math.sin(s.angle) * radius + driftZ;
        const sy = sampleSnowHeight(sx, sz) + 0.18 + s.phase * 1.4;
        const scale = localEnergy > 0.02 ? 0.65 + s.phase * 1.35 : 0;
        const lifeAlpha = Math.sin(s.phase * Math.PI);

        dummy.position.set(sx, sy, sz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(scale, scale, 1);
        dummy.updateMatrix();
        this.steamMesh.setMatrixAt(i, dummy.matrix);
        steamArr[i * 2] = lifeAlpha * 0.24 * localEnergy;
        steamArr[i * 2 + 1] = s.roll + this.elapsedTime * 0.25;
      } else if (s.isBrazierShimmer) {
        const bIdx = s.brazierIndex ?? 0;
        const b = braziers[bIdx];
        if (b && b.built && b.fuel > 0.2 && b.heatOutput > 0.05) {
          const heat = Math.max(0.1, Math.min(1.2, b.heatOutput));
          s.phase = (s.phase + safeDt * s.speed * (0.85 + heat * 0.35)) % 1;
          const p = s.phase;
          const env = Math.sin(p * Math.PI);
          const waveX = Math.sin(this.elapsedTime * 4.1 + i * 1.9 + p * 5.0) * (0.1 + p * 0.14);
          const waveZ = Math.cos(this.elapsedTime * 3.5 + i * 2.4 + p * 4.6) * (0.1 + p * 0.14);
          const driftX = state.weather.windX * p * 0.14;
          const driftZ = state.weather.windZ * p * 0.14;
          const sx = b.x + waveX + driftX;
          const sy = 2.94 + p * (1.32 + heat * 0.42);
          const sz = b.z + waveZ + driftZ;
          const scale = (0.72 + heat * 0.26) * (0.72 + p * 0.88);

          dummy.position.set(sx, sy, sz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(scale, scale, 1);
          dummy.updateMatrix();
          this.steamMesh.setMatrixAt(i, dummy.matrix);
          steamArr[i * 2] = Math.min(0.32, env * env * (0.15 + heat * 0.16));
          steamArr[i * 2 + 1] = s.roll + this.elapsedTime * 0.42;
        } else {
          steamArr[i * 2] = 0;
          dummy.position.set(0, -100, 0);
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          this.steamMesh.setMatrixAt(i, dummy.matrix);
        }
      } else if (s.active) {
        s.age += safeDt;
        if (s.age >= s.maxAge) {
          s.active = false;
          steamArr[i * 2] = 0;
          dummy.position.set(0, -100, 0);
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          this.steamMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }
        const t = s.age / s.maxAge;
        s.x += (s.vx + state.weather.windX * 0.28 * t) * safeDt;
        s.y += s.vy * (1 - t * 0.45) * safeDt;
        s.z += (s.vz + state.weather.windZ * 0.28 * t) * safeDt;
        s.roll += s.rollSpeed * safeDt;

        const scale = s.baseScale + (s.maxScale - s.baseScale) * Math.pow(t, 0.72);
        const fadeIn = Math.min(1, t / 0.14);
        const fadeOut = 1 - t * t;

        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(scale, scale, 1);
        dummy.updateMatrix();
        this.steamMesh.setMatrixAt(i, dummy.matrix);
        steamArr[i * 2] = s.baseAlpha * fadeIn * fadeOut;
        steamArr[i * 2 + 1] = s.roll;
      }
    }
    this.steamMesh.instanceMatrix.needsUpdate = true;
    this.steamMetaAttr.needsUpdate = true;

    // 4. Sync all landmarks + batched ground/accent rings with state.nodes
    for (let i = 0; i < state.nodes.length; i++) {
      const node = state.nodes[i];
      const visual = this.landmarks.get(node.id);
      if (visual) {
        this.updateLandmarkVisual(visual, node, state, safeDt);
      }
    }
    this.landmarkGroundRingMesh.instanceMatrix.needsUpdate = true;
    if (this.landmarkGroundRingMesh.instanceColor) {
      this.landmarkGroundRingMesh.instanceColor.needsUpdate = true;
    }
    this.landmarkGroundRingAlphaAttr.needsUpdate = true;
    this.landmarkAccentRingMesh.instanceMatrix.needsUpdate = true;
    if (this.landmarkAccentRingMesh.instanceColor) {
      this.landmarkAccentRingMesh.instanceColor.needsUpdate = true;
    }
    this.landmarkAccentRingAlphaAttr.needsUpdate = true;

    // 5. v7.0 Stamp tiny husky pawprints outdoors (reuses footprint InstancedMesh -> 0 extra draw calls!)
    const dog = state.sledDog;
    if (dog && dog.adopted && !dog.insideBunker && dog.behavior !== 'inactive') {
      if (!this.hasLastDogPaw) {
        this.lastDogPawX = dog.x;
        this.lastDogPawZ = dog.z;
        this.hasLastDogPaw = true;
      } else {
        const ddx = dog.x - this.lastDogPawX;
        const ddz = dog.z - this.lastDogPawZ;
        const dDist = Math.hypot(ddx, ddz);
        if (dDist >= 0.36 && dDist < 4.5) {
          const dogHeading = Math.atan2(ddx, ddz);
          this.spawnDogPawprint(dog.x, dog.z, dogHeading, coldFactor);
          this.lastDogPawX = dog.x;
          this.lastDogPawZ = dog.z;
        } else if (dDist >= 4.5) {
          this.lastDogPawX = dog.x;
          this.lastDogPawZ = dog.z;
        }
      }
    } else {
      this.hasLastDogPaw = false;
    }

    // Storm-driven natural snow-track infill multiplier:
    // Calm Day 1 (~1.0x) lets tracks linger; Day 3 surges / Endless Ice-Tides / -85C winds bury older tracks 2.5x-3.8x faster!
    const windSpeedNorm = THREE.MathUtils.clamp((windLen - 0.8) / 1.8, 0, 1);
    let trackInfillRate = 0.72 + stormNorm * 1.35 + coldFactor * 0.48 + windSpeedNorm * 0.32;
    if (state.weather.surgeActive) trackInfillRate += 0.88;
    if (state.endless?.iceTideActive) trackInfillRate += 0.92;
    trackInfillRate = THREE.MathUtils.clamp(trackInfillRate, 0.85, 3.85);

    // 5a. Update persistent snow footprints & husky pawprints with vertical snow-infill burial & thermal cooling (v15.0)
    if (this.footprintsDirty) {
      let anyActive = false;
      let anyMatMoved = false;
      let anyColorDirty = false;
      let anyWarmthDirty = false;
      const fpArr = this.footprintAlphas.array as Float32Array;
      const fpWarmArr = this.footprintWarmths.array as Float32Array;
      const coolDur = Math.max(0.1, FOOTPRINT_WARMTH_SPEC.coolDurationSec);
      for (let i = 0; i < this.footprintCapacity; i++) {
        const fp = this.footprintSlots[i];
        if (!fp.active) continue;
        fp.age += safeDt * trackInfillRate;
        if (fp.age >= fp.maxAge) {
          fp.active = false;
          fp.warm = false;
          fp.warmth = 0;
          fp.initialWarmth = 0;
          fp.warmAge = 0;
          fpArr[i] = 0;
          fpWarmArr[i] = 0;
          anyWarmthDirty = true;
          dummy.position.set(0, -100, 0);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          this.footprintMesh.setMatrixAt(i, dummy.matrix);
          anyMatMoved = true;
          continue;
        }
        anyActive = true;

        // Smoothly cool warm amber footprints back to icy blue-slate over coolDurationSec (4.5s)
        if (fp.warmth > 0) {
          fp.warmAge += safeDt;
          const coolT = THREE.MathUtils.clamp(fp.warmAge / coolDur, 0, 1);
          const nextWarmth = fp.initialWarmth * (1 - coolT) * (1 - coolT * 0.25);
          fp.warmth = nextWarmth < 0.005 ? 0 : nextWarmth;
          fp.warm = fp.warmth > 0.12;
          this.applyFootprintColor(i, fp.warmth, fp.coldFactor);
          anyColorDirty = true;
          anyWarmthDirty = true;
        }

        const t = fp.age / fp.maxAge;
        // Fresh tracks (<25%) stay crisp & deep; older tracks visibly shallow out & fill with windblown snow
        const infillT = Math.max(0, (t - 0.25) / 0.75);
        const sinkY = infillT * 0.021;
        const narrow = 1.0 - infillT * 0.26;
        if (infillT > 0.001) {
          dummy.position.set(fp.x, fp.y - sinkY, fp.z);
          dummy.rotation.set(0, fp.facing, 0);
          dummy.scale.set(fp.baseScaleX * narrow, 1, fp.baseScaleZ * (1.0 - infillT * 0.14));
          dummy.updateMatrix();
          this.footprintMesh.setMatrixAt(i, dummy.matrix);
          anyMatMoved = true;
        }
        const fade = t < 0.35 ? 1.0 - t * 0.18 : Math.max(0, 0.937 * Math.pow(1 - (t - 0.35) / 0.65, 1.25));
        fpArr[i] = fp.baseAlpha * fade;
      }
      this.footprintAlphas.needsUpdate = true;
      if (anyMatMoved) this.footprintMesh.instanceMatrix.needsUpdate = true;
      if (anyColorDirty && this.footprintMesh.instanceColor) {
        this.footprintMesh.instanceColor.needsUpdate = true;
      }
      if (anyWarmthDirty) {
        this.footprintWarmths.needsUpdate = true;
      }
      this.footprintsDirty = anyActive;
    }

    // 5b. v4.0/v7.0 Stamp & storm-infill dual-runner snow sled tracks (0-1 draw call)
    const sled = state.sled;
    if (sled && sled.built && sled.carvingTracks) {
      if (!this.hasLastSledTrack) {
        this.lastSledTrackX = sled.x;
        this.lastSledTrackZ = sled.z;
        this.hasLastSledTrack = true;
        this.spawnSledTrack(sled.x, sled.z, sled.facing, coldFactor);
      } else {
        const dx = sled.x - this.lastSledTrackX;
        const dz = sled.z - this.lastSledTrackZ;
        const dist = Math.hypot(dx, dz);
        if (dist >= 0.42 && dist < 4.5) {
          const heading = Math.atan2(dx, dz);
          this.spawnSledTrack(
            this.lastSledTrackX + dx * 0.5,
            this.lastSledTrackZ + dz * 0.5,
            heading,
            coldFactor,
          );
          this.lastSledTrackX = sled.x;
          this.lastSledTrackZ = sled.z;
        } else if (dist >= 4.5) {
          this.lastSledTrackX = sled.x;
          this.lastSledTrackZ = sled.z;
        }
      }
    } else if (!sled || !sled.built) {
      this.hasLastSledTrack = false;
    }

    if (this.sledTracksDirty) {
      let anyTrack = false;
      let anyTrackMatMoved = false;
      const trackArr = this.sledTrackAlphas.array as Float32Array;
      for (let i = 0; i < this.sledTrackCapacity; i++) {
        const tr = this.sledTrackSlots[i];
        if (!tr.active) continue;
        tr.age += safeDt * trackInfillRate;
        if (tr.age >= tr.maxAge) {
          tr.active = false;
          trackArr[i] = 0;
          dummy.position.set(0, -100, 0);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          this.sledTrackMesh.setMatrixAt(i, dummy.matrix);
          anyTrackMatMoved = true;
          continue;
        }
        anyTrack = true;
        const t = tr.age / tr.maxAge;
        const infillT = Math.max(0, (t - 0.25) / 0.75);
        if (infillT > 0.001) {
          const sinkY = infillT * 0.020;
          const narrowX = 1.0 - infillT * 0.18;
          dummy.position.set(tr.x, tr.y - sinkY, tr.z);
          dummy.rotation.set(0, tr.facing, 0);
          dummy.scale.set(narrowX, 1, 1.0);
          dummy.updateMatrix();
          this.sledTrackMesh.setMatrixAt(i, dummy.matrix);
          anyTrackMatMoved = true;
        }
        const fade = t < 0.4 ? 1.0 - t * 0.16 : Math.max(0, 0.936 * Math.pow(1 - (t - 0.4) / 0.6, 1.25));
        trackArr[i] = tr.baseAlpha * fade;
      }
      this.sledTrackAlphas.needsUpdate = true;
      if (anyTrackMatMoved) this.sledTrackMesh.instanceMatrix.needsUpdate = true;
      this.sledTracksDirty = anyTrack;
      this.sledTrackMesh.visible = anyTrack;
    }

    // 6. Update flying 3D resource pickups: high parabolic arc + elastic squash-and-stretch bounce!
    const playerTargetX = state.player.x;
    const playerTargetY = sampleSnowHeight(state.player.x, state.player.z) + 1.35;
    const playerTargetZ = state.player.z;
    const useSledTarget = Boolean(sled && sled.built && !state.player.insideBunker);
    const sledTargetX = useSledTarget ? sled.x : playerTargetX;
    const sledTargetY = useSledTarget ? sampleSnowHeight(sled.x, sled.z) + 0.58 : playerTargetY;
    const sledTargetZ = useSledTarget ? sled.z : playerTargetZ;

    let activePickups = 0;
    for (let i = 0; i < this.pickupCapacity; i++) {
      const p = this.pickupSlots[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age < 0) continue;
      const t = Math.min(1, p.age / p.duration);
      if (t >= 1) {
        p.active = false;
        continue;
      }
      const tx = p.toSled && useSledTarget ? sledTargetX : playerTargetX;
      const ty = p.toSled && useSledTarget ? sledTargetY : playerTargetY;
      const tz = p.toSled && useSledTarget ? sledTargetZ : playerTargetZ;

      const travelT = Math.min(1, t / 0.8);
      const ease = 1 - (1 - travelT) * (1 - travelT);
      const px = p.startX + (tx - p.startX) * ease;
      const pz = p.startZ + (tz - p.startZ) * ease;
      const arc = Math.sin(travelT * Math.PI) * p.arcHeight;
      const py = p.startY + (ty - p.startY) * ease + arc;

      p.rotX += p.spinX * safeDt;
      p.rotY += p.spinY * safeDt;

      // Elastic squash-and-stretch on launch & impact snap into backpack/sled
      let sx = 1.0;
      let sy = 1.0;
      let sz = 1.0;
      if (t < 0.14) {
        const lt = t / 0.14;
        if (lt < 0.45) {
          const k = lt / 0.45;
          sx = 0.65 + k * 0.7;
          sy = 0.65 + k * 0.05;
          sz = sx;
        } else {
          const k = (lt - 0.45) / 0.55;
          sx = 1.35 - k * 0.57;
          sy = 0.7 + k * 0.62;
          sz = sx;
        }
      } else if (t < 0.78) {
        const mid = (t - 0.14) / 0.64;
        const apexStretch = 1.0 + Math.cos(mid * Math.PI * 2) * 0.14;
        sx = 1.08 / Math.sqrt(apexStretch);
        sy = 1.08 * apexStretch;
        sz = sx;
      } else if (t < 0.87) {
        // Impact squash wide: (1.35, 0.72, 1.35)
        const st = (t - 0.78) / 0.09;
        sx = 1.0 + st * 0.35;
        sy = 1.0 - st * 0.28;
        sz = sx;
      } else if (t < 0.94) {
        // Elastic rebound tall: (0.80, 1.28, 0.80)
        const rt = (t - 0.87) / 0.07;
        sx = 1.35 - rt * 0.55;
        sy = 0.72 + rt * 0.56;
        sz = sx;
      } else {
        // Crisp snap-in vanish to 0
        const vt = Math.max(0, 1 - (t - 0.94) / 0.06);
        sx = 0.8 * vt;
        sy = 1.28 * vt;
        sz = 0.8 * vt;
      }

      dummy.position.set(px, py, pz);
      dummy.rotation.set(p.rotX, p.rotY, 0);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      this.pickupMesh.setMatrixAt(activePickups, dummy.matrix);
      this.pickupMesh.setColorAt(activePickups, this.tmpColor.setHex(p.colorHex));
      activePickups++;
    }
    this.pickupMesh.count = activePickups;
    if (activePickups > 0) {
      this.pickupMesh.instanceMatrix.needsUpdate = true;
      if (this.pickupMesh.instanceColor) this.pickupMesh.instanceColor.needsUpdate = true;
    }

    // 7. Update chop burst chips with gravity (compacted InstancedMesh: 0 draw calls when idle!)
    let activeChips = 0;
    for (let i = 0; i < this.chopChipCapacity; i++) {
      const c = this.chopChipSlots[i];
      if (!c.active) continue;
      c.age += safeDt;
      if (c.age >= c.maxAge) {
        c.active = false;
        continue;
      }
      c.vy -= 14.5 * safeDt;
      c.x += c.vx * safeDt;
      c.y += c.vy * safeDt;
      c.z += c.vz * safeDt;
      const floorY = sampleSnowHeight(c.x, c.z) + 0.06;
      if (c.y < floorY) {
        c.y = floorY;
        c.vy *= -0.28;
        c.vx *= 0.65;
        c.vz *= 0.65;
      }
      c.rotX += c.spinX * safeDt;
      c.rotY += c.spinY * safeDt;
      const fade = 1 - c.age / c.maxAge;
      const sc = c.baseScale * Math.max(0.05, fade);

      dummy.position.set(c.x, c.y, c.z);
      dummy.rotation.set(c.rotX, c.rotY, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      this.chopChipMesh.setMatrixAt(activeChips, dummy.matrix);
      this.chopChipMesh.setColorAt(activeChips, this.tmpColor.setHex(c.colorHex));
      activeChips++;
    }
    this.chopChipMesh.count = activeChips;
    if (activeChips > 0) {
      this.chopChipMesh.instanceMatrix.needsUpdate = true;
      if (this.chopChipMesh.instanceColor) this.chopChipMesh.instanceColor.needsUpdate = true;
    }

    // 8. v3.0 Update Distress Signal & Rescue Beacons
    this.updateDistressBeacons(state, safeDt);

    // 9. v3.0 Update 3D Frost Wolves Pack
    this.updateWolves(state);

    // 10. v3.0 Update 3D Icequake Ground Fissures & Rising Frost Steam Shards
    this.updateIcequakeFissures(state, safeDt);

    // 11. v8.0 Update 3-slot Pooled Buried Supply Caches
    this.updateBuriedCaches(state);
  }

  private updateBuriedCaches(state: GameStateSnapshot): void {
    const caches = state.buriedCaches ?? [];
    const dummy = this.tmpDummy;
    const ringArr = this.buriedCacheRingMetaAttr.array as Float32Array;

    let activeCount = 0;
    let crateIdx = 0;

    for (const hb of this.buriedCacheHitboxes.values()) {
      hb.visible = false;
      hb.position.set(0, -200, 0);
      hb.scale.set(0, 0, 0);
    }

    const maxSlots = Math.min(this.buriedCacheCapacity, caches.length);
    for (let i = 0; i < maxSlots; i++) {
      const c = caches[i];
      if (!c || !c.active || c.dug) continue;

      const gx = c.x;
      const gz = c.z;
      const gy = sampleSnowHeight(gx, gz);
      const discovered = Boolean(c.discovered);

      // Update raycast hitbox for click-to-dig / click-to-move
      const hb = this.buriedCacheHitboxes.get(c.id);
      if (hb) {
        hb.visible = true;
        hb.position.set(gx, gy + 0.78, gz);
        hb.scale.set(1, 1, 1);
        const info = hb.userData.interactable as InteractableHit | undefined;
        if (info) {
          info.x = gx;
          info.z = gz;
        }
      }

      // 1. Wind-sculpted snow mound dome
      const moundYaw = i * 2.08 + 0.35;
      dummy.position.set(gx, gy - 0.04, gz);
      dummy.rotation.set(0, moundYaw, 0);
      dummy.scale.set(1.18, 0.56, 1.02);
      dummy.updateMatrix();
      this.buriedCacheMoundMesh.setMatrixAt(activeCount, dummy.matrix);
      this.tmpColor.setHex(discovered ? 0xf2f8ff : 0xd6e8fb);
      this.buriedCacheMoundMesh.setColorAt(activeCount, this.tmpColor);

      // 2. Protruding tilted metal supply crate corner (3 parts in 1 InstancedMesh)
      const cosY = Math.cos(moundYaw);
      const sinY = Math.sin(moundYaw);
      const cx = gx + cosY * 0.36;
      const cz = gz - sinY * 0.36;
      const discoveredBob = discovered ? Math.sin(this.elapsedTime * 4.2 + c.pulsePhase) * 0.015 : 0;

      // 2a. Main tilted reinforced steel supply crate body corner poking through snowdrift
      dummy.position.set(cx, gy + 0.34 + discoveredBob, cz);
      dummy.rotation.set(0.38, moundYaw + 0.45, -0.34);
      dummy.scale.set(0.76, 0.56, 0.68);
      dummy.updateMatrix();
      this.buriedCacheCrateMesh.setMatrixAt(crateIdx, dummy.matrix);
      this.tmpColor.setHex(discovered ? 0x5c7260 : 0x46584d);
      this.buriedCacheCrateMesh.setColorAt(crateIdx, this.tmpColor);
      crateIdx++;

      // 2b. Dark iron corner reinforcement strap
      dummy.position.set(cx + cosY * 0.04, gy + 0.41 + discoveredBob, cz - sinY * 0.04);
      dummy.rotation.set(0.38, moundYaw + 0.45, -0.34);
      dummy.scale.set(0.8, 0.1, 0.72);
      dummy.updateMatrix();
      this.buriedCacheCrateMesh.setMatrixAt(crateIdx, dummy.matrix);
      this.tmpColor.setHex(0x27313d);
      this.buriedCacheCrateMesh.setColorAt(crateIdx, this.tmpColor);
      crateIdx++;

      // 2c. Brass / glowing gold corner clasp (shifts bright gold when husky discovers cache)
      dummy.position.set(cx + cosY * 0.14, gy + 0.52 + discoveredBob, cz - sinY * 0.14);
      dummy.rotation.set(0.38, moundYaw + 0.45, -0.34);
      dummy.scale.set(0.24, 0.16, 0.24);
      dummy.updateMatrix();
      this.buriedCacheCrateMesh.setMatrixAt(crateIdx, dummy.matrix);
      this.tmpColor.setHex(discovered ? 0xfde047 : 0xd97706);
      this.buriedCacheCrateMesh.setColorAt(crateIdx, this.tmpColor);
      crateIdx++;

      // 3. Ground indicator ring: subtle ice-cyan while undiscovered -> larger glowing gold ring when discovered
      const ringScale = discovered
        ? 1.24 + Math.sin(this.elapsedTime * 5.2 + c.pulsePhase) * 0.08
        : 0.92 + Math.sin(this.elapsedTime * 2.4 + c.pulsePhase) * 0.03;
      dummy.position.set(gx, gy + 0.056, gz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(ringScale, 1, ringScale);
      dummy.updateMatrix();
      this.buriedCacheRingMesh.setMatrixAt(activeCount, dummy.matrix);
      ringArr[activeCount * 3] = discovered ? 1.0 : 0.0;
      ringArr[activeCount * 3 + 1] = c.pulsePhase;
      ringArr[activeCount * 3 + 2] = 1.0;

      activeCount++;
    }

    const hasAny = activeCount > 0;
    this.buriedCacheMoundMesh.visible = hasAny;
    this.buriedCacheMoundMesh.count = activeCount;
    this.buriedCacheCrateMesh.visible = crateIdx > 0;
    this.buriedCacheCrateMesh.count = crateIdx;
    this.buriedCacheRingMesh.visible = hasAny;
    this.buriedCacheRingMesh.count = activeCount;

    if (hasAny) {
      this.buriedCacheMoundMesh.instanceMatrix.needsUpdate = true;
      if (this.buriedCacheMoundMesh.instanceColor) {
        this.buriedCacheMoundMesh.instanceColor.needsUpdate = true;
      }
      this.buriedCacheCrateMesh.instanceMatrix.needsUpdate = true;
      if (this.buriedCacheCrateMesh.instanceColor) {
        this.buriedCacheCrateMesh.instanceColor.needsUpdate = true;
      }
      this.buriedCacheRingMesh.instanceMatrix.needsUpdate = true;
      this.buriedCacheRingMetaAttr.needsUpdate = true;
    }
  }

  private updateDistressBeacons(state: GameStateSnapshot, dt: number): void {
    const distressList = state.distress ?? [];
    const dummy = this.tmpDummy;
    const smokeArr = this.distressSmokeMetaAttr.array as Float32Array;

    let activeSites = 0;
    let propIdx = 0;
    let smokeIdx = 0;

    // First default all hitboxes to hidden; re-enable active waiting ones below
    for (const hb of this.distressHitboxes.values()) {
      hb.visible = false;
      hb.position.set(0, -200, 0);
      hb.scale.set(0, 0, 0);
    }

    const maxSites = Math.min(this.distressCapacity, distressList.length);
    for (let s = 0; s < maxSites; s++) {
      const d = distressList[s];
      const isBeaconActive = d.status === 'waiting' && d.flareActive;
      if (!isBeaconActive) continue;

      const gx = d.x;
      const gz = d.z;
      const gy = sampleSnowHeight(gx, gz);

      // Update interactable hitbox cleanly
      const hb = this.distressHitboxes.get(d.id);
      if (hb) {
        hb.visible = true;
        hb.position.set(gx, gy + 1.3, gz);
        hb.scale.set(1, 1, 1);
        const info = hb.userData.interactable as InteractableHit | undefined;
        if (info) {
          info.x = gx;
          info.z = gz;
        }
      }

      // 1. Pulsing bright orange ground SOS beacon ring
      dummy.position.set(gx, gy + 0.06, gz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      this.distressRingMesh.setMatrixAt(activeSites, dummy.matrix);

      // 2. Distress camp props + upright flare canister (offset cleanly around human standing at gx, gz)
      const flareX = gx + 0.68;
      const flareZ = gz + 0.45;
      const writeProp = (
        px: number,
        py: number,
        pz: number,
        sx: number,
        sy: number,
        sz: number,
        rx: number,
        ry: number,
        rz: number,
        hex: number,
      ) => {
        dummy.position.set(px, py, pz);
        dummy.rotation.set(rx, ry, rz);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        this.distressPropMesh.setMatrixAt(propIdx, dummy.matrix);
        this.distressPropMesh.setColorAt(propIdx, this.tmpColor.setHex(hex));
        propIdx++;
      };

      // Upright signal flare canister & base collar
      writeProp(flareX, gy + 0.24, flareZ, 0.14, 0.48, 0.14, 0, 0.3, 0, 0xff4500);
      writeProp(flareX, gy + 0.05, flareZ, 0.28, 0.09, 0.28, 0, 0.3, 0, 0x1e293b);
      // Emergency rucksack / survival pack
      writeProp(gx - 0.84, gy + 0.26, gz - 0.34, 0.52, 0.52, 0.36, 0.08, 0.45, -0.06, 0xd97706);
      // Snow-dusted supply case
      writeProp(gx - 0.56, gy + 0.18, gz + 0.62, 0.64, 0.36, 0.44, 0, -0.32, 0, 0x475569);
      // Tilted bright-orange emergency tarp lean-to + ridge pole
      writeProp(gx - 1.04, gy + 0.62, gz - 0.78, 1.58, 0.08, 1.12, 0.58, 0.52, 0, 0xea580c);
      writeProp(gx - 1.04, gy + 0.44, gz - 0.78, 0.09, 0.92, 0.09, 0, 0.52, 0.14, 0x334155);

      // 3. Flashing red-orange strobe bulb atop flare canister
      const strobeWave = Math.sin(this.elapsedTime * 11.5 + s * 2.1);
      const strobeFlash = strobeWave > 0.25 ? 1.0 : 0.42;
      const bulbScale = 0.88 + strobeFlash * 0.48;
      dummy.position.set(flareX, gy + 0.56, flareZ);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(bulbScale);
      dummy.updateMatrix();
      this.distressBulbMesh.setMatrixAt(activeSites, dummy.matrix);
      this.tmpColor.setHex(strobeWave > 0.25 ? 0xffbb55 : 0xff3b00);
      this.distressBulbMesh.setColorAt(activeSites, this.tmpColor);

      // 4. Flare tip billboarded strobe halo (1 slot) + 14 rising orange signal smoke puffs
      dummy.position.set(flareX, gy + 0.58, flareZ);
      dummy.rotation.set(0, 0, 0);
      const haloSc = 1.15 + strobeFlash * 1.15;
      dummy.scale.set(haloSc, haloSc, 1);
      dummy.updateMatrix();
      this.distressSmokeMesh.setMatrixAt(smokeIdx, dummy.matrix);
      this.tmpColor.setHex(strobeWave > 0.25 ? 0xffaa33 : 0xff4500);
      this.distressSmokeMesh.setColorAt(smokeIdx, this.tmpColor);
      smokeArr[smokeIdx * 2] = 0.58 + strobeFlash * 0.34;
      smokeArr[smokeIdx * 2 + 1] = this.elapsedTime * 1.4;
      smokeIdx++;

      const windX = state.weather.windX;
      const windZ = state.weather.windZ;
      const baseOffset = s * this.distressSmokePuffsPerSite;
      for (let p = 0; p < this.distressSmokePuffsPerSite; p++) {
        const slot = this.distressSmokeSlots[baseOffset + p];
        if (!slot) continue;
        slot.phase = (slot.phase + dt * slot.speed) % 1;
        slot.roll += slot.rollSpeed * dt;
        const t = slot.phase;
        const rise = 0.35 + t * 10.2;
        const bend = t * t * (2.2 + state.weather.stormIntensity * 1.6);
        const swirlX = Math.sin(this.elapsedTime * 2.1 + slot.swirlPhase + t * 4.5) * slot.swirlAmp * (0.4 + t * 1.4);
        const swirlZ = Math.cos(this.elapsedTime * 1.8 + slot.swirlPhase + t * 4.0) * slot.swirlAmp * (0.4 + t * 1.4);
        const sc = slot.baseScale + (slot.maxScale - slot.baseScale) * Math.pow(t, 0.72);
        const fadeIn = Math.min(1, t / 0.12);
        const fadeOut = 1 - Math.pow(t, 1.45);
        const alpha = fadeIn * fadeOut * 0.68;

        dummy.position.set(
          flareX + windX * bend + swirlX,
          gy + 0.52 + rise,
          flareZ + windZ * bend + swirlZ,
        );
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(sc, sc, 1);
        dummy.updateMatrix();
        this.distressSmokeMesh.setMatrixAt(smokeIdx, dummy.matrix);
        this.tmpColor
          .copy(this.tmpDistressSmokeBase)
          .lerp(this.tmpDistressSmokeTop, Math.min(1, t * 1.15));
        this.distressSmokeMesh.setColorAt(smokeIdx, this.tmpColor);
        smokeArr[smokeIdx * 2] = alpha;
        smokeArr[smokeIdx * 2 + 1] = slot.roll;
        smokeIdx++;
      }

      activeSites++;
    }

    const hasAny = activeSites > 0;
    this.distressRingMesh.visible = hasAny;
    this.distressRingMesh.count = activeSites;
    this.distressPropMesh.visible = hasAny;
    this.distressPropMesh.count = propIdx;
    this.distressBulbMesh.visible = hasAny;
    this.distressBulbMesh.count = activeSites;
    this.distressSmokeMesh.visible = hasAny;
    this.distressSmokeMesh.count = smokeIdx;

    if (hasAny) {
      this.distressRingMesh.instanceMatrix.needsUpdate = true;
      this.distressPropMesh.instanceMatrix.needsUpdate = true;
      if (this.distressPropMesh.instanceColor) this.distressPropMesh.instanceColor.needsUpdate = true;
      this.distressBulbMesh.instanceMatrix.needsUpdate = true;
      if (this.distressBulbMesh.instanceColor) this.distressBulbMesh.instanceColor.needsUpdate = true;
      this.distressSmokeMesh.instanceMatrix.needsUpdate = true;
      if (this.distressSmokeMesh.instanceColor) this.distressSmokeMesh.instanceColor.needsUpdate = true;
      this.distressSmokeMetaAttr.needsUpdate = true;
    }
  }

  private updateWolves(state: GameStateSnapshot): void {
    const wolves = state.wolves ?? [];
    const dummy = this.tmpDummy;
    const parentMat = this.tmpMatrixA;
    const localMat = this.tmpMatrixB;
    const worldMat = this.tmpMatrixC;
    const ringArr = this.wolfRingAttr.array as Float32Array;

    let bodyIdx = 0;
    let eyeIdx = 0;
    let ringIdx = 0;

    // Default all wolf hitboxes hidden; enable active wolves below
    for (const hb of this.wolfHitboxes.values()) {
      hb.visible = false;
      hb.position.set(0, -200, 0);
      hb.scale.set(0, 0, 0);
    }

    const maxWolves = Math.min(this.wolfCapacity, wolves.length);
    for (let i = 0; i < maxWolves; i++) {
      const w = wolves[i];
      if (!w || w.behavior === 'inactive') continue;

      const gy = sampleSnowHeight(w.x, w.z);

      // Update wolf hitbox so clicking repels the wolf cleanly
      const hb = this.wolfHitboxes.get(w.id);
      if (hb) {
        hb.visible = true;
        hb.position.set(w.x, gy + 0.9, w.z);
        hb.scale.set(1, 1, 1);
        const info = hb.userData.interactable as InteractableHit | undefined;
        if (info) {
          info.x = w.x;
          info.z = w.z;
        }
      }

      const isStalking = w.behavior === 'stalk';
      const isFleeing = w.behavior === 'flee';
      const stride = Math.sin(w.runPhase);
      const strideOpp = Math.sin(w.runPhase + Math.PI);
      const strideAmp = isFleeing ? 0.62 : isStalking ? 0.46 : 0.34;
      const bodyBob = Math.abs(stride) * (isFleeing ? 0.11 : 0.06);
      const crouchY = isStalking ? -0.07 : 0.0;
      const bodyPitch = isStalking ? 0.08 : isFleeing ? -0.06 : 0;

      // Wolf root transform (local +Z = forward, rotation.y = w.facing)
      dummy.position.set(w.x, gy + bodyBob + crouchY, w.z);
      dummy.rotation.set(bodyPitch, w.facing, 0);
      dummy.scale.set(1.28, 1.28, 1.28);
      dummy.updateMatrix();
      parentMat.copy(dummy.matrix);

      const writePart = (
        lx: number,
        ly: number,
        lz: number,
        sx: number,
        sy: number,
        sz: number,
        rx: number,
        ry: number,
        rz: number,
        hex: number,
      ) => {
        dummy.position.set(lx, ly, lz);
        dummy.rotation.set(rx, ry, rz);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        worldMat.multiplyMatrices(parentMat, dummy.matrix);
        this.wolfBodyMesh.setMatrixAt(bodyIdx, worldMat);
        this.wolfBodyMesh.setColorAt(bodyIdx, this.tmpColor.setHex(hex));
        bodyIdx++;
      };

      const furDark = isStalking ? 0x2c3747 : 0x3b485b;
      const furMid = 0x52637a;
      const furFrost = 0xa8c0d8;

      // 1. Torso
      writePart(0, 0.56, 0.0, 0.46, 0.38, 1.04, 0, 0, 0, furMid);
      // 2. Frosted shoulder ruff / mane
      writePart(0, 0.64, 0.34, 0.54, 0.44, 0.44, 0.08, 0, 0, furFrost);
      // 3. Head
      const headPitch = isStalking ? 0.18 : 0.04;
      writePart(0, 0.74, 0.68, 0.36, 0.32, 0.40, headPitch, 0, 0, furMid);
      // 4. Snout / muzzle
      writePart(0, 0.68, 0.96, 0.20, 0.17, 0.32, headPitch, 0, 0, furDark);
      // 5 & 6. Pointed ears
      writePart(-0.13, 0.95, 0.63, 0.09, 0.19, 0.10, 0.12, 0, 0.20, furDark);
      writePart(0.13, 0.95, 0.63, 0.09, 0.19, 0.10, 0.12, 0, -0.20, furDark);
      // 7. Bushy frosted tail
      const tailPitch = isFleeing ? -0.72 : isStalking ? 0.12 : -0.28;
      const tailWag = Math.sin(w.runPhase * 0.7 + i) * 0.22;
      writePart(0, 0.60, -0.72, 0.15, 0.15, 0.58, tailPitch, tailWag, 0, furFrost);

      // 8..11. Four quadruped legs pivoting cleanly at hips/shoulders
      const legHalf = 0.24;
      const writeLeg = (hx: number, hy: number, hz: number, angleX: number) => {
        const sinA = Math.sin(angleX);
        const cosA = Math.cos(angleX);
        const ly = hy - cosA * legHalf;
        const lz = hz - sinA * legHalf;
        writePart(hx, ly, lz, 0.12, 0.48, 0.14, angleX, 0, 0, furDark);
      };
      writeLeg(-0.17, 0.46, 0.36, stride * strideAmp);
      writeLeg(0.17, 0.46, 0.36, strideOpp * strideAmp);
      writeLeg(-0.17, 0.46, -0.36, strideOpp * strideAmp);
      writeLeg(0.17, 0.46, -0.36, stride * strideAmp);

      // Eerie glowing neon-green eyes (2 instances per active wolf)
      const eyeScale = 1.0 + w.alertLevel * 0.42;
      for (const ex of [-0.105, 0.105]) {
        dummy.position.set(ex, 0.79, 0.87);
        dummy.rotation.set(headPitch, 0, 0);
        dummy.scale.set(eyeScale, eyeScale, eyeScale);
        dummy.updateMatrix();
        localMat.copy(dummy.matrix);
        worldMat.multiplyMatrices(parentMat, localMat);
        this.wolfEyeMesh.setMatrixAt(eyeIdx, worldMat);
        eyeIdx++;
      }

      // Ground telegraph warning ring during prowl / stalk
      if (w.behavior === 'prowl' || w.behavior === 'stalk') {
        const ringScale = 0.92 + w.alertLevel * 0.26;
        dummy.position.set(w.x, gy + 0.055, w.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(ringScale, 1, ringScale);
        dummy.updateMatrix();
        this.wolfRingMesh.setMatrixAt(ringIdx, dummy.matrix);
        ringArr[ringIdx * 2] = w.alertLevel;
        ringArr[ringIdx * 2 + 1] = 1.0;
        ringIdx++;
      }
    }

    const hasWolves = bodyIdx > 0;
    this.wolfBodyMesh.visible = hasWolves;
    this.wolfBodyMesh.count = bodyIdx;
    this.wolfEyeMesh.visible = eyeIdx > 0;
    this.wolfEyeMesh.count = eyeIdx;
    this.wolfRingMesh.visible = ringIdx > 0;
    this.wolfRingMesh.count = ringIdx;

    if (hasWolves) {
      this.wolfBodyMesh.instanceMatrix.needsUpdate = true;
      if (this.wolfBodyMesh.instanceColor) this.wolfBodyMesh.instanceColor.needsUpdate = true;
      this.wolfEyeMesh.instanceMatrix.needsUpdate = true;
    }
    if (ringIdx > 0) {
      this.wolfRingMesh.instanceMatrix.needsUpdate = true;
      this.wolfRingAttr.needsUpdate = true;
    }
  }

  private updateIcequakeFissures(state: GameStateSnapshot, dt: number): void {
    const cracks = state.icequake?.cracks ?? [];
    const dummy = this.tmpDummy;
    const crackArr = this.iceCrackMetaAttr.array as Float32Array;
    const steamArr = this.iceSteamMetaAttr.array as Float32Array;

    let activeCracks = 0;
    let shardIdx = 0;
    let steamIdx = 0;

    const windX = state.weather.windX;
    const windZ = state.weather.windZ;
    const maxCracks = Math.min(this.iceCrackCapacity, cracks.length);

    for (let c = 0; c < maxCracks; c++) {
      const crack = cracks[c];
      if (!crack || crack.intensity <= 0.01) continue;

      const intensity = Math.min(1, crack.intensity);
      const gy = sampleSnowHeight(crack.x, crack.z);

      // 1. Jagged abyssal glowing cyan-blue fissure plane resting flush on ground (y ≈ 0.05..0.07)
      dummy.position.set(crack.x, gy + 0.06, crack.z);
      dummy.rotation.set(0, -crack.angle, 0);
      dummy.scale.set(crack.length, 1, 1.85 + intensity * 0.72);
      dummy.updateMatrix();
      this.iceCrackMesh.setMatrixAt(activeCracks, dummy.matrix);
      crackArr[activeCracks * 2] = intensity;
      crackArr[activeCracks * 2 + 1] = c * 1.73 + 0.5;
      activeCracks++;

      // Direction vectors along & perpendicular to the crack
      const dirX = Math.cos(crack.angle);
      const dirZ = Math.sin(crack.angle);
      const perpX = -dirZ;
      const perpZ = dirX;

      // 2. Jagged glacial ice shards erupting along both edges of the trench (6 per crack)
      for (let k = 0; k < 6; k++) {
        const along = (-0.38 + (k / 5) * 0.76) * crack.length;
        const side = k % 2 === 0 ? 1 : -1;
        const edgeDist = (0.28 + (k % 3) * 0.11) * (0.55 + intensity * 0.65);
        const sx = crack.x + dirX * along + perpX * side * edgeDist;
        const sz = crack.z + dirZ * along + perpZ * side * edgeDist;
        const sy = sampleSnowHeight(sx, sz) + 0.08 * intensity;
        const hScale = (0.85 + (k % 3) * 0.45) * intensity;
        const wScale = (0.45 + (k % 2) * 0.2) * intensity;

        dummy.position.set(sx, sy + hScale * 0.14, sz);
        dummy.rotation.set(side * 0.28, crack.angle + k * 0.9, side * 0.22);
        dummy.scale.set(wScale, hScale, wScale);
        dummy.updateMatrix();
        this.iceShardMesh.setMatrixAt(shardIdx, dummy.matrix);
        shardIdx++;
      }

      // 3. Rising frost steam wisps billowing out of the fissure (8 per crack)
      const baseSteam = c * this.iceSteamPerCrack;
      for (let s = 0; s < this.iceSteamPerCrack; s++) {
        const slot = this.iceSteamSlots[baseSteam + s];
        if (!slot) continue;
        slot.phase = (slot.phase + dt * slot.speed) % 1;
        slot.roll += slot.rollSpeed * dt;
        const t = slot.phase;
        const along = slot.alongT * crack.length;
        const bx = crack.x + dirX * along + perpX * slot.lateralOffset + windX * t * 0.9;
        const bz = crack.z + dirZ * along + perpZ * slot.lateralOffset + windZ * t * 0.9;
        const by = sampleSnowHeight(bx, bz) + 0.16 + t * (1.8 + intensity * 1.4);
        const sc = (slot.baseScale + (slot.maxScale - slot.baseScale) * t) * (0.5 + intensity * 0.6);
        const fade = Math.sin(t * Math.PI) * intensity * 0.56;

        dummy.position.set(bx, by, bz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(sc, sc, 1);
        dummy.updateMatrix();
        this.iceSteamMesh.setMatrixAt(steamIdx, dummy.matrix);
        this.tmpColor.copy(this.tmpIceSteamCyan).lerp(this.tmpIceSteamPale, t * 0.65);
        this.iceSteamMesh.setColorAt(steamIdx, this.tmpColor);
        steamArr[steamIdx * 2] = fade;
        steamArr[steamIdx * 2 + 1] = slot.roll;
        steamIdx++;
      }
    }

    const hasCracks = activeCracks > 0;
    this.iceCrackMesh.visible = hasCracks;
    this.iceCrackMesh.count = activeCracks;
    this.iceShardMesh.visible = shardIdx > 0;
    this.iceShardMesh.count = shardIdx;
    this.iceSteamMesh.visible = steamIdx > 0;
    this.iceSteamMesh.count = steamIdx;

    if (hasCracks) {
      this.iceCrackMesh.instanceMatrix.needsUpdate = true;
      this.iceCrackMetaAttr.needsUpdate = true;
      this.iceShardMesh.instanceMatrix.needsUpdate = true;
      this.iceSteamMesh.instanceMatrix.needsUpdate = true;
      if (this.iceSteamMesh.instanceColor) this.iceSteamMesh.instanceColor.needsUpdate = true;
      this.iceSteamMetaAttr.needsUpdate = true;
    }
  }

  private updateLandmarkVisual(
    visual: LandmarkVisual,
    node: ResourceNodeState,
    state: GameStateSnapshot,
    dt: number,
  ): void {
    const slot = visual.slotIndex;
    const groundAlphas = this.landmarkGroundRingAlphaAttr.array as Float32Array;
    const accentAlphas = this.landmarkAccentRingAlphaAttr.array as Float32Array;
    const dummy = this.tmpDummy;

    visual.root.visible = node.active;
    visual.hitbox.visible = node.active;
    visual.hitbox.position.y = node.active ? 1.4 : -200;
    if (visual.radarHitbox) {
      visual.radarHitbox.visible = node.active;
      visual.radarHitbox.position.y = node.active ? 6.4 : -200;
    }

    if (!node.active) {
      if (visual.beaconLight) visual.beaconLight.intensity = 0;
      if (visual.radarPulseMesh) visual.radarPulseMesh.visible = false;
      if (slot < groundAlphas.length) {
        groundAlphas[slot] = 0;
        accentAlphas[slot] = 0;
        dummy.position.set(0, -100, 0);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        this.landmarkGroundRingMesh.setMatrixAt(slot, dummy.matrix);
        this.landmarkAccentRingMesh.setMatrixAt(slot, dummy.matrix);
      }
      return;
    }

    const isHarvesting = state.player.harvestingNodeId === node.id;
    const depleted = node.remaining <= 0;
    const ratio = node.maxRemaining > 0 ? node.remaining / node.maxRemaining : 0;

    const targetScale = depleted ? 0.36 : 0.48 + 0.52 * ratio;
    const currentScale = (visual.pileGroup.scale.x + visual.pileGroup.scale.y) * 0.5;
    const nextScale = currentScale + (targetScale - currentScale) * Math.min(1, dt * 6);

    // v4.0 Chop impact squash-and-stretch recoil & micro-tremor
    if (visual.recoilTimer > 0) {
      visual.recoilTimer = Math.max(0, visual.recoilTimer - dt);
      const p = 1 - visual.recoilTimer / 0.28;
      const damp = Math.exp(-p * 3.8);
      const squash = Math.sin(p * Math.PI * 2.5) * damp * 0.22;
      visual.pileGroup.scale.set(
        nextScale * (1 + squash),
        nextScale * (1 - squash * 1.15),
        nextScale * (1 + squash),
      );
      const jitter = Math.sin(p * 38.0) * 0.08 * (1 - p);
      visual.pileGroup.position.set(jitter, 0, Math.cos(p * 32.0) * 0.06 * (1 - p));
    } else {
      visual.pileGroup.scale.set(nextScale, nextScale, nextScale);
      visual.pileGroup.position.set(0, 0, 0);
    }

    const pulse = 0.5 + 0.5 * Math.sin(this.elapsedTime * (isHarvesting ? 7.5 : 2.6));
    const ringHex = depleted ? 0x64748b : getRingHexForResource(node.resource);
    if (slot < groundAlphas.length) {
      this.tmpColor.setHex(ringHex);
      this.landmarkGroundRingMesh.setColorAt(slot, this.tmpColor);
      this.landmarkAccentRingMesh.setColorAt(slot, this.tmpColor);

      if (depleted) {
        groundAlphas[slot] = 0.22;
        accentAlphas[slot] = 0.08;
      } else if (isHarvesting) {
        groundAlphas[slot] = 0.72 + pulse * 0.28;
        accentAlphas[slot] = 0.68 + pulse * 0.28;
        visual.accentYaw += dt * 2.4;
      } else {
        groundAlphas[slot] = 0.36 + pulse * 0.2;
        accentAlphas[slot] = 0.16 + pulse * 0.12;
        visual.accentYaw += dt * 0.45;
      }

      const r = visual.blueprint.radius;
      dummy.position.set(visual.blueprint.x, visual.baseY + 0.05, visual.blueprint.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(r, 1, r);
      dummy.updateMatrix();
      this.landmarkGroundRingMesh.setMatrixAt(slot, dummy.matrix);

      dummy.position.set(visual.blueprint.x, visual.baseY + 0.06, visual.blueprint.z);
      dummy.rotation.set(0, visual.accentYaw, 0);
      dummy.scale.set(r, 1, r);
      dummy.updateMatrix();
      this.landmarkAccentRingMesh.setMatrixAt(slot, dummy.matrix);
    }

    const showProgress = node.gatherProgress > 0.005 && !depleted;
    visual.progressMesh.visible = showProgress;
    if (showProgress) {
      visual.progressUniforms.uProgress.value = node.gatherProgress;
      visual.progressUniforms.uPulse.value = this.elapsedTime;
      visual.progressMesh.position.y = 3.25 + Math.sin(this.elapsedTime * 4.0) * 0.08;
    }

    if (node.kind === 'airdrop' && visual.crateGroup && visual.parachuteGroup) {
      const dropT = Math.max(0, Math.min(1, node.dropProgress));
      const altitude = (1 - dropT) * (1 - dropT) * 26.0;
      visual.crateGroup.position.y = altitude;

      if (dropT < 0.995) {
        const sway = Math.sin(this.elapsedTime * 2.4) * 0.14 * (1 - dropT * 0.5);
        visual.crateGroup.rotation.z = sway;
        visual.crateGroup.rotation.x = Math.cos(this.elapsedTime * 1.9) * 0.09 * (1 - dropT * 0.5);
        visual.parachuteGroup.visible = true;
        visual.parachuteGroup.scale.set(1, 1, 1);
        visual.parachuteGroup.position.set(0, 0, 0);
        visual.parachuteGroup.rotation.set(0, this.elapsedTime * 0.25, 0);
      } else {
        visual.crateGroup.rotation.z *= 0.85;
        visual.crateGroup.rotation.x *= 0.85;
        visual.parachuteGroup.visible = true;
        visual.parachuteGroup.position.set(1.6, -2.55, -0.8);
        visual.parachuteGroup.rotation.set(0.95, 0.4, -0.55);
        visual.parachuteGroup.scale.set(0.75, 0.32, 0.75);
      }

      const flarePulse = 0.65 + 0.35 * Math.sin(this.elapsedTime * 8.5);
      if (visual.beaconLight) {
        visual.beaconLight.intensity = depleted ? 0.5 : 3.2 * flarePulse;
      }
      if (visual.flareBeam && visual.flareBeamMat) {
        visual.flareBeam.visible = !depleted;
        visual.flareBeamMat.opacity = (0.18 + 0.14 * flarePulse) * (depleted ? 0.2 : 1);
        visual.flareBeam.scale.set(
          0.92 + 0.16 * flarePulse,
          1,
          0.92 + 0.16 * flarePulse,
        );
      }
    } else if (node.kind === 'metro') {
      if (visual.metroFloorUniforms) {
        visual.metroFloorUniforms.uTime.value = this.elapsedTime;
        visual.metroFloorUniforms.uSheltered.value = state.player.inMetroShelter ? 1.0 : 0.0;
      }
      if (visual.beaconMat) {
        const glow = 0.82 + 0.18 * Math.sin(this.elapsedTime * 3.4);
        visual.beaconMat.color.setRGB(glow, glow, glow);
      }
    } else if (node.kind === 'radar_station') {
      const radar = state.radarStation;
      const calibrated = radar?.calibrated ? 1.0 : 0.0;
      const scanPulse = radar ? THREE.MathUtils.clamp(radar.scanPulse, 0, 1) : 0.0;

      if (visual.radarDomeGroup) {
        visual.radarDomeGroup.rotation.y += dt * (0.28 + calibrated * 0.2 + scanPulse * 1.15);
      }
      if (visual.radarDomeMat) {
        visual.radarDomeMat.emissiveIntensity =
          0.18 + calibrated * 0.26 + scanPulse * 0.65 + 0.06 * Math.sin(this.elapsedTime * 3.2);
      }
      if (visual.radarSweepGroup) {
        visual.radarSweepGroup.rotation.y += dt * (0.82 + calibrated * 0.35 + scanPulse * 2.15);
      }
      if (visual.radarSweepUniforms) {
        visual.radarSweepUniforms.uTime.value = this.elapsedTime;
        visual.radarSweepUniforms.uPulse.value = scanPulse;
        visual.radarSweepUniforms.uCalibrated.value = calibrated;
      }
      if (visual.radarPulseMesh && visual.radarPulseUniforms) {
        const showPulse = calibrated > 0.5 || scanPulse > 0.01;
        visual.radarPulseMesh.visible = showPulse;
        if (showPulse) {
          visual.radarPulseUniforms.uTime.value = this.elapsedTime;
          visual.radarPulseUniforms.uPulse.value = scanPulse;
          visual.radarPulseUniforms.uCalibrated.value = calibrated;
        }
      }
      if (visual.beaconMat) {
        const strobe = Math.sin(this.elapsedTime * (calibrated > 0.5 ? 9.5 : 5.8)) > 0.15 ? 1.0 : 0.28;
        visual.beaconMat.color.setHex(scanPulse > 0.25 ? 0xe0f7ff : 0x38bdf8);
        visual.beaconMat.color.multiplyScalar(0.55 + strobe * (0.65 + scanPulse * 0.4));
      }
    } else if (visual.beaconMat) {
      const glow = depleted
        ? 0.4
        : 0.8 + 0.2 * Math.sin(this.elapsedTime * 3.8 + visual.blueprint.x);
      visual.beaconMat.color.setHex(
        node.kind === 'pharmacy'
          ? 0xff3b3b
          : node.kind === 'supermarket'
            ? 0x34d399
            : 0xf59e0b,
      );
      visual.beaconMat.color.multiplyScalar(glow);
    }
  }

  public dispose(): void {
    this.scene.remove(this.root);
    for (const geo of this.disposableGeometries) geo.dispose();
    for (const mat of this.disposableMaterials) mat.dispose();
    for (const tex of this.disposableTextures) tex.dispose();
    this.disposableGeometries.length = 0;
    this.disposableMaterials.length = 0;
    this.disposableTextures.length = 0;
    this.interactables.length = 0;
    this.landmarks.clear();
    this.distressHitboxes.clear();
    this.wolfHitboxes.clear();
    this.buriedCacheHitboxes.clear();
    this.distressSmokeSlots.length = 0;
    this.iceSteamSlots.length = 0;
    this.auroraIceTideBlend = 0;
    this.auroraReflectionPhase = 0;
    this.lastWeatherAuroraPhase = -1;
    this.lastAuroraIntensity = 0;
    this.lastPorchReflectionBase = 0;
    this.lastFissureReflectionBase = 0;
    this.groundUniforms.uAuroraStrength.value = 0;
    this.groundUniforms.uAuroraGlow.value = 0;
    this.groundUniforms.uAuroraPhase.value = 0;
    this.groundUniforms.uAuroraReduced.value = 0;
    this.iceCrackUniforms.uAuroraGlow.value = 0;
    this.iceCrackUniforms.uAuroraPhase.value = 0;
    this.iceCrackUniforms.uAuroraReduced.value = 0;
    this.windBunkerRef = null;
    this.windWeatherRef = null;
    this.litBraziersView.length = 0;
  }
}
