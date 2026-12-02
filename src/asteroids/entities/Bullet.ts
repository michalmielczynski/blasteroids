import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'
import type { ParticleSystem } from '../systems/ParticleSystem'
import { bloomEmissiveCompensation } from '../systems/PostProcessing'

// One unit sphere shared by every bullet: each shot only scales its mesh, and
// the pool can grow to hundreds of instances, so paying the geometry + GPU
// upload once (instead of once per pooled bullet) is pure win.
let bulletGeometry: THREE.SphereGeometry | null = null
function getBulletGeometry(): THREE.SphereGeometry {
  if (!bulletGeometry) {
    bulletGeometry = new THREE.SphereGeometry(1, 8, 8)
  }
  return bulletGeometry
}

export class Bullet extends Entity {
  private speed: number = 15
  private age: number = 0
  private maxAge: number = 1.5 // Maximum lifetime in seconds
  private lastTrailTime: number = 0
  private initialSize: number = 0.3 // Start larger (visible on screen)
  private finalSize: number = 0.1 // End smaller
  // Audit note (projectile-material pass): a bullet owns exactly ONE
  // MeshPhongMaterial - the geometry above is shared and there is no texture.
  // That material is deliberately NOT shared per colour: update() fades
  // emissiveIntensity AND opacity for each bullet from its own age (1.0 -> 0.2
  // over maxAge), so a shared material would make every bullet of a colour dim
  // in lock-step and the visible fade would follow whichever bullet happened to
  // be drawn last. The cost stays bounded by the pool (50 pre-warmed, grown on
  // demand = max simultaneously live bullets), and every bullet material has an
  // identical configuration, so they all share one compiled shader program.
  private material!: THREE.MeshPhongMaterial
  private isLongRange: boolean = false
  private waveBurst: boolean = false // Synchronized wave-burst shot (non-lethal)
  /**
   * Emissive multiplier for this bullet's colour, so a magenta or red tracer
   * clears the bloom threshold the way a yellow one does (see
   * `bloomEmissiveCompensation`). The lifetime fade scales THIS, not 1.0, so
   * every colour dims by the same fraction instead of falling out of the glow
   * at a different point in its flight.
   */
  private baseEmissive: number = 1

  constructor() {
    super()
  }

  public activate(position: THREE.Vector3, rotation: number, color: number = 0xffff00, longRangeLevel: number = 0, customSpeed?: number, rangeBuildups: number = 0, firepowerBuildups: number = 0): void {
    this.position.copy(position)
    this.rotation = rotation
    this.age = 0
    this.isLongRange = longRangeLevel > 0
    this.waveBurst = false

    // Reset to base defaults every time
    this.initialSize = 0.12
    this.finalSize = 0.05
    this.speed = 15
    this.maxAge = 1.5

    // Use custom speed if provided
    if (customSpeed !== undefined) {
      this.speed = customSpeed
    }

    // Long range bullets based on level
    if (longRangeLevel > 0) {
      this.speed = 25
      const rangeMultiplier = Math.min(1 + longRangeLevel, 6)
      this.maxAge = 1.5 * rangeMultiplier
      this.initialSize = 0.14
      this.finalSize = 0.06
    }

    // Apply range buildups (each adds 10% to max age)
    this.maxAge = this.maxAge * (1 + rangeBuildups * 0.1)

    // Apply firepower buildups (each adds 25% to bullet size for visible progression)
    const sizeMultiplier = 1 + firepowerBuildups * 0.25
    this.initialSize = this.initialSize * sizeMultiplier
    this.finalSize = this.finalSize * sizeMultiplier

    this.radius = this.initialSize

    // Recomputed per shot: the colour changes with every weapon power-up.
    this.baseEmissive = bloomEmissiveCompensation(color)

    // Set velocity based on rotation
    this.velocity.x = Math.sin(-rotation) * this.speed
    this.velocity.y = Math.cos(-rotation) * this.speed

    if (!this.mesh) {
      this.createMesh(color)
    } else {
      const material = this.material
      material.color.setHex(color)
      material.emissive.setHex(color)
      material.emissiveIntensity = this.baseEmissive
      material.opacity = 1.0
      this.mesh.position.copy(this.position)
    }

    // Set initial scale immediately so bullet appears correct size from frame 1 (no flash at wrong size)
    this.mesh.scale.set(this.initialSize, this.initialSize, this.initialSize)
  }

