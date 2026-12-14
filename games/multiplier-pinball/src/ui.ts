import './styles.css';
import { WORKSHOP_UPGRADES, getWorkshopCost } from './cards';
import { getTodaySeedString } from './prng';
import { parseShareCode } from './storage';
import type {
  CardId,
  CardRarity,
  DraftCard,
  GamePhase,
  GameSnapshot,
  MetaUpgrades,
  SaveProfile
} from './types';

export interface UICallbacks {
  onStartStandard: () => void;
  onStartDaily: () => void;
  onStartCustomSeed: (seed: string) => void;
  onPickCard: (cardId: CardId) => void;
  onCycleSpeed: () => void;
  onRecallBalls: () => void;
  onToggleMute: () => void;
  onBuyUpgrade: (key: keyof MetaUpgrades) => void;
  onRestart: () => void;
  onReturnTitle: () => void;
  onRotateSelectedGadget: () => void;
}

export interface UISyncExtra {
  selectedGadgetLabel?: string | null;
  selectedGadgetRotatable?: boolean;
  isNewBest?: boolean;
  prevBestScore?: number;
}

const RARITY_LABELS: Record<CardRarity, string> = {
  common: '常规',
  rare: '稀有',
  epic: '史诗'
};

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`GameUI: missing required DOM element #${id}`);
  }
  return el as T;
}

function formatNum(value: number): string {
  return Math.floor(Math.max(0, value)).toLocaleString('en-US');
}

