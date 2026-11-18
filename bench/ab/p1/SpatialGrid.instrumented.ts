import type { Entity } from '../entities/Entity'
import * as THREE from 'three'

// INSTRUMENTED COPY of the zero-allocation grid: throws with full state
// diagnostics if the linked lists ever look corrupted (used to bisect the
// busy-scenario main-thread hang).
export class SpatialGrid {
  private cellSize: number
  private worldWidth: number
  private worldHeight: number
  private wrapWidth: number | null
  private wrapHeight: number | null
  private cols: number
  private rows: number

  private cellHead: Int32Array
  private cellCount: Int32Array
  private slotEntity: Entity[] = []
  private slotNext: Int32Array = new Int32Array(0)
  private slotCount = 0
  private capacity = 0

  private readonly nearbyOut: Entity[] = []
  private readonly dedupe: Set<Entity> = new Set()
  private readonly tmpPos: THREE.Vector3 = new THREE.Vector3()
  // Frame accounting: catches unbounded slot growth / list length anomalies
  private readonly stats = { maxSlots: 0, maxList: 0, clears: 0, inserts: 0, queries: 0, lastReport: 0 }
  private reportIfAnomalous(where: string): void {
    const s = this.stats
    if (s.maxList > 200 || s.maxSlots > 3000) {
      if (performance.now() - s.lastReport > 1000) {
        s.lastReport = performance.now()
        console.error('[grid] STATS ' + where, JSON.stringify(s))
      }
    }
  }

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

  private grow(minCap: number): void {
    const old = this.capacity
    this.capacity = Math.max(minCap, old > 0 ? old * 2 : minCap)
    const next = new Int32Array(this.capacity)
    for (let i = 0; i < old; i++) next[i] = this.slotNext[i]
    this.slotNext = next
    while (this.slotEntity.length < this.capacity) this.slotEntity.push(null as unknown as Entity)
  }

  public clear(): void {
    this.cellHead.fill(-1)
    this.cellCount.fill(0)
    this.slotCount = 0
    this.stats.clears++
    this.stats.inserts = 0
    if (this.slotCount > this.stats.maxSlots) this.stats.maxSlots = this.slotCount
  }

  public insert(entity: Entity): void {
    const pos = entity.getPositionOut(this.tmpPos)
    const radius = entity.getRadius()

    const minX = pos.x - radius
    const maxX = pos.x + radius
    const minY = pos.y - radius
    const maxY = pos.y + radius

    const minCol = Math.min(this.cols - 1, Math.max(0, Math.floor((minX + this.worldWidth / 2) / this.cellSize)))
    const maxCol = Math.min(this.cols - 1, Math.max(0, Math.floor((maxX + this.worldWidth / 2) / this.cellSize)))
    const minRow = Math.min(this.rows - 1, Math.max(0, Math.floor((minY + this.worldHeight / 2) / this.cellSize)))
    const maxRow = Math.min(this.rows - 1, Math.max(0, Math.floor((maxY + this.worldHeight / 2) / this.cellSize)))

    if (Number.isNaN(minCol) || Number.isNaN(maxCol) || Number.isNaN(minRow) || Number.isNaN(maxRow)) {
      console.error('[grid] NaN cell range for', entity.getType(), JSON.stringify({ x: pos.x, y: pos.y, radius }))
      return
    }
    if (minCol > maxCol || minRow > maxRow) {
      console.error('[grid] inverted range for', entity.getType(), JSON.stringify({ minCol, maxCol, minRow, maxRow, x: pos.x, y: pos.y, radius }))
      return
    }

    let added = 0
    for (let col = minCol; col <= maxCol; col++) {
      for (let row = minRow; row <= maxRow; row++) {
        if (this.slotCount >= this.capacity) this.grow(this.slotCount + 1)
        const slot = this.slotCount++
        added++
        const ci = col * this.rows + row
        const prev = this.cellHead[ci]
        if (prev !== -1 && (prev < 0 || prev >= this.slotCount || prev >= this.capacity)) {
          console.error('[grid] CORRUPT cellHead', JSON.stringify({ ci, col, row, prev, slot, slotCount: this.slotCount, capacity: this.capacity, type: entity.getType() }))
        }
        this.slotEntity[slot] = entity
        this.slotNext[slot] = prev
        this.cellHead[ci] = slot
        this.cellCount[ci]++
      }
    }
    this.stats.inserts++
    if (added > 30) {
      console.error('[grid] BIG INSERT', JSON.stringify({ type: entity.getType(), added, x: pos.x, y: pos.y, radius }))
    }
    if (this.slotCount > this.stats.maxSlots) this.stats.maxSlots = this.slotCount
  }

