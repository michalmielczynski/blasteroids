// Unit tests for the zero-allocation broad-phase grid used by collision
// detection. The grid is compared against an O(n^2) brute-force reference that
// uses the SAME documented insertion mapping (AABB -> clamped cell range) but
// no linked lists, so traversal/dedupe/growth bugs show up as set differences.
//
// Two properties of the real class shape these tests:
//  1. clear() must be called after construction. The constructor leaves
//     cellHead zero-filled, so a grid that is inserted into (or queried)
//     before clear() is corrupt -- see the dedicated BUG test at the bottom.
//     The game always clears before inserting (Game.updateSpatialGrid()).
//  2. getNearby()/getInRegion() return ONE shared scratch array; only the
//     *Into() variants let a caller keep a result across queries.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { SpatialGrid } from '../../src/asteroids/systems/SpatialGrid'
import { Entity } from '../../src/asteroids/entities/Entity'
import type { EntityType } from '../../src/asteroids/entities/Entity'

// ---- deterministic field (same dimensions/cell size as Game.ts) ----------

const W = 80
const H = 60
const CELL = 5

interface Spec {
  width: number
  height: number
  cell: number
  cols: number
  rows: number
  wrap: boolean
}

function makeSpec(wrap: boolean): Spec {
  return {
    width: W,
    height: H,
    cell: CELL,
    cols: Math.ceil(W / CELL),
    rows: Math.ceil(H / CELL),
    wrap
  }
}

const WRAPPED = makeSpec(true)
const UNWRAPPED = makeSpec(false)

/** Local LCG so every position is reproducible (no Math.random anywhere). */
function rng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

/** Minimal concrete Entity: real getPositionOut()/getRadius(), no THREE mesh. */
class TestEntity extends Entity {
  public readonly id: number
  public x = 0
  public y = 0
  public r = 0

  constructor(id: number) {
    super()
    this.id = id
  }

  public place(x: number, y: number, r: number): this {
    this.x = x
    this.y = y
    this.r = r
    this.position.set(x, y, 0)
    this.radius = r
    return this
  }

  public getType(): EntityType {
    return 'asteroid'
  }

  public update(): void {}
}

// ---- brute-force reference over cell ranges ------------------------------

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value
}

interface Bounds {
  c0: number
  c1: number
  r0: number
  r1: number
}

/** AABB -> cell range, clamped to the field (mirrors insert()). */
function clampedBounds(spec: Spec, minX: number, minY: number, maxX: number, maxY: number): Bounds {
  return {
    c0: clamp(Math.floor((minX + spec.width / 2) / spec.cell), 0, spec.cols - 1),
    c1: clamp(Math.floor((maxX + spec.width / 2) / spec.cell), 0, spec.cols - 1),
    r0: clamp(Math.floor((minY + spec.height / 2) / spec.cell), 0, spec.rows - 1),
    r1: clamp(Math.floor((maxY + spec.height / 2) / spec.cell), 0, spec.rows - 1)
  }
}

function cellsIn(bounds: Bounds, spec: Spec): number[] {
  const cells: number[] = []
  for (let col = bounds.c0; col <= bounds.c1; col++) {
    for (let row = bounds.r0; row <= bounds.r1; row++) cells.push(col * spec.rows + row)
  }
  return cells
}

function insertCells(spec: Spec, e: TestEntity): number[] {
  return cellsIn(clampedBounds(spec, e.x - e.r, e.y - e.r, e.x + e.r, e.y + e.r), spec)
}

function cacheCells(spec: Spec, entities: readonly TestEntity[]): Map<TestEntity, number[]> {
  const map = new Map<TestEntity, number[]>()
  for (const e of entities) map.set(e, insertCells(spec, e))
  return map
}

/** The query box: insertion AABB expanded by one cell, then torus-wrapped. */
function nearbyQueryCells(spec: Spec, e: TestEntity): Set<number> {
  const b = clampedBounds(spec, e.x - e.r, e.y - e.r, e.x + e.r, e.y + e.r)
  const cells = new Set<number>()
  for (let col = b.c0 - 1; col <= b.c1 + 1; col++) {
    let wrappedCol = col
    if (wrappedCol < 0) {
      if (!spec.wrap) continue
      wrappedCol = spec.cols - 1
    } else if (wrappedCol >= spec.cols) {
      if (!spec.wrap) continue
      wrappedCol = 0
    }
    for (let row = b.r0 - 1; row <= b.r1 + 1; row++) {
      let wrappedRow = row
      if (wrappedRow < 0) {
        if (!spec.wrap) continue
        wrappedRow = spec.rows - 1
      } else if (wrappedRow >= spec.rows) {
        if (!spec.wrap) continue
        wrappedRow = 0
      }
      cells.add(wrappedCol * spec.rows + wrappedRow)
    }
  }
  return cells
}

