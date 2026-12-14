import { ARENA_RECT, Ball, Shard, Vec2 } from './types';

export const EPS = 1e-6;

export function makeInitialPolygon(): Vec2[] {
  return [
    { x: ARENA_RECT.left, y: ARENA_RECT.top },
    { x: ARENA_RECT.right, y: ARENA_RECT.top },
    { x: ARENA_RECT.right, y: ARENA_RECT.bottom },
    { x: ARENA_RECT.left, y: ARENA_RECT.bottom },
  ];
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

export function signedArea(poly: Vec2[]): number {
  let sum = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    sum += p.x * q.y - q.x * p.y;
  }
  return sum * 0.5;
}

export function polygonArea(poly: Vec2[]): number {
  return Math.abs(signedArea(poly));
}

export function ensurePositiveWinding(poly: Vec2[]): Vec2[] {
  if (poly.length < 3) return poly;
  return signedArea(poly) < 0 ? [...poly].reverse() : poly;
}

export function polygonCentroid(poly: Vec2[]): Vec2 {
  const n = poly.length;
  if (n === 0) return { x: 0, y: 0 };
  let cx = 0;
  let cy = 0;
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    const c = p.x * q.y - q.x * p.y;
    area2 += c;
    cx += (p.x + q.x) * c;
    cy += (p.y + q.y) * c;
  }
  if (Math.abs(area2) < 1e-4) {
    let sx = 0;
    let sy = 0;
    for (const p of poly) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / n, y: sy / n };
  }
  return { x: cx / (3 * area2), y: cy / (3 * area2) };
}

export function polygonBounds(poly: Vec2[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Convex polygon point containment (poly must have positive signed area in screen space).
 * Margin > 0 shrinks containment inward; margin < 0 expands outward.
 */
export function pointInConvexPolygon(pt: Vec2, poly: Vec2[], margin = 0): boolean {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < EPS) continue;
    // Inward normal for positive-signed-area screen-space polygon is (-dy/len, dx/len)
    const inwardDist = ((pt.x - a.x) * -dy + (pt.y - a.y) * dx) / len;
    if (inwardDist < margin - 1e-4) {
      return false;
    }
  }
  return true;
}

export function closestPointOnSegment(p: Vec2, a: Vec2, b: Vec2): { pt: Vec2; dist: number; t: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > EPS) {
    t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const pt = { x: a.x + dx * t, y: a.y + dy * t };
  return { pt, dist: Math.hypot(p.x - pt.x, p.y - pt.y), t };
}

export function distPointToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  return closestPointOnSegment(p, a, b).dist;
}

export function closestPointOnPolygonBoundary(p: Vec2, poly: Vec2[]): { pt: Vec2; dist: number; edgeIndex: number } {
  let bestDist = Infinity;
  let bestPt: Vec2 = poly[0] ?? { x: 0, y: 0 };
  let bestEdge = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const res = closestPointOnSegment(p, poly[i], poly[(i + 1) % n]);
    if (res.dist < bestDist) {
      bestDist = res.dist;
      bestPt = res.pt;
      bestEdge = i;
    }
  }
  return { pt: bestPt, dist: bestDist, edgeIndex: bestEdge };
}

export interface LineIntersection {
  pt: Vec2;
  tLine: number; // parameter along line a + t*(b - a)
  edgeIndex: number;
}

/**
 * Intersect infinite line passing through (a -> b) with a convex polygon.
 * Returns 0 or 2 distinct intersection points sorted by tLine ascending.
 */
export function lineIntersectConvexPolygon(poly: Vec2[], a: Vec2, b: Vec2): LineIntersection[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.hypot(dx, dy) < EPS) return [];

  const hits: LineIntersection[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const denom = dx * ey - dy * ex;
    if (Math.abs(denom) < 1e-8) continue;

    const px = p.x - a.x;
    const py = p.y - a.y;
    const tLine = (px * ey - py * ex) / denom;
    const uEdge = (px * dy - py * dx) / denom;

    if (uEdge >= -1e-5 && uEdge <= 1 + 1e-5) {
      const pt = { x: a.x + dx * tLine, y: a.y + dy * tLine };
      if (!hits.some((h) => dist(h.pt, pt) < 0.75)) {
        hits.push({ pt, tLine, edgeIndex: i });
      }
    }
  }

  hits.sort((h1, h2) => h1.tLine - h2.tLine);
  if (hits.length > 2) {
    return [hits[0], hits[hits.length - 1]];
  }
  return hits;
}

