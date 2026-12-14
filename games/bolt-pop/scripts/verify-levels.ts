import { CAMPAIGN_LEVELS, generateDailyLevel } from '../src/levels/levels';
import { simulateGreedyBot, simulateRandomBot, verifyPuzzleSpec } from '../src/engine/puzzleCore';

function main(): void {
  let okCount = 0;
  for (const level of CAMPAIGN_LEVELS) {
    const res = verifyPuzzleSpec(level);
    const rand = simulateRandomBot(level, 100);
    const greedy = simulateGreedyBot(level, 100);
    if (!res.valid || !res.solvable) {
      throw new Error(`Level ${level.id} failed: ${res.errors.join('; ')}`);
    }
    okCount += 1;
    console.log(
      `L${level.id}: steps=${res.solutionSteps} randWin=${(rand.winRate * 100).toFixed(1)}% greedyWin=${(greedy.winRate * 100).toFixed(1)}%`
    );
  }
  for (let r = 1; r <= 3; r++) {
    const daily = generateDailyLevel('2026-12-14', r);
    const res = verifyPuzzleSpec(daily);
    if (!res.valid || !res.solvable) {
      throw new Error(`Daily #${r} failed: ${res.errors.join('; ')}`);
    }
  }
  console.log(`Verified ${okCount}/15 campaign levels + 3 daily levels.`);
}

main();
