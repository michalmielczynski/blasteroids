import * as THREE from 'three'
import { Asteroid, type AsteroidSize } from '../entities/Asteroid'
import { AlienShip } from '../entities/AlienShip'
import { AlienFlock, type FlockPattern, type SwarmType } from '../entities/AlienFlock'
import { AlienCommandShip } from '../entities/AlienCommandShip'
import { PowerUp, type PowerUpType } from '../entities/PowerUp'
import { Bullet } from '../entities/Bullet'
import { Torpedo } from '../entities/Torpedo'
import { Bomb } from '../entities/Bomb'
import { HomingMissile } from '../entities/HomingMissile'
import { BlackHole } from '../entities/BlackHole'
import { Buildup, type BuildupType } from '../entities/Buildup'
import { RotatingWeaponArm } from '../entities/RotatingWeapon'

/**
 * Shader pre-warm.
 *
 * Three.js compiles a material's program lazily on its first render. Spawning a
 * new entity type therefore moves ~100-300 ms of driver work onto exactly the
 * frame where that entity appears (new level, boss, power-up), which is the
 * micro-stutter players report. This module instantiates one of every entity
 * the game can spawn, renders their programs through renderer.compileAsync at
 * load time, and then takes the temporary objects back out of the scene.
 *
 * LIGHT-COUNT INVARIANT: program variants are keyed by the number of *visible*
 * lights. The temp roots below are therefore added with `visible = false`:
 * renderer.compile() still walks every material (it uses scene.traverse), but
 * its light pass uses traverseVisible(), so PointLights carried by some
 * entities (boss, homing missile) do not change the signature. The programs are
 * compiled for the same light signature the game runs with, and no extra light
 * ever reaches a rendered frame.
 *
 * MATERIAL PINNING: three.js reference-counts programs per material and
 * releasing the last material destroys the program (WebGLPrograms.releaseProgram).
 * Disposing the warm-up materials would therefore throw away the programs we
 * just compiled, and the first real spawn would compile them again. The tiny
 * material objects are kept alive in PINNED_MATERIALS instead; their GPU
 * geometry buffers are still disposed below where they are not shared. The set
 * is bounded by the number of visual variants the game can spawn (a constant),
 * never by wave or level number.
 */
export interface ShaderWarmupResult {
  /** Wall-clock time of the whole warm-up (entity construction + compileAsync). */
  readonly compileMs: number
  /** New entries in renderer.info.programs (0 means everything was cached). */
  readonly programsAdded: number
  /** renderer.info.programs.length after the warm-up. */
  readonly programsTotal: number
  /** Materials pinned for this warm-up (bounded by visual variants, not waves). */
  readonly materialCount: number
}

interface TemporaryRoot {
  readonly root: THREE.Object3D
  /**
   * Only true when the entity allocates fresh geometries. Entities that share
   * module-level geometry caches (asteroids, aliens, bullets, power-up rings,
   * weapon arms) must NOT be disposed: a disposed shared geometry is re-uploaded
   * on the next real spawn, which is another (small) stall.
   */
  readonly disposeGeometry: boolean
}

const ORIGIN = new THREE.Vector3(0, 0, 0)

const ASTEROID_SIZES: readonly AsteroidSize[] = ['xlarge', 'large', 'medium', 'small', 'tiny']
const ASTEROID_GEOMETRY_VARIANTS = 4
// Asteroid.createMesh picks one of four primitive shapes at random, so the only
// way to warm every shape variant is to sample. 32 draws make a missing shape
// effectively impossible ((3/4)^32 per size), while still cheap at load time.
const MAX_ASTEROID_SAMPLES = 32

const SWARM_TYPES: readonly SwarmType[] = ['scout', 'fighter', 'assault', 'elite', 'interceptor']

const POWER_UP_TYPES: readonly PowerUpType[] = [
  'rapid', 'spread', 'bomb', 'shield', 'life',
  'scoreMultiplier', 'longRange', 'rotatingWeapon', 'homingMissiles', 'blackhole'
]

const BUILDUP_TYPES: readonly BuildupType[] = ['speed', 'range', 'firepower', 'rearFire']

// The only part of a warm-up that outlives the call. See MATERIAL PINNING above.
const PINNED_MATERIALS = new Set<THREE.Material>()

function addTemporaryRoot(
  scene: THREE.Scene,
  out: TemporaryRoot[],
  root: THREE.Object3D,
  disposeGeometry: boolean
): void {
  // Never visible, never rendered, and (being outside traverseVisible) never
  // counted as a light. Do not drop this: a visible temp object is both a
  // visual glitch and a program-cache invalidation.
  root.visible = false
  scene.add(root)
  out.push({ root, disposeGeometry })
}

function pinMaterials(roots: readonly THREE.Object3D[]): number {
  let added = 0

  for (const root of roots) {
    root.traverse((object) => {
      const material = (object as THREE.Mesh).material
      if (!material) return

      const materials = Array.isArray(material) ? material : [material]
      for (const entry of materials) {
        if (PINNED_MATERIALS.has(entry)) continue
        PINNED_MATERIALS.add(entry)
        added++
      }
    })
  }

  return added
}

function disposeGeometryBuffers(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (mesh.isMesh && mesh.geometry) mesh.geometry.dispose()
  })
}

