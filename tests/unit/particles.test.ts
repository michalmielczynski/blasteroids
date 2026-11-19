// Unit tests for src/asteroids/systems/ParticleSystem.ts
//
// The pool is a single pre-allocated THREE.Points object with buffer-backed
// attributes; per-particle state lives in parallel Float32Arrays. Everything
// here is renderer-free: no WebGL, no DOM (the constructor guards `window`),
// so the whole file runs in a few milliseconds.
//
// Regression focus: createExplosion(position, color, particleCount) used to be
// called with the colour and count swapped (bomb: 0xff6600 parsed as a particle
// count, 50 as the colour), which asked for ~16.7M particles per bomb. The
// pool silently caps at MAX_PARTICLES, but the call contract still matters:
// a plausible in-game call must produce a handful of particles in the colour
// the caller asked for, not a 16-million-iteration spawn storm.
import { describe, it, after } from 'node:test'
import * as assert from 'node:assert/strict'
import * as THREE from 'three'
import { ParticleSystem, explosionBurstSize, EXPLOSION_MAX_LIFETIME } from '../../src/asteroids/systems/ParticleSystem'

// Capacity of the pool (MAX_PARTICLES in ParticleSystem.ts:26). The exact value
// is a performance contract: one draw call, one fixed set of buffers.
const POOL_CAPACITY = 400
// Float32 attribute values, so an exact float compare would be brittle.
const EPS = 1e-5

interface Rig {
  system: ParticleSystem
  scene: THREE.Scene
}

const rigs: Rig[] = []

function makeRig(): Rig {
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-10, 10, 5, -5, 0.1, 100)
  const rig = { system: new ParticleSystem(scene, camera), scene }
  rigs.push(rig)
  return rig
}

after(() => {
  // dispose() detaches the Points object and frees geometry/material.
  while (rigs.length > 0) rigs.pop()!.system.dispose()
})

/** The single renderable the system owns. */
function onlyPoints(scene: THREE.Scene): THREE.Points {
  const points = scene.children.filter((child) => (child as THREE.Points).isPoints)
  assert.equal(points.length, 1, 'the system must own exactly one THREE.Points')
  return points[0] as THREE.Points
}

function drawRangeCount(points: THREE.Points): number {
  return points.geometry.drawRange.count
}

function colorAt(points: THREE.Points, index: number): [number, number, number] {
  const attr = points.geometry.getAttribute('aColor') as THREE.BufferAttribute
  return [attr.getX(index), attr.getY(index), attr.getZ(index)]
}

function expectColor(points: THREE.Points, index: number, hex: number): void {
  const expected: [number, number, number] = [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255]
  const actual = colorAt(points, index)
  for (let c = 0; c < 3; c++) {
    assert.ok(
      Math.abs(actual[c]! - expected[c]!) < EPS,
      `particle ${index} channel ${c}: got ${actual[c]}, expected ${expected[c]} for 0x${hex.toString(16)}`
    )
  }
}

function yAt(points: THREE.Points, index: number): number {
  return (points.geometry.getAttribute('position') as THREE.BufferAttribute).getY(index)
}

