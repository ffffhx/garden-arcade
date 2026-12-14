// Fast fixed-cell 2D Spatial Hash Grid with bucket reuse (zero DOM dependencies).
// Designed for 300+ active balls @ 60fps with minimal GC pressure.

export class SpatialHashGrid {
  public readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly cells = new Map<number, number[]>();
  private readonly activeBuckets: number[][] = [];

  constructor(cellSize = 48) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
  }

  /** Integer cell key supporting cell coordinates in [-64, 4031] without collisions. */
  private key(cx: number, cy: number): number {
    return ((cx + 64) & 0xfff) | (((cy + 64) & 0xfff) << 12);
  }

  /** Clears all active buckets in-place, preserving allocated arrays for reuse. */
  clear(): void {
    const active = this.activeBuckets;
    for (let i = 0; i < active.length; i++) {
      active[i].length = 0;
    }
    active.length = 0;
  }

  /** Inserts an entity ID into all grid cells overlapped by its AABB. */
  insertAABB(id: number, minX: number, minY: number, maxX: number, maxY: number): void {
    const inv = this.invCellSize;
    const minCx = Math.floor(minX * inv);
    const maxCx = Math.floor(maxX * inv);
    const minCy = Math.floor(minY * inv);
    const maxCy = Math.floor(maxY * inv);

    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const k = this.key(cx, cy);
        let bucket = this.cells.get(k);
        if (bucket === undefined) {
          bucket = [];
          this.cells.set(k, bucket);
        }
        if (bucket.length === 0) {
          this.activeBuckets.push(bucket);
        }
        bucket.push(id);
      }
    }
  }

  /**
   * Collects unique entity IDs whose AABBs overlap cells intersecting the query AABB.
   * Reuses the caller-provided Set to avoid per-ball allocations.
   */
  queryAABB(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    outSet: Set<number>,
    clearOut = true
  ): Set<number> {
    if (clearOut) {
      outSet.clear();
    }
    const inv = this.invCellSize;
    const minCx = Math.floor(minX * inv);
    const maxCx = Math.floor(maxX * inv);
    const minCy = Math.floor(minY * inv);
    const maxCy = Math.floor(maxY * inv);

    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.cells.get(this.key(cx, cy));
        if (bucket !== undefined && bucket.length > 0) {
          for (let i = 0; i < bucket.length; i++) {
            outSet.add(bucket[i]);
          }
        }
      }
    }
    return outSet;
  }
}
