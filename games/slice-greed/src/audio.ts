// Zero-external-asset Web Audio API synthesizer for Slice Greed

const PENTATONIC_RATIOS = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2, 9 / 4, 5 / 2, 3];

export class SynthAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  // Continuous laser hum nodes while player is dragging an active cut
  private humOsc: OscillatorNode | null = null;
  private humGain: GainNode | null = null;
  private humFilter: BiquadFilterNode | null = null;
  private lastGrazeTickAt = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.02);
    }
    if (muted) {
      this.stopLaserHum();
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.42;
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      } catch {
        this.ctx = null;
        return;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.45);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public updateLaserHum(active: boolean, lengthNorm: number, grazing: boolean): void {
    if (!active || this.muted) {
      this.stopLaserHum();
      return;
    }
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    if (!this.humOsc) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      filter.type = 'bandpass';
      filter.Q.value = 3.2;
      gain.gain.value = 0.0001;

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);

      this.humOsc = osc;
      this.humFilter = filter;
      this.humGain = gain;
    }

    const baseFreq = grazing ? 320 + lengthNorm * 140 : 145 + lengthNorm * 120;
    const filterFreq = grazing ? 1650 : 680 + lengthNorm * 450;
    const targetGain = grazing ? 0.14 : 0.085;

    this.humOsc.frequency.setTargetAtTime(baseFreq, now, 0.03);
    this.humFilter?.frequency.setTargetAtTime(filterFreq, now, 0.03);
    this.humGain?.gain.setTargetAtTime(targetGain, now, 0.03);

    if (grazing && now - this.lastGrazeTickAt > 0.09) {
      this.lastGrazeTickAt = now;
      this.playGrazeSparkTick();
    }
  }

  public stopLaserHum(): void {
    if (!this.humOsc || !this.ctx || !this.humGain) return;
    const now = this.ctx.currentTime;
    try {
      this.humGain.gain.setTargetAtTime(0.0001, now, 0.02);
      this.humOsc.stop(now + 0.06);
    } catch {
      // already stopped
    }
    this.humOsc = null;
    this.humFilter = null;
    this.humGain = null;
  }

  private playGrazeSparkTick(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1950 + Math.random() * 450, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.045);

    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playCrystalShatter(cutRatio: number, combo: number): void {
    this.stopLaserHum();
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // 1. Crisp crystalline noise snap
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2200 + cutRatio * 1800, now);
      filter.Q.value = 1.6;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.18);
    }

    // 2. Glassy pentatonic chime scaled by combo
    const ratio = PENTATONIC_RATIOS[Math.min(combo, PENTATONIC_RATIOS.length - 1)];
    const baseFreq = 440 * ratio;
    [1, 1.5, 2.02].forEach((mult, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      const t = now + idx * 0.025;
      osc.frequency.setValueAtTime(baseFreq * mult, t);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * mult * 1.03, t + 0.18);
      g.gain.setValueAtTime(idx === 0 ? 0.2 : 0.11, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  public playGoldenBulletTime(combo: number): void {
    this.stopLaserHum();
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // 1. Deep Bullet-Time sub-bass drop (115Hz -> 36Hz)
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.28);
    subGain.gain.setValueAtTime(0.55, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.36);

    // 2. Metallic katana ring (sharp harmonic sheen)
    const ratio = PENTATONIC_RATIOS[Math.min(combo, PENTATONIC_RATIOS.length - 1)];
    const ringBase = 587.33 * ratio;
    [1, 1.5, 2.756].forEach((m, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = idx === 2 ? 'sawtooth' : 'triangle';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 900;

      const t = now + idx * 0.018;
      osc.frequency.setValueAtTime(ringBase * m, t);
      osc.frequency.exponentialRampToValueAtTime(ringBase * m * 0.985, t + 0.35);

      gain.gain.setValueAtTime(idx === 2 ? 0.14 : 0.22, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.38);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.4);
    });

    // 3. Ascending combo arpeggio sparkle
    [0, 1, 2].forEach((step) => {
      if (!this.ctx || !this.masterGain) return;
      const noteIdx = Math.min(combo + step, PENTATONIC_RATIOS.length - 1);
      const f = 523.25 * PENTATONIC_RATIOS[noteIdx];
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const t = now + 0.05 + step * 0.045;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.15, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  public playLaserSever(): void {
    this.stopLaserHum();
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    // Electric short-circuit buzz + warning drop
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.28);

    gain.gain.setValueAtTime(0.42, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.32);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1100, now);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.35, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      src.connect(filter);
      filter.connect(ng);
      ng.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.24);
    }
  }

  public playPickup(kind: 'slow' | 'shield' | 'vault'): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes =
      kind === 'vault'
        ? [523.25, 659.25, 783.99, 1046.5]
        : kind === 'shield'
          ? [440, 554.37, 659.25]
          : [783.99, 659.25, 987.77];

    notes.forEach((f, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = kind === 'vault' ? 'triangle' : 'sine';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.2, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  public playLevelClear(): void {
    this.stopLaserHum();
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    chord.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.065;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.2, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.44);
    });
  }

  public playGameOver(): void {
    this.stopLaserHum();
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [311.13, 277.18, 233.08, 174.61];
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 620;
      const t = now + idx * 0.11;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.32);
    });
  }
}
