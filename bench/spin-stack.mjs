// Catch a spinning main thread via CDP Debugger.paused (V8 loop-break detection)
// and print the JS call frames.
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
  const client = await page.target().createCDPSession()
  await client.send('Debugger.enable')
  client.on('Debugger.paused', (ev) => {
    const frames = (ev.callFrames || []).map(f => {
      const fn = f.functionName || '(anon)'
      const loc = f.location
      let url = ''
      if (f.url) url = f.url.split('/').pop() + ':'
      return '  ' + fn + ' @ ' + url + (loc ? 'line=' + loc.lineNumber : '')
    })
    console.log('t=' + ts() + 's [PAUSED] reason=' + ev.reason)
    console.log(frames.slice(0, 15).join('\n'))
    // resume so we can catch more
    client.send('Debugger.resume').catch(() => {})
  })
  const tok = 'ss' + Date.now().toString(36)
  const url = 'http://127.0.0.1:' + port + '/?bench=busy&seed=1337&bench-quality=off&bench-token=' + tok
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  console.log('t=' + ts() + 's goto done, debugger attached')
  // watch for stall: sample hb; if no hb for 30s, the spin is likely on
  let lastHb = null, lastAdvance = Date.now()
  for (let k = 0; k < 120; k++) {
    await new Promise(r => setTimeout(r, 5000))
    let s = null
    try {
      s = await page.evaluate(() => ({ hb: localStorage.getItem('dsh_bench_hb'), done: localStorage.getItem('dsh_bench_done') }))
    } catch {}
    if (!s) continue
    if (s.hb && s.hb !== lastHb) {
      lastHb = s.hb
      lastAdvance = Date.now()
      console.log('t=' + ts() + 's hb=' + Math.round(Number(s.hb) / 1000) + 's')
    }
    const stall = (Date.now() - lastAdvance) / 1000
    if (stall > 25) console.log('t=' + ts() + 's STALLING hb=' + (lastHb ? Math.round(Number(lastHb) / 1000) + 's' : 'none') + ' stall=' + stall.toFixed(0) + 's')
    if (s.done === tok) { console.log('t=' + ts() + 's DONE'); break }
  }
  await browser.close().catch(() => {})
} finally {
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
}
