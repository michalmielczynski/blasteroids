import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'
import { Bullet } from './Bullet'
import { Torpedo } from './Torpedo'

export type FlockPattern = 'spiral' | 'spiral-tight' | 'spiral-wide' | 'wave' | 'dive-aggressive' | 'pincer' | 'circle-strafe' | 'kamikaze'
export type SwarmType = 'scout' | 'fighter' | 'assault' | 'elite' | 'interceptor'
export type ColorWaveType = 'slow-ring' | 'fast-ring' | 'spiral-wave' | 'radial-pulse' | 'chase' | 'random-flicker'
export type SizeWaveType = 'synchronous' | 'ripple' | 'alternating' | 'cascade' | 'chaotic' | 'breathing'

interface SwarmConfig {
  color: number
  emissiveColor: number
  size: number
  speed: number
  aggression: number // How aggressively they approach player (0-1)
  maxAge: number
  canFire: boolean // Whether this swarm type can shoot
  fireRate: number // Shots per second (0 if can't fire)
  bulletSpeed: number // Speed of bullets
  bulletColor: number // Color of bullets
}

export class AlienFlock extends Entity {
  private pattern: FlockPattern
  private swarmType: SwarmType
  private age: number = 0
  private maxAge: number = 15
  private readonly originalFormationSize: number // PERMANENT - never changes
  private readonly originalFormationIndex: number // PERMANENT - never changes
  private centerPosition: THREE.Vector3
  private speed: number
  private frequency: number = 2.0 // For wave patterns
  private amplitude: number // For wave amplitude
  private rotationAngle: number = 0 // For circular patterns
  private material!: THREE.MeshStandardMaterial
  private aggression: number = 0.15 // How fast they approach player
  private config: SwarmConfig
  private fireTimer: number = 0 // Timer for shooting
  private currentWave: number = 1 // Track current wave for firing rules

  // Torpedo system - each ship fires individually
  private torpedoTimer: number = 0 // Individual ship's torpedo recharge timer
  private torpedoCooldown: number = 20.0 // Seconds between individual torpedo shots (long cooldown!)
  private torpedoReady: boolean = true // Is this ship ready to fire a torpedo?

  // Bezier curve path system
  private pathCurve: THREE.CubicBezierCurve3 | null = null
  private pathProgress: number = 0 // 0 to 1 along the curve
  private pathSpeed: number = 0.15 // How fast to traverse the curve

  // Advanced trajectory system for Galaga-style patterns
  private trajectoryType: 'spiral-chain' | 'lissajous' | 'figure-eight' | 'sine-wave' | 'dancing-formation' | 'snake-chain' | 'flower-petal' | 'concentric-spiral' | 'long-garland' | 'flowing-chain' = 'concentric-spiral'
  private trajectoryPhase: number = 0 // Phase offset for individual ships in formation
  private trajectoryTime: number = 0 // Time accumulator for trajectory calculations

  // Swarm ID for tracking drops
  private swarmId: number = 0

  // Color wave system - creates rippling color effects through formation
  private colorWaveType: ColorWaveType
  private colorPhaseOffset: number = 0 // Unique phase offset for this ship

  // Size wave system - creates pulsating size effects through formation
  private sizeWaveType: SizeWaveType
  private sizePhaseOffset: number = 0 // Unique phase offset for size pulsing

  constructor(
    pattern: FlockPattern,
    swarmType: SwarmType,
    spawnPosition: THREE.Vector3,
    formationSize: number = 5,
    currentWave: number = 1,
    formationIndex: number = 0,
    swarmId: number = 0
  ) {
    super()
    this.pattern = pattern
    this.swarmType = swarmType
    this.centerPosition = spawnPosition.clone()
    this.position.copy(spawnPosition)
    this.originalFormationSize = formationSize // Store permanently
    this.originalFormationIndex = formationIndex // Store permanently
    this.currentWave = currentWave
    this.swarmId = swarmId // Store swarm ID for tracking drops

    // Get configuration based on swarm type
    this.config = this.getSwarmConfig(swarmType)
    this.radius = 0.6 * this.config.size  // Larger collision radius for bigger ships
    this.speed = this.config.speed
    this.aggression = this.config.aggression
    this.maxAge = this.config.maxAge

    // Randomize initial fire timer so ships don't all fire at once
    this.fireTimer = Math.random() * (1 / this.config.fireRate)

    // Randomize torpedo timer so ships fire torpedos in waves, not all at once
    this.torpedoTimer = Math.random() * this.torpedoCooldown

    // Select color wave type based on swarm type and pattern
    this.colorWaveType = this.selectColorWaveType(swarmType, pattern)

    // Calculate unique phase offset for this ship based on its position and wave type
    this.colorPhaseOffset = this.calculateColorPhaseOffset(formationIndex, formationSize)

    // Select size wave type based on swarm type, pattern, and difficulty
    this.sizeWaveType = this.selectSizeWaveType(swarmType, pattern, currentWave)

    // Calculate unique size phase offset for this ship
    this.sizePhaseOffset = this.calculateSizePhaseOffset(formationIndex, formationSize)

    // Different speeds and behaviors for different patterns
    switch (pattern) {
      case 'spiral':
        this.amplitude = 1.0 // Standard spiral expansion
        break
      case 'spiral-tight':
        this.speed *= 1.2
        this.amplitude = 0.5 // Tighter, faster spiral
        break
      case 'spiral-wide':
        this.speed *= 0.8
        this.amplitude = 1.5 // Wider, slower spiral
        break
      case 'wave':
        this.amplitude = 1.5 // Smooth wave pattern
        this.frequency = 2.5
        break
      case 'dive-aggressive':
        this.speed *= 1.5 // Much faster, direct approach
        this.aggression *= 2.0 // Very aggressive
        this.amplitude = 0.3 // Minimal formation spacing
        break
      case 'pincer':
        this.speed *= 1.2 // Faster flanking maneuver
        this.amplitude = 1.0
        break
      case 'circle-strafe':
        this.speed *= 0.9 // Slower for controlled orbit
        this.amplitude = 1.0
        break
      case 'kamikaze':
        this.speed *= 2.0 // VERY fast suicide run
        this.aggression *= 3.0 // Extremely aggressive
        this.amplitude = 0.2 // Tight arrow formation
        break
      default:
        this.amplitude = 1.0
    }

    // Initialize advanced trajectory system
    this.selectTrajectoryType(pattern, formationIndex, formationSize)
    this.trajectoryPhase = (formationIndex / formationSize) * Math.PI * 2 // Phase offset based on position
    this.trajectoryTime = 0

    this.createMesh()
    this.createBezierPath(spawnPosition, formationIndex)
  }

  public bulletPool: import('../systems/ObjectPool').ObjectPool<Bullet> | null = null

  public setBulletPool(pool: import('../systems/ObjectPool').ObjectPool<Bullet> | null): void {
    this.bulletPool = pool
  }

  public torpedoPool: import('../systems/ObjectPool').ObjectPool<Torpedo> | null = null

  public setTorpedoPool(pool: import('../systems/ObjectPool').ObjectPool<Torpedo> | null): void {
    this.torpedoPool = pool
  }

