import type { FacilityId, LootPoi, ResourceId, WorldObstacle } from '../types.ts';

export const LOGICAL_W = 450;
export const LOGICAL_H = 800;

export const DAY_WORLD_W = 980;
export const DAY_WORLD_H = 1140;

export interface ResourceMeta {
  id: ResourceId;
  icon: string;
  label: string;
  color: string;
  glow: string;
}

export const RESOURCE_ORDER: ResourceId[] = ['coal', 'wood', 'food', 'meds', 'tools'];

export const RESOURCE_META: Record<ResourceId, ResourceMeta> = {
  coal: {
    id: 'coal',
    icon: '🪨',
    label: '燃煤',
    color: '#ff8a3d',
    glow: 'rgba(255, 138, 61, 0.55)',
  },
  wood: {
    id: 'wood',
    icon: '🪵',
    label: '木材',
    color: '#d99a5b',
    glow: 'rgba(217, 154, 91, 0.55)',
  },
  food: {
    id: 'food',
    icon: '🥫',
    label: '食物',
    color: '#f7c948',
    glow: 'rgba(247, 201, 72, 0.55)',
  },
  meds: {
    id: 'meds',
    icon: '💊',
    label: '药品',
    color: '#4de1a6',
    glow: 'rgba(77, 225, 166, 0.55)',
  },
  tools: {
    id: 'tools',
    icon: '🧰',
    label: '工具',
    color: '#6ec5ff',
    glow: 'rgba(110, 197, 255, 0.55)',
  },
};

export interface DayConfig {
  day: 1 | 2 | 3;
  outdoorTemp: number;
  dayDurationSec: number;
  nightDurationSec: number;
  coldDrainRate: number; // outdoor temp/sec base multiplier
  nightColdPull: number; // °C/sec ambient cooling pressure
  stormWaveInterval: number;
  maxSimultaneousBreaches: 1 | 2;
  feverChance: number;
  snowIntensity: number;
}

export const DAY_CONFIGS: Record<1 | 2 | 3, DayConfig> = {
  1: {
    day: 1,
    outdoorTemp: -25,
    dayDurationSec: 42,
    nightDurationSec: 36,
    coldDrainRate: 1.0,
    nightColdPull: 1.05,
    stormWaveInterval: 13,
    maxSimultaneousBreaches: 1,
    feverChance: 0.15,
    snowIntensity: 0.45,
  },
  2: {
    day: 2,
    outdoorTemp: -55,
    dayDurationSec: 42,
    nightDurationSec: 38,
    coldDrainRate: 1.55,
    nightColdPull: 1.55,
    stormWaveInterval: 10,
    maxSimultaneousBreaches: 2,
    feverChance: 0.65,
    snowIntensity: 0.75,
  },
  3: {
    day: 3,
    outdoorTemp: -85,
    dayDurationSec: 40,
    nightDurationSec: 40,
    coldDrainRate: 2.15,
    nightColdPull: 2.1,
    stormWaveInterval: 8.5,
    maxSimultaneousBreaches: 2,
    feverChance: 0.85,
    snowIntensity: 1.0,
  },
};

export interface UpgradeCost {
  wood: number;
  tools: number;
}

export const UPGRADE_COSTS: Record<FacilityId, Record<2 | 3, UpgradeCost>> = {
  stove: {
    2: { wood: 3, tools: 1 },
    3: { wood: 5, tools: 2 },
  },
  window: {
    2: { wood: 3, tools: 0 },
    3: { wood: 5, tools: 1 },
  },
  bed: {
    2: { wood: 3, tools: 0 },
    3: { wood: 4, tools: 1 },
  },
};

export const FACILITY_META: Record<FacilityId, { icon: string; name: string; bonusLabel: Record<2 | 3, string> }> = {
  stove: {
    icon: '🔥',
    name: '铁炉',
    bonusLabel: { 2: '火力+35%', 3: '铸铁锅炉+75%' },
  },
  window: {
    icon: '🪟',
    name: '木窗',
    bonusLabel: { 2: '抗寒+30%', 3: '钢板抗暴雪' },
  },
  bed: {
    icon: '🛏️',
    name: '行军床',
    bonusLabel: { 2: '体力恢复+40%', 3: '厚棉被抗病' },
  },
};

// Cutaway Night Shelter Interactive Layout (in 450x800 logical coordinates)
export const NIGHT_LAYOUT = {
  roomX: 30,
  roomY: 168,
  roomW: 390,
  roomH: 496,
  floorY: 604,
  stove: { x: 64, y: 494, w: 94, h: 110 },
  bellows: { x: 166, y: 540, r: 24 },
  thermometer: { x: 116, y: 248, w: 30, h: 156 },
  leftWin: { x: 34, y: 274, w: 54, h: 102 },
  rightWin: { x: 362, y: 274, w: 54, h: 102 },
  door: { x: 356, y: 456, w: 60, h: 148 },
  bed: { x: 238, y: 542, w: 104, h: 48 },
  stockpile: { x: 162, y: 382, w: 180, h: 48 },
} as const;

