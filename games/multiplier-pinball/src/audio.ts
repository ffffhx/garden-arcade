import type { CardRarity, SimEvent } from './types';

// Pentatonic rising scale: C5, D5, E5, G5, A5, C6, D6, E6, G6
const PENTATONIC_SCALE = [
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0,  // A5
  1046.5, // C6
  1174.66, // D6
  1318.51, // E6
  1567.98  // G6
] as const;

const COIN_WATERFALL_FREQS = [
  1864.66, // A#6
  2093.0,  // C7
  2349.32, // D7
  2637.02, // E7
  3135.96, // G7
  3520.0   // A7
] as const;

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & { webkitAudioContext?: AudioContextCtor };
  return window.AudioContext ?? win.webkitAudioContext ?? null;
}

const EVENT_PRIORITY: Record<SimEvent['type'], number> = {
  danger_breach: 120,
  fever_start: 100,
  vault_break: 95,
  airstrike: 92,
  bomb_explode: 90,
  danger_warning: 88,
  wave_clear: 85,
  brick_break: 70,
  shield_crack: 65,
  gate_split: 62,
  prism_split: 60,
  bumper_hit: 56,
  turbo_boost: 54,
  gate_overdrive: 50,
  crit_hit: 46,
  shield_bounce: 42,
  magnet_curve: 34,
  brick_hit: 28,
  ball_launch: 20
};

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted: boolean;
  private lastPlayed: Record<string, number> = {};
  private coinCursor = 0;

  constructor(initialMuted = false) {
    this.muted = initialMuted;
  }

  public unlock(): void {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return;

    try {
      if (!this.ctx) {
        const ctx = new Ctor();
        const master = ctx.createGain();
        const compressor = ctx.createDynamicsCompressor();

        // Master bus limiter/compressor so 300 simultaneous ball impacts never clip
        compressor.threshold.setValueAtTime(-14, ctx.currentTime);
        compressor.knee.setValueAtTime(12, ctx.currentTime);
        compressor.ratio.setValueAtTime(10, ctx.currentTime);
        compressor.attack.setValueAtTime(0.003, ctx.currentTime);
        compressor.release.setValueAtTime(0.12, ctx.currentTime);

        master.gain.setValueAtTime(this.muted ? 0 : 0.72, ctx.currentTime);
        master.connect(compressor);
        compressor.connect(ctx.destination);

        this.ctx = ctx;
        this.masterGain = master;
        this.compressor = compressor;
        this.noiseBuffer = this.createNoiseBuffer(ctx, 1.5);
      }

      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {
          // Ignore autoplay restriction errors until next user gesture
        });
      }
    } catch {
      // Gracefully disable audio if browser blocks AudioContext construction
      this.ctx = null;
      this.masterGain = null;
      this.compressor = null;
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, now, 0.015);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public handleEvents(events: SimEvent[], feverActive: boolean): void {
    if (this.muted || events.length === 0) return;
    if (!this.ctx || !this.masterGain) return;
    if (this.ctx.state !== 'running') return;

    // Prioritize high-impact events and cap per-frame audio dispatch for crisp clarity
    const ordered =
      events.length > 10
        ? [...events].sort((a, b) => EVENT_PRIORITY[b.type] - EVENT_PRIORITY[a.type])
        : events;

    let voicesUsed = 0;
    const maxVoicesPerFrame = 8;

    for (let i = 0; i < ordered.length && voicesUsed < maxVoicesPerFrame; i++) {
      const ev = ordered[i];
      const activeBalls = ev.activeBalls ?? 0;
      const waterfallReady = feverActive || activeBalls >= 50;

      switch (ev.type) {
        case 'brick_hit':
          if (this.allowPlay('brick_hit', 0.028)) {
            this.playBrickHit(ev.combo ?? 0, feverActive);
            voicesUsed++;
          }
          if (waterfallReady && this.allowPlay('coin_waterfall', 0.036)) {
            this.playCoinWaterfall(ev.x, feverActive);
            voicesUsed++;
          }
          break;

        case 'brick_break':
          if (this.allowPlay('brick_break', 0.042)) {
            this.playBrickBreak(false, ev.combo ?? 0);
            voicesUsed++;
          }
          if (waterfallReady && this.allowPlay('coin_waterfall', 0.032)) {
            this.playCoinWaterfall(ev.x, true);
            voicesUsed++;
          }
          break;

        case 'vault_break':
          if (this.allowPlay('vault_break', 0.085)) {
            this.playBrickBreak(true, ev.combo ?? 0);
            voicesUsed++;
          }
          break;

        case 'gate_split':
          if (this.allowPlay('gate_split', 0.038)) {
            const isTriple = (ev.value ?? 1) >= 2 || ev.color === '#ff2e97';
            this.playGateSplit(isTriple);
            voicesUsed++;
          }
          if (waterfallReady && this.allowPlay('coin_waterfall', 0.034)) {
            this.playCoinWaterfall(ev.x, feverActive);
            voicesUsed++;
          }
          break;

        case 'gate_overdrive':
          if (this.allowPlay('gate_overdrive', 0.055)) {
            this.playGateOverdrive();
            voicesUsed++;
          }
          break;

        case 'prism_split':
          if (this.allowPlay('prism_split', 0.04)) {
            this.playPrismSplit();
            voicesUsed++;
          }
          if (waterfallReady && this.allowPlay('coin_waterfall', 0.038)) {
            this.playCoinWaterfall(ev.x, feverActive);
            voicesUsed++;
          }
          break;

        case 'bumper_hit':
          if (this.allowPlay('bumper_hit', 0.045)) {
            this.playBumperHit();
            voicesUsed++;
          }
          break;

        case 'turbo_boost':
          if (this.allowPlay('turbo_boost', 0.055)) {
            this.playTurboBoost();
            voicesUsed++;
          }
          break;

        case 'bomb_explode':
          if (this.allowPlay('bomb_explode', 0.09)) {
            this.playBombExplode();
            voicesUsed++;
          }
          break;

        case 'magnet_curve':
          if (this.allowPlay('magnet_curve', 0.095)) {
            this.playMagnetCurve();
            voicesUsed++;
          }
          break;

        case 'airstrike':
          if (this.allowPlay('airstrike', 0.14)) {
            this.playAirstrike();
            voicesUsed++;
          }
          break;

        case 'fever_start':
          if (this.allowPlay('fever_start', 0.35)) {
            this.playFeverStart();
            voicesUsed++;
          }
          break;

        case 'crit_hit':
          if (this.allowPlay('crit_hit', 0.05)) {
            this.playCritHit();
            voicesUsed++;
          }
          break;

        case 'shield_bounce':
          if (this.allowPlay('shield_bounce', 0.06)) {
            this.playShieldBounce();
            voicesUsed++;
          }
          break;

        case 'shield_crack':
          if (this.allowPlay('shield_crack', 0.045)) {
            this.playShieldCrack((ev.value ?? 0) <= 0);
            voicesUsed++;
          }
          break;

        case 'danger_warning':
          if (this.allowPlay('danger_warning', 0.45)) {
            this.playDangerWarning((ev.value ?? 1) >= 2 ? 2 : 1);
            voicesUsed++;
          }
          break;

        case 'danger_breach':
          if (this.allowPlay('danger_breach', 0.5)) {
            this.playDangerBreach();
            voicesUsed++;
          }
          break;

        case 'wave_clear':
          if (this.allowPlay('wave_clear', 0.2)) {
            this.playWaveClear();
            voicesUsed++;
          }
          break;

        case 'ball_launch':
          if (this.allowPlay('ball_launch', 0.052)) {
            this.playBallLaunch();
            voicesUsed++;
          }
          break;
      }
    }
  }

  public playUiClick(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.022);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.026);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.03);

    this.playNoiseBurst(0.014, 3400, 1.8, 0.05, 'highpass');
  }

  public playCardPick(rarity: CardRarity): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const notes =
      rarity === 'epic'
        ? [523.25, 659.25, 783.99, 1046.5, 1567.98]
        : rarity === 'rare'
          ? [587.33, 880.0, 1174.66]
          : [523.25, 783.99];

    const step = rarity === 'epic' ? 0.048 : 0.055;

    notes.forEach((freq, idx) => {
      const start = now + idx * step;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = rarity === 'epic' && idx >= 2 ? 'sawtooth' : 'triangle';

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(rarity === 'epic' ? 3600 : 2800, start);

      osc.frequency.setValueAtTime(freq, start);
      const peak = rarity === 'epic' ? 0.14 : 0.12;
      const dur = idx === notes.length - 1 ? 0.28 : 0.14;

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    });

    if (rarity === 'epic') {
      // Subtle sub anchor + shimmer tail
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(130.81, now);
      subGain.gain.setValueAtTime(0.001, now);
      subGain.gain.linearRampToValueAtTime(0.18, now + 0.02);
      subGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.36);
      sub.connect(subGain);
      subGain.connect(dest);
      sub.start(now);
      sub.stop(now + 0.38);
    }
  }

  public playGadgetDrop(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    // Magnetic lock thunk
    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'sine';
    body.frequency.setValueAtTime(195, now);
    body.frequency.exponentialRampToValueAtTime(72, now + 0.075);

    bodyGain.gain.setValueAtTime(0.001, now);
    bodyGain.gain.linearRampToValueAtTime(0.24, now + 0.004);
    bodyGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.09);

    body.connect(bodyGain);
    bodyGain.connect(dest);
    body.start(now);
    body.stop(now + 0.1);

    // Crisp metallic latch click
    const latch = ctx.createOscillator();
    const latchGain = ctx.createGain();
    latch.type = 'triangle';
    latch.frequency.setValueAtTime(1240, now + 0.01);
    latch.frequency.exponentialRampToValueAtTime(840, now + 0.045);

    latchGain.gain.setValueAtTime(0.001, now + 0.01);
    latchGain.gain.linearRampToValueAtTime(0.11, now + 0.014);
    latchGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);

    latch.connect(latchGain);
    latchGain.connect(dest);
    latch.start(now + 0.01);
    latch.stop(now + 0.06);
  }

  public playUpgrade(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const chord = [440, 554.37, 659.25, 880];
    chord.forEach((freq, idx) => {
      const t = now + idx * 0.045;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.015, t + 0.16);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.14, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.24);

      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }

  public playDangerWarning(level: 1 | 2): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    // Subtle low-frequency heartbeat warning pulse (lub-dub at level 2)
    const beats = level >= 2 ? [0, 0.16] : [0];
    beats.forEach((offset, idx) => {
      const t = now + offset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(idx === 0 ? 78 : 66, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.14);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(level >= 2 ? 0.24 : 0.16, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.17);

      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.19);
    });
  }

  public playDangerBreach(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    // Urgent dual-tone alarm klaxon + heavy meltdown power-down
    [0, 0.13].forEach((offset) => {
      const t = now + offset;
      const siren = ctx.createOscillator();
      const sGain = ctx.createGain();
      siren.type = 'sawtooth';
      siren.frequency.setValueAtTime(520, t);
      siren.frequency.linearRampToValueAtTime(340, t + 0.11);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, t);

      sGain.gain.setValueAtTime(0.001, t);
      sGain.gain.linearRampToValueAtTime(0.18, t + 0.01);
      sGain.gain.exponentialRampToValueAtTime(0.0008, t + 0.12);

      siren.connect(filter);
      filter.connect(sGain);
      sGain.connect(dest);
      siren.start(t);
      siren.stop(t + 0.13);
    });

    // Sub meltdown impact
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(30, now + 0.45);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.38, now + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.48);
    sub.connect(subGain);
    subGain.connect(dest);
    sub.start(now);
    sub.stop(now + 0.5);
  }

  private playShieldCrack(broken: boolean): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(broken ? 1480 : 1120, now);
    osc.frequency.exponentialRampToValueAtTime(broken ? 620 : 880, now + (broken ? 0.11 : 0.06));

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(broken ? 0.16 : 0.11, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + (broken ? 0.12 : 0.07));

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.13);

    if (broken) {
      this.playNoiseBurst(0.08, 3200, 1.5, 0.12, 'highpass');
    }
  }

  public playGameOver(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const notes = [440, 349.23, 293.66, 174.61];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.11;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.94, t + 0.22);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1600 - idx * 280, t);
      filter.frequency.exponentialRampToValueAtTime(240, t + 0.24);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.15, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.28);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  // --- Internal Procedural Voices ---

  private playBrickHit(combo: number, feverActive: boolean): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const idx = Math.abs(combo) % PENTATONIC_SCALE.length;
    const baseFreq = PENTATONIC_SCALE[idx];
    const jitter = 1 + (Math.random() - 0.5) * 0.008;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.03, now + 0.045);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.075);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.082);

    // Octave shimmer rises with combo / FEVER
    if (combo >= 6 || feverActive) {
      const shimmer = ctx.createOscillator();
      const sGain = ctx.createGain();
      shimmer.type = 'sine';
      shimmer.frequency.setValueAtTime(baseFreq * 2 * jitter, now);

      sGain.gain.setValueAtTime(0.001, now);
      sGain.gain.linearRampToValueAtTime(feverActive ? 0.055 : 0.038, now + 0.003);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);

      shimmer.connect(sGain);
      sGain.connect(dest);
      shimmer.start(now);
      shimmer.stop(now + 0.062);
    }
  }

  private playCoinWaterfall(x: number, intense: boolean): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    // Crystalline metallic FM/harmonic high ping (1800-3800Hz) with fast 60ms decay
    this.coinCursor = (this.coinCursor + 1 + Math.floor(Math.random() * 2)) % COIN_WATERFALL_FREQS.length;
    const carrierFreq = COIN_WATERFALL_FREQS[this.coinCursor] * (0.985 + Math.random() * 0.045);
    const modFreq = carrierFreq * 1.498;

    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const env = ctx.createGain();

    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(carrierFreq, now);

    mod.type = 'sine';
    mod.frequency.setValueAtTime(modFreq, now);
    modGain.gain.setValueAtTime(carrierFreq * 0.28, now);
    modGain.gain.exponentialRampToValueAtTime(12, now + 0.05);

    const peak = intense ? 0.062 : 0.046;
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(peak, now + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0007, now + 0.062);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(env);

    // Subtle spatial stereo sparkle based on x coordinate in 450px arena
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      const pan = Math.max(-0.65, Math.min(0.65, ((x - 225) / 225) * 0.65));
      panner.pan.setValueAtTime(pan, now);
      env.connect(panner);
      panner.connect(dest);
    } else {
      env.connect(dest);
    }

    mod.start(now);
    carrier.start(now);
    mod.stop(now + 0.068);
    carrier.stop(now + 0.068);
  }

  private playBrickBreak(isVault: boolean, combo: number): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    // Deep sub-bass punch: 130Hz -> 42Hz sine drop
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(isVault ? 148 : 130, now);
    sub.frequency.exponentialRampToValueAtTime(42, now + (isVault ? 0.22 : 0.13));

    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(isVault ? 0.34 : 0.22, now + 0.004);
    subGain.gain.exponentialRampToValueAtTime(0.0008, now + (isVault ? 0.24 : 0.145));

    sub.connect(subGain);
    subGain.connect(dest);
    sub.start(now);
    sub.stop(now + (isVault ? 0.26 : 0.16));

    // Filtered crisp noise crack
    this.playNoiseBurst(isVault ? 0.15 : 0.085, isVault ? 2400 : 1900, 1.3, isVault ? 0.18 : 0.12, 'bandpass');

    if (isVault) {
      // Triumphant golden major arpeggio chord
      const vaultChord = [523.25, 659.25, 783.99, 1046.5, 1318.51];
      vaultChord.forEach((freq, i) => {
        const t = now + i * 0.042;
        const osc = ctx.createOscillator();
        const overtone = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);

        overtone.type = 'sine';
        overtone.frequency.setValueAtTime(freq * 2, t);

        const oGain = ctx.createGain();
        oGain.gain.setValueAtTime(0.32, t);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.14, t + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.32);

        osc.connect(gain);
        overtone.connect(oGain);
        oGain.connect(gain);
        gain.connect(dest);

        osc.start(t);
        overtone.start(t);
        osc.stop(t + 0.34);
        overtone.stop(t + 0.34);
      });
    } else {
      // Crisp crystalline shatter ping
      const pingFreq = PENTATONIC_SCALE[(combo + 2) % PENTATONIC_SCALE.length] * 1.5;
      const ping = ctx.createOscillator();
      const pingGain = ctx.createGain();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(pingFreq, now);
      pingGain.gain.setValueAtTime(0.001, now);
      pingGain.gain.linearRampToValueAtTime(0.075, now + 0.003);
      pingGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.07);
      ping.connect(pingGain);
      pingGain.connect(dest);
      ping.start(now);
      ping.stop(now + 0.075);
    }
  }

  private playGateSplit(isTriple: boolean): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    // Bright futuristic upward synth chirp (higher & richer for ×3)
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isTriple ? 'sawtooth' : 'triangle';
    const startF = isTriple ? 560 : 440;
    const endF = isTriple ? 1680 : 1140;

    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(endF, now + (isTriple ? 0.095 : 0.072));

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(isTriple ? 4200 : 3000, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isTriple ? 0.13 : 0.11, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + (isTriple ? 0.11 : 0.085));

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + (isTriple ? 0.12 : 0.092));

    if (isTriple) {
      const harm = ctx.createOscillator();
      const hGain = ctx.createGain();
      harm.type = 'sine';
      harm.frequency.setValueAtTime(startF * 1.5, now + 0.012);
      harm.frequency.exponentialRampToValueAtTime(endF * 1.5, now + 0.11);

      hGain.gain.setValueAtTime(0.001, now + 0.012);
      hGain.gain.linearRampToValueAtTime(0.09, now + 0.018);
      hGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.125);

      harm.connect(hGain);
      hGain.connect(dest);
      harm.start(now + 0.012);
      harm.stop(now + 0.135);
    }
  }

  private playGateOverdrive(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(360, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.065);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.Q.setValueAtTime(2.0, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.075);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.082);
  }

  private playPrismSplit(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const freqs = [987.77, 1479.98];
    freqs.forEach((f, idx) => {
      const t = now + idx * 0.016;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 1.18, t + 0.085);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.1, t + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.11);

      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.12);
    });
  }

  private playBumperHit(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    // Classic neon pinball resonant boing: 220Hz -> 520Hz -> 310Hz
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.032);
    osc.frequency.exponentialRampToValueAtTime(310, now + 0.15);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.165);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.175);

    // Punchy inner sine body
    const punch = ctx.createOscillator();
    const pGain = ctx.createGain();
    punch.type = 'sine';
    punch.frequency.setValueAtTime(160, now);
    punch.frequency.exponentialRampToValueAtTime(90, now + 0.06);
    pGain.gain.setValueAtTime(0.001, now);
    pGain.gain.linearRampToValueAtTime(0.16, now + 0.003);
    pGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.07);
    punch.connect(pGain);
    pGain.connect(dest);
    punch.start(now);
    punch.stop(now + 0.08);
  }

  private playTurboBoost(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    // Upward whoosh sweep (filtered noise + rising sine)
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.setValueAtTime(2.6, now);
      filter.frequency.setValueAtTime(480, now);
      filter.frequency.exponentialRampToValueAtTime(3200, now + 0.13);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.14, now + 0.025);
      nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.15);

      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(dest);
      src.start(now, Math.random() * 0.5, 0.16);
    }

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(1120, now + 0.12);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.12, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  private playBombExplode(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    // Heavy sub-boom: 95Hz -> 28Hz
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(95, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.34);

    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.42, now + 0.006);
    subGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.38);

    sub.connect(subGain);
    subGain.connect(dest);
    sub.start(now);
    sub.stop(now + 0.4);

    // Bandpass noise blast sweeping downward
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.setValueAtTime(1.1, now);
      filter.frequency.setValueAtTime(880, now);
      filter.frequency.exponentialRampToValueAtTime(160, now + 0.32);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.28, now + 0.008);
      nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.34);

      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(dest);
      src.start(now, Math.random() * 0.4, 0.36);
    }
  }

  private playAirstrike(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    // High-tech orbital laser discharge sweep
    const laser = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    laser.type = 'sawtooth';
    laser.frequency.setValueAtTime(2400, now);
    laser.frequency.exponentialRampToValueAtTime(175, now + 0.38);

    filter.type = 'bandpass';
    filter.Q.setValueAtTime(3.2, now);
    filter.frequency.setValueAtTime(3200, now);
    filter.frequency.exponentialRampToValueAtTime(280, now + 0.38);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.42);

    laser.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    laser.start(now);
    laser.stop(now + 0.44);

    // Impact sub shock
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(120, now + 0.02);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.34);
    subGain.gain.setValueAtTime(0.001, now + 0.02);
    subGain.gain.linearRampToValueAtTime(0.28, now + 0.03);
    subGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.36);
    sub.connect(subGain);
    subGain.connect(dest);
    sub.start(now + 0.02);
    sub.stop(now + 0.38);

    this.playNoiseBurst(0.26, 2600, 1.5, 0.16, 'highpass');
  }

  private playFeverStart(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    // Electric 4-note ascending synth fanfare
    const fanfare = [523.25, 659.25, 783.99, 1046.5];
    fanfare.forEach((freq, idx) => {
      const t = now + idx * 0.065;
      const isLast = idx === fanfare.length - 1;
      const dur = isLast ? 0.46 : 0.16;

      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc1.type = 'sawtooth';
      osc1.frequency.setValueAtTime(freq, t);
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(freq * 1.005, t);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, t);
      filter.frequency.exponentialRampToValueAtTime(5200, t + 0.09);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(isLast ? 0.18 : 0.14, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + dur);

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(dest);

      osc1.start(t);
      osc2.start(t);
      osc1.stop(t + dur + 0.02);
      osc2.stop(t + dur + 0.02);
    });

    // Sub punch at start
    const sub = ctx.createOscillator();
    const sGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(130.81, now);
    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(0.24, now + 0.015);
    sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.42);
    sub.connect(sGain);
    sGain.connect(dest);
    sub.start(now);
    sub.stop(now + 0.45);
  }

  private playCritHit(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1567.98, now);
    osc.frequency.exponentialRampToValueAtTime(2093.0, now + 0.055);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.095, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.08);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.088);
  }

  private playMagnetCurve(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.07);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.065, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.085);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  private playShieldBounce(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(720, now + 0.09);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  private playWaveClear(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const notes = [523.25, 659.25, 1046.5];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.06;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.13, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.24);

      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }

  private playBallLaunch(): void {
    const out = this.readyOutput();
    if (!out) return;
    const { ctx, dest, now } = out;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(560, now + 0.028);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.036);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.042);
  }

  // --- Helpers ---

  private readyOutput(): { ctx: AudioContext; dest: AudioNode; now: number } | null {
    if (this.muted) return null;
    if (!this.ctx) {
      this.unlock();
    }
    if (!this.ctx || !this.masterGain) return null;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
      return null;
    }
    return {
      ctx: this.ctx,
      dest: this.masterGain,
      now: this.ctx.currentTime
    };
  }

  private allowPlay(key: string, minInterval: number): boolean {
    if (!this.ctx) return false;
    const now = this.ctx.currentTime;
    const prev = this.lastPlayed[key] ?? -10;
    if (now - prev < minInterval) return false;
    this.lastPlayed[key] = now;
    return true;
  }

  private createNoiseBuffer(ctx: AudioContext, durationSeconds: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSeconds));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private playNoiseBurst(
    duration: number,
    freq: number,
    q: number,
    peakGain: number,
    filterType: BiquadFilterType
  ): void {
    const out = this.readyOutput();
    if (!out || !this.noiseBuffer) return;
    const { ctx, dest, now } = out;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, now);
    filter.Q.setValueAtTime(q, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    const maxOffset = Math.max(0, this.noiseBuffer.duration - duration - 0.05);
    src.start(now, Math.random() * maxOffset, duration + 0.02);
  }
}
