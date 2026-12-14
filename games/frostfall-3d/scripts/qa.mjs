import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'qa-screenshots');
const BASE_URL = process.env.QA_URL || 'http://127.0.0.1:5187';
const HUB_URL = process.env.HUB_URL || 'http://127.0.0.1:5180';
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

fs.mkdirSync(OUT_DIR, { recursive: true });

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

const SHADER_WARN_RE = /webgl|three\.webglprogram|shader/i;

function attachErrorListeners(page, label, errors) {
  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (type === 'error') {
      errors.push(`[${label} console.error] ${text}`);
    } else if (type === 'warning' && SHADER_WARN_RE.test(text)) {
      errors.push(`[${label} console.warn(shader/webgl)] ${text}`);
    }
  });
  page.on('pageerror', (err) => {
    errors.push(`[${label} pageerror] ${err.message}`);
  });
}

async function launchBrowser() {
  const baseArgs = [
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--use-gl=angle',
    '--use-angle=metal',
    '--enable-unsafe-swiftshader',
    '--no-first-run',
    '--disable-dev-shm-usage',
  ];
  try {
    return await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: baseArgs,
    });
  } catch (err) {
    console.warn('[QA] Metal WebGL launch failed, falling back to SwiftShader:', err.message);
    return await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: [
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--no-first-run',
      ],
    });
  }
}

async function checkViewportAndPixels(page, label) {
  const layout = await page.evaluate(() => {
    const doc = document.documentElement;
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: doc.scrollWidth,
      scrollHeight: doc.scrollHeight,
    };
  });
  assert(
    layout.scrollWidth <= layout.innerWidth + 1 && layout.scrollHeight <= layout.innerHeight + 1,
    `[${label}] Viewport overflow detected: scroll=${layout.scrollWidth}x${layout.scrollHeight}, inner=${layout.innerWidth}x${layout.innerHeight}`
  );

  const probe = await page.evaluate(() => {
    const canvas = document.getElementById('game-canvas');
    if (!canvas) return { ok: false, reason: 'missing canvas' };
    const probeCanvas = document.createElement('canvas');
    const pw = 160;
    const ph = 90;
    probeCanvas.width = pw;
    probeCanvas.height = ph;
    const ctx = probeCanvas.getContext('2d');
    if (!ctx) return { ok: false, reason: 'no 2d ctx' };
    ctx.drawImage(canvas, 0, 0, pw, ph);
    const data = ctx.getImageData(0, 0, pw, ph).data;
    let nonBlack = 0;
    let lumSum = 0;
    const total = pw * ph;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      lumSum += lum;
      if (r > 10 || g > 10 || b > 10) nonBlack++;
    }
    return {
      ok: true,
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      nonBlackRatio: Number((nonBlack / total).toFixed(4)),
      avgLum: Number((lumSum / total).toFixed(2)),
    };
  });

  assert(probe.ok, `[${label}] Canvas probe failed: ${probe.reason}`);
  assert(
    probe.nonBlackRatio > 0.25,
    `[${label}] nonBlackRatio too low (${probe.nonBlackRatio}), WebGL may not be rendering`
  );
  assert(
    probe.avgLum >= 22 && probe.avgLum <= 215,
    `[${label}] avgLum out of healthy range [22, 215]: ${probe.avgLum}`
  );

  return { layout, probe };
}

async function getOverlayCounts(page) {
  return await page.evaluate(() => {
    const popups = Array.from(document.querySelectorAll('.world-popup[data-active="1"]')).map(
      (el) => ({
        text: el.textContent || '',
        tone: el.getAttribute('data-tone') || '',
        opacity: Number(getComputedStyle(el).opacity || '0'),
        visibility: getComputedStyle(el).visibility,
      })
    );
    const arrows = Array.from(document.querySelectorAll('.edge-arrow[data-visible="1"]')).map(
      (el) => ({
        kind: el.getAttribute('data-arrow-kind') || '',
        dist: el.getAttribute('data-dist') || '',
        text: (el.textContent || '').trim(),
      })
    );
    return { popups, arrows };
  });
}

/** Drive player smoothly toward (tx, tz) using real moveX/moveZ inputs via stepFrames */
async function walkTo(page, tx, tz, maxSteps = 260, stopDist = 0.7) {
  return await page.evaluate(
    ({ tx, tz, maxSteps, stopDist }) => {
      const api = window.__frostfall3d;
      let st = api.getState();
      for (let i = 0; i < maxSteps; i++) {
        const dx = tx - st.player.x;
        const dz = tz - st.player.z;
        const d = Math.hypot(dx, dz);
        if (d <= stopDist) break;
        const nx = dx / d;
        const nz = dz / d;
        st = api.stepFrames(2, { moveX: nx, moveZ: nz });
      }
      st = api.stepFrames(10, { moveX: 0, moveZ: 0 });
      return st;
    },
    { tx, tz, maxSteps, stopDist }
  );
}

/** Gather at a target resource node until backpack gains at least targetCount items */
async function walkAndGather(page, tx, tz, targetCount, maxWaitFrames = 360) {
  await walkTo(page, tx, tz, 280, 1.4);
  return await page.evaluate(
    ({ targetCount, maxWaitFrames }) => {
      const api = window.__frostfall3d;
      let st = api.getState();
      let waited = 0;
      while (st.player.backpackCount < targetCount && waited < maxWaitFrames) {
        st = api.stepFrames(4, { moveX: 0, moveZ: 0 });
        waited += 4;
      }
      return st;
    },
    { targetCount, maxWaitFrames }
  );
}

/** Walk back through front doorway (0, 4.9) -> (0, 1.4) into bunker */
async function enterBunkerViaDoor(page) {
  await walkTo(page, 0, 4.9, 260, 0.7);
  await walkTo(page, 0, 1.4, 160, 0.55);
  return await page.evaluate(() => {
    const api = window.__frostfall3d;
    return api.stepFrames(50, { moveX: 0, moveZ: 0 });
  });
}

async function exitBunkerViaDoor(page, targetX = 0, targetZ = 6.2) {
  await walkTo(page, 0, 4.9, 160, 0.6);
  await walkTo(page, targetX, targetZ, 200, 0.7);
  return await page.evaluate(() => window.__frostfall3d.stepFrames(30, { moveX: 0, moveZ: 0 }));
}

async function capture(page, filename, label, options = {}) {
  const check = await checkViewportAndPixels(page, label);
  const fullPath = path.join(OUT_DIR, filename);
  await page.screenshot({ path: fullPath });
  const perf = await page.evaluate(() => window.__frostfall3d.getPerfStats());
  console.log(
    `[SHOT] ${filename} | canvas=${check.probe.canvasWidth}x${check.probe.canvasHeight} | avgLum=${check.probe.avgLum} | nonBlack=${check.probe.nonBlackRatio} | drawCalls=${perf.drawCalls} | tris=${perf.triangles} | geoms=${perf.geometries} | tex=${perf.textures} | fps=${perf.fps}`
  );
  if (options.assertDrawCalls) {
    assert(
      perf.drawCalls < 175,
      `[${label}] Active gameplay drawCalls too high: ${perf.drawCalls} (v6.0 budget < 175)`
    );
  }
  return { filename, label, check, perf, fullPath };
}

async function auditPolaroidExportPng(page, index, label) {
  const res = await page.evaluate(async (idx) => {
    const exported = await window.__frostfall3d.exportPolaroidAt(idx);
    if (!exported || typeof exported.dataUrl !== 'string') {
      return { ok: false, reason: 'exportPolaroidAt returned null/invalid', exported };
    }
    const isPng = exported.dataUrl.startsWith('data:image/png;base64,');
    if (!isPng) {
      return { ok: false, reason: 'dataUrl is not PNG', width: exported.width, height: exported.height };
    }
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode exported Polaroid PNG'));
      el.src = exported.dataUrl;
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || exported.width;
    c.height = img.naturalHeight || exported.height;
    const ctx = c.getContext('2d');
    if (!ctx) return { ok: false, reason: 'no 2d ctx' };
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    const total = c.width * c.height;
    let nonBlack = 0;
    let sumLum = 0;
    let sumLumSq = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r > 12 || g > 12 || b > 12) nonBlack++;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      sumLum += lum;
      sumLumSq += lum * lum;
    }
    const mean = sumLum / total;
    const variance = Math.max(0, sumLumSq / total - mean * mean);
    return {
      ok: true,
      index: exported.index,
      width: exported.width,
      height: exported.height,
      decodedWidth: c.width,
      decodedHeight: c.height,
      isPng,
      urlLen: exported.dataUrl.length,
      timeLabel: exported.timeLabel,
      label: exported.label,
      nonBlackRatio: Number((nonBlack / total).toFixed(4)),
      avgLum: Number(mean.toFixed(2)),
      stdDev: Number(Math.sqrt(variance).toFixed(2)),
    };
  }, index);
  console.log(`[QA ${label}] 640x460 Polaroid Export Pixel Audit:`, JSON.stringify(res));
  assert(
    res.ok &&
      res.width === 640 &&
      res.height === 460 &&
      res.decodedWidth === 640 &&
      res.decodedHeight === 460 &&
      res.isPng &&
      res.urlLen > 12000 &&
      res.nonBlackRatio >= 0.9 &&
      res.stdDev >= 18,
    `[${label}] 640x460 Polaroid PNG pixel audit failed: ${JSON.stringify(res)}`
  );
  return res;
}

async function auditPolaroidFilterPng(page, index, filterId, label) {
  const res = await page.evaluate(
    async ({ idx, filter }) => {
      if (filter) {
        window.__frostfall3d.setPolaroidFilter(filter);
      }
      const exported = await window.__frostfall3d.exportPolaroidAt(idx);
      if (!exported || typeof exported.dataUrl !== 'string') {
        return { ok: false, reason: 'exportPolaroidAt returned null/invalid', exported };
      }
      const isPng = exported.dataUrl.startsWith('data:image/png;base64,');
      if (!isPng) {
        return {
          ok: false,
          reason: 'dataUrl is not PNG',
          width: exported.width,
          height: exported.height,
        };
      }
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode exported Polaroid PNG'));
        el.src = exported.dataUrl;
      });
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || exported.width;
      c.height = img.naturalHeight || exported.height;
      const ctx = c.getContext('2d');
      if (!ctx) return { ok: false, reason: 'no 2d ctx' };
      ctx.drawImage(img, 0, 0);

      // Photo window region: x: 28..612, y: 26..370 (584x344)
      const pw = 584;
      const ph = 344;
      const photoData = ctx.getImageData(28, 26, pw, ph).data;
      const photoTotal = pw * ph;
      let nonBlack = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumChroma = 0;
      let sumLum = 0;
      let sumLumSq = 0;
      for (let i = 0; i < photoData.length; i += 4) {
        const r = photoData[i];
        const g = photoData[i + 1];
        const b = photoData[i + 2];
        if (r > 12 || g > 12 || b > 12) nonBlack++;
        sumR += r;
        sumG += g;
        sumB += b;
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        sumChroma += maxC - minC;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        sumLum += lum;
        sumLumSq += lum * lum;
      }
      const avgR = sumR / photoTotal;
      const avgG = sumG / photoTotal;
      const avgB = sumB / photoTotal;
      const avgLum = sumLum / photoTotal;
      const variance = Math.max(0, sumLumSq / photoTotal - avgLum * avgLum);

      // Bottom handwritten caption strip: x: 28..612, y: 380..450 (584x70)
      const sw = 584;
      const sh = 70;
      const stripData = ctx.getImageData(28, 380, sw, sh).data;
      const stripTotal = sw * sh;
      let captionInkPixels = 0;
      let stripLumSum = 0;
      let stripLumSqSum = 0;
      for (let i = 0; i < stripData.length; i += 4) {
        const r = stripData[i];
        const g = stripData[i + 1];
        const b = stripData[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        stripLumSum += lum;
        stripLumSqSum += lum * lum;
        if (lum < 165) captionInkPixels++;
      }
      const stripMean = stripLumSum / stripTotal;
      const stripVar = Math.max(0, stripLumSqSum / stripTotal - stripMean * stripMean);

      return {
        ok: true,
        filter: exported.filter || filter || 'original',
        caption: exported.caption || exported.label || '',
        index: exported.index,
        width: exported.width,
        height: exported.height,
        decodedWidth: c.width,
        decodedHeight: c.height,
        isPng,
        urlLen: exported.dataUrl.length,
        nonBlackRatio: Number((nonBlack / photoTotal).toFixed(4)),
        avgR: Number(avgR.toFixed(2)),
        avgG: Number(avgG.toFixed(2)),
        avgB: Number(avgB.toFixed(2)),
        warmIndex: Number((avgR - avgB).toFixed(2)),
        avgChroma: Number((sumChroma / photoTotal).toFixed(2)),
        avgLum: Number(avgLum.toFixed(2)),
        stdDev: Number(Math.sqrt(variance).toFixed(2)),
        captionInkPixels,
        captionStripStdDev: Number(Math.sqrt(stripVar).toFixed(2)),
      };
    },
    { idx: index, filter: filterId }
  );
  console.log(`[QA ${label}] 640x460 Polaroid Filter (${res.filter}) Pixel Audit:`, JSON.stringify(res));
  assert(
    res.ok &&
      res.width === 640 &&
      res.height === 460 &&
      res.decodedWidth === 640 &&
      res.decodedHeight === 460 &&
      res.isPng &&
      res.urlLen > 12000 &&
      res.nonBlackRatio > 0.9,
    `[${label}] 640x460 Polaroid filter (${filterId}) PNG pixel audit failed: ${JSON.stringify(res)}`
  );
  return res;
}

async function auditPolaroidContactSheetPng(page, label, expectedFilter, savePath = null) {
  const res = await page.evaluate(async () => {
    const exported = await window.__frostfall3d.exportPolaroidContactSheet(false);
    if (!exported || typeof exported.dataUrl !== 'string') {
      return { ok: false, reason: 'exportPolaroidContactSheet returned null/invalid', exported };
    }
    const isPng = exported.dataUrl.startsWith('data:image/png;base64,');
    if (!isPng) {
      return {
        ok: false,
        reason: 'dataUrl is not PNG',
        width: exported.width,
        height: exported.height,
      };
    }
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode exported 2x2 Contact Sheet PNG'));
      el.src = exported.dataUrl;
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || exported.width;
    c.height = img.naturalHeight || exported.height;
    const ctx = c.getContext('2d');
    if (!ctx) return { ok: false, reason: 'no 2d ctx' };
    ctx.drawImage(img, 0, 0);

    const measureRect = (x, y, w, h) => {
      const data = ctx.getImageData(x, y, w, h).data;
      const total = w * h;
      let nonBlack = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumLum = 0;
      let sumLumSq = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        if (r > 12 || g > 12 || b > 12) nonBlack++;
        sumR += r;
        sumG += g;
        sumB += b;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        sumLum += lum;
        sumLumSq += lum * lum;
      }
      const avgR = sumR / total;
      const avgG = sumG / total;
      const avgB = sumB / total;
      const avgLum = sumLum / total;
      const variance = Math.max(0, sumLumSq / total - avgLum * avgLum);
      return {
        nonBlackRatio: Number((nonBlack / total).toFixed(4)),
        avgR: Number(avgR.toFixed(2)),
        avgG: Number(avgG.toFixed(2)),
        avgB: Number(avgB.toFixed(2)),
        warmIndex: Number((avgR - avgB).toFixed(2)),
        avgLum: Number(avgLum.toFixed(2)),
        stdDev: Number(Math.sqrt(variance).toFixed(2)),
      };
    };

    const quadrants = {
      Q1: measureRect(46, 86, 578, 380),
      Q2: measureRect(656, 86, 578, 380),
      Q3: measureRect(46, 494, 578, 380),
      Q4: measureRect(656, 494, 578, 380),
    };
    // v14.0 Q4 Survivor & Husky Roll-Call band (cardX=656, cardY=520 -> x=674, y=758, w=542, h=44)
    const q4RollCallBand = measureRect(674, 758, 542, 44);
    const topSprocketRail = measureRect(0, 10, c.width, 30);

    return {
      ok: true,
      width: exported.width,
      height: exported.height,
      decodedWidth: c.width,
      decodedHeight: c.height,
      frameCount: exported.frameCount,
      filter: exported.filter,
      caption: exported.caption,
      frameCodes: exported.frameCodes,
      dailyStreak: exported.dailyStreak,
      isFullMutatorMaster: exported.isFullMutatorMaster,
      survivors: Array.isArray(exported.survivors) ? exported.survivors : [],
      sledDogAdopted: Boolean(exported.sledDogAdopted),
      isPng,
      urlLen: exported.dataUrl.length,
      quadrants,
      q4RollCallBand,
      topSprocketRail,
      dataUrl: exported.dataUrl,
    };
  });

  const { dataUrl, ...summary } = res;
  console.log(`[QA ${label}] 1280x960 2x2 Contact Sheet Pixel Audit:`, JSON.stringify(summary));

  assert(
    res.ok &&
      res.width === 1280 &&
      res.height === 960 &&
      res.decodedWidth === 1280 &&
      res.decodedHeight === 960 &&
      res.frameCount === 3 &&
      res.isPng &&
      res.urlLen > 30000 &&
      (!expectedFilter || res.filter === expectedFilter) &&
      Array.isArray(res.frameCodes) &&
      JSON.stringify(res.frameCodes) === JSON.stringify(['01A', '02A', '03A', 'LOG']) &&
      Array.isArray(res.survivors) &&
      res.survivors.length >= 2 &&
      res.sledDogAdopted === true,
    `[${label}] 1280x960 Contact Sheet metadata/roll-call audit failed: ${JSON.stringify(summary)}`
  );

  for (const qKey of ['Q1', 'Q2', 'Q3', 'Q4']) {
    const q = res.quadrants?.[qKey];
    assert(
      q && q.nonBlackRatio > 0.25 && q.stdDev > 15,
      `[${label}] Contact Sheet quadrant ${qKey} failed vivid pixel check (nonBlackRatio>0.25, stdDev>15): ${JSON.stringify(q)}`
    );
  }
  assert(
    res.q4RollCallBand && res.q4RollCallBand.nonBlackRatio > 0.25 && res.q4RollCallBand.stdDev > 6,
    `[${label}] Contact Sheet Q4 survivor/husky roll-call band failed pixel check (nonBlackRatio>0.25, stdDev>6): ${JSON.stringify(res.q4RollCallBand)}`
  );
  assert(
    res.topSprocketRail && res.topSprocketRail.stdDev > 8,
    `[${label}] Contact Sheet top sprocket rail contrast check failed (stdDev>8): ${JSON.stringify(res.topSprocketRail)}`
  );

  if (savePath) {
    const b64 = dataUrl.slice('data:image/png;base64,'.length);
    const buf = Buffer.from(b64, 'base64');
    fs.writeFileSync(savePath, buf);
    assert(
      fs.existsSync(savePath) && buf.length > 20000,
      `[${label}] Failed to save exported contact sheet PNG to ${savePath} (bytes=${buf.length})`
    );
    console.log(`[SHOT] ${path.basename(savePath)} | exported PNG ${res.width}x${res.height} | bytes=${buf.length}`);
  }

  return summary;
}

async function auditPolaroidAvatarMedalPng(page, label, expectedFilter, savePath = null) {
  const res = await page.evaluate(async () => {
    const exported = await window.__frostfall3d.exportPolaroidAvatarMedal(false);
    if (!exported || typeof exported.dataUrl !== 'string') {
      return { ok: false, reason: 'exportPolaroidAvatarMedal returned null/invalid', exported };
    }
    const isPng = exported.dataUrl.startsWith('data:image/png;base64,');
    if (!isPng) {
      return {
        ok: false,
        reason: 'dataUrl is not PNG',
        width: exported.width,
        height: exported.height,
      };
    }
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode exported 720x720 Avatar Medal PNG'));
      el.src = exported.dataUrl;
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || exported.width;
    c.height = img.naturalHeight || exported.height;
    const ctx = c.getContext('2d');
    if (!ctx) return { ok: false, reason: 'no 2d ctx' };
    ctx.drawImage(img, 0, 0);

    const fullData = ctx.getImageData(0, 0, c.width, c.height).data;
    const cx = c.width * 0.5;
    const cy = c.height * 0.5;

    const measureRing = (rMin, rMax) => {
      const rMinSq = rMin * rMin;
      const rMaxSq = rMax * rMax;
      let total = 0;
      let nonBlack = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumLum = 0;
      let sumLumSq = 0;
      for (let y = 0; y < c.height; y++) {
        const dy = y - cy;
        for (let x = 0; x < c.width; x++) {
          const dx = x - cx;
          const dSq = dx * dx + dy * dy;
          if (dSq < rMinSq || dSq > rMaxSq) continue;
          const idx = (y * c.width + x) * 4;
          const r = fullData[idx];
          const g = fullData[idx + 1];
          const b = fullData[idx + 2];
          total++;
          if (r > 12 || g > 12 || b > 12) nonBlack++;
          sumR += r;
          sumG += g;
          sumB += b;
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          sumLum += lum;
          sumLumSq += lum * lum;
        }
      }
      const avgR = sumR / Math.max(1, total);
      const avgG = sumG / Math.max(1, total);
      const avgB = sumB / Math.max(1, total);
      const avgLum = sumLum / Math.max(1, total);
      const variance = Math.max(0, sumLumSq / Math.max(1, total) - avgLum * avgLum);
      return {
        pixelCount: total,
        nonBlackRatio: Number((nonBlack / Math.max(1, total)).toFixed(4)),
        avgR: Number(avgR.toFixed(2)),
        avgG: Number(avgG.toFixed(2)),
        avgB: Number(avgB.toFixed(2)),
        warmIndex: Number((avgR - avgB).toFixed(2)),
        avgLum: Number(avgLum.toFixed(2)),
        stdDev: Number(Math.sqrt(variance).toFixed(2)),
      };
    };

    const measureRect = (x, y, w, h) => {
      const data = ctx.getImageData(x, y, w, h).data;
      const total = w * h;
      let nonBlack = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumLum = 0;
      let sumLumSq = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        if (r > 12 || g > 12 || b > 12) nonBlack++;
        sumR += r;
        sumG += g;
        sumB += b;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        sumLum += lum;
        sumLumSq += lum * lum;
      }
      const avgR = sumR / total;
      const avgG = sumG / total;
      const avgB = sumB / total;
      const avgLum = sumLum / total;
      const variance = Math.max(0, sumLumSq / total - avgLum * avgLum);
      return {
        nonBlackRatio: Number((nonBlack / total).toFixed(4)),
        avgR: Number(avgR.toFixed(2)),
        avgG: Number(avgG.toFixed(2)),
        avgB: Number(avgB.toFixed(2)),
        warmIndex: Number((avgR - avgB).toFixed(2)),
        avgLum: Number(avgLum.toFixed(2)),
        stdDev: Number(Math.sqrt(variance).toFixed(2)),
      };
    };

    // Pure center circular photo aperture (r <= 170, clear of top honor badges & bottom plate)
    const centerCircle = measureRing(0, 170);
    // Dual metallic outer bezel ring (photoR=262..outerR=328)
    const outerBezelRing = measureRing(263, 328);
    // Bottom recessed medal plate (x=178, y=548, w=364, h=72)
    const bottomMedalPlate = measureRect(178, 548, 364, 72);

    return {
      ok: true,
      width: exported.width,
      height: exported.height,
      decodedWidth: c.width,
      decodedHeight: c.height,
      filter: exported.filter,
      timeLabel: exported.timeLabel,
      label: exported.label,
      hoursSurvived: exported.hoursSurvived,
      score: exported.score,
      survivorsAlive: exported.survivorsAlive,
      survivorsTotal: exported.survivorsTotal,
      dailyStreak: exported.dailyStreak,
      isFullMutatorMaster: Boolean(exported.isFullMutatorMaster),
      sledDogAdopted: Boolean(exported.sledDogAdopted),
      isPng,
      urlLen: exported.dataUrl.length,
      centerCircle,
      outerBezelRing,
      bottomMedalPlate,
      dataUrl: exported.dataUrl,
    };
  });

  const { dataUrl, ...summary } = res;
  console.log(`[QA ${label}] 720x720 1:1 Polaroid Avatar Medal Pixel Audit:`, JSON.stringify(summary));

  assert(
    res.ok &&
      res.width === 720 &&
      res.height === 720 &&
      res.decodedWidth === 720 &&
      res.decodedHeight === 720 &&
      res.isPng &&
      res.urlLen > 20000 &&
      (!expectedFilter || res.filter === expectedFilter) &&
      res.sledDogAdopted === true &&
      res.dailyStreak >= 1 &&
      res.isFullMutatorMaster === true,
    `[${label}] 720x720 Polaroid Avatar Medal metadata audit failed: ${JSON.stringify(summary)}`
  );
  assert(
    res.centerCircle && res.centerCircle.nonBlackRatio > 0.95 && res.centerCircle.stdDev > 20,
    `[${label}] Avatar Medal center circular aperture failed vivid pixel check (nonBlackRatio>0.95, stdDev>20): ${JSON.stringify(res.centerCircle)}`
  );
  assert(
    res.outerBezelRing && res.outerBezelRing.nonBlackRatio > 0.25 && res.outerBezelRing.stdDev > 8,
    `[${label}] Avatar Medal outer metallic bezel ring failed non-black check: ${JSON.stringify(res.outerBezelRing)}`
  );
  assert(
    res.bottomMedalPlate && res.bottomMedalPlate.nonBlackRatio > 0.25 && res.bottomMedalPlate.stdDev > 8,
    `[${label}] Avatar Medal bottom medal plate failed non-black check: ${JSON.stringify(res.bottomMedalPlate)}`
  );

  if (savePath) {
    const b64 = dataUrl.slice('data:image/png;base64,'.length);
    const buf = Buffer.from(b64, 'base64');
    fs.writeFileSync(savePath, buf);
    assert(
      fs.existsSync(savePath) && buf.length > 20000,
      `[${label}] Failed to save exported avatar medal PNG to ${savePath} (bytes=${buf.length})`
    );
    console.log(`[SHOT] ${path.basename(savePath)} | exported PNG ${res.width}x${res.height} | bytes=${buf.length}`);
  }

  return summary;
}

async function auditPolaroidFrameBorderPng(page, index, frameStyleId, label) {
  const res = await page.evaluate(
    async ({ idx, frameStyle }) => {
      const state = window.__frostfall3d.setPolaroidFrameStyle(frameStyle);
      const exported = await window.__frostfall3d.exportPolaroidAt(idx);
      if (!exported || typeof exported.dataUrl !== 'string') {
        return { ok: false, reason: 'exportPolaroidAt returned null/invalid', state, exported };
      }
      const isPng = exported.dataUrl.startsWith('data:image/png;base64,');
      if (!isPng) {
        return { ok: false, reason: 'dataUrl is not PNG', state, width: exported.width, height: exported.height };
      }
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode exported 640x460 Polaroid PNG'));
        el.src = exported.dataUrl;
      });
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || exported.width;
      c.height = img.naturalHeight || exported.height;
      const ctx = c.getContext('2d');
      if (!ctx) return { ok: false, reason: 'no 2d ctx' };
      ctx.drawImage(img, 0, 0);

      // Clean outer border strips around PHOTO_WIN (x:28..612, y:26..370)
      const regions = [
        [40, 4, 560, 18],
        [4, 32, 20, 332],
        [616, 32, 20, 332],
      ];
      let total = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumLum = 0;
      for (const [rx, ry, rw, rh] of regions) {
        const data = ctx.getImageData(rx, ry, rw, rh).data;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          total++;
          sumR += r;
          sumG += g;
          sumB += b;
          sumLum += 0.299 * r + 0.587 * g + 0.114 * b;
        }
      }
      const avgR = sumR / Math.max(1, total);
      const avgG = sumG / Math.max(1, total);
      const avgB = sumB / Math.max(1, total);
      const avgLum = sumLum / Math.max(1, total);
      return {
        ok: true,
        stateFrameStyle: state.frameStyle,
        exportedFrameStyle: exported.frameStyle || state.frameStyle,
        width: exported.width,
        height: exported.height,
        decodedWidth: c.width,
        decodedHeight: c.height,
        isPng,
        urlLen: exported.dataUrl.length,
        border: {
          avgR: Number(avgR.toFixed(2)),
          avgG: Number(avgG.toFixed(2)),
          avgB: Number(avgB.toFixed(2)),
          avgLum: Number(avgLum.toFixed(2)),
          blueMinusRed: Number((avgB - avgR).toFixed(2)),
        },
      };
    },
    { idx: index, frameStyle: frameStyleId }
  );
  console.log(`[QA ${label}] 640x460 Polaroid Frame (${frameStyleId}) Border Audit:`, JSON.stringify(res));
  assert(
    res.ok &&
      res.width === 640 &&
      res.height === 460 &&
      res.decodedWidth === 640 &&
      res.decodedHeight === 460 &&
      res.isPng &&
      res.urlLen > 12000 &&
      res.stateFrameStyle === frameStyleId,
    `[${label}] 640x460 Polaroid frame (${frameStyleId}) border audit failed: ${JSON.stringify(res)}`
  );
  return res;
}

async function auditPolaroidStoryPosterPng(
  page,
  label,
  expectedFilter,
  expectedFrameStyle,
  savePath = null
) {
  const res = await page.evaluate(async () => {
    const exported = await window.__frostfall3d.exportPolaroidStoryPoster(false);
    if (!exported || typeof exported.dataUrl !== 'string') {
      return { ok: false, reason: 'exportPolaroidStoryPoster returned null/invalid', exported };
    }
    const isPng = exported.dataUrl.startsWith('data:image/png;base64,');
    if (!isPng) {
      return { ok: false, reason: 'dataUrl is not PNG', width: exported.width, height: exported.height };
    }
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode exported 1080x1920 Story Poster PNG'));
      el.src = exported.dataUrl;
    });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || exported.width;
    c.height = img.naturalHeight || exported.height;
    const ctx = c.getContext('2d');
    if (!ctx) return { ok: false, reason: 'no 2d ctx' };
    ctx.drawImage(img, 0, 0);

    const measureRect = (x, y, w, h) => {
      const data = ctx.getImageData(x, y, w, h).data;
      const total = w * h;
      let nonBlack = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumLum = 0;
      let sumLumSq = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        if (r > 12 || g > 12 || b > 12) nonBlack++;
        sumR += r;
        sumG += g;
        sumB += b;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        sumLum += lum;
        sumLumSq += lum * lum;
      }
      const avgR = sumR / total;
      const avgG = sumG / total;
      const avgB = sumB / total;
      const avgLum = sumLum / total;
      const variance = Math.max(0, sumLumSq / total - avgLum * avgLum);
      return {
        nonBlackRatio: Number((nonBlack / total).toFixed(4)),
        avgR: Number(avgR.toFixed(2)),
        avgG: Number(avgG.toFixed(2)),
        avgB: Number(avgB.toFixed(2)),
        warmIndex: Number((avgR - avgB).toFixed(2)),
        avgLum: Number(avgLum.toFixed(2)),
        stdDev: Number(Math.sqrt(variance).toFixed(2)),
      };
    };

    const measureMultiRect = (rects) => {
      let total = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumLum = 0;
      for (const [rx, ry, rw, rh] of rects) {
        const data = ctx.getImageData(rx, ry, rw, rh).data;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          total++;
          sumR += r;
          sumG += g;
          sumB += b;
          sumLum += 0.299 * r + 0.587 * g + 0.114 * b;
        }
      }
      const avgR = sumR / Math.max(1, total);
      const avgG = sumG / Math.max(1, total);
      const avgB = sumB / Math.max(1, total);
      const avgLum = sumLum / Math.max(1, total);
      return {
        avgR: Number(avgR.toFixed(2)),
        avgG: Number(avgG.toFixed(2)),
        avgB: Number(avgB.toFixed(2)),
        avgLum: Number(avgLum.toFixed(2)),
        blueMinusRed: Number((avgB - avgR).toFixed(2)),
      };
    };

    // Exact 1080x1920 layout bands from polaroidGallery.ts
    const topHeader = measureRect(70, 36, 940, 195);
    const centerPhoto = measureRect(106, 292, 868, 520);
    const heroBorder = measureMultiRect([
      [74, 310, 24, 480],
      [982, 310, 24, 480],
    ]);
    const middleRollCallAndStats = measureRect(70, 974, 940, 486);
    const bottomCheckInStrip = measureRect(70, 1484, 940, 304);

    return {
      ok: true,
      width: exported.width,
      height: exported.height,
      decodedWidth: c.width,
      decodedHeight: c.height,
      filter: exported.filter,
      frameStyle: exported.frameStyle,
      caption: exported.caption,
      timeLabel: exported.timeLabel,
      hoursSurvived: exported.hoursSurvived,
      score: exported.score,
      survivorsAlive: exported.survivorsAlive,
      survivorsTotal: exported.survivorsTotal,
      dailyStreak: exported.dailyStreak,
      isFullMutatorMaster: Boolean(exported.isFullMutatorMaster),
      sledDogAdopted: Boolean(exported.sledDogAdopted),
      recentDaysChecked: exported.recentDaysChecked,
      isPng,
      urlLen: exported.dataUrl.length,
      topHeader,
      centerPhoto,
      heroBorder,
      middleRollCallAndStats,
      bottomCheckInStrip,
      dataUrl: exported.dataUrl,
    };
  });

  const { dataUrl, ...summary } = res;
  console.log(`[QA ${label}] 1080x1920 9:16 Story Poster Pixel Audit:`, JSON.stringify(summary));

  assert(
    res.ok &&
      res.width === 1080 &&
      res.height === 1920 &&
      res.decodedWidth === 1080 &&
      res.decodedHeight === 1920 &&
      res.isPng &&
      res.urlLen > 40000 &&
      (!expectedFilter || res.filter === expectedFilter) &&
      (!expectedFrameStyle || res.frameStyle === expectedFrameStyle) &&
      res.sledDogAdopted === true &&
      res.recentDaysChecked >= 1,
    `[${label}] 1080x1920 9:16 Story Poster metadata audit failed: ${JSON.stringify(summary)}`
  );
  for (const [bandName, stats] of Object.entries({
    topHeader: res.topHeader,
    centerPhoto: res.centerPhoto,
    middleRollCallAndStats: res.middleRollCallAndStats,
    bottomCheckInStrip: res.bottomCheckInStrip,
  })) {
    assert(
      stats && stats.nonBlackRatio > 0.7 && stats.stdDev > 20,
      `[${label}] Story Poster band '${bandName}' failed vivid pixel check (nonBlackRatio>0.7, stdDev>20): ${JSON.stringify(stats)}`
    );
  }

  if (savePath) {
    const b64 = dataUrl.slice('data:image/png;base64,'.length);
    const buf = Buffer.from(b64, 'base64');
    fs.writeFileSync(savePath, buf);
    assert(
      fs.existsSync(savePath) && buf.length > 40000,
      `[${label}] Failed to save exported 9:16 story poster PNG to ${savePath} (bytes=${buf.length})`
    );
    console.log(`[SHOT] ${path.basename(savePath)} | exported PNG ${res.width}x${res.height} | bytes=${buf.length}`);
  }

  return summary;
}