  private selectTrajectoryType(pattern: FlockPattern, formationIndex: number, formationSize: number): void {
    // Select trajectory type based on pattern for Galaga-style movements
    switch (pattern) {
      case 'spiral':
      case 'spiral-tight':
      case 'spiral-wide':
        // True spiraling chains - ships follow each other in elegant spirals
        // Use long-garland for larger formations (15+ ships)
        this.trajectoryType = formationSize >= 15 ? 'long-garland' : 'spiral-chain'
        break
      case 'wave':
        // Smooth sine wave chains flowing through space
        // Use flowing-chain for longer formations
        this.trajectoryType = formationSize >= 20 ? 'flowing-chain' : 'sine-wave'
        break
      case 'pincer':
        // Figure-eight movements for flanking maneuvers
        this.trajectoryType = 'figure-eight'
        break
      case 'circle-strafe':
        // Complex Lissajous curves for orbital dances
        this.trajectoryType = 'lissajous'
        break
      case 'dive-aggressive':
        // Snake-like chain formations diving aggressively
        this.trajectoryType = 'snake-chain'
        break
      case 'kamikaze':
        // Flower petal patterns for kamikaze attacks
        this.trajectoryType = 'flower-petal'
        break
      default:
        // Default: dynamic dancing formations
        this.trajectoryType = 'dancing-formation'
        break
    }
  }

  private createBezierPath(spawnPosition: THREE.Vector3, formationIndex: number): void {
    // Create different Bezier curve paths based on pattern type
    const startPoint = spawnPosition.clone()

    // Control points for different curved attack patterns
    switch (this.pattern) {
      case 'spiral':
      case 'spiral-tight':
      case 'spiral-wide': {
        // Smooth spiral curve using Bezier
        const radius = this.pattern === 'spiral-tight' ? 8 : this.pattern === 'spiral-wide' ? 15 : 12
        const angleOffset = (formationIndex / this.originalFormationSize) * Math.PI * 2

        const control1 = new THREE.Vector3(
          startPoint.x + Math.cos(angleOffset) * radius * 0.5,
          startPoint.y + Math.sin(angleOffset) * radius * 0.5,
          0
        )
        const control2 = new THREE.Vector3(
          Math.cos(angleOffset + Math.PI) * radius * 0.3,
          Math.sin(angleOffset + Math.PI) * radius * 0.3,
          0
        )
        const endPoint = new THREE.Vector3(0, 0, 0) // Center (player area)

        this.pathCurve = new THREE.CubicBezierCurve3(startPoint, control1, control2, endPoint)
        this.pathSpeed = 0.12
        break
      }

      case 'wave': {
        // Smooth wave pattern using Bezier
        const waveOffset = Math.sin(formationIndex) * 8

        const control1 = new THREE.Vector3(
          startPoint.x * 0.7 + waveOffset,
          startPoint.y * 0.7,
          0
        )
        const control2 = new THREE.Vector3(
          startPoint.x * 0.3 - waveOffset,
          startPoint.y * 0.3,
          0
        )
        const endPoint = new THREE.Vector3(0, 0, 0)

        this.pathCurve = new THREE.CubicBezierCurve3(startPoint, control1, control2, endPoint)
        this.pathSpeed = 0.1
        break
      }

      case 'pincer': {
        // Curved pincer attack from sides
        const isLeft = formationIndex < this.originalFormationSize / 2
        const sideMultiplier = isLeft ? -1 : 1

        const control1 = new THREE.Vector3(
          startPoint.x + sideMultiplier * 5,
          startPoint.y * 0.6,
          0
        )
        const control2 = new THREE.Vector3(
          sideMultiplier * 8,
          startPoint.y * 0.2,
          0
        )
        const endPoint = new THREE.Vector3(0, 0, 0)

        this.pathCurve = new THREE.CubicBezierCurve3(startPoint, control1, control2, endPoint)
        this.pathSpeed = 0.15
        break
      }

      case 'circle-strafe': {
        // Circular swooping pattern
        const angle = (formationIndex / this.originalFormationSize) * Math.PI * 2
        const orbitRadius = 10

        const control1 = new THREE.Vector3(
          startPoint.x + Math.cos(angle) * orbitRadius,
          startPoint.y + Math.sin(angle) * orbitRadius,
          0
        )
        const control2 = new THREE.Vector3(
          Math.cos(angle + Math.PI * 0.5) * orbitRadius * 0.5,
          Math.sin(angle + Math.PI * 0.5) * orbitRadius * 0.5,
          0
        )
        const endPoint = new THREE.Vector3(
          Math.cos(angle + Math.PI) * 3,
          Math.sin(angle + Math.PI) * 3,
          0
        )

        this.pathCurve = new THREE.CubicBezierCurve3(startPoint, control1, control2, endPoint)
        this.pathSpeed = 0.08
        break
      }

      case 'dive-aggressive':
      case 'kamikaze': {
        // Fast curved dive
        const control1 = new THREE.Vector3(
          startPoint.x * 0.7,
          startPoint.y * 0.7,
          0
        )
        const control2 = new THREE.Vector3(
          startPoint.x * 0.3,
          startPoint.y * 0.3,
          0
        )
        const endPoint = new THREE.Vector3(0, 0, 0)

        this.pathCurve = new THREE.CubicBezierCurve3(startPoint, control1, control2, endPoint)
        this.pathSpeed = this.pattern === 'kamikaze' ? 0.25 : 0.18
        break
      }

      default:
        // Default smooth curve to center
        const control1 = new THREE.Vector3(
          startPoint.x * 0.6,
          startPoint.y * 0.6,
          0
        )
        const control2 = new THREE.Vector3(
          startPoint.x * 0.3,
          startPoint.y * 0.3,
          0
        )
        const endPoint = new THREE.Vector3(0, 0, 0)

        this.pathCurve = new THREE.CubicBezierCurve3(startPoint, control1, control2, endPoint)
        this.pathSpeed = 0.12
    }
  }

  private getSwarmConfig(type: SwarmType): SwarmConfig {
    switch (type) {
      case 'scout':
        // Waves 1-3: Cyan/blue - fast, nimble, small (BUFFED for early game)
        return {
          color: 0x0088aa,         // Darker cyan for better shading
          emissiveColor: 0x00ddff,  // Brighter cyan for glow contrast
          size: 0.95,              // Slightly larger (was 0.9)
          speed: 8.0,              // Faster (was 6.5)
          aggression: 0.55,        // More aggressive (was 0.4)
          maxAge: 20,              // Live longer (was 15)
          canFire: false,
          fireRate: 0,
          bulletSpeed: 0,
          bulletColor: 0x00ffff
        }
      case 'fighter':
        // Waves 3-6: Green - medium size, faster (BUFFED)
        return {
          color: 0x00aa00,         // Darker green for shading
          emissiveColor: 0x00ff44,  // Bright lime for glow
          size: 1.0,               // Larger (was 0.95)
          speed: 9.0,              // Faster (was 7.5)
          aggression: 0.6,         // More aggressive (was 0.5)
          maxAge: 20,              // Live longer (was 16)
          canFire: true,
          fireRate: 0.7,           // Fire more often (was 0.5)
          bulletSpeed: 7,          // Faster bullets (was 6)
          bulletColor: 0x00ff00
        }
      case 'assault':
        // Waves 4-9: Orange - MUCH FASTER AND AGGRESSIVE!
        return {
          color: 0xcc4400,         // Darker orange-red for depth
          emissiveColor: 0xff8800,  // Bright orange for glow
          size: 1.0,               // Standard size
          speed: 12.0,             // MUCH faster (was 9.0)
          aggression: 0.85,        // Very aggressive (was 0.65)
          maxAge: 17,
          canFire: true,
          fireRate: 1.2,           // Fires faster (was 0.8)
          bulletSpeed: 8,          // Faster bullets (was 7)
          bulletColor: 0xff6600
        }
      case 'elite':
        // Waves 4+: Magenta/purple - INSANELY fast and deadly
        return {
          color: 0xaa0088,         // Darker magenta for shading
          emissiveColor: 0xff00ff,  // Pure magenta for glow
          size: 1.05,              // Just slightly bigger than standard
          speed: 15.0,             // EXTREMELY fast! (was 11.0)
          aggression: 1.0,         // Maximum aggression! (was 0.8)
          maxAge: 18,
          canFire: true,
          fireRate: 1.8,           // Rapid fire (was 1.2)
          bulletSpeed: 10,         // Very fast bullets (was 8)
          bulletColor: 0xff00ff
        }
      case 'interceptor':
        // Waves 5+: Yellow/gold - intelligent, tactical, freeze specialist
        return {
          color: 0xccaa00,         // Dark gold for shading
          emissiveColor: 0xffff00,  // Bright yellow for glow
          size: 0.98,              // Slightly smaller, more agile
          speed: 10.0,             // Fast but not extreme
          aggression: 0.7,         // Moderate aggression (tactical)
          maxAge: 22,              // Lives longer (more cautious)
          canFire: false,          // Doesn't fire regular bullets
          fireRate: 0,             // Only fires torpedos
          bulletSpeed: 0,
          bulletColor: 0xffff00
        }
    }
  }

