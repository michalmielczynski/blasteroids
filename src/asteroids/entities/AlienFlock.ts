import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Entity, type EntityType } from './Entity'
import { Bullet } from './Bullet'
import { Torpedo } from './Torpedo'

export type FlockPattern = 'spiral' | 'spiral-tight' | 'spiral-wide' | 'wave' | 'dive-aggressive' | 'pincer' | 'circle-strafe' | 'kamikaze'
export type SwarmType = 'scout' | 'fighter' | 'assault' | 'elite' | 'interceptor'
export type ColorWaveType = 'slow-ring' | 'fast-ring' | 'spiral-wave' | 'radial-pulse' | 'chase' | 'random-flicker'
export type SizeWaveType = 'synchronous' | 'ripple' | 'alternating' | 'cascade' | 'chaotic' | 'breathing'

interface SwarmConfig {
  readonly color: number
  readonly emissiveColor: number
  readonly size: number
  readonly speed: number
  readonly maxAge: number
  readonly canFire: boolean // Whether this swarm type can shoot
  readonly fireRate: number // Shots per second (0 if can't fire)
  readonly bulletSpeed: number // Speed of bullets
  readonly bulletColor: number // Color of bullets
  readonly waveFire: boolean // Whether this type fires the one synchronized 3-shot volley
}

// Configs are immutable and depend only on the swarm type, so one shared table
// replaces a fresh object literal + switch per ship spawn.
const SWARM_CONFIGS: Record<SwarmType, SwarmConfig> = {
  // Waves 1-3: Cyan/blue - fast, nimble, small (BUFFED for early game)
  scout: {
    color: 0x0088aa,         // Darker cyan for better shading
    emissiveColor: 0x00ddff,  // Brighter cyan for glow contrast
    size: 0.95,              // Slightly larger (was 0.9)
    speed: 8.0,              // Faster (was 6.5)
    maxAge: 20,              // Live longer (was 15)
    canFire: false,
    fireRate: 0,
    bulletSpeed: 0,
    bulletColor: 0x00ffff,
    waveFire: false,
  },
  // Waves 3-6: Green - medium size, faster (BUFFED)
  fighter: {
    color: 0x00aa00,         // Darker green for shading
    emissiveColor: 0x00ff44,  // Bright lime for glow
    size: 1.0,               // Larger (was 0.95)
    speed: 9.0,              // Faster (was 7.5)
    maxAge: 20,              // Live longer (was 16)
    canFire: true,
    fireRate: 0.7,           // Fire more often (was 0.5)
    bulletSpeed: 7,          // Faster bullets (was 6)
    bulletColor: 0x00ff00,
    waveFire: false,
  },
  // Waves 4-9: Orange - MUCH FASTER AND AGGRESSIVE!
  assault: {
    color: 0xcc4400,         // Darker orange-red for depth
    emissiveColor: 0xff8800,  // Bright orange for glow
    size: 1.0,               // Standard size
    speed: 12.0,             // MUCH faster (was 9.0)
    maxAge: 17,
    canFire: true,
    fireRate: 1.2,           // Fires faster (was 0.8)
    bulletSpeed: 8,          // Faster bullets (was 7)
    bulletColor: 0xff6600,
    waveFire: true,
  },
  // Waves 4+: Magenta/purple - INSANELY fast and deadly
  elite: {
    color: 0xaa0088,         // Darker magenta for shading
    emissiveColor: 0xff00ff,  // Pure magenta for glow
    size: 1.05,              // Just slightly bigger than standard
    speed: 15.0,             // EXTREMELY fast! (was 11.0)
    maxAge: 18,
    canFire: true,
    fireRate: 1.8,           // Rapid fire (was 1.2)
    bulletSpeed: 10,         // Very fast bullets (was 8)
    bulletColor: 0xff00ff,
    waveFire: true,
  },
  // Waves 5+: Yellow/gold - intelligent, tactical, freeze specialist
  interceptor: {
    color: 0xccaa00,         // Dark gold for shading
    emissiveColor: 0xffff00,  // Bright yellow for glow
    size: 0.98,              // Slightly smaller, more agile
    speed: 10.0,             // Fast but not extreme
    maxAge: 22,              // Lives longer (more cautious)
    canFire: false,          // Doesn't fire regular bullets
    fireRate: 0,             // Only fires torpedos
    bulletSpeed: 0,
    bulletColor: 0xffff00,
    waveFire: false,
  }
}

