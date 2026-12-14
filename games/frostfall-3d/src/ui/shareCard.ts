import {
  ACHIEVEMENT_DEFS,
  DIFFICULTY_PROFILES,
  FULL_MUTATOR_SCORE_MULT,
  MUTATOR_DEFS,
  computeMutatorScoreMult,
  formatGameHourClock,
  isFullMutatorCombo,
} from '../config';
import { createMulberry32, getTodayDateString, hashStringToSeed } from '../prng';
import { loadFrostfallStats } from '../storage';
import type {
  Frostfall3DStats,
  GameStateSnapshot,
  HighlightSnapshot,
  MutatorId,
  ShareCardLayout,
  SurvivalLogEntry,
} from '../types';

export const POSTCARD_WIDTH = 1080;
export const POSTCARD_HEIGHT = 1350;
export const CHRONICLE_HEIGHT = 1880;

const highlightImageCache = new Map<string, HTMLImageElement>();

export function preloadHighlightImages(highlights: readonly HighlightSnapshot[]): Promise<void> {
  if (typeof Image === 'undefined' || !highlights || highlights.length === 0) {
    return Promise.resolve();
  }
  const tasks: Promise<void>[] = [];
  for (const snap of highlights.slice(0, 3)) {
    if (!snap?.dataUrl) continue;
    const existing = highlightImageCache.get(snap.dataUrl);
    if (existing) {
      if (!existing.complete) {
        tasks.push(
          new Promise<void>((resolve) => {
            existing.addEventListener('load', () => resolve(), { once: true });
            existing.addEventListener('error', () => resolve(), { once: true });
          })
        );
      }
      continue;
    }
    const img = new Image();
    highlightImageCache.set(snap.dataUrl, img);
    tasks.push(
      new Promise<void>((resolve) => {
        img.addEventListener('load', () => resolve(), { once: true });
        img.addEventListener('error', () => resolve(), { once: true });
        img.src = snap.dataUrl;
      })
    );
  }
  return tasks.length > 0 ? Promise.all(tasks).then(() => undefined) : Promise.resolve();
}

const FONT_STACK =
  "'PingFang SC', 'SF Pro Display', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, sans-serif";
const MONO_FONT_STACK = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

interface EarnedBadge {
  icon: string;
  label: string;
  accent: string;
  bg: string;
  earned: boolean;
}

const CHRONICLE_TONE_STYLE: Record<
  SurvivalLogEntry['tone'],
  { dot: string; glow: string; pillBg: string; pillBorder: string; pillText: string; rowBg: string; priority: number }
> = {
  epic: {
    dot: '#facc15',
    glow: 'rgba(250, 204, 21, 0.55)',
    pillBg: 'rgba(133, 77, 14, 0.45)',
    pillBorder: 'rgba(250, 204, 21, 0.68)',
    pillText: '#fef08a',
    rowBg: 'rgba(113, 63, 18, 0.22)',
    priority: 52,
  },
  good: {
    dot: '#34d399',
    glow: 'rgba(52, 211, 153, 0.5)',
    pillBg: 'rgba(6, 78, 59, 0.46)',
    pillBorder: 'rgba(52, 211, 153, 0.6)',
    pillText: '#a7f3d0',
    rowBg: 'rgba(6, 78, 59, 0.16)',
    priority: 40,
  },
  warn: {
    dot: '#f43f5e',
    glow: 'rgba(244, 63, 94, 0.5)',
    pillBg: 'rgba(136, 19, 55, 0.46)',
    pillBorder: 'rgba(251, 113, 133, 0.62)',
    pillText: '#fecdd3',
    rowBg: 'rgba(136, 19, 55, 0.16)',
    priority: 34,
  },
  warm: {
    dot: '#fb923c',
    glow: 'rgba(251, 146, 60, 0.5)',
    pillBg: 'rgba(124, 45, 18, 0.46)',
    pillBorder: 'rgba(251, 146, 60, 0.6)',
    pillText: '#fed7aa',
    rowBg: 'rgba(124, 45, 18, 0.14)',
    priority: 28,
  },
  ice: {
    dot: '#38bdf8',
    glow: 'rgba(56, 189, 248, 0.48)',
    pillBg: 'rgba(12, 74, 110, 0.46)',
    pillBorder: 'rgba(56, 189, 248, 0.56)',
    pillText: '#bae6fd',
    rowBg: 'rgba(15, 29, 52, 0.44)',
    priority: 18,
  },
};

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function truncateTextToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (maxWidth <= 20) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  const ellW = ctx.measureText(ellipsis).width;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const slice = text.slice(0, mid);
    if (ctx.measureText(slice).width + ellW <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? `${text.slice(0, lo)}${ellipsis}` : ellipsis;
}

function isAchievementLogEntry(entry: SurvivalLogEntry): boolean {
  return (
    entry.title.includes('解锁成就') ||
    entry.title.includes('成就解锁') ||
    entry.title.startsWith('成就：') ||
    entry.title.startsWith('成就 ')
  );
}

export function selectChronicleHighlightEntries(
  entries: SurvivalLogEntry[],
  limit = 6
): SurvivalLogEntry[] {
  if (!entries || entries.length === 0) return [];
  if (entries.length <= limit) return entries.slice();

  const MAX_ACHIEVEMENT_ENTRIES = 2;
  const lastIdx = entries.length - 1;
  const scored = entries.map((entry, idx) => {
    const isAch = isAchievementLogEntry(entry);
    const toneScore = CHRONICLE_TONE_STYLE[entry.tone]?.priority ?? 18;
    const isStart = idx === 0;
    const isEnd = idx === lastIdx;
    const gameplayMilestoneBonus =
      !isAch &&
      (entry.title.includes('救援') ||
        entry.title.includes('胜利') ||
        entry.title.includes('通关') ||
        entry.title.includes('信号弹') ||
        entry.title.includes('升级') ||
        entry.title.includes('暖炉') ||
        entry.title.includes('营救') ||
        entry.title.includes('补给箱') ||
        entry.title.includes('雪下补给') ||
        entry.title.includes('风雪') ||
        entry.title.includes('雪橇') ||
        entry.title.includes('冰震') ||
        entry.title.includes('暴雪') ||
        entry.title.includes('寒潮') ||
        entry.title.includes('冰潮') ||
        entry.title.includes('雷达') ||
        entry.title.includes('空投'))
        ? 22
        : 0;
    const achAdjust = isAch ? -10 : 0;
    const score =
      toneScore +
      gameplayMilestoneBonus +
      achAdjust +
      (isEnd ? 65 : 0) +
      (isStart ? 46 : 0) +
      idx * 0.08;
    return { entry, idx, score, isAch };
  });

  scored.sort((a, b) => b.score - a.score);

  const picked: typeof scored = [];
  const skippedAch: typeof scored = [];
  let achCount = 0;

  for (const item of scored) {
    if (picked.length >= limit) break;
    if (item.isAch) {
      if (achCount < MAX_ACHIEVEMENT_ENTRIES) {
        picked.push(item);
        achCount++;
      } else {
        skippedAch.push(item);
      }
    } else {
      picked.push(item);
    }
  }

  for (const item of skippedAch) {
    if (picked.length >= limit) break;
    picked.push(item);
  }

  return picked.sort((a, b) => a.idx - b.idx).map((item) => item.entry);
}

function drawSnowCrystal(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  alpha: number,
  rotation = 0
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotation);
  ctx.strokeStyle = `rgba(186, 230, 253, ${alpha})`;
  ctx.lineWidth = Math.max(1.2, radius * 0.045);
  ctx.lineCap = 'round';

  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(cos * radius, sin * radius);
    ctx.stroke();

    // Two crystalline V-branches per arm
    for (const frac of [0.46, 0.74]) {
      const bx = cos * radius * frac;
      const by = sin * radius * frac;
      const bLen = radius * (frac === 0.46 ? 0.28 : 0.2);
      for (const side of [-1, 1]) {
        const ba = a + side * 0.65;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(ba) * bLen, by + Math.sin(ba) * bLen);
        ctx.stroke();
      }
    }
  }

  // Inner hexagon
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const px = Math.cos(a) * radius * 0.25;
    const py = Math.sin(a) * radius * 0.25;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

