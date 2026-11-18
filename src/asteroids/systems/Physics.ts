import * as THREE from 'three'
import { Entity } from '../entities/Entity'

export class Physics {
  // Reusable position/velocity buffers: getPosition()/getVelocity() clone a
  // Vector3, and these methods run once per entity per frame (bullets alone can
  // be 1200+), so those clones were pure per-frame garbage.
  private readonly tempPosition = new THREE.Vector3()
  private readonly tempVelocity = new THREE.Vector3()

  public updatePosition(entity: Entity, deltaTime: number) {
    const position = entity.getPositionOut(this.tempPosition)
    const velocity = entity.getVelocityOut(this.tempVelocity)

    position.x += velocity.x * deltaTime
    position.y += velocity.y * deltaTime
    
    entity.setPosition(position)
  }

  // Reusable vector to avoid allocations
  private tempVector = new THREE.Vector3()

  public applyMomentum(entity: Entity, acceleration: THREE.Vector3, deltaTime: number) {
    const velocity = entity.getVelocityOut(this.tempVelocity)
    // Reuse temp vector instead of clone()
    this.tempVector.copy(acceleration).multiplyScalar(deltaTime)
    velocity.add(this.tempVector)
    entity.setVelocity(velocity)
  }

  public wrapScreen(entity: Entity, screenWidth: number, screenHeight: number) {
    // Copy into the shared temp instead of cloning (hot: every entity, every frame)
    const position = entity.getPositionOut(this.tempPosition)
    let wrapped = false

    // Add margin to prevent entities from disappearing at edges
    // Wrap slightly before reaching the actual boundary
    const margin = 1.0 // 1 unit margin

    if (position.x > screenWidth / 2 + margin) {
      position.x = -screenWidth / 2 - margin
      wrapped = true
    } else if (position.x < -screenWidth / 2 - margin) {
      position.x = screenWidth / 2 + margin
      wrapped = true
    }

    if (position.y > screenHeight / 2 + margin) {
      position.y = -screenHeight / 2 - margin
      wrapped = true
    } else if (position.y < -screenHeight / 2 - margin) {
      position.y = screenHeight / 2 + margin
      wrapped = true
    }

    if (wrapped) {
      entity.setPosition(position)
    }
  }

  public limitVelocity(entity: Entity, maxVelocity: number) {
    const velocity = entity.getVelocityOut(this.tempVelocity)
    // Use squared length to avoid sqrt
    const speedSquared = velocity.lengthSq()
    const maxVelocitySquared = maxVelocity * maxVelocity

    if (speedSquared > maxVelocitySquared) {
      // Only normalize when needed (requires sqrt)
      velocity.normalize().multiplyScalar(maxVelocity)
      entity.setVelocity(velocity)
    }
  }
}