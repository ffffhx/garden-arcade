import type { GameState, ShelterSurvivor, WindowBreach } from '../types.ts';
import { DAY_CONFIGS, LOGICAL_H, LOGICAL_W, NIGHT_LAYOUT, RESOURCE_META } from '../engine/config.ts';
import {
  createSnowPool,
  drawFrostVignette,
  roundRectPath,
  updateAndDrawSnow,
} from './frostEffects.ts';

export class NightRenderer {
  private snow = createSnowPool(120);
  private time = 0;

  public render(ctx: CanvasRenderingContext2D, state: GameState, dt: number): void {
    this.time += dt;
    const n = state.night;
    const cfg = DAY_CONFIGS[state.day];
    const isVictory = state.phase === 'VICTORY';

    ctx.save();

    // Subtle screen shake on blizzard slap / hammer strike
    if (n.screenShake > 0.01 && state.phase === 'NIGHT') {
      const mag = n.screenShake * 6;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    // 1. Exterior Arctic Night / Rescue Dawn Sky
    this.drawExteriorSky(ctx, state, isVictory);

    // 2. Exterior Pine Silhouettes & Snow Ground outside cutaway
    this.drawExteriorLandscape(ctx);

    // 3. Cutaway Shelter Exterior Shell, Snow Roof & Icicles
    this.drawShelterShell(ctx, state);

    // 4. Warm Interior Room + Dynamic Furnace Radial Light Aura
    this.drawInteriorRoom(ctx, state);

    // 5. Physical Growing Stockpile Shelves & Floor Stacks
    this.drawStockpiles(ctx, state);

    // 6. Big Physical Wall Thermometer
    this.drawWallThermometer(ctx, state);

    // 7. Left & Right Windows (with Upgrade visuals, Cracks & Hammer Repair!)
    for (const b of n.breaches) {
      this.drawWindowBreach(ctx, b, n.upgrades.window, n.drag.hoverTarget === b.id);
    }

    // 8. Heavy Right Iron Door + Hooded Knock Visitor Silhouette
    this.drawDoorAndVisitor(ctx, state);

    // 9. Camp Bed (Lv.1 -> Lv.3)
    this.drawBed(ctx, n.upgrades.bed, n.selectedFacility === 'bed');

    // 10. Iron Furnace (Lv.1 -> Lv.3) + Dancing Flames + Bellows
    this.drawFurnaceAndBellows(ctx, state);

    // 11. Living Animated Shelter Survivors + Clickable Status Bubbles
    for (const sv of n.survivors) {
      this.drawSurvivor(ctx, sv, n.indoorTemp, n.drag.hoverTarget === sv.id);
    }

    // 12. Interior Particles (wood chips, sparks, cold mist, hearts, expanding warm ring)
    this.drawParticles(ctx, state);

    // 13. Floating Action Feedback Pops ("🔥 +暖", "咚!", "❤️ +饱")
    this.drawPops(ctx, state);

    // 14. Blizzard Snow outside the cutaway room
    const snowInt = isVictory ? 0.35 : Math.min(1, cfg.snowIntensity + n.stormGust * 0.4);
    updateAndDrawSnow(ctx, this.snow, dt, snowInt, 0.55, {
      x: NIGHT_LAYOUT.roomX + 6,
      y: NIGHT_LAYOUT.roomY + 6,
      w: NIGHT_LAYOUT.roomW - 12,
      h: NIGHT_LAYOUT.roomH - 12,
    });

    // 15. Rescue Helicopter Volumetric Searchlights & Descent on 72h Victory!
    if (isVictory) {
      this.drawVictoryHelicopter(ctx, state.rescueTimer);
    }

    // 16. Screen-edge Crystalline Frost when indoor temp gets dangerously cold
    drawFrostVignette(ctx, isVictory ? 0 : n.screenFrost, this.time);

    // 17. Active Dragged Resource Ghost + Target Drop Rings
    if (n.drag.active && n.drag.resource) {
      this.drawDragOverlay(ctx, state);
    }

    ctx.restore();
  }

  private drawExteriorSky(ctx: CanvasRenderingContext2D, state: GameState, isVictory: boolean): void {
    const sky = ctx.createLinearGradient(0, 0, 0, LOGICAL_H);
    if (isVictory) {
      sky.addColorStop(0, '#0f2744');
      sky.addColorStop(0.35, '#1e4a72');
      sky.addColorStop(0.65, '#f0a663');
      sky.addColorStop(1, '#121d2b');
    } else if (state.day === 3) {
      sky.addColorStop(0, '#050c18');
      sky.addColorStop(0.5, '#0d213d');
      sky.addColorStop(1, '#08121f');
    } else {
      sky.addColorStop(0, '#071326');
      sky.addColorStop(0.5, '#122947');
      sky.addColorStop(1, '#091423');
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    // Subtle arctic storm clouds / aurora streak
    ctx.fillStyle = isVictory
      ? 'rgba(255, 214, 138, 0.14)'
      : state.day === 3
        ? 'rgba(130, 210, 255, 0.1)'
        : 'rgba(92, 168, 235, 0.08)';
    for (let i = 0; i < 3; i++) {
      const drift = ((this.time * (18 + i * 10) + i * 160) % (LOGICAL_W + 220)) - 110;
      ctx.beginPath();
      ctx.ellipse(drift, 86 + i * 26, 115, 24, -0.08, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawExteriorLandscape(ctx: CanvasRenderingContext2D): void {
    // Distant frozen ridge & silhouettes along bottom & sides
    ctx.fillStyle = '#0e2238';
    ctx.beginPath();
    ctx.moveTo(0, 625);
    ctx.lineTo(75, 595);
    ctx.lineTo(160, 625);
    ctx.lineTo(310, 610);
    ctx.lineTo(450, 588);
    ctx.lineTo(450, LOGICAL_H);
    ctx.lineTo(0, LOGICAL_H);
    ctx.closePath();
    ctx.fill();

    // Snow bank below shelter foundation
    ctx.fillStyle = '#14263b';
    ctx.fillRect(0, NIGHT_LAYOUT.roomY + NIGHT_LAYOUT.roomH, LOGICAL_W, LOGICAL_H);
  }

  private drawShelterShell(ctx: CanvasRenderingContext2D, state: GameState): void {
    const { roomX, roomY, roomW, roomH } = NIGHT_LAYOUT;

    // Chimney aligned directly above the furnace stovepipe
    const chimX = NIGHT_LAYOUT.stove.x + 19;
    const chimY = roomY - 62;
    ctx.fillStyle = '#3c4352';
    ctx.fillRect(chimX, chimY, 24, 60);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(chimX - 4, chimY - 4, 32, 8);

    if (state.night.fireHeat > 10) {
      for (let i = 0; i < 4; i++) {
        const t = (this.time * 0.75 + i * 0.25) % 1;
        ctx.fillStyle = `rgba(220, 232, 245, ${(1 - t) * 0.42})`;
        ctx.beginPath();
        ctx.arc(chimX + 12 - t * 48, chimY - 8 - t * 42, 7 + t * 13, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Sloped snow-covered gable roof
    ctx.fillStyle = '#2d3a4b';
    ctx.beginPath();
    ctx.moveTo(roomX - 18, roomY + 8);
    ctx.lineTo(LOGICAL_W / 2, roomY - 58);
    ctx.lineTo(roomX + roomW + 18, roomY + 8);
    ctx.closePath();
    ctx.fill();

    // Thick white snow drift blanket on roof
    ctx.fillStyle = '#e5f2ff';
    ctx.beginPath();
    ctx.moveTo(roomX - 22, roomY + 4);
    ctx.lineTo(LOGICAL_W / 2, roomY - 64);
    ctx.lineTo(roomX + roomW + 22, roomY + 4);
    ctx.lineTo(roomX + roomW + 12, roomY + 14);
    ctx.lineTo(LOGICAL_W / 2, roomY - 46);
    ctx.lineTo(roomX - 12, roomY + 14);
    ctx.closePath();
    ctx.fill();

    // Glistening icicles hanging under roof eaves
    ctx.fillStyle = 'rgba(186, 232, 255, 0.82)';
    for (let i = 0; i < 11; i++) {
      const ix = roomX - 8 + i * 39;
      const len = 12 + ((i * 19) % 16);
      ctx.beginPath();
      ctx.moveTo(ix, roomY + 8);
      ctx.lineTo(ix + 5, roomY + 8);
      ctx.lineTo(ix + 2.5, roomY + 8 + len);
      ctx.closePath();
      ctx.fill();
    }

    // Thick insulated outer timber/steel shell border
    ctx.fillStyle = '#261e1a';
    roundRectPath(ctx, roomX - 8, roomY, roomW + 16, roomH + 10, 10);
    ctx.fill();
    ctx.strokeStyle = '#6e87a3';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  private drawInteriorRoom(ctx: CanvasRenderingContext2D, state: GameState): void {
    const { roomX, roomY, roomW, roomH, floorY, stove } = NIGHT_LAYOUT;
    const n = state.night;
    const heatNorm = Math.min(1, n.fireHeat / 100);
    const burst = Math.min(1, n.coalBurstTimer / 1.2);

    ctx.save();
    roundRectPath(ctx, roomX, roomY + 6, roomW, roomH - 6, 6);
    ctx.clip();

    // Wooden plank interior back wall (shifts cold blue-gray when cold, warm mahogany when heated)
    const wallGrad = ctx.createLinearGradient(roomX, roomY, roomX, floorY);
    wallGrad.addColorStop(0, heatNorm > 0.3 ? '#3b281d' : '#1d2738');
    wallGrad.addColorStop(1, heatNorm > 0.3 ? '#4c3222' : '#243144');
    ctx.fillStyle = wallGrad;
    ctx.fillRect(roomX, roomY, roomW, floorY - roomY);

    // Subtle horizontal wood plank lines
    ctx.strokeStyle = 'rgba(15, 10, 8, 0.28)';
    ctx.lineWidth = 1.2;
    for (let y = roomY + 26; y < floorY; y += 26) {
      ctx.beginPath();
      ctx.moveTo(roomX, y);
      ctx.lineTo(roomX + roomW, y);
      ctx.stroke();
    }

    // Wooden floor
    ctx.fillStyle = '#332218';
    ctx.fillRect(roomX, floorY, roomW, roomY + roomH - floorY);
    ctx.fillStyle = '#5c3c28';
    ctx.fillRect(roomX, floorY, roomW, 6);

    // DYNAMIC WARM RADIAL FURNACE LIGHT AURA!
    const flicker = Math.sin(this.time * 13) * 10 + Math.cos(this.time * 23) * 6;
    const lightRadius = 115 + heatNorm * 225 + burst * 125 + flicker;
    const lx = stove.x + stove.w * 0.5;
    const ly = stove.y + stove.h * 0.42;

    const glow = ctx.createRadialGradient(lx, ly, 14, lx, ly, lightRadius);
    const alpha = Math.min(0.75, 0.12 + heatNorm * 0.44 + burst * 0.22);
    glow.addColorStop(0, `rgba(255, 182, 76, ${alpha})`);
    glow.addColorStop(0.45, `rgba(255, 120, 42, ${alpha * 0.55})`);
    glow.addColorStop(1, 'rgba(255, 95, 25, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(roomX, roomY, roomW, roomH);

    // Ceiling beam & hanging warm cabin lamp
    ctx.fillStyle = '#2a1c14';
    ctx.fillRect(roomX, roomY + 6, roomW, 14);
    ctx.strokeStyle = '#1f1612';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(LOGICAL_W / 2, roomY + 18);
    ctx.lineTo(LOGICAL_W / 2, roomY + 48);
    ctx.stroke();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(LOGICAL_W / 2, roomY + 52, 7, 0, Math.PI * 2);
    ctx.fill();
    const lampGlow = ctx.createRadialGradient(LOGICAL_W / 2, roomY + 52, 4, LOGICAL_W / 2, roomY + 52, 68);
    lampGlow.addColorStop(0, 'rgba(255, 218, 120, 0.34)');
    lampGlow.addColorStop(1, 'rgba(255, 218, 120, 0)');
    ctx.fillStyle = lampGlow;
    ctx.beginPath();
    ctx.arc(LOGICAL_W / 2, roomY + 52, 68, 0, Math.PI * 2);
    ctx.fill();

    // Cold blue interior frost overlay when indoorTemp < 6°C
    if (n.indoorTemp < 6) {
      const chill = Math.min(1, (6 - n.indoorTemp) / 16);
      ctx.fillStyle = `rgba(96, 175, 240, ${chill * 0.32})`;
      ctx.fillRect(roomX, roomY, roomW, roomH);
    }

    ctx.restore();
  }

  private drawStockpiles(ctx: CanvasRenderingContext2D, state: GameState): void {
    const r = state.resources;

    // Wooden wall shelf for food cans, medkits & toolboxes
    const shelfX = 166;
    const shelfY = 368;
    ctx.fillStyle = '#634128';
    roundRectPath(ctx, shelfX, shelfY + 34, 178, 9, 3);
    ctx.fill();
    ctx.fillStyle = '#3d2717';
    ctx.fillRect(shelfX + 14, shelfY + 43, 8, 12);
    ctx.fillRect(shelfX + 156, shelfY + 43, 8, 12);

    // Food cans visually stacked by actual inventory count
    const cans = Math.min(10, r.food);
    for (let i = 0; i < cans; i++) {
      const col = i % 5;
      const row = Math.floor(i / 5);
      const cx = shelfX + 10 + col * 13;
      const cy = shelfY + 20 - row * 13;
      ctx.fillStyle = i % 2 === 0 ? '#f4a261' : '#e76f51';
      roundRectPath(ctx, cx, cy, 10, 13, 2);
      ctx.fill();
      ctx.fillStyle = '#ffe8a3';
      ctx.fillRect(cx + 1, cy + 4, 8, 4);
    }

    // Medkits stacked
    const meds = Math.min(3, r.meds);
    for (let i = 0; i < meds; i++) {
      const mx = shelfX + 86 + i * 19;
      const my = shelfY + 18;
      ctx.fillStyle = '#edf6f9';
      roundRectPath(ctx, mx, my, 16, 15, 3);
      ctx.fill();
      ctx.fillStyle = '#10b981';
      ctx.fillRect(mx + 6.5, my + 3, 3, 9);
      ctx.fillRect(mx + 3.5, my + 6, 9, 3);
    }

    // Toolboxes stacked
    const tools = Math.min(3, r.tools);
    for (let i = 0; i < tools; i++) {
      const tx = shelfX + 148 - i * 4;
      const ty = shelfY + 18 - i * 11;
      ctx.fillStyle = '#3b82f6';
      roundRectPath(ctx, tx, ty, 20, 15, 3);
      ctx.fill();
      ctx.fillStyle = '#bfdbfe';
      ctx.fillRect(tx + 5, ty - 3, 10, 3);
    }

    // Floor coal heap tucked left of furnace
    const coalCount = Math.min(9, r.coal);
    for (let i = 0; i < coalCount; i++) {
      const layer = Math.floor(i / 3);
      const pos = i % 3;
      const cx = 42 + pos * 9 + layer * 3;
      const cy = 598 - layer * 8;
      ctx.fillStyle = '#1f242d';
      ctx.beginPath();
      ctx.arc(cx, cy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 138, 61, 0.35)';
      ctx.beginPath();
      ctx.arc(cx - 1.5, cy - 1.5, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Timber log stack cleanly under the wall shelf
    const woodCount = Math.min(12, r.wood);
    for (let i = 0; i < woodCount; i++) {
      const layer = Math.floor(i / 4);
      const pos = i % 4;
      const wx = 198 + pos * 16 + layer * 3;
      const wy = 470 - layer * 7;
      ctx.fillStyle = i % 2 === 0 ? '#b0713b' : '#c9884c';
      roundRectPath(ctx, wx, wy, 20, 7, 2);
      ctx.fill();
      ctx.strokeStyle = '#5c3818';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  private drawWallThermometer(ctx: CanvasRenderingContext2D, state: GameState): void {
    const { x, y, w, h } = NIGHT_LAYOUT.thermometer;
    const temp = state.night.indoorTemp;
    const norm = Math.max(0, Math.min(1, (temp + 20) / 50)); // -20..30°C

    ctx.save();
    // Wooden backing plaque
    ctx.fillStyle = 'rgba(18, 26, 38, 0.85)';
    roundRectPath(ctx, x - 6, y - 24, w + 16, h + 46, 12);
    ctx.fill();
    ctx.strokeStyle = temp <= 2 ? '#56d8ff' : 'rgba(255, 200, 130, 0.45)';
    ctx.lineWidth = temp <= 2 ? 2.5 : 1.5;
    ctx.stroke();

    // Glass tube
    const tubeX = x + 10;
    const tubeY = y + 4;
    const tubeW = 10;
    const tubeH = h - 22;
    ctx.fillStyle = 'rgba(220, 235, 250, 0.2)';
    roundRectPath(ctx, tubeX, tubeY, tubeW, tubeH, 5);
    ctx.fill();

    // Mercury fill
    const fillH = Math.max(8, tubeH * norm);
    const mercColor = temp >= 12 ? '#ff6b35' : temp >= 2 ? '#fbbf24' : '#38bdf8';
    ctx.fillStyle = mercColor;
    roundRectPath(ctx, tubeX + 1.5, tubeY + tubeH - fillH, tubeW - 3, fillH, 4);
    ctx.fill();

    // Bottom mercury bulb
    ctx.beginPath();
    ctx.arc(tubeX + tubeW / 2, tubeY + tubeH + 6, 10, 0, Math.PI * 2);
    ctx.fill();

    // 0°C freeze mark line
    const zeroY = tubeY + tubeH * (1 - 20 / 50);
    ctx.strokeStyle = '#7ce0ff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(tubeX - 4, zeroY);
    ctx.lineTo(tubeX + tubeW + 6, zeroY);
    ctx.stroke();

    // Crisp readout on top
    ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = mercColor;
    ctx.fillText(`${Math.round(temp)}°C`, x + 14, y - 9);

    ctx.restore();
  }

  private drawWindowBreach(
    ctx: CanvasRenderingContext2D,
    b: WindowBreach,
    level: 1 | 2 | 3,
    isDragHover: boolean
  ): void {
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 8);
    ctx.save();

    // Exterior frost glass pane
    ctx.fillStyle = b.broken ? '#18375c' : '#264b73';
    roundRectPath(ctx, b.x, b.y, b.w, b.h, 6);
    ctx.fill();

    // Glass frost sheen
    const sheen = ctx.createLinearGradient(b.x, b.y, b.x + b.w, b.y + b.h);
    sheen.addColorStop(0, 'rgba(200, 238, 255, 0.38)');
    sheen.addColorStop(1, 'rgba(130, 195, 245, 0.12)');
    ctx.fillStyle = sheen;
    roundRectPath(ctx, b.x + 3, b.y + 3, b.w - 6, b.h - 6, 4);
    ctx.fill();

    // Frame appearance scales with Lv.1 -> Lv.3!
    const frameColor = level === 3 ? '#64748b' : level === 2 ? '#8b5e34' : '#5e3d24';
    ctx.strokeStyle = isDragHover ? '#ffd166' : b.broken ? '#ff5964' : frameColor;
    ctx.lineWidth = isDragHover ? 4 : level === 3 ? 5 : 4;
    roundRectPath(ctx, b.x, b.y, b.w, b.h, 6);
    ctx.stroke();

    // Cross mullions or Lv.3 steel bars
    ctx.strokeStyle = frameColor;
    ctx.lineWidth = level === 3 ? 4 : 2.5;
    ctx.beginPath();
    ctx.moveTo(b.x + b.w / 2, b.y + 4);
    ctx.lineTo(b.x + b.w / 2, b.y + b.h - 4);
    ctx.moveTo(b.x + 4, b.y + b.h / 2);
    ctx.lineTo(b.x + b.w - 4, b.y + b.h / 2);
    ctx.stroke();

    if (level >= 2) {
      // Decorative corner rivets / reinforcement plates
      ctx.fillStyle = level === 3 ? '#cbd5e1' : '#d4a373';
      ctx.fillRect(b.x + 2, b.y + 2, 8, 8);
      ctx.fillRect(b.x + b.w - 10, b.y + 2, 8, 8);
      ctx.fillRect(b.x + 2, b.y + b.h - 10, 8, 8);
      ctx.fillRect(b.x + b.w - 10, b.y + b.h - 10, 8, 8);
    }

    // Broken cracks, planks being nailed, & repair prompt!
    if (b.broken) {
      // Jagged bright ice crack lines
      ctx.strokeStyle = '#dff6ff';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(b.x + 10, b.y + 18);
      ctx.lineTo(b.x + b.w * 0.55, b.y + b.h * 0.46);
      ctx.lineTo(b.x + b.w - 8, b.y + b.h * 0.34);
      ctx.moveTo(b.x + b.w * 0.55, b.y + b.h * 0.46);
      ctx.lineTo(b.x + 14, b.y + b.h - 16);
      ctx.moveTo(b.x + b.w * 0.55, b.y + b.h * 0.46);
      ctx.lineTo(b.x + b.w - 10, b.y + b.h - 18);
      ctx.stroke();

      // Draw already-nailed wooden planks
      for (let i = 0; i < b.hitsDone; i++) {
        ctx.save();
        ctx.translate(b.x + b.w / 2, b.y + 26 + i * 24);
        ctx.rotate((i % 2 === 0 ? -1 : 1) * 0.14);
        ctx.fillStyle = '#c9894b';
        roundRectPath(ctx, -b.w / 2 - 4, -6, b.w + 8, 12, 2);
        ctx.fill();
        ctx.strokeStyle = '#5c3818';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }

      // Pulsing red warning + hammer tap indicator
      const cx = b.x + b.w / 2;
      const by = b.y - 18;
      ctx.fillStyle = `rgba(239, 68, 68, ${0.8 + pulse * 0.2})`;
      roundRectPath(ctx, cx - 26, by - 12, 52, 24, 12);
      ctx.fill();
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`🔨 ${b.hitsDone}/${b.hitsNeeded}`, cx, by);

      // Repair progress bar below window
      ctx.fillStyle = 'rgba(12, 22, 36, 0.85)';
      roundRectPath(ctx, b.x, b.y + b.h + 5, b.w, 8, 4);
      ctx.fill();
      ctx.fillStyle = '#fbbf24';
      roundRectPath(ctx, b.x + 1, b.y + b.h + 6, Math.max(0, (b.w - 2) * (b.hitsDone / b.hitsNeeded)), 6, 3);
      ctx.fill();
    } else {
      // Subtle Lv badge
      ctx.fillStyle = 'rgba(12, 22, 36, 0.65)';
      roundRectPath(ctx, b.x + 6, b.y + b.h + 4, b.w - 12, 16, 8);
      ctx.fill();
      ctx.fillStyle = '#cbd5e1';
      ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`Lv.${level}`, b.x + b.w / 2, b.y + b.h + 12);
    }

    // Swinging hammer strike animation!
    if (b.hammerAnim > 0.01) {
      ctx.save();
      ctx.translate(b.x + b.w / 2 + 12, b.y + b.h / 2);
      ctx.rotate(-0.8 + (1 - b.hammerAnim) * 1.4);
      ctx.font = '28px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🔨', 0, 0);
      ctx.restore();
    }

    ctx.restore();
  }

  private drawDoorAndVisitor(ctx: CanvasRenderingContext2D, state: GameState): void {
    const d = NIGHT_LAYOUT.door;
    const hasKnock = !!state.night.knockOffer;

    ctx.save();
    // Heavy reinforced door
    ctx.fillStyle = '#3b4454';
    roundRectPath(ctx, d.x, d.y, d.w, d.h, 5);
    ctx.fill();
    ctx.strokeStyle = hasKnock ? '#ffd166' : '#1f2937';
    ctx.lineWidth = hasKnock ? 3 : 2;
    ctx.stroke();

    // Small frosted peep-window in door
    ctx.fillStyle = hasKnock ? '#1d3a5c' : '#13243b';
    roundRectPath(ctx, d.x + 10, d.y + 18, d.w - 20, 42, 4);
    ctx.fill();

    // Hooded traveler silhouette outside when knocking!
    if (hasKnock) {
      const bob = Math.sin(this.time * 5) * 2;
      const cx = d.x + d.w / 2;
      const cy = d.y + 42 + bob;
      ctx.fillStyle = '#090f19';
      ctx.beginPath();
      ctx.arc(cx, cy - 8, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cx, cy + 12, 13, 12, 0, Math.PI, 0);
      ctx.fill();

      // Glowing lantern spark outside
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(cx + 11, cy + 4, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Door handle & iron bolts
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(d.x + 12, d.y + 82, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawBed(ctx: CanvasRenderingContext2D, level: 1 | 2 | 3, selected: boolean): void {
    const bed = NIGHT_LAYOUT.bed;
    ctx.save();

    if (selected) {
      ctx.strokeStyle = '#74d6ff';
      ctx.lineWidth = 2.5;
      roundRectPath(ctx, bed.x - 4, bed.y - 6, bed.w + 8, bed.h + 10, 10);
      ctx.stroke();
    }

    // Bed frame legs
    ctx.fillStyle = level === 3 ? '#7c4d2b' : level === 2 ? '#6b4226' : '#526071';
    ctx.fillRect(bed.x + 6, bed.y + 24, 6, 18);
    ctx.fillRect(bed.x + bed.w - 12, bed.y + 24, 6, 18);
    roundRectPath(ctx, bed.x, bed.y + 16, bed.w, 12, 4);
    ctx.fill();

    // Mattress & blanket scales visually with Lv.1 -> Lv.3
    ctx.fillStyle = level === 3 ? '#f1faee' : '#cbd5e1';
    roundRectPath(ctx, bed.x + 4, bed.y + 8, bed.w - 8, 12, 5);
    ctx.fill();

    // Thick blanket / quilt
    ctx.fillStyle = level === 3 ? '#e63946' : level === 2 ? '#457b9d' : '#64748b';
    roundRectPath(ctx, bed.x + 28, bed.y + 4, bed.w - 32, level === 3 ? 20 : 15, 6);
    ctx.fill();

    // Fluffy pillow
    ctx.fillStyle = '#ffffff';
    roundRectPath(ctx, bed.x + 8, bed.y + 2, 22, 11, 5);
    ctx.fill();

    // Level tag neatly above headboard so walking survivors never cover it
    ctx.fillStyle = 'rgba(12, 22, 36, 0.78)';
    roundRectPath(ctx, bed.x + bed.w / 2 - 28, bed.y - 20, 56, 17, 8);
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`🛏️ Lv.${level}`, bed.x + bed.w / 2, bed.y - 11.5);

    ctx.restore();
  }

  private drawFurnaceAndBellows(ctx: CanvasRenderingContext2D, state: GameState): void {
    const n = state.night;
    const st = NIGHT_LAYOUT.stove;
    const lv = n.upgrades.stove;
    const heat = n.fireHeat / 100;
    const burst = Math.min(1, n.coalBurstTimer / 1.1);
    const isHover = n.drag.hoverTarget === 'stove';

    ctx.save();

    // Stovepipe rising straight up into ceiling
    ctx.fillStyle = lv === 3 ? '#475569' : '#2f3745';
    ctx.fillRect(st.x + 22, NIGHT_LAYOUT.roomY + 14, 18, st.y - NIGHT_LAYOUT.roomY - 12);
    ctx.fillStyle = lv === 3 ? '#f59e0b' : '#4b5563';
    ctx.fillRect(st.x + 19, st.y - 18, 24, 6);

    // Highlight halo when dragging coal onto stove
    if (isHover || n.selectedFacility === 'stove') {
      ctx.strokeStyle = '#ffb703';
      ctx.lineWidth = 3.5;
      roundRectPath(ctx, st.x - 6, st.y - 6, st.w + 12, st.h + 10, 14);
      ctx.stroke();
    }

    // Stove cast-iron body (scales up visually for Lv.1 -> Lv.2 -> Lv.3!)
    const bodyW = lv === 3 ? st.w + 10 : lv === 2 ? st.w + 4 : st.w - 6;
    const bodyX = st.x + (st.w - bodyW) / 2;
    ctx.fillStyle = lv === 3 ? '#262d3a' : lv === 2 ? '#2c333f' : '#323945';
    roundRectPath(ctx, bodyX, st.y, bodyW, st.h - 8, lv === 3 ? 14 : 10);
    ctx.fill();
    ctx.strokeStyle = lv === 3 ? '#f59e0b' : lv === 2 ? '#94a3b8' : '#4b5563';
    ctx.lineWidth = lv === 3 ? 3 : 2;
    ctx.stroke();

    // Lv.2 brass trim / Lv.3 pressure gauge
    if (lv >= 2) {
      ctx.fillStyle = '#d97706';
      ctx.fillRect(bodyX + 4, st.y + 10, bodyW - 8, 5);
    }
    if (lv === 3) {
      // Pressure gauge dial
      ctx.fillStyle = '#fef3c7';
      ctx.beginPath();
      ctx.arc(bodyX + bodyW - 18, st.y + 24, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#b45309';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(bodyX + bodyW - 18, st.y + 24);
      ctx.lineTo(bodyX + bodyW - 13, st.y + 19);
      ctx.stroke();
    }

    // Firebox window cutout
    const fx = st.x + 18;
    const fy = st.y + 34;
    const fw = st.w - 36;
    const fh = 48;
    ctx.fillStyle = '#140c08';
    roundRectPath(ctx, fx, fy, fw, fh, 10);
    ctx.fill();

    // Live Multi-Layer Animated Flames inside firebox!
    if (heat > 0.03) {
      ctx.save();
      roundRectPath(ctx, fx, fy, fw, fh, 10);
      ctx.clip();

      const flameScale = 0.4 + heat * 0.72 + burst * 0.52;
      const baseX = fx + fw / 2;
      const baseY = fy + fh + 2;

      // Glowing ember coal bed
      ctx.fillStyle = '#ff4500';
      ctx.fillRect(fx, fy + fh - 10, fw, 12);

      // Outer orange flame
      const sway1 = Math.sin(this.time * 14) * 5;
      ctx.fillStyle = '#ff6b2b';
      ctx.beginPath();
      ctx.moveTo(fx + 4, baseY);
      ctx.quadraticCurveTo(baseX - 18, baseY - 26 * flameScale, baseX + sway1, baseY - 46 * flameScale);
      ctx.quadraticCurveTo(baseX + 18, baseY - 24 * flameScale, fx + fw - 4, baseY);
      ctx.closePath();
      ctx.fill();

      // Mid golden flame
      const sway2 = Math.cos(this.time * 18) * 4;
      ctx.fillStyle = '#ffbe0b';
      ctx.beginPath();
      ctx.moveTo(fx + 10, baseY);
      ctx.quadraticCurveTo(baseX - 10, baseY - 20 * flameScale, baseX + sway2, baseY - 34 * flameScale);
      ctx.quadraticCurveTo(baseX + 10, baseY - 18 * flameScale, fx + fw - 10, baseY);
      ctx.closePath();
      ctx.fill();

      // White-hot core
      ctx.fillStyle = '#fff5cc';
      ctx.beginPath();
      ctx.arc(baseX, baseY - 7, 10 * Math.min(1.2, flameScale), 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    // Iron grate bars over firebox
    ctx.strokeStyle = 'rgba(20, 24, 30, 0.72)';
    ctx.lineWidth = 2.5;
    for (let i = 1; i <= 3; i++) {
      const gx = fx + (fw / 4) * i;
      ctx.beginPath();
      ctx.moveTo(gx, fy + 2);
      ctx.lineTo(gx, fy + fh - 2);
      ctx.stroke();
    }

    // Stove fuel bar + level label
    ctx.fillStyle = 'rgba(12, 20, 32, 0.85)';
    roundRectPath(ctx, st.x + 8, st.y + st.h - 2, st.w - 16, 8, 4);
    ctx.fill();
    ctx.fillStyle = heat > 0.35 ? '#ff8a3d' : '#ef4444';
    roundRectPath(ctx, st.x + 9, st.y + st.h - 1, Math.max(2, (st.w - 18) * heat), 6, 3);
    ctx.fill();

    ctx.fillStyle = 'rgba(12, 22, 36, 0.75)';
    roundRectPath(ctx, st.x + 18, st.y - 22, st.w - 36, 18, 9);
    ctx.fill();
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`🔥 Lv.${lv}`, st.x + st.w / 2, st.y - 13);

    // Interactive Bellows button cleanly beside furnace!
    const bel = NIGHT_LAYOUT.bellows;
    const belReady = n.bellowsCooldown <= 0;
    const squeeze = 1 - n.bellowsAnim * 0.22;
    ctx.save();
    ctx.translate(bel.x + 12, bel.y + 6);
    ctx.scale(squeeze, 1 / squeeze);
    ctx.fillStyle = belReady ? 'rgba(255, 160, 58, 0.24)' : 'rgba(51, 65, 85, 0.45)';
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = belReady ? '#ffb703' : '#64748b';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.font = '18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('💨', 0, 0);
    if (!belReady) {
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, 21, -Math.PI / 2, -Math.PI / 2 + (1 - n.bellowsCooldown / 5.5) * Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    ctx.restore();
  }

  private drawSurvivor(
    ctx: CanvasRenderingContext2D,
    sv: ShelterSurvivor,
    indoorTemp: number,
    isDragHover: boolean
  ): void {
    const cold = indoorTemp < 10;
    const shiver = cold || sv.sick ? Math.sin(sv.shiverPhase) * 2.1 : 0;
    const walkBob = Math.abs(Math.sin(sv.walkPhase)) * 2.5;

    ctx.save();
    ctx.translate(sv.x + shiver, sv.y);

    // Drop target ring when dragging Food / Meds
    if (isDragHover) {
      ctx.strokeStyle = '#72f1b8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(0, -18, 24, 34, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Shadow on wooden floor
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.beginPath();
    ctx.ellipse(0, 6, 13, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Legs
    ctx.fillStyle = '#252f3f';
    ctx.fillRect(-6, -8 - walkBob * 0.4, 4.5, 13);
    ctx.fillRect(1.5, -8 + walkBob * 0.4, 4.5, 13);

    // Winter coat body
    ctx.fillStyle = sv.coatColor;
    roundRectPath(ctx, -11, -30 - walkBob, 22, 24, 7);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Scarf
    ctx.fillStyle = sv.scarfColor;
    roundRectPath(ctx, -10, -32 - walkBob, 20, 6, 3);
    ctx.fill();

    // Hands rubbing together near furnace when cold
    const rub = cold ? Math.sin(this.time * 16) * 2 : 0;
    ctx.fillStyle = '#ffdfc4';
    ctx.beginPath();
    ctx.arc(sv.facing * 9, -20 - walkBob + rub, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Head
    ctx.fillStyle = sv.sick ? '#f5c2c7' : '#ffdfc4';
    ctx.beginPath();
    ctx.arc(0, -40 - walkBob, 9.5, 0, Math.PI * 2);
    ctx.fill();

    // Hat / hair
    ctx.fillStyle = '#2d3748';
    ctx.beginPath();
    ctx.arc(0, -43 - walkBob, 9.8, Math.PI, 0);
    ctx.fill();

    // Face expression (smile when happy, worried/eyes closed when sick or cold)
    ctx.fillStyle = '#1e293b';
    const ex = sv.facing * 2;
    ctx.beginPath();
    ctx.arc(-2.5 + ex, -40 - walkBob, 1.4, 0, Math.PI * 2);
    ctx.arc(2.5 + ex, -40 - walkBob, 1.4, 0, Math.PI * 2);
    ctx.fill();

    if (sv.happyTimer > 0) {
      ctx.strokeStyle = '#e11d48';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(ex, -37 - walkBob, 3, 0.1 * Math.PI, 0.9 * Math.PI);
      ctx.stroke();
    }

    // Mini HP bar & name under feet
    const hpW = 30;
    ctx.fillStyle = 'rgba(10, 18, 30, 0.8)';
    roundRectPath(ctx, -hpW / 2, 10, hpW, 5, 2.5);
    ctx.fill();
    ctx.fillStyle = sv.health > 55 ? '#4ade80' : sv.health > 28 ? '#fbbf24' : '#ef4444';
    roundRectPath(ctx, -hpW / 2 + 0.5, 10.5, Math.max(1, (hpW - 1) * (sv.health / 100)), 4, 2);
    ctx.fill();

    ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(sv.name, 0, 24);

    // Clickable Visual Need Bubble! (🍖 hungry / 🤒 sick / 🥶 cold)
    if (sv.bubble) {
      const bounce = Math.sin(this.time * 6 + sv.x) * 3;
      const by = -68 - walkBob + bounce;
      const bg =
        sv.bubble === 'meds'
          ? '#ef4444'
          : sv.bubble === 'food'
            ? '#f59e0b'
            : '#38bdf8';

      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.beginPath();
      ctx.arc(0, by, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = bg;
      ctx.lineWidth = 2.6;
      ctx.stroke();

      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const icon = sv.bubble === 'meds' ? '🤒' : sv.bubble === 'food' ? '🍖' : '🥶';
      ctx.fillText(icon, 0, by + 1);
    }

    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D, state: GameState): void {
    for (const pt of state.night.particles) {
      const a = Math.max(0, pt.life / pt.maxLife);
      ctx.save();
      ctx.globalAlpha = a;
      if (pt.kind === 'ring') {
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = 4 * a;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.stroke();
      } else if (pt.kind === 'heart') {
        ctx.font = `${pt.size + 4}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('❤️', pt.x, pt.y);
      } else if (pt.kind === 'mist') {
        const g = ctx.createRadialGradient(pt.x, pt.y, 1, pt.x, pt.y, pt.size);
        g.addColorStop(0, 'rgba(200, 238, 255, 0.65)');
        g.addColorStop(1, 'rgba(200, 238, 255, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (pt.kind === 'woodchip') {
        ctx.fillStyle = pt.color;
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.life * 14);
        ctx.fillRect(-pt.size, -pt.size * 0.45, pt.size * 2, pt.size * 0.9);
      } else {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawPops(ctx: CanvasRenderingContext2D, state: GameState): void {
    for (const pop of state.night.pops) {
      const a = Math.min(1, (pop.life / pop.maxLife) * 1.4);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = 'bold 16px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(10, 16, 28, 0.85)';
      ctx.strokeText(pop.text, pop.x, pop.y);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
      ctx.restore();
    }
  }

  private drawDragOverlay(ctx: CanvasRenderingContext2D, state: GameState): void {
    const drag = state.night.drag;
    if (!drag.resource) return;
    const meta = RESOURCE_META[drag.resource];

    ctx.save();
    // Subtle pulsing guide rings on valid targets
    const pulse = 0.55 + 0.45 * Math.sin(this.time * 9);
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 2.5;

    if (drag.resource === 'coal') {
      const st = NIGHT_LAYOUT.stove;
      ctx.strokeStyle = `rgba(255, 160, 61, ${pulse})`;
      roundRectPath(ctx, st.x - 8, st.y - 8, st.w + 16, st.h + 14, 14);
      ctx.stroke();
    } else if (drag.resource === 'wood') {
      for (const b of state.night.breaches) {
        if (!b.broken) continue;
        ctx.strokeStyle = `rgba(255, 209, 102, ${pulse})`;
        roundRectPath(ctx, b.x - 6, b.y - 6, b.w + 12, b.h + 12, 10);
        ctx.stroke();
      }
    } else if (drag.resource === 'food' || drag.resource === 'meds') {
      for (const sv of state.night.survivors) {
        ctx.strokeStyle = `rgba(114, 241, 184, ${pulse})`;
        ctx.beginPath();
        ctx.arc(sv.x, sv.y - 24, 28, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);

    // Dragged item floating bubble under pointer
    ctx.fillStyle = 'rgba(14, 24, 40, 0.92)';
    ctx.beginPath();
    ctx.arc(drag.x, drag.y - 14, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.font = '26px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(meta.icon, drag.x, drag.y - 13);
    ctx.restore();
  }

  private drawVictoryHelicopter(ctx: CanvasRenderingContext2D, t: number): void {
    const hx = LOGICAL_W * 0.52 + Math.sin(t * 1.4) * 18;
    const hy = Math.min(126, -40 + t * 56);
    const sweep = Math.sin(t * 1.6) * 0.28;

    ctx.save();

    // Twin piercing volumetric searchlight beams!
    const drawBeam = (ox: number, oy: number, angleOffset: number) => {
      const grad = ctx.createLinearGradient(ox, oy, ox + Math.sin(angleOffset) * 420, oy + 520);
      grad.addColorStop(0, 'rgba(255, 246, 196, 0.55)');
      grad.addColorStop(0.55, 'rgba(210, 244, 255, 0.22)');
      grad.addColorStop(1, 'rgba(210, 244, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ox + Math.sin(angleOffset - 0.16) * 560, oy + 560);
      ctx.lineTo(ox + Math.sin(angleOffset + 0.16) * 560, oy + 560);
      ctx.closePath();
      ctx.fill();
    };

    drawBeam(hx - 14, hy + 16, sweep - 0.16);
    drawBeam(hx + 16, hy + 16, sweep + 0.18);

    // Helicopter fuselage
    ctx.translate(hx, hy);
    ctx.fillStyle = '#e63946';
    roundRectPath(ctx, -44, -14, 72, 28, 13);
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(-38, -2, 60, 6);
    // Tail boom
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(24, -6, 48, 9);
    ctx.fillRect(66, -18, 8, 22);
    // Cockpit glass
    ctx.fillStyle = '#93c5fd';
    ctx.beginPath();
    ctx.ellipse(-28, -4, 14, 9, -0.2, 0, Math.PI * 2);
    ctx.fill();
    // Landing skids
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-34, 20);
    ctx.lineTo(20, 20);
    ctx.moveTo(-20, 14);
    ctx.lineTo(-20, 20);
    ctx.moveTo(8, 14);
    ctx.lineTo(8, 20);
    ctx.stroke();

    // Spinning rotor blades blur
    const rotorW = 68 + Math.sin(t * 48) * 18;
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.85)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-rotorW, -20);
    ctx.lineTo(rotorW, -20);
    ctx.stroke();

    // Blinking strobe beacon
    if (Math.floor(t * 6) % 2 === 0) {
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(-8, 14, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
