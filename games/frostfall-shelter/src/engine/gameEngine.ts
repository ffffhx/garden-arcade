import type {
  DayWorldState,
  FacilityId,
  FailReason,
  GameState,
  KnockOffer,
  NightShelterState,
  ResourceId,
  SfxEvent,
  ShelterSurvivor,
} from '../types.ts';
import {
  DAY_CONFIGS,
  DAY_WORLD_H,
  DAY_WORLD_W,
  LOGICAL_H,
  LOGICAL_W,
  NIGHT_LAYOUT,
  UPGRADE_COSTS,
  createDayObstacles,
  createDayPois,
} from './config.ts';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export interface EngineListener {
  onSfx?: (event: SfxEvent) => void;
}

export class GameEngine {
  public state: GameState;
  private listener: EngineListener;
  private nextLootId = 1;
  private lowTempAlerted = false;
  private keys = new Set<string>();

  constructor(listener: EngineListener = {}) {
    this.listener = listener;
    this.state = this.createInitialState('TITLE');
  }

  private emitSfx(event: SfxEvent): void {
    this.listener.onSfx?.(event);
  }

  private createDayWorld(day: 1 | 2 | 3, maxBackpack = 7): DayWorldState {
    const shelterX = 490;
    const shelterY = 936;
    const doorX = 490;
    const doorY = 918;
    const startX = 490;
    const startY = 890;

    return {
      width: DAY_WORLD_W,
      height: DAY_WORLD_H,
      cameraX: clamp(startX - LOGICAL_W / 2, 0, DAY_WORLD_W - LOGICAL_W),
      cameraY: clamp(startY - LOGICAL_H / 2, 0, DAY_WORLD_H - LOGICAL_H),
      shelterX,
      shelterY,
      doorX,
      doorY,
      safeRadius: 88,
      player: {
        x: startX,
        y: startY,
        vx: 0,
        vy: 0,
        facing: -Math.PI / 2,
        stridePhase: 0,
        footstepAccum: 0,
        bodyTemp: 100,
        backpack: [],
        maxBackpack,
        gatherTargetId: null,
        gatherProgress: 0,
        inSafeZone: true,
        doorOpenTimer: 0,
        shiverPhase: 0,
      },
      pois: createDayPois(day),
      obstacles: createDayObstacles(),
      footprints: [],
      flyingLoot: [],
      moveTarget: null,
      joystick: {
        active: false,
        pointerId: null,
        originX: 0,
        originY: 0,
        curX: 0,
        curY: 0,
        dx: 0,
        dy: 0,
      },
      depositFlashTimer: 0,
      screenFrost: 0,
    };
  }

  private createInitialSurvivors(): ShelterSurvivor[] {
    return [
      {
        id: 'player',
        name: '你',
        coatColor: '#ff6b2b',
        scarfColor: '#ffd166',
        x: 204,
        y: 622,
        targetX: 204,
        targetY: 622,
        facing: 1,
        walkPhase: 0,
        health: 100,
        hunger: 82,
        warmth: 90,
        sick: false,
        coughTimer: 0,
        happyTimer: 0,
        shiverPhase: 0,
        idleTimer: 1.5,
        bubble: null,
      },
      {
        id: 'zhou',
        name: '老周',
        coatColor: '#4e89ae',
        scarfColor: '#e07a5f',
        x: 266,
        y: 624,
        targetX: 266,
        targetY: 624,
        facing: -1,
        walkPhase: 1.2,
        health: 100,
        hunger: 74,
        warmth: 85,
        sick: false,
        coughTimer: 0,
        happyTimer: 0,
        shiverPhase: 0.7,
        idleTimer: 2.2,
        bubble: null,
      },
      {
        id: 'yu',
        name: '小雨',
        coatColor: '#7a6ad8',
        scarfColor: '#f4a261',
        x: 324,
        y: 622,
        targetX: 324,
        targetY: 622,
        facing: -1,
        walkPhase: 2.5,
        health: 100,
        hunger: 78,
        warmth: 84,
        sick: false,
        coughTimer: 0,
        happyTimer: 0,
        shiverPhase: 1.4,
        idleTimer: 1.8,
        bubble: null,
      },
    ];
  }

  private createInitialNight(): NightShelterState {
    return {
      indoorTemp: 17,
      fireHeat: 68,
      coalBurstTimer: 0,
      bellowsCooldown: 0,
      bellowsAnim: 0,
      bellowsBoostTimer: 0,
      breaches: [
        {
          id: 'left_win',
          x: NIGHT_LAYOUT.leftWin.x,
          y: NIGHT_LAYOUT.leftWin.y,
          w: NIGHT_LAYOUT.leftWin.w,
          h: NIGHT_LAYOUT.leftWin.h,
          broken: false,
          damage: 0,
          hitsNeeded: 3,
          hitsDone: 0,
          hammerAnim: 0,
          crackSeed: 101,
        },
        {
          id: 'right_win',
          x: NIGHT_LAYOUT.rightWin.x,
          y: NIGHT_LAYOUT.rightWin.y,
          w: NIGHT_LAYOUT.rightWin.w,
          h: NIGHT_LAYOUT.rightWin.h,
          broken: false,
          damage: 0,
          hitsNeeded: 3,
          hitsDone: 0,
          hammerAnim: 0,
          crackSeed: 207,
        },
      ],
      survivors: this.createInitialSurvivors(),
      upgrades: { stove: 1, window: 1, bed: 1 },
      selectedFacility: null,
      knockOffer: null,
      knockSpawnedTonight: false,
      nextWaveTimer: 9,
      wavesTriggered: 0,
      stormGust: 0.25,
      freezeDangerTimer: 0,
      screenFrost: 0,
      screenShake: 0,
      drag: {
        active: false,
        pointerId: null,
        resource: null,
        x: 0,
        y: 0,
        hoverTarget: null,
      },
      particles: [],
      pops: [],
    };
  }