/** getInRegion() does NOT wrap: it clamps the box and scans those cells. */
function regionQueryCells(spec: Spec, minX: number, minY: number, maxX: number, maxY: number): Set<number> {
  return new Set(cellsIn(clampedBounds(spec, minX, minY, maxX, maxY), spec))
}

function expectedNearby(
  spec: Spec,
  all: readonly TestEntity[],
  cells: Map<TestEntity, number[]>,
  a: TestEntity
): number[] {
  const query = nearbyQueryCells(spec, a)
  const ids: number[] = []
  for (const b of all) {
    if (b === a) continue
    if (cells.get(b)!.some((cell) => query.has(cell))) ids.push(b.id)
  }
  return ids.sort((x, y) => x - y)
}

function expectedRegion(
  spec: Spec,
  all: readonly TestEntity[],
  cells: Map<TestEntity, number[]>,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): number[] {
  const query = regionQueryCells(spec, minX, minY, maxX, maxY)
  const ids: number[] = []
  for (const e of all) {
    if (cells.get(e)!.some((cell) => query.has(cell))) ids.push(e.id)
  }
  return ids.sort((x, y) => x - y)
}

// ---- helpers --------------------------------------------------------------

function idsOf(entities: readonly Entity[]): number[] {
  return entities.map((e) => (e as TestEntity).id).sort((x, y) => x - y)
}

function assertAllUnique(entities: readonly Entity[]): void {
  assert.equal(new Set(entities).size, entities.length, 'query returned the same entity twice')
}

function freshGrid(wrapped = true): SpatialGrid {
  const grid = wrapped ? new SpatialGrid(W, H, CELL, W, H) : new SpatialGrid(W, H, CELL)
  // Mandatory: the constructor leaves cellHead zero-filled (see BUG test).
  grid.clear()
  return grid
}

function fill(grid: SpatialGrid, entities: readonly TestEntity[]): void {
  for (const e of entities) grid.insert(e)
}

function randomField(seed: number, count: number): TestEntity[] {
  const rnd = rng(seed)
  const entities: TestEntity[] = []
  for (let i = 0; i < count; i++) {
    entities.push(new TestEntity(i).place((rnd() - 0.5) * W, (rnd() - 0.5) * H, 0.2 + rnd() * 2.8))
  }
  return entities
}

// ---- tests ----------------------------------------------------------------

test('getNearby matches a brute-force reference on a randomized wrapped field', () => {
  const entities = randomField(0x5eed, 120)
  const grid = freshGrid()
  fill(grid, entities)
  const cells = cacheCells(WRAPPED, entities)

  for (const a of entities) {
    const got = grid.getNearby(a)
    assertAllUnique(got)
    assert.ok(!got.includes(a), `entity ${a.id} was returned by its own query`)
    assert.deepEqual(idsOf(got), expectedNearby(WRAPPED, entities, cells, a), `neighbours of entity ${a.id}`)
  }
})

test('entities spanning several cells are returned once and never see themselves', () => {
  // 30 radius-3 bodies on the same spot: each occupies 4 cells, all 30 share
  // those lists, so any missing dedupe would be glaring.
  const entities = Array.from({ length: 30 }, (_, i) => new TestEntity(i).place(0, 0, 3))
  const grid = freshGrid()
  fill(grid, entities)

  for (const a of entities) {
    const got = grid.getNearby(a)
    assert.equal(got.length, 29)
    assert.equal(new Set(got).size, 29)
    assert.ok(!got.includes(a))
    assert.deepEqual(idsOf(got), entities.filter((e) => e !== a).map((e) => e.id))
  }

  const all = grid.getInRegion(-W / 2, -H / 2, W / 2, H / 2)
  assert.equal(all.length, 30)
  assert.deepEqual(idsOf(all), entities.map((e) => e.id))
})

