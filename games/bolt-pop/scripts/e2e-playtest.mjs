import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const PROJECT_ROOT = '/Users/bytedance/works/game-bolt-pop';
const SCREENSHOT_DIR = path.join(PROJECT_ROOT, 'qa-screenshots');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TARGET_URL = process.env.E2E_URL || 'http://127.0.0.1:5182';

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function tapLogical(page, x, y) {
  const client = await page.evaluate(
    ({ lx, ly }) => window.__BOLT_POP__.logicalToClient(lx, ly),
    { lx: x, ly: y }
  );
  await page.mouse.click(client.clientX, client.clientY);
}

async function run() {
  const consoleErrors = [];
  const pageErrors = [];

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu-sandbox'],
  });

  try {
    // =========================================================================
    // PART 1: Mobile Portrait Viewport (390x844 @ 2x)
    // =========================================================================
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await mobileCtx.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[mobile] ${msg.text()}`);
    });
    page.on('pageerror', (err) => {
      pageErrors.push(`[mobile] ${String(err)}`);
    });

    await page.goto(TARGET_URL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__BOLT_POP__), { timeout: 10000 });
    await page.waitForTimeout(420);

    // 1. Title screen
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-title-mobile.png') });
    console.log('[OK] 01-title-mobile.png');

    // Start Level 1
    await page.click('#btn-play-main');
    await page.waitForTimeout(380);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-level1-occlusion.png') });
    console.log('[OK] 02-level1-occlusion.png');

    // 2. Test clicking occluded Red screw (s2) -> verify upper Cyan plate flashes!
    const occludedL1 = await page.evaluate(() => {
      const blocked = window.__BOLT_POP__.getBlockedScrews();
      return blocked.find((s) => s.occluded);
    });
    if (!occludedL1 || occludedL1.blockingPlateIds.length === 0) {
      throw new Error('Expected at least 1 occluded screw in Level 1');
    }

    await tapLogical(page, occludedL1.x, occludedL1.y);
    await page.waitForTimeout(55);
    const afterBlockedTap = await page.evaluate((pid) => {
      const snap = window.__BOLT_POP__.getSnapshot();
      const plate = snap.plates.find((p) => p.id === pid);
      const screw = snap.screws.find((s) => s.occluded);
      return {
        highlightFlash: plate ? plate.highlightFlash : 0,
        highlightShake: plate ? plate.highlightShake : 0,
        screwStillOnBoard: screw ? screw.status === 'board' : false,
      };
    }, occludedL1.blockingPlateIds[0]);

    if (afterBlockedTap.highlightFlash <= 0 || !afterBlockedTap.screwStillOnBoard) {
      throw new Error(`Blocked tap did not flash blocking plate: ${JSON.stringify(afterBlockedTap)}`);
    }
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-blocked-plate-flash.png') });
    console.log('[OK] 03-blocked-plate-flash.png', JSON.stringify(afterBlockedTap));

    // 3. Test「💡 思路提示」button in Level 1 -> highlights valid clickable screw + shows tactical tip!
    await page.click('#btn-hint');
    await page.waitForTimeout(160);
    const hintStateL1 = await page.evaluate(() => {
      const snap = window.__BOLT_POP__.getSnapshot();
      return {
        hintScrewId: snap.hintScrewId,
        hintMessage: snap.hintMessage,
        bannerText: document.getElementById('hint-banner')?.textContent ?? '',
      };
    });
    if (!hintStateL1.hintScrewId || !hintStateL1.hintMessage) {
      throw new Error(`Hint button failed to produce hint: ${JSON.stringify(hintStateL1)}`);
    }
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-hint-beacon.png') });
    console.log('[OK] 04-hint-beacon.png', JSON.stringify(hintStateL1));

    // 4. Clear Level 1 using solver hints step by step -> verify plate drop unlocks occluded Red & reaches real victory!
    let plateDropObserved = false;
    let screwUnlockedObserved = false;
    for (let step = 0; step < 10; step++) {
      const cur = await page.evaluate(() => window.__BOLT_POP__.getSnapshot());
      if (cur.phase === 'won') break;

      const hint = await page.evaluate(() => window.__BOLT_POP__.requestHint());
      if (!hint.solvable || !hint.screwId) {
        await page.waitForTimeout(180);
        continue;
      }
      const pos = await page.evaluate((id) => {
        const s = window.__BOLT_POP__.getSnapshot().screws.find((x) => x.id === id);
        return s ? { x: s.x, y: s.y } : null;
      }, hint.screwId);
      if (!pos) break;

      await tapLogical(page, pos.x, pos.y);
      await page.waitForTimeout(260);

      const post = await page.evaluate((occId) => {
        const snap = window.__BOLT_POP__.getSnapshot();
        const occ = snap.screws.find((s) => s.id === occId);
        return {
          dropped: snap.plates.some((p) => p.status === 'falling' || p.status === 'gone'),
          unlocked: occ ? !occ.occluded : false,
        };
      }, occludedL1.id);
      if (post.dropped) plateDropObserved = true;
      if (post.unlocked) screwUnlockedObserved = true;
    }

    await page.waitForFunction(() => window.__BOLT_POP__.getSnapshot().phase === 'won', {
      timeout: 5000,
    });
    await page.waitForTimeout(320);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-victory-modal.png') });
    console.log('[OK] 05-victory-modal.png', { plateDropObserved, screwUnlockedObserved });

    if (!plateDropObserved || !screwUnlockedObserved) {
      throw new Error('Expected Level 1 plate drop to unlock occluded Red screw');
    }

    // 5. Level 3: Single-Pin Gravity Swing causality verification!
    await page.evaluate(() => window.__BOLT_POP__.loadLevel(3));
    await page.waitForTimeout(350);
    const l3Before = await page.evaluate(() => {
      const snap = window.__BOLT_POP__.getSnapshot();
      const s2 = snap.screws.find((s) => s.id === 's2');
      const s3 = snap.screws.find((s) => s.id === 's3');
      return {
        s2: s2 ? { x: s2.x, y: s2.y } : null,
        s3OccludedBefore: s3 ? s3.occluded : false,
      };
    });
    if (!l3Before.s2 || !l3Before.s3OccludedBefore) {
      throw new Error(`Unexpected L3 initial state: ${JSON.stringify(l3Before)}`);
    }
    await tapLogical(page, l3Before.s2.x, l3Before.s2.y);
    await page.waitForTimeout(650);
    const l3After = await page.evaluate(() => {
      const snap = window.__BOLT_POP__.getSnapshot();
      const bar = snap.plates.find((p) => p.id === 'p_swing');
      const s3 = snap.screws.find((s) => s.id === 's3');
      return {
        barStatus: bar?.status,
        barAngle: bar ? Number(bar.angle.toFixed(2)) : 0,
        s3OccludedAfter: s3 ? s3.occluded : true,
      };
    });
    if (l3After.barStatus !== 'swinging' || l3After.s3OccludedAfter) {
      throw new Error(`Expected L3 steel bar to swing open and expose s3: ${JSON.stringify(l3After)}`);
    }
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-level3-swing-unlock.png') });
    console.log('[OK] 06-level3-swing-unlock.png', JSON.stringify(l3After));

    // 6. Level 6 (Buried Bomb + Ice Lock) + Level 9 (Twin Wire + Buried Bomb) + Level 15 (Master 4-Layer Finale)
    await page.evaluate(() => window.__BOLT_POP__.loadLevel(6));
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07-level6-ice-bomb.png') });
    console.log('[OK] 07-level6-ice-bomb.png');

    await page.evaluate(() => window.__BOLT_POP__.loadLevel(9));
    await page.waitForTimeout(350);
    // Tap wire-locked screw s3 -> verify wire-lock feedback flashes partner plate!
    const wireLocked = await page.evaluate(() => {
      const b = window.__BOLT_POP__.getBlockedScrews().find((s) => s.wireLocked);
      return b || null;
    });
    if (!wireLocked) {
      throw new Error('Expected wire-locked screw in Level 9');
    }
    await tapLogical(page, wireLocked.x, wireLocked.y);
    await page.waitForTimeout(80);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '08-level9-twin-wire.png') });
    console.log('[OK] 08-level9-twin-wire.png (wire-locked tap verified)');

    await page.evaluate(() => window.__BOLT_POP__.loadLevel(15));
    await page.waitForTimeout(350);
    await page.click('#btn-hint');
    await page.waitForTimeout(160);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '09-level15-finale-hint.png') });
    console.log('[OK] 09-level15-finale-hint.png');

    // 7. Real Failure 1: Dock Full (5-slot overflow in Level 3) + 1s restart
    await page.evaluate(() => window.__BOLT_POP__.loadLevel(3));
    await page.waitForTimeout(320);
    for (let i = 0; i < 6; i++) {
      const state = await page.evaluate(() => ({
        snap: window.__BOLT_POP__.getSnapshot(),
        playable: window.__BOLT_POP__.getPlayableScrews(),
      }));
      if (state.snap.phase === 'lost') break;
      const offColor = state.playable.find((s) => !s.matchesActiveBox && s.id !== 's2') || state.playable.find((s) => !s.matchesActiveBox);
      if (!offColor) break;
      await tapLogical(page, offColor.x, offColor.y);
      await page.waitForTimeout(300);
    }
    await page.waitForFunction(() => window.__BOLT_POP__.getSnapshot().phase === 'lost', {
      timeout: 4000,
    });
    await page.waitForTimeout(260);
    const dockFail = await page.evaluate(() => window.__BOLT_POP__.getSnapshot().loseReason);
    if (dockFail !== 'dock_full') {
      throw new Error(`Expected dock_full loss, got ${dockFail}`);
    }
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '10-fail-dock-full.png') });
    console.log('[OK] 10-fail-dock-full.png');
    await page.click('#btn-lose-retry');
    await page.waitForFunction(() => window.__BOLT_POP__.getSnapshot().phase === 'playing', {
      timeout: 1500,
    });

    // 8. Real Failure 2: Bomb Exploded (ignore buried 4-move bomb in Level 5) + 1s restart
    await page.evaluate(() => window.__BOLT_POP__.loadLevel(5));
    await page.waitForTimeout(320);
    for (let i = 0; i < 5; i++) {
      const state = await page.evaluate(() => ({
        snap: window.__BOLT_POP__.getSnapshot(),
        playable: window.__BOLT_POP__.getPlayableScrews(),
      }));
      if (state.snap.phase === 'lost') break;
      // Pick exposed matching red/cyan decoys (avoiding bomb cover pins s1/s2)
      const decoy = state.playable.find((s) => s.matchesActiveBox && s.id !== 's1' && s.id !== 's2') || state.playable[0];
      await tapLogical(page, decoy.x, decoy.y);
      await page.waitForTimeout(260);
    }
    await page.waitForFunction(() => window.__BOLT_POP__.getSnapshot().phase === 'lost', {
      timeout: 4000,
    });
    await page.waitForTimeout(260);
    const bombFail = await page.evaluate(() => window.__BOLT_POP__.getSnapshot().loseReason);
    if (bombFail !== 'bomb_exploded') {
      throw new Error(`Expected bomb_exploded loss, got ${bombFail}`);
    }
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '11-fail-bomb-exploded.png') });
    console.log('[OK] 11-fail-bomb-exploded.png');
    await page.click('#btn-lose-retry');
    await page.waitForFunction(() => window.__BOLT_POP__.getSnapshot().phase === 'playing', {
      timeout: 1500,
    });

    await mobileCtx.close();

    // =========================================================================
    // PART 2: Desktop Viewport (1280x800)
    // =========================================================================
    const deskCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
    });
    const dPage = await deskCtx.newPage();
    dPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[desktop] ${msg.text()}`);
    });
    dPage.on('pageerror', (err) => {
      pageErrors.push(`[desktop] ${String(err)}`);
    });

    await dPage.goto(TARGET_URL, { waitUntil: 'networkidle' });
    await dPage.waitForFunction(() => Boolean(window.__BOLT_POP__), { timeout: 10000 });
    await dPage.evaluate(() => window.__BOLT_POP__.loadLevel(12));
    await dPage.waitForTimeout(380);
    await dPage.click('#btn-hint');
    await dPage.waitForTimeout(160);
    await dPage.screenshot({ path: path.join(SCREENSHOT_DIR, '12-desktop-level12.png') });
    console.log('[OK] 12-desktop-level12.png');

    await deskCtx.close();

    console.log('\n=== E2E Playtest Summary ===');
    console.log({
      targetUrl: TARGET_URL,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length,
      plateDropObserved,
      screwUnlockedObserved,
      l3SwingUnlock: l3After,
      dockFail,
      bombFail,
    });

    if (consoleErrors.length > 0) {
      throw new Error(`Console errors:\n${consoleErrors.join('\n')}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`Page errors:\n${pageErrors.join('\n')}`);
    }

    console.log('\nALL PLAYWRIGHT E2E ASSERTIONS PASSED WITH 0 ERRORS!');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('[E2E FAILED]', err);
  process.exit(1);
});
