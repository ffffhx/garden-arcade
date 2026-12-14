import {
  BRAZIER_BLUEPRINTS,
  METRO_SHELTER_SPEC,
  OVERPASS_SPEC,
  RADAR_STATION_SPEC,
  RESCUABLE_SURVIVOR_BLUEPRINTS,
  WINDOW_BLUEPRINTS,
  WORLD_CONFIG,
} from '../config';
import type { CompassThermalDebugState, GameStateSnapshot } from '../types';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAP_RADIUS = 37.5;
const WORLD_EXTENT = WORLD_CONFIG.playRadius + 1.5; // 33 world units -> 37.5 svg units
const MAP_SCALE = MAP_RADIUS / WORLD_EXTENT;
const COLD_ALERT_ARC_RADIUS = 43.5;
const COLD_ALERT_HALF_SPAN_RAD = (26 * Math.PI) / 180; // 52 deg arc span

function buildCompassArcPath(
  centerAngleRad: number,
  radius = COLD_ALERT_ARC_RADIUS,
  halfSpanRad = COLD_ALERT_HALF_SPAN_RAD,
): string {
  const startA = centerAngleRad - halfSpanRad;
  const endA = centerAngleRad + halfSpanRad;
  const x0 = Math.cos(startA) * radius;
  const y0 = Math.sin(startA) * radius;
  const x1 = Math.cos(endA) * radius;
  const y1 = Math.sin(endA) * radius;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${radius.toFixed(1)} ${radius.toFixed(1)} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number>
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
  }
  return el;
}

interface LandmarkMarkerRefs {
  group: SVGGElement;
  dot: SVGCircleElement;
  label: SVGTextElement;
  worldX: number;
  worldZ: number;
  isRadar?: boolean;
}

interface BeaconRefs {
  group: SVGGElement;
  pulse: SVGCircleElement;
  dot: SVGCircleElement;
}

/**
 * Pure DOM/SVG 0-WebGL-draw-call tactical snowfield micro-compass.
 * All SVG nodes are created once in constructor; `update()` mutates only
 * lightweight transform/attribute values with zero per-frame innerHTML rebuilds.
 */
export class TacticalCompass {
  private readonly root: HTMLDivElement;
  private readonly northText: SVGTextElement;
  private readonly windGroup: SVGGElement;
  private readonly coreGlow: SVGCircleElement;
  private readonly landmarkMarkers: LandmarkMarkerRefs[] = [];
  private readonly brazierCircles: SVGCircleElement[] = [];
  private readonly airdropBeacon: BeaconRefs;
  private readonly distressBeacons: BeaconRefs[] = [];
  private readonly heroGroup: SVGGElement;
  private readonly heroCone: SVGPathElement;

  // v11.0 Pure SVG Thermal Infrared Mode layer (pre-allocated once in constructor, 0 WebGL draw calls)
  private readonly thermalLayer: SVGGElement;
  private readonly thermalShelterHeat: SVGCircleElement;
  private readonly thermalBrazierBlobs: SVGCircleElement[] = [];
  private readonly thermalMetroZone: SVGCircleElement;
  private readonly thermalWindowArcs: SVGPathElement[] = [];
  private readonly thermalColdFrontArc: SVGPathElement;
  private readonly thermalDebugState: CompassThermalDebugState = {
    thermalActive: false,
    thermalBlend: 0,
    litBrazierHeatBlobs: 0,
    metroZoneActive: false,
    coldAlertArcActive: false,
    coldAlertReason: 'none',
  };

  private visible = true;
  private modeActive = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'tactical-compass';
    this.root.className = 'tactical-compass';
    this.root.dataset.qa = 'tactical-compass';
    this.root.dataset.visible = '1';
    this.root.dataset.thermal = '0';
    this.root.setAttribute('aria-hidden', 'true');

    const svg = createSvgEl('svg', {
      viewBox: '-50 -50 100 100',
      class: 'tactical-compass-svg',
    });

