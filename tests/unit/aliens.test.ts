// Unit tests for the AlienFlock swarm ships: tuning table, mesh construction,
// the per-type geometry cache, Galaga-style formation maths and firing.
//
// These run in plain Node (no DOM, no WebGL): three.js objects are created but
// never rendered, which is all the entity code needs.
import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { AlienFlock, type FlockPattern, type SwarmType } from '../../src/asteroids/entities/AlienFlock'
import { Bullet } from '../../src/asteroids/entities/Bullet'
import { ObjectPool } from '../../src/asteroids/systems/ObjectPool'

// Every documented swarm type (the SwarmType union) in the order of the table.
const SWARM_TYPES: readonly SwarmType[] = ['scout', 'fighter', 'assault', 'elite', 'interceptor']

// Every formation pattern the game spawns (see Game.ts / EntityManager.ts).
const PATTERNS: readonly FlockPattern[] = [
  'spiral',
  'spiral-tight',
  'spiral-wide',
  'wave',
  'pincer',
  'circle-strafe',
  'dive-aggressive',
  'kamikaze'
]

const SPAWN = new THREE.Vector3(20, 30, 0)
const TARGET = new THREE.Vector3(0, 0, 0)

// ---------------------------------------------------------------------------
// Determinism helpers. AlienFlock.randomises its fire timer, torpedo timer and
// colour/size wave phases on spawn, so the constructor is seeded through a
// local LCG instead of the real Math.random for stable snapshots.
// ---------------------------------------------------------------------------
function makeRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

let realRandom: () => number = Math.random

beforeEach(() => {
  realRandom = Math.random
  Math.random = makeRng(0xc0ffee)
})

afterEach(() => {
  Math.random = realRandom
})

// ---------------------------------------------------------------------------
// Local helpers
// ---------------------------------------------------------------------------

/**
 * `SWARM_CONFIGS` is module-private, but the resolved config object is stored
 * on the instance (`this.config`). Reach through `as any` deliberately: the
 * tuning table is exactly what these tests must pin down.
 */
function configOf(flock: AlienFlock): {
  color: number
  emissiveColor: number
  size: number
  speed: number
  maxAge: number
  canFire: boolean
  fireRate: number
  bulletSpeed: number
  bulletColor: number
} {
  return (flock as any).config
}

function meshOf(flock: AlienFlock): THREE.Group {
  const mesh = flock.getMesh()
  assert.ok(mesh instanceof THREE.Group, 'AlienFlock must expose a THREE.Group mesh')
  return mesh
}

function makeFlock(
  swarmType: SwarmType,
  options: {
    pattern?: FlockPattern
    wave?: number
    formationSize?: number
    formationIndex?: number
    spawn?: THREE.Vector3
  } = {}
): AlienFlock {
  const {
    pattern = 'spiral',
    wave = 5,
    formationSize = 5,
    formationIndex = 0,
    spawn = SPAWN
  } = options
  return new AlienFlock(pattern, swarmType, spawn.clone(), formationSize, wave, formationIndex, 1)
}

/** Charges the gun for a while (update() only ticks fireTimer for firing types). */
function charge(flock: AlienFlock, seconds = 2): void {
  const step = 0.2
  for (let elapsed = 0; elapsed < seconds; elapsed += step) {
    flock.update(step, TARGET, 0, 5)
  }
}

function isFiniteVector(v: THREE.Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)
}

// ---------------------------------------------------------------------------

