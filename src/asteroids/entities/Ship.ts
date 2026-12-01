import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'
import { Bullet } from './Bullet'
import type { ShipInput } from '../systems/Input'
import { ParticleSystem } from '../systems/ParticleSystem'
import { SoundManager } from '../systems/SoundManager'
import { RotatingWeaponSystem } from './RotatingWeapon'
import type { ObjectPool } from '../systems/ObjectPool'
import { strengthFromShieldHits } from '../systems/ForceField'

// Spin-locator: append a trail entry (beaconed by Game). No-op outside bench.
function GameMark(name: string): void {
  // SAFETY: __DSH_MARK__ is an optional bench-only beacon; absence is safe
  const w = window as unknown as { __DSH_MARK__?: (n: string) => void }
  if (w.__DSH_MARK__) w.__DSH_MARK__(name)
}

/** Internal timer bookkeeping for one active power-up. */
interface ActivePowerUpState {
  endTime: number
  level: number
  hits?: number
  /** Times this power-up has been collected while active. */
  collects?: number
}

/**
 * Level that a (re)collection produces: full level-up on the first pickup,
 * then only every other pickup (diminishing stacking) so a pile of pickups
 * cannot push everything to max in a single wave.
 */
function stackedNext(existing: ActivePowerUpState | undefined, cap: number): { level: number, collects: number } {
  if (!existing) return { level: 1, collects: 1 }
  const collects = (existing.collects || 1) + 1
  const gain = collects % 2 === 0 ? 1 : 0
  return { level: Math.min(existing.level + gain, cap), collects }
}

/** Reusable presentation view of one active power-up (see fillActivePowerUps). */
export interface ActivePowerUpView {
  remaining: number
  data: { percent: number, hits?: number }
}

export class Ship extends Entity {
  private baseAcceleration: number = 8.0
  private acceleration: number = 8.0
  private rotationAcceleration: number = 22.0 // How fast rotation accelerates (reduced from 25.0)
  private maxRotationSpeed: number = 3.0 // Max rotation speed (radians/sec) - reduced from 4.0 for precision
  private rotationDamping: number = 0.88 // How quickly rotation slows down - increased from 0.92 for faster stops
  private angularVelocity: number = 0 // Current rotation velocity
  private baseMaxVelocity: number = 15
  private maxVelocity: number = 15
  private friction: number = 0.96
  private lastShotTime: number = 0
  private shootDelay: number = 0.15 // 150ms between shots (slower base rate)
  private isThrusting: boolean = false
  private weaponLevel: number = 1
  private weaponMode: 'single' | 'spread' = 'single'
  private hasRapidFire: boolean = false
  private hasLongRange: boolean = false
  private hasShield: boolean = false
  private shieldGlowLayers: THREE.Mesh[] = [] // Multiple layers for shield glow
  // Reusable ring meshes: built once, added/removed per shield grant. Rebuilding
  // them per pickup leaked their GPU buffers (no dispose on removal).
  private readonly shieldRingCache: THREE.Mesh[] = []
  private shieldHits: number = 0
  private scene: THREE.Scene | null = null
  private buildupGlowLayers: THREE.Mesh[] = [] // Multiple layers for soft glow effect
  private shipLight: THREE.PointLight | null = null // Dynamic light that illuminates nearby objects
  private currentBulletColor: number = 0xffff00 // Yellow by default
  private scoreMultiplier: number = 1
  private isInvincible: boolean = false
  private invincibilityEndTime: number = 0
  private invincibilityBlinkTime: number = 0
  private rotatingWeaponSystem: RotatingWeaponSystem | null = null
  private cachedRotatingWeaponSystem: RotatingWeaponSystem // Pre-created and reused

  // Object pool for bullets (set by Game)
  private bulletPool: ObjectPool<Bullet> | null = null

  // Reused spawn position for bullet fire (highest-frequency allocation in this class)
  private readonly bulletSpawnPos: THREE.Vector3 = new THREE.Vector3()

  public setBulletPool(pool: ObjectPool<Bullet>): void {
    this.bulletPool = pool
  }

  // Acquire a bullet from the pool (falls back to fresh allocation if the
  // pool has not been wired yet). Removes per-shot SphereGeometry/material
  // allocation and scene-graph dispose churn.
  private createBullet(position: THREE.Vector3, rotation: number, color: number, longRangeLevel: number, customSpeed: number | undefined, rangeBuildups: number, firepowerBuildups: number): Bullet {
    if (this.bulletPool) {
      return this.bulletPool.acquire(position, rotation, color, longRangeLevel, customSpeed, rangeBuildups, firepowerBuildups)
    }
    const bullet = new Bullet()
    bullet.activate(position, rotation, color, longRangeLevel, customSpeed, rangeBuildups, firepowerBuildups)
    return bullet
  }

  // Freeze mechanics
  private isFrozenFire: boolean = false
  private fireFreezeEndTime: number = 0
  private isFrozenThrust: boolean = false
  private thrustFreezeEndTime: number = 0

  // Active power-ups with end times and levels
  private activePowerUps: Map<string, ActivePowerUpState> = new Map()

  // Views returned by getActivePowerUps(). The HUD asks for them every frame;
  // a fresh Map plus one object (and a nested `data` object) per effect used to
  // be allocated per call. fillActivePowerUps() rewrites these in place.
  private readonly activePowerUpViews = new Map<string, ActivePowerUpView>()
  private powerUpViewNow = 0
  private powerUpViewTarget: Map<string, ActivePowerUpView> | null = null

  // Reused result buffers for shoot()/shootRear(). The caller (Game) consumes
  // the returned array synchronously, so handing back the same array is safe;
  // retaining it across calls is not (documented on both methods).
  private readonly shotBullets: Bullet[] = []
  private readonly rearShotBullets: Bullet[] = []

  // Buildup stats - permanent until death
  private speedBuildups: number = 0
  private rangeBuildups: number = 0
  private firepowerBuildups: number = 0
  private rearFireBuildups: number = 0
  private shipGlowIntensity: number = 0.0 // Visual feedback for buildups
  // updateShipGlow() output is a pure function of these two inputs; the normal
  // update path calls it every frame, so remember the last applied values.
  private glowBuildupTotal: number = -1
  private glowPowerUpCount: number = -1
  private lastRearShotTime: number = 0
  private rearFireInterval: number = 0.5 // Constant rear fire every 0.5 seconds

  // Buildup caps
  private readonly maxSpeedBuildups: number = 10 // +50% max
  private readonly maxRangeBuildups: number = 10 // +100% range
  private readonly maxFirepowerBuildups: number = 20 // +160% size, +6 bullets, huge bomb range
  private readonly maxRearFireBuildups: number = 5 // Max 5 rear fire guns

  // Summon powerup ability (grows with range buildups)
  private lastSummonTime: number = 0
  private baseSummonCooldown: number = 30 // 30 seconds base cooldown

  // Ship approach animation (level 1 intro)
  private isApproaching: boolean = false
  private approachStartY: number = -35 // Start from bottom of screen
  private approachTargetY: number = 0 // End at center
  private approachDuration: number = 2.0 // 2 seconds approach time
  private approachElapsed: number = 0