  private createInitialState(phase: 'TITLE' | 'DAY'): GameState {
    const cfg = DAY_CONFIGS[1];
    return {
      phase,
      day: 1,
      totalHours: 0,
      phaseElapsed: 0,
      phaseDuration: cfg.dayDurationSec,
      outdoorTemp: cfg.outdoorTemp,
      resources: {
        coal: 4,
        wood: 4,
        food: 3,
        meds: 1,
        tools: 1,
      },
      dayWorld: this.createDayWorld(1, 7),
      night: this.createInitialNight(),
      failReason: null,
      failDetail: '',
      rescueTimer: 0,
      transitionBanner:
        phase === 'DAY'
          ? { text: 'DAY 1 · 白天拾荒', sub: '-25°C · 赶在暴雪前带物资回铁门', timer: 2.6 }
          : null,
      muted: false,
      stats: {
        coalBurned: 0,
        woodUsed: 0,
        foodFed: 0,
        medsUsed: 0,
        lootCollected: 0,
        upgradesBuilt: 0,
        breachesRepaired: 0,
        tradesDone: 0,
        lowestOutdoorTemp: -25,
        lowestIndoorTemp: 17,
      },
    };
  }

  public startNewGame(): void {
    const muted = this.state.muted;
    this.keys.clear();
    this.lowTempAlerted = false;
    this.state = this.createInitialState('DAY');
    this.state.muted = muted;
    this.emitSfx('phase_day');
  }

  public setMuted(muted: boolean): void {
    this.state.muted = muted;
  }

  public setKey(code: string, down: boolean): void {
    if (down) this.keys.add(code);
    else this.keys.delete(code);
  }

  public setMoveTargetWorld(worldX: number, worldY: number): void {
    if (this.state.phase !== 'DAY') return;
    this.state.dayWorld.moveTarget = {
      x: clamp(worldX, 38, DAY_WORLD_W - 38),
      y: clamp(worldY, 55, DAY_WORLD_H - 55),
      pulse: 1,
    };
  }

  public clearMoveTarget(): void {
    this.state.dayWorld.moveTarget = null;
  }

  public updateJoystick(active: boolean, pointerId: number | null, ox: number, oy: number, cx: number, cy: number): void {
    const js = this.state.dayWorld.joystick;
    js.active = active;
    js.pointerId = pointerId;
    if (!active) {
      js.dx = 0;
      js.dy = 0;
      return;
    }
    js.originX = ox;
    js.originY = oy;
    const rawDx = cx - ox;
    const rawDy = cy - oy;
    const maxR = 54;
    const d = Math.hypot(rawDx, rawDy);
    if (d > maxR) {
      js.curX = ox + (rawDx / d) * maxR;
      js.curY = oy + (rawDy / d) * maxR;
      js.dx = rawDx / d;
      js.dy = rawDy / d;
    } else {
      js.curX = cx;
      js.curY = cy;
      js.dx = d > 6 ? rawDx / maxR : 0;
      js.dy = d > 6 ? rawDy / maxR : 0;
    }
    if (Math.hypot(js.dx, js.dy) > 0.12) {
      this.state.dayWorld.moveTarget = null;
    }
  }

  public enterNightEarly(): void {
    if (this.state.phase !== 'DAY') return;
    // Deposit anything in backpack if at safe zone
    if (this.state.dayWorld.player.inSafeZone && this.state.dayWorld.player.backpack.length > 0) {
      this.depositBackpack();
    }
    this.beginNight();
  }

  public beginNight(): void {
    const cfg = DAY_CONFIGS[this.state.day];
    this.state.phase = 'NIGHT';
    this.state.phaseElapsed = 0;
    this.state.phaseDuration = cfg.nightDurationSec;
    this.state.totalHours = (this.state.day - 1) * 24 + 12;
    this.state.outdoorTemp = cfg.outdoorTemp;
    this.state.stats.lowestOutdoorTemp = Math.min(this.state.stats.lowestOutdoorTemp, cfg.outdoorTemp);

    const n = this.state.night;
    n.selectedFacility = null;
    n.knockOffer = null;
    n.knockSpawnedTonight = false;
    n.wavesTriggered = 0;
    n.nextWaveTimer = this.state.day === 1 ? 6.5 : 4.5;
    n.stormGust = 0.3 + this.state.day * 0.18;
    n.freezeDangerTimer = 0;
    n.fireHeat = Math.max(n.fireHeat, 56);
    n.indoorTemp = Math.max(n.indoorTemp, 15);
    n.drag.active = false;
    n.drag.resource = null;
    n.drag.hoverTarget = null;

    for (const b of n.breaches) {
      b.broken = false;
      b.damage = 0;
      b.hitsDone = 0;
      b.hammerAnim = 0;
    }

    // Slight hunger drop entering night so feeding is naturally engaging
    for (const s of n.survivors) {
      s.hunger = clamp(s.hunger - (this.state.day === 1 ? 26 : 32), 18, 100);
      if (this.state.day >= 2 && s.id === 'yu' && !s.sick && Math.random() < cfg.feverChance) {
        s.sick = true;
      }
      if (this.state.day === 3 && s.id === 'zhou' && !s.sick && Math.random() < 0.55) {
        s.sick = true;
      }
    }

    const nightTitles: Record<1 | 2 | 3, [string, string]> = {
      1: ['NIGHT 1 · 守夜添火', '-25°C · 拖煤入炉 · 钉窗防风'],
      2: ['NIGHT 2 · 暴雪升级', '-55°C · 双窗冲击 · 留心成员发烧'],
      3: ['NIGHT 3 · 白色极寒决战', '-85°C · 熬到 72:00 救援抵达！'],
    };
    const [text, sub] = nightTitles[this.state.day];
    this.state.transitionBanner = { text, sub, timer: 2.8 };
    this.emitSfx('phase_night');
  }

