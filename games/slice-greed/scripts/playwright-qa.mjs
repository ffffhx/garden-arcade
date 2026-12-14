import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SHOT_DIR = path.join(ROOT_DIR, 'qa-screenshots');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TARGET_URL = process.env.QA_URL || 'http://127.0.0.1:5185';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function logicalToClient(page, lx, ly) {
  return page.evaluate(
    ({ x, y }) => {
      const rect = document.getElementById('game-canvas').getBoundingClientRect();
      return {
        cx: rect.left + (x / 450) * rect.width,
        cy: rect.top + (y / 800) * rect.height,
      };
    },
    { x: lx, y: ly }
  );
}

async function dragLogical(page, x1, y1, x2, y2, steps = 10, holdEndMs = 0) {
  const p1 = await logicalToClient(page, x1, y1);
  const p2 = await logicalToClient(page, x2, y2);
  await page.mouse.move(p1.cx, p1.cy);
  await page.mouse.down();
  await page.mouse.move(p2.cx, p2.cy, { steps });
  if (holdEndMs > 0) await sleep(holdEndMs);
  await page.mouse.up();
}

async function getState(page) {
  return page.evaluate(() => window.__SLICE_GREED__.getState());
}

async function assertCleanLayout(page, label) {
  const check = await page.evaluate(() => {
    const docScroll =
      document.documentElement.scrollWidth > window.innerWidth + 1 ||
      document.documentElement.scrollHeight > window.innerHeight + 1;
    const stageRect = document.getElementById('stage').getBoundingClientRect();
    const canvasRect = document.getElementById('game-canvas').getBoundingClientRect();
    const hud = document.getElementById('top-hud');
    const bottom = document.getElementById('bottom-bar');
    const hudVisible = hud && !hud.classList.contains('hidden');
    const bottomVisible = bottom && !bottom.classList.contains('hidden');
    let hudOverlap = false;
    if (hudVisible && bottomVisible) {
      const hr = hud.getBoundingClientRect();
      const br = bottom.getBoundingClientRect();
      hudOverlap = hr.bottom > br.top;
    }
    return {
      docScroll,
      stageW: Math.round(stageRect.width),
      stageH: Math.round(stageRect.height),
      canvasW: Math.round(canvasRect.width),
      canvasH: Math.round(canvasRect.height),
      hudOverlap,
    };
  });
  assert.equal(check.docScroll, false, `[${label}] unexpected viewport scrollbars`);
  assert.equal(check.hudOverlap, false, `[${label}] top HUD overlaps bottom bar`);
  assert.ok(check.canvasW >= 300 && check.canvasH >= 500, `[${label}] invalid canvas size ${check.canvasW}x${check.canvasH}`);
  console.log(`  ✓ Layout [${label}]: stage ${check.stageW}x${check.stageH}, canvas ${check.canvasW}x${check.canvasH}`);
}

/**
 * Compute a safe cut line across the bounding box of the current polygon that avoids all balls.
 */
