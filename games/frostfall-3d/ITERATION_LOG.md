# 《极寒72小时 3D》(Frostfall: Last Shelter 3D) — Iteration Log

> **Project Root**: `/Users/bytedance/works/game-frostfall-3d`
> **Live Service**: `http://127.0.0.1:5187` | LAN: `http://192.168.1.9:5187`
> **Stack**: Three.js (`0.175`) + TypeScript (`5.8`) + Vite (`6.4`) + Zero-Asset Web Audio API + Playwright WebGL QA
> **Stats Persistence**: `localStorage['garden_games_stats_v1']['frostfall-3d']` (`bestHours`, `bestScore`, `victories`, `plays`, `bestSurvivorsAlive`, `updatedAt`)

---

## Sprint 1 — v1.0 Flagship 3D Foundation (2026-12-14)

### 1. Modular Architecture (Built via 4 Parallel Specialist Subagents)
Strict separation of concerns so v2.0–v5.0 sprints can iterate any layer independently without spaghetti coupling:

| Module | Owner | Responsibility |
|---|---|---|
| `src/types.ts` | Director | Single source of truth for state snapshots, events, facility tiers, interactables, and stats |
| `src/config.ts` | Director | 72h clock, Day 1 (`-25°C`) → Day 2 (`-55°C`) → Day 3 (`-85°C`) temp curve, bunker bounds, landmarks, Lv1–Lv3 upgrade specs |
| `src/storage.ts` | Director | Shared `garden_games_stats_v1['frostfall-3d']` persistence compatible with the 5180 Garden Games Hub |
| `src/engine/world3d.ts` | Subagent A | Open 96×96 blizzard ruins district, `InstancedMesh` skyline/pines/boulders/barriers, GLSL dynamic warm-orange melt ring & thawed cobblestone disc (`meltRadius`), 5+ landmark zones (Supermarket, Coal Pits, Timber Yard, Pharmacy, Parachute Military Airdrop), snow footprints pool, flying 3D resource pickup cubes & chop chips |
| `src/engine/weather3d.ts` | Subagent A | Dynamic 72h arctic sky dome shader + polar aurora, Day 1→3 storm lighting & `FogExp2`, 2,800 soft snow particles + 360 wind-slanted streak instances + ground spindrift + chimney smoke puffs |
| `src/engine/bunker3d.ts` | Subagent B | Smooth automatic cutaway 3D bunker (snow gable roof + front wall fade/lift cleanly on entry or toggle), Lv1→Lv3 physical upgrades for Furnace (potbelly → cast-iron → twin-pipe steam boiler), Walls (timber → steel I-beams → riveted fortress armor), and Beds (mats → camp cots → insulated bunks), breakable icy windows with cold mist & nailed repair planks, live 28-prop 3D stockpile mountain, and 72:00 3D Rescue Helicopter + volumetric searchlight cone |
| `src/engine/characters3d.ts` | Subagent B | Articulated 3D safety-orange parka hero with live stacked backpack cargo cubes, swinging axe/hammer, cold breath puffs, and 2 articulated 3D indoor survivors (`老陈`, `小林`) with mood animations (`warming`, `shivering`, `coughing`, `happy`, `sleeping`, `down`) & overhead 3D status icons |
| `src/game/simulation.ts` | Subagent C | Full 72h survival loop, WASD/joystick/click-to-move with bunker wall & open doorway collision, auto-scavenging & auto-deposit, thermal & frostbite model, periodic blizzard surges & window cracking, real victory/defeat states, deterministic `window.__frostfall3d` QA hooks |
| `src/game/audio.ts` | Subagent C | 100% Web Audio API procedural synthesis: indoor muffled wind + warm hearth crackle vs outdoor howling blizzard crossfade, snow footsteps, axe chops, coal roar, wooden hammer `咚咚咚`, glass shatter, upgrades, and rescue helicopter rotor thrum |
| `src/ui/hud.ts` | Subagent C | Unobstructed 85%+ 3D viewport glassmorphic HUD, touch/mouse virtual joystick, frost vignette overlay, compact survivor chips, context action dock + upgrade popover, translucent Title / Victory / Defeat overlays |
| `src/main.ts` | Director | Three.js renderer (`ACESFilmicToneMapping`, `PCFSoftShadowMap`), portrait/desktop adaptive follow & cutaway camera, 3D raycast click interaction, game loop & `window.__frostfall3d` |
| `scripts/qa.mjs` | Subagent D | Automated headless Chrome WebGL2 QA across `390×844` mobile portrait & `1280×800` desktop, capturing 10 keyframes & asserting 0 console/page errors, layout integrity, cutaway, upgrades, victory/defeat & `localStorage` |

---

### 2. v1.0 Visual Polish Pass & QA Baseline

**Build**: `tsc --noEmit && vite build` — **0 errors**, production bundle `dist/assets/index-BbiuoALf.js` (`703.32 kB`, `187.68 kB` gzipped), built in `767ms`.

**Visual Issues Caught & Fixed During Sprint 1 Screenshot Review**:
1. **Mobile portrait cutaway framing**: Widened portrait vertical FOV (`44° → 54°`) and indoor cutaway camera scale (`1.56×`) so both west/east side windows, both survivors, and the outer heat ring fit comfortably inside `390×844` without horizontal cropping.
2. **Snowbank clipping the glowing heat melt ring**: Extended flat terrain radius (`r <= 12.2`, smoothstep `12.2..15.6`) so the maximum furnace melt circle stays 100% smooth and circular.
3. **Vertical rotating harvest accent ring**: Fixed axis rotation from `rotation.z` to `rotation.y` (since `RingGeometry` already had `rotateX(-Math.PI/2)` baked in), keeping all node accent rings flat on the snow.
4. **Exterior doorway & window warmth**: Boosted exterior doorway firelight spill and added furnace-driven warm amber emissive glow to intact bunker window glass.
5. **Rescue helicopter silhouette**: Adjusted hover yaw to a dramatic 3/4 angle (`~58°`) so fuselage, tail boom, tail rotor, nav lights, and volumetric searchlight cone all read cleanly on victory.
6. **Joystick hint clipping**: Moved `.joystick-hint` cleanly inside the joystick rim (`bottom: 5px`).

**Verified Playwright WebGL2 Baseline (`node scripts/qa.mjs`, Chrome Metal/WebGL2, 0 console/page errors)**:

| Viewport & Scene | Canvas Size | Avg Lum | Non-Black | Draw Calls | Triangles | FPS |
|---|---|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 780×1688 | 75.7 | 100.0% | 368 | 33,156 | 48 |
| Mobile `02-mobile-outdoor-scavenge` | 780×1688 | 76.7 | 100.0% | 290 | 26,992 | 50 |
| Mobile `03-mobile-indoor-cutaway` | 780×1688 | 74.4 | 100.0% | 318 | 31,142 | 28 |
| Mobile `04-mobile-stoke-upgrade` | 780×1688 | 92.2 | 100.0% | 389 | 33,292 | 33 |
| Mobile `05-mobile-day3-blizzard` | 780×1688 | 81.6 | 100.0% | 447 | 35,856 | 33 |
| Mobile `06-mobile-victory-heli` | 780×1688 | 78.6 | 100.0% | 454 | 36,334 | 52 |
| Mobile `07-mobile-defeat-frozen` | 780×1688 | 84.3 | 98.8% | 327 | 29,868 | 48 |
| Desktop `08-desktop-outdoor` | 1280×800 | 81.5 | 100.0% | 494 | 34,364 | 34 |
| Desktop `09-desktop-indoor-cutaway` | 1280×800 | 69.6 | 98.9% | 354 | 30,478 | 21 |
| Desktop `10-desktop-victory` | 1280×800 | 66.1 | 100.0% | 486 | 37,758 | 48 |

- **Known v1.0 Polish Opportunities Carried Into v2.0**:
  - `renderer.info.memory.geometries` climbed slightly across resets (`320 → 472`) from dynamic allocations — **RESOLVED in v2.0** (`102 → 102 → 102`, `delta = 0`).
  - Draw calls sat around `290–494` — **RESOLVED in v2.0** (`97–147` active gameplay, `-65%` to `-73%` reduction).
  - Day 3 (`-85°C`) blizzard drama & eave icicles — **DELIVERED in v2.0**.

---

## Sprint 2 — v2.0: Visual Cinematics, Performance Pooling & Day 3 Whiteout Drama (2026-12-14)

### 1. Delivered v2.0 Features by Module

| Module | Owner | Sprint 2 v2.0 Upgrades |
|---|---|---|
| `src/engine/world3d.ts` | Subagent A + D | Upgraded ground GLSL melt-ring shader (wet cobblestone reflection, glowing warm-orange transition rim, slush band, jittered sub-cell crystalline snow glints), soft-feathered outer cracked asphalt patches, concave boot-sole footprint pool + warm exit steam puffs, global static prop `InstancedMesh` batching (skyline, pines, boulders, barriers, landmarks, flying pickups & chop chips) |
| `src/engine/weather3d.ts` | Subagent A + D | Day 3 (`-85°C` to `-93°C`) extreme whiteout atmosphere: diagonal volumetric wind-snow light beams (`14`-sheet `InstancedMesh` GLSL shader), low-altitude spindrift snow stream ribbons (`18`-sheet `InstancedMesh`), chimney smoke pooled into `1 InstancedMesh`, near-lens & indoor-shelter streak rejection so cutaway view stays crisp |
| `src/engine/bunker3d.ts` | Subagent B + D | Additive GLSL volumetric furnace glow halo, Frostpunk-style **3D hearth-floor circular boiler fuel/temperature gauge collar** (12 industrial ticks, cyan→amber→fiery-orange color ramp, critical freezing pulse & stoke flare flash), dendritic GLSL window frost creep shader with shatter holes, dynamic temperature-driven eave icicle `InstancedMesh`, and 100% pooled ember/burst/puff/pulse-ring VFX (`0` runtime geometry allocations) |
| `src/engine/characters3d.ts` | Subagent B + D | Batched character box parts (`InstancedMesh`) + pooled billboard breath puffs & sparkle bursts (`0` runtime allocations), cutaway-aware overhead survivor status badges (`fade/hide` when roof is closed outdoors) |
| `src/ui/hud.ts` + `src/main.ts` | Subagent C + D | Pooled 3D world-projected floating popups (`+2 🪵`, `+18°C 🔥`, `Lv.2 升级! ✨`, `窗已修补 🔨`), pooled off-screen/distant edge directional arrows (`🪂 空投`, `❄️ 破窗抢修`) with mid-left HUD and top-center toast collision avoidance, damped sinusoidal cinema camera micro-shake (window crack / surge / stoke / outdoor wind-buffet) & FOV breathing |
| `scripts/qa.mjs` | Subagent D | Upgraded to 11 keyframes (`01`–`10` + `09b-desktop-day3-blizzard.png`), WebGL/shader `console.warn` trapping, DOM assertions on `.world-popup[data-active="1"]` and `.edge-arrow[data-visible="1"]`, strict `< 180` draw-call gate, and automated **3-cycle consecutive `restart()` geometry leak audit** |

---

### 2. Visual Review Findings & Root-Cause Fixes Applied During Sprint 2

Frame-by-frame inspection of all 11 Playwright WebGL2 screenshots caught and resolved 6 visual defects prior to sign-off:
1. **Blocky square snow sparkle tiles (`src/engine/world3d.ts`)**: `floor(vGroundWorldPos.xz * 5.2)` lit entire `0.19m` square cells uniformly. Upgraded to higher-frequency (`9.5×`) jittered sub-cell pinpoint circular diamond crystals (`smoothstep(0.16, 0.02, length(ffSparkFrac - ffSparkCenter))`).
2. **Dark rectangular asphalt patch intersecting the glowing melt ring (`src/engine/world3d.ts`)**: Added a radial soft-feathered alpha mask texture to `roadMesh` and repositioned asphalt patches strictly outside `r > 10.5`, leaving the warm cobblestone doorway and melt perimeter spotless.
3. **Oversized floating boiler ring occluding the stove & chimney (`src/engine/bunker3d.ts`)**: Repositioned the 3D circular boiler gauge into a sleek Frostpunk-style horizontal hearth-floor collar (`y = 0.17–0.19`, scaled smoothly per Lv1→Lv3 furnace tier) around the stone hearth base — 100% legible with zero stove/chimney clipping.
4. **Indoor survivor `🥶` badges poking through the closed snow roof (`src/engine/characters3d.ts`, `src/main.ts`)**: Passed `bunker.getCutawayAlpha()` into `characters.update()` and smoothly faded/hid survivor overhead sprites whenever the bunker roof is closed (`cutawayAlpha < 0.25`).
5. **Snow streaks slashing across indoor cutaway & camera lens (`src/engine/weather3d.ts`)**: Added near-camera lens rejection (`dist² < 22`), shelter-interior volume masking when cutaway is active, and attenuated indoor volumetric beam intensity for crisp cozy hearth readability.
6. **Top-center toast overlapping broken-window edge arrow on Desktop (`src/ui/hud.ts`)**: Added a top-center toast exclusion zone in `updateWorldOverlays` so `❄️ 破窗抢修` arrows cleanly shift outside active toast pills.

---

### 3. Side-by-Side Performance & Quality Benchmark: v1.0 vs v2.0

**Production Build**: `tsc --noEmit && vite build` — **0 errors**, bundle `dist/assets/index-6S06ndyg.js` (`777.76 kB`, `207.65 kB` gzipped), built in `593ms`.
**QA Run**: `node scripts/qa.mjs` (Headless Chrome Metal/WebGL2) — **0 console errors, 0 page errors, 0 WebGL/shader warnings, 11/11 screenshots passed**.

| Viewport & Scene | v1.0 Draw Calls | v2.0 Draw Calls | Δ Calls | v1.0 Tris | v2.0 Tris | v1.0 FPS | v2.0 FPS | v2.0 Geoms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 368 | **113** | `-69%` | 33,156 | 40,138 | 48 | 48 | 61 |
| Mobile `02-mobile-outdoor-scavenge` | 290 | **110** | `-62%` | 26,992 | 41,018 | 50 | 42 | 73 |
| Mobile `03-mobile-indoor-cutaway` | 318 | **97** | `-69%` | 31,142 | 38,290 | 28 | **37** | 74 |
| Mobile `04-mobile-stoke-upgrade` | 389 | **106** | `-73%` | 33,292 | 41,600 | 33 | **41** | 91 |
| Mobile `05-mobile-day3-blizzard` | 447 | **135** | `-70%` | 35,856 | 43,718 | 33 | **36** | 94 |
| Mobile `06-mobile-victory-heli` | 454 | **142** | `-69%` | 36,334 | 43,750 | 52 | 52 | 100 |
| Mobile `07-mobile-defeat-frozen` | 327 | **111** | `-66%` | 29,868 | 40,066 | 48 | **60** | 102 |
| Desktop `08-desktop-outdoor` | 494 | **135** | `-73%` | 34,364 | 42,182 | 34 | **54** | 76 |
| Desktop `09-desktop-indoor-cutaway` | 354 | **108** | `-69%` | 30,478 | 40,386 | 21 | **32** | 92 |
| Desktop `09b-desktop-day3-blizzard` *(new)* | — | **147** | — | — | 44,826 | — | 32 | 93 |
| Desktop `10-desktop-victory` | 486 | **160** | `-67%` | 37,758 | 45,694 | 48 | 48 | 99 |

**3-Cycle Consecutive `restart()` Geometry Leak Audit**:
- **v1.0**: `320 → 472` geometries (upward leak on burst/particle allocations)
- **v2.0**: `102 → 102 → 102` geometries across 3 full scavenge/deposit/stoke/crack/repair/restart cycles (**`delta = 0`**, active cycle draw calls steady at `104`).

---

### 4. Live Server Status & Sprint 3 v3.0 Handoff
- **Live Server**: Detached Node static server on `http://0.0.0.0:5187` (PID `9855`, tracked in `server.pid` & `.serve-5187.pid`), verified serving `dist/assets/index-6S06ndyg.js` & `dist/assets/index-Ci1UGxbF.css`.
- **Ready for Sprint 3 — v3.0**: Solid `< 150` active draw-call headroom and `0`-leak pooled rendering foundation are now ready for Active Survivor Assignments (*Stoke Tender / Carpenter / Scout*), Craftable Outdoor Heat Beacons (multi-source melt shader extension in `world3d.ts`), and Hour-30 Radio SOS moral choice events.

---

## Sprint 3 — v3.0: Deep Survival Systems, AI Survivor Labor & 3D Steampunk Evolution (2026-12-14)

### 1. Delivered v3.0 Features by Module

| Module | Owner | Sprint 3 v3.0 Upgrades |
|---|---|---|
| `src/types.ts` + `src/config.ts` | Director | Expanded shared contracts: Lv4 `FacilityTier` (`1..4`) + `radioTower`, `HeatBrazierState` (4 strategic route slots), `SurvivorJob` (`stoke` / `repair` / `cook` / `patrol` / `rest`), `DistressSurvivorState` (`阿梅`, `老周`), `WolfState` (3-wolf pack), `IcequakeState` (4 fissures + cold front), `RadioChoiceState` & `RadioIntelState` |
| `src/engine/world3d.ts` + `src/engine/weather3d.ts` | Subagent A + Director | **GLSL Multi-Heat-Source Melt Network** (`uniform vec4 uHeatSources[5]` with polynomial smooth-min blending for main bunker + 4 outdoor Heat Braziers, flattened terrain pads around braziers/distress points), pooled **Snowfield Distress Signal Beacons** (orange SOS smoke column, flashing strobe, pulsing ground ring, camp props), **3D Frost Wolves Pack** (3 articulated 11-part `InstancedMesh` wolves with glowing neon-green eyes & pulsing ice-blue→crimson ground telegraph rings), and **3D Icequake Fissures + Cold Front Mist Wall** (4 jagged glowing cyan ground trenches, rim crystal shards, frost steam & sweeping cutaway-aware cold-front curtain — 100% pre-allocated, `0` runtime allocations) |
| `src/engine/bunker3d.ts` + `src/engine/characters3d.ts` | Subagent B + Director | **Lv4 Frostpunk Steampunk Evolution**: Furnace Lv4 (high-pressure twin-tank steam core + continuously rotating brass valve wheel + alternating steam vents), Walls Lv4 (riveted armor wrapped with glowing orange-red radiator heating pipes), Beds Lv4 (thermostatic double-decker bunks with warm lamps & brass medical frames), indoor **Kitchen Soup-Pot Station** with rising steam, **4 Outdoor Steam Heat Braziers** (unbuilt dashed survey stakes → tall iron-cage coal fireposts with leaping flame pool & dynamic lights), **Rooftop 3D Radio Tower** (rear steel lattice mast + rotating radar dish + blinking red aviation beacon + radar pulse ring). **Batched 6-Slot Articulated NPC Pool** (`1 InstancedMesh` for 4 bunker survivors + 2 outdoor distress/escort figures + held 3D shovel/hammer/ladle/lantern): smooth indoor walking + job-specific animations + cutaway-aware overhead job icons (`🔥`/`🔨`/`🍲`/`🧭`/`💤`) |
| `src/game/simulation.ts` + `src/game/audio.ts` + `src/ui/hud.ts` + `src/style.css` + `src/main.ts` | Subagent C + Director | **AI Survivor Division of Labor** (tap HUD badge or 3D NPC to cycle `stoke`/`repair`/`cook`/`patrol`/`rest`, driving real indoor waypoints & automated coal stoking, window repair, soup warmth/hunger relief, and doorway patrol hauls), **Snowfield SOS Escort & Radio Moral Choice** (Hour 22 `阿梅`, Hour 40 `老周` — escort directly into doorway or trade 2 food for coal/meds), **Outdoor Brazier & Radio Tower Construction** (brazier warmth zones cut outdoor heat drain ~78% & auto-repel wolves; Lv4 furnace trickles heat to braziers; Radio Tower unlocks live cold-front/airdrop/SOS radar intel), **Frost Wolves & Icequake Crises** (balanced stalk/flee/torch-repel + `-7.5°C` icequake cold front + fissure chill), 13 new procedural Web Audio cues (wolf howl, seismic rumble, Morse radio pulse, brazier ignition, NPC work, rescue chord), responsive 4-chip HUD + compact SOS card + edge arrows (`🆘`, `🐺`), and extended `window.__frostfall3d` deterministic QA hooks |
| `scripts/qa.mjs` | Director | Expanded to **15 WebGL2 keyframes** (`390×844` & `1280×800`) covering Lv4 facilities + 4 working AI NPCs, job-badge click cycling, 4-brazier multi-heat network, distress beacon escort, frost wolves + torch repel, icequake cold front, `< 190` draw-call gate, and full-feature **3-cycle `restart()` geometry leak audit** |

---

### 2. Visual Review Findings & Root-Cause Fixes Applied During Sprint 3

Frame-by-frame inspection of all 15 Playwright Chrome Metal/WebGL2 screenshots caught and resolved 5 concrete defects prior to sign-off:
1. **Mobile (`390×844`) top HUD collision when Radio Tower radar pill appeared (`src/ui/hud.ts`, `src/style.css`)**: Wrapping `.radar-pill` onto a 2nd header row pushed `.hud-top-right` into `.hud-mid-left`. Toggled `.has-radar` on `#hud-root` so mobile `.hud-mid-left` cleanly shifts to `top: 120px` and `.hud-toast` to `top: 252px`, eliminating all top-bar overlap.
2. **Mobile (`390×844`) toast overlapping the SOS Radio Choice card (`src/style.css`)**: Repositioned mobile `.radio-choice-card` into a compact single-bar horizontal choice strip (`bottom: 146px`, side-by-side action buttons) completely clear of top vitals, 4 survivor chips, toast, joystick, and action dock.
3. **Outdoor 3D Frost Wolves spawning inside brazier repel zones & reading too small (`src/engine/world3d.ts`, `src/game/simulation.ts`)**: Scaled wolf silhouettes to `1.28×` with `4.0m` crimson/ice-blue telegraph rings and made `forceWolves()` select stalking coordinates outside lit brazier repel radii so wolves stalk unmistakably along the melt-ring perimeter.
4. **Rescued working NPCs showing generic `✨` instead of active job icons (`src/engine/characters3d.ts`)**: Prioritized active job badges (`🔥`/`🔨`/`🍲`/`🧭`) over celebratory `✨` while `s.workActive` is true (keeping urgent `🤒`/`🥶`/`🍽️` highest priority).
5. **Boulder spawning atop icequake fissure & duplicate rapid popups (`src/engine/world3d.ts`, `src/ui/hud.ts`, `src/game/simulation.ts`)**: Added `ICE_CRACK_SLOTS` clearance (`r < 3.4`) in `isClearForProp()`, deduplicated identical nearby popups in `spawnWorldPopup()`, and prevented `forceDistress()` from double-emitting signals when already active.

---

### 3. Side-by-Side Performance & Quality Benchmark: v2.0 vs v3.0

**Production Build**: `tsc --noEmit && vite build` — **0 errors**, bundle `dist/assets/index-jtafwddW.js` (`895.14 kB`, `238.22 kB` gzipped) + `dist/assets/index-DRjDX-aM.css` (`19.56 kB`), built in `559ms`.
**QA Run**: `node scripts/qa.mjs` (Headless Chrome Metal/WebGL2) — **0 console errors, 0 page errors, 0 WebGL/shader warnings, 15/15 screenshots passed**.

| Viewport & Scene | v2.0 Draw Calls | v3.0 Draw Calls | Δ Calls | v2.0 Tris | v3.0 Tris | v2.0 FPS | v3.0 FPS | v3.0 Geoms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 113 | **98** | `-13%` | 40,138 | 41,246 | 48 | **58** | 62 |
| Mobile `02-mobile-outdoor-scavenge` | 110 | **100** | `-9%` | 41,018 | 42,706 | 42 | **52** | 74 |
| Mobile `03-mobile-indoor-cutaway` | 97 | **84** | `-13%` | 38,290 | 39,386 | 37 | **41** | 76 |
| Mobile `04-mobile-stoke-upgrade` | 106 | **91** | `-14%` | 41,600 | 42,740 | 41 | **48** | 92 |
| Mobile `04b-mobile-lv4-ai-jobs` *(new v3.0)* | — | **101** | — | — | 46,096 | — | **48** | 96 |
| Mobile `05b-mobile-brazier-wolves-rescue` *(new v3.0)* | — | **122** | — | — | 48,354 | — | **46** | 113 |
| Mobile `05-mobile-day3-blizzard` | 135 | **136** | `+1%` | 43,718 | 52,056 | 36 | **44** | 114 |
| Mobile `06-mobile-victory-heli` | 142 | **142** | `0%` | 43,750 | 51,992 | 52 | **52** | 120 |
| Mobile `07-mobile-defeat-frozen` | 111 | **101** | `-9%` | 40,066 | 41,802 | 60 | **52** | 122 |
| Desktop `08-desktop-outdoor` | 135 | **120** | `-11%` | 42,182 | 43,290 | 54 | **54** | 77 |
| Desktop `09-desktop-indoor-cutaway` | 108 | **105** | `-3%` | 40,386 | 42,822 | 32 | **28** | 107 |
| Desktop `09b-desktop-day3-blizzard` | 147 | **146** | `-1%` | 44,826 | 47,712 | 32 | **40** | 107 |
| Desktop `09c-desktop-heatnet-wolves-icequake` *(new v3.0)* | — | **156** | — | — | 55,600 | — | **52** | 112 |
| Desktop `09d-desktop-lv4-4npcs` *(new v3.0)* | — | **111** | — | — | 50,348 | — | **52** | 112 |
| Desktop `10-desktop-victory` | 160 | **143** | `-11%` | 45,694 | 52,062 | 48 | **48** | 118 |

**3-Cycle Consecutive Full-Feature `restart()` Geometry Leak Audit** (each cycle exercises scavenging, deposit, stoking, window crack/repair, all 4 braziers, Lv4 upgrades + radio tower, distress rescue, wolves & icequake before restarting):
- **v2.0**: `102 → 102 → 102` (`delta = 0`, active cycle draw calls `104`)
- **v3.0**: **`122 → 122 → 122` (`delta = 0`, active cycle draw calls steady at `111 / 111 / 111`)** — **0 geometry leaks**, and peak draw calls (`156`) stay well below the `< 190` target!

---

### 4. Live Server Status & Sprint 4 v4.0 Handoff
- **Live Server**: Detached Node static server hot-restarted cleanly on `http://0.0.0.0:5187` (PID `33757`, tracked in `server.pid` & `.serve-5187.pid`, ports `5179–5186` & `47635` untouched), verified returning `HTTP/1.1 200 OK` with `dist/assets/index-jtafwddW.js` & `dist/assets/index-DRjDX-aM.css`.
- **Ready for Sprint 4 — v4.0**:
  - **Craftable Hand-Sled & Trail Tracks**: Towed 3D wooden sled behind the hero with dual runner tracks in the snow, expanding carry capacity (`24 → 36`) for late-game hauls.
  - **Hour-66 Rooftop Signal Flare & Helicopter Boarding Finale**: Interactive rooftop signal flare launch at Hour 66 to lock on the rescue helicopter, followed by physical survivor boarding animation from doorway to chopper.
  - **Richer Outer Landmarks & Secondary Hazards**: Collapsing icy streetlamps / frost lightning strikes with ground telegraph rings + interior bunker visual clutter progression.

---

## Sprint 4 — v4.0: Tactile Game Feel, Spatial 3D Audio, 3D Snow Sled & Signal Flare Boarding Finale (2026-12-14)

### 1. Delivered v4.0 Features by Module (Built via 3 Parallel Specialist Subagents + Visual Audit Pass)

