import * as THREE from 'three';
import { createMulberry32 } from '../prng';

/**
 * Zero-Asset Procedural PBR CanvasTexture Library for Frostfall: Last Shelter 3D (v6.0).
 * All textures are deterministically generated ONCE via Mulberry32 and cached globally
 * so restarts incur strictly 0 texture allocations and 0 GPU memory leaks.
 */
export interface PbrTextureSet {
  snowBumpMap: THREE.CanvasTexture;
  snowRoughnessMap: THREE.CanvasTexture;
  cobbleMap: THREE.CanvasTexture;
  cobbleBumpMap: THREE.CanvasTexture;
  woodPlankMap: THREE.CanvasTexture;
  woodPlankBumpMap: THREE.CanvasTexture;
  steelArmorMap: THREE.CanvasTexture;
  steelArmorBumpMap: THREE.CanvasTexture;
  steelArmorRoughnessMap: THREE.CanvasTexture;
  firebrickMap: THREE.CanvasTexture;
  firebrickBumpMap: THREE.CanvasTexture;
  castIronBumpMap: THREE.CanvasTexture;
  castIronRoughnessMap: THREE.CanvasTexture;
  concreteMap: THREE.CanvasTexture;
  concreteBumpMap: THREE.CanvasTexture;
  metroTileMap: THREE.CanvasTexture;
  metroTileBumpMap: THREE.CanvasTexture;
}

let cachedPbrTextures: PbrTextureSet | null = null;

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function makeCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D context for procedural PBR texture');
  }
  return { canvas, ctx };
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isAlbedo: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = isAlbedo ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

