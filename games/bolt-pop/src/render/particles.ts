import { PALETTE, SCREW_COLORS } from '../levels/palette';
import { CANVAS_HEIGHT, CANVAS_WIDTH, type Particle, type ScrewColor } from '../types';

const MAX_PARTICLES = 280;

export class ParticleSystem {
  private particles: Particle[] = [];

  public clear(): void {
    this.particles.length = 0;
  }

  /** 22 faceted cyan/white ice crystals + frost mist puffs on ice shatter. */
  public spawnIceShatter(x: number, y: number): void {
    const iceColors = ['#ffffff', '#e6fcff', '#a8f4ff', '#5ee6ff', '#28c7eb'];

    for (let i = 0; i < 22; i++) {
      const angle = (Math.PI * 2 * i) / 22 + (Math.random() - 0.5) * 0.35;
      const speed = 110 + Math.random() * 230;
      this.push({
        x: x + (Math.random() - 0.5) * 14,
        y: y + (Math.random() - 0.5) * 14,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 70 - Math.random() * 60,
        size: 4.5 + Math.random() * 7.5,
        color: iceColors[i % iceColors.length],
        alpha: 1,
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 13,
        age: 0,
        life: 0.48 + Math.random() * 0.38,
        gravity: 540,
        kind: 'ice',
      });
    }

    // Soft cold frost mist clouds
    for (let i = 0; i < 7; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 26 + Math.random() * 65;
      this.push({
        x: x + (Math.random() - 0.5) * 10,
        y: y + (Math.random() - 0.5) * 10,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 18,
        size: 12 + Math.random() * 14,
        color: '#cdf8ff',
        alpha: 0.62,
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 1.5,
        age: 0,
        life: 0.38 + Math.random() * 0.25,
        gravity: -40,
        kind: 'dust',
      });
    }
  }

  /** 28 fiery orange/gold/red sparks + ember trails & smoke dust on bomb chain blast. */
  public spawnBombChain(x: number, y: number): void {
    const fireColors = ['#fff7cc', '#ffd166', '#ff9f1c', '#ff5a36', '#ff2e55'];

    for (let i = 0; i < 28; i++) {
      const angle = (Math.PI * 2 * i) / 28 + (Math.random() - 0.5) * 0.3;
      const speed = 135 + Math.random() * 290;
      this.push({
        x: x + (Math.random() - 0.5) * 12,
        y: y + (Math.random() - 0.5) * 12,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 55 - Math.random() * 75,
        size: 3.2 + Math.random() * 4.8,
        color: fireColors[i % fireColors.length],
        alpha: 1,
        rotation: angle,
        vRot: (Math.random() - 0.5) * 10,
        age: 0,
        life: 0.42 + Math.random() * 0.34,
        gravity: 390,
        kind: 'spark',
      });
    }

    // Warm smoke & ash puffs
    for (let i = 0; i < 8; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 35 + Math.random() * 85;
      this.push({
        x: x + (Math.random() - 0.5) * 16,
        y: y + (Math.random() - 0.5) * 16,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 45,
        size: 13 + Math.random() * 15,
        color: i % 2 === 0 ? '#5c4640' : '#ffb86b',
        alpha: 0.56,
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 2,
        age: 0,
        life: 0.45 + Math.random() * 0.3,
        gravity: -55,
        kind: 'dust',
      });
    }
  }

