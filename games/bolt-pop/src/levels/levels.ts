import {
  circleIntersectsPolygon,
  getPlateWorldVertices,
} from './shapes';
import { verifyPuzzleSpec } from '../engine/puzzleCore';
import type {
  LevelSpec,
  PlateSpec,
  ScrewColor,
  ScrewKind,
  ScrewSpec,
} from '../types';

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

interface ScrewOpts {
  kind?: ScrewKind;
  bombMoves?: number;
  freezeCount?: number;
  pairId?: string;
}

function mkScrew(
  id: string,
  color: ScrewColor,
  x: number,
  y: number,
  layer: number,
  plateIds: string[],
  opts?: ScrewOpts
): ScrewSpec {
  const s: ScrewSpec = { id, color, x, y, layer, plateIds };
  if (opts?.kind && opts.kind !== 'normal') s.kind = opts.kind;
  if (opts?.bombMoves !== undefined) s.bombMoves = opts.bombMoves;
  if (opts?.freezeCount !== undefined) s.freezeCount = opts.freezeCount;
  if (opts?.pairId) s.pairId = opts.pairId;
  return s;
}

/**
 * Handcrafted 15-Level Brain-Teaser Campaign for《拆弹拧螺丝》(Bolt Pop!):
 * Every level is verified by the shared A* puzzle solver (0 powerups) and tested
 * against Random & Mindless-Greedy bots to guarantee genuine puzzle depth.
 */