/** Deterministic integer hash in [0, 1) that wraps cleanly across tile periods */
function periodicHash(ix: number, iy: number, px: number, py: number, seed: number): number {
  const wx = ((ix % px) + px) % px;
  const wy = ((iy % py) + py) % py;
  let h = (Math.imul(wx, 374761393) + Math.imul(wy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 100% seamless periodic value noise on u,v in [0, 1) */
function tileValueNoise(
  u: number,
  v: number,
  periodX: number,
  periodY: number,
  seed: number,
): number {
  const gx = u * periodX;
  const gy = v * periodY;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = periodicHash(ix, iy, periodX, periodY, seed);
  const n10 = periodicHash(ix + 1, iy, periodX, periodY, seed);
  const n01 = periodicHash(ix, iy + 1, periodX, periodY, seed);
  const n11 = periodicHash(ix + 1, iy + 1, periodX, periodY, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

/** Seamless multi-octave periodic FBM on u,v in [0, 1) */
function tileFbm(
  u: number,
  v: number,
  basePeriodX: number,
  basePeriodY: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePeriodX;
  let py = basePeriodY;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tileValueNoise(u, v, px, py, seed + o * 101);
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

/** Helper to draw a shape seamlessly across periodic canvas boundaries */
function drawWrapped(size: number, drawAt: (ox: number, oy: number) => void): void {
  for (let oy = -size; oy <= size; oy += size) {
    for (let ox = -size; ox <= size; ox += size) {
      drawAt(ox, oy);
    }
  }
}

// ============================================================================
// 1. Snow Sastrugi Bump & Micro-Crystalline Roughness Maps (512x512)
// ============================================================================

function buildSnowMaps(): {
  snowBumpMap: THREE.CanvasTexture;
  snowRoughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const bump = makeCanvas(size);
  const rough = makeCanvas(size);
  const bumpImg = bump.ctx.createImageData(size, size);
  const roughImg = rough.ctx.createImageData(size, size);
  const bData = bumpImg.data;
  const rData = roughImg.data;
  const rng = createMulberry32(0x5a0f1234);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Wind-sheared seamless coordinates (periodic along integer shifts)
      const su = (u + v * 0.5) % 1;
      const sv = v;

      // Elongated wind-sculpted sastrugi ripples + secondary drift cross-grain
      const waveA = tileFbm(su, sv, 3, 12, 4, 17);
      const waveB = tileFbm(u, (v + u * 0.25) % 1, 6, 18, 3, 73);
      const ridge = 1 - Math.abs(waveA * 2 - 1);
      const sastrugi = Math.pow(ridge, 1.35) * 0.65 + waveB * 0.35;
      const micro = tileValueNoise(u, v, 48, 48, 211);

      const heightVal = clampByte(58 + sastrugi * 148 + (micro - 0.5) * 28);

      // Roughness: matte-satin packed snow (0.76..0.93) with smoother wind-glazed ridge crests
      const glaze = Math.max(0, sastrugi - 0.52) * 0.55;
      let roughVal = 216 - glaze * 68 + (micro - 0.5) * 24;

      // Micro-crystalline specular ice sparkles (~2.4% of pixels catch sharp low-roughness glint)
      const sparkleSeed = rng();
      if (sparkleSeed > 0.976) {
        roughVal = 42 + (sparkleSeed - 0.976) * 1600;
      } else if (sparkleSeed < 0.018) {
        roughVal = 92 + sparkleSeed * 1500;
      }
      const rByte = clampByte(roughVal);

      const idx = (y * size + x) * 4;
      bData[idx] = heightVal;
      bData[idx + 1] = heightVal;
      bData[idx + 2] = heightVal;
      bData[idx + 3] = 255;

      rData[idx] = rByte;
      rData[idx + 1] = rByte;
      rData[idx + 2] = rByte;
      rData[idx + 3] = 255;
    }
  }

  bump.ctx.putImageData(bumpImg, 0, 0);
  rough.ctx.putImageData(roughImg, 0, 0);

  return {
    snowBumpMap: finalizeTexture(bump.canvas, false, 22, 22),
    snowRoughnessMap: finalizeTexture(rough.canvas, false, 22, 22),
  };
}

// ============================================================================
// 2. Weathered Wet Cobblestone Albedo & Bump Maps (256x256)
// ============================================================================

function buildCobbleMaps(): {
  cobbleMap: THREE.CanvasTexture;
  cobbleBumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const albedo = makeCanvas(size);
  const bump = makeCanvas(size);
  const rng = createMulberry32(0xc0bb1e60);

  // Dark damp mortar bed
  albedo.ctx.fillStyle = '#1b2028';
  albedo.ctx.fillRect(0, 0, size, size);
  bump.ctx.fillStyle = '#1b1b1b';
  bump.ctx.fillRect(0, 0, size, size);

  const rows = 6;
  const rowH = size / rows;
  const mortar = 4.2;

  for (let r = 0; r < rows; r++) {
    const cols = 4 + (r % 2);
    const colW = size / cols;
    const rowShift = (r % 2 === 0 ? 0.0 : 0.5) * colW + (rng() - 0.5) * 6;

    for (let c = 0; c < cols; c++) {
      const jitterW = (rng() - 0.5) * 5;
      const sx = c * colW + rowShift + mortar * 0.5;
      const sy = r * rowH + mortar * 0.5;
      const sw = colW - mortar + jitterW * 0.25;
      const sh = rowH - mortar;
      const rad = 5 + rng() * 4;

      // Weathered dark slate, wet basalt & warm hearth-lit granite tones
      const tone = rng();
      const baseR = clampByte(66 + tone * 34 + (rng() - 0.5) * 14);
      const baseG = clampByte(70 + tone * 30 + (rng() - 0.5) * 12);
      const baseB = clampByte(78 + tone * 26 + (rng() - 0.5) * 12);
      const wetTint = rng() > 0.62 ? 0.84 : 1.0;

      const stoneBumpBase = clampByte(170 + rng() * 52);

      drawWrapped(size, (ox, oy) => {
        const x = sx + ox;
        const y = sy + oy;
        if (x + sw < -4 || x > size + 4 || y + sh < -4 || y > size + 4) return;

        // Albedo rounded cobble with subtle wet bevel highlight
        const grad = albedo.ctx.createLinearGradient(x, y, x + sw, y + sh);
        grad.addColorStop(
          0,
          `rgb(${clampByte(baseR * wetTint * 1.18)},${clampByte(baseG * wetTint * 1.16)},${clampByte(baseB * wetTint * 1.14)})`,
        );
        grad.addColorStop(
          0.55,
          `rgb(${clampByte(baseR * wetTint)},${clampByte(baseG * wetTint)},${clampByte(baseB * wetTint)})`,
        );
        grad.addColorStop(
          1,
          `rgb(${clampByte(baseR * wetTint * 0.72)},${clampByte(baseG * wetTint * 0.74)},${clampByte(baseB * wetTint * 0.78)})`,
        );
        albedo.ctx.fillStyle = grad;
        albedo.ctx.beginPath();
        albedo.ctx.roundRect(x, y, sw, sh, rad);
        albedo.ctx.fill();

        // Subtle wet rim specular catch on upper-left edge
        albedo.ctx.strokeStyle = 'rgba(180, 200, 224, 0.14)';
        albedo.ctx.lineWidth = 1.2;
        albedo.ctx.beginPath();
        albedo.ctx.roundRect(x + 1, y + 1, sw - 2, sh - 2, Math.max(2, rad - 1));
        albedo.ctx.stroke();

        // Bump domed stone face
        const bGrad = bump.ctx.createRadialGradient(
          x + sw * 0.45,
          y + sh * 0.42,
          2,
          x + sw * 0.5,
          y + sh * 0.5,
          Math.max(sw, sh) * 0.72,
        );
        bGrad.addColorStop(0, `rgb(${clampByte(stoneBumpBase + 28)},${clampByte(stoneBumpBase + 28)},${clampByte(stoneBumpBase + 28)})`);
        bGrad.addColorStop(0.75, `rgb(${stoneBumpBase},${stoneBumpBase},${stoneBumpBase})`);
        bGrad.addColorStop(1, 'rgb(96,96,96)');
        bump.ctx.fillStyle = bGrad;
        bump.ctx.beginPath();
        bump.ctx.roundRect(x, y, sw, sh, rad);
        bump.ctx.fill();
      });
    }
  }

  // Fine mineral pitting & damp speckle overlay
  const aImg = albedo.ctx.getImageData(0, 0, size, size);
  const bImg = bump.ctx.getImageData(0, 0, size, size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const grain = (tileFbm(u, v, 16, 16, 3, 307) - 0.5) * 30;
      const idx = (y * size + x) * 4;
      aImg.data[idx] = clampByte(aImg.data[idx] + grain * 0.7);
      aImg.data[idx + 1] = clampByte(aImg.data[idx + 1] + grain * 0.68);
      aImg.data[idx + 2] = clampByte(aImg.data[idx + 2] + grain * 0.65);
      bImg.data[idx] = clampByte(bImg.data[idx] + grain * 0.9);
      bImg.data[idx + 1] = bImg.data[idx];
      bImg.data[idx + 2] = bImg.data[idx];
    }
  }
  albedo.ctx.putImageData(aImg, 0, 0);
  bump.ctx.putImageData(bImg, 0, 0);

  return {
    cobbleMap: finalizeTexture(albedo.canvas, true, 1, 1),
    cobbleBumpMap: finalizeTexture(bump.canvas, false, 1, 1),
  };
}

// ============================================================================
// 3. Aged Wood Planks Albedo & Bump Maps (512x512)
// ============================================================================

function buildWoodPlankMaps(): {
  woodPlankMap: THREE.CanvasTexture;
  woodPlankBumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const albedo = makeCanvas(size);
  const bump = makeCanvas(size);
  const rng = createMulberry32(0x700d91a5);

  const plankCount = 8;
  const plankH = size / plankCount;

  // Per-plank deterministic parameters
  const plankTint: number[] = [];
  const plankSeed: number[] = [];
  const plankJointX: number[] = [];
  const plankKnots: Array<{ x: number; y: number; rx: number; ry: number }> = [];

  for (let i = 0; i < plankCount; i++) {
    plankTint.push((rng() - 0.5) * 28);
    plankSeed.push(Math.floor(rng() * 1000) + 11);
    plankJointX.push(Math.floor((0.18 + ((i * 0.37 + rng() * 0.12) % 0.68)) * size));
    if (rng() > 0.32) {
      plankKnots.push({
        x: Math.floor((0.12 + rng() * 0.76) * size),
        y: Math.floor((i + 0.25 + rng() * 0.5) * plankH),
        rx: 12 + rng() * 14,
        ry: 4.5 + rng() * 4.5,
      });
    }
  }

  const aImg = albedo.ctx.createImageData(size, size);
  const bImg = bump.ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const pIdx = Math.min(plankCount - 1, Math.floor(y / plankH));
    const localY = y - pIdx * plankH;
    const ny = localY / plankH;
    const pSeed = plankSeed[pIdx];
    const tint = plankTint[pIdx];
    const jointX = plankJointX[pIdx];

    // Recessed dark bevel along plank top/bottom seams
    const edgeDistY = Math.min(localY, plankH - 1 - localY);
    const seamY = edgeDistY < 2 ? 0.0 : edgeDistY < 5 ? (edgeDistY - 2) / 3 : 1.0;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;

      // Recessed staggered vertical butt joint seam
      const dxJoint = Math.abs(x - jointX);
      const seamX = dxJoint < 1.5 ? 0.0 : dxJoint < 4 ? (dxJoint - 1.5) / 2.5 : 1.0;
      const seamMask = Math.min(seamY, seamX);

      // Flowing wood grain fibers & annual rings
      const warp = tileFbm(u, v, 4, 4, 3, pSeed) * 2.2;
      const ringPhase = (ny * 9.5 + warp + Math.sin(u * Math.PI * 2 + pIdx) * 0.45) * Math.PI;
      const ring = 0.5 + 0.5 * Math.sin(ringPhase);
      const fineFiber = tileValueNoise(u, v, 12, 96, pSeed + 37);

      const grain = ring * 0.58 + fineFiber * 0.42;
      const boardSideShift = x > jointX ? 6 : -4;

      // Warm aged cedar/pine palette (bright enough to tint richly under hearth lights)
      let r = 152 + tint + boardSideShift + (grain - 0.5) * 44;
      let g = 104 + tint * 0.72 + boardSideShift * 0.7 + (grain - 0.5) * 32;
      let b = 64 + tint * 0.48 + boardSideShift * 0.5 + (grain - 0.5) * 20;

      let h = 135 + (grain - 0.5) * 62 + (edgeDistY < 8 ? -16 * (1 - edgeDistY / 8) : 0);

      // Apply seam darkening & recess
      r = 28 + (r - 28) * seamMask;
      g = 17 + (g - 17) * seamMask;
      b = 10 + (b - 10) * seamMask;
      h = 20 + (h - 20) * seamMask;

      const idx = (y * size + x) * 4;
      aImg.data[idx] = clampByte(r);
      aImg.data[idx + 1] = clampByte(g);
      aImg.data[idx + 2] = clampByte(b);
      aImg.data[idx + 3] = 255;

      const hb = clampByte(h);
      bImg.data[idx] = hb;
      bImg.data[idx + 1] = hb;
      bImg.data[idx + 2] = hb;
      bImg.data[idx + 3] = 255;
    }
  }

  albedo.ctx.putImageData(aImg, 0, 0);
  bump.ctx.putImageData(bImg, 0, 0);

  // Paint organic wood knots with dark concentric rings & recessed bump centers
  for (const knot of plankKnots) {
    drawWrapped(size, (ox, oy) => {
      const kx = knot.x + ox;
      const ky = knot.y + oy;
      if (kx + knot.rx < 0 || kx - knot.rx > size || ky + knot.ry < 0 || ky - knot.ry > size) return;

      albedo.ctx.save();
      albedo.ctx.translate(kx, ky);
      albedo.ctx.scale(1, knot.ry / knot.rx);
      const kGrad = albedo.ctx.createRadialGradient(0, 0, 1, 0, 0, knot.rx);
      kGrad.addColorStop(0, 'rgba(42, 24, 12, 0.86)');
      kGrad.addColorStop(0.5, 'rgba(72, 44, 22, 0.56)');
      kGrad.addColorStop(0.82, 'rgba(110, 72, 38, 0.25)');
      kGrad.addColorStop(1, 'rgba(110, 72, 38, 0)');
      albedo.ctx.fillStyle = kGrad;
      albedo.ctx.beginPath();
      albedo.ctx.arc(0, 0, knot.rx, 0, Math.PI * 2);
      albedo.ctx.fill();
      albedo.ctx.restore();

      bump.ctx.save();
      bump.ctx.translate(kx, ky);
      bump.ctx.scale(1, knot.ry / knot.rx);
      const bGrad = bump.ctx.createRadialGradient(0, 0, 1, 0, 0, knot.rx);
      bGrad.addColorStop(0, 'rgba(55, 55, 55, 0.72)');
      bGrad.addColorStop(0.6, 'rgba(185, 185, 185, 0.35)');
      bGrad.addColorStop(1, 'rgba(128, 128, 128, 0)');
      bump.ctx.fillStyle = bGrad;
      bump.ctx.beginPath();
      bump.ctx.arc(0, 0, knot.rx, 0, Math.PI * 2);
      bump.ctx.fill();
      bump.ctx.restore();
    });
  }

  // Subtle horizontal nail/peg accents near butt joints
  for (let i = 0; i < plankCount; i++) {
    const jx = plankJointX[i];
    const py = i * plankH;
    for (const dx of [-10, 10]) {
      for (const dy of [plankH * 0.28, plankH * 0.72]) {
        const nx = (jx + dx + size) % size;
        const ny = py + dy;
        albedo.ctx.fillStyle = 'rgba(34, 24, 18, 0.72)';
        albedo.ctx.beginPath();
        albedo.ctx.arc(nx, ny, 2.3, 0, Math.PI * 2);
        albedo.ctx.fill();

        bump.ctx.fillStyle = 'rgb(60,60,60)';
        bump.ctx.beginPath();
        bump.ctx.arc(nx, ny, 2.5, 0, Math.PI * 2);
        bump.ctx.fill();
      }
    }
  }

  return {
    woodPlankMap: finalizeTexture(albedo.canvas, true, 2.8, 1.6),
    woodPlankBumpMap: finalizeTexture(bump.canvas, false, 2.8, 1.6),
  };
}

// ============================================================================
// 4. Riveted Brushed Cold Steel Armor Plates (512x512)
// ============================================================================

function buildSteelArmorMaps(): {
  steelArmorMap: THREE.CanvasTexture;
  steelArmorBumpMap: THREE.CanvasTexture;
  steelArmorRoughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const albedo = makeCanvas(size);
  const bump = makeCanvas(size);
  const rough = makeCanvas(size);

  const aImg = albedo.ctx.createImageData(size, size);
  const bImg = bump.ctx.createImageData(size, size);
  const rImg = rough.ctx.createImageData(size, size);

  const half = size / 2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const panelRow = y < half ? 0 : 1;
    const ly = y % half;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Stagger second row of armor plates horizontally by half-panel for authentic fortress plating
      const sx = panelRow === 1 ? (x + half / 2) % size : x;
      const panelCol = sx < half ? 0 : 1;
      const lx = sx % half;

      // Luminous brushed gunmetal / cold slate-steel base (high enough albedo to avoid pitch-black look!)
      const brushStreak = tileValueNoise(u, v, 6, 128, 503);
      const fineScratch = tileValueNoise(u, v, 16, 192, 577);
      const plateMottle = tileFbm(u, v, 4, 4, 3, 613);
      const panelTone = (panelRow * 2 + panelCol) % 2 === 0 ? 5 : -5;

      let r = 114 + panelTone + (brushStreak - 0.5) * 26 + (fineScratch - 0.5) * 14 + (plateMottle - 0.5) * 18;
      let g = 128 + panelTone + (brushStreak - 0.5) * 26 + (fineScratch - 0.5) * 14 + (plateMottle - 0.5) * 18;
      let b = 144 + panelTone + (brushStreak - 0.5) * 24 + (fineScratch - 0.5) * 14 + (plateMottle - 0.5) * 20;

      let h = 138 + (brushStreak - 0.5) * 24 + (fineScratch - 0.5) * 14;
      let roughVal = 104 + (1 - brushStreak) * 32 + (plateMottle - 0.5) * 22;

      // Panel weld seam recess & chamfered metallic bevel edges
      const distEdgeX = Math.min(lx, half - 1 - lx);
      const distEdgeY = Math.min(ly, half - 1 - ly);
      const minEdge = Math.min(distEdgeX, distEdgeY);

      if (minEdge < 3) {
        // Dark weld seam trench
        r *= 0.42;
        g *= 0.44;
        b *= 0.48;
        h = 26;
        roughVal = 205;
      } else if (minEdge < 7) {
        // Subtle chamfered light catch on top/left edges, subtle shade on bottom/right
        const isLitBevel = lx < 7 || ly < 7;
        const delta = isLitBevel ? 26 : -18;
        r += delta;
        g += delta;
        b += delta + (isLitBevel ? 4 : 0);
        h += isLitBevel ? 18 : -16;
        roughVal -= isLitBevel ? 16 : -14;
      }

      // Delicate arctic frost-dust accumulation near seams & panel corners
      const frostProximity = Math.max(0, 1 - minEdge / 26);
      const frostNoise = tileFbm(u, v, 12, 12, 3, 709);
      const frostMask = Math.max(0, frostProximity * 0.72 + (frostNoise - 0.52) * 0.65);
      if (frostMask > 0.18) {
        const f = Math.min(0.42, (frostMask - 0.18) * 0.68);
        r = r * (1 - f) + 214 * f;
        g = g * (1 - f) + 232 * f;
        b = b * (1 - f) + 248 * f;
        roughVal = roughVal * (1 - f) + 220 * f;
      }

      const idx = (y * size + x) * 4;
      aImg.data[idx] = clampByte(r);
      aImg.data[idx + 1] = clampByte(g);
      aImg.data[idx + 2] = clampByte(b);
      aImg.data[idx + 3] = 255;

      const hb = clampByte(h);
      bImg.data[idx] = hb;
      bImg.data[idx + 1] = hb;
      bImg.data[idx + 2] = hb;
      bImg.data[idx + 3] = 255;

      const rb = clampByte(roughVal);
      rImg.data[idx] = rb;
      rImg.data[idx + 1] = rb;
      rImg.data[idx + 2] = rb;
      rImg.data[idx + 3] = 255;
    }
  }

  albedo.ctx.putImageData(aImg, 0, 0);
  bump.ctx.putImageData(bImg, 0, 0);
  rough.ctx.putImageData(rImg, 0, 0);

  // Paint staggered raised industrial rivets along each plate perimeter
  const rivetRadius = 5.4;
  for (let row = 0; row < 2; row++) {
    const baseY = row * half;
    const xOffset = row === 1 ? half / 2 : 0;
    for (let col = 0; col < 2; col++) {
      const baseX = col * half;
      const localPoints: Array<[number, number]> = [
        [20, 20],
        [90, 20],
        [166, 20],
        [236, 20],
        [20, 236],
        [90, 236],
        [166, 236],
        [236, 236],
        [20, 92],
        [20, 164],
        [236, 92],
        [236, 164],
      ];

      for (const [lx, ly] of localPoints) {
        const rx = (baseX + lx - xOffset + size) % size;
        const ry = (baseY + ly) % size;

        drawWrapped(size, (ox, oy) => {
          const px = rx + ox;
          const py = ry + oy;
          if (px < -10 || px > size + 10 || py < -10 || py > size + 10) return;

          // Subtle recessed rivet shadow collar
          albedo.ctx.fillStyle = 'rgba(28, 36, 46, 0.65)';
          albedo.ctx.beginPath();
          albedo.ctx.arc(px + 1.4, py + 1.6, rivetRadius + 1.1, 0, Math.PI * 2);
          albedo.ctx.fill();

          // Burnished brass-steel dome rivet head (catches warm hearth + cool arctic moonlight!)
          const rGrad = albedo.ctx.createRadialGradient(
            px - 1.6,
            py - 1.8,
            0.8,
            px,
            py,
            rivetRadius,
          );
          rGrad.addColorStop(0, '#f2dfb4');
          rGrad.addColorStop(0.55, '#c8a66a');
          rGrad.addColorStop(1, '#58524b');
          albedo.ctx.fillStyle = rGrad;
          albedo.ctx.beginPath();
          albedo.ctx.arc(px, py, rivetRadius, 0, Math.PI * 2);
          albedo.ctx.fill();

          // High-relief bump dome
          const bGrad = bump.ctx.createRadialGradient(px - 1, py - 1, 0.5, px, py, rivetRadius + 1);
          bGrad.addColorStop(0, 'rgb(252,252,252)');
          bGrad.addColorStop(0.7, 'rgb(218,218,218)');
          bGrad.addColorStop(1, 'rgb(92,92,92)');
          bump.ctx.fillStyle = bGrad;
          bump.ctx.beginPath();
          bump.ctx.arc(px, py, rivetRadius + 0.8, 0, Math.PI * 2);
          bump.ctx.fill();

          // Smooth gleaming metallic roughness on rivet dome
          rough.ctx.fillStyle = 'rgb(48,48,48)';
          rough.ctx.beginPath();
          rough.ctx.arc(px, py, rivetRadius, 0, Math.PI * 2);
          rough.ctx.fill();
        });
      }
    }
  }

  return {
    steelArmorMap: finalizeTexture(albedo.canvas, true, 3.0, 1.5),
    steelArmorBumpMap: finalizeTexture(bump.canvas, false, 3.0, 1.5),
    steelArmorRoughnessMap: finalizeTexture(rough.canvas, false, 3.0, 1.5),
  };
}

