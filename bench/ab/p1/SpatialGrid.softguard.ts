import type { Entity } from '../entities/Entity'
import * as THREE from 'three'

/**
 * Zero-allocation grid with a SOFT guard: instead of throwing on an
 * abnormally long list walk, log it (throttled) and abort the walk.
 * Diagnostic build — identifies where/which list explodes without killing
 * the frame loop.
 */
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

  private logAcc = 0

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

  private softLog(where: string, cell: number, steps: number): void {
    const now = Date.now()
    if (now - this.logAcc < 1000) return
    this.logAcc = now
    let first = null as unknown
    let sample = 0
    let cur = this.cellHead[cell]
    while (cur !== -1 && sample < 5) {
      if (sample === 0) first = this.slotEntity[cur]
      sample++
      cur = this.slotNext[cur]
    }
    console.error('[grid-soft] ' + where + ' cell=' + cell + ' col=' + (cell % this.cols) + ' row=' + ((cell / this.cols) | 0) + ' steps=' + steps + ' slotCount=' + this.slotCount + ' capacity=' + this.capacity + ' firstType=' + (first as { getType?: () => string })?.getType?.())
  }

  public clear(): void {
    this.cellHead.fill(-1)
    this.cellCount.fill(0)
    this.slotCount = 0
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
          if (cur !== this.slotCount - 1) {
            this.slotEntity[cur] = this.slotEntity[this.slotCount - 1]
            this.slotNext[cur] = this.slotNext[this.slotCount - 1]
          }
          this.slotCount--
          cur = this.cellHead[ci] === cur ? nxt : this.cellHead[ci]
        } else {
          prev = cur
          cur = nxt
        }
      }
    }
  }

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

    for (let col = minCol; col <= maxCol; col++) {
      for (let row = minRow; row <= maxRow; row++) {
        for (let dc = -1; dc <= 1; dc++) {
          for (let dr = -1; dr <= 1; dr++) {
            let nc = col + dc
            let nr = row + dr
            if (nc < 0) {
              if (this.wrapWidth !== null) nc = this.cols - 1
              else continue
            } else if (nc >= this.cols) {
              if (this.wrapWidth !== null) nc = 0
              else continue
            }
            if (nr < 0) {
              if (this.wrapHeight !== null) nr = this.rows - 1
              else continue
            } else if (nr >= this.rows) {
              if (this.wrapHeight !== null) nr = 0
              else continue
            }
            const ci = nc * this.rows + nr
            let cur = this.cellHead[ci]
            if (cur === -1) continue
            let steps = 0
            while (cur !== -1) {
              steps++
              if (steps > 5000) {
                this.softLog('getNearby', ci, steps)
                break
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

    const minCol = Math.max(0, Math.floor((minX + this.worldWidth / 2) / this.cellSize))
    const maxCol = Math.max(0, Math.floor((maxX + this.worldWidth / 2) / this.cellSize))
    const minRow = Math.max(0, Math.floor((minY + this.worldHeight / 2) / this.cellSize))
    const maxRow = Math.max(0, Math.floor((maxY + this.worldHeight / 2) / this.cellSize))

    for (let col = Math.min(this.cols - 1, minCol); col <= Math.min(this.cols - 1, maxCol); col++) {
      for (let row = Math.min(this.rows - 1, minRow); row <= Math.min(this.rows - 1, maxRow); row++) {
        const ci = col * this.rows + row
        let cur = this.cellHead[ci]
        let steps = 0
        while (cur !== -1) {
          steps++
          if (steps > 5000) {
            this.softLog('getInRegion', ci, steps)
            break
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

  public getStats(): { maxList: number; totalSlots: number; cells: number } {
    let maxList = 0
    let totalSlots = 0
    for (let i = 0; i < this.cellCount.length; i++) {
      if (this.cellCount[i] > maxList) maxList = this.cellCount[i]
      totalSlots += this.cellCount[i]
    }
    return { maxList, totalSlots, cells: this.cellCount.length }
  }
}