    // Defs: warm furnace core radial glow + outer glass rim gradient
    const defs = createSvgEl('defs');
    const coreGrad = createSvgEl('radialGradient', {
      id: 'compass-core-glow',
      cx: '50%',
      cy: '50%',
      r: '50%',
    });
    coreGrad.append(
      createSvgEl('stop', { offset: '0%', 'stop-color': '#fef08a', 'stop-opacity': '0.95' }),
      createSvgEl('stop', { offset: '42%', 'stop-color': '#fb923c', 'stop-opacity': '0.58' }),
      createSvgEl('stop', { offset: '100%', 'stop-color': '#ea580c', 'stop-opacity': '0' })
    );

    const heroConeGrad = createSvgEl('linearGradient', {
      id: 'compass-hero-cone',
      x1: '0%',
      y1: '100%',
      x2: '0%',
      y2: '0%',
    });
    heroConeGrad.append(
      createSvgEl('stop', { offset: '0%', 'stop-color': '#38bdf8', 'stop-opacity': '0.68' }),
      createSvgEl('stop', { offset: '100%', 'stop-color': '#7dd3fc', 'stop-opacity': '0.05' })
    );

    // v11.0 Thermal infrared gradients (polar-indigo base, shelter crimson-amber core, brazier blobs, emerald metro zone)
    const thermalBgGrad = createSvgEl('radialGradient', {
      id: 'compass-thermal-bg',
      cx: '50%',
      cy: '50%',
      r: '52%',
    });
    thermalBgGrad.append(
      createSvgEl('stop', { offset: '0%', 'stop-color': '#151952', 'stop-opacity': '0.92' }),
      createSvgEl('stop', { offset: '68%', 'stop-color': '#0b1138', 'stop-opacity': '0.94' }),
      createSvgEl('stop', { offset: '100%', 'stop-color': '#060922', 'stop-opacity': '0.96' })
    );

    const thermalCoreGrad = createSvgEl('radialGradient', {
      id: 'compass-thermal-core',
      cx: '50%',
      cy: '50%',
      r: '50%',
    });
    thermalCoreGrad.append(
      createSvgEl('stop', { offset: '0%', 'stop-color': '#fff7cc', 'stop-opacity': '0.96' }),
      createSvgEl('stop', { offset: '34%', 'stop-color': '#fb923c', 'stop-opacity': '0.82' }),
      createSvgEl('stop', { offset: '68%', 'stop-color': '#ef4444', 'stop-opacity': '0.46' }),
      createSvgEl('stop', { offset: '100%', 'stop-color': '#991b1b', 'stop-opacity': '0' })
    );

    const thermalBrazierGrad = createSvgEl('radialGradient', {
      id: 'compass-thermal-brazier',
      cx: '50%',
      cy: '50%',
      r: '50%',
    });
    thermalBrazierGrad.append(
      createSvgEl('stop', { offset: '0%', 'stop-color': '#fef08a', 'stop-opacity': '0.92' }),
      createSvgEl('stop', { offset: '42%', 'stop-color': '#fb923c', 'stop-opacity': '0.68' }),
      createSvgEl('stop', { offset: '78%', 'stop-color': '#ea580c', 'stop-opacity': '0.26' }),
      createSvgEl('stop', { offset: '100%', 'stop-color': '#c2410c', 'stop-opacity': '0' })
    );

    const thermalMetroGrad = createSvgEl('radialGradient', {
      id: 'compass-thermal-metro',
      cx: '50%',
      cy: '50%',
      r: '50%',
    });
    thermalMetroGrad.append(
      createSvgEl('stop', { offset: '0%', 'stop-color': '#6ee7b7', 'stop-opacity': '0.78' }),
      createSvgEl('stop', { offset: '55%', 'stop-color': '#10b981', 'stop-opacity': '0.44' }),
      createSvgEl('stop', { offset: '100%', 'stop-color': '#0d9488', 'stop-opacity': '0' })
    );

    defs.append(
      coreGrad,
      heroConeGrad,
      thermalBgGrad,
      thermalCoreGrad,
      thermalBrazierGrad,
      thermalMetroGrad
    );
    svg.appendChild(defs);