  private selectColorWaveType(type: SwarmType, pattern: FlockPattern): ColorWaveType {
    // Different swarm types prefer different color wave patterns
    // Mix of deterministic and random for variety
    const rand = Math.random()

    switch (type) {
      case 'scout':
        // Scouts: gentle, slower waves
        return rand > 0.5 ? 'slow-ring' : 'radial-pulse'

      case 'fighter':
        // Fighters: balanced mix
        if (rand > 0.66) return 'fast-ring'
        else if (rand > 0.33) return 'spiral-wave'
        else return 'radial-pulse'

      case 'assault':
        // Assault: aggressive, fast patterns
        return rand > 0.5 ? 'fast-ring' : 'chase'

      case 'elite':
        // Elite: chaotic, energetic
        if (rand > 0.5) return 'random-flicker'
        else return 'chase'

      case 'interceptor':
        // Interceptor: smooth, tactical patterns
        return rand > 0.5 ? 'slow-ring' : 'spiral-wave'
    }
  }

  private calculateColorPhaseOffset(formationIndex: number, formationSize: number): number {
    // Calculate phase offset based on color wave type
    // This creates different ripple patterns through the formation

    switch (this.colorWaveType) {
      case 'slow-ring':
        // Gentle wave that ripples outward from center
        // Ships further from center have increasing phase delay
        const numRings = Math.ceil(Math.sqrt(formationSize))
        const shipsPerRing = Math.ceil(formationSize / numRings)
        const ringIndex = Math.floor(formationIndex / shipsPerRing)
        return ringIndex * 0.8 // Subtle phase shift per ring

      case 'fast-ring':
        // Similar to slow-ring but with larger phase jumps
        const numRingsFast = Math.ceil(Math.sqrt(formationSize))
        const shipsPerRingFast = Math.ceil(formationSize / numRingsFast)
        const ringIndexFast = Math.floor(formationIndex / shipsPerRingFast)
        return ringIndexFast * 2.0 // Large phase shift creates rapid waves

      case 'spiral-wave':
        // Color wave spirals through the formation
        // Each ship gets phase based on its angle position
        return (formationIndex / formationSize) * Math.PI * 4 // Full spiral coverage

      case 'radial-pulse':
        // Wave radiates from center, all rings pulse in sequence
        const numRingsRadial = Math.ceil(Math.sqrt(formationSize))
        const shipsPerRingRadial = Math.ceil(formationSize / numRingsRadial)
        const ringIndexRadial = Math.floor(formationIndex / shipsPerRingRadial)
        return ringIndexRadial * 1.2 // Medium phase shift

      case 'chase':
        // Sequential chase effect - each ship offset by fixed amount
        return formationIndex * 0.3 // Creates "snake" effect through formation

      case 'random-flicker':
        // Each ship has random phase for chaotic flickering
        return Math.random() * Math.PI * 2 // Fully random
    }
  }

  private selectSizeWaveType(type: SwarmType, pattern: FlockPattern, wave: number): SizeWaveType {
    // Different swarm types and difficulties prefer different size wave patterns
    const rand = Math.random()

    // Higher waves get more chaotic patterns
    const isHighWave = wave >= 5

    switch (type) {
      case 'scout':
        // Scouts: synchronized, gentle breathing
        return isHighWave ? (rand > 0.5 ? 'breathing' : 'ripple') : 'synchronous'

      case 'fighter':
        // Fighters: balanced mix with some alternation
        if (isHighWave) {
          return rand > 0.5 ? 'alternating' : 'cascade'
        }
        return rand > 0.5 ? 'ripple' : 'synchronous'

      case 'assault':
        // Assault: aggressive cascading patterns
        if (isHighWave) {
          return rand > 0.5 ? 'cascade' : 'chaotic'
        }
        return rand > 0.5 ? 'alternating' : 'cascade'

      case 'elite':
        // Elite: chaotic, unpredictable
        if (isHighWave) {
          return 'chaotic' // Always chaotic for high-wave elites
        }
        return rand > 0.5 ? 'chaotic' : 'cascade'

      case 'interceptor':
        // Interceptor: tactical, controlled breathing
        if (isHighWave) {
          return rand > 0.5 ? 'breathing' : 'ripple'
        }
        return 'breathing' // Calm, controlled pulsing
    }
  }

  private calculateSizePhaseOffset(formationIndex: number, formationSize: number): number {
    // Calculate phase offset based on size wave type
    // Creates different pulsating patterns through the formation

    switch (this.sizeWaveType) {
      case 'synchronous':
        // All ships pulse together in perfect sync
        return 0 // No offset - everyone pulses together

      case 'ripple':
        // Wave ripples outward from center
        const numRings = Math.ceil(Math.sqrt(formationSize))
        const shipsPerRing = Math.ceil(formationSize / numRings)
        const ringIndex = Math.floor(formationIndex / shipsPerRing)
        return ringIndex * 1.0 // Ripple outward

      case 'alternating':
        // Odd/even ships pulse in opposite phases
        return (formationIndex % 2) * Math.PI // 180 degree phase shift for alternation

      case 'cascade':
        // Sequential cascade through formation
        return (formationIndex / formationSize) * Math.PI * 2 // Full wave across formation

      case 'chaotic':
        // Random individual pulsing
        return Math.random() * Math.PI * 2 // Fully random

      case 'breathing':
        // Breathing effect - inner ships pulse faster than outer
        const numRingsBreath = Math.ceil(Math.sqrt(formationSize))
        const shipsPerRingBreath = Math.ceil(formationSize / numRingsBreath)
        const ringIndexBreath = Math.floor(formationIndex / shipsPerRingBreath)
        // Inner rings have less phase offset (pulse more in sync)
        return ringIndexBreath * 0.4 // Gentle breathing gradient
    }
  }