  constructor() {
    super()
    this.createMesh()
    this.createShipLight()
    this.radius = 0.65 // Increased from 0.5

    // Pre-create rotating weapon system to avoid lag on activation
    // Using 10 seconds duration (will be reset when activated)
    this.cachedRotatingWeaponSystem = new RotatingWeaponSystem(this.position.clone(), 10, 3)
  }

  private createMesh() {
    // Create a triangular ship shape pointing upward (default)
    // Front (nose) is at (0, 0.65) and back is at y = -0.65
    // Scale increased by 1.3x
    const geometry = new THREE.BufferGeometry()
    const vertices = new Float32Array([
      0, 0.65, 0,     // Nose (front) - was 0.5
      -0.52, -0.65, 0, // Back left - was -0.4, -0.5
      0.52, -0.65, 0,  // Back right - was 0.4, -0.5
    ])

    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
    geometry.computeVertexNormals()

    const material = new THREE.MeshPhongMaterial({
      color: 0x00ff00,
      shininess: 100,
      specular: 0xffffff
    })

    this.mesh = new THREE.Mesh(geometry, material)
    this.mesh.position.copy(this.position)
    this.mesh.renderOrder = 3 // Ship renders on top (highest priority)

    // Create colored outline for buildup visualization
    this.createBuildupOutline()
  }

  private createBuildupOutline() {
    // Create multiple circular glow layers for soft, rounded holy glow effect
    // Similar to: text-shadow: 0 0 20px rgba(...,0.8), 0 0 40px rgba(...,0.6), 0 0 60px rgba(...,0.4)
    const glowLayers = [
      { radius: 0.9, baseOpacity: 0.09 },   // Inner glow - brightest (halved again: bloom, not the mesh, should carry the glow)
      { radius: 1.2, baseOpacity: 0.055 },  // Middle glow
      { radius: 1.5, baseOpacity: 0.035 },  // Outer glow
      { radius: 1.8, baseOpacity: 0.02 }    // Far outer glow - softest
    ]

    glowLayers.forEach((layer, index) => {
      // Use CircleGeometry for rounded glow
      const glowGeometry = new THREE.CircleGeometry(layer.radius, 32)

      const glowMaterial = new THREE.MeshBasicMaterial({
        color: 0x00ff00,
        transparent: true,
        opacity: 0, // Start invisible, will be set based on buildups
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      })

      const glowMesh = new THREE.Mesh(glowGeometry, glowMaterial)
      glowMesh.position.copy(this.position)
      glowMesh.position.z = -0.1 - (index * 0.01) // Behind ship in z-order
      glowMesh.renderOrder = 1 // Buildup glow renders behind ship (low priority)

      // Store base opacity for this layer
      glowMesh.userData.baseOpacity = layer.baseOpacity

      this.buildupGlowLayers.push(glowMesh)
    })
  }

  public getBuildupGlowLayers(): THREE.Mesh[] {
    return this.buildupGlowLayers
  }

  private createShipLight() {
    // Create dynamic point light that follows the ship.
    //
    // LIGHT-COUNT INVARIANT (do not break): this light is created once here and
    // mounted in the scene exactly once by Game (scene.add(getShipLight())).
    // Three.js keys every material's shader program on the number of *visible*
    // lights, so removing it, re-creating it, or toggling `visible` at runtime
    // recompiles every material on screen (a measured 100-700 ms hitch). Idle is
    // intensity 0 (see updateShipGlow()/resetBuildups()); intensity, distance and
    // colour are plain uniforms and safe to animate every frame.
    this.shipLight = new THREE.PointLight(0x00ff00, 0, 0) // Start with green, 0 intensity, 0 distance
    this.shipLight.position.copy(this.position)
    this.shipLight.castShadow = false // Disable shadows for performance
  }

  /**
   * The ship's single dynamic light. It is mounted by Game once at startup and
   * must never be added/removed (or hidden) again at runtime — see
   * createShipLight() for the program-cache reason.
   */
  public getShipLight(): THREE.PointLight | null {
    return this.shipLight
  }

  private createShield() {
    // Remove old shield layers if they exist (their cached meshes are re-added below)
    for (let i = 0; i < this.shieldGlowLayers.length; i++) {
      const layer = this.shieldGlowLayers[i]
      if (layer.parent) {
        layer.parent.remove(layer)
      }
    }
    this.shieldGlowLayers = []

    // Ring meshes are built once and reused for every shield grant: creating 15
    // RingGeometry + material pairs per pickup leaked their GPU buffers (the old
    // layers were dropped from the scene without dispose()).
    if (this.shieldRingCache.length === 0) {
      this.buildShieldRings()
    }

    for (let i = 0; i < this.shieldRingCache.length; i++) {
      const shieldMesh = this.shieldRingCache[i]
      const shieldMaterial = shieldMesh.material as THREE.MeshBasicMaterial

      // Restore the pristine look — a previous shield may have expired while the
      // rings were in the low-shield warning state (red pulse).
      shieldMaterial.color.setHex(shieldMesh.userData.baseColor)
      shieldMaterial.opacity = shieldMesh.userData.baseOpacity
      shieldMesh.userData.warningMode = false

      shieldMesh.position.copy(this.position)
      shieldMesh.position.z = -0.2 - (i * 0.001) // Behind buildup glow in z-order
      this.shieldGlowLayers.push(shieldMesh)

      // Add to scene if available
      if (this.scene) {
        this.scene.add(shieldMesh)
      }
    }

    // Update visibility based on current hits
    this.updateShieldVisibility()
  }

  /** One-time creation of the reusable shield ring meshes (see createShield). */
  private buildShieldRings(): void {
    // Create rotating rings - smaller size (ship radius is 0.65)
    // Create maximum possible rings (will hide based on hits remaining)
    const maxRings = 15 // Match max shield hits
    const baseRadius = 1.0 // Start close to ship
    const radiusIncrement = 0.12 // Small spacing between rings

    for (let i = 0; i < maxRings; i++) {
      const radius = baseRadius + (i * radiusIncrement)
      const thickness = 0.08
      // Alternate rotation directions for visual variety
      const rotationSpeed = (i % 2 === 0) ? 1.2 : -0.9

      // Gradually reduce opacity and darken color for outer rings
      // Inner rings: bright cyan, full opacity
      // Outer rings: darker cyan, lower opacity
      const opacityFactor = 1.0 - (i / maxRings) * 0.4 // 100% to 60%
      const baseOpacity = 0.7 * opacityFactor

      // Darken the cyan color for outer rings (reduce brightness)
      const brightnessFactor = 1.0 - (i / maxRings) * 0.5 // 100% to 50%
      const r = Math.floor(0x00 * brightnessFactor)
      const g = Math.floor(0xff * brightnessFactor)
      const b = Math.floor(0xff * brightnessFactor)
      const ringColor = (r << 16) | (g << 8) | b

      // Create ring geometry using RingGeometry (hollow donut shape)
      const shieldGeometry = new THREE.RingGeometry(
        radius - thickness / 2, // Inner radius
        radius + thickness / 2, // Outer radius
        64 // High segment count for smooth ring
      )

      const shieldMaterial = new THREE.MeshBasicMaterial({
        color: ringColor, // Gradually darker cyan
        transparent: true,
        opacity: baseOpacity,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending // Bright glowing effect
      })

      const shieldMesh = new THREE.Mesh(shieldGeometry, shieldMaterial)
      shieldMesh.position.copy(this.position)
      shieldMesh.position.z = -0.2 - (i * 0.001) // Behind buildup glow in z-order
      shieldMesh.renderOrder = 0 // Shield renders behind everything (lowest priority)

      // Store rotation speed, base opacity, and base color in userData
      shieldMesh.userData.rotationSpeed = rotationSpeed
      shieldMesh.userData.baseOpacity = baseOpacity
      shieldMesh.userData.baseColor = ringColor
      shieldMesh.userData.ringIndex = i // Track which ring this is

      this.shieldRingCache.push(shieldMesh)
    }
  }
  