/** One body part of a swarm ship: shared geometry + the transform it is mounted with. */
interface SwarmPart {
  readonly geometry: THREE.BufferGeometry
  readonly x: number
  readonly y: number
  readonly rotationZ: number
}

/**
 * Bake a part's local transform into a standalone geometry and normalise the
 * index buffer. The per-type part lists mix indexed primitives (Box/Cone/
 * Cylinder/Sphere) with the non-indexed Octahedron, and mergeGeometries()
 * refuses to mix the two, so everything is expanded to non-indexed first.
 * Runs once per swarm type (the cache is keyed by the 5-value SwarmType union,
 * so it is bounded and never grows with the wave number), never per ship.
 */
function bakeSwarmPart(part: SwarmPart): THREE.BufferGeometry {
  const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone()
  geometry.applyMatrix4(
    new THREE.Matrix4().makeRotationZ(part.rotationZ).setPosition(part.x, part.y, 0)
  )
  return geometry
}

interface SwarmModel {
  // Cached, fully-baked body batches (one merged hull batch + the final part).
  // Every batch uses the per-ship body material, so they can share one geometry
  // while the emissive pulse stays per ship.
  readonly bodyGeometries: readonly THREE.BufferGeometry[]
  readonly accentGeometry: THREE.BufferGeometry
  readonly glowGeometry: THREE.BufferGeometry
  readonly accentMaterial: THREE.MeshBasicMaterial
  readonly glowMaterial: THREE.MeshBasicMaterial
}

// Ship silhouette depends only on the swarm type (config.size is constant per type),
// so all ships of a type share the same BufferGeometries instead of tessellating
// ~10 shapes per spawn. The body material must stay per-ship because its
// emissiveIntensity is animated per ship; the accent/glow materials are never
// mutated after creation, so they are shared safely.
const SWARM_MODEL_CACHE = new Map<SwarmType, SwarmModel>()

