import * as THREE from 'three';
import './style.css';
import {
  FLARE_SPEC,
  HIGHLIGHT_SNAPSHOT_SPEC,
  METRO_SHELTER_SPEC,
  OVERPASS_SPEC,
  RADAR_STATION_SPEC,
  RESCUE_LANDING,
  RESOURCE_META,
  THERMAL_VISION_SPEC,
  formatGameHourClock,
} from './config';
import { World3D } from './engine/world3d';
import { Weather3D } from './engine/weather3d';
import { Bunker3D } from './engine/bunker3d';
import { Characters3D } from './engine/characters3d';
import { FrostfallSimulation } from './game/simulation';
import { AchievementManager } from './game/achievements';
import { SoundEngine } from './game/audio';
import { HudController, type BanterBubbleRenderItem, type WorldPopupTone } from './ui/hud';
import { PhotoModeController, type PhotoCaptureResult } from './ui/photoMode';
import { PolaroidGalleryController } from './ui/polaroidGallery';
import { preloadHighlightImages } from './ui/shareCard';
import {
  clearCheckpoint,
  getCheckpointMeta,
  loadCheckpoint,
  loadFrostfallStats,
  loadReducedMotionPref,
  recordFrostfallRun,
  saveCheckpoint,
  saveReducedMotionPref,
} from './storage';
import type {
  AchievementDef,
  AchievementId,
  AchievementWallTab,
  AudioDebugInfo,
  AuroraReflectionDebugInfo,
  BuriedCacheState,
  CheckpointMeta,
  CompassThermalDebugState,
  DailyCalendarRange,
  DefeatReason,
  DifficultyMode,
  EaveMeltDebugInfo,
  FootprintBreathDebugInfo,
  GameEvent,
  GameMode,
  GameStateSnapshot,
  HighlightSlotKind,
  HighlightSnapshot,
  HudSettingsState,
  InteractableHit,
  MoveInput,
  MutatorId,
  PhotoFilterId,
  PhotoModeState,
  PlayerActionRequest,
  PolaroidAvatarMedalResult,
  PolaroidContactSheetResult,
  PolaroidExportResult,
  PolaroidFilterId,
  PolaroidFrameStyleId,
  PolaroidGalleryState,
  PolaroidStoryPosterResult,
  RandomEventId,
  RenderQualityMode,
  RoofMeltDebugInfo,
  ShareCardLayout,
  SurvivalLogEntry,
  SurvivorBanterItem,
  SurvivorBanterTrigger,
  SurvivorJob,
  ThermalVisionDebugInfo,
  WindVaneDebugInfo,
} from './types';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const hudRoot = document.getElementById('hud-root') as HTMLElement;
const frostVignette = document.getElementById('frost-vignette') as HTMLElement;

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  44,
  window.innerWidth / Math.max(1, window.innerHeight),
  0.3,
  230
);
camera.position.set(0, 14.5, 19.5);
camera.lookAt(0, 1.2, 1.0);

const world = new World3D(scene);
const weather = new Weather3D(scene);
const bunker = new Bunker3D(scene);
const characters = new Characters3D(scene);
world.bindWindSystems(bunker, weather);
const sim = new FrostfallSimulation();
const achievements = new AchievementManager();
const photoMode = new PhotoModeController();
const sound = new SoundEngine();

// Render quality, Thermal Vision, Reduced Motion & Photo Mode 360° orbit camera state
let renderQuality: RenderQualityMode = 'auto';
let compassVisible = true;
let reducedMotion = loadReducedMotionPref();
let thermalVisionEnabled = false;
let thermalVisionBlend = 0;
world.setReducedMotion(reducedMotion);
weather.setReducedMotion(reducedMotion);
bunker.setReducedMotion(reducedMotion);
characters.setReducedMotion(reducedMotion);

// Reused single offscreen 2D canvas for 3-frame Highlight Polaroid captures (0 WebGL / DOM leaks)
const highlightOffscreenCanvas = document.createElement('canvas');
highlightOffscreenCanvas.width = HIGHLIGHT_SNAPSHOT_SPEC.width;
highlightOffscreenCanvas.height = HIGHLIGHT_SNAPSHOT_SPEC.height;
const highlightOffscreenCtx = highlightOffscreenCanvas.getContext('2d');
const highlightSnapshots: HighlightSnapshot[] = [];
const capturedHighlightKinds = new Set<HighlightSlotKind>();
let pendingHighlightCapture: { kind: HighlightSlotKind; label: string; playSfx: boolean } | null = null;

function setThermalVisionState(enabled: boolean, playSfx = true): boolean {
  const next = Boolean(enabled);
  const changed = next !== thermalVisionEnabled;
  thermalVisionEnabled = next;
  hud.setThermalVisionActive(thermalVisionEnabled);
  if (changed && playSfx) {
    sound.playEvent({ type: 'thermal_toggle', amount: thermalVisionEnabled ? 1 : 0 }, sim.getState());
  }
  return thermalVisionEnabled;
}

function resetThermalVision(): void {
  thermalVisionEnabled = false;
  thermalVisionBlend = 0;
  world.setThermalVision(0);
  bunker.setThermalVision(0);
  hud.setThermalVisionActive(false);
  hud.setThermalBlend(0);
}

function getThermalDebug(): ThermalVisionDebugInfo {
  const st = sim.getState();
  return {
    enabled: thermalVisionEnabled,
    blend: Number(thermalVisionBlend.toFixed(3)),
    furnaceHeatRadius: Number(st.furnace.meltRadius.toFixed(2)),
    activeBraziers: st.braziers.filter((b) => b.built && b.fuel > 1).length,
    brokenWindows: st.windows.filter((w) => w.broken).length,
    metroShelterActive: true,
  };
}

function clearHighlightSnapshots(): void {
  highlightSnapshots.length = 0;
  capturedHighlightKinds.clear();
  pendingHighlightCapture = null;
  hud.setHighlightSnapshots([]);
  polaroidGallery.close();
  polaroidGallery.resetCustomization();
  polaroidGallery.refresh();
}

function scheduleHighlightCapture(kind: HighlightSlotKind, label: string, playSfx = true): void {
  if (kind !== 'manual') {
    if (capturedHighlightKinds.has(kind)) return;
    if (highlightSnapshots.length >= HIGHLIGHT_SNAPSHOT_SPEC.maxCount) return;
  }
  pendingHighlightCapture = { kind, label, playSfx };
}

function captureHighlightFromCanvas(
  kind: HighlightSlotKind,
  label: string,
  state: GameStateSnapshot,
  playSfx = true
): HighlightSnapshot | null {
  if (!highlightOffscreenCtx || canvas.width < 2 || canvas.height < 2) return null;
  const targetW = HIGHLIGHT_SNAPSHOT_SPEC.width;
  const targetH = HIGHLIGHT_SNAPSHOT_SPEC.height;
  const srcW = canvas.width;
  const srcH = canvas.height;
  const srcAspect = srcW / Math.max(1, srcH);
  const dstAspect = targetW / targetH;
  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;
  if (srcAspect > dstAspect) {
    sw = srcH * dstAspect;
    sx = (srcW - sw) * 0.5;
  } else {
    sh = srcW / dstAspect;
    sy = (srcH - sh) * 0.5;
  }

  highlightOffscreenCtx.clearRect(0, 0, targetW, targetH);
  highlightOffscreenCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, targetW, targetH);
  const dataUrl = highlightOffscreenCanvas.toDataURL(
    'image/jpeg',
    HIGHLIGHT_SNAPSHOT_SPEC.jpegQuality
  );
  if (!dataUrl || dataUrl.length < 128) return null;

  const snap: HighlightSnapshot = {
    hour: Number(state.weather.hours.toFixed(2)),
    timeLabel: formatGameHourClock(state.weather.hours),
    label,
    kind,
    dataUrl,
  };

  if (kind !== 'manual') {
    capturedHighlightKinds.add(kind);
    if (highlightSnapshots.length < HIGHLIGHT_SNAPSHOT_SPEC.maxCount) {
      highlightSnapshots.push(snap);
    }
  } else {
    if (highlightSnapshots.length >= HIGHLIGHT_SNAPSHOT_SPEC.maxCount) {
      highlightSnapshots.shift();
    }
    highlightSnapshots.push(snap);
  }

  void preloadHighlightImages(highlightSnapshots);
  hud.setHighlightSnapshots([...highlightSnapshots]);
  polaroidGallery.refresh();
  if (playSfx) {
    sound.playEvent({ type: 'polaroid_snap' }, state);
  }
  return snap;
}

let photoOrbitYaw = 0;
let photoOrbitPitch = 0.56;
let photoOrbitRadius = 15.5;
const photoOrbitTarget = new THREE.Vector3(0, 1.1, 0);
const activePointers = new Map<number, { x: number; y: number }>();
let lastPinchDist = 0;

function applyRenderQuality(): void {
  const dpr = renderQuality === 'low_power' ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.render(scene, camera);
}

function getHudSettings(): HudSettingsState {
  const audioInfo = sound.getDebugInfo();
  return {
    volume: audioInfo.volume,
    muted: audioInfo.muted,
    quality: renderQuality,
    compassVisible,
    reducedMotion,
  };
}

function setReducedMotionState(enabled: boolean): boolean {
  reducedMotion = Boolean(enabled);
  saveReducedMotionPref(reducedMotion);
  world.setReducedMotion(reducedMotion);
  weather.setReducedMotion(reducedMotion);
  bunker.setReducedMotion(reducedMotion);
  characters.setReducedMotion(reducedMotion);
  if (reducedMotion) {
    crackShake = 0;
    surgeShake = 0;
    thumpShake = 0;
    quakeShake = 0;
    camShakeOffset.set(0, 0, 0);
  }
  hud.setReducedMotion(reducedMotion);
  hud.syncSettings(getHudSettings());
  return reducedMotion;
}

function enterPhotoMode(): PhotoModeState {
  const st = sim.getState();
  if (st.mode === 'title') {
    return photoMode.getState();
  }
  cancelOpeningDive();
  pendingClickTarget = null;
  if (st.paused) {
    sim.setPaused(false);
  }
  hud.openSettingsDrawer(false);

  // Initialize free 360° orbit smoothly from current camera pose (zero jump)
  photoOrbitTarget.copy(camLookCurrent);
  const dx = camera.position.x - photoOrbitTarget.x;
  const dy = camera.position.y - photoOrbitTarget.y;
  const dz = camera.position.z - photoOrbitTarget.z;
  const dist = Math.max(6.0, Math.min(34.0, Math.hypot(dx, dy, dz)));
  photoOrbitRadius = dist;
  photoOrbitYaw = Math.atan2(dx, dz);
  photoOrbitPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dy / dist, -0.95, 0.95)), 0.16, 1.28);

  photoMode.setActive(true);
  photoMode.applyPreviewToCanvas(canvas);
  hud.setPhotoMode(photoMode.getState());
  return photoMode.getState();
}

function exitPhotoMode(): PhotoModeState {
  photoMode.setActive(false);
  photoMode.applyPreviewToCanvas(canvas);
  hud.setPhotoMode(photoMode.getState());
  return photoMode.getState();
}

async function captureAndExportPhoto(): Promise<PhotoCaptureResult> {
  const st = sim.getState();
  sound.unlock();
  sound.playEvent({ type: 'photo_shutter' }, st);
  hud.flashPhotoShutter();
  const result = photoMode.captureCompositePng(
    canvas,
    () => {
      renderer.render(scene, camera);
    },
    st
  );
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `frostfall-3d-photo-${photoMode.getState().filter}-${ts}.png`;
  await photoMode.exportPhoto(result.dataUrl, filename);
  return result;
}