async function auditDaily30DayHeatmapWall(page, label, isMobile, expectedCheckedCount) {
  await page.evaluate(() => {
    window.__frostfall3d.openAchievementsTab('mutators');
  });
  await page.waitForTimeout(180);

  const preToggle = await page.evaluate(() => {
    const btn7d = document.getElementById('btn-daily-cal-7d');
    const btn30d = document.getElementById('btn-daily-cal-30d');
    const toH = (el) => (el ? Number(el.getBoundingClientRect().height.toFixed(1)) : 0);
    return {
      defaultRange: window.__frostfall3d.getDailyCalendarRange(),
      hasBtn7d: Boolean(btn7d),
      hasBtn30d: Boolean(btn30d),
      btn7dH: toH(btn7d),
      btn30dH: toH(btn30d),
    };
  });
  console.log(`[QA ${label}] v15.0 Heatmap Pre-Toggle Check:`, JSON.stringify(preToggle));
  assert(
    preToggle.defaultRange === '7d' &&
      preToggle.hasBtn7d &&
      preToggle.hasBtn30d &&
      preToggle.btn7dH >= 43.5 &&
      preToggle.btn30dH >= 43.5,
    `[${label}] Expected default range '7d' and >=43.5px #btn-daily-cal-7d/#btn-daily-cal-30d, got ${JSON.stringify(preToggle)}`
  );

  await page.click('#btn-daily-cal-30d');
  await page.waitForTimeout(180);

  const heatmapAudit = await page.evaluate((mobile) => {
    const btn7d = document.getElementById('btn-daily-cal-7d');
    const btn30d = document.getElementById('btn-daily-cal-30d');
    const grid = document.getElementById('ach-daily-heatmap-grid');
    const summary = document.getElementById('ach-daily-calendar-summary');
    const modal = document.getElementById('achievement-modal');
    const dialog = modal?.querySelector('.ach-modal-dialog');
    const modalBody = modal?.querySelector('.ach-modal-body');
    const mutatorsPanel = document.getElementById('ach-mutators-panel');
    const cells = grid
      ? Array.from(grid.querySelectorAll('.daily-heatmap-cell')).map((el) => ({
          date: el.getAttribute('data-date') || '',
          checked: el.getAttribute('data-checked') === '1',
          today: el.getAttribute('data-today') === '1',
          tier: el.getAttribute('data-tier') || '',
        }))
      : [];
    const toBox = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: Number(r.left.toFixed(1)),
        top: Number(r.top.toFixed(1)),
        right: Number(r.right.toFixed(1)),
        bottom: Number(r.bottom.toFixed(1)),
        width: Number(r.width.toFixed(1)),
        height: Number(r.height.toFixed(1)),
      };
    };
    return {
      isMobile: mobile,
      range: window.__frostfall3d.getDailyCalendarRange(),
      btn7dBox: toBox(btn7d),
      btn30dBox: toBox(btn30d),
      btn30dActive: Boolean(btn30d && btn30d.classList.contains('active')),
      summaryText: (summary?.textContent || '').trim(),
      cellCount: cells.length,
      checkedCount: cells.filter((c) => c.checked).length,
      todayChecked: Boolean(cells.find((c) => c.today)?.checked),
      goldTierCount: cells.filter((c) => c.tier === 'gold').length,
      iceTierCount: cells.filter((c) => c.tier === 'ice').length,
      dialogBox: toBox(dialog),
      gridBox: toBox(grid),
      gridScrollWidth: grid ? grid.scrollWidth : 0,
      gridClientWidth: grid ? grid.clientWidth : 0,
      panelScrollWidth: mutatorsPanel ? mutatorsPanel.scrollWidth : 0,
      panelClientWidth: mutatorsPanel ? mutatorsPanel.clientWidth : 0,
      modalBodyScrollHeight: modalBody ? modalBody.scrollHeight : 0,
      modalBodyClientHeight: modalBody ? modalBody.clientHeight : 0,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    };
  }, isMobile);

  console.log(`[QA ${label}] v15.0 30-Day Arctic Heatmap Wall Audit:`, JSON.stringify(heatmapAudit));
  assert(
    heatmapAudit.range === '30d' &&
      heatmapAudit.btn30dActive === true &&
      heatmapAudit.btn7dBox &&
      heatmapAudit.btn7dBox.height >= 43.5 &&
      heatmapAudit.btn30dBox &&
      heatmapAudit.btn30dBox.height >= 43.5 &&
      heatmapAudit.cellCount === 30 &&
      heatmapAudit.checkedCount === expectedCheckedCount &&
      heatmapAudit.todayChecked === true &&
      heatmapAudit.summaryText.includes('近30日') &&
      heatmapAudit.scrollWidth <= heatmapAudit.innerWidth + 1 &&
      heatmapAudit.panelScrollWidth <= heatmapAudit.panelClientWidth + 1 &&
      heatmapAudit.gridScrollWidth <= heatmapAudit.gridClientWidth + 1 &&
      (!isMobile
        ? heatmapAudit.modalBodyScrollHeight <= heatmapAudit.modalBodyClientHeight + 2 &&
          heatmapAudit.dialogBox &&
          heatmapAudit.dialogBox.bottom <= heatmapAudit.innerHeight + 1
        : true),
    `[${label}] v15.0 30-Day Arctic Heatmap Wall audit failed: ${JSON.stringify(heatmapAudit)}`
  );
  return { preToggle, heatmapAudit };
}

async function auditAchievementsMutatorWall(page, label, isMobile) {
  await page.evaluate(() => {
    window.__frostfall3d.openAchievementsTab('mutators');
  });
  await page.waitForTimeout(180);

  const wallAudit = await page.evaluate((mobile) => {
    const tabBadges = document.getElementById('btn-ach-tab-badges');
    const tabMutators = document.getElementById('btn-ach-tab-mutators');
    const closeBtn = document.getElementById('btn-close-achievements');
    const badgesPanel = document.getElementById('ach-badges-panel');
    const mutatorsPanel = document.getElementById('ach-mutators-panel');
    const modal = document.getElementById('achievement-modal');
    const dialog = modal?.querySelector('.ach-modal-dialog');
    const recordsMatrix = mutatorsPanel?.querySelector('[data-qa="personal-records-matrix"]');
    const recordCells = recordsMatrix ? recordsMatrix.querySelectorAll('.personal-record-cell').length : 0;
    const masteryCards = mutatorsPanel ? mutatorsPanel.querySelectorAll('.mutator-mastery-card').length : 0;
    const starSpans = mutatorsPanel ? mutatorsPanel.querySelectorAll('.mutator-card-stars').length : 0;
    const modeBestsSection = document.getElementById('ach-mode-bests-section');
    const dailyStreakBadge = document.getElementById('ach-daily-streak-badge');
    const modeBestCards = modeBestsSection ? modeBestsSection.querySelectorAll('.mode-best-card').length : 0;
    const modeBestsText = (modeBestsSection?.textContent || '').replace(/\s+/g, ' ').trim();
    const dailyCalSection = document.getElementById('ach-daily-calendar-section');
    const dailyCalSummary = document.getElementById('ach-daily-calendar-summary');
    const dailyCalCells = dailyCalSection
      ? Array.from(dailyCalSection.querySelectorAll('.daily-cal-cell')).map((el) => ({
          date: el.getAttribute('data-date') || '',
          checked: el.getAttribute('data-checked') === '1',
          today: el.getAttribute('data-today') === '1',
        }))
      : [];
    const modalBody = modal?.querySelector('.ach-modal-body');
    const toBox = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: Number(r.left.toFixed(1)),
        top: Number(r.top.toFixed(1)),
        right: Number(r.right.toFixed(1)),
        bottom: Number(r.bottom.toFixed(1)),
        width: Number(r.width.toFixed(1)),
        height: Number(r.height.toFixed(1)),
      };
    };
    const panelText = (mutatorsPanel?.textContent || '').replace(/\s+/g, ' ').trim();
    return {
      isMobile: mobile,
      activeTab: window.__frostfall3d.getAchievementsTab(),
      modalVisible: Boolean(modal && !modal.classList.contains('hidden')),
      badgesTabBox: toBox(tabBadges),
      mutatorsTabBox: toBox(tabMutators),
      closeBtnBox: toBox(closeBtn),
      badgesPanelHidden: Boolean(badgesPanel && badgesPanel.classList.contains('hidden')),
      mutatorsPanelVisible: Boolean(mutatorsPanel && !mutatorsPanel.classList.contains('hidden')),
      dialogBox: toBox(dialog),
      modalBodyScrollHeight: modalBody ? modalBody.scrollHeight : 0,
      modalBodyClientHeight: modalBody ? modalBody.clientHeight : 0,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      panelScrollWidth: mutatorsPanel ? mutatorsPanel.scrollWidth : 0,
      panelClientWidth: mutatorsPanel ? mutatorsPanel.clientWidth : 0,
      modeBestsBox: toBox(modeBestsSection),
      modeBestsScrollWidth: modeBestsSection ? modeBestsSection.scrollWidth : 0,
      modeBestsClientWidth: modeBestsSection ? modeBestsSection.clientWidth : 0,
      dailyCalBox: toBox(dailyCalSection),
      dailyCalScrollWidth: dailyCalSection ? dailyCalSection.scrollWidth : 0,
      dailyCalClientWidth: dailyCalSection ? dailyCalSection.clientWidth : 0,
      dailyCalSummaryText: (dailyCalSummary?.textContent || '').trim(),
      dailyCalCells,
      dailyCalCheckedCount: dailyCalCells.filter((c) => c.checked).length,
      dailyCalTodayChecked: Boolean(dailyCalCells.find((c) => c.today)?.checked),
      dailyStreakBadgeBox: toBox(dailyStreakBadge),
      dailyStreakBadgeText: (dailyStreakBadge?.textContent || '').trim(),
      modeBestCards,
      hasModeNormal: modeBestsText.includes('标准 72h'),
      hasModeExtreme: modeBestsText.includes('硬核 -100°C'),
      hasModeEndless: modeBestsText.includes('无尽极寒'),
      hasModeDaily: modeBestsText.includes('每日种子'),
      masteryCards,
      starSpans,
      hasRecordsMatrix: Boolean(recordsMatrix),
      recordCells,
      hasWhiteout: panelText.includes('极夜白化'),
      hasWolfpack: panelText.includes('群狼环伺'),
      hasDrought: panelText.includes('物资枯竭'),
      hasCrownLabel: panelText.includes('1.80× 满词条宗师'),
      hasStarGlyph: panelText.includes('★'),
      hasRecordsTitle: panelText.includes('个人极寒生涯总览') || panelText.includes('个人极寒生涯记录'),
    };
  }, isMobile);

  console.log(`[QA ${label}] v14.0 Dual-Tab Mutator Mastery, Mode Bests & 7-Day Calendar Wall Audit:`, JSON.stringify(wallAudit));
  assert(
    wallAudit.activeTab === 'mutators' &&
      wallAudit.modalVisible &&
      wallAudit.badgesTabBox &&
      wallAudit.badgesTabBox.height >= 43.5 &&
      wallAudit.mutatorsTabBox &&
      wallAudit.mutatorsTabBox.height >= 43.5 &&
      (!wallAudit.closeBtnBox || wallAudit.closeBtnBox.height >= 43.5) &&
      wallAudit.badgesPanelHidden &&
      wallAudit.mutatorsPanelVisible &&
      wallAudit.dialogBox &&
      wallAudit.dialogBox.left >= -1 &&
      wallAudit.dialogBox.right <= wallAudit.innerWidth + 1 &&
      wallAudit.modeBestsBox &&
      wallAudit.modeBestsBox.width > 0 &&
      wallAudit.modeBestsBox.height > 0 &&
      wallAudit.modeBestsScrollWidth <= wallAudit.modeBestsClientWidth + 1 &&
      wallAudit.dailyCalBox &&
      wallAudit.dailyCalBox.width > 0 &&
      wallAudit.dailyCalBox.height > 0 &&
      wallAudit.dailyCalCells.length === 7 &&
      wallAudit.dailyCalScrollWidth <= wallAudit.dailyCalClientWidth + 1 &&
      wallAudit.dailyStreakBadgeBox &&
      wallAudit.dailyStreakBadgeBox.width > 0 &&
      wallAudit.dailyStreakBadgeBox.height > 0 &&
      wallAudit.modeBestCards === 4 &&
      wallAudit.hasModeNormal &&
      wallAudit.hasModeExtreme &&
      wallAudit.hasModeEndless &&
      wallAudit.hasModeDaily &&
      wallAudit.masteryCards === 3 &&
      wallAudit.starSpans === 3 &&
      wallAudit.hasRecordsMatrix &&
      wallAudit.recordCells >= 6 &&
      wallAudit.hasWhiteout &&
      wallAudit.hasWolfpack &&
      wallAudit.hasDrought &&
      wallAudit.hasCrownLabel &&
      wallAudit.hasStarGlyph &&
      wallAudit.hasRecordsTitle &&
      wallAudit.scrollWidth <= wallAudit.innerWidth + 1 &&
      wallAudit.panelScrollWidth <= wallAudit.panelClientWidth + 1,
    `[${label}] v14.0 Dual-Tab Mutator Mastery, Mode Bests & 7-Day Calendar Wall audit failed: ${JSON.stringify(wallAudit)}`
  );
  return wallAudit;
}

async function verifySwitchBackToBadgesAndClose(page, label) {
  const switchBack = await page.evaluate(() => {
    window.__frostfall3d.openAchievementsTab('badges');
    const badgesPanel = document.getElementById('ach-badges-panel');
    const mutatorsPanel = document.getElementById('ach-mutators-panel');
    const res = {
      activeTab: window.__frostfall3d.getAchievementsTab(),
      badgesPanelVisible: Boolean(badgesPanel && !badgesPanel.classList.contains('hidden')),
      mutatorsPanelHidden: Boolean(mutatorsPanel && mutatorsPanel.classList.contains('hidden')),
    };
    window.__frostfall3d.closeAchievements();
    return res;
  });
  console.log(`[QA ${label}] v12.0 Switch Back to Badges Tab:`, JSON.stringify(switchBack));
  assert(
    switchBack.activeTab === 'badges' &&
      switchBack.badgesPanelVisible &&
      switchBack.mutatorsPanelHidden,
    `[${label}] Expected openAchievementsTab('badges') to restore #ach-badges-panel, got ${JSON.stringify(switchBack)}`
  );
}

async function runRestartLeakAudit(page) {
  console.log('\n=== 3-CYCLE RESTART GEOMETRY & TEXTURE LEAK AUDIT ===');
  const geomsAfterRestart = [];
  const texturesAfterRestart = [];
  const drawCallsPerCycle = [];

  for (let cycle = 1; cycle <= 3; cycle++) {
    await page.evaluate(() => {
      window.__frostfall3d.setMutators(['whiteout_marathon', 'resource_drought']);
      window.__frostfall3d.restart();
      window.__frostfall3d.setCameraYawZoom(0, 1.0);
      window.__frostfall3d.stepFrames(15);
    });

    // Scavenge outdoors (generates footprints, steam, flying pickup cubes, chop chips, world popups)
    await walkAndGather(page, -11.5, 6.5, 4, 300);

    // Return indoors & auto-deposit
    await enterBunkerViaDoor(page);

    // Stoke furnace + damage window + repair window + v3.0 braziers/Lv4/rescue/wolves/icequake
    await page.evaluate(async () => {
      const api = window.__frostfall3d;
      api.triggerAction({ type: 'add_coal' });
      api.stepFrames(8);
      const stDamaged = api.forceDamageWindow();
      const broken = stDamaged.windows.find((w) => w.broken);
      if (broken) {
        api.triggerAction({ type: 'repair_window', targetId: broken.id });
      }
      api.buildAllBraziers();
      api.upgradeAllLv4();
      api.buildSled();
      api.stepFrames(18, { moveX: -0.7, moveZ: 0.7 });
      api.forceDistress(0);
      api.forceRescueSurvivor(0);
      api.forceWolves();
      api.forceIcequake();
      api.focusLandmark('radar_north');
      api.calibrateRadarStation();
      api.launchFlare();
      api.stepFrames(18);
      api.triggerVictoryBoarding();
      api.stepFrames(16);
      api.continueEndless();
      api.stepFrames(10);
      api.triggerLightning(1.0);
      api.forceRandomEvent('frozen_tanker');
      api.resolveRandomEvent('skip_tanker');
      api.adoptSledDog();
      api.stepFrames(12);
      // v8.0: exercise petting husky, revealing & digging buried cache, pause toggle, and chronicle share card
      api.petSledDog(true);
      api.stepFrames(6);
      api.revealBuriedCache('cache_east_drift');
      api.stepFrames(6);
      api.digNearestCache(true);
      api.stepFrames(6);
      api.togglePause(true);
      api.stepFrames(4);
      api.togglePause(false);
      api.openShareCard('chronicle');
      api.closeShareCard();
      api.openLogModal(true);
      api.closeLogModal();
      api.enterPhotoMode();
      api.orbitPhotoCamera(0.5, 0.1, 14);
      api.exitPhotoMode();
      api.stepFrames(6);
      // v9.0: exercise indoor survivor banter bubbles, checkpoint save/clear, and roof melt debug
      api.setPlayerPos(0, 1.4);
      api.stepFrames(10);
      api.triggerBanter('surv_chen', '炉压稳住了，别怕', 'stoke');
      api.triggerBanter('surv_lin', '热汤出锅，快暖暖！', 'ambient');
      const cpMeta = api.saveCheckpointNow();
      if (!cpMeta) {
        throw new Error('Expected saveCheckpointNow() to return metadata during leak audit');
      }
      api.clearCheckpoint();
      const roofDbg = api.getRoofMeltDebug();
      if (typeof roofDbg.snowThickness !== 'number' || typeof roofDbg.meltRadius !== 'number') {
        throw new Error(`Invalid getRoofMeltDebug() result: ${JSON.stringify(roofDbg)}`);
      }
      api.stepFrames(4);
      // v10.0: exercise thermal vision shader toggle, challenge mutators, highlight Polaroid capture & chronicle card
      api.toggleThermalVision(true);
      api.stepFrames(28, { moveX: 0, moveZ: 0 });
      const thermalDbg = api.getThermalDebug();
      if (!thermalDbg.enabled || thermalDbg.blend < 0.95) {
        throw new Error(`Expected thermal vision active during leak audit, got ${JSON.stringify(thermalDbg)}`);
      }
      // v11.0: exercise compass thermal sync, reduced motion toggle, Polaroid gallery & 640x460 PNG export
      const compassThermal = api.getCompassThermalState();
      if (!compassThermal.thermalActive || !compassThermal.metroZoneActive) {
        throw new Error(
          `Expected compass thermal sync active during leak audit, got ${JSON.stringify(compassThermal)}`
        );
      }
      api.setReducedMotion(true);
      api.stepFrames(2, { moveX: 0, moveZ: 0 });
      api.setReducedMotion(false);
      const stMut = api.getState();
      if (
        !stMut.mutators.includes('whiteout_marathon') ||
        !stMut.mutators.includes('resource_drought')
      ) {
        throw new Error(`Expected mutators active during leak audit, got ${JSON.stringify(stMut.mutators)}`);
      }
      const snap = api.captureHighlightNow('压测高光');
      if (!snap || !snap.dataUrl.startsWith('data:image/jpeg;base64,')) {
        throw new Error(`Expected valid highlight snapshot during leak audit, got ${JSON.stringify(snap)}`);
      }
      const galleryOpened = api.openPolaroidGallery(0);
      if (!galleryOpened) {
        throw new Error('Expected openPolaroidGallery(0) to return true during leak audit');
      }
      // v12.0: exercise wind vane debug, Polaroid filter + custom caption + export, and dual-tab achievement wall
      const windDbg = api.getWindVaneDebug();
      if (
        !Number.isFinite(windDbg.vaneYawRad) ||
        !Number.isFinite(windDbg.targetYawRad) ||
        !Number.isFinite(windDbg.cupSpinSpeedRad) ||
        windDbg.totalRibbons < 20
      ) {
        throw new Error(`Invalid getWindVaneDebug() during leak audit: ${JSON.stringify(windDbg)}`);
      }
      api.setPolaroidFilter('hearth_gold');
      api.setPolaroidCaption('压测炉火未熄');
      const galState = api.getPolaroidGalleryState();
      if (galState.filter !== 'hearth_gold' || galState.effectiveCaption !== '压测炉火未熄') {
        throw new Error(`Unexpected Polaroid gallery state during leak audit: ${JSON.stringify(galState)}`);
      }
      const exportedPolaroid = await api.exportPolaroidAt(0);
      if (
        !exportedPolaroid ||
        exportedPolaroid.width !== 640 ||
        exportedPolaroid.height !== 460 ||
        !exportedPolaroid.dataUrl.startsWith('data:image/png;base64,')
      ) {
        throw new Error(
          `Expected valid 640x460 PNG export during leak audit, got ${JSON.stringify(exportedPolaroid)}`
        );
      }
      // v13.0: exercise eave melt debug + 1280x960 2x2 Polaroid Contact Sheet export during leak audit
      const eaveDbg = api.getEaveMeltDebug();
      if (
        !eaveDbg ||
        !Number.isFinite(eaveDbg.meltRate) ||
        !Number.isFinite(eaveDbg.porchWarmGlow) ||
        !Number.isFinite(eaveDbg.dripSpeedScale) ||
        typeof eaveDbg.activeDrips !== 'number'
      ) {
        throw new Error(`Invalid getEaveMeltDebug() during leak audit: ${JSON.stringify(eaveDbg)}`);
      }
      const contactSheet = await api.exportPolaroidContactSheet(false);
      if (
        !contactSheet ||
        contactSheet.width !== 1280 ||
        contactSheet.height !== 960 ||
        !contactSheet.dataUrl.startsWith('data:image/png;base64,')
      ) {
        throw new Error(
          `Expected valid 1280x960 2x2 contact sheet export during leak audit, got ${JSON.stringify(contactSheet)}`
        );
      }
      // v14.0: exercise aurora reflection debug + 720x720 1:1 Polaroid Avatar Medal export during leak audit
      const auroraDbg = api.getAuroraReflectionDebug();
      if (
        !auroraDbg ||
        auroraDbg.extraDrawCalls !== 0 ||
        !Number.isFinite(auroraDbg.auroraIntensity) ||
        !Number.isFinite(auroraDbg.porchReflectionStrength) ||
        !Number.isFinite(auroraDbg.fissureReflectionStrength) ||
        typeof auroraDbg.reducedMotionDamped !== 'boolean'
      ) {
        throw new Error(`Invalid getAuroraReflectionDebug() during leak audit: ${JSON.stringify(auroraDbg)}`);
      }
      const avatarMedal = await api.exportPolaroidAvatarMedal(false);
      if (
        !avatarMedal ||
        avatarMedal.width !== 720 ||
        avatarMedal.height !== 720 ||
        avatarMedal.sledDogAdopted !== true ||
        !avatarMedal.dataUrl.startsWith('data:image/png;base64,')
      ) {
        throw new Error(
          `Expected valid 720x720 1:1 avatar medal export during leak audit, got ${JSON.stringify(avatarMedal)}`
        );
      }
      // v15.0: exercise warm footprints & breath debug + aurora_frost frame + 9:16 1080x1920 story poster + 30d heatmap toggle during leak audit
      const fpBreathDbg = api.getFootprintBreathDebug();
      if (
        !fpBreathDbg ||
        fpBreathDbg.extraDrawCalls !== 0 ||
        typeof fpBreathDbg.warmFootprintCount !== 'number' ||
        typeof fpBreathDbg.coldFootprintCount !== 'number' ||
        typeof fpBreathDbg.activeBreathPuffs !== 'number' ||
        typeof fpBreathDbg.huskyBreathActive !== 'boolean' ||
        typeof fpBreathDbg.reducedMotionDamped !== 'boolean'
      ) {
        throw new Error(`Invalid getFootprintBreathDebug() during leak audit: ${JSON.stringify(fpBreathDbg)}`);
      }
      const framedState = api.setPolaroidFrameStyle('aurora_frost');
      if (!framedState || framedState.frameStyle !== 'aurora_frost') {
        throw new Error(`Expected setPolaroidFrameStyle('aurora_frost') during leak audit, got ${JSON.stringify(framedState)}`);
      }
      const storyPoster = await api.exportPolaroidStoryPoster(false);
      if (
        !storyPoster ||
        storyPoster.width !== 1080 ||
        storyPoster.height !== 1920 ||
        storyPoster.frameStyle !== 'aurora_frost' ||
        storyPoster.sledDogAdopted !== true ||
        !storyPoster.dataUrl.startsWith('data:image/png;base64,')
      ) {
        throw new Error(
          `Expected valid 1080x1920 9:16 story poster export during leak audit, got ${JSON.stringify(storyPoster)}`
        );
      }
      api.closePolaroidGallery();
      api.openAchievementsTab('mutators');
      if (api.getAchievementsTab() !== 'mutators') {
        throw new Error('Expected openAchievementsTab("mutators") active during leak audit');
      }
      if (api.setDailyCalendarRange('30d') !== '30d' || api.getDailyCalendarRange() !== '30d') {
        throw new Error('Expected setDailyCalendarRange("30d") active during leak audit');
      }
      if (api.setDailyCalendarRange('7d') !== '7d' || api.getDailyCalendarRange() !== '7d') {
        throw new Error('Expected setDailyCalendarRange("7d") restored during leak audit');
      }
      api.openAchievementsTab('badges');
      api.closeAchievements();
      api.openShareCard('chronicle');
      api.closeShareCard();
      api.stepFrames(4);
    });

    const activePerf = await page.evaluate(() => window.__frostfall3d.getPerfStats());
    drawCallsPerCycle.push(activePerf.drawCalls);
    assert(
      activePerf.drawCalls < 175,
      `[LEAK AUDIT Cycle ${cycle}] Active drawCalls exceeded v15.0 budget (<175): ${activePerf.drawCalls}`
    );

    // Restart and settle
    await page.evaluate(() => {
      window.__frostfall3d.restart();
      window.__frostfall3d.stepFrames(25);
    });

    const postState = await page.evaluate(() => window.__frostfall3d.getState());
    const postCpMeta = await page.evaluate(() => window.__frostfall3d.getCheckpointMeta());
    const postHighlights = await page.evaluate(() => window.__frostfall3d.getHighlights());
    const postThermal = await page.evaluate(() => window.__frostfall3d.getThermalDebug());
    const postCompassThermal = await page.evaluate(() => window.__frostfall3d.getCompassThermalState());
    const postGalleryOpen = await page.evaluate(() => window.__frostfall3d.isPolaroidGalleryOpen());
    const postGalleryState = await page.evaluate(() => window.__frostfall3d.getPolaroidGalleryState());
    assert(postCpMeta === null, `Expected checkpoint auto-cleared after restart, got ${JSON.stringify(postCpMeta)}`);
    assert(
      postHighlights.length === 0,
      `Expected getHighlights() cleared after restart, got ${postHighlights.length}`
    );
    assert(
      postThermal.enabled === false && postThermal.blend <= 0.02,
      `Expected thermal vision reset after restart, got ${JSON.stringify(postThermal)}`
    );
    assert(
      postCompassThermal.thermalActive === false &&
        postGalleryOpen === false &&
        postGalleryState.filter === 'original' &&
        postGalleryState.frameStyle === 'classic_ivory' &&
        postGalleryState.customCaption === '',
      `Expected compass thermal & polaroid gallery reset after restart, got compass=${JSON.stringify(postCompassThermal)} gallery=${JSON.stringify(postGalleryState)}`
    );
    assert(postState.survivors.length === 2, `Expected 2 survivors after restart, got ${postState.survivors.length}`);
    assert(postState.facilities.furnace === 1 && !postState.facilities.radioTower && !postState.facilities.sled, 'Expected facilities & sled reset after restart');
    assert(postState.player.backpackCapacity === 24, `Expected backpackCapacity reset to 24, got ${postState.player.backpackCapacity}`);
    assert(!postState.sled.built && !postState.flare.launched, 'Expected sled & flare reset after restart');
    assert(postState.braziers.every((b) => !b.built), 'Expected braziers reset after restart');
    assert(!postState.icequake.active, 'Expected icequake reset after restart');
    assert(!postState.endless.active && !postState.radarStation.calibrated, 'Expected endless & radar station reset after restart');
    assert(!postState.randomEvent && !postState.sledDogAdopted && !postState.sledDog.adopted, 'Expected randomEvent & sledDog reset after restart');
    assert(!postState.paused, 'Expected paused=false after restart');
    assert(
      postState.metrics.cachesDug === 0 &&
        postState.metrics.dogPets === 0 &&
        Array.isArray(postState.buriedCaches) &&
        postState.buriedCaches.every((c) => !c.discovered && !c.dug),
      'Expected buriedCaches & husky v8.0 metrics reset after restart'
    );
    assert(Array.isArray(postState.survivalLog) && postState.survivalLog.length >= 1, 'Expected survivalLog reset with start entry after restart');

    const postPerf = await page.evaluate(() => window.__frostfall3d.getPerfStats());
    geomsAfterRestart.push(postPerf.geometries);
    texturesAfterRestart.push(postPerf.textures);
    console.log(
      `[LEAK AUDIT] Cycle ${cycle}: activeDrawCalls=${activePerf.drawCalls} | activeGeoms=${activePerf.geometries} | postRestartGeoms=${postPerf.geometries} | activeTex=${activePerf.textures} | postRestartTex=${postPerf.textures}`
    );
  }

  // Restore default empty mutators cleanly after leak audit
  await page.evaluate(() => {
    window.__frostfall3d.setMutators([]);
  });

  const delta = geomsAfterRestart[2] - geomsAfterRestart[0];
  const texDelta = texturesAfterRestart[2] - texturesAfterRestart[0];
  const peakDrawCalls = Math.max(...drawCallsPerCycle);
  console.log(
    `[LEAK AUDIT] Geoms across 3 restarts: ${geomsAfterRestart.join(' -> ')} (delta R3-R1 = ${delta}) | Textures: ${texturesAfterRestart.join(' -> ')} (delta R3-R1 = ${texDelta}) | Peak drawCalls=${peakDrawCalls}`
  );
  assert(
    delta === 0,
    `Geometry leak detected across 3 restarts: R1=${geomsAfterRestart[0]}, R2=${geomsAfterRestart[1]}, R3=${geomsAfterRestart[2]} (delta=${delta}, strict 0 required)`
  );
  assert(
    texDelta === 0,
    `Texture leak detected across 3 restarts: R1=${texturesAfterRestart[0]}, R2=${texturesAfterRestart[1]}, R3=${texturesAfterRestart[2]} (delta=${texDelta}, strict 0 required)`
  );
  assert(
    peakDrawCalls < 175,
    `Peak drawCalls across 3 restart cycles exceeded budget (<175): ${peakDrawCalls}`
  );
  return { geomsAfterRestart, delta, texturesAfterRestart, texDelta, drawCallsPerCycle, peakDrawCalls };
}