function createAsteroidVariants(scene: THREE.Scene, out: TemporaryRoot[]): void {
  const ORIGIN_WAVE = 1

  for (const size of ASTEROID_SIZES) {
    const seenShapes = new Set<string>()

    for (let attempt = 0; attempt < MAX_ASTEROID_SAMPLES && seenShapes.size < ASTEROID_GEOMETRY_VARIANTS; attempt++) {
      const asteroid = new Asteroid(size, ORIGIN, ORIGIN_WAVE)
      const geometryType = (asteroid.getMesh() as THREE.Mesh).geometry.type

      if (seenShapes.has(geometryType)) continue
      seenShapes.add(geometryType)

      // Asteroid geometries come from the module-level GEOMETRY_CACHE shared
      // with real rocks; disposing them would force a re-upload on spawn.
      addTemporaryRoot(scene, out, asteroid.getMesh(), false)
    }
  }
}

function createEntityRoots(scene: THREE.Scene, out: TemporaryRoot[]): void {
  createAsteroidVariants(scene, out)

  // Alien saucer (spawned from wave 4 onwards).
  const alien = new AlienShip(ORIGIN, 1)
  addTemporaryRoot(scene, out, alien.getMesh(), false)

  // Every swarm type has its own silhouette/material set. The trajectory
  // pattern is irrelevant to shader compilation, hence one fixed pattern.
  for (const swarmType of SWARM_TYPES) {
    const pattern: FlockPattern = 'wave'
    const flock = new AlienFlock(pattern, swarmType, ORIGIN, 5, 1, 0, 0)
    addTemporaryRoot(scene, out, flock.getMesh(), false)
  }

  // Boss (every fifth wave). First boss wave is 5; HP scaling only changes
  // numbers, not programs. Its shield is a separate root in Game.spawnBoss().
  const boss = new AlienCommandShip(ORIGIN, 5)
  addTemporaryRoot(scene, out, boss.getMesh(), true)
  addTemporaryRoot(scene, out, boss.getShieldMesh(), true)

  // Every power-up type has its own mesh + ring material.
  for (const type of POWER_UP_TYPES) {
    const powerUp = new PowerUp(type, ORIGIN)
    addTemporaryRoot(scene, out, powerUp.getMesh(), false)
    const ring = powerUp.getRing()
    if (ring) addTemporaryRoot(scene, out, ring, false)
  }

  // Pooled projectiles. Their constructors are empty; activate() builds the
  // mesh exactly like ObjectPool.acquire() would on the first shot.
  const bullet = new Bullet()
  bullet.activate(ORIGIN, 0)
  addTemporaryRoot(scene, out, bullet.getMesh(), false) // shared unit-sphere geometry

  const torpedo = new Torpedo()
  torpedo.activate(ORIGIN, new THREE.Vector3(1, 0, 0))
  addTemporaryRoot(scene, out, torpedo.getMesh(), true)

  const bomb = new Bomb()
  bomb.activate(ORIGIN, new THREE.Vector3(1, 0, 0))
  addTemporaryRoot(scene, out, bomb.getMesh(), true)

  const missile = new HomingMissile()
  missile.activate(ORIGIN, 0)
  addTemporaryRoot(scene, out, missile.getMesh(), true)

  const blackHole = new BlackHole()
  blackHole.activate(ORIGIN)
  addTemporaryRoot(scene, out, blackHole.getMesh(), true)

  // Buildups drop from aliens; weapon arms are created when the
  // rotatingWeapon power-up is picked up. Both used to compile on first use.
  for (const type of BUILDUP_TYPES) {
    const buildup = new Buildup(ORIGIN, type)
    addTemporaryRoot(scene, out, buildup.getMesh(), true)
  }

  const weaponArm = new RotatingWeaponArm()
  addTemporaryRoot(scene, out, weaponArm.getMesh(), false) // shared geometry/material
}

/**
 * Build one of every entity type, compile their materials against the real
 * scene's lights, then remove everything temporary.
 *
 * Fire-and-forget from Game's constructor: a rejected/slow warm-up must never
 * affect gameplay, so the caller catches and the cleanup runs in `finally`.
 */
export async function warmupShaders(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera
): Promise<ShaderWarmupResult> {
  const startedAt = performance.now()
  const programsBefore = renderer.info.programs?.length ?? 0
  const temporary: TemporaryRoot[] = []
  let materialCount = 0

  try {
    createEntityRoots(scene, temporary)
    materialCount = pinMaterials(temporary.map((entry) => entry.root))

    // compileAsync uses KHR_parallel_shader_compile when available, so the
    // driver links in parallel instead of blocking every material at once.
    await renderer.compileAsync(scene, camera)

    const compileMs = performance.now() - startedAt
    const programsTotal = renderer.info.programs?.length ?? 0

    return {
      compileMs,
      programsAdded: Math.max(0, programsTotal - programsBefore),
      programsTotal,
      materialCount,
    }
  } finally {
    // Take the temp objects out even if creation or compilation threw. Only
    // fresh per-entity geometries are disposed; shared caches and all materials
    // stay (see the comments at the top of this file).
    for (const entry of temporary) {
      scene.remove(entry.root)
      if (entry.disposeGeometry) disposeGeometryBuffers(entry.root)
    }
  }
}
