import './style.css';
import { SliceGreedEngine } from './engine';
import { CAMPAIGN_LEVELS, getLevelConfig } from './levels';
import { GamePhase, MAX_SHIELDS, SliceGreedStats } from './types';

function mustEl<T extends Element>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as unknown as T;
}

const canvas = mustEl<HTMLCanvasElement>('game-canvas');
const topHud = mustEl<HTMLElement>('top-hud');
const bottomBar = mustEl<HTMLElement>('bottom-bar');

const hudModeTag = mustEl<HTMLElement>('hud-mode-tag');
const hudLevelName = mustEl<HTMLElement>('hud-level-name');
const hudScore = mustEl<HTMLElement>('hud-score');
const hudShields = mustEl<HTMLElement>('hud-shields');
const hudCutPct = mustEl<HTMLElement>('hud-cut-pct');
const hudTargetPct = mustEl<HTMLElement>('hud-target-pct');
const hudProgressFill = mustEl<HTMLElement>('hud-progress-fill');
const hudTargetMarker = mustEl<HTMLElement>('hud-target-marker');
const hudCombo = mustEl<HTMLElement>('hud-combo');
const hudGoldenCount = mustEl<HTMLElement>('hud-golden-count');
const hudHazardStatus = mustEl<HTMLElement>('hud-hazard-status');
const chipGraze = mustEl<HTMLElement>('chip-graze');

const overlayTitle = mustEl<HTMLElement>('overlay-title');
const overlayClear = mustEl<HTMLElement>('overlay-clear');
const overlayGameOver = mustEl<HTMLElement>('overlay-gameover');

const statBestScore = mustEl<HTMLElement>('stat-best-score');
const statBestLevel = mustEl<HTMLElement>('stat-best-level');
const statMaxCombo = mustEl<HTMLElement>('stat-max-combo');

const clearTitle = mustEl<HTMLElement>('clear-title');
const clearSub = mustEl<HTMLElement>('clear-sub');
const clearCutPct = mustEl<HTMLElement>('clear-cut-pct');
const clearScore = mustEl<HTMLElement>('clear-score');
const clearGoldens = mustEl<HTMLElement>('clear-goldens');
const clearTotalScore = mustEl<HTMLElement>('clear-total-score');
const clearNextPreview = mustEl<HTMLElement>('clear-next-preview');
const btnNextLevel = mustEl<HTMLButtonElement>('btn-next-level');

const failReason = mustEl<HTMLElement>('fail-reason');
const failScore = mustEl<HTMLElement>('fail-score');
const failLevel = mustEl<HTMLElement>('fail-level');
const failCombo = mustEl<HTMLElement>('fail-combo');
const failBest = mustEl<HTMLElement>('fail-best');

const btnMute = mustEl<HTMLButtonElement>('btn-mute');
const muteWaves = mustEl<SVGPathElement>('mute-waves');
const btnHome = mustEl<HTMLButtonElement>('btn-home');
const btnStartCampaign = mustEl<HTMLButtonElement>('btn-start-campaign');
const btnStartEndless = mustEl<HTMLButtonElement>('btn-start-endless');
const btnClearHome = mustEl<HTMLButtonElement>('btn-clear-home');
const btnRetryLevel = mustEl<HTMLButtonElement>('btn-retry-level');
const btnFailHome = mustEl<HTMLButtonElement>('btn-fail-home');

const SHIELD_SVG =
  '<svg viewBox="0 0 24 24" width="14" height="15"><path d="M12 2L4 5v6.1c0 5.1 3.4 9.8 8 10.9 4.6-1.1 8-5.8 8-10.9V5l-8-3z"/></svg>';

function renderShields(count: number): void {
  let html = '';
  for (let i = 0; i < MAX_SHIELDS; i++) {
    const active = i < count;
    html += `<span class="shield-pip ${active ? 'active' : 'broken'}">${SHIELD_SVG}</span>`;
  }
  hudShields.innerHTML = html;
}

function updateStatsView(stats: SliceGreedStats): void {
  statBestScore.textContent = stats.bestScore.toLocaleString();
  statBestLevel.textContent = stats.bestLevel > 0 ? `${stats.bestLevel} 关` : '0';
  statMaxCombo.textContent = stats.maxCombo > 0 ? `×${stats.maxCombo}` : '0';
}

let engine: SliceGreedEngine;