  /** Massive crimson/orange detonation fireball + blast smoke when a bomb rivet explodes. */
  public spawnBombExplosion(x: number, y: number): void {
    const blastColors = ['#ffffff', '#ffe066', '#ff9f1c', '#ff4d2e', '#ff1e42'];

    for (let i = 0; i < 42; i++) {
      const angle = (Math.PI * 2 * i) / 42 + (Math.random() - 0.5) * 0.24;
      const speed = 150 + Math.random() * 340;
      this.push({
        x: x + (Math.random() - 0.5) * 14,
        y: y + (Math.random() - 0.5) * 14,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40,
        size: 4 + Math.random() * 5.8,
        color: blastColors[i % blastColors.length],
        alpha: 1,
        rotation: angle,
        vRot: (Math.random() - 0.5) * 14,
        age: 0,
        life: 0.52 + Math.random() * 0.42,
        gravity: 310,
        kind: i % 4 === 0 ? 'shard' : 'spark',
      });
    }

    for (let i = 0; i < 14; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 35 + Math.random() * 115;
      this.push({
        x: x + (Math.random() - 0.5) * 20,
        y: y + (Math.random() - 0.5) * 20,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 35,
        size: 16 + Math.random() * 18,
        color: i % 3 === 0 ? '#ff3b5c' : i % 3 === 1 ? '#ff8c42' : '#3a2c2e',
        alpha: 0.68,
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 2.5,
        age: 0,
        life: 0.58 + Math.random() * 0.36,
        gravity: -48,
        kind: 'dust',
      });
    }
  }

  /** Crimson alarm spark burst across the dock bar on dock-full loss. */
  public spawnDockAlert(x: number, y: number): void {
    const colors = ['#ff1e42', '#ff4d6d', '#ff9eb0', '#ffd166'];
    for (let i = 0; i < 24; i++) {
      const spreadX = x + (Math.random() - 0.5) * 260;
      const angle = -Math.PI * 0.85 + Math.random() * Math.PI * 0.7;
      const speed = 90 + Math.random() * 190;
      this.push({
        x: spreadX,
        y: y + (Math.random() - 0.5) * 16,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 30,
        size: 3.2 + Math.random() * 4.2,
        color: colors[i % colors.length],
        alpha: 1,
        rotation: angle,
        vRot: (Math.random() - 0.5) * 10,
        age: 0,
        life: 0.42 + Math.random() * 0.3,
        gravity: 340,
        kind: 'spark',
      });
    }
  }

  /** 20 jewel-colored confetti & star sparks on collector box clear. */
  public spawnBoxClear(x: number, y: number, color: ScrewColor): void {
    const pal = PALETTE[color];
    const colors = [pal.metalLight, pal.glow, pal.boxLight, '#ffffff', '#ffd980'];

    for (let i = 0; i < 20; i++) {
      const angle = -Math.PI * 0.92 + (Math.PI * 0.84 * i) / 19 + (Math.random() - 0.5) * 0.25;
      const speed = 115 + Math.random() * 210;
      const isSpark = i % 3 === 0;
      this.push({
        x: x + (Math.random() - 0.5) * 76,
        y: y + (Math.random() - 0.5) * 18,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60,
        size: isSpark ? 3.5 + Math.random() * 3.5 : 5 + Math.random() * 4.5,
        color: colors[i % colors.length],
        alpha: 1,
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 12,
        age: 0,
        life: 0.55 + Math.random() * 0.42,
        gravity: isSpark ? 260 : 410,
        kind: isSpark ? 'spark' : 'confetti',
      });
    }
  }

  /** 8 tiny crisp metallic glint sparks when unscrewing a bolt. */
  public spawnUnscrewSparks(x: number, y: number, color: ScrewColor): void {
    const pal = PALETTE[color];
    const colors = ['#ffffff', pal.metalRim, pal.metalLight, pal.glow];

    for (let i = 0; i < 8; i++) {
      const angle = (Math.PI * 2 * i) / 8 + (Math.random() - 0.5) * 0.45;
      const speed = 65 + Math.random() * 115;
      this.push({
        x: x + Math.cos(angle) * 8,
        y: y + Math.sin(angle) * 8,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 35,
        size: 2.4 + Math.random() * 2.8,
        color: colors[i % colors.length],
        alpha: 1,
        rotation: angle,
        vRot: (Math.random() - 0.5) * 8,
        age: 0,
        life: 0.24 + Math.random() * 0.18,
        gravity: 240,
        kind: 'spark',
      });
    }
  }

