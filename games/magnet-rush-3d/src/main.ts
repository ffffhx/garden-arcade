import './style.css';
import { SynthAudio } from './audio';
import { TRACK_HALF_WIDTH } from './levels';
import { Renderer3D } from './renderer3d';
import { MagnetRushSim, MIN_BEAM_CHARGE } from './sim';
import { loadMagnetStats, recordRunStats } from './storage';
import type { GameMode, SimEvent } from './types';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const hudEl = document.getElementById('hud') as HTMLDivElement;
const bottomHudEl = document.getElementById('bottom-hud') as HTMLDivElement;
const hudLevelEl = document.getElementById('hud-level') as HTMLSpanElement;
const hudSquadEl = document.getElementById('hud-squad') as HTMLSpanElement;
const hudScoreEl = document.getElementById('hud-score') as HTMLSpanElement;
const hudProgressFill = document.getElementById('hud-progress-fill') as HTMLDivElement;
const hudZoneLabel = document.getElementById('hud-zone-label') as HTMLDivElement;
const bossHudEl = document.getElementById('boss-hud') as HTMLDivElement;
const bossNameEl = document.getElementById('boss-name') as HTMLSpanElement;
const bossDistEl = document.getElementById('boss-distance') as HTMLSpanElement;
const bossShieldFill = document.getElementById('boss-shield-fill') as HTMLDivElement;
const bossShieldVal = document.getElementById('boss-shield-val') as HTMLSpanElement;
const bossHpFill = document.getElementById('boss-hp-fill') as HTMLDivElement;
const bossHpVal = document.getElementById('boss-hp-val') as HTMLSpanElement;
const calloutEl = document.getElementById('callout') as HTMLDivElement;
const stanceBadgeEl = document.getElementById('stance-badge') as HTMLSpanElement;
const chargeTipEl = document.getElementById('charge-tip') as HTMLSpanElement;
const chargePctEl = document.getElementById('charge-pct') as HTMLSpanElement;
const chargeFillEl = document.getElementById('charge-fill') as HTMLDivElement;

const overlayTitle = document.getElementById('overlay-title') as HTMLDivElement;
const overlayResult = document.getElementById('overlay-result') as HTMLDivElement;
const levelGridEl = document.getElementById('level-grid') as HTMLDivElement;
const titleBestStatsEl = document.getElementById('title-best-stats') as HTMLSpanElement;
const btnStart = document.getElementById('btn-start') as HTMLButtonElement;
const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
const btnNext = document.getElementById('btn-next') as HTMLButtonElement;
const btnRetry = document.getElementById('btn-retry') as HTMLButtonElement;
const btnHome = document.getElementById('btn-home') as HTMLButtonElement;

const resultBadge = document.getElementById('result-badge') as HTMLDivElement;
const resultTitle = document.getElementById('result-title') as HTMLHeadingElement;
const resultSubtitle = document.getElementById('result-subtitle') as HTMLParagraphElement;
const resScore = document.getElementById('res-score') as HTMLSpanElement;
const resPeakSquad = document.getElementById('res-peak-squad') as HTMLSpanElement;
const resBeams = document.getElementById('res-beams') as HTMLSpanElement;
const resDualGates = document.getElementById('res-dual-gates') as HTMLSpanElement;

const sim = new MagnetRushSim(1);
const renderer = new Renderer3D(canvas);
const audio = new SynthAudio();

let selectedLevel = 1;
let lastRenderedMode: GameMode = 'title';
let calloutTimeout = 0;

// Input state (supports Touch Hold-Spread / Release-Beam, Mouse Hover + Hold-Spread, and Keyboard)
let inputTargetX = 0;
let pointerDown = false;
let pointerHoldStart = 0;
let spaceHeld = false;
const keysPressed = new Set<string>();
let activePointerType: 'mouse' | 'touch' | 'pen' = 'mouse';

function clientXToTrackX(clientX: number): number {
  const rect = canvas.getBoundingClientRect();
  const norm = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
  // Slight sensitivity boost so edge-to-edge steering feels crisp on narrow portrait screens
  return Math.max(-TRACK_HALF_WIDTH + 0.4, Math.min(TRACK_HALF_WIDTH - 0.4, norm * (TRACK_HALF_WIDTH * 1.05)));
}

canvas.addEventListener('pointerdown', (e) => {
  if (sim.mode !== 'playing') return;
  audio.unlock();
  activePointerType = (e.pointerType as 'mouse' | 'touch' | 'pen') || 'mouse';
  inputTargetX = clientXToTrackX(e.clientX);
  pointerDown = true;
  pointerHoldStart = performance.now();
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    // ignore
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (sim.mode !== 'playing') return;
  if (pointerDown || e.pointerType === 'mouse') {
    inputTargetX = clientXToTrackX(e.clientX);
  }
});

