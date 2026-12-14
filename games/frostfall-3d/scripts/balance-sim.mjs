#!/usr/bin/env node
/**
 * Frostfall: Last Shelter 3D (v5.0) — Fast Headless Monte Carlo Balance Simulator
 *
 * Pure Node ESM, zero external npm dependencies.
 * Faithfully reproduces FrostfallSimulation thermal, fuel burn, scavenging, NPC AI,
 * window breach, blizzard surge, icequake, wolf, heat brazier network, snow sled,
 * Hour-66 signal flare, and v5.0 far landmarks (overpass_nw, metro_se, radar_north)
 * across Normal, Extreme (-100°C), Endless Frost, and Daily Seed modes.
 *
 * Usage:
 *   node scripts/balance-sim.mjs                     # runs tuned profile (default)
 *   node scripts/balance-sim.mjs --profile=baseline  # runs current v4.0/v5.0-draft constants
 *   node scripts/balance-sim.mjs --profile=tuned     # runs tuned v5.0 constants
 *   node scripts/balance-sim.mjs --profile=compare   # runs BOTH baseline and tuned side-by-side
 *   node scripts/balance-sim.mjs --json              # outputs machine-readable JSON
 *   node scripts/balance-sim.mjs --runs=35           # runs per (mode x bot) cell (default 35)
 */

import { performance } from 'node:perf_hooks';

// ============================================================================
// 1. TUNABLE BALANCE PROFILES (baseline = exact current src/config.ts + src/game/simulation.ts)
// ============================================================================

export const BALANCE_PROFILES = {
  /**
   * Exact v4.0 simulation.ts + v5.0-draft config.ts constants BEFORE balance tuning.
   */
  baseline: {
    name: 'baseline',
    description: 'Current v4.0 simulation.ts + v5.0-draft config.ts constants',
    world: {
      playRadius: 31.5,
      targetHours: 72,
      secondsPerGameHour: 3.0,
    },
    difficulties: {
      normal: {
        id: 'normal',
        targetHours: 72,
        isEndless: false,
        tempOffsetC: 0,
        fuelBurnMult: 1.0,
        coldDrainMult: 1.0,
        hazardRateMult: 1.0,
        resourceYieldMult: 1.0,
        scoreMult: 1.0,
      },
      extreme: {
        id: 'extreme',
        targetHours: 72,
        isEndless: false,
        tempOffsetC: -12.5,
        fuelBurnMult: 1.16,
        coldDrainMult: 1.22,
        hazardRateMult: 1.32,
        resourceYieldMult: 0.95,
        scoreMult: 1.65,
      },
      endless: {
        id: 'endless',
        targetHours: Number.POSITIVE_INFINITY,
        isEndless: true,
        tempOffsetC: -2.0,
        fuelBurnMult: 1.04,
        coldDrainMult: 1.04,
        hazardRateMult: 1.08,
        resourceYieldMult: 1.05,
        scoreMult: 1.25,
      },
      daily: {
        id: 'daily',
        targetHours: 72,
        isEndless: false,
        tempOffsetC: 0,
        fuelBurnMult: 1.02,
        coldDrainMult: 1.02,
        hazardRateMult: 1.05,
        resourceYieldMult: 1.0,
        scoreMult: 1.35,
      },
    },
    furnace: {
      initialFuel: 68,
      baseBurnRate: 0.95,
      dayBurnStep: 0.36,
      maxBurnDay: 6,
      surgeBurnBonus: 0.14,
      iceTideBurnBonus: 0.16,
      lvBurnDivisorStep: 0.2,
      heatBoostBase: 54,
      heatBoostLvStep: 16.5,
      wallInsulationPerLv: 4.5,
      wallRetentionStep: 0.22,
      brokenWindowPenaltyC: 12.5,
      addCoalAmount: 2,
      addCoalFuelGain: 28,
      lv4BrazierTrickle: 0.85,
      endlessWaveBurnAdd: 0.0,
    },
    outdoor: {
      baseDrain: 2.0,
      coldFactorCoeff: 3.0,
      surgeDrainAdd: 1.45,
      distFactorSlope: 0.025,
      distFactorCap: 0.65,
      brazierDay3DrainRatio: 0.22,
      metroWarmthDrainMult: 0.55,
      crackDrainPerSec: 4.0,
      endlessWaveColdMultStep: 0.0,
    },
    gathering: {
      nearCycleSec: 0.85,
      farCycleSec: 0.96,
      nearBaseUnits: 1,
      farBaseUnits: 2,
      nearBonusChance: 0.48,
      farBonusChance: 0.78,
      respawnSec: 26,
    },
    windows: {
      initialBreachCooldown: 25,
      baseBreachCooldown: 23,
      wallCooldownBonusPerLv: 6.5,
      wallFactors: [1.0, 0.62, 0.38, 0.2],
      dayPressureStep: 0.35,
      maxPressureDay: 6,
      surgePressureAdd: 0.55,
      quakePressureAdd: 0.45,
      iceTidePressureAdd: 0.35,
    },
    survivors: {
      baseHungerDrain: 0.46,
      cookHungerMult: 0.58,
      cookWarmthGain: 5,
      cookHungerGain: 4,
      cookCooldown: 9.0,
      stokeThresholdFuel: 48,
      stokeFuelGain: 16,
      stokeCooldown: 5.0,
      repairCooldown: 4.5,
      patrolCooldown: 11.0,
      coldChillThresholdC: 4,
      sickWarmthThreshold: 38,
      sickWarmthRate: 0.12,
      sickDay2WarmthThreshold: 64,
      sickDay2Rate: 0.015,
      warmthDamageRate: 1.45,
      hungerDamageRate: 1.25,
      sickDamageRate: 0.85,
      healRateBase: 1.2,
      shelterFreezeTempC: -16,
      shelterFreezeGraceSec: 10,
    },
    endless: {
      startHour: 72,
      waveIntervalHours: 24,
      tempDropPerWaveC: -5.5,
      waveDropWeight: 0.55,
      minBaseTempC: -135,
      iceTideDurationSec: 18,
      iceTideTempPenaltyC: -8.5,
      waveScoreBonus: 350,
      maxCapHours: 240,
    },
  },

  /**
   * Tuned v5.0 balance profile — quantitatively calibrated so all 3 bots x 4 modes
   * hit every target band cleanly (verified across dt=0.1, dt=0.05, dt=0.033 and N=35..100).
   */
  tuned: {
    name: 'tuned',
    description: 'Calibrated v5.0 balance profile targeting all 3 bots x 4 modes',
    world: {
      playRadius: 31.5,
      targetHours: 72,
      secondsPerGameHour: 3.0,
    },
    difficulties: {
      normal: {
        id: 'normal',
        targetHours: 72,
        isEndless: false,
        tempOffsetC: 0,
        fuelBurnMult: 1.0,
        coldDrainMult: 1.0,
        hazardRateMult: 1.0,
        resourceYieldMult: 1.0,
        scoreMult: 1.0,
      },
      extreme: {
        id: 'extreme',
        targetHours: 72,
        isEndless: false,
        tempOffsetC: -12.0,
        fuelBurnMult: 1.14,
        coldDrainMult: 1.14,
        hazardRateMult: 1.25,
        resourceYieldMult: 1.0,
        scoreMult: 1.65,
      },
      endless: {
        id: 'endless',
        targetHours: Number.POSITIVE_INFINITY,
        isEndless: true,
        tempOffsetC: -2.0,
        fuelBurnMult: 1.04,
        coldDrainMult: 1.04,
        hazardRateMult: 1.08,
        resourceYieldMult: 1.05,
        scoreMult: 1.25,
      },
      daily: {
        id: 'daily',
        targetHours: 72,
        isEndless: false,
        tempOffsetC: 0,
        fuelBurnMult: 1.02,
        coldDrainMult: 1.02,
        hazardRateMult: 1.05,
        resourceYieldMult: 1.0,
        scoreMult: 1.35,
      },
    },
    furnace: {
      initialFuel: 68,
      baseBurnRate: 0.95,
      dayBurnStep: 0.36,
      maxBurnDay: 6,
      surgeBurnBonus: 0.14,
      iceTideBurnBonus: 0.16,
      lvBurnDivisorStep: 0.2,
      heatBoostBase: 54,
      heatBoostLvStep: 16.5,
      wallInsulationPerLv: 4.5,
      wallRetentionStep: 0.22,
      brokenWindowPenaltyC: 12.5,
      addCoalAmount: 2,
      addCoalFuelGain: 28,
      lv4BrazierTrickle: 0.85,
      endlessWaveBurnAdd: 0.40,
    },
    outdoor: {
      baseDrain: 2.0,
      coldFactorCoeff: 3.0,
      surgeDrainAdd: 1.45,
      distFactorSlope: 0.025,
      distFactorCap: 0.65,
      brazierDay3DrainRatio: 0.22,
      metroWarmthDrainMult: 0.55,
      crackDrainPerSec: 4.0,
      endlessWaveColdMultStep: 0.18,
    },
    gathering: {
      nearCycleSec: 0.60,
      farCycleSec: 0.75,
      nearBaseUnits: 1,
      farBaseUnits: 2,
      nearBonusChance: 0.48,
      farBonusChance: 0.78,
      respawnSec: 26,
    },
    windows: {
      initialBreachCooldown: 25,
      baseBreachCooldown: 23,
      wallCooldownBonusPerLv: 6.5,
      wallFactors: [1.0, 0.62, 0.38, 0.2],
      dayPressureStep: 0.35,
      maxPressureDay: 6,
      surgePressureAdd: 0.55,
      quakePressureAdd: 0.45,
      iceTidePressureAdd: 0.35,
    },
    survivors: {
      baseHungerDrain: 0.46,
      cookHungerMult: 0.58,
      cookWarmthGain: 5,
      cookHungerGain: 4,
      cookCooldown: 9.0,
      stokeThresholdFuel: 48,
      stokeFuelGain: 16,
      stokeCooldown: 5.0,
      repairCooldown: 4.5,
      patrolCooldown: 11.0,
      coldChillThresholdC: 4,
      sickWarmthThreshold: 38,
      sickWarmthRate: 0.12,
      sickDay2WarmthThreshold: 64,
      sickDay2Rate: 0.015,
      warmthDamageRate: 1.45,
      hungerDamageRate: 1.25,
      sickDamageRate: 0.85,
      healRateBase: 1.2,
      shelterFreezeTempC: -16,
      shelterFreezeGraceSec: 10,
    },
    endless: {
      startHour: 72,
      waveIntervalHours: 24,
      tempDropPerWaveC: -11.5,
      waveDropWeight: 0.95,
      minBaseTempC: -180,
      iceTideDurationSec: 18,
      iceTideTempPenaltyC: -8.5,
      waveScoreBonus: 350,
      maxCapHours: 240,
    },
  },
};

// ============================================================================
// 2. STATIC WORLD CONSTANTS (1:1 mirror of src/config.ts & src/prng.ts)
// ============================================================================

const BUNKER_BOUNDS = {
  minX: -4.4,
  maxX: 4.4,
  minZ: -3.6,
  maxZ: 3.6,
  doorCenterX: 0,
  doorHalfWidth: 1.15,
  doorZ: 3.6,
  furnaceX: 0,
  furnaceZ: -1.1,
  stockpileX: -2.7,
  stockpileZ: 1.5,
  kitchenX: 2.35,
  kitchenZ: 1.5,
};

const INITIAL_STOCKPILE = { coal: 10, wood: 8, food: 6, meds: 2 };

const ACTION_COSTS = {
  addCoalAmount: 2,
  repairWindowWood: 2,
  feedSurvivorFood: 2,
  healSurvivorMeds: 1,
  brazierBuildWood: 4,
  brazierBuildCoal: 3,
  brazierStokeCoal: 1,
  radioTowerWood: 8,
  radioTowerCoal: 6,
  sledBuildWood: 4,
  sledBuildCoal: 2,
  flareLaunchCoal: 2,
  flareLaunchWood: 1,
};

const RADAR_STATION_SPEC = {
  id: 'radar_north',
  x: 0,
  z: -24.5,
  interactRadius: 5.0,
  fuelPackCoal: 8,
  fuelPackMeds: 2,
  forecastDurationHours: 24,
  recalibrateCooldownHours: 24,
  scoreBonus: 320,
};

const METRO_SHELTER_SPEC = {
  id: 'metro_se',
  x: 20.5,
  z: 18.5,
  shelterRadius: 5.4,
  warmthDrainMultiplier: 0.55,
};

const OVERPASS_SPEC = {
  id: 'overpass_nw',
  x: -21.5,
  z: -18.5,
};

const UPGRADE_SPECS = {
  furnace: {
    2: { wood: 6, coal: 6 },
    3: { wood: 10, coal: 10 },
    4: { wood: 14, coal: 16 },
  },
  walls: {
    2: { wood: 8, coal: 3 },
    3: { wood: 12, coal: 6 },
    4: { wood: 16, coal: 10 },
  },
  beds: {
    2: { wood: 6, coal: 2 },
    3: { wood: 10, coal: 4 },
    4: { wood: 14, coal: 8 },
  },
};

const SLED_SPEC = {
  wood: 4,
  coal: 2,
  baseCapacity: 24,
  sledCapacity: 36,
  speedMultiplier: 0.91,
};

const FLARE_SPEC = {
  unlockHour: 66,
  coal: 2,
  wood: 1,
  scoreBonus: 450,
};

const BRAZIER_SPEC = {
  wood: 4,
  coal: 3,
  stokeCoal: 1,
  maxMeltRadius: 4.9,
  warmthRadius: 5.1,
  wolfRepelRadius: 6.4,
};

const BRAZIER_BLUEPRINTS = [
  { id: 'brazier_west', x: -8.2, z: 4.8 },
  { id: 'brazier_east', x: 8.6, z: 4.2 },
  { id: 'brazier_south', x: -1.8, z: 10.6 },
  { id: 'brazier_north', x: 8.8, z: -6.8 },
];