/** Tiny deterministic LCG so the "physics" test never depends on Math.random. */
function lcg(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

describe('ParticleSystem', () => {
  it('createExplosion(position, color, count) spawns count debris + burst dressing, all in that colour', () => {
    const { system, scene } = makeRig()
    const position = new THREE.Vector3(1.5, -2.25, 0.5)

    // The exact shape of the historical bomb call: colour second, count third.
    system.createExplosion(position, 0xff6600, 50)

    // count is the debris request; the burst adds a shockwave ring, a core
    // flash and embers on top (see explosionBurstSize).
    const count = system.getParticleCount()
    assert.equal(count, explosionBurstSize(50), 'debris plus the fixed burst dressing')
    // Guard against the regression where 0xff6600 (16,711,680) was read as the count.
    assert.ok(count < 200, `plausible explosion must stay tiny, got ${count}`)
    assert.notEqual(count, 0xff6600)

    const points = onlyPoints(scene)
    // Spawn writes the colour into the attribute immediately; fadeOut only
    // dims it inside update(), so read before advancing a frame.
    for (let i = 0; i < count; i++) expectColor(points, i, 0xff6600)
  })

  it('defaults to 12 debris in the default orange when only a position is given', () => {
    const { system, scene } = makeRig()
    system.createExplosion(new THREE.Vector3(0, 0, 0))

    const count = system.getParticleCount()
    assert.equal(count, explosionBurstSize(12))
    const points = onlyPoints(scene)
    for (let i = 0; i < count; i++) expectColor(points, i, 0xff5500)
  })

  it('clamps an oversized explosion request to the pool capacity', () => {
    const { system, scene } = makeRig()
    system.createExplosion(new THREE.Vector3(0, 0, 0), 0xff0000, 100_000)

    assert.equal(system.getParticleCount(), POOL_CAPACITY)

    // The clamp is also what the renderer is told to draw.
    system.update(1 / 60)
    const points = onlyPoints(scene)
    assert.equal(drawRangeCount(points), POOL_CAPACITY)
    assert.equal(points.visible, true)
  })

  it('repeated explosions saturate the pool but never exceed capacity', () => {
    const { system, scene } = makeRig()
    for (let i = 0; i < 5; i++) {
      system.createExplosion(new THREE.Vector3(i, 0, 0), 0x00ff00, 200)
      assert.ok(system.getParticleCount() <= POOL_CAPACITY, 'count exceeded capacity mid-burst')
    }
    assert.equal(system.getParticleCount(), POOL_CAPACITY)

    system.update(1 / 60)
    assert.equal(drawRangeCount(onlyPoints(scene)), POOL_CAPACITY)
  })

  it('owns exactly one THREE.Points through spawn, update and clear churn', () => {
    const { system, scene } = makeRig()
    const points = onlyPoints(scene)
    assert.equal(points.geometry.getAttribute('position')?.count, POOL_CAPACITY)

    for (let i = 0; i < 3; i++) system.createExplosion(new THREE.Vector3(), 0x00ffff, 120)
    system.update(0.4) // kills some particles (shortest lifetimes)
    system.clear()

    assert.equal(scene.children.length, 1, 'no per-particle objects may be added to the scene')
    assert.equal(onlyPoints(scene), points, 'the same Points object must be reused')
    assert.equal(drawRangeCount(points), 0)
    assert.equal(points.visible, false)
  })

  it('update() advances positions by velocity*dt with gravity applied', () => {
    const { system, scene } = makeRig()
    const random = lcg(0x5eed)
    const vx = 1 + random() * 3
    const vy = -1 + random() * 2
    const gravityY = -2
    const dt = 0.25

    system.createParticle({
      position: new THREE.Vector3(0, 0, 0),
      velocity: new THREE.Vector3(vx, vy, 0),
      color: 0x33ff33,
      size: 0.1,
      lifetime: 5,
      gravity: new THREE.Vector3(0, gravityY, 0)
    })
    assert.equal(system.getParticleCount(), 1)

    system.update(dt)
    const points = onlyPoints(scene)
    const pos = points.geometry.getAttribute('position') as THREE.BufferAttribute
    // update() integrates velocity first, then position with the new velocity.
    assert.ok(Math.abs(pos.getX(0) - vx * dt) < EPS, `x=${pos.getX(0)} expected ${vx * dt}`)
    assert.ok(Math.abs(pos.getY(0) - (vy + gravityY * dt) * dt) < EPS)
    assert.ok(Math.abs(pos.getZ(0)) < EPS)

    system.update(dt)
    assert.ok(Math.abs(pos.getX(0) - vx * 2 * dt) < EPS, 'position must keep advancing each frame')
  })

  it('update() retires expired particles and keeps the survivors intact', () => {
    const { system, scene } = makeRig()
    for (let i = 0; i < 3; i++) {
      system.createParticle({
        position: new THREE.Vector3(0, i, 0),
        velocity: new THREE.Vector3(0, 0, 0),
        color: 0xffffff,
        size: 0.1,
        lifetime: [0.2, 1, 3][i]!
      })
    }
    const points = onlyPoints(scene)

    system.update(0.5) // only the 0.2s particle dies
    assert.equal(system.getParticleCount(), 2)
    // Swap-remove may reorder, but the surviving data must be intact.
    assert.deepEqual([yAt(points, 0), yAt(points, 1)].sort((a, b) => a - b), [1, 2])

    system.update(1) // the 1s particle dies, the 3s one survives
    assert.equal(system.getParticleCount(), 1)
    assert.equal(yAt(points, 0), 2)

    system.update(2)
    assert.equal(system.getParticleCount(), 0)
  })

  it('hides the Points object and zeroes the draw range once the last particle expires', () => {
    const { system, scene } = makeRig()
    system.createExplosion(new THREE.Vector3(), 0xffffff, 20)
    system.update(1 / 60)
    const points = onlyPoints(scene)
    assert.equal(points.visible, true)
    assert.equal(drawRangeCount(points), explosionBurstSize(20))

    system.update(EXPLOSION_MAX_LIFETIME + 0.1) // debris, embers and the ring are all gone
    assert.equal(system.getParticleCount(), 0)
    assert.equal(points.visible, false)
    assert.equal(drawRangeCount(points), 0)
  })

  it('clear() empties and hides the system, and spawning afterwards still works', () => {
    const { system, scene } = makeRig()
    system.createExplosion(new THREE.Vector3(), 0x00ff00, 5)
    system.update(1 / 60)
    const points = onlyPoints(scene)
    assert.equal(points.visible, true)

    system.clear()
    assert.equal(system.getParticleCount(), 0)
    assert.equal(drawRangeCount(points), 0)
    assert.equal(points.visible, false)

    system.createExplosion(new THREE.Vector3(), 0x00ffff, 7)
    const burst = explosionBurstSize(7)
    assert.equal(system.getParticleCount(), burst)
    // Colour is exact at spawn; update() then fades it (fadeOut: true).
    expectColor(points, burst - 1, 0x00ffff)
    system.update(1 / 60)
    assert.equal(drawRangeCount(points), burst)
    assert.equal(points.visible, true)
  })

  it('keeps drawRange and visibility consistent with count > 0 after every update', () => {
    const { system, scene } = makeRig()
    const points = onlyPoints(scene)

    // An empty, freshly constructed system draws nothing.
    system.update(1 / 60)
    assert.equal(drawRangeCount(points), 0)
    assert.equal(points.visible, false)

    system.createExplosion(new THREE.Vector3(), 0xff00ff, 3)
    // Visibility/draw range are refreshed by update(), not by spawn() — the game
    // always calls update() before rendering its frame.
    assert.equal(system.getParticleCount(), explosionBurstSize(3))
    system.update(1 / 60)
    assert.equal(drawRangeCount(points), explosionBurstSize(3))
    assert.equal(points.visible, true)

    system.clear()
    system.update(1 / 60)
    assert.equal(drawRangeCount(points), 0)
    assert.equal(points.visible, false)
  })
})
