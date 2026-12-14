import type { PlateShape, PlateSpec, Vec2 } from '../types';

export interface CompoundRectSpec {
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Computes area-centroid offset for the two non-overlapping rectangles
 * forming an L-shape so visual polygon and Matter.js compound body share (0, 0).
 */
function getLShapeLayout(width: number, height: number): {
  tw: number;
  th: number;
  cx: number;
  cy: number;
} {
  const tw = width * 0.46;
  const th = height * 0.46;
  const hw = width / 2;
  const hh = height / 2;

  // Rect 1: vertical left bar [-hw, -hw + tw] x [-hh, hh]
  const a1 = tw * height;
  const c1x = -hw + tw / 2;
  const c1y = 0;

  // Rect 2: horizontal bottom extension [-hw + tw, hw] x [hh - th, hh]
  const w2 = width - tw;
  const a2 = w2 * th;
  const c2x = -hw + tw + w2 / 2;
  const c2y = hh - th / 2;

  const total = a1 + a2;
  const cx = (a1 * c1x + a2 * c2x) / total;
  const cy = (a1 * c1y + a2 * c2y) / total;
  return { tw, th, cx, cy };
}

/**
 * Generates clean, clockwise polygon vertices centered at (0, 0) for each PlateShape.
 * All shapes are designed with crisp chamfered corners for realistic acrylic/steel plates.
 */
export function generatePlateVertices(shape: PlateShape, width: number, height: number): Vec2[] {
  const hw = width / 2;
  const hh = height / 2;

  switch (shape) {
    case 'rect': {
      const c = clamp(Math.min(width, height) * 0.14, 6, 16);
      return [
        { x: -hw + c, y: -hh },
        { x: hw - c, y: -hh },
        { x: hw, y: -hh + c },
        { x: hw, y: hh - c },
        { x: hw - c, y: hh },
        { x: -hw + c, y: hh },
        { x: -hw, y: hh - c },
        { x: -hw, y: -hh + c },
      ];
    }

    case 'bar': {
      const c = clamp(Math.min(width, height) * 0.3, 6, 16);
      return [
        { x: -hw + c, y: -hh },
        { x: hw - c, y: -hh },
        { x: hw, y: -hh + c },
        { x: hw, y: hh - c },
        { x: hw - c, y: hh },
        { x: -hw + c, y: hh },
        { x: -hw, y: hh - c },
        { x: -hw, y: -hh + c },
      ];
    }

    case 'hex': {
      const sx = hw * 0.56;
      return [
        { x: -sx, y: -hh },
        { x: sx, y: -hh },
        { x: hw, y: 0 },
        { x: sx, y: hh },
        { x: -sx, y: hh },
        { x: -hw, y: 0 },
      ];
    }

    case 'shield': {
      const c = clamp(width * 0.14, 8, 18);
      const shoulderY = hh * 0.24;
      const tipHalf = clamp(width * 0.1, 6, 14);
      return [
        { x: -hw + c, y: -hh },
        { x: hw - c, y: -hh },
        { x: hw, y: -hh + c },
        { x: hw, y: shoulderY },
        { x: tipHalf, y: hh },
        { x: -tipHalf, y: hh },
        { x: -hw, y: shoulderY },
        { x: -hw, y: -hh + c },
      ];
    }

    case 'lshape': {
      const { tw, th, cx, cy } = getLShapeLayout(width, height);
      const c = clamp(Math.min(tw, th) * 0.16, 5, 11);
      const raw: Vec2[] = [
        { x: -hw + c, y: -hh },
        { x: -hw + tw - c, y: -hh },
        { x: -hw + tw, y: -hh + c },
        { x: -hw + tw, y: hh - th },
        { x: hw - c, y: hh - th },
        { x: hw, y: hh - th + c },
        { x: hw, y: hh - c },
        { x: hw - c, y: hh },
        { x: -hw + c, y: hh },
        { x: -hw, y: hh - c },
        { x: -hw, y: -hh + c },
      ];
      return raw.map((v) => ({ x: v.x - cx, y: v.y - cy }));
    }

    case 'cross': {
      const aw = width * 0.44;
      const ah = height * 0.44;
      const haw = aw / 2;
      const hah = ah / 2;
      return [
        { x: -haw, y: -hh },
        { x: haw, y: -hh },
        { x: haw, y: -hah },
        { x: hw, y: -hah },
        { x: hw, y: hah },
        { x: haw, y: hah },
        { x: haw, y: hh },
        { x: -haw, y: hh },
        { x: -haw, y: hah },
        { x: -hw, y: hah },
        { x: -hw, y: -hah },
        { x: -haw, y: -hah },
      ];
    }
  }
}

/**
 * Returns non-overlapping compound rectangle specs for concave shapes ('lshape', 'cross')
 * so Matter.js creates exact rigid bodies without requiring poly-decomp.
 */
export function getCompoundRects(
  shape: PlateShape,
  width: number,
  height: number
): CompoundRectSpec[] | null {
  if (shape === 'lshape') {
    const { tw, th, cx, cy } = getLShapeLayout(width, height);
    const hw = width / 2;
    const hh = height / 2;
    const w2 = width - tw;
    return [
      {
        offsetX: -hw + tw / 2 - cx,
        offsetY: 0 - cy,
        width: tw,
        height,
      },
      {
        offsetX: -hw + tw + w2 / 2 - cx,
        offsetY: hh - th / 2 - cy,
        width: w2,
        height: th,
      },
    ];
  }
  if (shape === 'cross') {
    const aw = width * 0.44;
    const ah = height * 0.44;
    const wingW = (width - aw) / 2;
    return [
      { offsetX: 0, offsetY: 0, width: aw, height },
      { offsetX: -(aw / 2 + wingW / 2), offsetY: 0, width: wingW, height: ah },
      { offsetX: aw / 2 + wingW / 2, offsetY: 0, width: wingW, height: ah },
    ];
  }
  return null;
}

export function transformVertices(local: Vec2[], x: number, y: number, angle: number): Vec2[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const out: Vec2[] = new Array(local.length);
  for (let i = 0; i < local.length; i++) {
    const vx = local[i].x;
    const vy = local[i].y;
    out[i] = {
      x: x + vx * cos - vy * sin,
      y: y + vx * sin + vy * cos,
    };
  }
  return out;
}

export function worldToLocal(pt: Vec2, x: number, y: number, angle: number): Vec2 {
  const dx = pt.x - x;
  const dy = pt.y - y;
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  return {
    x: dx * cos - dy * sin,
    y: dx * sin + dy * cos,
  };
}

export function getPlateLocalVertices(plate: PlateSpec): Vec2[] {
  return plate.vertices && plate.vertices.length >= 3
    ? plate.vertices.map((v) => ({ x: v.x, y: v.y }))
    : generatePlateVertices(plate.shape, plate.width, plate.height);
}

export function getPlateWorldVertices(plate: PlateSpec): Vec2[] {
  return transformVertices(getPlateLocalVertices(plate), plate.x, plate.y, plate.angle ?? 0);
}

export function getPolygonBounds(poly: Vec2[]): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, maxX, minY, maxY };
}