| Module | Owner | Sprint 4 v4.0 Upgrades |
|---|---|---|
| `src/types.ts` + `src/config.ts` + `src/storage.ts` | Director | Locked v4.0 contracts: `SledState`, `SignalFlareState`, `RescueBoardingState`, `AudioDebugInfo`, `SurvivorState.boarded`, `FacilityLevels.sled`, `SLED_SPEC` (`4🪵+2🪨`, `24→36` capacity, `0.91×` glide speed, `1.48m` rope), `FLARE_SPEC` (Hour 66, `2🪨+1🪵`, `+450` rescue score), `RESCUE_LANDING` (`padX=1.6, padZ=8.4`), and bumped `storage.ts` `bestSurvivorsAlive` clamp from `2` to `4` |
| `src/engine/characters3d.ts` + `src/engine/world3d.ts` + `src/engine/bunker3d.ts` + `src/engine/weather3d.ts` | Subagent A + Director | **Craftable 3D Towed Steampunk Snow Sled**: pre-allocated iron-runner wooden sled (`sledGroup`) with dynamic taut dual tow ropes (`sledRopeMesh`), 9 stacked cargo crate blocks driven by live backpack load, and **160-pair pooled dual snow-runner tracks** (`sledTrackMesh`, `0` runtime allocations). **High-Bounce Parabolic 3D Pickups & Chop Recoil**: `2.25–2.75m` spinning arcs with elastic squash-and-stretch snap + landmark recoil micro-tremor & 12-chip snow/wood bursts. **Hour-66 Rooftop Signal Flare & 72h Helicopter Boarding Finale**: cutaway-aware rooftop mortar tube + pulsing crimson ring (`flare_launcher`), blazing crimson flare orb/halo + 52-slot fiery smoke trail + crimson `PointLight` + sky dome `uFlareGlow` illumination, and full rescue helicopter skid touchdown on `(1.6, 0.25, 8.4)` with volumetric searchlight & 2–4 living 3D survivors + hero physically running out the doorway to celebrate/board (`🎉`). **Draw-Call Batching**: batched hero parts/tools (`-7~9` calls), all 6 landmark ground/accent rings (`-10` calls), porch/chimney caps & heli beacons (`-6` calls) — dropping peak active draw calls below v3.0! |
| `src/game/audio.ts` | Subagent B | **Spatial 3D Low-Pass Filter Pipeline**: persistent `BiquadFilterNode` + `StereoPannerNode` outdoor bus smoothly crossfading **`2400–2800Hz` outdoors ↔ `~380Hz` indoors** (`setTargetAtTime(..., 0.14)`), indoor hearth + stew simmer bus panning smoothly to `(furnaceX, furnaceZ)` outdoors, persistent broken-window cold draft hiss panned to nearest breach, and a **fixed 6-channel spatial panner pool** with `onended` cleanup (`0` node leaks). **Adaptive Procedural Nordic Winter Music**: pure Web Audio sparse cello/electric-piano motif shifting seamlessly across `'warm_indoor'`, `'tense_outdoor'`, `'rescue_triumph'`, and `'idle'`. **Mobile Haptics**: safe `navigator.vibrate` wrapper on chop/crack/hammer/stoke/brazier/upgrade/sled/flare/bite/victory + live `getDebugInfo(): AudioDebugInfo` & `setVolume()` / `toggleMute()` |
| `src/game/simulation.ts` + `src/ui/hud.ts` + `src/style.css` + `src/main.ts` | Subagent C + Director | **Sled, Flare & Boarding Loop**: `build_sled` (`24→36` capacity, outdoor runner inertia, neat porch parking indoors), Hour-66 `launch_flare` (`+450` score bonus + edge arrow + urgent dock button), and 72h victory helicopter touchdown + survivor run-out boarding. **Mobile One-Hand Portrait Ergonomics**: dynamic floating anti-misclick thumb joystick (`.joystick-zone` `172×172px`, dynamic touch-down anchoring, 360° glowing directional arc, `12%` deadzone, desktop mouse & WASD 100% compatible) and **every visible mobile touch target audited `>= 44×44px`** with zero overlap. Extended `window.__frostfall3d` with `buildSled`, `launchFlare`, `triggerVictoryBoarding`, `getAudioDebug`, `toggleMute`, `setAudioVolume`, `getTouchTargetsAudit` |
| `/Users/bytedance/works/garden-games-hub` (`public/app.js`, `server.mjs`) | Subagent C | Live-verified `http://127.0.0.1:5180` integration without disturbing ports `5179–5186` / `47635`: upgraded `frostfall-3d` hot card to **`3D 旗舰 v4.0 · 热门直连`** (`蒸汽雪橇` / `屋顶信号弹` / `72h 直升机救援`), dynamic `${proto}//${host}:5187/` launch URL for localhost & LAN, and full `localStorage['garden_games_stats_v1']['frostfall-3d']` stats sync (`bestHours`, `bestScore`, `bestSurvivorsAlive` up to 4, `victories`) |
| `scripts/qa.mjs` | Director | Expanded to **19 Chrome Metal/WebGL2 screenshots** (`390×844`, `1280×800`, & `5180` hub), tightened draw-call gate to **`< 165`**, enforced strict **`delta === 0`** across 3 full-feature v4.0 restarts (including sled, tracks, flare, and victory boarding), plus automated assertions on `>= 44×44px` touch targets, floating joystick off-center drag, indoor/outdoor low-pass cutoff (`376Hz` vs `2412–2800Hz`), music mood transitions, haptics dispatch, and 5180 hub card/stats rendering |

---

### 2. Visual Review Findings & Root-Cause Fixes Applied During Sprint 4

Frame-by-frame inspection of all 19 Playwright Chrome Metal/WebGL2 screenshots caught and resolved 4 visual issues before final sign-off:
1. **Victory modal card occluding the landed helicopter & 4 boarding survivors (`src/main.ts`, `src/style.css`)**: Aiming the victory camera at `z = 5.1` projected the helicopter pad (`z = 8.4`) behind the bottom `.overlay-card`. Shifted victory `camLookTarget` forward to `padZ + 4.4 / 3.8` (`y = 0.35–0.45`) and compacted `.overlay-backdrop.victory-mode .overlay-card`, placing the landed helicopter, glowing searchlight ring, doorway, and all 4 cheering (`🎉`) survivors 100% unobstructed in the upper half on both `390×844` and `1280×800`.
2. **Rooftop signal flare mortar & pulsing ring floating above open indoor cutaway (`src/engine/bunker3d.ts`)**: Gated `flareLauncherRoot`, `flareReadyRingMesh`, and `flareHitbox` visibility on `this.cutawayAlpha < 0.45` so indoor Lv4 cutaway views (`09d-desktop-lv4-4npcs.png`) remain completely spotless while launched flare projectiles stay visible in the sky.
3. **Signal flare comet & fiery crimson trail contrast (`src/engine/bunker3d.ts`)**: Boosted flare core scale (`0.58 + glow*0.34`), additive halo size, crimson `PointLight` intensity (`16.5×`), and ascent trail cadence (`0.022s`) so the rising crimson comet reads dramatically against `-100°C` blizzard clouds.
4. **Sled showcase path clipping under supermarket awning (`scripts/qa.mjs`)**: Adjusted QA verification path in `05c-mobile-sled-tracks.png` and `09e-desktop-sled-flare.png` across open front snow so the hero, taut dual tow ropes, loaded 3D wooden sled, and sweeping parallel runner tracks read unmistakably.

---

### 3. Side-by-Side Performance & Quality Benchmark: v3.0 vs v4.0

**Production Build**: `tsc --noEmit && vite build` — **0 errors**, bundle `dist/assets/index-BLM_LEP_.js` (`959.51 kB`, `254.39 kB` gzipped) + `dist/assets/index-B8k_J5SD.css` (`23.47 kB`), built in `581ms`.
**QA Run**: `node scripts/qa.mjs` (Headless Chrome Metal/WebGL2) — **0 console errors, 0 page errors, 0 WebGL/shader warnings, 19/19 screenshots passed**.

| Viewport & Scene | v3.0 Draw Calls | v4.0 Draw Calls | Δ Calls | v3.0 Tris | v4.0 Tris | v3.0 FPS | v4.0 FPS | v4.0 Geoms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 98 | **87** | `-11%` | 41,246 | 41,698 | 58 | **56** | 59 |
| Mobile `02-mobile-outdoor-scavenge` | 100 | **82** | `-18%` | 42,706 | 42,714 | 52 | **52** | 65 |
| Mobile `03-mobile-indoor-cutaway` | 84 | **75** | `-11%` | 39,386 | 39,862 | 41 | **46** | 67 |
| Mobile `04-mobile-stoke-upgrade` | 91 | **84** | `-8%` | 42,740 | 43,296 | 48 | 27* | 79 |
| Mobile `04b-mobile-lv4-ai-jobs` | 101 | **92** | `-9%` | 46,096 | 46,632 | 48 | **50** | 83 |
| Mobile `05b-mobile-brazier-wolves-rescue` | 122 | **106** | `-13%` | 48,354 | 48,470 | 46 | **50** | 100 |
| Mobile `05-mobile-day3-blizzard` | 136 | **119** | `-13%` | 52,056 | 51,942 | 44 | **50** | 101 |
| Mobile `05c-mobile-sled-tracks` *(new v4.0)* | — | **94** | — | — | 43,394 | — | 35* | 102 |
| Mobile `05d-mobile-hour66-flare` *(new v4.0)* | — | **122** | — | — | 52,262 | — | 35* | 103 |
| Mobile `06-mobile-victory-heli` *(boarding v4.0)* | 142 | **137** | `-4%` | 51,992 | 53,080 | 52 | 39* | 110 |
| Mobile `07-mobile-defeat-frozen` | 101 | **86** | `-15%` | 41,802 | 41,890 | 52 | **56** | 112 |
| Desktop `08-desktop-outdoor` | 120 | **93** | `-23%` | 43,290 | 42,462 | 54 | **56** | 66 |
| Desktop `09-desktop-indoor-cutaway` | 105 | **92** | `-12%` | 42,822 | 42,974 | 28 | 26* | 94 |
| Desktop `09b-desktop-day3-blizzard` | 146 | **121** | `-17%` | 47,712 | 46,958 | 40 | 39 | 95 |
| Desktop `09c-desktop-heatnet-wolves-icequake` | 156 | **131** | `-16%` | 55,600 | 54,846 | 52 | **52** | 100 |
| Desktop `09d-desktop-lv4-4npcs` | 111 | **98** | `-12%` | 50,348 | 50,564 | 52 | **52** | 100 |
| Desktop `09e-desktop-sled-flare` *(new v4.0)* | — | **139** | — | — | 54,204 | — | 41 | 107 |
| Desktop `10-desktop-victory` *(boarding v4.0)* | 143 | **151** | `+6%` | 52,062 | 54,890 | 48 | **54** | 114 |

*\*Note: transient FPS dips immediately follow synchronous `stepFrames()` QA bursts before the 0.5s EMA window settles; steady-state scenes sustain **50–56fps** in headless Chrome Metal/WebGL2 at `75–151` draw calls (peak `151 < 165` budget).*

**Automated v4.0 Subsystem Audits**:
- **3-Cycle Full-Feature `restart()` Geometry Leak Audit** (scavenge + deposit + stoke + crack/repair + 4 braziers + Lv4 + radio tower + **sled + dual tracks + Hour-66 flare + victory boarding** per cycle):
  - **v3.0**: `122 → 122 → 122` (`delta = 0`, active cycle draw calls `111`)
  - **v4.0**: **`112 → 112 → 112` (`delta = 0`, active cycle draw calls steady at `144 / 144 / 144`)** — **0 geometry leaks**, and base geometry count even dropped by `10`!
- **Spatial Audio & Haptics Audit (`getAudioDebug()`)**:
  - Outdoor: `lowpassCutoffHz: 2412`, `hearthPan: 0.435`, `musicMood: "tense_outdoor"`, `activeLoopNodes: 4`
  - Indoor: `lowpassCutoffHz: 376`, `hearthPan: 0`, `musicMood: "warm_indoor"`, `activeLoopNodes: 4`
  - Flare/Rescue: `lowpassCutoffHz: 2800`, `musicMood: "rescue_triumph"`, `hapticsTriggeredCount: 84`, `toggleMute()` verified live
- **Mobile Touch Ergonomics Audit (`390×844`)**:
  - `11/11` visible interactive targets **`>= 44×44px`** (`tooSmall = 0`)
  - Dynamic floating joystick off-center drag: `.joystick-zone.active = true`, `movedDist = 1.43m`
- **5180 Garden Games Hub Evidence (`11-hub-5180-frostfall-card.png`)**:
  - Live `http://127.0.0.1:5180` renders all `6` game cards cleanly; `frostfall-3d` card displays **`3D 旗舰 v4.0 · 热门直连`**, tags `蒸汽雪橇 / 屋顶信号弹 / 72h 直升机救援`, `:5187/` direct launch URL, and synced `localStorage['garden_games_stats_v1']['frostfall-3d']` stats (`72.0h · 3,480 分 · 4人存活 · 通关2次`).

---

### 4. Live Server Status & Sprint 5 v5.0 Handoff
- **Live Server (`5187`)**: Truly detached Node static server (`PPID 1`, PID `64068`, tracked in `server.pid` & `.serve-5187.pid`) listening on `http://0.0.0.0:5187`, verified returning `HTTP/1.1 200 OK` with `dist/assets/index-BLM_LEP_.js` & `dist/assets/index-B8k_J5SD.css`.
- **Hub Server (`5180`)**: Untouched live process (PID `4739`) returning `HTTP/1.1 200 OK` and dynamically serving updated `public/app.js` with `frostfall-3d` v4.0 card & stats sync (`5179–5186` & `47635` untouched).
- **Ready for Sprint 5 — v5.0 Handoff**:
  - **Difficulty Modes & Endless Frost Mode**: Normal (`72h`), Hardcore (`-100°C` Extreme), and Endless Frost survival mode persisted into `garden_games_stats_v1['frostfall-3d']`.
  - **Daily Blizzard Seed & Shareable Survival Card**: Calendar-date deterministic landmark/weather seed + canvas-rendered survival postcard with score, sled/flare badges, and survivor roster.
  - **Meta Unlocks & Audio Mixing Polish**: Volume slider / quick ambient presets in HUD settings popover + optional visual compass HUD toggle.

---

## Sprint 5 — v5.0: Open-World 3 Far 3D Landmarks, 3s Opening Dive Camera, 4 Modes / Daily Seed, Shareable Survival Postcard & Monte Carlo Balance Tuning (2026-12-14)

### 1. Delivered v5.0 Features by Module (Built via 3 Parallel Specialist Subagents + Director Integration & Visual Audit)

| Module | Owner | Sprint 5 v5.0 Upgrades |
|---|---|---|
| `src/prng.ts` + `src/types.ts` + `src/config.ts` + `src/storage.ts` | Director | Added zero-dependency FNV-1a + Mulberry32 deterministic PRNG & Daily Seed generator (`computeDailySeedInfo`, code `BLZ-MMDD-XXXX`). Expanded `WORLD_CONFIG` (`playRadius: 24.5→31.5`, `terrainSize: 96→112`), locked `DifficultyMode` (`normal`/`extreme`/`endless`/`daily`), `EndlessState`, `RadarStationState`, `PlayerState.inMetroShelter`, and extended `localStorage['garden_games_stats_v1']['frostfall-3d']` (backward-compatible + `bestEndlessHours`, `extremeVictories`, `dailySeedBest`, `dailySeedDate`, `dailyBadges`) |
| `src/engine/world3d.ts` + `src/engine/weather3d.ts` | Subagent A + Director | **3 Far 3D Expedition Landmarks** (`InstancedMesh`-batched, only **+11–12 net draw calls**, `0` runtime allocations): **(1) 冰封高架桥 (`overpass_nw`, `(-21.5, -18.5)`)** — twin concrete viaduct piers, tilted fractured highway deck with hanging icicles, 3 half-buried vehicles & double-yield refined coal/scrap crates; **(2) 地下铁入口 (`metro_se`, `(20.5, 18.5)`)** — frosted concrete canopy, sunken 6-step stairwell, backlit `M METRO 地铁 · 避风入口` sign, emerald/amber emergency lights, warm-teal windbreak floor glow (`-45%` outdoor warmth drain) & military rations/meds; **(3) 气象雷达站 (`radar_north`, `(0, -24.5)`)** — quad-leg steel truss stilts, control cabin, rotating white geodesic dome + cyan wireframe ribs, blinking beacon, sweeping blue-white volumetric beam & sonar pulse ring. Expanded weather volumes to `r = 31.5`, added Day 4+ / Polar Night Ice-Tide indigo-cyan aurora & high-altitude camera fog relief |
| `src/main.ts` | Director | **3.0s Opening Dive Camera**: high-altitude panoramic swoop (`y ≈ 30–34m`) showcasing all 3 far landmarks + skyline + glowing shelter, easing smoothly behind the hero at the doorway; instantly and smoothly interruptible by any key/touch/joystick/click input; exposed deterministic `window.__frostfall3d` hooks (`setOpeningDiveProgress`, `skipOpeningDive`, `selectMode`, `startMode`, `continueEndless`, `calibrateRadarStation`, `focusLandmark`, `openShareCard`, `closeShareCard`) |
| `src/game/simulation.ts` + `src/game/audio.ts` + `src/ui/shareCard.ts` + `src/ui/hud.ts` + `src/style.css` | Subagent B + Director | **4 Modes & Deterministic Daily Seed**: Title 4-mode glassmorphic capsules (`标准 72h`, `硬核 -100°C`, `无尽极寒`, `每日种子 YYYY-MM-DD`) with live Daily Seed modifiers; **Endless Frost Mode** (direct start OR `继续坚守无尽模式 (72h+)` from 72h Victory) with escalating 24h Polar Night Ice-Tide waves + fresh supply airdrops & far-landmark replenishment; **Radar Station Calibration** (`+8🪨 +2💊` high-energy fuel pack + `+320` score + live 24h Surge/Cold-Front/Airdrop countdown); **Offline Canvas 2D Shareable Survival Postcard (`1080×1350`)** with aurora art, mode/seed badge, hero metrics, 6 earned badges, live preview modal, PNG download & clipboard summary copy; procedural Web Audio SFX + haptics for `radar_calibrated` & `endless_wave` |
| `/Users/bytedance/works/garden-games-hub/public/app.js` | Subagent B | Surgical v5.0 sync on `5180` hub (`frostfall-3d` card only; ports `5179–5186` & `47635` untouched): badge **`3D 旗舰 v5.0 · 热门直连`**, feature tags **`3大远端地标 / 无尽极寒 / 每日种子`**, displaying `bestEndlessHours`, `extremeVictories`, and `dailySeedBest` alongside existing stats |
| `scripts/balance-sim.mjs` | Subagent C | Zero-dependency headless Node Monte Carlo simulator mirroring exact `FrostfallSimulation` thermal, fuel, scavenging, AI labor, hazard, far-landmark, radar, sled & flare physics — running **360 full runs in 0.71s** (`3 modes × 3 bots × 35 runs + 45 Daily Seed checks`) with `--profile=baseline|tuned|compare` |
| `scripts/qa.mjs` | Director | Expanded to **26 Chrome Metal/WebGL2 screenshots** (`390×844`, `1280×800`, & `5180` hub), verifying 4-mode/Daily Seed title, 3.0s opening dive mid-frames, all 3 far landmark close-ups & mechanics, Endless Frost Hour 76.7 Wave 1, Canvas 2D Survival Postcard modal, `< 175` draw-call gate, and full-feature v5.0 3-restart `0`-leak audit |

---

### 2. Visual Review Findings & Root-Cause Fixes Applied During Sprint 5

Frame-by-frame inspection of all 26 Playwright Chrome Metal/WebGL2 screenshots caught and resolved 4 concrete defects prior to final sign-off:
1. **Daily Seed code signed bitwise hex bug (`src/prng.ts`)**: `(seedNumber ^ 0xa5f12c3d).toString(16)` lacked `>>> 0`, yielding a leading `-` sign when MSB was set (`BLZ-1214--7FE`). Fixed with `>>> 0` -> clean `BLZ-1214-801E`.
2. **Northern Weather Radar geodesic dome kissing top bezel (`src/main.ts`, `src/game/simulation.ts`)**: Adjusted `focusLandmark('radar_north')` framing (`tz = -22.6`, `userZoom = 1.32`) so the entire glowing geodesic dome, beacon, tripod, and sweeping beam frame cleanly below the top HUD.
3. **Dark expedition asphalt patches reading like puddles near Metro & Radar (`src/engine/world3d.ts`)**: Softened `roadMat` to frost-dusted slate (`0x5c718c`, `opacity: 0.22`) so frozen road cues blend organically into the snowfield.
4. **Share Card mobile PNG download button wrapping onto two lines (`src/ui/hud.ts`)**: Tightened label to `⬇️ 下载 PNG` so both primary postcard action buttons align crisply on one row at `390×844`.

---

### 3. Monte Carlo Strategy Bot Balance Audit (`node scripts/balance-sim.mjs`, 360 Runs in 0.71s)

**Issues Exposed by Baseline Monte Carlo (`--profile=baseline`)**:
- Reducing near-node gathering from `2 units / 1.05s` (`1.90/s`) to `1 unit / 0.85s` (`1.18/s`) cut early throughput by `-38%`, depressing `Normal × Balanced` to `54.3%` and starving `Extreme × Optimal` at `20.0%`.
- `DIFFICULTY_PROFILES.extreme` double-dipped cold drain (`tempOffsetC: -12.5` + `coldDrainMult: 1.22` = `+39%` outdoor chill), crushing `Extreme × Balanced` to `5.7%`.

**Exact Engine Tuning Applied to `src/config.ts` & `src/game/simulation.ts`**:
- `DIFFICULTY_PROFILES.extreme`: `tempOffsetC: -12.0`, `fuelBurnMult: 1.14`, `coldDrainMult: 1.14`, `hazardRateMult: 1.25`, `resourceYieldMult: 1.0`.
- `stepPlayer()` gather cycle: `0.60s` near nodes (`1.67/s`) / `0.75s` far landmarks (`2.67/s` double-yield).
- Endless Polar Night escalation: `ENDLESS_WAVE_SPEC.tempDropPerWaveC: -11.5` (floor `-180°C`), `+0.40/wave` furnace burn rate, and `(1 + wave * 0.18)` cold drain multiplier.

**Verified Baseline vs. Tuned Monte Carlo Results (360 Runs @ N=35/group + Daily Seed 30d Sweep)**:

| Mode | Strategy Bot | Target Band | Baseline Win% / AvgHrs | **Tuned Win% / AvgHrs** | Tuned Score | Alive | F.Lv | Brz | Rad | Flare | Gate |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Normal 72h | `Passive/Casual` | Win `0%–15%` | `0.0%` / 31.0h | **`0.0%` / 31.2h** | 1,589 | 2.0 | 1.0 | 0.0 | 0.0 | 0% | **PASS** |
| Normal 72h | `Balanced Scavenger` | Win `65%–85%` | `54.3%` *(MISS)* / 70.6h | **`82.9%` / 71.3h** (`78.0%`@N100) | 5,788 | 3.5 | 2.8 | 1.7 | 0.0 | 86% | **PASS** |
| Normal 72h | `Optimal Strategist` | Win `>= 90%` | `100.0%` / 72.0h | **`100.0%` / 72.0h** | 7,163 | 4.0 | 3.1 | 2.0 | 2.5 | 97% | **PASS** |
| Extreme `-100°C` | `Passive/Casual` | — | `0.0%` / 21.5h | **`0.0%` / 23.3h** | 2,309 | 2.0 | 1.0 | 0.0 | 0.0 | 0% | — |
| Extreme `-100°C` | `Balanced Scavenger` | Win `25%–45%` | `5.7%` *(MISS)* / 51.0h | **`40.0%` / 64.1h** (`40.0%`@N100) | 8,017 | 2.7 | 2.7 | 1.7 | 0.0 | 26% | **PASS** |
| Extreme `-100°C` | `Optimal Strategist` | Win `>= 70%` | `20.0%` *(MISS)* / 50.3h | **`94.3%` / 71.2h** (`90.0%`@N100) | 11,501 | 4.0 | 2.9 | 2.0 | 2.1 | 94% | **PASS** |
| Endless Frost | `Passive/Casual` | — | 30.4h (W0.0) | **30.6h (W0.0)** | 2,004 | 2.0 | 1.0 | 0.0 | 0.0 | 0% | — |
| Endless Frost | `Balanced Scavenger` | — | 102.0h (W1.7) | **98.1h (W1.6)** | 8,740 | 2.9 | 2.7 | 1.6 | 0.0 | 91% | — |
| Endless Frost | `Optimal Strategist` | Avg `>= 110h` | 129.3h (W3.0) | **`199.0h` (W5.9)** (`202.1h`@N100) | 17,664 | 3.8 | 3.7 | 3.4 | 4.2 | 100% | **PASS** |
| Daily Seed (30d) | `Determinism + Sweep` | 30/30 unique | PASS (`BLZ-1214-801E`) | **PASS** · Balanced `63.3%` / Optimal `100.0%` | 9,542 | 4.0 | — | — | — | — | **PASS** |

---

### 4. Side-by-Side Performance & Quality Benchmark: v4.0 vs v5.0

**Production Build**: `tsc --noEmit && vite build` — **0 errors**, bundle `dist/assets/index-Ck3UALHd.js` (`1,030.82 kB`, `276.59 kB` gzipped) + `dist/assets/index-B9c0DP0O.css` (`29.86 kB`), built in `611ms`.
**QA Run**: `node scripts/qa.mjs` (Headless Chrome Metal/WebGL2) — **0 console errors, 0 page errors, 0 WebGL/shader warnings, 26/26 screenshots passed**.

| Viewport & Scene | v4.0 Draw Calls | v5.0 Draw Calls | Δ Calls | v4.0 Tris | v5.0 Tris | v4.0 FPS | v5.0 FPS | v5.0 Geoms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` *(modes + daily seed)* | 87 | **93** | `+6` | 41,698 | 51,838 | 56 | **58** | 67 |
| Mobile `01b-mobile-opening-dive` *(new v5.0)* | — | **101** | — | — | 52,510 | — | **50** | 80 |
| Mobile `02-mobile-outdoor-scavenge` | 82 | **86** | `+4` | 42,714 | 52,774 | 52 | **54** | 82 |
| Mobile `03-mobile-indoor-cutaway` | 75 | **77** | `+2` | 39,862 | 49,770 | 46 | **41** | 84 |
| Mobile `04-mobile-stoke-upgrade` | 84 | **87** | `+3` | 43,296 | 53,308 | 27* | 27* | 93 |
| Mobile `04b-mobile-lv4-ai-jobs` | 92 | **96** | `+4` | 46,632 | 56,664 | 50 | **48** | 97 |
| Mobile `05b-mobile-brazier-wolves-rescue` | 106 | **111** | `+5` | 48,470 | 58,590 | 50 | **46** | 114 |
| Mobile `05-mobile-day3-blizzard` | 119 | **125** | `+6` | 51,942 | 62,082 | 50 | **46** | 116 |
| Mobile `05c-mobile-sled-tracks` | 94 | **99** | `+5` | 43,394 | 53,394 | 35* | **39** | 117 |
| Mobile `05d-mobile-hour66-flare` | 122 | **127** | `+5` | 52,262 | 62,390 | 35* | **39** | 118 |
| Mobile `06-mobile-victory-heli` | 137 | **140** | `+3` | 53,080 | 63,004 | 39* | **41** | 125 |
| Mobile `16-mobile-share-card` *(new v5.0)* | — | **141** | — | — | 63,068 | — | **56** | 125 |
| Mobile `07-mobile-defeat-frozen` | 86 | **90** | `+4` | 41,890 | 51,918 | 56 | **60** | 127 |
| Desktop `08a-desktop-opening-dive` *(new v5.0)* | — | **104** | — | — | 52,920 | — | **58** | 80 |
| Desktop `08-desktop-outdoor` | 93 | **96** | `+3` | 42,462 | 52,478 | 56 | **58** | 80 |
| Desktop `09-desktop-indoor-cutaway` | 92 | **91** | `-1` | 42,974 | 52,098 | 26* | 25* | 107 |
| Desktop `09b-desktop-day3-blizzard` | 121 | **124** | `+3` | 46,958 | 56,974 | 39 | **40** | 108 |
| Desktop `09c-desktop-heatnet-wolves-icequake` | 131 | **134** | `+3` | 54,846 | 64,862 | 52 | **46** | 113 |
| Desktop `09d-desktop-lv4-4npcs` | 98 | **101** | `+3` | 50,564 | 60,502 | 52 | **46** | 113 |
| Desktop `09e-desktop-sled-flare` | 139 | **145** | `+6` | 54,204 | 64,390 | 41 | **45** | 121 |
| Desktop `10-desktop-victory` | 151 | **152** | `+1` | 54,890 | 64,876 | 54 | **50** | 128 |
| Desktop `15-desktop-endless-wave` *(new v5.0)* | — | **133** | — | — | 64,116 | — | **50** | 128 |
| Desktop `12-desktop-landmark-overpass` *(new v5.0)* | — | **71** | — | — | 51,646 | — | **60** | 128 |
| Desktop `13-desktop-landmark-metro` *(new v5.0)* | — | **97** | — | — | 52,744 | — | **60** | 130 |
| Desktop `14-desktop-landmark-radar` *(new v5.0)* | — | **76** | — | — | 52,122 | — | **60** | 132 |

*Peak draw calls across all 26 scenes: **`152 < 175` budget** (only `+1` over v4.0 peak `151` despite 3 towering new 3D far landmarks and expanded 112×112 map!).*

**Automated v5.0 Subsystem Audits**:
- **3-Cycle Full-Feature `restart()` Geometry Leak Audit** (scavenge + deposit + stoke + crack/repair + 4 braziers + Lv4 + radio tower + sled + dual tracks + **Radar Station calibration** + Hour-66 flare + victory boarding + **Endless Frost transition** per cycle):
  - **v4.0**: `112 → 112 → 112` (`delta = 0`)
  - **v5.0**: **`130 → 130 → 130` (`delta = 0`, active cycle draw calls steady at `132 / 131 / 131`)** — **0 geometry leaks**!
- **Mobile Touch Ergonomics (`390×844`)**: `11/11` visible interactive targets `>= 44×44px` (`tooSmall = 0`), dynamic floating thumb joystick drag `movedDist = 1.43m`.
- **Spatial Audio & Haptics**: Outdoor `2408Hz` (`tense_outdoor`) ↔ Indoor `376Hz` (`warm_indoor`) ↔ Flare/Rescue `2800Hz` (`rescue_triumph`), `hapticsTriggeredCount = 85`.
- **5180 Garden Games Hub (`11-hub-5180-frostfall-card.png`)**: `6/6` game cards preserved; `frostfall-3d` renders **`3D 旗舰 v5.0 · 热门直连`**, tags **`3大远端地标 / 无尽极寒 / 每日种子`**, and synced v5.0 stats (`118.4h · 8,240 分 · 4人存活 · 通关3次 · 无尽118.4h · 硬核×1 · 每日7,420分`).

---

### 5. Live Server Status & Sprint 6 v6.0 Real-Device Polish Handoff
- **Live Server (`5187`)**: Truly detached Node static server (`PPID 1`, PID `91333`, tracked in `server.pid` & `.serve-5187.pid`) listening on `http://0.0.0.0:5187`, verified `HTTP/1.1 200 OK` serving `dist/assets/index-Ck3UALHd.js` & `dist/assets/index-B9c0DP0O.css`.
- **Hub Server (`5180`)**: Untouched live process returning `HTTP/1.1 200 OK` serving updated `public/app.js` v5.0 metadata (`5179–5186` & `47635` untouched).
- **Sprint 6 — v6.0 Real-Device Polish & Nitpick Checklist**:
  - **iOS Safari / Touch Real-Device Verification**: Validate iOS Safari `100dvh` safe-area insets (`env(safe-area-inset-top/bottom)`), audio unlock on first tap inside WebView/Safari, and Web Share API (`navigator.share({ files })`) upgrade for the Survival Postcard PNG.
  - **Minimap / Tactile Compass Ring Option**: Optional toggleable miniature snowfield compass showing the 3 far landmarks (`Overpass NW`, `Radar N`, `Metro SE`), active braziers, and incoming blizzard vector without adding WebGL draw calls.
  - **Code-Splitting / Bundle Size Diet**: Split `three` vendor chunk via Vite `manualChunks` to clear the `> 900 kB` rollup warning and speed up cold mobile loads.
  - **In-HUD Audio & Quality Quick Drawer**: Compact volume slider + low-power DPR `1.0×` toggle for older mobile GPUs.

