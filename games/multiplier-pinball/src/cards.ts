import type { DraftCard, GadgetKind, MetaUpgrades } from './types';

export const DRAFT_CARDS: readonly DraftCard[] = [
  // --- 7 Placeable Field Gadgets ---
  {
    id: 'gadget_gate_x2',
    category: 'gadget',
    gadgetKind: 'gate_x2',
    title: '×2 裂变门',
    badge: '可拖放机关',
    desc: '弹珠穿过一分为二（单波充能上限，耗尽过载需串联多门搭建流水线）',
    rarity: 'common',
    accent: '#00f0ff',
    icon: '×2'
  },
  {
    id: 'gadget_gate_x3',
    category: 'gadget',
    gadgetKind: 'gate_x3',
    title: '×3 过载门',
    badge: '稀有裂变门',
    desc: '高压裂变通道，单颗弹珠瞬间裂成 3 颗！搭配弹力桩/加速带触发百球狂潮',
    rarity: 'epic',
    accent: '#ff2e97',
    icon: '×3'
  },
  {
    id: 'gadget_turbo',
    category: 'gadget',
    gadgetKind: 'turbo',
    title: '涡轮加速带',
    badge: '可拖放机关',
    desc: '弹珠掠过速度+45%、伤害+65%并向上冲刺，还能为附近裂变门回充+1次裂变',
    rarity: 'common',
    accent: '#00ff9d',
    icon: '⚡'
  },
  {
    id: 'gadget_prism',
    category: 'gadget',
    gadgetKind: 'prism',
    title: '分裂棱镜',
    badge: '可拖放机关',
    desc: '折射晶体！弹珠撞击后向左右 ±28° 折射分裂为 2 颗霓虹弹珠',
    rarity: 'rare',
    accent: '#b47cff',
    icon: '◆'
  },
  {
    id: 'gadget_bumper',
    category: 'gadget',
    gadgetKind: 'bumper',
    title: '弹力蘑菇桩',
    badge: '可拖放机关',
    desc: '强力反弹并将球抛回裂变门！每次弹跳引爆冲击波并为附近裂变门回充+1次裂变',
    rarity: 'common',
    accent: '#ff8a2a',
    icon: '◎'
  },
  {
    id: 'gadget_bomb',
    category: 'gadget',
    gadgetKind: 'bomb',
    title: '连锁炸弹核心',
    badge: '可拖放机关',
    desc: '每受 4 次弹珠充能即引爆 115px 等离子冲击波，清场破甲神器',
    rarity: 'rare',
    accent: '#ff3b5c',
    icon: '✹'
  },
  {
    id: 'gadget_magnet',
    category: 'gadget',
    gadgetKind: 'magnet',
    title: '磁力回旋环',
    badge: '可拖放机关',
    desc: '引力涡流将下坠弹珠拉回砖块区，并赋予 1 次底边弹回护盾',
    rarity: 'rare',
    accent: '#6c7dff',
    icon: '◌'
  },

  // --- 7 Build / Passive Upgrades ---
  {
    id: 'passive_add_balls',
    category: 'passive',
    title: '+4 初始弹珠',
    badge: '弹幕扩容',
    desc: '每波发射基础弹珠数 +4，起步火力与首轮裂变基数全面飙升',
    rarity: 'common',
    accent: '#38e8ff',
    icon: '+4'
  },
  {
    id: 'passive_pierce_laser',
    category: 'passive',
    title: '穿透激光弹',
    badge: '流派核心',
    desc: '发射与裂变有 +24% 概率生成青蓝激光弹，可无视阻挡穿透 2 次砖块',
    rarity: 'rare',
    accent: '#00f6ff',
    icon: '⇶'
  },
  {
    id: 'passive_crit_double',
    category: 'passive',
    title: '暴击双倍',
    badge: '流派核心',
    desc: '所有弹珠获得 +22% 暴击率，触发 2.2× 金色暴击伤害并无视装甲减伤',
    rarity: 'common',
    accent: '#ffd84d',
    icon: '★'
  },
  {
    id: 'passive_combo_airstrike',
    category: 'passive',
    title: '连击充能空袭',
    badge: '清屏大招',
    desc: '每累计 55 连击召唤轨道霓虹激光柱，纵贯轰杀最高威胁整列砖块',
    rarity: 'epic',
    accent: '#ff4fd8',
    icon: '☄'
  },
  {
    id: 'passive_gate_cap_up',
    category: 'passive',
    title: '裂变上限突破',
    badge: '印钞突破',
    desc: '所有裂变门/棱镜每波充能上限 +10，同屏弹珠承载上限 +50（至300）',
    rarity: 'rare',
    accent: '#00ff9d',
    icon: '∞'
  },
  {
    id: 'passive_damage_up',
    category: 'passive',
    title: '高压钨钢弹芯',
    badge: '火力强化',
    desc: '每颗弹珠基础伤害 +1，克制后期装甲块与黄金金库大砖',
    rarity: 'common',
    accent: '#ff9d3b',
    icon: '▲'
  },
  {
    id: 'passive_fever_boost',
    category: 'passive',
    title: '印钞超频芯片',
    badge: 'FEVER 强化',
    desc: 'FEVER 狂潮得分/印钞倍率 +0.6×，并降低触发门槛更早进入狂潮',
    rarity: 'rare',
    accent: '#ffe066',
    icon: '$$'
  }
];