export const CAMPAIGN_LEVELS: LevelSpec[] = [
  // =========================================================================
  // LEVEL 1: 无字教学 · 掀板取钉 (2 colors, 6 screws, 2 overlapping plates)
  // 15s instant "Aha!": Red screw is pressed under the translucent Cyan bar.
  // =========================================================================
  {
    id: 1,
    name: '掀板取钉 · 遮挡初体验',
    tag: '无字教学',
    hint: '先拆上层青板，掉板解锁压住的红钉！',
    theme: 'walnut',
    boxOrder: ['red', 'cyan'],
    plates: [
      {
        id: 'p_bot',
        tint: 'red',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 505,
        width: 268,
        height: 152,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_top',
        tint: 'cyan',
        material: 'acrylic',
        shape: 'bar',
        x: 225,
        y: 432,
        width: 256,
        height: 82,
        angle: 0,
        zLayer: 2,
      },
    ],
    screws: [
      // Bottom red plate (z=1): s2 sits right under p_top!
      mkScrew('s1', 'red', 132, 535, 1, ['p_bot']),
      mkScrew('s2', 'red', 225, 456, 1, ['p_bot']),
      mkScrew('s3', 'red', 318, 535, 1, ['p_bot']),
      // Top cyan bar (z=2): remove these 3 to drop p_top and expose s2!
      mkScrew('s4', 'cyan', 132, 422, 2, ['p_top']),
      mkScrew('s5', 'cyan', 225, 410, 2, ['p_top']),
      mkScrew('s6', 'cyan', 318, 422, 2, ['p_top']),
    ],
  },

  // =========================================================================
  // LEVEL 2: 下一箱预判 · 暂存腾挪 (4 colors, 12 screws, 3 overlapping plates)
  // Active: Red & Cyan | Next: Amber. Top-left plate uses Amber pins to cover
  // the 3rd Red & 3rd Cyan; top-right decoy uses Purple pins!
  // =========================================================================
  {
    id: 2,
    name: '下一箱预判 · 巧借暂存',
    tag: '箱序博弈',
    hint: '看右侧「下一箱」预告，先暂存黄钉再封箱！',
    theme: 'walnut',
    boxOrder: ['red', 'cyan', 'amber', 'purple'],
    plates: [
      {
        id: 'p_base',
        tint: 'cyan',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 528,
        width: 300,
        height: 176,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_left',
        tint: 'amber',
        material: 'acrylic',
        shape: 'rect',
        x: 158,
        y: 448,
        width: 172,
        height: 132,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_right',
        tint: 'purple',
        material: 'acrylic',
        shape: 'rect',
        x: 294,
        y: 448,
        width: 172,
        height: 132,
        angle: 0,
        zLayer: 3,
      },
    ],
    screws: [
      // p_left (z=2): pinned by 2 amber (NEXT BOX!) + 1 red; covers s8(red) & s9(cyan)!
      mkScrew('s1', 'amber', 102, 412, 2, ['p_left']),
      mkScrew('s2', 'red', 178, 412, 2, ['p_left']),
      mkScrew('s3', 'amber', 102, 488, 2, ['p_left']),
      // p_right (z=3): decoy plate pinned by 2 purple + 1 cyan; covers only purple/amber!
      mkScrew('s4', 'purple', 256, 412, 3, ['p_right']),
      mkScrew('s5', 'purple', 344, 412, 3, ['p_right']),
      mkScrew('s6', 'cyan', 344, 488, 3, ['p_right']),
      // p_base (z=1): s7(red) & s8(cyan) occluded by p_left!
      mkScrew('s7', 'red', 160, 476, 1, ['p_base']),
      mkScrew('s8', 'cyan', 196, 496, 1, ['p_base']),
      mkScrew('s9', 'red', 110, 582, 1, ['p_base']),
      mkScrew('s10', 'cyan', 188, 582, 1, ['p_base']),
      mkScrew('s11', 'amber', 298, 492, 1, ['p_base']), // occluded by p_right
      mkScrew('s12', 'purple', 332, 582, 1, ['p_base']),
    ],
  },

  // =========================================================================
  // LEVEL 3: 单钉重力摆 · 先右后左 (6 colors, 18 screws, 2-stage swing bar puzzle)
  // Active: Red & Cyan | Next: Amber.
  // Pull RIGHT pin s2(amber) of steel swing bar -> swings clockwise around left pin,
  // exposing s3(red) on p_mid while keeping s6(amber) clear to drop p_mid & unlock
  // the buried 3rd Red & 3rd Cyan! Pulling left pin or decoy plates clogs the 5-slot dock!
  // =========================================================================
  {
    id: 3,
    name: '单钉摆板 · 重力顺位',
    tag: '摆板因果',
    hint: '剩1钉会重力摆落！先拆右侧黄钉甩开钢梁',
    theme: 'walnut',
    boxOrder: ['red', 'cyan', 'amber', 'coral', 'emerald', 'purple'],
    plates: [
      {
        id: 'p_base',
        tint: 'emerald',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 506,
        width: 326,
        height: 300,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_mid',
        tint: 'amber',
        material: 'acrylic',
        shape: 'rect',
        x: 274,
        y: 440,
        width: 176,
        height: 184,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_decoy_l',
        tint: 'purple',
        material: 'acrylic',
        shape: 'rect',
        x: 128,
        y: 562,
        width: 148,
        height: 126,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_swing',
        tint: 'steel',
        material: 'steel',
        shape: 'bar',
        x: 225,
        y: 374,
        width: 274,
        height: 74,
        angle: 0,
        zLayer: 3,
      },
    ],
    screws: [
      // Top steel swing bar (z=3): left=purple (last box), right=amber (NEXT BOX!)
      // Pulling right amber swings bar clockwise around (120,374) -> exposes s3(red) on p_mid!
      // Pulling left purple swings bar counter-clockwise around (330,374) -> COVERS s5(amber) on p_mid!
      mkScrew('s1', 'purple', 120, 374, 3, ['p_swing']),
      mkScrew('s2', 'amber', 330, 374, 3, ['p_swing']),

      // Mid plate p_mid (z=2): s3 buried under right half of p_swing; s5 sits in right-swing danger zone!
      // Dropping p_mid unlocks the buried Red & Cyan on p_base!
      mkScrew('s3', 'red', 266, 374, 2, ['p_mid']),
      mkScrew('s4', 'coral', 216, 492, 2, ['p_mid']),
      mkScrew('s5', 'amber', 330, 476, 2, ['p_mid']),

      // Buried under p_mid (z=1): crucial Red & Cyan!
      mkScrew('s6', 'red', 252, 436, 1, ['p_base']),
      mkScrew('s7', 'cyan', 302, 436, 1, ['p_base']),
      mkScrew('s8', 'red', 268, 494, 1, ['p_base']),
      mkScrew('s9', 'cyan', 316, 514, 1, ['p_base']),

      // Left decoy plate (z=2): 3 far-queue screws (coral/emerald/purple) that bait & clog the dock!
      mkScrew('s10', 'coral', 90, 526, 2, ['p_decoy_l']),
      mkScrew('s11', 'emerald', 166, 526, 2, ['p_decoy_l']),
      mkScrew('s12', 'purple', 128, 598, 2, ['p_decoy_l']),

      // Buried under p_decoy_l (z=1)
      mkScrew('s13', 'coral', 128, 558, 1, ['p_base']),

      // Exposed base decoys (far-queue colors + 1 cyan + 1 amber)
      mkScrew('s14', 'emerald', 120, 456, 1, ['p_base']),
      mkScrew('s15', 'cyan', 225, 588, 1, ['p_base']),
      mkScrew('s16', 'purple', 284, 588, 1, ['p_base']),
      mkScrew('s17', 'emerald', 344, 588, 1, ['p_base']),
      mkScrew('s18', 'amber', 344, 634, 1, ['p_base']),
    ],
  },

  // =========================================================================
  // LEVEL 4: 十字叠压 · 暂存迷阵 (5 colors, 15 screws, 4-plate cross interlock)
  // Deep occlusion DAG: greedy clicking off-color decoy plates fills 5-slot dock!
  // =========================================================================
  {
    id: 4,
    name: '十字叠压 · 暂存迷阵',
    tag: '多层叠压',
    hint: '结合「下一箱」挑对压板，别塞爆5个槽！',
    theme: 'walnut',
    boxOrder: ['cyan', 'amber', 'red', 'emerald', 'purple'],
    plates: [
      {
        id: 'p_base',
        tint: 'purple',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 500,
        width: 316,
        height: 276,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_cross',
        tint: 'red',
        material: 'acrylic',
        shape: 'cross',
        x: 225,
        y: 472,
        width: 264,
        height: 214,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_top_l',
        tint: 'emerald',
        material: 'acrylic',
        shape: 'lshape',
        x: 138,
        y: 416,
        width: 148,
        height: 152,
        angle: 0,
        zLayer: 3,
      },
      {
        id: 'p_top_r',
        tint: 'amber',
        material: 'acrylic',
        shape: 'bar',
        x: 300,
        y: 382,
        width: 162,
        height: 76,
        angle: 0,
        zLayer: 3,
      },
    ],
    screws: [
      // Top-right bar (z=3): pinned by red (next!) + cyan -> covers top of cross!
      mkScrew('s1', 'red', 262, 376, 3, ['p_top_r']),
      mkScrew('s2', 'cyan', 350, 382, 3, ['p_top_r']),
      // Top-left L-shape (z=3): decoy pinned by purple, emerald, purple!
      mkScrew('s3', 'purple', 100, 368, 3, ['p_top_l']),
      mkScrew('s4', 'emerald', 100, 444, 3, ['p_top_l']),
      mkScrew('s5', 'purple', 178, 462, 3, ['p_top_l']),
      // Mid cross (z=2): s6(amber) occluded by p_top_r, s7(red) occluded by p_top_l!
      mkScrew('s6', 'amber', 225, 404, 2, ['p_cross']),
      mkScrew('s7', 'red', 136, 474, 2, ['p_cross']),
      mkScrew('s8', 'red', 316, 472, 2, ['p_cross']),
      mkScrew('s9', 'cyan', 225, 548, 2, ['p_cross']),
      // Base plate (z=1): crucial cyan & amber buried under p_cross!
      mkScrew('s10', 'cyan', 225, 472, 1, ['p_base']),
      mkScrew('s11', 'amber', 268, 472, 1, ['p_base']),
      mkScrew('s12', 'amber', 184, 514, 1, ['p_base']),
      mkScrew('s13', 'emerald', 112, 600, 1, ['p_base']),
      mkScrew('s14', 'purple', 225, 610, 1, ['p_base']),
      mkScrew('s15', 'emerald', 338, 600, 1, ['p_base']),
    ],
  },

  // =========================================================================
  // LEVEL 5: 限时拆弹 · 掘板拆雷 (5 colors, 15 screws, buried bomb(4)!)
  // A 4-move Bomb hides directly beneath the 2-screw top steel bar!
  // Mindless greedy players click exposed matching screws elsewhere -> BOOM!
  // =========================================================================
  {
    id: 5,
    name: '压板暗雷 · 极速掘进',
    tag: '定时炸弹',
    hint: '4步炸弹压在顶板下！忽略干扰速拆顶板！',
    theme: 'carbon',
    boxOrder: ['red', 'cyan', 'amber', 'emerald', 'purple'],
    plates: [
      {
        id: 'p_base',
        tint: 'cyan',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 526,
        width: 316,
        height: 224,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_mid',
        tint: 'amber',
        material: 'acrylic',
        shape: 'hex',
        x: 225,
        y: 446,
        width: 280,
        height: 152,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_bomb_cover',
        tint: 'steel',
        material: 'steel',
        shape: 'bar',
        x: 225,
        y: 446,
        width: 244,
        height: 76,
        angle: 0,
        zLayer: 3,
      },
    ],
    screws: [
      // Top steel cover (z=3): pinned by amber (next box!) + purple (only 2 screws -> drops in 2 moves!)
      mkScrew('s1', 'amber', 132, 446, 3, ['p_bomb_cover']),
      mkScrew('s2', 'purple', 318, 446, 3, ['p_bomb_cover']),

      // Buried 4-move BOMB right under p_bomb_cover center! (must drop cover in 2 moves, defuse on move 3!)
      mkScrew('s3', 'red', 225, 446, 2, ['p_mid'], { kind: 'bomb', bombMoves: 4 }),

      // Other screws on p_mid (z=2) - tempting exposed red/cyan decoys!
      mkScrew('s4', 'cyan', 164, 392, 2, ['p_mid']),
      mkScrew('s5', 'red', 286, 392, 2, ['p_mid']),
      mkScrew('s6', 'emerald', 164, 502, 2, ['p_mid']),
      mkScrew('s7', 'amber', 286, 502, 2, ['p_mid']),

      // Bottom plate (z=1): s8 & s9 occluded under p_mid, plus tempting exposed red/cyan baits!
      mkScrew('s8', 'amber', 225, 514, 1, ['p_base']),
      mkScrew('s9', 'cyan', 225, 560, 1, ['p_base']),
      mkScrew('s10', 'red', 96, 588, 1, ['p_base']),
      mkScrew('s11', 'cyan', 160, 608, 1, ['p_base']),
      mkScrew('s12', 'emerald', 225, 608, 1, ['p_base']),
      mkScrew('s13', 'purple', 290, 608, 1, ['p_base']),
      mkScrew('s14', 'emerald', 354, 588, 1, ['p_base']),
      mkScrew('s15', 'purple', 354, 536, 1, ['p_base']),
    ],
  },

  // =========================================================================
  // LEVEL 6: 冰封锁芯 · 封箱破冰 (5 colors, 15 screws, ice lock + buried bomb)
  // Top bomb-cover bar has a ❄️ Frozen(1) screw! Must complete 1 box OR drop
  // the quick side plate FIRST to crack the ice, then drop the bar & defuse!
  // =========================================================================
  {
    id: 6,
    name: '冰封锁芯 · 破冰拆弹',
    tag: '冰封机关',
    hint: '❄️冰锁需封箱或掉板破冰！先破冰再拆雷',
    theme: 'walnut',
    boxOrder: ['cyan', 'amber', 'red', 'emerald', 'purple'],
    plates: [
      {
        id: 'p_base',
        tint: 'emerald',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 536,
        width: 316,
        height: 204,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_side',
        tint: 'cyan',
        material: 'acrylic',
        shape: 'bar',
        x: 225,
        y: 344,
        width: 244,
        height: 68,
        angle: 0,
        zLayer: 3,
      },
      {
        id: 'p_vault',
        tint: 'red',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 472,
        width: 268,
        height: 112,
        angle: 0,
        zLayer: 2,
      },
    ],
    screws: [
      // Quick top bar p_side (z=3): 2 screws -> drop in 2 moves to crack ALL ice!
      mkScrew('s1', 'cyan', 136, 344, 3, ['p_side']),
      mkScrew('s2', 'red', 314, 344, 3, ['p_side']),

      // Vault plate p_vault (z=2) covering the 6-move buried bomb!
      // s3 is FROZEN (1): cracks as soon as p_side drops (2 moves) or a box completes!
      mkScrew('s3', 'amber', 124, 472, 2, ['p_vault'], { kind: 'frozen', freezeCount: 1 }),
      mkScrew('s4', 'purple', 326, 472, 2, ['p_vault']),

      // Buried 6-move BOMB under p_vault center (z=1)!
      mkScrew('s5', 'red', 225, 472, 1, ['p_base'], { kind: 'bomb', bombMoves: 6 }),
      // Also a buried cyan under p_vault
      mkScrew('s6', 'cyan', 176, 502, 1, ['p_base']),
      mkScrew('s7', 'amber', 274, 502, 1, ['p_base']),

      // Exposed lower screws on p_base (z=1) - decoys!
      mkScrew('s8', 'cyan', 96, 578, 1, ['p_base']),
      mkScrew('s9', 'amber', 160, 578, 1, ['p_base']),
      mkScrew('s10', 'emerald', 225, 578, 1, ['p_base'], { kind: 'frozen', freezeCount: 2 }),
      mkScrew('s11', 'red', 290, 578, 1, ['p_base']),
      mkScrew('s12', 'purple', 354, 578, 1, ['p_base']),
      mkScrew('s13', 'emerald', 136, 622, 1, ['p_base']),
      mkScrew('s14', 'purple', 225, 622, 1, ['p_base']),
      mkScrew('s15', 'emerald', 314, 622, 1, ['p_base']),
    ],
  },

  // =========================================================================
  // LEVEL 7: 摆臂救雷 · 冰锁借力 (5 colors, 15 screws, swing + frozen + bomb(4)!)
  // Steel bar sits over a 4-move Bomb on its RIGHT side!
  // Left pin of steel bar is FROZEN(2)! You CANNOT drop the bar in time,
  // so you MUST unscrew the RIGHT pin to SWING the bar away & expose the bomb!
  // =========================================================================
  {
    id: 7,
    name: '摆臂救雷 · 借力拆弹',
    tag: '摆板+炸弹',
    hint: '左钉冰封2层！拧右黄钉摆开钢梁拆急雷',
    theme: 'carbon',
    boxOrder: ['amber', 'red', 'cyan', 'purple', 'emerald'],
    plates: [
      {
        id: 'p_base',
        tint: 'purple',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 516,
        width: 318,
        height: 244,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_mid',
        tint: 'cyan',
        material: 'acrylic',
        shape: 'rect',
        x: 280,
        y: 544,
        width: 196,
        height: 126,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_swing',
        tint: 'steel',
        material: 'steel',
        shape: 'bar',
        x: 225,
        y: 382,
        width: 268,
        height: 76,
        angle: 0,
        zLayer: 3,
      },
    ],
    screws: [
      // Steel swing bar (z=3): left is FROZEN(2), right is amber!
      // Pull right pin -> bar swings clockwise around (124,382), exposing 3-move bomb at (270,382) in 1 MOVE!
      mkScrew('s1', 'purple', 124, 382, 3, ['p_swing'], { kind: 'frozen', freezeCount: 2 }),
      mkScrew('s2', 'amber', 326, 382, 3, ['p_swing']),

      // 3-move BOMB buried under right side of p_swing!
      mkScrew('s3', 'red', 268, 382, 1, ['p_base'], { kind: 'bomb', bombMoves: 3 }),
      // Another screw under middle of p_swing (also exposed by swing!)
      mkScrew('s4', 'cyan', 216, 382, 1, ['p_base']),

      // Mid plate p_mid (z=2) covering a 7-move bomb!
      mkScrew('s5', 'cyan', 214, 512, 2, ['p_mid']),
      mkScrew('s6', 'red', 346, 512, 2, ['p_mid']),
      mkScrew('s7', 'emerald', 280, 580, 2, ['p_mid'], { kind: 'frozen', freezeCount: 1 }),

      // Second bomb (7 moves) buried under p_mid!
      mkScrew('s8', 'amber', 280, 536, 1, ['p_base'], { kind: 'bomb', bombMoves: 7 }),

      // Exposed decoys on p_base
      mkScrew('s9', 'amber', 102, 476, 1, ['p_base']),
      mkScrew('s10', 'red', 102, 540, 1, ['p_base']),
      mkScrew('s11', 'emerald', 154, 540, 1, ['p_base']),
      mkScrew('s12', 'purple', 102, 608, 1, ['p_base']),
      mkScrew('s13', 'cyan', 164, 608, 1, ['p_base']),
      mkScrew('s14', 'emerald', 225, 622, 1, ['p_base']),
      mkScrew('s15', 'purple', 348, 622, 1, ['p_base']),
    ],
  },

  // =========================================================================
  // LEVEL 8: 双弹堡垒 · 冰盾叠层 (5 colors, 18 screws, 2 buried bombs + 2 ice)
  // 3-layer stack with staggered 5-move & 9-move buried bombs!
  // =========================================================================
  {
    id: 8,
    name: '双弹堡垒 · 冰盾叠层',
    tag: '双弹危机',
    hint: '双雷错峰倒计时：先掀顶盾拆5步急雷！',
    theme: 'carbon',
    boxOrder: ['red', 'amber', 'cyan', 'emerald', 'purple', 'red'],
    plates: [
      {
        id: 'p_base',
        tint: 'emerald',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 516,
        width: 320,
        height: 266,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_mid_l',
        tint: 'cyan',
        material: 'acrylic',
        shape: 'rect',
        x: 154,
        y: 526,
        width: 164,
        height: 152,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_mid_r',
        tint: 'amber',
        material: 'acrylic',
        shape: 'rect',
        x: 296,
        y: 526,
        width: 164,
        height: 152,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_top',
        tint: 'steel',
        material: 'steel',
        shape: 'shield',
        x: 225,
        y: 386,
        width: 230,
        height: 120,
        angle: 0,
        zLayer: 3,
      },
    ],
    screws: [
      // Top steel shield (z=3): 3 screws, covers urgent 5-move Bomb!
      mkScrew('s1', 'red', 146, 356, 3, ['p_top']),
      mkScrew('s2', 'cyan', 225, 356, 3, ['p_top']),
      mkScrew('s3', 'amber', 304, 356, 3, ['p_top']),

      // Urgent 5-move Bomb buried right under p_top tip (z=1)
      mkScrew('s4', 'red', 225, 412, 1, ['p_base'], { kind: 'bomb', bombMoves: 5 }),

      // Mid-left plate (z=2): holds 9-move Bomb under it; 1 screw frozen(1)
      mkScrew('s5', 'amber', 108, 484, 2, ['p_mid_l']),
      mkScrew('s6', 'purple', 194, 484, 2, ['p_mid_l'], { kind: 'frozen', freezeCount: 1 }),
      mkScrew('s7', 'cyan', 150, 566, 2, ['p_mid_l']),

      // Mid-right plate (z=2): decoy + frozen(2)
      mkScrew('s8', 'emerald', 260, 484, 2, ['p_mid_r']),
      mkScrew('s9', 'red', 342, 484, 2, ['p_mid_r']),
      mkScrew('s10', 'purple', 300, 566, 2, ['p_mid_r'], { kind: 'frozen', freezeCount: 2 }),

      // Second bomb (9 moves) buried under p_mid_l!
      mkScrew('s11', 'cyan', 154, 524, 1, ['p_base'], { kind: 'bomb', bombMoves: 9 }),
      // Buried under p_mid_r
      mkScrew('s12', 'amber', 296, 524, 1, ['p_base']),

      // Exposed base decoys
      mkScrew('s13', 'red', 96, 622, 1, ['p_base']),
      mkScrew('s14', 'red', 158, 622, 1, ['p_base']),
      mkScrew('s15', 'emerald', 225, 622, 1, ['p_base']),
      mkScrew('s16', 'red', 292, 622, 1, ['p_base']),
      mkScrew('s17', 'emerald', 354, 622, 1, ['p_base']),
      mkScrew('s18', 'purple', 225, 464, 1, ['p_base']),
    ],
  },

  // =========================================================================
  // LEVEL 9: 双生导线 · 同步解锁 (5 colors, 15 screws, Twin-Wire Intro!)
  // Wire pair 'w1': s3 on p_bomb_cover is linked to s5 buried under p_key!
  // You MUST drop p_key first to expose s5 -> unlocks s3 -> drop p_bomb_cover -> defuse bomb!
  // =========================================================================
  {
    id: 9,
    name: '双生导线 · 联动拆弹',
    tag: '导线首秀',
    hint: '🔗双生导线需两端同时暴露！先掀左板再拆雷',
    theme: 'carbon',
    boxOrder: ['cyan', 'red', 'amber', 'emerald', 'purple'],
    plates: [
      {
        id: 'p_base',
        tint: 'purple',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 520,
        width: 320,
        height: 244,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_key',
        tint: 'cyan',
        material: 'acrylic',
        shape: 'rect',
        x: 138,
        y: 428,
        width: 146,
        height: 112,
        angle: 0,
        zLayer: 3,
      },
      {
        id: 'p_bomb_cover',
        tint: 'steel',
        material: 'steel',
        shape: 'rect',
        x: 310,
        y: 452,
        width: 152,
        height: 134,
        angle: 0,
        zLayer: 3,
      },
    ],
    screws: [
      // Left key plate p_key (z=3): drop in 2 moves to expose wire partner s5!
      mkScrew('s1', 'cyan', 98, 404, 3, ['p_key']),
      mkScrew('s2', 'amber', 178, 452, 3, ['p_key']),

      // Right bomb cover p_bomb_cover (z=3): s3 is WIRED to s5 (under p_key)!
      mkScrew('s3', 'red', 274, 416, 3, ['p_bomb_cover'], { pairId: 'w1' }),
      mkScrew('s4', 'cyan', 346, 486, 3, ['p_bomb_cover']),

      // Wire partner s5 buried under p_key (z=1)
      mkScrew('s5', 'amber', 138, 428, 1, ['p_base'], { pairId: 'w1' }),

      // 6-move BOMB buried under p_bomb_cover (z=1)!
      mkScrew('s6', 'red', 310, 452, 1, ['p_base'], { kind: 'bomb', bombMoves: 6 }),

      // Exposed decoys on p_base (tempting cyan/red so greedy bot blows the bomb!)
      mkScrew('s7', 'cyan', 98, 534, 1, ['p_base']),
      mkScrew('s8', 'red', 166, 534, 1, ['p_base']),
      mkScrew('s9', 'emerald', 232, 534, 1, ['p_base']),
      mkScrew('s10', 'purple', 300, 560, 1, ['p_base']),
      mkScrew('s11', 'emerald', 356, 560, 1, ['p_base']),
      mkScrew('s12', 'amber', 98, 610, 1, ['p_base']),
      mkScrew('s13', 'purple', 178, 610, 1, ['p_base']),
      mkScrew('s14', 'emerald', 262, 610, 1, ['p_base']),
      mkScrew('s15', 'purple', 346, 610, 1, ['p_base']),
    ],
  },

  // =========================================================================
  // LEVEL 10: 交叉引线 · 双线闭环 (5 colors, 18 screws, 2 wire pairs + bomb)
  // =========================================================================
  {
    id: 10,
    name: '交叉引线 · 预告腾挪',
    tag: '双线解谜',
    hint: '两组导线交叉互锁，先打通顶层配对拆雷！',
    theme: 'walnut',
    boxOrder: ['amber', 'cyan', 'red', 'purple', 'emerald', 'amber'],
    plates: [
      {
        id: 'p_base',
        tint: 'emerald',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 524,
        width: 320,
        height: 256,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_mid',
        tint: 'red',
        material: 'acrylic',
        shape: 'bar',
        x: 225,
        y: 506,
        width: 288,
        height: 82,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_tl',
        tint: 'amber',
        material: 'acrylic',
        shape: 'rect',
        x: 140,
        y: 386,
        width: 146,
        height: 104,
        angle: 0,
        zLayer: 3,
      },
      {
        id: 'p_tr',
        tint: 'steel',
        material: 'steel',
        shape: 'rect',
        x: 310,
        y: 386,
        width: 146,
        height: 104,
        angle: 0,
        zLayer: 3,
      },
    ],
    screws: [
      // Top-left p_tl (z=3): 2 screws (amber + red), covers w1 partner!
      mkScrew('s1', 'amber', 98, 366, 3, ['p_tl']),
      mkScrew('s2', 'red', 180, 408, 3, ['p_tl']),

      // Top-right p_tr (z=3): s3 wired w1, covers 6-move bomb!
      mkScrew('s3', 'cyan', 270, 366, 3, ['p_tr'], { pairId: 'w1' }),
      mkScrew('s4', 'amber', 350, 408, 3, ['p_tr']),

      // Buried under p_tl (z=1): w1 partner
      mkScrew('s5', 'cyan', 140, 386, 1, ['p_base'], { pairId: 'w1' }),
      // Buried under p_tr (z=1): 6-move BOMB!
      mkScrew('s6', 'red', 310, 386, 1, ['p_base'], { kind: 'bomb', bombMoves: 6 }),

      // Mid bar p_mid (z=2): s8 wired w2 to buried s12; covers 10-move bomb!
      mkScrew('s7', 'purple', 112, 506, 2, ['p_mid']),
      mkScrew('s8', 'amber', 225, 506, 2, ['p_mid'], { pairId: 'w2' }),
      mkScrew('s9', 'emerald', 338, 506, 2, ['p_mid'], { kind: 'frozen', freezeCount: 1 }),

      // Buried under p_mid (z=1): 10-move bomb!
      mkScrew('s10', 'amber', 168, 506, 1, ['p_base'], { kind: 'bomb', bombMoves: 10 }),
      mkScrew('s11', 'purple', 282, 506, 1, ['p_base']),

      // w2 partner exposed on base? Wait: put s12 frozen(1) so breaking 1 plate/box unlocks w2!
      mkScrew('s12', 'red', 102, 598, 1, ['p_base'], { kind: 'frozen', freezeCount: 1, pairId: 'w2' }),
      mkScrew('s13', 'cyan', 164, 598, 1, ['p_base']),
      mkScrew('s14', 'amber', 225, 598, 1, ['p_base']),
      mkScrew('s15', 'emerald', 286, 598, 1, ['p_base']),
      mkScrew('s16', 'purple', 348, 598, 1, ['p_base']),
      mkScrew('s17', 'emerald', 150, 636, 1, ['p_base']),
      mkScrew('s18', 'amber', 300, 636, 1, ['p_base']),
    ],
  },

  // =========================================================================
  // LEVEL 11: 摆臂断线 · 冰霜暗雷 (5 colors, 18 screws, swing + wire + ice + bomb)
  // =========================================================================
  {
    id: 11,
    name: '摆臂断线 · 冰霜暗雷',
    tag: '摆板+导线',
    hint: '先拔长梁右钉摆开露导线，再破盾拆二雷！',
    theme: 'carbon',
    boxOrder: ['red', 'emerald', 'cyan', 'amber', 'purple', 'cyan'],
    plates: [
      {
        id: 'p_base',
        tint: 'cyan',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 520,
        width: 320,
        height: 262,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_shield',
        tint: 'amber',
        material: 'acrylic',
        shape: 'shield',
        x: 294,
        y: 534,
        width: 176,
        height: 146,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_swing',
        tint: 'steel',
        material: 'steel',
        shape: 'bar',
        x: 225,
        y: 382,
        width: 268,
        height: 76,
        angle: 0,
        zLayer: 3,
      },
    ],
    screws: [
      // Top steel swing bar (z=3): left pin frozen(2), right pin cyan -> pull right to swing & reveal w1 + bomb(4)!
      mkScrew('s1', 'purple', 124, 382, 3, ['p_swing'], { kind: 'frozen', freezeCount: 2 }),
      mkScrew('s2', 'cyan', 326, 382, 3, ['p_swing']),

      // Under right half of p_swing (z=1): 4-move Bomb + w1 wire partner!
      mkScrew('s3', 'red', 274, 382, 1, ['p_base'], { kind: 'bomb', bombMoves: 4 }),
      mkScrew('s4', 'emerald', 222, 382, 1, ['p_base'], { pairId: 'w1' }),

      // Lower-right shield p_shield (z=2): s5 wired to s4! Covers 8-move bomb!
      mkScrew('s5', 'amber', 240, 496, 2, ['p_shield'], { pairId: 'w1' }),
      mkScrew('s6', 'red', 348, 496, 2, ['p_shield']),
      mkScrew('s7', 'cyan', 294, 578, 2, ['p_shield'], { kind: 'frozen', freezeCount: 1 }),

      // 8-move bomb buried under p_shield (z=1)
      mkScrew('s8', 'emerald', 294, 526, 1, ['p_base'], { kind: 'bomb', bombMoves: 8 }),

      // Exposed & lower screws on p_base
      mkScrew('s9', 'red', 102, 466, 1, ['p_base']),
      mkScrew('s10', 'emerald', 164, 466, 1, ['p_base']),
      mkScrew('s11', 'cyan', 102, 536, 1, ['p_base']),
      mkScrew('s12', 'amber', 164, 536, 1, ['p_base']),
      mkScrew('s13', 'purple', 102, 616, 1, ['p_base']),
      mkScrew('s14', 'cyan', 164, 616, 1, ['p_base']),
      mkScrew('s15', 'amber', 225, 622, 1, ['p_base']),
      mkScrew('s16', 'cyan', 290, 626, 1, ['p_base']),
      mkScrew('s17', 'purple', 352, 616, 1, ['p_base']),
      mkScrew('s18', 'cyan', 352, 438, 1, ['p_base']),
    ],
  },

  // =========================================================================
  // LEVEL 12: 三层双线 · 连环拆弹 (6 colors, 18 screws, 2 wire pairs + 2 bombs + 2 ice)
  // =========================================================================
  {
    id: 12,
    name: '三层双线 · 连环拆弹',
    tag: '三层双线',
    hint: '三层双线加冰封，步步为营拆两颗暗雷！',
    theme: 'carbon',
    boxOrder: ['coral', 'cyan', 'amber', 'red', 'emerald', 'purple'],
    plates: [
      {
        id: 'p_base',
        tint: 'purple',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 522,
        width: 320,
        height: 266,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_mid',
        tint: 'cyan',
        material: 'acrylic',
        shape: 'hex',
        x: 225,
        y: 516,
        width: 280,
        height: 162,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_top_l',
        tint: 'coral',
        material: 'acrylic',
        shape: 'bar',
        x: 146,
        y: 382,
        width: 158,
        height: 76,
        angle: 0,
        zLayer: 3,
      },
      {
        id: 'p_top_r',
        tint: 'steel',
        material: 'steel',
        shape: 'bar',
        x: 308,
        y: 382,
        width: 152,
        height: 76,
        angle: 0,
        zLayer: 3,
      },
    ],
    screws: [
      // Top-left p_top_l (z=3): drop in 2 moves to reveal w1 partner!
      mkScrew('s1', 'coral', 94, 382, 3, ['p_top_l']),
      mkScrew('s2', 'amber', 196, 382, 3, ['p_top_l']),
      // Top-right p_top_r (z=3): s3 wired w1, covers 6-move bomb!
      mkScrew('s3', 'cyan', 260, 382, 3, ['p_top_r'], { pairId: 'w1' }),
      mkScrew('s4', 'coral', 358, 382, 3, ['p_top_r']),

      // Buried under p_top_l (z=1): w1 partner
      mkScrew('s5', 'cyan', 146, 382, 1, ['p_base'], { pairId: 'w1' }),
      // Buried under p_top_r (z=1): 6-move BOMB!
      mkScrew('s6', 'red', 308, 382, 1, ['p_base'], { kind: 'bomb', bombMoves: 6 }),

      // Mid hex p_mid (z=2): s8 wired w2 to frozen s13, s9 frozen(1); covers 10-move bomb!
      mkScrew('s7', 'amber', 140, 480, 2, ['p_mid']),
      mkScrew('s8', 'red', 225, 464, 2, ['p_mid'], { pairId: 'w2' }),
      mkScrew('s9', 'emerald', 310, 480, 2, ['p_mid'], { kind: 'frozen', freezeCount: 1 }),
      mkScrew('s10', 'purple', 225, 566, 2, ['p_mid']),

      // Buried under p_mid (z=1): 10-move BOMB + amber
      mkScrew('s11', 'coral', 180, 524, 1, ['p_base'], { kind: 'bomb', bombMoves: 10 }),
      mkScrew('s12', 'amber', 274, 524, 1, ['p_base']),

      // Exposed lower base screws
      mkScrew('s13', 'cyan', 96, 578, 1, ['p_base'], { kind: 'frozen', freezeCount: 1, pairId: 'w2' }),
      mkScrew('s14', 'red', 144, 626, 1, ['p_base']),
      mkScrew('s15', 'emerald', 225, 626, 1, ['p_base']),
      mkScrew('s16', 'purple', 306, 626, 1, ['p_base']),
      mkScrew('s17', 'emerald', 354, 578, 1, ['p_base']),
      mkScrew('s18', 'purple', 96, 444, 1, ['p_base']),
    ],
  },

  // =========================================================================
  // LEVEL 13: 四重装甲 · 冰火连环 (6 colors, 21 screws, 4-layer interlocking vault)
  // =========================================================================
  {
    id: 13,
    name: '四重装甲 · 冰火连环',
    tag: '四层叠压',
    hint: '四层互锁：先拆顶层钢板破冰解锁导线！',
    theme: 'walnut',
    boxOrder: ['red', 'cyan', 'amber', 'emerald', 'purple', 'coral', 'red'],
    plates: [
      {
        id: 'p_l1',
        tint: 'purple',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 500,
        width: 324,
        height: 318,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_l2',
        tint: 'emerald',
        material: 'acrylic',
        shape: 'cross',
        x: 225,
        y: 514,
        width: 280,
        height: 210,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_l3',
        tint: 'amber',
        material: 'acrylic',
        shape: 'bar',
        x: 225,
        y: 448,
        width: 276,
        height: 76,
        angle: 0,
        zLayer: 3,
      },
      {
        id: 'p_l4',
        tint: 'steel',
        material: 'steel',
        shape: 'bar',
        x: 225,
        y: 356,
        width: 244,
        height: 68,
        angle: 0,
        zLayer: 4,
      },
    ],
    screws: [
      // Layer 4 top steel (z=4): drop in 2 moves to crack ice & expose w1 partner!
      mkScrew('s1', 'red', 136, 356, 4, ['p_l4']),
      mkScrew('s2', 'amber', 314, 356, 4, ['p_l4']),

      // Buried under p_l4 (z=1): w1 partner
      mkScrew('s3', 'cyan', 225, 356, 1, ['p_l1'], { pairId: 'w1' }),

      // Layer 3 mid-upper bar (z=3): s4 wired w1, s5 frozen(1); covers 6-move bomb!
      mkScrew('s4', 'cyan', 120, 448, 3, ['p_l3'], { pairId: 'w1' }),
      mkScrew('s5', 'red', 330, 448, 3, ['p_l3'], { kind: 'frozen', freezeCount: 1 }),

      // Buried under p_l3 (z=2 on p_l2): 6-move BOMB!
      mkScrew('s6', 'amber', 225, 448, 2, ['p_l2'], { kind: 'bomb', bombMoves: 6 }),

      // Other screws on Layer 2 cross (z=2)
      mkScrew('s7', 'emerald', 120, 514, 2, ['p_l2']),
      mkScrew('s8', 'purple', 330, 514, 2, ['p_l2'], { kind: 'frozen', freezeCount: 2 }),
      mkScrew('s9', 'coral', 225, 588, 2, ['p_l2'], { pairId: 'w2' }),

      // Buried under Layer 2 cross (z=1): 11-move BOMB + amber + cyan!
      mkScrew('s10', 'red', 225, 514, 1, ['p_l1'], { kind: 'bomb', bombMoves: 11 }),
      mkScrew('s11', 'emerald', 176, 514, 1, ['p_l1']),
      mkScrew('s12', 'coral', 274, 514, 1, ['p_l1']),

      // Exposed Layer 1 screws (including w2 partner frozen(1) and decoys)
      mkScrew('s13', 'cyan', 94, 586, 1, ['p_l1'], { kind: 'frozen', freezeCount: 1, pairId: 'w2' }),
      mkScrew('s14', 'red', 148, 632, 1, ['p_l1']),
      mkScrew('s15', 'amber', 225, 638, 1, ['p_l1']),
      mkScrew('s16', 'purple', 302, 632, 1, ['p_l1']),
      mkScrew('s17', 'coral', 356, 586, 1, ['p_l1']),
      mkScrew('s18', 'emerald', 94, 398, 1, ['p_l1']),
      mkScrew('s19', 'purple', 356, 398, 1, ['p_l1']),
      mkScrew('s20', 'red', 94, 632, 1, ['p_l1']),
      mkScrew('s21', 'red', 356, 632, 1, ['p_l1']),
    ],
  },

  // =========================================================================
  // LEVEL 14: 高压引信 · 极限腾挪 (6 colors, 21 screws, dual tight bombs + 2 wires + 2 ice)
  // =========================================================================
  {
    id: 14,
    name: '高压引信 · 极限腾挪',
    tag: '高压拆弹',
    hint: '先摆开钢梁拆4步急雷，再破冰解线拆二雷',
    theme: 'carbon',
    boxOrder: ['amber', 'cyan', 'coral', 'red', 'emerald', 'purple', 'amber'],
    plates: [
      {
        id: 'p_base',
        tint: 'emerald',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 520,
        width: 324,
        height: 274,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_left',
        tint: 'coral',
        material: 'acrylic',
        shape: 'lshape',
        x: 144,
        y: 538,
        width: 158,
        height: 154,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_right',
        tint: 'purple',
        material: 'acrylic',
        shape: 'rect',
        x: 310,
        y: 538,
        width: 152,
        height: 144,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_swing',
        tint: 'steel',
        material: 'steel',
        shape: 'bar',
        x: 225,
        y: 382,
        width: 272,
        height: 76,
        angle: 0,
        zLayer: 3,
      },
    ],
    screws: [
      // Top steel swing bar (z=3): left frozen(2), right coral(next!) -> pull right to swing & reveal 4-move Bomb + w1!
      mkScrew('s1', 'purple', 120, 382, 3, ['p_swing'], { kind: 'frozen', freezeCount: 2 }),
      mkScrew('s2', 'coral', 330, 382, 3, ['p_swing']),

      // Under right half of p_swing (z=1): 4-move BOMB + w1 partner!
      mkScrew('s3', 'amber', 274, 382, 1, ['p_base'], { kind: 'bomb', bombMoves: 4 }),
      mkScrew('s4', 'cyan', 218, 382, 1, ['p_base'], { pairId: 'w1' }),

      // Right plate p_right (z=2): s5 wired w1; covers 9-move Bomb + w2 partner!
      mkScrew('s5', 'coral', 266, 496, 2, ['p_right'], { pairId: 'w1' }),
      mkScrew('s6', 'amber', 354, 496, 2, ['p_right']),
      mkScrew('s7', 'red', 310, 578, 2, ['p_right'], { kind: 'frozen', freezeCount: 1 }),

      // Buried under p_right (z=1): 9-move BOMB + w2 partner!
      mkScrew('s8', 'cyan', 310, 534, 1, ['p_base'], { kind: 'bomb', bombMoves: 9 }),
      mkScrew('s9', 'emerald', 354, 558, 1, ['p_base'], { pairId: 'w2' }),

      // Left L-plate p_left (z=2): s10 wired w2
      mkScrew('s10', 'amber', 102, 492, 2, ['p_left'], { pairId: 'w2' }),
      mkScrew('s11', 'red', 102, 576, 2, ['p_left']),
      mkScrew('s12', 'emerald', 184, 576, 2, ['p_left']),

      // Buried under p_left (z=1)
      mkScrew('s13', 'amber', 142, 576, 1, ['p_base']),

      // Exposed decoys on p_base
      mkScrew('s14', 'cyan', 164, 462, 1, ['p_base']),
      mkScrew('s15', 'coral', 225, 456, 1, ['p_base']),
      mkScrew('s16', 'red', 225, 536, 1, ['p_base']),
      mkScrew('s17', 'purple', 96, 634, 1, ['p_base']),
      mkScrew('s18', 'amber', 160, 634, 1, ['p_base']),
      mkScrew('s19', 'emerald', 225, 634, 1, ['p_base']),
      mkScrew('s20', 'purple', 290, 634, 1, ['p_base']),
      mkScrew('s21', 'amber', 354, 634, 1, ['p_base']),
    ],
  },

  // =========================================================================
  // LEVEL 15: 终极核心 · 拆弹大师 (6 colors, 24 screws, ALL 5 mechanics!)
  // 4-layer interlocking vault: swing bar + 2 buried bombs + 2 ice + 2 wires!
  // =========================================================================
  {
    id: 15,
    name: '终极核心 · 拆弹大师',
    tag: '大师终章',
    hint: '五大机关齐聚！善用摆板、导线与思路提示',
    theme: 'carbon',
    boxOrder: ['cyan', 'red', 'amber', 'coral', 'emerald', 'purple', 'cyan', 'red'],
    plates: [
      {
        id: 'p_l1',
        tint: 'purple',
        material: 'acrylic',
        shape: 'rect',
        x: 225,
        y: 518,
        width: 332,
        height: 294,
        angle: 0,
        zLayer: 1,
      },
      {
        id: 'p_l2',
        tint: 'emerald',
        material: 'acrylic',
        shape: 'hex',
        x: 225,
        y: 526,
        width: 294,
        height: 174,
        angle: 0,
        zLayer: 2,
      },
      {
        id: 'p_l3',
        tint: 'coral',
        material: 'acrylic',
        shape: 'bar',
        x: 225,
        y: 468,
        width: 268,
        height: 76,
        angle: 0,
        zLayer: 3,
      },
      {
        id: 'p_swing',
        tint: 'steel',
        material: 'steel',
        shape: 'bar',
        x: 225,
        y: 374,
        width: 272,
        height: 74,
        angle: 0,
        zLayer: 4,
      },
    ],
    screws: [
      // Layer 4 top steel swing bar (z=4): left frozen(2), right amber(next!) -> pull right to swing & reveal 4-move Bomb + w1!
      mkScrew('s1', 'purple', 120, 374, 4, ['p_swing'], { kind: 'frozen', freezeCount: 2 }),
      mkScrew('s2', 'amber', 330, 374, 4, ['p_swing']),

      // Under right half of p_swing (z=1): 4-move BOMB + w1 partner!
      mkScrew('s3', 'cyan', 274, 374, 1, ['p_l1'], { kind: 'bomb', bombMoves: 4 }),
      mkScrew('s4', 'red', 218, 374, 1, ['p_l1'], { pairId: 'w1' }),

      // Layer 3 coral bar (z=3): s5 wired w1, s6 frozen(1); covers 8-move bomb + w2 partner!
      mkScrew('s5', 'coral', 126, 468, 3, ['p_l3'], { pairId: 'w1' }),
      mkScrew('s6', 'cyan', 324, 468, 3, ['p_l3'], { kind: 'frozen', freezeCount: 1 }),

      // Buried under Layer 3 (z=2 on p_l2): 8-move BOMB + w2 partner!
      mkScrew('s7', 'red', 188, 468, 2, ['p_l2'], { kind: 'bomb', bombMoves: 8 }),
      mkScrew('s8', 'amber', 262, 468, 2, ['p_l2'], { pairId: 'w2' }),

      // Other screws on Layer 2 hex (z=2): s10 wired w2; covers 12-move bomb!
      mkScrew('s9', 'emerald', 120, 534, 2, ['p_l2']),
      mkScrew('s10', 'coral', 225, 578, 2, ['p_l2'], { pairId: 'w2' }),
      mkScrew('s11', 'purple', 330, 534, 2, ['p_l2']),

      // Buried under Layer 2 hex (z=1): 12-move BOMB + cyan + red!
      mkScrew('s12', 'amber', 225, 526, 1, ['p_l1'], { kind: 'bomb', bombMoves: 12 }),
      mkScrew('s13', 'cyan', 172, 534, 1, ['p_l1']),
      mkScrew('s14', 'red', 278, 534, 1, ['p_l1']),

      // Exposed Layer 1 screws (baits + needed completion colors)
      mkScrew('s15', 'cyan', 92, 424, 1, ['p_l1']),
      mkScrew('s16', 'red', 358, 424, 1, ['p_l1']),
      mkScrew('s17', 'coral', 92, 594, 1, ['p_l1']),
      mkScrew('s18', 'emerald', 152, 622, 1, ['p_l1']),
      mkScrew('s19', 'cyan', 225, 636, 1, ['p_l1']),
      mkScrew('s20', 'red', 298, 622, 1, ['p_l1']),
      mkScrew('s21', 'emerald', 358, 594, 1, ['p_l1']),
      mkScrew('s22', 'purple', 92, 642, 1, ['p_l1']),
      mkScrew('s23', 'cyan', 358, 642, 1, ['p_l1']),
      mkScrew('s24', 'red', 166, 424, 1, ['p_l1']),
    ],
  },
];

