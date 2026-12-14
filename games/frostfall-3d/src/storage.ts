import type {
  AchievementId,
  CheckpointMeta,
  DailyCheckInDay,
  DifficultyMode,
  Frostfall3DStats,
  FrostfallCheckpointV1,
  ModeBestRecord,
  ModeBestsMap,
  MutatorId,
  MutatorMasteryRecord,
  MutatorStatsMap,
  RunMetrics,
} from './types';
import {
  ACHIEVEMENT_DEFS,
  CHECKPOINT_SPEC,
  DAILY_CALENDAR_STRIP_DAYS,
  DAILY_WIN_HISTORY_MAX_DAYS,
  DIFFICULTY_ORDER,
  HUD_SETTINGS_STORAGE_KEY,
  MUTATOR_ORDER,
  computeMutatorScoreMult,
  isFullMutatorCombo,
} from './config';
import { getTodayDateString } from './prng';

export const GARDEN_STATS_KEY = 'garden_games_stats_v1';
export const GAME_KEY = 'frostfall-3d';
export const CHECKPOINT_STORAGE_KEY = CHECKPOINT_SPEC.storageKey;
export const CHECKPOINT_VERSION = CHECKPOINT_SPEC.version;

const VALID_DIFFICULTIES = new Set<DifficultyMode>(['normal', 'extreme', 'endless', 'daily']);

const VALID_ACHIEVEMENTS = new Set<string>(ACHIEVEMENT_DEFS.map((a) => a.id));
const VALID_MUTATORS = new Set<string>(MUTATOR_ORDER);

export function sanitizeMutators(input: unknown): MutatorId[] {
  if (!Array.isArray(input)) return [];
  const present = new Set<MutatorId>();
  for (const item of input) {
    if (typeof item === 'string' && VALID_MUTATORS.has(item)) {
      present.add(item as MutatorId);
    }
  }
  return MUTATOR_ORDER.filter((id) => present.has(id));
}

function sanitizeAchievements(input: unknown): AchievementId[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<AchievementId>();
  for (const item of input) {
    if (typeof item === 'string' && VALID_ACHIEVEMENTS.has(item)) {
      seen.add(item as AchievementId);
    }
  }
  return Array.from(seen);
}

function createEmptyMutatorRecord(): MutatorMasteryRecord {
  return {
    bestHours: 0,
    bestScore: 0,
    clears: 0,
    plays: 0,
  };
}

export function createDefaultMutatorStats(): MutatorStatsMap {
  return {
    whiteout_marathon: createEmptyMutatorRecord(),
    wolfpack_frenzy: createEmptyMutatorRecord(),
    resource_drought: createEmptyMutatorRecord(),
  };
}

export function sanitizeMutatorStats(input: unknown): MutatorStatsMap {
  const result = createDefaultMutatorStats();
  if (!input || typeof input !== 'object') return result;
  const raw = input as Partial<Record<MutatorId, Partial<MutatorMasteryRecord>>>;
  for (const id of MUTATOR_ORDER) {
    const rec = raw[id];
    if (!rec || typeof rec !== 'object') continue;
    result[id] = {
      bestHours: Math.max(0, Math.min(999, Number(rec.bestHours) || 0)),
      bestScore: Math.max(0, Math.round(Number(rec.bestScore) || 0)),
      clears: Math.max(0, Math.floor(Number(rec.clears) || 0)),
      plays: Math.max(0, Math.floor(Number(rec.plays) || 0)),
    };
  }
  return result;
}

function createEmptyModeBestRecord(): ModeBestRecord {
  return {
    bestHours: 0,
    bestScore: 0,
    victories: 0,
    plays: 0,
  };
}

export function createDefaultModeBests(): ModeBestsMap {
  return {
    normal: createEmptyModeBestRecord(),
    extreme: createEmptyModeBestRecord(),
    endless: createEmptyModeBestRecord(),
    daily: createEmptyModeBestRecord(),
  };
}