test('wrapped grids connect opposite edges; unwrapped grids do not', () => {
  const left = new TestEntity(0).place(-39.5, 0, 1)
  const right = new TestEntity(1).place(39.5, 0, 1)
  const top = new TestEntity(2).place(0, 29.5, 1)
  const bottom = new TestEntity(3).place(0, -29.5, 1)
  const entities = [left, right, top, bottom]

  const wrapped = freshGrid()
  fill(wrapped, entities)
  assert.deepEqual(idsOf(wrapped.getNearby(left)), [1])
  assert.deepEqual(idsOf(wrapped.getNearby(right)), [0])
  assert.deepEqual(idsOf(wrapped.getNearby(top)), [3])
  assert.deepEqual(idsOf(wrapped.getNearby(bottom)), [2])

  const unwrapped = freshGrid(false)
  fill(unwrapped, entities)
  for (const e of entities) {
    assert.deepEqual(idsOf(unwrapped.getNearby(e)), [], `no seam neighbour without wrap dims (entity ${e.id})`)
  }
})

test('entities outside the playfield are clamped into edge cells, not dropped', () => {
  const farRight = new TestEntity(0).place(1000, 1000, 1)
  const farLeft = new TestEntity(1).place(-1000, -1000, 1)
  const grid = freshGrid()
  grid.insert(farRight)
  grid.insert(farLeft)

  const field = grid.getInRegion(-W / 2, -H / 2, W / 2, H / 2)
  assert.deepEqual(idsOf(field), [0, 1])
  assertAllUnique(field)
  assert.deepEqual(idsOf(grid.getInRegion(-10, -10, 10, 10)), [])
  // Each body clamps to a single corner cell, so 1 slot each.
  assert.deepEqual(grid.getStats(), { cells: 2, entities: 2, avgPerCell: 1 })
})

test('getInRegion matches a brute-force reference for boxes, including partial cells', () => {
  const entities = randomField(0xbeef, 80)
  const grid = freshGrid()
  fill(grid, entities)
  const cells = cacheCells(WRAPPED, entities)

  const boxes: Array<[number, number, number, number]> = [
    [-W / 2, -H / 2, W / 2, H / 2], // whole field
    [-10, -10, 10, 10],
    [0, 0, 5, 5],
    [-38.75, -28.25, -20.5, -10.25],
    [12.5, 3.25, 27.75, 18.5],
    [-W / 2, -H / 2, -W / 2 + 0.1, -H / 2 + 0.1] // tiny corner box
  ]
  const rnd = rng(0xfa11)
  for (let i = 0; i < 6; i++) {
    const x0 = -W / 2 + rnd() * W * 0.8
    const y0 = -H / 2 + rnd() * H * 0.8
    boxes.push([x0, y0, x0 + 0.5 + rnd() * 20, y0 + 0.5 + rnd() * 15])
  }

  for (const [minX, minY, maxX, maxY] of boxes) {
    const got = grid.getInRegion(minX, minY, maxX, maxY)
    assertAllUnique(got)
    assert.deepEqual(
      idsOf(got),
      expectedRegion(WRAPPED, entities, cells, minX, minY, maxX, maxY),
      `region [${minX}, ${minY}, ${maxX}, ${maxY}]`
    )
  }

  // NOTE: region queries never wrap (unlike getNearby). A box touching the
  // right edge cannot see a body just inside the left edge, even though the
  // two are torus-adjacent. The game only queries boxes around in-field
  // entities, so this is pinned rather than treated as a failure.
  const seamProbe = new TestEntity(999).place(-39.9, -25, 0.5)
  grid.insert(seamProbe)
  const withProbe = [...entities, seamProbe]
  const acrossSeam = grid.getInRegion(39, -30, 41, -20)
  assert.ok(!idsOf(acrossSeam).includes(999), 'region at the right edge must not wrap to the left edge')
  assert.deepEqual(
    idsOf(acrossSeam),
    expectedRegion(WRAPPED, withProbe, cacheCells(WRAPPED, withProbe), 39, -30, 41, -20)
  )
})

