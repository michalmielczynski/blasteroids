// Pin down the 179s bench-start delay + null.getType error.
// Captures: error stacks, game start time, whether rAF runs before bench,
// and CPU of renderer threads over time.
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

try {
  const t0 = Date.now()
  const ts = () => ((Date.now() - t0) / 1000).toFixed(0)
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch('http://127.0.0.1:' + port); if (r.status < 500) break } catch {}
    await new Promise(r => setTimeout(r, 250))
  }
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: CHROME_ARGS })
  const page = await browser.newPage()

  page.on('pageerror', (e) => {
    const stack = (e.stack || String(e)).split('\n').slice(0, 5).join(' | ').slice(0, 300)
    console.log('t=' + ts() + 's [PAGEERROR] ' + stack)
  })
  // Tag the page so we can tell when the game module evaluated & when startGame ran
  await page.evaluateOnNewDocument(() => {
    window.__CDT = { tEval: performance.now(), started: null, firstFrame: null }
    const origRAF = window.requestAnimationFrame
    let n = 0
    window.requestAnimationFrame = (cb) => {
      n++
      if (n === 1) window.__CDT.firstRAF = performance.now()
      return origRAF.call(window, (t) => { if (!window.__CDT.frameSeen) { window.__CDT.frameSeen = performance.now(); } return cb(t) })
    }
  })

  const tok = 'cd' + Date.now().toString(36)
  const url = 'http://127.0.0.1:' + port + '/?bench=busy&seed=1337&bench-quality=off&bench-token=' + tok
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  console.log('t=' + ts() + 's goto done')

  let lastHb = null
  for (let k = 0; k < 240; k++) {
    await new Promise(r => setTimeout(r, 4000))
    let s = null
    try {
      s = await page.evaluate(() => ({
        hb: localStorage.getItem('dsh_bench_hb'),
        done: localStorage.getItem('dsh_bench_done'),
        pn: performance.now(),
        cdt: window.__CDT || null,
        vis: document.visibilityState,
      }))
    } catch (e) { console.log('t=' + ts() + 's probe err ' + String(e.message).slice(0, 50)) }
    if (!s) continue
    const hb = s.hb ? Math.round(Number(s.hb) / 1000) + 's' : '-'
    let chg = ''
    if (s.hb) {
      chg = lastHb === null ? ' FIRST' : (Number(s.hb) !== lastHb ? ' +adv' : ' STALE')
      lastHb = Number(s.hb)
    }
    const cdt = s.cdt ? ('eval=' + Math.round(s.cdt.tEval / 1000) + 's firstRAF=' + (s.cdt.firstRAF ? Math.round(s.cdt.firstRAF / 1000) + 's' : '-') + ' frameSeen=' + (s.cdt.frameSeen ? Math.round(s.cdt.frameSeen / 1000) + 's' : '-')) : 'no-cdt'
    console.log('t=' + ts() + 's vis=' + s.vis + ' hb=' + hb + chg + ' pn=' + Math.round(s.pn / 1000) + 's ' + cdt + (s.done === tok ? ' DONE' : ''))
    if (s.done === tok) { console.log('t=' + ts() + 's DONE'); break }
  }
  await browser.close().catch(() => {})
} finally {
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
}
