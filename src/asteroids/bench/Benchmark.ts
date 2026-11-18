import type {
  BenchFrameSample,
  BenchPowerupKind,
  BenchReport,
  BenchScenarioDef,
  BenchStateCounts,
  BenchStats,
} from './types'
import type { SwarmType, FlockPattern } from '../entities/AlienFlock'
import type { AsteroidSize } from '../entities/Asteroid'
import type { ShipInput } from '../systems/Input'

/**
 * Minimal surface the runner needs from Game. Game implements it with
 * bench* methods (see Game.ts). Type-only imports keep this module free
 * of runtime circular dependencies.
 */
export interface BenchGameAPI {
  benchResetField(): void
  benchSpawnAsteroid(size: AsteroidSize): void
  benchSpawnAlien(): void
  benchSpawnFlock(type: SwarmType, size: number, pattern: FlockPattern): void
  benchSpawnTorpedo(): void
  benchSpawnMissile(): void
  benchSpawnBoss(): void
  benchExplosion(particleCount: number): void
  benchApplyPowerups(kinds: BenchPowerupKind[]): void
  benchSetWave(wave: number): void
  benchSetLives(lives: number): void
  benchState(): BenchStateCounts
  setBenchInput(input: ShipInput | null): void
  stopBenchLoop?(): void
}

declare global {
  interface Window {
    __DSH_BENCH_RESULT__?: unknown
    __DSH_BENCH_DONE__?: { promise: Promise<unknown> }
  }
}

/** mulberry32 - small deterministic PRNG for reproducible scenarios. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Autopilot input: continuous thrust + periodic turning => the ship
 * loops around the playfield, firing constantly. Keeps the game in a
 * representative "player is busy" state without any human input.
 */
export class AutopilotInput {
  private time: number = 0
  private readonly thrust: boolean
  private readonly turnPeriodS: number = 4

  constructor(thrust: boolean) {
    this.thrust = thrust
  }

  public isPressed(key: string): boolean {
    if (key === 'ArrowUp') return this.thrust
    if (key === 'ArrowLeft') return (this.time % this.turnPeriodS) < this.turnPeriodS / 2
    if (key === 'ArrowRight') return (this.time % this.turnPeriodS) >= this.turnPeriodS / 2
    return false
  }

  public wasJustPressed(_key: string): boolean {
    return false
  }

  public isShootPressed(): boolean {
    return false
  }

  public tick(dtMs: number): void {
    this.time += dtMs / 1000
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))
  return sorted[idx]
}

function statsOf(samples: number[]): BenchStats {
  if (samples.length === 0) return { avg: 0, p50: 0, p95: 0, p99: 0, max: 0 }
  const sorted = [...samples].sort((a, b) => a - b)
  const sum = samples.reduce((a, b) => a + b, 0)
  return {
    avg: sum / samples.length,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: sorted[sorted.length - 1],
  }
}

function avgMax(samples: number[]): { avg: number; max: number } {
  if (samples.length === 0) return { avg: 0, max: 0 }
  const sum = samples.reduce((a, b) => a + b, 0)
  let max = -Infinity
  for (const s of samples) if (s > max) max = s
  return { avg: sum / samples.length, max }
}

export class BenchmarkRunner {
  private game: BenchGameAPI
  private def: BenchScenarioDef
  private seed: number
  private phase: 'idle' | 'warmup' | 'measure' | 'done' = 'idle'
  private phaseStart = 0
  private samples: BenchFrameSample[] = []
  private sustainAcc = 0
  private explosionAcc = 0
  private sustainTotalMs = 0
  private sustainMaxMs = 0
  private sustainCalls = 0
  private token = ''
  private noHb = false
  private bossRespawnPending = false
  private bossRespawnAt = 0
  private originalRandom: () => number = Math.random
  private autopilot: AutopilotInput
  private resolveDone?: (r: unknown) => void

  constructor(game: BenchGameAPI, def: BenchScenarioDef, seed: number) {
    this.game = game
    this.def = def
    this.seed = seed
    this.autopilot = new AutopilotInput(def.thrust)
  }

