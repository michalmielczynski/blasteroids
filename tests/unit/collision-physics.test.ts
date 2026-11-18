// Unit tests for the collision response (Collision.handleElasticCollision) and the
// movement helpers (Physics.updatePosition / applyMomentum / wrapScreen / limitVelocity).
//
// These are pure-maths tests: no DOM, no network, no timers. Real Asteroid and
// PowerUp instances are used (their THREE meshes are plain in-memory objects in
// Node); every random value the constructors pick (velocity, rotation, colour,
// geometry) is overwritten before an assertion, so the tests are deterministic.
//
// The inverted-normal-velocity bug these tests originally pinned down was fixed
// (Collision.ts: closing pairs now receive the impulse, separating pairs are
// skipped), so the assertions below describe textbook behaviour and will fail
// again if the guard is ever flipped back. The remaining `// BUG:` markers are
// behaviours that are still present in the source.

import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { Entity } from '../../src/asteroids/entities/Entity'
import type { EntityType } from '../../src/asteroids/entities/Entity'
import { Asteroid } from '../../src/asteroids/entities/Asteroid'
import { PowerUp } from '../../src/asteroids/entities/PowerUp'
import { Collision } from '../../src/asteroids/systems/Collision'
import { Physics } from '../../src/asteroids/systems/Physics'

const collision = new Collision()
const physics = new Physics()

// Screen used by Game.ts for wrapScreen (bounds.width / bounds.height).
const SCREEN_W = 800
const SCREEN_H = 600
// wrapScreen uses a 1-unit margin: the exit threshold is half-size + 1 and the
// teleport target is the opposite threshold.
const HALF_W = SCREEN_W / 2 + 1 // 401
const HALF_H = SCREEN_H / 2 + 1 // 301

interface AsteroidOptions {
  x: number
  y: number
  radius: number
  vx?: number
  vy?: number
}

/** Real Asteroid with a deterministic radius/velocity/position. */
function asteroid(options: AsteroidOptions): Asteroid {
  const entity = new Asteroid('small', new THREE.Vector3(options.x, options.y, 0), 1, false)
  entity.setPosition(new THREE.Vector3(options.x, options.y, 0))
  entity.setRadius(options.radius)
  entity.setVelocity(new THREE.Vector3(options.vx ?? 0, options.vy ?? 0, 0))
  return entity
}

/**
 * Collision.ts models mass as radius^3 ("mass ∝ volume") and does not expose a
 * getMass(), so tests derive it from the public radius. Only the *relation*
 * between masses matters for the momentum/energy invariants.
 */
function massOf(entity: Entity): number {
  const radius = entity.getRadius()
  return radius * radius * radius
}

function momentumOf(entity: Entity): { x: number; y: number } {
  const velocity = entity.getVelocity()
  const mass = massOf(entity)
  return { x: velocity.x * mass, y: velocity.y * mass }
}

function kineticOf(entity: Entity): number {
  const velocity = entity.getVelocity()
  return 0.5 * massOf(entity) * (velocity.x * velocity.x + velocity.y * velocity.y)
}

function speedOf(entity: Entity): number {
  const velocity = entity.getVelocity()
  return Math.hypot(velocity.x, velocity.y)
}

function distanceBetween(a: Entity, b: Entity): number {
  const posA = a.getPosition()
  const posB = b.getPosition()
  return Math.hypot(posB.x - posA.x, posB.y - posA.y)
}

