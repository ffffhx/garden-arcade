import './polaroidGallery.css';

import {
  DAILY_CALENDAR_STRIP_DAYS,
  DIFFICULTY_PROFILES,
  MUTATOR_DEFS,
  POLAROID_AVATAR_MEDAL_SPEC,
  POLAROID_CAPTION_MAX_LEN,
  POLAROID_CAPTION_PRESETS,
  POLAROID_CONTACT_SHEET_SPEC,
  POLAROID_EXPORT_SPEC,
  POLAROID_FILTERS,
  POLAROID_FILTER_ORDER,
  POLAROID_FRAME_STYLES,
  POLAROID_FRAME_STYLE_ORDER,
  POLAROID_STORY_POSTER_SPEC,
  computeMutatorScoreMult,
  formatGameHourClock,
  isFullMutatorCombo,
} from '../config';
import { createMulberry32, getTodayDateString, hashStringToSeed } from '../prng';
import { getRecentDailyCheckInDays, loadFrostfallStats } from '../storage';
import type {
  DailyCheckInDay,
  DifficultyMode,
  Frostfall3DStats,
  GameStateSnapshot,
  HighlightSnapshot,
  MutatorId,
  PolaroidAvatarMedalResult,
  PolaroidContactSheetResult,
  PolaroidExportResult,
  PolaroidFilterId,
  PolaroidFrameStyleDef,
  PolaroidFrameStyleId,
  PolaroidGalleryState,
  PolaroidStoryPosterResult,
  PolaroidSurvivorBadge,
} from '../types';

export interface PolaroidRunSummary {
  state: GameStateSnapshot;
  stats: Frostfall3DStats;
  survivors?: PolaroidSurvivorBadge[];
  sledDogAdopted?: boolean;
}

export interface PolaroidGalleryOptions {
  getHighlights: () => HighlightSnapshot[];
  onManualCapture: () => HighlightSnapshot | null;
  getRunSummary?: () => PolaroidRunSummary | null;
  onNotify?: (text: string, tone?: 'warm' | 'ice' | 'warn' | 'good') => void;
}

type StatusTone = 'neutral' | 'warm' | 'good' | 'warn';

interface ThumbSlotEls {
  button: HTMLButtonElement;
  mediaWrap: HTMLDivElement;
  img: HTMLImageElement;
  timeEl: HTMLSpanElement;
  labelEl: HTMLSpanElement;
  emptyWrap: HTMLDivElement;
}

interface FilterBtnEntry {
  id: PolaroidFilterId;
  button: HTMLButtonElement;
}

interface FrameStyleBtnEntry {
  id: PolaroidFrameStyleId;
  button: HTMLButtonElement;
}

interface PresetChipEntry {
  text: string;
  button: HTMLButtonElement;
}

interface CanvasRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const PHOTO_WIN: CanvasRect = {
  x: 28,
  y: 26,
  w: 584,
  h: 344,
};

const CONTACT_SHEET_FILENAME = 'frostfall-3d-contact-sheet-v15.png';

const FALLBACK_SURVIVOR_CREW: readonly { id: string; name: string; rescued: boolean }[] = [
  { id: 'surv_chen', name: '老陈', rescued: false },
  { id: 'surv_lin', name: '小林', rescued: false },
  { id: 'surv_amei', name: '阿梅', rescued: true },
  { id: 'surv_zhou', name: '老周', rescued: true },
];

const CAPTION_FONT_STACK =
  "'STKaiti', 'Kaiti SC', 'Songti SC', 'BiauKai', cursive, 'PingFang SC', serif";
const STAMP_FONT_STACK =
  "'PingFang SC', 'SF Pro Display', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, sans-serif";
const MONO_FONT_STACK = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

const VIGNETTE_PREVIEW_STYLE: Record<PolaroidFilterId, string> = {
  original:
    'radial-gradient(ellipse 84% 80% at 50% 48%, rgba(0, 0, 0, 0) 64%, rgba(15, 23, 42, 0.14) 100%), linear-gradient(to top, rgba(6, 10, 18, 0.28) 0%, rgba(6, 10, 18, 0) 28%)',
  arctic_cyan:
    'radial-gradient(ellipse 84% 80% at 50% 48%, rgba(56, 189, 248, 0.06) 44%, rgba(8, 36, 78, 0.42) 100%), linear-gradient(to top, rgba(6, 28, 62, 0.44) 0%, rgba(14, 116, 144, 0.06) 55%, rgba(56, 189, 248, 0.08) 100%)',
  hearth_gold:
    'radial-gradient(ellipse 84% 80% at 50% 48%, rgba(251, 191, 36, 0.08) 44%, rgba(86, 36, 8, 0.36) 100%), linear-gradient(to top, rgba(66, 26, 6, 0.42) 0%, rgba(217, 119, 6, 0.06) 55%, rgba(254, 215, 170, 0.1) 100%)',
  noir_film:
    'radial-gradient(ellipse 82% 78% at 50% 48%, rgba(226, 232, 240, 0.04) 40%, rgba(6, 8, 14, 0.50) 100%), linear-gradient(to top, rgba(4, 6, 10, 0.52) 0%, rgba(6, 8, 14, 0.04) 42%, rgba(203, 213, 225, 0.06) 100%)',
};

function isPolaroidFilterId(value: string): value is PolaroidFilterId {
  return Object.prototype.hasOwnProperty.call(POLAROID_FILTERS, value);
}

function isPolaroidFrameStyleId(value: string): value is PolaroidFrameStyleId {
  return Object.prototype.hasOwnProperty.call(POLAROID_FRAME_STYLES, value);
}

function sanitizeCaptionInput(raw: string): string {
  if (typeof raw !== 'string') return '';
  const collapsed = raw.replace(/[\r\n\t]+/g, ' ');
  const chars = Array.from(collapsed);
  if (chars.length <= POLAROID_CAPTION_MAX_LEN) {
    return collapsed;
  }
  return chars.slice(0, POLAROID_CAPTION_MAX_LEN).join('');
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return (v + 0.5) | 0;
}

function applyNoirSCurve(v: number): number {
  const n = v <= 0 ? 0 : v >= 255 ? 1 : v / 255;
  const centered = (n - 0.5) * 1.34;
  const shaped = 0.5 + centered / (1 + 0.32 * centered * centered);
  return shaped * 255;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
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

function applyPolaroidPixelGrade(
  ctx: CanvasRenderingContext2D,
  filter: PolaroidFilterId,
  seed: number,
  rect: CanvasRect = PHOTO_WIN
): void {
  if (filter === 'original') {
    return;
  }

  const rx = Math.round(rect.x);
  const ry = Math.round(rect.y);
  const rw = Math.round(rect.w);
  const rh = Math.round(rect.h);
  if (rw <= 0 || rh <= 0) return;

  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(rx, ry, rw, rh);
  } catch {
    return;
  }

  const data = imageData.data;
  const len = data.length;

  if (filter === 'arctic_cyan') {
    for (let i = 0; i < len; i += 4) {
      const cr = (data[i] - 128) * 1.08 + 128;
      const cg = (data[i + 1] - 128) * 1.08 + 128;
      const cb = (data[i + 2] - 128) * 1.08 + 128;
      data[i] = clampByte(cr * 0.84);
      data[i + 1] = clampByte(cg * 1.03);
      data[i + 2] = clampByte(cb * 1.18 + 10);
    }
  } else if (filter === 'hearth_gold') {
    for (let i = 0; i < len; i += 4) {
      const cr = (data[i] - 128) * 1.08 + 128;
      const cg = (data[i + 1] - 128) * 1.08 + 128;
      const cb = (data[i + 2] - 128) * 1.08 + 128;
      data[i] = clampByte(cr * 1.18 + 14);
      data[i + 1] = clampByte(cg * 1.04 + 4);
      data[i + 2] = clampByte(cb * 0.74 - 6);
    }
  } else if (filter === 'noir_film') {
    let s = (seed | 0) || 0x9e3779b9;
    for (let i = 0; i < len; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;

      const mr = luma * 0.82 + r * 0.18;
      const mg = luma * 0.82 + g * 0.18;
      const mb = luma * 0.82 + b * 0.18;

      const sr = applyNoirSCurve(mr);
      const sg = applyNoirSCurve(mg);
      const sb = applyNoirSCurve(mb);

      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      const grain = (((s >>> 0) / 4294967295) * 2 - 1) * 11;

      data[i] = clampByte(sr * 0.97 + 2 + grain);
      data[i + 1] = clampByte(sg * 0.99 + 3 + grain);
      data[i + 2] = clampByte(sb * 1.04 + 6 + grain);
    }
  }

  ctx.putImageData(imageData, rx, ry);
}

function drawFilterVignette(
  ctx: CanvasRenderingContext2D,
  filter: PolaroidFilterId,
  rect: CanvasRect = PHOTO_WIN
): void {
  const { x: px, y: py, w: pw, h: ph } = rect;
  const cx = px + pw * 0.5;
  const cy = py + ph * 0.48;
  const innerR = Math.min(pw, ph) * 0.3;
  const outerR = Math.hypot(pw, ph) * 0.56;

  if (filter === 'hearth_gold') {
    const warmWash = ctx.createLinearGradient(px, py, px, py + ph);
    warmWash.addColorStop(0, 'rgba(255, 224, 166, 0.07)');
    warmWash.addColorStop(0.6, 'rgba(0, 0, 0, 0)');
    warmWash.addColorStop(1, 'rgba(86, 36, 8, 0.22)');
    ctx.fillStyle = warmWash;
    ctx.fillRect(px, py, pw, ph);

    const vignette = ctx.createRadialGradient(cx, cy, innerR, cx, py + ph * 0.5, outerR);
    vignette.addColorStop(0, 'rgba(86, 36, 8, 0)');
    vignette.addColorStop(0.68, 'rgba(86, 36, 8, 0.13)');
    vignette.addColorStop(1, 'rgba(86, 36, 8, 0.36)');
    ctx.fillStyle = vignette;
    ctx.fillRect(px, py, pw, ph);
    return;
  }

  if (filter === 'arctic_cyan') {
    const coolWash = ctx.createLinearGradient(px, py, px, py + ph);
    coolWash.addColorStop(0, 'rgba(125, 211, 252, 0.06)');
    coolWash.addColorStop(0.62, 'rgba(0, 0, 0, 0)');
    coolWash.addColorStop(1, 'rgba(8, 36, 78, 0.24)');
    ctx.fillStyle = coolWash;
    ctx.fillRect(px, py, pw, ph);

    const vignette = ctx.createRadialGradient(cx, cy, innerR, cx, py + ph * 0.5, outerR);
    vignette.addColorStop(0, 'rgba(8, 36, 78, 0)');
    vignette.addColorStop(0.66, 'rgba(8, 36, 78, 0.16)');
    vignette.addColorStop(1, 'rgba(8, 36, 78, 0.42)');
    ctx.fillStyle = vignette;
    ctx.fillRect(px, py, pw, ph);
    return;
  }

  if (filter === 'noir_film') {
    const noirWash = ctx.createLinearGradient(px, py, px, py + ph);
    noirWash.addColorStop(0, 'rgba(226, 232, 240, 0.04)');
    noirWash.addColorStop(0.58, 'rgba(0, 0, 0, 0)');
    noirWash.addColorStop(1, 'rgba(6, 8, 14, 0.28)');
    ctx.fillStyle = noirWash;
    ctx.fillRect(px, py, pw, ph);

    const vignette = ctx.createRadialGradient(cx, cy, innerR * 0.9, cx, py + ph * 0.5, outerR);
    vignette.addColorStop(0, 'rgba(6, 8, 14, 0)');
    vignette.addColorStop(0.62, 'rgba(6, 8, 14, 0.20)');
    vignette.addColorStop(1, 'rgba(6, 8, 14, 0.50)');
    ctx.fillStyle = vignette;
    ctx.fillRect(px, py, pw, ph);
    return;
  }

  // 'original': clean natural framing vignette
  const vignette = ctx.createRadialGradient(cx, cy, innerR * 1.15, cx, py + ph * 0.5, outerR);
  vignette.addColorStop(0, 'rgba(15, 23, 42, 0)');
  vignette.addColorStop(0.76, 'rgba(15, 23, 42, 0.05)');
  vignette.addColorStop(1, 'rgba(15, 23, 42, 0.14)');
  ctx.fillStyle = vignette;
  ctx.fillRect(px, py, pw, ph);
}

function buildStampText(filter: PolaroidFilterId): string {
  if (filter === 'original') {
    return 'v15.0 · 极寒72小时 3D';
  }
  return `v15.0 · 极寒72小时 3D · ${POLAROID_FILTERS[filter].shortLabel}`;
}

function drawStyledPolaroidStock(
  ctx: CanvasRenderingContext2D,
  rect: CanvasRect,
  frameStyle: PolaroidFrameStyleId,
  cornerRadius: number,
  rng: () => number,
  options?: { isSelected?: boolean; dropShadow?: boolean; grainCount?: number }
): void {
  const { x, y, w, h } = rect;
  const def: PolaroidFrameStyleDef = POLAROID_FRAME_STYLES[frameStyle];
  const isSelected = Boolean(options?.isSelected);
  const dropShadow = Boolean(options?.dropShadow);
  const grainCount = options?.grainCount ?? 120;

  ctx.save();
  if (cornerRadius > 0) {
    drawRoundedRectPath(ctx, x, y, w, h, cornerRadius);
  } else {
    ctx.beginPath();
    ctx.rect(x, y, w, h);
  }

  const stockGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  if (frameStyle === 'darkroom_noir') {
    stockGrad.addColorStop(0, '#181e2a');
    stockGrad.addColorStop(0.52, '#12161f');
    stockGrad.addColorStop(1, '#0b0e15');
  } else if (frameStyle === 'aurora_frost') {
    stockGrad.addColorStop(0, '#0c233a');
    stockGrad.addColorStop(0.5, '#0d2f44');
    stockGrad.addColorStop(1, '#091d33');
  } else {
    stockGrad.addColorStop(0, '#f6f2e8');
    stockGrad.addColorStop(0.55, '#f2ece0');
    stockGrad.addColorStop(1, '#ede7da');
  }
  ctx.fillStyle = stockGrad;

  if (dropShadow) {
    ctx.shadowColor =
      frameStyle === 'aurora_frost'
        ? 'rgba(13, 148, 136, 0.42)'
        : frameStyle === 'darkroom_noir'
          ? 'rgba(0, 0, 0, 0.72)'
          : 'rgba(0, 0, 0, 0.56)';
    ctx.shadowBlur = frameStyle === 'aurora_frost' ? 28 : 20;
    ctx.shadowOffsetY = 8;
  }
  ctx.fill();
  ctx.restore();

  // Clipped interior atmospheric shimmer + tactile surface grain
  ctx.save();
  if (cornerRadius > 0) {
    drawRoundedRectPath(ctx, x, y, w, h, cornerRadius);
  } else {
    ctx.beginPath();
    ctx.rect(x, y, w, h);
  }
  ctx.clip();

  if (frameStyle === 'aurora_frost') {
    const shimmerA = ctx.createRadialGradient(
      x + w * 0.16,
      y + h * 0.14,
      10,
      x + w * 0.16,
      y + h * 0.14,
      w * 0.65
    );
    shimmerA.addColorStop(0, 'rgba(56, 189, 248, 0.18)');
    shimmerA.addColorStop(0.55, 'rgba(45, 212, 191, 0.08)');
    shimmerA.addColorStop(1, 'rgba(12, 35, 58, 0)');
    ctx.fillStyle = shimmerA;
    ctx.fillRect(x, y, w, h);

    const shimmerB = ctx.createRadialGradient(
      x + w * 0.86,
      y + h * 0.88,
      10,
      x + w * 0.86,
      y + h * 0.88,
      w * 0.55
    );
    shimmerB.addColorStop(0, 'rgba(45, 212, 191, 0.18)');
    shimmerB.addColorStop(1, 'rgba(12, 35, 58, 0)');
    ctx.fillStyle = shimmerB;
    ctx.fillRect(x, y, w, h);
  } else if (frameStyle === 'darkroom_noir') {
    const amberSheen = ctx.createRadialGradient(
      x + w * 0.86,
      y + h * 0.92,
      8,
      x + w * 0.86,
      y + h * 0.92,
      w * 0.55
    );
    amberSheen.addColorStop(0, 'rgba(245, 158, 11, 0.13)');
    amberSheen.addColorStop(1, 'rgba(18, 22, 31, 0)');
    ctx.fillStyle = amberSheen;
    ctx.fillRect(x, y, w, h);
  }

  for (let i = 0; i < grainCount; i++) {
    const gx = x + rng() * w;
    const gy = y + rng() * h;
    const size = rng() < 0.72 ? 1.2 : 1.9;
    if (frameStyle === 'classic_ivory') {
      const warmSpeck = i % 3 === 0;
      const alpha = 0.024 + rng() * 0.042;
      ctx.fillStyle = warmSpeck
        ? `rgba(120, 102, 74, ${alpha.toFixed(3)})`
        : `rgba(71, 63, 52, ${alpha.toFixed(3)})`;
    } else if (frameStyle === 'darkroom_noir') {
      const bright = i % 4 === 0;
      const alpha = 0.025 + rng() * 0.048;
      ctx.fillStyle = bright
        ? `rgba(245, 158, 11, ${(alpha * 0.75).toFixed(3)})`
        : `rgba(148, 163, 184, ${alpha.toFixed(3)})`;
    } else {
      const cyanMote = i % 2 === 0;
      const alpha = 0.03 + rng() * 0.065;
      ctx.fillStyle = cyanMote
        ? `rgba(125, 211, 252, ${alpha.toFixed(3)})`
        : `rgba(94, 234, 212, ${alpha.toFixed(3)})`;
    }
    ctx.fillRect(gx, gy, size, size);
  }
  ctx.restore();

  // Outer frame strokes & specialty bevels
  ctx.save();
  if (frameStyle === 'classic_ivory' && cornerRadius === 0) {
    ctx.strokeStyle = 'rgba(255, 253, 248, 0.92)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + 1.5, y + h - 1.5);
    ctx.lineTo(x + 1.5, y + 1.5);
    ctx.lineTo(x + w - 1.5, y + 1.5);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(184, 173, 152, 0.72)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + w - 1.5, y + 1.5);
    ctx.lineTo(x + w - 1.5, y + h - 1.5);
    ctx.lineTo(x + 1.5, y + h - 1.5);
    ctx.stroke();
  }

  if (cornerRadius > 0) {
    drawRoundedRectPath(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, cornerRadius);
  } else {
    ctx.beginPath();
    ctx.rect(x + 0.75, y + 0.75, w - 1.5, h - 1.5);
  }
  ctx.strokeStyle = isSelected ? 'rgba(251, 191, 36, 0.92)' : def.borderStroke;
  ctx.lineWidth = isSelected ? 2.2 : frameStyle === 'aurora_frost' ? 2 : 1.5;
  if (frameStyle === 'aurora_frost') {
    ctx.shadowColor = 'rgba(56, 189, 248, 0.55)';
    ctx.shadowBlur = 10;
  }
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Double crystalline hairline inset for aurora_frost, or darkroom steel inset for darkroom_noir
  if (frameStyle === 'aurora_frost') {
    const inset = cornerRadius > 0 ? 5 : 6;
    if (cornerRadius > 0) {
      drawRoundedRectPath(
        ctx,
        x + inset,
        y + inset,
        w - inset * 2,
        h - inset * 2,
        Math.max(2, cornerRadius - 2)
      );
    } else {
      ctx.beginPath();
      ctx.rect(x + inset, y + inset, w - inset * 2, h - inset * 2);
    }
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.58)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
  } else if (frameStyle === 'darkroom_noir') {
    const inset = cornerRadius > 0 ? 4 : 5;
    if (cornerRadius > 0) {
      drawRoundedRectPath(
        ctx,
        x + inset,
        y + inset,
        w - inset * 2,
        h - inset * 2,
        Math.max(2, cornerRadius - 2)
      );
    } else {
      ctx.beginPath();
      ctx.rect(x + inset, y + inset, w - inset * 2, h - inset * 2);
    }
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.24)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.restore();
}

function drawStyledPhotoWindowFrame(
  ctx: CanvasRenderingContext2D,
  photoRect: CanvasRect,
  frameStyle: PolaroidFrameStyleId
): void {
  const { x: px, y: py, w: pw, h: ph } = photoRect;
  ctx.save();
  if (frameStyle === 'aurora_frost') {
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.84)';
    ctx.shadowColor = 'rgba(56, 189, 248, 0.45)';
    ctx.shadowBlur = 6;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.34)';
    ctx.lineWidth = 1;
    ctx.strokeRect(px - 2.5, py - 2.5, pw + 5, ph + 5);
  } else if (frameStyle === 'darkroom_noir') {
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(px - 2, py - 2, pw + 4, ph + 4);
  } else {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(px - 1, py - 1, pw + 2, ph + 2);
    ctx.strokeStyle = 'rgba(20, 26, 36, 0.52)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
  }
  ctx.restore();
}

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement | null> {
  if (!dataUrl || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok && img.naturalWidth > 0 ? img : null);
    };
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = dataUrl;
    if (img.complete && img.naturalWidth > 0) {
      finish(true);
    }
  });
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

function truncateCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (maxWidth <= 20) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  const ellW = ctx.measureText(ellipsis).width;
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const slice = chars.slice(0, mid).join('');
    if (ctx.measureText(slice).width + ellW <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? `${chars.slice(0, lo).join('')}${ellipsis}` : ellipsis;
}

function dataUrlToPngBlobAndFile(
  dataUrl: string,
  filename: string
): { blob: Blob; file: File } | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return null;
    const binStr = atob(dataUrl.slice(commaIdx + 1));
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: 'image/png' });
    const file = new File([blob], filename, { type: 'image/png' });
    return { blob, file };
  } catch {
    return null;
  }
}

function buildPolaroidFilename(
  timeLabel: string,
  index: number,
  filter: PolaroidFilterId,
  frameStyle: PolaroidFrameStyleId
): string {
  const digits = timeLabel.replace(/[^0-9A-Za-z]/g, '');
  const suffix = digits.length > 0 ? digits : `frame${index + 1}`;
  const filterPart = filter === 'original' ? '' : `-${filter}`;
  const framePart = frameStyle === 'classic_ivory' ? '' : `-${frameStyle}`;
  return `frostfall-polaroid-${suffix}${filterPart}${framePart}.png`;
}

function buildAvatarMedalFilename(
  timeLabel: string,
  index: number,
  filter: PolaroidFilterId
): string {
  const digits = timeLabel.replace(/[^0-9A-Za-z]/g, '');
  const suffix = digits.length > 0 ? digits : `frame${index + 1}`;
  const filterPart = filter === 'original' ? '' : `-${filter}`;
  return `frostfall-3d-avatar-medal-v15-${suffix}${filterPart}.png`;
}

function buildStoryPosterFilename(
  timeLabel: string,
  index: number,
  filter: PolaroidFilterId,
  frameStyle: PolaroidFrameStyleId
): string {
  const digits = timeLabel.replace(/[^0-9A-Za-z]/g, '');
  const suffix = digits.length > 0 ? digits : `frame${index + 1}`;
  const filterPart = filter === 'original' ? '' : `-${filter}`;
  const framePart = frameStyle === 'classic_ivory' ? '' : `-${frameStyle}`;
  return `frostfall-3d-story-9x16-${suffix}${filterPart}${framePart}.png`;
}

