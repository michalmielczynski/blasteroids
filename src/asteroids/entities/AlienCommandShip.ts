import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'
import { Bullet } from './Bullet'

export const BossPhase = {
  PHASE_1: 1, // 100-66% HP
  PHASE_2: 2, // 66-33% HP
  PHASE_3: 3  // 33-0% HP
} as const

export type BossPhase = typeof BossPhase[keyof typeof BossPhase]

// Shared empty result: most frames the boss fires nothing, so avoid a fresh array per frame
const NO_BULLETS: Bullet[] = []

export class AlienCommandShip extends Entity {
  private wave: number
  private maxHealth: number
  private currentHealth: number
  private phase: BossPhase = BossPhase.PHASE_1
  
  // Movement and AI
  private speed: number = 3.0 // Slower than regular aliens - more imposing
  private rotationSpeed: number = 1.0
  private targetPosition: THREE.Vector3 = new THREE.Vector3()
  private changeDirectionTime: number = 0
  private directionDuration: number = 3.0
  
  // Shooting system
  private lastShotTime: number = 0
  private shootCooldown: number = 1.5 // Base cooldown between shot bursts
  private weaponPorts: number = 4 // Start with 4 ports, increases with phase
  
  // Shield system
  private hasShield: boolean = true
  private shieldActive: boolean = true
  private shieldHits: number = 3 // Shield can deflect 3 hits before breaking
  private shieldMaxHits: number = 3
  private shieldMesh!: THREE.Mesh
  private shieldRotation: number = 0
  private shieldPulseTime: number = 0
  
  // Swarm summoning
  private lastSwarmSummonTime: number = 0
  private swarmSummonCooldown: number = 10.0 // Summon swarms every 10 seconds (phase 1)
  private swarmsToSummon: number = 2 // Phase 1: 2 swarms
  
  // Visual and effects
  private material!: THREE.MeshPhongMaterial
  private damageFlashTime: number = 0
  // -1 = unknown/unset, 0 = normal glow, 1 = damage flash. Guards the emissive
  // setHex() calls below (each one runs a sRGB->linear conversion per channel).
  private emissiveState: number = -1
  private playerPosition: THREE.Vector3 = new THREE.Vector3()
  // Reusable per-frame scratch (update() runs every frame)
  private readonly scratchDirection: THREE.Vector3 = new THREE.Vector3()
  // Reusable per-burst scratch (firing happens up to once per shootCooldown)
  private readonly scratchToPlayer: THREE.Vector3 = new THREE.Vector3()
  private readonly scratchBulletPosition: THREE.Vector3 = new THREE.Vector3()
  private readonly scratchSwarmPosition: THREE.Vector3 = new THREE.Vector3()
  
  // Callback for summoning swarms
  private onSummonSwarm?: (position: THREE.Vector3) => void

  // Bullet pool reference (set by Game.ts after pool creation)
  public bulletPool: import('../systems/ObjectPool').ObjectPool<Bullet> | null = null

  constructor(position: THREE.Vector3, wave: number, onSummonSwarm?: (position: THREE.Vector3) => void) {
    super()
    this.position.copy(position)
    this.wave = wave
    this.onSummonSwarm = onSummonSwarm
    
    // Scale HP with wave: 25 at wave 5, +3 per wave (wave 10 = 40, wave 15 = 55, etc.)
    this.maxHealth = 25 + Math.floor((wave - 5) / 5) * 3
    this.currentHealth = this.maxHealth
    
    // Scale speed slightly with wave
    this.speed = 3.0 + Math.min(wave * 0.1, 2.0) // Max +2 speed at wave 25+
    
    this.radius = 2.0 // Smaller, more focused boss
    
    this.createMesh()
    this.createShield()
    this.pickNewTarget()
  }

  public setBulletPool(pool: import('../systems/ObjectPool').ObjectPool<Bullet> | null): void {
    this.bulletPool = pool
  }

