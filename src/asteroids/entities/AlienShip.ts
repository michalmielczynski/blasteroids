import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'
import { Bullet } from './Bullet'

export class AlienShip extends Entity {
  private difficultyLevel: number // 1-10, increases with waves
  private speed: number = 5
  private rotationSpeed: number = 2
  private lastShotTime: number = 0
  private shootCooldown: number = 2.0 // Base cooldown between shots
  private targetPosition: THREE.Vector3 = new THREE.Vector3()
  private changeDirectionTime: number = 0
  private directionDuration: number = 2.0
  private material!: THREE.MeshPhongMaterial
  private playerPosition: THREE.Vector3 = new THREE.Vector3()
  private avoidanceVector: THREE.Vector3 = new THREE.Vector3()
  private evasionCooldown: number = 0

  // Health/Armor system
  private maxHealth: number = 3
  private currentHealth: number = 3
  private damageFlashTime: number = 0

  // Ram cooldown - backs off after collision
  private ramCooldown: number = 0

  // AI behavior parameters - now focused on helping player
  private aggressiveness: number = 0.3 // 0-1, how often it attacks vs evades
  private accuracy: number = 0.5 // 0-1, shooting accuracy
  private reactionTime: number = 1.0 // Seconds to react to player

  constructor(position: THREE.Vector3, difficultyLevel: number = 1) {
    super()
    this.position.copy(position)
    this.difficultyLevel = Math.min(difficultyLevel, 10)
    this.radius = 0.6

    // Scale AI parameters with difficulty
    this.aggressiveness = 0.2 + (this.difficultyLevel * 0.08) // 0.2 to 1.0
    this.accuracy = 0.3 + (this.difficultyLevel * 0.07) // 0.3 to 1.0
    this.shootCooldown = 3.0 - (this.difficultyLevel * 0.2) // 3.0s to 1.0s
    this.speed = 18 + (this.difficultyLevel * 0.5) // Very fast for ramming: 18 to 23
    this.reactionTime = 1.2 - (this.difficultyLevel * 0.1) // 1.2s to 0.2s

    this.createMesh()
    this.pickNewTarget()
  }

  public bulletPool: import('../systems/ObjectPool').ObjectPool<Bullet> | null = null

  public setBulletPool(pool: import('../systems/ObjectPool').ObjectPool<Bullet> | null): void {
    this.bulletPool = pool
  }

