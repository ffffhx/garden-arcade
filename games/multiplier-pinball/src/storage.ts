import { WORKSHOP_UPGRADES, getWorkshopCost } from './cards';
import type { LeaderboardEntry, MetaUpgrades, SaveProfile } from './types';

const STORAGE_KEY = 'multiplier_pinball.profile.v1';

export function createDefaultProfile(): SaveProfile {
  return {
    version: 1,
    bankCash: 0,
    upgrades: {
      startBalls: 0,
      baseDamage: 0,
      splitCap: 0,
      startGadget: 0
    },
    bestScore: 0,
    bestWave: 0,
    bestMaxBalls: 0,
    dailyBest: {},
    history: [],
    muted: false,
    totalRuns: 0
  };
}

export function loadProfile(): SaveProfile {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultProfile();
    const parsed = JSON.parse(raw) as Partial<SaveProfile>;
    const def = createDefaultProfile();
    return {
      ...def,
      ...parsed,
      upgrades: {
        ...def.upgrades,
        ...(parsed.upgrades || {})
      },
      dailyBest: parsed.dailyBest || {},
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 15) : []
    };
  } catch {
    return createDefaultProfile();
  }
}

export function saveProfile(profile: SaveProfile): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore private browsing quota errors
  }
}

export function buyWorkshopUpgrade(
  profile: SaveProfile,
  key: keyof MetaUpgrades
): { ok: boolean; cost: number; profile: SaveProfile } {
  const def = WORKSHOP_UPGRADES.find((u) => u.key === key);
  if (!def) return { ok: false, cost: 0, profile };
  const lv = profile.upgrades[key];
  const cost = getWorkshopCost(def, lv);
  if (lv >= def.maxLevel || profile.bankCash < cost) {
    return { ok: false, cost, profile };
  }
  const next: SaveProfile = {
    ...profile,
    bankCash: profile.bankCash - cost,
    upgrades: {
      ...profile.upgrades,
      [key]: lv + 1
    }
  };
  saveProfile(next);
  return { ok: true, cost, profile: next };
}

export function buildShareCode(params: {
  seed: string;
  wave: number;
  score: number;
  maxBalls: number;
}): string {
  const cleanSeed = params.seed.replace(/[^A-Z0-9-]/gi, '').toUpperCase().slice(0, 16);
  return `MP|${cleanSeed}|W${params.wave}|S${Math.floor(params.score)}|B${Math.floor(params.maxBalls)}`;
}

export function parseShareCode(raw: string): {
  valid: boolean;
  seed?: string;
  wave?: number;
  score?: number;
  maxBalls?: number;
} {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return { valid: false };
  // Accept full share code: MP|DAILY-20261214|W12|S45200|B210
  const m = /^MP\|([A-Z0-9-]+)\|W(\d+)\|S(\d+)\|B(\d+)$/.exec(trimmed);
  if (m) {
    return {
      valid: true,
      seed: m[1],
      wave: Number(m[2]),
      score: Number(m[3]),
      maxBalls: Number(m[4])
    };
  }
  // Also accept plain seed string like DAILY-20261214 or RUN-ABC123
  if (/^[A-Z0-9-]{4,20}$/.test(trimmed)) {
    return { valid: true, seed: trimmed };
  }
  return { valid: false };
}

export function recordRunResult(
  profile: SaveProfile,
  run: {
    score: number;
    wave: number;
    maxBalls: number;
    cash: number;
    mode: 'standard' | 'daily';
    seed: string;
  }
): { profile: SaveProfile; isNewBest: boolean; code: string } {
  const code = buildShareCode({
    seed: run.seed,
    wave: run.wave,
    score: run.score,
    maxBalls: run.maxBalls
  });
  const isNewBest = run.score > profile.bestScore;
  const entry: LeaderboardEntry = {
    score: Math.floor(run.score),
    wave: run.wave,
    maxBalls: run.maxBalls,
    cash: Math.floor(run.cash),
    mode: run.mode,
    seed: run.seed,
    date: new Date().toISOString().slice(0, 10),
    code
  };

  const dailyBest = { ...profile.dailyBest };
  if (run.mode === 'daily') {
    const prev = dailyBest[run.seed];
    if (!prev || entry.score > prev.score) {
      dailyBest[run.seed] = {
        score: entry.score,
        wave: entry.wave,
        maxBalls: entry.maxBalls,
        code
      };
    }
  }

  const history = [entry, ...profile.history]
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);

  const next: SaveProfile = {
    ...profile,
    bankCash: profile.bankCash + Math.floor(run.cash),
    bestScore: Math.max(profile.bestScore, entry.score),
    bestWave: Math.max(profile.bestWave, entry.wave),
    bestMaxBalls: Math.max(profile.bestMaxBalls, entry.maxBalls),
    dailyBest,
    history,
    totalRuns: profile.totalRuns + 1
  };
  saveProfile(next);
  return { profile: next, isNewBest, code };
}