    // Background radar grid rings & crosshairs
    svg.append(
      createSvgEl('circle', {
        cx: 0,
        cy: 0,
        r: 46.5,
        fill: 'rgba(8, 17, 30, 0.72)',
        stroke: 'rgba(148, 210, 255, 0.34)',
        'stroke-width': 1.35,
      }),
      createSvgEl('circle', {
        cx: 0,
        cy: 0,
        r: 31,
        fill: 'none',
        stroke: 'rgba(148, 210, 255, 0.14)',
        'stroke-width': 0.8,
        'stroke-dasharray': '2.5 2.5',
      }),
      createSvgEl('circle', {
        cx: 0,
        cy: 0,
        r: 16,
        fill: 'none',
        stroke: 'rgba(251, 146, 60, 0.2)',
        'stroke-width': 0.75,
      }),
      createSvgEl('line', {
        x1: -41,
        y1: 0,
        x2: 41,
        y2: 0,
        stroke: 'rgba(148, 210, 255, 0.12)',
        'stroke-width': 0.65,
      }),
      createSvgEl('line', {
        x1: 0,
        y1: -41,
        x2: 0,
        y2: 41,
        stroke: 'rgba(148, 210, 255, 0.12)',
        'stroke-width': 0.65,
      })
    );

    // v11.0 Pre-allocated Thermal Infrared Mode overlay group (0 WebGL draw calls, 0 per-frame DOM creation)
    this.thermalLayer = createSvgEl('g', {
      'data-compass-part': 'thermal-layer',
      visibility: 'hidden',
      opacity: '0',
    });

    // Deep polar-indigo infrared background tint & thermal radar grid rings
    this.thermalLayer.append(
      createSvgEl('circle', {
        cx: 0,
        cy: 0,
        r: 46.1,
        fill: 'url(#compass-thermal-bg)',
        stroke: 'rgba(167, 139, 250, 0.54)',
        'stroke-width': 1.25,
        'data-compass-part': 'thermal-bg',
      }),
      createSvgEl('circle', {
        cx: 0,
        cy: 0,
        r: 31,
        fill: 'none',
        stroke: 'rgba(129, 140, 248, 0.24)',
        'stroke-width': 0.75,
        'stroke-dasharray': '2.2 2.4',
      }),
      createSvgEl('circle', {
        cx: 0,
        cy: 0,
        r: 16,
        fill: 'none',
        stroke: 'rgba(251, 146, 60, 0.3)',
        'stroke-width': 0.75,
      }),
      createSvgEl('line', {
        x1: -41,
        y1: 0,
        x2: 41,
        y2: 0,
        stroke: 'rgba(129, 140, 248, 0.16)',
        'stroke-width': 0.6,
      }),
      createSvgEl('line', {
        x1: 0,
        y1: -41,
        x2: 0,
        y2: 41,
        stroke: 'rgba(129, 140, 248, 0.16)',
        'stroke-width': 0.6,
      })
    );

    // Main shelter radial warm-amber/crimson thermal heat-spot
    this.thermalShelterHeat = createSvgEl('circle', {
      cx: 0,
      cy: 0,
      r: 14,
      fill: 'url(#compass-thermal-core)',
      opacity: '0.85',
      'data-compass-part': 'thermal-shelter-heat',
    });
    this.thermalLayer.appendChild(this.thermalShelterHeat);

    // 4 pre-allocated radial warm-orange heat-blob circles for the 4 outdoor Heat Braziers
    for (let i = 0; i < BRAZIER_BLUEPRINTS.length; i++) {
      const blob = createSvgEl('circle', {
        cx: 0,
        cy: 0,
        r: 7.2,
        fill: 'url(#compass-thermal-brazier)',
        visibility: 'hidden',
        opacity: '0',
        'data-compass-part': 'thermal-brazier-heat',
      });
      this.thermalLayer.appendChild(blob);
      this.thermalBrazierBlobs.push(blob);
    }

    // Emerald-teal insulated windbreak zone glow circle projected at SE Metro Entrance
    this.thermalMetroZone = createSvgEl('circle', {
      cx: 0,
      cy: 0,
      r: 7.4,
      fill: 'url(#compass-thermal-metro)',
      stroke: 'rgba(52, 211, 153, 0.58)',
      'stroke-width': 0.85,
      opacity: '0.88',
      'data-compass-part': 'thermal-metro-zone',
    });
    this.thermalLayer.appendChild(this.thermalMetroZone);