/**
 * Ray-casting point-in-polygon test. Works accurately for both convex and concave polygons.
 */
export function pointInPolygon(pt: Vec2, poly: Vec2[]): boolean {
  const n = poly.length;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;

    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distancePointToSegmentSq(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-12) {
    const dx = p.x - a.x;
    const dy = p.y - a.y;
    return dx * dx + dy * dy;
  }
  const t = clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq, 0, 1);
  const cx = a.x + t * abx;
  const cy = a.y + t * aby;
  const dx = p.x - cx;
  const dy = p.y - cy;
  return dx * dx + dy * dy;
}

/**
 * Tests whether a circle (cx, cy, r) intersects or lies inside a polygon (convex or concave).
 */
export function circleIntersectsPolygon(cx: number, cy: number, r: number, poly: Vec2[]): boolean {
  const n = poly.length;
  if (n < 3) return false;

  // Quick AABB rejection
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (cx + r < minX || cx - r > maxX || cy + r < minY || cy - r > maxY) {
    return false;
  }

  const center = { x: cx, y: cy };
  if (pointInPolygon(center, poly)) return true;

  const rSq = r * r;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    if (distancePointToSegmentSq(center, poly[j], poly[i]) <= rSq) {
      return true;
    }
  }
  return false;
}

function cross2d(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: Vec2, b: Vec2, p: Vec2): boolean {
  return (
    p.x <= Math.max(a.x, b.x) + 1e-6 &&
    p.x >= Math.min(a.x, b.x) - 1e-6 &&
    p.y <= Math.max(a.y, b.y) + 1e-6 &&
    p.y >= Math.min(a.y, b.y) - 1e-6
  );
}

export function segmentsIntersect(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): boolean {
  const d1 = cross2d(a1, a2, b1);
  const d2 = cross2d(a1, a2, b2);
  const d3 = cross2d(b1, b2, a1);
  const d4 = cross2d(b1, b2, a2);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  if (Math.abs(d1) < 1e-6 && onSegment(a1, a2, b1)) return true;
  if (Math.abs(d2) < 1e-6 && onSegment(a1, a2, b2)) return true;
  if (Math.abs(d3) < 1e-6 && onSegment(b1, b2, a1)) return true;
  if (Math.abs(d4) < 1e-6 && onSegment(b1, b2, a2)) return true;
  return false;
}

/**
 * Tests whether two simple polygons (convex or concave) overlap.
 */
export function polygonsOverlap(polyA: Vec2[], polyB: Vec2[]): boolean {
  if (polyA.length < 3 || polyB.length < 3) return false;
  const bA = getPolygonBounds(polyA);
  const bB = getPolygonBounds(polyB);
  if (bA.maxX < bB.minX || bB.maxX < bA.minX || bA.maxY < bB.minY || bB.maxY < bA.minY) {
    return false;
  }

  for (let i = 0; i < polyA.length; i++) {
    if (pointInPolygon(polyA[i], polyB)) return true;
  }
  for (let i = 0; i < polyB.length; i++) {
    if (pointInPolygon(polyB[i], polyA)) return true;
  }
  for (let i = 0, pi = polyA.length - 1; i < polyA.length; pi = i++) {
    for (let j = 0, pj = polyB.length - 1; j < polyB.length; pj = j++) {
      if (segmentsIntersect(polyA[pi], polyA[i], polyB[pj], polyB[j])) {
        return true;
      }
    }
  }
  return false;
}
