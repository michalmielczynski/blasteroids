import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'

export type AsteroidSize = 'xlarge' | 'large' | 'medium' | 'small' | 'tiny'

// Wave-based color palettes - SUBTLE tinting for visual progression.
// Hoisted to module scope: building this table per asteroid spawn was pure garbage.
const WAVE_PALETTES = [
  { base: 0x7A6A5A, emissive: 0x4A3322 }, // Wave 1: Warm Brown
  { base: 0x6A7A85, emissive: 0x334455 }, // Wave 2: Ocean Blue
  { base: 0x7A6A85, emissive: 0x442255 }, // Wave 3: Soft Purple
  { base: 0x8A6A50, emissive: 0x553322 }, // Wave 4: Dusty Orange
  { base: 0x6A7A65, emissive: 0x334433 }, // Wave 5: Muted Green
  { base: 0x7A5555, emissive: 0x442222 }, // Wave 6: Dark Red
  { base: 0x6A7A7A, emissive: 0x335555 }, // Wave 7: Pale Cyan
  { base: 0x8A7A60, emissive: 0x554433 }, // Wave 8: Faded Gold
  { base: 0x7A7A60, emissive: 0x444422 }, // Wave 9: Olive
  { base: 0x7A6A7A, emissive: 0x442244 }, // Wave 10+: Dusky Magenta
] as const

// Asteroid silhouette is fully determined by (geometryType, size, wave-scale
// bucket, variant). Caching shareable BufferGeometries removes per-spawn CPU
// tessellation + GPU uploads.
const GEOMETRY_CACHE = new Map<string, THREE.BufferGeometry>()

// Number of baked silhouettes per (type, size, wave) bucket. Each one is a
// separate cached geometry, so this multiplies the cache size, not the per-frame cost.
const SHAPE_VARIANTS = 5

/**
 * Integer lattice hash -> [-1, 1]. Deterministic in (i, j, k, seed), which is
 * what keeps a displaced polyhedron welded: three's polyhedron geometries are
 * non-indexed, so the same corner appears in several triangles and must get
 * the same offset every time.
 */
function latticeHash(i: number, j: number, k: number, seed: number): number {
  let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1274126177) + Math.imul(seed, 1442695041)) | 0
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  n ^= n >>> 16
  return (n >>> 0) / 2147483647 - 1
}

/** Trilinear value noise on an integer lattice, smoothstep-faded between cells. */
function valueNoise(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const zi = Math.floor(z)
  const xf = x - xi
  const yf = y - yi
  const zf = z - zi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const w = zf * zf * (3 - 2 * zf)

  const c000 = latticeHash(xi, yi, zi, seed)
  const c100 = latticeHash(xi + 1, yi, zi, seed)
  const c010 = latticeHash(xi, yi + 1, zi, seed)
  const c110 = latticeHash(xi + 1, yi + 1, zi, seed)
  const c001 = latticeHash(xi, yi, zi + 1, seed)
  const c101 = latticeHash(xi + 1, yi, zi + 1, seed)
  const c011 = latticeHash(xi, yi + 1, zi + 1, seed)
  const c111 = latticeHash(xi + 1, yi + 1, zi + 1, seed)

  const x00 = c000 + (c100 - c000) * u
  const x10 = c010 + (c110 - c010) * u
  const x01 = c001 + (c101 - c001) * u
  const x11 = c011 + (c111 - c011) * u
  const y0 = x00 + (x10 - x00) * v
  const y1 = x01 + (x11 - x01) * v
  return y0 + (y1 - y0) * w
}

/**
 * Carves the low-poly primitives into rocky silhouettes and grimes the surface.
 * Runs once per cache key (a few hundred vertices), never per frame.
 *
 * Displacement is radial and noise-driven; the per-instance non-uniform scale
 * in createMesh() stays, because noise alone still reads as a sphere.
 */
