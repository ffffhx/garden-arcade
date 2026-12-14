import { BallSpec, LevelConfig } from './types';

export const CAMPAIGN_LEVELS: LevelConfig[] = [
  {
    level: 1,
    name: '霓虹初刃',
    targetPct: 0.75,
    balls: [{ kind: 'energy', speed: 175, radius: 15 }],
    goldVaultInterval: 0,
    pickupInterval: 0,
    hint: '跨边界拖拽切割 · 擦球 ≤15px 触发金刀 ×3',
  },
  {
    level: 2,
    name: '双星共振',
    targetPct: 0.75,
    balls: [
      { kind: 'energy', speed: 185, radius: 14 },
      { kind: 'energy', speed: 195, radius: 14 },
    ],
    goldVaultInterval: 11,
    pickupInterval: 0,
    hint: '双球夹击 · 切掉金库区赢额外大奖',
  },
  {
    level: 3,
    name: '锯齿锋芒',
    targetPct: 0.78,
    balls: [
      { kind: 'energy', speed: 195, radius: 14 },
      { kind: 'sawblade', speed: 245, radius: 15 },
    ],
    goldVaultInterval: 10,
    pickupInterval: 13,
    hint: '高速锯齿球登场 · 切获冰霜/护盾道具',
  },
  {
    level: 4,
    name: '裂变危机',
    targetPct: 0.80,
    balls: [
      { kind: 'energy', speed: 200, radius: 14 },
      { kind: 'splitter', speed: 205, radius: 17 },
    ],
    goldVaultInterval: 10,
    pickupInterval: 12,
    hint: '紫色分裂球在领地过半后加速裂变',
  },
  {
    level: 5,
    name: '磁力猎手',
    targetPct: 0.80,
    balls: [
      { kind: 'sawblade', speed: 235, radius: 14 },
      { kind: 'seeker', speed: 200, radius: 15 },
    ],
    goldVaultInterval: 9.5,
    pickupInterval: 11,
    hint: '红金磁力球会轻度吸附激光刀尖！',
  },
  {
    level: 6,
    name: '金库掠夺',
    targetPct: 0.82,
    balls: [
      { kind: 'sawblade', speed: 255, radius: 14 },
      { kind: 'sawblade', speed: 245, radius: 14 },
      { kind: 'splitter', speed: 205, radius: 16 },
    ],
    goldVaultInterval: 8.5,
    pickupInterval: 11,
    hint: '双锯齿 + 分裂球 · 趁金库倒计时前劫掠',
  },
  {
    level: 7,
    name: '引力漩涡',
    targetPct: 0.84,
    balls: [
      { kind: 'energy', speed: 225, radius: 13 },
      { kind: 'splitter', speed: 215, radius: 16 },
      { kind: 'seeker', speed: 210, radius: 15 },
    ],
    goldVaultInterval: 9,
    pickupInterval: 10,
    hint: '利用磁力球拉扯主动贴脸贪金刀',
  },
  {
    level: 8,
    name: '双磁追猎',
    targetPct: 0.85,
    balls: [
      { kind: 'sawblade', speed: 265, radius: 14 },
      { kind: 'seeker', speed: 215, radius: 15 },
      { kind: 'seeker', speed: 205, radius: 15 },
    ],
    goldVaultInterval: 8.5,
    pickupInterval: 10,
    hint: '85% 领地目标 · 善用减速道具控场',
  },
  {
    level: 9,
    name: '紫晶风暴',
    targetPct: 0.86,
    balls: [
      { kind: 'splitter', speed: 220, radius: 16 },
      { kind: 'splitter', speed: 215, radius: 16 },
      { kind: 'seeker', speed: 220, radius: 15 },
    ],
    goldVaultInterval: 8,
    pickupInterval: 9.5,
    hint: '双分裂球 · 可尝试一刀双切压碎小球',
  },
  {
    level: 10,
    name: '霓虹炼狱',
    targetPct: 0.88,
    balls: [
      { kind: 'sawblade', speed: 275, radius: 14 },
      { kind: 'sawblade', speed: 265, radius: 14 },
      { kind: 'splitter', speed: 225, radius: 16 },
      { kind: 'seeker', speed: 225, radius: 15 },
    ],
    goldVaultInterval: 8,
    pickupInterval: 9,
    hint: '88% 极限切割 · 连续金刀叠高倍率',
  },
  {
    level: 11,
    name: '临界裂谷',
    targetPct: 0.89,
    balls: [
      { kind: 'splitter', speed: 230, radius: 16 },
      { kind: 'splitter', speed: 225, radius: 16 },
      { kind: 'seeker', speed: 230, radius: 14 },
      { kind: 'seeker', speed: 220, radius: 14 },
    ],
    goldVaultInterval: 7.5,
    pickupInterval: 8.5,
    hint: '双裂变 + 双磁力 · 极致手速博弈',
  },
  {
    level: 12,
    name: '贪心切割王',
    targetPct: 0.90,
    balls: [
      { kind: 'sawblade', speed: 290, radius: 14 },
      { kind: 'sawblade', speed: 280, radius: 14 },
      { kind: 'splitter', speed: 235, radius: 16 },
      { kind: 'seeker', speed: 235, radius: 14 },
      { kind: 'seeker', speed: 225, radius: 14 },
    ],
    goldVaultInterval: 7,
    pickupInterval: 8.5,
    hint: '终极 90% 挑战 · 登顶贪心切割王！',
  },
];

export function getLevelConfig(level: number, endless: boolean): LevelConfig {
  if (!endless && level >= 1 && level <= CAMPAIGN_LEVELS.length) {
    return CAMPAIGN_LEVELS[level - 1];
  }

  const wave = endless ? Math.max(1, level) : Math.max(1, level - CAMPAIGN_LEVELS.length);
  const targetPct = Math.min(0.92, 0.78 + Math.min(wave - 1, 7) * 0.02);
  const speedBoost = Math.min(110, (wave - 1) * 14);
  const balls: BallSpec[] = [
    { kind: 'sawblade', speed: 230 + speedBoost, radius: 14 },
    { kind: 'energy', speed: 205 + speedBoost, radius: 14 },
  ];

  if (wave >= 2) {
    balls.push({ kind: 'splitter', speed: 205 + speedBoost * 0.8, radius: 16 });
  }
  if (wave >= 3) {
    balls.push({ kind: 'seeker', speed: 205 + speedBoost * 0.85, radius: 15 });
  }
  if (wave >= 5) {
    balls.push({
      kind: wave % 2 === 0 ? 'sawblade' : 'seeker',
      speed: 245 + speedBoost * 0.7,
      radius: 14,
    });
  }
  if (wave >= 8) {
    balls.push({ kind: 'splitter', speed: 225 + speedBoost * 0.6, radius: 15 });
  }

  return {
    level,
    name: endless ? `无尽第 ${wave} 波` : `巅峰无尽 ${wave}`,
    targetPct,
    balls,
    goldVaultInterval: Math.max(6.5, 9.5 - wave * 0.35),
    pickupInterval: Math.max(8, 11 - wave * 0.3),
    hint: `无尽贪刀波次 · 目标 ${Math.round(targetPct * 100)}%`,
  };
}