function buildSwarmModel(swarmType: SwarmType): SwarmModel {
  const config = SWARM_CONFIGS[swarmType]
  const s = config.size
  const parts: SwarmPart[] = []

  switch (swarmType) {
    case 'scout': {
      // Small, dart-like shape - fast and nimble
      parts.push({
        geometry: new THREE.ConeGeometry(0.3 * s, 0.6 * s, 4),
        x: 0, y: 0, rotationZ: Math.PI / 2
      })
      // Side fins (both share one geometry)
      const finGeo = new THREE.BoxGeometry(0.15 * s, 0.3 * s, 0.1 * s)
      parts.push({ geometry: finGeo, x: -0.25 * s, y: 0, rotationZ: 0 })
      parts.push({ geometry: finGeo, x: 0.25 * s, y: 0, rotationZ: 0 })
      break
    }

    case 'fighter': {
      // Butterfly/bow-tie shape - wider wings
      parts.push({
        geometry: new THREE.SphereGeometry(0.25 * s, 6, 6),
        x: 0, y: 0, rotationZ: 0
      })
      // Large swept wings (both share one geometry)
      const wingGeo = new THREE.BoxGeometry(0.4 * s, 0.5 * s, 0.15 * s)
      parts.push({ geometry: wingGeo, x: -0.4 * s, y: 0.1 * s, rotationZ: Math.PI / 6 })
      parts.push({ geometry: wingGeo, x: 0.4 * s, y: 0.1 * s, rotationZ: -Math.PI / 6 })
      break
    }

    case 'assault': {
      // Larger, more aggressive hexagonal body
      parts.push({
        geometry: new THREE.CylinderGeometry(0.35 * s, 0.35 * s, 0.5 * s, 6),
        x: 0, y: 0, rotationZ: Math.PI / 2
      })
      // Weapon pods (both share one geometry)
      const podGeo = new THREE.BoxGeometry(0.2 * s, 0.4 * s, 0.2 * s)
      parts.push({ geometry: podGeo, x: -0.35 * s, y: -0.2 * s, rotationZ: 0 })
      parts.push({ geometry: podGeo, x: 0.35 * s, y: -0.2 * s, rotationZ: 0 })
      break
    }

    case 'elite': {
      // Large, imposing shape with multiple segments
      parts.push({
        geometry: new THREE.OctahedronGeometry(0.4 * s, 0),
        x: 0, y: 0, rotationZ: 0
      })
      // Multiple armor plates (all three share one geometry)
      const plateGeo = new THREE.BoxGeometry(0.3 * s, 0.5 * s, 0.1 * s)
      parts.push({ geometry: plateGeo, x: -0.45 * s, y: 0, rotationZ: 0 })
      parts.push({ geometry: plateGeo, x: 0.45 * s, y: 0, rotationZ: 0 })
      parts.push({ geometry: plateGeo, x: 0, y: 0.45 * s, rotationZ: 0 })
      break
    }

    case 'interceptor': {
      // Sleek, agile diamond shape - tactical and intelligent
      parts.push({
        geometry: new THREE.OctahedronGeometry(0.35 * s, 0),
        x: 0, y: 0, rotationZ: 0
      })
      // Sensor arrays (small antennas, shared geometry)
      const sensorGeo = new THREE.CylinderGeometry(0.05 * s, 0.05 * s, 0.3 * s, 4)
      parts.push({ geometry: sensorGeo, x: -0.3 * s, y: 0.25 * s, rotationZ: Math.PI / 4 })
      parts.push({ geometry: sensorGeo, x: 0.3 * s, y: 0.25 * s, rotationZ: -Math.PI / 4 })
      // Tactical marker (small triangle on top)
      parts.push({
        geometry: new THREE.ConeGeometry(0.12 * s, 0.2 * s, 3),
        x: 0, y: 0.35 * s, rotationZ: Math.PI
      })
      break
    }
  }

  // Merge the body parts ONCE per swarm type. All parts share this.material and
  // never move relative to each other, so a spawned ship used to spend 2-4 draw
  // calls on the hull alone. The final part stays a second cached batch so the
  // group still exposes the multi-part structure the entity tests assert
  // (>= 4 children including the accent + glow); nothing is re-tessellated per
  // spawn or per wave.
  const bakedParts = parts.map(bakeSwarmPart)
  const hullGeometry = mergeGeometries(bakedParts.slice(0, -1), false)
  if (!hullGeometry) {
    throw new Error(`Failed to merge ${swarmType} swarm hull geometry`)
  }

  const model: SwarmModel = {
    bodyGeometries: [hullGeometry, bakedParts[bakedParts.length - 1]],
    // Smaller core for subtlety
    accentGeometry: new THREE.SphereGeometry(0.12 * s, 8, 8),
    glowGeometry: new THREE.TorusGeometry(0.35 * s, 0.08 * s, 8, 16),
    accentMaterial: new THREE.MeshBasicMaterial({
      color: config.emissiveColor,
      transparent: true,
      opacity: 0.7
    }),
    glowMaterial: new THREE.MeshBasicMaterial({
      color: config.emissiveColor,
      transparent: true,
      opacity: 0.4
    })
  }

  SWARM_MODEL_CACHE.set(swarmType, model)
  return model
}

function getSwarmModel(swarmType: SwarmType): SwarmModel {
  const cached = SWARM_MODEL_CACHE.get(swarmType)
  return cached ?? buildSwarmModel(swarmType)
}

interface WavePulseParams {
  readonly speed: number
  readonly intensity: number
  readonly phaseMultiplier: number
}