    // Electric ice-cyan directional cold-alert perimeter arcs (3 window slots + 1 incoming cold-front slot)
    const coldAlertsGroup = createSvgEl('g', { 'data-compass-part': 'thermal-cold-alerts' });
    for (let i = 0; i < WINDOW_BLUEPRINTS.length; i++) {
      const arc = createSvgEl('path', {
        d: '',
        fill: 'none',
        stroke: '#38f8ff',
        'stroke-width': 2.5,
        'stroke-linecap': 'round',
        visibility: 'hidden',
        opacity: '0.95',
        'data-compass-part': 'thermal-window-arc',
      });
      coldAlertsGroup.appendChild(arc);
      this.thermalWindowArcs.push(arc);
    }
    this.thermalColdFrontArc = createSvgEl('path', {
      d: '',
      fill: 'none',
      stroke: '#7dd3fc',
      'stroke-width': 2.35,
      'stroke-linecap': 'round',
      visibility: 'hidden',
      opacity: '0.92',
      'data-compass-part': 'thermal-front-arc',
    });
    coldAlertsGroup.appendChild(this.thermalColdFrontArc);
    this.thermalLayer.appendChild(coldAlertsGroup);

    svg.appendChild(this.thermalLayer);

    // Shelter heat core marker at (0, 0)
    this.coreGlow = createSvgEl('circle', {
      cx: 0,
      cy: 0,
      r: 9.5,
      fill: 'url(#compass-core-glow)',
      'data-compass-part': 'shelter-glow',
    });
    const coreDot = createSvgEl('circle', {
      cx: 0,
      cy: 0,
      r: 3.1,
      fill: '#fb923c',
      stroke: '#fef3c7',
      'stroke-width': 0.9,
      'data-compass-part': 'shelter-core',
    });
    svg.append(this.coreGlow, coreDot);

    // 4 outdoor Heat Braziers (pre-allocated)
    const brazierLayer = createSvgEl('g', { 'data-compass-part': 'braziers' });
    for (let i = 0; i < BRAZIER_BLUEPRINTS.length; i++) {
      const circle = createSvgEl('circle', {
        cx: 0,
        cy: 0,
        r: 2.1,
        fill: 'none',
        stroke: 'rgba(148, 210, 255, 0.34)',
        'stroke-width': 0.95,
      });
      brazierLayer.appendChild(circle);
      this.brazierCircles.push(circle);
    }
    svg.appendChild(brazierLayer);

    // 3 far landmarks (Overpass NW, Radar N, Metro SE)
    const landmarkSpecs = [
      {
        code: 'NW',
        worldX: OVERPASS_SPEC.x,
        worldZ: OVERPASS_SPEC.z,
        color: '#fbbf24',
        stroke: '#fef3c7',
        isRadar: false,
      },
      {
        code: 'N',
        worldX: RADAR_STATION_SPEC.x,
        worldZ: RADAR_STATION_SPEC.z,
        color: '#2dd4bf',
        stroke: '#ccfbf1',
        isRadar: true,
      },
      {
        code: 'SE',
        worldX: METRO_SHELTER_SPEC.x,
        worldZ: METRO_SHELTER_SPEC.z,
        color: '#34d399',
        stroke: '#d1fae5',
        isRadar: false,
      },
    ];
    const landmarkLayer = createSvgEl('g', { 'data-compass-part': 'landmarks' });
    for (const lm of landmarkSpecs) {
      const group = createSvgEl('g', { transform: 'translate(0,0)' });
      const dot = createSvgEl('circle', {
        cx: 0,
        cy: 0,
        r: 2.8,
        fill: lm.color,
        stroke: lm.stroke,
        'stroke-width': 0.85,
      });
      const label = createSvgEl('text', {
        x: 0,
        y: -4.2,
        'text-anchor': 'middle',
        fill: lm.stroke,
        'font-size': 5.6,
        'font-weight': 800,
        'letter-spacing': '0.02em',
        class: 'compass-landmark-label',
      });
      label.textContent = lm.code;
      group.append(dot, label);
      landmarkLayer.appendChild(group);
      this.landmarkMarkers.push({
        group,
        dot,
        label,
        worldX: lm.worldX,
        worldZ: lm.worldZ,
        isRadar: lm.isRadar,
      });
    }
    svg.appendChild(landmarkLayer);