  private updateShieldVisibility(): void {
    // Show only rings corresponding to remaining hits
    // Each hit shows/hides one ring (outer rings disappear first)
    for (let i = 0; i < this.shieldGlowLayers.length; i++) {
      const layer = this.shieldGlowLayers[i]
      // Show ring if its index is less than current hits
      layer.visible = layer.userData.ringIndex < this.shieldHits
    }
  }

  public enableShield(scene: THREE.Scene): void {
    this.hasShield = true;
    this.scene = scene;
    this.createShield();

    // No need to hide buildup glow - thin rings don't overlap with it
  }
  
  public disableShield(): void {
    this.hasShield = false;
    // Remove all shield glow layers (kept in shieldRingCache for reuse)
    for (let i = 0; i < this.shieldGlowLayers.length; i++) {
      const layer = this.shieldGlowLayers[i]
      layer.visible = false
      if (layer.parent) {
        layer.parent.remove(layer)
      }
    }
    this.shieldGlowLayers = []

    // No need to restore buildup glow - it was never hidden
  }
  
  public hasShieldActive(): boolean {
    return this.hasShield;
  }

  public update(deltaTime: number, input: ShipInput, particleSystem?: ParticleSystem, soundManager?: SoundManager) {
    const currentTime = performance.now() / 1000; // Convert to seconds

    // Handle approach animation (level 1 intro) - takes priority over all controls
    GameMark('s1')
    if (this.isApproaching) {
      this.updateApproachAnimation(deltaTime)
      // Update glow layers position during approach (indexed: no per-frame closure)
      for (let i = 0; i < this.buildupGlowLayers.length; i++) {
        this.buildupGlowLayers[i].position.set(this.position.x, this.position.y, -0.1 - (i * 0.01))
      }
      // Update ship light position during approach
      if (this.shipLight) {
        this.shipLight.position.copy(this.position)
      }
      return // Skip all other updates during approach
    }

    // Update invincibility timer
    if (this.isInvincible && currentTime >= this.invincibilityEndTime) {
      this.isInvincible = false;
      // Restore full opacity
      if (this.mesh instanceof THREE.Mesh) {
        const material = this.mesh.material as THREE.MeshPhongMaterial;
        material.opacity = 1.0;
        material.transparent = false;
      }
    }

    // Update freeze timers
    if (this.isFrozenFire && currentTime >= this.fireFreezeEndTime) {
      this.isFrozenFire = false;
      // Restore normal color when fire freeze ends (force: the glow layers were
      // hidden by the frozen tint, and the buildup/power-up gate below cannot see that)
      this.updateShipGlow(true)
    }
    if (this.isFrozenThrust && currentTime >= this.thrustFreezeEndTime) {
      this.isFrozenThrust = false;
      // Restore normal color when thrust freeze ends
      this.updateShipGlow(true)
    }

    // Visual feedback for freeze states (tint ship material and hide glow)
    if (!(this.mesh instanceof THREE.Mesh)) return;
    const material = this.mesh.material as THREE.MeshPhongMaterial;
    if (this.isFrozenFire && this.isFrozenThrust) {
      // Both frozen: Bright magenta tint (mix of cyan-blue and orange)
      material.color.setHex(0xff66ff)
      material.emissive.setHex(0xff66ff)
      material.emissiveIntensity = 0.4
      this.hideBuildupGlow()
    } else if (this.isFrozenFire) {
      // Fire frozen: Bright cyan-blue tint (very visible)
      material.color.setHex(0x00ccff)
      material.emissive.setHex(0x00ccff)
      material.emissiveIntensity = 0.4
      this.hideBuildupGlow()
    } else if (this.isFrozenThrust) {
      // Thrust frozen: Bright orange tint (very visible)
      material.color.setHex(0xffaa00)
      material.emissive.setHex(0xffaa00)
      material.emissiveIntensity = 0.4
      this.hideBuildupGlow()
    } else if (!this.isInvincible) {
      // Normal: Green (only restore if not invincible, to avoid affecting blink)
      material.color.setHex(0x00ff00)
      // Restore buildup glow (will be recalculated in updateShipGlow)
      this.updateShipGlow()
    }

    // Blink effect during invincibility
    if (this.isInvincible) {
      this.invincibilityBlinkTime += deltaTime;
      material.transparent = true;
      // Blink at 8Hz (8 times per second)
      material.opacity = Math.sin(this.invincibilityBlinkTime * 8 * Math.PI) * 0.5 + 0.5;
    }

    // Update power-up timers and expire old effects
    this.updatePowerUpTimers(currentTime);
    GameMark('s3')

    // Handle rotation with angular velocity for smooth, precise control
    if (input.isPressed('ArrowLeft')) {
      // Apply rotational acceleration
      this.angularVelocity += this.rotationAcceleration * deltaTime
    } else if (input.isPressed('ArrowRight')) {
      // Apply rotational acceleration (opposite direction)
      this.angularVelocity -= this.rotationAcceleration * deltaTime
    } else {
      // Apply damping when no input - allows precise aiming
      this.angularVelocity *= this.rotationDamping

      // Stop completely when rotating very slowly - lower threshold for precision
      if (Math.abs(this.angularVelocity) < 0.005) {
        this.angularVelocity = 0
      }
    }

    // Clamp angular velocity to max rotation speed
    if (Math.abs(this.angularVelocity) > this.maxRotationSpeed) {
      this.angularVelocity = Math.sign(this.angularVelocity) * this.maxRotationSpeed
    }

    // Apply angular velocity to rotation
    this.rotation += this.angularVelocity * deltaTime
    
    // Handle thrust (forward movement)
    this.isThrusting = false
    // Braking is expressed purely as extra friction below; no flag is needed.

    if (input.isPressed('ArrowUp') && !this.isFrozenThrust) {
      this.isThrusting = true
      // Apply thrust in the direction the ship is facing
      // Ship's front is along the positive Y-axis in local space
      // After rotation, we need to calculate the forward direction
      const forwardX = Math.sin(-this.rotation)
      const forwardY = Math.cos(-this.rotation)

      // Apply acceleration in the forward direction
      this.velocity.x += forwardX * this.acceleration * deltaTime
      this.velocity.y += forwardY * this.acceleration * deltaTime

      // Create thrust particle effect
      GameMark('s5')
      if (particleSystem) {
        particleSystem.createThrustEffect(this.position, this.rotation);
      }
      GameMark('s6')

      // Play thrust sound
      if (soundManager) {
        soundManager.playThrust();
      }
      GameMark('s8')

      // Limit maximum velocity (squared compare: one sqrt only when actually over the cap)
      const vx = this.velocity.x
      const vy = this.velocity.y
      const speedSq = vx * vx + vy * vy
      if (speedSq > this.maxVelocity * this.maxVelocity) {
        const scale = this.maxVelocity / Math.sqrt(speedSq)
        this.velocity.x = vx * scale
        this.velocity.y = vy * scale
      }
    } else if (input.isPressed('ArrowDown') && !this.isFrozenThrust) {
      // Brake - apply strong friction
      this.velocity.multiplyScalar(0.90) // Strong brake

      // Stop completely when very slow
      if (this.velocity.x * this.velocity.x + this.velocity.y * this.velocity.y < 0.01) {
        this.velocity.set(0, 0, 0)
      }
    } else {
      // Apply friction when not thrusting or braking
      this.velocity.multiplyScalar(this.friction)

      // Stop completely when very slow to avoid endless drift
      if (this.velocity.x * this.velocity.x + this.velocity.y * this.velocity.y < 0.0025) {
        this.velocity.set(0, 0, 0)
      }
    }
    
    // Update position based on velocity
    this.position.x += this.velocity.x * deltaTime
    this.position.y += this.velocity.y * deltaTime
    
    // Update mesh position and rotation
    this.mesh.position.copy(this.position)
    this.mesh.rotation.z = this.rotation

    // Update buildup glow layers positions (circles don't need rotation)
    for (let i = 0; i < this.buildupGlowLayers.length; i++) {
      this.buildupGlowLayers[i].position.set(this.position.x, this.position.y, -0.1 - (i * 0.01))
    }

    // Update ship light position
    if (this.shipLight) {
      this.shipLight.position.copy(this.position)
    }

    // Update shield glow layers positions and rotation if active
    // (indexed loop, and material writes only while the low-shield warning is
    // active or when leaving it — steady state is zero material churn)
    const shieldWarning = this.hasShield && this.shieldHits === 1
    for (let i = 0; i < this.shieldGlowLayers.length; i++) {
      const layer = this.shieldGlowLayers[i]
      layer.position.set(this.position.x, this.position.y, -0.2 - (i * 0.001))
      // Rotate each ring at its own speed for dynamic effect
      const rotationSpeed = layer.userData.rotationSpeed || 0
      layer.rotation.z += rotationSpeed * deltaTime

      if (!layer.visible) continue

      const layerMaterial = layer.material as THREE.MeshBasicMaterial

      if (shieldWarning) {
        const baseOpacity = layer.userData.baseOpacity || 0.7
        // The warning colour only changes on entering the state (one setHex per
        // ring instead of one per ring per frame); the pulse below is per frame.
        if (!layer.userData.warningMode) {
          layerMaterial.color.setHex(0xff3300) // Dark orange-red
          layer.userData.warningMode = true
        }
        // Rapid pulsing at 8Hz with dramatic fade (0.1 to 1.0 opacity)
        const pulse = Math.sin(currentTime * 8 * Math.PI * 2) * 0.5 + 0.5
        layerMaterial.opacity = baseOpacity * (0.1 + 0.9 * pulse)
      } else if (layer.userData.warningMode) {
        // Leaving warning state: restore gradual color and steady opacity once
        layerMaterial.color.setHex(layer.userData.baseColor || 0x00ffff)
        layerMaterial.opacity = layer.userData.baseOpacity || 0.7
        layer.userData.warningMode = false
      }
    }

    // Update rotating weapon system if active
    if (this.rotatingWeaponSystem) {
      this.rotatingWeaponSystem.update(deltaTime, this.position);
    }
    GameMark('s10')
  }