function planSafeCut(state, wantGraze = false) {
  const poly = state.polygon;
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const w = maxX - minX;
  const h = maxY - minY;

  // Predict ball positions slightly ahead (~85ms)
  const dt = 0.085;
  const predBalls = state.balls.map((b) => ({
    x: b.x + b.vx * dt,
    y: b.y + b.vy * dt,
    r: b.radius,
  }));

  if (wantGraze && predBalls.length > 0) {
    const b = predBalls[0];
    // Try horizontal graze ~8px from ball surface on whichever side has more room
    const targetOffset = b.r + 8.5;
    const roomAbove = b.y - minY;
    const roomBelow = maxY - b.y;
    const yCut = roomAbove >= roomBelow ? b.y - targetOffset : b.y + targetOffset;
    if (yCut > minY + 12 && yCut < maxY - 12) {
      return { x1: minX - 18, y1: yCut, x2: maxX + 18, y2: yCut };
    }
    const roomLeft = b.x - minX;
    const roomRight = maxX - b.x;
    const xCut = roomLeft >= roomRight ? b.x - targetOffset : b.x + targetOffset;
    return { x1: xCut, y1: minY - 18, x2: xCut, y2: maxY + 18 };
  }

  // Pick the largest empty strip (top, bottom, left, right) outside all predicted balls
  const bMinX = Math.min(...predBalls.map((b) => b.x - b.r));
  const bMaxX = Math.max(...predBalls.map((b) => b.x + b.r));
  const bMinY = Math.min(...predBalls.map((b) => b.y - b.r));
  const bMaxY = Math.max(...predBalls.map((b) => b.y + b.r));

  const margin = 24;
  const candidates = [
    { area: (bMinY - margin - minY) * w, cut: { x1: minX - 18, y1: bMinY - margin, x2: maxX + 18, y2: bMinY - margin }, valid: bMinY - margin > minY + 14 },
    { area: (maxY - (bMaxY + margin)) * w, cut: { x1: minX - 18, y1: bMaxY + margin, x2: maxX + 18, y2: bMaxY + margin }, valid: bMaxY + margin < maxY - 14 },
    { area: (bMinX - margin - minX) * h, cut: { x1: bMinX - margin, y1: minY - 18, x2: bMinX - margin, y2: maxY + 18 }, valid: bMinX - margin > minX + 14 },
    { area: (maxX - (bMaxX + margin)) * h, cut: { x1: bMaxX + margin, y1: minY - 18, x2: bMaxX + margin, y2: maxY + 18 }, valid: bMaxX + margin < maxX - 14 },
  ].filter((c) => c.valid);

  candidates.sort((a, b) => b.area - a.area);
  return candidates[0]?.cut || null;
}