function syncHud(): void {
  if (!engine) return;
  const cfg = engine.levelConfig;
  hudModeTag.textContent = engine.mode === 'endless' ? `∞${engine.level}` : `L${engine.level}`;
  hudLevelName.textContent = cfg.name;
  hudScore.textContent = engine.score.toLocaleString();
  renderShields(engine.shields);

  const cutDisplay = (engine.cutPct * 100).toFixed(1);
  const targetDisplay = Math.round(cfg.targetPct * 100);
  hudCutPct.textContent = `${cutDisplay}%`;
  hudTargetPct.textContent = `${targetDisplay}%`;
  hudProgressFill.style.width = `${Math.min(100, engine.cutPct * 100).toFixed(1)}%`;
  hudTargetMarker.style.left = `${targetDisplay}%`;

  hudCombo.textContent = engine.combo > 0 ? `×${engine.combo}` : '×1';
  hudGoldenCount.textContent = `${engine.goldenCountLevel} 次`;
  chipGraze.classList.toggle('hot', engine.goldenCountLevel > 0);
  hudHazardStatus.textContent = engine.getStatusLabel();
}

function syncPhase(phase: GamePhase): void {
  const showHud = phase !== 'title';
  topHud.classList.toggle('hidden', !showHud);
  bottomBar.classList.toggle('hidden', !showHud);

  overlayTitle.classList.toggle('hidden', phase !== 'title');
  overlayClear.classList.toggle('hidden', phase !== 'level_clear');
  overlayGameOver.classList.toggle('hidden', phase !== 'game_over');

  if (phase === 'level_clear') {
    const tag = engine.mode === 'endless' ? `无尽第 ${engine.level} 波` : `L${engine.level} · ${engine.levelConfig.name}`;
    clearTitle.textContent = `${tag} 达成！`;
    clearSub.textContent =
      engine.goldenCountLevel > 0
        ? `本关打出 ${engine.goldenCountLevel} 次擦球金刀暴击，手感拉满！`
        : '领地削减达标，下一关贴脸贪金刀冲击更高倍率！';
    clearCutPct.textContent = `${(engine.cutPct * 100).toFixed(1)}%`;
    clearScore.textContent = `+${engine.levelScore.toLocaleString()}`;
    clearGoldens.textContent = `${engine.goldenCountLevel} 次`;
    clearTotalScore.textContent = engine.score.toLocaleString();

    const isCampaignFinal = engine.mode === 'campaign' && engine.level >= CAMPAIGN_LEVELS.length;
    const nextCfg = isCampaignFinal
      ? getLevelConfig(1, true)
      : getLevelConfig(engine.level + 1, engine.mode === 'endless');

    btnNextLevel.textContent = isCampaignFinal ? '进入无尽贪刀模式' : '进入下一关';
    clearNextPreview.textContent = isCampaignFinal
      ? `🎉 已通关全部 12 关！下阶段进入无尽模式：${nextCfg.hint}`
      : `下一关预告 [${nextCfg.name}] · 目标 ${Math.round(nextCfg.targetPct * 100)}% · ${nextCfg.hint}`;
  } else if (phase === 'game_over') {
    failReason.textContent = engine.lastFailReason;
    failScore.textContent = engine.score.toLocaleString();
    failLevel.textContent =
      engine.mode === 'endless' ? `无尽 ${engine.level}` : `L${engine.level}`;
    failCombo.textContent = `×${Math.max(1, engine.maxRunCombo)}`;
    failBest.textContent = engine.stats.bestScore.toLocaleString();
  }
}

engine = new SliceGreedEngine(canvas, {
  onPhaseChange: syncPhase,
  onHudUpdate: syncHud,
  onStatsChange: updateStatsView,
});

updateStatsView(engine.stats);
syncPhase('title');

// Periodically refresh live tactical status text (gold vault / cryo countdown)
window.setInterval(() => {
  if (engine.phase === 'playing') {
    hudHazardStatus.textContent = engine.getStatusLabel();
  }
}, 200);

btnStartCampaign.addEventListener('click', () => engine.startNewGame('campaign', 1));
btnStartEndless.addEventListener('click', () => engine.startNewGame('endless', 1));
btnNextLevel.addEventListener('click', () => engine.nextLevel());
btnRetryLevel.addEventListener('click', () => engine.retryCurrentLevel());
btnHome.addEventListener('click', () => engine.returnToTitle());
btnClearHome.addEventListener('click', () => engine.returnToTitle());
btnFailHome.addEventListener('click', () => engine.returnToTitle());

btnMute.addEventListener('click', () => {
  const muted = engine.audio.toggleMute();
  btnMute.classList.toggle('muted', muted);
  muteWaves.style.display = muted ? 'none' : '';
});

// Expose read-only inspection & level selection bridge for automated QA
(window as unknown as Record<string, unknown>).__SLICE_GREED__ = {
  getState: () => engine.getDebugSnapshot(),
  loadLevel: (level: number, endless = false) => {
    engine.mode = endless ? 'endless' : 'campaign';
    engine.shields = MAX_SHIELDS;
    engine.loadLevel(level, false);
  },
};
