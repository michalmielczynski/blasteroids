import { Entity } from '../entities/Entity'
import * as THREE from 'three'

export class Collision {
  // Optimized: use squared distance to avoid expensive sqrt
  public checkCollision(a: Entity, b: Entity): boolean {
    const posA = a.getPosition()
    const posB = b.getPosition()
    const radiusA = a.getRadius()
    const radiusB = b.getRadius()

    // Calculate squared distance (avoids sqrt)
    const dx = posA.x - posB.x
    const dy = posA.y - posB.y
    const distanceSquared = dx * dx + dy * dy

    // Compare squared distances
    const radiusSum = radiusA + radiusB
    const radiusSumSquared = radiusSum * radiusSum

    return distanceSquared < radiusSumSquared
  }

  public handleCollision(a: Entity, b: Entity) {
    // This method would handle the response to a collision
    // For now, we're just detecting collisions in the Game class
    // and handling them there based on entity types
  }

  /**
   * Handles elastic collision between two asteroids with realistic physics
   * - Uses mass-based momentum transfer (larger asteroids barely affected)
   * - Separates overlapping objects to prevent sticking
   * - Applies restitution (bounciness) for energy retention
   * - Creates satisfying "billiard ball" physics
   */
  public handleElasticCollision(a: Entity, b: Entity, restitution: number = 0.7): void {
    const posA = a.getPosition()
    const posB = b.getPosition()

    // Calculate collision normal (direction from A to B)
    const dx = posB.x - posA.x
    const dy = posB.y - posA.y
    const distance = Math.sqrt(dx * dx + dy * dy)

    // Prevent division by zero
    if (distance === 0) return

    // Normalize collision normal
    const normalX = dx / distance
    const normalY = dy / distance

    // Separate overlapping objects (push them apart)
    const radiusSum = a.getRadius() + b.getRadius()
    const overlap = radiusSum - distance

    if (overlap > 0) {
      // Check if either entity is a PowerUp - they should separate but not transfer momentum
      const aIsPowerUp = a.constructor.name === 'PowerUp'
      const bIsPowerUp = b.constructor.name === 'PowerUp'

      if (aIsPowerUp || bIsPowerUp) {
        // PowerUp collision: separate but don't apply elastic physics
        // PowerUps should move away from asteroids but maintain their gentle drifting behavior
        
        // Mass based on volume (radius^3) - asteroids are much heavier than powerups
        const massA = Math.pow(a.getRadius(), 3)
        const massB = Math.pow(b.getRadius(), 3)
        const totalMass = massA + massB

        // Push objects apart proportional to their mass (lighter object moves more)
        const separationA = (overlap * massB / totalMass) * 0.5
        const separationB = (overlap * massA / totalMass) * 0.5

        const currentPosA = a.getPosition()
        const currentPosB = b.getPosition()

        a.setPosition(new THREE.Vector3(
          currentPosA.x - normalX * separationA,
          currentPosA.y - normalY * separationA,
          currentPosA.z
        ))

        b.setPosition(new THREE.Vector3(
          currentPosB.x + normalX * separationB,
          currentPosB.y + normalY * separationB,
          currentPosB.z
        ))

        // For powerups, apply a small separation impulse to their magnetic velocity
        // This creates a gentle push away effect without the harsh momentum transfer
        const powerUp = aIsPowerUp ? a : b
        const other = aIsPowerUp ? b : a
        
        if (powerUp.constructor.name === 'PowerUp') {
          // PowerUp gets gentle separation - the position separation above is sufficient
          // The magnetic velocity will naturally handle the gentle drifting behavior
          // No additional force needed - the position separation creates the desired effect
        }
        
        return // Exit early - don't apply elastic physics to powerups
      } else {
        // Regular elastic collision for non-powerup entities (asteroids, etc.)
        // Mass based on volume (radius^3) - larger rocks are much heavier
        const massA = Math.pow(a.getRadius(), 3)
        const massB = Math.pow(b.getRadius(), 3)
        const totalMass = massA + massB

        // Push objects apart proportional to their mass (lighter object moves more)
        const separationA = (overlap * massB / totalMass) * 0.5
        const separationB = (overlap * massA / totalMass) * 0.5

        const currentPosA = a.getPosition()
        const currentPosB = b.getPosition()

        a.setPosition(new THREE.Vector3(
          currentPosA.x - normalX * separationA,
          currentPosA.y - normalY * separationA,
          currentPosA.z
        ))

        b.setPosition(new THREE.Vector3(
          currentPosB.x + normalX * separationB,
          currentPosB.y + normalY * separationB,
          currentPosB.z
        ))
      }
    }

    // Calculate relative velocity
    const velA = a.getVelocity()
    const velB = b.getVelocity()
    const relativeVelX = velA.x - velB.x
    const relativeVelY = velA.y - velB.y

    // Velocity along collision normal (perpendicular to surface)
    const velAlongNormal = relativeVelX * normalX + relativeVelY * normalY

    // Objects already separating? Don't apply impulse
    if (velAlongNormal > 0) return

    // Calculate impulse scalar (momentum transfer)
    const massA = Math.pow(a.getRadius(), 3)
    const massB = Math.pow(b.getRadius(), 3)

    // Elastic collision formula with restitution
    const impulseScalar = (-(1 + restitution) * velAlongNormal) / (1 / massA + 1 / massB)

    // Apply normal impulse (perpendicular bounce)
    const impulseX = impulseScalar * normalX
    const impulseY = impulseScalar * normalY

    // Calculate tangential velocity (parallel to surface - for sliding)
    const tangentX = -normalY
    const tangentY = normalX
    const velAlongTangent = relativeVelX * tangentX + relativeVelY * tangentY

    // Apply friction to tangential velocity (creates sliding effect)
    const frictionCoefficient = 0.3 // Heavy friction - rocks scrape against each other
    const tangentImpulse = velAlongTangent / (1 / massA + 1 / massB) * frictionCoefficient
    const frictionX = tangentImpulse * tangentX
    const frictionY = tangentImpulse * tangentY

    // Update velocities (lighter objects get bigger velocity change)
    // Apply both normal impulse (bounce) and friction (slide)
    const newVelA = new THREE.Vector3(
      velA.x - impulseX / massA - frictionX / massA,
      velA.y - impulseY / massA - frictionY / massA,
      0
    )

    const newVelB = new THREE.Vector3(
      velB.x + impulseX / massB + frictionX / massB,
      velB.y + impulseY / massB + frictionY / massB,
      0
    )

    // Cap maximum velocity after collision to prevent runaway speeds
    const maxSpeed = 8.0 // Reduced max speed - heavy rocks move slowly
    const speedA = Math.sqrt(newVelA.x * newVelA.x + newVelA.y * newVelA.y)
    const speedB = Math.sqrt(newVelB.x * newVelB.x + newVelB.y * newVelB.y)

    if (speedA > maxSpeed) {
      const scale = maxSpeed / speedA
      newVelA.x *= scale
      newVelA.y *= scale
    }

    if (speedB > maxSpeed) {
      const scale = maxSpeed / speedB
      newVelB.x *= scale
      newVelB.y *= scale
    }

    a.setVelocity(newVelA)
    b.setVelocity(newVelB)
  }
}