test('getNearbyInto/getInRegionInto own the caller buffer and keep the shared scratch intact', () => {
  const entities: TestEntity[] = [
    new TestEntity(0).place(-30, -22, 1),
    new TestEntity(1).place(30, 22, 1)
  ]
  const rnd = rng(0xa11ce)
  for (let i = 2; i < 40; i++) {
    entities.push(new TestEntity(i).place((rnd() - 0.5) * W, (rnd() - 0.5) * H, 0.5 + rnd() * 2))
  }
  const grid = freshGrid()
  fill(grid, entities)
  const cells = cacheCells(WRAPPED, entities)
  const a = entities[0]
  const b = entities[1]

  const shared = grid.getNearby(a)
  const sharedSnapshot = idsOf(shared)

  const mine: Entity[] = [new TestEntity(999)] // pre-populated; must be cleared
  const returned = grid.getNearbyInto(b, mine)
  assert.equal(returned, mine)
  assert.deepEqual(idsOf(mine), expectedNearby(WRAPPED, entities, cells, b))
  // The caller-owned pass must not have touched the shared result.
  assert.deepEqual(idsOf(shared), sharedSnapshot)
  assert.deepEqual(idsOf(shared), expectedNearby(WRAPPED, entities, cells, a))

  // getNearby() hands out the same array every time, now holding b's result.
  const sharedAgain = grid.getNearby(b)
  assert.equal(sharedAgain, shared)
  assert.deepEqual(idsOf(shared), idsOf(mine))

  // Region queries share that same scratch array too, and the Into variant
  // still leaves it alone.
  const box: [number, number, number, number] = [-20, -15, 0, 0]
  const regionShared = grid.getInRegion(box[0], box[1], box[2], box[3])
  assert.equal(regionShared, shared)
  const regionSnapshot = idsOf(regionShared)

  const regionOut: Entity[] = [new TestEntity(998)]
  const regionReturned = grid.getInRegionInto(box[0], box[1], box[2], box[3], regionOut)
  assert.equal(regionReturned, regionOut)
  assert.deepEqual(idsOf(regionOut), regionSnapshot)
  assert.deepEqual(idsOf(regionShared), regionSnapshot)
  assert.equal(grid.getInRegion(box[0], box[1], box[2], box[3]), regionShared)
})

test('clear() + insert() rebuilds exactly like a fresh grid', () => {
  const entities = randomField(0xc0ffee, 40)
  const grid = freshGrid()
  fill(grid, entities)

  grid.clear()
  assert.deepEqual(grid.getStats(), { cells: 0, entities: 0, avgPerCell: 0 })
  assert.equal(grid.getInRegion(-W / 2, -H / 2, W / 2, H / 2).length, 0)

  // New frame: move everything, rebuild, and compare with a never-used grid.
  const rnd = rng(0x1234)
  for (const e of entities) {
    e.place(clamp(e.x + (rnd() - 0.5) * 6, -W / 2 + 3, W / 2 - 3), clamp(e.y + (rnd() - 0.5) * 6, -H / 2 + 3, H / 2 - 3), e.r)
  }
  fill(grid, entities)
  const fresh = freshGrid()
  fill(fresh, entities)

  const cells = cacheCells(WRAPPED, entities)
  const rebuiltOut: Entity[] = []
  const freshOut: Entity[] = []
  for (const e of entities) {
    grid.getNearbyInto(e, rebuiltOut)
    fresh.getNearbyInto(e, freshOut)
    assert.deepEqual(idsOf(rebuiltOut), idsOf(freshOut), `rebuilt vs fresh neighbours of ${e.id}`)
    assert.deepEqual(idsOf(rebuiltOut), expectedNearby(WRAPPED, entities, cells, e))
  }
  assert.deepEqual(grid.getStats(), fresh.getStats())
  assert.deepEqual(
    idsOf(grid.getInRegion(-W / 2, -H / 2, W / 2, H / 2)),
    idsOf(fresh.getInRegion(-W / 2, -H / 2, W / 2, H / 2))
  )
})