  private createMesh() {
    const group = new THREE.Group()
    
    // RETRO PIXEL-ART INSPIRED BOSS - Classic arcade boss design
    const scale = 2.2 // Compact, focused size
    
    // === LAYER 1: Main body - shield-like shape (inspired by pixel art) ===
    // Create a shield/hexagonal hull with retro feel
    const hullGeometry = new THREE.CylinderGeometry(0.7 * scale, 0.9 * scale, 0.5 * scale, 8) // Octagonal for retro look
    const hullMaterial = new THREE.MeshPhongMaterial({
      color: 0x00aa00, // Classic green (like the pixel art)
      emissive: 0x00cc00, // Bright green glow
      emissiveIntensity: 0.6,
      shininess: 60,
      specular: 0x88ff88,
      flatShading: true, // Pixel-art style sharp edges
    })
    const hull = new THREE.Mesh(hullGeometry, hullMaterial)
    hull.rotation.x = Math.PI / 2
    hull.castShadow = true
    hull.receiveShadow = true
    group.add(hull)
    
    // === LAYER 2: Central "eye" - yellow core (like pixel art center) ===
    const coreGeometry = new THREE.BoxGeometry(0.35 * scale, 0.35 * scale, 0.2 * scale) // Square block like pixel art
    const coreMaterial = new THREE.MeshPhongMaterial({
      color: 0xffff00, // Classic yellow (from pixel art)
      emissive: 0xffff44,
      emissiveIntensity: 0.8,
      shininess: 80,
      specular: 0xffffaa,
      flatShading: true,
    })
    const core = new THREE.Mesh(coreGeometry, coreMaterial)
    core.position.y = 0.1 * scale
    group.add(core)
    group.userData.core = core
    
    // === LAYER 3: Top antennae/horns (like pixel art) ===
    const antennaGeometry = new THREE.BoxGeometry(0.08 * scale, 0.4 * scale, 0.08 * scale)
    const antennaMaterial = new THREE.MeshPhongMaterial({
      color: 0x00cc00, // Green
      emissive: 0x00ff00,
      emissiveIntensity: 0.7,
      shininess: 60,
      specular: 0x88ff88,
      flatShading: true,
    })
    
    const antennae: THREE.Mesh[] = []
    for (let i = 0; i < 2; i++) {
      const offset = (i - 0.5) * 0.3 * scale
      const antenna = new THREE.Mesh(antennaGeometry, antennaMaterial.clone())
      antenna.position.set(offset, 0.35 * scale, 0)
      group.add(antenna)
      antennae.push(antenna)
    }
    group.userData.antennae = antennae
    
    // === LAYER 4: "Eyes" - orange rectangular markings (like pixel art) ===
    const eyeGeometry = new THREE.BoxGeometry(0.15 * scale, 0.08 * scale, 0.1 * scale)
    const eyeMaterial = new THREE.MeshPhongMaterial({
      color: 0xff6600, // Classic orange (from pixel art)
      emissive: 0xff8800,
      emissiveIntensity: 0.9,
      shininess: 80,
      specular: 0xffaa88,
      flatShading: true,
    })
    
    const eyes: THREE.Mesh[] = []
    for (let i = 0; i < 2; i++) {
      const offset = (i - 0.5) * 0.25 * scale
      const eye = new THREE.Mesh(eyeGeometry, eyeMaterial.clone())
      eye.position.set(offset, 0.2 * scale, 0.3 * scale)
      group.add(eye)
      eyes.push(eye)
    }
    group.userData.eyes = eyes
    
    // === LAYER 5: Side "wings" - large symmetrical structures (like pixel art) ===
    const wingGeometry = new THREE.BoxGeometry(0.4 * scale, 0.6 * scale, 0.15 * scale)
    const wingMaterial = new THREE.MeshPhongMaterial({
      color: 0x00aa00, // Green
      emissive: 0x00cc00,
      emissiveIntensity: 0.6,
      shininess: 60,
      specular: 0x88ff88,
      flatShading: true,
    })
    
    const wings: THREE.Mesh[] = []
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1
      const wing = new THREE.Mesh(wingGeometry, wingMaterial.clone())
      wing.position.set(side * 0.75 * scale, -0.05 * scale, 0)
      group.add(wing)
      wings.push(wing)
      
      // Orange markings on wings (like pixel art)
      const markingGeometry = new THREE.BoxGeometry(0.12 * scale, 0.12 * scale, 0.16 * scale)
      const markingMaterial = new THREE.MeshPhongMaterial({
        color: 0xff6600, // Orange
        emissive: 0xff8800,
        emissiveIntensity: 0.8,
        shininess: 80,
        specular: 0xffaa88,
        flatShading: true,
      })
      
      // Upper marking
      const upperMarking = new THREE.Mesh(markingGeometry, markingMaterial.clone())
      upperMarking.position.set(side * 0.75 * scale, 0.15 * scale, 0)
      group.add(upperMarking)
      
      // Lower marking
      const lowerMarking = new THREE.Mesh(markingGeometry, markingMaterial.clone())
      lowerMarking.position.set(side * 0.75 * scale, -0.25 * scale, 0)
      group.add(lowerMarking)
    }
    group.userData.wings = wings
    
