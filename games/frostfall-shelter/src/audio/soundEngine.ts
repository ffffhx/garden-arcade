import type { GameState, SfxEvent } from '../types.ts';

const MASTER_GAIN = 0.68;

function clamp(v: number, min: number, max: number): number {
  return Number.isFinite(v) ? (v < min ? min : v > max ? max : v) : min;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private muted = false;

  // Ambient continuous nodes
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private fireGain: GainNode | null = null;
  private heliGain: GainNode | null = null;
  private lastCrackleAt = 0;

  public unlock(): void {
    try {
      if (typeof window === 'undefined') return;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      if (!this.ctx) {
        const ctx = new AudioCtx();
        const master = ctx.createGain();
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.setValueAtTime(-14, ctx.currentTime);
        comp.ratio.setValueAtTime(5, ctx.currentTime);

        master.gain.setValueAtTime(this.muted ? 0 : MASTER_GAIN, ctx.currentTime);
        master.connect(comp);
        comp.connect(ctx.destination);

        this.ctx = ctx;
        this.master = master;
        this.noiseBuf = this.buildNoiseBuffer(ctx, 3.0);
        this.initAmbients(ctx, master, this.noiseBuf);
      }

      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
    } catch {
      // Headless / no-audio safe no-op
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.ctx || !this.master) return;
    try {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(muted ? 0 : MASTER_GAIN, now, 0.04);
    } catch {
      // ignore
    }
  }

  private buildNoiseBuffer(ctx: AudioContext, sec: number): AudioBuffer {
    const len = Math.max(1, Math.floor(ctx.sampleRate * sec));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.996 * b0 + w * 0.03;
      b1 = 0.984 * b1 + w * 0.034;
      b2 = 0.94 * b2 + w * 0.05;
      data[i] = clamp((b0 + b1 + b2 + w * 0.28) * 1.1, -1, 1);
    }
    return buf;
  }

  private initAmbients(ctx: AudioContext, master: GainNode, noise: AudioBuffer): void {
    const now = ctx.currentTime;

    // 1. Howling blizzard wind loop
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noise;
    windSrc.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.setValueAtTime(420, now);
    windFilter.Q.setValueAtTime(3.0, now);

    const windLfo = ctx.createOscillator();
    windLfo.frequency.setValueAtTime(0.21, now);
    const windLfoDepth = ctx.createGain();
    windLfoDepth.gain.setValueAtTime(175, now);
    windLfo.connect(windLfoDepth);
    windLfoDepth.connect(windFilter.frequency);

    const windGain = ctx.createGain();
    windGain.gain.setValueAtTime(0.0001, now);

    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);

    windSrc.start(now);
    windLfo.start(now);
    this.windFilter = windFilter;
    this.windGain = windGain;

    // 2. Warm crackling furnace rumble
    const fireSrc = ctx.createBufferSource();
    fireSrc.buffer = noise;
    fireSrc.loop = true;

    const fireFilter = ctx.createBiquadFilter();
    fireFilter.type = 'lowpass';
    fireFilter.frequency.setValueAtTime(175, now);

    const fireGain = ctx.createGain();
    fireGain.gain.setValueAtTime(0.0001, now);

    fireSrc.connect(fireFilter);
    fireFilter.connect(fireGain);
    fireGain.connect(master);
    fireSrc.start(now);
    this.fireGain = fireGain;

    // 3. Rescue helicopter rotor thump loop (fades in on victory)
    const heliSrc = ctx.createBufferSource();
    heliSrc.buffer = noise;
    heliSrc.loop = true;

    const heliFilter = ctx.createBiquadFilter();
    heliFilter.type = 'lowpass';
    heliFilter.frequency.setValueAtTime(125, now);

    const heliChop = ctx.createGain();
    heliChop.gain.setValueAtTime(0.5, now);
    const rotorLfo = ctx.createOscillator();
    rotorLfo.type = 'sine';
    rotorLfo.frequency.setValueAtTime(9.5, now);
    const rotorDepth = ctx.createGain();
    rotorDepth.gain.setValueAtTime(0.45, now);
    rotorLfo.connect(rotorDepth);
    rotorDepth.connect(heliChop.gain);

    const heliGain = ctx.createGain();
    heliGain.gain.setValueAtTime(0.0001, now);

    heliSrc.connect(heliFilter);
    heliFilter.connect(heliChop);
    heliChop.connect(heliGain);
    heliGain.connect(master);
    heliSrc.start(now);
    rotorLfo.start(now);
    this.heliGain = heliGain;
  }

  public updateAmbient(state: GameState): void {
    if (!this.ctx || !this.windGain || !this.windFilter || !this.fireGain || !this.heliGain) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    let targetWind = 0.05;
    let targetWindFreq = 380;
    let targetFire = 0.001;
    let targetHeli = 0.0001;

    if (state.phase === 'TITLE') {
      targetWind = 0.08;
      targetFire = 0.05;
    } else if (state.phase === 'DAY') {
      const intensity = state.day === 3 ? 0.24 : state.day === 2 ? 0.17 : 0.11;
      targetWind = state.dayWorld.player.inSafeZone ? intensity * 0.45 : intensity;
      targetWindFreq = 460 + state.day * 90;
      targetFire = state.dayWorld.player.inSafeZone ? 0.09 : 0.005;
    } else if (state.phase === 'NIGHT') {
      const broken = state.night.breaches.filter((b) => b.broken).length;
      targetWind = 0.06 + state.night.stormGust * 0.14 + broken * 0.1;
      targetWindFreq = 350 + broken * 210 + state.day * 70;
      targetFire = clamp((state.night.fireHeat / 100) * 0.19 + (state.night.coalBurstTimer > 0 ? 0.1 : 0), 0.002, 0.32);

      // Random subtle wood/coal crackle pops
      if (state.night.fireHeat > 25 && now - this.lastCrackleAt > 0.35 + Math.random() * 0.8) {
        this.lastCrackleAt = now;
        this.playCrackle(state.night.fireHeat / 100);
      }
    } else if (state.phase === 'VICTORY') {
      targetWind = 0.05;
      targetFire = 0.04;
      targetHeli = 0.22;
    } else if (state.phase === 'DEFEAT') {
      targetWind = 0.14;
      targetWindFreq = 290;
    }

    this.windGain.gain.setTargetAtTime(targetWind, now, 0.15);
    this.windFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.2);
    this.fireGain.gain.setTargetAtTime(targetFire, now, 0.12);
    this.heliGain.gain.setTargetAtTime(targetHeli, now, 0.25);
  }

  private playCrackle(intensity: number): void {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2200 + Math.random() * 1400, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.055 * intensity, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.master);
    src.start(now, Math.random() * 2.5, 0.05);
  }

  private tone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    vol: number,
    delay = 0
  ): void {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private noiseBurst(
    filterType: BiquadFilterType,
    freq: number,
    q: number,
    duration: number,
    vol: number,
    delay = 0
  ): void {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const now = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(freq, now);
    f.Q.setValueAtTime(q, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(now, Math.random() * 2.2, duration + 0.02);
  }

  public play(event: SfxEvent): void {
    if (!this.ctx || !this.master || this.muted || this.ctx.state !== 'running') return;
    try {
      switch (event) {
        case 'footstep':
          // Crisp snow crunch
          this.noiseBurst('bandpass', 1800 + Math.random() * 600, 1.4, 0.07, 0.14);
          this.tone(135 + Math.random() * 25, 70, 0.055, 'triangle', 0.06);
          break;
        case 'loot_tick':
          this.tone(540, 620, 0.06, 'sine', 0.08);
          break;
        case 'loot_collect':
          // Bright "ding-dong" pickup
          this.tone(660, 660, 0.13, 'triangle', 0.22, 0);
          this.tone(990, 990, 0.18, 'sine', 0.22, 0.065);
          break;
        case 'stash_deposit':
          this.tone(523, 523, 0.12, 'triangle', 0.22, 0);
          this.tone(659, 659, 0.12, 'triangle', 0.22, 0.06);
          this.tone(784, 784, 0.14, 'triangle', 0.24, 0.12);
          this.tone(1046, 1046, 0.22, 'sine', 0.24, 0.18);
          break;
        case 'coal_add':
          // Heavy coal drop + roaring flame burst
          this.tone(130, 58, 0.18, 'triangle', 0.26, 0);
          this.noiseBurst('lowpass', 580, 1.0, 0.48, 0.34, 0.03);
          this.noiseBurst('highpass', 2400, 0.8, 0.25, 0.16, 0.08);
          break;
        case 'bellows':
          // Air whoosh + fire flare
          this.noiseBurst('bandpass', 900, 1.2, 0.32, 0.28, 0);
          this.noiseBurst('lowpass', 420, 0.9, 0.38, 0.24, 0.06);
          break;
        case 'window_crack':
          // Sharp ice/wood shatter + blizzard slap
          this.noiseBurst('highpass', 1900, 1.4, 0.22, 0.36, 0);
          this.tone(180, 48, 0.26, 'sawtooth', 0.26, 0);
          this.tone(1250, 420, 0.16, 'square', 0.14, 0.03);
          break;
        case 'hammer_hit':
          // Tactile "咚！" wooden board nail strike
          this.tone(210, 88, 0.11, 'triangle', 0.34, 0);
          this.noiseBurst('bandpass', 1400, 2.2, 0.075, 0.22, 0);
          this.tone(1520, 1180, 0.055, 'sine', 0.11, 0.008);
          break;
        case 'window_fixed':
          this.tone(240, 105, 0.1, 'triangle', 0.3, 0);
          this.tone(587, 587, 0.14, 'triangle', 0.2, 0.05);
          this.tone(880, 880, 0.24, 'sine', 0.22, 0.12);
          break;
        case 'feed':
          this.tone(523, 587, 0.11, 'sine', 0.2, 0);
          this.tone(784, 880, 0.18, 'sine', 0.2, 0.08);
          break;
        case 'heal':
          this.tone(587, 587, 0.12, 'sine', 0.2, 0);
          this.tone(740, 740, 0.12, 'sine', 0.2, 0.08);
          this.tone(1174, 1174, 0.24, 'triangle', 0.22, 0.16);
          break;
        case 'upgrade':
          this.tone(330, 440, 0.08, 'square', 0.12, 0);
          this.tone(523, 659, 0.1, 'triangle', 0.2, 0.07);
          this.tone(784, 1046, 0.24, 'triangle', 0.24, 0.14);
          break;
        case 'door_knock':
          // Realistic 3 knocks on heavy timber door
          this.tone(145, 78, 0.085, 'triangle', 0.34, 0);
          this.tone(152, 80, 0.085, 'triangle', 0.32, 0.18);
          this.tone(148, 76, 0.095, 'triangle', 0.34, 0.36);
          break;
        case 'trade_ok':
          this.tone(698, 698, 0.1, 'triangle', 0.2, 0);
          this.tone(1046, 1046, 0.2, 'sine', 0.22, 0.09);
          break;
        case 'phase_night':
          this.tone(330, 220, 0.36, 'sine', 0.2, 0);
          this.noiseBurst('bandpass', 520, 2.0, 0.5, 0.2, 0.05);
          break;
        case 'phase_day':
          this.tone(440, 554, 0.18, 'triangle', 0.18, 0);
          this.tone(659, 880, 0.28, 'sine', 0.2, 0.12);
          break;
        case 'alert_cold':
          this.tone(880, 740, 0.14, 'sine', 0.18, 0);
          this.tone(880, 740, 0.14, 'sine', 0.18, 0.2);
          break;
        case 'victory_heli':
          this.tone(392, 392, 0.24, 'triangle', 0.22, 0);
          this.tone(494, 494, 0.24, 'triangle', 0.22, 0.18);
          this.tone(587, 587, 0.26, 'triangle', 0.24, 0.36);
          this.tone(784, 784, 0.65, 'sine', 0.28, 0.54);
          break;
        case 'defeat':
          this.tone(311, 233, 0.45, 'sawtooth', 0.16, 0);
          this.tone(220, 146, 0.65, 'triangle', 0.22, 0.28);
          break;
      }
    } catch {
      // safe no-op
    }
  }
}