function drawAuroraRibbons(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const ribbons = [
    {
      y0: 195,
      y1: 110,
      y2: 260,
      y3: 140,
      c0: 'rgba(16, 185, 129, 0.0)',
      c1: 'rgba(45, 212, 191, 0.34)',
      c2: 'rgba(56, 189, 248, 0.28)',
      c3: 'rgba(16, 185, 129, 0.0)',
      width: 118,
    },
    {
      y0: 275,
      y1: 190,
      y2: 335,
      y3: 220,
      c0: 'rgba(56, 189, 248, 0.0)',
      c1: 'rgba(52, 211, 153, 0.26)',
      c2: 'rgba(129, 140, 248, 0.22)',
      c3: 'rgba(56, 189, 248, 0.0)',
      width: 96,
    },
    {
      y0: 130,
      y1: 215,
      y2: 95,
      y3: 205,
      c0: 'rgba(94, 234, 212, 0.0)',
      c1: 'rgba(94, 234, 212, 0.24)',
      c2: 'rgba(167, 139, 250, 0.18)',
      c3: 'rgba(94, 234, 212, 0.0)',
      width: 72,
    },
  ];

  ctx.save();
  for (const r of ribbons) {
    const grad = ctx.createLinearGradient(0, r.y0, w, r.y3);
    grad.addColorStop(0, r.c0);
    grad.addColorStop(0.28, r.c1);
    grad.addColorStop(0.7, r.c2);
    grad.addColorStop(1, r.c3);

    ctx.strokeStyle = grad;
    ctx.lineWidth = r.width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-60, r.y0);
    ctx.bezierCurveTo(w * 0.28, r.y1, w * 0.68, r.y2, w + 60, r.y3);
    ctx.stroke();

    // Subtle vertical aurora shimmer curtain strokes
    ctx.lineWidth = 2;
    for (let i = 0; i < 24; i++) {
      const t = i / 23;
      const x = t * w;
      const yBase = r.y0 * (1 - t) + r.y3 * t + Math.sin(t * Math.PI * 2.2) * 32;
      const curtainGrad = ctx.createLinearGradient(x, yBase - 80, x, yBase + 60);
      curtainGrad.addColorStop(0, 'rgba(94, 234, 212, 0)');
      curtainGrad.addColorStop(0.5, 'rgba(94, 234, 212, 0.075)');
      curtainGrad.addColorStop(1, 'rgba(94, 234, 212, 0)');
      ctx.strokeStyle = curtainGrad;
      ctx.beginPath();
      ctx.moveTo(x, yBase - 80);
      ctx.lineTo(x, yBase + 60);
      ctx.stroke();
    }
  }

  // Soft warm furnace horizon glow near bottom
  const bottomGlow = ctx.createRadialGradient(w * 0.5, h * 0.92, 40, w * 0.5, h * 0.92, 540);
  bottomGlow.addColorStop(0, 'rgba(249, 115, 22, 0.22)');
  bottomGlow.addColorStop(0.55, 'rgba(234, 88, 12, 0.07)');
  bottomGlow.addColorStop(1, 'rgba(10, 19, 34, 0)');
  ctx.fillStyle = bottomGlow;
  ctx.fillRect(0, h * 0.5, w, h * 0.5);
  ctx.restore();
}

function drawEmblem(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  ctx.save();
  ctx.translate(cx, cy);

  // Outer glowing halo
  const halo = ctx.createRadialGradient(0, 0, 12, 0, 0, 76);
  halo.addColorStop(0, 'rgba(251, 146, 60, 0.55)');
  halo.addColorStop(0.55, 'rgba(56, 189, 248, 0.22)');
  halo.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, 76, 0, Math.PI * 2);
  ctx.fill();

  // Hexagonal industrial brass shield
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 3;
    const px = Math.cos(a) * 52;
    const py = Math.sin(a) * 52;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  const shieldFill = ctx.createLinearGradient(-40, -50, 40, 50);
  shieldFill.addColorStop(0, '#132743');
  shieldFill.addColorStop(1, '#091426');
  ctx.fillStyle = shieldFill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
  ctx.stroke();

  // Stylized shelter silhouette + glowing furnace flame core
  ctx.beginPath();
  ctx.moveTo(-26, 16);
  ctx.lineTo(-26, -2);
  ctx.lineTo(0, -24);
  ctx.lineTo(26, -2);
  ctx.lineTo(26, 16);
  ctx.closePath();
  ctx.fillStyle = 'rgba(148, 210, 255, 0.16)';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#7dd3fc';
  ctx.stroke();

  // Warm flame teardrop in center
  const flame = ctx.createLinearGradient(0, -10, 0, 15);
  flame.addColorStop(0, '#fef08a');
  flame.addColorStop(0.55, '#fb923c');
  flame.addColorStop(1, '#ea580c');
  ctx.fillStyle = flame;
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.bezierCurveTo(13, 0, 11, 14, 0, 15);
  ctx.bezierCurveTo(-11, 14, -13, 0, 0, -11);
  ctx.fill();

  ctx.restore();
}

function getModeDisplay(state: GameStateSnapshot): {
  pillText: string;
  accent: string;
  border: string;
  bg: string;
} {
  if (state.difficulty === 'extreme') {
    return {
      pillText: '极寒硬核 -100°C · EXTREME',
      accent: '#fda4af',
      border: 'rgba(244, 63, 94, 0.72)',
      bg: 'rgba(136, 19, 55, 0.45)',
    };
  }
  if (state.difficulty === 'endless' || state.endless.active) {
    const waveSuffix =
      state.metrics.endlessWaveReached > 0 ? ` · 第${state.metrics.endlessWaveReached}波` : '';
    return {
      pillText: `无尽极寒${waveSuffix} · ENDLESS FROST`,
      accent: '#a7f3d0',
      border: 'rgba(45, 212, 191, 0.72)',
      bg: 'rgba(13, 78, 72, 0.48)',
    };
  }
  if (state.difficulty === 'daily') {
    const dateStr = state.dailySeed?.dateStr ?? getTodayDateString();
    const code = state.dailySeed?.code ?? 'BLZ-DAILY';
    return {
      pillText: `每日种子 ${dateStr} · ${code}`,
      accent: '#fde68a',
      border: 'rgba(251, 191, 36, 0.75)',
      bg: 'rgba(120, 53, 15, 0.48)',
    };
  }
  return {
    pillText: '标准 72h · STANDARD 72H',
    accent: '#bae6fd',
    border: 'rgba(96, 165, 250, 0.65)',
    bg: 'rgba(23, 52, 92, 0.48)',
  };
}

