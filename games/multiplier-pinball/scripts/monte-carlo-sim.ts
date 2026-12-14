// Headless 60-Run Dual-Strategy Monte Carlo Balance & 300-Ball Performance Simulator
// Compares:
//   1) random_blind (30 runs): random card picks, no strategic gate layout, blind/random aim angles
//   2) pro_machine  (30 runs): synergistic draft, cascaded multiplier+bumper+turbo loop, targeted danger-priority aim

import { GameEngine } from '../src/engine';
import { SeededRNG } from '../src/prng';
import {
  DANGER_BREACH_ROW,
  GADGET_MAX_X,
  GADGET_MAX_Y,
  GADGET_MIN_X,
  GADGET_MIN_Y,
  LAUNCHER_Y,
  type CardId,
  type DraftCard,
  type MetaUpgrades
} from '../src/types';

type StrategyName = 'random_blind' | 'pro_machine';

interface RunResult {
  strategy: StrategyName;
  seed: string;
  failed: boolean;
  finalWave: number;
  score: number;
  runCash: number;
  peakBalls: number;
  first100BallsWave: number | null;
  first100BallsSimSec: number | null;
  wave1BricksBroken: number;
  feverWaves: number;
  totalSimSec: number;
}

const ZERO_UPGRADES: MetaUpgrades = {
  startBalls: 0,
  baseDamage: 0,
  splitCap: 0,
  startGadget: 0
};

