import { createLevelConfig, TRACK_HALF_WIDTH } from './levels';
import type {
  BeamVisual,
  BossRuntime,
  BulletEntity,
  EnemyShotEntity,
  GameMode,
  GateRuntime,
  InputState,
  LevelConfig,
  ObstacleRuntime,
  RunMetrics,
  SimEvent,
} from './types';

export const CORE_HALF_WIDTH = 0.66;
export const SPREAD_HALF_WIDTH = 3.25;
export const CHARGE_RATE = 0.58; // per second while holding spread
export const MIN_BEAM_CHARGE = 0.28;
export const BOSS_ENGAGE_DIST = 52;
export const BOSS_STANDOFF_GAP = 46;
export const BOSS_BREACH_DIST = 3.4;

export class MagnetRushSim {
  public mode: GameMode = 'title';
  public config: LevelConfig;
  public elapsed = 0;

  // Player state
  public playerX = 0;
  public playerZ = 0;
  public targetX = 0;
  public holdingSpread = false;
  public prevHoldingSpread = false;
  public spreadFactor = 0; // 0 = core, 1 = wide spread
  public magnetCharge = 0; // 0..1
  public beamCooldown = 0;
  public collapseFlash = 0;
  public damageFlash = 0;
  public screenShake = 0;

  public squadCount = 10;
  public rapidLevel = 0;
  public score = 0;

  // Entities
  public gates: GateRuntime[] = [];
  public obstacles: ObstacleRuntime[] = [];
  public boss: BossRuntime;
  public bullets: BulletEntity[] = [];
  public enemyShots: EnemyShotEntity[] = [];
  public beams: BeamVisual[] = [];

  // Metrics & events
  public metrics: RunMetrics;
  public events: SimEvent[] = [];

  private nextBulletId = 1;
  private fireTimer = 0;
  private lastRowTriggeredCount = new Map<number, number>();
  private bossShieldHintCooldown = 0;

  constructor(level = 1) {
    this.config = createLevelConfig(level);
    this.boss = this.initBoss(this.config);
    this.metrics = this.initMetrics(level, this.config.startSquad);
    this.loadLevel(level, 'title');
  }

  private initBoss(cfg: LevelConfig): BossRuntime {
    return {
      ...cfg.boss,
      shield: cfg.boss.maxShield,
      hp: cfg.boss.maxHp,
      currentZ: cfg.boss.z,
      engaged: false,
      defeated: false,
      hitFlash: 0,
      shieldFlash: 0,
      staggerTimer: 0,
      fireCooldown: 1.4,
    };
  }

  private initMetrics(level: number, startSquad: number): RunMetrics {
    return {
      level,
      score: 0,
      peakSquad: startSquad,
      beamsFired: 0,
      dualGatesHit: 0,
      gatesHit: 0,
      obstaclesDestroyed: 0,
      bossDefeated: false,
      failReason: '',
    };
  }

  public loadLevel(level: number, mode: GameMode = 'playing'): void {
    this.config = createLevelConfig(level);
    this.mode = mode;
    this.elapsed = 0;
    this.playerX = 0;
    this.playerZ = 0;
    this.targetX = 0;
    this.holdingSpread = false;
    this.prevHoldingSpread = false;
    this.spreadFactor = 0;
    this.magnetCharge = 0;
    this.beamCooldown = 0;
    this.collapseFlash = 0;
    this.damageFlash = 0;
    this.screenShake = 0;
    this.fireTimer = 0;
    this.bossShieldHintCooldown = 0;
    this.lastRowTriggeredCount.clear();

    this.squadCount = this.config.startSquad;
    this.rapidLevel = 0;
    this.score = 0;

    this.gates = this.config.gates.map((g) => ({
      ...g,
      triggered: false,
      shatterTimer: 0,
    }));

    this.obstacles = this.config.obstacles.map((o) => ({
      ...o,
      maxHp: o.hp,
      maxShield: o.shield,
      destroyed: false,
      hitFlash: 0,
      passed: false,
    }));

    this.boss = this.initBoss(this.config);
    this.bullets = [];
    this.enemyShots = [];
    this.beams = [];
    this.metrics = this.initMetrics(this.config.level, this.squadCount);
    this.events = [];
  }

  public getFormationHalfWidth(): number {
    return CORE_HALF_WIDTH + (SPREAD_HALF_WIDTH - CORE_HALF_WIDTH) * this.spreadFactor;
  }

