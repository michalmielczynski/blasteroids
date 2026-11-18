// Probe game DOM state during the rAF-dark period (main thread idle => evaluate works).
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
  const tok = 'sp2' + Date.now().toString(36)
  const url = 'http://127.0.0.1:' + port + '/?bench=busy&seed=1337&bench-quality=off&bench-token=' + tok
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  console.log('t=' + ts() + 's goto done')

  let lastHb = null
  for (let k = 0; k < 250; k++) {
    await new Promise(r => setTimeout(r, 5000))
    let s = null
    try {
      s = await page.evaluate(() => {
        const wel = document.getElementById('welcome-screen')
        const bodyText = document.body ? document.body.innerText.slice(0, 300) : ''
        return {
          vis: document.visibilityState,
          focus: document.hasFocus(),
          welcomeHidden: wel ? wel.classList.contains('hidden') : 'no-el',
          body: bodyText.replace(/\s+/g, ' ').slice(0, 160),
          hb: localStorage.getItem('dsh_bench_hb'),
          done: localStorage.getItem('dsh_bench_done'),
          pn: performance.now(),
        }
      })
    } catch (e) { console.log('t=' + ts() + 's probe err ' + String(e.message).slice(0, 50)) }
    if (!s) continue
    const hb = s.hb ? Math.round(Number(s.hb) / 1000) : '-'
    let hbChanged = ''
    if (s.hb) {
      if (lastHb === null) hbChanged = ' (FIRST)'
      else if (Number(s.hb) !== lastHb) hbChanged = ' (adv ' + Math.round((Number(s.hb) - lastHb) / 1000) + 's)'
      else hbChanged = ' (STALE)'
      lastHb = Number(s.hb)
    }
    const done = s.done === tok ? 'DONE' : ''
    console.log('t=' + ts() + 's vis=' + s.vis + ' focus=' + s.focus + ' welcome=' + s.welcomeHidden + ' hb=' + hb + hbChanged + ' pn=' + Math.round(s.pn / 1000) + 's ' + done)
    if (k % 2 === 0) console.log('    body: ' + s.body)
    if (done) { console.log('t=' + ts() + 's DONE'); break }
  }
  await browser.close().catch(() => {})
} finally {
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
}