  public start(): void {
    const def = this.def

    // Per-run token from the driver (bench-token URL param). The done flag must
    // not match a stale flag left by a previous scenario in the same browser session.
    try {
      this.token = new URLSearchParams(window.location.search).get('bench-token') || ''
    this.noHb = new URLSearchParams(window.location.search).has('bench-nohb') // diagnostic: skip per-frame localStorage write
    } catch {
      this.token = ''
    }

    // Clear any stale result so late readers do not pick up an old report
    try {
      localStorage.removeItem('dsh_bench_done')
      localStorage.removeItem('dsh_bench_result')
    } catch { /* private mode */ }

    // Deterministic RNG for the whole run
    const rng = mulberry32(this.seed)
    this.originalRandom = Math.random
    ;(Math as { random: () => number }).random = rng

    // Expose completion promise to the driver
    window.__DSH_BENCH_DONE__ = {
      promise: new Promise<unknown>((resolve) => {
        this.resolveDone = resolve
      }),
    }

    // Configure the game
    this.game.benchSetLives(999999)
    this.game.benchSetWave(def.wave)
    this.game.benchResetField()

    for (const [size, count] of Object.entries(def.asteroids)) {
      for (let i = 0; i < (count ?? 0); i++) this.game.benchSpawnAsteroid(size as AsteroidSize)
    }
    for (let i = 0; i < def.aliens; i++) this.game.benchSpawnAlien()
    for (const f of def.flocks) this.game.benchSpawnFlock(f.type, f.size, f.pattern)
    for (let i = 0; i < def.torpedoes; i++) this.game.benchSpawnTorpedo()
    for (let i = 0; i < def.missiles; i++) this.game.benchSpawnMissile()
    if (def.id === 'boss') this.game.benchSpawnBoss()
    this.game.benchApplyPowerups(def.powerups)
    this.game.setBenchInput(this.autopilot)

    this.phase = 'warmup'
    this.phaseStart = performance.now()
    console.log('[BENCH] started scenario=' + def.id + ' seed=' + this.seed + ' warmup=' + def.warmupMs + 'ms measure=' + def.measureMs + 'ms')
  }

  /** Called by Game once per rendered frame (after update + render). */
  public onFrame(sample: BenchFrameSample): void {
    if (this.phase === 'idle' || this.phase === 'done') return
    const _internalStart = performance.now()
    this.autopilot.tick(sample.frameMs)

    const now = performance.now()
    const elapsed = now - this.phaseStart

    if (this.phase === 'warmup' && elapsed >= this.def.warmupMs) {
      this.phase = 'measure'
      this.phaseStart = now
      return
    }
    if (this.phase === 'measure' && elapsed >= this.def.measureMs) {
      this.finish()
      return
    }

    // Frame-driven sustain (runs in both warmup and measure so the
    // measured window starts from a steady state)
    this.sustainAcc += sample.frameMs
    if (this.sustainAcc >= 400) {
      this.sustainAcc = 0
      const sustainStart = performance.now()
      this.sustain()
      const sustainMs = performance.now() - sustainStart
      this.sustainTotalMs += sustainMs
      this.sustainCalls++
      if (sustainMs > this.sustainMaxMs) this.sustainMaxMs = sustainMs
    }

    if (this.def.explosionsPerSec > 0) {
      this.explosionAcc += (this.def.explosionsPerSec * sample.frameMs) / 1000
      while (this.explosionAcc >= 1) {
        this.explosionAcc -= 1
        this.game.benchExplosion(12)
      }
    }

    if (this.phase === 'measure') {
      this.samples.push(sample)
    }

    // Cost of the benchmark's own per-frame work (sustain, explosions, ...)
    sample.internalMs = performance.now() - _internalStart

    // Lightweight heartbeat for external observers (written from the page's
    // own process; readable via a helper tab even when CDP cannot reach us)
    if (!this.noHb) {
      try {
        localStorage.setItem('dsh_bench_hb', String(performance.now()))
      } catch { /* ignore */ }
    }
  }

  private sustain(): void {
    const st = this.game.benchState()

    // Asteroids: top up per size (cap 2 spawns per size per tick)
    for (const [size, count] of Object.entries(this.def.asteroids)) {
      const target = count ?? 0
      let spawned = 0
      while (st.asteroids < target && spawned < 2) {
        this.game.benchSpawnAsteroid(size as AsteroidSize)
        st.asteroids++
        spawned++
      }
    }

    // Aliens
    if (st.aliens < this.def.aliens) this.game.benchSpawnAlien()

    // Flocks: respawn a whole formation when below 60% of target
    const targetFlocks = this.def.flocks.reduce((a, f) => a + f.size, 0)
    if (targetFlocks > 0 && st.flocks < targetFlocks * 0.6) {
      const f = this.def.flocks[Math.floor(this.originalRandom() * this.def.flocks.length)]
      this.game.benchSpawnFlock(f.type, f.size, f.pattern)
    }

    // Torpedoes / missiles
    if (st.torpedoes < this.def.torpedoes) this.game.benchSpawnTorpedo()
    if (st.missiles < this.def.missiles) this.game.benchSpawnMissile()

    // Boss: respawn 2s after death so the scenario stays alive
    if (this.def.id === 'boss') {
      if (!st.boss && !this.bossRespawnPending) {
        this.bossRespawnPending = true
        this.bossRespawnAt = performance.now() + 2000
      } else if (this.bossRespawnPending && performance.now() >= this.bossRespawnAt) {
        this.bossRespawnPending = false
        this.game.benchSpawnBoss()
      }
    }
  }