  private createMesh() {
    const group = new THREE.Group()
    const scale = this.config.size

    // Main body material - MeshStandardMaterial with good lighting response
    this.material = new THREE.MeshStandardMaterial({
      color: this.config.color,
      emissive: this.config.emissiveColor,
      emissiveIntensity: 0.4,  // Lower intensity so lighting shows better
      metalness: 0.6,          // More metallic for better light reflection
      roughness: 0.3,          // Smoother for sharper highlights
      flatShading: false,      // Smooth shading for lighting gradients
      transparent: false,
      opacity: 1.0
    })

    // Different shapes for different swarm types - Galaga style!
    switch (this.swarmType) {
      case 'scout':
        // Small, dart-like shape - fast and nimble
        const scoutBody = new THREE.Mesh(
          new THREE.ConeGeometry(0.3 * scale, 0.6 * scale, 4),
          this.material
        )
        scoutBody.rotation.z = Math.PI / 2
        group.add(scoutBody)

        // Side fins
        const finGeo = new THREE.BoxGeometry(0.15 * scale, 0.3 * scale, 0.1 * scale)
        const leftFin = new THREE.Mesh(finGeo, this.material)
        leftFin.position.set(-0.25 * scale, 0, 0)
        group.add(leftFin)
        const rightFin = new THREE.Mesh(finGeo, this.material)
        rightFin.position.set(0.25 * scale, 0, 0)
        group.add(rightFin)
        break

      case 'fighter':
        // Butterfly/bow-tie shape - wider wings
        const fighterCore = new THREE.Mesh(
          new THREE.SphereGeometry(0.25 * scale, 6, 6),
          this.material
        )
        group.add(fighterCore)

        // Large swept wings
        const wingGeo = new THREE.BoxGeometry(0.4 * scale, 0.5 * scale, 0.15 * scale)
        const wing1 = new THREE.Mesh(wingGeo, this.material)
        wing1.position.set(-0.4 * scale, 0.1 * scale, 0)
        wing1.rotation.z = Math.PI / 6
        group.add(wing1)
        const wing2 = new THREE.Mesh(wingGeo, this.material)
        wing2.position.set(0.4 * scale, 0.1 * scale, 0)
        wing2.rotation.z = -Math.PI / 6
        group.add(wing2)
        break

      case 'assault':
        // Larger, more aggressive hexagonal body
        const assaultBody = new THREE.Mesh(
          new THREE.CylinderGeometry(0.35 * scale, 0.35 * scale, 0.5 * scale, 6),
          this.material
        )
        assaultBody.rotation.z = Math.PI / 2
        group.add(assaultBody)

        // Weapon pods
        const podGeo = new THREE.BoxGeometry(0.2 * scale, 0.4 * scale, 0.2 * scale)
        const pod1 = new THREE.Mesh(podGeo, this.material)
        pod1.position.set(-0.35 * scale, -0.2 * scale, 0)
        group.add(pod1)
        const pod2 = new THREE.Mesh(podGeo, this.material)
        pod2.position.set(0.35 * scale, -0.2 * scale, 0)
        group.add(pod2)
        break

      case 'elite':
        // Large, imposing shape with multiple segments
        const eliteCore = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.4 * scale, 0),
          this.material
        )
        group.add(eliteCore)

        // Multiple armor plates
        const plateGeo = new THREE.BoxGeometry(0.3 * scale, 0.5 * scale, 0.1 * scale)
        const plate1 = new THREE.Mesh(plateGeo, this.material)
        plate1.position.set(-0.45 * scale, 0, 0)
        group.add(plate1)
        const plate2 = new THREE.Mesh(plateGeo, this.material)
        plate2.position.set(0.45 * scale, 0, 0)
        group.add(plate2)
        const plate3 = new THREE.Mesh(plateGeo, this.material)
        plate3.position.set(0, 0.45 * scale, 0)
        group.add(plate3)
        break