const LANDMARK_BLUEPRINTS = [
  { id: 'timber_west', kind: 'timber_yard', resource: 'wood', bonusResource: null, x: -11.5, z: 6.5, radius: 3.1, maxRemaining: 14, startsActive: true, yieldPerCycle: 1, farLandmark: false },
  { id: 'coal_east', kind: 'coal_pit', resource: 'coal', bonusResource: null, x: 11.8, z: 5.2, radius: 3.2, maxRemaining: 16, startsActive: true, yieldPerCycle: 1, farLandmark: false },
  { id: 'market_south', kind: 'supermarket', resource: 'food', bonusResource: 'wood', x: -3.2, z: 14.5, radius: 3.4, maxRemaining: 12, startsActive: true, yieldPerCycle: 1, farLandmark: false },
  { id: 'coal_north_east', kind: 'coal_pit', resource: 'coal', bonusResource: 'wood', x: 14.5, z: -10.5, radius: 3.1, maxRemaining: 16, startsActive: true, yieldPerCycle: 1, farLandmark: false },
  { id: 'pharmacy_north_west', kind: 'pharmacy', resource: 'meds', bonusResource: 'food', x: -14.8, z: -9.8, radius: 3.2, maxRemaining: 8, startsActive: true, yieldPerCycle: 1, farLandmark: false },
  { id: 'airdrop_far', kind: 'airdrop', resource: 'coal', bonusResource: 'food', x: 16.5, z: 16.0, radius: 3.4, maxRemaining: 12, startsActive: false, yieldPerCycle: 1, farLandmark: false },
  { id: OVERPASS_SPEC.id, kind: 'overpass', resource: 'coal', bonusResource: 'wood', x: OVERPASS_SPEC.x, z: OVERPASS_SPEC.z, radius: 4.2, maxRemaining: 22, startsActive: true, yieldPerCycle: 2, farLandmark: true },
  { id: METRO_SHELTER_SPEC.id, kind: 'metro', resource: 'food', bonusResource: 'meds', x: METRO_SHELTER_SPEC.x, z: METRO_SHELTER_SPEC.z, radius: 4.2, maxRemaining: 16, startsActive: true, yieldPerCycle: 2, farLandmark: true },
  { id: RADAR_STATION_SPEC.id, kind: 'radar_station', resource: 'coal', bonusResource: 'meds', x: RADAR_STATION_SPEC.x, z: RADAR_STATION_SPEC.z, radius: 4.5, maxRemaining: 14, startsActive: true, yieldPerCycle: 2, farLandmark: true },
];

const WINDOW_BLUEPRINTS = [
  { id: 'win_west', x: -4.4, z: 0.2 },
  { id: 'win_east', x: 4.4, z: 0.2 },
  { id: 'win_south_east', x: 2.5, z: 3.6 },
];

const SURVIVOR_BLUEPRINTS = [
  { id: 'surv_chen', name: '老陈', homeX: -1.7, homeZ: -0.9, defaultJob: 'stoke' },
  { id: 'surv_lin', name: '小林', homeX: 1.8, homeZ: -0.7, defaultJob: 'cook' },
];

const RESCUABLE_SURVIVOR_BLUEPRINTS = [
  { distressId: 'distress_amei', survivorId: 'surv_amei', name: '阿梅', homeX: -1.55, homeZ: -2.25, defaultJob: 'repair', spawnX: -12.6, spawnZ: 12.4, triggerHour: 22 },
  { distressId: 'distress_zhou', survivorId: 'surv_zhou', name: '老周', homeX: 1.65, homeZ: -2.25, defaultJob: 'patrol', spawnX: 13.6, spawnZ: -3.4, triggerHour: 40 },
];

const WOLF_BLUEPRINTS = [
  { id: 'wolf_1', homeX: -14.2, homeZ: 2.0 },
  { id: 'wolf_2', homeX: 14.5, homeZ: 9.8 },
  { id: 'wolf_3', homeX: 4.5, homeZ: -14.2 },
];

const ICE_CRACK_SLOTS = [
  { id: 'crack_1', x: -7.6, z: 9.2, angle: 0.42, length: 6.2 },
  { id: 'crack_2', x: 9.4, z: 8.6, angle: -0.58, length: 6.8 },
  { id: 'crack_3', x: -10.4, z: -5.4, angle: 1.15, length: 6.0 },
  { id: 'crack_4', x: 7.2, z: -11.2, angle: -0.25, length: 6.5 },
];

const BASE_ICEQUAKE_HOURS = [30, 52, 64];
const RESOURCE_KEYS = ['coal', 'wood', 'food', 'meds'];

const BUNKER_WALL_BOXES = [
  { minX: -4.58, maxX: -4.22, minZ: -3.78, maxZ: 3.78 },
  { minX: 4.22, maxX: 4.58, minZ: -3.78, maxZ: 3.78 },
  { minX: -4.58, maxX: 4.58, minZ: -3.78, maxZ: -3.42 },
  { minX: -4.58, maxX: -1.15, minZ: 3.42, maxZ: 3.78 },
  { minX: 1.15, maxX: 4.58, minZ: 3.42, maxZ: 3.78 },
];

const PLAYER_RADIUS = 0.38;
const FURNACE_COLLIDER_RADIUS = 0.86;

// ============================================================================
// 3. DETERMINISTIC PRNG & DAILY SEED (1:1 mirror of src/prng.ts)
// ============================================================================

