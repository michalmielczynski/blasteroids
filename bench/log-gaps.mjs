import { readFileSync } from 'node:fs'
const file = process.argv[2]
const lines = readFileSync(file, 'utf8').split('\n')
const re = /\[\d+:\d+:\d{4}\/(\d{2})(\d{2})(\d{2})\.(\d+)/
let prevT = null
const waTimes = []
for (let i = 0; i < lines.length; i++) {
  const m = lines[i].match(re)
  if (!m) continue
  const t = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1e6
  if (prevT !== null && t - prevT > 4) {
    console.log('GAP ' + (t - prevT).toFixed(1) + 's at line ' + (i + 1) + ': t=' + prevT.toFixed(1) + ' -> ' + t.toFixed(1))
    console.log('  before: ' + lines[i - 1].slice(0, 160))
    console.log('  after:  ' + lines[i].slice(0, 160))
  }
  prevT = t
  if (lines[i].includes('[WA]')) waTimes.push(t)
}
if (waTimes.length) {
  const t0 = waTimes[0]
  console.log('WA events: ' + waTimes.length + ', first at t0')
  let last = t0
  for (const t of waTimes) {
    if (t - last > 5) console.log('WA gap ' + (t - last).toFixed(1) + 's at t-' + (t - t0).toFixed(1) + 's')
    last = t
  }
  console.log('WA last at t-' + (waTimes[waTimes.length - 1] - t0).toFixed(1) + 's')
}
console.log('total lines: ' + lines.length)