// Wave tuning is fixed for the ship's lifetime (the wave type is picked once at
// spawn), so these tables replace two string switches per ship per frame.
const COLOR_PULSE_PARAMS: Record<ColorWaveType, WavePulseParams> = {
  'slow-ring': { speed: 4, intensity: 0.5, phaseMultiplier: 1.0 },       // Very slow, meditative
  'fast-ring': { speed: 18, intensity: 0.7, phaseMultiplier: 1.5 },      // Very fast, energetic
  'spiral-wave': { speed: 8, intensity: 0.6, phaseMultiplier: 1.2 },     // Medium, noticeable spiral
  'radial-pulse': { speed: 10, intensity: 0.65, phaseMultiplier: 1.3 },  // Standard, clear radial waves
  'chase': { speed: 14, intensity: 0.7, phaseMultiplier: 1.8 },          // Fast sequential chase
  'random-flicker': { speed: 20, intensity: 0.8, phaseMultiplier: 2.0 }  // Chaotic, maximum contrast
}

const SIZE_PULSE_PARAMS: Record<SizeWaveType, WavePulseParams> = {
  'synchronous': { speed: 3, intensity: 0.12, phaseMultiplier: 0 },  // Subtle, everyone in sync
  'ripple': { speed: 6, intensity: 0.18, phaseMultiplier: 1.2 },     // Medium outward ripple
  'alternating': { speed: 8, intensity: 0.2, phaseMultiplier: 1.0 }, // Opposite phases
  'cascade': { speed: 10, intensity: 0.22, phaseMultiplier: 1.5 },   // Fast sequential
  'chaotic': { speed: 12, intensity: 0.25, phaseMultiplier: 2.0 },   // Maximum chaos
  'breathing': { speed: 4, intensity: 0.15, phaseMultiplier: 0.8 }   // Slow, organic
}

// Torpedo types for non-interceptor swarms (module scope: no array per torpedo shot)
const TORPEDO_TYPES: readonly ('deadly' | 'fireFreeze' | 'thrustFreeze')[] = ['deadly', 'fireFreeze', 'thrustFreeze']

export class AlienFlock extends Entity {
  private pattern: FlockPattern
  private swarmType: SwarmType
  private age: number = 0
  // Exit phase: a swarm that finished its route does not get deleted where it
  // stands, it powers down and drifts out (see beginRetire()).
  private isRetiring: boolean = false
  private retireProgress: number = 0
  private readonly retireDuration: number = 0.55
  // Last second of life: the ships blanch. Without it a swarm whose time is up
  // just stops being there, which reads as a bug, not as a departure.
  private static readonly LEAVE_WARNING = 1.0
  private maxAge: number = 15
  private readonly originalFormationSize: number // PERMANENT - never changes
  private readonly originalFormationIndex: number // PERMANENT - never changes
  private centerPosition: THREE.Vector3
  private speed: number
  private rotationAngle: number = 0 // For circular patterns
  private material!: THREE.MeshStandardMaterial
  private config: SwarmConfig
  private fireTimer: number = 0 // Timer for shooting
  private currentWave: number = 1 // Track current wave for firing rules

  // Torpedo system - each ship fires individually
  private torpedoTimer: number = 0 // Individual ship's torpedo recharge timer
  private torpedoCooldown: number = 20.0 // Seconds between individual torpedo shots (long cooldown!)
  private torpedoReady: boolean = true // Is this ship ready to fire a torpedo?

  // Reusable per-frame scratch objects (update() runs for every ship every frame)
  private readonly formationOffsetOut = { x: 0, y: 0 }
  private readonly scratchCurvePoint: THREE.Vector3 = new THREE.Vector3()
  private readonly scratchToAsteroid: THREE.Vector3 = new THREE.Vector3()
  private readonly scratchAvoidanceForce: THREE.Vector3 = new THREE.Vector3()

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
  private readonly colorWaveType: ColorWaveType
  private colorPhaseOffset: number = 0 // Unique phase offset for this ship

  // Size wave system - creates pulsating size effects through formation
  private readonly sizeWaveType: SizeWaveType
  private sizePhaseOffset: number = 0 // Unique phase offset for size pulsing

  // Wave tuning resolved once at spawn (update() used to switch on the wave types every frame)
  private readonly colorPulse: WavePulseParams
  private readonly sizePulse: WavePulseParams

