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
const TARGET_URL = process.env.QA_URL || 'http://127.0.0.1:5186';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function assertCleanWebGLAndLayout(page, label) {
  const info = await page.evaluate(() => {
    const canvas = document.getElementById('game-canvas');
    const rect = canvas.getBoundingClientRect();
    const docScroll =
      document.documentElement.scrollWidth > window.innerWidth + 1 ||
      document.documentElement.scrollHeight > window.innerHeight + 1;
    // Sample rendered WebGL pixels via temporary 2D canvas drawImage
    const probe = document.createElement('canvas');
    probe.width = 64;
    probe.height = 64;
    const ctx = probe.getContext('2d');
    ctx.drawImage(canvas, 0, 0, 64, 64);
    const data = ctx.getImageData(0, 0, 64, 64).data;
    let nonBlack = 0;
    let brightnessSum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const lum = data[i] + data[i + 1] + data[i + 2];
      brightnessSum += lum;
      if (lum > 45) nonBlack++;
    }
    return {
      docScroll,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      nonBlackRatio: Number((nonBlack / (64 * 64)).toFixed(3)),
      avgLum: Number((brightnessSum / (64 * 64 * 3)).toFixed(1)),
    };
  });
  assert.equal(info.docScroll, false, `[${label}] unexpected viewport scrollbars`);
  assert.ok(info.width >= 320 && info.height >= 480, `[${label}] invalid canvas size`);
  assert.ok(info.nonBlackRatio > 0.15, `[${label}] WebGL canvas looks black/blank: ${JSON.stringify(info)}`);
  console.log(
    `  ✓ [${label}] canvas ${info.width}x${info.height}, nonBlack=${(info.nonBlackRatio * 100).toFixed(1)}%, avgLum=${info.avgLum}`
  );
}

async function driveSmartToBossOrFinish(page, stopOnBossBeam = false) {
  let sawBeamOnBoss = false;
  for (let step = 0; step < 340; step++) {
    const state = await page.evaluate(() => window.__magnetRush.getState());
    if (state.mode !== 'playing') return { state, sawBeamOnBoss };

    // Decide tactical input in page context based on real radar (same logic as human tactical player)
    const action = await page.evaluate(() => {
      const api = window.__magnetRush;
      const st = api.getState();
      const radar = api.getRadar();

      if (st.bossEngaged) {
        let dodgeX = 0;
        const incoming = radar.enemyShots.find((s) => s.z - st.playerZ < 14);
        if (incoming) dodgeX = incoming.x >= 0 ? -2.3 : 2.3;
        const threshold = st.bossShield > 0 ? 0.58 : 0.72;
        if (st.magnetCharge >= threshold) {
          return { x: dodgeX, hold: false, beamTrigger: true };
        }
        return { x: dodgeX, hold: true, beamTrigger: false };
      }

      // Find next gate row
      let minZ = Infinity;
      let nextRowId = -1;
      for (const g of radar.gates) {
        if (g.z < minZ) {
          minZ = g.z;
          nextRowId = g.rowId;
        }
      }
      const nextRow = radar.gates.filter((g) => g.rowId === nextRowId);
      const nearObs = radar.obstacles.find((o) => o.z > st.playerZ + 3 && o.z - st.playerZ < 24);

      if (nextRow.length === 2) {
        const dist = nextRow[0].z - st.playerZ;
        const bothPos = nextRow[0].positive && nextRow[1].positive;
        if (bothPos && dist < 24) return { x: 0, hold: true, beamTrigger: false };
        if (!bothPos && dist < 22) {
          const pos = nextRow.find((g) => g.positive) || nextRow[0];
          return { x: pos.x, hold: false, beamTrigger: false };
        }
      }
      if (nearObs) {
        if (st.magnetCharge >= 0.48) return { x: nearObs.x, hold: false, beamTrigger: false };
        if (nearObs.z - st.playerZ < 9) {
          return { x: nearObs.x >= 0 ? -3.1 : 3.1, hold: false, beamTrigger: false };
        }
        return { x: nearObs.x, hold: true, beamTrigger: false };
      }
      return { x: 0, hold: st.magnetCharge < 0.85, beamTrigger: false };
    });

    await page.evaluate(
      ({ x, hold, beamTrigger }) => {
        // When triggering a beam for screenshot, step 2 frames so the beam cylinder is at peak luminosity!
        window.__magnetRush.stepFrames(beamTrigger ? 2 : 5, x, hold);
      },
      { x: action.x, hold: action.hold, beamTrigger: action.beamTrigger }
    );

    if (stopOnBossBeam === 'engage') {
      const cur = await page.evaluate(() => window.__magnetRush.getState());
      if (cur.bossEngaged && cur.mode === 'playing' && cur.bossDist <= 47) {
        return { state: cur, sawBeamOnBoss: true };
      }
    } else if (stopOnBossBeam && action.beamTrigger) {
      // Captured right as Railgun Overcharge Beam hits the live Boss!
      sawBeamOnBoss = true;
      const post = await page.evaluate(() => window.__magnetRush.getState());
      return { state: post, sawBeamOnBoss };
    }
  }
  const endState = await page.evaluate(() => window.__magnetRush.getState());
  return { state: endState, sawBeamOnBoss };
}

