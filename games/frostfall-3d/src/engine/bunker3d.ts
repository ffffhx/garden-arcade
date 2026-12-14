import * as THREE from 'three';
import {
  BRAZIER_BLUEPRINTS,
  BUNKER_BOUNDS,
  FLARE_SPEC,
  RESCUE_LANDING,
  RESOURCE_META,
  WINDOW_BLUEPRINTS,
} from '../config';
import type {
  EaveMeltDebugInfo,
  FacilityKey,
  FacilityTier,
  GameEvent,
  GameStateSnapshot,
  InteractableHit,
  ResourceType,
  RoofMeltDebugInfo,
} from '../types';
import { getPbrTextures, type PbrTextureSet } from './textures';

interface BoxInstanceSpec {
  pos: [number, number, number];
  scale: [number, number, number];
  rot?: [number, number, number];
  color?: number;
}

interface EmberParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  baseScale: number;
  seed: number;
  r: number;
  g: number;
  b: number;
  inFurnaceSpace: boolean;
}

interface BurstParticle {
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
  baseScale: number;
  gravity: number;
  rotSpeed: number;
  r: number;
  g: number;
  b: number;
}

interface PulseRingParticle {
  x: number;
  y: number;
  z: number;
  rotY: number;
  vertical: boolean;
  life: number;
  maxLife: number;
  maxScale: number;
  r: number;
  g: number;
  b: number;
}

interface PuffParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  startScale: number;
  growScale: number;
  maxOpacity: number;
  cutawayDamp: boolean;
  r: number;
  g: number;
  b: number;
}

interface EaveIcicleSpec {
  x: number;
  y: number;
  z: number;
  len: number;
  radiusScale: number;
  threshold: number;
  rotY: number;
}

interface WindowRig {
  id: string;
  side: 'west' | 'east' | 'south_east';
  x: number;
  z: number;
  inwardX: number;
  inwardZ: number;
  root: THREE.Group;
  glassMesh: THREE.Mesh;
  frostMat: THREE.ShaderMaterial;
  shardsMesh: THREE.InstancedMesh;
  alertFrameMat: THREE.MeshBasicMaterial;
  alertFrameMesh: THREE.InstancedMesh;
  planksMesh: THREE.InstancedMesh;
  nailsMesh: THREE.InstancedMesh;
  mistTimer: number;
  currentFrost: number;
  currentBroken: number;
  repairMeltPulse: number;
  hitbox: THREE.Mesh;
}

interface StockpileSlot {
  type: ResourceType;
  slotIndex: number;
  pos: [number, number, number];
  rotY: number;
  targetScale: number;
  currentScale: number;
}

interface CutawayMatEntry {
  mat: THREE.MeshStandardMaterial;
  baseOpacity: number;
}

interface FlareTrailParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  startScale: number;
  growScale: number;
  maxOpacity: number;
  r: number;
  g: number;
  b: number;
}

interface RisingSparkParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  baseScale: number;
  seed: number;
  r: number;
  g: number;
  b: number;
}

interface RoofDriftBaseSpec {
  pos: [number, number, number];
  scale: [number, number, number];
  isRidge: boolean;
}

interface EavesMistSlot {
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  outX: number;
  outZ: number;
  phase: number;
  speed: number;
  baseScale: number;
  growScale: number;
  maxOpacity: number;
  isChimneyShimmer?: boolean;
  isPorchHalo?: boolean;
  porchSlotIndex?: number;
}

interface EaveDripAnchor {
  x: number;
  y: number;
  z: number;
  warmWeight: number;
  frontIcicleIndex: number;
}

interface EaveDripParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vy: number;
  baseScale: number;
  warmMix: number;
  seed: number;
  r: number;
  g: number;
  b: number;
}

interface EaveSplashParticle {
  active: boolean;
  x: number;
  z: number;
  age: number;
  maxAge: number;
  maxScale: number;
  warmMix: number;
}

const HELI_START = new THREE.Vector3(-10.5, 22.0, -7.5);
const HELI_HOVER = new THREE.Vector3(RESCUE_LANDING.padX - 0.9, 4.4, RESCUE_LANDING.padZ - 0.8);
const HELI_TOUCHDOWN = new THREE.Vector3(RESCUE_LANDING.padX, 0.25, RESCUE_LANDING.padZ);

const EMBER_POOL_SIZE = 44;
const CHIMNEY_SPARK_POOL_SIZE = 64;
const BRAZIER_SPARK_POOL_SIZE = 44;
const EAVES_MIST_BASE_COUNT = 16;
const CHIMNEY_SHIMMER_COUNT = 8;
const PORCH_HALO_COUNT = 3;
const EAVES_MIST_POOL_SIZE = EAVES_MIST_BASE_COUNT + CHIMNEY_SHIMMER_COUNT + PORCH_HALO_COUNT;
const EAVE_DRIP_POOL_SIZE = 18;
const EAVE_SPLASH_POOL_SIZE = 10;
const EAVE_MELT_INSTANCE_COUNT = EAVE_DRIP_POOL_SIZE + EAVE_SPLASH_POOL_SIZE;
const EAVE_DRIP_GRAVITY = 9.0;
const EAVE_DRIP_GROUND_Y = 0.06;
const EAVE_DRIP_CUTAWAY_HIDE_THRESHOLD = 0.35;
const EAVE_DRIP_REDUCED_SPEED_SCALE = 0.38;
const BRAZIER_SHIMMER_PER_UNIT = 2;
const PUFF_POOL_SIZE = 88;
const BURST_POOL_SIZE = 96;
const PULSE_RING_POOL_SIZE = 16;
const FLARE_TRAIL_POOL_SIZE = 52;

// ============================================================================
// GLSL Shaders (WebGL2 / Three.js 0.175 compatible)
// ============================================================================

const WINDOW_FROST_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const WINDOW_FROST_FRAG = /* glsl */ `
uniform float uFrost;
uniform float uWarmth;
uniform float uBroken;
uniform float uTime;
uniform float uOpacity;

varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(127.31, 311.73));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += amp * vnoise(p);
    p = rot * p * 2.05 + vec2(11.3, 7.7);
    amp *= 0.5;
  }
  return v;
}

float dendriticFern(vec2 uv) {
  // 60-degree hexagonal ice crystal symmetry for dendritic frost ferns
  mat2 hex60 = mat2(0.5, -0.866025, 0.866025, 0.5);
  vec2 q = uv * 5.2;
  float r1 = 1.0 - abs(vnoise(q * vec2(1.0, 2.8)) * 2.0 - 1.0);
  vec2 q2 = hex60 * q;
  float r2 = 1.0 - abs(vnoise(q2 * vec2(1.0, 2.8) + vec2(3.1, 1.7)) * 2.0 - 1.0);
  vec2 q3 = hex60 * q2;
  float r3 = 1.0 - abs(vnoise(q3 * vec2(1.0, 2.8) + vec2(5.4, 2.9)) * 2.0 - 1.0);
  float ridges = max(max(pow(r1, 3.0), pow(r2, 3.0)), pow(r3, 3.0));

  // Fine crystalline side-needles
  float fine = 1.0 - abs(vnoise(uv * 17.5 + vec2(r1 * 2.2, r2 * 2.2)) * 2.0 - 1.0);
  return clamp(ridges * 0.72 + pow(fine, 3.2) * 0.48, 0.0, 1.0);
}

void main() {
  if (uOpacity <= 0.01) discard;

  vec2 p = vUv * 2.0 - 1.0;

  // Jagged shatter hole when window is broken
  float crackGlow = 0.0;
  if (uBroken > 0.02) {
    float ang = atan(p.y, p.x);
    float jagged = 0.58 + 0.16 * sin(ang * 7.0 + 0.4) + 0.11 * cos(ang * 13.0 - 0.8) + 0.06 * sin(ang * 19.0);
    float distC = length(p * vec2(0.95, 1.05));
    float holeRad = jagged * clamp(uBroken, 0.0, 1.0);
    if (distC < holeRad) {
      discard;
    }
    crackGlow = smoothstep(0.16, 0.0, distC - holeRad) * uBroken;
  }

  // Distance from frame border (0 at edges, 1 at pane center)
  float edgeDist = min(1.0 - abs(p.x), 1.0 - abs(p.y));
  // Slight frost nucleation along the wood cross mullions
  float mullionDist = min(abs(p.x), abs(p.y));
  float mullionNuc = smoothstep(0.24, 0.0, mullionDist) * 0.24;

  // Domain-warped dendritic crystal growth inward from frame
  float baseFbm = fbm(p * 3.4 + vec2(1.7, -2.3));
  vec2 warpUv = p + vec2(baseFbm - 0.5) * 0.22;
  float dendrite = dendriticFern(warpUv);

  float creepField = (1.0 - edgeDist) + mullionNuc + dendrite * 0.36 + baseFbm * 0.24;
  float frostThreshold = 1.24 - clamp(uFrost, 0.0, 1.0) * 1.18;

  // Solid frost crystal mask + delicate melting rime frontier
  float frostMask = smoothstep(frostThreshold, frostThreshold + 0.18, creepField);
  float rimeFront = smoothstep(frostThreshold - 0.12, frostThreshold + 0.04, creepField) * (1.0 - frostMask);

  // Warm interior hearth glow through clear glass
  float hearthFlicker = 0.92 + 0.08 * sin(uTime * 9.3 + p.x * 2.5) + 0.05 * cos(uTime * 15.1 + p.y * 3.0);
  float warmth = clamp(uWarmth, 0.0, 1.5);
  float centerGlow = smoothstep(1.25, 0.0, length(p * vec2(0.85, 1.0)));

  vec3 coldGlassCol = vec3(0.26, 0.44, 0.62);
  vec3 warmAmberCol = mix(vec3(0.92, 0.44, 0.10), vec3(1.0, 0.80, 0.38), centerGlow * 0.78);
  vec3 clearGlass = mix(coldGlassCol, warmAmberCol * hearthFlicker, clamp(warmth * 0.82, 0.0, 1.0));
  clearGlass *= (0.72 + warmth * 0.58);

  // Frosted crystalline ice color with backlit subsurface warmth
  float sparkle = pow(dendrite, 2.0) * (0.75 + 0.25 * sin(uTime * 3.2 + p.x * 16.0 + p.y * 12.0));
  vec3 frostBase = mix(vec3(0.68, 0.88, 0.98), vec3(0.96, 0.99, 1.0), clamp(dendrite * 0.85 + sparkle * 0.45, 0.0, 1.0));
  // Warm subsurface scatter along melting frost rim
  vec3 subsurface = vec3(1.0, 0.62, 0.22) * warmth * (1.0 - frostMask * 0.65) * 0.36;
  vec3 frostColor = frostBase + subsurface;

  vec3 col = mix(clearGlass, frostColor, frostMask);
  // Glistening wet-melt rime rim
  col += mix(vec3(0.74, 0.94, 1.0), vec3(1.0, 0.86, 0.55), clamp(warmth * 0.75, 0.0, 1.0)) * rimeFront * 0.58;
  // Bright icy crack edge when broken
  col += vec3(0.55, 0.92, 1.0) * crackGlow * 0.95;

  float alpha = mix(0.62 + clamp(warmth * 0.16, 0.0, 0.22), 0.94, frostMask);
  alpha = max(alpha, rimeFront * 0.72 + crackGlow * 0.95);
  alpha *= uOpacity;

  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.98));
}
`;

const FURNACE_HALO_VERT = /* glsl */ `
uniform float uSize;
varying vec2 vUv;
void main() {
  vUv = uv;
  float rootScale = length(vec3(modelViewMatrix[0][0], modelViewMatrix[0][1], modelViewMatrix[0][2]));
  vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mvCenter.xy += position.xy * uSize * rootScale;
  gl_Position = projectionMatrix * mvCenter;
}
`;

const FURNACE_HALO_FRAG = /* glsl */ `
uniform float uTime;
uniform float uHeat;
uniform float uFlare;

varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float ang = atan(p.y, p.x);
  float rays = 0.86
    + 0.09 * sin(ang * 5.0 + uTime * 3.4)
    + 0.06 * cos(ang * 9.0 - uTime * 5.8);
  float pulse = 0.92
    + 0.05 * sin(uTime * 11.5)
    + 0.03 * cos(uTime * 19.3);

  float core = exp(-r * r * 6.5);
  float midGlow = pow(clamp(1.0 - r, 0.0, 1.0), 2.3) * rays;
  float outerHalo = pow(clamp(1.0 - r, 0.0, 1.0), 1.35) * 0.35;

  float intensity = clamp(uHeat * 0.85 + uFlare * 1.15, 0.04, 2.2) * pulse;

  vec3 hotCore = vec3(1.0, 0.94, 0.72);
  vec3 warmOrange = vec3(1.0, 0.46, 0.08);
  vec3 deepAmber = vec3(0.82, 0.20, 0.03);

  vec3 col = deepAmber * outerHalo + warmOrange * midGlow + hotCore * core * (0.65 + uFlare * 0.8);
  float alpha = clamp((core * 0.72 + midGlow * 0.48 + outerHalo * 0.25) * intensity * 0.72, 0.0, 0.92);

  gl_FragColor = vec4(col * intensity, alpha);
}
`;

const BOILER_RING_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const BOILER_RING_FRAG = /* glsl */ `
uniform float uFuel;
uniform float uHeat;
uniform float uFlare;
uniform float uTime;

varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);

  // Outer bezel + dark recessed track + glowing fuel arc (sleek Frostpunk hearth-floor collar)
  float outerEdge = 0.93;
  float innerEdge = 0.74;
  if (r > 0.985 || r < 0.68) discard;

  float trackMask = smoothstep(innerEdge - 0.025, innerEdge, r) * (1.0 - smoothstep(outerEdge, outerEdge + 0.025, r));
  float bezelOuter = smoothstep(outerEdge - 0.015, outerEdge + 0.01, r) * (1.0 - smoothstep(outerEdge + 0.035, outerEdge + 0.055, r));
  float bezelInner = smoothstep(innerEdge - 0.055, innerEdge - 0.035, r) * (1.0 - smoothstep(innerEdge - 0.01, innerEdge + 0.015, r));
  float bezelMask = clamp(bezelOuter + bezelInner, 0.0, 1.0);

  // Clockwise angle starting from 12 o'clock (top = +Y)
  float theta = atan(p.x, p.y); // -PI..PI, 0 at top
  float normAng = fract(theta / 6.28318530718); // 0..1 clockwise from top

  float fuel = clamp(uFuel, 0.0, 1.0);
  // Crisp arc edge
  float arcMask = 1.0 - smoothstep(fuel - 0.008, fuel + 0.008, normAng);
  if (fuel <= 0.004) arcMask = 0.0;
  if (fuel >= 0.996) arcMask = 1.0;

  // 12 industrial boiler dial ticks around the ring
  float tickWave = abs(fract(normAng * 12.0 + 0.5) - 0.5);
  float tickLine = 1.0 - smoothstep(0.03, 0.06, tickWave);

  // Color ramp: icy cyan-blue (critical <=0.22) -> amber (medium ~0.48) -> fiery red-orange (hot/healthy >=0.75)
  vec3 colIce = vec3(0.18, 0.80, 1.0);
  vec3 colAmber = vec3(1.0, 0.68, 0.14);
  vec3 colHot = vec3(1.0, 0.30, 0.06);

  vec3 gaugeCol = mix(colIce, colAmber, smoothstep(0.18, 0.50, fuel));
  gaugeCol = mix(gaugeCol, colHot, smoothstep(0.50, 0.82, fuel));

  // Leading tip highlight along the active fuel level
  float tipDist = abs(normAng - fuel);
  float tipGlow = smoothstep(0.05, 0.0, tipDist) * step(0.02, fuel);
  gaugeCol += vec3(1.0, 0.92, 0.72) * tipGlow * 0.55;

  // Critical freezing pulse when fuel < 25%
  float critFactor = 1.0 - smoothstep(0.12, 0.28, fuel);
  float critPulse = 0.65 + 0.35 * sin(uTime * 8.5);
  gaugeCol = mix(gaugeCol, colIce * (0.9 + 0.5 * critPulse), critFactor * 0.65);

  // Stoke flare flash
  gaugeCol += vec3(1.0, 0.82, 0.38) * clamp(uFlare, 0.0, 1.0) * 0.75;

  // Center radial brightness inside ring band
  float bandCenter = 1.0 - abs((r - (innerEdge + outerEdge) * 0.5) / ((outerEdge - innerEdge) * 0.5));
  float bandShading = 0.78 + 0.34 * clamp(bandCenter, 0.0, 1.0);

  // Dark metallic track background
  vec3 trackBg = vec3(0.07, 0.10, 0.15) + vec3(0.06, 0.14, 0.22) * critFactor * critPulse;
  vec3 bezelCol = mix(vec3(0.76, 0.58, 0.28), vec3(0.45, 0.78, 0.96), critFactor * 0.5);

  // Subtle outer ambient halo around filled arc
  float outerHalo = smoothstep(0.98, 0.90, r) * smoothstep(0.84, 0.92, r) * arcMask * (0.35 + uHeat * 0.25 + uFlare * 0.35);

  vec3 activeCol = gaugeCol * bandShading * (1.15 + uHeat * 0.25 + uFlare * 0.45);
  vec3 trackCol = mix(trackBg, activeCol, arcMask);
  // Darken tick lines gently for dial readability
  trackCol *= (1.0 - tickLine * 0.28);

  vec3 finalCol = trackCol * trackMask + bezelCol * bezelMask + gaugeCol * outerHalo;
  float alpha = clamp(trackMask * (0.82 + arcMask * 0.16) + bezelMask * 0.92 + outerHalo * 0.65, 0.0, 0.98);

  if (alpha <= 0.01) discard;
  gl_FragColor = vec4(finalCol, alpha);
}
`;

const BILLBOARD_PUFF_VERT = /* glsl */ `
attribute float aOpacity;
attribute vec3 aColor;
varying vec2 vUv;
varying float vOpacity;
varying vec3 vColor;
void main() {
  vUv = uv;
  vOpacity = aOpacity;
  vColor = aColor;
  vec3 center = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float scale = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
  vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
  mvCenter.xy += position.xy * scale;
  gl_Position = projectionMatrix * mvCenter;
}
`;

const BILLBOARD_PUFF_FRAG = /* glsl */ `
uniform sampler2D uMap;
varying vec2 vUv;
varying float vOpacity;
varying vec3 vColor;
void main() {
  if (vOpacity <= 0.004) discard;
  vec4 tex = texture2D(uMap, vUv);
  float a = tex.a * vOpacity;
  if (a <= 0.004) discard;
  gl_FragColor = vec4(vColor * tex.rgb, a);
}
`;

const INSTANCED_GLOW_VERT = /* glsl */ `
attribute float aOpacity;
attribute vec3 aColor;
varying float vOpacity;
varying vec3 vColor;
void main() {
  vOpacity = aOpacity;
  vColor = aColor;
  vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const INSTANCED_GLOW_FRAG = /* glsl */ `
uniform float uBoost;
varying float vOpacity;
varying vec3 vColor;
void main() {
  if (vOpacity <= 0.004) discard;
  gl_FragColor = vec4(vColor * uBoost, vOpacity);
}
`;

const BRAZIER_BLUEPRINT_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const BRAZIER_BLUEPRINT_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 0.99 || r < 0.22) discard;

  float ang = atan(p.y, p.x) + uTime * 0.45;
  float dash = smoothstep(0.08, 0.22, sin(ang * 14.0));
  float outerRing = smoothstep(0.76, 0.81, r) * (1.0 - smoothstep(0.91, 0.96, r)) * dash;
  float innerRing = smoothstep(0.28, 0.32, r) * (1.0 - smoothstep(0.36, 0.40, r)) * 0.65;
  float pulse = 0.72 + 0.28 * sin(uTime * 3.4);

  vec3 col = mix(vec3(0.22, 0.78, 1.0), vec3(1.0, 0.72, 0.24), 0.35 + 0.25 * sin(uTime * 2.2));
  float alpha = clamp((outerRing * 0.88 + innerRing * 0.55) * pulse, 0.0, 0.95);
  if (alpha <= 0.01) discard;
  gl_FragColor = vec4(col * 1.25, alpha);
}
`;

const FLARE_BEACON_RING_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FLARE_BEACON_RING_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float angle = atan(p.y, p.x);
  float outer = exp(-pow((r - 0.80) / 0.06, 2.0));
  float waveR = fract(uTime * 0.95);
  float wave = exp(-pow((r - waveR) / 0.08, 2.0)) * (1.0 - waveR);
  float ticks = smoothstep(0.0, 0.25, sin(angle * 8.0 + uTime * 3.8));
  float inner = exp(-pow((r - 0.46) / 0.05, 2.0)) * ticks * 0.75;
  float core = (1.0 - smoothstep(0.0, 0.35, r)) * 0.35;
  float pulse = 0.72 + 0.28 * sin(uTime * 7.5);
  float intensity = (outer * 1.1 * pulse + wave * 1.15 + inner + core);
  if (intensity < 0.02) discard;
  vec3 col = mix(vec3(1.0, 0.12, 0.24), vec3(1.0, 0.62, 0.34), clamp(wave + core, 0.0, 1.0));
  gl_FragColor = vec4(col * intensity, clamp(intensity * 0.92, 0.0, 0.96));
}
`;

const BOARDING_RING_FRAG = /* glsl */ `
uniform float uTime;
uniform float uLanded;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  float outer = exp(-pow((r - 0.88) / 0.042, 2.0));
  float dash = smoothstep(-0.08, 0.18, sin(ang * 12.0 - uTime * 2.6));
  float inner = exp(-pow((r - 0.66) / 0.032, 2.0)) * dash;
  float waveR = fract(uTime * 0.55);
  float wave = exp(-pow((r - waveR) / 0.055, 2.0)) * (1.0 - waveR);
  float pulse = 0.78 + 0.22 * sin(uTime * 5.2);
  float intensity = (outer * 1.05 * pulse + inner * 0.78 + wave * 0.85) * (0.45 + 0.55 * uLanded);
  if (intensity < 0.02) discard;
  vec3 col = mix(vec3(1.0, 0.82, 0.26), vec3(0.32, 0.96, 0.58), clamp(uLanded * 0.42 + inner * 0.35, 0.0, 1.0));
  gl_FragColor = vec4(col * intensity, clamp(intensity * 0.9, 0.0, 0.95));
}
`;

const FLARE_HALO_FRAG = /* glsl */ `
uniform float uTime;
uniform float uGlow;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  float rays = 0.84 + 0.16 * sin(ang * 6.0 + uTime * 5.5) * cos(ang * 4.0 - uTime * 4.2);
  float core = exp(-r * r * 8.5);
  float mid = pow(clamp(1.0 - r, 0.0, 1.0), 2.1) * rays;
  float outer = pow(clamp(1.0 - r, 0.0, 1.0), 1.3) * 0.42;
  float intensity = clamp(uGlow, 0.0, 1.5) * (0.9 + 0.1 * sin(uTime * 18.0));
  vec3 col = vec3(1.0, 0.94, 0.92) * core * 1.45 + vec3(1.0, 0.16, 0.26) * mid * 1.2 + vec3(0.85, 0.06, 0.14) * outer;
  float alpha = clamp((core * 0.95 + mid * 0.65 + outer * 0.36) * intensity, 0.0, 0.98);
  gl_FragColor = vec4(col * intensity, alpha);
}
`;

// v13.0 Single-Draw-Call Eave Meltwater Droplets (Mode 0) + Warm Splash/Mist Micro-Rings (Mode 1)
const EAVE_DRIP_VERT = /* glsl */ `
attribute vec4 aParams; // x: mode (0=droplet, 1=splashRing), y: opacity, z: speedNorm/progress, w: warmMix
attribute vec3 aColor;

varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  vUv = uv;
  vParams = aParams;
  vColor = aColor;

  if (aParams.y <= 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  if (aParams.x < 0.5) {
    // Mode 0: Vertically-locked cylindrical billboard teardrop droplet aligned strictly with gravity (-Y)
    vec3 center = (modelMatrix * vec4(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2], 1.0)).xyz;
    float sx = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
    float sy = length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2]));
    vec3 camRight = normalize(vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));
    vec3 worldPos = center + camRight * (position.x * sx) + vec3(0.0, 1.0, 0.0) * (position.y * sy);
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  } else {
    // Mode 1: Ground-aligned expanding warm splash/steam micro-ring resting on porch/eave snow
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
}
`;

const EAVE_DRIP_FRAG = /* glsl */ `
uniform float uTime;
uniform float uThermalVision;

varying vec2 vUv;
varying vec4 vParams; // x: mode, y: opacity, z: speedNorm/progress, w: warmMix
varying vec3 vColor;

void main() {
  float opacity = vParams.y;
  if (opacity <= 0.004) discard;

  float mode = vParams.x;
  float prog = vParams.z;
  float warmMix = clamp(vParams.w, 0.0, 1.0);

  if (mode < 0.5) {
    // Glistening translucent ice-blue / warm-lit falling teardrop droplet
    vec2 p = vUv * 2.0 - 1.0;
    float tailTaper = mix(1.0, 0.14, smoothstep(-0.35, 0.96, p.y));
    float dx = p.x / max(0.12, tailTaper);
    float dy = (p.y + 0.22) * (p.y < -0.22 ? 1.28 : 0.84);
    float d = length(vec2(dx, dy));
    if (d > 1.0) discard;

    float bodyMask = 1.0 - smoothstep(0.76, 1.0, d);
    float rim = smoothstep(0.45, 0.92, d) * bodyMask;

    // Upper-left crisp water specular + warm-amber lower caustic refraction
    float spec = exp(-dot(p - vec2(-0.18, -0.10), p - vec2(-0.18, -0.10)) * 22.0);
    float caustic = exp(-dot(p - vec2(0.06, -0.42), p - vec2(0.06, -0.42)) * 9.5);
    float sparkle = 0.88 + 0.12 * sin(uTime * 13.5 + prog * 18.0);

    vec3 iceCore = vec3(0.56, 0.88, 1.0);
    vec3 warmCore = vec3(1.0, 0.78, 0.34);
    vec3 baseCol = mix(iceCore, warmCore, warmMix * 0.72) * vColor;
    vec3 rimCol = mix(vec3(0.86, 0.98, 1.0), vec3(1.0, 0.90, 0.62), warmMix * 0.55);

    vec3 col = baseCol * (0.72 + caustic * 0.58) + rimCol * rim * 0.68 + vec3(1.0, 0.99, 0.96) * spec * 1.18;
    col *= sparkle;

    if (uThermalVision > 0.01) {
      vec3 thermalCol = mix(vec3(0.18, 0.86, 1.0), vec3(1.0, 0.72, 0.18), warmMix);
      col = mix(col, thermalCol * 1.35, uThermalVision * 0.78);
    }

    float alpha = clamp((bodyMask * (0.60 + rim * 0.34) + spec * 0.45) * opacity, 0.0, 0.96);
    if (alpha <= 0.005) discard;
    gl_FragColor = vec4(col, alpha);
  } else {
    // Expanding warm-amber splash / steam micro-ring on the heated porch/eave snow
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float ang = atan(p.y, p.x);
    float ringR = mix(0.22, 0.84, prog);
    float ringWidth = mix(0.11, 0.065, prog);
    float primaryRing = exp(-pow((r - ringR) / ringWidth, 2.0));

    float innerR = mix(0.10, 0.54, prog);
    float innerRing = exp(-pow((r - innerR) / 0.075, 2.0)) * (1.0 - prog * 0.55);

    float crownDots = smoothstep(0.25, 0.88, cos(ang * 7.0 + prog * 2.4)) * primaryRing * (1.0 - prog * 0.5);
    float steamCore = exp(-r * r * mix(6.0, 3.2, prog)) * (1.0 - smoothstep(0.0, 0.74, prog));

    vec3 warmAmber = vec3(1.0, 0.68, 0.24);
    vec3 warmGold = vec3(1.0, 0.88, 0.56);
    vec3 iceRim = vec3(0.70, 0.92, 1.0);

    vec3 ringCol = mix(iceRim, warmAmber, 0.45 + warmMix * 0.50);
    vec3 col =
      ringCol * primaryRing * 1.18 +
      warmGold * (innerRing * 0.65 + crownDots * 0.75) +
      mix(vec3(0.88, 0.94, 1.0), warmAmber, 0.58 + warmMix * 0.38) * steamCore * 0.80;

    if (uThermalVision > 0.01) {
      col = mix(col, vec3(1.0, 0.64, 0.14) * 1.45, uThermalVision * 0.82);
    }

    float fadeEnv = (1.0 - prog) * smoothstep(0.0, 0.12, prog);
    float intensity = primaryRing * 0.88 + innerRing * 0.42 + crownDots * 0.35 + steamCore * 0.58;
    float alpha = clamp(intensity * fadeEnv * opacity, 0.0, 0.94);
    if (alpha <= 0.005) discard;
    gl_FragColor = vec4(col, alpha);
  }
}
`;

// ============================================================================
// Bunker-Specific Procedural Canvas Textures (Shared PBR textures live in textures.ts)
// ============================================================================

function createRugTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#7c241e';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#e69d45';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, 236, 108);
    ctx.strokeStyle = '#f4d9a6';
    ctx.lineWidth = 3;
    ctx.strokeRect(20, 20, 216, 88);

    ctx.fillStyle = '#d97724';
    for (let x = 52; x <= 204; x += 38) {
      ctx.beginPath();
      ctx.moveTo(x, 38);
      ctx.lineTo(x + 14, 64);
      ctx.lineTo(x, 90);
      ctx.lineTo(x - 14, 64);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fde6b8';
      ctx.beginPath();
      ctx.arc(x, 64, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d97724';
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSoftGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.65)');
    grad.addColorStop(0.75, 'rgba(255,255,255,0.18)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(canvas);
}

function createConeBeamTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, 'rgba(255,250,210,0.75)');
    grad.addColorStop(0.35, 'rgba(255,244,185,0.34)');
    grad.addColorStop(0.8, 'rgba(255,235,165,0.12)');
    grad.addColorStop(1, 'rgba(255,235,165,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 256);
  }
  return new THREE.CanvasTexture(canvas);
}

export class Bunker3D {
  readonly interactables: THREE.Object3D[] = [];
  readonly furnaceLight: THREE.PointLight;

  private readonly scene: THREE.Scene;
  private readonly root = new THREE.Group();
  private readonly cutawayGroup = new THREE.Group();
  private readonly exteriorSpillLight: THREE.PointLight;
  private readonly interiorBounceLight: THREE.PointLight;

  private readonly textures: THREE.Texture[] = [];
  private readonly pbr: PbrTextureSet;
  private readonly cutawayMaterials: CutawayMatEntry[] = [];

  // Shared primitive geometries (zero runtime allocations)
  private readonly unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly unitCylGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
  private readonly unitHexCylGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 6);
  private readonly unitSphereGeo = new THREE.SphereGeometry(0.5, 8, 6);
  private readonly unitConeGeo = new THREE.ConeGeometry(0.5, 1, 6);
  private readonly hitboxMat = new THREE.MeshBasicMaterial({ visible: false });

  // Reusable scratch objects (zero per-frame allocations)
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly downAxis = new THREE.Vector3(0, -1, 0);

  private cutawayAlpha = 0;
  private time = 0;
  private lastStateElapsed = -1;
  private stokeMeltPulse = 0;

  // Batched wall upgrade visuals
  private wallBaseInstanced!: THREE.InstancedMesh;
  private wallCutawayInstanced!: THREE.InstancedMesh;
  private readonly wallLv1Mat: THREE.MeshStandardMaterial;
  private readonly wallLv2Mat: THREE.MeshStandardMaterial;
  private readonly wallLv3Mat: THREE.MeshStandardMaterial;
  private readonly wallCutawayLv1Mat: THREE.MeshStandardMaterial;
  private readonly wallCutawayLv2Mat: THREE.MeshStandardMaterial;
  private readonly wallCutawayLv3Mat: THREE.MeshStandardMaterial;
  private readonly wallsLv2Group = new THREE.Group();
  private readonly wallsLv3Group = new THREE.Group();
  private readonly wallsLv4Group = new THREE.Group();
  private readonly southWallsLv2Group = new THREE.Group();
  private readonly southWallsLv3Group = new THREE.Group();
  private readonly southWallsLv4Group = new THREE.Group();
  private wallLv4PipeMat!: THREE.MeshStandardMaterial;
  private wallLv4SouthPipeMat!: THREE.MeshStandardMaterial;
  private lastWallsLevel = 1;
  private wallPopTimer = 0;

  // Dynamic Eave Icicles (InstancedMesh attached to cutawayGroup)
  private eaveIciclesMesh!: THREE.InstancedMesh;
  private eaveIcicleMat!: THREE.MeshStandardMaterial;
  private readonly icicleRefractUniforms = {
    uTime: { value: 0 },
    uPorchWarmGlow: { value: 0.72 },
  };
  private readonly eaveIcicleSpecs: EaveIcicleSpec[] = [];
  private icicleGrowth = 0;
  private lastAppliedIcicleGrowth = -1;

  // v9.0 Dynamic Roof Snow Thickness & Radial/Ridge Furnace Melt Shader (0 extra draw calls!)
  private roofSnowMesh!: THREE.InstancedMesh;
  private roofSnowMat!: THREE.MeshStandardMaterial;
  private roofDriftsMesh!: THREE.InstancedMesh;
  private roofDriftSnowMat!: THREE.MeshStandardMaterial;
  private readonly roofDriftBaseSpecs: RoofDriftBaseSpec[] = [];
  private readonly roofGeometryParams = {
    roofWidth: 9.9,
    halfSpanZ: 4.32,
    riseY: 2.25,
    slopeLen: 4.87,
    slopeAngle: 0.48,
    midY: 3.975,
    midZ: 2.16,
    eaveY: 2.85,
    roofPeakY: 5.1,
  };
  private readonly roofSnowUniforms = {
    uTime: { value: 0 },
    uMeltRadius: { value: 1.65 },
    uMeltIntensity: { value: 0.65 },
    uSnowThickness: { value: 0.52 },
    uFurnaceTier: { value: 1.0 },
    uChimneyPos: { value: new THREE.Vector2(BUNKER_BOUNDS.furnaceX, BUNKER_BOUNDS.furnaceZ) },
    uCutawayOpacity: { value: 1.0 },
    uStokeFlare: { value: 0.0 },
    uStormIntensity: { value: 0.35 },
    uThermalVision: { value: 0.0 },
  };
  // v10.0 Shared GLSL Real-Time Thermal Vision state & uniforms for roof + interior floor/walls (+0 draw calls)
  private thermalVisionBlend = 0;
  private readonly interiorThermalUniforms = {
    uThermalVision: { value: 0.0 },
    uThermalTime: { value: 0.0 },
    uThermalFurnace: {
      value: new THREE.Vector4(BUNKER_BOUNDS.furnaceX, BUNKER_BOUNDS.furnaceZ, 5.2, 0.75),
    },
    uThermalWindows: {
      value: [
        new THREE.Vector4(
          WINDOW_BLUEPRINTS[0]?.x ?? -4.4,
          WINDOW_BLUEPRINTS[0]?.z ?? 0.2,
          0.0,
          0.0,
        ),
        new THREE.Vector4(
          WINDOW_BLUEPRINTS[1]?.x ?? 4.4,
          WINDOW_BLUEPRINTS[1]?.z ?? 0.2,
          0.0,
          1.0,
        ),
        new THREE.Vector4(
          WINDOW_BLUEPRINTS[2]?.x ?? 2.5,
          WINDOW_BLUEPRINTS[2]?.z ?? 3.6,
          0.0,
          2.0,
        ),
      ],
    },
  };
  private roofSnowThickness = 0.52;
  private roofMeltRadius = 1.65;
  private roofMeltIntensity = 0.65;
  private roofMeltInitialized = false;
  private lastAppliedRoofThickness = -1;
  private lastAppliedRoofMeltRadius = -1;
  private lastAppliedRoofMeltIntensity = -1;

  // v9.0 + v11.0 + v13.0 Pooled Soft Eaves Thermal Mist (16) + Lv.2-4 Chimney Shimmer (8) + Porch Lantern Halos (3) -> 1 single InstancedMesh (0 extra draw calls)
  private readonly eavesMistSlots: EavesMistSlot[] = [];
  private eavesMistMesh!: THREE.InstancedMesh;
  private eavesMistMat!: THREE.ShaderMaterial;
  private eavesMistOpacityAttr!: THREE.InstancedBufferAttribute;
  private eavesMistColorAttr!: THREE.InstancedBufferAttribute;
  private eavesMistFade = 0;
  private chimneyShimmerFade = 0;
  private porchHaloFade = 0;
  private eavesMistActive = false;

  // v13.0 Eave Meltwater Drips (18) + Warm Splash/Mist Micro-Rings (10) -> 1 single pooled InstancedMesh (<= +1 Draw Call, 0 when hidden)
  private readonly eaveDripAnchors: EaveDripAnchor[] = [];
  private readonly eaveDripPool: EaveDripParticle[] = [];
  private readonly eaveSplashPool: EaveSplashParticle[] = [];
  private eaveDripMesh!: THREE.InstancedMesh;
  private eaveDripMat!: THREE.ShaderMaterial;
  private eaveDripParamsAttr!: THREE.InstancedBufferAttribute;
  private eaveDripColorAttr!: THREE.InstancedBufferAttribute;
  private eaveDripSpawnTimer = 0.02;
  private eaveDripAnchorCursor = 0;
  private eaveSplashCursor = 0;
  private eaveDripNoiseCounter = 0;
  private eaveMeltRate = 0;
  private eaveMeltInitialized = false;
  private activeEaveDrips = 0;
  private activeEaveSplashes = 0;
  private eaveCutawayHidden = false;
  private porchWarmGlow = 0.72;
  private porchLanternsMesh!: THREE.InstancedMesh;
  private porchBracketsMesh!: THREE.InstancedMesh;
  private porchIronCapsMesh!: THREE.InstancedMesh;
  private porchIronFluesMesh!: THREE.InstancedMesh;
  private lastPorchTierVisual = -1;

  // v12.0 3D Mechanical Steampunk Weather Vane (18 instances -> <= +1 Draw Call, 0 when cutaway)
  private windVaneMesh!: THREE.InstancedMesh;
  private windVaneMat!: THREE.MeshStandardMaterial;
  private vaneYawRad = Math.atan2(-3.5, 1.8);
  private targetYawRad = Math.atan2(-3.5, 1.8);
  private cupSpinAngleRad = 0;
  private cupSpinSpeedRad = 1.6;
  private vaneVisibility = 1;
  private vaneReducedMotion = false;
  private readonly vaneAnchorX = 3.95;
  private readonly vaneAnchorY = 4.78;
  private readonly vaneAnchorZ = 0.65;

  // Furnace upgrade visuals, flames, glow halo & 3D boiler gauge ring
  private readonly furnaceRoot = new THREE.Group();
  private readonly furnaceLv1 = new THREE.Group();
  private readonly furnaceLv2 = new THREE.Group();
  private readonly furnaceLv3 = new THREE.Group();
  private readonly furnaceLv4 = new THREE.Group();
  private readonly furnaceLv3VentRing = new THREE.Group();
  private readonly furnaceLv4ValveWheel = new THREE.Group();
  private furnaceLv4SteamTimer = 0.4;
  private furnaceLv4SteamSide = 1;
  private furnaceFlamesMesh!: THREE.InstancedMesh;
  private readonly flameConfigs: {
    x: number;
    y: number;
    z: number;
    radius: number;
    height: number;
    phase: number;
  }[] = [];
  private readonly furnaceCoreMats: THREE.MeshStandardMaterial[] = [];
  private furnaceHaloMat!: THREE.ShaderMaterial;
  private furnaceHaloMesh!: THREE.Mesh;
  private boilerRingMat!: THREE.ShaderMaterial;
  private boilerRingMesh!: THREE.Mesh;
  private readonly porchLanternMat: THREE.MeshStandardMaterial;
  private smokeTimer = 0;
  private lastFurnaceLevel: FacilityTier = 1;
  private furnacePopTimer = 0;

  // Beds upgrade visuals
  private readonly bedsRoot = new THREE.Group();
  private readonly bedsLv1 = new THREE.Group();
  private readonly bedsLv2 = new THREE.Group();
  private readonly bedsLv3 = new THREE.Group();
  private readonly bedsLv4 = new THREE.Group();
  private bedLanternMat!: THREE.MeshStandardMaterial;
  private lastBedsLevel = 1;
  private bedsPopTimer = 0;

  // Indoor Kitchen Soup-Pot Station
  private readonly kitchenRoot = new THREE.Group();
  private kitchenEmberMat!: THREE.MeshStandardMaterial;
  private kitchenSteamTimer = 0.35;

  // v7.0 Pre-allocated Bunker Interior Lived-In Details (2 InstancedMeshes = <= +2 draw calls indoors, 0 outdoors!)
  private livedInSolidMesh!: THREE.InstancedMesh;
  private livedInGlowMesh!: THREE.InstancedMesh;
  private smoothedInsideTempC = 14;

  // Outdoor Steam Heat Braziers (4 batched slots)
  private brazierStakesMesh!: THREE.InstancedMesh;
  private brazierRingsMesh!: THREE.InstancedMesh;
  private brazierRingMat!: THREE.ShaderMaterial;
  private brazierIronMesh!: THREE.InstancedMesh;
  private brazierCoreMesh!: THREE.InstancedMesh;
  private brazierFlamesMesh!: THREE.InstancedMesh;
  private brazierHaloMesh!: THREE.InstancedMesh;
  private brazierHaloOpacityAttr!: THREE.InstancedBufferAttribute;
  private brazierHaloColorAttr!: THREE.InstancedBufferAttribute;
  private readonly brazierLights: THREE.PointLight[] = [];
  private readonly brazierPartSpecs: BoxInstanceSpec[] = [];
  private readonly brazierBuiltFlags: boolean[] = [];
  private readonly brazierPopTimers: number[] = [];
  private readonly brazierSortIndices: number[] = [];
  private brazierStructureDirty = true;

  // Rooftop 3D Radio Tower (mounted behind north gable ridge)
  private readonly radioTowerRoot = new THREE.Group();
  private readonly radioDishPivot = new THREE.Group();
  private radioBeaconMat!: THREE.MeshBasicMaterial;
  private radioBeaconMesh!: THREE.Mesh;
  private lastRadioTowerBuilt = false;
  private radioPopTimer = 0;
  private radioPulseTimer = 1.6;

  // v4.0 Hour-66 Rooftop Signal Flare Launcher & Blazing Crimson Signal Flare (all pre-allocated!)
  private readonly flareLauncherRoot = new THREE.Group();
  private flareReadyRingMesh!: THREE.Mesh;
  private flareReadyRingMat!: THREE.ShaderMaterial;
  private flareHitbox!: THREE.Mesh;
  private readonly flareProjectileGroup = new THREE.Group();
  private flareCoreMesh!: THREE.Mesh;
  private flareHaloMat!: THREE.ShaderMaterial;
  private flareLight!: THREE.PointLight;
  private readonly flareTrailPool: FlareTrailParticle[] = [];
  private flareTrailMesh!: THREE.InstancedMesh;
  private flareTrailOpacityAttr!: THREE.InstancedBufferAttribute;
  private flareTrailColorAttr!: THREE.InstancedBufferAttribute;
  private flareTrailCursor = 0;
  private flareTrailEmitTimer = 0;

  // Windows (with dynamic GLSL frost creep)
  private readonly windows = new Map<string, WindowRig>();

  // Batched Stockpile mountain
  private readonly stockpileSlots: StockpileSlot[] = [];
  private coalSacksMesh!: THREE.InstancedMesh;
  private coalLumpsMesh!: THREE.InstancedMesh;
  private woodLogsMesh!: THREE.InstancedMesh;
  private foodCratesMesh!: THREE.InstancedMesh;
  private medkitsMesh!: THREE.InstancedMesh;

  // Pre-allocated pooled VFX InstancedMeshes (ZERO runtime geometry/material allocations)
  private readonly emberPool: EmberParticle[] = [];
  private emberMesh!: THREE.InstancedMesh;
  private emberOpacityAttr!: THREE.InstancedBufferAttribute;
  private emberColorAttr!: THREE.InstancedBufferAttribute;

  // v9.0 Enhanced Pre-allocated Pooled Chimney Rising Sparks (64 instances -> 1 draw call, far-distance visible)
  private readonly chimneySparkPool: RisingSparkParticle[] = [];
  private chimneySparkMesh!: THREE.InstancedMesh;
  private chimneySparkMat!: THREE.ShaderMaterial;
  private chimneySparkOpacityAttr!: THREE.InstancedBufferAttribute;
  private chimneySparkColorAttr!: THREE.InstancedBufferAttribute;
  private chimneySparkCursor = 0;
  private chimneySparkEmitTimer = 0;
  private chimneySparksActive = 0;

  // v6.0 Pre-allocated Pooled Outdoor Lit Brazier Sparks (44 instances -> <=1 draw call)
  private readonly brazierSparkPool: RisingSparkParticle[] = [];
  private brazierSparkMesh!: THREE.InstancedMesh;
  private brazierSparkOpacityAttr!: THREE.InstancedBufferAttribute;
  private brazierSparkColorAttr!: THREE.InstancedBufferAttribute;
  private brazierSparkCursor = 0;
  private brazierSparkEmitTimer = 0;
  private brazierSparkSiteCursor = 0;

  private readonly puffPool: PuffParticle[] = [];
  private puffMesh!: THREE.InstancedMesh;
  private puffOpacityAttr!: THREE.InstancedBufferAttribute;
  private puffColorAttr!: THREE.InstancedBufferAttribute;

  private readonly burstPool: BurstParticle[] = [];
  private burstMesh!: THREE.InstancedMesh;
  private burstCursor = 0;

  private readonly pulseRingPool: PulseRingParticle[] = [];
  private pulseRingMesh!: THREE.InstancedMesh;
  private pulseRingOpacityAttr!: THREE.InstancedBufferAttribute;
  private pulseRingColorAttr!: THREE.InstancedBufferAttribute;
  private pulseRingCursor = 0;

  private readonly softGlowTex: THREE.CanvasTexture;

  // Victory Rescue Helicopter (batched beacons + touchdown on front snow lawn + boarding circle)
  private readonly heliRoot = new THREE.Group();
  private readonly heliMainRotor = new THREE.Group();
  private readonly heliTailRotor = new THREE.Group();
  private heliBeaconsMesh!: THREE.InstancedMesh;
  private readonly heliSearchlightPivot = new THREE.Group();
  private readonly heliGroundSpot: THREE.Mesh;
  private readonly heliBoardingRing: THREE.Mesh;
  private readonly heliBoardingRingMat: THREE.ShaderMaterial;
  private heliRotorWashTimer = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root.name = 'Bunker3D';
    this.scene.add(this.root);

    // Globally cached procedural PBR texture library (never disposed by instance teardown)
    this.pbr = getPbrTextures();
    const rugTex = createRugTexture();
    this.softGlowTex = createSoftGlowTexture();
    const coneTex = createConeBeamTexture();

    this.textures.push(rugTex, this.softGlowTex, coneTex);

    this.wallLv1Mat = new THREE.MeshStandardMaterial({
      map: this.pbr.woodPlankMap,
      bumpMap: this.pbr.woodPlankBumpMap,
      bumpScale: 0.08,
      color: 0xe6c8a4,
      roughness: 0.84,
      metalness: 0.05,
    });
    this.wallLv2Mat = new THREE.MeshStandardMaterial({
      map: this.pbr.steelArmorMap,
      bumpMap: this.pbr.steelArmorBumpMap,
      bumpScale: 0.09,
      roughnessMap: this.pbr.steelArmorRoughnessMap,
      color: 0xd8e1ec,
      roughness: 0.94,
      metalness: 0.36,
    });
    this.wallLv3Mat = new THREE.MeshStandardMaterial({
      map: this.pbr.steelArmorMap,
      bumpMap: this.pbr.steelArmorBumpMap,
      bumpScale: 0.12,
      roughnessMap: this.pbr.steelArmorRoughnessMap,
      color: 0xe8eff8,
      roughness: 0.86,
      metalness: 0.44,
    });

    this.wallCutawayLv1Mat = this.registerCutawayMat(this.wallLv1Mat.clone());
    this.wallCutawayLv2Mat = this.registerCutawayMat(this.wallLv2Mat.clone());
    this.wallCutawayLv3Mat = this.registerCutawayMat(this.wallLv3Mat.clone());

    this.attachInteriorThermalShader(this.wallLv1Mat);
    this.attachInteriorThermalShader(this.wallLv2Mat);
    this.attachInteriorThermalShader(this.wallLv3Mat);
    this.attachInteriorThermalShader(this.wallCutawayLv1Mat);
    this.attachInteriorThermalShader(this.wallCutawayLv2Mat);
    this.attachInteriorThermalShader(this.wallCutawayLv3Mat);

    this.porchLanternMat = this.registerCutawayMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd27d,
        emissive: new THREE.Color(0xff9433),
        emissiveIntensity: 1.8,
        roughness: 0.3,
      }),
    );

    // Rich warm hearth lighting with chiaroscuro bounce
    this.furnaceLight = new THREE.PointLight(0xff7d28, 6.8, 20, 1.32);
    this.furnaceLight.position.set(BUNKER_BOUNDS.furnaceX, 1.6, BUNKER_BOUNDS.furnaceZ + 0.52);
    this.furnaceLight.castShadow = false;
    this.root.add(this.furnaceLight);

    this.interiorBounceLight = new THREE.PointLight(0xffb86b, 3.8, 16.5, 1.22);
    this.interiorBounceLight.position.set(0, 3.7, 0.55);
    this.interiorBounceLight.castShadow = false;
    this.root.add(this.interiorBounceLight);

    this.exteriorSpillLight = new THREE.PointLight(0xff7f32, 2.8, 14.5, 1.45);
    this.exteriorSpillLight.position.set(0, 1.5, 4.2);
    this.exteriorSpillLight.castShadow = false;
    this.root.add(this.exteriorSpillLight);

    this.buildFoundationAndFloor(rugTex);
    this.buildSolidWalls();
    this.buildCutawayShell();
    this.buildFurnace();
    this.buildWindows();
    this.buildBeds();
    this.buildKitchenStation();
    this.buildStockpileMountain();
    this.buildLivedInDetails();
    this.buildBraziers();
    this.buildRadioTower();
    this.buildSignalFlareSystem();
    this.buildWeatherVane();
    this.buildVfxPools();

    const heliBuilt = this.buildRescueHelicopter(coneTex);
    this.heliGroundSpot = heliBuilt.groundSpot;
    this.heliBoardingRing = heliBuilt.boardingRing;
    this.heliBoardingRingMat = heliBuilt.boardingRingMat;

    this.root.add(this.cutawayGroup);
  }

  getCutawayAlpha(): number {
    return this.cutawayAlpha;
  }

  /**
   * v10.0 Sets Frostpunk GLSL real-time thermal vision blend (0..1) on roof & interior floor/wall shaders (+0 draw calls).
   */
  public setThermalVision(blend: number): void {
    const clamped = THREE.MathUtils.clamp(blend, 0, 1);
    this.thermalVisionBlend = clamped;
    this.roofSnowUniforms.uThermalVision.value = clamped;
    this.interiorThermalUniforms.uThermalVision.value = clamped;
  }

  private attachInteriorThermalShader(
    mat: THREE.MeshStandardMaterial,
  ): THREE.MeshStandardMaterial {
    const uniforms = this.interiorThermalUniforms;
    mat.customProgramCacheKey = () => 'frostfall-bunker-interior-thermal-v10';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uThermalVision = uniforms.uThermalVision;
      shader.uniforms.uThermalTime = uniforms.uThermalTime;
      shader.uniforms.uThermalFurnace = uniforms.uThermalFurnace;
      shader.uniforms.uThermalWindows = uniforms.uThermalWindows;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying vec3 vInteriorWorldPos;
          `,
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `
          #include <worldpos_vertex>
          vec4 itWorldPos = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            itWorldPos = instanceMatrix * itWorldPos;
          #endif
          itWorldPos = modelMatrix * itWorldPos;
          vInteriorWorldPos = itWorldPos.xyz;
          `,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uThermalVision;
          uniform float uThermalTime;
          uniform vec4 uThermalFurnace;
          uniform vec4 uThermalWindows[3];
          varying vec3 vInteriorWorldPos;

          float itHash21(vec2 p) {
            p = fract(p * vec2(127.31, 311.73));
            p += dot(p, p + 34.23);
            return fract(p.x * p.y);
          }

          float itNoise2D(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = itHash21(i);
            float b = itHash21(i + vec2(1.0, 0.0));
            float c = itHash21(i + vec2(0.0, 1.0));
            float d = itHash21(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }
          `,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>
          float itThermalBlend = clamp(uThermalVision, 0.0, 1.0);
          vec3 itThermalEmissive = vec3(0.0);
          if (itThermalBlend > 0.001) {
            // Furnace hearth radial thermal gradient across bunker floor & inner walls
            float itDistXZ = length(vInteriorWorldPos.xz - uThermalFurnace.xy);
            float itWallHeightCool = max(0.0, vInteriorWorldPos.y - 0.55) * 0.24;
            float itRNorm = (itDistXZ + itWallHeightCool) / max(1.0, uThermalFurnace.z);
            float itShimmer = 0.025 * sin(itDistXZ * 3.8 - uThermalTime * 3.6) * clamp(uThermalFurnace.w, 0.0, 1.0);
            float itHeat = clamp(
              pow(clamp(1.0 - itRNorm * 0.86, 0.0, 1.0), 1.15) * clamp(0.14 + uThermalFurnace.w * 0.98, 0.0, 1.42)
              + itShimmer * (1.0 - smoothstep(0.0, 1.0, itRNorm)),
              0.0,
              1.38
            );

            // Multi-stop Frostpunk hearth ramp: indigo corners -> violet -> crimson -> fiery orange -> rich molten gold
            vec3 itColCold = vec3(0.045, 0.095, 0.255);
            vec3 itColIndigo = vec3(0.098, 0.165, 0.375);
            vec3 itColViolet = vec3(0.245, 0.085, 0.485);
            vec3 itColCrimson = vec3(0.785, 0.120, 0.185);
            vec3 itColOrange = vec3(0.985, 0.295, 0.035);
            vec3 itColGold = vec3(1.000, 0.615, 0.085);
            vec3 itColCore = vec3(1.000, 0.825, 0.265);

            vec3 itThCol = mix(itColCold, itColIndigo, smoothstep(0.0, 0.12, itHeat));
            itThCol = mix(itThCol, itColViolet, smoothstep(0.10, 0.28, itHeat));
            itThCol = mix(itThCol, itColCrimson, smoothstep(0.28, 0.54, itHeat));
            itThCol = mix(itThCol, itColOrange, smoothstep(0.54, 0.80, itHeat));
            itThCol = mix(itThCol, itColGold, smoothstep(0.80, 1.06, itHeat));
            itThCol = mix(itThCol, itColCore, smoothstep(1.06, 1.34, itHeat));

            // Concentric hearth isotherm contour lines + subtle tactical architectural grid
            float itIsoLine = (1.0 - smoothstep(0.015, 0.068, abs(fract(itHeat * 4.5) - 0.5))) * smoothstep(0.10, 0.22, itHeat);
            vec2 itFloorG = abs(fract(vInteriorWorldPos.xz * 1.0 + 0.5) - 0.5);
            float itFloorGrid = (1.0 - smoothstep(0.015, 0.042, min(itFloorG.x, itFloorG.y))) * (1.0 - smoothstep(0.18, 0.45, vInteriorWorldPos.y));
            float itWallGrid = (1.0 - smoothstep(0.015, 0.042, abs(fract(vInteriorWorldPos.y * 1.25) - 0.5))) * smoothstep(0.22, 0.50, vInteriorWorldPos.y);
            float itGrid = clamp(itFloorGrid * 0.26 + itWallGrid * 0.22, 0.0, 0.32);

            vec3 itIsoCol = mix(vec3(1.0, 0.48, 0.10), vec3(1.0, 0.84, 0.34), smoothstep(0.35, 0.95, itHeat));
            vec3 itThAccent = itIsoCol * (itIsoLine * 0.22) + mix(vec3(0.20, 0.45, 0.85), itIsoCol, smoothstep(0.25, 0.85, itHeat)) * itGrid * 0.20;
            itThCol = mix(itThCol, itIsoCol, itIsoLine * 0.34);

            // Inward broken-window cold-draft plumes onto interior floor & adjacent walls
            float itColdDraft = 0.0;
            float itColdRipple = 0.0;
            for (int wi = 0; wi < 3; wi++) {
              vec4 tw = uThermalWindows[wi];
              if (tw.z > 0.5) {
                vec2 inDir = (tw.w < 0.5)
                  ? vec2(1.0, 0.0)
                  : ((tw.w < 1.5) ? vec2(-1.0, 0.0) : vec2(0.0, -1.0));
                vec2 inTan = vec2(-inDir.y, inDir.x);
                vec2 dWin = vInteriorWorldPos.xz - tw.xy;
                float fwd = dot(dWin, inDir);
                float lat = dot(dWin, inTan);

                // Floor inward fan plume (~5.4m spray across shelter floor)
                float halfSpread = 0.82 + max(0.0, fwd) * 0.48;
                float fwdMask = smoothstep(-0.42, 0.15, fwd) * (1.0 - smoothstep(3.6, 5.4, fwd));
                float latMask = 1.0 - smoothstep(halfSpread * 0.32, halfSpread, abs(lat));
                float floorMask = 1.0 - smoothstep(0.18, 0.55, vInteriorWorldPos.y);
                float waveA = 0.5 + 0.5 * sin(fwd * 4.8 - uThermalTime * 8.4 + abs(lat) * 2.3);
                float draftNoise = itNoise2D(vec2(fwd * 1.55 - uThermalTime * 3.9, lat * 2.0));
                float floorPlume = fwdMask * latMask * floorMask * (0.72 + 0.32 * waveA) * (0.80 + 0.28 * draftNoise);
                float floorChevron = smoothstep(0.66, 0.95, waveA) * fwdMask * latMask * floorMask;

                // Adjacent wall icy frost halo surrounding the broken window frame
                float wallNear = (1.0 - smoothstep(0.24, 1.05, abs(fwd))) * (1.0 - smoothstep(0.54, 2.20, abs(lat)));
                float wallVert = 1.0 - smoothstep(0.55, 1.95, abs(vInteriorWorldPos.y - 1.55));
                float wallWave = 0.74 + 0.26 * sin(uThermalTime * 6.8 - length(vec2(lat, vInteriorWorldPos.y - 1.55)) * 4.2);
                float wallPlume = wallNear * wallVert * wallWave * smoothstep(0.12, 0.42, vInteriorWorldPos.y);

                float sillCore = exp(-(dWin.x * dWin.x + dWin.y * dWin.y) * 0.78);
                itColdDraft = max(itColdDraft, clamp(floorPlume * 1.24 + wallPlume * 1.18 + sillCore * 1.05, 0.0, 1.35));
                itColdRipple = max(itColdRipple, floorChevron + wallPlume * 0.72 + sillCore * 0.80);
              }
            }
            if (itColdDraft > 0.01) {
              vec3 itColdEdge = vec3(0.025, 0.285, 0.720);
              vec3 itCyan = vec3(0.020, 0.840, 1.000);     // Vivid electric cyan
              vec3 itIceWhite = vec3(0.840, 0.990, 1.000); // Crisp frost white
              vec3 itDraftCol = mix(itColdEdge, itCyan, smoothstep(0.08, 0.45, itColdDraft));
              itDraftCol = mix(itDraftCol, itIceWhite, clamp(itColdRipple * 0.65 + smoothstep(0.62, 1.15, itColdDraft) * 0.40, 0.0, 1.0));
              float itDraftMix = clamp(smoothstep(0.03, 0.35, itColdDraft) * 0.98, 0.0, 0.99);
              itThCol = mix(itThCol, itDraftCol, itDraftMix);
              itThAccent = mix(itThAccent, itDraftCol * (0.58 + 0.36 * itColdRipple), itDraftMix);
            }

            diffuseColor.rgb = mix(diffuseColor.rgb, itThCol * 0.16, itThermalBlend);
            itThermalEmissive = min(itThCol * 0.74 + itThAccent * 0.78, vec3(1.06));
          }
          `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
          #include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.88, itThermalBlend);
          `,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          /* glsl */ `
          #include <metalnessmap_fragment>
          metalnessFactor = mix(metalnessFactor, 0.04, itThermalBlend);
          `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `
          #include <emissivemap_fragment>
          float itAlphaGate = smoothstep(0.02, 0.32, diffuseColor.a);
          totalEmissiveRadiance = mix(totalEmissiveRadiance, itThermalEmissive * itAlphaGate, itThermalBlend);
          `,
        );
    };
    return mat;
  }

  public getRoofMeltDebug(): RoofMeltDebugInfo {
    return {
      snowThickness: Number(this.roofSnowThickness.toFixed(3)),
      meltRadius: Number(this.roofMeltRadius.toFixed(3)),
      meltIntensity: Number(this.roofMeltIntensity.toFixed(3)),
      furnaceLevel: this.lastFurnaceLevel,
      cutawayAmount: Number(this.cutawayAlpha.toFixed(3)),
      eavesMistActive: this.eavesMistActive,
      chimneySparksActive: this.chimneySparksActive,
    };
  }

  /**
   * v12.0 Syncs reduced-motion preference for steampunk weather vane damping & anemometer spin.
   */
  public setReducedMotion(enabled: boolean): void {
    this.vaneReducedMotion = Boolean(enabled);
  }

  /**
   * v12.0 Inspection & QA readout for rooftop 3D mechanical weather vane.
   */
  public getWindVaneState(): {
    vaneYawRad: number;
    targetYawRad: number;
    cupSpinSpeedRad: number;
    vaneVisibility: number;
  } {
    return {
      vaneYawRad: Number(this.vaneYawRad.toFixed(4)),
      targetYawRad: Number(this.targetYawRad.toFixed(4)),
      cupSpinSpeedRad: Number(this.cupSpinSpeedRad.toFixed(4)),
      vaneVisibility: Number(this.vaneVisibility.toFixed(4)),
    };
  }

  /**
   * v13.0 Deterministic debug readout for eave meltwater drips, warm splash rings, and porch lantern glow.
   */
  public getEaveMeltDebug(): EaveMeltDebugInfo {
    const reduced = this.vaneReducedMotion;
    const speedScale = reduced ? EAVE_DRIP_REDUCED_SPEED_SCALE : 1.0;
    return {
      activeDrips: this.activeEaveDrips,
      maxDrips: EAVE_DRIP_POOL_SIZE,
      activeSplashes: this.activeEaveSplashes,
      meltRate: Number(this.eaveMeltRate.toFixed(3)),
      porchWarmGlow: Number(this.porchWarmGlow.toFixed(3)),
      furnaceLevel: this.lastFurnaceLevel,
      cutawayHidden: this.eaveCutawayHidden,
      reducedMotion: reduced,
      dripSpeedScale: Number(speedScale.toFixed(3)),
    };
  }

  public reset(): void {
    this.stokeMeltPulse = 0;
    this.lastStateElapsed = -1;
    this.lastFurnaceLevel = 1;
    this.vaneYawRad = Math.atan2(-3.5, 1.8);
    this.targetYawRad = this.vaneYawRad;
    this.cupSpinAngleRad = 0;
    this.cupSpinSpeedRad = 1.6;
    this.vaneVisibility = 1;
    this.applyWindVanePose(1);
    this.eaveMeltRate = 0;
    this.eaveMeltInitialized = false;
    this.porchWarmGlow = 0.72;
    this.lastPorchTierVisual = -1;
    this.applyPorchLanternTier(1);
    this.resetTransientPools();
  }

  private registerCutawayMat(
    mat: THREE.MeshStandardMaterial,
    baseOpacity = 1,
  ): THREE.MeshStandardMaterial {
    this.cutawayMaterials.push({ mat, baseOpacity });
    return mat;
  }

  private createInstancedFromSpecs(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    specs: BoxInstanceSpec[],
    parent: THREE.Object3D,
    opts?: { castShadow?: boolean; receiveShadow?: boolean },
  ): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(geo, mat, specs.length);
    const hasColors = specs.some((s) => s.color !== undefined);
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
      if (hasColors) {
        this.tmpColor.setHex(s.color ?? 0xffffff);
        inst.setColorAt(i, this.tmpColor);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.castShadow = opts?.castShadow ?? false;
    inst.receiveShadow = opts?.receiveShadow ?? false;
    inst.frustumCulled = false;
    parent.add(inst);
    return inst;
  }

  private addInteractableHitbox(
    parent: THREE.Object3D,
    size: [number, number, number],
    pos: [number, number, number],
    hit: InteractableHit,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.unitBoxGeo, this.hitboxMat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.scale.set(size[0], size[1], size[2]);
    mesh.userData.interactable = hit;
    parent.add(mesh);
    this.interactables.push(mesh);
    return mesh;
  }

  private buildFoundationAndFloor(rugTex: THREE.CanvasTexture): void {
    const { minX, maxX, minZ, maxZ, wallHeight } = BUNKER_BOUNDS;
    const width = maxX - minX;
    const depth = maxZ - minZ;

    const plinthMat = this.attachInteriorThermalShader(
      new THREE.MeshStandardMaterial({
        map: this.pbr.firebrickMap,
        bumpMap: this.pbr.firebrickBumpMap,
        bumpScale: 0.1,
        color: 0xc8c0bc,
        roughness: 0.9,
        metalness: 0.06,
      }),
    );
    const plinth = new THREE.Mesh(this.unitBoxGeo, plinthMat);
    plinth.scale.set(width + 0.5, 0.24, depth + 0.5);
    plinth.position.set(0, -0.06, 0);
    plinth.receiveShadow = true;
    this.root.add(plinth);

    const floorMat = this.attachInteriorThermalShader(
      new THREE.MeshStandardMaterial({
        map: this.pbr.woodPlankMap,
        bumpMap: this.pbr.woodPlankBumpMap,
        bumpScale: 0.06,
        color: 0xd8a878,
        roughness: 0.78,
        metalness: 0.05,
      }),
    );
    const floor = new THREE.Mesh(this.unitBoxGeo, floorMat);
    floor.scale.set(width - 0.18, 0.08, depth - 0.18);
    floor.position.set(0, 0.04, 0);
    floor.receiveShadow = true;
    this.root.add(floor);

    const hearthMat = this.attachInteriorThermalShader(
      new THREE.MeshStandardMaterial({
        map: this.pbr.firebrickMap,
        bumpMap: this.pbr.firebrickBumpMap,
        bumpScale: 0.11,
        color: 0xdccbc0,
        roughness: 0.86,
        metalness: 0.08,
      }),
    );
    const hearth = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.65, 0.09, 10), hearthMat);
    hearth.position.set(BUNKER_BOUNDS.furnaceX, 0.075, BUNKER_BOUNDS.furnaceZ);
    hearth.receiveShadow = true;
    this.root.add(hearth);

    const rugMat = this.attachInteriorThermalShader(
      new THREE.MeshStandardMaterial({
        map: rugTex,
        roughness: 0.95,
        metalness: 0.0,
      }),
    );
    const rug = new THREE.Mesh(this.unitBoxGeo, rugMat);
    rug.scale.set(2.15, 0.025, 1.25);
    rug.position.set(0, 0.095, 2.55);
    rug.receiveShadow = true;
    this.root.add(rug);

    // Batched static timber woodwork: step + 4 corner posts + north trim + north workbench (9 boxes -> 1 draw call)
    const woodBatchMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0.08,
    });
    const woodSpecs: BoxInstanceSpec[] = [
      { pos: [0, 0.02, maxZ + 0.36], scale: [2.4, 0.14, 0.72], color: 0x6b472b }, // door step
      { pos: [0, 0.86, minZ + 0.42], scale: [1.5, 0.08, 0.52], color: 0x5c3c22 }, // shelfTop
      { pos: [-0.65, 0.45, minZ + 0.42], scale: [0.1, 0.82, 0.44], color: 0x5c3c22 }, // left leg
      { pos: [0.65, 0.45, minZ + 0.42], scale: [0.1, 0.82, 0.44], color: 0x5c3c22 }, // right leg
      { pos: [0, 0.14, minZ + 0.16], scale: [width - 0.3, 0.16, 0.08], color: 0x4c321d }, // northTrim
    ];
    for (const [cx, cz] of [
      [minX, minZ],
      [maxX, minZ],
      [minX, maxZ],
      [maxX, maxZ],
    ] as [number, number][]) {
      woodSpecs.push({
        pos: [cx, (wallHeight + 0.08) / 2, cz],
        scale: [0.38, wallHeight + 0.08, 0.38],
        color: 0x452d1a,
      });
    }
    this.createInstancedFromSpecs(this.unitBoxGeo, woodBatchMat, woodSpecs, this.root, {
      castShadow: true,
      receiveShadow: true,
    });

    const kettleMat = new THREE.MeshStandardMaterial({
      color: 0xd49b4b,
      roughness: 0.35,
      metalness: 0.75,
    });
    const kettle = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.2, 8), kettleMat);
    kettle.position.set(-0.32, 1.0, minZ + 0.42);
    this.root.add(kettle);

    const radioMat = new THREE.MeshStandardMaterial({
      color: 0x2b3640,
      roughness: 0.5,
      metalness: 0.45,
    });
    const radio = new THREE.Mesh(this.unitBoxGeo, radioMat);
    radio.scale.set(0.36, 0.22, 0.2);
    radio.position.set(0.32, 1.01, minZ + 0.42);
    this.root.add(radio);

    const dial = new THREE.Mesh(
      this.unitBoxGeo,
      new THREE.MeshBasicMaterial({ color: 0x4ade80 }),
    );
    dial.scale.set(0.16, 0.08, 0.02);
    dial.position.set(0.32, 1.03, minZ + 0.53);
    this.root.add(dial);
  }

  private buildSolidWalls(): void {
    const { minX, maxX, minZ, maxZ, wallHeight } = BUNKER_BOUNDS;
    const t = 0.26;
    const width = maxX - minX;
    const depth = maxZ - minZ;

    // 9 solid wall segments batched into 1 InstancedMesh
    const wallSpecs: BoxInstanceSpec[] = [
      { pos: [0, wallHeight / 2, minZ], scale: [width + t, wallHeight, t] },
    ];

    const wMinZ = 0.2 - 0.72;
    const wMaxZ = 0.2 + 0.72;
    const wBotY = 1.0;
    const wTopY = 2.24;
    const northLen = wMinZ - minZ;
    const southLen = maxZ - wMaxZ;
    const headH = wallHeight - wTopY;

    for (const wallX of [minX, maxX]) {
      wallSpecs.push(
        { pos: [wallX, wallHeight / 2, minZ + northLen / 2], scale: [t, wallHeight, northLen] },
        { pos: [wallX, wallHeight / 2, wMaxZ + southLen / 2], scale: [t, wallHeight, southLen] },
        { pos: [wallX, wBotY / 2, 0.2], scale: [t, wBotY, wMaxZ - wMinZ] },
        { pos: [wallX, wTopY + headH / 2, 0.2], scale: [t, headH, wMaxZ - wMinZ] },
      );
    }

    this.wallBaseInstanced = this.createInstancedFromSpecs(
      this.unitBoxGeo,
      this.wallLv1Mat,
      wallSpecs,
      this.root,
      { castShadow: true, receiveShadow: true },
    );

    const corners: [number, number][] = [
      [minX, minZ],
      [maxX, minZ],
      [minX, maxZ],
      [maxX, maxZ],
    ];

    // === Lv2 Wall Reinforcements (23 brushed steel beams/skirts/collars -> 1 InstancedMesh) ===
    const steelBatchMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      bumpMap: this.pbr.steelArmorBumpMap,
      bumpScale: 0.07,
      roughnessMap: this.pbr.steelArmorRoughnessMap,
      roughness: 0.88,
      metalness: 0.46,
    });
    const lv2Specs: BoxInstanceSpec[] = [];
    for (const bx of [-3.0, -1.5, 0, 1.5, 3.0]) {
      lv2Specs.push({
        pos: [bx, wallHeight / 2, minZ],
        scale: [0.18, wallHeight + 0.06, 0.36],
        color: 0x526074,
      });
    }
    for (const sx of [minX, maxX]) {
      for (const bz of [-2.4, -1.0, 1.4, 2.6]) {
        lv2Specs.push({
          pos: [sx, wallHeight / 2, bz],
          scale: [0.36, wallHeight + 0.06, 0.18],
          color: 0x526074,
        });
      }
      lv2Specs.push({
        pos: [sx, 0.25, 0],
        scale: [0.34, 0.46, depth + 0.1],
        color: 0x627287,
      });
    }
    for (const [cx, cz] of corners) {
      lv2Specs.push(
        { pos: [cx, wallHeight - 0.28, cz], scale: [0.46, 0.5, 0.46], color: 0x526074 },
        { pos: [cx, 0.26, cz], scale: [0.48, 0.48, 0.48], color: 0x526074 },
      );
    }
    this.createInstancedFromSpecs(this.unitBoxGeo, steelBatchMat, lv2Specs, this.wallsLv2Group, {
      castShadow: true,
    });
    this.wallsLv2Group.visible = false;
    this.root.add(this.wallsLv2Group);

    // === Lv3 Fortress Armor Plates + Brass Bolts & Thermal Gaskets (30 meshes -> 2 InstancedMeshes) ===
    const armorBatchMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      bumpMap: this.pbr.steelArmorBumpMap,
      bumpScale: 0.08,
      roughnessMap: this.pbr.steelArmorRoughnessMap,
      roughness: 0.84,
      metalness: 0.48,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xdca74d,
      roughness: 0.28,
      metalness: 0.72,
    });

    const lv3BoxSpecs: BoxInstanceSpec[] = [
      { pos: [0, wallHeight + 0.04, minZ], scale: [width + 0.56, 0.2, 0.44], color: 0x4c5a6e },
      { pos: [0, 1.55, minZ], scale: [width + 0.2, 0.08, 0.38], color: 0xc87442 },
    ];
    const lv3BoltSpecs: BoxInstanceSpec[] = [];

    for (const sx of [minX, maxX]) {
      lv3BoxSpecs.push({
        pos: [sx, wallHeight + 0.04, 0],
        scale: [0.44, 0.2, depth + 0.5],
        color: 0x4c5a6e,
      });

      const outSign = Math.sign(sx);
      for (const bz of [-2.4, 2.2]) {
        lv3BoxSpecs.push({
          pos: [sx + outSign * 0.22, 0.9, bz],
          scale: [0.22, 1.8, 0.42],
          rot: [0, 0, -outSign * 0.12],
          color: 0x4c5a6e,
        });
        for (const by of [0.45, 1.15, 1.6]) {
          lv3BoltSpecs.push({
            pos: [sx + outSign * 0.33, by, bz],
            scale: [0.11, 0.1, 0.11],
            rot: [0, 0, Math.PI / 2],
          });
        }
      }

      for (const gz of [-2.1, 2.25]) {
        lv3BoxSpecs.push({
          pos: [sx, 1.55, gz],
          scale: [0.38, 0.09, 2.5],
          color: 0xc87442,
        });
      }
    }

    for (const bx of [-3.6, -2.2, -0.8, 0.8, 2.2, 3.6]) {
      lv3BoltSpecs.push({
        pos: [bx, 2.65, minZ],
        scale: [0.12, 0.42, 0.12],
        rot: [Math.PI / 2, 0, 0],
      });
    }

    this.createInstancedFromSpecs(this.unitBoxGeo, armorBatchMat, lv3BoxSpecs, this.wallsLv3Group, {
      castShadow: true,
    });
    this.createInstancedFromSpecs(
      this.unitHexCylGeo,
      brassMat,
      lv3BoltSpecs,
      this.wallsLv3Group,
    );

    this.wallsLv3Group.visible = false;
    this.root.add(this.wallsLv3Group);

    // === Lv4 Fortress Steel Armor Plates + Glowing Interior/Exterior Radiator Heating Pipes (<= 2 draw calls!) ===
    const lv4ArmorSpecs: BoxInstanceSpec[] = [];
    // Corner fortified bastion armor fins & heavy radiator manifold brackets
    for (const [cx, cz] of corners) {
      const sx = Math.sign(cx);
      const sz = Math.sign(cz);
      lv4ArmorSpecs.push(
        {
          pos: [cx + sx * 0.24, 1.55, cz + sz * 0.24],
          scale: [0.36, wallHeight + 0.14, 0.36],
          rot: [0, Math.PI / 4, 0],
          color: 0x455468,
        },
        {
          pos: [cx + sx * 0.3, 0.56, cz + sz * 0.3],
          scale: [0.46, 0.22, 0.46],
          rot: [0, Math.PI / 4, 0],
          color: 0xd07e46,
        },
        {
          pos: [cx + sx * 0.3, 2.58, cz + sz * 0.3],
          scale: [0.46, 0.22, 0.46],
          rot: [0, Math.PI / 4, 0],
          color: 0xd07e46,
        },
      );
    }
    // Reinforced fortress parapet ribs along north, west, east tops + pipe mounting clamps
    for (const bx of [-3.4, -1.7, 0, 1.7, 3.4]) {
      lv4ArmorSpecs.push({
        pos: [bx, wallHeight + 0.18, minZ],
        scale: [0.42, 0.18, 0.52],
        color: 0x4e5d70,
      });
    }
    for (const wx of [minX, maxX]) {
      const outSign = Math.sign(wx);
      for (const bz of [-2.6, -1.25, 1.45, 2.7]) {
        lv4ArmorSpecs.push(
          {
            pos: [wx, wallHeight + 0.18, bz],
            scale: [0.52, 0.18, 0.42],
            color: 0x4e5d70,
          },
          {
            pos: [wx + outSign * 0.24, 1.55, bz],
            scale: [0.16, 2.15, 0.2],
            color: 0x5c6d84,
          },
        );
      }
    }
    this.createInstancedFromSpecs(this.unitBoxGeo, armorBatchMat, lv4ArmorSpecs, this.wallsLv4Group, {
      castShadow: true,
    });

    // Glowing orange-red interior & exterior radiator heating pipes (1 InstancedMesh = 1 draw call!)
    this.wallLv4PipeMat = new THREE.MeshStandardMaterial({
      color: 0xff8a47,
      emissive: new THREE.Color(0xff6b24),
      emissiveIntensity: 1.5,
      roughness: 0.28,
      metalness: 0.62,
    });

    const lv4PipeSpecs: BoxInstanceSpec[] = [];
    const pipeR = 0.095;
    // North wall interior (minZ + 0.22) & exterior (minZ - 0.22) horizontal radiator loops
    for (const nz of [minZ + 0.22, minZ - 0.22]) {
      for (const py of [0.52, 2.58]) {
        lv4PipeSpecs.push({
          pos: [0, py, nz],
          scale: [pipeR, width - 0.1, pipeR],
          rot: [0, 0, Math.PI / 2],
        });
      }
      // Vertical connecting risers
      for (const rx of [-3.8, -1.6, 1.6, 3.8]) {
        lv4PipeSpecs.push({
          pos: [rx, 1.55, nz],
          scale: [pipeR * 0.85, 2.08, pipeR * 0.85],
        });
      }
    }
    // West & East wall interior & exterior horizontal radiator loops (below & above windows!)
    for (const wx of [minX, maxX]) {
      const sign = Math.sign(wx);
      for (const px of [wx - sign * 0.22, wx + sign * 0.24]) {
        for (const py of [0.52, 2.58]) {
          lv4PipeSpecs.push({
            pos: [px, py, 0],
            scale: [pipeR, depth - 0.1, pipeR],
            rot: [Math.PI / 2, 0, 0],
          });
        }
        // Vertical risers clear of windows (windows span z in [-0.52, 0.92])
        for (const rz of [-2.8, -1.18, 1.42, 2.85]) {
          lv4PipeSpecs.push({
            pos: [px, 1.55, rz],
            scale: [pipeR * 0.85, 2.08, pipeR * 0.85],
          });
        }
      }
    }
    this.createInstancedFromSpecs(
      this.unitCylGeo,
      this.wallLv4PipeMat,
      lv4PipeSpecs,
      this.wallsLv4Group,
    );

    this.wallsLv4Group.visible = false;
    this.root.add(this.wallsLv4Group);

    this.addInteractableHitbox(
      this.root,
      [3.2, 2.6, 0.6],
      [0, 1.4, minZ],
      { kind: 'facility', facility: 'walls', x: 0, z: minZ },
    );
  }

  private buildCutawayShell(): void {
    const { minX, maxX, minZ, maxZ, wallHeight, roofPeakY, doorHalfWidth, doorZ } = BUNKER_BOUNDS;
    const t = 0.26;
    const doorTopY = 2.35;

    // Front South Wall (6 boxes -> 1 InstancedMesh)
    const leftLen = -doorHalfWidth - minX;
    const lintelH = wallHeight - doorTopY;
    const seMinX = 2.5 - 0.72;
    const seMaxX = 2.5 + 0.72;
    const segMidLen = seMinX - doorHalfWidth;
    const segFarLen = maxX - seMaxX;

    const southWallSpecs: BoxInstanceSpec[] = [
      { pos: [minX + leftLen / 2, wallHeight / 2, doorZ], scale: [leftLen, wallHeight, t] },
      { pos: [0, doorTopY + lintelH / 2, doorZ], scale: [doorHalfWidth * 2, lintelH, t] },
      {
        pos: [doorHalfWidth + segMidLen / 2, wallHeight / 2, doorZ],
        scale: [segMidLen, wallHeight, t],
      },
      { pos: [seMaxX + segFarLen / 2, wallHeight / 2, doorZ], scale: [segFarLen, wallHeight, t] },
      { pos: [2.5, 0.5, doorZ], scale: [seMaxX - seMinX, 1.0, t] },
      {
        pos: [2.5, 2.24 + (wallHeight - 2.24) / 2, doorZ],
        scale: [seMaxX - seMinX, wallHeight - 2.24, t],
      },
    ];
    this.wallCutawayInstanced = this.createInstancedFromSpecs(
      this.unitBoxGeo,
      this.wallCutawayLv1Mat,
      southWallSpecs,
      this.cutawayGroup,
      { receiveShadow: true },
    );

    // Cutaway South Wall Lv2 & Lv3 steel trim (batched)
    const southSteelMat = this.registerCutawayMat(
      new THREE.MeshStandardMaterial({
        color: 0x58667a,
        bumpMap: this.pbr.steelArmorBumpMap,
        bumpScale: 0.07,
        roughnessMap: this.pbr.steelArmorRoughnessMap,
        roughness: 0.88,
        metalness: 0.46,
      }),
    );
    const southBrassMat = this.registerCutawayMat(
      new THREE.MeshStandardMaterial({ color: 0xdca74d, roughness: 0.3, metalness: 0.72 }),
    );

    const southLv2Specs: BoxInstanceSpec[] = [-3.1, -1.35, 1.35, 3.8].map((sx) => ({
      pos: [sx, wallHeight / 2, doorZ],
      scale: [0.18, wallHeight + 0.04, 0.34],
    }));
    this.createInstancedFromSpecs(
      this.unitBoxGeo,
      southSteelMat,
      southLv2Specs,
      this.southWallsLv2Group,
    );
    this.southWallsLv2Group.visible = false;
    this.cutawayGroup.add(this.southWallsLv2Group);

    const southCrown = new THREE.Mesh(this.unitBoxGeo, southSteelMat);
    southCrown.scale.set(maxX - minX + 0.4, 0.2, 0.42);
    southCrown.position.set(0, wallHeight + 0.04, doorZ);
    this.southWallsLv3Group.add(southCrown);

    const southBoltSpecs: BoxInstanceSpec[] = [-3.6, -2.2, 0, 3.8].map((rx) => ({
      pos: [rx, 2.72, doorZ],
      scale: [0.12, 0.38, 0.12],
      rot: [Math.PI / 2, 0, 0],
    }));
    this.createInstancedFromSpecs(
      this.unitHexCylGeo,
      southBrassMat,
      southBoltSpecs,
      this.southWallsLv3Group,
    );
    this.southWallsLv3Group.visible = false;
    this.cutawayGroup.add(this.southWallsLv3Group);

    // Cutaway South Wall Lv4 glowing exterior radiator pipes (1 InstancedMesh, fades cleanly with cutaway)
    this.wallLv4SouthPipeMat = this.registerCutawayMat(
      new THREE.MeshStandardMaterial({
        color: 0xff8a47,
        emissive: new THREE.Color(0xff6b24),
        emissiveIntensity: 1.5,
        roughness: 0.28,
        metalness: 0.62,
      }),
    );
    const southLv4PipeSpecs: BoxInstanceSpec[] = [
      // Upper horizontal thermal header across south facade (above door & SE window)
      { pos: [0, 2.58, doorZ + 0.24], scale: [0.095, maxX - minX - 0.1, 0.095], rot: [0, 0, Math.PI / 2] },
      // Lower horizontal radiator runs left & right of doorway
      { pos: [-2.8, 0.52, doorZ + 0.24], scale: [0.095, 2.85, 0.095], rot: [0, 0, Math.PI / 2] },
      { pos: [2.8, 0.52, doorZ + 0.24], scale: [0.095, 2.85, 0.095], rot: [0, 0, Math.PI / 2] },
      // Vertical risers flanking doorway & corners
      { pos: [-1.36, 1.55, doorZ + 0.24], scale: [0.08, 2.08, 0.08] },
      { pos: [1.36, 1.55, doorZ + 0.24], scale: [0.08, 2.08, 0.08] },
      { pos: [-4.12, 1.55, doorZ + 0.24], scale: [0.08, 2.08, 0.08] },
      { pos: [4.12, 1.55, doorZ + 0.24], scale: [0.08, 2.08, 0.08] },
    ];
    this.createInstancedFromSpecs(
      this.unitCylGeo,
      this.wallLv4SouthPipeMat,
      southLv4PipeSpecs,
      this.southWallsLv4Group,
    );
    this.southWallsLv4Group.visible = false;
    this.cutawayGroup.add(this.southWallsLv4Group);

    // Door Frame, Fascia & Ridge Beam (6 boxes -> 1 InstancedMesh)
    const roofWidth = maxX - minX + 1.1;
    const halfSpanZ = (maxZ - minZ) / 2 + 0.72;
    const riseY = roofPeakY - wallHeight + 0.25;
    const slopeLen = Math.hypot(halfSpanZ, riseY);
    const slopeAngle = Math.atan2(riseY, halfSpanZ);
    const midY = roofPeakY - riseY / 2;
    const midZ = halfSpanZ / 2;
    const eaveY = roofPeakY - riseY;

    const doorFrameMat = this.registerCutawayMat(
      new THREE.MeshStandardMaterial({ color: 0x4b2f1a, roughness: 0.82 }),
    );
    const timberTrimSpecs: BoxInstanceSpec[] = [
      { pos: [-doorHalfWidth, (doorTopY + 0.1) / 2, doorZ], scale: [0.16, doorTopY + 0.1, 0.36] },
      { pos: [doorHalfWidth, (doorTopY + 0.1) / 2, doorZ], scale: [0.16, doorTopY + 0.1, 0.36] },
      { pos: [0, doorTopY + 0.08, doorZ], scale: [doorHalfWidth * 2 + 0.32, 0.18, 0.4] },
      { pos: [0, eaveY - 0.04, -halfSpanZ], scale: [roofWidth + 0.06, 0.2, 0.16] },
      { pos: [0, eaveY - 0.04, halfSpanZ], scale: [roofWidth + 0.06, 0.2, 0.16] },
      { pos: [0, roofPeakY - 0.06, 0], scale: [roofWidth + 0.24, 0.24, 0.24] },
    ];
    this.createInstancedFromSpecs(
      this.unitBoxGeo,
      doorFrameMat,
      timberTrimSpecs,
      this.cutawayGroup,
    );

    const doorLeafMat = this.registerCutawayMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.woodPlankMap,
        bumpMap: this.pbr.woodPlankBumpMap,
        bumpScale: 0.07,
        color: 0xa46c40,
        roughness: 0.78,
      }),
    );
    const doorLeaf = new THREE.Mesh(this.unitBoxGeo, doorLeafMat);
    doorLeaf.scale.set(1.05, 2.22, 0.1);
    doorLeaf.position.set(-doorHalfWidth + 0.12, 1.15, doorZ - 0.56);
    doorLeaf.rotation.y = Math.PI * 0.44;
    this.cutawayGroup.add(doorLeaf);

    const ironMat = this.registerCutawayMat(
      new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.5, metalness: 0.75 }),
    );
    // v13.0 Batched porch lantern brackets (1 overhead + 2 Lv2-4 flanking doorway sconces -> 1 draw call, +0 net DC)
    this.porchBracketsMesh = new THREE.InstancedMesh(this.unitBoxGeo, ironMat, 3);
    this.porchBracketsMesh.frustumCulled = false;
    this.cutawayGroup.add(this.porchBracketsMesh);

    // v13.0 Batched porch lantern glowing cores (1 overhead + 2 Lv2-4 flanking doorway sconces -> 1 draw call, +0 net DC)
    this.porchLanternsMesh = new THREE.InstancedMesh(this.unitHexCylGeo, this.porchLanternMat, 3);
    this.porchLanternsMesh.frustumCulled = false;
    this.cutawayGroup.add(this.porchLanternsMesh);

    // Batched iron caps (central lantern cap + chimney cap + 2 Lv2-4 flanking sconce caps -> 1 draw call, +0 net DC)
    this.porchIronCapsMesh = new THREE.InstancedMesh(this.unitConeGeo, ironMat, 4);
    this.porchIronCapsMesh.frustumCulled = false;
    this.cutawayGroup.add(this.porchIronCapsMesh);

    // Batched iron flues/bases (central lantern base + chimney flue + 2 Lv2-4 flanking sconce bases -> 1 draw call, +0 net DC)
    this.porchIronFluesMesh = new THREE.InstancedMesh(this.unitHexCylGeo, ironMat, 4);
    this.porchIronFluesMesh.frustumCulled = false;
    this.cutawayGroup.add(this.porchIronFluesMesh);

    this.applyPorchLanternTier(1);

    // Doorway clickable hitbox
    this.addInteractableHitbox(
      this.root,
      [doorHalfWidth * 2.0, 2.3, 0.85],
      [0, 1.15, doorZ],
      { kind: 'door', x: 0, z: doorZ },
    );

    // Snow-Covered Pitched Gable Timber Roof (batched decks, dynamic snow-melt cap, dynamic snow drifts)
    this.roofGeometryParams.roofWidth = roofWidth;
    this.roofGeometryParams.halfSpanZ = halfSpanZ;
    this.roofGeometryParams.riseY = riseY;
    this.roofGeometryParams.slopeLen = slopeLen;
    this.roofGeometryParams.slopeAngle = slopeAngle;
    this.roofGeometryParams.midY = midY;
    this.roofGeometryParams.midZ = midZ;
    this.roofGeometryParams.eaveY = eaveY;
    this.roofGeometryParams.roofPeakY = roofPeakY;

    const roofWoodMat = this.registerCutawayMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.woodPlankMap,
        bumpMap: this.pbr.woodPlankBumpMap,
        bumpScale: 0.07,
        color: 0x764f30,
        roughness: 0.84,
      }),
    );

    const roofSnowUniforms = this.roofSnowUniforms;
    this.roofSnowMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.74,
      metalness: 0.04,
    });
    this.roofSnowMat.customProgramCacheKey = () => 'frostfall-roof-snow-melt-v10';
    this.roofSnowMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = roofSnowUniforms.uTime;
      shader.uniforms.uMeltRadius = roofSnowUniforms.uMeltRadius;
      shader.uniforms.uMeltIntensity = roofSnowUniforms.uMeltIntensity;
      shader.uniforms.uSnowThickness = roofSnowUniforms.uSnowThickness;
      shader.uniforms.uFurnaceTier = roofSnowUniforms.uFurnaceTier;
      shader.uniforms.uChimneyPos = roofSnowUniforms.uChimneyPos;
      shader.uniforms.uCutawayOpacity = roofSnowUniforms.uCutawayOpacity;
      shader.uniforms.uStokeFlare = roofSnowUniforms.uStokeFlare;
      shader.uniforms.uStormIntensity = roofSnowUniforms.uStormIntensity;
      shader.uniforms.uThermalVision = roofSnowUniforms.uThermalVision;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uMeltRadius;
          uniform float uMeltIntensity;
          uniform float uFurnaceTier;
          uniform vec2 uChimneyPos;
          varying vec3 vRoofLocalPos;
          varying vec3 vRoofLocalNormal;

          float rmVertSmin(float a, float b, float k) {
            float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
            return mix(b, a, h) - k * h * (1.0 - h);
          }
          `,
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          vec4 rmVertLocal = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            rmVertLocal = instanceMatrix * rmVertLocal;
          #endif
          if ( position.y > 0.0 ) {
            vec2 rmXZ = rmVertLocal.xz;
            float rmDistC = length( rmXZ - uChimneyPos );
            float rmRadialSd = rmDistC - uMeltRadius;
            float rmRidgeHalfLen = min( 4.35, max( 0.0, ( uMeltRadius - 0.55 ) * 1.28 ) );
            float rmDxR = max( 0.0, abs( rmXZ.x - uChimneyPos.x ) - rmRidgeHalfLen );
            float rmRidgeBand = 0.52 + clamp( uFurnaceTier - 1.0, 0.0, 3.0 ) * 0.14 + uMeltIntensity * 0.24;
            float rmRidgeSd = length( vec2( rmDxR * 0.92, abs( rmXZ.y ) ) ) - rmRidgeBand;
            float rmActiveRidge = mix( 99.0, rmRidgeSd, smoothstep( 0.35, 1.1, uMeltRadius ) );
            float rmWobble = 0.14 * sin( rmXZ.x * 1.9 + rmXZ.y * 1.4 ) + 0.09 * cos( rmXZ.x * 3.1 - rmXZ.y * 2.3 );
            float rmEaveGuard = smoothstep( 3.35, 4.35, abs( rmXZ.y ) ) * 0.85 + smoothstep( 4.2, 4.95, abs( rmXZ.x ) ) * 0.75;
            float rmSd = rmVertSmin( rmRadialSd, rmActiveRidge, 0.95 ) + rmWobble + rmEaveGuard;
            float rmActive = smoothstep( 0.02, 0.22, uMeltIntensity );
            float rmVertMelt = ( 1.0 - smoothstep( -0.32, 0.24, rmSd ) ) * rmActive;
            float rmVertBank = smoothstep( 0.12, 0.55, rmSd ) * ( 1.0 - smoothstep( 0.55, 1.35, rmSd ) ) * rmActive;
            transformed.y = transformed.y - rmVertMelt * 0.72 + rmVertBank * 0.10;
          }
          `,
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `
          #include <worldpos_vertex>
          vec4 rmFinalLocal = vec4( transformed, 1.0 );
          vec3 rmFinalNorm = objectNormal;
          #ifdef USE_INSTANCING
            rmFinalLocal = instanceMatrix * rmFinalLocal;
            rmFinalNorm = mat3( instanceMatrix ) * rmFinalNorm;
          #endif
          vRoofLocalPos = rmFinalLocal.xyz;
          vRoofLocalNormal = normalize( rmFinalNorm );
          `,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uTime;
          uniform float uMeltRadius;
          uniform float uMeltIntensity;
          uniform float uSnowThickness;
          uniform float uFurnaceTier;
          uniform vec2 uChimneyPos;
          uniform float uCutawayOpacity;
          uniform float uStokeFlare;
          uniform float uStormIntensity;
          uniform float uThermalVision;

          varying vec3 vRoofLocalPos;
          varying vec3 vRoofLocalNormal;

          float rmHash21(vec2 p) {
            p = fract(p * vec2(127.31, 311.73));
            p += dot(p, p + 34.23);
            return fract(p.x * p.y);
          }

          float rmNoise2D(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = rmHash21(i);
            float b = rmHash21(i + vec2(1.0, 0.0));
            float c = rmHash21(i + vec2(0.0, 1.0));
            float d = rmHash21(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          float rmFbm2D(vec2 p) {
            float v = 0.0;
            v += 0.56 * rmNoise2D(p);
            v += 0.29 * rmNoise2D(p * 2.11 + vec2(4.7, 1.9));
            v += 0.15 * rmNoise2D(p * 4.27 - vec2(2.3, 5.1));
            return v;
          }

          float rmSmin(float a, float b, float k) {
            float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
            return mix(b, a, h) - k * h * (1.0 - h);
          }
          `,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>

          vec2 rmXZ = vRoofLocalPos.xz;
          float rmDistChimney = length( rmXZ - uChimneyPos );
          float rmRadialSd = rmDistChimney - uMeltRadius;

          // Organic ridge melt channel along |z| < 0.9 expanding with furnace heat & tier
          float rmRidgeHalfLen = min( 4.35, max( 0.0, ( uMeltRadius - 0.55 ) * 1.28 ) );
          float rmDxRidge = max( 0.0, abs( rmXZ.x - uChimneyPos.x ) - rmRidgeHalfLen );
          float rmRidgeBand = 0.52 + clamp( uFurnaceTier - 1.0, 0.0, 3.0 ) * 0.14 + uMeltIntensity * 0.24;
          float rmRidgeSd = length( vec2( rmDxRidge * 0.92, abs( rmXZ.y ) ) ) - rmRidgeBand;
          float rmActiveRidge = mix( 99.0, rmRidgeSd, smoothstep( 0.35, 1.1, uMeltRadius ) );

          float rmEdgeFbm = rmFbm2D( rmXZ * 0.95 + vec2( 3.1, -1.7 ) );
          float rmSineEdge = 0.14 * sin( rmXZ.x * 1.9 + rmXZ.y * 1.4 ) + 0.09 * cos( rmXZ.x * 3.1 - rmXZ.y * 2.3 );
          float rmOrganic = ( rmEdgeFbm - 0.5 ) * 0.78 + rmSineEdge;

          // Keep cold snowdrifts prominent along outer roof eaves for vivid warm-vs-cold contrast
          float rmEaveColdGuard = smoothstep( 3.35, 4.35, abs( rmXZ.y ) ) * 0.85
                                + smoothstep( 4.20, 4.95, abs( rmXZ.x ) ) * 0.75;

          float rmCombinedSd = rmSmin( rmRadialSd, rmActiveRidge, 0.95 ) + rmOrganic + rmEaveColdGuard;
          float rmMeltActive = smoothstep( 0.02, 0.22, uMeltIntensity );
          float rmMeltMask = ( 1.0 - smoothstep( -0.26, 0.20, rmCombinedSd ) ) * rmMeltActive;
          float rmWetRim = smoothstep( -0.34, 0.02, rmCombinedSd ) * ( 1.0 - smoothstep( 0.02, 0.44, rmCombinedSd ) ) * rmMeltActive;
          float rmSnowBank = smoothstep( 0.12, 0.52, rmCombinedSd ) * ( 1.0 - smoothstep( 0.52, 1.18, rmCombinedSd ) ) * rmMeltActive;
          float rmSteelBlend = smoothstep( 2.15, 2.85, uFurnaceTier );
          float rmChimneyGlow = exp( -rmDistChimney * rmDistChimney * 0.26 ) * rmMeltMask * uMeltIntensity;

          // Bare roof Lv1-2: Dark weathered timber shingles
          vec2 rmSlopeUv = vec2( rmXZ.x, rmXZ.y * 1.12 );
          float rmShingleRow = floor( rmSlopeUv.y * 3.8 );
          float rmShingleCol = rmSlopeUv.x * 2.2 + mod( rmShingleRow, 2.0 ) * 0.5;
          float rmRowFrac = fract( rmSlopeUv.y * 3.8 );
          float rmColFrac = fract( rmShingleCol );
          float rmTileSeed = rmHash21( vec2( floor( rmShingleCol ), rmShingleRow ) );
          float rmWoodGrain = rmNoise2D( vec2( rmSlopeUv.x * 6.5, rmSlopeUv.y * 28.0 ) );
          float rmCourseShade = smoothstep( 0.0, 0.16, rmRowFrac ) * ( 0.82 + 0.18 * rmRowFrac );
          float rmVertSeam = smoothstep( 0.0, 0.055, rmColFrac ) * smoothstep( 1.0, 0.945, rmColFrac );
          vec3 rmTimberCol = mix( vec3( 0.105, 0.068, 0.042 ), vec3( 0.235, 0.152, 0.095 ), rmTileSeed * 0.65 + rmWoodGrain * 0.35 );
          rmTimberCol *= ( 0.58 + 0.42 * rmCourseShade * rmVertSeam );
          rmTimberCol += vec3( 0.055, 0.036, 0.022 ) * smoothstep( 0.84, 0.98, rmRowFrac );

          // Bare roof Lv3-4: Dark riveted cold-steel roof panels
          float rmRibFrac = fract( rmSlopeUv.x * 1.12 + 0.5 );
          float rmRibDist = min( rmRibFrac, 1.0 - rmRibFrac );
          float rmRibLine = 1.0 - smoothstep( 0.0, 0.075, rmRibDist );
          float rmLapFrac = fract( rmSlopeUv.y * 0.74 );
          float rmLapShade = smoothstep( 0.0, 0.08, rmLapFrac );
          vec2 rmRivetCell = fract( vec2( rmSlopeUv.x * 4.48, rmSlopeUv.y * 2.96 ) ) - 0.5;
          float rmRivetDot = 1.0 - smoothstep( 0.10, 0.20, length( rmRivetCell ) );
          float rmRivetBand = clamp( smoothstep( 0.24, 0.08, abs( rmLapFrac - 0.14 ) ) + smoothstep( 0.22, 0.08, rmRibDist ), 0.0, 1.0 );
          float rmRivet = rmRivetDot * rmRivetBand;
          float rmSteelGrain = rmFbm2D( vec2( rmSlopeUv.x * 3.5, rmSlopeUv.y * 12.0 ) );
          vec3 rmSteelCol = mix( vec3( 0.095, 0.128, 0.178 ), vec3( 0.195, 0.248, 0.325 ), rmSteelGrain * 0.72 + 0.28 );
          rmSteelCol *= ( 0.70 + 0.30 * rmLapShade );
          rmSteelCol += vec3( 0.11, 0.14, 0.185 ) * rmRibLine;
          rmSteelCol += vec3( 0.17, 0.21, 0.265 ) * rmRivet;
          // Subtle warm brass/copper thermal conduit glint on Lv4 steel ribs near chimney
          float rmLv4Heat = smoothstep( 3.4, 3.9, uFurnaceTier ) * rmRibLine * exp( -rmDistChimney * 0.42 );
          rmSteelCol = mix( rmSteelCol, vec3( 0.58, 0.34, 0.16 ), rmLv4Heat * 0.65 );

          vec3 rmBareRoof = mix( rmTimberCol, rmSteelCol, rmSteelBlend );
          // Damp water darkening along the melt frontier
          rmBareRoof *= ( 1.0 - rmWetRim * 0.36 );

          // Cold snow cap shifting to cool arctic blue under heavy storm & thick snow
          float rmColdTint = clamp( ( uSnowThickness - 0.35 ) / 0.65 * 0.66 + uStormIntensity * 0.44, 0.0, 1.0 );
          vec3 rmSnowCol = mix( vec3( 0.94, 0.97, 1.0 ), vec3( 0.72, 0.87, 0.995 ), rmColdTint );
          float rmDriftGrain = rmFbm2D( rmXZ * 1.9 + vec2( 0.0, uSnowThickness * 1.4 ) );
          rmSnowCol *= ( 0.90 + 0.14 * rmDriftGrain );
          float rmSparkle = pow( rmNoise2D( rmXZ * 22.0 ), 7.0 ) * ( 1.0 - rmMeltMask );
          rmSnowCol += vec3( 0.24, 0.30, 0.36 ) * rmSparkle;
          // Compact icy-blue slush shoulder right outside wet rim
          rmSnowCol = mix( rmSnowCol, vec3( 0.56, 0.78, 0.96 ), rmSnowBank * 0.52 );

          vec3 rmSurface = mix( rmSnowCol, rmBareRoof, rmMeltMask );
          // Crisp dark damp-ice rim & specular meniscus contrast
          rmSurface = mix( rmSurface, rmBareRoof * 0.55 + vec3( 0.09, 0.16, 0.24 ), rmWetRim * 0.58 );

          diffuseColor.rgb = rmSurface;
          diffuseColor.a *= uCutawayOpacity;
          if ( diffuseColor.a <= 0.01 ) discard;

          // v10.0 Frostpunk Roof Thermal Vision (+0 draw calls)
          float rmThermalBlend = clamp( uThermalVision, 0.0, 1.0 );
          vec3 rmThermalEmissive = vec3( 0.0 );
          if ( rmThermalBlend > 0.001 ) {
            float rmEffRad = max( 1.35, uMeltRadius * 1.24 );
            float rmRadialHeat = pow( clamp( 1.0 - rmDistChimney / rmEffRad, 0.0, 1.0 ), 1.15 );
            float rmRidgeHeat = ( 1.0 - smoothstep( -0.35, 1.45, rmCombinedSd ) ) * ( 0.48 + 0.34 * clamp( ( uFurnaceTier - 1.0 ) / 3.0, 0.0, 1.0 ) );
            float rmEaveCool = clamp( rmEaveColdGuard * 0.68, 0.0, 0.88 );
            float rmThPower = clamp( 0.16 + uMeltIntensity * 0.96 + uStokeFlare * 0.42, 0.0, 1.42 );
            float rmThHeat = clamp( max( rmRadialHeat, rmRidgeHeat ) * rmThPower * ( 1.0 - rmEaveCool * 0.72 ), 0.0, 1.35 );

            vec3 rmThCobalt = vec3( 0.035, 0.078, 0.212 ); // #091436
            vec3 rmThIndigo = vec3( 0.094, 0.161, 0.361 ); // #18295c
            vec3 rmThViolet = vec3( 0.245, 0.085, 0.485 );
            vec3 rmThCrimson = vec3( 0.785, 0.120, 0.185 );
            vec3 rmThOrange = vec3( 0.985, 0.295, 0.035 );
            vec3 rmThGold = vec3( 1.000, 0.615, 0.085 );
            vec3 rmThCore = vec3( 1.000, 0.825, 0.265 );

            vec3 rmThCol = mix( rmThCobalt, rmThIndigo, clamp( 0.25 + 0.55 * rmDriftGrain - rmEaveCool * 0.35, 0.0, 1.0 ) );
            rmThCol = mix( rmThCol, rmThViolet, smoothstep( 0.08, 0.26, rmThHeat ) );
            rmThCol = mix( rmThCol, rmThCrimson, smoothstep( 0.26, 0.52, rmThHeat ) );
            rmThCol = mix( rmThCol, rmThOrange, smoothstep( 0.52, 0.78, rmThHeat ) );
            rmThCol = mix( rmThCol, rmThGold, smoothstep( 0.78, 1.04, rmThHeat ) );
            rmThCol = mix( rmThCol, rmThCore, smoothstep( 1.04, 1.32, rmThHeat ) );

            float rmIsoRing = ( 1.0 - smoothstep( 0.015, 0.070, abs( fract( rmThHeat * 4.5 ) - 0.5 ) ) ) * smoothstep( 0.09, 0.22, rmThHeat );
            float rmFrontierRing = exp( -pow( rmCombinedSd / 0.16, 2.0 ) ) * rmMeltActive;
            vec2 rmGridF = abs( fract( rmXZ * 1.0 + 0.5 ) - 0.5 );
            float rmSlopeGrid = 1.0 - smoothstep( 0.015, 0.042, min( rmGridF.x, rmGridF.y ) );

            vec3 rmIsoCol = mix( vec3( 1.0, 0.48, 0.10 ), vec3( 1.0, 0.84, 0.34 ), smoothstep( 0.35, 0.95, rmThHeat ) );
            vec3 rmThGlow = rmIsoCol * ( rmIsoRing * 0.22 + rmFrontierRing * 0.36 ) + mix( vec3( 0.20, 0.48, 0.90 ), rmIsoCol, smoothstep( 0.25, 0.85, rmThHeat ) ) * rmSlopeGrid * 0.14;
            rmThCol = mix( rmThCol, rmIsoCol, clamp( rmIsoRing * 0.36 + rmFrontierRing * 0.46, 0.0, 0.66 ) );

            diffuseColor.rgb = mix( diffuseColor.rgb, rmThCol * 0.16, rmThermalBlend );
            rmThermalEmissive = min( rmThCol * 0.72 + rmThGlow * 0.78, vec3( 1.06 ) );
          }
          `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
          #include <roughnessmap_fragment>
          float rmBareRough = mix( 0.60, 0.34, rmSteelBlend );
          roughnessFactor = mix( 0.74, rmBareRough, rmMeltMask );
          roughnessFactor = mix( roughnessFactor, 0.09, rmWetRim );
          roughnessFactor = mix( roughnessFactor, 0.88, rmThermalBlend );
          `,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          /* glsl */ `
          #include <metalnessmap_fragment>
          float rmBareMetal = mix( 0.08, 0.68, rmSteelBlend );
          metalnessFactor = mix( 0.04, rmBareMetal, rmMeltMask );
          metalnessFactor = mix( metalnessFactor, 0.24, rmWetRim );
          metalnessFactor = mix( metalnessFactor, 0.04, rmThermalBlend );
          `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `
          #include <emissivemap_fragment>
          float rmFlicker = 0.88 + 0.12 * sin( uTime * 6.4 + vRoofLocalPos.x * 1.3 );
          float rmSlopeUp = clamp( vRoofLocalNormal.y, 0.25, 1.0 );
          vec3 rmWarmBounce = vec3( 1.0, 0.45, 0.10 ) * rmChimneyGlow * ( 0.34 + uStokeFlare * 0.42 ) * rmFlicker;
          float rmRimGlint = 0.76 + 0.24 * sin( uTime * 3.8 + vRoofLocalPos.x * 4.5 + vRoofLocalPos.z * 3.5 );
          vec3 rmWetSheen = mix( vec3( 0.28, 0.62, 0.90 ), vec3( 1.0, 0.70, 0.28 ), clamp( rmChimneyGlow * 1.2 + 0.20, 0.0, 1.0 ) ) * rmWetRim * 0.30 * rmRimGlint * rmSlopeUp;
          vec3 rmNormalEmissive = ( rmWarmBounce + rmWetSheen ) * uCutawayOpacity;
          totalEmissiveRadiance += mix( rmNormalEmissive, rmThermalEmissive * uCutawayOpacity, rmThermalBlend );
          `,
        );
    };

    this.roofDriftSnowMat = this.registerCutawayMat(
      new THREE.MeshStandardMaterial({
        color: 0xedf6ff,
        roughness: 0.72,
        metalness: 0.04,
      }),
    );

    const deckSpecs: BoxInstanceSpec[] = [-1, 1].map((sign) => ({
      pos: [0, midY, sign * midZ],
      scale: [roofWidth, 0.22, slopeLen],
      rot: [sign * slopeAngle, 0, 0],
    }));
    this.createInstancedFromSpecs(this.unitBoxGeo, roofWoodMat, deckSpecs, this.cutawayGroup, {
      castShadow: true,
      receiveShadow: true,
    });

    // Subdivided roof snow cap (2 sloped slabs + chimney collar cap = 1 single InstancedMesh, 0 extra draw calls)
    const roofSnowGeo = new THREE.BoxGeometry(1, 1, 1, 18, 1, 12);
    this.roofSnowMesh = new THREE.InstancedMesh(roofSnowGeo, this.roofSnowMat, 3);
    this.roofSnowMesh.name = 'RoofSnowCap';
    this.roofSnowMesh.receiveShadow = true;
    this.roofSnowMesh.frustumCulled = false;
    this.cutawayGroup.add(this.roofSnowMesh);

    // 17 snow drifts (12 eave drifts + 5 ridge drifts) -> 1 InstancedMesh dynamically shrunk in melt zone
    this.roofDriftBaseSpecs.length = 0;
    for (const sign of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const sx = -4.2 + i * 1.68;
        this.roofDriftBaseSpecs.push({
          pos: [sx, eaveY + 0.22, sign * (halfSpanZ - 0.1)],
          scale: [1.93, 0.38, 0.69],
          isRidge: false,
        });
      }
    }
    for (let i = 0; i < 5; i++) {
      const rx = -3.8 + i * 1.9;
      this.roofDriftBaseSpecs.push({
        pos: [rx, roofPeakY + 0.18 + (i % 2) * 0.06, 0],
        scale: [2.3, 0.54, 1.01],
        isRidge: true,
      });
    }
    this.roofDriftsMesh = new THREE.InstancedMesh(
      this.unitSphereGeo,
      this.roofDriftSnowMat,
      this.roofDriftBaseSpecs.length,
    );
    this.roofDriftsMesh.name = 'RoofSnowDrifts';
    this.roofDriftsMesh.frustumCulled = false;
    this.cutawayGroup.add(this.roofDriftsMesh);

    this.applyRoofSnowGeometry();

    // v9.0 Soft Eaves Thermal Mist (16 pooled billboard puffs -> <= +1 Draw Call, 0 when cutaway/cold)
    this.eavesMistSlots.length = 0;
    // 8 front (south) eave vapor slots
    for (let i = 0; i < 8; i++) {
      const tPos = i / 7;
      const mx = -4.1 + tPos * 8.2;
      this.eavesMistSlots.push({
        anchorX: mx,
        anchorY: eaveY - 0.16,
        anchorZ: halfSpanZ + 0.08,
        outX: (tPos - 0.5) * 0.28,
        outZ: 0.72,
        phase: (i * 0.173) % 1,
        speed: 0.24 + (i % 3) * 0.045,
        baseScale: 0.58 + (i % 2) * 0.14,
        growScale: 1.05 + (i % 3) * 0.22,
        maxOpacity: 0.26 + (i % 2) * 0.06,
      });
    }
    // 4 west + 4 east sloped eave vapor slots
    for (const sideSign of [-1, 1]) {
      const ex = sideSign * (roofWidth / 2 + 0.06);
      for (let i = 0; i < 4; i++) {
        const tz = i / 3;
        const mz = -2.75 + tz * 5.5;
        const slopeRatio = Math.min(1, Math.abs(mz) / halfSpanZ);
        const my = roofPeakY - slopeRatio * riseY - 0.18;
        this.eavesMistSlots.push({
          anchorX: ex,
          anchorY: my,
          anchorZ: mz,
          outX: sideSign * 0.78,
          outZ: (tz - 0.5) * 0.22,
          phase: ((i + (sideSign > 0 ? 2 : 0)) * 0.237 + 0.11) % 1,
          speed: 0.23 + (i % 3) * 0.04,
          baseScale: 0.54 + (i % 2) * 0.12,
          growScale: 0.98 + (i % 3) * 0.2,
          maxOpacity: 0.24 + (i % 2) * 0.05,
        });
      }
    }
    // v11.0 8 soft rising warm-amber thermal shimmer puffs hovering above Lv.2-4 chimney flue mouth (same InstancedMesh -> 0 extra draw calls)
    for (let i = 0; i < CHIMNEY_SHIMMER_COUNT; i++) {
      const ang = (i / CHIMNEY_SHIMMER_COUNT) * Math.PI * 2 + 0.35;
      const rad = 0.12 + (i % 3) * 0.08;
      this.eavesMistSlots.push({
        anchorX: BUNKER_BOUNDS.furnaceX + Math.cos(ang) * rad,
        anchorY: 5.42 + (i % 2) * 0.14,
        anchorZ: BUNKER_BOUNDS.furnaceZ + Math.sin(ang) * rad,
        outX: Math.cos(ang) * 0.22,
        outZ: Math.sin(ang) * 0.22,
        phase: (i / CHIMNEY_SHIMMER_COUNT + 0.09) % 1,
        speed: 0.42 + (i % 3) * 0.07,
        baseScale: 0.72 + (i % 2) * 0.16,
        growScale: 0.96 + (i % 3) * 0.24,
        maxOpacity: 0.36 + (i % 2) * 0.07,
        isChimneyShimmer: true,
      });
    }
    // v13.0 3 porch doorway warm-amber lantern bloom halos (1 overhead + 2 Lv2-4 flanking sconces, same InstancedMesh -> 0 extra draw calls)
    const porchHaloConfigs: readonly [number, number, number, number][] = [
      [0, doorTopY + 0.2, doorZ + 0.48, 1.05],
      [-1.35, 2.02, doorZ + 0.46, 0.82],
      [1.35, 2.02, doorZ + 0.46, 0.82],
    ];
    for (let i = 0; i < porchHaloConfigs.length; i++) {
      const [hx, hy, hz, sc] = porchHaloConfigs[i];
      this.eavesMistSlots.push({
        anchorX: hx,
        anchorY: hy,
        anchorZ: hz,
        outX: 0,
        outZ: 0,
        phase: i * 0.31,
        speed: 0,
        baseScale: sc,
        growScale: 0.35,
        maxOpacity: i === 0 ? 0.42 : 0.36,
        isPorchHalo: true,
        porchSlotIndex: i,
      });
    }

    const eavesMistGeo = new THREE.PlaneGeometry(1, 1);
    const eavesMistOpacities = new Float32Array(EAVES_MIST_POOL_SIZE);
    const eavesMistColors = new Float32Array(EAVES_MIST_POOL_SIZE * 3);
    this.eavesMistOpacityAttr = new THREE.InstancedBufferAttribute(eavesMistOpacities, 1);
    this.eavesMistColorAttr = new THREE.InstancedBufferAttribute(eavesMistColors, 3);
    eavesMistGeo.setAttribute('aOpacity', this.eavesMistOpacityAttr);
    eavesMistGeo.setAttribute('aColor', this.eavesMistColorAttr);

    this.eavesMistMat = new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_PUFF_VERT,
      fragmentShader: BILLBOARD_PUFF_FRAG,
      uniforms: { uMap: { value: this.softGlowTex } },
      transparent: true,
      depthWrite: false,
    });
    this.eavesMistMesh = new THREE.InstancedMesh(
      eavesMistGeo,
      this.eavesMistMat,
      EAVES_MIST_POOL_SIZE,
    );
    this.eavesMistMesh.name = 'EavesThermalMist';
    this.eavesMistMesh.frustumCulled = false;
    this.eavesMistMesh.renderOrder = 6;
    this.eavesMistMesh.visible = false;
    this.zeroAllInstances(this.eavesMistMesh);
    this.root.add(this.eavesMistMesh);

    // Dynamic Eave Icicle Growth (Single InstancedMesh covering south, west, and east eaves!)
    // Anchored at y = 0 at top base, growing downward along -Y as outsideTempC drops below -50°C
    const icicleGeo = new THREE.ConeGeometry(0.068, 1.0, 5);
    icicleGeo.rotateX(Math.PI);
    icicleGeo.translate(0, -0.5, 0);

    this.eaveIcicleMat = this.registerCutawayMat(
      new THREE.MeshStandardMaterial({
        color: 0xc5edff,
        emissive: new THREE.Color(0x38bdf8),
        emissiveIntensity: 0.26,
        roughness: 0.12,
        metalness: 0.18,
      }),
      0.88,
    );
    // v13.0 Frost-Crystal Refraction Shimmer (warm-amber doorway refraction vs. arctic-cyan outer eaves, +0 extra DC)
    const icicleUniforms = this.icicleRefractUniforms;
    const roofThermalUniform = this.roofSnowUniforms.uThermalVision;
    this.eaveIcicleMat.customProgramCacheKey = () => 'frostfall-eave-icicle-refract-v13';
    this.eaveIcicleMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = icicleUniforms.uTime;
      shader.uniforms.uPorchWarmGlow = icicleUniforms.uPorchWarmGlow;
      shader.uniforms.uThermalVision = roofThermalUniform;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying vec3 vIcicleWorldPos;
          `,
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `
          #include <worldpos_vertex>
          vec4 icWorldPos = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            icWorldPos = instanceMatrix * icWorldPos;
          #endif
          icWorldPos = modelMatrix * icWorldPos;
          vIcicleWorldPos = icWorldPos.xyz;
          `,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uTime;
          uniform float uPorchWarmGlow;
          uniform float uThermalVision;
          varying vec3 vIcicleWorldPos;
          `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `
          #include <emissivemap_fragment>
          float icPorchDist = length(vIcicleWorldPos - vec3(0.0, 2.35, 4.02));
          float icWarmMask = (1.0 - smoothstep(1.1, 4.7, icPorchDist)) * clamp(uPorchWarmGlow * 0.72, 0.0, 1.45);
          float icGlint = pow(0.5 + 0.5 * sin(uTime * 3.1 + vIcicleWorldPos.x * 9.2 + vIcicleWorldPos.y * 13.5 + vIcicleWorldPos.z * 5.8), 4.0);
          vec3 icArctic = vec3(0.32, 0.86, 1.0) * (0.22 + icGlint * 0.44);
          vec3 icAmber = vec3(1.0, 0.68, 0.22) * (0.48 + icGlint * 0.58) * icWarmMask;
          vec3 icRefract = mix(icArctic, icAmber, clamp(icWarmMask * 0.85, 0.0, 0.92));
          totalEmissiveRadiance += icRefract * (1.0 - clamp(uThermalVision, 0.0, 1.0) * 0.65);
          `,
        );
    };
    const icicleMat = this.eaveIcicleMat;

    // 14 South front eave icicles
    const frontEaveY = eaveY - 0.12;
    for (let i = 0; i < 14; i++) {
      const tPos = i / 13;
      const ix = -4.65 + tPos * 9.3;
      const len = 0.42 + ((i * 19 + 5) % 6) * 0.11;
      this.eaveIcicleSpecs.push({
        x: ix,
        y: frontEaveY,
        z: halfSpanZ + 0.04,
        len,
        radiusScale: 0.85 + ((i * 7) % 4) * 0.14,
        threshold: ((i * 13) % 7) * 0.045,
        rotY: (i * 1.13) % (Math.PI * 2),
      });
    }

    // 10 West & 10 East sloped gable eave icicles
    for (const sideSign of [-1, 1]) {
      const edgeX = sideSign * (roofWidth / 2 - 0.04);
      for (let i = 0; i < 10; i++) {
        const tz = i / 9;
        const iz = -halfSpanZ + 0.35 + tz * (halfSpanZ * 2 - 0.7);
        const slopeRatio = Math.min(1, Math.abs(iz) / halfSpanZ);
        const iy = roofPeakY - slopeRatio * riseY - 0.12;
        const len = 0.38 + (((i + (sideSign > 0 ? 3 : 0)) * 17) % 5) * 0.11;
        this.eaveIcicleSpecs.push({
          x: edgeX,
          y: iy,
          z: iz,
          len,
          radiusScale: 0.82 + ((i * 5) % 4) * 0.13,
          threshold: (((i + (sideSign > 0 ? 2 : 0)) * 11) % 7) * 0.05,
          rotY: (i * 0.87 + sideSign) % (Math.PI * 2),
        });
      }
    }

    this.eaveIciclesMesh = new THREE.InstancedMesh(
      icicleGeo,
      icicleMat,
      this.eaveIcicleSpecs.length,
    );
    this.eaveIciclesMesh.frustumCulled = false;
    this.eaveIciclesMesh.visible = false;
    this.cutawayGroup.add(this.eaveIciclesMesh);

    // Gables (2 -> 1 InstancedMesh)
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-3.6, 0);
    gableShape.lineTo(3.6, 0);
    gableShape.lineTo(0, roofPeakY - wallHeight);
    gableShape.closePath();
    const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: t, bevelEnabled: false });
    gableGeo.rotateY(Math.PI / 2);

    const gableMat = this.registerCutawayMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.woodPlankMap,
        bumpMap: this.pbr.woodPlankBumpMap,
        bumpScale: 0.07,
        color: 0xd4ad82,
        roughness: 0.84,
      }),
    );
    this.createInstancedFromSpecs(
      gableGeo,
      gableMat,
      [
        { pos: [minX - t / 2, wallHeight, 0], scale: [1, 1, 1] },
        { pos: [maxX - t / 2, wallHeight, 0], scale: [1, 1, 1] },
      ],
      this.cutawayGroup,
    );

    // Refractory Firebrick Masonry Chimney rising at (0, 3.1..5.65, -1.1)
    const chimneyStoneMat = this.registerCutawayMat(
      new THREE.MeshStandardMaterial({
        map: this.pbr.firebrickMap,
        bumpMap: this.pbr.firebrickBumpMap,
        bumpScale: 0.12,
        color: 0xd0c4bc,
        roughness: 0.88,
      }),
    );
    const chimneyBase = new THREE.Mesh(this.unitBoxGeo, chimneyStoneMat);
    chimneyBase.scale.set(0.92, 1.9, 0.92);
    chimneyBase.position.set(BUNKER_BOUNDS.furnaceX, 4.1, BUNKER_BOUNDS.furnaceZ);
    chimneyBase.castShadow = true;
    this.cutawayGroup.add(chimneyBase);
  }

  private buildFurnace(): void {
    this.furnaceRoot.position.set(BUNKER_BOUNDS.furnaceX, 0.12, BUNKER_BOUNDS.furnaceZ);
    this.root.add(this.furnaceRoot);

    const castIronMat = new THREE.MeshStandardMaterial({
      color: 0x454c57,
      bumpMap: this.pbr.castIronBumpMap,
      bumpScale: 0.09,
      roughnessMap: this.pbr.castIronRoughnessMap,
      roughness: 0.92,
      metalness: 0.56,
    });
    const darkSteelMat = new THREE.MeshStandardMaterial({
      color: 0x566170,
      bumpMap: this.pbr.castIronBumpMap,
      bumpScale: 0.08,
      roughnessMap: this.pbr.castIronRoughnessMap,
      roughness: 0.82,
      metalness: 0.6,
    });
    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xc8743c,
      roughness: 0.32,
      metalness: 0.86,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xe2b150,
      roughness: 0.28,
      metalness: 0.88,
    });
    const gaugeFaceMat = new THREE.MeshBasicMaterial({ color: 0xfef9e7 });

    const makeCoreMat = (): THREE.MeshStandardMaterial => {
      const m = new THREE.MeshStandardMaterial({
        color: 0xff9436,
        emissive: new THREE.Color(0xff5e14),
        emissiveIntensity: 2.4,
        roughness: 0.25,
      });
      this.furnaceCoreMats.push(m);
      return m;
    };

    // Lv1: Cast-Iron Potbelly Stove (4 legs -> 1 InstancedMesh, 3 bars -> 1 InstancedMesh)
    this.createInstancedFromSpecs(
      this.unitHexCylGeo,
      castIronMat,
      [
        { pos: [-0.38, 0.13, -0.38], scale: [0.14, 0.26, 0.14] },
        { pos: [0.38, 0.13, -0.38], scale: [0.14, 0.26, 0.14] },
        { pos: [-0.38, 0.13, 0.38], scale: [0.14, 0.26, 0.14] },
        { pos: [0.38, 0.13, 0.38], scale: [0.14, 0.26, 0.14] },
      ],
      this.furnaceLv1,
    );
    const lv1Belly = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.5, 1.05, 12), castIronMat);
    lv1Belly.position.set(0, 0.74, 0);
    lv1Belly.castShadow = true;
    this.furnaceLv1.add(lv1Belly);

    const lv1Crown = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.58, 0.24, 12), castIronMat);
    lv1Crown.position.set(0, 1.38, 0);
    this.furnaceLv1.add(lv1Crown);

    const lv1Pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.75, 10), castIronMat);
    lv1Pipe.position.set(0, 2.25, 0);
    lv1Pipe.castShadow = true;
    this.furnaceLv1.add(lv1Pipe);

    const lv1Grate = new THREE.Mesh(this.unitBoxGeo, makeCoreMat());
    lv1Grate.scale.set(0.52, 0.44, 0.14);
    lv1Grate.position.set(0, 0.68, 0.5);
    this.furnaceLv1.add(lv1Grate);

    this.createInstancedFromSpecs(
      this.unitBoxGeo,
      castIronMat,
      [-0.14, 0, 0.14].map((gx) => ({ pos: [gx, 0.68, 0.52], scale: [0.04, 0.48, 0.18] })),
      this.furnaceLv1,
    );
    this.furnaceRoot.add(this.furnaceLv1);

    // Lv2: Heavy Industrial Riveted Furnace + Twin Side Heat-Exchanger Drums + Brass Gauges
    const lv2Base = new THREE.Mesh(this.unitBoxGeo, castIronMat);
    lv2Base.scale.set(1.55, 0.24, 1.25);
    lv2Base.position.set(0, 0.12, 0);
    this.furnaceLv2.add(lv2Base);

    const lv2Body = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.74, 1.38, 8), darkSteelMat);
    lv2Body.position.set(0, 0.9, 0);
    lv2Body.castShadow = true;
    this.furnaceLv2.add(lv2Body);

    this.createInstancedFromSpecs(
      this.unitCylGeo,
      castIronMat,
      [-0.88, 0.88].map((sx) => ({ pos: [sx, 0.82, 0], scale: [0.56, 1.12, 0.56] })),
      this.furnaceLv2,
      { castShadow: true },
    );

    const drumBandGeo = new THREE.TorusGeometry(0.29, 0.035, 6, 12);
    this.createInstancedFromSpecs(
      drumBandGeo,
      brassMat,
      [-0.88, 0.88].map((sx) => ({ pos: [sx, 0.92, 0], scale: [1, 1, 1], rot: [Math.PI / 2, 0, 0] })),
      this.furnaceLv2,
    );

    this.createInstancedFromSpecs(
      this.unitCylGeo,
      darkSteelMat,
      [-0.88, 0.88].map((sx) => ({
        pos: [sx * 0.62, 1.15, 0],
        scale: [0.18, 0.45, 0.18],
        rot: [0, 0, Math.PI / 2],
      })),
      this.furnaceLv2,
    );

    this.createInstancedFromSpecs(
      this.unitCylGeo,
      brassMat,
      [-0.36, 0.36].map((gx) => ({
        pos: [gx, 1.38, 0.64],
        scale: [0.28, 0.08, 0.28],
        rot: [Math.PI / 2, 0, 0],
      })),
      this.furnaceLv2,
    );

    const gaugeFaceGeo = new THREE.CircleGeometry(0.1, 10);
    this.createInstancedFromSpecs(
      gaugeFaceGeo,
      gaugeFaceMat,
      [-0.36, 0.36].map((gx) => ({ pos: [gx, 1.38, 0.69], scale: [1, 1, 1] })),
      this.furnaceLv2,
    );

    const lv2Firebox = new THREE.Mesh(this.unitBoxGeo, makeCoreMat());
    lv2Firebox.scale.set(0.76, 0.56, 0.18);
    lv2Firebox.position.set(0, 0.72, 0.64);
    this.furnaceLv2.add(lv2Firebox);

    this.createInstancedFromSpecs(
      this.unitBoxGeo,
      castIronMat,
      [-0.24, -0.08, 0.08, 0.24].map((gx) => ({
        pos: [gx, 0.72, 0.66],
        scale: [0.045, 0.6, 0.22],
      })),
      this.furnaceLv2,
    );

    const lv2Flue = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 1.65, 10), darkSteelMat);
    lv2Flue.position.set(0, 2.32, 0);
    this.furnaceLv2.add(lv2Flue);

    this.furnaceLv2.visible = false;
    this.furnaceRoot.add(this.furnaceLv2);

    // Lv3: Monumental Twin-Pipe Steam Boiler + Copper Coils + Spinning Heat Vent
    const lv3Plinth = new THREE.Mesh(this.unitBoxGeo, castIronMat);
    lv3Plinth.scale.set(2.15, 0.26, 1.5);
    lv3Plinth.position.set(0, 0.13, 0);
    this.furnaceLv3.add(lv3Plinth);

    const lv3Boiler = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.9, 1.68, 12), darkSteelMat);
    lv3Boiler.position.set(0, 1.06, 0);
    lv3Boiler.castShadow = true;
    this.furnaceLv3.add(lv3Boiler);

    const lv3Dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.84, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      copperMat,
    );
    lv3Dome.position.set(0, 1.88, 0);
    this.furnaceLv3.add(lv3Dome);

    const coilGeo = new THREE.TorusGeometry(0.92, 0.065, 8, 18);
    this.createInstancedFromSpecs(
      coilGeo,
      copperMat,
      [0.55, 1.05, 1.55].map((cy) => ({ pos: [0, cy, 0], scale: [1, 1, 1], rot: [Math.PI / 2, 0, 0] })),
      this.furnaceLv3,
    );

    const lv3PipeGeo = new THREE.CylinderGeometry(0.22, 0.25, 2.55, 10);
    this.createInstancedFromSpecs(
      lv3PipeGeo,
      darkSteelMat,
      [-1.05, 1.05].map((sx) => ({ pos: [sx, 1.48, -0.05], scale: [1, 1, 1] })),
      this.furnaceLv3,
      { castShadow: true },
    );

    this.createInstancedFromSpecs(
      this.unitCylGeo,
      brassMat,
      [-1.05, 1.05].map((sx) => ({ pos: [sx, 2.68, -0.05], scale: [0.58, 0.16, 0.58] })),
      this.furnaceLv3,
    );

    this.createInstancedFromSpecs(
      this.unitCylGeo,
      copperMat,
      [-1.05, 1.05].map((sx) => ({
        pos: [sx * 0.68, 1.62, -0.05],
        scale: [0.22, 0.56, 0.22],
        rot: [0, 0, Math.PI / 2],
      })),
      this.furnaceLv3,
    );

    const lv3Core = new THREE.Mesh(this.unitBoxGeo, makeCoreMat());
    lv3Core.scale.set(0.96, 0.74, 0.24);
    lv3Core.position.set(0, 0.84, 0.78);
    this.furnaceLv3.add(lv3Core);

    this.furnaceLv3VentRing.position.set(0, 1.56, 0.82);
    const ventOuter = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.045, 8, 16), brassMat);
    this.furnaceLv3VentRing.add(ventOuter);
    this.createInstancedFromSpecs(
      this.unitBoxGeo,
      copperMat,
      [0, 1, 2, 3, 4, 5].map((i) => ({
        pos: [0, 0, 0],
        scale: [0.06, 0.54, 0.04],
        rot: [0, 0, (i * Math.PI) / 3],
      })),
      this.furnaceLv3VentRing,
    );
    this.furnaceLv3.add(this.furnaceLv3VentRing);

    this.furnaceLv3.visible = false;
    this.furnaceRoot.add(this.furnaceLv3);

    // Lv4: High-Pressure Twin-Tank Steam Core + Rotating Brass Pressure Valve + Dual Exhaust Horns
    const lv4BoxBatchMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      bumpMap: this.pbr.castIronBumpMap,
      bumpScale: 0.07,
      roughnessMap: this.pbr.castIronRoughnessMap,
      roughness: 0.86,
      metalness: 0.58,
    });
    const lv4BoxSpecs: BoxInstanceSpec[] = [
      // Heavy riveted industrial foundation plinth + stepped deck
      { pos: [0, 0.14, 0], scale: [2.55, 0.28, 1.68], color: 0x3b434f },
      { pos: [0, 0.32, 0.04], scale: [2.25, 0.12, 1.48], color: 0x4b5563 },
      // Armored firebox front surround & vertical iron grate bars
      { pos: [-0.54, 0.88, 0.78], scale: [0.1, 0.84, 0.26], color: 0x424a56 },
      { pos: [0.54, 0.88, 0.78], scale: [0.1, 0.84, 0.26], color: 0x424a56 },
      { pos: [0, 1.32, 0.78], scale: [1.18, 0.12, 0.28], color: 0xc8743c },
      { pos: [-0.26, 0.88, 0.88], scale: [0.05, 0.76, 0.08], color: 0x343b46 },
      { pos: [0, 0.88, 0.88], scale: [0.05, 0.76, 0.08], color: 0x343b46 },
      { pos: [0.26, 0.88, 0.88], scale: [0.05, 0.76, 0.08], color: 0x343b46 },
      // Manifold brackets linking central steam core to flanking twin pressure tanks
      { pos: [-0.72, 0.72, 0], scale: [0.46, 0.22, 0.46], color: 0x485364 },
      { pos: [0.72, 0.72, 0], scale: [0.46, 0.22, 0.46], color: 0x485364 },
      { pos: [-0.72, 1.62, 0], scale: [0.46, 0.22, 0.46], color: 0xc8743c },
      { pos: [0.72, 1.62, 0], scale: [0.46, 0.22, 0.46], color: 0xc8743c },
    ];
    this.createInstancedFromSpecs(this.unitBoxGeo, lv4BoxBatchMat, lv4BoxSpecs, this.furnaceLv4, {
      castShadow: true,
    });

    const lv4CylBatchMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      bumpMap: this.pbr.castIronBumpMap,
      bumpScale: 0.08,
      roughnessMap: this.pbr.castIronRoughnessMap,
      roughness: 0.82,
      metalness: 0.6,
    });
    const lv4CylSpecs: BoxInstanceSpec[] = [
      // Central high-pressure boiler drum
      { pos: [0, 1.16, 0], scale: [1.56, 1.72, 1.56], color: 0x4b5668 },
      // Flanking Twin Riveted Copper/Iron Pressure Tanks
      { pos: [-1.04, 1.12, -0.02], scale: [0.74, 1.68, 0.74], color: 0xc87442 },
      { pos: [1.04, 1.12, -0.02], scale: [0.74, 1.68, 0.74], color: 0xc87442 },
      // Twin tank top pressure caps
      { pos: [-1.04, 2.02, -0.02], scale: [0.64, 0.16, 0.64], color: 0x525d6e },
      { pos: [1.04, 2.02, -0.02], scale: [0.64, 0.16, 0.64], color: 0x525d6e },
      // Dual Exhaust Horns rising & flaring gently outward from twin tanks
      { pos: [-1.08, 2.38, -0.06], scale: [0.24, 0.66, 0.24], rot: [0, 0, 0.16], color: 0x424a56 },
      { pos: [1.08, 2.38, -0.06], scale: [0.24, 0.66, 0.24], rot: [0, 0, -0.16], color: 0x424a56 },
      { pos: [-1.14, 2.74, -0.06], scale: [0.38, 0.16, 0.38], rot: [0, 0, 0.16], color: 0xe2b150 },
      { pos: [1.14, 2.74, -0.06], scale: [0.38, 0.16, 0.38], rot: [0, 0, -0.16], color: 0xe2b150 },
      // Central flue riser
      { pos: [0, 2.55, -0.12], scale: [0.46, 1.15, 0.46], color: 0x424a56 },
      // Twin brass front pressure dial bezels
      { pos: [-0.52, 1.62, 0.76], scale: [0.26, 0.08, 0.26], rot: [Math.PI / 2, 0, 0], color: 0xe2b150 },
      { pos: [0.52, 1.62, 0.76], scale: [0.26, 0.08, 0.26], rot: [Math.PI / 2, 0, 0], color: 0xe2b150 },
      // Connecting brass steam transfer pipes
      { pos: [-0.62, 1.2, 0.36], scale: [0.12, 0.62, 0.12], rot: [0, 0, Math.PI / 2], color: 0xe2b150 },
      { pos: [0.62, 1.2, 0.36], scale: [0.12, 0.62, 0.12], rot: [0, 0, Math.PI / 2], color: 0xe2b150 },
    ];
    this.createInstancedFromSpecs(this.unitCylGeo, lv4CylBatchMat, lv4CylSpecs, this.furnaceLv4, {
      castShadow: true,
    });

    // Copper pressure bands wrapping twin tanks & central core (1 InstancedMesh)
    const lv4BandGeo = new THREE.TorusGeometry(0.39, 0.042, 6, 14);
    const lv4BandSpecs: BoxInstanceSpec[] = [];
    for (const tx of [-1.04, 1.04]) {
      for (const ty of [0.58, 1.12, 1.66]) {
        lv4BandSpecs.push({ pos: [tx, ty, -0.02], scale: [1, 1, 1], rot: [Math.PI / 2, 0, 0] });
      }
    }
    this.createInstancedFromSpecs(lv4BandGeo, brassMat, lv4BandSpecs, this.furnaceLv4);

    // Copper domed crown
    const lv4Dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.78, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      copperMat,
    );
    lv4Dome.position.set(0, 1.98, 0);
    this.furnaceLv4.add(lv4Dome);

    // Glowing high-pressure furnace firebox core
    const lv4Core = new THREE.Mesh(this.unitBoxGeo, makeCoreMat());
    lv4Core.scale.set(1.04, 0.78, 0.26);
    lv4Core.position.set(0, 0.88, 0.76);
    this.furnaceLv4.add(lv4Core);

    // Continuously Rotating Brass Pressure Wheel / Valve on upper front face
    this.furnaceLv4ValveWheel.position.set(0, 1.68, 0.88);
    const valveRim = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.046, 8, 18), brassMat);
    this.furnaceLv4ValveWheel.add(valveRim);
    const valveSpokeSpecs: BoxInstanceSpec[] = [
      { pos: [0, 0, 0], scale: [0.14, 0.14, 0.12], color: 0xe2b150 }, // central boss
      { pos: [0, 0, 0], scale: [0.055, 0.62, 0.045], rot: [0, 0, 0], color: 0xc8743c },
      { pos: [0, 0, 0], scale: [0.055, 0.62, 0.045], rot: [0, 0, Math.PI / 3], color: 0xc8743c },
      { pos: [0, 0, 0], scale: [0.055, 0.62, 0.045], rot: [0, 0, (Math.PI * 2) / 3], color: 0xc8743c },
      // Crimson grip peg on rim so rotation is unmistakably legible
      { pos: [0, 0.34, 0.08], scale: [0.075, 0.075, 0.14], color: 0xdc2626 },
    ];
    this.createInstancedFromSpecs(
      this.unitBoxGeo,
      lv4BoxBatchMat,
      valveSpokeSpecs,
      this.furnaceLv4ValveWheel,
    );
    this.furnaceLv4.add(this.furnaceLv4ValveWheel);

    this.furnaceLv4.visible = false;
    this.furnaceRoot.add(this.furnaceLv4);

    // Animated 3D Flame Tongues (5 cones -> 1 InstancedMesh)
    const flameColors = [0xff5a12, 0xff8c1a, 0xffb833, 0xffe484, 0xff7014];
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
    });
    this.furnaceFlamesMesh = new THREE.InstancedMesh(this.unitConeGeo, flameMat, 5);
    this.furnaceFlamesMesh.frustumCulled = false;
    for (let i = 0; i < 5; i++) {
      const radius = 0.14 + (i % 2) * 0.05;
      const height = 0.52 + (i === 2 ? 0.22 : 0);
      this.flameConfigs.push({
        x: (i - 2) * 0.13,
        y: 0.72 + (i % 2) * 0.05,
        z: 0.68 + (i === 2 ? 0.06 : 0),
        radius,
        height,
        phase: i * 1.37,
      });
      this.tmpColor.setHex(flameColors[i]);
      this.furnaceFlamesMesh.setColorAt(i, this.tmpColor);
    }
    if (this.furnaceFlamesMesh.instanceColor) {
      this.furnaceFlamesMesh.instanceColor.needsUpdate = true;
    }
    this.furnaceRoot.add(this.furnaceFlamesMesh);

    // Volumetric Warm Glow Halo (Additive GLSL Billboard ShaderMaterial)
    this.furnaceHaloMat = new THREE.ShaderMaterial({
      vertexShader: FURNACE_HALO_VERT,
      fragmentShader: FURNACE_HALO_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uHeat: { value: 0.8 },
        uFlare: { value: 0 },
        uSize: { value: 2.9 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.furnaceHaloMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.furnaceHaloMat);
    this.furnaceHaloMesh.position.set(0, 0.92, 0.42);
    this.furnaceHaloMesh.renderOrder = 4;
    this.furnaceRoot.add(this.furnaceHaloMesh);

    // 3D Circular Boiler Temperature/Fuel Gauge Ring (Frostpunk-style hearth-floor collar, zero stove occlusion)
    this.boilerRingMat = new THREE.ShaderMaterial({
      vertexShader: BOILER_RING_VERT,
      fragmentShader: BOILER_RING_FRAG,
      uniforms: {
        uFuel: { value: 1.0 },
        uHeat: { value: 0.8 },
        uFlare: { value: 0.0 },
        uTime: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.boilerRingMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 2.7), this.boilerRingMat);
    this.boilerRingMesh.position.set(0, 0.17, 0);
    this.boilerRingMesh.rotation.x = -Math.PI / 2;
    this.boilerRingMesh.renderOrder = 3;
    this.furnaceRoot.add(this.boilerRingMesh);

    this.addInteractableHitbox(
      this.root,
      [2.2, 2.5, 2.0],
      [BUNKER_BOUNDS.furnaceX, 1.25, BUNKER_BOUNDS.furnaceZ],
      {
        kind: 'furnace',
        facility: 'furnace',
        x: BUNKER_BOUNDS.furnaceX,
        z: BUNKER_BOUNDS.furnaceZ,
      },
    );
  }

  private buildWindows(): void {
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x4b311d,
      roughness: 0.82,
      metalness: 0.08,
    });
    const shardMat = new THREE.MeshStandardMaterial({
      color: 0xdff6ff,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 0.48,
      roughness: 0.12,
      transparent: true,
      opacity: 0.86,
    });
    const plankMat = new THREE.MeshStandardMaterial({ color: 0xa47142, roughness: 0.88 });
    const nailMat = new THREE.MeshStandardMaterial({
      color: 0x262a30,
      metalness: 0.8,
      roughness: 0.4,
    });

    const sharedGlassGeo = new THREE.BoxGeometry(1.34, 1.12, 0.05);
    const sharedShardGeo = new THREE.ConeGeometry(0.14, 1.0, 3);

    const frameSpecs: BoxInstanceSpec[] = [
      { pos: [0, 0.62, 0], scale: [1.56, 0.14, 0.38] }, // topBar
      { pos: [0, -0.62, 0], scale: [1.66, 0.16, 0.46] }, // botSill
      { pos: [-0.72, 0, 0], scale: [0.14, 1.24, 0.38] }, // leftBar
      { pos: [0.72, 0, 0], scale: [0.14, 1.24, 0.38] }, // rightBar
      { pos: [0, 0, 0], scale: [0.06, 1.16, 0.12] }, // vMullion
      { pos: [0, 0, 0], scale: [1.36, 0.06, 0.12] }, // hMullion
    ];

    const shardSpecs: BoxInstanceSpec[] = [
      { pos: [-0.5, 0.38, 0.02], scale: [1, 0.34, 1], rot: [0, 0, -0.5] },
      { pos: [0.48, 0.36, 0.02], scale: [1, 0.36, 1], rot: [0, 0, 0.45] },
      { pos: [-0.46, -0.34, 0.02], scale: [1, 0.32, 1], rot: [0, 0, 2.6] },
      { pos: [0.44, -0.36, 0.02], scale: [1, 0.35, 1], rot: [0, 0, -2.5] },
      { pos: [0.04, 0.42, 0.02], scale: [1, 0.28, 1], rot: [0, 0, 0.1] },
      { pos: [-0.1, -0.4, 0.02], scale: [1, 0.3, 1], rot: [0, 0, 3.0] },
    ];

    const alertSpecs: BoxInstanceSpec[] = [
      { pos: [0, 0.68, 0], scale: [1.7, 0.08, 0.48] },
      { pos: [0, -0.68, 0], scale: [1.7, 0.08, 0.48] },
      { pos: [-0.8, 0, 0], scale: [0.08, 1.4, 0.48] },
      { pos: [0.8, 0, 0], scale: [0.08, 1.4, 0.48] },
    ];

    const plankLayout: [number, number, number][] = [
      [0.24, 0.11, 0.19],
      [-0.18, -0.14, 0.21],
      [0.02, 0.04, -0.19],
      [-0.36, 0.08, -0.21],
    ];
    const plankSpecs: BoxInstanceSpec[] = plankLayout.map(([py, rz, pz]) => ({
      pos: [0, py, pz],
      scale: [1.58, 0.18, 0.05],
      rot: [0, 0, rz],
    }));
    const nailSpecs: BoxInstanceSpec[] = [];
    for (const [py, rz, pz] of plankLayout) {
      const cosR = Math.cos(rz);
      const sinR = Math.sin(rz);
      for (const nx of [-0.62, 0.62]) {
        nailSpecs.push({
          pos: [nx * cosR, py + nx * sinR, pz],
          scale: [0.044, 0.07, 0.044],
          rot: [Math.PI / 2, 0, 0],
        });
      }
    }

    for (const bp of WINDOW_BLUEPRINTS) {
      const wGroup = new THREE.Group();
      wGroup.position.set(bp.x, 1.62, bp.z);

      let rotY = 0;
      let inwardX = 0;
      let inwardZ = -1;
      if (bp.side === 'west') {
        rotY = Math.PI / 2;
        inwardX = 1;
        inwardZ = 0;
      } else if (bp.side === 'east') {
        rotY = -Math.PI / 2;
        inwardX = -1;
        inwardZ = 0;
      } else {
        rotY = 0;
        inwardX = 0;
        inwardZ = -1;
      }
      wGroup.rotation.y = rotY;
      this.root.add(wGroup);

      // Frame + mullions (6 boxes -> 1 InstancedMesh)
      this.createInstancedFromSpecs(this.unitBoxGeo, frameMat, frameSpecs, wGroup);

      // Dynamic Window Frost Creep GLSL ShaderMaterial
      const frostMat = new THREE.ShaderMaterial({
        vertexShader: WINDOW_FROST_VERT,
        fragmentShader: WINDOW_FROST_FRAG,
        uniforms: {
          uFrost: { value: 0.25 },
          uWarmth: { value: 0.85 },
          uBroken: { value: 0.0 },
          uTime: { value: 0.0 },
          uOpacity: { value: 1.0 },
        },
        transparent: true,
        depthWrite: false,
      });
      const glassMesh = new THREE.Mesh(sharedGlassGeo, frostMat);
      glassMesh.renderOrder = 2;
      wGroup.add(glassMesh);

      // Shards (6 cones -> 1 InstancedMesh)
      const shardsMesh = this.createInstancedFromSpecs(sharedShardGeo, shardMat, shardSpecs, wGroup);
      shardsMesh.visible = false;

      // Alert frame (4 boxes -> 1 InstancedMesh)
      const alertFrameMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.9,
      });
      const alertFrameMesh = this.createInstancedFromSpecs(
        this.unitBoxGeo,
        alertFrameMat,
        alertSpecs,
        wGroup,
      );
      alertFrameMesh.visible = false;

      // Repair planks (4 -> 1 InstancedMesh) & nails (8 -> 1 InstancedMesh), controlled via .count
      const planksMesh = this.createInstancedFromSpecs(
        this.unitBoxGeo,
        plankMat,
        plankSpecs,
        wGroup,
      );
      planksMesh.count = 0;
      planksMesh.visible = false;

      const nailsMesh = this.createInstancedFromSpecs(
        this.unitHexCylGeo,
        nailMat,
        nailSpecs,
        wGroup,
      );
      nailsMesh.count = 0;
      nailsMesh.visible = false;

      const hitbox = this.addInteractableHitbox(
        wGroup,
        [1.75, 1.55, 0.9],
        [0, 0, 0],
        { kind: 'window', id: bp.id, x: bp.x, z: bp.z },
      );

      this.windows.set(bp.id, {
        id: bp.id,
        side: bp.side,
        x: bp.x,
        z: bp.z,
        inwardX,
        inwardZ,
        root: wGroup,
        glassMesh,
        frostMat,
        shardsMesh,
        alertFrameMat,
        alertFrameMesh,
        planksMesh,
        nailsMesh,
        mistTimer: 0,
        currentFrost: 0.25,
        currentBroken: 0,
        repairMeltPulse: 0,
        hitbox,
      });
    }
  }

  private buildBeds(): void {
    this.root.add(this.bedsRoot);

    const slots: { x: number; z: number; blanketColor: number; blanketAlt: number }[] = [
      { x: -2.7, z: -2.0, blanketColor: 0xb9382c, blanketAlt: 0xd9534f },
      { x: 2.7, z: -2.0, blanketColor: 0x2a5c8a, blanketAlt: 0x3b82b8 },
    ];

    const bedBatchMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.02,
    });
    this.bedLanternMat = new THREE.MeshStandardMaterial({
      color: 0xffe4a0,
      emissive: new THREE.Color(0xff9f38),
      emissiveIntensity: 1.6,
      roughness: 0.25,
    });

    // Lv1: 2 pads (1 InstancedMesh) + 2 rolls (1 InstancedMesh)
    const lv1PadSpecs: BoxInstanceSpec[] = [];
    const lv1RollSpecs: BoxInstanceSpec[] = [];
    // Lv2: 16 boxes -> 1 InstancedMesh
    const lv2BoxSpecs: BoxInstanceSpec[] = [];
    // Lv3: 38 boxes -> 1 InstancedMesh + 2 lanterns -> 1 InstancedMesh
    const lv3BoxSpecs: BoxInstanceSpec[] = [];
    const lv3LanternSpecs: BoxInstanceSpec[] = [];
    // Lv4: Thermostatic medical double-decker bunks + neatly stacked insulated blankets + brass IV frames + warm reading lamps
    const lv4BoxSpecs: BoxInstanceSpec[] = [];
    const lv4BrassSpecs: BoxInstanceSpec[] = [];
    const lv4LampSpecs: BoxInstanceSpec[] = [];

    for (const slot of slots) {
      const sx = slot.x;
      const sz = slot.z;

      // Lv1
      lv1PadSpecs.push({ pos: [sx, 0.13, sz], scale: [1.75, 0.08, 0.96], color: 0x8d826e });
      lv1RollSpecs.push({
        pos: [sx - 0.72, 0.22, sz],
        scale: [0.22, 0.92, 0.22],
        rot: [Math.PI / 2, 0, 0],
        color: slot.blanketColor,
      });

      // Lv2
      for (const [lx, lz] of [
        [-0.82, -0.44],
        [0.82, -0.44],
        [-0.82, 0.44],
        [0.82, 0.44],
      ]) {
        lv2BoxSpecs.push({ pos: [sx + lx, 0.29, sz + lz], scale: [0.1, 0.42, 0.1], color: 0x6b472b });
      }
      lv2BoxSpecs.push(
        { pos: [sx, 0.5, sz], scale: [1.88, 0.12, 1.06], color: 0x6b472b },
        { pos: [sx, 0.62, sz], scale: [1.76, 0.16, 0.96], color: 0xf3ece0 },
        { pos: [sx + 0.24, 0.65, sz], scale: [1.26, 0.18, 1.0], color: slot.blanketColor },
        { pos: [sx - 0.62, 0.74, sz], scale: [0.36, 0.14, 0.72], color: 0xf3ece0 },
      );

      // Lv3
      for (const [px, pz] of [
        [-0.9, -0.5],
        [0.9, -0.5],
        [-0.9, 0.5],
        [0.9, 0.5],
      ]) {
        lv3BoxSpecs.push({
          pos: [sx + px, 1.12, sz + pz],
          scale: [0.11, 2.08, 0.11],
          color: 0x4b301b,
        });
      }
      for (const [bunkY, qColor] of [
        [0.52, slot.blanketColor],
        [1.5, slot.blanketAlt],
      ] as [number, number][]) {
        lv3BoxSpecs.push(
          { pos: [sx, bunkY, sz], scale: [1.9, 0.12, 1.08], color: 0x6b472b },
          { pos: [sx, bunkY + 0.12, sz], scale: [1.76, 0.16, 0.96], color: 0xf3ece0 },
          { pos: [sx + 0.22, bunkY + 0.16, sz], scale: [1.32, 0.2, 1.0], color: qColor },
          { pos: [sx - 0.62, bunkY + 0.24, sz], scale: [0.36, 0.15, 0.7], color: 0xf3ece0 },
        );
      }
      lv3BoxSpecs.push({ pos: [sx + 0.2, 1.88, sz + 0.5], scale: [1.35, 0.08, 0.06], color: 0x6b472b });
      for (const lx of [-0.72, -0.36]) {
        lv3BoxSpecs.push({ pos: [sx + lx, 1.0, sz + 0.56], scale: [0.06, 1.75, 0.06], color: 0x6b472b });
      }
      for (const ry of [0.35, 0.72, 1.09, 1.46]) {
        lv3BoxSpecs.push({
          pos: [sx - 0.54, 0.08 + ry, sz + 0.56],
          scale: [0.38, 0.05, 0.05],
          color: 0x6b472b,
        });
      }
      const lanternX = sx < 0 ? 0.9 : -0.9;
      lv3LanternSpecs.push({ pos: [sx + lanternX, 2.26, sz + 0.5], scale: [0.15, 0.18, 0.15] });

      // Lv4: Thermostatic double-decker bunk with insulated steel frame, stacked blankets, brass IV medical frame & reading lamps
      for (const [px, pz] of [
        [-0.92, -0.52],
        [0.92, -0.52],
        [-0.92, 0.52],
        [0.92, 0.52],
      ]) {
        lv4BoxSpecs.push({
          pos: [sx + px, 1.16, sz + pz],
          scale: [0.12, 2.18, 0.12],
          color: 0x2c3542,
        });
      }
      for (const [bunkY, qColor] of [
        [0.54, slot.blanketColor],
        [1.54, slot.blanketAlt],
      ] as [number, number][]) {
        lv4BoxSpecs.push(
          { pos: [sx, bunkY, sz], scale: [1.94, 0.12, 1.1], color: 0x3a4454 },
          { pos: [sx, bunkY + 0.13, sz], scale: [1.8, 0.18, 0.98], color: 0xf8fafc },
          { pos: [sx + 0.2, bunkY + 0.18, sz], scale: [1.38, 0.22, 1.02], color: qColor },
          { pos: [sx - 0.64, bunkY + 0.26, sz], scale: [0.38, 0.16, 0.74], color: 0xfef3c7 },
        );
        // Under-bunk brass thermostatic heating rail
        lv4BrassSpecs.push({
          pos: [sx, bunkY - 0.08, sz + 0.42],
          scale: [0.065, 1.76, 0.065],
          rot: [0, 0, Math.PI / 2],
        });
        // Warm amber reading lamp mounted at headboard of each bunk
        lv4LampSpecs.push({
          pos: [sx - 0.82, bunkY + 0.46, sz - 0.36],
          scale: [0.14, 0.11, 0.18],
        });
      }
      // Upper safety rail & reinforced ladder
      lv4BoxSpecs.push({ pos: [sx + 0.22, 1.94, sz + 0.52], scale: [1.38, 0.08, 0.06], color: 0x475569 });
      for (const lx of [-0.72, -0.36]) {
        lv4BoxSpecs.push({ pos: [sx + lx, 1.04, sz + 0.58], scale: [0.06, 1.82, 0.06], color: 0x475569 });
      }
      for (const ry of [0.36, 0.74, 1.12, 1.5]) {
        lv4BoxSpecs.push({
          pos: [sx - 0.54, 0.08 + ry, sz + 0.58],
          scale: [0.38, 0.05, 0.05],
          color: 0xdca74d,
        });
      }
      // Neatly stacked insulated blankets on foot-end storage bench beside each bunk
      const stackX = sx + (sx < 0 ? 1.14 : -1.14);
      lv4BoxSpecs.push(
        { pos: [stackX, 0.22, sz - 0.05], scale: [0.42, 0.28, 0.76], color: 0x4b301b }, // blanket rack bench
        { pos: [stackX, 0.42, sz - 0.05], scale: [0.38, 0.1, 0.64], color: slot.blanketColor }, // folded blanket 1
        { pos: [stackX, 0.53, sz - 0.05], scale: [0.36, 0.1, 0.6], color: 0xfef3c7 }, // folded blanket 2
        { pos: [stackX, 0.64, sz - 0.05], scale: [0.34, 0.1, 0.56], color: slot.blanketAlt }, // folded blanket 3
      );
      // Brass IV / medical support frame rising beside the bunk + translucent medical IV pouch
      const ivX = sx + (sx < 0 ? 1.08 : -1.08);
      const ivZ = sz + 0.44;
      lv4BrassSpecs.push(
        { pos: [ivX, 1.18, ivZ], scale: [0.055, 2.25, 0.055] }, // tall vertical IV stand pole
        { pos: [ivX, 2.28, ivZ], scale: [0.045, 0.44, 0.045], rot: [0, 0, Math.PI / 2] }, // IV crossbar T-hook
        { pos: [ivX, 0.12, ivZ], scale: [0.34, 0.06, 0.34] }, // heavy brass stand base
      );
      lv4BoxSpecs.push(
        { pos: [ivX + (sx < 0 ? -0.14 : 0.14), 2.08, ivZ], scale: [0.12, 0.22, 0.07], color: 0xe0f2fe }, // IV drip bag
        { pos: [ivX + (sx < 0 ? -0.14 : 0.14), 2.08, ivZ + 0.04], scale: [0.06, 0.06, 0.02], color: 0xef4444 }, // red med cross accent
      );
      // Corner warm post lantern
      lv4LampSpecs.push({ pos: [sx + lanternX, 2.34, sz + 0.52], scale: [0.16, 0.19, 0.16] });

      this.addInteractableHitbox(
        this.root,
        [2.1, 1.8, 1.3],
        [sx, 0.9, sz],
        { kind: 'facility', facility: 'beds', x: sx, z: sz },
      );
    }

    this.createInstancedFromSpecs(this.unitBoxGeo, bedBatchMat, lv1PadSpecs, this.bedsLv1, {
      receiveShadow: true,
    });
    this.createInstancedFromSpecs(this.unitCylGeo, bedBatchMat, lv1RollSpecs, this.bedsLv1);

    this.createInstancedFromSpecs(this.unitBoxGeo, bedBatchMat, lv2BoxSpecs, this.bedsLv2, {
      castShadow: true,
      receiveShadow: true,
    });

    this.createInstancedFromSpecs(this.unitBoxGeo, bedBatchMat, lv3BoxSpecs, this.bedsLv3, {
      castShadow: true,
      receiveShadow: true,
    });
    this.createInstancedFromSpecs(
      this.unitHexCylGeo,
      this.bedLanternMat,
      lv3LanternSpecs,
      this.bedsLv3,
    );

    const bedLv4BrassMat = new THREE.MeshStandardMaterial({
      color: 0xdca74d,
      roughness: 0.28,
      metalness: 0.88,
    });
    this.createInstancedFromSpecs(this.unitBoxGeo, bedBatchMat, lv4BoxSpecs, this.bedsLv4, {
      castShadow: true,
      receiveShadow: true,
    });
    this.createInstancedFromSpecs(this.unitCylGeo, bedLv4BrassMat, lv4BrassSpecs, this.bedsLv4);
    this.createInstancedFromSpecs(this.unitBoxGeo, this.bedLanternMat, lv4LampSpecs, this.bedsLv4);

    this.bedsLv2.visible = false;
    this.bedsLv3.visible = false;
    this.bedsLv4.visible = false;
    this.bedsRoot.add(this.bedsLv1, this.bedsLv2, this.bedsLv3, this.bedsLv4);
  }

  private buildKitchenStation(): void {
    this.kitchenRoot.position.set(BUNKER_BOUNDS.kitchenX, 0.08, BUNKER_BOUNDS.kitchenZ);
    this.root.add(this.kitchenRoot);

    const kitchenBoxMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.22,
    });
    const kitchenCylMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.48,
      metalness: 0.68,
    });

    // Compact cast-iron camp stove base, prep shelf, bowls & wooden ladle (1 InstancedMesh)
    const boxSpecs: BoxInstanceSpec[] = [
      // Camp stove main iron chassis & legs
      { pos: [-0.14, 0.36, 0], scale: [0.68, 0.56, 0.58], color: 0x262930 },
      { pos: [-0.42, 0.08, -0.24], scale: [0.09, 0.16, 0.09], color: 0x1b1e24 },
      { pos: [0.14, 0.08, -0.24], scale: [0.09, 0.16, 0.09], color: 0x1b1e24 },
      { pos: [-0.42, 0.08, 0.24], scale: [0.09, 0.16, 0.09], color: 0x1b1e24 },
      { pos: [0.14, 0.08, 0.24], scale: [0.09, 0.16, 0.09], color: 0x1b1e24 },
      // Stove grate lip
      { pos: [-0.14, 0.66, 0], scale: [0.74, 0.06, 0.64], color: 0x353c47 },
      // Compact timber prep side-board next to stove
      { pos: [0.54, 0.62, 0.04], scale: [0.58, 0.07, 0.54], color: 0x7a5230 },
      { pos: [0.32, 0.31, -0.18], scale: [0.07, 0.62, 0.07], color: 0x5c3c22 },
      { pos: [0.76, 0.31, -0.18], scale: [0.07, 0.62, 0.07], color: 0x5c3c22 },
      { pos: [0.32, 0.31, 0.26], scale: [0.07, 0.62, 0.07], color: 0x5c3c22 },
      { pos: [0.76, 0.31, 0.26], scale: [0.07, 0.62, 0.07], color: 0x5c3c22 },
      // Cutting board & ration tin on side-board
      { pos: [0.5, 0.67, 0.08], scale: [0.28, 0.03, 0.22], color: 0xc99663 },
      // Wooden ladle resting diagonally in the soup pot
      {
        pos: [-0.02, 1.06, 0.04],
        scale: [0.045, 0.44, 0.045],
        rot: [0.22, 0, -0.46],
        color: 0xb87b44,
      },
    ];
    this.createInstancedFromSpecs(this.unitBoxGeo, kitchenBoxMat, boxSpecs, this.kitchenRoot, {
      castShadow: true,
      receiveShadow: true,
    });

    // Cast-iron soup pot, copper rim, golden broth & side bowls (1 InstancedMesh)
    const cylSpecs: BoxInstanceSpec[] = [
      // Soup pot body
      { pos: [-0.14, 0.84, 0], scale: [0.5, 0.32, 0.5], color: 0x1e232a },
      // Copper pot rim band
      { pos: [-0.14, 0.99, 0], scale: [0.53, 0.05, 0.53], color: 0xc8743c },
      // Warm golden-amber simmering soup broth inside pot
      { pos: [-0.14, 0.985, 0], scale: [0.43, 0.03, 0.43], color: 0xf59e0b },
      // Short iron stove exhaust vent behind pot
      { pos: [-0.36, 0.86, -0.22], scale: [0.12, 0.44, 0.12], color: 0x262930 },
      // Stacked warm soup bowls on side prep shelf
      { pos: [0.68, 0.71, -0.08], scale: [0.18, 0.1, 0.18], color: 0xe2e8f0 },
      { pos: [0.68, 0.79, -0.08], scale: [0.16, 0.08, 0.16], color: 0xf8fafc },
    ];
    this.createInstancedFromSpecs(this.unitCylGeo, kitchenCylMat, cylSpecs, this.kitchenRoot, {
      castShadow: true,
    });

    // Compact glowing firebox ember grate on front of camp stove (1 draw call)
    this.kitchenEmberMat = new THREE.MeshStandardMaterial({
      color: 0xff8c2b,
      emissive: new THREE.Color(0xff5a12),
      emissiveIntensity: 0.75,
      roughness: 0.3,
    });
    const emberGrate = new THREE.Mesh(this.unitBoxGeo, this.kitchenEmberMat);
    emberGrate.scale.set(0.36, 0.2, 0.08);
    emberGrate.position.set(-0.14, 0.34, 0.27);
    this.kitchenRoot.add(emberGrate);
  }

  /**
   * v7.0 Pre-allocated Bunker Interior Lived-In Details Evolution:
   * Packs wall-mounted thermal thermometer gauge, 3 gently swaying oil lanterns,
   * drying winter parkas & coat rack, ration tin-can supply shelf, and glowing green-wave
   * Radio Oscilloscope console into just 2 InstancedMeshes (0 runtime allocations, <= +2 draw calls indoors).
   */
  private buildLivedInDetails(): void {
    const solidMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.16,
    });
    this.livedInSolidMesh = new THREE.InstancedMesh(this.unitBoxGeo, solidMat, 72);
    this.livedInSolidMesh.name = 'BunkerLivedInSolidInstanced';
    this.livedInSolidMesh.castShadow = true;
    this.livedInSolidMesh.receiveShadow = true;
    this.livedInSolidMesh.frustumCulled = false;
    this.livedInSolidMesh.count = 0;
    this.livedInSolidMesh.visible = false;
    this.tmpColor.setHex(0xffffff);
    for (let i = 0; i < 72; i++) {
      this.livedInSolidMesh.setColorAt(i, this.tmpColor);
    }
    if (this.livedInSolidMesh.instanceColor) this.livedInSolidMesh.instanceColor.needsUpdate = true;
    this.zeroAllInstances(this.livedInSolidMesh);
    this.root.add(this.livedInSolidMesh);

    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.livedInGlowMesh = new THREE.InstancedMesh(this.unitBoxGeo, glowMat, 16);
    this.livedInGlowMesh.name = 'BunkerLivedInGlowInstanced';
    this.livedInGlowMesh.frustumCulled = false;
    this.livedInGlowMesh.count = 0;
    this.livedInGlowMesh.visible = false;
    for (let i = 0; i < 16; i++) {
      this.livedInGlowMesh.setColorAt(i, this.tmpColor);
    }
    if (this.livedInGlowMesh.instanceColor) this.livedInGlowMesh.instanceColor.needsUpdate = true;
    this.zeroAllInstances(this.livedInGlowMesh);
    this.root.add(this.livedInGlowMesh);
  }

  private buildBraziers(): void {
    const count = BRAZIER_BLUEPRINTS.length;
    for (let i = 0; i < count; i++) {
      this.brazierBuiltFlags.push(false);
      this.brazierPopTimers.push(0);
      this.brazierSortIndices.push(i);
    }

    // 1. Unbuilt low-profile wooden survey stakes + orange survey flags (3 boxes * 4 = 12 -> 1 draw call)
    const stakeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.08,
    });
    this.brazierStakesMesh = new THREE.InstancedMesh(this.unitBoxGeo, stakeMat, count * 3);
    this.brazierStakesMesh.castShadow = true;
    this.brazierStakesMesh.frustumCulled = false;
    for (let i = 0; i < count; i++) {
      this.tmpColor.setHex(0x8b5a2b);
      this.brazierStakesMesh.setColorAt(i * 3, this.tmpColor);
      this.tmpColor.setHex(0x6b4226);
      this.brazierStakesMesh.setColorAt(i * 3 + 1, this.tmpColor);
      this.tmpColor.setHex(0xff7a1a);
      this.brazierStakesMesh.setColorAt(i * 3 + 2, this.tmpColor);
    }
    if (this.brazierStakesMesh.instanceColor) this.brazierStakesMesh.instanceColor.needsUpdate = true;
    this.root.add(this.brazierStakesMesh);

    // 2. Unbuilt glowing dashed blueprint build rings on snow (4 quads -> 1 draw call)
    this.brazierRingMat = new THREE.ShaderMaterial({
      vertexShader: BRAZIER_BLUEPRINT_VERT,
      fragmentShader: BRAZIER_BLUEPRINT_FRAG,
      uniforms: { uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ringQuadGeo = new THREE.PlaneGeometry(2.75, 2.75);
    ringQuadGeo.rotateX(-Math.PI / 2);
    this.brazierRingsMesh = new THREE.InstancedMesh(ringQuadGeo, this.brazierRingMat, count);
    this.brazierRingsMesh.frustumCulled = false;
    this.brazierRingsMesh.renderOrder = 3;
    this.root.add(this.brazierRingsMesh);

    // 3. Built Frostpunk iron-cage lamp posts / steam braziers (~3.15m tall, 16 boxes * 4 = 64 -> 1 draw call)
    this.brazierPartSpecs.push(
      // Stone/iron pedestal plinth & stepped collar
      { pos: [0, 0.18, 0], scale: [0.92, 0.36, 0.92], color: 0x262c35 },
      { pos: [0, 0.48, 0], scale: [0.62, 0.26, 0.62], color: 0x353e4a },
      // Tall iron lamp post column
      { pos: [0, 1.48, 0], scale: [0.22, 1.85, 0.22], color: 0x232830 },
      // Twin decorative brass collars along shaft
      { pos: [0, 1.05, 0], scale: [0.3, 0.1, 0.3], color: 0xdca74d },
      { pos: [0, 2.02, 0], scale: [0.3, 0.1, 0.3], color: 0xdca74d },
      // 4 flared support brackets beneath firebox
      { pos: [-0.24, 2.24, 0], scale: [0.08, 0.44, 0.1], rot: [0, 0, 0.52], color: 0x353e4a },
      { pos: [0.24, 2.24, 0], scale: [0.08, 0.44, 0.1], rot: [0, 0, -0.52], color: 0x353e4a },
      { pos: [0, 2.24, -0.24], scale: [0.1, 0.44, 0.08], rot: [-0.52, 0, 0], color: 0x353e4a },
      { pos: [0, 2.24, 0.24], scale: [0.1, 0.44, 0.08], rot: [0.52, 0, 0], color: 0x353e4a },
      // Firebox floor grate pan
      { pos: [0, 2.4, 0], scale: [0.78, 0.1, 0.78], color: 0x1e2228 },
      // 4 vertical slatted iron-cage corner bars framing glowing coal basket
      { pos: [-0.33, 2.68, -0.33], scale: [0.08, 0.56, 0.08], color: 0x2c333d },
      { pos: [0.33, 2.68, -0.33], scale: [0.08, 0.56, 0.08], color: 0x2c333d },
      { pos: [-0.33, 2.68, 0.33], scale: [0.08, 0.56, 0.08], color: 0x2c333d },
      { pos: [0.33, 2.68, 0.33], scale: [0.08, 0.56, 0.08], color: 0x2c333d },
      // Top iron cage rim + industrial snow hood cap
      { pos: [0, 2.98, 0], scale: [0.84, 0.08, 0.84], color: 0xc8743c },
      { pos: [0, 3.22, 0], scale: [1.02, 0.14, 1.02], color: 0x22272f },
    );

    const ironMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.46,
      metalness: 0.76,
    });
    const partsPerBrazier = this.brazierPartSpecs.length;
    this.brazierIronMesh = new THREE.InstancedMesh(this.unitBoxGeo, ironMat, count * partsPerBrazier);
    this.brazierIronMesh.castShadow = true;
    this.brazierIronMesh.receiveShadow = true;
    this.brazierIronMesh.frustumCulled = false;
    for (let i = 0; i < count; i++) {
      for (let p = 0; p < partsPerBrazier; p++) {
        this.tmpColor.setHex(this.brazierPartSpecs[p].color ?? 0x262930);
        this.brazierIronMesh.setColorAt(i * partsPerBrazier + p, this.tmpColor);
      }
    }
    if (this.brazierIronMesh.instanceColor) this.brazierIronMesh.instanceColor.needsUpdate = true;
    this.zeroAllInstances(this.brazierIronMesh);
    this.brazierIronMesh.visible = false;
    this.root.add(this.brazierIronMesh);

    // 4. Built glowing coal cores (4 spheres -> 1 draw call, per-instance self-lit color)
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.brazierCoreMesh = new THREE.InstancedMesh(this.unitSphereGeo, coreMat, count);
    this.brazierCoreMesh.frustumCulled = false;
    this.tmpColor.setHex(0xff7a1a);
    for (let i = 0; i < count; i++) {
      this.brazierCoreMesh.setColorAt(i, this.tmpColor);
    }
    if (this.brazierCoreMesh.instanceColor) this.brazierCoreMesh.instanceColor.needsUpdate = true;
    this.zeroAllInstances(this.brazierCoreMesh);
    this.brazierCoreMesh.visible = false;
    this.root.add(this.brazierCoreMesh);

    // 5. Pooled leaping flame particles for all 4 braziers (4 flames * 4 = 16 cones -> 1 draw call)
    const flameColors = [0xff5a12, 0xff8c1a, 0xffb833, 0xffe484];
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
    });
    this.brazierFlamesMesh = new THREE.InstancedMesh(this.unitConeGeo, flameMat, count * 4);
    this.brazierFlamesMesh.frustumCulled = false;
    for (let i = 0; i < count * 4; i++) {
      this.tmpColor.setHex(flameColors[i % flameColors.length]);
      this.brazierFlamesMesh.setColorAt(i, this.tmpColor);
    }
    if (this.brazierFlamesMesh.instanceColor) this.brazierFlamesMesh.instanceColor.needsUpdate = true;
    this.zeroAllInstances(this.brazierFlamesMesh);
    this.brazierFlamesMesh.visible = false;
    this.root.add(this.brazierFlamesMesh);

    // 6. Warm additive billboard glow halos + rising thermal shimmer halos above lit brazier fireboxes (12 quads -> 1 draw call, 0 extra draw calls!)
    const totalHaloCount = count * (1 + BRAZIER_SHIMMER_PER_UNIT);
    const haloGeo = new THREE.PlaneGeometry(1, 1);
    const haloOpacities = new Float32Array(totalHaloCount);
    const haloColors = new Float32Array(totalHaloCount * 3);
    this.brazierHaloOpacityAttr = new THREE.InstancedBufferAttribute(haloOpacities, 1);
    this.brazierHaloColorAttr = new THREE.InstancedBufferAttribute(haloColors, 3);
    haloGeo.setAttribute('aOpacity', this.brazierHaloOpacityAttr);
    haloGeo.setAttribute('aColor', this.brazierHaloColorAttr);

    const haloMat = new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_PUFF_VERT,
      fragmentShader: BILLBOARD_PUFF_FRAG,
      uniforms: { uMap: { value: this.softGlowTex } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.brazierHaloMesh = new THREE.InstancedMesh(haloGeo, haloMat, totalHaloCount);
    this.brazierHaloMesh.frustumCulled = false;
    this.brazierHaloMesh.renderOrder = 4;
    this.zeroAllInstances(this.brazierHaloMesh);
    this.brazierHaloMesh.visible = false;
    this.root.add(this.brazierHaloMesh);

    // 2 shared cheap non-shadow PointLights assigned dynamically to the 2 nearest built & lit braziers
    for (let l = 0; l < 2; l++) {
      const light = new THREE.PointLight(0xff842b, 0, 12.5, 1.4);
      light.castShadow = false;
      light.position.set(0, -20, 0);
      this.root.add(light);
      this.brazierLights.push(light);
    }

    // Register clickable interactable hitboxes for all 4 brazier slots
    for (const bp of BRAZIER_BLUEPRINTS) {
      this.addInteractableHitbox(
        this.root,
        [2.1, 3.2, 2.1],
        [bp.x, 1.6, bp.z],
        { kind: 'brazier', id: bp.id, x: bp.x, z: bp.z },
      );
    }
  }

  private buildRadioTower(): void {
    // Dedicated rear steel mast at (1.85, 0, -3.35) rising cleanly above the north roofline (y = 3.1..7.8)
    // Stays visible both outdoors AND in cutaway without occluding the interior!
    this.radioTowerRoot.position.set(1.85, 0, -3.35);
    this.radioTowerRoot.visible = false;
    this.root.add(this.radioTowerRoot);

    const towerMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.44,
      metalness: 0.78,
    });

    // 1. 3D Steel Lattice Truss Tower (1 InstancedMesh = 1 draw call!)
    const trussSpecs: BoxInstanceSpec[] = [
      // Wall-hugging vertical steel support column down to foundation (z = -0.18 hugs north wall at -3.53)
      { pos: [0, 1.6, -0.18], scale: [0.22, 3.15, 0.16], color: 0x26303d },
      // Mounting flange plate at roofline height
      { pos: [0, 3.12, -0.02], scale: [0.98, 0.14, 0.98], color: 0x334155 },
      // Weatherproof transceiver relay box
      { pos: [0, 3.48, 0.18], scale: [0.46, 0.42, 0.28], color: 0x475569 },
      { pos: [0.1, 3.52, 0.33], scale: [0.12, 0.08, 0.02], color: 0x38bdf8 },
    ];

    // 4 tapered steel corner legs from y = 3.15 to y = 7.45
    const baseY = 3.15;
    const topY = 7.45;
    const midY = (baseY + topY) * 0.5;
    const legH = topY - baseY;
    const baseHalf = 0.42;
    const topHalf = 0.15;
    const midHalf = (baseHalf + topHalf) * 0.5;
    const tilt = Math.atan2(baseHalf - topHalf, legH);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        trussSpecs.push({
          pos: [sx * midHalf, midY, sz * midHalf],
          scale: [0.075, legH + 0.08, 0.075],
          rot: [-sz * tilt, 0, sx * tilt],
          color: 0x334155,
        });
      }
    }

    // 4 horizontal cross-bracing tiers + X-bracing diagonals
    const tiers = [3.85, 4.75, 5.65, 6.55, 7.35];
    for (let t = 0; t < tiers.length; t++) {
      const ty = tiers[t];
      const frac = (ty - baseY) / legH;
      const half = baseHalf + (topHalf - baseHalf) * frac;
      const span = half * 2 + 0.04;
      const col = t >= 3 ? 0xf59e0b : 0x475569;
      trussSpecs.push(
        { pos: [0, ty, -half], scale: [span, 0.055, 0.055], color: col },
        { pos: [0, ty, half], scale: [span, 0.055, 0.055], color: col },
        { pos: [-half, ty, 0], scale: [0.055, 0.055, span], color: col },
        { pos: [half, ty, 0], scale: [0.055, 0.055, span], color: col },
      );
      if (t < tiers.length - 1) {
        const nextY = tiers[t + 1];
        const diagY = (ty + nextY) * 0.5;
        const diagHalf = baseHalf + (topHalf - baseHalf) * ((diagY - baseY) / legH);
        const diagLen = Math.hypot(diagHalf * 2, nextY - ty);
        const diagAngle = Math.atan2(nextY - ty, diagHalf * 2);
        const sign = t % 2 === 0 ? 1 : -1;
        trussSpecs.push(
          { pos: [0, diagY, diagHalf], scale: [diagLen, 0.04, 0.04], rot: [0, 0, sign * diagAngle], color: 0x64748b },
          { pos: [0, diagY, -diagHalf], scale: [diagLen, 0.04, 0.04], rot: [0, 0, -sign * diagAngle], color: 0x64748b },
          { pos: [diagHalf, diagY, 0], scale: [0.04, 0.04, diagLen], rot: [sign * diagAngle, 0, 0], color: 0x64748b },
          { pos: [-diagHalf, diagY, 0], scale: [0.04, 0.04, diagLen], rot: [-sign * diagAngle, 0, 0], color: 0x64748b },
        );
      }
    }
    // Top antenna needle spire
    trussSpecs.push({ pos: [0, 7.56, 0], scale: [0.05, 0.44, 0.05], color: 0xcbd5e1 });

    this.createInstancedFromSpecs(this.unitBoxGeo, towerMat, trussSpecs, this.radioTowerRoot, {
      castShadow: true,
    });

    // 2. Slowly Rotating Radar Receiver Dish (1 dish mesh + 1 instanced feed assembly = 2 draw calls)
    this.radioDishPivot.position.set(0, 6.55, 0);
    this.radioTowerRoot.add(this.radioDishPivot);

    const dishMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.35,
      metalness: 0.62,
      side: THREE.DoubleSide,
    });
    const dishGeo = new THREE.SphereGeometry(0.72, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.42);
    const dishMesh = new THREE.Mesh(dishGeo, dishMat);
    dishMesh.rotation.x = Math.PI * 0.68;
    dishMesh.position.set(0, 0.14, 0.36);
    dishMesh.castShadow = true;
    this.radioDishPivot.add(dishMesh);

    const dishFeedSpecs: BoxInstanceSpec[] = [
      // Rotating hub axle & boom arm
      { pos: [0, 0.06, 0.08], scale: [0.22, 0.22, 0.44], color: 0x334155 },
      // Forward receiver feed horn probe
      { pos: [0, 0.28, 0.62], scale: [0.06, 0.06, 0.54], rot: [-0.32, 0, 0], color: 0xdca74d },
      { pos: [0, 0.36, 0.86], scale: [0.14, 0.14, 0.12], color: 0x38bdf8 },
      // Rear copper counterweight
      { pos: [0, 0.04, -0.22], scale: [0.24, 0.18, 0.22], color: 0xc8743c },
    ];
    this.createInstancedFromSpecs(this.unitBoxGeo, towerMat, dishFeedSpecs, this.radioDishPivot);

    // 3. Blinking Red Aviation Warning Beacon at tower tip (1 draw call)
    this.radioBeaconMat = new THREE.MeshBasicMaterial({ color: 0xff2222 });
    this.radioBeaconMesh = new THREE.Mesh(this.unitSphereGeo, this.radioBeaconMat);
    this.radioBeaconMesh.position.set(0, 7.82, 0);
    this.radioBeaconMesh.scale.setScalar(0.24);
    this.radioTowerRoot.add(this.radioBeaconMesh);

    // Interactable hitbox for Radio Tower (above roofline y = 3.1..7.7 so it never blocks indoor bed/wall clicks)
    this.addInteractableHitbox(
      this.root,
      [1.6, 4.6, 1.6],
      [1.85, 5.4, -3.35],
      { kind: 'radio_tower', x: 1.85, z: -3.35 },
    );
  }

  /**
   * v12.0 3D Mechanical Steampunk Weather Vane on the front-right upper roof ridge shoulder
   * (x=3.95, y=4.78, z=0.65 — >4.2m clear of chimney, radio tower, and flare launcher).
   * Entire assembly uses 1 single InstancedMesh (18 instances) sharing unitBoxGeo -> <= +1 Draw Call.
   */
  private buildWeatherVane(): void {
    const VANE_INSTANCE_COUNT = 18;
    this.windVaneMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.34,
      metalness: 0.78,
    });
    this.windVaneMesh = new THREE.InstancedMesh(
      this.unitBoxGeo,
      this.windVaneMat,
      VANE_INSTANCE_COUNT,
    );
    this.windVaneMesh.name = 'SteampunkWeatherVane';
    this.windVaneMesh.castShadow = true;
    this.windVaneMesh.receiveShadow = true;
    this.windVaneMesh.frustumCulled = false;

    const palette: number[] = [
      // 0..7 Static cast-iron mast, sloped mounting flange & brass cardinal cross-arms
      0x222933, // 0: sloped cast-iron roof base flange
      0x2d3748, // 1: iron riser pedestal collar
      0x1e2631, // 2: main wrought-iron mast pole
      0xd9a13b, // 3: mid-mast brass cross-arm hub collar
      0xc78d2c, // 4: cardinal N-S brass cross-arm
      0xc78d2c, // 5: cardinal E-W brass cross-arm
      0xf6c453, // 6: North brass diamond pointer finial
      0xe5b34c, // 7: top brass anemometer crown cap
      // 8..11 Pivoting wind-direction brass arrow
      0xe5b34c, // 8: arrow brass shaft
      0xffd166, // 9: burnished gold diamond spearhead (+Z)
      0xb87333, // 10: wide aged-copper steampunk tail fin (-Z)
      0xf2be54, // 11: tail counterweight brass trim bar (-Z)
      // 12..14 Anemometer radial spoke arms (gunmetal steel)
      0x475569,
      0x475569,
      0x475569,
      // 15..17 Anemometer spinning brass wind cups
      0xf0b849,
      0xf0b849,
      0xf0b849,
    ];
    for (let i = 0; i < VANE_INSTANCE_COUNT; i++) {
      this.tmpColor.setHex(palette[i]);
      this.windVaneMesh.setColorAt(i, this.tmpColor);
    }
    if (this.windVaneMesh.instanceColor) {
      this.windVaneMesh.instanceColor.needsUpdate = true;
    }

    this.applyWindVanePose(1);
    this.cutawayGroup.add(this.windVaneMesh);
  }

  private applyWindVanePose(visScale: number): void {
    const ax = this.vaneAnchorX;
    const ay = this.vaneAnchorY;
    const az = this.vaneAnchorZ;
    const s = visScale;
    const d = this.dummy;
    const mesh = this.windVaneMesh;

    // 0: Sloped cast-iron roof base flange (matches south roof slope)
    d.position.set(ax, ay + 0.08 * s, az);
    d.rotation.set(this.roofGeometryParams.slopeAngle, 0, 0);
    d.scale.set(0.48 * s, 0.16 * s, 0.48 * s);
    d.updateMatrix();
    mesh.setMatrixAt(0, d.matrix);

    // 1: Heavy iron riser pedestal collar
    d.position.set(ax, ay + 0.28 * s, az);
    d.rotation.set(0, 0, 0);
    d.scale.set(0.26 * s, 0.34 * s, 0.26 * s);
    d.updateMatrix();
    mesh.setMatrixAt(1, d.matrix);

    // 2: Main wrought-iron vertical mast pole
    d.position.set(ax, ay + 1.12 * s, az);
    d.rotation.set(0, 0, 0);
    d.scale.set(0.11 * s, 1.98 * s, 0.11 * s);
    d.updateMatrix();
    mesh.setMatrixAt(2, d.matrix);

    // 3: Mid-mast antique brass hub collar
    d.position.set(ax, ay + 0.98 * s, az);
    d.rotation.set(0, 0, 0);
    d.scale.set(0.21 * s, 0.15 * s, 0.21 * s);
    d.updateMatrix();
    mesh.setMatrixAt(3, d.matrix);

    // 4: Cardinal N-S brass cross-arm
    d.position.set(ax, ay + 0.98 * s, az);
    d.rotation.set(0, 0, 0);
    d.scale.set(0.065 * s, 0.065 * s, 1.16 * s);
    d.updateMatrix();
    mesh.setMatrixAt(4, d.matrix);

    // 5: Cardinal E-W brass cross-arm
    d.position.set(ax, ay + 0.98 * s, az);
    d.rotation.set(0, 0, 0);
    d.scale.set(1.16 * s, 0.065 * s, 0.065 * s);
    d.updateMatrix();
    mesh.setMatrixAt(5, d.matrix);

    // 6: North-pointing brass diamond finial (-Z = North)
    d.position.set(ax, ay + 0.98 * s, az - 0.62 * s);
    d.rotation.set(0, Math.PI * 0.25, 0);
    d.scale.set(0.15 * s, 0.17 * s, 0.15 * s);
    d.updateMatrix();
    mesh.setMatrixAt(6, d.matrix);

    // 7: Top brass anemometer hub cap
    d.position.set(ax, ay + 2.06 * s, az);
    d.rotation.set(0, 0, 0);
    d.scale.set(0.19 * s, 0.17 * s, 0.19 * s);
    d.updateMatrix();
    mesh.setMatrixAt(7, d.matrix);

    // 8..11: Pivoting brass wind-direction arrow centered at y = ay + 1.50 * s
    const yaw = this.vaneYawRad;
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const arrowY = ay + 1.50 * s;

    // 8: Arrow brass shaft
    d.position.set(ax + 0.02 * sinY * s, arrowY, az + 0.02 * cosY * s);
    d.rotation.set(0, yaw, 0);
    d.scale.set(0.078 * s, 0.078 * s, 1.76 * s);
    d.updateMatrix();
    mesh.setMatrixAt(8, d.matrix);

    // 9: Pointed diamond spearhead (+Z nose along wind direction)
    d.position.set(ax + 0.92 * sinY * s, arrowY, az + 0.92 * cosY * s);
    d.rotation.set(0, yaw + Math.PI * 0.25, 0);
    d.scale.set(0.24 * s, 0.12 * s, 0.36 * s);
    d.updateMatrix();
    mesh.setMatrixAt(9, d.matrix);

    // 10: Wide steampunk finned rudder tail (-Z)
    d.position.set(ax - 0.74 * sinY * s, arrowY + 0.04 * s, az - 0.74 * cosY * s);
    d.rotation.set(0, yaw, 0);
    d.scale.set(0.055 * s, 0.46 * s, 0.58 * s);
    d.updateMatrix();
    mesh.setMatrixAt(10, d.matrix);

    // 11: Tail counterweight brass trim bar (-Z trailing edge)
    d.position.set(ax - 0.98 * sinY * s, arrowY + 0.04 * s, az - 0.98 * cosY * s);
    d.rotation.set(0, yaw, 0);
    d.scale.set(0.095 * s, 0.54 * s, 0.095 * s);
    d.updateMatrix();
    mesh.setMatrixAt(11, d.matrix);

    // 12..17: Spinning 3-cup anemometer crown at y = ay + 2.02 * s
    const cupY = ay + 2.02 * s;
    const twoPiThird = (Math.PI * 2) / 3;
    for (let k = 0; k < 3; k++) {
      const armAng = this.cupSpinAngleRad + k * twoPiThird;
      const sinA = Math.sin(armAng);
      const cosA = Math.cos(armAng);

      // Spoke arm (indices 12..14)
      d.position.set(ax + 0.25 * sinA * s, cupY, az + 0.25 * cosA * s);
      d.rotation.set(0, armAng, 0);
      d.scale.set(0.055 * s, 0.055 * s, 0.50 * s);
      d.updateMatrix();
      mesh.setMatrixAt(12 + k, d.matrix);

      // Angled brass wind cup at arm tip (indices 15..17)
      d.position.set(ax + 0.50 * sinA * s, cupY + 0.03 * s, az + 0.50 * cosA * s);
      d.rotation.set(0, armAng + Math.PI * 0.5, 0);
      d.scale.set(0.21 * s, 0.21 * s, 0.14 * s);
      d.updateMatrix();
      mesh.setMatrixAt(15 + k, d.matrix);
    }

    mesh.instanceMatrix.needsUpdate = true;
  }

  private updateWindVane(state: GameStateSnapshot, dt: number): void {
    const rawWx = state.weather.windX;
    const rawWz = state.weather.windZ;
    const rawMag = Math.hypot(rawWx, rawWz);
    const wx = rawMag > 0.001 ? rawWx : -3.5;
    const wz = rawMag > 0.001 ? rawWz : 1.8;
    const windMag = rawMag > 0.001 ? rawMag : Math.hypot(wx, wz);

    const storm = THREE.MathUtils.clamp(state.weather.stormIntensity, 0, 1);
    const surgeBoost = state.weather.surgeActive ? 0.35 : 0;

    this.targetYawRad = Math.atan2(wx, wz);

    // Subtle wind-gust wobble damped cleanly under reducedMotion
    const wobbleAmp =
      (0.035 + storm * 0.14 + surgeBoost * 0.11) * (this.vaneReducedMotion ? 0.22 : 1.0);
    const wobble =
      Math.sin(this.time * 2.7 + 0.4) * wobbleAmp +
      Math.sin(this.time * 5.9) * wobbleAmp * 0.42;
    const desiredYaw = this.targetYawRad + wobble;

    let diff = desiredYaw - this.vaneYawRad;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const dampRate = this.vaneReducedMotion ? 2.8 : 5.2;
    this.vaneYawRad += diff * (1 - Math.exp(-dampRate * dt));
    while (this.vaneYawRad > Math.PI) this.vaneYawRad -= Math.PI * 2;
    while (this.vaneYawRad < -Math.PI) this.vaneYawRad += Math.PI * 2;

    // Continuous 3-cup anemometer rotation proportional to wind magnitude + storm intensity
    const motionScale = this.vaneReducedMotion ? 0.32 : 1.0;
    this.cupSpinSpeedRad =
      (1.2 + windMag * 0.68 + storm * 5.4 + surgeBoost * 3.8) * motionScale;
    this.cupSpinAngleRad = (this.cupSpinAngleRad + this.cupSpinSpeedRad * dt) % (Math.PI * 2);

    // Cutaway-aware smooth hiding so weather vane never floats over the indoor cutaway view
    this.vaneVisibility = THREE.MathUtils.clamp(1 - this.cutawayAlpha * 2.2, 0, 1);
    if (this.vaneVisibility < 0.02) {
      this.windVaneMesh.visible = false;
      return;
    }

    this.windVaneMesh.visible = true;
    const isFading = this.vaneVisibility < 0.99;
    this.windVaneMat.opacity = this.vaneVisibility;
    this.windVaneMat.transparent = isFading;
    this.windVaneMat.depthWrite = !isFading;

    const visScale = 0.25 + 0.75 * this.vaneVisibility;
    this.applyWindVanePose(visScale);
  }

  /**
   * v4.0 Pre-allocated Hour-66 Rooftop Signal Flare Launcher, Crimson Beacon Ring,
   * Blazing Flare Projectile, Fiery Pooled Smoke/Ember Trail (52 slots), and Crimson PointLight.
   * Zero runtime geometry/material allocations!
   */
  private buildSignalFlareSystem(): void {
    const lx = FLARE_SPEC.launchX;
    const ly = FLARE_SPEC.launchY;
    const lz = FLARE_SPEC.launchZ;

    // 1. Rooftop/eave mortar launcher gantry (1 InstancedMesh = 1 draw call, visible from Hour 66+)
    this.flareLauncherRoot.position.set(lx, ly - 0.56, lz);
    this.flareLauncherRoot.visible = false;
    this.root.add(this.flareLauncherRoot);

    const launcherMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.72,
    });
    const launcherSpecs: BoxInstanceSpec[] = [
      // Heavy bolted steel mounting base on front roof slope
      { pos: [0, 0.06, 0], scale: [0.68, 0.12, 0.62], color: 0x262e3a },
      // Twin angled tripod stabilizing struts
      { pos: [-0.22, 0.34, 0], scale: [0.07, 0.56, 0.08], rot: [0, 0, -0.34], color: 0x334155 },
      { pos: [0.22, 0.34, 0], scale: [0.07, 0.56, 0.08], rot: [0, 0, 0.34], color: 0x334155 },
      // Vertical steel flare mortar barrel
      { pos: [0, 0.44, 0], scale: [0.18, 0.74, 0.18], color: 0x1e2530 },
      // Brass muzzle collar & crimson rescue band
      { pos: [0, 0.78, 0], scale: [0.24, 0.09, 0.24], color: 0xdca74d },
      { pos: [0, 0.54, 0], scale: [0.21, 0.16, 0.21], color: 0xef4444 },
    ];
    this.createInstancedFromSpecs(
      this.unitBoxGeo,
      launcherMat,
      launcherSpecs,
      this.flareLauncherRoot,
      { castShadow: true },
    );

    // Inviting pulsing crimson beacon ring around the rooftop flare launcher when unlocked & ready
    this.flareReadyRingMat = new THREE.ShaderMaterial({
      vertexShader: FLARE_BEACON_RING_VERT,
      fragmentShader: FLARE_BEACON_RING_FRAG,
      uniforms: { uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.flareReadyRingMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.35, 2.35),
      this.flareReadyRingMat,
    );
    this.flareReadyRingMesh.rotation.x = -Math.PI / 2;
    this.flareReadyRingMesh.position.set(0, 0.86, 0);
    this.flareReadyRingMesh.renderOrder = 8;
    this.flareReadyRingMesh.visible = false;
    this.flareLauncherRoot.add(this.flareReadyRingMesh);

    // Clickable hitbox for Rooftop Flare Launcher (only active when unlocked & not yet launched)
    this.flareHitbox = this.addInteractableHitbox(
      this.root,
      [2.1, 2.0, 2.1],
      [lx, ly, lz],
      { kind: 'flare_launcher', x: lx, z: lz },
    );
    this.flareHitbox.visible = false;

    // 2. Blazing Crimson 3D Signal Flare Projectile (hidden until launched -> 0 draw calls before launch)
    this.flareProjectileGroup.position.set(lx, ly, lz);
    this.flareProjectileGroup.visible = false;
    this.root.add(this.flareProjectileGroup);

    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffe4e6 });
    this.flareCoreMesh = new THREE.Mesh(this.unitSphereGeo, coreMat);
    this.flareCoreMesh.scale.setScalar(0.55);
    this.flareProjectileGroup.add(this.flareCoreMesh);

    this.flareHaloMat = new THREE.ShaderMaterial({
      vertexShader: FURNACE_HALO_VERT,
      fragmentShader: FLARE_HALO_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uGlow: { value: 1.0 },
        uSize: { value: 3.4 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const flareHalo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.flareHaloMat);
    flareHalo.renderOrder = 11;
    this.flareProjectileGroup.add(flareHalo);

    // 3. Pre-allocated Crimson PointLight illuminating roof, snowfield & bunker
    this.flareLight = new THREE.PointLight(0xff2240, 0, 52, 1.15);
    this.flareLight.castShadow = false;
    this.flareLight.position.set(lx, ly + 1, lz);
    this.root.add(this.flareLight);

    // 4. Pre-allocated Pooled Fiery Red/Smoke Trail InstancedMesh (52 slots, 0 draw calls when idle!)
    const trailGeo = new THREE.PlaneGeometry(1, 1);
    const trailOpacities = new Float32Array(FLARE_TRAIL_POOL_SIZE);
    const trailColors = new Float32Array(FLARE_TRAIL_POOL_SIZE * 3);
    this.flareTrailOpacityAttr = new THREE.InstancedBufferAttribute(trailOpacities, 1);
    this.flareTrailColorAttr = new THREE.InstancedBufferAttribute(trailColors, 3);
    trailGeo.setAttribute('aOpacity', this.flareTrailOpacityAttr);
    trailGeo.setAttribute('aColor', this.flareTrailColorAttr);

    const trailMat = new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_PUFF_VERT,
      fragmentShader: BILLBOARD_PUFF_FRAG,
      uniforms: { uMap: { value: this.softGlowTex } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.flareTrailMesh = new THREE.InstancedMesh(trailGeo, trailMat, FLARE_TRAIL_POOL_SIZE);
    this.flareTrailMesh.frustumCulled = false;
    this.flareTrailMesh.renderOrder = 10;
    this.flareTrailMesh.visible = false;
    this.zeroAllInstances(this.flareTrailMesh);
    this.root.add(this.flareTrailMesh);

    for (let i = 0; i < FLARE_TRAIL_POOL_SIZE; i++) {
      this.flareTrailPool.push({
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1.4,
        startScale: 0.45,
        growScale: 1.5,
        maxOpacity: 0.75,
        r: 1.0,
        g: 0.22,
        b: 0.26,
      });
    }
  }

  private buildStockpileMountain(): void {
    const group = new THREE.Group();
    group.position.set(BUNKER_BOUNDS.stockpileX, 0.08, BUNKER_BOUNDS.stockpileZ);
    this.root.add(group);

    const palletMat = new THREE.MeshStandardMaterial({ color: 0x5c3e24, roughness: 0.9 });
    const pallet = new THREE.Mesh(this.unitBoxGeo, palletMat);
    pallet.scale.set(2.3, 0.08, 1.75);
    pallet.position.set(0, 0.04, 0);
    pallet.receiveShadow = true;
    group.add(pallet);

    const sackMat = new THREE.MeshStandardMaterial({ color: 0x3b3835, roughness: 0.94 });
    const coalMat = new THREE.MeshStandardMaterial({
      color: RESOURCE_META.coal.hex,
      roughness: 0.72,
      metalness: 0.22,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      color: RESOURCE_META.wood.hex,
      roughness: 0.85,
    });
    const crateBatchMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.56,
      metalness: 0.12,
    });
    const medBatchMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.38,
    });

    // 8 Coal sacks + 8 coal lumps -> 2 InstancedMeshes
    const coalCoords: [number, number, number][] = [
      [-0.75, 0.22, -0.45],
      [-0.3, 0.22, -0.48],
      [-0.78, 0.22, 0.0],
      [-0.34, 0.22, -0.02],
      [-0.56, 0.54, -0.25],
      [-0.76, 0.54, -0.44],
      [-0.32, 0.54, -0.42],
      [-0.55, 0.84, -0.34],
    ];
    this.coalSacksMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.18, 0.22, 0.34, 8),
      sackMat,
      coalCoords.length,
    );
    this.coalSacksMesh.castShadow = true;
    this.coalSacksMesh.frustumCulled = false;
    group.add(this.coalSacksMesh);

    this.coalLumpsMesh = new THREE.InstancedMesh(
      new THREE.DodecahedronGeometry(0.15, 0),
      coalMat,
      coalCoords.length,
    );
    this.coalLumpsMesh.frustumCulled = false;
    group.add(this.coalLumpsMesh);

    coalCoords.forEach((pos, idx) => {
      this.stockpileSlots.push({
        type: 'coal',
        slotIndex: idx,
        pos,
        rotY: 0,
        targetScale: 0,
        currentScale: 0,
      });
    });

    // 8 Firewood log bundles (16 cylinders -> 1 InstancedMesh)
    const woodCoords: [number, number, number][] = [
      [0.25, 0.16, -0.45],
      [0.72, 0.16, -0.42],
      [0.28, 0.16, -0.02],
      [0.74, 0.16, 0.0],
      [0.48, 0.38, -0.44],
      [0.5, 0.38, -0.04],
      [0.48, 0.6, -0.24],
      [0.48, 0.82, -0.24],
    ];
    this.woodLogsMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.085, 0.085, 0.44, 7),
      woodMat,
      woodCoords.length * 2,
    );
    this.woodLogsMesh.castShadow = true;
    this.woodLogsMesh.frustumCulled = false;
    group.add(this.woodLogsMesh);

    woodCoords.forEach((pos, idx) => {
      this.stockpileSlots.push({
        type: 'wood',
        slotIndex: idx,
        pos,
        rotY: (idx % 2) * 0.12 - 0.06,
        targetScale: 0,
        currentScale: 0,
      });
    });

    // 6 Green food ration crates (box + strap = 12 boxes -> 1 InstancedMesh)
    const foodCoords: [number, number, number][] = [
      [-0.72, 0.22, 0.48],
      [-0.28, 0.22, 0.48],
      [-0.5, 0.54, 0.48],
      [-0.72, 0.54, 0.45],
      [-0.28, 0.54, 0.45],
      [-0.5, 0.84, 0.46],
    ];
    this.foodCratesMesh = new THREE.InstancedMesh(
      this.unitBoxGeo,
      crateBatchMat,
      foodCoords.length * 2,
    );
    this.foodCratesMesh.castShadow = true;
    this.foodCratesMesh.frustumCulled = false;
    for (let i = 0; i < foodCoords.length; i++) {
      this.tmpColor.setHex(RESOURCE_META.food.hex);
      this.foodCratesMesh.setColorAt(i * 2, this.tmpColor);
      this.tmpColor.setHex(0x166534);
      this.foodCratesMesh.setColorAt(i * 2 + 1, this.tmpColor);
    }
    if (this.foodCratesMesh.instanceColor) this.foodCratesMesh.instanceColor.needsUpdate = true;
    group.add(this.foodCratesMesh);

    foodCoords.forEach((pos, idx) => {
      this.stockpileSlots.push({
        type: 'food',
        slotIndex: idx,
        pos,
        rotY: 0,
        targetScale: 0,
        currentScale: 0,
      });
    });

    // 6 White-and-red medkits (box + crossH + crossV = 18 boxes -> 1 InstancedMesh)
    const medCoords: [number, number, number][] = [
      [0.24, 0.19, 0.48],
      [0.68, 0.19, 0.48],
      [0.46, 0.43, 0.48],
      [0.24, 0.43, 0.46],
      [0.68, 0.43, 0.46],
      [0.46, 0.67, 0.47],
    ];
    this.medkitsMesh = new THREE.InstancedMesh(this.unitBoxGeo, medBatchMat, medCoords.length * 3);
    this.medkitsMesh.castShadow = true;
    this.medkitsMesh.frustumCulled = false;
    for (let i = 0; i < medCoords.length; i++) {
      this.tmpColor.setHex(0xf8fafc);
      this.medkitsMesh.setColorAt(i * 3, this.tmpColor);
      this.tmpColor.setHex(RESOURCE_META.meds.hex);
      this.medkitsMesh.setColorAt(i * 3 + 1, this.tmpColor);
      this.medkitsMesh.setColorAt(i * 3 + 2, this.tmpColor);
    }
    if (this.medkitsMesh.instanceColor) this.medkitsMesh.instanceColor.needsUpdate = true;
    group.add(this.medkitsMesh);

    medCoords.forEach((pos, idx) => {
      this.stockpileSlots.push({
        type: 'meds',
        slotIndex: idx,
        pos,
        rotY: 0,
        targetScale: 0,
        currentScale: 0,
      });
    });

    // Initialize all stockpile slots hidden (zero scale)
    this.zeroAllInstances(this.coalSacksMesh);
    this.zeroAllInstances(this.coalLumpsMesh);
    this.zeroAllInstances(this.woodLogsMesh);
    this.zeroAllInstances(this.foodCratesMesh);
    this.zeroAllInstances(this.medkitsMesh);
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
    // 1. Rising Glowing Ember Sparks Pool (44 instances -> 1 draw call, additive GLSL)
    const emberGeo = new THREE.OctahedronGeometry(0.06, 0);
    const emberOpacities = new Float32Array(EMBER_POOL_SIZE);
    const emberColors = new Float32Array(EMBER_POOL_SIZE * 3);
    this.emberOpacityAttr = new THREE.InstancedBufferAttribute(emberOpacities, 1);
    this.emberColorAttr = new THREE.InstancedBufferAttribute(emberColors, 3);
    emberGeo.setAttribute('aOpacity', this.emberOpacityAttr);
    emberGeo.setAttribute('aColor', this.emberColorAttr);

    const emberMat = new THREE.ShaderMaterial({
      vertexShader: INSTANCED_GLOW_VERT,
      fragmentShader: INSTANCED_GLOW_FRAG,
      uniforms: { uBoost: { value: 1.55 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.emberMesh = new THREE.InstancedMesh(emberGeo, emberMat, EMBER_POOL_SIZE);
    this.emberMesh.frustumCulled = false;
    this.emberMesh.renderOrder = 5;
    this.zeroAllInstances(this.emberMesh);
    this.root.add(this.emberMesh);

    for (let i = 0; i < EMBER_POOL_SIZE; i++) {
      this.emberPool.push({
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1.2,
        baseScale: 0.7 + Math.random() * 0.75,
        seed: i * 1.73,
        r: 1,
        g: 0.62,
        b: 0.16,
        inFurnaceSpace: true,
      });
    }

    // 2. Shared Billboard Puff Pool (48 instances: window cold mist + chimney smoke -> 1 draw call)
    const puffGeo = new THREE.PlaneGeometry(1, 1);
    const puffOpacities = new Float32Array(PUFF_POOL_SIZE);
    const puffColors = new Float32Array(PUFF_POOL_SIZE * 3);
    this.puffOpacityAttr = new THREE.InstancedBufferAttribute(puffOpacities, 1);
    this.puffColorAttr = new THREE.InstancedBufferAttribute(puffColors, 3);
    puffGeo.setAttribute('aOpacity', this.puffOpacityAttr);
    puffGeo.setAttribute('aColor', this.puffColorAttr);

    const puffMat = new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_PUFF_VERT,
      fragmentShader: BILLBOARD_PUFF_FRAG,
      uniforms: { uMap: { value: this.softGlowTex } },
      transparent: true,
      depthWrite: false,
    });
    this.puffMesh = new THREE.InstancedMesh(puffGeo, puffMat, PUFF_POOL_SIZE);
    this.puffMesh.frustumCulled = false;
    this.puffMesh.renderOrder = 3;
    this.zeroAllInstances(this.puffMesh);
    this.root.add(this.puffMesh);

    for (let i = 0; i < PUFF_POOL_SIZE; i++) {
      this.puffPool.push({
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        startScale: 0.4,
        growScale: 1.0,
        maxOpacity: 0.45,
        cutawayDamp: false,
        r: 0.5,
        g: 0.85,
        b: 1.0,
      });
    }

    // 3. Burst Debris / Sparkle Pool (96 instances -> 1 draw call)
    const burstGeo = new THREE.BoxGeometry(0.11, 0.08, 0.14);
    const burstMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.burstMesh = new THREE.InstancedMesh(burstGeo, burstMat, BURST_POOL_SIZE);
    this.burstMesh.frustumCulled = false;
    this.tmpColor.setHex(0xffffff);
    for (let i = 0; i < BURST_POOL_SIZE; i++) {
      this.burstMesh.setColorAt(i, this.tmpColor);
      this.burstPool.push({
        x: 0,
        y: -100,
        z: 0,
        rx: 0,
        ry: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.9,
        baseScale: 1,
        gravity: 9.5,
        rotSpeed: 0,
        r: 1,
        g: 1,
        b: 1,
      });
    }
    if (this.burstMesh.instanceColor) this.burstMesh.instanceColor.needsUpdate = true;
    this.zeroAllInstances(this.burstMesh);
    this.root.add(this.burstMesh);

    // 4. Pulse Rings Pool (16 instances -> 1 draw call, zero runtime RingGeometry allocations!)
    const ringGeo = new THREE.RingGeometry(0.35, 0.52, 24);
    const ringOpacities = new Float32Array(PULSE_RING_POOL_SIZE);
    const ringColors = new Float32Array(PULSE_RING_POOL_SIZE * 3);
    this.pulseRingOpacityAttr = new THREE.InstancedBufferAttribute(ringOpacities, 1);
    this.pulseRingColorAttr = new THREE.InstancedBufferAttribute(ringColors, 3);
    ringGeo.setAttribute('aOpacity', this.pulseRingOpacityAttr);
    ringGeo.setAttribute('aColor', this.pulseRingColorAttr);

    const ringMat = new THREE.ShaderMaterial({
      vertexShader: INSTANCED_GLOW_VERT,
      fragmentShader: INSTANCED_GLOW_FRAG,
      uniforms: { uBoost: { value: 1.15 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.pulseRingMesh = new THREE.InstancedMesh(ringGeo, ringMat, PULSE_RING_POOL_SIZE);
    this.pulseRingMesh.frustumCulled = false;
    this.pulseRingMesh.renderOrder = 5;
    this.zeroAllInstances(this.pulseRingMesh);
    this.root.add(this.pulseRingMesh);

    for (let i = 0; i < PULSE_RING_POOL_SIZE; i++) {
      this.pulseRingPool.push({
        x: 0,
        y: -100,
        z: 0,
        rotY: 0,
        vertical: false,
        life: 0,
        maxLife: 0.65,
        maxScale: 3.0,
        r: 1,
        g: 0.7,
        b: 0.2,
      });
    }

    // 5. v9.0 Enhanced Pre-allocated Pooled Chimney Rising Sparks (64 delicate glowing embers, 1 draw call)
    const chimneySparkGeo = new THREE.OctahedronGeometry(0.058, 0);
    const chimneySparkOpacities = new Float32Array(CHIMNEY_SPARK_POOL_SIZE);
    const chimneySparkColors = new Float32Array(CHIMNEY_SPARK_POOL_SIZE * 3);
    this.chimneySparkOpacityAttr = new THREE.InstancedBufferAttribute(chimneySparkOpacities, 1);
    this.chimneySparkColorAttr = new THREE.InstancedBufferAttribute(chimneySparkColors, 3);
    chimneySparkGeo.setAttribute('aOpacity', this.chimneySparkOpacityAttr);
    chimneySparkGeo.setAttribute('aColor', this.chimneySparkColorAttr);

    this.chimneySparkMat = new THREE.ShaderMaterial({
      vertexShader: INSTANCED_GLOW_VERT,
      fragmentShader: INSTANCED_GLOW_FRAG,
      uniforms: { uBoost: { value: 1.75 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.chimneySparkMesh = new THREE.InstancedMesh(
      chimneySparkGeo,
      this.chimneySparkMat,
      CHIMNEY_SPARK_POOL_SIZE,
    );
    this.chimneySparkMesh.name = 'ChimneyRisingSparks';
    this.chimneySparkMesh.frustumCulled = false;
    this.chimneySparkMesh.renderOrder = 7;
    this.chimneySparkMesh.visible = false;
    this.zeroAllInstances(this.chimneySparkMesh);
    this.root.add(this.chimneySparkMesh);

    for (let i = 0; i < CHIMNEY_SPARK_POOL_SIZE; i++) {
      this.chimneySparkPool.push({
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1.6,
        baseScale: 0.8,
        seed: i * 1.91 + 0.37,
        r: 1.0,
        g: 0.58,
        b: 0.12,
      });
    }

    // 6. v6.0 Pre-allocated Pooled Outdoor Lit Brazier Sparks (44 glowing sparks shared across all lit braziers, +1 draw call max)
    const brazierSparkGeo = new THREE.OctahedronGeometry(0.088, 0);
    const brazierSparkOpacities = new Float32Array(BRAZIER_SPARK_POOL_SIZE);
    const brazierSparkColors = new Float32Array(BRAZIER_SPARK_POOL_SIZE * 3);
    this.brazierSparkOpacityAttr = new THREE.InstancedBufferAttribute(brazierSparkOpacities, 1);
    this.brazierSparkColorAttr = new THREE.InstancedBufferAttribute(brazierSparkColors, 3);
    brazierSparkGeo.setAttribute('aOpacity', this.brazierSparkOpacityAttr);
    brazierSparkGeo.setAttribute('aColor', this.brazierSparkColorAttr);

    const brazierSparkMat = new THREE.ShaderMaterial({
      vertexShader: INSTANCED_GLOW_VERT,
      fragmentShader: INSTANCED_GLOW_FRAG,
      uniforms: { uBoost: { value: 2.35 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.brazierSparkMesh = new THREE.InstancedMesh(
      brazierSparkGeo,
      brazierSparkMat,
      BRAZIER_SPARK_POOL_SIZE,
    );
    this.brazierSparkMesh.name = 'BrazierRisingSparks';
    this.brazierSparkMesh.frustumCulled = false;
    this.brazierSparkMesh.renderOrder = 7;
    this.brazierSparkMesh.visible = false;
    this.zeroAllInstances(this.brazierSparkMesh);
    this.root.add(this.brazierSparkMesh);

    for (let i = 0; i < BRAZIER_SPARK_POOL_SIZE; i++) {
      this.brazierSparkPool.push({
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1.4,
        baseScale: 0.78,
        seed: i * 2.13 + 1.17,
        r: 1.0,
        g: 0.56,
        b: 0.12,
      });
    }

    // 7. v13.0 Pooled Eave Meltwater Drips (18) + Warm Splash/Mist Micro-Rings (10) -> 1 single InstancedMesh (<= +1 Draw Call, 0 when hidden)
    this.buildEaveMeltDrips();
  }

  private buildEaveMeltDrips(): void {
    this.eaveDripAnchors.length = 0;

    // Front eave icicle & soffit overhang anchors (8 across south facade, z ≈ +3.85..+4.32, y ≈ 3.05..3.22)
    const frontConfigs: readonly [number, number, number, number, number][] = [
      [-4.15, 3.06, 4.30, 0.34, 1],
      [-3.10, 3.09, 4.24, 0.46, 3],
      [-2.15, 3.12, 4.12, 0.68, 4],
      [-0.78, 3.16, 3.96, 0.96, 6],
      [0.78, 3.16, 3.96, 0.96, 7],
      [2.15, 3.12, 4.12, 0.68, 9],
      [3.10, 3.09, 4.24, 0.46, 10],
      [4.15, 3.06, 4.30, 0.34, 12],
    ];
    for (let i = 0; i < frontConfigs.length; i++) {
      const [x, y, z, warmWeight, frontIcicleIndex] = frontConfigs[i];
      this.eaveDripAnchors.push({ x, y, z, warmWeight, frontIcicleIndex });
    }

    // Porch doorway flank anchors (4 warm-lit anchors right beside porch lanterns, z ≈ +3.76..+3.92, y ≈ 3.12..3.24)
    const porchFlanks: readonly [number, number, number][] = [
      [-1.62, 3.14, 3.84],
      [-1.24, 3.22, 3.78],
      [1.24, 3.22, 3.78],
      [1.62, 3.14, 3.84],
    ];
    for (let i = 0; i < porchFlanks.length; i++) {
      const [x, y, z] = porchFlanks[i];
      this.eaveDripAnchors.push({ x, y, z, warmWeight: 1.0, frontIcicleIndex: -1 });
    }

    // Rear eave anchors (6 along north facade, z ≈ -3.82..-4.28, y ≈ 3.06..3.22)
    const rearConfigs: readonly [number, number, number, number][] = [
      [-3.85, 3.07, -4.26, 0.28],
      [-2.40, 3.12, -4.10, 0.36],
      [-1.00, 3.18, -3.90, 0.44],
      [1.00, 3.18, -3.90, 0.44],
      [2.40, 3.12, -4.10, 0.36],
      [3.85, 3.07, -4.26, 0.28],
    ];
    for (let i = 0; i < rearConfigs.length; i++) {
      const [x, y, z, warmWeight] = rearConfigs[i];
      this.eaveDripAnchors.push({ x, y, z, warmWeight, frontIcicleIndex: -1 });
    }

    const dripGeo = new THREE.PlaneGeometry(1, 1);
    const paramsArr = new Float32Array(EAVE_MELT_INSTANCE_COUNT * 4);
    const colorArr = new Float32Array(EAVE_MELT_INSTANCE_COUNT * 3);
    this.eaveDripParamsAttr = new THREE.InstancedBufferAttribute(paramsArr, 4);
    this.eaveDripColorAttr = new THREE.InstancedBufferAttribute(colorArr, 3);
    dripGeo.setAttribute('aParams', this.eaveDripParamsAttr);
    dripGeo.setAttribute('aColor', this.eaveDripColorAttr);

    this.eaveDripMat = new THREE.ShaderMaterial({
      vertexShader: EAVE_DRIP_VERT,
      fragmentShader: EAVE_DRIP_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uThermalVision: this.roofSnowUniforms.uThermalVision,
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.eaveDripMesh = new THREE.InstancedMesh(dripGeo, this.eaveDripMat, EAVE_MELT_INSTANCE_COUNT);
    this.eaveDripMesh.name = 'EaveMeltwaterDrips';
    this.eaveDripMesh.frustumCulled = false;
    this.eaveDripMesh.renderOrder = 6;
    this.eaveDripMesh.visible = false;
    this.zeroAllInstances(this.eaveDripMesh);
    this.root.add(this.eaveDripMesh);

    this.eaveDripPool.length = 0;
    for (let i = 0; i < EAVE_DRIP_POOL_SIZE; i++) {
      this.eaveDripPool.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vy: 0,
        baseScale: 0.11,
        warmMix: 0.4,
        seed: i * 1.618,
        r: 0.85,
        g: 0.95,
        b: 1.0,
      });
    }

    this.eaveSplashPool.length = 0;
    for (let i = 0; i < EAVE_SPLASH_POOL_SIZE; i++) {
      this.eaveSplashPool.push({
        active: false,
        x: 0,
        z: 0,
        age: 0,
        maxAge: 0.48,
        maxScale: 0.62,
        warmMix: 0.5,
      });
    }
  }

  private applyPorchLanternTier(porchTier: number): void {
    const clampedTier = Math.max(1, Math.min(4, porchTier));
    if (clampedTier === this.lastPorchTierVisual) return;
    this.lastPorchTierVisual = clampedTier;

    const doorTopY = 2.35;
    const doorZ = BUNKER_BOUNDS.doorZ;
    const showFlanks = clampedTier >= 2;
    const centerBoost = 1 + (clampedTier - 1) * 0.06;
    const flankBoost = showFlanks ? 0.92 + (clampedTier - 2) * 0.12 : 0;

    // 1. Porch Brackets (0: overhead center, 1: left flank, 2: right flank)
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.position.set(0, doorTopY + 0.45, doorZ + 0.25);
    this.dummy.scale.set(0.08 * centerBoost, 0.08 * centerBoost, 0.46);
    this.dummy.updateMatrix();
    this.porchBracketsMesh.setMatrixAt(0, this.dummy.matrix);

    for (let s = 0; s < 2; s++) {
      const sign = s === 0 ? -1 : 1;
      if (showFlanks) {
        this.dummy.position.set(sign * 1.35, 2.22, doorZ + 0.29);
        this.dummy.scale.set(0.07 * flankBoost, 0.07 * flankBoost, 0.32);
      } else {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
      }
      this.dummy.updateMatrix();
      this.porchBracketsMesh.setMatrixAt(1 + s, this.dummy.matrix);
    }
    this.porchBracketsMesh.instanceMatrix.needsUpdate = true;

    // 2. Porch Lantern Cores (0: overhead center, 1: left flank, 2: right flank)
    this.dummy.position.set(0, doorTopY + 0.2, doorZ + 0.42);
    this.dummy.scale.set(0.21 * centerBoost, 0.22 * centerBoost, 0.21 * centerBoost);
    this.dummy.updateMatrix();
    this.porchLanternsMesh.setMatrixAt(0, this.dummy.matrix);

    for (let s = 0; s < 2; s++) {
      const sign = s === 0 ? -1 : 1;
      if (showFlanks) {
        this.dummy.position.set(sign * 1.35, 2.02, doorZ + 0.42);
        this.dummy.scale.set(0.17 * flankBoost, 0.21 * flankBoost, 0.17 * flankBoost);
      } else {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
      }
      this.dummy.updateMatrix();
      this.porchLanternsMesh.setMatrixAt(1 + s, this.dummy.matrix);
    }
    this.porchLanternsMesh.instanceMatrix.needsUpdate = true;

    // 3. Iron Caps (0: central lantern cap, 1: chimney cap, 2: left flank cap, 3: right flank cap)
    this.dummy.position.set(0, doorTopY + 0.38, doorZ + 0.42);
    this.dummy.scale.set(0.4 * centerBoost, 0.16 * centerBoost, 0.4 * centerBoost);
    this.dummy.updateMatrix();
    this.porchIronCapsMesh.setMatrixAt(0, this.dummy.matrix);

    this.dummy.position.set(BUNKER_BOUNDS.furnaceX, 5.65, BUNKER_BOUNDS.furnaceZ);
    this.dummy.scale.set(0.84, 0.24, 0.84);
    this.dummy.updateMatrix();
    this.porchIronCapsMesh.setMatrixAt(1, this.dummy.matrix);

    for (let s = 0; s < 2; s++) {
      const sign = s === 0 ? -1 : 1;
      if (showFlanks) {
        this.dummy.position.set(sign * 1.35, 2.17, doorZ + 0.42);
        this.dummy.scale.set(0.32 * flankBoost, 0.13 * flankBoost, 0.32 * flankBoost);
      } else {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
      }
      this.dummy.updateMatrix();
      this.porchIronCapsMesh.setMatrixAt(2 + s, this.dummy.matrix);
    }
    this.porchIronCapsMesh.instanceMatrix.needsUpdate = true;

    // 4. Iron Flues & Bases (0: central lantern base, 1: chimney flue, 2: left flank base, 3: right flank base)
    this.dummy.position.set(0, doorTopY + 0.07, doorZ + 0.42);
    this.dummy.scale.set(0.24 * centerBoost, 0.06 * centerBoost, 0.24 * centerBoost);
    this.dummy.updateMatrix();
    this.porchIronFluesMesh.setMatrixAt(0, this.dummy.matrix);

    this.dummy.position.set(BUNKER_BOUNDS.furnaceX, 5.15, BUNKER_BOUNDS.furnaceZ);
    this.dummy.scale.set(0.54, 0.72, 0.54);
    this.dummy.updateMatrix();
    this.porchIronFluesMesh.setMatrixAt(1, this.dummy.matrix);

    for (let s = 0; s < 2; s++) {
      const sign = s === 0 ? -1 : 1;
      if (showFlanks) {
        this.dummy.position.set(sign * 1.35, 1.9, doorZ + 0.42);
        this.dummy.scale.set(0.2 * flankBoost, 0.055 * flankBoost, 0.2 * flankBoost);
      } else {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
      }
      this.dummy.updateMatrix();
      this.porchIronFluesMesh.setMatrixAt(2 + s, this.dummy.matrix);
    }
    this.porchIronFluesMesh.instanceMatrix.needsUpdate = true;
  }

  private buildRescueHelicopter(coneTex: THREE.CanvasTexture): {
    groundSpot: THREE.Mesh;
    boardingRing: THREE.Mesh;
    boardingRingMat: THREE.ShaderMaterial;
  } {
    // Shift entire helicopter body +1.18 in local Y so skids rest right at local y = 0.0!
    // That way heliRoot.position = (RESCUE_LANDING.padX, 0.25, RESCUE_LANDING.padZ) seats skids cleanly on snow.
    const yOff = 1.18;

    const bodyBatchMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.38,
      metalness: 0.2,
    });
    const orangeMat = new THREE.MeshStandardMaterial({
      color: 0xff5a1f,
      roughness: 0.35,
      metalness: 0.25,
    });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: 0x1e2530,
      roughness: 0.4,
      metalness: 0.8,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color(0x0c4a6e),
      emissiveIntensity: 0.55,
      roughness: 0.12,
      metalness: 0.6,
    });

    // Batched fuselage boxes (cabin, rescue stripe, open illuminated boarding doorway + step, turbine, fins -> 1 InstancedMesh!)
    this.createInstancedFromSpecs(
      this.unitBoxGeo,
      bodyBatchMat,
      [
        { pos: [0, yOff, 0], scale: [1.7, 1.35, 3.2], color: 0xf8fafc },
        { pos: [0, yOff - 0.18, 0.1], scale: [1.76, 0.52, 2.5], color: 0xff5a1f },
        // Open side boarding doorway frame + warm golden interior cabin glow facing bunker/camera (-X side at 55deg yaw)
        { pos: [-0.85, yOff - 0.04, 0.15], scale: [0.08, 0.96, 1.12], color: 0x1e293b },
        { pos: [-0.87, yOff - 0.04, 0.15], scale: [0.05, 0.78, 0.92], color: 0xfde047 },
        // Slid-open rescue door panel tucked aft of doorway
        { pos: [-0.94, yOff - 0.04, -0.82], scale: [0.08, 0.92, 0.88], color: 0xff5a1f },
        // Boarding metal step right below doorway
        { pos: [-1.06, yOff - 0.72, 0.15], scale: [0.36, 0.08, 1.05], color: 0x64748b },
        { pos: [0, yOff + 0.86, -0.2], scale: [0.95, 0.45, 2.1], color: 0xff5a1f },
        { pos: [0, yOff + 0.72, -5.05], scale: [0.12, 1.15, 0.75], rot: [-0.22, 0, 0], color: 0xf8fafc },
        { pos: [0, yOff + 0.28, -4.6], scale: [1.5, 0.08, 0.4], color: 0xff5a1f },
      ],
      this.heliRoot,
      { castShadow: true },
    );

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.84, 12, 10), orangeMat);
    nose.scale.set(1.0, 0.78, 1.25);
    nose.position.set(0, yOff - 0.06, 1.55);
    this.heliRoot.add(nose);

    const cockpit = new THREE.Mesh(this.unitBoxGeo, glassMat);
    cockpit.scale.set(1.52, 0.66, 1.15);
    cockpit.position.set(0, yOff + 0.22, 1.55);
    cockpit.rotation.x = 0.22;
    this.heliRoot.add(cockpit);

    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.34, 3.8, 8), orangeMat);
    boom.rotation.x = Math.PI / 2;
    boom.position.set(0, yOff + 0.25, -3.2);
    this.heliRoot.add(boom);

    // Batched skids & struts (6 cylinders -> 1 InstancedMesh; skid bottoms sit flush at local y = -0.03)
    const skidSpecs: BoxInstanceSpec[] = [];
    for (const sx of [-0.95, 0.95]) {
      skidSpecs.push({
        pos: [sx, yOff - 1.15, 0.2],
        scale: [0.12, 3.6, 0.12],
        rot: [Math.PI / 2, 0, 0],
      });
      for (const sz of [-0.7, 0.95]) {
        skidSpecs.push({
          pos: [sx * 0.78, yOff - 0.84, sz],
          scale: [0.09, 0.7, 0.09],
          rot: [0, 0, sx > 0 ? -0.35 : 0.35],
        });
      }
    }
    this.createInstancedFromSpecs(this.unitCylGeo, darkMetalMat, skidSpecs, this.heliRoot);

    this.heliMainRotor.position.set(0, yOff + 1.28, 0.05);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.35, 8), darkMetalMat);
    this.heliMainRotor.add(hub);
    this.createInstancedFromSpecs(
      this.unitBoxGeo,
      darkMetalMat,
      [0, 1, 2, 3].map((i) => ({
        pos: [0, 0.14, 0],
        scale: [0.24, 0.04, 3.9],
        rot: [0, (i * Math.PI) / 2, 0],
      })),
      this.heliMainRotor,
    );

    const rotorBlur = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 3.85, 24),
      new THREE.MeshBasicMaterial({
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0.18,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    rotorBlur.rotation.x = -Math.PI / 2;
    rotorBlur.position.y = 0.15;
    this.heliMainRotor.add(rotorBlur);
    this.heliRoot.add(this.heliMainRotor);

    this.heliTailRotor.position.set(0.22, yOff + 0.9, -5.12);
    this.createInstancedFromSpecs(
      this.unitBoxGeo,
      darkMetalMat,
      [0, 1].map((i) => ({
        pos: [0, 0, 0],
        scale: [0.04, 1.15, 0.14],
        rot: [(i * Math.PI) / 2, 0, 0],
      })),
      this.heliTailRotor,
    );
    this.heliRoot.add(this.heliTailRotor);

    // Batched Nav Beacons + Searchlight Lamp Housing (4 spheres -> 1 InstancedMesh, saving 3 draw calls!)
    const beaconBatchMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.heliBeaconsMesh = this.createInstancedFromSpecs(
      this.unitSphereGeo,
      beaconBatchMat,
      [
        { pos: [0.95, yOff + 0.1, 0.4], scale: [0.3, 0.3, 0.3], color: 0xff2e2e }, // 0: port red
        { pos: [-0.95, yOff + 0.1, 0.4], scale: [0.3, 0.3, 0.3], color: 0x22ff66 }, // 1: starboard green
        { pos: [0, yOff + 1.32, -5.18], scale: [0.28, 0.28, 0.28], color: 0xffffff }, // 2: tail strobe
        { pos: [0, yOff - 0.58, 1.85], scale: [0.42, 0.42, 0.42], color: 0xfff8cc }, // 3: searchlight bulb
      ],
      this.heliRoot,
    );

    this.heliSearchlightPivot.position.set(0, yOff - 0.58, 1.85);
    const beamGeo = new THREE.ConeGeometry(4.4, 13.5, 24, 1, true);
    beamGeo.translate(0, -6.75, 0);
    const beamMat = new THREE.MeshBasicMaterial({
      map: coneTex,
      color: 0xfff4bd,
      transparent: true,
      opacity: 0.46,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beamMesh = new THREE.Mesh(beamGeo, beamMat);
    this.heliSearchlightPivot.add(beamMesh);
    this.heliRoot.add(this.heliSearchlightPivot);

    const groundSpot = new THREE.Mesh(
      new THREE.CircleGeometry(4.8, 28),
      new THREE.MeshBasicMaterial({
        map: this.softGlowTex,
        color: 0xfff3b8,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    groundSpot.rotation.x = -Math.PI / 2;
    groundSpot.position.set(RESCUE_LANDING.padX, 0.12, RESCUE_LANDING.padZ);
    groundSpot.visible = false;
    groundSpot.renderOrder = 4;
    this.root.add(groundSpot);

    const boardingRingMat = new THREE.ShaderMaterial({
      vertexShader: FLARE_BEACON_RING_VERT,
      fragmentShader: BOARDING_RING_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uLanded: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const boardingRing = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 5.6), boardingRingMat);
    boardingRing.rotation.x = -Math.PI / 2;
    boardingRing.position.set(RESCUE_LANDING.padX, 0.14, RESCUE_LANDING.padZ);
    boardingRing.visible = false;
    boardingRing.renderOrder = 5;
    this.root.add(boardingRing);

    this.heliRoot.visible = false;
    this.heliRoot.position.copy(HELI_START);
    this.root.add(this.heliRoot);

    return { groundSpot, boardingRing, boardingRingMat };
  }

  private spawnEmber(burst = false, fromChimney = false, windX = 0, windZ = 0): void {
    for (let i = 0; i < EMBER_POOL_SIZE; i++) {
      const p = this.emberPool[i];
      if (p.life <= 0) {
        p.maxLife = burst ? 0.85 + Math.random() * 0.75 : 1.05 + Math.random() * 0.95;
        p.life = p.maxLife;
        p.inFurnaceSpace = !fromChimney;
        if (fromChimney) {
          p.x = BUNKER_BOUNDS.furnaceX + (Math.random() - 0.5) * 0.28;
          p.y = 5.72;
          p.z = BUNKER_BOUNDS.furnaceZ + (Math.random() - 0.5) * 0.28;
          p.vx = windX * 0.42 + (Math.random() - 0.5) * 0.45;
          p.vy = 1.4 + Math.random() * 1.1;
          p.vz = windZ * 0.42 + (Math.random() - 0.5) * 0.45;
        } else {
          p.x = BUNKER_BOUNDS.furnaceX + (Math.random() - 0.5) * 0.75;
          p.y = 0.72 + Math.random() * 0.48;
          p.z = BUNKER_BOUNDS.furnaceZ + 0.52 + Math.random() * 0.38;
          p.vx = (Math.random() - 0.5) * (burst ? 1.9 : 0.48);
          p.vy = (burst ? 2.8 : 1.25) + Math.random() * (burst ? 2.4 : 0.95);
          p.vz = (Math.random() - 0.3) * (burst ? 1.5 : 0.48);
        }
        p.baseScale = (burst ? 0.95 : 0.72) + Math.random() * 0.65;
        const hot = Math.random();
        if (hot > 0.62) {
          p.r = 1.0;
          p.g = 0.84;
          p.b = 0.32;
        } else if (hot > 0.25) {
          p.r = 1.0;
          p.g = 0.56;
          p.b = 0.14;
        } else {
          p.r = 1.0;
          p.g = 0.34;
          p.b = 0.08;
        }
        return;
      }
    }
  }

  private spawnPuff(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    startScale: number,
    growScale: number,
    maxLife: number,
    maxOpacity: number,
    colorHex: number,
    cutawayDamp = false,
  ): void {
    for (let i = 0; i < PUFF_POOL_SIZE; i++) {
      const p = this.puffPool[i];
      if (p.life <= 0) {
        p.x = x;
        p.y = y;
        p.z = z;
        p.vx = vx;
        p.vy = vy;
        p.vz = vz;
        p.life = maxLife;
        p.maxLife = maxLife;
        p.startScale = startScale;
        p.growScale = growScale;
        p.maxOpacity = maxOpacity;
        p.cutawayDamp = cutawayDamp;
        this.tmpColor.setHex(colorHex);
        p.r = this.tmpColor.r;
        p.g = this.tmpColor.g;
        p.b = this.tmpColor.b;
        return;
      }
    }
  }

  private spawnBurst(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    count: number,
    speed: number,
    gravity = 9.5,
  ): void {
    this.tmpColor.setHex(colorHex);
    const cr = this.tmpColor.r;
    const cg = this.tmpColor.g;
    const cb = this.tmpColor.b;

    for (let n = 0; n < count; n++) {
      const idx = this.burstCursor;
      this.burstCursor = (this.burstCursor + 1) % BURST_POOL_SIZE;
      const b = this.burstPool[idx];
      b.x = x + (Math.random() - 0.5) * 0.45;
      b.y = y + (Math.random() - 0.5) * 0.35;
      b.z = z + (Math.random() - 0.5) * 0.45;
      b.rx = Math.random() * Math.PI;
      b.ry = Math.random() * Math.PI;
      b.baseScale = 0.65 + Math.random() * 0.9;
      const angle = Math.random() * Math.PI * 2;
      const horiz = (0.35 + Math.random() * 0.65) * speed;
      b.vx = Math.cos(angle) * horiz;
      b.vy = (0.45 + Math.random() * 0.75) * speed;
      b.vz = Math.sin(angle) * horiz;
      b.maxLife = 0.95;
      b.life = 0.55 + Math.random() * 0.4;
      b.gravity = gravity;
      b.rotSpeed = (Math.random() - 0.5) * 14;
      b.r = cr;
      b.g = cg;
      b.b = cb;
      this.burstMesh.setColorAt(idx, this.tmpColor);
    }
    if (this.burstMesh.instanceColor) this.burstMesh.instanceColor.needsUpdate = true;
  }

  private spawnPulseRing(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    maxScale: number,
    rotY = 0,
    vertical = false,
  ): void {
    const idx = this.pulseRingCursor;
    this.pulseRingCursor = (this.pulseRingCursor + 1) % PULSE_RING_POOL_SIZE;
    const r = this.pulseRingPool[idx];
    r.x = x;
    r.y = y;
    r.z = z;
    r.rotY = rotY;
    r.vertical = vertical;
    r.maxLife = 0.65;
    r.life = 0.65;
    r.maxScale = maxScale;
    this.tmpColor.setHex(colorHex);
    r.r = this.tmpColor.r;
    r.g = this.tmpColor.g;
    r.b = this.tmpColor.b;
  }

  consumeEvents(events: GameEvent[], state: GameStateSnapshot): void {
    for (const ev of events) {
      if (ev.type === 'stoke') {
        this.stokeMeltPulse = 1.0;
        for (let i = 0; i < 16; i++) {
          this.spawnEmber(true, false);
        }
        for (let i = 0; i < 12; i++) {
          this.spawnChimneySpark(
            state.weather.windX,
            state.weather.windZ,
            true,
            state.facilities.furnace,
            1.0,
          );
        }
        if (state.facilities.furnace === 4) {
          for (const hornSide of [-1, 1]) {
            this.spawnPuff(
              BUNKER_BOUNDS.furnaceX + hornSide * 1.14,
              2.92,
              BUNKER_BOUNDS.furnaceZ - 0.06,
              hornSide * 0.65 + (Math.random() - 0.5) * 0.25,
              1.65,
              (Math.random() - 0.5) * 0.25,
              0.3,
              0.95,
              1.2,
              0.46,
              0xf1f5f9,
              false,
            );
          }
        }
        this.spawnPulseRing(
          BUNKER_BOUNDS.furnaceX,
          0.18,
          BUNKER_BOUNDS.furnaceZ,
          0xff9436,
          4.2,
        );
      } else if (ev.type === 'hammer') {
        const rig = ev.targetId ? this.windows.get(ev.targetId) : undefined;
        if (rig) {
          rig.repairMeltPulse = 1.0;
        }
        const wx = rig ? rig.x : (ev.x ?? 0);
        const wz = rig ? rig.z : (ev.z ?? 0);
        const rotY = rig ? rig.root.rotation.y : 0;
        this.spawnBurst(wx, 1.65, wz, 0xd49b5a, 14, 3.2, 8.5);
        this.spawnPulseRing(wx, 1.65, wz, 0xfbbf24, 2.2, rotY, true);
      } else if (ev.type === 'window_crack') {
        const rig = ev.targetId ? this.windows.get(ev.targetId) : undefined;
        if (rig) {
          this.spawnBurst(
            rig.x + rig.inwardX * 0.25,
            1.65,
            rig.z + rig.inwardZ * 0.25,
            0x7dd3fc,
            16,
            3.6,
            7.5,
          );
          this.spawnPulseRing(rig.x, 1.65, rig.z, 0x38bdf8, 2.5, rig.root.rotation.y, true);
        }
      } else if (ev.type === 'deposit') {
        this.spawnBurst(
          BUNKER_BOUNDS.stockpileX,
          0.95,
          BUNKER_BOUNDS.stockpileZ,
          0xfde047,
          8,
          2.1,
          4.0,
        );
      } else if (ev.type === 'upgrade') {
        const fac: FacilityKey | undefined = ev.facility;
        if (fac === 'furnace') {
          this.furnacePopTimer = 0.5;
          this.stokeMeltPulse = Math.max(this.stokeMeltPulse, 0.85);
          for (let i = 0; i < 14; i++) {
            this.spawnChimneySpark(
              state.weather.windX,
              state.weather.windZ,
              true,
              state.facilities.furnace,
              1.0,
            );
          }
          this.spawnBurst(
            BUNKER_BOUNDS.furnaceX,
            1.4,
            BUNKER_BOUNDS.furnaceZ,
            0xffb833,
            22,
            4.2,
            6.0,
          );
          this.spawnPulseRing(BUNKER_BOUNDS.furnaceX, 0.2, BUNKER_BOUNDS.furnaceZ, 0xfbbf24, 5.2);
        } else if (fac === 'beds') {
          this.bedsPopTimer = 0.5;
          this.spawnBurst(-2.7, 1.0, -2.0, 0xfde047, 12, 3.2, 5.5);
          this.spawnBurst(2.7, 1.0, -2.0, 0xfde047, 12, 3.2, 5.5);
          this.spawnPulseRing(-2.7, 0.2, -2.0, 0xfde047, 3.4);
          this.spawnPulseRing(2.7, 0.2, -2.0, 0xfde047, 3.4);
        } else if (fac === 'walls') {
          this.wallPopTimer = 0.5;
          this.spawnBurst(0, 2.2, BUNKER_BOUNDS.minZ, 0xfbbf24, 18, 4.0, 5.0);
          this.spawnPulseRing(0, 0.25, 0, 0xfbbf24, 9.2);
        }
      } else if (ev.type === 'brazier_built') {
        const bx = ev.x ?? 0;
        const bz = ev.z ?? 0;
        for (let i = 0; i < BRAZIER_BLUEPRINTS.length; i++) {
          if (BRAZIER_BLUEPRINTS[i].id === ev.targetId) {
            this.brazierPopTimers[i] = 0.5;
            this.brazierStructureDirty = true;
            break;
          }
        }
        this.spawnBurst(bx, 1.4, bz, 0xff9436, 18, 3.8, 6.2);
        this.spawnPulseRing(bx, 0.2, bz, 0xff9436, 5.2);
      } else if (ev.type === 'brazier_stoked') {
        const bx = ev.x ?? 0;
        const bz = ev.z ?? 0;
        this.spawnBurst(bx, 2.75, bz, 0xffb833, 12, 3.0, 5.5);
        this.spawnPulseRing(bx, 2.55, bz, 0xff8c2b, 3.4);
        for (let i = 0; i < 8; i++) {
          this.spawnBrazierSpark(bx, bz, state.weather.windX, state.weather.windZ, true);
        }
      } else if (ev.type === 'radio_tower_built') {
        this.radioPopTimer = 0.55;
        this.spawnBurst(1.85, 5.2, -3.35, 0x38bdf8, 20, 4.2, 5.0);
        this.spawnPulseRing(1.85, 6.6, -3.35, 0x38bdf8, 12.0);
      } else if (ev.type === 'radio_pulse') {
        this.spawnPulseRing(1.85, 6.6, -3.35, 0x38bdf8, 13.5);
      } else if (ev.type === 'flare_launched') {
        const lx = ev.x ?? FLARE_SPEC.launchX;
        const lz = ev.z ?? FLARE_SPEC.launchZ;
        const ly = FLARE_SPEC.launchY;
        this.spawnBurst(lx, ly + 0.3, lz, 0xff2244, 24, 5.2, 4.5);
        this.spawnPulseRing(lx, ly + 0.15, lz, 0xff2244, 9.5);
        for (let k = 0; k < 10; k++) {
          this.spawnFlareTrail(
            lx + (Math.random() - 0.5) * 0.35,
            ly + Math.random() * 0.6,
            lz + (Math.random() - 0.5) * 0.35,
            (Math.random() - 0.5) * 1.4,
            1.4 + Math.random() * 2.0,
            (Math.random() - 0.5) * 1.4,
            0.55,
            1.6,
            1.1 + Math.random() * 0.5,
            0.9,
            k % 2 === 0 ? 0xff2442 : 0xff8c42,
          );
        }
      } else if (ev.type === 'boarding_cheer') {
        const bx = ev.x ?? state.boarding?.padX ?? RESCUE_LANDING.padX;
        const bz = ev.z ?? state.boarding?.padZ ?? RESCUE_LANDING.padZ;
        this.spawnBurst(bx, 1.15, bz, 0xfacc15, 16, 4.2, 5.2);
        this.spawnPulseRing(bx, 0.2, bz, 0x4ade80, 5.2);
      } else if (ev.type === 'sled_built') {
        const sx = ev.x ?? state.sled?.x ?? 0;
        const sz = ev.z ?? state.sled?.z ?? 4.8;
        this.spawnBurst(sx, 0.7, sz, 0xfbbf24, 14, 3.2, 6.5);
        this.spawnPulseRing(sx, 0.16, sz, 0xfbbf24, 3.6);
      }
    }
  }

  private resetTransientPools(): void {
    this.dummy.position.set(0, -100, 0);
    this.dummy.scale.set(0, 0, 0);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.updateMatrix();

    for (let i = 0; i < EMBER_POOL_SIZE; i++) {
      this.emberPool[i].life = 0;
      this.emberOpacityAttr.setX(i, 0);
      this.emberMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.emberMesh.visible = false;
    this.emberMesh.instanceMatrix.needsUpdate = true;
    this.emberOpacityAttr.needsUpdate = true;

    for (let i = 0; i < PUFF_POOL_SIZE; i++) {
      this.puffPool[i].life = 0;
      this.puffOpacityAttr.setX(i, 0);
      this.puffMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.puffMesh.visible = false;
    this.puffMesh.instanceMatrix.needsUpdate = true;
    this.puffOpacityAttr.needsUpdate = true;

    for (let i = 0; i < BURST_POOL_SIZE; i++) {
      this.burstPool[i].life = 0;
      this.burstMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.burstMesh.visible = false;
    this.burstMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < PULSE_RING_POOL_SIZE; i++) {
      this.pulseRingPool[i].life = 0;
      this.pulseRingOpacityAttr.setX(i, 0);
      this.pulseRingMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.pulseRingMesh.visible = false;
    this.pulseRingMesh.instanceMatrix.needsUpdate = true;
    this.pulseRingOpacityAttr.needsUpdate = true;

    for (let i = 0; i < CHIMNEY_SPARK_POOL_SIZE; i++) {
      this.chimneySparkPool[i].life = 0;
      this.chimneySparkOpacityAttr.setX(i, 0);
      this.chimneySparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.chimneySparkMesh.visible = false;
    this.chimneySparkMesh.instanceMatrix.needsUpdate = true;
    this.chimneySparkOpacityAttr.needsUpdate = true;
    this.chimneySparkCursor = 0;
    this.chimneySparkEmitTimer = 0;
    this.chimneySparksActive = 0;

    for (let i = 0; i < EAVES_MIST_POOL_SIZE; i++) {
      this.eavesMistOpacityAttr.setX(i, 0);
      this.eavesMistMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.eavesMistMesh.visible = false;
    this.eavesMistMesh.instanceMatrix.needsUpdate = true;
    this.eavesMistOpacityAttr.needsUpdate = true;
    this.eavesMistFade = 0;
    this.chimneyShimmerFade = 0;
    this.porchHaloFade = 0;
    this.eavesMistActive = false;

    for (let i = 0; i < EAVE_DRIP_POOL_SIZE; i++) {
      this.eaveDripPool[i].active = false;
    }
    for (let i = 0; i < EAVE_SPLASH_POOL_SIZE; i++) {
      this.eaveSplashPool[i].active = false;
    }
    for (let i = 0; i < EAVE_MELT_INSTANCE_COUNT; i++) {
      this.eaveDripParamsAttr.setXYZW(i, i < EAVE_DRIP_POOL_SIZE ? 0 : 1, 0, 0, 0);
      this.eaveDripMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.eaveDripMesh.visible = false;
    this.eaveDripMesh.instanceMatrix.needsUpdate = true;
    this.eaveDripParamsAttr.needsUpdate = true;
    this.eaveDripSpawnTimer = 0.02;
    this.eaveDripAnchorCursor = 0;
    this.eaveSplashCursor = 0;
    this.activeEaveDrips = 0;
    this.activeEaveSplashes = 0;
    this.eaveCutawayHidden = false;

    this.roofSnowThickness = 0.52;
    this.roofMeltRadius = 1.65;
    this.roofMeltIntensity = 0.65;
    this.roofMeltInitialized = false;
    this.lastAppliedRoofThickness = -1;
    this.lastAppliedRoofMeltRadius = -1;
    this.lastAppliedRoofMeltIntensity = -1;
    this.roofSnowUniforms.uMeltRadius.value = this.roofMeltRadius;
    this.roofSnowUniforms.uMeltIntensity.value = this.roofMeltIntensity;
    this.roofSnowUniforms.uSnowThickness.value = this.roofSnowThickness;
    this.roofSnowUniforms.uFurnaceTier.value = 1.0;
    this.roofSnowUniforms.uCutawayOpacity.value = 1.0;
    this.roofSnowUniforms.uStokeFlare.value = 0.0;
    this.roofSnowUniforms.uStormIntensity.value = 0.35;
    this.roofSnowUniforms.uThermalVision.value = this.thermalVisionBlend;
    this.interiorThermalUniforms.uThermalVision.value = this.thermalVisionBlend;
    for (let i = 0; i < 3; i++) {
      this.interiorThermalUniforms.uThermalWindows.value[i].z = 0.0;
    }
    this.applyRoofSnowGeometry();

    for (let i = 0; i < BRAZIER_SPARK_POOL_SIZE; i++) {
      this.brazierSparkPool[i].life = 0;
      this.brazierSparkOpacityAttr.setX(i, 0);
      this.brazierSparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.brazierSparkMesh.visible = false;
    this.brazierSparkMesh.instanceMatrix.needsUpdate = true;
    this.brazierSparkOpacityAttr.needsUpdate = true;
    this.brazierSparkCursor = 0;
    this.brazierSparkEmitTimer = 0;
    this.brazierSparkSiteCursor = 0;

    for (let i = 0; i < FLARE_TRAIL_POOL_SIZE; i++) {
      this.flareTrailPool[i].life = 0;
      this.flareTrailOpacityAttr.setX(i, 0);
      this.flareTrailMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.flareTrailMesh.visible = false;
    this.flareTrailMesh.instanceMatrix.needsUpdate = true;
    this.flareTrailOpacityAttr.needsUpdate = true;
    this.flareLight.intensity = 0;
    this.flareProjectileGroup.visible = false;
    this.flareLauncherRoot.visible = false;
    this.flareReadyRingMesh.visible = false;
    this.flareHitbox.visible = false;
    this.heliRotorWashTimer = 0;
    this.smoothedInsideTempC = 14;
    this.livedInSolidMesh.count = 0;
    this.livedInSolidMesh.visible = false;
    this.livedInGlowMesh.count = 0;
    this.livedInGlowMesh.visible = false;
  }

  private spawnFlareTrail(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    startScale: number,
    growScale: number,
    maxLife: number,
    maxOpacity: number,
    colorHex: number,
  ): void {
    const idx = this.flareTrailCursor;
    this.flareTrailCursor = (this.flareTrailCursor + 1) % FLARE_TRAIL_POOL_SIZE;
    const p = this.flareTrailPool[idx];
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = maxLife;
    p.maxLife = maxLife;
    p.startScale = startScale;
    p.growScale = growScale;
    p.maxOpacity = maxOpacity;
    this.tmpColor.setHex(colorHex);
    p.r = this.tmpColor.r;
    p.g = this.tmpColor.g;
    p.b = this.tmpColor.b;
  }

  private updateSignalFlare(state: GameStateSnapshot, dt: number): void {
    const fl = state.flare;
    const unlocked = Boolean(fl?.unlocked);
    const launched = Boolean(fl?.launched);
    const showLauncher = unlocked || launched;

    const roofVisible = this.cutawayAlpha < 0.45;
    this.flareLauncherRoot.visible = showLauncher && roofVisible;
    const readyToFire = unlocked && !launched && state.mode === 'playing' && roofVisible;
    this.flareReadyRingMesh.visible = readyToFire;
    this.flareHitbox.visible = readyToFire;

    if (readyToFire) {
      this.flareReadyRingMat.uniforms.uTime.value = this.time;
    }

    const glow = launched && fl ? Math.max(0, fl.glowIntensity) : 0;
    const showProjectile = launched && glow > 0.015;
    this.flareProjectileGroup.visible = showProjectile;

    if (showProjectile && fl) {
      const fx = fl.x;
      const fy = fl.y;
      const fz = fl.z;
      this.flareProjectileGroup.position.set(fx, fy, fz);

      const pulse = 0.9 + 0.14 * Math.sin(this.time * 22.0);
      this.flareCoreMesh.scale.setScalar((0.58 + glow * 0.34) * pulse);
      this.flareHaloMat.uniforms.uTime.value = this.time;
      this.flareHaloMat.uniforms.uGlow.value = 0.65 + glow * 1.25;
      this.flareHaloMat.uniforms.uSize.value = (3.4 + glow * 2.8) * pulse;

      // Crimson PointLight casts dramatic red-scarlet glow across snow roof & snowfield
      this.flareLight.position.set(fx, Math.min(fy, 16.5), fz);
      this.flareLight.intensity = glow * (16.5 + Math.sin(this.time * 19.0) * 2.0);

      // Continuously emit fiery crimson/orange trail particles & smoke puffs
      this.flareTrailEmitTimer -= dt;
      if (this.flareTrailEmitTimer <= 0) {
        this.flareTrailEmitTimer = fl.altitude < 0.96 ? 0.022 : 0.065;
        const hot = Math.random() > 0.3;
        this.spawnFlareTrail(
          fx + (Math.random() - 0.5) * 0.24,
          fy - 0.12,
          fz + (Math.random() - 0.5) * 0.24,
          state.weather.windX * 0.36 + (Math.random() - 0.5) * 0.42,
          fl.altitude < 0.96 ? -0.7 - Math.random() * 0.55 : -0.35 + (Math.random() - 0.5) * 0.35,
          state.weather.windZ * 0.36 + (Math.random() - 0.5) * 0.42,
          hot ? 0.62 : 0.95,
          hot ? 1.45 : 2.5,
          hot ? 1.3 + Math.random() * 0.45 : 2.1 + Math.random() * 0.65,
          hot ? 0.95 * glow : 0.62 * glow,
          hot ? 0xff223d : 0xff6b3d,
        );
      }
    } else {
      this.flareLight.intensity = 0;
    }

    // Update pooled fiery flare trail particles (0 draw calls when none alive!)
    let anyTrail = false;
    let trailDirty = false;
    for (let i = 0; i < FLARE_TRAIL_POOL_SIZE; i++) {
      const p = this.flareTrailPool[i];
      if (p.life > 0) {
        trailDirty = true;
        p.life -= dt;
        if (p.life <= 0) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.flareTrailMesh.setMatrixAt(i, this.dummy.matrix);
          this.flareTrailOpacityAttr.setX(i, 0);
        } else {
          anyTrail = true;
          const prog = 1 - p.life / p.maxLife;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          const sc = p.startScale + prog * p.growScale;
          this.dummy.position.set(p.x, p.y, p.z);
          this.dummy.scale.set(sc, sc, sc);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.flareTrailMesh.setMatrixAt(i, this.dummy.matrix);
          this.flareTrailOpacityAttr.setX(i, Math.sin(prog * Math.PI) * p.maxOpacity);
          this.flareTrailColorAttr.setXYZ(i, p.r, p.g, p.b);
        }
      }
    }
    this.flareTrailMesh.visible = anyTrail;
    if (trailDirty) {
      this.flareTrailMesh.instanceMatrix.needsUpdate = true;
      this.flareTrailOpacityAttr.needsUpdate = true;
      this.flareTrailColorAttr.needsUpdate = true;
    }
  }

  update(state: GameStateSnapshot, dt: number, reducedMotion?: boolean): void {
    if (reducedMotion !== undefined) {
      this.vaneReducedMotion = Boolean(reducedMotion);
    }
    const safeDt = Math.min(dt, 0.1);
    this.time += safeDt;

    if (this.lastStateElapsed > 0.5 && state.elapsedRealSec < 0.25) {
      this.resetTransientPools();
    }
    this.lastStateElapsed = state.elapsedRealSec;

    if (this.stokeMeltPulse > 0) {
      this.stokeMeltPulse = Math.max(0, this.stokeMeltPulse - safeDt * 0.28);
    }

    this.updateCutaway(state.cutawayTarget, safeDt);
    this.updateRoofMelt(state, safeDt);
    this.updateInteriorThermal(state);
    this.updatePorchWarmGlowAndLanterns(state, safeDt);
    this.updateEavesThermalMist(state, safeDt);
    this.updateEaveIcicles(state.weather.outsideTempC, safeDt);
    this.updateWindVane(state, safeDt);
    this.updateFacilityLevels(state, safeDt);
    this.updateFurnace(state, safeDt);
    this.updateEaveMeltDrips(state, safeDt);
    this.updateKitchen(state, safeDt);
    this.updateLivedInDetails(state, safeDt);
    this.updateWindows(state, safeDt);
    this.updateStockpile(state, safeDt);
    this.updateBraziers(state, safeDt);
    this.updateRadioTower(state, safeDt);
    this.updateSignalFlare(state, safeDt);
    this.updateChimneySparks(state, safeDt);
    this.updateBrazierSparks(state, safeDt);
    this.updateVfxPools(safeDt);
    this.updateRescueHelicopter(state, safeDt);
  }

  private updateCutaway(target: number, dt: number): void {
    const clampedTarget = Math.max(0, Math.min(1, target));
    const lerpFactor = 1 - Math.exp(-5.5 * dt);
    this.cutawayAlpha += (clampedTarget - this.cutawayAlpha) * lerpFactor;
    if (Math.abs(this.cutawayAlpha - clampedTarget) < 0.002) {
      this.cutawayAlpha = clampedTarget;
    }

    this.cutawayGroup.visible = this.cutawayAlpha < 0.94;
    this.cutawayGroup.position.y = this.cutawayAlpha * 1.1;

    const fade = 1 - this.cutawayAlpha;
    const isTranslucent = this.cutawayAlpha > 0.015;
    for (const entry of this.cutawayMaterials) {
      const targetOpacity = entry.baseOpacity * (0.06 + 0.94 * fade);
      entry.mat.opacity = targetOpacity;
      entry.mat.transparent = isTranslucent || entry.baseOpacity < 1;
      entry.mat.depthWrite = !isTranslucent && entry.baseOpacity >= 1;
    }

    // Drive roof snow-melt shader cutaway fade directly via uCutawayOpacity (zero double-multiplication)
    this.roofSnowUniforms.uCutawayOpacity.value = 0.06 + 0.94 * fade;
    this.roofSnowMat.transparent = isTranslucent;
    this.roofSnowMat.depthWrite = !isTranslucent;
  }

  private applyRoofSnowGeometry(): void {
    const { roofWidth, slopeLen, slopeAngle, midY, midZ } = this.roofGeometryParams;
    const thickness = this.roofSnowThickness;
    const meltRadius = this.roofMeltRadius;
    const meltIntensity = this.roofMeltIntensity;
    const cosA = Math.cos(slopeAngle);
    const sinA = Math.sin(slopeAngle);

    // Physically thicken roof snow cap with blizzard accumulation while keeping ridge peak seam watertight
    const slabH = 0.20 + thickness * 0.20;
    const normalOff = 0.08 + slabH * 0.5;
    const slabLen = slopeLen + 0.34;
    const slabW = roofWidth + 0.14;

    for (let sIdx = 0; sIdx < 2; sIdx++) {
      const sign = sIdx === 0 ? -1 : 1;
      this.dummy.position.set(0, midY + cosA * normalOff, sign * (midZ + sinA * normalOff));
      this.dummy.scale.set(slabW, slabH, slabLen);
      this.dummy.rotation.set(sign * slopeAngle, 0, 0);
      this.dummy.updateMatrix();
      this.roofSnowMesh.setMatrixAt(sIdx, this.dummy.matrix);
    }

    // Chimney collar snow cap melts away cleanly when furnace is burning hot
    const collarSnow = Math.max(0, 1 - meltIntensity * 2.25);
    if (collarSnow <= 0.02) {
      this.dummy.position.set(0, -100, 0);
      this.dummy.scale.set(0, 0, 0);
      this.dummy.rotation.set(0, 0, 0);
    } else {
      const chH = (0.10 + thickness * 0.10) * collarSnow;
      const chW = 1.02 * (0.72 + 0.28 * collarSnow);
      this.dummy.position.set(BUNKER_BOUNDS.furnaceX, 5.01 + chH * 0.25, BUNKER_BOUNDS.furnaceZ);
      this.dummy.scale.set(chW, chH, chW);
      this.dummy.rotation.set(0, 0, 0);
    }
    this.dummy.updateMatrix();
    this.roofSnowMesh.setMatrixAt(2, this.dummy.matrix);
    this.roofSnowMesh.instanceMatrix.needsUpdate = true;

    // Dynamically thicken cold eave drifts & shrink/sink ridge blobs inside active chimney/ridge melt zone
    const thickY = 0.72 + thickness * 0.54;
    const thickXZ = 0.90 + thickness * 0.20;
    const meltActive = Math.max(0, Math.min(1, (meltIntensity - 0.02) / 0.2));
    const ridgeHalfLen = Math.min(4.35, Math.max(0, (meltRadius - 0.55) * 1.28));

    for (let i = 0; i < this.roofDriftBaseSpecs.length; i++) {
      const sp = this.roofDriftBaseSpecs[i];
      const dx = sp.pos[0] - BUNKER_BOUNDS.furnaceX;
      const dz = sp.pos[2] - BUNKER_BOUNDS.furnaceZ;
      const distC = Math.hypot(dx, dz);

      let keepFactor = 1.0;
      if (sp.isRidge && meltActive > 0.01) {
        const radialClear = Math.max(0, Math.min(1, (distC - (meltRadius + 0.15)) / 0.95));
        const ridgeClear =
          meltRadius > 0.55
            ? Math.max(0, Math.min(1, (Math.abs(dx) - (ridgeHalfLen + 0.15)) / 0.95))
            : 1.0;
        keepFactor = 1.0 - (1.0 - Math.min(radialClear, ridgeClear)) * meltActive;
      } else if (!sp.isRidge && meltActive > 0.01) {
        // Subtle inward melt trim if Lv4 heat ever reaches close to north center eave
        const eaveTrim = Math.max(0, Math.min(1, (distC - (meltRadius - 0.4)) / 1.1));
        keepFactor = 0.52 + 0.48 * (1.0 - (1.0 - eaveTrim) * meltActive);
      }

      if (keepFactor <= 0.03) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.rotation.set(0, 0, 0);
      } else {
        const sx = sp.scale[0] * thickXZ * (0.45 + 0.55 * keepFactor);
        const sy = sp.scale[1] * thickY * keepFactor;
        const sz = sp.scale[2] * thickXZ * (0.45 + 0.55 * keepFactor);
        const sinkY = sp.isRidge ? (1 - keepFactor) * 0.18 : 0;
        const liftY = (thickY - 1.0) * sp.scale[1] * 0.25;
        this.dummy.position.set(sp.pos[0], sp.pos[1] + liftY - sinkY, sp.pos[2]);
        this.dummy.scale.set(sx, sy, sz);
        this.dummy.rotation.set(0, 0, 0);
      }
      this.dummy.updateMatrix();
      this.roofDriftsMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.roofDriftsMesh.instanceMatrix.needsUpdate = true;

    this.lastAppliedRoofThickness = thickness;
    this.lastAppliedRoofMeltRadius = meltRadius;
    this.lastAppliedRoofMeltIntensity = meltIntensity;
  }

  private updateRoofMelt(state: GameStateSnapshot, dt: number): void {
    const coldNorm = Math.max(0, Math.min(1, (-state.weather.outsideTempC - 25) / 75));
    const stormNorm = Math.max(0, Math.min(1, state.weather.stormIntensity));
    const surgeBoost = state.weather.surgeActive ? 0.1 : 0;
    const targetThickness = Math.max(
      0.35,
      Math.min(1.0, 0.38 + stormNorm * 0.34 + coldNorm * 0.28 + surgeBoost),
    );

    const furnaceLevel = state.facilities.furnace;
    const fuelAlive = state.furnace.fuel > 0.2 ? Math.min(1, state.furnace.fuel / 12) : 0;
    const heatOut = Math.max(0, Math.min(1.4, state.furnace.heatOutput));
    const flare = Math.max(0, Math.min(1.0, state.furnace.stokeFlare));
    const insideNorm = Math.max(0, Math.min(1.15, (state.weather.insideTempC + 10) / 32));
    const tierFactor = (furnaceLevel - 1) / 3;

    const rawIntensity =
      fuelAlive *
      (0.24 +
        heatOut * 0.56 +
        insideNorm * 0.22 +
        tierFactor * 0.24 +
        flare * 0.28 +
        this.stokeMeltPulse * 0.18) *
      (1.08 - targetThickness * 0.18);
    const targetMeltIntensity = Math.max(0, Math.min(1.0, rawIntensity));

    const tierBaseRadius = 1.65 + (furnaceLevel - 1) * 0.78;
    const targetMeltRadius =
      targetMeltIntensity <= 0.02
        ? 0
        : Math.max(
            0.55,
            Math.min(
              4.45,
              tierBaseRadius * (0.52 + 0.54 * heatOut + 0.16 * insideNorm) +
                flare * 0.42 +
                this.stokeMeltPulse * 0.28 -
                (targetThickness - 0.5) * 0.45,
            ),
          );

    if (!this.roofMeltInitialized) {
      this.roofSnowThickness = targetThickness;
      this.roofMeltRadius = targetMeltRadius;
      this.roofMeltIntensity = targetMeltIntensity;
      this.roofMeltInitialized = true;
    } else {
      const lerpRate = 1 - Math.exp(-3.2 * dt);
      this.roofSnowThickness += (targetThickness - this.roofSnowThickness) * lerpRate;
      this.roofMeltRadius += (targetMeltRadius - this.roofMeltRadius) * lerpRate;
      this.roofMeltIntensity += (targetMeltIntensity - this.roofMeltIntensity) * lerpRate;
    }

    this.roofSnowUniforms.uTime.value = this.time;
    this.roofSnowUniforms.uMeltRadius.value = this.roofMeltRadius;
    this.roofSnowUniforms.uMeltIntensity.value = this.roofMeltIntensity;
    this.roofSnowUniforms.uSnowThickness.value = this.roofSnowThickness;
    this.roofSnowUniforms.uFurnaceTier.value = furnaceLevel;
    this.roofSnowUniforms.uStokeFlare.value = Math.max(flare, this.stokeMeltPulse * 0.65);
    this.roofSnowUniforms.uStormIntensity.value = stormNorm;
    this.roofSnowUniforms.uThermalVision.value = this.thermalVisionBlend;

    // Tint outer eave/ridge snow drifts to match cool arctic snow-blue storm shading (or thermal cobalt in Thermal Vision)
    const coldTint = Math.max(
      0,
      Math.min(1, ((this.roofSnowThickness - 0.35) / 0.65) * 0.66 + stormNorm * 0.44),
    );
    const driftR = 0.94 - coldTint * 0.20;
    const driftG = 0.97 - coldTint * 0.09;
    const driftB = 1.0 - coldTint * 0.005;
    const tv = this.thermalVisionBlend;
    this.roofDriftSnowMat.color.setRGB(
      driftR + (0.045 - driftR) * tv,
      driftG + (0.095 - driftG) * tv,
      driftB + (0.24 - driftB) * tv,
    );
    this.roofDriftSnowMat.emissive.setRGB(0.055 * tv, 0.115 * tv, 0.29 * tv);
    this.roofDriftSnowMat.emissiveIntensity = tv > 0.001 ? 1.0 : 0.0;

    if (
      Math.abs(this.roofSnowThickness - this.lastAppliedRoofThickness) > 0.002 ||
      Math.abs(this.roofMeltRadius - this.lastAppliedRoofMeltRadius) > 0.005 ||
      Math.abs(this.roofMeltIntensity - this.lastAppliedRoofMeltIntensity) > 0.004
    ) {
      this.applyRoofSnowGeometry();
    }
  }

  private updateInteriorThermal(state: GameStateSnapshot): void {
    const furnaceLevel = state.facilities.furnace;
    const fuelAlive = state.furnace.fuel > 0.2 ? Math.min(1, state.furnace.fuel / 12) : 0;
    const heatOut = Math.max(0, Math.min(1.4, state.furnace.heatOutput));
    const flare = Math.max(0, Math.min(1.0, state.furnace.stokeFlare));
    const interiorHeatRadius = Math.max(
      2.6,
      Math.min(
        7.8,
        3.5 + (furnaceLevel - 1) * 0.95 + heatOut * 2.15 + flare * 0.9,
      ),
    );
    const interiorHeatOutput = Math.max(
      0,
      Math.min(1.45, fuelAlive * (0.18 + heatOut * 0.95) + flare * 0.35),
    );

    this.interiorThermalUniforms.uThermalVision.value = this.thermalVisionBlend;
    this.interiorThermalUniforms.uThermalTime.value = this.time;
    this.interiorThermalUniforms.uThermalFurnace.value.set(
      BUNKER_BOUNDS.furnaceX,
      BUNKER_BOUNDS.furnaceZ,
      interiorHeatRadius,
      interiorHeatOutput,
    );

    const stateWins = state.windows ?? [];
    for (let wi = 0; wi < 3; wi++) {
      const win = stateWins[wi];
      const wbp = WINDOW_BLUEPRINTS[wi];
      const wx = win ? win.x : (wbp?.x ?? 0);
      const wz = win ? win.z : (wbp?.z ?? 0);
      const broken01 = win && win.broken ? 1.0 : 0.0;
      const side = win ? win.side : wbp?.side;
      const sideCode = side === 'east' ? 1.0 : side === 'south_east' ? 2.0 : 0.0;
      this.interiorThermalUniforms.uThermalWindows.value[wi].set(wx, wz, broken01, sideCode);
    }
  }

  private updatePorchWarmGlowAndLanterns(state: GameStateSnapshot, dt: number): void {
    const furnaceTier = state.facilities.furnace;
    const wallsTier = state.facilities.walls;
    const porchTier = Math.max(furnaceTier, wallsTier);
    this.applyPorchLanternTier(porchTier);

    const fuelAlive = state.furnace.fuel > 0.2 ? Math.min(1, state.furnace.fuel / 10) : 0;
    const heat = Math.max(0, Math.min(1.5, state.furnace.heatOutput));
    const flare = Math.max(0, Math.min(1.0, state.furnace.stokeFlare));
    const furnaceTierBonus = (furnaceTier - 1) * 0.26;
    const wallsTierBonus = (wallsTier - 1) * 0.08;

    const targetGlow =
      0.12 +
      fuelAlive * (0.36 + heat * 0.62 + furnaceTierBonus + wallsTierBonus + flare * 0.35);

    if (!this.eaveMeltInitialized) {
      this.porchWarmGlow = targetGlow;
    } else {
      const lerpRate = 1 - Math.exp(-5.5 * dt);
      this.porchWarmGlow += (targetGlow - this.porchWarmGlow) * lerpRate;
    }

    const motionRate = this.vaneReducedMotion ? 0.38 : 1.0;
    this.icicleRefractUniforms.uTime.value += dt * motionRate;
    this.icicleRefractUniforms.uPorchWarmGlow.value = this.porchWarmGlow;
  }

  private updateEaveMeltDrips(state: GameStateSnapshot, dt: number): void {
    const furnaceLevel = state.facilities.furnace;
    const fuelAlive = state.furnace.fuel > 0.2 ? Math.min(1, state.furnace.fuel / 10) : 0;
    const heatOut = Math.max(0, Math.min(1.4, state.furnace.heatOutput));
    const flare = Math.max(0, Math.min(1.0, state.furnace.stokeFlare));
    const insideNorm = Math.max(0, Math.min(1.15, (state.weather.insideTempC + 6) / 28));
    const tierFactor = (furnaceLevel - 1) / 3;
    const roofMelt = Math.max(0, Math.min(1.0, this.roofMeltIntensity));

    const targetMeltRate =
      fuelAlive <= 0.01 || heatOut <= 0.05
        ? 0
        : Math.max(
            0,
            Math.min(
              1.0,
              fuelAlive *
                (roofMelt * 0.45 +
                  heatOut * 0.32 +
                  insideNorm * 0.16 +
                  tierFactor * 0.24 +
                  flare * 0.18),
            ),
          );

    if (!this.eaveMeltInitialized) {
      this.eaveMeltRate = targetMeltRate;
      this.eaveMeltInitialized = true;
    } else {
      const lerpRate = 1 - Math.exp(-4.5 * dt);
      this.eaveMeltRate += (targetMeltRate - this.eaveMeltRate) * lerpRate;
      if (targetMeltRate === 0 && this.eaveMeltRate < 0.004) {
        this.eaveMeltRate = 0;
      }
    }

    const cutawayHidden = this.cutawayAlpha > EAVE_DRIP_CUTAWAY_HIDE_THRESHOLD;
    this.eaveCutawayHidden = cutawayHidden;

    if (cutawayHidden) {
      if (this.eaveDripMesh.visible || this.activeEaveDrips > 0 || this.activeEaveSplashes > 0) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.updateMatrix();
        for (let i = 0; i < EAVE_DRIP_POOL_SIZE; i++) {
          this.eaveDripPool[i].active = false;
        }
        for (let i = 0; i < EAVE_SPLASH_POOL_SIZE; i++) {
          this.eaveSplashPool[i].active = false;
        }
        for (let i = 0; i < EAVE_MELT_INSTANCE_COUNT; i++) {
          this.eaveDripParamsAttr.setXYZW(i, i < EAVE_DRIP_POOL_SIZE ? 0 : 1, 0, 0, 0);
          this.eaveDripMesh.setMatrixAt(i, this.dummy.matrix);
        }
        this.eaveDripMesh.instanceMatrix.needsUpdate = true;
        this.eaveDripParamsAttr.needsUpdate = true;
        this.eaveDripMesh.visible = false;
        this.activeEaveDrips = 0;
        this.activeEaveSplashes = 0;
        this.eaveDripSpawnTimer = 0.02;
      }
      return;
    }

    const dripSpeedScale = this.vaneReducedMotion ? EAVE_DRIP_REDUCED_SPEED_SCALE : 1.0;
    const effDt = dt * dripSpeedScale;
    const splashDt = dt * (this.vaneReducedMotion ? 0.55 : 1.0);
    const cutFade = Math.max(
      0,
      Math.min(1, (EAVE_DRIP_CUTAWAY_HIDE_THRESHOLD - this.cutawayAlpha) / 0.14),
    );

    this.eaveDripMat.uniforms.uTime.value = this.time * dripSpeedScale;

    // Periodic spawning when roof snow is actively melting
    if (this.eaveMeltRate > 0.05 && this.eaveDripAnchors.length > 0) {
      this.eaveDripSpawnTimer -= effDt;
      const baseInterval = 0.34 - this.eaveMeltRate * 0.255; // 0.34s slow -> 0.085s roaring Lv4
      let spawnedThisFrame = 0;
      while (this.eaveDripSpawnTimer <= 0 && spawnedThisFrame < 3) {
        this.eaveDripSpawnTimer += Math.max(0.06, baseInterval * (0.78 + ((this.eaveDripNoiseCounter * 37) % 11) * 0.042));
        this.spawnEaveDrip();
        spawnedThisFrame++;
      }
    }

    const windX = state.weather.windX === 0 && state.weather.windZ === 0 ? -2.2 : state.weather.windX;
    const windZ = state.weather.windX === 0 && state.weather.windZ === 0 ? 1.1 : state.weather.windZ;

    let activeDrips = 0;
    let activeSplashes = 0;

    // Step falling droplets (instances 0 .. EAVE_DRIP_POOL_SIZE - 1)
    for (let i = 0; i < EAVE_DRIP_POOL_SIZE; i++) {
      const d = this.eaveDripPool[i];
      if (!d.active) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.eaveDripMesh.setMatrixAt(i, this.dummy.matrix);
        this.eaveDripParamsAttr.setXYZW(i, 0, 0, 0, 0);
        continue;
      }

      d.vy -= EAVE_DRIP_GRAVITY * effDt;
      d.y += d.vy * effDt;
      d.x += windX * 0.032 * effDt;
      d.z += windZ * 0.032 * effDt;

      if (d.y <= EAVE_DRIP_GROUND_Y) {
        d.active = false;
        this.spawnEaveSplash(d.x, d.z, d.warmMix);
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.eaveDripMesh.setMatrixAt(i, this.dummy.matrix);
        this.eaveDripParamsAttr.setXYZW(i, 0, 0, 0, 0);
        continue;
      }

      activeDrips++;
      const speedNorm = Math.min(1, Math.abs(d.vy) / 7.5);
      const sx = d.baseScale * 1.48 * (1.0 - speedNorm * 0.22);
      const sy = d.baseScale * 1.45 * (1.38 + speedNorm * 2.35);

      this.dummy.position.set(d.x, d.y, d.z);
      this.dummy.scale.set(sx, sy, 1);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.eaveDripMesh.setMatrixAt(i, this.dummy.matrix);

      const opacity = Math.min(1, (0.9 + speedNorm * 0.1) * cutFade);
      this.eaveDripParamsAttr.setXYZW(i, 0, opacity, speedNorm, d.warmMix);
      this.eaveDripColorAttr.setXYZ(i, d.r, d.g, d.b);
    }

    // Step expanding warm splash/steam micro-rings (instances EAVE_DRIP_POOL_SIZE .. EAVE_MELT_INSTANCE_COUNT - 1)
    for (let i = 0; i < EAVE_SPLASH_POOL_SIZE; i++) {
      const slotIdx = EAVE_DRIP_POOL_SIZE + i;
      const sp = this.eaveSplashPool[i];
      if (!sp.active) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.eaveDripMesh.setMatrixAt(slotIdx, this.dummy.matrix);
        this.eaveDripParamsAttr.setXYZW(slotIdx, 1, 0, 0, 0);
        continue;
      }

      sp.age += splashDt;
      if (sp.age >= sp.maxAge) {
        sp.active = false;
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.eaveDripMesh.setMatrixAt(slotIdx, this.dummy.matrix);
        this.eaveDripParamsAttr.setXYZW(slotIdx, 1, 0, 0, 0);
        continue;
      }

      activeSplashes++;
      const prog = Math.max(0, Math.min(1, sp.age / sp.maxAge));
      const scale = sp.maxScale * 1.32 * (0.42 + prog * 0.58);

      this.dummy.position.set(sp.x, EAVE_DRIP_GROUND_Y, sp.z);
      this.dummy.rotation.set(-Math.PI / 2, 0, 0);
      this.dummy.scale.set(scale, scale, 1);
      this.dummy.updateMatrix();
      this.eaveDripMesh.setMatrixAt(slotIdx, this.dummy.matrix);

      const opacity = Math.min(1, (0.88 + sp.warmMix * 0.12) * cutFade);
      this.eaveDripParamsAttr.setXYZW(slotIdx, 1, opacity, prog, sp.warmMix);
      this.eaveDripColorAttr.setXYZ(slotIdx, 1.0, 0.9, 0.72);
    }

    this.activeEaveDrips = activeDrips;
    this.activeEaveSplashes = activeSplashes;

    const anyVisible = activeDrips > 0 || activeSplashes > 0;
    this.eaveDripMesh.visible = anyVisible;
    if (anyVisible) {
      this.eaveDripMesh.instanceMatrix.needsUpdate = true;
      this.eaveDripParamsAttr.needsUpdate = true;
      this.eaveDripColorAttr.needsUpdate = true;
    }
  }

  private spawnEaveDrip(): void {
    let slot: EaveDripParticle | null = null;
    for (let i = 0; i < EAVE_DRIP_POOL_SIZE; i++) {
      if (!this.eaveDripPool[i].active) {
        slot = this.eaveDripPool[i];
        break;
      }
    }
    if (!slot) return;

    this.eaveDripNoiseCounter++;
    const step = 1 + ((this.eaveDripNoiseCounter * 5) % 3);
    this.eaveDripAnchorCursor = (this.eaveDripAnchorCursor + step) % this.eaveDripAnchors.length;
    const anchor = this.eaveDripAnchors[this.eaveDripAnchorCursor];

    const jitterX = ((((this.eaveDripNoiseCounter * 29) % 19) / 18) - 0.5) * 0.22;
    const jitterY = ((((this.eaveDripNoiseCounter * 17) % 13) / 12) - 0.5) * 0.08;
    let spawnY = anchor.y + jitterY;
    if (anchor.frontIcicleIndex >= 0 && this.icicleGrowth > 0.12) {
      const ic = this.eaveIcicleSpecs[anchor.frontIcicleIndex];
      if (ic) {
        const tipY = ic.y - ic.len * this.icicleGrowth * 0.72;
        spawnY = Math.max(2.25, Math.min(spawnY, tipY));
      }
    }

    const warmBoost = Math.min(1.0, this.porchWarmGlow * 0.58);
    const warmMix = Math.max(0, Math.min(1, anchor.warmWeight * warmBoost));

    slot.active = true;
    slot.x = anchor.x + jitterX;
    slot.y = spawnY;
    slot.z = anchor.z;
    slot.vy = -0.35 - ((this.eaveDripNoiseCounter * 11) % 7) * 0.06;
    slot.baseScale = 0.095 + ((this.eaveDripNoiseCounter * 7) % 5) * 0.008;
    slot.warmMix = warmMix;
    slot.r = 0.88 + warmMix * 0.12;
    slot.g = 0.96 - warmMix * 0.06;
    slot.b = 1.0 - warmMix * 0.22;
  }

  private spawnEaveSplash(x: number, z: number, warmMix: number): void {
    const sp = this.eaveSplashPool[this.eaveSplashCursor];
    this.eaveSplashCursor = (this.eaveSplashCursor + 1) % EAVE_SPLASH_POOL_SIZE;
    sp.active = true;
    sp.x = x;
    sp.z = z;
    sp.age = 0;
    sp.maxAge = 0.42 + ((this.eaveDripNoiseCounter * 13) % 5) * 0.04;
    sp.maxScale = 0.48 + warmMix * 0.24 + this.eaveMeltRate * 0.14;
    sp.warmMix = Math.max(0.28, warmMix);
  }

  private updateEavesThermalMist(state: GameStateSnapshot, dt: number): void {
    const roofClosed = this.cutawayAlpha < 0.7;
    const cutFactor = Math.max(0, Math.min(1, (0.7 - this.cutawayAlpha) / 0.45));
    const heatOutput = Math.max(0, Math.min(1.5, state.furnace.heatOutput));
    const flare = Math.max(0, Math.min(1, state.furnace.stokeFlare));
    const hasFuel = state.furnace.fuel > 0.2;

    const warmEnough = heatOutput > 0.25 && hasFuel;
    const shouldEmit = roofClosed && warmEnough;

    let targetFade = 0;
    if (shouldEmit) {
      const heatFactor = Math.max(0, Math.min(1, (heatOutput - 0.25) / 0.55));
      const tierBoost = 0.78 + (state.facilities.furnace - 1) * 0.14;
      targetFade = Math.min(1.15, cutFactor * (0.42 + 0.58 * heatFactor) * tierBoost);
    }

    const fadeLerp = 1 - Math.exp(-(shouldEmit ? 4.2 : 7.5) * dt);
    this.eavesMistFade += (targetFade - this.eavesMistFade) * fadeLerp;
    if (this.eavesMistFade < 0.004 && !shouldEmit) {
      this.eavesMistFade = 0;
    }

    // v11.0 Lv.2-4 Chimney mouth warm-amber thermal shimmer haze (fades cleanly on cutaway)
    const chimneyShouldEmit =
      roofClosed && state.facilities.furnace >= 2 && hasFuel && heatOutput > 0.14;
    let chimneyTargetFade = 0;
    if (chimneyShouldEmit) {
      const heatNorm = Math.max(0, Math.min(1, heatOutput));
      const chimneyTierScale =
        state.facilities.furnace >= 4 ? 1.0 : state.facilities.furnace === 3 ? 0.82 : 0.62;
      chimneyTargetFade = Math.min(
        1.25,
        cutFactor * (0.42 + 0.58 * heatNorm + flare * 0.48) * chimneyTierScale,
      );
    }
    const chimneyLerp = 1 - Math.exp(-(chimneyShouldEmit ? 5.0 : 8.5) * dt);
    this.chimneyShimmerFade += (chimneyTargetFade - this.chimneyShimmerFade) * chimneyLerp;
    if (this.chimneyShimmerFade < 0.004 && !chimneyShouldEmit) {
      this.chimneyShimmerFade = 0;
    }

    // v13.0 Porch lantern warm-amber bloom halos (folded into eavesMistMesh -> 0 extra draw calls)
    const porchTargetFade = roofClosed ? cutFactor * Math.min(1.35, 0.28 + this.porchWarmGlow * 0.58) : 0;
    const porchLerp = 1 - Math.exp(-(roofClosed ? 6.0 : 9.0) * dt);
    this.porchHaloFade += (porchTargetFade - this.porchHaloFade) * porchLerp;
    if (this.porchHaloFade < 0.004 && !roofClosed) {
      this.porchHaloFade = 0;
    }

    this.eavesMistActive = shouldEmit && this.eavesMistFade > 0.02;

    if (
      this.eavesMistFade <= 0.004 &&
      this.chimneyShimmerFade <= 0.004 &&
      this.porchHaloFade <= 0.004
    ) {
      this.eavesMistMesh.visible = false;
      return;
    }

    this.eavesMistMesh.visible = true;
    const windX = state.weather.windX === 0 && state.weather.windZ === 0 ? -2.2 : state.weather.windX;
    const windZ = state.weather.windX === 0 && state.weather.windZ === 0 ? 1.1 : state.weather.windZ;
    const liftOffset = this.cutawayAlpha * 1.1;

    // Subtle warm-white vapor tint for eaves mist
    const warmR = 1.0;
    const warmG = 0.96 - flare * 0.05;
    const warmB = 0.91 - flare * 0.10 - (state.facilities.furnace - 1) * 0.015;
    const heatNorm = Math.max(0, Math.min(1, heatOutput));
    const porchTier = Math.max(state.facilities.furnace, state.facilities.walls);
    const haloPulseSpeed = this.vaneReducedMotion ? 1.9 : 5.2;

    for (let i = 0; i < EAVES_MIST_POOL_SIZE; i++) {
      const slot = this.eavesMistSlots[i];
      if (slot.isPorchHalo) {
        const isFlank = (slot.porchSlotIndex ?? 0) > 0;
        const flankEnabled = !isFlank || porchTier >= 2;
        if (this.porchHaloFade <= 0.004 || !flankEnabled) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.eavesMistMesh.setMatrixAt(i, this.dummy.matrix);
          this.eavesMistOpacityAttr.setX(i, 0);
          continue;
        }
        const tierHaloScale = isFlank
          ? 0.86 + (porchTier - 2) * 0.22
          : 0.92 + (porchTier - 1) * 0.16;
        const pulse = 0.92 + 0.08 * Math.sin(this.time * haloPulseSpeed + slot.phase * 6.28);
        const glowScale = (slot.baseScale + Math.min(1.4, this.porchWarmGlow) * slot.growScale) * tierHaloScale * pulse;

        this.dummy.position.set(slot.anchorX, slot.anchorY + liftOffset, slot.anchorZ);
        this.dummy.scale.set(glowScale, glowScale, glowScale);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.eavesMistMesh.setMatrixAt(i, this.dummy.matrix);

        const alpha = Math.min(0.58, slot.maxOpacity * this.porchHaloFade * pulse);
        this.eavesMistOpacityAttr.setX(i, alpha);
        // Warm golden-amber doorway bloom contrasting against arctic blue snow
        const goldMix = Math.min(1, (porchTier - 1) / 3);
        this.eavesMistColorAttr.setXYZ(
          i,
          1.0,
          0.62 + goldMix * 0.14 + flare * 0.08,
          0.18 + goldMix * 0.12 + flare * 0.08,
        );
        continue;
      }

      if (slot.isChimneyShimmer) {
        if (this.chimneyShimmerFade <= 0.004) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.eavesMistMesh.setMatrixAt(i, this.dummy.matrix);
          this.eavesMistOpacityAttr.setX(i, 0);
          continue;
        }
        const rateMul = 0.85 + heatNorm * 0.42 + flare * 0.4;
        slot.phase = (slot.phase + dt * slot.speed * rateMul) % 1.0;
        const p = slot.phase;

        const riseH = p * (2.05 + heatNorm * 0.85 + flare * 0.55);
        const shimmerWaveX = Math.sin(this.time * 5.2 + i * 1.9 + p * 6.0) * (0.12 + p * 0.16);
        const shimmerWaveZ = Math.cos(this.time * 4.4 + i * 2.3 + p * 5.2) * (0.12 + p * 0.16);
        const px = slot.anchorX + slot.outX * p + windX * 0.18 * p * p + shimmerWaveX;
        const py = slot.anchorY + liftOffset + riseH;
        const pz = slot.anchorZ + slot.outZ * p + windZ * 0.18 * p * p + shimmerWaveZ;
        const sc = (slot.baseScale + p * slot.growScale) * (0.85 + heatNorm * 0.25 + flare * 0.22);

        this.dummy.position.set(px, py, pz);
        this.dummy.scale.set(sc, sc, sc);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.eavesMistMesh.setMatrixAt(i, this.dummy.matrix);

        const env = Math.sin(p * Math.PI);
        const alpha = Math.min(0.46, env * env * slot.maxOpacity * this.chimneyShimmerFade);
        this.eavesMistOpacityAttr.setX(i, alpha);
        // Warm translucent orange-amber shimmer tint (hotter golden core right out of flue)
        const cR = 1.0;
        const cG = Math.min(0.9, 0.58 - p * 0.15 + flare * 0.14);
        const cB = Math.max(0.06, 0.18 - p * 0.08 + flare * 0.1);
        this.eavesMistColorAttr.setXYZ(i, cR, cG, cB);
        continue;
      }

      if (this.eavesMistFade <= 0.004) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.eavesMistMesh.setMatrixAt(i, this.dummy.matrix);
        this.eavesMistOpacityAttr.setX(i, 0);
        continue;
      }

      slot.phase = (slot.phase + dt * slot.speed) % 1.0;
      const p = slot.phase;

      const driftOut = p * 1.15;
      const driftUp = p * 1.45 + Math.sin(p * Math.PI) * 0.16;
      const sway = Math.sin(this.time * 2.1 + i * 1.37) * 0.18 * p;
      const px = slot.anchorX + slot.outX * driftOut + windX * 0.14 * p + sway;
      const py = slot.anchorY + liftOffset + driftUp;
      const pz = slot.anchorZ + slot.outZ * driftOut + windZ * 0.14 * p;
      const sc = slot.baseScale + p * slot.growScale;

      this.dummy.position.set(px, py, pz);
      this.dummy.scale.set(sc, sc, sc);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.eavesMistMesh.setMatrixAt(i, this.dummy.matrix);

      const env = Math.sin(p * Math.PI);
      const alpha = Math.min(0.46, env * env * slot.maxOpacity * this.eavesMistFade);
      this.eavesMistOpacityAttr.setX(i, alpha);
      this.eavesMistColorAttr.setXYZ(i, warmR, warmG, warmB);
    }

    this.eavesMistMesh.instanceMatrix.needsUpdate = true;
    this.eavesMistOpacityAttr.needsUpdate = true;
    this.eavesMistColorAttr.needsUpdate = true;
  }

  private updateEaveIcicles(outsideTempC: number, dt: number): void {
    let targetGrowth = 0;
    if (outsideTempC <= -48) {
      if (outsideTempC < -50) {
        targetGrowth = Math.min(1, 0.14 + ((-outsideTempC - 50) / 35) * 0.86);
      } else {
        targetGrowth = ((-outsideTempC - 48) / 2) * 0.14;
      }
    }

    const lerpRate = 1 - Math.exp(-3.2 * dt);
    this.icicleGrowth += (targetGrowth - this.icicleGrowth) * lerpRate;
    if (Math.abs(this.icicleGrowth - targetGrowth) < 0.002) {
      this.icicleGrowth = targetGrowth;
    }

    if (this.icicleGrowth < 0.005) {
      this.eaveIciclesMesh.visible = false;
      this.lastAppliedIcicleGrowth = 0;
      return;
    }

    this.eaveIciclesMesh.visible = true;
    if (Math.abs(this.icicleGrowth - this.lastAppliedIcicleGrowth) < 0.002) {
      return;
    }
    this.lastAppliedIcicleGrowth = this.icicleGrowth;

    for (let i = 0; i < this.eaveIcicleSpecs.length; i++) {
      const spec = this.eaveIcicleSpecs[i];
      const localG = Math.max(
        0,
        Math.min(1, (this.icicleGrowth - spec.threshold) / Math.max(0.2, 1 - spec.threshold)),
      );
      if (localG <= 0.004) {
        this.dummy.position.set(spec.x, spec.y, spec.z);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.rotation.set(0, spec.rotY, 0);
      } else {
        const rad = spec.radiusScale * (0.35 + localG * 0.65);
        this.dummy.position.set(spec.x, spec.y, spec.z);
        this.dummy.scale.set(rad, spec.len * localG, rad);
        this.dummy.rotation.set(0, spec.rotY, 0);
      }
      this.dummy.updateMatrix();
      this.eaveIciclesMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.eaveIciclesMesh.instanceMatrix.needsUpdate = true;
  }

  private updateFacilityLevels(state: GameStateSnapshot, dt: number): void {
    const { furnace, walls, beds } = state.facilities;

    if (furnace !== this.lastFurnaceLevel) {
      this.lastFurnaceLevel = furnace;
      this.furnacePopTimer = 0.45;
    }
    this.furnaceLv1.visible = furnace === 1;
    this.furnaceLv2.visible = furnace === 2;
    this.furnaceLv3.visible = furnace === 3;
    this.furnaceLv4.visible = furnace === 4;

    // Scale 3D hearth-floor boiler gauge collar smoothly around each furnace tier without occluding the firebox
    if (furnace === 4) {
      this.boilerRingMesh.position.set(0, 0.2, 0);
      this.boilerRingMesh.scale.setScalar(1.36);
    } else if (furnace === 3) {
      this.boilerRingMesh.position.set(0, 0.19, 0);
      this.boilerRingMesh.scale.setScalar(1.24);
    } else if (furnace === 2) {
      this.boilerRingMesh.position.set(0, 0.18, 0);
      this.boilerRingMesh.scale.setScalar(1.12);
    } else {
      this.boilerRingMesh.position.set(0, 0.17, 0);
      this.boilerRingMesh.scale.setScalar(0.98);
    }

    if (this.furnacePopTimer > 0) {
      this.furnacePopTimer = Math.max(0, this.furnacePopTimer - dt);
      const s = 1 + Math.sin((this.furnacePopTimer / 0.45) * Math.PI) * 0.14;
      this.furnaceRoot.scale.setScalar(s);
    } else {
      this.furnaceRoot.scale.setScalar(1);
    }

    if (walls !== this.lastWallsLevel) {
      this.lastWallsLevel = walls;
      this.wallPopTimer = 0.45;
      const solidMat =
        walls === 1 ? this.wallLv1Mat : walls === 2 ? this.wallLv2Mat : this.wallLv3Mat;
      const cutMat =
        walls === 1
          ? this.wallCutawayLv1Mat
          : walls === 2
            ? this.wallCutawayLv2Mat
            : this.wallCutawayLv3Mat;
      this.wallBaseInstanced.material = solidMat;
      this.wallCutawayInstanced.material = cutMat;
    }
    this.wallsLv2Group.visible = walls >= 2;
    this.wallsLv3Group.visible = walls >= 3;
    this.wallsLv4Group.visible = walls >= 4;
    this.southWallsLv2Group.visible = walls >= 2;
    this.southWallsLv3Group.visible = walls >= 3;
    this.southWallsLv4Group.visible = walls >= 4;
    if (walls >= 4) {
      const heat = Math.max(0, Math.min(1.5, state.furnace.heatOutput));
      const flare = Math.max(0, state.furnace.stokeFlare);
      const fuelScale = state.furnace.fuel > 0.5 ? 1 : 0.2;
      const pipePulse =
        (0.45 + heat * 1.15 + flare * 0.95) * fuelScale * (0.86 + 0.14 * Math.sin(this.time * 3.4));
      this.wallLv4PipeMat.emissiveIntensity = pipePulse;
      this.wallLv4SouthPipeMat.emissiveIntensity = pipePulse;
    }
    if (this.wallPopTimer > 0) {
      this.wallPopTimer = Math.max(0, this.wallPopTimer - dt);
    }

    if (beds !== this.lastBedsLevel) {
      this.lastBedsLevel = beds;
      this.bedsPopTimer = 0.45;
    }
    this.bedsLv1.visible = beds === 1;
    this.bedsLv2.visible = beds === 2;
    this.bedsLv3.visible = beds === 3;
    this.bedsLv4.visible = beds === 4;

    if (this.bedsPopTimer > 0) {
      this.bedsPopTimer = Math.max(0, this.bedsPopTimer - dt);
      const s = 1 + Math.sin((this.bedsPopTimer / 0.45) * Math.PI) * 0.1;
      this.bedsRoot.scale.set(1, s, 1);
    } else {
      this.bedsRoot.scale.set(1, 1, 1);
    }

    this.bedLanternMat.emissiveIntensity = 1.25 + Math.sin(this.time * 3.8) * 0.25;
  }

  private updateFurnace(state: GameStateSnapshot, dt: number): void {
    const fuelNorm = Math.max(0, Math.min(1, state.furnace.fuel / 100));
    const heat = Math.max(0, Math.min(1.5, state.furnace.heatOutput));
    const flare = Math.max(0, state.furnace.stokeFlare);
    const flicker =
      Math.sin(this.time * 13.7) * 0.085 +
      Math.sin(this.time * 23.1) * 0.055 +
      Math.cos(this.time * 7.3) * 0.05 +
      Math.sin(this.time * 31.4) * 0.025;

    const power = Math.max(0.05, heat + flare * 0.95);
    const lv4FireBoost = state.facilities.furnace === 4 ? 1.24 : 1.0;

    // Enhanced warm orange hearth chiaroscuro & bounce flicker (boosted for Lv4 steam core)
    this.furnaceLight.intensity = (0.95 + power * 7.6 * lv4FireBoost) * (1 + flicker);
    this.furnaceLight.distance = (15 + heat * 9 + flare * 5.5) * (state.facilities.furnace === 4 ? 1.15 : 1.0);
    this.furnaceLight.color.setRGB(
      1.0,
      0.44 + Math.min(0.22, heat * 0.12 + flare * 0.14),
      0.13 + Math.min(0.14, flare * 0.12),
    );

    this.interiorBounceLight.intensity =
      (1.15 + heat * 3.5 * lv4FireBoost + flare * 1.8) * (0.4 + this.cutawayAlpha * 0.6) * (1 + flicker * 0.45);
    this.interiorBounceLight.color.setRGB(
      1.0,
      0.66 + Math.min(0.14, heat * 0.1),
      0.34 + Math.min(0.12, (1 - fuelNorm) * 0.15),
    );

    const porchTierBoost = 1 + (Math.max(state.facilities.furnace, state.facilities.walls) - 1) * 0.16;
    const porchFlickerSpeed = this.vaneReducedMotion ? 2.1 : 5.2;
    this.exteriorSpillLight.intensity =
      (1.8 + heat * 4.9 * lv4FireBoost + flare * 3.1 + Math.max(0, this.porchWarmGlow - 0.5) * 1.35) *
      porchTierBoost *
      (1 + flicker * (this.vaneReducedMotion ? 0.18 : 0.45));
    this.exteriorSpillLight.distance = 14 + heat * 8 + flare * 5 + (state.facilities.furnace - 1) * 2.2;
    const porchGoldShift = Math.min(1, (Math.max(state.facilities.furnace, state.facilities.walls) - 1) / 3);
    this.exteriorSpillLight.color.setRGB(
      1.0,
      0.52 + porchGoldShift * 0.16 + Math.min(0.1, flare * 0.1),
      0.20 + porchGoldShift * 0.07 + Math.min(0.08, flare * 0.08),
    );

    this.porchLanternMat.emissive.setRGB(
      1.0,
      0.56 + porchGoldShift * 0.18,
      0.18 + porchGoldShift * 0.10,
    );
    this.porchLanternMat.emissiveIntensity =
      1.2 +
      this.porchWarmGlow * 1.32 +
      Math.sin(this.time * porchFlickerSpeed) * (this.vaneReducedMotion ? 0.06 : 0.16);

    const coreGlow = 0.3 + heat * 2.6 * lv4FireBoost + flare * 2.8 + flicker * 0.55;
    for (const m of this.furnaceCoreMats) {
      m.emissiveIntensity = Math.max(0.15, coreGlow);
    }

    if (state.facilities.furnace === 3) {
      this.furnaceLv3VentRing.rotation.z -= dt * (1.2 + heat * 3.8 + flare * 4.5);
    } else if (state.facilities.furnace === 4) {
      this.furnaceLv4ValveWheel.rotation.z -= dt * (1.8 + heat * 4.8 + flare * 6.5);
      // Periodic high-pressure white steam puffs from dual exhaust horns
      this.furnaceLv4SteamTimer -= dt;
      if (this.furnaceLv4SteamTimer <= 0 && state.furnace.fuel > 1) {
        this.furnaceLv4SteamTimer = Math.max(0.32, 0.78 - heat * 0.24);
        this.furnaceLv4SteamSide = -this.furnaceLv4SteamSide;
        const sx = this.furnaceLv4SteamSide;
        this.spawnPuff(
          BUNKER_BOUNDS.furnaceX + sx * 1.14,
          2.92,
          BUNKER_BOUNDS.furnaceZ - 0.06,
          sx * 0.52 + (Math.random() - 0.5) * 0.18,
          1.35 + Math.random() * 0.35,
          (Math.random() - 0.5) * 0.18,
          0.26,
          0.85,
          1.15 + Math.random() * 0.35,
          0.42,
          0xf1f5f9,
          false,
        );
      }
    }

    // Update Volumetric Warm Glow Halo Shader
    this.furnaceHaloMat.uniforms.uTime.value = this.time;
    this.furnaceHaloMat.uniforms.uHeat.value = state.furnace.fuel > 0.5 ? heat * lv4FireBoost : 0.05;
    this.furnaceHaloMat.uniforms.uFlare.value = flare;
    this.furnaceHaloMat.uniforms.uSize.value = (2.4 + heat * 0.85 + flare * 1.35) * (state.facilities.furnace === 4 ? 1.16 : 1.0);

    // Update 3D Circular Boiler Temperature/Fuel Gauge Ring Shader
    this.boilerRingMat.uniforms.uFuel.value = fuelNorm;
    this.boilerRingMat.uniforms.uHeat.value = heat;
    this.boilerRingMat.uniforms.uFlare.value = flare;
    this.boilerRingMat.uniforms.uTime.value = this.time;

    // Update Instanced Flame Tongues
    const showFlames = state.furnace.fuel > 0.2;
    this.furnaceFlamesMesh.visible = showFlames;
    if (showFlames) {
      const flameLevel = state.furnace.fuel > 0.5 ? Math.max(0.25, heat + flare * 1.2) : 0.04;
      for (let i = 0; i < this.flameConfigs.length; i++) {
        const f = this.flameConfigs[i];
        const wave =
          Math.sin(this.time * 15 + f.phase) * 0.22 + Math.cos(this.time * 9.5 + f.phase) * 0.12;
        const sy = Math.max(0.02, flameLevel * (0.85 + wave));
        const sxz = Math.max(0.05, Math.min(1.5, 0.55 + flameLevel * 0.45));
        this.dummy.position.set(f.x, f.y, f.z);
        this.dummy.scale.set(f.radius * 2 * sxz, f.height * sy, f.radius * 2 * sxz);
        this.dummy.rotation.set(0, 0, Math.sin(this.time * 11 + f.phase) * 0.16);
        this.dummy.updateMatrix();
        this.furnaceFlamesMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.furnaceFlamesMesh.instanceMatrix.needsUpdate = true;
    }

    // Spawn rising firebox ember sparks (chimney rising sparks have their own 40-slot pooled system)
    if (state.furnace.fuel > 1) {
      if (Math.random() < dt * (5.5 + heat * 11 + flare * 18)) {
        this.spawnEmber(flare > 0.25, false);
      }
    }

    // Spawn chimney smoke puffs into shared billboard puff pool
    this.smokeTimer -= dt;
    if (this.smokeTimer <= 0 && state.furnace.fuel > 1 && this.cutawayAlpha < 0.65) {
      this.smokeTimer = 0.42;
      this.spawnPuff(
        BUNKER_BOUNDS.furnaceX + (Math.random() - 0.5) * 0.18,
        5.75,
        BUNKER_BOUNDS.furnaceZ + (Math.random() - 0.5) * 0.18,
        state.weather.windX * 0.45 + (Math.random() - 0.5) * 0.2,
        1.05 + Math.random() * 0.35,
        state.weather.windZ * 0.45 + (Math.random() - 0.5) * 0.2,
        0.48,
        1.45,
        2.6 + Math.random() * 1.0,
        0.34,
        0xd9e2ec,
        true,
      );
    }
  }

  private updateKitchen(state: GameStateSnapshot, dt: number): void {
    let hasCook = false;
    let cookActive = false;
    for (let i = 0; i < state.survivors.length; i++) {
      const s = state.survivors[i];
      if (s.alive && s.job === 'cook') {
        hasCook = true;
        if (s.workActive) cookActive = true;
      }
    }

    const baseGlow = hasCook ? (cookActive ? 2.1 : 1.35) : state.furnace.fuel > 1 ? 0.5 : 0.12;
    this.kitchenEmberMat.emissiveIntensity = baseGlow + Math.sin(this.time * 8.2) * 0.18;

    // Emit pooled rising white soup steam wisps when any survivor is assigned to 'cook'
    if (hasCook && this.cutawayAlpha > 0.18) {
      this.kitchenSteamTimer -= dt;
      if (this.kitchenSteamTimer <= 0) {
        this.kitchenSteamTimer = cookActive ? 0.32 : 0.56;
        this.spawnPuff(
          BUNKER_BOUNDS.kitchenX - 0.14 + (Math.random() - 0.5) * 0.16,
          1.12,
          BUNKER_BOUNDS.kitchenZ + (Math.random() - 0.5) * 0.16,
          (Math.random() - 0.5) * 0.14,
          0.52 + Math.random() * 0.22,
          (Math.random() - 0.5) * 0.14,
          0.16,
          0.42,
          1.35 + Math.random() * 0.35,
          cookActive ? 0.38 : 0.26,
          0xf8fafc,
          false,
        );
      }
    }
  }

  /**
   * v7.0 Dynamically updates all 5 lived-in interior details inside just 2 InstancedMeshes:
   * 1) Wall-mounted thermal thermometer gauge with live mercury column & color
   * 2) 3 gently swaying warm brass oil lanterns
   * 3) Wall-hung drying winter parkas & coat rack (scales with beds & survivors)
   * 4) Neatly stacked ration tin-can & glass jar supply shelf (scales with food+meds & furnace)
   * 5) Glowing green-wave Radio Oscilloscope console (appears when radioTower built or walls >= 3)
   * Hidden cleanly when cutawayAlpha < 0.04 so nothing floats outside when the roof is closed!
   */
  private updateLivedInDetails(state: GameStateSnapshot, dt: number): void {
    if (this.cutawayAlpha < 0.04) {
      this.livedInSolidMesh.visible = false;
      this.livedInGlowMesh.visible = false;
      return;
    }

    const tempLerp = 1 - Math.exp(-5.0 * dt);
    this.smoothedInsideTempC += (state.weather.insideTempC - this.smoothedInsideTempC) * tempLerp;

    const dummy = this.dummy;
    const t = this.time;
    const storm = Math.max(0, Math.min(1, state.weather.stormIntensity));
    const heatOut = Math.max(0, Math.min(1, state.furnace.heatOutput));

    let solidIdx = 0;
    let glowIdx = 0;

    const pushSolid = (
      x: number,
      y: number,
      z: number,
      sx: number,
      sy: number,
      sz: number,
      rx: number,
      ry: number,
      rz: number,
      hex: number,
    ): void => {
      if (solidIdx >= 72) return;
      dummy.position.set(x, y, z);
      dummy.rotation.set(rx, ry, rz);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      this.livedInSolidMesh.setMatrixAt(solidIdx, dummy.matrix);
      this.tmpColor.setHex(hex);
      this.livedInSolidMesh.setColorAt(solidIdx, this.tmpColor);
      solidIdx++;
    };

    const pushGlow = (
      x: number,
      y: number,
      z: number,
      sx: number,
      sy: number,
      sz: number,
      rx: number,
      ry: number,
      rz: number,
      hex: number,
    ): void => {
      if (glowIdx >= 16) return;
      dummy.position.set(x, y, z);
      dummy.rotation.set(rx, ry, rz);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      this.livedInGlowMesh.setMatrixAt(glowIdx, dummy.matrix);
      this.tmpColor.setHex(hex);
      this.livedInGlowMesh.setColorAt(glowIdx, this.tmpColor);
      glowIdx++;
    };

    // === 1. Wall-Mounted Thermal Thermometer Gauge (North inner wall beside furnace: x = -1.18, z = -3.37) ===
    const thX = -1.18;
    const thZ = -3.37;
    pushSolid(thX, 1.74, thZ, 0.34, 1.16, 0.06, 0, 0, 0, 0x422a18); // dark oak plaque
    pushSolid(thX, 2.29, thZ + 0.03, 0.38, 0.07, 0.09, 0, 0, 0, 0xdca74d); // brass top clip
    pushSolid(thX, 1.19, thZ + 0.03, 0.38, 0.07, 0.09, 0, 0, 0, 0xdca74d); // brass bottom clip
    pushSolid(thX, 1.78, thZ + 0.035, 0.11, 0.88, 0.045, 0, 0, 0, 0xdbeafe); // frosted glass channel
    for (let k = 0; k < 5; k++) {
      pushSolid(thX + 0.11, 1.40 + k * 0.18, thZ + 0.04, 0.07, 0.022, 0.03, 0, 0, 0, 0xfef3c7);
    }

    // Live mercury column height & color (< 5°C blue, 5-16°C amber, > 16°C warm red-orange)
    const tempNorm = Math.max(0.08, Math.min(1, (this.smoothedInsideTempC + 20) / 46));
    const mercuryHex =
      this.smoothedInsideTempC < 5
        ? 0x38bdf8
        : this.smoothedInsideTempC <= 16
          ? 0xf59e0b
          : 0xff4d1f;
    const colH = 0.10 + tempNorm * 0.72;
    const shimmer = 1.0 + Math.sin(t * 4.5) * 0.04;
    pushGlow(thX, 1.32, thZ + 0.065, 0.125 * shimmer, 0.125 * shimmer, 0.055, 0, 0, 0, mercuryHex); // bulb
    pushGlow(thX, 1.36 + colH * 0.5, thZ + 0.062, 0.056, colH, 0.045, 0, 0, 0, mercuryHex); // live mercury column

    // === 2. Three Gently Swaying Warm Oil Lanterns mounted high on interior corner posts ===
    const lanternAnchors: readonly [number, number, number, number][] = [
      [-3.84, 2.74, -3.12, 0.0],
      [3.84, 2.74, -3.12, 2.1],
      [-3.84, 2.74, 2.94, 4.2],
    ];
    for (let li = 0; li < lanternAnchors.length; li++) {
      const [ax, ay, az, phase] = lanternAnchors[li];
      const swayZ = Math.sin(t * (1.65 + li * 0.22) + phase) * (0.065 + storm * 0.045);
      const swayX = Math.cos(t * (1.35 + li * 0.18) + phase) * (0.04 + storm * 0.03);
      const hangLen = 0.34;
      const lx = ax + Math.sin(swayZ) * hangLen;
      const ly = ay - Math.cos(swayZ) * hangLen;
      const lz = az + Math.sin(swayX) * hangLen;

      // Wall bracket + hanging rod + brass hood + brass dish
      pushSolid(ax, ay + 0.02, az, 0.10, 0.07, 0.22, 0, 0, 0, 0x3b342e);
      pushSolid(
        (ax + lx) * 0.5,
        (ay + ly) * 0.5 + 0.04,
        (az + lz) * 0.5,
        0.026,
        0.24,
        0.026,
        swayX,
        0,
        -swayZ,
        0xb08242,
      );
      pushSolid(lx, ly + 0.11, lz, 0.22, 0.06, 0.22, swayX, 0, -swayZ, 0xdca74d);
      pushSolid(lx, ly - 0.11, lz, 0.20, 0.05, 0.20, swayX, 0, -swayZ, 0xdca74d);

      // Warm amber glowing lantern glass core (soft flicker linked to furnace warmth)
      const flicker = 0.92 + 0.08 * Math.sin(t * 9.5 + phase * 3.0);
      const amberHex = heatOut > 0.25 ? 0xffc14d : 0xf59e0b;
      pushGlow(lx, ly, lz, 0.135 * flicker, 0.165, 0.135 * flicker, swayX, 0, -swayZ, amberHex);
    }

    // === 3. Wall-Hung Drying Winter Parkas & Coat Rack (West inner wall: x = -4.12, z = 1.58..2.72) ===
    const aliveCount = state.survivors.length;
    if (state.facilities.beds >= 2 || aliveCount >= 3) {
      pushSolid(-4.17, 2.22, 2.15, 0.08, 0.11, 1.24, 0, 0, 0, 0x6b472b); // coat rack rail
      const parkaCount = state.facilities.beds >= 3 || aliveCount >= 4 ? 3 : 2;
      const parkaZs: readonly number[] = [1.74, 2.15, 2.56];
      const parkaColors: readonly number[] = [0x0ea5e9, 0xd97706, 0xdc2626];
      for (let pi = 0; pi < 3; pi++) {
        pushSolid(-4.10, 2.22, parkaZs[pi], 0.12, 0.045, 0.045, 0, 0, 0, 0xdca74d); // brass peg
      }
      for (let pi = 0; pi < parkaCount; pi++) {
        const pz = parkaZs[pi];
        const col = parkaColors[pi];
        const draftSway = Math.sin(t * 1.9 + pi * 1.7) * 0.035;
        pushSolid(-4.08, 1.77, pz, 0.12, 0.60, 0.26, draftSway, 0, 0, col); // parka torso
        pushSolid(-4.07, 2.12, pz, 0.13, 0.15, 0.21, 0, 0, 0, 0xf1f5f9); // fluffy fur hood
        pushSolid(-4.06, 1.79, pz - 0.145, 0.085, 0.42, 0.085, 0.14 + draftSway, 0, 0, col); // sleeve L
        pushSolid(-4.06, 1.79, pz + 0.145, 0.085, 0.42, 0.085, -0.14 + draftSway, 0, 0, col); // sleeve R
      }
    }

    // === 4. Neatly Stacked Tin-Can & Supply Shelf (East inner wall beside kitchen: x = 4.06, z = 1.56..2.72) ===
    const foodMeds = state.stockpile.food + state.stockpile.meds;
    if (state.facilities.furnace >= 2 || foodMeds >= 5) {
      pushSolid(4.08, 1.42, 2.14, 0.32, 0.058, 1.12, 0, 0, 0, 0x7a5230); // lower shelf plank
      pushSolid(4.08, 1.88, 2.14, 0.32, 0.058, 1.12, 0, 0, 0, 0x7a5230); // upper shelf plank
      pushSolid(4.14, 1.32, 1.74, 0.22, 0.14, 0.05, 0, 0, 0, 0x334155);
      pushSolid(4.14, 1.32, 2.54, 0.22, 0.14, 0.05, 0, 0, 0, 0x334155);
      pushSolid(4.14, 1.78, 1.74, 0.22, 0.14, 0.05, 0, 0, 0, 0x334155);
      pushSolid(4.14, 1.78, 2.54, 0.22, 0.14, 0.05, 0, 0, 0, 0x334155);

      const canCount = Math.min(
        12,
        Math.max(3, Math.floor(foodMeds * 0.8) + (state.facilities.furnace >= 2 ? 3 : 0)),
      );
      const canColors: readonly number[] = [
        0x22c55e, 0xf59e0b, 0xef4444, 0x22c55e, 0xd97706, 0x38bdf8,
        0xbae6fd, 0xe2b150, 0xf8fafc, 0x34d399, 0xfbbf24, 0xef4444,
      ];
      for (let ci = 0; ci < canCount; ci++) {
        const isTop = ci >= 6;
        const slotInRow = ci % 6;
        const cz = 1.69 + slotInRow * 0.18;
        const cy = isTop ? 2.00 : 1.54;
        const cx = 4.06 + (slotInRow % 2 === 0 ? -0.025 : 0.03);
        const h = isTop ? 0.17 : 0.15;
        pushSolid(cx, cy, cz, 0.11, h, 0.11, 0, (ci * 0.35) % 1.0, 0, canColors[ci]);
      }
    }

    // === 5. Glowing Green-Wave Radio Oscilloscope Console (Wall-mounted on North inner wall: x = +1.34, z = -3.32, opposite thermometer) ===
    if (state.facilities.radioTower || state.facilities.walls >= 3) {
      const rx = 1.34;
      const rz = -3.32;
      pushSolid(rx, 1.56, rz + 0.04, 0.72, 0.07, 0.34, 0, 0, 0, 0x5c3c22); // oak wall shelf
      pushSolid(rx - 0.24, 1.44, rz - 0.02, 0.06, 0.20, 0.20, 0, 0, 0, 0x334155); // left shelf bracket
      pushSolid(rx + 0.24, 1.44, rz - 0.02, 0.06, 0.20, 0.20, 0, 0, 0, 0x334155); // right shelf bracket
      pushSolid(rx, 1.96, rz + 0.02, 0.68, 0.56, 0.28, 0, 0, 0, 0x1e293b); // CRT oscilloscope chassis
      pushSolid(rx, 2.02, rz + 0.165, 0.54, 0.34, 0.04, 0, 0, 0, 0x052e16); // dark emerald CRT bezel/face
      pushSolid(rx - 0.18, 1.77, rz + 0.165, 0.07, 0.07, 0.05, 0, 0, 0, 0xdca74d); // tuning dial 1
      pushSolid(rx, 1.77, rz + 0.165, 0.07, 0.07, 0.05, 0, 0, 0, 0xdca74d); // tuning dial 2
      pushSolid(rx + 0.18, 1.77, rz + 0.165, 0.07, 0.07, 0.05, 0, 0, 0, 0xc8743c); // dial 3
      pushSolid(rx + 0.26, 2.40, rz - 0.02, 0.035, 0.38, 0.035, 0, 0, 0, 0x94a3b8); // coiled antenna rod

      // 7 animated glowing emerald-green CRT oscilloscope waveform bars!
      const sweepBoost = state.facilities.radioTower ? 1.3 : 0.9;
      for (let wi = 0; wi < 7; wi++) {
        const wx = rx - 0.21 + wi * 0.07;
        const phase = wi * 0.92 - t * 6.4;
        const wave = Math.sin(phase) * 0.085 * sweepBoost + Math.sin(phase * 2.1 + 0.7) * 0.032;
        const barH = 0.048 + Math.abs(Math.cos(phase * 1.4)) * 0.065;
        pushGlow(wx, 2.02 + wave, rz + 0.195, 0.05, barH, 0.025, 0, 0, 0, 0x34d399);
      }

      // 2 live pulsing status LEDs (emerald signal lock + amber power pulse)
      const ledA = Math.sin(t * 7.2) > -0.1 ? 0x4ade80 : 0x166534;
      const ledB = Math.sin(t * 3.4 + 1.5) > 0.0 ? 0xfbbf24 : 0x78350f;
      pushGlow(rx - 0.26, 2.19, rz + 0.18, 0.045, 0.045, 0.035, 0, 0, 0, ledA);
      pushGlow(rx - 0.18, 2.19, rz + 0.18, 0.045, 0.045, 0.035, 0, 0, 0, ledB);
    }

    this.livedInSolidMesh.count = solidIdx;
    this.livedInSolidMesh.visible = solidIdx > 0;
    if (solidIdx > 0) {
      this.livedInSolidMesh.instanceMatrix.needsUpdate = true;
      if (this.livedInSolidMesh.instanceColor) this.livedInSolidMesh.instanceColor.needsUpdate = true;
    }

    this.livedInGlowMesh.count = glowIdx;
    this.livedInGlowMesh.visible = glowIdx > 0;
    if (glowIdx > 0) {
      this.livedInGlowMesh.instanceMatrix.needsUpdate = true;
      if (this.livedInGlowMesh.instanceColor) this.livedInGlowMesh.instanceColor.needsUpdate = true;
    }
  }

  private updateBraziers(state: GameStateSnapshot, dt: number): void {
    const braziers = state.braziers;
    const count = Math.min(braziers.length, BRAZIER_BLUEPRINTS.length);
    this.brazierRingMat.uniforms.uTime.value = this.time;

    let anyBuilt = false;
    let anyUnbuilt = false;
    let anyPop = false;

    for (let i = 0; i < count; i++) {
      const b = braziers[i];
      if (b.built) anyBuilt = true;
      else anyUnbuilt = true;

      if (b.built !== this.brazierBuiltFlags[i]) {
        this.brazierBuiltFlags[i] = b.built;
        if (b.built) {
          this.brazierPopTimers[i] = Math.max(this.brazierPopTimers[i], 0.45);
        }
        this.brazierStructureDirty = true;
      }
      if (this.brazierPopTimers[i] > 0) {
        this.brazierPopTimers[i] = Math.max(0, this.brazierPopTimers[i] - dt);
        anyPop = true;
      }
    }

    // Rebuild static stake / ring / built-iron matrices only when built state changes or popping in
    if (this.brazierStructureDirty || anyPop) {
      this.brazierStructureDirty = false;
      const partsPerBrazier = this.brazierPartSpecs.length;

      for (let i = 0; i < count; i++) {
        const b = braziers[i];
        const popT = this.brazierPopTimers[i];
        const popScale = popT > 0 ? 1 + Math.sin((popT / 0.45) * Math.PI) * 0.16 : 1;

        if (!b.built) {
          // Low-profile wooden survey stake + diagonal brace + orange flag
          this.dummy.position.set(b.x, 0.34, b.z);
          this.dummy.rotation.set(0, 0.25, 0);
          this.dummy.scale.set(0.08, 0.72, 0.08);
          this.dummy.updateMatrix();
          this.brazierStakesMesh.setMatrixAt(i * 3, this.dummy.matrix);

          this.dummy.position.set(b.x - 0.14, 0.2, b.z + 0.06);
          this.dummy.rotation.set(0.18, 0.25, -0.45);
          this.dummy.scale.set(0.06, 0.46, 0.06);
          this.dummy.updateMatrix();
          this.brazierStakesMesh.setMatrixAt(i * 3 + 1, this.dummy.matrix);

          this.dummy.position.set(b.x + 0.15, 0.62, b.z);
          this.dummy.rotation.set(0, 0.25, 0);
          this.dummy.scale.set(0.28, 0.14, 0.03);
          this.dummy.updateMatrix();
          this.brazierStakesMesh.setMatrixAt(i * 3 + 2, this.dummy.matrix);

          // Glowing dashed blueprint ring flush on snow
          this.dummy.position.set(b.x, 0.08, b.z);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.scale.set(1, 1, 1);
          this.dummy.updateMatrix();
          this.brazierRingsMesh.setMatrixAt(i, this.dummy.matrix);

          // Hide built iron lamp post parts
          this.dummy.position.set(0, -100, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.updateMatrix();
          for (let p = 0; p < partsPerBrazier; p++) {
            this.brazierIronMesh.setMatrixAt(i * partsPerBrazier + p, this.dummy.matrix);
          }
        } else {
          // Hide unbuilt survey stake & blueprint ring
          this.dummy.position.set(0, -100, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.brazierStakesMesh.setMatrixAt(i * 3, this.dummy.matrix);
          this.brazierStakesMesh.setMatrixAt(i * 3 + 1, this.dummy.matrix);
          this.brazierStakesMesh.setMatrixAt(i * 3 + 2, this.dummy.matrix);
          this.brazierRingsMesh.setMatrixAt(i, this.dummy.matrix);

          // Position tall Frostpunk iron-cage lamp post parts
          for (let p = 0; p < partsPerBrazier; p++) {
            const sp = this.brazierPartSpecs[p];
            this.dummy.position.set(
              b.x + sp.pos[0] * popScale,
              sp.pos[1] * popScale,
              b.z + sp.pos[2] * popScale,
            );
            if (sp.rot) {
              this.dummy.rotation.set(sp.rot[0], sp.rot[1], sp.rot[2]);
            } else {
              this.dummy.rotation.set(0, 0, 0);
            }
            this.dummy.scale.set(
              sp.scale[0] * popScale,
              sp.scale[1] * popScale,
              sp.scale[2] * popScale,
            );
            this.dummy.updateMatrix();
            this.brazierIronMesh.setMatrixAt(i * partsPerBrazier + p, this.dummy.matrix);
          }
        }
      }

      this.brazierStakesMesh.visible = anyUnbuilt;
      this.brazierRingsMesh.visible = anyUnbuilt;
      this.brazierIronMesh.visible = anyBuilt;
      this.brazierStakesMesh.instanceMatrix.needsUpdate = true;
      this.brazierRingsMesh.instanceMatrix.needsUpdate = true;
      this.brazierIronMesh.instanceMatrix.needsUpdate = true;
    }

    // Update glowing coal cores, leaping flames & additive halos for built braziers
    let anyLit = false;
    this.brazierCoreMesh.visible = anyBuilt;
    if (anyBuilt) {
      const windLeanX = Math.max(-0.35, Math.min(0.35, state.weather.windX * 0.08));
      const windLeanZ = Math.max(-0.35, Math.min(0.35, state.weather.windZ * 0.08));

      for (let i = 0; i < count; i++) {
        const b = braziers[i];
        const isLit = b.built && b.fuel > 0.2;
        if (isLit) anyLit = true;

        if (!b.built) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.brazierCoreMesh.setMatrixAt(i, this.dummy.matrix);
          this.brazierHaloMesh.setMatrixAt(i, this.dummy.matrix);
          this.brazierHaloOpacityAttr.setX(i, 0);
          for (let s = 0; s < BRAZIER_SHIMMER_PER_UNIT; s++) {
            const sIdx = count + i * BRAZIER_SHIMMER_PER_UNIT + s;
            this.brazierHaloMesh.setMatrixAt(sIdx, this.dummy.matrix);
            this.brazierHaloOpacityAttr.setX(sIdx, 0);
          }
          for (let f = 0; f < 4; f++) {
            this.brazierFlamesMesh.setMatrixAt(i * 4 + f, this.dummy.matrix);
          }
        } else {
          const heat = Math.max(0, Math.min(1.2, b.heatOutput));
          const pulse = 0.88 + 0.12 * Math.sin(this.time * 10.5 + i * 1.9);

          // Glowing coal core inside iron cage basket
          this.dummy.position.set(b.x, 2.62, b.z);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.scale.set(0.54, 0.36, 0.54);
          this.dummy.updateMatrix();
          this.brazierCoreMesh.setMatrixAt(i, this.dummy.matrix);
          if (isLit) {
            this.tmpColor.setRGB(1.0, 0.44 + heat * 0.28 * pulse, 0.1 + heat * 0.12);
          } else {
            this.tmpColor.setHex(0x282c34);
          }
          this.brazierCoreMesh.setColorAt(i, this.tmpColor);

          // Warm additive billboard glow halo + v11.0 rising warm-amber heat-shimmer halos above lit brazier tops
          if (isLit) {
            const haloSize = (2.15 + heat * 1.25) * (0.94 + 0.06 * pulse);
            this.dummy.position.set(b.x, 2.72, b.z);
            this.dummy.rotation.set(0, 0, 0);
            this.dummy.scale.set(haloSize, haloSize, haloSize);
            this.dummy.updateMatrix();
            this.brazierHaloMesh.setMatrixAt(i, this.dummy.matrix);
            this.brazierHaloOpacityAttr.setX(i, (0.36 + heat * 0.3) * pulse);
            this.brazierHaloColorAttr.setXYZ(i, 1.0, 0.54, 0.14);

            for (let s = 0; s < BRAZIER_SHIMMER_PER_UNIT; s++) {
              const sIdx = count + i * BRAZIER_SHIMMER_PER_UNIT + s;
              const phase = (this.time * (0.48 + s * 0.11) + i * 0.29 + s * 0.5) % 1.0;
              const env = Math.sin(phase * Math.PI);
              const swayX = Math.sin(this.time * 4.2 + i * 2.1 + s * 3.1) * 0.14 * phase;
              const swayZ = Math.cos(this.time * 3.7 + i * 1.7 + s * 2.6) * 0.14 * phase;
              const shimmerScale = (0.95 + heat * 0.45) * (0.75 + phase * 0.72);
              this.dummy.position.set(
                b.x + windLeanX * phase * 0.85 + swayX,
                2.98 + phase * (1.35 + heat * 0.45),
                b.z + windLeanZ * phase * 0.85 + swayZ,
              );
              this.dummy.rotation.set(0, 0, 0);
              this.dummy.scale.set(shimmerScale, shimmerScale, shimmerScale);
              this.dummy.updateMatrix();
              this.brazierHaloMesh.setMatrixAt(sIdx, this.dummy.matrix);
              this.brazierHaloOpacityAttr.setX(sIdx, Math.min(0.36, env * env * (0.18 + heat * 0.18)));
              this.brazierHaloColorAttr.setXYZ(sIdx, 1.0, 0.60 - phase * 0.16, 0.18 - phase * 0.06);
            }
          } else {
            this.dummy.position.set(0, -100, 0);
            this.dummy.scale.set(0, 0, 0);
            this.dummy.updateMatrix();
            this.brazierHaloMesh.setMatrixAt(i, this.dummy.matrix);
            this.brazierHaloOpacityAttr.setX(i, 0);
            for (let s = 0; s < BRAZIER_SHIMMER_PER_UNIT; s++) {
              const sIdx = count + i * BRAZIER_SHIMMER_PER_UNIT + s;
              this.brazierHaloMesh.setMatrixAt(sIdx, this.dummy.matrix);
              this.brazierHaloOpacityAttr.setX(sIdx, 0);
            }
          }

          // 4 pooled leaping flame tongues inside & above firebox
          for (let f = 0; f < 4; f++) {
            const idx = i * 4 + f;
            if (!isLit) {
              this.dummy.position.set(0, -100, 0);
              this.dummy.scale.set(0, 0, 0);
              this.dummy.rotation.set(0, 0, 0);
              this.dummy.updateMatrix();
              this.brazierFlamesMesh.setMatrixAt(idx, this.dummy.matrix);
            } else {
              const phase = this.time * 13.5 + i * 2.3 + f * 1.6;
              const angle = (f * Math.PI) / 2 + 0.4;
              const ox = Math.cos(angle) * 0.13;
              const oz = Math.sin(angle) * 0.13;
              const leap = 0.72 + Math.sin(phase) * 0.28 + Math.cos(phase * 0.6) * 0.14;
              const fh = (0.36 + heat * 0.36) * leap;
              const fw = 0.18 + heat * 0.09;
              this.dummy.position.set(b.x + ox, 2.76 + fh * 0.3, b.z + oz);
              this.dummy.rotation.set(
                windLeanZ + Math.cos(phase) * 0.14,
                0,
                -windLeanX + Math.sin(phase) * 0.14,
              );
              this.dummy.scale.set(fw, fh, fw);
              this.dummy.updateMatrix();
              this.brazierFlamesMesh.setMatrixAt(idx, this.dummy.matrix);
            }
          }
        }
      }

      this.brazierCoreMesh.instanceMatrix.needsUpdate = true;
      if (this.brazierCoreMesh.instanceColor) this.brazierCoreMesh.instanceColor.needsUpdate = true;
      this.brazierFlamesMesh.visible = anyLit;
      this.brazierHaloMesh.visible = anyLit;
      if (anyLit) {
        this.brazierFlamesMesh.instanceMatrix.needsUpdate = true;
        this.brazierHaloMesh.instanceMatrix.needsUpdate = true;
        this.brazierHaloOpacityAttr.needsUpdate = true;
        this.brazierHaloColorAttr.needsUpdate = true;
      }
    } else {
      this.brazierFlamesMesh.visible = false;
      this.brazierHaloMesh.visible = false;
    }

    // Assign the 2 shared cheap non-shadow PointLights to the 2 nearest built & lit braziers (zero allocations)
    const px = state.player.x;
    const pz = state.player.z;
    for (let i = 0; i < count; i++) {
      this.brazierSortIndices[i] = i;
    }
    // Insertion sort 4 indices by squared distance to player (built & lit prioritized first)
    for (let i = 1; i < count; i++) {
      const key = this.brazierSortIndices[i];
      const bk = braziers[key];
      const keyScore =
        bk.built && bk.fuel > 0.2
          ? (bk.x - px) * (bk.x - px) + (bk.z - pz) * (bk.z - pz)
          : 1e9;
      let j = i - 1;
      while (j >= 0) {
        const bj = braziers[this.brazierSortIndices[j]];
        const jScore =
          bj.built && bj.fuel > 0.2
            ? (bj.x - px) * (bj.x - px) + (bj.z - pz) * (bj.z - pz)
            : 1e9;
        if (jScore <= keyScore) break;
        this.brazierSortIndices[j + 1] = this.brazierSortIndices[j];
        j--;
      }
      this.brazierSortIndices[j + 1] = key;
    }

    for (let l = 0; l < this.brazierLights.length; l++) {
      const light = this.brazierLights[l];
      const idx = l < count ? this.brazierSortIndices[l] : -1;
      const b = idx >= 0 ? braziers[idx] : undefined;
      if (b && b.built && b.fuel > 0.2) {
        const heat = Math.max(0.15, Math.min(1.2, b.heatOutput));
        const flick = 0.9 + 0.1 * Math.sin(this.time * 14.5 + l * 3.1);
        light.position.set(b.x, 2.9, b.z);
        light.intensity = (2.1 + heat * 3.8) * flick;
        light.distance = 10.5 + heat * 3.2;
      } else {
        light.intensity = 0;
      }
    }
  }

  private updateRadioTower(state: GameStateSnapshot, dt: number): void {
    const built = state.facilities.radioTower;
    if (built !== this.lastRadioTowerBuilt) {
      this.lastRadioTowerBuilt = built;
      if (built) {
        this.radioPopTimer = 0.55;
        this.radioPulseTimer = 0.4;
      }
    }

    this.radioTowerRoot.visible = built;
    if (!built) return;

    // Pop-in animation on build
    if (this.radioPopTimer > 0) {
      this.radioPopTimer = Math.max(0, this.radioPopTimer - dt);
      const s = 1 + Math.sin((this.radioPopTimer / 0.55) * Math.PI) * 0.14;
      this.radioTowerRoot.scale.set(1, s, 1);
    } else {
      this.radioTowerRoot.scale.set(1, 1, 1);
    }

    // Slowly rotating radar receiver dish
    this.radioDishPivot.rotation.y += dt * 0.95;

    // Blinking red aviation warning beacon at the tip
    const strobe = Math.sin(this.time * 5.2) > 0.25;
    this.radioBeaconMat.color.setHex(strobe ? 0xff2424 : 0x450a0a);
    this.radioBeaconMesh.scale.setScalar(strobe ? 0.27 : 0.2);

    // Periodic subtle cyan-amber expanding radar pulse ring (reusing pooled pulseRingMesh!)
    this.radioPulseTimer -= dt;
    if (this.radioPulseTimer <= 0) {
      this.radioPulseTimer = 4.4;
      const isCyan = Math.floor(this.time / 4.4) % 2 === 0;
      this.spawnPulseRing(1.85, 6.6, -3.35, isCyan ? 0x38bdf8 : 0xfbbf24, 11.5);
    }
  }

  private updateWindows(state: GameStateSnapshot, dt: number): void {
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 7.5);
    const outsideCold = Math.max(0, Math.min(1, (-state.weather.outsideTempC - 20) / 65));
    const insideCold = Math.max(0, Math.min(1, (16 - state.weather.insideTempC) / 26));
    const heat = Math.max(0, Math.min(1.5, state.furnace.heatOutput));
    const flare = Math.max(0, state.furnace.stokeFlare);
    const warmthUniform = Math.max(
      0.08,
      Math.min(1.5, heat * 0.95 + flare * 0.9 + this.stokeMeltPulse * 0.35),
    );
    const frostLerp = 1 - Math.exp(-3.4 * dt);

    for (const ws of state.windows) {
      const rig = this.windows.get(ws.id);
      if (!rig) continue;

      if (rig.repairMeltPulse > 0) {
        rig.repairMeltPulse = Math.max(0, rig.repairMeltPulse - dt * 0.34);
      }

      const damageFactor = ws.broken ? 1.0 : Math.max(0, Math.min(1, (100 - ws.integrity) / 100));
      const heatMelt = Math.min(0.9, heat * 0.44 + flare * 0.65);
      const rawFrost = Math.max(
        0.04,
        Math.min(
          1.0,
          0.18 +
            outsideCold * 0.48 +
            insideCold * 0.42 +
            damageFactor * 0.36 -
            heatMelt * 0.52 -
            this.stokeMeltPulse * 0.46 -
            rig.repairMeltPulse * 0.58,
        ),
      );

      rig.currentFrost += (rawFrost - rig.currentFrost) * frostLerp;
      const targetBroken = ws.broken ? 1.0 : 0.0;
      rig.currentBroken += (targetBroken - rig.currentBroken) * (1 - Math.exp(-10 * dt));

      // Drive live GLSL frost creep shader uniforms
      rig.frostMat.uniforms.uFrost.value = rig.currentFrost;
      rig.frostMat.uniforms.uWarmth.value = warmthUniform + rig.repairMeltPulse * 0.35;
      rig.frostMat.uniforms.uBroken.value = rig.currentBroken;
      rig.frostMat.uniforms.uTime.value = this.time;

      rig.shardsMesh.visible = ws.broken;
      rig.alertFrameMesh.visible = ws.broken;

      if (rig.side === 'south_east') {
        const cut = this.cutawayAlpha;
        rig.root.visible = ws.broken || cut < 0.78;
        rig.frostMat.uniforms.uOpacity.value = ws.broken ? 1.0 : Math.max(0, 1 - cut * 1.25);
        if (ws.broken && cut > 0.02) {
          // Compact glowing sill indicator during cutaway so the south window never floats over the lowered wall
          const scaleY = 1 - cut * 0.74;
          rig.root.scale.set(1, scaleY, 1);
          rig.root.position.y = 1.62 - cut * 1.05;
        } else {
          rig.root.scale.set(1, 1, 1);
          rig.root.position.y = 1.62;
        }
      } else {
        rig.frostMat.uniforms.uOpacity.value = 1.0;
      }

      if (ws.broken) {
        rig.alertFrameMat.color.setHex(pulse > 0.5 ? 0xef4444 : 0x38bdf8);
        rig.alertFrameMat.opacity = 0.55 + pulse * 0.45;

        rig.mistTimer -= dt;
        if (rig.mistTimer <= 0) {
          rig.mistTimer = 0.14;
          const spreadA = (Math.random() - 0.5) * 0.9;
          const spreadY = (Math.random() - 0.5) * 0.7;
          const speed = 1.65 + Math.random() * 1.05;
          this.spawnPuff(
            rig.x + (rig.inwardZ !== 0 ? spreadA : rig.inwardX * 0.15),
            1.62 + spreadY,
            rig.z + (rig.inwardX !== 0 ? spreadA : rig.inwardZ * 0.15),
            rig.inwardX * speed + (Math.random() - 0.5) * 0.4,
            -0.35 + (Math.random() - 0.5) * 0.25,
            rig.inwardZ * speed + (Math.random() - 0.5) * 0.4,
            0.42 + Math.random() * 0.25,
            1.05,
            1.15 + Math.random() * 0.55,
            0.52,
            0x7dd3fc,
            false,
          );
        }
      }

      const visiblePlanks =
        ws.planksApplied > 0 ? Math.min(4, Math.max(2, ws.planksApplied * 2)) : 0;
      rig.planksMesh.count = visiblePlanks;
      rig.planksMesh.visible = visiblePlanks > 0;
      rig.nailsMesh.count = visiblePlanks * 2;
      rig.nailsMesh.visible = visiblePlanks > 0;
    }
  }

  private updateStockpile(state: GameStateSnapshot, dt: number): void {
    const counts: Record<ResourceType, number> = {
      coal:
        state.stockpile.coal <= 0
          ? 0
          : Math.min(8, Math.max(1, Math.ceil(state.stockpile.coal / 2.5))),
      wood:
        state.stockpile.wood <= 0
          ? 0
          : Math.min(8, Math.max(1, Math.ceil(state.stockpile.wood / 2.5))),
      food:
        state.stockpile.food <= 0
          ? 0
          : Math.min(6, Math.max(1, Math.ceil(state.stockpile.food / 2.0))),
      meds:
        state.stockpile.meds <= 0
          ? 0
          : Math.min(6, Math.max(1, Math.ceil(state.stockpile.meds / 1.5))),
    };

    const lerp = 1 - Math.exp(-9 * dt);
    let coalDirty = false;
    let woodDirty = false;
    let foodDirty = false;
    let medsDirty = false;

    for (const slot of this.stockpileSlots) {
      const target = slot.slotIndex < counts[slot.type] ? 1 : 0;
      slot.targetScale = target;
      const prev = slot.currentScale;
      slot.currentScale += (target - slot.currentScale) * lerp;
      if (slot.currentScale < 0.015 && target === 0) {
        slot.currentScale = 0;
      } else if (Math.abs(slot.currentScale - target) < 0.002) {
        slot.currentScale = target;
      }

      if (slot.currentScale === prev) continue;

      const s = slot.currentScale;
      const [px, py, pz] = slot.pos;
      const idx = slot.slotIndex;

      if (slot.type === 'coal') {
        coalDirty = true;
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.position.set(px, py, pz);
        this.dummy.scale.setScalar(s);
        this.dummy.updateMatrix();
        this.coalSacksMesh.setMatrixAt(idx, this.dummy.matrix);

        this.dummy.position.set(px, py + 0.18 * s, pz);
        this.dummy.scale.setScalar(s);
        this.dummy.updateMatrix();
        this.coalLumpsMesh.setMatrixAt(idx, this.dummy.matrix);
      } else if (slot.type === 'wood') {
        woodDirty = true;
        const cosY = Math.cos(slot.rotY);
        const sinY = Math.sin(slot.rotY);
        for (let k = 0; k < 2; k++) {
          const oz = (k === 0 ? -0.09 : 0.09) * s;
          this.dummy.position.set(px + sinY * oz, py, pz + cosY * oz);
          this.dummy.rotation.set(0, slot.rotY, Math.PI / 2);
          this.dummy.scale.setScalar(s);
          this.dummy.updateMatrix();
          this.woodLogsMesh.setMatrixAt(idx * 2 + k, this.dummy.matrix);
        }
      } else if (slot.type === 'food') {
        foodDirty = true;
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.position.set(px, py, pz);
        this.dummy.scale.set(0.38 * s, 0.28 * s, 0.34 * s);
        this.dummy.updateMatrix();
        this.foodCratesMesh.setMatrixAt(idx * 2, this.dummy.matrix);

        this.dummy.scale.set(0.4 * s, 0.06 * s, 0.36 * s);
        this.dummy.updateMatrix();
        this.foodCratesMesh.setMatrixAt(idx * 2 + 1, this.dummy.matrix);
      } else if (slot.type === 'meds') {
        medsDirty = true;
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.position.set(px, py, pz);
        this.dummy.scale.set(0.34 * s, 0.22 * s, 0.26 * s);
        this.dummy.updateMatrix();
        this.medkitsMesh.setMatrixAt(idx * 3, this.dummy.matrix);

        this.dummy.position.set(px, py + 0.115 * s, pz);
        this.dummy.scale.set(0.14 * s, 0.025 * s, 0.045 * s);
        this.dummy.updateMatrix();
        this.medkitsMesh.setMatrixAt(idx * 3 + 1, this.dummy.matrix);

        this.dummy.scale.set(0.045 * s, 0.025 * s, 0.14 * s);
        this.dummy.updateMatrix();
        this.medkitsMesh.setMatrixAt(idx * 3 + 2, this.dummy.matrix);
      }
    }

    if (coalDirty) {
      this.coalSacksMesh.instanceMatrix.needsUpdate = true;
      this.coalLumpsMesh.instanceMatrix.needsUpdate = true;
    }
    if (woodDirty) this.woodLogsMesh.instanceMatrix.needsUpdate = true;
    if (foodDirty) this.foodCratesMesh.instanceMatrix.needsUpdate = true;
    if (medsDirty) this.medkitsMesh.instanceMatrix.needsUpdate = true;
  }

  private spawnChimneySpark(
    windX: number,
    windZ: number,
    burst = false,
    furnaceLevel: FacilityTier = this.lastFurnaceLevel,
    flare = 0,
  ): void {
    const idx = this.chimneySparkCursor;
    this.chimneySparkCursor = (this.chimneySparkCursor + 1) % CHIMNEY_SPARK_POOL_SIZE;
    const p = this.chimneySparkPool[idx];

    const baseWindX = windX === 0 && windZ === 0 ? -3.4 : windX;
    const baseWindZ = windX === 0 && windZ === 0 ? 1.8 : windZ;
    const tier = Math.max(0, Math.min(3, furnaceLevel - 1));
    const flareBoost = Math.max(0, Math.min(1, flare));

    // Longer lifespan & wider wind-swept scatter so crisp glowing embers dance across the blizzard sky without clumping
    p.maxLife = (burst ? 2.15 : 2.45) + tier * 0.35 + flareBoost * 0.35 + Math.random() * 1.25;
    p.life = p.maxLife;
    p.x = BUNKER_BOUNDS.furnaceX + (Math.random() - 0.5) * 0.56;
    p.y = 5.58 + Math.random() * 0.34;
    p.z = BUNKER_BOUNDS.furnaceZ + (Math.random() - 0.5) * 0.56;
    const windCarry = 0.72 + tier * 0.1 + Math.random() * 0.45;
    p.vx = baseWindX * windCarry + (Math.random() - 0.5) * (burst ? 2.4 : 1.55);
    p.vy =
      (burst ? 2.85 : 1.95) +
      tier * 0.32 +
      flareBoost * 0.65 +
      Math.random() * (burst ? 1.5 : 1.15);
    p.vz = baseWindZ * windCarry + (Math.random() - 0.5) * (burst ? 2.4 : 1.55);
    p.baseScale =
      (burst ? 0.92 : 0.65) + tier * 0.1 + flareBoost * 0.16 + Math.random() * 0.46;

    const hot = Math.random();
    const goldThreshold = 0.78 - tier * 0.04 - flareBoost * 0.08;
    if (hot > goldThreshold) {
      // Warm incandescent amber-gold spark core
      p.r = 1.0;
      p.g = 0.76;
      p.b = 0.24;
    } else if (hot > 0.28) {
      // Vivid glowing ember orange
      p.r = 1.0;
      p.g = 0.46;
      p.b = 0.08;
    } else {
      // Deep fiery crimson-orange ember
      p.r = 0.98;
      p.g = 0.24;
      p.b = 0.04;
    }
  }

  private spawnBrazierSpark(
    bx: number,
    bz: number,
    windX: number,
    windZ: number,
    burst = false,
  ): void {
    const idx = this.brazierSparkCursor;
    this.brazierSparkCursor = (this.brazierSparkCursor + 1) % BRAZIER_SPARK_POOL_SIZE;
    const p = this.brazierSparkPool[idx];

    const baseWindX = windX === 0 && windZ === 0 ? -3.2 : windX;
    const baseWindZ = windX === 0 && windZ === 0 ? 1.6 : windZ;

    p.maxLife = (burst ? 1.25 : 1.45) + Math.random() * 0.9;
    p.life = p.maxLife;
    p.x = bx + (Math.random() - 0.5) * 0.46;
    p.y = 2.74 + Math.random() * 0.18;
    p.z = bz + (Math.random() - 0.5) * 0.46;
    p.vx = baseWindX * (0.42 + Math.random() * 0.24) + (Math.random() - 0.5) * (burst ? 1.2 : 0.58);
    p.vy = (burst ? 2.25 : 1.42) + Math.random() * (burst ? 1.35 : 0.95);
    p.vz = baseWindZ * (0.42 + Math.random() * 0.24) + (Math.random() - 0.5) * (burst ? 1.2 : 0.58);
    p.baseScale = (burst ? 1.05 : 0.72) + Math.random() * 0.56;

    const hot = Math.random();
    if (hot > 0.62) {
      p.r = 1.0;
      p.g = 0.82;
      p.b = 0.34;
    } else if (hot > 0.22) {
      p.r = 1.0;
      p.g = 0.54;
      p.b = 0.12;
    } else {
      p.r = 1.0;
      p.g = 0.34;
      p.b = 0.06;
    }
  }

  private updateChimneySparks(state: GameStateSnapshot, dt: number): void {
    const windX = state.weather.windX === 0 && state.weather.windZ === 0 ? -3.4 : state.weather.windX;
    const windZ = state.weather.windX === 0 && state.weather.windZ === 0 ? 1.8 : state.weather.windZ;
    const furnaceLevel = state.facilities.furnace;
    const tier = Math.max(0, Math.min(3, furnaceLevel - 1));
    const heat = Math.max(0.15, Math.min(1.5, state.furnace.heatOutput));
    const flare = Math.max(0, Math.min(1.0, state.furnace.stokeFlare));

    // Scale additive ember glow intensity with furnace level (Lv1->Lv4) & stokeFlare without clipping to white blobs
    this.chimneySparkMat.uniforms.uBoost.value = 1.48 + tier * 0.18 + flare * 0.45;

    // Emit rising glowing embers from chimney top whenever furnace fuel > 5 (visible closed OR cutaway)
    if (state.furnace.fuel > 5) {
      const tierMult = 0.72 + tier * 0.34;
      const rate = (7.5 + heat * 7.5) * tierMult + flare * 13.0;
      const interval = 1 / rate;
      this.chimneySparkEmitTimer -= dt;
      let spawned = 0;
      while (this.chimneySparkEmitTimer <= 0 && spawned < 4) {
        this.chimneySparkEmitTimer += interval;
        this.spawnChimneySpark(windX, windZ, flare > 0.28, furnaceLevel, flare);
        spawned++;
      }
      if (this.chimneySparkEmitTimer < -interval) {
        this.chimneySparkEmitTimer = 0;
      }
    }

    let aliveCount = 0;
    let dirty = false;
    const windPull = Math.min(1, dt * 1.25);
    const downwindMult = 1.12 + tier * 0.14;
    const targetWx = windX * downwindMult;
    const targetWz = windZ * downwindMult;

    for (let i = 0; i < CHIMNEY_SPARK_POOL_SIZE; i++) {
      const p = this.chimneySparkPool[i];
      if (p.life > 0) {
        dirty = true;
        p.life -= dt;
        if (p.life <= 0) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.chimneySparkMesh.setMatrixAt(i, this.dummy.matrix);
          this.chimneySparkOpacityAttr.setX(i, 0);
        } else {
          aliveCount++;
          const ratio = p.life / p.maxLife;
          const ageNorm = 1 - ratio;
          // Sweep high & far downwind across the blizzard sky with lively buoyant curl
          p.vx += (targetWx - p.vx) * windPull;
          p.vz += (targetWz - p.vz) * windPull;
          p.vy = Math.max(0.85, p.vy - dt * 0.22);

          p.x += (p.vx + Math.sin(this.time * 6.4 + p.seed) * 1.25) * dt;
          p.y += p.vy * dt;
          p.z += (p.vz + Math.cos(this.time * 5.8 + p.seed) * 1.15) * dt;

          const fadeIn = Math.min(1, ageNorm / 0.1);
          const fadeOut = Math.pow(ratio, 0.85);
          const flicker = 0.78 + 0.22 * Math.sin(this.time * 22.0 + p.seed * 3.1);
          const sc = p.baseScale * (0.42 + ratio * 0.72);

          this.dummy.position.set(p.x, p.y, p.z);
          this.dummy.scale.set(sc * 0.72, sc * 1.25, sc * 0.72);
          this.dummy.rotation.set(this.time * 4.2 + p.seed, this.time * 5.8 + p.seed, 0.38);
          this.dummy.updateMatrix();
          this.chimneySparkMesh.setMatrixAt(i, this.dummy.matrix);

          // Stay vividly orange-amber as embers drift downwind and cool softly
          const cool = 0.56 + 0.44 * ratio;
          this.chimneySparkOpacityAttr.setX(i, Math.min(0.84, fadeIn * fadeOut * flicker * 0.84));
          this.chimneySparkColorAttr.setXYZ(i, p.r, p.g * cool, p.b * (0.18 + 0.82 * ratio));
        }
      }
    }

    this.chimneySparksActive = aliveCount;
    this.chimneySparkMesh.visible = aliveCount > 0;
    if (dirty) {
      this.chimneySparkMesh.instanceMatrix.needsUpdate = true;
      this.chimneySparkOpacityAttr.needsUpdate = true;
      this.chimneySparkColorAttr.needsUpdate = true;
    }
  }

  private updateBrazierSparks(state: GameStateSnapshot, dt: number): void {
    const braziers = state.braziers;
    const count = Math.min(braziers.length, BRAZIER_BLUEPRINTS.length);
    const windX = state.weather.windX === 0 && state.weather.windZ === 0 ? -3.2 : state.weather.windX;
    const windZ = state.weather.windX === 0 && state.weather.windZ === 0 ? 1.6 : state.weather.windZ;

    let litCount = 0;
    for (let i = 0; i < count; i++) {
      if (braziers[i].built && braziers[i].fuel > 0.2) {
        litCount++;
      }
    }

    if (litCount > 0) {
      // Scale total emission across all lit outdoor braziers up to 44 pooled sparks
      const rate = Math.min(30, litCount * 7.2);
      const interval = 1 / rate;
      this.brazierSparkEmitTimer -= dt;
      let spawned = 0;
      while (this.brazierSparkEmitTimer <= 0 && spawned < 4) {
        this.brazierSparkEmitTimer += interval;
        // Round-robin pick next lit brazier (zero heap allocations)
        for (let step = 0; step < count; step++) {
          const idx = (this.brazierSparkSiteCursor + step) % count;
          const b = braziers[idx];
          if (b.built && b.fuel > 0.2) {
            this.brazierSparkSiteCursor = (idx + 1) % count;
            this.spawnBrazierSpark(b.x, b.z, windX, windZ, false);
            break;
          }
        }
        spawned++;
      }
      if (this.brazierSparkEmitTimer < -interval) {
        this.brazierSparkEmitTimer = 0;
      }
    }

    let anyAlive = false;
    let dirty = false;
    const windPull = Math.min(1, dt * 1.55);
    const targetWx = windX * 0.68;
    const targetWz = windZ * 0.68;

    for (let i = 0; i < BRAZIER_SPARK_POOL_SIZE; i++) {
      const p = this.brazierSparkPool[i];
      if (p.life > 0) {
        dirty = true;
        p.life -= dt;
        if (p.life <= 0) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.brazierSparkMesh.setMatrixAt(i, this.dummy.matrix);
          this.brazierSparkOpacityAttr.setX(i, 0);
        } else {
          anyAlive = true;
          const ratio = p.life / p.maxLife;
          const ageNorm = 1 - ratio;
          p.vx += (targetWx - p.vx) * windPull;
          p.vz += (targetWz - p.vz) * windPull;
          p.vy = Math.max(0.45, p.vy - dt * 0.32);

          p.x += (p.vx + Math.sin(this.time * 8.4 + p.seed) * 0.42) * dt;
          p.y += p.vy * dt;
          p.z += (p.vz + Math.cos(this.time * 7.6 + p.seed) * 0.38) * dt;

          const fadeIn = Math.min(1, ageNorm / 0.12);
          const fadeOut = Math.pow(ratio, 0.85);
          const flicker = 0.82 + 0.18 * Math.sin(this.time * 22.0 + p.seed * 2.7);
          const sc = p.baseScale * (0.32 + ratio * 0.84);

          this.dummy.position.set(p.x, p.y, p.z);
          this.dummy.scale.set(sc * 0.85, sc * 1.3, sc * 0.85);
          this.dummy.rotation.set(this.time * 4.8 + p.seed, this.time * 6.0 + p.seed, 0.2);
          this.dummy.updateMatrix();
          this.brazierSparkMesh.setMatrixAt(i, this.dummy.matrix);

          const cool = 0.6 + 0.4 * ratio;
          this.brazierSparkOpacityAttr.setX(i, Math.min(1, fadeIn * fadeOut * flicker * 0.94));
          this.brazierSparkColorAttr.setXYZ(i, p.r, p.g * cool, p.b * ratio);
        }
      }
    }

    this.brazierSparkMesh.visible = anyAlive;
    if (dirty) {
      this.brazierSparkMesh.instanceMatrix.needsUpdate = true;
      this.brazierSparkOpacityAttr.needsUpdate = true;
      this.brazierSparkColorAttr.needsUpdate = true;
    }
  }

  private updateVfxPools(dt: number): void {
    // 1. Update Embers
    let anyEmber = false;
    let emberDirty = false;
    for (let i = 0; i < EMBER_POOL_SIZE; i++) {
      const p = this.emberPool[i];
      if (p.life > 0) {
        emberDirty = true;
        p.life -= dt;
        if (p.life <= 0) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.emberMesh.setMatrixAt(i, this.dummy.matrix);
          this.emberOpacityAttr.setX(i, 0);
        } else {
          anyEmber = true;
          const ratio = p.life / p.maxLife;
          p.x += p.vx * dt + Math.sin(this.time * 8.5 + p.seed) * 0.16 * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt + Math.cos(this.time * 7.2 + p.seed) * 0.12 * dt;
          const sc = p.baseScale * (0.35 + ratio * 0.85);
          this.dummy.position.set(p.x, p.y, p.z);
          this.dummy.scale.setScalar(sc);
          this.dummy.rotation.set(this.time * 4 + p.seed, this.time * 6 + p.seed, 0);
          this.dummy.updateMatrix();
          this.emberMesh.setMatrixAt(i, this.dummy.matrix);
          this.emberOpacityAttr.setX(i, Math.min(1, ratio * 1.45));
          this.emberColorAttr.setXYZ(i, p.r, p.g, p.b);
        }
      }
    }
    this.emberMesh.visible = anyEmber;
    if (emberDirty) {
      this.emberMesh.instanceMatrix.needsUpdate = true;
      this.emberOpacityAttr.needsUpdate = true;
      this.emberColorAttr.needsUpdate = true;
    }

    // 2. Update Shared Billboard Puffs (window cold mist + chimney smoke)
    let anyPuff = false;
    let puffDirty = false;
    for (let i = 0; i < PUFF_POOL_SIZE; i++) {
      const p = this.puffPool[i];
      if (p.life > 0) {
        puffDirty = true;
        p.life -= dt;
        if (p.life <= 0) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.puffMesh.setMatrixAt(i, this.dummy.matrix);
          this.puffOpacityAttr.setX(i, 0);
        } else {
          anyPuff = true;
          const prog = 1 - p.life / p.maxLife;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          const sc = p.startScale + prog * p.growScale;
          this.dummy.position.set(p.x, p.y, p.z);
          this.dummy.scale.set(sc, sc, sc);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.puffMesh.setMatrixAt(i, this.dummy.matrix);
          const damp = p.cutawayDamp ? 1 - this.cutawayAlpha * 0.8 : 1;
          this.puffOpacityAttr.setX(i, Math.sin(prog * Math.PI) * p.maxOpacity * damp);
          this.puffColorAttr.setXYZ(i, p.r, p.g, p.b);
        }
      }
    }
    this.puffMesh.visible = anyPuff;
    if (puffDirty) {
      this.puffMesh.instanceMatrix.needsUpdate = true;
      this.puffOpacityAttr.needsUpdate = true;
      this.puffColorAttr.needsUpdate = true;
    }

    // 3. Update Bursts
    let anyBurst = false;
    let burstDirty = false;
    for (let i = 0; i < BURST_POOL_SIZE; i++) {
      const b = this.burstPool[i];
      if (b.life > 0) {
        burstDirty = true;
        b.life -= dt;
        if (b.life <= 0) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.burstMesh.setMatrixAt(i, this.dummy.matrix);
        } else {
          anyBurst = true;
          b.vy -= b.gravity * dt;
          b.x += b.vx * dt;
          b.y = Math.max(0.08, b.y + b.vy * dt);
          b.z += b.vz * dt;
          b.rx += b.rotSpeed * dt;
          b.ry += b.rotSpeed * 0.7 * dt;
          const sc = b.baseScale * Math.max(0.05, b.life / b.maxLife);
          this.dummy.position.set(b.x, b.y, b.z);
          this.dummy.rotation.set(b.rx, b.ry, 0);
          this.dummy.scale.setScalar(sc);
          this.dummy.updateMatrix();
          this.burstMesh.setMatrixAt(i, this.dummy.matrix);
        }
      }
    }
    this.burstMesh.visible = anyBurst;
    if (burstDirty) {
      this.burstMesh.instanceMatrix.needsUpdate = true;
    }

    // 4. Update Pulse Rings
    let anyRing = false;
    let ringDirty = false;
    for (let i = 0; i < PULSE_RING_POOL_SIZE; i++) {
      const r = this.pulseRingPool[i];
      if (r.life > 0) {
        ringDirty = true;
        r.life -= dt;
        if (r.life <= 0) {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.pulseRingMesh.setMatrixAt(i, this.dummy.matrix);
          this.pulseRingOpacityAttr.setX(i, 0);
        } else {
          anyRing = true;
          const prog = 1 - r.life / r.maxLife;
          const sc = 0.6 + prog * r.maxScale;
          this.dummy.position.set(r.x, r.y, r.z);
          if (r.vertical) {
            this.dummy.rotation.set(0, r.rotY, 0);
          } else {
            this.dummy.rotation.set(-Math.PI / 2, 0, 0);
          }
          this.dummy.scale.setScalar(sc);
          this.dummy.updateMatrix();
          this.pulseRingMesh.setMatrixAt(i, this.dummy.matrix);
          this.pulseRingOpacityAttr.setX(i, (1 - prog) * 0.85);
          this.pulseRingColorAttr.setXYZ(i, r.r, r.g, r.b);
        }
      }
    }
    this.pulseRingMesh.visible = anyRing;
    if (ringDirty) {
      this.pulseRingMesh.instanceMatrix.needsUpdate = true;
      this.pulseRingOpacityAttr.needsUpdate = true;
      this.pulseRingColorAttr.needsUpdate = true;
    }
  }

  private updateRescueHelicopter(state: GameStateSnapshot, dt: number): void {
    const isVictory = state.mode === 'victory';
    this.heliRoot.visible = isVictory;
    this.heliGroundSpot.visible = isVictory;
    this.heliBoardingRing.visible = isVictory;
    if (!isVictory) return;

    const padX = state.boarding?.padX ?? RESCUE_LANDING.padX;
    const padZ = state.boarding?.padZ ?? RESCUE_LANDING.padZ;
    HELI_HOVER.set(padX - 0.9, 4.4, padZ - 0.8);
    HELI_TOUCHDOWN.set(padX, 0.25, padZ);

    const landT = Math.max(0, Math.min(1, state.boarding ? state.boarding.heliLanded : state.rescueTimer));

    // Two-stage dramatic landing: swoop-in approach -> low hover flare -> cushioned skid touchdown on front snow lawn!
    if (landT < 0.55) {
      const p = landT / 0.55;
      const easeIn = 1 - Math.pow(1 - p, 3);
      this.heliRoot.position.lerpVectors(HELI_START, HELI_HOVER, easeIn);
    } else {
      const p = (landT - 0.55) / 0.45;
      const easeTouch = p * p * (3 - 2 * p);
      this.heliRoot.position.lerpVectors(HELI_HOVER, HELI_TOUCHDOWN, easeTouch);
    }

    // Damp hover bob smoothly to 0 as skids touch down onto the snow
    const airborne = Math.max(0, 1 - Math.max(0, (landT - 0.65) / 0.35));
    const hoverBob = Math.sin(this.time * 2.8) * 0.24 * airborne;
    const hoverSwayX = Math.sin(this.time * 1.4) * 0.35 * airborne;
    this.heliRoot.position.y += hoverBob;
    this.heliRoot.position.x += hoverSwayX;

    // Settle cleanly at ~55deg (0.96 rad) 3/4 silhouette so fuselage, skids, open boarding doorway & rotors are crystal clear
    const targetYaw = 0.96; // ~55 deg
    const approachYaw = Math.atan2(padX - HELI_START.x, padZ - HELI_START.z);
    const yawEase = 1 - Math.pow(1 - Math.min(1, landT * 1.35), 2);
    const flarePitch =
      landT < 0.55
        ? 0.22 * (1 - landT / 0.55)
        : -0.14 * Math.sin(((landT - 0.55) / 0.45) * Math.PI);
    const rollSway = Math.cos(this.time * 1.4) * 0.06 * airborne;

    this.heliRoot.rotation.set(
      flarePitch + Math.sin(this.time * 2.1) * 0.02 * airborne,
      approachYaw * (1 - yawEase) + targetYaw * yawEase,
      rollSway,
    );

    this.heliMainRotor.rotation.y += dt * 28;
    this.heliTailRotor.rotation.x += dt * 42;

    // Update batched Nav Beacons & Searchlight bulb colors (1 draw call!)
    const strobe = Math.sin(this.time * 12) > 0.2;
    const tailStrobe = Math.sin(this.time * 18) > 0.65;
    this.heliBeaconsMesh.setColorAt(0, this.tmpColor.setHex(strobe ? 0xff2e2e : 0x450a0a));
    this.heliBeaconsMesh.setColorAt(1, this.tmpColor.setHex(!strobe ? 0x22ff66 : 0x064e3b));
    this.heliBeaconsMesh.setColorAt(2, this.tmpColor.setHex(tailStrobe ? 0xffffff : 0x475569));
    this.heliBeaconsMesh.setColorAt(3, this.tmpColor.setHex(0xfff8cc));
    if (this.heliBeaconsMesh.instanceColor) {
      this.heliBeaconsMesh.instanceColor.needsUpdate = true;
    }

    // Pooled radial snow rotor-wash puffs kicked up across the landing lawn!
    if (landT > 0.32) {
      this.heliRotorWashTimer -= dt;
      if (this.heliRotorWashTimer <= 0) {
        this.heliRotorWashTimer = 0.065;
        const washStrength = Math.min(1, (landT - 0.32) / 0.45);
        for (let w = 0; w < 2; w++) {
          const ang = Math.random() * Math.PI * 2;
          const rStart = 1.35 + Math.random() * 1.25;
          const speed = (2.2 + Math.random() * 2.1) * washStrength;
          this.spawnPuff(
            padX + Math.cos(ang) * rStart,
            0.22 + Math.random() * 0.22,
            padZ + Math.sin(ang) * rStart,
            Math.cos(ang) * speed + state.weather.windX * 0.25,
            0.42 + Math.random() * 0.45,
            Math.sin(ang) * speed + state.weather.windZ * 0.25,
            0.48,
            1.45,
            0.78 + Math.random() * 0.35,
            0.42 * washStrength,
            0xeaf5ff,
            false,
          );
        }
      }
    }

    // Golden searchlight pool & glowing boarding circle centered on (padX, padZ)
    const sweepAmp = (1 - Math.min(1, landT * 1.25)) * 1.6;
    const spotX = padX + Math.sin(this.time * 1.5) * sweepAmp;
    const spotZ = padZ + Math.cos(this.time * 1.1) * sweepAmp;

    this.heliGroundSpot.position.set(spotX, 0.12, spotZ);
    this.heliGroundSpot.scale.setScalar(0.95 + 0.32 * landT);

    this.heliBoardingRing.position.set(padX, 0.14, padZ);
    this.heliBoardingRingMat.uniforms.uTime.value = this.time;
    this.heliBoardingRingMat.uniforms.uLanded.value = landT;

    // Aim volumetric searchlight cone directly at the boarding ground spot
    this.heliRoot.updateMatrixWorld(true);
    this.tmpVecA.set(spotX, 0.12, spotZ);
    this.heliRoot.worldToLocal(this.tmpVecA);
    this.tmpVecB.subVectors(this.tmpVecA, this.heliSearchlightPivot.position);
    const beamDist = Math.max(2.6, this.tmpVecB.length());
    this.tmpVecB.normalize();
    this.heliSearchlightPivot.quaternion.setFromUnitVectors(this.downAxis, this.tmpVecB);
    this.heliSearchlightPivot.scale.set(
      0.75 + 0.28 * landT,
      beamDist / 13.5,
      0.75 + 0.28 * landT,
    );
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
      this.unitCylGeo,
      this.unitHexCylGeo,
      this.unitSphereGeo,
      this.unitConeGeo,
    ]) {
      if (!disposedGeos.has(g)) {
        disposedGeos.add(g);
        g.dispose();
      }
    }
    for (const m of [
      this.wallLv1Mat,
      this.wallLv2Mat,
      this.wallLv3Mat,
      this.wallCutawayLv1Mat,
      this.wallCutawayLv2Mat,
      this.wallCutawayLv3Mat,
      this.roofSnowMat,
      this.roofDriftSnowMat,
      this.eavesMistMat,
      this.eaveDripMat,
      this.eaveIcicleMat,
      this.chimneySparkMat,
      this.windVaneMat,
      this.hitboxMat,
    ]) {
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
