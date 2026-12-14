import { DIFFICULTY_PROFILES, PHOTO_FILTERS } from '../config';
import type { GameStateSnapshot, PhotoFilterId, PhotoModeState } from '../types';

export interface PhotoCaptureResult {
  dataUrl: string;
  width: number;
  height: number;
  nonBlackRatio: number;
}

const MAX_EXPORT_DIM = 1920;

function dataUrlToPngFile(dataUrl: string, filename: string): File | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return null;
    const base64 = dataUrl.slice(commaIdx + 1);
    const binStr = atob(base64);
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return new File([bytes], filename, { type: 'image/png' });
  } catch {
    return null;
  }
}

export class PhotoModeController {
  private state: PhotoModeState = {
    active: false,
    filter: 'arctic_blue',
    watermark: true,
  };

  public getState(): PhotoModeState {
    return { ...this.state };
  }

  public setActive(active: boolean): PhotoModeState {
    this.state.active = active;
    return this.getState();
  }

  public setFilter(filter: PhotoFilterId): PhotoModeState {
    if (filter in PHOTO_FILTERS) {
      this.state.filter = filter;
    }
    return this.getState();
  }

  public setWatermark(enabled: boolean): PhotoModeState {
    this.state.watermark = Boolean(enabled);
    return this.getState();
  }

  public applyPreviewToCanvas(canvas: HTMLCanvasElement): void {
    if (this.state.active) {
      const spec = PHOTO_FILTERS[this.state.filter];
      canvas.style.filter = spec.cssFilter;
    } else {
      canvas.style.filter = '';
    }
  }