interface ResolvedContactRunSummary {
  difficulty: DifficultyMode;
  modeLabel: string;
  modeBadge: string;
  dailySeedCode: string | null;
  dailyStreak: number;
  dailyWinHistory: string[];
  hours: number;
  score: number;
  survivorsAlive: number;
  survivorsTotal: number;
  survivors: PolaroidSurvivorBadge[];
  sledDogAdopted: boolean;
  mutators: MutatorId[];
  mutatorScoreMult: number;
  fullMutatorVictories: number;
  isFullMutatorMaster: boolean;
  outsideTempC: number | null;
  dateStr: string;
}

const DIFFICULTY_BADGE_THEME: Record<
  DifficultyMode,
  { bg: string; border: string; text: string }
> = {
  normal: {
    bg: 'rgba(14, 116, 144, 0.34)',
    border: 'rgba(56, 189, 248, 0.62)',
    text: '#bae6fd',
  },
  extreme: {
    bg: 'rgba(153, 27, 27, 0.42)',
    border: 'rgba(248, 113, 113, 0.68)',
    text: '#fecaca',
  },
  endless: {
    bg: 'rgba(67, 56, 202, 0.38)',
    border: 'rgba(165, 180, 252, 0.64)',
    text: '#e0e7ff',
  },
  daily: {
    bg: 'rgba(146, 64, 14, 0.42)',
    border: 'rgba(251, 191, 36, 0.7)',
    text: '#fef3c7',
  },
};

function drawFilmSprocketRail(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  y: number
): void {
  const holeCount = 16;
  const holeW = 34;
  const holeH = 22;
  const holeR = 6;
  const marginX = 28;
  const pitch = (canvasWidth - marginX * 2 - holeW) / (holeCount - 1);

  for (let i = 0; i < holeCount; i++) {
    const hx = marginX + i * pitch;
    ctx.save();
    drawRoundedRectPath(ctx, hx, y, holeW, holeH, holeR);

    // Backlit darkroom light-table translucency through 35mm sprocket hole
    const holeGrad = ctx.createLinearGradient(hx, y, hx, y + holeH);
    holeGrad.addColorStop(0, '#1e2c44');
    holeGrad.addColorStop(0.5, '#2b3d59');
    holeGrad.addColorStop(1, '#1a2538');
    ctx.fillStyle = holeGrad;
    ctx.fill();

    // Inner recessed bevel rim
    ctx.strokeStyle = 'rgba(148, 210, 255, 0.28)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Crisp inner dark edge shadow at top
    ctx.strokeStyle = 'rgba(2, 6, 23, 0.72)';
    ctx.lineWidth = 1;
    drawRoundedRectPath(ctx, hx + 1, y + 1, holeW - 2, holeH - 2, holeR - 1);
    ctx.stroke();
    ctx.restore();
  }
}

function drawGlowingAmberRebateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  align: CanvasTextAlign,
  fontSize = 13
): void {
  ctx.save();
  ctx.font = `700 ${fontSize}px ${MONO_FONT_STACK}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(245, 158, 11, 0.65)';
  ctx.shadowBlur = 7;
  ctx.fillStyle = '#f59e0b';
  ctx.fillText(text, x, y);
  ctx.shadowBlur = 2;
  ctx.fillStyle = '#fde68a';
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawFullMutatorWaxSeal(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number
): void {
  ctx.save();

  // Warm gold ambient aura behind seal
  const glowGrad = ctx.createRadialGradient(cx, cy, outerR * 0.35, cx, cy, outerR * 1.28);
  glowGrad.addColorStop(0, 'rgba(251, 191, 36, 0.28)');
  glowGrad.addColorStop(0.68, 'rgba(217, 119, 6, 0.12)');
  glowGrad.addColorStop(1, 'rgba(217, 119, 6, 0)');
  ctx.fillStyle = glowGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, outerR * 1.28, 0, Math.PI * 2);
  ctx.fill();

  // Scalloped metallic-gold wax seal outer rim (24 flutes)
  const teeth = 24;
  ctx.beginPath();
  for (let i = 0; i <= teeth * 2; i++) {
    const angle = (i * Math.PI) / teeth - Math.PI * 0.5;
    const rad = i % 2 === 0 ? outerR : outerR - 4.5;
    const px = cx + Math.cos(angle) * rad;
    const py = cy + Math.sin(angle) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();

  const goldGrad = ctx.createLinearGradient(cx - outerR, cy - outerR, cx + outerR, cy + outerR);
  goldGrad.addColorStop(0, '#fef08a');
  goldGrad.addColorStop(0.28, '#f59e0b');
  goldGrad.addColorStop(0.55, '#fde047');
  goldGrad.addColorStop(0.82, '#b45309');
  goldGrad.addColorStop(1, '#fcd34d');
  ctx.fillStyle = goldGrad;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = 'rgba(254, 249, 195, 0.85)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Embossed inner metallic medallion disc
  const innerR = outerR - 10;
  const discGrad = ctx.createRadialGradient(
    cx - innerR * 0.25,
    cy - innerR * 0.3,
    4,
    cx,
    cy,
    innerR
  );
  discGrad.addColorStop(0, '#5a3109');
  discGrad.addColorStop(0.62, '#2f1905');
  discGrad.addColorStop(1, '#1a0d03');
  ctx.fillStyle = discGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Inner dashed filigree ring
  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = 'rgba(254, 240, 138, 0.56)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, innerR - 4.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Crown + 1.80× + 满词条宗师 centered typography
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `700 18px ${STAMP_FONT_STACK}`;
  ctx.fillStyle = '#fef08a';
  ctx.fillText('👑', cx, cy - 27);

  ctx.font = `800 20px ${MONO_FONT_STACK}`;
  ctx.fillStyle = '#fef08a';
  ctx.shadowColor = 'rgba(245, 158, 11, 0.72)';
  ctx.shadowBlur = 6;
  ctx.fillText('1.80×', cx, cy - 3);

  ctx.shadowBlur = 0;
  ctx.font = `800 12.5px ${STAMP_FONT_STACK}`;
  ctx.fillStyle = '#fde68a';
  ctx.fillText('满词条宗师', cx, cy + 18);

  // Subtle ribbon pill at bottom rim
  const ribW = 86;
  const ribH = 16;
  drawRoundedRectPath(ctx, cx - ribW * 0.5, cy + outerR - 14, ribW, ribH, 8);
  ctx.fillStyle = '#92400e';
  ctx.fill();
  ctx.strokeStyle = '#fde047';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.font = `800 9px ${MONO_FONT_STACK}`;
  ctx.fillStyle = '#fef9c3';
  ctx.fillText('MASTER SEAL', cx, cy + outerR - 6);

  ctx.restore();
}

function drawContactCapturedQuadrant(
  ctx: CanvasRenderingContext2D,
  quad: CanvasRect,
  frameCode: string,
  index: number,
  isSelected: boolean,
  snapshot: HighlightSnapshot,
  decodedImg: HTMLImageElement | null,
  filter: PolaroidFilterId,
  frameStyle: PolaroidFrameStyleId,
  caption: string,
  rng: () => number
): void {
  const timeLabel = snapshot.timeLabel || formatGameHourClock(snapshot.hour);
  const frameDef = POLAROID_FRAME_STYLES[frameStyle];

  // Top amber film rebate row
  drawGlowingAmberRebateText(ctx, `▶ ${frameCode}`, quad.x + 2, quad.y + 12, 'left', 13.5);
  ctx.save();
  ctx.font = `700 11.5px ${MONO_FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = isSelected ? '#fde68a' : 'rgba(186, 230, 253, 0.74)';
  ctx.fillText(
    `${isSelected ? '★ 当前帧 · ' : ''}${timeLabel}`,
    quad.x + quad.w - 2,
    quad.y + 12
  );
  ctx.restore();

  // Contact print frame card styled with active frameStyle
  const cardX = quad.x;
  const cardY = quad.y + 26;
  const cardW = quad.w;
  const cardH = quad.h - 26;

  drawStyledPolaroidStock(
    ctx,
    { x: cardX, y: cardY, w: cardW, h: cardH },
    frameStyle,
    6,
    rng,
    { isSelected, dropShadow: true, grainCount: 80 }
  );

  // Recessed photo window (exact integer rect for pixel-grade pass)
  const photoRect: CanvasRect = {
    x: Math.round(cardX + 12),
    y: Math.round(cardY + 12),
    w: Math.round(cardW - 24),
    h: Math.round(cardH - 64),
  };

  ctx.save();
  ctx.beginPath();
  ctx.rect(photoRect.x, photoRect.y, photoRect.w, photoRect.h);
  ctx.clip();

  // Deep arctic fallback
  const fallbackGrad = ctx.createLinearGradient(
    photoRect.x,
    photoRect.y,
    photoRect.x + photoRect.w,
    photoRect.y + photoRect.h
  );
  fallbackGrad.addColorStop(0, '#0a1b33');
  fallbackGrad.addColorStop(1, '#172554');
  ctx.fillStyle = fallbackGrad;
  ctx.fillRect(photoRect.x, photoRect.y, photoRect.w, photoRect.h);

  if (decodedImg) {
    drawCoverImage(ctx, decodedImg, photoRect.x, photoRect.y, photoRect.w, photoRect.h);
  } else {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 22px ${STAMP_FONT_STACK}`;
    ctx.fillStyle = 'rgba(186, 230, 253, 0.72)';
    ctx.fillText(
      '🎞️ FROSTFALL 3D',
      photoRect.x + photoRect.w * 0.5,
      photoRect.y + photoRect.h * 0.5
    );
  }

  // Exact same deterministic RGBA pixel color-grading + vignette + optical grain pipeline
  const frameSeed = hashStringToSeed(
    `contact-v15:${frameCode}:${index}:${timeLabel}:${filter}:${frameStyle}:${caption}`
  );
  applyPolaroidPixelGrade(ctx, filter, frameSeed ^ 0x5f3759df, photoRect);
  drawFilterVignette(ctx, filter, photoRect);

  const speckCount = filter === 'noir_film' ? 220 : filter === 'original' ? 90 : 140;
  for (let i = 0; i < speckCount; i++) {
    const gx = photoRect.x + rng() * photoRect.w;
    const gy = photoRect.y + rng() * photoRect.h;
    const bright = i % 2 === 0;
    const alpha = (filter === 'original' ? 0.018 : 0.025) + rng() * 0.038;
    ctx.fillStyle = bright
      ? `rgba(255, 248, 235, ${alpha.toFixed(3)})`
      : `rgba(12, 16, 24, ${alpha.toFixed(3)})`;
    ctx.fillRect(gx, gy, 1.2, 1.2);
  }

  // Glowing quartz timestamp (HH:MM) inside bottom-right corner
  ctx.save();
  ctx.font = `800 16px ${MONO_FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  const tsW = ctx.measureText(timeLabel).width;
  const scrimGrad = ctx.createLinearGradient(
    photoRect.x + photoRect.w - tsW - 34,
    photoRect.y + photoRect.h - 34,
    photoRect.x + photoRect.w,
    photoRect.y + photoRect.h
  );
  scrimGrad.addColorStop(0, 'rgba(8, 5, 3, 0)');
  scrimGrad.addColorStop(1, 'rgba(8, 5, 3, 0.58)');
  ctx.fillStyle = scrimGrad;
  ctx.fillRect(
    photoRect.x + photoRect.w - tsW - 34,
    photoRect.y + photoRect.h - 34,
    tsW + 34,
    34
  );

  ctx.shadowColor = 'rgba(255, 68, 24, 0.92)';
  ctx.shadowBlur = 9;
  ctx.fillStyle = '#ff6b35';
  ctx.fillText(timeLabel, photoRect.x + photoRect.w - 10, photoRect.y + photoRect.h - 8);

  ctx.shadowBlur = 3;
  ctx.shadowColor = 'rgba(255, 136, 64, 0.8)';
  ctx.fillStyle = '#ffb074';
  ctx.fillText(timeLabel, photoRect.x + photoRect.w - 10, photoRect.y + photoRect.h - 8);
  ctx.restore();

  ctx.restore(); // end photo clip

  // Frame-style matched inner border
  drawStyledPhotoWindowFrame(ctx, photoRect, frameStyle);

  // Bottom chin styled by active frameStyle
  const chinY = photoRect.y + photoRect.h;
  const chinH = cardY + cardH - chinY;
  const chinMidY = chinY + chinH * 0.5;
  const rightMeta = `${frameCode} · ${POLAROID_FILTERS[filter].shortLabel}`;

  ctx.save();
  ctx.font = `700 12px ${MONO_FONT_STACK}`;
  const rightMetaW = ctx.measureText(rightMeta).width;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = frameDef.stampColor;
  if (frameStyle === 'darkroom_noir') {
    ctx.shadowColor = 'rgba(245, 158, 11, 0.45)';
    ctx.shadowBlur = 5;
  } else if (frameStyle === 'aurora_frost') {
    ctx.shadowColor = 'rgba(45, 212, 191, 0.45)';
    ctx.shadowBlur = 5;
  }
  ctx.fillText(rightMeta, cardX + cardW - 14, chinMidY + 1);
  ctx.shadowBlur = 0;

  const maxCapW = Math.max(120, cardW - 28 - rightMetaW - 16);
  ctx.textAlign = 'left';
  ctx.fillStyle = frameDef.captionColor;
  let fontSize = 20;
  ctx.font = `700 ${fontSize}px ${CAPTION_FONT_STACK}`;
  while (fontSize > 14 && ctx.measureText(caption).width > maxCapW) {
    fontSize -= 1.5;
    ctx.font = `700 ${fontSize}px ${CAPTION_FONT_STACK}`;
  }
  ctx.fillText(truncateCanvasText(ctx, caption, maxCapW), cardX + 14, chinMidY + 1);
  ctx.restore();
}

function drawContactUnexposedQuadrant(
  ctx: CanvasRenderingContext2D,
  quad: CanvasRect,
  frameCode: string
): void {
  // Top amber film rebate row
  drawGlowingAmberRebateText(ctx, `▶ ${frameCode}`, quad.x + 2, quad.y + 12, 'left', 13.5);
  ctx.save();
  ctx.font = `700 11.5px ${MONO_FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
  ctx.fillText('UNEXPOSED · 待曝光', quad.x + quad.w - 2, quad.y + 12);
  ctx.restore();

  const cardX = quad.x;
  const cardY = quad.y + 26;
  const cardW = quad.w;
  const cardH = quad.h - 26;

  // Slate darkroom film mount (non-black, high clarity)
  ctx.save();
  drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 6);
  const bgGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  bgGrad.addColorStop(0, '#142034');
  bgGrad.addColorStop(0.55, '#101a2c');
  bgGrad.addColorStop(1, '#0d1524');
  ctx.fillStyle = bgGrad;
  ctx.fill();

  ctx.strokeStyle = 'rgba(148, 210, 255, 0.32)';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  // Inner aperture field
  const apX = cardX + 12;
  const apY = cardY + 12;
  const apW = cardW - 24;
  const apH = cardH - 64;

  ctx.save();
  ctx.beginPath();
  ctx.rect(apX, apY, apW, apH);
  ctx.clip();

  const apGrad = ctx.createRadialGradient(
    apX + apW * 0.5,
    apY + apH * 0.5,
    18,
    apX + apW * 0.5,
    apY + apH * 0.5,
    apW * 0.62
  );
  apGrad.addColorStop(0, '#1b2b44');
  apGrad.addColorStop(1, '#0f1a2d');
  ctx.fillStyle = apGrad;
  ctx.fillRect(apX, apY, apW, apH);

  // Crisp low-contrast calibration grid
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.085)';
  ctx.lineWidth = 1;
  const step = 32;
  ctx.beginPath();
  for (let gx = apX + step; gx < apX + apW; gx += step) {
    ctx.moveTo(gx, apY);
    ctx.lineTo(gx, apY + apH);
  }
  for (let gy = apY + step; gy < apY + apH; gy += step) {
    ctx.moveTo(apX, gy);
    ctx.lineTo(apX + apW, gy);
  }
  ctx.stroke();

  // Subtle diagonal viewfinder crop guides
  ctx.save();
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(apX + 16, apY + 16);
  ctx.lineTo(apX + apW - 16, apY + apH - 16);
  ctx.moveTo(apX + apW - 16, apY + 16);
  ctx.lineTo(apX + 16, apY + apH - 16);
  ctx.stroke();
  ctx.restore();

  // 4 warm-amber L-shaped corner viewfinder crop marks
  const pad = 16;
  const arm = 22;
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.62)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  // Top-left
  ctx.moveTo(apX + pad, apY + pad + arm);
  ctx.lineTo(apX + pad, apY + pad);
  ctx.lineTo(apX + pad + arm, apY + pad);
  // Top-right
  ctx.moveTo(apX + apW - pad - arm, apY + pad);
  ctx.lineTo(apX + apW - pad, apY + pad);
  ctx.lineTo(apX + apW - pad, apY + pad + arm);
  // Bottom-left
  ctx.moveTo(apX + pad, apY + apH - pad - arm);
  ctx.lineTo(apX + pad, apY + apH - pad);
  ctx.lineTo(apX + pad + arm, apY + apH - pad);
  // Bottom-right
  ctx.moveTo(apX + apW - pad - arm, apY + apH - pad);
  ctx.lineTo(apX + apW - pad, apY + apH - pad);
  ctx.lineTo(apX + apW - pad, apY + apH - pad - arm);
  ctx.stroke();

  // Center viewfinder reticle ring
  const cx = apX + apW * 0.5;
  const cy = apY + apH * 0.5;
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.22)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.arc(cx, cy, 44, 0, Math.PI * 2);
  ctx.stroke();

  // Top-left film code badge inside unexposed slot
  drawRoundedRectPath(ctx, apX + 26, apY + 22, 54, 24, 5);
  ctx.fillStyle = 'rgba(120, 53, 15, 0.45)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.font = `800 13px ${MONO_FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fde68a';
  ctx.fillText(frameCode, apX + 53, apY + 34);

  // Center readable unexposed film typography
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 22px ${STAMP_FONT_STACK}`;
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText('待曝光极地底片', cx, cy - 10);

  ctx.font = `700 12px ${MONO_FONT_STACK}`;
  ctx.fillStyle = 'rgba(125, 211, 252, 0.82)';
  ctx.fillText(`UNEXPOSED NEGATIVE · SLOT ${frameCode}`, cx, cy + 16);

  ctx.font = `600 12px ${STAMP_FONT_STACK}`;
  ctx.fillStyle = 'rgba(203, 213, 225, 0.66)';
  ctx.fillText('高光瞬间自动显影 · 或在胶片相册点击立即抓拍', cx, cy + 40);

  ctx.restore(); // end aperture clip

  ctx.strokeStyle = 'rgba(148, 210, 255, 0.24)';
  ctx.lineWidth = 1;
  ctx.strokeRect(apX + 0.5, apY + 0.5, apW - 1, apH - 1);

  // Bottom slate chin
  const chinMidY = apY + apH + (cardY + cardH - (apY + apH)) * 0.5;
  ctx.font = `600 14px ${STAMP_FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(203, 213, 225, 0.72)';
  ctx.fillText('等待极地高光定格…', cardX + 14, chinMidY);

  ctx.font = `700 12px ${MONO_FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.76)';
  ctx.fillText(`${frameCode} · STANDBY`, cardX + cardW - 14, chinMidY);

  ctx.restore();
}

function drawVectorPawIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  fill: string
): void {
  ctx.save();
  ctx.fillStyle = fill;
  // Main pad
  ctx.beginPath();
  ctx.ellipse(cx, cy + 1.8 * scale, 3.3 * scale, 2.5 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  // Three crisp upper toe beans
  const toes: Array<[number, number, number]> = [
    [-3.1, -1.6, 1.35],
    [0, -2.7, 1.45],
    [3.1, -1.6, 1.35],
  ];
  for (const [tx, ty, tr] of toes) {
    ctx.beginPath();
    ctx.arc(cx + tx * scale, cy + ty * scale, tr * scale, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawContactRollCallStrip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  survivors: readonly PolaroidSurvivorBadge[],
  sledDogAdopted: boolean
): void {
  ctx.save();

  // Frosted darkroom roster tray
  drawRoundedRectPath(ctx, x, y, w, h, 9);
  const trayGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  trayGrad.addColorStop(0, 'rgba(13, 27, 49, 0.88)');
  trayGrad.addColorStop(1, 'rgba(9, 19, 36, 0.88)');
  ctx.fillStyle = trayGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.24)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const padX = 10;
  const midY = y + h * 0.5;
  const pillH = 26;
  const pillY = Math.round(midY - pillH * 0.5);

  // Left micro section header
  ctx.font = `800 11px ${STAMP_FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(148, 210, 255, 0.72)';
  const labelText = '点名';
  const labelW = Math.ceil(ctx.measureText(labelText).width);
  ctx.fillText(labelText, x + padX, midY + 0.5);

  // Subtle vertical separator after micro label
  const sepX = x + padX + labelW + 7;
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(sepX, y + 10);
  ctx.lineTo(sepX, y + h - 10);
  ctx.stroke();

  // Right-anchored Husky companion pill with crisp vector paw icon
  const dogLabel = sledDogAdopted ? '小雪' : '小雪·待命';
  ctx.font = `800 11.5px ${STAMP_FONT_STACK}`;
  const dogTextW = Math.ceil(ctx.measureText(dogLabel).width);
  const pawSlotW = 16;
  const dogPillW = Math.max(sledDogAdopted ? 76 : 102, dogTextW + pawSlotW + 20);
  const dogPillX = x + w - padX - dogPillW;

  ctx.save();
  drawRoundedRectPath(ctx, dogPillX, pillY, dogPillW, pillH, 13);
  if (sledDogAdopted) {
    const dogGrad = ctx.createLinearGradient(dogPillX, pillY, dogPillX + dogPillW, pillY + pillH);
    dogGrad.addColorStop(0, 'rgba(14, 116, 144, 0.58)');
    dogGrad.addColorStop(0.55, 'rgba(180, 83, 9, 0.52)');
    dogGrad.addColorStop(1, 'rgba(217, 119, 6, 0.48)');
    ctx.fillStyle = dogGrad;
    ctx.shadowColor = 'rgba(251, 191, 36, 0.45)';
    ctx.shadowBlur = 8;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
  } else {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fill();
    ctx.setLineDash([3, 2.5]);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.36)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const contentW = pawSlotW + dogTextW;
  const contentStartX = dogPillX + (dogPillW - contentW) * 0.5;
  drawVectorPawIcon(
    ctx,
    contentStartX + 5.5,
    midY + 0.5,
    1.15,
    sledDogAdopted ? '#fde047' : 'rgba(148, 163, 184, 0.78)'
  );
  ctx.fillStyle = sledDogAdopted ? '#fef3c7' : 'rgba(148, 163, 184, 0.78)';
  ctx.font = `800 11.5px ${STAMP_FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(dogLabel, contentStartX + pawSlotW, midY + 0.5);
  ctx.restore();

  // Survivor roll-call badges (2-4 crew members cleanly laid out left of the Husky pill)
  const visibleSurvivors = survivors.slice(0, 4);
  const availLeft = sepX + 8;
  const availRight = dogPillX - 8;
  const availW = Math.max(80, availRight - availLeft);
  const chipGap = 6;
  const count = Math.max(1, visibleSurvivors.length);
  const maxChipW = Math.floor((availW - chipGap * (count - 1)) / count);

  ctx.font = `700 12px ${STAMP_FONT_STACK}`;
  const desiredWidths = visibleSurvivors.map((surv) => {
    const nameW = Math.ceil(ctx.measureText(surv.name || '幸存者').width);
    return Math.min(maxChipW, Math.max(54, nameW + 28));
  });

  let cursorX = availLeft;
  for (let i = 0; i < visibleSurvivors.length; i++) {
    const surv = visibleSurvivors[i];
    const chipW = desiredWidths[i];
    if (cursorX + chipW > availRight + 1) break;

    const isAlive = surv.alive;
    const isRescued = surv.rescued;

    ctx.save();
    drawRoundedRectPath(ctx, cursorX, pillY, chipW, pillH, 13);

    if (!isAlive) {
      ctx.fillStyle = 'rgba(30, 41, 59, 0.64)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (isRescued) {
      ctx.fillStyle = 'rgba(12, 74, 110, 0.54)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
      ctx.lineWidth = 1.15;
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(6, 78, 59, 0.48)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.68)';
      ctx.lineWidth = 1.15;
      ctx.stroke();
    }

    // Status micro-badge (emerald dot = initial alive, arctic-cyan star = rescued, slate cross = down)
    const iconCenterX = cursorX + 12;
    if (!isAlive) {
      ctx.font = `800 10.5px ${MONO_FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('✕', iconCenterX, midY + 0.5);
    } else if (isRescued) {
      ctx.font = `800 11.5px ${STAMP_FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#38bdf8';
      ctx.shadowColor = 'rgba(56, 189, 248, 0.65)';
      ctx.shadowBlur = 4;
      ctx.fillText('★', iconCenterX, midY + 0.5);
      ctx.shadowBlur = 0;
    } else {
      ctx.beginPath();
      ctx.arc(iconCenterX, midY, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#34d399';
      ctx.shadowColor = 'rgba(52, 211, 153, 0.72)';
      ctx.shadowBlur = 5;
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // Survivor name
    ctx.font = `700 12px ${STAMP_FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = !isAlive ? '#94a3b8' : isRescued ? '#e0f2fe' : '#ecfdf5';
    const maxNameW = Math.max(20, chipW - 24);
    const displayName = truncateCanvasText(ctx, surv.name || '幸存者', maxNameW);
    ctx.fillText(displayName, cursorX + 20, midY + 0.5);

    if (!isAlive) {
      const drawnW = Math.min(maxNameW, ctx.measureText(displayName).width);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cursorX + 20, midY + 0.5);
      ctx.lineTo(cursorX + 20 + drawnW, midY + 0.5);
      ctx.stroke();
    }

    ctx.restore();
    cursorX += chipW + chipGap;
  }

  ctx.restore();
}

function drawArcedTopBezelText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  radius: number,
  tracking = 2.6
): number {
  const chars = Array.from(text);
  if (chars.length === 0) return 0;

  ctx.save();
  ctx.font = `800 19.5px ${MONO_FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const widths = chars.map((ch) => Math.max(5.5, ctx.measureText(ch).width));
  const totalWidth =
    widths.reduce((acc, w) => acc + w, 0) + tracking * Math.max(0, chars.length - 1);
  const totalAngle = totalWidth / radius;
  let angle = -Math.PI * 0.5 - totalAngle * 0.5;

  for (let i = 0; i < chars.length; i++) {
    const w = widths[i];
    const charAngle = angle + (w * 0.5) / radius;
    const tx = cx + Math.cos(charAngle) * radius;
    const ty = cy + Math.sin(charAngle) * radius;

    ctx.save();
    ctx.translate(tx, ty);
    ctx.rotate(charAngle + Math.PI * 0.5);

    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(4, 10, 22, 0.9)';
    ctx.strokeText(chars[i], 0, 0);

    ctx.shadowColor = 'rgba(245, 158, 11, 0.55)';
    ctx.shadowBlur = 6;
    ctx.fillStyle = '#fef3c7';
    ctx.fillText(chars[i], 0, 0);
    ctx.restore();

    angle += (w + tracking) / radius;
  }

  ctx.restore();
  return totalAngle;
}

function drawContactLogSealQuadrant(
  ctx: CanvasRenderingContext2D,
  quad: CanvasRect,
  summary: ResolvedContactRunSummary,
  filter: PolaroidFilterId,
  frameStyle: PolaroidFrameStyleId,
  frameCount: number
): void {
  // Top amber film rebate row
  drawGlowingAmberRebateText(
    ctx,
    '▶ LOG · OFFICIAL SEAL',
    quad.x + 2,
    quad.y + 12,
    'left',
    13.5
  );
  drawGlowingAmberRebateText(
    ctx,
    'EXPEDITION ARCHIVE',
    quad.x + quad.w - 2,
    quad.y + 12,
    'right',
    11.5
  );

  const cardX = quad.x;
  const cardY = quad.y + 26;
  const cardW = quad.w;
  const cardH = quad.h - 26;

  ctx.save();
  drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 10);
  const cardGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  cardGrad.addColorStop(0, '#122138');
  cardGrad.addColorStop(0.55, '#0d182b');
  cardGrad.addColorStop(1, '#091220');
  ctx.fillStyle = cardGrad;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;
  ctx.fill();
  ctx.restore();

  // Clip decorative atmospheric washes & watermark arcs inside card
  ctx.save();
  drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 10);
  ctx.clip();

  const topWash = ctx.createRadialGradient(
    cardX + 90,
    cardY + 24,
    8,
    cardX + 90,
    cardY + 24,
    240
  );
  topWash.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
  topWash.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = topWash;
  ctx.fillRect(cardX, cardY, cardW, cardH);

  const cornerWash = ctx.createRadialGradient(
    cardX + cardW - 60,
    cardY + cardH - 50,
    8,
    cardX + cardW - 60,
    cardY + cardH - 50,
    240
  );
  cornerWash.addColorStop(0, 'rgba(251, 191, 36, 0.12)');
  cornerWash.addColorStop(1, 'rgba(251, 191, 36, 0)');
  ctx.fillStyle = cornerWash;
  ctx.fillRect(cardX, cardY, cardW, cardH);

  // Subtle compass arc watermark
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.06)';
  ctx.lineWidth = 1.2;
  for (const r of [64, 106, 148]) {
    ctx.beginPath();
    ctx.arc(cardX + cardW - 44, cardY + cardH - 36, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Crisp double border
  ctx.save();
  drawRoundedRectPath(ctx, cardX + 0.75, cardY + 0.75, cardW - 1.5, cardH - 1.5, 10);
  ctx.strokeStyle = summary.isFullMutatorMaster
    ? 'rgba(251, 191, 36, 0.72)'
    : 'rgba(251, 191, 36, 0.48)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  drawRoundedRectPath(ctx, cardX + 5, cardY + 5, cardW - 10, cardH - 10, 7);
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.15)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // Row 1: Header Emblem + Title + Difficulty Mode Pill
  const emblemX = cardX + 18;
  const emblemY = cardY + 12;
  const emblemSize = 36;

  ctx.save();
  drawRoundedRectPath(ctx, emblemX, emblemY, emblemSize, emblemSize, 9);
  const embGrad = ctx.createLinearGradient(
    emblemX,
    emblemY,
    emblemX + emblemSize,
    emblemY + emblemSize
  );
  embGrad.addColorStop(0, 'rgba(249, 115, 22, 0.34)');
  embGrad.addColorStop(1, 'rgba(14, 116, 144, 0.42)');
  ctx.fillStyle = embGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.font = `700 19px ${STAMP_FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fef3c7';
  ctx.fillText('🧭', emblemX + emblemSize * 0.5, emblemY + emblemSize * 0.52);

  // Title & subtitle
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = `800 16.5px ${MONO_FONT_STACK}`;
  ctx.fillStyle = '#fef3c7';
  ctx.fillText('FROSTFALL 3D · v15.0', emblemX + emblemSize + 11, emblemY + 0);

  ctx.font = `700 12px ${STAMP_FONT_STACK}`;
  ctx.fillStyle = '#93c5fd';
  ctx.fillText('极地远征官方印章卡', emblemX + emblemSize + 11, emblemY + 21);

  // Difficulty Mode Pill on top-right
  const diffTheme = DIFFICULTY_BADGE_THEME[summary.difficulty] ?? DIFFICULTY_BADGE_THEME.normal;
  ctx.font = `800 12px ${STAMP_FONT_STACK}`;
  const modePillText = summary.modeLabel;
  const modePillW = Math.max(88, Math.ceil(ctx.measureText(modePillText).width + 22));
  const modePillH = 26;
  const modePillX = cardX + cardW - 18 - modePillW;
  const modePillY = emblemY + 5;

  drawRoundedRectPath(ctx, modePillX, modePillY, modePillW, modePillH, 13);
  ctx.fillStyle = diffTheme.bg;
  ctx.fill();
  ctx.strokeStyle = diffTheme.border;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = diffTheme.text;
  ctx.fillText(modePillText, modePillX + modePillW * 0.5, modePillY + modePillH * 0.52);
  ctx.restore();

  // Row 2: Daily Seed Code / Active Mutator Strip + Flame Streak Pill
  const barY = cardY + 56;
  const barH = 26;
  const showStreakPill = summary.dailyStreak > 0 || summary.difficulty === 'daily';
  let streakPillW = 0;

  if (showStreakPill) {
    ctx.save();
    const streakText = `🔥 连胜×${summary.dailyStreak}`;
    ctx.font = `800 12px ${STAMP_FONT_STACK}`;
    streakPillW = Math.max(92, Math.ceil(ctx.measureText(streakText).width + 22));
    const sx = cardX + cardW - 18 - streakPillW;

    drawRoundedRectPath(ctx, sx, barY, streakPillW, barH, 13);
    const streakGrad = ctx.createLinearGradient(sx, barY, sx + streakPillW, barY + barH);
    streakGrad.addColorStop(0, 'rgba(234, 88, 12, 0.42)');
    streakGrad.addColorStop(1, 'rgba(180, 83, 9, 0.34)');
    ctx.fillStyle = streakGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 146, 60, 0.82)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffedd5';
    ctx.fillText(streakText, sx + streakPillW * 0.5, barY + barH * 0.52);
    ctx.restore();
  }

  // Left info pill (Daily Seed code, or active mutators, or mode dossier tag)
  const leftPillW = cardW - 36 - (showStreakPill ? streakPillW + 10 : 0);
  let leftInfoText: string;
  if (summary.dailySeedCode) {
    leftInfoText = `❄️ 每日种子 ${summary.dailySeedCode}`;
  } else if (summary.mutators.length > 0) {
    leftInfoText = summary.mutators
      .map((id) => {
        const def = MUTATOR_DEFS[id];
        return def ? `${def.icon}${def.shortLabel}` : id;
      })
      .join(' · ');
  } else {
    leftInfoText = `❄️ ${summary.modeBadge} · 极地避难所实况记录`;
  }

  ctx.save();
  drawRoundedRectPath(ctx, cardX + 18, barY, leftPillW, barH, 8);
  ctx.fillStyle = 'rgba(15, 29, 52, 0.82)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.24)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.font = `700 11.5px ${MONO_FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#bae6fd';
  ctx.fillText(
    truncateCanvasText(ctx, leftInfoText, leftPillW - 20),
    cardX + 28,
    barY + barH * 0.52
  );
  ctx.restore();

  // Row 3: Crisp 2×2 Stat Blocks (+ Dedicated Metallic Gold Wax Seal Zone when Full Mutator Master)
  const gridX = cardX + 18;
  const gridY = cardY + 90;
  const gridGap = 10;
  const hasSeal = summary.isFullMutatorMaster;
  const gridTotalW = hasSeal ? 398 : cardW - 36;
  const statW = Math.floor((gridTotalW - gridGap) * 0.5);
  const statH = 64;

  const statItems: Array<{ label: string; value: string; accent: string }> = [
    {
      label: '存活小时',
      value: `${summary.hours.toFixed(1)}h`,
      accent: '#7dd3fc',
    },
    {
      label: '本局得分',
      value: summary.score.toLocaleString('en-US'),
      accent: '#fde68a',
    },
    {
      label: '幸存人数',
      value: `${summary.survivorsAlive}/${summary.survivorsTotal}`,
      accent: '#6ee7b7',
    },
    {
      label: '词条倍率',
      value: `${summary.mutatorScoreMult.toFixed(2)}×`,
      accent: summary.mutatorScoreMult > 1 ? '#fbbf24' : '#cbd5e1',
    },
  ];

  for (let i = 0; i < statItems.length; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const sx = gridX + col * (statW + gridGap);
    const sy = gridY + row * (statH + gridGap);
    const item = statItems[i];

    ctx.save();
    drawRoundedRectPath(ctx, sx, sy, statW, statH, 9);
    ctx.fillStyle = 'rgba(15, 29, 52, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 210, 255, 0.2)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Thin left accent indicator bar
    drawRoundedRectPath(ctx, sx + 1, sy + 10, 3, statH - 20, 2);
    ctx.fillStyle = item.accent;
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `700 11.5px ${STAMP_FONT_STACK}`;
    ctx.fillStyle = 'rgba(186, 230, 253, 0.76)';
    ctx.fillText(item.label, sx + 14, sy + 9);

    ctx.font = `800 22px ${MONO_FONT_STACK}`;
    ctx.fillStyle = item.accent;
    ctx.fillText(truncateCanvasText(ctx, item.value, statW - 24), sx + 14, sy + 29);
    ctx.restore();
  }

  // Official Metallic-Gold Wax Seal Stamp when Full Mutator Master (safely above roll-call strip)
  if (hasSeal) {
    const sealCenterX = gridX + gridTotalW + (cardX + cardW - 18 - (gridX + gridTotalW)) * 0.5;
    const sealCenterY = gridY + statH + gridGap * 0.5;
    drawFullMutatorWaxSeal(ctx, sealCenterX, sealCenterY, 54);
  }

  // Row 3.5: Survivor & Husky Roll-Call Strip (zero overlap with wax seal above or footer below)
  drawContactRollCallStrip(
    ctx,
    cardX + 18,
    cardY + 238,
    cardW - 36,
    44,
    summary.survivors,
    summary.sledDogAdopted
  );

  // Row 4: Active Filter & Date/Stamp Footer
  const footerLineY = cardY + cardH - 58;
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cardX + 18, footerLineY);
  ctx.lineTo(cardX + cardW - 18, footerLineY);
  ctx.stroke();

  const tempSuffix = summary.outsideTempC !== null ? ` · ${summary.outsideTempC}°C` : '';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = `700 12px ${STAMP_FONT_STACK}`;
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(
    `滤镜 · ${POLAROID_FILTERS[filter].label} · ${POLAROID_FRAME_STYLES[frameStyle].shortLabel}`,
    cardX + 18,
    footerLineY + 10
  );

  ctx.font = `600 11px ${MONO_FONT_STACK}`;
  ctx.fillStyle = 'rgba(148, 210, 255, 0.72)';
  ctx.fillText(
    `DATE ${summary.dateStr} · FRAMES ${frameCount}/3${tempSuffix}`,
    cardX + 18,
    footerLineY + 31
  );

  // Right footer stamp badge
  if (hasSeal) {
    const ribbonText = '👑 1.80× 满词条宗师';
    ctx.font = `800 11.5px ${STAMP_FONT_STACK}`;
    const rW = Math.ceil(ctx.measureText(ribbonText).width + 22);
    const rH = 26;
    const rX = cardX + cardW - 18 - rW;
    const rY = footerLineY + 16;
    drawRoundedRectPath(ctx, rX, rY, rW, rH, 13);
    const rGrad = ctx.createLinearGradient(rX, rY, rX + rW, rY + rH);
    rGrad.addColorStop(0, 'rgba(180, 83, 9, 0.55)');
    rGrad.addColorStop(1, 'rgba(120, 53, 15, 0.65)');
    ctx.fillStyle = rGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fef08a';
    ctx.fillText(ribbonText, rX + rW * 0.5, rY + rH * 0.52);
  } else {
    const stampLabel = 'OFFICIAL ARCTIC SEAL';
    ctx.font = `700 10.5px ${MONO_FONT_STACK}`;
    const sW = Math.ceil(ctx.measureText(stampLabel).width + 20);
    const sH = 25;
    const sX = cardX + cardW - 18 - sW;
    const sY = footerLineY + 16;
    drawRoundedRectPath(ctx, sX, sY, sW, sH, 5);
    ctx.fillStyle = 'rgba(120, 53, 15, 0.24)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(253, 230, 138, 0.88)';
    ctx.fillText(stampLabel, sX + sW * 0.5, sY + sH * 0.52);
  }

  ctx.restore();
}

function drawStoryPosterBackdrop(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  rng: () => number
): void {
  // 1. Deep starry polar night gradient (#060d1b -> #0b1c33)
  const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
  bgGrad.addColorStop(0, '#060d1b');
  bgGrad.addColorStop(0.36, '#09162b');
  bgGrad.addColorStop(0.72, '#0b1c33');
  bgGrad.addColorStop(1, '#050b17');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. Lush emerald-cyan (#2dd4bf) & arctic-violet (#8b5cf6) aurora ribbons
  ctx.save();
  const auroraGlowA = ctx.createRadialGradient(W * 0.22, 260, 24, W * 0.22, 260, 560);
  auroraGlowA.addColorStop(0, 'rgba(45, 212, 191, 0.24)');
  auroraGlowA.addColorStop(0.5, 'rgba(56, 189, 248, 0.10)');
  auroraGlowA.addColorStop(1, 'rgba(6, 13, 27, 0)');
  ctx.fillStyle = auroraGlowA;
  ctx.fillRect(0, 0, W, 920);

  const auroraGlowB = ctx.createRadialGradient(W * 0.8, 360, 24, W * 0.8, 360, 540);
  auroraGlowB.addColorStop(0, 'rgba(139, 92, 246, 0.24)');
  auroraGlowB.addColorStop(0.55, 'rgba(56, 189, 248, 0.08)');
  auroraGlowB.addColorStop(1, 'rgba(6, 13, 27, 0)');
  ctx.fillStyle = auroraGlowB;
  ctx.fillRect(0, 0, W, 1020);

  // Flowing curved emerald-cyan aurora curtain
  ctx.beginPath();
  ctx.moveTo(-40, 290);
  ctx.bezierCurveTo(220, 140, 480, 390, 760, 210);
  ctx.bezierCurveTo(910, 115, 1010, 180, W + 40, 150);
  ctx.lineTo(W + 40, 340);
  ctx.bezierCurveTo(920, 390, 740, 320, 540, 460);
  ctx.bezierCurveTo(320, 610, 140, 400, -40, 480);
  ctx.closePath();
  const ribbonGradA = ctx.createLinearGradient(0, 130, W, 480);
  ribbonGradA.addColorStop(0, 'rgba(45, 212, 191, 0.04)');
  ribbonGradA.addColorStop(0.32, 'rgba(45, 212, 191, 0.22)');
  ribbonGradA.addColorStop(0.65, 'rgba(56, 189, 248, 0.16)');
  ribbonGradA.addColorStop(1, 'rgba(139, 92, 246, 0.18)');
  ctx.fillStyle = ribbonGradA;
  ctx.fill();

  // Secondary violet-cyan upper aurora wave
  ctx.beginPath();
  ctx.moveTo(-40, 150);
  ctx.bezierCurveTo(260, 260, 560, 80, 880, 245);
  ctx.bezierCurveTo(980, 295, 1040, 250, W + 40, 235);
  ctx.lineTo(W + 40, 315);
  ctx.bezierCurveTo(870, 345, 580, 200, 270, 360);
  ctx.bezierCurveTo(130, 430, 40, 310, -40, 270);
  ctx.closePath();
  const ribbonGradB = ctx.createLinearGradient(0, 100, W, 360);
  ribbonGradB.addColorStop(0, 'rgba(139, 92, 246, 0.16)');
  ribbonGradB.addColorStop(0.5, 'rgba(45, 212, 191, 0.14)');
  ribbonGradB.addColorStop(1, 'rgba(139, 92, 246, 0.05)');
  ctx.fillStyle = ribbonGradB;
  ctx.fill();

  // Subtle warm hearth-amber ambient glow behind lower-mid stats
  const warmGlow = ctx.createRadialGradient(W * 0.5, 1360, 40, W * 0.5, 1360, 520);
  warmGlow.addColorStop(0, 'rgba(251, 146, 60, 0.10)');
  warmGlow.addColorStop(0.6, 'rgba(180, 83, 9, 0.04)');
  warmGlow.addColorStop(1, 'rgba(6, 13, 27, 0)');
  ctx.fillStyle = warmGlow;
  ctx.fillRect(0, 860, W, 1060);

  // Subtle emerald-cyan bottom aura behind 7-day check-in strip
  const bottomAura = ctx.createRadialGradient(W * 0.5, 1680, 30, W * 0.5, 1680, 520);
  bottomAura.addColorStop(0, 'rgba(45, 212, 191, 0.12)');
  bottomAura.addColorStop(1, 'rgba(6, 13, 27, 0)');
  ctx.fillStyle = bottomAura;
  ctx.fillRect(0, 1280, W, 640);
  ctx.restore();

  // 3. Polar stars in upper sky + soft drifting snow motes across full poster
  ctx.save();
  for (let i = 0; i < 95; i++) {
    const sx = rng() * W;
    const sy = rng() * (H * 0.42);
    const r = rng() < 0.8 ? 1.1 + rng() * 0.9 : 2.1 + rng() * 0.8;
    const alpha = 0.22 + rng() * 0.56;
    ctx.fillStyle =
      i % 5 === 0
        ? `rgba(186, 230, 253, ${alpha.toFixed(3)})`
        : `rgba(248, 250, 252, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < 160; i++) {
    const mx = rng() * W;
    const my = rng() * H;
    const mr = 1.4 + rng() * 3.4;
    const alpha = 0.04 + rng() * 0.14;
    ctx.fillStyle =
      i % 3 === 0
        ? `rgba(167, 243, 208, ${alpha.toFixed(3)})`
        : `rgba(224, 242, 254, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle framed editorial border around 9:16 poster
  drawRoundedRectPath(ctx, 24, 24, W - 48, H - 48, 28);
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  drawRoundedRectPath(ctx, 32, 32, W - 64, H - 64, 22);
  ctx.strokeStyle = 'rgba(45, 212, 191, 0.10)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawStoryPosterHeader(
  ctx: CanvasRenderingContext2D,
  W: number,
  summary: ResolvedContactRunSummary,
  filter: PolaroidFilterId,
  frameStyle: PolaroidFrameStyleId
): void {
  const leftX = 70;
  const rightX = W - 70;

  ctx.save();
  // Glowing Expedition Emblem
  const embX = leftX;
  const embY = 64;
  const embSize = 72;
  drawRoundedRectPath(ctx, embX, embY, embSize, embSize, 18);
  const embGrad = ctx.createLinearGradient(embX, embY, embX + embSize, embY + embSize);
  embGrad.addColorStop(0, 'rgba(45, 212, 191, 0.36)');
  embGrad.addColorStop(0.55, 'rgba(14, 116, 144, 0.44)');
  embGrad.addColorStop(1, 'rgba(139, 92, 246, 0.36)');
  ctx.fillStyle = embGrad;
  ctx.shadowColor = 'rgba(45, 212, 191, 0.42)';
  ctx.shadowBlur = 18;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.78)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = `700 36px ${STAMP_FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fef3c7';
  ctx.fillText('🧭', embX + embSize * 0.5, embY + embSize * 0.52);

  // Title & Subtitle
  const titleX = embX + embSize + 22;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = `800 42px ${STAMP_FONT_STACK}`;
  ctx.shadowColor = 'rgba(251, 191, 36, 0.34)';
  ctx.shadowBlur = 12;
  ctx.fillStyle = '#fef3c7';
  ctx.fillText('《极寒72小时 3D》· v15.0', titleX, embY + 2);
  ctx.shadowBlur = 0;

  ctx.font = `700 18px ${MONO_FONT_STACK}`;
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText('FROSTFALL: LAST SHELTER 3D · 极地远征战报', titleX, embY + 52);

  // Metadata Pills Row (Difficulty + Date/Daily Seed + Style/Filter)
  const pillY = 160;
  const pillH = 44;
  let cursorX = leftX;

  const diffTheme = DIFFICULTY_BADGE_THEME[summary.difficulty] ?? DIFFICULTY_BADGE_THEME.normal;
  const modeText = `❄️ ${summary.modeLabel}`;
  ctx.font = `800 19px ${STAMP_FONT_STACK}`;
  const modeW = Math.max(150, Math.ceil(ctx.measureText(modeText).width + 36));
  drawRoundedRectPath(ctx, cursorX, pillY, modeW, pillH, 22);
  ctx.fillStyle = diffTheme.bg;
  ctx.fill();
  ctx.strokeStyle = diffTheme.border;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = diffTheme.text;
  ctx.fillText(modeText, cursorX + modeW * 0.5, pillY + pillH * 0.52);
  cursorX += modeW + 14;

  const dateSeedText = summary.dailySeedCode
    ? `📅 ${summary.dateStr} · ${summary.dailySeedCode}`
    : `📅 ${summary.dateStr}${summary.outsideTempC !== null ? ` · ${summary.outsideTempC}°C` : ''}`;
  ctx.font = `700 18px ${MONO_FONT_STACK}`;
  const dateW = Math.min(390, Math.max(190, Math.ceil(ctx.measureText(dateSeedText).width + 36)));
  drawRoundedRectPath(ctx, cursorX, pillY, dateW, pillH, 22);
  ctx.fillStyle = 'rgba(15, 29, 52, 0.84)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.36)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = '#bae6fd';
  ctx.fillText(
    truncateCanvasText(ctx, dateSeedText, dateW - 24),
    cursorX + dateW * 0.5,
    pillY + pillH * 0.52
  );

  // Right-aligned active frame & filter badge
  const stylePillText = `${POLAROID_FRAME_STYLES[frameStyle].shortLabel} · ${POLAROID_FILTERS[filter].shortLabel}`;
  ctx.font = `700 17px ${STAMP_FONT_STACK}`;
  const stylePillW = Math.min(
    rightX - (cursorX + dateW + 14),
    Math.max(168, Math.ceil(ctx.measureText(stylePillText).width + 32))
  );
  if (stylePillW >= 140) {
    const sx = rightX - stylePillW;
    drawRoundedRectPath(ctx, sx, pillY, stylePillW, pillH, 22);
    ctx.fillStyle = 'rgba(13, 47, 68, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.48)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#99f6e4';
    ctx.fillText(
      truncateCanvasText(ctx, stylePillText, stylePillW - 20),
      sx + stylePillW * 0.5,
      pillY + pillH * 0.52
    );
  }

  // Luminous hairline separator
  const sepGrad = ctx.createLinearGradient(leftX, 226, rightX, 226);
  sepGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
  sepGrad.addColorStop(0.25, 'rgba(45, 212, 191, 0.45)');
  sepGrad.addColorStop(0.5, 'rgba(253, 224, 71, 0.55)');
  sepGrad.addColorStop(0.75, 'rgba(139, 92, 246, 0.45)');
  sepGrad.addColorStop(1, 'rgba(139, 92, 246, 0)');
  ctx.strokeStyle = sepGrad;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(leftX, 226);
  ctx.lineTo(rightX, 226);
  ctx.stroke();
  ctx.restore();
}

function drawStoryPosterRollCall(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  survivors: readonly PolaroidSurvivorBadge[],
  sledDogAdopted: boolean
): void {
  ctx.save();
  drawRoundedRectPath(ctx, x, y, w, h, 20);
  const bgGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  bgGrad.addColorStop(0, 'rgba(13, 29, 53, 0.88)');
  bgGrad.addColorStop(1, 'rgba(8, 18, 36, 0.90)');
  ctx.fillStyle = bgGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 210, 255, 0.28)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  const padX = 24;
  // Micro top bar inside ribbon
  ctx.font = `800 15px ${STAMP_FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(148, 210, 255, 0.82)';
  ctx.fillText('👥 极地小队点名 · CREW ROLL CALL', x + padX, y + 23);

  const aliveCount = survivors.filter((s) => s.alive).length;
  ctx.font = `700 15px ${MONO_FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#6ee7b7';
  ctx.fillText(`ALIVE ${aliveCount}/${Math.max(survivors.length, 2)}`, x + w - padX, y + 23);

  const pillY = y + 43;
  const pillH = 44;
  const midY = pillY + pillH * 0.5;

  // Right-anchored Golden Husky Companion Pill ("小雪") using vector paw (never dark emoji)
  const dogLabel = sledDogAdopted ? '小雪' : '小雪·待命';
  ctx.font = `800 19px ${STAMP_FONT_STACK}`;
  const dogTextW = Math.ceil(ctx.measureText(dogLabel).width);
  const pawSlotW = 28;
  const dogPillW = Math.max(sledDogAdopted ? 136 : 168, dogTextW + pawSlotW + 34);
  const dogPillX = x + w - padX - dogPillW;

  ctx.save();
  drawRoundedRectPath(ctx, dogPillX, pillY, dogPillW, pillH, 22);
  if (sledDogAdopted) {
    const dogGrad = ctx.createLinearGradient(dogPillX, pillY, dogPillX + dogPillW, pillY + pillH);
    dogGrad.addColorStop(0, 'rgba(14, 116, 144, 0.62)');
    dogGrad.addColorStop(0.5, 'rgba(180, 83, 9, 0.58)');
    dogGrad.addColorStop(1, 'rgba(217, 119, 6, 0.54)');
    ctx.fillStyle = dogGrad;
    ctx.shadowColor = 'rgba(251, 191, 36, 0.48)';
    ctx.shadowBlur = 12;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.9)';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  } else {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fill();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const dogContentW = pawSlotW + dogTextW;
  const dogStartX = dogPillX + (dogPillW - dogContentW) * 0.5;
  drawVectorPawIcon(
    ctx,
    dogStartX + 9,
    midY,
    1.85,
    sledDogAdopted ? '#fde047' : 'rgba(148, 163, 184, 0.8)'
  );
  ctx.fillStyle = sledDogAdopted ? '#fef3c7' : 'rgba(148, 163, 184, 0.8)';
  ctx.font = `800 19px ${STAMP_FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(dogLabel, dogStartX + pawSlotW, midY + 0.5);
  ctx.restore();

  // Survivor pills left of the Husky companion pill
  const visibleSurvivors = survivors.slice(0, 4);
  const availLeft = x + padX;
  const availRight = dogPillX - 14;
  const availW = Math.max(120, availRight - availLeft);
  const chipGap = 12;
  const count = Math.max(1, visibleSurvivors.length);
  const chipW = Math.min(182, Math.floor((availW - chipGap * (count - 1)) / count));

  let cursorX = availLeft;
  for (let i = 0; i < visibleSurvivors.length; i++) {
    const surv = visibleSurvivors[i];
    if (cursorX + chipW > availRight + 2) break;
    const isAlive = surv.alive;
    const isRescued = surv.rescued;

    ctx.save();
    drawRoundedRectPath(ctx, cursorX, pillY, chipW, pillH, 22);
    if (!isAlive) {
      ctx.fillStyle = 'rgba(30, 41, 59, 0.66)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.48)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
    } else if (isRescued) {
      ctx.fillStyle = 'rgba(12, 74, 110, 0.56)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.82)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(6, 78, 59, 0.52)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    const iconX = cursorX + 22;
    if (!isAlive) {
      ctx.font = `800 17px ${MONO_FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('✕', iconX, midY + 0.5);
    } else if (isRescued) {
      ctx.font = `800 18px ${STAMP_FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#38bdf8';
      ctx.shadowColor = 'rgba(56, 189, 248, 0.72)';
      ctx.shadowBlur = 6;
      ctx.fillText('★', iconX, midY + 0.5);
      ctx.shadowBlur = 0;
    } else {
      ctx.beginPath();
      ctx.arc(iconX, midY, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#34d399';
      ctx.shadowColor = 'rgba(52, 211, 153, 0.76)';
      ctx.shadowBlur = 7;
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    ctx.font = `800 19.5px ${STAMP_FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = !isAlive ? '#94a3b8' : isRescued ? '#e0f2fe' : '#ecfdf5';
    const maxNameW = Math.max(36, chipW - 44);
    const displayName = truncateCanvasText(ctx, surv.name || '幸存者', maxNameW);
    ctx.fillText(displayName, cursorX + 36, midY + 0.5);

    if (!isAlive) {
      const drawnW = Math.min(maxNameW, ctx.measureText(displayName).width);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cursorX + 36, midY + 0.5);
      ctx.lineTo(cursorX + 36 + drawnW, midY + 0.5);
      ctx.stroke();
    }

    ctx.restore();
    cursorX += chipW + chipGap;
  }

  ctx.restore();
}

function drawStoryPosterStatsAndSeals(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  summary: ResolvedContactRunSummary,
  isFullMaster: boolean,
  frameStyle: PolaroidFrameStyleId
): void {
  const gap = 20;
  const cardW = Math.floor((w - gap) * 0.5);
  const cardH = 122;

  const mutatorSub =
    summary.mutators.length > 0
      ? summary.mutators
          .map((id) => {
            const def = MUTATOR_DEFS[id];
            return def ? `${def.icon}${def.shortLabel}` : id;
          })
          .join(' · ')
      : summary.modeLabel;

  const statCards: Array<{ label: string; value: string; sub: string; accent: string }> = [
    {
      label: '存活小时',
      value: `${summary.hours.toFixed(1)}h`,
      sub: `DAY ${Math.max(1, Math.floor(summary.hours / 24) + 1)} · ${summary.modeBadge}`,
      accent: '#7dd3fc',
    },
    {
      label: '本局得分',
      value: summary.score.toLocaleString('en-US'),
      sub: 'EXPEDITION SCORE',
      accent: '#fde68a',
    },
    {
      label: '幸存人数',
      value: `${summary.survivorsAlive}/${summary.survivorsTotal}`,
      sub: summary.sledDogAdopted ? '全队同行 · 哈士奇「小雪」护航' : 'SHELTER SURVIVORS',
      accent: '#6ee7b7',
    },
    {
      label: '词条倍率',
      value: `${summary.mutatorScoreMult.toFixed(2)}×`,
      sub: mutatorSub,
      accent: summary.mutatorScoreMult > 1 ? '#fbbf24' : '#cbd5e1',
    },
  ];

  for (let i = 0; i < statCards.length; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const sx = x + col * (cardW + gap);
    const sy = y + row * (cardH + gap);
    const item = statCards[i];

    ctx.save();
    drawRoundedRectPath(ctx, sx, sy, cardW, cardH, 18);
    const cardGrad = ctx.createLinearGradient(sx, sy, sx + cardW, sy + cardH);
    cardGrad.addColorStop(0, 'rgba(15, 31, 56, 0.86)');
    cardGrad.addColorStop(1, 'rgba(9, 20, 38, 0.90)');
    ctx.fillStyle = cardGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 210, 255, 0.24)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Glowing vertical left accent bar
    drawRoundedRectPath(ctx, sx + 1, sy + 18, 5, cardH - 36, 3);
    ctx.fillStyle = item.accent;
    ctx.shadowColor = item.accent;
    ctx.shadowBlur = 10;
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `700 18px ${STAMP_FONT_STACK}`;
    ctx.fillStyle = 'rgba(186, 230, 253, 0.82)';
    ctx.fillText(item.label, sx + 26, sy + 16);

    ctx.font = `800 40px ${MONO_FONT_STACK}`;
    ctx.fillStyle = item.accent;
    ctx.fillText(truncateCanvasText(ctx, item.value, cardW - 44), sx + 26, sy + 44);

    ctx.font = `600 14px ${STAMP_FONT_STACK}`;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.82)';
    ctx.fillText(truncateCanvasText(ctx, item.sub, cardW - 44), sx + 26, sy + 94);
    ctx.restore();
  }

  // Official Seals Row below the 2x2 stats grid
  const sealRowY = y + cardH * 2 + gap + 20;
  const sealRowH = 68;
  const seals: Array<{
    text: string;
    bgFrom: string;
    bgTo: string;
    border: string;
    color: string;
    glow: string;
  }> = [];

  if (isFullMaster) {
    seals.push({
      text: '👑 1.80× 满词条宗师',
      bgFrom: 'rgba(180, 83, 9, 0.72)',
      bgTo: 'rgba(120, 53, 15, 0.84)',
      border: '#fde047',
      color: '#fef9c3',
      glow: 'rgba(251, 191, 36, 0.45)',
    });
  }

  if (summary.dailyStreak > 0) {
    seals.push({
      text: `🔥 连胜×${summary.dailyStreak}`,
      bgFrom: 'rgba(234, 88, 12, 0.68)',
      bgTo: 'rgba(154, 52, 18, 0.82)',
      border: '#fb923c',
      color: '#ffedd5',
      glow: 'rgba(251, 146, 60, 0.42)',
    });
  }

  if (seals.length === 0) {
    seals.push({
      text: `🧭 官方极地远征印章 · ${summary.modeBadge} · ${POLAROID_FRAME_STYLES[frameStyle].label}`,
      bgFrom: 'rgba(14, 116, 144, 0.36)',
      bgTo: 'rgba(15, 29, 52, 0.82)',
      border: 'rgba(56, 189, 248, 0.62)',
      color: '#e0f2fe',
      glow: 'rgba(56, 189, 248, 0.24)',
    });
  } else if (seals.length === 1) {
    seals.push({
      text: `❄️ OFFICIAL ARCTIC SEAL · ${summary.modeBadge}`,
      bgFrom: 'rgba(14, 116, 144, 0.34)',
      bgTo: 'rgba(15, 29, 52, 0.80)',
      border: 'rgba(45, 212, 191, 0.56)',
      color: '#ccfbf1',
      glow: 'rgba(45, 212, 191, 0.22)',
    });
  }

  const sealGap = 18;
  const sealW =
    seals.length === 1 ? w : Math.floor((w - sealGap * (seals.length - 1)) / seals.length);

  for (let i = 0; i < seals.length; i++) {
    const s = seals[i];
    const sx = x + i * (sealW + sealGap);
    ctx.save();
    drawRoundedRectPath(ctx, sx, sealRowY, sealW, sealRowH, 34);
    const sGrad = ctx.createLinearGradient(sx, sealRowY, sx + sealW, sealRowY + sealRowH);
    sGrad.addColorStop(0, s.bgFrom);
    sGrad.addColorStop(1, s.bgTo);
    ctx.fillStyle = sGrad;
    ctx.shadowColor = s.glow;
    ctx.shadowBlur = 16;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = s.border;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = `800 22px ${STAMP_FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = s.color;
    ctx.fillText(
      truncateCanvasText(ctx, s.text, sealW - 36),
      sx + sealW * 0.5,
      sealRowY + sealRowH * 0.52
    );
    ctx.restore();
  }
}

function drawStoryPosterCheckInStrip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  recentDays: readonly DailyCheckInDay[],
  dailyStreak: number
): void {
  const checkedCount = recentDays.filter((d) => d.checked).length;

  ctx.save();
  drawRoundedRectPath(ctx, x, y, w, h, 24);
  const panelGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  panelGrad.addColorStop(0, 'rgba(13, 30, 56, 0.88)');
  panelGrad.addColorStop(0.55, 'rgba(10, 23, 44, 0.90)');
  panelGrad.addColorStop(1, 'rgba(7, 17, 34, 0.92)');
  ctx.fillStyle = panelGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.30)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  const padX = 26;
  // Strip header
  ctx.font = `800 25px ${STAMP_FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fef3c7';
  ctx.fillText('📅 近7日极寒打卡', x + padX, y + 40);

  const summaryPill =
    dailyStreak > 0
      ? `已打卡 ${checkedCount}/${recentDays.length} 天 · 连胜×${dailyStreak}`
      : `已打卡 ${checkedCount}/${recentDays.length} 天`;
  ctx.font = `700 17px ${STAMP_FONT_STACK}`;
  const spW = Math.max(168, Math.ceil(ctx.measureText(summaryPill).width + 30));
  const spH = 34;
  const spX = x + w - padX - spW;
  const spY = y + 23;
  drawRoundedRectPath(ctx, spX, spY, spW, spH, 17);
  ctx.fillStyle = checkedCount > 0 ? 'rgba(13, 148, 136, 0.36)' : 'rgba(30, 41, 59, 0.64)';
  ctx.fill();
  ctx.strokeStyle = checkedCount > 0 ? 'rgba(94, 234, 212, 0.68)' : 'rgba(148, 163, 184, 0.34)';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = checkedCount > 0 ? '#99f6e4' : '#cbd5e1';
  ctx.fillText(summaryPill, spX + spW * 0.5, spY + spH * 0.52);

  // 7 rounded day tiles
  const tileCount = Math.max(1, recentDays.length);
  const tileGap = 12;
  const innerW = w - padX * 2;
  const tileW = Math.floor((innerW - tileGap * (tileCount - 1)) / tileCount);
  const tileH = 194;
  const tileY = y + 76;
  const totalTilesW = tileW * tileCount + tileGap * (tileCount - 1);
  const startX = x + Math.round((w - totalTilesW) * 0.5);

  for (let i = 0; i < recentDays.length; i++) {
    const day = recentDays[i];
    const tx = startX + i * (tileW + tileGap);
    const tcx = tx + tileW * 0.5;

    ctx.save();
    drawRoundedRectPath(ctx, tx, tileY, tileW, tileH, 18);
    if (day.checked) {
      const tileGrad = ctx.createLinearGradient(tx, tileY, tx, tileY + tileH);
      tileGrad.addColorStop(0, 'rgba(180, 83, 9, 0.44)');
      tileGrad.addColorStop(0.55, 'rgba(13, 74, 92, 0.58)');
      tileGrad.addColorStop(1, 'rgba(6, 78, 59, 0.52)');
      ctx.fillStyle = tileGrad;
      ctx.shadowColor = 'rgba(251, 191, 36, 0.28)';
      ctx.shadowBlur = 12;
      ctx.fill();
      ctx.shadowBlur = 0;
    } else {
      ctx.fillStyle = day.isToday ? 'rgba(16, 36, 66, 0.86)' : 'rgba(11, 22, 42, 0.72)';
      ctx.fill();
    }

    // Border (highlighted glowing cyan-gold border for today)
    if (day.isToday) {
      ctx.strokeStyle = day.checked ? '#fde047' : '#38bdf8';
      ctx.lineWidth = 2.6;
      ctx.shadowColor = day.checked ? 'rgba(253, 224, 71, 0.55)' : 'rgba(56, 189, 248, 0.52)';
      ctx.shadowBlur = 10;
      ctx.stroke();
      ctx.shadowBlur = 0;
    } else {
      ctx.strokeStyle = day.checked ? 'rgba(251, 191, 36, 0.62)' : 'rgba(148, 210, 255, 0.20)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    // Highlighted "今" pill badge on today tile
    if (day.isToday) {
      const badgeW = 28;
      const badgeH = 22;
      const bx = tx + tileW - badgeW - 6;
      const by = tileY + 6;
      drawRoundedRectPath(ctx, bx, by, badgeW, badgeH, 7);
      ctx.fillStyle = day.checked ? '#f59e0b' : '#0284c7';
      ctx.fill();
      ctx.font = `800 13px ${STAMP_FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('今', bx + badgeW * 0.5, by + badgeH * 0.54);
    }

    // Weekday label
    ctx.font = `800 19px ${STAMP_FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = day.checked ? '#fef3c7' : day.isToday ? '#e0f2fe' : '#94a3b8';
    ctx.fillText(day.weekdayLabel, tcx, tileY + 34);

    // MM-DD short date
    ctx.font = `700 16px ${MONO_FONT_STACK}`;
    ctx.fillStyle = day.checked ? '#bae6fd' : 'rgba(148, 163, 184, 0.85)';
    ctx.fillText(day.shortDate, tcx, tileY + 62);

    // Center emblem circle (glowing flame/check for cleared days, frost ring otherwise)
    const iconY = tileY + 114;
    const iconR = 25;
    ctx.beginPath();
    ctx.arc(tcx, iconY, iconR, 0, Math.PI * 2);
    if (day.checked) {
      const orbGrad = ctx.createRadialGradient(tcx, iconY - 6, 4, tcx, iconY, iconR);
      orbGrad.addColorStop(0, 'rgba(253, 224, 71, 0.42)');
      orbGrad.addColorStop(0.6, 'rgba(249, 115, 22, 0.34)');
      orbGrad.addColorStop(1, 'rgba(13, 148, 136, 0.24)');
      ctx.fillStyle = orbGrad;
      ctx.shadowColor = 'rgba(251, 146, 60, 0.62)';
      ctx.shadowBlur = 12;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.font = `800 24px ${STAMP_FONT_STACK}`;
      ctx.fillStyle = '#fef08a';
      ctx.fillText('🔥', tcx, iconY + 1);
    } else {
      ctx.fillStyle = 'rgba(15, 29, 52, 0.86)';
      ctx.fill();
      ctx.strokeStyle = day.isToday ? 'rgba(56, 189, 248, 0.48)' : 'rgba(148, 163, 184, 0.24)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.font = `700 18px ${MONO_FONT_STACK}`;
      ctx.fillStyle = day.isToday ? 'rgba(125, 211, 252, 0.72)' : 'rgba(100, 116, 139, 0.65)';
      ctx.fillText('❄', tcx, iconY + 1);
    }

    // Bottom status caption inside tile
    ctx.font = `700 14.5px ${STAMP_FONT_STACK}`;
    ctx.fillStyle = day.checked
      ? '#6ee7b7'
      : day.isToday
        ? '#7dd3fc'
        : 'rgba(148, 163, 184, 0.65)';
    ctx.fillText(day.checked ? '✓ 已通关' : day.isToday ? '今日挑战' : '未打卡', tcx, tileY + 166);

    ctx.restore();
  }

  ctx.restore();
}

export class PolaroidGalleryController {
  private readonly options: PolaroidGalleryOptions;
  private readonly maxFrames = POLAROID_EXPORT_SPEC.maxGalleryFrames;

  private readonly modalEl: HTMLDivElement;
  private readonly titleEl: HTMLDivElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly cardEl: HTMLDivElement;
  private readonly photoWinEl: HTMLDivElement;
  private readonly previewImg: HTMLImageElement;
  private readonly previewVignetteEl: HTMLDivElement;
  private readonly previewTimeEl: HTMLSpanElement;
  private readonly previewCaptionEl: HTMLSpanElement;
  private readonly previewStampEl: HTMLSpanElement;
  private readonly emptyEl: HTMLDivElement;
  private readonly filterButtons: FilterBtnEntry[] = [];
  private readonly frameStyleButtons: FrameStyleBtnEntry[] = [];
  private readonly captionInput: HTMLInputElement;
  private readonly captionClearBtn: HTMLButtonElement;
  private readonly presetChips: PresetChipEntry[] = [];
  private readonly thumbSlots: ThumbSlotEls[] = [];
  private readonly statusPillEl: HTMLDivElement;
  private readonly manualSnapBtn: HTMLButtonElement;
  private readonly exportBtn: HTMLButtonElement;
  private readonly contactSheetBtn: HTMLButtonElement;
  private readonly avatarMedalBtn: HTMLButtonElement;
  private readonly storyPosterBtn: HTMLButtonElement;

  /** Single reusable offscreen 640x460 canvas (0 canvas/DOM leak) */
  private exportCanvas: HTMLCanvasElement | null = null;
  /** Single reusable offscreen 1280x960 contact sheet canvas (0 canvas/DOM leak) */
  private contactSheetCanvas: HTMLCanvasElement | null = null;
  /** Single reusable offscreen 720x720 avatar medal canvas (0 canvas/DOM leak) */
  private avatarMedalCanvas: HTMLCanvasElement | null = null;
  /** Single reusable offscreen 1080x1920 9:16 story poster canvas (0 canvas/DOM leak) */
  private storyPosterCanvas: HTMLCanvasElement | null = null;

  private opened = false;
  private selectedIndex = -1;
  private activeFilter: PolaroidFilterId = 'original';
  private activeFrameStyle: PolaroidFrameStyleId = 'classic_ivory';
  private customCaption = '';
  private exporting = false;
  private readonly boundKeyDown: (e: KeyboardEvent) => void;

  constructor(parent: HTMLElement, options: PolaroidGalleryOptions) {
    this.options = options;

    this.modalEl = document.createElement('div');
    this.modalEl.id = 'polaroid-gallery-modal';
    this.modalEl.dataset.qa = 'polaroid-gallery-modal';
    this.modalEl.className = 'polaroid-modal-backdrop hidden';
    this.modalEl.setAttribute('role', 'dialog');
    this.modalEl.setAttribute('aria-modal', 'true');
    this.modalEl.setAttribute('aria-label', '本局极地胶片相册');
    this.modalEl.setAttribute('aria-hidden', 'true');

    const dialog = document.createElement('div');
    dialog.className = 'polaroid-modal-dialog';

    // 1. Header
    const header = document.createElement('div');
    header.className = 'polaroid-modal-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'polaroid-modal-title-wrap';

    this.titleEl = document.createElement('div');
    this.titleEl.className = 'polaroid-modal-title';
    this.titleEl.textContent = `🎞️ 本局极地胶片 · 0/${this.maxFrames}`;

    const subtitleEl = document.createElement('div');
    subtitleEl.className = 'polaroid-modal-subtitle';
    subtitleEl.textContent = 'ARCTIC FILM LIGHTBOX · 滤镜 · 相框 · 9:16 竖屏海报';
    titleWrap.append(this.titleEl, subtitleEl);

    this.closeBtn = document.createElement('button');
    this.closeBtn.id = 'btn-close-polaroid-gallery';
    this.closeBtn.dataset.testid = 'close-polaroid-gallery-btn';
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'polaroid-close-btn';
    this.closeBtn.setAttribute('aria-label', '关闭本局极地胶片相册');
    this.closeBtn.textContent = '✕';
    this.closeBtn.addEventListener('click', () => this.close());

    header.append(titleWrap, this.closeBtn);

    // 2. Main Lightbox Preview Stage
    const stage = document.createElement('div');
    stage.className = 'polaroid-stage';

    this.cardEl = document.createElement('div');
    this.cardEl.className = 'polaroid-card hidden';
    this.cardEl.dataset.qa = 'polaroid-preview-card';
    this.cardEl.dataset.filter = this.activeFilter;
    this.cardEl.dataset.frameStyle = this.activeFrameStyle;

    const tape = document.createElement('div');
    tape.className = 'polaroid-card-tape';
    tape.setAttribute('aria-hidden', 'true');

    this.photoWinEl = document.createElement('div');
    this.photoWinEl.className = 'polaroid-photo-window';
    this.photoWinEl.dataset.filter = this.activeFilter;

    this.previewImg = document.createElement('img');
    this.previewImg.className = 'polaroid-photo-img';
    this.previewImg.alt = '极地胶片预览';

    this.previewVignetteEl = document.createElement('div');
    this.previewVignetteEl.className = 'polaroid-photo-vignette';
    this.previewVignetteEl.setAttribute('aria-hidden', 'true');

    this.previewTimeEl = document.createElement('span');
    this.previewTimeEl.className = 'polaroid-timecode';
    this.previewTimeEl.textContent = '00:00';

    this.photoWinEl.append(this.previewImg, this.previewVignetteEl, this.previewTimeEl);

    const chin = document.createElement('div');
    chin.className = 'polaroid-chin';

    this.previewCaptionEl = document.createElement('span');
    this.previewCaptionEl.className = 'polaroid-caption';
    this.previewCaptionEl.dataset.qa = 'polaroid-preview-caption';
    this.previewCaptionEl.textContent = '极寒瞬间';

    this.previewStampEl = document.createElement('span');
    this.previewStampEl.className = 'polaroid-stamp';
    this.previewStampEl.textContent = buildStampText(this.activeFilter);

    chin.append(this.previewCaptionEl, this.previewStampEl);
    this.cardEl.append(tape, this.photoWinEl, chin);

    this.emptyEl = document.createElement('div');
    this.emptyEl.className = 'polaroid-empty';
    this.emptyEl.dataset.qa = 'polaroid-empty-state';

    const emptyIcon = document.createElement('div');
    emptyIcon.className = 'polaroid-empty-icon';
    emptyIcon.textContent = '🎞️';
    emptyIcon.setAttribute('aria-hidden', 'true');

    const emptyText = document.createElement('div');
    emptyText.className = 'polaroid-empty-text';
    emptyText.textContent = '尚无极地胶片 · 点击下方立即抓拍或等待高光瞬间';

    const emptySub = document.createElement('div');
    emptySub.className = 'polaroid-empty-sub';
    emptySub.textContent = '支持 4 档滤镜 · 3 款相框 · 单帧 / 2×2 / 勋章 / 9:16 海报';

    this.emptyEl.append(emptyIcon, emptyText, emptySub);
    stage.append(this.cardEl, this.emptyEl);

    // 3. Cinematic 4-Filter Selector Bar
    const filterRow = document.createElement('div');
    filterRow.id = 'polaroid-filter-row';
    filterRow.dataset.qa = 'polaroid-filter-row';
    filterRow.className = 'polaroid-filter-row';
    filterRow.setAttribute('role', 'radiogroup');
    filterRow.setAttribute('aria-label', '极地胶片滤镜');

    for (const filterId of POLAROID_FILTER_ORDER) {
      const def = POLAROID_FILTERS[filterId];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `polaroid-filter-btn filter-${filterId}${filterId === this.activeFilter ? ' active' : ''}`;
      btn.dataset.polaroidFilter = filterId;
      btn.dataset.testid = `polaroid-filter-${filterId}`;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', filterId === this.activeFilter ? 'true' : 'false');
      btn.setAttribute('aria-label', def.label);
      btn.title = def.label;

      const swatch = document.createElement('span');
      swatch.className = `polaroid-filter-swatch swatch-${filterId}`;
      swatch.setAttribute('aria-hidden', 'true');

      const labelSpan = document.createElement('span');
      labelSpan.className = 'polaroid-filter-label';
      labelSpan.textContent = def.label;

      btn.append(swatch, labelSpan);
      btn.addEventListener('click', () => {
        this.setFilter(filterId);
        this.setStatus(`🎨 已切换滤镜 · ${def.label}`, 'neutral');
      });

      filterRow.appendChild(btn);
      this.filterButtons.push({ id: filterId, button: btn });
    }

    // 3b. 3-Option Vintage Polaroid Frame Style Capsule Strip
    const frameStrip = document.createElement('div');
    frameStrip.id = 'polaroid-frame-strip';
    frameStrip.dataset.qa = 'polaroid-frame-strip';
    frameStrip.className = 'polaroid-frame-strip';
    frameStrip.setAttribute('role', 'radiogroup');
    frameStrip.setAttribute('aria-label', '拍立得相框风格');

    for (const styleId of POLAROID_FRAME_STYLE_ORDER) {
      const def = POLAROID_FRAME_STYLES[styleId];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `btn-polaroid-frame-${styleId}`;
      btn.className = `polaroid-frame-btn frame-${styleId}${styleId === this.activeFrameStyle ? ' active' : ''}`;
      btn.dataset.frame = styleId;
      btn.dataset.testid = `polaroid-frame-${styleId}`;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', styleId === this.activeFrameStyle ? 'true' : 'false');
      btn.setAttribute('aria-label', def.label);
      btn.title = def.label;

      const swatch = document.createElement('span');
      swatch.className = `polaroid-frame-swatch swatch-frame-${styleId}`;
      swatch.setAttribute('aria-hidden', 'true');

      const labelSpan = document.createElement('span');
      labelSpan.className = 'polaroid-frame-label';
      labelSpan.textContent = def.label;

      btn.append(swatch, labelSpan);
      btn.addEventListener('click', () => {
        this.setFrameStyle(styleId);
        this.setStatus(`🖼️ 已切换相框 · ${def.label}`, 'neutral');
      });

      frameStrip.appendChild(btn);
      this.frameStyleButtons.push({ id: styleId, button: btn });
    }

    // 4. Custom Handwritten Caption Row + 3 Poetic Quick-Tag Chips
    const captionRow = document.createElement('div');
    captionRow.id = 'polaroid-caption-row';
    captionRow.dataset.qa = 'polaroid-caption-row';
    captionRow.className = 'polaroid-caption-row';

    this.captionInput = document.createElement('input');
    this.captionInput.id = 'polaroid-caption-input';
    this.captionInput.dataset.testid = 'polaroid-caption-input';
    this.captionInput.type = 'text';
    this.captionInput.className = 'polaroid-caption-input';
    this.captionInput.maxLength = POLAROID_CAPTION_MAX_LEN;
    this.captionInput.autocomplete = 'off';
    this.captionInput.spellcheck = false;
    this.captionInput.placeholder = '输入自定义注脚（留空使用默认）';
    this.captionInput.setAttribute('aria-label', '自定义拍立得手写注脚');

    this.captionInput.addEventListener('input', () => {
      const sanitized = sanitizeCaptionInput(this.captionInput.value);
      if (this.captionInput.value !== sanitized) {
        this.captionInput.value = sanitized;
      }
      this.customCaption = sanitized;
      this.syncCaptionUi();
    });

    // Prevent game WASD/Space/hotkey listeners on window from intercepting typing
    this.captionInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.captionInput.blur();
        this.close();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        this.captionInput.blur();
      }
      e.stopPropagation();
    });
    this.captionInput.addEventListener('keyup', (e) => {
      e.stopPropagation();
    });

    this.captionClearBtn = document.createElement('button');
    this.captionClearBtn.id = 'btn-polaroid-caption-clear';
    this.captionClearBtn.dataset.testid = 'polaroid-caption-clear-btn';
    this.captionClearBtn.type = 'button';
    this.captionClearBtn.className = 'polaroid-caption-clear-btn is-empty';
    this.captionClearBtn.setAttribute('aria-label', '清除自定义注脚并恢复默认');
    this.captionClearBtn.title = '恢复默认注脚';
    this.captionClearBtn.textContent = '重置';
    this.captionClearBtn.addEventListener('click', () => {
      this.setCaption('');
      this.setStatus('✍️ 已恢复默认胶片注脚', 'neutral');
    });

    captionRow.append(this.captionInput, this.captionClearBtn);

    const presetRow = document.createElement('div');
    presetRow.id = 'polaroid-preset-row';
    presetRow.dataset.qa = 'polaroid-preset-row';
    presetRow.className = 'polaroid-preset-row';
    presetRow.setAttribute('role', 'group');
    presetRow.setAttribute('aria-label', '快捷诗意注脚标签');

    for (let i = 0; i < POLAROID_CAPTION_PRESETS.length; i++) {
      const presetText = POLAROID_CAPTION_PRESETS[i];
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'polaroid-preset-chip';
      chip.dataset.polaroidPreset = presetText;
      chip.dataset.testid = `polaroid-preset-${i}`;
      chip.setAttribute('aria-pressed', 'false');
      chip.textContent = presetText;
      chip.addEventListener('click', () => {
        this.setCaption(presetText);
        this.setStatus(`✍️ 已套用注脚 · ${presetText}`, 'warm');
      });
      presetRow.appendChild(chip);
      this.presetChips.push({ text: presetText, button: chip });
    }

    // 5. Film Strip Thumbnails Row (fixed reusable 3 slots)
    const strip = document.createElement('div');
    strip.className = 'polaroid-strip';
    strip.dataset.qa = 'polaroid-film-strip';
    strip.setAttribute('role', 'listbox');
    strip.setAttribute('aria-label', '本局胶片缩略条');

    for (let i = 0; i < this.maxFrames; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'polaroid-thumb-btn is-empty';
      btn.dataset.slotIndex = String(i);
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', 'false');
      btn.disabled = true;

      const mediaWrap = document.createElement('div');
      mediaWrap.className = 'polaroid-thumb-media hidden';

      const img = document.createElement('img');
      img.className = 'polaroid-thumb-img';
      img.alt = `极地胶片第 ${i + 1} 帧`;

      const timeEl = document.createElement('span');
      timeEl.className = 'polaroid-thumb-time';
      timeEl.textContent = '00:00';

      mediaWrap.append(img, timeEl);

      const labelEl = document.createElement('span');
      labelEl.className = 'polaroid-thumb-label hidden';

      const emptyWrap = document.createElement('div');
      emptyWrap.className = 'polaroid-thumb-empty-slot';
      const slotNum = document.createElement('span');
      slotNum.className = 'polaroid-thumb-slot-num';
      slotNum.textContent = `0${i + 1}`;
      const slotHint = document.createElement('span');
      slotHint.textContent = '待抓拍';
      emptyWrap.append(slotNum, slotHint);

      btn.append(mediaWrap, labelEl, emptyWrap);
      btn.addEventListener('click', () => {
        const list = this.getClampedHighlights();
        if (i >= 0 && i < list.length) {
          this.selectedIndex = i;
          this.refresh();
          const chosen = list[i];
          this.setStatus(
            `🎞️ 正在预览第 ${i + 1}/${this.maxFrames} 帧 · ${chosen.label || '极寒瞬间'} (${chosen.timeLabel || formatGameHourClock(chosen.hour)})`,
            'neutral'
          );
        }
      });

      strip.appendChild(btn);
      this.thumbSlots.push({
        button: btn,
        mediaWrap,
        img,
        timeEl,
        labelEl,
        emptyWrap,
      });
    }

    // 6. Inline Status Pill
    this.statusPillEl = document.createElement('div');
    this.statusPillEl.className = 'polaroid-status-pill';
    this.statusPillEl.setAttribute('aria-live', 'polite');
    this.statusPillEl.textContent = '高光瞬间自动抓拍 · 亦可点击下方立即留影';

    // 7. Bottom Action Row
    const actions = document.createElement('div');
    actions.className = 'polaroid-actions';

    this.manualSnapBtn = document.createElement('button');
    this.manualSnapBtn.id = 'btn-polaroid-manual-snap';
    this.manualSnapBtn.dataset.testid = 'polaroid-manual-snap-btn';
    this.manualSnapBtn.type = 'button';
    this.manualSnapBtn.className = 'polaroid-action-btn polaroid-btn-snap';
    this.manualSnapBtn.textContent = '📸 立即抓拍一帧';
    this.manualSnapBtn.addEventListener('click', () => this.handleManualSnap());

    this.exportBtn = document.createElement('button');
    this.exportBtn.id = 'btn-polaroid-export-single';
    this.exportBtn.dataset.testid = 'polaroid-export-single-btn';
    this.exportBtn.type = 'button';
    this.exportBtn.className = 'polaroid-action-btn polaroid-btn-export';
    this.exportBtn.textContent = '⬇️ 保存此拍立得';
    this.exportBtn.disabled = true;
    this.exportBtn.addEventListener('click', () => {
      if (this.exporting || this.selectedIndex < 0) return;
      void this.shareOrDownloadAt(this.selectedIndex);
    });

    this.contactSheetBtn = document.createElement('button');
    this.contactSheetBtn.id = 'btn-polaroid-contact-sheet';
    this.contactSheetBtn.dataset.testid = 'polaroid-contact-sheet-btn';
    this.contactSheetBtn.type = 'button';
    this.contactSheetBtn.className = 'polaroid-action-btn polaroid-btn-contact';
    this.contactSheetBtn.textContent = '🎞️ 2×2 胶片印样';
    this.contactSheetBtn.addEventListener('click', () => {
      if (this.exporting) return;
      void this.exportContactSheet({ share: true });
    });

    this.avatarMedalBtn = document.createElement('button');
    this.avatarMedalBtn.id = 'btn-polaroid-avatar-medal';
    this.avatarMedalBtn.dataset.testid = 'polaroid-avatar-medal-btn';
    this.avatarMedalBtn.type = 'button';
    this.avatarMedalBtn.className = 'polaroid-action-btn polaroid-btn-medal';
    this.avatarMedalBtn.textContent = '🏅 1:1 头像勋章';
    this.avatarMedalBtn.disabled = true;
    this.avatarMedalBtn.addEventListener('click', () => {
      if (this.exporting || this.selectedIndex < 0) return;
      void this.exportAvatarMedal(true);
    });

    this.storyPosterBtn = document.createElement('button');
    this.storyPosterBtn.id = 'btn-polaroid-story-poster';
    this.storyPosterBtn.dataset.testid = 'polaroid-story-poster-btn';
    this.storyPosterBtn.type = 'button';
    this.storyPosterBtn.className = 'polaroid-action-btn polaroid-btn-story';
    this.storyPosterBtn.textContent = '📱 9:16 竖屏海报';
    this.storyPosterBtn.disabled = true;
    this.storyPosterBtn.addEventListener('click', () => {
      if (this.exporting || this.selectedIndex < 0) return;
      void this.exportStoryPoster(true);
    });

    actions.append(
      this.manualSnapBtn,
      this.exportBtn,
      this.contactSheetBtn,
      this.avatarMedalBtn,
      this.storyPosterBtn
    );

    dialog.append(
      header,
      stage,
      filterRow,
      frameStrip,
      captionRow,
      presetRow,
      strip,
      this.statusPillEl,
      actions
    );
    this.modalEl.appendChild(dialog);

    // Close on backdrop click
    this.modalEl.addEventListener('click', (e) => {
      if (e.target === this.modalEl) {
        this.close();
      }
    });

    this.boundKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && this.opened) {
        e.preventDefault();
        this.close();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.boundKeyDown);
    }

    parent.appendChild(this.modalEl);
    this.refresh();
  }

  private getClampedHighlights(): HighlightSnapshot[] {
    const raw = this.options.getHighlights();
    if (!Array.isArray(raw) || raw.length === 0) return [];
    return raw.slice(0, this.maxFrames);
  }

  private getCurrentFrameDefaultLabel(list?: HighlightSnapshot[]): string {
    const frames = list ?? this.getClampedHighlights();
    if (this.selectedIndex >= 0 && this.selectedIndex < frames.length) {
      return frames[this.selectedIndex].label || '极寒瞬间';
    }
    return '极寒瞬间';
  }

  private getEffectiveCaption(defaultLabel: string): string {
    const trimmed = this.customCaption.trim();
    return trimmed.length > 0 ? trimmed : defaultLabel || '极寒瞬间';
  }

  private setStatus(text: string, tone: StatusTone = 'neutral'): void {
    this.statusPillEl.textContent = text;
    this.statusPillEl.className =
      tone === 'neutral' ? 'polaroid-status-pill' : `polaroid-status-pill tone-${tone}`;
  }

  private syncFilterUi(): void {
    const filterDef = POLAROID_FILTERS[this.activeFilter];
    this.cardEl.dataset.filter = this.activeFilter;
    this.photoWinEl.dataset.filter = this.activeFilter;
    this.previewImg.style.filter = filterDef.cssFilter;
    this.previewVignetteEl.style.background = VIGNETTE_PREVIEW_STYLE[this.activeFilter];
    this.previewStampEl.textContent = buildStampText(this.activeFilter);

    for (const entry of this.filterButtons) {
      const isActive = entry.id === this.activeFilter;
      entry.button.classList.toggle('active', isActive);
      entry.button.setAttribute('aria-checked', isActive ? 'true' : 'false');
    }
  }

  private syncFrameStyleUi(): void {
    this.cardEl.dataset.frameStyle = this.activeFrameStyle;
    for (const entry of this.frameStyleButtons) {
      const isActive = entry.id === this.activeFrameStyle;
      entry.button.classList.toggle('active', isActive);
      entry.button.setAttribute('aria-checked', isActive ? 'true' : 'false');
    }
  }

  private setExportButtonsDisabled(disabled: boolean): void {
    this.exportBtn.disabled = disabled;
    this.contactSheetBtn.disabled = disabled;
    this.avatarMedalBtn.disabled = disabled;
    this.storyPosterBtn.disabled = disabled;
  }

  private syncCaptionUi(list?: HighlightSnapshot[]): void {
    const defaultLabel = this.getCurrentFrameDefaultLabel(list);
    const effective = this.getEffectiveCaption(defaultLabel);
    this.previewCaptionEl.textContent = effective;
    this.captionInput.placeholder =
      defaultLabel && defaultLabel !== '极寒瞬间'
        ? `输入自定义注脚（留空：${defaultLabel}）`
        : '输入自定义注脚（留空使用默认）';

    if (this.captionInput.value !== this.customCaption) {
      this.captionInput.value = this.customCaption;
    }

    const trimmed = this.customCaption.trim();
    this.captionClearBtn.classList.toggle('is-empty', trimmed.length === 0);

    for (const chip of this.presetChips) {
      const matched = trimmed.length > 0 && trimmed === chip.text;
      chip.button.classList.toggle('active', matched);
      chip.button.setAttribute('aria-pressed', matched ? 'true' : 'false');
    }
  }

  private handleManualSnap(): void {
    const snapped = this.options.onManualCapture();
    const list = this.getClampedHighlights();

    if (!snapped) {
      this.refresh();
      this.setStatus('⚠️ 当前画面暂不可抓拍，请稍后再试', 'warn');
      this.options.onNotify?.('⚠️ 暂无法抓拍当前画面', 'warn');
      return;
    }

    let targetIdx = list.length - 1;
    for (let i = list.length - 1; i >= 0; i--) {
      if (
        list[i] === snapped ||
        (list[i].dataUrl === snapped.dataUrl && list[i].timeLabel === snapped.timeLabel)
      ) {
        targetIdx = i;
        break;
      }
    }
    this.selectedIndex = targetIdx;
    this.refresh();

    const timeText = snapped.timeLabel || formatGameHourClock(snapped.hour);
    const caption = snapped.label || '极寒留影';
    this.setStatus(
      `📸 已抓拍第 ${Math.max(1, targetIdx + 1)}/${this.maxFrames} 帧 · ${caption} (${timeText})`,
      'warm'
    );
    this.options.onNotify?.(`📸 已收入极地胶片：${caption}`, 'warm');
  }

  public setFilter(id: PolaroidFilterId): PolaroidFilterId {
    const nextFilter: PolaroidFilterId = isPolaroidFilterId(id) ? id : 'original';
    this.activeFilter = nextFilter;
    this.syncFilterUi();
    return this.activeFilter;
  }

  public setFrameStyle(style: PolaroidFrameStyleId): PolaroidGalleryState {
    const nextStyle: PolaroidFrameStyleId = isPolaroidFrameStyleId(style)
      ? style
      : 'classic_ivory';
    this.activeFrameStyle = nextStyle;
    this.syncFrameStyleUi();
    return this.getState();
  }

  public setCaption(text: string): string {
    this.customCaption = sanitizeCaptionInput(text);
    this.syncCaptionUi();
    return this.customCaption;
  }

  public resetCustomization(): void {
    this.activeFilter = 'original';
    this.activeFrameStyle = 'classic_ivory';
    this.customCaption = '';
    this.refresh();
  }

  public getState(): PolaroidGalleryState {
    const list = this.getClampedHighlights();
    const count = list.length;
    const validIndex =
      count === 0 ? -1 : this.selectedIndex >= 0 && this.selectedIndex < count ? this.selectedIndex : count - 1;
    const defaultLabel =
      validIndex >= 0 && validIndex < count ? list[validIndex].label || '极寒瞬间' : '极寒瞬间';
    return {
      open: this.opened,
      selectedIndex: validIndex,
      frameCount: count,
      filter: this.activeFilter,
      frameStyle: this.activeFrameStyle,
      customCaption: this.customCaption,
      effectiveCaption: this.getEffectiveCaption(defaultLabel),
    };
  }

  public open(initialIndex?: number): void {
    const list = this.getClampedHighlights();
    if (list.length === 0) {
      this.selectedIndex = -1;
    } else if (
      typeof initialIndex === 'number' &&
      Number.isInteger(initialIndex) &&
      initialIndex >= 0 &&
      initialIndex < list.length
    ) {
      this.selectedIndex = initialIndex;
    } else if (this.selectedIndex < 0 || this.selectedIndex >= list.length) {
      this.selectedIndex = list.length - 1;
    }

    this.opened = true;
    this.modalEl.classList.remove('hidden');
    this.modalEl.setAttribute('aria-hidden', 'false');
    this.refresh();

    if (list.length > 0 && this.selectedIndex >= 0) {
      this.setStatus(
        `选择滤镜与注脚后一键保存 · ${POLAROID_EXPORT_SPEC.width}×${POLAROID_EXPORT_SPEC.height} PNG`,
        'neutral'
      );
    } else {
      this.setStatus('高光瞬间自动抓拍 · 亦可点击下方立即留影', 'neutral');
    }
  }

  public close(): void {
    this.opened = false;
    this.modalEl.classList.add('hidden');
    this.modalEl.setAttribute('aria-hidden', 'true');
  }

  public isOpen(): boolean {
    return this.opened;
  }

  public getSelectedIndex(): number {
    return this.selectedIndex;
  }

  public refresh(): void {
    const list = this.getClampedHighlights();
    const count = list.length;

    if (count === 0) {
      this.selectedIndex = -1;
    } else if (this.selectedIndex < 0 || this.selectedIndex >= count) {
      this.selectedIndex = count - 1;
    }

    this.titleEl.textContent = `🎞️ 本局极地胶片 · ${count}/${this.maxFrames}`;

    // Update main lightbox preview
    if (count === 0 || this.selectedIndex < 0) {
      this.cardEl.classList.add('hidden');
      this.emptyEl.classList.remove('hidden');
      this.exportBtn.disabled = true;
      this.avatarMedalBtn.disabled = true;
      this.storyPosterBtn.disabled = true;
    } else {
      const current = list[this.selectedIndex];
      const timeLabel = current.timeLabel || formatGameHourClock(current.hour);
      const defaultLabel = current.label || '极寒瞬间';
      if (this.previewImg.getAttribute('src') !== current.dataUrl) {
        this.previewImg.src = current.dataUrl;
      }
      this.previewImg.alt = `${defaultLabel} (${timeLabel})`;
      this.previewTimeEl.textContent = timeLabel;

      this.emptyEl.classList.add('hidden');
      this.cardEl.classList.remove('hidden');
      this.exportBtn.disabled = this.exporting;
      this.avatarMedalBtn.disabled = this.exporting;
      this.storyPosterBtn.disabled = this.exporting;
    }
    this.contactSheetBtn.disabled = this.exporting;

    this.syncFilterUi();
    this.syncFrameStyleUi();
    this.syncCaptionUi(list);

    // Update fixed 3 film strip thumbnail slots
    for (let i = 0; i < this.thumbSlots.length; i++) {
      const slot = this.thumbSlots[i];
      const snap = list[i];
      if (!snap) {
        slot.button.className = 'polaroid-thumb-btn is-empty';
        slot.button.disabled = true;
        slot.button.setAttribute('aria-selected', 'false');
        slot.button.setAttribute('aria-label', `胶片槽位 ${i + 1}：空`);
        slot.mediaWrap.classList.add('hidden');
        slot.labelEl.classList.add('hidden');
        slot.emptyWrap.classList.remove('hidden');
      } else {
        const isActive = i === this.selectedIndex;
        const timeLabel = snap.timeLabel || formatGameHourClock(snap.hour);
        const caption = snap.label || '极寒瞬间';
        slot.button.className = `polaroid-thumb-btn${isActive ? ' active' : ''}`;
        slot.button.disabled = false;
        slot.button.setAttribute('aria-selected', isActive ? 'true' : 'false');
        slot.button.setAttribute('aria-label', `胶片 ${i + 1}：${caption} ${timeLabel}`);

        if (slot.img.getAttribute('src') !== snap.dataUrl) {
          slot.img.src = snap.dataUrl;
        }
        slot.timeEl.textContent = timeLabel;
        slot.labelEl.textContent = caption;

        slot.emptyWrap.classList.add('hidden');
        slot.mediaWrap.classList.remove('hidden');
        slot.labelEl.classList.remove('hidden');
      }
    }
  }

  private getExportCanvas(): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    if (!this.exportCanvas) {
      this.exportCanvas = document.createElement('canvas');
    }
    if (this.exportCanvas.width !== POLAROID_EXPORT_SPEC.width) {
      this.exportCanvas.width = POLAROID_EXPORT_SPEC.width;
    }
    if (this.exportCanvas.height !== POLAROID_EXPORT_SPEC.height) {
      this.exportCanvas.height = POLAROID_EXPORT_SPEC.height;
    }
    return this.exportCanvas;
  }

  private getContactSheetCanvas(): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    if (!this.contactSheetCanvas) {
      this.contactSheetCanvas = document.createElement('canvas');
    }
    if (this.contactSheetCanvas.width !== POLAROID_CONTACT_SHEET_SPEC.width) {
      this.contactSheetCanvas.width = POLAROID_CONTACT_SHEET_SPEC.width;
    }
    if (this.contactSheetCanvas.height !== POLAROID_CONTACT_SHEET_SPEC.height) {
      this.contactSheetCanvas.height = POLAROID_CONTACT_SHEET_SPEC.height;
    }
    return this.contactSheetCanvas;
  }

  private getAvatarMedalCanvas(): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    if (!this.avatarMedalCanvas) {
      this.avatarMedalCanvas = document.createElement('canvas');
    }
    const size = POLAROID_AVATAR_MEDAL_SPEC.size;
    if (this.avatarMedalCanvas.width !== size) {
      this.avatarMedalCanvas.width = size;
    }
    if (this.avatarMedalCanvas.height !== size) {
      this.avatarMedalCanvas.height = size;
    }
    return this.avatarMedalCanvas;
  }

  private getStoryPosterCanvas(): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    if (!this.storyPosterCanvas) {
      this.storyPosterCanvas = document.createElement('canvas');
    }
    const { width, height } = POLAROID_STORY_POSTER_SPEC;
    if (this.storyPosterCanvas.width !== width) {
      this.storyPosterCanvas.width = width;
    }
    if (this.storyPosterCanvas.height !== height) {
      this.storyPosterCanvas.height = height;
    }
    return this.storyPosterCanvas;
  }

  private resolveRunSummary(): ResolvedContactRunSummary {
    let raw: PolaroidRunSummary | null = null;
    try {
      raw = this.options.getRunSummary?.() ?? null;
    } catch {
      raw = null;
    }
    const stats: Frostfall3DStats = raw?.stats ?? loadFrostfallStats();
    const state: GameStateSnapshot | null = raw?.state ?? null;

    const difficulty: DifficultyMode =
      state?.difficulty && Object.prototype.hasOwnProperty.call(DIFFICULTY_PROFILES, state.difficulty)
        ? state.difficulty
        : 'normal';
    const profile = DIFFICULTY_PROFILES[difficulty];
    const dailySeedCode =
      state?.dailySeed?.code ?? state?.metrics?.dailySeedCode ?? null;
    const dailyStreak = Math.max(0, Math.floor(Number(stats.dailyStreak) || 0));
    const dailyWinHistory = Array.isArray(stats.dailyWinHistory)
      ? [...stats.dailyWinHistory]
      : [];
    const hours = state
      ? Math.max(0, Number(state.weather?.hours ?? state.metrics?.hoursSurvived ?? 0))
      : Math.max(0, Number(stats.bestHours) || 0);
    const score = state
      ? Math.max(0, Math.round(Number(state.metrics?.score ?? 0)))
      : Math.max(0, Math.round(Number(stats.bestScore) || 0));

    let survivors: PolaroidSurvivorBadge[];
    if (Array.isArray(raw?.survivors) && raw.survivors.length > 0) {
      survivors = raw.survivors.slice(0, 4).map((s, idx) => ({
        id: s.id || `surv_${idx}`,
        name: s.name || FALLBACK_SURVIVOR_CREW[idx]?.name || `幸存者${idx + 1}`,
        alive: Boolean(s.alive),
        rescued: Boolean(s.rescued),
      }));
    } else if (state && Array.isArray(state.survivors) && state.survivors.length > 0) {
      survivors = state.survivors.slice(0, 4).map((s) => ({
        id: s.id,
        name: s.name,
        alive: Boolean(s.alive),
        rescued: (Number(s.joinedHour) || 0) > 0,
      }));
    } else {
      const fallbackAlive = Math.max(
        0,
        Math.min(4, Math.round(Number(stats.bestSurvivorsAlive) || 0))
      );
      const fallbackTotal = Math.max(2, Math.min(4, fallbackAlive));
      survivors = FALLBACK_SURVIVOR_CREW.slice(0, fallbackTotal).map((crew, idx) => ({
        id: crew.id,
        name: crew.name,
        alive: idx < fallbackAlive,
        rescued: crew.rescued,
      }));
    }

    const survivorsAlive = survivors.filter((s) => s.alive).length;
    const survivorsTotal = Math.max(survivors.length, survivorsAlive, 2);
    const sledDogAdopted =
      typeof raw?.sledDogAdopted === 'boolean'
        ? raw.sledDogAdopted
        : typeof state?.sledDogAdopted === 'boolean'
          ? state.sledDogAdopted
          : Boolean(state?.sledDog?.adopted);

    const mutators: MutatorId[] = state
      ? Array.isArray(state.mutators)
        ? state.mutators
        : Array.isArray(state.metrics?.mutators)
          ? state.metrics.mutators
          : []
      : [];
    const mutatorScoreMult = state
      ? Math.max(
          1,
          Number(state.mutatorScoreMult) ||
            Number(state.metrics?.mutatorScoreMult) ||
            computeMutatorScoreMult(mutators)
        )
      : Math.max(1, Number(stats.bestMutatorMult) || 1);
    const fullMutatorVictories = Math.max(
      0,
      Math.floor(Number(stats.fullMutatorVictories) || 0)
    );
    const isFullMutatorMaster =
      isFullMutatorCombo(mutators) || fullMutatorVictories > 0 || mutatorScoreMult >= 1.8;
    const outsideTempC =
      state && typeof state.weather?.outsideTempC === 'number' && Number.isFinite(state.weather.outsideTempC)
        ? Math.round(state.weather.outsideTempC)
        : null;
    const dateStr =
      state?.dailySeed?.dateStr ||
      state?.metrics?.dailySeedDate ||
      getTodayDateString();

    return {
      difficulty,
      modeLabel: profile.shortLabel,
      modeBadge: profile.badge,
      dailySeedCode,
      dailyStreak,
      dailyWinHistory,
      hours,
      score,
      survivorsAlive,
      survivorsTotal,
      survivors,
      sledDogAdopted,
      mutators,
      mutatorScoreMult,
      fullMutatorVictories,
      isFullMutatorMaster,
      outsideTempC,
      dateStr,
    };
  }

  private async renderPolaroidFrame(
    index: number,
    snapshot: HighlightSnapshot
  ): Promise<PolaroidExportResult | null> {
    const canvas = this.getExportCanvas();
    if (!canvas) return null;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    const W = POLAROID_EXPORT_SPEC.width;
    const H = POLAROID_EXPORT_SPEC.height;
    const timeLabel = snapshot.timeLabel || formatGameHourClock(snapshot.hour);
    const label = snapshot.label || '极寒瞬间';
    const filter = this.activeFilter;
    const frameStyle = this.activeFrameStyle;
    const frameDef = POLAROID_FRAME_STYLES[frameStyle];
    const effectiveCaption = this.getEffectiveCaption(label);

    const decodedImg = await loadImageFromDataUrl(snapshot.dataUrl);

    ctx.save();
    ctx.clearRect(0, 0, W, H);

    // 1. Styled Polaroid card stock (classic_ivory / darkroom_noir / aurora_frost) + deterministic micro-grain
    const seed = hashStringToSeed(
      `polaroid-v15:${index}:${timeLabel}:${label}:${filter}:${frameStyle}:${effectiveCaption}`
    );
    const rng = createMulberry32(seed);
    drawStyledPolaroidStock(ctx, { x: 0, y: 0, w: W, h: H }, frameStyle, 0, rng, {
      grainCount: 240,
    });

    // 2. Recessed inner photo window (x: 28, y: 26, w: 584, h: 344)
    const { x: px, y: py, w: pw, h: ph } = PHOTO_WIN;

    ctx.save();
    ctx.beginPath();
    ctx.rect(px, py, pw, ph);
    ctx.clip();

    // Deep arctic backdrop fallback
    const fallbackGrad = ctx.createLinearGradient(px, py, px + pw, py + ph);
    fallbackGrad.addColorStop(0, '#0a1b33');
    fallbackGrad.addColorStop(1, '#172554');
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(px, py, pw, ph);

    if (decodedImg) {
      drawCoverImage(ctx, decodedImg, px, py, pw, ph);
    } else {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 26px ${STAMP_FONT_STACK}`;
      ctx.fillStyle = 'rgba(186, 230, 253, 0.72)';
      ctx.fillText('🎞️ FROSTFALL 3D', px + pw * 0.5, py + ph * 0.5);
    }

    // 3a. Explicit deterministic pixel-level RGBA film grading (arctic_cyan / hearth_gold / noir_film)
    applyPolaroidPixelGrade(ctx, filter, seed ^ 0x5f3759df);

    // 3b. Color-matched radial vignette + tonal edge framing
    drawFilterVignette(ctx, filter);

    // 3c. Subtle deterministic optical dust specks over photo window
    const speckCount = filter === 'noir_film' ? 280 : filter === 'original' ? 110 : 180;
    for (let i = 0; i < speckCount; i++) {
      const gx = px + rng() * pw;
      const gy = py + rng() * ph;
      const bright = i % 2 === 0;
      const alpha = (filter === 'original' ? 0.018 : 0.026) + rng() * 0.04;
      ctx.fillStyle = bright
        ? `rgba(255, 248, 235, ${alpha.toFixed(3)})`
        : `rgba(12, 16, 24, ${alpha.toFixed(3)})`;
      ctx.fillRect(gx, gy, 1.25, 1.25);
    }

    // 4. Classic glowing amber-red digital film camera date/time stamp (bottom-right of photo)
    const stampText = `${timeLabel} · FROSTFALL 3D`;
    ctx.save();
    ctx.font = `800 16px ${MONO_FONT_STACK}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';

    // Soft dark legibility backing behind quartz imprint
    const stampW = ctx.measureText(stampText).width;
    const scrimGrad = ctx.createLinearGradient(
      px + pw - stampW - 36,
      py + ph - 36,
      px + pw,
      py + ph
    );
    scrimGrad.addColorStop(0, 'rgba(8, 5, 3, 0)');
    scrimGrad.addColorStop(1, 'rgba(8, 5, 3, 0.52)');
    ctx.fillStyle = scrimGrad;
    ctx.fillRect(px + pw - stampW - 38, py + ph - 36, stampW + 38, 36);

    // Outer amber-red quartz glow
    ctx.shadowColor = 'rgba(255, 68, 24, 0.92)';
    ctx.shadowBlur = 9;
    ctx.fillStyle = '#ff6b35';
    ctx.fillText(stampText, px + pw - 12, py + ph - 10);

    // Crisp hot-amber inner core
    ctx.shadowBlur = 3;
    ctx.shadowColor = 'rgba(255, 136, 64, 0.8)';
    ctx.fillStyle = '#ffb074';
    ctx.fillText(stampText, px + pw - 12, py + ph - 10);
    ctx.restore();

    ctx.restore(); // end photo window clip

    // Frame-style matched inner border around photo window
    drawStyledPhotoWindowFrame(ctx, PHOTO_WIN, frameStyle);

    // 5. Bottom chin (y: 370..460) styled by active frameStyle
    const chinMidY = py + ph + (H - (py + ph)) * 0.5;
    const rightStampText = buildStampText(filter);

    ctx.font = `600 13px ${STAMP_FONT_STACK}`;
    const rightStampW = ctx.measureText(rightStampText).width;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = frameDef.stampColor;
    if (frameStyle === 'darkroom_noir') {
      ctx.shadowColor = 'rgba(245, 158, 11, 0.5)';
      ctx.shadowBlur = 6;
    } else if (frameStyle === 'aurora_frost') {
      ctx.shadowColor = 'rgba(45, 212, 191, 0.45)';
      ctx.shadowBlur = 6;
    }
    ctx.fillText(rightStampText, W - 30, chinMidY + 5);
    ctx.shadowBlur = 0;

    // Subtle film frame index & style mark just above right stamp
    ctx.font = `700 10.5px ${MONO_FONT_STACK}`;
    ctx.fillStyle =
      frameStyle === 'classic_ivory'
        ? 'rgba(100, 116, 139, 0.65)'
        : frameStyle === 'darkroom_noir'
          ? 'rgba(251, 191, 36, 0.72)'
          : 'rgba(125, 211, 252, 0.78)';
    ctx.fillText(
      `FRAME 0${index + 1} / 0${this.maxFrames} · ${frameDef.shortLabel}`,
      W - 30,
      chinMidY - 14
    );

    // Left authentic Chinese handwritten/brush-feel caption (auto-scales smoothly for long captions)
    const maxCaptionW = Math.max(120, W - 32 - 30 - rightStampW - 18);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = frameDef.captionColor;

    let fontSize = 24;
    ctx.font = `700 ${fontSize}px ${CAPTION_FONT_STACK}`;
    while (fontSize > 16 && ctx.measureText(effectiveCaption).width > maxCaptionW) {
      fontSize -= 2;
      ctx.font = `700 ${fontSize}px ${CAPTION_FONT_STACK}`;
    }
    const clampedCaption = truncateCanvasText(ctx, effectiveCaption, maxCaptionW);
    ctx.fillText(clampedCaption, 32, chinMidY + 1);

    ctx.restore();

    const dataUrl = canvas.toDataURL('image/png');
    return {
      index,
      width: W,
      height: H,
      dataUrl,
      timeLabel,
      label,
      filter,
      frameStyle,
      caption: effectiveCaption,
    };
  }

  public async exportFrameAt(index: number): Promise<PolaroidExportResult | null> {
    const list = this.getClampedHighlights();
    if (!Number.isInteger(index) || index < 0 || index >= list.length) {
      return null;
    }
    return this.renderPolaroidFrame(index, list[index]);
  }

  public async exportPolaroidAt(index: number): Promise<PolaroidExportResult | null> {
    return this.exportFrameAt(index);
  }

  public async exportSelected(): Promise<PolaroidExportResult | null> {
    const list = this.getClampedHighlights();
    if (list.length === 0) return null;
    const idx =
      this.selectedIndex >= 0 && this.selectedIndex < list.length
        ? this.selectedIndex
        : list.length - 1;
    return this.exportFrameAt(idx);
  }

  public async exportContactSheet(
    options?: { share?: boolean }
  ): Promise<PolaroidContactSheetResult> {
    const shouldShare = options?.share !== false;
    const list = this.getClampedHighlights();
    const frameCount = list.length;
    const validSelectedIndex =
      frameCount === 0
        ? -1
        : this.selectedIndex >= 0 && this.selectedIndex < frameCount
          ? this.selectedIndex
          : frameCount - 1;
    const filter = this.activeFilter;
    const frameStyle = this.activeFrameStyle;
    const selectedDefaultLabel =
      validSelectedIndex >= 0 && validSelectedIndex < frameCount
        ? list[validSelectedIndex].label || '极寒瞬间'
        : '极寒远征记录';
    const effectiveCaption = this.getEffectiveCaption(selectedDefaultLabel);
    const summary = this.resolveRunSummary();
    const frameCodes = [...POLAROID_CONTACT_SHEET_SPEC.frameCodes];
    const W = POLAROID_CONTACT_SHEET_SPEC.width;
    const H = POLAROID_CONTACT_SHEET_SPEC.height;

    if (shouldShare) {
      this.exporting = true;
      this.setExportButtonsDisabled(true);
    }

    try {
      const canvas = this.getContactSheetCanvas();
      const ctx = canvas ? canvas.getContext('2d', { willReadFrequently: true }) : null;
      let dataUrl = '';

      if (canvas && ctx) {
        const decodedImages = await Promise.all(
          [0, 1, 2].map((idx) =>
            list[idx] ? loadImageFromDataUrl(list[idx].dataUrl) : Promise.resolve(null)
          )
        );

        const sheetSeed = hashStringToSeed(
          `contact-sheet-v15:${frameCount}:${validSelectedIndex}:${filter}:${frameStyle}:${effectiveCaption}:${summary.score}:${summary.dailyStreak}`
        );
        const rng = createMulberry32(sheetSeed);

        ctx.save();
        ctx.clearRect(0, 0, W, H);

        // 1. Deep charcoal darkroom emulsion background (#0b0f17 + subtle warm-cool gradient & grain)
        ctx.fillStyle = '#0b0f17';
        ctx.fillRect(0, 0, W, H);

        const coolDarkroom = ctx.createRadialGradient(
          W * 0.24,
          H * 0.22,
          20,
          W * 0.24,
          H * 0.22,
          W * 0.68
        );
        coolDarkroom.addColorStop(0, 'rgba(56, 189, 248, 0.085)');
        coolDarkroom.addColorStop(0.55, 'rgba(15, 29, 52, 0.05)');
        coolDarkroom.addColorStop(1, 'rgba(11, 15, 23, 0)');
        ctx.fillStyle = coolDarkroom;
        ctx.fillRect(0, 0, W, H);

        const warmSafelight = ctx.createRadialGradient(
          W * 0.82,
          H * 0.78,
          24,
          W * 0.82,
          H * 0.78,
          W * 0.56
        );
        warmSafelight.addColorStop(0, 'rgba(251, 146, 60, 0.08)');
        warmSafelight.addColorStop(0.6, 'rgba(180, 83, 9, 0.03)');
        warmSafelight.addColorStop(1, 'rgba(11, 15, 23, 0)');
        ctx.fillStyle = warmSafelight;
        ctx.fillRect(0, 0, W, H);

        // Subtle deterministic darkroom film grain
        for (let i = 0; i < 420; i++) {
          const gx = rng() * W;
          const gy = rng() * H;
          const bright = i % 3 === 0;
          const alpha = 0.02 + rng() * 0.04;
          ctx.fillStyle = bright
            ? `rgba(226, 232, 240, ${alpha.toFixed(3)})`
            : `rgba(2, 6, 23, ${alpha.toFixed(3)})`;
          ctx.fillRect(gx, gy, 1.4, 1.4);
        }

        // 2. Top & Bottom 35mm Film Sprocket Rails + Rebate Markings
        ctx.fillStyle = 'rgba(4, 7, 13, 0.72)';
        ctx.fillRect(0, 0, W, 76);
        ctx.fillRect(0, H - 76, W, 76);

        drawFilmSprocketRail(ctx, W, 14);
        drawFilmSprocketRail(ctx, W, H - 36);

        // Top rebate line
        drawGlowingAmberRebateText(
          ctx,
          '▲ FROSTFALL 400TX · ARCTIC CONTACT SHEET · v15.0',
          46,
          57,
          'left',
          13
        );
        drawGlowingAmberRebateText(
          ctx,
          `FILTER: ${POLAROID_FILTERS[filter].label} · ${POLAROID_FRAME_STYLES[frameStyle].shortLabel} · ${summary.dateStr}`,
          W - 46,
          57,
          'right',
          12.5
        );

        ctx.strokeStyle = 'rgba(245, 158, 11, 0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(46, 74.5);
        ctx.lineTo(W - 46, 74.5);
        ctx.moveTo(46, H - 74.5);
        ctx.lineTo(W - 46, H - 74.5);
        ctx.stroke();

        // Bottom rebate line
        drawGlowingAmberRebateText(
          ctx,
          'SAFETY FILM 5063 · 35MM PROOF SHEET',
          46,
          H - 57,
          'left',
          12
        );
        drawGlowingAmberRebateText(
          ctx,
          `◆  ${frameCodes.join('  ·  ')}  ◆`,
          W * 0.5,
          H - 57,
          'center',
          12.5
        );
        drawGlowingAmberRebateText(
          ctx,
          `EXP ${frameCount}/3 · 1280×960`,
          W - 46,
          H - 57,
          'right',
          12
        );

        // 3. Symmetrical 2×2 Contact Sheet Quadrants (generous darkroom gutters)
        const quads: CanvasRect[] = [
          { x: 46, y: 86, w: 578, h: 380 }, // 01A
          { x: 656, y: 86, w: 578, h: 380 }, // 02A
          { x: 46, y: 494, w: 578, h: 380 }, // 03A
          { x: 656, y: 494, w: 578, h: 380 }, // LOG
        ];

        // Subtle center registration crosshairs in the darkroom gutter
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.24)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(W * 0.5 - 12, H * 0.5);
        ctx.lineTo(W * 0.5 + 12, H * 0.5);
        ctx.moveTo(W * 0.5, H * 0.5 - 12);
        ctx.lineTo(W * 0.5, H * 0.5 + 12);
        ctx.stroke();

        // Quadrants 1-3: Captured highlight frames or unexposed darkroom film placeholders
        for (let i = 0; i < 3; i++) {
          const snap = list[i];
          const code = frameCodes[i] ?? `0${i + 1}A`;
          if (snap) {
            const isSelected = i === validSelectedIndex;
            const frameCaption = isSelected
              ? this.getEffectiveCaption(snap.label || '极寒瞬间')
              : snap.label || '极寒瞬间';
            drawContactCapturedQuadrant(
              ctx,
              quads[i],
              code,
              i,
              isSelected,
              snap,
              decodedImages[i],
              filter,
              frameStyle,
              frameCaption,
              rng
            );
          } else {
            drawContactUnexposedQuadrant(ctx, quads[i], code);
          }
        }

        // Quadrant 4: Official Expedition LOG Seal Card
        drawContactLogSealQuadrant(ctx, quads[3], summary, filter, frameStyle, frameCount);

        ctx.restore();
        dataUrl = canvas.toDataURL('image/png');
      }

      const result: PolaroidContactSheetResult = {
        width: W,
        height: H,
        dataUrl,
        frameCount,
        filter,
        frameStyle,
        selectedIndex: validSelectedIndex,
        caption: effectiveCaption,
        frameCodes,
        dailyStreak: summary.dailyStreak,
        isFullMutatorMaster: summary.isFullMutatorMaster,
        survivors: summary.survivors.map((s) => ({ ...s })),
        sledDogAdopted: summary.sledDogAdopted,
      };

      if (shouldShare && dataUrl) {
        const filename = CONTACT_SHEET_FILENAME;
        const encoded = dataUrlToPngBlobAndFile(dataUrl, filename);

        if (
          encoded &&
          typeof navigator !== 'undefined' &&
          typeof navigator.share === 'function' &&
          typeof navigator.canShare === 'function'
        ) {
          try {
            if (navigator.canShare({ files: [encoded.file] })) {
              await navigator.share({
                files: [encoded.file],
                title: '极寒72小时 3D · 2×2 极地胶片印样 (1280×960)',
                text: `${effectiveCaption} · ${POLAROID_FILTERS[filter].label} · ${POLAROID_FRAME_STYLES[frameStyle].label} · Frostfall: Last Shelter 3D v15.0`,
              });
              this.setStatus('✅ 已导出 2×2 极地胶片印样 (1280×960)', 'good');
              this.options.onNotify?.('✅ 已分享 2×2 极地胶片印样 (1280×960)', 'good');
              return result;
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              this.setStatus('ℹ️ 已取消系统分享', 'neutral');
              return result;
            }
          }
        }

        // Graceful fallback to anchor download
        try {
          if (typeof document !== 'undefined') {
            const a = document.createElement('a');
            a.href = dataUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
          }
        } catch {
          // Ignore restricted download contexts
        }

        this.setStatus('✅ 已导出 2×2 极地胶片印样 (1280×960)', 'good');
        this.options.onNotify?.('✅ 已导出 2×2 极地胶片印样 (1280×960)', 'good');
      }

      return result;
    } finally {
      if (shouldShare) {
        this.exporting = false;
        this.refresh();
      }
    }
  }

  public async exportAvatarMedal(
    triggerDownload = true
  ): Promise<PolaroidAvatarMedalResult | null> {
    const list = this.getClampedHighlights();
    const count = list.length;
    if (count === 0) {
      if (triggerDownload) {
        this.setStatus('⚠️ 请先抓拍至少 1 帧极地胶片再导出头像勋章', 'warn');
      }
      return null;
    }

    const validIndex =
      this.selectedIndex >= 0 && this.selectedIndex < count ? this.selectedIndex : count - 1;
    const snapshot = list[validIndex];
    const filter = this.activeFilter;
    const timeLabel = snapshot.timeLabel || formatGameHourClock(snapshot.hour);
    const label = snapshot.label || '极寒瞬间';
    const summary = this.resolveRunSummary();
    const isFullMaster = summary.isFullMutatorMaster || summary.mutatorScoreMult >= 1.8;

    const S = POLAROID_AVATAR_MEDAL_SPEC.size;
    const cx = S * 0.5;
    const cy = S * 0.5;
    const outerR = Math.round(S * POLAROID_AVATAR_MEDAL_SPEC.safeRadiusRatio); // 328px
    const photoR = 262;
    const photoBox: CanvasRect = {
      x: Math.round(cx - photoR),
      y: Math.round(cy - photoR),
      w: photoR * 2,
      h: photoR * 2,
    };

    if (triggerDownload) {
      if (this.exporting) return null;
      this.exporting = true;
      this.setExportButtonsDisabled(true);
    }

    try {
      const canvas = this.getAvatarMedalCanvas();
      if (!canvas) return null;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;

      const decodedImg = await loadImageFromDataUrl(snapshot.dataUrl);
      const medalSeed = hashStringToSeed(
        `avatar-medal-v15:${validIndex}:${timeLabel}:${label}:${filter}:${summary.score}:${summary.dailyStreak}:${summary.sledDogAdopted ? 1 : 0}`
      );
      const rng = createMulberry32(medalSeed);

      ctx.save();
      ctx.clearRect(0, 0, S, S);

      // 1. Center-cropped 1:1 photo in inner aperture bounding box + EXACT pixel grading pipeline
      const fallbackGrad = ctx.createLinearGradient(
        photoBox.x,
        photoBox.y,
        photoBox.x + photoBox.w,
        photoBox.y + photoBox.h
      );
      fallbackGrad.addColorStop(0, '#0a1b33');
      fallbackGrad.addColorStop(1, '#172554');
      ctx.fillStyle = fallbackGrad;
      ctx.fillRect(photoBox.x, photoBox.y, photoBox.w, photoBox.h);

      if (decodedImg) {
        drawCoverImage(ctx, decodedImg, photoBox.x, photoBox.y, photoBox.w, photoBox.h);
      } else {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `800 28px ${STAMP_FONT_STACK}`;
        ctx.fillStyle = 'rgba(186, 230, 253, 0.78)';
        ctx.fillText('❄️ FROSTFALL 3D', cx, cy);
      }

      // Apply exact same pixel-level 4-filter grading helper + tonal vignette + optical film grain
      applyPolaroidPixelGrade(ctx, filter, medalSeed ^ 0x5f3759df, photoBox);
      drawFilterVignette(ctx, filter, photoBox);

      const photoSpecks = filter === 'noir_film' ? 240 : filter === 'original' ? 95 : 155;
      for (let i = 0; i < photoSpecks; i++) {
        const gx = photoBox.x + rng() * photoBox.w;
        const gy = photoBox.y + rng() * photoBox.h;
        const bright = i % 2 === 0;
        const alpha = (filter === 'original' ? 0.016 : 0.024) + rng() * 0.036;
        ctx.fillStyle = bright
          ? `rgba(255, 248, 235, ${alpha.toFixed(3)})`
          : `rgba(12, 16, 24, ${alpha.toFixed(3)})`;
        ctx.fillRect(gx, gy, 1.3, 1.3);
      }

      // 2. Exterior mask (r >= photoR): Full-bleed polar night navy background + frosted snow grain + bezel band
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, S, S);
      ctx.arc(cx, cy, photoR, 0, Math.PI * 2, true);
      ctx.clip('evenodd');

      // Deep polar night radial backdrop so both square & circular avatar crops look intentional
      const bgGrad = ctx.createRadialGradient(cx, cy - 18, photoR * 0.85, cx, cy, S * 0.72);
      bgGrad.addColorStop(0, '#0f223d');
      bgGrad.addColorStop(0.42, '#0a172b');
      bgGrad.addColorStop(0.76, '#07101d');
      bgGrad.addColorStop(1, '#040912');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, S, S);

      // Subtle polar aurora corner washes
      const auroraCool = ctx.createRadialGradient(110, 96, 10, 110, 96, 320);
      auroraCool.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
      auroraCool.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = auroraCool;
      ctx.fillRect(0, 0, S, S);

      const auroraWarm = ctx.createRadialGradient(S - 110, S - 96, 10, S - 110, S - 96, 300);
      auroraWarm.addColorStop(0, 'rgba(251, 146, 60, 0.12)');
      auroraWarm.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = auroraWarm;
      ctx.fillRect(0, 0, S, S);

      // Deterministic frosted snow-grain specks across full-bleed dark backdrop
      for (let i = 0; i < 360; i++) {
        const sx = rng() * S;
        const sy = rng() * S;
        const r = rng() < 0.78 ? 1.1 : 2.1;
        const alpha = 0.04 + rng() * 0.14;
        ctx.fillStyle =
          i % 4 === 0
            ? `rgba(186, 230, 253, ${alpha.toFixed(3)})`
            : `rgba(226, 232, 240, ${(alpha * 0.8).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Outer luminous halo just outside safe medal ring (R = 328..354)
      const haloGrad = ctx.createRadialGradient(cx, cy, outerR - 8, cx, cy, outerR + 28);
      haloGrad.addColorStop(0, 'rgba(56, 189, 248, 0.24)');
      haloGrad.addColorStop(0.55, 'rgba(251, 191, 36, 0.12)');
      haloGrad.addColorStop(1, 'rgba(7, 16, 29, 0)');
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR + 28, 0, Math.PI * 2);
      ctx.fill();

      // Solid dark anodized expedition bezel disc (R = photoR..outerR)
      const bezelGrad = ctx.createLinearGradient(
        cx - outerR,
        cy - outerR,
        cx + outerR,
        cy + outerR
      );
      bezelGrad.addColorStop(0, '#132744');
      bezelGrad.addColorStop(0.35, '#0b182d');
      bezelGrad.addColorStop(0.7, '#0f213b');
      bezelGrad.addColorStop(1, '#081324');
      ctx.fillStyle = bezelGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.fill();

      // Subtle concentric metallic lathe sheen inside bezel band
      const midBezelGrad = ctx.createRadialGradient(cx, cy, photoR + 2, cx, cy, outerR);
      midBezelGrad.addColorStop(0, 'rgba(125, 211, 252, 0.16)');
      midBezelGrad.addColorStop(0.45, 'rgba(15, 29, 52, 0.05)');
      midBezelGrad.addColorStop(0.84, 'rgba(251, 191, 36, 0.12)');
      midBezelGrad.addColorStop(1, 'rgba(254, 240, 138, 0.22)');
      ctx.fillStyle = midBezelGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore(); // end exterior clip

      // 3. Subtle circular inner radial vignette & frosted inner lens rim inside photo aperture
      ctx.save();
      const innerVig = ctx.createRadialGradient(cx, cy, photoR * 0.62, cx, cy, photoR);
      innerVig.addColorStop(0, 'rgba(4, 9, 18, 0)');
      innerVig.addColorStop(0.78, 'rgba(4, 9, 18, 0.16)');
      innerVig.addColorStop(1, 'rgba(4, 9, 18, 0.56)');
      ctx.fillStyle = innerVig;
      ctx.beginPath();
      ctx.arc(cx, cy, photoR, 0, Math.PI * 2);
      ctx.fill();

      // Soft bottom dark scrim inside photo aperture behind medal plate for crisp plate transition
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, photoR, 0, Math.PI * 2);
      ctx.clip();
      const bottomScrim = ctx.createLinearGradient(cx, cy + 120, cx, cy + photoR);
      bottomScrim.addColorStop(0, 'rgba(6, 13, 25, 0)');
      bottomScrim.addColorStop(1, 'rgba(6, 13, 25, 0.62)');
      ctx.fillStyle = bottomScrim;
      ctx.fillRect(cx - photoR, cy + 120, photoR * 2, photoR - 120);
      ctx.restore();
      ctx.restore();

      // 4. Dual Metallic Outer Bezel Rings (Ice-Cyan Inner Bezel + Burnished Gold Outer Rim)
      ctx.save();
      // Frosted inner photo lip
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.62)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, photoR, 0, Math.PI * 2);
      ctx.stroke();

      // Gleaming metallic ice-cyan ring (R = 266)
      const cyanRingGrad = ctx.createLinearGradient(
        cx - photoR,
        cy - photoR,
        cx + photoR,
        cy + photoR
      );
      cyanRingGrad.addColorStop(0, '#e0f2fe');
      cyanRingGrad.addColorStop(0.28, '#38bdf8');
      cyanRingGrad.addColorStop(0.58, '#0284c7');
      cyanRingGrad.addColorStop(0.84, '#7dd3fc');
      cyanRingGrad.addColorStop(1, '#bae6fd');
      ctx.strokeStyle = cyanRingGrad;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(cx, cy, photoR + 4, 0, Math.PI * 2);
      ctx.stroke();

      // Subtle inner cyan hairline (R = 272)
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, photoR + 10, 0, Math.PI * 2);
      ctx.stroke();

      // Burnished gold outer medal ring (R = outerR - 1.5 = 326.5)
      const goldRingGrad = ctx.createLinearGradient(
        cx - outerR,
        cy - outerR,
        cx + outerR,
        cy + outerR
      );
      goldRingGrad.addColorStop(0, '#fef08a');
      goldRingGrad.addColorStop(0.24, '#f59e0b');
      goldRingGrad.addColorStop(0.52, '#fde047');
      goldRingGrad.addColorStop(0.78, '#b45309');
      goldRingGrad.addColorStop(1, '#fcd34d');
      ctx.strokeStyle = goldRingGrad;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR - 2, 0, Math.PI * 2);
      ctx.stroke();

      // Inner gold highlight ring (R = outerR - 6.5)
      ctx.strokeStyle = 'rgba(254, 249, 195, 0.44)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR - 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 5. Top Arced Typography ("FROSTFALL 3D · v15.0") along Upper Bezel (R = 296)
      const textArcRadius = 296;
      const topArcSpan = drawArcedTopBezelText(
        ctx,
        'FROSTFALL 3D · v15.0',
        cx,
        cy,
        textArcRadius,
        2.6
      );

      // Compass tick notches around bezel perimeter (skip top arced title zone for crisp legibility)
      ctx.save();
      const topClearHalf = topArcSpan * 0.5 + 0.14;
      const totalTicks = 72;
      for (let t = 0; t < totalTicks; t++) {
        const ang = (t / totalTicks) * Math.PI * 2 - Math.PI * 0.5;
        // Signed angular distance from -PI/2 (top 12 o'clock)
        let dTop = ang - -Math.PI * 0.5;
        while (dTop > Math.PI) dTop -= Math.PI * 2;
        while (dTop < -Math.PI) dTop += Math.PI * 2;
        if (Math.abs(dTop) < topClearHalf) continue;

        const isMajor = t % 6 === 0;
        const rInner = isMajor ? outerR - 17 : outerR - 13;
        const rOuter = outerR - 8.5;
        ctx.strokeStyle = isMajor ? 'rgba(253, 224, 71, 0.68)' : 'rgba(148, 210, 255, 0.34)';
        ctx.lineWidth = isMajor ? 1.8 : 1;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * rInner, cy + Math.sin(ang) * rInner);
        ctx.lineTo(cx + Math.cos(ang) * rOuter, cy + Math.sin(ang) * rOuter);
        ctx.stroke();
      }

      // Flanking golden diamond stars beside the top arced title
      const diamondOffset = topArcSpan * 0.5 + 0.085;
      for (const dir of [-1, 1]) {
        const da = -Math.PI * 0.5 + dir * diamondOffset;
        const dx = cx + Math.cos(da) * textArcRadius;
        const dy = cy + Math.sin(da) * textArcRadius;
        ctx.save();
        ctx.translate(dx, dy);
        ctx.rotate(da + Math.PI * 0.5);
        ctx.fillStyle = '#fde047';
        ctx.shadowColor = 'rgba(251, 191, 36, 0.72)';
        ctx.shadowBlur = 5;
        ctx.beginPath();
        ctx.moveTo(0, -4.5);
        ctx.lineTo(4.5, 0);
        ctx.lineTo(0, 4.5);
        ctx.lineTo(-4.5, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();

      // 6. Conditional Illuminated Honor Medallions safely inside R = 328
      if (isFullMaster) {
        const badgeText = '👑 1.80×';
        ctx.save();
        ctx.font = `800 15px ${MONO_FONT_STACK}`;
        const bw = Math.max(106, Math.ceil(ctx.measureText(badgeText).width + 26));
        const bh = 34;
        const bx = Math.max(114, Math.round(174 - bw * 0.5));
        const by = 175;

        drawRoundedRectPath(ctx, bx, by, bw, bh, 17);
        const masterGrad = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
        masterGrad.addColorStop(0, 'rgba(180, 83, 9, 0.92)');
        masterGrad.addColorStop(0.55, 'rgba(120, 53, 15, 0.94)');
        masterGrad.addColorStop(1, 'rgba(146, 64, 14, 0.92)');
        ctx.fillStyle = masterGrad;
        ctx.shadowColor = 'rgba(251, 191, 36, 0.65)';
        ctx.shadowBlur = 12;
        ctx.fill();
        ctx.shadowBlur = 0;

        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fef9c3';
        ctx.fillText(badgeText, bx + bw * 0.5, by + bh * 0.52);
        ctx.restore();
      }

      if (summary.dailyStreak > 0) {
        const streakText = `🔥 连胜×${summary.dailyStreak}`;
        ctx.save();
        ctx.font = `800 14.5px ${STAMP_FONT_STACK}`;
        const sw = Math.max(110, Math.ceil(ctx.measureText(streakText).width + 26));
        const sh = 34;
        const sx = Math.min(Math.round(546 - sw * 0.5), 606 - sw);
        const sy = 175;

        drawRoundedRectPath(ctx, sx, sy, sw, sh, 17);
        const emberGrad = ctx.createLinearGradient(sx, sy, sx + sw, sy + sh);
        emberGrad.addColorStop(0, 'rgba(194, 65, 12, 0.92)');
        emberGrad.addColorStop(1, 'rgba(154, 52, 18, 0.94)');
        ctx.fillStyle = emberGrad;
        ctx.shadowColor = 'rgba(251, 146, 60, 0.62)';
        ctx.shadowBlur = 12;
        ctx.fill();
        ctx.shadowBlur = 0;

        ctx.strokeStyle = '#fb923c';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#ffedd5';
        ctx.fillText(streakText, sx + sw * 0.5, sy + sh * 0.52);
        ctx.restore();
      }

      // 7. Bottom Recessed Medal Plate safely inside R = 328 (y: 548..620)
      const plateW = 364;
      const plateH = 72;
      const plateX = Math.round(cx - plateW * 0.5); // 178
      const plateY = 548;

      ctx.save();
      drawRoundedRectPath(ctx, plateX, plateY, plateW, plateH, 22);
      const plateGrad = ctx.createLinearGradient(plateX, plateY, plateX, plateY + plateH);
      plateGrad.addColorStop(0, 'rgba(19, 38, 66, 0.95)');
      plateGrad.addColorStop(0.55, 'rgba(12, 24, 44, 0.96)');
      plateGrad.addColorStop(1, 'rgba(7, 15, 29, 0.98)');
      ctx.fillStyle = plateGrad;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 4;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      // Burnished gold outer plate trim
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.82)';
      ctx.lineWidth = 1.75;
      ctx.stroke();

      // Inner cyan hairline inset
      drawRoundedRectPath(ctx, plateX + 3.5, plateY + 3.5, plateW - 7, plateH - 7, 19);
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.24)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Row 1 inside plate: Score + Survival Hours
      const scoreText = `${summary.score.toLocaleString('en-US')} 分`;
      const hoursText = `${summary.hours.toFixed(1)}h`;
      const sepText = ' · ';

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.font = `800 23px ${MONO_FONT_STACK}`;
      const scoreW = ctx.measureText(scoreText).width;
      ctx.font = `700 18px ${MONO_FONT_STACK}`;
      const sepW = ctx.measureText(sepText).width;
      ctx.font = `800 21px ${MONO_FONT_STACK}`;
      const hoursW = ctx.measureText(hoursText).width;
      const line1TotalW = scoreW + sepW + hoursW;
      let lx = cx - line1TotalW * 0.5;
      const line1Y = plateY + 25;

      ctx.font = `800 23px ${MONO_FONT_STACK}`;
      ctx.fillStyle = '#fef08a';
      ctx.shadowColor = 'rgba(251, 191, 36, 0.45)';
      ctx.shadowBlur = 6;
      ctx.fillText(scoreText, lx, line1Y);
      ctx.shadowBlur = 0;
      lx += scoreW;

      ctx.font = `700 18px ${MONO_FONT_STACK}`;
      ctx.fillStyle = 'rgba(148, 210, 255, 0.65)';
      ctx.fillText(sepText, lx, line1Y);
      lx += sepW;

      ctx.font = `800 21px ${MONO_FONT_STACK}`;
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText(hoursText, lx, line1Y);

      // Row 2 inside plate: Survivor Count + Frame Time + crisp vector Husky Paw if adopted
      const line2Y = plateY + 53;
      const survPart = `👥 ${summary.survivorsAlive}/${summary.survivorsTotal}`;
      const timePart = `· ${timeLabel}`;
      const dogSepPart = summary.sledDogAdopted ? ' · ' : '';
      const dogNamePart = summary.sledDogAdopted ? '小雪' : '';

      ctx.font = `700 14px ${STAMP_FONT_STACK}`;
      const survW = ctx.measureText(survPart).width;
      ctx.font = `700 13.5px ${MONO_FONT_STACK}`;
      const timePartW = ctx.measureText(` ${timePart}`).width;
      ctx.font = `800 14px ${STAMP_FONT_STACK}`;
      const dogSepW = dogSepPart ? ctx.measureText(dogSepPart).width : 0;
      const dogPawW = summary.sledDogAdopted ? 16 : 0;
      const dogNameW = dogNamePart ? ctx.measureText(dogNamePart).width : 0;
      const line2TotalW = survW + timePartW + dogSepW + dogPawW + dogNameW;
      let l2x = cx - line2TotalW * 0.5;

      ctx.font = `700 14px ${STAMP_FONT_STACK}`;
      ctx.fillStyle = '#6ee7b7';
      ctx.fillText(survPart, l2x, line2Y);
      l2x += survW;

      ctx.font = `700 13.5px ${MONO_FONT_STACK}`;
      ctx.fillStyle = '#bae6fd';
      ctx.fillText(` ${timePart}`, l2x, line2Y);
      l2x += timePartW;

      if (summary.sledDogAdopted) {
        ctx.font = `800 14px ${STAMP_FONT_STACK}`;
        ctx.fillStyle = 'rgba(148, 210, 255, 0.72)';
        ctx.fillText(dogSepPart, l2x, line2Y);
        l2x += dogSepW;

        ctx.shadowColor = 'rgba(251, 191, 36, 0.55)';
        ctx.shadowBlur = 5;
        drawVectorPawIcon(ctx, l2x + 6, line2Y, 1.25, '#fde047');
        l2x += dogPawW;

        ctx.fillStyle = '#fde68a';
        ctx.fillText(dogNamePart, l2x, line2Y);
        ctx.shadowBlur = 0;
      }

      ctx.restore();
      ctx.restore();

      const dataUrl = canvas.toDataURL('image/png');
      const result: PolaroidAvatarMedalResult = {
        index: validIndex,
        width: S,
        height: S,
        dataUrl,
        filter,
        timeLabel,
        label,
        hoursSurvived: Number(summary.hours.toFixed(2)),
        score: summary.score,
        survivorsAlive: summary.survivorsAlive,
        survivorsTotal: summary.survivorsTotal,
        dailyStreak: summary.dailyStreak,
        isFullMutatorMaster: isFullMaster,
        sledDogAdopted: summary.sledDogAdopted,
      };

      if (triggerDownload && dataUrl) {
        const filename = buildAvatarMedalFilename(timeLabel, validIndex, filter);
        const encoded = dataUrlToPngBlobAndFile(dataUrl, filename);

        if (
          encoded &&
          typeof navigator !== 'undefined' &&
          typeof navigator.share === 'function' &&
          typeof navigator.canShare === 'function'
        ) {
          try {
            if (navigator.canShare({ files: [encoded.file] })) {
              await navigator.share({
                files: [encoded.file],
                title: '极寒72小时 3D · 1:1 极地头像勋章 (720×720)',
                text: `${summary.score.toLocaleString('en-US')} 分 · ${summary.hours.toFixed(1)}h · Frostfall: Last Shelter 3D v15.0`,
              });
              this.setStatus('🏅 已导出 1:1 极地头像勋章 (720×720)', 'good');
              this.options.onNotify?.('🏅 已导出 1:1 极地头像勋章 (720×720)', 'good');
              return result;
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              this.setStatus('ℹ️ 已取消系统分享', 'neutral');
              return result;
            }
          }
        }

        // Graceful fallback to anchor download
        try {
          if (typeof document !== 'undefined') {
            const a = document.createElement('a');
            a.href = dataUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
          }
        } catch {
          // Ignore restricted download contexts
        }

        this.setStatus('🏅 已导出 1:1 极地头像勋章 (720×720)', 'good');
        this.options.onNotify?.('🏅 已导出 1:1 极地头像勋章 (720×720)', 'good');
      }

      return result;
    } finally {
      if (triggerDownload) {
        this.exporting = false;
        this.refresh();
      }
    }
  }

  public async exportStoryPoster(
    triggerDownload = true
  ): Promise<PolaroidStoryPosterResult | null> {
    const list = this.getClampedHighlights();
    const count = list.length;
    if (count === 0) {
      if (triggerDownload) {
        this.setStatus('⚠️ 请先抓拍至少 1 帧极地胶片再导出 9:16 竖屏海报', 'warn');
      }
      return null;
    }

    const validIndex =
      this.selectedIndex >= 0 && this.selectedIndex < count ? this.selectedIndex : count - 1;
    const snapshot = list[validIndex];
    const filter = this.activeFilter;
    const frameStyle = this.activeFrameStyle;
    const frameDef = POLAROID_FRAME_STYLES[frameStyle];
    const timeLabel = snapshot.timeLabel || formatGameHourClock(snapshot.hour);
    const label = snapshot.label || '极寒瞬间';
    const effectiveCaption = this.getEffectiveCaption(label);
    const summary = this.resolveRunSummary();
    const isFullMaster = summary.isFullMutatorMaster || summary.mutatorScoreMult >= 1.8;

    const latestStats = loadFrostfallStats();
    const checkInHistory =
      latestStats.dailyWinHistory.length > 0
        ? latestStats.dailyWinHistory
        : summary.dailyWinHistory;
    const recentDays = getRecentDailyCheckInDays(
      checkInHistory,
      summary.dateStr,
      DAILY_CALENDAR_STRIP_DAYS
    );
    const recentDaysChecked = recentDays.filter((d) => d.checked).length;

    const W = POLAROID_STORY_POSTER_SPEC.width;
    const H = POLAROID_STORY_POSTER_SPEC.height;

    if (triggerDownload) {
      if (this.exporting) return null;
      this.exporting = true;
      this.setExportButtonsDisabled(true);
    }

    try {
      const canvas = this.getStoryPosterCanvas();
      if (!canvas) return null;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;

      const decodedImg = await loadImageFromDataUrl(snapshot.dataUrl);
      const posterSeed = hashStringToSeed(
        `story-poster-v15:${validIndex}:${timeLabel}:${label}:${filter}:${frameStyle}:${effectiveCaption}:${summary.score}:${summary.dailyStreak}:${recentDaysChecked}`
      );
      const rng = createMulberry32(posterSeed);

      ctx.save();
      ctx.clearRect(0, 0, W, H);

      // 1. Deep Aurora Gradient Backdrop + Stars & Snow Motes
      drawStoryPosterBackdrop(ctx, W, H, rng);

      // 2. Top Expedition Header Band
      drawStoryPosterHeader(ctx, W, summary, filter, frameStyle);

      // 3. Hero Centerpiece Polaroid (~940x690) in active frameStyle + active pixel filter + custom caption
      const heroRect: CanvasRect = { x: 70, y: 258, w: 940, h: 690 };

      // Ambient glow behind hero Polaroid card
      ctx.save();
      const cardAura = ctx.createRadialGradient(
        W * 0.5,
        heroRect.y + heroRect.h * 0.5,
        80,
        W * 0.5,
        heroRect.y + heroRect.h * 0.5,
        540
      );
      cardAura.addColorStop(0, frameDef.accentGlow);
      cardAura.addColorStop(1, 'rgba(6, 13, 27, 0)');
      ctx.fillStyle = cardAura;
      ctx.fillRect(0, heroRect.y - 40, W, heroRect.h + 80);
      ctx.restore();

      drawStyledPolaroidStock(ctx, heroRect, frameStyle, 12, rng, {
        dropShadow: true,
        grainCount: 260,
      });

      // Decorative top masking tape matching frameStyle
      ctx.save();
      const tapeW = 148;
      const tapeH = 26;
      const tapeY = heroRect.y - 13;
      ctx.translate(W * 0.5, tapeY + tapeH * 0.5);
      ctx.rotate(0.018);
      drawRoundedRectPath(ctx, -tapeW * 0.5, -tapeH * 0.5, tapeW, tapeH, 5);
      ctx.fillStyle =
        frameStyle === 'aurora_frost'
          ? 'rgba(56, 189, 248, 0.44)'
          : frameStyle === 'darkroom_noir'
            ? 'rgba(245, 158, 11, 0.44)'
            : 'rgba(253, 224, 71, 0.54)';
      ctx.fill();
      ctx.strokeStyle =
        frameStyle === 'aurora_frost'
          ? 'rgba(94, 234, 212, 0.62)'
          : frameStyle === 'darkroom_noir'
            ? 'rgba(253, 230, 138, 0.48)'
            : 'rgba(255, 255, 255, 0.5)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();

      // Recessed inner photo window (integer rect for exact pixel grading)
      const photoRect: CanvasRect = {
        x: heroRect.x + 36,
        y: heroRect.y + 34,
        w: heroRect.w - 72,
        h: 520,
      };

      ctx.save();
      ctx.beginPath();
      ctx.rect(photoRect.x, photoRect.y, photoRect.w, photoRect.h);
      ctx.clip();

      const fallbackGrad = ctx.createLinearGradient(
        photoRect.x,
        photoRect.y,
        photoRect.x + photoRect.w,
        photoRect.y + photoRect.h
      );
      fallbackGrad.addColorStop(0, '#0a1b33');
      fallbackGrad.addColorStop(1, '#172554');
      ctx.fillStyle = fallbackGrad;
      ctx.fillRect(photoRect.x, photoRect.y, photoRect.w, photoRect.h);

      if (decodedImg) {
        drawCoverImage(ctx, decodedImg, photoRect.x, photoRect.y, photoRect.w, photoRect.h);
      } else {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `800 34px ${STAMP_FONT_STACK}`;
        ctx.fillStyle = 'rgba(186, 230, 253, 0.78)';
        ctx.fillText(
          '🎞️ FROSTFALL 3D',
          photoRect.x + photoRect.w * 0.5,
          photoRect.y + photoRect.h * 0.5
        );
      }

      // Deterministic RGBA pixel grading + filter vignette + optical film dust specks
      applyPolaroidPixelGrade(ctx, filter, posterSeed ^ 0x5f3759df, photoRect);
      drawFilterVignette(ctx, filter, photoRect);

      const speckCount = filter === 'noir_film' ? 320 : filter === 'original' ? 120 : 210;
      for (let i = 0; i < speckCount; i++) {
        const gx = photoRect.x + rng() * photoRect.w;
        const gy = photoRect.y + rng() * photoRect.h;
        const bright = i % 2 === 0;
        const alpha = (filter === 'original' ? 0.016 : 0.025) + rng() * 0.038;
        ctx.fillStyle = bright
          ? `rgba(255, 248, 235, ${alpha.toFixed(3)})`
          : `rgba(12, 16, 24, ${alpha.toFixed(3)})`;
        ctx.fillRect(gx, gy, 1.5, 1.5);
      }

      // Glowing amber-red quartz HH:MM timestamp in bottom-right corner
      const quartzStamp = `${timeLabel} · FROSTFALL 3D`;
      ctx.save();
      ctx.font = `800 22px ${MONO_FONT_STACK}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      const qsW = ctx.measureText(quartzStamp).width;
      const scrimGrad = ctx.createLinearGradient(
        photoRect.x + photoRect.w - qsW - 52,
        photoRect.y + photoRect.h - 48,
        photoRect.x + photoRect.w,
        photoRect.y + photoRect.h
      );
      scrimGrad.addColorStop(0, 'rgba(8, 5, 3, 0)');
      scrimGrad.addColorStop(1, 'rgba(8, 5, 3, 0.62)');
      ctx.fillStyle = scrimGrad;
      ctx.fillRect(
        photoRect.x + photoRect.w - qsW - 52,
        photoRect.y + photoRect.h - 48,
        qsW + 52,
        48
      );

      ctx.shadowColor = 'rgba(255, 68, 24, 0.94)';
      ctx.shadowBlur = 11;
      ctx.fillStyle = '#ff6b35';
      ctx.fillText(
        quartzStamp,
        photoRect.x + photoRect.w - 16,
        photoRect.y + photoRect.h - 12
      );
      ctx.shadowBlur = 3;
      ctx.shadowColor = 'rgba(255, 136, 64, 0.82)';
      ctx.fillStyle = '#ffb074';
      ctx.fillText(
        quartzStamp,
        photoRect.x + photoRect.w - 16,
        photoRect.y + photoRect.h - 12
      );
      ctx.restore();

      ctx.restore(); // end photo clip

      // Frame-style matched inner photo window rim
      drawStyledPhotoWindowFrame(ctx, photoRect, frameStyle);

      // Hero Polaroid bottom chin: Custom Handwritten Caption + Frame/Filter Stamp (v15.0)
      const chinTopY = photoRect.y + photoRect.h;
      const chinH = heroRect.y + heroRect.h - chinTopY;
      const chinMidY = chinTopY + chinH * 0.5;
      const heroStamp = `v15.0 · ${frameDef.shortLabel} · ${POLAROID_FILTERS[filter].shortLabel}`;

      ctx.save();
      ctx.font = `700 18px ${STAMP_FONT_STACK}`;
      const heroStampW = ctx.measureText(heroStamp).width;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = frameDef.stampColor;
      if (frameStyle === 'darkroom_noir') {
        ctx.shadowColor = 'rgba(245, 158, 11, 0.45)';
        ctx.shadowBlur = 6;
      } else if (frameStyle === 'aurora_frost') {
        ctx.shadowColor = 'rgba(45, 212, 191, 0.45)';
        ctx.shadowBlur = 6;
      }
      ctx.fillText(heroStamp, heroRect.x + heroRect.w - 38, chinMidY + 14);
      ctx.shadowBlur = 0;

      ctx.font = `700 14.5px ${MONO_FONT_STACK}`;
      ctx.fillStyle =
        frameStyle === 'classic_ivory'
          ? 'rgba(100, 116, 139, 0.72)'
          : frameStyle === 'darkroom_noir'
            ? 'rgba(251, 191, 36, 0.78)'
            : 'rgba(125, 211, 252, 0.82)';
      ctx.fillText(
        `FRAME 0${validIndex + 1} / 0${this.maxFrames} · ${timeLabel}`,
        heroRect.x + heroRect.w - 38,
        chinMidY - 16
      );

      const maxCapW = Math.max(200, heroRect.w - 76 - heroStampW - 28);
      ctx.textAlign = 'left';
      ctx.fillStyle = frameDef.captionColor;
      let capSize = 36;
      ctx.font = `700 ${capSize}px ${CAPTION_FONT_STACK}`;
      while (capSize > 22 && ctx.measureText(effectiveCaption).width > maxCapW) {
        capSize -= 2;
        ctx.font = `700 ${capSize}px ${CAPTION_FONT_STACK}`;
      }
      ctx.fillText(
        truncateCanvasText(ctx, effectiveCaption, maxCapW),
        heroRect.x + 38,
        chinMidY + 2
      );
      ctx.restore();

      // 4. Crew & Husky Roll-Call Ribbon
      drawStoryPosterRollCall(
        ctx,
        70,
        974,
        940,
        102,
        summary.survivors,
        summary.sledDogAdopted
      );

      // 5. Core Run Stats 2×2 Grid + Official Seals
      drawStoryPosterStatsAndSeals(ctx, 70, 1098, 940, summary, isFullMaster, frameStyle);

      // 6. Bottom Near-7-Day Arctic Check-In Strip
      drawStoryPosterCheckInStrip(
        ctx,
        70,
        1484,
        940,
        304,
        recentDays,
        summary.dailyStreak
      );

      // 7. Compact Footer
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 210, 255, 0.16)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(110, 1814);
      ctx.lineTo(W - 110, 1814);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 18px ${MONO_FONT_STACK}`;
      ctx.fillStyle = 'rgba(186, 230, 253, 0.86)';
      ctx.fillText('FROSTFALL 3D · v15.0 · 9:16 ARCTIC STORY POSTER', W * 0.5, 1848);

      ctx.font = `600 14px ${STAMP_FONT_STACK}`;
      ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
      ctx.fillText(
        `《极寒72小时 3D》极地远征战报 · ${frameDef.label} · ${POLAROID_FILTERS[filter].label} · ${summary.dateStr}`,
        W * 0.5,
        1878
      );
      ctx.restore();

      ctx.restore();

      const dataUrl = canvas.toDataURL('image/png');
      const result: PolaroidStoryPosterResult = {
        index: validIndex,
        width: W,
        height: H,
        dataUrl,
        filter,
        frameStyle,
        caption: effectiveCaption,
        timeLabel,
        hoursSurvived: Number(summary.hours.toFixed(2)),
        score: summary.score,
        survivorsAlive: summary.survivorsAlive,
        survivorsTotal: summary.survivorsTotal,
        dailyStreak: summary.dailyStreak,
        isFullMutatorMaster: isFullMaster,
        sledDogAdopted: summary.sledDogAdopted,
        recentDaysChecked,
      };

      if (triggerDownload && dataUrl) {
        const filename = buildStoryPosterFilename(timeLabel, validIndex, filter, frameStyle);
        const encoded = dataUrlToPngBlobAndFile(dataUrl, filename);

        if (
          encoded &&
          typeof navigator !== 'undefined' &&
          typeof navigator.share === 'function' &&
          typeof navigator.canShare === 'function'
        ) {
          try {
            if (navigator.canShare({ files: [encoded.file] })) {
              await navigator.share({
                files: [encoded.file],
                title: '极寒72小时 3D · 9:16 极地远征竖屏战报 (1080×1920)',
                text: `${effectiveCaption} · ${summary.score.toLocaleString('en-US')} 分 · ${summary.hours.toFixed(1)}h · Frostfall: Last Shelter 3D v15.0`,
              });
              this.setStatus('📱 已分享 9:16 极地远征竖屏海报 (1080×1920)', 'good');
              this.options.onNotify?.('📱 已分享 9:16 极地远征竖屏海报 (1080×1920)', 'good');
              return result;
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              this.setStatus('ℹ️ 已取消系统分享', 'neutral');
              return result;
            }
          }
        }

        // Graceful fallback to anchor download
        try {
          if (typeof document !== 'undefined') {
            const a = document.createElement('a');
            a.href = dataUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
          }
        } catch {
          // Ignore restricted download contexts
        }

        this.setStatus('📱 已导出 9:16 极地远征竖屏海报 (1080×1920)', 'good');
        this.options.onNotify?.('📱 已导出 9:16 极地远征竖屏海报 (1080×1920)', 'good');
      }

      return result;
    } finally {
      if (triggerDownload) {
        this.exporting = false;
        this.refresh();
      }
    }
  }

  public async shareOrDownloadAt(index: number): Promise<PolaroidExportResult | null> {
    if (this.exporting) return null;
    this.exporting = true;
    this.setExportButtonsDisabled(true);

    try {
      const result = await this.exportFrameAt(index);
      if (!result) {
        this.setStatus('⚠️ 无法导出所选极地胶片', 'warn');
        return null;
      }

      const filename = buildPolaroidFilename(
        result.timeLabel,
        result.index,
        result.filter,
        result.frameStyle
      );
      const encoded = dataUrlToPngBlobAndFile(result.dataUrl, filename);

      if (
        encoded &&
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function'
      ) {
        try {
          if (navigator.canShare({ files: [encoded.file] })) {
            await navigator.share({
              files: [encoded.file],
              title: `极寒72小时 3D · 极地拍立得 (${result.timeLabel})`,
              text: `${result.caption} · ${result.timeLabel} · ${POLAROID_FILTERS[result.filter].label} · ${POLAROID_FRAME_STYLES[result.frameStyle].label} · Frostfall: Last Shelter 3D v15.0`,
            });
            this.setStatus(`✅ 已调用系统分享 · ${filename}`, 'good');
            this.options.onNotify?.(`✅ 已分享拍立得：${result.caption}`, 'good');
            return result;
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            this.setStatus('ℹ️ 已取消系统分享', 'neutral');
            return result;
          }
        }
      }

      // Graceful fallback to anchor download
      try {
        if (typeof document !== 'undefined') {
          const a = document.createElement('a');
          a.href = result.dataUrl;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
        }
      } catch {
        // Ignore restricted download contexts
      }

      this.setStatus(`✅ 已导出拍立得 · ${filename}`, 'good');
      this.options.onNotify?.(`⬇️ 已保存拍立得：${filename}`, 'good');
      return result;
    } finally {
      this.exporting = false;
      this.refresh();
    }
  }

  public dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.boundKeyDown);
    }
    this.modalEl.remove();
    this.exportCanvas = null;
    this.contactSheetCanvas = null;
    this.avatarMedalCanvas = null;
    this.storyPosterCanvas = null;
  }
}
