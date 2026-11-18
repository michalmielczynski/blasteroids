// Track performance marks (u0..u6) over time to find where update() spins.
import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const port = 4173
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome'
const CHROME_ARGS = [
  '--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--allow-unsafe-swiftshader', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
  '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run',
  '--no-default-browser-check', '--disable-extensions',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--max-frame-rate=60', '--hide-scrollbars',
]

spawn('pkill', ['-f', 'vite preview --port ' + port], { stdio: 'ignore' })
await new Promise(r => setTimeout(r, 600))
const server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
  { cwd: process.cwd(), stdio: 'ignore', detached: true })
try {
  const t0 = Date.now()
  const ts = () => ((Date.now() - t0) / 1000).toFixed(0)
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch('http://127.0.0.1:' + port); if (r.status < 500) break } catch {}
    await new Promise(r => setTimeout(r, 250))
  }
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: CHROME_ARGS })
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  const tok = 'm2' + Date.now().toString(36)
  const url = 'http://127.0.0.1:' + port + '/?bench=busy&seed=1337&bench-quality=off&bench-token=' + tok
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  console.log('t=' + ts() + 's goto done')

  let lastSig = ''
  for (let k = 0; k < 90; k++) {
    await new Promise(r => setTimeout(r, 5000))
    let s = null
    try {
      s = await page.evaluate(() => {
        const marks = performance.getEntriesByType('mark')
        const last = marks.length ? marks[marks.length - 1] : null
        const byName = {}
        for (const m of marks) {
          byName[m.name] = (byName[m.name] || 0) + 1
        }
        return {
          hb: localStorage.getItem('dsh_bench_hb'),
          done: localStorage.getItem('dsh_bench_done'),
          pn: performance.now(),
          lastMark: last ? { name: last.name, t: Math.round(last.startTime) } : null,
          counts: byName,
          total: marks.length,
        }
      })
    } catch { console.log('t=' + ts() + 's (evaluate busy)'); continue }
    const sig = s.lastMark ? s.lastMark.name + ':' + s.lastMark.t : 'none'
    const hb = s.hb ? Math.round(Number(s.hb) / 1000) + 's' : '-'
    if (sig !== lastSig) {
      console.log('t=' + ts() + 's pn=' + Math.round(s.pn / 1000) + 's hb=' + hb +
        ' last=' + sig + ' counts=' + JSON.stringify(s.counts) + ' total=' + s.total)
      lastSig = sig
    }
    if (s.done === tok) {
      console.log('t=' + ts() + 's DONE last=' + sig)
      break
    }
  }
  await browser.close().catch(() => {})
} finally {
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
}