  public captureCompositePng(
    webglCanvas: HTMLCanvasElement,
    forceRender: () => void,
    gameState: GameStateSnapshot
  ): PhotoCaptureResult {
    // Guarantee fresh WebGL frame right before compositing
    forceRender();

    const srcW = Math.max(1, webglCanvas.width || webglCanvas.clientWidth || 1280);
    const srcH = Math.max(1, webglCanvas.height || webglCanvas.clientHeight || 720);
    const maxDim = Math.max(srcW, srcH);
    const scale = maxDim > MAX_EXPORT_DIM ? MAX_EXPORT_DIM / maxDim : 1;
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));

    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d');
    if (!ctx) {
      return { dataUrl: '', width, height, nonBlackRatio: 0 };
    }

    const filterSpec = PHOTO_FILTERS[this.state.filter];

    // 1. Draw WebGL frame with selected cinematic color grading filter
    ctx.save();
    if ('filter' in ctx) {
      ctx.filter = filterSpec.cssFilter;
    }
    ctx.drawImage(webglCanvas, 0, 0, width, height);
    ctx.restore();

    // 2. Subtle atmospheric color tint overlay
    ctx.save();
    ctx.fillStyle = filterSpec.tintColor;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();

    // 3. Subtle dark cinema edge vignette
    ctx.save();
    const cx = width * 0.5;
    const cy = height * 0.5;
    const innerR = Math.min(width, height) * 0.34;
    const outerR = Math.hypot(cx, cy) * 1.05;
    const vignette = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
    vignette.addColorStop(0, 'rgba(3, 8, 18, 0)');
    vignette.addColorStop(0.72, 'rgba(3, 8, 18, 0.14)');
    vignette.addColorStop(1, 'rgba(2, 6, 14, 0.52)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();

    // 4. Optional sleek bottom-left film-stamp watermark
    if (this.state.watermark) {
      const unit = Math.max(12, Math.min(width, height) * 0.024);
      const padX = Math.round(unit * 1.6);
      const padY = Math.round(unit * 1.45);
      const modeBadge = gameState.endless.active
        ? `ENDLESS W${gameState.endless.wave}`
        : DIFFICULTY_PROFILES[gameState.difficulty].badge;
      const tempC = Math.round(gameState.weather.outsideTempC);
      const subText = `DAY ${gameState.weather.day} · ${tempC}°C · ${modeBadge}`;

      ctx.save();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';

      // Subtle frosted bar glow behind film stamp
      const titleFontSize = Math.round(unit * 1.38);
      const subFontSize = Math.round(unit * 0.72);
      ctx.font = `900 ${titleFontSize}px 'SF Pro Display', 'PingFang SC', system-ui, sans-serif`;
      const titleW = ctx.measureText('FROSTFALL 3D').width;
      ctx.font = `700 ${subFontSize}px ui-monospace, 'SF Mono', Menlo, monospace`;
      const subW = ctx.measureText(subText).width;
      const boxW = Math.max(titleW, subW) + unit * 1.6;
      const boxH = titleFontSize + subFontSize + unit * 1.15;
      const boxX = padX - unit * 0.65;
      const boxY = height - padY - boxH + unit * 0.35;

      ctx.fillStyle = 'rgba(6, 13, 24, 0.44)';
      ctx.beginPath();
      ctx.roundRect?.(boxX, boxY, boxW, boxH, Math.round(unit * 0.55));
      if (!ctx.roundRect) {
        ctx.rect(boxX, boxY, boxW, boxH);
      }
      ctx.fill();

      // Warm accent bar on left edge of stamp
      const accentGrad = ctx.createLinearGradient(boxX, boxY, boxX, boxY + boxH);
      accentGrad.addColorStop(0, '#fb923c');
      accentGrad.addColorStop(1, '#38bdf8');
      ctx.fillStyle = accentGrad;
      ctx.fillRect(boxX, boxY + unit * 0.25, Math.max(3, Math.round(unit * 0.2)), boxH - unit * 0.5);

      // Main film title
      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = Math.round(unit * 0.65);
      ctx.font = `900 ${titleFontSize}px 'SF Pro Display', 'PingFang SC', system-ui, sans-serif`;
      ctx.fillStyle = '#fff7ed';
      ctx.fillText('FROSTFALL 3D', padX, height - padY - subFontSize - unit * 0.35);

      // Monospace telemetry line
      ctx.shadowColor = 'rgba(56, 189, 248, 0.45)';
      ctx.shadowBlur = Math.round(unit * 0.4);
      ctx.font = `700 ${subFontSize}px ui-monospace, 'SF Mono', Menlo, monospace`;
      ctx.fillStyle = '#bae6fd';
      ctx.fillText(subText, padX, height - padY);
      ctx.restore();
    }

    // 5. Sample 16x16 pixel grid to verify non-black composition
    let nonBlackCount = 0;
    const grid = 16;
    const totalSamples = grid * grid;
    try {
      const imgData = ctx.getImageData(0, 0, width, height).data;
      for (let gy = 0; gy < grid; gy++) {
        const py = Math.min(height - 1, Math.floor(((gy + 0.5) / grid) * height));
        for (let gx = 0; gx < grid; gx++) {
          const px = Math.min(width - 1, Math.floor(((gx + 0.5) / grid) * width));
          const off = (py * width + px) * 4;
          const lum = imgData[off] + imgData[off + 1] + imgData[off + 2];
          if (lum > 18) {
            nonBlackCount++;
          }
        }
      }
    } catch {
      // Ignore readback failure in tainted contexts
    }
    const nonBlackRatio = Number((nonBlackCount / totalSamples).toFixed(4));
    const dataUrl = out.toDataURL('image/png');

    return { dataUrl, width, height, nonBlackRatio };
  }

  public async exportPhoto(
    dataUrl: string,
    filename: string
  ): Promise<'shared' | 'downloaded'> {
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function'
    ) {
      const file = dataUrlToPngFile(dataUrl, filename);
      if (file) {
        try {
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({
              files: [file],
              title: '极寒72小时 3D · 电影摄影留念',
              text: '我在《极寒72小时 3D》极地暴雪中拍摄的高清实景截图',
            });
            return 'shared';
          }
        } catch (err) {
          // If user aborted native share sheet, don't force unexpected download; otherwise fall back
          if (err instanceof DOMException && err.name === 'AbortError') {
            return 'shared';
          }
        }
      }
    }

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
      // Ignore download restriction in headless QA environments
    }
    return 'downloaded';
  }
}