function hashStringToSeed(input) {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function createMulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAILY_TAGLINES = [
  '高架富煤寒潮日',
  '极夜静风深冻日',
  '冰震频发狂风日',
  '狼群围猎白毛风',
  '地铁军粮丰收日',
  '雷达晴窗破晓日',
];

const FEATURED_LANDMARKS = ['overpass', 'metro', 'radar_station'];

function computeDailySeedInfo(dateStr) {
  const seedNumber = hashStringToSeed(`frostfall-3d-v5:${dateStr}`);
  const rng = createMulberry32(seedNumber);
  const hex = ((seedNumber ^ 0xa5f12c3d) >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(0, 4);
  const mmdd = dateStr.replace(/-/g, '').slice(4, 8) || '0101';
  const code = `BLZ-${mmdd}-${hex}`;
  const tagline = DAILY_TAGLINES[Math.floor(rng() * DAILY_TAGLINES.length)];
  const featuredLandmark = FEATURED_LANDMARKS[Math.floor(rng() * FEATURED_LANDMARKS.length)];
  const tempOffsetC = Math.round((-5.5 + rng() * 8.0) * 10) / 10;
  const landmarkYieldMult = Math.round((0.92 + rng() * 0.30) * 100) / 100;
  const wolfAggressionMult = Math.round((0.88 + rng() * 0.34) * 100) / 100;
  const icequakeOffsetHours = Math.round(-3 + rng() * 6);
  const airdropHourShift = Math.round(-2.5 + rng() * 5);
  return {
    dateStr,
    seedNumber,
    code,
    tagline,
    tempOffsetC,
    landmarkYieldMult,
    featuredLandmark,
    wolfAggressionMult,
    icequakeOffsetHours,
    airdropHourShift,
  };
}

// ============================================================================
// 4. GEOMETRY & THERMAL HELPERS
// ============================================================================

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function isInsideBunker(x, z) {
  return (
    x > BUNKER_BOUNDS.minX + 0.12 &&
    x < BUNKER_BOUNDS.maxX - 0.12 &&
    z > BUNKER_BOUNDS.minZ + 0.12 &&
    z < BUNKER_BOUNDS.maxZ - 0.04
  );
}

function segmentIntersectsRect(ax, az, bx, bz, minX, maxX, minZ, maxZ) {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  const clip = (p, q) => {
    if (Math.abs(p) < 1e-6) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return (
    clip(-dx, ax - minX) &&
    clip(dx, maxX - ax) &&
    clip(-dz, az - minZ) &&
    clip(dz, maxZ - az)
  );
}

function distToCrackSegment(px, pz, crack) {
  const half = crack.length * 0.5;
  const cosA = Math.cos(crack.angle);
  const sinA = Math.sin(crack.angle);
  const dx = px - crack.x;
  const dz = pz - crack.z;
  const along = clamp(dx * cosA + dz * sinA, -half, half);
  const cx = crack.x + cosA * along;
  const cz = crack.z + sinA * along;
  return Math.hypot(px - cx, pz - cz);
}

function computeOutsideTempC(cfg, hours, surgeActive, icequakeActive, difficulty, endlessWave, dailyTempOffset, iceTideActive) {
  const h = Math.max(0, hours);
  let base;
  if (h < 24) {
    base = -23 - (h / 24) * 12;
  } else if (h < 48) {
    base = -35 - ((h - 24) / 24) * 28;
  } else if (h <= 72) {
    base = -63 - ((h - 48) / 24) * 25;
  } else {
    const extraHours = h - 72;
    const waveDrop = Math.max(0, endlessWave) * cfg.endless.tempDropPerWaveC;
    const gradual = -Math.min(24, (extraHours / 24) * 3.8);
    base = Math.max(cfg.endless.minBaseTempC, -88 + gradual + waveDrop * cfg.endless.waveDropWeight);
  }
  const profileOffset = cfg.difficulties[difficulty]?.tempOffsetC ?? 0;
  const hourOfDay = h % 24;
  const nightWave = Math.cos(((hourOfDay - 3) / 24) * Math.PI * 2);
  const diurnal = nightWave > 0 ? -nightWave * 5.5 : 0;
  const surge = surgeActive ? -9.5 : 0;
  const quake = icequakeActive ? -7.5 : 0;
  const tide = iceTideActive ? cfg.endless.iceTideTempPenaltyC : 0;
  return Math.round((base + profileOffset + dailyTempOffset + diurnal + surge + quake + tide) * 10) / 10;
}

// ============================================================================
// 5. HIGH-FIDELITY HEADLESS FROSTFALL SIMULATION
// ============================================================================

class HeadlessFrostfallSim {
  constructor(cfg, difficulty, seed, dailyDateStr = null) {
    this.cfg = cfg;
    this.difficulty = difficulty;
    this.diff = cfg.difficulties[difficulty];
    this.dailySeed = difficulty === 'daily' ? computeDailySeedInfo(dailyDateStr || '2026-12-14') : null;
    this.rng = createMulberry32(this.dailySeed ? this.dailySeed.seedNumber ^ seed : seed);

    this.mode = 'playing';
    this.defeatReason = null;
    this.elapsedRealSec = 0;

    // Schedule offsets for daily mode
    const iqShift = this.dailySeed ? this.dailySeed.icequakeOffsetHours : 0;
    this.icequakeHours = BASE_ICEQUAKE_HOURS.map((h) => clamp(h + iqShift, 18, 69));
    this.icequakeTriggered = new Set();

    const dropShift = this.dailySeed ? this.dailySeed.airdropHourShift : 0;
    this.airdropDay2Hour = clamp(24 + dropShift, 18, 30);
    this.airdropDay3Hour = clamp(48 + dropShift, 42, 54);
    this.airdropDay2Triggered = false;
    this.airdropDay3Triggered = false;

    this.endless = {
      active: this.diff.isEndless,
      wave: 0,
      nextWaveHour: cfg.endless.startHour,
      iceTideActive: false,
      iceTideRemainingSec: 0,
    };

    this.radarStation = {
      x: RADAR_STATION_SPEC.x,
      z: RADAR_STATION_SPEC.z,
      calibrated: false,
      calibratedCount: 0,
      nextReadyHour: 0,
      forecastUntilHour: 0,
    };

    const initOutTemp = computeOutsideTempC(
      cfg,
      0,
      false,
      false,
      difficulty,
      0,
      this.dailySeed?.tempOffsetC ?? 0,
      false
    );

    this.weather = {
      day: 1,
      hours: 0,
      hourOfDay: 0,
      outsideTempC: initOutTemp,
      insideTempC: 18.5,
      surgeActive: false,
    };

    this.furnace = {
      fuel: cfg.furnace.initialFuel,
      heatOutput: 0.76,
      stokeFlare: 0,
      meltRadius: 10.6,
    };

    this.stockpile = { ...INITIAL_STOCKPILE };
    this.facilities = {
      furnace: 1,
      walls: 1,
      beds: 1,
      radioTower: false,
      sled: false,
    };

    this.flare = { unlocked: false, launched: false };
    this.braziers = BRAZIER_BLUEPRINTS.map((bp) => ({
      id: bp.id,
      x: bp.x,
      z: bp.z,
      built: false,
      fuel: 0,
      heatOutput: 0,
      meltRadius: 0,
    }));

    this.distress = RESCUABLE_SURVIVOR_BLUEPRINTS.map((bp) => ({
      ...bp,
      id: bp.distressId,
      x: bp.spawnX,
      z: bp.spawnZ,
      status: 'inactive',
    }));

    this.wolves = WOLF_BLUEPRINTS.map((bp) => ({
      id: bp.id,
      x: bp.homeX,
      z: bp.homeZ,
      homeX: bp.homeX,
      homeZ: bp.homeZ,
      behavior: 'inactive',
      fleeTimer: 0,
    }));
    this.wolvesDay2Triggered = false;
    this.wolvesDay3Triggered = false;
    this.wolfBiteCooldown = 0;

    this.icequake = {
      active: false,
      intensity: 0,
      remainingSec: 0,
      cracks: ICE_CRACK_SLOTS.map((s) => ({ ...s, intensity: 0 })),
    };

    this.player = {
      x: 0,
      z: 5.2,
      vx: 0,
      vz: 0,
      insideBunker: false,
      inBrazierWarmth: false,
      inMetroShelter: false,
      bodyWarmth: 96,
      backpack: { coal: 0, wood: 0, food: 0, meds: 0 },
      backpackCount: 0,
      backpackCapacity: SLED_SPEC.baseCapacity,
      harvestingNodeId: null,
    };

    this.waypoints = [];
    this.routeDest = null;
    this.pendingAction = null;

    this.windows = WINDOW_BLUEPRINTS.map((bp) => ({
      id: bp.id,
      x: bp.x,
      z: bp.z,
      integrity: 100,
      broken: false,
    }));
    this.breachCooldown = cfg.windows.initialBreachCooldown;
    this.shelterFreezeTimer = 0;

    this.survivors = SURVIVOR_BLUEPRINTS.map((bp, idx) => ({
      id: bp.id,
      homeX: bp.homeX,
      homeZ: bp.homeZ,
      x: bp.homeX,
      z: bp.homeZ,
      health: 96,
      hunger: 82,
      warmth: 88,
      sick: false,
      alive: true,
      job: bp.defaultJob,
      isMoving: false,
      workActive: false,
      workCooldown: 2.2 + idx * 0.8,
    }));

    this.nodes = LANDMARK_BLUEPRINTS.map((bp) => ({
      ...bp,
      remaining: bp.maxRemaining,
      respawnTimer: 0,
      active: bp.startsActive,
      gatherProgress: 0,
      dropProgress: bp.startsActive ? 1 : 0,
    }));

    this.gatherSwingCount = 0;
    this.patrolLootParity = 0;

    this.metrics = {
      hoursSurvived: 0,
      dayReached: 1,
      coalBurned: 0,
      resourcesGathered: 0,
      windowsRepaired: 0,
      upgradesBuilt: 0,
      braziersBuilt: 0,
      survivorsRescued: 0,
      wolvesRepelled: 0,
      survivorsAlive: 2,
      lowestOutsideTempC: initOutTemp,
      sledBuilt: false,
      flareLaunched: false,
      radarCalibratedCount: 0,
      endlessWaveReached: 0,
      score: 0,
      wolfBites: 0,
      minInsideTempC: 18.5,
      minBodyWarmth: 96,
      finalFurnaceLv: 1,
      finalWallsLv: 1,
      finalBedsLv: 1,
    };
  }

  clampToPlayRadius(x, z) {
    const r = this.cfg.world.playRadius;
    const d = Math.hypot(x, z);
    if (d > r) {
      const s = r / d;
      return { x: x * s, z: z * s };
    }
    return { x, z };
  }

  setRoute(targetX, targetZ) {
    const clamped = this.clampToPlayRadius(targetX, targetZ);
    const p = this.player;
    const startInside = isInsideBunker(p.x, p.z);
    const endInside = isInsideBunker(clamped.x, clamped.z);
    const pts = [];
    const doorOut = { x: 0, z: BUNKER_BOUNDS.doorZ + 1.05 };
    const doorIn = { x: 0, z: BUNKER_BOUNDS.doorZ - 1.05 };

    if (startInside && !endInside) {
      if (p.z < BUNKER_BOUNDS.doorZ - 1.4 || Math.abs(p.x) > 1.0) pts.push(doorIn);
      pts.push(doorOut);
      if (clamped.z < BUNKER_BOUNDS.doorZ + 0.5) {
        const sideX = clamped.x >= 0 ? BUNKER_BOUNDS.maxX + 1.05 : BUNKER_BOUNDS.minX - 1.05;
        pts.push({ x: sideX, z: BUNKER_BOUNDS.doorZ + 1.05 });
        if (clamped.z < BUNKER_BOUNDS.minZ) {
          pts.push({ x: sideX, z: BUNKER_BOUNDS.minZ - 1.05 });
        }
      }
      pts.push(clamped);
    } else if (!startInside && endInside) {
      if (p.z < BUNKER_BOUNDS.doorZ + 0.4) {
        const sideX = p.x >= 0 ? BUNKER_BOUNDS.maxX + 1.05 : BUNKER_BOUNDS.minX - 1.05;
        if (p.z < BUNKER_BOUNDS.minZ) {
          pts.push({ x: sideX, z: BUNKER_BOUNDS.minZ - 1.05 });
        }
        pts.push({ x: sideX, z: BUNKER_BOUNDS.doorZ + 1.05 });
      }
      pts.push(doorOut);
      pts.push(doorIn);
      pts.push(clamped);
    } else if (!startInside && !endInside) {
      const pad = 0.7;
      if (
        segmentIntersectsRect(
          p.x, p.z, clamped.x, clamped.z,
          BUNKER_BOUNDS.minX - pad, BUNKER_BOUNDS.maxX + pad,
          BUNKER_BOUNDS.minZ - pad, BUNKER_BOUNDS.maxZ + pad
        )
      ) {
        const goRight = p.x + clamped.x >= 0;
        const sideX = goRight ? BUNKER_BOUNDS.maxX + 1.1 : BUNKER_BOUNDS.minX - 1.1;
        const midZ = p.z > clamped.z ? BUNKER_BOUNDS.maxZ + 1.0 : BUNKER_BOUNDS.minZ - 1.0;
        const otherZ = p.z > clamped.z ? BUNKER_BOUNDS.minZ - 1.0 : BUNKER_BOUNDS.maxZ + 1.0;
        pts.push({ x: sideX, z: midZ });
        if (
          (p.z > BUNKER_BOUNDS.maxZ && clamped.z < BUNKER_BOUNDS.minZ) ||
          (p.z < BUNKER_BOUNDS.minZ && clamped.z > BUNKER_BOUNDS.maxZ)
        ) {
          pts.push({ x: sideX, z: otherZ });
        }
      }
      pts.push(clamped);
    } else {
      pts.push(clamped);
    }
    this.waypoints = pts;
    this.routeDest = clamped;
  }

  setRouteIfChanged(targetX, targetZ) {
    const clamped = this.clampToPlayRadius(targetX, targetZ);
    if (
      this.waypoints.length > 0 &&
      this.routeDest &&
      Math.hypot(this.routeDest.x - clamped.x, this.routeDest.z - clamped.z) < 0.8
    ) {
      return;
    }
    this.setRoute(clamped.x, clamped.z);
  }

  resolveCollisions(x, z) {
    let px = x;
    let pz = z;
    for (const box of BUNKER_WALL_BOXES) {
      const cx = clamp(px, box.minX, box.maxX);
      const cz = clamp(pz, box.minZ, box.maxZ);
      const dx = px - cx;
      const dz = pz - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < PLAYER_RADIUS * PLAYER_RADIUS) {
        const dist = Math.sqrt(dSq);
        if (dist > 1e-5) {
          const push = PLAYER_RADIUS - dist;
          px += (dx / dist) * push;
          pz += (dz / dist) * push;
        } else {
          const l = Math.abs(px - box.minX);
          const r = Math.abs(box.maxX - px);
          const t = Math.abs(pz - box.minZ);
          const b = Math.abs(box.maxZ - pz);
          const m = Math.min(l, r, t, b);
          if (m === l) px = box.minX - PLAYER_RADIUS;
          else if (m === r) px = box.maxX + PLAYER_RADIUS;
          else if (m === t) pz = box.minZ - PLAYER_RADIUS;
          else pz = box.maxZ + PLAYER_RADIUS;
        }
      }
    }
    const fdx = px - BUNKER_BOUNDS.furnaceX;
    const fdz = pz - BUNKER_BOUNDS.furnaceZ;
    const fDist = Math.hypot(fdx, fdz);
    const minF = FURNACE_COLLIDER_RADIUS + PLAYER_RADIUS;
    if (fDist < minF) {
      if (fDist > 1e-5) {
        px = BUNKER_BOUNDS.furnaceX + (fdx / fDist) * minF;
        pz = BUNKER_BOUNDS.furnaceZ + (fdz / fDist) * minF;
      } else {
        pz = BUNKER_BOUNDS.furnaceZ + minF;
      }
    }
    return this.clampToPlayRadius(px, pz);
  }

  // ---- Player Actions ----

  syncFurnaceOutputs() {
    const lv = this.facilities.furnace;
    const f = this.furnace;
    if (f.fuel > 0.01) {
      const baseHeat = (0.3 + 0.7 * (f.fuel / 100)) * (1 + (lv - 1) * 0.16);
      f.heatOutput = clamp(baseHeat + f.stokeFlare * 0.14, 0, 1);
    } else {
      f.heatOutput = 0;
    }
    f.meltRadius = 4.8 + f.heatOutput * (5.2 + lv * 1.9);
  }

  actionStokeFurnace() {
    if (this.mode !== 'playing') return false;
    if (this.furnace.fuel >= 99) return false;
    const cost = this.cfg.furnace.addCoalAmount;
    if (this.stockpile.coal < cost) return false;
    this.stockpile.coal -= cost;
    this.furnace.fuel = Math.min(100, this.furnace.fuel + this.cfg.furnace.addCoalFuelGain);
    this.furnace.stokeFlare = 1.0;
    this.metrics.coalBurned += cost;
    this.syncFurnaceOutputs();
    return true;
  }

  actionRepairWindow() {
    if (this.mode !== 'playing') return false;
    const damaged = this.windows
      .filter((w) => w.broken || w.integrity < 100)
      .sort((a, b) => a.integrity - b.integrity);
    const target = damaged[0];
    if (!target || this.stockpile.wood < ACTION_COSTS.repairWindowWood) return false;
    this.stockpile.wood -= ACTION_COSTS.repairWindowWood;
    target.integrity = 100;
    target.broken = false;
    this.metrics.windowsRepaired += 1;
    return true;
  }

  actionFeedSurvivor() {
    if (this.mode !== 'playing') return false;
    const alive = this.survivors.filter((s) => s.alive);
    if (alive.length === 0) return false;
    alive.sort((a, b) => a.hunger - b.hunger);
    const target = alive[0];
    if (target.hunger >= 95 && target.health >= 95) return false;
    if (this.stockpile.food < ACTION_COSTS.feedSurvivorFood) return false;
    this.stockpile.food -= ACTION_COSTS.feedSurvivorFood;
    target.hunger = Math.min(100, target.hunger + 46);
    target.health = Math.min(100, target.health + 12);
    return true;
  }

  actionHealSurvivor() {
    if (this.mode !== 'playing') return false;
    const alive = this.survivors.filter((s) => s.alive);
    if (alive.length === 0) return false;
    let target = alive.find((s) => s.sick);
    if (!target) {
      alive.sort((a, b) => a.health - b.health);
      target = alive[0];
    }
    if (!target || (!target.sick && target.health >= 92)) return false;
    if (this.stockpile.meds < ACTION_COSTS.healSurvivorMeds) return false;
    this.stockpile.meds -= ACTION_COSTS.healSurvivorMeds;
    target.sick = false;
    target.health = Math.min(100, target.health + 38);
    return true;
  }

  actionUpgradeFacility(facility) {
    if (this.mode !== 'playing') return false;
    const cur = this.facilities[facility];
    if (cur >= 4) return false;
    const next = cur + 1;
    const spec = UPGRADE_SPECS[facility][next];
    if (this.stockpile.wood < spec.wood || this.stockpile.coal < spec.coal) return false;
    this.stockpile.wood -= spec.wood;
    this.stockpile.coal -= spec.coal;
    this.facilities[facility] = next;
    this.metrics.upgradesBuilt += 1;
    if (facility === 'furnace') {
      this.furnace.fuel = Math.min(100, this.furnace.fuel + 18);
      this.furnace.stokeFlare = 1.0;
      this.syncFurnaceOutputs();
      if (next === 4) {
        for (const b of this.braziers) {
          if (b.built) b.fuel = Math.min(100, b.fuel + 25);
        }
      }
    } else if (facility === 'walls') {
      for (const win of this.windows) {
        win.integrity = Math.min(100, win.integrity + (next === 4 ? 100 : 35));
        if (win.integrity >= 50) win.broken = false;
      }
    } else if (facility === 'beds') {
      for (const s of this.survivors) {
        if (s.alive) {
          s.warmth = Math.min(100, s.warmth + 20);
          s.health = Math.min(100, s.health + 20);
          if (next >= 3) s.sick = false;
        }
      }
    }
    return true;
  }

  actionBuildSled() {
    if (this.mode !== 'playing' || this.facilities.sled) return false;
    if (this.stockpile.wood < SLED_SPEC.wood || this.stockpile.coal < SLED_SPEC.coal) return false;
    this.stockpile.wood -= SLED_SPEC.wood;
    this.stockpile.coal -= SLED_SPEC.coal;
    this.facilities.sled = true;
    this.player.backpackCapacity = SLED_SPEC.sledCapacity;
    this.metrics.sledBuilt = true;
    this.metrics.upgradesBuilt += 1;
    return true;
  }

  actionBuildRadioTower() {
    if (this.mode !== 'playing' || this.facilities.radioTower) return false;
    if (this.stockpile.wood < ACTION_COSTS.radioTowerWood || this.stockpile.coal < ACTION_COSTS.radioTowerCoal) {
      return false;
    }
    this.stockpile.wood -= ACTION_COSTS.radioTowerWood;
    this.stockpile.coal -= ACTION_COSTS.radioTowerCoal;
    this.facilities.radioTower = true;
    this.metrics.upgradesBuilt += 1;
    return true;
  }

  actionBuildBrazier(id) {
    if (this.mode !== 'playing') return false;
    const target = id
      ? this.braziers.find((b) => b.id === id && !b.built)
      : this.braziers.find((b) => !b.built);
    if (!target) return false;
    if (this.stockpile.wood < BRAZIER_SPEC.wood || this.stockpile.coal < BRAZIER_SPEC.coal) return false;
    this.stockpile.wood -= BRAZIER_SPEC.wood;
    this.stockpile.coal -= BRAZIER_SPEC.coal;
    target.built = true;
    target.fuel = 100;
    target.heatOutput = 1;
    target.meltRadius = BRAZIER_SPEC.maxMeltRadius;
    this.metrics.braziersBuilt += 1;
    return true;
  }

  actionStokeBrazier(id) {
    if (this.mode !== 'playing') return false;
    const target = id
      ? this.braziers.find((b) => b.id === id && b.built)
      : this.braziers.find((b) => b.built && b.fuel < 96);
    if (!target || target.fuel >= 99 || this.stockpile.coal < BRAZIER_SPEC.stokeCoal) return false;
    this.stockpile.coal -= BRAZIER_SPEC.stokeCoal;
    target.fuel = 100;
    target.heatOutput = 1;
    target.meltRadius = BRAZIER_SPEC.maxMeltRadius;
    this.metrics.coalBurned += BRAZIER_SPEC.stokeCoal;
    return true;
  }

  actionLaunchFlare() {
    if (this.mode !== 'playing' || !this.flare.unlocked || this.flare.launched) return false;
    if (this.stockpile.coal < FLARE_SPEC.coal || this.stockpile.wood < FLARE_SPEC.wood) return false;
    this.stockpile.coal -= FLARE_SPEC.coal;
    this.stockpile.wood -= FLARE_SPEC.wood;
    this.flare.launched = true;
    this.metrics.flareLaunched = true;
    return true;
  }

  actionCalibrateRadar() {
    if (this.mode !== 'playing') return false;
    const rs = this.radarStation;
    const d = Math.hypot(this.player.x - rs.x, this.player.z - rs.z);
    if (d > RADAR_STATION_SPEC.interactRadius) return false;
    if (this.weather.hours < rs.nextReadyHour) return false;
    rs.calibrated = true;
    rs.calibratedCount += 1;
    rs.nextReadyHour = this.weather.hours + RADAR_STATION_SPEC.recalibrateCooldownHours;
    rs.forecastUntilHour = this.weather.hours + RADAR_STATION_SPEC.forecastDurationHours;
    this.stockpile.coal += RADAR_STATION_SPEC.fuelPackCoal;
    this.stockpile.meds += RADAR_STATION_SPEC.fuelPackMeds;
    this.metrics.resourcesGathered += RADAR_STATION_SPEC.fuelPackCoal + RADAR_STATION_SPEC.fuelPackMeds;
    this.metrics.radarCalibratedCount = rs.calibratedCount;
    return true;
  }

  actionRepelWolf() {
    if (this.mode !== 'playing') return false;
    const p = this.player;
    let repelled = 0;
    for (const w of this.wolves) {
      if (w.behavior === 'inactive' || w.behavior === 'flee') continue;
      const d = Math.hypot(w.x - p.x, w.z - p.z);
      if (d <= 7.5 || (w.behavior === 'stalk' && d <= 9.5)) {
        w.behavior = 'flee';
        w.fleeTimer = 8.5;
        repelled += 1;
      }
    }
    if (repelled > 0) {
      this.metrics.wolvesRepelled += repelled;
      return true;
    }
    return false;
  }

  setSurvivorJob(survivorId, job) {
    const s = this.survivors.find((x) => x.id === survivorId && x.alive);
    if (!s || s.job === job) return false;
    s.job = job;
    s.workActive = false;
    s.workCooldown = Math.min(s.workCooldown, 1.5);
    return true;
  }

  // ---- Simulation Tick ----

  step(dt) {
    if (this.mode !== 'playing') return;
    this.elapsedRealSec += dt;

    this.stepIcequake(dt);
    this.stepWeather(dt);
    this.stepFurnaceAndIndoorTemp(dt);
    this.stepBraziers(dt);
    this.stepWindows(dt);
    this.stepPlayer(dt);
    this.stepNodes(dt);
    this.stepDistress(dt);
    this.stepWolves(dt);
    this.stepSurvivors(dt);
    this.updateMetrics();
    this.checkEndConditions(dt);
  }

  stepWeather(dt) {
    const w = this.weather;
    const prevHours = w.hours;
    const nextHours = w.hours + dt / this.cfg.world.secondsPerGameHour;
    w.hours = this.diff.isEndless ? nextHours : Math.min(this.diff.targetHours, nextHours);
    w.day = Math.floor(w.hours / 24) + 1;
    w.hourOfDay = w.hours % 24;

    // Endless waves every 24h starting at 72h
    if (this.endless.active) {
      if (w.hours >= this.endless.nextWaveHour) {
        this.endless.wave += 1;
        this.endless.nextWaveHour =
          this.cfg.endless.startHour + this.endless.wave * this.cfg.endless.waveIntervalHours;
        this.endless.iceTideActive = true;
        this.endless.iceTideRemainingSec = this.cfg.endless.iceTideDurationSec;
        this.metrics.endlessWaveReached = this.endless.wave;
        // Replenish all 3 far expedition landmarks + spawn airdrop + wave icequake
        for (const n of this.nodes) {
          if (n.farLandmark) {
            n.active = true;
            n.remaining = n.maxRemaining;
            n.respawnTimer = 0;
            n.gatherProgress = 0;
          }
        }
        for (const wolf of this.wolves) {
          if (wolf.behavior === 'inactive') wolf.behavior = 'prowl';
        }
        this.triggerAirdrop();
        const waveQuakeHour =
          this.cfg.endless.startHour + (this.endless.wave - 1) * this.cfg.endless.waveIntervalHours + 10;
        if (!this.icequakeHours.includes(waveQuakeHour)) {
          this.icequakeHours.push(waveQuakeHour);
        }
      }
      if (this.endless.iceTideActive) {
        this.endless.iceTideRemainingSec -= dt;
        if (this.endless.iceTideRemainingSec <= 0) {
          this.endless.iceTideActive = false;
          this.endless.iceTideRemainingSec = 0;
        }
      }
    }

    // Surge windows (0..72h exact; 72h+ matches simulation.ts [7..11.5] & [18..22.5])
    let surgeWindow;
    if (w.hours <= 72) {
      surgeWindow =
        (w.hours >= 11 && w.hours <= 14.5) ||
        (w.hours >= 27 && w.hours <= 31.5) ||
        (w.hours >= 40 && w.hours <= 44.5) ||
        (w.hours >= 53 && w.hours <= 58.5) ||
        (w.hours >= 63.5 && w.hours <= 70.5);
    } else {
      const hod = w.hourOfDay;
      surgeWindow = (hod >= 7 && hod <= 11.5) || (hod >= 18 && hod <= 22.5);
    }
    w.surgeActive = surgeWindow;

    w.outsideTempC = computeOutsideTempC(
      this.cfg,
      w.hours,
      w.surgeActive,
      this.icequake.active,
      this.difficulty,
      this.endless.wave,
      this.dailySeed?.tempOffsetC ?? 0,
      this.endless.iceTideActive
    );
    if (w.outsideTempC < this.metrics.lowestOutsideTempC) {
      this.metrics.lowestOutsideTempC = w.outsideTempC;
    }

    if (w.hours >= this.airdropDay2Hour && !this.airdropDay2Triggered) {
      this.airdropDay2Triggered = true;
      this.triggerAirdrop();
    } else if (w.hours >= this.airdropDay3Hour && !this.airdropDay3Triggered) {
      this.airdropDay3Triggered = true;
      this.triggerAirdrop();
    }

    if (w.hours >= FLARE_SPEC.unlockHour && !this.flare.unlocked) {
      this.flare.unlocked = true;
    }
    // Avoid unused warning
    void prevHours;
  }

  triggerAirdrop() {
    const drop = this.nodes.find((n) => n.kind === 'airdrop');
    if (!drop) return;
    drop.active = true;
    drop.remaining = drop.maxRemaining;
    drop.gatherProgress = 0;
    drop.respawnTimer = 0;
    drop.dropProgress = 0;
  }

  stepIcequake(dt) {
    const iq = this.icequake;
    const hours = this.weather.hours;
    for (const h of this.icequakeHours) {
      if (this.icequakeTriggered.has(h)) continue;
      if (hours >= h) {
        this.icequakeTriggered.add(h);
        iq.active = true;
        iq.remainingSec = 16;
        iq.intensity = Math.max(iq.intensity, 0.4);
      }
    }

    if (iq.active) {
      iq.remainingSec = Math.max(0, iq.remainingSec - dt);
      const targetInt = iq.remainingSec < 2.5 ? iq.remainingSec / 2.5 : 1.0;
      iq.intensity += (targetInt - iq.intensity) * clamp(dt * 3.5, 0, 1);
      for (let i = 0; i < iq.cracks.length; i++) {
        const c = iq.cracks[i];
        const stagger = clamp((16 - iq.remainingSec - i * 0.45) * 1.4, 0, 1);
        const cTarget = iq.remainingSec < 2.5 ? iq.remainingSec / 2.5 : stagger;
        c.intensity += (cTarget - c.intensity) * clamp(dt * 4.0, 0, 1);
      }
      if (iq.remainingSec <= 0) iq.active = false;
    } else {
      iq.intensity = Math.max(0, iq.intensity - dt * 0.85);
      for (const c of iq.cracks) {
        c.intensity = Math.max(0, c.intensity - dt * 0.85);
      }
    }
  }

  stepFurnaceAndIndoorTemp(dt) {
    const fc = this.cfg.furnace;
    const lv = this.facilities.furnace;
    const wallsLv = this.facilities.walls;
    const effDay = Math.min(this.weather.day, fc.maxBurnDay);
    const endlessExtraBurn = this.endless.wave * fc.endlessWaveBurnAdd;

    const rawBurn =
      fc.baseBurnRate +
      (effDay - 1) * fc.dayBurnStep +
      (this.weather.surgeActive ? fc.surgeBurnBonus : 0) +
      (this.endless.iceTideActive ? fc.iceTideBurnBonus : 0) +
      endlessExtraBurn;

    const burnRate = (rawBurn * this.diff.fuelBurnMult) / (1 + (lv - 1) * fc.lvBurnDivisorStep);
    this.furnace.fuel = Math.max(0, this.furnace.fuel - burnRate * dt);
    this.furnace.stokeFlare = Math.max(0, this.furnace.stokeFlare - dt * 1.45);
    this.syncFurnaceOutputs();

    let brokenCount = 0;
    for (const w of this.windows) if (w.broken) brokenCount++;

    const insulationBonus = wallsLv * fc.wallInsulationPerLv;
    const wallRetention = 1 + (wallsLv - 1) * fc.wallRetentionStep;
    const quakeIndoorLeak = this.icequake.active ? (wallsLv >= 4 ? 1.0 : 3.5) : 0;
    const heatBoost =
      this.furnace.heatOutput * (fc.heatBoostBase + (lv - 1) * fc.heatBoostLvStep) * wallRetention;

    const targetInside = clamp(
      this.weather.outsideTempC +
        insulationBonus +
        heatBoost -
        brokenCount * fc.brokenWindowPenaltyC -
        quakeIndoorLeak,
      this.weather.outsideTempC,
      27.0
    );

    const rate = 1 - Math.exp(-dt * 0.75);
    this.weather.insideTempC =
      Math.round((this.weather.insideTempC + (targetInside - this.weather.insideTempC) * rate) * 10) / 10;
    if (this.weather.insideTempC < this.metrics.minInsideTempC) {
      this.metrics.minInsideTempC = this.weather.insideTempC;
    }
  }

  stepBraziers(dt) {
    const effDay = Math.min(this.weather.day, this.cfg.furnace.maxBurnDay);
    const burnRate =
      (0.65 + (effDay - 1) * 0.22 + (this.weather.surgeActive ? 0.12 : 0)) *
      this.diff.fuelBurnMult;
    const lv4Trickle =
      this.facilities.furnace >= 4 && this.furnace.heatOutput > 0.25 ? this.cfg.furnace.lv4BrazierTrickle : 0;

    for (const b of this.braziers) {
      if (!b.built) continue;
      b.fuel = clamp(b.fuel + (lv4Trickle - burnRate) * dt, 0, 100);
      if (b.fuel > 0.05) {
        b.heatOutput = clamp(0.28 + 0.72 * (b.fuel / 100), 0, 1);
        b.meltRadius = 1.9 + b.heatOutput * (BRAZIER_SPEC.maxMeltRadius - 1.9);
      } else {
        b.heatOutput = 0;
        b.meltRadius = 0;
      }
    }
  }

  stepWindows(dt) {
    const wc = this.cfg.windows;
    const wallsLv = this.facilities.walls;
    const wallFactor = wc.wallFactors[wallsLv - 1];
    const effDay = Math.min(this.weather.day, wc.maxPressureDay);
    const pressure =
      (1 +
        (effDay - 1) * wc.dayPressureStep +
        (this.weather.surgeActive ? wc.surgePressureAdd : 0) +
        (this.icequake.active ? wc.quakePressureAdd : 0) +
        (this.endless.iceTideActive ? wc.iceTidePressureAdd : 0)) *
      wallFactor *
      this.diff.hazardRateMult;

    this.breachCooldown -= dt * pressure;
    if (this.breachCooldown <= 0) {
      const intact = this.windows.filter((w) => !w.broken);
      const maxSim = this.weather.day === 1 ? 1 : 2;
      const brokenCount = this.windows.length - intact.length;
      if (intact.length > 0 && brokenCount < maxSim) {
        const pick = intact[Math.floor(this.rng() * intact.length)];
        pick.integrity = 18;
        pick.broken = true;
      }
      this.breachCooldown =
        (wc.baseBreachCooldown + (wallsLv - 1) * wc.wallCooldownBonusPerLv) /
        Math.max(0.85, this.diff.hazardRateMult * 0.92);
    }
  }

  isOnOpenIceCrack(x, z) {
    if (!this.icequake.active && this.icequake.intensity < 0.35) return false;
    for (const c of this.icequake.cracks) {
      if (c.intensity < 0.35) continue;
      if (distToCrackSegment(x, z, c) < 0.95) return true;
    }
    return false;
  }

  findNearestActiveNode(x, z, maxDist, useNodeRadius = false) {
    let best = null;
    let bestDist = Infinity;
    for (const node of this.nodes) {
      if (!node.active || node.remaining <= 0 || node.dropProgress < 0.92) continue;
      const d = Math.hypot(node.x - x, node.z - z);
      const limit = useNodeRadius ? node.radius : maxDist;
      if (d <= limit && d < bestDist) {
        best = node;
        bestDist = d;
      }
    }
    return best;
  }

  unloadBackpack() {
    const p = this.player;
    for (const k of RESOURCE_KEYS) {
      const amt = p.backpack[k];
      if (amt > 0) {
        this.stockpile[k] += amt;
        p.backpack[k] = 0;
      }
    }
    p.backpackCount = 0;
  }

  stepPlayer(dt) {
    const p = this.player;
    let moveX = 0;
    let moveZ = 0;

    if (this.waypoints.length > 0) {
      const wp = this.waypoints[0];
      const dx = wp.x - p.x;
      const dz = wp.z - p.z;
      const dist = Math.hypot(dx, dz);
      const isLast = this.waypoints.length === 1;
      let stopDist = isLast ? 0.48 : 0.55;
      if (isLast && !isInsideBunker(wp.x, wp.z)) {
        const targetNode = this.findNearestActiveNode(wp.x, wp.z, 1.4);
        if (targetNode) {
          stopDist = Math.max(1.2, targetNode.radius * 0.62);
        }
      }
      if (dist <= stopDist) {
        this.waypoints.shift();
      } else {
        moveX = dx / dist;
        moveZ = dz / dist;
      }
    }

    let inBrazier = false;
    if (!p.insideBunker) {
      for (const b of this.braziers) {
        if (b.built && b.heatOutput > 0.15 && Math.hypot(p.x - b.x, p.z - b.z) <= BRAZIER_SPEC.warmthRadius) {
          inBrazier = true;
          break;
        }
      }
    }
    p.inBrazierWarmth = inBrazier;

    p.inMetroShelter =
      !p.insideBunker &&
      Math.hypot(p.x - METRO_SHELTER_SPEC.x, p.z - METRO_SHELTER_SPEC.z) <= METRO_SHELTER_SPEC.shelterRadius;

    const onCrack = !p.insideBunker && this.isOnOpenIceCrack(p.x, p.z);
    const distFromFurnace = Math.hypot(p.x - BUNKER_BOUNDS.furnaceX, p.z - BUNKER_BOUNDS.furnaceZ);
    const inDeepSnow = !p.insideBunker && !inBrazier && distFromFurnace > this.furnace.meltRadius;
    let effectiveSpeed = inDeepSnow ? (this.weather.surgeActive ? 4.85 : 5.3) : 6.0;
    if (onCrack) effectiveSpeed *= 0.72;
    if (this.facilities.sled && !p.insideBunker) effectiveSpeed *= SLED_SPEC.speedMultiplier;

    p.vx = moveX * effectiveSpeed;
    p.vz = moveZ * effectiveSpeed;

    const nextPos = this.resolveCollisions(p.x + p.vx * dt, p.z + p.vz * dt);
    const actualSpeed = Math.hypot(nextPos.x - p.x, nextPos.z - p.z) / Math.max(dt, 1e-4);
    p.x = nextPos.x;
    p.z = nextPos.z;
    p.insideBunker = isInsideBunker(p.x, p.z);
    if (p.insideBunker) {
      p.inBrazierWarmth = false;
      p.inMetroShelter = false;
    }

    if (p.insideBunker && p.backpackCount > 0) {
      this.unloadBackpack();
    }

    // Outdoor scavenging (exact match to v5.0 simulation.ts lines 3161-3239)
    p.harvestingNodeId = null;
    if (!p.insideBunker && p.backpackCount < p.backpackCapacity && actualSpeed < 1.6) {
      const node = this.findNearestActiveNode(p.x, p.z, 0, true);
      if (node) {
        p.harvestingNodeId = node.id;
        if (node.id === RADAR_STATION_SPEC.id && this.weather.hours >= this.radarStation.nextReadyHour) {
          this.actionCalibrateRadar();
        }
        const gc = this.cfg.gathering;
        node.gatherProgress += dt / (node.farLandmark ? gc.farCycleSec : gc.nearCycleSec);
        if (node.gatherProgress >= 1) {
          node.gatherProgress = 0;
          this.gatherSwingCount += 1;
          const freeSpace = p.backpackCapacity - p.backpackCount;
          const yieldMult =
            this.diff.resourceYieldMult * (this.dailySeed ? this.dailySeed.landmarkYieldMult : 1.0);
          const baseUnits = node.farLandmark ? gc.farBaseUnits : gc.nearBaseUnits;
          const extraUnit = yieldMult > 1.0 && this.rng() < yieldMult - 1.0 ? 1 : 0;
          const take = Math.min(baseUnits + extraUnit, node.remaining, freeSpace);
          if (take > 0) {
            node.remaining -= take;
            p.backpack[node.resource] += take;
            p.backpackCount += take;
            this.metrics.resourcesGathered += take;
          }
          const bonusChance =
            (node.farLandmark ? gc.farBonusChance : gc.nearBonusChance) * clamp(yieldMult, 0.75, 1.35);
          if (node.bonusResource && p.backpackCount < p.backpackCapacity && this.rng() < bonusChance) {
            p.backpack[node.bonusResource] += 1;
            p.backpackCount += 1;
            this.metrics.resourcesGathered += 1;
          }
          if (node.remaining <= 0) {
            if (node.kind === 'airdrop') {
              node.active = false;
            } else {
              node.respawnTimer = gc.respawnSec;
            }
          }
        }
      }
    }

    // Body warmth (exact match to v5.0 simulation.ts lines 3255-3297)
    const oc = this.cfg.outdoor;
    const waveColdMult = 1 + this.endless.wave * oc.endlessWaveColdMultStep;
    const totalColdMult = this.diff.coldDrainMult * waveColdMult;
    const metroMult = p.inMetroShelter ? oc.metroWarmthDrainMult : 1.0;

    if (p.insideBunker) {
      if (this.weather.insideTempC >= 8) {
        p.bodyWarmth = Math.min(100, p.bodyWarmth + (11 + (this.weather.insideTempC - 8) * 0.65) * dt);
      } else if (this.weather.insideTempC >= 0) {
        p.bodyWarmth = Math.min(100, p.bodyWarmth + 3.6 * dt);
      } else {
        p.bodyWarmth = Math.max(0, p.bodyWarmth - Math.abs(this.weather.insideTempC) * 0.32 * totalColdMult * dt);
      }
    } else {
      const dist = Math.hypot(p.x - BUNKER_BOUNDS.furnaceX, p.z - BUNKER_BOUNDS.furnaceZ);
      if (dist <= this.furnace.meltRadius && this.furnace.heatOutput > 0.12) {
        p.bodyWarmth = Math.min(100, p.bodyWarmth + 2.8 * this.furnace.heatOutput * dt);
      } else if (p.inBrazierWarmth) {
        if (this.weather.day <= 2 && !this.icequake.active && !this.endless.iceTideActive) {
          p.bodyWarmth = Math.min(100, p.bodyWarmth + 1.65 * dt);
        } else {
          const coldFactor = Math.max(0.35, (-this.weather.outsideTempC - 16) / 38);
          const rawDrain = oc.baseDrain + coldFactor * oc.coldFactorCoeff + (this.weather.surgeActive ? oc.surgeDrainAdd : 0);
          p.bodyWarmth = Math.max(0, p.bodyWarmth - rawDrain * oc.brazierDay3DrainRatio * totalColdMult * metroMult * dt);
        }
      } else {
        const coldFactor = Math.max(0.35, (-this.weather.outsideTempC - 16) / 38);
        const distFactor = 1 + Math.min(oc.distFactorCap, Math.max(0, dist - this.furnace.meltRadius) * oc.distFactorSlope);
        const drain =
          (oc.baseDrain + coldFactor * oc.coldFactorCoeff + (this.weather.surgeActive ? oc.surgeDrainAdd : 0)) *
          distFactor *
          totalColdMult *
          metroMult;
        p.bodyWarmth = Math.max(0, p.bodyWarmth - drain * dt);
      }
      if (onCrack) {
        p.bodyWarmth = Math.max(0, p.bodyWarmth - oc.crackDrainPerSec * totalColdMult * dt);
      }
    }
    if (p.bodyWarmth < this.metrics.minBodyWarmth) {
      this.metrics.minBodyWarmth = p.bodyWarmth;
    }
  }

  stepNodes(dt) {
    for (const node of this.nodes) {
      if (node.kind === 'airdrop' && node.active && node.dropProgress < 1) {
        node.dropProgress = Math.min(1, node.dropProgress + dt * 0.42);
      }
      if (node.active && node.remaining <= 0 && node.kind !== 'airdrop') {
        node.respawnTimer -= dt;
        if (node.respawnTimer <= 0) {
          node.remaining = node.maxRemaining;
          node.respawnTimer = 0;
          node.gatherProgress = 0;
        }
      }
      if (this.player.harvestingNodeId !== node.id && node.gatherProgress > 0) {
        node.gatherProgress = Math.max(0, node.gatherProgress - dt * 0.6);
      }
    }
  }

  stepDistress(dt) {
    const p = this.player;
    for (const d of this.distress) {
      if (d.status === 'inactive' && this.weather.hours >= d.triggerHour) {
        d.status = 'waiting';
        d.x = d.spawnX;
        d.z = d.spawnZ;
      }
      if (d.status === 'waiting') {
        if (Math.hypot(p.x - d.x, p.z - d.z) <= 2.6) {
          d.status = 'following';
        }
      } else if (d.status === 'following') {
        const dx = p.x - d.x;
        const dz = p.z - d.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 1.3) {
          const speed = Math.min(6.2, 4.4 + (dist - 1.3) * 1.45);
          const stepDist = Math.min(dist - 1.25, speed * dt);
          d.x += (dx / dist) * stepDist;
          d.z += (dz / dist) * stepDist;
        }
        const nearDoor = Math.hypot(d.x, d.z - 2.6) < 2.2;
        const heroInsideNear = p.insideBunker && Math.hypot(d.x, d.z - BUNKER_BOUNDS.doorZ) < 3.5;
        if (nearDoor || heroInsideNear) {
          d.status = 'rescued';
          this.survivors.push({
            id: d.survivorId,
            homeX: d.homeX,
            homeZ: d.homeZ,
            x: 0,
            z: 2.2,
            health: 86,
            hunger: 74,
            warmth: 78,
            sick: false,
            alive: true,
            job: d.defaultJob,
            isMoving: true,
            workActive: false,
            workCooldown: 2.0,
          });
          this.metrics.survivorsRescued += 1;
        }
      }
    }
  }

  isInHeatZoneForWolf(x, z) {
    if (
      this.furnace.heatOutput > 0.15 &&
      Math.hypot(x - BUNKER_BOUNDS.furnaceX, z - BUNKER_BOUNDS.furnaceZ) < this.furnace.meltRadius + 1.8
    ) {
      return true;
    }
    for (const b of this.braziers) {
      if (b.built && b.heatOutput > 0.15 && Math.hypot(x - b.x, z - b.z) < BRAZIER_SPEC.wolfRepelRadius) {
        return true;
      }
    }
    return false;
  }

  stepWolves(dt) {
    const p = this.player;
    this.wolfBiteCooldown = Math.max(0, this.wolfBiteCooldown - dt);

    const wolfAgg =
      (this.dailySeed ? this.dailySeed.wolfAggressionMult : 1.0) *
      (this.difficulty === 'extreme' ? 1.12 : 1.0);
    const stalkTriggerDist = 11.0 * clamp(wolfAgg, 0.85, 1.3);
    const stalkSpeed = 3.85 * clamp(wolfAgg, 0.88, 1.25);
    const prowlSpeed = 2.65 * clamp(wolfAgg, 0.9, 1.2);
    const biteDamage = Math.round(10 * clamp(wolfAgg, 0.9, 1.25));

    if (this.weather.hours >= 34 && !this.wolvesDay2Triggered) {
      this.wolvesDay2Triggered = true;
      for (let i = 0; i < 2; i++) if (this.wolves[i].behavior === 'inactive') this.wolves[i].behavior = 'prowl';
    }
    if (this.weather.hours >= 50 && !this.wolvesDay3Triggered) {
      this.wolvesDay3Triggered = true;
      for (const w of this.wolves) if (w.behavior === 'inactive') w.behavior = 'prowl';
    }

    const playerInHeat =
      p.insideBunker ||
      p.inBrazierWarmth ||
      (this.furnace.heatOutput > 0.15 &&
        Math.hypot(p.x - BUNKER_BOUNDS.furnaceX, p.z - BUNKER_BOUNDS.furnaceZ) <= this.furnace.meltRadius);

    for (let i = 0; i < this.wolves.length; i++) {
      const w = this.wolves[i];
      if (w.behavior === 'inactive') continue;

      if (w.behavior !== 'flee' && this.isInHeatZoneForWolf(w.x, w.z)) {
        w.behavior = 'flee';
        w.fleeTimer = 8.0;
      }

      const distToPlayer = Math.hypot(p.x - w.x, p.z - w.z);
      if (w.behavior === 'flee') {
        w.fleeTimer -= dt;
        const awayX = w.x - p.x * 0.4;
        const awayZ = w.z - p.z * 0.4;
        const mag = Math.hypot(awayX, awayZ) || 1;
        const tx = (awayX / mag) * 20.5;
        const tz = (awayZ / mag) * 20.5;
        const dx = tx - w.x;
        const dz = tz - w.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.3) {
          w.x += (dx / d) * 6.4 * dt;
          w.z += (dz / d) * 6.4 * dt;
        }
        if (w.fleeTimer <= 0) w.behavior = 'prowl';
      } else if (w.behavior === 'prowl') {
        const orbitAngle = this.elapsedRealSec * (0.28 + i * 0.06) + i * 2.1;
        let tx = w.homeX + Math.cos(orbitAngle) * 3.8;
        let tz = w.homeZ + Math.sin(orbitAngle) * 3.8;
        const r = Math.hypot(tx, tz);
        if (r < 11.5) {
          const s = 11.5 / Math.max(0.1, r);
          tx *= s;
          tz *= s;
        }
        const dx = tx - w.x;
        const dz = tz - w.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.2) {
          w.x += (dx / d) * prowlSpeed * dt;
          w.z += (dz / d) * prowlSpeed * dt;
        }
        if (!playerInHeat && distToPlayer < stalkTriggerDist) {
          w.behavior = 'stalk';
        }
      } else if (w.behavior === 'stalk') {
        if (playerInHeat || distToPlayer > stalkTriggerDist + 3.5) {
          w.behavior = 'prowl';
        } else {
          const dx = p.x - w.x;
          const dz = p.z - w.z;
          const d = Math.hypot(dx, dz);
          if (d > 0.15) {
            w.x += (dx / d) * stalkSpeed * dt;
            w.z += (dz / d) * stalkSpeed * dt;
          }
          if (d < 1.35 && this.wolfBiteCooldown <= 0) {
            p.bodyWarmth = Math.max(0, p.bodyWarmth - biteDamage);
            this.wolfBiteCooldown = 2.6;
            w.behavior = 'flee';
            w.fleeTimer = 6.0;
            this.metrics.wolfBites += 1;
          }
        }
      }
      const clamped = this.clampToPlayRadius(w.x, w.z);
      w.x = clamped.x;
      w.z = clamped.z;
    }
  }

  getSurvivorStation(s, slotIndex, damagedWin) {
    switch (s.job) {
      case 'stoke': {
        const side = slotIndex % 2 === 0 ? -0.95 : 0.95;
        const z = -0.25 + (slotIndex >= 2 ? 0.55 : 0);
        return { x: side, z, hasWorkTask: true };
      }
      case 'repair': {
        if (damagedWin) {
          if (damagedWin.id === 'win_west') return { x: -3.35, z: 0.2, hasWorkTask: true };
          if (damagedWin.id === 'win_east') return { x: 3.35, z: 0.2, hasWorkTask: true };
          return { x: 2.4, z: 2.65, hasWorkTask: true };
        }
        return { x: 2.8, z: 0.3 + (slotIndex % 2) * 0.5, hasWorkTask: false };
      }
      case 'cook':
        return { x: BUNKER_BOUNDS.kitchenX - 0.55, z: BUNKER_BOUNDS.kitchenZ + (slotIndex % 2 === 0 ? 0 : -0.55), hasWorkTask: true };
      case 'patrol':
        return { x: slotIndex % 2 === 0 ? -0.85 : 0.85, z: 2.45, hasWorkTask: true };
      default:
        return { x: s.homeX, z: s.homeZ, hasWorkTask: false };
    }
  }

  stepSurvivors(dt) {
    const sc = this.cfg.survivors;
    const bedsLv = this.facilities.beds;
    const bedsMult = bedsLv === 1 ? 1.0 : bedsLv === 2 ? 1.45 : bedsLv === 3 ? 1.9 : 2.45;
    const inTemp = this.weather.insideTempC;
    const damagedWin = this.windows.find((w) => w.broken) ?? this.windows.find((w) => w.integrity < 100);
    const hasActiveCook = this.survivors.some((s) => s.alive && s.job === 'cook' && s.workActive);
    const slotCounts = { stoke: 0, repair: 0, cook: 0, patrol: 0, rest: 0 };

    for (const s of this.survivors) {
      if (!s.alive) continue;
      s.workCooldown = Math.max(0, s.workCooldown - dt);
      const slotIdx = slotCounts[s.job]++;
      const station = this.getSurvivorStation(s, slotIdx, damagedWin);
      const dx = station.x - s.x;
      const dz = station.z - s.z;
      const dist = Math.hypot(dx, dz);

      if (dist > 0.25) {
        s.isMoving = true;
        s.workActive = false;
        const stepDist = Math.min(dist, 2.3 * dt);
        let nx = s.x + (dx / dist) * stepDist;
        let nz = s.z + (dz / dist) * stepDist;
        const fdx = nx - BUNKER_BOUNDS.furnaceX;
        const fdz = nz - BUNKER_BOUNDS.furnaceZ;
        const fDist = Math.hypot(fdx, fdz);
        if (fDist < 1.08 && fDist > 1e-4) {
          nx = BUNKER_BOUNDS.furnaceX + (fdx / fDist) * 1.08;
          nz = BUNKER_BOUNDS.furnaceZ + (fdz / fDist) * 1.08;
        }
        s.x = clamp(nx, BUNKER_BOUNDS.minX + 0.65, BUNKER_BOUNDS.maxX - 0.65);
        s.z = clamp(nz, BUNKER_BOUNDS.minZ + 0.65, BUNKER_BOUNDS.maxZ - 0.65);
      } else {
        s.isMoving = false;
        s.workActive = station.hasWorkTask;
        if (s.workCooldown <= 0) {
          if (s.job === 'stoke') {
            if (this.furnace.fuel < sc.stokeThresholdFuel && this.stockpile.coal >= 1) {
              this.stockpile.coal -= 1;
              this.furnace.fuel = Math.min(100, this.furnace.fuel + sc.stokeFuelGain);
              this.furnace.stokeFlare = Math.max(this.furnace.stokeFlare, 0.72);
              this.metrics.coalBurned += 1;
              this.syncFurnaceOutputs();
              s.workCooldown = sc.stokeCooldown;
            }
          } else if (s.job === 'repair') {
            const winNow = this.windows.find((w) => w.broken) ?? this.windows.find((w) => w.integrity < 100);
            if (winNow && this.stockpile.wood >= 1) {
              this.stockpile.wood -= 1;
              const wasBroken = winNow.broken;
              winNow.integrity = Math.min(100, winNow.integrity + 50);
              if (winNow.integrity >= 65) winNow.broken = false;
              if (wasBroken && !winNow.broken) this.metrics.windowsRepaired += 1;
              s.workCooldown = sc.repairCooldown;
            }
          } else if (s.job === 'cook') {
            for (const other of this.survivors) {
              if (!other.alive) continue;
              other.warmth = Math.min(100, other.warmth + sc.cookWarmthGain);
              other.hunger = Math.min(100, other.hunger + sc.cookHungerGain);
            }
            s.workCooldown = sc.cookCooldown;
          } else if (s.job === 'patrol') {
            const loot = this.patrolLootParity % 2 === 0 ? 'coal' : 'wood';
            this.patrolLootParity += 1;
            this.stockpile[loot] += 1;
            this.metrics.resourcesGathered += 1;
            s.workCooldown = sc.patrolCooldown;
            if (this.weather.day >= 2 && this.rng() < 0.1 * this.diff.hazardRateMult) {
              s.warmth = Math.max(0, s.warmth - 12);
            }
          }
        }
      }

      // Hunger
      const cookMult = hasActiveCook ? sc.cookHungerMult : 1.0;
      const hungerDrain = (sc.baseHungerDrain / (1 + (bedsLv - 1) * 0.14)) * cookMult;
      s.hunger = Math.max(0, s.hunger - hungerDrain * dt);

      // Warmth
      const restWarmthBoost = s.job === 'rest' && !s.isMoving ? 1.65 : 1.0;
      if (inTemp >= 12) {
        s.warmth = Math.min(100, s.warmth + 4.8 * bedsMult * restWarmthBoost * dt);
      } else if (inTemp >= sc.coldChillThresholdC) {
        s.warmth = Math.min(100, s.warmth + 1.5 * bedsMult * restWarmthBoost * dt);
      } else {
        const chill = Math.max(1.4, (8 - inTemp) * 0.28) / (bedsMult * (s.job === 'rest' ? 1.3 : 1));
        s.warmth = Math.max(0, s.warmth - chill * dt);
      }

      // Sickness
      if (!s.sick && bedsLv < 3) {
        const hz = this.diff.hazardRateMult;
        if (s.warmth < sc.sickWarmthThreshold && this.rng() < dt * sc.sickWarmthRate * hz) {
          s.sick = true;
        } else if (this.weather.day >= 2 && s.warmth < sc.sickDay2WarmthThreshold && this.rng() < dt * sc.sickDay2Rate * hz) {
          s.sick = true;
        }
      }

      // Health
      let healthDelta = 0;
      if (s.warmth < 24) healthDelta -= sc.warmthDamageRate;
      if (s.hunger < 18) healthDelta -= sc.hungerDamageRate;
      if (s.sick) healthDelta -= sc.sickDamageRate;
      if (s.warmth > 58 && s.hunger > 42 && !s.sick) {
        const restHealBoost = s.job === 'rest' && !s.isMoving ? 1.55 : 1.0;
        healthDelta += sc.healRateBase * bedsMult * restHealBoost;
      }
      s.health = clamp(s.health + healthDelta * dt, 0, 100);

      if (s.health <= 0) {
        s.alive = false;
        s.isMoving = false;
        s.workActive = false;
      }
    }
  }

  updateMetrics() {
    let alive = 0;
    for (const s of this.survivors) if (s.alive) alive++;
    this.metrics.hoursSurvived = Math.round(this.weather.hours * 10) / 10;
    this.metrics.dayReached = this.weather.day;
    this.metrics.survivorsAlive = alive;
    this.metrics.finalFurnaceLv = this.facilities.furnace;
    this.metrics.finalWallsLv = this.facilities.walls;
    this.metrics.finalBedsLv = this.facilities.beds;
    const rawScore =
      this.weather.hours * 16 +
      alive * 360 +
      this.metrics.upgradesBuilt * 200 +
      this.metrics.windowsRepaired * 65 +
      this.metrics.braziersBuilt * 140 +
      this.metrics.survivorsRescued * 420 +
      this.metrics.wolvesRepelled * 95 +
      this.metrics.resourcesGathered * 4 +
      (this.metrics.flareLaunched ? FLARE_SPEC.scoreBonus : 0) +
      this.metrics.radarCalibratedCount * RADAR_STATION_SPEC.scoreBonus +
      this.metrics.endlessWaveReached * this.cfg.endless.waveScoreBonus;
    this.metrics.score = Math.round(rawScore * this.diff.scoreMult);
  }

  checkEndConditions(dt) {
    if (!this.diff.isEndless && this.weather.hours >= this.diff.targetHours) {
      this.mode = 'victory';
      this.weather.hours = this.diff.targetHours;
      this.updateMetrics();
      return;
    }
    if (this.diff.isEndless && this.weather.hours >= this.cfg.endless.maxCapHours) {
      this.mode = 'victory';
      this.updateMetrics();
      return;
    }
    if (this.player.bodyWarmth <= 0) {
      this.mode = 'defeat';
      this.defeatReason = 'player_frozen';
      this.updateMetrics();
      return;
    }
    if (this.metrics.survivorsAlive <= 0) {
      this.mode = 'defeat';
      this.defeatReason = 'survivors_lost';
      this.updateMetrics();
      return;
    }
    if (this.weather.insideTempC <= this.cfg.survivors.shelterFreezeTempC && this.furnace.fuel <= 0.01) {
      this.shelterFreezeTimer += dt;
      if (this.shelterFreezeTimer >= this.cfg.survivors.shelterFreezeGraceSec) {
        this.mode = 'defeat';
        this.defeatReason = 'shelter_frozen';
        this.updateMetrics();
      }
    } else {
      this.shelterFreezeTimer = Math.max(0, this.shelterFreezeTimer - dt * 2);
    }
  }
}

