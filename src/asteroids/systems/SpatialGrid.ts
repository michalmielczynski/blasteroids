import type { Entity } from '../entities/Entity'

/**
 * Spatial Grid for efficient collision detection
 * Divides the playfield into cells and only checks entities in nearby cells
 * Reduces O(n²) collision checks to O(n) in most cases
 */
export class SpatialGrid {
  private cellSize: number
  private grid: Map<string, Set<Entity>>
  private entityCells: Map<Entity, string[]> // Track which cells each entity occupies
  private worldWidth: number
  private worldHeight: number
  private wrapWidth: number | null
  private wrapHeight: number | null
  private cols: number
  private rows: number

  constructor(worldWidth: number, worldHeight: number, cellSize: number = 5, wrapWidth?: number, wrapHeight?: number) {
    this.worldWidth = worldWidth
    this.worldHeight = worldHeight
    this.cellSize = cellSize
    this.wrapWidth = wrapWidth ?? null
    this.wrapHeight = wrapHeight ?? null
    this.grid = new Map()
    this.entityCells = new Map()

    // Calculate grid dimensions
    this.cols = Math.ceil(worldWidth / cellSize)
    this.rows = Math.ceil(worldHeight / cellSize)
  }

  /**
   * Clear all entities from the grid
   */
  public clear(): void {
    this.grid.clear()
    this.entityCells.clear()
  }

  /**
   * Insert an entity into the grid
   * Entities can occupy multiple cells if they're large
   */
  public insert(entity: Entity): void {
    const position = entity.getPosition()
    const radius = entity.getRadius()

    // Calculate which cells this entity occupies
    const minX = position.x - radius
    const maxX = position.x + radius
    const minY = position.y - radius
    const maxY = position.y + radius

    const cellKeys: string[] = []

    // Calculate cell indices (allow values outside playfield for wrapping entities)
    // Use Math.max(0, ...) to prevent negative indices, but allow values beyond grid
    const minCol = Math.max(0, Math.floor((minX + this.worldWidth / 2) / this.cellSize))
    const maxCol = Math.max(0, Math.floor((maxX + this.worldWidth / 2) / this.cellSize))
    const minRow = Math.max(0, Math.floor((minY + this.worldHeight / 2) / this.cellSize))
    const maxRow = Math.max(0, Math.floor((maxY + this.worldHeight / 2) / this.cellSize))
    
    // Clamp to valid grid bounds to prevent out-of-bounds array access
    const clampedMinCol = Math.min(this.cols - 1, minCol)
    const clampedMaxCol = Math.min(this.cols - 1, maxCol)
    const clampedMinRow = Math.min(this.rows - 1, minRow)
    const clampedMaxRow = Math.min(this.rows - 1, maxRow)

    // Insert entity into all cells it occupies
    for (let col = clampedMinCol; col <= clampedMaxCol; col++) {
      for (let row = clampedMinRow; row <= clampedMaxRow; row++) {
        const key = `${col},${row}`
        cellKeys.push(key)

        if (!this.grid.has(key)) {
          this.grid.set(key, new Set())
        }
        this.grid.get(key)!.add(entity)
      }
    }

    // Track which cells this entity is in
    this.entityCells.set(entity, cellKeys)
  }

  /**
   * Remove an entity from the grid
   */
  public remove(entity: Entity): void {
    const cellKeys = this.entityCells.get(entity)
    if (!cellKeys) return

    for (const key of cellKeys) {
      const cell = this.grid.get(key)
      if (cell) {
        cell.delete(entity)
        if (cell.size === 0) {
          this.grid.delete(key)
        }
      }
    }

    this.entityCells.delete(entity)
  }

