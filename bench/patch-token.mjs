import { readFileSync, writeFileSync } from 'node:fs'
const ROOT = '/home/melon/Projects/blasteroids'

// --- Benchmark.ts: token support ---
{
  const p = ROOT + '/src/asteroids/bench/Benchmark.ts'
  let s = readFileSync(p, 'utf8')
  let n = 0
  if (!s.includes('  private token: string = \'\'')) {
    const oldF = '  private sustainTotalMs = 0'
    const newF = '  private token: string = \'\'\n  private sustainTotalMs = 0'
    if (!s.includes(oldF)) { console.error('Benchmark field anchor NOT FOUND'); process.exit(1) }
    s = s.replace(oldF, newF); n++
  }
  if (!s.includes("get('bench-token')")) {
    const oldS = '  public start(): void {\n    const def = this.def'
    const newS = '  public start(): void {\n    const def = this.def\n    // Per-run token from the driver: the done flag must not be matchable by a\n    // stale flag left by a previous scenario in the same browser session.\n    try {\n      this.token = new URLSearchParams(window.location.search).get(\'bench-token\') || \'\'\n    } catch { this.token = \'\' }'
    if (!s.includes(oldS)) { console.error('Benchmark start anchor NOT FOUND'); process.exit(1) }
    s = s.replace(oldS, newS); n++
  }
  if (s.includes("localStorage.setItem('dsh_bench_done', '1')")) {
    s = s.replace("localStorage.setItem('dsh_bench_done', '1')", "localStorage.setItem('dsh_bench_done', this.token || '1')")
    n++
  }
  writeFileSync(p, s)
  console.log('Benchmark.ts token patch: ' + n + ' edits')
}

// --- run.mjs: per-run token ---
{
  const p = ROOT + '/bench/run.mjs'
  let s = readFileSync(p, 'utf8')
  let n = 0
  const oldUrl = "  const url = base + '/?bench=' + encodeURIComponent(scenario) + '&seed=' + seed + '&bench-quality=' + quality"
  const newUrl = "  // Unique per-run token: guards against a stale done flag from a previous\n  // scenario (localStorage persists across scenarios within one browser session)\n  const token = scenario + ':' + seed + ':r' + round + ':' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)\n  const url = base + '/?bench=' + encodeURIComponent(scenario) + '&seed=' + seed + '&bench-quality=' + quality + '&bench-token=' + encodeURIComponent(token)"
  if (s.includes(oldUrl)) { s = s.replace(oldUrl, newUrl); n++ } else { console.error('run.mjs url anchor NOT FOUND'); process.exit(1) }
  const oldWait = "    await gamePage.waitForFunction(\n      () => localStorage.getItem('dsh_bench_done') === '1',\n      { timeout: 240_000, polling: 500 }\n    )"
  const newWait = "    await gamePage.waitForFunction(\n      () => localStorage.getItem('dsh_bench_done') === '" + '" + token,\n      { timeout: 240_000, polling: 500 }\n    )"
  if (s.includes(oldWait)) { s = s.replace(oldWait, newWait); n++ } else { console.error('run.mjs wait anchor NOT FOUND'); process.exit(1) }
  writeFileSync(p, s)
  console.log('run.mjs token patch: ' + n + ' edits')
}
console.log('token patching done')