  /** Rear fire. The returned array is reused (see rearShotBullets) — consume it synchronously. */
  public shootRear(): Bullet[] | null {
    const currentTime = performance.now() / 1000

    // Only fire if we have rear fire buildups and enough time has passed (and not frozen)
    if (this.rearFireBuildups > 0 && currentTime - this.lastRearShotTime >= this.rearFireInterval && !this.isFrozenFire) {
      this.lastRearShotTime = currentTime
      const bullets = this.rearShotBullets
      bullets.length = 0

      // Everything below is constant for the whole burst — hoisted out of the loop
      const rearOffsetX = Math.sin(-this.rotation) * -0.65
      const rearOffsetY = Math.cos(-this.rotation) * -0.65
      const rearRotation = this.rotation + Math.PI
      const rearFirepower = Math.round(this.getEffectiveFirepower() * 0.6) // ~60% of front bullet scale

      // Fire one rear bullet per buildup level (up to 5)
      for (let i = 0; i < this.rearFireBuildups; i++) {
        const bulletPosition = this.bulletSpawnPos.set(
          this.position.x + rearOffsetX,
          this.position.y + rearOffsetY,
          this.position.z
        )

        // Rear bullets: 1/2 speed, smaller base size, but grow with firepower buildups
        // Red color to distinguish from forward shots (pooled, no per-shot allocation)
        const bullet = this.createBullet(
          bulletPosition,
          rearRotation,
          0xff4444, // Red color for rear fire
          0, // No long range level
          7.5, // Half speed
          0, // No range buildups applied
          rearFirepower
        )

        // Add ship's velocity to bullet's velocity (in-place, no Vector3 clone)
        bullet.addVelocity(this.velocity)

        bullets.push(bullet)
      }

      return bullets
    }
    return null
  }