  private getGlRenderer(): string {
    try {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas')
      if (!canvas) return 'unknown'
      const gl =
        (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ??
        (canvas.getContext('webgl') as WebGLRenderingContext | null)
      if (!gl) return 'unknown'
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      const renderer = ext
        ? (gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string)
        : (gl.getParameter(gl.RENDERER) as string)
      return String(renderer)
    } catch {
      return 'unknown'
    }
  }

  private finish(): void {
    if (this.phase === 'done') return
    this.phase = 'done'

    // Restore RNG
    ;(Math as { random: () => number }).random = this.originalRandom
    this.game.setBenchInput(null)

    const n = this.samples.length
    const frameMs = this.samples.map((s) => s.frameMs)
    const hitches33 = frameMs.filter((f) => f > 33.4).length
    const hitches50 = frameMs.filter((f) => f > 50).length
    const hitches100 = frameMs.filter((f) => f > 100).length
    const totalOverageMs = frameMs.reduce((a, f) => a + Math.max(0, f - 16.7), 0)

    const entityKeys = [
      'asteroids', 'aliens', 'flocks', 'bullets', 'alienBullets', 'torpedoes', 'missiles', 'particles', 'lights',
    ] as const
    const entities: Record<string, { avg: number; max: number }> = {}
    for (const k of entityKeys) {
      entities[k] = avgMax(this.samples.map((s) => s[k]))
    }

    const heap = this.samples.map((s) => s.heapMB)
    const fpsSamples = frameMs.map((f) => 1000 / Math.max(1, f))

    const report = {
      schema: 1,
      scenario: this.def.id,
      description: this.def.description,
      seed: this.seed,
      timestamp: new Date().toISOString(),
      durationMs: this.def.measureMs,
      frames: n,
      fps: {
        avg: fpsSamples.length ? fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length : 0,
        min: fpsSamples.length ? Math.min(...fpsSamples) : 0,
      },
      frameMs: statsOf(frameMs),
      updateMs: statsOf(this.samples.map((s) => s.updateMs)),
      renderMs: statsOf(this.samples.map((s) => s.renderMs)),
      internalMs: statsOf(this.samples.map((s) => s.internalMs ?? 0)),
      benchStateMs: statsOf(this.samples.map((s) => s.benchStateMs ?? 0)),
      callbackMs: statsOf(this.samples.map((s) => s.callbackMs ?? 0)),
      reflowMs: statsOf(this.samples.map((s) => s.reflowMs ?? 0)),
      benchInternals: {
        sustainTotalMs: this.sustainTotalMs,
        sustainMaxMs: this.sustainMaxMs,
        sustainCalls: this.sustainCalls,
      },
      hitches: {
        over33ms: hitches33,
        over50ms: hitches50,
        over100ms: hitches100,
        totalOverageMs,
      },
      drawCalls: avgMax(this.samples.map((s) => s.drawCalls)),
      triangles: avgMax(this.samples.map((s) => s.triangles)),
      sceneChildren: avgMax(this.samples.map((s) => s.sceneChildren)),
      entities,
      heapMB: {
        min: heap.length ? Math.min(...heap) : 0,
        max: heap.length ? Math.max(...heap) : 0,
        end: heap.length ? heap[heap.length - 1] : 0,
      },
      env: {
        userAgent: navigator.userAgent,
        glRenderer: this.getGlRenderer(),
        pixelRatio: window.devicePixelRatio,
        width: window.innerWidth,
        height: window.innerHeight,
      },
    } satisfies BenchReport

    window.__DSH_BENCH_RESULT__ = report
    const reportJson = JSON.stringify(report)
    try {
      // localStorage is shared per-origin: a helper tab on the same server
      // can read the result even if this page's main thread is saturated
      // and CDP cannot get through.
      localStorage.setItem('dsh_bench_result', reportJson)
      localStorage.setItem('dsh_bench_done', this.token || '1')
    } catch { /* private mode */ }
    console.log('__DSH_BENCH_RESULT__ ' + reportJson)
    this.resolveDone?.(report)

    // Stop the game loop: the main thread must go idle so the driver's CDP
    // calls (which cannot run while frames are back-to-back) can collect the report.
    this.game.stopBenchLoop?.()
    console.log('[BENCH] done scenario=' + this.def.id + ' frames=' + n + ' p95=' + report.frameMs.p95.toFixed(1) + 'ms hitches>33ms=' + hitches33)
  }

  public getPhase(): string {
    return this.phase
  }
}