// ============================================================================
// 6. THREE DISTINCT STRATEGY BOTS (with seeded human-like variance per run)
// ============================================================================

function findNearestThreatWolf(sim, maxDist) {
  let best = null;
  let bestD = Infinity;
  for (const w of sim.wolves) {
    if (w.behavior === 'inactive' || w.behavior === 'flee') continue;
    const d = Math.hypot(w.x - sim.player.x, w.z - sim.player.z);
    if (d <= maxDist && d < bestD) {
      best = w;
      bestD = d;
    }
  }
  return best;
}

function estimateReturnWarmthNeeded(sim, fromX, fromZ, safetyMargin = 1.25) {
  const distToFurnace = Math.hypot(fromX - BUNKER_BOUNDS.furnaceX, fromZ - BUNKER_BOUNDS.furnaceZ);
  const exposedDist = Math.max(0, distToFurnace - Math.max(4.5, sim.furnace.meltRadius * 0.9));
  const speed = (sim.weather.surgeActive ? 4.85 : 5.3) * (sim.facilities.sled ? SLED_SPEC.speedMultiplier : 1.0);
  const travelSec = exposedDist / Math.max(2.5, speed);
  const oc = sim.cfg.outdoor;
  const coldFactor = Math.max(0.35, (-sim.weather.outsideTempC - 16) / 38);
  const avgDistFactor = 1 + exposedDist * 0.5 * oc.distFactorSlope;
  const waveMult = 1 + sim.endless.wave * oc.endlessWaveColdMultStep;
  const drainPerSec =
    (oc.baseDrain + coldFactor * oc.coldFactorCoeff + (sim.weather.surgeActive ? oc.surgeDrainAdd : 0)) *
    avgDistFactor *
    sim.diff.coldDrainMult *
    waveMult;
  return travelSec * drainPerSec * safetyMargin;
}

