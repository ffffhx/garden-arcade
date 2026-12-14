import Matter from 'matter-js';
import {
  circleIntersectsPolygon,
  getCompoundRects,
  getPlateLocalVertices,
  transformVertices,
  worldToLocal,
} from '../levels/shapes';
import {
  computeSinglePinSwingTransform,
  normalizeAngle,
  OCCLUSION_MARGIN,
} from './puzzleCore';
import {
  CANVAS_HEIGHT,
  type PlateSpec,
  type RuntimePlate,
  type RuntimeScrew,
  type Vec2,
} from '../types';

export interface PhysicsPlateSnapshot {
  id: string;
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  angularVelocity: number;
  screwIds: string[];
  status: RuntimePlate['status'];
  fallAge: number;
  pivotScrewId: string | null;
  targetSwingAngle: number | null;
}

interface PlateEntry {
  spec: PlateSpec;
  body: Matter.Body;
  runtime: RuntimePlate;
  constraints: Map<string, Matter.Constraint>;
}

const PLATE_COLLISION_FILTER: Matter.ICollisionFilter = {
  category: 0x0002,
  mask: 0x0000, // Plates pass smoothly through each other in 2.5D layered depth
  group: -1,
};

function polygonCentroid(verts: Vec2[]): Vec2 {
  let signedArea = 0;
  let cx = 0;
  let cy = 0;
  const n = verts.length;
  for (let i = 0; i < n; i++) {
    const p0 = verts[i];
    const p1 = verts[(i + 1) % n];
    const a = p0.x * p1.y - p1.x * p0.y;
    signedArea += a;
    cx += (p0.x + p1.x) * a;
    cy += (p0.y + p1.y) * a;
  }
  if (Math.abs(signedArea) < 1e-6) {
    let sx = 0;
    let sy = 0;
    for (const v of verts) {
      sx += v.x;
      sy += v.y;
    }
    return { x: sx / Math.max(1, n), y: sy / Math.max(1, n) };
  }
  signedArea *= 0.5;
  return { x: cx / (6 * signedArea), y: cy / (6 * signedArea) };
}

export class PhysicsWorld {
  private engine: Matter.Engine;
  private entries = new Map<string, PlateEntry>();
  private orderedIds: string[] = [];

  constructor() {
    this.engine = Matter.Engine.create({
      gravity: { x: 0, y: 1.95, scale: 0.001 },
      positionIterations: 8,
      velocityIterations: 6,
    });
  }

