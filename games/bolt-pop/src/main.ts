import './styles.css';
import { SoundEngine } from './audio/soundEngine';
import { GameController, type BoltPopDebugApi } from './engine/gameController';
import { CAMPAIGN_LEVELS } from './levels/levels';
import { GameRenderer } from './render/renderer';
import type { GamePhase, GameSnapshot, PowerupType } from './types';

declare global {
  interface Window {
    __BOLT_POP__?: BoltPopDebugApi & {
      screenToLogical: (clientX: number, clientY: number) => { x: number; y: number };
      logicalToClient: (x: number, y: number) => { clientX: number; clientY: number };
      getCanvasRect: () => DOMRect;
    };
  }
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element: #${id}`);
  return el as T;
}

function bootstrap(): void {
  const canvas = getEl<HTMLCanvasElement>('game-canvas');
  const hudTop = getEl<HTMLElement>('hud-top');
  const hudBottom = getEl<HTMLElement>('hud-bottom');
  const hintBanner = getEl<HTMLElement>('hint-banner');

  const hudLevelLabel = getEl<HTMLElement>('hud-level-label');
  const hudLevelTag = getEl<HTMLElement>('hud-level-tag');
  const hudStreakVal = getEl<HTMLElement>('hud-streak-val');
  const hudBoxesVal = getEl<HTMLElement>('hud-boxes-val');

  const btnLevels = getEl<HTMLButtonElement>('btn-levels');
  const btnRestart = getEl<HTMLButtonElement>('btn-restart');
  const btnMute = getEl<HTMLButtonElement>('btn-mute');
  const iconSoundOn = getEl<HTMLElement>('icon-sound-on');
  const iconSoundOff = getEl<HTMLElement>('icon-sound-off');

  const btnHint = getEl<HTMLButtonElement>('btn-hint');
  const btnPwDock = getEl<HTMLButtonElement>('btn-pw-dock');
  const btnPwHammer = getEl<HTMLButtonElement>('btn-pw-hammer');
  const btnPwUndo = getEl<HTMLButtonElement>('btn-pw-undo');
  const pwDockCount = getEl<HTMLElement>('pw-dock-count');
  const pwHammerCount = getEl<HTMLElement>('pw-hammer-count');
  const pwUndoCount = getEl<HTMLElement>('pw-undo-count');

  const overlayTitle = getEl<HTMLElement>('overlay-title');
  const titleCleared = getEl<HTMLElement>('title-cleared');
  const titleBestStreak = getEl<HTMLElement>('title-best-streak');
  const titleDailyBest = getEl<HTMLElement>('title-daily-best');
  const btnPlayMain = getEl<HTMLButtonElement>('btn-play-main');
  const btnPlayLabel = getEl<HTMLElement>('btn-play-label');
  const btnPlayDaily = getEl<HTMLButtonElement>('btn-play-daily');
  const btnOpenLevels = getEl<HTMLButtonElement>('btn-open-levels');

  const overlayWin = getEl<HTMLElement>('overlay-win');
  const winTitle = getEl<HTMLElement>('win-title');
  const winSubtitle = getEl<HTMLElement>('win-subtitle');
  const winScore = getEl<HTMLElement>('win-score');
  const winChains = getEl<HTMLElement>('win-chains');
  const winStreak = getEl<HTMLElement>('win-streak');
  const btnNextLevel = getEl<HTMLButtonElement>('btn-next-level');
  const btnWinReplay = getEl<HTMLButtonElement>('btn-win-replay');

  const overlayLose = getEl<HTMLElement>('overlay-lose');
  const loseBadge = getEl<HTMLElement>('lose-badge');
  const loseTitle = getEl<HTMLElement>('lose-title');
  const loseBoxes = getEl<HTMLElement>('lose-boxes');
  const loseRemaining = getEl<HTMLElement>('lose-remaining');
  const loseSubtitle = getEl<HTMLElement>('lose-subtitle');
  const btnLoseRescueDock = getEl<HTMLButtonElement>('btn-lose-rescue-dock');
  const btnLoseUndo = getEl<HTMLButtonElement>('btn-lose-undo');
  const btnLoseRetry = getEl<HTMLButtonElement>('btn-lose-retry');
  const btnLoseHome = getEl<HTMLButtonElement>('btn-lose-home');

  const overlayLevels = getEl<HTMLElement>('overlay-levels');
  const levelsGrid = getEl<HTMLElement>('levels-grid');
  const btnCloseLevels = getEl<HTMLButtonElement>('btn-close-levels');
  const btnLevelsDaily = getEl<HTMLButtonElement>('btn-levels-daily');

  const controller = new GameController();
  const renderer = new GameRenderer(canvas);
  const sound = new SoundEngine();

  sound.setMuted(controller.getProgress().muted);

  const syncMuteIcon = (): void => {
    const muted = sound.isMuted();
    iconSoundOn.classList.toggle('hidden', muted);
    iconSoundOff.classList.toggle('hidden', !muted);
  };
  syncMuteIcon();

  controller.onEvent((event) => {
    renderer.handleEvent(event);
    sound.handleEvent(event);
  });

  // Unlock Web Audio on first user interaction anywhere
  const unlockAudioOnce = (): void => {
    sound.unlock();
  };
  window.addEventListener('pointerdown', unlockAudioOnce, { passive: true });

  // Resize observer for crisp DPR scaling
  const handleResize = (): void => {
    renderer.resize();
  };
  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', handleResize);

  // Canvas tap handling
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    sound.unlock();
    const snap = controller.getSnapshot();
    if (snap.phase !== 'playing') return;
    const pos = renderer.screenToLogical(e.clientX, e.clientY);
    controller.handleTap(pos.x, pos.y);
  });

  // Build level selector grid
  const renderLevelsGrid = (snap: GameSnapshot): void => {
    const cleared = snap.progress.highestClearedLevel;
    const nextPlayable = Math.min(CAMPAIGN_LEVELS.length, cleared + 1);
    levelsGrid.innerHTML = '';

    for (const lvl of CAMPAIGN_LEVELS) {
      const btn = document.createElement('button');
      btn.className = 'lvl-cell';
      if (lvl.id <= cleared) {
        btn.classList.add('cleared');
      } else if (lvl.id === nextPlayable) {
        btn.classList.add('current');
      }

      const numSpan = document.createElement('span');
      numSpan.textContent = String(lvl.id);

      const tagSpan = document.createElement('span');
      tagSpan.className = 'lvl-cell-tag';
      tagSpan.textContent = lvl.id <= cleared ? '✓' : lvl.tag.slice(0, 3);

      btn.appendChild(numSpan);
      btn.appendChild(tagSpan);

      btn.addEventListener('click', () => {
        sound.unlock();
        overlayLevels.classList.add('hidden');
        controller.loadLevel(lvl.id);
      });

      levelsGrid.appendChild(btn);
    }
  };

  // Wire UI buttons
  btnPlayMain.addEventListener('click', () => {
    sound.unlock();
    controller.startCampaign();
  });

  btnPlayDaily.addEventListener('click', () => {
    sound.unlock();
    controller.startDaily();
  });

  btnOpenLevels.addEventListener('click', () => {
    sound.unlock();
    renderLevelsGrid(controller.getSnapshot());
    overlayLevels.classList.remove('hidden');
  });

  btnLevels.addEventListener('click', () => {
    sound.unlock();
    renderLevelsGrid(controller.getSnapshot());
    overlayLevels.classList.remove('hidden');
  });

  btnCloseLevels.addEventListener('click', () => {
    overlayLevels.classList.add('hidden');
  });

  btnLevelsDaily.addEventListener('click', () => {
    sound.unlock();
    overlayLevels.classList.add('hidden');
    controller.startDaily();
  });

  btnRestart.addEventListener('click', () => {
    sound.unlock();
    controller.restartLevel();
  });

  btnMute.addEventListener('click', () => {
    const nextMuted = !sound.isMuted();
    sound.setMuted(nextMuted);
    controller.setMuted(nextMuted);
    if (!nextMuted) sound.unlock();
    syncMuteIcon();
  });

  btnHint.addEventListener('click', () => {
    sound.unlock();
    controller.requestHint();
  });

  const bindPowerup = (btn: HTMLButtonElement, type: PowerupType): void => {
    btn.addEventListener('click', () => {
      sound.unlock();
      controller.usePowerup(type);
    });
  };
  bindPowerup(btnPwDock, 'extraDock');
  bindPowerup(btnPwHammer, 'hammer');
  bindPowerup(btnPwUndo, 'undo');

  btnNextLevel.addEventListener('click', () => {
    sound.unlock();
    controller.nextLevel();
  });

  btnWinReplay.addEventListener('click', () => {
    sound.unlock();
    controller.restartLevel();
  });

  btnLoseRescueDock.addEventListener('click', () => {
    sound.unlock();
    controller.usePowerup('extraDock');
  });

  btnLoseUndo.addEventListener('click', () => {
    sound.unlock();
    controller.usePowerup('undo');
  });

  btnLoseRetry.addEventListener('click', () => {
    sound.unlock();
    controller.restartLevel();
  });

  btnLoseHome.addEventListener('click', () => {
    sound.unlock();
    controller.returnToTitle();
  });

  // Expose automation / inspection API on window.__BOLT_POP__
  const debugApi = controller.getDebugApi();
  window.__BOLT_POP__ = {
    ...debugApi,
    screenToLogical: (clientX: number, clientY: number) =>
      renderer.screenToLogical(clientX, clientY),
    logicalToClient: (x: number, y: number) => {
      const rect = canvas.getBoundingClientRect();
      const scale = Math.min(rect.width / 450, rect.height / 800);
      const offsetX = (rect.width - 450 * scale) * 0.5;
      const offsetY = (rect.height - 800 * scale) * 0.5;
      return {
        clientX: rect.left + offsetX + x * scale,
        clientY: rect.top + offsetY + y * scale,
      };
    },
    getCanvasRect: () => canvas.getBoundingClientRect(),
  };

  // Track UI state diffs to avoid redundant DOM thrashing every frame
  let lastPhase: GamePhase | null = null;
  let lastUiKey = '';

  const syncDom = (snap: GameSnapshot): void => {
    const uiKey = [
      snap.phase,
      snap.mode,
      snap.levelId,
      snap.boxesCleared,
      snap.boxesTotal,
      snap.remainingScrews,
      snap.powerups.extraDock,
      snap.powerups.hammer,
      snap.powerups.undo,
      snap.hammerArmed ? 1 : 0,
      snap.hintScrewId ?? '',
      snap.hintMessage ?? '',
      snap.progress.currentStreak,
      snap.progress.highestClearedLevel,
      snap.progress.dailyBestRound,
      snap.loseReason ?? '',
      snap.hint ?? '',
    ].join('|');

    if (uiKey === lastUiKey) return;
    lastUiKey = uiKey;

    const isTitle = snap.phase === 'title';
    const isPlaying = snap.phase === 'playing';
    const isWon = snap.phase === 'won';
    const isLost = snap.phase === 'lost';

    overlayTitle.classList.toggle('hidden', !isTitle);
    hudTop.classList.toggle('hidden', isTitle);
    hudBottom.classList.toggle('hidden', isTitle);
    overlayWin.classList.toggle('hidden', !isWon);
    overlayLose.classList.toggle('hidden', !isLost);

    if (isTitle) {
      const nextLvl = Math.min(CAMPAIGN_LEVELS.length, snap.progress.highestClearedLevel + 1);
      titleCleared.textContent = `${snap.progress.highestClearedLevel} / ${CAMPAIGN_LEVELS.length}`;
      titleBestStreak.textContent = `🔥 ${snap.progress.bestStreak}`;
      titleDailyBest.textContent = `第 ${snap.progress.dailyBestRound} 关`;
      btnPlayLabel.textContent =
        snap.progress.highestClearedLevel > 0
          ? `继续拆解 · 第 ${nextLvl} 关`
          : '开始拆解 · 第 1 关';
    }

    if (!isTitle) {
      hudLevelLabel.textContent =
        snap.mode === 'daily' ? `每日 #${snap.levelId}` : `第 ${snap.levelId} 关`;
      hudLevelTag.textContent = snap.levelTag;
      hudStreakVal.textContent = String(snap.progress.currentStreak);
      hudBoxesVal.textContent = `${snap.boxesCleared}/${snap.boxesTotal}`;

      if (snap.hint && isPlaying) {
        hintBanner.textContent = snap.hint;
        hintBanner.classList.remove('hidden');
        hintBanner.classList.toggle('hint-active', Boolean(snap.hintMessage));
      } else {
        hintBanner.classList.add('hidden');
        hintBanner.classList.remove('hint-active');
      }

      pwDockCount.textContent = String(snap.powerups.extraDock);
      pwHammerCount.textContent = String(snap.powerups.hammer);
      pwUndoCount.textContent = String(snap.powerups.undo);

      btnHint.disabled = !isPlaying;
      btnHint.classList.toggle('armed', Boolean(snap.hintScrewId));
      btnPwDock.disabled = !isPlaying || snap.powerups.extraDock <= 0 || snap.dockSlots.length >= 7;
      btnPwHammer.disabled = !isPlaying || snap.powerups.hammer <= 0;
      btnPwUndo.disabled = !isPlaying || snap.powerups.undo <= 0;
      btnPwHammer.classList.toggle('armed', snap.hammerArmed);
    } else {
      hintBanner.classList.add('hidden');
    }

    if (isWon && lastPhase !== 'won') {
      winTitle.textContent =
        snap.mode === 'daily'
          ? `每日挑战 第 ${snap.levelId} 关 通关!`
          : `第 ${snap.levelId} 关 拆解成功!`;
      winSubtitle.textContent =
        snap.defusedBombs > 0
          ? `成功拆除 ${snap.defusedBombs} 颗定时炸弹，完美破局！`
          : '全部多层压板与机关已彻底清盘！';
      winScore.textContent = String(snap.score);
      winChains.textContent = `${snap.movesCount} 步`;
      winStreak.textContent = `🔥 ${snap.progress.currentStreak}`;
      btnNextLevel.textContent =
        snap.mode === 'campaign' && snap.levelId >= CAMPAIGN_LEVELS.length
          ? '再来一轮 · 第 1 关'
          : '下一关 →';
    }

    if (isLost && lastPhase !== 'lost') {
      const bombFail = snap.loseReason === 'bomb_exploded';
      const deadlockFail = snap.loseReason === 'deadlock';
      loseBadge.textContent = bombFail
        ? '💥 倒计时归零 · 炸弹引爆！'
        : deadlockFail
          ? '⚠ 机关死锁 · 无路可拆'
          : '⚠ 5 槽暂存已满 · 警报触发';
      loseTitle.textContent = bombFail
        ? '炸弹引爆 · 拆弹失败！'
        : deadlockFail
          ? '机关锁死 · 拆弹失败！'
          : '暂存槽已满 · 拆弹失败！';
      loseBoxes.textContent = `${snap.boxesCleared}/${snap.boxesTotal}`;
      loseRemaining.textContent = `${snap.remainingScrews} 颗`;
      loseSubtitle.textContent = bombFail
        ? `炸弹倒计时归零触发爆炸！留意压板下的倒计时，规划最短拆板路径优先拆弹！`
        : deadlockFail
          ? `场上剩余螺丝均被锁止无法点击，可撤回一步或善用「💡 思路提示」重新规划！`
          : `5 格暂存槽已全部占满且无同色收纳箱！结合右侧「下一箱」预告提前腾挪！`;

      const canRescueDock =
        !bombFail && !deadlockFail && snap.powerups.extraDock > 0 && snap.dockSlots.length < 7;
      btnLoseRescueDock.classList.toggle('hidden', !canRescueDock);
      if (canRescueDock) {
        btnLoseRescueDock.textContent = `＋ 用道具加 1 孔救场（剩 ${snap.powerups.extraDock}）`;
      }

      const canRescueUndo = snap.powerups.undo > 0;
      btnLoseUndo.classList.toggle('hidden', !canRescueUndo);
      if (canRescueUndo) {
        btnLoseUndo.textContent = `↶ 撤回一步救场（剩 ${snap.powerups.undo}）`;
      }
    }

    lastPhase = snap.phase;
  };

  // Main 60fps loop
  let lastTs = performance.now();
  let titleTime = 0;

  const frame = (ts: number): void => {
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;
    titleTime += dt;

    controller.update(dt);
    const snap = controller.getSnapshot();
    syncDom(snap);

    if (snap.phase === 'title') {
      renderer.renderTitleBackdrop(titleTime);
    } else {
      renderer.render(snap, dt);
    }

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

bootstrap();