function cleanPolygon(poly: Vec2[]): Vec2[] {
  if (poly.length < 3) return [];
  const out: Vec2[] = [];
  for (const p of poly) {
    if (out.length === 0 || dist(out[out.length - 1], p) > 0.6) {
      out.push(p);
    }
  }
  while (out.length >= 2 && dist(out[0], out[out.length - 1]) <= 0.6) {
    out.pop();
  }
  return out.length >= 3 ? ensurePositiveWinding(out) : [];
}

function clipHalfPlane(poly: Vec2[], a: Vec2, b: Vec2, keepSign: 1 | -1): Vec2[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const side = (p: Vec2) => ((p.x - a.x) * dy - (p.y - a.y) * dx) * keepSign;

  const out: Vec2[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const curr = poly[i];
    const next = poly[(i + 1) % n];
    const sCurr = side(curr);
    const sNext = side(next);
    const currIn = sCurr >= -1e-5;
    const nextIn = sNext >= -1e-5;

    if (currIn && nextIn) {
      out.push(next);
    } else if (currIn && !nextIn) {
      const t = sCurr / (sCurr - sNext);
      out.push({
        x: curr.x + (next.x - curr.x) * t,
        y: curr.y + (next.y - curr.y) * t,
      });
    } else if (!currIn && nextIn) {
      const t = sCurr / (sCurr - sNext);
      out.push({
        x: curr.x + (next.x - curr.x) * t,
        y: curr.y + (next.y - curr.y) * t,
      });
      out.push(next);
    }
  }
  return cleanPolygon(out);
}

export function splitConvexPolygon(poly: Vec2[], a: Vec2, b: Vec2): [Vec2[], Vec2[]] | null {
  if (dist(a, b) < 8) return null;
  const pos = clipHalfPlane(poly, a, b, 1);
  const neg = clipHalfPlane(poly, a, b, -1);
  if (pos.length < 3 || neg.length < 3) return null;
  if (polygonArea(pos) < 80 || polygonArea(neg) < 80) return null;
  return [pos, neg];
}

/**
 * Reflect and clamp a ball strictly inside a positive-winding convex polygon.
 * Returns true if any wall collision happened.
 */
export function resolveBallInConvexPolygon(ball: Ball, poly: Vec2[]): boolean {
  const n = poly.length;
  if (n < 3) return false;

  let collided = false;
  // Run up to 3 relaxation passes so acute corners never trap or leak a ball
  for (let pass = 0; pass < 3; pass++) {
    let anyPenetration = false;
    for (let i = 0; i < n; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % n];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < EPS) continue;

      const nx = -dy / len; // inward normal
      const ny = dx / len;
      const inwardDist = (ball.x - a.x) * nx + (ball.y - a.y) * ny;

      if (inwardDist < ball.radius) {
        anyPenetration = true;
        collided = true;
        const push = ball.radius - inwardDist + 0.15;
        ball.x += nx * push;
        ball.y += ny * push;

        const vn = ball.vx * nx + ball.vy * ny;
        if (vn < 0) {
          ball.vx -= 2 * vn * nx;
          ball.vy -= 2 * vn * ny;
        }
      }
    }
    if (!anyPenetration) break;
  }

  // Failsafe: if polygon shrank extremely small around the ball, pull gently toward centroid
  if (!pointInConvexPolygon({ x: ball.x, y: ball.y }, poly, 0)) {
    const c = polygonCentroid(poly);
    ball.x = c.x;
    ball.y = c.y;
  }

  return collided;
}

/**
 * Sample a safe point strictly inside a convex polygon with clearance from edges.
 */