  public getProgress(): number {
    const endZ = Math.max(1, this.config.boss.z - BOSS_STANDOFF_GAP);
    return Math.max(0, Math.min(1, this.playerZ / endZ));
  }

  public drainEvents(): SimEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  public step(dtInput: number, input: InputState): void {
    const dt = Math.min(0.05, Math.max(0.001, dtInput));
    this.elapsed += dt;

    // Decay visual timers even outside playing mode
    this.collapseFlash = Math.max(0, this.collapseFlash - dt * 2.8);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.6);
    this.screenShake = Math.max(0, this.screenShake - dt * 2.4);
    this.bossShieldHintCooldown = Math.max(0, this.bossShieldHintCooldown - dt);

    for (const b of this.beams) {
      b.timer = Math.max(0, b.timer - dt);
    }
    this.beams = this.beams.filter((b) => b.timer > 0);

    for (const g of this.gates) {
      if (g.shatterTimer > 0) g.shatterTimer = Math.max(0, g.shatterTimer - dt);
    }
    for (const o of this.obstacles) {
      if (o.hitFlash > 0) o.hitFlash = Math.max(0, o.hitFlash - dt * 5);
    }
    if (this.boss.hitFlash > 0) this.boss.hitFlash = Math.max(0, this.boss.hitFlash - dt * 5.5);
    if (this.boss.shieldFlash > 0) this.boss.shieldFlash = Math.max(0, this.boss.shieldFlash - dt * 4.5);

    if (this.mode !== 'playing') {
      // Gentle idle sway on title screen
      if (this.mode === 'title') {
        this.playerX = Math.sin(this.elapsed * 0.85) * 1.4;
        this.spreadFactor = 0.3 + 0.25 * Math.sin(this.elapsed * 1.4);
      }
      return;
    }

    this.beamCooldown = Math.max(0, this.beamCooldown - dt);

    // 1. Dual-mode magnet spread / collapse + Railgun release trigger
    this.holdingSpread = input.holdingSpread;
    if (this.holdingSpread) {
      this.spreadFactor = Math.min(1, this.spreadFactor + dt * 6.8);
      this.magnetCharge = Math.min(1, this.magnetCharge + dt * CHARGE_RATE);
    } else {
      // Check release edge: Spread -> Core triggers Railgun Overcharge Beam!
      if (this.prevHoldingSpread && this.magnetCharge >= MIN_BEAM_CHARGE && this.beamCooldown <= 0) {
        this.fireRailgunBeam();
      }
      this.spreadFactor = Math.max(0, this.spreadFactor - dt * 9.5);
      // Gentle charge decay if held below threshold and released
      this.magnetCharge = Math.max(0, this.magnetCharge - dt * 0.18);
    }
    this.prevHoldingSpread = this.holdingSpread;

    // 2. Horizontal movement with dynamic clamp respecting formation width
    const halfW = this.getFormationHalfWidth();
    const maxCenter = Math.max(0.85, TRACK_HALF_WIDTH - Math.min(halfW * 0.56, 1.95));
    this.targetX = Math.max(-maxCenter, Math.min(maxCenter, input.targetX));
    const lerpRate = Math.min(1, dt * 15);
    this.playerX += (this.targetX - this.playerX) * lerpRate;
    this.playerX = Math.max(-maxCenter, Math.min(maxCenter, this.playerX));

    // 3. Forward progression vs Boss Arena engagement
    const standoffZ = this.boss.z - BOSS_STANDOFF_GAP;
    if (!this.boss.engaged) {
      this.playerZ += this.config.runSpeed * dt;
      this.score += this.config.runSpeed * dt * 2.2;
      if (this.playerZ >= this.boss.z - BOSS_ENGAGE_DIST) {
        this.boss.engaged = true;
        this.events.push({
          type: 'boss_engaged',
          z: this.boss.currentZ,
          text: `⚠ BOSS 来袭 · ${this.boss.name}`,
        });
      }
    } else {
      // Ease smoothly into standoff position, then hold line while boss advances!
      if (this.playerZ < standoffZ) {
        this.playerZ = Math.min(standoffZ, this.playerZ + this.config.runSpeed * 0.55 * dt);
      }
      this.updateBoss(dt);
    }

    // 4. Squad automatic gunfire
    this.updateAutoFire(dt);

    // 5. Update bullets & collisions
    this.updateBullets(dt);

    // 6. Update enemy boss shots
    this.updateEnemyShots(dt);