export function sanitizeModeBests(input: unknown): ModeBestsMap {
  const result = createDefaultModeBests();
  if (!input || typeof input !== 'object') return result;
  const raw = input as Partial<Record<DifficultyMode, Partial<ModeBestRecord>>>;
  for (const mode of DIFFICULTY_ORDER) {
    const rec = raw[mode];
    if (!rec || typeof rec !== 'object') continue;
    result[mode] = {
      bestHours: Math.max(0, Math.min(999, Number(rec.bestHours) || 0)),
      bestScore: Math.max(0, Math.round(Number(rec.bestScore) || 0)),
      victories: Math.max(0, Math.floor(Number(rec.victories) || 0)),
      plays: Math.max(0, Math.floor(Number(rec.plays) || 0)),
    };
  }
  return result;
}

function parseIsoCalendarDayUtcMs(dateStr: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

export function isConsecutiveCalendarDay(prevDateStr: string, nextDateStr: string): boolean {
  const prevMs = parseIsoCalendarDayUtcMs(prevDateStr);
  const nextMs = parseIsoCalendarDayUtcMs(nextDateStr);
  if (prevMs === null || nextMs === null) return false;
  const DAY_MS = 24 * 60 * 60 * 1000;
  return nextMs - prevMs === DAY_MS;
}

const WEEKDAY_LABELS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export function sanitizeDailyWinHistory(
  input: unknown,
  fallbackLastWinDate?: string
): string[] {
  const unique = new Set<string>();
  if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (parseIsoCalendarDayUtcMs(trimmed) !== null) {
        unique.add(trimmed);
      }
    }
  }
  if (typeof fallbackLastWinDate === 'string') {
    const trimmedFallback = fallbackLastWinDate.trim();
    if (parseIsoCalendarDayUtcMs(trimmedFallback) !== null) {
      unique.add(trimmedFallback);
    }
  }
  const sorted = Array.from(unique).sort();
  if (sorted.length > DAILY_WIN_HISTORY_MAX_DAYS) {
    return sorted.slice(sorted.length - DAILY_WIN_HISTORY_MAX_DAYS);
  }
  return sorted;
}

export function getRecentDailyCheckInDays(
  history: readonly string[],
  anchorDateStr?: string,
  count: number = DAILY_CALENDAR_STRIP_DAYS
): DailyCheckInDay[] {
  const todayStr =
    typeof anchorDateStr === 'string' && parseIsoCalendarDayUtcMs(anchorDateStr) !== null
      ? anchorDateStr.trim()
      : getTodayDateString();
  const anchorMs = parseIsoCalendarDayUtcMs(todayStr) ?? Date.UTC(2026, 11, 14);
  const DAY_MS = 24 * 60 * 60 * 1000;
  const checkedSet = new Set(sanitizeDailyWinHistory(history));
  const safeCount = Math.max(1, Math.min(DAILY_WIN_HISTORY_MAX_DAYS, Math.floor(count)));
  const days: DailyCheckInDay[] = [];
  for (let offset = safeCount - 1; offset >= 0; offset -= 1) {
    const dt = new Date(anchorMs - offset * DAY_MS);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    const dateStr = `${y}-${m}-${d}`;
    days.push({
      dateStr,
      shortDate: `${m}-${d}`,
      weekdayLabel: WEEKDAY_LABELS_ZH[dt.getUTCDay()] ?? '周一',
      checked: checkedSet.has(dateStr),
      isToday: offset === 0,
    });
  }
  return days;
}

const DEFAULT_STATS: Frostfall3DStats = {
  bestHours: 0,
  bestScore: 0,
  victories: 0,
  plays: 0,
  bestSurvivorsAlive: 0,
  bestEndlessHours: 0,
  extremeVictories: 0,
  dailySeedBest: 0,
  dailySeedDate: '',
  dailyBadges: 0,
  dailyStreak: 0,
  bestDailyStreak: 0,
  lastDailyWinDate: '',
  dailyWinHistory: [],
  modeBests: createDefaultModeBests(),
  bestMutatorMult: 1,
  bestMutatorScore: 0,
  fullMutatorVictories: 0,
  mutatorStats: createDefaultMutatorStats(),
  achievements: [],
  updatedAt: '',
};

function getStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore restricted contexts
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