  private beginNextDay(): void {
    const nextDay = (this.state.day + 1) as 2 | 3;
    const cfg = DAY_CONFIGS[nextDay];
    this.state.day = nextDay;
    this.state.phase = 'DAY';
    this.state.phaseElapsed = 0;
    this.state.phaseDuration = cfg.dayDurationSec;
    this.state.totalHours = (nextDay - 1) * 24;
    this.state.outdoorTemp = cfg.outdoorTemp;
    this.state.stats.lowestOutdoorTemp = Math.min(this.state.stats.lowestOutdoorTemp, cfg.outdoorTemp);
    this.lowTempAlerted = false;

    const maxBag = 7 + (this.state.night.upgrades.bed >= 2 ? 1 : 0) + (this.state.night.upgrades.stove >= 3 ? 1 : 0);
    this.state.dayWorld = this.createDayWorld(nextDay, maxBag);
    this.state.transitionBanner = {
      text: `DAY ${nextDay} · 暴雪拾荒`,
      sub: `${cfg.outdoorTemp}°C · 远端空投已刷新`,
      timer: 2.6,
    };
    this.emitSfx('phase_day');
  }

  public triggerVictory(): void {
    this.state.phase = 'VICTORY';
    this.state.totalHours = 72;
    this.state.rescueTimer = 0;
    this.state.transitionBanner = null;
    this.state.night.drag.active = false;
    this.state.night.pops = [];
    this.state.night.particles = [];
    for (const b of this.state.night.breaches) {
      b.broken = false;
      b.damage = 0;
    }
    this.emitSfx('victory_heli');
  }

  public triggerDefeat(reason: FailReason, detail: string): void {
    if (this.state.phase === 'DEFEAT' || this.state.phase === 'VICTORY') return;
    this.state.phase = 'DEFEAT';
    this.state.failReason = reason;
    this.state.failDetail = detail;
    this.state.transitionBanner = null;
    this.state.night.drag.active = false;
    this.state.dayWorld.screenFrost = 0.88;
    this.state.night.screenFrost = 0.88;
    this.emitSfx('defeat');
  }

  public step(rawDt: number): void {
    const dt = clamp(rawDt, 0.001, 0.05);

    if (this.state.transitionBanner) {
      this.state.transitionBanner.timer -= dt;
      if (this.state.transitionBanner.timer <= 0) {
        this.state.transitionBanner = null;
      }
    }

    if (this.state.phase === 'TITLE') {
      // Gentle ambient animation in background shelter
      this.state.night.fireHeat = 68 + Math.sin(performance.now() * 0.002) * 8;
      return;
    }

    if (this.state.phase === 'VICTORY') {
      this.state.rescueTimer += dt;
      return;
    }

    if (this.state.phase === 'DEFEAT') {
      this.state.night.screenFrost = Math.min(1, this.state.night.screenFrost + dt * 0.4);
      this.state.dayWorld.screenFrost = Math.min(1, this.state.dayWorld.screenFrost + dt * 0.4);
      return;
    }

    if (this.state.phase === 'DAY') {
      this.updateDay(dt);
    } else if (this.state.phase === 'NIGHT') {
      this.updateNight(dt);
    }
  }

  private depositBackpack(): void {
    const dw = this.state.dayWorld;
    const p = dw.player;
    if (p.backpack.length === 0) return;

    const items = [...p.backpack];
    p.backpack = [];
    p.doorOpenTimer = 1.5;
    dw.depositFlashTimer = 1.1;

    items.forEach((res, idx) => {
      this.state.resources[res] += 1;
      this.state.stats.lootCollected += 1;
      dw.flyingLoot.push({
        id: this.nextLootId++,
        resource: res,
        fromX: p.x + (Math.random() - 0.5) * 18,
        fromY: p.y - 16,
        toX: dw.doorX + (idx % 3 - 1) * 14,
        toY: dw.shelterY - 12,
        t: -idx * 0.05,
        duration: 0.42,
        space: 'world',
      });
    });

    this.emitSfx('stash_deposit');
  }

  private updateDay(dt: number): void {
    const s = this.state;
    const cfg = DAY_CONFIGS[s.day];
    const dw = s.dayWorld;
    const p = dw.player;

    s.phaseElapsed += dt;
    const progress = clamp(s.phaseElapsed / s.phaseDuration, 0, 1);
    s.totalHours = (s.day - 1) * 24 + progress * 12;

    if (dw.depositFlashTimer > 0) dw.depositFlashTimer = Math.max(0, dw.depositFlashTimer - dt);
    if (p.doorOpenTimer > 0) p.doorOpenTimer = Math.max(0, p.doorOpenTimer - dt);

    // 1. Movement input (keyboard + joystick + tap-to-walk)
    let ix = 0;
    let iy = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iy -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iy += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;

    if (ix !== 0 || iy !== 0) {
      const len = Math.hypot(ix, iy);
      ix /= len;
      iy /= len;
      dw.moveTarget = null;
    } else if (dw.joystick.active && Math.hypot(dw.joystick.dx, dw.joystick.dy) > 0.08) {
      ix = dw.joystick.dx;
      iy = dw.joystick.dy;
      dw.moveTarget = null;
    } else if (dw.moveTarget) {
      const dx = dw.moveTarget.x - p.x;
      const dy = dw.moveTarget.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d < 10) {
        dw.moveTarget = null;
      } else {
        ix = dx / d;
        iy = dy / d;
      }
      if (dw.moveTarget) {
        dw.moveTarget.pulse = (dw.moveTarget.pulse + dt * 2.2) % 1;
      }
    }

    const loadRatio = p.backpack.length / p.maxBackpack;
    const coldSlow = p.bodyTemp < 30 ? 0.78 : 1.0;
    const speed = 186 * (1 - loadRatio * 0.22) * coldSlow;
    p.vx = ix * speed;
    p.vy = iy * speed;

