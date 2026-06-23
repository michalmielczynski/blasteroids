import * as THREE from 'three'
import { Entity } from '../entities/Entity'

export interface IPoolable extends Entity {
  activate(...args: any[]): void
  deactivate(): void
}

export class ObjectPool<T extends IPoolable> {
  private pool: T[] = []
  private factory: (...args: any[]) => T
  private scene: THREE.Scene

  constructor(factory: (...args: any[]) => T, initialSize: number, scene: THREE.Scene) {
    this.factory = factory
    this.scene = scene

    for (let i = 0; i < initialSize; i++) {
      const entity = this.factory()
      entity.deactivate()
      this.pool.push(entity)
    }
  }

  public acquire(...args: any[]): T {
    let entity: T

    if (this.pool.length > 0) {
      entity = this.pool.pop()!
    } else {
      entity = this.factory()
    }

    entity.activate(...args)
    return entity
  }

  public release(entity: T): void {
    entity.deactivate()
    if (this.scene && this.scene.children.includes(entity.getMesh())) {
      this.scene.remove(entity.getMesh())
    }
    this.pool.push(entity)
  }

  public size(): number {
    return this.pool.length
  }
}
