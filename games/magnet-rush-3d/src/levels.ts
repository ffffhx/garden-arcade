import type { BossSpec, GateOp, GateSpec, LevelConfig, LevelTheme, ObstacleSpec } from './types';

export const TRACK_WIDTH = 10;
export const TRACK_HALF_WIDTH = TRACK_WIDTH / 2; // 5.0
export const LANE_LEFT_X = -2.65;
export const LANE_RIGHT_X = 2.65;
export const GATE_WIDTH = 3.85;

interface RowBlueprint {
  zOffset: number;
  left: { op: GateOp; value: number };
  right: { op: GateOp; value: number };
}

interface ObstacleBlueprint {
  zOffset: number;
  kind: 'barrel' | 'shieldWall' | 'eliteSquad';
  x: number;
  width: number;
  hp: number;
  shield: number;
  rewardSquad: number;
  damageOnCollide: number;
}

const THEMES: LevelTheme[] = [
  {
    zoneName: '霓虹跨海大桥',
    skyTop: 0x060b1d,
    fogColor: 0x0a132c,
    gridColor: 0x18e0ff,
    railColor: 0x00f0ff,
    ambientColor: 0x4b74ff,
  },
  {
    zoneName: '磁浮高架枢纽',
    skyTop: 0x100821,
    fogColor: 0x180e34,
    gridColor: 0xc84dff,
    railColor: 0xff46c8,
    ambientColor: 0x7c4dff,
  },
  {
    zoneName: '深蓝光脉干道',
    skyTop: 0x04131e,
    fogColor: 0x082032,
    gridColor: 0x00ffa3,
    railColor: 0x18e0ff,
    ambientColor: 0x26b7a6,
  },
  {
    zoneName: '熔核工业长桥',
    skyTop: 0x1a0910,
    fogColor: 0x261018,
    gridColor: 0xff6b3d,
    railColor: 0xffa826,
    ambientColor: 0xe65c3b,
  },
  {
    zoneName: '量子超导隧桥',
    skyTop: 0x080d24,
    fogColor: 0x10183a,
    gridColor: 0x56a8ff,
    railColor: 0x38f9d7,
    ambientColor: 0x4580ff,
  },
];

const BOSS_NAMES: Array<{ name: string; title: string; primary: number; accent: number }> = [
  { name: '铁穹哨兵 MK-I', title: '护盾巡逻机甲', primary: 0xff3d6b, accent: 0x00f0ff },
  { name: '双核裂变者', title: '重盾突击机甲', primary: 0xff5e36, accent: 0xffe600 },
  { name: '磁暴粉碎者', title: '脉冲装甲巨兽', primary: 0xd936ff, accent: 0x36fff0 },
  { name: '霜锋泰坦', title: '低温壁垒机甲', primary: 0x29b6f6, accent: 0xff2e93 },
  { name: '绯红裁决者', title: '重装火炮母舰', primary: 0xff1e56, accent: 0xffac41 },
  { name: '虚空拦截舰', title: '相位护盾领主', primary: 0x9c4dff, accent: 0x00ffaa },
  { name: '熔岩攻城炮', title: '高能壁垒巨像', primary: 0xff6d00, accent: 0x00e5ff },
  { name: '天穹镇压者', title: '电磁矩阵统帅', primary: 0x00e5ff, accent: 0xff2a6d },
  { name: '黑曜毁灭者', title: '超载护盾霸主', primary: 0xffd600, accent: 0xff1744 },
  { name: '终焉磁皇 OMEGA', title: '全阵终极机甲', primary: 0xff0055, accent: 0x00ffff },
];

function formatGateLabel(op: GateOp, value: number): string {
  switch (op) {
    case 'add':
      return `+${value}`;
    case 'mul':
      return `×${value}`;
    case 'sub':
      return `-${value}`;
    case 'div':
      return `÷${value}`;
    case 'rapid':
      return `连射+${value}`;
  }
}

function isPositiveOp(op: GateOp): boolean {
  return op === 'add' || op === 'mul' || op === 'rapid';
}

function buildGatePair(
  level: number,
  rowId: number,
  z: number,
  left: { op: GateOp; value: number },
  right: { op: GateOp; value: number }
): GateSpec[] {
  return [
    {
      id: `L${level}-G${rowId}-L`,
      lane: 'left',
      x: LANE_LEFT_X,
      width: GATE_WIDTH,
      z,
      op: left.op,
      value: left.value,
      positive: isPositiveOp(left.op),
      label: formatGateLabel(left.op, left.value),
      rowId,
    },
    {
      id: `L${level}-G${rowId}-R`,
      lane: 'right',
      x: LANE_RIGHT_X,
      width: GATE_WIDTH,
      z,
      op: right.op,
      value: right.value,
      positive: isPositiveOp(right.op),
      label: formatGateLabel(right.op, right.value),
      rowId,
    },
  ];
}