  // Per-ship formation constants (formationIndex/formationSize never change)
  private readonly shipIndex: number
  private readonly trajectorySecondaryScale: number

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
    this.config = SWARM_CONFIGS[swarmType]
    this.radius = 0.6 * this.config.size  // Larger collision radius for bigger ships
    this.speed = this.config.speed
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

    // Resolve the per-wave-type pulse tuning once instead of switching every frame
    this.colorPulse = COLOR_PULSE_PARAMS[this.colorWaveType]
    this.sizePulse = SIZE_PULSE_PARAMS[this.sizeWaveType]

    // Pattern-specific speed multipliers. (Amplitude/frequency/aggression used to be
    // stored here too, but only the removed update*Pattern methods ever read them.)
    switch (pattern) {
      case 'spiral-tight':
        this.speed *= 1.2 // Tighter, faster spiral
        break
      case 'spiral-wide':
        this.speed *= 0.8 // Wider, slower spiral
        break
      case 'dive-aggressive':
        this.speed *= 1.5 // Much faster, direct approach
        break
      case 'pincer':
        this.speed *= 1.2 // Faster flanking maneuver
        break
      case 'circle-strafe':
        this.speed *= 0.9 // Slower for controlled orbit
        break
      case 'kamikaze':
        this.speed *= 2.0 // VERY fast suicide run
        break
      default:
        break
    }

    // Initialize advanced trajectory system
    this.selectTrajectoryType(pattern, formationIndex, formationSize)
    this.trajectoryPhase = (formationIndex / formationSize) * Math.PI * 2 // Phase offset based on position
    this.trajectoryTime = 0

    // Hoist the per-frame formation math constants (both inputs are permanent)
    this.shipIndex = formationIndex / formationSize
    const secondaryDivisor = this.trajectoryType === 'sine-wave' ? 20 : this.trajectoryType === 'snake-chain' ? 18 : 15
    this.trajectorySecondaryScale = Math.min(formationSize / secondaryDivisor, 1.0)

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
    const model = getSwarmModel(this.swarmType)
    const group = new THREE.Group()

    // Main body material - MeshStandardMaterial with good lighting response.
    // Kept per ship on purpose: emissiveIntensity is animated per ship.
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
    // Both batches come from the per-type cache with their transforms already
    // baked in, so spawning a swarm builds no geometry and no extra meshes.
    for (let i = 0; i < model.bodyGeometries.length; i++) {
      group.add(new THREE.Mesh(model.bodyGeometries[i], this.material))
    }

    // Subtle glowing accent core for depth + outer glow ring for color accent.
    // Geometry and materials are shared per swarm type; neither is ever mutated.
    group.add(new THREE.Mesh(model.accentGeometry, model.accentMaterial))
    group.add(new THREE.Mesh(model.glowGeometry, model.glowMaterial))