// Reliable first-touch Web Audio unlock for iOS Safari / Mobile WebViews
function unlockAudioOnce(): void {
  sound.unlock();
}
window.addEventListener('touchstart', unlockAudioOnce, { once: true, passive: true });
window.addEventListener('pointerdown', unlockAudioOnce, { once: true, passive: true });

// Input & cinema camera state
const keys = new Set<string>();
let pendingClickTarget: { x: number; z: number } | null = null;
let userYaw = 0;
let userZoom = 1.0;
let prevMode: GameMode = sim.getState().mode;
let titleOrbitTime = 0;

// Cinematic camera smooth vectors, FOV breathing, and damped sinusoidal micro-shake
const camPosCurrent = new THREE.Vector3(0, 14.5, 19.5);
const camLookCurrent = new THREE.Vector3(0, 1.0, 1.5);
const camPosTarget = new THREE.Vector3(0, 14.5, 19.5);
const camLookTarget = new THREE.Vector3(0, 1.0, 1.5);
const camLeadCurrent = new THREE.Vector3(0, 0, 0);
const camShakeOffset = new THREE.Vector3(0, 0, 0);
const camLookWithShake = new THREE.Vector3(0, 1.0, 1.5);
let currentFov = 44;
let appliedFov = 44;
let camTime = 0;
let crackShake = 0;
let surgeShake = 0;
let thumpShake = 0;
let quakeShake = 0;

// Opening 3.0s cinematic dive camera state
const OPENING_DIVE_DURATION = 3.0;
let openingDiveActive = false;
let openingDiveElapsed = 0;

// Performance tracking
let frameCount = 0;
let fpsAccum = 0;
let currentFps = 60;

function triggerOpeningDive(state: GameStateSnapshot): void {
  openingDiveActive = true;
  openingDiveElapsed = 0;
  const isPortrait = window.innerHeight > window.innerWidth;
  const divePose = computeOpeningDivePose(0, state, isPortrait);
  camPosCurrent.copy(divePose.pos);
  camLookCurrent.copy(divePose.look);
  currentFov = divePose.fov;
  camera.fov = currentFov;
  appliedFov = currentFov;
  camera.updateProjectionMatrix();
}

function cancelOpeningDive(): void {
  if (!openingDiveActive) return;
  openingDiveActive = false;
  openingDiveElapsed = OPENING_DIVE_DURATION;
}

const banterProjVec = new THREE.Vector3();
const banterRenderPool: BanterBubbleRenderItem[] = [
  { id: 0, survivorName: '', text: '', screenX: 0, screenY: 0, opacity: 0, visible: false },
  { id: 0, survivorName: '', text: '', screenX: 0, screenY: 0, opacity: 0, visible: false },
];

function persistCheckpoint(playChime = false): CheckpointMeta | null {
  const cp = sim.serializeCheckpoint();
  if (!cp) return null;
  if (!saveCheckpoint(cp)) return null;
  hud.setCheckpointMeta(cp.meta);
  if (playChime) {
    sound.playSaveChime();
  }
  return cp.meta;
}

function clearSavedCheckpoint(): void {
  clearCheckpoint();
  hud.setCheckpointMeta(null);
}

function resumeFromCheckpoint(): boolean {
  const cp = loadCheckpoint();
  if (!cp) {
    hud.setCheckpointMeta(null);
    return false;
  }
  if (photoMode.getState().active) exitPhotoMode();
  pendingClickTarget = null;
  resetCameraTransientState();
  resetThermalVision();
  clearHighlightSnapshots();
  world.reset();
  bunker.reset();
  characters.reset();
  weather.reset();
  hud.clearWorldOverlays();
  hud.openLogModal(false);
  const ok = sim.restoreCheckpoint(cp);
  if (!ok) {
    clearSavedCheckpoint();
    return false;
  }
  const st = sim.getState();
  hud.setSelectedDifficulty(st.difficulty);
  hud.setSelectedMutators(st.mutators);
  prevMode = 'playing';
  cancelOpeningDive();
  // Snap camera smoothly straight into active run pose (no opening dive)
  const isPortrait = window.innerHeight > window.innerWidth;
  const dist = (isPortrait ? 18.2 : 16.2) * userZoom;
  const elev = (isPortrait ? 14.4 : 13.0) * userZoom;
  const yaw = userYaw;
  camPosCurrent.set(
    st.player.x + Math.sin(yaw) * dist,
    elev,
    st.player.z + Math.cos(yaw) * dist
  );
  camLookCurrent.set(st.player.x, 1.0, st.player.z - 0.5);
  currentFov = isPortrait ? 47 : 44;
  camera.fov = currentFov;
  appliedFov = currentFov;
  camera.updateProjectionMatrix();
  sound.playSaveChime();
  renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
  return true;
}

const hud = new HudController(hudRoot, frostVignette, {
  onStart: (mode?: DifficultyMode) => {
    sound.unlock();
    if (photoMode.getState().active) exitPhotoMode();
    pendingClickTarget = null;
    clearSavedCheckpoint();
    resetCameraTransientState();
    resetThermalVision();
    clearHighlightSnapshots();
    world.reset();
    bunker.reset();
    characters.reset();
    weather.reset();
    hud.clearWorldOverlays();
    sim.start(mode);
    hud.setSelectedMutators(sim.getSelectedMutators());
    prevMode = 'playing';
    triggerOpeningDive(sim.getState());
  },
  onRestart: (mode?: DifficultyMode) => {
    sound.unlock();
    if (photoMode.getState().active) exitPhotoMode();
    pendingClickTarget = null;
    clearSavedCheckpoint();
    resetCameraTransientState();
    resetThermalVision();
    clearHighlightSnapshots();
    world.reset();
    bunker.reset();
    characters.reset();
    weather.reset();
    hud.clearWorldOverlays();
    sim.reset(true, mode);
    hud.setSelectedMutators(sim.getSelectedMutators());
    prevMode = 'playing';
    triggerOpeningDive(sim.getState());
  },
  onResumeCheckpoint: () => {
    sound.unlock();
    resumeFromCheckpoint();
  },
  onClearCheckpoint: () => {
    clearSavedCheckpoint();
  },
  onSaveCheckpoint: () => {
    sound.unlock();
    return persistCheckpoint(true);
  },
  onSelectMode: (mode: DifficultyMode) => {
    sim.setDifficulty(mode);
  },
  onToggleMutator: (id: MutatorId) => {
    sound.unlock();
    const next = sim.toggleMutator(id);
    hud.setSelectedMutators(next);
  },
  onToggleThermalVision: () => {
    sound.unlock();
    setThermalVisionState(!thermalVisionEnabled, true);
  },
  onContinueEndless: () => {
    sound.unlock();
    if (photoMode.getState().active) exitPhotoMode();
    pendingClickTarget = null;
    cancelOpeningDive();
    sim.continueEndless();
    prevMode = 'playing';
  },
  onAction: (req: PlayerActionRequest) => {
    sound.unlock();
    cancelOpeningDive();
    sim.performAction(req);
  },
  onToggleMute: () => {
    sound.unlock();
    const enabled = sound.toggleMute();
    hud.syncSettings(getHudSettings());
    return enabled;
  },
  onVolumeChange: (volume: number) => {
    sound.unlock();
    sound.setVolume(volume);
    hud.syncSettings(getHudSettings());
  },
  onQualityChange: (quality: RenderQualityMode) => {
    renderQuality = quality;
    applyRenderQuality();
    hud.syncSettings(getHudSettings());
  },
  onCompassToggle: (visible: boolean) => {
    compassVisible = visible;
    hud.setCompassVisible(visible);
    hud.syncSettings(getHudSettings());
  },
  onReducedMotionChange: (reduced: boolean) => {
    setReducedMotionState(reduced);
  },
  onOpenPolaroidGallery: () => {
    sound.unlock();
    hud.openSettingsDrawer(false);
    polaroidGallery.open();
  },
  onEnterPhotoMode: () => {
    sound.unlock();
    enterPhotoMode();
  },
  onExitPhotoMode: () => {
    exitPhotoMode();
  },
  onPhotoFilterChange: (filter: PhotoFilterId) => {
    photoMode.setFilter(filter);
    photoMode.applyPreviewToCanvas(canvas);
    hud.setPhotoMode(photoMode.getState());
  },
  onPhotoWatermarkToggle: (enabled: boolean) => {
    photoMode.setWatermark(enabled);
    hud.setPhotoMode(photoMode.getState());
  },
  onPhotoCapture: async () => {
    await captureAndExportPhoto();
  },
  onResolveRandomEvent: (optionId: string) => {
    sound.unlock();
    sim.performAction({ type: 'resolve_random_event', targetId: optionId });
  },
  onTogglePause: () => {
    sound.unlock();
    hud.openSettingsDrawer(false);
    const paused = sim.togglePause();
    if (paused) {
      persistCheckpoint(false);
    }
  },
  onDismissOnboarding: () => {
    sim.dismissOnboarding();
  },
  getAchievements: () => achievements.getAllWithStatus(),
  getSettings: () => getHudSettings(),
});
hud.syncSettings(getHudSettings());
hud.refreshAchievements();
hud.refreshTitleStats();
hud.setCheckpointMeta(getCheckpointMeta());
hud.setSelectedMutators(sim.getSelectedMutators());
hud.setThermalVisionActive(false);

const polaroidGallery = new PolaroidGalleryController(hudRoot, {
  getHighlights: () => highlightSnapshots.map((s) => ({ ...s })),
  getRunSummary: () => ({
    state: sim.getState(),
    stats: loadFrostfallStats(),
  }),
  onManualCapture: () => {
    const st = sim.getState();
    if (st.mode === 'title') return null;
    renderer.render(scene, camera);
    const label = `D${st.weather.day} ${formatGameHourClock(st.weather.hours)} 极地实拍`;
    return captureHighlightFromCanvas('manual', label, st, true);
  },
});

// Auto-save checkpoint silently on tab backgrounding or page unload
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && sim.getState().mode === 'playing') {
    persistCheckpoint(false);
  }
});
window.addEventListener('pagehide', () => {
  if (sim.getState().mode === 'playing') {
    persistCheckpoint(false);
  }
});

function resetCameraTransientState(): void {
  crackShake = 0;
  surgeShake = 0;
  thumpShake = 0;
  quakeShake = 0;
  camLeadCurrent.set(0, 0, 0);
}

function handleResize(): void {
  const w = window.innerWidth;
  const h = Math.max(1, window.innerHeight);
  camera.aspect = w / h;
  appliedFov = camera.fov;
  camera.updateProjectionMatrix();
  applyRenderQuality();
}
window.addEventListener('resize', handleResize);

