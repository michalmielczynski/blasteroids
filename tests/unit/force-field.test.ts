import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FORCE_FIELD_MAX_ACCEL,
  FORCE_FIELD_RADIUS,
  FORCE_FIELD_RADIUS_SQ,
  SIZE_RESPONSE,
  forceFalloff,
  pushAcceleration,
  sizeResponse,
  strengthFromShieldHits
} from '../../src/asteroids/systems/ForceField'

// The ship force field is the anti-gravity nudge the shield aura applies to
// rocks. These tests pin the model down: no shield = no push, smaller rocks
// react more, force falls smoothly to zero at the field edge.

test('no shield hits means no field', () => {
  assert.equal(strengthFromShieldHits(0), 0)
  assert.equal(strengthFromShieldHits(-3), 0)
  assert.equal(pushAcceleration(1, 0, 'tiny'), 0)
})

test('field strength grows with shield hits and saturates at 1', () => {
  const fresh = strengthFromShieldHits(3) // one pickup
  const stacked = strengthFromShieldHits(15) // full stack
  assert.ok(fresh > 0.2 && fresh < 0.45, `fresh pickup should be subtle, got ${fresh}`)
  assert.equal(stacked, 1)
  assert.equal(strengthFromShieldHits(30), 1)
  assert.ok(strengthFromShieldHits(9) > fresh)
})

test('falloff is smooth, monotonic and zero at/outside the edge', () => {
  assert.equal(forceFalloff(0), 0, 'degenerate input must not blow up')
  assert.ok(forceFalloff(0.1) > forceFalloff(1))
  assert.ok(forceFalloff(1) > forceFalloff(3))
  assert.equal(forceFalloff(FORCE_FIELD_RADIUS), 0)
  assert.equal(forceFalloff(FORCE_FIELD_RADIUS + 5), 0)
  assert.equal(forceFalloff(Number.NaN), 0)
  // Never exceeds 1 even right at the hull.
  assert.ok(forceFalloff(1e-9) <= 1)
})

test('smaller rocks are pushed harder than big ones at the same distance', () => {
  const at = 1.5
  const order = ['tiny', 'small', 'medium', 'large', 'xlarge'] as const
  const accels = order.map((size) => pushAcceleration(at, 1, size))
  for (let i = 1; i < accels.length; i++) {
    assert.ok(accels[i] < accels[i - 1], `${order[i]} should react less than ${order[i - 1]}`)
  }
  // A tiny rock at full strength reacts noticeably, an xlarge one only a little.
  assert.ok(accels[0] > 0.3, `tiny should get a real nudge, got ${accels[0]}`)
  assert.ok(accels[4] < 0.25, `xlarge should barely react, got ${accels[4]}`)
})

test('acceleration never exceeds the configured maximum', () => {
  for (const size of Object.keys(SIZE_RESPONSE) as Array<keyof typeof SIZE_RESPONSE>) {
    const peak = pushAcceleration(1e-6, 1, size)
    assert.ok(peak <= FORCE_FIELD_MAX_ACCEL * sizeResponse(size) + 1e-9)
    // Strength above 1 is clamped, not amplified.
    assert.equal(pushAcceleration(1e-6, 5, size), peak)
  }
})

test('one frame of push changes asteroid velocity only slightly and away from the ship', () => {
  const dt = 1 / 60
  const strength = strengthFromShieldHits(3)
  const shipX = 10
  const shipY = 5

  // Rock sitting 2 units to the right of the ship.
  const dx = 12 - shipX
  const dy = 0
  const distSq = dx * dx + dy * dy
  assert.ok(distSq < FORCE_FIELD_RADIUS_SQ, 'test rock should be inside the field')

  const dist = Math.sqrt(distSq)
  const accel = pushAcceleration(dist, strength, 'small')
  const scale = (accel * dt) / dist
  const vx = dx * scale
  const vy = dy * scale

  assert.ok(vx > 0, 'rock should be pushed away from the ship (+x)')
  assert.ok(Math.abs(vy) < 1e-12, 'no sideways drift on a purely horizontal offset')
  assert.ok(vx < 0.1, `one frame of push must stay subtle, got ${vx} u/s`)
})