  public getNearby(entity: Entity): Entity[] {
    this.stats.queries++
    this.reportIfAnomalous('getNearby')
    const out = this.nearbyOut
    out.length = 0
    this.dedupe.clear()

    const pos = entity.getPositionOut(this.tmpPos)
    const radius = entity.getRadius()

    const minCol = Math.min(this.cols - 1, Math.max(0, Math.floor((pos.x - radius + this.worldWidth / 2) / this.cellSize)))
    const maxCol = Math.min(this.cols - 1, Math.max(0, Math.floor((pos.x + radius + this.worldWidth / 2) / this.cellSize)))
    const minRow = Math.min(this.rows - 1, Math.max(0, Math.floor((pos.y - radius + this.worldHeight / 2) / this.cellSize)))
    const maxRow = Math.min(this.rows - 1, Math.max(0, Math.floor((pos.y + radius + this.worldHeight / 2) / this.cellSize)))

    if (Number.isNaN(minCol) || Number.isNaN(minRow)) {
      console.error('[grid] getNearby NaN for', entity.getType(), JSON.stringify({ x: pos.x, y: pos.y, radius }))
      return out
    }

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
            let steps = 0
            while (cur !== -1) {
              if (steps > this.stats.maxList) this.stats.maxList = steps
              if (++steps > 5000) {
                console.error('[grid] LIST EXPLOSION in getNearby', JSON.stringify({ cell: nc * this.rows + nr, nc, nr, steps, queryType: entity.getType(), capacity: this.capacity, slotCount: this.slotCount }))
                throw new Error('SpatialGrid list explosion')
              }
              if (cur >= this.capacity) {
                console.error('[grid] OOB slot in getNearby', JSON.stringify({ cur, capacity: this.capacity, cell: nc * this.rows + nr, queryType: entity.getType(), slotCount: this.slotCount }))
                throw new Error('SpatialGrid OOB slot')
              }
              const e = this.slotEntity[cur]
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

  public getInRegion(minX: number, minY: number, maxX: number, maxY: number): Entity[] {
    const out = this.nearbyOut
    out.length = 0
    this.dedupe.clear()

    const minCol = Math.min(this.cols - 1, Math.max(0, Math.floor((minX + this.worldWidth / 2) / this.cellSize)))
    const maxCol = Math.min(this.cols - 1, Math.max(0, Math.floor((maxX + this.worldWidth / 2) / this.cellSize)))
    const minRow = Math.min(this.rows - 1, Math.max(0, Math.floor((minY + this.worldHeight / 2) / this.cellSize)))
    const maxRow = Math.min(this.rows - 1, Math.max(0, Math.floor((maxY + this.worldHeight / 2) / this.cellSize)))

    if (Number.isNaN(minCol) || Number.isNaN(minRow)) return out

    for (let col = minCol; col <= maxCol; col++) {
      for (let row = minRow; row <= maxRow; row++) {
        let cur = this.cellHead[col * this.rows + row]
        let steps = 0
        while (cur !== -1) {
          if (++steps > 5000 || cur >= this.capacity) {
            console.error('[grid] LIST EXPLOSION/OOB in getInRegion', JSON.stringify({ cell: col * this.rows + row, col, row, cur, steps, capacity: this.capacity, slotCount: this.slotCount }))
            throw new Error('SpatialGrid list explosion')
          }
          const e = this.slotEntity[cur]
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

  public getStats(): { cells: number, entities: number, avgPerCell: number } {
    let occupied = 0
    let totalSlots = 0
    for (let i = 0; i < this.cellHead.length; i++) {
      if (this.cellHead[i] !== -1) occupied++
      totalSlots += this.cellCount[i]
    }
    return { cells: occupied, entities: totalSlots, avgPerCell: occupied > 0 ? totalSlots / occupied : 0 }
  }
}
