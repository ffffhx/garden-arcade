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
const TARGET_URL = process.env.QA_URL || 'http://127.0.0.1:5184';

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function logicalToClient(page, lx, ly) {
  return page.evaluate(
    ({ x, y }) => {
      const rect = document.getElementById('stage').getBoundingClientRect();
      return {
        cx: rect.left + (x / 450) * rect.width,
        cy: rect.top + (y / 800) * rect.height,
      };
    },
    { x: lx, y: ly }
  );
}

async function assertCleanLayout(page, label) {
  const check = await page.evaluate(() => {
    const docScroll =
      document.documentElement.scrollWidth > window.innerWidth + 1 ||
      document.documentElement.scrollHeight > window.innerHeight + 1;
    const canvasRect = document.getElementById('game-canvas').getBoundingClientRect();
    const topHud = document.querySelector('.top-hud')?.getBoundingClientRect();
    const bottomDock = document.querySelector('.bottom-dock')?.getBoundingClientRect();
    const hudH = (topHud ? topHud.height : 0) + (bottomDock ? bottomDock.height : 0);
    const canvasShare = canvasRect.height > 0 ? 1 - hudH / canvasRect.height : 0;
    return {
      docScroll,
      canvasW: Math.round(canvasRect.width),
      canvasH: Math.round(canvasRect.height),
      canvasShare: Number(canvasShare.toFixed(3)),
    };
  });
  assert.equal(check.docScroll, false, `[${label}] unexpected viewport scrollbars`);
  assert.ok(check.canvasW > 200 && check.canvasH > 400, `[${label}] canvas rendered size invalid`);
  console.log(`  ✓ Layout [${label}]: canvas ${check.canvasW}x${check.canvasH}, open canvas ratio ${(check.canvasShare * 100).toFixed(1)}%`);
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
    // =========================================
    // 1. MOBILE PORTRAIT (390 x 844) FULL E2E
    // =========================================
    console.log('Running Mobile Portrait (390x844) interactive verification...');
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(TARGET_URL, { waitUntil: 'networkidle' });
    await sleep(450);
    await assertCleanLayout(page, 'mobile-title');
    await page.screenshot({ path: path.join(SHOT_DIR, '01-title-mobile.png') });

    // Start game
    await page.click('[data-action="start"]');
    await sleep(350);

    let st = await page.evaluate(() => window.__FROSTFALL__.getState());
    assert.equal(st.phase, 'DAY', 'Should enter DAY phase');
    assert.equal(st.outdoorTemp, -25, 'Day 1 should be -25°C');

    // Move survivor toward near coal pile (285, 785) from (490, 895) using real WASD + pointer tap
    console.log('  -> Driving survivor to coal POI via real keyboard & tap input...');
    await page.keyboard.down('KeyA');
    await page.keyboard.down('KeyW');
    await sleep(950);
    await page.keyboard.up('KeyW');
    await sleep(320);
    await page.keyboard.up('KeyA');

    // Tap directly on coal_near screen coords so survivor stops cleanly inside gather radius
    const coalScreen = await page.evaluate(() => {
      const s = window.__FROSTFALL__.getState();
      const poi = s.dayWorld.pois.find((p) => p.id === 'coal_near');
      return {
        lx: poi.x - s.dayWorld.cameraX,
        ly: poi.y - s.dayWorld.cameraY,
      };
    });
    const coalClick = await logicalToClient(page, coalScreen.lx, coalScreen.ly);
    await page.mouse.click(coalClick.cx, coalClick.cy);
    await sleep(1450); // walk into POI + auto-gather!

    st = await page.evaluate(() => window.__FROSTFALL__.getState());
    console.log(
      `  ✓ Day Scavenge: pos=(${Math.round(st.dayWorld.player.x)},${Math.round(st.dayWorld.player.y)}), footprints=${st.dayWorld.footprints.length}, backpack=${st.dayWorld.player.backpack.length}, bodyTemp=${st.dayWorld.player.bodyTemp.toFixed(1)}`
    );
    assert.ok(st.dayWorld.footprints.length > 0, 'Should leave snow footprints');
    assert.ok(st.dayWorld.player.backpack.length > 0, 'Should auto-gather loot into backpack');
    await assertCleanLayout(page, 'mobile-day-scavenge');
    await page.screenshot({ path: path.join(SHOT_DIR, '02-day-scavenge.png') });

    // Return survivor to Shelter Iron Door (490, 964) by tapping door on canvas
    console.log('  -> Walking survivor back to Shelter iron door to deposit...');
    const doorScreen = await page.evaluate(() => {
      const s = window.__FROSTFALL__.getState();
      return {
        lx: s.dayWorld.doorX - s.dayWorld.cameraX,
        ly: s.dayWorld.doorY - s.dayWorld.cameraY,
      };
    });
    const doorClick = await logicalToClient(page, doorScreen.lx, doorScreen.ly);
    await page.mouse.click(doorClick.cx, doorClick.cy);
    await sleep(2100);

    st = await page.evaluate(() => window.__FROSTFALL__.getState());
    console.log(
      `  ✓ Shelter Deposit: inSafeZone=${st.dayWorld.player.inSafeZone}, backpack=${st.dayWorld.player.backpack.length}, lootCollected=${st.stats.lootCollected}, coal=${st.resources.coal}`
    );
    assert.equal(st.dayWorld.player.inSafeZone, true, 'Survivor should reach shelter safe zone');
    assert.equal(st.dayWorld.player.backpack.length, 0, 'Backpack should deposit into warehouse');
    assert.ok(st.stats.lootCollected > 0, 'Loot collected counter should increment');
    await page.screenshot({ path: path.join(SHOT_DIR, '03-day-deposit.png') });

    // Enter Night 1 via real early-night button click
    await page.click('[data-action="early-night"]');
    await sleep(350);

    st = await page.evaluate(() => window.__FROSTFALL__.getState());
    assert.equal(st.phase, 'NIGHT', 'Should transition to NIGHT phase');

    // Crack left window and make a survivor hungry/sick to test EVERY night interaction!
    await page.evaluate(() => {
      window.__FROSTFALL__.crackWindow('left_win');
      window.__FROSTFALL__.setSurvivorSick('yu', true);
      const s = window.__FROSTFALL__.getState();
      s.night.survivors[1].hunger = 32;
      s.night.fireHeat = 48;
      s.night.indoorTemp = 12;
    });
    await sleep(250);

    // 1) Real pointer DRAG coal tile onto stove!
    const coalTileBox = await page.locator('[data-drag-res="coal"]').boundingBox();
    const stoveTarget = await logicalToClient(page, 111, 548);
    assert.ok(coalTileBox, 'Coal tile should exist in bottom dock');
    await page.mouse.move(coalTileBox.x + coalTileBox.width / 2, coalTileBox.y + coalTileBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(stoveTarget.cx, stoveTarget.cy, { steps: 10 });
    await page.mouse.up();
    await sleep(220);

    st = await page.evaluate(() => window.__FROSTFALL__.getState());
    console.log(`  ✓ Coal Dragged to Furnace: coalBurned=${st.stats.coalBurned}, fireHeat=${st.night.fireHeat.toFixed(1)}, indoorTemp=${st.night.indoorTemp.toFixed(1)}`);
    assert.ok(st.stats.coalBurned >= 1, 'Dragging coal to stove should burn coal');
    assert.ok(st.night.fireHeat > 60, 'Fire heat should surge after adding coal');

    // 2) Tap cracked left window once to capture mid-repair hammer/plank state, then finish repairing!
    const leftWinClick = await logicalToClient(page, 60, 325);
    await page.mouse.click(leftWinClick.cx, leftWinClick.cy);
    await sleep(120);
    await assertCleanLayout(page, 'mobile-night-action');
    await page.screenshot({ path: path.join(SHOT_DIR, '04-night-action.png') });

    // Finish hammering the window shut ("咚！咚！")
    await page.mouse.click(leftWinClick.cx, leftWinClick.cy);
    await sleep(100);
    await page.mouse.click(leftWinClick.cx, leftWinClick.cy);
    await sleep(180);

    st = await page.evaluate(() => window.__FROSTFALL__.getState());
    console.log(`  ✓ Window Repaired: broken=${st.night.breaches[0].broken}, breachesRepaired=${st.stats.breachesRepaired}`);
    assert.equal(st.night.breaches[0].broken, false, '3 hammer taps should seal window');
    assert.ok(st.stats.breachesRepaired >= 1, 'Repaired counter should increment');

    // 3) Real pointer DRAG food tile onto hungry survivor 老周!
    const zhouPos = await page.evaluate(() => {
      const z = window.__FROSTFALL__.getState().night.survivors[1];
      return { x: z.x, y: z.y - 24 };
    });
    const foodBox = await page.locator('[data-drag-res="food"]').boundingBox();
    const zhouClient = await logicalToClient(page, zhouPos.x, zhouPos.y);
    await page.mouse.move(foodBox.x + foodBox.width / 2, foodBox.y + foodBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(zhouClient.cx, zhouClient.cy, { steps: 8 });
    await page.mouse.up();
    await sleep(180);

    // 4) Tap sick survivor 小雨 bubble directly to heal!
    const yuPos = await page.evaluate(() => {
      const y = window.__FROSTFALL__.getState().night.survivors[2];
      return { x: y.x, y: y.y - 68 };
    });
    const yuClient = await logicalToClient(page, yuPos.x, yuPos.y);
    await page.mouse.click(yuClient.cx, yuClient.cy);
    await sleep(180);

    // 5) In-place upgrade: click Camp Bed on canvas, then click upgrade button!
    await page.evaluate(() => {
      const s = window.__FROSTFALL__.getState();
      s.resources.wood = Math.max(s.resources.wood, 6);
      s.resources.tools = Math.max(s.resources.tools, 2);
    });
    const bedClick = await logicalToClient(page, 290, 560);
    await page.mouse.click(bedClick.cx, bedClick.cy);
    await sleep(180);
    await page.click('[data-action="upgrade"]');
    await sleep(220);

    st = await page.evaluate(() => window.__FROSTFALL__.getState());
    console.log(
      `  ✓ Night Interactions: foodFed=${st.stats.foodFed}, medsUsed=${st.stats.medsUsed}, bedLv=${st.night.upgrades.bed}, upgradesBuilt=${st.stats.upgradesBuilt}`
    );
    assert.ok(st.stats.foodFed >= 1, 'Food drag should feed survivor');
    assert.ok(st.stats.medsUsed >= 1, 'Tapping sick bubble should heal survivor');
    assert.equal(st.night.upgrades.bed, 2, 'In-place bed upgrade should reach Lv.2');

    // 6) Verify Day 3 (-85°C) Whiteout Night with Lv.3 stove & active dual breach
    await page.evaluate(() => {
      window.__FROSTFALL__.setDay(3);
      const s = window.__FROSTFALL__.getState();
      s.totalHours = 64.5;
      s.resources.wood = 8;
      s.resources.tools = 4;
      window.__FROSTFALL__.upgradeFacility('stove');
      window.__FROSTFALL__.upgradeFacility('stove');
      window.__FROSTFALL__.crackWindow('right_win');
      s.night.indoorTemp = 4;
      s.night.screenFrost = 0.52;
    });
    await sleep(300);
    await page.screenshot({ path: path.join(SHOT_DIR, '05-night-day3-whiteout.png') });

    // 7) Verify 72:00 Rescue Helicopter Victory Cutscene
    await page.evaluate(() => window.__FROSTFALL__.triggerVictory());
    await sleep(1900);
    st = await page.evaluate(() => window.__FROSTFALL__.getState());
    assert.equal(st.phase, 'VICTORY', 'Should be in VICTORY phase');
    await page.screenshot({ path: path.join(SHOT_DIR, '06-victory-heli.png') });

    // 8) Click Victory's "再来一局", then verify Real Defeat Screen & One-tap Restart
    await page.click('[data-action="restart"]');
    await sleep(250);
    st = await page.evaluate(() => window.__FROSTFALL__.getState());
    assert.equal(st.phase, 'DAY', 'Victory restart button should start fresh Day 1 run');

    await page.evaluate(() => window.__FROSTFALL__.triggerDefeat('OUTDOOR_FREEZE', '在 -55°C 暴雪中失温倒下'));
    await sleep(400);
    st = await page.evaluate(() => window.__FROSTFALL__.getState());
    assert.equal(st.phase, 'DEFEAT', 'Should be in DEFEAT phase');
    await page.screenshot({ path: path.join(SHOT_DIR, '07-defeat.png') });

    await page.click('[data-action="restart"]');
    await sleep(250);
    st = await page.evaluate(() => window.__FROSTFALL__.getState());
    assert.equal(st.phase, 'DAY', 'Defeat restart button should launch fresh Day 1 run');

    await ctx.close();

    // =========================================
    // 2. DESKTOP (1280 x 800) VIEWPORT CHECK
    // =========================================
    console.log('Running Desktop (1280x800) verification...');
    const dCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
    });
    const dPage = await dCtx.newPage();
    dPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[desktop] ${msg.text()}`);
    });
    dPage.on('pageerror', (err) => pageErrors.push(`[desktop] ${err}`));

    await dPage.goto(TARGET_URL, { waitUntil: 'networkidle' });
    await sleep(300);
    await dPage.click('[data-action="start"]');
    await sleep(250);
    await dPage.click('[data-action="early-night"]');
    await sleep(300);
    await dPage.evaluate(() => {
      window.__FROSTFALL__.crackWindow('left_win');
      window.__FROSTFALL__.addCoal();
    });
    await sleep(250);
    await assertCleanLayout(dPage, 'desktop-night');
    await dPage.screenshot({ path: path.join(SHOT_DIR, '08-desktop-night.png') });
    await dCtx.close();

    assert.equal(consoleErrors.length, 0, `Console errors found: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Page errors found: ${pageErrors.join('; ')}`);
    console.log('✅ ALL PLAYWRIGHT E2E INTERACTION CHECKS PASSED (0 console errors, 0 pageerrors)');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('❌ QA FAILED:', err);
  process.exit(1);
});
