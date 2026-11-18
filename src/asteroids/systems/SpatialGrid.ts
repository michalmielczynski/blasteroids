import type { Entity } from '../entities/Entity'
import * as THREE from 'three'

/**
 * Spatial Grid for efficient collision detection — zero-allocation version.
 *
 * The original implementation used Map<string, Set<Entity>> with "col,row"
 * string keys: every insert and query allocated new Sets, arrays and strings,
 * and clear() threw all of them away each frame (per-frame garbage → GC
 * pauses under load). This version keeps the same query semantics but stores
 * the grid as flat typed arrays with per-cell singly linked lists; all buffers
 * are allocated once (and grown rarely) and reused every frame. The grid is
 * rebuilt with clear()+insert() each frame — there is intentionally no
 * incremental remove(): a dead, subtly-broken implementation used to live
 * here and nothing ever called it.
 *
 * QUERY CONTRACT: getNearby()/getInRegion() return the grid's shared scratch
 * array (the same object on every call). The next query on this grid clears
 * and refills it, so a result is only valid until the next query:
 *
 *   for (const e of grid.getNearby(x)) { ... }      // safe: consumed at once
 *   const a = grid.getNearby(x)
 *   const b = grid.getNearby(y)                     // a === b, a is clobbered
 *
 * This cannot be detected at runtime without handing out a per-query object,
 * which is exactly the allocation this class exists to avoid. Callers that
 * need to retain a result must pass their own array to getNearbyInto() /
 * getInRegionInto(): same zero-allocation traversal, no sharing.
 */
export class SpatialGrid {
  private cellSize: number
  private worldWidth: number
  private worldHeight: number
  private wrapWidth: number | null
  private wrapHeight: number | null
  private cols: number
  private rows: number

  // Flat storage — allocated once, reused every frame (no per-frame garbage)
  private cellHead: Int32Array // index of first slot in the cell, -1 = empty
  private cellCount: Int32Array // number of slots per cell (getStats)
  private slotEntity: Entity[] = []
  private slotNext: Int32Array = new Int32Array(0)
  private slotCount = 0
  private capacity = 0

  // Reused across queries
  private readonly nearbyOut: Entity[] = []
  private readonly dedupe: Set<Entity> = new Set()
  private readonly tmpPos: THREE.Vector3 = new THREE.Vector3()

  constructor(worldWidth: number, worldHeight: number, cellSize: number = 5, wrapWidth?: number, wrapHeight?: number) {
    this.worldWidth = worldWidth
    this.worldHeight = worldHeight
    this.cellSize = cellSize
    this.wrapWidth = wrapWidth ?? null
    this.wrapHeight = wrapHeight ?? null

    this.cols = Math.ceil(worldWidth / cellSize)
    this.rows = Math.ceil(worldHeight / cellSize)
    this.cellHead = new Int32Array(this.cols * this.rows)
    this.cellCount = new Int32Array(this.cols * this.rows)
    // cellHead uses -1 as the end-of-list sentinel; a zero-filled buffer would
    // make slot 0 point at itself, so a grid used before clear() would corrupt
    // its lists and getNearby() could loop forever.
    this.cellHead.fill(-1)
    this.grow(128)
  }

  /** Double-capacity growth; happens only when the field outgrows the buffer. */
  private grow(minCap: number): void {
    const old = this.capacity
    this.capacity = Math.max(minCap, old > 0 ? old * 2 : minCap)
    const next = new Int32Array(this.capacity)
    for (let i = 0; i < old; i++) next[i] = this.slotNext[i]
    this.slotNext = next
    while (this.slotEntity.length < this.capacity) this.slotEntity.push(null as unknown as Entity)
  }

  /**
   * Clear all entities from the grid (called once per frame).
   */
  public clear(): void {
    this.cellHead.fill(-1)
    this.cellCount.fill(0)
    this.slotCount = 0
  }

  /**
   * Insert an entity into the grid.
   * Entities can occupy multiple cells if they're large; each (entity, cell)
   * pair becomes one slot linked into that cell's list.
   */
  public insert(entity: Entity): void {
    const pos = entity.getPositionOut(this.tmpPos) // no allocation (shared temp)
    const radius = entity.getRadius()

    const minX = pos.x - radius
    const maxX = pos.x + radius
    const minY = pos.y - radius
    const maxY = pos.y + radius

    const minCol = Math.min(this.cols - 1, Math.max(0, Math.floor((minX + this.worldWidth / 2) / this.cellSize)))
    const maxCol = Math.min(this.cols - 1, Math.max(0, Math.floor((maxX + this.worldWidth / 2) / this.cellSize)))
    const minRow = Math.min(this.rows - 1, Math.max(0, Math.floor((minY + this.worldHeight / 2) / this.cellSize)))
    const maxRow = Math.min(this.rows - 1, Math.max(0, Math.floor((maxY + this.worldHeight / 2) / this.cellSize)))

    for (let col = minCol; col <= maxCol; col++) {
      for (let row = minRow; row <= maxRow; row++) {
        if (this.slotCount >= this.capacity) this.grow(this.slotCount + 1)
        const slot = this.slotCount++
        const ci = col * this.rows + row
        this.slotEntity[slot] = entity
        this.slotNext[slot] = this.cellHead[ci]
        this.cellHead[ci] = slot
        this.cellCount[ci]++
      }
    }
  }

