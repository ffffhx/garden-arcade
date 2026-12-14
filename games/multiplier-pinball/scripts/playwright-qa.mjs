import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = '/Users/bytedance/works/game-multiplier-pinball';
const DIST_DIR = path.join(ROOT, 'dist');
const SHOT_DIR = path.join(ROOT, '.qa-screenshots');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

fs.mkdirSync(SHOT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon'
};

function startTempServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      let filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST_DIR, 'index.html');
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function fireAtLogical(page, targetX, targetY) {
  const start = await page.evaluate(() => window.__GAME_DEBUG__.logicalToClient(225, 650));
  const end = await page.evaluate(
    ({ x, y }) => window.__GAME_DEBUG__.logicalToClient(x, y),
    { x: targetX, y: targetY }
  );
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 6 });
  await page.mouse.up();
}

async function main() {
  const { server, url } = await startTempServer();
  const consoleErrors = [];
  const pageErrors = [];
  const summary = {};

  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME_PATH,
    args: ['--no-sandbox', '--disable-gpu-sandbox']
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(String(err));
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(450);

    // Check zero overflow
    const layoutMetrics = await page.evaluate(() => ({
      innerW: window.innerWidth,
      innerH: window.innerHeight,
      scrollW: document.documentElement.scrollWidth,
      scrollH: document.documentElement.scrollHeight
    }));
    summary.layout = layoutMetrics;
    if (layoutMetrics.scrollW > layoutMetrics.innerW) {
      throw new Error(`Horizontal overflow detected: ${layoutMetrics.scrollW} > ${layoutMetrics.innerW}`);
    }

    // 1. Screenshot: Title Screen
    await page.screenshot({ path: path.join(SHOT_DIR, '01-title.png') });

    // Start Standard Run
    await page.click('#btn-play-standard');
    await page.waitForTimeout(350);

    const stateWave1 = await page.evaluate(() => window.__GAME_DEBUG__.getState());
    if (stateWave1.phase !== 'aiming' || stateWave1.wave !== 1) {
      throw new Error(`Expected Wave 1 aiming, got ${JSON.stringify(stateWave1)}`);
    }

    // 2. Aiming with live bounce prediction through starter x2 gate
    const aimStart = await page.evaluate(() => window.__GAME_DEBUG__.logicalToClient(225, 650));
    const aimTarget = await page.evaluate(() => window.__GAME_DEBUG__.logicalToClient(240, 340));
    await page.mouse.move(aimStart.x, aimStart.y);
    await page.mouse.down();
    await page.mouse.move(aimTarget.x, aimTarget.y, { steps: 10 });
    await page.waitForTimeout(220);
    await page.screenshot({ path: path.join(SHOT_DIR, '02-wave1-aiming.png') });

    // Release to fire Wave 1!
    await page.mouse.up();
    await page.waitForTimeout(450);

    // Switch to 2x speed to accelerate Wave 1
    await page.click('#btn-speed');
    await page.waitForTimeout(150);
    const speedState = await page.evaluate(() => window.__GAME_DEBUG__.getState());
    summary.speedAfterToggle = speedState.speedMult;

    // Wait for Wave 1 to complete (or recall)
    const waitStart = Date.now();
    while (Date.now() - waitStart < 4500) {
      const st = await page.evaluate(() => window.__GAME_DEBUG__.getState());
      if (st.phase === 'draft') break;
      await page.waitForTimeout(200);
    }
    let postWave1 = await page.evaluate(() => window.__GAME_DEBUG__.getState());
    if (postWave1.phase === 'firing') {
      await page.click('#btn-recall');
      await page.waitForTimeout(300);
      postWave1 = await page.evaluate(() => window.__GAME_DEBUG__.getState());
    }
    if (postWave1.phase !== 'draft') {
      throw new Error(`Expected draft overlay after Wave 1, got phase=${postWave1.phase}`);
    }
    summary.wave1Score = postWave1.score;
    summary.draftOptions = postWave1.draftCards.map((c) => c.id);

    // 3. Screenshot: 3-Choice Roguelike Draft Overlay
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOT_DIR, '03-draft-3choice.png') });

    // Pick a gadget card
    const chosenCardId = await page.evaluate(() => {
      const cards = window.__GAME_DEBUG__.getState().draftCards;
      const g = cards.find((c) => c.category === 'gadget') || cards[0];
      return g.id;
    });
    await page.click(`[data-card-id="${chosenCardId}"]`);
    await page.waitForTimeout(350);

    const beforeDrag = await page.evaluate(() => window.__GAME_DEBUG__.getState());
    const newestGadget = beforeDrag.gadgets[beforeDrag.gadgets.length - 1];
    if (!newestGadget) {
      throw new Error('Expected gadget on board after picking gadget card');
    }

    // 4. Real drag-and-drop reposition of the gadget on the playfield
    const gFrom = await page.evaluate(
      ({ x, y }) => window.__GAME_DEBUG__.logicalToClient(x, y),
      { x: newestGadget.x, y: newestGadget.y }
    );
    const targetLogical = { x: 225, y: 390 };
    const gTo = await page.evaluate(
      ({ x, y }) => window.__GAME_DEBUG__.logicalToClient(x, y),
      targetLogical
    );
    await page.mouse.move(gFrom.x, gFrom.y);
    await page.mouse.down();
    await page.mouse.move(gTo.x, gTo.y, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(250);

    const afterDrag = await page.evaluate(() => window.__GAME_DEBUG__.getState());
    const movedGadget = afterDrag.gadgets.find((g) => g.id === newestGadget.id);
    const dragDist = Math.hypot(movedGadget.x - newestGadget.x, movedGadget.y - newestGadget.y);
    summary.gadgetDrag = {
      kind: movedGadget.kind,
      from: { x: newestGadget.x, y: newestGadget.y },
      to: { x: movedGadget.x, y: movedGadget.y },
      movedPx: Math.round(dragDist)
    };
    if (dragDist < 20) {
      throw new Error(`Gadget drag failed to move gadget! dist=${dragDist}`);
    }
    await page.screenshot({ path: path.join(SHOT_DIR, '04-gadget-drag-reposition.png') });

    // 5. Fire Wave 2 & trigger full 190+ ball FEVER burst + measure live FPS
    await fireAtLogical(page, 225, 360);
    await page.waitForTimeout(250);
    await page.evaluate(() => {
      window.__GAME_DEBUG__.setSpeed(1);
      window.__GAME_DEBUG__.spawnDebugBalls(190);
    });
    await page.waitForTimeout(650);

    const feverState = await page.evaluate(() => window.__GAME_DEBUG__.getState());
    summary.feverBurst = {
      activeBalls: feverState.activeBalls,
      peakBalls: feverState.peakBalls,
      feverActive: feverState.feverActive,
      combo: feverState.combo,
      fps: feverState.fps,
      lastFrameMs: feverState.lastFrameMs
    };
    await page.screenshot({ path: path.join(SHOT_DIR, '05-fever-multiball-burst.png') });

    // 6. REAL DELIBERATE-LOSS TEST (NO forceGameOver!):
    // Return home, start a clean standard run, and deliberately shoot into the far bottom-left/right corners
    // wave after wave until danger warning lights up AND bricks physically breach DANGER_LINE_Y!
    await page.click('#btn-home');
    await page.waitForTimeout(250);
    await page.click('#btn-play-standard');
    await page.waitForTimeout(300);

    let dangerWarningCaptured = false;
    let dangerWarningState = null;
    let realBreachWave = null;
    const deliberateLossLog = [];

    for (let turn = 0; turn < 12; turn++) {
      let st = await page.evaluate(() => window.__GAME_DEBUG__.getState());
      if (st.phase === 'gameover') {
        realBreachWave = st.wave;
        break;
      }

      if (st.phase === 'draft') {
        // Pick first non-airstrike card (or first card) quickly
        const pickId = await page.evaluate(() => {
          const cards = window.__GAME_DEBUG__.getState().draftCards;
          const passive = cards.find((c) => c.id === 'passive_fever_boost') || cards[0];
          return passive.id;
        });
        await page.click(`[data-card-id="${pickId}"]`);
        await page.waitForTimeout(240);
        st = await page.evaluate(() => window.__GAME_DEBUG__.getState());
      }

      if (st.phase === 'aiming') {
        // Capture real Danger Warning screenshot when bricks reach <= 2 rows from DANGER_LINE_Y
        if (!dangerWarningCaptured && st.dangerLevel >= 1) {
          dangerWarningCaptured = true;
          dangerWarningState = {
            wave: st.wave,
            dangerLevel: st.dangerLevel,
            dangerRowsLeft: st.dangerRowsLeft,
            dangerProximity: Number(st.dangerProximity.toFixed(2))
          };
          await page.waitForTimeout(260);
          await page.screenshot({ path: path.join(SHOT_DIR, '09-danger-warning.png') });
        }

        // Deliberately shoot shallowly into far left/right corner away from center gate!
        const cornerX = turn % 2 === 0 ? 22 : 428;
        const cornerY = 664;
        await fireAtLogical(page, cornerX, cornerY);
        await page.waitForTimeout(160);

        // Accelerate at 4x speed & wait for wave resolution (recall after 1.1s if still bouncing)
        await page.evaluate(() => window.__GAME_DEBUG__.setSpeed(4));
        const t0 = Date.now();
        while (Date.now() - t0 < 1500) {
          const cur = await page.evaluate(() => window.__GAME_DEBUG__.getState());
          if (cur.phase !== 'firing') break;
          await page.waitForTimeout(120);
        }
        const afterFire = await page.evaluate(() => window.__GAME_DEBUG__.getState());
        if (afterFire.phase === 'firing') {
          await page.click('#btn-recall');
          await page.waitForTimeout(280);
        }

        const endTurnState = await page.evaluate(() => window.__GAME_DEBUG__.getState());
        deliberateLossLog.push({
          turn: turn + 1,
          wave: endTurnState.wave,
          phase: endTurnState.phase,
          dangerLevel: endTurnState.dangerLevel,
          dangerRowsLeft: endTurnState.dangerRowsLeft,
          bricks: endTurnState.bricksCount
        });

        if (endTurnState.phase === 'gameover') {
          realBreachWave = endTurnState.wave;
          break;
        }
      }
    }

    const goState = await page.evaluate(() => window.__GAME_DEBUG__.getState());
    if (goState.phase !== 'gameover') {
      throw new Error(
        `Deliberate corner-shooting failed to trigger REAL gameover! Log: ${JSON.stringify(deliberateLossLog)}`
      );
    }
    if (!dangerWarningCaptured) {
      throw new Error(
        `Danger warning state (dangerLevel >= 1) was never observed before gameover! Log: ${JSON.stringify(deliberateLossLog)}`
      );
    }

    await page.waitForTimeout(420);

    // Verify Game Over modal content & layout bounds on 390x844
    const modalCheck = await page.evaluate(() => {
      const overlay = document.getElementById('overlay-gameover');
      const card = overlay?.querySelector('.gameover-card');
      const title = overlay?.querySelector('.gameover-title')?.textContent?.trim() || '';
      const recordGap = document.getElementById('go-record-gap')?.textContent?.trim() || '';
      const waveText = document.getElementById('go-wave')?.textContent?.trim() || '';
      const cashText = document.getElementById('go-cash')?.textContent?.trim() || '';
      const restartBtn = document.getElementById('btn-restart');
      const cardRect = card?.getBoundingClientRect();
      const btnRect = restartBtn?.getBoundingClientRect();
      return {
        visible: Boolean(overlay && !overlay.classList.contains('hidden')),
        title,
        recordGap,
        waveText,
        cashText,
        cardInViewport: Boolean(
          cardRect &&
            cardRect.top >= 0 &&
            cardRect.bottom <= window.innerHeight &&
            cardRect.left >= 0 &&
            cardRect.right <= window.innerWidth
        ),
        restartBtnVisible: Boolean(btnRect && btnRect.height >= 40 && btnRect.bottom <= window.innerHeight)
      };
    });

    if (!modalCheck.visible || !modalCheck.title.includes('防线失守') || !modalCheck.cardInViewport || !modalCheck.restartBtnVisible) {
      throw new Error(`Game Over modal verification failed: ${JSON.stringify(modalCheck)}`);
    }

    // Screenshot 6: REAL Game Over Meltdown Settlement Modal
    await page.screenshot({ path: path.join(SHOT_DIR, '06-gameover-report.png') });

    summary.deliberateLoss = {
      triggeredRealGameOver: true,
      realBreachWave,
      dangerWarningState,
      modalCheck,
      turnsLog: deliberateLossLog
    };

    // 7. Grant test cash so we can also verify Workshop upgrade from Game Over screen
    await page.evaluate(() => window.__GAME_DEBUG__.grantTestCash(260));
    await page.waitForTimeout(150);
    await page.click('#btn-gameover-workshop');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOT_DIR, '07-workshop-modal.png') });

    const cashBeforeBuy = (await page.evaluate(() => window.__GAME_DEBUG__.getState())).bankCash;
    const upgradeBtn = page.locator('#modal-workshop button:not([disabled])').filter({ hasText: '升级' }).first();
    if ((await upgradeBtn.count()) > 0) {
      await upgradeBtn.click();
      await page.waitForTimeout(250);
    }
    const cashAfterBuy = (await page.evaluate(() => window.__GAME_DEBUG__.getState())).bankCash;
    summary.workshopBuy = { cashBeforeBuy, cashAfterBuy, bought: cashAfterBuy < cashBeforeBuy };

    // Close workshop and test 1-Second One-Tap Restart!
    await page.click('#btn-close-workshop');
    await page.waitForTimeout(200);
    await page.click('#btn-restart');
    await page.waitForTimeout(350);
    const restarted = await page.evaluate(() => window.__GAME_DEBUG__.getState());
    if (
      restarted.phase !== 'aiming' ||
      restarted.wave !== 1 ||
      restarted.score !== 0 ||
      restarted.dangerLevel !== 0
    ) {
      throw new Error(`Restart failed to restore clean new run: ${JSON.stringify(restarted)}`);
    }
    await page.screenshot({ path: path.join(SHOT_DIR, '10-restarted-clean.png') });
    summary.restartOk = true;

    // 8. Daily Seed & Leaderboard modal
    await page.click('#btn-home');
    await page.waitForTimeout(250);
    await page.click('#btn-open-daily');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOT_DIR, '08-daily-seed-modal.png') });
    await page.click('#btn-daily-modal-play');
    await page.waitForTimeout(300);
    const dailyState = await page.evaluate(() => window.__GAME_DEBUG__.getState());
    summary.dailySeed = { mode: dailyState.mode, seed: dailyState.seed };
    if (dailyState.mode !== 'daily' || !dailyState.seed.startsWith('DAILY-')) {
      throw new Error(`Daily seed mode failed: ${JSON.stringify(dailyState)}`);
    }

    summary.consoleErrors = consoleErrors;
    summary.pageErrors = pageErrors;

    console.log(JSON.stringify(summary, null, 2));
    if (consoleErrors.length > 0 || pageErrors.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('QA FAILED:', err);
  process.exit(1);
});