function chooseCard(
  cards: DraftCard[],
  strategy: StrategyName,
  wave: number,
  rng: SeededRNG,
  engine: GameEngine
): CardId {
  if (cards.length === 0) return 'gadget_gate_x2';
  if (strategy === 'random_blind') {
    return cards[rng.int(0, cards.length - 1)].id;
  }

  // pro_machine: build a multi-gate + bumper/turbo perpetual-motion loop, then scale damage/crit/airstrike/cap
  const gateCount = engine.gadgets.filter(
    (g) => g.kind === 'gate_x2' || g.kind === 'gate_x3' || g.kind === 'prism'
  ).length;
  const bumperCount = engine.gadgets.filter((g) => g.kind === 'bumper').length;
  const turboCount = engine.gadgets.filter((g) => g.kind === 'turbo').length;

  const scoreCard = (c: DraftCard): number => {
    // Early waves (1-5): prioritize multi-stage gate chain + at least 1 bumper/turbo kinetic loop
    if (wave <= 5) {
      if (c.id === 'gadget_gate_x3') return 112;
      if ((c.id === 'gadget_bumper' || c.id === 'gadget_turbo') && bumperCount + turboCount === 0) return 108;
      if (c.id === 'gadget_gate_x2' && gateCount < 4) return 104;
      if (c.id === 'gadget_prism' && gateCount < 4) return 96;
      if (c.id === 'gadget_bumper' && bumperCount < 2) return 94;
      if (c.id === 'gadget_turbo' && turboCount < 2) return 92;
      if (c.id === 'passive_damage_up') return 91;
      if (c.id === 'passive_combo_airstrike') return 95;
      if (c.id === 'passive_add_balls') return 88;
      if (c.id === 'passive_crit_double') return 86;
      if (c.id === 'passive_gate_cap_up') return 85;
      if (c.id === 'gadget_bomb') return 82;
    }

    switch (c.id) {
      case 'passive_combo_airstrike':
        return 108;
      case 'passive_damage_up':
        return 104;
      case 'passive_crit_double':
        return 98;
      case 'passive_pierce_laser':
        return 96;
      case 'passive_gate_cap_up':
        return 94;
      case 'gadget_gate_x3':
        return gateCount < 6 ? 100 : 72;
      case 'passive_add_balls':
        return 92;
      case 'gadget_bomb':
        return 86;
      case 'gadget_gate_x2':
        return gateCount < 5 ? 84 : 60;
      case 'gadget_turbo':
        return turboCount < 2 ? 82 : 58;
      case 'gadget_bumper':
        return bumperCount < 2 ? 80 : 56;
      case 'gadget_prism':
        return gateCount < 5 ? 78 : 54;
      case 'gadget_magnet':
        return 74;
      case 'passive_fever_boost':
        return 66;
    }
  };

  let best = cards[0];
  let bestScore = -1;
  for (const c of cards) {
    const s = scoreCard(c);
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return best.id;
}

function arrangeGadgetsForStrategy(engine: GameEngine, strategy: StrategyName, rng: SeededRNG): void {
  if (strategy === 'random_blind') {
    // Blind/sloppy player never aligns gates along shot lines and occasionally bumps them aside
    if (engine.wave >= 2 && engine.gadgets.length > 0 && rng.chance(0.45)) {
      const g = engine.gadgets[engine.gadgets.length - 1];
      engine.moveGadget(g.id, rng.chance(0.5) ? 72 : 378, rng.range(360, 540));
    }
    return;
  }

  // pro_machine: align a tight multi-stage gate funnel directly along the ray from launcher -> worst brick,
  // with bumpers/turbos tucked within 85px beside the gate stack for continuous kinetic recharge!
  const lx = engine.launcherX;
  const ly = LAUNCHER_Y;
  const gates = engine.gadgets.filter((g) => g.kind === 'gate_x3' || g.kind === 'gate_x2');
  const prisms = engine.gadgets.filter((g) => g.kind === 'prism');
  const turbos = engine.gadgets.filter((g) => g.kind === 'turbo');
  const bumpers = engine.gadgets.filter((g) => g.kind === 'bumper');
  const bombs = engine.gadgets.filter((g) => g.kind === 'bomb');
  const magnets = engine.gadgets.filter((g) => g.kind === 'magnet');

  let threatX = 225;
  let threatY = 220;
  if (engine.bricks.length > 0) {
    const worst = engine.bricks.reduce((a, b) =>
      b.row > a.row || (b.row === a.row && b.hp > a.hp) ? b : a
    );
    threatX = worst.x + worst.w * 0.5;
    threatY = worst.targetY + worst.h * 0.5;
  }

  const clampX = (x: number) => Math.max(GADGET_MIN_X, Math.min(GADGET_MAX_X, x));
  const clampY = (y: number) => Math.max(GADGET_MIN_Y, Math.min(GADGET_MAX_Y, y));

  // Helper: point along the exact aiming ray (lx, ly) -> (threatX, threatY) at given Y
  const rayXAtY = (y: number): number => {
    const dy = threatY - ly;
    if (Math.abs(dy) < 1) return lx;
    const t = Math.max(0.08, Math.min(0.95, (y - ly) / dy));
    return clampX(lx + (threatX - lx) * t);
  };

  // Stack up to 3 primary gates right along the shot ray so every launched ball cascades ×2 -> ×3 -> ×2!
  const orderedGates = [...gates].sort(
    (a, b) => (b.kind === 'gate_x3' ? 1 : 0) - (a.kind === 'gate_x3' ? 1 : 0)
  );
  const gateYs = [542, 488, 434, 488, 434, 382];
  orderedGates.forEach((g, idx) => {
    const gy = clampY(gateYs[idx % gateYs.length]);
    const lateral = idx < 3 ? 0 : idx % 2 === 1 ? -68 : 68;
    const gx = clampX(rayXAtY(gy) + lateral);
    engine.moveGadget(g.id, gx, gy);
    while (Math.abs(g.angle) > 0.05) {
      engine.rotateGadget(g.id);
    }
  });

  // Place prisms right at the top of the funnel to fan balls across the threat row
  prisms.forEach((g, idx) => {
    const py = clampY(408 - idx * 36);
    const px = clampX(rayXAtY(py) + (idx === 0 ? 0 : idx % 2 === 1 ? -48 : 48));
    engine.moveGadget(g.id, px, py);
  });

  // Tuck turbos right next to lower gates (<= 85px) to keep balls looping up + kinetically recharging gates!
  turbos.forEach((g, idx) => {
    const anchor = orderedGates[idx % Math.max(1, orderedGates.length)];
    const ty = clampY(anchor ? anchor.y + 8 : 532);
    const tx = clampX((anchor ? anchor.x : lx) + (idx % 2 === 0 ? -74 : 74));
    engine.moveGadget(g.id, tx, ty);
    while (Math.abs(g.angle) > 0.05) {
      engine.rotateGadget(g.id);
    }
  });

  // Tuck bumpers within 80px flanking the gate stack to rebound balls back through gates & recharge!
  bumpers.forEach((g, idx) => {
    const anchor = orderedGates[idx % Math.max(1, orderedGates.length)];
    const by = clampY(anchor ? anchor.y - 26 : 458);
    const bx = clampX((anchor ? anchor.x : threatX) + (idx % 2 === 0 ? 72 : -72));
    engine.moveGadget(g.id, bx, by);
  });

  // Position bombs close to the threatening brick zone for heavy AoE burst
  bombs.forEach((g, idx) => {
    const by = clampY(Math.min(threatY + 54, 460));
    const bx = clampX(threatX + (idx === 0 ? 0 : idx % 2 === 1 ? -64 : 64));
    engine.moveGadget(g.id, bx, by);
  });

  // Position magnets near bottom center to catch falling balls & grant shield bounces
  magnets.forEach((g, idx) => {
    const mx = clampX(225 + (idx === 0 ? 0 : idx % 2 === 1 ? -76 : 76));
    const my = clampY(544);
    engine.moveGadget(g.id, mx, my);
  });
}

function chooseAimAngle(engine: GameEngine, strategy: StrategyName, rng: SeededRNG): number {
  const lx = engine.launcherX;
  const ly = LAUNCHER_Y;

  if (strategy === 'random_blind') {
    // Blind random player shoots wildly across side angles / corners without tracking gates or threats
    const angle = rng.range(-Math.PI + 0.24, -0.24);
    return angle;
  }

  // pro_machine: if any brick is within 2 rows of danger line, aim cleanly through primary gate toward it (or straight at it)
  let worstBrick = engine.bricks[0];
  for (let i = 1; i < engine.bricks.length; i++) {
    const b = engine.bricks[i];
    if (b.row > worstBrick.row || (b.row === worstBrick.row && b.hp > worstBrick.hp)) {
      worstBrick = b;
    }
  }

  const gates = engine.gadgets.filter((g) => g.kind === 'gate_x3' || g.kind === 'gate_x2');
  if (worstBrick && DANGER_BREACH_ROW - worstBrick.row <= 2 && gates.length === 0) {
    const dx = worstBrick.x + worstBrick.w * 0.5 - lx;
    const dy = worstBrick.y + worstBrick.h * 0.5 - ly;
    return Math.max(-Math.PI + 0.18, Math.min(-0.18, Math.atan2(dy, dx)));
  }

  // Aim straight through the lowest aligned gate (which sits right on the line to worstBrick!)
  if (gates.length > 0) {
    const primaryGate = gates.reduce((best, g) => (g.y > best.y ? g : best));
    const dx = primaryGate.x - lx;
    const dy = primaryGate.y - ly;
    const ang = Math.atan2(dy, dx);
    if (ang <= -0.2 && ang >= -Math.PI + 0.2) {
      return ang;
    }
  }

  if (worstBrick) {
    const dx = worstBrick.x + worstBrick.w * 0.5 - lx;
    const dy = worstBrick.y + worstBrick.h * 0.5 - ly;
    return Math.max(-Math.PI + 0.2, Math.min(-0.2, Math.atan2(dy, dx)));
  }

  return -Math.PI / 2;
}

function simulateRun(strategy: StrategyName, seedIndex: number, maxWaves = 28): RunResult {
  const seed = `SIM-${strategy.toUpperCase()}-${seedIndex}`;
  const rng = new SeededRNG(`AI-${seed}`);
  const engine = new GameEngine(ZERO_UPGRADES, { mode: 'standard', seed, startImmediately: true });
  engine.setSpeedMult(1);

  let totalSimSec = 0;
  let first100BallsWave: number | null = null;
  let first100BallsSimSec: number | null = null;
  let wave1BricksBroken = 0;
  let feverWaves = 0;
  let currentWaveFevered = false;

  const dt = 1 / 60;

  while (engine.phase !== 'gameover' && engine.wave <= maxWaves) {
    if (engine.phase === 'aiming') {
      arrangeGadgetsForStrategy(engine, strategy, rng);
      const angle = chooseAimAngle(engine, strategy, rng);
      currentWaveFevered = false;
      engine.fire(angle);

      let waveElapsed = 0;
      while ((engine.phase as string) === 'firing') {
        const events = engine.step(dt);
        totalSimSec += dt;
        waveElapsed += dt;

        if (engine.wave === 1) {
          for (const ev of events) {
            if (ev.type === 'brick_break' || ev.type === 'vault_break') {
              wave1BricksBroken++;
            }
          }
        }

        if (engine.feverActive && !currentWaveFevered) {
          currentWaveFevered = true;
          feverWaves++;
        }

        if (first100BallsWave === null && engine.balls.length >= 100) {
          first100BallsWave = engine.wave;
          first100BallsSimSec = totalSimSec;
        }

        if (waveElapsed > 13 && engine.balls.length <= 3 && engine.queuedBalls === 0) {
          engine.recallBalls();
          break;
        }
        if (waveElapsed > 26) {
          engine.recallBalls();
          break;
        }
      }
    } else if (engine.phase === 'draft') {
      const cardId = chooseCard(engine.draftCards, strategy, engine.wave, rng, engine);
      engine.pickDraftCard(cardId);
      totalSimSec += 2.0;
    } else {
      break;
    }
  }

  return {
    strategy,
    seed,
    failed: engine.phase === 'gameover',
    finalWave: engine.wave,
    score: Math.round(engine.score),
    runCash: Math.round(engine.runCash),
    peakBalls: engine.peakBalls,
    first100BallsWave,
    first100BallsSimSec,
    wave1BricksBroken,
    feverWaves,
    totalSimSec
  };
}

function benchmark300Balls(): { avgMs: number; maxMs: number; frames: number; activeBalls: number } {
  const engine = new GameEngine(
    { startBalls: 8, baseDamage: 1, splitCap: 8, startGadget: 3 },
    { mode: 'standard', seed: 'BENCH-300', startImmediately: true }
  );
  engine.fire(-Math.PI / 2);
  engine.spawnDebugBalls(300);

  for (let i = 0; i < 10; i++) engine.step(1 / 60);

  const frames = 180;
  let totalMs = 0;
  let maxMs = 0;
  let sampledBalls = 0;
  for (let i = 0; i < frames; i++) {
    if (engine.balls.length < 295 && engine.phase === 'firing') {
      engine.spawnDebugBalls(300 - engine.balls.length);
    }
    sampledBalls = Math.max(sampledBalls, engine.balls.length);
    const t0 = performance.now();
    engine.step(1 / 60);
    const elapsed = performance.now() - t0;
    totalMs += elapsed;
    if (elapsed > maxMs) maxMs = elapsed;
  }
  return {
    avgMs: totalMs / frames,
    maxMs,
    frames,
    activeBalls: sampledBalls
  };
}

function avg(nums: number[]): number {
  return nums.length === 0 ? 0 : nums.reduce((a, b) => a + b, 0) / nums.length;
}

function main(): void {
  const strategies: StrategyName[] = ['random_blind', 'pro_machine'];
  const runsPerStrategy = 30; // 60 total runs!

  console.log('=== 《弹球印钞机：倍率弹珠台》 Dual-Strategy Monte Carlo Simulation (60 runs) ===\n');

  for (const strat of strategies) {
    const results: RunResult[] = [];
    for (let i = 0; i < runsPerStrategy; i++) {
      results.push(simulateRun(strat, i + 1, 28));
    }

    const waves = results.map((r) => r.finalWave);
    const minW = Math.min(...waves);
    const maxW = Math.max(...waves);
    const failedCount = results.filter((r) => r.failed).length;
    const failedWave4to8 = results.filter((r) => r.failed && r.finalWave >= 4 && r.finalWave <= 8).length;
    const reached12Plus = results.filter((r) => r.finalWave >= 12).length;
    const hit100 = results.filter((r) => r.first100BallsWave !== null);
    const pct100 = ((hit100.length / results.length) * 100).toFixed(0);
    const passWave2Pct = ((results.filter((r) => r.finalWave >= 3).length / results.length) * 100).toFixed(0);

    console.log(`[Strategy: ${strat}] (${results.length} runs)`);
    console.log(
      `  Wave 1-2 Survival: ${passWave2Pct}% | Avg Wave 1 Bricks Broken: ${avg(results.map((r) => r.wave1BricksBroken)).toFixed(1)}`
    );
    console.log(
      `  Final Wave: avg ${avg(waves).toFixed(1)} (min ${minW}, max ${maxW}) | Total GameOvers: ${failedCount}/${results.length}`
    );
    console.log(
      `  Fail in Wave 4-8: ${failedWave4to8}/${results.length} (${((failedWave4to8 / results.length) * 100).toFixed(1)}%) | Reached Wave 12+: ${reached12Plus}/${results.length} (${((reached12Plus / results.length) * 100).toFixed(1)}%)`
    );
    console.log(
      `  Peak Balls: avg ${avg(results.map((r) => r.peakBalls)).toFixed(0)} (max ${Math.max(...results.map((r) => r.peakBalls))}) | 100+ Ball Burst Rate: ${pct100}%`
    );
    console.log(
      `  FEVER Waves/Run: avg ${avg(results.map((r) => r.feverWaves)).toFixed(1)} | Avg Score: ${avg(results.map((r) => r.score)).toFixed(0)} | Avg Cash: $${avg(results.map((r) => r.runCash)).toFixed(0)}\n`
    );
  }

  const bench = benchmark300Balls();
  console.log('=== 300-Ball Physics Stress Benchmark (180 frames @ 60Hz) ===');
  console.log(`  Peak Active Balls: ${bench.activeBalls}`);
  console.log(`  Avg Physics Step: ${bench.avgMs.toFixed(2)} ms / frame (budget: 16.67 ms for 60fps)`);
  console.log(`  Max Physics Step: ${bench.maxMs.toFixed(2)} ms / frame`);
  console.log(`  Status: ${bench.avgMs < 8.0 ? 'PASS (60fps solid headroom)' : 'NEEDS OPTIMIZATION'}`);
}

main();