  public init(plateSpecs: PlateSpec[], screws: RuntimeScrew[]): RuntimePlate[] {
    Matter.Composite.clear(this.engine.world, false);
    this.entries.clear();
    this.orderedIds = [];

    const sortedSpecs = [...plateSpecs].sort((a, b) => a.zLayer - b.zLayer);

    for (const spec of sortedSpecs) {
      const rawLocal = getPlateLocalVertices(spec);
      const initialAngle = spec.angle ?? 0;
      const density = spec.material === 'steel' ? 0.0052 : 0.0024;
      const frictionAir = spec.material === 'steel' ? 0.025 : 0.032;

      let body: Matter.Body;
      let centeredLocal: Vec2[];
      let bodyWorldX = spec.x;
      let bodyWorldY = spec.y;

      const compoundRects =
        !spec.vertices || spec.vertices.length < 3
          ? getCompoundRects(spec.shape, spec.width, spec.height)
          : null;

      if (compoundRects && compoundRects.length > 0) {
        const parts = compoundRects.map((r) =>
          Matter.Bodies.rectangle(r.offsetX, r.offsetY, r.width, r.height, {
            density,
            frictionAir,
            collisionFilter: { ...PLATE_COLLISION_FILTER },
          })
        );
        body = Matter.Body.create({
          parts,
          density,
          frictionAir,
          collisionFilter: { ...PLATE_COLLISION_FILTER },
        });
        centeredLocal = rawLocal;
        Matter.Body.setPosition(body, { x: bodyWorldX, y: bodyWorldY });
        Matter.Body.setAngle(body, initialAngle);
      } else {
        const centroid = polygonCentroid(rawLocal);
        centeredLocal = rawLocal.map((v) => ({ x: v.x - centroid.x, y: v.y - centroid.y }));
        const cos = Math.cos(initialAngle);
        const sin = Math.sin(initialAngle);
        bodyWorldX = spec.x + centroid.x * cos - centroid.y * sin;
        bodyWorldY = spec.y + centroid.x * sin + centroid.y * cos;

        try {
          const created = Matter.Bodies.fromVertices(
            bodyWorldX,
            bodyWorldY,
            [centeredLocal],
            {
              density,
              frictionAir,
              collisionFilter: { ...PLATE_COLLISION_FILTER },
            },
            false
          );
          body =
            created ||
            Matter.Bodies.rectangle(bodyWorldX, bodyWorldY, spec.width, spec.height, {
              density,
              frictionAir,
              collisionFilter: { ...PLATE_COLLISION_FILTER },
            });
        } catch {
          body = Matter.Bodies.rectangle(bodyWorldX, bodyWorldY, spec.width, spec.height, {
            density,
            frictionAir,
            collisionFilter: { ...PLATE_COLLISION_FILTER },
          });
        }
        Matter.Body.setPosition(body, { x: bodyWorldX, y: bodyWorldY });
        Matter.Body.setAngle(body, initialAngle);
      }

      Matter.Composite.add(this.engine.world, body);

      const attachedScrews = screws.filter(
        (s) => s.status === 'board' && s.plateIds.includes(spec.id)
      );
      const constraints = new Map<string, Matter.Constraint>();
      const localHoles: Vec2[] = [];

      for (const s of attachedScrews) {
        const localHole = worldToLocal(
          { x: s.x, y: s.y },
          body.position.x,
          body.position.y,
          body.angle
        );
        localHoles.push(localHole);
        const constraint = Matter.Constraint.create({
          pointA: { x: s.x, y: s.y },
          bodyB: body,
          pointB: { x: s.x - body.position.x, y: s.y - body.position.y },
          stiffness: 0.96,
          damping: 0.18,
          length: 0,
        });
        constraints.set(s.id, constraint);
        Matter.Composite.add(this.engine.world, constraint);
      }

      const worldVertices = transformVertices(
        centeredLocal,
        body.position.x,
        body.position.y,
        body.angle
      );

      const runtime: RuntimePlate = {
        id: spec.id,
        tint: spec.tint,
        material: spec.material,
        shape: spec.shape,
        zLayer: spec.zLayer,
        width: spec.width,
        height: spec.height,
        localVertices: centeredLocal,
        localHoles,
        x: body.position.x,
        y: body.position.y,
        angle: body.angle,
        worldVertices,
        screwIds: attachedScrews.map((s) => s.id),
        status:
          attachedScrews.length >= 2
            ? 'pinned'
            : attachedScrews.length === 1
              ? 'swinging'
              : 'falling',
        fallAge: 0,
        impactFlash: 0,
        highlightFlash: 0,
        highlightShake: 0,
        pivotScrewId: attachedScrews.length === 1 ? attachedScrews[0].id : null,
        targetSwingAngle: null,
      };

      this.entries.set(spec.id, {
        spec,
        body,
        runtime,
        constraints,
      });
      this.orderedIds.push(spec.id);
    }

    this.computeOccludedScrews(screws, false);
    return this.getRuntimePlates();
  }

  public getRuntimePlates(): RuntimePlate[] {
    return this.orderedIds
      .map((id) => this.entries.get(id)?.runtime)
      .filter((p): p is RuntimePlate => p !== undefined);
  }

  public getPlate(id: string): RuntimePlate | undefined {
    return this.entries.get(id)?.runtime;
  }

  /**
   * Flashes and micro-shakes the upper blocking plates when a player taps an occluded screw.
   */
  public flashBlockingPlates(plateIds: string[]): void {
    for (const pid of plateIds) {
      const entry = this.entries.get(pid);
      if (!entry) continue;
      entry.runtime.highlightFlash = 1.0;
      entry.runtime.highlightShake = 0.36;
    }
  }

  /**
   * Releases a screw's pin constraints from all plates it held.
   * Triggers realistic gravity swing (1 screw left) or drop pop (0 screws left).
   */
  public releaseScrew(
    screwId: string,
    boardScrews: RuntimeScrew[]
  ): { swungPlates: RuntimePlate[]; droppedPlates: RuntimePlate[] } {
    const swungPlates: RuntimePlate[] = [];
    const droppedPlates: RuntimePlate[] = [];

    for (const entry of this.entries.values()) {
      const constraint = entry.constraints.get(screwId);
      if (!constraint) continue;

      Matter.Composite.remove(this.engine.world, constraint);
      entry.constraints.delete(screwId);
      entry.runtime.screwIds = entry.runtime.screwIds.filter((id) => id !== screwId);

      const remaining = entry.runtime.screwIds.length;
      if (remaining === 1) {
        const pivotId = entry.runtime.screwIds[0];
        const pivotScrew = boardScrews.find((s) => s.id === pivotId);
        entry.runtime.status = 'swinging';
        entry.runtime.pivotScrewId = pivotId;

        if (pivotScrew) {
          const swing = computeSinglePinSwingTransform(entry.spec, pivotScrew.x, pivotScrew.y);
          entry.runtime.targetSwingAngle = swing.swings ? swing.targetAngle : entry.spec.angle ?? 0;
          if (swing.swings) {
            // Crisp initial rotational kick toward deterministic gravity equilibrium
            const dir = Math.sign(swing.deltaAngle) || 1;
            Matter.Body.setAngularVelocity(entry.body, dir * 0.095);
          }
        }
        swungPlates.push(entry.runtime);
      } else if (remaining === 0) {
        entry.runtime.status = 'falling';
        entry.runtime.fallAge = 0;
        entry.runtime.pivotScrewId = null;
        entry.runtime.targetSwingAngle = null;
        entry.body.frictionAir = 0.01;

        const dir = entry.spec.zLayer % 2 === 0 ? 1 : -1;
        Matter.Body.setVelocity(entry.body, { x: dir * 0.9, y: -2.2 });
        Matter.Body.setAngularVelocity(entry.body, dir * 0.075);
        droppedPlates.push(entry.runtime);
      }
    }

    return { swungPlates, droppedPlates };
  }

