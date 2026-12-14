# Garden Arcade · 掌上原创游戏厅

> **Play Online Now (Zero Backend / GitHub Pages):**  
> 🎮 **[进入统一游戏大厅 · Garden Arcade Hub](https://ffffhx.github.io/garden-arcade/)**  
> 🔥 **[头号旗舰直达 · 《极寒72小时 3D》v15.0](https://ffffhx.github.io/garden-arcade/games/frostfall-3d/)**

A pure-static, zero-backend arcade collection featuring our flagship 15-sprint Three.js survival epic **《极寒72小时 3D》v15.0 (Frostfall: Last Shelter 3D)** plus **5 original hyper-casual & puzzle web games**, unified under a dark glassmorphic Arcade Hub with shared same-origin `localStorage` trophies and mobile-first responsive controls.

---

## Featured Lineup (6 Playable Games)

| # | Game | Genre | Online Direct Link | Core Highlights |
| :-: | :--- | :--- | :--- | :--- |
| 1 | **🔥 极寒72小时 3D (v15.0 Flagship)**<br>`Frostfall: Last Shelter 3D` | 3D Survival<br>`Three.js` | [立即开玩](https://ffffhx.github.io/garden-arcade/games/frostfall-3d/) | 15-sprint evolution ([`ITERATION_LOG.md`](./games/frostfall-3d/ITERATION_LOG.md)): `-100°C` blizzard & polar aurora shader, warm-carry amber footprints, rhythmic breath plumes, 3D arctic husky companion, steampunk shelter upgrades, thermal vision, stackable challenge mutators, 3-frame Polaroid gallery & `9:16` expedition poster export, 30-day check-in heatmap, 12 achievements & 72h helicopter rescue finale. |
| 2 | **弹球印钞机**<br>`Multiplier Pinball` | Roguelike Pinball | [立即开玩](https://ffffhx.github.io/garden-arcade/games/multiplier-pinball/) | Physics-driven pachinko/pinball board with chain-reaction multiplier pegs, Fever bursts, upgrade cards, and daily seeded runs. |
| 3 | **拆弹拧螺丝**<br>`Bolt Pop!` | Mechanical Puzzle | [立即开玩](https://ffffhx.github.io/garden-arcade/games/bolt-pop/) | Solver-verified multi-layer mechanical plate disassembly with real gravity drops, color-matching screw trays, and streak combos. |
| 4 | **极寒72小时 2D**<br>`Frostfall 72H · 实景交互版` | 2D Survival | [立即开玩](https://ffffhx.github.io/garden-arcade/games/frostfall-shelter/) | Atmospheric day/night scavenging and furnace temperature balancing in a crisp 2D interactive shelter edition. |
| 5 | **一刀切半：贪心切割王**<br>`Slice Greed` | Precision Arcade | [立即开玩](https://ffffhx.github.io/garden-arcade/games/slice-greed/) | Cyber-neon polygon slicing risk-vs-reward arcade: cut as close to target ratios as you dare in 10-second adrenaline rounds. |
| 6 | **磁阵突围 3D**<br>`Magnet Rush 3D` | 3D Action Runner<br>`Three.js` | [立即开玩](https://ffffhx.github.io/garden-arcade/games/magnet-rush-3d/) | High-speed 3D squad runner with instant N/S magnetic polarity switching and dual-mode railgun boss encounters. |

---

## Pure-Static Unified Hub (`hub/`)

- **Zero Node / Backend Dependencies**: 100% static HTML/CSS/ES Modules using relative paths (`./games/<slug>/index.html`).
- **Flagship Spotlight**: Highlights **《极寒72小时 3D》v15.0** in both the animated aurora Hero banner and the #1 flagship card.
- **Same-Origin Trophy Wall**: Aggregates personal records, survival hours, achievements, streaks, and play counts across all 6 games from `localStorage`.
- **Seamless Fullscreen Player**: Launch any game inside the hub (`#play/<slug>`) with a compact floating `← 大厅` pill, or open any game standalone in a new tab.
- **Procedural Canvas Posters**: Every card renders a live, DPR-aware animated Canvas poster that automatically pauses while playing to give 100% frame budget to the active game.

---

## Repository Structure

```text
garden-arcade/
├── hub/                        # Pure-static unified Arcade Hub (zero backend)
│   ├── index.html
│   ├── app.js
│   ├── posters.js
│   └── styles.css
├── games/
│   ├── frostfall-3d/           # Flagship: 极寒72小时 3D v15.0 (+ ITERATION_LOG.md)
│   ├── multiplier-pinball/     # 弹球印钞机
│   ├── bolt-pop/               # 拆弹拧螺丝
│   ├── frostfall-shelter/      # 极寒72小时 2D 实景交互版
│   ├── slice-greed/            # 一刀切半：贪心切割王
│   └── magnet-rush-3d/         # 磁阵突围 3D
├── scripts/
│   └── build-site.mjs          # One-click static site builder (`vite build --base=./`)
└── package.json
```

---

## Local One-Click Build & Preview

Requires **Node.js 20+** and **npm**.

```bash
# Build all 6 games with relative base (`./`) and assemble the complete static site into `.site/`
npm run build:site

# Preview locally (serves `.site/` at http://localhost:4173)
npm run preview:site
```

Every individual game can also be developed standalone inside `games/<slug>/`:

```bash
cd games/frostfall-3d
npm install
npm run dev
```