    // 7. Gate crossings (supports Dual Gate hit in Spread Mode!)
    this.updateGates();

    // 8. Obstacle collisions
    this.updateObstacles();

    // 9. Peak stats & failure check
    if (this.squadCount > this.metrics.peakSquad) {
      this.metrics.peakSquad = this.squadCount;
    }
    this.metrics.score = Math.round(this.score);

    if (this.squadCount <= 0 && this.mode === 'playing') {
      this.triggerDefeat('squad_wiped');
    }
  }

  private fireRailgunBeam(): void {
    const power = this.magnetCharge;
    this.magnetCharge = 0;
    this.beamCooldown = 0.25;
    this.spreadFactor = 0.08;
    this.collapseFlash = 1.0;
    this.screenShake = Math.max(this.screenShake, 0.42 + power * 0.4);
    this.metrics.beamsFired += 1;

    const beamRange = 64;
    const beamHalfW = 1.35 + power * 0.65;
    const baseDamage =
      (22 + Math.pow(Math.max(1, this.squadCount), 0.78) * 7.2) *
      (0.52 + 0.88 * power) *
      (1 + this.rapidLevel * 0.14);

    const shieldDamage = baseDamage * 3.85; // Dedicated Shield Breaker!
    const hullDamage = baseDamage * 1.55;

    let zEnd = this.playerZ + beamRange;

    // Pierce obstacles in beam corridor
    for (const obs of this.obstacles) {
      if (obs.destroyed) continue;
      if (obs.z < this.playerZ - 1 || obs.z > this.playerZ + beamRange) continue;
      const distX = Math.abs(obs.x - this.playerX);
      if (distX <= obs.width * 0.5 + beamHalfW) {
        this.applyDamageToObstacle(obs, shieldDamage, hullDamage, true);
      }
    }

    // Pierce Boss once Boss Arena is engaged and in range
    if (this.boss.engaged && !this.boss.defeated && this.boss.currentZ >= this.playerZ && this.boss.currentZ <= this.playerZ + beamRange + 6) {
      // Boss is wide (~6.6m across bridge center)
      if (Math.abs(this.playerX) <= 3.6 + beamHalfW) {
        zEnd = Math.min(zEnd, this.boss.currentZ);
        this.applyDamageToBoss(shieldDamage, hullDamage, true);
        this.boss.staggerTimer = Math.max(this.boss.staggerTimer, 0.55 + power * 0.45);
      }
    }

    this.beams.push({
      x: this.playerX,
      zStart: this.playerZ + 0.8,
      zEnd,
      power,
      timer: 0.34,
      maxTimer: 0.34,
    });

    this.events.push({
      type: 'railgun',
      x: this.playerX,
      z: this.playerZ,
      value: Math.round(power * 100),
      text: power >= 0.82 ? '⚡ 满能磁轨穿甲炮!!' : '⚡ 磁轨穿甲炮!',
    });
  }

  private updateAutoFire(dt: number): void {
    const volleysPerSec = 5.0 + this.rapidLevel * 1.45;
    this.fireTimer += dt * volleysPerSec;
    if (this.fireTimer < 1) return;
    this.fireTimer -= Math.floor(this.fireTimer);

    const halfW = this.getFormationHalfWidth();
    // Visual bullet count scales smoothly (1 to 7 per volley), while per-bullet damage represents entire squad DPS
    const streams = Math.max(
      1,
      Math.min(7, 1 + Math.floor(Math.sqrt(this.squadCount) * (0.45 + this.spreadFactor * 0.45)))
    );

    // Total squad DPS per volley: scales sublinearly with squad count so early game feels punchy & late game stays balanced
    const coreBonus = this.spreadFactor < 0.25 ? 1.24 : 1.0;
    const totalVolleyDamage =
      (2.8 + Math.pow(Math.max(1, this.squadCount), 0.78) * 1.28) * coreBonus;
    const perBulletDamage = totalVolleyDamage / streams;

    for (let i = 0; i < streams; i++) {
      const frac = streams === 1 ? 0 : (i / (streams - 1)) * 2 - 1;
      const spreadSpan = halfW * (0.45 + this.spreadFactor * 0.5);
      const bx = this.playerX + frac * spreadSpan;
      this.bullets.push({
        id: this.nextBulletId++,
        x: bx,
        y: 0.95,
        z: this.playerZ + 1.1,
        vz: 74,
        damage: perBulletDamage,
        color: this.rapidLevel > 0 ? 0xffd54f : this.spreadFactor > 0.5 ? 0xff4df0 : 0x22f3ff,
        alive: true,
      });
    }

    this.events.push({ type: 'gunshot', value: this.rapidLevel });
  }

  private updateBullets(dt: number): void {
    const maxZ = this.playerZ + 62;
    for (const b of this.bullets) {
      if (!b.alive) continue;
      b.z += b.vz * dt;
      if (b.z > maxZ) {
        b.alive = false;
        continue;
      }

      // Check obstacles
      for (const obs of this.obstacles) {
        if (obs.destroyed) continue;
        if (Math.abs(b.z - obs.z) <= 1.65 && Math.abs(b.x - obs.x) <= obs.width * 0.5 + 0.45) {
          b.alive = false;
          // Normal bullets are weak against shield walls (0.35x)
          this.applyDamageToObstacle(obs, b.damage * 0.35, b.damage, false);
          break;
        }
      }
      if (!b.alive) continue;

      // Check Boss
      if (!this.boss.defeated && this.boss.engaged) {
        if (Math.abs(b.z - this.boss.currentZ) <= 2.6 && Math.abs(b.x) <= 3.9) {
          b.alive = false;
          // Normal bullets barely scratch Boss Energy Shield (0.20x) -> forces Railgun Overcharge!
          this.applyDamageToBoss(b.damage * 0.2, b.damage, false);
        }
      }
    }

    if (this.bullets.length > 260) {
      this.bullets = this.bullets.filter((b) => b.alive);
    } else {
      // Keep clean array
      let write = 0;
      for (let i = 0; i < this.bullets.length; i++) {
        if (this.bullets[i].alive) {
          this.bullets[write++] = this.bullets[i];
        }
      }
      this.bullets.length = write;
    }
  }

  private applyDamageToObstacle(
    obs: ObstacleRuntime,
    shieldDmg: number,
    hullDmg: number,
    isBeam: boolean
  ): void {
    if (obs.destroyed) return;
    obs.hitFlash = 1;

    if (obs.shield > 0) {
      const prevShield = obs.shield;
      obs.shield = Math.max(0, obs.shield - shieldDmg);
      if (prevShield > 0 && obs.shield === 0) {
        this.events.push({ type: 'shield_break', x: obs.x, z: obs.z, text: '护盾击碎!' });
        // Spillover beam damage into hull
        if (isBeam) {
          obs.hp = Math.max(0, obs.hp - hullDmg * 0.55);
        }
      } else if (isBeam) {
        this.events.push({ type: 'shield_hit', x: obs.x, z: obs.z });
      }
    } else {
      obs.hp = Math.max(0, obs.hp - hullDmg);
    }

    if (obs.hp <= 0) {
      obs.destroyed = true;
      this.metrics.obstaclesDestroyed += 1;
      this.squadCount += obs.rewardSquad;
      this.magnetCharge = Math.min(1, this.magnetCharge + 0.14);
      this.score += obs.kind === 'barrel' ? 180 : obs.kind === 'shieldWall' ? 320 : 420;
      this.screenShake = Math.max(this.screenShake, 0.28);
      this.events.push({
        type: 'obstacle_destroy',
        x: obs.x,
        z: obs.z,
        value: obs.rewardSquad,
        text: `+${obs.rewardSquad} 增援!`,
      });
    }
  }

  private applyDamageToBoss(shieldDmg: number, hullDmg: number, isBeam: boolean): void {
    if (this.boss.defeated || this.mode !== 'playing') return;

    if (this.boss.shield > 0) {
      const prevShield = this.boss.shield;
      this.boss.shield = Math.max(0, this.boss.shield - shieldDmg);
      this.boss.shieldFlash = 1;
      this.score += shieldDmg * 0.45;
      if (prevShield > 0 && this.boss.shield === 0) {
        this.screenShake = Math.max(this.screenShake, 0.65);
        this.events.push({
          type: 'shield_break',
          x: 0,
          z: this.boss.currentZ,
          text: '💥 BOSS 护盾击穿！全力倾泻火力！',
        });
        // Spillover excess beam energy into Boss HP
        if (isBeam && shieldDmg > prevShield) {
          const overflowRatio = (shieldDmg - prevShield) / Math.max(1, shieldDmg);
          this.boss.hp = Math.max(0, this.boss.hp - hullDmg * overflowRatio * 0.9);
          this.boss.hitFlash = 1;
        }
      } else if (!isBeam && this.bossShieldHintCooldown <= 0) {
        this.bossShieldHintCooldown = 3.2;
        this.events.push({
          type: 'shield_hit',
          x: 0,
          z: this.boss.currentZ,
          text: '按住蓄能 → 松手轰磁轨炮破盾!',
        });
      }
    } else {
      this.boss.hp = Math.max(0, this.boss.hp - hullDmg);
      this.boss.hitFlash = 1;
      this.score += hullDmg * 0.85;
      if (isBeam) {
        this.events.push({
          type: 'boss_hit',
          x: 0,
          z: this.boss.currentZ,
          value: Math.round(hullDmg),
        });
      }
    }

    if (this.boss.hp <= 0) {
      this.boss.defeated = true;
      this.metrics.bossDefeated = true;
      const distBonus = Math.max(0, Math.round((this.boss.currentZ - this.playerZ) * 28));
      const squadBonus = this.squadCount * 35;
      this.score += 1200 + this.config.level * 350 + distBonus + squadBonus;
      this.metrics.score = Math.round(this.score);
      this.screenShake = 0.95;
      this.mode = 'victory';
      this.events.push({
        type: 'boss_defeated',
        x: 0,
        z: this.boss.currentZ,
        text: `🏆 ${this.boss.name} 已摧毁！`,
      });
    }
  }

  private updateBoss(dt: number): void {
    if (this.boss.defeated) return;

    // Stagger slows boss approach dramatically after a Railgun hit
    let speed = this.boss.approachSpeed;
    if (this.boss.staggerTimer > 0) {
      this.boss.staggerTimer = Math.max(0, this.boss.staggerTimer - dt);
      speed *= 0.25;
    }
    this.boss.currentZ -= speed * dt;

    // Boss shield regen on L4+ when shield isn't completely broken
    if (this.boss.shield > 0 && this.boss.shieldRegenRate > 0) {
      this.boss.shield = Math.min(this.boss.maxShield, this.boss.shield + this.boss.shieldRegenRate * dt);
    }

    // Boss fires counter-barrage orbs down a lane
    this.boss.fireCooldown -= dt;
    if (this.boss.fireCooldown <= 0 && this.boss.currentZ - this.playerZ > 9) {
      this.boss.fireCooldown = Math.max(1.15, 2.05 - this.config.level * 0.08);
      const aimX = Math.max(-3.6, Math.min(3.6, this.playerX + (Math.random() - 0.5) * 1.4));
      this.enemyShots.push({
        id: this.nextBulletId++,
        x: aimX,
        y: 1.4,
        z: this.boss.currentZ - 2.4,
        vx: 0,
        vz: -21 - this.config.level * 0.8,
        damage: 2 + Math.floor(this.config.level * 0.45),
        alive: true,
      });
    }

    // Real defeat check: Boss reaches player line before being destroyed!
    if (this.boss.currentZ - this.playerZ <= BOSS_BREACH_DIST) {
      this.triggerDefeat('boss_breach');
    }
  }

  private updateEnemyShots(dt: number): void {
    const halfW = this.getFormationHalfWidth();
    for (const shot of this.enemyShots) {
      if (!shot.alive) continue;
      shot.x += shot.vx * dt;
      shot.z += shot.vz * dt;
      if (shot.z < this.playerZ - 5) {
        shot.alive = false;
        continue;
      }
      if (Math.abs(shot.z - this.playerZ) <= 1.25 && Math.abs(shot.x - this.playerX) <= halfW + 0.55) {
        shot.alive = false;
        this.squadCount = Math.max(0, this.squadCount - shot.damage);
        this.damageFlash = 0.85;
        this.screenShake = Math.max(this.screenShake, 0.36);
        this.events.push({
          type: 'squad_damage',
          x: shot.x,
          z: this.playerZ,
          value: shot.damage,
          text: `-${shot.damage}`,
        });
      }
    }
    this.enemyShots = this.enemyShots.filter((s) => s.alive);
  }

  private updateGates(): void {
    const halfW = this.getFormationHalfWidth();
    const spanMin = this.playerX - halfW;
    const spanMax = this.playerX + halfW;

    for (const gate of this.gates) {
      if (gate.triggered) continue;
      if (this.playerZ < gate.z - 0.55 || this.playerZ > gate.z + 1.35) continue;

      const gateMin = gate.x - gate.width * 0.5;
      const gateMax = gate.x + gate.width * 0.5;
      // Overlap check: requires meaningful overlap (> 0.22m) so grazing edge feels fair
      const overlap = Math.min(spanMax, gateMax) - Math.max(spanMin, gateMin);
      if (overlap >= 0.22) {
        this.triggerGate(gate);
      }
    }
  }

  private triggerGate(gate: GateRuntime): void {
    gate.triggered = true;
    gate.shatterTimer = 0.65;
    this.metrics.gatesHit += 1;

    const prevCount = this.squadCount;
    switch (gate.op) {
      case 'add':
        this.squadCount = prevCount + gate.value;
        break;
      case 'mul':
        this.squadCount = prevCount * gate.value;
        break;
      case 'sub':
        this.squadCount = Math.max(0, prevCount - gate.value);
        break;
      case 'div':
        this.squadCount = Math.max(0, Math.floor(prevCount / Math.max(2, gate.value)));
        break;
      case 'rapid':
        this.rapidLevel = Math.min(5, this.rapidLevel + gate.value);
        this.squadCount = prevCount + 4;
        break;
    }

    // Cap runaway visual/numeric overflow at 420 for readability
    this.squadCount = Math.min(420, this.squadCount);

    const rowHits = (this.lastRowTriggeredCount.get(gate.rowId) ?? 0) + 1;
    this.lastRowTriggeredCount.set(gate.rowId, rowHits);

    if (gate.positive) {
      this.magnetCharge = Math.min(1, this.magnetCharge + 0.11);
      this.score += gate.op === 'mul' ? 320 : gate.op === 'rapid' ? 280 : 160;
      if (rowHits === 2) {
        // Check if sibling gate was also positive -> DOUBLE GATE BONUS!
        const siblingPositive = this.gates.some(
          (g) => g.rowId === gate.rowId && g.id !== gate.id && g.positive && g.triggered
        );
        if (siblingPositive) {
          this.metrics.dualGatesHit += 1;
          this.magnetCharge = Math.min(1, this.magnetCharge + 0.16);
          this.score += 420;
          this.events.push({
            type: 'dual_gate',
            x: 0,
            z: gate.z,
            text: '✨ 双门连吃! DOUBLE GATE!',
          });
        }
      }
      if (gate.op === 'rapid') {
        this.events.push({
          type: 'rapid_boost',
          x: gate.x,
          z: gate.z,
          text: `🔥 ${gate.label} · 火力狂飙!`,
        });
      } else {
        this.events.push({
          type: 'gate_good',
          x: gate.x,
          z: gate.z,
          value: gate.value,
          text: gate.label,
        });
      }
    } else {
      this.damageFlash = 0.9;
      this.screenShake = Math.max(this.screenShake, 0.45);
      this.events.push({
        type: 'gate_bad',
        x: gate.x,
        z: gate.z,
        value: gate.value,
        text: `${gate.label} 受损!`,
      });
    }
  }

  private updateObstacles(): void {
    const halfW = this.getFormationHalfWidth();
    for (const obs of this.obstacles) {
      if (obs.destroyed || obs.passed) continue;
      if (this.playerZ > obs.z + 1.4) {
        obs.passed = true;
        continue;
      }
      if (Math.abs(this.playerZ - obs.z) <= 1.25) {
        const distX = Math.abs(this.playerX - obs.x);
        if (distX <= halfW * 0.72 + obs.width * 0.45) {
          obs.passed = true;
          obs.destroyed = true;
          this.squadCount = Math.max(0, this.squadCount - obs.damageOnCollide);
          this.damageFlash = 1.0;
          this.screenShake = Math.max(this.screenShake, 0.55);
          this.events.push({
            type: 'obstacle_collide',
            x: obs.x,
            z: obs.z,
            value: obs.damageOnCollide,
            text: `💥 撞击 -${obs.damageOnCollide}!`,
          });
        }
      }
    }
  }

  private triggerDefeat(reason: 'squad_wiped' | 'boss_breach'): void {
    this.mode = 'defeat';
    this.metrics.failReason = reason;
    this.metrics.score = Math.round(this.score);
    this.screenShake = 1.0;
    this.damageFlash = 1.0;
    this.events.push({
      type: 'defeat',
      x: this.playerX,
      z: this.playerZ,
      text: reason === 'squad_wiped' ? '全军覆没！' : '防线被 Boss 冲破！',
    });
  }
}
