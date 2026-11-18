import { SCENARIOS, SCENARIO_IDS } from './scenarios'
import { BenchmarkRunner, type BenchGameAPI } from './Benchmark'
import type { Game } from '../Game'

/**
 * Entry point for the in-game benchmark. Enabled via URL parameter:
 *
 *   ?bench=<scenarioId>            run one scenario (default seed 1337)
 *   ?bench=<scenarioId>&seed=7     run with a specific seed
 *   ?bench=list                    print available scenario ids and exit
 *
 * The game auto-starts, the scenario is configured and measured, and a
 * JSON report is emitted on the console (prefix __DSH_BENCH_RESULT__)
 * and resolved via window.__DSH_BENCH_DONE__.promise.
 */
export function maybeStartBenchmark(game: Game): void {
  const params = new URLSearchParams(window.location.search)
  const bench = params.get('bench')
  if (!bench || bench === 'off') return

  if (bench === 'list') {
    const report = { bench: 'list', scenarios: SCENARIO_IDS }
    console.log('__DSH_BENCH_LIST__ ' + JSON.stringify(report))
    window.__DSH_BENCH_DONE__ = { promise: Promise.resolve(report) }
    return
  }

  const def = SCENARIOS[bench]
  if (!def) {
    const report = { bench: 'error', error: "unknown scenario '" + bench + "'", scenarios: SCENARIO_IDS }
    console.log('__DSH_BENCH_RESULT__ ' + JSON.stringify(report))
    window.__DSH_BENCH_DONE__ = { promise: Promise.resolve(report) }
    return
  }

  const seed = parseInt(params.get('seed') ?? '1337', 10) || 1337

  // Wait for the page to settle, then start the game and the runner.
  window.setTimeout(() => {
    const g = game as unknown as {
      startGame(): void
      benchRunner: BenchmarkRunner | null
    } & BenchGameAPI
    try { localStorage.setItem('dsh_boot', 'boot1:' + Math.round(performance.now())) } catch { /* ignore */ }
    g.startGame()
    try { localStorage.setItem('dsh_boot', 'boot2:' + Math.round(performance.now())) } catch { /* ignore */ }
    const runner = new BenchmarkRunner(g, def, seed)
    g.benchRunner = runner
    runner.start()
    try { localStorage.setItem('dsh_boot', 'boot3:' + Math.round(performance.now())) } catch { /* ignore */ }
  }, 1200)
}