test('every documented swarm type has a finite, positive tuning entry', () => {
  const colors = new Set<number>()

  for (const type of SWARM_TYPES) {
    const flock = makeFlock(type)
    const cfg = configOf(flock)

    assert.ok(cfg, `${type}: missing config`)
    for (const key of ['speed', 'maxAge', 'size', 'color', 'emissiveColor', 'fireRate', 'bulletSpeed'] as const) {
      assert.equal(typeof cfg[key], 'number', `${type}.${key} must be numeric`)
      assert.ok(Number.isFinite(cfg[key]), `${type}.${key} must be finite, got ${cfg[key]}`)
    }

    assert.ok(cfg.speed > 0, `${type}: speed must be positive`)
    assert.ok(cfg.maxAge > 0, `${type}: maxAge must be positive`)
    assert.ok(cfg.size > 0, `${type}: size must be positive`)

    // Colors are packed 24-bit RGB literals, not floats or undefined.
    for (const key of ['color', 'emissiveColor', 'bulletColor'] as const) {
      assert.ok(Number.isInteger(cfg[key]), `${type}.${key} must be an integer color`)
      assert.ok(cfg[key] >= 0 && cfg[key] <= 0xffffff, `${type}.${key} out of RGB range: ${cfg[key]}`)
    }

    // Firing flags must agree with each other (scouts/interceptors are unarmed).
    assert.equal(typeof cfg.canFire, 'boolean', `${type}.canFire must be boolean`)
    if (cfg.canFire) {
      assert.ok(cfg.fireRate > 0, `${type}: a firing ship needs a positive fireRate`)
      assert.ok(cfg.bulletSpeed > 0, `${type}: a firing ship needs a positive bulletSpeed`)
    } else {
      assert.equal(cfg.fireRate, 0, `${type}: a non-firing ship must have fireRate 0`)
      assert.equal(cfg.bulletSpeed, 0, `${type}: a non-firing ship must have bulletSpeed 0`)
    }

    colors.add(cfg.color)
  }

  // Players identify swarms by colour; a duplicated body colour would make two
  // behaviourally different ships look identical.
  assert.equal(colors.size, SWARM_TYPES.length, 'each swarm type should be visually distinct')
})

test('the config table is shared per type and drives radius and lifetime', () => {
  for (const type of SWARM_TYPES) {
    const a = makeFlock(type)
    const b = makeFlock(type)

    // One shared immutable table: no per-spawn config object literal.
    assert.equal(configOf(a), configOf(b), `${type}: config objects must be shared, not re-created per ship`)

    const cfg = configOf(a)
    // Collision radius is derived from the type's size (0.6 * size) ...
    assert.ok(Math.abs(a.getRadius() - 0.6 * cfg.size) < 1e-12, `${type}: radius should be 0.6 * size`)
    // ... and maxAge is copied from the table.
    assert.equal((a as any).maxAge, cfg.maxAge, `${type}: ship maxAge must come from the config`)
  }

  assert.notEqual(configOf(makeFlock('scout')), configOf(makeFlock('fighter')), 'different types need different configs')
})

test('constructing a flock yields a finite mesh group with geometry children', () => {
  for (const type of SWARM_TYPES) {
    const flock = makeFlock(type, { formationSize: 8, formationIndex: 3, wave: 6 })
    const group = meshOf(flock)

    assert.ok(group.children.length >= 4, `${type}: expected a multi-part ship silhouette`)
    for (const child of group.children) {
      assert.ok(child instanceof THREE.Mesh, `${type}: every child must be a Mesh`)
      const geometry = (child as THREE.Mesh).geometry
      assert.ok(geometry instanceof THREE.BufferGeometry, `${type}: child has no BufferGeometry`)
      assert.ok(geometry.attributes.position, `${type}: geometry has no position attribute`)
      // A NaN vertex would silently break the bounding sphere / culling.
      geometry.computeBoundingSphere()
      const sphere = geometry.boundingSphere!
      assert.ok(sphere !== null && Number.isFinite(sphere.radius), `${type}: non-finite bounding sphere`)
    }

    // Spawn transform: entity position and mesh position agree, no NaN anywhere.
    const position = flock.getPosition()
    assert.ok(isFiniteVector(position), `${type}: spawn position must be finite`)
    assert.ok(position.equals(SPAWN), `${type}: ship should spawn at the requested position`)
    assert.ok(isFiniteVector(group.position), `${type}: mesh position must be finite`)
    assert.ok(group.position.equals(position), `${type}: mesh must mirror the entity position`)
    assert.ok(Number.isFinite(group.rotation.z), `${type}: mesh rotation must be finite`)
    assert.deepEqual(
      [group.scale.x, group.scale.y, group.scale.z],
      [1, 1, 1],
      `${type}: ships spawn at scale 1`
    )
    assert.equal(group.frustumCulled, false, `${type}: ships are never frustum-culled`)

    const radius = flock.getRadius()
    assert.ok(Number.isFinite(radius) && radius > 0, `${type}: collision radius must be positive`)
  }
})