function createBotController(botType, botSeed) {
  const rng = createMulberry32(botSeed);

  if (botType === 'passive') {
    // Bot 1: Passive / Casual newcomer
    // - No braziers, stays at Lv1 facilities, no sled, no radar, no rescues, no job swaps
    // - Sluggish decisions, only gathers near nodes when stocks run low
    const decisionCadence = 1.6 + rng() * 1.4;
    const retreatWarmth = 26 + rng() * 16;
    const stokeThreshold = 26 + rng() * 16;
    const wolfRepelProb = 0.25 + rng() * 0.2;
    let thinkTimer = 0.5 + rng() * 1.0;
    let warmingUntil = 0;

    return {
      think(sim, dt) {
        thinkTimer -= dt;
        if (thinkTimer > 0) return;
        thinkTimer = decisionCadence * (0.8 + rng() * 0.4);

        const p = sim.player;
        const st = sim.stockpile;

        // Sluggish wolf repel
        if (!p.insideBunker && findNearestThreatWolf(sim, 6.5) && rng() < wolfRepelProb) {
          sim.actionRepelWolf();
        }

        // Basic indoor maintenance (slowly)
        if (sim.furnace.fuel < stokeThreshold && st.coal >= 2) {
          sim.actionStokeFurnace();
        }
        if (sim.windows.some((w) => w.broken) && st.wood >= 2 && rng() < 0.65) {
          sim.actionRepairWindow();
        }
        if (sim.survivors.some((s) => s.alive && s.sick) && st.meds >= 1 && rng() < 0.7) {
          sim.actionHealSurvivor();
        }
        if (sim.survivors.some((s) => s.alive && s.hunger < 42) && st.food >= 2 && rng() < 0.7) {
          sim.actionFeedSurvivor();
        }

        // Warmth retreat
        if (!p.insideBunker && (p.bodyWarmth < retreatWarmth || p.backpackCount >= 14)) {
          sim.setRouteIfChanged(0, 1.0);
          warmingUntil = sim.elapsedRealSec + 4.5;
          return;
        }

        if (p.insideBunker && (p.bodyWarmth < 82 || sim.elapsedRealSec < warmingUntil)) {
          return;
        }

        // Only leave bunker if coal/wood/food is quite low
        const nearIds = [];
        if (st.coal < 7) nearIds.push('coal_east');
        if (st.wood < 5) nearIds.push('timber_west');
        if (st.food < 4) nearIds.push('market_south');

        if (nearIds.length === 0) {
          if (!p.insideBunker && p.bodyWarmth < 75) sim.setRouteIfChanged(0, 1.0);
          return;
        }

        // Pick one of the near nodes
        const pickId = nearIds[Math.floor(rng() * nearIds.length)];
        const node = sim.nodes.find((n) => n.id === pickId && n.active && n.remaining > 0);
        if (node) {
          if (!p.harvestingNodeId || p.harvestingNodeId !== node.id) {
            sim.setRouteIfChanged(node.x, node.z);
          }
        } else if (!p.insideBunker) {
          sim.setRouteIfChanged(0, 1.0);
        }
      },
    };
  }

  if (botType === 'balanced') {
    // Bot 2: Balanced Scavenger (typical attentive player)
    // - Builds 1-2 braziers (west/east), upgrades facilities to Lv2-Lv3 (not Lv4)
    // - Rescues 1 survivor (Amei @ Hour 22) in ~75% of runs
    // - Scavenges near + mid landmarks + airdrops; rarely/never goes to far v5.0 landmarks
    // - Realistic human skill variance across runs (reaction, warmth margin, upgrade pacing)
    const skillFactor = rng(); // 0..1 natural human skill spread
    const decisionCadence = 0.65 + (1 - skillFactor) * 0.65; // 0.65..1.30s
    const retreatMargin = 1.15 + skillFactor * 0.55; // 1.15..1.70x
    const minRetreatWarmth = 30 + skillFactor * 18; // 30..48
    const maxBraziers = skillFactor > 0.35 ? 2 : 1;
    const targetFurnaceLv = skillFactor > 0.25 ? 3 : 2;
    const targetWallsLv = skillFactor > 0.35 ? 3 : 2;
    const targetBedsLv = skillFactor > 0.5 ? 2 : 1;
    const wantsRescueAmei = skillFactor > 0.2;
    const wantsSled = skillFactor > 0.55;
    let thinkTimer = 0.3 + rng() * 0.4;
    let returningHome = false;

    return {
      think(sim, dt) {
        thinkTimer -= dt;
        if (thinkTimer > 0) return;
        thinkTimer = decisionCadence * (0.85 + rng() * 0.3);

        const p = sim.player;
        const st = sim.stockpile;

        // Repel nearby stalking wolves
        if (!p.insideBunker && findNearestThreatWolf(sim, 7.2)) {
          if (rng() < 0.72 + skillFactor * 0.24) {
            sim.actionRepelWolf();
          }
        }

        // Launch flare if unlocked and affordable
        if (sim.flare.unlocked && !sim.flare.launched && st.coal >= 4 && st.wood >= 2) {
          sim.actionLaunchFlare();
        }

        // Maintenance
        if (sim.furnace.fuel < 55 && st.coal >= 2) sim.actionStokeFurnace();
        if (sim.windows.some((w) => w.broken) && st.wood >= 2) sim.actionRepairWindow();
        if (sim.survivors.some((s) => s.alive && s.sick) && st.meds >= 1) sim.actionHealSurvivor();
        if (sim.survivors.some((s) => s.alive && s.hunger < 50) && st.food >= 2) sim.actionFeedSurvivor();

        // Build 1-2 braziers once furnace is at least Lv2 (or Day 1 late)
        const builtBraziers = sim.braziers.filter((b) => b.built);
        if (builtBraziers.length < maxBraziers && sim.facilities.furnace >= 2 && st.wood >= 6 && st.coal >= 7) {
          const slot = builtBraziers.length === 0 ? 'brazier_east' : 'brazier_west';
          sim.actionBuildBrazier(slot);
        }
        // Restoke low braziers if surplus coal
        for (const b of builtBraziers) {
          if (b.fuel < 25 && st.coal >= 8) {
            sim.actionStokeBrazier(b.id);
          }
        }

        // Optional sled mid-game
        if (wantsSled && !sim.facilities.sled && sim.weather.hours >= 14 && st.wood >= 6 && st.coal >= 6) {
          sim.actionBuildSled();
        }

        // Upgrades up to Lv2-Lv3 (preserve emergency coal buffer >= 4)
        const coalReserve = sim.weather.day >= 2 ? 6 : 4;
        if (sim.facilities.furnace < targetFurnaceLv) {
          const spec = UPGRADE_SPECS.furnace[sim.facilities.furnace + 1];
          if (st.wood >= spec.wood && st.coal >= spec.coal + coalReserve) {
            sim.actionUpgradeFacility('furnace');
          }
        } else if (sim.facilities.walls < targetWallsLv) {
          const spec = UPGRADE_SPECS.walls[sim.facilities.walls + 1];
          if (st.wood >= spec.wood && st.coal >= spec.coal + coalReserve) {
            sim.actionUpgradeFacility('walls');
          }
        } else if (sim.facilities.beds < targetBedsLv) {
          const spec = UPGRADE_SPECS.beds[sim.facilities.beds + 1];
          if (st.wood >= spec.wood && st.coal >= spec.coal + coalReserve) {
            sim.actionUpgradeFacility('beds');
          }
        }

        // Warmth / cargo return check
        const needWarmth = Math.max(minRetreatWarmth, estimateReturnWarmthNeeded(sim, p.x, p.z, retreatMargin));
        const escorting = sim.distress.find((d) => d.status === 'following');
        if (
          !p.insideBunker &&
          (p.bodyWarmth <= needWarmth ||
            p.backpackCount >= p.backpackCapacity - 2 ||
            escorting ||
            (sim.icequake.active && p.bodyWarmth < 62))
        ) {
          returningHome = true;
          sim.setRouteIfChanged(0, 1.0);
          return;
        }

        if (p.insideBunker) {
          if (returningHome && p.bodyWarmth < 84) return;
          returningHome = false;
          if (p.bodyWarmth < 78) return;
          // Wait out severe icequake if coal is safe
          if (sim.icequake.active && st.coal >= 4 && sim.furnace.fuel > 30) return;
        }

        // Rescue Amei (first distress survivor) if safe
        const amei = sim.distress[0];
        if (wantsRescueAmei && amei && amei.status === 'waiting' && !sim.weather.surgeActive && !sim.icequake.active && p.bodyWarmth > 72) {
          sim.setRouteIfChanged(amei.x, amei.z);
          return;
        }

        // Determine needed resource among near + mid landmarks
        const nextF = sim.facilities.furnace < targetFurnaceLv ? UPGRADE_SPECS.furnace[sim.facilities.furnace + 1] : null;
        const nextW = sim.facilities.walls < targetWallsLv ? UPGRADE_SPECS.walls[sim.facilities.walls + 1] : null;
        const wantWood = (nextF ? nextF.wood : nextW ? nextW.wood : 8) + 2;
        const wantCoal = (nextF ? nextF.coal : nextW ? nextW.coal : 12) + coalReserve;

        const candidates = [];
        const airdrop = sim.nodes.find((n) => n.id === 'airdrop_far' && n.active && n.remaining > 0 && n.dropProgress >= 0.92);
        if (airdrop && !sim.weather.surgeActive && p.bodyWarmth > 75) {
          candidates.push({ node: airdrop, score: 120 });
        }

        const allowedIds = ['coal_east', 'timber_west', 'market_south', 'coal_north_east', 'pharmacy_north_west'];
        for (const id of allowedIds) {
          const n = sim.nodes.find((x) => x.id === id && x.active && x.remaining > 0);
          if (!n) continue;
          const dist = Math.hypot(n.x - p.x, n.z - p.z);
          let score = 30 - dist * 0.8;
          if (n.resource === 'coal') {
            score += st.coal < 6 ? 95 : st.coal < wantCoal ? 55 : 22;
          } else if (n.resource === 'wood') {
            score += st.wood < 4 ? 85 : st.wood < wantWood ? 50 : 12;
          } else if (n.resource === 'food') {
            score += st.food < 4 ? 70 : st.food < 8 ? 25 : 4;
          } else if (n.resource === 'meds') {
            score += st.meds < 2 && sim.facilities.beds < 3 ? 65 : 5;
          }
          // Avoid far mid-nodes during blizzard surge
          if (sim.weather.surgeActive && Math.hypot(n.x, n.z) > 14.5) score -= 50;
          candidates.push({ node: n, score });
        }

        candidates.sort((a, b) => b.score - a.score);
        if (candidates.length > 0 && candidates[0].score > 10) {
          const target = candidates[0].node;
          if (p.harvestingNodeId !== target.id) {
            sim.setRouteIfChanged(target.x, target.z);
          }
        } else if (!p.insideBunker) {
          sim.setRouteIfChanged(0, 1.0);
        }
      },
    };
  }

  // Bot 3: Optimal Frostpunk Strategist
  // - Rushes Sled (24->36), builds 3-4 braziers, rushes Lv4 Furnace/Walls/Beds
  // - Rescues BOTH survivors -> full 4-NPC AI labor (stoke, repair, cook, patrol + emergency swap)
  // - Calibrates Arctic Weather Radar Station (+8 coal, +2 meds + 24h forecast, recalibrates in Endless)
  // - Farms far high-reward landmarks (overpass_nw, metro_se with windbreak, radar_north) + airdrops
  // - Launches Hour-66 Signal Flare (+450)
  const microJitter = 0.22 + rng() * 0.14;
  let thinkTimer = 0.1;
  let returningHome = false;

  return {
    think(sim, dt) {
      thinkTimer -= dt;
      if (thinkTimer > 0) return;
      thinkTimer = microJitter;

      const p = sim.player;
      const st = sim.stockpile;

      // 1. Instant wolf repel
      if (!p.insideBunker && findNearestThreatWolf(sim, 7.4)) {
        sim.actionRepelWolf();
      }

      // 2. Calibrate Radar Station whenever in range & ready
      if (
        !p.insideBunker &&
        sim.weather.hours >= sim.radarStation.nextReadyHour &&
        Math.hypot(p.x - RADAR_STATION_SPEC.x, p.z - RADAR_STATION_SPEC.z) <= RADAR_STATION_SPEC.interactRadius
      ) {
        sim.actionCalibrateRadar();
      }

      // 3. Launch Hour-66 Signal Flare immediately
      if (sim.flare.unlocked && !sim.flare.launched && st.coal >= 2 && st.wood >= 1) {
        sim.actionLaunchFlare();
      }

      // 4. Proactive bunker care
      const stokeTarget = sim.weather.day >= 3 || sim.difficulty === 'extreme' ? 74 : 62;
      if (sim.furnace.fuel < stokeTarget && st.coal >= 2) {
        sim.actionStokeFurnace();
      }
      if (sim.windows.some((w) => w.broken) && st.wood >= 2) {
        sim.actionRepairWindow();
      }
      if (sim.survivors.some((s) => s.alive && s.sick) && st.meds >= 1) {
        sim.actionHealSurvivor();
      }
      if (sim.survivors.some((s) => s.alive && s.hunger < 55) && st.food >= 2) {
        sim.actionFeedSurvivor();
      }

      // 5. Dynamic 4-NPC AI labor optimization
      const aliveSurvs = sim.survivors.filter((s) => s.alive);
      if (aliveSurvs.length >= 2) {
        // Ensure 1 stoker, 1 cook, 1 repair (when >=3), 1 patrol (when >=4)
        // If fuel is critically low (<32) or Endless wave >= 1, put 2nd stoker on patrol slot
        const desiredJobs =
          aliveSurvs.length === 2
            ? ['stoke', 'cook']
            : aliveSurvs.length === 3
              ? ['stoke', 'cook', 'repair']
              : sim.endless.wave >= 1 || sim.furnace.fuel < 35
                ? ['stoke', 'cook', 'repair', 'stoke']
                : ['stoke', 'cook', 'repair', 'patrol'];
        for (let i = 0; i < aliveSurvs.length; i++) {
          const s = aliveSurvs[i];
          if (s.warmth < 32 || s.health < 45) {
            sim.setSurvivorJob(s.id, 'rest');
          } else {
            sim.setSurvivorJob(s.id, desiredJobs[i] || 'patrol');
          }
        }
      }

      // 6. Strategic build & upgrade priority order
      const coalBuffer = sim.difficulty === 'extreme' || sim.endless.wave >= 1 ? 8 : 5;

      // Priority A: Rush Snow Sled early! (4 wood, 2 coal -> 24->36 capacity)
      if (!sim.facilities.sled && st.wood >= SLED_SPEC.wood && st.coal >= SLED_SPEC.coal + 4) {
        sim.actionBuildSled();
      }

      // Priority B: Core tech ladder -> Furnace 2 -> Walls 2 -> Brazier 1&2 -> Furnace 3 -> Walls 3 -> Beds 2 -> Furnace 4 -> Walls 4 -> Beds 3 -> Beds 4 -> Braziers 3&4
      const tryUpgrade = (key, targetLv) => {
        if (sim.facilities[key] >= targetLv) return false;
        const spec = UPGRADE_SPECS[key][sim.facilities[key] + 1];
        if (st.wood >= spec.wood && st.coal >= spec.coal + coalBuffer) {
          return sim.actionUpgradeFacility(key);
        }
        return false;
      };

      const builtBrazierCount = sim.braziers.filter((b) => b.built).length;
      if (sim.facilities.furnace < 2) {
        tryUpgrade('furnace', 2);
      } else if (sim.facilities.walls < 2) {
        tryUpgrade('walls', 2);
      } else if (builtBrazierCount < 2 && st.wood >= BRAZIER_SPEC.wood && st.coal >= BRAZIER_SPEC.coal + coalBuffer) {
        sim.actionBuildBrazier(builtBrazierCount === 0 ? 'brazier_west' : 'brazier_north');
      } else if (sim.facilities.furnace < 3) {
        tryUpgrade('furnace', 3);
      } else if (sim.facilities.walls < 3) {
        tryUpgrade('walls', 3);
      } else if (sim.facilities.beds < 2) {
        tryUpgrade('beds', 2);
      } else if (sim.facilities.furnace < 4) {
        tryUpgrade('furnace', 4);
      } else if (sim.facilities.walls < 4) {
        tryUpgrade('walls', 4);
      } else if (sim.facilities.beds < 3) {
        tryUpgrade('beds', 3);
      } else if (builtBrazierCount < 4 && st.wood >= BRAZIER_SPEC.wood && st.coal >= BRAZIER_SPEC.coal + coalBuffer) {
        sim.actionBuildBrazier();
      } else if (sim.facilities.beds < 4) {
        tryUpgrade('beds', 4);
      } else if (!sim.facilities.radioTower && st.wood >= 10 && st.coal >= 14) {
        sim.actionBuildRadioTower();
      }

      // Keep built braziers stoked when Furnace < Lv4 or fuel low
      for (const b of sim.braziers) {
        if (b.built && b.fuel < 22 && st.coal >= coalBuffer + 4) {
          sim.actionStokeBrazier(b.id);
        }
      }

      // 7. Dynamic safe-return warmth calculation
      const escorting = sim.distress.find((d) => d.status === 'following');
      const neededReturn = estimateReturnWarmthNeeded(sim, p.x, p.z, 1.42) + 12;
      const fuelEmergency = sim.furnace.fuel < 28 && st.coal < 4 && p.backpack.coal >= 2;
      const fullEnough =
        p.backpackCount >= p.backpackCapacity ||
        (p.backpackCount >= 18 && sim.weather.surgeActive) ||
        (p.backpackCount >= 14 && sim.endless.iceTideActive);

      if (
        !p.insideBunker &&
        (p.bodyWarmth <= neededReturn || escorting || fuelEmergency || fullEnough)
      ) {
        returningHome = true;
        sim.setRouteIfChanged(0, 1.0);
        return;
      }

      if (p.insideBunker) {
        if (returningHome && p.bodyWarmth < 94) return;
        returningHome = false;
        if (p.bodyWarmth < 92) return;
        // Wait briefly during active ice-tide/icequake if stockpile has plenty of coal
        if ((sim.icequake.active || sim.endless.iceTideActive) && st.coal >= 10 && sim.furnace.fuel > 45) {
          return;
        }
      }

      // 8. Check if we can safely take a far trip vs near trip
      const canGoFar =
        sim.facilities.furnace >= 2 &&
        !sim.icequake.active &&
        !sim.endless.iceTideActive &&
        p.bodyWarmth > 82 &&
        (!sim.weather.surgeActive || sim.facilities.furnace >= 3);

      // 8a. Rescue snowfield survivors (both Amei & Zhou)
      const waitingSos = sim.distress.find((d) => d.status === 'waiting');
      if (waitingSos && p.bodyWarmth > 72 && !sim.icequake.active) {
        sim.setRouteIfChanged(waitingSos.x, waitingSos.z);
        return;
      }

      // 8b. Calibrate Arctic Weather Radar Station when ready (massive +8 coal, +2 meds + 24h forecast!)
      if (
        sim.weather.hours >= sim.radarStation.nextReadyHour &&
        sim.weather.hours >= 10 &&
        canGoFar
      ) {
        const tripCost = estimateReturnWarmthNeeded(sim, RADAR_STATION_SPEC.x, RADAR_STATION_SPEC.z, 2.25);
        if (p.bodyWarmth > tripCost + 14) {
          sim.setRouteIfChanged(RADAR_STATION_SPEC.x, RADAR_STATION_SPEC.z);
          return;
        }
      }

      // 8c. Score all active resource nodes by exact upgrade/survival shortfall, yield/s, and thermal safety
      const upgradesIncomplete =
        sim.facilities.furnace < 4 || sim.facilities.walls < 4 || sim.facilities.beds < 4;

      // Determine exact next target upgrade resource needs
      let targetWood = 8;
      let targetCoal = coalBuffer + 8;
      if (sim.facilities.furnace < 4) {
        const sp = UPGRADE_SPECS.furnace[sim.facilities.furnace + 1];
        targetWood = Math.max(targetWood, sp.wood + 2);
        targetCoal = Math.max(targetCoal, sp.coal + coalBuffer);
      }
      if (sim.facilities.walls < 4) {
        const sp = UPGRADE_SPECS.walls[sim.facilities.walls + 1];
        targetWood = Math.max(targetWood, sp.wood + 2);
        targetCoal = Math.max(targetCoal, sp.coal + coalBuffer);
      }

      const brokenWindows = sim.windows.some((w) => w.broken);
      const woodDeficit = Math.max(0, targetWood - st.wood);
      const coalDeficit = Math.max(0, targetCoal - st.coal);

      const coalNeed =
        st.coal < 6
          ? 5.0
          : st.coal < coalBuffer + 4
            ? 3.2
            : coalDeficit > 0
              ? 1.8 + Math.min(1.6, coalDeficit / 10)
              : sim.endless.active
                ? 2.2
                : 0.6;
      const woodNeed =
        (brokenWindows && st.wood < 4) || st.wood < 4
          ? 5.5
          : woodDeficit > 0
            ? 2.6 + Math.min(2.2, woodDeficit / 8)
            : upgradesIncomplete
              ? 1.1
              : st.wood < 10
                ? 1.4
                : 0.3;
      const foodNeed = st.food < 4 ? 2.6 : st.food < 8 ? 0.8 : 0.15;
      const medsNeed = sim.facilities.beds < 3 && st.meds < 2 ? 2.2 : 0.1;

      const needOf = (res) =>
        res === 'coal' ? coalNeed : res === 'wood' ? woodNeed : res === 'food' ? foodNeed : medsNeed;

      let bestNode = null;
      let bestScore = -Infinity;

      for (const n of sim.nodes) {
        if (!n.active || n.remaining <= 0 || n.dropProgress < 0.92) continue;
        if (n.farLandmark && !canGoFar) continue;

        const distFromBunker = Math.hypot(n.x, n.z);
        const roundTripWarmth = estimateReturnWarmthNeeded(sim, n.x, n.z, n.id === 'metro_se' ? 1.55 : 2.15);
        if (p.bodyWarmth < roundTripWarmth + 14) continue;

        const effYield = (n.yieldPerCycle || 1) * (n.kind === 'airdrop' ? 1.5 : 1.0);
        const primaryVal = needOf(n.resource) * effYield * 28;
        const bonusVal = n.bonusResource ? needOf(n.bonusResource) * (n.farLandmark ? 1.0 : 0.5) * 14 : 0;
        const metroSafeBonus = n.id === 'metro_se' ? 8 : 0;
        const travelPenalty = distFromBunker * 1.1;
        const score = primaryVal + bonusVal + metroSafeBonus - travelPenalty;

        if (score > bestScore) {
          bestScore = score;
          bestNode = n;
        }
      }

      if (bestNode) {
        if (p.harvestingNodeId !== bestNode.id) {
          sim.setRouteIfChanged(bestNode.x, bestNode.z);
        }
      } else if (!p.insideBunker) {
        sim.setRouteIfChanged(0, 1.0);
      }
    },
  };
}

