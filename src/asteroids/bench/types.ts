import type { AsteroidSize } from '../entities/Asteroid'
import type { SwarmType, FlockPattern } from '../entities/AlienFlock'

/** Power-ups / buildups applied for the whole benchmark run. */
export type BenchPowerupKind =
  | 'rapid'
  | 'spread'
  | 'longRange'
  | 'shield'
  | 'rearFire'
  | 'multiplier'
  | 'rotating'

export interface BenchFlockSpec {
  type: SwarmType
  size: number
  pattern: FlockPattern
}

/** Declarative description of a benchmark scenario (steady-state load). */
export interface BenchScenarioDef {
  id: string
  description: string
  wave: number
  /** Sustained target counts per asteroid size. */
  asteroids: Partial<Record<AsteroidSize, number>>
  aliens: number
  flocks: BenchFlockSpec[]
  torpedoes: number
  missiles: number
  powerups: BenchPowerupKind[]
  /** Random-position explosions spawned per second (particle pressure). */
  explosionsPerSec: number
  /** Autopilot thrusts continuously (trail + audio + movement load). */
  thrust: boolean
  warmupMs: number
  measureMs: number
}

/** One sample per rendered frame, collected during the measure window. */
export interface BenchFrameSample {
  frameMs: number
  updateMs: number
  renderMs: number
  /** Time spent inside BenchmarkRunner.onFrame (sustain, explosions, ...). */
  internalMs?: number
  /** Time spent building benchState() in Game.animate. */
  benchStateMs?: number
  /** Total wall time of the whole rAF callback (animate entry to exit). */
  callbackMs?: number
  /** Forced style+layout cost at end of update (DOM invalidation from HUD writes). */
  reflowMs?: number
  drawCalls: number
  triangles: number
  sceneChildren: number
  asteroids: number
  aliens: number
  flocks: number
  bullets: number
  alienBullets: number
  torpedoes: number
  missiles: number
  particles: number
  lights: number
  heapMB: number
}

export interface BenchStats {
  avg: number
  p50: number
  p95: number
  p99: number
  max: number
}

/** Final report, emitted as __DSH_BENCH_RESULT__ and resolved via __DSH_BENCH_DONE__. */
export interface BenchReport {
  schema: 1
  scenario: string
  description: string
  seed: number
  timestamp: string
  durationMs: number
  frames: number
  fps: { avg: number; min: number }
  frameMs: BenchStats
  updateMs: BenchStats
  renderMs: BenchStats
  internalMs: BenchStats
  benchStateMs: BenchStats
  callbackMs: BenchStats
  reflowMs: BenchStats
  benchInternals: {
    sustainTotalMs: number
    sustainMaxMs: number
    sustainCalls: number
  }
  hitches: {
    over33ms: number
    over50ms: number
    over100ms: number
    totalOverageMs: number
  }
  drawCalls: { avg: number; max: number }
  triangles: { avg: number; max: number }
  sceneChildren: { avg: number; max: number }
  entities: Record<string, { avg: number; max: number }>
  heapMB: { min: number; max: number; end: number }
  env: {
    userAgent: string
    glRenderer: string
    pixelRatio: number
    width: number
    height: number
  }
}

export interface BenchStateCounts {
  boss: boolean
  asteroids: number
  aliens: number
  flocks: number
  bullets: number
  alienBullets: number
  torpedoes: number
  missiles: number
  particles: number
  lights: number
  sceneChildren: number
  drawCalls: number
  triangles: number
}