export const GADGET_META: Record<
  GadgetKind,
  { name: string; shortLabel: string; accent: string; rotatable: boolean }
> = {
  gate_x2: { name: '×2 裂变门', shortLabel: '×2', accent: '#00f0ff', rotatable: true },
  gate_x3: { name: '×3 过载门', shortLabel: '×3', accent: '#ff2e97', rotatable: true },
  turbo: { name: '涡轮加速带', shortLabel: '⚡', accent: '#00ff9d', rotatable: true },
  prism: { name: '分裂棱镜', shortLabel: '◆', accent: '#b47cff', rotatable: false },
  bumper: { name: '弹力蘑菇桩', shortLabel: '◎', accent: '#ff8a2a', rotatable: false },
  bomb: { name: '连锁炸弹核心', shortLabel: '✹', accent: '#ff3b5c', rotatable: false },
  magnet: { name: '磁力回旋环', shortLabel: '◌', accent: '#6c7dff', rotatable: false }
};

export interface WorkshopUpgradeDef {
  key: keyof MetaUpgrades;
  title: string;
  desc: (level: number) => string;
  maxLevel: number;
  baseCost: number;
  costMult: number;
  accent: string;
  icon: string;
}

export const WORKSHOP_UPGRADES: readonly WorkshopUpgradeDef[] = [
  {
    key: 'startBalls',
    title: '起始弹珠库',
    desc: (lv) => `开局弹珠 +${lv} 颗（下一级 +${lv + 1}）`,
    maxLevel: 8,
    baseCost: 80,
    costMult: 1.65,
    accent: '#00f0ff',
    icon: '●'
  },
  {
    key: 'baseDamage',
    title: '弹芯动能',
    desc: (lv) => `单球伤害 +${(lv * 0.5).toFixed(1)} → +${((lv + 1) * 0.5).toFixed(1)}`,
    maxLevel: 8,
    baseCost: 110,
    costMult: 1.75,
    accent: '#ff8a2a',
    icon: '▲'
  },
  {
    key: 'splitCap',
    title: '裂变扩容核心',
    desc: (lv) => `同屏上限 +${lv * 20} 球 · 单门充能 +${lv * 3}`,
    maxLevel: 8,
    baseCost: 120,
    costMult: 1.7,
    accent: '#00ff9d',
    icon: '∞'
  },
  {
    key: 'startGadget',
    title: '开局送门蓝图',
    desc: (lv) => {
      if (lv === 0) return 'Lv.1 开局赠送 1 座弹力蘑菇桩';
      if (lv === 1) return '已送蘑菇桩 · Lv.2 再送 ×2 裂变门';
      if (lv === 2) return '已送双机关 · Lv.3 进化 ×3 过载门';
      return '满级：开局 ×3门 + ×2门 + 蘑菇桩';
    },
    maxLevel: 3,
    baseCost: 220,
    costMult: 2.3,
    accent: '#ff2e97',
    icon: '×3'
  }
];

export function getWorkshopCost(def: WorkshopUpgradeDef, currentLevel: number): number {
  if (currentLevel >= def.maxLevel) return Infinity;
  return Math.round(def.baseCost * Math.pow(def.costMult, currentLevel) / 10) * 10;
}