export function createLevelConfig(levelInput: number): LevelConfig {
  const level = Math.max(1, Math.min(10, Math.floor(levelInput)));
  const idx = level - 1;
  const theme = THEMES[idx % THEMES.length];
  const bossMeta = BOSS_NAMES[idx];

  // Track length and speed scale smoothly from L1 to L10
  const length = 225 + idx * 14; // 225m -> 351m
  const runSpeed = 18.2 + idx * 0.72; // 18.2 -> 24.68 m/s
  const startSquad = 10 + Math.floor(idx * 0.6); // 10 -> 15

  const rows: RowBlueprint[] = [];
  const obsBlueprints: ObstacleBlueprint[] = [];

  // Hand-tuned tactical cadence across 6-8 gate rows + intermixed barrels, shield walls, elite squads.
  // Pattern:
  //   Row 0: Dual Positive (teaches & rewards HOLD SPREAD right away!)
  //   Obs 1: Explosive barrels or shield wall
  //   Row 1: Positive vs Negative split (teaches RELEASE CORE + DODGE!)
  //   Obs 2: Shield wall or Elite squad (rewards releasing Railgun!)
  //   Row 2: Dual Positive with multiplier / rapid boost (big spread payoff!)
  //   Obs 3: Barrels + Elite squad
  //   Row 3: Negative vs Positive split (opposite side!)
  //   Row 4: High-risk Dual Positive OR Rapid + Add
  //   Obs 4: Heavy Shield Wall guarding pre-boss approach
  //   Row 5: Final Pre-Boss tactical split (×2 vs ÷2 or heavy sub)
  //   (L4+ adds an extra mid-course hazard & gate row)

  const addScale = 1 + idx * 0.28;
  const negScale = 1 + idx * 0.36;
  const hpScale = Math.pow(1.24, idx);

  const zStart = 32;
  const bossZ = length;
  const usableSpan = bossZ - 64 - zStart;
  const rowCount = level >= 5 ? 7 : 6;
  const rowGap = usableSpan / (rowCount - 1);

  for (let r = 0; r < rowCount; r++) {
    const z = Math.round(zStart + r * rowGap);
    const flip = (level + r) % 2 === 1;

    if (r === 0) {
      // Opening Dual Positive gate: immediate joy of Hold-to-Spread!
      const v1 = Math.round((8 + idx * 1.4));
      const v2 = Math.round((10 + idx * 1.6));
      rows.push({
        zOffset: z,
        left: { op: 'add', value: flip ? v2 : v1 },
        right: { op: 'add', value: flip ? v1 : v2 },
      });
    } else if (r === 1) {
      // Tactical Split: Positive vs Red Negative (punishes blind spread!)
      const good = { op: 'add' as GateOp, value: Math.round(14 * addScale) };
      const bad = { op: 'sub' as GateOp, value: Math.round(16 * negScale) };
      rows.push({
        zOffset: z,
        left: flip ? bad : good,
        right: flip ? good : bad,
      });
    } else if (r === 2) {
      // High-value Dual Positive: +Add + ×2 OR Rapid + Add
      const gA = { op: 'add' as GateOp, value: Math.round(11 * addScale) };
      const gB = level >= 2 ? { op: 'rapid' as GateOp, value: 1 } : { op: 'mul' as GateOp, value: 2 };
      rows.push({
        zOffset: z,
        left: flip ? gB : gA,
        right: flip ? gA : gB,
      });
    } else if (r === 3) {
      // Dangerous Split: ÷2 vs ×2 or heavy sub vs rapid
      const bad: { op: GateOp; value: number } =
        level >= 3 ? { op: 'div', value: 2 } : { op: 'sub', value: Math.round(22 * negScale) };
      const good: { op: GateOp; value: number } =
        level >= 2 ? { op: 'mul', value: 2 } : { op: 'add', value: Math.round(18 * addScale) };
      rows.push({
        zOffset: z,
        left: flip ? good : bad,
        right: flip ? bad : good,
      });
    } else if (r === 4) {
      // Mid-late Dual Positive reward (Hold Spread!)
      const gA = { op: 'add' as GateOp, value: Math.round(14 * addScale) };
      const gB =
        r === rowCount - 1
          ? { op: 'rapid' as GateOp, value: 1 }
          : { op: 'add' as GateOp, value: Math.round(12 * addScale) };
      rows.push({
        zOffset: z,
        left: flip ? gB : gA,
        right: flip ? gA : gB,
      });
    } else if (r === 5 && rowCount === 7) {
      // Extra split for L5+
      const bad = { op: 'div' as GateOp, value: 2 };
      const good = { op: 'rapid' as GateOp, value: 1 };
      rows.push({
        zOffset: z,
        left: flip ? bad : good,
        right: flip ? good : bad,
      });
    } else {
      // Final pre-boss decisive gate: Safe High Gain vs Lethal Red Trap
      const good: { op: GateOp; value: number } =
        level >= 4 ? { op: 'mul', value: 2 } : { op: 'add', value: Math.round(22 * addScale) };
      const bad: { op: GateOp; value: number } =
        level >= 2 ? { op: 'div', value: 2 } : { op: 'sub', value: Math.round(26 * negScale) };
      rows.push({
        zOffset: z,
        left: flip ? bad : good,
        right: flip ? good : bad,
      });
    }

    // Place hazards between gate rows
    if (r < rowCount - 1) {
      const midZ = Math.round(z + rowGap * 0.52);
      if (r === 0) {
        // Destructible explosive barrels on both sides (shoot or railgun to pop for bonus squad!)
        obsBlueprints.push({
          zOffset: midZ,
          kind: 'barrel',
          x: flip ? -2.2 : 2.2,
          width: 1.5,
          hp: Math.round(32 * hpScale),
          shield: 0,
          rewardSquad: 4 + Math.floor(idx * 0.5),
          damageOnCollide: 8 + idx * 2,
        });
      } else if (r === 1) {
        // Shield Wall blocking center/lane: cracks fast with Railgun Overcharge!
        obsBlueprints.push({
          zOffset: midZ,
          kind: 'shieldWall',
          x: flip ? 2.1 : -2.1,
          width: 3.1,
          hp: Math.round(52 * hpScale),
          shield: Math.round(75 * hpScale),
          rewardSquad: 6 + Math.floor(idx * 0.7),
          damageOnCollide: 14 + idx * 3,
        });
      } else if (r === 2) {
        // Elite Drone Squad blocking a lane
        obsBlueprints.push({
          zOffset: midZ,
          kind: 'eliteSquad',
          x: flip ? -2.2 : 2.2,
          width: 2.6,
          hp: Math.round(95 * hpScale),
          shield: Math.round(35 * hpScale),
          rewardSquad: 8 + idx,
          damageOnCollide: 16 + idx * 4,
        });
      } else if (r === 3) {
        // Twin Barrels flanking center
        obsBlueprints.push({
          zOffset: midZ,
          kind: 'barrel',
          x: -2.6,
          width: 1.5,
          hp: Math.round(45 * hpScale),
          shield: 0,
          rewardSquad: 4 + Math.floor(idx * 0.4),
          damageOnCollide: 10 + idx * 2,
        });
        obsBlueprints.push({
          zOffset: midZ,
          kind: 'barrel',
          x: 2.6,
          width: 1.5,
          hp: Math.round(45 * hpScale),
          shield: 0,
          rewardSquad: 4 + Math.floor(idx * 0.4),
          damageOnCollide: 10 + idx * 2,
        });
      } else {
        // Pre-boss Elite + Shield Guard
        obsBlueprints.push({
          zOffset: midZ,
          kind: 'shieldWall',
          x: 0,
          width: 3.6,
          hp: Math.round(72 * hpScale),
          shield: Math.round(115 * hpScale),
          rewardSquad: 9 + idx,
          damageOnCollide: 18 + idx * 4,
        });
      }
    }
  }

  // Add an elite guard right before the boss arena on L3+
  if (level >= 3) {
    obsBlueprints.push({
      zOffset: bossZ - 44,
      kind: 'eliteSquad',
      x: level % 2 === 0 ? -1.9 : 1.9,
      width: 2.7,
      hp: Math.round(120 * hpScale),
      shield: Math.round(65 * hpScale),
      rewardSquad: 10 + idx,
      damageOnCollide: 18 + idx * 4,
    });
  }

  const gates: GateSpec[] = [];
  rows.forEach((row, rIdx) => {
    gates.push(...buildGatePair(level, rIdx, row.zOffset, row.left, row.right));
  });

  const obstacles: ObstacleSpec[] = obsBlueprints.map((o, oIdx) => ({
    id: `L${level}-O${oIdx}`,
    kind: o.kind,
    x: o.x,
    z: o.zOffset,
    width: o.width,
    hp: o.hp,
    shield: o.shield,
    rewardSquad: o.rewardSquad,
    damageOnCollide: o.damageOnCollide,
  }));

  // Boss tuning:
  // Boss engages when player reaches (boss.z - 54).
  // During boss arena, player slows to a tense standoff speed (boss approaches slowly),
  // giving ~7.5 to 9.5 seconds of intense gunplay + 2-3 Railgun cycles to shatter shield & melt HP.
  // Normal bullets deal 0.20x damage to boss shield -> player MUST use Railgun Overcharge Beams
  // (which deal 3.8x shield-breaker damage!) to crack the shield in time!
  const bossShieldBase = 1150;
  const bossHpBase = 1280;
  const bossShield = Math.round(bossShieldBase * Math.pow(1.25, idx));
  const bossHp = Math.round(bossHpBase * Math.pow(1.24, idx));

  const boss: BossSpec = {
    name: bossMeta.name,
    title: bossMeta.title,
    z: bossZ,
    maxShield: bossShield,
    maxHp: bossHp,
    approachSpeed: 4.1 + idx * 0.13, // Boss closes ~44m gap in ~10.5s (L1) -> ~8.2s (L10)
    shieldRegenRate: level >= 4 ? Math.round(16 * Math.pow(1.16, idx - 3)) : 0,
    primaryColor: bossMeta.primary,
    accentColor: bossMeta.accent,
  };

  return {
    level,
    length,
    runSpeed,
    startSquad,
    theme,
    gates,
    obstacles,
    boss,
  };
}

export const ALL_LEVELS: LevelConfig[] = Array.from({ length: 10 }, (_, i) =>
  createLevelConfig(i + 1)
);