    const moveDist = Math.hypot(p.vx * dt, p.vy * dt);
    if (moveDist > 0.2) {
      p.x = clamp(p.x + p.vx * dt, 36, dw.width - 36);
      p.y = clamp(p.y + p.vy * dt, 58, dw.height - 52);
      p.facing = Math.atan2(p.vy, p.vx);
      p.stridePhase += dt * 13.5 * (1 - loadRatio * 0.15);
      p.footstepAccum += moveDist;

      // Soft collision with buildings & cars
      for (const obs of dw.obstacles) {
        if (obs.kind !== 'building' && obs.kind !== 'car') continue;
        const pad = 16;
        const closestX = clamp(p.x, obs.x, obs.x + obs.w);
        const closestY = clamp(p.y, obs.y, obs.y + obs.h);
        const dx = p.x - closestX;
        const dy = p.y - closestY;
        const d = Math.hypot(dx, dy);
        if (d < pad) {
          if (d > 0.001) {
            p.x += (dx / d) * (pad - d);
            p.y += (dy / d) * (pad - d);
          } else {
            p.y = obs.y + obs.h + pad;
          }
        }
      }

      // Soft collision with shelter back roof only so players approaching from the north street smoothly enter the warm porch
      const sLeft = dw.shelterX - 54;
      const sRight = dw.shelterX + 54;
      const sTop = dw.shelterY + 6;
      const sBot = dw.shelterY + 46;
      if (p.x > sLeft - 12 && p.x < sRight + 12 && p.y > sTop - 12 && p.y < sBot + 12) {
        const dyBot = Math.abs(p.y - (sBot + 12));
        const dyTop = Math.abs(p.y - (sTop - 12));
        const dxL = Math.abs(p.x - (sLeft - 12));
        const dxR = Math.abs(p.x - (sRight + 12));
        const m = Math.min(dyBot, dyTop, dxL, dxR);
        if (m === dyBot) p.y = sBot + 12;
        else if (m === dyTop) p.y = sTop - 12;
        else if (m === dxL) p.x = sLeft - 12;
        else p.x = sRight + 12;
      }

      // Emit snow footprints
      if (p.footstepAccum >= 24) {
        p.footstepAccum = 0;
        const side: -1 | 1 = dw.footprints.length % 2 === 0 ? -1 : 1;
        const perpX = -Math.sin(p.facing) * 5 * side;
        const perpY = Math.cos(p.facing) * 5 * side;
        dw.footprints.push({
          x: p.x + perpX,
          y: p.y + 8 + perpY,
          angle: p.facing,
          life: 7.5,
          maxLife: 7.5,
          side,
        });
        if (dw.footprints.length > 90) dw.footprints.shift();
        this.emitSfx('footstep');
      }
    }

    // Decay footprints
    for (let i = dw.footprints.length - 1; i >= 0; i--) {
      dw.footprints[i].life -= dt;
      if (dw.footprints[i].life <= 0) dw.footprints.splice(i, 1);
    }

    // 2. Safe zone & shelter deposit
    const distToDoor = dist(p.x, p.y, dw.doorX, dw.doorY);
    p.inSafeZone = distToDoor <= dw.safeRadius;

    if (p.inSafeZone) {
      p.bodyTemp = clamp(p.bodyTemp + 48 * dt, 0, 100);
      this.lowTempAlerted = false;
      if (p.backpack.length > 0) {
        this.depositBackpack();
      }
    } else {
      // Cold drains faster farther from shelter and as blizzard nears
      const distFactor = clamp(distToDoor / 720, 0, 1);
      const timeFactor = 1 + Math.pow(progress, 2.0) * 1.45;
      const overtimeMult = s.phaseElapsed >= s.phaseDuration ? 3.4 : 1.0;
      const drain = (2.1 + distFactor * 3.8) * cfg.coldDrainRate * timeFactor * overtimeMult * dt;
      p.bodyTemp = clamp(p.bodyTemp - drain, 0, 100);

      if (p.bodyTemp < 32 && !this.lowTempAlerted) {
        this.lowTempAlerted = true;
        this.emitSfx('alert_cold');
      }
      if (p.bodyTemp <= 0) {
        this.triggerDefeat('OUTDOOR_FREEZE', `在 -${Math.abs(cfg.outdoorTemp)}°C 暴雪中失温倒下`);
        return;
      }
    }

    p.shiverPhase += dt * (p.bodyTemp < 50 ? 22 : 6);
    const targetFrost = p.bodyTemp < 68 ? clamp((68 - p.bodyTemp) / 68, 0, 1) : 0;
    dw.screenFrost += (targetFrost - dw.screenFrost) * clamp(dt * 4, 0, 1);

    // 3. Auto-gather nearby POI
    let activePoi = null;
    if (p.backpack.length < p.maxBackpack) {
      for (const poi of dw.pois) {
        if (poi.charges <= 0) continue;
        if (dist(p.x, p.y, poi.x, poi.y) <= poi.radius + 16) {
          activePoi = poi;
          break;
        }
      }
    }

    if (activePoi) {
      if (p.gatherTargetId !== activePoi.id) {
        p.gatherTargetId = activePoi.id;
        p.gatherProgress = 0;
      }
      p.gatherProgress += dt / activePoi.gatherTime;
      if (p.gatherProgress >= 1) {
        p.gatherProgress = 0;
        activePoi.charges -= 1;

        const drops: ResourceId[] = [];
        for (let k = 0; k < activePoi.yieldPerCharge; k++) {
          drops.push(activePoi.resource);
        }
        if (activePoi.bonusDrops) {
          for (const b of activePoi.bonusDrops) {
            drops.push(b);
          }
        }

        let added = 0;
        for (const res of drops) {
          if (p.backpack.length >= p.maxBackpack) break;
          p.backpack.push(res);
          dw.flyingLoot.push({
            id: this.nextLootId++,
            resource: res,
            fromX: activePoi.x + (Math.random() - 0.5) * 20,
            fromY: activePoi.y - 8,
            toX: p.x,
            toY: p.y - 18,
            t: -added * 0.06,
            duration: 0.36,
            space: 'world',
          });
          added++;
        }
        if (added > 0) {
          this.emitSfx('loot_collect');
        }
      }
    } else {
      p.gatherTargetId = null;
      p.gatherProgress = 0;
    }

