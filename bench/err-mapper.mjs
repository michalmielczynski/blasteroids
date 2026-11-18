// Reproduce the intermittent null.getType (with the rAF wrapper from cause-diag)
// and capture the source-mapped stack. Exits after 20s of page running.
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
  let errors = 0
  const seen = new Set()
  page.on('pageerror', (e2) => {
    errors++
    const key = (e2.stack || String(e2)).split('\n')[0]
    if (!seen.has(key)) {
      seen.add(key)
      console.log('t=' + ts() + 's [PAGEERROR-UNIQUE]')
      console.log((e2.stack || String(e2)).slice(0, 1200))
      console.log('---')
    }
  })
  await page.evaluateOnNewDocument(() => {
    const origRAF = window.requestAnimationFrame
    window.requestAnimationFrame = (cb) => origRAF.call(window, (t) => cb(t))
  })
  const tok = 'em' + Date.now().toString(36)
  const url = 'http://127.0.0.1:' + port + '/?bench=busy&seed=1337&bench-quality=off&bench-token=' + tok
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  console.log('t=' + ts() + 's goto done')
  await new Promise(r => setTimeout(r, 20000))
  console.log('t=' + ts() + 's total pageErrors=' + errors)
  await browser.close().catch(() => {})
} finally {
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
}