export function createDayPois(day: 1 | 2 | 3): LootPoi[] {
  const extraCharges = day >= 2 ? 1 : 0;
  return [
    // Near tier (safe quick grabs around shelter at 490, 910)
    {
      id: 'coal_near',
      kind: 'gas',
      name: '街边煤堆',
      x: 285,
      y: 785,
      radius: 44,
      resource: 'coal',
      yieldPerCharge: 2,
      charges: 3 + extraCharges,
      maxCharges: 3 + extraCharges,
      gatherTime: 0.75,
      respawnTimer: 0,
      tier: 1,
    },
    {
      id: 'wood_near',
      kind: 'lumber',
      name: '废弃木棚',
      x: 695,
      y: 790,
      radius: 44,
      resource: 'wood',
      yieldPerCharge: 2,
      charges: 3 + extraCharges,
      maxCharges: 3 + extraCharges,
      gatherTime: 0.75,
      respawnTimer: 0,
      tier: 1,
    },
    // Mid tier (street buildings)
    {
      id: 'market_west',
      kind: 'market',
      name: '便利超市',
      x: 205,
      y: 530,
      radius: 48,
      resource: 'food',
      yieldPerCharge: 2,
      charges: 3 + extraCharges,
      maxCharges: 3 + extraCharges,
      gatherTime: 0.9,
      respawnTimer: 0,
      tier: 2,
    },
    {
      id: 'gas_center',
      kind: 'gas',
      name: '加油站煤仓',
      x: 495,
      y: 575,
      radius: 48,
      resource: 'coal',
      yieldPerCharge: 3,
      charges: 3 + extraCharges,
      maxCharges: 3 + extraCharges,
      gatherTime: 0.95,
      respawnTimer: 0,
      tier: 2,
    },
    {
      id: 'pharmacy_east',
      kind: 'pharmacy',
      name: '街角药店',
      x: 775,
      y: 525,
      radius: 46,
      resource: 'meds',
      yieldPerCharge: 1,
      bonusDrops: ['food'],
      charges: 3,
      maxCharges: 3,
      gatherTime: 0.95,
      respawnTimer: 0,
      tier: 2,
    },
    {
      id: 'lumber_north_east',
      kind: 'lumber',
      name: '工地木料场',
      x: 760,
      y: 280,
      radius: 48,
      resource: 'wood',
      yieldPerCharge: 3,
      bonusDrops: ['tools'],
      charges: 3,
      maxCharges: 3,
      gatherTime: 1.05,
      respawnTimer: 0,
      tier: 3,
    },
    {
      id: 'market_north_west',
      kind: 'market',
      name: '冷链仓库',
      x: 215,
      y: 265,
      radius: 48,
      resource: 'food',
      yieldPerCharge: 3,
      bonusDrops: ['coal'],
      charges: 3,
      maxCharges: 3,
      gatherTime: 1.05,
      respawnTimer: 0,
      tier: 3,
    },
    // Far high-value Airdrop!
    {
      id: 'airdrop_far',
      kind: 'airdrop',
      name: '应急空投箱',
      x: day === 2 ? 360 : day === 3 ? 620 : 490,
      y: 155,
      radius: 52,
      resource: 'tools',
      yieldPerCharge: 1,
      bonusDrops: ['coal', 'food', 'meds'],
      charges: 2,
      maxCharges: 2,
      gatherTime: 1.15,
      respawnTimer: 0,
      tier: 3,
    },
  ];
}

export function createDayObstacles(): WorldObstacle[] {
  return [
    // Decorative 2.5D snow-covered neighborhood buildings behind POIs
    { x: 90, y: 425, w: 120, h: 72, kind: 'building', color: '#2b3d57', roofColor: '#d9ecff', label: '超市' },
    { x: 745, y: 420, w: 118, h: 72, kind: 'building', color: '#28454f', roofColor: '#d7f2f0', label: '药店' },
    { x: 95, y: 165, w: 125, h: 72, kind: 'building', color: '#333b52', roofColor: '#dbe9fa', label: '冷库' },
    { x: 745, y: 175, w: 125, h: 72, kind: 'building', color: '#463b36', roofColor: '#e4ecf7', label: '工地' },
    // Snow-buried cars along streets
    { x: 375, y: 690, w: 54, h: 28, kind: 'car', color: '#52657c' },
    { x: 590, y: 660, w: 56, h: 28, kind: 'car', color: '#6b474b' },
    { x: 345, y: 410, w: 54, h: 28, kind: 'car', color: '#475c6e' },
    { x: 615, y: 380, w: 52, h: 28, kind: 'car', color: '#5b6875' },
    // Pine trees
    { x: 110, y: 740, w: 36, h: 36, kind: 'pine' },
    { x: 150, y: 855, w: 34, h: 34, kind: 'pine' },
    { x: 855, y: 725, w: 36, h: 36, kind: 'pine' },
    { x: 825, y: 865, w: 34, h: 34, kind: 'pine' },
    { x: 115, y: 615, w: 34, h: 34, kind: 'pine' },
    { x: 865, y: 615, w: 34, h: 34, kind: 'pine' },
    { x: 390, y: 220, w: 34, h: 34, kind: 'pine' },
    { x: 585, y: 225, w: 34, h: 34, kind: 'pine' },
    // Street lamps with warm glow halos
    { x: 385, y: 825, w: 12, h: 12, kind: 'lamp' },
    { x: 595, y: 825, w: 12, h: 12, kind: 'lamp' },
    { x: 385, y: 545, w: 12, h: 12, kind: 'lamp' },
    { x: 595, y: 545, w: 12, h: 12, kind: 'lamp' },
    { x: 385, y: 315, w: 12, h: 12, kind: 'lamp' },
    { x: 595, y: 315, w: 12, h: 12, kind: 'lamp' },
  ];
}
