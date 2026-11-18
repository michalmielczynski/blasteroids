import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Entity, type EntityType } from './Entity'
import { Bullet } from './Bullet'

// Batching note: a ship used to build 13 Meshes (disc, ring, dome, four weapon
// ports, six exhaust puffs). Each Mesh is a draw call, and the ports/puffs also
// carried their own materials. The repeated parts are now merged into single
// BufferGeometries ONCE at module load. This is a fixed module-level table, not
// a Map keyed by wave/level, so it cannot grow as the game progresses.

/**
 * Four weapon-port spheres merged into one geometry (same bolt positions as the
 * old per-port meshes). Built once at module load so a spawn only allocates one
 * Mesh instead of four.
 */
function buildAlienPortGeometry(): THREE.BufferGeometry {
  const template = new THREE.SphereGeometry(0.12, 12, 12)
  const ports: THREE.BufferGeometry[] = []
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI * 2) / 4
    const geometry = template.clone()
    geometry.translate(Math.cos(angle) * 0.7, -0.15, Math.sin(angle) * 0.7)
    ports.push(geometry)
  }
  const merged = mergeGeometries(ports, false)
  if (!merged) {
    // mergeGeometries only returns null for incompatible attribute sets; all
    // four inputs are clones of the same SphereGeometry, so this is impossible.
    throw new Error('Failed to merge alien weapon-port geometries')
  }
  return merged
}

/**
 * Write a uniform per-vertex alpha into a geometry's colour attribute. itemSize
 * 4 switches three to its vertexAlphas shader path, so one material can carry
 * several opacity levels that used to need one material per mesh.
 */
function setVertexAlpha(geometry: THREE.BufferGeometry, alpha: number): void {
  const vertexCount = geometry.attributes.position.count
  const colors = new Float32Array(vertexCount * 4)
  for (let v = 0; v < vertexCount; v++) {
    const offset = v * 4
    colors[offset] = 1
    colors[offset + 1] = 1
    colors[offset + 2] = 1
    colors[offset + 3] = alpha
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4))
}

/**
 * The cyan edge ring and the top dome merged into ONE "decor" mesh. Both are
 * unlit, clock-pulsed glows that never move relative to the ship, so a second
 * mesh/material for the dome bought nothing. The ring's old tilt
 * (rotation.x = PI/2) is baked in; its per-frame rotation.z was a spin about
 * its own symmetry axis (invisible) and is dropped. The dome's +-10% scale
 * breathing is dropped too - the opacity pulse that made it glow remains.
 */
function buildAlienDecorGeometry(): THREE.BufferGeometry {
  const ring = new THREE.TorusGeometry(1.0, 0.08, 12, 32)
  ring.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2))
  const dome = new THREE.SphereGeometry(0.25, 16, 16)
  dome.translate(0, 0.2, 0)
  // Old opacity spans: ring = 0.8 * pulse, dome = 1.0 * pulse.
  setVertexAlpha(ring, 0.8)
  setVertexAlpha(dome, 1.0)
  const merged = mergeGeometries([ring, dome], false)
  if (!merged) {
    throw new Error('Failed to merge alien decor geometries')
  }
  return merged
}

/**
 * Six exhaust puffs merged into one geometry. The per-puff fade that used to
 * live in six separate material opacities is baked into the vertex alpha
 * channel (itemSize 4 => three's vertexAlphas path), so ONE material can carry
 * the whole trail. Puffs are baked 0.2 apart along +X; createMesh()/update()
 * place and rotate this single mesh so every puff keeps its old world position.
 */
function buildAlienTrailGeometry(): THREE.BufferGeometry {
  const template = new THREE.SphereGeometry(0.1, 8, 8)
  const puffs: THREE.BufferGeometry[] = []
  for (let i = 0; i < 6; i++) {
    const geometry = template.clone()
    geometry.translate(0.2 * i, 0, 0)
    setVertexAlpha(geometry, 1 - i / 6) // same per-puff fade the materials encoded
    puffs.push(geometry)
  }
  const merged = mergeGeometries(puffs, false)
  if (!merged) {
    throw new Error('Failed to merge alien trail geometries')
  }
  return merged
}

