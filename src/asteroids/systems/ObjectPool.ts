import * as THREE from 'three'
import { Entity } from '../entities/Entity'

export interface IPoolable extends Entity {
  activate(...args: any[]): void
  deactivate(): void
}

/**
 * Object pool for frequently spawned entities (bullets, torpedoes, bombs, ...).
 *
 * Performance rewrite: pooled meshes are added to the scene once (on first
 * acquire) and stay there; release() only flips visibility off instead of
 * removing the mesh (the old version ran scene.children.includes() — an O(n)
 * scan of the whole scene — on every release, plus scene-graph add/remove
 * churn on every shot).
 */
export class ObjectPool<T extends IPoolable> {
  private pool: T[] = []
  private factory: (...args: any[]) => T
  private scene: THREE.Scene
  // Guards against double release: without it a second release() pushes the
  // same instance into the pool twice and two acquire() calls later hand the
  // SAME entity to two owners (one deactivates/teleports the other).
  private readonly released = new WeakSet<T>()

  constructor(factory: (...args: any[]) => T, initialSize: number, scene: THREE.Scene) {
    this.factory = factory
    this.scene = scene

    for (let i = 0; i < initialSize; i++) {
      const entity = this.factory()
      this.released.add(entity) // pre-warmed instances are already "in the pool"
      this.pool.push(entity)
    }
  }

  public acquire(...args: any[]): T {
    const entity = this.pool.length > 0 ? this.pool.pop()! : this.factory()
    this.released.delete(entity)
    entity.activate(...args)

    // Keep the mesh in the scene permanently (visibility toggled below) to
    // avoid scene-graph churn. Meshes are created lazily by activate().
    const mesh = entity.getMesh()
    if (mesh) {
      if (this.scene && !mesh.parent) {
        this.scene.add(mesh)
      }
      // activate() does not restore visibility, so a reused bullet would stay
      // hidden after its first release; make it visible explicitly.
      mesh.visible = true
    }
    return entity
  }

  public release(entity: T): void {
    if (this.released.has(entity)) return // already in the pool — never duplicate
    this.released.add(entity)
    entity.deactivate() // sets mesh.visible = false
    // NOTE: the mesh intentionally stays in the scene (hidden).
    this.pool.push(entity)
  }

  public size(): number {
    return this.pool.length
  }
}
