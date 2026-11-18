import { readFileSync, readdirSync } from 'node:fs'

const N = Number(process.argv[2] || 6)
const I = Number(process.argv[3] || 5000)

// find the chrome pid running our headless swiftshader bench
import { execSync } from 'node:child_process'
let pid = null
try {
  const out = execSync('pgrep -f "type=renderer"', { encoding: 'utf8' }).trim().split('\n')
  // renderer process = where the page JS runs
  pid = out[0]
} catch {}
if (!pid) { console.log('no renderer pid found'); process.exit(1) }
console.log('renderer pid=' + pid)

function snap() {
  const m = {}
  for (const tid of readdirSync('/proc/' + pid + '/task')) {
    try {
      const stat = readFileSync('/proc/' + pid + '/task/' + tid + '/stat', 'utf8')
      const rp = stat.lastIndexOf(')')
      const fields = stat.slice(rp + 2).split(' ')
      // fields[0]=state ... utime is field 13 (1-based 14), stime field 14 (1-based 15)
      const utime = Number(fields[11])
      const stime = Number(fields[12])
      m[tid] = utime + stime
    } catch {}
  }
  return m
}

let prev = snap()
for (let k = 0; k < N; k++) {
  await new Promise(r => setTimeout(r, I))
  const cur = snap()
  const deltas = []
  for (const tid of Object.keys(cur)) {
    const d = (cur[tid] - (prev[tid] || cur[tid])) * 10 // ticks(100Hz)->ms
    if (d > 10) deltas.push({ tid, d })
  }
  deltas.sort((a, b) => b.d - a.d)
  console.log('--- sample ' + (k + 1) + ' (top threads, ms over ' + (I / 1000) + 's) ---')
  for (const t of deltas.slice(0, 8)) console.log('  tid=' + t.tid + ' cpu=' + t.d + 'ms')
  if (deltas.length === 0) console.log('  (no thread above 10ms)')
  prev = cur
}