---

## Sprint 6 — v6.0: Procedural PBR Textures, Blizzard Lightning & Ember Sparks, 12-Badge Achievement Wall, 3D Photo Mode, Random Events, 0-Draw-Call Compass & Vite Splitting (2026-12-14)

### 1. Pre-Sprint Real-Device WebGL Visual & UX Audit (Top 3 Shortcomings Targeted)
Frame-by-frame inspection of 6 v5.0 Playwright WebGL2 screenshots (`01-mobile-title`, `04b-mobile-lv4-ai-jobs`, `09b-desktop-day3-blizzard`, `09d-desktop-lv4-4npcs`, `12-desktop-landmark-overpass`, `13-desktop-landmark-metro`) identified the **Top 3 AAA visual/experience gaps** resolved in Sprint 6:
1. **Flat, untextured PBR surface plasticity**: Snowfield read as matte plastic without sastrugi wind ripples; Lv1 timber exterior and Lv2–Lv4 bunker walls lacked plank grain / riveted brushed cold-steel detail; furnace lacked refractory firebrick/cast-iron surface texture; Frozen Overpass concrete piers and Metro Entrance canopy/stairs read as flat blocks.
2. **Day 3 storm climax & warm-vs-cold contrast**: Even at `-101°C` Day 3 (`09b`), storm lighting stayed static without atmospheric high-altitude blue-white lightning flashes or delayed thunder, and the bunker chimney / outdoor braziers emitted only grey smoke without glowing warm-orange rising sparks.
3. **Expanded-map spatial orientation, HUD controls & monolithic bundle**: On the `112×112` open map (`r = 31.5`), players lacked a holistic 0-draw-call tactical compass; HUD lacked a quick settings drawer (volume slider, low-power `1.0×` DPR switch, photo mode, achievement gallery), full iOS `100dvh`/`safe-area-inset-*` polish, and Web Share API; production build emitted a `1,030.82 kB` monolithic JS warning.

---

### 2. Delivered v6.0 Features by Module (Built via 3 Parallel Specialist Subagents + Director Integration & Visual Audit)

| Module | Owner | Sprint 6 v6.0 Upgrades |
|---|---|---|
| `src/types.ts` + `src/config.ts` + `src/storage.ts` | Director | Locked v6.0 contracts: 12 `ACHIEVEMENT_DEFS` persisted in `localStorage['garden_games_stats_v1']['frostfall-3d'].achievements`, 3 `RandomEventId` crisis events + `sledDogAdopted`, `PHOTO_FILTERS` (`极寒蓝调` / `炉火暖金` / `胶片高反差`), `HudSettingsState` / `RenderQualityMode`, and `RunMetrics` tracking (`stokedCount`, `icequakesSurvived`, `hadSurvivorInjury`, `sledDogAdopted`) |
| `src/engine/textures.ts` + `src/engine/world3d.ts` + `src/engine/bunker3d.ts` + `src/engine/weather3d.ts` | Subagent A + Director | **Zero-Asset Procedural PBR `CanvasTexture` Library (`textures.ts`)**: 17 globally cached seamless procedural textures (reused across `restart()`, **0 texture & 0 geometry leaks**) — wind-rippled snow bump/roughness, wet cobblestone albedo/bump blended inside the `uHeatSources[5]` melt shader, wood planks + bump (Lv1 walls & wood floor), riveted brushed cold-steel armor + bump + roughness (Lv2–Lv4 walls), firebrick masonry + hammered cast-iron (hearth/furnace), weathered concrete (Overpass & ruins), and mottled subway tiles (Metro Entrance). **Storm Lightning & Rising Sparks**: Day 3 (`<= -85°C`) & Endless Ice-Tide non-strobing blue-white atmospheric lightning (`uLightningFlash` sky dome + cold-blue `lightningLight`) with `1.2s` delayed thunder queue (`triggerLightning()` QA hook), plus pooled rising warm-amber **chimney sparks (40)** & **outdoor brazier sparks (44)** drifting with blizzard wind (`<= +2` draw calls max) |
| `src/game/achievements.ts` + `src/game/simulation.ts` + `src/game/audio.ts` | Subagent B | **12 Persistent Achievements (`AchievementManager`)**: live evaluation + immediate `localStorage` persistence for `薪火初燃`, `蒸汽堡垒 Lv4`, `雪地救星`, `极寒热网`, `蒸汽雪橇`, `孤胆雷达`, `信号冲天`, `硬核破冰 -100°C`, `百小时守夜人`, `零伤完美救援`, `每日冠军`, `冰震幸存者`. **3 Non-Blocking Mid-Run Random Crisis Events** (seeded deterministic Day 1–3 schedule, 36s auto-expiry, zero Monte Carlo balance drift): *冻结油罐车冒险抽油*, *暴雪路灯电弧危机*, and *流浪极地雪橇犬投靠* (permanent `-45%` wolf aggression + boosted patrol output). **5 Procedural Web Audio SFX** (`achievement_unlock` metallic bell triad, `blizzard_thunder` delayed sub-bass rumble, `photo_shutter`, `random_event`, `sled_dog`) |
| `src/ui/compass.ts` + `src/ui/photoMode.ts` + `src/ui/shareCard.ts` + `src/ui/hud.ts` + `src/style.css` + `vite.config.ts` | Subagent C + Director | **0-Draw-Call Tactical Snowfield Micro-Compass** (pure DOM/SVG showing hero + heading, shelter heat core, `NW` Overpass / `N` Radar / `SE` Metro, lit braziers, airdrop/SOS beacons, wind vector). **3D Cinema Photo Mode** (freezes simulation & crisis countdowns, hides all HUD, full 360° orbit + wheel/pinch zoom, 3 live cinematic filters, `FROSTFALL 3D` film watermark toggle, synchronous `render()` composited PNG export guaranteed non-black). **HUD Settings Quick Drawer** (mute, volume slider, `标准高清 Auto` vs `省电流畅 1.0×` DPR switch, compass toggle, `📷 拍照模式`, `🏆 成就勋章墙` — all targets `>= 44×44px`), 12-badge Achievement Wall modal + 2.8s golden unlock banner, iOS Safari `100dvh` + `env(safe-area-inset-*)`, Web Share API (`navigator.share({ files })`) for Photo & Survival Postcard PNG, and **Vite `manualChunks`** code-splitting (`three-vendor`, `engine-3d`, `ui-hud`, `index`) |
| `/Users/bytedance/works/garden-games-hub/public/app.js` | Subagent C + Director | Minimal surgical sync for `frostfall-3d` card only (ports `5179–5186` & `47635` untouched): badge **`3D 旗舰 v6.0 · 热门直连`**, tags **`PBR材质 / 成就勋章 / 3D拍照`**, and front-loaded **`勋章 X/12`** stats summary |
| `src/main.ts` + `scripts/qa.mjs` | Director | Wired all v6.0 subsystems, first-touch iOS Web Audio unlock, 360° Photo Mode orbit/pinch camera, live achievement polling, `1.2s` delayed thunder routing, and extended `scripts/qa.mjs` to **32 Chrome Metal/WebGL2 screenshots** + strict **0 geometry & 0 texture leak** 3-restart audit |

---

### 3. Visual Review Findings & Root-Cause Fixes Applied During Sprint 6
Frame-by-frame inspection of the new v6.0 Playwright Chrome Metal/WebGL2 screenshots caught and resolved 7 defects (2 runtime init bugs + 5 visual/UI polish fixes) prior to sign-off:
1. **Startup crash in `Bunker3D.buildSignalFlareSystem` (`src/engine/bunker3d.ts`)**: Removed duplicate spark-pool reset loops that had been inserted before `chimneySparkPool` population (already handled in `resetTransientPools()`).
2. **`HudController` constructor TDZ on `getHudSettings()` (`src/main.ts`)**: Tracked `compassVisible` locally so `getSettings()` never references `hud` before initialization finishes.
3. **Golden achievement banner visible during Photo Mode & wrapping on 390px mobile (`src/style.css`, `src/ui/hud.ts`)**: Added `#hud-root.photo-mode-active .achievement-banner { display: none !important; }` and tightened `.achievement-banner` to a single-line pill (`成就解锁`) that never crowds `#settings-drawer` at `390×844`.
4. **Two-line text wrap on mobile Title CTA & Share Card button (`src/ui/hud.ts`)**: Tightened labels to `挑战每日 · BLZ-1214-801E` and `📤 分享 PNG` so both primary rows sit on 1 crisp horizontal line at `390×844`.
5. **Rising chimney/brazier spark prominence & Day 3 roof-closing transition (`src/engine/bunker3d.ts`, `scripts/qa.mjs`)**: Boosted rising spark crystal scale (`0.068→0.098` / `0.06→0.088`) and emissive boost (`2.4×`), and allowed full 60-frame roof closure in `21-desktop-day3-lightning-sparks.png`.
6. **`5180` Hub `勋章 7/12` clipped by card ellipsis (`garden-games-hub/public/app.js`)**: Front-loaded `勋章 X/12` to the beginning of the `frostfall-3d` stats summary so unlocked badge progress is immediately legible on the hub card.

---

### 4. Vite Code-Splitting Before vs. After (`npm run build`)

| Metric | v5.0 (Monolithic) | **v6.0 (Code-Split `manualChunks`)** | Delta |
|---|---:|---:|---:|
| Main Entry Chunk (`index-*.js`) | `1,030.82 kB` (`276.59 kB` gz) | **`131.94 kB`** (`40.59 kB` gz) | **`-87.2%`** (far `< 500 kB`) |
| `ui-hud-*.js` | — | **`104.93 kB`** (`30.23 kB` gz) | Isolated UI chunk |
| `engine-3d-*.js` | — | **`347.68 kB`** (`95.28 kB` gz) | Isolated 3D engine chunk |
| `three-vendor-*.js` | — | **`528.37 kB`** (`134.31 kB` gz) | Long-term cached Three.js vendor |
| CSS (`index-*.css`) | `29.86 kB` | **`44.34 kB`** (`9.30 kB` gz) | `+14.48 kB` (new v6.0 drawers/modals) |
| Vite Chunk Size Warnings | `1` (`> 900 kB`) | **`0` warnings** | **CLEARED** |
| TypeScript & Build Time | `0` errors · `611ms` | **`0` errors · `595ms`** | `-16ms` |

---

### 5. Side-by-Side Performance, Balance & Leak Audit: v5.0 vs v6.0

- **Monte Carlo Regression (`node scripts/balance-sim.mjs`, 360 runs in `0.72s`)**: **ALL 6/6 TARGET BANDS PASS** — Normal Passive `0.0%`, Normal Balanced `82.9%`, Normal Optimal `100.0%`, Extreme Balanced `40.0%`, Extreme Optimal `94.3%`, Endless Optimal `199.0h`, Daily Seed `BLZ-1214-801E` deterministic (`30/30` unique).
- **Playwright Chrome Metal/WebGL2 (`node scripts/qa.mjs`)**: **32/32 screenshots PASS, `0` console errors, `0` page errors, `0` WebGL/shader warnings**.

| Viewport & Scene | v5.0 Draw Calls | v6.0 Draw Calls | Δ Calls | v5.0 FPS | v6.0 FPS | v6.0 Geoms | v6.0 Textures |
|---|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` *(v6.0 + ach btn)* | 93 | **93** | `0` | 58 | **58** | 66 | 22 |
| Mobile `02-mobile-outdoor-scavenge` | 86 | **86** | `0` | 54 | **50** | 81 | 25 |
| Mobile `03-mobile-indoor-cutaway` | 77 | **77** | `0` | 41 | **50** | 83 | 27 |
| Mobile `04b-mobile-lv4-ai-jobs` | 96 | **94** | `-2` | 48 | **48** | 96 | 33 |
| Mobile `05-mobile-day3-blizzard` | 125 | **125** | `0` | 46 | **42** | 115 | 37 |
| Mobile `06-mobile-victory-heli` | 140 | **140** | `0` | 41 | **45** | 124 | 40 |
| Mobile `17-mobile-compass-settings` *(new v6.0)* | — | **97** | `0` *(compass)* | — | **60** | 124 | 40 |
| Mobile `18-mobile-random-event` *(new v6.0)* | — | **98** | — | — | **50** | 124 | 40 |
| Mobile `19-mobile-achievements-wall` *(new v6.0)* | — | **98** | — | — | **50** | 124 | 40 |
| Desktop `08-desktop-outdoor` | 96 | **96** | `0` | 58 | **58** | 79 | 24 |
| Desktop `09d-desktop-lv4-4npcs` | 101 | **100** | `-1` | 46 | **45** | 113 | 35 |
| Desktop `10-desktop-victory` *(peak)* | 152 | **153** | `+1` | 50 | **45** | 127 | 39 |
| Desktop `12-desktop-landmark-overpass` *(PBR concrete)* | 71 | **70** | `-1` | 60 | **60** | 127 | 39 |
| Desktop `13-desktop-landmark-metro` *(PBR tiles)* | 97 | **100** | `+3` | 60 | **60** | 129 | 40 |
| Desktop `14-desktop-landmark-radar` | 76 | **76** | `0` | 60 | **60** | 131 | 40 |
| Desktop `20-desktop-pbr-closeup` *(new v6.0)* | — | **89** | — | — | **60** | 131 | 40 |
| Desktop `21-desktop-day3-lightning-sparks` *(new v6.0)* | — | **131** | — | — | **52** | 131 | 40 |
| Desktop `22-desktop-photo-mode` *(new v6.0)* | — | **120** | — | — | **54** | 131 | 40 |

*Peak draw calls across all 32 scenes: **`153 < 175` budget** (only `+1` over v5.0 despite 17 procedural PBR textures, chimney/brazier ember spark pools, and high-altitude lightning).*

**Automated v6.0 Subsystem Audits**:
- **3-Cycle Full-Feature `restart()` Geometry & Texture Leak Audit** (scavenge + deposit + stoke + crack/repair + 4 braziers + Lv4 + radio tower + sled + radar calibration + flare + victory boarding + endless + **lightning + random event + photo mode**):
  - **Geometries**: **`129 → 129 → 129` (`delta = 0`)**
  - **Textures**: **`40 → 40 → 40` (`texDelta = 0`)** — **0 geometry leaks & 0 texture leaks**!
- **Tactical Compass Draw-Call Audit**: `99 → 98` (**0 WebGL draw calls added**).
- **Low-Power Quality DPR Audit**: `low_power` -> `pixelRatio = 1`, `auto` -> `pixelRatio = 2`.
- **3D Photo Mode Freeze & Export Audit**: `hudHidden = true`, simulation hours frozen identically (`delta = 0`), composited PNG `1280×800`, `nonBlackRatio = 1.0`, `2.31 MB` valid PNG data URL.
- **5180 Garden Games Hub (`11-hub-5180-frostfall-card.png`)**: `6/6` cards intact; `frostfall-3d` displays **`3D 旗舰 v6.0 · 热门直连`**, tags **`PBR材质 / 成就勋章 / 3D拍照`**, and **`勋章 7/12 · 118.4h · 8,240 分 · 4人存活`**.

---

### 6. Live Server Status & Sprint 7 v7.0 Handoff
- **Live Server (`5187`)**: Truly detached Node static server (`PPID 1`, PID `15214`, tracked in `server.pid` & `.serve-5187.pid`) listening on `http://0.0.0.0:5187`, verified `HTTP/1.1 200 OK` serving the split v6.0 bundle (`index-C1pSnCh7.js`, `engine-3d-BtwX-dKx.js`, `ui-hud-_hVPb5sM.js`, `three-vendor-2lHbACn7.js`).
- **Hub Server (`5180`)**: Untouched live process returning `HTTP/1.1 200 OK` serving updated `public/app.js` v6.0 card & achievement badge sync (`5179–5186` & `47635` untouched).
- **Sprint 7 — v7.0 Next-Horizon Ideas**:
  - **3D Sled Dog Companion Mesh**: Render an articulated 3D Arctic Husky running alongside the hero and barking at frost wolves once `stray_sled_dog` is adopted (`+1` instanced batch).
  - **Dynamic Cloud Shadow Projection & Real-Time Snow Accumulation**: Projected drifting blizzard cloud shadows across the snowfield and subtle snow-depth recovery over old footprints during Day 3 surges.
  - **PWA Offline Manifest & Service Worker**: Cache the split `three-vendor` + `engine-3d` chunks for instant offline iPhone home-screen launch.

---

## Sprint 7 — v7.0: 3D Arctic Husky Companion, GLSL Blizzard Cloud Shadows & Track Infill, Lived-In Shelter Evolution, 72h Survival Log Timeline & Safe PWA Offline Support (2026-12-14)

### 1. Pre-Sprint Real-Device WebGL Visual & UX Audit (Top 3 Shortcomings Targeted)
Frame-by-frame inspection of 6 latest v6.0 Playwright WebGL2 screenshots (`08-desktop-outdoor`, `09d-desktop-lv4-4npcs`, `17-mobile-compass-settings`, `18-mobile-random-event`, `20-desktop-pbr-closeup`, `21-desktop-day3-lightning-sparks`) identified the **Top 3 cinematic & immersion gaps** resolved in Sprint 7:
1. **Static outdoor snowfield light & non-dynamic snow tracks (`08`, `21`)**: Outside the glowing melt circles, the vast snowfield showed uniform flat sky lighting without drifting storm cloud shadows, and boot footprints / sled runner tracks faded on a fixed timer rather than being progressively buried during Day 3 `-85°C`–`-100°C` blizzard surges.
2. **Adopted stray sled dog lacked physical 3D presence (`18`)**: Adopting the `流浪极地雪橇犬投靠` event granted only a passive stat buff (`sledDogAdopted: true`) with no living 3D Arctic Husky trotting alongside the player, leaving snow pawprints, charging/barking to repel approaching frost wolves, or curling up warmly beside the indoor hearth.
3. **Sparse upgraded shelter interior, missing run narrative log & offline PWA support (`09d`, `20`, `17`, `21`)**: Even at Lv4 with 4 survivors, interior walls lacked warm lived-in progression props (drying winter coats, ration shelf, swaying lanterns, live radio oscilloscope, wall thermometer); desktop top-right `.radio-choice-card` slightly overlapped the tactical compass (`21`); and players had no 72h Survival Log Timeline (`📖 生存日志`) or safe zero-dependency PWA offline home-screen launch.

---

### 2. Delivered v7.0 Features by Module (Built via 3 Parallel Specialist Subagents + Director Integration & Visual Audit)

| Module | Owner | Sprint 7 v7.0 Upgrades |
|---|---|---|
| `src/types.ts` + `src/config.ts` | Director | Locked v7.0 contracts: `SledDogState`, `SledDogBehavior` (`inactive`/`follow`/`bark_wolf`/`hearth_nap`/`boarding_celebrate`), `SLED_DOG_SPEC` (`barkRadius: 8.5m`, `barkCooldownSec: 14s`, `hearthNapX: 1.25`, `hearthNapZ: 0.35`), `SurvivalLogEntry`, `SurvivalLogTone`, `SURVIVAL_LOG_MAX_ENTRIES = 40`, `formatGameHourClock()`, and `'dog_bark' | 'dog_nap'` event types |
| `src/engine/characters3d.ts` + `src/engine/world3d.ts` + `src/engine/bunker3d.ts` | Subagent A + Director | **3D Articulated Arctic Husky ("风雪")**: 24-part `InstancedMesh` (`<= +2` draw calls active, `0` runtime allocations) with charcoal/white fur, pointed ears, sky-blue eyes, bright red arctic scarf + trailing tail, animated trotting/barking/curled-nap/boarding poses, GLSL warm-cyan guard ring (`dogGuardRingMesh`), and cutaway-aware `🐾`/`🔊汪!`/`💤`/`🎉` overhead badge. **GLSL Drifting FBM Cloud Shadows & Storm Track Infill**: 3-octave world-space wind-drifted cloud shadows (`uCloudOffset`, `uCloudShadowStrength`, `0.56–1.08` modulation with cool indigo shadow tint, attenuated inside warm melt rings); storm-accelerated (`1.0×` → `3.85×`) snow burial/narrowing on footprints & dual sled tracks; zero-extra-draw-call husky snow pawprints reusing `footprintMesh` pool. **Lived-In Bunker Interior Evolution** (`2` `InstancedMesh` batches, `+2` draw calls indoors, `+0` outdoors): wall-mounted live-mercury Thermal Thermometer Gauge, 3 gently swaying brass oil lanterns, west-wall drying winter parkas on pegs, east-wall stacked tin-can & ration jar shelf, and wall-mounted glowing emerald-green 7-bar Radio Oscilloscope Console |
| `src/game/simulation.ts` + `src/game/audio.ts` + `src/ui/hud.ts` + `src/style.css` | Subagent B + Director | **Husky Companion Gameplay & Procedural Audio**: live state machine driving outdoor flank-follow, proactive `8.5m` wolf charge/bark deterrence every `14s`, cozy indoor hearth nap, and 72h helicopter boarding celebration; procedural 2-syllable formant-glide `dog_bark` + cozy `dog_nap` Web Audio SFX with strict `onended` cleanup (`0` leaks). **72h Survival Log Timeline (`📖 生存日志`)**: auto-records up to 40 deduplicated `HH:MM`-stamped milestones (upgrades, braziers, rescues, husky adoption/saves, radar calibration, icequakes, flares, achievements, endless waves, victory/defeat); full scrollable `#survival-log-modal` with clipboard copy accessible from `快捷设置 · v7.0`, plus compact collapsible `本局高光时间轴` preview inside Victory/Defeat overlays. Fixed desktop `.radio-choice-card` placement cleanly below the Tactical Compass |
| `public/manifest.webmanifest` + `public/sw.js` + `public/icon-192.svg` + `public/icon-512.svg` + `index.html` + `scripts/serve-dist.mjs` | Subagent C | **Zero-Dependency Safe PWA Offline Support**: standalone arctic hearth/furnace SVG icons (`192`/`512` maskable), `manifest.webmanifest` (`display: standalone`, `#0c1828`), iOS Apple Web App meta tags, and versioned `sw.js` (`frostfall-3d-v7.0.0`) enforcing **Strict Network-First** on HTML navigations/`index.html`/`manifest.webmanifest`/`sw.js` (zero stale bundles on `5187` restarts) + **Cache-First** on hashed Vite `/assets/*` with automatic old-cache purge on activate. Updated `serve-dist.mjs` with `application/manifest+json` MIME and `no-cache, must-revalidate` for `.html`/`sw.js`/`manifest.webmanifest` |
| `/Users/bytedance/works/garden-games-hub/public/app.js` | Subagent C | Minimal surgical v7.0 sync for `frostfall-3d` card only (`5179–5186` & `47635` untouched): badge **`3D 旗舰 v7.0 · 热门直连`**, tags **`极地雪橇犬 / 流云光影 / PWA离线`**, and `v7.0` stats label |
| `src/main.ts` + `scripts/qa.mjs` | Director | Wired silent PWA SW registration, `dog_bark`/`dog_nap` world popups, achievement->log forwarding, flicker-free `applyRenderQuality()` immediate redraw, v7.0 QA hooks (`adoptSledDog`, `getSurvivalLog`, `openLogModal`, `closeLogModal`), and extended `scripts/qa.mjs` to **37 Chrome Metal/WebGL2 screenshots** + PWA + 3-cycle leak audit |

---

### 3. Visual Review Findings & Root-Cause Fixes Applied During Sprint 7
Frame-by-frame inspection of all new & updated v7.0 Playwright Chrome Metal/WebGL2 screenshots caught and resolved 6 real defects prior to sign-off:
1. **1-frame black canvas flash on DPR switch (`src/main.ts`)**: `applyRenderQuality()` resized the WebGL drawing buffer via `setPixelRatio` / `setSize` without issuing an immediate `renderer.render(scene, camera)`, leaving a transient black frame. Added immediate synchronous render after DPR resize.
2. **Radio Oscilloscope Console partially tucked behind Lv4 furnace right tank (`src/engine/bunker3d.ts`)**: Elevated the console into a crisp wall-mounted instrument shelf at `(x = +1.34, z = -3.32, y = 1.96–2.19)` symmetrically opposite the north-wall Thermal Thermometer (`x = -1.18`), making all 7 glowing emerald waveform bars and dual status LEDs 100% legible in `25-desktop-husky-hearth-livedin.png`.
3. **Mobile `390×844` Survival Log modal title wrapping single character `录` (`src/ui/hud.ts`)**: Tightened header label to `📖 生存日志 · N条` so header + copy button + close button align on one crisp row (`23-mobile-survival-log.png`).
4. **Victory modal bottom buttons slightly clipped on `390×844` & `1280×800` (`src/style.css`)**: Tightened `.overlay-backdrop.victory-mode` vertical spacing while preserving `min-height: 44px` touch targets and compact highlight preview, fitting all 3 victory CTAs (`继续坚守无尽模式`, `生成战绩卡`, `再来一局`) + helicopter view 100% cleanly without scrolling (`06-mobile-victory-heli.png`, `10-desktop-victory.png`).
5. **Husky bark showcase positioned beneath supermarket awning (`scripts/qa.mjs`)**: Moved showcase framing in `24-desktop-husky-bark-wolf.png` to open east snowfield `(6.2, 8.2)` so the husky, red scarf, cyan guard halo, `🐾 汪!` badge, pawprints, and fleeing wolf read 100% unobstructed.
6. **Drifting cloud-shadow contrast boost (`src/engine/world3d.ts`)**: Tuned FBM cloud shade modulation (`0.68..1.05` → `0.56..1.08`, cool indigo tint `0.40`) for richer cinematic storm-sky breathing across the open snowfield (`26-desktop-cloud-shadows-panorama.png`).

---

### 4. Side-by-Side Performance, Balance, PWA & Leak Audit: v6.0 vs v7.0

- **Production Build (`npm run build`)**: **`0` TypeScript errors, `0` Vite chunk size warnings**, built in `622ms` (`index-DwZ2lIHm.js` `142.13 kB`, `ui-hud-BRjOFdGl.js` `113.34 kB`, `engine-3d-BIguuNPs.js` `369.26 kB`, `three-vendor-2lHbACn7.js` `528.37 kB`, CSS `50.49 kB`).
- **Monte Carlo Regression (`node scripts/balance-sim.mjs`, 360 runs in `0.71s`)**: **ALL 6/6 TARGET BANDS PASS** (Normal Passive `0.0%`, Normal Balanced `82.9%`, Normal Optimal `100.0%`, Extreme Balanced `40.0%`, Extreme Optimal `94.3%`, Endless Optimal `199.0h`, Daily Seed `BLZ-1214-801E` deterministic `30/30` unique).
- **Playwright Chrome Metal/WebGL2 (`node scripts/qa.mjs`)**: **37/37 screenshots PASS, `0` console errors, `0` page errors, `0` WebGL/shader warnings**.

| Viewport & Scene | v6.0 Draw Calls | v7.0 Draw Calls | Δ Calls | v6.0 FPS | v7.0 FPS | v7.0 Geoms | v7.0 Textures |
|---|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 93 | **93** | `0` | 58 | **56** | 66 | 22 |
| Mobile `02-mobile-outdoor-scavenge` | 86 | **86** | `0` | 50 | **46** | 81 | 25 |
| Mobile `03-mobile-indoor-cutaway` *(lived-in)* | 77 | **79** | `+2` | 50 | **46** | 83 | 27 |
| Mobile `04b-mobile-lv4-ai-jobs` | 94 | **98** | `+4` | 48 | **46** | 96 | 33 |
| Mobile `06-mobile-victory-heli` | 140 | **141** | `+1` | 45 | **50** | 124 | 40 |
| Mobile `17-mobile-compass-settings` *(v7.0 drawer)* | 97 | **98** | `+1` | 60 | **50** | 124 | 40 |
| Mobile `23-mobile-survival-log` *(new v7.0)* | — | **100** | — | — | **50** | 125 | 41 |
| Desktop `08-desktop-outdoor` | 96 | **96** | `0` | 58 | **56** | 79 | 24 |
| Desktop `09d-desktop-lv4-4npcs` *(lived-in)* | 100 | **104** | `+4` | 45 | **48** | 113 | 35 |
| Desktop `10-desktop-victory` *(peak)* | 153 | **153** | **`0`** | 45 | **53** | 127 | 39 |
| Desktop `21-desktop-day3-lightning-sparks` | 131 | **131** | `0` | 52 | **50** | 131 | 40 |
| Desktop `24-desktop-husky-bark-wolf` *(new v7.0)* | — | **99** | — | — | **56** | 132 | 41 |
| Desktop `25-desktop-husky-hearth-livedin` *(new v7.0)* | — | **93** | — | — | **54** | 132 | 42 |
| Desktop `26-desktop-cloud-shadows-panorama` *(new v7.0)* | — | **135** | — | — | **54** | 132 | 42 |
| Desktop `27-desktop-survival-log-modal` *(new v7.0)* | — | **134** | — | — | **54** | 132 | 42 |

*Peak draw calls across all 37 scenes: **`153 < 175` budget** (`+0` over v6.0 peak `153`!).*

**Automated v7.0 Subsystem Audits**:
- **3-Cycle Full-Feature `restart()` Geometry & Texture Leak Audit** (including `adoptSledDog()`, bark deterrence, lived-in cutaway, log modal open/close, lightning, random events, photo mode, flare, boarding & endless):
  - **Geometries**: **`130 → 130 → 130` (`delta = 0`)**
  - **Textures**: **`41 → 41 → 41` (`texDelta = 0`)** — **0 geometry leaks & 0 texture leaks**!
  - **Active Cycle Draw Calls**: steady at **`138 / 138 / 138`**.