// Keyboard bindings
window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
    e.preventDefault();
  }
  keys.add(e.code);
  if (photoMode.getState().active) {
    if (e.code === 'Escape' || e.code === 'KeyK' || e.code === 'KeyP') {
      exitPhotoMode();
    }
    return;
  }
  if (e.code === 'Escape' && polaroidGallery.isOpen()) {
    polaroidGallery.close();
    return;
  }
  const st = sim.getState();
  if (st.mode !== 'playing') return;
  cancelOpeningDive();

  if (e.code === 'Escape') {
    if (hud.isShareCardOpen()) {
      hud.closeShareCard();
      return;
    }
    if (hud.isLogModalOpen()) {
      hud.openLogModal(false);
      return;
    }
    hud.openSettingsDrawer(false);
    const paused = sim.togglePause();
    if (paused) {
      persistCheckpoint(false);
    }
    return;
  }

  if (e.code === 'KeyP') {
    hud.openSettingsDrawer(false);
    const paused = sim.togglePause();
    if (paused) {
      persistCheckpoint(false);
    }
    return;
  }

  if (e.code === 'KeyK') {
    enterPhotoMode();
    return;
  }

  if (e.code === 'KeyL') {
    hud.openLogModal(!hud.isLogModalOpen());
    return;
  }

  if (st.paused) return;

  if (e.code === 'KeyM') {
    compassVisible = !compassVisible;
    hud.setCompassVisible(compassVisible);
    hud.syncSettings(getHudSettings());
    return;
  }

  if (e.code === 'KeyH') {
    sound.unlock();
    setThermalVisionState(!thermalVisionEnabled, true);
    return;
  }

  if (e.code === 'KeyC' || e.code === 'KeyV' || e.code === 'Tab') {
    e.preventDefault();
    sim.performAction({ type: 'toggle_indoor_view' });
  } else if (e.code === 'KeyE' || e.code === 'Space') {
    sound.unlock();
    sim.actionContextInteract();
  } else if (e.code === 'Digit1') {
    sim.performAction({ type: 'upgrade_furnace' });
  } else if (e.code === 'Digit2') {
    sim.performAction({ type: 'upgrade_walls' });
  } else if (e.code === 'Digit3') {
    sim.performAction({ type: 'upgrade_beds' });
  } else if (e.code === 'Digit4') {
    sim.performAction({ type: 'build_radio_tower' });
  } else if (e.code === 'Digit5') {
    sim.performAction({ type: 'build_brazier' });
  } else if (e.code === 'Digit6') {
    sim.performAction({ type: 'build_sled' });
  } else if (e.code === 'KeyF') {
    sound.unlock();
    sim.performAction({ type: 'launch_flare' });
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

// Pointer drag camera rotate + click-to-interact / click-to-move
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let pointerDown = false;
let pointerId = -1;
let downX = 0;
let downY = 0;
let lastX = 0;
let lastY = 0;
let dragged = false;

canvas.addEventListener('pointerdown', (e) => {
  sound.unlock();
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (activePointers.size === 2) {
    const pts = Array.from(activePointers.values());
    lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  if (photoMode.getState().active) {
    pointerDown = true;
    pointerId = e.pointerId;
    downX = e.clientX;
    downY = e.clientY;
    lastX = e.clientX;
    lastY = e.clientY;
    dragged = false;
    canvas.setPointerCapture(e.pointerId);
    return;
  }

  if (sim.getState().mode !== 'playing') return;
  cancelOpeningDive();
  pointerDown = true;
  pointerId = e.pointerId;
  downX = e.clientX;
  downY = e.clientY;
  lastX = e.clientX;
  lastY = e.clientY;
  dragged = false;
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (activePointers.has(e.pointerId)) {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }
  if (photoMode.getState().active) {
    if (activePointers.size === 2) {
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (lastPinchDist > 1) {
        const delta = (lastPinchDist - dist) * 0.045;
        photoOrbitRadius = THREE.MathUtils.clamp(photoOrbitRadius + delta, 6.0, 34.0);
      }
      lastPinchDist = dist;
      return;
    }
    if (!pointerDown || e.pointerId !== pointerId) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    photoOrbitYaw -= dx * 0.0085;
    photoOrbitPitch = THREE.MathUtils.clamp(photoOrbitPitch + dy * 0.0065, 0.16, 1.28);
    lastX = e.clientX;
    lastY = e.clientY;
    dragged = true;
    return;
  }

  if (!pointerDown || e.pointerId !== pointerId) return;
  const dx = e.clientX - lastX;
  const totalDist = Math.hypot(e.clientX - downX, e.clientY - downY);
  if (totalDist > 8) {
    dragged = true;
    userYaw = Math.max(-0.78, Math.min(0.78, userYaw - dx * 0.0055));
  }
  lastX = e.clientX;
  lastY = e.clientY;
});

function handleCanvasTap(clientX: number, clientY: number): void {
  const st = sim.getState();
  if (st.mode !== 'playing' || st.paused) return;

  const rect = canvas.getBoundingClientRect();
  ndc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
  ndc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
  raycaster.setFromCamera(ndc, camera);

  // 1. Check interactive entities first (bunker facilities, survivors, resource nodes)
  const interactivePool: THREE.Object3D[] = [
    ...bunker.interactables,
    ...characters.interactables,
    ...world.interactables,
  ];
  const hits = raycaster.intersectObjects(interactivePool, true);
  for (const h of hits) {
    let cur: THREE.Object3D | null = h.object;
    while (cur && !cur.userData?.interactable) {
      cur = cur.parent;
    }
    const info = cur?.userData?.interactable as InteractableHit | undefined;
    if (!info) continue;

    if (info.kind === 'furnace') {
      sim.performAction({ type: 'add_coal' });
      return;
    }
    if (info.kind === 'window') {
      const win = st.windows.find((w) => w.id === info.id);
      if (win?.broken) {
        sim.performAction({ type: 'repair_window', targetId: win.id });
      } else {
        pendingClickTarget = { x: info.x * 0.72, z: info.z * 0.72 };
      }
      return;
    }
    if (info.kind === 'survivor') {
      const surv = st.survivors.find((s) => s.id === info.id);
      if (surv && surv.alive) {
        if (surv.sick && st.stockpile.meds >= 1) {
          sim.performAction({ type: 'heal_survivor', targetId: surv.id });
          return;
        }
        if (surv.hunger < 75 && st.stockpile.food >= 2) {
          sim.performAction({ type: 'feed_survivor', targetId: surv.id });
          return;
        }
        sim.performAction({ type: 'cycle_survivor_job', targetId: surv.id });
        return;
      }
      pendingClickTarget = { x: info.x, z: info.z + 0.9 };
      return;
    }
    if (
      info.kind === 'brazier' ||
      info.kind === 'distress' ||
      info.kind === 'wolf' ||
      info.kind === 'radio_tower' ||
      info.kind === 'flare_launcher' ||
      info.kind === 'radar_station' ||
      info.kind === 'sled_dog' ||
      info.kind === 'buried_cache'
    ) {
      pendingClickTarget = null;
      sim.handlePick(info);
      return;
    }
    if (info.kind === 'facility' && info.facility) {
      if (info.facility === 'beds') {
        sim.performAction({ type: 'upgrade_beds' });
      } else if (info.facility === 'walls') {
        sim.performAction({ type: 'upgrade_walls' });
      } else if (info.facility === 'furnace') {
        sim.performAction({ type: 'upgrade_furnace' });
      }
      return;
    }
    if (info.kind === 'door') {
      pendingClickTarget = st.player.insideBunker ? { x: 0, z: 5.8 } : { x: 0, z: 1.5 };
      return;
    }
    if (info.kind === 'node') {
      pendingClickTarget = { x: info.x, z: info.z };
      return;
    }
  }

  // 2. Fallback: ground plane click-to-move
  const groundHits = raycaster.intersectObject(world.groundPlane, false);
  if (groundHits.length > 0) {
    const pt = groundHits[0].point;
    pendingClickTarget = { x: pt.x, z: pt.z };
  }
}

canvas.addEventListener('pointerup', (e) => {
  activePointers.delete(e.pointerId);
  if (activePointers.size < 2) lastPinchDist = 0;
  if (!pointerDown || e.pointerId !== pointerId) return;
  pointerDown = false;
  if (!dragged && !photoMode.getState().active) {
    handleCanvasTap(e.clientX, e.clientY);
  }
});

canvas.addEventListener('pointercancel', (e) => {
  activePointers.delete(e.pointerId);
  if (activePointers.size < 2) lastPinchDist = 0;
  pointerDown = false;
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (photoMode.getState().active) {
      photoOrbitRadius = THREE.MathUtils.clamp(photoOrbitRadius + e.deltaY * 0.015, 6.0, 34.0);
      return;
    }
    userZoom = Math.max(0.74, Math.min(1.38, userZoom + e.deltaY * 0.0008));
  },
  { passive: false }
);

function buildMoveInput(): MoveInput {
  let kx = 0;
  let kz = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) kx -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) kx += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) kz -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) kz += 1;

  const joy = hud.getJoystickVector();
  if (Math.hypot(joy.x, joy.z) > 0.08) {
    cancelOpeningDive();
  }
  let rawX = kx !== 0 || kz !== 0 ? kx : joy.x;
  let rawZ = kx !== 0 || kz !== 0 ? kz : joy.z;

  const mag = Math.hypot(rawX, rawZ);
  if (mag > 1) {
    rawX /= mag;
    rawZ /= mag;
  }

  // Rotate input by current camera yaw so "up" always moves away from the camera
  const cosY = Math.cos(userYaw);
  const sinY = Math.sin(userYaw);
  const moveX = rawX * cosY + rawZ * sinY;
  const moveZ = -rawX * sinY + rawZ * cosY;

  let clickTarget: { x: number; z: number } | null = null;
  if (Math.hypot(moveX, moveZ) > 0.08) {
    pendingClickTarget = null;
  } else if (pendingClickTarget) {
    clickTarget = pendingClickTarget;
    pendingClickTarget = null;
  }

  return { moveX, moveZ, clickTarget };
}

const divePosScratch = new THREE.Vector3();
const diveLookScratch = new THREE.Vector3();

function computeOpeningDivePose(
  progressRaw: number,
  state: GameStateSnapshot,
  isPortrait: boolean
): { pos: THREE.Vector3; look: THREE.Vector3; fov: number } {
  const t = THREE.MathUtils.clamp(progressRaw, 0, 1);
  // Cinematic quintic/cubic ease-in-out for swooping helicopter-style dive
  const easePos = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const easeArc = Math.sin(t * Math.PI);
  const portraitScale = isPortrait ? 1.24 : 1.0;

  // End pose: normal outdoor camera behind the hero at the bunker doorway
  const endDist = 16.2 * userZoom * portraitScale;
  const endHeight = 12.6 * userZoom * portraitScale;
  const endPosX = state.player.x + Math.sin(userYaw) * endDist;
  const endPosZ = state.player.z + Math.cos(userYaw) * endDist;
  const endLookX = state.player.x * 0.94;
  const endLookZ = state.player.z * 0.94 - 0.65;

  // Start pose: panoramic blizzard vista showcasing all 3 far landmarks (Overpass NW, Radar N, Metro SE) + glowing shelter
  const startRadius = isPortrait ? 43.0 : 39.5;
  const startHeight = isPortrait ? 34.5 : 30.5;
  const sweepYaw = THREE.MathUtils.lerp(0.58, userYaw, easePos);

  const curRadius = THREE.MathUtils.lerp(startRadius, endDist, easePos);
  const curHeight = THREE.MathUtils.lerp(startHeight, endHeight, easePos) + easeArc * 2.2;
  const anchorX = THREE.MathUtils.lerp(1.5, state.player.x, easePos);
  const anchorZ = THREE.MathUtils.lerp(2.5, state.player.z, easePos);

  divePosScratch.set(
    anchorX + Math.sin(sweepYaw) * curRadius,
    curHeight,
    anchorZ + Math.cos(sweepYaw) * curRadius
  );
  // Snap exactly onto endPos when t -> 1
  if (t >= 0.999) {
    divePosScratch.set(endPosX, endHeight, endPosZ);
  }

  diveLookScratch.set(
    THREE.MathUtils.lerp(-1.2, endLookX, easePos),
    THREE.MathUtils.lerp(2.2, 1.02, easePos),
    THREE.MathUtils.lerp(-6.8, endLookZ, easePos)
  );

  const startFov = isPortrait ? 60.5 : 52.0;
  const endFov = isPortrait ? 54.4 : 44.4;
  const fov = THREE.MathUtils.lerp(startFov, endFov, easePos);

  return { pos: divePosScratch, look: diveLookScratch, fov };
}

