import type { MagnetRushStats, RunMetrics } from './types';

export const GARDEN_STATS_KEY = 'garden_games_stats_v1';
export const GAME_KEY = 'magnet-rush-3d';

const DEFAULT_STATS: MagnetRushStats = {
  highestLevel: 1,
  clearedLevel: 0,
  bestScore: 0,
  maxSquad: 10,
  plays: 0,
  updatedAt: '',
};

function getStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore restricted storage contexts
  }
  return null;
}

export function loadGardenRoot(): Record<string, unknown> {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(GARDEN_STATS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function loadMagnetStats(): MagnetRushStats {
  const root = loadGardenRoot();
  const entry = root[GAME_KEY];
  if (!entry || typeof entry !== 'object') {
    return { ...DEFAULT_STATS };
  }
  const obj = entry as Partial<MagnetRushStats>;
  return {
    highestLevel: Math.max(1, Math.min(10, Number(obj.highestLevel) || 1)),
    clearedLevel: Math.max(0, Math.min(10, Number(obj.clearedLevel) || 0)),
    bestScore: Math.max(0, Number(obj.bestScore) || 0),
    maxSquad: Math.max(10, Number(obj.maxSquad) || 10),
    plays: Math.max(0, Number(obj.plays) || 0),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
  };
}

export function recordRunStats(metrics: RunMetrics, won: boolean): MagnetRushStats {
  const prev = loadMagnetStats();
  const nextCleared = won ? Math.max(prev.clearedLevel, metrics.level) : prev.clearedLevel;
  const nextHighest = Math.min(10, Math.max(prev.highestLevel, won ? Math.min(10, metrics.level + 1) : metrics.level));

  const next: MagnetRushStats = {
    highestLevel: nextHighest,
    clearedLevel: nextCleared,
    bestScore: Math.max(prev.bestScore, Math.round(metrics.score)),
    maxSquad: Math.max(prev.maxSquad, Math.round(metrics.peakSquad)),
    plays: prev.plays + 1,
    updatedAt: new Date().toISOString(),
  };

  const storage = getStorage();
  if (storage) {
    try {
      const root = loadGardenRoot();
      root[GAME_KEY] = next;
      storage.setItem(GARDEN_STATS_KEY, JSON.stringify(root));
    } catch {
      // Ignore quota errors
    }
  }
  return next;
}
