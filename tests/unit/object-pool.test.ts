// Unit tests for src/asteroids/systems/ObjectPool.ts
//
// The pool is hot-path code: pooled meshes are added to the scene once and later
// only have `visible` toggled, and a WeakSet guards against double release (a
// real historical bug where the same instance ended up in the pool twice and
// two owners shared one entity). These tests pin that contract with a tiny fake
// poolable entity plus one end-to-end-ish check with a real Bullet + THREE.Scene.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { ObjectPool } from '../../src/asteroids/systems/ObjectPool'
import { Entity, type EntityType } from '../../src/asteroids/entities/Entity'
import { Bullet } from '../../src/asteroids/entities/Bullet'

/**
 * Minimal poolable entity mirroring Bullet's relevant contract:
 * - a mesh exists eagerly (so scene membership can be asserted),
 * - activate() records its args but deliberately does NOT restore visibility
 *   (Bullet.activate behaves the same way; the pool is responsible for that),
 * - deactivate() hides the mesh.
 */
class FakePoolable extends Entity {
  public readonly id: number
  public activateArgs: any[][] = []
  public deactivateCount = 0

  constructor(id: number) {
    super()
    this.id = id
    this.mesh = new THREE.Mesh()
  }

  public activate(...args: any[]): void {
    this.activateArgs.push(args)
  }

  public deactivate(): void {
    this.deactivateCount++
    this.mesh.visible = false
  }

  public update(): void {}

  public getType(): EntityType {
    return 'bullet'
  }
}

/** Factory + call recorder. Pool passes NO args to the factory (see notes). */
function makeFakeFactory() {
  const calls: any[][] = []
  let nextId = 1
  const factory = (...args: any[]): FakePoolable => {
    calls.push(args)
    return new FakePoolable(nextId++)
  }
  return { factory, calls }
}

test('constructor pre-warms initialSize instances without activating or adding them to the scene', () => {
  const scene = new THREE.Scene()
  const { factory, calls } = makeFakeFactory()
  const pool = new ObjectPool<FakePoolable>(factory, 3, scene)

  assert.equal(calls.length, 3)
  assert.equal(pool.size(), 3)
  // Pre-warmed meshes are NOT scene members until acquire() (avoids scene churn
  // for pool slots that may never be used).
  assert.equal(scene.children.length, 0)
  for (const call of calls) assert.deepEqual(call, [])
})

test('acquire() pops a pre-warmed instance, forwards args to activate() and adds the mesh to the scene', () => {
  const scene = new THREE.Scene()
  const { factory, calls } = makeFakeFactory()
  const pool = new ObjectPool<FakePoolable>(factory, 2, scene)

  const entity = pool.acquire(10, 'x')

  assert.equal(pool.size(), 1)
  assert.equal(calls.length, 2, 'acquire must reuse a pre-warmed slot, not call the factory')
  assert.equal(entity.id, 2, 'pop() takes the most recently pre-warmed instance')
  assert.deepEqual(entity.activateArgs, [[10, 'x']])
  assert.equal(entity.getMesh().parent, scene)
  assert.equal(entity.getMesh().visible, true)
  assert.equal(scene.children.length, 1)
})

test('acquire() on an empty pool builds a new instance via the factory and still adds its mesh', () => {
  const scene = new THREE.Scene()
  const { factory, calls } = makeFakeFactory()
  const pool = new ObjectPool<FakePoolable>(factory, 0, scene)

  assert.equal(pool.size(), 0)
  assert.equal(calls.length, 0)

  const entity = pool.acquire('only')

  assert.equal(calls.length, 1)
  assert.equal(entity.id, 1)
  assert.deepEqual(entity.activateArgs, [['only']])
  assert.equal(entity.getMesh().parent, scene)
  assert.equal(entity.getMesh().visible, true)
  assert.equal(pool.size(), 0)
})

test('acquire() beyond the pre-warmed size creates a fresh instance via the factory', () => {
  const scene = new THREE.Scene()
  const { factory, calls } = makeFakeFactory()
  const pool = new ObjectPool<FakePoolable>(factory, 1, scene)

  const first = pool.acquire()
  assert.equal(calls.length, 1)
  assert.equal(pool.size(), 0)

  const second = pool.acquire()

  assert.equal(calls.length, 2, 'second acquire must fall back to the factory')
  assert.notEqual(second, first)
  assert.equal(second.id, 2)
  assert.equal(second.getMesh().parent, scene)
  assert.equal(scene.children.length, 2)
})

test('release() deactivates the entity, keeps its mesh in the scene and returns it to the pool', () => {
  const scene = new THREE.Scene()
  const { factory, calls } = makeFakeFactory()
  const pool = new ObjectPool<FakePoolable>(factory, 1, scene)

  const entity = pool.acquire()
  const mesh = entity.getMesh()
  assert.equal(pool.size(), 0)

  pool.release(entity)

  assert.equal(entity.deactivateCount, 1)
  assert.equal(pool.size(), 1)
  assert.equal(mesh.visible, false)
  // Performance contract: release() never touches the scene graph.
  assert.equal(mesh.parent, scene)
  assert.equal(scene.children.length, 1)
  assert.equal(calls.length, 1)
})