test('getSwarmType() and getType() report the constructor argument', () => {
  for (const type of SWARM_TYPES) {
    const flock = makeFlock(type)
    assert.equal(flock.getSwarmType(), type)
    assert.equal(flock.getType(), 'flock')
    assert.equal(flock.getPattern(), 'spiral')
    assert.equal(flock.getSwarmId(), 1)
  }
})

test('ships of the same type share BufferGeometry but own their emissive body material', () => {
  for (const type of SWARM_TYPES) {
    const a = meshOf(makeFlock(type))
    const b = meshOf(makeFlock(type))

    assert.equal(a.children.length, b.children.length, `${type}: same silhouette per type`)

    // Spawn-cost optimisation: the geometry cache means every ship of a type
    // reuses the SAME BufferGeometry instances (no per-spawn tessellation).
    for (let i = 0; i < a.children.length; i++) {
      const ga = (a.children[i] as THREE.Mesh).geometry
      const gb = (b.children[i] as THREE.Mesh).geometry
      assert.equal(ga, gb, `${type}: child ${i} geometry must be shared between ships of the same type`)
    }

    // The body material must stay per ship because emissiveIntensity is animated
    // per ship in update(); sharing it would make whole swarms pulse in lockstep.
    const bodyA = (a.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial
    const bodyB = (b.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial
    assert.equal(bodyA.type, 'MeshStandardMaterial')
    assert.equal(bodyB.type, 'MeshStandardMaterial')
    assert.notEqual(bodyA, bodyB, `${type}: body material must not be shared`)
    assert.notEqual(bodyA.emissiveIntensity, 2, 'sanity: fresh body material is not pre-mutated')
    bodyA.emissiveIntensity = 2
    assert.notEqual(bodyB.emissiveIntensity, 2, `${type}: mutating one ship's glow must not affect another`)

    // Accent core + glow ring are never mutated after creation, so they are
    // intentionally shared (part of the same spawn-cost optimisation).
    const accentA = a.children[a.children.length - 2] as THREE.Mesh
    const accentB = b.children[b.children.length - 2] as THREE.Mesh
    const glowA = a.children[a.children.length - 1] as THREE.Mesh
    const glowB = b.children[b.children.length - 1] as THREE.Mesh
    assert.equal(accentA.material, accentB.material, `${type}: accent material should be shared`)
    assert.equal(glowA.material, glowB.material, `${type}: glow material should be shared`)
  }
})

test('different swarm types do not share body geometry', () => {
  const firstGeometries = SWARM_TYPES.map((type) => {
    const group = meshOf(makeFlock(type))
    return (group.children[0] as THREE.Mesh).geometry
  })

  // The cache is keyed by SwarmType: a scout cone is not a fighter sphere.
  assert.equal(new Set(firstGeometries).size, SWARM_TYPES.length, 'geometry cache must be keyed by swarm type')

  for (let i = 0; i < SWARM_TYPES.length; i++) {
    for (let j = i + 1; j < SWARM_TYPES.length; j++) {
      assert.notEqual(firstGeometries[i], firstGeometries[j])
    }
  }
})

test('formation positions for N ships are finite, distinct and inside a sane radius', () => {
  const checkFormation = (pattern: FlockPattern, size: number) => {
    const ships: AlienFlock[] = []
    for (let i = 0; i < size; i++) {
      ships.push(makeFlock('fighter', { pattern, formationSize: size, formationIndex: i, wave: 4 }))
    }
    // One 60 Hz frame is enough to leave the shared spawn point and take up
    // each ship's slot in the trajectory.
    for (const ship of ships) ship.update(1 / 60, TARGET, 0, size)

    const positions = ships.map((ship) => ship.getPosition())
    for (const position of positions) {
      assert.ok(isFiniteVector(position), `${pattern}/${size}: non-finite formation position`)
      // Formation offsets are small compared with the arena; anything near the
      // screen scale (hundreds of units) means the trajectory maths exploded.
      assert.ok(
        position.distanceTo(SPAWN) < 12,
        `${pattern}/${size}: ship drifted ${position.distanceTo(SPAWN).toFixed(2)} from the formation centre`
      )
    }

    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        assert.ok(
          positions[i].distanceTo(positions[j]) > 0.01,
          `${pattern}/${size}: ships ${i} and ${j} overlap at the same slot`
        )
      }
    }
  }

  for (const pattern of PATTERNS) checkFormation(pattern, 7)
  // Larger formations switch to the long-garland / flowing-chain trajectories.
  checkFormation('spiral', 20)
  checkFormation('wave', 20)
})

