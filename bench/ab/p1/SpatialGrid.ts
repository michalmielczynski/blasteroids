import type { Entity } from '../entities/Entity'
import * as THREE from 'three'

/**
 * Spatial Grid for efficient collision detection — zero-allocation version.
 *
 * The original implementation used Map<string, Set<Entity>> with "col,row"
 * string keys: every insert and query allocated new Sets, arrays and strings,
 * and clear() threw all of them away each frame (per-frame garbage → GC
 * pauses under load). This version keeps the same public API and semantics
 * but stores the grid as flat typed arrays with per-cell singly linked lists;
 * all buffers are allocated once (and grown rarely) and reused every frame.
 *
 * getNearby()/getInRegion() return a PERSISTENT array that is cleared on
 * each call — callers must not keep it across calls (they only iterate).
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
   * Remove an entity from the grid. (Kept for API compatibility — the game
   * rebuilds the grid from scratch every frame via clear()+insert, so this
   * path is not on the hot loop. Full scan is O(cells × list).)
   */
  public remove(entity: Entity): void {
    for (let ci = 0; ci < this.cellHead.length; ci++) {
      let prev = -1
      let cur = this.cellHead[ci]
      while (cur !== -1) {
        const nxt = this.slotNext[cur]
        if (this.slotEntity[cur] === entity) {
          if (prev === -1) {
            this.cellHead[ci] = nxt
          } else {
            this.slotNext[prev] = nxt
          }
          this.cellCount[ci]--
          // compact: drop the slot from the array by pulling the last slot in
          if (cur !== this.slotCount - 1) {
            this.slotEntity[cur] = this.slotEntity[this.slotCount - 1]
            this.slotNext[cur] = this.slotNext[this.slotCount - 1]
          }
          this.slotCount--
          // continue from the same cell index (the pulled-in slot needs no relink here
          // because we only pull when removing mid-list of the SAME cell list)
          cur = this.cellHead[ci] === cur ? nxt : this.cellHead[ci]
        } else {
          prev = cur
          cur = nxt
        }
      }
    }
  }

  /**
   * Get all entities near the given entity (its cells + 8 neighbours,
   * with torus wrap when wrap dimensions are configured).
   * Returns a persistent array — do not keep it across calls.
   */
  public getNearby(entity: Entity): Entity[] {
    const out = this.nearbyOut
    out.length = 0
    this.dedupe.clear()

    const pos = entity.getPositionOut(this.tmpPos)
    const radius = entity.getRadius()

    const minCol = Math.min(this.cols - 1, Math.max(0, Math.floor((pos.x - radius + this.worldWidth / 2) / this.cellSize)))
    const maxCol = Math.min(this.cols - 1, Math.max(0, Math.floor((pos.x + radius + this.worldWidth / 2) / this.cellSize)))
    const minRow = Math.min(this.rows - 1, Math.max(0, Math.floor((pos.y - radius + this.worldHeight / 2) / this.cellSize)))
    const maxRow = Math.min(this.rows - 1, Math.max(0, Math.floor((pos.y + radius + this.worldHeight / 2) / this.cellSize)))

    const wrapC = this.wrapWidth !== null
    const wrapR = this.wrapHeight !== null

    for (let col = minCol; col <= maxCol; col++) {
      for (let row = minRow; row <= maxRow; row++) {
        for (let dc = -1; dc <= 1; dc++) {
          let nc = col + dc
          if (nc < 0) { if (wrapC) nc = this.cols - 1; else continue }
          else if (nc >= this.cols) { if (wrapC) nc = 0; else continue }
          for (let dr = -1; dr <= 1; dr++) {
            let nr = row + dr
            if (nr < 0) { if (wrapR) nr = this.rows - 1; else continue }
            else if (nr >= this.rows) { if (wrapR) nr = 0; else continue }

            let cur = this.cellHead[nc * this.rows + nr]
            while (cur !== -1) {
              const e = this.slotEntity[cur]
              if (e === null || e === undefined) {
                // Diagnostic: record the first null-slot sighting, then skip it
                const w = typeof window !== 'undefined' ? window as unknown as { __DSH_GRID_NULL__?: unknown } : null
                if (w && !w.__DSH_GRID_NULL__) {
                  const ci = nc * this.rows + nr
                  w.__DSH_GRID_NULL__ = {
                    at: Date.now(),
                    cell: ci, col: nc, row: nr,
                    cur,
                    slotCount: this.slotCount,
                    capacity: this.capacity,
                    slotEntityLen: this.slotEntity.length,
                    cellHead: this.cellHead[ci],
                    slotNextAtCur: this.slotNext[cur],
                    queryType: entity.getType(),
                  }
                }
                cur = this.slotNext[cur]
                continue
              }
              if (e !== entity && !this.dedupe.has(e)) {
                this.dedupe.add(e)
                out.push(e)
              }
              cur = this.slotNext[cur]
            }
          }
        }
      }
    }

    return out
  }

  /**
   * Get all entities in a specific region (axis-aligned box in world coords).
   * Returns a persistent array — do not keep it across calls.
   */
  public getInRegion(minX: number, minY: number, maxX: number, maxY: number): Entity[] {
    const out = this.nearbyOut
    out.length = 0
    this.dedupe.clear()

    const minCol = Math.min(this.cols - 1, Math.max(0, Math.floor((minX + this.worldWidth / 2) / this.cellSize)))
    const maxCol = Math.min(this.cols - 1, Math.max(0, Math.floor((maxX + this.worldWidth / 2) / this.cellSize)))
    const minRow = Math.min(this.rows - 1, Math.max(0, Math.floor((minY + this.worldHeight / 2) / this.cellSize)))
    const maxRow = Math.min(this.rows - 1, Math.max(0, Math.floor((maxY + this.worldHeight / 2) / this.cellSize)))

    for (let col = minCol; col <= maxCol; col++) {
      for (let row = minRow; row <= maxRow; row++) {
        let cur = this.cellHead[col * this.rows + row]
        while (cur !== -1) {
          const e = this.slotEntity[cur]
          if (e === null || e === undefined) {
            const w = typeof window !== 'undefined' ? window as unknown as { __DSH_GRID_NULL__?: unknown } : null
            if (w && !w.__DSH_GRID_NULL__) {
              const ci = col * this.rows + row
              w.__DSH_GRID_NULL__ = {
                at: Date.now(), cell: ci, col, row, cur,
                slotCount: this.slotCount, capacity: this.capacity,
                slotEntityLen: this.slotEntity.length,
                cellHead: this.cellHead[ci], slotNextAtCur: this.slotNext[cur],
                queryType: 'getInRegion',
              }
            }
            cur = this.slotNext[cur]
            continue
          }
          if (!this.dedupe.has(e)) {
            this.dedupe.add(e)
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