test('double release() of the same instance is a no-op (regression guard)', () => {
  const scene = new THREE.Scene()
  const { factory } = makeFakeFactory()
  const pool = new ObjectPool<FakePoolable>(factory, 2, scene)

  const entity = pool.acquire()
  pool.release(entity)
  assert.equal(pool.size(), 2)

  pool.release(entity) // must not push the instance twice

  assert.equal(pool.size(), 2, 'second release must not grow the free list')
  assert.equal(entity.deactivateCount, 1, 'second release must not deactivate again')

  // The real symptom of the old bug: two acquires handing out the SAME entity.
  const a = pool.acquire()
  const b = pool.acquire()
  assert.notEqual(a, b)
  assert.equal(pool.size(), 0)
})

test('a recycled entity becomes visible again on acquire without being re-added to the scene', () => {
  const scene = new THREE.Scene()
  const { factory } = makeFakeFactory()
  const pool = new ObjectPool<FakePoolable>(factory, 1, scene)

  const entity = pool.acquire()
  const mesh = entity.getMesh()
  pool.release(entity)
  assert.equal(mesh.visible, false)

  const again = pool.acquire()
  assert.equal(again, entity)
  assert.equal(again.getMesh().visible, true, 'pool must restore visibility that deactivate() turned off')
  assert.equal(again.activateArgs.length, 2)
  assert.equal(mesh.parent, scene)
  assert.equal(scene.children.length, 1, 'mesh must be added exactly once')
})

test('acquire/release cycles reuse the high-water mark without growing the factory count', () => {
  const scene = new THREE.Scene()
  const { factory, calls } = makeFakeFactory()
  const pool = new ObjectPool<FakePoolable>(factory, 1, scene)

  const a = pool.acquire()
  const b = pool.acquire() // grows to 2
  assert.equal(calls.length, 2)

  pool.release(a)
  pool.release(b)
  assert.equal(pool.size(), 2)

  const c = pool.acquire()
  const d = pool.acquire()
  assert.equal(calls.length, 2, 'released instances must be reused')
  assert.deepEqual(new Set([c.id, d.id]), new Set([1, 2]))
  assert.equal(scene.children.length, 2)
})

test('real Bullet through the pool: scene membership, visibility and lifecycle survive recycling', () => {
  const scene = new THREE.Scene()
  const pool = new ObjectPool<Bullet>(() => new Bullet(), 1, scene)

  const bullet = pool.acquire(new THREE.Vector3(1, 2, 0), 0, 0x00ff00)
  const mesh = bullet.getMesh() as THREE.Mesh
  assert.ok(mesh instanceof THREE.Mesh)
  assert.equal(mesh.parent, scene)
  assert.equal(mesh.visible, true)
  assert.deepEqual(bullet.getPosition().toArray(), [1, 2, 0])
  assert.equal(bullet.getAge(), 0)
  assert.equal(scene.children.length, 1)

  pool.release(bullet)
  assert.equal(mesh.visible, false)
  assert.equal(mesh.parent, scene, 'released bullet mesh stays in the scene')
  assert.equal(pool.size(), 1)

  const recycled = pool.acquire(new THREE.Vector3(5, 5, 0), 0)
  assert.equal(recycled, bullet)
  assert.equal(mesh.visible, true)
  assert.deepEqual(recycled.getPosition().toArray(), [5, 5, 0])
  assert.equal(scene.children.length, 1, 'recycled mesh must not be added twice')

  // Rotation 0 -> velocity (0, 15); step it to prove the recycled bullet updates.
  recycled.update(0.1)
  assert.equal(recycled.getPosition().x, 5)
  assert.ok(Math.abs(recycled.getPosition().y - 6.5) < 1e-9, `expected y=6.5, got ${recycled.getPosition().y}`)
  assert.equal(recycled.getAge(), 0.1)
})

test('re-acquiring a released Bullet repaints its material and resets its age', () => {
  const scene = new THREE.Scene()
  const pool = new ObjectPool<Bullet>(() => new Bullet(), 1, scene)

  const bullet = pool.acquire(new THREE.Vector3(0, 0, 0), 0, 0x00ff00)
  // Why internals: colour/opacity live on the per-instance material, which the
  // pool reuses. A recycled bullet keeping the previous colour is exactly the
  // kind of visual regression this pins, and there is no public accessor.
  const material = (bullet as any).material as THREE.MeshPhongMaterial
  assert.equal(material.color.getHex(), 0x00ff00)

  pool.release(bullet)
  // deactivate() parks the bullet as dead; a later acquire must bring it back.
  assert.equal(bullet.getAge(), Infinity)

  const recycled = pool.acquire(new THREE.Vector3(0, 0, 0), 0, 0xff0000)
  assert.equal(recycled, bullet)
  assert.equal((recycled as any).material.color.getHex(), 0xff0000)
  assert.equal((recycled as any).material.opacity, 1)
  assert.equal(recycled.getAge(), 0)
  assert.equal((recycled.getMesh() as THREE.Mesh).visible, true)
  assert.equal(scene.children.length, 1)
})