export function loadFrostfallStats(): Frostfall3DStats {
  const root = loadGardenRoot();
  const entry = root[GAME_KEY];
  if (!entry || typeof entry !== 'object') {
    return {
      ...DEFAULT_STATS,
      dailyWinHistory: [],
      modeBests: createDefaultModeBests(),
      mutatorStats: createDefaultMutatorStats(),
      achievements: [],
    };
  }
  const obj = entry as Partial<Frostfall3DStats>;
  const dailyStreak = Math.max(0, Math.floor(Number(obj.dailyStreak) || 0));
  const bestDailyStreak = Math.max(dailyStreak, Math.floor(Number(obj.bestDailyStreak) || 0));
  const lastDailyWinDate =
    typeof obj.lastDailyWinDate === 'string' && parseIsoCalendarDayUtcMs(obj.lastDailyWinDate) !== null
      ? obj.lastDailyWinDate.trim()
      : '';
  const dailyWinHistory = sanitizeDailyWinHistory(obj.dailyWinHistory, lastDailyWinDate);
  return {
    bestHours: Math.max(0, Math.min(999, Number(obj.bestHours) || 0)),
    bestScore: Math.max(0, Number(obj.bestScore) || 0),
    victories: Math.max(0, Number(obj.victories) || 0),
    plays: Math.max(0, Number(obj.plays) || 0),
    bestSurvivorsAlive: Math.max(0, Math.min(4, Number(obj.bestSurvivorsAlive) || 0)),
    bestEndlessHours: Math.max(0, Math.min(999, Number(obj.bestEndlessHours) || 0)),
    extremeVictories: Math.max(0, Number(obj.extremeVictories) || 0),
    dailySeedBest: Math.max(0, Number(obj.dailySeedBest) || 0),
    dailySeedDate: typeof obj.dailySeedDate === 'string' ? obj.dailySeedDate : '',
    dailyBadges: Math.max(0, Number(obj.dailyBadges) || 0),
    dailyStreak,
    bestDailyStreak,
    lastDailyWinDate,
    dailyWinHistory,
    modeBests: sanitizeModeBests(obj.modeBests),
    bestMutatorMult: Math.max(1, Math.min(3, Number(obj.bestMutatorMult) || 1)),
    bestMutatorScore: Math.max(0, Number(obj.bestMutatorScore) || 0),
    fullMutatorVictories: Math.max(0, Math.floor(Number(obj.fullMutatorVictories) || 0)),
    mutatorStats: sanitizeMutatorStats(obj.mutatorStats),
    achievements: sanitizeAchievements(obj.achievements),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
  };
}