// ============================================================================
// 7. MONTE CARLO RUNNER & REPORTING
// ============================================================================

function runSingleSimulation(cfg, difficulty, botType, runIdx, dailyDateStr = null) {
  const simSeed = hashStringToSeed(`${cfg.name}:${difficulty}:${botType}:sim:${runIdx}`);
  const botSeed = hashStringToSeed(`${cfg.name}:${difficulty}:${botType}:bot:${runIdx}`);
  const sim = new HeadlessFrostfallSim(cfg, difficulty, simSeed, dailyDateStr);
  const bot = createBotController(botType, botSeed);

  const dt = 0.1; // Exact match to FrostfallSimulation.step(0.1)
  let guard = 0;
  const maxSteps = Math.ceil((cfg.endless.maxCapHours * cfg.world.secondsPerGameHour) / dt) + 200;

  while (sim.mode === 'playing' && guard < maxSteps) {
    bot.think(sim, dt);
    sim.step(dt);
    guard++;
  }

  return {
    won: sim.mode === 'victory',
    defeatReason: sim.defeatReason,
    hours: sim.metrics.hoursSurvived,
    score: sim.metrics.score,
    survivorsAlive: sim.metrics.survivorsAlive,
    survivorsRescued: sim.metrics.survivorsRescued,
    endlessWave: sim.metrics.endlessWaveReached,
    braziersBuilt: sim.metrics.braziersBuilt,
    radarCalibrated: sim.metrics.radarCalibratedCount,
    flareLaunched: sim.metrics.flareLaunched,
    sledBuilt: sim.metrics.sledBuilt,
    finalFurnaceLv: sim.metrics.finalFurnaceLv,
    finalWallsLv: sim.metrics.finalWallsLv,
    wolfBites: sim.metrics.wolfBites,
    minInsideTempC: sim.metrics.minInsideTempC,
    lowestOutsideTempC: sim.metrics.lowestOutsideTempC,
    dailyCode: sim.dailySeed?.code ?? null,
  };
}

