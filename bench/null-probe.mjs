// Run busy ~35s, then read window.__DSH_GRID_NULL__ (first null-slot sighting).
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
  page.on('pageerror', (e2) => {
    errors++
    if (errors <= 5) console.log('t=' + ts() + 's [PAGEERROR] ' + (e2.stack || String(e2)).split('\n').slice(0, 4).join(' | ').slice(0, 400))
  })
  const tok = 'np' + Date.now().toString(36)
  const url = 'http://127.0.0.1:' + port + '/?bench=busy&seed=1337&bench-quality=off&bench-token=' + tok
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  console.log('t=' + ts() + 's goto done')
  await new Promise(r => setTimeout(r, 30000))
  let diag = null
  try {
    diag = await page.evaluate(() => window.__DSH_GRID_NULL__ || null)
  } catch (e) { console.log('read err: ' + String(e.message).slice(0, 80)) }
  console.log('t=' + ts() + 's pageErrors=' + errors)
  console.log('GRID_NULL_DIAG: ' + JSON.stringify(diag, null, 2))
  await browser.close().catch(() => {})
} finally {
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
}