function updateCamera(state: GameStateSnapshot, dt: number): void {
  camTime += dt;
  const isPortrait = window.innerHeight > window.innerWidth;
  const portraitScale = isPortrait ? 1.24 : 1.0;

  let targetFov = isPortrait ? 54.0 : 44.0;
  let indoorCut = 0;

  if (state.mode === 'title') {
    openingDiveActive = false;
    titleOrbitTime += dt;
    const yaw = Math.sin(titleOrbitTime * 0.22) * 0.34;
    const dist = isPortrait ? 22.8 : 19.2;
    const height = isPortrait ? 14.8 : 12.4;
    camPosTarget.set(Math.sin(yaw) * dist, height, 2.2 + Math.cos(yaw) * dist);
    camLookTarget.set(0, 1.4, 0.8);
  } else if (state.mode === 'victory') {
    openingDiveActive = false;
    // Project bunker doorway (0, 3.6) + landed helicopter & 4 boarding survivors (1.6, 8.4)
    // cleanly into the UNOBSTRUCTED UPPER HALF above the bottom-anchored victory summary card
    targetFov = isPortrait ? 52.0 : 42.0;
    const yaw = -0.28 + Math.sin(state.rescueTimer * 1.1) * 0.1;
    const dist = isPortrait ? 18.6 : 16.6;
    const height = isPortrait ? 10.6 : 9.2;
    const lookX = RESCUE_LANDING.padX * 0.82;
    const lookZ = RESCUE_LANDING.padZ + (isPortrait ? 4.4 : 3.8);
    camPosTarget.set(lookX + Math.sin(yaw) * dist, height, lookZ + Math.cos(yaw) * dist);
    camLookTarget.set(lookX, isPortrait ? 0.35 : 0.45, lookZ);
  } else if (state.mode === 'defeat') {
    openingDiveActive = false;
    targetFov = isPortrait ? 52.0 : 42.0;
    const dist = 11.2 * portraitScale;
    camPosTarget.set(state.player.x + 4.5, 8.2 * portraitScale, state.player.z + dist);
    camLookTarget.set(state.player.x, 0.9, state.player.z);
  } else if (openingDiveActive) {
    openingDiveElapsed = Math.min(OPENING_DIVE_DURATION, openingDiveElapsed + dt);
    const t = openingDiveElapsed / OPENING_DIVE_DURATION;
    const divePose = computeOpeningDivePose(t, state, isPortrait);
    camPosTarget.copy(divePose.pos);
    camLookTarget.copy(divePose.look);
    targetFov = divePose.fov;
    if (openingDiveElapsed >= OPENING_DIVE_DURATION) {
      openingDiveActive = false;
    }
  } else {
    const cut = bunker.getCutawayAlpha();
    const smoothCut = cut * cut * (3 - 2 * cut);
    indoorCut = smoothCut;

    // Subtle outdoor velocity look-ahead (fades out cleanly indoors)
    const rawLeadX = state.player.vx * 0.34;
    const rawLeadZ = state.player.vz * 0.34;
    const leadMag = Math.hypot(rawLeadX, rawLeadZ);
    const maxLead = isPortrait ? 1.2 : 1.7;
    const leadClamp = leadMag > maxLead ? maxLead / leadMag : 1;
    const leadLerp = 1 - Math.exp(-dt * 3.8);
    camLeadCurrent.x += (rawLeadX * leadClamp - camLeadCurrent.x) * leadLerp;
    camLeadCurrent.z += (rawLeadZ * leadClamp - camLeadCurrent.z) * leadLerp;

    // Dynamic outdoor anti-wind framing + subtle blizzard gust FOV breathing (+1.5..+2.8 deg)
    const breathWave =
      0.5 + 0.35 * Math.sin(camTime * 1.05) + 0.15 * Math.sin(camTime * 2.35 + 1.1);
    const storm = state.weather.stormIntensity;
    const gustFovBoost = reducedMotion
      ? 0
      : Math.min(
          2.8,
          Math.max(
            0,
            (state.weather.surgeActive ? 1.65 : 0) +
              (state.weather.day >= 3 ? 0.65 : storm * 0.42) +
              breathWave * (0.45 + storm * 0.5)
          )
        );
    const outFov = (isPortrait ? 54.4 : 44.4) + gustFovBoost;
    const inFov = isPortrait ? 53.0 : 41.8;
    targetFov = THREE.MathUtils.lerp(outFov, inFov, smoothCut);

    // Outdoors: slightly wider, lower anti-wind expanse with velocity lead
    const outDist = 16.2 * userZoom * portraitScale;
    const outHeight = 12.6 * userZoom * portraitScale;
    const outPosX = state.player.x + camLeadCurrent.x * 0.36 + Math.sin(userYaw) * outDist;
    const outPosZ = state.player.z + camLeadCurrent.z * 0.36 + Math.cos(userYaw) * outDist;
    const outLookX = state.player.x * 0.94 + camLeadCurrent.x;
    const outLookZ = state.player.z * 0.94 - 0.65 + camLeadCurrent.z;

    // Indoors: tighter, warmer diorama framing (preserves 390x844 full bunker visibility)
    const inPortraitScale = isPortrait ? 1.58 : 1.0;
    const inDist = 11.4 * userZoom * inPortraitScale;
    const inHeight = 11.5 * userZoom * inPortraitScale;
    const inPosX = state.player.x * 0.12 + Math.sin(userYaw) * inDist;
    const inPosZ = 0.65 + state.player.z * 0.08 + Math.cos(userYaw) * inDist;
    const inLookX = state.player.x * 0.14;
    const inLookZ = -0.15 + state.player.z * 0.08;

    camPosTarget.set(
      THREE.MathUtils.lerp(outPosX, inPosX, smoothCut),
      THREE.MathUtils.lerp(outHeight, inHeight, smoothCut),
      THREE.MathUtils.lerp(outPosZ, inPosZ, smoothCut)
    );
    camLookTarget.set(
      THREE.MathUtils.lerp(outLookX, inLookX, smoothCut),
      THREE.MathUtils.lerp(1.02, 0.86, smoothCut),
      THREE.MathUtils.lerp(outLookZ, inLookZ, smoothCut)
    );

    // Brief dramatic upward pitch & FOV thrill during Hour-66 rooftop flare ascent
    if (state.flare.launched && state.flare.elapsedSec < 4.5) {
      const flareEnv = Math.sin(Math.min(1, state.flare.elapsedSec / 4.5) * Math.PI);
      targetFov += flareEnv * 3.2;
      camLookTarget.y += flareEnv * 2.5;
    }
  }

  // Smooth FOV update (only rebuild projection matrix when delta > 0.02)
  const fovLerp = 1 - Math.exp(-dt * 4.2);
  currentFov += (targetFov - currentFov) * fovLerp;
  if (Math.abs(currentFov - appliedFov) > 0.02) {
    camera.fov = currentFov;
    appliedFov = currentFov;
    camera.updateProjectionMatrix();
  }

  // Smooth base camera pose (kept separate from transient cinema shake)
  const lerpRate = openingDiveActive ? 1 - Math.exp(-dt * 11.0) : 1 - Math.exp(-dt * 5.6);
  camPosCurrent.lerp(camPosTarget, lerpRate);
  camLookCurrent.lerp(camLookTarget, lerpRate);

  // Frame-rate independent damped sinusoidal/noise cinema micro-shake
  crackShake *= Math.exp(-dt * 6.8);
  surgeShake *= Math.exp(-dt * 2.2);
  thumpShake *= Math.exp(-dt * 5.2);
  quakeShake *= Math.exp(-dt * 1.45);
  if (crackShake < 0.002) crackShake = 0;
  if (surgeShake < 0.002) surgeShake = 0;
  if (thumpShake < 0.002) thumpShake = 0;
  if (quakeShake < 0.002) quakeShake = 0;

  let sx = 0;
  let sy = 0;
  let sz = 0;

  if (reducedMotion) {
    crackShake = 0;
    surgeShake = 0;
    thumpShake = 0;
    quakeShake = 0;
  } else if (state.mode === 'playing') {
    const indoorMute = 1 - indoorCut * 0.92; // Bunker feels solid & sheltered

    // Deep seismic rumble shake during icequake onset & active fissures
    const activeQuake = state.icequake.active ? state.icequake.intensity * 0.14 : 0;
    const totalQuake = quakeShake + activeQuake;
    if (totalQuake > 0) {
      const quakeAtten = 0.42 + 0.58 * indoorMute;
      sx += totalQuake * 0.24 * quakeAtten * (Math.sin(camTime * 31) * 0.65 + Math.cos(camTime * 49) * 0.35);
      sy += totalQuake * 0.21 * quakeAtten * (Math.cos(camTime * 27 + 0.6) * 0.6 + Math.sin(camTime * 43) * 0.4);
      sz += totalQuake * 0.12 * quakeAtten * Math.sin(camTime * 37 + 1.1);
    }

    // Sharp impact tremor on window crack
    if (crackShake > 0) {
      sx += crackShake * 0.25 * (Math.sin(camTime * 46) * 0.65 + Math.sin(camTime * 71 + 1.2) * 0.35);
      sy += crackShake * 0.19 * (Math.cos(camTime * 53 + 0.5) * 0.7 + Math.sin(camTime * 79) * 0.3);
      sz += crackShake * 0.08 * Math.sin(camTime * 39 + 0.9);
    }

    // Broad blizzard surge gust onset tremor
    if (surgeShake > 0) {
      const surgeAtten = 0.22 + 0.78 * indoorMute;
      sx += surgeShake * 0.15 * surgeAtten * (Math.sin(camTime * 19.5) * 0.7 + Math.cos(camTime * 29) * 0.3);
      sy += surgeShake * 0.1 * surgeAtten * Math.cos(camTime * 23 + 0.8);
    }

    // Subtle warm thump on furnace stoke / facility upgrade
    if (thumpShake > 0) {
      sy -= thumpShake * 0.13 * Math.sin(camTime * 26);
      sx += thumpShake * 0.045 * Math.cos(camTime * 31 + 0.4);
    }

    // Restrained periodic wind-buffet micro-tremor outdoors during surges & Day 3+ (-85°C)
    const coldWind =
      state.weather.day >= 3
        ? 0.055
        : state.weather.stormIntensity > 0.6
          ? (state.weather.stormIntensity - 0.6) * 0.075
          : 0;
    const surgeWind = state.weather.surgeActive ? 0.07 : 0;
    if (coldWind > 0 || surgeWind > 0) {
      const gustEnvelope = Math.max(
        0,
        0.42 + 0.36 * Math.sin(camTime * 1.15) + 0.22 * Math.sin(camTime * 2.85 + 0.7)
      );
      const windAmp = (coldWind + surgeWind) * gustEnvelope * indoorMute;
      sx += windAmp * (Math.sin(camTime * 11.3) * 0.65 + Math.sin(camTime * 18.7 + 2.1) * 0.35);
      sy += windAmp * 0.52 * (Math.cos(camTime * 13.7 + 0.4) * 0.6 + Math.sin(camTime * 22.1) * 0.4);
    }
  }

  camShakeOffset.set(sx, sy, sz);
  camera.position.copy(camPosCurrent).add(camShakeOffset);
  camLookWithShake.copy(camLookCurrent).addScaledVector(camShakeOffset, 0.32);
  camera.lookAt(camLookWithShake);
  camera.updateMatrixWorld();
}