async function run() {
  await fs.rm(SHOT_DIR, { recursive: true, force: true });
  await fs.mkdir(SHOT_DIR, { recursive: true });

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--enable-unsafe-swiftshader',
    ],
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    // =========================================================================
    // 1. MOBILE PORTRAIT (390 x 844) FULL INTERACTIVE + WEBGL AUDIT
    // =========================================================================
    console.log('1) Testing Mobile Portrait (390x844)...');
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
    });
    const mPage = await mobileCtx.newPage();
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[mobile] ${msg.text()}`);
    });
    mPage.on('pageerror', (err) => pageErrors.push(`[mobile] ${String(err)}`));

    await mPage.goto(TARGET_URL, { waitUntil: 'networkidle' });
    await sleep(500);
    const glInfo = await mPage.evaluate(() => {
      const c = document.getElementById('game-canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return { ok: false };
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        ok: true,
        renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      };
    });
    console.log('  ✓ WebGL context:', JSON.stringify(glInfo));
    await assertCleanWebGLAndLayout(mPage, 'mobile-title');
    await mPage.screenshot({ path: path.join(SHOT_DIR, '01-mobile-title.png') });

    // Start Level 1 via real button click
    await mPage.click('#btn-start');
    await sleep(300);

    // Test REAL pointer hold (Spread mode) + drag near center to approach first Dual-Positive Gate
    await mPage.mouse.move(195, 520);
    await mPage.mouse.down();
    await sleep(550);
    const spreadState = await mPage.evaluate(() => window.__magnetRush.getState());
    assert.ok(spreadState.spreadFactor > 0.65, `Expected spreadFactor > 0.65 when holding, got ${spreadState.spreadFactor}`);
    assert.ok(spreadState.magnetCharge >= 0.2, `Expected magnetCharge >= 0.2 while holding, got ${spreadState.magnetCharge}`);
    await assertCleanWebGLAndLayout(mPage, 'mobile-spread-dual-gate');
    await mPage.screenshot({ path: path.join(SHOT_DIR, '02-mobile-spread-dual-gate.png') });
    console.log(`  ✓ Real hold-to-spread verified: spread=${spreadState.spreadFactor}, charge=${spreadState.magnetCharge}`);

    // Release pointer -> verifies real Railgun Overcharge Beam trigger!
    await mPage.mouse.up();
    await sleep(140);
    const afterRelease = await mPage.evaluate(() => window.__magnetRush.getState());
    assert.ok(afterRelease.metrics.beamsFired >= 1, `Expected Railgun beam on release, got ${afterRelease.metrics.beamsFired}`);
    console.log(`  ✓ Real release-to-railgun verified: beamsFired=${afterRelease.metrics.beamsFired}`);

    // Advance into Boss Battle & capture LIVE Boss Arena with glowing Hex Shield + Boss HUD!
    const bossEngage = await driveSmartToBossOrFinish(mPage, 'engage');
    assert.equal(bossEngage.state.mode, 'playing', 'Boss battle should be active when capturing live Boss view');
    assert.ok(bossEngage.state.bossEngaged, 'Expected Boss Arena to be engaged');
    // Fire a Railgun beam right into the live Boss Shield for maximum spectacle!
    await mPage.evaluate(() => {
      window.__magnetRush.stepFrames(35, 0, true);
      window.__magnetRush.stepFrames(2, 0, false);
    });
    const bossShotState = await mPage.evaluate(() => window.__magnetRush.getState());
    await mPage.screenshot({ path: path.join(SHOT_DIR, '03-mobile-railgun-boss.png') });
    console.log(
      `  ✓ Mobile LIVE Boss Arena captured: mode=${bossShotState.mode}, bossShield=${bossShotState.bossShield}, bossHp=${bossShotState.bossHp}, dist=${bossShotState.bossDist}m`
    );

    // Finish Boss -> Victory!
    const victoryRes = await driveSmartToBossOrFinish(mPage, false);
    assert.equal(victoryRes.state.mode, 'victory', `Expected victory on L1, got ${victoryRes.state.mode}`);
    await sleep(250);
    await mPage.screenshot({ path: path.join(SHOT_DIR, '04-mobile-victory.png') });

    // Verify localStorage garden_games_stats_v1 persistence!
    const stored = await mPage.evaluate(() => {
      const raw = window.localStorage.getItem('garden_games_stats_v1');
      return raw ? JSON.parse(raw) : null;
    });
    assert.ok(stored && stored['magnet-rush-3d'], 'garden_games_stats_v1["magnet-rush-3d"] missing');
    assert.ok(stored['magnet-rush-3d'].highestLevel >= 2, 'highestLevel should advance to >= 2 after L1 clear');
    assert.ok(stored['magnet-rush-3d'].bestScore > 0, 'bestScore should be > 0');
    assert.ok(stored['magnet-rush-3d'].maxSquad > 10, 'maxSquad should exceed starting 10');
    console.log(`  ✓ localStorage garden_games_stats_v1 verified:`, JSON.stringify(stored['magnet-rush-3d']));

    // Test REAL Defeat flow on Level 2 (click Next -> stay idle / steer into negative gates until wiped!)
    await mPage.click('#btn-next');
    await sleep(250);
    for (let i = 0; i < 240; i++) {
      const st = await mPage.evaluate(() => window.__magnetRush.getState());
      if (st.mode !== 'playing') break;
      await mPage.evaluate(() => window.__magnetRush.stepFrames(8, 0, false));
    }
    const defeatState = await mPage.evaluate(() => window.__magnetRush.getState());
    assert.equal(defeatState.mode, 'defeat', `Expected real defeat when playing idle, got ${defeatState.mode}`);
    await sleep(250);
    await mPage.screenshot({ path: path.join(SHOT_DIR, '05-mobile-defeat.png') });
    console.log(`  ✓ Real defeat flow verified: reason=${defeatState.metrics.failReason}`);

    // Verify one-click retry returns cleanly to playing
    await mPage.click('#btn-retry');
    await sleep(200);
    const retryState = await mPage.evaluate(() => window.__magnetRush.getState());
    assert.equal(retryState.mode, 'playing', 'Retry should immediately restart level');
    await mobileCtx.close();

    // =========================================================================
    // 2. DESKTOP WIDESCREEN (1280 x 800) WEBGL RENDERING & BOSS BEAM AUDIT
    // =========================================================================
    console.log('\n2) Testing Desktop Widescreen (1280x800)...');
    const deskCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
    });
    const dPage = await deskCtx.newPage();
    dPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[desktop] ${msg.text()}`);
    });
    dPage.on('pageerror', (err) => pageErrors.push(`[desktop] ${String(err)}`));

    await dPage.goto(TARGET_URL, { waitUntil: 'networkidle' });
    await sleep(400);
    // Select Level 2 for distinct violet neon theme on desktop!
    await dPage.click('.lvl-btn[data-level="2"]');
    await sleep(180);
    await dPage.click('#btn-start');
    await sleep(250);

    // Step forward in Spread mode right in front of the glowing Dual-Positive gates
    await dPage.evaluate(() => window.__magnetRush.stepFrames(55, 0, true));
    await assertCleanWebGLAndLayout(dPage, 'desktop-gameplay-spread');
    await dPage.screenshot({ path: path.join(SHOT_DIR, '06-desktop-gameplay.png') });

    // Drive to LIVE Desktop Boss Arena and fire Railgun Overcharge Beam into the Boss!
    const deskBossEngage = await driveSmartToBossOrFinish(dPage, 'engage');
    assert.equal(deskBossEngage.state.mode, 'playing', 'Desktop Boss battle should be active');
    await dPage.evaluate(() => {
      window.__magnetRush.stepFrames(32, 0, true);
      window.__magnetRush.stepFrames(2, 0, false);
    });
    const deskBoss = await dPage.evaluate(() => window.__magnetRush.getState());
    await assertCleanWebGLAndLayout(dPage, 'desktop-boss-beam');
    await dPage.screenshot({ path: path.join(SHOT_DIR, '07-desktop-boss-beam.png') });
    console.log(
      `  ✓ Desktop LIVE L2 Boss Beam captured: mode=${deskBoss.mode}, squad=${deskBoss.squadCount}, bossShield=${deskBoss.bossShield}, bossHp=${deskBoss.bossHp}`
    );

    await deskCtx.close();

    assert.equal(consoleErrors.length, 0, `Console errors detected:\n${consoleErrors.join('\n')}`);
    assert.equal(pageErrors.length, 0, `Page errors detected:\n${pageErrors.join('\n')}`);
    console.log('\nALL PLAYWRIGHT WEBGL E2E CHECKS PASSED WITH 0 CONSOLE/PAGE ERRORS!');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