  /**
   * Hammer powerup: knocks off a plate immediately, releasing all its pins.
   */
  public hammerKnockPlate(plateId: string): { plate: RuntimePlate; freedScrewIds: string[] } | null {
    const entry = this.entries.get(plateId);
    if (!entry || entry.runtime.status === 'gone' || entry.runtime.status === 'falling') {
      return null;
    }

    const freedScrewIds = [...entry.runtime.screwIds];
    for (const constraint of entry.constraints.values()) {
      Matter.Composite.remove(this.engine.world, constraint);
    }
    entry.constraints.clear();
    entry.runtime.screwIds = [];
    entry.runtime.status = 'falling';
    entry.runtime.fallAge = 0;
    entry.runtime.impactFlash = 1;
    entry.runtime.pivotScrewId = null;
    entry.runtime.targetSwingAngle = null;
    entry.body.frictionAir = 0.01;

    Matter.Body.setVelocity(entry.body, { x: 0.4, y: 3.0 });
    Matter.Body.setAngularVelocity(entry.body, 0.12);

    return { plate: entry.runtime, freedScrewIds };
  }

  /**
   * Steps Matter.js physics forward, guides swinging plates cleanly to their
   * deterministic gravity equilibrium, updates world vertices and dynamic occlusion,
   * and returns any screws newly unlocked from occlusion on this frame.
   */
  public step(dtSeconds: number, screws: RuntimeScrew[]): RuntimeScrew[] {
    const clampedDt = Math.min(Math.max(dtSeconds, 0.001), 0.033);

    // Apply smooth damped guidance on single-pin swinging plates so they swing vividly
    // and settle rapidly to the exact deterministic PuzzleCore equilibrium angle.
    for (const entry of this.entries.values()) {
      const rt = entry.runtime;
      if (rt.status === 'swinging' && rt.targetSwingAngle !== null) {
        const diff = normalizeAngle(rt.targetSwingAngle - entry.body.angle);
        // Gentle spring-damper torque in angular velocity space
        const nextAngVel = entry.body.angularVelocity * 0.88 + diff * 0.14;
        Matter.Body.setAngularVelocity(entry.body, nextAngVel);
      }
    }

    Matter.Engine.update(this.engine, clampedDt * 1000);

    for (const entry of this.entries.values()) {
      const rt = entry.runtime;
      if (rt.status === 'gone') continue;

      rt.x = entry.body.position.x;
      rt.y = entry.body.position.y;
      rt.angle = entry.body.angle;
      rt.worldVertices = transformVertices(rt.localVertices, rt.x, rt.y, rt.angle);

      if (rt.impactFlash > 0) {
        rt.impactFlash = Math.max(0, rt.impactFlash - clampedDt * 2.8);
      }
      if (rt.highlightFlash > 0) {
        rt.highlightFlash = Math.max(0, rt.highlightFlash - clampedDt * 2.4);
      }
      if (rt.highlightShake > 0) {
        rt.highlightShake = Math.max(0, rt.highlightShake - clampedDt);
      }

      if (rt.status === 'falling') {
        rt.fallAge += clampedDt;
        if (rt.y > CANVAS_HEIGHT + 170) {
          rt.status = 'gone';
          Matter.Composite.remove(this.engine.world, entry.body);
        }
      }
    }

    return this.computeOccludedScrews(screws, true);
  }

