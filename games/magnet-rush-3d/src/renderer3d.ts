import * as THREE from 'three';
import { TRACK_WIDTH } from './levels';
import { MagnetRushSim } from './sim';
import type { GateRuntime, ObstacleRuntime, SimEvent } from './types';

const MAX_DRONES = 160;
const MAX_BULLETS = 280;
const MAX_PARTICLES = 480;
const MAX_ENEMY_SHOTS = 48;

interface Particle {
  alive: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotY: number;
  scale: number;
  life: number;
  maxLife: number;
  color: THREE.Color;
}

interface GateMeshBundle {
  group: THREE.Group;
  panel: THREE.Mesh;
  frame: THREE.Mesh;
}

interface ObstacleMeshBundle {
  group: THREE.Group;
  bodyMeshes: THREE.Mesh[];
  shieldMesh?: THREE.Mesh;
  hpSprite: THREE.Sprite;
  hpCanvas: HTMLCanvasElement;
  hpCtx: CanvasRenderingContext2D;
  hpTex: THREE.CanvasTexture;
  lastHpKey: string;
}

export class Renderer3D {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private canvas: HTMLCanvasElement;

  // Lights
  private hemiLight: THREE.HemisphereLight;
  private dirLight: THREE.DirectionalLight;
  private squadLight: THREE.PointLight;
  private bossLight: THREE.PointLight;

  // Bridge environment
  private bridgeGroup: THREE.Group;
  private roadTex: THREE.CanvasTexture;
  private roadMat: THREE.MeshStandardMaterial;
  private railLeftMat: THREE.MeshStandardMaterial;
  private railRightMat: THREE.MeshStandardMaterial;
  private archGroup: THREE.Group;
  private archZSpacing = 22;
  private archCount = 12;
  private arches: THREE.Group[] = [];

  // Squad instanced meshes & formation visuals
  private droneBodyMesh: THREE.InstancedMesh;
  private droneCoreMesh: THREE.InstancedMesh;
  private coreRingMesh: THREE.Mesh;
  private spreadArcLine: THREE.Line;
  private spreadArcGeo: THREE.BufferGeometry;
  private squadBadgeSprite: THREE.Sprite;
  private squadBadgeCanvas: HTMLCanvasElement;
  private squadBadgeCtx: CanvasRenderingContext2D;
  private squadBadgeTex: THREE.CanvasTexture;
  private lastBadgeText = '';

  // Instanced projectiles & particles
  private bulletMesh: THREE.InstancedMesh;
  private enemyShotMesh: THREE.InstancedMesh;
  private particleMesh: THREE.InstancedMesh;
  private particles: Particle[] = [];

  // Level-dynamic entities
  private dynamicGroup: THREE.Group;
  private gateBundles = new Map<string, GateMeshBundle>();
  private obstacleBundles = new Map<string, ObstacleMeshBundle>();

  // Boss rig
  private bossGroup: THREE.Group;
  private bossBodyMats: THREE.MeshStandardMaterial[] = [];
  private bossShieldMesh: THREE.Mesh;
  private bossShieldMat: THREE.MeshPhysicalMaterial;
  private bossLeftArm: THREE.Group;
  private bossRightArm: THREE.Group;
  private bossCoreMesh: THREE.Mesh;

  // Beam visuals
  private beamGroup: THREE.Group;
  private beamInner: THREE.Mesh;
  private beamOuter: THREE.Mesh;
  private beamRingGroup: THREE.Group;

