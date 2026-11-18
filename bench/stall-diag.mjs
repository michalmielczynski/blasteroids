// Busy with full console/pageerror capture + per-process CPU sampling to
// identify what holds rAF for ~186s.
import { spawn, execSync } from 'node:child_process'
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

function cpuOf(pattern) {
  // sum utime+stime deltas for processes matching pattern, in ms since last call
  try {
    const out = execSync("ps -eo pid,comm:20,etimes,time | head -1; ps -eo pid,comm:20,etimes,time | grep -E 'chrome' ", { encoding: 'utf8' })
    return out
  } catch { return '' }
}

try {
  const t0 = Date.now()
  const ts = () => ((Date.now() - t0) / 1000).toFixed(0)
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch('http://127.0.0.1:' + port); if (r.status < 500) break } catch {}
    await new Promise(r => setTimeout(r, 250))
  }
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: CHROME_ARGS })
  const page = await browser.newPage()
  page.on('console', (msg) => {
    const txt = msg.text()
    if (txt.includes('BENCH') || txt.includes('error') || txt.includes('context') || txt.includes('Context')) {
      console.log('t=' + ts() + 's [console:' + msg.type() + '] ' + txt.slice(0, 150))
    }
  })
  page.on('pageerror', (e) => console.log('t=' + ts() + 's [PAGEERROR] ' + String(e).slice(0, 200)))
  page.on('webglcontextlost', (e) => console.log('t=' + ts() + 's [GLCONTEXTLOST]'))

  const tok = 'sd' + Date.now().toString(36)
  const url = 'http://127.0.0.1:' + port + '/?bench=busy&seed=1337&bench-quality=off&bench-token=' + tok
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  console.log('t=' + ts() + 's goto done')

  let lastHb = null
  let sawDone = false
  for (let k = 0; k < 260 && !sawDone; k++) {
    await new Promise(r => setTimeout(r, 5000))
    let probe = null
    try {
      probe = await page.evaluate(() => ({
        done: localStorage.getItem('dsh_bench_done'),
        hb: localStorage.getItem('dsh_bench_hb'),
      }))
    } catch (e) { console.log('t=' + ts() + 's probe err ' + String(e.message).slice(0, 60)) }
    // per-process CPU snapshot
    let ps = ''
    try {
      ps = execSync("ps -eo pid,pcpu,comm | grep -E 'google-chrome' | grep -v grep | sort -k2 -rn | head -5", { encoding: 'utf8' }).trim()
    } catch {}
    const hb = probe ? (probe.hb ? Math.round(Number(probe.hb) / 1000) + 's' : '-') : '?'
    const done = probe ? (probe.done === tok ? 'YES' : 'no') : '?'
    console.log('t=' + ts() + 's hb=' + hb + ' done=' + done)
    console.log(ps.split('\n').map(l => '    ' + l).join('\n'))
    if (probe && probe.done === tok) { sawDone = true; console.log('t=' + ts() + 's DONE') }
  }
  await browser.close().catch(() => {})
} finally {
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
}