test('grows past the initial 128-slot capacity without losing entities', () => {
  const entities = randomField(0x600d, 600)
  const grid = freshGrid()
  fill(grid, entities)

  // Deliberate internal peek: the growth path is otherwise unobservable. The
  // constructor preallocates 128 slots and insert() doubles on overflow.
  const internals = grid as any
  assert.ok(internals.capacity > 128, `capacity should have grown past 128, got ${internals.capacity}`)
  assert.ok(internals.slotCount >= entities.length, 'every entity needs at least one slot')

  const field = grid.getInRegion(-W / 2, -H / 2, W / 2, H / 2)
  assert.equal(field.length, entities.length)
  assertAllUnique(field)
  assert.deepEqual(idsOf(field), entities.map((e) => e.id))

  // getStats().entities counts (entity, cell) slots, not unique entities.
  const cells = cacheCells(WRAPPED, entities)
  const occupied = new Set<number>()
  let totalSlots = 0
  for (const e of entities) {
    const eCells = cells.get(e)!
    totalSlots += eCells.length
    for (const cell of eCells) occupied.add(cell)
  }
  assert.deepEqual(grid.getStats(), {
    cells: occupied.size,
    entities: totalSlots,
    avgPerCell: totalSlots / occupied.size
  })

  for (let i = 0; i < entities.length; i += 10) {
    const e = entities[i]
    assert.deepEqual(idsOf(grid.getNearby(e)), expectedNearby(WRAPPED, entities, cells, e), `neighbours of ${e.id}`)
  }
})

test('clearing and refilling drops every entity from the previous frame', () => {
  const frame1 = randomField(0xdead, 50)
  const grid = freshGrid()
  fill(grid, frame1)
  assert.equal(grid.getInRegion(-W / 2, -H / 2, W / 2, H / 2).length, 50)

  grid.clear()
  assert.equal(grid.getInRegion(-W / 2, -H / 2, W / 2, H / 2).length, 0)

  const rnd = rng(0xfeed)
  const frame2: TestEntity[] = []
  for (let i = 0; i < 30; i++) {
    frame2.push(new TestEntity(1000 + i).place((rnd() - 0.5) * W, (rnd() - 0.5) * H, 0.2 + rnd() * 2.8))
  }
  fill(grid, frame2)

  const survivors = grid.getInRegion(-W / 2, -H / 2, W / 2, H / 2)
  assert.equal(survivors.length, 30)
  assert.deepEqual(idsOf(survivors), frame2.map((e) => e.id))
  assert.deepEqual(grid.getStats(), {
    cells: new Set(frame2.flatMap((e) => insertCells(WRAPPED, e))).size,
    entities: frame2.reduce((n, e) => n + insertCells(WRAPPED, e).length, 0),
    avgPerCell:
      frame2.reduce((n, e) => n + insertCells(WRAPPED, e).length, 0) /
      new Set(frame2.flatMap((e) => insertCells(WRAPPED, e))).size
  })

  const staleIds = new Set(frame1.map((e) => e.id))
  for (const e of frame2) {
    const got = idsOf(grid.getNearby(e))
    assert.ok(
      got.every((id) => !staleIds.has(id)),
      `entity ${e.id} saw a stale neighbour from the previous frame: ${got.join(',')}`
    )
  }
})

test('a freshly constructed grid is already empty and safe to query', () => {
  // Regression guard: cellHead used to be left zero-filled, so slot 0 was
  // indistinguishable from the -1 end-of-list sentinel and a grid used before
  // clear() built a self-referential list (getNearby() would spin forever).
  // The constructor now fills it with -1, so no clear() is required up front.
  const grid = new SpatialGrid(W, H, CELL, W, H) // deliberately NO clear()
  // getStats().cells counts OCCUPIED cells, so a fresh grid reports none.
  assert.deepEqual(grid.getStats(), { cells: 0, entities: 0, avgPerCell: 0 })

  const entity = new TestEntity(0).place(0, 0, 1)
  grid.insert(entity)
  const neighbour = new TestEntity(1).place(0.5, 0, 1)
  grid.insert(neighbour)
  const internals = grid as any // internal on purpose: it pins the sentinel value
  const anchorCell =
    Math.floor((-1 + W / 2) / CELL) * WRAPPED.rows + Math.floor((-1 + H / 2) / CELL)
  assert.equal(internals.cellHead[anchorCell] >= 0, true, 'the anchor cell has a list')
  // The last inserted slot must terminate the list instead of linking to itself.
  const slot = internals.cellHead[anchorCell]
  assert.notEqual(internals.slotNext[slot], slot, 'no self-referential list')

  // The query must terminate and find the neighbour (an entity never sees itself).
  const found = grid.getNearby(neighbour)
  assert.ok(found.includes(entity), 'a query on a never-cleared grid still works')
})