  /** Forward fire. A spread-shot result array is reused (see shotBullets) — consume it synchronously. */
  public shoot(): Bullet | Bullet[] | null {
    const currentTime = performance.now() / 1000; // Convert to seconds

    // Cannot shoot if fire is frozen
    if (this.isFrozenFire) {
      return null;
    }

    // Calculate delay based on rapid fire level
    let currentDelay = this.shootDelay // Base: 0.15s
    if (this.hasRapidFire) {
      const rapidFireData = this.activePowerUps.get('rapidFire')
      const level = rapidFireData?.level || 1
      // Formula: delay = max(0.1 / (2^level), 0.0125)
      // Level 1: 0.05s, Level 2: 0.025s, Level 3: 0.0167s, Level 4+: 0.0125s
      currentDelay = Math.max(0.1 / Math.pow(2, level), 0.0125)
    }

    // Allow shooting as long as enough time has passed since last shot
    if (currentTime - this.lastShotTime >= currentDelay) {
      this.lastShotTime = currentTime

      switch (this.weaponMode) {
        case 'spread': {
          // Create bullets in a spread pattern based on level
          const bullets = this.shotBullets
          bullets.length = 0

          // Get spread level from powerup
          const spreadData = this.activePowerUps.get('spreadShot')
          const spreadLevel = spreadData?.level || 1

          // Formula: bullets = min(3 + (level-1)*2, 11)
          // Level 1: 3, Level 2: 5, Level 3: 7, Level 4: 9, Level 5: 11
          const baseBulletCount = Math.min(3 + (spreadLevel - 1) * 2, 11)

          // Add firepower buildup bonus (stacks with spread level)
          const spreadBulletCount = baseBulletCount + Math.floor(this.firepowerBuildups / 3)

          // Calculate spread angle based on bullet count
          // More bullets = wider spread
          const spreadAngle = spreadLevel === 1 ? 0.2 : spreadLevel === 2 ? 0.25 : spreadLevel === 3 ? 0.3 : spreadLevel === 4 ? 0.35 : 0.4
          const spreadStep = spreadAngle / Math.max(spreadBulletCount - 1, 1)

          // Both are constant for the whole burst — hoisted out of the per-bullet loop
          const longRangeLevel = this.getLongRangeLevel()
          const firepower = this.getEffectiveFirepower()

          for (let i = 0; i < spreadBulletCount; i++) {
            const offset = i - (spreadBulletCount - 1) / 2
            const spreadAngle = this.rotation + offset * spreadStep

            // Calculate the nose position based on ship's rotation
            const noseOffsetX = Math.sin(-spreadAngle) * 0.65
            const noseOffsetY = Math.cos(-spreadAngle) * 0.65

            const bulletPosition = this.bulletSpawnPos.set(
              this.position.x + noseOffsetX,
              this.position.y + noseOffsetY,
              this.position.z
            )

            // Create bullet with ship's rotation, current weapon color, longRange level, and buildup bonuses (pooled)
            const bullet = this.createBullet(bulletPosition, spreadAngle, this.currentBulletColor, longRangeLevel, undefined, this.rangeBuildups, firepower)

            // Add ship's velocity to bullet's velocity (in-place, no Vector3 clone)
            bullet.addVelocity(this.velocity)

            bullets.push(bullet);
          }

          return bullets;
        }

        case 'single':
        default:
          // Create single bullet at ship's nose position
          // Calculate the nose position based on ship's rotation
          const noseOffsetX = Math.sin(-this.rotation) * 0.65
          const noseOffsetY = Math.cos(-this.rotation) * 0.65

          const bulletPosition = this.bulletSpawnPos.set(
            this.position.x + noseOffsetX,
            this.position.y + noseOffsetY,
            this.position.z
          )

          // Create bullet with ship's rotation, current weapon color, longRange level, and buildup bonuses (pooled)
          const bullet = this.createBullet(bulletPosition, this.rotation, this.currentBulletColor, this.getLongRangeLevel(), undefined, this.rangeBuildups, this.getEffectiveFirepower())

          // Add ship's velocity to bullet's velocity (in-place, no Vector3 clone)
          bullet.addVelocity(this.velocity)

          return bullet;
      }
    }
    return null;
  }

  public reset() {
    this.position.set(0, 0, 0)
    this.velocity.set(0, 0, 0)
    this.rotation = 0
    this.angularVelocity = 0
    this.mesh.position.copy(this.position)
    this.mesh.rotation.z = this.rotation

    // Enable invincibility for 5 seconds after respawn
    this.enableInvincibility(5.0)
  }

  public enableInvincibility(duration: number): void {
    this.isInvincible = true
    this.invincibilityEndTime = performance.now() / 1000 + duration
    this.invincibilityBlinkTime = 0
  }

  public isInvincibleState(): boolean {
    return this.isInvincible
  }

  public isThrustingEffect(): boolean {
    return this.isThrusting
  }
  
  public upgradeWeapon(): void {
    this.weaponLevel = Math.min(this.weaponLevel + 1, 3);
    if (this.weaponLevel >= 3) {
      this.weaponMode = 'spread';
    } else if (this.weaponLevel >= 2) {
      this.hasRapidFire = true;
    }
  }

  public setWeaponMode(mode: 'single' | 'spread'): void {
    this.weaponMode = mode;
  }
  
  public getWeaponLevel(): number {
    return this.weaponLevel;
  }
  
  public getWeaponMode(): string {
    return this.weaponMode;
  }

  public getHasRapidFire(): boolean {
    return this.hasRapidFire;
  }

  public getHasLongRange(): boolean {
    return this.hasLongRange;
  }

  public getHasSpreadShot(): boolean {
    return this.weaponMode === 'spread';
  }

  // Power-up activation methods
  public activateLaser(duration: number): void {
    const existing = this.activePowerUps.get('laser')
    const stacked = stackedNext(existing, 3) // Cap at level 3

    this.activePowerUps.set('laser', {
      endTime: performance.now() / 1000 + duration, // Reset duration
      level: stacked.level,
      collects: stacked.collects
    })
    this.updateBulletColor()
  }

  public hasLaser(): boolean {
    return this.activePowerUps.has('laser')
  }

  public getLaserLevel(): number {
    return this.activePowerUps.get('laser')?.level || 0
  }

  public activateRapidFire(duration: number): void {
    const existing = this.activePowerUps.get('rapidFire')
    const stacked = stackedNext(existing, 4) // Cap at level 4

    this.activePowerUps.set('rapidFire', {
      endTime: performance.now() / 1000 + duration, // Reset duration
      level: stacked.level,
      collects: stacked.collects
    })
    this.hasRapidFire = true
    this.updateBulletColor()
  }

  public activateSpreadShot(duration: number): void {
    const existing = this.activePowerUps.get('spreadShot')
    const stacked = stackedNext(existing, 5) // Cap at level 5

    this.activePowerUps.set('spreadShot', {
      endTime: performance.now() / 1000 + duration, // Reset duration
      level: stacked.level,
      collects: stacked.collects
    })
    this.weaponMode = 'spread'
    this.updateBulletColor()
  }

  public activateLongRange(duration: number): void {
    const existing = this.activePowerUps.get('longRange')
    const stacked = stackedNext(existing, 5) // Cap at level 5

    this.activePowerUps.set('longRange', {
      endTime: performance.now() / 1000 + duration, // Reset duration
      level: stacked.level,
      collects: stacked.collects
    })
    this.hasLongRange = true
    this.updateBulletColor()
  }

  public getLongRangeLevel(): number {
    const longRangeData = this.activePowerUps.get('longRange')
    return longRangeData?.level || 0
  }

  // Update bullet color based on active weapons
  private updateBulletColor(): void {
    // Priority: LongRange+Others > Combined (cyan) > Spread (green) > Rapid (purple) > LongRange (orange) > Default (yellow)
    if (this.hasLongRange && (this.hasRapidFire || this.weaponMode === 'spread')) {
      this.currentBulletColor = 0xff6600 // Bright orange for long range + other
    } else if (this.hasRapidFire && this.weaponMode === 'spread') {
      this.currentBulletColor = 0x00ffff // Cyan for rapid + spread
    } else if (this.weaponMode === 'spread') {
      this.currentBulletColor = 0x00ff00 // Green
    } else if (this.hasRapidFire) {
      this.currentBulletColor = 0xff00ff // Purple
    } else if (this.hasLongRange) {
      this.currentBulletColor = 0xff8800 // Orange
    } else {
      this.currentBulletColor = 0xffff00 // Yellow
    }
  }