function handleEvents(events: GameEvent[], state: GameStateSnapshot): void {
  if (events.length === 0) return;
  world.consumeEvents(events, state);
  bunker.consumeEvents(events, state);
  characters.consumeEvents(events, state);
  sound.consumeEvents(events, state);

  for (const ev of events) {
    if (ev.type === 'window_crack') {
      crackShake = Math.max(crackShake, 0.92);
      hud.spawnWorldPopup({
        text: '窗户破裂! ❄️',
        x: ev.x ?? 0,
        y: 2.2,
        z: ev.z ?? 0,
        tone: 'danger',
        duration: 1.55,
      });
    } else if (ev.type === 'blizzard_surge') {
      surgeShake = Math.max(surgeShake, 0.68);
    } else if (ev.type === 'stoke') {
      thumpShake = Math.max(thumpShake, 0.32);
      hud.spawnWorldPopup({
        text: `+${ev.amount ?? 15}°C 🔥`,
        x: ev.x ?? 0,
        y: 2.1,
        z: ev.z ?? -1.1,
        tone: 'warm',
        duration: 1.4,
      });
    } else if (ev.type === 'upgrade') {
      thumpShake = Math.max(thumpShake, 0.44);
      const lvl = ev.level ?? 2;
      hud.spawnWorldPopup({
        text: `Lv.${lvl} 升级! ✨`,
        x: ev.x ?? 0,
        y: 2.35,
        z: ev.z ?? -1.1,
        tone: 'upgrade',
        duration: 1.6,
      });
      if (lvl >= 2) {
        const facName =
          ev.facility === 'furnace' ? '主炉' : ev.facility === 'walls' ? '防寒墙' : '营床';
        scheduleHighlightCapture('facility_or_brazier', `${facName}升至 Lv.${lvl}`);
      }
    } else if (ev.type === 'pickup') {
      const meta = RESOURCE_META[ev.resource ?? 'coal'];
      hud.spawnWorldPopup({
        text: `+${ev.amount ?? 1} ${meta.icon}`,
        x: ev.x ?? state.player.x,
        y: 1.55,
        z: ev.z ?? state.player.z,
        tone: 'resource',
      });
    } else if (ev.type === 'deposit') {
      const meta = RESOURCE_META[ev.resource ?? 'coal'];
      hud.spawnWorldPopup({
        text: `+${ev.amount ?? 1} ${meta.icon}`,
        x: ev.x ?? -2.7,
        y: 1.65,
        z: ev.z ?? 1.5,
        tone: 'good',
      });
    } else if (ev.type === 'hammer') {
      hud.spawnWorldPopup({
        text: '窗已修补 🔨',
        x: ev.x ?? 0,
        y: 2.05,
        z: ev.z ?? 0,
        tone: 'good',
        duration: 1.35,
      });
    } else if (ev.type === 'feed') {
      hud.spawnWorldPopup({
        text: `+${ev.amount ?? 46} 饱腹 🥫`,
        x: ev.x ?? 0,
        y: 2.0,
        z: ev.z ?? -0.8,
        tone: 'good',
      });
    } else if (ev.type === 'heal') {
      hud.spawnWorldPopup({
        text: '已治愈 💊',
        x: ev.x ?? 0,
        y: 2.0,
        z: ev.z ?? -0.8,
        tone: 'good',
      });
    } else if (ev.type === 'brazier_built') {
      thumpShake = Math.max(thumpShake, 0.38);
      hud.spawnWorldPopup({
        text: '🔥 暖炉灯柱点亮',
        x: ev.x ?? 0,
        y: 2.2,
        z: ev.z ?? 0,
        tone: 'warm',
        duration: 1.55,
      });
      scheduleHighlightCapture('facility_or_brazier', '室外暖炉灯柱点亮');
    } else if (ev.type === 'brazier_stoked') {
      thumpShake = Math.max(thumpShake, 0.22);
      hud.spawnWorldPopup({
        text: '🔥 灯柱续热',
        x: ev.x ?? 0,
        y: 2.1,
        z: ev.z ?? 0,
        tone: 'warm',
        duration: 1.25,
      });
    } else if (ev.type === 'radio_tower_built') {
      thumpShake = Math.max(thumpShake, 0.42);
      hud.spawnWorldPopup({
        text: '📡 无线电求救塔上线!',
        x: ev.x ?? 0,
        y: 3.4,
        z: ev.z ?? -1.8,
        tone: 'upgrade',
        duration: 1.7,
      });
    } else if (ev.type === 'survivor_escort') {
      hud.spawnWorldPopup({
        text: ev.label ?? '🤝 护送回棚',
        x: ev.x ?? state.player.x,
        y: 2.1,
        z: ev.z ?? state.player.z,
        tone: 'good',
        duration: 1.4,
      });
    } else if (ev.type === 'survivor_rescued') {
      thumpShake = Math.max(thumpShake, 0.32);
      hud.spawnWorldPopup({
        text: ev.label ?? '🎉 营救成功!',
        x: ev.x ?? 0,
        y: 2.35,
        z: ev.z ?? 2.1,
        tone: 'upgrade',
        duration: 1.7,
      });
      scheduleHighlightCapture('cache_or_rescue', '雪原营救幸存者');
    } else if (ev.type === 'wolf_repel') {
      thumpShake = Math.max(thumpShake, 0.35);
      hud.spawnWorldPopup({
        text: '🔥 驱离雪狼!',
        x: ev.x ?? state.player.x,
        y: 2.0,
        z: ev.z ?? state.player.z,
        tone: 'warm',
        duration: 1.4,
      });
    } else if (ev.type === 'wolf_bite') {
      crackShake = Math.max(crackShake, 0.72);
      hud.spawnWorldPopup({
        text: '🐺 狼袭 -10体温',
        x: ev.x ?? state.player.x,
        y: 2.1,
        z: ev.z ?? state.player.z,
        tone: 'danger',
        duration: 1.45,
      });
    } else if (ev.type === 'icequake_start') {
      quakeShake = Math.max(quakeShake, 1.05);
      hud.spawnWorldPopup({
        text: '⚡ 冰震冷锋来袭!',
        x: state.player.x,
        y: 2.6,
        z: state.player.z,
        tone: 'danger',
        duration: 1.8,
      });
    } else if (ev.type === 'npc_work') {
      hud.spawnWorldPopup({
        text: ev.label ?? '⚙️ 自动作业',
        x: ev.x ?? 0,
        y: 1.95,
        z: ev.z ?? 0,
        tone: 'good',
        duration: 1.25,
      });
    } else if (ev.type === 'job_changed') {
      hud.spawnWorldPopup({
        text: ev.label ?? '切换岗位',
        x: ev.x ?? 0,
        y: 2.0,
        z: ev.z ?? 0,
        tone: 'resource',
        duration: 1.15,
      });
    } else if (ev.type === 'distress_signal') {
      hud.spawnWorldPopup({
        text: ev.label ?? '🆘 雪原求救',
        x: ev.x ?? 0,
        y: 2.4,
        z: ev.z ?? 0,
        tone: 'warm',
        duration: 1.6,
      });
    } else if (ev.type === 'sled_built') {
      thumpShake = Math.max(thumpShake, 0.36);
      hud.spawnWorldPopup({
        text: '🛷 雪橇建成! 背包→36',
        x: ev.x ?? state.sled.x,
        y: 2.1,
        z: ev.z ?? state.sled.z,
        tone: 'upgrade',
        duration: 1.75,
      });
    } else if (ev.type === 'flare_launched') {
      thumpShake = Math.max(thumpShake, 0.54);
      surgeShake = Math.max(surgeShake, 0.42);
      hud.spawnWorldPopup({
        text: ev.label ?? `🚨 信号弹升空 +${FLARE_SPEC.scoreBonus}`,
        x: ev.x ?? FLARE_SPEC.launchX,
        y: FLARE_SPEC.launchY + 0.6,
        z: ev.z ?? FLARE_SPEC.launchZ,
        tone: 'warm',
        duration: 1.9,
      });
      scheduleHighlightCapture('flare_or_victory', '66h 信号弹划破极夜');
    } else if (ev.type === 'boarding_cheer') {
      thumpShake = Math.max(thumpShake, 0.24);
      hud.spawnWorldPopup({
        text: ev.label ?? '🎉 全员登机!',
        x: ev.x ?? RESCUE_LANDING.padX,
        y: 2.35,
        z: ev.z ?? RESCUE_LANDING.padZ,
        tone: 'upgrade',
        duration: 1.8,
      });
    } else if (ev.type === 'radar_calibrated') {
      thumpShake = Math.max(thumpShake, 0.46);
      hud.spawnWorldPopup({
        text: ev.label ?? '📡 雷达校准! +8🪨+2💊 +24h预警',
        x: ev.x ?? RADAR_STATION_SPEC.x,
        y: 3.1,
        z: ev.z ?? RADAR_STATION_SPEC.z,
        tone: 'upgrade',
        duration: 2.0,
      });
    } else if (ev.type === 'endless_wave') {
      surgeShake = Math.max(surgeShake, 0.72);
      quakeShake = Math.max(quakeShake, 0.55);
      hud.spawnWorldPopup({
        text: ev.label ?? '🌌 极夜冰潮来袭! 补给空投已投放',
        x: state.player.x,
        y: 2.6,
        z: state.player.z,
        tone: 'danger',
        duration: 2.1,
      });
    } else if (ev.type === 'sled_dog') {
      thumpShake = Math.max(thumpShake, 0.25);
      hud.spawnWorldPopup({
        text: ev.label ?? '🐕 极地雪橇犬加入! 驱狼+巡逻增益',
        x: state.player.x,
        y: 2.2,
        z: state.player.z,
        tone: 'upgrade',
        duration: 2.0,
      });
    } else if (ev.type === 'dog_bark') {
      thumpShake = Math.max(thumpShake, 0.24);
      hud.spawnWorldPopup({
        text: ev.label ?? '🐾 汪! 震慑驱狼',
        x: ev.x ?? state.sledDog.x,
        y: 1.55,
        z: ev.z ?? state.sledDog.z,
        tone: 'good',
        duration: 1.6,
      });
    } else if (ev.type === 'dog_nap') {
      hud.spawnWorldPopup({
        text: ev.label ?? '🐾 炉旁打盹烤火 💤',
        x: ev.x ?? state.sledDog.x,
        y: 1.35,
        z: ev.z ?? state.sledDog.z,
        tone: 'warm',
        duration: 1.45,
      });
    } else if (ev.type === 'dog_happy') {
      thumpShake = Math.max(thumpShake, 0.16);
      hud.spawnWorldPopup({
        text: ev.label ?? '❤️ 风雪开心转圈!',
        x: ev.x ?? state.sledDog.x,
        y: 1.55,
        z: ev.z ?? state.sledDog.z,
        tone: 'warm',
        duration: 1.65,
      });
    } else if (ev.type === 'cache_sniff') {
      hud.spawnWorldPopup({
        text: ev.label ?? '👃 嗅到雪下补给!',
        x: ev.x ?? state.sledDog.x,
        y: 1.65,
        z: ev.z ?? state.sledDog.z,
        tone: 'upgrade',
        duration: 1.8,
      });
    } else if (ev.type === 'snow_dig') {
      thumpShake = Math.max(thumpShake, 0.34);
      hud.spawnWorldPopup({
        text: ev.label ?? '⛏️ 挖出高价值雪下补给!',
        x: ev.x ?? state.player.x,
        y: 1.85,
        z: ev.z ?? state.player.z,
        tone: 'upgrade',
        duration: 1.9,
      });
      scheduleHighlightCapture('cache_or_rescue', '风雪嗅出雪下补给');
    }
  }
}

