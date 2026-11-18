// Log when CDP evaluate can get through vs when the page sets the done flag.
// Distinguishes: (a) bench runs long in-page, (b) CDP starved during bench,
// (c) CDP wedged after bench ends.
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
  const ts = () => ((Date.now() - t0) / 1000).toFixed(1)
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch('http://127.0.0.1:' + port); if (r.status < 500) break } catch {}
    await new Promise(r => setTimeout(r, 250))
  }
  console.log('server up at ' + ts() + 's')
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: CHROME_ARGS })
  const page = await browser.newPage()
  const tok = 'tl' + Date.now().toString(36)
  const url = 'http://127.0.0.1:' + port + '/?bench=busy&seed=1337&bench-quality=off&bench-token=' + tok
  const g0 = Date.now()
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  console.log('goto done at ' + ts() + 's (' + (Date.now() - g0) + 'ms)')

  let sawDone = false
  for (let k = 0; k < 300 && !sawDone; k++) {
    await new Promise(r => setTimeout(r, 1000))
    let probe = null
    let err = null
    const pe = Date.now()
    try {
      probe = await page.evaluate(() => ({
        done: localStorage.getItem('dsh_bench_done'),
        hb: localStorage.getItem('dsh_bench_hb'),
        pn: performance.now(),
      }), { timeout: 900 }).catch(e => { throw e })
    } catch (e) { err = String(e.message).slice(0, 60) }
    const wall = (Date.now() - pe) / 1000
    if (probe) {
      console.log('t=' + ts() + 's probe ok (' + wall.toFixed(2) + 's) done=' + (probe.done === tok ? 'YES' : 'no') + ' hb=' + (probe.hb ? Math.round(probe.hb) : '-') + ' pn=' + Math.round(probe.pn))
      if (probe.done === tok) { sawDone = true; console.log('DONE detected at ' + ts() + 's') }
    } else {
      console.log('t=' + ts() + 's probe TIMEOUT (' + wall.toFixed(2) + 's) ' + err)
    }
  }
  await browser.close().catch(() => {})
} finally {
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
}