function summarizeRuns(results) {
  const n = results.length;
  const wins = results.filter((r) => r.won).length;
  const avg = (fn) => results.reduce((s, r) => s + fn(r), 0) / Math.max(1, n);
  const sortedHours = [...results].map((r) => r.hours).sort((a, b) => a - b);
  const p50Hours = sortedHours[Math.floor(n * 0.5)] ?? 0;
  const defeats = { player_frozen: 0, shelter_frozen: 0, survivors_lost: 0 };
  for (const r of results) {
    if (r.defeatReason && defeats[r.defeatReason] !== undefined) {
      defeats[r.defeatReason]++;
    }
  }
  return {
    runs: n,
    winRatePct: Math.round((wins / Math.max(1, n)) * 1000) / 10,
    avgHours: Math.round(avg((r) => r.hours) * 10) / 10,
    p50Hours: Math.round(p50Hours * 10) / 10,
    avgScore: Math.round(avg((r) => r.score)),
    avgAlive: Math.round(avg((r) => r.survivorsAlive) * 100) / 100,
    avgWave: Math.round(avg((r) => r.endlessWave) * 100) / 100,
    avgFurnaceLv: Math.round(avg((r) => r.finalFurnaceLv) * 10) / 10,
    avgBraziers: Math.round(avg((r) => r.braziersBuilt) * 10) / 10,
    avgRadar: Math.round(avg((r) => r.radarCalibrated) * 10) / 10,
    avgRescued: Math.round(avg((r) => r.survivorsRescued) * 10) / 10,
    flarePct: Math.round(avg((r) => (r.flareLaunched ? 100 : 0))),
    sledPct: Math.round(avg((r) => (r.sledBuilt ? 100 : 0))),
    defeats,
  };
}

