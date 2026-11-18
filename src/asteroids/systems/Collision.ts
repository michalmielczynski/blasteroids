import { Entity } from '../entities/Entity'
import * as THREE from 'three'

export class Collision {
  // Reused temps: checkCollision is the hottest function in the game
  // (one call per candidate pair per frame); getPosition() clones would
  // allocate two Vector3s per call
  private readonly tmpPosA = new THREE.Vector3()
  private readonly tmpPosB = new THREE.Vector3()
  // Reused response buffers: handleElasticCollision used to allocate up to 10
  // Vector3s per colliding pair (position clones + separated positions + new
  // velocities) — asteroid-rich waves call it dozens of times per frame.
  private readonly tmpNewVelA = new THREE.Vector3()
  private readonly tmpNewVelB = new THREE.Vector3()
  // getVelocity() clones a Vector3 per call; this runs per colliding pair.
  private readonly tmpVelA = new THREE.Vector3()
  private readonly tmpVelB = new THREE.Vector3()

  // Optimized: use squared distance to avoid expensive sqrt
  public checkCollision(a: Entity, b: Entity): boolean {
    const posA = a.getPositionOut(this.tmpPosA)
    const posB = b.getPositionOut(this.tmpPosB)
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
    const posA = a.getPositionOut(this.tmpPosA)
    const posB = b.getPositionOut(this.tmpPosB)

    // Calculate collision normal (direction from A to B)
    const dx = posB.x - posA.x
    const dy = posB.y - posA.y
    const distance = Math.sqrt(dx * dx + dy * dy)

    // Prevent division by zero
    if (distance === 0) return

    // Normalize collision normal
    const normalX = dx / distance
    const normalY = dy / distance

    // Masses (∝ volume) computed once instead of up to four Math.pow calls
    const radiusA = a.getRadius()
    const radiusB = b.getRadius()
    const massA = radiusA * radiusA * radiusA
    const massB = radiusB * radiusB * radiusB

    // Separate overlapping objects (push them apart)
    const radiusSum = radiusA + radiusB
    const overlap = radiusSum - distance

    if (overlap > 0) {
      // Mass based on volume (radius^3) - asteroids are much heavier than powerups
      const totalMass = massA + massB

      // Push objects apart proportional to their mass (lighter object moves more)
      const separationA = (overlap * massB / totalMass) * 0.5
      const separationB = (overlap * massA / totalMass) * 0.5

      posA.x -= normalX * separationA
      posA.y -= normalY * separationA
      a.setPosition(posA)

      posB.x += normalX * separationB
      posB.y += normalY * separationB
      b.setPosition(posB)

      // PowerUps separate but do not exchange momentum — keep their gentle drift.
      if (a.getType() === 'powerUp' || b.getType() === 'powerUp') return
    }

    // Calculate relative velocity (zero-allocation accessors — per colliding pair)
    const velA = a.getVelocityOut(this.tmpVelA)
    const velB = b.getVelocityOut(this.tmpVelB)
    const relativeVelX = velA.x - velB.x
    const relativeVelY = velA.y - velB.y

    // Velocity along collision normal (perpendicular to surface).
    // `relativeVel` is (velA - velB) and the normal points from A to B, so a
    // POSITIVE value means the two bodies are closing in on each other.
    const velAlongNormal = relativeVelX * normalX + relativeVelY * normalY

    // Already separating? Then there is nothing to bounce.
    if (velAlongNormal < 0) return

    // Calculate impulse scalar (momentum transfer)
    // (masses already computed above)
    // NOTE: with rel = velA - velB and n = A→B, the standard impulse becomes
    // +((1+e) * rel·n) / (1/mA + 1/mB). This used to be negated, which sent the
    // impulse to separating pairs and made collisions create energy.
    const impulseScalar = ((1 + restitution) * velAlongNormal) / (1 / massA + 1 / massB)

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
    // (reused buffers — this method runs for every colliding pair in a wave)
    const newVelA = this.tmpNewVelA.set(
      velA.x - impulseX / massA - frictionX / massA,
      velA.y - impulseY / massA - frictionY / massA,
      0
    )

    const newVelB = this.tmpNewVelB.set(
      velB.x + impulseX / massB + frictionX / massB,
      velB.y + impulseY / massB + frictionY / massB,
      0
    )

    // Cap maximum velocity after collision to prevent runaway speeds
    const maxSpeed = 8.0 // Reduced max speed - heavy rocks move slowly
    const maxSpeedSquared = maxSpeed * maxSpeed
    const speedASquared = newVelA.x * newVelA.x + newVelA.y * newVelA.y
    const speedBSquared = newVelB.x * newVelB.x + newVelB.y * newVelB.y

    if (speedASquared > maxSpeedSquared) {
      const scale = maxSpeed / Math.sqrt(speedASquared)
      newVelA.x *= scale
      newVelA.y *= scale
    }

    if (speedBSquared > maxSpeedSquared) {
      const scale = maxSpeed / Math.sqrt(speedBSquared)
      newVelB.x *= scale
      newVelB.y *= scale
    }

    a.setVelocity(newVelA)
    b.setVelocity(newVelB)
  }
}