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

  constructor(factory: (...args: any[]) => T, initialSize: number, scene: THREE.Scene) {
    this.factory = factory
    this.scene = scene

    for (let i = 0; i < initialSize; i++) {
      const entity = this.factory()
      this.pool.push(entity)
    }
  }

  public acquire(...args: any[]): T {
    const entity = this.pool.length > 0 ? this.pool.pop()! : this.factory()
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
    entity.deactivate() // sets mesh.visible = false
    // NOTE: the mesh intentionally stays in the scene (hidden).
    this.pool.push(entity)
  }

  public size(): number {
    return this.pool.length
  }
}