    // === LAYER 6: Lower appendages - orange "legs" (like pixel art) ===
    const legGeometry = new THREE.BoxGeometry(0.1 * scale, 0.2 * scale, 0.1 * scale)
    const legMaterial = new THREE.MeshPhongMaterial({
      color: 0xff6600, // Orange
      emissive: 0xff8800,
      emissiveIntensity: 0.7,
      shininess: 80,
      specular: 0xffaa88,
      flatShading: true,
    })
    
    const legs: THREE.Mesh[] = []
    for (let i = 0; i < 2; i++) {
      const offset = (i - 0.5) * 0.15 * scale
      const leg = new THREE.Mesh(legGeometry, legMaterial.clone())
      leg.position.set(offset, -0.3 * scale, 0)
      group.add(leg)
      legs.push(leg)
    }
    group.userData.legs = legs
    
    // === LAYER 7: Weapon ports - retro style glowing indicators ===
    const portGeometry = new THREE.BoxGeometry(0.1 * scale, 0.1 * scale, 0.1 * scale)
    const ports: THREE.Mesh[] = []
    const portColors = [0xff0000, 0xff4400, 0xff8800] // Red to orange gradient
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI * 2) / 8
      const portMaterial = new THREE.MeshBasicMaterial({
        color: portColors[i % 3],
        transparent: true,
        opacity: 0.9,
      })
      const port = new THREE.Mesh(portGeometry, portMaterial)
      port.position.set(
        Math.cos(angle) * (0.85 * scale),
        -0.2 * scale,
        Math.sin(angle) * (0.85 * scale)
      )
      port.rotation.y = angle
      group.add(port)
      ports.push(port)
    }
    group.userData.ports = ports
    
    // === LAYER 8: Edge highlights - retro style glowing rim ===
    const rimGeometry = new THREE.TorusGeometry(0.9 * scale, 0.05 * scale, 8, 16)
    const rimMaterial = new THREE.MeshBasicMaterial({
      color: 0x00ff00, // Bright green rim
      transparent: true,
      opacity: 0.7,
    })
    const rim = new THREE.Mesh(rimGeometry, rimMaterial)
    rim.rotation.x = Math.PI / 2
    rim.position.y = 0
    group.add(rim)
    group.userData.rim = rim
    
    
    
    // NOTE: this boss used to carry three PointLights (green/orange/yellow, intensity
    // 1.5-3, range 7) orbiting the hull. Every light added or removed at runtime changes
    // Three.js's light-count signature, which invalidates the program cache and
    // recompiles EVERY material on screen - spawning the boss alone cost 3 lights plus a
    // multi-hundred-ms stall on the first frame, every time a boss appeared. The glow is
    // now emissive-only (see the per-part emissive pulses in updateVisuals), so the light
    // count stays constant for the whole session.
    // Lost on purpose: the boss no longer throws a moving green/orange pool of light onto
    // rocks flying past it - correctness (no hitch) beats that local lighting.
    // DO NOT re-add a light here without also making the light count constant.
    
    // Store material references
    this.material = hullMaterial
    group.userData.hullMaterial = hullMaterial
    group.userData.coreMaterial = core.material as THREE.MeshPhongMaterial
    group.userData.eyeMaterials = eyes.map(e => e.material as THREE.MeshPhongMaterial)
    group.userData.wingMaterials = wings.map(w => w.material as THREE.MeshPhongMaterial)
    group.userData.legMaterials = legs.map(l => l.material as THREE.MeshPhongMaterial)
    
    this.mesh = group
    this.mesh.frustumCulled = false
    this.mesh.position.copy(this.position)
  }

  private createShield() {
    // Create a large pulsing shield ring around the boss
    const shieldRadius = 2.8 // Larger than boss radius (2.0)
    const shieldThickness = 0.3
    
    const shieldGeometry = new THREE.RingGeometry(
      shieldRadius - shieldThickness / 2,
      shieldRadius + shieldThickness / 2,
      64
    )
    
    const shieldMaterial = new THREE.MeshBasicMaterial({
      color: 0x00ffff, // Cyan shield
      transparent: true,
      opacity: 0.6,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
    
    this.shieldMesh = new THREE.Mesh(shieldGeometry, shieldMaterial)
    this.shieldMesh.position.copy(this.position)
    this.shieldMesh.rotation.x = Math.PI / 2
    this.shieldMesh.visible = this.shieldActive && this.hasShield
  }

  private updatePhase() {
    const healthPercent = this.currentHealth / this.maxHealth
    
    if (healthPercent > 0.66) {
      this.phase = BossPhase.PHASE_1
      this.weaponPorts = 4
      this.swarmSummonCooldown = 10.0
      this.swarmsToSummon = 2
    } else if (healthPercent > 0.33) {
      this.phase = BossPhase.PHASE_2
      this.weaponPorts = 6
      this.swarmSummonCooldown = 8.0
      this.swarmsToSummon = 3
    } else {
      this.phase = BossPhase.PHASE_3
      this.weaponPorts = 8
      this.swarmSummonCooldown = 5.0
      this.swarmsToSummon = 4
    }
  }

  private pickNewTarget() {
    // Pick a random position to move towards (slower movement for boss)
    const angle = Math.random() * Math.PI * 2
    const distance = 8 + Math.random() * 12
    
    this.targetPosition.set(
      this.position.x + Math.cos(angle) * distance,
      this.position.y + Math.sin(angle) * distance,
      0
    )
    
    this.directionDuration = 3.0 + Math.random() * 4.0
    this.changeDirectionTime = 0
  }

  public update(deltaTime: number, playerPosition: THREE.Vector3, playfieldWidth: number = 100, playfieldHeight: number = 100): Bullet[] {
    const currentTime = performance.now() / 1000
    
    // Store player position
    this.playerPosition.copy(playerPosition)
    
    // Update timers
    this.changeDirectionTime += deltaTime
    this.damageFlashTime = Math.max(0, this.damageFlashTime - deltaTime)
    this.shieldPulseTime += deltaTime
    
    // Phase is health-derived, and health only changes in takeDamage(), which already
    // calls updatePhase() - so it no longer runs on every frame.
    
    // Movement - slowly move towards target
    if (this.changeDirectionTime >= this.directionDuration) {
      this.pickNewTarget()
    }
    
    const direction = this.scratchDirection.subVectors(this.targetPosition, this.position).normalize()
    
    this.velocity.addScaledVector(direction, this.speed * deltaTime)
    this.velocity.multiplyScalar(0.95) // Damping
    
    // Apply velocity
    this.position.addScaledVector(this.velocity, deltaTime)
    
    // Keep boss within playfield bounds (with margin)
    const margin = 5
    const halfWidth = playfieldWidth / 2
    const halfHeight = playfieldHeight / 2
    
    if (this.position.x < -halfWidth + margin) {
      this.position.x = -halfWidth + margin
      this.velocity.x = 0
    } else if (this.position.x > halfWidth - margin) {
      this.position.x = halfWidth - margin
      this.velocity.x = 0
    }
    
    if (this.position.y < -halfHeight + margin) {
      this.position.y = -halfHeight + margin
      this.velocity.y = 0
    } else if (this.position.y > halfHeight - margin) {
      this.position.y = halfHeight - margin
      this.velocity.y = 0
    }
    
    // Rotate to face movement direction
    if (this.velocity.lengthSq() > 0.01) {
      const targetRotation = Math.atan2(-this.velocity.x, this.velocity.y)
      const rotationDiff = targetRotation - this.rotation
      
      let normalizedDiff = rotationDiff
      if (normalizedDiff > Math.PI) normalizedDiff -= Math.PI * 2
      if (normalizedDiff < -Math.PI) normalizedDiff += Math.PI * 2
      
      this.rotation += normalizedDiff * this.rotationSpeed * deltaTime
    }
    
    // Update mesh position and rotation
    this.mesh.position.copy(this.position)
    this.mesh.rotation.z = this.rotation
    
    // Update shield position and rotation
    if (this.shieldMesh) {
      this.shieldMesh.position.copy(this.position)
      this.shieldRotation += deltaTime * 2.0 // Rotate shield
      this.shieldMesh.rotation.z = this.shieldRotation
      
      // Pulse shield based on health and hits
      const healthRatio = this.currentHealth / this.maxHealth
      const shieldPulse = Math.sin(this.shieldPulseTime * 4) * 0.2 + 0.8
      const shieldMaterial = this.shieldMesh.material as THREE.MeshBasicMaterial
      
      if (this.shieldActive && this.hasShield) {
        // Shield gets dimmer as it takes hits
        const hitRatio = this.shieldHits / this.shieldMaxHits
        shieldMaterial.opacity = (0.4 + shieldPulse * 0.3) * hitRatio * healthRatio
        this.shieldMesh.visible = true
      } else {
        this.shieldMesh.visible = false
      }
    }
    
    // Shooting - fire bursts from active weapon ports
    let bullets: Bullet[] = NO_BULLETS
    const timeSinceLastShot = currentTime - this.lastShotTime
    
    if (timeSinceLastShot >= this.shootCooldown) {
      // Only allocate a result array on frames where the boss actually fires
      bullets = []
      // Calculate direction to player with some inaccuracy (reused scratch vector)
      const toPlayer = this.scratchToPlayer.subVectors(playerPosition, this.position).normalize()
      const bulletPosition = this.scratchBulletPosition
      
      // Fire from active weapon ports
      for (let i = 0; i < this.weaponPorts; i++) {
        const angle = (i * Math.PI * 2) / this.weaponPorts + this.rotation
        // Port offset (0.9 * 3.0 world units out from the boss centre)
        const portOffsetX = Math.cos(angle) * 2.7
        const portOffsetY = Math.sin(angle) * 2.7
        
        // Calculate shooting direction with spread
        const spread = 0.2 // Spread angle for each port
        const randomAngle = (Math.random() - 0.5) * spread
        const cos = Math.cos(randomAngle)
        const sin = Math.sin(randomAngle)
        const rotatedX = toPlayer.x * cos - toPlayer.y * sin
        const rotatedY = toPlayer.x * sin + toPlayer.y * cos
        
        const bulletRotation = Math.atan2(-rotatedX, rotatedY)
        bulletPosition.set(this.position.x + portOffsetX, this.position.y + portOffsetY, 0)
        
        if (this.bulletPool) {
          const bullet = this.bulletPool.acquire(bulletPosition, bulletRotation, 0xff0000, 0, 8)
          bullets.push(bullet)
        }
      }
      
      this.lastShotTime = currentTime
    }
    
    // Summon swarms
    const timeSinceLastSwarm = currentTime - this.lastSwarmSummonTime
    if (timeSinceLastSwarm >= this.swarmSummonCooldown && this.onSummonSwarm) {
      // Summon swarms around the boss
      for (let i = 0; i < this.swarmsToSummon; i++) {
        const angle = (i * Math.PI * 2) / this.swarmsToSummon
        const distance = 8 + Math.random() * 4
        // Reused scratch: the summon callback reads x/y synchronously and copies them
        // into each new ship's spawn position, so it must not retain the reference.
        this.scratchSwarmPosition.set(
          this.position.x + Math.cos(angle) * distance,
          this.position.y + Math.sin(angle) * distance,
          0
        )
        this.onSummonSwarm(this.scratchSwarmPosition)
      }
      this.lastSwarmSummonTime = currentTime
    }
    
    // Visual updates
    this.updateVisuals(currentTime, deltaTime)
    
    return bullets
  }

  private updateVisuals(currentTime: number, deltaTime: number) {
    // The three orbiting PointLights this boss used to carry were its only "external"
    // illumination, so every Phong part below has its emissive baseline raised by
    // roughly the amount those lights used to add. This keeps the arcade-boss glow
    // without a single runtime light (constant light count => no program recompiles).
    // === Main hull - classic green glow, flash red when damaged ===
    const bodyPulse = Math.sin(currentTime * 2) * 0.15 + 0.85
    if (this.damageFlashTime > 0) {
      if (this.emissiveState !== 1) {
        this.emissiveState = 1
        this.material.emissive.setHex(0xff0000)
      }
      this.material.emissiveIntensity = 1.0
    } else {
      // Classic green glow, intensity based on health
      if (this.emissiveState !== 0) {
        this.emissiveState = 0
        this.material.emissive.setHex(0x00cc00)
      }
      const healthRatio = this.currentHealth / this.maxHealth
      this.material.emissiveIntensity = (0.52 + bodyPulse * 0.42) * healthRatio
    }
    
    // === Core (yellow center) - pulsates like classic boss core ===
    const core = this.mesh.userData.core
    if (core) {
      const corePulse = Math.sin(currentTime * 3 + this.phase) * 0.3 + 0.7
      const coreMaterial = this.mesh.userData.coreMaterial
      if (coreMaterial) {
        coreMaterial.emissiveIntensity = 0.72 + corePulse * 0.42
        // Subtle rotation like old arcade bosses
        core.rotation.y += deltaTime * 0.8
      }
    }
    
    // === Antennae - subtle pulse ===
    const antennae = this.mesh.userData.antennae as THREE.Mesh[] | undefined
    if (antennae) {
      for (let index = 0; index < antennae.length; index++) {
        const pulse = Math.sin(currentTime * 2.5 + index * Math.PI) * 0.15 + 0.85
        const material = antennae[index].material as THREE.MeshPhongMaterial
        material.emissiveIntensity = 0.62 + pulse * 0.32
      }
    }
    
    // === Eyes - blink effect like classic bosses ===
    const eyes = this.mesh.userData.eyes as THREE.Mesh[] | undefined
    if (eyes) {
      const blinkPulse = Math.sin(currentTime * 4) * 0.3 + 0.7
      const blinkScale = 1.0 + Math.sin(currentTime * 4) * 0.1
      for (let index = 0; index < eyes.length; index++) {
        const eye = eyes[index]
        const material = eye.material as THREE.MeshPhongMaterial
        material.emissiveIntensity = 0.82 + blinkPulse * 0.32
        // Subtle scale pulse for "blinking"
        eye.scale.set(blinkScale, blinkScale, blinkScale)
      }
    }
    
    // === Wings - subtle movement ===
    const wings = this.mesh.userData.wings as THREE.Mesh[] | undefined
    if (wings) {
      for (let index = 0; index < wings.length; index++) {
        const pulse = Math.sin(currentTime * 2 + index * Math.PI) * 0.1 + 0.9
        const material = wings[index].material as THREE.MeshPhongMaterial
        material.emissiveIntensity = 0.52 + pulse * 0.32
      }
    }
    
    // === Legs - subtle pulse ===
    const legs = this.mesh.userData.legs as THREE.Mesh[] | undefined
    if (legs) {
      const legMaterials = this.mesh.userData.legMaterials as THREE.MeshPhongMaterial[] | undefined
      for (let index = 0; index < legs.length; index++) {
        const pulse = Math.sin(currentTime * 3 + index * Math.PI) * 0.2 + 0.8
        const material = legMaterials?.[index]
        if (material) {
          material.emissiveIntensity = 0.62 + pulse * 0.32
        }
      }
    }
    
    // === Rim - rotating glow ===
    const rim = this.mesh.userData.rim
    if (rim) {
      rim.rotation.z += deltaTime * 1.0
      const rimPulse = Math.sin(currentTime * 2.5) * 0.2 + 0.8
      const material = rim.material as THREE.MeshBasicMaterial
      material.opacity = 0.5 + rimPulse * 0.2
    }
    
    // === Weapon ports - only show active ports based on phase ===
    const ports = this.mesh.userData.ports as THREE.Mesh[] | undefined
    if (ports) {
      for (let index = 0; index < ports.length; index++) {
        const port = ports[index]
        const isActive = index < this.weaponPorts
        port.visible = isActive
        
        if (isActive) {
          const portPulse = Math.sin(currentTime * 6 + index * Math.PI / 4) * 0.4 + 0.6
          const material = port.material as THREE.MeshBasicMaterial
          material.opacity = portPulse * 0.95
          const scale = 1.0 + portPulse * 0.4
          port.scale.set(scale, scale, scale)
        }
      }
    }
    
    // (The three per-boss PointLights were removed: see createMesh. Their pulse is
    // folded into the emissive pulses above, so nothing is left to animate here.)
  }

  public takeDamage(): boolean {
    // Check if shield is active
    if (this.shieldActive && this.hasShield) {
      this.shieldHits--
      if (this.shieldHits <= 0) {
        this.shieldActive = false
        this.shieldHits = 0
      }
      this.damageFlashTime = 0.2
      return true // Still alive, shield absorbed damage
    }
    
    // Shield is down, take actual damage
    this.currentHealth--
    this.damageFlashTime = 0.3
    
    // Update phase when health changes
    this.updatePhase()
    
    return this.currentHealth > 0
  }

  public getShieldMesh(): THREE.Mesh {
    return this.shieldMesh
  }

  public getCurrentHealth(): number {
    return this.currentHealth
  }

  public getMaxHealth(): number {
    return this.maxHealth
  }

  public getPhase(): BossPhase {
    return this.phase
  }

  public hasShieldActive(): boolean {
    return this.shieldActive && this.hasShield
  }

  public getShieldHits(): number {
    return this.shieldHits
  }

  public isDead(): boolean {
    return this.currentHealth <= 0
  }

  public getType(): EntityType {
    return 'boss'
  }
}