const TARGET_CHECKS = [
  { key: 'normal.passive', label: 'Normal × Passive Win%', metric: 'winRatePct', min: 0, max: 15, unit: '%' },
  { key: 'normal.balanced', label: 'Normal × Balanced Win%', metric: 'winRatePct', min: 65, max: 85, unit: '%' },
  { key: 'normal.optimal', label: 'Normal × Optimal Win%', metric: 'winRatePct', min: 90, max: 100, unit: '%' },
  { key: 'extreme.balanced', label: 'Extreme × Balanced Win%', metric: 'winRatePct', min: 25, max: 45, unit: '%' },
  { key: 'extreme.optimal', label: 'Extreme × Optimal Win%', metric: 'winRatePct', min: 70, max: 100, unit: '%' },
  { key: 'endless.optimal', label: 'Endless × Optimal Avg Hours', metric: 'avgHours', min: 110, max: 999, unit: 'h' },
];

function runProfileSuite(profileName, runsPerCell) {
  const cfg = BALANCE_PROFILES[profileName];
  if (!cfg) throw new Error(`Unknown profile: ${profileName}`);

  const t0 = performance.now();
  const modes = ['normal', 'extreme', 'endless'];
  const bots = ['passive', 'balanced', 'optimal'];
  const matrix = {};

  let totalRuns = 0;
  for (const mode of modes) {
    matrix[mode] = {};
    for (const bot of bots) {
      const results = [];
      for (let i = 0; i < runsPerCell; i++) {
        results.push(runSingleSimulation(cfg, mode, bot, i));
        totalRuns++;
      }
      matrix[mode][bot] = summarizeRuns(results);
    }
  }

  // Daily Seed 30-run consistency + determinism check
  const detRunA = runSingleSimulation(cfg, 'daily', 'balanced', 0, '2026-12-14');
  const detRunB = runSingleSimulation(cfg, 'daily', 'balanced', 0, '2026-12-14');
  const deterministicExact =
    detRunA.dailyCode === detRunB.dailyCode &&
    detRunA.hours === detRunB.hours &&
    detRunA.score === detRunB.score &&
    detRunA.won === detRunB.won;

  const dailyBalancedRuns = [];
  const dailyOptimalRuns = [];
  const uniqueCodes = new Set();
  for (let day = 1; day <= 30; day++) {
    const dateStr = `2026-12-${String(day).padStart(2, '0')}`;
    const rb = runSingleSimulation(cfg, 'daily', 'balanced', day, dateStr);
    dailyBalancedRuns.push(rb);
    uniqueCodes.add(rb.dailyCode);
    totalRuns++;
    if (day <= 15) {
      dailyOptimalRuns.push(runSingleSimulation(cfg, 'daily', 'optimal', day, dateStr));
      totalRuns++;
    }
  }

  const dailySummary = {
    deterministicExact,
    sampleCode: detRunA.dailyCode,
    uniqueDatesChecked: uniqueCodes.size,
    balanced30: summarizeRuns(dailyBalancedRuns),
    optimal15: summarizeRuns(dailyOptimalRuns),
  };

  // Evaluate target checks
  const checks = TARGET_CHECKS.map((chk) => {
    const [mode, bot] = chk.key.split('.');
    const val = matrix[mode][bot][chk.metric];
    const pass = val >= chk.min && val <= chk.max;
    return { ...chk, actual: val, pass };
  });

  const elapsedMs = Math.round(performance.now() - t0);
  return {
    profile: profileName,
    description: cfg.description,
    runsPerCell,
    totalRuns,
    elapsedMs,
    matrix,
    daily: dailySummary,
    checks,
    allTargetsHit: checks.every((c) => c.pass) && deterministicExact,
  };
}

function pad(str, len, align = 'left') {
  const s = String(str);
  if (s.length >= len) return s;
  const diff = len - s.length;
  return align === 'right' ? ' '.repeat(diff) + s : s + ' '.repeat(diff);
}

function printSuiteReport(report) {
  console.log(`\n=====================================================================================`);
  console.log(` Frostfall 3D v5.0 Monte Carlo Balance Report  |  Profile: ${report.profile.toUpperCase()}`);
  console.log(` ${report.description}`);
  console.log(` Total runs: ${report.totalRuns}  |  Elapsed: ${report.elapsedMs} ms (${(report.elapsedMs / 1000).toFixed(2)}s)`);
  console.log(`=====================================================================================`);

  const header = [
    pad('Mode', 8),
    pad('Bot', 9),
    pad('Win%', 7, 'right'),
    pad('AvgHrs', 7, 'right'),
    pad('P50Hrs', 7, 'right'),
    pad('Wave', 5, 'right'),
    pad('Score', 6, 'right'),
    pad('Alive', 5, 'right'),
    pad('F.Lv', 4, 'right'),
    pad('Brz', 4, 'right'),
    pad('Rad', 4, 'right'),
    pad('Flare', 5, 'right'),
    pad('Defeats(P/Sh/Sv)', 16, 'right'),
  ].join(' | ');
  console.log(header);
  console.log('-'.repeat(header.length));

  for (const mode of ['normal', 'extreme', 'endless']) {
    for (const bot of ['passive', 'balanced', 'optimal']) {
      const m = report.matrix[mode][bot];
      const defStr = `${m.defeats.player_frozen}/${m.defeats.shelter_frozen}/${m.defeats.survivors_lost}`;
      console.log(
        [
          pad(mode, 8),
          pad(bot, 9),
          pad(mode === 'endless' ? '—' : `${m.winRatePct.toFixed(1)}%`, 7, 'right'),
          pad(`${m.avgHours.toFixed(1)}h`, 7, 'right'),
          pad(`${m.p50Hours.toFixed(1)}h`, 7, 'right'),
          pad(mode === 'endless' ? m.avgWave.toFixed(1) : '—', 5, 'right'),
          pad(m.avgScore, 6, 'right'),
          pad(m.avgAlive.toFixed(1), 5, 'right'),
          pad(m.avgFurnaceLv.toFixed(1), 4, 'right'),
          pad(m.avgBraziers.toFixed(1), 4, 'right'),
          pad(m.avgRadar.toFixed(1), 4, 'right'),
          pad(`${m.flarePct}%`, 5, 'right'),
          pad(defStr, 16, 'right'),
        ].join(' | ')
      );
    }
  }

  console.log(`\n--- Daily Seed Consistency (30 dates: 2026-12-01..30) ---`);
  console.log(
    ` Determinism: ${report.daily.deterministicExact ? 'PASS' : 'FAIL'} (${report.daily.sampleCode}, ${report.daily.uniqueDatesChecked}/30 unique codes)`
  );
  console.log(
    ` Balanced (30d): Win ${report.daily.balanced30.winRatePct.toFixed(1)}% | Avg ${report.daily.balanced30.avgHours}h | Score ${report.daily.balanced30.avgScore}`
  );
  console.log(
    ` Optimal  (15d): Win ${report.daily.optimal15.winRatePct.toFixed(1)}% | Avg ${report.daily.optimal15.avgHours}h | Score ${report.daily.optimal15.avgScore}`
  );

  console.log(`\n--- Target Band Verification ---`);
  for (const chk of report.checks) {
    const band = chk.max >= 999 ? `>= ${chk.min}${chk.unit}` : `${chk.min}${chk.unit}..${chk.max}${chk.unit}`;
    const status = chk.pass ? 'PASS' : 'MISS';
    console.log(
      ` [${status}] ${pad(chk.label, 30)} actual=${pad(chk.actual + chk.unit, 8, 'right')}  target=${band}`
    );
  }
  console.log(` Overall: ${report.allTargetsHit ? 'ALL TARGET BANDS HIT!' : 'TUNING NEEDED'}\n`);
}

// ============================================================================
// 8. CLI ENTRYPOINT
// ============================================================================

const args = process.argv.slice(2);
let profileArg = 'tuned';
let jsonMode = false;
let runsPerCell = 35;

for (const a of args) {
  if (a.startsWith('--profile=')) profileArg = a.split('=')[1];
  else if (a === '--json') jsonMode = true;
  else if (a.startsWith('--runs=')) runsPerCell = Math.max(5, Number.parseInt(a.split('=')[1], 10) || 35);
}

if (profileArg === 'compare') {
  const baseline = runProfileSuite('baseline', runsPerCell);
  const tuned = runProfileSuite('tuned', runsPerCell);
  if (jsonMode) {
    console.log(JSON.stringify({ baseline, tuned }, null, 2));
  } else {
    printSuiteReport(baseline);
    printSuiteReport(tuned);
  }
} else {
  const report = runProfileSuite(profileArg, runsPerCell);
  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printSuiteReport(report);
  }
}