  /** 12 dust/spark particles when a plate detaches or slams into targets. */
  public spawnPlateDust(x: number, y: number, heavy: boolean): void {
    const sparkColors = heavy
      ? ['#fff2b2', '#ffb703', '#ff7b29', '#d8e4f5']
      : ['#ffffff', '#e6f4ff', '#d4c3b3'];

    for (let i = 0; i < 12; i++) {
      const angle = (Math.PI * 2 * i) / 12 + (Math.random() - 0.5) * 0.4;
      const isSpark = heavy ? i % 2 === 0 : i % 3 === 0;
      const speed = (heavy ? 95 : 55) + Math.random() * (heavy ? 185 : 95);
      this.push({
        x: x + (Math.random() - 0.5) * 28,
        y: y + (Math.random() - 0.5) * 20,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (heavy ? 45 : 20),
        size: isSpark ? 3 + Math.random() * 3.8 : 9 + Math.random() * 10,
        color: sparkColors[i % sparkColors.length],
        alpha: isSpark ? 1 : 0.46,
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 10,
        age: 0,
        life: isSpark ? 0.34 + Math.random() * 0.24 : 0.4 + Math.random() * 0.25,
        gravity: isSpark ? 430 : 80,
        kind: isSpark ? (heavy && i % 4 === 0 ? 'shard' : 'spark') : 'dust',
      });
    }
  }

  /** Multi-color celebratory confetti fountain across top and sides on level win. */
  public spawnWinCelebration(): void {
    const paletteColors = [
      ...SCREW_COLORS.map((c) => PALETTE[c].glow),
      '#ffd980',
      '#ffffff',
    ];

    // Left & right celebratory side cannons
    const origins = [
      { x: 24, y: CANVAS_HEIGHT * 0.34, dirX: 1 },
      { x: CANVAS_WIDTH - 24, y: CANVAS_HEIGHT * 0.34, dirX: -1 },
    ];

    for (const origin of origins) {
      for (let i = 0; i < 28; i++) {
        const vx = origin.dirX * (110 + Math.random() * 230);
        const vy = -210 - Math.random() * 250;
        this.push({
          x: origin.x + (Math.random() - 0.5) * 12,
          y: origin.y + (Math.random() - 0.5) * 30,
          vx,
          vy,
          size: 5.5 + Math.random() * 5,
          color: paletteColors[(i + (origin.dirX > 0 ? 0 : 3)) % paletteColors.length],
          alpha: 1,
          rotation: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 11,
          age: 0,
          life: 1.35 + Math.random() * 0.85,
          gravity: 340,
          kind: i % 5 === 0 ? 'spark' : 'confetti',
        });
      }
    }

    // Top golden shower
    for (let i = 0; i < 22; i++) {
      this.push({
        x: 30 + Math.random() * (CANVAS_WIDTH - 60),
        y: 60 + Math.random() * 45,
        vx: (Math.random() - 0.5) * 110,
        vy: -30 + Math.random() * 90,
        size: 5 + Math.random() * 4.5,
        color: paletteColors[i % paletteColors.length],
        alpha: 1,
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 10,
        age: 0,
        life: 1.2 + Math.random() * 0.9,
        gravity: 250,
        kind: 'confetti',
      });
    }
  }