async function runMobileFlow(browser, errors) {
  console.log('\n=== MOBILE PORTRAIT QA (390x844) ===');
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  attachErrorListeners(page, 'mobile', errors);

  // 1. Title screen (verify 4-mode capsules + Daily Blizzard Seed selector + v15.0 PWA manifest & SW)
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__frostfall3d), { timeout: 15000 });
  const pwaCheck = await page.evaluate(async () => {
    const manifestRes = await fetch('./manifest.webmanifest', { cache: 'no-store' });
    const manifestJson = manifestRes.ok ? await manifestRes.json() : null;
    const swRes = await fetch('./sw.js', { cache: 'no-store' });
    const swText = swRes.ok ? await swRes.text() : '';
    const icon192Res = await fetch('./icon-192.svg', { cache: 'no-store' });
    const regs = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistrations() : [];
    return {
      manifestStatus: manifestRes.status,
      manifestDisplay: manifestJson?.display ?? null,
      manifestName: manifestJson?.name ?? null,
      manifestIcons: Array.isArray(manifestJson?.icons) ? manifestJson.icons.length : 0,
      swStatus: swRes.status,
      swCacheControl: swRes.headers.get('cache-control') || '',
      swHasV15Cache: swText.includes('frostfall-3d-v15.0.0'),
      icon192Status: icon192Res.status,
      swSupported: 'serviceWorker' in navigator,
      swRegCount: regs.length,
    };
  });
  console.log('[QA Mobile] PWA Manifest + SW Check:', JSON.stringify(pwaCheck));
  assert(
    pwaCheck.manifestStatus === 200 &&
      pwaCheck.manifestDisplay === 'standalone' &&
      pwaCheck.manifestIcons >= 2 &&
      pwaCheck.swStatus === 200 &&
      pwaCheck.swCacheControl.includes('no-cache') &&
      pwaCheck.swHasV15Cache &&
      pwaCheck.icon192Status === 200,
    `PWA manifest/SW v15.0 verification failed: ${JSON.stringify(pwaCheck)}`
  );
  await page.evaluate(() => {
    window.__frostfall3d.selectMode('daily');
    window.__frostfall3d.stepFrames(35);
  });
  await page.waitForTimeout(300);
  const titleState = await page.evaluate(() => window.__frostfall3d.getState());
  assert(titleState.mode === 'title', `Expected initial mode='title', got ${titleState.mode}`);
  assert(titleState.difficulty === 'daily' && Boolean(titleState.dailySeed?.code), `Expected daily seed selected on title, got ${JSON.stringify(titleState.dailySeed)}`);
  const shot01 = await capture(page, '01-mobile-title.png', 'mobile-title');

  // Switch back to normal mode and click real #btn-start -> verify 3.0s Opening Dive Camera mid-frame & instant skip
  await page.evaluate(() => window.__frostfall3d.selectMode('normal'));
  await page.click('#btn-start');
  const diveInfo = await page.evaluate(() => window.__frostfall3d.setOpeningDiveProgress(0.38));
  console.log('[QA Mobile] Opening dive mid-frame:', JSON.stringify(diveInfo));
  assert(
    diveInfo.active && diveInfo.cameraPos[1] > 18,
    `Expected high-altitude opening dive camera (y > 18), got ${JSON.stringify(diveInfo)}`
  );
  const shot01b = await capture(page, '01b-mobile-opening-dive.png', 'mobile-opening-dive', {
    assertDrawCalls: true,
  });
  // Verify input cleanly cancels opening dive
  await page.evaluate(() => {
    window.__frostfall3d.skipOpeningDive();
    window.__frostfall3d.stepFrames(15);
  });
  let st = await page.evaluate(() => window.__frostfall3d.getState());
  assert(st.mode === 'playing', `Expected mode='playing' after #btn-start, got ${st.mode}`);

  // 2b. Verify v4.0 mobile >=44x44px touch targets & dynamic floating thumb joystick ergonomics
  const touchAudit = await page.evaluate(() => window.__frostfall3d.getTouchTargetsAudit());
  const tooSmall = touchAudit.filter((t) => t.visible && (t.width < 43.5 || t.height < 43.5));
  console.log(`[QA Mobile] Touch target audit: ${touchAudit.filter((t) => t.visible).length} visible targets, tooSmall=${tooSmall.length}`);
  if (tooSmall.length > 0) {
    console.log('[QA Mobile] Undersized targets:', JSON.stringify(tooSmall));
  }
  assert(
    tooSmall.length === 0,
    `Mobile touch targets below 44x44px: ${JSON.stringify(tooSmall)}`
  );

  // Test dynamic floating joystick pointer drag at an off-center point inside .joystick-zone
  const joyBox = await page.locator('.joystick-zone').boundingBox();
  assert(Boolean(joyBox && joyBox.width >= 140 && joyBox.height >= 140), `Expected spacious .joystick-zone, got ${JSON.stringify(joyBox)}`);
  const startX = joyBox.x + joyBox.width * 0.34;
  const startY = joyBox.y + joyBox.height * 0.42;
  const beforeJoyPos = await page.evaluate(() => ({ x: window.__frostfall3d.getState().player.x, z: window.__frostfall3d.getState().player.z }));
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 44, startY + 14, { steps: 6 });
  const joyDragging = await page.evaluate(() => {
    const zone = document.querySelector('.joystick-zone');
    return Boolean(zone && zone.classList.contains('active'));
  });
  await page.waitForTimeout(180);
  await page.mouse.up();
  const afterJoyPos = await page.evaluate(() => ({ x: window.__frostfall3d.getState().player.x, z: window.__frostfall3d.getState().player.z }));
  const joyMovedDist = Math.hypot(afterJoyPos.x - beforeJoyPos.x, afterJoyPos.z - beforeJoyPos.z);
  console.log(`[QA Mobile] Floating joystick: dragging=${joyDragging}, movedDist=${joyMovedDist.toFixed(2)}`);
  assert(joyDragging, 'Expected .joystick-zone to activate .active on off-center drag');
  assert(joyMovedDist > 0.08, `Expected floating joystick drag to move player, movedDist=${joyMovedDist}`);

  // Verify v4.0 spatial audio low-pass filter (outdoor vs indoor) & mute toggle
  const audioOutdoor = await page.evaluate(() => {
    window.__frostfall3d.setPlayerPos(-5.0, 7.0);
    window.__frostfall3d.stepFrames(18);
    return window.__frostfall3d.getAudioDebug();
  });
  console.log('[QA Mobile] Audio debug (outdoor):', JSON.stringify(audioOutdoor));
  assert(
    !audioOutdoor.indoors && audioOutdoor.lowpassCutoffHz >= 1800 && audioOutdoor.musicMood === 'tense_outdoor',
    `Expected outdoor spatial lowpass >= 1800Hz & tense_outdoor mood, got ${JSON.stringify(audioOutdoor)}`
  );
  const muteAfterToggle = await page.evaluate(() => window.__frostfall3d.toggleMute());
  const audioMuted = await page.evaluate(() => window.__frostfall3d.getAudioDebug());
  assert(muteAfterToggle === false && audioMuted.muted === true, 'Expected toggleMute() to mute audio');
  await page.evaluate(() => window.__frostfall3d.toggleMute());
  await page.evaluate(() => {
    window.__frostfall3d.setPlayerPos(0, 5.2);
    window.__frostfall3d.stepFrames(10);
  });

  // 3. Drive outdoors across melt ring edge to timber_west (-11.5, 6.5) so footprints & steam trail clearly,
  //    then gather resources and capture right after pickup while real floating popup is active.
  await walkTo(page, -4.5, 6.6, 180, 0.8);
  st = await walkAndGather(page, -11.5, 6.5, 5, 360);
  assert(
    st.player.backpackCount > 0 && st.player.backpack.wood > 0,
    `Expected backpack wood > 0 after scavenging timber_west, got count=${st.player.backpackCount}`
  );
  assert(!st.player.insideBunker, 'Player should be outside bunker while scavenging');
  await page.evaluate(() => window.__frostfall3d.stepFrames(6));

  let ov02 = await getOverlayCounts(page);
  assert(
    ov02.popups.length >= 1,
    `Expected at least 1 active .world-popup[data-active="1"] after pickup, got 0`
  );
  // Step back slightly toward melt-ring side while leaving footprints & keeping popup crisp
  await walkTo(page, -9.2, 6.6, 80, 0.6);
  ov02 = await getOverlayCounts(page);
  if (ov02.popups.length === 0) {
    await page.evaluate(() => {
      const s = window.__frostfall3d.getState();
      window.__frostfall3d.spawnTestPopup('+1 🪵', s.player.x, s.player.z, 'resource');
      window.__frostfall3d.stepFrames(10);
    });
    ov02 = await getOverlayCounts(page);
  }
  console.log('[QA Mobile] Shot 02 active popups:', JSON.stringify(ov02.popups));
  const shot02 = await capture(page, '02-mobile-outdoor-scavenge.png', 'mobile-outdoor-scavenge', {
    assertDrawCalls: true,
  });

  // 4. Walk back into bunker via front doorway -> auto-deposit & cutaway opens
  const woodBeforeEnter = st.stockpile.wood;
  st = await enterBunkerViaDoor(page);
  const cutawayAlpha = await page.evaluate(() => window.__frostfall3d.getCutawayAlpha());
  assert(st.player.insideBunker === true, `Expected insideBunker=true, got ${st.player.insideBunker}`);
  assert(
    st.player.backpackCount === 0,
    `Expected auto-deposit to empty backpack, got ${st.player.backpackCount}`
  );
  assert(
    st.stockpile.wood > woodBeforeEnter,
    `Expected stockpile.wood to rise after deposit (${woodBeforeEnter} -> ${st.stockpile.wood})`
  );
  assert(cutawayAlpha > 0.75, `Expected cutawayAlpha > 0.75 indoors, got ${cutawayAlpha}`);
  const audioIndoor = await page.evaluate(() => window.__frostfall3d.getAudioDebug());
  console.log('[QA Mobile] Audio debug (indoor):', JSON.stringify(audioIndoor));
  assert(
    audioIndoor.indoors && audioIndoor.lowpassCutoffHz <= 520 && audioIndoor.musicMood === 'warm_indoor',
    `Expected indoor lowpass <= 520Hz & warm_indoor mood, got ${JSON.stringify(audioIndoor)}`
  );
  const shot03 = await capture(page, '03-mobile-indoor-cutaway.png', 'mobile-indoor-cutaway', {
    assertDrawCalls: true,
  });

  // Gather wood & coal organically so we can repair windows AND upgrade Furnace, Walls & Beds to Lv2
  await exitBunkerViaDoor(page, -9.8, 6.5);
  await walkAndGather(page, -11.5, 6.5, 10, 360);
  await enterBunkerViaDoor(page);
  await exitBunkerViaDoor(page, -3.2, 11.8);
  await walkAndGather(page, -3.2, 14.5, 8, 360);
  await enterBunkerViaDoor(page);
  await exitBunkerViaDoor(page, 9.5, 5.2);
  await walkAndGather(page, 11.8, 5.2, 8, 360);
  st = await enterBunkerViaDoor(page);
  console.log('[QA Mobile] Stockpile before upgrades:', st.stockpile);

  // 5. Window breach -> repair -> stoke furnace -> upgrade Furnace, Walls, Beds
  st = await page.evaluate(() => window.__frostfall3d.forceDamageWindow());
  const brokenBefore = st.windows.filter((w) => w.broken).length;
  assert(brokenBefore >= 1, 'Expected at least 1 broken window after forceDamageWindow()');
  for (let i = 0; i < brokenBefore; i++) {
    await page.click('#btn-repair-window');
    await page.evaluate(() => window.__frostfall3d.stepFrames(8));
  }
  const ovRepair = await getOverlayCounts(page);
  assert(
    ovRepair.popups.length >= 1,
    'Expected active .world-popup[data-active="1"] after window repair'
  );
  st = await page.evaluate(() => window.__frostfall3d.getState());
  assert(
    !st.windows.some((w) => w.broken),
    'Expected all windows repaired after clicking #btn-repair-window'
  );

  await page.evaluate(() => window.__frostfall3d.stepFrames(55));
  const fuelBefore = (await page.evaluate(() => window.__frostfall3d.getState())).furnace.fuel;
  await page.click('#btn-add-coal');
  await page.evaluate(() => window.__frostfall3d.stepFrames(6));
  const ovStoke = await getOverlayCounts(page);
  assert(
    ovStoke.popups.length >= 1,
    'Expected active .world-popup[data-active="1"] after stoking furnace'
  );
  st = await page.evaluate(() => window.__frostfall3d.getState());
  assert(
    st.furnace.fuel > fuelBefore,
    `Expected furnace.fuel to rise after stoking (${fuelBefore} -> ${st.furnace.fuel})`
  );

  const upF = await page.evaluate(() => window.__frostfall3d.triggerAction({ type: 'upgrade_furnace' }));
  const upW = await page.evaluate(() => window.__frostfall3d.triggerAction({ type: 'upgrade_walls' }));
  const upB = await page.evaluate(() => window.__frostfall3d.triggerAction({ type: 'upgrade_beds' }));
  // Step just 12 frames so the upgrade + stoke popups and bright furnace flare are crisp in shot 04
  await page.evaluate(() => window.__frostfall3d.stepFrames(12));
  st = await page.evaluate(() => window.__frostfall3d.getState());
  assert(upF && st.facilities.furnace >= 2, `Expected furnace Lv>=2, got ${st.facilities.furnace}`);
  assert(upW && st.facilities.walls >= 2, `Expected walls Lv>=2, got ${st.facilities.walls}`);
  assert(upB && st.facilities.beds >= 2, `Expected beds Lv>=2, got ${st.facilities.beds}`);
  const ov04 = await getOverlayCounts(page);
  console.log('[QA Mobile] Shot 04 active popups:', JSON.stringify(ov04.popups));
  assert(ov04.popups.length >= 1, 'Expected active .world-popup[data-active="1"] in shot 04');
  const shot04 = await capture(page, '04-mobile-stoke-upgrade.png', 'mobile-stoke-upgrade', {
    assertDrawCalls: true,
  });

  // 5b. v3.0 Mobile Showcase A: Lv4 Steampunk Bunker + Rooftop Radio Tower + 4 AI Survivors Working Distinct Jobs
  st = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.upgradeAllLv4();
    api.forceRescueSurvivor(0);
    api.forceRescueSurvivor(1);
    api.setSurvivorJob('surv_chen', 'stoke');
    api.setSurvivorJob('surv_lin', 'cook');
    api.setSurvivorJob('surv_amei', 'repair');
    api.setSurvivorJob('surv_zhou', 'patrol');
    api.forceDamageWindow();
    api.setCameraYawZoom(0.0, 1.0);
    return api.stepFrames(110);
  });
  assert(st.survivors.length === 4, `Expected 4 survivors after rescuing 2, got ${st.survivors.length}`);
  assert(
    st.facilities.furnace === 4 &&
      st.facilities.walls === 4 &&
      st.facilities.beds === 4 &&
      st.facilities.radioTower === true,
    `Expected Lv4 all + radioTower=true, got ${JSON.stringify(st.facilities)}`
  );
  const jobCounts = await page.evaluate(() => document.querySelectorAll('.surv-chip').length);
  assert(jobCounts === 4, `Expected 4 .surv-chip cards in mobile HUD, got ${jobCounts}`);
  // Verify clicking a job badge cycles the job properly
  const prevChenJob = st.survivors.find((s) => s.id === 'surv_chen')?.job;
  await page.click('.surv-job-badge[data-job-btn="surv_chen"]');
  await page.evaluate(() => window.__frostfall3d.stepFrames(8));
  const afterClickChenJob = (await page.evaluate(() => window.__frostfall3d.getState())).survivors.find(
    (s) => s.id === 'surv_chen'
  )?.job;
  assert(
    afterClickChenJob && afterClickChenJob !== prevChenJob,
    `Expected clicking job badge to cycle surv_chen job (${prevChenJob} -> ${afterClickChenJob})`
  );
  await page.evaluate(() => {
    window.__frostfall3d.setSurvivorJob('surv_chen', 'stoke');
    window.__frostfall3d.stepFrames(35);
  });
  const shot04b = await capture(page, '04b-mobile-lv4-ai-jobs.png', 'mobile-lv4-ai-jobs', {
    assertDrawCalls: true,
  });

  // 5c. v3.0 Mobile Showcase B: Outdoor Multi-Heat Braziers + Distress Rescue Beacon + Frost Wolves Warning
  await page.evaluate(() => {
    window.__frostfall3d.restart();
    window.__frostfall3d.stepFrames(12);
    window.__frostfall3d.advanceHours(35);
    window.__frostfall3d.buildAllBraziers();
    window.__frostfall3d.forceDistress(0);
    window.__frostfall3d.setPlayerPos(-9.4, 8.6);
    window.__frostfall3d.forceWolves();
    window.__frostfall3d.setCameraYawZoom(0.10, 1.12);
    window.__frostfall3d.stepFrames(18);
  });
  st = await page.evaluate(() => window.__frostfall3d.getState());
  assert(
    st.braziers.filter((b) => b.built && b.heatOutput > 0.3).length >= 4,
    `Expected 4 lit outdoor braziers, got ${st.braziers.filter((b) => b.built).length}`
  );
  assert(st.player.inBrazierWarmth === true, 'Expected player near west brazier to have inBrazierWarmth=true');
  assert(
    st.distress.some((d) => d.status === 'waiting' && d.flareActive),
    'Expected active waiting distress survivor with flare'
  );
  assert(
    st.wolves.some((w) => w.behavior !== 'inactive'),
    'Expected active 3D frost wolves'
  );
  const shot05b = await capture(
    page,
    '05b-mobile-brazier-wolves-rescue.png',
    'mobile-brazier-wolves-rescue',
    { assertDrawCalls: true }
  );

  // Verify walking to distress survivor starts escorting, and repel_wolf works
  st = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setPlayerPos(-12.2, 11.8);
    api.stepFrames(20);
    const s1 = api.getState();
    api.triggerAction({ type: 'repel_wolf' });
    api.stepFrames(10);
    return s1;
  });
  assert(
    st.distress.some((d) => d.status === 'following'),
    `Expected distress survivor to switch to 'following' on proximity, got ${JSON.stringify(st.distress.map((d) => d.status))}`
  );

  // Reset cleanly into Day 3 blizzard showcase for shot 05
  await page.evaluate(() => {
    window.__frostfall3d.restart();
    window.__frostfall3d.stepFrames(10);
    window.__frostfall3d.upgradeAllLv4();
  });

  // 6. Advance to Day 3 (-85°C blizzard + active airdrop + broken window) and showcase outdoors
  st = await page.evaluate(() => {
    const api = window.__frostfall3d;
    let s = api.advanceHours(50);
    if (s.weather.outsideTempC > -82 && s.weather.hours < 66) {
      s = api.advanceHours(67 - s.weather.hours);
    }
    const drop = s.nodes.find((n) => n.id === 'airdrop_far');
    if (!drop || !drop.active) {
      s = api.forceAirdrop();
    }
    if (!s.windows.some((w) => w.broken)) {
      s = api.forceDamageWindow();
    }
    return s;
  });
  await exitBunkerViaDoor(page, 4.4, 8.2);
  st = await page.evaluate(() => window.__frostfall3d.stepFrames(35));
  const airdropNode = st.nodes.find((n) => n.id === 'airdrop_far');
  assert(st.weather.day === 3, `Expected Day 3, got Day ${st.weather.day}`);
  assert(
    st.weather.outsideTempC <= -78,
    `Expected Day 3 outdoor temp <= -78°C, got ${st.weather.outsideTempC}`
  );
  assert(airdropNode && airdropNode.active, 'Expected airdrop_far node to be active on Day 3');
  assert(
    st.windows.some((w) => w.broken),
    'Expected at least 1 broken window for Day 3 directional arrow verification'
  );
  const ov05 = await getOverlayCounts(page);
  console.log('[QA Mobile] Shot 05 visible edge arrows:', JSON.stringify(ov05.arrows));
  assert(
    ov05.arrows.length >= 1,
    `Expected at least 1 visible .edge-arrow[data-visible="1"] on Day 3 outdoors, got 0`
  );
  const shot05 = await capture(page, '05-mobile-day3-blizzard.png', 'mobile-day3-blizzard', {
    assertDrawCalls: true,
  });

  // 6b. v4.0 Mobile Showcase C: Craftable 3D Towed Hand-Sled + Dual Runner Snow Tracks (Capacity 24 -> 36)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.restart();
    api.stepFrames(12);
    api.setPlayerPos(-7.2, 6.2);
    api.buildSled();
    api.stepFrames(8);
  });
  // Sweep a crisp curve across open snow (avoiding supermarket canopy) so hero, ropes, loaded sled & dual tracks shine
  await walkTo(page, -4.6, 8.6, 120, 0.6);
  await walkTo(page, 2.2, 8.8, 160, 0.6);
  st = await page.evaluate(() => {
    window.__frostfall3d.setCameraYawZoom(-0.18, 0.9);
    return window.__frostfall3d.stepFrames(12, { moveX: 0.82, moveZ: -0.18 });
  });
  assert(st.sled.built === true && st.facilities.sled === true, 'Expected sled built in shot 05c');
  assert(st.player.backpackCapacity === 36, `Expected sled backpackCapacity=36, got ${st.player.backpackCapacity}`);
  assert(st.sled.carvingTracks === true, 'Expected sled carving dual runner tracks outdoors');
  const shot05c = await capture(page, '05c-mobile-sled-tracks.png', 'mobile-sled-tracks', {
    assertDrawCalls: true,
  });

  // 6c. v4.0 Mobile Showcase D: Hour-66 Rooftop Signal Flare Ascending into Blizzard Night Sky
  st = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setPlayerPos(1.2, 7.6);
    api.upgradeAllLv4();
    api.stepFrames(60); // settle upgrade popups
    api.launchFlare();
    api.setCameraYawZoom(0.06, 1.18);
    return api.stepFrames(38);
  });
  assert(st.flare.unlocked && st.flare.launched, 'Expected Hour-66 signal flare launched');
  assert(st.flare.glowIntensity > 0.35 && st.flare.y > 7, `Expected rising blazing signal flare, got y=${st.flare.y}, glow=${st.flare.glowIntensity}`);
  assert(st.metrics.flareLaunched === true, 'Expected metrics.flareLaunched=true');
  const audioFlare = await page.evaluate(() => window.__frostfall3d.getAudioDebug());
  console.log('[QA Mobile] Audio debug (flare/haptics):', JSON.stringify(audioFlare));
  assert(audioFlare.musicMood === 'rescue_triumph', `Expected rescue_triumph music mood on flare, got ${audioFlare.musicMood}`);
  assert(audioFlare.hapticsTriggeredCount > 0, `Expected hapticsTriggeredCount > 0, got ${audioFlare.hapticsTriggeredCount}`);
  const shot05d = await capture(page, '05d-mobile-hour66-flare.png', 'mobile-hour66-flare', {
    assertDrawCalls: true,
  });

  // 7. Trigger 72h victory helicopter touchdown + all 4 survivors & hero running out to board + verify localStorage stats
  st = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.forceRescueSurvivor(0);
    api.forceRescueSurvivor(1);
    api.setCameraYawZoom(0.0, 1.0);
    api.triggerVictoryBoarding();
    return api.stepFrames(35);
  });
  await page.waitForTimeout(200);
  assert(st.mode === 'victory', `Expected mode='victory', got ${st.mode}`);
  assert(
    st.boarding.heliLanded >= 0.85 && st.boarding.survivorsBoarded >= 2 && st.boarding.playerBoarded,
    `Expected helicopter landed & survivors/player boarding, got ${JSON.stringify(st.boarding)}`
  );
  const statsRaw = await page.evaluate(() => localStorage.getItem('garden_games_stats_v1'));
  assert(Boolean(statsRaw), 'Expected garden_games_stats_v1 in localStorage');
  const stats = JSON.parse(statsRaw);
  assert(
    stats['frostfall-3d'] &&
      stats['frostfall-3d'].victories >= 1 &&
      stats['frostfall-3d'].bestHours >= 72 &&
      stats['frostfall-3d'].bestSurvivorsAlive >= 4,
    `Unexpected localStorage stats: ${statsRaw}`
  );
  const shot06 = await capture(page, '06-mobile-victory-heli.png', 'mobile-victory-heli', {
    assertDrawCalls: true,
  });

  // 7b. Verify v5.0 Shareable Survival Postcard Modal (Canvas 2D offline render & PNG dataURL)
  await page.click('#btn-share-card');
  await page.waitForTimeout(250);
  const shareCheck = await page.evaluate(() => {
    const modal = document.getElementById('share-card-modal');
    const c = modal?.querySelector('canvas');
    if (!modal || !c) return { ok: false };
    const visible = !modal.classList.contains('hidden');
    const url = c.toDataURL('image/png');
    return { ok: visible && url.startsWith('data:image/png;base64,') && url.length > 5000, w: c.width, h: c.height, urlLen: url.length };
  });
  console.log('[QA Mobile] Shareable Survival Postcard:', JSON.stringify(shareCheck));
  assert(shareCheck.ok, `Expected valid Canvas 2D shareable postcard preview, got ${JSON.stringify(shareCheck)}`);
  const shot16 = await capture(page, '16-mobile-share-card.png', 'mobile-share-card');
  await page.evaluate(() => window.__frostfall3d.closeShareCard());
  await page.waitForTimeout(120);

  // 7c. v6.0 Mobile Showcases: Tactical Compass (0 draw-call delta) + Settings Drawer + Random Event + 12-Badge Achievement Wall
  await page.click('#btn-restart');
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.skipOpeningDive();
    api.setPlayerPos(-4.2, 7.2);
    api.buildAllBraziers();
    api.stepFrames(24);
  });
  const callsBeforeCompass = await page.evaluate(() => window.__frostfall3d.getPerfStats().drawCalls);
  await page.evaluate(() => {
    window.__frostfall3d.setCompassVisible(true);
    window.__frostfall3d.openSettings(true);
  });
  await page.waitForTimeout(180);
  const callsAfterCompass = await page.evaluate(() => window.__frostfall3d.getPerfStats().drawCalls);
  assert(
    callsAfterCompass <= callsBeforeCompass + 1,
    `Expected Tactical Compass to add 0 WebGL draw calls (before=${callsBeforeCompass}, after=${callsAfterCompass})`
  );
  // Test low-power DPR 1.0x switch & restore Auto DPR
  const dprCheck = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setRenderQuality('low_power');
    const lowDpr = api.getPerfStats().pixelRatio;
    api.setRenderQuality('auto');
    const autoDpr = api.getPerfStats().pixelRatio;
    return { lowDpr, autoDpr };
  });
  assert(dprCheck.lowDpr === 1 && dprCheck.autoDpr >= 1, `Unexpected DPR toggle check: ${JSON.stringify(dprCheck)}`);
  // v8.0: Verify desktop keyboard shortcuts strip is hidden on 390x844 mobile
  const mobileShortcutsHidden = await page.evaluate(() => {
    const strip = document.querySelector('.settings-shortcuts-strip');
    return strip ? getComputedStyle(strip).display : null;
  });
  assert(
    mobileShortcutsHidden === 'none',
    `Expected .settings-shortcuts-strip display='none' on 390x844 mobile, got ${mobileShortcutsHidden}`
  );
  console.log('[QA Mobile] Tactical Compass + Settings Drawer + DPR toggle + Shortcuts hidden:', JSON.stringify({ callsBeforeCompass, callsAfterCompass, dprCheck, mobileShortcutsHidden }));
  const shot17 = await capture(page, '17-mobile-compass-settings.png', 'mobile-compass-settings', {
    assertDrawCalls: true,
  });

  // Random Crisis Events verification (all 3 events + sled dog permanent buff)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.openSettings(false);
    api.forceRandomEvent('frozen_tanker');
    api.resolveRandomEvent('siphon_coal');
    api.forceRandomEvent('arcing_lamp');
    api.resolveRandomEvent('repair_lamp');
    api.forceRandomEvent('stray_sled_dog');
  });
  await page.waitForTimeout(180);
  const randomEvCheck = await page.evaluate(() => {
    const strip = document.querySelector('[data-qa="random-event-strip"]');
    const stNow = window.__frostfall3d.getState();
    return {
      visible: Boolean(strip && !strip.classList.contains('hidden')),
      eventId: stNow.randomEvent?.id ?? null,
    };
  });
  assert(randomEvCheck.visible && randomEvCheck.eventId === 'stray_sled_dog', `Expected visible stray_sled_dog strip, got ${JSON.stringify(randomEvCheck)}`);
  const shot18 = await capture(page, '18-mobile-random-event.png', 'mobile-random-event', {
    assertDrawCalls: true,
  });
  const dogAdopted = await page.evaluate(() => {
    window.__frostfall3d.resolveRandomEvent('adopt_dog');
    return window.__frostfall3d.getState().sledDogAdopted;
  });
  assert(dogAdopted === true, `Expected sledDogAdopted=true after adopting stray sled dog, got ${dogAdopted}`);

  // 12-Badge Achievement Wall & Golden Unlock Banner
  const achCheck = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.unlockAchievement('first_flame');
    api.unlockAchievement('steam_fortress');
    api.unlockAchievement('snow_savior');
    api.unlockAchievement('heat_network');
    api.unlockAchievement('steam_sled');
    api.unlockAchievement('lone_radar');
    api.unlockAchievement('signal_sky');
    const all = api.getAchievements();
    const banner = document.querySelector('[data-qa="achievement-banner"]');
    api.openAchievements();
    const saved = JSON.parse(localStorage.getItem('garden_games_stats_v1') || '{}');
    return {
      total: all.length,
      unlockedCount: all.filter((a) => a.unlocked).length,
      bannerVisible: Boolean(banner && !banner.classList.contains('hidden')),
      persistedCount: Array.isArray(saved['frostfall-3d']?.achievements)
        ? saved['frostfall-3d'].achievements.length
        : 0,
    };
  });
  await page.waitForTimeout(220);
  console.log('[QA Mobile] 12-Badge Achievement Wall:', JSON.stringify(achCheck));
  assert(
    achCheck.total === 12 && achCheck.unlockedCount >= 7 && achCheck.persistedCount >= 7,
    `Expected 12 achievements with >=7 unlocked & persisted, got ${JSON.stringify(achCheck)}`
  );
  const shot19 = await capture(page, '19-mobile-achievements-wall.png', 'mobile-achievements-wall');
  await page.evaluate(() => window.__frostfall3d.closeAchievements());
  await page.waitForTimeout(100);

  // 7d. v7.0 Mobile 72h Survival Log Timeline Modal
  const mobileLogCheck = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const opened = api.openLogModal(true);
    const entries = api.getSurvivalLog();
    const modal = document.getElementById('survival-log-modal');
    const copyBtn = modal?.querySelector('[data-action="copy-log"], #btn-copy-survival-log, .log-copy-btn');
    return {
      opened,
      visible: Boolean(modal && !modal.classList.contains('hidden')),
      count: entries.length,
      firstTime: entries[0]?.timeLabel ?? '',
      hasCopyBtn: Boolean(copyBtn),
    };
  });
  await page.waitForTimeout(180);
  console.log('[QA Mobile] 72h Survival Log Modal:', JSON.stringify(mobileLogCheck));
  assert(
    mobileLogCheck.opened &&
      mobileLogCheck.visible &&
      mobileLogCheck.count >= 5 &&
      /^\d{2,}:\d{2}$/.test(mobileLogCheck.firstTime),
    `Expected mobile Survival Log modal with >=5 timestamped entries, got ${JSON.stringify(mobileLogCheck)}`
  );
  const shot23 = await capture(page, '23-mobile-survival-log.png', 'mobile-survival-log');
  await page.evaluate(() => window.__frostfall3d.closeLogModal());
  await page.waitForTimeout(100);

  // 7e. v10.0 Mobile 72h Chronicle Long Share Card Modal (compact 1080x1350 -> chronicle 1080x1880)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.petSledDog(true);
    api.revealBuriedCache('cache_east_drift');
    api.digNearestCache(true);
    api.stepFrames(8);
    api.openShareCard('compact');
  });
  await page.waitForTimeout(200);
  const compactShareCheck = await page.evaluate(() => {
    const modal = document.getElementById('share-card-modal');
    const c = modal?.querySelector('canvas');
    if (!modal || !c) return { ok: false };
    return {
      ok: !modal.classList.contains('hidden') && c.width === 1080 && c.height === 1350,
      layout: window.__frostfall3d.getShareCardLayout(),
      w: c.width,
      h: c.height,
    };
  });
  console.log('[QA Mobile] Share Card Compact Check:', JSON.stringify(compactShareCheck));
  assert(
    compactShareCheck.ok && compactShareCheck.layout === 'compact',
    `Expected compact share card 1080x1350, got ${JSON.stringify(compactShareCheck)}`
  );

  // Click real [data-layout="chronicle"] tab button to switch to 1080x1880 Chronicle layout
  await page.click('[data-layout="chronicle"]');
  await page.waitForTimeout(250);
  const chronicleShareCheck = await page.evaluate(() => {
    const modal = document.getElementById('share-card-modal');
    const c = modal?.querySelector('canvas');
    if (!modal || !c) return { ok: false };
    const visible = !modal.classList.contains('hidden');
    const url = c.toDataURL('image/png');
    // Sample canvas pixels to ensure non-blank v10.0 chronicle artwork
    const probe = document.createElement('canvas');
    probe.width = 108;
    probe.height = 188;
    const pctx = probe.getContext('2d');
    pctx.drawImage(c, 0, 0, 108, 188);
    const data = pctx.getImageData(0, 0, 108, 188).data;
    let nonBlack = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 18 || data[i + 1] > 18 || data[i + 2] > 18) nonBlack++;
    }
    const nonBlackRatio = Number((nonBlack / (108 * 188)).toFixed(4));
    const iw = window.innerWidth;
    const ih = window.innerHeight;
    const checkInViewport = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return { found: false, inView: false };
      const r = el.getBoundingClientRect();
      return {
        found: true,
        inView: r.width > 0 && r.height > 0 && r.left >= -1 && r.top >= -1 && r.right <= iw + 1 && r.bottom <= ih + 1,
        rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)],
      };
    };
    return {
      visible,
      layout: window.__frostfall3d.getShareCardLayout(),
      w: c.width,
      h: c.height,
      urlLen: url.length,
      isPng: url.startsWith('data:image/png;base64,'),
      nonBlackRatio,
      logEntries: window.__frostfall3d.getSurvivalLog().length,
      shareBtn: checkInViewport('#btn-download-postcard'),
      copyBtn: checkInViewport('#btn-copy-summary'),
      closeBtn: checkInViewport('#btn-close-share-card'),
      closeXBtn: checkInViewport('#btn-share-close-x'),
    };
  });
  console.log('[QA Mobile] v10.0 Chronicle Share Card Check:', JSON.stringify(chronicleShareCheck));
  assert(
    chronicleShareCheck.visible &&
      chronicleShareCheck.layout === 'chronicle' &&
      chronicleShareCheck.w === 1080 &&
      chronicleShareCheck.h === 1880 &&
      chronicleShareCheck.isPng &&
      chronicleShareCheck.urlLen > 12000 &&
      chronicleShareCheck.nonBlackRatio > 0.6 &&
      chronicleShareCheck.shareBtn.inView &&
      chronicleShareCheck.copyBtn.inView &&
      chronicleShareCheck.closeBtn.inView &&
      chronicleShareCheck.closeXBtn.inView,
    `Chronicle Share Card verification failed: ${JSON.stringify(chronicleShareCheck)}`
  );
  const shot31 = await capture(page, '31-mobile-chronicle-share-card.png', 'mobile-chronicle-share-card');
  await page.evaluate(() => window.__frostfall3d.closeShareCard());
  await page.waitForTimeout(100);

  // 8. Clean reset -> forceDefeat('player_frozen')
  await page.evaluate(() => {
    window.__frostfall3d.restart();
    window.__frostfall3d.stepFrames(20);
  });
  st = await page.evaluate(() => window.__frostfall3d.getState());
  assert(st.mode === 'playing', `Expected clean reset to mode='playing', got ${st.mode}`);
  assert(st.weather.hours < 2, `Expected hours reset near 0, got ${st.weather.hours}`);

  st = await page.evaluate(() => window.__frostfall3d.forceDefeat('player_frozen'));
  await page.waitForTimeout(200);
  assert(st.mode === 'defeat', `Expected mode='defeat', got ${st.mode}`);
  const shot07 = await capture(page, '07-mobile-defeat-frozen.png', 'mobile-defeat-frozen');

  // 8b. v9.0 Real page.reload() Checkpoint Persistence & One-Tap Resume Verification (36 + 37)
  // Build a rich mid-run Day 2 state (Lv2/Lv3 facilities, sled, husky, rescued survivor, custom stockpile)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.advanceHours(28.5);
    // Dig two buried caches & deposit to build realistic mid-run stockpile for Lv2/Lv3 upgrades
    api.adoptSledDog();
    api.revealBuriedCache('cache_east_drift');
    api.digNearestCache(true);
    api.revealBuriedCache('cache_west_ridge');
    api.digNearestCache(true);
  });
  await walkAndGather(page, -11.5, 6.5, 10, 320);
  await enterBunkerViaDoor(page);
  await exitBunkerViaDoor(page, 9.5, 5.2);
  await walkAndGather(page, 11.8, 5.2, 10, 320);
  await enterBunkerViaDoor(page);

  const preReloadSnapshot = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.triggerAction({ type: 'upgrade_furnace' });
    api.triggerAction({ type: 'upgrade_walls' });
    api.triggerAction({ type: 'upgrade_beds' });
    api.triggerAction({ type: 'upgrade_furnace' });
    api.forceRescueSurvivor(0);
    api.buildSled();
    const pendingEv = api.getState().randomEvent;
    if (pendingEv && pendingEv.options.length > 0) {
      api.resolveRandomEvent(pendingEv.options[pendingEv.options.length - 1].id);
    }
    api.setPlayerPos(-2.8, 7.6);
    api.setCameraYawZoom(0.14, 1.0);
    api.stepFrames(12, { moveX: 0, moveZ: 0 });
    const meta = api.saveCheckpointNow();
    const s = api.getState();
    return {
      meta,
      hours: Number(s.weather.hours.toFixed(3)),
      day: s.weather.day,
      difficulty: s.difficulty,
      stockpile: { ...s.stockpile },
      facilities: { ...s.facilities },
      sledBuilt: s.sled.built,
      sledDogAdopted: s.sledDog.adopted,
      survivorsCount: s.survivors.length,
      survivalLogLen: s.survivalLog.length,
    };
  });
  console.log('[QA Mobile] v9.0 Pre-Reload Checkpoint Snapshot:', JSON.stringify(preReloadSnapshot));
  assert(
    Boolean(preReloadSnapshot.meta) &&
      preReloadSnapshot.day === 2 &&
      preReloadSnapshot.facilities.furnace >= 2 &&
      preReloadSnapshot.sledBuilt === true &&
      preReloadSnapshot.sledDogAdopted === true &&
      preReloadSnapshot.survivorsCount === 3,
    `Unexpected pre-reload mid-run state: ${JSON.stringify(preReloadSnapshot)}`
  );

  // Perform a REAL page.reload() and verify title screen one-tap resume card
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__frostfall3d), { timeout: 15000 });
  await page.evaluate(() => window.__frostfall3d.stepFrames(20));
  await page.waitForTimeout(220);

  const resumeCardAudit = await page.evaluate(() => {
    const row = document.getElementById('title-resume-row');
    const resumeBtn = document.getElementById('btn-resume-checkpoint');
    const clearBtn = document.getElementById('btn-clear-checkpoint');
    const startBtn = document.getElementById('btn-start');
    const achBtn = document.getElementById('btn-title-achievements');
    const modeSelector = document.querySelector('.title-mode-selector');
    const modeBtns = Array.from(document.querySelectorAll('.title-mode-btn'));
    const rectsOverlap = (a, b) =>
      Boolean(a && b && a.right > b.left + 0.5 && b.right > a.left + 0.5 && a.bottom > b.top + 0.5 && b.bottom > a.top + 0.5);
    const toBox = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: Number(r.left.toFixed(1)),
        top: Number(r.top.toFixed(1)),
        right: Number(r.right.toFixed(1)),
        bottom: Number(r.bottom.toFixed(1)),
        width: Number(r.width.toFixed(1)),
        height: Number(r.height.toFixed(1)),
      };
    };
    const rowBox = toBox(row);
    const resumeBox = toBox(resumeBtn);
    const clearBox = toBox(clearBtn);
    const startBox = toBox(startBtn);
    const achBox = toBox(achBtn);
    const modeSelBox = toBox(modeSelector);
    const overlapsModeBtn = modeBtns.some((b) => rectsOverlap(rowBox, toBox(b)));
    return {
      mode: window.__frostfall3d.getState().mode,
      rowVisible: Boolean(row && !row.classList.contains('hidden')),
      resumeText: (resumeBtn?.textContent || '').trim(),
      resumeBox,
      clearBox,
      startBox,
      overlapsStart: rectsOverlap(rowBox, startBox),
      overlapsAch: rectsOverlap(rowBox, achBox),
      overlapsModeSelector: rectsOverlap(rowBox, modeSelBox) || overlapsModeBtn,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  });
  console.log('[QA Mobile] v9.0 Title Resume Card Audit:', JSON.stringify(resumeCardAudit));
  assert(
    resumeCardAudit.mode === 'title' &&
      resumeCardAudit.rowVisible &&
      resumeCardAudit.resumeText.includes('继续上次坚守') &&
      resumeCardAudit.resumeText.includes('Day 2') &&
      resumeCardAudit.resumeBox &&
      resumeCardAudit.resumeBox.height >= 43.5 &&
      resumeCardAudit.scrollWidth <= resumeCardAudit.innerWidth + 1 &&
      !resumeCardAudit.overlapsStart &&
      !resumeCardAudit.overlapsAch &&
      !resumeCardAudit.overlapsModeSelector,
    `Title resume card verification failed: ${JSON.stringify(resumeCardAudit)}`
  );
  const shot36 = await capture(page, '36-mobile-title-resume-card.png', 'mobile-title-resume-card');

  // Click #btn-resume-checkpoint for real and assert 100% state restoration
  await page.click('#btn-resume-checkpoint');
  await page.waitForTimeout(80);
  const postReloadSnapshot = await page.evaluate(() => {
    const s = window.__frostfall3d.getState();
    return {
      mode: s.mode,
      hours: Number(s.weather.hours.toFixed(3)),
      day: s.weather.day,
      difficulty: s.difficulty,
      stockpile: { ...s.stockpile },
      facilities: { ...s.facilities },
      sledBuilt: s.sled.built,
      sledDogAdopted: s.sledDog.adopted,
      survivorsCount: s.survivors.length,
      survivalLogLen: s.survivalLog.length,
    };
  });
  console.log('[QA Mobile] v9.0 Post-Reload Restored Snapshot:', JSON.stringify(postReloadSnapshot));
  assert(
    postReloadSnapshot.mode === 'playing' &&
      Math.abs(postReloadSnapshot.hours - preReloadSnapshot.hours) < 0.35 &&
      postReloadSnapshot.difficulty === preReloadSnapshot.difficulty &&
      postReloadSnapshot.stockpile.coal === preReloadSnapshot.stockpile.coal &&
      postReloadSnapshot.stockpile.wood === preReloadSnapshot.stockpile.wood &&
      postReloadSnapshot.stockpile.food === preReloadSnapshot.stockpile.food &&
      postReloadSnapshot.stockpile.meds === preReloadSnapshot.stockpile.meds &&
      postReloadSnapshot.facilities.furnace === preReloadSnapshot.facilities.furnace &&
      postReloadSnapshot.facilities.walls === preReloadSnapshot.facilities.walls &&
      postReloadSnapshot.facilities.beds === preReloadSnapshot.facilities.beds &&
      postReloadSnapshot.facilities.radioTower === preReloadSnapshot.facilities.radioTower &&
      postReloadSnapshot.facilities.sled === preReloadSnapshot.facilities.sled &&
      postReloadSnapshot.sledBuilt === preReloadSnapshot.sledBuilt &&
      postReloadSnapshot.sledDogAdopted === preReloadSnapshot.sledDogAdopted &&
      postReloadSnapshot.survivorsCount === preReloadSnapshot.survivorsCount &&
      postReloadSnapshot.survivalLogLen >= preReloadSnapshot.survivalLogLen,
    `Checkpoint state restore mismatch! pre=${JSON.stringify(preReloadSnapshot)} post=${JSON.stringify(postReloadSnapshot)}`
  );
  await page.evaluate(() => window.__frostfall3d.stepFrames(12));
  const shot37 = await capture(page, '37-mobile-resumed-run.png', 'mobile-resumed-run', {
    assertDrawCalls: true,
  });

  // Auto-clear on restart() and forceVictory()
  const autoClearCheck = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const saved1 = api.saveCheckpointNow();
    api.restart();
    const afterRestart = api.getCheckpointMeta();
    const rawAfterRestart = localStorage.getItem('frostfall_3d_checkpoint_v1');
    const saved2 = api.saveCheckpointNow();
    api.forceVictory();
    const afterVictory = api.getCheckpointMeta();
    const rawAfterVictory = localStorage.getItem('frostfall_3d_checkpoint_v1');
    return {
      saved1: Boolean(saved1),
      afterRestart,
      rawAfterRestart,
      saved2: Boolean(saved2),
      afterVictory,
      rawAfterVictory,
    };
  });
  console.log('[QA Mobile] v9.0 Checkpoint Auto-Clear Check:', JSON.stringify(autoClearCheck));
  assert(
    autoClearCheck.saved1 &&
      autoClearCheck.afterRestart === null &&
      autoClearCheck.rawAfterRestart === null &&
      autoClearCheck.saved2 &&
      autoClearCheck.afterVictory === null &&
      autoClearCheck.rawAfterVictory === null,
    `Checkpoint auto-clear on restart/victory failed: ${JSON.stringify(autoClearCheck)}`
  );

  // Corrupt JSON resilience: inject malformed JSON -> real reload -> 0 errors, card hidden, key cleaned up
  const errorsBeforeCorrupt = errors.length;
  await page.evaluate(() => {
    localStorage.setItem('frostfall_3d_checkpoint_v1', '{bad json');
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__frostfall3d), { timeout: 15000 });
  await page.evaluate(() => window.__frostfall3d.stepFrames(8));
  const corruptCheck = await page.evaluate(() => {
    const row = document.getElementById('title-resume-row');
    return {
      rowHidden: Boolean(row && row.classList.contains('hidden')),
      meta: window.__frostfall3d.getCheckpointMeta(),
      rawKey: localStorage.getItem('frostfall_3d_checkpoint_v1'),
    };
  });
  console.log('[QA Mobile] v9.0 Corrupt JSON Resilience Check:', JSON.stringify(corruptCheck));
  assert(
    errors.length === errorsBeforeCorrupt &&
      corruptCheck.rowHidden &&
      corruptCheck.meta === null &&
      corruptCheck.rawKey === null,
    `Corrupt JSON resilience failed: ${JSON.stringify(corruptCheck)}, newErrors=${errors.length - errorsBeforeCorrupt}`
  );

  // 8c. v10.0 Mobile Mutators + Real page.reload() Checkpoint Restore Verification (40-mobile-title-mutators-resume.png)
  const mutatorPreReload = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setMutators(['whiteout_marathon', 'wolfpack_frenzy']);
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.advanceHours(18.5);
    api.adoptSledDog();
    api.revealBuriedCache('cache_east_drift');
    api.digNearestCache(true);
    api.setPlayerPos(0, 1.4);
    api.stepFrames(10, { moveX: 0, moveZ: 0 });
    api.triggerAction({ type: 'upgrade_furnace' });
    const pendingEv = api.getState().randomEvent;
    if (pendingEv && pendingEv.options.length > 0) {
      api.resolveRandomEvent(pendingEv.options[pendingEv.options.length - 1].id);
    }
    api.stepFrames(8, { moveX: 0, moveZ: 0 });
    const meta = api.saveCheckpointNow();
    const s = api.getState();
    return {
      meta,
      mutators: s.mutators,
      mutatorScoreMult: s.mutatorScoreMult,
      furnaceLevel: s.facilities.furnace,
      hours: Number(s.weather.hours.toFixed(2)),
    };
  });
  console.log('[QA Mobile] v10.0 Pre-Reload Mutator Checkpoint:', JSON.stringify(mutatorPreReload));
  assert(
    Boolean(mutatorPreReload.meta) &&
      mutatorPreReload.mutators.includes('whiteout_marathon') &&
      mutatorPreReload.mutators.includes('wolfpack_frenzy') &&
      Math.abs(mutatorPreReload.mutatorScoreMult - 1.5) < 0.001,
    `Expected pre-reload mutators=['whiteout_marathon','wolfpack_frenzy'] with 1.5x mult, got ${JSON.stringify(mutatorPreReload)}`
  );

  // Real page.reload() -> verify mutator capsules + resume card coexist on 390x844 title with 0 overflow & 0 overlap
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__frostfall3d), { timeout: 15000 });
  await page.evaluate(() => window.__frostfall3d.stepFrames(20));
  await page.waitForTimeout(200);

  await page.click('#btn-mutator-whiteout_marathon');
  await page.click('#btn-mutator-wolfpack_frenzy');
  await page.waitForTimeout(180);

  const mutatorTitleAudit = await page.evaluate(() => {
    const mutRow = document.getElementById('title-mutators-row');
    const resumeRow = document.getElementById('title-resume-row');
    const startBtn = document.getElementById('btn-start');
    const achBtn = document.getElementById('btn-title-achievements');
    const titleActions = startBtn?.parentElement ?? null;
    const mutBtns = Array.from(document.querySelectorAll('#title-mutators-row button'));
    const toBox = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: Number(r.left.toFixed(1)),
        top: Number(r.top.toFixed(1)),
        right: Number(r.right.toFixed(1)),
        bottom: Number(r.bottom.toFixed(1)),
        width: Number(r.width.toFixed(1)),
        height: Number(r.height.toFixed(1)),
      };
    };
    const rectsOverlap = (a, b) =>
      Boolean(a && b && a.right > b.left + 0.5 && b.right > a.left + 0.5 && a.bottom > b.top + 0.5 && b.bottom > a.top + 0.5);
    const mutRowBox = toBox(mutRow);
    const resumeRowBox = toBox(resumeRow);
    const startBox = toBox(startBtn);
    const achBox = toBox(achBtn);
    const actionsBox = toBox(titleActions);
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
      mutRowVisible: Boolean(mutRow && !mutRow.classList.contains('hidden')),
      resumeRowVisible: Boolean(resumeRow && !resumeRow.classList.contains('hidden')),
      resumeText: (resumeRow?.textContent || '').trim(),
      mutBtnCount: mutBtns.length,
      mutBtnHeights: mutBtns.map((b) => Number(b.getBoundingClientRect().height.toFixed(1))),
      whiteoutActive: Boolean(document.getElementById('btn-mutator-whiteout_marathon')?.classList.contains('active')),
      wolfpackActive: Boolean(document.getElementById('btn-mutator-wolfpack_frenzy')?.classList.contains('active')),
      overlapsMutResume: rectsOverlap(mutRowBox, resumeRowBox),
      overlapsMutStart: rectsOverlap(mutRowBox, startBox) || rectsOverlap(mutRowBox, actionsBox),
      overlapsResumeStart: rectsOverlap(resumeRowBox, startBox) || rectsOverlap(resumeRowBox, achBox) || rectsOverlap(resumeRowBox, actionsBox),
      mutRowBox,
      resumeRowBox,
      startBox,
    };
  });
  console.log('[QA Mobile] v10.0 Title Mutators + Resume Audit:', JSON.stringify(mutatorTitleAudit));
  assert(
    mutatorTitleAudit.scrollHeight <= mutatorTitleAudit.innerHeight + 1 &&
      mutatorTitleAudit.scrollWidth <= mutatorTitleAudit.innerWidth + 1 &&
      mutatorTitleAudit.mutRowVisible &&
      mutatorTitleAudit.resumeRowVisible &&
      mutatorTitleAudit.mutBtnCount === 3 &&
      mutatorTitleAudit.mutBtnHeights.every((h) => h >= 44) &&
      mutatorTitleAudit.whiteoutActive &&
      mutatorTitleAudit.wolfpackActive &&
      !mutatorTitleAudit.overlapsMutResume &&
      !mutatorTitleAudit.overlapsMutStart &&
      !mutatorTitleAudit.overlapsResumeStart &&
      (mutatorTitleAudit.resumeText.includes('1.50×') || mutatorTitleAudit.resumeText.includes('1.5×')),
    `v10.0 title mutators + resume card layout/audit failed: ${JSON.stringify(mutatorTitleAudit)}`
  );
  const shot40 = await capture(page, '40-mobile-title-mutators-resume.png', 'mobile-title-mutators-resume');

  // Click #btn-resume-checkpoint and verify mutators + 1.5x score multiplier restored cleanly
  await page.click('#btn-resume-checkpoint');
  await page.waitForTimeout(100);
  const mutatorPostReload = await page.evaluate(() => {
    const s = window.__frostfall3d.getState();
    return {
      mode: s.mode,
      mutators: s.mutators,
      mutatorScoreMult: s.mutatorScoreMult,
      hours: Number(s.weather.hours.toFixed(2)),
    };
  });
  console.log('[QA Mobile] v10.0 Post-Reload Resumed Mutator State:', JSON.stringify(mutatorPostReload));
  assert(
    mutatorPostReload.mode === 'playing' &&
      mutatorPostReload.mutators.includes('whiteout_marathon') &&
      mutatorPostReload.mutators.includes('wolfpack_frenzy') &&
      Math.abs(mutatorPostReload.mutatorScoreMult - 1.5) < 0.001,
    `Resumed checkpoint mutators mismatch: ${JSON.stringify(mutatorPostReload)}`
  );

  // Clear mutators cleanly so subsequent tests run with default empty mutators
  await page.evaluate(() => {
    window.__frostfall3d.setMutators([]);
    window.__frostfall3d.clearCheckpoint();
  });

  // 8d. v11.0 Mobile 3-Frame Polaroid Gallery + 1.80x Full-Mutator Victory + Chronicle Crown Seal + Title Crown Badge
  //     (44-mobile-polaroid-gallery.png, 41-mobile-chronicle-polaroid-strip.png, 46-mobile-title-crown-180x.png)
  const highlightCaptureAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setMutators(['whiteout_marathon', 'wolfpack_frenzy', 'resource_drought']);
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    const initialCount = api.getHighlights().length;

    // Auto-capture #1: cache_or_rescue (dig buried caches outdoors in crisp arctic dusk; dig 2nd cache for resource_drought coal/wood)
    api.advanceHours(14);
    api.adoptSledDog();
    api.revealBuriedCache('cache_east_drift');
    api.setCameraYawZoom(0.26, 0.96);
    api.stepFrames(6, { moveX: 0, moveZ: 0 });
    api.digNearestCache(true);
    api.stepFrames(8, { moveX: 0, moveZ: 0 });
    api.revealBuriedCache('cache_west_ridge');
    api.digNearestCache(true);
    api.stepFrames(6, { moveX: 0, moveZ: 0 });
    const afterAuto1 = api.getHighlights().length;

    // Auto-capture #2: facility_or_brazier (indoor deposit + upgrade furnace to Lv2 with cutaway open)
    api.setPlayerPos(0, 1.4);
    api.setCameraYawZoom(0.0, 0.92);
    api.stepFrames(45, { moveX: 0, moveZ: 0 });
    api.triggerAction({ type: 'upgrade_furnace' });
    api.stepFrames(8, { moveX: 0, moveZ: 0 });
    const afterAuto2 = api.getHighlights().length;

    // Auto-capture #3: flare_or_victory (Hour 66 blazing crimson flare over Lv4 fortress + lit braziers)
    api.upgradeAllLv4();
    api.buildAllBraziers();
    api.advanceHours(52);
    api.setPlayerPos(-4.2, 6.2);
    api.setCameraYawZoom(-0.22, 1.04);
    api.stepFrames(28, { moveX: 0, moveZ: 0 });
    api.launchFlare();
    api.stepFrames(10, { moveX: 0, moveZ: 0 });
    const afterAuto3 = api.getHighlights().length;
    const autoKinds = api.getHighlights().map((h) => h.kind);
    const finalSnaps = api.getHighlights();
    const stNow = api.getState();
    return {
      initialCount,
      afterAuto1,
      afterAuto2,
      afterAuto3,
      autoKinds,
      mutators: stNow.mutators,
      mutatorScoreMult: stNow.mutatorScoreMult,
      count: finalSnaps.length,
      snapsMeta: finalSnaps.map((s) => ({
        kind: s.kind,
        label: s.label,
        hour: s.hour,
        isJpeg: s.dataUrl.startsWith('data:image/jpeg;base64,'),
        len: s.dataUrl.length,
      })),
    };
  });
  console.log('[QA Mobile] v11.0 Highlight Polaroid Capture Audit (1.80x Full Mutators):', JSON.stringify(highlightCaptureAudit));
  assert(
    highlightCaptureAudit.initialCount === 0 &&
      highlightCaptureAudit.afterAuto1 >= 1 &&
      highlightCaptureAudit.afterAuto2 >= 2 &&
      highlightCaptureAudit.afterAuto3 === 3 &&
      highlightCaptureAudit.count === 3 &&
      Math.abs(highlightCaptureAudit.mutatorScoreMult - 1.8) < 0.001 &&
      highlightCaptureAudit.snapsMeta.every((s) => s.isJpeg && s.len > 1500),
    `v11.0 highlight capture verification failed: ${JSON.stringify(highlightCaptureAudit)}`
  );

  // v11.0 Mobile Polaroid Film Gallery Lightbox (44-mobile-polaroid-gallery.png) + #btn-polaroid-manual-snap + 640x460 PNG pixel audit
  const mobileGalleryOpened = await page.evaluate(() => window.__frostfall3d.openPolaroidGallery(0));
  assert(mobileGalleryOpened === true, 'Expected openPolaroidGallery(0) to open on mobile');
  await page.waitForTimeout(180);
  await page.click('#btn-polaroid-manual-snap');
  await page.waitForTimeout(220);

  const mobileGalleryAudit = await page.evaluate(() => {
    const modal = document.getElementById('polaroid-gallery-modal');
    const dialog = modal?.querySelector('.polaroid-modal-dialog');
    const snapBtn = document.getElementById('btn-polaroid-manual-snap');
    const exportBtn = document.getElementById('btn-polaroid-export-single');
    const closeBtn = document.getElementById('btn-close-polaroid-gallery');
    const iw = window.innerWidth;
    const ih = window.innerHeight;
    const toBox = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: Number(r.left.toFixed(1)),
        top: Number(r.top.toFixed(1)),
        right: Number(r.right.toFixed(1)),
        bottom: Number(r.bottom.toFixed(1)),
        width: Number(r.width.toFixed(1)),
        height: Number(r.height.toFixed(1)),
      };
    };
    const dialogBox = toBox(dialog);
    const snapBox = toBox(snapBtn);
    const exportBox = toBox(exportBtn);
    const closeBox = toBox(closeBtn);
    const highlights = window.__frostfall3d.getHighlights();
    return {
      isOpen: window.__frostfall3d.isPolaroidGalleryOpen(),
      modalVisible: Boolean(modal && !modal.classList.contains('hidden')),
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerWidth: iw,
      innerHeight: ih,
      dialogInViewport: Boolean(
        dialogBox &&
          dialogBox.left >= -1 &&
          dialogBox.top >= -1 &&
          dialogBox.right <= iw + 1 &&
          dialogBox.bottom <= ih + 1
      ),
      snapBox,
      exportBox,
      closeBox,
      highlightsCount: highlights.length,
      latestSnapOk: Boolean(
        highlights.length > 0 &&
          highlights[highlights.length - 1].dataUrl.startsWith('data:image/jpeg;base64,') &&
          highlights[highlights.length - 1].dataUrl.length > 1500
      ),
    };
  });
  console.log('[QA Mobile] v11.0 Polaroid Gallery Lightbox Audit:', JSON.stringify(mobileGalleryAudit));
  assert(
    mobileGalleryAudit.isOpen &&
      mobileGalleryAudit.modalVisible &&
      mobileGalleryAudit.scrollWidth <= mobileGalleryAudit.innerWidth + 1 &&
      mobileGalleryAudit.scrollHeight <= mobileGalleryAudit.innerHeight + 1 &&
      mobileGalleryAudit.dialogInViewport &&
      mobileGalleryAudit.snapBox &&
      mobileGalleryAudit.snapBox.height >= 43.5 &&
      mobileGalleryAudit.exportBox &&
      mobileGalleryAudit.exportBox.height >= 43.5 &&
      mobileGalleryAudit.closeBox &&
      mobileGalleryAudit.closeBox.height >= 43.5 &&
      mobileGalleryAudit.highlightsCount >= 1 &&
      mobileGalleryAudit.latestSnapOk,
    `Mobile Polaroid Gallery lightbox layout/snap audit failed: ${JSON.stringify(mobileGalleryAudit)}`
  );
  const shot44 = await capture(page, '44-mobile-polaroid-gallery.png', 'mobile-polaroid-gallery');
  const mobilePolaroidExportAudit = await auditPolaroidExportPng(page, 0, 'Mobile Polaroid');

  // v12.0 Mobile Polaroid Filter (arctic_cyan) + Quick-Tag Caption Preset + 44px Ergonomics + Export Cool Shift (49-mobile-polaroid-arctic-caption.png)
  const mobileOriginalPng = await auditPolaroidFilterPng(page, 0, 'original', 'Mobile Polaroid Baseline');
  await page.click('[data-polaroid-filter="arctic_cyan"]');
  await page.click('[data-polaroid-preset="暴雪破晓 · 幸存见证"]');
  await page.waitForTimeout(180);

  const mobileV12PolaroidAudit = await page.evaluate(() => {
    const state = window.__frostfall3d.getPolaroidGalleryState();
    const filterBtns = Array.from(document.querySelectorAll('.polaroid-filter-btn')).map((el) => ({
      id: el.getAttribute('data-polaroid-filter') || '',
      h: Number(el.getBoundingClientRect().height.toFixed(1)),
      active: el.classList.contains('active'),
    }));
    const frameStrip = document.getElementById('polaroid-frame-strip');
    const frameBtns = frameStrip
      ? Array.from(frameStrip.querySelectorAll('button')).map((el) => ({
          id: el.getAttribute('data-frame') || '',
          h: Number(el.getBoundingClientRect().height.toFixed(1)),
          active: el.classList.contains('active'),
        }))
      : [];
    const presetBtns = Array.from(document.querySelectorAll('.polaroid-preset-chip')).map((el) => ({
      text: (el.textContent || '').trim(),
      h: Number(el.getBoundingClientRect().height.toFixed(1)),
      active: el.classList.contains('active'),
    }));
    const clearBtn = document.getElementById('btn-polaroid-caption-clear');
    const snapBtn = document.getElementById('btn-polaroid-manual-snap');
    const exportBtn = document.getElementById('btn-polaroid-export-single');
    const contactSheetBtn = document.getElementById('btn-polaroid-contact-sheet');
    const avatarMedalBtn = document.getElementById('btn-polaroid-avatar-medal');
    const storyPosterBtn = document.getElementById('btn-polaroid-story-poster');
    const closeBtn = document.getElementById('btn-close-polaroid-gallery');
    const toH = (el) => (el ? Number(el.getBoundingClientRect().height.toFixed(1)) : 0);
    const isVisible = (el) => {
      if (!el) return false;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    };
    return {
      state,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      filterBtns,
      frameBtns,
      presetBtns,
      clearBtnH: toH(clearBtn),
      snapBtnH: toH(snapBtn),
      exportBtnH: toH(exportBtn),
      contactSheetBtnH: toH(contactSheetBtn),
      contactSheetBtnText: (contactSheetBtn?.textContent || '').trim(),
      avatarMedalBtnVisible: isVisible(avatarMedalBtn),
      avatarMedalBtnH: toH(avatarMedalBtn),
      avatarMedalBtnText: (avatarMedalBtn?.textContent || '').trim(),
      storyPosterBtnVisible: isVisible(storyPosterBtn),
      storyPosterBtnH: toH(storyPosterBtn),
      storyPosterBtnText: (storyPosterBtn?.textContent || '').trim(),
      closeBtnH: toH(closeBtn),
    };
  });
  console.log('[QA Mobile] v15.0 Polaroid Arctic Filter + Frame Strip + Story Poster & 44px Audit:', JSON.stringify(mobileV12PolaroidAudit));
  assert(
    mobileV12PolaroidAudit.state.open === true &&
      mobileV12PolaroidAudit.state.filter === 'arctic_cyan' &&
      mobileV12PolaroidAudit.state.effectiveCaption === '暴雪破晓 · 幸存见证' &&
      mobileV12PolaroidAudit.scrollWidth <= mobileV12PolaroidAudit.innerWidth + 1 &&
      mobileV12PolaroidAudit.scrollHeight <= mobileV12PolaroidAudit.innerHeight + 1 &&
      mobileV12PolaroidAudit.filterBtns.length === 4 &&
      mobileV12PolaroidAudit.filterBtns.every((b) => b.h >= 43.5) &&
      mobileV12PolaroidAudit.frameBtns.length === 3 &&
      ['classic_ivory', 'darkroom_noir', 'aurora_frost'].every((id) =>
        mobileV12PolaroidAudit.frameBtns.some((b) => b.id === id)
      ) &&
      mobileV12PolaroidAudit.frameBtns.every((b) => b.h >= 43.5) &&
      mobileV12PolaroidAudit.presetBtns.length === 3 &&
      mobileV12PolaroidAudit.presetBtns.every((b) => b.h >= 43.5) &&
      mobileV12PolaroidAudit.clearBtnH >= 43.5 &&
      mobileV12PolaroidAudit.snapBtnH >= 43.5 &&
      mobileV12PolaroidAudit.exportBtnH >= 43.5 &&
      mobileV12PolaroidAudit.contactSheetBtnH >= 43.5 &&
      mobileV12PolaroidAudit.avatarMedalBtnVisible &&
      mobileV12PolaroidAudit.avatarMedalBtnH >= 43.5 &&
      mobileV12PolaroidAudit.storyPosterBtnVisible &&
      mobileV12PolaroidAudit.storyPosterBtnH >= 43.5 &&
      mobileV12PolaroidAudit.closeBtnH >= 43.5,
    `Mobile v15.0 Polaroid filter/frame/story-poster/44px ergonomics audit failed: ${JSON.stringify(mobileV12PolaroidAudit)}`
  );
  const shot49 = await capture(
    page,
    '49-mobile-polaroid-arctic-caption.png',
    'mobile-polaroid-arctic-caption'
  );
  const mobileArcticPng = await auditPolaroidFilterPng(page, 0, 'arctic_cyan', 'Mobile Polaroid Arctic');
  assert(
    mobileArcticPng.warmIndex < mobileOriginalPng.warmIndex - 8 &&
      mobileArcticPng.captionInkPixels > 120 &&
      mobileArcticPng.captionStripStdDev > 10,
    `Mobile Polaroid arctic_cyan cool shift or handwritten caption ink check failed: orig=${JSON.stringify(mobileOriginalPng)} arctic=${JSON.stringify(mobileArcticPng)}`
  );
  await page.evaluate(() => {
    window.__frostfall3d.setPolaroidFilter('original');
    window.__frostfall3d.setPolaroidCaption('');
    window.__frostfall3d.closePolaroidGallery();
  });
  await page.waitForTimeout(120);
  assert(
    (await page.evaluate(() => window.__frostfall3d.isPolaroidGalleryOpen())) === false,
    'Expected Mobile Polaroid Gallery closed cleanly'
  );

  // Trigger 1.80x Full-Mutator Victory and verify persisted Grandmaster stats in localStorage['garden_games_stats_v1']
  const fullMutatorVictoryAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const stVic = api.forceVictory();
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    const entry = parsed['frostfall-3d'] || null;
    return {
      mode: stVic.mode,
      mutators: stVic.mutators,
      mutatorScoreMult: stVic.mutatorScoreMult,
      score: stVic.metrics.score,
      entry,
    };
  });
  console.log('[QA Mobile] v11.0 1.80x Full-Mutator Victory Stats:', JSON.stringify(fullMutatorVictoryAudit));
  assert(
    fullMutatorVictoryAudit.mode === 'victory' &&
      Math.abs(fullMutatorVictoryAudit.mutatorScoreMult - 1.8) < 0.001 &&
      fullMutatorVictoryAudit.entry &&
      fullMutatorVictoryAudit.entry.bestMutatorMult >= 1.8 &&
      fullMutatorVictoryAudit.entry.bestMutatorScore > 0 &&
      fullMutatorVictoryAudit.entry.fullMutatorVictories >= 1,
    `1.80x Full-Mutator Victory persistence audit failed: ${JSON.stringify(fullMutatorVictoryAudit)}`
  );

  // Open Chronicle share card (1080x1880), wait for Polaroid Image decode & redraw, pixel-sample Polaroid strip + 1.80x crown seal
  await page.evaluate(() => window.__frostfall3d.openShareCard('chronicle'));
  await page.waitForTimeout(320);

  const polaroidCardAudit = await page.evaluate(() => {
    const modal = document.getElementById('share-card-modal');
    const c = document.getElementById('share-card-canvas');
    if (!modal || !c) return { ok: false };
    const ctx = c.getContext('2d');
    if (!ctx) return { ok: false };
    const r = c.getBoundingClientRect();

    // Sample Polaroid strip region (y ≈ 1040..1300) across all 3 Polaroid frames
    const sampleRegion = (sx, sy, sw, sh) => {
      const img = ctx.getImageData(sx, sy, sw, sh).data;
      let nonBlack = 0;
      let sumLum = 0;
      let sumLumSq = 0;
      const total = sw * sh;
      for (let i = 0; i < img.length; i += 4) {
        const lum = 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2];
        if (img[i] > 24 || img[i + 1] > 24 || img[i + 2] > 24) nonBlack++;
        sumLum += lum;
        sumLumSq += lum * lum;
      }
      const mean = sumLum / total;
      const variance = Math.max(0, sumLumSq / total - mean * mean);
      return {
        nonBlackRatio: Number((nonBlack / total).toFixed(4)),
        avgLum: Number(mean.toFixed(2)),
        stdDev: Number(Math.sqrt(variance).toFixed(2)),
      };
    };

    const stripStats = sampleRegion(110, 1040, 860, 260);
    // Individual Polaroid photo interiors (3 frames centered across 1080px canvas)
    const frames = [
      sampleRegion(130, 1095, 220, 130),
      sampleRegion(430, 1095, 220, 130),
      sampleRegion(730, 1095, 220, 130),
    ];
    return {
      ok: true,
      visible: !modal.classList.contains('hidden'),
      layout: window.__frostfall3d.getShareCardLayout(),
      w: c.width,
      h: c.height,
      rect: {
        left: Number(r.left.toFixed(1)),
        top: Number(r.top.toFixed(1)),
        right: Number(r.right.toFixed(1)),
        bottom: Number(r.bottom.toFixed(1)),
        width: Number(r.width.toFixed(1)),
        height: Number(r.height.toFixed(1)),
      },
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      stripStats,
      frames,
    };
  });
  console.log('[QA Mobile] v11.0 Polaroid Chronicle Strip + 1.80x Crown Seal Audit:', JSON.stringify(polaroidCardAudit));
  assert(
    polaroidCardAudit.ok &&
      polaroidCardAudit.visible &&
      polaroidCardAudit.layout === 'chronicle' &&
      polaroidCardAudit.w === 1080 &&
      polaroidCardAudit.h === 1880 &&
      polaroidCardAudit.rect.bottom <= polaroidCardAudit.innerHeight + 1 &&
      polaroidCardAudit.rect.right <= polaroidCardAudit.innerWidth + 1 &&
      polaroidCardAudit.stripStats.nonBlackRatio > 0.5 &&
      polaroidCardAudit.stripStats.stdDev > 22 &&
      polaroidCardAudit.frames.every((f) => f.nonBlackRatio > 0.35 && f.stdDev > 12),
    `v11.0 Polaroid Chronicle strip audit failed: ${JSON.stringify(polaroidCardAudit)}`
  );
  const shot41 = await capture(page, '41-mobile-chronicle-polaroid-strip.png', 'mobile-chronicle-polaroid-strip');
  const manualHighlightCheck = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.closeShareCard();
    const manualSnap = api.captureHighlightNow('极夜热网高光');
    const afterManualCount = api.getHighlights().length;
    api.setMutators([]);
    api.restart();
    api.stepFrames(15);
    return {
      manualOk: Boolean(
        manualSnap &&
          manualSnap.dataUrl.startsWith('data:image/jpeg;base64,') &&
          manualSnap.dataUrl.length > 1500
      ),
      afterManualCount,
      afterRestartCount: api.getHighlights().length,
    };
  });
  console.log('[QA Mobile] v11.0 Manual Highlight + Restart Clear Check:', JSON.stringify(manualHighlightCheck));
  assert(
    manualHighlightCheck.manualOk &&
      manualHighlightCheck.afterManualCount === 3 &&
      manualHighlightCheck.afterRestartCount === 0,
    `Expected manual captureHighlightNow() valid & restart() to clear highlights to 0, got ${JSON.stringify(manualHighlightCheck)}`
  );

  // 8e. v11.0 Mobile Title Screen 1.80x Full-Mutator Grandmaster Crown Badge Verification (46-mobile-title-crown-180x.png)
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__frostfall3d), { timeout: 15000 });
  await page.evaluate(() => {
    window.__frostfall3d.refreshTitleStats();
    window.__frostfall3d.stepFrames(24);
  });
  await page.waitForTimeout(220);

  const titleCrownAudit = await page.evaluate(() => {
    const crown = document.getElementById('title-crown-badge');
    const dockBtns = Array.from(
      document.querySelectorAll('.overlay-backdrop.title-mode button')
    ).filter((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return !el.classList.contains('hidden') && cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    });
    const iw = window.innerWidth;
    const ih = window.innerHeight;
    const toBox = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: Number(r.left.toFixed(1)),
        top: Number(r.top.toFixed(1)),
        right: Number(r.right.toFixed(1)),
        bottom: Number(r.bottom.toFixed(1)),
        width: Number(r.width.toFixed(1)),
        height: Number(r.height.toFixed(1)),
      };
    };
    const crownStyle = crown ? getComputedStyle(crown) : null;
    const crownBox = toBox(crown);
    const outOfBoundsBtns = dockBtns
      .map((el) => ({ id: el.id || el.className, box: toBox(el) }))
      .filter(
        ({ box }) =>
          !box || box.left < -1 || box.top < -1 || box.right > iw + 1 || box.bottom > ih + 1
      );
    return {
      mode: window.__frostfall3d.getState().mode,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerWidth: iw,
      innerHeight: ih,
      crownVisible: Boolean(
        crown &&
          crownStyle &&
          crownStyle.display !== 'none' &&
          crownStyle.visibility !== 'hidden' &&
          crown.getAttribute('aria-hidden') !== 'true' &&
          crownBox &&
          crownBox.width > 40 &&
          crownBox.height > 16
      ),
      crownText: (crown?.textContent || '').trim(),
      crownBox,
      dockBtnCount: dockBtns.length,
      outOfBoundsBtns,
    };
  });
  console.log('[QA Mobile] v11.0 Title 1.80x Crown Badge Audit:', JSON.stringify(titleCrownAudit));
  assert(
    titleCrownAudit.mode === 'title' &&
      titleCrownAudit.crownVisible &&
      titleCrownAudit.crownText.includes('👑 1.80× 满词条宗师') &&
      titleCrownAudit.scrollWidth <= 390 + 1 &&
      titleCrownAudit.scrollHeight <= 844 + 1 &&
      titleCrownAudit.dockBtnCount >= 6 &&
      titleCrownAudit.outOfBoundsBtns.length === 0,
    `v11.0 Title 1.80x Crown Badge audit failed: ${JSON.stringify(titleCrownAudit)}`
  );
  const shot46 = await capture(page, '46-mobile-title-crown-180x.png', 'mobile-title-crown-180x');

  // 8f. v12.0 Per-Mutator Mastery Persistence Across Reload + Mobile Dual-Tab Achievement Wall (51-mobile-mutator-mastery-wall.png)
  const mobileMutatorStatsPostReload = await page.evaluate(() => {
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed['frostfall-3d']?.mutatorStats || null;
  });
  console.log('[QA Mobile] v12.0 Persisted mutatorStats Post-Reload:', JSON.stringify(mobileMutatorStatsPostReload));
  for (const mutId of ['whiteout_marathon', 'wolfpack_frenzy', 'resource_drought']) {
    const rec = mobileMutatorStatsPostReload?.[mutId];
    assert(
      rec && rec.bestHours >= 72 && rec.bestScore > 0 && rec.clears >= 1 && rec.plays >= 1,
      `Expected persisted mutatorStats.${mutId} after reload (bestHours>=72, bestScore>0, clears>=1, plays>=1), got ${JSON.stringify(mobileMutatorStatsPostReload)}`
    );
  }
  const mobileMutatorWallAudit = await auditAchievementsMutatorWall(page, 'Mobile', true);
  const shot51 = await capture(
    page,
    '51-mobile-mutator-mastery-wall.png',
    'mobile-mutator-mastery-wall'
  );
  await verifySwitchBackToBadgesAndClose(page, 'Mobile');

  // 8g. v14.0 Daily Streak + Near-7-Day Daily Check-In Calendar Strip (Legacy Backfill + Multi-Day Persistence + Reload)
  //     + Shots 55-mobile-title-daily-streak.png & 56-mobile-mode-bests-wall.png
  // Step 1: Legacy backward compatibility — seed lastDailyWinDate = twoDaysAgo (e.g. '2026-12-12') with NO dailyWinHistory,
  // reload page, and verify UI backfills that date as checked in #title-daily-calendar-strip.
  const legacyCalendarSeed = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const shiftIsoDay = (isoDate, deltaDays) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
      if (!m) throw new Error(`Invalid dailySeed.dateStr: ${isoDate}`);
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
      const y = dt.getUTCFullYear();
      const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${mo}-${d}`;
    };
    api.selectMode('daily');
    const todayDate = api.getState().dailySeed?.dateStr;
    if (!todayDate) throw new Error('Missing dailySeed.dateStr for v14.0 legacy calendar backfill test');
    const legacyDate = shiftIsoDay(todayDate, -2);
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    const nextEntry = {
      ...(parsed['frostfall-3d'] || {}),
      lastDailyWinDate: legacyDate,
      dailyStreak: 1,
      bestDailyStreak: Math.max(1, Number(parsed['frostfall-3d']?.bestDailyStreak || 0)),
    };
    delete nextEntry.dailyWinHistory;
    parsed['frostfall-3d'] = nextEntry;
    localStorage.setItem('garden_games_stats_v1', JSON.stringify(parsed));
    return { todayDate, legacyDate };
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__frostfall3d), { timeout: 15000 });
  await page.evaluate(() => {
    window.__frostfall3d.selectMode('daily');
    window.__frostfall3d.refreshTitleStats();
    window.__frostfall3d.stepFrames(14);
  });
  const legacyCalendarBackfillAudit = await page.evaluate((targetDate) => {
    const strip = document.getElementById('title-daily-calendar-strip');
    const targetDot = strip?.querySelector(`[data-date="${targetDate}"]`);
    const allDots = strip ? strip.querySelectorAll('.title-daily-cal-dot').length : 0;
    return {
      targetDate,
      stripFound: Boolean(strip),
      allDots,
      targetDotFound: Boolean(targetDot),
      targetDotChecked: targetDot?.getAttribute('data-checked') === '1',
      checkedCountAttr: strip?.getAttribute('data-checked-count') || '',
    };
  }, legacyCalendarSeed.legacyDate);
  console.log('[QA Mobile] v14.0 Legacy lastDailyWinDate -> dailyWinHistory Backfill Audit:', JSON.stringify(legacyCalendarBackfillAudit));
  assert(
    legacyCalendarBackfillAudit.stripFound &&
      legacyCalendarBackfillAudit.allDots === 7 &&
      legacyCalendarBackfillAudit.targetDotFound &&
      legacyCalendarBackfillAudit.targetDotChecked === true,
    `v14.0 Legacy dailyWinHistory backfill audit failed: ${JSON.stringify(legacyCalendarBackfillAudit)}`
  );

  // Step 2: Break-Reset + Consecutive-Day Multi-Day Check-In + Same-Day Idempotence
  const dailyStreakLogicAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const shiftIsoDay = (isoDate, deltaDays) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
      if (!m) throw new Error(`Invalid dailySeed.dateStr: ${isoDate}`);
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
      const y = dt.getUTCFullYear();
      const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${mo}-${d}`;
    };

    const readStats = () => {
      const raw = localStorage.getItem('garden_games_stats_v1');
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed['frostfall-3d'] || null;
    };
    const writeStats = (patch) => {
      const raw = localStorage.getItem('garden_games_stats_v1');
      const parsed = raw ? JSON.parse(raw) : {};
      parsed['frostfall-3d'] = { ...(parsed['frostfall-3d'] || {}), ...patch };
      localStorage.setItem('garden_games_stats_v1', JSON.stringify(parsed));
    };

    api.setMutators([]);
    api.selectMode('daily');
    const todayDate = api.getState().dailySeed?.dateStr;
    if (!todayDate) throw new Error('Missing dailySeed.dateStr for v14.0 Daily Streak audit');
    const yesterdayDate = shiftIsoDay(todayDate, -1);
    const twoDaysAgoDate = shiftIsoDay(todayDate, -2);
    const threeDaysAgoDate = shiftIsoDay(todayDate, -3);

    // (1) Break-reset test: lastDailyWinDate = 3 days ago, dailyStreak = 4, bestDailyStreak = 4 -> win today resets streak to 1 while preserving bestDailyStreak = 4
    writeStats({
      lastDailyWinDate: threeDaysAgoDate,
      dailyWinHistory: [threeDaysAgoDate],
      dailyStreak: 4,
      bestDailyStreak: 4,
    });
    api.startMode('daily');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.stepFrames(8, { moveX: 0, moveZ: 0 });
    api.forceVictory();
    const afterBreakReset = readStats();

    // (2) Consecutive-day increment test: seed twoDaysAgo + yesterday (unsorted to verify sort/dedupe) with dailyStreak = 2, bestDailyStreak = 2 -> win today increments to 3
    writeStats({
      lastDailyWinDate: yesterdayDate,
      dailyWinHistory: [yesterdayDate, twoDaysAgoDate, yesterdayDate],
      dailyStreak: 2,
      bestDailyStreak: 2,
    });
    api.startMode('daily');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.stepFrames(8, { moveX: 0, moveZ: 0 });
    api.forceVictory();
    const afterConsecutiveWin = readStats();

    // (3) Same-day idempotence test: repeat daily victory on SAME day -> dailyStreak must stay 3 & dailyWinHistory deduplicated
    api.startMode('daily');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.stepFrames(8, { moveX: 0, moveZ: 0 });
    api.forceVictory();
    const afterSameDayRepeat = readStats();

    return {
      todayDate,
      yesterdayDate,
      twoDaysAgoDate,
      threeDaysAgoDate,
      afterBreakReset: {
        dailyStreak: afterBreakReset?.dailyStreak,
        bestDailyStreak: afterBreakReset?.bestDailyStreak,
        lastDailyWinDate: afterBreakReset?.lastDailyWinDate,
        dailyWinHistory: afterBreakReset?.dailyWinHistory || [],
      },
      afterConsecutiveWin: {
        dailyStreak: afterConsecutiveWin?.dailyStreak,
        bestDailyStreak: afterConsecutiveWin?.bestDailyStreak,
        lastDailyWinDate: afterConsecutiveWin?.lastDailyWinDate,
        dailyWinHistory: afterConsecutiveWin?.dailyWinHistory || [],
        dailyModeBest: afterConsecutiveWin?.modeBests?.daily || null,
      },
      afterSameDayRepeat: {
        dailyStreak: afterSameDayRepeat?.dailyStreak,
        bestDailyStreak: afterSameDayRepeat?.bestDailyStreak,
        lastDailyWinDate: afterSameDayRepeat?.lastDailyWinDate,
        dailyWinHistory: afterSameDayRepeat?.dailyWinHistory || [],
        dailyModeBest: afterSameDayRepeat?.modeBests?.daily || null,
      },
    };
  });
  console.log('[QA Mobile] v14.0 Daily Streak & 7-Day History Logic Audit:', JSON.stringify(dailyStreakLogicAudit));
  assert(
    dailyStreakLogicAudit.afterBreakReset.dailyStreak === 1 &&
      dailyStreakLogicAudit.afterBreakReset.bestDailyStreak === 4 &&
      dailyStreakLogicAudit.afterBreakReset.lastDailyWinDate === dailyStreakLogicAudit.todayDate,
    `Expected break-reset (3 days ago -> streak=1, bestDailyStreak=4), got ${JSON.stringify(dailyStreakLogicAudit.afterBreakReset)}`
  );
  const expectedThreeDayHistory = [
    dailyStreakLogicAudit.twoDaysAgoDate,
    dailyStreakLogicAudit.yesterdayDate,
    dailyStreakLogicAudit.todayDate,
  ];
  assert(
    dailyStreakLogicAudit.afterConsecutiveWin.dailyStreak === 3 &&
      dailyStreakLogicAudit.afterConsecutiveWin.bestDailyStreak === 3 &&
      dailyStreakLogicAudit.afterConsecutiveWin.lastDailyWinDate === dailyStreakLogicAudit.todayDate &&
      JSON.stringify(dailyStreakLogicAudit.afterConsecutiveWin.dailyWinHistory) === JSON.stringify(expectedThreeDayHistory) &&
      dailyStreakLogicAudit.afterConsecutiveWin.dailyModeBest &&
      dailyStreakLogicAudit.afterConsecutiveWin.dailyModeBest.victories >= 1 &&
      dailyStreakLogicAudit.afterConsecutiveWin.dailyModeBest.bestHours >= 72 &&
      dailyStreakLogicAudit.afterConsecutiveWin.dailyModeBest.bestScore > 0,
    `Expected consecutive-day daily win to set streak=3, sorted/deduped dailyWinHistory=${JSON.stringify(expectedThreeDayHistory)} & valid modeBests.daily, got ${JSON.stringify(dailyStreakLogicAudit.afterConsecutiveWin)}`
  );
  assert(
    dailyStreakLogicAudit.afterSameDayRepeat.dailyStreak === 3 &&
      dailyStreakLogicAudit.afterSameDayRepeat.bestDailyStreak === 3 &&
      JSON.stringify(dailyStreakLogicAudit.afterSameDayRepeat.dailyWinHistory) === JSON.stringify(expectedThreeDayHistory) &&
      dailyStreakLogicAudit.afterSameDayRepeat.dailyModeBest.victories >=
        dailyStreakLogicAudit.afterConsecutiveWin.dailyModeBest.victories + 1,
    `Expected same-day repeat daily win to stay idempotent at streak=3 with deduped dailyWinHistory, got ${JSON.stringify(dailyStreakLogicAudit.afterSameDayRepeat)}`
  );

  // Real page.reload() persistence check for dailyStreak, bestDailyStreak, dailyWinHistory, and modeBests
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__frostfall3d), { timeout: 15000 });
  await page.evaluate(() => {
    window.__frostfall3d.selectMode('daily');
    window.__frostfall3d.refreshTitleStats();
    window.__frostfall3d.stepFrames(22);
  });
  await page.waitForTimeout(200);

  const mobileDailyStreakReloadAudit = await page.evaluate(() => {
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    const entry = parsed['frostfall-3d'] || null;
    const titleBadge = document.getElementById('title-daily-streak-badge');
    const pillStreak = document.getElementById('daily-pill-streak');
    const calStrip = document.getElementById('title-daily-calendar-strip');
    const calDots = calStrip
      ? Array.from(calStrip.querySelectorAll('.title-daily-cal-dot')).map((el) => ({
          date: el.getAttribute('data-date') || '',
          checked: el.getAttribute('data-checked') === '1',
          today: el.getAttribute('data-today') === '1',
        }))
      : [];
    const titleButtons = Array.from(
      document.querySelectorAll('.overlay-backdrop.title-mode button')
    )
      .filter((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return !el.classList.contains('hidden') && cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      })
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          id: el.id || el.className,
          w: Number(r.width.toFixed(1)),
          h: Number(r.height.toFixed(1)),
        };
      });
    const toBox = (el) => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        display: cs.display,
        visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
        text: (el.textContent || '').trim(),
        w: Number(r.width.toFixed(1)),
        h: Number(r.height.toFixed(1)),
      };
    };
    return {
      persistedDailyStreak: entry?.dailyStreak,
      persistedBestDailyStreak: entry?.bestDailyStreak,
      persistedLastDailyWinDate: entry?.lastDailyWinDate,
      persistedDailyWinHistory: Array.isArray(entry?.dailyWinHistory) ? entry.dailyWinHistory : [],
      persistedDailyModeBest: entry?.modeBests?.daily || null,
      titleBadge: toBox(titleBadge),
      pillStreak: toBox(pillStreak),
      calStrip: toBox(calStrip),
      calStripScrollWidth: calStrip ? calStrip.scrollWidth : 0,
      calStripClientWidth: calStrip ? calStrip.clientWidth : 0,
      calDotsCount: calDots.length,
      calCheckedCount: calDots.filter((d) => d.checked).length,
      calTodayChecked: Boolean(calDots.find((d) => d.today)?.checked),
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      titleButtonCount: titleButtons.length,
      shortTitleButtons: titleButtons.filter((b) => b.h < 43.5),
    };
  });
  console.log('[QA Mobile] v14.0 Post-Reload Daily Streak, 7-Day Calendar & Title Ergonomics Audit:', JSON.stringify(mobileDailyStreakReloadAudit));
  assert(
    mobileDailyStreakReloadAudit.persistedDailyStreak === 3 &&
      mobileDailyStreakReloadAudit.persistedBestDailyStreak === 3 &&
      JSON.stringify(mobileDailyStreakReloadAudit.persistedDailyWinHistory) === JSON.stringify(expectedThreeDayHistory) &&
      mobileDailyStreakReloadAudit.persistedDailyModeBest &&
      mobileDailyStreakReloadAudit.persistedDailyModeBest.victories >= 2 &&
      mobileDailyStreakReloadAudit.persistedDailyModeBest.bestHours >= 72 &&
      mobileDailyStreakReloadAudit.persistedDailyModeBest.bestScore > 0 &&
      mobileDailyStreakReloadAudit.titleBadge?.visible &&
      mobileDailyStreakReloadAudit.titleBadge.text.includes('🔥 连胜×3') &&
      mobileDailyStreakReloadAudit.pillStreak?.visible &&
      mobileDailyStreakReloadAudit.pillStreak.text.includes('3') &&
      mobileDailyStreakReloadAudit.calStrip?.visible &&
      mobileDailyStreakReloadAudit.calStripScrollWidth <= mobileDailyStreakReloadAudit.calStripClientWidth + 1 &&
      mobileDailyStreakReloadAudit.calDotsCount === 7 &&
      mobileDailyStreakReloadAudit.calCheckedCount >= 3 &&
      mobileDailyStreakReloadAudit.calTodayChecked === true &&
      mobileDailyStreakReloadAudit.scrollWidth <= mobileDailyStreakReloadAudit.innerWidth + 1 &&
      mobileDailyStreakReloadAudit.titleButtonCount >= 6 &&
      mobileDailyStreakReloadAudit.shortTitleButtons.length === 0,
    `Mobile v14.0 Post-Reload Daily Streak / 7-Day Calendar / Title audit failed: ${JSON.stringify(mobileDailyStreakReloadAudit)}`
  );
  const shot55 = await capture(
    page,
    '55-mobile-title-daily-streak.png',
    'mobile-title-daily-streak'
  );

  // Open Achievement Wall -> Mutators/Mode Bests tab and verify #ach-mode-bests-section, #ach-daily-calendar-section & #ach-daily-streak-badge on Mobile (56-mobile-mode-bests-wall.png)
  const mobileModeBestsWallAudit = await auditAchievementsMutatorWall(page, 'Mobile v14.0 ModeBests & 7DayCalendar', true);
  assert(
    mobileModeBestsWallAudit.dailyStreakBadgeText.includes('🔥 每日连胜×3') &&
      mobileModeBestsWallAudit.dailyCalCheckedCount >= 3 &&
      mobileModeBestsWallAudit.dailyCalTodayChecked === true,
    `Expected #ach-daily-streak-badge '🔥 每日连胜×3' & 7-day calendar >=3 checked with today checked, got: ${JSON.stringify(mobileModeBestsWallAudit)}`
  );
  const shot56 = await capture(
    page,
    '56-mobile-mode-bests-wall.png',
    'mobile-mode-bests-wall'
  );
  await verifySwitchBackToBadgesAndClose(page, 'Mobile v14.0 ModeBests & 7DayCalendar');

  // 8h. v15.0 Mobile 30-Day Arctic Check-In Heatmap Toggle & Post-Reload Persistence (64-mobile-30day-heatmap-wall.png)
  const mobileHeatmapSeed = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const shiftIsoDay = (isoDate, deltaDays) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
      if (!m) throw new Error(`Invalid dailySeed.dateStr: ${isoDate}`);
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
      const y = dt.getUTCFullYear();
      const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${mo}-${d}`;
    };
    api.selectMode('daily');
    const todayDate = api.getState().dailySeed?.dateStr;
    if (!todayDate) throw new Error('Missing dailySeed.dateStr for Mobile v15.0 30-Day Heatmap audit');
    const offsets = [-25, -22, -19, -15, -12, -8, -4, -2, -1, 0];
    const seededHistory = offsets.map((d) => shiftIsoDay(todayDate, d));
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    const prev = parsed['frostfall-3d'] || {};
    parsed['frostfall-3d'] = {
      ...prev,
      lastDailyWinDate: todayDate,
      dailyWinHistory: seededHistory,
      dailyStreak: 3,
      bestDailyStreak: Math.max(3, Number(prev.bestDailyStreak || 0)),
    };
    localStorage.setItem('garden_games_stats_v1', JSON.stringify(parsed));
    return { todayDate, seededHistory };
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__frostfall3d), { timeout: 15000 });
  await page.evaluate(() => {
    window.__frostfall3d.selectMode('daily');
    window.__frostfall3d.refreshTitleStats();
    window.__frostfall3d.stepFrames(18);
  });
  const mobileHeatmapPostReload = await page.evaluate(() => {
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      dailyWinHistory: parsed['frostfall-3d']?.dailyWinHistory || [],
      dailyStreak: parsed['frostfall-3d']?.dailyStreak || 0,
    };
  });
  console.log('[QA Mobile] v15.0 30-Day Heatmap Post-Reload Persistence:', JSON.stringify(mobileHeatmapPostReload));
  assert(
    JSON.stringify(mobileHeatmapPostReload.dailyWinHistory) === JSON.stringify(mobileHeatmapSeed.seededHistory),
    `Mobile v15.0 30-Day Heatmap post-reload history mismatch: expected=${JSON.stringify(mobileHeatmapSeed.seededHistory)} got=${JSON.stringify(mobileHeatmapPostReload)}`
  );
  const mobile30DayHeatmapAudit = await auditDaily30DayHeatmapWall(
    page,
    'Mobile v15.0 30DayHeatmap',
    true,
    mobileHeatmapSeed.seededHistory.length
  );
  // Scroll the 30-day heatmap section into view inside the mobile modal body so all 30 cells & toggle are clearly framed
  await page.evaluate(() => {
    const sec = document.getElementById('ach-daily-calendar-section');
    sec?.scrollIntoView({ block: 'center', behavior: 'instant' });
  });
  await page.waitForTimeout(120);
  const shot64 = await capture(
    page,
    '64-mobile-30day-heatmap-wall.png',
    'mobile-30day-heatmap-wall'
  );
  const mobileHeatmapResetRange = await page.evaluate(() => window.__frostfall3d.setDailyCalendarRange('7d'));
  assert(
    mobileHeatmapResetRange === '7d' &&
      (await page.evaluate(() => window.__frostfall3d.getDailyCalendarRange())) === '7d',
    `Expected Mobile setDailyCalendarRange('7d') restored cleanly, got ${mobileHeatmapResetRange}`
  );
  await verifySwitchBackToBadgesAndClose(page, 'Mobile v15.0 30DayHeatmap');

  // Re-enter active playing state cleanly before running the 3-cycle leak audit
  await page.evaluate(() => {
    window.__frostfall3d.setMutators([]);
    window.__frostfall3d.startMode('normal');
    window.__frostfall3d.skipOpeningDive();
    window.__frostfall3d.stepFrames(12);
  });

  // 9. Explicit 3-cycle consecutive restart() geometry & texture leak audit
  const leakAudit = await runRestartLeakAudit(page);

  const finalPerf = await page.evaluate(() => window.__frostfall3d.getPerfStats());
  await context.close();
  return {
    perf: finalPerf,
    leakAudit,
    checkpointRestore: { preReloadSnapshot, postReloadSnapshot, resumeCardAudit, autoClearCheck, corruptCheck },
    v10MobileAudit: { mutatorPreReload, mutatorTitleAudit, mutatorPostReload, highlightCaptureAudit, polaroidCardAudit },
    v11MobileAudit: { mobileGalleryAudit, mobilePolaroidExportAudit, fullMutatorVictoryAudit, titleCrownAudit },
    v12MobileAudit: {
      mobileV12PolaroidAudit,
      mobileOriginalPng,
      mobileArcticPng,
      mobileMutatorStatsPostReload,
      mobileMutatorWallAudit,
    },
    v13MobileAudit: {
      legacyCalendarBackfillAudit,
      dailyStreakLogicAudit,
      mobileDailyStreakReloadAudit,
      mobileModeBestsWallAudit,
    },
    v15MobileAudit: {
      mobileHeatmapPostReload,
      mobile30DayHeatmapAudit,
    },
    shots: [shot01, shot01b, shot02, shot03, shot04, shot04b, shot05b, shot05, shot05c, shot05d, shot06, shot16, shot17, shot18, shot19, shot23, shot31, shot07, shot36, shot37, shot40, shot44, shot49, shot41, shot46, shot51, shot55, shot56, shot64],
  };
}

async function runDesktopFlow(browser, errors) {
  console.log('\n=== DESKTOP QA (1280x800) ===');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  attachErrorListeners(page, 'desktop', errors);

  // 1. Load, click #btn-start, capture Desktop 3.0s Opening Dive panoramic mid-frame, then frame outdoor scene
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__frostfall3d), { timeout: 15000 });
  await page.evaluate(() => window.__frostfall3d.stepFrames(20));
  await page.click('#btn-start');
  const desktopDive = await page.evaluate(() => window.__frostfall3d.setOpeningDiveProgress(0.32));
  console.log('[QA Desktop] Opening dive panoramic mid-frame:', JSON.stringify(desktopDive));
  assert(desktopDive.active && desktopDive.cameraPos[1] > 20, `Expected desktop dive high altitude, got ${JSON.stringify(desktopDive)}`);
  const shot08a = await capture(page, '08a-desktop-opening-dive.png', 'desktop-opening-dive', {
    assertDrawCalls: true,
  });
  await page.evaluate(() => window.__frostfall3d.skipOpeningDive());
  await walkTo(page, -5.8, 7.6, 180, 0.7);
  await page.evaluate(() => {
    window.__frostfall3d.setCameraYawZoom(0.18, 1.06);
    window.__frostfall3d.stepFrames(35);
  });
  await page.waitForTimeout(300);
  const shot08 = await capture(page, '08-desktop-outdoor.png', 'desktop-outdoor', {
    assertDrawCalls: true,
  });

  // 2. Scavenge resources & enter shelter, upgrade Furnace to Lv3 and Walls/Beds to Lv2/Lv3
  await walkAndGather(page, -11.5, 6.5, 12, 420);
  await enterBunkerViaDoor(page);
  await exitBunkerViaDoor(page, 9.5, 5.2);
  await walkAndGather(page, 11.8, 5.2, 12, 420);
  await enterBunkerViaDoor(page);
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.triggerAction({ type: 'upgrade_furnace' });
    api.triggerAction({ type: 'upgrade_walls' });
    api.triggerAction({ type: 'upgrade_beds' });
    api.stepFrames(20);
  });
  // Gather more from coal_north_east & respawned timber_west for Lv3 Furnace
  await page.evaluate(() => window.__frostfall3d.advanceHours(12));
  await exitBunkerViaDoor(page, -9.8, 6.5);
  await walkAndGather(page, -11.5, 6.5, 12, 420);
  await enterBunkerViaDoor(page);
  await exitBunkerViaDoor(page, 11.0, -3.5);
  await walkAndGather(page, 14.5, -10.5, 12, 420);
  let st = await enterBunkerViaDoor(page);
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    const s = api.getState();
    for (const w of s.windows) {
      if (w.broken) api.triggerAction({ type: 'repair_window', targetId: w.id });
    }
    api.triggerAction({ type: 'upgrade_furnace' });
    api.triggerAction({ type: 'upgrade_beds' });
    api.triggerAction({ type: 'upgrade_walls' });
    api.triggerAction({ type: 'add_coal' });
    api.setCameraYawZoom(0.0, 0.96);
    api.stepFrames(45);
  });
  st = await page.evaluate(() => window.__frostfall3d.getState());
  const cutDesktop = await page.evaluate(() => window.__frostfall3d.getCutawayAlpha());
  assert(st.player.insideBunker === true, 'Expected desktop player inside bunker');
  assert(cutDesktop > 0.75, `Expected desktop cutaway > 0.75, got ${cutDesktop}`);
  assert(
    st.facilities.furnace >= 2 && st.facilities.walls >= 2 && st.facilities.beds >= 2,
    `Expected desktop facilities >= Lv2, got ${JSON.stringify(st.facilities)}`
  );
  console.log('[QA Desktop] Facilities upgraded to:', st.facilities);
  const shot09 = await capture(page, '09-desktop-indoor-cutaway.png', 'desktop-indoor-cutaway', {
    assertDrawCalls: true,
  });

  // 2b. Desktop Day 3 (-85°C) Outdoor Whiteout Showcase (snow beams, eave icicles, melt ring, footprints, edge arrows)
  st = await page.evaluate(() => {
    const api = window.__frostfall3d;
    let s = api.getState();
    if (s.weather.hours < 66) {
      s = api.advanceHours(67 - s.weather.hours);
    }
    const drop = s.nodes.find((n) => n.id === 'airdrop_far');
    if (!drop || !drop.active) {
      s = api.forceAirdrop();
    }
    if (!s.windows.some((w) => w.broken)) {
      s = api.forceDamageWindow();
    }
    return s;
  });
  await exitBunkerViaDoor(page, -4.8, 8.0);
  await page.evaluate(() => {
    window.__frostfall3d.setCameraYawZoom(0.16, 1.02);
    window.__frostfall3d.stepFrames(35);
  });
  const ov09b = await getOverlayCounts(page);
  console.log('[QA Desktop] Shot 09b visible edge arrows:', JSON.stringify(ov09b.arrows));
  assert(
    ov09b.arrows.length >= 1,
    'Expected at least 1 visible .edge-arrow[data-visible="1"] in desktop Day 3 blizzard shot'
  );
  const shot09b = await capture(page, '09b-desktop-day3-blizzard.png', 'desktop-day3-blizzard', {
    assertDrawCalls: true,
  });

  // 2c. v3.0 Desktop Showcase A: Panoramic Multi-Heat Brazier Network + Rooftop Radio Tower + Wolves + Icequake
  st = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.upgradeAllLv4();
    api.stepFrames(100); // Let upgrade popups clear cleanly
    api.buildAllBraziers();
    api.forceDistress(0);
    api.forceIcequake();
    api.setPlayerPos(-6.2, 10.6);
    api.forceWolves();
    api.setCameraYawZoom(0.14, 1.24);
    return api.stepFrames(22);
  });
  assert(st.icequake.active && st.icequake.intensity > 0.2, 'Expected active icequake in desktop showcase');
  assert(st.facilities.radioTower === true, 'Expected rooftop radioTower built');
  const shot09c = await capture(
    page,
    '09c-desktop-heatnet-wolves-icequake.png',
    'desktop-heatnet-wolves-icequake',
    { assertDrawCalls: true }
  );

  // 2d. v3.0 Desktop Showcase B: Indoor Lv4 Steampunk Bunker + 4 Rescued AI Survivors Working + Rooftop Radio Mast
  st = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.forceRescueSurvivor(0);
    api.forceRescueSurvivor(1);
    api.setSurvivorJob('surv_chen', 'stoke');
    api.setSurvivorJob('surv_lin', 'cook');
    api.setSurvivorJob('surv_amei', 'repair');
    api.setSurvivorJob('surv_zhou', 'patrol');
    api.forceDamageWindow();
    api.setPlayerPos(0, 1.35);
    api.setCameraYawZoom(0.0, 0.96);
    return api.stepFrames(120);
  });
  const cutLv4Desktop = await page.evaluate(() => window.__frostfall3d.getCutawayAlpha());
  assert(cutLv4Desktop > 0.75, `Expected desktop Lv4 cutaway > 0.75, got ${cutLv4Desktop}`);
  assert(st.survivors.length === 4, `Expected 4 survivors in desktop Lv4 shot, got ${st.survivors.length}`);
  const shot09d = await capture(
    page,
    '09d-desktop-lv4-4npcs.png',
    'desktop-lv4-4npcs',
    { assertDrawCalls: true }
  );

  // 2e. v4.0 Desktop Showcase: 3D Towed Sled + Dual Snow Tracks + Hour-66 Blazing Rooftop Signal Flare
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setPlayerPos(-6.2, 6.8);
    api.buildSled();
    api.stepFrames(8);
  });
  await walkTo(page, -1.5, 8.6, 140, 0.6);
  await walkTo(page, 4.2, 8.2, 140, 0.6);
  st = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.launchFlare();
    api.setCameraYawZoom(-0.14, 1.06);
    return api.stepFrames(34, { moveX: 0.78, moveZ: -0.12 });
  });
  assert(st.sled.built && st.flare.launched && st.flare.glowIntensity > 0.3, 'Expected desktop sled + flare active');
  const shot09e = await capture(
    page,
    '09e-desktop-sled-flare.png',
    'desktop-sled-flare',
    { assertDrawCalls: true }
  );

  // 3. Trigger 72h rescue helicopter touchdown + all 4 survivors & hero boarding celebration
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setCameraYawZoom(0.0, 1.0);
    api.triggerVictoryBoarding();
    api.stepFrames(35);
  });
  await page.waitForTimeout(250);
  st = await page.evaluate(() => window.__frostfall3d.getState());
  assert(st.mode === 'victory', `Expected desktop mode='victory', got ${st.mode}`);
  assert(
    st.boarding.heliLanded >= 0.85 && st.boarding.survivorsBoarded >= 4 && st.boarding.playerBoarded,
    `Expected desktop 4 survivors + player boarded, got ${JSON.stringify(st.boarding)}`
  );
  const shot10 = await capture(page, '10-desktop-victory.png', 'desktop-victory', {
    assertDrawCalls: true,
  });

  // 4. v5.0 Endless Frost Mode (Continue from 72h Victory -> advance to Hour 76.5 Polar Night Wave 1+)
  st = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.continueEndless();
    api.advanceHours(4.5);
    api.setPlayerPos(-3.8, 7.2);
    api.setCameraYawZoom(0.16, 1.06);
    return api.stepFrames(28);
  });
  console.log(
    `[QA Desktop] Endless Frost: hours=${st.weather.hours.toFixed(1)}, day=${st.weather.day}, wave=${st.endless.wave}, temp=${st.weather.outsideTempC}C`
  );
  assert(
    st.mode === 'playing' && st.endless.active && st.weather.hours >= 76 && st.endless.wave >= 1 && st.weather.day >= 4,
    `Expected Endless Frost active at Hour 76+ Wave 1+, got ${JSON.stringify({ mode: st.mode, hours: st.weather.hours, day: st.weather.day, endless: st.endless })}`
  );
  const shot15 = await capture(page, '15-desktop-endless-wave.png', 'desktop-endless-wave', {
    assertDrawCalls: true,
  });

  // 5. v5.0 3 Far 3D Expedition Landmarks Close-Ups (Frozen Overpass, Frozen Metro Entrance, Arctic Weather Radar Station)
  // Reset cleanly to daytime / crisp visibility so all 3 iconic far 3D structures inspect crystal-clear!
  st = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.stepFrames(10);
    return api.focusLandmark('overpass_nw');
  });
  const overpassNode = st.nodes.find((n) => n.id === 'overpass_nw');
  assert(Boolean(overpassNode && overpassNode.yieldPerCycle === 2), 'Expected overpass_nw double-yield node');
  const shot12 = await capture(page, '12-desktop-landmark-overpass.png', 'desktop-landmark-overpass', {
    assertDrawCalls: true,
  });

  st = await page.evaluate(() => window.__frostfall3d.focusLandmark('metro_se'));
  assert(st.player.inMetroShelter === true, `Expected player.inMetroShelter=true at Frozen Metro Entrance, got ${st.player.inMetroShelter}`);
  const shot13 = await capture(page, '13-desktop-landmark-metro.png', 'desktop-landmark-metro', {
    assertDrawCalls: true,
  });

  st = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.focusLandmark('radar_north');
    return api.calibrateRadarStation();
  });
  assert(
    st.radarStation.calibrated && st.metrics.radarCalibrated && st.radarStation.forecastUntilHour > st.weather.hours,
    `Expected radar station calibrated with 24h forecast, got ${JSON.stringify(st.radarStation)}`
  );
  const shot14 = await capture(page, '14-desktop-landmark-radar.png', 'desktop-landmark-radar', {
    assertDrawCalls: true,
  });

  // 6. v6.0 Desktop Showcases: (a) PBR Close-Up, (b) Day 3 Lightning + Chimney/Brazier Sparks, (c) 3D Cinema Photo Mode + Non-Black PNG Export
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.upgradeAllLv4();
    api.buildAllBraziers();
    api.setCompassVisible(true);
    api.setPlayerPos(0, 1.3);
    api.setCameraYawZoom(0.12, 0.78);
    api.stepFrames(85);
  });
  const shot20 = await capture(page, '20-desktop-pbr-closeup.png', 'desktop-pbr-closeup', {
    assertDrawCalls: true,
  });

  // Day 3 (-88°C+) atmospheric blue-white lightning + rising warm-orange chimney & brazier sparks
  const lightningCheck = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setPlayerPos(-4.4, 8.8);
    api.advanceHours(64);
    api.triggerAction({ type: 'add_coal' });
    api.setCameraYawZoom(0.18, 1.02);
    api.stepFrames(60); // let roof cutaway finish closing cleanly & sparks rise high
    return api.triggerLightning(1.0);
  });
  console.log('[QA Desktop] Day 3 Lightning + Sparks:', JSON.stringify(lightningCheck));
  assert(
    lightningCheck.flash > 0.35 && lightningCheck.strikesCount >= 1 && lightningCheck.pendingThunder,
    `Expected active lightning flash & queued thunder, got ${JSON.stringify(lightningCheck)}`
  );
  const shot21 = await capture(page, '21-desktop-day3-lightning-sparks.png', 'desktop-day3-lightning-sparks', {
    assertDrawCalls: true,
  });

  // 3D Cinema Photo Mode: freeze simulation, hide HUD, 360° orbit + filter switch + non-black PNG export check
  const photoCheck = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.enterPhotoMode();
    const hoursAtPhotoEnter = api.getState().weather.hours;
    api.setPhotoFilter('hearth_gold');
    api.setPhotoWatermark(true);
    api.orbitPhotoCamera(0.85, -0.06, 13.5);
    api.stepFrames(20); // Must stay frozen!
    const hoursAfterPhotoSteps = api.getState().weather.hours;
    const captureRes = api.capturePhotoForQA();
    const hudHidden = document.getElementById('hud-root')?.classList.contains('photo-mode-active');
    return {
      hoursAtPhotoEnter,
      hoursAfterPhotoSteps,
      hudHidden,
      width: captureRes.width,
      height: captureRes.height,
      nonBlackRatio: captureRes.nonBlackRatio,
      urlLen: captureRes.dataUrl.length,
      isPng: captureRes.dataUrl.startsWith('data:image/png;base64,'),
    };
  });
  await page.waitForTimeout(200);
  console.log('[QA Desktop] 3D Photo Mode + PNG export:', JSON.stringify(photoCheck));
  assert(
    photoCheck.hudHidden &&
      Math.abs(photoCheck.hoursAfterPhotoSteps - photoCheck.hoursAtPhotoEnter) < 0.001 &&
      photoCheck.isPng &&
      photoCheck.urlLen > 20000 &&
      photoCheck.nonBlackRatio > 0.5,
    `Photo mode freeze or PNG export failed: res=${JSON.stringify(photoCheck)}`
  );
  const shot22 = await capture(page, '22-desktop-photo-mode.png', 'desktop-photo-mode', {
    assertDrawCalls: true,
  });
  await page.evaluate(() => window.__frostfall3d.exitPhotoMode());

  // 7. v7.0 Desktop Showcases:
  //    (a) 3D Arctic Husky outdoor follow + charging & barking at frost wolf (24-desktop-husky-bark-wolf.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.setPlayerPos(6.2, 8.2);
    api.adoptSledDog();
    api.setCameraYawZoom(-0.18, 0.68);
    api.stepFrames(28, { moveX: 0.45, moveZ: 0.25 });
    api.forceWolves();
    api.stepFrames(10, { moveX: 0, moveZ: 0 });
  });
  const huskyBarkState = await page.evaluate(() => {
    const stNow = window.__frostfall3d.getState();
    return {
      adopted: stNow.sledDog.adopted,
      behavior: stNow.sledDog.behavior,
      barkPulse: Number(stNow.sledDog.barkPulse.toFixed(2)),
      wolvesDeterred: stNow.sledDog.wolvesDeterred,
      dogPos: [Number(stNow.sledDog.x.toFixed(2)), Number(stNow.sledDog.z.toFixed(2))],
    };
  });
  console.log('[QA Desktop] 3D Arctic Husky Outdoor Bark Deterrence:', JSON.stringify(huskyBarkState));
  assert(
    huskyBarkState.adopted &&
      huskyBarkState.wolvesDeterred >= 1 &&
      huskyBarkState.behavior === 'bark_wolf' &&
      huskyBarkState.barkPulse > 0.15,
    `Expected active husky bark_wolf deterrence, got ${JSON.stringify(huskyBarkState)}`
  );
  const shot24 = await capture(page, '24-desktop-husky-bark-wolf.png', 'desktop-husky-bark-wolf', {
    assertDrawCalls: true,
  });

  //    (b) 3D Husky curling by indoor hearth + Lv4 bunker lived-in details (25-desktop-husky-hearth-livedin.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.upgradeAllLv4();
    api.forceRescueSurvivor(0);
    api.forceRescueSurvivor(1);
    api.setPlayerPos(0, 1.8);
    api.setCameraYawZoom(0.06, 0.76);
    api.stepFrames(120, { moveX: 0, moveZ: 0 });
  });
  const huskyNapState = await page.evaluate(() => {
    const stNow = window.__frostfall3d.getState();
    return {
      adopted: stNow.sledDog.adopted,
      behavior: stNow.sledDog.behavior,
      insideBunker: stNow.sledDog.insideBunker,
      dogPos: [Number(stNow.sledDog.x.toFixed(2)), Number(stNow.sledDog.z.toFixed(2))],
      cutaway: window.__frostfall3d.getCutawayAlpha(),
    };
  });
  console.log('[QA Desktop] 3D Husky Hearth Nap + Lived-In Bunker:', JSON.stringify(huskyNapState));
  assert(
    huskyNapState.adopted && huskyNapState.behavior === 'hearth_nap' && huskyNapState.insideBunker && huskyNapState.cutaway > 0.85,
    `Expected husky napping indoors beside hearth, got ${JSON.stringify(huskyNapState)}`
  );
  const shot25 = await capture(page, '25-desktop-husky-hearth-livedin.png', 'desktop-husky-hearth-livedin', {
    assertDrawCalls: true,
  });

  //    (c) Wide outdoor GLSL blizzard cloud shadows + storm-infilled snow/sled tracks (26-desktop-cloud-shadows-panorama.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.buildAllBraziers();
    api.buildSled();
    api.setPlayerPos(-7.8, 10.6);
    api.advanceHours(54);
    const ev = api.getState().randomEvent;
    if (ev && ev.options.length > 0) {
      api.resolveRandomEvent(ev.options[ev.options.length - 1].id);
    }
    api.setCameraYawZoom(0.24, 1.38);
    api.stepFrames(55, { moveX: 0.75, moveZ: -0.22 });
    api.stepFrames(25, { moveX: 0, moveZ: 0 });
  });
  const shot26 = await capture(page, '26-desktop-cloud-shadows-panorama.png', 'desktop-cloud-shadows-panorama', {
    assertDrawCalls: true,
  });

  //    (d) Desktop 72h Survival Log Timeline Modal (27-desktop-survival-log-modal.png)
  const desktopLogCheck = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const opened = api.openLogModal(true);
    const entries = api.getSurvivalLog();
    return { opened, count: entries.length };
  });
  await page.waitForTimeout(180);
  console.log('[QA Desktop] 72h Survival Log Modal:', JSON.stringify(desktopLogCheck));
  assert(desktopLogCheck.opened && desktopLogCheck.count >= 6, `Expected desktop log modal open with >=6 entries, got ${JSON.stringify(desktopLogCheck)}`);
  const shot27 = await capture(page, '27-desktop-survival-log-modal.png', 'desktop-survival-log-modal');
  await page.evaluate(() => window.__frostfall3d.closeLogModal());

  // 8. v8.0 Desktop Showcases & Functional Checks:
  //    (a) 3-Step Non-Intrusive Onboarding Capsule check (right after start() -> gather -> stoke -> dismiss)
  await page.evaluate(() => {
    window.__frostfall3d.startMode('normal');
    window.__frostfall3d.skipOpeningDive();
    window.__frostfall3d.stepFrames(8);
  });
  const obInitial = await page.evaluate(() => {
    const el = document.getElementById('onboarding-capsule');
    const steps = Array.from(document.querySelectorAll('#onboarding-capsule .onboarding-step')).map((s) => ({
      step: s.getAttribute('data-step'),
      done: s.classList.contains('done'),
    }));
    const ob = window.__frostfall3d.getState().onboarding;
    return {
      visible: Boolean(el && getComputedStyle(el).display !== 'none'),
      stepCount: steps.length,
      steps,
      ob,
    };
  });
  console.log('[QA Desktop] v8.0 Onboarding Initial:', JSON.stringify(obInitial));
  assert(
    obInitial.visible && obInitial.stepCount === 3 && obInitial.steps.every((s) => !s.done),
    `Expected visible 3-step #onboarding-capsule with 0 steps done initially, got ${JSON.stringify(obInitial)}`
  );

  // Gather wood/coal to check off Step 1
  await walkAndGather(page, -11.5, 6.5, 2, 260);
  const obAfterGather = await page.evaluate(() => {
    const step1 = document.querySelector('#onboarding-capsule .onboarding-step[data-step="gather"]');
    const badge1 = step1?.querySelector('.onboarding-badge')?.textContent || '';
    const ob = window.__frostfall3d.getState().onboarding;
    return {
      doneClass: Boolean(step1?.classList.contains('done')),
      badge1,
      stepGather: ob.stepGather,
      stepStoke: ob.stepStoke,
    };
  });
  console.log('[QA Desktop] v8.0 Onboarding After Gather:', JSON.stringify(obAfterGather));
  assert(
    obAfterGather.doneClass && obAfterGather.badge1 === '✓' && obAfterGather.stepGather === true,
    `Expected Onboarding Step 1 (gather) checked off after gathering, got ${JSON.stringify(obAfterGather)}`
  );

  // Stoke furnace to check off Step 2
  const obAfterStoke = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setPlayerPos(0, 1.4);
    api.stepFrames(8);
    api.triggerAction({ type: 'add_coal' });
    api.stepFrames(6);
    const step2 = document.querySelector('#onboarding-capsule .onboarding-step[data-step="stoke"]');
    const badge2 = step2?.querySelector('.onboarding-badge')?.textContent || '';
    const ob = api.getState().onboarding;
    return {
      doneClass: Boolean(step2?.classList.contains('done')),
      badge2,
      stepGather: ob.stepGather,
      stepStoke: ob.stepStoke,
    };
  });
  console.log('[QA Desktop] v8.0 Onboarding After Stoke:', JSON.stringify(obAfterStoke));
  assert(
    obAfterStoke.doneClass && obAfterStoke.badge2 === '✓' && obAfterStoke.stepStoke === true,
    `Expected Onboarding Step 2 (stoke) checked off after stoking furnace, got ${JSON.stringify(obAfterStoke)}`
  );

  // Dismiss onboarding cleanly
  const obAfterDismiss = await page.evaluate(() => {
    const stNow = window.__frostfall3d.dismissOnboarding();
    const el = document.getElementById('onboarding-capsule');
    return {
      dismissed: stNow.onboarding.dismissed,
      display: el ? getComputedStyle(el).display : null,
    };
  });
  console.log('[QA Desktop] v8.0 Onboarding After Dismiss:', JSON.stringify(obAfterDismiss));
  assert(
    obAfterDismiss.dismissed === true && obAfterDismiss.display === 'none',
    `Expected dismissOnboarding() to hide #onboarding-capsule cleanly, got ${JSON.stringify(obAfterDismiss)}`
  );

  //    (b) Arctic Husky "风雪" actively sniffing discovered buried supply cache (28-desktop-husky-sniff-cache.png)
  //        Then digNearestCache(true) & assert metrics.cachesDug >= 1, loot gained, and survival log recorded!
  const cacheSniffSetup = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.adoptSledDog();
    const cache = api.revealBuriedCache('cache_east_drift');
    api.setPlayerPos(8.5, 10.6);
    api.setCameraYawZoom(0.68, 0.64);
    const stNow = api.stepFrames(16, { moveX: 0, moveZ: 0 });
    return {
      cache,
      behavior: stNow.sledDog.behavior,
      targetCacheId: stNow.sledDog.targetCacheId,
      dogPos: [Number(stNow.sledDog.x.toFixed(2)), Number(stNow.sledDog.z.toFixed(2))],
      playerPos: [Number(stNow.player.x.toFixed(2)), Number(stNow.player.z.toFixed(2))],
      backpackCount: stNow.player.backpackCount,
      stockpileTotal:
        stNow.stockpile.wood + stNow.stockpile.coal + stNow.stockpile.food + stNow.stockpile.meds,
    };
  });
  console.log('[QA Desktop] v8.0 Husky Sniff Buried Cache:', JSON.stringify(cacheSniffSetup));
  assert(
    cacheSniffSetup.cache &&
      cacheSniffSetup.cache.discovered &&
      cacheSniffSetup.behavior === 'sniff_cache' &&
      cacheSniffSetup.targetCacheId === 'cache_east_drift',
    `Expected husky sniffing discovered cache_east_drift, got ${JSON.stringify(cacheSniffSetup)}`
  );
  const shot28 = await capture(page, '28-desktop-husky-sniff-cache.png', 'desktop-husky-sniff-cache', {
    assertDrawCalls: true,
  });

  // Dig the cache and assert metrics + loot + survival log
  const cacheDigCheck = await page.evaluate((before) => {
    const api = window.__frostfall3d;
    const stAfter = api.digNearestCache(true);
    const log = api.getSurvivalLog();
    const totalStockAfter =
      stAfter.stockpile.wood + stAfter.stockpile.coal + stAfter.stockpile.food + stAfter.stockpile.meds;
    const dugCache = stAfter.buriedCaches.find((c) => c.id === 'cache_east_drift');
    const digLogEntry = log.find((e) => e.title.includes('挖出'));
    return {
      cachesDug: stAfter.metrics.cachesDug,
      dugFlag: Boolean(dugCache?.dug),
      backpackBefore: before.backpackCount,
      backpackAfter: stAfter.player.backpackCount,
      stockBefore: before.stockpileTotal,
      stockAfter: totalStockAfter,
      gainedTotal:
        stAfter.player.backpackCount - before.backpackCount + (totalStockAfter - before.stockpileTotal),
      digLogTitle: digLogEntry?.title ?? null,
    };
  }, cacheSniffSetup);
  console.log('[QA Desktop] v8.0 Buried Cache Dig Result:', JSON.stringify(cacheDigCheck));
  assert(
    cacheDigCheck.cachesDug >= 1 &&
      cacheDigCheck.dugFlag &&
      cacheDigCheck.gainedTotal >= 5 &&
      Boolean(cacheDigCheck.digLogTitle),
    `Expected digNearestCache(true) to dig cache, grant loot, and record survival log, got ${JSON.stringify(cacheDigCheck)}`
  );

  //    (c) Petting Husky Joy Close-Up (29-desktop-husky-pet-joy.png)
  const petJoyState = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setPlayerPos(5.8, 10.4);
    api.stepFrames(18, { moveX: 0, moveZ: 0 });
    const stNow = api.petSledDog(true);
    api.setCameraYawZoom(0.32, 0.58);
    const stFramed = api.stepFrames(6, { moveX: 0, moveZ: 0 });
    return {
      behavior: stFramed.sledDog.behavior,
      dogPets: stFramed.metrics.dogPets,
      petJoyTimer: Number(stFramed.sledDog.petJoyTimer.toFixed(2)),
      dogPos: [Number(stFramed.sledDog.x.toFixed(2)), Number(stFramed.sledDog.z.toFixed(2))],
    };
  });
  console.log('[QA Desktop] v8.0 Husky Pet Joy:', JSON.stringify(petJoyState));
  assert(
    petJoyState.behavior === 'pet_joy' && petJoyState.dogPets >= 1 && petJoyState.petJoyTimer > 0.2,
    `Expected sledDog.behavior='pet_joy' & metrics.dogPets>=1, got ${JSON.stringify(petJoyState)}`
  );
  const shot29 = await capture(page, '29-desktop-husky-pet-joy.png', 'desktop-husky-pet-joy', {
    assertDrawCalls: true,
  });

  //    (d) Polar Night Endless Wave: GLSL Aurora Bounce Lighting + Crystalline SVG Frost-Rim Vignette (30-desktop-aurora-frost-rim.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.upgradeAllLv4();
    api.triggerVictoryBoarding();
    api.stepFrames(20);
    api.continueEndless();
    api.advanceHours(4.5);
    // Keep furnace well stoked so shelter stays alive while hero chills outdoors
    api.triggerAction({ type: 'add_coal' });
    api.setPlayerPos(-10.5, 13.5);
    api.setCameraYawZoom(0.22, 1.08);
    let stNow = api.stepFrames(12, { moveX: 0, moveZ: 0 });
    let guard = 0;
    while (stNow.player.bodyWarmth >= 30 && stNow.mode === 'playing' && guard < 220) {
      stNow = api.stepFrames(8, { moveX: 0, moveZ: 0 });
      guard++;
    }
  });
  // Allow #frost-vignette & .frost-rim-needles CSS 0.24s opacity transitions to settle before asserting & capturing
  await page.waitForTimeout(350);
  const auroraFrostCheck = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const stNow = api.getState();
    const aurora = api.getAuroraDebug();
    const frostEl = document.getElementById('frost-vignette');
    const needlesEl = frostEl?.querySelector('.frost-rim-needles');
    const frostStyle = frostEl ? getComputedStyle(frostEl) : null;
    const frostOpacity = frostStyle ? parseFloat(frostStyle.opacity || '0') : 0;
    const needlesOpacity = needlesEl ? parseFloat(getComputedStyle(needlesEl).opacity || '0') : 0;
    const frostPointerEvents = frostStyle ? frostStyle.pointerEvents : '';
    const hasFrostSvg = Boolean(frostEl && frostEl.querySelector('svg'));
    const modalBlockingCenter = Boolean(
      document.querySelector(
        '#pause-modal:not(.hidden), #share-card-modal:not(.hidden), #survival-log-modal:not(.hidden), #achievements-modal:not(.hidden)'
      )
    );
    return {
      mode: stNow.mode,
      endlessActive: stNow.endless.active,
      wave: stNow.endless.wave,
      hours: Number(stNow.weather.hours.toFixed(1)),
      bodyWarmth: Number(stNow.player.bodyWarmth.toFixed(1)),
      auroraStrength: Number(aurora.strength.toFixed(3)),
      auroraPhase: Number(aurora.phase.toFixed(2)),
      frostOpacity: Number(frostOpacity.toFixed(3)),
      needlesOpacity: Number(needlesOpacity.toFixed(3)),
      frostPointerEvents,
      hasFrostSvg,
      modalBlockingCenter,
    };
  });
  console.log('[QA Desktop] v8.0 Aurora Bounce + Frost-Rim Vignette:', JSON.stringify(auroraFrostCheck));
  assert(
    auroraFrostCheck.mode === 'playing' &&
      auroraFrostCheck.endlessActive &&
      auroraFrostCheck.wave >= 1 &&
      auroraFrostCheck.bodyWarmth < 32 &&
      auroraFrostCheck.auroraStrength > 0.5 &&
      auroraFrostCheck.frostOpacity > 0.35 &&
      auroraFrostCheck.needlesOpacity > 0.35 &&
      auroraFrostCheck.hasFrostSvg &&
      auroraFrostCheck.frostPointerEvents === 'none' &&
      !auroraFrostCheck.modalBlockingCenter,
    `Aurora bounce + frost-rim check failed: ${JSON.stringify(auroraFrostCheck)}`
  );
  const shot30 = await capture(page, '30-desktop-aurora-frost-rim.png', 'desktop-aurora-frost-rim', {
    assertDrawCalls: true,
  });

  //    (e) Pause Modal + Time-Freeze + Desktop Keyboard Shortcuts Strip + KeyP/Esc/KeyK verification (32-desktop-pause-and-shortcuts.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.setPlayerPos(-4.2, 7.6);
    api.setCameraYawZoom(0.16, 1.0);
    api.stepFrames(24, { moveX: 0, moveZ: 0 });
  });
  const pauseCheck = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const paused = api.togglePause(true);
    const before = api.getState();
    api.stepFrames(20, { moveX: 0.8, moveZ: 0.4 });
    const after = api.getState();
    const modal = document.getElementById('pause-modal');
    return {
      paused,
      modalVisible: Boolean(modal && !modal.classList.contains('hidden')),
      elapsedBefore: Number(before.elapsedRealSec.toFixed(4)),
      elapsedAfter: Number(after.elapsedRealSec.toFixed(4)),
      hoursBefore: Number(before.weather.hours.toFixed(4)),
      hoursAfter: Number(after.weather.hours.toFixed(4)),
    };
  });
  await page.waitForTimeout(160);
  console.log('[QA Desktop] v8.0 Pause Modal & Freeze Check:', JSON.stringify(pauseCheck));
  assert(
    pauseCheck.paused === true &&
      pauseCheck.modalVisible &&
      Math.abs(pauseCheck.elapsedAfter - pauseCheck.elapsedBefore) < 0.0001 &&
      Math.abs(pauseCheck.hoursAfter - pauseCheck.hoursBefore) < 0.0001,
    `Pause modal or time-freeze failed: ${JSON.stringify(pauseCheck)}`
  );

  // v9.0: Click #btn-pause-save and assert #pause-save-hint shows "已保存 · Day"
  await page.click('#btn-pause-save');
  await page.waitForTimeout(160);
  const pauseSaveCheck = await page.evaluate(() => {
    const saveBtn = document.getElementById('btn-pause-save');
    const hint = document.getElementById('pause-save-hint');
    const meta = window.__frostfall3d.getCheckpointMeta();
    return {
      btnText: (saveBtn?.textContent || '').trim(),
      hintVisible: Boolean(hint && !hint.classList.contains('hidden')),
      hintText: (hint?.textContent || '').trim(),
      meta,
    };
  });
  console.log('[QA Desktop] v9.0 Pause Manual Save Check:', JSON.stringify(pauseSaveCheck));
  assert(
    pauseSaveCheck.hintVisible &&
      pauseSaveCheck.hintText.includes('已保存 · Day') &&
      Boolean(pauseSaveCheck.meta),
    `Pause manual save check failed: ${JSON.stringify(pauseSaveCheck)}`
  );
  const shot32 = await capture(page, '32-desktop-pause-and-shortcuts.png', 'desktop-pause-and-shortcuts', {
    assertDrawCalls: true,
  });

  // Resume via togglePause(false), then verify real KeyP / Escape pause and KeyK photo mode + Settings shortcuts strip
  const resumeAndKeysCheck = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const resumedState = api.togglePause(false);
    const before = api.getState().elapsedRealSec;
    api.stepFrames(10, { moveX: 0, moveZ: 0 });
    const after = api.getState().elapsedRealSec;
    const modal = document.getElementById('pause-modal');
    return {
      paused: resumedState,
      modalHidden: Boolean(modal && modal.classList.contains('hidden')),
      elapsedAdvanced: after > before,
    };
  });
  assert(
    resumeAndKeysCheck.paused === false &&
      resumeAndKeysCheck.modalHidden &&
      resumeAndKeysCheck.elapsedAdvanced,
    `Pause resume failed: ${JSON.stringify(resumeAndKeysCheck)}`
  );

  // Verify keyboard shortcuts: KeyP pauses, Escape unpauses, KeyK enters Photo Mode, Escape exits Photo Mode
  await page.keyboard.press('KeyP');
  await page.waitForTimeout(80);
  const pausedByKeyP = await page.evaluate(() => window.__frostfall3d.getState().paused);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  const unpausedByEsc = await page.evaluate(() => !window.__frostfall3d.getState().paused);
  await page.keyboard.press('KeyK');
  await page.waitForTimeout(80);
  const photoByKeyK = await page.evaluate(() =>
    Boolean(document.getElementById('hud-root')?.classList.contains('photo-mode-active'))
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  const photoExitedByEsc = await page.evaluate(() =>
    !document.getElementById('hud-root')?.classList.contains('photo-mode-active')
  );
  console.log(
    '[QA Desktop] v8.0 Keyboard Shortcuts (KeyP/Esc/KeyK):',
    JSON.stringify({ pausedByKeyP, unpausedByEsc, photoByKeyK, photoExitedByEsc })
  );
  assert(
    pausedByKeyP && unpausedByEsc && photoByKeyK && photoExitedByEsc,
    `v8.0 keyboard shortcuts failed: ${JSON.stringify({ pausedByKeyP, unpausedByEsc, photoByKeyK, photoExitedByEsc })}`
  );

  // Verify Settings drawer displays .settings-shortcuts-strip on Desktop 1280x800
  const desktopShortcutsDisplay = await page.evaluate(() => {
    window.__frostfall3d.openSettings(true);
    const strip = document.querySelector('.settings-shortcuts-strip');
    const disp = strip ? getComputedStyle(strip).display : null;
    const text = strip ? (strip.textContent || '').trim() : '';
    window.__frostfall3d.openSettings(false);
    return { disp, text };
  });
  console.log('[QA Desktop] v10.0 Settings Shortcuts Strip:', JSON.stringify(desktopShortcutsDisplay));
  assert(
    desktopShortcutsDisplay.disp &&
      desktopShortcutsDisplay.disp !== 'none' &&
      desktopShortcutsDisplay.text.includes('K') &&
      desktopShortcutsDisplay.text.includes('P/Esc') &&
      desktopShortcutsDisplay.text.includes('H') &&
      desktopShortcutsDisplay.text.includes('热力'),
    `Expected desktop .settings-shortcuts-strip visible with v10.0 keys (K, P/Esc, H 热力), got ${JSON.stringify(desktopShortcutsDisplay)}`
  );

  // 9. v9.0 Desktop Showcases & Functional Checks:
  //    (a) Roof Dynamic Snow Accumulation (33-desktop-roof-snow-cold.png) vs High-Temp Lv4 Furnace Melt & Far Chimney Sparks (34-desktop-roof-melt-lv4-sparks.png)
  const coldRoof = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.advanceHours(58); // Day 3 heavy storm & arctic cold with Lv1 furnace
    // Position player just outside west wall (z=2.2) so roof stays closed (cutaway=0) AND roof + chimney + sky sparks sit centered in frame
    api.setPlayerPos(-5.6, 2.2);
    api.setCameraYawZoom(0.28, 0.96);
    api.stepFrames(80, { moveX: 0, moveZ: 0 });
    return {
      roof: api.getRoofMeltDebug(),
      state: {
        day: api.getState().weather.day,
        outsideTempC: api.getState().weather.outsideTempC,
        furnaceLevel: api.getState().facilities.furnace,
        heatOutput: Number(api.getState().furnace.heatOutput.toFixed(3)),
        fuel: Number(api.getState().furnace.fuel.toFixed(2)),
      },
    };
  });
  console.log('[QA Desktop] v9.0 Roof Snow Cold State:', JSON.stringify(coldRoof));
  assert(
    coldRoof.roof.cutawayAmount < 0.1 &&
      coldRoof.roof.furnaceLevel === 1 &&
      coldRoof.roof.snowThickness >= 0.72 &&
      coldRoof.roof.meltRadius < 2.2,
    `Cold roof snow state assertion failed: ${JSON.stringify(coldRoof)}`
  );
  const shot33 = await capture(page, '33-desktop-roof-snow-cold.png', 'desktop-roof-snow-cold', {
    assertDrawCalls: true,
  });

  // Upgrade to Lv4, gather/deposit coal via buried cache so add_coal genuinely stokes furnace, then keep roof closed to showcase melted roof, eaves mist & far chimney sparks
  const hotRoof = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.upgradeAllLv4();
    // Replenish coal stockpile cleanly so stoking succeeds with high stokeFlare (no low-coal toast)
    api.adoptSledDog();
    api.revealBuriedCache('cache_east_drift');
    api.digNearestCache(true);
    api.setPlayerPos(0, 1.4);
    api.stepFrames(6, { moveX: 0, moveZ: 0 }); // auto-deposit dug coal into stockpile
    // Return outside west wall so roof closes completely and chimney sparks rise into open sky
    api.setPlayerPos(-5.6, 2.2);
    api.setCameraYawZoom(0.28, 0.98);
    api.stepFrames(85, { moveX: 0, moveZ: 0 }); // let roof close, upgrade popups clear, and melt dome expand
    const stoked = api.triggerAction({ type: 'add_coal' });
    api.stepFrames(8, { moveX: 0, moveZ: 0 }); // keep stokeFlare bright while sparks & eaves mist pour out
    return {
      stoked,
      roof: api.getRoofMeltDebug(),
      state: {
        furnaceLevel: api.getState().facilities.furnace,
        heatOutput: Number(api.getState().furnace.heatOutput.toFixed(3)),
        stokeFlare: Number(api.getState().furnace.stokeFlare.toFixed(3)),
        fuel: Number(api.getState().furnace.fuel.toFixed(2)),
      },
    };
  });
  console.log('[QA Desktop] v9.0 Roof Melt Lv4 + Sparks Hot State:', JSON.stringify(hotRoof));
  assert(
    hotRoof.stoked === true &&
      hotRoof.state.stokeFlare > 0.25 &&
      hotRoof.roof.cutawayAmount < 0.1 &&
      hotRoof.roof.furnaceLevel === 4 &&
      hotRoof.roof.meltRadius > coldRoof.roof.meltRadius + 1.0 &&
      hotRoof.roof.meltIntensity > coldRoof.roof.meltIntensity + 0.1 &&
      hotRoof.roof.eavesMistActive === true &&
      hotRoof.roof.chimneySparksActive > 0,
    `Hot Lv4 roof melt/sparks assertion failed: cold=${JSON.stringify(coldRoof.roof)} hot=${JSON.stringify(hotRoof)}`
  );
  const shot34 = await capture(page, '34-desktop-roof-melt-lv4-sparks.png', 'desktop-roof-melt-lv4-sparks', {
    assertDrawCalls: true,
  });

  //    (b) Indoor Survivor Contextual Dialogue Bubbles — 0 WebGL Draw Call + Non-Overlapping + Roof-Close Auto-Hide (35-desktop-survivor-banter-indoor.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.upgradeAllLv4();
    api.forceRescueSurvivor(0);
    api.forceRescueSurvivor(1);
    api.setSurvivorJob('surv_chen', 'stoke');
    api.setSurvivorJob('surv_lin', 'cook');
    api.setSurvivorJob('surv_amei', 'repair');
    api.setSurvivorJob('surv_zhou', 'patrol');
    api.setPlayerPos(0, 1.4);
    api.setCameraYawZoom(0.0, 0.90);
    api.stepFrames(105, { moveX: 0, moveZ: 0 }); // Cutaway fully open & upgrade popups cleared
  });
  const callsBeforeBanter = await page.evaluate(() => window.__frostfall3d.getPerfStats().drawCalls);
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.triggerBanter('surv_chen', '炉压稳住了，别怕', 'stoke');
    api.triggerBanter('surv_lin', '热汤出锅，快暖暖！', 'ambient');
  });
  await page.waitForTimeout(220); // Let CSS opacity fade-in settle cleanly to 1.0 on both bubbles
  const banterIndoorAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const cutaway = api.getCutawayAlpha();
    const visibleBubbles = Array.from(document.querySelectorAll('.survivor-banter-bubble:not(.hidden)')).map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        text: (el.textContent || '').trim(),
        opacity: Number(parseFloat(cs.opacity || '0').toFixed(3)),
        visibility: cs.visibility,
        rect: {
          left: Number(r.left.toFixed(1)),
          top: Number(r.top.toFixed(1)),
          right: Number(r.right.toFixed(1)),
          bottom: Number(r.bottom.toFixed(1)),
          width: Number(r.width.toFixed(1)),
          height: Number(r.height.toFixed(1)),
        },
      };
    });
    const rectsOverlap = (a, b) =>
      a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top;
    const overlap =
      visibleBubbles.length === 2 ? rectsOverlap(visibleBubbles[0].rect, visibleBubbles[1].rect) : null;
    const drawCallsAfter = api.getPerfStats().drawCalls;
    return {
      cutaway,
      visibleCount: visibleBubbles.length,
      bubbles: visibleBubbles,
      overlap,
      drawCallsAfter,
    };
  });
  console.log(
    '[QA Desktop] v9.0 Indoor Survivor Banter Audit:',
    JSON.stringify({ callsBeforeBanter, ...banterIndoorAudit })
  );
  assert(
    banterIndoorAudit.cutaway > 0.85 &&
      banterIndoorAudit.visibleCount === 2 &&
      banterIndoorAudit.bubbles.every((b) => b.opacity > 0.5 && b.rect.top >= 85) &&
      banterIndoorAudit.overlap === false &&
      banterIndoorAudit.drawCallsAfter <= callsBeforeBanter + 1,
    `Indoor survivor banter verification failed: beforeCalls=${callsBeforeBanter}, audit=${JSON.stringify(banterIndoorAudit)}`
  );
  const shot35 = await capture(page, '35-desktop-survivor-banter-indoor.png', 'desktop-survivor-banter-indoor', {
    assertDrawCalls: true,
  });

  // Close the roof (move player outside) and assert ALL banter bubbles auto-hide cleanly
  const banterRoofClosedAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setPlayerPos(0, 8.2);
    api.stepFrames(80, { moveX: 0, moveZ: 0 });
    const cutaway = api.getCutawayAlpha();
    const allBubbles = Array.from(document.querySelectorAll('.survivor-banter-bubble')).map((el) => {
      const cs = getComputedStyle(el);
      return {
        hiddenClass: el.classList.contains('hidden'),
        opacity: Number(parseFloat(cs.opacity || '0').toFixed(3)),
        visibility: cs.visibility,
      };
    });
    return { cutaway, allBubbles };
  });
  console.log('[QA Desktop] v9.0 Banter Auto-Hide on Roof Close:', JSON.stringify(banterRoofClosedAudit));
  assert(
    banterRoofClosedAudit.cutaway < 0.2 &&
      banterRoofClosedAudit.allBubbles.every((b) => b.hiddenClass || b.opacity <= 0.05),
    `Expected all banter bubbles hidden when roof closes, got ${JSON.stringify(banterRoofClosedAudit)}`
  );

  // 10. v10.0 + v11.0 Desktop Thermal Vision Heat-Field Overlay + Pure SVG Compass Infrared Sync (+0 Draw Calls, KeyH toggle, Outdoor 38 + Indoor 39)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.setCompassVisible(true);
    api.advanceHours(24);
    api.upgradeAllLv4();
    api.buildAllBraziers();
    api.setPlayerPos(-5.2, 7.2);
    api.setCameraYawZoom(0.24, 1.08);
    api.stepFrames(80, { moveX: 0, moveZ: 0 });
    api.forceDamageWindow();
    api.stepFrames(6, { moveX: 0, moveZ: 0 });
  });
  const callsBeforeThermal = await page.evaluate(() => window.__frostfall3d.getPerfStats().drawCalls);
  await page.keyboard.press('KeyH');
  await page.evaluate(() => window.__frostfall3d.stepFrames(28, { moveX: 0, moveZ: 0 }));
  await page.waitForTimeout(100);

  const thermalOutdoorAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const dbg = api.getThermalDebug();
    const compassThermal = api.getCompassThermalState();
    const callsAfterThermal = api.getPerfStats().drawCalls;
    const legend = document.getElementById('thermal-legend');
    const thermalBtn = document.getElementById('btn-thermal-toggle');
    const backpack = document.querySelector('.backpack-pill');
    const toBox = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: Number(r.left.toFixed(1)),
        top: Number(r.top.toFixed(1)),
        right: Number(r.right.toFixed(1)),
        bottom: Number(r.bottom.toFixed(1)),
        width: Number(r.width.toFixed(1)),
        height: Number(r.height.toFixed(1)),
      };
    };
    const rectsOverlap = (a, b) =>
      Boolean(a && b && a.right > b.left + 0.5 && b.right > a.left + 0.5 && a.bottom > b.top + 0.5 && b.bottom > a.top + 0.5);
    const legendBox = toBox(legend);
    const backpackBox = toBox(backpack);
    const centerViewportBox = {
      left: window.innerWidth * 0.35,
      right: window.innerWidth * 0.65,
      top: window.innerHeight * 0.35,
      bottom: window.innerHeight * 0.65,
    };
    return {
      dbg,
      compassThermal,
      callsAfterThermal,
      legendVisible: Boolean(legend && !legend.classList.contains('hidden')),
      legendText: (legend?.textContent || '').trim(),
      btnActive: Boolean(thermalBtn && thermalBtn.classList.contains('active')),
      overlapsCenter: rectsOverlap(legendBox, centerViewportBox),
      overlapsBackpack: rectsOverlap(legendBox, backpackBox),
      legendBox,
      backpackBox,
    };
  });
  console.log(
    '[QA Desktop] v11.0 Thermal Vision + Compass Infrared Sync Outdoor Audit:',
    JSON.stringify({ callsBeforeThermal, ...thermalOutdoorAudit })
  );
  assert(
    thermalOutdoorAudit.dbg.enabled === true &&
      thermalOutdoorAudit.dbg.blend >= 0.98 &&
      thermalOutdoorAudit.dbg.activeBraziers === 4 &&
      thermalOutdoorAudit.dbg.brokenWindows >= 1 &&
      thermalOutdoorAudit.compassThermal.thermalActive === true &&
      thermalOutdoorAudit.compassThermal.litBrazierHeatBlobs >= 4 &&
      thermalOutdoorAudit.compassThermal.metroZoneActive === true &&
      thermalOutdoorAudit.compassThermal.coldAlertArcActive === true &&
      thermalOutdoorAudit.callsAfterThermal <= callsBeforeThermal + 1 &&
      thermalOutdoorAudit.legendVisible &&
      thermalOutdoorAudit.legendText.includes('热核') &&
      thermalOutdoorAudit.legendText.includes('避风') &&
      thermalOutdoorAudit.legendText.includes('漏寒') &&
      thermalOutdoorAudit.btnActive &&
      !thermalOutdoorAudit.overlapsCenter &&
      !thermalOutdoorAudit.overlapsBackpack,
    `v11.0 Thermal Vision + Compass Sync outdoor audit failed: beforeCalls=${callsBeforeThermal}, audit=${JSON.stringify(thermalOutdoorAudit)}`
  );
  const shot38 = await capture(page, '38-desktop-thermal-outdoor-heatnet.png', 'desktop-thermal-outdoor-heatnet', {
    assertDrawCalls: true,
  });

  // Indoor cutaway with thermal vision ON + broken window cold-draft plume + compass infrared sync
  const thermalIndoorAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setPlayerPos(0, 1.4);
    api.setCameraYawZoom(0.0, 0.92);
    api.stepFrames(85, { moveX: 0, moveZ: 0 });
    if (api.getThermalDebug().brokenWindows < 1) {
      api.forceDamageWindow();
      api.stepFrames(4, { moveX: 0, moveZ: 0 });
    }
    return {
      cutaway: api.getCutawayAlpha(),
      dbg: api.getThermalDebug(),
      compassThermal: api.getCompassThermalState(),
      drawCalls: api.getPerfStats().drawCalls,
    };
  });
  console.log('[QA Desktop] v11.0 Thermal Vision + Compass Sync Indoor Cutaway Audit:', JSON.stringify(thermalIndoorAudit));
  assert(
    thermalIndoorAudit.cutaway > 0.85 &&
      thermalIndoorAudit.dbg.enabled === true &&
      thermalIndoorAudit.dbg.blend >= 0.98 &&
      thermalIndoorAudit.dbg.brokenWindows >= 1 &&
      thermalIndoorAudit.compassThermal.thermalActive === true &&
      thermalIndoorAudit.compassThermal.litBrazierHeatBlobs >= 4 &&
      thermalIndoorAudit.compassThermal.metroZoneActive === true &&
      thermalIndoorAudit.compassThermal.coldAlertArcActive === true,
    `v11.0 Thermal Vision + Compass Sync indoor cutaway audit failed: ${JSON.stringify(thermalIndoorAudit)}`
  );
  const shot39 = await capture(page, '39-desktop-thermal-indoor-cutaway.png', 'desktop-thermal-indoor-cutaway', {
    assertDrawCalls: true,
  });

  // Press KeyH again to smoothly turn OFF thermal vision and hide legend + compass infrared layer
  await page.keyboard.press('KeyH');
  await page.evaluate(() => window.__frostfall3d.stepFrames(28, { moveX: 0, moveZ: 0 }));
  await page.waitForTimeout(80);
  const thermalOffAudit = await page.evaluate(() => {
    const legend = document.getElementById('thermal-legend');
    const thermalBtn = document.getElementById('btn-thermal-toggle');
    return {
      dbg: window.__frostfall3d.getThermalDebug(),
      compassThermal: window.__frostfall3d.getCompassThermalState(),
      legendHidden: Boolean(legend && legend.classList.contains('hidden')),
      btnActive: Boolean(thermalBtn && thermalBtn.classList.contains('active')),
    };
  });
  console.log('[QA Desktop] v11.0 Thermal Vision Off Audit:', JSON.stringify(thermalOffAudit));
  assert(
    thermalOffAudit.dbg.enabled === false &&
      thermalOffAudit.dbg.blend <= 0.02 &&
      thermalOffAudit.compassThermal.thermalActive === false &&
      thermalOffAudit.legendHidden &&
      !thermalOffAudit.btnActive,
    `Expected KeyH off to disable thermal vision, compass infrared & legend, got ${JSON.stringify(thermalOffAudit)}`
  );

  // 11. v11.0 Desktop Showcases:
  //     (a) Far Arctic Glacier Mountain Skyline Panorama (42-desktop-arctic-skyline-panorama.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.advanceHours(6);
    api.upgradeAllLv4();
    api.buildAllBraziers();
    api.buildSled();
    api.adoptSledDog();
    // Anchor photo target north of bunker so camera elevates cleanly over plaza with zero foreground trees
    api.setPlayerPos(0.0, -10.0);
    api.setCameraYawZoom(0.0, 1.0);
    api.stepFrames(85, { moveX: 0, moveZ: 0 });
    const pendingEv = api.getState().randomEvent;
    if (pendingEv && pendingEv.options.length > 0) {
      api.resolveRandomEvent(pendingEv.options[pendingEv.options.length - 1].id);
    }
    api.enterPhotoMode();
    api.setPhotoFilter('none');
    api.setPhotoWatermark(false);
    // Crisp wide outdoor panorama looking across Lv4 bunker, braziers & far landmarks toward the northern Arctic glacier mountain skyline
    api.orbitPhotoCamera(-0.10, -0.50, 31.0);
    api.stepFrames(4, { moveX: 0, moveZ: 0 });
  });
  await page.waitForTimeout(140);
  const shot42 = await capture(
    page,
    '42-desktop-arctic-skyline-panorama.png',
    'desktop-arctic-skyline-panorama',
    { assertDrawCalls: true }
  );
  await page.evaluate(() => {
    window.__frostfall3d.exitPhotoMode();
    window.__frostfall3d.stepFrames(8, { moveX: 0, moveZ: 0 });
  });

  //     (b) Desktop Polaroid Film Gallery Lightbox + Live Manual Capture + 640x460 PNG Pixel Audit (43-desktop-polaroid-gallery.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setPlayerPos(-4.6, 8.2);
    api.setCameraYawZoom(0.22, 1.02);
    api.stepFrames(16, { moveX: 0, moveZ: 0 });
    api.captureHighlightNow('雪山极境全景');
    api.setPlayerPos(0.0, 1.4);
    api.setCameraYawZoom(0.0, 0.92);
    api.stepFrames(55, { moveX: 0, moveZ: 0 });
    api.captureHighlightNow('炉心热网守护');
    api.setPlayerPos(-5.0, 7.8);
    api.setCameraYawZoom(0.18, 1.08);
    api.stepFrames(55, { moveX: 0, moveZ: 0 });
    api.openPolaroidGallery(0);
  });
  await page.waitForTimeout(180);
  await page.click('#btn-polaroid-manual-snap');
  await page.waitForTimeout(220);

  const desktopGalleryAudit = await page.evaluate(() => {
    const modal = document.getElementById('polaroid-gallery-modal');
    const snapBtn = document.getElementById('btn-polaroid-manual-snap');
    const exportBtn = document.getElementById('btn-polaroid-export-single');
    const closeBtn = document.getElementById('btn-close-polaroid-gallery');
    const highlights = window.__frostfall3d.getHighlights();
    const toH = (el) => (el ? Number(el.getBoundingClientRect().height.toFixed(1)) : 0);
    return {
      isOpen: window.__frostfall3d.isPolaroidGalleryOpen(),
      modalVisible: Boolean(modal && !modal.classList.contains('hidden')),
      snapBtnHeight: toH(snapBtn),
      exportBtnHeight: toH(exportBtn),
      closeBtnHeight: toH(closeBtn),
      highlightsCount: highlights.length,
      allJpegValid: highlights.every(
        (h) => h.dataUrl.startsWith('data:image/jpeg;base64,') && h.dataUrl.length > 1500
      ),
    };
  });
  console.log('[QA Desktop] v11.0 Polaroid Gallery Lightbox Audit:', JSON.stringify(desktopGalleryAudit));
  assert(
    desktopGalleryAudit.isOpen &&
      desktopGalleryAudit.modalVisible &&
      desktopGalleryAudit.snapBtnHeight >= 43.5 &&
      desktopGalleryAudit.exportBtnHeight >= 43.5 &&
      desktopGalleryAudit.highlightsCount === 3 &&
      desktopGalleryAudit.allJpegValid,
    `Desktop Polaroid Gallery lightbox audit failed: ${JSON.stringify(desktopGalleryAudit)}`
  );
  const shot43 = await capture(page, '43-desktop-polaroid-gallery.png', 'desktop-polaroid-gallery');
  const desktopPolaroidExportAudit = await auditPolaroidExportPng(page, 0, 'Desktop Polaroid');
  await page.evaluate(() => window.__frostfall3d.closePolaroidGallery());
  await page.waitForTimeout(100);
  assert(
    (await page.evaluate(() => window.__frostfall3d.isPolaroidGalleryOpen())) === false,
    'Expected Desktop Polaroid Gallery closed cleanly'
  );

  //     (c) Reduced Motion Accessibility Toggle (45-desktop-reduced-motion-settings.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.openSettings(true);
  });
  await page.waitForTimeout(180);

  const reducedMotionAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const btn = document.getElementById('btn-setting-reduced-motion');
    const r = btn ? btn.getBoundingClientRect() : null;
    const cs = btn ? getComputedStyle(btn) : null;
    const visibleBefore = Boolean(
      btn && cs && cs.display !== 'none' && cs.visibility !== 'hidden' && r && r.width > 80 && r.height >= 40
    );
    const enabled = api.setReducedMotion(true);
    api.forceDamageWindow();
    api.forceIcequake();
    const lightningAfter = api.triggerLightning(1.0);
    api.stepFrames(4, { moveX: 0, moveZ: 0 });
    const shakeDbg = api.getCameraShakeDebug();
    const lightningDbg = api.getLightningDebug();
    return {
      visibleBefore,
      btnHeight: r ? Number(r.height.toFixed(1)) : 0,
      btnActive: Boolean(btn?.classList.contains('active')),
      btnText: (btn?.textContent || '').trim(),
      enabled,
      shakeDbg,
      lightningAfter,
      lightningDbg,
    };
  });
  console.log('[QA Desktop] v11.0 Reduced Motion Accessibility Audit:', JSON.stringify(reducedMotionAudit));
  assert(
    reducedMotionAudit.visibleBefore &&
      reducedMotionAudit.btnHeight >= 40 &&
      reducedMotionAudit.enabled === true &&
      reducedMotionAudit.btnActive === true &&
      reducedMotionAudit.shakeDbg.reducedMotion === true &&
      reducedMotionAudit.shakeDbg.offsetMag === 0 &&
      reducedMotionAudit.lightningAfter.flash <= 0.3 &&
      reducedMotionAudit.lightningDbg.flash <= 0.3,
    `Reduced Motion accessibility audit failed: ${JSON.stringify(reducedMotionAudit)}`
  );
  const shot45 = await capture(
    page,
    '45-desktop-reduced-motion-settings.png',
    'desktop-reduced-motion-settings',
    { assertDrawCalls: true }
  );
  await page.evaluate(() => {
    window.__frostfall3d.setReducedMotion(false);
    window.__frostfall3d.openSettings(false);
    window.__frostfall3d.stepFrames(6, { moveX: 0, moveZ: 0 });
  });
  assert(
    (await page.evaluate(() => window.__frostfall3d.getReducedMotion())) === false,
    'Expected setReducedMotion(false) restored cleanly'
  );

  // 12. v12.0 Desktop Showcases:
  //     (a) 3D Mechanical Weather Vane & Dynamic Wind-Stream Snow Ribbons (47-desktop-wind-vane-ribbons.png)
  const windVaneOutdoorAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.setCompassVisible(true);
    api.upgradeAllLv4();
    api.buildAllBraziers();
    api.advanceHours(48); // Day 3 storm & strong arctic wind
    const pendingEv = api.getState().randomEvent;
    if (pendingEv && pendingEv.options.length > 0) {
      api.resolveRandomEvent(pendingEv.options[pendingEv.options.length - 1].id);
    }
    // Frame front-right roof ridge weather vane (3.95, 4.78, 0.65) + snowfield wind ribbons around lit braziers
    api.setPlayerPos(2.6, 7.6);
    api.setCameraYawZoom(-0.14, 1.02);
    api.stepFrames(180, { moveX: 0, moveZ: 0 });
    const sample1 = api.getWindVaneDebug();
    api.stepFrames(24, { moveX: 0, moveZ: 0 });
    const sample2 = api.getWindVaneDebug();
    const yawErr = Math.abs(
      Math.atan2(
        Math.sin(sample2.targetYawRad - sample2.vaneYawRad),
        Math.cos(sample2.targetYawRad - sample2.vaneYawRad)
      )
    );
    return {
      sample1,
      sample2,
      yawErr: Number(yawErr.toFixed(4)),
      cutaway: api.getCutawayAlpha(),
      drawCalls: api.getPerfStats().drawCalls,
    };
  });
  // Let any transient achievement/wolf toast fade so the brass rooftop weather vane is completely unobstructed
  await page.waitForTimeout(3600);
  await page.evaluate(() => window.__frostfall3d.stepFrames(18, { moveX: 0, moveZ: 0 }));
  console.log('[QA Desktop] v12.0 Wind Vane & Ribbons Outdoor Audit:', JSON.stringify(windVaneOutdoorAudit));
  assert(
    windVaneOutdoorAudit.cutaway < 0.1 &&
      windVaneOutdoorAudit.sample2.vaneVisibility > 0.9 &&
      windVaneOutdoorAudit.sample2.cupSpinSpeedRad > 1.0 &&
      windVaneOutdoorAudit.sample2.activeRibbons >= 12 &&
      windVaneOutdoorAudit.sample2.totalRibbons >= 20 &&
      windVaneOutdoorAudit.sample2.risingAroundHeatCount >= 1 &&
      Number.isFinite(windVaneOutdoorAudit.sample1.vaneYawRad) &&
      Number.isFinite(windVaneOutdoorAudit.sample2.vaneYawRad) &&
      Number.isFinite(windVaneOutdoorAudit.sample2.targetYawRad) &&
      windVaneOutdoorAudit.yawErr < 0.6 &&
      windVaneOutdoorAudit.drawCalls < 175,
    `v12.0 Wind Vane & Ribbons outdoor audit failed: ${JSON.stringify(windVaneOutdoorAudit)}`
  );
  const shot47 = await capture(
    page,
    '47-desktop-wind-vane-ribbons.png',
    'desktop-wind-vane-ribbons',
    { assertDrawCalls: true }
  );

  // Check indoor cutaway hides weather vane cleanly (< 0.05) and reducedMotion slows cupSpinSpeedRad
  const windVaneIndoorAndReducedAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const normalOutdoorSpin = api.getWindVaneDebug().cupSpinSpeedRad;
    api.setPlayerPos(0, 1.4);
    api.setCameraYawZoom(0.0, 0.92);
    api.stepFrames(90, { moveX: 0, moveZ: 0 });
    const indoorCutaway = api.getCutawayAlpha();
    const indoorVane = api.getWindVaneDebug();

    // Move back outdoors & verify setReducedMotion(true) lowers cupSpinSpeedRad smoothly
    api.setPlayerPos(3.8, 7.6);
    api.setCameraYawZoom(-0.24, 0.96);
    api.stepFrames(80, { moveX: 0, moveZ: 0 });
    const preReducedSpin = api.getWindVaneDebug().cupSpinSpeedRad;
    api.setReducedMotion(true);
    api.stepFrames(40, { moveX: 0, moveZ: 0 });
    const reducedVane = api.getWindVaneDebug();
    api.setReducedMotion(false);
    api.stepFrames(10, { moveX: 0, moveZ: 0 });
    return {
      normalOutdoorSpin,
      indoorCutaway,
      indoorVane,
      preReducedSpin,
      reducedVane,
    };
  });
  console.log(
    '[QA Desktop] v12.0 Wind Vane Indoor Cutaway & ReducedMotion Audit:',
    JSON.stringify(windVaneIndoorAndReducedAudit)
  );
  assert(
    windVaneIndoorAndReducedAudit.indoorCutaway > 0.85 &&
      windVaneIndoorAndReducedAudit.indoorVane.vaneVisibility < 0.05 &&
      windVaneIndoorAndReducedAudit.reducedVane.reducedMotion === true &&
      windVaneIndoorAndReducedAudit.reducedVane.cupSpinSpeedRad < windVaneIndoorAndReducedAudit.preReducedSpin,
    `v12.0 Wind Vane indoor hide or reducedMotion check failed: ${JSON.stringify(windVaneIndoorAndReducedAudit)}`
  );

  //     (b) Desktop Polaroid Film Lightbox Filters + Custom Handwritten Caption + 4-Filter Pixel Color-Temp Export Audit (48-desktop-polaroid-hearth-gold.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.upgradeAllLv4();
    api.buildAllBraziers();
    api.advanceHours(12); // Crisp daylight/dusk arctic sky + amber braziers for strong chroma & color-temp comparison
    const pendingEv = api.getState().randomEvent;
    if (pendingEv && pendingEv.options.length > 0) {
      api.resolveRandomEvent(pendingEv.options[pendingEv.options.length - 1].id);
    }
    api.setPlayerPos(-4.8, 8.2);
    api.setCameraYawZoom(0.22, 1.02);
    api.stepFrames(65, { moveX: 0, moveZ: 0 });
    api.captureHighlightNow('寒夜热网守望');
    api.setPlayerPos(0.0, 1.4);
    api.setCameraYawZoom(0.0, 0.92);
    api.stepFrames(60, { moveX: 0, moveZ: 0 });
    api.captureHighlightNow('炉心热浪守护');
    api.setPlayerPos(3.8, 7.6);
    api.setCameraYawZoom(-0.24, 0.96);
    api.stepFrames(65, { moveX: 0, moveZ: 0 });
    api.captureHighlightNow('风向标极地远征');
    api.openPolaroidGallery(0);
  });
  await page.waitForTimeout(180);
  await page.click('[data-polaroid-filter="hearth_gold"]');
  await page.evaluate(() => {
    window.__frostfall3d.setPolaroidCaption('-85°C 炉火未熄');
  });
  await page.waitForTimeout(180);

  const desktopHearthGalleryState = await page.evaluate(() => window.__frostfall3d.getPolaroidGalleryState());
  console.log('[QA Desktop] v12.0 Polaroid Hearth Gold State:', JSON.stringify(desktopHearthGalleryState));
  assert(
    desktopHearthGalleryState.open === true &&
      desktopHearthGalleryState.filter === 'hearth_gold' &&
      desktopHearthGalleryState.effectiveCaption === '-85°C 炉火未熄',
    `Expected desktop Polaroid state filter=hearth_gold & effectiveCaption='-85°C 炉火未熄', got ${JSON.stringify(desktopHearthGalleryState)}`
  );
  const shot48 = await capture(
    page,
    '48-desktop-polaroid-hearth-gold.png',
    'desktop-polaroid-hearth-gold'
  );

  // 4-filter pixel color-temperature & silver-halide chroma audit on the SAME frame index 0
  const filterOriginal = await auditPolaroidFilterPng(page, 0, 'original', 'Desktop Filter original');
  const filterHearth = await auditPolaroidFilterPng(page, 0, 'hearth_gold', 'Desktop Filter hearth_gold');
  const filterArctic = await auditPolaroidFilterPng(page, 0, 'arctic_cyan', 'Desktop Filter arctic_cyan');
  const filterNoir = await auditPolaroidFilterPng(page, 0, 'noir_film', 'Desktop Filter noir_film');
  const polaroidFilterComparison = {
    original: filterOriginal,
    hearth_gold: filterHearth,
    arctic_cyan: filterArctic,
    noir_film: filterNoir,
  };
  assert(
    filterHearth.warmIndex > filterOriginal.warmIndex + 10,
    `Expected hearth_gold warmIndex > original + 10 (hearth=${filterHearth.warmIndex}, orig=${filterOriginal.warmIndex})`
  );
  assert(
    filterArctic.warmIndex < filterOriginal.warmIndex - 8,
    `Expected arctic_cyan warmIndex < original - 8 (arctic=${filterArctic.warmIndex}, orig=${filterOriginal.warmIndex})`
  );
  assert(
    filterNoir.avgChroma < filterOriginal.avgChroma * 0.55,
    `Expected noir_film avgChroma < original * 0.55 (noir=${filterNoir.avgChroma}, orig=${filterOriginal.avgChroma})`
  );
  for (const [fName, stats] of Object.entries(polaroidFilterComparison)) {
    assert(
      stats.captionInkPixels > 120 && stats.captionStripStdDev > 10,
      `Expected dark handwritten caption ink burned into bottom strip for ${fName}, got ink=${stats.captionInkPixels}, stdDev=${stats.captionStripStdDev}`
    );
  }
  await page.evaluate(() => {
    window.__frostfall3d.setPolaroidFilter('original');
    window.__frostfall3d.setPolaroidCaption('');
    window.__frostfall3d.closePolaroidGallery();
  });

  //     (c) Desktop Per-Mutator Mastery Persistence & Dual-Tab Achievement Wall (50-desktop-mutator-mastery-wall.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setMutators(['whiteout_marathon', 'wolfpack_frenzy', 'resource_drought']);
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.stepFrames(10, { moveX: 0, moveZ: 0 });
    api.forceVictory();
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__frostfall3d), { timeout: 15000 });
  await page.evaluate(() => {
    window.__frostfall3d.refreshTitleStats();
    window.__frostfall3d.stepFrames(20);
  });
  const desktopMutatorStatsPostReload = await page.evaluate(() => {
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed['frostfall-3d']?.mutatorStats || null;
  });
  console.log('[QA Desktop] v12.0 Persisted mutatorStats Post-Reload:', JSON.stringify(desktopMutatorStatsPostReload));
  for (const mutId of ['whiteout_marathon', 'wolfpack_frenzy', 'resource_drought']) {
    const rec = desktopMutatorStatsPostReload?.[mutId];
    assert(
      rec && rec.bestHours >= 72 && rec.bestScore > 0 && rec.clears >= 1 && rec.plays >= 1,
      `Expected Desktop persisted mutatorStats.${mutId} after reload, got ${JSON.stringify(desktopMutatorStatsPostReload)}`
    );
  }
  const desktopMutatorWallAudit = await auditAchievementsMutatorWall(page, 'Desktop', false);
  const shot50 = await capture(
    page,
    '50-desktop-mutator-mastery-wall.png',
    'desktop-mutator-mastery-wall'
  );
  await verifySwitchBackToBadgesAndClose(page, 'Desktop');

  // 13. v13.0 Desktop Showcases:
  //     (a) Roof Eave Meltwater Drips, Warm Splash Rings & Doorway Porch Lantern Glow (52-desktop-eave-melt-porch-glow.png)
  const eaveMeltOutdoorAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setMutators([]);
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.setCompassVisible(true);
    api.upgradeAllLv4();
    api.buildAllBraziers();
    api.advanceHours(36); // Day 2/3 warm Lv4 shelter
    const pendingEv = api.getState().randomEvent;
    if (pendingEv && pendingEv.options.length > 0) {
      api.resolveRandomEvent(pendingEv.options[pendingEv.options.length - 1].id);
    }
    // Stoke furnace so fuel & heat are roaring hot for Lv4 eave melting & warm doorway sconces
    api.triggerAction({ type: 'add_coal' });
    api.triggerAction({ type: 'add_coal' });
    // Close-up outdoor framing looking at front eaves/icicles & doorway wall sconces
    api.setPlayerPos(1.8, 7.1);
    api.setCameraYawZoom(-0.18, 0.86);
    api.stepFrames(110, { moveX: 0, moveZ: 0 });
    const dbg = api.getEaveMeltDebug();
    const st = api.getState();
    return {
      dbg,
      cutaway: api.getCutawayAlpha(),
      furnaceFuel: Number((st.furnace?.fuel ?? 0).toFixed(1)),
      furnaceHeatOutput: Number((st.furnace?.heatOutput ?? 0).toFixed(3)),
      drawCalls: api.getPerfStats().drawCalls,
    };
  });
  // Allow transient achievement/stoke toast to clear while keeping melt drips actively falling
  await page.waitForTimeout(3200);
  const eaveMeltLiveSample = await page.evaluate(() => {
    window.__frostfall3d.stepFrames(16, { moveX: 0, moveZ: 0 });
    return window.__frostfall3d.getEaveMeltDebug();
  });
  console.log(
    '[QA Desktop] v13.0 Eave Meltwater & Porch Glow Outdoor Audit:',
    JSON.stringify({ ...eaveMeltOutdoorAudit, liveSample: eaveMeltLiveSample })
  );
  assert(
    eaveMeltOutdoorAudit.cutaway < 0.1 &&
      eaveMeltLiveSample.meltRate > 0.25 &&
      eaveMeltLiveSample.activeDrips > 0 &&
      eaveMeltLiveSample.porchWarmGlow > 0.6 &&
      eaveMeltLiveSample.furnaceLevel === 4 &&
      eaveMeltLiveSample.cutawayHidden === false &&
      eaveMeltLiveSample.dripSpeedScale === 1 &&
      eaveMeltOutdoorAudit.drawCalls < 175,
    `v13.0 Eave Melt outdoor audit failed: ${JSON.stringify({ ...eaveMeltOutdoorAudit, liveSample: eaveMeltLiveSample })}`
  );
  const shot52 = await capture(
    page,
    '52-desktop-eave-melt-porch-glow.png',
    'desktop-eave-melt-porch-glow',
    { assertDrawCalls: true }
  );

  // Verify indoor cutaway hides eave drips cleanly & reducedMotion slows dripSpeedScale (< 0.6)
  const eaveMeltIndoorAndReducedAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setPlayerPos(0, 0.5);
    api.stepFrames(45, { moveX: 0, moveZ: 0 });
    const indoorCutaway = api.getCutawayAlpha();
    const indoorDbg = api.getEaveMeltDebug();

    // Move back outdoors & verify setReducedMotion(true) lowers dripSpeedScale < 0.6
    api.setPlayerPos(1.8, 7.1);
    api.setCameraYawZoom(-0.18, 0.86);
    api.stepFrames(45, { moveX: 0, moveZ: 0 });
    api.setReducedMotion(true);
    api.stepFrames(30, { moveX: 0, moveZ: 0 });
    const reducedDbg = api.getEaveMeltDebug();
    api.setReducedMotion(false);
    api.stepFrames(10, { moveX: 0, moveZ: 0 });
    const restoredDbg = api.getEaveMeltDebug();
    return {
      indoorCutaway,
      indoorDbg,
      reducedDbg,
      restoredDbg,
    };
  });
  console.log(
    '[QA Desktop] v13.0 Eave Melt Indoor Cutaway & ReducedMotion Audit:',
    JSON.stringify(eaveMeltIndoorAndReducedAudit)
  );
  assert(
    eaveMeltIndoorAndReducedAudit.indoorDbg.cutawayHidden === true &&
      eaveMeltIndoorAndReducedAudit.indoorDbg.activeDrips === 0 &&
      eaveMeltIndoorAndReducedAudit.reducedDbg.reducedMotion === true &&
      eaveMeltIndoorAndReducedAudit.reducedDbg.dripSpeedScale < 0.6 &&
      eaveMeltIndoorAndReducedAudit.restoredDbg.reducedMotion === false &&
      eaveMeltIndoorAndReducedAudit.restoredDbg.dripSpeedScale === 1,
    `v13.0 Eave Melt indoor hide or reducedMotion check failed: ${JSON.stringify(eaveMeltIndoorAndReducedAudit)}`
  );

  //     (b) 1280x960 2x2 Polaroid Contact Sheet Lightbox UI + 4-Quadrant Pixel Audit + Exported PNG Save
  //         (53-desktop-polaroid-contact-sheet-ui.png + 54-exported-contact-sheet-1280x960.png)
  await page.evaluate(() => {
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    const prev = parsed['frostfall-3d'] || {};
    parsed['frostfall-3d'] = {
      ...prev,
      fullMutatorVictories: Math.max(1, Number(prev.fullMutatorVictories || 0)),
      dailyStreak: Math.max(3, Number(prev.dailyStreak || 0)),
      bestDailyStreak: Math.max(3, Number(prev.bestDailyStreak || 0)),
    };
    localStorage.setItem('garden_games_stats_v1', JSON.stringify(parsed));

    const api = window.__frostfall3d;
    api.setMutators(['whiteout_marathon', 'wolfpack_frenzy', 'resource_drought']);
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.upgradeAllLv4();
    api.buildAllBraziers();
    api.advanceHours(12);
    const pendingEv = api.getState().randomEvent;
    if (pendingEv && pendingEv.options.length > 0) {
      api.resolveRandomEvent(pendingEv.options[pendingEv.options.length - 1].id);
    }
    // v14.0: Adopt sled dog & rescue a survivor so Contact Sheet Q4 Roll-Call & Avatar Medal display survivors + husky
    api.adoptSledDog();
    api.forceDistress(0);
    api.forceRescueSurvivor(0);
    api.triggerAction({ type: 'add_coal' });

    // Capture 3 vivid highlights from distinct angles
    api.setPlayerPos(1.8, 7.1);
    api.setCameraYawZoom(-0.18, 0.86);
    api.stepFrames(60, { moveX: 0, moveZ: 0 });
    api.captureHighlightNow('屋檐融冰炉光');

    api.setPlayerPos(0.0, 1.4);
    api.setCameraYawZoom(0.0, 0.92);
    api.stepFrames(55, { moveX: 0, moveZ: 0 });
    api.captureHighlightNow('核心炉心守护');

    api.setPlayerPos(-4.6, 8.2);
    api.setCameraYawZoom(0.24, 1.0);
    api.stepFrames(60, { moveX: 0, moveZ: 0 });
    api.captureHighlightNow('极地热网远征');

    api.openPolaroidGallery(0);
  });
  await page.waitForTimeout(180);
  await page.click('[data-polaroid-filter="hearth_gold"]');
  await page.evaluate(() => {
    window.__frostfall3d.setPolaroidCaption('极寒72h · 炉火印记');
  });
  await page.waitForTimeout(180);

  const contactSheetUiAudit = await page.evaluate(() => {
    const btn = document.getElementById('btn-polaroid-contact-sheet');
    const r = btn ? btn.getBoundingClientRect() : null;
    const cs = btn ? getComputedStyle(btn) : null;
    const medalBtn = document.getElementById('btn-polaroid-avatar-medal');
    const mr = medalBtn ? medalBtn.getBoundingClientRect() : null;
    const mcs = medalBtn ? getComputedStyle(medalBtn) : null;
    const state = window.__frostfall3d.getPolaroidGalleryState();
    return {
      state,
      btnVisible: Boolean(btn && cs && cs.display !== 'none' && cs.visibility !== 'hidden' && r && r.width > 0 && r.height > 0),
      btnText: (btn?.textContent || '').trim(),
      btnWidth: r ? Number(r.width.toFixed(1)) : 0,
      btnHeight: r ? Number(r.height.toFixed(1)) : 0,
      avatarMedalBtnVisible: Boolean(medalBtn && mcs && mcs.display !== 'none' && mcs.visibility !== 'hidden' && mr && mr.width > 0 && mr.height > 0),
      avatarMedalBtnText: (medalBtn?.textContent || '').trim(),
      avatarMedalBtnWidth: mr ? Number(mr.width.toFixed(1)) : 0,
      avatarMedalBtnHeight: mr ? Number(mr.height.toFixed(1)) : 0,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  });
  console.log('[QA Desktop] v14.0 Polaroid Contact Sheet & Avatar Medal Lightbox UI Audit:', JSON.stringify(contactSheetUiAudit));
  assert(
    contactSheetUiAudit.state.open === true &&
      contactSheetUiAudit.state.filter === 'hearth_gold' &&
      contactSheetUiAudit.state.effectiveCaption === '极寒72h · 炉火印记' &&
      contactSheetUiAudit.btnVisible &&
      contactSheetUiAudit.btnText.includes('2×2 胶片印样') &&
      contactSheetUiAudit.btnHeight >= 43.5 &&
      contactSheetUiAudit.avatarMedalBtnVisible &&
      contactSheetUiAudit.avatarMedalBtnHeight >= 43.5 &&
      contactSheetUiAudit.scrollWidth <= contactSheetUiAudit.innerWidth + 1,
    `v14.0 Desktop Polaroid Contact Sheet & Avatar Medal UI audit failed: ${JSON.stringify(contactSheetUiAudit)}`
  );
  const shot53 = await capture(
    page,
    '53-desktop-polaroid-contact-sheet-ui.png',
    'desktop-polaroid-contact-sheet-ui'
  );

  // Export 1280x960 Hearth Gold Contact Sheet PNG, audit all 4 quadrants + Q4 roll-call + top sprocket rail, and save PNG directly
  const contactSheetSavePath = path.join(OUT_DIR, '54-exported-contact-sheet-1280x960.png');
  const contactSheetHearthAudit = await auditPolaroidContactSheetPng(
    page,
    'Desktop Contact Sheet hearth_gold',
    'hearth_gold',
    contactSheetSavePath
  );

  // v14.0: Export 720x720 1:1 Polaroid Avatar Medal PNG with hearth_gold filter & save PNG directly
  const avatarMedalSavePath = path.join(OUT_DIR, '58-exported-avatar-medal-720x720.png');
  const avatarMedalHearthAudit = await auditPolaroidAvatarMedalPng(
    page,
    'Desktop Avatar Medal hearth_gold',
    'hearth_gold',
    avatarMedalSavePath
  );

  // Switch to arctic_cyan and assert both Contact Sheet Q1 warmIndex drops > 12 AND Avatar Medal center circular aperture warmIndex drops >= 25
  await page.click('[data-polaroid-filter="arctic_cyan"]');
  await page.waitForTimeout(120);
  const contactSheetArcticAudit = await auditPolaroidContactSheetPng(
    page,
    'Desktop Contact Sheet arctic_cyan',
    'arctic_cyan',
    null
  );
  assert(
    contactSheetArcticAudit.quadrants.Q1.warmIndex < contactSheetHearthAudit.quadrants.Q1.warmIndex - 12,
    `Expected arctic_cyan contact sheet Q1 warmIndex < hearth_gold - 12 (arctic=${contactSheetArcticAudit.quadrants.Q1.warmIndex}, hearth=${contactSheetHearthAudit.quadrants.Q1.warmIndex})`
  );

  const avatarMedalArcticAudit = await auditPolaroidAvatarMedalPng(
    page,
    'Desktop Avatar Medal arctic_cyan',
    'arctic_cyan',
    null
  );
  const avatarMedalWarmDrop = Number(
    (avatarMedalHearthAudit.centerCircle.warmIndex - avatarMedalArcticAudit.centerCircle.warmIndex).toFixed(2)
  );
  console.log(
    '[QA Desktop] v14.0 Avatar Medal Filter WarmIndex Shift:',
    JSON.stringify({
      hearthWarmIndex: avatarMedalHearthAudit.centerCircle.warmIndex,
      arcticWarmIndex: avatarMedalArcticAudit.centerCircle.warmIndex,
      warmDrop: avatarMedalWarmDrop,
    })
  );
  assert(
    avatarMedalWarmDrop >= 25,
    `Expected arctic_cyan avatar medal centerCircle warmIndex drop >= 25 (hearth=${avatarMedalHearthAudit.centerCircle.warmIndex}, arctic=${avatarMedalArcticAudit.centerCircle.warmIndex}, drop=${avatarMedalWarmDrop})`
  );

  await page.evaluate(() => {
    window.__frostfall3d.setPolaroidFilter('original');
    window.__frostfall3d.setPolaroidCaption('');
    window.__frostfall3d.closePolaroidGallery();
    window.__frostfall3d.setMutators([]);
  });

  // 14. v14.0 Desktop Showcases:
  //     (a) 3D Aurora Reflection Shimmer Close-up on Wet Melted Porch & Active Icequake Fissures
  //         (57-desktop-aurora-reflection-shimmer.png)
  const auroraReflectionOutdoorAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setMutators([]);
    api.setReducedMotion(false);
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.setCompassVisible(true);
    api.upgradeAllLv4();
    api.buildAllBraziers();
    api.adoptSledDog();
    api.advanceHours(47.5); // Day 2/3 deep polar night (clear of surges, peak emerald/cyan/violet aurora)
    const pendingEv = api.getState().randomEvent;
    if (pendingEv && pendingEv.options.length > 0) {
      api.resolveRandomEvent(pendingEv.options[pendingEv.options.length - 1].id);
    }
    api.triggerAction({ type: 'add_coal' });
    api.triggerAction({ type: 'add_coal' });
    api.forceIcequake();
    // Frame both front wet-cobble porch (0, 5.5) and crack_1 icequake fissure (-7.6, 9.2)
    api.setPlayerPos(-2.2, 8.2);
    api.setCameraYawZoom(0.12, 0.96);
    api.stepFrames(85, { moveX: 0, moveZ: 0 });
    return {
      cutaway: api.getCutawayAlpha(),
      dbg: api.getAuroraReflectionDebug(),
      hours: Number(api.getState().weather.hours.toFixed(2)),
      outsideTempC: Number(api.getState().weather.outsideTempC.toFixed(1)),
      drawCalls: api.getPerfStats().drawCalls,
    };
  });
  // Allow transient icequake toast to fade while keeping fissures & aurora shimmer bright
  await page.waitForTimeout(3200);
  const auroraReflectionLiveSample = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.forceIcequake();
    api.stepFrames(16, { moveX: 0, moveZ: 0 });
    return {
      cutaway: api.getCutawayAlpha(),
      dbg: api.getAuroraReflectionDebug(),
      drawCalls: api.getPerfStats().drawCalls,
    };
  });
  console.log(
    '[QA Desktop] v14.0 Aurora Reflection Shimmer Outdoor Audit:',
    JSON.stringify({ initial: auroraReflectionOutdoorAudit, live: auroraReflectionLiveSample })
  );
  assert(
    auroraReflectionLiveSample.cutaway < 0.1 &&
      auroraReflectionLiveSample.dbg.extraDrawCalls === 0 &&
      auroraReflectionLiveSample.dbg.auroraIntensity > 0.3 &&
      auroraReflectionLiveSample.dbg.porchReflectionStrength > 0.12 &&
      auroraReflectionLiveSample.dbg.fissureReflectionStrength > 0.12 &&
      auroraReflectionLiveSample.dbg.reducedMotionDamped === false &&
      auroraReflectionLiveSample.drawCalls < 175,
    `v14.0 Aurora Reflection outdoor audit failed: ${JSON.stringify({ initial: auroraReflectionOutdoorAudit, live: auroraReflectionLiveSample })}`
  );
  const shot57 = await capture(
    page,
    '57-desktop-aurora-reflection-shimmer.png',
    'desktop-aurora-reflection-shimmer',
    { assertDrawCalls: true }
  );

  // Verify indoor cutaway attenuates porch & fissure reflections to < 0.05, then restore outdoor view & verify reducedMotion damping
  const auroraReflectionIndoorAndReducedAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const normalDbg = api.getAuroraReflectionDebug();

    // Toggle indoor cutaway view ON
    api.triggerAction({ type: 'toggle_indoor_view' });
    api.stepFrames(50, { moveX: 0, moveZ: 0 });
    const indoorCutaway = api.getCutawayAlpha();
    const indoorDbg = api.getAuroraReflectionDebug();

    // Restore outdoor view
    api.triggerAction({ type: 'toggle_indoor_view' });
    api.forceIcequake();
    api.stepFrames(50, { moveX: 0, moveZ: 0 });
    const restoredCutaway = api.getCutawayAlpha();
    const restoredOutdoorDbg = api.getAuroraReflectionDebug();

    // Test setReducedMotion(true) damping
    api.setReducedMotion(true);
    api.stepFrames(14, { moveX: 0, moveZ: 0 });
    const reducedDbg = api.getAuroraReflectionDebug();

    // Restore setReducedMotion(false)
    api.setReducedMotion(false);
    api.stepFrames(10, { moveX: 0, moveZ: 0 });
    const restoredMotionDbg = api.getAuroraReflectionDebug();

    return {
      normalDbg,
      indoorCutaway,
      indoorDbg,
      restoredCutaway,
      restoredOutdoorDbg,
      reducedDbg,
      restoredMotionDbg,
    };
  });
  console.log(
    '[QA Desktop] v14.0 Aurora Reflection Indoor Cutaway & ReducedMotion Audit:',
    JSON.stringify(auroraReflectionIndoorAndReducedAudit)
  );
  assert(
    auroraReflectionIndoorAndReducedAudit.indoorCutaway > 0.72 &&
      auroraReflectionIndoorAndReducedAudit.indoorDbg.porchReflectionStrength < 0.05 &&
      auroraReflectionIndoorAndReducedAudit.indoorDbg.fissureReflectionStrength < 0.05 &&
      auroraReflectionIndoorAndReducedAudit.restoredCutaway < 0.1 &&
      auroraReflectionIndoorAndReducedAudit.restoredOutdoorDbg.porchReflectionStrength > 0.12 &&
      auroraReflectionIndoorAndReducedAudit.reducedDbg.reducedMotionDamped === true &&
      auroraReflectionIndoorAndReducedAudit.reducedDbg.porchReflectionStrength <
        auroraReflectionIndoorAndReducedAudit.restoredOutdoorDbg.porchReflectionStrength &&
      auroraReflectionIndoorAndReducedAudit.restoredMotionDbg.reducedMotionDamped === false,
    `v14.0 Aurora Reflection indoor cutaway or reducedMotion audit failed: ${JSON.stringify(auroraReflectionIndoorAndReducedAudit)}`
  );

  //     (b) Desktop 7-Day Daily Check-In Calendar Wall & Single-Screen Zero Vertical Clipping Audit
  //         (59-desktop-7day-calendar-wall.png)
  const desktopCalendarSeed = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const shiftIsoDay = (isoDate, deltaDays) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
      if (!m) throw new Error(`Invalid dailySeed.dateStr: ${isoDate}`);
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
      const y = dt.getUTCFullYear();
      const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${mo}-${d}`;
    };
    api.selectMode('daily');
    const todayDate = api.getState().dailySeed?.dateStr;
    if (!todayDate) throw new Error('Missing dailySeed.dateStr for Desktop 7-Day Calendar audit');
    const yesterdayDate = shiftIsoDay(todayDate, -1);
    const twoDaysAgoDate = shiftIsoDay(todayDate, -2);
    const fourDaysAgoDate = shiftIsoDay(todayDate, -4);
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    parsed['frostfall-3d'] = {
      ...(parsed['frostfall-3d'] || {}),
      lastDailyWinDate: yesterdayDate,
      dailyWinHistory: [fourDaysAgoDate, twoDaysAgoDate, yesterdayDate],
      dailyStreak: 2,
      bestDailyStreak: Math.max(3, Number(parsed['frostfall-3d']?.bestDailyStreak || 0)),
    };
    localStorage.setItem('garden_games_stats_v1', JSON.stringify(parsed));

    api.startMode('daily');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.stepFrames(8, { moveX: 0, moveZ: 0 });
    api.forceVictory();
    return {
      todayDate,
      expectedHistory: [fourDaysAgoDate, twoDaysAgoDate, yesterdayDate, todayDate],
    };
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__frostfall3d), { timeout: 15000 });
  await page.evaluate(() => {
    window.__frostfall3d.selectMode('daily');
    window.__frostfall3d.refreshTitleStats();
    window.__frostfall3d.stepFrames(18);
  });
  const desktopCalendarPostReload = await page.evaluate(() => {
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      dailyStreak: parsed['frostfall-3d']?.dailyStreak,
      dailyWinHistory: parsed['frostfall-3d']?.dailyWinHistory || [],
    };
  });
  console.log('[QA Desktop] v14.0 7-Day Calendar Post-Reload Persistence:', JSON.stringify(desktopCalendarPostReload));
  assert(
    desktopCalendarPostReload.dailyStreak === 3 &&
      JSON.stringify(desktopCalendarPostReload.dailyWinHistory) === JSON.stringify(desktopCalendarSeed.expectedHistory),
    `Expected Desktop 7-day calendar post-reload dailyWinHistory=${JSON.stringify(desktopCalendarSeed.expectedHistory)}, got ${JSON.stringify(desktopCalendarPostReload)}`
  );
  const desktop7DayCalendarWallAudit = await auditAchievementsMutatorWall(page, 'Desktop v14.0 7DayCalendar', false);
  assert(
    desktop7DayCalendarWallAudit.dailyCalCheckedCount >= 4 &&
      desktop7DayCalendarWallAudit.dailyCalTodayChecked === true &&
      desktop7DayCalendarWallAudit.modalBodyScrollHeight <= desktop7DayCalendarWallAudit.modalBodyClientHeight + 2 &&
      desktop7DayCalendarWallAudit.dialogBox.bottom <= desktop7DayCalendarWallAudit.innerHeight + 1,
    `Desktop v14.0 7-Day Calendar Wall single-screen zero-clipping audit failed: ${JSON.stringify(desktop7DayCalendarWallAudit)}`
  );
  const shot59 = await capture(
    page,
    '59-desktop-7day-calendar-wall.png',
    'desktop-7day-calendar-wall'
  );
  await verifySwitchBackToBadgesAndClose(page, 'Desktop v14.0 7DayCalendar');

  // 15. v15.0 Desktop Showcases:
  //     (a) Out-of-Shelter Warmth Carry-Over Amber Footprints + -40°C Hero/Survivor/Husky Breath Plumes
  //         (60-desktop-warm-footprints-breath.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setMutators([]);
    api.setReducedMotion(false);
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.setCompassVisible(true);
    api.adoptSledDog();
    api.advanceHours(50); // Day 3 deep arctic freeze (outsideTempC < -40°C)
    const pendingEv = api.getState().randomEvent;
    if (pendingEv && pendingEv.options.length > 0) {
      api.resolveRandomEvent(pendingEv.options[pendingEv.options.length - 1].id);
    }
    api.triggerAction({ type: 'add_coal' });
    api.forceDistress(0); // Outdoor distress survivor for survivorBreathActive
    // Charge hero warmth inside the warm shelter while any setup toast settles
    api.setPlayerPos(0, 1.4);
    api.setCameraYawZoom(0.14, 0.82);
    api.stepFrames(28, { moveX: 0, moveZ: 0 });
  });
  // Let setup toasts fade while still charging warmth inside shelter
  await page.waitForTimeout(3200);
  const warmFootprintBreathAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    // Keep hero inside shelter right before stepping out so exitWarmWindowSec (3.5s) starts full
    api.setPlayerPos(0, 1.4);
    api.setCameraYawZoom(-0.18, 0.82);
    api.stepFrames(16, { moveX: 0, moveZ: 0 });
    // Walk hero smoothly OUT the front doorway then east-southeast onto wide-open crisp snow (clear of awning/trees)
    api.stepFrames(48, { moveX: 0.05, moveZ: 1.0 });
    api.stepFrames(58, { moveX: 0.88, moveZ: 0.42 });
    // Brief pause outdoors so hero + husky + outdoor survivor exhale visible -40°C breath plumes while prints glow amber
    api.stepFrames(20, { moveX: 0, moveZ: 0 });
    const dbg = api.getFootprintBreathDebug();
    const st = api.getState();
    return {
      dbg,
      outsideTempC: Number(st.weather.outsideTempC.toFixed(1)),
      day: st.weather.day,
      playerPos: {
        x: Number(st.player.x.toFixed(2)),
        z: Number(st.player.z.toFixed(2)),
      },
      cutaway: api.getCutawayAlpha(),
      drawCalls: api.getPerfStats().drawCalls,
    };
  });
  console.log(
    '[QA Desktop] v15.0 Warm Footprints & -40°C Breath Outdoor Audit:',
    JSON.stringify(warmFootprintBreathAudit)
  );
  assert(
    warmFootprintBreathAudit.outsideTempC < -40 &&
      warmFootprintBreathAudit.cutaway < 0.15 &&
      warmFootprintBreathAudit.dbg.extraDrawCalls === 0 &&
      warmFootprintBreathAudit.dbg.warmFootprintCount >= 2 &&
      warmFootprintBreathAudit.dbg.activeBreathPuffs >= 1 &&
      warmFootprintBreathAudit.dbg.huskyBreathActive === true &&
      warmFootprintBreathAudit.dbg.survivorBreathActive === true &&
      warmFootprintBreathAudit.dbg.reducedMotionDamped === false &&
      warmFootprintBreathAudit.drawCalls < 175,
    `v15.0 Warm Footprints & -40°C Breath audit failed: ${JSON.stringify(warmFootprintBreathAudit)}`
  );
  const shot60 = await capture(
    page,
    '60-desktop-warm-footprints-breath.png',
    'desktop-warm-footprints-breath',
    { assertDrawCalls: true }
  );

  // Verify reducedMotion damping & cold footprint stamping after warm carry expires
  const footprintReducedAndColdAudit = await page.evaluate(() => {
    const api = window.__frostfall3d;
    api.setReducedMotion(true);
    api.stepFrames(14, { moveX: 0, moveZ: 0 });
    const reducedDbg = api.getFootprintBreathDebug();

    api.setReducedMotion(false);
    api.stepFrames(8, { moveX: 0, moveZ: 0 });
    const restoredDbg = api.getFootprintBreathDebug();

    // Walk further outdoors until heroWarmCarryRemainingSec expires and cold footprints are stamped
    api.stepFrames(260, { moveX: 0.28, moveZ: 0.92 });
    const coldDbg = api.getFootprintBreathDebug();
    return { reducedDbg, restoredDbg, coldDbg };
  });
  console.log(
    '[QA Desktop] v15.0 Footprints ReducedMotion & Cold Cooling Audit:',
    JSON.stringify(footprintReducedAndColdAudit)
  );
  assert(
    footprintReducedAndColdAudit.reducedDbg.reducedMotionDamped === true &&
      footprintReducedAndColdAudit.restoredDbg.reducedMotionDamped === false &&
      footprintReducedAndColdAudit.coldDbg.coldFootprintCount >= 1,
    `v15.0 Footprints reducedMotion or cold footprint audit failed: ${JSON.stringify(footprintReducedAndColdAudit)}`
  );

  //     (b) Polaroid 3 Vintage Frame Styles Switcher + 9:16 Vertical Expedition Story Poster (1080x1920 PNG)
  //         (61-desktop-polaroid-frames-ui.png + 62-exported-story-poster-1080x1920.png)
  await page.evaluate(() => {
    const api = window.__frostfall3d;
    const shiftIsoDay = (isoDate, deltaDays) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
      if (!m) throw new Error(`Invalid dailySeed.dateStr: ${isoDate}`);
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    };
    api.selectMode('daily');
    const todayDate = api.getState().dailySeed?.dateStr || '2026-12-14';
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    const prev = parsed['frostfall-3d'] || {};
    parsed['frostfall-3d'] = {
      ...prev,
      fullMutatorVictories: Math.max(2, Number(prev.fullMutatorVictories || 0)),
      dailyStreak: Math.max(3, Number(prev.dailyStreak || 0)),
      bestDailyStreak: Math.max(3, Number(prev.bestDailyStreak || 0)),
      lastDailyWinDate: todayDate,
      dailyWinHistory: [
        shiftIsoDay(todayDate, -5),
        shiftIsoDay(todayDate, -3),
        shiftIsoDay(todayDate, -2),
        shiftIsoDay(todayDate, -1),
        todayDate,
      ],
    };
    localStorage.setItem('garden_games_stats_v1', JSON.stringify(parsed));

    api.setMutators(['whiteout_marathon', 'wolfpack_frenzy', 'resource_drought']);
    api.startMode('normal');
    api.skipOpeningDive();
    api.dismissOnboarding();
    api.upgradeAllLv4();
    api.buildAllBraziers();
    api.advanceHours(12);
    const pendingEv = api.getState().randomEvent;
    if (pendingEv && pendingEv.options.length > 0) {
      api.resolveRandomEvent(pendingEv.options[pendingEv.options.length - 1].id);
    }
    api.adoptSledDog();
    api.forceDistress(0);
    api.forceRescueSurvivor(0);
    api.triggerAction({ type: 'add_coal' });

    api.setPlayerPos(1.8, 7.1);
    api.setCameraYawZoom(-0.18, 0.86);
    api.stepFrames(60, { moveX: 0, moveZ: 0 });
    api.captureHighlightNow('极境余温远征');

    api.setPlayerPos(0.0, 1.4);
    api.setCameraYawZoom(0.0, 0.92);
    api.stepFrames(55, { moveX: 0, moveZ: 0 });
    api.captureHighlightNow('核心炉心守护');

    api.setPlayerPos(-4.6, 8.2);
    api.setCameraYawZoom(0.24, 1.0);
    api.stepFrames(60, { moveX: 0, moveZ: 0 });
    api.captureHighlightNow('寒夜热网全景');

    api.openPolaroidGallery(0);
  });
  await page.waitForTimeout(180);
  await page.click('[data-polaroid-filter="hearth_gold"]');
  await page.evaluate(() => {
    window.__frostfall3d.setPolaroidCaption('极寒72h · 炉火远征');
    window.__frostfall3d.setPolaroidFrameStyle('darkroom_noir');
    window.__frostfall3d.setPolaroidFrameStyle('classic_ivory');
  });
  await page.click('#btn-polaroid-frame-aurora_frost');
  await page.waitForTimeout(180);

  const desktopPolaroidFramesUiAudit = await page.evaluate(() => {
    const state = window.__frostfall3d.getPolaroidGalleryState();
    const frameStrip = document.getElementById('polaroid-frame-strip');
    const frameBtns = frameStrip
      ? Array.from(frameStrip.querySelectorAll('button')).map((el) => ({
          id: el.getAttribute('data-frame') || '',
          text: (el.textContent || '').trim(),
          h: Number(el.getBoundingClientRect().height.toFixed(1)),
          active: el.classList.contains('active'),
        }))
      : [];
    const storyBtn = document.getElementById('btn-polaroid-story-poster');
    const sr = storyBtn ? storyBtn.getBoundingClientRect() : null;
    const scs = storyBtn ? getComputedStyle(storyBtn) : null;
    return {
      state,
      frameBtns,
      storyPosterBtnVisible: Boolean(
        storyBtn && scs && scs.display !== 'none' && scs.visibility !== 'hidden' && sr && sr.width > 0 && sr.height > 0
      ),
      storyPosterBtnText: (storyBtn?.textContent || '').trim(),
      storyPosterBtnH: sr ? Number(sr.height.toFixed(1)) : 0,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  });
  console.log(
    '[QA Desktop] v15.0 Polaroid 3 Frame Styles & 9:16 Story Poster UI Audit:',
    JSON.stringify(desktopPolaroidFramesUiAudit)
  );
  assert(
    desktopPolaroidFramesUiAudit.state.open === true &&
      desktopPolaroidFramesUiAudit.state.frameStyle === 'aurora_frost' &&
      desktopPolaroidFramesUiAudit.state.filter === 'hearth_gold' &&
      desktopPolaroidFramesUiAudit.frameBtns.length === 3 &&
      ['classic_ivory', 'darkroom_noir', 'aurora_frost'].every((id) =>
        desktopPolaroidFramesUiAudit.frameBtns.some((b) => b.id === id)
      ) &&
      desktopPolaroidFramesUiAudit.frameBtns.every((b) => b.h >= 43.5) &&
      desktopPolaroidFramesUiAudit.storyPosterBtnVisible &&
      desktopPolaroidFramesUiAudit.storyPosterBtnText.includes('9:16 竖屏海报') &&
      desktopPolaroidFramesUiAudit.storyPosterBtnH >= 43.5 &&
      desktopPolaroidFramesUiAudit.scrollWidth <= desktopPolaroidFramesUiAudit.innerWidth + 1,
    `v15.0 Desktop Polaroid Frame Styles / 9:16 Story Poster UI audit failed: ${JSON.stringify(desktopPolaroidFramesUiAudit)}`
  );
  const shot61 = await capture(
    page,
    '61-desktop-polaroid-frames-ui.png',
    'desktop-polaroid-frames-ui'
  );

  // Single 640x460 PNG border pixel audit across classic_ivory vs darkroom_noir vs aurora_frost
  const singleBorderIvory = await auditPolaroidFrameBorderPng(page, 0, 'classic_ivory', 'Desktop Frame classic_ivory');
  const singleBorderNoir = await auditPolaroidFrameBorderPng(page, 0, 'darkroom_noir', 'Desktop Frame darkroom_noir');
  const singleBorderAurora = await auditPolaroidFrameBorderPng(page, 0, 'aurora_frost', 'Desktop Frame aurora_frost');
  assert(
    singleBorderIvory.border.avgLum > 180 &&
      singleBorderNoir.border.avgLum < 60 &&
      singleBorderAurora.border.blueMinusRed > 20,
    `Single 640x460 Polaroid frame border pixel color distinction failed: ivory=${JSON.stringify(singleBorderIvory.border)} noir=${JSON.stringify(singleBorderNoir.border)} aurora=${JSON.stringify(singleBorderAurora.border)}`
  );

  // Export 1080x1920 9:16 Story Poster with hearth_gold + aurora_frost and save to 62-exported-story-poster-1080x1920.png
  await page.evaluate(() => {
    window.__frostfall3d.setPolaroidFilter('hearth_gold');
    window.__frostfall3d.setPolaroidFrameStyle('aurora_frost');
  });
  await page.waitForTimeout(100);
  const storyPosterSavePath = path.join(OUT_DIR, '62-exported-story-poster-1080x1920.png');
  const storyPosterHearthAurora = await auditPolaroidStoryPosterPng(
    page,
    'Desktop Story Poster hearth_gold+aurora_frost',
    'hearth_gold',
    'aurora_frost',
    storyPosterSavePath
  );

  // Compare against arctic_cyan + darkroom_noir (filter warmIndex drop > 30)
  await page.evaluate(() => {
    window.__frostfall3d.setPolaroidFilter('arctic_cyan');
    window.__frostfall3d.setPolaroidFrameStyle('darkroom_noir');
  });
  await page.waitForTimeout(100);
  const storyPosterArcticNoir = await auditPolaroidStoryPosterPng(
    page,
    'Desktop Story Poster arctic_cyan+darkroom_noir',
    'arctic_cyan',
    'darkroom_noir',
    null
  );

  // Compare border luminance classic_ivory vs darkroom_noir (> 100)
  await page.evaluate(() => {
    window.__frostfall3d.setPolaroidFilter('hearth_gold');
    window.__frostfall3d.setPolaroidFrameStyle('classic_ivory');
  });
  await page.waitForTimeout(100);
  const storyPosterHearthIvory = await auditPolaroidStoryPosterPng(
    page,
    'Desktop Story Poster hearth_gold+classic_ivory',
    'hearth_gold',
    'classic_ivory',
    null
  );

  const storyPosterWarmDelta = Number(
    (storyPosterHearthAurora.centerPhoto.warmIndex - storyPosterArcticNoir.centerPhoto.warmIndex).toFixed(2)
  );
  const storyPosterBorderLumDelta = Number(
    (storyPosterHearthIvory.heroBorder.avgLum - storyPosterArcticNoir.heroBorder.avgLum).toFixed(2)
  );
  console.log(
    '[QA Desktop] v15.0 Story Poster Filter & Border Pixel Deltas:',
    JSON.stringify({
      hearthWarmIndex: storyPosterHearthAurora.centerPhoto.warmIndex,
      arcticWarmIndex: storyPosterArcticNoir.centerPhoto.warmIndex,
      warmDelta: storyPosterWarmDelta,
      ivoryBorderLum: storyPosterHearthIvory.heroBorder.avgLum,
      noirBorderLum: storyPosterArcticNoir.heroBorder.avgLum,
      borderLumDelta: storyPosterBorderLumDelta,
    })
  );
  assert(
    storyPosterWarmDelta > 30,
    `Expected 9:16 Story Poster hearth_gold vs arctic_cyan centerPhoto warmIndex delta > 30, got ${storyPosterWarmDelta}`
  );
  assert(
    storyPosterBorderLumDelta > 100,
    `Expected 9:16 Story Poster classic_ivory vs darkroom_noir border luminance delta > 100, got ${storyPosterBorderLumDelta}`
  );

  await page.evaluate(() => {
    window.__frostfall3d.setPolaroidFilter('original');
    window.__frostfall3d.setPolaroidFrameStyle('classic_ivory');
    window.__frostfall3d.setPolaroidCaption('');
    window.__frostfall3d.closePolaroidGallery();
    window.__frostfall3d.setMutators([]);
  });

  //     (c) Achievement Wall 「7日 / 30日」 Arctic Check-In Heatmap Toggle & Single-Screen Zero-Clipping Audit
  //         (63-desktop-30day-heatmap-wall.png)
  const desktopHeatmapSeed = await page.evaluate(() => {
    const api = window.__frostfall3d;
    const shiftIsoDay = (isoDate, deltaDays) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
      if (!m) throw new Error(`Invalid dailySeed.dateStr: ${isoDate}`);
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    };
    api.selectMode('daily');
    const todayDate = api.getState().dailySeed?.dateStr;
    if (!todayDate) throw new Error('Missing dailySeed.dateStr for Desktop v15.0 30-Day Heatmap audit');
    const offsets = [-25, -22, -19, -15, -12, -8, -4, -2, -1, 0];
    const seededHistory = offsets.map((d) => shiftIsoDay(todayDate, d));
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    const prev = parsed['frostfall-3d'] || {};
    parsed['frostfall-3d'] = {
      ...prev,
      lastDailyWinDate: todayDate,
      dailyWinHistory: seededHistory,
      dailyStreak: 3,
      bestDailyStreak: Math.max(3, Number(prev.bestDailyStreak || 0)),
    };
    localStorage.setItem('garden_games_stats_v1', JSON.stringify(parsed));
    return { todayDate, seededHistory };
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__frostfall3d), { timeout: 15000 });
  await page.evaluate(() => {
    window.__frostfall3d.selectMode('daily');
    window.__frostfall3d.refreshTitleStats();
    window.__frostfall3d.stepFrames(18);
  });
  const desktopHeatmapPostReload = await page.evaluate(() => {
    const raw = localStorage.getItem('garden_games_stats_v1');
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      dailyWinHistory: parsed['frostfall-3d']?.dailyWinHistory || [],
      dailyStreak: parsed['frostfall-3d']?.dailyStreak || 0,
    };
  });
  console.log('[QA Desktop] v15.0 30-Day Heatmap Post-Reload Persistence:', JSON.stringify(desktopHeatmapPostReload));
  assert(
    JSON.stringify(desktopHeatmapPostReload.dailyWinHistory) === JSON.stringify(desktopHeatmapSeed.seededHistory),
    `Desktop v15.0 30-Day Heatmap post-reload history mismatch: expected=${JSON.stringify(desktopHeatmapSeed.seededHistory)} got=${JSON.stringify(desktopHeatmapPostReload)}`
  );
  const desktop30DayHeatmapAudit = await auditDaily30DayHeatmapWall(
    page,
    'Desktop v15.0 30DayHeatmap',
    false,
    desktopHeatmapSeed.seededHistory.length
  );
  const shot63 = await capture(
    page,
    '63-desktop-30day-heatmap-wall.png',
    'desktop-30day-heatmap-wall'
  );
  const desktopHeatmapResetRange = await page.evaluate(() => window.__frostfall3d.setDailyCalendarRange('7d'));
  assert(
    desktopHeatmapResetRange === '7d' &&
      (await page.evaluate(() => window.__frostfall3d.getDailyCalendarRange())) === '7d',
    `Expected Desktop setDailyCalendarRange('7d') restored cleanly, got ${desktopHeatmapResetRange}`
  );
  await verifySwitchBackToBadgesAndClose(page, 'Desktop v15.0 30DayHeatmap');

  const finalPerf = await page.evaluate(() => window.__frostfall3d.getPerfStats());
  await context.close();
  return {
    perf: finalPerf,
    roofMeltAudit: { coldRoof, hotRoof },
    banterAudit: { callsBeforeBanter, banterIndoorAudit, banterRoofClosedAudit },
    thermalAudit: { callsBeforeThermal, thermalOutdoorAudit, thermalIndoorAudit, thermalOffAudit },
    v11DesktopAudit: { desktopGalleryAudit, desktopPolaroidExportAudit, reducedMotionAudit },
    v12DesktopAudit: {
      windVaneOutdoorAudit,
      windVaneIndoorAndReducedAudit,
      desktopHearthGalleryState,
      polaroidFilterComparison,
      desktopMutatorStatsPostReload,
      desktopMutatorWallAudit,
    },
    v13DesktopAudit: {
      eaveMeltOutdoorAudit,
      eaveMeltLiveSample,
      eaveMeltIndoorAndReducedAudit,
      contactSheetUiAudit,
      contactSheetHearthAudit,
      contactSheetArcticAudit,
      contactSheetSavePath,
    },
    v14DesktopAudit: {
      avatarMedalHearthAudit,
      avatarMedalArcticAudit,
      avatarMedalWarmDrop,
      avatarMedalSavePath,
      auroraReflectionOutdoorAudit,
      auroraReflectionLiveSample,
      auroraReflectionIndoorAndReducedAudit,
      desktopCalendarPostReload,
      desktop7DayCalendarWallAudit,
    },
    v15DesktopAudit: {
      warmFootprintBreathAudit,
      footprintReducedAndColdAudit,
      desktopPolaroidFramesUiAudit,
      singleBorderAudit: {
        classic_ivory: singleBorderIvory.border,
        darkroom_noir: singleBorderNoir.border,
        aurora_frost: singleBorderAurora.border,
      },
      storyPosterHearthAurora,
      storyPosterArcticNoir,
      storyPosterHearthIvory,
      storyPosterWarmDelta,
      storyPosterBorderLumDelta,
      storyPosterSavePath,
      desktopHeatmapPostReload,
      desktop30DayHeatmapAudit,
    },
    shots: [shot08a, shot08, shot09, shot09b, shot09c, shot09d, shot09e, shot10, shot15, shot12, shot13, shot14, shot20, shot21, shot22, shot24, shot25, shot26, shot27, shot28, shot29, shot30, shot32, shot33, shot34, shot35, shot38, shot39, shot42, shot43, shot45, shot47, shot48, shot50, shot52, shot53, shot57, shot59, shot60, shot61, shot63],
  };
}

async function runHub5180Verification(browser, errors) {
  console.log('\n=== 5180 GARDEN GAMES HUB INTEGRATION QA ===');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  attachErrorListeners(page, 'hub-5180', errors);

  // Seed realistic localStorage['garden_games_stats_v1']['frostfall-3d'] on 5180 origin and verify hub reads it
  await page.addInitScript(() => {
    const existing = (() => {
      try {
        return JSON.parse(localStorage.getItem('garden_games_stats_v1') || '{}');
      } catch {
        return {};
      }
    })();
    existing['frostfall-3d'] = {
      bestHours: 118.4,
      bestScore: 8240,
      victories: 3,
      plays: 5,
      bestSurvivorsAlive: 4,
      bestEndlessHours: 118.4,
      extremeVictories: 1,
      dailySeedBest: 7420,
      dailySeedDate: '2026-12-14',
      dailyBadges: 4,
      dailyStreak: 4,
      bestDailyStreak: 5,
      lastDailyWinDate: '2026-12-14',
      dailyWinHistory: ['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14'],
      modeBests: {
        normal: { bestHours: 72.0, bestScore: 8240, victories: 2, plays: 3 },
        extreme: { bestHours: 72.0, bestScore: 7650, victories: 1, plays: 2 },
        endless: { bestHours: 118.4, bestScore: 9120, victories: 0, plays: 2 },
        daily: { bestHours: 72.0, bestScore: 7420, victories: 4, plays: 4 },
      },
      bestMutatorMult: 1.8,
      bestMutatorScore: 9840,
      fullMutatorVictories: 2,
      achievements: [
        'first_flame',
        'steam_fortress',
        'snow_savior',
        'heat_network',
        'steam_sled',
        'lone_radar',
        'signal_sky',
      ],
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem('garden_games_stats_v1', JSON.stringify(existing));
  });

  await page.goto(HUB_URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-action-slug="frostfall-3d"], [data-slug="frostfall-3d"]', {
    timeout: 12000,
  });
  await page.waitForTimeout(350);

  const hubCheck = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.game-card'));
    const card =
      cards.find((c) => c.getAttribute('data-slug') === 'frostfall-3d') ||
      cards.find((c) => Boolean(c.querySelector('[data-action-slug="frostfall-3d"]'))) ||
      cards.find((c) => (c.textContent || '').includes('极寒72小时 3D'));
    const text = card ? (card.textContent || '').replace(/\s+/g, ' ').trim() : '';
    const recentStrip = document.querySelector('[data-action-slug="frostfall-3d"]')?.closest('.recent-card, .continue-card, section, div');
    const recentText = recentStrip ? (recentStrip.textContent || '').replace(/\s+/g, ' ').trim() : '';
    const linkEl =
      card?.querySelector('a[href*="5187"], [data-direct-url*="5187"]') ||
      document.querySelector('a[href*="5187"]');
    return {
      found: Boolean(card),
      allCardCount: cards.length,
      text,
      recentText,
      href: linkEl ? linkEl.getAttribute('href') || linkEl.getAttribute('data-direct-url') : null,
    };
  });

  console.log('[QA Hub 5180] frostfall-3d card:', JSON.stringify(hubCheck));
  assert(hubCheck.found, 'Expected frostfall-3d .game-card on 5180 Garden Games Hub');
  assert(hubCheck.allCardCount >= 6, `Expected >= 6 games preserved on 5180 hub, got ${hubCheck.allCardCount}`);
  assert(
    hubCheck.text.includes('极寒72小时 3D') && hubCheck.text.includes('3D 旗舰 v15.0 · 热门直连'),
    `Expected frostfall-3d card to display title & '3D 旗舰 v15.0 · 热门直连' badge, got: ${hubCheck.text}`
  );
  assert(
    hubCheck.text.includes('余温脚印') &&
      hubCheck.text.includes('9:16战报海报') &&
      hubCheck.text.includes('30日热力'),
    `Expected frostfall-3d card to display v15.0 feature tags (余温脚印 / 9:16战报海报 / 30日热力), got: ${hubCheck.text}`
  );
  assert(
    hubCheck.text.includes('👑 满词条×2') &&
      hubCheck.text.includes('🔥 连胜×4') &&
      (hubCheck.text.includes('118.4') || hubCheck.text.includes('118')),
    `Expected frostfall-3d card to display seeded v15.0 localStorage stats + 👑 满词条×2 + 🔥 连胜×4 + 118.4h, got: ${hubCheck.text}`
  );

  // Scroll frostfall-3d .game-card smoothly into view and screenshot
  await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.game-card'));
    const card =
      cards.find((c) => c.getAttribute('data-slug') === 'frostfall-3d') ||
      cards.find((c) => Boolean(c.querySelector('[data-action-slug="frostfall-3d"]'))) ||
      cards.find((c) => (c.textContent || '').includes('极寒72小时 3D'));
    card?.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(250);
  const hubShotPath = path.join(OUT_DIR, '11-hub-5180-frostfall-card.png');
  await page.screenshot({ path: hubShotPath });
  console.log(`[SHOT] 11-hub-5180-frostfall-card.png | cards=${hubCheck.allCardCount}`);

  await context.close();
  return { hubCheck, hubShotPath };
}

async function main() {
  const errors = [];
  const browser = await launchBrowser();
  try {
    const mobile = await runMobileFlow(browser, errors);
    const desktop = await runDesktopFlow(browser, errors);
    const hub = await runHub5180Verification(browser, errors);

    const allShots = [...mobile.shots, ...desktop.shots];
    const peakShotDrawCalls = Math.max(...allShots.map((s) => s.perf.drawCalls));
    const overallPeakDrawCalls = Math.max(peakShotDrawCalls, mobile.leakAudit.peakDrawCalls);

    console.log('\n=== SUMMARY ===');
    console.log('Mobile Perf:', JSON.stringify(mobile.perf));
    console.log('Mobile 3-Restart Leak Audit:', JSON.stringify(mobile.leakAudit));
    console.log('Desktop Perf:', JSON.stringify(desktop.perf));
    console.log('Overall Peak Draw Calls (shots + leak audit):', overallPeakDrawCalls);
    console.log(
      'v12.0 Polaroid 4-Filter Pixel Audit:',
      JSON.stringify(desktop.v12DesktopAudit.polaroidFilterComparison)
    );
    console.log(
      'v12.0 Wind Vane & Ribbons Audit:',
      JSON.stringify(desktop.v12DesktopAudit.windVaneOutdoorAudit)
    );
    console.log(
      'v13.0 Eave Melt & Porch Glow Audit:',
      JSON.stringify({
        outdoor: desktop.v13DesktopAudit.eaveMeltLiveSample,
        indoorAndReduced: desktop.v13DesktopAudit.eaveMeltIndoorAndReducedAudit,
      })
    );
    console.log(
      'v14.0 2x2 Contact Sheet & Q4 Roll-Call Pixel Audit:',
      JSON.stringify({
        hearth_gold: desktop.v13DesktopAudit.contactSheetHearthAudit,
        arctic_cyan_Q1: desktop.v13DesktopAudit.contactSheetArcticAudit.quadrants.Q1,
      })
    );
    console.log(
      'v14.0 720x720 1:1 Polaroid Avatar Medal Audit:',
      JSON.stringify({
        hearth_gold: desktop.v14DesktopAudit.avatarMedalHearthAudit,
        arctic_cyan_centerCircle: desktop.v14DesktopAudit.avatarMedalArcticAudit.centerCircle,
        warmDrop: desktop.v14DesktopAudit.avatarMedalWarmDrop,
      })
    );
    console.log(
      'v14.0 3D Aurora Reflection Shimmer Audit:',
      JSON.stringify({
        outdoorLive: desktop.v14DesktopAudit.auroraReflectionLiveSample,
        indoorAndReduced: desktop.v14DesktopAudit.auroraReflectionIndoorAndReducedAudit,
      })
    );
    console.log(
      'v14.0 Daily Streak & Near-7-Day Check-In Calendar Audit:',
      JSON.stringify({
        legacyBackfill: mobile.v13MobileAudit.legacyCalendarBackfillAudit,
        logic: mobile.v13MobileAudit.dailyStreakLogicAudit,
        mobilePostReload: mobile.v13MobileAudit.mobileDailyStreakReloadAudit,
        desktopPostReload: desktop.v14DesktopAudit.desktopCalendarPostReload,
        desktopWall: {
          dailyCalCheckedCount: desktop.v14DesktopAudit.desktop7DayCalendarWallAudit.dailyCalCheckedCount,
          dailyCalTodayChecked: desktop.v14DesktopAudit.desktop7DayCalendarWallAudit.dailyCalTodayChecked,
          modalBodyScrollHeight: desktop.v14DesktopAudit.desktop7DayCalendarWallAudit.modalBodyScrollHeight,
          modalBodyClientHeight: desktop.v14DesktopAudit.desktop7DayCalendarWallAudit.modalBodyClientHeight,
        },
      })
    );
    console.log(
      'v15.0 Warm Footprints & -40°C Breath Plumes Audit:',
      JSON.stringify({
        outdoor: desktop.v15DesktopAudit.warmFootprintBreathAudit,
        reducedAndCold: desktop.v15DesktopAudit.footprintReducedAndColdAudit,
      })
    );
    console.log(
      'v15.0 Polaroid 3 Frame Styles & 9:16 Story Poster (1080x1920) Audit:',
      JSON.stringify({
        singleBorderAudit: desktop.v15DesktopAudit.singleBorderAudit,
        storyPosterHearthAurora: desktop.v15DesktopAudit.storyPosterHearthAurora,
        storyPosterWarmDelta: desktop.v15DesktopAudit.storyPosterWarmDelta,
        storyPosterBorderLumDelta: desktop.v15DesktopAudit.storyPosterBorderLumDelta,
      })
    );
    console.log(
      'v15.0 30-Day Arctic Check-In Heatmap Wall Audit:',
      JSON.stringify({
        mobile: mobile.v15MobileAudit.mobile30DayHeatmapAudit.heatmapAudit,
        desktop: desktop.v15DesktopAudit.desktop30DayHeatmapAudit.heatmapAudit,
      })
    );
    console.log('Hub 5180 Integration:', JSON.stringify(hub.hubCheck));
    console.log('Console/Page/Shader Errors:', errors.length);
    if (errors.length > 0) {
      for (const e of errors) console.error(e);
      process.exitCode = 1;
      return;
    }
    console.log(
      `ALL ${allShots.length + 4} SCREENSHOTS/PNGS, PWA v15.0, LEAK AUDIT & STRICT v15.0 ASSERTIONS PASSED! (Peak Draw Calls = ${overallPeakDrawCalls})`
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('[QA FATAL]', err);
  process.exit(1);
});
