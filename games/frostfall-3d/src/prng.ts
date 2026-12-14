/**
 * Deterministic PRNG & Daily Blizzard Seed generator for Frostfall: Last Shelter 3D (v5.0).
 * Pure TypeScript with zero browser/Three.js dependencies so browser simulation and Node
 * Monte Carlo balance scripts share identical deterministic math.
 */

import type { DailySeedInfo } from './types';

/** FNV-1a 32-bit string hash -> unsigned 32-bit seed */
export function hashStringToSeed(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface StatefulPrng {
  next: () => number;
  getState: () => number;
  setState: (state: number) => void;
}

/** Fast, high-quality stateful Mulberry32 deterministic PRNG supporting checkpoint serialization */
export function createStatefulMulberry32(seed: number): StatefulPrng {
  let a = seed >>> 0;
  return {
    next: () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    getState: () => a >>> 0,
    setState: (state: number) => {
      a = (Number.isFinite(state) ? state : 0) >>> 0;
    },
  };
}

/** Fast, high-quality Mulberry32 deterministic PRNG returning floats in [0, 1) */
export function createMulberry32(seed: number): () => number {
  return createStatefulMulberry32(seed).next;
}

/** Format local date as YYYY-MM-DD */
export function getTodayDateString(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const DAILY_TAGLINES = [
  '高架富煤寒潮日',
  '极夜静风深冻日',
  '冰震频发狂风日',
  '狼群围猎白毛风',
  '地铁军粮丰收日',
  '雷达晴窗破晓日',
] as const;

const FEATURED_LANDMARKS = ['overpass', 'metro', 'radar_station'] as const;

/** Deterministically derive Daily Blizzard Seed modifiers from a YYYY-MM-DD date string */
export function computeDailySeedInfo(dateStr: string = getTodayDateString()): DailySeedInfo {
  const seedNumber = hashStringToSeed(`frostfall-3d-v5:${dateStr}`);
  const rng = createMulberry32(seedNumber);

  const hex = ((seedNumber ^ 0xa5f12c3d) >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(0, 4);
  const mmdd = dateStr.replace(/-/g, '').slice(4, 8) || '0101';
  const code = `BLZ-${mmdd}-${hex}`;

  const tagline = DAILY_TAGLINES[Math.floor(rng() * DAILY_TAGLINES.length)];
  const featuredLandmark = FEATURED_LANDMARKS[Math.floor(rng() * FEATURED_LANDMARKS.length)];

  // Deterministic bounded daily perturbations: fair yet distinctly recognizable each day
  const tempOffsetC = Math.round((-5.5 + rng() * 8.0) * 10) / 10; // -5.5°C .. +2.5°C
  const landmarkYieldMult = Math.round((0.92 + rng() * 0.30) * 100) / 100; // 0.92x .. 1.22x
  const wolfAggressionMult = Math.round((0.88 + rng() * 0.34) * 100) / 100; // 0.88x .. 1.22x
  const icequakeOffsetHours = Math.round(-3 + rng() * 6); // -3h .. +3h
  const airdropHourShift = Math.round(-2.5 + rng() * 5); // -2.5h .. +2.5h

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
