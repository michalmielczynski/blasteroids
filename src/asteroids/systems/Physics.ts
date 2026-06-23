import * as THREE from 'three'
import { Entity } from '../entities/Entity'

export class Physics {
  public updatePosition(entity: Entity, deltaTime: number) {
    const position = entity.getPosition()
    const velocity = entity.getVelocity()
    
    position.x += velocity.x * deltaTime
    position.y += velocity.y * deltaTime
    
    entity.setPosition(position)
  }

  // Reusable vector to avoid allocations
  private tempVector = new THREE.Vector3()

  public applyMomentum(entity: Entity, acceleration: THREE.Vector3, deltaTime: number) {
    const velocity = entity.getVelocity()
    // Reuse temp vector instead of clone()
    this.tempVector.copy(acceleration).multiplyScalar(deltaTime)
    velocity.add(this.tempVector)
    entity.setVelocity(velocity)
  }

  public wrapScreen(entity: Entity, screenWidth: number, screenHeight: number) {
    const position = entity.getPosition()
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
    const velocity = entity.getVelocity()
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