function releasePointer(): void {
  pointerDown = false;
}

canvas.addEventListener('pointerup', releasePointer);
canvas.addEventListener('pointercancel', releasePointer);
window.addEventListener('blur', () => {
  pointerDown = false;
  spaceHeld = false;
  keysPressed.clear();
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') keysPressed.add('left');
  if (e.code === 'ArrowRight' || e.code === 'KeyD') keysPressed.add('right');
  if (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
    if (sim.mode === 'playing') {
      e.preventDefault();
      audio.unlock();
      spaceHeld = true;
    }
  }
  if (e.code === 'KeyR' && (sim.mode === 'victory' || sim.mode === 'defeat')) {
    startLevel(sim.config.level);
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') keysPressed.delete('left');
  if (e.code === 'ArrowRight' || e.code === 'KeyD') keysPressed.delete('right');
  if (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
    spaceHeld = false;
  }
});

window.addEventListener('resize', () => renderer.resize());

function showCallout(text: string, variant: 'cyan' | 'danger' | 'gold' = 'cyan'): void {
  calloutEl.textContent = text;
  calloutEl.className = 'callout' + (variant === 'danger' ? ' danger' : variant === 'gold' ? ' gold' : '');
  calloutEl.classList.remove('hidden');
  window.clearTimeout(calloutTimeout);
  calloutTimeout = window.setTimeout(() => {
    calloutEl.classList.add('hidden');
  }, 1150);
}

function renderLevelGrid(): void {
  const stats = loadMagnetStats();
  titleBestStatsEl.textContent = `最高关: ${stats.highestLevel} · 最高分: ${stats.bestScore} · 峰值军团: ${stats.maxSquad}`;
  levelGridEl.innerHTML = '';
  for (let i = 1; i <= 10; i++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lvl-btn';
    btn.dataset.level = String(i);
    if (i === selectedLevel) btn.classList.add('selected');
    if (i <= stats.clearedLevel) btn.classList.add('cleared');
    btn.textContent = `L${i}`;
    btn.addEventListener('click', () => {
      selectedLevel = i;
      renderLevelGrid();
      sim.loadLevel(selectedLevel, 'title');
    });
    levelGridEl.appendChild(btn);
  }
}

function startLevel(level: number): void {
  audio.unlock();
  selectedLevel = Math.max(1, Math.min(10, level));
  inputTargetX = 0;
  pointerDown = false;
  spaceHeld = false;
  keysPressed.clear();
  sim.loadLevel(selectedLevel, 'playing');
  lastRenderedMode = 'playing';

  overlayTitle.classList.add('hidden');
  overlayResult.classList.add('hidden');
  hudEl.classList.remove('hidden');
  bottomHudEl.classList.remove('hidden');
  bossHudEl.classList.add('hidden');
  calloutEl.classList.add('hidden');
  showCallout(`第 ${selectedLevel} 关 · 按住散开吃双门，松手轰磁轨炮！`, 'cyan');
}

function showTitle(): void {
  pointerDown = false;
  spaceHeld = false;
  audio.updateSpreadHum(false, 0);
  sim.loadLevel(selectedLevel, 'title');
  lastRenderedMode = 'title';
  hudEl.classList.add('hidden');
  bottomHudEl.classList.add('hidden');
  overlayResult.classList.add('hidden');
  overlayTitle.classList.remove('hidden');
  renderLevelGrid();
}

function showResult(won: boolean): void {
  pointerDown = false;
  spaceHeld = false;
  audio.updateSpreadHum(false, 0);
  recordRunStats(sim.metrics, won);

  hudEl.classList.add('hidden');
  bottomHudEl.classList.add('hidden');
  overlayResult.classList.remove('hidden');

  if (won) {
    resultBadge.textContent = `STAGE ${sim.config.level} CLEAR`;
    resultBadge.className = 'badge-chip';
    resultTitle.textContent = sim.config.level >= 10 ? '全 10 关制霸！' : '突围成功！';
    resultSubtitle.textContent = `${sim.boss.name} 已被磁轨穿甲巨炮彻底瓦解`;
    btnNext.classList.toggle('hidden', sim.config.level >= 10);
    btnNext.textContent = `挑战第 ${Math.min(10, sim.config.level + 1)} 关`;
  } else {
    resultBadge.textContent = 'MISSION FAILED';
    resultBadge.className = 'badge-chip defeat';
    resultTitle.textContent = sim.metrics.failReason === 'boss_breach' ? '防线失守！' : '全军覆没！';
    resultSubtitle.textContent =
      sim.metrics.failReason === 'boss_breach'
        ? '未能在 Boss 撞线前击穿护盾与装甲，记得松手轰磁轨炮破盾！'
        : '军团人数归零！遇到红门请松手缩核走单路躲避。';
    btnNext.classList.add('hidden');
  }

  resScore.textContent = String(sim.metrics.score);
  resPeakSquad.textContent = String(sim.metrics.peakSquad);
  resBeams.textContent = String(sim.metrics.beamsFired);
  resDualGates.textContent = String(sim.metrics.dualGatesHit);
}

btnStart.addEventListener('click', () => startLevel(selectedLevel));
btnRetry.addEventListener('click', () => startLevel(sim.config.level));
btnNext.addEventListener('click', () => startLevel(Math.min(10, sim.config.level + 1)));
btnHome.addEventListener('click', () => showTitle());
btnMute.addEventListener('click', () => {
  const muted = audio.toggleMute();
  btnMute.textContent = muted ? '🔇' : '🔊';
});

function handleSimEvents(events: SimEvent[]): void {
  renderer.consumeEvents(events, sim);
  for (const ev of events) {
    switch (ev.type) {
      case 'dual_gate':
        audio.playGateGood(true);
        if (ev.text) showCallout(ev.text, 'gold');
        break;
      case 'gate_good':
        audio.playGateGood(false);
        break;
      case 'rapid_boost':
        audio.playRapidBoost();
        if (ev.text) showCallout(ev.text, 'gold');
        break;
      case 'gate_bad':
        audio.playGateBad();
        if (ev.text) showCallout(ev.text, 'danger');
        break;
      case 'railgun':
        audio.playRailgunBeam((ev.value ?? 50) / 100);
        if (ev.text) showCallout(ev.text, 'cyan');
        break;
      case 'gunshot':
        audio.playGunshot(ev.value ?? 0);
        break;
      case 'obstacle_destroy':
        audio.playObstacleExplode();
        break;
      case 'obstacle_collide':
        audio.playGateBad();
        if (ev.text) showCallout(ev.text, 'danger');
        break;
      case 'shield_hit':
        audio.playShieldHit(false);
        if (ev.text) showCallout(ev.text, 'cyan');
        break;
      case 'shield_break':
        audio.playShieldHit(true);
        if (ev.text) showCallout(ev.text, 'gold');
        break;
      case 'boss_engaged':
        if (ev.text) showCallout(ev.text, 'danger');
        break;
      case 'boss_defeated':
        audio.playBossExplode();
        break;
      case 'defeat':
        audio.playDefeat();
        break;
      default:
        break;
    }
  }
}

function syncHud(): void {
  if (sim.mode !== 'playing') return;

  hudLevelEl.textContent = `${sim.config.level} / 10`;
  hudSquadEl.textContent = String(sim.squadCount);
  hudScoreEl.textContent = String(Math.round(sim.score));
  hudProgressFill.style.width = `${Math.round(sim.getProgress() * 100)}%`;
  hudZoneLabel.textContent = `${sim.config.theme.zoneName} · ${
    sim.boss.engaged ? '终极 BOSS 决战' : sim.rapidLevel > 0 ? `连射 Lv.${sim.rapidLevel}` : '全速突进'
  }`;

  if (sim.boss.engaged && !sim.boss.defeated) {
    bossHudEl.classList.remove('hidden');
    bossNameEl.textContent = `BOSS · ${sim.boss.name}`;
    const dist = Math.max(0, Math.round(sim.boss.currentZ - sim.playerZ));
    bossDistEl.textContent = `距防线 ${dist}m`;
    const shieldPct = Math.max(0, Math.min(100, (sim.boss.shield / Math.max(1, sim.boss.maxShield)) * 100));
    const hpPct = Math.max(0, Math.min(100, (sim.boss.hp / Math.max(1, sim.boss.maxHp)) * 100));
    bossShieldFill.style.width = `${shieldPct.toFixed(1)}%`;
    bossShieldVal.textContent = String(Math.ceil(sim.boss.shield));
    bossHpFill.style.width = `${hpPct.toFixed(1)}%`;
    bossHpVal.textContent = String(Math.ceil(sim.boss.hp));
  } else {
    bossHudEl.classList.add('hidden');
  }

  // Bottom magnet charge & stance bar
  const pct = Math.round(sim.magnetCharge * 100);
  chargePctEl.textContent = `${pct}%`;
  chargeFillEl.style.width = `${pct}%`;
  chargeFillEl.classList.toggle('ready', sim.magnetCharge >= MIN_BEAM_CHARGE);

  if (sim.holdingSpread) {
    stanceBadgeEl.textContent = '磁力散开态';
    stanceBadgeEl.className = 'stance-badge spread';
    chargeTipEl.textContent =
      sim.magnetCharge >= MIN_BEAM_CHARGE ? '磁能就绪！松手即刻轰出穿甲巨炮！' : '双轨扫射蓄能中…';
  } else {
    stanceBadgeEl.textContent = '磁吸核心态';
    stanceBadgeEl.className = 'stance-badge core';
    chargeTipEl.textContent = '按住散开吃双门 · 松手轰穿甲炮';
  }
}

// Initialize title view
renderLevelGrid();
showTitle();

// Main 60fps Game Loop
let lastTime = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  // Keyboard horizontal steering
  if (sim.mode === 'playing') {
    const keyDir = (keysPressed.has('right') ? 1 : 0) - (keysPressed.has('left') ? 1 : 0);
    if (keyDir !== 0) {
      inputTargetX = Math.max(
        -TRACK_HALF_WIDTH + 0.5,
        Math.min(TRACK_HALF_WIDTH - 0.5, inputTargetX + keyDir * 11.5 * dt)
      );
    }
  }

  // Determine spread hold: instant on mouse/space, 90ms debounce on touch so quick tap-to-dodge stays Core
  const touchSpreadActive =
    pointerDown && (activePointerType !== 'touch' || now - pointerHoldStart >= 90);
  const holdingSpread = sim.mode === 'playing' && (touchSpreadActive || spaceHeld);

  sim.step(dt, {
    targetX: inputTargetX,
    holdingSpread,
  });

  if (sim.mode === 'playing') {
    audio.updateSpreadHum(sim.holdingSpread, sim.magnetCharge);
  }

  const events = sim.drainEvents();
  if (events.length > 0) {
    handleSimEvents(events);
  }

  if (sim.mode !== lastRenderedMode) {
    lastRenderedMode = sim.mode;
    if (sim.mode === 'victory') showResult(true);
    else if (sim.mode === 'defeat') showResult(false);
  }

  syncHud();
  renderer.render(sim, dt);
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);

