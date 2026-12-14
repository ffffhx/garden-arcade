import type { GameEvent } from '../types';

/**
 * 100% procedural Web Audio API sound synthesizer for《拆弹拧螺丝：连锁多米诺》(Bolt Pop!).
 * Zero external audio assets; lazy-initialized on first user gesture and safely no-ops
 * in headless or audio-restricted environments.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.78, now, 0.015);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {
        // Ignore autoplay rejection until next user gesture
      });
    }
  }

  public handleEvent(event: GameEvent): void {
    switch (event.type) {
      case 'screw_unscrew':
        this.playRatchetUnscrew();
        break;
      case 'screw_unlock':
        this.playScrewUnlock();
        break;
      case 'screw_land_box':
        this.playScrewLandBox(event.slotIndex ?? 0);
        break;
      case 'screw_land_dock':
        this.playScrewLandDock();
        break;
      case 'box_clear':
        this.playBoxClear(event.combo ?? 1);
        break;
      case 'plate_swing':
        this.playPlateSwing();
        break;
      case 'plate_drop':
        this.playPlateDrop(Boolean(event.heavy));
        break;
      case 'ice_shatter':
        this.playIceShatter();
        break;
      case 'bomb_defuse':
        this.playBombDefuse();
        break;
      case 'bomb_chain':
        this.playBombChain();
        break;
      case 'bomb_tick':
        this.playBombTick(Boolean(event.urgent));
        break;
      case 'wire_sever':
        this.playWireSever();
        break;
      case 'wire_blocked':
        this.playWireBlocked();
        break;
      case 'dock_warning':
        this.playDockWarning();
        break;
      case 'blocked_tap':
        this.playBlockedTap();
        break;
      case 'hint_shown':
        this.playHintChime();
        break;
      case 'powerup_used':
        this.playPowerup();
        break;
      case 'level_win':
        this.playWinFanfare();
        break;
      case 'level_lose':
        if (event.reason === 'bomb_exploded') {
          this.playBombExplosion();
        } else {
          this.playDockFullAlarm();
        }
        break;
    }
  }

  /** 3 rapid metallic ratchet clicks (ka-da-da spaced 38ms apart). */
  public playRatchetUnscrew(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const freqs = [1180, 1480, 1860];
    const filterFreqs = [2600, 3200, 4000];

    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.038;

      // High-passed crisp mechanical ratchet click
      this.spawnNoiseBurst(ctx, out, {
        start: t,
        duration: 0.024,
        filterType: 'highpass',
        freq: filterFreqs[i],
        q: 2.2,
        gain: 0.16 + i * 0.02,
      });

      // Ascending metallic resonant ping
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freqs[i], t);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.68, t + 0.036);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.14 + i * 0.02, t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.042);

      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.048);
    }
  }

  /** Crisp tuned metallic chime ascending for box slot 0, 1, 2. */
  public playScrewLandBox(slotIndex: number): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const pitches = [659.25, 783.99, 1046.5]; // E5, G5, C6
    const base = pitches[Math.max(0, Math.min(2, slotIndex))] ?? 659.25;

    // Crisp metal seat click
    this.spawnNoiseBurst(ctx, out, {
      start: now,
      duration: 0.018,
      filterType: 'bandpass',
      freq: 2800 + slotIndex * 450,
      q: 2.5,
      gain: 0.12,
    });

    // Primary chime tone
    this.spawnTone(ctx, out, {
      type: 'sine',
      freq: base,
      endFreq: base * 1.006,
      start: now,
      attack: 0.004,
      duration: 0.19,
      gain: 0.22,
    });

    // Metallic bell overtone
    this.spawnTone(ctx, out, {
      type: 'triangle',
      freq: base * 2.01,
      endFreq: base * 1.99,
      start: now,
      attack: 0.003,
      duration: 0.11,
      gain: 0.08,
    });
  }

  /** Tactile dampened wood/metal socket thud when landing in dock. */
  public playScrewLandDock(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    this.spawnTone(ctx, out, {
      type: 'sine',
      freq: 235,
      endFreq: 86,
      start: now,
      attack: 0.003,
      duration: 0.075,
      gain: 0.26,
    });

    this.spawnNoiseBurst(ctx, out, {
      start: now,
      duration: 0.026,
      filterType: 'bandpass',
      freq: 760,
      q: 1.8,
      gain: 0.14,
    });
  }

  /** Mechanical latch snap (ka-cha!) + ascending pentatonic arpeggio shifted by combo. */
  public playBoxClear(combo: number): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Mechanical latch snap: ka-cha!
    this.spawnNoiseBurst(ctx, out, {
      start: now,
      duration: 0.025,
      filterType: 'bandpass',
      freq: 1850,
      q: 1.6,
      gain: 0.22,
    });
    this.spawnNoiseBurst(ctx, out, {
      start: now + 0.032,
      duration: 0.035,
      filterType: 'highpass',
      freq: 2900,
      q: 1.4,
      gain: 0.24,
    });
    this.spawnTone(ctx, out, {
      type: 'triangle',
      freq: 340,
      endFreq: 140,
      start: now + 0.028,
      attack: 0.002,
      duration: 0.055,
      gain: 0.18,
    });

    // Bright pentatonic arpeggio: C5, D5, E5, G5, A5, C6, D6, E6
    const pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];
    const startIdx = Math.max(0, Math.min(3, Math.floor(combo) - 1));
    const notes = [
      pentatonic[startIdx],
      pentatonic[startIdx + 2],
      pentatonic[startIdx + 3],
      pentatonic[Math.min(pentatonic.length - 1, startIdx + 4)],
    ];

    notes.forEach((freq, idx) => {
      const t = now + 0.055 + idx * 0.052;
      this.spawnTone(ctx, out, {
        type: 'sine',
        freq,
        start: t,
        attack: 0.005,
        duration: 0.24 + idx * 0.03,
        gain: 0.2,
      });
      this.spawnTone(ctx, out, {
        type: 'triangle',
        freq: freq * 2,
        start: t,
        attack: 0.004,
        duration: 0.14,
        gain: 0.075,
      });
    });
  }

  /** Subtle metallic hinge creak/whoosh when a plate swings free on one screw. */
  public playPlateSwing(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Airy hinge whoosh
    const src = this.createNoiseSource(ctx);
    if (src) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 3.2;
      filter.frequency.setValueAtTime(520, now);
      filter.frequency.exponentialRampToValueAtTime(1240, now + 0.09);
      filter.frequency.exponentialRampToValueAtTime(620, now + 0.18);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.045);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      src.start(now);
      src.stop(now + 0.21);
    }

    // Subtle metallic hinge chirp
    this.spawnTone(ctx, out, {
      type: 'sine',
      freq: 640,
      endFreq: 980,
      start: now + 0.015,
      attack: 0.02,
      duration: 0.11,
      gain: 0.05,
    });
  }

  /** Resonant low-mid impact thump + metallic/acrylic ring (heavier when heavy === true). */
  public playPlateDrop(heavy: boolean): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Sub/low-mid thump
    this.spawnTone(ctx, out, {
      type: 'sine',
      freq: heavy ? 145 : 220,
      endFreq: heavy ? 38 : 74,
      start: now,
      attack: 0.004,
      duration: heavy ? 0.28 : 0.14,
      gain: heavy ? 0.42 : 0.24,
    });

    // Impact transient noise
    this.spawnNoiseBurst(ctx, out, {
      start: now,
      duration: heavy ? 0.12 : 0.055,
      filterType: 'lowpass',
      freq: heavy ? 950 : 1800,
      q: 1.0,
      gain: heavy ? 0.28 : 0.14,
    });

    // Resonant material ring
    const partials = heavy ? [340, 565, 920] : [740, 1280];
    partials.forEach((freq, idx) => {
      this.spawnTone(ctx, out, {
        type: 'triangle',
        freq,
        endFreq: freq * 0.96,
        start: now + 0.005,
        attack: 0.004,
        duration: heavy ? 0.24 - idx * 0.04 : 0.11 - idx * 0.02,
        gain: (heavy ? 0.13 : 0.075) / (idx + 1),
      });
    });
  }

  /** Multi-grain crystalline glass/ice fracture crackles + sparkling high bell harmonics. */
  public playIceShatter(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // 5 micro-staggered crystalline fracture crackles
    const crackDelays = [0, 0.018, 0.041, 0.068, 0.102];
    const crackFreqs = [4200, 5600, 3600, 6200, 4800];
    crackDelays.forEach((d, i) => {
      this.spawnNoiseBurst(ctx, out, {
        start: now + d,
        duration: 0.032 + (i % 2) * 0.015,
        filterType: 'bandpass',
        freq: crackFreqs[i],
        q: 3.8,
        gain: 0.2 - i * 0.022,
      });
    });

    // Sparkling high-register glass/ice bell harmonics
    const sparkles = [2217.46, 2793.83, 3322.44, 4186.01, 4698.64];
    sparkles.forEach((freq, i) => {
      const t = now + i * 0.026;
      this.spawnTone(ctx, out, {
        type: 'sine',
        freq,
        endFreq: freq * 1.015,
        start: t,
        attack: 0.003,
        duration: 0.19 - i * 0.018,
        gain: 0.11 - i * 0.012,
      });
    });
  }

  /** Punchy pitch-dropped sub-bass thump + crisp crackle burst + bright heroic triad hit. */
  public playBombChain(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Deep punchy sub-bass drop
    this.spawnTone(ctx, out, {
      type: 'sine',
      freq: 155,
      endFreq: 30,
      start: now,
      attack: 0.004,
      duration: 0.34,
      gain: 0.48,
    });

    // Mid punch crunch
    this.spawnTone(ctx, out, {
      type: 'triangle',
      freq: 290,
      endFreq: 64,
      start: now,
      attack: 0.003,
      duration: 0.16,
      gain: 0.22,
    });

    // Crisp fiery crackle burst
    this.spawnNoiseBurst(ctx, out, {
      start: now,
      duration: 0.19,
      filterType: 'bandpass',
      freq: 1650,
      q: 0.9,
      gain: 0.3,
    });
    this.spawnNoiseBurst(ctx, out, {
      start: now + 0.04,
      duration: 0.14,
      filterType: 'highpass',
      freq: 3400,
      q: 1.2,
      gain: 0.18,
    });

    // Bright heroic triad hit (C5 + E5 + G5)
    const triad = [523.25, 659.25, 783.99, 1046.5];
    triad.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      const t = now + 0.025 + idx * 0.012;

      osc.type = idx < 3 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, t);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3200, t);
      filter.frequency.exponentialRampToValueAtTime(950, t + 0.36);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(idx === 3 ? 0.1 : 0.095, t + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.4);
    });
  }

  /** Crisp metallic "clang / 铛" feedback when tapping a screw blocked by an upper plate. */
  public playBlockedTap(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Crisp metallic plate strike transient
    this.spawnNoiseBurst(ctx, out, {
      start: now,
      duration: 0.028,
      filterType: 'bandpass',
      freq: 2450,
      q: 3.4,
      gain: 0.22,
    });

    // Inharmonic metallic "dang!" bell partials
    const partials = [780, 1215, 1980];
    partials.forEach((freq, i) => {
      this.spawnTone(ctx, out, {
        type: i === 0 ? 'triangle' : 'sine',
        freq,
        endFreq: freq * 0.96,
        start: now,
        attack: 0.002,
        duration: 0.14 - i * 0.025,
        gain: 0.17 / (i + 1),
      });
    });
  }

  /** Subtle luminous chime when an occluded screw unlocks after an upper plate swings or drops. */
  public playScrewUnlock(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    [880, 1318.51].forEach((freq, i) => {
      this.spawnTone(ctx, out, {
        type: 'sine',
        freq,
        start: now + i * 0.04,
        attack: 0.004,
        duration: 0.14,
        gain: 0.09,
      });
    });
  }

  /** Electric crackle + snappy copper wire sever chime when a twin-wire pair is unlocked and cut. */
  public playWireSever(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    this.spawnNoiseBurst(ctx, out, {
      start: now,
      duration: 0.09,
      filterType: 'bandpass',
      freq: 3600,
      q: 2.2,
      gain: 0.24,
    });
    [987.77, 1479.98, 1975.53].forEach((freq, i) => {
      this.spawnTone(ctx, out, {
        type: 'sawtooth',
        freq,
        endFreq: freq * 1.05,
        start: now + i * 0.028,
        attack: 0.003,
        duration: 0.12,
        gain: 0.085,
      });
    });
  }

  /** Short electric buzz when tapping a twin-wire screw whose partner is still blocked. */
  public playWireBlocked(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    [0, 0.07].forEach((off) => {
      this.spawnTone(ctx, out, {
        type: 'sawtooth',
        freq: 290,
        endFreq: 210,
        start: now + off,
        attack: 0.004,
        duration: 0.055,
        gain: 0.14,
      });
    });
  }

  /** Satisfying triumphant bomb-defusal confirmation chime. */
  public playBombDefuse(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    [587.33, 880, 1174.66].forEach((freq, i) => {
      this.spawnTone(ctx, out, {
        type: 'triangle',
        freq,
        start: now + i * 0.048,
        attack: 0.004,
        duration: 0.22,
        gain: 0.18,
      });
    });
  }

  /** Lightbulb aha chime for the solver-driven tactical hint button. */
  public playHintChime(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    [1046.5, 1567.98].forEach((freq, i) => {
      this.spawnTone(ctx, out, {
        type: 'sine',
        freq,
        start: now + i * 0.055,
        attack: 0.005,
        duration: 0.18,
        gain: 0.14,
      });
    });
  }

  /** Clean upward harmonic shimmer for powerup activation. */
  public playPowerup(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const notes = [783.99, 987.77, 1174.66, 1567.98]; // G5, B5, D6, G6
    notes.forEach((freq, i) => {
      const t = now + i * 0.045;
      this.spawnTone(ctx, out, {
        type: 'sine',
        freq,
        start: t,
        attack: 0.008,
        duration: 0.24,
        gain: 0.16,
      });
      this.spawnTone(ctx, out, {
        type: 'triangle',
        freq: freq * 1.5,
        start: t + 0.005,
        attack: 0.006,
        duration: 0.15,
        gain: 0.055,
      });
    });
  }

  /** Joyful 5-note pentatonic victory chord fanfare. */
  public playWinFanfare(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const melody = [523.25, 587.33, 659.25, 783.99, 1046.5]; // C5 D5 E5 G5 C6
    melody.forEach((freq, i) => {
      const t = now + i * 0.085;
      const isLast = i === melody.length - 1;
      this.spawnTone(ctx, out, {
        type: 'triangle',
        freq,
        start: t,
        attack: 0.008,
        duration: isLast ? 0.62 : 0.22,
        gain: isLast ? 0.24 : 0.18,
      });
      this.spawnTone(ctx, out, {
        type: 'sine',
        freq: freq * 2,
        start: t,
        attack: 0.008,
        duration: isLast ? 0.45 : 0.14,
        gain: 0.08,
      });
    });

    // Warm celebratory final major chord swell
    const chord = [523.25, 659.25, 783.99];
    const chordStart = now + 0.34;
    chord.forEach((freq) => {
      this.spawnTone(ctx, out, {
        type: 'sine',
        freq,
        start: chordStart,
        attack: 0.03,
        duration: 0.68,
        gain: 0.12,
      });
    });
  }

  /** Bomb countdown tick: subtle mechanical click normally, urgent rapid double alarm beep when <= 2. */
  public playBombTick(urgent: boolean): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    if (!urgent) {
      this.spawnTone(ctx, out, {
        type: 'triangle',
        freq: 920,
        endFreq: 680,
        start: now,
        attack: 0.002,
        duration: 0.045,
        gain: 0.1,
      });
      return;
    }

    // Urgent rapid double-beep ticking alarm (di-da-di!)
    const beeps = [0, 0.085, 0.17];
    beeps.forEach((offset, i) => {
      const t = now + offset;
      this.spawnTone(ctx, out, {
        type: 'square',
        freq: i === 2 ? 1560 : 1240,
        endFreq: i === 2 ? 1320 : 1120,
        start: t,
        attack: 0.003,
        duration: 0.055,
        gain: 0.16,
      });
    });
  }

  /** Warning chime when dock reaches 4/5 occupied (1 slot remaining). */
  public playDockWarning(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    [0, 0.11].forEach((offset) => {
      this.spawnTone(ctx, out, {
        type: 'sawtooth',
        freq: 620,
        endFreq: 480,
        start: now + offset,
        attack: 0.005,
        duration: 0.08,
        gain: 0.13,
      });
    });
  }

  /** Dramatic dock-full red alert buzzer + descending fail horn. */
  public playDockFullAlarm(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Two sharp red-alert buzzes
    [0, 0.14].forEach((offset) => {
      this.spawnTone(ctx, out, {
        type: 'sawtooth',
        freq: 440,
        endFreq: 390,
        start: now + offset,
        attack: 0.006,
        duration: 0.1,
        gain: 0.18,
      });
    });
    this.playFailTone();
  }

  /** Massive bomb detonation explosion boom + shockwave crackle + fail tone. */
  public playBombExplosion(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Heavy sub-bass explosion boom
    this.spawnTone(ctx, out, {
      type: 'sine',
      freq: 140,
      endFreq: 24,
      start: now,
      attack: 0.004,
      duration: 0.58,
      gain: 0.56,
    });
    this.spawnTone(ctx, out, {
      type: 'sawtooth',
      freq: 220,
      endFreq: 42,
      start: now,
      attack: 0.004,
      duration: 0.34,
      gain: 0.28,
    });

    // Wide blast crackle & rumble noise
    this.spawnNoiseBurst(ctx, out, {
      start: now,
      duration: 0.45,
      filterType: 'lowpass',
      freq: 1400,
      q: 0.7,
      gain: 0.42,
    });
    this.spawnNoiseBurst(ctx, out, {
      start: now + 0.03,
      duration: 0.28,
      filterType: 'bandpass',
      freq: 2600,
      q: 1.0,
      gain: 0.24,
    });

    this.playFailTone();
  }

  /** Gentle descending muted brass tone on level fail. */
  public playFailTone(): void {
    const ready = this.getOutput();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const notes = [329.63, 293.66, 246.94, 220.0]; // E4, D4, B3, A3
    notes.forEach((freq, i) => {
      const t = now + i * 0.135;
      const dur = i === notes.length - 1 ? 0.42 : 0.16;

      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      if (i === notes.length - 1) {
        osc.frequency.exponentialRampToValueAtTime(freq * 0.94, t + dur);
      }

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(760 - i * 80, t);
      filter.frequency.exponentialRampToValueAtTime(320, t + dur);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.14, t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    });
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;

      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.78;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 8;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.15;

      master.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.compressor = compressor;
      this.noiseBuffer = this.buildNoiseBuffer(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  private getOutput(): { ctx: AudioContext; out: GainNode } | null {
    if (this.muted) return null;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return null;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {
        // Safe no-op in headless or pre-gesture state
      });
    }
    return { ctx, out: this.masterGain };
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.0);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createNoiseSource(ctx: AudioContext): AudioBufferSourceNode | null {
    if (!this.noiseBuffer) return null;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    return src;
  }

  private spawnNoiseBurst(
    ctx: AudioContext,
    out: AudioNode,
    opts: {
      start: number;
      duration: number;
      filterType: BiquadFilterType;
      freq: number;
      q: number;
      gain: number;
    },
  ): void {
    const src = this.createNoiseSource(ctx);
    if (!src) return;

    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType;
    filter.frequency.setValueAtTime(opts.freq, opts.start);
    filter.Q.setValueAtTime(opts.q, opts.start);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, opts.start);
    gain.gain.linearRampToValueAtTime(opts.gain, opts.start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(opts.start);
    src.stop(opts.start + opts.duration + 0.015);
  }

  private spawnTone(
    ctx: AudioContext,
    out: AudioNode,
    opts: {
      type: OscillatorType;
      freq: number;
      endFreq?: number;
      start: number;
      attack: number;
      duration: number;
      gain: number;
    },
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = opts.type;
    osc.frequency.setValueAtTime(opts.freq, opts.start);
    if (opts.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, opts.endFreq),
        opts.start + opts.duration,
      );
    }

    gain.gain.setValueAtTime(0.0001, opts.start);
    gain.gain.linearRampToValueAtTime(opts.gain, opts.start + opts.attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.duration);

    osc.connect(gain);
    gain.connect(out);
    osc.start(opts.start);
    osc.stop(opts.start + opts.duration + 0.02);
  }
}