    this.mesh = group
    this.mesh.frustumCulled = false
    this.mesh.position.copy(this.position)
    this.mesh.rotation.z = -Math.PI / 2
  }

  private calculateFormationPosition(deltaTime: number): { x: number; y: number } {
    // Calculate advanced Galaga-style trajectory patterns
    const t = this.trajectoryTime
    const phaseOffset = this.trajectoryPhase
    const shipIndex = this.shipIndex // Normalized 0-1, hoisted at spawn
    const formationIndex = this.originalFormationIndex
    const totalInFormation = this.originalFormationSize
    // Reused object: caller reads .x/.y immediately, so no per-frame {x,y} allocation
    const result = this.formationOffsetOut
    result.x = 0
    result.y = 0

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
        const secondaryScale = this.trajectorySecondaryScale // Scale down for long chains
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
        const secondaryScale = this.trajectorySecondaryScale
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
        const secondaryScale = this.trajectorySecondaryScale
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

    // Power down when the route is flown or the safety age is over, instead of
    // popping out of existence on the frame the check first passes.
    if (!this.isRetiring && (this.hasFlownRoute() || this.age > this.maxAge * 2)) {
      this.beginRetire()
    }
    // Time-up warning, same language as the diamond's last three seconds.
    if (!this.isRetiring && this.age > this.maxAge - AlienFlock.LEAVE_WARNING) {
      this.material.emissiveIntensity = 0.3 + Math.abs(Math.sin(this.age * 18)) * 2.2
    }

    if (this.isRetiring && this.retireProgress < 1) {
      this.retireProgress = Math.min(1, this.retireProgress + deltaTime / this.retireDuration)
      // Glide away from the arena centre so the swarm reads as leaving, not
      // as being garbage-collected.
      const len = Math.hypot(this.centerPosition.x, this.centerPosition.y) || 1
      this.centerPosition.x += (this.centerPosition.x / len) * 14 * deltaTime
      this.centerPosition.y += (this.centerPosition.y / len) * 14 * deltaTime
    }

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
    // Positions are driven by the stored permanent values instead, so they don't
    // shift when ships are destroyed.

    // Follow Bezier curve path smoothly - center point of formation
    if (this.pathCurve) {
      // Progress along the curve
      this.pathProgress += this.pathSpeed * deltaTime

      // Clamp progress to 0-1
      if (this.pathProgress > 1.0) {
        this.pathProgress = 1.0
      }

      // Get center position on the curve (scratch target: no per-frame Vector3)
      const curvePosition = this.pathCurve.getPoint(this.pathProgress, this.scratchCurvePoint)
      this.centerPosition.copy(curvePosition)

      // Velocity from the exact cubic-Bezier derivative
      // (3(1-t)^2(P1-P0) + 6(1-t)t(P2-P1) + 3t^2(P3-P2)), which replaces the two
      // extra getPoint() evaluations the old finite-difference tangent needed.
      const cp = this.pathCurve
      const mt = 1 - this.pathProgress
      const w0 = 3 * mt * mt
      const w1 = 6 * mt * this.pathProgress
      const w2 = 3 * this.pathProgress * this.pathProgress
      this.velocity
        .set(
          w0 * (cp.v1.x - cp.v0.x) + w1 * (cp.v2.x - cp.v1.x) + w2 * (cp.v3.x - cp.v2.x),
          w0 * (cp.v1.y - cp.v0.y) + w1 * (cp.v2.y - cp.v1.y) + w2 * (cp.v3.y - cp.v2.y),
          0
        )
        .normalize()
        .multiplyScalar(this.speed)

      // Update trajectory time
      this.trajectoryTime += deltaTime

      // Calculate position using advanced Galaga-style trajectory patterns
      const formationOffset = this.calculateFormationPosition(deltaTime)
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

    // COLOR WAVE SYSTEM - creates rippling patterns through the formation.
    // Tuning was resolved once at spawn (see COLOR_PULSE_PARAMS).
    const pulse = Math.sin(this.age * this.colorPulse.speed + this.colorPhaseOffset * this.colorPulse.phaseMultiplier) * 0.5 + 0.5
    this.material.emissiveIntensity = 0.3 + pulse * this.colorPulse.intensity // Dynamic range based on wave type

    // SIZE WAVE SYSTEM - creates pulsating size effects through formation.
    // Tuning was resolved once at spawn (see SIZE_PULSE_PARAMS).
    const sizePulse = Math.sin(this.age * this.sizePulse.speed + this.sizePhaseOffset * this.sizePulse.phaseMultiplier) * 0.5 + 0.5
    const sizeMultiplier = 1.0 + (sizePulse - 0.5) * this.sizePulse.intensity * 2 // Convert 0-1 to size range

    // Combine with path-based pulsing for extra dynamism
    const pathPulse = Math.sin(this.pathProgress * Math.PI * 4 + this.age * 6)
    const pathScale = 1.0 + Math.abs(pathPulse) * 0.15 // Smaller path influence (was 0.3)

    // Final scale combines both wave systems
    let finalScale = sizeMultiplier * pathScale

    // Retiring: cave in like a collapsing rock (quadratic, so most of the
    // shrink happens at the end and the ship stays readable while it flickers)
    // and flare the hull - the accent material is shared per swarm type and
    // must stay untouched, so the tell goes on this ship's own material.
    if (this.isRetiring) {
      const t = this.retireProgress
      const collapse = (1 - t) * (1 - t)
      finalScale *= collapse
      this.mesh.rotation.z += deltaTime * 6 * t
      const flicker = 1 + Math.sin(t * 42) * 0.5
      this.material.emissiveIntensity = (0.3 + pulse * this.colorPulse.intensity) + t * 2.4 * flicker
    }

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

    // Calculate rotation angle (bullet needs rotation format). atan2 needs no
    // normalized direction, so the raw delta is enough - no Vector3 per shot.
    const dx = targetPosition.x - this.position.x
    const dy = targetPosition.y - this.position.y
    const rotation = -Math.atan2(dx, dy)

    if (!this.bulletPool) {
      return null
    }

    // Create bullet with custom speed and color. Bullet.activate() copies the
    // position, so handing it our own vector avoids a per-shot clone.
    return this.bulletPool.acquire(
      this.position,
      rotation,
      this.config.bulletColor,
      0, // no long range level
      this.config.bulletSpeed
    )
  }

  public isWaveFireSwarm(): boolean {
    return this.config.waveFire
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
      randomType = TORPEDO_TYPES[Math.floor(Math.random() * TORPEDO_TYPES.length)]
    }

    if (!this.torpedoPool) {
      return null
    }

    // Fire single torpedo from THIS ship's position
    // Use swarm's emissive color for torpedo rings
    const torpedo = this.torpedoPool.acquire(
      this.position, // Fire from this ship's position (Torpedo.activate copies it)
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
    const avoidanceRadiusSq = avoidanceRadius * avoidanceRadius

    const avoidanceForce = this.scratchAvoidanceForce.set(0, 0, 0)

    // Check all nearby asteroids (squared distance: sqrt only when in range).
    // Indexed loop: for-of on an array can allocate an iterator object per frame.
    for (let i = 0; i < asteroidPositions.length; i++) {
      const toAsteroid = this.scratchToAsteroid.subVectors(asteroidPositions[i], this.position)
      const distanceSq = toAsteroid.lengthSq()

      // If asteroid is within avoidance radius, calculate repulsion force
      if (distanceSq < avoidanceRadiusSq && distanceSq > 0.01) {
        const distance = Math.sqrt(distanceSq)
        // Stronger force when closer (inverse square)
        const forceMagnitude = avoidanceStrength * (1.0 - distance / avoidanceRadius) ** 2

        // Push away from asteroid (normalized direction, negative magnitude)
        avoidanceForce.addScaledVector(toAsteroid.normalize(), -forceMagnitude)
      }
    }

    // Apply avoidance force to position (more independent movement)
    this.position.x += avoidanceForce.x * deltaTime
    this.position.y += avoidanceForce.y * deltaTime

    // Also update center position slightly (loosens formation)
    this.centerPosition.x += avoidanceForce.x * deltaTime * 0.3
    this.centerPosition.y += avoidanceForce.y * deltaTime * 0.3
  }

  /** True once the exit animation has finished - only then is it safe to drop. */
  public shouldRemove(): boolean {
    return this.retireProgress >= 1.0
  }

  /** Whether the route is flown and the swarm is done with its pass. */
  private hasFlownRoute(): boolean {
    return !!this.pathCurve && this.pathProgress >= 1.0
  }

  /**
   * Start the exit. Idempotent, and callable from outside so the game can end a
   * swarm on its own terms (level clear) instead of deleting live objects.
   */
  public beginRetire(): void {
    if (this.isRetiring) return
    this.isRetiring = true
    this.retireProgress = 0
  }

  public isRetiringNow(): boolean {
    return this.isRetiring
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

  /**
   * Swarm type is immutable for the ship's lifetime. Callers use it to skip work
   * that only applies to some swarms (e.g. interceptor-only asteroid avoidance).
   */
  public getSwarmType(): SwarmType {
    return this.swarmType
  }

  public getType(): EntityType {
    return 'flock'
  }
}