function updatePhotoCamera(): void {
  const cosP = Math.cos(photoOrbitPitch);
  const sinP = Math.sin(photoOrbitPitch);
  camera.position.set(
    photoOrbitTarget.x + Math.sin(photoOrbitYaw) * cosP * photoOrbitRadius,
    Math.max(1.2, photoOrbitTarget.y + sinP * photoOrbitRadius),
    photoOrbitTarget.z + Math.cos(photoOrbitYaw) * cosP * photoOrbitRadius
  );
  camera.lookAt(photoOrbitTarget);
  camera.updateMatrixWorld();
}

function renderOneStep(dt: number, overrideInput?: MoveInput): void {
  if (photoMode.getState().active) {
    // Freeze simulation logic & crisis countdowns while allowing 360° orbit & zoom
    updatePhotoCamera();
    renderer.render(scene, camera);
    return;
  }

  const input = overrideInput ?? buildMoveInput();
  if (overrideInput && (Math.hypot(overrideInput.moveX, overrideInput.moveZ) > 0.08 || overrideInput.clickTarget)) {
    cancelOpeningDive();
  }
  sim.step(dt, input);
  const state = sim.getState();
  const events = sim.drainEvents();
  handleEvents(events, state);

  if (state.mode === 'playing' && sim.consumeAutoSaveDue()) {
    persistCheckpoint(false);
  }

  if (state.mode !== prevMode) {
    prevMode = state.mode;
    if (state.mode === 'victory') {
      scheduleHighlightCapture('flare_or_victory', '72h 救援直升机降落', false);
      clearSavedCheckpoint();
      recordFrostfallRun(state.metrics, true);
      hud.refreshTitleStats();
      hud.refreshAchievements();
    } else if (state.mode === 'defeat') {
      clearSavedCheckpoint();
      recordFrostfallRun(state.metrics, false);
      hud.refreshTitleStats();
      hud.refreshAchievements();
    }
  }

  // Evaluate 12 persistent achievements live
  const newlyUnlocked = achievements.evaluate(state);
  if (newlyUnlocked.length > 0) {
    hud.refreshAchievements();
    for (const ach of newlyUnlocked) {
      sim.recordAchievementLog(ach.title, ach.icon);
      hud.showAchievementUnlock(ach);
      sound.playEvent({ type: 'achievement_unlock' }, state);
    }
  }

  const activeDt = state.mode === 'playing' && state.paused ? 0 : dt;
  const thermalTarget = thermalVisionEnabled && state.mode === 'playing' ? 1 : 0;
  const thermalStep = dt / Math.max(0.05, THERMAL_VISION_SPEC.transitionDurationSec);
  if (thermalVisionBlend < thermalTarget) {
    thermalVisionBlend = Math.min(thermalTarget, thermalVisionBlend + thermalStep);
  } else if (thermalVisionBlend > thermalTarget) {
    thermalVisionBlend = Math.max(thermalTarget, thermalVisionBlend - thermalStep);
  }
  const smoothThermal =
    thermalVisionBlend * thermalVisionBlend * (3 - 2 * thermalVisionBlend);
  world.setThermalVision(smoothThermal);
  bunker.setThermalVision(smoothThermal);

  const aurora = weather.getAuroraBounceParams(state);
  world.setAuroraBounceParams(aurora.strength, aurora.phase);
  world.update(state, activeDt, reducedMotion);
  bunker.update(state, activeDt, reducedMotion);
  const cutawayAlpha = bunker.getCutawayAlpha();
  characters.update(state, activeDt, cutawayAlpha, reducedMotion);
  updateCamera(state, activeDt);
  weather.update(
    state,
    camera.position,
    activeDt,
    reducedMotion,
    cutawayAlpha,
    world.getLitBrazierHeatSources(state)
  );
  if (activeDt > 0 && weather.consumePendingThunder()) {
    sound.playEvent({ type: 'blizzard_thunder' }, state);
    if (!reducedMotion) {
      surgeShake = Math.max(surgeShake, 0.28);
    }
  }
  sound.updateAmbience(state, activeDt);
  hud.update(state, sim.getActionHints(), userYaw, smoothThermal);
  hud.updateWorldOverlays(state, camera, activeDt);

  // Project indoor survivor contextual dialogue bubbles (0 WebGL Draw Calls, pooled 2-slot DOM)
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cutawayOpacity = THREE.MathUtils.clamp((cutawayAlpha - 0.45) / 0.35, 0, 1);
  const canShowBanters = state.mode === 'playing' && !state.paused && cutawayOpacity > 0.02;
  for (let i = 0; i < banterRenderPool.length; i++) {
    const slot = banterRenderPool[i];
    const b = canShowBanters ? state.banters[i] : undefined;
    if (!b) {
      slot.visible = false;
      slot.opacity = 0;
      continue;
    }
    banterProjVec.set(b.x, 1.92, b.z).project(camera);
    if (banterProjVec.z > 1) {
      slot.visible = false;
      slot.opacity = 0;
      continue;
    }
    const elapsed = Math.max(0, b.duration - b.ttl);
    const fadeIn = Math.min(1, elapsed / 0.22);
    const fadeOut = Math.min(1, b.ttl / 0.45);
    const alpha = Math.min(fadeIn, fadeOut) * cutawayOpacity;
    slot.id = b.id;
    slot.survivorName = b.survivorName;
    slot.text = b.text;
    slot.screenX = (banterProjVec.x * 0.5 + 0.5) * vw;
    slot.screenY = (-banterProjVec.y * 0.5 + 0.5) * vh;
    slot.opacity = alpha;
    slot.visible = alpha > 0.02;
  }
  hud.updateBanterBubbles(banterRenderPool);

  renderer.render(scene, camera);

  if (pendingHighlightCapture) {
    const job = pendingHighlightCapture;
    pendingHighlightCapture = null;
    captureHighlightFromCanvas(job.kind, job.label, state, job.playSfx);
  }
}