test('formation is driven by spawn-time values, ignoring per-frame formation args', () => {
  // Ships keep their slot even when the caller's formationIndex/totalInFormation
  // change (e.g. after other ships in the swarm die) and despite the target.
  const a = makeFlock('fighter', { pattern: 'pincer', formationSize: 6, formationIndex: 2 })
  const b = makeFlock('fighter', { pattern: 'pincer', formationSize: 6, formationIndex: 2 })
  const c = makeFlock('fighter', { pattern: 'pincer', formationSize: 6, formationIndex: 2 })

  a.update(1 / 60, TARGET, 0, 6)
  b.update(1 / 60, TARGET, 999, 999)
  c.update(1 / 60, new THREE.Vector3(500, -500, 0), 0, 6)

  assert.ok(a.getPosition().equals(b.getPosition()), 'formation must not depend on per-frame indices')
  assert.ok(a.getPosition().equals(c.getPosition()), 'formation must not depend on the target position')
})

test('60 frames of update keep position, velocity and scale finite while moving', () => {
  const flock = makeFlock('elite', { pattern: 'spiral-tight', formationSize: 8, formationIndex: 3, wave: 7 })
  const group = meshOf(flock)
  const start = flock.getPosition()

  const badFrames: number[] = []
  for (let frame = 0; frame < 60; frame++) {
    flock.update(1 / 60, TARGET, 0, 8)
    const position = flock.getPosition()
    const velocity = flock.getVelocity()
    const scale = group.scale
    if (
      !isFiniteVector(position) ||
      !isFiniteVector(velocity) ||
      ![scale.x, scale.y, scale.z, group.rotation.x, group.rotation.y, group.rotation.z].every(Number.isFinite)
    ) {
      badFrames.push(frame)
    }
  }

  assert.deepEqual(badFrames, [], 'update() produced NaN/Infinity on these frames')
  assert.ok(flock.getAge() > 0.99 && flock.getAge() < 1.01, 'age must accumulate one second of sim time')
  assert.ok(flock.getPosition().distanceTo(start) > 0.5, 'the ship must actually move')

  const velocity = flock.getVelocity()
  const speed = velocity.length()
  assert.ok(Number.isFinite(speed) && speed > 0, 'velocity must be a real, non-zero speed')

  const scale = group.scale
  assert.ok(scale.x > 0.5 && scale.x < 1.5, `size wave produced an insane scale: ${scale.x}`)
  assert.equal(scale.x, scale.y)
  assert.equal(scale.y, scale.z)
  assert.ok(group.position.equals(flock.getPosition()), 'mesh must follow the entity position')

  const material = (group.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial
  assert.ok(Number.isFinite(material.emissiveIntensity), 'animated emissiveIntensity must stay finite')
})

test('shoot() at wave >= 3 returns an aimed bullet with the type bullet speed', () => {
  const scene = new THREE.Scene()
  const pool = new ObjectPool(() => new Bullet(), 4, scene)

  for (const type of ['fighter', 'assault', 'elite'] as SwarmType[]) {
    const flock = makeFlock(type, { wave: 3 })
    flock.setBulletPool(pool)
    charge(flock, 2)

    const bullet = flock.shoot(TARGET)
    assert.ok(bullet instanceof Bullet, `${type}: a charged ship on wave 3 must fire`)

    const velocity = bullet.getVelocity()
    const speed = velocity.length()
    assert.ok(Number.isFinite(speed) && speed > 0, `${type}: bullet speed must be finite and positive`)
    assert.ok(
      Math.abs(speed - configOf(flock).bulletSpeed) < 1e-9,
      `${type}: bullet speed ${speed} should be the configured ${configOf(flock).bulletSpeed}`
    )

    // Bullets must fly straight at the player: velocity direction == aim direction.
    const aim = TARGET.clone().sub(flock.getPosition()).normalize()
    assert.ok(velocity.clone().normalize().dot(aim) > 0.999999, `${type}: bullet is not aimed at the target`)
    assert.ok(bullet.getPosition().distanceTo(flock.getPosition()) < 1e-9, `${type}: bullet must spawn at the ship`)
    assert.equal(bullet.getMesh().visible, true, `${type}: a freshly acquired bullet must be visible`)

    const material = (bullet.getMesh() as THREE.Mesh).material as THREE.MeshPhongMaterial
    assert.equal(material.color.getHex(), configOf(flock).bulletColor, `${type}: bullet must use the swarm bullet color`)

    pool.release(bullet)
  }
})

test('shoot() stays silent below wave 3, for unarmed types, before cooldown and without a pool', () => {
  const scene = new THREE.Scene()
  const pool = new ObjectPool(() => new Bullet(), 3, scene)
  const prewarmed = pool.size()

  // Below wave 3: an otherwise-ready fighter must not fire.
  const early = makeFlock('fighter', { wave: 2 })
  early.setBulletPool(pool)
  ;(early as any).fireTimer = 99 // ready, so only the wave gate can stop it
  assert.equal(early.shoot(TARGET), null, 'wave 2 ships must not shoot')

  // Unarmed swarm types never fire, whatever the wave or timer.
  for (const type of ['scout', 'interceptor'] as SwarmType[]) {
    const unarmed = makeFlock(type, { wave: 10 })
    unarmed.setBulletPool(pool)
    ;(unarmed as any).fireTimer = 99
    assert.equal(unarmed.shoot(TARGET), null, `${type} is unarmed and must not shoot`)
  }

  // Freshly spawned fighter on a valid wave: cooldown not yet elapsed.
  const cold = makeFlock('fighter', { wave: 3 })
  cold.setBulletPool(pool)
  ;(cold as any).fireTimer = 0
  assert.equal(cold.shoot(TARGET), null, 'a ship must wait out its fire cooldown')

  // No bullet pool configured: shoot() has nothing to hand out.
  const poolless = makeFlock('fighter', { wave: 3 })
  ;(poolless as any).fireTimer = 99
  assert.equal(poolless.shoot(TARGET), null, 'without a bullet pool there is no bullet to return')
  // BUG (low): shoot() resets fireTimer before checking bulletPool, so a shot
  // attempted with no pool is silently swallowed (timer 99 -> 0). Current
  // behaviour pinned here, flip the assertion when the check order is fixed.
  assert.equal((poolless as any).fireTimer, 0)

  // None of the rejected shots may leak a pooled bullet.
  assert.equal(pool.size(), prewarmed, 'rejected shots must not consume bullets from the pool')
})

// BUG (medium): config.speed (and the per-pattern multipliers in the
// constructor) only feed `velocity`, which AlienFlock.update() never integrates
// — position comes straight from the Bezier path (pathProgress += pathSpeed *
// dt) and pathSpeed is chosen per pattern, not per swarm type. So the table's
// "elite is EXTREMELY fast / assault is MUCH faster" tiers never materialise:
// every type traverses the same pattern at the same rate. This test pins the
// current behaviour so it can be flipped once speed drives pathProgress.
test('swarm type speed is inert: scouts and elites travel at the same rate', () => {
  const scout = makeFlock('scout', { pattern: 'spiral', formationSize: 5, formationIndex: 0 })
  const elite = makeFlock('elite', { pattern: 'spiral', formationSize: 5, formationIndex: 0 })

  assert.ok(configOf(elite).speed > configOf(scout).speed, 'the tuning table says elite is faster')

  for (let frame = 0; frame < 60; frame++) {
    scout.update(1 / 60, TARGET, 0, 5)
    elite.update(1 / 60, TARGET, 0, 5)
  }

  // Velocity carries the type speed (15 vs 8) but position ignores it.
  assert.ok(Math.abs(scout.getVelocity().length() - configOf(scout).speed) < 1e-9)
  assert.ok(Math.abs(elite.getVelocity().length() - configOf(elite).speed) < 1e-9)
  assert.ok(scout.getPosition().distanceTo(SPAWN) > 1, 'both ships must have travelled')
  assert.deepEqual(
    elite.getPosition().toArray(),
    scout.getPosition().toArray(),
    'current behaviour: identical trajectory regardless of the type speed tier'
  )
})