// ============================================================================
// 5. Refractory Firebrick Masonry Albedo & Bump Maps (256x256)
// ============================================================================

function buildFirebrickMaps(): {
  firebrickMap: THREE.CanvasTexture;
  firebrickBumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const albedo = makeCanvas(size);
  const bump = makeCanvas(size);
  const rng = createMulberry32(0xf1eb71c4);

  // Recessed ash-charcoal mortar bed
  albedo.ctx.fillStyle = '#3d3a3a';
  albedo.ctx.fillRect(0, 0, size, size);
  bump.ctx.fillStyle = '#242424';
  bump.ctx.fillRect(0, 0, size, size);

  const rows = 8;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;
  const mortar = 3.2;

  for (let r = 0; r < rows; r++) {
    const offset = r % 2 === 0 ? 0 : colW * 0.5;
    for (let c = 0; c < cols; c++) {
      const bx = c * colW + offset + mortar * 0.5;
      const by = r * rowH + mortar * 0.5;
      const bw = colW - mortar;
      const bh = rowH - mortar;

      // Refractory kiln-fired red-brown, terracotta-rust & soot-charcoal firebricks
      const kind = rng();
      let br: number;
      let bg: number;
      let bb: number;
      if (kind < 0.28) {
        // Sooty dark charcoal-brick
        br = 84 + rng() * 24;
        bg = 68 + rng() * 18;
        bb = 64 + rng() * 16;
      } else if (kind < 0.72) {
        // Classic refractory red-brown clay firebrick
        br = 132 + rng() * 34;
        bg = 76 + rng() * 22;
        bb = 58 + rng() * 16;
      } else {
        // Warm ochre-scorched kiln brick
        br = 150 + rng() * 28;
        bg = 94 + rng() * 22;
        bb = 66 + rng() * 16;
      }

      const bumpBase = clampByte(172 + rng() * 44);

      drawWrapped(size, (ox, oy) => {
        const x = bx + ox;
        const y = by + oy;
        if (x + bw < -2 || x > size + 2 || y + bh < -2 || y > size + 2) return;

        const g = albedo.ctx.createLinearGradient(x, y, x, y + bh);
        g.addColorStop(0, `rgb(${clampByte(br * 1.1)},${clampByte(bg * 1.08)},${clampByte(bb * 1.06)})`);
        g.addColorStop(1, `rgb(${clampByte(br * 0.84)},${clampByte(bg * 0.84)},${clampByte(bb * 0.86)})`);
        albedo.ctx.fillStyle = g;
        albedo.ctx.beginPath();
        albedo.ctx.roundRect(x, y, bw, bh, 2.5);
        albedo.ctx.fill();

        bump.ctx.fillStyle = `rgb(${bumpBase},${bumpBase},${bumpBase})`;
        bump.ctx.beginPath();
        bump.ctx.roundRect(x, y, bw, bh, 2.5);
        bump.ctx.fill();
      });
    }
  }

  // Refractory kiln grit & soot mottling
  const aImg = albedo.ctx.getImageData(0, 0, size, size);
  const bImg = bump.ctx.getImageData(0, 0, size, size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const grit = (tileFbm(u, v, 14, 14, 3, 811) - 0.5) * 34;
      const soot = tileFbm(u, v, 4, 4, 2, 853);
      const sootDark = soot > 0.62 ? 1 - (soot - 0.62) * 0.45 : 1;
      const idx = (y * size + x) * 4;
      aImg.data[idx] = clampByte((aImg.data[idx] + grit * 0.65) * sootDark);
      aImg.data[idx + 1] = clampByte((aImg.data[idx + 1] + grit * 0.55) * sootDark);
      aImg.data[idx + 2] = clampByte((aImg.data[idx + 2] + grit * 0.5) * sootDark);
      const bv = clampByte(bImg.data[idx] + grit * 0.85);
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
    }
  }
  albedo.ctx.putImageData(aImg, 0, 0);
  bump.ctx.putImageData(bImg, 0, 0);

  return {
    firebrickMap: finalizeTexture(albedo.canvas, true, 2.0, 2.0),
    firebrickBumpMap: finalizeTexture(bump.canvas, false, 2.0, 2.0),
  };
}