- **PWA Manifest & Service Worker Audit**: `/manifest.webmanifest` `200 OK` (`display: standalone`, `2` maskable SVG icons), `/sw.js` `200 OK` (`Cache-Control: no-cache, must-revalidate`), `/icon-192.svg` `200 OK`, `navigator.serviceWorker` registered cleanly (`swRegCount = 1`, `0` console errors).
- **5180 Garden Games Hub (`11-hub-5180-frostfall-card.png`)**: `6/6` cards intact; `frostfall-3d` renders **`3D 旗舰 v7.0 · 热门直连`**, tags **`极地雪橇犬 / 流云光影 / PWA离线`**, and **`勋章 7/12 · 118.4h · 8,240 分 · 4人存活`**.

---

### 5. Live Server Status & Sprint 8 v8.0 Handoff
- **Live Server (`5187`)**: Truly detached Node static server (`PPID 1`, PID `35583`, tracked in `server.pid` & `.serve-5187.pid`) listening on `http://0.0.0.0:5187`, verified `HTTP/1.1 200 OK` on `/` (`index-DwZ2lIHm.js`), `/manifest.webmanifest`, `/sw.js`, and `/icon-192.svg`.
- **Hub Server (`5180`)**: Untouched live process serving updated `public/app.js` v7.0 card & stats sync (`5179–5186` & `47635` untouched).
- **Sprint 8 — v8.0 Next-Horizon Ideas**:
  - **Interactive Husky Petting & Fetch Toy**: Tap the husky indoors or outdoors for a morale boost (`+warmth` / joyful spin) and let the husky sniff out nearby buried supply caches in whiteout visibility.
  - **Dynamic Aurora Reflection & Frost-Rim Post Pass**: Subtle ice-crystal refraction on the screen frost vignette and faint aurora bounce light on snow slopes during Polar Night Endless waves (`72h+`).
  - **Exportable Run Replay / Survival Chronicle Card**: Combine the 72h Survival Log milestones onto the back/extended layout of the Canvas 2D Survival Postcard PNG for sharing full story arcs.

---

## Sprint 8 — v8.0: Polar Aurora Snow-Slope Bounce Lighting, Dynamic Frost-Crystal Rim, Interactive Husky Petting & Buried Cache Treasure Hunts, 72h Chronicle Share Card & Desktop Pause/Shortcuts (2026-12-14)

### 1. Pre-Sprint Real-Device v7.0 WebGL Visual & UX Audit (Top 3 Shortcomings Targeted)
Frame-by-frame inspection of 8 latest v7.0 Playwright Chrome Metal/WebGL2 screenshots (`07-mobile-defeat-frozen`, `15-desktop-endless-wave`, `16-mobile-share-card`, `23-mobile-survival-log`, `24-desktop-husky-bark-wolf`, `25-desktop-husky-hearth-livedin`, `26-desktop-cloud-shadows-panorama`, `27-desktop-survival-log-modal`) surfaced the **Top 3 cinematic & UX gaps** targeted in Sprint 8:
1. **Flat Monochrome Polar Night Snow Slopes & Understated Hypothermia Rim (`15`, `26`)**: Outside the orange furnace/brazier melt rings, snowfields during Day 3 (`-90°C`) and Endless Polar Night (`-121°C` Wave 1) read as uniform slate-blue without luminous aurora bounce light flowing across drifts, while low body warmth lacked crisp crystalline frost-needle viewport edge feedback.
2. **Husky Companion Lacked Direct Petting Agency & Snowfield Discovery Loop (`24`, `25`)**: Adopted Arctic Husky "风雪" only barked at wolves or napped indoors—players could not tap/pet it for tactile joy + morale/warmth feedback, nor did it actively sniff out buried snowfield supply caches during low-visibility storms.
3. **Stale `v6.0` Postcard Stamps, Single-Layout Share Card & Missing New-Run / Pause Ergonomics (`16`, `23`, `27`)**: `16-mobile-share-card.png` still stamped `v6.0` and offered only a `1080×1350` summary without the 72h Survival Log timeline; new players lacked a non-intrusive 3-step opening guide, and desktop players lacked a `P`/`Esc` glassmorphic pause menu and unified shortcut legend (`Space/E`, `C`, `M`, `K`, `L`, `P/Esc`).

---

### 2. Delivered v8.0 Features by Module (Director + 4 Parallel Specialist Subagents)

| Module | Owner | Sprint 8 v8.0 Upgrades |
|---|---|---|
| `src/types.ts` + `src/config.ts` | Director | Locked v8.0 contracts: `BuriedCacheState`, `BURIED_CACHE_SPEC`, `BURIED_CACHE_BLUEPRINTS` (3 outer-snowfield spots), `SledDogBehavior` (`'pet_joy' | 'sniff_cache'`), `SledDogState` (`petJoyTimer`, `petCooldown`, `petCount`, `targetCacheId`, `cachesFound`), `OnboardingState`, `ONBOARDING_SPEC`, `ShareCardLayout` (`'compact' | 'chronicle'`), `paused`, `RunMetrics` (`cachesDug`, `dogPets`), `'pet_sled_dog' | 'dig_cache'` actions, `'dog_happy' | 'cache_sniff' | 'snow_dig'` events |
| `src/engine/world3d.ts` + `src/engine/weather3d.ts` + `src/engine/characters3d.ts` | Subagent A + Director | **GLSL Polar Aurora Snow-Slope Bounce Lighting (`+0` Draw Calls)**: flowing emerald-teal (`#24f5c7`) + polar-violet (`#a361ff`) curtain bounce shimmer in `world3d.ts` ground shader synced via `weather3d.ts` `getAuroraBounceParams()`, vivid during Day 3 night & Endless `72h+` waves and strictly attenuated inside bunker & warm melt rings. **Pooled Buried Supply Caches (`<= +3` Draw Calls active, `0` once dug)**: 3-slot `InstancedMesh` snow mounds + protruding tilted metal crates + custom GLSL indicator rings (ice-cyan undiscovered → luminous amber-gold treasure ring when sniffed) + raycastable hitboxes + celebratory parabolic flying-crate bursts on `snow_dig`. **Husky `'pet_joy'` & `'sniff_cache'` 3D Performances (`+0` Draw Calls)**: 360° joyful spin + vertical hop + high-frequency tail wag + cached `❤️` badge & rose-gold halo; snow-digging paw animation + cached `👃 嗅到补给!` badge & gold aura; clickable `Hitbox_SledDog` |
| `src/game/simulation.ts` + `src/game/audio.ts` | Subagent B | **Interactive Petting & Buried Cache Loop**: indoor/outdoor `pet_sled_dog` (25s cooldown, `+4.5` player / `+3.5` survivor warmth lift, survival log entry, 0 Monte Carlo regression); passive `10m` husky `sniff_cache` discovery + `dig_cache` high-value coal/meds/food/wood loot with safe backpack→stockpile overflow. **3-Step Onboarding & Pause Freeze**: auto-checked `① 采木煤 → ② 回屋添火 → ③ 坚守72h迎救援` (auto-dismisses at `45s` or `4.5s` post-completion); `togglePause()` freezes simulation time, cold drain, and hazards. **Procedural Web Audio (`0` Node Leaks)**: `dog_happy` double rising yip + sparkle bell, `snow_dig` snow-scoop crunch + metallic crate clank + loot chime, `cache_sniff` double sniff + ping, and soft Polar Night pentatonic **Aurora Wind-Chime Pad** (`D5/F#5/A5/C#6/E6`) |
| `src/ui/shareCard.ts` + `src/ui/hud.ts` + `src/style.css` + `public/sw.js` + `garden-games-hub/public/app.js` | Subagent C + Director | **Dual-Layout Offline Canvas 2D Share Card**: fixed `v6.0 → v8.0` stamps; top segmented switcher between `精简明信片 (1080×1350)` and `72h 编年史长卡 (1080×1720)` drawing up to 6 curated `HH:MM` survival log timeline entries with tone-colored spine dots, Web Share API & PNG download. **Dynamic SVG/CSS Crystalline Frost-Rim Vignette (`0` WebGL Draw Calls)**: transparent `>55%`, gradual edge frost `<45%`, sharp ice-crystal needles `<35%` + gentle icy breathing `<25%` (`pointer-events: none`, >85% central viewport clear). **Non-Intrusive Onboarding Capsule, Glassmorphic `#pause-modal`, Desktop-Only Shortcuts Bar & Gold Compass Diamonds**. Upgraded `public/sw.js` to **`frostfall-3d-v8.0.0`** (Network-First HTML/SW/manifest) and synced `5180` hub card to **`3D 旗舰 v8.0 · 热门直连`** (`极光雪原 / 雪犬寻宝 / 编年史战绩卡`) |
| `src/main.ts` + `scripts/qa.mjs` | Director + Subagent D | Wired desktop shortcuts (`Space/E`, `C/V/Tab`, `M`, `K`, `L`, `P/Esc`), clickable `'sled_dog'` & `'buried_cache'` raycasts, aurora bounce sync, v8.0 QA hooks (`petSledDog`, `revealBuriedCache`, `digNearestCache`, `togglePause`, `dismissOnboarding`, `setShareCardLayout`, `getAuroraDebug`), and expanded `scripts/qa.mjs` to **42 Chrome Metal/WebGL2 screenshots** + PWA v8.0 + 3-cycle leak audit |

---

### 3. Visual Review Findings & Root-Cause Fixes Applied During Sprint 8
Frame-by-frame inspection of all newly rendered v8.0 Chrome Metal/WebGL2 screenshots caught and resolved 3 real visual polish defects before sign-off:
1. **Buried Cache Gold Ring Blowing Out to Pale Cyan-White (`src/engine/world3d.ts`, `28-desktop-husky-sniff-cache.png`)**: `THREE.AdditiveBlending` over blue twilight snow pushed gold RGB past `1.0` into pale cyan-white. Switched `BuriedCacheIndicatorRings` to `THREE.NormalBlending` with rich amber-gold (`vec3(0.98, 0.60, 0.06)` → `vec3(1.0, 0.88, 0.34)`), producing a crisp luminous treasure ring.
2. **Polar Night Aurora Snow Bounce Subtle Under Thick Endless Fog (`src/engine/world3d.ts`, `src/style.css`, `30-desktop-aurora-frost-rim.png`)**: Boosted snow-slope aurora bounce diffuse/emissive saturation (`0.14/0.21` → `0.24/0.44`) and `.frost-rim-needles` glow so emerald-teal/violet aurora bands and perimeter ice needles read unmistakably against `-119°C` whiteout while still yielding 100% to warm orange melt rings.
3. **`1080×1720` Chronicle Long Card Timeline Clipped Below Preview Fold (`src/style.css`, `31-mobile-chronicle-share-card.png`)**: `.share-card-canvas.is-chronicle { max-height: none; width: 100%; }` pushed the new 6-entry 72h Chronicle timeline below the modal scroll area. Changed chronicle preview to `width: auto; max-width: 100%; max-height: min(46dvh, 385px); object-fit: contain;` (and `min(50dvh, 435px)` desktop), revealing the entire `1080×1720` card + full 6-entry timeline cleanly above the action buttons.

---

### 4. Side-by-Side Performance, Balance, PWA & Leak Audit: v7.0 vs v8.0

- **Production Build (`npm run build`)**: **`0` TypeScript errors, `0` Vite chunk size warnings**, built in `632ms` (`index-yNXSIZd0.js` `156.20 kB`, `ui-hud-CZiDcXhe.js` `134.80 kB`, `engine-3d-CLvv9931.js` `389.47 kB`, `three-vendor-DU_o7CrI.js` `528.38 kB`, CSS `56.74 kB`).
- **Monte Carlo Regression (`node scripts/balance-sim.mjs`, 360 runs in `0.72s`)**: **ALL 6/6 TARGET BANDS PASS** (Normal Passive `0.0%`, Normal Balanced `82.9%`, Normal Optimal `100.0%`, Extreme Balanced `40.0%`, Extreme Optimal `94.3%`, Endless Optimal `199.0h`, Daily Seed `BLZ-1214-801E` deterministic `30/30` unique).
- **Playwright Chrome Metal/WebGL2 (`node scripts/qa.mjs`)**: **42/42 screenshots PASS, `0` console errors, `0` page errors, `0` WebGL/shader warnings**.

| Viewport & Scene | v7.0 Draw Calls | v8.0 Draw Calls | Δ Calls | v7.0 FPS | v8.0 FPS | v8.0 Geoms | v8.0 Textures |
|---|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 93 | **96** | `+3` *(3 buried cache pools)* | 56 | **54** | 70 | 22 |
| Mobile `02-mobile-outdoor-scavenge` *(onboarding)* | 86 | **89** | `+3` | 46 | **50** | 85 | 25 |
| Mobile `03-mobile-indoor-cutaway` | 79 | **82** | `+3` | 46 | **41** | 87 | 27 |
| Mobile `06-mobile-victory-heli` | 141 | **144** | `+3` | 50 | **41** | 128 | 40 |
| Mobile `16-mobile-share-card` *(v8.0 compact)* | 141 | **143** | `+2` | 50 | **56** | 128 | 40 |
| Mobile `31-mobile-chronicle-share-card` *(new v8.0)* | — | **102** | — | — | **56** | 129 | 42 |
| Desktop `08-desktop-outdoor` *(onboarding)* | 96 | **99** | `+3` | 56 | **54** | 83 | 24 |
| Desktop `10-desktop-victory` *(peak)* | 153 | **156** | **`+3`** | 53 | **56** | 131 | 39 |
| Desktop `24-desktop-husky-bark-wolf` | 99 | **103** | `+4` | 56 | **60** | 136 | 42 |
| Desktop `25-desktop-husky-hearth-livedin` | 93 | **96** | `+3` | 54 | **60** | 136 | 43 |
| Desktop `28-desktop-husky-sniff-cache` *(new v8.0)* | — | **106** | — | — | **60** | 136 | 43 |
| Desktop `29-desktop-husky-pet-joy` *(new v8.0)* | — | **103** | — | — | **46** | 136 | 44 |
| Desktop `30-desktop-aurora-frost-rim` *(new v8.0)* | — | **127** | — | — | **52** | 136 | 45 |
| Desktop `32-desktop-pause-and-shortcuts` *(new v8.0)* | — | **100** | — | — | **52** | 136 | 45 |

*Peak draw calls across all 42 scenes: **`156 < 175` budget** (aurora bounce `+0` DC, frost-crystal rim `+0` WebGL DC, husky pet/sniff `+0` DC, buried caches `+3` DC active / `+0` once dug).*

**Automated v8.0 Subsystem Audits**:
- **3-Cycle Full-Feature `restart()` Geometry & Texture Leak Audit** (including `petSledDog`, `revealBuriedCache`, `digNearestCache`, `togglePause`, `openShareCard('chronicle')`, husky bark, lived-in cutaway, log modal, lightning, random events, photo mode, flare, boarding & endless):
  - **Geometries**: **`134 → 134 → 134` (`delta = 0`)**
  - **Textures**: **`42 → 42 → 42` (`texDelta = 0`)** — **0 geometry leaks & 0 texture leaks**!
  - **Active Cycle Draw Calls**: steady at **`143 / 143 / 143`**.
- **PWA Manifest & Service Worker Audit**: `/manifest.webmanifest` `200 OK`, `/sw.js` `200 OK` (`Cache-Control: no-cache, must-revalidate`, `frostfall-3d-v8.0.0`), `swRegCount = 1`, `0` console errors.
- **5180 Garden Games Hub (`11-hub-5180-frostfall-card.png`)**: `6/6` cards intact; `frostfall-3d` renders **`3D 旗舰 v8.0 · 热门直连`**, tags **`极光雪原 / 雪犬寻宝 / 编年史战绩卡`**, and synced v8.0 stats.

---

### 5. Live Server Status & Sprint 9 v9.0 Handoff
- **Live Server (`5187`)**: Truly detached Node static server (`PPID 1`, PID `69398`, tracked in `server.pid` & `.serve-5187.pid`) listening on `http://0.0.0.0:5187`, verified `HTTP/1.1 200 OK` on `/` (`index-yNXSIZd0.js`), `/manifest.webmanifest`, `/sw.js` (`frostfall-3d-v8.0.0`), and `/icon-192.svg`.
- **Hub Server (`5180`)**: Untouched live process serving updated `public/app.js` v8.0 card & stats sync (`5179–5186` & `47635` untouched).
- **Sprint 9 — v9.0 Next-Horizon Ideas**:
  - **Dynamic Blizzard Snow-Accumulation Roof Drifts & Chimney Sparks**: Real-time roof snow thickness that melts back dynamically as the furnace Lv.1–4 heats up, plus glowing wind-swept chimney embers visible from afar.
  - **Interactive Survivor Dialogue & Morale Banter**: Short contextual speech bubbles indoors during blizzards, husky petting, and Hour-66 flare launch so every rescued survivor feels even more alive.
  - **Quick-Save / Resume Run Persistence (`localStorage`)**: Optional auto-checkpoint every 6 in-game hours so mobile PWA players can resume an interrupted 72h or Endless run cleanly.

---

## Sprint 9 — v9.0: Dynamic Roof Snow-Melt GLSL & Chimney Embers, Zero-Draw-Call Indoor Survivor Banter Bubbles, Frictionless Auto-Checkpoint & Page-Reload Resume (2026-12-14)

### 1. Pre-Sprint Real-Device v8.0 WebGL Visual & UX Audit (Top 3 Shortcomings Targeted)
Frame-by-frame inspection of 7 latest v8.0 Playwright Chrome Metal/WebGL2 screenshots (`01-mobile-title`, `06-mobile-victory-heli`, `08-desktop-outdoor`, `25-desktop-husky-hearth-livedin`, `28-desktop-husky-sniff-cache`, `30-desktop-aurora-frost-rim`, `32-desktop-pause-and-shortcuts`) surfaced the **Top 3 visual & UX gaps** targeted in Sprint 9:
1. **Static Flat Monochrome Roof Snow Slab & Missing Far-Distance Hearth Presence (`01`, `08`, `28`, `30`)**: Even with a Lv.4 furnace burning at `90%` fuel (`+23°C` indoors in `30`), the closed shelter roof rendered as a uniform flat blue-white block with 5 static oval ridge blobs and zero visible chimney embers—lacking dynamic blizzard snow thickening, radial/ridge furnace melt revealing dark timber shingles / riveted cold-steel roof panels + wet specular rim, soft eaves thermal mist, or glowing wind-swept chimney sparks across the `112×112` snowfield.
2. **Silent Indoor Survivors Despite Rich Lived-In Interior (`25`)**: All 4 survivors (`老陈`, `小林`, `阿梅`, `老周`) performed automated work cycles inside the Lv.4 shelter with overhead job icons, yet never voiced personality-driven contextual banter during blizzards, furnace stoking, husky petting, rescue arrivals, Hour-66 flare launch, or Endless waves.
3. **No Mid-Run Auto-Checkpoint / Page-Reload Resume & Minor HUD Overlap Blemishes (`01`, `08`, `30`, `32`)**: Refreshing or backgrounding mobile PWA/desktop browsers lost an entire 72h or Endless run; `#pause-modal` lacked a manual quick-save trigger; and visual review also caught two minor HUD overlaps (`30` right-edge off-screen alert pills colliding horizontally, and `08` top toast touching the bottom edge of `.onboarding-capsule`).

---

### 2. Delivered v9.0 Features by Module (Director + 4 Parallel Specialist Subagents)

| Module | Owner | Sprint 9 v9.0 Upgrades |
|---|---|---|
| `src/types.ts` + `src/config.ts` + `src/prng.ts` + `src/storage.ts` | Director | Locked v9.0 shared contracts: `RoofMeltDebugInfo`, `SurvivorBanterTrigger`, `SurvivorBanterItem`, `CheckpointMeta`, `FrostfallCheckpointV1`, `CHECKPOINT_SPEC` (`frostfall_3d_checkpoint_v1`, `version: 1`, `autoSaveIntervalHours: 6`), `SURVIVOR_BANTER_SPEC` + curated ≤12-char Chinese personality lines for `老陈`/`小林`/`阿梅`/`老周`, `createStatefulMulberry32()` (`getState`/`setState`), and schema-validated `saveCheckpoint`/`loadCheckpoint`/`getCheckpointMeta`/`clearCheckpoint` with silent discard on corrupt/incompatible JSON |
| `src/engine/bunker3d.ts` | Subagent A + Director | **Dynamic Roof Snow Thickness & Radial/Ridge Furnace Melt GLSL (`+0` Draw Calls)**: customized `onBeforeCompile` shader (`frostfall-roof-snow-melt-v9`) on instanced roof snow slopes + chimney collar cap with uniforms `uTime`, `uMeltRadius`, `uMeltIntensity`, `uSnowThickness`, `uFurnaceTier`, `uChimneyPos`, `uCutawayOpacity`, `uStokeFlare`, `uStormIntensity`; physically thickens snow under storms (`-25°C → -100°C+`), melts organically around chimney & ridge line revealing weathered dark timber shingles (`Lv1–2`) → riveted standing-seam steel (`Lv3–4`) with glistening wet melt edge, dynamically shrinks melted ridge blobs, and integrates cleanly with roof cutaway. **Soft Eaves Thermal Mist (`+1` Draw Call active, `0` cutaway/cold)**: 16-slot pooled `InstancedMesh` reusing `softGlowTex`. **Far-Visible Wind-Swept Chimney Sparks (`+0` Draw Calls)**: fixed stray reset loops in `updateSignalFlare()` that previously wiped spark pools each frame, upgraded to 64 delicate amber-orange glowing embers drifting downwind. Added `getRoofMeltDebug()` & `reset()` with `0` runtime allocations |
| `src/game/simulation.ts` + `src/game/audio.ts` | Subagent B | **Complete Deterministic Checkpoint Engine**: switched to `StatefulPrng` preserving bit-identical Monte Carlo balance; implemented `serializeCheckpoint()` & `restoreCheckpoint(cp)` preserving difficulty, daily seed, PRNG state, hours, weather, stockpile, backpack, facilities Lv1–4, radio tower, sled, 4 braziers, all 2–4 survivors, sled dog "风雪", buried caches, radar station, windows, cold-front/icequake/wolves, distress, events, survival log, onboarding, metrics, and all 34 internal timers/schedules + 6h `consumeAutoSaveDue()`. **Contextual Survivor Banter State Machine**: triggers on `blizzard`, `stoke`, `pet_dog`, `rescue`, `flare`, `endless`, and indoor `ambient` with global/per-survivor cooldowns, max 2 active, live position tracking, and `triggerBanter()` QA hook. **Procedural Audio (`0` Node Leaks)**: added warm crystal `save_chime` (`playSaveChime()`) and soft woody `banter_pop` SFX with strict `onended` cleanup |
| `src/ui/hud.ts` + `src/ui/shareCard.ts` + `src/style.css` + `public/sw.js` + `garden-games-hub/public/app.js` | Subagent C + Director | **Title One-Tap Resume Card**: `#title-resume-row` displaying `▶ 继续上次坚守 · Day X HH:MM (模式)` + `×` clear button (`44px` touch targets, `0` overlap on `390×844` & `1280×800`). **Pause Manual Save**: `💾 立即存档` inside `#pause-modal` with inline `已保存 · Day X HH:MM` micro-pill. **Indoor Banter DOM Pool (`0` WebGL Draw Calls)**: fixed 2-slot reusable frosted amber-glass speech bubbles projected from 3D world coords, visible strictly when cutaway open & survivor awake, auto-clamped below HUD with anti-overlap separation. **v8.0 Audit Fixes**: 3-pass same-side edge-arrow vertical de-overlap (`30`), clean toast clearance below onboarding capsule (`08`), and updated `v9.0` stamps in title/drawer/shareCard. Upgraded `public/sw.js` to **`frostfall-3d-v9.0.0`** (strict Network-First HTML/SW/manifest) and synced `5180` hub card to **`3D 旗舰 v9.0 · 热门直连`** (`断点续玩 / 角色对话 / 屋顶融雪`) |
| `src/main.ts` + `scripts/qa.mjs` | Director + Subagent D | Wired 6h auto-save, pause auto-save, `visibilitychange(hidden)` / `pagehide` auto-save, victory/defeat/restart auto-clear, skip-dive resume camera snap, zero-allocation banter projection, v9.0 QA hooks (`saveCheckpointNow`, `getCheckpointMeta`, `resumeCheckpoint`, `clearCheckpoint`, `triggerBanter`, `getRoofMeltDebug`), and expanded `scripts/qa.mjs` to **47 Chrome Metal/WebGL2 screenshots** + real `page.reload()` checkpoint restore + corrupt JSON + 3-cycle leak audit |

---

### 3. Visual Review Findings & Root-Cause Fixes Applied During Sprint 9
Frame-by-frame inspection of all newly rendered v9.0 Chrome Metal/WebGL2 screenshots caught and resolved 1 real visual polish defect before sign-off:
1. **Oversized White-Clipped Chimney Spark Octahedrons (`src/engine/bunker3d.ts`, initial `33`/`34`/`36`/`37`)**: Base `OctahedronGeometry(0.145)` multiplied by `baseScale` up to `2.4` and additive `uBoost` up to `5.55` caused overlapping chimney sparks to merge into a jagged white-yellow polygonal ribbon. Reduced geometry radius to `0.058`, dialed `baseScale` (`0.65..1.54`) and `uBoost` (`1.48..2.47`, opacity capped `0.84`), widened wind dispersion & gust curl, and shifted the palette to rich incandescent amber-gold / ember-orange / crimson-orange — verified in re-captured `08`, `33`, `34`, and `36` as crisp dancing embers floating naturally through the chimney smoke.

---

### 4. Side-by-Side Performance, Balance, Reload Persistence, PWA & Leak Audit: v8.0 vs v9.0

- **Production Build (`npm run build`)**: **`0` TypeScript errors, `0` Vite chunk size warnings**, built in `617ms` (`index-DLBuoxos.js` `168.35 kB`, `ui-hud-BAUCckpu.js` `141.99 kB`, `engine-3d-DIYBPRPI.js` `413.10 kB`, `three-vendor-DU_o7CrI.js` `528.38 kB`, CSS `59.85 kB`).
- **Monte Carlo Regression (`node scripts/balance-sim.mjs`, 360 runs in `0.71s`)**: **ALL 6/6 TARGET BANDS PASS** (Normal Passive `0.0%`, Normal Balanced `82.9%`, Normal Optimal `100.0%`, Extreme Balanced `40.0%`, Extreme Optimal `94.3%`, Endless Optimal `199.0h`, Daily Seed `BLZ-1214-801E` deterministic `30/30` unique).
- **Playwright Chrome Metal/WebGL2 (`node scripts/qa.mjs`)**: **47/47 screenshots PASS, `0` console errors, `0` page errors, `0` WebGL/shader warnings**.

| Viewport & Scene | v8.0 Draw Calls | v9.0 Draw Calls | Δ Calls | v8.0 FPS | v9.0 FPS | v9.0 Geoms | v9.0 Textures |
|---|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 96 | **97** | `+1` *(eaves mist)* | 54 | **60** | 72 | 22 |
| Mobile `02-mobile-outdoor-scavenge` | 89 | **89** | `0` | 50 | **48** | 87 | 25 |
| Mobile `03-mobile-indoor-cutaway` | 82 | **82** | `0` | 41 | **42** | 89 | 27 |
| Mobile `06-mobile-victory-heli` | 144 | **144** | `0` | 41 | **39** | 130 | 40 |
| Mobile `36-mobile-title-resume-card` *(new v9.0)* | — | **97** | — | — | **56** | 72 | 22 |
| Mobile `37-mobile-resumed-run` *(new v9.0)* | — | **110** | — | — | **56** | 91 | 23 |
| Desktop `08-desktop-outdoor` | 99 | **99** | `0` | 54 | **58** | 85 | 24 |
| Desktop `10-desktop-victory` *(peak)* | 156 | **157** | **`+1`** | 56 | **56** | 133 | 39 |
| Desktop `25-desktop-husky-hearth-livedin` | 96 | **96** | `0` | 60 | **60** | 138 | 43 |
| Desktop `30-desktop-aurora-frost-rim` *(de-overlapped)* | 127 | **128** | `+1` | 52 | **50** | 138 | 45 |
| Desktop `32-desktop-pause-and-shortcuts` *(manual save)* | 100 | **102** | `+2` | 52 | **60** | 138 | 45 |
| Desktop `33-desktop-roof-snow-cold` *(new v9.0)* | — | **110** | — | — | **56** | 138 | 45 |
| Desktop `34-desktop-roof-melt-lv4-sparks` *(new v9.0)* | — | **126** | — | — | **50** | 138 | 45 |
| Desktop `35-desktop-survivor-banter-indoor` *(new v9.0)* | — | **91** | — | — | **56** | 138 | 45 |

*Peak draw calls across all 47 scenes: **`157 < 175` budget** (`+1` over v8.0 peak `156`; roof melt shader `+0` DC, chimney embers `+0` DC, eaves thermal mist `+1` DC when closed, survivor banter bubbles `+0` WebGL DC).*