async function run() {
  await fs.rm(SHOT_DIR, { recursive: true, force: true });
  await fs.mkdir(SHOT_DIR, { recursive: true });

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu-sandbox'],
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    // =========================================================
    // 1. MOBILE PORTRAIT (390x844) FULL E2E
    // =========================================================
    console.log('1) Mobile Portrait (390x844) full verification...');
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
    });
    const page = await mobileCtx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[mobile] ${msg.text()}`);
    });
    page.on('pageerror', (err) => pageErrors.push(`[mobile] ${String(err)}`));

    await page.goto(TARGET_URL, { waitUntil: 'networkidle' });
    await sleep(300);
    await assertCleanLayout(page, 'mobile-title');
    await page.screenshot({ path: path.join(SHOT_DIR, '01-mobile-title.png') });

    // Start Campaign L1
    await page.click('#btn-start-campaign');
    await sleep(250);
    await assertCleanLayout(page, 'mobile-playing-l1');
    const stStart = await getState(page);
    assert.equal(stStart.phase, 'playing');
    assert.equal(stStart.level, 1);
    assert.equal(stStart.shields, 3);

    // Perform a precision <=15px Golden Blade graze cut (retry up to 10 attempts if ball moved)
    let goldenTriggered = false;
    let goldenShotTaken = false;
    for (let attempt = 0; attempt < 12 && !goldenTriggered; attempt++) {
      const st = await getState(page);
      if (st.phase !== 'playing') break;
      const cut = planSafeCut(st, true);
      if (!cut) {
        await sleep(120);
        continue;
      }
      await dragLogical(page, cut.x1, cut.y1, cut.x2, cut.y2, 6);
      const after = await getState(page);
      if (after.goldenCountLevel > 0) {
        goldenTriggered = true;
        console.log(
          `  ✓ Golden Blade triggered! graze=${after.lastSliceResult?.minSurfaceDist?.toFixed(1)}px, slowMo=${after.slowMoTimer}s, score=${after.score}, cutPct=${(after.cutPct * 100).toFixed(1)}%`
        );
        await sleep(45);
        await page.screenshot({ path: path.join(SHOT_DIR, '02-mobile-golden-cut.png') });
        goldenShotTaken = true;
      } else {
        await sleep(140);
      }
    }
    assert.ok(goldenTriggered, 'Expected at least one <=15px Golden Blade graze cut to trigger');

    // Keep slicing safely to clear Level 1 (>=75%)
    for (let step = 0; step < 30; step++) {
      const st = await getState(page);
      if (st.phase === 'level_clear') break;
      if (st.cutPct >= st.targetPct) {
        await sleep(160);
        continue;
      }
      if (st.phase === 'game_over') {
        await page.click('#btn-retry-level');
        await sleep(200);
        continue;
      }
      const cut = planSafeCut(st, false);
      if (!cut) {
        await sleep(140);
        continue;
      }
      await dragLogical(page, cut.x1, cut.y1, cut.x2, cut.y2, 7);
      await sleep(90);
    }

    // Wait briefly for post-shatter celebration delay if cutPct >= targetPct
    for (let w = 0; w < 10; w++) {
      const st = await getState(page);
      if (st.phase === 'level_clear') break;
      await sleep(100);
    }

    const stCleared = await getState(page);
    assert.equal(stCleared.phase, 'level_clear', `Expected level_clear, got ${stCleared.phase} (cutPct=${stCleared.cutPct})`);
    assert.ok(stCleared.cutPct >= 0.75, `Expected cutPct >= 0.75, got ${stCleared.cutPct}`);
    assert.ok(stCleared.score > 0, 'Expected positive score on level clear');
    console.log(`  ✓ Level 1 Cleared! cutPct=${(stCleared.cutPct * 100).toFixed(1)}%, score=${stCleared.score}`);
    await sleep(220);
    await page.screenshot({ path: path.join(SHOT_DIR, '03-mobile-level-clear.png') });

    // Advance to Level 2 via real button click
    await page.click('#btn-next-level');
    await sleep(220);
    const stL2 = await getState(page);
    assert.equal(stL2.phase, 'playing');
    assert.equal(stL2.level, 2);
    console.log(`  ✓ Advanced to Level 2 (${stL2.levelName}), balls=${stL2.balls.length}`);

    // Showcase Level 5 (Sawblade + Magnetic Seeker) with an active mid-drag laser beam screenshot!
    await page.evaluate(() => window.__SLICE_GREED__.loadLevel(5, false));
    await sleep(300);
    const stL5 = await getState(page);
    const b0 = stL5.balls[0];
    const safeY = b0.y > 410 ? 230 : 585;
    const pStart = await logicalToClient(page, 12, safeY);
    const pMid = await logicalToClient(page, 275, safeY + 24);
    await page.mouse.move(pStart.cx, pStart.cy);
    await page.mouse.down();
    await page.mouse.move(pMid.cx, pMid.cy, { steps: 10 });
    await sleep(40);
    await page.screenshot({ path: path.join(SHOT_DIR, '04-mobile-l5-active-laser.png') });
    await page.mouse.up();
    console.log('  ✓ Captured L5 mid-drag active laser showcase');

    // =========================================================
    // 2. REAL LASER-SEVER FAILURE CHAIN (3 SHIELDS -> GAME OVER)
    // =========================================================
    console.log('2) Verifying real laser-sever 3-shield failure chain...');
    await page.evaluate(() => window.__SLICE_GREED__.loadLevel(1, false));
    await sleep(200);
    let stFail = await getState(page);
    assert.equal(stFail.shields, 3);

    for (let attempt = 0; attempt < 25; attempt++) {
      stFail = await getState(page);
      if (stFail.phase === 'game_over') break;
      const ball = stFail.balls[0];
      // Predict slightly ahead and drag directly through the ball center to trigger laser sever
      const targetY = Math.max(135, Math.min(685, ball.y + ball.vy * 0.04));
      await dragLogical(page, 12, targetY, 438, targetY, 5);
      await sleep(340);
    }

    stFail = await getState(page);
    assert.equal(stFail.phase, 'game_over', `Expected game_over after severing shields, got ${stFail.phase} (shields=${stFail.shields})`);
    assert.equal(stFail.shields, 0, 'Expected shields === 0 on game_over');
    console.log(`  ✓ Real Failure Settlement verified! shields=${stFail.shields}, phase=${stFail.phase}`);
    await sleep(200);
    await page.screenshot({ path: path.join(SHOT_DIR, '05-mobile-game-over.png') });

    // Verify unified localStorage key garden_games_stats_v1
    const rawStats = await page.evaluate(() => window.localStorage.getItem('garden_games_stats_v1'));
    assert.ok(rawStats, 'Expected garden_games_stats_v1 in localStorage');
    const parsedStats = JSON.parse(rawStats);
    const sg = parsedStats['slice-greed'];
    assert.ok(sg, 'Expected slice-greed entry inside garden_games_stats_v1');
    assert.ok(sg.bestScore > 0, `Expected bestScore > 0, got ${sg.bestScore}`);
    assert.ok(sg.bestLevel >= 1, `Expected bestLevel >= 1, got ${sg.bestLevel}`);
    assert.ok(sg.maxCombo >= 1, `Expected maxCombo >= 1, got ${sg.maxCombo}`);
    console.log(`  ✓ localStorage garden_games_stats_v1['slice-greed']:`, sg);

    // Test retry button recovers cleanly from Game Over
    await page.click('#btn-retry-level');
    await sleep(200);
    const stRetry = await getState(page);
    assert.equal(stRetry.phase, 'playing');
    assert.equal(stRetry.shields, 3);
    console.log('  ✓ Retry button cleanly restored playing state with 3 shields');

    await mobileCtx.close();

    // =========================================================
    // 3. DESKTOP VIEWPORT (1280x800) VERIFICATION
    // =========================================================
    console.log('3) Desktop Viewport (1280x800) verification...');
    const desktopCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
    });
    const dPage = await desktopCtx.newPage();
    dPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[desktop] ${msg.text()}`);
    });
    dPage.on('pageerror', (err) => pageErrors.push(`[desktop] ${String(err)}`));

    await dPage.goto(TARGET_URL, { waitUntil: 'networkidle' });
    await sleep(250);
    await assertCleanLayout(dPage, 'desktop-title');
    await dPage.screenshot({ path: path.join(SHOT_DIR, '06-desktop-title.png') });

    await dPage.click('#btn-start-campaign');
    await sleep(250);
    await assertCleanLayout(dPage, 'desktop-playing');

    // Execute a controlled desktop cut (~20-60%) so we capture live carved arena + shards
    for (let i = 0; i < 4; i++) {
      const st = await getState(dPage);
      if (st.cutPct >= 0.22) break;
      const b = st.balls[0];
      // Slice a safe ~30% top or bottom strip away from the ball
      const yCut = b.y > 410 ? 270 : 540;
      await dragLogical(dPage, 10, yCut, 440, yCut, 8);
      await sleep(75);
    }
    const dAfter = await getState(dPage);
    assert.ok(dAfter.cutPct >= 0.15, `Expected desktop drag cuts to slice territory, got ${dAfter.cutPct}`);
    await dPage.screenshot({ path: path.join(SHOT_DIR, '07-desktop-playing.png') });
    console.log(`  ✓ Desktop real drag slicing verified! cutPct=${(dAfter.cutPct * 100).toFixed(1)}%, score=${dAfter.score}`);

    await desktopCtx.close();

    // Final error check
    assert.equal(consoleErrors.length, 0, `Console errors detected: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Page errors detected: ${pageErrors.join('; ')}`);
    console.log('\nALL PLAYWRIGHT QA CHECKS PASSED WITH 0 CONSOLE/PAGE ERRORS!');
    if (!goldenShotTaken) {
      throw new Error('Golden cut screenshot missing');
    }
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('QA FAILED:', err);
  process.exit(1);
});