  private createMesh() {
    // Create a visible alien ship with glowing outline and moving lights
    const group = new THREE.Group()

    // Main saucer body - dark but visible with subtle glow
    const discGeometry = new THREE.CylinderGeometry(0.9, 1.1, 0.25, 32)
    const discMaterial = new THREE.MeshPhongMaterial({
      color: 0x330066,  // Dark purple but visible
      emissive: 0x220044, // Subtle purple glow
      emissiveIntensity: 0.3,
      shininess: 100,
      specular: 0x8888ff,
      flatShading: false,
    })
    const disc = new THREE.Mesh(discGeometry, discMaterial)
    disc.rotation.x = Math.PI / 2
    disc.castShadow = true
    disc.receiveShadow = true
    group.add(disc)

    // Glowing edge ring - makes the ship outline visible
    const edgeRingGeometry = new THREE.TorusGeometry(1.0, 0.08, 12, 32)
    const edgeRingMaterial = new THREE.MeshBasicMaterial({
      color: 0x00ffff,
      transparent: true,
      opacity: 0.8,
    })
    const edgeRing = new THREE.Mesh(edgeRingGeometry, edgeRingMaterial)
    edgeRing.rotation.x = Math.PI / 2
    group.add(edgeRing)
    group.userData.edgeRing = edgeRing

    // Top dome light - bright cyan center
    const domeGeometry = new THREE.SphereGeometry(0.25, 16, 16)
    const domeMaterial = new THREE.MeshBasicMaterial({
      color: 0x00ffff,
      transparent: true,
      opacity: 0.9,
    })
    const dome = new THREE.Mesh(domeGeometry, domeMaterial)
    dome.position.y = 0.2
    group.add(dome)
    group.userData.dome = dome

    // Thrust particle trail - visible when moving
    const trailGeometry = new THREE.SphereGeometry(0.1, 8, 8)
    const trails = []
    for (let i = 0; i < 6; i++) {
      const trailMaterial = new THREE.MeshBasicMaterial({
        color: 0xff6600,
        transparent: true,
        opacity: 0,
      })
      const trail = new THREE.Mesh(trailGeometry, trailMaterial)
      trail.userData.index = i
      trail.userData.offset = 0
      group.add(trail)
      trails.push(trail)
    }
    group.userData.trails = trails

    // Weapon ports - visible glowing spots
    const portGeometry = new THREE.SphereGeometry(0.12, 12, 12)
    const ports = []
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI * 2) / 4
      const portMaterial = new THREE.MeshBasicMaterial({
        color: 0xff0000,
        transparent: true,
        opacity: 0.8,
      })
      const port = new THREE.Mesh(portGeometry, portMaterial)
      port.position.x = Math.cos(angle) * 0.7
      port.position.z = Math.sin(angle) * 0.7
      port.position.y = -0.15
      group.add(port)
      ports.push(port)
    }
    group.userData.ports = ports

    // Point lights for illumination
    const topLight = new THREE.PointLight(0x00ffff, 1.5, 5)
    topLight.position.y = 0.3
    group.add(topLight)
    group.userData.topLight = topLight

    const bottomLight = new THREE.PointLight(0xff3300, 0.8, 4)
    bottomLight.position.y = -0.3
    group.add(bottomLight)
    group.userData.bottomLight = bottomLight

    // Store material references
    this.material = discMaterial
    group.userData.edgeRingMaterial = edgeRingMaterial
    group.userData.domeMaterial = domeMaterial

    this.mesh = group
    // Disable frustum culling: objects may spawn at playfield edges (80x60) while camera viewport is much smaller (30x20) — they'd never render until moving into view
    this.mesh.frustumCulled = false
    this.mesh.position.copy(this.position)
  }

  private pickNewTarget() {
    // Pick a random position to move towards
    const angle = Math.random() * Math.PI * 2
    const distance = 5 + Math.random() * 10

    this.targetPosition.set(
      Math.cos(angle) * distance,
      Math.sin(angle) * distance,
      0
    )

    this.directionDuration = 1.5 + Math.random() * 2.5
    this.changeDirectionTime = 0
  }

  public update(deltaTime: number, playerPosition: THREE.Vector3, asteroidPositions: THREE.Vector3[] = [], playfieldWidth: number = 100, playfieldHeight: number = 100, otherAlienPositions: THREE.Vector3[] = []): Bullet | null {
    const currentTime = performance.now() / 1000

    // Store player position
    this.playerPosition.copy(playerPosition)

    // Update timers
    this.changeDirectionTime += deltaTime
    this.evasionCooldown -= deltaTime
    this.damageFlashTime = Math.max(0, this.damageFlashTime - deltaTime)
    this.ramCooldown = Math.max(0, this.ramCooldown - deltaTime)

    // PRIMARY BEHAVIOR: Find and push asteroids toward player
    // This takes priority over everything else!
    let primaryMovement = new THREE.Vector3(0, 0, 0)

    if (asteroidPositions.length > 0) {
      // Find the closest asteroid
      let closestAsteroid: THREE.Vector3 | null = null
      let closestDistance = Infinity

      for (const asteroidPos of asteroidPositions) {
        const distance = this.position.distanceTo(asteroidPos)
        if (distance < closestDistance) {
          closestDistance = distance
          closestAsteroid = asteroidPos
        }
      }

      // ALWAYS move toward the closest asteroid - no cooldowns, no hesitation!
      if (closestAsteroid) {
        // Simple, direct approach: just go straight to the asteroid and hit it
        // The faster we move, the harder we push!
        const direction = new THREE.Vector3()
          .subVectors(closestAsteroid, this.position)
          .normalize()
          .multiplyScalar(this.speed * 2.5) // Very aggressive speed multiplier

        primaryMovement.copy(direction)
      }
    } else {
      // No asteroids - move toward player to stay nearby
      const direction = new THREE.Vector3()
        .subVectors(playerPosition, this.position)
        .normalize()
        .multiplyScalar(this.speed * 0.8)
      primaryMovement.copy(direction)
    }

    // SECONDARY BEHAVIOR: Edge avoidance (only if at edge)
    const edgeMargin = 6.0
    const halfWidth = playfieldWidth / 2
    const halfHeight = playfieldHeight / 2
    let edgeForce = new THREE.Vector3(0, 0, 0)

    if (this.position.x < -halfWidth + edgeMargin) {
      edgeForce.x = 1.0
    } else if (this.position.x > halfWidth - edgeMargin) {
      edgeForce.x = -1.0
    }
    if (this.position.y < -halfHeight + edgeMargin) {
      edgeForce.y = 1.0
    } else if (this.position.y > halfHeight - edgeMargin) {
      edgeForce.y = -1.0
    }
    if (edgeForce.length() > 0) {
      edgeForce.normalize().multiplyScalar(this.speed * 0.8)
    }

    // TERTIARY BEHAVIOR: Alien separation (only if very close)
    const separationDistance = 3.0
    let separationForce = new THREE.Vector3(0, 0, 0)
    for (const otherAlienPos of otherAlienPositions) {
      const distance = this.position.distanceTo(otherAlienPos)
      if (distance < separationDistance && distance > 0.1) {
        const awayVector = new THREE.Vector3()
          .subVectors(this.position, otherAlienPos)
          .normalize()
        const strength = (separationDistance - distance) / separationDistance
        separationForce.add(awayVector.multiplyScalar(strength))
      }
    }
    if (separationForce.length() > 0) {
      separationForce.normalize().multiplyScalar(this.speed * 0.5)
    }

    // Combine all forces with PRIMARY movement being dominant
    const combinedForce = primaryMovement
      .add(edgeForce.multiplyScalar(0.3))  // Edge is only 30% influence
      .add(separationForce.multiplyScalar(0.2))  // Separation is only 20% influence

    this.velocity.add(combinedForce.multiplyScalar(deltaTime))

    // Less damping - maintain momentum for aggressive pushing!
    this.velocity.multiplyScalar(0.96)

    // Apply velocity
    this.position.add(this.velocity.clone().multiplyScalar(deltaTime))

    // Rotate to face movement direction (smooth rotation)
    if (this.velocity.length() > 0.1) {
      const targetRotation = Math.atan2(-this.velocity.x, this.velocity.y)
      const rotationDiff = targetRotation - this.rotation

      // Normalize rotation difference to -PI to PI
      let normalizedDiff = rotationDiff
      if (normalizedDiff > Math.PI) normalizedDiff -= Math.PI * 2
      if (normalizedDiff < -Math.PI) normalizedDiff += Math.PI * 2

      this.rotation += normalizedDiff * this.rotationSpeed * deltaTime
    }

    // NO LONGER SHOOTS - alien is now helpful!

    // Update mesh position
    this.mesh.position.copy(this.position)

    // Rotate the entire ship to face movement direction
    this.mesh.rotation.z = this.rotation

    // Calculate movement intensity
    const velocityMagnitude = this.velocity.length()
    const moveIntensity = Math.min(velocityMagnitude / this.speed, 1.0)

    // Body glow pulse - flash red when damaged
    const bodyPulse = Math.sin(currentTime * 2) * 0.2 + 0.8
    if (this.damageFlashTime > 0) {
      // Flash red when damaged
      this.material.emissive.setHex(0xff0000)
      this.material.emissiveIntensity = 0.8
    } else {
      // Normal purple glow, intensity based on health
      this.material.emissive.setHex(0x220044)
      const healthRatio = this.currentHealth / this.maxHealth
      this.material.emissiveIntensity = (0.2 + bodyPulse * 0.3) * healthRatio
    }

    // Edge ring - rotates and pulses
    const edgeRing = this.mesh.userData.edgeRing
    if (edgeRing) {
      edgeRing.rotation.z += deltaTime * 2.0
      const edgePulse = Math.sin(currentTime * 3) * 0.3 + 0.7
      const material = edgeRing.material as THREE.MeshBasicMaterial
      material.opacity = edgePulse * 0.8
    }

    // Dome - breathing pulse
    const dome = this.mesh.userData.dome
    if (dome) {
      const domePulse = Math.sin(currentTime * 4) * 0.3 + 0.7
      const material = dome.material as THREE.MeshBasicMaterial
      material.opacity = domePulse
      const scale = 1.0 + Math.sin(currentTime * 4) * 0.1
      dome.scale.set(scale, scale, scale)
    }

    // Weapon ports - alternating pulse
    const ports = this.mesh.userData.ports
    if (ports) {
      ports.forEach((port: THREE.Mesh, index: number) => {
        const portPulse = Math.sin(currentTime * 5 + index * Math.PI / 2) * 0.4 + 0.6
        const material = port.material as THREE.MeshBasicMaterial
        material.opacity = portPulse * 0.8
        const scale = 1.0 + portPulse * 0.2
        port.scale.set(scale, scale, scale)
      })
    }

    // Trail particles - follow behind ship when moving
    const trails = this.mesh.userData.trails
    if (trails && moveIntensity > 0.1) {
      trails.forEach((trail: THREE.Mesh, index: number) => {
        // Position trail particles behind the ship based on velocity
        const backDir = new THREE.Vector3(
          -Math.sin(-this.rotation),
          -Math.cos(-this.rotation),
          0
        )
        const spacing = 0.3 + index * 0.2
        trail.position.copy(backDir.multiplyScalar(spacing))

        // Fade out based on distance
        const material = trail.material as THREE.MeshBasicMaterial
        const fadeFactor = 1.0 - (index / 6)
        const trailPulse = Math.sin(currentTime * 10 + index) * 0.3 + 0.7
        material.opacity = moveIntensity * fadeFactor * trailPulse * 0.8
      })
    } else if (trails) {
      // Hide trails when not moving
      trails.forEach((trail: THREE.Mesh) => {
        const material = trail.material as THREE.MeshBasicMaterial
        material.opacity = 0
      })
    }

    // Point lights
    const topLight = this.mesh.userData.topLight
    if (topLight) {
      const lightPulse = Math.sin(currentTime * 3) * 0.4 + 0.6
      topLight.intensity = 1.0 + lightPulse * 1.0
    }

    const bottomLight = this.mesh.userData.bottomLight
    if (bottomLight) {
      const lightPulse = Math.sin(currentTime * 4 + Math.PI) * 0.5 + 0.5
      bottomLight.intensity = (0.5 + moveIntensity * 0.5) * (0.5 + lightPulse * 1.0)
    }

    return null
  }

  private evadePlayer(deltaTime: number, playerPosition: THREE.Vector3) {
    // Move away from player
    const awayVector = new THREE.Vector3()
      .subVectors(this.position, playerPosition)
      .normalize()
      .multiplyScalar(this.speed * 1.5)

    this.velocity.add(awayVector.multiplyScalar(deltaTime))
    this.evasionCooldown = 1.0
  }

  private orbitPlayer(deltaTime: number, playerPosition: THREE.Vector3) {
    // Calculate orbital movement around player
    const toPlayer = new THREE.Vector3().subVectors(playerPosition, this.position)
    const distance = toPlayer.length()
    const desiredDistance = 10 + this.difficultyLevel

    // Tangent vector for orbiting (perpendicular to toPlayer)
    const tangent = new THREE.Vector3(-toPlayer.y, toPlayer.x, 0).normalize()

    // Move towards/away to maintain distance
    const distanceError = distance - desiredDistance
    const radialForce = toPlayer.normalize().multiplyScalar(distanceError * 0.5)

    // Combine orbital and radial movement
    const orbitForce = tangent.multiplyScalar(this.speed * 0.8)
    const force = orbitForce.add(radialForce)

    this.velocity.add(force.multiplyScalar(deltaTime))
  }

  private moveTowards(deltaTime: number, target: THREE.Vector3) {
    // Move towards target position
    const direction = new THREE.Vector3()
      .subVectors(target, this.position)
      .normalize()
      .multiplyScalar(this.speed)

    this.velocity.add(direction.multiplyScalar(deltaTime))
  }

  private avoidAsteroids(deltaTime: number, asteroidPositions: THREE.Vector3[]) {
    this.avoidanceVector.set(0, 0, 0)

    for (const asteroidPos of asteroidPositions) {
      const distance = this.position.distanceTo(asteroidPos)
      if (distance < 5) {
        // Push away from nearby asteroids
        const away = new THREE.Vector3()
          .subVectors(this.position, asteroidPos)
          .normalize()
          .multiplyScalar((5 - distance) * 2)

        this.avoidanceVector.add(away)
      }
    }

    if (this.avoidanceVector.length() > 0) {
      this.velocity.add(this.avoidanceVector.multiplyScalar(deltaTime))
    }
  }

  private shoot(playerPosition: THREE.Vector3): Bullet | null {
    // Calculate shooting direction with accuracy modifier
    const toPlayer = new THREE.Vector3()
      .subVectors(playerPosition, this.position)
      .normalize()

    // Add inaccuracy based on difficulty (less accurate at lower levels)
    const inaccuracy = (1 - this.accuracy) * 0.5
    const randomAngle = (Math.random() - 0.5) * inaccuracy

    const rotatedDirection = new THREE.Vector3(
      toPlayer.x * Math.cos(randomAngle) - toPlayer.y * Math.sin(randomAngle),
      toPlayer.x * Math.sin(randomAngle) + toPlayer.y * Math.cos(randomAngle),
      0
    )

    // Calculate rotation from direction
    const rotation = Math.atan2(-rotatedDirection.x, rotatedDirection.y)

    // Create bullet from ship's position
    if (!this.bulletPool) {
      return null
    }

    const bulletPosition = this.position.clone()
    // Alien bullets are MUCH slower - 6 speed vs player's 15
    const bullet = this.bulletPool.acquire(bulletPosition, rotation, 0xff0000, 0, 6) // Red alien bullets, slow speed, no long range

    return bullet
  }

  public getDifficultyLevel(): number {
    return this.difficultyLevel
  }

  // Damage the alien - returns true if still alive, false if destroyed
  public takeDamage(): boolean {
    this.currentHealth--
    this.damageFlashTime = 0.3 // Flash for 0.3 seconds
    return this.currentHealth > 0
  }

  public getCurrentHealth(): number {
    return this.currentHealth
  }

  public getMaxHealth(): number {
    return this.maxHealth
  }

  public isDead(): boolean {
    return this.currentHealth <= 0
  }

  // Set ram cooldown after collision (alien backs off to build momentum)
  public triggerRamCooldown(): void {
    this.ramCooldown = 0.5 // Back off for 0.5 seconds
  }

  public getType(): EntityType {
    return 'alien'
  }
}