      case 'interceptor':
        // Sleek, agile diamond shape - tactical and intelligent
        const interceptorBody = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.35 * scale, 0),
          this.material
        )
        group.add(interceptorBody)

        // Sensor arrays (small antennas)
        const sensorGeo = new THREE.CylinderGeometry(0.05 * scale, 0.05 * scale, 0.3 * scale, 4)
        const sensor1 = new THREE.Mesh(sensorGeo, this.material)
        sensor1.position.set(-0.3 * scale, 0.25 * scale, 0)
        sensor1.rotation.z = Math.PI / 4
        group.add(sensor1)
        const sensor2 = new THREE.Mesh(sensorGeo, this.material)
        sensor2.position.set(0.3 * scale, 0.25 * scale, 0)
        sensor2.rotation.z = -Math.PI / 4
        group.add(sensor2)

        // Tactical marker (small triangle on top)
        const markerGeo = new THREE.ConeGeometry(0.12 * scale, 0.2 * scale, 3)
        const marker = new THREE.Mesh(markerGeo, this.material)
        marker.position.set(0, 0.35 * scale, 0)
        marker.rotation.z = Math.PI
        group.add(marker)
        break
    }

    // Add subtle glowing accent core for depth
    const accentMaterial = new THREE.MeshBasicMaterial({
      color: this.config.emissiveColor,
      transparent: true,
      opacity: 0.7
    })
    const accent = new THREE.Mesh(
      new THREE.SphereGeometry(0.12 * scale, 8, 8), // Smaller core for subtlety
      accentMaterial
    )
    group.add(accent)

    // Add outer glow ring for color accent
    const glowRingMaterial = new THREE.MeshBasicMaterial({
      color: this.config.emissiveColor,
      transparent: true,
      opacity: 0.4
    })
    const glowRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.35 * scale, 0.08 * scale, 8, 16),
      glowRingMaterial
    )
    group.add(glowRing)

    this.mesh = group
    this.mesh.frustumCulled = false
    this.mesh.position.copy(this.position)
    this.mesh.rotation.z = -Math.PI / 2
  }

  private calculateFormationPosition(formationIndex: number, totalInFormation: number, deltaTime: number): { x: number; y: number } {
    // Calculate advanced Galaga-style trajectory patterns
    const t = this.trajectoryTime
    const phaseOffset = this.trajectoryPhase
    const shipIndex = formationIndex / totalInFormation // Normalized 0-1
    const result = { x: 0, y: 0 }

    switch (this.trajectoryType) {
      case 'spiral-chain': {
        // Elegant spiral chain - ships follow each other in expanding/contracting spirals
        const spiralSpeed = this.pattern === 'spiral-tight' ? 2.5 : this.pattern === 'spiral-wide' ? 1.0 : 1.8
        const baseRadius = this.pattern === 'spiral-tight' ? 2.0 : this.pattern === 'spiral-wide' ? 4.5 : 3.0
        
        // Enhanced chain effect - ships follow with more pronounced delay for longer chains
        const chainDelay = shipIndex * Math.PI * 1.2 // Increased delay for better chain visibility
        const spiralProgress = t * spiralSpeed + chainDelay
        const spiralRadius = baseRadius * (1.0 + Math.sin(t * 0.8) * 0.4) // Pulsing radius
        
        // Rotating spiral
        this.rotationAngle += spiralSpeed * deltaTime * 0.5
        const angle = this.rotationAngle + spiralProgress + phaseOffset
        
        result.x = Math.cos(angle) * spiralRadius
        result.y = Math.sin(angle) * spiralRadius
        
        // Add secondary rotation for extra complexity (reduced for longer chains)
        const secondaryAngle = t * 1.2 + shipIndex * Math.PI * 0.5
        const secondaryScale = Math.min(totalInFormation / 15, 1.0) // Scale down for long chains
        result.x += Math.cos(secondaryAngle) * 0.8 * secondaryScale
        result.y += Math.sin(secondaryAngle) * 0.8 * secondaryScale
        break
      }

      case 'sine-wave': {
        // Smooth sine wave chains - ships flow like a river through space
        const waveFrequency = 2.5
        const waveAmplitude = 3.5
        // Enhanced chain delay - more pronounced for longer formations
        const chainDelay = shipIndex * Math.PI * 1.0 // Increased for better chain effect
        
        // Primary wave motion
        const wavePhase = t * waveFrequency + chainDelay + phaseOffset
        
        result.x = Math.sin(wavePhase) * waveAmplitude
        result.y = Math.cos(wavePhase * 1.3) * waveAmplitude * 0.7
        
        // Add secondary wave for more organic movement (reduced amplitude for long chains)
        const secondaryScale = Math.min(totalInFormation / 20, 1.0)
        result.x += Math.sin(t * 3.0 + shipIndex * Math.PI) * 1.2 * secondaryScale
        result.y += Math.cos(t * 2.5 + shipIndex * Math.PI * 0.7) * 1.0 * secondaryScale
        break
      }

      case 'lissajous': {
        // Complex Lissajous curves - classic Galaga orbital dances
        const freqX = 2.0 + shipIndex * 0.3 // Varying frequencies per ship
        const freqY = 3.0 - shipIndex * 0.2
        const amplitudeX = 4.0
        const amplitudeY = 4.0
        const phaseX = t * freqX + phaseOffset + shipIndex * Math.PI * 0.4
        const phaseY = t * freqY + phaseOffset * 1.3 + shipIndex * Math.PI * 0.6
        
        result.x = Math.sin(phaseX) * amplitudeX
        result.y = Math.cos(phaseY) * amplitudeY
        
        // Add rotation for dynamic pattern evolution
        const rotAngle = t * 0.5
        const rotatedX = result.x * Math.cos(rotAngle) - result.y * Math.sin(rotAngle)
        const rotatedY = result.x * Math.sin(rotAngle) + result.y * Math.cos(rotAngle)
        result.x = rotatedX
        result.y = rotatedY
        break
      }

      case 'figure-eight': {
        // Figure-eight movements for flanking maneuvers
        const eightSpeed = 1.8
        const eightScale = 3.5
        const tEight = t * eightSpeed + shipIndex * Math.PI * 0.4 + phaseOffset
        
        // Classic figure-eight parametric equations
        result.x = Math.sin(tEight) * eightScale
        result.y = Math.sin(tEight * 2.0) * eightScale * 0.6
        
        // Add rotation and expansion/contraction
        const rotAngle = t * 0.3
        const scale = 1.0 + Math.sin(t * 0.7) * 0.3
        const rotatedX = result.x * Math.cos(rotAngle) - result.y * Math.sin(rotAngle)
        const rotatedY = result.x * Math.sin(rotAngle) + result.y * Math.cos(rotAngle)
        result.x = rotatedX * scale
        result.y = rotatedY * scale
        break
      }

      case 'snake-chain': {
        // Snake-like chain - ships follow each other in undulating path
        const snakeSpeed = 2.2
        const snakeWaveLength = 2.5 // Increased for better chain visibility
        const chainOffset = shipIndex * snakeWaveLength // Chain effect
        
        // Primary snake wave
        const snakePhase = t * snakeSpeed + chainOffset + phaseOffset
        const snakeAmplitude = 2.5 + Math.sin(t * 0.8) * 0.8
        
        result.x = Math.sin(snakePhase * 0.8) * snakeAmplitude
        result.y = Math.cos(snakePhase) * snakeAmplitude * 0.7
        
        // Add secondary undulation (scaled for chain length)
        const secondaryScale = Math.min(totalInFormation / 18, 1.0)
        result.x += Math.sin(t * 4.0 + shipIndex * Math.PI) * 1.0 * secondaryScale
        result.y += Math.cos(t * 3.5 + shipIndex * Math.PI * 0.8) * 0.8 * secondaryScale
        break
      }

      case 'flower-petal': {
        // Flower petal patterns - elegant expanding/contracting petals
        const petalSpeed = 2.0
        const numPetals = 5.0
        const baseRadius = 3.0
        const petalPhase = t * petalSpeed + shipIndex * Math.PI * 0.5 + phaseOffset
        
        // Radial petal movement
        const angle = (shipIndex * Math.PI * 2) / totalInFormation + petalPhase
        const radius = baseRadius * (1.0 + Math.sin(petalPhase * numPetals) * 0.5)
        
        result.x = Math.cos(angle) * radius
        result.y = Math.sin(angle) * radius
        
        // Add petal shape modulation
        const petalMod = Math.sin(angle * numPetals)
        result.x *= 1.0 + petalMod * 0.3
        result.y *= 1.0 + petalMod * 0.3
        
        // Rotating pattern
        const rotAngle = t * 0.4
        const rotatedX = result.x * Math.cos(rotAngle) - result.y * Math.sin(rotAngle)
        const rotatedY = result.x * Math.sin(rotAngle) + result.y * Math.cos(rotAngle)
        result.x = rotatedX
        result.y = rotatedY
        break
      }

      case 'dancing-formation': {
        // Dynamic dancing formation - constantly shifting patterns
        const danceSpeed = 1.5
        const dancePhase = t * danceSpeed + shipIndex * Math.PI * 0.6 + phaseOffset
        
        // Combination of multiple movements
        const radius1 = 2.5 + Math.sin(t * 0.7) * 1.2
        const radius2 = 1.8 + Math.cos(t * 1.1) * 0.9
        
        // Primary circular movement
        result.x = Math.cos(dancePhase) * radius1
        result.y = Math.sin(dancePhase) * radius2
        
        // Secondary figure movement
        result.x += Math.cos(dancePhase * 2.3) * radius2 * 0.6
        result.y += Math.sin(dancePhase * 1.7) * radius1 * 0.5
        
        // Add rotation
        const rotAngle = t * 0.6
        const rotatedX = result.x * Math.cos(rotAngle) - result.y * Math.sin(rotAngle)
        const rotatedY = result.x * Math.sin(rotAngle) + result.y * Math.cos(rotAngle)
        result.x = rotatedX
        result.y = rotatedY
        break
      }

      case 'long-garland': {
        // Long garland pattern - elegant flowing chain for large formations
        const garlandSpeed = 1.5
        const chainDelay = shipIndex * Math.PI * 1.5 // Strong chain effect
        const garlandPhase = t * garlandSpeed + chainDelay + phaseOffset
        
        // Flowing garland with multiple wave components
        const wave1 = Math.sin(garlandPhase) * 3.5
        const wave2 = Math.cos(garlandPhase * 1.7) * 2.0
        const wave3 = Math.sin(garlandPhase * 2.3) * 1.0
        
        result.x = wave1
        result.y = wave2 + wave3
        
        // Add rotation for dynamic movement
        const rotAngle = t * 0.4
        const rotatedX = result.x * Math.cos(rotAngle) - result.y * Math.sin(rotAngle)
        const rotatedY = result.x * Math.sin(rotAngle) + result.y * Math.cos(rotAngle)
        result.x = rotatedX
        result.y = rotatedY
        break
      }

      case 'flowing-chain': {
        // Flowing chain - continuous smooth flow for very long formations
        const flowSpeed = 1.8
        const chainDelay = shipIndex * Math.PI * 2.0 // Very pronounced chain delay
        const flowPhase = t * flowSpeed + chainDelay + phaseOffset
        
        // Multiple frequency components for complex flow
        const component1 = Math.sin(flowPhase) * 4.0
        const component2 = Math.cos(flowPhase * 1.5) * 2.5
        const component3 = Math.sin(flowPhase * 2.1) * 1.5
        const component4 = Math.cos(flowPhase * 3.2) * 0.8
        
        result.x = component1
        result.y = component2 + component3 + component4
        
        // Gentle rotation
        const rotAngle = t * 0.3
        const rotatedX = result.x * Math.cos(rotAngle) - result.y * Math.sin(rotAngle)
        const rotatedY = result.x * Math.sin(rotAngle) + result.y * Math.cos(rotAngle)
        result.x = rotatedX
        result.y = rotatedY
        break
      }

      case 'concentric-spiral':
      default: {
        // Enhanced concentric spiral with dynamic pulsing
        const rotationSpeed = this.pattern === 'spiral-tight' ? 2.5 : this.pattern === 'spiral-wide' ? 1.0 : 1.8
        const ringSpacing = this.pattern === 'spiral-tight' ? 2.0 : this.pattern === 'spiral-wide' ? 3.5 : 2.5
        const minRadius = this.pattern === 'spiral-tight' ? 1.5 : this.pattern === 'spiral-wide' ? 3.0 : 2.0
        
        this.rotationAngle += rotationSpeed * deltaTime
        
        // Distribute ships in rings
        const numRings = Math.ceil(Math.sqrt(totalInFormation))
        const shipsPerRingActual = Math.ceil(totalInFormation / numRings)
        const ringIndex = Math.floor(formationIndex / shipsPerRingActual)
        const indexInRing = formationIndex % shipsPerRingActual
        const shipsInThisRing = Math.min(shipsPerRingActual, totalInFormation - ringIndex * shipsPerRingActual)
        
        // Calculate radius with dynamic pulsing
        const ringRadius = minRadius + ringIndex * ringSpacing
        const ringPulse = Math.sin(t * 2.0 + ringIndex * 0.5) * 0.12 + 1.0
        const finalRadius = ringRadius * ringPulse
        
        // Angle in ring with spiral phase
        const angleInRing = (indexInRing / shipsInThisRing) * Math.PI * 2
        const spiralOffset = ringIndex * Math.PI * 0.3 // Spiral effect
        const finalAngle = this.rotationAngle + angleInRing + spiralOffset
        
        result.x = Math.cos(finalAngle) * finalRadius
        result.y = Math.sin(finalAngle) * finalRadius
        break
      }
    }

    return result
  }

  public update(deltaTime: number, _targetPosition: THREE.Vector3, _formationIndex: number, _totalInFormation: number) {
    this.age += deltaTime

    // Update fire timer
    if (this.config.canFire && this.currentWave >= 3) {
      this.fireTimer += deltaTime
    }

    // Update torpedo timer (torpedos available starting wave 1)
    this.torpedoTimer += deltaTime

    // Mark torpedo as ready when cooldown is complete
    if (!this.torpedoReady && this.torpedoTimer >= this.torpedoCooldown) {
      this.torpedoReady = true
    }

    // IMPORTANT: Ignore the _formationIndex and _totalInFormation parameters!
    // Use the stored permanent values instead so positions don't shift when ships are destroyed
    const permanentIndex = this.originalFormationIndex
    const permanentTotal = this.originalFormationSize

    // Follow Bezier curve path smoothly - center point of formation
    if (this.pathCurve) {
      // Progress along the curve
      this.pathProgress += this.pathSpeed * deltaTime

      // Clamp progress to 0-1
      if (this.pathProgress > 1.0) {
        this.pathProgress = 1.0
      }

      // Get center position on the curve
      const curvePosition = this.pathCurve.getPoint(this.pathProgress)
      this.centerPosition.copy(curvePosition)

      // Calculate velocity from curve tangent
      const tangent = this.pathCurve.getTangent(this.pathProgress)
      this.velocity.copy(tangent).multiplyScalar(this.speed)

      // Update trajectory time
      this.trajectoryTime += deltaTime

      // Calculate position using advanced Galaga-style trajectory patterns
      const formationOffset = this.calculateFormationPosition(permanentIndex, permanentTotal, deltaTime)
      this.position.x = this.centerPosition.x + formationOffset.x
      this.position.y = this.centerPosition.y + formationOffset.y
    }

    // Rotate mesh to face movement direction in the 2D plane (like player ship)
    // Calculate direction from center to this ship's position (facing outward from formation center)
    const dirX = this.position.x - this.centerPosition.x
    const dirY = this.position.y - this.centerPosition.y
    const formationAngle = Math.atan2(dirY, dirX)

    // Ships face tangent to the circle (perpendicular to radius)
    this.mesh.rotation.z = formationAngle + Math.PI / 2

    // Keep ships flat in 2D plane (no 3D spinning)
    this.mesh.rotation.x = 0
    this.mesh.rotation.y = 0

    // COLOR WAVE SYSTEM - creates rippling patterns through the formation
    // Different wave types have different speeds and behaviors
    let pulseSpeed = 10 // Base speed
    let pulseIntensity = 0.6 // How much the glow varies (0.3 base + 0.6 range)
    let phaseMultiplier = 1.0 // How much the phase offset affects the wave

    switch (this.colorWaveType) {
      case 'slow-ring':
        pulseSpeed = 4 // Very slow, meditative
        pulseIntensity = 0.5 // Subtle
        phaseMultiplier = 1.0
        break

      case 'fast-ring':
        pulseSpeed = 18 // Very fast, energetic
        pulseIntensity = 0.7 // Strong contrast
        phaseMultiplier = 1.5 // Amplify phase differences
        break

      case 'spiral-wave':
        pulseSpeed = 8 // Medium speed
        pulseIntensity = 0.6 // Medium contrast
        phaseMultiplier = 1.2 // Noticeable spiral
        break

      case 'radial-pulse':
        pulseSpeed = 10 // Standard speed
        pulseIntensity = 0.65 // Good contrast
        phaseMultiplier = 1.3 // Clear radial waves
        break

      case 'chase':
        pulseSpeed = 14 // Fast chase
        pulseIntensity = 0.7 // High contrast for visibility
        phaseMultiplier = 1.8 // Strong sequential effect
        break

      case 'random-flicker':
        pulseSpeed = 20 // Chaotic, very fast
        pulseIntensity = 0.8 // Maximum contrast
        phaseMultiplier = 2.0 // Maximum chaos
        break
    }

    // Calculate pulse with unique phase offset for this ship
    const pulse = Math.sin(this.age * pulseSpeed + this.colorPhaseOffset * phaseMultiplier) * 0.5 + 0.5
    this.material.emissiveIntensity = 0.3 + pulse * pulseIntensity // Dynamic range based on wave type

    // SIZE WAVE SYSTEM - creates pulsating size effects through formation
    // Different wave types have different speeds and behaviors
    let sizeSpeed = 5 // Base speed
    let sizeIntensity = 0.15 // How much the size varies (base ±15%)
    let sizePhaseMultiplier = 1.0 // How much the phase offset affects the wave

    switch (this.sizeWaveType) {
      case 'synchronous':
        sizeSpeed = 3 // Slow, synchronized breathing
        sizeIntensity = 0.12 // Subtle (±12%)
        sizePhaseMultiplier = 0 // No phase difference
        break

      case 'ripple':
        sizeSpeed = 6 // Medium speed
        sizeIntensity = 0.18 // Moderate (±18%)
        sizePhaseMultiplier = 1.2 // Clear ripple effect
        break

      case 'alternating':
        sizeSpeed = 8 // Faster
        sizeIntensity = 0.2 // Strong (±20%)
        sizePhaseMultiplier = 1.0 // Opposite phases
        break

      case 'cascade':
        sizeSpeed = 10 // Fast sequential
        sizeIntensity = 0.22 // Very strong (±22%)
        sizePhaseMultiplier = 1.5 // Strong sequential effect
        break

      case 'chaotic':
        sizeSpeed = 12 // Very fast, erratic
        sizeIntensity = 0.25 // Maximum (±25%)
        sizePhaseMultiplier = 2.0 // Maximum chaos
        break

      case 'breathing':
        sizeSpeed = 4 // Slow, organic breathing
        sizeIntensity = 0.15 // Moderate (±15%)
        sizePhaseMultiplier = 0.8 // Gentle gradient
        break
    }

    // Calculate size pulse with unique phase offset for this ship
    const sizePulse = Math.sin(this.age * sizeSpeed + this.sizePhaseOffset * sizePhaseMultiplier) * 0.5 + 0.5
    const sizeMultiplier = 1.0 + (sizePulse - 0.5) * sizeIntensity * 2 // Convert 0-1 to size range

    // Combine with path-based pulsing for extra dynamism
    const pathPulse = Math.sin(this.pathProgress * Math.PI * 4 + this.age * 6)
    const pathScale = 1.0 + Math.abs(pathPulse) * 0.15 // Smaller path influence (was 0.3)

    // Final scale combines both wave systems
    const finalScale = sizeMultiplier * pathScale

    this.mesh.scale.set(finalScale, finalScale, finalScale)

    // Update mesh position
    this.mesh.position.copy(this.position)
  }

  // Shoot at the player if able and timer is ready
  public shoot(targetPosition: THREE.Vector3): Bullet | null {
    // Can only fire if: config allows it, we're on wave 3+, and timer is ready
    if (!this.config.canFire || this.currentWave < 3 || this.fireTimer < 1 / this.config.fireRate) {
      return null
    }

    // Reset fire timer
    this.fireTimer = 0

    // Calculate direction to target
    const direction = new THREE.Vector3()
      .subVectors(targetPosition, this.position)
      .normalize()

    // Calculate rotation angle (bullet needs rotation format)
    const rotation = -Math.atan2(direction.x, direction.y)

    if (!this.bulletPool) {
      return null
    }

    // Create bullet with custom speed and color
    const bullet = this.bulletPool.acquire(
      this.position.clone(),
      rotation,
      this.config.bulletColor,
      0, // no long range level
      this.config.bulletSpeed
    )

    return bullet
  }

  // Fire a single torpedo from this individual ship
  public fireTorpedo(targetPosition: THREE.Vector3): Torpedo | null {
    // Check if torpedo is ready to fire
    if (!this.torpedoReady || this.torpedoTimer < this.torpedoCooldown) {
      return null
    }

    // Check wave requirements - only certain waves can fire torpedos
    if (this.currentWave < 1) {
      return null
    }

    // Reset torpedo timer and mark as not ready - "loading energy"
    this.torpedoTimer = 0
    this.torpedoReady = false

    // Interceptors ONLY fire freeze torpedos (tactical specialists)
    let randomType: 'deadly' | 'fireFreeze' | 'thrustFreeze'
    if (this.swarmType === 'interceptor') {
      // 50/50 between fireFreeze and thrustFreeze
      randomType = Math.random() > 0.5 ? 'fireFreeze' : 'thrustFreeze'
    } else {
      // Other types: equal probability for all types
      const torpedoTypes: ('deadly' | 'fireFreeze' | 'thrustFreeze')[] = ['deadly', 'fireFreeze', 'thrustFreeze']
      randomType = torpedoTypes[Math.floor(Math.random() * torpedoTypes.length)]
    }

    if (!this.torpedoPool) {
      return null
    }

    // Fire single torpedo from THIS ship's position
    // Use swarm's emissive color for torpedo rings
    const torpedo = this.torpedoPool.acquire(
      this.position.clone(), // Fire from this ship's position
      targetPosition,
      this.config.emissiveColor, // Use swarm's color for rings!
      randomType
    )

    return torpedo
  }

  // Check if this ship is ready to fire a torpedo
  public canFireTorpedo(): boolean {
    return this.torpedoReady && this.torpedoTimer >= this.torpedoCooldown
  }

  // Apply asteroid avoidance force (only for intelligent types like interceptor)
  public applyAsteroidAvoidance(asteroidPositions: THREE.Vector3[], deltaTime: number): void {
    // Only interceptors have asteroid avoidance intelligence
    if (this.swarmType !== 'interceptor') {
      return
    }

    const avoidanceRadius = 4.0 // Distance to start avoiding asteroids
    const avoidanceStrength = 12.0 // How strongly to avoid

    let avoidanceForce = new THREE.Vector3(0, 0, 0)

    // Check all nearby asteroids
    for (const asteroidPos of asteroidPositions) {
      const toAsteroid = new THREE.Vector3().subVectors(asteroidPos, this.position)
      const distance = toAsteroid.length()

      // If asteroid is within avoidance radius, calculate repulsion force
      if (distance < avoidanceRadius && distance > 0.1) {
        // Stronger force when closer (inverse square)
        const forceMagnitude = avoidanceStrength * (1.0 - distance / avoidanceRadius) ** 2

        // Direction away from asteroid
        const awayDirection = toAsteroid.normalize().multiplyScalar(-1)

        // Add to total avoidance force
        avoidanceForce.add(awayDirection.multiplyScalar(forceMagnitude))
      }
    }

    // Apply avoidance force to position (more independent movement)
    this.position.x += avoidanceForce.x * deltaTime
    this.position.y += avoidanceForce.y * deltaTime

    // Also update center position slightly (loosens formation)
    this.centerPosition.x += avoidanceForce.x * deltaTime * 0.3
    this.centerPosition.y += avoidanceForce.y * deltaTime * 0.3
  }

  private updateDivePattern(deltaTime: number, targetPosition: THREE.Vector3, formationIndex: number, totalInFormation: number) {
    // Direct, aggressive approach with tight formation
    const direction = new THREE.Vector3()
      .subVectors(targetPosition, this.centerPosition)
      .normalize()

    // Move center very aggressively toward target
    this.centerPosition.x += direction.x * this.speed * deltaTime
    this.centerPosition.y += direction.y * this.speed * deltaTime

    // Minimal formation spacing (tight arrow formation)
    const perpendicularAngle = Math.atan2(direction.y, direction.x) + Math.PI / 2
    const formationOffset = (formationIndex - totalInFormation / 2) * 0.5 * this.amplitude

    this.position.x = this.centerPosition.x + Math.cos(perpendicularAngle) * formationOffset
    this.position.y = this.centerPosition.y + Math.sin(perpendicularAngle) * formationOffset

    // Store velocity for rotation
    this.velocity.copy(direction).multiplyScalar(this.speed)
  }

  private updateZigzagPattern(deltaTime: number, targetPosition: THREE.Vector3, formationIndex: number, totalInFormation: number) {
    // Move toward target with sharp zigzag motion
    const direction = new THREE.Vector3()
      .subVectors(targetPosition, this.centerPosition)
      .normalize()

    // Base approach
    this.centerPosition.x += direction.x * this.speed * deltaTime * this.aggression
    this.centerPosition.y += direction.y * this.speed * deltaTime * this.aggression

    // Calculate perpendicular direction for zigzag
    const perpendicularAngle = Math.atan2(direction.y, direction.x) + Math.PI / 2

    // Sharp zigzag using square wave (not sine)
    const zigzagPhase = Math.floor(this.age * this.frequency) % 2
    const zigzagDirection = zigzagPhase === 0 ? 1 : -1
    const zigzagOffset = zigzagDirection * this.amplitude

    // Formation spacing along zigzag line
    const formationOffset = (formationIndex - totalInFormation / 2) * 0.6

    this.position.x = this.centerPosition.x + Math.cos(perpendicularAngle) * (zigzagOffset + formationOffset)
    this.position.y = this.centerPosition.y + Math.sin(perpendicularAngle) * (zigzagOffset + formationOffset)

    // Calculate velocity for rotation
    const prevPos = this.velocity.clone()
    this.velocity.set(
      this.position.x - prevPos.x,
      this.position.y - prevPos.y,
      0
    )
  }

  private updateWavePattern(deltaTime: number, targetPosition: THREE.Vector3, formationIndex: number, totalInFormation: number) {
    // Move toward target with smooth wave motion
    const direction = new THREE.Vector3()
      .subVectors(targetPosition, this.centerPosition)
      .normalize()

    // Base approach
    this.centerPosition.x += direction.x * this.speed * deltaTime * this.aggression
    this.centerPosition.y += direction.y * this.speed * deltaTime * this.aggression

    // Calculate perpendicular direction for wave
    const perpendicularAngle = Math.atan2(direction.y, direction.x) + Math.PI / 2

    // Smooth sinusoidal wave
    const waveOffset = Math.sin(this.age * this.frequency) * this.amplitude

    // Formation spacing along wave
    const formationOffset = (formationIndex - totalInFormation / 2) * 0.7

    this.position.x = this.centerPosition.x + Math.cos(perpendicularAngle) * (waveOffset + formationOffset)
    this.position.y = this.centerPosition.y + Math.sin(perpendicularAngle) * (waveOffset + formationOffset)

    // Calculate velocity for rotation
    this.velocity.copy(direction).multiplyScalar(this.speed)
  }

  private updateSpiralPattern(deltaTime: number, targetPosition: THREE.Vector3, formationIndex: number, totalInFormation: number, angleOffset: number, formationRadius: number) {
    // Spiral immediately - no stationary phase!
    // Gradually approach player while spinning
    this.centerPosition.x += (targetPosition.x - this.centerPosition.x) * deltaTime * this.aggression
    this.centerPosition.y += (targetPosition.y - this.centerPosition.y) * deltaTime * this.aggression

    // Pulsating spiral radius for dynamic movement
    let baseRadius = this.pattern === 'spiral-tight' ? 2.5 :
                     this.pattern === 'spiral-wide' ? 4.0 : 3.0

    // Pulse the spiral for interesting visual effect
    const pulseSpeed = this.pattern === 'spiral-tight' ? 2.0 : 1.5
    const pulseAmount = this.pattern === 'spiral-tight' ? 0.5 : 0.8
    const spiralRadius = baseRadius + Math.sin(this.age * pulseSpeed) * pulseAmount

    // Add variation per formation member
    const radiusVariation = this.amplitude * Math.sin(formationIndex * 0.5)
    const finalRadius = spiralRadius + radiusVariation

    // Rotate continuously
    this.rotationAngle += this.speed * deltaTime

    // Position in spiral with micro-formation spacing
    this.position.x = this.centerPosition.x +
      Math.cos(this.rotationAngle + angleOffset) * finalRadius +
      Math.cos(formationIndex * 2) * formationRadius * 0.5
    this.position.y = this.centerPosition.y +
      Math.sin(this.rotationAngle + angleOffset) * finalRadius +
      Math.sin(formationIndex * 2) * formationRadius * 0.5

    // Calculate velocity for proper rotation
    const tangentAngle = this.rotationAngle + angleOffset + Math.PI / 2
    this.velocity.set(
      Math.cos(tangentAngle) * this.speed * finalRadius,
      Math.sin(tangentAngle) * this.speed * finalRadius,
      0
    )
  }

  private updatePincerPattern(deltaTime: number, targetPosition: THREE.Vector3, formationIndex: number, totalInFormation: number) {
    // Split formation - half attack from left, half from right
    const isLeftSide = formationIndex < totalInFormation / 2

    // Calculate flanking position (90 degrees to either side of player)
    const toPlayer = new THREE.Vector3()
      .subVectors(targetPosition, this.centerPosition)
      .normalize()

    // Perpendicular direction for flanking
    const flankAngle = Math.atan2(toPlayer.y, toPlayer.x) + (isLeftSide ? Math.PI / 2 : -Math.PI / 2)
    const flankDistance = 8.0 // How far to the side

    // Target flanking position
    const targetFlankPos = new THREE.Vector3(
      targetPosition.x + Math.cos(flankAngle) * flankDistance,
      targetPosition.y + Math.sin(flankAngle) * flankDistance,
      0
    )

    // Move toward flanking position
    const direction = new THREE.Vector3()
      .subVectors(targetFlankPos, this.centerPosition)
      .normalize()

    this.centerPosition.x += direction.x * this.speed * deltaTime
    this.centerPosition.y += direction.y * this.speed * deltaTime

    // Formation spacing within each pincer arm
    const sideIndex = isLeftSide ? formationIndex : formationIndex - totalInFormation / 2
    const formationOffset = (sideIndex - totalInFormation / 4) * 0.8

    const perpendicularAngle = flankAngle + Math.PI / 2
    this.position.x = this.centerPosition.x + Math.cos(perpendicularAngle) * formationOffset
    this.position.y = this.centerPosition.y + Math.sin(perpendicularAngle) * formationOffset

    // Store velocity for rotation
    this.velocity.copy(direction).multiplyScalar(this.speed)
  }

  private updateCircleStrafePattern(deltaTime: number, targetPosition: THREE.Vector3, formationIndex: number, totalInFormation: number) {
    // Aggressively approach while orbiting - shrinking spiral toward player
    const distanceToTarget = this.centerPosition.distanceTo(targetPosition)
    const orbitSpeed = 1.8 // Radians per second

    // Always move toward player - no fixed orbit radius
    const toPlayer = new THREE.Vector3()
      .subVectors(targetPosition, this.centerPosition)
      .normalize()

    // Spiral inward aggressively while orbiting
    this.centerPosition.x += toPlayer.x * this.speed * deltaTime * this.aggression
    this.centerPosition.y += toPlayer.y * this.speed * deltaTime * this.aggression

    // Orbit around current center position as it moves inward
    const angleToPlayer = Math.atan2(
      this.centerPosition.y - targetPosition.y,
      this.centerPosition.x - targetPosition.x
    )

    // Add orbital motion perpendicular to approach
    const tangentAngle = angleToPlayer + Math.PI / 2
    this.centerPosition.x += Math.cos(tangentAngle) * this.speed * deltaTime * 0.8
    this.centerPosition.y += Math.sin(tangentAngle) * this.speed * deltaTime * 0.8

    // Formation spacing in orbit
    const angleOffset = (formationIndex / totalInFormation) * Math.PI * 2
    const formationRadius = 1.0

    this.position.x = this.centerPosition.x + Math.cos(angleOffset) * formationRadius
    this.position.y = this.centerPosition.y + Math.sin(angleOffset) * formationRadius

    // Velocity for rotation (combined approach + orbit)
    this.velocity.set(
      toPlayer.x * this.speed * this.aggression + Math.cos(tangentAngle) * this.speed * 0.8,
      toPlayer.y * this.speed * this.aggression + Math.sin(tangentAngle) * this.speed * 0.8,
      0
    )
  }

  public shouldRemove(): boolean {
    // Safety net: remove flocks that have exceeded max age to prevent permanent ghosts
    if (this.age > this.maxAge * 2) {
      return true
    }

    // Remove flocks that have completed their Bezier path and are no longer moving
    if (this.pathCurve && this.pathProgress >= 1.0) {
      return true
    }

    return false
  }

  public getAge(): number {
    return this.age
  }

  public getPattern(): FlockPattern {
    return this.pattern
  }

  public getSwarmId(): number {
    return this.swarmId
  }

  public getType(): EntityType {
    return 'flock'
  }
}