function closeTo(actual: number, expected: number, what: string, tolerance = 1e-9): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${what}: expected ${expected}, got ${actual}`
  )
}

function assertFiniteEntity(entity: Entity, label: string): void {
  const position = entity.getPosition()
  const velocity = entity.getVelocity()
  for (const [name, value] of [
    ['x', position.x],
    ['y', position.y],
    ['z', position.z],
    ['vx', velocity.x],
    ['vy', velocity.y],
    ['vz', velocity.z],
  ] as const) {
    assert.ok(Number.isFinite(value), `${label}.${name} should be finite, got ${value}`)
  }
}

/**
 * Minimal ship stand-in: the real Ship constructor builds a rotating-weapon
 * system and lights, which is unnecessary here. setPosition() writes through to
 * the mesh, so the fake still needs one.
 */
class FakeShip extends Entity {
  constructor(x: number, y: number, radius = 1) {
    super()
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial())
    this.setPosition(new THREE.Vector3(x, y, 0))
    this.radius = radius
  }

  getType(): EntityType {
    return 'ship'
  }

  update(): void {}
}

test('elastic impulse conserves momentum and energy for equal masses and bounces them apart', () => {
  // Head-on and CLOSING: A moves right into B, which moves left.
  const a = asteroid({ x: -0.5, y: 0, radius: 1, vx: 2, vy: 0 })
  const b = asteroid({ x: 0.5, y: 0, radius: 1, vx: -2, vy: 0 })

  const momentumBefore = momentumOf(a).x + momentumOf(b).x
  const energyBefore = kineticOf(a) + kineticOf(b)
  assert.ok(a.getVelocity().x - b.getVelocity().x > 0, 'the pair starts out closing')

  collision.handleElasticCollision(a, b, 1)

  closeTo(momentumOf(a).x + momentumOf(b).x, momentumBefore, 'total x momentum')
  closeTo(kineticOf(a) + kineticOf(b), energyBefore, 'kinetic energy at restitution 1')
  closeTo(momentumOf(a).y + momentumOf(b).y, 0, 'total y momentum')

  // Equal masses at restitution 1 swap velocities.
  closeTo(a.getVelocity().x, -2, 'left body rebounds')
  closeTo(b.getVelocity().x, 2, 'right body rebounds')
  assert.ok(a.getVelocity().x - b.getVelocity().x < 0, 'the pair separates after the bounce')
})

test('elastic impulse conserves total momentum for unequal masses and deflects the lighter body more', () => {
  // r=2 (mass 8) on the left closing on r=1 (mass 1) on the right; overlap 1 unit.
  const heavy = asteroid({ x: -1, y: 0, radius: 2, vx: 1, vy: 0 })
  const light = asteroid({ x: 1, y: 0, radius: 1, vx: -1, vy: 0 })

  const momentumBefore = momentumOf(heavy).x + momentumOf(light).x // 7
  const heavyVelocityBefore = heavy.getVelocity().x
  const lightVelocityBefore = light.getVelocity().x

  collision.handleElasticCollision(heavy, light, 0.7)

  closeTo(momentumOf(heavy).x + momentumOf(light).x, momentumBefore, 'total x momentum')
  closeTo(momentumBefore, 7, 'momentum before (sanity)')

  const heavyDelta = Math.abs(heavy.getVelocity().x - heavyVelocityBefore)
  const lightDelta = Math.abs(light.getVelocity().x - lightVelocityBefore)
  assert.ok(lightDelta > heavyDelta * 4, `light body should get the bigger kick (${lightDelta} vs ${heavyDelta})`)
  assert.ok(lightDelta > 0, 'the collision must actually change velocities')
  assert.ok(heavy.getVelocity().x - light.getVelocity().x < 0, 'the pair separates after the bounce')
})

test('restitution below 1 dissipates energy instead of creating it', () => {
  const bounce = (restitution: number) => {
    const a = asteroid({ x: -0.5, y: 0, radius: 1, vx: 2, vy: 0 })
    const b = asteroid({ x: 0.5, y: 0, radius: 1, vx: -2, vy: 0 })
    const before = kineticOf(a) + kineticOf(b)
    collision.handleElasticCollision(a, b, restitution)
    return { before, after: kineticOf(a) + kineticOf(b) }
  }

  const elastic = bounce(1)
  closeTo(elastic.before, 4, 'starting kinetic energy')
  closeTo(elastic.after, 4, 'a perfectly elastic bounce conserves energy')

  const damped = bounce(0.7)
  assert.ok(damped.after < damped.before, `restitution 0.7 must lose energy (${damped.after} < ${damped.before})`)
  assert.ok(damped.after > 0, 'it still bounces, it does not stop dead')
})

test('approaching bodies actually bounce apart', () => {
  // Closing head-on: exactly the case where an impulse is wanted.
  const left = asteroid({ x: -0.5, y: 0, radius: 1, vx: 2, vy: 0 })
  const right = asteroid({ x: 0.5, y: 0, radius: 1, vx: -2, vy: 0 })
  const closingSpeedBefore = left.getVelocity().x - right.getVelocity().x
  const distanceBefore = distanceBetween(left, right)
  assert.ok(closingSpeedBefore > 0, 'sanity: they are closing')

  collision.handleElasticCollision(left, right, 1)

  assert.ok(distanceBetween(left, right) > distanceBefore, 'positions are separated')
  assert.ok(
    left.getVelocity().x - right.getVelocity().x < 0,
    'relative velocity reverses: they are separating, so they will not re-collide next frame'
  )
  closeTo(left.getVelocity().x - right.getVelocity().x, -closingSpeedBefore, 'bounce at restitution 1')
  assertFiniteEntity(left, 'left')
  assertFiniteEntity(right, 'right')
})

test('overlapping asteroids are pushed apart, halving the overlap per call', () => {
  // Equal masses, no velocity: the separation step is the only thing moving them.
  const a = asteroid({ x: 0, y: 0, radius: 1 })
  const b = asteroid({ x: 0.5, y: 0, radius: 1 })
  const radiusSum = a.getRadius() + b.getRadius() // 2
  const distanceBefore = distanceBetween(a, b) // 0.5
  const initialOverlap = radiusSum - distanceBefore
  const midpointBefore = (a.getPosition().x + b.getPosition().x) / 2 // 0.25

  const overlaps: number[] = []
  let previousDistance = distanceBefore

  for (let i = 0; i < 4; i++) {
    collision.handleElasticCollision(a, b, 0.7)

    const distance = distanceBetween(a, b)
    assert.ok(distance > previousDistance, `call ${i + 1} must increase the distance`)
    previousDistance = distance

    // Equal masses separate symmetrically around the original midpoint.
    closeTo(
      (a.getPosition().x + b.getPosition().x) / 2,
      midpointBefore,
      `midpoint after call ${i + 1}`
    )
    overlaps.push(radiusSum - distance)
  }

  assert.ok(overlaps.every((overlap) => overlap > 0), 'the pair is still (slightly) overlapping')
  // Each call removes exactly half of the remaining overlap, so the pair
  // approaches contact asymptotically instead of snapping apart in one step.
  for (let i = 1; i < overlaps.length; i++) {
    closeTo(overlaps[i] / overlaps[i - 1], 0.5, `overlap ratio after call ${i + 1}`)
  }
  closeTo(overlaps[0], initialOverlap / 2, 'overlap removed by the first call')
  assert.ok(overlaps[3] < initialOverlap * 0.1, 'after 4 calls the overlap is under 10%')
  assertFiniteEntity(a, 'a')
  assertFiniteEntity(b, 'b')
})

test('a power-up collision separates the pair but never transfers momentum to the ship', () => {
  // Game.ts:2716-2722 collects the power-up with a plain checkCollision + no
  // physics; the elastic path (Game.ts:2734) is powerUp <-> asteroid. Either
  // way the power-up branch in Collision.ts:94 must keep the ship's velocity.
  const ship = new FakeShip(0, 0, 1)
  ship.setVelocity(new THREE.Vector3(3, 0, 0))
  const powerUp = new PowerUp('rapid', new THREE.Vector3(0.5, 0, 0))
  const powerUpVelocityBefore = powerUp.getVelocity()
  const distanceBefore = distanceBetween(ship, powerUp)

  collision.handleElasticCollision(ship, powerUp, 0.7)

  const shipVelocity = ship.getVelocity()
  const powerUpVelocity = powerUp.getVelocity()
  assert.equal(shipVelocity.x, 3, 'ship keeps its velocity (no momentum transfer)')
  assert.equal(shipVelocity.y, 0)
  closeTo(powerUpVelocity.x, powerUpVelocityBefore.x, 'power-up velocity x unchanged')
  closeTo(powerUpVelocity.y, powerUpVelocityBefore.y, 'power-up velocity y unchanged')
  assert.equal(powerUp.getType(), 'powerUp')

  // They are still separated, mass-weighted: the ship (r=1) is far heavier than
  // the power-up (r=0.4), so the ship moves only slightly.
  const distanceAfter = distanceBetween(ship, powerUp)
  assert.ok(distanceAfter > distanceBefore, 'the pair was separated')
  const shipShift = Math.abs(ship.getPosition().x)
  const powerUpShift = Math.abs(powerUp.getPosition().x - 0.5)
  assert.ok(shipShift > 0 && shipShift < 0.05, `ship barely moves (${shipShift})`)
  assert.ok(powerUpShift > shipShift * 10, `power-up takes most of the separation (${powerUpShift})`)
  assertFiniteEntity(ship, 'ship')
  assertFiniteEntity(powerUp, 'powerUp')
})

test('wrapScreen moves an entity across the horizontal edges only after it fully exits', () => {
  const wrap = (x: number, vx = 0) => {
    const entity = asteroid({ x, y: 0, radius: 1, vx })
    physics.wrapScreen(entity, SCREEN_W, SCREEN_H)
    return entity
  }

  // Still (just) inside the playfield: untouched.
  const inside = wrap(HALF_W - 0.1)
  closeTo(inside.getPosition().x, HALF_W - 0.1, 'entity inside the right edge')

  // Exactly at the margin threshold: the comparison is strict (">"), so no wrap.
  const exactly = wrap(HALF_W)
  closeTo(exactly.getPosition().x, HALF_W, 'entity exactly on the threshold')

  // Fully clear of the edge: teleported to the mirrored threshold on the far
  // side (the margin is added again, so it re-enters from just off-screen).
  const right = wrap(HALF_W + 0.5, 5)
  closeTo(right.getPosition().x, -HALF_W, 'x teleport right -> left')
  closeTo(right.getVelocity().x, 5, 'velocity preserved by wrapScreen')

  const left = wrap(-HALF_W - 0.5, -5)
  closeTo(left.getPosition().x, HALF_W, 'x teleport left -> right')
  closeTo(left.getVelocity().x, -5, 'velocity preserved when wrapping left')
})

test('wrapScreen moves an entity across the top and bottom edges', () => {
  const screenTop = HALF_H
  const top = asteroid({ x: 0, y: screenTop + 0.5, radius: 1, vy: 4 })
  physics.wrapScreen(top, SCREEN_W, SCREEN_H)
  closeTo(top.getPosition().y, -HALF_H, 'y teleport top -> bottom')
  closeTo(top.getVelocity().y, 4, 'velocity preserved by the vertical wrap')

  const bottom = asteroid({ x: 0, y: -HALF_H - 0.5, radius: 1, vy: -4 })
  physics.wrapScreen(bottom, SCREEN_W, SCREEN_H)
  closeTo(bottom.getPosition().y, HALF_H, 'y teleport bottom -> top')

  // Inside the vertical margin: untouched.
  const inside = asteroid({ x: 0, y: HALF_H - 0.1, radius: 1 })
  physics.wrapScreen(inside, SCREEN_W, SCREEN_H)
  closeTo(inside.getPosition().y, HALF_H - 0.1, 'entity inside the top edge')
})

test('wrapScreen leaves entities at the centre untouched and never produces NaN', () => {
  const centre = asteroid({ x: 0, y: 0, radius: 1, vx: 0, vy: 0 })
  physics.wrapScreen(centre, SCREEN_W, SCREEN_H)
  closeTo(centre.getPosition().x, 0, 'centre x')
  closeTo(centre.getPosition().y, 0, 'centre y')

  const midField = asteroid({ x: 120, y: -80, radius: 1, vx: 1, vy: -1 })
  physics.wrapScreen(midField, SCREEN_W, SCREEN_H)
  closeTo(midField.getPosition().x, 120, 'mid-field x')
  closeTo(midField.getPosition().y, -80, 'mid-field y')

  // A wild coordinate wraps to a finite position (one wrap per axis per call).
  const wild = asteroid({ x: 1e9, y: -1e9, radius: 1 })
  physics.wrapScreen(wild, SCREEN_W, SCREEN_H)
  closeTo(wild.getPosition().x, -HALF_W, 'huge x wraps to the left margin')
  closeTo(wild.getPosition().y, HALF_H, 'huge negative y wraps to the top margin')
  assertFiniteEntity(wild, 'wild')
})

test('updatePosition integrates velocity and limitVelocity is what enforces the speed cap', () => {
  const entity = asteroid({ x: 0, y: 0, radius: 1, vx: 100, vy: 0 })

  // updatePosition only integrates position += velocity * dt; it does not clamp.
  physics.updatePosition(entity, 0.5)
  closeTo(entity.getPosition().x, 50, 'x after updatePosition')
  closeTo(entity.getPosition().y, 0, 'y after updatePosition')
  closeTo(speedOf(entity), 100, 'updatePosition does not change the velocity')

  // limitVelocity clamps only when the speed is above the cap, preserving direction.
  physics.limitVelocity(entity, 8)
  closeTo(speedOf(entity), 8, 'speed after limitVelocity')
  closeTo(entity.getVelocity().x, 8, 'limited velocity keeps the x direction')
  closeTo(entity.getPosition().x, 50, 'limitVelocity must not move the entity')

  // Diagonal cap scales both components: (3,4) at cap 2.5 -> (1.5,2).
  const diagonal = asteroid({ x: 0, y: 0, radius: 1, vx: 3, vy: 4 })
  physics.limitVelocity(diagonal, 2.5)
  closeTo(diagonal.getVelocity().x, 1.5, 'diagonal x scaled')
  closeTo(diagonal.getVelocity().y, 2, 'diagonal y scaled')
  closeTo(speedOf(diagonal), 2.5, 'diagonal speed capped')

  // Under the cap (exactly at it included): untouched.
  const underCap = asteroid({ x: 0, y: 0, radius: 1, vx: 3, vy: 4 })
  physics.limitVelocity(underCap, 5)
  closeTo(underCap.getVelocity().x, 3, 'under-cap x unchanged')
  closeTo(underCap.getVelocity().y, 4, 'under-cap y unchanged')
})

test('identical positions produce no NaN and leave the bodies untouched', () => {
  const a = asteroid({ x: 0, y: 0, radius: 1, vx: 2, vy: 0 })
  const b = asteroid({ x: 0, y: 0, radius: 1, vx: -2, vy: 0 })

  collision.handleElasticCollision(a, b, 1)

  // distance === 0 hits the guard at Collision.ts:61 before any division.
  closeTo(a.getVelocity().x, 2, 'a velocity untouched')
  closeTo(b.getVelocity().x, -2, 'b velocity untouched')
  closeTo(a.getPosition().x, 0, 'a position untouched')
  closeTo(b.getPosition().x, 0, 'b position untouched')
  assertFiniteEntity(a, 'a')
  assertFiniteEntity(b, 'b')

  // BUG (low): that same early return skips the separation step, so two bodies
  // spawned at exactly the same position stay overlapped forever (Collision.ts:61).
  closeTo(distanceBetween(a, b), 0, 'co-located bodies are never separated')
})

test('zero radius (zero mass) turns the impulse into NaN velocities (BUG)', () => {
  // BUG (low): radii are never zero in the shipped game (Asteroid >= 1.04,
  // PowerUp 0.4), but a zero radius makes massA === 0, so 1/massA is Infinity,
  // the impulse scalar collapses to zero and `impulse / massA` becomes 0/0 = NaN
  // (Collision.ts:113-143). The affected body's velocity is permanently NaN.
  // Closing pair so the impulse path actually runs (the guard now skips only
  // pairs that are already separating).
  const massless = asteroid({ x: -1, y: 0, radius: 0, vx: 2, vy: 0 })
  const partner = asteroid({ x: 1, y: 0, radius: 1, vx: -2, vy: 0 })

  collision.handleElasticCollision(massless, partner, 1)

  const masslessVelocity = massless.getVelocity()
  // 0 / 0 poisons both components: x via the normal impulse, y via the tangent
  // (friction) term, which is 0/0 as well even though the collision is 1-D.
  assert.ok(Number.isNaN(masslessVelocity.x), 'BUG: zero mass yields NaN velocity x')
  assert.ok(Number.isNaN(masslessVelocity.y), 'BUG: zero mass yields NaN velocity y')
  // The finite-mass partner keeps a usable velocity.
  assert.equal(partner.getVelocity().x, -2, 'partner velocity stays finite')
  assert.ok(Number.isFinite(partner.getVelocity().x), 'partner is not poisoned')
})