  // Reusable math objects
  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private currentLevelBuilt = -1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.24;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060b1d);
    this.scene.fog = new THREE.FogExp2(0x0a132c, 0.0115);

    this.camera = new THREE.PerspectiveCamera(52, 1, 0.5, 210);

    // Lighting
    this.hemiLight = new THREE.HemisphereLight(0x7be0ff, 0x161436, 1.05);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xeef8ff, 1.45);
    this.dirLight.position.set(14, 28, -16);
    this.scene.add(this.dirLight);

    const rimLight = new THREE.DirectionalLight(0xff4de0, 0.65);
    rimLight.position.set(-16, 12, 22);
    this.scene.add(rimLight);

    this.squadLight = new THREE.PointLight(0x22f3ff, 3.2, 20, 1.5);
    this.squadLight.position.set(0, 2.2, 0);
    this.scene.add(this.squadLight);

    this.bossLight = new THREE.PointLight(0xff3366, 4.5, 34, 1.4);
    this.bossLight.position.set(0, 6, 120);
    this.scene.add(this.bossLight);

    // Build Bridge
    this.bridgeGroup = new THREE.Group();
    this.scene.add(this.bridgeGroup);
    this.roadTex = this.createRoadTexture(0x18e0ff);
    this.roadMat = new THREE.MeshStandardMaterial({
      map: this.roadTex,
      roughness: 0.28,
      metalness: 0.62,
      emissive: new THREE.Color(0x06192e),
      emissiveIntensity: 0.85,
    });

    const roadGeo = new THREE.PlaneGeometry(TRACK_WIDTH + 0.6, 220);
    const roadMesh = new THREE.Mesh(roadGeo, this.roadMat);
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.set(0, 0, 72);
    this.bridgeGroup.add(roadMesh);

    // Side structural ledges & glowing energy rails
    const curbGeo = new THREE.BoxGeometry(0.55, 0.52, 220);
    const curbMat = new THREE.MeshStandardMaterial({
      color: 0x121c38,
      roughness: 0.35,
      metalness: 0.8,
    });
    const leftCurb = new THREE.Mesh(curbGeo, curbMat);
    leftCurb.position.set(-TRACK_WIDTH / 2 - 0.35, 0.16, 72);
    const rightCurb = new THREE.Mesh(curbGeo, curbMat);
    rightCurb.position.set(TRACK_WIDTH / 2 + 0.35, 0.16, 72);
    this.bridgeGroup.add(leftCurb, rightCurb);

    const railGeo = new THREE.BoxGeometry(0.18, 0.24, 220);
    this.railLeftMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00f0ff,
      emissiveIntensity: 2.2,
      roughness: 0.15,
    });
    this.railRightMat = this.railLeftMat.clone();
    const leftRail = new THREE.Mesh(railGeo, this.railLeftMat);
    leftRail.position.set(-TRACK_WIDTH / 2 - 0.25, 0.56, 72);
    const rightRail = new THREE.Mesh(railGeo, this.railRightMat);
    rightRail.position.set(TRACK_WIDTH / 2 + 0.25, 0.56, 72);
    this.bridgeGroup.add(leftRail, rightRail);

    // Cyber bridge suspension arches & flanking skyline towers
    this.archGroup = new THREE.Group();
    this.scene.add(this.archGroup);
    this.buildArches();

    // Distant starry cyber horizon
    this.buildStarfield();

    // Instanced Squad Drones (chassis + glowing halo core)
    const bodyGeo = new THREE.OctahedronGeometry(0.36, 1);
    bodyGeo.scale(1.0, 1.35, 1.15);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xe6fbff,
      roughness: 0.16,
      metalness: 0.55,
      emissive: new THREE.Color(0x1688c8),
      emissiveIntensity: 1.05,
    });
    this.droneBodyMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, MAX_DRONES);
    this.droneBodyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.droneBodyMesh);

    const coreGeo = new THREE.TorusGeometry(0.28, 0.065, 8, 16);
    coreGeo.rotateX(Math.PI / 2);
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.droneCoreMesh = new THREE.InstancedMesh(coreGeo, coreMat, MAX_DRONES);
    this.droneCoreMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.droneCoreMesh);

    // Magnetic Core Ground Ring
    const ringGeo = new THREE.RingGeometry(0.95, 1.28, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x00f6ff,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.coreRingMesh = new THREE.Mesh(ringGeo, ringMat);
    this.coreRingMesh.position.y = 0.06;
    this.scene.add(this.coreRingMesh);

    // Spread Mode Magnetic Arc Line
    this.spreadArcGeo = new THREE.BufferGeometry();
    const arcPts = new Float32Array(25 * 3);
    this.spreadArcGeo.setAttribute('position', new THREE.BufferAttribute(arcPts, 3));
    const arcMat = new THREE.LineBasicMaterial({
      color: 0xff4df0,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
    });
    this.spreadArcLine = new THREE.Line(this.spreadArcGeo, arcMat);
    this.scene.add(this.spreadArcLine);

    // Squad floating count sprite
    this.squadBadgeCanvas = document.createElement('canvas');
    this.squadBadgeCanvas.width = 256;
    this.squadBadgeCanvas.height = 128;
    this.squadBadgeCtx = this.squadBadgeCanvas.getContext('2d')!;
    this.squadBadgeTex = new THREE.CanvasTexture(this.squadBadgeCanvas);
    const badgeMat = new THREE.SpriteMaterial({
      map: this.squadBadgeTex,
      transparent: true,
      depthTest: false,
    });
    this.squadBadgeSprite = new THREE.Sprite(badgeMat);
    this.squadBadgeSprite.scale.set(2.8, 1.4, 1);
    this.squadBadgeSprite.renderOrder = 20;
    this.scene.add(this.squadBadgeSprite);

    // Instanced Bullets
    const bulletGeo = new THREE.CapsuleGeometry(0.09, 0.72, 4, 6);
    bulletGeo.rotateX(Math.PI / 2);
    const bulletMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.bulletMesh = new THREE.InstancedMesh(bulletGeo, bulletMat, MAX_BULLETS);
    this.bulletMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.bulletMesh);

    // Instanced Enemy Boss Shots
    const eShotGeo = new THREE.IcosahedronGeometry(0.42, 1);
    const eShotMat = new THREE.MeshStandardMaterial({
      color: 0xff2a55,
      emissive: 0xff1e4d,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    });
    this.enemyShotMesh = new THREE.InstancedMesh(eShotGeo, eShotMat, MAX_ENEMY_SHOTS);
    this.enemyShotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.enemyShotMesh);

    // Instanced 3D Particles (shards, sparks, explosions)
    const partGeo = new THREE.OctahedronGeometry(0.22, 0);
    const partMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
    });
    this.particleMesh = new THREE.InstancedMesh(partGeo, partMat, MAX_PARTICLES);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.particleMesh);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        alive: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rotX: 0,
        rotY: 0,
        scale: 0,
        life: 0,
        maxLife: 1,
        color: new THREE.Color(0x00f6ff),
      });
    }

    // Dynamic level group
    this.dynamicGroup = new THREE.Group();
    this.scene.add(this.dynamicGroup);

    // Railgun Overcharge Beam visuals
    this.beamGroup = new THREE.Group();
    this.beamGroup.visible = false;
    const innerGeo = new THREE.CylinderGeometry(0.36, 0.44, 1, 16, 1, true);
    innerGeo.rotateX(Math.PI / 2);
    this.beamInner = new THREE.Mesh(
      innerGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const outerGeo = new THREE.CylinderGeometry(0.95, 1.15, 1, 18, 1, true);
    outerGeo.rotateX(Math.PI / 2);
    this.beamOuter = new THREE.Mesh(
      outerGeo,
      new THREE.MeshBasicMaterial({
        color: 0x00f6ff,
        transparent: true,
        opacity: 0.56,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this.beamRingGroup = new THREE.Group();
    const shockRingGeo = new THREE.TorusGeometry(1.25, 0.11, 8, 24);
    const shockRingMat = new THREE.MeshBasicMaterial({
      color: 0xff4df0,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < 6; i++) {
      const r = new THREE.Mesh(shockRingGeo, shockRingMat);
      r.position.z = i * 9;
      this.beamRingGroup.add(r);
    }
    this.beamGroup.add(this.beamInner, this.beamOuter, this.beamRingGroup);
    this.scene.add(this.beamGroup);

    // Boss 3D Mecha Rig
    const bossBuilt = this.buildBossRig();
    this.bossGroup = bossBuilt.group;
    this.bossShieldMesh = bossBuilt.shieldMesh;
    this.bossShieldMat = bossBuilt.shieldMat;
    this.bossLeftArm = bossBuilt.leftArm;
    this.bossRightArm = bossBuilt.rightArm;
    this.bossCoreMesh = bossBuilt.coreMesh;
    this.scene.add(this.bossGroup);

    this.resize();
  }

  public resize(): void {
    const w = Math.max(320, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(320, this.canvas.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    this.camera.aspect = aspect;
    // Portrait viewports get slightly wider vertical FOV so the entire 10m bridge & both gates stay crisp
    this.camera.fov = aspect < 0.72 ? 60 : aspect < 1.1 ? 54 : 47;
    this.camera.updateProjectionMatrix();
  }

  private createRoadTexture(gridColorHex: number): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;
    const col = new THREE.Color(gridColorHex);
    const cssGlow = `#${col.getHexString()}`;

    // Deep glossy metallic deck
    const grad = ctx.createLinearGradient(0, 0, 512, 0);
    grad.addColorStop(0, '#071124');
    grad.addColorStop(0.5, '#0d1a36');
    grad.addColorStop(1, '#071124');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    // Subtle longitudinal reflective strips
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    ctx.fillRect(80, 0, 120, 512);
    ctx.fillRect(312, 0, 120, 512);

    // Grid horizontal lines
    ctx.strokeStyle = cssGlow;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 3;
    for (let y = 0; y < 512; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
    }

    // Center dashed neon lane separator
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = cssGlow;
    for (let y = 12; y < 512; y += 64) {
      ctx.fillRect(252, y, 8, 34);
    }

    // Forward speed chevrons in left & right lanes (pointing forward along +Z)
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 5;
    for (const cx of [128, 384]) {
      for (let y = 32; y < 512; y += 128) {
        ctx.beginPath();
        ctx.moveTo(cx - 28, y);
        ctx.lineTo(cx, y + 22);
        ctx.lineTo(cx + 28, y);
        ctx.stroke();
      }
    }

    // Bright edge lines
    ctx.globalAlpha = 0.9;
    ctx.fillRect(8, 0, 8, 512);
    ctx.fillRect(496, 0, 8, 512);

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 22);
    tex.anisotropy = 8;
    return tex;
  }

  private buildArches(): void {
    const pillarGeo = new THREE.BoxGeometry(0.65, 14.5, 0.65);
    const beamGeo = new THREE.BoxGeometry(TRACK_WIDTH + 3.2, 0.52, 0.65);
    const neonStripGeo = new THREE.BoxGeometry(TRACK_WIDTH + 2.8, 0.14, 0.72);
    const towerGeo = new THREE.BoxGeometry(4.2, 34, 4.2);

    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x0e1830,
      roughness: 0.45,
      metalness: 0.78,
    });
    const towerMat = new THREE.MeshStandardMaterial({
      color: 0x091022,
      roughness: 0.65,
      metalness: 0.45,
    });

    for (let i = 0; i < this.archCount; i++) {
      const g = new THREE.Group();
      const leftP = new THREE.Mesh(pillarGeo, darkMat);
      leftP.position.set(-TRACK_WIDTH / 2 - 1.15, 6.8, 0);
      const rightP = new THREE.Mesh(pillarGeo, darkMat);
      rightP.position.set(TRACK_WIDTH / 2 + 1.15, 6.8, 0);
      const topB = new THREE.Mesh(beamGeo, darkMat);
      topB.position.set(0, 13.9, 0);
      const strip = new THREE.Mesh(neonStripGeo, this.railLeftMat);
      strip.position.set(0, 13.6, 0);
      g.add(leftP, rightP, topB, strip);

      // Flanking city/bridge towers for monumental 3D parallax
      const sideTowerL = new THREE.Mesh(towerGeo, towerMat);
      sideTowerL.position.set(-14 - (i % 3) * 4.5, -4 + (i % 4) * 3, 0);
      const sideTowerR = new THREE.Mesh(towerGeo, towerMat);
      sideTowerR.position.set(14 + ((i + 1) % 3) * 4.5, -5 + ((i + 2) % 4) * 3, 0);
      g.add(sideTowerL, sideTowerR);

      g.position.z = i * this.archZSpacing;
      this.arches.push(g);
      this.archGroup.add(g);
    }
  }

  private buildStarfield(): void {
    const count = 260;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 180;
      positions[i * 3 + 1] = 14 + Math.random() * 68;
      positions[i * 3 + 2] = 40 + Math.random() * 140;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0x9cecff,
      size: 0.6,
      transparent: true,
      opacity: 0.72,
    });
    const stars = new THREE.Points(geo, mat);
    this.bridgeGroup.add(stars);
  }

  private buildBossRig(): {
    group: THREE.Group;
    shieldMesh: THREE.Mesh;
    shieldMat: THREE.MeshPhysicalMaterial;
    leftArm: THREE.Group;
    rightArm: THREE.Group;
    coreMesh: THREE.Mesh;
  } {
    const group = new THREE.Group();
    const armorMat = new THREE.MeshStandardMaterial({
      color: 0x1c2238,
      roughness: 0.28,
      metalness: 0.82,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0xff2b5e,
      emissive: 0xff1f55,
      emissiveIntensity: 1.5,
      roughness: 0.22,
      metalness: 0.5,
    });
    const glowMat = new THREE.MeshStandardMaterial({
      color: 0x00f6ff,
      emissive: 0x00f6ff,
      emissiveIntensity: 2.4,
      roughness: 0.1,
    });
    this.bossBodyMats = [armorMat, accentMat, glowMat];

    // Heavy mech legs
    const legGeo = new THREE.BoxGeometry(1.35, 3.0, 1.5);
    const legL = new THREE.Mesh(legGeo, armorMat);
    legL.position.set(-1.6, 1.5, 0);
    const legR = new THREE.Mesh(legGeo, armorMat);
    legR.position.set(1.6, 1.5, 0);
    group.add(legL, legR);

    // Armored pelvis & main chest torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(4.8, 3.4, 2.8), armorMat);
    torso.position.set(0, 4.3, 0);
    group.add(torso);

    // Shoulder armor plates
    const shoulderGeo = new THREE.BoxGeometry(2.1, 1.5, 2.6);
    const shL = new THREE.Mesh(shoulderGeo, accentMat);
    shL.position.set(-3.1, 5.7, 0);
    const shR = new THREE.Mesh(shoulderGeo, accentMat);
    shR.position.set(3.1, 5.7, 0);
    group.add(shL, shR);

    // Head & glowing menace visor
    const head = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.4, 1.8), armorMat);
    head.position.set(0, 6.7, -0.2);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.45, 0.35), glowMat);
    visor.position.set(0, 6.75, -1.05);
    group.add(head, visor);

    // Chest reactor core
    const coreMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.92, 1), glowMat);
    coreMesh.position.set(0, 4.35, -1.45);
    group.add(coreMesh);

    // Twin cannon arms
    const leftArm = new THREE.Group();
    leftArm.position.set(-3.55, 4.5, -0.3);
    const cannonL = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.58, 3.4, 10), armorMat);
    cannonL.rotation.x = Math.PI / 2;
    cannonL.position.set(0, -0.4, -1.3);
    const muzzleL = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.1, 8, 16), accentMat);
    muzzleL.position.set(0, -0.4, -3.0);
    leftArm.add(cannonL, muzzleL);

    const rightArm = new THREE.Group();
    rightArm.position.set(3.55, 4.5, -0.3);
    const cannonR = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.58, 3.4, 10), armorMat);
    cannonR.rotation.x = Math.PI / 2;
    cannonR.position.set(0, -0.4, -1.3);
    const muzzleR = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.1, 8, 16), accentMat);
    muzzleR.position.set(0, -0.4, -3.0);
    rightArm.add(cannonR, muzzleR);
    group.add(leftArm, rightArm);

    // Energy Shield Dome wrapping the Boss!
    const shieldGeo = new THREE.IcosahedronGeometry(5.1, 2);
    const shieldMat = new THREE.MeshPhysicalMaterial({
      color: 0x00e5ff,
      emissive: 0x00aaff,
      emissiveIntensity: 0.75,
      transparent: true,
      opacity: 0.3,
      roughness: 0.1,
      metalness: 0.1,
      wireframe: false,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const shieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
    shieldMesh.position.set(0, 4.1, 0);
    // Wireframe hex lattice overlay on the shield
    const wireShield = new THREE.Mesh(
      new THREE.IcosahedronGeometry(5.16, 1),
      new THREE.MeshBasicMaterial({
        color: 0x5ff6ff,
        wireframe: true,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    shieldMesh.add(wireShield);
    group.add(shieldMesh);

    return { group, shieldMesh, shieldMat, leftArm, rightArm, coreMesh };
  }

  private syncLevelGeometry(sim: MagnetRushSim): void {
    if (this.currentLevelBuilt === sim.config.level && this.gateBundles.size > 0) {
      return;
    }
    this.currentLevelBuilt = sim.config.level;

    // Update theme colors
    const theme = sim.config.theme;
    this.scene.background = new THREE.Color(theme.skyTop);
    this.scene.fog = new THREE.FogExp2(theme.fogColor, 0.0112);
    this.hemiLight.color.setHex(theme.ambientColor);
    this.railLeftMat.color.setHex(theme.railColor);
    this.railLeftMat.emissive.setHex(theme.railColor);
    this.railRightMat.color.setHex(theme.railColor);
    this.railRightMat.emissive.setHex(theme.railColor);
    this.roadTex.dispose();
    this.roadTex = this.createRoadTexture(theme.gridColor);
    this.roadMat.map = this.roadTex;
    this.roadMat.needsUpdate = true;

    // Update boss colors
    if (this.bossBodyMats.length >= 3) {
      this.bossBodyMats[1].color.setHex(sim.boss.primaryColor);
      this.bossBodyMats[1].emissive.setHex(sim.boss.primaryColor);
      this.bossBodyMats[2].color.setHex(sim.boss.accentColor);
      this.bossBodyMats[2].emissive.setHex(sim.boss.accentColor);
      this.bossLight.color.setHex(sim.boss.primaryColor);
    }

    // Clear previous level objects
    while (this.dynamicGroup.children.length > 0) {
      const child = this.dynamicGroup.children[0];
      this.dynamicGroup.remove(child);
    }
    this.gateBundles.clear();
    this.obstacleBundles.clear();

    // Build Gates
    for (const gate of sim.gates) {
      const bundle = this.createGateMesh(gate);
      this.gateBundles.set(gate.id, bundle);
      this.dynamicGroup.add(bundle.group);
    }

    // Build Obstacles
    for (const obs of sim.obstacles) {
      const bundle = this.createObstacleMesh(obs);
      this.obstacleBundles.set(obs.id, bundle);
      this.dynamicGroup.add(bundle.group);
    }
  }

  private createGateMesh(gate: GateRuntime): GateMeshBundle {
    const group = new THREE.Group();
    group.position.set(gate.x, 0, gate.z);

    const isRapid = gate.op === 'rapid';
    const baseHex = isRapid ? 0xffb800 : gate.positive ? 0x00e5ff : 0xff2957;

    // Glowing glass panel texture
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 384;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 0, 384);
    if (isRapid) {
      grad.addColorStop(0, 'rgba(255, 198, 26, 0.72)');
      grad.addColorStop(1, 'rgba(255, 112, 0, 0.45)');
    } else if (gate.positive) {
      grad.addColorStop(0, 'rgba(0, 238, 255, 0.68)');
      grad.addColorStop(1, 'rgba(0, 132, 255, 0.42)');
    } else {
      grad.addColorStop(0, 'rgba(255, 40, 88, 0.74)');
      grad.addColorStop(1, 'rgba(155, 12, 42, 0.48)');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 384);

    // Tech scanlines
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    for (let y = 0; y < 384; y += 16) {
      ctx.fillRect(0, y, 512, 4);
    }

    // Diagonal glass sheen
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath();
    ctx.moveTo(40, 0);
    ctx.lineTo(140, 0);
    ctx.lineTo(60, 384);
    ctx.lineTo(-20, 384);
    ctx.closePath();
    ctx.fill();

    // Inner luminous border
    ctx.strokeStyle = isRapid ? '#fff099' : gate.positive ? '#a8ffff' : '#ff9db2';
    ctx.lineWidth = 14;
    ctx.strokeRect(14, 14, 484, 356);

    // Category tag
    ctx.fillStyle = 'rgba(8, 14, 28, 0.58)';
    ctx.fillRect(110, 34, 292, 48);
    ctx.font = 'bold 28px "PingFang SC", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(isRapid ? '火力增幅' : gate.positive ? '军团增援' : '危险削减', 256, 58);

    // Huge bold value label
    ctx.font = '900 132px "SF Pro Display", "PingFang SC", system-ui, sans-serif';
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(gate.label, 256, 224);

    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = 4;

    const panelGeo = new THREE.PlaneGeometry(gate.width - 0.24, 3.25);
    const panelMat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const panel = new THREE.Mesh(panelGeo, panelMat);
    panel.position.y = 1.72;
    // Rotate 180deg around Y so the front face (-Z normal) faces the trailing player camera without horizontal mirroring!
    panel.rotation.y = Math.PI;
    group.add(panel);

    // Metallic frame pillars + top neon header bar
    const frameMat = new THREE.MeshStandardMaterial({
      color: baseHex,
      emissive: baseHex,
      emissiveIntensity: 1.85,
      roughness: 0.2,
      metalness: 0.6,
    });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(gate.width, 0.22, 0.28), frameMat);
    frame.position.set(0, 3.45, 0);
    const postGeo = new THREE.BoxGeometry(0.24, 3.55, 0.28);
    const postL = new THREE.Mesh(postGeo, frameMat);
    postL.position.set(-gate.width / 2 + 0.12, 1.75, 0);
    const postR = new THREE.Mesh(postGeo, frameMat);
    postR.position.set(gate.width / 2 - 0.12, 1.75, 0);
    group.add(frame, postL, postR);

    return { group, panel, frame };
  }

  private createObstacleMesh(obs: ObstacleRuntime): ObstacleMeshBundle {
    const group = new THREE.Group();
    group.position.set(obs.x, 0, obs.z);
    const bodyMeshes: THREE.Mesh[] = [];
    let shieldMesh: THREE.Mesh | undefined;

    if (obs.kind === 'barrel') {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xff5722,
        emissive: 0x8f1d00,
        emissiveIntensity: 0.9,
        roughness: 0.35,
        metalness: 0.5,
      });
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.72, 1.85, 14), mat);
      barrel.position.y = 0.94;
      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(0.73, 0.73, 0.28, 14),
        new THREE.MeshBasicMaterial({ color: 0xffd54f })
      );
      band.position.y = 1.15;
      group.add(barrel, band);
      bodyMeshes.push(barrel);
    } else if (obs.kind === 'shieldWall') {
      const wallMat = new THREE.MeshStandardMaterial({
        color: 0x263452,
        emissive: 0x122244,
        emissiveIntensity: 0.7,
        roughness: 0.3,
        metalness: 0.85,
      });
      const wall = new THREE.Mesh(new THREE.BoxGeometry(obs.width, 2.3, 0.85), wallMat);
      wall.position.y = 1.15;
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(obs.width + 0.08, 0.25, 0.92),
        new THREE.MeshBasicMaterial({ color: 0xff9100 })
      );
      stripe.position.y = 2.05;
      group.add(wall, stripe);
      bodyMeshes.push(wall);

      // Translucent cyan energy shield wall in front
      const shMat = new THREE.MeshPhysicalMaterial({
        color: 0x00e5ff,
        emissive: 0x00aaff,
        emissiveIntensity: 0.95,
        transparent: true,
        opacity: 0.44,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      shieldMesh = new THREE.Mesh(new THREE.BoxGeometry(obs.width + 0.35, 2.75, 0.22), shMat);
      shieldMesh.position.set(0, 1.38, -0.68);
      group.add(shieldMesh);
    } else {
      // Elite enemy drone squad (3 aggressive crimson hover bots)
      const eliteMat = new THREE.MeshStandardMaterial({
        color: 0xff1e56,
        emissive: 0x99002b,
        emissiveIntensity: 1.15,
        roughness: 0.25,
        metalness: 0.75,
      });
      const offsets = [
        [-0.85, 1.25, 0.15],
        [0, 1.55, -0.2],
        [0.85, 1.25, 0.15],
      ];
      for (const [ox, oy, oz] of offsets) {
        const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.58, 0), eliteMat.clone());
        m.position.set(ox, oy, oz);
        group.add(m);
        bodyMeshes.push(m);
      }
      if (obs.shield > 0) {
        const shMat = new THREE.MeshBasicMaterial({
          color: 0x00e5ff,
          wireframe: true,
          transparent: true,
          opacity: 0.55,
        });
        shieldMesh = new THREE.Mesh(new THREE.SphereGeometry(1.65, 10, 8), shMat);
        shieldMesh.position.set(0, 1.35, 0);
        group.add(shieldMesh);
      }
    }

    // Floating HP / Shield sprite
    const hpCanvas = document.createElement('canvas');
    hpCanvas.width = 256;
    hpCanvas.height = 96;
    const hpCtx = hpCanvas.getContext('2d')!;
    const hpTex = new THREE.CanvasTexture(hpCanvas);
    const hpSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: hpTex, transparent: true, depthTest: false })
    );
    hpSprite.position.set(0, obs.kind === 'barrel' ? 2.65 : 3.25, 0);
    hpSprite.scale.set(2.4, 0.9, 1);
    hpSprite.renderOrder = 15;
    group.add(hpSprite);

    return {
      group,
      bodyMeshes,
      shieldMesh,
      hpSprite,
      hpCanvas,
      hpCtx,
      hpTex,
      lastHpKey: '',
    };
  }

  private updateObstacleLabel(obs: ObstacleRuntime, bundle: ObstacleMeshBundle): void {
    const sh = Math.ceil(obs.shield);
    const hp = Math.ceil(obs.hp);
    const key = `${sh}|${hp}`;
    if (bundle.lastHpKey === key) return;
    bundle.lastHpKey = key;

    const ctx = bundle.hpCtx;
    ctx.clearRect(0, 0, 256, 96);
    ctx.fillStyle = 'rgba(7, 13, 28, 0.78)';
    ctx.beginPath();
    ctx.roundRect(14, 10, 228, 76, 16);
    ctx.fill();
    ctx.strokeStyle = sh > 0 ? '#00e5ff' : '#ff6b3d';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (sh > 0) {
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.fillStyle = '#5ef4ff';
      ctx.fillText(`🛡 ${sh}  +${obs.rewardSquad}`, 128, 36);
      // Shield mini bar
      const ratio = Math.max(0, Math.min(1, obs.shield / Math.max(1, obs.maxShield)));
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(34, 58, 188, 12);
      ctx.fillStyle = '#00e5ff';
      ctx.fillRect(34, 58, 188 * ratio, 12);
    } else {
      ctx.font = 'bold 30px system-ui, sans-serif';
      ctx.fillStyle = '#ffd54f';
      ctx.fillText(`${hp}  (+${obs.rewardSquad})`, 128, 36);
      const ratio = Math.max(0, Math.min(1, obs.hp / Math.max(1, obs.maxHp)));
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(34, 58, 188, 12);
      ctx.fillStyle = '#ff6b3d';
      ctx.fillRect(34, 58, 188 * ratio, 12);
    }
    bundle.hpTex.needsUpdate = true;
  }

  private updateSquadBadge(sim: MagnetRushSim): void {
    const modeTag = sim.holdingSpread ? 'SPREAD' : 'CORE';
    const text = `${sim.squadCount}|${modeTag}|${Math.round(sim.magnetCharge * 10)}`;
    if (text === this.lastBadgeText) return;
    this.lastBadgeText = text;

    const ctx = this.squadBadgeCtx;
    ctx.clearRect(0, 0, 256, 128);
    ctx.fillStyle = sim.holdingSpread ? 'rgba(135, 16, 168, 0.84)' : 'rgba(6, 26, 56, 0.84)';
    ctx.beginPath();
    ctx.roundRect(42, 22, 172, 82, 28);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = sim.magnetCharge >= 0.28 ? '#ff5ef7' : '#00f6ff';
    ctx.stroke();

    ctx.font = '900 56px "SF Pro Display", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(sim.squadCount), 128, 64);
    this.squadBadgeTex.needsUpdate = true;
  }

  public spawnBurst(
    x: number,
    y: number,
    z: number,
    count: number,
    colorHex: number,
    speed = 9,
    scale = 1
  ): void {
    let spawned = 0;
    for (let i = 0; i < MAX_PARTICLES && spawned < count; i++) {
      const p = this.particles[i];
      if (p.alive) continue;
      p.alive = true;
      p.x = x + (Math.random() - 0.5) * 0.8;
      p.y = y + (Math.random() - 0.5) * 0.7;
      p.z = z + (Math.random() - 0.5) * 0.8;
      const theta = Math.random() * Math.PI * 2;
      const up = 0.25 + Math.random() * 0.95;
      const spd = speed * (0.45 + Math.random() * 0.75);
      p.vx = Math.cos(theta) * spd;
      p.vy = up * spd * 0.85;
      p.vz = Math.sin(theta) * spd;
      p.rotX = Math.random() * 6;
      p.rotY = Math.random() * 6;
      p.scale = (0.55 + Math.random() * 0.75) * scale;
      p.maxLife = 0.45 + Math.random() * 0.35;
      p.life = p.maxLife;
      p.color.setHex(colorHex);
      spawned++;
    }
  }

  public consumeEvents(events: SimEvent[], sim: MagnetRushSim): void {
    for (const ev of events) {
      const ex = ev.x ?? sim.playerX;
      const ez = ev.z ?? sim.playerZ;
      if (ev.type === 'gate_good' || ev.type === 'dual_gate') {
        this.spawnBurst(ex, 1.8, ez, ev.type === 'dual_gate' ? 38 : 24, 0x00f6ff, 11, 1.15);
      } else if (ev.type === 'rapid_boost') {
        this.spawnBurst(ex, 1.8, ez, 28, 0xffd54f, 11, 1.2);
      } else if (ev.type === 'gate_bad') {
        this.spawnBurst(ex, 1.8, ez, 26, 0xff2957, 10, 1.1);
      } else if (ev.type === 'railgun') {
        this.spawnBurst(sim.playerX, 1.1, sim.playerZ + 1.2, 34, 0xff5ef7, 13, 1.1);
        this.spawnBurst(sim.playerX, 1.1, sim.playerZ + 1.2, 24, 0x00f6ff, 15, 0.95);
      } else if (ev.type === 'obstacle_destroy' || ev.type === 'obstacle_collide') {
        this.spawnBurst(ex, 1.4, ez, 32, 0xff7b29, 13, 1.25);
      } else if (ev.type === 'shield_break') {
        this.spawnBurst(ex, 3.2, ez, 58, 0x00f6ff, 17, 1.45);
      } else if (ev.type === 'boss_defeated') {
        this.spawnBurst(0, 4.2, sim.boss.currentZ, 90, 0xff4477, 22, 1.9);
        this.spawnBurst(0, 4.2, sim.boss.currentZ, 70, 0xffd54f, 19, 1.6);
      } else if (ev.type === 'defeat') {
        this.spawnBurst(sim.playerX, 1.2, sim.playerZ, 75, 0xff2957, 16, 1.5);
      }
    }
  }

  public render(sim: MagnetRushSim, dt: number): void {
    this.syncLevelGeometry(sim);

    // Bridge road & arches follow playerZ smoothly
    const baseZ = sim.playerZ;
    this.bridgeGroup.position.z = baseZ;
    this.roadTex.offset.y = -(baseZ * 0.1) % 1;

    const archSpan = this.archCount * this.archZSpacing;
    for (let i = 0; i < this.arches.length; i++) {
      let az = i * this.archZSpacing - (baseZ % this.archZSpacing);
      while (az < -16) az += archSpan;
      this.arches[i].position.z = baseZ + az;
    }

    // Update Camera with dynamic framing & screen shake
    const isPortrait = this.camera.aspect < 0.78;
    const camHeight = isPortrait ? 10.6 : 8.6;
    const camBack = isPortrait ? 13.6 : 11.4;
    const shakeAmt = sim.screenShake * 0.42;
    const sx = (Math.random() - 0.5) * shakeAmt;
    const sy = (Math.random() - 0.5) * shakeAmt;

    this.camera.position.set(sim.playerX * 0.34 + sx, camHeight + sy, baseZ - camBack);
    const lookAhead = sim.boss.engaged ? 19 : 14;
    this.camera.lookAt(sim.playerX * 0.22, sim.boss.engaged ? 2.4 : 1.5, baseZ + lookAhead);

    // Update squad dynamic point light
    this.squadLight.position.set(sim.playerX, 2.3, baseZ + 0.5);
    if (sim.collapseFlash > 0.2) {
      this.squadLight.color.setHex(0xffffff);
      this.squadLight.intensity = 7.5;
    } else if (sim.holdingSpread) {
      this.squadLight.color.setHex(0xff4df0);
      this.squadLight.intensity = 4.2 + sim.magnetCharge * 3.0;
    } else {
      this.squadLight.color.setHex(0x00f6ff);
      this.squadLight.intensity = 3.2;
    }

    // Update Instanced Squad Drones
    this.renderSquad(sim);

    // Update Gates
    for (const gate of sim.gates) {
      const bundle = this.gateBundles.get(gate.id);
      if (!bundle) continue;
      if (gate.triggered) {
        bundle.panel.visible = false;
        bundle.frame.visible = gate.shatterTimer > 0;
        if (gate.shatterTimer > 0) {
          bundle.frame.scale.setScalar(0.8 + gate.shatterTimer * 0.4);
        }
      } else {
        bundle.panel.visible = true;
        bundle.frame.visible = true;
        bundle.frame.scale.setScalar(1);
        // Gentle vertical hover shimmer
        bundle.panel.position.y = 1.72 + Math.sin(sim.elapsed * 4.5 + gate.z) * 0.06;
      }
    }

    // Update Obstacles
    for (const obs of sim.obstacles) {
      const bundle = this.obstacleBundles.get(obs.id);
      if (!bundle) continue;
      bundle.group.visible = !obs.destroyed;
      if (obs.destroyed) continue;
      this.updateObstacleLabel(obs, bundle);
      if (bundle.shieldMesh) {
        bundle.shieldMesh.visible = obs.shield > 0;
        if (obs.shield > 0) {
          bundle.shieldMesh.rotation.y = obs.kind === 'eliteSquad' ? sim.elapsed * 1.4 : 0;
        }
      }
      if (obs.kind === 'eliteSquad') {
        bundle.bodyMeshes.forEach((m, idx) => {
          m.rotation.y = sim.elapsed * 2.4 + idx;
          m.position.y = (idx === 1 ? 1.55 : 1.25) + Math.sin(sim.elapsed * 5 + idx) * 0.14;
        });
      }
      const flashScale = 1 + obs.hitFlash * 0.08;
      bundle.group.scale.set(flashScale, flashScale, flashScale);
    }

    // Update Boss 3D Mecha
    this.renderBoss(sim);

    // Update Bullets, Enemy Shots, Beams & Particles
    this.renderBullets(sim);
    this.renderEnemyShots(sim);
    this.renderBeams(sim);
    this.renderParticles(dt);

    this.renderer.render(this.scene, this.camera);
  }

  private renderSquad(sim: MagnetRushSim): void {
    const visibleCount = Math.max(0, Math.min(MAX_DRONES, sim.squadCount));
    const halfW = sim.getFormationHalfWidth();
    const spread = sim.spreadFactor;

    for (let i = 0; i < MAX_DRONES; i++) {
      if (i >= visibleCount || sim.mode === 'defeat') {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.droneBodyMesh.setMatrixAt(i, this.dummy.matrix);
        this.droneCoreMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      // Golden-angle compact cluster coordinates
      const angle = i * 2.39996;
      const rad = Math.sqrt(i + 0.5) * 0.25;
      const coreX = Math.cos(angle) * Math.min(rad, 1.05);
      const coreZ = Math.sin(angle) * Math.min(rad * 1.15, 1.55);

      // Wide crescent arc coordinates (when holding Spread!)
      const rows = Math.max(1, Math.min(4, Math.ceil(visibleCount / 22)));
      const row = i % rows;
      const colIndex = Math.floor(i / rows);
      const colsInRow = Math.max(1, Math.ceil(visibleCount / rows));
      const t = colsInRow === 1 ? 0 : (colIndex / (colsInRow - 1)) * 2 - 1;
      const spreadX = t * halfW;
      const spreadZ = -Math.abs(t) * 1.15 - row * 0.58 + 0.45;

      const x = sim.playerX + coreX * (1 - spread) + spreadX * spread;
      const z = sim.playerZ + coreZ * (1 - spread) + spreadZ * spread;
      const y = 0.72 + Math.sin(sim.elapsed * 8.5 + i * 0.7) * 0.11 + sim.collapseFlash * 0.22;

      this.dummy.position.set(x, y, z);
      const tiltZ = -(sim.targetX - sim.playerX) * 0.14;
      this.dummy.rotation.set(0.18, sim.elapsed * 1.6 + i * 0.3, tiltZ);
      const scl = visibleCount > 90 ? 0.78 : 0.94;
      this.dummy.scale.setScalar(scl);
      this.dummy.updateMatrix();
      this.droneBodyMesh.setMatrixAt(i, this.dummy.matrix);

      this.dummy.position.set(x, y - 0.12, z);
      this.dummy.rotation.set(0, 0, tiltZ);
      this.dummy.scale.setScalar(scl * (1 + sim.collapseFlash * 0.35));
      this.dummy.updateMatrix();
      this.droneCoreMesh.setMatrixAt(i, this.dummy.matrix);

      // Dynamic color tint based on magnet charge & rapid boost
      if (sim.collapseFlash > 0.25) {
        this.tmpColor.setHex(0xffffff);
      } else if (sim.holdingSpread) {
        this.tmpColor.setHex(0x00f6ff).lerp(new THREE.Color(0xff4df0), 0.35 + sim.magnetCharge * 0.65);
      } else if (sim.rapidLevel > 0) {
        this.tmpColor.setHex(0x4df5ff).lerp(new THREE.Color(0xffd54f), 0.45);
      } else {
        this.tmpColor.setHex(0x28d7ff);
      }
      this.droneBodyMesh.setColorAt(i, this.tmpColor);
      this.droneCoreMesh.setColorAt(i, this.tmpColor);
    }

    this.droneBodyMesh.instanceMatrix.needsUpdate = true;
    this.droneCoreMesh.instanceMatrix.needsUpdate = true;
    if (this.droneBodyMesh.instanceColor) this.droneBodyMesh.instanceColor.needsUpdate = true;
    if (this.droneCoreMesh.instanceColor) this.droneCoreMesh.instanceColor.needsUpdate = true;

    // Update Core Ring & Spread Arc visual
    this.coreRingMesh.visible = sim.mode !== 'defeat' && visibleCount > 0;
    this.coreRingMesh.position.set(sim.playerX, 0.08, sim.playerZ);
    const ringScale = 1 + spread * 1.65 + sim.collapseFlash * 0.8;
    this.coreRingMesh.scale.set(ringScale, ringScale * (1 - spread * 0.55), 1);
    const ringMat = this.coreRingMesh.material as THREE.MeshBasicMaterial;
    ringMat.color.setHex(sim.holdingSpread ? 0xff4df0 : 0x00f6ff);
    ringMat.opacity = 0.45 + sim.magnetCharge * 0.45 + sim.collapseFlash * 0.3;

    // Electric magnetic arc connecting left & right wingtips in Spread mode
    this.spreadArcLine.visible = spread > 0.14 && sim.mode !== 'defeat';
    if (this.spreadArcLine.visible) {
      const posAttr = this.spreadArcGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < 25; i++) {
        const t = (i / 24) * 2 - 1;
        const ax = sim.playerX + t * halfW;
        const az = sim.playerZ - Math.abs(t) * 1.15 + 0.45;
        const jitter = Math.sin(sim.elapsed * 42 + i * 2.1) * 0.16 * sim.magnetCharge;
        posAttr.setXYZ(i, ax, 0.78 + jitter, az);
      }
      posAttr.needsUpdate = true;
    }

    // Floating Squad Count Sprite
    this.squadBadgeSprite.visible = sim.mode === 'playing' && visibleCount > 0;
    if (this.squadBadgeSprite.visible) {
      this.updateSquadBadge(sim);
      this.squadBadgeSprite.position.set(sim.playerX, 2.55, sim.playerZ);
    }
  }

  private renderBoss(sim: MagnetRushSim): void {
    const boss = sim.boss;
    this.bossGroup.visible = !boss.defeated;
    if (boss.defeated) return;

    const stomp = boss.engaged ? Math.abs(Math.sin(sim.elapsed * 5.2)) * 0.35 : 0;
    this.bossGroup.position.set(0, stomp, boss.currentZ);
    // Recoil tilt when staggered by Railgun Beam!
    this.bossGroup.rotation.x = boss.staggerTimer > 0 ? -0.18 * Math.min(1, boss.staggerTimer * 2) : 0;
    this.bossCoreMesh.rotation.y = sim.elapsed * 2.5;
    this.bossCoreMesh.rotation.x = sim.elapsed * 1.8;
    this.bossLeftArm.rotation.x = Math.sin(sim.elapsed * 4) * 0.1;
    this.bossRightArm.rotation.x = -Math.sin(sim.elapsed * 4) * 0.1;

    this.bossLight.position.set(0, 5.5, boss.currentZ - 3);

    // Hit flash white emissive
    const flash = boss.hitFlash;
    if (this.bossBodyMats.length >= 2) {
      this.bossBodyMats[0].emissive.setRGB(flash * 0.9, flash * 0.9, flash * 0.95);
      this.bossBodyMats[0].emissiveIntensity = flash > 0.05 ? 2.4 : 0;
    }

    // Energy shield dome
    this.bossShieldMesh.visible = boss.shield > 0;
    if (boss.shield > 0) {
      this.bossShieldMesh.rotation.y = sim.elapsed * 0.75;
      this.bossShieldMesh.rotation.z = Math.sin(sim.elapsed * 0.9) * 0.12;
      this.bossShieldMat.opacity = 0.24 + boss.shieldFlash * 0.42;
      this.bossShieldMat.emissiveIntensity = 0.75 + boss.shieldFlash * 2.6;
      const s = 1 + boss.shieldFlash * 0.06;
      this.bossShieldMesh.scale.setScalar(s);
    }
  }

  private renderBullets(sim: MagnetRushSim): void {
    const count = Math.min(MAX_BULLETS, sim.bullets.length);
    for (let i = 0; i < MAX_BULLETS; i++) {
      if (i >= count) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.bulletMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      const b = sim.bullets[i];
      this.dummy.position.set(b.x, b.y, b.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.bulletMesh.setMatrixAt(i, this.dummy.matrix);
      this.tmpColor.setHex(b.color);
      this.bulletMesh.setColorAt(i, this.tmpColor);
    }
    this.bulletMesh.instanceMatrix.needsUpdate = true;
    if (this.bulletMesh.instanceColor) this.bulletMesh.instanceColor.needsUpdate = true;
  }

  private renderEnemyShots(sim: MagnetRushSim): void {
    const count = Math.min(MAX_ENEMY_SHOTS, sim.enemyShots.length);
    for (let i = 0; i < MAX_ENEMY_SHOTS; i++) {
      if (i >= count) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.enemyShotMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      const s = sim.enemyShots[i];
      this.dummy.position.set(s.x, s.y, s.z);
      this.dummy.rotation.set(sim.elapsed * 6, sim.elapsed * 4, 0);
      this.dummy.scale.setScalar(1.1);
      this.dummy.updateMatrix();
      this.enemyShotMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.enemyShotMesh.instanceMatrix.needsUpdate = true;
  }

  private renderBeams(sim: MagnetRushSim): void {
    if (sim.beams.length === 0) {
      this.beamGroup.visible = false;
      return;
    }
    const latest = sim.beams[sim.beams.length - 1];
    const ratio = latest.timer / Math.max(0.01, latest.maxTimer);
    const len = Math.max(4, latest.zEnd - latest.zStart);
    this.beamGroup.visible = true;
    this.beamGroup.position.set(latest.x, 1.35, latest.zStart + len * 0.5);

    const widthScale = (0.7 + latest.power * 0.75) * (0.4 + ratio * 0.85);
    this.beamInner.scale.set(widthScale, widthScale, len);
    this.beamOuter.scale.set(widthScale * 1.15, widthScale * 1.15, len);
    (this.beamInner.material as THREE.MeshBasicMaterial).opacity = Math.min(1, ratio * 1.35);
    (this.beamOuter.material as THREE.MeshBasicMaterial).opacity = ratio * 0.65;

    this.beamRingGroup.position.z = -len * 0.5 + (1 - ratio) * 14;
    this.beamRingGroup.rotation.z = sim.elapsed * 16;
    this.beamRingGroup.scale.setScalar(0.75 + (1 - ratio) * 0.85);
  }

  private renderParticles(dt: number): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.alive) {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        p.alive = false;
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      p.vy -= 18 * dt;
      p.x += p.vx * dt;
      p.y = Math.max(0.15, p.y + p.vy * dt);
      p.z += p.vz * dt;
      p.rotX += dt * 7;
      p.rotY += dt * 9;

      const lifeRatio = p.life / p.maxLife;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.rotX, p.rotY, 0);
      this.dummy.scale.setScalar(p.scale * lifeRatio);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.dummy.matrix);
      this.particleMesh.setColorAt(i, p.color);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
  }

  public dispose(): void {
    this.renderer.dispose();
  }
}