    // 4. Update flying loot animations
    for (let i = dw.flyingLoot.length - 1; i >= 0; i--) {
      const fl = dw.flyingLoot[i];
      fl.t += dt;
      if (fl.t >= fl.duration) {
        dw.flyingLoot.splice(i, 1);
      }
    }

    // 5. Smooth follow camera
    const targetCamX = clamp(p.x - LOGICAL_W / 2, 0, dw.width - LOGICAL_W);
    const targetCamY = clamp(p.y - LOGICAL_H * 0.48, 0, dw.height - LOGICAL_H);
    dw.cameraX += (targetCamX - dw.cameraX) * clamp(dt * 7.5, 0, 1);
    dw.cameraY += (targetCamY - dw.cameraY) * clamp(dt * 7.5, 0, 1);

    // 6. Day countdown completion -> transition to night when safe
    if (s.phaseElapsed >= s.phaseDuration && p.inSafeZone) {
      this.beginNight();
    }
  }

  private updateNight(dt: number): void {
    const s = this.state;
    const cfg = DAY_CONFIGS[s.day];
    const n = s.night;

    s.phaseElapsed += dt;
    const progress = clamp(s.phaseElapsed / s.phaseDuration, 0, 1);
    s.totalHours = (s.day - 1) * 24 + 12 + progress * 12;

    // Timers decay
    if (n.coalBurstTimer > 0) n.coalBurstTimer = Math.max(0, n.coalBurstTimer - dt);
    if (n.bellowsCooldown > 0) n.bellowsCooldown = Math.max(0, n.bellowsCooldown - dt);
    if (n.bellowsAnim > 0) n.bellowsAnim = Math.max(0, n.bellowsAnim - dt * 3.5);
    if (n.bellowsBoostTimer > 0) n.bellowsBoostTimer = Math.max(0, n.bellowsBoostTimer - dt);
    if (n.screenShake > 0) n.screenShake = Math.max(0, n.screenShake - dt * 2.6);
    n.stormGust += (cfg.snowIntensity * 0.45 - n.stormGust) * clamp(dt * 1.4, 0, 1);

    // 1. Stove & thermal physics
    const stovePower = n.upgrades.stove === 3 ? 1.55 : n.upgrades.stove === 2 ? 1.28 : 1.0;
    const stoveEconomy = n.upgrades.stove === 3 ? 0.72 : n.upgrades.stove === 2 ? 0.85 : 1.0;
    const winInsul = n.upgrades.window === 3 ? 0.56 : n.upgrades.window === 2 ? 0.78 : 1.0;

    const burnRate = (3.4 + s.day * 0.65) * stoveEconomy;
    n.fireHeat = clamp(n.fireHeat - burnRate * dt, 0, 100);

    let brokenCount = 0;
    for (const b of n.breaches) {
      if (b.hammerAnim > 0) b.hammerAnim = Math.max(0, b.hammerAnim - dt * 4.5);
      if (b.broken) {
        brokenCount++;
        // Emit freezing white mist into the room from cracked window
        if (Math.random() < dt * 16) {
          const dir = b.id === 'left_win' ? 1 : -1;
          n.particles.push({
            x: b.id === 'left_win' ? b.x + b.w : b.x,
            y: b.y + 18 + Math.random() * (b.h - 36),
            vx: dir * (48 + Math.random() * 55),
            vy: (Math.random() - 0.3) * 28,
            size: 12 + Math.random() * 14,
            color: 'rgba(186, 232, 255, 0.55)',
            life: 0.9,
            maxLife: 0.9,
            kind: 'mist',
          });
        }
      }
    }

    // Ambient sparks from furnace when burning
    if (n.fireHeat > 15 && Math.random() < dt * (3 + n.fireHeat * 0.08)) {
      n.particles.push({
        x: NIGHT_LAYOUT.stove.x + 28 + Math.random() * 40,
        y: NIGHT_LAYOUT.stove.y + 18,
        vx: (Math.random() - 0.5) * 26,
        vy: -(34 + Math.random() * 48),
        size: 2 + Math.random() * 2.5,
        color: Math.random() < 0.5 ? '#ffbe4f' : '#ff6b2b',
        life: 0.75,
        maxLife: 0.75,
        kind: 'spark',
      });
    }

    const heatTarget =
      (n.fireHeat / 100) * 32 * stovePower +
      (n.bellowsBoostTimer > 0 ? 5.5 : 0) +
      (n.coalBurstTimer > 0 ? 4.0 : 0);
    const coldPull = (6.8 + cfg.nightColdPull * 7.2) * winInsul + brokenCount * (8.5 + s.day * 2.4);
    const equilibriumTemp = clamp(heatTarget - coldPull + 6, -24, 30);
    const thermalSpeed = brokenCount > 0 ? 0.34 : 0.22;
    n.indoorTemp += (equilibriumTemp - n.indoorTemp) * clamp(dt * thermalSpeed * 3.2, 0, 1);
    s.stats.lowestIndoorTemp = Math.min(s.stats.lowestIndoorTemp, n.indoorTemp);

    const targetFrost = n.indoorTemp < 11 ? clamp((11 - n.indoorTemp) / 17, 0, 1) : 0;
    n.screenFrost += (targetFrost - n.screenFrost) * clamp(dt * 3, 0, 1);

    // Freeze danger check
    if (n.indoorTemp <= 0) {
      const rate = n.indoorTemp <= -8 ? 1.8 : 1.0;
      n.freezeDangerTimer += dt * rate;
      if (n.freezeDangerTimer >= 10) {
        this.triggerDefeat('INDOOR_FREEZE', `室内跌至 ${n.indoorTemp.toFixed(0)}°C，避难所彻底封冻`);
        return;
      }
    } else {
      n.freezeDangerTimer = Math.max(0, n.freezeDangerTimer - dt * 1.4);
    }

    // 2. Blizzard waves & window breaches
    n.nextWaveTimer -= dt;
    if (n.nextWaveTimer <= 0 && s.phaseElapsed < s.phaseDuration - 4) {
      n.nextWaveTimer = cfg.stormWaveInterval * (0.85 + Math.random() * 0.28);
      n.wavesTriggered += 1;
      n.stormGust = 1.0;

      const intact = n.breaches.filter((b) => !b.broken);
      if (intact.length > 0 && brokenCount < cfg.maxSimultaneousBreaches) {
        const pick = intact[Math.floor(Math.random() * intact.length)];
        this.crackWindow(pick.id);
      }

      // Chance of sudden fever on Day 2 & 3 during storm waves
      if (s.day >= 2) {
        const healthy = n.survivors.filter((sv) => !sv.sick && sv.id !== 'player');
        if (healthy.length > 0 && Math.random() < cfg.feverChance * 0.45) {
          const target = healthy[Math.floor(Math.random() * healthy.length)];
          target.sick = true;
          this.spawnPop(target.x, target.y - 68, '🤒 发烧!', '#ff7676');
        }
      }
    }

    // 3. Minimal icon-only door knock event (Night 1 & Night 2)
    if (!n.knockSpawnedTonight && s.day <= 2 && progress >= 0.36 && progress <= 0.65) {
      n.knockSpawnedTonight = true;
      this.spawnKnockOffer();
    }
    if (n.knockOffer) {
      n.knockOffer.timer -= dt;
      if (n.knockOffer.timer <= 0) {
        n.knockOffer = null;
      }
    }

    // 4. Survivors AI & needs
    const bedBonus = n.upgrades.bed === 3 ? 1.55 : n.upgrades.bed === 2 ? 1.28 : 1.0;
    for (const sv of n.survivors) {
      sv.hunger = clamp(sv.hunger - (1.05 + s.day * 0.12) * dt, 0, 100);
      const warmthTarget = clamp((n.indoorTemp + 6) * 4.2, 0, 100);
      sv.warmth += (warmthTarget - sv.warmth) * clamp(dt * 0.9, 0, 1);

      if (sv.happyTimer > 0) sv.happyTimer = Math.max(0, sv.happyTimer - dt);
      if (sv.coughTimer > 0) sv.coughTimer = Math.max(0, sv.coughTimer - dt);
      sv.shiverPhase += dt * (n.indoorTemp < 10 ? 20 : 5);

      let hpDelta = 0;
      if (sv.sick) {
        hpDelta -= 2.1 / bedBonus;
        if (Math.random() < dt * 0.5) sv.coughTimer = 0.6;
      }
      if (n.indoorTemp < 4) hpDelta -= (4 - n.indoorTemp) * 0.28;
      if (sv.hunger < 16) hpDelta -= 1.6;
      if (!sv.sick && n.indoorTemp >= 11 && sv.hunger >= 35) {
        hpDelta += 1.4 * bedBonus;
      }
      sv.health = clamp(sv.health + hpDelta * dt, 0, 100);

      if (sv.health <= 0) {
        this.triggerDefeat('SURVIVOR_LOST', `${sv.name} 未能撑过极寒之夜`);
        return;
      }

      // Status icon bubble priority
      if (sv.sick) sv.bubble = 'meds';
      else if (sv.hunger < 48) sv.bubble = 'food';
      else if (n.indoorTemp < 6) sv.bubble = 'cold';
      else sv.bubble = null;

      // Wander within personal floor lanes so survivors never overlap each other
      sv.idleTimer -= dt;
      if (sv.idleTimer <= 0) {
        sv.idleTimer = 2.0 + Math.random() * 2.8;
        const laneMin = sv.id === 'player' ? 184 : sv.id === 'zhou' ? 240 : 294;
        const laneMax = sv.id === 'player' ? 222 : sv.id === 'zhou' ? 278 : 332;
        if (n.indoorTemp < 12) {
          sv.targetX = laneMin + Math.random() * 18;
        } else {
          sv.targetX = laneMin + Math.random() * (laneMax - laneMin);
        }
        sv.targetY = 618 + Math.random() * 10;
      }
      const dx = sv.targetX - sv.x;
      if (Math.abs(dx) > 3) {
        const stepX = Math.sign(dx) * Math.min(Math.abs(dx), 42 * dt);
        sv.x += stepX;
        sv.facing = dx >= 0 ? 1 : -1;
        sv.walkPhase += dt * 9;
      }
      const dy = sv.targetY - sv.y;
      if (Math.abs(dy) > 1.5) {
        sv.y += Math.sign(dy) * Math.min(Math.abs(dy), 20 * dt);
      }
    }

    // 5. Update particles & floating pops
    for (let i = n.particles.length - 1; i >= 0; i--) {
      const pt = n.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        n.particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      if (pt.kind === 'woodchip') {
        pt.vy += 320 * dt;
      } else if (pt.kind === 'ring') {
        pt.size += 220 * dt;
      }
    }

    for (let i = n.pops.length - 1; i >= 0; i--) {
      const pop = n.pops[i];
      pop.life -= dt;
      pop.y -= 28 * dt;
      if (pop.life <= 0) n.pops.splice(i, 1);
    }

    // 6. Night completion -> Next Day or 72:00 Victory!
    if (s.phaseElapsed >= s.phaseDuration) {
      if (s.day < 3) {
        this.beginNextDay();
      } else {
        this.triggerVictory();
      }
    }
  }

  public crackWindow(winId: 'left_win' | 'right_win'): void {
    const b = this.state.night.breaches.find((w) => w.id === winId);
    if (!b || b.broken) return;
    b.broken = true;
    b.damage = 100;
    b.hitsNeeded = this.state.night.upgrades.window === 3 ? 2 : 3;
    b.hitsDone = 0;
    b.crackSeed = Math.floor(Math.random() * 999);
    this.state.night.screenShake = 0.72;
    this.spawnPop(b.x + b.w / 2, b.y - 6, '❄️ 窗破了!', '#7ce0ff');
    this.emitSfx('window_crack');
  }

  public addCoal(): boolean {
    if (this.state.phase !== 'NIGHT') return false;
    if (this.state.resources.coal < 1) {
      this.spawnPop(NIGHT_LAYOUT.stove.x + 48, NIGHT_LAYOUT.stove.y - 12, '缺 🪨', '#ff7b7b');
      return false;
    }
    this.state.resources.coal -= 1;
    this.state.stats.coalBurned += 1;
    const n = this.state.night;
    const bonus = n.upgrades.stove === 3 ? 38 : n.upgrades.stove === 2 ? 32 : 28;
    n.fireHeat = clamp(n.fireHeat + bonus, 0, 100);
    n.indoorTemp = clamp(n.indoorTemp + 3.6, -24, 30);
    n.coalBurstTimer = 1.45;

    // Expanding warm light ring + fiery sparks
    const cx = NIGHT_LAYOUT.stove.x + 48;
    const cy = NIGHT_LAYOUT.stove.y + 44;
    n.particles.push({
      x: cx,
      y: cy,
      vx: 0,
      vy: 0,
      size: 28,
      color: 'rgba(255, 160, 66, 0.65)',
      life: 0.55,
      maxLife: 0.55,
      kind: 'ring',
    });
    for (let i = 0; i < 14; i++) {
      const a = -Math.PI * (0.15 + Math.random() * 0.7);
      const sp = 50 + Math.random() * 95;
      n.particles.push({
        x: cx + (Math.random() - 0.5) * 26,
        y: cy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        size: 2.5 + Math.random() * 3,
        color: i % 2 === 0 ? '#ffe07d' : '#ff7324',
        life: 0.7,
        maxLife: 0.7,
        kind: 'spark',
      });
    }
    this.spawnPop(cx, cy - 42, '🔥 +暖', '#ffb347');
    this.emitSfx('coal_add');
    return true;
  }

  public pullBellows(): boolean {
    if (this.state.phase !== 'NIGHT') return false;
    const n = this.state.night;
    if (n.bellowsCooldown > 0) return false;
    n.bellowsCooldown = 5.5;
    n.bellowsAnim = 1.0;
    n.bellowsBoostTimer = 4.2;
    n.fireHeat = clamp(n.fireHeat + 11, 0, 100);
    n.indoorTemp = clamp(n.indoorTemp + 2.0, -24, 30);
    n.coalBurstTimer = Math.max(n.coalBurstTimer, 0.85);

    const cx = NIGHT_LAYOUT.stove.x + 54;
    const cy = NIGHT_LAYOUT.stove.y + 34;
    for (let i = 0; i < 10; i++) {
      n.particles.push({
        x: cx,
        y: cy,
        vx: (Math.random() - 0.5) * 80,
        vy: -(55 + Math.random() * 80),
        size: 2.5 + Math.random() * 2.5,
        color: '#ffd166',
        life: 0.55,
        maxLife: 0.55,
        kind: 'spark',
      });
    }
    this.spawnPop(NIGHT_LAYOUT.bellows.x, NIGHT_LAYOUT.bellows.y - 24, '💨 鼓风!', '#ffd166');
    this.emitSfx('bellows');
    return true;
  }

  public hitBreach(winId: 'left_win' | 'right_win', viaWoodDrag = false): boolean {
    if (this.state.phase !== 'NIGHT') return false;
    const n = this.state.night;
    const b = n.breaches.find((w) => w.id === winId);
    if (!b || !b.broken) return false;

    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;

    // Consume 1 wood on first strike (or drag) if available
    if (b.hitsDone === 0 || viaWoodDrag) {
      if (this.state.resources.wood >= 1) {
        if (b.hitsDone === 0) {
          this.state.resources.wood -= 1;
          this.state.stats.woodUsed += 1;
        }
      } else {
        // Emergency snow-patch fallback takes extra taps so zero-wood isn't soft-locked
        if (b.hitsNeeded < 5) b.hitsNeeded = 5;
        this.spawnPop(cx, b.y - 10, '缺 🪵 (慢修)', '#ff9e68');
      }
    }

    b.hitsDone += viaWoodDrag ? 2 : 1;
    b.hammerAnim = 1.0;
    n.screenShake = Math.max(n.screenShake, 0.25);

    // Spray wood chips!
    for (let i = 0; i < 9; i++) {
      n.particles.push({
        x: cx + (Math.random() - 0.5) * 18,
        y: cy + (Math.random() - 0.5) * 24,
        vx: (Math.random() - 0.5) * 140,
        vy: -(70 + Math.random() * 110),
        size: 3.5 + Math.random() * 3,
        color: i % 2 === 0 ? '#deb075' : '#9c6631',
        life: 0.65,
        maxLife: 0.65,
        kind: 'woodchip',
      });
    }

    if (b.hitsDone >= b.hitsNeeded) {
      b.broken = false;
      b.damage = 0;
      b.hitsDone = 0;
      this.state.stats.breachesRepaired += 1;
      this.spawnPop(cx, b.y - 14, '🔨 封牢!', '#72f1b8');
      this.emitSfx('window_fixed');
    } else {
      this.spawnPop(cx, cy - 12, '咚!', '#ffe0a3');
      this.emitSfx('hammer_hit');
    }
    return true;
  }

  public feedSurvivor(survivorId: string): boolean {
    if (this.state.phase !== 'NIGHT') return false;
    const sv = this.state.night.survivors.find((s) => s.id === survivorId);
    if (!sv) return false;
    if (this.state.resources.food < 1) {
      this.spawnPop(sv.x, sv.y - 68, '缺 🥫', '#ff7b7b');
      return false;
    }
    this.state.resources.food -= 1;
    this.state.stats.foodFed += 1;
    sv.hunger = clamp(sv.hunger + 58, 0, 100);
    sv.health = clamp(sv.health + 14, 0, 100);
    sv.happyTimer = 2.0;

    for (let i = 0; i < 5; i++) {
      this.state.night.particles.push({
        x: sv.x + (Math.random() - 0.5) * 24,
        y: sv.y - 44,
        vx: (Math.random() - 0.5) * 32,
        vy: -(38 + Math.random() * 36),
        size: 11,
        color: '#ff6b8b',
        life: 0.9,
        maxLife: 0.9,
        kind: 'heart',
      });
    }
    this.spawnPop(sv.x, sv.y - 66, '❤️ +饱', '#ffd166');
    this.emitSfx('feed');
    return true;
  }

  public healSurvivor(survivorId: string): boolean {
    if (this.state.phase !== 'NIGHT') return false;
    const sv = this.state.night.survivors.find((s) => s.id === survivorId);
    if (!sv) return false;
    if (this.state.resources.meds < 1) {
      this.spawnPop(sv.x, sv.y - 68, '缺 💊', '#ff7b7b');
      return false;
    }
    this.state.resources.meds -= 1;
    this.state.stats.medsUsed += 1;
    sv.sick = false;
    sv.health = clamp(sv.health + 34, 0, 100);
    sv.happyTimer = 2.2;

    for (let i = 0; i < 6; i++) {
      this.state.night.particles.push({
        x: sv.x + (Math.random() - 0.5) * 26,
        y: sv.y - 44,
        vx: (Math.random() - 0.5) * 34,
        vy: -(42 + Math.random() * 40),
        size: 11,
        color: '#4de1a6',
        life: 0.95,
        maxLife: 0.95,
        kind: 'heart',
      });
    }
    this.spawnPop(sv.x, sv.y - 66, '💊 退烧!', '#4de1a6');
    this.emitSfx('heal');
    return true;
  }

  public canUpgrade(facility: FacilityId): boolean {
    const cur = this.state.night.upgrades[facility];
    if (cur >= 3) return false;
    const next = (cur + 1) as 2 | 3;
    const cost = UPGRADE_COSTS[facility][next];
    return this.state.resources.wood >= cost.wood && this.state.resources.tools >= cost.tools;
  }

  public upgradeFacility(facility: FacilityId): boolean {
    if (this.state.phase !== 'NIGHT') return false;
    const cur = this.state.night.upgrades[facility];
    if (cur >= 3) return false;
    const next = (cur + 1) as 2 | 3;
    const cost = UPGRADE_COSTS[facility][next];
    if (this.state.resources.wood < cost.wood || this.state.resources.tools < cost.tools) {
      return false;
    }

    this.state.resources.wood -= cost.wood;
    this.state.resources.tools -= cost.tools;
    this.state.night.upgrades[facility] = next;
    this.state.night.selectedFacility = null;
    this.state.stats.upgradesBuilt += 1;

    let fx = NIGHT_LAYOUT.stove.x + 48;
    let fy = NIGHT_LAYOUT.stove.y + 30;
    if (facility === 'window') {
      fx = NIGHT_LAYOUT.rightWin.x + 24;
      fy = NIGHT_LAYOUT.rightWin.y + 40;
      for (const b of this.state.night.breaches) {
        b.broken = false;
        b.damage = 0;
        b.hitsDone = 0;
      }
    } else if (facility === 'bed') {
      fx = NIGHT_LAYOUT.bed.x + 52;
      fy = NIGHT_LAYOUT.bed.y + 16;
      for (const sv of this.state.night.survivors) {
        sv.health = clamp(sv.health + 12, 0, 100);
        sv.happyTimer = 1.6;
      }
    } else {
      this.state.night.fireHeat = clamp(this.state.night.fireHeat + 18, 0, 100);
      this.state.night.coalBurstTimer = 1.2;
    }

    this.state.night.particles.push({
      x: fx,
      y: fy,
      vx: 0,
      vy: 0,
      size: 20,
      color: 'rgba(110, 215, 255, 0.7)',
      life: 0.55,
      maxLife: 0.55,
      kind: 'ring',
    });
    this.spawnPop(fx, fy - 24, `⬆️ Lv.${next}!`, '#74d6ff');
    this.emitSfx('upgrade');
    return true;
  }

  private spawnKnockOffer(): void {
    const r = this.state.resources;
    const templates: Omit<KnockOffer, 'id' | 'timer' | 'maxTimer'>[] = [
      { giveRes: 'food', giveQty: 1, getRes: 'coal', getQty: 4 },
      { giveRes: 'wood', giveQty: 2, getRes: 'coal', getQty: 3, bonusRes: 'meds', bonusQty: 1 },
      { giveRes: 'coal', giveQty: 2, getRes: 'food', getQty: 2, bonusRes: 'tools', bonusQty: 1 },
    ];
    // Pick an offer the player can afford if possible
    const affordable = templates.filter((t) => r[t.giveRes] >= t.giveQty);
    const chosen = affordable.length > 0 ? affordable[0] : templates[0];
    this.state.night.knockOffer = {
      id: `knock_${this.state.day}_${Date.now()}`,
      ...chosen,
      timer: 18,
      maxTimer: 18,
    };
    this.emitSfx('door_knock');
  }

  public resolveKnock(accept: boolean): boolean {
    const offer = this.state.night.knockOffer;
    if (!offer) return false;
    if (accept) {
      if (this.state.resources[offer.giveRes] < offer.giveQty) {
        this.spawnPop(NIGHT_LAYOUT.door.x + 20, NIGHT_LAYOUT.door.y + 30, '物资不足', '#ff7b7b');
        return false;
      }
      this.state.resources[offer.giveRes] -= offer.giveQty;
      this.state.resources[offer.getRes] += offer.getQty;
      if (offer.bonusRes && offer.bonusQty) {
        this.state.resources[offer.bonusRes] += offer.bonusQty;
      }
      this.state.stats.tradesDone += 1;
      this.spawnPop(NIGHT_LAYOUT.door.x + 12, NIGHT_LAYOUT.door.y + 20, '🤝 成交!', '#72f1b8');
      this.emitSfx('trade_ok');
    }
    this.state.night.knockOffer = null;
    return true;
  }

  public spawnPop(x: number, y: number, text: string, color: string): void {
    this.state.night.pops.push({
      x,
      y,
      text,
      color,
      life: 1.15,
      maxLife: 1.15,
    });
  }
}
