import './styles.css';
import { SoundEngine } from './audio';
import { GADGET_META } from './cards';
import { GameEngine } from './engine';
import { generateRandomSeed, getTodaySeedString } from './prng';
import { GameRenderer, type AimRenderState } from './renderer';
import {
  buyWorkshopUpgrade,
  loadProfile,
  recordRunResult,
  saveProfile
} from './storage';
import {
  FIELD_BOTTOM,
  FIELD_TOP,
  LAUNCHER_Y,
  type AimPreview,
  type CardId,
  type MetaUpgrades,
  type SaveProfile
} from './types';
import { GameUI } from './ui';

interface PointerDragState {
  active: boolean;
  pointerId: number;
  mode: 'none' | 'aim' | 'gadget';
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  moved: boolean;
  gadgetId: number | null;
  gadgetOffsetX: number;
  gadgetOffsetY: number;
  wasAlreadySelected: boolean;
  aimAngle: number;
  aimCancelled: boolean;
}

function clampAimAngle(angle: number): number {
  const minA = -Math.PI + 0.14;
  const maxA = -0.14;
  return Math.max(minA, Math.min(maxA, angle));
}

function bootstrap(): void {
  let profile: SaveProfile = loadProfile();
  const sound = new SoundEngine(profile.muted);

  // Start on the animated Title screen (background arena already populated for instant visual punch!)
  const engine = new GameEngine(profile.upgrades, {
    mode: 'standard',
    seed: generateRandomSeed(),
    startImmediately: false
  });

  let lastRunIsNewBest = false;
  let lastRunPrevBestScore = 0;
  let gameOverRecorded = false;
  let lastMode: 'standard' | 'daily' = 'standard';
  let lastCustomSeed: string | null = null;

  const ui = new GameUI({
    onStartStandard: () => {
      sound.unlock();
      sound.playUiClick();
      lastMode = 'standard';
      lastCustomSeed = null;
      startNewRun('standard', generateRandomSeed());
    },
    onStartDaily: () => {
      sound.unlock();
      sound.playUiClick();
      lastMode = 'daily';
      lastCustomSeed = null;
      const seed = getTodaySeedString();
      startNewRun('daily', seed);
      ui.showToast(`今日种子 ${seed} 已锁定！`, 'gold');
    },
    onStartCustomSeed: (seed: string) => {
      sound.unlock();
      sound.playUiClick();
      const isDaily = seed.startsWith('DAILY-');
      lastMode = isDaily ? 'daily' : 'standard';
      lastCustomSeed = seed;
      startNewRun(lastMode, seed);
      ui.showToast(`同局种子 ${seed} 开战！`, 'gold');
    },
    onPickCard: (cardId: CardId) => {
      sound.unlock();
      const card = engine.draftCards.find((c) => c.id === cardId);
      const res = engine.pickDraftCard(cardId);
      if (!res.ok) return;
      sound.playCardPick(card?.rarity ?? 'common');
      if (res.newGadgetId !== undefined) {
        const g = engine.gadgets.find((item) => item.id === res.newGadgetId);
        const name = g ? GADGET_META[g.kind].name : '新机关';
        ui.showToast(`获得「${name}」· 直接在场地拖动调位！`, 'gold');
      } else if (card) {
        ui.showToast(`已装备：${card.title}`, 'info');
      }
      syncUI();
    },
    onCycleSpeed: () => {
      sound.unlock();
      const next = engine.cycleSpeedMult();
      sound.playUiClick();
      ui.showToast(`倍速切换：${next}×`, 'info');
      syncUI();
    },
    onRecallBalls: () => {
      sound.unlock();
      if (engine.phase !== 'firing') return;
      sound.playUiClick();
      const events = engine.recallBalls();
      if (events.length > 0) {
        renderer.ingestEvents(events);
        sound.handleEvents(events, engine.feverActive);
      }
      checkGameOverTransition();
      syncUI();
    },
    onToggleMute: () => {
      sound.unlock();
      const nextMuted = !sound.isMuted();
      sound.setMuted(nextMuted);
      profile = { ...profile, muted: nextMuted };
      saveProfile(profile);
      if (!nextMuted) sound.playUiClick();
      ui.showToast(nextMuted ? '音效已静音' : '音效已开启', 'info');
      syncUI();
    },
    onBuyUpgrade: (key: keyof MetaUpgrades) => {
      sound.unlock();
      const res = buyWorkshopUpgrade(profile, key);
      if (!res.ok) {
        ui.showToast('印钞币不足或已满级', 'danger');
        return;
      }
      profile = res.profile;
      sound.playUpgrade();
      ui.showToast('工坊升级成功！下局生效', 'gold');
      ui.openWorkshop(profile);
      syncUI();
    },
    onRestart: () => {
      sound.unlock();
      sound.playUiClick();
      const seed =
        lastCustomSeed ??
        (lastMode === 'daily' ? getTodaySeedString() : generateRandomSeed());
      startNewRun(lastMode, seed);
    },
    onReturnTitle: () => {
      sound.unlock();
      sound.playUiClick();
      engine.phase = 'title';
      engine.selectedGadgetId = null;
      engine.draggingGadgetId = null;
      resetPointer();
      syncUI();
    },
    onRotateSelectedGadget: () => {
      sound.unlock();
      if (engine.selectedGadgetId === null) return;
      if (engine.rotateGadget(engine.selectedGadgetId)) {
        sound.playUiClick();
        ui.showToast('已旋转机关角度', 'info');
        syncUI();
      }
    }
  });

  const canvas = ui.getCanvas();
  const renderer = new GameRenderer(canvas);

  const ptr: PointerDragState = {
    active: false,
    pointerId: -1,
    mode: 'none',
    startX: 0,
    startY: 0,
    curX: 0,
    curY: 0,
    moved: false,
    gadgetId: null,
    gadgetOffsetX: 0,
    gadgetOffsetY: 0,
    wasAlreadySelected: false,
    aimAngle: -Math.PI / 2,
    aimCancelled: false
  };

  let cachedPreview: AimPreview | null = null;

  function resetPointer(): void {
    ptr.active = false;
    ptr.pointerId = -1;
    ptr.mode = 'none';
    ptr.gadgetId = null;
    ptr.moved = false;
    ptr.aimCancelled = false;
    engine.draggingGadgetId = null;
    cachedPreview = null;
  }

  function startNewRun(mode: 'standard' | 'daily', seed: string): void {
    gameOverRecorded = false;
    lastRunIsNewBest = false;
    lastRunPrevBestScore = profile.bestScore;
    resetPointer();
    renderer.resetFx();
    engine.startRun(profile.upgrades, { mode, seed });
    syncUI();
  }

  function checkGameOverTransition(): void {
    if (engine.phase === 'gameover' && !gameOverRecorded) {
      gameOverRecorded = true;
      lastRunPrevBestScore = profile.bestScore;
      const recorded = recordRunResult(profile, {
        score: engine.score,
        wave: engine.wave,
        maxBalls: engine.peakBalls,
        cash: engine.runCash,
        mode: engine.mode,
        seed: engine.seed
      });
      profile = recorded.profile;
      lastRunIsNewBest = recorded.isNewBest;
      sound.playGameOver();
    }
  }

  function syncUI(): void {
    const snap = engine.getSnapshot();
    let selectedGadgetLabel: string | null = null;
    let selectedGadgetRotatable = false;
    if (engine.selectedGadgetId !== null) {
      const g = engine.gadgets.find((item) => item.id === engine.selectedGadgetId);
      if (g) {
        const meta = GADGET_META[g.kind];
        selectedGadgetLabel = meta.name;
        selectedGadgetRotatable = meta.rotatable;
      }
    }
    ui.sync(snap, profile, {
      selectedGadgetLabel,
      selectedGadgetRotatable,
      isNewBest: lastRunIsNewBest,
      prevBestScore: lastRunPrevBestScore
    });
  }

  function computeAimFromPointer(lx: number, ly: number): { angle: number; cancelled: boolean } {
    const dx = lx - engine.launcherX;
    const dy = ly - LAUNCHER_Y;

    // If user drags deep into bottom cancel strip below launcher without pulling back far:
    if (ly > FIELD_BOTTOM + 24 && Math.abs(dx) < 35) {
      return { angle: ptr.aimAngle, cancelled: true };
    }

    // Slingshot pull-down mode if pointer is well below launcher
    if (ly > LAUNCHER_Y + 14) {
      const pullDx = engine.launcherX - lx;
      const pullDy = LAUNCHER_Y - ly;
      if (Math.hypot(pullDx, pullDy) < 12) {
        return { angle: -Math.PI / 2, cancelled: false };
      }
      return { angle: clampAimAngle(Math.atan2(pullDy, pullDx)), cancelled: false };
    }

    // Direct aim toward finger above launcher
    const adjDy = Math.min(-18, dy);
    return { angle: clampAimAngle(Math.atan2(adjDy, dx)), cancelled: false };
  }

  // --- Pointer / Touch Interaction ---
  canvas.addEventListener('pointerdown', (e: PointerEvent) => {
    sound.unlock();
    if (engine.phase !== 'aiming') return;
    if (ptr.active) return;

    const pt = renderer.screenToLogical(e.clientX, e.clientY);
    // Ignore taps in top HUD or bottom dock area
    if (pt.y < FIELD_TOP - 4 || pt.y > FIELD_BOTTOM + 16) return;

    canvas.setPointerCapture(e.pointerId);
    ptr.active = true;
    ptr.pointerId = e.pointerId;
    ptr.startX = pt.x;
    ptr.startY = pt.y;
    ptr.curX = pt.x;
    ptr.curY = pt.y;
    ptr.moved = false;
    ptr.aimCancelled = false;

    const hitGadget = engine.hitTestGadget(pt.x, pt.y, 16);
    if (hitGadget) {
      ptr.mode = 'gadget';
      ptr.gadgetId = hitGadget.id;
      ptr.gadgetOffsetX = hitGadget.x - pt.x;
      ptr.gadgetOffsetY = hitGadget.y - pt.y;
      ptr.wasAlreadySelected = engine.selectedGadgetId === hitGadget.id;
      engine.selectedGadgetId = hitGadget.id;
      engine.draggingGadgetId = hitGadget.id;
      cachedPreview = null;
      syncUI();
      return;
    }

    // Deselect gadget and begin aiming
    engine.selectedGadgetId = null;
    engine.draggingGadgetId = null;
    ptr.mode = 'aim';
    const aim = computeAimFromPointer(pt.x, pt.y);
    ptr.aimAngle = aim.angle;
    ptr.aimCancelled = aim.cancelled;
    cachedPreview = aim.cancelled ? null : engine.computeAimPreview(ptr.aimAngle);
    syncUI();
  });

  canvas.addEventListener('pointermove', (e: PointerEvent) => {
    if (!ptr.active || e.pointerId !== ptr.pointerId) return;
    const pt = renderer.screenToLogical(e.clientX, e.clientY);
    ptr.curX = pt.x;
    ptr.curY = pt.y;
    if (Math.hypot(pt.x - ptr.startX, pt.y - ptr.startY) > 6) {
      ptr.moved = true;
    }

    if (ptr.mode === 'gadget' && ptr.gadgetId !== null) {
      engine.moveGadget(ptr.gadgetId, pt.x + ptr.gadgetOffsetX, pt.y + ptr.gadgetOffsetY);
      return;
    }

    if (ptr.mode === 'aim') {
      const aim = computeAimFromPointer(pt.x, pt.y);
      ptr.aimAngle = aim.angle;
      ptr.aimCancelled = aim.cancelled;
      cachedPreview = aim.cancelled ? null : engine.computeAimPreview(ptr.aimAngle);
    }
  });

  const handlePointerEnd = (e: PointerEvent) => {
    if (!ptr.active || e.pointerId !== ptr.pointerId) return;
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    if (ptr.mode === 'gadget' && ptr.gadgetId !== null) {
      if (ptr.moved) {
        sound.playGadgetDrop();
      } else if (ptr.wasAlreadySelected) {
        if (engine.rotateGadget(ptr.gadgetId)) {
          sound.playUiClick();
          ui.showToast('已旋转机关角度', 'info');
        }
      } else {
        sound.playUiClick();
      }
      resetPointer();
      syncUI();
      return;
    }

    if (ptr.mode === 'aim') {
      const cancelled = ptr.aimCancelled;
      const angle = ptr.aimAngle;
      resetPointer();
      if (!cancelled && engine.phase === 'aiming') {
        engine.fire(angle);
        syncUI();
      }
    }
  };

  canvas.addEventListener('pointerup', handlePointerEnd);
  canvas.addEventListener('pointercancel', handlePointerEnd);

  // PC keyboard shortcuts
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === 'Space' && engine.phase === 'firing') {
      e.preventDefault();
      engine.cycleSpeedMult();
      syncUI();
    } else if ((e.key === 'r' || e.key === 'R') && engine.phase === 'firing') {
      const events = engine.recallBalls();
      if (events.length > 0) {
        renderer.ingestEvents(events);
        sound.handleEvents(events, engine.feverActive);
      }
      checkGameOverTransition();
      syncUI();
    } else if (e.key === 'm' || e.key === 'M') {
      const nextMuted = !sound.isMuted();
      sound.setMuted(nextMuted);
      profile = { ...profile, muted: nextMuted };
      saveProfile(profile);
      syncUI();
    }
  });

  window.addEventListener('resize', () => {
    renderer.resize();
  });

  // --- Main 60fps Loop + Performance Telemetry ---
  let lastTs = performance.now();
  let fpsFrameCount = 0;
  let fpsSampleStart = lastTs;
  let currentFps = 60;
  let lastFrameMs = 0;

  function frame(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;

    const workStart = performance.now();

    if (engine.phase === 'firing' || engine.phase === 'aiming' || engine.phase === 'title') {
      const events = engine.step(dt);
      if (events.length > 0) {
        renderer.ingestEvents(events);
        sound.handleEvents(events, engine.feverActive);
      }
      checkGameOverTransition();
    } else if (engine.phase === 'gameover') {
      // Keep brief visual FX / brick snaps updating smoothly behind the meltdown overlay
      engine.step(dt);
    }

    const aimRenderState: AimRenderState = {
      active: ptr.active && ptr.mode === 'aim' && !ptr.aimCancelled,
      angle: ptr.aimAngle,
      preview: cachedPreview,
      pointerX: ptr.curX,
      pointerY: ptr.curY,
      draggingGadgetId: engine.draggingGadgetId,
      selectedGadgetId: engine.selectedGadgetId
    };

    renderer.render(engine, dt, aimRenderState);
    syncUI();

    lastFrameMs = performance.now() - workStart;
    fpsFrameCount++;
    if (now - fpsSampleStart >= 500) {
      currentFps = Math.round((fpsFrameCount * 1000) / (now - fpsSampleStart));
      fpsFrameCount = 0;
      fpsSampleStart = now;
    }

    requestAnimationFrame(frame);
  }

  // Expose debug/QA telemetry hook for Playwright automated verification
  (window as unknown as Record<string, unknown>).__GAME_DEBUG__ = {
    getState: () => ({
      ...engine.getSnapshot(),
      fps: currentFps,
      lastFrameMs: Number(lastFrameMs.toFixed(2)),
      gadgets: engine.gadgets.map((g) => ({
        id: g.id,
        kind: g.kind,
        x: Math.round(g.x),
        y: Math.round(g.y),
        angle: Number(g.angle.toFixed(2)),
        splitsLeft: g.splitsLeft
      })),
      bricks: engine.bricks.length,
      bankCash: profile.bankCash
    }),
    spawnDebugBalls: (n: number) => {
      engine.spawnDebugBalls(n);
    },
    setSpeed: (mult: 1 | 2 | 4) => {
      engine.setSpeedMult(mult);
      syncUI();
    },
    forceGameOver: () => {
      engine.phase = 'gameover';
      checkGameOverTransition();
      syncUI();
    },
    grantTestCash: (amount: number) => {
      profile = { ...profile, bankCash: profile.bankCash + amount };
      saveProfile(profile);
      syncUI();
    },
    logicalToClient: (lx: number, ly: number) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: rect.left + (lx / 450) * rect.width,
        y: rect.top + (ly / 800) * rect.height
      };
    }
  };

  syncUI();
  requestAnimationFrame(frame);
}

bootstrap();