**Automated v9.0 Subsystem & Reload Persistence Audits**:
- **Roof Dynamic Snow vs Lv4 Melt Audit (`33` vs `34`)**: Cold Lv1 (`-91°C`) `snowThickness = 0.994`, `meltRadius = 1.323`, `meltIntensity = 0.607`, `chimneySparksActive = 18` → Hot Lv4 Stoked (`+18°C` indoor, `heatOutput = 1.0`, `stokeFlare = 0.782`) `meltRadius = 4.448` (`+3.125`), `meltIntensity = 1.0`, `eavesMistActive = true`, `chimneySparksActive = 64`.
- **Indoor Survivor Banter Audit (`35`)**: `2` visible amber-glass bubbles (`老陈：炉压稳住了，别怕` & `小林：热汤出锅，快暖暖！`), `overlap = false`, both strictly below top HUD (`top = 255.2px / 333.9px >= 85px`), `0` WebGL draw calls added (`93 → 92`), and closing the roof (`cutaway = 0`) immediately hid both bubbles (`opacity = 0, hiddenClass = true`).
- **Real `page.reload()` Checkpoint Persistence & Restore Audit (`36` → `37`)**:
  - Pre-reload mid-run state: `Day 2`, `35.18h`, `normal`, stockpile `{coal:18, wood:1, food:10, meds:5}`, facilities `{furnace:2, walls:1, beds:1, radioTower:false, sled:true}`, `sledBuilt:true`, `sledDogAdopted:true`, `survivorsCount:3`, `survivalLogLen:10`.
  - After real `page.reload()`: title screen rendered `#title-resume-row` (`▶ 继续上次坚守 · Day 2 11:14 (标准 72h)`), `44px × 44px` touch targets, `0` overflow/overlap on `390×844`.
  - Clicking `#btn-resume-checkpoint` skipped opening dive and restored `100%` exact state (`35.31h`, `18/1/10/5` stockpile, identical facilities, `sledBuilt:true`, `sledDogAdopted:true`, `3` survivors, `10` log entries).
  - Verified auto-clear on `restart()` & `forceVictory()` (`meta = null, rawKey = null`) and corrupt `{bad json` reload resilience (`0` errors, corrupt key auto-cleaned).
- **3-Cycle Full-Feature `restart()` Geometry & Texture Leak Audit** (including `triggerBanter`, `saveCheckpointNow`, `clearCheckpoint`, `getRoofMeltDebug`, husky pet/sniff/dig, pause, chronicle card, flare, boarding & endless):
  - **Geometries**: **`121 → 121 → 121` (`delta = 0`)**
  - **Textures**: **`36 → 36 → 36` (`texDelta = 0`)** — **0 geometry leaks & 0 texture leaks**!
  - **Active Cycle Draw Calls**: `137 / 121 / 121`.
- **PWA Manifest & Service Worker Audit**: `/manifest.webmanifest` `200 OK`, `/sw.js` `200 OK` (`Cache-Control: no-cache, must-revalidate`, `frostfall-3d-v9.0.0`), `swRegCount = 1`, `0` console errors.
- **5180 Garden Games Hub (`11-hub-5180-frostfall-card.png`)**: `6/6` cards intact; `frostfall-3d` renders **`3D 旗舰 v9.0 · 热门直连`**, tags **`断点续玩 / 角色对话 / 屋顶融雪`**, and synced v9.0 stats (`勋章 7/12 · 118.4h · 8,240 分`).

---

### 5. Live Server Status & Sprint 10 v10.0 Handoff
- **Live Server (`5187`)**: Truly detached Node static server (`PPID 1`, PID `96451`, tracked in `server.pid` & `.serve-5187.pid`) listening on `http://0.0.0.0:5187`, verified `HTTP/1.1 200 OK` on `/` (`index-DLBuoxos.js`), `/manifest.webmanifest`, `/sw.js` (`frostfall-3d-v9.0.0`), and `/icon-192.svg`.
- **Hub Server (`5180`)**: Untouched live process serving updated `public/app.js` v9.0 card & stats sync (`5179–5186` & `47635` untouched).
- **Sprint 10 — v10.0 Next-Horizon Ideas**:
  - **Interactive Shelter Blueprint / Thermal Heatmap Overlay (`H` / Toggle)**: A sleek optional 1-click tactical thermal-vision overlay visualizing real-time heat flow from the Lv.1–4 furnace & 4 outdoor braziers, cold leaks at cracked windows, and snowfield wind-chill corridors without adding permanent WebGL overhead.
  - **Voice-Tone & Ambient Dynamic Mixing Polish + Custom Run Mutators**: Optional custom challenge modifiers on the title screen (e.g. *Whiteout Marathon*, *Lone Wolfpack*, *Resource Drought*) with score multipliers persisted in checkpoints & Chronicle Share Cards.
  - **In-Game Mini-Timeline Replay Scrub / Rescue Highlight Moments**: Capture 2–3 lightweight milestone snapshots (first Lv.4 forge, husky cache find, Hour-66 flare) into the Chronicle Share Card polaroid strip for an unforgettable v10.0 flagship finale.

---

## Sprint 10 — v10.0 Flagship Tenth Edition: Frostpunk GLSL Thermal Vision (`+0` Draw Calls), Stackable Challenge Mutators with Reload Persistence & 3-Frame Polaroid Film Strip Chronicle Share Card (2026-12-14)

### 1. Pre-Sprint Real-Device v9.0 WebGL Visual & UX Audit (Top 3 Shortcomings Targeted)
Frame-by-frame inspection of 6 latest v9.0 Playwright Chrome Metal/WebGL2 screenshots (`30-desktop-aurora-frost-rim`, `31-mobile-chronicle-share-card`, `33-desktop-roof-snow-cold`, `34-desktop-roof-melt-lv4-sparks`, `35-desktop-survivor-banter-indoor`, `36-mobile-title-resume-card`) surfaced the **Top 3 visual & UX gaps** targeted in Sprint 10:
1. **No Tactical Heat-Flow / Cold-Leak Readability & Desktop Top-Bar Radar/Achievement Collision (`30`, `33`, `34`)**: Even with Lv.4 roof snow melt and 4 outdoor braziers active, players lacked a Frostpunk-style real-time thermal scan to inspect heat cores, metro windbreak insulation, and cracked-window cold leaks at a glance; simultaneously, on desktop (`34`), the `.radar-pill` touched the left edge of the top-center achievement unlock toast and `.radio-choice-card` sat close to right-side edge arrows.
2. **High Vertical Density on Mobile Title Screen & Missing Replayable Risk-Reward Mutators (`36`)**: On `390×844` mobile, the title glass dock had no optional difficulty mutators for veteran replayability, and adding a mutator row required carefully tightening vertical padding/rhythm so 4 mode buttons + 3 mutator pills (`>= 44px`) + `#title-resume-row` + Start/Medals buttons coexist with zero overflow or clipping.
3. **Text-Only Chronicle Share Card & Repetitive Achievement Entries (`31`)**: The `1080×1720` Chronicle long card relied purely on text bullets (with 5 of 6 slots taken by repetitive `解锁成就` entries in QA) rather than capturing real visual memories of the run as a Polaroid film strip alongside prioritized gameplay milestones.

---

### 2. Delivered v10.0 Features by Module (Director + 4 Parallel Specialist Subagents)

| Module | Owner | Sprint 10 v10.0 Upgrades |
|---|---|---|
| `src/types.ts` + `src/config.ts` + `src/storage.ts` | Director | Locked v10.0 shared contracts: `MutatorId` (`'whiteout_marathon' \| 'wolfpack_frenzy' \| 'resource_drought'`), `MutatorDef`, `MUTATOR_ORDER`, `MUTATOR_DEFS`, `computeMutatorScoreMult`, `ThermalVisionDebugInfo`, `THERMAL_VISION_SPEC` (`0.35s`), `HighlightSlotKind`, `HighlightSnapshot`, `HIGHLIGHT_SNAPSHOT_SPEC` (`320×200` JPEG `0.78`, max 3), `'thermal_toggle' \| 'polaroid_snap'` events, `sanitizeMutators()`, and backward-compatible v9→v10 `loadCheckpoint()` migration (`mutators ?? []`, `mutatorScoreMult ?? 1`) |
| `src/engine/world3d.ts` + `src/engine/bunker3d.ts` | Subagent A + Director | **Frostpunk GLSL Real-Time Thermal Vision (`+0` WebGL Draw Calls, `0` runtime allocations)**: injected `uThermalVision` (`0.0 → 1.0`) directly into existing ground (`frostfall-ground-melt-v10`), roof (`frostfall-roof-snow-melt-v10`), and interior floor/wall (`frostfall-bunker-interior-thermal-v10`) shaders. Maps cold snowfield to deep cobalt-blue/polar-indigo with 4m/1m tactical isotherm grids; Lv.1–4 furnace & 4 outdoor braziers (`uHeatSources[0..4]`) to rich violet → crimson → fiery orange → incandescent molten gold with concentric isotherm rings; Metro entrance (`uThermalMetro`) to soothing emerald-teal `#10d8a8` windbreak refuge; and broken windows (`uThermalWindows[0..2]`) to high-contrast electric-cyan/ice-white directional cold-draft fan plumes both outdoors (`6.8m`) and indoors (`5.4m`) |
| `src/game/simulation.ts` + `src/game/audio.ts` | Subagent B | **Stackable Challenge Mutators (Default All OFF, 0 Balance Regression)**: `❄️ 极夜白化 (+25%)` (`-6.0°C` temp offset, `+35%` surge duration + extra surge window, `1.12×` storm cold drain), `🐺 群狼环伺 (+25%)` (Hour 12 early wolf unlock, `0.65×` flee timers, `1.08×` speed), `⛽ 物资枯竭 (+30%)` (`-20%` initial stockpile `8/6/4/1`, `1.30×` node respawn); real-time score multiplier stacking up to `1.80×`; 100% persisted in `FrostfallCheckpointV1` across real `page.reload()`. **Zero-Leak Procedural Audio**: added sci-fi low-frequency sonar pulse `thermal_toggle` (`playThermalToggle`) and tactile shutter + film-advance `polaroid_snap` (`playPolaroidSnap`) with strict `onended` disconnect cleanup |
| `src/ui/shareCard.ts` + `src/ui/hud.ts` + `src/style.css` + `public/sw.js` + `garden-games-hub/public/app.js` | Subagent C + Director | **3-Frame Polaroid Film Strip Chronicle Long Card (`1080×1880`)**: renders 1–3 adaptive tilted white-bordered Polaroid photos (`-2.4°/+1.3°/-1.9°`, `HH:MM` film timecode, bottom caption) with cached `HTMLImageElement` decoding, active Challenge Mutator multiplier pill, v10.0 stamps, and improved log curation (caps `解锁成就` to ≤2 of 6 so gameplay milestones shine). **HUD & Audit Fixes**: `#title-mutators-row` (`44px` height pills, live `词条总倍率` readout, zero mobile overlap with `#title-resume-row`), `#btn-thermal-toggle` (`🌡️ 热力`) + pure-DOM `#thermal-legend` (`🔥 热核` / `🛡️ 避风` / `❄️ 漏寒`), desktop `H 热力` shortcut legend, `.radar-pill` truncation + `.has-achievement-banner` toast de-overlap + `.radio-choice-card` edge-arrow avoidance. Upgraded `public/sw.js` to **`frostfall-3d-v10.0.0`** (Network-First HTML/SW/manifest) and synced `5180` hub card to **`3D 旗舰 v10.0 · 热门直连`** (`热力透视 / 挑战词条 / 胶片编年史`) |
| `src/main.ts` + `scripts/qa.mjs` | Director + Subagent D | Wired smooth `0.35s` `smoothstep` thermal transition (`KeyH` + HUD toggle), single reused `320×200` offscreen 2D canvas auto-capturing 3 milestone Polaroids (`facility_or_brazier`, `cache_or_rescue`, `flare_or_victory`) right after `renderer.render()` (`0` WebGL leak, cleared on `restart()`), v10.0 QA hooks (`toggleThermalVision`, `getThermalDebug`, `setMutators`, `toggleMutator`, `getMutators`, `captureHighlightNow`, `getHighlights`), and expanded `scripts/qa.mjs` to **51 Chrome Metal/WebGL2 screenshots** + mutator reload persistence + Polaroid non-black pixel audit + 3-cycle leak audit |

---

### 3. Visual Review Findings & Root-Cause Fixes Applied During Sprint 10
Frame-by-frame inspection of all newly rendered v10.0 Chrome Metal/WebGL2 screenshots caught and resolved **3 concrete visual polish defects** prior to sign-off:
1. **Thermal Vision High-Heat Beige Washout & Faint Outdoor Cold-Leak Plume (`src/engine/world3d.ts`, `src/engine/bunker3d.ts`, initial `38`/`39`)**: Under `ACESFilmicToneMapping` + furnace/brazier additive `PointLight`s, `diffuse * 0.34` + `emissive <= 1.38` pushed overlapping Lv.4 + brazier heat zones toward pale cream and partially drowned out the west broken-window cyan plume. Tuned thermal diffuse down to `0.15–0.16`, deepened the orange-gold ramp (`vec3(0.985, 0.295, 0.035)` → `vec3(1.0, 0.615, 0.085)` → `vec3(1.0, 0.825, 0.265)`), capped emissive at `1.06`, and added a deep icy-cobalt rim + brighter electric-cyan/ice-white fan (`6.8m` outdoor / `5.4m` indoor) for broken windows — verified in re-captured `38` and `39` as unmistakably crisp Frostpunk heat cores with piercing cyan cold-leak plumes.
2. **Top-Center Achievement Banner Overlapping Active `#hud-toast` (`src/ui/hud.ts`, `src/style.css`, initial `38`/`39`)**: Lowering `.achievement-banner` below `.hud-top` placed it directly over `#hud-toast` when a broken-window alert and achievement unlock overlapped. Toggled `.has-achievement-banner` on `#hud-root` to push `#hud-toast` cleanly to `top: +114px` (desktop) / `+158px` (mobile), verified zero collision in re-captured `39`.
3. **Tight Vertical Clearance Between `#thermal-legend` and `.backpack-pill` (`src/style.css`, initial `38`/`39`)**: Raised desktop `.thermal-legend` from `bottom: 58px` to `bottom: 64px` (`10px` clean gap above `.backpack-pill`, `overlapsCenter = false`, `overlapsBackpack = false`).

---

### 4. Side-by-Side Performance, Balance, Reload Persistence, PWA & Leak Audit: v9.0 vs v10.0

- **Production Build (`npm run build`)**: **`0` TypeScript errors, `0` Vite chunk size warnings**, built in `621ms` (`index-dQCRqb7p.js` `177.24 kB`, `ui-hud-DM2RPQ94.js` `154.26 kB`, `engine-3d-fyxMtOGh.js` `438.01 kB`, `three-vendor-DU_o7CrI.js` `528.38 kB`, CSS `63.93 kB`).
- **Monte Carlo Regression (`node scripts/balance-sim.mjs`, 360 runs in `0.71s`)**: **ALL 6/6 TARGET BANDS PASS** (Normal Passive `0.0%`, Normal Balanced `82.9%`, Normal Optimal `100.0%`, Extreme Balanced `40.0%`, Extreme Optimal `94.3%`, Endless Optimal `199.0h`, Daily Seed `BLZ-1214-801E` deterministic `30/30` unique).
- **Playwright Chrome Metal/WebGL2 (`node scripts/qa.mjs`)**: **51/51 screenshots PASS, `0` console errors, `0` page errors, `0` WebGL/shader warnings**.

| Viewport & Scene | v9.0 Draw Calls | v10.0 Draw Calls | Δ Calls | v9.0 FPS | v10.0 FPS | v10.0 Geoms | v10.0 Textures |
|---|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 97 | **97** | `0` | 60 | **56** | 72 | 22 |
| Mobile `02-mobile-outdoor-scavenge` | 89 | **90** | `+1` | 48 | **50** | 87 | 25 |
| Mobile `03-mobile-indoor-cutaway` | 82 | **82** | `0` | 42 | **40** | 89 | 27 |
| Mobile `06-mobile-victory-heli` | 144 | **145** | `+1` | 39 | **43** | 130 | 40 |
| Mobile `31-mobile-chronicle-share-card` *(v10.0 1080×1880)* | 102 | **103** | `+1` | 56 | **60** | 131 | 42 |
| Mobile `36-mobile-title-resume-card` | 97 | **97** | `0` | 56 | **56** | 72 | 22 |
| Mobile `40-mobile-title-mutators-resume` *(new v10.0)* | — | **97** | — | — | **60** | 72 | 22 |
| Mobile `41-mobile-chronicle-polaroid-strip` *(new v10.0)* | — | **136** | — | — | **52** | 109 | 31 |
| Desktop `08-desktop-outdoor` | 99 | **99** | `0` | 58 | **58** | 85 | 24 |
| Desktop `10-desktop-victory` *(peak)* | 157 | **157** | **`0`** | 56 | **52** | 134 | 39 |
| Desktop `34-desktop-roof-melt-lv4-sparks` | 126 | **127** | `+1` | 50 | **50** | 139 | 45 |
| Desktop `35-desktop-survivor-banter-indoor` | 91 | **91** | `0` | 56 | **56** | 139 | 45 |
| Desktop `38-desktop-thermal-outdoor-heatnet` *(new v10.0)* | — | **126** | **`+0` vs off (`128→127`)** | — | **56** | 139 | 45 |
| Desktop `39-desktop-thermal-indoor-cutaway` *(new v10.0)* | — | **101** | **`+0`** | — | **54** | 139 | 45 |

*Peak draw calls across all 51 scenes: **`157 < 175` budget** (**`+0` over v9.0 peak `157`**; Frostpunk Thermal Vision `+0` WebGL DC, pure-DOM legend `+0` DC, Challenge Mutators `+0` DC, Polaroid offscreen capture `+0` WebGL DC).*

**Automated v10.0 Subsystem Audits**:
- **Thermal Vision Audit (`38` & `39`)**: Pressing `KeyH` smoothly transitioned `uThermalVision` `0 → 1` (`blend = 1`, `activeBraziers = 4`, `brokenWindows = 1`, `metroShelterActive = true`), `callsBeforeThermal = 128` → `callsAfterThermal = 127` (**`+0` draw calls**), `#thermal-legend` (`🔥 热核 / 🛡️ 避风 / ❄️ 漏寒`) visible with `overlapsCenter = false, overlapsBackpack = false`, indoor cutaway `cutaway = 1` rendered molten hearth + cyan inward draft at `101` draw calls, and pressing `KeyH` again cleanly returned `blend = 0` & hid `#thermal-legend`.
- **Challenge Mutators & Real `page.reload()` Persistence Audit (`40`)**: Saved checkpoint with `['whiteout_marathon', 'wolfpack_frenzy']` (`mutatorScoreMult = 1.50`), executed real `page.reload()` on `390×844` mobile -> `#title-mutators-row` (`3` pills all `44px` tall) & `#title-resume-row` (`▶ 继续上次坚守 · Day 1 19:01 (标准 72h · 1.50×)`) rendered with `0` overflow (`390×844`) & `0` overlaps; clicking resume restored exact `mutators` and `mutatorScoreMult = 1.5`.
- **3-Frame Polaroid Strip Chronicle Audit (`41`)**: Auto-captured 3 real WebGL JPEGs (`cache_or_rescue` `13.3 KB`, `facility_or_brazier` `21.4 KB`, `flare_or_victory` `15.8 KB`), rendered inside `1080×1880` Chronicle canvas (`rect: 83.5..306.5 × 214.4..602.6`, `0` clipping); pixel audit on all 3 Polaroid frames confirmed non-black vivid scenes (`nonBlackRatio = 0.9999 / 1.0 / 1.0`, `stdDev = 63.3 / 58.6 / 50.6`); `captureHighlightNow()` verified & `restart()` cleared `getHighlights().length === 0`.
- **3-Cycle Full-Feature `restart()` Geometry & Texture Leak Audit** (exercising Thermal Vision, Mutators, `captureHighlightNow`, Chronicle Share Card, Banter, Checkpoint, Husky & Endless every cycle):
  - **Geometries**: **`126 → 126 → 126` (`delta = 0`)**
  - **Textures**: **`37 → 37 → 37` (`texDelta = 0`)** — **0 geometry leaks & 0 texture leaks**!
  - **Active Cycle Draw Calls**: `118 / 118 / 119` (`peak = 119 < 175`).
- **PWA Manifest & Service Worker Audit**: `/manifest.webmanifest` `200 OK`, `/sw.js` `200 OK` (`Cache-Control: no-cache, must-revalidate`, `frostfall-3d-v10.0.0`), `swRegCount = 1`, `0` console errors.
- **5180 Garden Games Hub (`11-hub-5180-frostfall-card.png`)**: `6/6` cards intact; `frostfall-3d` renders **`3D 旗舰 v10.0 · 热门直连`**, tags **`热力透视 / 挑战词条 / 胶片编年史`**, and synced v10.0 stats (`勋章 7/12 · 118.4h · 8,240 分`).

---

### 5. Live Server Status & Sprint 11 v11.0 Handoff
- **Live Server (`5187`)**: Truly detached Node static server (`PPID 1`, PID `26036`, tracked in `server.pid` & `.serve-5187.pid`) listening on `http://0.0.0.0:5187`, verified `HTTP/1.1 200 OK` on `/` (`index-dQCRqb7p.js`, `index-0ASKt3bB.css`), `/manifest.webmanifest`, `/sw.js` (`frostfall-3d-v10.0.0`), and `/icon-192.svg`.
- **Hub Server (`5180`)**: Untouched live process serving updated `public/app.js` v10.0 card & stats sync (`5179–5186` & `47635` untouched).
- **Sprint 11 — v11.0 Next-Horizon Ideas**:
  - **Interactive Thermal Mini-Heatmap in Tactical Compass**: Sync the 2D HUD compass with live thermal vision mode so players spot far-field cold fronts and lit heat corridors at 360° range.
  - **Mutator Mastery Badges & Personal Best Leaderboard per Mutator Combo**: Persist highest score & fastest 72h rescue for `1.80×` Full-Mutator runs into `garden_games_stats_v1['frostfall-3d']` and surface a golden crown stamp on the 5180 Hub card.
  - **In-Run Polaroid Gallery Lightbox & Tap-to-Download**: Let players tap any of the 3 captured Polaroids inside the Chronicle modal or Pause menu to inspect/save individual full-bleed framed snapshots.

---

## Sprint 11 — v11.0 Real-Device Critique & Polish Cycle: Far Arctic Glacier Mountain Skyline (`+1` DC), Thermal Infrared SVG Tactical Compass (`0` WebGL DC), Polaroid Film Lightbox & `640×460` Single-Frame PNG Export, `1.80×` Full-Mutator Grandmaster Crown & Reduced Motion Accessibility (2026-12-14)

### 1. Pre-Sprint Real-Device v10.0 WebGL Visual & UX Audit (Top 3 Shortcomings Targeted)
Frame-by-frame inspection of 6 latest v10.0 Playwright Chrome Metal/WebGL2 screenshots (`08a-desktop-opening-dive`, `34-desktop-roof-melt-lv4-sparks`, `38-desktop-thermal-outdoor-heatnet`, `39-desktop-thermal-indoor-cutaway`, `40-mobile-title-mutators-resume`, `41-mobile-chronicle-polaroid-strip`) identified the **Top 3 visual & UX gaps** targeted in Sprint 11:
1. **Empty Dark Horizon Behind Outer Ruins & Subtle Chimney/Brazier Heat Radiance (`08a`, `34`, `38`)**: Beyond the outer ruined city skyline sat a flat empty void sky during the 3-second opening dive and wide outdoor panoramas, while Lv.2–4 chimneys and lit outdoor braziers lacked rising warm-amber heat-shimmer mist above their flues/tops.
2. **Tactical Compass Disconnected from Frostpunk Thermal Vision (`38`, `39`)**: Toggling `H` / `🌡️ 热力` transformed the entire 3D world into a rich infrared heatmap, yet the top-right pure-SVG Tactical Compass remained in its default dark-slate theme without showing radial heat spots, SE Metro windbreak insulation, or electric ice-cyan cold-leak/cold-front alert arcs.
3. **Static Tiny Polaroids, Missing Reduced-Motion Accessibility & Unpersisted `1.80×` Full-Mutator Mastery (`40`, `41`, `34`)**: Players could not tap captured Polaroids to inspect full-size, snap a live frame manually mid-run, or export an individual `640×460` vintage Polaroid PNG; motion-sensitive/photosensitive players lacked a persisted `减弱震屏 (Reduced Motion)` switch to zero camera shake and soften high-altitude lightning strobes; and clearing a full 3-mutator (`1.80×`) 72h run did not persist mastery records or award a `👑 1.80× 满词条宗师` crown badge on the title screen, Chronicle share card, and `5180` Hub card.

---

### 2. Delivered v11.0 Features by Module (Director + 4 Parallel Specialist Subagents)

| Module | Owner | Sprint 11 v11.0 Upgrades |
|---|---|---|
| `src/types.ts` + `src/config.ts` + `src/storage.ts` | Director | Locked v11.0 contracts: `CompassThermalDebugState`, `PolaroidExportResult`, `HudSettingsState.reducedMotion`, `Frostfall3DStats` backward-compatible mastery fields (`bestMutatorMult`, `bestMutatorScore`, `fullMutatorVictories`), `FULL_MUTATOR_SCORE_MULT = 1.8`, `isFullMutatorCombo()`, `POLAROID_EXPORT_SPEC` (`640×460`), `HUD_SETTINGS_STORAGE_KEY`, and `loadReducedMotionPref()` / `saveReducedMotionPref()` (defaulting from `prefers-reduced-motion: reduce`) |
| `src/engine/world3d.ts` + `src/engine/bunker3d.ts` + `src/engine/weather3d.ts` + `src/ui/compass.ts` | Subagent A + Director | **Far Arctic Glacier Mountain Skyline Ring (`+1` Draw Call ONLY, `0` leaks)**: 360° low-poly serrated glacier ridge ring (`96×6` slices + `26` alpine pinnacle spurs, `1,116` tris) merged into 1 static vertex-colored `BufferGeometry` at `r ≈ 46–66m` (outside `playRadius` & all 3 far landmarks), featuring polar-granite bases → glacier-blue slopes → snow-capped crests (`23–35m` tall in N/NW/NE) with shared `FogExp2` & aurora-teal rim sheen. **Chimney & Brazier Warm Thermal Shimmer (`+0` Draw Calls)**: expanded existing `eavesMistMesh` (`16→24` slots), `brazierHaloMesh` (`4→12` slots), and `UnifiedSteamPool` (`72→80` slots) for soft rising warm-amber heat haze above Lv.2–4 flues & lit braziers. **Reduced Motion Lightning Softening (`weather3d.ts`)**: `setReducedMotion()` + 4th arg on `update()` caps high-altitude lightning pulses at `<= 0.22×` with smooth `0.36s/0.84s` rise/decay & low-pass filter (`0` strobe). **Pure SVG Tactical Compass Infrared Mode (`compass.ts`, `0` WebGL Draw Calls)**: pre-allocated `thermal-layer` synced to `thermalBlend` showing indigo infrared grid, bunker & 4 lit brazier warm-amber radial heat spots, emerald-teal SE Metro zone, and electric ice-cyan (`#38f8ff`) directional alert arcs for broken windows / cold fronts; exposes `getThermalDebugState()` |
| `src/ui/polaroidGallery.ts` + `src/ui/polaroidGallery.css` + `src/ui/shareCard.ts` | Subagent B | **In-Run Polaroid Film Lightbox (`#polaroid-gallery-modal`)**: reusable frosted film-gallery modal (`0` DOM/canvas leaks) with 1–3 film strip thumbnails, full-bleed vintage Polaroid preview stage, `📸 立即抓拍一帧` manual capture button, and `⬇️ 保存此拍立得` offline `640×460` PNG renderer (warm ivory card stock, deterministic film grain, recessed `cover`-fit snapshot, glowing `HH:MM · FROSTFALL 3D` quartz timestamp, Chinese serif/brush-style caption, Web Share API with `<a download>` fallback). **Chronicle & Compact Share Card Crown Seal (`shareCard.ts`)**: bumped stamps to `v11.0` and added metallic-gold `👑 1.80× 满词条宗师` top honor seal on both `1080×1350` & `1080×1880` layouts |
| `src/ui/hud.ts` + `src/style.css` + `public/sw.js` + `garden-games-hub/public/app.js` | Subagent C | **HUD & Accessibility (`hud.ts`, `style.css`)**: added `🎞️ 本局胶片` triggers in `#pause-modal`, `#settings-drawer`, and `#share-card-modal` (`>= 44px` touch targets); added `#btn-setting-reduced-motion` (`🫨 减弱震屏`) toggle in `#settings-drawer`; added `#title-crown-badge` (`👑 1.80× 满词条宗师`) inside compact `.title-honor-row` (zero `390×844` overflow); added `.tactical-compass.is-thermal` infrared rim glow; bumped all HUD badges to `v11.0`. **PWA v11.0.0 (`public/sw.js`)**: upgraded `CACHE_VERSION` to `frostfall-3d-v11.0.0` (strict Network-First HTML/SW/manifest). **5180 Hub Sync (`garden-games-hub/public/app.js`)**: surgical update to `frostfall-3d` card ONLY (`3D 旗舰 v11.0 · 热门直连`, tags `雪山极境 / 拍立得相册 / 满词条王冠`, golden `👑 满词条×N` record prefix; `5179–5186` & `47635` untouched) |
| `src/main.ts` + `scripts/qa.mjs` | Director + Subagent D | Wired `PolaroidGalleryController` (synchronous `renderer.render()` manual snap ensuring non-black frames), `reducedMotion` camera shake & gust FOV zeroing + lightning softening, `smoothThermal` forwarding to SVG compass, `Escape` modal close, `hud.refreshTitleStats()` on run end, v11.0 QA hooks (`openPolaroidGallery`, `closePolaroidGallery`, `isPolaroidGalleryOpen`, `exportPolaroidAt`, `setReducedMotion`, `getReducedMotion`, `getCameraShakeDebug`, `getCompassThermalState`, `refreshTitleStats`), and expanded `scripts/qa.mjs` to **56 Chrome Metal/WebGL2 screenshots** + pixel-level `640×460` Polaroid export audit + Reduced Motion audit + `1.80×` crown reload/hub audit + 3-cycle leak audit |

---