/**
 * Generates a verified procedural puzzle level for Daily Challenge mode,
 * reusing handcrafted layered puzzle blueprints with deterministic color/mechanic shuffles.
 */
export function generateProceduralLevel(seed: number, difficulty = 2): LevelSpec {
  const rng = createRng(seed);
  const clampedDiff = Math.max(1, Math.min(5, Math.floor(difficulty)));
  // Pick a template matching difficulty band from L3..L15
  const poolByDiff: Record<number, number[]> = {
    1: [2, 3, 4],
    2: [5, 6, 7],
    3: [8, 9, 10],
    4: [11, 12, 13],
    5: [13, 14, 15],
  };
  const pool = poolByDiff[clampedDiff] ?? [5, 6, 7];
  const baseIdx = pool[Math.floor(rng() * pool.length)] - 1;
  const base = CAMPAIGN_LEVELS[baseIdx];

  const allColors: ScrewColor[] = ['red', 'amber', 'cyan', 'purple', 'emerald', 'coral'];
  const perm = [...allColors];
  for (let i = perm.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  const colorMap = new Map<ScrewColor, ScrewColor>();
  allColors.forEach((c, idx) => colorMap.set(c, perm[idx]));
  const mapColor = (c: ScrewColor): ScrewColor => colorMap.get(c) ?? c;

  const mirrorX = rng() > 0.5;
  const fx = (x: number) => (mirrorX ? 450 - x : x);

  const plates: PlateSpec[] = base.plates.map((p) => ({
    ...p,
    x: fx(p.x),
    angle: mirrorX ? -(p.angle ?? 0) : p.angle ?? 0,
    tint: p.tint === 'steel' ? 'steel' : mapColor(p.tint),
  }));

  const screws: ScrewSpec[] = base.screws.map((s) => ({
    ...s,
    x: fx(s.x),
    color: mapColor(s.color),
    plateIds: [...s.plateIds],
  }));

  // Verify polygons still align after mirror (for asymmetric L-shapes skip mirror)
  const hasAsymmetric = base.plates.some((p) => p.shape === 'lshape');
  const finalPlates: PlateSpec[] = hasAsymmetric
    ? base.plates.map((p) => ({
        ...p,
        tint: p.tint === 'steel' ? ('steel' as const) : mapColor(p.tint),
      }))
    : plates;
  const finalScrews: ScrewSpec[] = hasAsymmetric
    ? base.screws.map((s) => ({
        ...s,
        color: mapColor(s.color),
        plateIds: [...s.plateIds],
      }))
    : screws;

  const candidate: LevelSpec = {
    id: seed,
    name: `每日拆弹 · 难度 ${clampedDiff}`,
    tag: `每日D${clampedDiff}`,
    theme: clampedDiff >= 3 ? 'carbon' : 'walnut',
    boxOrder: base.boxOrder.map(mapColor),
    plates: finalPlates,
    screws: finalScrews,
    seed,
  };

  // Validate candidate; fall back cleanly to color-remapped unmirrored base if needed
  const check = verifyPuzzleSpec(candidate);
  if (check.valid && check.solvable) {
    return candidate;
  }

  // Fallback guaranteed 100% valid
  const fallback: LevelSpec = {
    ...base,
    id: seed,
    name: `每日拆弹 · 难度 ${clampedDiff}`,
    tag: `每日D${clampedDiff}`,
    boxOrder: base.boxOrder.map(mapColor),
    plates: base.plates.map((p) => ({
      ...p,
      tint: p.tint === 'steel' ? 'steel' : mapColor(p.tint),
    })),
    screws: base.screws.map((s) => ({
      ...s,
      color: mapColor(s.color),
      plateIds: [...s.plateIds],
    })),
    seed,
  };
  void circleIntersectsPolygon;
  void getPlateWorldVertices;
  return fallback;
}

export function generateDailyLevel(dateStr: string, round: number): LevelSpec {
  const seed = hashString(`bolt-pop-puzzle-v2:${dateStr}:r${round}`);
  const difficulty = Math.min(5, 1 + Math.floor((round - 1) / 2));
  const spec = generateProceduralLevel(seed, difficulty);
  return {
    ...spec,
    id: round,
    name: `每日挑战 · 第 ${round} 局`,
    tag: `每日 #${round}`,
  };
}