export function saveUnlockedAchievements(ids: AchievementId[]): Frostfall3DStats {
  const prev = loadFrostfallStats();
  const merged = sanitizeAchievements([...prev.achievements, ...ids]);
  if (merged.length === prev.achievements.length) {
    return prev;
  }
  const next: Frostfall3DStats = {
    ...prev,
    achievements: merged,
    updatedAt: new Date().toISOString(),
  };
  const storage = getStorage();
  if (storage) {
    try {
      const root = loadGardenRoot();
      root[GAME_KEY] = next;
      storage.setItem(GARDEN_STATS_KEY, JSON.stringify(root));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function recordFrostfallRun(metrics: RunMetrics, won: boolean): Frostfall3DStats {
  const prev = loadFrostfallStats();
  const hoursRounded = Number(metrics.hoursSurvived.toFixed(1));
  const scoreRounded = Math.round(metrics.score);
  const isEndlessRun = metrics.difficulty === 'endless' || metrics.hoursSurvived > 72.05;
  const isExtremeWin = won && metrics.difficulty === 'extreme';
  const isDailyRun = metrics.difficulty === 'daily' && Boolean(metrics.dailySeedDate);

  let nextDailyBest = prev.dailySeedBest;
  let nextDailyDate = prev.dailySeedDate;
  if (isDailyRun && metrics.dailySeedDate) {
    if (metrics.dailySeedDate !== prev.dailySeedDate) {
      nextDailyDate = metrics.dailySeedDate;
      nextDailyBest = scoreRounded;
    } else {
      nextDailyBest = Math.max(prev.dailySeedBest, scoreRounded);
    }
  }

  let nextDailyStreak = prev.dailyStreak;
  let nextBestDailyStreak = prev.bestDailyStreak;
  let nextLastDailyWinDate = prev.lastDailyWinDate;
  let nextDailyWinHistory = sanitizeDailyWinHistory(prev.dailyWinHistory, prev.lastDailyWinDate);
  if (isDailyRun && won && metrics.dailySeedDate) {
    const winDate = metrics.dailySeedDate.trim();
    if (parseIsoCalendarDayUtcMs(winDate) !== null) {
      if (prev.lastDailyWinDate === winDate) {
        // Same-day repeat victory: keep current streak (>= 1) without double-counting
        nextDailyStreak = Math.max(1, prev.dailyStreak);
      } else if (isConsecutiveCalendarDay(prev.lastDailyWinDate, winDate)) {
        nextDailyStreak = Math.max(1, prev.dailyStreak) + 1;
      } else {
        // First daily win or broken streak resets to 1
        nextDailyStreak = 1;
      }
      nextBestDailyStreak = Math.max(prev.bestDailyStreak, nextDailyStreak);
      nextLastDailyWinDate = winDate;
      nextDailyWinHistory = sanitizeDailyWinHistory([...nextDailyWinHistory, winDate]);
    }
  }

  const diffMode: DifficultyMode = VALID_DIFFICULTIES.has(metrics.difficulty)
    ? metrics.difficulty
    : 'normal';
  const nextModeBests = sanitizeModeBests(prev.modeBests);
  const prevModeRec = nextModeBests[diffMode];
  nextModeBests[diffMode] = {
    bestHours: Math.max(prevModeRec.bestHours, hoursRounded),
    bestScore: Math.max(prevModeRec.bestScore, scoreRounded),
    victories: prevModeRec.victories + (won ? 1 : 0),
    plays: prevModeRec.plays + 1,
  };

  const mutators = sanitizeMutators(metrics.mutators);
  const mutatorMult =
    mutators.length > 0
      ? Math.max(1, Number(metrics.mutatorScoreMult) || computeMutatorScoreMult(mutators))
      : 1;
  const hasMutators = mutators.length > 0 && mutatorMult > 1;
  const isFullMutatorWin = won && isFullMutatorCombo(mutators);
  const nextMutatorStats = sanitizeMutatorStats(prev.mutatorStats);
  for (const id of mutators) {
    const rec = nextMutatorStats[id];
    nextMutatorStats[id] = {
      bestHours: Math.max(rec.bestHours, hoursRounded),
      bestScore: Math.max(rec.bestScore, scoreRounded),
      clears: rec.clears + (won ? 1 : 0),
      plays: rec.plays + 1,
    };
  }

  const next: Frostfall3DStats = {
    bestHours: Math.max(prev.bestHours, hoursRounded),
    bestScore: Math.max(prev.bestScore, scoreRounded),
    victories: prev.victories + (won ? 1 : 0),
    plays: prev.plays + 1,
    bestSurvivorsAlive: Math.max(prev.bestSurvivorsAlive, metrics.survivorsAlive),
    bestEndlessHours: isEndlessRun
      ? Math.max(prev.bestEndlessHours, hoursRounded)
      : prev.bestEndlessHours,
    extremeVictories: prev.extremeVictories + (isExtremeWin ? 1 : 0),
    dailySeedBest: nextDailyBest,
    dailySeedDate: nextDailyDate,
    dailyBadges: prev.dailyBadges + (isDailyRun && won ? 1 : 0),
    dailyStreak: nextDailyStreak,
    bestDailyStreak: nextBestDailyStreak,
    lastDailyWinDate: nextLastDailyWinDate,
    dailyWinHistory: nextDailyWinHistory,
    modeBests: nextModeBests,
    bestMutatorMult: hasMutators
      ? Math.max(prev.bestMutatorMult, Math.round(mutatorMult * 100) / 100)
      : prev.bestMutatorMult,
    bestMutatorScore: hasMutators
      ? Math.max(prev.bestMutatorScore, scoreRounded)
      : prev.bestMutatorScore,
    fullMutatorVictories: prev.fullMutatorVictories + (isFullMutatorWin ? 1 : 0),
    mutatorStats: nextMutatorStats,
    achievements: prev.achievements,
    updatedAt: new Date().toISOString(),
  };

  const storage = getStorage();
  if (storage) {
    try {
      const root = loadGardenRoot();
      root[GAME_KEY] = next;
      storage.setItem(GARDEN_STATS_KEY, JSON.stringify(root));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

function isValidCheckpointV1(raw: unknown): raw is FrostfallCheckpointV1 {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<FrostfallCheckpointV1>;
  if (obj.version !== CHECKPOINT_VERSION) return false;
  if (typeof obj.savedAt !== 'string' || !obj.savedAt) return false;
  if (!obj.meta || typeof obj.meta !== 'object') return false;
  if (!VALID_DIFFICULTIES.has(obj.meta.difficulty as DifficultyMode)) return false;
  if (typeof obj.meta.hours !== 'number' || !Number.isFinite(obj.meta.hours) || obj.meta.hours < 0) {
    return false;
  }
  if (typeof obj.runSeed !== 'number' || !Number.isFinite(obj.runSeed)) return false;
  if (typeof obj.prngState !== 'number' || !Number.isFinite(obj.prngState)) return false;
  const st = obj.state;
  if (!st || typeof st !== 'object') return false;
  if (st.mode !== 'playing') return false;
  if (!VALID_DIFFICULTIES.has(st.difficulty)) return false;
  if (!st.weather || typeof st.weather.hours !== 'number' || !Number.isFinite(st.weather.hours)) {
    return false;
  }
  if (!st.player || !st.furnace || !st.stockpile || !st.facilities) return false;
  if (
    !Array.isArray(st.survivors) ||
    !Array.isArray(st.nodes) ||
    !Array.isArray(st.windows) ||
    !Array.isArray(st.braziers)
  ) {
    return false;
  }
  if (!obj.internals || typeof obj.internals !== 'object') return false;
  return true;
}

export function clearCheckpoint(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(CHECKPOINT_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export function saveCheckpoint(cp: FrostfallCheckpointV1): boolean {
  const storage = getStorage();
  if (!storage) return false;
  if (!isValidCheckpointV1(cp)) return false;
  try {
    storage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(cp));
    return true;
  } catch {
    // Ignore storage quota or serialization errors
    return false;
  }
}

export function loadCheckpoint(): FrostfallCheckpointV1 | null {
  const storage = getStorage();
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(CHECKPOINT_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isValidCheckpointV1(parsed)) {
      clearCheckpoint();
      return null;
    }
    // Backward-compatible v9 -> v10 migration for optional challenge mutators
    const rawMutators = parsed.state.mutators ?? parsed.meta.mutators ?? [];
    const mutators = sanitizeMutators(rawMutators);
    const mutatorScoreMult = computeMutatorScoreMult(mutators);
    parsed.state.mutators = mutators;
    parsed.state.mutatorScoreMult = mutatorScoreMult;
    if (parsed.state.metrics) {
      parsed.state.metrics.mutators = mutators;
      parsed.state.metrics.mutatorScoreMult = mutatorScoreMult;
    }
    parsed.meta.mutators = mutators;
    parsed.meta.mutatorScoreMult = mutatorScoreMult;
    return parsed;
  } catch {
    clearCheckpoint();
    return null;
  }
}

export function getCheckpointMeta(): CheckpointMeta | null {
  const cp = loadCheckpoint();
  return cp ? { ...cp.meta } : null;
}

export function loadReducedMotionPref(): boolean {
  const storage = getStorage();
  if (storage) {
    try {
      const raw = storage.getItem(HUD_SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { reducedMotion?: unknown };
        if (typeof parsed?.reducedMotion === 'boolean') {
          return parsed.reducedMotion;
        }
      }
    } catch {
      // Ignore corrupt settings JSON
    }
  }
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
  } catch {
    // Ignore matchMedia errors
  }
  return false;
}

export function saveReducedMotionPref(reducedMotion: boolean): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    let existing: Record<string, unknown> = {};
    const raw = storage.getItem(HUD_SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        existing = parsed as Record<string, unknown>;
      }
    }
    existing.reducedMotion = Boolean(reducedMotion);
    storage.setItem(HUD_SETTINGS_STORAGE_KEY, JSON.stringify(existing));
  } catch {
    // Ignore storage write errors
  }
}