// ============================================================================
// 6. Hammered Forged Cast-Iron Bump & Roughness Maps (256x256)
// ============================================================================

function buildCastIronMaps(): {
  castIronBumpMap: THREE.CanvasTexture;
  castIronRoughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const bump = makeCanvas(size);
  const rough = makeCanvas(size);
  const rng = createMulberry32(0xca57120a);

  bump.ctx.fillStyle = '#848484';
  bump.ctx.fillRect(0, 0, size, size);
  rough.ctx.fillStyle = '#9e9e9e';
  rough.ctx.fillRect(0, 0, size, size);

  // Seamless hammered peen dimples with burnished rims
  for (let i = 0; i < 260; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const rad = 5 + rng() * 11;

    drawWrapped(size, (ox, oy) => {
      const px = cx + ox;
      const py = cy + oy;
      if (px + rad < 0 || px - rad > size || py + rad < 0 || py - rad > size) return;

      const bGrad = bump.ctx.createRadialGradient(px, py, 0.5, px, py, rad);
      bGrad.addColorStop(0, 'rgba(72, 72, 72, 0.42)');
      bGrad.addColorStop(0.68, 'rgba(130, 130, 130, 0.22)');
      bGrad.addColorStop(0.88, 'rgba(208, 208, 208, 0.36)');
      bGrad.addColorStop(1, 'rgba(132, 132, 132, 0)');
      bump.ctx.fillStyle = bGrad;
      bump.ctx.beginPath();
      bump.ctx.arc(px, py, rad, 0, Math.PI * 2);
      bump.ctx.fill();

      // Dimple trough stays matte-forged; raised hammer rim gets slightly burnished
      const rGrad = rough.ctx.createRadialGradient(px, py, 0.5, px, py, rad);
      rGrad.addColorStop(0, 'rgba(182, 182, 182, 0.35)');
      rGrad.addColorStop(0.75, 'rgba(148, 148, 148, 0.16)');
      rGrad.addColorStop(0.92, 'rgba(92, 92, 92, 0.38)');
      rGrad.addColorStop(1, 'rgba(155, 155, 155, 0)');
      rough.ctx.fillStyle = rGrad;
      rough.ctx.beginPath();
      rough.ctx.arc(px, py, rad, 0, Math.PI * 2);
      rough.ctx.fill();
    });
  }

  // Fine cast sand-mold pitting micro-grain
  const bImg = bump.ctx.getImageData(0, 0, size, size);
  const rImg = rough.ctx.getImageData(0, 0, size, size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const pit = (tileFbm(u, v, 20, 20, 3, 919) - 0.5) * 34;
      const idx = (y * size + x) * 4;
      const bv = clampByte(bImg.data[idx] + pit);
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;

      const rv = clampByte(rImg.data[idx] - pit * 0.45);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
    }
  }
  bump.ctx.putImageData(bImg, 0, 0);
  rough.ctx.putImageData(rImg, 0, 0);

  return {
    castIronBumpMap: finalizeTexture(bump.canvas, false, 2.0, 2.0),
    castIronRoughnessMap: finalizeTexture(rough.canvas, false, 2.0, 2.0),
  };
}