    // Active Military Airdrop beacon (pulsing gold)
    const createBeacon = (cls: string, fill: string, stroke: string): BeaconRefs => {
      const group = createSvgEl('g', {
        visibility: 'hidden',
        class: `compass-beacon ${cls}`,
      });
      const pulse = createSvgEl('circle', {
        cx: 0,
        cy: 0,
        r: 5.5,
        fill: 'none',
        stroke,
        'stroke-width': 1.2,
        class: 'compass-beacon-pulse',
      });
      const dot = createSvgEl('circle', {
        cx: 0,
        cy: 0,
        r: 2.7,
        fill,
        stroke: '#fff',
        'stroke-width': 0.85,
      });
      group.append(pulse, dot);
      return { group, pulse, dot };
    };

    this.airdropBeacon = createBeacon('beacon-airdrop', '#facc15', '#fde047');
    svg.appendChild(this.airdropBeacon.group);

    // SOS Distress beacons (pulsing crimson)
    for (let i = 0; i < Math.max(2, RESCUABLE_SURVIVOR_BLUEPRINTS.length); i++) {
      const beacon = createBeacon('beacon-sos', '#f43f5e', '#fb7185');
      svg.appendChild(beacon.group);
      this.distressBeacons.push(beacon);
    }

    // Hero live position dot + facing directional cone
    this.heroGroup = createSvgEl('g', {
      transform: 'translate(0,0)',
      'data-compass-part': 'hero',
    });
    this.heroCone = createSvgEl('path', {
      d: 'M 0 0 L -5.4 -12.5 A 13 13 0 0 1 5.4 -12.5 Z',
      fill: 'url(#compass-hero-cone)',
    });
    const heroDot = createSvgEl('circle', {
      cx: 0,
      cy: 0,
      r: 2.7,
      fill: '#ffffff',
      stroke: '#38bdf8',
      'stroke-width': 1.2,
    });
    this.heroGroup.append(this.heroCone, heroDot);
    svg.appendChild(this.heroGroup);

    // Rim North indicator ("N")
    this.northText = createSvgEl('text', {
      x: 0,
      y: -41.2,
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
      fill: '#7dd3fc',
      'font-size': 7,
      'font-weight': 900,
      'data-compass-part': 'north',
    });
    this.northText.textContent = 'N';
    svg.appendChild(this.northText);

    // Rim wind direction arrow
    this.windGroup = createSvgEl('g', {
      transform: 'rotate(0)',
      'data-compass-part': 'wind',
    });
    const windArrow = createSvgEl('path', {
      d: 'M 0 -46.8 L -3.1 -41.4 L 0 -42.8 L 3.1 -41.4 Z',
      fill: '#93c5fd',
      stroke: '#e0f2fe',
      'stroke-width': 0.55,
      opacity: '0.92',
    });
    this.windGroup.appendChild(windArrow);
    svg.appendChild(this.windGroup);

