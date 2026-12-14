import { ACHIEVEMENT_DEFS } from '../config';
import { loadFrostfallStats, saveUnlockedAchievements } from '../storage';
import type { AchievementDef, AchievementId, GameStateSnapshot } from '../types';

const DEF_BY_ID = new Map<AchievementId, AchievementDef>(
  ACHIEVEMENT_DEFS.map((def) => [def.id, def])
);

function isAchievementSatisfied(id: AchievementId, state: GameStateSnapshot): boolean {
  switch (id) {
    case 'first_flame':
      return state.metrics.stokedCount >= 1;
    case 'steam_fortress':
      return (
        state.facilities.furnace >= 4 &&
        state.facilities.walls >= 4 &&
        state.facilities.beds >= 4
      );
    case 'snow_savior':
      return state.survivors.length >= 4 && state.survivors.every((s) => s.alive);
    case 'heat_network':
      return (
        state.braziers.length >= 4 &&
        state.braziers.every((b) => b.built && b.fuel > 0)
      );
    case 'steam_sled':
      return Boolean(state.facilities.sled);
    case 'lone_radar':
      return state.radarStation.calibratedCount >= 1;
    case 'signal_sky':
      return Boolean(state.flare.launched);
    case 'hardcore_icebreaker':
      return state.mode === 'victory' && state.difficulty === 'extreme';
    case 'century_watch':
      return state.weather.hours >= 100;
    case 'flawless_rescue':
      return (
        state.mode === 'victory' &&
        !state.metrics.hadSurvivorInjury &&
        state.survivors.length > 0 &&
        state.survivors.every((s) => s.alive)
      );
    case 'daily_champion':
      return state.mode === 'victory' && state.difficulty === 'daily';
    case 'icequake_survivor':
      return (
        state.metrics.icequakesSurvived >= 1 &&
        state.survivors.length > 0 &&
        state.survivors.every((s) => s.alive)
      );
  }
}

export class AchievementManager {
  private unlocked = new Set<AchievementId>();

  constructor() {
    this.reloadFromStorage();
  }

  public reloadFromStorage(): void {
    const stats = loadFrostfallStats();
    this.unlocked = new Set<AchievementId>(stats.achievements);
  }

  public getUnlockedIds(): AchievementId[] {
    return ACHIEVEMENT_DEFS.filter((def) => this.unlocked.has(def.id)).map((def) => def.id);
  }

  public isUnlocked(id: AchievementId): boolean {
    return this.unlocked.has(id);
  }

  public getAllWithStatus(): Array<AchievementDef & { unlocked: boolean }> {
    return ACHIEVEMENT_DEFS.map((def) => ({
      ...def,
      unlocked: this.unlocked.has(def.id),
    }));
  }

  public getUnlockedCount(): number {
    return this.unlocked.size;
  }

  public evaluate(state: GameStateSnapshot): AchievementDef[] {
    if (state.mode === 'title') {
      return [];
    }

    const newlyUnlocked: AchievementDef[] = [];
    for (const def of ACHIEVEMENT_DEFS) {
      if (this.unlocked.has(def.id)) continue;
      if (isAchievementSatisfied(def.id, state)) {
        this.unlocked.add(def.id);
        newlyUnlocked.push(def);
      }
    }

    if (newlyUnlocked.length > 0) {
      saveUnlockedAchievements(newlyUnlocked.map((def) => def.id));
    }

    return newlyUnlocked;
  }

  public unlockForQA(id: AchievementId, forceToast = true): AchievementDef | null {
    const def = DEF_BY_ID.get(id);
    if (!def) return null;

    const alreadyUnlocked = this.unlocked.has(id);
    if (!alreadyUnlocked) {
      this.unlocked.add(id);
      saveUnlockedAchievements([id]);
      return def;
    }

    return forceToast ? def : null;
  }
}
