import type { BenchScenarioDef } from './types'

/**
 * Benchmark scenarios. Each describes a STEADY-STATE load profile:
 * the runner keeps the entity counts topped up so the game stays in
 * the same "how much is happening on screen" regime for the whole
 * measure window. This makes before/after comparisons reproducible.
 */
export const SCENARIOS: Record<string, BenchScenarioDef> = {
  calm: {
    id: 'calm',
    description: 'Low load baseline: few asteroids, 1 alien, normal single-shot fire.',
    wave: 2,
    asteroids: { large: 5, medium: 6 },
    aliens: 1,
    flocks: [],
    torpedoes: 0,
    missiles: 0,
    powerups: [],
    explosionsPerSec: 0,
    thrust: true,
    warmupMs: 4000,
    measureMs: 20000,
  },

  busy: {
    id: 'busy',
    description: 'Mid game: mixed asteroids, 2 aliens, 2 flocks, rapid+spread fire, light explosion pressure.',
    wave: 5,
    asteroids: { large: 6, medium: 8, small: 8 },
    aliens: 2,
    flocks: [
      { type: 'fighter', size: 10, pattern: 'spiral-tight' },
      { type: 'scout', size: 8, pattern: 'circle-strafe' },
    ],
    torpedoes: 3,
    missiles: 0,
    powerups: ['rapid', 'spread'],
    explosionsPerSec: 2,
    thrust: true,
    warmupMs: 4000,
    measureMs: 20000,
  },

  chaos: {
    id: 'chaos',
    description: 'High wave chaos: 34 asteroids, 3 flocks (46 ships), torpedoes + missiles, full weapon stack, 3 explosions/s.',
    wave: 10,
    asteroids: { large: 5, medium: 9, small: 9, tiny: 11 },
    aliens: 3,
    flocks: [
      { type: 'assault', size: 16, pattern: 'spiral-tight' },
      { type: 'elite', size: 14, pattern: 'dive-aggressive' },
      { type: 'interceptor', size: 12, pattern: 'pincer' },
    ],
    torpedoes: 5,
    missiles: 4,
    powerups: ['rapid', 'spread', 'longRange', 'rearFire'],
    explosionsPerSec: 3,
    thrust: true,
    warmupMs: 5000,
    measureMs: 25000,
  },

  'particle-storm': {
    id: 'particle-storm',
    description: 'Particle-system stress: 10 explosions/s + full spread/rapid fire + thrust trails against the particle cap.',
    wave: 8,
    asteroids: { medium: 8, small: 4 },
    aliens: 2,
    flocks: [{ type: 'elite', size: 12, pattern: 'spiral-tight' }],
    torpedoes: 2,
    missiles: 0,
    powerups: ['rapid', 'spread', 'longRange'],
    explosionsPerSec: 10,
    thrust: true,
    warmupMs: 4000,
    measureMs: 20000,
  },

  'bullet-hell': {
    id: 'bullet-hell',
    description: 'Projectile density: 72 flock ships firing, 8 torpedoes, 6 homing missiles, 16 asteroids, max weapon stack.',
    wave: 12,
    asteroids: { medium: 8, small: 8 },
    aliens: 4,
    flocks: [
      { type: 'elite', size: 18, pattern: 'spiral-tight' },
      { type: 'elite', size: 18, pattern: 'kamikaze' },
      { type: 'assault', size: 18, pattern: 'pincer' },
      { type: 'interceptor', size: 18, pattern: 'dive-aggressive' },
    ],
    torpedoes: 8,
    missiles: 6,
    powerups: ['rapid', 'spread', 'longRange', 'rearFire', 'multiplier'],
    explosionsPerSec: 2,
    thrust: true,
    warmupMs: 5000,
    measureMs: 25000,
  },

  boss: {
    id: 'boss',
    description: 'Boss wave: command ship with its bullet patterns + 8 medium asteroids + 2 assault flocks.',
    wave: 15,
    asteroids: { medium: 8 },
    aliens: 0,
    flocks: [
      { type: 'assault', size: 14, pattern: 'spiral-tight' },
      { type: 'assault', size: 14, pattern: 'pincer' },
    ],
    torpedoes: 4,
    missiles: 0,
    powerups: ['rapid', 'spread', 'shield'],
    explosionsPerSec: 1,
    thrust: true,
    warmupMs: 5000,
    measureMs: 25000,
  },
}

export const SCENARIO_IDS = Object.keys(SCENARIOS)