### 3. Visual Review Findings & Root-Cause Fixes Applied During Sprint 11
Frame-by-frame inspection of all 11 newly rendered & updated v11.0 Chrome Metal/WebGL2 screenshots (`08a`, `34`, `38`, `39`, `41`, `42`, `43`, `44`, `45`, `46`, `11`) caught and resolved **1 real visual framing polish item** prior to sign-off:
1. **Northern Glacier Mountain Ridge Elevation Under Perimeter Skyscraper Silhouette (`src/engine/world3d.ts`, initial `08a` & `42`)**: Initial northern mountain peaks (`<= 26.2m`) sat roughly flush with the tall ruined perimeter buildings (`~20–26m`) and had subtle crest contrast, while one southern peak tip clipped near the top-right edge of the low-angle panoramic frame. Elevated northern/NW/NE glacier ridge peaks to `23–35.5m` (and northern alpine spurs `+12.2m`) while slightly trimming southern ridges (`-2.0m`) and boosting snow-crest/aurora rim radiance (`iceSilver * 0.11 + auroraTeal * 0.14`) — verified in re-captured `08a-desktop-opening-dive.png` and `42-desktop-arctic-skyline-panorama.png` with snow-capped Nordic peaks towering cleanly behind the ruins and zero stray edge artifacts.

---

### 4. Side-by-Side Performance, Balance, PWA & Leak Audit: v10.0 vs v11.0

- **Production Build (`npm run build`)**: **`0` TypeScript errors, `0` Vite chunk size warnings**, built in `649ms` (`index-CXAqKatG.js` `178.60 kB`, `ui-hud-BwSdfeTe.js` `185.11 kB`, `engine-3d-1NZayDH9.js` `447.56 kB`, `three-vendor-DU_o7CrI.js` `528.38 kB`, CSS `66.63 kB` + `ui-hud` CSS `8.89 kB`).
- **Monte Carlo Regression (`node scripts/balance-sim.mjs`, 360 runs in `0.71s`)**: **ALL 6/6 TARGET BANDS PASS** (Normal Passive `0.0%`, Normal Balanced `82.9%`, Normal Optimal `100.0%`, Extreme Balanced `40.0%`, Extreme Optimal `94.3%`, Endless Optimal `199.0h`, Daily Seed `BLZ-1214-801E` deterministic `30/30` unique).
- **Playwright Chrome Metal/WebGL2 (`node scripts/qa.mjs`)**: **56/56 screenshots PASS, `0` console errors, `0` page errors, `0` WebGL/shader warnings**.

| Viewport & Scene | v10.0 Draw Calls | v11.0 Draw Calls | Δ Calls | v10.0 FPS | v11.0 FPS | v11.0 Geoms | v11.0 Textures |
|---|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 97 | **97** | `0` | 56 | **60** | 73 | 22 |
| Mobile `02-mobile-outdoor-scavenge` | 90 | **90** | `0` | 50 | **46** | 88 | 25 |
| Mobile `03-mobile-indoor-cutaway` | 82 | **83** | `+1` *(glacier ring)* | 40 | **46** | 90 | 27 |
| Mobile `06-mobile-victory-heli` | 145 | **146** | `+1` | 43 | **50** | 132 | 40 |
| Mobile `41-mobile-chronicle-polaroid-strip` *(1.80× crown)* | 136 | **151** | *(victory + crown)* | 52 | **56** | 120 | 35 |
| Mobile `44-mobile-polaroid-gallery` *(new v11.0)* | — | **135** | — | — | **52** | 111 | 31 |
| Mobile `46-mobile-title-crown-180x` *(new v11.0)* | — | **98** | — | — | **58** | 73 | 22 |
| Desktop `08a-desktop-opening-dive` *(skyline)* | — | **108** | — | — | **58** | 86 | 24 |
| Desktop `10-desktop-victory` *(peak)* | 157 | **158** | **`+1`** | 52 | **56** | 134 | 39 |
| Desktop `34-desktop-roof-melt-lv4-sparks` | 127 | **128** | `+1` | 50 | **52** | 139 | 45 |
| Desktop `38-desktop-thermal-outdoor-heatnet` *(SVG compass)* | 126 | **127** | **`+0` vs off (`129→128`)** | 56 | **52** | 139 | 45 |
| Desktop `39-desktop-thermal-indoor-cutaway` | 101 | **102** | `+1` | 54 | **52** | 139 | 45 |
| Desktop `42-desktop-arctic-skyline-panorama` *(new v11.0)* | — | **134** | — | — | **54** | 139 | 45 |
| Desktop `43-desktop-polaroid-gallery` *(new v11.0)* | — | **124** | — | — | **60** | 139 | 45 |
| Desktop `45-desktop-reduced-motion-settings` *(new v11.0)* | — | **133** | — | — | **58** | 139 | 45 |

*Peak draw calls across all 56 scenes: **`158 < 175` budget** (**exact `+1` over v10.0 peak `157`** from the single-mesh Arctic glacier skyline; chimney/brazier thermal shimmer `+0` DC, SVG Thermal Compass `+0` WebGL DC, Polaroid Lightbox `+0` WebGL DC, Reduced Motion `+0` DC).*

**Automated v11.0 Subsystem Audits**:
- **Thermal Vision + SVG Compass Sync Audit (`38` & `39`)**: `callsBeforeThermal = 129 → callsAfterThermal = 128` (**`0` extra WebGL Draw Calls**); `getCompassThermalState()` confirmed `{ thermalActive: true, thermalBlend: 1, litBrazierHeatBlobs: 4, metroZoneActive: true, coldAlertArcActive: true, coldAlertReason: "window" }`, resetting cleanly to `false` / `0` / `"none"` on `KeyH` off.
- **Polaroid Lightbox & `640×460` Single PNG Export Audit (`43` & `44`)**: Verified live `#btn-polaroid-manual-snap` non-black capture and `exportPolaroidAt(0)` pixel audit on both desktop (`640×460` PNG `679.7 KB`, `nonBlackRatio = 0.9987`, `avgLum = 138.71`, `stdDev = 73.15`) and `390×844` mobile (`640×460` PNG, `nonBlackRatio = 1.0`, `stdDev = 74.95`, `>= 44px` touch buttons, `0` overflow).
- **Reduced Motion Accessibility Audit (`45`)**: Settings drawer toggle `#btn-setting-reduced-motion` (`44px` height) enabled `setReducedMotion(true)` -> under active window crack + icequake + `triggerLightning(1.0)`, verified `getCameraShakeDebug()` = `{ reducedMotion: true, offsetMag: 0, crackShake: 0, surgeShake: 0, quakeShake: 0 }` and `getLightningDebug().flash = 0.025 <= 0.30`.
- **`1.80×` Full-Mutator Grandmaster Crown Persistence Audit (`41`, `46`, `11`)**: Full 3-mutator `1.80×` 72h victory persisted `bestMutatorMult: 1.8`, `bestMutatorScore: 9585`, `fullMutatorVictories: 1` into `garden_games_stats_v1['frostfall-3d']`; verified golden `👑 1.80× 满词条宗师` seal on Chronicle card (`41`), `#title-crown-badge` on `390×844` reloaded Title screen (`46`, `0` overflow, `0` out-of-bounds buttons), and `5180` Hub card (`11`, `3D 旗舰 v11.0 · 热门直连`, `雪山极境 / 拍立得相册 / 满词条王冠`, `👑 满词条×2`).
- **3-Cycle Full-Feature `restart()` Geometry & Texture Leak Audit** (exercising Polaroid Gallery open/export/close, Reduced Motion, Thermal Compass sync, Mutators, Chronicle Card, Banter, Checkpoint, Husky & Endless every cycle):
  - **Geometries**: **`122 → 122 → 122` (`delta = 0`)**
  - **Textures**: **`37 → 37 → 37` (`texDelta = 0`)** — **0 geometry leaks & 0 texture leaks**!
  - **Active Cycle Draw Calls**: `120 / 120 / 119` (`peak = 120 < 175`).
- **PWA Manifest & Service Worker Audit**: `/manifest.webmanifest` `200 OK`, `/sw.js` `200 OK` (`Cache-Control: no-cache, must-revalidate`, `frostfall-3d-v11.0.0`), `swRegCount = 1`, `0` console errors.

---

### 5. Live Server Status & Sprint 12 v12.0 Handoff
- **Live Server (`5187`)**: Truly detached Node static server (`PPID 1`, PID `55248`, tracked in `server.pid` & `.serve-5187.pid`) listening on `http://0.0.0.0:5187`, verified `HTTP/1.1 200 OK` on `/` (`assets/index-CXAqKatG.js`), `/manifest.webmanifest`, `/sw.js` (`frostfall-3d-v11.0.0`), and `/icon-192.svg`.
- **Hub Server (`5180`)**: Untouched live process returning `HTTP/1.1 200 OK` serving updated `public/app.js` v11.0 card & `👑 满词条×N` crown stats (`5179–5186` & `47635` untouched).
- **Sprint 12 — v12.0 Next-Horizon Ideas**:
  - **Interactive 3D Weather Vane & Dynamic Wind-Stream Ribbons**: Faint translucent snow-gust stream ribbons sweeping around the shelter & brazier heat columns so wind chill direction reads naturally in 3D without opening thermal mode (`+1` instanced pool).
  - **Custom Polaroid Caption & Filter Switch inside Film Lightbox**: Let players apply `极寒蓝调 / 炉火暖金 / 胶片高反差` film filters or edit the handwritten caption before exporting a `640×460` Polaroid PNG.
  - **Per-Mutator Mastery Medals & Weekly Leaderboard Card**: Track personal best hours/scores per individual mutator and render a compact mastery checklist inside the Achievement Wall.

---

## Sprint 12 — v12.0 Real-Device Critique & Polish Cycle: 3D Steampunk Weather Vane (`+1` DC), Dynamic Wind-Stream Snow Ribbons (`+1` DC), Polaroid 4-Filter Pixel Grading & Custom Handwritten Caption, Per-Mutator Mastery Wall & Personal Records Matrix, PWA `v12.0.0` & 5180 Hub Sync (2026-12-14)

### 1. Pre-Sprint Real-Device v11.0 WebGL Visual & UX Audit (Top 3 Shortcomings Targeted)
Frame-by-frame inspection of 6 latest v11.0 Playwright Chrome Metal/WebGL2 screenshots (`08a-desktop-opening-dive`, `38-desktop-thermal-outdoor-heatnet`, `42-desktop-arctic-skyline-panorama`, `43-desktop-polaroid-gallery`, `44-mobile-polaroid-gallery`, `46-mobile-title-crown-180x`) identified the **Top 3 visual & UX gaps** targeted in Sprint 12:
1. **No Grounded 3D Wind Direction / Airflow Cue Outside Thermal Vision (`08a`, `38`, `42`)**: Snow particles fell steeply across the snowfield, yet the bunker roofline lacked a physical mechanical wind instrument and the plaza had no translucent snow-gust stream ribbons curving around lit braziers — leaving players unable to read real-time wind direction and storm intensity intuitively in 3D without toggling Thermal Vision. Additionally, in `38`, an active achievement unlock banner clipped slightly against the top viewport edge on desktop.
2. **Polaroid Film Lightbox Locked to Raw Unfiltered Frames & Fixed Auto-Labels (`43`, `44`)**: The lightbox displayed crisp ivory-framed Polaroids and generous vertical breathing room on `390×844` mobile, yet players could not apply cinematic film color grades (`原片写实 / 极寒蓝调 / 炉火暖金 / 胶片高反差`) or write/pick custom poetic handwritten captions before exporting `640×460` PNG souvenirs.
3. **Title & Achievement Wall Missing Per-Mutator Mastery Breakdown & Lifetime Records Matrix (`46`)**: Although `1.80× 满词条宗师` awarded a title crown badge, `garden_games_stats_v1['frostfall-3d']` did not track per-mutator `bestHours / bestScore / clears / plays`, and the `🏆 勋章` wall only listed the 12 static survival badges without a dedicated mutator mastery board or personal lifetime records matrix.

---

### 2. Delivered v12.0 Features by Module (Director + 4 Parallel Specialist Subagents)

| Module | Owner | Sprint 12 v12.0 Upgrades |
|---|---|---|
| `src/types.ts` + `src/config.ts` + `src/storage.ts` | Director | Locked v12.0 shared contracts: `WindVaneDebugInfo`, `PolaroidFilterId` (`original \| arctic_cyan \| hearth_gold \| noir_film`), `PolaroidFilterDef`, `PolaroidGalleryState`, extended `PolaroidExportResult` (`filter`, `caption`), `POLAROID_FILTER_ORDER`, `POLAROID_FILTERS`, `POLAROID_CAPTION_PRESETS`, `POLAROID_CAPTION_MAX_LEN = 28`, `MutatorMasteryRecord`, `MutatorStatsMap`, `AchievementWallTab` (`badges \| mutators`), and backward-compatible `Frostfall3DStats.mutatorStats` persistence automatically aggregated inside `recordFrostfallRun()` in `localStorage['garden_games_stats_v1']['frostfall-3d']` |
| `src/engine/bunker3d.ts` + `src/engine/weather3d.ts` + `src/engine/world3d.ts` | Subagent A | **3D Mechanical Steampunk Weather Vane (`+1` Draw Call ONLY, `0` indoor DC, `0` leaks)**: 18-instance single `InstancedMesh` (`unitBoxGeo` + `windVaneMat`) mounted cleanly on the front-right roof ridge `(3.95, 4.78, 0.65)` (>4.3m clear of chimney, radio tower, and flare launcher) featuring cast-iron pedestal/mast, brass N/E/S/W cross-arms, smoothly damped brass arrow (`vaneYawRad → targetYawRad`), and 3-cup spinning anemometer (`cupSpinSpeedRad` scaling with wind/storm & reduced to `0.32×` under `reducedMotion`); smoothly hides (`vaneVisibility = 0`) during indoor cutaway. **Dynamic Translucent Wind-Stream Snow Ribbons (`+1` Draw Call ONLY, `0` leaks)**: 28-instance single `InstancedMesh` tapered arched strip (`ShaderMaterial`, lengthwise alpha fade, ice-blue/silver-white, `depthWrite: false`) sweeping downwind across `r ≈ 5..26m`, gently curling upward (`+1.2..2.4m`) around lit Heat Braziers & bunker heat columns (`risingAroundHeatCount`), culling cleanly inside cutaway & `< 6.5m` from camera, and slowing to `0.28×` speed / `0.55×` opacity under `reducedMotion`. Exposed `world.getWindVaneDebug()` (`+0` DC) |
| `src/ui/polaroidGallery.ts` + `src/ui/polaroidGallery.css` | Subagent B | **4 Cinematic Film Filters + Custom Handwritten Caption Editor (`0` WebGL DC, `0` leaks)**: Added `#polaroid-filter-row` (4 `>= 44px` pills: `原片写实`, `极寒蓝调`, `炉火暖金`, `胶片高反差`) with real-time CSS + color-matched vignette preview and deterministic RGBA pixel-matrix grading (`getImageData`/`putImageData` + radial vignette + silver-halide grain) on offline `640×460` PNG exports. Added `#polaroid-caption-input` (`maxlength=28`, keyboard-isolated from game hotkeys) + `#btn-polaroid-caption-clear` + 3 poetic quick-tag chips (`-85°C 炉火未熄`, `暴雪破晓 · 幸存见证`, `1.80× 满词条远征`), all `>= 44px` tall with zero `390×844` overflow; burns chosen filter & handwritten caption + `v12.0 · 极寒72小时 3D` stamp into every exported PNG. Exposed `setFilter()`, `setCaption()`, `getState()`, `exportFrameAt()`, and `resetCustomization()` |
| `src/ui/hud.ts` + `src/ui/shareCard.ts` + `src/style.css` + `public/sw.js` + `garden-games-hub/public/app.js` | Subagent C + Director | **Dual-Tab Achievement & Mutator Mastery Wall (`0` WebGL DC)**: Added `#ach-tab-bar` (`#btn-ach-tab-badges` `🏆 生存勋章 (X/12)` / `#btn-ach-tab-mutators` `⚔️ 词条精通 (3+宗师)`, both `44px` tall) inside `#achievement-modal`. `#ach-mutators-panel` renders live `👑 1.80× 满词条宗师` progress card, 3 individual mutator mastery cards (icon, `+25%/+30%` pill, `★` 3-star tier, `最长存活 / 最高分 / 72h通关`), and a 6-cell `个人极寒生涯记录` lifetime records matrix (3-column zero-scroll dashboard on desktop, responsive single-column + 2×3 grid on `390×844` mobile with `0` horizontal overflow). Fixed desktop `#achievement-banner` top offset so it never clips at top viewport edge. Bumped HUD/shareCard labels to `v12.0`, `public/sw.js` to **`frostfall-3d-v12.0.0`** (strict Network-First HTML/SW/manifest), and surgically updated `5180` Hub card for `frostfall-3d` to **`3D 旗舰 v12.0 · 热门直连`** (`风雪流带 / 胶片滤镜 / 词条精通榜`, `👑 满词条×N` intact; `5179–5186` & `47635` untouched) |
| `src/main.ts` + `scripts/qa.mjs` | Director + Subagent D | Bound `world.bindWindSystems(bunker, weather)`, synced `reducedMotion` & cutaway/brazier heat sources across `world`/`bunker`/`weather`, reset Polaroid customization on new runs, exposed v12.0 QA hooks (`getWindVaneDebug`, `setPolaroidFilter`, `setPolaroidCaption`, `getPolaroidGalleryState`, `openAchievementsTab`, `getAchievementsTab`), and expanded `scripts/qa.mjs` to **61 Chrome Metal/WebGL2 screenshots** + 4-filter `640×460` pixel color-temp & ink audit + wind vane cutaway/reducedMotion audit + reload-persisted `mutatorStats` audit + extended 3-cycle leak audit |

---

### 3. Visual Review Findings & Root-Cause Fixes Applied During Sprint 12
Frame-by-frame inspection of all newly rendered & updated v12.0 Chrome Metal/WebGL2 screenshots (`08a`, `09`, `38`, `42`, `47`, `48`, `49`, `50`, `51`, `11`) caught and resolved **2 visual framing & density polish items** prior to sign-off:
1. **Desktop Mutator Mastery Wall Vertical Clipping (`src/style.css`, initial `50-desktop-mutator-mastery-wall.png`)**: Stacking the 3 mutator mastery cards vertically pushed the `个人极寒生涯记录` 6-cell matrix partially below the modal scroll fold on `1280×800` desktop. Upgraded `.ach-modal-dialog` (`min(740px, 95vw)`, `max-height: 92dvh`) and switched `.mutator-mastery-list` to a responsive 3-column grid above `720px` (preserving single-column vertical stack on `<= 720px` mobile) — re-captured `50-desktop-mutator-mastery-wall.png` now presents the Grandmaster Crown banner, all 3 mutator cards, and all 6 personal record cells cleanly in a single `570.3px` zero-scroll desktop view (`scrollWidth === innerWidth`).
2. **Weather Vane Framing Behind Transient Achievement Toast (`scripts/qa.mjs`, initial `47-desktop-wind-vane-ribbons.png`)**: Initial tight close-up `(4.6, 4.8)` placed the front-right roof ridge weather vane behind the transient `雪地救星` unlock banner. Adjusted framing to `(2.6, 7.6)` with `yaw=-0.14, zoom=1.02` and stepped past the banner fade — re-captured `47-desktop-wind-vane-ribbons.png` cleanly highlights both the rotating brass steampunk weather vane on the roof ridge and the translucent snow-gust stream ribbons swirling around the lit outdoor braziers at `60 FPS` (`138` draw calls).

---

### 4. Side-by-Side Performance, Balance, PWA & Leak Audit: v11.0 vs v12.0

- **Production Build (`npm run build`)**: **`0` TypeScript errors, `0` Vite chunk size warnings**, built in `670ms` (`index-BMXXJkNV.js` `179.10 kB`, `ui-hud-C-fX6iWS.js` `204.30 kB`, `engine-3d-DahLmu4s.js` `464.37 kB`, `three-vendor-DU_o7CrI.js` `528.38 kB`, CSS `73.28 kB` + `ui-hud` CSS `14.18 kB`).
- **Monte Carlo Regression (`node scripts/balance-sim.mjs`, 360 runs in `0.71s`)**: **ALL 6/6 TARGET BANDS PASS** (Normal Passive `0.0%`, Normal Balanced `82.9%`, Normal Optimal `100.0%`, Extreme Balanced `40.0%`, Extreme Optimal `94.3%`, Endless Optimal `199.0h`, Daily Seed `BLZ-1214-801E` deterministic `30/30` unique).
- **Playwright Chrome Metal/WebGL2 (`node scripts/qa.mjs`)**: **61/61 screenshots PASS, `0` console errors, `0` page errors, `0` WebGL/shader warnings**.

| Viewport & Scene | v11.0 Draw Calls | v12.0 Draw Calls | Δ Calls | v11.0 FPS | v12.0 FPS | v12.0 Geoms | v12.0 Textures |
|---|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 97 | **99** | `+2` *(vane+ribbons)* | 60 | **58** | 74 | 22 |
| Mobile `02-mobile-outdoor-scavenge` | 90 | **92** | `+2` | 46 | **46** | 89 | 25 |
| Mobile `03-mobile-indoor-cutaway` | 83 | **84** | `+1` *(vane hidden)* | 46 | **46** | 91 | 27 |
| Mobile `06-mobile-victory-heli` | 146 | **148** | `+2` | 50 | **48** | 133 | 40 |
| Mobile `41-mobile-chronicle-polaroid-strip` | 151 | **153** | `+2` | 56 | **56** | 121 | 35 |
| Mobile `49-mobile-polaroid-arctic-caption` *(new v12.0)* | — | **136** | — | — | **56** | 112 | 31 |
| Mobile `51-mobile-mutator-mastery-wall` *(new v12.0)* | — | **100** | — | — | **56** | 74 | 22 |
| Desktop `08a-desktop-opening-dive` | 108 | **110** | `+2` | 58 | **58** | 87 | 24 |
| Desktop `10-desktop-victory` *(peak)* | 158 | **160** | **`+2`** | 56 | **54** | 135 | 39 |
| Desktop `34-desktop-roof-melt-lv4-sparks` | 128 | **130** | `+2` | 52 | **56** | 140 | 45 |
| Desktop `38-desktop-thermal-outdoor-heatnet` | 127 | **129** | `+2` | 52 | **54** | 140 | 45 |
| Desktop `39-desktop-thermal-indoor-cutaway` | 102 | **103** | `+1` *(vane hidden)* | 52 | **50** | 140 | 45 |
| Desktop `42-desktop-arctic-skyline-panorama` | 134 | **136** | `+2` | 54 | **56** | 140 | 45 |
| Desktop `47-desktop-wind-vane-ribbons` *(new v12.0)* | — | **138** | — | — | **60** | 140 | 45 |
| Desktop `48-desktop-polaroid-hearth-gold` *(new v12.0)* | — | **120** | — | — | **52** | 140 | 45 |
| Desktop `50-desktop-mutator-mastery-wall` *(new v12.0)* | — | **108** | — | — | **58** | 82 | 22 |

*Peak draw calls across all 61 scenes: **`160 < 175` budget** (**exact `+2` over v11.0 peak `158`**: `+1` single-InstancedMesh Steampunk Weather Vane hidden in cutaway + `+1` single-InstancedMesh Wind-Stream Snow Ribbons; Polaroid 4-filter pixel grading `+0` WebGL DC, Dual-Tab Mutator Mastery Wall `+0` WebGL DC).*

**Automated v12.0 Subsystem Audits**:
- **3D Mechanical Weather Vane & Wind-Stream Ribbons Audit (`47`, `09`, `42`)**: Outdoor Day 3 storm (`drawCalls=138`, `60 FPS`): `vaneVisibility = 1.0`, `cupSpinSpeedRad = 6.45 rad/s`, `activeRibbons = 28/28`, `risingAroundHeatCount = 2–5` around lit braziers, smooth yaw tracking (`vaneYawRad = 1.2467` vs `targetYawRad = 1.2959`, `yawErr = 0.0492`). Indoor cutaway (`cutaway = 1.0`): `vaneVisibility = 0` (`+0` indoor DC). Under `setReducedMotion(true)`: `cupSpinSpeedRad` dropped cleanly `6.7521 → 2.1616 rad/s`.
- **Polaroid 4-Filter Pixel Color-Temp & Handwritten Caption Export Audit (`48`, `49`)**: Exported identical desktop Frame `0` (`640×460` PNG, caption `-85°C 炉火未熄`) across all 4 filters:
  - `original`: `nonBlack = 0.9999`, `warmIndex (R-B) = -29.66`, `avgChroma = 51.02`, `captionInkPixels = 1583`
  - `hearth_gold`: `nonBlack = 0.9998`, `warmIndex = +40.71` (**`+70.37` warmer vs original**), `captionInkPixels = 1870`
  - `arctic_cyan`: `nonBlack = 0.9997`, `warmIndex = -74.82` (**`-45.16` cooler vs original**), `captionInkPixels = 1931`
  - `noir_film`: `nonBlack = 0.9829`, `avgChroma = 17.91` (**`35.1%` of original**), `stdDev = 47.78` (vs `41.22` original), `captionInkPixels = 1865`
  - Mobile `390×844` (`49`): `[data-polaroid-filter="arctic_cyan"]` + preset `暴雪破晓 · 幸存见证`, all filter/preset/clear/action buttons `= 44px` tall, `0` overflow (`390×844`), cool shift `-44.12` (`warmIndex` `+38.73 → -5.39`), `captionInkPixels = 2648`.
- **Per-Mutator Mastery Persistence & Dual-Tab Achievement Wall Audit (`50`, `51`)**: Real `page.reload()` verified `localStorage['garden_games_stats_v1']['frostfall-3d'].mutatorStats` persisted all 3 mutators (`bestHours = 72, clears = 1, plays = 1`; Mobile `bestScore = 9585`, Desktop `bestScore = 3370`). Both `#btn-ach-tab-badges` & `#btn-ach-tab-mutators` `= 44px` tall, `#ach-mutators-panel` rendered all 3 mutator cards + `1.80× 满词条宗师` progress bar + 6-cell personal records matrix with `0` horizontal overflow (`390×844` & `1280×800`).
- **3-Cycle Full-Feature `restart()` Geometry & Texture Leak Audit** (exercising Weather Vane/Ribbons, Polaroid filters/captions/PNG export, Mutator Mastery Wall, Thermal Vision, Chronicle Share Card, Banter, Checkpoint, Husky & Endless every cycle):
  - **Geometries**: **`123 → 123 → 123` (`delta = 0`)**
  - **Textures**: **`37 → 37 → 37` (`texDelta = 0`)** — **0 geometry leaks & 0 texture leaks**!
  - **Active Cycle Draw Calls**: `121 / 121 / 120` (`peak = 121 < 175`).
- **PWA Manifest & Service Worker Audit**: `/manifest.webmanifest` `200 OK`, `/sw.js` `200 OK` (`Cache-Control: no-cache, must-revalidate`, `frostfall-3d-v12.0.0`), `swRegCount = 1`, `0` console errors.
- **5180 Garden Games Hub (`11-hub-5180-frostfall-card.png`)**: `6/6` cards intact; `frostfall-3d` renders **`3D 旗舰 v12.0 · 热门直连`**, tags **`风雪流带 / 胶片滤镜 / 词条精通榜`**, and synced v12.0 stats (`👑 满词条×2 · 勋章 7/12 · 118.4h · 8,240 分`).

---

### 5. Live Server Status & Sprint 13 v13.0 Handoff
- **Live Server (`5187`)**: Truly detached Node static server (`PPID 1`, PID `794`, tracked in `server.pid` & `.serve-5187.pid`) listening on `http://0.0.0.0:5187`, verified `HTTP/1.1 200 OK` on `/` (`assets/index-BMXXJkNV.js`, `assets/index-BDJAkK4w.css`), `/manifest.webmanifest`, `/sw.js` (`frostfall-3d-v12.0.0`), and `/icon-192.svg`.
- **Hub Server (`5180`)**: Untouched live process returning `HTTP/1.1 200 OK` serving updated `public/app.js` v12.0 card & `👑 满词条×N` crown stats (`5179–5186` & `47635` untouched).
- **Sprint 13 — v13.0 Next-Horizon Ideas**:
  - **3D Interactive Bunker Roof Ice-Icicle Physics & Eave Melt Drips**: Pair the roof-melt shader and steampunk weather vane with subtle translucent icicle shimmer & steam-thaw drip rings along the warm eaves (`+0` DC via existing pooled particle buffers).
  - **Polaroid Multi-Frame Strip Sheet Export (`2×2` Contact Sheet PNG)**: Let players export all 3 run Polaroids plus the run summary seal together as a single printable arctic contact sheet directly from the Film Lightbox.
  - **Daily Seed Streak & Per-Difficulty Personal Best Badges**: Track consecutive Daily Seed clears (`dailyStreak`) and per-difficulty speed/score medals alongside the Mutator Mastery Wall & 5180 Hub card.

---

## Sprint 13 — v13.0 Real-Device Critique & Polish Cycle: Eave Meltwater Drip Physics & Warm Porch Lantern Glow (`+1` DC), `2×2` Arctic Film Contact Sheet `1280×960` PNG Export, Daily Seed Streak & 4-Mode Career Bests Wall, PWA `v13.0.0` & 5180 Hub Sync (2026-12-14)