  public activateTimedShield(duration: number, _hits: number, scene: THREE.Scene): void {
    const existing = this.activePowerUps.get('shield')

    // Add 3 hits to existing shield, or start with 3 hits
    // Cap at 15 hits total
    const currentHits = existing?.hits || 0
    const newHits = Math.min(currentHits + 3, 15)
    const stacked = stackedNext(existing, 10)

    this.activePowerUps.set('shield', {
      endTime: performance.now() / 1000 + duration, // Reset duration
      level: stacked.level,
      hits: newHits,
      collects: stacked.collects
    })
    this.hasShield = true
    this.shieldHits = newHits
    this.scene = scene

    if (!existing) {
      // Only create shield if it didn't exist
      this.createShield()
    } else {
      // Update ring visibility when stacking shields
      this.updateShieldVisibility()
    }
  }

  public activateScoreMultiplier(duration: number): void {
    const existing = this.activePowerUps.get('scoreMultiplier')
    const stacked = stackedNext(existing, 5) // Cap at level 5

    this.activePowerUps.set('scoreMultiplier', {
      endTime: performance.now() / 1000 + duration, // Reset duration
      level: stacked.level,
      collects: stacked.collects
    })

    // Formula: multiplier = min(1 + level, 6)
    // Level 1: 2x, Level 2: 3x, Level 3: 4x, Level 4: 5x, Level 5: 6x
    this.scoreMultiplier = Math.min(1 + stacked.level, 6)
  }

  public activateRotatingWeapon(_duration: number, scene: THREE.Scene, _armCount: number = 3): void {
    const existing = this.activePowerUps.get('rotatingWeapon')
    const stacked = stackedNext(existing, 4) // Cap at level 4

    // Rotating weapon is permanent - no timeout
    // Set endTime to infinity so it never expires
    this.activePowerUps.set('rotatingWeapon', {
      endTime: Infinity,
      level: stacked.level,
      collects: stacked.collects
    })
    this.scene = scene

    if (!existing) {
      // First activation: create initial system with 3 arms
      this.rotatingWeaponSystem = this.cachedRotatingWeaponSystem

      // Add all weapon arms to the scene
      for (const arm of this.rotatingWeaponSystem.getArms()) {
        scene.add(arm.getMesh())
      }
    } else if (this.rotatingWeaponSystem) {
      // Subsequent activations: add 3 more arms (cap at 12 total)
      const currentArmCount = this.rotatingWeaponSystem.getArmCount()
      if (currentArmCount < 12) {
        const armsToAdd = Math.min(3, 12 - currentArmCount)
        const newArms = this.rotatingWeaponSystem.addArms(armsToAdd)

        // Add new arms to scene
        for (const arm of newArms) {
          scene.add(arm.getMesh())
        }
      }
    }
  }

  public getRotatingWeaponSystem(): RotatingWeaponSystem | null {
    return this.rotatingWeaponSystem
  }

  public deactivateRotatingWeapon(): void {
    if (this.rotatingWeaponSystem && this.scene) {
      // Remove all weapon arms from scene
      for (const arm of this.rotatingWeaponSystem.getArms()) {
        this.scene.remove(arm.getMesh())
      }
      this.rotatingWeaponSystem = null
    }
  }

  public getScoreMultiplier(): number {
    return this.scoreMultiplier
  }

  public decrementShieldHits(): boolean {
    if (!this.hasShield) return false

    const shieldData = this.activePowerUps.get('shield')
    if (shieldData && shieldData.hits !== undefined) {
      shieldData.hits--
      this.shieldHits = shieldData.hits

      // Update ring visibility (removes outer ring)
      this.updateShieldVisibility()

      if (shieldData.hits <= 0) {
        this.expirePowerUp('shield')
        return true // Shield depleted
      }
    }
    return false
  }

  // Timer checking and expiration
  // (stable callback field: a fresh arrow per frame would allocate on every update)
  private powerUpTimerNow = 0
  private readonly expireIfElapsed = (powerUp: ActivePowerUpState, type: string): void => {
    if (this.powerUpTimerNow >= powerUp.endTime) {
      this.expirePowerUp(type)
    }
  }

  private updatePowerUpTimers(currentTime: number): void {
    this.powerUpTimerNow = currentTime
    this.activePowerUps.forEach(this.expireIfElapsed)
  }

  private expirePowerUp(type: string): void {
    this.activePowerUps.delete(type)
    // Keep the view map in sync so it keeps mirroring activePowerUps' key order.
    this.activePowerUpViews.delete(type)

    switch (type) {
      case 'rapidFire':
        this.hasRapidFire = false
        this.updateBulletColor()
        break
      case 'spreadShot':
        this.weaponMode = 'single'
        this.updateBulletColor()
        break
      case 'longRange':
        this.hasLongRange = false
        this.updateBulletColor()
        break
      case 'shield':
        this.disableShield()
        break
      case 'scoreMultiplier':
        this.scoreMultiplier = 1
        break
      case 'rotatingWeapon':
        this.deactivateRotatingWeapon()
        break
      case 'laser':
        this.updateBulletColor()
        break
    }
  }

  // Stable callback field for fillActivePowerUps() (see powerUpViewTarget).
  private readonly syncPowerUpView = (powerUp: ActivePowerUpState, type: string): void => {
    const out = this.powerUpViewTarget
    if (out === null) return

    const remaining = Math.max(0, powerUp.endTime - this.powerUpViewNow)
    // Same 10s / 15s bar scale the HUD has always used.
    const maxDuration = (type === 'scoreMultiplier' || type === 'shield') ? 15 : 10

    let view = out.get(type)
    if (!view) {
      // Allocated once per power-up activation, never per frame.
      view = { remaining, data: { percent: 0, hits: undefined } }
      out.set(type, view)
    }
    view.remaining = remaining
    view.data.percent = (remaining / maxDuration) * 100
    view.data.hits = powerUp.hits
  }

  /**
   * Zero-allocation variant of getActivePowerUps(): rewrites `out` in place,
   * reusing its entries and their view objects. Key order matches
   * activePowerUps' insertion order (views are dropped in expirePowerUp()).
   * The map is reused between calls, so copy it to keep a snapshot.
   */
  public fillActivePowerUps(out: Map<string, ActivePowerUpView>): Map<string, ActivePowerUpView> {
    this.powerUpViewNow = performance.now() / 1000
    this.powerUpViewTarget = out
    this.activePowerUps.forEach(this.syncPowerUpView)
    this.powerUpViewTarget = null
    return out
  }

  /**
   * Active power-ups for the HUD. Returns the ship's reused view map (see
   * fillActivePowerUps) — the shape is unchanged, but the returned Map is the
   * same instance on every call, so callers must consume it synchronously.
   */
  public getActivePowerUps(): Map<string, { remaining: number, data?: any }> {
    return this.fillActivePowerUps(this.activePowerUpViews)
  }