  /**
   * Get all entities near the given entity (its cells + 8 neighbours,
   * with torus wrap when wrap dimensions are configured).
   * Returns the SHARED scratch array — see the class-level query contract.
   * Typed `readonly` so mutating the scratch buffer is a compile error.
   */
  public getNearby(entity: Entity): readonly Entity[] {
    return this.getNearbyInto(entity, this.nearbyOut)
  }

  /**
   * Same query as getNearby(), but clears and fills `out` (caller-owned), so
   * the result survives further queries. No allocation either way.
   */
  public getNearbyInto(entity: Entity, out: Entity[]): Entity[] {
    out.length = 0
    const seen = this.dedupe
    seen.clear()

    const pos = entity.getPositionOut(this.tmpPos)
    const radius = entity.getRadius()

    // Union of the 3×3 neighbourhoods of every cell in the entity's AABB is
    // exactly that AABB expanded by one cell, so scan the expanded box once.
    // (The old loop re-walked up to 9 cells per source cell — a large asteroid
    // spanning 25 cells visited 225 cell lists, most of them duplicates.)
    const minCol = Math.min(this.cols - 1, Math.max(0, Math.floor((pos.x - radius + this.worldWidth / 2) / this.cellSize))) - 1
    const maxCol = Math.min(this.cols - 1, Math.max(0, Math.floor((pos.x + radius + this.worldWidth / 2) / this.cellSize))) + 1
    const minRow = Math.min(this.rows - 1, Math.max(0, Math.floor((pos.y - radius + this.worldHeight / 2) / this.cellSize))) - 1
    const maxRow = Math.min(this.rows - 1, Math.max(0, Math.floor((pos.y + radius + this.worldHeight / 2) / this.cellSize))) + 1

    const wrapC = this.wrapWidth !== null
    const wrapR = this.wrapHeight !== null

    for (let col = minCol; col <= maxCol; col++) {
      let nc = col
      if (nc < 0) { if (wrapC) nc = this.cols - 1; else continue }
      else if (nc >= this.cols) { if (wrapC) nc = 0; else continue }
      for (let row = minRow; row <= maxRow; row++) {
        let nr = row
        if (nr < 0) { if (wrapR) nr = this.rows - 1; else continue }
        else if (nr >= this.rows) { if (wrapR) nr = 0; else continue }

        let cur = this.cellHead[nc * this.rows + nr]
        while (cur !== -1) {
          // Slots [0, slotCount) are always populated: insert() assigns the
          // entity before publishing the slot and clear() drops the range.
          const e = this.slotEntity[cur]
          if (e !== entity && !seen.has(e)) {
            seen.add(e)
            out.push(e)
          }
          cur = this.slotNext[cur]
        }
      }
    }

    return out
  }

  /**
   * Get all entities in a specific region (axis-aligned box in world coords).
   * Returns the SHARED scratch array — see the class-level query contract.
   * Typed `readonly` so mutating the scratch buffer is a compile error.
   */
  public getInRegion(minX: number, minY: number, maxX: number, maxY: number): readonly Entity[] {
    return this.getInRegionInto(minX, minY, maxX, maxY, this.nearbyOut)
  }

  /**
   * Same query as getInRegion(), but clears and fills `out` (caller-owned).
   * No allocation either way.
   */
  public getInRegionInto(minX: number, minY: number, maxX: number, maxY: number, out: Entity[]): Entity[] {
    out.length = 0
    const seen = this.dedupe
    seen.clear()

    const minCol = Math.min(this.cols - 1, Math.max(0, Math.floor((minX + this.worldWidth / 2) / this.cellSize)))
    const maxCol = Math.min(this.cols - 1, Math.max(0, Math.floor((maxX + this.worldWidth / 2) / this.cellSize)))
    const minRow = Math.min(this.rows - 1, Math.max(0, Math.floor((minY + this.worldHeight / 2) / this.cellSize)))
    const maxRow = Math.min(this.rows - 1, Math.max(0, Math.floor((maxY + this.worldHeight / 2) / this.cellSize)))

    for (let col = minCol; col <= maxCol; col++) {
      for (let row = minRow; row <= maxRow; row++) {
        let cur = this.cellHead[col * this.rows + row]
        while (cur !== -1) {
          const e = this.slotEntity[cur]
          if (!seen.has(e)) {
            seen.add(e)
            out.push(e)
          }
          cur = this.slotNext[cur]
        }
      }
    }

    return out
  }

  /**
   * Get statistics about the grid (for debugging)
   */
  public getStats(): { cells: number, entities: number, avgPerCell: number } {
    let occupied = 0
    let totalSlots = 0
    for (let i = 0; i < this.cellHead.length; i++) {
      if (this.cellHead[i] !== -1) occupied++
      totalSlots += this.cellCount[i]
    }
    return {
      cells: occupied,
      entities: totalSlots,
      avgPerCell: occupied > 0 ? totalSlots / occupied : 0
    }
  }
}