// Expose clean read/test interface for Playwright E2E QA without altering player gameplay
(window as unknown as Record<string, unknown>).__magnetRush = {
  getState: () => ({
    mode: sim.mode,
    level: sim.config.level,
    playerX: Number(sim.playerX.toFixed(2)),
    playerZ: Number(sim.playerZ.toFixed(2)),
    squadCount: sim.squadCount,
    rapidLevel: sim.rapidLevel,
    spreadFactor: Number(sim.spreadFactor.toFixed(2)),
    magnetCharge: Number(sim.magnetCharge.toFixed(2)),
    score: Math.round(sim.score),
    bossEngaged: sim.boss.engaged,
    bossShield: Math.ceil(sim.boss.shield),
    bossHp: Math.ceil(sim.boss.hp),
    bossDist: Number((sim.boss.currentZ - sim.playerZ).toFixed(1)),
    metrics: { ...sim.metrics },
  }),
  getRadar: () => ({
    gates: sim.gates
      .filter((g) => !g.triggered && g.z >= sim.playerZ - 1)
      .map((g) => ({ rowId: g.rowId, x: g.x, z: g.z, positive: g.positive, label: g.label })),
    obstacles: sim.obstacles
      .filter((o) => !o.destroyed && o.z >= sim.playerZ - 1)
      .map((o) => ({ x: o.x, z: o.z, kind: o.kind, hp: o.hp, shield: o.shield })),
    enemyShots: sim.enemyShots
      .filter((s) => s.alive && s.z >= sim.playerZ)
      .map((s) => ({ x: s.x, z: s.z })),
  }),
  startLevel,
  setInput: (x: number, hold: boolean) => {
    inputTargetX = x;
    pointerDown = hold;
    activePointerType = 'mouse';
  },
  stepFrames: (frames: number, x: number, hold: boolean) => {
    for (let i = 0; i < frames; i++) {
      sim.step(1 / 60, { targetX: x, holdingSpread: hold });
      const evs = sim.drainEvents();
      if (evs.length) handleSimEvents(evs);
      if (sim.mode !== lastRenderedMode) {
        lastRenderedMode = sim.mode;
        if (sim.mode === 'victory') showResult(true);
        else if (sim.mode === 'defeat') showResult(false);
      }
    }
    syncHud();
    renderer.render(sim, 1 / 60);
  },
};
