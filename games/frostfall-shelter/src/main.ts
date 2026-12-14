import './styles.css';
import type { FacilityId, FailReason, GameState, ResourceId } from './types.ts';
import {
  FACILITY_META,
  LOGICAL_H,
  LOGICAL_W,
  NIGHT_LAYOUT,
  RESOURCE_META,
  RESOURCE_ORDER,
  UPGRADE_COSTS,
} from './engine/config.ts';
import { GameEngine } from './engine/gameEngine.ts';
import { SoundEngine } from './audio/soundEngine.ts';
import { DayRenderer } from './render/dayRenderer.ts';
import { NightRenderer } from './render/nightRenderer.ts';

const stageEl = document.getElementById('stage') as HTMLDivElement;
const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const hudLayer = document.getElementById('hud-layer') as HTMLDivElement;
const ctx = canvas.getContext('2d')!;

const sound = new SoundEngine();
const engine = new GameEngine({
  onSfx: (ev) => sound.play(ev),
});
const dayRenderer = new DayRenderer();
const nightRenderer = new NightRenderer();

function resizeStage(): void {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const scale = Math.min(vw / LOGICAL_W, vh / LOGICAL_H);
  const clamped = Number.isFinite(scale) && scale > 0.2 ? scale : 1;
  document.documentElement.style.setProperty('--stage-scale', String(clamped));

  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  canvas.width = Math.round(LOGICAL_W * dpr);
  canvas.height = Math.round(LOGICAL_H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

window.addEventListener('resize', resizeStage);
resizeStage();

function toLogical(clientX: number, clientY: number): { x: number; y: number } {
  const rect = stageEl.getBoundingClientRect();
  return {
    x: ((clientX - rect.left) / rect.width) * LOGICAL_W,
    y: ((clientY - rect.top) / rect.height) * LOGICAL_H,
  };
}

// Unlock audio on first gesture
const unlockOnce = () => sound.unlock();
window.addEventListener('pointerdown', unlockOnce, { passive: true });
window.addEventListener('keydown', unlockOnce, { passive: true });

// Keyboard controls (WASD / Arrow keys)
window.addEventListener('keydown', (e) => {
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
    engine.setKey(e.code, true);
  }
});
window.addEventListener('keyup', (e) => {
  engine.setKey(e.code, false);
});

// ========================
// CANVAS POINTER HANDLERS
// ========================
let dayPointerStart: { id: number; x: number; y: number; moved: boolean } | null = null;

function hitRect(px: number, py: number, r: { x: number; y: number; w: number; h: number }, pad = 8): boolean {
  return px >= r.x - pad && px <= r.x + r.w + pad && py >= r.y - pad && py <= r.y + r.h + pad;
}

function findNightDropTarget(x: number, y: number, res: ResourceId): string | null {
  const n = engine.state.night;
  if (res === 'coal') {
    if (hitRect(x, y, NIGHT_LAYOUT.stove, 22)) return 'stove';
  } else if (res === 'wood') {
    for (const b of n.breaches) {
      if (b.broken && hitRect(x, y, b, 24)) return b.id;
    }
  } else if (res === 'food' || res === 'meds') {
    let best: string | null = null;
    let bestD = 54;
    for (const sv of n.survivors) {
      const d = Math.hypot(x - sv.x, y - (sv.y - 22));
      if (d < bestD) {
        bestD = d;
        best = sv.id;
      }
    }
    return best;
  }
  return null;
}

canvas.addEventListener('pointerdown', (e) => {
  sound.unlock();
  const pt = toLogical(e.clientX, e.clientY);
  const s = engine.state;

  if (s.phase === 'DAY') {
    canvas.setPointerCapture(e.pointerId);
    dayPointerStart = { id: e.pointerId, x: pt.x, y: pt.y, moved: false };
    engine.updateJoystick(true, e.pointerId, pt.x, pt.y, pt.x, pt.y);
    return;
  }

  if (s.phase === 'NIGHT') {
    const n = s.night;

    // 1. Check Bellows button
    const bel = NIGHT_LAYOUT.bellows;
    if (Math.hypot(pt.x - (bel.x + 12), pt.y - (bel.y + 6)) <= 26) {
      n.selectedFacility = null;
      engine.pullBellows();
      return;
    }

    // 2. Check Cracked Windows -> direct tap hammering ("咚！咚！咚！")
    for (const b of n.breaches) {
      if (hitRect(pt.x, pt.y, b, 14)) {
        if (b.broken) {
          n.selectedFacility = null;
          engine.hitBreach(b.id, false);
        } else {
          n.selectedFacility = n.selectedFacility === 'window' ? null : 'window';
        }
        return;
      }
    }

    // 3. Check Survivor Need Bubbles or Survivor Body -> quick feed/heal!
    for (const sv of n.survivors) {
      const hitBubble = sv.bubble && Math.hypot(pt.x - sv.x, pt.y - (sv.y - 68)) <= 24;
      const hitBody = Math.hypot(pt.x - sv.x, pt.y - (sv.y - 22)) <= 24;
      if (hitBubble || hitBody) {
        n.selectedFacility = null;
        if (sv.sick) {
          engine.healSurvivor(sv.id);
        } else if (sv.hunger < 75 || sv.bubble === 'food') {
          engine.feedSurvivor(sv.id);
        } else {
          engine.spawnPop(sv.x, sv.y - 62, '😊 挺暖和', '#93c5fd');
        }
        return;
      }
    }

    // 4. Check Furnace Upgrade Tag vs Furnace Body (tap stove to add coal!)
    const st = NIGHT_LAYOUT.stove;
    if (pt.x >= st.x + 10 && pt.x <= st.x + st.w - 10 && pt.y >= st.y - 28 && pt.y <= st.y) {
      n.selectedFacility = n.selectedFacility === 'stove' ? null : 'stove';
      return;
    }
    if (hitRect(pt.x, pt.y, st, 8)) {
      n.selectedFacility = null;
      engine.addCoal();
      return;
    }

    // 5. Check Camp Bed -> in-place upgrade
    if (hitRect(pt.x, pt.y, NIGHT_LAYOUT.bed, 10)) {
      n.selectedFacility = n.selectedFacility === 'bed' ? null : 'bed';
      return;
    }

    // Clicking empty wall dismisses upgrade popover
    n.selectedFacility = null;
  }
});

canvas.addEventListener('pointermove', (e) => {
  const s = engine.state;
  if (s.phase === 'DAY' && dayPointerStart && dayPointerStart.id === e.pointerId) {
    const pt = toLogical(e.clientX, e.clientY);
    if (Math.hypot(pt.x - dayPointerStart.x, pt.y - dayPointerStart.y) > 10) {
      dayPointerStart.moved = true;
    }
    engine.updateJoystick(true, e.pointerId, dayPointerStart.x, dayPointerStart.y, pt.x, pt.y);
  }
});

const endDayPointer = (e: PointerEvent) => {
  const s = engine.state;
  if (dayPointerStart && dayPointerStart.id === e.pointerId) {
    const pt = toLogical(e.clientX, e.clientY);
    const wasTap = !dayPointerStart.moved;
    dayPointerStart = null;
    engine.updateJoystick(false, null, 0, 0, 0, 0);
    if (wasTap && s.phase === 'DAY') {
      // Tap anywhere on snowy street to walk there!
      engine.setMoveTargetWorld(pt.x + s.dayWorld.cameraX, pt.y + s.dayWorld.cameraY);
    }
  }
};
canvas.addEventListener('pointerup', endDayPointer);
canvas.addEventListener('pointercancel', endDayPointer);

// ========================
// NIGHT DRAG-FROM-DOCK HANDLERS
// ========================
window.addEventListener('pointermove', (e) => {
  const drag = engine.state.night.drag;
  if (!drag.active || drag.pointerId !== e.pointerId || !drag.resource) return;
  const pt = toLogical(e.clientX, e.clientY);
  drag.x = pt.x;
  drag.y = pt.y;
  drag.hoverTarget = findNightDropTarget(pt.x, pt.y, drag.resource);
});

const endNightDrag = (e: PointerEvent) => {
  const drag = engine.state.night.drag;
  if (!drag.active || drag.pointerId !== e.pointerId) return;
  const res = drag.resource;
  const pt = toLogical(e.clientX, e.clientY);
  const target = res ? findNightDropTarget(pt.x, pt.y, res) : null;

  drag.active = false;
  drag.pointerId = null;
  drag.resource = null;
  drag.hoverTarget = null;

  if (!res) return;

  if (target === 'stove' && res === 'coal') {
    engine.addCoal();
  } else if ((target === 'left_win' || target === 'right_win') && res === 'wood') {
    engine.hitBreach(target, true);
  } else if (target && res === 'food') {
    engine.feedSurvivor(target);
  } else if (target && res === 'meds') {
    engine.healSurvivor(target);
  } else if (pt.y > LOGICAL_H - 95) {
    // Quick tap on a dock tile performs smart instant action!
    if (res === 'coal') {
      engine.addCoal();
    } else if (res === 'wood') {
      const broken = engine.state.night.breaches.find((b) => b.broken);
      if (broken) engine.hitBreach(broken.id, true);
      else engine.state.night.selectedFacility = 'window';
    } else if (res === 'food') {
      const hungriest = [...engine.state.night.survivors].sort((a, b) => a.hunger - b.hunger)[0];
      if (hungriest) engine.feedSurvivor(hungriest.id);
    } else if (res === 'meds') {
      const sickOne = engine.state.night.survivors.find((sv) => sv.sick) || engine.state.night.survivors[0];
      if (sickOne) engine.healSurvivor(sickOne.id);
    } else if (res === 'tools') {
      engine.state.night.selectedFacility = 'stove';
    }
  }
};
window.addEventListener('pointerup', endNightDrag);
window.addEventListener('pointercancel', endNightDrag);

// ========================
// MINIMAL HUD RENDERING
// ========================
let lastHudSig = '';

function formatClock(totalHours: number): string {
  const clamped = Math.max(0, Math.min(72, totalHours));
  const h = Math.floor(clamped);
  const m = Math.floor((clamped - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function getFacilityPopoverCoords(fac: FacilityId): { left: number; top: number } {
  if (fac === 'stove') return { left: NIGHT_LAYOUT.stove.x + 56, top: NIGHT_LAYOUT.stove.y - 26 };
  if (fac === 'window') return { left: LOGICAL_W / 2, top: NIGHT_LAYOUT.leftWin.y - 10 };
  return { left: NIGHT_LAYOUT.bed.x + 48, top: NIGHT_LAYOUT.bed.y - 12 };
}

function renderHud(s: GameState): void {
  const remainSec = Math.max(0, Math.ceil(s.phaseDuration - s.phaseElapsed));
  const r = s.resources;
  const dw = s.dayWorld;
  const n = s.night;

  // Structural signature excludes high-frequency clock ticks so dragging/tapping DOM nodes are never detached!
  const sig = [
    s.phase,
    s.day,
    s.outdoorTemp,
    s.muted ? 1 : 0,
    r.coal,
    r.wood,
    r.food,
    r.meds,
    r.tools,
    s.transitionBanner ? s.transitionBanner.text : '',
    s.phase === 'DAY' ? `${dw.player.backpack.join('')}|${dw.player.inSafeZone ? 1 : 0}|${dw.player.bodyTemp < 40 ? 1 : 0}` : '',
    s.phase === 'NIGHT'
      ? `${n.selectedFacility || ''}|${n.upgrades.stove}${n.upgrades.window}${n.upgrades.bed}|${n.knockOffer ? n.knockOffer.id : ''}|${n.drag.resource || ''}`
      : '',
  ].join('#');

  const pct = Math.min(100, (s.totalHours / 72) * 100);
  const timerWarn = s.phase === 'DAY' && remainSec <= 10;

  if (sig === lastHudSig) {
    // Fast in-place clock text/bar update without touching interactive buttons or drag tiles
    const clockEl = document.getElementById('hud-clock-text');
    const remEl = document.getElementById('hud-remain-text');
    const fillEl = document.getElementById('hud-clock-fill');
    if (clockEl) clockEl.textContent = `⏱ ${formatClock(s.totalHours)} / 72:00`;
    if (remEl) {
      remEl.textContent = `${remainSec}s`;
      remEl.style.color = timerWarn ? '#ff6b8b' : '#ffd166';
    }
    if (fillEl) fillEl.style.width = `${pct.toFixed(1)}%`;
    return;
  }
  lastHudSig = sig;

  if (s.phase === 'TITLE') {
    hudLayer.innerHTML = `
      <div class="overlay-center">
        <div class="title-hero">
          <div class="title-badge">❄️ 72小时极寒生存 · 实时交互版</div>
          <h1 class="title-logo">极寒72小时</h1>
          <div class="title-chips">
            <span class="title-chip">🏃 暴雪跑图囤货</span>
            <span class="title-chip">🔥 拖煤添火钉窗</span>
            <span class="title-chip">🚁 72h救援抵达</span>
          </div>
        </div>
        <button class="cta-btn" data-action="start">开始生存</button>
      </div>
    `;
    return;
  }

  if (s.phase === 'VICTORY') {
    hudLayer.innerHTML = `
      <div class="overlay-center" style="justify-content: flex-end; padding-bottom: 42px;">
        <div class="outcome-card">
          <div class="title-badge" style="border-color: rgba(255,209,102,0.7); color:#ffd166;">🚁 72:00 救援直升机抵达</div>
          <h2 class="outcome-title" style="color:#ffd166;">全员生还！</h2>
          <p class="outcome-sub">你扛过了 -85°C 白色极寒，护住了避难所的火种</p>
          <div class="stat-grid">
            <div class="stat-cell"><div class="stat-val">${s.stats.lootCollected}</div><div class="stat-lbl">🎒 搬回物资</div></div>
            <div class="stat-cell"><div class="stat-val">${s.stats.coalBurned}</div><div class="stat-lbl">🪨 烧煤添火</div></div>
            <div class="stat-cell"><div class="stat-val">${s.stats.breachesRepaired}</div><div class="stat-lbl">🔨 抢修破窗</div></div>
          </div>
          <button class="cta-btn" style="width:100%; height:50px; font-size:17px;" data-action="restart">再来一局</button>
        </div>
      </div>
    `;
    return;
  }

  if (s.phase === 'DEFEAT') {
    const icon =
      s.failReason === 'OUTDOOR_FREEZE' ? '🥶' : s.failReason === 'INDOOR_FREEZE' ? '🧊' : '💔';
    hudLayer.innerHTML = `
      <div class="overlay-center" style="justify-content: center;">
        <div class="outcome-card defeat">
          <div style="font-size:44px; margin-bottom:4px;">${icon}</div>
          <h2 class="outcome-title" style="color:#7dd3fc;">极寒吞噬</h2>
          <p class="outcome-sub">${s.failDetail}</p>
          <div class="stat-grid">
            <div class="stat-cell"><div class="stat-val">${formatClock(s.totalHours)}</div><div class="stat-lbl">⏱️ 撑过时长</div></div>
            <div class="stat-cell"><div class="stat-val">D${s.day}</div><div class="stat-lbl">❄️ 极寒天数</div></div>
            <div class="stat-cell"><div class="stat-val">${s.stats.lootCollected}</div><div class="stat-lbl">🎒 囤货总量</div></div>
          </div>
          <button class="cta-btn" style="width:100%; height:50px; font-size:17px;" data-action="restart">重新挑战</button>
        </div>
      </div>
    `;
    return;
  }

  // Active DAY or NIGHT minimal HUD
  const phaseIcon = s.phase === 'DAY' ? '☀️' : '🌙';

  let html = `
    <div class="top-hud">
      <div class="hud-pill cold">${phaseIcon} D${s.day} · ${s.outdoorTemp}°C</div>
      <div class="clock-bar-wrap">
        <div class="clock-row">
          <span id="hud-clock-text">⏱ ${formatClock(s.totalHours)} / 72:00</span>
          <span id="hud-remain-text" style="color:${timerWarn ? '#ff6b8b' : '#ffd166'}">${remainSec}s</span>
        </div>
        <div class="clock-track"><div id="hud-clock-fill" class="clock-fill" style="width:${pct.toFixed(1)}%"></div></div>
      </div>
      <button class="icon-btn" data-action="mute" aria-label="静音">${s.muted ? '🔇' : '🔊'}</button>
    </div>
  `;

  if (s.transitionBanner) {
    html += `
      <div class="phase-banner">
        <div class="phase-banner-title">${s.transitionBanner.text}</div>
        <div class="phase-banner-sub">${s.transitionBanner.sub}</div>
      </div>
    `;
  }

  if (s.phase === 'DAY') {
    html += `
      <div class="day-warehouse-strip">
        ${RESOURCE_ORDER.map((id) => `<span class="mini-res">${RESOURCE_META[id].icon}${r[id]}</span>`).join('')}
      </div>
      <div class="bottom-dock">
        <div class="day-dock">
          <div class="bag-slots">
            ${Array.from({ length: dw.player.maxBackpack })
              .map((_, i) => {
                const item = dw.player.backpack[i];
                return `<div class="bag-slot ${item ? 'filled' : ''}">${item ? RESOURCE_META[item].icon : ''}</div>`;
              })
              .join('')}
          </div>
          ${
            dw.player.inSafeZone
              ? `<button class="early-night-btn" data-action="early-night">🌙 入夜</button>`
              : `<div class="hud-pill ${dw.player.bodyTemp < 40 ? 'warn' : 'cold'}" style="height:36px; padding:0 10px;">🎒 ${dw.player.backpack.length}/${dw.player.maxBackpack}</div>`
          }
        </div>
      </div>
    `;
  } else if (s.phase === 'NIGHT') {
    // Optional in-place upgrade popover
    if (n.selectedFacility) {
      const fac = n.selectedFacility;
      const curLv = n.upgrades[fac];
      const pos = getFacilityPopoverCoords(fac);
      const meta = FACILITY_META[fac];
      if (curLv < 3) {
        const nextLv = (curLv + 1) as 2 | 3;
        const cost = UPGRADE_COSTS[fac][nextLv];
        const can = engine.canUpgrade(fac);
        const costStr = `🪵×${cost.wood}${cost.tools > 0 ? ` 🧰×${cost.tools}` : ''}`;
        html += `
          <div class="upgrade-popover" style="left:${pos.left}px; top:${pos.top}px;">
            <div class="upgrade-meta">
              <strong>${meta.icon} ${meta.name} Lv.${curLv}→${nextLv}</strong>
              <span>${meta.bonusLabel[nextLv]} · ${costStr}</span>
            </div>
            <button class="upgrade-go-btn" data-action="upgrade" data-facility="${fac}" ${can ? '' : 'disabled'}>⬆️ 升级</button>
          </div>
        `;
      } else {
        html += `
          <div class="upgrade-popover" style="left:${pos.left}px; top:${pos.top}px;">
            <div class="upgrade-meta"><strong>${meta.icon} ${meta.name} MAX</strong><span>已满级 Lv.3</span></div>
          </div>
        `;
      }
    }

    // Minimal Icon-Only Door Knock Trade Bubble
    if (n.knockOffer) {
      const ko = n.knockOffer;
      const canAfford = r[ko.giveRes] >= ko.giveQty;
      const getStr = `${RESOURCE_META[ko.getRes].icon}×${ko.getQty}${ko.bonusRes ? ` ${RESOURCE_META[ko.bonusRes].icon}×${ko.bonusQty}` : ''}`;
      html += `
        <div class="knock-bubble">
          <span class="knock-offer-icons">${RESOURCE_META[ko.giveRes].icon}×${ko.giveQty} ⇄ ${getStr}</span>
          <button class="knock-btn accept" data-action="knock-yes" ${canAfford ? '' : 'disabled'}>✅</button>
          <button class="knock-btn reject" data-action="knock-no">❌</button>
        </div>
      `;
    }

    // Compact Pure-Icon Draggable Resource Dock
    html += `
      <div class="bottom-dock">
        <div class="night-dock">
          ${RESOURCE_ORDER.map((id) => {
            const qty = r[id];
            const isDragging = n.drag.active && n.drag.resource === id;
            return `
              <div class="res-tile ${qty <= 0 ? 'empty' : ''} ${isDragging ? 'drag-source' : ''}" data-drag-res="${id}">
                <span class="res-icon">${RESOURCE_META[id].icon}</span>
                <span class="res-qty">${qty}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  hudLayer.innerHTML = html;
}

// Delegated HUD clicks & drag starts
hudLayer.addEventListener('pointerdown', (e) => {
  sound.unlock();
  const target = e.target as HTMLElement | null;
  if (!target) return;

  // Start dragging resource tile in Night phase
  const resTile = target.closest('[data-drag-res]') as HTMLElement | null;
  if (resTile && engine.state.phase === 'NIGHT') {
    const res = resTile.dataset.dragRes as ResourceId;
    if (engine.state.resources[res] > 0) {
      const pt = toLogical(e.clientX, e.clientY);
      const drag = engine.state.night.drag;
      drag.active = true;
      drag.pointerId = e.pointerId;
      drag.resource = res;
      drag.x = pt.x;
      drag.y = pt.y;
      drag.hoverTarget = findNightDropTarget(pt.x, pt.y, res);
    }
    return;
  }

  const btn = target.closest('[data-action]') as HTMLElement | null;
  if (!btn) return;
  const action = btn.dataset.action;

  if (action === 'start' || action === 'restart') {
    engine.startNewGame();
  } else if (action === 'mute') {
    const nextMuted = !engine.state.muted;
    engine.setMuted(nextMuted);
    sound.setMuted(nextMuted);
  } else if (action === 'early-night') {
    engine.enterNightEarly();
  } else if (action === 'upgrade') {
    const fac = btn.dataset.facility as FacilityId;
    engine.upgradeFacility(fac);
  } else if (action === 'knock-yes') {
    engine.resolveKnock(true);
  } else if (action === 'knock-no') {
    engine.resolveKnock(false);
  }
});

// ========================
// MAIN 60FPS ANIMATION LOOP
// ========================
let lastTs = performance.now();

function frame(ts: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
  lastTs = ts;

  engine.step(dt);
  sound.updateAmbient(engine.state);

  if (engine.state.phase === 'DAY' || (engine.state.phase === 'DEFEAT' && engine.state.failReason === 'OUTDOOR_FREEZE')) {
    dayRenderer.render(ctx, engine.state, dt);
  } else {
    nightRenderer.render(ctx, engine.state, dt);
  }

  renderHud(engine.state);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

// ========================
// CLEAN QA / DEBUG BRIDGE
// ========================
(window as unknown as Record<string, unknown>).__FROSTFALL__ = {
  getState: () => engine.state,
  getLayout: () => NIGHT_LAYOUT,
  startNewGame: () => engine.startNewGame(),
  enterNight: () => engine.enterNightEarly(),
  crackWindow: (id: 'left_win' | 'right_win') => engine.crackWindow(id),
  addCoal: () => engine.addCoal(),
  pullBellows: () => engine.pullBellows(),
  hitBreach: (id: 'left_win' | 'right_win') => engine.hitBreach(id),
  feedSurvivor: (id: string) => engine.feedSurvivor(id),
  healSurvivor: (id: string) => engine.healSurvivor(id),
  upgradeFacility: (fac: FacilityId) => engine.upgradeFacility(fac),
  setDay: (day: 1 | 2 | 3) => {
    engine.state.day = day;
    engine.state.outdoorTemp = day === 1 ? -25 : day === 2 ? -55 : -85;
  },
  triggerVictory: () => engine.triggerVictory(),
  triggerDefeat: (reason: FailReason, detail: string) => engine.triggerDefeat(reason, detail),
  setSurvivorSick: (id: string, sick: boolean) => {
    const sv = engine.state.night.survivors.find((s) => s.id === id);
    if (sv) sv.sick = sick;
  },
};