// Every alien ship uses the same silhouette, so the geometry is created once and
// shared. The decor and weapon-port materials are driven purely by the global
// clock (never by this ship's own state), so one instance per material is enough;
// the disc material (health-driven emissive flash) and the trail material
// (velocity-driven opacity) must stay per ship.
const ALIEN_GEOMETRY = {
  disc: new THREE.CylinderGeometry(0.9, 1.1, 0.25, 32),
  decor: buildAlienDecorGeometry(),
  trails: buildAlienTrailGeometry(),
  ports: buildAlienPortGeometry(),
}

// ONE shared material for the merged edge-ring + dome decor. Both parts keep
// their old opacity levels through baked vertex alpha, and the pulse is a
// function of the global clock only, so sharing it is pixel-identical across
// ships. Never make this per ship.
const ALIEN_DECOR_MATERIAL = new THREE.MeshBasicMaterial({
  color: 0x00ffff,
  transparent: true,
  opacity: 0.7,
  vertexColors: true,
})

// ONE shared material for the merged ports. They used to have a material each so
// they could blink out of phase; a merged mesh can only pulse as a whole, so the
// four ports now share the phase-0 pulse (visible difference is negligible: the
// ports are 0.12-radius dots). Never make this per ship - see update().
const ALIEN_PORT_MATERIAL = new THREE.MeshBasicMaterial({
  color: 0xff0000,
  transparent: true,
  opacity: 0.8,
})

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
  // One merged mesh + one material for all six exhaust puffs (see module scope)
  private trailMesh!: THREE.Mesh
  private trailMaterial!: THREE.MeshBasicMaterial
  private playerPosition: THREE.Vector3 = new THREE.Vector3()
  private avoidanceVector: THREE.Vector3 = new THREE.Vector3()
  private evasionCooldown: number = 0

  // Reusable per-frame scratch vectors (update() allocates nothing now)
  private readonly primaryMovementScratch: THREE.Vector3 = new THREE.Vector3()
  private readonly edgeForceScratch: THREE.Vector3 = new THREE.Vector3()
  private readonly separationForceScratch: THREE.Vector3 = new THREE.Vector3()
  private readonly backDirScratch: THREE.Vector3 = new THREE.Vector3()
  // -1 = unknown/unset, 0 = normal glow, 1 = damage flash
  private emissiveState: number = -1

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
    // Build the four meshes that make up a ship: disc, merged ring+dome decor,
    // merged exhaust trail and merged weapon ports. Everything here must stay at
    // four (see the batching note at the top) - adding a mesh adds a draw call
    // per ship, and a per-ship material adds spawn cost.
    const group = new THREE.Group()

    // Main saucer body - dark but visible with subtle glow.
    // Kept per ship: emissive is animated by damage state and health.
    const discMaterial = new THREE.MeshPhongMaterial({
      color: 0x330066,  // Dark purple but visible
      emissive: 0x220044, // Subtle purple glow
      emissiveIntensity: 0.3,
      shininess: 100,
      specular: 0x8888ff,
      flatShading: false,
    })
    const disc = new THREE.Mesh(ALIEN_GEOMETRY.disc, discMaterial)
    disc.rotation.x = Math.PI / 2
    disc.castShadow = true
    disc.receiveShadow = true
    group.add(disc)

    // Glowing edge ring + top dome: one merged, cached "decor" mesh.
    const decor = new THREE.Mesh(ALIEN_GEOMETRY.decor, ALIEN_DECOR_MATERIAL)
    group.add(decor)

    // Thrust particle trail - visible when moving.
    // ONE mesh for all six puffs: the per-puff fade is baked into the geometry's
    // vertex alpha, and this single per-ship material only carries the
    // speed-driven global opacity. (Six meshes + six materials used to be created
    // per ship here - that was the bulk of the per-spawn material cost.)
    this.trailMaterial = new THREE.MeshBasicMaterial({
      color: 0xff6600,
      transparent: true,
      opacity: 0,
      vertexColors: true, // vertex alpha fade, not rgb tint
    })
    this.trailMesh = new THREE.Mesh(ALIEN_GEOMETRY.trails, this.trailMaterial)
    group.add(this.trailMesh)

    // Weapon ports - ONE merged mesh instead of four meshes, and one material
    // shared by every ship (the pulse depends only on the global clock).
    group.add(new THREE.Mesh(ALIEN_GEOMETRY.ports, ALIEN_PORT_MATERIAL))

    // NOTE: this ship used to carry two PointLights (cyan top, orange bottom).
    // Every light added or removed at runtime changes Three.js's light-count
    // signature, which invalidates the program cache and recompiles EVERY
    // material on screen — spawning ten ships added 20 lights and cost ~470 ms
    // of main-thread stall on the first frame after the spawn. The glow is now
    // emissive-only (see the disc material pulse in update()), which needs no
    // light and compiles nothing new.

    // Store material references
    this.material = discMaterial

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
    const primaryMovement = this.primaryMovementScratch.set(0, 0, 0)

    if (asteroidPositions.length > 0) {
      // Find the closest asteroid (squared distance: no sqrt per asteroid)
      let closestAsteroid: THREE.Vector3 | null = null
      let closestDistanceSq = Infinity

      for (const asteroidPos of asteroidPositions) {
        const dx = asteroidPos.x - this.position.x
        const dy = asteroidPos.y - this.position.y
        const dz = asteroidPos.z - this.position.z
        const distanceSq = dx * dx + dy * dy + dz * dz
        if (distanceSq < closestDistanceSq) {
          closestDistanceSq = distanceSq
          closestAsteroid = asteroidPos
        }
      }

      // ALWAYS move toward the closest asteroid - no cooldowns, no hesitation!
      if (closestAsteroid) {
        // Simple, direct approach: just go straight to the asteroid and hit it
        // The faster we move, the harder we push!
        primaryMovement
          .subVectors(closestAsteroid, this.position)
          .normalize()
          .multiplyScalar(this.speed * 2.5) // Very aggressive speed multiplier
      }
    } else {
      // No asteroids - move toward player to stay nearby
      primaryMovement
        .subVectors(playerPosition, this.position)
        .normalize()
        .multiplyScalar(this.speed * 0.8)
    }

    // SECONDARY BEHAVIOR: Edge avoidance (only if at edge)
    const edgeMargin = 6.0
    const halfWidth = playfieldWidth / 2
    const halfHeight = playfieldHeight / 2
    const edgeForce = this.edgeForceScratch.set(0, 0, 0)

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
    if (edgeForce.x !== 0 || edgeForce.y !== 0) {
      edgeForce.normalize().multiplyScalar(this.speed * 0.8)
    }

    // TERTIARY BEHAVIOR: Alien separation (only if very close)
    const separationDistance = 3.0
    const separationDistanceSq = separationDistance * separationDistance
    const separationForce = this.separationForceScratch.set(0, 0, 0)
    for (const otherAlienPos of otherAlienPositions) {
      const dx = this.position.x - otherAlienPos.x
      const dy = this.position.y - otherAlienPos.y
      const dz = this.position.z - otherAlienPos.z
      const distanceSq = dx * dx + dy * dy + dz * dz
      if (distanceSq < separationDistanceSq && distanceSq > 0.01) {
        // sqrt only for the few neighbours that actually overlap
        const distance = Math.sqrt(distanceSq)
        const strength = (separationDistance - distance) / separationDistance
        const scale = strength / distance
        separationForce.x += dx * scale
        separationForce.y += dy * scale
        separationForce.z += dz * scale
      }
    }
    if (separationForce.x !== 0 || separationForce.y !== 0 || separationForce.z !== 0) {
      separationForce.normalize().multiplyScalar(this.speed * 0.5)
    }

    // Combine all forces with PRIMARY movement being dominant
    const combinedForce = primaryMovement
      .add(edgeForce.multiplyScalar(0.3))  // Edge is only 30% influence
      .add(separationForce.multiplyScalar(0.2))  // Separation is only 20% influence

    this.velocity.addScaledVector(combinedForce, deltaTime)

    // Less damping - maintain momentum for aggressive pushing!
    this.velocity.multiplyScalar(0.96)

    // Apply velocity
    this.position.addScaledVector(this.velocity, deltaTime)

    // Rotate to face movement direction (smooth rotation)
    if (this.velocity.lengthSq() > 0.01) {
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
      // Flash red when damaged (setHex only on state change: setHex does sRGB->linear pow() per channel)
      if (this.emissiveState !== 1) {
        this.emissiveState = 1
        this.material.emissive.setHex(0xff0000)
      }
      this.material.emissiveIntensity = 0.8
    } else {
      // Normal purple glow, intensity based on health
      if (this.emissiveState !== 0) {
        this.emissiveState = 0
        this.material.emissive.setHex(0x220044)
      }
      const healthRatio = this.currentHealth / this.maxHealth
      // Raised baseline replaces the two removed PointLights: the body now has
      // to read as self-lit rather than lit from outside.
      this.material.emissiveIntensity = (0.34 + bodyPulse * 0.3) * healthRatio
    }

    // Edge ring + dome: one merged mesh, one shared material. The old ring spun
    // about its symmetry axis (invisible) and the dome had its own 4 rad/s
    // opacity phase plus a +-10% scale breath; the merged decor pulses at the
    // ring's 3 rad/s and keeps each part's opacity level via vertex alpha.
    // Do NOT make this material per ship: it is module-level on purpose.
    ALIEN_DECOR_MATERIAL.opacity = Math.sin(currentTime * 3) * 0.3 + 0.7

    // Weapon ports - one merged mesh, one shared material, so all four pulse in
    // unison. The old per-port loop needed four separate materials (one per
    // phase); keeping them would mean four draw calls for four 0.12-radius dots.
    // Do NOT make this material per ship: it is module-level on purpose.
    ALIEN_PORT_MATERIAL.opacity = (Math.sin(currentTime * 5) * 0.4 + 0.6) * 0.8

    // Trail particles - follow behind ship when moving.
    // One merged mesh + one material: per-puff fade (1 - i/6) is baked into the
    // geometry's vertex alpha, so only the global opacity is animated here.
    if (moveIntensity > 0.1) {
      // Compute the back direction once, as the old per-puff loop did.
      const backDir = this.backDirScratch.set(Math.sin(this.rotation), -Math.cos(this.rotation), 0)
      // The six puffs are baked 0.2 apart along +X. The old code placed puff i
      // at backDir * (0.3 + 0.2*i) in group space while the group itself is
      // rotated by this.rotation, which is a 2*rotation rotation plus a 0.3
      // offset. Position + rotate the merged mesh to reproduce that exactly:
      //   world = R(rotation) * (backDir*0.3 + R(rotation - PI/2) * x_i)
      //         = u * 0.3 + u * x_i,  u = (sin 2r, -cos 2r)
      // i.e. the same points the six per-puff meshes occupied before.
      this.trailMesh.position.set(backDir.x * 0.3, backDir.y * 0.3, 0)
      this.trailMesh.rotation.z = this.rotation - Math.PI / 2
      // Single shimmer replaces the old per-puff sin(t*10 + i) phases (see
      // report): the six puffs now pulse together instead of in sequence.
      this.trailMaterial.opacity = moveIntensity * (Math.sin(currentTime * 10) * 0.3 + 0.7) * 0.8
    } else {
      // Hide trails when not moving
      this.trailMaterial.opacity = 0
    }

    // (The two per-ship PointLights were removed: see createMesh. Their pulse is
    // folded into the emissive body animation below.)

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