function formatWave(wave: number): string {
  const n = Math.max(1, Math.floor(wave));
  return n < 10 ? `0${n}` : `${n}`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hasAffordableUpgrade(profile: SaveProfile): boolean {
  for (const def of WORKSHOP_UPGRADES) {
    const lv = profile.upgrades[def.key] ?? 0;
    if (lv < def.maxLevel && profile.bankCash >= getWorkshopCost(def, lv)) {
      return true;
    }
  }
  return false;
}

function workshopSignature(profile: SaveProfile): string {
  const u = profile.upgrades;
  return `${Math.floor(profile.bankCash)}|${u.startBalls}|${u.baseDamage}|${u.splitCap}|${u.startGadget}`;
}

function dailySignature(profile: SaveProfile): string {
  const today = getTodaySeedString();
  const best = profile.dailyBest[today];
  const top = profile.history
    .slice(0, 6)
    .map((e) => `${e.code}:${e.score}`)
    .join(',');
  return `${today}|${best ? `${best.score}:${best.wave}:${best.maxBalls}` : 'none'}|${top}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export class GameUI {
  private readonly callbacks: UICallbacks;

  // Core stage & canvas
  private readonly stage: HTMLElement;
  private readonly canvas: HTMLCanvasElement;

  // Top HUD
  private readonly hudGlass: HTMLElement;
  private readonly hudWave: HTMLElement;
  private readonly hudModeBadge: HTMLElement;
  private readonly hudScore: HTMLElement;
  private readonly hudCash: HTMLElement;
  private readonly hudBallsStatus: HTMLElement;
  private readonly hudFeverFill: HTMLElement;
  private readonly hudFeverTag: HTMLElement;
  private readonly hudCombo: HTMLElement;
  private readonly btnMute: HTMLButtonElement;
  private readonly iconSoundOn: SVGElement;
  private readonly iconSoundOff: SVGElement;
  private readonly btnHome: HTMLButtonElement;

  // Bottom Dock
  private readonly hudBottom: HTMLElement;
  private readonly dockAiming: HTMLElement;
  private readonly dockFiring: HTMLElement;
  private readonly aimBallsChip: HTMLElement;
  private readonly aimGadgetsChip: HTMLElement;
  private readonly aimHintText: HTMLElement;
  private readonly btnRotateGadget: HTMLButtonElement;
  private readonly firingBallBadge: HTMLElement;
  private readonly firingBallText: HTMLElement;
  private readonly btnSpeed: HTMLButtonElement;
  private readonly btnRecall: HTMLButtonElement;

  // Toast
  private readonly toastEl: HTMLElement;
  private toastTimer: number | null = null;

  // Overlays
  private readonly overlayTitle: HTMLElement;
  private readonly overlayDraft: HTMLElement;
  private readonly overlayGameOver: HTMLElement;

  // Title stats & buttons
  private readonly titleBestScore: HTMLElement;
  private readonly titleBankCash: HTMLElement;
  private readonly titleBestBalls: HTMLElement;
  private readonly btnPlayStandard: HTMLButtonElement;
  private readonly btnPlayDaily: HTMLButtonElement;
  private readonly btnOpenWorkshop: HTMLButtonElement;
  private readonly btnOpenDaily: HTMLButtonElement;
  private readonly workshopAffordDot: HTMLElement;

  // Draft elements
  private readonly draftWavePill: HTMLElement;
  private readonly draftCardsList: HTMLElement;

  // Game Over elements
  private readonly goNewBest: HTMLElement;
  private readonly goModeSub: HTMLElement;
  private readonly goRecordGap: HTMLElement;
  private readonly goScore: HTMLElement;
  private readonly goWave: HTMLElement;
  private readonly goPeakBalls: HTMLElement;
  private readonly goCash: HTMLElement;
  private readonly goShareCode: HTMLElement;
  private readonly btnCopyShare: HTMLButtonElement;
  private readonly btnRestart: HTMLButtonElement;
  private readonly btnGameOverWorkshop: HTMLButtonElement;
  private readonly goWorkshopAffordDot: HTMLElement;
  private readonly btnReturnTitle: HTMLButtonElement;

  // Modals
  private readonly modalWorkshop: HTMLElement;
  private readonly workshopCash: HTMLElement;
  private readonly workshopList: HTMLElement;
  private readonly btnCloseWorkshop: HTMLButtonElement;

  private readonly modalDaily: HTMLElement;
  private readonly btnCloseDaily: HTMLButtonElement;
  private readonly dailyTodaySeed: HTMLElement;
  private readonly dailyTodayBest: HTMLElement;
  private readonly btnDailyModalPlay: HTMLButtonElement;
  private readonly inputSeedCode: HTMLInputElement;
  private readonly btnPlayCustomSeed: HTMLButtonElement;
  private readonly leaderboardList: HTMLElement;
  private readonly leaderboardCount: HTMLElement;

  // Cached state for minimal-churn diffing at 60fps
  private lastProfile: SaveProfile | null = null;
  private lastShareCode = '';
  private lastPhase: GamePhase | null = null;
  private lastMode: 'standard' | 'daily' | null = null;
  private lastWave = -1;
  private lastScore = -1;
  private lastRunCash = -1;
  private lastBallsStatusText = '';
  private lastFeverActive: boolean | null = null;
  private lastFeverPct = -1;
  private lastFeverTagText = '';
  private lastComboText = '';
  private lastComboHot: boolean | null = null;
  private lastDangerLevel: number = -1;
  private lastMuted: boolean | null = null;
  private lastAimBallsText = '';
  private lastAimGadgetsText = '';
  private lastSelectedGadgetKey = '';
  private lastFiringBallText = '';
  private lastSpeed: number = -1;
  private lastDraftKey = '';
  private lastTitleStatsKey = '';
  private lastCanAfford: boolean | null = null;
  private lastGameOverKey = '';
  private lastWorkshopSig = '';
  private lastDailySig = '';

  constructor(callbacks: UICallbacks) {
    this.callbacks = callbacks;

    this.stage = byId<HTMLElement>('stage');
    this.canvas = byId<HTMLCanvasElement>('game-canvas');

    const hudGlassEl = this.stage.querySelector<HTMLElement>('.hud-glass');
    if (!hudGlassEl) {
      throw new Error('GameUI: missing .hud-glass element');
    }
    this.hudGlass = hudGlassEl;

    this.hudWave = byId<HTMLElement>('hud-wave');
    this.hudModeBadge = byId<HTMLElement>('hud-mode-badge');
    this.hudScore = byId<HTMLElement>('hud-score');
    this.hudCash = byId<HTMLElement>('hud-cash');
    this.hudBallsStatus = byId<HTMLElement>('hud-balls-status');
    this.hudFeverFill = byId<HTMLElement>('hud-fever-fill');
    this.hudFeverTag = byId<HTMLElement>('hud-fever-tag');
    this.hudCombo = byId<HTMLElement>('hud-combo');
    this.btnMute = byId<HTMLButtonElement>('btn-mute');
    this.iconSoundOn = this.btnMute.querySelector<SVGElement>('.icon-sound-on')!;
    this.iconSoundOff = this.btnMute.querySelector<SVGElement>('.icon-sound-off')!;
    this.btnHome = byId<HTMLButtonElement>('btn-home');

    this.hudBottom = byId<HTMLElement>('hud-bottom');
    this.dockAiming = byId<HTMLElement>('dock-aiming');
    this.dockFiring = byId<HTMLElement>('dock-firing');
    this.aimBallsChip = byId<HTMLElement>('aim-balls-chip');
    this.aimGadgetsChip = byId<HTMLElement>('aim-gadgets-chip');
    this.aimHintText = byId<HTMLElement>('aim-hint-text');
    this.btnRotateGadget = byId<HTMLButtonElement>('btn-rotate-gadget');
    this.firingBallBadge = byId<HTMLElement>('firing-ball-badge');
    this.firingBallText = byId<HTMLElement>('firing-ball-text');
    this.btnSpeed = byId<HTMLButtonElement>('btn-speed');
    this.btnRecall = byId<HTMLButtonElement>('btn-recall');

    this.toastEl = byId<HTMLElement>('toast');

    this.overlayTitle = byId<HTMLElement>('overlay-title');
    this.overlayDraft = byId<HTMLElement>('overlay-draft');
    this.overlayGameOver = byId<HTMLElement>('overlay-gameover');

    this.titleBestScore = byId<HTMLElement>('title-best-score');
    this.titleBankCash = byId<HTMLElement>('title-bank-cash');
    this.titleBestBalls = byId<HTMLElement>('title-best-balls');
    this.btnPlayStandard = byId<HTMLButtonElement>('btn-play-standard');
    this.btnPlayDaily = byId<HTMLButtonElement>('btn-play-daily');
    this.btnOpenWorkshop = byId<HTMLButtonElement>('btn-open-workshop');
    this.btnOpenDaily = byId<HTMLButtonElement>('btn-open-daily');
    this.workshopAffordDot = byId<HTMLElement>('workshop-afford-dot');

    this.draftWavePill = byId<HTMLElement>('draft-wave-pill');
    this.draftCardsList = byId<HTMLElement>('draft-cards-list');

    this.goNewBest = byId<HTMLElement>('go-new-best');
    this.goModeSub = byId<HTMLElement>('go-mode-sub');
    this.goRecordGap = byId<HTMLElement>('go-record-gap');
    this.goScore = byId<HTMLElement>('go-score');
    this.goWave = byId<HTMLElement>('go-wave');
    this.goPeakBalls = byId<HTMLElement>('go-peak-balls');
    this.goCash = byId<HTMLElement>('go-cash');
    this.goShareCode = byId<HTMLElement>('go-share-code');
    this.btnCopyShare = byId<HTMLButtonElement>('btn-copy-share');
    this.btnRestart = byId<HTMLButtonElement>('btn-restart');
    this.btnGameOverWorkshop = byId<HTMLButtonElement>('btn-gameover-workshop');
    this.goWorkshopAffordDot = byId<HTMLElement>('go-workshop-afford-dot');
    this.btnReturnTitle = byId<HTMLButtonElement>('btn-return-title');

    this.modalWorkshop = byId<HTMLElement>('modal-workshop');
    this.workshopCash = byId<HTMLElement>('workshop-cash');
    this.workshopList = byId<HTMLElement>('workshop-list');
    this.btnCloseWorkshop = byId<HTMLButtonElement>('btn-close-workshop');

    this.modalDaily = byId<HTMLElement>('modal-daily');
    this.btnCloseDaily = byId<HTMLButtonElement>('btn-close-daily');
    this.dailyTodaySeed = byId<HTMLElement>('daily-today-seed');
    this.dailyTodayBest = byId<HTMLElement>('daily-today-best');
    this.btnDailyModalPlay = byId<HTMLButtonElement>('btn-daily-modal-play');
    this.inputSeedCode = byId<HTMLInputElement>('input-seed-code');
    this.btnPlayCustomSeed = byId<HTMLButtonElement>('btn-play-custom-seed');
    this.leaderboardList = byId<HTMLElement>('leaderboard-list');
    this.leaderboardCount = byId<HTMLElement>('leaderboard-count');

    this.bindEvents();
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  public sync(snapshot: GameSnapshot, profile: SaveProfile, extra?: UISyncExtra): void {
    this.lastProfile = profile;

    // 1. Phase & Overlays transition
    if (snapshot.phase !== this.lastPhase) {
      this.lastPhase = snapshot.phase;
      this.stage.dataset.phase = snapshot.phase;

      this.overlayTitle.classList.toggle('hidden', snapshot.phase !== 'title');
      this.overlayDraft.classList.toggle('hidden', snapshot.phase !== 'draft');
      this.overlayGameOver.classList.toggle('hidden', snapshot.phase !== 'gameover');

      const showDock = snapshot.phase === 'aiming' || snapshot.phase === 'firing';
      this.hudBottom.classList.toggle('hidden', !showDock);
      this.dockAiming.classList.toggle('hidden', snapshot.phase !== 'aiming');
      this.dockFiring.classList.toggle('hidden', snapshot.phase !== 'firing');

      if (snapshot.phase !== 'draft') {
        this.lastDraftKey = '';
      }
      if (snapshot.phase !== 'gameover') {
        this.lastGameOverKey = '';
      }
    }

    // 2. Top HUD updates (diffed per field)
    if (snapshot.wave !== this.lastWave) {
      this.lastWave = snapshot.wave;
      this.hudWave.textContent = `波次 ${formatWave(snapshot.wave)}`;
    }

    if (snapshot.mode !== this.lastMode) {
      this.lastMode = snapshot.mode;
      this.hudModeBadge.classList.toggle('hidden', snapshot.mode !== 'daily');
    }

    const flooredScore = Math.floor(snapshot.score);
    if (flooredScore !== this.lastScore) {
      this.lastScore = flooredScore;
      this.hudScore.textContent = formatNum(flooredScore);
    }

    const flooredCash = Math.floor(snapshot.runCash);
    if (flooredCash !== this.lastRunCash) {
      this.lastRunCash = flooredCash;
      this.hudCash.textContent = `$ ${formatNum(flooredCash)}`;
    }

    const ballsStatusText = this.buildHudBallsText(snapshot);
    if (ballsStatusText !== this.lastBallsStatusText) {
      this.lastBallsStatusText = ballsStatusText;
      this.hudBallsStatus.textContent = ballsStatusText;
    }

    const feverPct = snapshot.feverActive
      ? 100
      : Math.max(0, Math.min(100, Math.round(snapshot.feverProgress * 100)));
    if (feverPct !== this.lastFeverPct) {
      this.lastFeverPct = feverPct;
      this.hudFeverFill.style.width = `${feverPct}%`;
    }

    const feverTagText = snapshot.feverActive
      ? `FEVER ${snapshot.feverMultiplier.toFixed(1)}×`
      : 'FEVER';
    if (feverTagText !== this.lastFeverTagText) {
      this.lastFeverTagText = feverTagText;
      this.hudFeverTag.textContent = feverTagText;
    }

    if (snapshot.feverActive !== this.lastFeverActive) {
      this.lastFeverActive = snapshot.feverActive;
      this.hudGlass.classList.toggle('is-fever', snapshot.feverActive);
      this.firingBallBadge.classList.toggle('is-fever', snapshot.feverActive);
    }

    if (snapshot.dangerLevel !== this.lastDangerLevel) {
      this.lastDangerLevel = snapshot.dangerLevel;
      this.hudGlass.classList.toggle('is-danger', snapshot.dangerLevel >= 1);
      this.hudGlass.classList.toggle('is-critical', snapshot.dangerLevel >= 2);
    }

    const comboText = snapshot.combo > 0 ? `连击 ×${snapshot.combo}` : `峰值 ${snapshot.peakBalls}球`;
    if (comboText !== this.lastComboText) {
      this.lastComboText = comboText;
      this.hudCombo.textContent = comboText;
    }
    const comboHot = snapshot.combo >= 25;
    if (comboHot !== this.lastComboHot) {
      this.lastComboHot = comboHot;
      this.hudCombo.classList.toggle('is-hot', comboHot);
    }

    if (profile.muted !== this.lastMuted) {
      this.lastMuted = profile.muted;
      this.btnMute.classList.toggle('is-muted', profile.muted);
      this.btnMute.setAttribute('aria-pressed', String(profile.muted));
      this.iconSoundOn.classList.toggle('hidden', profile.muted);
      this.iconSoundOff.classList.toggle('hidden', !profile.muted);
    }

    // 3. Bottom Dock updates
    if (snapshot.phase === 'aiming') {
      const aimBallsText = `弹珠 ×${snapshot.totalLaunchBalls}`;
      if (aimBallsText !== this.lastAimBallsText) {
        this.lastAimBallsText = aimBallsText;
        this.aimBallsChip.textContent = aimBallsText;
      }

      const aimGadgetsText = `已部署 ${snapshot.gadgetsCount} 机关`;
      if (aimGadgetsText !== this.lastAimGadgetsText) {
        this.lastAimGadgetsText = aimGadgetsText;
        this.aimGadgetsChip.textContent = aimGadgetsText;
      }

      const selLabel = extra?.selectedGadgetLabel ?? '';
      const selRotatable = Boolean(extra?.selectedGadgetRotatable);
      const selKey = `${selLabel}|${selRotatable ? '1' : '0'}`;
      if (selKey !== this.lastSelectedGadgetKey) {
        this.lastSelectedGadgetKey = selKey;
        this.btnRotateGadget.classList.toggle('hidden', !selRotatable);
        this.aimHintText.classList.toggle('hidden', selRotatable);
        if (!selRotatable) {
          this.aimHintText.textContent = selLabel
            ? '拖动调位 · 空白处瞄准'
            : '拖动机关调位 · 空白处瞄准';
        }
      }
    } else if (snapshot.phase === 'firing') {
      const liveBalls = Math.max(0, Math.floor(snapshot.activeBalls));
      const firingText = snapshot.feverActive
        ? `⚡ ${liveBalls} 球狂炸 · ${snapshot.feverMultiplier.toFixed(1)}×`
        : liveBalls >= 30
          ? `⚡ ${liveBalls} 球狂炸`
          : `⚡ ${liveBalls} 球弹射中`;
      if (firingText !== this.lastFiringBallText) {
        this.lastFiringBallText = firingText;
        this.firingBallText.textContent = firingText;
      }

      if (snapshot.speedMult !== this.lastSpeed) {
        this.lastSpeed = snapshot.speedMult;
        this.btnSpeed.textContent = `${snapshot.speedMult}×`;
        this.btnSpeed.dataset.speed = String(snapshot.speedMult);
      }
    }

    // 4. Affordable workshop indicator dot
    const canAfford = hasAffordableUpgrade(profile);
    if (canAfford !== this.lastCanAfford) {
      this.lastCanAfford = canAfford;
      this.workshopAffordDot.classList.toggle('hidden', !canAfford);
      this.goWorkshopAffordDot.classList.toggle('hidden', !canAfford);
    }

    // 5. Title overlay stats
    if (snapshot.phase === 'title') {
      const titleKey = `${profile.bestScore}|${profile.bankCash}|${profile.bestMaxBalls}`;
      if (titleKey !== this.lastTitleStatsKey) {
        this.lastTitleStatsKey = titleKey;
        this.titleBestScore.textContent = formatNum(profile.bestScore);
        this.titleBankCash.textContent = `$${formatNum(profile.bankCash)}`;
        this.titleBestBalls.textContent = `${formatNum(profile.bestMaxBalls)}`;
      }
    }

    // 6. Draft 3-choice cards
    if (snapshot.phase === 'draft') {
      const draftKey = `${snapshot.wave}|${snapshot.draftCards.map((c) => c.id).join(',')}`;
      if (draftKey !== this.lastDraftKey) {
        this.lastDraftKey = draftKey;
        this.draftWavePill.textContent = `WAVE ${formatWave(Math.max(1, snapshot.wave - 1))} CLEAR`;
        this.renderDraftCards(snapshot.draftCards);
      }
    }

    // 7. Game Over battle report
    if (snapshot.phase === 'gameover') {
      const isNewBest = Boolean(extra?.isNewBest);
      const prevBest = Math.max(0, Math.floor(extra?.prevBestScore ?? 0));
      const goKey = `${snapshot.score}|${snapshot.wave}|${snapshot.peakBalls}|${snapshot.runCash}|${snapshot.shareCode}|${isNewBest ? 1 : 0}|${prevBest}`;
      if (goKey !== this.lastGameOverKey) {
        this.lastGameOverKey = goKey;
        this.lastShareCode = snapshot.shareCode;
        this.goNewBest.classList.toggle('hidden', !isNewBest);
        this.goModeSub.textContent = `${snapshot.mode === 'daily' ? '每日种子' : '经典模式'} · ${snapshot.seed}`;
        this.goScore.textContent = formatNum(snapshot.score);
        this.goWave.textContent = `第 ${snapshot.wave} 波`;
        this.goPeakBalls.textContent = `${formatNum(snapshot.peakBalls)} 球`;
        this.goCash.textContent = `+$${formatNum(snapshot.runCash)}`;
        this.goShareCode.textContent = snapshot.shareCode;

        this.goRecordGap.classList.toggle('is-new-best', isNewBest);
        if (isNewBest && prevBest > 0) {
          this.goRecordGap.textContent = `★ 刷新最高纪录！超越原纪录 +${formatNum(snapshot.score - prevBest)} 分`;
        } else if (isNewBest) {
          this.goRecordGap.textContent = `★ 创立全新最高纪录：${formatNum(snapshot.score)} 分！`;
        } else if (prevBest === 0 && snapshot.score === 0) {
          this.goRecordGap.textContent = '尚无历史纪录 · 瞄准裂变门打出第一笔高分！';
        } else if (prevBest === snapshot.score) {
          this.goRecordGap.textContent = `追平历史最高纪录（${formatNum(prevBest)} 分），再破 1 砖即刷新！`;
        } else {
          const gap = Math.max(1, prevBest - snapshot.score);
          this.goRecordGap.textContent = `距历史最高纪录（${formatNum(prevBest)} 分）仅差 ${formatNum(gap)} 分`;
        }
      }
      this.hideToast();
    }

    // 8. Keep open modals live-updated when profile changes (e.g. after buying an upgrade)
    if (!this.modalWorkshop.classList.contains('hidden')) {
      const sig = workshopSignature(profile);
      if (sig !== this.lastWorkshopSig) {
        this.renderWorkshop(profile);
      }
    }
    if (!this.modalDaily.classList.contains('hidden')) {
      const sig = dailySignature(profile);
      if (sig !== this.lastDailySig) {
        this.renderDailyModal(profile);
      }
    }
  }

  public hideToast(): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toastEl.classList.remove('is-visible');
  }

  public showToast(msg: string, tone: 'info' | 'gold' | 'danger' = 'info'): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('tone-info', 'tone-gold', 'tone-danger', 'is-visible');
    this.toastEl.classList.add(`tone-${tone}`);

    // Force reflow so repeated toasts animate cleanly
    void this.toastEl.offsetWidth;
    this.toastEl.classList.add('is-visible');

    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('is-visible');
      this.toastTimer = null;
    }, 1700);
  }

  public openWorkshop(profile: SaveProfile): void {
    this.lastProfile = profile;
    this.modalDaily.classList.add('hidden');
    this.renderWorkshop(profile);
    this.modalWorkshop.classList.remove('hidden');
  }

  public openDailyModal(profile: SaveProfile): void {
    this.lastProfile = profile;
    this.modalWorkshop.classList.add('hidden');
    this.renderDailyModal(profile);
    this.modalDaily.classList.remove('hidden');
  }

  public closeAllModals(): void {
    this.modalWorkshop.classList.add('hidden');
    this.modalDaily.classList.add('hidden');
  }

  private buildHudBallsText(snapshot: GameSnapshot): string {
    if (snapshot.phase === 'firing') {
      const live = Math.max(0, Math.floor(snapshot.activeBalls));
      const queued = Math.max(0, Math.floor(snapshot.queuedBalls));
      if (queued > 0) {
        return `⚡ ${live}球 (+${queued})`;
      }
      return `⚡ ${live} 球连击中`;
    }
    return `● ${snapshot.totalLaunchBalls} 弹珠待发`;
  }

  private renderDraftCards(cards: DraftCard[]): void {
    const html = cards
      .map((card) => {
        const rarityLabel = RARITY_LABELS[card.rarity];
        return `
          <button
            type="button"
            class="draft-card rarity-${card.rarity}"
            data-card-id="${escapeHtml(card.id)}"
            style="--card-accent: ${escapeHtml(card.accent)}"
          >
            <div class="draft-icon-box" aria-hidden="true">${escapeHtml(card.icon)}</div>
            <div class="draft-body">
              <div class="draft-top-line">
                <span class="draft-card-title">${escapeHtml(card.title)}</span>
                <div class="draft-pills">
                  <span class="draft-badge-pill">${escapeHtml(card.badge)}</span>
                  <span class="draft-rarity-pill rarity-${card.rarity}">${rarityLabel}</span>
                </div>
              </div>
              <p class="draft-card-desc">${escapeHtml(card.desc)}</p>
            </div>
          </button>
        `;
      })
      .join('');

    this.draftCardsList.innerHTML = html;
  }

  private renderWorkshop(profile: SaveProfile): void {
    this.lastWorkshopSig = workshopSignature(profile);
    this.workshopCash.textContent = `印钞金库: $${formatNum(profile.bankCash)}`;

    const html = WORKSHOP_UPGRADES.map((def) => {
      const lv = profile.upgrades[def.key] ?? 0;
      const isMax = lv >= def.maxLevel;
      const cost = getWorkshopCost(def, lv);
      const canBuy = !isMax && profile.bankCash >= cost;

      let pips = '';
      for (let i = 0; i < def.maxLevel; i++) {
        pips += `<span class="workshop-pip${i < lv ? ' is-filled' : ''}"></span>`;
      }

      const btnLabel = isMax ? '已满级' : `$${formatNum(cost)} 升级`;
      const btnClass = isMax ? 'btn-buy-upgrade is-max' : 'btn-buy-upgrade';

      return `
        <div class="workshop-item" style="--up-accent: ${escapeHtml(def.accent)}">
          <div class="workshop-icon" aria-hidden="true">${escapeHtml(def.icon)}</div>
          <div class="workshop-info">
            <div class="workshop-top-row">
              <span class="workshop-name">${escapeHtml(def.title)}</span>
              <span class="workshop-lv">Lv.${lv}/${def.maxLevel}</span>
            </div>
            <div class="workshop-pips" aria-hidden="true">${pips}</div>
            <p class="workshop-desc">${escapeHtml(def.desc(lv))}</p>
          </div>
          <button
            type="button"
            class="${btnClass}"
            data-upgrade-key="${escapeHtml(def.key)}"
            ${canBuy ? '' : 'disabled'}
          >${btnLabel}</button>
        </div>
      `;
    }).join('');

    this.workshopList.innerHTML = html;
  }

  private renderDailyModal(profile: SaveProfile): void {
    this.lastDailySig = dailySignature(profile);
    const todaySeed = getTodaySeedString();
    this.dailyTodaySeed.textContent = todaySeed;

    const todayBest = profile.dailyBest[todaySeed];
    if (todayBest) {
      this.dailyTodayBest.textContent = `今日最高 ${formatNum(todayBest.score)} 分 · 第${todayBest.wave}波 · ${todayBest.maxBalls}球`;
    } else {
      this.dailyTodayBest.textContent = '今日尚未留下战绩，立即冲榜！';
    }

    const entries = profile.history.slice(0, 6);
    this.leaderboardCount.textContent = entries.length > 0 ? `TOP ${entries.length}` : 'TOP 6';

    if (entries.length === 0) {
      this.leaderboardList.innerHTML = `<div class="lb-empty">暂无本地战绩，完成一局即可上榜！</div>`;
      return;
    }

    this.leaderboardList.innerHTML = entries
      .map((entry, idx) => {
        const rank = idx + 1;
        const rankClass = rank <= 3 ? `lb-rank rank-${rank}` : 'lb-rank';
        const modeClass = entry.mode === 'daily' ? 'lb-mode mode-daily' : 'lb-mode mode-standard';
        const modeText = entry.mode === 'daily' ? '每日' : '经典';
        return `
          <div class="lb-row">
            <span class="${rankClass}">#${rank}</span>
            <div class="lb-main">
              <span class="lb-score">${formatNum(entry.score)}</span>
              <span class="lb-meta">第${entry.wave}波 · 峰值${entry.maxBalls}球 · ${escapeHtml(entry.seed)}</span>
            </div>
            <span class="${modeClass}">${modeText}</span>
            <button
              type="button"
              class="btn-lb-copy"
              data-copy-code="${escapeHtml(entry.code)}"
            >复制码</button>
          </div>
        `;
      })
      .join('');
  }

  private handleCustomSeedSubmit(): void {
    const raw = this.inputSeedCode.value;
    const parsed = parseShareCode(raw);
    if (!parsed.valid || !parsed.seed) {
      this.showToast('分享码或种子格式无效，请检查后重试', 'danger');
      return;
    }
    this.inputSeedCode.value = '';
    this.closeAllModals();
    if (parsed.score !== undefined && parsed.wave !== undefined) {
      this.showToast(
        `已载入种子 ${parsed.seed}（目标 ${formatNum(parsed.score)} 分）`,
        'gold'
      );
    } else {
      this.showToast(`已载入种子 ${parsed.seed}，同局开战！`, 'info');
    }
    this.callbacks.onStartCustomSeed(parsed.seed);
  }

  private bindEvents(): void {
    // Title CTA actions
    this.btnPlayStandard.addEventListener('click', () => {
      this.closeAllModals();
      this.callbacks.onStartStandard();
    });

    this.btnPlayDaily.addEventListener('click', () => {
      this.closeAllModals();
      this.callbacks.onStartDaily();
    });

    this.btnOpenWorkshop.addEventListener('click', () => {
      if (this.lastProfile) {
        this.openWorkshop(this.lastProfile);
      }
    });

    this.btnOpenDaily.addEventListener('click', () => {
      if (this.lastProfile) {
        this.openDailyModal(this.lastProfile);
      }
    });

    // Top HUD buttons
    this.btnMute.addEventListener('click', () => {
      this.callbacks.onToggleMute();
    });

    this.btnHome.addEventListener('click', () => {
      this.closeAllModals();
      this.callbacks.onReturnTitle();
    });

    // Bottom Dock buttons
    this.btnRotateGadget.addEventListener('click', () => {
      this.callbacks.onRotateSelectedGadget();
    });

    this.btnSpeed.addEventListener('click', () => {
      this.callbacks.onCycleSpeed();
    });

    this.btnRecall.addEventListener('click', () => {
      this.callbacks.onRecallBalls();
    });

    // Draft card selection (delegated)
    this.draftCardsList.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const cardBtn = target?.closest<HTMLButtonElement>('[data-card-id]');
      if (!cardBtn) return;
      const cardId = cardBtn.dataset.cardId as CardId | undefined;
      if (cardId) {
        this.callbacks.onPickCard(cardId);
      }
    });

    // Game Over actions
    this.btnCopyShare.addEventListener('click', () => {
      const code = this.lastShareCode || this.goShareCode.textContent || '';
      void copyTextToClipboard(code).then((ok) => {
        if (ok) {
          this.showToast('已复制战绩分享码！快发给好友 PK', 'gold');
        } else {
          this.showToast('复制失败，请长按分享码手动复制', 'danger');
        }
      });
    });

    this.btnRestart.addEventListener('click', () => {
      this.closeAllModals();
      this.callbacks.onRestart();
    });

    this.btnGameOverWorkshop.addEventListener('click', () => {
      if (this.lastProfile) {
        this.openWorkshop(this.lastProfile);
      }
    });

    this.btnReturnTitle.addEventListener('click', () => {
      this.closeAllModals();
      this.callbacks.onReturnTitle();
    });

    // Workshop modal events
    this.btnCloseWorkshop.addEventListener('click', () => {
      this.closeAllModals();
    });

    this.modalWorkshop.addEventListener('click', (e) => {
      if (e.target === this.modalWorkshop) {
        this.closeAllModals();
      }
    });

    this.workshopList.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest<HTMLButtonElement>('[data-upgrade-key]');
      if (!btn || btn.disabled) return;
      const key = btn.dataset.upgradeKey as keyof MetaUpgrades | undefined;
      if (key) {
        this.callbacks.onBuyUpgrade(key);
      }
    });

    // Daily & Leaderboard modal events
    this.btnCloseDaily.addEventListener('click', () => {
      this.closeAllModals();
    });

    this.modalDaily.addEventListener('click', (e) => {
      if (e.target === this.modalDaily) {
        this.closeAllModals();
      }
    });

    this.btnDailyModalPlay.addEventListener('click', () => {
      this.closeAllModals();
      this.callbacks.onStartDaily();
    });

    this.btnPlayCustomSeed.addEventListener('click', () => {
      this.handleCustomSeedSubmit();
    });

    this.inputSeedCode.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.handleCustomSeedSubmit();
      }
    });

    this.leaderboardList.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest<HTMLButtonElement>('[data-copy-code]');
      if (!btn) return;
      const code = btn.dataset.copyCode || '';
      void copyTextToClipboard(code).then((ok) => {
        if (ok) {
          this.showToast('已复制该局挑战码！', 'gold');
        } else {
          this.showToast('复制失败，请稍后重试', 'danger');
        }
      });
    });

    // Escape key closes open modals
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (
          !this.modalWorkshop.classList.contains('hidden') ||
          !this.modalDaily.classList.contains('hidden')
        ) {
          this.closeAllModals();
        }
      }
    });
  }
}
