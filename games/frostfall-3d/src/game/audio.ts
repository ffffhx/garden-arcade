import { BUNKER_BOUNDS, FLARE_SPEC, RADAR_STATION_SPEC } from '../config';
import type { AudioDebugInfo, GameEvent, GameStateSnapshot } from '../types';

type WebkitWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

type MusicMood = AudioDebugInfo['musicMood'];

interface SpatialChannel {
  input: GainNode;
  panner: StereoPannerNode | null;
  busyUntil: number;
}

interface SpatialMix {
  pan: number;
  gainScale: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class SoundEngine {
  public enabled = true;
  private volume = 0.78;
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Persistent Outdoor Bus (lowpass muffled when indoors, crisp icy highs outdoors)
  private outdoorFilter: BiquadFilterNode | null = null;
  private outdoorPanner: StereoPannerNode | null = null;
  private windShapeFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windSource: AudioBufferSourceNode | null = null;

  // Persistent Indoor Hearth & Kitchen Bus (centered indoors, panned toward furnace outdoors)
  private indoorPanner: StereoPannerNode | null = null;
  private fireFilter: BiquadFilterNode | null = null;
  private fireGain: GainNode | null = null;
  private fireSource: AudioBufferSourceNode | null = null;
  private simmerFilter: BiquadFilterNode | null = null;
  private simmerGain: GainNode | null = null;
  private simmerSource: AudioBufferSourceNode | null = null;

  // Persistent Broken Window Cold Draft Loop
  private draftFilter: BiquadFilterNode | null = null;
  private draftPanner: StereoPannerNode | null = null;
  private draftGain: GainNode | null = null;
  private draftSource: AudioBufferSourceNode | null = null;

  // Persistent Adaptive Nordic Music Bus (shared filter + gain; zero persistent oscillators)
  private musicFilter: BiquadFilterNode | null = null;
  private musicGain: GainNode | null = null;

  // Fixed pool of 6 reusable spatial channels (4 outdoor via outdoorFilter + 2 indoor/direct)
  private outdoorPool: SpatialChannel[] = [];
  private indoorPool: SpatialChannel[] = [];
  private outdoorPoolCursor = 0;
  private indoorPoolCursor = 0;

  private noiseBuffer: AudioBuffer | null = null;

  // Timers & procedural music state
  private rotorTimer = 0;
  private crackleTimer = 0;
  private bubbleTimer = 0;
  private musicTimer = 0.65;
  private musicStep = 0;
  private auroraChimeTimer = 1.4;
  private auroraChimeStep = 0;

  // Tracked live telemetry (updated even when AudioContext is suspended for headless QA)
  private indoors = true;
  private lowpassCutoffHz = 380;
  private outdoorPan = 0;
  private hearthPan = 0;
  private musicMood: MusicMood = 'idle';
  private activeLoopNodes = 0;
  private hapticsTriggeredCount = 0;
  private lastPlayerX = 0;
  private lastPlayerZ = 0.6;

  constructor() {
    // Lazy audio context initialization on first user gesture
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    try {
      if (!this.ctx) {
        const AudioCtor = window.AudioContext || (window as WebkitWindow).webkitAudioContext;
        if (!AudioCtor) return;
        this.ctx = new AudioCtor();
        this.setupAmbienceGraph(this.ctx);
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
    } catch {
      // Headless browser or audio device unavailable
    }
  }

  private createSafePanner(ctx: AudioContext): StereoPannerNode | null {
    try {
      if (typeof ctx.createStereoPanner === 'function') {
        return ctx.createStereoPanner();
      }
    } catch {
      // StereoPannerNode unavailable in this environment
    }
    return null;
  }

  private setupAmbienceGraph(ctx: AudioContext): void {
    const master = ctx.createGain();
    master.gain.value = this.enabled ? this.volume : 0;
    master.connect(ctx.destination);
    this.masterGain = master;

    // Generate 2-second pink-ish noise buffer shared by loops & one-shots
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = clamp((b0 + b1 + b2 + white * 0.16) * 0.65, -1, 1);
    }
    this.noiseBuffer = buffer;

    // --- 1. Outdoor Bus (persistent lowpass filter Q=1.15 + wind stereo panner) ---
    const outdoorFilter = ctx.createBiquadFilter();
    outdoorFilter.type = 'lowpass';
    outdoorFilter.frequency.value = this.lowpassCutoffHz;
    outdoorFilter.Q.value = 1.15;
    outdoorFilter.connect(master);
    this.outdoorFilter = outdoorFilter;

    const outdoorPanner = this.createSafePanner(ctx);
    if (outdoorPanner) {
      outdoorPanner.pan.value = this.outdoorPan;
      outdoorPanner.connect(outdoorFilter);
    }
    this.outdoorPanner = outdoorPanner;

    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buffer;
    windSrc.loop = true;

    const windShapeFilter = ctx.createBiquadFilter();
    windShapeFilter.type = 'bandpass';
    windShapeFilter.frequency.value = 620;
    windShapeFilter.Q.value = 0.72;

    const windGain = ctx.createGain();
    windGain.gain.value = 0.08;

    windSrc.connect(windShapeFilter);
    windShapeFilter.connect(windGain);
    windGain.connect(outdoorPanner ?? outdoorFilter);
    windSrc.start();

    this.windSource = windSrc;
    this.windShapeFilter = windShapeFilter;
    this.windGain = windGain;

    // --- 2. Indoor Hearth & Kitchen Bus (hearth rumble + warm stew simmer -> indoor panner) ---
    const indoorPanner = this.createSafePanner(ctx);
    if (indoorPanner) {
      indoorPanner.pan.value = this.hearthPan;
      indoorPanner.connect(master);
    }
    this.indoorPanner = indoorPanner;
    const indoorDest: AudioNode = indoorPanner ?? master;

    const fireSrc = ctx.createBufferSource();
    fireSrc.buffer = buffer;
    fireSrc.loop = true;

    const fireFilter = ctx.createBiquadFilter();
    fireFilter.type = 'bandpass';
    fireFilter.frequency.value = 185;
    fireFilter.Q.value = 1.1;

    const fireGain = ctx.createGain();
    fireGain.gain.value = 0;

    fireSrc.connect(fireFilter);
    fireFilter.connect(fireGain);
    fireGain.connect(indoorDest);
    fireSrc.start();

    this.fireSource = fireSrc;
    this.fireFilter = fireFilter;
    this.fireGain = fireGain;

    const simmerSrc = ctx.createBufferSource();
    simmerSrc.buffer = buffer;
    simmerSrc.loop = true;

    const simmerFilter = ctx.createBiquadFilter();
    simmerFilter.type = 'bandpass';
    simmerFilter.frequency.value = 510;
    simmerFilter.Q.value = 2.4;

    const simmerGain = ctx.createGain();
    simmerGain.gain.value = 0;

    simmerSrc.connect(simmerFilter);
    simmerFilter.connect(simmerGain);
    simmerGain.connect(indoorDest);
    simmerSrc.start(0, 0.7);

    this.simmerSource = simmerSrc;
    this.simmerFilter = simmerFilter;
    this.simmerGain = simmerGain;

    // --- 3. Broken Window Cold Draft Loop (bandpass + panner + gain -> master) ---
    const draftSrc = ctx.createBufferSource();
    draftSrc.buffer = buffer;
    draftSrc.loop = true;

    const draftFilter = ctx.createBiquadFilter();
    draftFilter.type = 'bandpass';
    draftFilter.frequency.value = 1480;
    draftFilter.Q.value = 2.7;

    const draftPanner = this.createSafePanner(ctx);
    const draftGain = ctx.createGain();
    draftGain.gain.value = 0;

    draftSrc.connect(draftFilter);
    if (draftPanner) {
      draftFilter.connect(draftPanner);
      draftPanner.connect(draftGain);
    } else {
      draftFilter.connect(draftGain);
    }
    draftGain.connect(master);
    draftSrc.start(0, 1.3);

    this.draftSource = draftSrc;
    this.draftFilter = draftFilter;
    this.draftPanner = draftPanner;
    this.draftGain = draftGain;

    this.activeLoopNodes = 4;

    // --- 4. Shared Adaptive Music Bus ---
    const musicFilter = ctx.createBiquadFilter();
    musicFilter.type = 'lowpass';
    musicFilter.frequency.value = 1400;
    musicFilter.Q.value = 0.85;

    const musicGain = ctx.createGain();
    musicGain.gain.value = 0.24;

    musicFilter.connect(musicGain);
    musicGain.connect(master);
    this.musicFilter = musicFilter;
    this.musicGain = musicGain;

    // --- 5. Fixed Pool of 6 Reusable Spatial Channels (4 outdoor + 2 indoor/direct) ---
    this.outdoorPool = [];
    for (let i = 0; i < 4; i++) {
      const input = ctx.createGain();
      input.gain.value = 1.0;
      const panner = this.createSafePanner(ctx);
      if (panner) {
        input.connect(panner);
        panner.connect(outdoorFilter);
      } else {
        input.connect(outdoorFilter);
      }
      this.outdoorPool.push({ input, panner, busyUntil: 0 });
    }

    this.indoorPool = [];
    for (let i = 0; i < 2; i++) {
      const input = ctx.createGain();
      input.gain.value = 1.0;
      const panner = this.createSafePanner(ctx);
      if (panner) {
        input.connect(panner);
        panner.connect(master);
      } else {
        input.connect(master);
      }
      this.indoorPool.push({ input, panner, busyUntil: 0 });
    }
  }

  public toggleMute(): boolean {
    this.enabled = !this.enabled;
    this.applyMasterVolume();
    return this.enabled;
  }

  public setVolume(vol: number): void {
    const safe = Number.isFinite(vol) ? clamp(vol, 0, 1) : this.volume;
    this.volume = safe;
    this.applyMasterVolume();
  }

  public getVolume(): number {
    return this.volume;
  }

  private applyMasterVolume(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.enabled ? this.volume : 0;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(target, now, 0.04);
  }

  private isHapticsSupported(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  }

  public triggerHaptic(pattern: number | number[]): boolean {
    this.hapticsTriggeredCount += 1;
    if (!this.isHapticsSupported()) return false;
    try {
      return Boolean(navigator.vibrate(pattern));
    } catch {
      return false;
    }
  }

  public computeSpatialMix(
    sourceX: number,
    sourceZ: number,
    playerX: number,
    playerZ: number
  ): SpatialMix {
    const dx = sourceX - playerX;
    const dz = sourceZ - playerZ;
    const dist = Math.hypot(dx, dz);
    const pan = clamp(dx / 11.5, -0.85, 0.85);
    const gainScale = clamp(1 / (1 + dist * 0.085), 0.22, 1.0);
    return { pan, gainScale };
  }

  private acquireSpatialTarget(
    bus: 'outdoor' | 'indoor',
    pan: number,
    holdDurationSec: number
  ): AudioNode | null {
    if (!this.ctx || !this.masterGain) return null;
    const pool = bus === 'outdoor' ? this.outdoorPool : this.indoorPool;
    if (pool.length === 0) {
      return bus === 'outdoor' ? this.outdoorFilter ?? this.masterGain : this.masterGain;
    }
    const now = this.ctx.currentTime;
    let chosen: SpatialChannel | null = null;
    for (const ch of pool) {
      if (ch.busyUntil <= now) {
        chosen = ch;
        break;
      }
    }
    if (!chosen) {
      if (bus === 'outdoor') {
        chosen = pool[this.outdoorPoolCursor % pool.length];
        this.outdoorPoolCursor = (this.outdoorPoolCursor + 1) % pool.length;
      } else {
        chosen = pool[this.indoorPoolCursor % pool.length];
        this.indoorPoolCursor = (this.indoorPoolCursor + 1) % pool.length;
      }
    }
    chosen.busyUntil = Math.max(chosen.busyUntil, now + holdDurationSec);
    if (chosen.panner) {
      chosen.panner.pan.setTargetAtTime(clamp(pan, -0.85, 0.85), now, 0.012);
    }
    return chosen.input;
  }

  public getDebugInfo(): AudioDebugInfo {
    return {
      enabled: this.enabled,
      muted: !this.enabled || this.volume <= 0.001,
      volume: Math.round(this.volume * 1000) / 1000,
      contextState: this.ctx ? this.ctx.state : 'uninitialized',
      indoors: this.indoors,
      lowpassCutoffHz: Math.round(this.lowpassCutoffHz),
      outdoorPan: Math.round(this.outdoorPan * 1000) / 1000,
      hearthPan: Math.round(this.hearthPan * 1000) / 1000,
      musicMood: this.musicMood,
      activeLoopNodes: this.activeLoopNodes,
      hapticsSupported: this.isHapticsSupported(),
      hapticsTriggeredCount: this.hapticsTriggeredCount,
    };
  }

  public updateAmbience(state: GameStateSnapshot, dt: number): void {
    const safeDt = Math.max(0, Math.min(dt, 0.25));
    this.lastPlayerX = state.player.x;
    this.lastPlayerZ = state.player.z;

    const indoors = state.player.insideBunker || state.cutawayTarget > 0.55;
    const storm = clamp(state.weather.stormIntensity, 0, 1);
    const surgeBoost = state.weather.surgeActive || state.endless.iceTideActive ? 1.3 : 1.0;

    // Smooth outdoor lowpass target: ~380Hz indoors vs ~2400Hz outdoors (up to 2800Hz in Day 3+ / surge / ice-tide)
    const dayBonus = state.weather.day >= 3 ? 180 : state.weather.day === 2 ? 75 : 0;
    const surgeCutoffBonus = state.weather.surgeActive || state.endless.iceTideActive ? 175 : 0;
    const gustBreath = Math.sin(state.elapsedRealSec * 1.35) * 35;

    const targetCutoff = indoors
      ? clamp(368 + storm * 28 + (state.weather.surgeActive ? 14 : 0), 350, 420)
      : clamp(2340 + storm * 140 + dayBonus + surgeCutoffBonus + gustBreath, 2300, 2800);

    // Outdoor wind pan: subtle stereo sway aligned with windX & doorway orientation
    const windPanBias = clamp(state.weather.windX * 0.26, -0.45, 0.45);
    const targetOutdoorPan = indoors
      ? clamp(windPanBias * 0.5 + (BUNKER_BOUNDS.doorCenterX - state.player.x) * 0.05, -0.5, 0.5)
      : clamp(windPanBias + Math.sin(state.elapsedRealSec * 0.55) * 0.12, -0.6, 0.6);

    // Indoor hearth spatial mix: centered indoors (0), panned & attenuated toward furnace outdoors
    const hearthMix = this.computeSpatialMix(
      BUNKER_BOUNDS.furnaceX,
      BUNKER_BOUNDS.furnaceZ,
      state.player.x,
      state.player.z
    );
    const targetHearthPan = indoors ? 0 : hearthMix.pan;

    // Adaptive music mood selection
    const hasWolfThreat = state.wolves.some((w) => w.behavior === 'stalk');
    const prevMood = this.musicMood;
    let nextMood: MusicMood;
    if (state.mode === 'victory' || state.flare.launched) {
      nextMood = 'rescue_triumph';
    } else if (state.mode !== 'playing') {
      nextMood = 'idle';
    } else if (
      !indoors ||
      state.weather.surgeActive ||
      state.icequake.active ||
      state.endless.iceTideActive ||
      hasWolfThreat
    ) {
      nextMood = 'tense_outdoor';
    } else {
      nextMood = 'warm_indoor';
    }

    // Update live debug telemetry even if AudioContext is suspended (headless QA friendly)
    this.indoors = indoors;
    this.lowpassCutoffHz = targetCutoff;
    this.outdoorPan = targetOutdoorPan;
    this.hearthPan = targetHearthPan;
    this.musicMood = nextMood;

    if (prevMood !== nextMood) {
      this.musicTimer = Math.min(this.musicTimer, 0.35);
      this.musicStep = 0;
    }

    // Apply live audio parameters only when AudioContext is running & enabled
    if (
      !this.ctx ||
      !this.enabled ||
      this.ctx.state !== 'running' ||
      !this.outdoorFilter ||
      !this.windGain ||
      !this.fireGain
    ) {
      return;
    }

    const now = this.ctx.currentTime;

    // 1. Outdoor lowpass cutoff & wind loop dynamics
    this.outdoorFilter.frequency.setTargetAtTime(targetCutoff, now, 0.14);
    if (this.outdoorPanner) {
      this.outdoorPanner.pan.setTargetAtTime(targetOutdoorPan, now, 0.16);
    }
    if (this.windShapeFilter) {
      const howlCenter = indoors
        ? 440 + storm * 160
        : 760 + storm * 680 * surgeBoost + Math.sin(state.elapsedRealSec * 1.4) * 150;
      this.windShapeFilter.frequency.setTargetAtTime(clamp(howlCenter, 260, 2200), now, 0.16);
    }
    const targetWindGain = indoors
      ? (0.075 + storm * 0.08) * surgeBoost
      : (0.12 + storm * 0.17) * surgeBoost;
    this.windGain.gain.setTargetAtTime(Math.min(0.34, targetWindGain), now, 0.16);

    // 2. Indoor hearth rumble + warm stew simmer bus
    if (this.indoorPanner) {
      this.indoorPanner.pan.setTargetAtTime(targetHearthPan, now, 0.14);
    }
    const hearthAtten = indoors ? 1.0 : hearthMix.gainScale * 0.36;
    const fireLevel =
      state.furnace.heatOutput > 0.05
        ? 0.115 *
          hearthAtten *
          (0.42 + state.furnace.heatOutput * 0.8 + state.furnace.stokeFlare * 0.5)
        : 0;
    this.fireGain.gain.setTargetAtTime(fireLevel, now, 0.15);

    if (this.simmerGain) {
      const hasCookActive = state.survivors.some(
        (s) => s.alive && s.job === 'cook' && s.workActive
      );
      const simmerBase =
        state.furnace.heatOutput > 0.15 && state.mode === 'playing'
          ? (hasCookActive ? 0.042 : 0.022) * hearthAtten * (0.5 + state.furnace.heatOutput * 0.5)
          : 0;
      this.simmerGain.gain.setTargetAtTime(simmerBase, now, 0.22);
    }

    // Subtle hearth ember crackles routed through indoor panner
    if (state.furnace.heatOutput > 0.15 && state.mode === 'playing') {
      this.crackleTimer -= safeDt;
      if (this.crackleTimer <= 0) {
        this.crackleTimer = (indoors ? 0.48 : 0.95) + Math.random() * 1.05;
        this.playEmberCrackle(hearthAtten);
      }
      if (indoors) {
        this.bubbleTimer -= safeDt;
        if (this.bubbleTimer <= 0) {
          this.bubbleTimer = 0.75 + Math.random() * 1.35;
          this.playStewBubble(hearthAtten);
        }
      }
    }

    // 3. Broken window cold draft hiss loop panned toward nearest broken window
    if (this.draftGain && this.draftFilter) {
      let nearestBroken: { x: number; z: number; dist: number } | null = null;
      let brokenCount = 0;
      for (const w of state.windows) {
        if (!w.broken) continue;
        brokenCount += 1;
        const dist = Math.hypot(w.x - state.player.x, w.z - state.player.z);
        if (!nearestBroken || dist < nearestBroken.dist) {
          nearestBroken = { x: w.x, z: w.z, dist };
        }
      }
      if (nearestBroken && brokenCount > 0) {
        const draftMix = this.computeSpatialMix(
          nearestBroken.x,
          nearestBroken.z,
          state.player.x,
          state.player.z
        );
        if (this.draftPanner) {
          this.draftPanner.pan.setTargetAtTime(draftMix.pan, now, 0.12);
        }
        const draftFreq = 1280 + storm * 520 + Math.sin(state.elapsedRealSec * 2.2) * 140;
        this.draftFilter.frequency.setTargetAtTime(draftFreq, now, 0.16);
        const draftLevel =
          Math.min(0.11, (0.032 + brokenCount * 0.018 + storm * 0.032) * draftMix.gainScale) *
          (indoors ? 1.0 : 0.65);
        this.draftGain.gain.setTargetAtTime(draftLevel, now, 0.14);
      } else {
        this.draftGain.gain.setTargetAtTime(0, now, 0.16);
      }
    }

    // 4. Adaptive procedural Nordic winter cello / electric piano motif
    this.updateMusicMotif(safeDt, now);

    // 4b. Ethereal Polar-Night Aurora Wind-Chime Pad (Day 3 night or Endless Polar Night)
    const isNightHour = state.weather.hourOfDay >= 19 || state.weather.hourOfDay < 6;
    const isPolarNightAurora =
      state.mode === 'playing' &&
      (state.endless.active || (state.weather.hours >= 48 && isNightHour));
    if (isPolarNightAurora) {
      this.updateAuroraChimePad(safeDt, indoors, state.endless.iceTideActive);
    } else {
      this.auroraChimeTimer = Math.min(this.auroraChimeTimer, 1.2);
    }

    // 5. Rhythmic helicopter rotor thrum spatially positioned at rescue landing pad
    const heliActive =
      (state.mode === 'victory' && state.rescueTimer > 0) || state.boarding.heliLanded > 0.05;
    if (heliActive) {
      this.rotorTimer -= safeDt;
      if (this.rotorTimer <= 0) {
        this.rotorTimer = 0.155;
        const heliMix = this.computeSpatialMix(
          state.boarding.padX,
          state.boarding.padZ,
          state.player.x,
          state.player.z
        );
        const intensity = Math.max(0.35 + state.rescueTimer * 0.65, state.boarding.heliLanded);
        this.playRotorThump(intensity * heliMix.gainScale, heliMix.pan);
      }
    }
  }

  private updateMusicMotif(dt: number, now: number): void {
    if (!this.ctx || !this.musicFilter || !this.musicGain) return;

    const moodFilterHz =
      this.musicMood === 'rescue_triumph'
        ? 1850
        : this.musicMood === 'warm_indoor'
          ? 1380
          : this.musicMood === 'tense_outdoor'
            ? 940
            : 1050;
    const moodGainLevel =
      this.musicMood === 'rescue_triumph'
        ? 0.28
        : this.musicMood === 'warm_indoor'
          ? 0.24
          : this.musicMood === 'tense_outdoor'
            ? 0.22
            : 0.14;

    this.musicFilter.frequency.setTargetAtTime(moodFilterHz, now, 0.35);
    this.musicGain.gain.setTargetAtTime(moodGainLevel, now, 0.35);

    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;

    const step = this.musicStep;
    this.musicStep = (this.musicStep + 1) % 4;

    if (this.musicMood === 'warm_indoor') {
      // Nordic major-9th electric piano + soft warm cello drone (Dmaj9 -> F#m7 -> Gmaj7 -> A6)
      const chords: Array<{ bass: number; notes: number[] }> = [
        { bass: 146.83, notes: [293.66, 369.99, 554.37, 659.25] }, // Dmaj9
        { bass: 185.0, notes: [277.18, 329.63, 440.0, 554.37] }, // F#m7
        { bass: 196.0, notes: [293.66, 369.99, 493.88, 587.33] }, // Gmaj7
        { bass: 220.0, notes: [277.18, 329.63, 369.99, 440.0] }, // A6
      ];
      const ch = chords[step];
      this.playMusicVoice('triangle', ch.bass, 2.75, 0.14, 0.42, 0);
      this.playMusicVoice('sine', ch.notes[0], 2.15, 0.085, 0.04, 0.08);
      this.playMusicVoice('sine', ch.notes[2], 1.95, 0.068, 0.04, 0.56);
      this.playMusicVoice('sine', ch.notes[3], 1.8, 0.052, 0.05, 1.15);
      this.musicTimer = 2.55 + Math.random() * 0.65;
    } else if (this.musicMood === 'tense_outdoor') {
      // Tense minor cello ostinato / cold fifths low pulse (Dm -> Bb -> Gm -> A7sus4)
      const chords: Array<{ bass: number; fifth: number; upper: number }> = [
        { bass: 146.83, fifth: 220.0, upper: 349.23 }, // Dm
        { bass: 116.54, fifth: 174.61, upper: 293.66 }, // Bb
        { bass: 98.0, fifth: 146.83, upper: 233.08 }, // Gm
        { bass: 110.0, fifth: 164.81, upper: 293.66 }, // A7sus4
      ];
      const ch = chords[step];
      this.playMusicVoice('triangle', ch.bass, 1.85, 0.17, 0.24, 0);
      this.playMusicVoice('sawtooth', ch.bass * 0.5, 1.65, 0.048, 0.3, 0.04);
      this.playMusicVoice('triangle', ch.fifth, 1.35, 0.082, 0.16, 0.42);
      this.playMusicVoice('sine', ch.upper, 1.25, 0.055, 0.12, 0.92);
      this.musicTimer = 1.85 + Math.random() * 0.38;
    } else if (this.musicMood === 'rescue_triumph') {
      // Heroic ascending rescue progression (D -> G -> A -> D5)
      const chords: Array<{ bass: number; triad: number[] }> = [
        { bass: 146.83, triad: [293.66, 369.99, 440.0] }, // D
        { bass: 196.0, triad: [392.0, 493.88, 587.33] }, // G
        { bass: 220.0, triad: [440.0, 554.37, 659.25] }, // A
        { bass: 146.83, triad: [440.0, 587.33, 739.99] }, // D5 bloom
      ];
      const ch = chords[step];
      this.playMusicVoice('triangle', ch.bass, 2.25, 0.16, 0.18, 0);
      this.playMusicVoice('triangle', ch.triad[0], 1.8, 0.095, 0.06, 0.06);
      this.playMusicVoice('sine', ch.triad[1], 1.85, 0.085, 0.06, 0.28);
      this.playMusicVoice('sine', ch.triad[2], 2.05, 0.08, 0.07, 0.52);
      this.musicTimer = 1.9 + Math.random() * 0.3;
    } else {
      // Idle gentle arctic shimmer (sparse D / A / E open fifths)
      const tones = [293.66, 440.0, 329.63, 220.0];
      const f = tones[step];
      this.playMusicVoice('sine', f, 2.6, 0.06, 0.45, 0);
      this.playMusicVoice('sine', f * 1.5, 2.2, 0.032, 0.55, 0.45);
      this.musicTimer = 2.8 + Math.random() * 0.45;
    }
  }

  private updateAuroraChimePad(dt: number, indoors: boolean, iceTideActive: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    this.auroraChimeTimer -= dt;
    if (this.auroraChimeTimer > 0) return;

    // Pentatonic crystalline bell/chime harmonics: D5 / F#5 / A5 / C#6 / E6
    const scale = [587.33, 739.99, 880.0, 1108.73, 1318.51];
    const pattern = [0, 2, 4, 1, 3, 2, 4, 0];
    const idx = pattern[this.auroraChimeStep % pattern.length];
    const nextIdx = pattern[(this.auroraChimeStep + 2) % pattern.length];
    this.auroraChimeStep = (this.auroraChimeStep + 1) % pattern.length;

    const baseFreq = scale[idx];
    const shimmerFreq = scale[nextIdx];
    const pan = Math.sin(this.auroraChimeStep * 1.15) * 0.58;
    const dest =
      this.acquireSpatialTarget('outdoor', pan, 2.35) ?? this.outdoorFilter ?? this.masterGain;

    // Gentle volume strictly <= 0.045, synchronized with outdoor aurora ambiance
    const primaryGain = indoors ? 0.015 : iceTideActive ? 0.036 : 0.03;
    const shimmerGain = indoors ? 0.006 : iceTideActive ? 0.014 : 0.011;

    this.playAuroraChimeNote(baseFreq, 2.15, primaryGain, 0, dest);
    this.playAuroraChimeNote(shimmerFreq, 1.85, shimmerGain, 0.34, dest);

    this.auroraChimeTimer = (iceTideActive ? 1.65 : 2.1) + Math.random() * 0.9;
  }

  private playAuroraChimeNote(
    freq: number,
    duration: number,
    peakGain: number,
    delay: number,
    destination: AudioNode
  ): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const overtone = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const overGain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);

    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2.0, now);

    const safePeak = clamp(peakGain, 0.0002, 0.042);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(safePeak, now + 0.09);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    overGain.gain.setValueAtTime(0.0001, now);
    overGain.gain.linearRampToValueAtTime(Math.max(0.0002, safePeak * 0.24), now + 0.06);
    overGain.gain.exponentialRampToValueAtTime(0.0001, now + duration * 0.72);

    osc.connect(gain);
    overtone.connect(overGain);
    gain.connect(destination);
    overGain.connect(destination);

    let endedCount = 0;
    const cleanup = () => {
      endedCount += 1;
      if (endedCount < 2) return;
      try {
        osc.disconnect();
        overtone.disconnect();
        gain.disconnect();
        overGain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    osc.onended = cleanup;
    overtone.onended = cleanup;

    osc.start(now);
    overtone.start(now);
    osc.stop(now + duration + 0.04);
    overtone.stop(now + duration * 0.76 + 0.04);
  }

  private playMusicVoice(
    type: OscillatorType,
    freq: number,
    duration: number,
    peakGain: number,
    attack: number,
    delay: number
  ): void {
    if (!this.ctx || !this.musicFilter) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    const safeAttack = Math.min(attack, duration * 0.45);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + safeAttack);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(this.musicFilter);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    osc.start(now);
    osc.stop(now + duration + 0.03);
  }

  public consumeEvents(events: GameEvent[], state?: GameStateSnapshot): void {
    if (state) {
      this.lastPlayerX = state.player.x;
      this.lastPlayerZ = state.player.z;
    }
    for (const ev of events) {
      this.handleEvent(ev, state);
    }
  }

  private dispatchHapticForEvent(ev: GameEvent): void {
    switch (ev.type) {
      case 'chop':
        this.triggerHaptic(14);
        break;
      case 'window_crack':
        this.triggerHaptic([35, 30, 55]);
        break;
      case 'hammer':
        this.triggerHaptic([18, 45, 18, 45, 24]);
        break;
      case 'stoke':
      case 'brazier_built':
      case 'brazier_stoked':
        this.triggerHaptic([25, 20, 35]);
        break;
      case 'upgrade':
      case 'sled_built':
        this.triggerHaptic([20, 25, 40]);
        break;
      case 'flare_launched':
        this.triggerHaptic([40, 25, 70]);
        break;
      case 'wolf_bite':
        this.triggerHaptic([50, 25, 50]);
        break;
      case 'victory':
        this.triggerHaptic([25, 30, 25, 30, 60]);
        break;
      case 'radar_calibrated':
        this.triggerHaptic([18, 22, 32, 22, 48]);
        break;
      case 'endless_wave':
        this.triggerHaptic([65, 30, 85]);
        break;
      case 'achievement_unlock':
        this.triggerHaptic([16, 24, 18, 24, 38]);
        break;
      case 'dog_bark':
        this.triggerHaptic([14, 35, 16]);
        break;
      case 'dog_happy':
        this.triggerHaptic([12, 24, 16]);
        break;
      case 'cache_sniff':
        this.triggerHaptic([10, 30, 12]);
        break;
      case 'snow_dig':
        this.triggerHaptic([20, 28, 32]);
        break;
      case 'save_chime':
        this.triggerHaptic(10);
        break;
      case 'thermal_toggle':
        this.triggerHaptic([12, 20, 14]);
        break;
      case 'polaroid_snap':
        this.triggerHaptic([16, 26, 12]);
        break;
    }
  }

  public playSaveChime(): void {
    this.triggerHaptic(10);
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    this.playSaveChimeInternal();
  }

  public playThermalToggle(enabled: boolean): void {
    this.triggerHaptic([12, 20, 14]);
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    this.playThermalToggleInternal(enabled);
  }

  public playPolaroidSnap(): void {
    this.triggerHaptic([16, 26, 12]);
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    this.playPolaroidSnapInternal();
  }

  public playEvent(ev: GameEvent, state?: GameStateSnapshot): void {
    this.handleEvent(ev, state);
  }

  public handleEvent(ev: GameEvent, state?: GameStateSnapshot): void {
    // Dispatch mobile haptics even if Web Audio hasn't unlocked yet
    this.dispatchHapticForEvent(ev);

    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;

    const px = state ? state.player.x : this.lastPlayerX;
    const pz = state ? state.player.z : this.lastPlayerZ;
    const sx = ev.x ?? px;
    const sz = ev.z ?? pz;

    const getMix = (x = sx, z = sz): SpatialMix => this.computeSpatialMix(x, z, px, pz);
    const getDest = (bus: 'outdoor' | 'indoor', mix: SpatialMix, holdSec = 0.45): AudioNode =>
      this.acquireSpatialTarget(bus, mix.pan, holdSec) ?? this.masterGain!;

    switch (ev.type) {
      case 'footstep': {
        const bus = this.indoors ? 'indoor' : 'outdoor';
        const dest = getDest(bus, { pan: 0, gainScale: 1 }, 0.12);
        this.playNoiseBurst(this.indoors ? 540 : 760, 0.045, 0.05, 'bandpass', 1.4, 0, dest);
        break;
      }
      case 'chop': {
        const mix = getMix();
        const dest = getDest(this.indoors ? 'indoor' : 'outdoor', mix, 0.18);
        this.playTone('triangle', 155, 58, 0.08, 0.14 * mix.gainScale, 0, dest);
        this.playNoiseBurst(980, 0.045, 0.08 * mix.gainScale, 'bandpass', 1.8, 0, dest);
        break;
      }
      case 'pickup':
        this.playTone('sine', 587, 880, 0.11, 0.14);
        break;
      case 'deposit':
        this.playTone('triangle', 523.25, 523.25, 0.09, 0.12, 0);
        this.playTone('triangle', 659.25, 659.25, 0.09, 0.12, 0.06);
        this.playTone('triangle', 783.99, 783.99, 0.14, 0.13, 0.12);
        break;
      case 'stoke': {
        const mix = getMix(ev.x ?? BUNKER_BOUNDS.furnaceX, ev.z ?? BUNKER_BOUNDS.furnaceZ);
        const dest = getDest('indoor', mix, 0.55);
        this.playStokeWhoosh(dest, mix.gainScale);
        break;
      }
      case 'hammer': {
        const mix = getMix();
        const dest = getDest('indoor', mix, 0.4);
        this.playHammerClank(0, dest, mix.gainScale);
        this.playHammerClank(0.095, dest, mix.gainScale);
        this.playHammerClank(0.19, dest, mix.gainScale);
        break;
      }
      case 'window_crack': {
        const mix = getMix();
        const dest = getDest('indoor', mix, 0.4);
        this.playGlassCrack(dest, mix.gainScale);
        break;
      }
      case 'feed':
        this.playTone('sine', 440, 440, 0.11, 0.13, 0);
        this.playTone('sine', 554.37, 554.37, 0.18, 0.14, 0.08);
        break;
      case 'heal':
        this.playTone('sine', 523.25, 523.25, 0.12, 0.12, 0);
        this.playTone('sine', 659.25, 659.25, 0.12, 0.12, 0.07);
        this.playTone('sine', 783.99, 1046.5, 0.22, 0.13, 0.14);
        break;
      case 'upgrade':
        this.playTone('sawtooth', 261.63, 261.63, 0.28, 0.08, 0);
        this.playTone('triangle', 392.0, 392.0, 0.28, 0.11, 0.05);
        this.playTone('triangle', 523.25, 523.25, 0.34, 0.12, 0.1);
        this.playTone('sine', 659.25, 783.99, 0.38, 0.13, 0.16);
        break;
      case 'airdrop': {
        const mix = getMix();
        const dest = getDest('outdoor', mix, 0.7);
        this.playTone('sine', 960, 1340, 0.22, 0.13 * mix.gainScale, 0, dest);
        this.playTone('sine', 1340, 880, 0.34, 0.11 * mix.gainScale, 0.22, dest);
        this.playNoiseSweep(1100, 380, 0.48, 0.09 * mix.gainScale, dest);
        break;
      }
      case 'blizzard_surge': {
        const mix = getMix();
        const dest = getDest('outdoor', mix, 0.8);
        this.playNoiseSweep(360, 1750, 0.68, 0.18, dest);
        break;
      }
      case 'survivor_sick':
        this.playTone('sine', 440, 349.23, 0.28, 0.11, 0);
        break;
      case 'survivor_down':
        this.playTone('triangle', 164.81, 110, 0.55, 0.16, 0);
        break;
      case 'victory':
        this.playTone('triangle', 523.25, 523.25, 0.18, 0.14, 0);
        this.playTone('triangle', 659.25, 659.25, 0.18, 0.14, 0.12);
        this.playTone('triangle', 783.99, 783.99, 0.22, 0.15, 0.24);
        this.playTone('sine', 1046.5, 1046.5, 0.48, 0.16, 0.38);
        break;
      case 'defeat':
        this.playTone('sine', 1320, 620, 0.45, 0.11, 0);
        this.playTone('sine', 620, 260, 0.65, 0.13, 0.22);
        this.playNoiseSweep(1400, 240, 0.75, 0.12);
        break;
      case 'wolf_howl': {
        const mix = getMix();
        const dest = getDest('outdoor', mix, 1.35);
        this.playWolfHowl(dest, mix.gainScale);
        break;
      }
      case 'wolf_repel': {
        const mix = getMix();
        const dest = getDest('outdoor', mix, 0.45);
        this.playNoiseSweep(320, 1420, 0.32, 0.19 * mix.gainScale, dest);
        this.playTone('triangle', 260, 140, 0.16, 0.13 * mix.gainScale, 0.04, dest);
        break;
      }
      case 'wolf_bite': {
        const mix = getMix();
        const dest = getDest('outdoor', mix, 0.35);
        this.playTone('sawtooth', 140, 56, 0.22, 0.18 * mix.gainScale, 0, dest);
        this.playNoiseBurst(520, 0.14, 0.16 * mix.gainScale, 'bandpass', 1.2, 0.02, dest);
        break;
      }
      case 'icequake_start': {
        const mix = getMix();
        const dest = getDest('outdoor', mix, 1.1);
        this.playIcequakeRumble(dest, mix.gainScale);
        break;
      }
      case 'radio_tower_built':
        this.playRadioMorse(true);
        break;
      case 'radio_pulse':
        this.playTone('sine', 1480, 1480, 0.07, 0.055, 0);
        this.playTone('sine', 880, 880, 0.09, 0.045, 0.1);
        break;
      case 'distress_signal': {
        const mix = getMix();
        const dest = getDest('outdoor', mix, 0.8);
        this.playRadioMorse(false, dest, Math.max(0.55, mix.gainScale));
        break;
      }
      case 'brazier_built': {
        const mix = getMix();
        const dest = getDest('outdoor', mix, 0.6);
        this.playNoiseSweep(140, 760, 0.48, 0.22 * mix.gainScale, dest);
        this.playTone('sine', 130, 58, 0.34, 0.16 * mix.gainScale, 0, dest);
        this.playTone('triangle', 330, 440, 0.2, 0.11 * mix.gainScale, 0.14, dest);
        break;
      }
      case 'brazier_stoked': {
        const mix = getMix();
        const dest = getDest('outdoor', mix, 0.55);
        this.playStokeWhoosh(dest, mix.gainScale);
        break;
      }
      case 'npc_work': {
        const mix = getMix();
        const dest = getDest('indoor', mix, 0.2);
        this.playTone('sine', 520, 680, 0.06, 0.045 * mix.gainScale, 0, dest);
        this.playNoiseBurst(1200, 0.03, 0.035 * mix.gainScale, 'bandpass', 2.0, 0.02, dest);
        break;
      }
      case 'job_changed':
        this.playTone('triangle', 620, 840, 0.07, 0.08, 0);
        break;
      case 'survivor_escort':
        this.playTone('triangle', 440, 440, 0.12, 0.1, 0);
        this.playTone('triangle', 554.37, 659.25, 0.18, 0.11, 0.09);
        break;
      case 'survivor_rescued':
        this.playTone('triangle', 392.0, 392.0, 0.2, 0.12, 0);
        this.playTone('triangle', 493.88, 493.88, 0.22, 0.12, 0.09);
        this.playTone('triangle', 587.33, 587.33, 0.26, 0.13, 0.18);
        this.playTone('sine', 783.99, 783.99, 0.42, 0.14, 0.28);
        break;
      case 'sled_built': {
        const mix = getMix();
        const dest = getDest('indoor', mix, 0.75);
        this.playSledBuilt(dest, Math.max(0.7, mix.gainScale));
        break;
      }
      case 'flare_launched': {
        const mix = getMix(ev.x ?? FLARE_SPEC.launchX, ev.z ?? FLARE_SPEC.launchZ);
        const dest = getDest('outdoor', mix, 1.4);
        this.playFlareLaunched(dest, Math.max(0.65, mix.gainScale));
        break;
      }
      case 'boarding_cheer': {
        const mix = getMix();
        const dest = getDest('indoor', mix, 0.85);
        this.playBoardingCheer(dest, Math.max(0.75, mix.gainScale));
        break;
      }
      case 'radar_calibrated': {
        const mix = getMix(ev.x ?? RADAR_STATION_SPEC.x, ev.z ?? RADAR_STATION_SPEC.z);
        const dest = getDest('outdoor', mix, 1.05);
        this.playRadarCalibrated(dest, Math.max(0.75, mix.gainScale));
        break;
      }
      case 'endless_wave': {
        const dest = getDest('outdoor', { pan: 0, gainScale: 1 }, 1.75);
        this.playEndlessWaveHorn(dest, 1.0);
        break;
      }
      case 'achievement_unlock': {
        this.playAchievementUnlock();
        break;
      }
      case 'blizzard_thunder': {
        const mix = getMix();
        const dest = getDest('outdoor', mix, 1.75);
        this.playBlizzardThunder(dest, Math.max(0.75, mix.gainScale));
        break;
      }
      case 'photo_shutter': {
        this.playPhotoShutter();
        break;
      }
      case 'random_event': {
        this.playRandomEventChime();
        break;
      }
      case 'sled_dog': {
        const mix = getMix();
        const dest = getDest('indoor', mix, 0.85);
        this.playSledDog(dest, Math.max(0.75, mix.gainScale));
        break;
      }
      case 'dog_bark': {
        const mix = getMix();
        const dest = getDest(this.indoors ? 'indoor' : 'outdoor', mix, 0.52);
        this.playHuskyDoubleBark(dest, Math.max(0.65, mix.gainScale));
        break;
      }
      case 'dog_nap': {
        const mix = getMix();
        const dest = getDest('indoor', mix, 0.45);
        this.playHuskyNapSigh(dest, Math.max(0.6, mix.gainScale));
        break;
      }
      case 'dog_happy': {
        const mix = getMix();
        const dest = getDest(this.indoors ? 'indoor' : 'outdoor', mix, 0.65);
        this.playHuskyHappyYip(dest, Math.max(0.7, mix.gainScale));
        break;
      }
      case 'cache_sniff': {
        const mix = getMix();
        const dest = getDest('outdoor', mix, 0.65);
        this.playCacheSniffPing(dest, Math.max(0.65, mix.gainScale));
        break;
      }
      case 'snow_dig': {
        const mix = getMix();
        const dest = getDest('outdoor', mix, 0.9);
        this.playSnowDigTreasure(dest, Math.max(0.75, mix.gainScale));
        break;
      }
      case 'save_chime': {
        this.playSaveChimeInternal();
        break;
      }
      case 'banter_pop': {
        const mix = getMix();
        const dest = getDest('indoor', mix, 0.14);
        this.playBanterPop(dest, Math.max(0.65, mix.gainScale));
        break;
      }
      case 'thermal_toggle': {
        const flag = ev.amount ?? ev.level ?? 1;
        this.playThermalToggleInternal(flag > 0);
        break;
      }
      case 'polaroid_snap': {
        this.playPolaroidSnapInternal();
        break;
      }
    }
  }

  private playTone(
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    duration: number,
    peakGain: number,
    delay = 0,
    destination?: AudioNode
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const dest = destination ?? this.masterGain;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, now);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain), now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(dest);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private playNoiseBurst(
    freq: number,
    duration: number,
    peakGain: number,
    filterType: BiquadFilterType,
    q = 1.0,
    delay = 0,
    destination?: AudioNode
  ): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const dest = destination ?? this.masterGain;
    const now = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, now);
    filter.Q.value = q;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain), now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    src.start(now, Math.random() * 1.1, duration + 0.02);
  }

  private playNoiseSweep(
    startFreq: number,
    endFreq: number,
    duration: number,
    peakGain: number,
    destination?: AudioNode,
    delay = 0
  ): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const dest = destination ?? this.masterGain;
    const now = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(startFreq, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration * 0.55);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, startFreq), now + duration);
    filter.Q.value = 1.5;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain), now + duration * 0.25);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    src.start(now, Math.random() * 0.8, duration + 0.03);
  }

  private playStokeWhoosh(dest?: AudioNode, scale = 1): void {
    this.playNoiseSweep(170, 680, 0.42, 0.22 * scale, dest);
    this.playTone('sine', 120, 65, 0.28, 0.14 * scale, 0, dest);
    this.playNoiseBurst(2600, 0.05, 0.07 * scale, 'highpass', 1.2, 0.08, dest);
    this.playNoiseBurst(3100, 0.04, 0.06 * scale, 'highpass', 1.2, 0.17, dest);
  }

  private playHammerClank(delay: number, dest?: AudioNode, scale = 1): void {
    this.playTone('triangle', 290, 120, 0.07, 0.16 * scale, delay, dest);
    this.playNoiseBurst(1600, 0.04, 0.11 * scale, 'bandpass', 2.4, delay, dest);
  }

  private playGlassCrack(dest?: AudioNode, scale = 1): void {
    this.playNoiseBurst(2900, 0.22, 0.22 * scale, 'highpass', 1.1, 0, dest);
    this.playTone('sine', 2100, 1240, 0.14, 0.12 * scale, 0.01, dest);
    this.playTone('sine', 1680, 920, 0.18, 0.1 * scale, 0.06, dest);
  }

  private playEmberCrackle(atten = 1): void {
    const dest = this.indoorPanner ?? this.masterGain ?? undefined;
    this.playNoiseBurst(2800 + Math.random() * 1400, 0.025, 0.034 * atten, 'highpass', 1.5, 0, dest);
  }

  private playStewBubble(atten = 1): void {
    const dest = this.indoorPanner ?? this.masterGain ?? undefined;
    const base = 340 + Math.random() * 210;
    this.playTone('sine', base, base * 1.42, 0.055, 0.018 * atten, 0, dest);
  }

  private playRotorThump(intensity: number, pan: number): void {
    const dest = this.acquireSpatialTarget('outdoor', pan, 0.16) ?? this.masterGain ?? undefined;
    this.playTone('sine', 78, 42, 0.09, 0.14 * intensity, 0, dest);
    this.playNoiseBurst(240, 0.075, 0.1 * intensity, 'lowpass', 1.1, 0, dest);
  }

  private playSledBuilt(dest?: AudioNode, scale = 1): void {
    // Solid wooden sled assembly clacks
    this.playTone('triangle', 195, 74, 0.085, 0.16 * scale, 0, dest);
    this.playNoiseBurst(820, 0.05, 0.11 * scale, 'bandpass', 1.9, 0, dest);
    this.playTone('triangle', 225, 86, 0.085, 0.15 * scale, 0.08, dest);
    this.playNoiseBurst(960, 0.05, 0.1 * scale, 'bandpass', 2.0, 0.08, dest);
    // Metallic runner ring
    this.playTone('sine', 1180, 1140, 0.34, 0.085 * scale, 0.15, dest);
    this.playTone('triangle', 1770, 1730, 0.24, 0.045 * scale, 0.16, dest);
    // Uplifting crafting chime (D5 -> F#5 -> A5)
    this.playTone('triangle', 587.33, 587.33, 0.16, 0.11 * scale, 0.22, dest);
    this.playTone('triangle', 739.99, 739.99, 0.18, 0.11 * scale, 0.31, dest);
    this.playTone('sine', 880.0, 880.0, 0.34, 0.12 * scale, 0.4, dest);
  }

  private playFlareLaunched(dest?: AudioNode, scale = 1): void {
    // Rocket ignition hiss
    this.playNoiseBurst(2100, 0.18, 0.18 * scale, 'highpass', 1.1, 0, dest);
    this.playTone('sine', 165, 72, 0.22, 0.15 * scale, 0, dest);
    // Ascending whistling whoosh
    this.playTone('sine', 420, 1980, 0.72, 0.12 * scale, 0.04, dest);
    this.playNoiseSweep(580, 2900, 0.74, 0.19 * scale, dest, 0.02);
    // Crackling crimson sky bloom
    this.playTone('sine', 150, 56, 0.28, 0.17 * scale, 0.68, dest);
    this.playNoiseBurst(2900, 0.11, 0.14 * scale, 'highpass', 1.2, 0.69, dest);
    this.playNoiseBurst(3400, 0.09, 0.11 * scale, 'highpass', 1.4, 0.78, dest);
    this.playNoiseBurst(2600, 0.09, 0.09 * scale, 'highpass', 1.3, 0.89, dest);
    this.playTone('sine', 587.33, 587.33, 0.45, 0.09 * scale, 0.72, dest);
    this.playTone('sine', 880.0, 880.0, 0.52, 0.08 * scale, 0.76, dest);
  }

  private playBoardingCheer(dest?: AudioNode, scale = 1): void {
    // Warm celebratory brass-like triad flourish (D4 -> F#4 -> A4 -> D5)
    this.playTone('sawtooth', 293.66, 293.66, 0.22, 0.065 * scale, 0, dest);
    this.playTone('triangle', 293.66, 293.66, 0.24, 0.1 * scale, 0, dest);
    this.playTone('sawtooth', 369.99, 369.99, 0.22, 0.065 * scale, 0.09, dest);
    this.playTone('triangle', 369.99, 369.99, 0.24, 0.1 * scale, 0.09, dest);
    this.playTone('sawtooth', 440.0, 440.0, 0.26, 0.07 * scale, 0.18, dest);
    this.playTone('triangle', 440.0, 440.0, 0.28, 0.11 * scale, 0.18, dest);
    this.playTone('triangle', 587.33, 587.33, 0.44, 0.13 * scale, 0.27, dest);
    // Joyful sparkle chime
    this.playTone('sine', 739.99, 739.99, 0.28, 0.09 * scale, 0.32, dest);
    this.playTone('sine', 880.0, 1174.66, 0.42, 0.1 * scale, 0.39, dest);
  }

  private playRadarCalibrated(dest?: AudioNode, scale = 1): void {
    // Crisp sci-fi sonar lock sweep + bright arctic harmonic chime
    this.playTone('sine', 1318.5, 1760.0, 0.14, 0.12 * scale, 0, dest);
    this.playTone('sine', 1760.0, 1760.0, 0.12, 0.1 * scale, 0.13, dest);
    this.playNoiseBurst(2600, 0.06, 0.06 * scale, 'bandpass', 2.6, 0.08, dest);
    // Ascending harmonic telemetry lock triad (D5 -> A5 -> D6 -> A6 shimmer)
    this.playTone('triangle', 587.33, 587.33, 0.24, 0.11 * scale, 0.22, dest);
    this.playTone('sine', 880.0, 880.0, 0.28, 0.11 * scale, 0.3, dest);
    this.playTone('sine', 1174.66, 1174.66, 0.42, 0.12 * scale, 0.38, dest);
    this.playTone('sine', 1760.0, 1760.0, 0.5, 0.075 * scale, 0.44, dest);
  }

  private playEndlessWaveHorn(dest?: AudioNode, scale = 1): void {
    // Deep arctic sub-bass polar-night horn + sweeping blizzard swell
    this.playTone('sawtooth', 65.41, 58.27, 1.55, 0.12 * scale, 0, dest);
    this.playTone('triangle', 98.0, 87.31, 1.45, 0.14 * scale, 0.04, dest);
    this.playTone('sine', 130.81, 116.54, 1.3, 0.11 * scale, 0.08, dest);
    this.playNoiseSweep(240, 1520, 1.45, 0.22 * scale, dest, 0.06);
    this.playNoiseBurst(180, 1.1, 0.18 * scale, 'lowpass', 0.85, 0.02, dest);
  }

  private playAchievementUnlock(dest?: AudioNode, scale = 1): void {
    // Bright metallic celebratory bell arpeggio (D5 -> F#5 -> A5 -> D6) + crisp brassy overtone
    const notes: Array<{ freq: number; delay: number; dur: number }> = [
      { freq: 587.33, delay: 0.0, dur: 0.28 }, // D5
      { freq: 739.99, delay: 0.08, dur: 0.3 }, // F#5
      { freq: 880.0, delay: 0.16, dur: 0.34 }, // A5
      { freq: 1174.66, delay: 0.24, dur: 0.58 }, // D6
    ];
    for (const n of notes) {
      // Shimmering bell core
      this.playTone('triangle', n.freq, n.freq, n.dur, 0.115 * scale, n.delay, dest);
      // Crisp metallic/brassy overtone
      this.playTone('sawtooth', n.freq * 0.5, n.freq * 0.5, n.dur * 0.85, 0.045 * scale, n.delay, dest);
      // High crystalline chime harmonic
      this.playTone('sine', n.freq * 2.0, n.freq * 2.0, n.dur * 0.72, 0.042 * scale, n.delay + 0.01, dest);
    }
    // Sustaining bright celebratory chord bloom
    this.playTone('sine', 587.33, 587.33, 0.62, 0.065 * scale, 0.26, dest);
    this.playTone('sine', 880.0, 880.0, 0.64, 0.065 * scale, 0.28, dest);
    this.playTone('sine', 1479.98, 1479.98, 0.55, 0.04 * scale, 0.3, dest);
  }

  private playBlizzardThunder(dest?: AudioNode, scale = 1): void {
    if (!this.ctx || !this.masterGain) return;
    const out = dest ?? this.masterGain;
    const now = this.ctx.currentTime;
    const dur = 1.6;

    // 1. Deep atmospheric sub-bass rumble (78Hz -> 42Hz) with soft cinematic envelope
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(76, now);
    subOsc.frequency.exponentialRampToValueAtTime(52, now + 0.55);
    subOsc.frequency.exponentialRampToValueAtTime(42, now + dur);

    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.19 * scale), now + 0.22);
    subGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.14 * scale), now + 0.68);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    subOsc.connect(subGain);
    subGain.connect(out);
    subOsc.onended = () => {
      try {
        subOsc.disconnect();
        subGain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    subOsc.start(now);
    subOsc.stop(now + dur + 0.04);

    // 2. Secondary warm low-frequency body (64Hz -> 44Hz)
    const bodyOsc = this.ctx.createOscillator();
    const bodyGain = this.ctx.createGain();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(64, now + 0.05);
    bodyOsc.frequency.exponentialRampToValueAtTime(44, now + dur);

    bodyGain.gain.setValueAtTime(0.0001, now + 0.05);
    bodyGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.085 * scale), now + 0.3);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    bodyOsc.connect(bodyGain);
    bodyGain.connect(out);
    bodyOsc.onended = () => {
      try {
        bodyOsc.disconnect();
        bodyGain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    bodyOsc.start(now + 0.05);
    bodyOsc.stop(now + dur + 0.04);

    // 3. Filtered rolling low-mid crackle (1.6s soft attack/decay)
    if (this.noiseBuffer) {
      const noiseSrc = this.ctx.createBufferSource();
      noiseSrc.buffer = this.noiseBuffer;

      const lowMidFilter = this.ctx.createBiquadFilter();
      lowMidFilter.type = 'bandpass';
      lowMidFilter.frequency.setValueAtTime(340, now);
      lowMidFilter.frequency.exponentialRampToValueAtTime(140, now + dur);
      lowMidFilter.Q.value = 0.85;

      const noiseGain = this.ctx.createGain();
      noiseGain.gain.setValueAtTime(0.0001, now);
      noiseGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.16 * scale), now + 0.18);
      noiseGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.11 * scale), now + 0.72);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      noiseSrc.connect(lowMidFilter);
      lowMidFilter.connect(noiseGain);
      noiseGain.connect(out);
      noiseSrc.onended = () => {
        try {
          noiseSrc.disconnect();
          lowMidFilter.disconnect();
          noiseGain.disconnect();
        } catch {
          // Ignore cleanup errors
        }
      };
      noiseSrc.start(now, Math.random() * 0.35, dur + 0.04);
    }
  }

  private playPhotoShutter(dest?: AudioNode, scale = 1): void {
    // Crisp mechanical camera shutter click: two tight high-pass noise transients 32ms apart
    this.playNoiseBurst(3800, 0.022, 0.16 * scale, 'highpass', 1.4, 0, dest);
    this.playTone('triangle', 1520, 540, 0.018, 0.07 * scale, 0, dest);
    this.playNoiseBurst(4400, 0.024, 0.145 * scale, 'highpass', 1.6, 0.032, dest);
    this.playTone('triangle', 1840, 680, 0.02, 0.06 * scale, 0.032, dest);
  }

  private playRandomEventChime(dest?: AudioNode, scale = 1): void {
    // Subtle two-note tactical chime (E5 -> B5)
    this.playTone('triangle', 659.25, 659.25, 0.17, 0.095 * scale, 0, dest);
    this.playTone('sine', 1318.5, 1318.5, 0.14, 0.038 * scale, 0, dest);
    this.playTone('triangle', 987.77, 987.77, 0.28, 0.105 * scale, 0.11, dest);
    this.playTone('sine', 1975.53, 1975.53, 0.22, 0.035 * scale, 0.11, dest);
  }

  private playDogBark(delay: number, baseFreq: number, peakFreq: number, dest?: AudioNode, scale = 1): void {
    if (!this.ctx || !this.masterGain) return;
    const out = dest ?? this.masterGain;
    const now = this.ctx.currentTime + delay;
    const dur = 0.115;

    const osc = this.ctx.createOscillator();
    const formant = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(baseFreq * 0.52, now);
    osc.frequency.exponentialRampToValueAtTime(peakFreq * 0.58, now + 0.042);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.42, now + dur);

    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(baseFreq, now);
    formant.frequency.exponentialRampToValueAtTime(peakFreq, now + 0.045);
    formant.frequency.exponentialRampToValueAtTime(baseFreq * 0.78, now + dur);
    formant.Q.value = 2.6;

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.15 * scale), now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(formant);
    formant.connect(gain);
    gain.connect(out);

    osc.onended = () => {
      try {
        osc.disconnect();
        formant.disconnect();
        gain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private playSledDog(dest?: AudioNode, scale = 1): void {
    // Friendly playful double-bark formant sweep + warm triad
    this.playDogBark(0.0, 560, 940, dest, scale);
    this.playNoiseBurst(1250, 0.04, 0.05 * scale, 'bandpass', 1.6, 0.01, dest);
    this.playDogBark(0.155, 620, 1060, dest, scale);
    this.playNoiseBurst(1400, 0.04, 0.05 * scale, 'bandpass', 1.6, 0.165, dest);

    // Warm friendly major triad (D4 -> F#4 -> A4 -> D5)
    this.playTone('triangle', 293.66, 293.66, 0.24, 0.09 * scale, 0.27, dest);
    this.playTone('triangle', 369.99, 369.99, 0.26, 0.09 * scale, 0.34, dest);
    this.playTone('sine', 440.0, 440.0, 0.3, 0.095 * scale, 0.41, dest);
    this.playTone('sine', 587.33, 587.33, 0.4, 0.095 * scale, 0.48, dest);
  }

  private playHuskyBarkSyllable(
    delay: number,
    startFreq: number,
    endFreq: number,
    dest?: AudioNode,
    scale = 1
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const out = dest ?? this.masterGain;
    const now = this.ctx.currentTime + delay;
    const dur = 0.105;

    const sawOsc = this.ctx.createOscillator();
    const triOsc = this.ctx.createOscillator();
    const formant = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    sawOsc.type = 'sawtooth';
    sawOsc.frequency.setValueAtTime(startFreq, now);
    sawOsc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + dur);

    triOsc.type = 'triangle';
    triOsc.frequency.setValueAtTime(startFreq * 0.5, now);
    triOsc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq * 0.5), now + dur);

    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(startFreq * 1.45, now);
    formant.frequency.exponentialRampToValueAtTime(Math.max(80, endFreq * 1.3), now + dur);
    formant.Q.value = 2.4;

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.16 * scale), now + 0.016);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    sawOsc.connect(formant);
    triOsc.connect(formant);
    formant.connect(gain);
    gain.connect(out);

    let endedCount = 0;
    const cleanup = () => {
      endedCount += 1;
      if (endedCount < 2) return;
      try {
        sawOsc.disconnect();
        triOsc.disconnect();
        formant.disconnect();
        gain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    sawOsc.onended = cleanup;
    triOsc.onended = cleanup;

    sawOsc.start(now);
    triOsc.start(now);
    sawOsc.stop(now + dur + 0.02);
    triOsc.stop(now + dur + 0.02);

    // Short breathy burst
    this.playNoiseBurst(1180, 0.042, 0.055 * scale, 'bandpass', 1.6, delay + 0.008, out);
  }

  private playHuskyDoubleBark(dest?: AudioNode, scale = 1): void {
    this.playHuskyBarkSyllable(0, 520, 260, dest, scale);
    this.playHuskyBarkSyllable(0.13, 550, 275, dest, scale * 0.94);
  }

  private playHuskyNapSigh(dest?: AudioNode, scale = 1): void {
    // Gentle cozy low-frequency warm sigh/content hum (220Hz -> 165Hz)
    this.playTone('sine', 220, 165, 0.34, 0.065 * scale, 0, dest);
    this.playTone('triangle', 220, 165, 0.3, 0.032 * scale, 0.02, dest);
    this.playNoiseBurst(420, 0.18, 0.022 * scale, 'lowpass', 0.9, 0.04, dest);
  }

  private playHuskyHappyYip(dest?: AudioNode, scale = 1): void {
    // Bright, playful double rising-chirp puppy whine/yip + soft sparkle bell overtone
    this.playTone('sine', 480, 840, 0.11, 0.115 * scale, 0, dest);
    this.playTone('triangle', 500, 860, 0.095, 0.055 * scale, 0.005, dest);
    this.playNoiseBurst(1650, 0.035, 0.038 * scale, 'bandpass', 2.0, 0.01, dest);

    this.playTone('sine', 580, 1020, 0.13, 0.12 * scale, 0.13, dest);
    this.playTone('triangle', 600, 1040, 0.11, 0.055 * scale, 0.135, dest);
    this.playNoiseBurst(1900, 0.035, 0.036 * scale, 'bandpass', 2.1, 0.14, dest);

    // Soft sparkle bell overtone (D6 -> F#6 -> A6)
    this.playTone('sine', 1174.66, 1174.66, 0.24, 0.052 * scale, 0.19, dest);
    this.playTone('sine', 1479.98, 1479.98, 0.28, 0.045 * scale, 0.26, dest);
    this.playTone('sine', 1760.0, 1760.0, 0.3, 0.032 * scale, 0.32, dest);
  }

  private playCacheSniffPing(dest?: AudioNode, scale = 1): void {
    // Gentle double sniff
    this.playNoiseBurst(1650, 0.052, 0.075 * scale, 'bandpass', 2.3, 0, dest);
    this.playNoiseBurst(1950, 0.056, 0.08 * scale, 'bandpass', 2.4, 0.11, dest);
    // High crystalline discovery ping (E6 + A6 shimmer)
    this.playTone('sine', 1318.51, 1318.51, 0.28, 0.082 * scale, 0.18, dest);
    this.playTone('triangle', 1760.0, 1760.0, 0.34, 0.052 * scale, 0.24, dest);
    this.playTone('sine', 2637.02, 2637.02, 0.26, 0.028 * scale, 0.25, dest);
  }

  private playSnowDigTreasure(dest?: AudioNode, scale = 1): void {
    // Crisp filtered noise snow-scoop crunch (2 scoops)
    this.playNoiseBurst(1150, 0.095, 0.155 * scale, 'bandpass', 1.4, 0, dest);
    this.playNoiseBurst(2400, 0.06, 0.08 * scale, 'highpass', 1.2, 0.015, dest);
    this.playNoiseBurst(1380, 0.1, 0.15 * scale, 'bandpass', 1.5, 0.11, dest);
    this.playNoiseBurst(2750, 0.065, 0.078 * scale, 'highpass', 1.3, 0.125, dest);

    // Metallic supply-crate clank
    this.playTone('triangle', 340, 145, 0.11, 0.14 * scale, 0.21, dest);
    this.playTone('sine', 1280, 1210, 0.26, 0.072 * scale, 0.215, dest);
    this.playNoiseBurst(2100, 0.045, 0.09 * scale, 'bandpass', 2.5, 0.21, dest);

    // Warm rising loot chime (D5 -> F#5 -> A5 -> D6)
    this.playTone('triangle', 587.33, 587.33, 0.18, 0.1 * scale, 0.29, dest);
    this.playTone('triangle', 739.99, 739.99, 0.2, 0.105 * scale, 0.36, dest);
    this.playTone('sine', 880.0, 880.0, 0.24, 0.11 * scale, 0.43, dest);
    this.playTone('sine', 1174.66, 1174.66, 0.38, 0.115 * scale, 0.5, dest);
  }

  private playSaveChimeInternal(dest?: AudioNode, scale = 1): void {
    // Gentle warm crystal two-note chime: G5 (783.99Hz) -> D6 (1174.66Hz), soft gain ~0.07
    this.playTone('triangle', 783.99, 783.99, 0.2, 0.068 * scale, 0, dest);
    this.playTone('sine', 1567.98, 1567.98, 0.16, 0.022 * scale, 0.005, dest);
    this.playTone('sine', 1174.66, 1174.66, 0.34, 0.065 * scale, 0.095, dest);
    this.playTone('triangle', 2349.32, 2349.32, 0.24, 0.018 * scale, 0.105, dest);
  }

  private playBanterPop(dest?: AudioNode, scale = 1): void {
    // Very subtle warm woody bubble pop (~380 -> 520Hz, 55ms, low gain ~0.045)
    this.playTone('sine', 380, 520, 0.055, 0.045 * scale, 0, dest);
    this.playTone('triangle', 760, 1040, 0.042, 0.014 * scale, 0.006, dest);
  }

  private playThermalToggleInternal(enabled: boolean, dest?: AudioNode, scale = 1): void {
    if (!this.ctx || !this.masterGain) return;
    const out = dest ?? this.masterGain;
    const now = this.ctx.currentTime;
    const dur = 0.24;

    // 1. Sci-fi low-frequency sonar pulse sweep (115Hz -> 230Hz ON / 210Hz -> 95Hz OFF)
    const sonarOsc = this.ctx.createOscillator();
    const sonarGain = this.ctx.createGain();
    sonarOsc.type = 'sine';
    sonarOsc.frequency.setValueAtTime(enabled ? 115 : 210, now);
    sonarOsc.frequency.exponentialRampToValueAtTime(enabled ? 230 : 95, now + dur);

    sonarGain.gain.setValueAtTime(0.0001, now);
    sonarGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.13 * scale), now + 0.025);
    sonarGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    sonarOsc.connect(sonarGain);
    sonarGain.connect(out);
    sonarOsc.onended = () => {
      try {
        sonarOsc.disconnect();
        sonarGain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    sonarOsc.start(now);
    sonarOsc.stop(now + dur + 0.02);

    // 2. Subtle crystalline harmonic overtone (~660Hz, low gain)
    const harmOsc = this.ctx.createOscillator();
    const harmGain = this.ctx.createGain();
    harmOsc.type = 'triangle';
    harmOsc.frequency.setValueAtTime(enabled ? 659.25 : 660.0, now + 0.015);
    harmOsc.frequency.exponentialRampToValueAtTime(enabled ? 783.99 : 523.25, now + 0.2);

    harmGain.gain.setValueAtTime(0.0001, now + 0.015);
    harmGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.036 * scale), now + 0.045);
    harmGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);

    harmOsc.connect(harmGain);
    harmGain.connect(out);
    harmOsc.onended = () => {
      try {
        harmOsc.disconnect();
        harmGain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    harmOsc.start(now + 0.015);
    harmOsc.stop(now + 0.22);
  }

  private playPolaroidSnapInternal(dest?: AudioNode, scale = 1): void {
    if (!this.ctx || !this.masterGain) return;
    const out = dest ?? this.masterGain;

    // 1. Crisp tactile camera shutter double-click (two tight high-pass transients 28ms apart)
    this.playNoiseBurst(4100, 0.018, 0.145 * scale, 'highpass', 1.5, 0, out);
    this.playTone('triangle', 1680, 560, 0.016, 0.062 * scale, 0, out);
    this.playNoiseBurst(4700, 0.02, 0.13 * scale, 'highpass', 1.7, 0.028, out);
    this.playTone('triangle', 1960, 720, 0.018, 0.054 * scale, 0.028, out);

    // 2. Brief soft mechanical film-advance whirr (~120ms starting at +55ms)
    const now = this.ctx.currentTime + 0.055;
    const whirrDur = 0.12;
    const motorOsc = this.ctx.createOscillator();
    const motorFilter = this.ctx.createBiquadFilter();
    const motorGain = this.ctx.createGain();

    motorOsc.type = 'sawtooth';
    motorOsc.frequency.setValueAtTime(145, now);
    motorOsc.frequency.linearRampToValueAtTime(192, now + whirrDur * 0.65);
    motorOsc.frequency.linearRampToValueAtTime(158, now + whirrDur);

    motorFilter.type = 'bandpass';
    motorFilter.frequency.setValueAtTime(680, now);
    motorFilter.frequency.linearRampToValueAtTime(980, now + whirrDur);
    motorFilter.Q.value = 2.2;

    motorGain.gain.setValueAtTime(0.0001, now);
    motorGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.052 * scale), now + 0.02);
    motorGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.042 * scale), now + whirrDur - 0.02);
    motorGain.gain.exponentialRampToValueAtTime(0.0001, now + whirrDur);

    motorOsc.connect(motorFilter);
    motorFilter.connect(motorGain);
    motorGain.connect(out);
    motorOsc.onended = () => {
      try {
        motorOsc.disconnect();
        motorFilter.disconnect();
        motorGain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    motorOsc.start(now);
    motorOsc.stop(now + whirrDur + 0.015);

    // Soft gear-tooth roller noise texture (~120ms)
    this.playNoiseBurst(1650, whirrDur, 0.042 * scale, 'bandpass', 2.4, 0.055, out);
  }

  private playWolfHowl(dest?: AudioNode, scale = 1): void {
    if (!this.ctx || !this.masterGain) return;
    const out = dest ?? this.masterGain;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const oscHarm = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const harmGain = this.ctx.createGain();

    osc.type = 'sine';
    oscHarm.type = 'triangle';

    // Eerie pitch-gliding Arctic wolf howl contour
    osc.frequency.setValueAtTime(290, now);
    osc.frequency.exponentialRampToValueAtTime(540, now + 0.32);
    osc.frequency.exponentialRampToValueAtTime(495, now + 0.68);
    osc.frequency.exponentialRampToValueAtTime(240, now + 1.18);

    oscHarm.frequency.setValueAtTime(580, now);
    oscHarm.frequency.exponentialRampToValueAtTime(1080, now + 0.32);
    oscHarm.frequency.exponentialRampToValueAtTime(990, now + 0.68);
    oscHarm.frequency.exponentialRampToValueAtTime(480, now + 1.18);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.12 * scale), now + 0.2);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.09 * scale), now + 0.72);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.22);

    harmGain.gain.setValueAtTime(0.0001, now);
    harmGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.032 * scale), now + 0.24);
    harmGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.16);

    osc.connect(gain);
    oscHarm.connect(harmGain);
    gain.connect(out);
    harmGain.connect(out);

    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    oscHarm.onended = () => {
      try {
        oscHarm.disconnect();
        harmGain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };

    osc.start(now);
    oscHarm.start(now);
    osc.stop(now + 1.25);
    oscHarm.stop(now + 1.25);
  }

  private playIcequakeRumble(dest?: AudioNode, scale = 1): void {
    // Deep sub-bass seismic tremor + crystalline ice fissure bursts
    this.playTone('sine', 58, 30, 0.95, 0.22 * scale, 0, dest);
    this.playTone('triangle', 84, 42, 0.85, 0.14 * scale, 0.05, dest);
    this.playNoiseBurst(160, 0.9, 0.2 * scale, 'lowpass', 0.9, 0, dest);
    this.playNoiseBurst(3100, 0.18, 0.16 * scale, 'highpass', 1.3, 0.08, dest);
    this.playTone('sine', 2240, 1180, 0.14, 0.09 * scale, 0.1, dest);
    this.playNoiseBurst(2700, 0.2, 0.14 * scale, 'highpass', 1.4, 0.26, dest);
    this.playTone('sine', 1880, 920, 0.16, 0.08 * scale, 0.3, dest);
  }

  private playRadioMorse(ascending: boolean, dest?: AudioNode, scale = 1): void {
    if (ascending) {
      this.playTone('sine', 880, 880, 0.07, 0.09 * scale, 0, dest);
      this.playTone('sine', 1480, 1480, 0.07, 0.09 * scale, 0.1, dest);
      this.playTone('sine', 1480, 1480, 0.14, 0.1 * scale, 0.2, dest);
      this.playTone('triangle', 1760, 1760, 0.2, 0.09 * scale, 0.38, dest);
    } else {
      // SOS-style shortwave alert pulses (... ---)
      this.playTone('sine', 1480, 1480, 0.06, 0.09 * scale, 0, dest);
      this.playTone('sine', 1480, 1480, 0.06, 0.09 * scale, 0.1, dest);
      this.playTone('sine', 1480, 1480, 0.06, 0.09 * scale, 0.2, dest);
      this.playTone('sine', 880, 880, 0.16, 0.09 * scale, 0.32, dest);
      this.playTone('sine', 880, 880, 0.16, 0.09 * scale, 0.54, dest);
    }
  }

  public dispose(): void {
    const safeStop = (src: AudioBufferSourceNode | null) => {
      if (!src) return;
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
    const safeDisconnect = (node: AudioNode | null) => {
      if (!node) return;
      try {
        node.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };

    safeStop(this.windSource);
    safeStop(this.fireSource);
    safeStop(this.simmerSource);
    safeStop(this.draftSource);

    safeDisconnect(this.windShapeFilter);
    safeDisconnect(this.windGain);
    safeDisconnect(this.outdoorPanner);
    safeDisconnect(this.outdoorFilter);
    safeDisconnect(this.fireFilter);
    safeDisconnect(this.fireGain);
    safeDisconnect(this.simmerFilter);
    safeDisconnect(this.simmerGain);
    safeDisconnect(this.indoorPanner);
    safeDisconnect(this.draftFilter);
    safeDisconnect(this.draftPanner);
    safeDisconnect(this.draftGain);
    safeDisconnect(this.musicFilter);
    safeDisconnect(this.musicGain);
    safeDisconnect(this.masterGain);

    for (const ch of [...this.outdoorPool, ...this.indoorPool]) {
      safeDisconnect(ch.input);
      safeDisconnect(ch.panner);
    }

    try {
      void this.ctx?.close();
    } catch {
      // Ignore cleanup errors
    }

    this.windSource = null;
    this.fireSource = null;
    this.simmerSource = null;
    this.draftSource = null;
    this.windShapeFilter = null;
    this.windGain = null;
    this.outdoorPanner = null;
    this.outdoorFilter = null;
    this.fireFilter = null;
    this.fireGain = null;
    this.simmerFilter = null;
    this.simmerGain = null;
    this.indoorPanner = null;
    this.draftFilter = null;
    this.draftPanner = null;
    this.draftGain = null;
    this.musicFilter = null;
    this.musicGain = null;
    this.masterGain = null;
    this.outdoorPool = [];
    this.indoorPool = [];
    this.noiseBuffer = null;
    this.activeLoopNodes = 0;
    this.auroraChimeTimer = 1.4;
    this.auroraChimeStep = 0;
    this.ctx = null;
  }
}
