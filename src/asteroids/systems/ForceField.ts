import type { AsteroidSize } from '../entities/Asteroid'

/**
 * Ship force field: a very small anti-gravity nudge the shield aura exerts on
 * nearby rocks.
 *
 * Design notes (why it is shaped this way):
 * - It rides on the shield aura the player already sees, so the field has a
 *   readable cause: no shield → no rings → no push. Strength scales with the
 *   number of rings (shield hits), i.e. with the ship's current "force".
 * - Bigger rocks are harder to move: the response curve approximates inverse
 *   mass, but with a soft floor so even an xlarge rock reacts a little instead
 *   of the effect silently doing nothing for half the game.
 * - Falloff is a smooth quadratic to zero at the field edge, so nothing ever
 *   pops as an asteroid crosses the boundary.
 * - Everything here is pure math on numbers: the per-frame cost is one squared
 *   distance test per asteroid, and a sqrt only for rocks inside the field.
 */

/** Outer edge of the field, in world units. The outermost shield ring sits at ~2.68. */
export const FORCE_FIELD_RADIUS = 3.4

/** Peak acceleration (units/s²) at distance 0 for strength 1 and size response 1. */
export const FORCE_FIELD_MAX_ACCEL = 2.4

/** Squared radius, precomputed for the hot-path rejection test. */
export const FORCE_FIELD_RADIUS_SQ = FORCE_FIELD_RADIUS * FORCE_FIELD_RADIUS

/**
 * How much a rock of each size reacts. Roughly inverse mass, softened:
 * tiny rocks skitter away, xlarge ones barely register the field.
 */
export const SIZE_RESPONSE: Record<AsteroidSize, number> = {
  xlarge: 0.22,
  large: 0.4,
  medium: 0.65,
  small: 1.0,
  tiny: 1.35
}

export function sizeResponse(size: AsteroidSize): number {
  return SIZE_RESPONSE[size] ?? 0.6
}

/** Smooth quadratic falloff: 1 at the hull, 0 at the field edge. NaN-safe. */
export function forceFalloff(distance: number, radius: number = FORCE_FIELD_RADIUS): number {
  if (!(distance > 0) || !(radius > 0) || distance >= radius) return 0
  const t = 1 - distance / radius
  return t * t
}

/** Field strength from remaining shield hits: a fresh 3-hit shield ≈ 0.31, full 15 ≈ 1. */
export function strengthFromShieldHits(hits: number, maxHits = 15): number {
  if (!(hits > 0)) return 0
  const clamped = Math.min(hits, maxHits)
  return Math.min(1, 0.14 + (clamped / maxHits) * 0.86)
}

/**
 * Acceleration magnitude (units/s²) applied to a rock at `distance` from the ship.
 * Returns 0 outside the field, when the field is off, or for degenerate input.
 */
export function pushAcceleration(
  distance: number,
  strength: number,
  size: AsteroidSize,
  radius: number = FORCE_FIELD_RADIUS,
  maxAccel: number = FORCE_FIELD_MAX_ACCEL
): number {
  if (!(strength > 0) || !(distance > 0) || !isFinite(distance)) return 0
  const s = strength > 1 ? 1 : strength
  const falloff = forceFalloff(distance, radius)
  if (falloff <= 0) return 0
  return maxAccel * s * sizeResponse(size) * falloff
}