export function randomPointInConvexPolygon(poly: Vec2[], margin: number): Vec2 | null {
  const { minX, minY, maxX, maxY } = polygonBounds(poly);
  const w = maxX - minX;
  const h = maxY - minY;
  if (w < margin * 2 || h < margin * 2) {
    const c = polygonCentroid(poly);
    return pointInConvexPolygon(c, poly, margin * 0.5) ? c : null;
  }

  for (let attempt = 0; attempt < 40; attempt++) {
    const pt = {
      x: minX + margin + Math.random() * Math.max(1, w - margin * 2),
      y: minY + margin + Math.random() * Math.max(1, h - margin * 2),
    };
    if (pointInConvexPolygon(pt, poly, margin)) {
      return pt;
    }
  }

  const c = polygonCentroid(poly);
  return pointInConvexPolygon(c, poly, margin * 0.4) ? c : null;
}

/**
 * Break a cut-off convex polygon into dynamic crystal fracture shards flying outward from the cut line.
 */
export function fracturePolygonToShards(
  droppedPoly: Vec2[],
  cutA: Vec2,
  cutB: Vec2,
  golden: boolean
): Shard[] {
  const centroid = polygonCentroid(droppedPoly);
  const area = polygonArea(droppedPoly);
  const shards: Shard[] = [];

  // Direction pointing away from cut line into dropped polygon
  const cdx = cutB.x - cutA.x;
  const cdy = cutB.y - cutA.y;
  const clen = Math.hypot(cdx, cdy) || 1;
  let outNx = -cdy / clen;
  let outNy = cdx / clen;
  const toCentroid = (centroid.x - cutA.x) * outNx + (centroid.y - cutA.y) * outNy;
  if (toCentroid < 0) {
    outNx = -outNx;
    outNy = -outNy;
  }

  // Create fan triangles/quads from an off-center fracture hub for crisp glass-like shattering
  const hub: Vec2 = {
    x: centroid.x + (Math.random() - 0.5) * 18,
    y: centroid.y + (Math.random() - 0.5) * 18,
  };

  // Subdivide long edges so big cuts burst into satisfying 10–18 shards
  const ring: Vec2[] = [];
  const targetStep = area > 45000 ? 68 : 54;
  for (let i = 0; i < droppedPoly.length; i++) {
    const a = droppedPoly[i];
    const b = droppedPoly[(i + 1) % droppedPoly.length];
    ring.push(a);
    const edgeLen = dist(a, b);
    const subdivs = Math.min(4, Math.floor(edgeLen / targetStep));
    for (let s = 1; s < subdivs; s++) {
      const t = s / subdivs;
      ring.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }

  const n = ring.length;
  const palette = golden
    ? ['rgba(255, 224, 114, 0.72)', 'rgba(255, 193, 66, 0.65)', 'rgba(255, 244, 186, 0.75)']
    : ['rgba(56, 232, 255, 0.55)', 'rgba(42, 168, 255, 0.52)', 'rgba(130, 246, 255, 0.48)'];

  for (let i = 0; i < n; i++) {
    const p1 = ring[i];
    const p2 = ring[(i + 1) % n];
    const tri = [hub, p1, p2];
    if (polygonArea(tri) < 25) continue;

    const tc = {
      x: (hub.x + p1.x + p2.x) / 3,
      y: (hub.y + p1.y + p2.y) / 3,
    };
    const localVerts = tri.map((v) => ({ x: v.x - tc.x, y: v.y - tc.y }));

    const rx = tc.x - centroid.x;
    const ry = tc.y - centroid.y;
    const rLen = Math.hypot(rx, ry) || 1;
    const speed = (golden ? 175 : 130) + Math.random() * 140;

    shards.push({
      vertices: localVerts,
      x: tc.x,
      y: tc.y,
      vx: (outNx * 0.65 + (rx / rLen) * 0.65) * speed + (Math.random() - 0.5) * 45,
      vy: (outNy * 0.65 + (ry / rLen) * 0.65) * speed - 35 + (Math.random() - 0.5) * 45,
      angle: 0,
      vAngle: (Math.random() - 0.5) * (golden ? 9.5 : 7.0),
      life: 0.78 + Math.random() * 0.34,
      maxLife: 1.05,
      golden,
      tint: palette[i % palette.length],
    });
  }

  return shards;
}