  public setWaveBurst(value: boolean): void {
    this.waveBurst = value
    if (value) {
      // Distinct look: a fat, hot white-cyan dot - clearly not one of the
      // player's tracers. It has to be readable from the far side of the arena
      // as a wall of three, so it is drawn well above a normal bullet's size
      // (0.12 -> 0.32). The hit radius stays smaller than the glow, so flying
      // through the outer rim is survivable.
      this.initialSize = 0.32
      this.finalSize = 0.18
      this.radius = 0.22
      this.baseEmissive = bloomEmissiveCompensation(0xeeffff) * 1.6
      if (this.material) {
        this.material.color.setHex(0xeeffff)
        this.material.emissive.setHex(0xeeffff)
        this.material.emissiveIntensity = this.baseEmissive
        this.material.opacity = 1.0
      }
      // Snap the mesh to the fresh size immediately - update() only smooths
      // the fade, it would otherwise leave a stale scale for one frame.
      if (this.mesh) {
        this.mesh.scale.set(this.initialSize, this.initialSize, this.initialSize)
      }
    }
  }

  public isWaveBurst(): boolean {
    return this.waveBurst
  }

  public deactivate(): void {
    if (this.mesh && this.mesh.visible !== undefined) {
      this.mesh.visible = false
    }
    this.age = Infinity
  }

  public dispose(): void {
    // Geometry is shared by all bullets (see getBulletGeometry) — only the
    // per-instance material is owned by this entity.
    if (this.material) {
      this.material.dispose()
    }
  }

  private createMesh(color: number): void {
    this.material = new THREE.MeshPhongMaterial({
      color: color,
      emissive: color,
      emissiveIntensity: this.baseEmissive,
      transparent: true,
      opacity: 1.0
    })

    this.mesh = new THREE.Mesh(getBulletGeometry(), this.material)
    this.mesh.position.copy(this.position)
  }

  // Typed second parameter instead of `...args`: the rest-parameter array was
  // allocated once per bullet per frame (thousands of arrays/second at peak).
  public update(deltaTime: number, particleSystem?: ParticleSystem) {
    // Update position based on velocity
    this.position.x += this.velocity.x * deltaTime
    this.position.y += this.velocity.y * deltaTime

    // Update age
    this.age += deltaTime

    // Calculate lifetime ratio (0 = just spawned, 1 = about to die)
    const lifetimeRatio = Math.min(this.age / this.maxAge, 1.0)

    // Scale size from large to small over lifetime (use absolute world-space size, not ratio)
    const currentSize = this.initialSize + (this.finalSize - this.initialSize) * lifetimeRatio
    this.mesh.scale.set(currentSize, currentSize, currentSize)

    // Fade brightness and opacity over lifetime
    // Start bright (1.0) and fade to dim (0.2), scaled by the colour's bloom
    // compensation so the halo fades with the tracer instead of snapping off.
    // A wave-burst wall must stay readable for its whole flight; a normal
    // tracer is allowed to dim out.
    const brightness = this.waveBurst ? 1.0 - (lifetimeRatio * 0.25) : 1.0 - (lifetimeRatio * 0.8)
    this.material.emissiveIntensity = brightness * this.baseEmissive
    this.material.opacity = brightness

    // Create bullet trail effect periodically (less frequently as bullet ages)
    if (particleSystem) {
      this.lastTrailTime += deltaTime;
      if (this.lastTrailTime > 0.05) { // Create trail every 50ms
        particleSystem.createBulletTrail(this.position, this.rotation);
        this.lastTrailTime = 0;
      }
    }

    // Update mesh position
    this.mesh.position.copy(this.position)
  }

  public getAge(): number {
    return this.age
  }

  /**
   * In-place velocity boost (used by the ship when firing). Avoids the
   * getVelocity().add(...) clone that allocated a Vector3 per bullet fired.
   */
  public addVelocity(delta: THREE.Vector3): void {
    this.velocity.add(delta)
  }

  public getMaxAge(): number {
    return this.maxAge
  }

  public getType(): EntityType {
    return 'bullet'
  }
}