  public update(dt: number): void {
    const step = Math.min(Math.max(dt, 0), 0.05);
    if (step <= 0) return;

    let write = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.age += step;
      if (p.age >= p.life) continue;

      const drag = p.kind === 'confetti' ? 0.975 : p.kind === 'dust' ? 0.93 : 0.985;
      const dragScale = Math.pow(drag, step * 60);
      p.vx *= dragScale;
      p.vy *= dragScale;
      p.vy += p.gravity * step;

      if (p.kind === 'confetti') {
        // Gentle lateral flutter
        p.vx += Math.sin(p.age * 9 + p.rotation) * 28 * step;
      }

      p.x += p.vx * step;
      p.y += p.vy * step;
      p.rotation += p.vRot * step;

      const t = p.age / p.life;
      if (p.kind === 'dust') {
        p.size += 22 * step;
        p.alpha = Math.max(0, (1 - t) * (1 - t) * 0.55);
      } else {
        p.alpha = t < 0.65 ? 1 : Math.max(0, 1 - (t - 0.65) / 0.35);
      }

      this.particles[write++] = p;
    }
    this.particles.length = write;
  }

  public render(ctx: CanvasRenderingContext2D): void {
    if (this.particles.length === 0) return;

    ctx.save();
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (p.alpha <= 0.01) continue;

      ctx.save();
      ctx.globalAlpha = p.alpha;

      switch (p.kind) {
        case 'ice':
          this.renderIceShard(ctx, p);
          break;
        case 'spark':
          this.renderSpark(ctx, p);
          break;
        case 'confetti':
          this.renderConfetti(ctx, p);
          break;
        case 'shard':
          this.renderMetalShard(ctx, p);
          break;
        case 'dust':
          this.renderDust(ctx, p);
          break;
      }

      ctx.restore();
    }
    ctx.restore();
  }

  private renderIceShard(ctx: CanvasRenderingContext2D, p: Particle): void {
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rotation);

    const s = p.size;
    ctx.beginPath();
    ctx.moveTo(0, -s * 1.15);
    ctx.lineTo(s * 0.72, -s * 0.12);
    ctx.lineTo(s * 0.25, s * 1.05);
    ctx.lineTo(-s * 0.62, s * 0.32);
    ctx.closePath();

    ctx.fillStyle = p.color;
    ctx.fill();

    // Faceted translucent highlight triangle
    ctx.beginPath();
    ctx.moveTo(0, -s * 1.15);
    ctx.lineTo(s * 0.72, -s * 0.12);
    ctx.lineTo(0, s * 0.08);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }

  private renderSpark(ctx: CanvasRenderingContext2D, p: Particle): void {
    const speed = Math.hypot(p.vx, p.vy);
    const angle = speed > 10 ? Math.atan2(p.vy, p.vx) : p.rotation;
    const streak = Math.min(22, Math.max(p.size * 1.5, speed * 0.045));

    ctx.translate(p.x, p.y);
    ctx.rotate(angle);

    // Outer fiery/metallic glow streak
    const grad = ctx.createLinearGradient(-streak, 0, p.size * 0.8, 0);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
    grad.addColorStop(0.55, p.color);
    grad.addColorStop(1, '#ffffff');

    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(1.5, p.size * 0.62);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-streak, 0);
    ctx.lineTo(p.size * 0.65, 0);
    ctx.stroke();

    // Hot white specular core
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(p.size * 0.4, 0, Math.max(1, p.size * 0.32), 0, Math.PI * 2);
    ctx.fill();
  }

  private renderConfetti(ctx: CanvasRenderingContext2D, p: Particle): void {
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rotation);

    const flip = Math.cos(p.age * 11 + p.rotation * 1.5);
    const w = p.size * 1.35;
    const h = Math.max(1.4, p.size * 0.72 * Math.abs(flip));

    ctx.fillStyle = p.color;
    ctx.fillRect(-w * 0.5, -h * 0.5, w, h);

    // Metallic sheen band when facing camera
    if (Math.abs(flip) > 0.55) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h * 0.38);
    }
  }

  private renderMetalShard(ctx: CanvasRenderingContext2D, p: Particle): void {
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rotation);
    const s = p.size;

    ctx.beginPath();
    ctx.moveTo(-s, -s * 0.35);
    ctx.lineTo(s * 0.9, -s * 0.1);
    ctx.lineTo(s * 0.25, s * 0.75);
    ctx.closePath();

    ctx.fillStyle = p.color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  private renderDust(ctx: CanvasRenderingContext2D, p: Particle): void {
    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size);
    grad.addColorStop(0, p.color);
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }

  private push(p: Particle): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push(p);
  }
}
