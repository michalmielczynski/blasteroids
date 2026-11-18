// Run busy with Chrome verbose logging; find what the renderer does during the rAF-dark period.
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
  '--enable-logging=stderr', '--v=1',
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
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: true, args: CHROME_ARGS,
    dumpio: true, // capture chrome stderr
  })
  const page = await browser.newPage()
  const tok = 'cl' + Date.now().toString(36)
  const url = 'http://127.0.0.1:' + port + '/?bench=busy&seed=1337&bench-quality=off&bench-token=' + tok
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  console.log('t=' + ts() + 's goto done')

  let lastHb = null
  for (let k = 0; k < 60; k++) {
    await new Promise(r => setTimeout(r, 5000))
    let s = null
    try {
      s = await page.evaluate(() => ({ hb: localStorage.getItem('dsh_bench_hb'), done: localStorage.getItem('dsh_bench_done') }))
    } catch {}
    if (!s) { console.log('t=' + ts() + 's probe err'); continue }
    const hb = s.hb ? Math.round(Number(s.hb) / 1000) + 's' : '-'
    let chg = ''
    if (s.hb) {
      chg = lastHb === null ? ' FIRST' : (Number(s.hb) !== lastHb ? ' adv' : ' STALE')
      lastHb = Number(s.hb)
    }
    console.log('t=' + ts() + 's hb=' + hb + chg + (s.done === tok ? ' DONE' : ''))
    if (s.done === tok) { console.log('t=' + ts() + 's DONE'); break }
  }
  await browser.close().catch(() => {})
} finally {
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
}