function displaceAsteroid(geometry: THREE.BufferGeometry, radius: number, seed: number): void {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute
  const xyz = new THREE.Vector3()

  // Two octaves: broad lumps first, then a finer crackle on top.
  const amp1 = 0.24
  const amp2 = 0.09

  for (let i = 0; i < position.count; i++) {
    xyz.fromBufferAttribute(position, i)
    const len = xyz.length()
    if (len < 1e-6) continue
    const nx = xyz.x / len
    const ny = xyz.y / len
    const nz = xyz.z / len

    // Noise is sampled on a unit sphere, so every size bucket and radius gets
    // the same silhouette shape instead of a stretched version of it.
    const lump = valueNoise(nx * 2.1 + 11, ny * 2.1 + 11, nz * 2.1 + 11, seed)
    const crackle = valueNoise(nx * 5.7 - 3, ny * 5.7 - 3, nz * 5.7 - 3, seed + 977)
    const offset = 1 + lump * amp1 + crackle * amp2

    position.setXYZ(i, nx * len * offset, ny * len * offset, nz * len * offset)
  }

  position.needsUpdate = true

  // Flat shading reads the face normal off the triangle, but the material still
  // asks for a normal attribute — recompute it from the displaced positions.
  geometry.computeVertexNormals()

  // Per-facet albedo: flat shading shows one value per triangle, so jittering
  // whole facets (not single vertices) gives a speckled rock instead of noise.
  const facets = Math.floor(position.count / 3)
  const colors = new Float32Array(position.count * 3)
  for (let f = 0; f < facets; f++) {
    const tint = 1 + valueNoise(f * 1.7, f * 0.9, f * 2.3, seed + 313) * 0.16
    for (let v = 0; v < 3; v++) {
      const c = (f * 3 + v) * 3
      colors[c] = tint
      colors[c + 1] = tint
      colors[c + 2] = tint
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
}

function getAsteroidGeometry(
  geometryType: number,
  radius: number,
  cacheKey: string,
  seed: number
): THREE.BufferGeometry {
  const cached = GEOMETRY_CACHE.get(cacheKey)
  if (cached) return cached

  let geometry: THREE.BufferGeometry
  switch (geometryType) {
    case 0:
      geometry = new THREE.IcosahedronGeometry(radius, 2)
      break
    case 1:
      geometry = new THREE.DodecahedronGeometry(radius, 1)
      break
    case 2:
      geometry = new THREE.OctahedronGeometry(radius, 1)
      break
    default:
      geometry = new THREE.SphereGeometry(radius, 12, 9)
      break
  }

  displaceAsteroid(geometry, radius, seed)
  GEOMETRY_CACHE.set(cacheKey, geometry)
  return geometry
}

export class Asteroid extends Entity {
  private size: AsteroidSize
  private rotationSpeed: THREE.Vector3
  private material!: THREE.MeshStandardMaterial
  private pulseSpeed: number
  private pulseOffset: number
  private wave: number
  private health: number
  private maxHealth: number
  private isWarping: boolean = false
  private warpProgress: number = 0
  private warpDuration: number = 1.0 // 1 second warp-in
  private targetScale: THREE.Vector3 = new THREE.Vector3(1, 1, 1)
  private targetVelocity: THREE.Vector3 = new THREE.Vector3(0, 0, 0) // Stored velocity for after warp-in
  private isDying: boolean = false // Death animation for smallest rocks
  private deathProgress: number = 0
  private deathDuration: number = 0.5 // 0.5 second death animation
  private isShattering: boolean = false // Parent collapsing into its children
  private isSplitting: boolean = false // Split animation when breaking
  private splitProgress: number = 0
  private splitDuration: number = 0.26 // 0.26 second grow-in of a fresh fragment
  private emissiveHex: number = 0x4A3322 // Resting emissive color for this wave
  private hitFlashTimer: number = 0 // Replaces the per-hit setTimeout + palette array
  private isDiamondCarrier: boolean = false
  private animTime: number = 0 // Local clock (avoids a performance.now() call per frame)

  // `enableWarpIn` is kept for call-site compatibility; the warp-in is started
  // explicitly through enableWarpIn() by whoever spawns the rock.
  constructor(size: AsteroidSize, position: THREE.Vector3, wave: number = 1, _enableWarpIn: boolean = false) {
    super()
    this.size = size
    this.position.copy(position)
    this.wave = wave

    // Rotation speed based on size - majestic for large, faster for small
    // Larger rocks rotate more slowly and majestically, smaller ones spin faster
    let baseRotationSpeed: number
    switch (this.size) {
      case 'xlarge':
        baseRotationSpeed = 0.3 + Math.random() * 0.4 // 0.3-0.7 rad/s - very slow, majestic
        break
      case 'large':
        baseRotationSpeed = 0.5 + Math.random() * 0.5 // 0.5-1.0 rad/s - slow
        break
      case 'medium':
        baseRotationSpeed = 0.8 + Math.random() * 0.6 // 0.8-1.4 rad/s - moderate
        break
      case 'small':
        baseRotationSpeed = 1.2 + Math.random() * 0.8 // 1.2-2.0 rad/s - fast
        break
      case 'tiny':
        baseRotationSpeed = 1.8 + Math.random() * 1.2 // 1.8-3.0 rad/s - very fast
        break
    }

    // Prefer rotation around one primary axis (more natural) with subtle secondary rotations
    // Choose primary axis randomly
    const primaryAxis = Math.floor(Math.random() * 3) // 0=x, 1=y, 2=z
    this.rotationSpeed = new THREE.Vector3(0, 0, 0)
    
    // Primary rotation axis gets full speed
    this.rotationSpeed.setComponent(primaryAxis, baseRotationSpeed * (Math.random() > 0.5 ? 1 : -1))
    
    // Secondary axes get 10-30% of primary speed for subtle wobble
    const secondaryAmount = 0.1 + Math.random() * 0.2
    for (let i = 0; i < 3; i++) {
      if (i !== primaryAxis) {
        this.rotationSpeed.setComponent(i, baseRotationSpeed * secondaryAmount * (Math.random() > 0.5 ? 1 : -1))
      }
    }

    // Pulsing parameters for dynamic emissive effect
    this.pulseSpeed = 0.5 + Math.random() * 1.5
    this.pulseOffset = Math.random() * Math.PI * 2

    // Alternating difficulty: Asteroids only upgrade on EVEN waves
    // Wave 1→1, Wave 2→2, Wave 3→2, Wave 4→3, Wave 5→3, etc.
    const asteroidEffectiveWave = 1 + Math.floor(this.wave / 2)

    // Set velocity (scales with asteroid difficulty)
    const baseSpeed = 4
    const waveSpeedBonus = Math.min(asteroidEffectiveWave * 0.3, 6) // Up to +6 speed by wave 20
    const totalSpeed = baseSpeed + waveSpeedBonus
    this.velocity.set(
      (Math.random() - 0.5) * totalSpeed,
      (Math.random() - 0.5) * totalSpeed,
      0
    )

    // Set size, radius, and health based on size type
    // Scale size progressively with asteroid difficulty (up to 3x by wave 10)
    const waveScale = Math.min(1.0 + (asteroidEffectiveWave - 1) * 0.2, 3.0) // 1.0x to 3.0x scaling

    // Volume-conserving radii: when splitting, total volume of children = parent volume
    // xlarge splits into 3 children, others split into 2
    // For 2 children: r_child = r_parent / ∛2 ≈ r_parent / 1.26
    // For 3 children: r_child = r_parent / ∛3 ≈ r_parent / 1.442
    switch (this.size) {
      case 'xlarge':
        this.radius = 3.0 * waveScale // Base 3.0 (splits into 3× large)
        this.health = 5 // 5 hits to destroy - shows visible damage progression
        this.maxHealth = 5
        break
      case 'large':
        this.radius = 2.08 * waveScale // 3.0 / 1.442 ≈ 2.08 (splits into 2× medium)
        this.health = 4 // 4 hits to destroy
        this.maxHealth = 4
        break
      case 'medium':
        this.radius = 1.65 * waveScale // 2.08 / 1.26 ≈ 1.65 (splits into 2× small)
        this.health = 3 // 3 hits to destroy
        this.maxHealth = 3
        break
      case 'small':
        this.radius = 1.31 * waveScale // 1.65 / 1.26 ≈ 1.31 (splits into 2× tiny)
        this.health = 2 // 2 hits to destroy
        this.maxHealth = 2
        break
      case 'tiny':
        this.radius = 1.04 * waveScale // 1.31 / 1.26 ≈ 1.04 (final, doesn't split)
        this.health = 1 // 1 hit to destroy
        this.maxHealth = 1
        break
    }

    this.createMesh()
  }

  private createMesh() {
    // Use improved Three.js primitives with better detail levels
    // Create visual variety through geometry choice and scaling
    const geometryType = Math.floor(Math.random() * 4)

    // Geometry is identical for (type, size, effective wave, variant) - share
    // cached instances. The variant keeps two rocks of the same kind from being
    // mirror-image clones without adding any per-spawn work.
    const effectiveWave = Math.min(1 + Math.floor(this.wave / 2), 11)
    const variant = Math.floor(Math.random() * SHAPE_VARIANTS)
    const geometry = getAsteroidGeometry(
      geometryType,
      this.radius,
      `${geometryType}:${this.size}:${effectiveWave}:${variant}`,
      (geometryType * 7919 + variant * 104729 + effectiveWave * 15485863) | 0
    )

    // Select palette based on wave (cycle through if wave > 10)
    const paletteIndex = Math.min(this.wave - 1, WAVE_PALETTES.length - 1)
    const palette = WAVE_PALETTES[paletteIndex]
    this.emissiveHex = palette.emissive

    // Enhanced color variation using HSL for more natural variations
    const baseColor = new THREE.Color(palette.base)
    const emissiveColor = new THREE.Color(palette.emissive)

    // Convert to HSL for better color variations
    const baseHSL = { h: 0, s: 0, l: 0 }
    baseColor.getHSL(baseHSL)

    // Apply subtle HSL variations
    baseHSL.h += (Math.random() - 0.5) * 0.05 // ±5% hue shift
    baseHSL.s = Math.max(0, Math.min(1, baseHSL.s + (Math.random() - 0.5) * 0.15)) // ±15% saturation
    baseHSL.l = Math.max(0, Math.min(1, baseHSL.l + (Math.random() - 0.5) * 0.2)) // ±20% lightness

    baseColor.setHSL(baseHSL.h, baseHSL.s, baseHSL.l)

    // Subtle emissive variation (just brightness)
    const emissiveVariation = 0.85 + Math.random() * 0.3 // 0.85 to 1.15
    emissiveColor.multiplyScalar(emissiveVariation)

    // Create material with PBR properties for realistic lighting
    this.material = new THREE.MeshStandardMaterial({
      color: baseColor,
      emissive: emissiveColor,
      emissiveIntensity: 0.15, // Much more subtle glow
      roughness: 0.85 + Math.random() * 0.15, // Very rough surface (0.85-1.0)
      metalness: 0.1 + Math.random() * 0.25, // Slightly metallic minerals (0.1-0.35)
      flatShading: true, // Angular, faceted look
      vertexColors: true, // Per-facet albedo baked into the cached geometry
    })

    this.mesh = new THREE.Mesh(geometry, this.material)
    this.mesh.position.copy(this.position)

    // Add non-uniform scaling for irregular asteroid shapes (squashed/stretched)
    const scaleX = 0.8 + Math.random() * 0.4 // 0.8 to 1.2
    const scaleY = 0.8 + Math.random() * 0.4 // 0.8 to 1.2
    const scaleZ = 0.8 + Math.random() * 0.4 // 0.8 to 1.2
    this.targetScale.set(scaleX, scaleY, scaleZ)
    this.mesh.scale.copy(this.targetScale)

    // Cast and receive shadows for depth
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
  }

  public enableWarpIn() {
    this.isWarping = true
    this.warpProgress = 0

    // Start far away in z-space (distant in space)
    this.mesh.position.z = -50

    // Start tiny (will grow to normal size)
    this.mesh.scale.set(0.05, 0.05, 0.05)

    // Store current velocity and freeze asteroid during warp-in
    // This prevents asteroids from hitting the player during the animation
    this.targetVelocity.copy(this.velocity)
    
    // Safety: ensure target velocity is never zero (would lock asteroid permanently)
    const targetSpeed = Math.sqrt(this.targetVelocity.x * this.targetVelocity.x + this.targetVelocity.y * this.targetVelocity.y)
    if (targetSpeed < 0.5) {
      const angle = Math.random() * Math.PI * 2
      const minSpeed = 3.0
      this.targetVelocity.x = Math.cos(angle) * minSpeed
      this.targetVelocity.y = Math.sin(angle) * minSpeed
    }
    
    this.velocity.set(0, 0, 0)
  }

  /**
   * Trigger the fragment animation: a child of a broken rock grows out of the
   * parent instead of appearing at full size in one frame, then settles with a
   * small overshoot. Velocity is deliberately untouched — Game.ts gives the
   * fragment its share of the parent's momentum plus an outward burst, so the
   * growth and the direction of travel agree.
   */
  public triggerSplitAnimation() {
    this.isSplitting = true
    this.splitProgress = 0

    // A little extra spin, but not the old 2-3x kick that made every split
    // twitch like a startled top.
    this.rotationSpeed.multiplyScalar(1.3 + Math.random() * 0.4)
  }

  /**
   * Trigger the parent's collapse into its children. This reuses the dying
   * state on purpose: every collision check that already skips dying rocks
   * then skips this ghost too, so the collapsing mesh cannot be shot twice,
   * cannot kill the ship and does not hold up level completion.
   */
  public triggerShatterAnimation() {
    this.isDying = true
    this.isShattering = true
    this.deathProgress = 0
  }

  /**
   * Trigger death animation - fancy effect for smallest rocks
   */
  public triggerDeathAnimation() {
    this.isDying = true
    this.deathProgress = 0
  }

  /**
   * Check if death animation is complete
   */
  public isDeathAnimationComplete(): boolean {
    return this.isDying && this.deathProgress >= 1.0
  }

  /**
   * Check if asteroid is currently dying (to skip collision detection)
   */
  public markDiamondCarrier(): void {
    this.isDiamondCarrier = true
  }

  public isDiamondCarrierRock(): boolean {
    return this.isDiamondCarrier
  }

  public isDyingNow(): boolean {
    return this.isDying
  }

  public update(deltaTime: number, ..._args: any[]) {
    this.animTime += deltaTime

    // Expire the red hit flash (frame-driven instead of a setTimeout closure)
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer -= deltaTime
      if (this.hitFlashTimer <= 0) {
        this.hitFlashTimer = 0
        this.material.emissive.setHex(this.emissiveHex)
        this.material.emissiveIntensity = 0.15
      }
    }

    // Handle death animation (fancy effect for smallest rocks) or the parent's
    // collapse into children — same ghost state, different curve
    if (this.isDying) {
      const duration = this.isShattering ? 0.22 : this.deathDuration
      this.deathProgress += deltaTime / duration

      if (this.deathProgress >= 1.0) {
        this.deathProgress = 1.0
        // Animation complete - will be removed by Game.ts
        return
      }

      const t = this.deathProgress

      if (this.isShattering) {
        // Collapse fast first, then crawl to nothing: the rock visibly caves
        // in on itself in a fifth of a second instead of blinking out.
        const collapse = (1 - t) * (1 - t)
        // Crumbly flicker, so the silhouette is not a clean shrinking ball
        const crumble = 1 + Math.sin(t * 48) * 0.1 * (1 - t)
        const scale = collapse * crumble
        this.mesh.scale.set(
          this.targetScale.x * scale,
          this.targetScale.y * scale,
          this.targetScale.z * scale
        )

        // Spin up as the mass comes apart
        const spin = 1 + t * 3
        this.mesh.rotation.x += this.rotationSpeed.x * deltaTime * spin
        this.mesh.rotation.y += this.rotationSpeed.y * deltaTime * spin
        this.mesh.rotation.z += this.rotationSpeed.z * deltaTime * spin

        // Brief hot fracture, then out
        this.material.emissiveIntensity = 0.2 + (1 - t) * 1.6

        // Fragments of the parent keep flying at the parent's speed
        this.position.x += this.velocity.x * deltaTime
        this.position.y += this.velocity.y * deltaTime
        this.mesh.position.x = this.position.x
        this.mesh.position.y = this.position.y
        return
      }

      // Ease-in-out for smooth animation
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2

      // Spin faster and faster
      const spinMultiplier = 1 + eased * 5 // Up to 6x rotation speed
      this.mesh.rotation.x += this.rotationSpeed.x * deltaTime * spinMultiplier
      this.mesh.rotation.y += this.rotationSpeed.y * deltaTime * spinMultiplier
      this.mesh.rotation.z += this.rotationSpeed.z * deltaTime * spinMultiplier

      // Shrink to nothing
      const scale = 1 - eased
      this.mesh.scale.set(
        this.targetScale.x * scale,
        this.targetScale.y * scale,
        this.targetScale.z * scale
      )

      // Fade out emissive (dim the light)
      this.material.emissiveIntensity = 0.3 * (1 - eased)

      // Still update position during death animation
      this.position.x += this.velocity.x * deltaTime * 0.5 // Slower movement
      this.position.y += this.velocity.y * deltaTime * 0.5
      this.mesh.position.x = this.position.x
      this.mesh.position.y = this.position.y

      return // Skip normal update logic
    }

    // Handle the fragment grow-in (a fresh child of a broken rock)
    if (this.isSplitting) {
      this.splitProgress += deltaTime / this.splitDuration

      if (this.splitProgress >= 1.0) {
        this.isSplitting = false
        this.splitProgress = 1.0
      }

      // Grow from a shard to full size with a mild overshoot. The old version
      // started at 1.3x and settled down, so the fragment appeared at more than
      // full size in the very first frame — the split read as a hard cut.
      const t = this.splitProgress
      const c1 = 1.70158
      const c3 = c1 + 1
      const eased = 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)
      const growScale = 0.3 + 0.7 * eased
      this.mesh.scale.set(
        this.targetScale.x * growScale,
        this.targetScale.y * growScale,
        this.targetScale.z * growScale
      )
    }

    // Handle warp-in animation
    if (this.isWarping) {
      this.warpProgress += deltaTime / this.warpDuration

      if (this.warpProgress >= 1.0) {
        // Warp complete - restore velocity
        this.isWarping = false
        this.warpProgress = 1.0
        this.velocity.copy(this.targetVelocity)
      }
      
      // Safety timeout: if warp-in takes too long (>2 seconds), force completion
      if (this.warpProgress * this.warpDuration > 2.0) {
        this.isWarping = false
        this.warpProgress = 1.0
        this.velocity.copy(this.targetVelocity)
      }

      // Ease-out cubic for smooth deceleration
      const eased = 1 - Math.pow(1 - this.warpProgress, 3)

      // Animate z position from -50 to 0
      this.mesh.position.z = -50 * (1 - eased)

      // Animate scale from 0.05 to target scale
      const currentScale = 0.05 + (1 - 0.05) * eased
      this.mesh.scale.set(
        this.targetScale.x * currentScale,
        this.targetScale.y * currentScale,
        this.targetScale.z * currentScale
      )
    }

    // Update position based on velocity (only if not warping or warp is complete)
    // During warp-in, velocity is 0, so position doesn't change (intentional)
    // After warp-in completes, velocity is restored and position updates normally
    if (!this.isWarping) {
      this.position.x += this.velocity.x * deltaTime
      this.position.y += this.velocity.y * deltaTime

      // Apply very subtle velocity damping (simulates space dust friction)
      // 0.9995 per frame = loses ~0.05% speed per frame = even more gradual slowdown
      // This prevents asteroids from getting stuck at edges
      const dampingFactor = Math.pow(0.9995, deltaTime * 60) // Frame-rate independent
      this.velocity.x *= dampingFactor
      this.velocity.y *= dampingFactor

      // Keep asteroids moving - prevent them from becoming immobile and non-interactive
      // This prevents asteroids from accumulating at edges or getting stuck after collisions
      const speed = Math.sqrt(this.velocity.x * this.velocity.x + this.velocity.y * this.velocity.y)
      if (speed < 0.5) {
        // Give a noticeable random push to keep them moving and visible
        const angle = Math.random() * Math.PI * 2
        const minSpeed = 2.0 + Math.random() * 3.0 // 2-5 units/sec - ensures visible movement
        this.velocity.x = Math.cos(angle) * minSpeed
        this.velocity.y = Math.sin(angle) * minSpeed
      }
    }

    // Update rotation - smooth, controlled rotation around primary axis
    this.mesh.rotation.x += this.rotationSpeed.x * deltaTime
    this.mesh.rotation.y += this.rotationSpeed.y * deltaTime
    this.mesh.rotation.z += this.rotationSpeed.z * deltaTime

    // Subtle pulsing emissive effect
    const pulse = Math.sin(this.animTime * this.pulseSpeed + this.pulseOffset) * 0.5 + 0.5
    this.material.emissive.setHex(this.emissiveHex)
    this.material.emissiveIntensity = 0.1 + pulse * 0.15 // Oscillates between 0.1 and 0.25 (more subtle)

    // Update mesh position (x, y only - z is handled by warp animation)
    this.mesh.position.x = this.position.x
    this.mesh.position.y = this.position.y
    if (!this.isWarping) {
      this.mesh.position.z = 0 // Ensure z is 0 when not warping
    }
  }

  public getSize(): AsteroidSize {
    return this.size
  }

  public takeDamage(amount: number = 1, bulletVelocity?: THREE.Vector3): boolean {
    this.health -= amount

    // Update visual feedback based on damage
    if (this.health > 0) {
      // Apply momentum transfer from bullet impact
      if (bulletVelocity) {
        // Heavy rocks but bullets push them visibly
        // Smaller asteroids are more affected than large ones
        const baseMomentum = 0.15 // Increased from 0.08 - more visible push
        const sizeFactor = 1.0 / Math.max(this.radius, 0.5) // Smaller = more effect
        const randomness = 0.7 + Math.random() * 0.6 // 0.7 to 1.3 - randomize impact

        const momentumTransfer = baseMomentum * sizeFactor * randomness

        // Add slight angular deflection (rock hits off-center, not perfectly aligned)
        const deflectionAngle = (Math.random() - 0.5) * 0.4 // ±0.2 radians (~11 degrees)
        const cos = Math.cos(deflectionAngle)
        const sin = Math.sin(deflectionAngle)

        // Rotate bullet velocity slightly for off-center impact
        const deflectedVelX = bulletVelocity.x * cos - bulletVelocity.y * sin
        const deflectedVelY = bulletVelocity.x * sin + bulletVelocity.y * cos

        this.velocity.x += deflectedVelX * momentumTransfer
        this.velocity.y += deflectedVelY * momentumTransfer

        // Cap velocity to prevent runaway speed
        const maxSpeed = 12 // Reduced from 15 - keep it reasonable
        const currentSpeed = Math.sqrt(this.velocity.x ** 2 + this.velocity.y ** 2)
        if (currentSpeed > maxSpeed) {
          const scale = maxSpeed / currentSpeed
          this.velocity.x *= scale
          this.velocity.y *= scale
        }
      }

      // Flash red when hit but not destroyed.
      // The revert is handled by a frame-driven timer in update(): no closure,
      // no palette array literal, and no leaked setTimeout per bullet impact.
      this.material.emissive.setHex(0xff0000)
      this.material.emissiveIntensity = 0.8
      this.hitFlashTimer = 0.1
    }

    return this.health <= 0
  }

  public getHealth(): number {
    return this.health
  }

  public getMaxHealth(): number {
    return this.maxHealth
  }

  public isDestroyed(): boolean {
    return this.health <= 0
  }

  public getType(): EntityType {
    return 'asteroid'
  }
}