  // Buildup system methods
  public addBuildup(type: 'speed' | 'range' | 'firepower' | 'rearFire'): boolean {
    // Check if already at cap
    switch (type) {
      case 'speed':
        if (this.speedBuildups >= this.maxSpeedBuildups) {
          return false // Already maxed
        }
        this.speedBuildups++
        // Each speed buildup adds 5% to acceleration and max velocity
        this.acceleration = this.baseAcceleration * (1 + this.speedBuildups * 0.05)
        this.maxVelocity = this.baseMaxVelocity * (1 + this.speedBuildups * 0.05)
        break
      case 'range':
        if (this.rangeBuildups >= this.maxRangeBuildups) {
          return false // Already maxed
        }
        this.rangeBuildups++
        // Range is handled by bullet lifetime increase in Bullet class
        break
      case 'firepower':
        if (this.firepowerBuildups >= this.maxFirepowerBuildups) {
          return false // Already maxed
        }
        this.firepowerBuildups++
        // Firepower is handled by bullet size/count increase in shoot() method
        break
      case 'rearFire':
        if (this.rearFireBuildups >= this.maxRearFireBuildups) {
          return false // Already maxed
        }
        this.rearFireBuildups++
        // Rear fire adds constant backwards firing (handled in shootRear() method)
        break
    }

    // Update visual glow intensity based on total buildups
    this.updateShipGlow()
    return true // Successfully added
  }

  public getAvailableBuildupTypes(): ('speed' | 'range' | 'firepower' | 'rearFire')[] {
    const available: ('speed' | 'range' | 'firepower' | 'rearFire')[] = []

    if (this.speedBuildups < this.maxSpeedBuildups) {
      available.push('speed')
    }
    if (this.rangeBuildups < this.maxRangeBuildups) {
      available.push('range')
    }
    if (this.firepowerBuildups < this.maxFirepowerBuildups) {
      available.push('firepower')
    }
    if (this.rearFireBuildups < this.maxRearFireBuildups) {
      available.push('rearFire')
    }

    return available
  }

  public areAllBuildupsMaxed(): boolean {
    return this.speedBuildups >= this.maxSpeedBuildups &&
           this.rangeBuildups >= this.maxRangeBuildups &&
           this.firepowerBuildups >= this.maxFirepowerBuildups &&
           this.rearFireBuildups >= this.maxRearFireBuildups
  }

  private updateShipGlow(force: boolean = false): void {
    const totalBuildups = this.speedBuildups + this.rangeBuildups + this.firepowerBuildups + this.rearFireBuildups
    const activePowerUpCount = this.activePowerUps.size

    // Everything below is a pure function of (buildup totals, active power-up
    // count) and the static layer setup, but update() calls it every frame.
    // Skip the material/light/glow writes while neither input has changed.
    if (!force && totalBuildups === this.glowBuildupTotal && activePowerUpCount === this.glowPowerUpCount) {
      return
    }
    this.glowBuildupTotal = totalBuildups
    this.glowPowerUpCount = activePowerUpCount

    // Cap glow intensity at 1.0 across full buildup range (max 45 buildups)
    this.shipGlowIntensity = Math.min(totalBuildups / 45, 1.0)

    // Color scheme:
    // Speed = Cyan (0x00ffff) - fast movement
    // Range = Orange (0xff8800) - reach/distance
    // Firepower = Red (0xff3333) - destructive power
    // RearFire = Purple (0xff00ff) - tactical defense

    let outlineColor = 0x00ff00 // Default green
    let glowColor = 0x00ff00 // Default green

    if (totalBuildups > 0) {
      // Mix colors based on buildup proportions
      const speedRatio = this.speedBuildups / totalBuildups
      const rangeRatio = this.rangeBuildups / totalBuildups
      const firepowerRatio = this.firepowerBuildups / totalBuildups
      const rearFireRatio = this.rearFireBuildups / totalBuildups

      // Determine dominant color (highest ratio)
      if (speedRatio >= Math.max(rangeRatio, firepowerRatio, rearFireRatio)) {
        outlineColor = 0x00ffff // Cyan for speed
        glowColor = 0x00ffff
      } else if (rangeRatio >= Math.max(firepowerRatio, rearFireRatio)) {
        outlineColor = 0xff8800 // Orange for range
        glowColor = 0xff8800
      } else if (firepowerRatio >= rearFireRatio) {
        outlineColor = 0xff3333 // Red for firepower
        glowColor = 0xff3333
      } else {
        outlineColor = 0xff00ff // Purple for rear fire
        glowColor = 0xff00ff
      }

      // If buildups are balanced (no single type dominates), blend toward white
      const maxRatio = Math.max(speedRatio, rangeRatio, firepowerRatio, rearFireRatio)
      if (maxRatio < 0.5 && totalBuildups >= 4) {
        // Balanced build = whitish/rainbow glow
        outlineColor = 0xaaffff
        glowColor = 0xaaffff
      }
    }

    // Update ship material emissive glow
    if (this.mesh instanceof THREE.Mesh) {
      const material = this.mesh.material as THREE.MeshPhongMaterial
      material.emissive.setHex(glowColor)
      material.emissiveIntensity = this.shipGlowIntensity * 0.15 // Subtle glow, max 0.15 (halved: bloom carries the ship now)
    }

    // Update dynamic point light based on buildups and active power-ups
    if (this.shipLight) {
      // Base light from buildups (0-45 buildups = 0-1.0 intensity)
      let lightIntensity = this.shipGlowIntensity * 4.0 // 0 to 4.0 from buildups alone (doubled)

      // Add bonus intensity from active power-ups (each adds 0.5)
      lightIntensity += activePowerUpCount * 0.5

      // Cap at reasonable maximum (godly glow at full power)
      lightIntensity = Math.min(lightIntensity, 8.0)

      // Light distance scales with intensity (affects much larger area at high power)
      // Range: 0 to 48 units (illuminates asteroids and enemies at greater distance)
      const lightDistance = lightIntensity * 6.0

      this.shipLight.intensity = lightIntensity
      this.shipLight.distance = lightDistance
      this.shipLight.color.setHex(glowColor)
    }

    // Update all glow layers for soft, multi-layered glow effect (indexed loop:
    // no closure per call)
    const intensityMultiplier = Math.min(totalBuildups / 45, 1.0)
    const glowScale = 1.0 + Math.min(totalBuildups * 0.009, 0.4)
    for (let i = 0; i < this.buildupGlowLayers.length; i++) {
      const layer = this.buildupGlowLayers[i]
      const glowMaterial = layer.material as THREE.MeshBasicMaterial
      glowMaterial.color.setHex(outlineColor)

      if (totalBuildups > 0) {
        // Each layer has a base opacity (stored in userData)
        // Scale linearly based on total buildups across FULL RANGE (0-45)
        // Max buildups: Speed(10) + Range(10) + Firepower(20) + RearFire(5) = 45 total
        // At 1 buildup: 2.2%, At 10: 22%, At 20: 44%, At 30: 67%, At 45: 100%
        const baseOpacity = layer.userData.baseOpacity as number
        glowMaterial.opacity = baseOpacity * intensityMultiplier

        // Scale grows from 1.0 to 1.4 across full buildup range (expanding glow)
        // At 45 buildups: 40% size increase
        layer.scale.set(glowScale, glowScale, 1.0)
      } else {
        glowMaterial.opacity = 0
        layer.scale.set(1.0, 1.0, 1.0)
      }
    }
  }

  /** Hide the buildup glow while a freeze effect tints the ship (indexed loop). */
  private hideBuildupGlow(): void {
    for (let i = 0; i < this.buildupGlowLayers.length; i++) {
      (this.buildupGlowLayers[i].material as THREE.MeshBasicMaterial).opacity = 0
    }
  }