  /**
   * Computes real-time dynamic occlusion and exact blockingPlateIds for every screw on the board.
   * When `emitUnlocks` is true, returns screws that transitioned from occluded -> exposed.
   */
  public computeOccludedScrews(screws: RuntimeScrew[], emitUnlocks = true): RuntimeScrew[] {
    const newlyUnlocked: RuntimeScrew[] = [];

    for (const s of screws) {
      if (s.status !== 'board') {
        s.occluded = false;
        s.blockingPlateIds = [];
        continue;
      }
      const wasOccluded = s.occluded;
      const blockers: string[] = [];

      for (const entry of this.entries.values()) {
        const p = entry.runtime;
        if (p.status === 'gone' || p.status === 'falling') continue;
        if (p.zLayer <= s.layer) continue;
        if (s.plateIds.includes(p.id)) continue;
        if (circleIntersectsPolygon(s.x, s.y, OCCLUSION_MARGIN, p.worldVertices)) {
          blockers.push(p.id);
        }
      }

      s.blockingPlateIds = blockers;
      s.occluded = blockers.length > 0;

      if (emitUnlocks && wasOccluded && !s.occluded) {
        s.unlockFlash = 1.0;
        newlyUnlocked.push(s);
      }
    }

    // Recompute twin-wire locked state after occlusion update
    const boardByPair = new Map<string, RuntimeScrew[]>();
    for (const s of screws) {
      if (s.status === 'board' && s.pairId) {
        const arr = boardByPair.get(s.pairId) ?? [];
        arr.push(s);
        boardByPair.set(s.pairId, arr);
      } else {
        s.wireLocked = false;
      }
    }
    for (const pair of boardByPair.values()) {
      if (pair.length === 2) {
        const [a, b] = pair;
        a.wireLocked = b.occluded || b.isFrozen;
        b.wireLocked = a.occluded || a.isFrozen;
      } else if (pair.length === 1) {
        pair[0].wireLocked = false;
      }
    }

    return newlyUnlocked;
  }

  public captureSnapshot(): PhysicsPlateSnapshot[] {
    return this.orderedIds.map((id) => {
      const entry = this.entries.get(id)!;
      return {
        id,
        x: entry.body.position.x,
        y: entry.body.position.y,
        angle: entry.body.angle,
        vx: entry.body.velocity.x,
        vy: entry.body.velocity.y,
        angularVelocity: entry.body.angularVelocity,
        screwIds: [...entry.runtime.screwIds],
        status: entry.runtime.status,
        fallAge: entry.runtime.fallAge,
        pivotScrewId: entry.runtime.pivotScrewId,
        targetSwingAngle: entry.runtime.targetSwingAngle,
      };
    });
  }

  public restoreFromSnapshot(
    plateSpecs: PlateSpec[],
    snapshots: PhysicsPlateSnapshot[],
    screws: RuntimeScrew[]
  ): RuntimePlate[] {
    this.init(plateSpecs, screws);

    const snapMap = new Map<string, PhysicsPlateSnapshot>();
    for (const s of snapshots) snapMap.set(s.id, s);

    for (const entry of this.entries.values()) {
      const snap = snapMap.get(entry.runtime.id);
      if (!snap) continue;

      entry.runtime.status = snap.status;
      entry.runtime.fallAge = snap.fallAge;
      entry.runtime.screwIds = [...snap.screwIds];
      entry.runtime.pivotScrewId = snap.pivotScrewId;
      entry.runtime.targetSwingAngle = snap.targetSwingAngle;
      entry.runtime.highlightFlash = 0;
      entry.runtime.highlightShake = 0;

      if (snap.status === 'gone') {
        for (const c of entry.constraints.values()) {
          Matter.Composite.remove(this.engine.world, c);
        }
        entry.constraints.clear();
        Matter.Composite.remove(this.engine.world, entry.body);
        entry.runtime.x = snap.x;
        entry.runtime.y = snap.y;
        entry.runtime.angle = snap.angle;
        entry.runtime.worldVertices = transformVertices(
          entry.runtime.localVertices,
          snap.x,
          snap.y,
          snap.angle
        );
        continue;
      }

      const activeSet = new Set(snap.screwIds);
      for (const [sid, constraint] of [...entry.constraints.entries()]) {
        if (!activeSet.has(sid)) {
          Matter.Composite.remove(this.engine.world, constraint);
          entry.constraints.delete(sid);
        }
      }

      Matter.Body.setPosition(entry.body, { x: snap.x, y: snap.y });
      Matter.Body.setAngle(entry.body, snap.angle);
      Matter.Body.setVelocity(entry.body, { x: snap.vx, y: snap.vy });
      Matter.Body.setAngularVelocity(entry.body, snap.angularVelocity);

      entry.runtime.x = snap.x;
      entry.runtime.y = snap.y;
      entry.runtime.angle = snap.angle;
      entry.runtime.worldVertices = transformVertices(
        entry.runtime.localVertices,
        snap.x,
        snap.y,
        snap.angle
      );
    }

    this.computeOccludedScrews(screws, false);
    return this.getRuntimePlates();
  }
}
