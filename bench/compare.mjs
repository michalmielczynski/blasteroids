#!/usr/bin/env node
/**
 * Compare two benchmark reports (before/after) and print a diff table.
 *
 * Usage:
 *   node bench/compare.mjs before.json after.json [--regress 0.10]
 *
 * Files are bench/results/*.json. Also accepts scenario names that have
 * a .latest.json (e.g. 'chaos'). Exit code 0 = no regression on the
 * key metrics, 1 = regression beyond --regress (fraction, default 10%).
 *
 * Key metrics (regression = value got WORSE, i.e. larger):
 *   frameMs p95/p99/max, hitches>33ms/50ms, totalOverageMs,
 *   updateMs p95/max, renderMs p95/max, drawCalls max, heapMB max.
 * Improvement = value got smaller. fps/hits got larger = improvement.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const argv = process.argv.slice(2)
const regress = parseFloat((argv.find((a, i) => argv[i - 1] === '--regress') ?? '0.10'))
const files = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--regress')
if (files.length !== 2) {
  console.error('usage: node bench/compare.mjs before.json after.json [--regress 0.10]')
  process.exit(2)
}

async function load(f) {
  const p = f.endsWith('.json') ? f : path.resolve('bench/results', f + '.latest.json')
  return JSON.parse(await readFile(p, 'utf8'))
}

const before = await load(files[0])
const after = await load(files[1])

if (before.scenario !== after.scenario) {
  console.error('warning: scenarios differ (' + before.scenario + ' vs ' + after.scenario + ')')
}

// [label, getter, direction] direction: 'down' = smaller is better
const rows = [
  ['frames', (r) => r.frames, 'any'],
  ['fps avg', (r) => r.fps.avg, 'up'],
  ['frameMs avg', (r) => r.frameMs.avg, 'down'],
  ['frameMs p50', (r) => r.frameMs.p50, 'down'],
  ['frameMs p95', (r) => r.frameMs.p95, 'down'],
  ['frameMs p99', (r) => r.frameMs.p99, 'down'],
  ['frameMs max', (r) => r.frameMs.max, 'down'],
  ['hitches >33ms', (r) => r.hitches.over33ms, 'down'],
  ['hitches >50ms', (r) => r.hitches.over50ms, 'down'],
  ['hitches >100ms', (r) => r.hitches.over100ms, 'down'],
  ['overage total ms', (r) => r.hitches.totalOverageMs, 'down'],
  ['updateMs avg', (r) => r.updateMs.avg, 'down'],
  ['updateMs p95', (r) => r.updateMs.p95, 'down'],
  ['updateMs max', (r) => r.updateMs.max, 'down'],
  ['renderMs avg', (r) => r.renderMs.avg, 'down'],
  ['renderMs p95', (r) => r.renderMs.p95, 'down'],
  ['renderMs max', (r) => r.renderMs.max, 'down'],
  ['drawCalls avg', (r) => r.drawCalls.avg, 'down'],
  ['drawCalls max', (r) => r.drawCalls.max, 'down'],
  ['triangles avg', (r) => r.triangles.avg, 'down'],
  ['sceneChildren avg', (r) => r.sceneChildren.avg, 'down'],
  ['particles avg', (r) => r.entities.particles.avg, 'any'],
  ['particles max', (r) => r.entities.particles.max, 'any'],
  ['heapMB max', (r) => r.heapMB.max, 'down'],
]

let worst = 0 // worst relative change on regression-direction metrics
const lines = []
lines.push('scenario: ' + before.scenario + '  (before vs after)')
lines.push('before: ' + files[0] + '  after: ' + files[1])
lines.push(''.padEnd(20) + 'before'.padStart(12) + 'after'.padStart(12) + 'delta'.padStart(12) + '  status')
for (const [label, get, dir] of rows) {
  const b = get(before)
  const a = get(after)
  const delta = b === 0 ? (a === 0 ? 0 : Infinity) : (a - b) / b
  let status = ''
  if (dir === 'any') {
    status = a === b ? '=' : '~'
  } else if (Number.isFinite(delta)) {
    const worse = dir === 'down' ? delta > 0 : delta < 0
    if (worse) {
      status = delta > regress ? 'REGRESSION' : 'worse'
      if (delta > worst) worst = delta
    } else {
      status = delta < -0.005 ? 'improved' : '~'
    }
  } else {
    status = 'n/a'
  }
  const fmt = (v) => (Number.isFinite(v) ? (v >= 1000 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) : String(v))
  lines.push(
    label.padEnd(20) +
    fmt(b).padStart(12) +
    fmt(a).padStart(12) +
    (Number.isFinite(delta) ? (delta * 100).toFixed(1) + '%' : 'n/a').padStart(12) +
    '  ' + status
  )
}
console.log(lines.join('\n'))

if (worst > regress) {
  console.log('\nRESULT: REGRESSION (worst key metric +=' + (worst * 100).toFixed(1) + '%, threshold ' + (regress * 100).toFixed(0) + '%)')
  process.exit(1)
}
console.log('\nRESULT: OK (no regression beyond ' + (regress * 100).toFixed(0) + '%)')
process.exit(0)