// ============================================================================
// 7. Weathered Cracked Industrial Concrete Albedo & Bump Maps (256x256)
// ============================================================================

function buildConcreteMaps(): {
  concreteMap: THREE.CanvasTexture;
  concreteBumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const albedo = makeCanvas(size);
  const bump = makeCanvas(size);
  const rng = createMulberry32(0xc09c2e7e);

  const aImg = albedo.ctx.createImageData(size, size);
  const bImg = bump.ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const mottle = tileFbm(u, v, 4, 4, 4, 1013);
      const grit = tileValueNoise(u, v, 32, 32, 1061);
      const streak = tileFbm(u, v, 8, 3, 3, 1103);

      // High-value neutral concrete so instanceColor tinting stays crisp & bright
      let base = 194 + (mottle - 0.5) * 38 + (grit - 0.5) * 20;
      let r = base - 2;
      let g = base;
      let b = base + 5;

      // Subtle vertical rainwater / frost efflorescence stain streaks
      if (streak > 0.6) {
        const st = (streak - 0.6) * 0.85;
        r = r * (1 - st) + 232 * st;
        g = g * (1 - st) + 240 * st;
        b = b * (1 - st) + 248 * st;
      } else if (streak < 0.34) {
        const dark = (0.34 - streak) * 0.55;
        r *= 1 - dark;
        g *= 1 - dark;
        b *= 1 - dark * 0.88;
      }

      let h = 136 + (mottle - 0.5) * 44 + (grit - 0.5) * 30;

      // Horizontal poured formwork lift seams
      const seamDist = Math.min(y % 128, 128 - (y % 128));
      if (seamDist < 2) {
        r *= 0.72;
        g *= 0.73;
        b *= 0.76;
        h = 62;
      }

      const idx = (y * size + x) * 4;
      aImg.data[idx] = clampByte(r);
      aImg.data[idx + 1] = clampByte(g);
      aImg.data[idx + 2] = clampByte(b);
      aImg.data[idx + 3] = 255;

      const hb = clampByte(h);
      bImg.data[idx] = hb;
      bImg.data[idx + 1] = hb;
      bImg.data[idx + 2] = hb;
      bImg.data[idx + 3] = 255;
    }
  }
  albedo.ctx.putImageData(aImg, 0, 0);
  bump.ctx.putImageData(bImg, 0, 0);

  // Tie-rod formwork recesses
  for (const ty of [64, 192]) {
    for (const tx of [48, 176]) {
      albedo.ctx.fillStyle = 'rgba(72, 82, 94, 0.55)';
      albedo.ctx.beginPath();
      albedo.ctx.arc(tx, ty, 3.2, 0, Math.PI * 2);
      albedo.ctx.fill();

      bump.ctx.fillStyle = 'rgb(44,44,44)';
      bump.ctx.beginPath();
      bump.ctx.arc(tx, ty, 3.5, 0, Math.PI * 2);
      bump.ctx.fill();
    }
  }

  // Deterministic branching hairline concrete fissures
  for (let c = 0; c < 6; c++) {
    let cx = rng() * size;
    let cy = rng() * size;
    let angle = rng() * Math.PI * 2;
    const steps = 10 + Math.floor(rng() * 12);
    const pts: Array<[number, number]> = [[cx, cy]];
    for (let s = 0; s < steps; s++) {
      angle += (rng() - 0.5) * 0.75;
      cx += Math.cos(angle) * (5 + rng() * 6);
      cy += Math.sin(angle) * (5 + rng() * 6);
      pts.push([cx, cy]);
    }

    drawWrapped(size, (ox, oy) => {
      albedo.ctx.strokeStyle = 'rgba(56, 64, 76, 0.58)';
      albedo.ctx.lineWidth = 1.3;
      albedo.ctx.beginPath();
      bump.ctx.strokeStyle = 'rgb(28,28,28)';
      bump.ctx.lineWidth = 1.6;
      bump.ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const px = pts[i][0] + ox;
        const py = pts[i][1] + oy;
        if (i === 0) {
          albedo.ctx.moveTo(px, py);
          bump.ctx.moveTo(px, py);
        } else {
          albedo.ctx.lineTo(px, py);
          bump.ctx.lineTo(px, py);
        }
      }
      albedo.ctx.stroke();
      bump.ctx.stroke();
    });
  }

  return {
    concreteMap: finalizeTexture(albedo.canvas, true, 2.0, 2.0),
    concreteBumpMap: finalizeTexture(bump.canvas, false, 2.0, 2.0),
  };
}