let lastNow = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
  lastNow = now;

  frameCount++;
  fpsAccum += dt;
  if (fpsAccum >= 0.5) {
    currentFps = Math.round(frameCount / fpsAccum);
    frameCount = 0;
    fpsAccum = 0;
  }

  renderOneStep(dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// Deterministic QA & inspection handle
declare global {
  interface Window {
    __frostfall3d?: {
      getState: () => GameStateSnapshot;
      getCutawayAlpha: () => number;
      getPerfStats: () => {
        fps: number;
        drawCalls: number;
        triangles: number;
        geometries: number;
        textures: number;
        pixelRatio: number;
      };
      start: (mode?: DifficultyMode) => void;
      restart: (mode?: DifficultyMode) => void;
      selectMode: (mode: DifficultyMode) => GameStateSnapshot;
      startMode: (mode: DifficultyMode) => GameStateSnapshot;
      continueEndless: () => GameStateSnapshot;
      calibrateRadarStation: () => GameStateSnapshot;
      focusLandmark: (id: 'overpass_nw' | 'metro_se' | 'radar_north') => GameStateSnapshot;
      setOpeningDiveProgress: (t: number) => {
        active: boolean;
        progress: number;
        cameraPos: number[];
        cameraLook: number[];
      };
      skipOpeningDive: () => void;
      openShareCard: (layout?: ShareCardLayout) => boolean;
      closeShareCard: () => void;
      isShareCardOpen: () => boolean;
      stepFrames: (frames: number, input?: Partial<MoveInput>) => GameStateSnapshot;
      setPlayerPos: (x: number, z: number) => GameStateSnapshot;
      triggerAction: (req: PlayerActionRequest) => boolean;
      advanceHours: (h: number) => GameStateSnapshot;
      forceAirdrop: () => GameStateSnapshot;
      forceDamageWindow: () => GameStateSnapshot;
      forceDistress: (index?: number) => GameStateSnapshot;
      forceRescueSurvivor: (index?: number) => GameStateSnapshot;
      buildAllBraziers: () => GameStateSnapshot;
      upgradeAllLv4: () => GameStateSnapshot;
      setSurvivorJob: (survivorId: string, job: SurvivorJob) => GameStateSnapshot;
      forceWolves: () => GameStateSnapshot;
      forceIcequake: () => GameStateSnapshot;
      buildSled: () => GameStateSnapshot;
      launchFlare: () => GameStateSnapshot;
      triggerVictoryBoarding: () => GameStateSnapshot;
      forceVictory: () => GameStateSnapshot;
      forceDefeat: (reason?: DefeatReason) => GameStateSnapshot;
      getAudioDebug: () => AudioDebugInfo;
      toggleMute: () => boolean;
      setAudioVolume: (v: number) => void;
      getTouchTargetsAudit: () => Array<{
        selector: string;
        width: number;
        height: number;
        visible: boolean;
      }>;
      setCameraYawZoom: (yaw: number, zoom: number) => void;
      spawnTestPopup: (text: string, x: number, z: number, tone?: WorldPopupTone) => void;
      // v6.0 deterministic QA hooks
      triggerLightning: (strength?: number) => {
        flash: number;
        strikesCount: number;
        pendingThunder: boolean;
      };
      getLightningDebug: () => {
        flash: number;
        strikesCount: number;
        pendingThunder: boolean;
      };
      forceRandomEvent: (id: RandomEventId) => GameStateSnapshot;
      resolveRandomEvent: (optionId: string) => boolean;
      getAchievements: () => Array<AchievementDef & { unlocked: boolean }>;
      unlockAchievement: (id: AchievementId) => AchievementDef | null;
      openAchievements: () => void;
      closeAchievements: () => void;
      openSettings: (open?: boolean) => void;
      setRenderQuality: (quality: RenderQualityMode) => RenderQualityMode;
      setCompassVisible: (visible: boolean) => boolean;
      isCompassVisible: () => boolean;
      enterPhotoMode: () => PhotoModeState;
      exitPhotoMode: () => PhotoModeState;
      setPhotoFilter: (filter: PhotoFilterId) => PhotoModeState;
      setPhotoWatermark: (enabled: boolean) => PhotoModeState;
      orbitPhotoCamera: (yawDelta: number, pitchDelta: number, radius?: number) => void;
      capturePhotoForQA: () => PhotoCaptureResult;
      // v7.0 deterministic QA hooks
      adoptSledDog: () => GameStateSnapshot;
      getSurvivalLog: () => SurvivalLogEntry[];
      openLogModal: (open?: boolean) => boolean;
      closeLogModal: () => void;
      // v8.0 deterministic QA hooks
      petSledDog: (force?: boolean) => GameStateSnapshot;
      revealBuriedCache: (cacheId?: string) => BuriedCacheState | null;
      digNearestCache: (force?: boolean) => GameStateSnapshot;
      togglePause: (force?: boolean) => boolean;
      dismissOnboarding: () => GameStateSnapshot;
      setShareCardLayout: (layout: ShareCardLayout) => ShareCardLayout;
      getShareCardLayout: () => ShareCardLayout;
      getAuroraDebug: () => { strength: number; phase: number };
      // v9.0 deterministic QA hooks
      saveCheckpointNow: () => CheckpointMeta | null;
      getCheckpointMeta: () => CheckpointMeta | null;
      resumeCheckpoint: () => boolean;
      clearCheckpoint: () => void;
      triggerBanter: (
        survivorId?: string,
        text?: string,
        trigger?: SurvivorBanterTrigger
      ) => SurvivorBanterItem | null;
      getRoofMeltDebug: () => RoofMeltDebugInfo;
      // v10.0 deterministic QA hooks
      toggleThermalVision: (force?: boolean) => boolean;
      getThermalDebug: () => ThermalVisionDebugInfo;
      setMutators: (ids: MutatorId[]) => MutatorId[];
      toggleMutator: (id: MutatorId) => MutatorId[];
      getMutators: () => MutatorId[];
      captureHighlightNow: (label?: string) => HighlightSnapshot | null;
      getHighlights: () => HighlightSnapshot[];
      // v11.0 deterministic QA hooks
      openPolaroidGallery: (initialIndex?: number) => boolean;
      closePolaroidGallery: () => void;
      isPolaroidGalleryOpen: () => boolean;
      exportPolaroidAt: (idx: number) => Promise<PolaroidExportResult | null>;
      setReducedMotion: (on: boolean) => boolean;
      getReducedMotion: () => boolean;
      getCameraShakeDebug: () => {
        reducedMotion: boolean;
        offsetMag: number;
        crackShake: number;
        surgeShake: number;
        quakeShake: number;
      };
      getCompassThermalState: () => CompassThermalDebugState;
      refreshTitleStats: () => void;
      // v12.0 deterministic QA hooks
      getWindVaneDebug: () => WindVaneDebugInfo;
      setPolaroidFilter: (id: PolaroidFilterId) => PolaroidFilterId;
      setPolaroidCaption: (text: string) => string;
      getPolaroidGalleryState: () => PolaroidGalleryState;
      openAchievementsTab: (tab: AchievementWallTab) => void;
      getAchievementsTab: () => AchievementWallTab;
      // v13.0 deterministic QA hooks
      getEaveMeltDebug: () => EaveMeltDebugInfo;
      exportPolaroidContactSheet: (share?: boolean) => Promise<PolaroidContactSheetResult>;
      // v14.0 deterministic QA hooks
      getAuroraReflectionDebug: () => AuroraReflectionDebugInfo;
      exportPolaroidAvatarMedal: (triggerDownload?: boolean) => Promise<PolaroidAvatarMedalResult | null>;
      // v15.0 deterministic QA hooks
      getFootprintBreathDebug: () => FootprintBreathDebugInfo;
      setPolaroidFrameStyle: (style: PolaroidFrameStyleId) => PolaroidGalleryState;
      exportPolaroidStoryPoster: (triggerDownload?: boolean) => Promise<PolaroidStoryPosterResult | null>;
      setDailyCalendarRange: (range: DailyCalendarRange) => DailyCalendarRange;
      getDailyCalendarRange: () => DailyCalendarRange;
    };
  }
}

window.__frostfall3d = {
  getState: () => sim.getState(),
  getCutawayAlpha: () => Number(bunker.getCutawayAlpha().toFixed(3)),
  getPerfStats: () => ({
    fps: currentFps,
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
    pixelRatio: renderer.getPixelRatio(),
  }),
  start: (mode?: DifficultyMode) => {
    if (photoMode.getState().active) exitPhotoMode();
    pendingClickTarget = null;
    clearSavedCheckpoint();
    resetCameraTransientState();
    resetThermalVision();
    clearHighlightSnapshots();
    world.reset();
    bunker.reset();
    characters.reset();
    weather.reset();
    hud.clearWorldOverlays();
    hud.openLogModal(false);
    if (mode) {
      hud.setSelectedDifficulty(mode);
    }
    sim.start(mode);
    hud.setSelectedMutators(sim.getSelectedMutators());
    prevMode = 'playing';
    triggerOpeningDive(sim.getState());
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
  },
  restart: (mode?: DifficultyMode) => {
    if (photoMode.getState().active) exitPhotoMode();
    pendingClickTarget = null;
    clearSavedCheckpoint();
    resetCameraTransientState();
    resetThermalVision();
    clearHighlightSnapshots();
    world.reset();
    bunker.reset();
    characters.reset();
    weather.reset();
    hud.clearWorldOverlays();
    hud.openLogModal(false);
    if (mode) {
      hud.setSelectedDifficulty(mode);
    }
    sim.reset(true, mode);
    hud.setSelectedMutators(sim.getSelectedMutators());
    prevMode = 'playing';
    cancelOpeningDive();
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
  },
  selectMode: (mode: DifficultyMode) => {
    hud.setSelectedDifficulty(mode);
    sim.setDifficulty(mode);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  startMode: (mode: DifficultyMode) => {
    pendingClickTarget = null;
    resetCameraTransientState();
    resetThermalVision();
    clearHighlightSnapshots();
    hud.clearWorldOverlays();
    hud.setSelectedDifficulty(mode);
    sim.start(mode);
    hud.setSelectedMutators(sim.getSelectedMutators());
    prevMode = 'playing';
    cancelOpeningDive();
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  continueEndless: () => {
    pendingClickTarget = null;
    cancelOpeningDive();
    const st = sim.continueEndless();
    prevMode = st.mode;
    for (let i = 0; i < 6; i++) {
      renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    }
    return sim.getState();
  },
  calibrateRadarStation: () => {
    cancelOpeningDive();
    sim.calibrateRadarStation();
    for (let i = 0; i < 8; i++) {
      renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    }
    return sim.getState();
  },
  focusLandmark: (id: 'overpass_nw' | 'metro_se' | 'radar_north') => {
    cancelOpeningDive();
    sim.focusLandmark(id);
    if (id === OVERPASS_SPEC.id) {
      userYaw = 0.24;
      userZoom = 1.06;
    } else if (id === METRO_SHELTER_SPEC.id) {
      userYaw = -0.26;
      userZoom = 1.02;
    } else if (id === RADAR_STATION_SPEC.id) {
      userYaw = 0.08;
      userZoom = 1.32;
    }
    for (let i = 0; i < 18; i++) {
      renderOneStep(1 / 30, { moveX: 0, moveZ: 0 });
    }
    return sim.getState();
  },
  setOpeningDiveProgress: (t: number) => {
    const clamped = Math.max(0, Math.min(1, t));
    const st = sim.getState();
    openingDiveActive = clamped < 1;
    openingDiveElapsed = clamped * OPENING_DIVE_DURATION;
    const isPortrait = window.innerHeight > window.innerWidth;
    const divePose = computeOpeningDivePose(clamped, st, isPortrait);
    camPosCurrent.copy(divePose.pos);
    camLookCurrent.copy(divePose.look);
    currentFov = divePose.fov;
    camera.fov = currentFov;
    appliedFov = currentFov;
    camera.updateProjectionMatrix();
    world.update(st, 1 / 60, reducedMotion);
    bunker.update(st, 1 / 60, reducedMotion);
    const diveCutaway = bunker.getCutawayAlpha();
    characters.update(st, 1 / 60, diveCutaway, reducedMotion);
    camera.position.copy(camPosCurrent);
    camera.lookAt(camLookCurrent);
    camera.updateMatrixWorld();
    weather.update(
      st,
      camera.position,
      1 / 60,
      reducedMotion,
      diveCutaway,
      world.getLitBrazierHeatSources(st)
    );
    hud.update(st, sim.getActionHints());
    hud.updateWorldOverlays(st, camera, 1 / 60);
    renderer.render(scene, camera);
    return {
      active: openingDiveActive,
      progress: Number(clamped.toFixed(3)),
      cameraPos: [
        Number(camera.position.x.toFixed(2)),
        Number(camera.position.y.toFixed(2)),
        Number(camera.position.z.toFixed(2)),
      ],
      cameraLook: [
        Number(camLookCurrent.x.toFixed(2)),
        Number(camLookCurrent.y.toFixed(2)),
        Number(camLookCurrent.z.toFixed(2)),
      ],
    };
  },
  skipOpeningDive: () => {
    cancelOpeningDive();
    for (let i = 0; i < 12; i++) {
      renderOneStep(1 / 30, { moveX: 0, moveZ: 0 });
    }
  },
  openShareCard: (layout?: ShareCardLayout) =>
    hud.openShareCard(sim.getState(), layout, [...highlightSnapshots]),
  closeShareCard: () => hud.closeShareCard(),
  isShareCardOpen: () => hud.isShareCardOpen(),
  stepFrames: (frames: number, input?: Partial<MoveInput>) => {
    const move: MoveInput = {
      moveX: input?.moveX ?? 0,
      moveZ: input?.moveZ ?? 0,
      clickTarget: input?.clickTarget ?? null,
    };
    const count = Math.max(1, Math.min(600, Math.round(frames)));
    for (let i = 0; i < count; i++) {
      renderOneStep(1 / 60, i === 0 ? move : { moveX: move.moveX, moveZ: move.moveZ });
    }
    return sim.getState();
  },
  setPlayerPos: (x: number, z: number) => {
    cancelOpeningDive();
    sim.setPlayerPos(x, z);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  triggerAction: (req: PlayerActionRequest) => {
    const ok = sim.performAction(req);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return ok;
  },
  advanceHours: (h: number) => {
    sim.advanceHours(h);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  forceAirdrop: () => {
    sim.forceAirdrop();
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  forceDamageWindow: () => {
    sim.forceDamageWindow();
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  forceDistress: (index = 0) => {
    sim.forceDistress(index);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  forceRescueSurvivor: (index = 0) => {
    sim.forceRescueSurvivor(index);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  buildAllBraziers: () => {
    sim.buildAllBraziers();
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  upgradeAllLv4: () => {
    sim.upgradeAllLv4();
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  setSurvivorJob: (survivorId: string, job: SurvivorJob) => {
    sim.setSurvivorJob(survivorId, job);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  forceWolves: () => {
    sim.forceWolves();
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  forceIcequake: () => {
    sim.forceIcequake();
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  buildSled: () => {
    sim.buildSled();
    for (let i = 0; i < 6; i++) {
      renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    }
    return sim.getState();
  },
  launchFlare: () => {
    sim.launchFlare();
    for (let i = 0; i < 12; i++) {
      renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    }
    return sim.getState();
  },
  triggerVictoryBoarding: () => {
    sim.triggerVictoryBoarding();
    for (let i = 0; i < 36; i++) {
      renderOneStep(1 / 30, { moveX: 0, moveZ: 0 });
    }
    return sim.getState();
  },
  forceVictory: () => {
    sim.forceVictory();
    for (let i = 0; i < 45; i++) {
      renderOneStep(1 / 30, { moveX: 0, moveZ: 0 });
    }
    return sim.getState();
  },
  forceDefeat: (reason?: DefeatReason) => {
    sim.forceDefeat(reason ?? 'player_frozen');
    for (let i = 0; i < 15; i++) {
      renderOneStep(1 / 30, { moveX: 0, moveZ: 0 });
    }
    return sim.getState();
  },
  getAudioDebug: () => sound.getDebugInfo(),
  toggleMute: () => {
    sound.unlock();
    const enabled = sound.toggleMute();
    hud.setMuted(!enabled);
    return enabled;
  },
  setAudioVolume: (v: number) => {
    sound.unlock();
    sound.setVolume(v);
  },
  getTouchTargetsAudit: () => {
    const nodes = Array.from(
      hudRoot.querySelectorAll<HTMLElement>('button, .surv-chip')
    );
    return nodes.map((el) => {
      const r = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      const visible =
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        r.width > 0 &&
        r.height > 0;
      const selector = el.id
        ? `#${el.id}`
        : el.dataset.upgrade
          ? `[data-upgrade="${el.dataset.upgrade}"]`
          : el.dataset.jobBtn
            ? `[data-job-btn="${el.dataset.jobBtn}"]`
            : el.dataset.survivorId
              ? `.surv-chip[data-survivor-id="${el.dataset.survivorId}"]`
              : el.dataset.choiceId
                ? `[data-choice-id="${el.dataset.choiceId}"]`
                : el.className || el.tagName.toLowerCase();
      return {
        selector,
        width: Math.round(r.width),
        height: Math.round(r.height),
        visible,
      };
    });
  },
  setCameraYawZoom: (yaw: number, zoom: number) => {
    userYaw = yaw;
    userZoom = zoom;
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
  },
  spawnTestPopup: (text: string, x: number, z: number, tone?: WorldPopupTone) => {
    hud.spawnWorldPopup({ text, x, y: 1.85, z, tone: tone ?? 'warm' });
    hud.updateWorldOverlays(sim.getState(), camera, 1 / 60);
  },
  triggerLightning: (strength = 1.0) => {
    weather.triggerLightning(strength);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    renderOneStep(0.05, { moveX: 0, moveZ: 0 });
    return weather.getLightningDebug();
  },
  getLightningDebug: () => weather.getLightningDebug(),
  forceRandomEvent: (id: RandomEventId) => {
    sim.forceRandomEvent(id);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  resolveRandomEvent: (optionId: string) => {
    const ok = sim.performAction({ type: 'resolve_random_event', targetId: optionId });
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return ok;
  },
  getAchievements: () => achievements.getAllWithStatus(),
  unlockAchievement: (id: AchievementId) => {
    const def = achievements.unlockForQA(id, true);
    if (def) {
      sim.recordAchievementLog(def.title, def.icon);
      hud.refreshAchievements();
      hud.showAchievementUnlock(def);
      sound.playEvent({ type: 'achievement_unlock' }, sim.getState());
    }
    return def;
  },
  openAchievements: () => {
    hud.openAchievementModal();
  },
  closeAchievements: () => {
    hud.closeAchievementModal();
  },
  openSettings: (open = true) => {
    hud.openSettingsDrawer(open);
    hud.syncSettings(getHudSettings());
  },
  setRenderQuality: (quality: RenderQualityMode) => {
    renderQuality = quality;
    applyRenderQuality();
    hud.syncSettings(getHudSettings());
    return renderQuality;
  },
  setCompassVisible: (visible: boolean) => {
    compassVisible = visible;
    hud.setCompassVisible(visible);
    hud.syncSettings(getHudSettings());
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return hud.isCompassVisible();
  },
  isCompassVisible: () => hud.isCompassVisible(),
  enterPhotoMode: () => {
    const res = enterPhotoMode();
    renderOneStep(1 / 60);
    return res;
  },
  exitPhotoMode: () => {
    const res = exitPhotoMode();
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return res;
  },
  setPhotoFilter: (filter: PhotoFilterId) => {
    photoMode.setFilter(filter);
    photoMode.applyPreviewToCanvas(canvas);
    hud.setPhotoMode(photoMode.getState());
    renderOneStep(1 / 60);
    return photoMode.getState();
  },
  setPhotoWatermark: (enabled: boolean) => {
    photoMode.setWatermark(enabled);
    hud.setPhotoMode(photoMode.getState());
    return photoMode.getState();
  },
  orbitPhotoCamera: (yawDelta: number, pitchDelta: number, radius?: number) => {
    photoOrbitYaw += yawDelta;
    photoOrbitPitch = THREE.MathUtils.clamp(photoOrbitPitch + pitchDelta, 0.16, 1.28);
    if (typeof radius === 'number' && Number.isFinite(radius)) {
      photoOrbitRadius = THREE.MathUtils.clamp(radius, 6.0, 34.0);
    }
    renderOneStep(1 / 60);
  },
  capturePhotoForQA: () => {
    return photoMode.captureCompositePng(
      canvas,
      () => {
        renderer.render(scene, camera);
      },
      sim.getState()
    );
  },
  adoptSledDog: () => {
    sim.adoptSledDog();
    for (let i = 0; i < 6; i++) {
      renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    }
    return sim.getState();
  },
  getSurvivalLog: () => sim.getSurvivalLog(),
  openLogModal: (open = true) => {
    hud.openLogModal(open);
    return hud.isLogModalOpen();
  },
  closeLogModal: () => {
    hud.openLogModal(false);
  },
  petSledDog: (force = true) => {
    sim.petSledDog(force);
    for (let i = 0; i < 8; i++) {
      renderOneStep(1 / 30, { moveX: 0, moveZ: 0 });
    }
    return sim.getState();
  },
  revealBuriedCache: (cacheId?: string) => {
    const cache = sim.revealBuriedCache(cacheId);
    for (let i = 0; i < 10; i++) {
      renderOneStep(1 / 30, { moveX: 0, moveZ: 0 });
    }
    return cache;
  },
  digNearestCache: (force = true) => {
    sim.digNearestCache(force);
    for (let i = 0; i < 8; i++) {
      renderOneStep(1 / 30, { moveX: 0, moveZ: 0 });
    }
    return sim.getState();
  },
  togglePause: (force?: boolean) => {
    hud.openSettingsDrawer(false);
    const paused = sim.togglePause(force);
    if (paused) {
      persistCheckpoint(false);
    }
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return paused;
  },
  dismissOnboarding: () => {
    sim.dismissOnboarding();
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return sim.getState();
  },
  setShareCardLayout: (layout: ShareCardLayout) => {
    hud.setShareCardLayout(layout);
    return hud.getShareCardLayout();
  },
  getShareCardLayout: () => hud.getShareCardLayout(),
  getAuroraDebug: () => world.getAuroraDebug(),
  saveCheckpointNow: () => {
    const meta = persistCheckpoint(true);
    if (meta && sim.getState().paused) {
      hud.showPauseSaveHint(meta);
    }
    return meta;
  },
  getCheckpointMeta: () => getCheckpointMeta(),
  resumeCheckpoint: () => resumeFromCheckpoint(),
  clearCheckpoint: () => {
    clearSavedCheckpoint();
  },
  triggerBanter: (
    survivorId?: string,
    text?: string,
    trigger: SurvivorBanterTrigger = 'ambient'
  ) => {
    const item = sim.triggerBanter(survivorId, text, trigger);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    renderOneStep(0.28, { moveX: 0, moveZ: 0 });
    return item;
  },
  getRoofMeltDebug: () => bunker.getRoofMeltDebug(),
  toggleThermalVision: (force?: boolean) => {
    const next = typeof force === 'boolean' ? force : !thermalVisionEnabled;
    const enabled = setThermalVisionState(next, true);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return enabled;
  },
  getThermalDebug: () => getThermalDebug(),
  setMutators: (ids: MutatorId[]) => {
    const next = sim.setSelectedMutators(ids);
    hud.setSelectedMutators(next);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return next;
  },
  toggleMutator: (id: MutatorId) => {
    const next = sim.toggleMutator(id);
    hud.setSelectedMutators(next);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return next;
  },
  getMutators: () => sim.getSelectedMutators(),
  captureHighlightNow: (label?: string) => {
    renderer.render(scene, camera);
    return captureHighlightFromCanvas(
      'manual',
      label?.trim() || '极寒高光时刻',
      sim.getState(),
      true
    );
  },
  getHighlights: () => highlightSnapshots.map((s) => ({ ...s })),
  openPolaroidGallery: (initialIndex?: number) => {
    hud.openSettingsDrawer(false);
    polaroidGallery.open(initialIndex);
    return polaroidGallery.isOpen();
  },
  closePolaroidGallery: () => {
    polaroidGallery.close();
  },
  isPolaroidGalleryOpen: () => polaroidGallery.isOpen(),
  exportPolaroidAt: (idx: number) => polaroidGallery.exportPolaroidAt(idx),
  setReducedMotion: (on: boolean) => {
    const res = setReducedMotionState(on);
    renderOneStep(1 / 60, { moveX: 0, moveZ: 0 });
    return res;
  },
  getReducedMotion: () => reducedMotion,
  getCameraShakeDebug: () => ({
    reducedMotion,
    offsetMag: Number(camShakeOffset.length().toFixed(4)),
    crackShake: Number(crackShake.toFixed(4)),
    surgeShake: Number(surgeShake.toFixed(4)),
    quakeShake: Number(quakeShake.toFixed(4)),
  }),
  getCompassThermalState: () => hud.getCompassThermalState(),
  refreshTitleStats: () => {
    hud.refreshTitleStats();
  },
  getWindVaneDebug: () => world.getWindVaneDebug(),
  setPolaroidFilter: (id: PolaroidFilterId) => polaroidGallery.setFilter(id),
  setPolaroidCaption: (text: string) => polaroidGallery.setCaption(text),
  getPolaroidGalleryState: () => polaroidGallery.getState(),
  openAchievementsTab: (tab: AchievementWallTab) => {
    hud.openAchievementsTab(tab);
  },
  getAchievementsTab: () => hud.getAchievementsTab(),
  getEaveMeltDebug: () => world.getEaveMeltDebug(),
  exportPolaroidContactSheet: (share = false) =>
    polaroidGallery.exportContactSheet({ share }),
  getAuroraReflectionDebug: () => world.getAuroraReflectionDebug(),
  exportPolaroidAvatarMedal: (triggerDownload = false) =>
    polaroidGallery.exportAvatarMedal(triggerDownload),
  getFootprintBreathDebug: (): FootprintBreathDebugInfo => {
    const fp = world.getWarmFootprintDebug();
    const br = characters.getBreathDebug();
    return {
      warmFootprintCount: fp.warmFootprintCount,
      coldFootprintCount: fp.coldFootprintCount,
      activeBreathPuffs: br.activeBreathPuffs,
      huskyBreathActive: br.huskyBreathActive,
      survivorBreathActive: br.survivorBreathActive,
      heroWarmCarryRemainingSec: fp.heroWarmCarryRemainingSec,
      extraDrawCalls: 0,
      reducedMotionDamped: br.reducedMotionDamped,
    };
  },
  setPolaroidFrameStyle: (style: PolaroidFrameStyleId) => polaroidGallery.setFrameStyle(style),
  exportPolaroidStoryPoster: (triggerDownload = false) =>
    polaroidGallery.exportStoryPoster(triggerDownload),
  setDailyCalendarRange: (range: DailyCalendarRange) => hud.setDailyCalendarRange(range),
  getDailyCalendarRange: () => hud.getDailyCalendarRange(),
};

// Safe PWA Service Worker registration (Network-First HTML + Cache-First hashed /assets/*)
if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  (window.location.protocol === 'https:' || window.location.protocol === 'http:')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Silently ignore in restricted/private WebViews
    });
  });
}