function computeBadges(state: GameStateSnapshot): EarnedBadge[] {
  const m = state.metrics;
  const won = state.mode === 'victory';
  const badges: EarnedBadge[] = [
    {
      icon: '🛷',
      label: '蒸汽雪橇',
      accent: '#fef3c7',
      bg: 'rgba(180, 83, 9, 0.42)',
      earned: m.sledBuilt,
    },
    {
      icon: '🚨',
      label: '信号弹锁定',
      accent: '#ffe4e6',
      bg: 'rgba(190, 18, 60, 0.42)',
      earned: m.flareLaunched,
    },
    {
      icon: '📡',
      label: '雷达校准',
      accent: '#ccfbf1',
      bg: 'rgba(15, 118, 110, 0.42)',
      earned: m.radarCalibrated,
    },
    {
      icon: '🔥',
      label: '热网大师',
      accent: '#ffedd5',
      bg: 'rgba(194, 65, 12, 0.42)',
      earned: m.braziersBuilt >= 2 || state.facilities.furnace >= 3,
    },
    {
      icon: '❄️',
      label: '-100°C 征服者',
      accent: '#e0f2fe',
      bg: 'rgba(3, 105, 161, 0.44)',
      earned: m.lowestOutsideTempC <= -98 || (state.difficulty === 'extreme' && won),
    },
    {
      icon: '📅',
      label: '每日种子徽章',
      accent: '#fef9c3',
      bg: 'rgba(161, 98, 7, 0.44)',
      earned: state.difficulty === 'daily' && (won || m.hoursSurvived >= 72),
    },
  ];
  if (m.endlessWaveReached > 0) {
    badges.push({
      icon: '🌌',
      label: `极夜第${m.endlessWaveReached}波`,
      accent: '#ddd6fe',
      bg: 'rgba(91, 33, 182, 0.44)',
      earned: true,
    });
  }
  return badges;
}

function drawChroniclePanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  entries: SurvivalLogEntry[],
  totalCount: number
): void {
  ctx.save();

  // Frosted chronicle card shell
  drawRoundedRect(ctx, x, y, w, h, 22);
  const panelBg = ctx.createLinearGradient(x, y, x, y + h);
  panelBg.addColorStop(0, 'rgba(10, 22, 41, 0.88)');
  panelBg.addColorStop(1, 'rgba(6, 14, 28, 0.94)');
  ctx.fillStyle = panelBg;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.34)';
  ctx.stroke();

  // Header title
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 22px ${FONT_STACK}`;
  ctx.fillStyle = '#bae6fd';
  const countSuffix = totalCount > 0 ? ` · 精选 ${entries.length}/${totalCount}` : '';
  ctx.fillText(`📜 72H 极寒编年史 · 关键生存日志${countSuffix}`, x + w * 0.5, y + 32);

  // Thin glowing header underline
  const ruleGrad = ctx.createLinearGradient(x + 60, 0, x + w - 60, 0);
  ruleGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
  ruleGrad.addColorStop(0.5, 'rgba(125, 211, 252, 0.34)');
  ruleGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
  ctx.strokeStyle = ruleGrad;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x + 48, y + 54);
  ctx.lineTo(x + w - 48, y + 54);
  ctx.stroke();

  if (entries.length === 0) {
    ctx.font = `600 20px ${FONT_STACK}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.8)';
    ctx.fillText('暂无生存日志记录 · 开启 72h 极寒守望将自动铭刻里程碑', x + w * 0.5, y + h * 0.56);
    ctx.restore();
    return;
  }

  const listTop = y + 66;
  const listBottom = y + h - 18;
  const availableH = listBottom - listTop;
  const rowGap = 6;
  const rowH = Math.min(44, Math.floor((availableH - rowGap * Math.max(0, entries.length - 1)) / Math.max(1, entries.length)));
  const totalListH = entries.length * rowH + Math.max(0, entries.length - 1) * rowGap;
  const startY = listTop + Math.max(0, Math.floor((availableH - totalListH) * 0.5));

  const spineX = x + 36;
  const pillX = spineX + 20;
  const pillW = 78;
  const pillH = Math.min(28, rowH - 10);
  const contentX = pillX + pillW + 14;
  const contentRight = x + w - 24;

  // Vertical glowing timeline spine
  if (entries.length > 1) {
    const firstCy = startY + rowH * 0.5;
    const lastCy = startY + (entries.length - 1) * (rowH + rowGap) + rowH * 0.5;
    const spineGrad = ctx.createLinearGradient(spineX, firstCy, spineX, lastCy);
    spineGrad.addColorStop(0, 'rgba(56, 189, 248, 0.72)');
    spineGrad.addColorStop(0.5, 'rgba(94, 234, 212, 0.65)');
    spineGrad.addColorStop(1, 'rgba(251, 146, 60, 0.82)');

    ctx.save();
    ctx.shadowColor = 'rgba(56, 189, 248, 0.45)';
    ctx.shadowBlur = 10;
    ctx.strokeStyle = spineGrad;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(spineX, firstCy);
    ctx.lineTo(spineX, lastCy);
    ctx.stroke();
    ctx.restore();
  }

  entries.forEach((entry, idx) => {
    const ry = startY + idx * (rowH + rowGap);
    const cy = ry + rowH * 0.5;
    const tone = CHRONICLE_TONE_STYLE[entry.tone] ?? CHRONICLE_TONE_STYLE.ice;

    // Subtle row pill card to right of spine
    drawRoundedRect(ctx, pillX - 6, ry + 1, contentRight - (pillX - 6) + 4, rowH - 2, 12);
    ctx.fillStyle = tone.rowBg;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(148, 210, 255, 0.12)';
    ctx.stroke();

    // Tone-colored node dot with halo on the spine
    ctx.save();
    ctx.beginPath();
    ctx.arc(spineX, cy, 10, 0, Math.PI * 2);
    ctx.fillStyle = tone.glow;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(spineX, cy, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = tone.dot;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();
    ctx.restore();

    // Time pill badge (HH:MM)
    drawRoundedRect(ctx, pillX, cy - pillH * 0.5, pillW, pillH, pillH * 0.5);
    ctx.fillStyle = tone.pillBg;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = tone.pillBorder;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 15px ${MONO_FONT_STACK}`;
    ctx.fillStyle = tone.pillText;
    ctx.fillText(entry.timeLabel || '00:00', pillX + pillW * 0.5, cy + 0.5);

    // Icon + Title (+ truncated detail if space allows)
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const titleStr = `${entry.icon} ${entry.title}`;
    ctx.font = `800 19px ${FONT_STACK}`;
    const maxTotalW = contentRight - contentX;

    if (entry.detail) {
      const titleW = ctx.measureText(titleStr).width;
      const clampedTitle = truncateTextToWidth(ctx, titleStr, Math.min(titleW, maxTotalW * 0.62));
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(clampedTitle, contentX, cy + 0.5);

      const actualTitleW = ctx.measureText(clampedTitle).width;
      const detailStartX = contentX + actualTitleW + 10;
      const detailMaxW = contentRight - detailStartX;
      if (detailMaxW > 64) {
        ctx.font = `600 16px ${FONT_STACK}`;
        ctx.fillStyle = 'rgba(203, 213, 225, 0.78)';
        const detailText = truncateTextToWidth(ctx, `· ${entry.detail}`, detailMaxW);
        ctx.fillText(detailText, detailStartX, cy + 0.5);
      }
    } else {
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(truncateTextToWidth(ctx, titleStr, maxTotalW), contentX, cy + 0.5);
    }
  });

  ctx.restore();
}

function formatMutatorsBadgeText(mutators: readonly MutatorId[], mult: number): string {
  const tags = mutators
    .map((id) => MUTATOR_DEFS[id])
    .filter(Boolean)
    .map((def) => `${def.icon} ${def.shortLabel}`);
  return `⚡ 挑战词条 ${mult.toFixed(2)}× · ${tags.join(' · ')}`;
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  const sw = img.naturalWidth;
  const sh = img.naturalHeight;
  if (sw <= 0 || sh <= 0) return;
  const srcRatio = sw / sh;
  const dstRatio = dw / dh;
  let sx = 0;
  let sy = 0;
  let cropW = sw;
  let cropH = sh;
  if (srcRatio > dstRatio) {
    cropW = sh * dstRatio;
    sx = (sw - cropW) * 0.5;
  } else {
    cropH = sw / dstRatio;
    sy = (sh - cropH) * 0.5;
  }
  ctx.drawImage(img, sx, sy, cropW, cropH, dx, dy, dw, dh);
}

function drawPolaroidFilmStrip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  highlights: readonly HighlightSnapshot[],
  onPendingImage: (url: string) => void
): void {
  ctx.save();

  // Frosted dark film-strip container
  drawRoundedRect(ctx, x, y, w, h, 22);
  const bg = ctx.createLinearGradient(x, y, x, y + h);
  bg.addColorStop(0, 'rgba(11, 23, 42, 0.9)');
  bg.addColorStop(1, 'rgba(6, 13, 27, 0.95)');
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.34)';
  ctx.stroke();

  const shown = highlights.slice(0, 3);

  // Subtle top film sprocket perforations
  ctx.fillStyle = 'rgba(148, 210, 255, 0.14)';
  const sprocketCount = 22;
  const sprocketStep = (w - 64) / sprocketCount;
  for (let i = 0; i < sprocketCount; i++) {
    const sx = x + 36 + i * sprocketStep;
    drawRoundedRect(ctx, sx, y + 8, 12, 5, 2);
    ctx.fill();
  }

  // Section header
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 21px ${FONT_STACK}`;
  ctx.fillStyle = '#fde68a';
  ctx.fillText(
    `🎞️ 极寒高光胶片 · 自动抓拍 ${shown.length}/3`,
    x + w * 0.5,
    y + 34
  );

  if (shown.length === 0) {
    ctx.font = `600 18px ${FONT_STACK}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.fillText('本局暂未抓拍高光画面', x + w * 0.5, y + h * 0.68);
    ctx.restore();
    return;
  }

  // Compute centered positions for 1, 2, or 3 Polaroid frames
  const frameW = 272;
  const frameH = 204;
  const count = shown.length;
  const frameGap = count === 3 ? 22 : 44;
  const totalW = count * frameW + (count - 1) * frameGap;
  const startX = x + (w - totalW) * 0.5;
  const frameCy = y + 54 + (h - 64) * 0.5;
  const tiltsDeg = count === 1 ? [-1.6] : count === 2 ? [-2.2, 1.8] : [-2.4, 1.3, -1.9];

  shown.forEach((snap, idx) => {
    const cx = startX + idx * (frameW + frameGap) + frameW * 0.5;
    const cy = frameCy + (idx === 1 && count === 3 ? -3 : 2);
    const angle = ((tiltsDeg[idx] ?? 0) * Math.PI) / 180;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    const fx = -frameW * 0.5;
    const fy = -frameH * 0.5;

    // Realistic Polaroid drop shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.62)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 9;
    drawRoundedRect(ctx, fx, fy, frameW, frameH, 8);
    const paperGrad = ctx.createLinearGradient(fx, fy, fx, fy + frameH);
    paperGrad.addColorStop(0, '#ffffff');
    paperGrad.addColorStop(1, '#f1f5f9');
    ctx.fillStyle = paperGrad;
    ctx.fill();
    ctx.restore();

    // Crisp outer paper border
    drawRoundedRect(ctx, fx, fy, frameW, frameH, 8);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.9)';
    ctx.stroke();

    // Subtle translucent tape strip at top center of Polaroid
    ctx.save();
    drawRoundedRect(ctx, -28, fy - 7, 56, 15, 3);
    ctx.fillStyle = idx % 2 === 0 ? 'rgba(253, 224, 71, 0.58)' : 'rgba(125, 211, 252, 0.52)';
    ctx.fill();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.stroke();
    ctx.restore();

    // Inner photo window
    const padSide = 12;
    const padTop = 12;
    const photoW = frameW - padSide * 2;
    const photoH = 148;
    const px = fx + padSide;
    const py = fy + padTop;

    ctx.save();
    drawRoundedRect(ctx, px, py, photoW, photoH, 4);
    ctx.clip();

    // Dark arctic fallback canvas inside window
    const fallbackGrad = ctx.createLinearGradient(px, py, px + photoW, py + photoH);
    fallbackGrad.addColorStop(0, '#0c1f3a');
    fallbackGrad.addColorStop(1, '#172554');
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(px, py, photoW, photoH);

    let drewPhoto = false;
    if (snap.dataUrl) {
      let img = highlightImageCache.get(snap.dataUrl);
      if (!img && typeof Image !== 'undefined') {
        img = new Image();
        highlightImageCache.set(snap.dataUrl, img);
        img.src = snap.dataUrl;
      }
      if (img && img.complete && img.naturalWidth > 0) {
        drawCoverImage(ctx, img, px, py, photoW, photoH);
        drewPhoto = true;
      } else if (img) {
        onPendingImage(snap.dataUrl);
      }
    }

    if (!drewPhoto) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 22px ${FONT_STACK}`;
      ctx.fillStyle = 'rgba(186, 230, 253, 0.72)';
      ctx.fillText('📸', px + photoW * 0.5, py + photoH * 0.46);
      ctx.font = `600 13px ${FONT_STACK}`;
      ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
      ctx.fillText('正在显影…', px + photoW * 0.5, py + photoH * 0.68);
    }

    // Subtle dark vignette at bottom of photo for film readability
    const vignette = ctx.createLinearGradient(px, py + photoH - 36, px, py + photoH);
    vignette.addColorStop(0, 'rgba(2, 6, 23, 0)');
    vignette.addColorStop(1, 'rgba(2, 6, 23, 0.56)');
    ctx.fillStyle = vignette;
    ctx.fillRect(px, py + photoH - 36, photoW, 36);

    // Film timecode stamp in corner
    const timecode = snap.timeLabel || formatGameHourClock(snap.hour);
    ctx.font = `800 13px ${MONO_FONT_STACK}`;
    const tcW = Math.max(54, ctx.measureText(timecode).width + 14);
    const tcH = 22;
    const tcX = px + photoW - tcW - 6;
    const tcY = py + photoH - tcH - 6;
    drawRoundedRect(ctx, tcX, tcY, tcW, tcH, 5);
    ctx.fillStyle = 'rgba(2, 6, 23, 0.76)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fde68a';
    ctx.fillText(timecode, tcX + tcW * 0.5, tcY + tcH * 0.5 + 0.5);

    ctx.restore(); // end clip

    // Subtle crisp inset frame border around photo
    drawRoundedRect(ctx, px, py, photoW, photoH, 4);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.18)';
    ctx.stroke();

    // Bottom Polaroid white margin caption
    const captionY = py + photoH + (frameH - padTop - photoH) * 0.5 + 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 16px ${FONT_STACK}`;
    ctx.fillStyle = '#1e293b';
    const caption = truncateTextToWidth(ctx, snap.label || '极寒瞬间', photoW);
    ctx.fillText(caption, 0, captionY);

    ctx.restore();
  });

  ctx.restore();
}

function drawMasterCrownSeal(
  ctx: CanvasRenderingContext2D,
  rightX: number,
  topY: number,
  victoriesCount: number
): void {
  const countSuffix = victoriesCount > 1 ? ` ×${victoriesCount}` : '';
  const sealText = `👑 ${FULL_MUTATOR_SCORE_MULT.toFixed(2)}× 满词条宗师${countSuffix}`;

  ctx.save();
  ctx.font = `900 18.5px ${FONT_STACK}`;
  const textW = ctx.measureText(sealText).width;
  const sealH = 42;
  const sealW = Math.min(346, Math.max(232, Math.ceil(textW + 38)));
  const x = rightX - sealW;
  const y = topY;
  const r = sealH * 0.5;

  // Warm metallic outer halo + dark espresso-gold pill fill
  ctx.save();
  ctx.shadowColor = 'rgba(251, 191, 36, 0.44)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 4;
  drawRoundedRect(ctx, x, y, sealW, sealH, r);
  const pillFill = ctx.createLinearGradient(x, y, x + sealW, y + sealH);
  pillFill.addColorStop(0, '#422507');
  pillFill.addColorStop(0.48, '#231304');
  pillFill.addColorStop(1, '#3d2206');
  ctx.fillStyle = pillFill;
  ctx.fill();
  ctx.restore();

  // Subtle diagonal metallic shimmer accent clipped inside pill
  ctx.save();
  drawRoundedRect(ctx, x, y, sealW, sealH, r);
  ctx.clip();
  const shimmer = ctx.createLinearGradient(x + 12, y - 4, x + sealW * 0.65, y + sealH);
  shimmer.addColorStop(0, 'rgba(254, 243, 199, 0.22)');
  shimmer.addColorStop(0.45, 'rgba(253, 224, 71, 0.08)');
  shimmer.addColorStop(0.55, 'rgba(253, 224, 71, 0)');
  shimmer.addColorStop(1, 'rgba(251, 191, 36, 0.09)');
  ctx.fillStyle = shimmer;
  ctx.fillRect(x, y, sealW, sealH);

  // Fine top specular highlight
  const topHighlight = ctx.createLinearGradient(x + 18, y, x + sealW - 18, y);
  topHighlight.addColorStop(0, 'rgba(255, 251, 235, 0)');
  topHighlight.addColorStop(0.35, 'rgba(254, 240, 138, 0.48)');
  topHighlight.addColorStop(0.65, 'rgba(255, 251, 235, 0.36)');
  topHighlight.addColorStop(1, 'rgba(255, 251, 235, 0)');
  ctx.fillStyle = topHighlight;
  ctx.fillRect(x + 16, y + 1.5, sealW - 32, 2);
  ctx.restore();

  // Gleaming metallic gold outer border
  drawRoundedRect(ctx, x, y, sealW, sealH, r);
  const borderGrad = ctx.createLinearGradient(x, y, x + sealW, y + sealH);
  borderGrad.addColorStop(0, '#fef08a');
  borderGrad.addColorStop(0.38, '#f59e0b');
  borderGrad.addColorStop(0.72, '#fde047');
  borderGrad.addColorStop(1, '#d97706');
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = borderGrad;
  ctx.stroke();

  // Inner fine champagne hairline bezel
  drawRoundedRect(ctx, x + 3, y + 3, sealW - 6, sealH - 6, r - 3);
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = 'rgba(254, 240, 138, 0.34)';
  ctx.stroke();

  // Metallic gold text
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const textGrad = ctx.createLinearGradient(x, y + 8, x, y + sealH - 8);
  textGrad.addColorStop(0, '#fffbeb');
  textGrad.addColorStop(0.55, '#fde047');
  textGrad.addColorStop(1, '#f59e0b');
  ctx.fillStyle = textGrad;
  const clamped = truncateTextToWidth(ctx, sealText, sealW - 26);
  ctx.fillText(clamped, x + sealW * 0.5, y + sealH * 0.5 + 0.5);

  // Subtle 4-point metallic star glint on top-right edge
  const sx = x + sealW - 14;
  const sy = y + 3;
  ctx.fillStyle = '#fffbeb';
  ctx.beginPath();
  ctx.moveTo(sx, sy - 6);
  ctx.lineTo(sx + 1.8, sy - 1.8);
  ctx.lineTo(sx + 6, sy);
  ctx.lineTo(sx + 1.8, sy + 1.8);
  ctx.lineTo(sx, sy + 6);
  ctx.lineTo(sx - 1.8, sy + 1.8);
  ctx.lineTo(sx - 6, sy);
  ctx.lineTo(sx - 1.8, sy - 1.8);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawDailyStreakSeal(
  ctx: CanvasRenderingContext2D,
  leftX: number,
  topY: number,
  dailyStreak: number
): void {
  const streakCount = Math.max(1, Math.floor(dailyStreak));
  const sealText = `🔥 连胜×${streakCount}`;

  ctx.save();
  ctx.font = `900 18.5px ${FONT_STACK}`;
  const textW = ctx.measureText(sealText).width;
  const sealH = 42;
  const sealW = Math.min(248, Math.max(156, Math.ceil(textW + 38)));
  const x = leftX;
  const y = topY;
  const r = sealH * 0.5;

  // Warm ember-flame outer halo + espresso-orange pill fill
  ctx.save();
  ctx.shadowColor = 'rgba(249, 115, 22, 0.48)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 4;
  drawRoundedRect(ctx, x, y, sealW, sealH, r);
  const pillFill = ctx.createLinearGradient(x, y, x + sealW, y + sealH);
  pillFill.addColorStop(0, '#4a1b06');
  pillFill.addColorStop(0.5, '#290f04');
  pillFill.addColorStop(1, '#431407');
  ctx.fillStyle = pillFill;
  ctx.fill();
  ctx.restore();

  // Subtle diagonal warm shimmer clipped inside pill
  ctx.save();
  drawRoundedRect(ctx, x, y, sealW, sealH, r);
  ctx.clip();
  const shimmer = ctx.createLinearGradient(x + 10, y - 4, x + sealW * 0.72, y + sealH);
  shimmer.addColorStop(0, 'rgba(255, 237, 213, 0.22)');
  shimmer.addColorStop(0.46, 'rgba(251, 146, 60, 0.1)');
  shimmer.addColorStop(0.56, 'rgba(251, 146, 60, 0)');
  shimmer.addColorStop(1, 'rgba(249, 115, 22, 0.12)');
  ctx.fillStyle = shimmer;
  ctx.fillRect(x, y, sealW, sealH);

  const topHighlight = ctx.createLinearGradient(x + 14, y, x + sealW - 14, y);
  topHighlight.addColorStop(0, 'rgba(255, 247, 237, 0)');
  topHighlight.addColorStop(0.35, 'rgba(253, 186, 116, 0.52)');
  topHighlight.addColorStop(0.65, 'rgba(255, 247, 237, 0.36)');
  topHighlight.addColorStop(1, 'rgba(255, 247, 237, 0)');
  ctx.fillStyle = topHighlight;
  ctx.fillRect(x + 14, y + 1.5, sealW - 28, 2);
  ctx.restore();

  // Glowing flame-amber outer border
  drawRoundedRect(ctx, x, y, sealW, sealH, r);
  const borderGrad = ctx.createLinearGradient(x, y, x + sealW, y + sealH);
  borderGrad.addColorStop(0, '#fed7aa');
  borderGrad.addColorStop(0.4, '#f97316');
  borderGrad.addColorStop(0.75, '#fbbf24');
  borderGrad.addColorStop(1, '#ea580c');
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = borderGrad;
  ctx.stroke();

  // Inner fine hairline bezel
  drawRoundedRect(ctx, x + 3, y + 3, sealW - 6, sealH - 6, r - 3);
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = 'rgba(254, 215, 170, 0.36)';
  ctx.stroke();

  // Flame-gold text
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const textGrad = ctx.createLinearGradient(x, y + 8, x, y + sealH - 8);
  textGrad.addColorStop(0, '#fff7ed');
  textGrad.addColorStop(0.55, '#fdba74');
  textGrad.addColorStop(1, '#fb923c');
  ctx.fillStyle = textGrad;
  const clamped = truncateTextToWidth(ctx, sealText, sealW - 24);
  ctx.fillText(clamped, x + sealW * 0.5, y + sealH * 0.5 + 0.5);

  ctx.restore();
}

export function renderSurvivalPostcard(
  canvas: HTMLCanvasElement,
  state: GameStateSnapshot,
  layout: ShareCardLayout = 'compact',
  highlights: readonly HighlightSnapshot[] = [],
  onImagesLoaded?: () => void,
  stats?: Frostfall3DStats
): void {
  const isChronicle = layout === 'chronicle';
  const W = POSTCARD_WIDTH;
  const H = isChronicle ? CHRONICLE_HEIGHT : POSTCARD_HEIGHT;

  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const m = state.metrics;
  const won = state.mode === 'victory';
  const resolvedStats = stats ?? loadFrostfallStats();
  const modeDisplay = getModeDisplay(state);
  const activeMutators = state.mutators ?? m.mutators ?? [];
  const mutatorMult =
    activeMutators.length > 0
      ? state.mutatorScoreMult && state.mutatorScoreMult > 1
        ? state.mutatorScoreMult
        : computeMutatorScoreMult(activeMutators)
      : 1;
  const hasMutators = activeMutators.length > 0;
  const fullMutatorVictories = resolvedStats.fullMutatorVictories ?? 0;
  const showMasterCrownSeal =
    fullMutatorVictories > 0 || (won && isFullMutatorCombo(activeMutators));
  const dailyStreak = Math.max(0, Math.floor(resolvedStats.dailyStreak ?? 0));

  // 1. Deep Polar Night Background
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#040914');
  bg.addColorStop(0.28, '#0a1b33');
  bg.addColorStop(0.68, '#0c2038');
  bg.addColorStop(1, '#06101e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 2. Aurora ribbons & warm horizon glow
  drawAuroraRibbons(ctx, W, H);

  // 3. Deterministic starfield & subtle drifting snow flecks
  const artRng = createMulberry32(
    hashStringToSeed(
      `${state.difficulty}:${m.score}:${m.hoursSurvived}:${state.dailySeed?.code ?? 'v15'}:${activeMutators.join(',')}:${layout}`
    )
  );
  const starCount = isChronicle ? 115 : 85;
  for (let i = 0; i < starCount; i++) {
    const sx = artRng() * W;
    const sy = artRng() * (H * 0.62);
    const r = 0.9 + artRng() * 2.1;
    const a = 0.16 + artRng() * 0.58;
    ctx.fillStyle = i % 5 === 0 ? `rgba(125, 211, 252, ${a})` : `rgba(241, 245, 249, ${a})`;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Geometric snow crystals in background corners
  drawSnowCrystal(ctx, 138, 152, 82, 0.14, 0.2);
  drawSnowCrystal(ctx, W - 122, 206, 98, 0.12, 0.55);
  drawSnowCrystal(ctx, W - 135, H - 190, 74, 0.1, 0.1);
  drawSnowCrystal(ctx, 118, H - 230, 62, 0.1, 0.4);

  // 5. Industrial Frostpunk Outer Frame + Brass Corner Brackets
  drawRoundedRect(ctx, 34, 34, W - 68, H - 68, 36);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.26)';
  ctx.stroke();

  drawRoundedRect(ctx, 48, 48, W - 96, H - 96, 28);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(251, 146, 60, 0.32)';
  ctx.stroke();

  // Brass rivets on the 4 corners
  const rivets: Array<[number, number]> = [
    [76, 76],
    [W - 76, 76],
    [76, H - 76],
    [W - 76, H - 76],
  ];
  for (const [rx, ry] of rivets) {
    ctx.beginPath();
    ctx.arc(rx, ry, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = '#fb923c';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 237, 213, 0.85)';
    ctx.stroke();
  }

  // 6. Top Emblem & Title Header
  const emblemY = isChronicle ? 114 : 124;
  drawEmblem(ctx, W * 0.5, emblemY);

  if (dailyStreak > 0) {
    drawDailyStreakSeal(ctx, 82, isChronicle ? 90 : 98, dailyStreak);
  }

  if (showMasterCrownSeal) {
    drawMasterCrownSeal(ctx, W - 82, isChronicle ? 90 : 98, fullMutatorVictories);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `800 21px ${FONT_STACK}`;
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText('FROSTFALL · LAST SHELTER 3D · v15.0', W * 0.5, isChronicle ? 190 : 204);

  // Gradient Main Title
  const titleY = isChronicle ? 242 : 258;
  const titleGrad = ctx.createLinearGradient(W * 0.25, titleY - 26, W * 0.75, titleY + 26);
  titleGrad.addColorStop(0, '#fff7ed');
  titleGrad.addColorStop(0.5, '#fdba74');
  titleGrad.addColorStop(1, '#7dd3fc');
  ctx.font = `900 ${isChronicle ? 56 : 60}px ${FONT_STACK}`;
  ctx.fillStyle = titleGrad;
  ctx.fillText('极寒72小时 3D', W * 0.5, titleY);

  // Mode Badge Pill
  ctx.font = `800 23px ${FONT_STACK}`;
  const pillMetrics = ctx.measureText(modeDisplay.pillText);
  const pillW = Math.min(W - 160, pillMetrics.width + 60);
  const pillH = isChronicle ? 42 : 46;
  const pillX = (W - pillW) * 0.5;
  const pillY = isChronicle ? 286 : 304;
  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH * 0.5);
  ctx.fillStyle = modeDisplay.bg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = modeDisplay.border;
  ctx.stroke();
  ctx.fillStyle = modeDisplay.accent;
  ctx.fillText(modeDisplay.pillText, W * 0.5, pillY + pillH * 0.5 + 1);

  // Challenge Mutators Pill (when >= 1 mutator is active)
  let afterPillsY = pillY + pillH;
  if (hasMutators) {
    const mutTextRaw = formatMutatorsBadgeText(activeMutators, mutatorMult);
    ctx.font = `800 19px ${FONT_STACK}`;
    const maxMutPillW = W - 150;
    const mutText = truncateTextToWidth(ctx, mutTextRaw, maxMutPillW - 44);
    const mutW = Math.min(maxMutPillW, ctx.measureText(mutText).width + 44);
    const mutH = 34;
    const mutX = (W - mutW) * 0.5;
    const mutY = afterPillsY + 8;

    drawRoundedRect(ctx, mutX, mutY, mutW, mutH, mutH * 0.5);
    const mutBg = ctx.createLinearGradient(mutX, mutY, mutX + mutW, mutY);
    mutBg.addColorStop(0, 'rgba(136, 19, 55, 0.56)');
    mutBg.addColorStop(0.5, 'rgba(154, 52, 18, 0.52)');
    mutBg.addColorStop(1, 'rgba(120, 53, 15, 0.56)');
    ctx.fillStyle = mutBg;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(251, 146, 60, 0.78)';
    ctx.stroke();

    ctx.fillStyle = '#fef3c7';
    ctx.fillText(mutText, W * 0.5, mutY + mutH * 0.5 + 0.5);
    afterPillsY = mutY + mutH;
  }

  // Outcome Headline Banner
  const headlineY = afterPillsY + (hasMutators ? 28 : 34);
  let headlineText: string;
  let headlineColor: string;
  if (won) {
    headlineText = '🚁 救援抵达 · 守住最后灯火';
    headlineColor = '#6ee7b7';
  } else if (m.endlessWaveReached > 0) {
    headlineText = `🌌 无尽极寒 · 坚守至第 ${m.endlessWaveReached} 波冰潮`;
    headlineColor = '#7dd3fc';
  } else {
    headlineText = '❄️ 极地暴雪生存档案';
    headlineColor = '#bae6fd';
  }
  ctx.font = `900 ${isChronicle ? 31 : 33}px ${FONT_STACK}`;
  ctx.fillStyle = headlineColor;
  ctx.fillText(headlineText, W * 0.5, headlineY);

  const subY = headlineY + (isChronicle ? 34 : 38);
  if (state.dailySeed) {
    ctx.font = `700 20px ${FONT_STACK}`;
    ctx.fillStyle = 'rgba(253, 230, 138, 0.9)';
    ctx.fillText(`今日天象主题：${state.dailySeed.tagline}`, W * 0.5, subY);
  } else {
    const profile = DIFFICULTY_PROFILES[state.difficulty];
    ctx.font = `600 19px ${FONT_STACK}`;
    ctx.fillStyle = 'rgba(203, 213, 225, 0.85)';
    ctx.fillText(profile.subtitle, W * 0.5, subY);
  }

  // 7. Hero Metrics Grid (2 x 2 large frosted industrial cards)
  const cardMarginX = 82;
  const gap = isChronicle ? 18 : 20;
  const cardW = (W - cardMarginX * 2 - gap) * 0.5;
  const cardH = isChronicle ? 142 : 154;
  const gridTop = subY + (isChronicle ? 26 : 30);

  const hoursVal = `${m.hoursSurvived.toFixed(1)}h`;
  const hoursSub =
    m.endlessWaveReached > 0
      ? `第 ${m.dayReached} 天 · 无尽 W${m.endlessWaveReached}`
      : `目标 72h · 第 ${m.dayReached} 天`;
  const diffMult = DIFFICULTY_PROFILES[state.difficulty].scoreMult;
  const scoreSub = hasMutators
    ? `${diffMult.toFixed(2)}× 模式 · ${mutatorMult.toFixed(2)}× 词条`
    : `${diffMult.toFixed(2)}× 模式倍率`;

  const heroCards = [
    {
      label: '存活时长',
      value: hoursVal,
      sub: hoursSub,
      color: '#fdba74',
      border: 'rgba(251, 146, 60, 0.55)',
    },
    {
      label: '总生存评分',
      value: m.score.toLocaleString('en-US'),
      sub: scoreSub,
      color: '#fde047',
      border: 'rgba(250, 204, 21, 0.55)',
    },
    {
      label: '幸存者存活',
      value: `${m.survivorsAlive} / ${state.survivors.length}`,
      sub: m.survivorsRescued > 0 ? `雪原成功营救 ${m.survivorsRescued} 人` : '坚守地下避难所',
      color: '#6ee7b7',
      border: 'rgba(52, 211, 153, 0.5)',
    },
    {
      label: '最低室外温度',
      value: `${Math.round(m.lowestOutsideTempC)}°C`,
      sub: m.lowestOutsideTempC <= -98 ? '极端极夜超低温记录' : '暴雪冷锋极端气温',
      color: '#7dd3fc',
      border: 'rgba(56, 189, 248, 0.55)',
    },
  ];

  heroCards.forEach((c, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = cardMarginX + col * (cardW + gap);
    const y = gridTop + row * (cardH + gap);

    drawRoundedRect(ctx, x, y, cardW, cardH, 22);
    const cardBg = ctx.createLinearGradient(x, y, x, y + cardH);
    cardBg.addColorStop(0, 'rgba(15, 29, 52, 0.84)');
    cardBg.addColorStop(1, 'rgba(8, 17, 32, 0.92)');
    ctx.fillStyle = cardBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = c.border;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = `700 ${isChronicle ? 20 : 21}px ${FONT_STACK}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(c.label, x + cardW * 0.5, y + (isChronicle ? 30 : 34));

    ctx.font = `900 ${isChronicle ? 50 : 54}px ${FONT_STACK}`;
    ctx.fillStyle = c.color;
    ctx.fillText(c.value, x + cardW * 0.5, y + (isChronicle ? 81 : 88));

    ctx.font = `600 ${isChronicle ? 17 : 18}px ${FONT_STACK}`;
    ctx.fillStyle = 'rgba(203, 213, 225, 0.78)';
    ctx.fillText(c.sub, x + cardW * 0.5, y + (isChronicle ? 120 : 130));
  });

  // 8. Secondary Telemetry Strip
  const stripY = gridTop + cardH * 2 + gap + (isChronicle ? 16 : 20);
  const stripW = W - cardMarginX * 2;
  const stripH = isChronicle ? 74 : 78;
  drawRoundedRect(ctx, cardMarginX, stripY, stripW, stripH, 18);
  ctx.fillStyle = 'rgba(11, 22, 40, 0.78)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.22)';
  ctx.stroke();

  const miniStats = [
    { label: '消耗煤炭', val: `${m.coalBurned}` },
    { label: '采集物资', val: `${m.resourcesGathered}` },
    { label: '室外暖炉', val: `${m.braziersBuilt}/4` },
    { label: '驱离雪狼', val: `${m.wolvesRepelled}` },
    { label: '设施升级', val: `${m.upgradesBuilt}` },
  ];
  const cellW = stripW / miniStats.length;
  miniStats.forEach((item, i) => {
    const cx = cardMarginX + cellW * (i + 0.5);
    if (i > 0) {
      ctx.strokeStyle = 'rgba(148, 210, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cardMarginX + cellW * i, stripY + 16);
      ctx.lineTo(cardMarginX + cellW * i, stripY + stripH - 16);
      ctx.stroke();
    }
    ctx.font = `800 25px ${FONT_STACK}`;
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(item.val, cx, stripY + stripH * 0.38);
    ctx.font = `600 15px ${FONT_STACK}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(item.label, cx, stripY + stripH * 0.75);
  });

  // 9. Earned Achievement Badges Panel
  const badgeTop = stripY + stripH + (isChronicle ? 16 : 20);
  const badgeBoxH = isChronicle ? 198 : 220;
  drawRoundedRect(ctx, cardMarginX, badgeTop, stripW, badgeBoxH, 22);
  ctx.fillStyle = 'rgba(9, 19, 35, 0.8)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.26)';
  ctx.stroke();

  const badges = computeBadges(state);
  const earnedCount = badges.filter((b) => b.earned).length;
  const unlockedAchievements = resolvedStats.achievements.length;
  const totalAchievements = ACHIEVEMENT_DEFS.length;
  ctx.font = `800 21px ${FONT_STACK}`;
  ctx.fillStyle = '#a7f3d0';
  ctx.fillText(
    `荣誉生存徽章 · 本局 ${earnedCount}/${badges.length} · 勋章 ${unlockedAchievements}/${totalAchievements}`,
    W * 0.5,
    badgeTop + (isChronicle ? 28 : 32)
  );

  const cols = 3;
  const bGapX = 16;
  const bGapY = isChronicle ? 11 : 13;
  const bPadX = 24;
  const bW = (stripW - bPadX * 2 - bGapX * (cols - 1)) / cols;
  const bH = isChronicle ? 56 : 64;
  const bStartY = badgeTop + (isChronicle ? 54 : 60);

  badges.slice(0, 6).forEach((b, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const bx = cardMarginX + bPadX + col * (bW + bGapX);
    const by = bStartY + row * (bH + bGapY);

    drawRoundedRect(ctx, bx, by, bW, bH, 16);
    if (b.earned) {
      ctx.fillStyle = b.bg;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.62)';
      ctx.stroke();
      ctx.fillStyle = b.accent;
    } else {
      ctx.fillStyle = 'rgba(30, 41, 59, 0.42)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.stroke();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.48)';
    }
    ctx.font = `800 ${isChronicle ? 20 : 22}px ${FONT_STACK}`;
    ctx.fillText(`${b.icon} ${b.label}`, bx + bW * 0.5, by + bH * 0.5 + 1);
  });

  // 9b. v11.0 Polaroid Film Strip + 72h Chronicle Log Extension (1080x1880 layout)
  let chronicleCount = 0;
  const pendingUrls = new Set<string>();
  if (isChronicle) {
    const polaroidTop = badgeTop + badgeBoxH + 16;
    const hasHighlights = highlights.length > 0;
    const polaroidH = hasHighlights ? 276 : 90;
    drawPolaroidFilmStrip(
      ctx,
      cardMarginX,
      polaroidTop,
      stripW,
      polaroidH,
      highlights,
      (url) => pendingUrls.add(url)
    );

    const curated = selectChronicleHighlightEntries(state.survivalLog ?? [], 6);
    chronicleCount = curated.length;
    const chronicleTop = polaroidTop + polaroidH + 16;
    const chronicleH = Math.max(210, H - 140 - chronicleTop);
    drawChroniclePanel(
      ctx,
      cardMarginX,
      chronicleTop,
      stripW,
      chronicleH,
      curated,
      state.survivalLog?.length ?? 0
    );
  }

  // 10. Bottom Footer Seal
  const footerY = H - 94;
  ctx.strokeStyle = 'rgba(251, 146, 60, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cardMarginX + 40, footerY - 34);
  ctx.lineTo(W - cardMarginX - 40, footerY - 34);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${isChronicle ? 22 : 24}px ${FONT_STACK}`;
  ctx.fillStyle = '#fed7aa';
  ctx.fillText(
    isChronicle
      ? '极寒72小时 3D · Frostfall: Last Shelter 3D v15.0 · 72h 胶片编年史长卡'
      : '极寒72小时 3D · Frostfall: Last Shelter 3D v15.0',
    W * 0.5,
    footerY
  );

  const dateStamp = state.dailySeed?.dateStr ?? getTodayDateString();
  const seedTag = state.dailySeed ? ` · 种子 ${state.dailySeed.code}` : '';
  const chronicleTag = isChronicle
    ? ` · 胶片 ${Math.min(3, highlights.length)}/3 · 日志 ${chronicleCount}条`
    : '';
  ctx.font = `600 18px ${FONT_STACK}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.fillText(
    `${dateStamp}${seedTag}${chronicleTag} · 勋章 ${unlockedAchievements}/${totalAchievements} · 离线纯Canvas生成`,
    W * 0.5,
    footerY + 34
  );

  // If any Polaroid dataUrl was still decoding, re-render once loaded so card is guaranteed non-blank
  if (pendingUrls.size > 0) {
    let remaining = pendingUrls.size;
    let fired = false;
    const onDone = () => {
      remaining--;
      if (remaining <= 0 && !fired) {
        fired = true;
        renderSurvivalPostcard(canvas, state, layout, highlights, undefined, resolvedStats);
        onImagesLoaded?.();
      }
    };
    for (const url of pendingUrls) {
      const img = highlightImageCache.get(url);
      if (!img || img.complete) {
        onDone();
      } else {
        img.addEventListener('load', onDone, { once: true });
        img.addEventListener('error', onDone, { once: true });
      }
    }
  }
}

export const renderShareCard = renderSurvivalPostcard;
export const renderSurvivalShareCard = renderSurvivalPostcard;
export const generateShareCard = renderSurvivalPostcard;

export function getShareCardFilename(layout: ShareCardLayout = 'compact'): string {
  return layout === 'chronicle' ? 'frostfall-3d-v15-chronicle.png' : 'frostfall-3d-v15-postcard.png';
}

export function buildShareSummaryText(
  state: GameStateSnapshot,
  stats?: Frostfall3DStats
): string {
  const m = state.metrics;
  const profile = DIFFICULTY_PROFILES[state.difficulty];
  const outcome =
    state.mode === 'victory'
      ? '🚁 救援抵达·成功通关'
      : m.endlessWaveReached > 0
        ? `🌌 无尽极寒坚守至第 ${m.endlessWaveReached} 波`
        : '❄️ 暴雪极寒求生档案';
  const seedLine = state.dailySeed
    ? `\n📅 每日种子：${state.dailySeed.dateStr} · ${state.dailySeed.code}（${state.dailySeed.tagline}）`
    : '';
  const activeMutators = state.mutators ?? m.mutators ?? [];
  const mutatorLine =
    activeMutators.length > 0
      ? `\n⚡ 挑战词条：${(state.mutatorScoreMult && state.mutatorScoreMult > 1 ? state.mutatorScoreMult : computeMutatorScoreMult(activeMutators)).toFixed(2)}×（${activeMutators
          .map((id) => {
            const def = MUTATOR_DEFS[id];
            return def ? `${def.icon}${def.shortLabel}` : id;
          })
          .join(' · ')}）`
      : '';
  const badges = computeBadges(state)
    .filter((b) => b.earned)
    .map((b) => `${b.icon}${b.label}`);
  const badgeLine = badges.length > 0 ? `\n🏅 荣誉徽章：${badges.join(' / ')}` : '';

  const resolvedStats = stats ?? loadFrostfallStats();
  const unlockedAchievements = resolvedStats.achievements.length;
  const achLine = `\n🏆 成就勋章：${unlockedAchievements}/${ACHIEVEMENT_DEFS.length}`;
  const fullVictories = resolvedStats.fullMutatorVictories ?? 0;
  const masterLine =
    fullVictories > 0 || (state.mode === 'victory' && isFullMutatorCombo(activeMutators))
      ? `\n👑 荣誉印记：${FULL_MUTATOR_SCORE_MULT.toFixed(2)}× 满词条宗师${fullVictories > 1 ? ` ×${fullVictories}` : ''}`
      : '';
  const streakCount = Math.max(0, Math.floor(resolvedStats.dailyStreak ?? 0));
  const streakLine =
    streakCount > 0
      ? `\n🔥 每日连胜：×${streakCount}${resolvedStats.bestDailyStreak > streakCount ? `（最高×${resolvedStats.bestDailyStreak}）` : ''}`
      : '';

  return [
    `【极寒72小时 3D · v15.0】${outcome}`,
    `🎯 模式：${profile.label}${seedLine}${mutatorLine}`,
    `⏱ 存活：${m.hoursSurvived.toFixed(1)}h（第${m.dayReached}天） | 🏆 总分：${m.score}`,
    `👥 幸存者：${m.survivorsAlive}/${state.survivors.length} | 🌡 最低室外温：${Math.round(m.lowestOutsideTempC)}°C`,
    `🪨 燃煤 ${m.coalBurned} · 📦 采集 ${m.resourcesGathered} · 🔥 暖炉 ${m.braziersBuilt}/4 · 🐺 驱狼 ${m.wolvesRepelled}${badgeLine}${achLine}${masterLine}${streakLine}`,
  ].join('\n');
}

export async function copyShareSummaryText(state: GameStateSnapshot): Promise<boolean> {
  const text = buildShareSummaryText(state);
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    if (typeof document !== 'undefined') {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    }
  } catch {
    // Ignore restricted environments
  }
  return false;
}

function canvasToPngFile(canvas: HTMLCanvasElement, filename: string): File | null {
  try {
    const dataUrl = canvas.toDataURL('image/png');
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return null;
    const binStr = atob(dataUrl.slice(commaIdx + 1));
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return new File([bytes], filename, { type: 'image/png' });
  } catch {
    return null;
  }
}

export function downloadPostcardPng(
  canvas: HTMLCanvasElement,
  _state?: GameStateSnapshot,
  layout: ShareCardLayout = 'compact'
): string {
  const filename = getShareCardFilename(layout);
  try {
    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch {
    // Ignore download block in headless contexts
  }
  return filename;
}

export const downloadSurvivalPostcard = downloadPostcardPng;

export async function shareOrDownloadSurvivalPostcard(
  canvas: HTMLCanvasElement,
  state: GameStateSnapshot,
  layout: ShareCardLayout = 'compact'
): Promise<{ mode: 'shared' | 'downloaded'; filename: string }> {
  const filename = getShareCardFilename(layout);

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    const file = canvasToPngFile(canvas, filename);
    if (file) {
      try {
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title:
              layout === 'chronicle'
                ? '极寒72小时 3D · 72h 编年史战绩长卡'
                : '极寒72小时 3D · 极地生存战绩明信片',
            text: buildShareSummaryText(state),
          });
          return { mode: 'shared', filename };
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return { mode: 'shared', filename };
        }
      }
    }
  }

  downloadPostcardPng(canvas, state, layout);
  return { mode: 'downloaded', filename };
}