// ============================================================================
// 8. Mottled Vintage Subway Ceramic Tile Albedo & Bump Maps (256x256)
// ============================================================================

function buildMetroTileMaps(): {
  metroTileMap: THREE.CanvasTexture;
  metroTileBumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const albedo = makeCanvas(size);
  const bump = makeCanvas(size);
  const rng = createMulberry32(0x3e720711);

  // Darkened grimy subway grout backing
  albedo.ctx.fillStyle = '#5c6976';
  albedo.ctx.fillRect(0, 0, size, size);
  bump.ctx.fillStyle = '#2c2c2c';
  bump.ctx.fillRect(0, 0, size, size);

  const rows = 8;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;
  const grout = 3.0;

  for (let r = 0; r < rows; r++) {
    const offset = r % 2 === 0 ? 0 : colW * 0.5;
    for (let c = 0; c < cols; c++) {
      const tx = c * colW + offset + grout * 0.5;
      const ty = r * rowH + grout * 0.5;
      const tw = colW - grout;
      const th = rowH - grout;

      // High-value mottled vintage ceramic glaze (cool cream / celadon / slate-white)
      const glazeShift = (rng() - 0.5) * 24;
      const grime = rng() > 0.72 ? -18 : 0;
      const tr = clampByte(206 + glazeShift + grime);
      const tg = clampByte(218 + glazeShift + grime * 0.9);
      const tb = clampByte(224 + glazeShift * 0.85 + grime * 0.8);
      const chipped = rng() > 0.84;

      drawWrapped(size, (ox, oy) => {
        const x = tx + ox;
        const y = ty + oy;
        if (x + tw < -2 || x > size + 2 || y + th < -2 || y > size + 2) return;

        const g = albedo.ctx.createLinearGradient(x, y, x, y + th);
        g.addColorStop(0, `rgb(${clampByte(tr + 10)},${clampByte(tg + 10)},${clampByte(tb + 8)})`);
        g.addColorStop(0.65, `rgb(${tr},${tg},${tb})`);
        g.addColorStop(1, `rgb(${clampByte(tr - 16)},${clampByte(tg - 14)},${clampByte(tb - 12)})`);
        albedo.ctx.fillStyle = g;
        albedo.ctx.fillRect(x, y, tw, th);

        // Crisp ceramic bevel highlight
        albedo.ctx.strokeStyle = 'rgba(245, 252, 255, 0.28)';
        albedo.ctx.lineWidth = 1;
        albedo.ctx.strokeRect(x + 1, y + 1, tw - 2, th - 2);

        // Pillowed ceramic tile bump face
        const bg = bump.ctx.createLinearGradient(x, y, x, y + th);
        bg.addColorStop(0, 'rgb(218,218,218)');
        bg.addColorStop(0.5, 'rgb(202,202,202)');
        bg.addColorStop(1, 'rgb(176,176,176)');
        bump.ctx.fillStyle = bg;
        bump.ctx.fillRect(x, y, tw, th);

        if (chipped) {
          albedo.ctx.fillStyle = 'rgba(84, 96, 110, 0.58)';
          albedo.ctx.beginPath();
          albedo.ctx.moveTo(x + tw, y + th);
          albedo.ctx.lineTo(x + tw - 9, y + th);
          albedo.ctx.lineTo(x + tw, y + th - 8);
          albedo.ctx.closePath();
          albedo.ctx.fill();

          bump.ctx.fillStyle = 'rgb(74,74,74)';
          bump.ctx.beginPath();
          bump.ctx.moveTo(x + tw, y + th);
          bump.ctx.lineTo(x + tw - 9, y + th);
          bump.ctx.lineTo(x + tw, y + th - 8);
          bump.ctx.closePath();
          bump.ctx.fill();
        }
      });
    }
  }

  // Mottled frost grime & damp subway patina
  const aImg = albedo.ctx.getImageData(0, 0, size, size);
  const bImg = bump.ctx.getImageData(0, 0, size, size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const mottle = tileFbm(u, v, 5, 5, 3, 1217);
      const frost = tileFbm(u, v, 10, 10, 2, 1283);
      const idx = (y * size + x) * 4;
      const grimeMul = 0.88 + mottle * 0.18;
      let r = aImg.data[idx] * grimeMul;
      let g = aImg.data[idx + 1] * grimeMul;
      let b = aImg.data[idx + 2] * grimeMul;
      if (frost > 0.66) {
        const f = (frost - 0.66) * 0.52;
        r = r * (1 - f) + 225 * f;
        g = g * (1 - f) + 240 * f;
        b = b * (1 - f) + 252 * f;
      }
      aImg.data[idx] = clampByte(r);
      aImg.data[idx + 1] = clampByte(g);
      aImg.data[idx + 2] = clampByte(b);

      const bv = clampByte(bImg.data[idx] + (mottle - 0.5) * 16);
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
    }
  }
  albedo.ctx.putImageData(aImg, 0, 0);
  bump.ctx.putImageData(bImg, 0, 0);

  return {
    metroTileMap: finalizeTexture(albedo.canvas, true, 2.0, 2.0),
    metroTileBumpMap: finalizeTexture(bump.canvas, false, 2.0, 2.0),
  };
}

/**
 * Returns the globally cached procedural PBR CanvasTexture library.
 * Generated once lazily and reused across game restarts with strictly 0 leaks.
 */
export function getPbrTextures(): PbrTextureSet {
  if (cachedPbrTextures) {
    return cachedPbrTextures;
  }

  const snow = buildSnowMaps();
  const cobble = buildCobbleMaps();
  const wood = buildWoodPlankMaps();
  const steel = buildSteelArmorMaps();
  const firebrick = buildFirebrickMaps();
  const castIron = buildCastIronMaps();
  const concrete = buildConcreteMaps();
  const metro = buildMetroTileMaps();

  cachedPbrTextures = {
    ...snow,
    ...cobble,
    ...wood,
    ...steel,
    ...firebrick,
    ...castIron,
    ...concrete,
    ...metro,
  };

  return cachedPbrTextures;
}