  public resetBuildups(): void {
    this.speedBuildups = 0
    this.rangeBuildups = 0
    this.firepowerBuildups = 0
    this.rearFireBuildups = 0
    this.shipGlowIntensity = 0.0
    // State was reset by hand below; let the next updateShipGlow() recompute
    // instead of short-circuiting on the previous input values.
    this.glowBuildupTotal = -1
    this.glowPowerUpCount = -1

    // Reset stats to base values
    this.acceleration = this.baseAcceleration
    this.maxVelocity = this.baseMaxVelocity

    // Remove glow
    if (this.mesh instanceof THREE.Mesh) {
      const material = this.mesh.material as THREE.MeshPhongMaterial
      material.emissive.setHex(0x000000)
      material.emissiveIntensity = 0.0
    }

    // Reset ship light
    if (this.shipLight) {
      this.shipLight.intensity = 0
      this.shipLight.distance = 0
    }

    // Hide all glow layers and reset scale
    this.buildupGlowLayers.forEach((layer) => {
      const glowMaterial = layer.material as THREE.MeshBasicMaterial
      glowMaterial.opacity = 0
      layer.scale.set(1.0, 1.0, 1.0)
    })
  }

  public reduceBuildupsOnDeath(): void {
    // Keep only 50% of buildups (rounded down) - significant penalty for death
    this.speedBuildups = Math.floor(this.speedBuildups * 0.5)
    this.rangeBuildups = Math.floor(this.rangeBuildups * 0.5)
    this.firepowerBuildups = Math.floor(this.firepowerBuildups * 0.5)
    this.rearFireBuildups = Math.floor(this.rearFireBuildups * 0.5)

    // Recalculate stats based on reduced buildups
    this.acceleration = this.baseAcceleration * (1 + this.speedBuildups * 0.05)
    this.maxVelocity = this.baseMaxVelocity * (1 + this.speedBuildups * 0.05)

    // Update glow to reflect reduced buildups
    this.updateShipGlow()
  }

  public getSpeedBuildups(): number {
    return this.speedBuildups
  }

  public getRangeBuildups(): number {
    return this.rangeBuildups
  }

  public getEffectiveFirepower(): number {
    // Combine permanent firepower buildups with active weapon powerup levels
    const rapidLevel = this.activePowerUps.get('rapidFire')?.level || 0
    const spreadLevel = this.activePowerUps.get('spreadShot')?.level || 0
    return this.firepowerBuildups + rapidLevel + spreadLevel
  }

  public getFirepowerBuildups(): number {
    return this.firepowerBuildups
  }

  /**
   * Strength (0..1) of the anti-gravity field projected by the shield aura.
   *
   * The field is deliberately a property of the visible aura: no shield means
   * no rings, so it means no push either. A fresh pickup (3 hits) is a subtle
   * ~0.31, a fully stacked 15-hit shield is 1.
   */
  public getForceFieldStrength(): number {
    if (!this.hasShield || this.shieldHits <= 0) return 0
    return strengthFromShieldHits(this.shieldHits)
  }

  public getRearFireBuildups(): number {
    return this.rearFireBuildups
  }

  public getTotalBuildups(): number {
    return this.speedBuildups + this.rangeBuildups + this.firepowerBuildups + this.rearFireBuildups
  }

  // Summon powerup ability - cooldown decreases with range buildups
  public getSummonCooldown(): number {
    // Each range buildup reduces cooldown by 2 seconds (max -20 seconds at 10 buildups)
    const cooldownReduction = this.rangeBuildups * 2
    return Math.max(this.baseSummonCooldown - cooldownReduction, 10) // Minimum 10 seconds
  }

  public canSummonPowerup(): boolean {
    const currentTime = performance.now() / 1000
    const cooldown = this.getSummonCooldown()
    return (currentTime - this.lastSummonTime) >= cooldown
  }

  public getSummonCooldownRemaining(): number {
    const currentTime = performance.now() / 1000
    const cooldown = this.getSummonCooldown()
    const elapsed = currentTime - this.lastSummonTime
    return Math.max(0, cooldown - elapsed)
  }

  public attemptSummonPowerup(): boolean {
    if (this.canSummonPowerup()) {
      this.lastSummonTime = performance.now() / 1000
      return true // Summon successful
    }
    return false // Still on cooldown
  }

  public activateBomb(duration: number): void {
    const existing = this.activePowerUps.get('bomb')
    const stacked = stackedNext(existing, 3) // Cap at level 3

    this.activePowerUps.set('bomb', {
      endTime: performance.now() / 1000 + duration, // Reset duration
      level: stacked.level,
      collects: stacked.collects
    })
  }

  public getBombLevel(): number {
    const bombData = this.activePowerUps.get('bomb')
    return bombData?.level || 0
  }

  public getPowerUpLevel(type: string): number {
    return this.activePowerUps.get(type)?.level || 0
  }

  public getPowerUpHits(type: string): number | undefined {
    return this.activePowerUps.get(type)?.hits
  }

  // Freeze mechanics methods
  public freezeFire(duration: number): void {
    this.isFrozenFire = true
    this.fireFreezeEndTime = performance.now() / 1000 + duration
  }

  public freezeThrust(duration: number): void {
    this.isFrozenThrust = true
    this.thrustFreezeEndTime = performance.now() / 1000 + duration
  }

  public isFrozenFireState(): boolean {
    return this.isFrozenFire
  }

  public isFrozenThrustState(): boolean {
    return this.isFrozenThrust
  }

  public getFireFreezeRemaining(): number {
    if (!this.isFrozenFire) return 0
    const currentTime = performance.now() / 1000
    return Math.max(0, this.fireFreezeEndTime - currentTime)
  }

  public getThrustFreezeRemaining(): number {
    if (!this.isFrozenThrust) return 0
    const currentTime = performance.now() / 1000
    return Math.max(0, this.thrustFreezeEndTime - currentTime)
  }

  // Ship approach animation methods (level 1 intro)
  public startApproachAnimation(): void {
    this.isApproaching = true
    this.approachElapsed = 0
    // Position ship at bottom of screen
    this.position.set(0, this.approachStartY, 0)
    this.velocity.set(0, 0, 0)
    this.rotation = 0
    this.angularVelocity = 0
    this.mesh.position.copy(this.position)
    this.mesh.rotation.z = this.rotation
  }

  public isInApproachAnimation(): boolean {
    return this.isApproaching
  }

  private updateApproachAnimation(deltaTime: number): void {
    this.approachElapsed += deltaTime

    // Calculate smooth easing (ease-out cubic for smooth deceleration)
    const t = Math.min(this.approachElapsed / this.approachDuration, 1.0)
    const easedT = 1 - Math.pow(1 - t, 3)

    // Interpolate position from start to target
    const newY = this.approachStartY + (this.approachTargetY - this.approachStartY) * easedT
    this.position.y = newY

    // Update mesh position
    this.mesh.position.copy(this.position)

    // End animation when complete
    if (t >= 1.0) {
      this.isApproaching = false
      this.position.y = this.approachTargetY
      this.mesh.position.copy(this.position)
    }
  }

  public getType(): EntityType {
    return 'ship'
  }
}