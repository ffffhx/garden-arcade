import { register } from 'tsx/esm/api';

register();

const { CAMPAIGN_LEVELS, generateDailyLevel } = await import('../src/levels/levels.ts');
const {
  verifyPuzzleSpec,
  simulateRandomBot,
  simulateGreedyBot,
} = await import('../src/engine/puzzleCore.ts');

function pad(str, width) {
  const s = String(str);
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

const TRIALS = 200;
let passed = 0;
const failures = [];

console.log('\n=== 《拆弹拧螺丝》(Bolt Pop!) 益智核心数学校验 (L1~L15, 0 道具) ===');
console.log(
  `${pad('LVL', 5)} ${pad('Screws', 7)} ${pad('Occ', 5)} ${pad('Bomb', 5)} ${pad('Ice', 4)} ${pad('Wire', 5)} ${pad('Steps', 6)} ${pad('RandWin', 9)} ${pad('GreedyWin', 10)} ${pad('GreedyFail(D/B/X)', 18)} Status`
);
console.log('-'.repeat(98));

for (const level of CAMPAIGN_LEVELS) {
  const res = verifyPuzzleSpec(level);
  const randBot = simulateRandomBot(level, TRIALS);
  const greedyBot = simulateGreedyBot(level, TRIALS);

  const randPct = randBot.winRate * 100;
  const greedyPct = greedyBot.winRate * 100;

  let gateOk = res.valid && res.solvable;
  const gateNotes = [];

  if (!res.valid || !res.solvable) {
    gateNotes.push(`Unsolvable/Invalid: ${res.errors.join('; ')}`);
  }

  // Requirement: L3~L15 random & greedy bot win rate <= 15%; L5~L15 near 0% (<= 5%)
  if (level.id >= 3) {
    if (randPct > 15) {
      gateOk = false;
      gateNotes.push(`RandWin ${randPct.toFixed(1)}% > 15%`);
    }
    if (greedyPct > 15) {
      gateOk = false;
      gateNotes.push(`GreedyWin ${greedyPct.toFixed(1)}% > 15%`);
    }
  }
  if (level.id >= 5) {
    if (randPct > 5) {
      gateOk = false;
      gateNotes.push(`RandWin ${randPct.toFixed(1)}% > 5% (L5+ near 0% gate)`);
    }
    if (greedyPct > 5) {
      gateOk = false;
      gateNotes.push(`GreedyWin ${greedyPct.toFixed(1)}% > 5% (L5+ near 0% gate)`);
    }
  }

  if (gateOk) passed += 1;
  else failures.push(`L${level.id} (${level.name}): ${gateNotes.join(' | ')}`);

  const failBreakdown = `${greedyBot.dockFullLosses}/${greedyBot.bombLosses}/${greedyBot.deadlockLosses}`;

  console.log(
    `${pad(`L${level.id}`, 5)} ${pad(level.screws.length, 7)} ${pad(res.initialOccludedCount, 5)} ${pad(res.bombCount, 5)} ${pad(res.frozenCount, 4)} ${pad(res.wirePairCount, 5)} ${pad(res.solutionSteps, 6)} ${pad(`${randPct.toFixed(1)}%`, 9)} ${pad(`${greedyPct.toFixed(1)}%`, 10)} ${pad(failBreakdown, 18)} ${gateOk ? 'PASS' : 'FAIL'}`
  );

  if (!gateOk) {
    for (const note of gateNotes) {
      console.error(`   -> ${note}`);
    }
  }
}

// Sanity check daily generator too
let dailyOk = 0;
for (let r = 1; r <= 5; r++) {
  const daily = generateDailyLevel('2026-12-14', r);
  const res = verifyPuzzleSpec(daily);
  if (res.valid && res.solvable) dailyOk += 1;
  else failures.push(`Daily #${r}: ${res.errors.join('; ')}`);
}
console.log(`\nDaily Challenge Sanity Check: ${dailyOk}/5 PASS`);
console.log(`Campaign Summary: ${passed}/15 PASS (${TRIALS} trials/bot/level)\n`);

if (failures.length > 0 || passed !== 15 || dailyOk !== 5) {
  console.error('PUZZLE VERIFICATION FAILED:');
  for (const f of failures) console.error(' -', f);
  process.exit(1);
}

console.log('ALL 15/15 CAMPAIGN PUZZLES VERIFIED: 100% SOLVABLE & MINDLESS-PROOF!\n');