### 1. Pre-Sprint Real-Device v12.0 WebGL Visual & UX Audit (Top 3 Shortcomings Targeted)
Frame-by-frame inspection of 6 latest v12.0 Playwright Chrome Metal/WebGL2 screenshots (`47-desktop-wind-vane-ribbons`, `48-desktop-polaroid-hearth-gold`, `49-mobile-polaroid-arctic-caption`, `50-desktop-mutator-mastery-wall`, `51-mobile-mutator-mastery-wall`, `11-hub-5180-frostfall-card`) identified the **Top 3 visual & UX gaps** targeted in Sprint 13:
1. **Static Frozen Roof Icicles & Subdued Doorway Porch Warmth Contrast (`47`)**: Even with the indoor boiler roaring at `+23°C` / `92%` fuel and an active roof snow-melt ring, front/rear eave icicles stayed static without physically dripping meltwater or creating warm splash/steam micro-rings on the heated porch snow, while Lv2–4 entryway lanterns lacked warm amber bloom & frost-crystal refraction depth against the `-79°C` blue blizzard.
2. **Single-Frame-Only Polaroid Export & Missing Printable Multi-Frame Sheet (`48`, `49`)**: Players capturing 1–3 highlights in the Polaroid Film Lightbox could only download one frame at a time without a unified darkroom **`2×2` Arctic Film Contact Sheet (`1280×960` PNG)** combining all captured frames (with active film filter, custom handwritten caption, 35mm sprocket perforations & rebate codes `01A/02A/03A/LOG`) plus an official v13.0 expedition seal card.
3. **Missing Daily Seed Streak (`dailyStreak`) & Per-Difficulty Career Breakdown + Truncated Hub Stats (`50`, `51`, `11`)**: `garden_games_stats_v1['frostfall-3d']` lacked consecutive Daily Seed win-streak tracking (`dailyStreak / bestDailyStreak / lastDailyWinDate`) and per-difficulty bests (`modeBests` across `normal / extreme / endless / daily`); the Mutator Mastery tab lacked a 4-mode career record strip; and the `5180` Hub card stats row elided trailing numbers next to `立即开玩`.

---

### 2. Delivered v13.0 Features by Module (Director + 4 Parallel Specialist Subagents)

| Module | Owner | Sprint 13 v13.0 Upgrades |
|---|---|---|
| `src/types.ts` + `src/config.ts` + `src/storage.ts` | Director | Locked v13.0 shared contracts: `EaveMeltDebugInfo`, `PolaroidContactSheetResult`, `ModeBestRecord`, `ModeBestsMap`, `POLAROID_CONTACT_SHEET_SPEC` (`1280×960`, `['01A','02A','03A','LOG']`), and backward-compatible `Frostfall3DStats` persistence (`dailyStreak`, `bestDailyStreak`, `lastDailyWinDate`, `modeBests`) inside `localStorage['garden_games_stats_v1']['frostfall-3d']` with calendar-day consecutive increment, same-day repeat idempotence, and broken-streak reset-to-1 |
| `src/engine/bunker3d.ts` + `src/engine/world3d.ts` | Subagent A + Director | **Eave Meltwater Drip Physics & Warm Splash/Mist Micro-Rings (`<= +1` Draw Call ONLY, `0` indoor DC, `0` leaks)**: single 28-instance pooled `InstancedMesh` (`EaveMeltwaterDrips`: `18` gravity-accelerated glistening teardrop droplets spawning from front/rear eave icicle tips + `10` expanding ground warm-amber splash micro-rings at `y = 0.06`, 100% analytic GLSL, `0` new textures). Smoothly hides (`cutawayHidden = true`, `activeDrips = 0`) during indoor cutaway (`cutawayAlpha > 0.35`) and scales down to `dripSpeedScale = 0.38` under `reducedMotion`. **Porch Warm Lantern Glow & Frost-Crystal Refraction (`+0` extra DC)**: upgraded doorway brackets/lanterns/caps/flues into batched `InstancedMesh`es revealing Lv2–4 flanking doorway sconces, folded 3 porch amber bloom halos into existing `eavesMistMesh`, and added `onBeforeCompile` frost-crystal refraction (`frostfall-eave-icicle-refract-v13`) on eave icicles. Exposed `world.getEaveMeltDebug()` |
| `src/ui/polaroidGallery.ts` + `src/ui/polaroidGallery.css` | Subagent B + Director | **`2×2` Arctic Film Contact Sheet (`1280×960` PNG) Export (`0` WebGL DC, `0` leaks)**: added `#btn-polaroid-contact-sheet` (`🎞️ 2×2 胶片印样`, `>= 44px` tall, 3-col desktop / 2+1 mobile layout with `0` overflow). Offline reusable `1280×960` darkroom canvas renders deep `#0b0f17` emulsion grain, 16 backlit 35mm sprocket perforations on top & bottom rails, glowing amber film rebate (`FROSTFALL 400TX · ARCTIC CONTACT SHEET · v13.0`, `01A/02A/03A/LOG`), Q1–Q3 captured frames graded with the active filter + quartz `HH:MM` timestamp + custom handwritten caption on selected frame (or darkroom `待曝光极地底片` placeholders for unexposed slots), and Q4 `LOG` official expedition seal card (mode badge, daily seed/streak `🔥 连胜×N`, hours, score, survivors, mutator multiplier, and metallic-gold `👑 1.80× 满词条宗师` wax stamp). Prefers Web Share API with `<a download>` fallback; exposed via `window.__frostfall3d.exportPolaroidContactSheet()` |
| `src/ui/hud.ts` + `src/ui/shareCard.ts` + `src/style.css` + `public/sw.js` + `garden-games-hub/public/app.js` | Subagent C | **Daily Streak & 4-Mode Career Bests UI (`0` WebGL DC)**: added glowing `#title-daily-streak-badge` (`🔥 连胜×N`), `#daily-pill-streak` (`🔥×N`) on `#btn-mode-daily`, and `.daily-seed-streak-chip` on the daily seed preview capsule (`390×844` `0` overflow, all `9` title buttons `>= 44px`). Added **「🏅 四模式生涯最佳纪录」** (`#ach-mode-bests-section`) + `#ach-daily-streak-badge` inside `#ach-mutators-panel` (4-column desktop single-view zero-scroll dashboard, 2×2 mobile grid, `0` clipping). Added top-left `🔥 连胜×N` flame seal on Compact & Chronicle share cards (`shareCard.ts`) and bumped all stamps to `v13.0`. Upgraded `public/sw.js` to **`frostfall-3d-v13.0.0`** (strict Network-First HTML/SW/manifest) and minimally synced `5180` Hub `frostfall-3d` card to **`3D 旗舰 v13.0 · 热门直连`** (`融冰滴光 / 2×2胶片印样 / 每日连胜`, preserving `👑 满词条×N` + new `🔥 连胜×N`; `5179–5186` & `47635` untouched) |
| `src/main.ts` + `scripts/qa.mjs` | Director + Subagent D | Wired `getRunSummary` into `PolaroidGalleryController`, refreshed achievements live on victory/defeat, exposed `getEaveMeltDebug()` & `exportPolaroidContactSheet()` QA hooks, and expanded `scripts/qa.mjs` to **66 Chrome Metal/WebGL2 screenshots/PNGs** covering eave melt cutaway/reducedMotion, 4-quadrant contact sheet pixel & filter color-temp audit, consecutive/same-day/break-reset daily streak & `modeBests` real `page.reload()` persistence, `5180` Hub v13.0 card, and 3-cycle leak audit |

---

### 3. Visual Review Findings & Root-Cause Fixes Applied During Sprint 13
Frame-by-frame inspection of all 8 newly rendered & updated v13.0 Chrome Metal/WebGL2 screenshots (`49`, `50`, `52`, `53`, `54`, `55`, `56`, `11`) caught and resolved **2 real-device polish items** prior to sign-off:
1. **Mobile Polaroid Preview Caption Ellipsis (`src/ui/polaroidGallery.css`, initial `49-mobile-polaroid-arctic-caption.png`)**: On `390×844` mobile, tightening `.polaroid-card` width to `296px` caused the preset caption `暴雪破晓 · 幸存见证` to truncate as `暴雪破晓 · 幸…` beside `v13.0 · 极寒72小时 3D · 极寒蓝调`. Widened `.polaroid-card` to `min(326px, 100%)` and tuned mobile `.polaroid-caption` (`13px`) and `.polaroid-stamp` (`8px`) — re-captured `49-mobile-polaroid-arctic-caption.png` renders the entire caption cleanly with zero ellipsis and `0` horizontal overflow.
2. **Isometric Readability of Eave Meltwater Droplets & Porch Splash Micro-Rings (`src/engine/bunker3d.ts`, initial `52-desktop-eave-melt-porch-glow.png`)**: Initial droplets & ground splash rings were delicate at full `1280×800` isometric distance. Boosted droplet silhouette scale (`1.48×` width / `1.45×` length), splash ring diameter (`1.32×`), and crystalline-amber specular opacity (`0.90..1.0`) — re-captured `52-desktop-eave-melt-porch-glow.png` clearly shows luminous teardrops descending from front icicles beside the Lv4 flanking wall lanterns and concentric warm splash rings on the thawed porch snow at `60 FPS` (`133` draw calls).

---

### 4. Side-by-Side Performance, Balance, PWA & Leak Audit: v12.0 vs v13.0

- **Production Build (`npm run build`)**: **`0` TypeScript errors, `0` Vite chunk size warnings**, built in `645ms` (`index-NeBF4QBh.js` `179.31 kB`, `ui-hud-di80ioaB.js` `232.21 kB`, `engine-3d-BjzE5EU-.js` `485.05 kB`, `three-vendor-DU_o7CrI.js` `528.38 kB`, CSS `77.22 kB` + `ui-hud` CSS `14.58 kB`).
- **Monte Carlo Regression (`node scripts/balance-sim.mjs`, 360 runs in `0.72s`)**: **ALL 6/6 TARGET BANDS PASS** (Normal Passive `0.0%`, Normal Balanced `82.9%`, Normal Optimal `100.0%`, Extreme Balanced `40.0%`, Extreme Optimal `94.3%`, Endless Optimal `199.0h`, Daily Seed `BLZ-1214-801E` deterministic `30/30` unique).
- **Playwright Chrome Metal/WebGL2 (`node scripts/qa.mjs`)**: **66/66 screenshots/PNGs PASS, `0` console errors, `0` page errors, `0` WebGL/shader warnings**.

| Viewport & Scene | v12.0 Draw Calls | v13.0 Draw Calls | Δ Calls | v12.0 FPS | v13.0 FPS | v13.0 Geoms | v13.0 Textures |
|---|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 99 | **100** | `+1` *(eave drips)* | 58 | **58** | 75 | 22 |
| Mobile `03-mobile-indoor-cutaway` | 84 | **84** | **`+0`** *(hidden indoor)* | 46 | **45** | 92 | 27 |
| Mobile `06-mobile-victory-heli` | 148 | **149** | `+1` | 48 | **52** | 134 | 40 |
| Mobile `49-mobile-polaroid-arctic-caption` | 136 | **137** | `+1` | 56 | **56** | 113 | 31 |
| Mobile `55-mobile-title-daily-streak` *(new v13.0)* | — | **101** | — | — | **58** | 75 | 22 |
| Mobile `56-mobile-mode-bests-wall` *(new v13.0)* | — | **101** | — | — | **56** | 75 | 22 |
| Desktop `08a-desktop-opening-dive` | 110 | **111** | `+1` | 58 | **58** | 88 | 24 |
| Desktop `10-desktop-victory` *(peak)* | 160 | **161** | **`+1`** | 54 | **56** | 136 | 39 |
| Desktop `34-desktop-roof-melt-lv4-sparks` | 130 | **131** | `+1` | 56 | **52** | 141 | 45 |
| Desktop `39-desktop-thermal-indoor-cutaway` | 103 | **102** | **`-1`** *(hidden indoor)* | 50 | **52** | 141 | 45 |
| Desktop `47-desktop-wind-vane-ribbons` | 138 | **139** | `+1` | 60 | **60** | 141 | 45 |
| Desktop `50-desktop-mutator-mastery-wall` *(4-mode)* | 108 | **109** | `+1` | 58 | **56** | 83 | 22 |
| Desktop `52-desktop-eave-melt-porch-glow` *(new v13.0)* | — | **133** | — | — | **60** | 107 | 27 |
| Desktop `53-desktop-polaroid-contact-sheet-ui` *(new v13.0)* | — | **125** | — | — | **50** | 108 | 29 |

*Peak draw calls across all 66 scenes + leak audit: **`161 < 175` budget** (**exact `+1` over v12.0 peak `160`** from the single pooled `EaveMeltwaterDrips` InstancedMesh, dropping to `+0` inside indoor cutaway; porch flanking sconces & halos `+0` DC, `2×2` Contact Sheet PNG export `+0` WebGL DC, Daily Streak & 4-Mode Career Bests UI `+0` WebGL DC).*

**Automated v13.0 Subsystem Audits**:
- **Eave Meltwater Drips & Porch Lantern Glow Audit (`52`)**: Outdoor Lv4 warm shelter (`133` DC, `60 FPS`): `meltRate = 1.0`, `activeDrips = 9/18`, `activeSplashes = 5`, `porchWarmGlow = 2.12`, `cutawayHidden = false`, `dripSpeedScale = 1.0`. Indoor cutaway (`cutaway = 0.985`): `cutawayHidden = true`, `activeDrips = 0`, `activeSplashes = 0`. Under `setReducedMotion(true)`: `dripSpeedScale` scaled cleanly `1.0 → 0.38` and restored to `1.0`.
- **`2×2` Arctic Film Contact Sheet `1280×960` PNG Pixel Audit (`53`, `54`)**: Exported `1280×960` PNG (`1,864,592` bytes, `frameCodes = ['01A','02A','03A','LOG']`, `dailyStreak = 3`, `isFullMutatorMaster = true`):
  - `hearth_gold` 4-quadrant pixel integrity: `Q1` (`nonBlack=0.9993`, `stdDev=67.03`, `warmIndex=+48.22`), `Q2` (`nonBlack=1.0`, `stdDev=68.03`, `warmIndex=+68.76`), `Q3` (`nonBlack=0.9998`, `stdDev=66.28`, `warmIndex=+34.53`), `Q4 LOG` (`nonBlack=1.0`, `stdDev=44.77`).
  - Top 35mm sprocket rail contrast: `stdDev = 18.96` (`> 8`).
  - Filter color-temp verification: switching to `arctic_cyan` shifted `Q1 warmIndex` from `+48.22 → -36.92` (**`-85.14` cooler**).
- **Daily Seed Streak (`dailyStreak`) & 4-Mode `modeBests` Reload Persistence Audit (`55`, `56`, `50`)**: Verified broken-streak reset (`2026-12-11` streak 4 → `dailyStreak = 1`, `bestDailyStreak = 4`), consecutive-day increment (`2026-12-13` streak 2 → `dailyStreak = 3`), same-day repeat victory idempotence (stayed `dailyStreak = 3`, `victories: 2 → 3`), and full persistence across real `page.reload()`. Mobile Title (`390×844`) & Desktop/Mobile Achievement Wall (`1280×800`, `390×844`) verified `0` horizontal overflow, `0` clipping, and all interactive buttons `>= 44px`.
- **3-Cycle Full-Feature `restart()` Geometry & Texture Leak Audit** (exercising `getEaveMeltDebug()`, `exportPolaroidContactSheet(false)`, Polaroid filters/captions, Mutator Mastery Wall, Thermal Vision, Chronicle Share Card, Banter, Checkpoint, Husky & Endless every cycle):
  - **Geometries**: **`124 → 124 → 124` (`delta = 0`)**
  - **Textures**: **`37 → 37 → 37` (`texDelta = 0`)** — **0 geometry leaks & 0 texture leaks**!
  - **Active Cycle Draw Calls**: `121 / 121 / 120` (`peak = 121 < 175`).
- **PWA Manifest & Service Worker Audit**: `/manifest.webmanifest` `200 OK`, `/sw.js` `200 OK` (`Cache-Control: no-cache, must-revalidate`, `frostfall-3d-v13.0.0`), `swRegCount = 1`, `0` console errors.
- **5180 Garden Games Hub (`11-hub-5180-frostfall-card.png`)**: `6/6` cards intact; `frostfall-3d` renders **`3D 旗舰 v13.0 · 热门直连`**, tags **`融冰滴光 / 2×2胶片印样 / 每日连胜`**, and synced v13.0 stats (`👑 满词条×2 · 🔥 连胜×4 · 118.4h`).

---

### 5. Live Server Status & Sprint 14 v14.0 Handoff
- **Live Server (`5187`)**: Truly detached Node static server (`PPID 1`, PID `28903`, tracked in `server.pid` & `.serve-5187.pid`) listening on `http://0.0.0.0:5187`, verified `HTTP/1.1 200 OK` on `/` (`assets/index-NeBF4QBh.js`, `assets/ui-hud-di80ioaB.js`, `assets/engine-3d-BjzE5EU-.js`), `/manifest.webmanifest`, `/sw.js` (`frostfall-3d-v13.0.0`), and `/icon-192.svg`.
- **Hub Server (`5180`)**: Untouched live process returning `HTTP/1.1 200 OK` serving updated `public/app.js` v13.0 card with `👑 满词条×N` & `🔥 连胜×N` (`5179–5186` & `47635` untouched).
- **Sprint 14 — v14.0 Next-Horizon Ideas**:
  - **3D Interactive Aurora Reflection Shimmer on Ice Cracks & Melted Porch Puddles (`+0` DC)**: Sample live aurora intensity inside the snowfield/ice-fissure shader so frozen cracks and porch melt rings faintly mirror overhead emerald-violet aurora ribbons during Day 2–3 clear breaks.
  - **Survivor Polaroid Portraits & End-of-Run Expedition Medal Ribbon**: Add compact 4-survivor survival badges (alive/rescued/husky) to the `2×2` Contact Sheet `LOG` card and allow exporting an instant `1:1` square avatar medal.
  - **7-Day Daily Seed Calendar Strip**: Show a compact 7-day check-in calendar strip inside the Daily Seed modal / Achievement Wall backed by `dailyWinHistory` in `garden_games_stats_v1['frostfall-3d']`.

---

## Sprint 14 — v14.0 Real-Device Critique & Polish Cycle: `+0` DC Aurora Reflection Shimmer Shader, `2×2` Contact Sheet Survivor/Husky Roll-Call & `720×720` `1:1` Polaroid Avatar Medal PNG Export, Near-7-Day Daily Check-In Calendar Strip, PWA `v14.0.0` & 5180 Hub Sync (2026-12-14)

### 1. Pre-Sprint Real-Device v13.0 WebGL Visual & UX Audit (Top 3 Shortcomings Targeted)
Frame-by-frame inspection of 6 latest v13.0 Playwright Chrome Metal/WebGL2 screenshots (`50-desktop-mutator-mastery-wall`, `52-desktop-eave-melt-porch-glow`, `53-desktop-polaroid-contact-sheet-ui`, `54-exported-contact-sheet-1280x960`, `55-mobile-title-daily-streak`, `56-mobile-mode-bests-wall`) identified the **Top 3 visual & UX gaps** targeted in Sprint 14:
1. **Matte Wet Porch Cobbles & Static Cyan-Only Ice Fissures Under Polar Aurora (`52`)**: Even during active Day 2–3 icequake cold fronts with roaring indoor warmth melting the porch cobbles and opening jagged fissures, thawed doorway stone showed purely diffuse warm light with no wet Fresnel aurora reflection, while ice fissures lacked animated emerald-to-violet crystal specular bounce.
2. **Impersonal Q4 `LOG` Card & Missing `1:1` Social Avatar Export (`53`, `54`)**: Q4 (`LOG · OFFICIAL SEAL`) of the `1280×960` contact sheet displayed only a numeric `2/4` survivor count with an open horizontal band above the footer (never naming the crew or Husky 「小雪」), and the Polaroid lightbox action bar lacked a circular-safe **`720×720` `1:1` Arctic Avatar Medal** PNG export for WeChat/Feishu/Discord avatars.
3. **Bare Daily Streak Counter Without 7-Day Visual Habit Calendar & Duplicate Mobile Streak Chips (`50`, `55`, `56`)**: `dailyStreak` was shown as a standalone number (repeated three times vertically on mobile `390×844` Daily Seed mode) without a visual 7-day check-in calendar strip showing which recent calendar days were cleared or whether today's seed was completed.

---

### 2. Delivered v14.0 Features by Module (Director + 4 Parallel Specialist Subagents)

| Module | Owner | Sprint 14 v14.0 Upgrades |
|---|---|---|
| `src/types.ts` + `src/config.ts` + `src/storage.ts` | Director | Locked v14.0 shared contracts: `AuroraReflectionDebugInfo`, `PolaroidSurvivorBadge`, `PolaroidAvatarMedalResult`, `DailyCheckInDay`, `POLAROID_AVATAR_MEDAL_SPEC` (`720×720`, `safeRadiusRatio: 0.455`), and backward-compatible `dailyWinHistory: string[]` inside `localStorage['garden_games_stats_v1']['frostfall-3d']` (sorted unique `YYYY-MM-DD`, 30-day cap, auto-backfilling legacy `lastDailyWinDate` via `sanitizeDailyWinHistory()` & `getRecentDailyCheckInDays()`) |
| `src/engine/weather3d.ts` + `src/engine/world3d.ts` | Subagent A | **3D Aurora Reflection Shimmer Shader (strictly `+0` extra Draw Calls, `0` new geometries, `0` new textures, `0` leaks)**: exposed zero-alloc `weather.getAuroraState()` (`intensity` 0..1.45, `phase` damped `0.28×` under `reducedMotion`) and injected `uAuroraGlow`, `uAuroraPhase`, `uAuroraReduced` into both the existing snowfield/wet-cobble shader (`frostfall-ground-melt-v14`) and pooled `IcequakeFissures` + `IcequakeCrystalShards` (`frostfall-ice-shard-aurora-v14`). Creates liquid Fresnel emerald-cyan (`#38f2c8`) → arctic-violet (`#8b5cf6`) shimmer over thawed wet porch cobbles, stove melt-ring slush rims, and ice fissure crystal walls; attenuates cleanly to `0` on indoor cutaway (`cutaway > 0.35`) and damps velocity & peak amplitude (`0.78×`) under `reducedMotion`. Exposed `world.getAuroraReflectionDebug()` |
| `src/ui/polaroidGallery.ts` + `src/ui/polaroidGallery.css` | Subagent B + Director | **Q4 Survivor/Husky Roll-Call Strip + `720×720` `1:1` Polaroid Avatar Medal PNG Export (`0` WebGL DC, `0` leaks)**: upgraded `2×2` Contact Sheet Q4 (`LOG`) with full-width `drawContactRollCallStrip()` displaying 2–4 crew badges (`● 老陈` alive emerald, `★ 阿梅` rescued cyan, `✕` fallen slate) + Husky **「小雪」** golden companion pill with crisp vector paw icon (zero overlap with golden wax seal or footer). Added `#btn-polaroid-avatar-medal` (`🏅 1:1 头像勋章`, `44px` tall in symmetrical `2×2` grid, `0` desktop/mobile overflow) backed by a single reusable offscreen `720×720` canvas rendering a circular-safe (`R = 328px`) Arctic Expedition Medal with pixel-graded `1:1` Polaroid aperture (`R = 262px`), dual metallic ice-cyan/gold bevel + compass ticks, curved top `FROSTFALL 3D · v14.0` arc lettering, recessed bottom score/hours/survivors/husky plate, and illuminated `👑 1.80×` & `🔥 连胜×N` medallions. Prefers Web Share API with `<a download>` PNG fallback; exposed `window.__frostfall3d.exportPolaroidAvatarMedal()` |
| `src/ui/hud.ts` + `src/ui/shareCard.ts` + `src/style.css` + `public/sw.js` + `garden-games-hub/public/app.js` | Subagent C + Director | **Near-7-Day Arctic Check-In Calendar Strip (`📅 近7日极寒打卡`) + PWA `v14.0.0` + 5180 Hub Sync**: mounted 7-cell `#ach-daily-calendar-section` inside `#ach-mutators-panel` (weekday `周日..周六`, `MM-DD`, glowing `🔥✓` check state, highlighted `今` cell, summary pill) keeping desktop `1280×800` single-screen zero vertical clipping (`492 === 492`) and mobile `390×844` zero horizontal overflow. Mounted streamlined 7-dot `#title-daily-calendar-strip` on Title Daily Seed mode and removed duplicate inline streak chip bloat (all `9` title buttons `>= 44px`). Bumped `shareCard.ts` stamps to `v14.0`, `public/sw.js` to **`frostfall-3d-v14.0.0`** (strict Network-First HTML/SW/manifest), and minimally updated `5180` Hub `frostfall-3d` card to **`3D 旗舰 v14.0 · 热门直连`** (`极光冰映 / 1:1头像勋章 / 7日打卡`, preserving `👑 满词条×N` & `🔥 连胜×N`; `5179–5186` & `47635` untouched) |
| `src/main.ts` + `scripts/qa.mjs` | Director + Subagent D | Wired `window.__frostfall3d.getAuroraReflectionDebug()` & `exportPolaroidAvatarMedal()`, and expanded `scripts/qa.mjs` to **69 Chrome Metal/WebGL2 screenshots/PNGs** covering Day 2/3 aurora porch/fissure shimmer + cutaway/reducedMotion, Q4 survivor/husky roll-call, `720×720` Avatar Medal circular pixel & filter color-temp audit, legacy backfill + multi-day `dailyWinHistory` real `page.reload()` persistence, `5180` Hub v14.0 card, and 3-cycle leak audit |

---

### 3. Visual Review Findings & Root-Cause Fixes Applied During Sprint 14
Frame-by-frame inspection of all 9 newly rendered & updated v14.0 Chrome Metal/WebGL2 screenshots (`57`, `53`, `54`, `58`, `55`, `56`, `59`, `49`, `11`) caught and resolved **3 real-device polish items** prior to final sign-off:
1. **Desktop Polaroid Preview Caption Ellipsis (`src/ui/polaroidGallery.css`, initial `53-desktop-polaroid-contact-sheet-ui.png`)**: Expanding the action bar to a `2×2` grid left `.polaroid-card` at `336px` wide, truncating `极寒72h · 炉火印记` as `极寒72h · 炉火…` beside `v14.0 · 极寒72小时 3D · 炉火暖金`. Widened `.polaroid-card` to `min(374px, 100%)` and refined `.polaroid-caption` (`14.5px`) / `.polaroid-stamp` (`8.5px`) — re-captured `53` displays the full caption cleanly with zero truncation.
2. **Dark Emoji Contrast on Husky Paw Badge (`src/ui/polaroidGallery.ts`, initial `54` & `58`)**: macOS Apple Color Emoji rendered `🐾` as dark grey-brown against the dark navy/amber pill in Q4 roll-call (`54`) and the Avatar Medal bottom plate (`58`). Replaced it with a dedicated golden vector canvas emblem `drawVectorPawIcon()` (`#fde047`) — re-captured `54` & `58` pop with crisp gold inlay legibility.
3. **Mobile Calendar `今` Tag Touching Weekday Label (`src/style.css`, initial `56-mobile-mode-bests-wall.png`)**: On `390×844` mobile, top-right `.daily-cal-today-tag` grazed `周一` on today's cell. Centered `.daily-cal-today-tag` at the top rim (`right: 50%; transform: translateX(50%)`) with `11px` cell top padding — re-captured `56` aligns all 7 cells cleanly with zero text collision.

---

### 4. Side-by-Side Performance, Balance, PWA & Leak Audit: v13.0 vs v14.0

- **Production Build (`npm run build`)**: **`0` TypeScript errors, `0` Vite chunk size warnings**, built in `676ms` (`index-CfR3-LRJ.js` `179.43 kB`, `ui-hud-BWZa6rsy.js` `252.96 kB`, `engine-3d-CrE3yV-q.js` `498.50 kB`, `three-vendor-DU_o7CrI.js` `528.38 kB`, CSS `83.90 kB` + `ui-hud` CSS `14.71 kB`).
- **Monte Carlo Regression (`node scripts/balance-sim.mjs`, 360 runs in `0.73s`)**: **ALL 6/6 TARGET BANDS PASS** (Normal Passive `0.0%`, Normal Balanced `82.9%`, Normal Optimal `100.0%`, Extreme Balanced `40.0%`, Extreme Optimal `94.3%`, Endless Optimal `199.0h`, Daily Seed `BLZ-1214-801E` deterministic `30/30` unique).
- **Playwright Chrome Metal/WebGL2 (`node scripts/qa.mjs`)**: **69/69 screenshots/PNGs PASS, `0` console errors, `0` page errors, `0` WebGL/shader warnings**.

| Viewport & Scene | v13.0 Draw Calls | v14.0 Draw Calls | Δ Calls | v13.0 FPS | v14.0 FPS | v14.0 Geoms | v14.0 Textures |
|---|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 100 | **100** | **`+0`** | 58 | **60** | 75 | 22 |
| Mobile `03-mobile-indoor-cutaway` | 84 | **84** | **`+0`** | 45 | **48** | 92 | 27 |
| Mobile `06-mobile-victory-heli` | 149 | **149** | **`+0`** | 52 | **39** | 133 | 40 |
| Mobile `49-mobile-polaroid-arctic-caption` | 137 | **137** | **`+0`** | 56 | **56** | 113 | 31 |
| Mobile `55-mobile-title-daily-streak` *(7-dot)* | 101 | **101** | **`+0`** | 58 | **58** | 75 | 22 |
| Mobile `56-mobile-mode-bests-wall` *(7-day)* | 101 | **101** | **`+0`** | 56 | **56** | 75 | 22 |
| Desktop `08a-desktop-opening-dive` | 111 | **111** | **`+0`** | 58 | **56** | 88 | 24 |
| Desktop `10-desktop-victory` *(peak)* | 161 | **161** | **`+0`** | 56 | **52** | 136 | 39 |
| Desktop `34-desktop-roof-melt-lv4-sparks` | 131 | **131** | **`+0`** | 52 | **53** | 141 | 45 |
| Desktop `39-desktop-thermal-indoor-cutaway` | 102 | **102** | **`+0`** | 52 | **50** | 141 | 45 |
| Desktop `47-desktop-wind-vane-ribbons` | 139 | **139** | **`+0`** | 60 | **60** | 141 | 45 |
| Desktop `50-desktop-mutator-mastery-wall` | 109 | **109** | **`+0`** | 56 | **58** | 83 | 22 |
| Desktop `52-desktop-eave-melt-porch-glow` | 133 | **134** | `+1` *(active SOS)* | 60 | **60** | 107 | 27 |
| Desktop `53-desktop-polaroid-contact-sheet-ui` | 125 | **127** | `+2` *(husky adopted)* | 50 | **58** | 109 | 33 |
| Desktop `57-desktop-aurora-reflection-shimmer` *(new v14.0)* | — | **140** | **`+0` shader** | — | **60** | 110 | 34 |
| Desktop `59-desktop-7day-calendar-wall` *(new v14.0)* | — | **109** | **`+0`** | — | **56** | 83 | 22 |

