import { SliceGreedStats } from './types';

export const GARDEN_STATS_KEY = 'garden_games_stats_v1';
export const GAME_STATS_FIELD = 'slice-greed';

const DEFAULT_STATS: SliceGreedStats = {
  bestScore: 0,
  bestLevel: 0,
  maxCombo: 0,
  goldenSlices: 0,
  totalPlays: 0,
  updatedAt: 0,
};

function readAllGardenStats(): Record<string, unknown> {
  try {
    const raw = window.localStorage.getItem(GARDEN_STATS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function loadStats(): SliceGreedStats {
  const all = readAllGardenStats();
  const entry = all[GAME_STATS_FIELD];
  if (!entry || typeof entry !== 'object') {
    return { ...DEFAULT_STATS };
  }
  const obj = entry as Partial<SliceGreedStats>;
  return {
    bestScore: typeof obj.bestScore === 'number' && Number.isFinite(obj.bestScore) ? obj.bestScore : 0,
    bestLevel: typeof obj.bestLevel === 'number' && Number.isFinite(obj.bestLevel) ? obj.bestLevel : 0,
    maxCombo: typeof obj.maxCombo === 'number' && Number.isFinite(obj.maxCombo) ? obj.maxCombo : 0,
    goldenSlices:
      typeof obj.goldenSlices === 'number' && Number.isFinite(obj.goldenSlices) ? obj.goldenSlices : 0,
    totalPlays:
      typeof obj.totalPlays === 'number' && Number.isFinite(obj.totalPlays) ? obj.totalPlays : 0,
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0,
  };
}

export function saveStats(partial: {
  score?: number;
  clearedLevel?: number;
  combo?: number;
  goldenSlicesDelta?: number;
  incrementPlays?: boolean;
}): SliceGreedStats {
  const current = loadStats();
  const next: SliceGreedStats = {
    bestScore: Math.max(current.bestScore, Math.floor(partial.score ?? 0)),
    bestLevel: Math.max(current.bestLevel, Math.floor(partial.clearedLevel ?? 0)),
    maxCombo: Math.max(current.maxCombo, Math.floor(partial.combo ?? 0)),
    goldenSlices: current.goldenSlices + Math.max(0, Math.floor(partial.goldenSlicesDelta ?? 0)),
    totalPlays: current.totalPlays + (partial.incrementPlays ? 1 : 0),
    updatedAt: Date.now(),
  };

  try {
    const all = readAllGardenStats();
    all[GAME_STATS_FIELD] = next;
    window.localStorage.setItem(GARDEN_STATS_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota or private-mode errors safely
  }

  return next;
}