    this.root.appendChild(svg);
    parent.appendChild(this.root);
    this.syncDisplay();
  }

  public getElement(): HTMLElement {
    return this.root;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.root.dataset.visible = visible ? '1' : '0';
    this.syncDisplay();
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public setShifted(shifted: boolean): void {
    this.root.classList.toggle('shifted-for-radio', shifted);
  }

  public getThermalDebugState(): CompassThermalDebugState {
    return { ...this.thermalDebugState };
  }

  private syncDisplay(): void {
    const show = this.visible && this.modeActive;
    this.root.style.display = show ? 'flex' : 'none';
  }

  private projectPoint(
    wx: number,
    wz: number,
    cosYaw: number,
    sinYaw: number,
    clampRadius = MAP_RADIUS + 1.5
  ): { x: number; y: number } {
    let sx = (wx * cosYaw - wz * sinYaw) * MAP_SCALE;
    let sy = (wx * sinYaw + wz * cosYaw) * MAP_SCALE;
    const dist = Math.hypot(sx, sy);
    if (dist > clampRadius && dist > 1e-4) {
      const k = clampRadius / dist;
      sx *= k;
      sy *= k;
    }
    return { x: sx, y: sy };
  }

  public update(state: GameStateSnapshot, cameraYaw = 0, thermalBlend = 0): void {
    const shouldBeActive = state.mode === 'playing';
    if (shouldBeActive !== this.modeActive) {
      this.modeActive = shouldBeActive;
      this.syncDisplay();
    }

    const clampedBlend = shouldBeActive
      ? Math.max(0, Math.min(1, Number.isFinite(thermalBlend) ? thermalBlend : 0))
      : 0;
    const layerVisible = shouldBeActive && clampedBlend >= 0.02;
    const thermalActive = shouldBeActive && clampedBlend > 0.08;

    this.root.classList.toggle('is-thermal', thermalActive);
    this.root.dataset.thermal = thermalActive ? '1' : '0';
    this.thermalLayer.setAttribute('visibility', layerVisible ? 'visible' : 'hidden');
    this.thermalLayer.setAttribute('opacity', clampedBlend.toFixed(3));

    if (!shouldBeActive) {
      this.thermalDebugState.thermalActive = false;
      this.thermalDebugState.thermalBlend = 0;
      this.thermalDebugState.litBrazierHeatBlobs = 0;
      this.thermalDebugState.metroZoneActive = false;
      this.thermalDebugState.coldAlertArcActive = false;
      this.thermalDebugState.coldAlertReason = 'none';
      return;
    }

    const cosYaw = Math.cos(cameraYaw);
    const sinYaw = Math.sin(cameraYaw);

    // Update Thermal Infrared Mode layer + debug state (computed even if compass is hidden so QA debug stays accurate)
    let litBrazierCount = 0;
    for (let i = 0; i < this.thermalBrazierBlobs.length; i++) {
      const b = state.braziers[i];
      const blob = this.thermalBrazierBlobs[i];
      if (b && b.built && b.fuel > 0) {
        litBrazierCount++;
        if (layerVisible) {
          const pt = this.projectPoint(b.x, b.z, cosYaw, sinYaw);
          const bHeat = Math.max(0, Math.min(1.2, b.heatOutput));
          const bMeltSvg = b.meltRadius * MAP_SCALE * 1.1;
          const blobR = Math.max(5.8, Math.min(11.5, Math.max(bMeltSvg, 6.2 + bHeat * 3.4)));
          blob.setAttribute('visibility', 'visible');
          blob.setAttribute('cx', pt.x.toFixed(1));
          blob.setAttribute('cy', pt.y.toFixed(1));
          blob.setAttribute('r', blobR.toFixed(1));
          blob.setAttribute('opacity', (0.48 + Math.min(0.48, bHeat * 0.45)).toFixed(2));
        }
      } else if (layerVisible) {
        blob.setAttribute('visibility', 'hidden');
        blob.setAttribute('opacity', '0');
      }
    }

    let brokenWindowCount = 0;
    for (let i = 0; i < this.thermalWindowArcs.length; i++) {
      const win = state.windows[i];
      const arc = this.thermalWindowArcs[i];
      if (win && win.broken) {
        brokenWindowCount++;
        if (layerVisible) {
          const sx = win.x * cosYaw - win.z * sinYaw;
          const sy = win.x * sinYaw + win.z * cosYaw;
          const dirAngle = Math.atan2(sy, sx);
          arc.setAttribute('d', buildCompassArcPath(dirAngle));
          arc.setAttribute('visibility', 'visible');
        }
      } else if (layerVisible) {
        arc.setAttribute('visibility', 'hidden');
      }
    }

    const coldFrontActive = Boolean(
      state.icequake.active ||
        state.weather.surgeActive ||
        (state.icequake.warningSec !== null && state.icequake.warningSec <= 25),
    );
    if (layerVisible) {
      // Shelter radial warm-amber/crimson thermal heat-spot driven by furnace heatOutput & meltRadius
      const furnaceHeat = Math.max(0, Math.min(1.2, state.furnace.heatOutput));
      const meltSvgR = state.furnace.meltRadius * MAP_SCALE * 1.15;
      const shelterR = Math.max(8.5, Math.min(22.5, Math.max(meltSvgR, 9.0 + furnaceHeat * 8.5)));
      this.thermalShelterHeat.setAttribute('r', shelterR.toFixed(1));
      this.thermalShelterHeat.setAttribute('opacity', (0.36 + Math.min(0.62, furnaceHeat * 0.58)).toFixed(2));

      // Emerald-teal SE Metro Entrance insulated windbreak zone glow circle
      const metroPt = this.projectPoint(METRO_SHELTER_SPEC.x, METRO_SHELTER_SPEC.z, cosYaw, sinYaw, 35.5);
      const metroR = Math.max(6.2, METRO_SHELTER_SPEC.shelterRadius * MAP_SCALE * 1.18);
      this.thermalMetroZone.setAttribute('cx', metroPt.x.toFixed(1));
      this.thermalMetroZone.setAttribute('cy', metroPt.y.toFixed(1));
      this.thermalMetroZone.setAttribute('r', metroR.toFixed(1));
      this.thermalMetroZone.setAttribute('opacity', state.player.inMetroShelter ? '0.98' : '0.82');

      // Incoming cold-front / blizzard wind direction alert arc
      if (coldFrontActive) {
        const rawWx = state.weather.windX === 0 && state.weather.windZ === 0 ? -3.5 : state.weather.windX;
        const rawWz = state.weather.windX === 0 && state.weather.windZ === 0 ? 1.8 : state.weather.windZ;
        // Point into the incoming cold front origin (-windX, -windZ)
        const inWx = -rawWx;
        const inWz = -rawWz;
        const fx = inWx * cosYaw - inWz * sinYaw;
        const fy = inWx * sinYaw + inWz * cosYaw;
        const frontAngle = Math.atan2(fy, fx);
        this.thermalColdFrontArc.setAttribute('d', buildCompassArcPath(frontAngle));
        this.thermalColdFrontArc.setAttribute('visibility', 'visible');
        this.thermalColdFrontArc.setAttribute(
          'stroke',
          state.icequake.active ? '#38f8ff' : '#7dd3fc',
        );
      } else {
        this.thermalColdFrontArc.setAttribute('visibility', 'hidden');
      }
    }

    const hasBrokenWindow = brokenWindowCount > 0;
    const rawColdReason: CompassThermalDebugState['coldAlertReason'] =
      hasBrokenWindow && coldFrontActive
        ? 'both'
        : hasBrokenWindow
          ? 'window'
          : coldFrontActive
            ? 'cold_front'
            : 'none';

    this.thermalDebugState.thermalActive = thermalActive;
    this.thermalDebugState.thermalBlend = Number(clampedBlend.toFixed(3));
    this.thermalDebugState.litBrazierHeatBlobs = thermalActive ? litBrazierCount : 0;
    this.thermalDebugState.metroZoneActive = thermalActive;
    this.thermalDebugState.coldAlertArcActive = thermalActive && (hasBrokenWindow || coldFrontActive);
    this.thermalDebugState.coldAlertReason = thermalActive ? rawColdReason : 'none';

    if (!this.visible || !this.modeActive) return;

    // 1. Shelter core glow scales subtly with furnace heat output
    const heatR = 6.5 + Math.max(0, Math.min(1, state.furnace.heatOutput)) * 6.5;
    this.coreGlow.setAttribute('r', heatR.toFixed(1));
    this.coreGlow.setAttribute(
      'opacity',
      (0.35 + Math.max(0, Math.min(1, state.furnace.heatOutput)) * 0.65).toFixed(2)
    );

    // 2. North rim marker (world direction (0, -1))
    const northX = sinYaw * 42.2;
    const northY = -cosYaw * 42.2;
    this.northText.setAttribute('x', northX.toFixed(1));
    this.northText.setAttribute('y', northY.toFixed(1));

    // 3. Rim wind direction arrow driven by weather.windX / weather.windZ
    const wMag = Math.hypot(state.weather.windX, state.weather.windZ);
    if (wMag > 1e-3) {
      const wScreenX = state.weather.windX * cosYaw - state.weather.windZ * sinYaw;
      const wScreenY = state.weather.windX * sinYaw + state.weather.windZ * cosYaw;
      // Rotate arrow (pointing UP at 0 deg) to show wind travel vector around rim
      const windDeg = (Math.atan2(wScreenX, -wScreenY) * 180) / Math.PI;
      this.windGroup.setAttribute('transform', `rotate(${windDeg.toFixed(1)})`);
      this.windGroup.setAttribute('opacity', (0.55 + Math.min(0.45, state.weather.stormIntensity * 0.45)).toFixed(2));
    }

    // 4. Three far expedition landmarks
    for (const lm of this.landmarkMarkers) {
      const pt = this.projectPoint(lm.worldX, lm.worldZ, cosYaw, sinYaw, 35.5);
      lm.group.setAttribute('transform', `translate(${pt.x.toFixed(1)},${pt.y.toFixed(1)})`);
      if (lm.isRadar) {
        lm.dot.setAttribute('fill', state.radarStation.calibrated ? '#5eead4' : '#38bdf8');
        lm.dot.setAttribute('r', state.radarStation.calibrated ? '3.1' : '2.7');
      }
      // Keep tiny label cleanly inside circle
      lm.label.setAttribute('y', pt.y < -25 ? '8.0' : '-4.3');
    }

    // 5. Up to 4 outdoor Heat Braziers
    for (let i = 0; i < this.brazierCircles.length; i++) {
      const c = this.brazierCircles[i];
      const b = state.braziers[i];
      if (!b) {
        c.setAttribute('visibility', 'hidden');
        continue;
      }
      c.setAttribute('visibility', 'visible');
      const pt = this.projectPoint(b.x, b.z, cosYaw, sinYaw);
      c.setAttribute('cx', pt.x.toFixed(1));
      c.setAttribute('cy', pt.y.toFixed(1));
      if (b.built && b.fuel > 0) {
        c.setAttribute('r', '2.7');
        c.setAttribute('fill', '#fb923c');
        c.setAttribute('stroke', '#fef08a');
        c.setAttribute('stroke-width', '1.05');
      } else if (b.built) {
        c.setAttribute('r', '2.3');
        c.setAttribute('fill', 'rgba(251, 146, 60, 0.22)');
        c.setAttribute('stroke', '#fb923c');
        c.setAttribute('stroke-width', '0.9');
      } else {
        c.setAttribute('r', '2.0');
        c.setAttribute('fill', 'none');
        c.setAttribute('stroke', 'rgba(148, 210, 255, 0.34)');
        c.setAttribute('stroke-width', '0.85');
      }
    }

    // 6. Active Military Airdrop beacon
    const airdrop = state.nodes.find((n) => n.kind === 'airdrop' && n.active && n.remaining > 0);
    if (airdrop) {
      const pt = this.projectPoint(airdrop.x, airdrop.z, cosYaw, sinYaw);
      this.airdropBeacon.group.setAttribute('visibility', 'visible');
      this.airdropBeacon.group.setAttribute(
        'transform',
        `translate(${pt.x.toFixed(1)},${pt.y.toFixed(1)})`
      );
    } else {
      this.airdropBeacon.group.setAttribute('visibility', 'hidden');
    }

    // 7. Active SOS Distress beacons
    let sosIdx = 0;
    for (const d of state.distress) {
      if (d.status !== 'waiting') continue;
      if (sosIdx >= this.distressBeacons.length) break;
      const beacon = this.distressBeacons[sosIdx++];
      const pt = this.projectPoint(d.x, d.z, cosYaw, sinYaw);
      beacon.group.setAttribute('visibility', 'visible');
      beacon.group.setAttribute('transform', `translate(${pt.x.toFixed(1)},${pt.y.toFixed(1)})`);
    }
    for (let i = sosIdx; i < this.distressBeacons.length; i++) {
      this.distressBeacons[i].group.setAttribute('visibility', 'hidden');
    }

    // 8. Hero live position + facing directional cone
    const heroPt = this.projectPoint(state.player.x, state.player.z, cosYaw, sinYaw);
    this.heroGroup.setAttribute(
      'transform',
      `translate(${heroPt.x.toFixed(1)},${heroPt.y.toFixed(1)})`
    );
    const fx = Math.sin(state.player.facing - cameraYaw);
    const fy = Math.cos(state.player.facing - cameraYaw);
    const heroDeg = (Math.atan2(fx, -fy) * 180) / Math.PI;
    this.heroCone.setAttribute('transform', `rotate(${heroDeg.toFixed(1)})`);
  }
}
