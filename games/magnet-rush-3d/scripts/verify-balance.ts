import { MagnetRushSim, MIN_BEAM_CHARGE } from '../src/sim';
import type { GateRuntime, InputState } from '../src/types';

type Strategy = 'idle' | 'blind_negative' | 'spread_only' | 'smart_tactical';

interface SimSummary {
  level: number;
  strategy: Strategy;
  outcome: string;
  failReason: string;
  finalSquad: number;
  peakSquad: number;
  beamsFired: number;
  dualGatesHit: number;
  bossShieldLeft: number;
  bossHpLeft: number;
  score: number;
  seconds: number;
}

function getNextGateRow(sim: MagnetRushSim): GateRuntime[] {
  let minZ = Infinity;
  let rowId = -1;
  for (const g of sim.gates) {
    if (!g.triggered && g.z >= sim.playerZ - 0.5 && g.z < minZ) {
      minZ = g.z;
      rowId = g.rowId;
    }
  }
  if (rowId === -1) return [];
  return sim.gates.filter((g) => g.rowId === rowId && !g.triggered);
}

function decideInput(sim: MagnetRushSim, strategy: Strategy): InputState {
  if (strategy === 'idle') {
    return { targetX: 0, holdingSpread: false };
  }

  if (strategy === 'spread_only') {
    return { targetX: 0, holdingSpread: true };
  }

  const nextRow = getNextGateRow(sim);
  if (strategy === 'blind_negative') {
    const neg = nextRow.find((g) => !g.positive);
    if (neg && neg.z - sim.playerZ < 24) {
      return { targetX: neg.x, holdingSpread: false };
    }
    return { targetX: 0, holdingSpread: false };
  }

  // Smart tactical player:
  // 1) Dual positive row ahead -> hold Spread at x=0 to smash BOTH gates & charge magnet!
  // 2) Mixed positive/negative row ahead -> release to Core and steer into the safe positive lane!
  // 3) Shield wall or Boss ahead with magnetCharge ready -> aim at target & release to fire Railgun Beam!
  // 4) In Boss arena -> alternate holding Spread (~1.2s to ~70-90% charge) and releasing Railgun Beams while dodging enemy orbs!
  if (sim.boss.engaged) {
    // Dodge incoming boss orb if close
    let dodgeX = 0;
    const incoming = sim.enemyShots.find(
      (s) => s.alive && s.z > sim.playerZ && s.z - sim.playerZ < 14
    );
    if (incoming) {
      dodgeX = incoming.x >= 0 ? -2.3 : 2.3;
    }

    // Cycle: charge up to >= 0.72 (or >= 0.55 if boss shield still up and boss getting close), then release 1 frame to blast Railgun!
    const releaseThreshold = sim.boss.shield > 0 ? 0.68 : 0.78;
    const shouldRelease = sim.holdingSpread && sim.magnetCharge >= releaseThreshold && sim.beamCooldown <= 0;
    return {
      targetX: dodgeX,
      holdingSpread: !shouldRelease,
    };
  }

  // Check if an obstacle (shield wall / elite / barrel) is directly ahead and we can blast it
  const nearObs = sim.obstacles.find(
    (o) => !o.destroyed && o.z > sim.playerZ + 4 && o.z - sim.playerZ < 26
  );

  if (nextRow.length === 2) {
    const dist = nextRow[0].z - sim.playerZ;
    const bothPos = nextRow[0].positive && nextRow[1].positive;
    if (bothPos && dist < 24) {
      // Spread at center to eat BOTH gates!
      return { targetX: 0, holdingSpread: true };
    }
    if (!bothPos && dist < 22) {
      // Must collapse to Core and steer to positive lane! (Bonus: releasing fires Railgun if charged!)
      const pos = nextRow.find((g) => g.positive) ?? nextRow[0];
      return { targetX: pos.x, holdingSpread: false };
    }
  }

  // Between gate rows: charge spread, and fire Railgun into upcoming Shield Wall / Elite
  if (nearObs) {
    if (sim.holdingSpread && sim.magnetCharge >= Math.max(MIN_BEAM_CHARGE + 0.16, 0.45) && sim.beamCooldown <= 0) {
      return { targetX: nearObs.x, holdingSpread: false };
    }
    // If obstacle is very close and still alive, dodge around it in Core mode
    if (nearObs.z - sim.playerZ < 9) {
      const safeX = nearObs.x >= 0 ? -3.1 : 3.1;
      return { targetX: safeX, holdingSpread: false };
    }
    return { targetX: nearObs.x, holdingSpread: true };
  }

  // Default cruising: build charge in spread
  return { targetX: 0, holdingSpread: sim.magnetCharge < 0.85 };
}

function runSim(level: number, strategy: Strategy): SimSummary {
  const sim = new MagnetRushSim(level);
  sim.loadLevel(level, 'playing');

  const dt = 1 / 60;
  const maxSteps = 60 * 50; // 50s safety cap
  for (let i = 0; i < maxSteps && sim.mode === 'playing'; i++) {
    const input = decideInput(sim, strategy);
    sim.step(dt, input);
    sim.drainEvents();
  }

  return {
    level,
    strategy,
    outcome: sim.mode,
    failReason: sim.metrics.failReason,
    finalSquad: sim.squadCount,
    peakSquad: sim.metrics.peakSquad,
    beamsFired: sim.metrics.beamsFired,
    dualGatesHit: sim.metrics.dualGatesHit,
    bossShieldLeft: Math.ceil(sim.boss.shield),
    bossHpLeft: Math.ceil(sim.boss.hp),
    score: sim.metrics.score,
    seconds: Number(sim.elapsed.toFixed(1)),
  };
}

let allPassed = true;
console.log('=== Magnet Rush 3D — 10-Level Numerical Balance Verification ===\n');

for (let lvl = 1; lvl <= 10; lvl++) {
  const idle = runSim(lvl, 'idle');
  const blindNeg = runSim(lvl, 'blind_negative');
  const spreadOnly = runSim(lvl, 'spread_only');
  const smart = runSim(lvl, 'smart_tactical');

  const okIdle = idle.outcome === 'defeat';
  const okBlind = blindNeg.outcome === 'defeat';
  const okSpread = lvl === 1 ? true : spreadOnly.outcome === 'defeat';
  const okSmart = smart.outcome === 'victory' && smart.beamsFired >= 2 && smart.dualGatesHit >= 1;

  if (!okIdle || !okBlind || !okSpread || !okSmart) {
    allPassed = false;
  }

  console.log(
    `L${String(lvl).padStart(2, '0')} | ` +
      `Idle:${idle.outcome}(${idle.failReason || '-'}) | ` +
      `BlindNeg:${blindNeg.outcome}(${blindNeg.failReason || '-'}) | ` +
      `SpreadOnly:${spreadOnly.outcome}(sh:${spreadOnly.bossShieldLeft},hp:${spreadOnly.bossHpLeft}) | ` +
      `Smart:${smart.outcome} [squad=${smart.finalSquad}/${smart.peakSquad}, dual=${smart.dualGatesHit}, beams=${smart.beamsFired}, ${smart.seconds}s]` +
      (okIdle && okBlind && okSpread && okSmart ? '  PASS' : '  FAIL!')
  );
}

if (!allPassed) {
  console.error('\nBalance check FAILED — tuning required.');
  process.exit(1);
}
console.log('\nALL 10 LEVELS PASSED BALANCE VERIFICATION!');