  /**
    * Get all entities near the given entity
    * Returns entities in the same cell and adjacent cells
    */
   public getNearby(entity: Entity): Set<Entity> {
     const nearby = new Set<Entity>()
     const cellKeys = this.entityCells.get(entity)

     if (!cellKeys) return nearby

     // Get entities from current cell and all 8 adjacent cells
     for (const key of cellKeys) {
       const [colStr, rowStr] = key.split(',')
       const col = parseInt(colStr)
       const row = parseInt(rowStr)

       // Check 3x3 grid of cells centered on current cell
       for (let dc = -1; dc <= 1; dc++) {
         for (let dr = -1; dr <= 1; dr++) {
           const checkKey = `${col + dc},${row + dr}`
           const cell = this.grid.get(checkKey)
           if (cell) {
             cell.forEach(e => {
               if (e !== entity) { // Don't include the entity itself
                 nearby.add(e)
               }
             })
           }
         }
       }

       // Check wrapped neighbors when wrap dimensions are configured
       if (this.wrapWidth !== null || this.wrapHeight !== null) {
         const checkWrappedCol = col - 1 < 0 && this.wrapWidth !== null
         const checkWrappedRow = row - 1 < 0 && this.wrapHeight !== null

         // Check wrapped column neighbors (opposite edge horizontally)
         if (checkWrappedCol || col + 2 >= this.cols) {
           for (let dr = -1; dr <= 1; dr++) {
             const wrappedCol = ((col - 1 < 0 ? this.cols - 1 : col + 2) % this.cols)
             const checkKey = `${wrappedCol},${row + dr}`
             const cell = this.grid.get(checkKey)
             if (cell) {
               cell.forEach(e => {
                 if (e !== entity) {
                   nearby.add(e)
                 }
               })
             }
           }
         }

         // Check wrapped row neighbors (opposite edge vertically)
         if (checkWrappedRow || row + 2 >= this.rows) {
           for (let dc = -1; dc <= 1; dc++) {
             const wrappedRow = ((row - 1 < 0 ? this.rows - 1 : row + 2) % this.rows)
             const checkKey = `${col + dc},${wrappedRow}`
             const cell = this.grid.get(checkKey)
             if (cell) {
               cell.forEach(e => {
                 if (e !== entity) {
                   nearby.add(e)
                 }
               })
             }
           }
         }

         // Check wrapped corner neighbors (both edges)
         if ((checkWrappedCol || col + 2 >= this.cols) && (checkWrappedRow || row + 2 >= this.rows)) {
           const wrappedCol = ((col - 1 < 0 ? this.cols - 1 : col + 2) % this.cols)
           const wrappedRow = ((row - 1 < 0 ? this.rows - 1 : row + 2) % this.rows)
           const checkKey = `${wrappedCol},${wrappedRow}`
           const cell = this.grid.get(checkKey)
           if (cell) {
             cell.forEach(e => {
               if (e !== entity) {
                 nearby.add(e)
               }
             })
           }
         }
       }
     }

     return nearby
   }

  /**
   * Get all entities in a specific region
   */
  public getInRegion(minX: number, minY: number, maxX: number, maxY: number): Set<Entity> {
    const entities = new Set<Entity>()

    // Calculate cell indices (allow values outside playfield)
    const minCol = Math.max(0, Math.floor((minX + this.worldWidth / 2) / this.cellSize))
    const maxCol = Math.max(0, Math.floor((maxX + this.worldWidth / 2) / this.cellSize))
    const minRow = Math.max(0, Math.floor((minY + this.worldHeight / 2) / this.cellSize))
    const maxRow = Math.max(0, Math.floor((maxY + this.worldHeight / 2) / this.cellSize))
    
    // Clamp to valid grid bounds to prevent out-of-bounds access
    const clampedMinCol = Math.min(this.cols - 1, minCol)
    const clampedMaxCol = Math.min(this.cols - 1, maxCol)
    const clampedMinRow = Math.min(this.rows - 1, minRow)
    const clampedMaxRow = Math.min(this.rows - 1, maxRow)

    for (let col = clampedMinCol; col <= clampedMaxCol; col++) {
      for (let row = clampedMinRow; row <= clampedMaxRow; row++) {
        const key = `${col},${row}`
        const cell = this.grid.get(key)
        if (cell) {
          cell.forEach(e => entities.add(e))
        }
      }
    }

    return entities
  }

  /**
   * Get statistics about the grid (for debugging)
   */
  public getStats(): { cells: number, entities: number, avgPerCell: number } {
    let totalEntities = 0
    this.grid.forEach(cell => totalEntities += cell.size)

    return {
      cells: this.grid.size,
      entities: this.entityCells.size,
      avgPerCell: this.grid.size > 0 ? totalEntities / this.grid.size : 0
    }
  }
}