*Peak draw calls across all 69 scenes + leak audit: **`161 < 175` budget** (**exact `+0` over v13.0 peak `161`** — Aurora Reflection Shimmer is 100% uniform-injected into existing shaders with `extraDrawCalls = 0`, `0` new geometries, `0` new textures; Avatar Medal PNG export & 7-Day Calendar Strip are `+0` WebGL DC).*

**Automated v14.0 Subsystem Audits**:
- **3D Aurora Reflection Shimmer Audit (`57`)**: Outdoor polar night Lv4 warm porch + active icequake fissures (`140` DC, `60 FPS`, `cutaway = 0`): `extraDrawCalls = 0`, `auroraIntensity = 1.243`, `porchReflectionStrength = 1.243`, `fissureReflectionStrength = 0.365`, `reducedMotionDamped = false`. Indoor cutaway (`cutaway = 0.991`): `porchReflectionStrength = 0`, `fissureReflectionStrength = 0`. Under `setReducedMotion(true)`: `reducedMotionDamped = true`, `porchReflectionStrength` damped `1.224 → 0.953`, cleanly restored to `1.218` on `false`.
- **Upgraded `2×2` Contact Sheet Q4 Roll-Call & `720×720` `1:1` Polaroid Avatar Medal Audit (`53`, `54`, `58`)**:
  - `54-exported-contact-sheet-1280x960.png`: `1280×960`, `survivors = 3` (`老陈`, `小林`, `阿梅`), `sledDogAdopted = true`, Q4 roll-call strip `nonBlackRatio = 1.0`, `stdDev = 39.87`.
  - `58-exported-avatar-medal-720x720.png`: `720×720` PNG (`1,261,302` base64 len), `dailyStreak = 3`, `isFullMutatorMaster = true`, `sledDogAdopted = true`:
    - `hearth_gold` circular aperture (`r ≤ 170`): `nonBlackRatio = 0.9934`, `stdDev = 47.07`, `warmIndex = +89.38`; metallic outer bezel `nonBlackRatio = 1.0`, `stdDev = 46.06`; bottom medal plate `nonBlackRatio = 1.0`, `stdDev = 50.30`.
    - `arctic_cyan` circular aperture: `nonBlackRatio = 0.9951`, `stdDev = 45.14`, `warmIndex = -32.60` (**`-121.98` cooler**).
- **Near-7-Day Daily Check-In Calendar (`dailyWinHistory`) & Reload Persistence Audit (`55`, `56`, `59`)**: Verified legacy backfill (`lastDailyWinDate = '2026-12-12'` without `dailyWinHistory` → auto-rendered `2026-12-12` checked across `page.reload()`), multi-day sorted dedupe (`["2026-12-12","2026-12-13","2026-12-14"]`), mobile title 7-dot strip (`338.5×36`, `0` overflow, all `9` title buttons `>= 44px`), and desktop `1280×800` Mastery Wall 7-day strip (`4/7` checked, single-screen `modalBodyScrollHeight = 492 === modalBodyClientHeight = 492`).
- **3-Cycle Full-Feature `restart()` Geometry & Texture Leak Audit** (exercising `getAuroraReflectionDebug()` & `exportPolaroidAvatarMedal(false)` every cycle):
  - **Geometries**: **`124 → 124 → 124` (`delta = 0`)**
  - **Textures**: **`37 → 37 → 37` (`texDelta = 0`)** — **0 geometry leaks & 0 texture leaks**!
  - **Active Cycle Draw Calls**: `121 / 120 / 121` (`peak = 121 < 175`).
- **PWA & 5180 Hub Audit**: `/sw.js` `200 OK` (`Cache-Control: no-cache, must-revalidate`, `frostfall-3d-v14.0.0`), `swRegCount = 1`; `5180` Hub `6/6` cards intact with `frostfall-3d` displaying **`3D 旗舰 v14.0 · 热门直连`**, tags **`极光冰映 / 1:1头像勋章 / 7日打卡`**, and `👑 满词条×2 · 🔥 连胜×4 · 118.4h · 勋章 7/12`.

---

### 5. Live Server Status & Sprint 15 v15.0 Handoff
- **Live Server (`5187`)**: Truly detached Node static server (`PPID 1`, PID `55219`, tracked in `server.pid` & `.serve-5187.pid`) listening on `http://0.0.0.0:5187`, verified `HTTP/1.1 200 OK` on `/` (`assets/index-CfR3-LRJ.js`, `assets/ui-hud-BWZa6rsy.js`, `assets/engine-3d-CrE3yV-q.js`), `/manifest.webmanifest`, `/sw.js` (`frostfall-3d-v14.0.0`), and `/icon-192.svg`.
- **Hub Server (`5180`)**: Untouched live process returning `HTTP/1.1 200 OK` serving updated `public/app.js` v14.0 card (`5179–5186` & `47635` untouched).
- **Sprint 15 — v15.0 Next-Horizon Ideas**:
  - **3D Interactive Snow-Glow Lantern Footprints & Dynamic Frost-Breath Plumes (`+0` DC)**: Upgrade outdoor footstep decals with subtle warm hearth-exit amber embers for the first 3 seconds outdoors and add rhythmic cold-breath puffs on hero & survivors below `-40°C` inside the existing particle pool.
  - **Polaroid Lightbox Darkroom Frame Switcher & Instant `9:16` Vertical Story Poster (`1080×1920` PNG)**: Let players pick any of the 3 Polaroid frames plus their 7-day check-in streak ribbon into a mobile-native vertical story poster ready for WeChat Moments / Stories.
  - **Monthly 30-Day Polar Expedition Heatmap Toggle**: Allow toggling the Achievement Wall's `📅 近7日极寒打卡` strip into a compact 30-day archive view backed by the already-persisted 30-day `dailyWinHistory` array.

---

## Sprint 15 — v15.0 Real-Device Critique & Polish Cycle: `+0` DC Warm-Carry Amber Footprints & `-40°C` Rhythmic Breath Plumes, Polaroid 3 Vintage Frame Styles & `9:16` Vertical Expedition Story Poster (`1080×1920` PNG), Achievement Wall `7日 / 30日` Arctic Heatmap Toggle, PWA `v15.0.0` & 5180 Hub Sync (2026-12-14)

### 1. Pre-Sprint Real-Device v14.0 WebGL Visual & UX Audit (Top 3 Shortcomings Targeted)
Frame-by-frame inspection of 6 latest v14.0 Playwright Chrome Metal/WebGL2 screenshots (`53-desktop-polaroid-contact-sheet-ui`, `54-exported-contact-sheet-1280x960`, `57-desktop-aurora-reflection-shimmer`, `58-exported-avatar-medal-720x720`, `59-desktop-7day-calendar-wall`, `11-hub-5180-frostfall-card`) identified the **Top 3 visual & UX gaps** targeted in Sprint 15:
1. **Cold-Only Outdoor Footsteps & Missing `-40°C` Living Breath Plumes (`57`)**: Stepping out of a warm `+23°C` shelter (or passing a lit outdoor brazier) into `-77°C` snow left only uniform cold blue-slate footprints with zero warm-amber thermal carry-over glow, while the hero, outdoor escort/boarding survivors, and Husky 「风雪」 lacked rhythmic wind-drifted cold-breath white mist plumes below `-40°C`.
2. **Single-Style Ivory Polaroid Frame & Missing `9:16` Mobile Story Poster (`53`, `54`, `58`)**: The Polaroid Lightbox locked all prints to a single cream-ivory frame (`classic_ivory`) without darkroom/aurora frame switching, and lacked a native **`9:16` vertical (`1080×1920` PNG)** battle-report poster formatted for WeChat Moments / Douyin / Xiaohongshu combining the styled Polaroid, crew + Husky 「小雪」 roll-call, 4-stat grid, `👑 1.80×` / `🔥 连胜×N` seals, and near-7-day check-in strip.
3. **7-Day-Only Check-In Strip Despite 30-Day Persisted Archive + Corner Clip & Hub Ellipsis (`59`, `11`)**: `dailyWinHistory` already persisted 30 days of archive data, yet the Achievement Wall only displayed 7 days without a `7日 / 30日` heatmap toggle; the `今` pill on desktop `59` grazed the rounded top-right corner of today's cell; and the `5180` Hub card stats row elided trailing characters after `118.4h · …`.

---

### 2. Delivered v15.0 Features by Module (Director + 4 Parallel Specialist Subagents)

| Module | Owner | Sprint 15 v15.0 Upgrades |
|---|---|---|
| `src/types.ts` + `src/config.ts` | Director | Locked v15.0 shared contracts: `FootprintBreathDebugInfo`, `FOOTPRINT_WARMTH_SPEC` (`exitWarmWindowSec: 3.5`, `brazierWarmWindowSec: 3.0`, `coolDurationSec: 4.5`, `breathThresholdTempC: -40`), `PolaroidFrameStyleId` (`'classic_ivory' \| 'darkroom_noir' \| 'aurora_frost'`), `POLAROID_FRAME_STYLES`, `PolaroidStoryPosterResult`, `POLAROID_STORY_POSTER_SPEC` (`1080×1920`), `DailyCalendarRange` (`'7d' \| '30d'`), and `DAILY_CALENDAR_HEATMAP_DAYS = 30` |
| `src/engine/world3d.ts` + `src/engine/characters3d.ts` | Subagent A + Director | **Out-of-Shelter & Brazier Warm-Carry Amber Footprints (`+0` DC, `0` new geometries, `0` new textures, `0` leaks)**: reused the existing 220-slot `SnowFootprintsInstanced` `InstancedMesh` with a pre-allocated per-instance `aFpWarmth` buffer and upgraded shader (`frostfall-footprints-instanced-v3`). Stepping out of a warm shelter (`3.5s` window) or passing a lit brazier (`3.0s` window) stamps glowing molten-amber footprints (`#ff9838` → `#ffb357` with soft UV ember halo) that cool smoothly over `4.5s` into icy blue-slate snow prints. **`-40°C` Rhythmic Wind-Drifted Cold-Breath Mist Plumes (`+0` DC, `0` leaks)**: reused the existing pooled `puffMesh` `InstancedMesh` (`64` pre-allocated slots) to emit natural staggered icy-white `#e8f6ff` breath plumes drifting with `(windX, windZ)` for hero, outdoor distress/boarding survivors, and Husky 「风雪」 whenever `outsideTempC <= -40°C`; smoothly damped (`1.75×` interval, `0.55×` drift/scale) under `reducedMotion`. Exposed `world.getWarmFootprintDebug()` and `characters.getBreathDebug()` |
| `src/ui/polaroidGallery.ts` + `src/ui/polaroidGallery.css` | Subagent B + Director | **3 Vintage Polaroid Frame Styles (`classic_ivory` 经典白边 / `darkroom_noir` 暗房黑边 / `aurora_frost` 极光霜边) + `9:16` Vertical Expedition Story Poster (`1080×1920` PNG) (`0` WebGL DC, `0` leaks)**: added 3-capsule `#polaroid-frame-strip` (`44px` touch height) updating live `.polaroid-card[data-frame-style]` preview and baking exact frame styling into `640×460` single PNG, `1280×960` `2×2` contact sheet, and `1080×1920` vertical story poster (and bumped all stamps including `720×720` avatar medal to `v15.0`). Added `#btn-polaroid-story-poster` (`📱 9:16 竖屏海报`, `44px` tall) backed by a single reusable offscreen `1080×1920` canvas rendering aurora night sky, `《极寒72小时 3D》· v15.0` header, `940×690` framed+filtered+captioned Polaroid centerpiece, crew & Husky 「小雪」 (golden vector paw `#fde047`) roll-call ribbon, 2×2 core stat cards + `👑 1.80× 满词条宗师` & `🔥 连胜×N` seals, and bottom `📅 近7日极寒打卡` 7-day strip. Prefers Web Share API with `<a download>` PNG fallback |
| `src/ui/hud.ts` + `src/ui/shareCard.ts` + `src/style.css` + `public/sw.js` + `garden-games-hub/public/app.js` | Subagent C | **Achievement Wall 「7日 / 30日」 Arctic Check-In Heatmap Toggle + PWA `v15.0.0` + 5180 Hub Sync (`0` WebGL DC)**: added `#ach-daily-cal-toggle` (`#btn-daily-cal-7d` & `#btn-daily-cal-30d`, both `44px` tall) switching `#ach-daily-calendar-section` smoothly between the 7-day card strip and a GitHub-style 30-day Arctic heatmap matrix (`15×2` desktop single-screen zero vertical clipping, `10×3` mobile zero horizontal overflow; ice-cyan `#38bdf8` for earlier clears, molten-gold `#f59e0b` for recent 7-day streak, glowing `今` highlight, date anchors & legend). Inset `.daily-cal-today-tag` cleanly so desktop `今` never touches cell borders. Bumped `shareCard.ts` to `v15.0`, `public/sw.js` to **`frostfall-3d-v15.0.0`** (strict Network-First HTML/SW/manifest), and minimally updated `5180` Hub `frostfall-3d` card to **`3D 旗舰 v15.0 · 热门直连`** (`余温脚印 / 9:16战报海报 / 30日热力`, compact `👑 满词条×N · 🔥 连胜×N · 118.4h` stats line with zero ellipsis; `5179–5186` & `47635` untouched) |
| `src/main.ts` + `scripts/qa.mjs` | Director + Subagent D | Wired `getFootprintBreathDebug()`, `setPolaroidFrameStyle()`, `exportPolaroidStoryPoster()`, `setDailyCalendarRange()`, and `getDailyCalendarRange()` on `window.__frostfall3d`; synced `characters.setReducedMotion(reducedMotion)`. Expanded `scripts/qa.mjs` to **74 Chrome Metal/WebGL2 screenshots/PNGs** covering warm-carry footprints & `-40°C` breath + reducedMotion/cooling, 3-frame border pixel & `1080×1920` story poster 4-band/filter/frame audits, 30-day multi-week `page.reload()` heatmap audits (desktop + mobile), `5180` Hub v15.0 card, and 3-cycle leak audit |

---

### 3. Visual Review Findings & Root-Cause Fixes Applied During Sprint 15
Frame-by-frame inspection of all newly rendered & updated v15.0 Chrome Metal/WebGL2 screenshots (`60`, `61`, `62`, `63`, `64`, `49`, `54`, `58`, `59`, `11`) caught and resolved **2 real-device polish items** prior to sign-off:
1. **Desktop `1280×800` Polaroid Lightbox 5th Action Button Pushed Below Fold (`src/ui/polaroidGallery.css`, initial `61-desktop-polaroid-frames-ui.png`)**: Adding the 44px `#polaroid-frame-strip` pushed `#btn-polaroid-story-poster` below the `800px` desktop dialog fold (even though mobile `390×844` fit single-screen). Widened desktop dialog to `576px` and arranged `.polaroid-actions` into a balanced `2 + 3` 6-column desktop grid (`立即抓拍一帧` + `保存此拍立得` on row 1; `2×2 胶片印样` + `1:1 头像勋章` + `📱 9:16 竖屏海报` on row 2, all `44px` tall) — re-captured `61-desktop-polaroid-frames-ui.png` fits all controls & all 5 action buttons single-screen with zero scrolling while preserving mobile `49`.
2. **Isometric Visibility of Warm-Carry Amber Footprints & Shot `60` Awning Occlusion (`src/engine/world3d.ts`, `scripts/qa.mjs`, initial `60-desktop-warm-footprints-breath.png`)**: Initial warm footprints blended subtly into the large Lv4 cobblestone melt disc and walking slightly southwest tucked the hero near the supermarket awning. Boosted warm footprint scale (`1.32–1.56×`) and added a soft radial amber glow halo inside `frostfall-footprints-instanced-v3` (`+0` DC), and routed shot `60` east-southeast across the open snow edge — re-captured `60-desktop-warm-footprints-breath.png` cleanly displays luminous golden-amber footsteps trailing out of the doorway into `-80°C` snow alongside crisp drifting white breath plumes from hero, Husky 「风雪」, and outdoor survivor `老周` (`122` DC, `58 FPS`).

---

### 4. Side-by-Side Performance, Balance, PWA & Leak Audit: v14.0 vs v15.0

- **Production Build (`npm run build`)**: **`0` TypeScript errors, `0` Vite chunk size warnings**, built in `826ms` (`index-C-Z41zAp.js` `180.10 kB`, `ui-hud-DiFrjCWw.js` `283.35 kB`, `engine-3d-I39WmcLt.js` `507.29 kB`, `three-vendor-DU_o7CrI.js` `528.38 kB`, CSS `87.95 kB` + `ui-hud` CSS `19.21 kB`).
- **Monte Carlo Regression (`node scripts/balance-sim.mjs`, 360 runs in `0.80s`)**: **ALL 6/6 TARGET BANDS PASS** (Normal Passive `0.0%`, Normal Balanced `82.9%`, Normal Optimal `100.0%`, Extreme Balanced `40.0%`, Extreme Optimal `94.3%`, Endless Optimal `199.0h`, Daily Seed `BLZ-1214-801E` deterministic `30/30` unique).
- **Playwright Chrome Metal/WebGL2 (`node scripts/qa.mjs`)**: **74/74 screenshots/PNGs PASS, `0` console errors, `0` page errors, `0` WebGL/shader warnings**.

| Viewport & Scene | v14.0 Draw Calls | v15.0 Draw Calls | Δ Calls | v14.0 FPS | v15.0 FPS | v15.0 Geoms | v15.0 Textures |
|---|---:|---:|---:|---:|---:|---:|---:|
| Mobile `01-mobile-title` | 100 | **100** | **`+0`** | 60 | **60** | 74 | 21 |
| Mobile `03-mobile-indoor-cutaway` | 84 | **84** | **`+0`** | 48 | **46** | 91 | 26 |
| Mobile `06-mobile-victory-heli` | 149 | **149** | **`+0`** | 39 | **52** | 134 | 40 |
| Mobile `49-mobile-polaroid-arctic-caption` | 137 | **137** | **`+0`** | 56 | **56** | 113 | 31 |
| Mobile `55-mobile-title-daily-streak` | 101 | **100** | `-1` | 58 | **58** | 74 | 21 |
| Mobile `56-mobile-mode-bests-wall` | 101 | **100** | `-1` | 56 | **56** | 74 | 21 |
| Mobile `64-mobile-30day-heatmap-wall` *(new v15.0)* | — | **100** | **`+0`** | — | **60** | 74 | 21 |
| Desktop `08a-desktop-opening-dive` | 111 | **111** | **`+0`** | 56 | **58** | 87 | 23 |
| Desktop `10-desktop-victory` *(peak)* | 161 | **161** | **`+0`** | 52 | **50** | 136 | 39 |
| Desktop `34-desktop-roof-melt-lv4-sparks` | 131 | **131** | **`+0`** | 53 | **56** | 141 | 45 |
| Desktop `39-desktop-thermal-indoor-cutaway` | 102 | **103** | `+1` | 50 | **54** | 141 | 45 |
| Desktop `47-desktop-wind-vane-ribbons` | 139 | **139** | **`+0`** | 60 | **60** | 141 | 45 |
| Desktop `50-desktop-mutator-mastery-wall` | 109 | **108** | `-1` | 58 | **56** | 82 | 21 |
| Desktop `52-desktop-eave-melt-porch-glow` | 134 | **134** | **`+0`** | 60 | **60** | 107 | 27 |
| Desktop `53-desktop-polaroid-contact-sheet-ui` | 127 | **127** | **`+0`** | 58 | **52** | 109 | 33 |
| Desktop `57-desktop-aurora-reflection-shimmer` | 140 | **140** | **`+0`** | 60 | **60** | 110 | 34 |
| Desktop `59-desktop-7day-calendar-wall` | 109 | **108** | `-1` | 56 | **58** | 82 | 21 |
| Desktop `60-desktop-warm-footprints-breath` *(new v15.0)* | — | **122** | **`+0` pooled** | — | **58** | 107 | 30 |
| Desktop `61-desktop-polaroid-frames-ui` *(new v15.0)* | — | **125** | **`+0`** | — | **48** | 122 | 38 |
| Desktop `63-desktop-30day-heatmap-wall` *(new v15.0)* | — | **108** | **`+0`** | — | **60** | 82 | 21 |

*Peak draw calls across all 74 scenes + leak audit: **`161 < 175` budget** (**exact `+0` over v14.0 peak `161`** — Warm-Carry Amber Footprints & `-40°C` Breath Plumes reuse existing `InstancedMesh` pools with `extraDrawCalls = 0`, `0` new geometries, `0` new textures; Polaroid 3-Frame Switcher, `9:16` Story Poster PNG export & `7日/30日` Heatmap Toggle are `+0` WebGL DC).*

**Automated v15.0 Subsystem Audits**:
- **Warm-Carry Amber Footprints & `-40°C` Breath Plumes Audit (`60`)**: Day 3 `-80.1°C` outdoor exit (`122` DC, `58 FPS`, `cutaway = 0`): `extraDrawCalls = 0`, `warmFootprintCount = 3`, `activeBreathPuffs = 5`, `huskyBreathActive = true`, `survivorBreathActive = true`, `heroWarmCarryRemainingSec = 1.75`, `reducedMotionDamped = false`. Under `setReducedMotion(true)`: `reducedMotionDamped = true` (restored `false`). After extended outdoor walk (`heroWarmCarryRemainingSec = 0`): `warmFootprintCount = 0`, `coldFootprintCount = 46`.
- **Polaroid 3 Vintage Frame Styles & `1080×1920` `9:16` Vertical Story Poster Audit (`61`, `62`, `49`)**:
  - Single `640×460` PNG border luminance/tint audit: `classic_ivory` (`avgLum = 237.69`), `darkroom_noir` (`avgLum = 25.96`), `aurora_frost` (`blueMinusRed = +63.27`).
  - `62-exported-story-poster-1080x1920.png`: `1080×1920` PNG (`2,834,307` bytes, `hearth_gold + aurora_frost`, `survivors = 3/3`, `sledDogAdopted = true`, `isFullMutatorMaster = true`, `dailyStreak = 3`, `recentDaysChecked = 5`):
    - All 4 vertical bands verified non-black (`0.9989–1.0`) & high visual variance (`topHeader stdDev=49.61`, `centerPhoto stdDev=45.25`, `middleRollCallAndStats stdDev=41.40`, `bottomCheckInStrip stdDev=40.97`).
    - Filter delta (`hearth_gold` vs `arctic_cyan` `centerPhoto.warmIndex`): **`114.12`** (`+54.39 → -59.73`).
    - Frame border luminance delta (`classic_ivory` vs `darkroom_noir`): **`212.53`** (`237.07 → 24.54`).
- **Achievement Wall `7日 ↔ 30日` Arctic Heatmap Toggle & Reload Persistence Audit (`63`, `64`, `59`)**: Verified 10 multi-week dates (`2026-11-19`..`2026-12-14`) persisted across real `page.reload()`. Both `#btn-daily-cal-7d` & `#btn-daily-cal-30d` verified `44px` tall. Desktop `1280×800` (`63`): `30` cells (`10` checked: `4` gold + `6` ice, `todayChecked = true`), `modalBodyScrollHeight = 522 === modalBodyClientHeight = 522`, `0` overflow. Mobile `390×844` (`64`): `30` cells, `gridScrollWidth = 318 === gridClientWidth = 318`, `scrollWidth = 390`.
- **3-Cycle Full-Feature `restart()` Geometry & Texture Leak Audit** (exercising `getFootprintBreathDebug()`, `setPolaroidFrameStyle('aurora_frost')`, `exportPolaroidStoryPoster(false)`, `setDailyCalendarRange('30d')`, and verifying `frameStyle` resets to `'classic_ivory'` on restart):
  - **Geometries**: **`124 → 124 → 124` (`delta = 0`)**
  - **Textures**: **`37 → 37 → 37` (`texDelta = 0`)** — **0 geometry leaks & 0 texture leaks**!
  - **Active Cycle Draw Calls**: `120 / 121 / 121` (`peak = 121 < 175`).
- **PWA & 5180 Hub Audit**: `/sw.js` `200 OK` (`Cache-Control: no-cache, must-revalidate`, `frostfall-3d-v15.0.0`), `swRegCount = 1`; `5180` Hub `6/6` cards intact with `frostfall-3d` displaying **`3D 旗舰 v15.0 · 热门直连`**, tags **`余温脚印 / 9:16战报海报 / 30日热力`**, and zero-ellipsis stats **`👑 满词条×2 · 🔥 连胜×4 · 118.4h`**.

---

### 5. Live Server Status & Sprint 16 v16.0 Handoff
- **Live Server (`5187`)**: Truly detached Node static server (`PPID 1`, PID `85339`, tracked in `server.pid` & `.serve-5187.pid`) listening on `http://0.0.0.0:5187`, verified `HTTP/1.1 200 OK` on `/` (`assets/index-C-Z41zAp.js`, `assets/ui-hud-DiFrjCWw.js`, `assets/engine-3d-I39WmcLt.js`), `/manifest.webmanifest`, `/sw.js` (`frostfall-3d-v15.0.0`), and `/icon-192.svg`.
- **Hub Server (`5180`)**: Untouched live process returning `HTTP/1.1 200 OK` serving updated `public/app.js` v15.0 card (`5179–5186` & `47635` untouched).
- **Sprint 16 — v16.0 Next-Horizon Ideas**:
  - **3D Hearth Chimney Ember Swirl & Window Condensation Frost-Melt Trails (`+0` DC)**: Animate subtle vertical frost-melt drip beads across warm indoor bunker windows when stove heat surges while exterior stays below `-60°C`, reusing existing window frost shaders.
  - **Polaroid Lightbox Film-Grain & Vignette Slider + Batch ZIP/All-3-Frame Export**: Let players fine-tune analog film grain intensity in the lightbox and export all 3 frames at once with matching frame style & filter.
  - **30-Day Heatmap Interactive Day-Detail Tooltip & Monthly Arctic Rank Badge**: Tapping/hovering any cleared day in the 30-day heatmap highlights date & streak context and awards a monthly Arctic Watcher rank (`极光巡守 / 极夜守望者 / 冰原传奇`).

---

## Overnight Multi-Agent Iteration Roadmap (v2.0 → v5.0)

### Sprint 2 — v2.0: Visual Cinematics, Performance Pooling & Day 3 Whiteout Drama
- **Lighting & Shader Upgrade**: Add custom post/emissive bloom halo around the furnace core, dynamic icicle growth along eaves as temperature drops below `-50°C`, glowing warm footprints/steam when stepping right out of the bunker, and a true Day 3 `-85°C` whiteout visibility wall + dramatic camera wind-buffet.
- **Draw-Call & Geometry Pooling Pass**: Merge/instance remaining static props (`world3d.ts` + `bunker3d.ts`) to cut draw calls from ~480 to `< 140` and eliminate geometry count drift across restarts.
- **Tactile World-Space Feedback**: Floating 3D `+1 🪨/+1 🪵` resource popups, 3D furnace temperature gauge ring on the boiler itself, and directional off-screen edge arrows pointing to active Military Airdrops and broken windows.

### Sprint 3 — v3.0: Deeper Survival Gameplay & Tactical Decisions
- **Active Survivor Assignments**: Let players tap a healthy survivor (`老陈` / `小林`) to assign roles — *Stoke Tender* (auto-adds coal when fuel < 35%), *Carpenter* (slowly patches cracked windows), or *Scout* (sends out a short sled run with risk of frostbite).
- **Outdoor Heat Beacons (Campfire Braziers)**: Craftable 3D portable coal braziers outdoors (costs 4 wood + 3 coal) that carve smaller orange melt circles halfway to distant landmarks (Pharmacy / Military Airdrop), creating an authentic Frostpunk heat-network across the snowy street!
- **Dynamic Events & Moral Choices**: Mid-run radio SOS events (a freezing wanderer knocks on the bunker door at Hour 30 — accept a 3rd survivor for more labor + higher food/coal burn, or share 2 food for a rare medkit/tool cache).

### Sprint 4 — v4.0: Richer Landmarks, Weather Hazards & Sled Upgrade
- **Hand-Sled / Backpack Upgrade Path**: Craftable 3D wooden snow-sled towed behind the hero with physical trail tracks, doubling haul capacity (`12 → 20`) at slight speed trade-off.
- **Blizzard Lightning / Frozen Wolf Pack / Falling Streetlamp Hazard**: Timed outdoor hazards with clear 3D ground telegraph rings so late-game scavenging stays thrilling even at Lv3 gear.
- **Interactive 3D Radio Tower & Rescue Flare Finale**: At Hour 66, players must light a rooftop signal flare (costs 2 coal + 1 wood) to guide the rescue helicopter through the `-85°C` storm; full landing + survivor boarding animation!

### Sprint 5 — v5.0: Meta Progression, Daily Seed & Polish
- **Difficulty Modes & Endless Frost Mode**: Normal (72h), Extreme (`-100°C` Hardcore), and Endless Survival leaderboard synced to `garden_games_stats_v1`.
- **Daily Blizzard Seed**: Deterministic landmark layout & storm schedule per calendar date with shareable survival card.
- **Audio & Haptics Polish**: Dynamic adaptive winter piano/cello ambient motif that swells warmly indoors and shifts tense during surges + optional mobile vibration on hammer/window-crack.
