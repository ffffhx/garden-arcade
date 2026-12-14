import * as THREE from 'three';
import { BUNKER_BOUNDS } from '../config';
import { createMulberry32 } from '../prng';
import type { GameStateSnapshot } from '../types';

function createSoftSnowflakeTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.35, 'rgba(232, 245, 255, 0.85)');
    grad.addColorStop(0.7, 'rgba(186, 224, 255, 0.28)');
    grad.addColorStop(1.0, 'rgba(186, 224, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createSpindriftTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    grad.addColorStop(0.0, 'rgba(225, 242, 255, 0.62)');
    grad.addColorStop(0.5, 'rgba(190, 225, 252, 0.26)');
    grad.addColorStop(1.0, 'rgba(160, 205, 245, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function wrapCoord(val: number, center: number, span: number): number {
  const half = span * 0.5;
  let rel = val - center;
  if (rel < -half || rel > half) {
    rel = (((rel + half) % span) + span) % span - half;
  }
  return center + rel;
}

interface ChimneyPuffSlot {
  age: number;
  maxAge: number;
  swirlPhase: number;
  swirlAmp: number;
  baseRadius: number;
  riseSpeed: number;
}

interface StreakParticle {
  x: number;
  y: number;
  z: number;
  speedMul: number;
  length: number;
}

interface VolumetricBeamSlot {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  speedMul: number;
  tiltBias: number;
  yawOffset: number;
}

interface SpindriftStreamSlot {
  x: number;
  y: number;
  z: number;
  length: number;
  width: number;
  speedMul: number;
  phase: number;
}

interface ColdFrontSlot {
  baseAngle: number;
  angularSpeed: number;
  baseRadius: number;
  height: number;
  yOffset: number;
  phase: number;
}

export interface WindRibbonHeatSource {
  x: number;
  z: number;
  heatOutput: number;
}

interface WindRibbonSlot {
  x: number;
  yBase: number;
  z: number;
  length: number;
  width: number;
  speedMul: number;
  phase: number;
  swirlDir: number;
  liftBonus: number;
  heatLift: number;
}

interface DayPalette {
  skyTop: THREE.Color;
  skyHorizon: THREE.Color;
  sunGlow: THREE.Color;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  keyColor: THREE.Color;
  keyIntensity: number;
  rimColor: THREE.Color;
  rimIntensity: number;
  fogDensity: number;
}

const DAY1_DAY: DayPalette = {
  skyTop: new THREE.Color(0x1f3a5c),
  skyHorizon: new THREE.Color(0x527aa6),
  sunGlow: new THREE.Color(0xdbeafe),
  hemiSky: new THREE.Color(0xa9cef2),
  hemiGround: new THREE.Color(0x3a5270),
  hemiIntensity: 0.96,
  keyColor: new THREE.Color(0xdceeff),
  keyIntensity: 1.5,
  rimColor: new THREE.Color(0x7cc8ff),
  rimIntensity: 0.52,
  fogDensity: 0.0112,
};

const DAY1_NIGHT: DayPalette = {
  skyTop: new THREE.Color(0x102038),
  skyHorizon: new THREE.Color(0x28476e),
  sunGlow: new THREE.Color(0x93c5fd),
  hemiSky: new THREE.Color(0x78a8dc),
  hemiGround: new THREE.Color(0x283c57),
  hemiIntensity: 0.76,
  keyColor: new THREE.Color(0x9dc8f8),
  keyIntensity: 0.96,
  rimColor: new THREE.Color(0x60b8f5),
  rimIntensity: 0.56,
  fogDensity: 0.0138,
};

const DAY2_DAY: DayPalette = {
  skyTop: new THREE.Color(0x152c4d),
  skyHorizon: new THREE.Color(0x3b6796),
  sunGlow: new THREE.Color(0xbae6fd),
  hemiSky: new THREE.Color(0x88b9e8),
  hemiGround: new THREE.Color(0x2c4362),
  hemiIntensity: 0.84,
  keyColor: new THREE.Color(0xb2d7ff),
  keyIntensity: 1.2,
  rimColor: new THREE.Color(0x5ec7f8),
  rimIntensity: 0.64,
  fogDensity: 0.0165,
};

const DAY2_NIGHT: DayPalette = {
  skyTop: new THREE.Color(0x0a1932),
  skyHorizon: new THREE.Color(0x20426b),
  sunGlow: new THREE.Color(0x7dd3fc),
  hemiSky: new THREE.Color(0x6ba0db),
  hemiGround: new THREE.Color(0x213652),
  hemiIntensity: 0.7,
  keyColor: new THREE.Color(0x86baf5),
  keyIntensity: 0.86,
  rimColor: new THREE.Color(0x4fc3f7),
  rimIntensity: 0.66,
  fogDensity: 0.0195,
};

const DAY3_DAY: DayPalette = {
  skyTop: new THREE.Color(0x0d2142),
  skyHorizon: new THREE.Color(0x3c6b99),
  sunGlow: new THREE.Color(0xa5e3ff),
  hemiSky: new THREE.Color(0x85c1f5),
  hemiGround: new THREE.Color(0x253e61),
  hemiIntensity: 0.78,
  keyColor: new THREE.Color(0x98ceff),
  keyIntensity: 0.98,
  rimColor: new THREE.Color(0x38bdf8),
  rimIntensity: 0.78,
  fogDensity: 0.0235,
};

const DAY3_NIGHT: DayPalette = {
  skyTop: new THREE.Color(0x07142b),
  skyHorizon: new THREE.Color(0x244c78),
  sunGlow: new THREE.Color(0x7ce8ff),
  hemiSky: new THREE.Color(0x6faae8),
  hemiGround: new THREE.Color(0x1e3554),
  hemiIntensity: 0.68,
  keyColor: new THREE.Color(0x82bdf8),
  keyIntensity: 0.8,
  rimColor: new THREE.Color(0x38bdf8),
  rimIntensity: 0.82,
  fogDensity: 0.026,
};

/**
 * Shared aurora intensity curve (0..1.45):
 * - Restrained (~0) on bright Day 1 daytime so snow is never overexposed
 * - Richly active during Day 2-3 polar nights, cold snaps, and clear breaks
 * - Vivid during Endless Polar Night waves (72h+, endless.active / iceTideActive)
 */
export function computeAuroraBounceStrength(
  state: GameStateSnapshot,
  iceTideOverride?: number,
): number {
  const { weather, endless } = state;
  const hours = Math.max(0, weather.hours);
  const dayWave = 0.5 - 0.5 * Math.cos((weather.hourOfDay / 24) * Math.PI * 2);
  const daylight = Math.pow(Math.max(0, dayWave), 0.85);
  const nightFactor = 1 - daylight;

  const storm = THREE.MathUtils.clamp(weather.stormIntensity ?? 0, 0, 1);
  const clearBreak =
    (weather.surgeActive ? 0.3 : 1.0) * THREE.MathUtils.clamp((0.72 - storm) / 0.45, 0, 1);
  const coldResp = THREE.MathUtils.clamp((-weather.outsideTempC - 48) / 38, 0, 1);

  const day1Late = THREE.MathUtils.clamp((hours - 17) / 7, 0, 1);
  const day2Ramp = THREE.MathUtils.clamp((hours - 20) / 8, 0, 1);
  const day3Ramp = THREE.MathUtils.clamp((hours - 44) / 8, 0, 1);
  const lateDay3Floor = hours >= 52 ? THREE.MathUtils.clamp((hours - 50) / 8, 0, 1) * 0.62 : 0;
  const day3Night = Math.max(nightFactor, day3Ramp * 0.46, lateDay3Floor);

  let strength =
    nightFactor * day1Late * 0.22 +
    day2Ramp * (nightFactor * 0.52 + clearBreak * (0.14 + 0.16 * nightFactor)) +
    day3Ramp * day3Night * 0.46 +
    coldResp * (0.12 + 0.22 * Math.max(nightFactor, day3Ramp * 0.55));

  if (hours < 18 && daylight > 0.35) {
    strength *= THREE.MathUtils.clamp((0.65 - daylight) / 0.3, 0, 1);
  }

  const isEndless = Boolean(endless?.active) || hours >= 72;
  if (isEndless) {
    const endlessDepth = Math.min(1, Math.max(0, (hours - 72) / 48));
    const iceTide =
      iceTideOverride !== undefined
        ? iceTideOverride
        : endless?.iceTideActive
          ? 1.0
          : 0.0;
    const waveBoost = Math.min(0.28, (endless?.wave ?? 0) * 0.09);
    const endlessMin = 0.92 + endlessDepth * 0.18 + waveBoost + iceTide * 0.35;
    strength = Math.max(strength + 0.22 + iceTide * 0.32, endlessMin);
  }

  return THREE.MathUtils.clamp(strength, 0, 1.45);
}

export class Weather3D {
  private readonly scene: THREE.Scene;
  private readonly root = new THREE.Group();

  private readonly bgColor = new THREE.Color(0x3b628c);
  private readonly fog: THREE.FogExp2;

  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly lightningLight: THREE.DirectionalLight;

  private readonly skyDome: THREE.Mesh;
  private readonly skyUniforms: {
    uTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uGlowColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uStorm: { value: number };
    uWhiteout: { value: number };
    uAurora: { value: number };
    uIceTide: { value: number };
    uFlareGlow: { value: number };
    uLightningFlash: { value: number };
    uLightningDir: { value: THREE.Vector3 };
    uTime: { value: number };
  };

  // Layer 1: 2,800 soft 3D snow particles (1 draw call)
  private readonly snowCount = 2800;
  private readonly snowGeo: THREE.BufferGeometry;
  private readonly snowMat: THREE.PointsMaterial;
  private readonly snowPoints: THREE.Points;
  private readonly snowPositions: Float32Array;
  private readonly snowSeeds: Float32Array;

  // Layer 2: 360 wind-slanted blizzard snow streaks (1 InstancedMesh draw call)
  private readonly streakCount = 360;
  private readonly streakMesh: THREE.InstancedMesh;
  private readonly streakMat: THREE.MeshBasicMaterial;
  private readonly streaks: StreakParticle[] = [];
  private readonly streakDummy = new THREE.Object3D();
  private readonly upVec = new THREE.Vector3(0, 1, 0);
  private readonly dirVec = new THREE.Vector3();
  private readonly quatTmp = new THREE.Quaternion();

  // Layer 3: 160 low-altitude ground spindrift mist particles (1 draw call)
  private readonly mistCount = 160;
  private readonly mistGeo: THREE.BufferGeometry;
  private readonly mistMat: THREE.PointsMaterial;
  private readonly mistPoints: THREE.Points;
  private readonly mistPositions: Float32Array;
  private readonly mistSeeds: Float32Array;

  // Layer 4: Diagonal Volumetric Wind-Snow Light Beams & Blowing Snow Curtains (1 InstancedMesh draw call)
  private readonly beamCount = 14;
  private readonly beamMesh: THREE.InstancedMesh;
  private readonly beamSlots: VolumetricBeamSlot[] = [];
  private readonly beamUniforms: {
    uTime: { value: number };
    uIntensity: { value: number };
    uWhiteout: { value: number };
    uGust: { value: number };
    uColorCold: { value: THREE.Color };
    uColorBright: { value: THREE.Color };
    uFurnacePos: { value: THREE.Vector2 };
    uMeltRadius: { value: number };
  };

  // Layer 5: Low-Altitude Ground Spindrift Snow Stream Ribbons (1 InstancedMesh draw call)
  private readonly streamCount = 18;
  private readonly streamMesh: THREE.InstancedMesh;
  private readonly streamSlots: SpindriftStreamSlot[] = [];
  private readonly streamUniforms: {
    uTime: { value: number };
    uIntensity: { value: number };
    uWhiteout: { value: number };
    uGust: { value: number };
    uColor: { value: THREE.Color };
    uFurnacePos: { value: THREE.Vector2 };
    uMeltRadius: { value: number };
  };

  // Layer 6: Bunker Chimney Smoke (28 puffs batched into 1 InstancedMesh draw call!)
  private readonly smokeCount = 28;
  private readonly smokeSlots: ChimneyPuffSlot[] = [];
  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly smokeAlphaAttr: THREE.InstancedBufferAttribute;

  // Layer 7 (v3.0): Sweeping Cold Front Mist Wall during Icequake (12 curved curtains, 0-1 draw call)
  private readonly coldFrontCount = 12;
  private readonly coldFrontSlots: ColdFrontSlot[] = [];
  private readonly coldFrontMesh: THREE.InstancedMesh;
  private readonly coldFrontUniforms: {
    uTime: { value: number };
    uIntensity: { value: number };
    uCutaway: { value: number };
    uColorDeep: { value: THREE.Color };
    uColorMist: { value: THREE.Color };
  };

  // Layer 8 (v12.0): Dynamic Translucent Wind-Stream Snow Ribbons (28 curved tapered strips -> <= +1 draw call)
  private readonly ribbonCount = 28;
  private readonly ribbonSlots: WindRibbonSlot[] = [];
  private readonly ribbonMesh: THREE.InstancedMesh;
  private readonly ribbonDataAttr: THREE.InstancedBufferAttribute; // vec4(opacity, heatLift, phase, swirlDir)
  private readonly ribbonUniforms: {
    uTime: { value: number };
    uColorCold: { value: THREE.Color };
    uColorBright: { value: THREE.Color };
    uColorWarmCrest: { value: THREE.Color };
  };
  private readonly ribbonHeatScratch: Array<{
    x: number;
    z: number;
    heatOutput: number;
    radius: number;
  }> = Array.from({ length: 8 }, () => ({ x: 0, z: 0, heatOutput: 0, radius: 4.2 }));
  private ribbonFlowClock = 0;
  private ribbonInitialized = false;
  private activeRibbonCount = 0;
  private risingAroundHeatCount = 0;
  private lastStormIntensity = 0;

  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];
  private readonly disposableTextures: THREE.Texture[] = [];

  private readonly tmpSkyTop = new THREE.Color();
  private readonly tmpSkyHorizon = new THREE.Color();
  private readonly tmpSunGlow = new THREE.Color();
  private readonly tmpHemiSky = new THREE.Color();
  private readonly tmpHemiGround = new THREE.Color();
  private readonly tmpKeyCol = new THREE.Color();
  private readonly tmpRimCol = new THREE.Color();
  private readonly tmpSurgeTint = new THREE.Color(0x5f92c2);
  private readonly tmpWhiteoutTint = new THREE.Color(0x79acd9);
  private readonly tmpIceHorizonTint = new THREE.Color(0x286799);
  private readonly tmpIceRimTint = new THREE.Color(0x38bdf8);
  private readonly tmpIceKeyTint = new THREE.Color(0x88d8ff);
  private readonly tmpIceTideTopTint = new THREE.Color(0x091130);
  private readonly tmpIceTideHorizonTint = new THREE.Color(0x163d6e);
  private readonly tmpIceTideRimTint = new THREE.Color(0x22d3ee);
  private readonly tmpFlareSkyTint = new THREE.Color(0x8c1932);
  private readonly tmpFlareHorizonTint = new THREE.Color(0xb8243c);
  private readonly tmpFlareRimTint = new THREE.Color(0xff425c);
  private readonly tmpFlareHemiTint = new THREE.Color(0xde475e);
  private readonly tmpSmokeWarm = new THREE.Color(0xffb580);
  private readonly tmpSmokeGray = new THREE.Color(0xd5e3f2);
  private readonly tmpSmokeCold = new THREE.Color(0x8ba2ba);
  private readonly tmpLightningHorizonTint = new THREE.Color(0x8ad4ff);
  private readonly tmpWorkColor = new THREE.Color();
  private readonly tmpDummy = new THREE.Object3D();

  private elapsedTime = 0;
  private auroraPhase = 0;
  private lastStateElapsed = -1;
  private iceTideBlend = 0;
  // v8.0 + v14.0 Pre-allocated scratch readouts for zero-allocation aurora sync
  private readonly auroraBounceScratch = { strength: 0, phase: 0 };
  private readonly auroraStateScratch = { intensity: 0, phase: 0 };

  // v6.0 Day 3 & Endless Ice-Tide High-Altitude Atmospheric Lightning state (zero runtime allocations)
  private lightningRng = createMulberry32(0x11647006);
  private nextLightningCooldown = 17.5;
  private lightningElapsed = -1;
  private lightningStrength = 1.0;
  private lightningFlash = 0;
  private lightningAzimuth = -2.1;
  private lightningStrikesCount = 0;
  private readonly pendingThunderTimers: number[] = [];
  private thunderReady = false;
  private reducedMotion = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root.name = 'Weather3D';
    this.scene.add(this.root);

    // 1. Background & exponential blizzard fog
    this.scene.background = this.bgColor;
    this.fog = new THREE.FogExp2(this.bgColor.getHex(), 0.013);
    this.scene.fog = this.fog;

    // 2. Cinema-grade Arctic Lighting
    this.hemiLight = new THREE.HemisphereLight(0x98c4ee, 0x334a68, 0.9);
    this.hemiLight.position.set(0, 40, 0);
    this.root.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xd8ecff, 1.4);
    this.keyLight.position.set(22, 34, 18);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.left = -36;
    this.keyLight.shadow.camera.right = 36;
    this.keyLight.shadow.camera.top = 36;
    this.keyLight.shadow.camera.bottom = -36;
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 115;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.03;
    this.root.add(this.keyLight);
    this.root.add(this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight(0x6bc9ff, 0.55);
    this.rimLight.position.set(-26, 20, -24);
    this.root.add(this.rimLight);

    // Pre-allocated cold-blue high-altitude lightning flash boost (0 intensity at rest, up to ~2.8 at peak)
    this.lightningLight = new THREE.DirectionalLight(0xa8e0ff, 0);
    this.lightningLight.position.set(-26, 36, -24);
    this.lightningLight.castShadow = false;
    this.root.add(this.lightningLight);

    // 3. Gradient Sky Dome with subtle polar halo, arctic aurora, Ice-Tide polar night, lightning & whiteout storm ceiling
    this.skyUniforms = {
      uTopColor: { value: new THREE.Color(0x1f3a5c) },
      uHorizonColor: { value: new THREE.Color(0x527aa6) },
      uGlowColor: { value: new THREE.Color(0xdbeafe) },
      uSunDir: { value: new THREE.Vector3(0.45, 0.65, 0.35).normalize() },
      uStorm: { value: 0.3 },
      uWhiteout: { value: 0.0 },
      uAurora: { value: 0.1 },
      uIceTide: { value: 0.0 },
      uFlareGlow: { value: 0.0 },
      uLightningFlash: { value: 0.0 },
      uLightningDir: { value: new THREE.Vector3(-0.5, 0.52, -0.68).normalize() },
      uTime: { value: 0 },
    };
    this.skyDome = this.buildSkyDome();
    this.root.add(this.skyDome);

    // 4. 3D Snowfall Points (2,800 soft snowflakes in expanded 68 x 32 x 68 volume covering far landmarks & dive cam)
    const snowTex = this.trackTex(createSoftSnowflakeTexture());
    this.snowPositions = new Float32Array(this.snowCount * 3);
    this.snowSeeds = new Float32Array(this.snowCount * 3);
    for (let i = 0; i < this.snowCount; i++) {
      this.snowPositions[i * 3] = (Math.random() - 0.5) * 68;
      this.snowPositions[i * 3 + 1] = Math.random() * 32;
      this.snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 68;
      this.snowSeeds[i * 3] = 0.72 + Math.random() * 0.68;
      this.snowSeeds[i * 3 + 1] = Math.random() * Math.PI * 2;
      this.snowSeeds[i * 3 + 2] = 0.65 + Math.random() * 0.75;
    }
    this.snowGeo = this.trackGeo(new THREE.BufferGeometry());
    this.snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPositions, 3));
    this.snowMat = this.trackMat(
      new THREE.PointsMaterial({
        map: snowTex,
        color: 0xeaf5ff,
        size: 0.34,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    this.snowPoints = new THREE.Points(this.snowGeo, this.snowMat);
    this.snowPoints.name = 'BlizzardSnowPoints';
    this.snowPoints.frustumCulled = false;
    this.snowPoints.renderOrder = 8;
    this.root.add(this.snowPoints);

    // 5. Wind-Slanted Blizzard Snow Streaks (360 InstancedMesh streaks)
    const streakGeo = this.trackGeo(new THREE.PlaneGeometry(0.058, 1.0));
    this.streakMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe4f4ff,
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.streakMesh = new THREE.InstancedMesh(streakGeo, this.streakMat, this.streakCount);
    this.streakMesh.name = 'BlizzardSnowStreaks';
    this.streakMesh.frustumCulled = false;
    this.streakMesh.renderOrder = 9;
    for (let i = 0; i < this.streakCount; i++) {
      this.streaks.push({
        x: (Math.random() - 0.5) * 64,
        y: Math.random() * 26,
        z: (Math.random() - 0.5) * 64,
        speedMul: 0.8 + Math.random() * 0.65,
        length: 0.75 + Math.random() * 0.95,
      });
    }
    this.root.add(this.streakMesh);

    // 6. Low-Altitude Swirling Ground Spindrift Mist (160 sprites at y = 0.2..1.7, expanded 62m span)
    const mistTex = this.trackTex(createSpindriftTexture());
    this.mistPositions = new Float32Array(this.mistCount * 3);
    this.mistSeeds = new Float32Array(this.mistCount * 2);
    for (let i = 0; i < this.mistCount; i++) {
      this.mistPositions[i * 3] = (Math.random() - 0.5) * 62;
      this.mistPositions[i * 3 + 1] = 0.2 + Math.random() * 1.4;
      this.mistPositions[i * 3 + 2] = (Math.random() - 0.5) * 62;
      this.mistSeeds[i * 2] = 0.75 + Math.random() * 0.6;
      this.mistSeeds[i * 2 + 1] = Math.random() * Math.PI * 2;
    }
    this.mistGeo = this.trackGeo(new THREE.BufferGeometry());
    this.mistGeo.setAttribute('position', new THREE.BufferAttribute(this.mistPositions, 3));
    this.mistMat = this.trackMat(
      new THREE.PointsMaterial({
        map: mistTex,
        color: 0xdcedff,
        size: 3.1,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    this.mistPoints = new THREE.Points(this.mistGeo, this.mistMat);
    this.mistPoints.name = 'GroundSpindriftMist';
    this.mistPoints.frustumCulled = false;
    this.mistPoints.renderOrder = 5;
    this.root.add(this.mistPoints);

    // 7. Diagonal Volumetric Wind-Snow Light Beams & Blowing Snow Curtains (1 InstancedMesh)
    this.beamUniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 0.25 },
      uWhiteout: { value: 0.0 },
      uGust: { value: 0.0 },
      uColorCold: { value: new THREE.Color(0x8bc7f5) },
      uColorBright: { value: new THREE.Color(0xeaf6ff) },
      uFurnacePos: {
        value: new THREE.Vector2(BUNKER_BOUNDS.furnaceX, BUNKER_BOUNDS.furnaceZ),
      },
      uMeltRadius: { value: 8.2 },
    };
    this.beamMesh = this.buildVolumetricSnowBeams();
    this.root.add(this.beamMesh);

    // 8. Low-Altitude Dense Ground Spindrift Snow Stream Ribbons (1 InstancedMesh)
    this.streamUniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 0.22 },
      uWhiteout: { value: 0.0 },
      uGust: { value: 0.0 },
      uColor: { value: new THREE.Color(0xd8efff) },
      uFurnacePos: {
        value: new THREE.Vector2(BUNKER_BOUNDS.furnaceX, BUNKER_BOUNDS.furnaceZ),
      },
      uMeltRadius: { value: 8.2 },
    };
    this.streamMesh = this.buildGroundSpindriftStreams();
    this.root.add(this.streamMesh);

    // 9. Bunker Chimney Smoke (28 pooled puffs in 1 single InstancedMesh draw call!)
    const builtSmoke = this.buildChimneySmokePool();
    this.smokeMesh = builtSmoke.mesh;
    this.smokeAlphaAttr = builtSmoke.alphaAttr;
    this.root.add(this.smokeMesh);

    // 10. v3.0 Sweeping Cold Front Mist Wall (12 curved additive icy curtains, 0-1 draw call)
    this.coldFrontUniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uCutaway: { value: 0 },
      uColorDeep: { value: new THREE.Color(0x38bdf8) },
      uColorMist: { value: new THREE.Color(0xdff6ff) },
    };
    this.coldFrontMesh = this.buildColdFrontMistWall();
    this.root.add(this.coldFrontMesh);

    // 11. v12.0 Dynamic Translucent Wind-Stream Snow Ribbons (28 curved tapered strips, 1 InstancedMesh draw call)
    this.ribbonUniforms = {
      uTime: { value: 0 },
      uColorCold: { value: new THREE.Color(0xbae6fd) },
      uColorBright: { value: new THREE.Color(0xeef8ff) },
      uColorWarmCrest: { value: new THREE.Color(0xffeed0) },
    };
    const builtRibbons = this.buildWindStreamRibbons();
    this.ribbonMesh = builtRibbons.mesh;
    this.ribbonDataAttr = builtRibbons.dataAttr;
    this.root.add(this.ribbonMesh);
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

  private buildSkyDome(): THREE.Mesh {
    const geo = this.trackGeo(new THREE.SphereGeometry(140, 32, 20));
    const mat = this.trackMat(
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: this.skyUniforms,
        vertexShader: /* glsl */ `
          varying vec3 vWorldDir;
          void main() {
            vWorldDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uTopColor;
          uniform vec3 uHorizonColor;
          uniform vec3 uGlowColor;
          uniform vec3 uSunDir;
          uniform float uStorm;
          uniform float uWhiteout;
          uniform float uAurora;
          uniform float uIceTide;
          uniform float uFlareGlow;
          uniform float uLightningFlash;
          uniform vec3 uLightningDir;
          uniform float uTime;
          varying vec3 vWorldDir;

          void main() {
            vec3 dir = normalize(vWorldDir);
            float h = clamp(dir.y, 0.0, 1.0);
            float grad = pow(h, 0.58);
            vec3 col = mix(uHorizonColor, uTopColor, grad);

            float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
            float sunHalo = pow(sunDot, 12.0) * max(0.05, 0.42 - uStorm * 0.24 - uWhiteout * 0.14);
            float sunCore = pow(sunDot, 90.0) * max(0.0, 0.55 - uStorm * 0.36 - uWhiteout * 0.2);
            col += uGlowColor * (sunHalo + sunCore);

            // Sweeping blizzard cloud bands & whiteout horizon veil on Day 2-3+
            float stormBand = 0.5 + 0.5 * sin(dir.x * 7.5 + dir.z * 5.0 + uTime * 0.45);
            float stormBand2 = 0.5 + 0.5 * cos(dir.x * 13.0 - dir.z * 9.0 + uTime * 0.72);
            float haze = exp(-abs(dir.y) * (7.5 - uWhiteout * 3.4));
            vec3 whiteoutVeil = mix(uHorizonColor * 1.12, vec3(0.56, 0.74, 0.90), uWhiteout * 0.65);
            col = mix(col, whiteoutVeil, clamp(haze * (0.36 + uStorm * 0.36 + uWhiteout * 0.26), 0.0, 0.92));
            col += vec3(0.10, 0.16, 0.24) * stormBand * stormBand2 * uWhiteout * (1.0 - h * 0.65);

            float totalAurora = max(uAurora, uIceTide * 1.15);
            if (totalAurora > 0.01 && dir.y > 0.14) {
              float wave = sin(dir.x * 5.0 + uTime * (0.35 + uIceTide * 0.25)) * cos(dir.z * 4.0 - uTime * (0.22 + uIceTide * 0.18));
              float wave2 = 0.5 + 0.5 * sin(dir.x * 8.5 - dir.z * 6.5 + uTime * 0.65);
              float ribbon = smoothstep(0.15, 0.42, dir.y) * (1.0 - smoothstep(0.58, 0.88, dir.y));
              float shimmer = 0.5 + 0.5 * sin(dir.x * 11.0 + dir.z * 7.0 + uTime * (0.9 + uIceTide * 0.5));
              vec3 baseAurora = mix(vec3(0.12, 0.85, 0.72), vec3(0.28, 0.62, 1.0), shimmer);
              vec3 tideAurora = mix(vec3(0.14, 0.88, 0.98), vec3(0.38, 0.24, 0.98), shimmer * 0.7 + wave2 * 0.3);
              vec3 auroraCol = mix(baseAurora, tideAurora, clamp(uIceTide, 0.0, 1.0));
              float whiteoutDamp = mix(1.0 - uWhiteout * 0.48, 0.92, clamp(uIceTide, 0.0, 1.0));
              float curtain = max(0.0, wave) + uIceTide * wave2 * 0.45;
              col += auroraCol * ribbon * curtain * totalAurora * (0.28 + uIceTide * 0.18) * whiteoutDamp;
            }

            if (uFlareGlow > 0.005) {
              float flarePulse = 0.88 + 0.12 * sin(uTime * 11.5);
              float domeWash = exp(-abs(dir.y - 0.28) * 3.2) * (0.55 + 0.45 * stormBand);
              float zenithGlow = smoothstep(0.05, 0.78, dir.y) * 0.42;
              vec3 crimsonSky = mix(vec3(0.88, 0.10, 0.18), vec3(1.0, 0.36, 0.26), stormBand2 * 0.5);
              col += crimsonSky * (domeWash * 0.62 + zenithGlow) * uFlareGlow * flarePulse;
            }

            if (uLightningFlash > 0.004) {
              vec3 lDir = normalize(uLightningDir);
              float focusDot = max(0.0, dot(dir, lDir));
              float cloudFocus = pow(focusDot, 2.8);
              float upperCloudBand = smoothstep(0.06, 0.32, dir.y) * (1.0 - smoothstep(0.76, 0.99, dir.y));
              // Subtle jagged high-altitude cloud-vein brightening inside blizzard overcast
              vec2 veinUv = vec2(atan(dir.z, dir.x) * 3.8 + uTime * 0.05, dir.y * 9.2);
              float jagged = abs(
                sin(veinUv.x * 2.7 + sin(veinUv.y * 3.9 + stormBand * 2.4))
                + 0.45 * cos(veinUv.x * 6.3 - veinUv.y * 5.2)
              );
              float cloudVein = smoothstep(0.32, 0.02, jagged) * pow(focusDot, 4.2) * upperCloudBand;
              float cloudWash = upperCloudBand * (0.28 + 0.72 * stormBand) * (0.34 + 0.66 * cloudFocus);
              vec3 flashCol = mix(
                vec3(0.45, 0.82, 1.0),
                vec3(0.90, 0.98, 1.0),
                clamp(cloudFocus * 0.65 + cloudVein * 0.8, 0.0, 1.0)
              );
              col += flashCol * (cloudWash * 0.72 + cloudVein * 1.15) * uLightningFlash;
            }

            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'ArcticSkyDome';
    mesh.renderOrder = -10;
    return mesh;
  }

  /**
   * Pooled diagonal volumetric wind-snow light beams / blowing snow curtain sheets (1 InstancedMesh).
   * Scrolling dual-layer wind-sheared FBM noise with soft feathered borders and furnace warmth clearance.
   */
  private buildVolumetricSnowBeams(): THREE.InstancedMesh {
    const geo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    const metaData = new Float32Array(this.beamCount * 3); // (seed, speed, layerWeight)
    const metaAttr = new THREE.InstancedBufferAttribute(metaData, 3);
    geo.setAttribute('aBeamMeta', metaAttr);

    const mat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: this.beamUniforms,
        vertexShader: /* glsl */ `
          attribute vec3 aBeamMeta;
          varying vec2 vUv;
          varying vec3 vWorldPos;
          varying vec3 vMeta;
          void main() {
            vUv = uv;
            vMeta = aBeamMeta;
            vec4 wPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vWorldPos = wPos.xyz;
            gl_Position = projectionMatrix * viewMatrix * wPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uIntensity;
          uniform float uWhiteout;
          uniform float uGust;
          uniform vec3 uColorCold;
          uniform vec3 uColorBright;
          uniform vec2 uFurnacePos;
          uniform float uMeltRadius;

          varying vec2 vUv;
          varying vec3 vWorldPos;
          varying vec3 vMeta;

          float bHash(vec2 p) {
            p = fract(p * vec2(127.1, 311.7));
            p += dot(p, p + 34.5);
            return fract(p.x * p.y);
          }

          float bNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = bHash(i);
            float b = bHash(i + vec2(1.0, 0.0));
            float c = bHash(i + vec2(0.0, 1.0));
            float d = bHash(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          void main() {
            // Soft elliptical quad fade so sheet borders are completely invisible
            vec2 centered = vUv * 2.0 - 1.0;
            float radial = length(centered * vec2(1.0, 1.08));
            float edgeMask = 1.0 - smoothstep(0.32, 0.98, radial);
            if (edgeMask < 0.01) discard;

            // Diagonal wind-sheared scrolling noise shafts
            float speed = (0.55 + uIntensity * 0.95 + uGust * 0.75) * vMeta.y;
            vec2 sheared = vec2(vUv.x * 2.6 + vUv.y * 1.45, vUv.y * 1.75 - vUv.x * 0.35);
            float n1 = bNoise(sheared * 2.2 + vec2(uTime * speed + vMeta.x * 11.3, uTime * speed * 0.38));
            float n2 = bNoise(sheared * 4.9 + vec2(uTime * speed * 1.65 - vMeta.x * 7.1, uTime * speed * 0.65));
            float shafts = smoothstep(0.34, 0.86, n1 * 0.64 + n2 * 0.36);

            // Fine diagonal light-beam streaks catching polar sky light
            float beamStripes = 0.5 + 0.5 * sin((vUv.x * 6.5 + vUv.y * 4.2) * 3.14159 + uTime * speed * 2.4 + vMeta.x * 6.28);
            float beamFactor = mix(0.55, 1.0, pow(beamStripes, 2.2));

            // Preserve crisp warm furnace/bunker readability right around the shelter core
            float distFurnace = length(vWorldPos.xz - uFurnacePos);
            float shelterClear = smoothstep(max(2.5, uMeltRadius * 0.42), max(5.5, uMeltRadius * 1.08), distFurnace);
            float heightFactor = smoothstep(0.0, 2.6, vWorldPos.y);
            float clearMask = mix(0.32, 1.0, max(shelterClear, heightFactor * 0.55));

            float alpha = edgeMask * shafts * beamFactor * clearMask * vMeta.z;
            alpha *= (0.045 + uIntensity * 0.145 + uWhiteout * 0.125 + uGust * 0.085);
            // Strict upper clamp so whiteout curtains remain dramatic without blinding the player
            alpha = clamp(alpha, 0.0, 0.31);
            if (alpha < 0.004) discard;

            vec3 col = mix(uColorCold, uColorBright, clamp(shafts * 0.65 + uWhiteout * 0.45 + uGust * 0.25, 0.0, 1.0));
            gl_FragColor = vec4(col, alpha);
          }
        `,
      }),
    );

    const mesh = new THREE.InstancedMesh(geo, mat, this.beamCount);
    mesh.name = 'VolumetricSnowBeams';
    mesh.frustumCulled = false;
    mesh.renderOrder = 7;

    for (let i = 0; i < this.beamCount; i++) {
      const layer = i / this.beamCount;
      this.beamSlots.push({
        x: (Math.random() - 0.5) * 58,
        y: 4.0 + (i % 4) * 2.2 + Math.random() * 1.4,
        z: (Math.random() - 0.5) * 58,
        width: 18 + (i % 5) * 3.2,
        height: 11 + (i % 4) * 2.1,
        speedMul: 0.78 + (i % 5) * 0.14,
        tiltBias: -0.22 - (i % 3) * 0.08,
        yawOffset: (layer - 0.5) * 0.45,
      });
      metaData[i * 3] = 0.17 + i * 0.73;
      metaData[i * 3 + 1] = 0.78 + (i % 4) * 0.16;
      metaData[i * 3 + 2] = 0.68 + (i % 3) * 0.18;
    }
    metaAttr.needsUpdate = true;
    return mesh;
  }

  /**
   * Pooled low-altitude ground spindrift snow stream ribbons (1 InstancedMesh).
   * Rapidly skims along the wind vector across the snowfield, parting at the hot furnace melt edge.
   */
  private buildGroundSpindriftStreams(): THREE.InstancedMesh {
    const geo = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    const metaData = new Float32Array(this.streamCount * 2); // (seed, speed)
    const metaAttr = new THREE.InstancedBufferAttribute(metaData, 2);
    geo.setAttribute('aStreamMeta', metaAttr);

    const mat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: this.streamUniforms,
        vertexShader: /* glsl */ `
          attribute vec2 aStreamMeta;
          varying vec2 vUv;
          varying vec3 vWorldPos;
          varying vec2 vMeta;
          void main() {
            vUv = uv;
            vMeta = aStreamMeta;
            vec4 wPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vWorldPos = wPos.xyz;
            gl_Position = projectionMatrix * viewMatrix * wPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uIntensity;
          uniform float uWhiteout;
          uniform float uGust;
          uniform vec3 uColor;
          uniform vec2 uFurnacePos;
          uniform float uMeltRadius;

          varying vec2 vUv;
          varying vec3 vWorldPos;
          varying vec2 vMeta;

          float sHash(vec2 p) {
            p = fract(p * vec2(127.1, 311.7));
            p += dot(p, p + 34.5);
            return fract(p.x * p.y);
          }

          float sNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = sHash(i);
            float b = sHash(i + vec2(1.0, 0.0));
            float c = sHash(i + vec2(0.0, 1.0));
            float d = sHash(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          void main() {
            // Soft horizontal & vertical ribbon feathering
            float edgeX = smoothstep(0.0, 0.24, vUv.x) * (1.0 - smoothstep(0.76, 1.0, vUv.x));
            float edgeY = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.65, 1.0, vUv.y));
            float mask = edgeX * edgeY;
            if (mask < 0.01) discard;

            float flow = uTime * (1.4 + uIntensity * 1.8 + uGust * 1.3) * vMeta.y;
            float n1 = sNoise(vec2(vUv.x * 3.4 - flow + vMeta.x * 9.0, vUv.y * 5.2 + vMeta.x * 3.1));
            float n2 = sNoise(vec2(vUv.x * 7.5 - flow * 1.7 + vMeta.x * 4.0, vUv.y * 9.0));
            float wisp = smoothstep(0.32, 0.85, n1 * 0.62 + n2 * 0.38);

            // Evaporate/part ground spindrift cleanly over the hot melted furnace zone
            float distFurnace = length(vWorldPos.xz - uFurnacePos);
            float meltClear = smoothstep(max(2.0, uMeltRadius * 0.72), max(4.2, uMeltRadius * 1.12), distFurnace);

            float alpha = mask * wisp * meltClear * (0.06 + uIntensity * 0.22 + uWhiteout * 0.16 + uGust * 0.11);
            alpha = clamp(alpha, 0.0, 0.38);
            if (alpha < 0.005) discard;

            gl_FragColor = vec4(uColor, alpha);
          }
        `,
      }),
    );

    const mesh = new THREE.InstancedMesh(geo, mat, this.streamCount);
    mesh.name = 'GroundSpindriftStreams';
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;

    for (let i = 0; i < this.streamCount; i++) {
      this.streamSlots.push({
        x: (Math.random() - 0.5) * 64,
        y: 0.32 + (i % 5) * 0.28 + Math.random() * 0.2,
        z: (Math.random() - 0.5) * 64,
        length: 11 + (i % 4) * 3.2,
        width: 2.0 + (i % 3) * 0.65,
        speedMul: 0.85 + (i % 5) * 0.15,
        phase: i * 1.13,
      });
      metaData[i * 2] = 0.23 + i * 0.61;
      metaData[i * 2 + 1] = 0.85 + (i % 4) * 0.18;
    }
    metaAttr.needsUpdate = true;
    return mesh;
  }

  /**
   * Batched 28-slot InstancedMesh chimney smoke pool (1 draw call instead of 28!).
   * Preserves soft Lambert shading + warm furnace ember tinting + per-puff alpha fade.
   */
  private buildChimneySmokePool(): {
    mesh: THREE.InstancedMesh;
    alphaAttr: THREE.InstancedBufferAttribute;
  } {
    const puffGeo = this.trackGeo(new THREE.IcosahedronGeometry(0.42, 1));
    const alphaArray = new Float32Array(this.smokeCount);
    const alphaAttr = new THREE.InstancedBufferAttribute(alphaArray, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);
    puffGeo.setAttribute('aSmokeAlpha', alphaAttr);

    const mat = this.trackMat(
      new THREE.MeshLambertMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 1,
        depthWrite: false,
      }),
    );
    mat.customProgramCacheKey = () => 'frostfall-chimney-smoke-instanced-v2';
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          attribute float aSmokeAlpha;
          varying float vSmokeAlpha;
          `,
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          vSmokeAlpha = aSmokeAlpha;
          `,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying float vSmokeAlpha;
          `,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>
          diffuseColor.a *= vSmokeAlpha;
          if (diffuseColor.a < 0.008) discard;
          `,
        );
    };

    const mesh = new THREE.InstancedMesh(puffGeo, mat, this.smokeCount);
    mesh.name = 'ChimneySmokeInstanced';
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;

    const dummy = this.tmpDummy;
    dummy.position.set(BUNKER_BOUNDS.furnaceX, 5.25, BUNKER_BOUNDS.furnaceZ);
    dummy.scale.setScalar(0.5);
    dummy.updateMatrix();

    for (let i = 0; i < this.smokeCount; i++) {
      const maxAge = 3.2 + (i % 5) * 0.32;
      this.smokeSlots.push({
        age: (i / this.smokeCount) * maxAge,
        maxAge,
        swirlPhase: i * 1.37,
        swirlAmp: 0.22 + (i % 4) * 0.09,
        baseRadius: 0.62 + (i % 3) * 0.14,
        riseSpeed: 1.45 + (i % 4) * 0.18,
      });
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, this.tmpSmokeGray);
      alphaArray[i] = 0.25;
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    alphaAttr.needsUpdate = true;

    return { mesh, alphaAttr };
  }

  /**
   * v3.0 Pooled curved/layered additive-blended icy cyan-white Cold Front Mist Wall (0-1 draw call).
   * Sweeps around the outer arena perimeter during icequake / cold front events while strictly
   * respecting indoor bunker cutaway masking so interior readability remains crystal clear.
   */
  private buildColdFrontMistWall(): THREE.InstancedMesh {
    const geo = this.trackGeo(
      new THREE.CylinderGeometry(1.0, 1.0, 1.0, 10, 2, true, -0.44, 0.88),
    );
    const metaData = new Float32Array(this.coldFrontCount * 3); // (seed, speed, layerWeight)
    const metaAttr = new THREE.InstancedBufferAttribute(metaData, 3);
    geo.setAttribute('aFrontMeta', metaAttr);

    const mat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: this.coldFrontUniforms,
        vertexShader: /* glsl */ `
          attribute vec3 aFrontMeta;
          varying vec2 vUv;
          varying vec3 vWorldPos;
          varying vec3 vMeta;
          void main() {
            vUv = uv;
            vMeta = aFrontMeta;
            vec4 wPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vWorldPos = wPos.xyz;
            gl_Position = projectionMatrix * viewMatrix * wPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uIntensity;
          uniform float uCutaway;
          uniform vec3 uColorDeep;
          uniform vec3 uColorMist;

          varying vec2 vUv;
          varying vec3 vWorldPos;
          varying vec3 vMeta;

          float cfHash(vec2 p) {
            p = fract(p * vec2(127.1, 311.7));
            p += dot(p, p + 34.5);
            return fract(p.x * p.y);
          }

          float cfNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = cfHash(i);
            float b = cfHash(i + vec2(1.0, 0.0));
            float c = cfHash(i + vec2(0.0, 1.0));
            float d = cfHash(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          void main() {
            if (uIntensity < 0.01) discard;

            // Soft arc-end & vertical curtain feathering
            float edgeX = smoothstep(0.0, 0.24, vUv.x) * (1.0 - smoothstep(0.76, 1.0, vUv.x));
            float edgeY = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.48, 1.0, vUv.y));
            float mask = edgeX * edgeY;
            if (mask < 0.01) discard;

            // Fast-sweeping multi-layer icy cold-front mist bands
            float spd = (1.1 + uIntensity * 1.45) * vMeta.y;
            vec2 flowUv = vec2(vUv.x * 3.8 + uTime * spd * 0.42 + vMeta.x * 7.3, vUv.y * 2.4 - uTime * 0.18);
            float n1 = cfNoise(flowUv * 1.8);
            float n2 = cfNoise(flowUv * 4.2 + vec2(uTime * spd * 0.55, -vMeta.x * 3.1));
            float veil = smoothstep(0.26, 0.88, n1 * 0.62 + n2 * 0.38);

            // Diagonal freezing shimmer shafts inside the mist wall
            float streak = 0.5 + 0.5 * sin((vUv.x * 8.0 + vUv.y * 3.2) * 3.14159 - uTime * spd * 2.6 + vMeta.x * 5.0);
            float shimmer = mix(0.65, 1.15, pow(streak, 2.0));

            // Strict bunker cutaway interior masking so indoor readability stays crystal clear
            vec2 bunkerDelta = abs(vWorldPos.xz);
            float outsideX = smoothstep(5.0, 9.6, bunkerDelta.x);
            float outsideZ = smoothstep(4.2, 8.8, bunkerDelta.y);
            float bunkerClear = max(outsideX, outsideZ);
            float cutawayScale = mix(1.0, 0.62, uCutaway);
            float interiorMask = mix(mix(0.45, 1.0, bunkerClear), bunkerClear, uCutaway) * cutawayScale;

            float alpha = mask * veil * shimmer * interiorMask * vMeta.z * uIntensity * 0.34;
            alpha = clamp(alpha, 0.0, 0.34);
            if (alpha < 0.005) discard;

            vec3 col = mix(uColorDeep, uColorMist, clamp(veil * 0.68 + (1.0 - vUv.y) * 0.32, 0.0, 1.0));
            gl_FragColor = vec4(col * alpha, alpha);
          }
        `,
      }),
    );

    const mesh = new THREE.InstancedMesh(geo, mat, this.coldFrontCount);
    mesh.name = 'ColdFrontMistWall';
    mesh.frustumCulled = false;
    mesh.renderOrder = 7;

    const dummy = this.tmpDummy;
    dummy.position.set(0, -100, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();

    for (let i = 0; i < this.coldFrontCount; i++) {
      const outerLayer = i >= 6;
      const ringIdx = i % 6;
      this.coldFrontSlots.push({
        baseAngle: (ringIdx / 6) * Math.PI * 2 + (outerLayer ? 0.48 : 0.0),
        angularSpeed: (outerLayer ? 0.16 : 0.24) * (i % 2 === 0 ? 1 : -0.82),
        baseRadius: outerLayer ? 31.5 : 24.5,
        height: outerLayer ? 14.5 : 11.2,
        yOffset: outerLayer ? 5.8 : 4.4,
        phase: i * 1.17,
      });
      metaData[i * 3] = 0.31 + i * 0.67;
      metaData[i * 3 + 1] = 0.85 + (i % 4) * 0.16;
      metaData[i * 3 + 2] = outerLayer ? 0.82 : 0.96;
      mesh.setMatrixAt(i, dummy.matrix);
    }

    mesh.count = 0;
    mesh.visible = false;
    mesh.instanceMatrix.needsUpdate = true;
    metaAttr.needsUpdate = true;
    return mesh;
  }

  /**
   * v12.0 Single-InstancedMesh Dynamic Translucent Wind-Stream Snow Ribbons (28 curved, tapered strips -> +1 Draw Call).
   * Streams along live wind vector across r ~ 5..26m, curls upward around lit Heat Braziers and bunker furnace warmth,
   * respects cutaway & near-camera culling, and slows/softens smoothly under reducedMotion.
   */
  private buildWindStreamRibbons(): {
    mesh: THREE.InstancedMesh;
    dataAttr: THREE.InstancedBufferAttribute;
  } {
    const SEGMENTS = 14;
    const vertCount = (SEGMENTS + 1) * 2;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let s = 0; s <= SEGMENTS; s++) {
      const u = s / SEGMENTS; // 0 = tail (-Z), 1 = head (+Z)
      const z = u - 0.5;
      const archY = Math.sin(u * Math.PI) * 0.14;
      const camberX = Math.sin(u * Math.PI * 2.0) * 0.08;
      // Sleek tapered wind-stream calligraphy profile (zero width at tail & head tips)
      const halfW = 0.5 * Math.pow(Math.sin(u * Math.PI), 0.72) * (0.45 + 0.55 * u);

      const iL = s * 2;
      const iR = iL + 1;

      positions[iL * 3] = camberX - halfW;
      positions[iL * 3 + 1] = archY - 0.06;
      positions[iL * 3 + 2] = z;
      uvs[iL * 2] = u;
      uvs[iL * 2 + 1] = 0;

      positions[iR * 3] = camberX + halfW;
      positions[iR * 3 + 1] = archY + 0.06;
      positions[iR * 3 + 2] = z;
      uvs[iR * 2] = u;
      uvs[iR * 2 + 1] = 1;

      if (s < SEGMENTS) {
        const a = iL;
        const b = iR;
        const c = iL + 2;
        const d = iR + 2;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = this.trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    const dataArray = new Float32Array(this.ribbonCount * 4); // (opacity, heatLift, phase, swirlDir)
    const dataAttr = new THREE.InstancedBufferAttribute(dataArray, 4);
    dataAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aRibbonData', dataAttr);

    const mat = this.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: this.ribbonUniforms,
        vertexShader: /* glsl */ `
          uniform float uTime;
          attribute vec4 aRibbonData;
          varying vec2 vUv;
          varying float vOpacity;
          varying float vHeatLift;
          varying float vPhase;

          void main() {
            vUv = uv;
            vOpacity = aRibbonData.x;
            vHeatLift = aRibbonData.y;
            vPhase = aRibbonData.z;
            float swirlDir = aRibbonData.w;

            vec3 p = position;
            float u = uv.x;

            // Gentle aerodynamic sinusoidal wind flutter along the strip
            float wave = sin(u * 6.28318 - uTime * 3.4 + vPhase);
            float wave2 = cos(u * 4.5 - uTime * 2.2 + vPhase * 1.3);
            p.x += wave * 0.14 * (0.35 + 0.65 * u);
            p.y += wave2 * 0.09 * sin(u * 3.14159);

            // Thermal updraft plume curl: smoothly arch head upward & swirl laterally when near heat
            if (vHeatLift > 0.005) {
              float headCurve = pow(u, 1.35);
              p.y += headCurve * vHeatLift * 0.58;
              p.x += sin(u * 4.2 + vPhase * 0.6) * vHeatLift * 0.34 * swirlDir;
            }

            vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mvPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform vec3 uColorCold;
          uniform vec3 uColorBright;
          uniform vec3 uColorWarmCrest;

          varying vec2 vUv;
          varying float vOpacity;
          varying float vHeatLift;
          varying float vPhase;

          void main() {
            if (vOpacity <= 0.004) discard;

            // Smooth lengthwise alpha taper from wispy tail (0) -> luminous body -> feathered head (1)
            float tailFade = smoothstep(0.0, 0.38, vUv.x);
            float headFade = 1.0 - smoothstep(0.76, 1.0, vUv.x);
            float lengthMask = tailFade * headFade;

            // Crisp soft-edged ribbon cross-section with brighter inner core spine
            float crossSin = sin(vUv.y * 3.14159265);
            float widthMask = pow(max(0.0, crossSin), 0.85);
            float spine = pow(max(0.0, crossSin), 2.4);

            // Subtle traveling wind-crystal shimmer along the ribbon
            float shimmer = 0.82 + 0.18 * sin(vUv.x * 8.5 - uTime * 4.6 + vPhase);

            float alpha = lengthMask * widthMask * shimmer * vOpacity;
            if (alpha <= 0.005) discard;

            vec3 col = mix(uColorCold, uColorBright, clamp(spine * 0.72 + vUv.x * 0.28, 0.0, 1.0));
            // Subtle warm luminous crest highlight when lifting in a brazier / furnace thermal plume
            float warmMask = clamp(vHeatLift * smoothstep(0.28, 0.92, vUv.x), 0.0, 1.0);
            col = mix(col, uColorWarmCrest, warmMask * 0.68);
            col *= (1.0 + warmMask * 0.24);

            gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.72));
          }
        `,
      }),
    );

    const mesh = new THREE.InstancedMesh(geo, mat, this.ribbonCount);
    mesh.name = 'WindStreamSnowRibbons';
    mesh.frustumCulled = false;
    mesh.renderOrder = 7;

    this.seedWindRibbonSlots();
    const dummy = this.tmpDummy;
    dummy.position.set(0, -100, 0);
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
    for (let i = 0; i < this.ribbonCount; i++) {
      mesh.setMatrixAt(i, dummy.matrix);
      dataArray[i * 4] = 0;
      dataArray[i * 4 + 1] = 0;
      dataArray[i * 4 + 2] = this.ribbonSlots[i].phase;
      dataArray[i * 4 + 3] = this.ribbonSlots[i].swirlDir;
    }
    mesh.instanceMatrix.needsUpdate = true;
    dataAttr.needsUpdate = true;

    return { mesh, dataAttr };
  }

  private seedWindRibbonSlots(): void {
    this.ribbonSlots.length = 0;
    const rng = createMulberry32(0x12004200);
    // Anchor 4 mid-field ribbons near outdoor brazier corridors so heat-column curls engage immediately when lit
    const brazierAnchors: ReadonlyArray<[number, number]> = [
      [-8.2, 4.8],
      [8.6, 4.2],
      [-1.8, 10.6],
      [8.8, -6.8],
    ];

    for (let i = 0; i < this.ribbonCount; i++) {
      let x: number;
      let z: number;
      if (i < brazierAnchors.length) {
        const [bx, bz] = brazierAnchors[i];
        const a = rng() * Math.PI * 2;
        const d = 1.1 + rng() * 1.9;
        x = bx + Math.cos(a) * d;
        z = bz + Math.sin(a) * d;
      } else if (i < 16) {
        // Inner & mid snowfield (r ~ 5.5..15.2m) framing shelter perimeter & braziers
        const angle = ((i - 4) / 12) * Math.PI * 2 + (rng() - 0.5) * 0.42;
        const radius = 5.6 + rng() * 9.6;
        x = Math.cos(angle) * radius;
        z = Math.sin(angle) * radius;
      } else {
        // Outer snowfield (r ~ 14.5..25.5m)
        const angle = ((i - 16) / (this.ribbonCount - 16)) * Math.PI * 2 + (rng() - 0.5) * 0.48;
        const radius = 14.5 + rng() * 11.0;
        x = Math.cos(angle) * radius;
        z = Math.sin(angle) * radius;
      }

      this.ribbonSlots.push({
        x,
        yBase: 0.65 + rng() * 2.35,
        z,
        length: 3.4 + rng() * 2.8,
        width: 0.24 + rng() * 0.20,
        speedMul: 0.78 + rng() * 0.48,
        phase: rng() * Math.PI * 2,
        swirlDir: i % 2 === 0 ? 1 : -1,
        liftBonus: rng(),
        heatLift: 0,
      });
    }
    this.ribbonInitialized = false;
  }

  private updateWindStreamRibbons(
    state: GameStateSnapshot,
    cameraPos: THREE.Vector3,
    safeDt: number,
    baseWindX: number,
    baseWindZ: number,
    storm: number,
    surgeBoost: number,
    iceTide: number,
    effectiveCutaway: number,
    heatSourcesOverride?: ReadonlyArray<WindRibbonHeatSource>,
  ): void {
    const windMag = Math.hypot(baseWindX, baseWindZ);
    const windDirX = windMag > 0.001 ? baseWindX / windMag : -0.889;
    const windDirZ = windMag > 0.001 ? baseWindZ / windMag : 0.457;
    const windYaw = Math.atan2(windDirX, windDirZ);

    const motionSpeedMult = this.reducedMotion ? 0.28 : 1.0;
    const motionOpacityMult = this.reducedMotion ? 0.55 : 1.0;
    this.ribbonFlowClock += safeDt * (0.85 + storm * 0.65 + surgeBoost * 0.35) * motionSpeedMult;
    this.ribbonUniforms.uTime.value = this.ribbonFlowClock;

    // Populate pre-allocated heat column scratch list (0 heap allocations)
    let heatCount = 0;
    if (heatSourcesOverride) {
      const lim = Math.min(heatSourcesOverride.length, this.ribbonHeatScratch.length - 1);
      for (let h = 0; h < lim; h++) {
        const src = heatSourcesOverride[h];
        if (!src || src.heatOutput <= 0.04) continue;
        const slot = this.ribbonHeatScratch[heatCount++];
        slot.x = src.x;
        slot.z = src.z;
        slot.heatOutput = src.heatOutput;
        slot.radius = 4.2;
      }
    } else if (state.braziers) {
      for (let h = 0; h < state.braziers.length && heatCount < this.ribbonHeatScratch.length - 1; h++) {
        const b = state.braziers[h];
        if (!b || !b.built || b.fuel <= 0.5 || b.heatOutput <= 0.04) continue;
        const slot = this.ribbonHeatScratch[heatCount++];
        slot.x = b.x;
        slot.z = b.z;
        slot.heatOutput = b.heatOutput;
        slot.radius = 4.2;
      }
    }

    // Bunker furnace warm perimeter updraft when shelter stove is burning
    if (state.furnace.fuel > 0.5 && state.furnace.heatOutput > 0.1 && heatCount < this.ribbonHeatScratch.length) {
      const fSlot = this.ribbonHeatScratch[heatCount++];
      fSlot.x = BUNKER_BOUNDS.furnaceX;
      fSlot.z = BUNKER_BOUNDS.furnaceZ;
      fSlot.heatOutput = state.furnace.heatOutput;
      fSlot.radius = Math.max(5.4, Math.min(7.8, state.furnace.meltRadius * 0.78));
    }

    const advBase = (3.4 + storm * 4.8 + surgeBoost * 2.4 + iceTide * 1.4) * motionSpeedMult;
    const dataArr = this.ribbonDataAttr.array as Float32Array;
    const dummy = this.tmpDummy;
    const heatDamp = 1 - Math.exp(-6.0 * Math.max(safeDt, 1 / 60));

    let activeCount = 0;
    let risingCount = 0;

    for (let i = 0; i < this.ribbonCount; i++) {
      const s = this.ribbonSlots[i];
      s.x += windDirX * advBase * s.speedMul * safeDt;
      s.z += windDirZ * advBase * s.speedMul * safeDt;

      // Wrap cleanly across r ~ 5..26m disk along live wind direction
      const along = s.x * windDirX + s.z * windDirZ;
      const distSq = s.x * s.x + s.z * s.z;
      if (along > 25.5 || (distSq > 26.6 * 26.6 && along > 0)) {
        const rawPerp = -s.x * windDirZ + s.z * windDirX;
        const clampedPerp = THREE.MathUtils.clamp(rawPerp, -23.5, 23.5);
        const reenterAlong = -Math.sqrt(Math.max(25, 25.2 * 25.2 - clampedPerp * clampedPerp));
        s.x = windDirX * reenterAlong - windDirZ * clampedPerp;
        s.z = windDirZ * reenterAlong + windDirX * clampedPerp;
        s.heatLift = 0;
      }

      // Cutaway culling inside bunker box so indoor shelter view stays 100% crisp
      const insideBunkerBox = Math.abs(s.x) < 5.3 && Math.abs(s.z) < 4.5;
      let cutawayMask = 1.0;
      if (insideBunkerBox && effectiveCutaway > 0.15) {
        cutawayMask = THREE.MathUtils.clamp(1 - (effectiveCutaway - 0.15) / 0.25, 0, 1);
      }

      // Thermal updraft check against all active braziers & bunker furnace warm perimeter
      let targetHeat = 0;
      for (let h = 0; h < heatCount; h++) {
        const hs = this.ribbonHeatScratch[h];
        const dx = s.x - hs.x;
        const dz = s.z - hs.z;
        const d = Math.hypot(dx, dz);
        if (d < hs.radius) {
          const prox = 1 - d / hs.radius;
          const smoothProx = prox * prox * (3 - 2 * prox);
          const influence = smoothProx * Math.min(1, 0.45 + hs.heatOutput * 0.72);
          if (influence > targetHeat) {
            targetHeat = influence;
          }
        }
      }

      if (!this.ribbonInitialized) {
        s.heatLift = targetHeat;
      } else {
        s.heatLift += (targetHeat - s.heatLift) * heatDamp;
      }

      const flutterY =
        Math.sin(this.ribbonFlowClock * 1.9 + s.phase) * 0.22 * (this.reducedMotion ? 0.45 : 1.0);
      const liftY = s.heatLift * (1.2 + s.liftBonus * 1.2); // +1.2..2.4m thermal rise
      let ry = s.yBase + flutterY + liftY;

      // In outdoor view, lift ribbons gently over the pitched bunker roofline so they never clip through walls
      if (effectiveCutaway <= 0.15 && Math.abs(s.x) < 5.0 && Math.abs(s.z) < 4.35) {
        const roofClearY = 5.38 - Math.min(4.32, Math.abs(s.z)) * 0.48;
        if (ry < roofClearY) {
          ry = roofClearY;
        }
      }

      // Near-camera culling (smoothly scale down ribbons closer than 6.5m to lens)
      const camDist = Math.hypot(s.x - cameraPos.x, ry - cameraPos.y, s.z - cameraPos.z);
      const camFade =
        camDist < 6.5 ? THREE.MathUtils.clamp((camDist - 3.8) / (6.5 - 3.8), 0, 1) : 1.0;

      const vis = cutawayMask * camFade;
      const i4 = i * 4;
      if (vis <= 0.02) {
        dummy.position.set(0, -100, 0);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        this.ribbonMesh.setMatrixAt(i, dummy.matrix);
        dataArr[i4] = 0;
        dataArr[i4 + 1] = 0;
        dataArr[i4 + 2] = s.phase;
        dataArr[i4 + 3] = s.swirlDir;
        continue;
      }

      activeCount++;
      if (s.heatLift > 0.12) {
        risingCount++;
      }

      const baseOpacity =
        (0.26 + storm * 0.24 + surgeBoost * 0.10 + iceTide * 0.08 + s.heatLift * 0.14) *
        motionOpacityMult *
        vis;
      const finalOpacity = Math.min(0.68, baseOpacity);

      const swirlYaw = s.heatLift * 0.44 * s.swirlDir;
      const flutterYaw = Math.sin(this.ribbonFlowClock * 1.3 + s.phase) * 0.06;
      const pitchUp = -s.heatLift * 0.34;
      const roll =
        Math.sin(this.ribbonFlowClock * 1.6 + s.phase) * 0.16 + s.heatLift * 0.22 * s.swirlDir;

      const visScale = 0.5 + 0.5 * vis;
      const lenScale = s.length * (1 + storm * 0.26 + surgeBoost * 0.14) * visScale;
      const widScale = s.width * (1 + s.heatLift * 0.24) * visScale;

      dummy.position.set(s.x, ry, s.z);
      dummy.rotation.set(pitchUp, windYaw + swirlYaw + flutterYaw, roll);
      dummy.scale.set(widScale, 1.0, lenScale);
      dummy.updateMatrix();
      this.ribbonMesh.setMatrixAt(i, dummy.matrix);

      dataArr[i4] = finalOpacity;
      dataArr[i4 + 1] = s.heatLift;
      dataArr[i4 + 2] = s.phase;
      dataArr[i4 + 3] = s.swirlDir;
    }

    this.ribbonInitialized = true;
    this.activeRibbonCount = activeCount;
    this.risingAroundHeatCount = risingCount;
    this.lastStormIntensity = storm;
    this.ribbonMesh.instanceMatrix.needsUpdate = true;
    this.ribbonDataAttr.needsUpdate = true;
  }

  /**
   * v12.0 Inspection & QA debug readout for translucent wind-stream snow ribbons.
   */
  public getWindRibbonDebug(): {
    activeRibbons: number;
    totalRibbons: number;
    risingAroundHeatCount: number;
    stormIntensity: number;
    reducedMotion: boolean;
  } {
    return {
      activeRibbons: this.activeRibbonCount,
      totalRibbons: this.ribbonCount,
      risingAroundHeatCount: this.risingAroundHeatCount,
      stormIntensity: Number(this.lastStormIntensity.toFixed(3)),
      reducedMotion: this.reducedMotion,
    };
  }

  private sampleDayPalette(
    hours: number,
    hourOfDay: number,
    surgeActive: boolean,
    whiteoutFactor: number,
  ): {
    hemiIntensity: number;
    keyIntensity: number;
    rimIntensity: number;
    fogDensity: number;
    nightFactor: number;
  } {
    const dayProgress = Math.max(0, Math.min(2, hours / 24));
    const dayWave = 0.5 - 0.5 * Math.cos((hourOfDay / 24) * Math.PI * 2);
    const daylight = Math.pow(dayWave, 0.85);
    const nightFactor = 1 - daylight;

    const blendPair = (
      dayA: DayPalette,
      nightA: DayPalette,
      dayB: DayPalette,
      nightB: DayPalette,
      t: number,
    ) => {
      const lerpColor = (
        out: THREE.Color,
        aDay: THREE.Color,
        aNight: THREE.Color,
        bDay: THREE.Color,
        bNight: THREE.Color,
      ) => {
        const rA = aNight.r + (aDay.r - aNight.r) * daylight;
        const gA = aNight.g + (aDay.g - aNight.g) * daylight;
        const bA = aNight.b + (aDay.b - aNight.b) * daylight;
        const rB = bNight.r + (bDay.r - bNight.r) * daylight;
        const gB = bNight.g + (bDay.g - bNight.g) * daylight;
        const bB = bNight.b + (bDay.b - bNight.b) * daylight;
        out.setRGB(rA + (rB - rA) * t, gA + (gB - gA) * t, bA + (bB - bA) * t);
      };
      const lerpScalar = (aD: number, aN: number, bD: number, bN: number) => {
        const vA = aN + (aD - aN) * daylight;
        const vB = bN + (bD - bN) * daylight;
        return vA + (vB - vA) * t;
      };

      lerpColor(this.tmpSkyTop, dayA.skyTop, nightA.skyTop, dayB.skyTop, nightB.skyTop);
      lerpColor(this.tmpSkyHorizon, dayA.skyHorizon, nightA.skyHorizon, dayB.skyHorizon, nightB.skyHorizon);
      lerpColor(this.tmpSunGlow, dayA.sunGlow, nightA.sunGlow, dayB.sunGlow, nightB.sunGlow);
      lerpColor(this.tmpHemiSky, dayA.hemiSky, nightA.hemiSky, dayB.hemiSky, nightB.hemiSky);
      lerpColor(this.tmpHemiGround, dayA.hemiGround, nightA.hemiGround, dayB.hemiGround, nightB.hemiGround);
      lerpColor(this.tmpKeyCol, dayA.keyColor, nightA.keyColor, dayB.keyColor, nightB.keyColor);
      lerpColor(this.tmpRimCol, dayA.rimColor, nightA.rimColor, dayB.rimColor, nightB.rimColor);

      let hemiIntensity = lerpScalar(dayA.hemiIntensity, nightA.hemiIntensity, dayB.hemiIntensity, nightB.hemiIntensity);
      let keyIntensity = lerpScalar(dayA.keyIntensity, nightA.keyIntensity, dayB.keyIntensity, nightB.keyIntensity);
      let rimIntensity = lerpScalar(dayA.rimIntensity, nightA.rimIntensity, dayB.rimIntensity, nightB.rimIntensity);
      let fogDensity = lerpScalar(dayA.fogDensity, nightA.fogDensity, dayB.fogDensity, nightB.fogDensity);

      // Day 3 (-85C) & surge whiteout tint: icy blue-white oppressive fog while keeping furnace contrast vivid
      if (whiteoutFactor > 0.05) {
        this.tmpSkyHorizon.lerp(this.tmpWhiteoutTint, whiteoutFactor * 0.28);
        fogDensity += whiteoutFactor * 0.0032;
      }

      if (surgeActive) {
        this.tmpSkyHorizon.lerp(this.tmpSurgeTint, 0.34);
        fogDensity += 0.0058;
        keyIntensity *= 0.86;
        rimIntensity *= 1.24;
      }

      // Clamp fog density so gameplay remains readable even at peak -85C blizzard surge
      fogDensity = Math.min(0.0325, fogDensity);
      hemiIntensity = Math.max(0.64, hemiIntensity);
      keyIntensity = Math.max(0.72, keyIntensity);

      return { hemiIntensity, keyIntensity, rimIntensity, fogDensity, nightFactor };
    };

    if (dayProgress <= 1) {
      return blendPair(DAY1_DAY, DAY1_NIGHT, DAY2_DAY, DAY2_NIGHT, dayProgress);
    }
    return blendPair(DAY2_DAY, DAY2_NIGHT, DAY3_DAY, DAY3_NIGHT, dayProgress - 1);
  }

  /**
   * Evaluates a smooth, non-strobing atmospheric lightning envelope:
   * - Standard: crisp 0.07s rise -> soft secondary cloud bounce -> 0.52s exponential decay.
   * - Reduced motion: gentle 0.36s smoothstep swell capped at 0.22x -> 0.84s slow fade (zero strobe spikes).
   */
  private evaluateLightningEnvelope(elapsed: number, reducedMotion = false): number {
    if (elapsed < 0) return 0;
    if (reducedMotion) {
      if (elapsed < 0.36) {
        const u = elapsed / 0.36;
        return 0.22 * (u * u * (3 - 2 * u));
      }
      const d = (elapsed - 0.36) / 0.84;
      if (d >= 1) return 0;
      const fade = 1 - d;
      return 0.22 * fade * fade * (3 - 2 * fade);
    }
    if (elapsed < 0.07) {
      return Math.pow(elapsed / 0.07, 0.65);
    }
    const dtPost = elapsed - 0.07;
    if (dtPost > 0.62) return 0;
    const primary = Math.exp(-dtPost / 0.165);
    const secondary = 0.34 * Math.exp(-Math.pow((dtPost - 0.14) / 0.048, 2));
    const tailFade = dtPost > 0.46 ? Math.max(0, 1 - (dtPost - 0.46) / 0.16) : 1;
    return Math.min(1.0, (primary + secondary) * tailFade);
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = Boolean(enabled);
    if (this.reducedMotion && this.lightningFlash > 0.24) {
      this.lightningFlash = 0.24;
      this.applyLightningVisuals();
    }
  }

  private applyLightningVisuals(): void {
    const flash = this.lightningFlash;
    this.skyUniforms.uLightningFlash.value = flash;
    const cosAz = Math.cos(this.lightningAzimuth);
    const sinAz = Math.sin(this.lightningAzimuth);
    this.skyUniforms.uLightningDir.value.set(cosAz * 0.84, 0.54, sinAz * 0.84).normalize();
    this.lightningLight.position.set(cosAz * 34, 34, sinAz * 34);
    this.lightningLight.intensity = Math.min(2.8, flash * 2.8);
  }

  /**
   * Triggers a high-altitude atmospheric cold-cyan lightning strike immediately
   * (also usable for deterministic QA) and queues a 1.2s delayed thunder flag.
   */
  public triggerLightning(strength = 1.0): void {
    this.lightningStrength = THREE.MathUtils.clamp(strength, 0.2, 1.5);
    this.lightningElapsed = 0.02;
    this.lightningAzimuth = this.lightningRng() * Math.PI * 2;
    this.lightningStrikesCount++;
    const env = this.evaluateLightningEnvelope(this.lightningElapsed, this.reducedMotion);
    this.lightningFlash = this.reducedMotion
      ? Math.min(0.24, env * this.lightningStrength)
      : Math.min(1.2, env * this.lightningStrength);
    if (this.pendingThunderTimers.length < 4) {
      this.pendingThunderTimers.push(1.2);
    } else {
      this.pendingThunderTimers[this.pendingThunderTimers.length - 1] = 1.2;
    }
    this.applyLightningVisuals();
  }

  /**
   * Returns true once after a strike's 1.2s distant thunder delay elapses.
   */
  public consumePendingThunder(): boolean {
    if (this.thunderReady) {
      this.thunderReady = false;
      return true;
    }
    return false;
  }

  /**
   * Inspection & QA debug readout for high-altitude atmospheric lightning.
   */
  public getLightningDebug(): { flash: number; strikesCount: number; pendingThunder: boolean } {
    return {
      flash: Number(this.lightningFlash.toFixed(3)),
      strikesCount: this.lightningStrikesCount,
      pendingThunder: this.thunderReady || this.pendingThunderTimers.length > 0,
    };
  }

  /**
   * v8.0 Returns zero-allocation aurora bounce lighting parameters synced in phase
   * with the sky dome aurora ribbons so World3D snow slopes breathe in unison.
   */
  public getAuroraBounceParams(state: GameStateSnapshot): { strength: number; phase: number } {
    const intensity = computeAuroraBounceStrength(state, this.iceTideBlend);
    this.auroraBounceScratch.strength = intensity;
    this.auroraBounceScratch.phase = this.auroraPhase;
    this.auroraStateScratch.intensity = intensity;
    this.auroraStateScratch.phase = this.auroraPhase;
    return this.auroraBounceScratch;
  }

  /**
   * v14.0 Returns zero-allocation live aurora telemetry (intensity & reducedMotion-aware phase)
   * consumed by World3D wet cobblestone & icequake fissure reflection shaders.
   */
  public getAuroraState(state?: GameStateSnapshot): { intensity: number; phase: number } {
    if (state) {
      this.auroraStateScratch.intensity = computeAuroraBounceStrength(state, this.iceTideBlend);
    }
    this.auroraStateScratch.phase = this.auroraPhase;
    return this.auroraStateScratch;
  }

  /**
   * Clears transient lightning & ice-tide timers cleanly across restarts
   * with zero geometry/texture allocations or leaks.
   */
  public reset(): void {
    this.iceTideBlend = 0;
    this.auroraPhase = 0;
    this.auroraBounceScratch.strength = 0;
    this.auroraBounceScratch.phase = 0;
    this.auroraStateScratch.intensity = 0;
    this.auroraStateScratch.phase = 0;
    this.lastStateElapsed = -1;
    this.lightningRng = createMulberry32(0x11647006);
    this.nextLightningCooldown = 15 + this.lightningRng() * 8;
    this.lightningElapsed = -1;
    this.lightningStrength = 1.0;
    this.lightningFlash = 0;
    this.lightningStrikesCount = 0;
    this.pendingThunderTimers.length = 0;
    this.thunderReady = false;
    this.ribbonFlowClock = 0;
    this.activeRibbonCount = 0;
    this.risingAroundHeatCount = 0;
    this.lastStormIntensity = 0;
    this.seedWindRibbonSlots();
    this.applyLightningVisuals();
  }

  private updateLightning(state: GameStateSnapshot, dt: number): void {
    // Advance queued 1.2s distant thunder timers
    for (let i = this.pendingThunderTimers.length - 1; i >= 0; i--) {
      this.pendingThunderTimers[i] -= dt;
      if (this.pendingThunderTimers[i] <= 0) {
        this.pendingThunderTimers.splice(i, 1);
        this.thunderReady = true;
      }
    }

    // Probabilistically trigger every ~15-23s during Day 3 (<= -85C) or Endless Polar Night Ice-Tide
    const eligible =
      state.mode === 'playing' &&
      (state.weather.outsideTempC <= -85 || Boolean(state.endless?.iceTideActive));
    if (eligible) {
      this.nextLightningCooldown -= dt;
      if (this.nextLightningCooldown <= 0) {
        const strength = 0.85 + this.lightningRng() * 0.25;
        this.triggerLightning(strength);
        this.nextLightningCooldown = 15 + this.lightningRng() * 8;
      }
    }

    // Advance active flash envelope (never strobing or blinding; softened in reducedMotion mode)
    const endDuration = this.reducedMotion ? 1.2 : 0.62;
    if (this.lightningElapsed >= 0) {
      this.lightningElapsed += dt;
      const env = this.evaluateLightningEnvelope(this.lightningElapsed, this.reducedMotion);
      if (env <= 0.001 && this.lightningElapsed > endDuration) {
        this.lightningElapsed = -1;
        if (this.reducedMotion) {
          this.lightningFlash += (0 - this.lightningFlash) * (1 - Math.exp(-5.0 * dt));
          if (this.lightningFlash < 0.002) this.lightningFlash = 0;
        } else {
          this.lightningFlash = 0;
        }
      } else if (this.reducedMotion) {
        const target = Math.min(0.24, env * this.lightningStrength);
        const smooth = 1 - Math.exp(-5.0 * dt);
        this.lightningFlash += (target - this.lightningFlash) * smooth;
        if (this.lightningFlash > 0.24) this.lightningFlash = 0.24;
      } else {
        this.lightningFlash = Math.min(1.2, env * this.lightningStrength);
      }
    } else if (this.reducedMotion && this.lightningFlash > 0) {
      this.lightningFlash += (0 - this.lightningFlash) * (1 - Math.exp(-5.0 * dt));
      if (this.lightningFlash < 0.002) this.lightningFlash = 0;
    } else {
      this.lightningFlash = 0;
    }

    this.applyLightningVisuals();
  }

  public update(
    state: GameStateSnapshot,
    cameraPos: THREE.Vector3,
    dt: number,
    reducedMotion?: boolean,
    cutawayOverride?: number,
    heatSourcesOverride?: ReadonlyArray<WindRibbonHeatSource>,
  ): void {
    if (reducedMotion !== undefined) {
      this.reducedMotion = Boolean(reducedMotion);
    }
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.elapsedTime += safeDt;
    this.auroraPhase += safeDt * (this.reducedMotion ? 0.28 : 1.0);

    if (this.lastStateElapsed > 0.5 && state.elapsedRealSec < 0.25) {
      this.reset();
    }
    this.lastStateElapsed = state.elapsedRealSec;

    this.updateLightning(state, safeDt);

    const { weather, furnace } = state;
    const storm = Math.max(0, Math.min(1, weather.stormIntensity));
    const surgeBoost = weather.surgeActive ? 1 : 0;
    const coldFactor = THREE.MathUtils.clamp((-weather.outsideTempC - 22) / 63, 0, 1);

    // Smooth Polar Night Ice-Tide blend for Endless Frost (Day 4, Day 5+)
    const targetIceTide = state.endless?.iceTideActive ? 1.0 : 0.0;
    this.iceTideBlend += (targetIceTide - this.iceTideBlend) * Math.min(1, safeDt * 2.2);
    const iceTide = this.iceTideBlend;
    const endlessDepth = weather.day >= 4 ? Math.min(1, (weather.day - 3) * 0.35) : 0;

    // Day 3+ (-85C / Endless) & surge whiteout escalation factor (day >= 3 preserves full arctic intensity)
    const dayWhiteoutBase =
      weather.day <= 1 ? 0.0 : weather.day === 2 ? 0.28 : weather.day === 3 ? 0.72 : 0.8;
    const whiteout = THREE.MathUtils.clamp(
      dayWhiteoutBase * 0.65 + coldFactor * 0.35 + surgeBoost * 0.38 + iceTide * 0.18,
      0,
      1,
    );

    // Rhythmic howling gust pulses that intensify on Day 3+, surges, and Polar Night Ice-Tide
    const rawGust =
      0.5 +
      0.32 * Math.sin(this.elapsedTime * 1.35) +
      0.18 * Math.sin(this.elapsedTime * 3.15 + 1.2);
    const gustPulse =
      Math.pow(Math.max(0, rawGust), 1.6) *
      (0.28 + storm * 0.45 + whiteout * 0.45 + surgeBoost * 0.38 + iceTide * 0.32);

    // 1. Dynamic Sky, Fog & Lighting (+ Icequake / Polar Night Ice-Tide indigo-cyan contrast boost)
    const iceActive = Boolean(state.icequake?.active);
    const iceRaw = state.icequake ? THREE.MathUtils.clamp(state.icequake.intensity, 0, 1) : 0;
    const iceStrength = iceActive ? Math.max(iceRaw, 0.32) : iceRaw;

    const lit = this.sampleDayPalette(weather.hours, weather.hourOfDay, weather.surgeActive, whiteout);

    if (iceStrength > 0.01) {
      this.tmpSkyHorizon.lerp(this.tmpIceHorizonTint, iceStrength * 0.24);
      this.tmpRimCol.lerp(this.tmpIceRimTint, iceStrength * 0.52);
      this.tmpKeyCol.lerp(this.tmpIceKeyTint, iceStrength * 0.24);
      lit.rimIntensity += iceStrength * 0.42;
    }

    // Polar Night Ice-Tide & Endless deep indigo-cyan tint
    const polarNightShift = Math.min(1, iceTide * 0.85 + endlessDepth * 0.25);
    if (polarNightShift > 0.01) {
      this.tmpSkyTop.lerp(this.tmpIceTideTopTint, polarNightShift * 0.62);
      this.tmpSkyHorizon.lerp(this.tmpIceTideHorizonTint, polarNightShift * 0.42);
      this.tmpRimCol.lerp(this.tmpIceTideRimTint, polarNightShift * 0.55);
      lit.rimIntensity += polarNightShift * 0.38;
    }

    // v4.0 Rooftop Signal Flare crimson blizzard sky illumination
    const flareGlow = state.flare ? THREE.MathUtils.clamp(state.flare.glowIntensity, 0, 1) : 0;
    if (flareGlow > 0.01) {
      const flareFlicker = 0.92 + 0.08 * Math.sin(this.elapsedTime * 15.0);
      const g = flareGlow * flareFlicker;
      this.tmpSkyTop.lerp(this.tmpFlareSkyTint, g * 0.42);
      this.tmpSkyHorizon.lerp(this.tmpFlareHorizonTint, g * 0.34);
      this.tmpHemiSky.lerp(this.tmpFlareHemiTint, g * 0.28);
      this.tmpRimCol.lerp(this.tmpFlareRimTint, g * 0.58);
      lit.rimIntensity += g * 0.55;
      lit.hemiIntensity += g * 0.14;
    }

    // Subtle horizon & rim blue-white glow during high-altitude lightning flash
    if (this.lightningFlash > 0.005) {
      const lf = Math.min(1, this.lightningFlash);
      this.tmpSkyHorizon.lerp(this.tmpLightningHorizonTint, lf * 0.14);
      lit.rimIntensity += lf * 0.45;
    }

    // High-altitude opening dive camera (y ~ 32) fog relief so far landmarks read vividly from above
    const highAltClear = THREE.MathUtils.clamp((cameraPos.y - 16) / 18, 0, 1);

    this.bgColor.copy(this.tmpSkyHorizon);
    this.fog.color.copy(this.tmpSkyHorizon);
    const rawTargetFog = Math.min(
      0.035,
      lit.fogDensity + gustPulse * 0.0022 + iceStrength * 0.0038 + iceTide * 0.0024,
    );
    const targetFog = rawTargetFog * (1 - highAltClear * 0.24);
    this.fog.density += (targetFog - this.fog.density) * Math.min(1, safeDt * 2.5);

    this.hemiLight.color.copy(this.tmpHemiSky);
    this.hemiLight.groundColor.copy(this.tmpHemiGround);
    this.hemiLight.intensity = lit.hemiIntensity;

    const sunAngle = ((weather.hourOfDay - 6) / 24) * Math.PI * 2;
    const elev = 0.44 + 0.34 * Math.max(0, Math.sin(sunAngle));
    const azim = Math.cos(sunAngle) * 0.85 + 0.55;
    const lightDist = 42;
    this.keyLight.position.set(
      Math.cos(azim) * lightDist,
      Math.sin(elev) * lightDist + 12,
      Math.sin(azim) * lightDist * 0.8 + 10,
    );
    this.keyLight.color.copy(this.tmpKeyCol);
    this.keyLight.intensity = lit.keyIntensity;

    this.rimLight.color.copy(this.tmpRimCol);
    this.rimLight.intensity = lit.rimIntensity;

    // Gentle sky dome vertical follow during high-altitude opening dive (stays well inside camera.far)
    const skyY = Math.min(14, Math.max(0, cameraPos.y - 16) * 0.42);
    this.skyDome.position.set(cameraPos.x, skyY, cameraPos.z);
    this.skyUniforms.uTopColor.value.copy(this.tmpSkyTop);
    this.skyUniforms.uHorizonColor.value.copy(this.tmpSkyHorizon);
    this.skyUniforms.uGlowColor.value.copy(this.tmpSunGlow);
    this.skyUniforms.uSunDir.value.copy(this.keyLight.position).normalize();
    this.skyUniforms.uStorm.value = Math.min(1, storm + surgeBoost * 0.3 + iceTide * 0.2);
    this.skyUniforms.uWhiteout.value = whiteout;
    const computedAurora = computeAuroraBounceStrength(state, iceTide);
    const baseAurora = Math.min(1.15, Math.max(0, (weather.hours - 16) / 36));
    const day3PlusAuroraFloor =
      weather.day >= 3 ? Math.max(lit.nightFactor, 0.48 + endlessDepth * 0.34) : lit.nightFactor;
    this.skyUniforms.uAurora.value = Math.min(
      1.45,
      Math.max(computedAurora * 0.96, day3PlusAuroraFloor * baseAurora + iceTide * 0.65),
    );
    this.skyUniforms.uIceTide.value = iceTide;
    this.skyUniforms.uFlareGlow.value = flareGlow;
    this.skyUniforms.uTime.value = this.elapsedTime;
    this.auroraBounceScratch.strength = computedAurora;
    this.auroraBounceScratch.phase = this.auroraPhase;
    this.auroraStateScratch.intensity = computedAurora;
    this.auroraStateScratch.phase = this.auroraPhase;

    // 2. Wind & Snowfall Kinematics (Day 3+ & Endless Polar Night Ice-Tide intensity)
    const dayScale = weather.day <= 1 ? 0.85 : weather.day === 2 ? 1.3 : weather.day === 3 ? 1.85 : 2.05;
    const windMul = (1.15 + storm * 1.45 + surgeBoost * 0.95 + gustPulse * 0.65 + iceTide * 0.45) * dayScale;
    const baseWindX = weather.windX === 0 && weather.windZ === 0 ? -3.5 : weather.windX;
    const baseWindZ = weather.windX === 0 && weather.windZ === 0 ? 1.8 : weather.windZ;
    const vx = baseWindX * windMul;
    const vz = baseWindZ * windMul;
    const fallBase = (3.4 + storm * 3.8 + surgeBoost * 2.2 + iceTide * 1.4) * (0.85 + dayScale * 0.15);

    const activeSnowRatio = Math.min(
      1,
      0.42 + Math.min(3, Math.max(0, weather.day - 1)) * 0.24 + storm * 0.24 + surgeBoost * 0.2 + iceTide * 0.2,
    );
    const activeSnowCount = Math.floor(this.snowCount * activeSnowRatio);
    this.snowGeo.setDrawRange(0, activeSnowCount);
    this.snowMat.opacity = Math.min(
      0.95,
      (0.56 + storm * 0.26 + whiteout * 0.14 + surgeBoost * 0.12 + iceTide * 0.1) * (1 - highAltClear * 0.18),
    );
    this.snowMat.size = 0.28 + storm * 0.12 + whiteout * 0.06 + surgeBoost * 0.05 + highAltClear * 0.06;

    const camX = cameraPos.x;
    const camZ = cameraPos.z;
    const snowHeightSpan = 32;

    for (let i = 0; i < activeSnowCount; i++) {
      const i3 = i * 3;
      const fallMul = this.snowSeeds[i3];
      const phase = this.snowSeeds[i3 + 1];
      const windSus = this.snowSeeds[i3 + 2];

      const flutterX = Math.sin(this.elapsedTime * 2.1 + phase) * 0.65;
      const flutterZ = Math.cos(this.elapsedTime * 1.7 + phase) * 0.65;

      let x = this.snowPositions[i3] + (vx * windSus + flutterX) * safeDt;
      let y = this.snowPositions[i3 + 1] - fallBase * fallMul * safeDt;
      let z = this.snowPositions[i3 + 2] + (vz * windSus + flutterZ) * safeDt;

      if (y < 0.05) {
        y += snowHeightSpan;
      }
      x = wrapCoord(x, camX, 68);
      z = wrapCoord(z, camZ, 68);

      this.snowPositions[i3] = x;
      this.snowPositions[i3 + 1] = y;
      this.snowPositions[i3 + 2] = z;
    }
    (this.snowGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // 3. Wind-Slanted Blizzard Snow Streaks (InstancedMesh, expanded 64m span for far landmarks)
    const indoorCut = state.player.insideBunker || state.forceIndoorView;
    const activeStreakRatio = Math.min(
      1,
      0.18 + Math.min(3, Math.max(0, weather.day - 1)) * 0.34 + storm * 0.35 + surgeBoost * 0.35 + iceTide * 0.25,
    );
    const activeStreaks = Math.floor(this.streakCount * activeStreakRatio);
    this.streakMesh.count = activeStreaks;
    const baseStreakOpacity =
      Math.min(0.72, 0.14 + storm * 0.28 + whiteout * 0.16 + surgeBoost * 0.2 + iceTide * 0.14) *
      (1 - highAltClear * 0.35);
    this.streakMat.opacity = indoorCut ? baseStreakOpacity * 0.45 : baseStreakOpacity;

    this.dirVec.set(vx * 1.65, -fallBase * 1.35, vz * 1.65).normalize();
    this.quatTmp.setFromUnitVectors(this.upVec, this.dirVec);

    const streakLenScale = 0.9 + storm * 1.15 + whiteout * 0.55 + surgeBoost * 0.85 + iceTide * 0.45;
    const lensRejectDistSq = 22 + highAltClear * 18;
    for (let i = 0; i < activeStreaks; i++) {
      const st = this.streaks[i];
      st.x = wrapCoord(st.x + vx * 1.8 * st.speedMul * safeDt, camX, 64);
      st.z = wrapCoord(st.z + vz * 1.8 * st.speedMul * safeDt, camZ, 64);
      st.y -= fallBase * 1.45 * st.speedMul * safeDt;
      if (st.y < 0.1) st.y += 26;

      // Reject near-camera lens streaks and indoor shelter-interior streaks for clean framing
      const dxCam = st.x - cameraPos.x;
      const dyCam = st.y - cameraPos.y;
      const dzCam = st.z - cameraPos.z;
      const tooCloseToLens = dxCam * dxCam + dyCam * dyCam + dzCam * dzCam < lensRejectDistSq;
      const insideShelterBox =
        indoorCut && Math.abs(st.x) < 5.4 && Math.abs(st.z) < 4.5 && st.y < 5.5;

      if (tooCloseToLens || insideShelterBox) {
        this.streakDummy.position.set(0, -100, 0);
        this.streakDummy.scale.set(0, 0, 0);
      } else {
        this.streakDummy.position.set(st.x, st.y, st.z);
        this.streakDummy.quaternion.copy(this.quatTmp);
        this.streakDummy.scale.set(1, st.length * streakLenScale, 1);
      }
      this.streakDummy.updateMatrix();
      this.streakMesh.setMatrixAt(i, this.streakDummy.matrix);
    }
    this.streakMesh.instanceMatrix.needsUpdate = true;

    // 4. Low-Altitude Swirling Ground Spindrift Mist (y = 0.2..1.7, heavier during Ice-Tide, expanded 62m span)
    this.mistMat.opacity = Math.min(
      0.58,
      0.14 + storm * 0.18 + whiteout * 0.14 + surgeBoost * 0.15 + iceTide * 0.16,
    );
    this.mistMat.size = 3.0 + whiteout * 1.2 + surgeBoost * 0.6 + iceTide * 0.75;
    for (let i = 0; i < this.mistCount; i++) {
      const i3 = i * 3;
      const speedMul = this.mistSeeds[i * 2];
      const phase = this.mistSeeds[i * 2 + 1];

      let mx = this.mistPositions[i3] + vx * 1.35 * speedMul * safeDt;
      let mz = this.mistPositions[i3 + 2] + vz * 1.35 * speedMul * safeDt;
      const swirl = Math.sin(this.elapsedTime * 1.8 + phase) * 0.35;
      const my = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(this.elapsedTime * 1.1 + phase)) + swirl * 0.25;

      mx = wrapCoord(mx, camX, 62);
      mz = wrapCoord(mz, camZ, 62);

      this.mistPositions[i3] = mx;
      this.mistPositions[i3 + 1] = Math.max(0.2, Math.min(1.7, my));
      this.mistPositions[i3 + 2] = mz;
    }
    (this.mistGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // 5. Diagonal Volumetric Wind-Snow Light Beams & Blowing Snow Curtains (1 InstancedMesh, 58m span)
    const activeBeams = Math.min(
      this.beamCount,
      Math.max(4, Math.round(5 + Math.min(4, weather.day) * 2.5 + storm * 3 + surgeBoost * 3 + iceTide * 2)),
    );
    this.beamMesh.count = activeBeams;
    const beamAltScale = 1 - highAltClear * 0.45;
    this.beamUniforms.uTime.value = this.elapsedTime;
    this.beamUniforms.uIntensity.value = (indoorCut ? storm * 0.42 : storm) * beamAltScale;
    this.beamUniforms.uWhiteout.value = (indoorCut ? whiteout * 0.45 : whiteout) * beamAltScale;
    this.beamUniforms.uGust.value = gustPulse + iceTide * 0.3;
    this.beamUniforms.uMeltRadius.value = furnace.meltRadius;

    // Orient volumetric curtains softly toward the camera horizontal look angle with wind slant
    const windAngle = Math.atan2(baseWindZ, baseWindX);
    const camYaw = Math.atan2(cameraPos.x - state.player.x, cameraPos.z - state.player.z);
    for (let i = 0; i < activeBeams; i++) {
      const b = this.beamSlots[i];
      b.x = wrapCoord(b.x + vx * 0.55 * b.speedMul * safeDt, state.player.x, 58);
      b.z = wrapCoord(b.z + vz * 0.55 * b.speedMul * safeDt, state.player.z, 58);

      const bobY = Math.sin(this.elapsedTime * 0.55 + i * 1.3) * 0.55;
      this.tmpDummy.position.set(b.x, b.y + bobY, b.z);
      this.tmpDummy.rotation.set(
        b.tiltBias - whiteout * 0.08,
        camYaw + b.yawOffset,
        -0.28 - storm * 0.14 - gustPulse * 0.1,
      );
      const scaleBoost = 1 + whiteout * 0.25 + surgeBoost * 0.15 + iceTide * 0.15;
      this.tmpDummy.scale.set(b.width * scaleBoost, b.height * scaleBoost, 1);
      this.tmpDummy.updateMatrix();
      this.beamMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.beamMesh.instanceMatrix.needsUpdate = true;

    // 6. Dense Low-Altitude Ground Spindrift Snow Streams (1 InstancedMesh, 64m span, boosted on Ice-Tide)
    const activeStreams = Math.min(
      this.streamCount,
      Math.max(5, Math.round(5 + Math.min(3, Math.max(0, weather.day - 1)) * 5 + storm * 4 + surgeBoost * 4 + iceTide * 4)),
    );
    this.streamMesh.count = activeStreams;
    this.streamUniforms.uTime.value = this.elapsedTime;
    this.streamUniforms.uIntensity.value = Math.min(1.25, storm + iceTide * 0.35);
    this.streamUniforms.uWhiteout.value = Math.min(1.2, whiteout + iceTide * 0.25);
    this.streamUniforms.uGust.value = gustPulse + iceTide * 0.38;
    this.streamUniforms.uMeltRadius.value = furnace.meltRadius;

    for (let i = 0; i < activeStreams; i++) {
      const s = this.streamSlots[i];
      s.x = wrapCoord(s.x + vx * 1.15 * s.speedMul * safeDt, state.player.x, 64);
      s.z = wrapCoord(s.z + vz * 1.15 * s.speedMul * safeDt, state.player.z, 64);

      const waveY = Math.sin(this.elapsedTime * 1.4 + s.phase) * 0.18;
      this.tmpDummy.position.set(s.x, s.y + waveY, s.z);
      // Align ribbon along wind direction and pitch ~42deg so readable from elevated camera
      this.tmpDummy.rotation.set(-0.74, -windAngle, 0);
      const lenScale = 1 + storm * 0.35 + whiteout * 0.3 + gustPulse * 0.2 + iceTide * 0.25;
      this.tmpDummy.scale.set(s.length * lenScale, s.width * (1 + whiteout * 0.25 + iceTide * 0.2), 1);
      this.tmpDummy.updateMatrix();
      this.streamMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.streamMesh.instanceMatrix.needsUpdate = true;

    // 7. Bunker Chimney Smoke (28 pooled puffs in 1 single InstancedMesh draw call!)
    const chimneyX = BUNKER_BOUNDS.furnaceX;
    const chimneyY = 5.25;
    const chimneyZ = BUNKER_BOUNDS.furnaceZ;
    const hasFuel = furnace.fuel > 0.5;
    const heat = hasFuel ? Math.max(0.18, furnace.heatOutput) : 0.08;
    const flare = furnace.stokeFlare;
    const smokeAlphas = this.smokeAlphaAttr.array as Float32Array;

    for (let i = 0; i < this.smokeCount; i++) {
      const puff = this.smokeSlots[i];
      puff.age += safeDt * (0.85 + heat * 0.45);
      if (puff.age >= puff.maxAge) {
        puff.age %= puff.maxAge;
      }

      const t = puff.age / puff.maxAge;
      const rise = t * puff.riseSpeed * (2.6 + heat * 2.1);
      const bend = t * t * (1.85 + storm * 1.15 + surgeBoost * 0.75 + gustPulse * 0.45);
      const swirlX =
        Math.sin(this.elapsedTime * 1.9 + puff.swirlPhase + t * 4.0) * puff.swirlAmp * (0.4 + t);
      const swirlZ =
        Math.cos(this.elapsedTime * 1.5 + puff.swirlPhase + t * 3.5) * puff.swirlAmp * (0.4 + t);

      const thickness = hasFuel ? 0.55 + heat * 0.85 + flare * 0.35 : 0.32;
      const scale = puff.baseRadius * thickness * (0.55 + t * 2.1);

      const fadeIn = Math.min(1, t / 0.14);
      const fadeOut = 1 - Math.pow(t, 1.55);
      const baseOpacity = hasFuel ? 0.24 + heat * 0.34 + flare * 0.16 : 0.12;
      const alpha = Math.max(0, fadeIn * fadeOut * baseOpacity);

      this.tmpDummy.position.set(
        chimneyX + baseWindX * bend * 0.65 + swirlX,
        chimneyY + rise,
        chimneyZ + baseWindZ * bend * 0.65 + swirlZ,
      );
      this.tmpDummy.rotation.set(t * 1.5, puff.swirlPhase + t * 2.1, 0);
      this.tmpDummy.scale.setScalar(alpha > 0.01 ? scale : 0);
      this.tmpDummy.updateMatrix();
      this.smokeMesh.setMatrixAt(i, this.tmpDummy.matrix);

      if (hasFuel && t < 0.35) {
        const warmT = (1 - t / 0.35) * (0.28 + heat * 0.35 + flare * 0.45);
        this.tmpWorkColor.copy(this.tmpSmokeGray).lerp(this.tmpSmokeWarm, Math.min(0.85, warmT));
      } else {
        this.tmpWorkColor.copy(hasFuel ? this.tmpSmokeGray : this.tmpSmokeCold);
      }
      this.smokeMesh.setColorAt(i, this.tmpWorkColor);
      smokeAlphas[i] = alpha;
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
    this.smokeAlphaAttr.needsUpdate = true;

    // 8. v3.0 Sweeping Cold Front Mist Wall (active during icequake / cold front, 0 draw calls when idle)
    if (iceStrength > 0.01) {
      this.coldFrontMesh.visible = true;
      this.coldFrontMesh.count = this.coldFrontCount;
      this.coldFrontUniforms.uTime.value = this.elapsedTime;
      this.coldFrontUniforms.uIntensity.value = iceStrength;
      this.coldFrontUniforms.uCutaway.value = indoorCut
        ? 1.0
        : THREE.MathUtils.clamp(state.cutawayTarget, 0, 1);

      for (let i = 0; i < this.coldFrontCount; i++) {
        const cf = this.coldFrontSlots[i];
        const angle = cf.baseAngle + this.elapsedTime * cf.angularSpeed;
        const radius =
          cf.baseRadius -
          iceStrength * 2.8 +
          Math.sin(this.elapsedTime * 0.85 + cf.phase) * 1.1;
        const yBob = Math.sin(this.elapsedTime * 0.7 + cf.phase) * 0.45;

        this.tmpDummy.position.set(0, cf.yOffset + yBob, 0);
        this.tmpDummy.rotation.set(0, angle, 0);
        this.tmpDummy.scale.set(radius, cf.height, radius);
        this.tmpDummy.updateMatrix();
        this.coldFrontMesh.setMatrixAt(i, this.tmpDummy.matrix);
      }
      this.coldFrontMesh.instanceMatrix.needsUpdate = true;
    } else if (this.coldFrontMesh.visible) {
      this.coldFrontMesh.visible = false;
      this.coldFrontMesh.count = 0;
    }

    // 9. v12.0 Dynamic Translucent Wind-Stream Snow Ribbons (28 curved strips -> +1 Draw Call)
    const effectiveCutaway =
      cutawayOverride !== undefined
        ? THREE.MathUtils.clamp(cutawayOverride, 0, 1)
        : indoorCut
          ? 1.0
          : THREE.MathUtils.clamp(state.cutawayTarget, 0, 1);
    this.updateWindStreamRibbons(
      state,
      cameraPos,
      safeDt,
      baseWindX,
      baseWindZ,
      storm,
      surgeBoost,
      iceTide,
      effectiveCutaway,
      heatSourcesOverride,
    );
  }

  public dispose(): void {
    this.scene.remove(this.root);
    if (this.scene.fog === this.fog) {
      this.scene.fog = null;
    }
    for (const geo of this.disposableGeometries) geo.dispose();
    for (const mat of this.disposableMaterials) mat.dispose();
    for (const tex of this.disposableTextures) tex.dispose();
    this.disposableGeometries.length = 0;
    this.disposableMaterials.length = 0;
    this.disposableTextures.length = 0;
    this.smokeSlots.length = 0;
    this.streaks.length = 0;
    this.beamSlots.length = 0;
    this.streamSlots.length = 0;
    this.coldFrontSlots.length = 0;
    this.ribbonSlots.length = 0;
  }
}
