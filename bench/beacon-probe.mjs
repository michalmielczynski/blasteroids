// Busy run with a beacon trail server: logs every mark-trail beacon with
// wall-clock time. The last beacon before a gap = the section that spun.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import puppeteer from 'puppeteer-core'

const port = 4173
const beaconPort = 4179
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome'
const CHROME_ARGS = [
  '--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--allow-unsafe-swiftshader', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
  '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run',
  '--no-default-browser-check', '--disable-extensions',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--max-frame-rate=60', '--hide-scrollbars',
]

const t0 = Date.now()
const ts = () => ((Date.now() - t0) / 1000).toFixed(0)
let lastBeaconWall = 0

const server = createServer((req, res) => {
  if (req.url === '/t') {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      lastBeaconWall = Date.now()
      process.stdout.write('B t=' + ts() + 's ' + body.slice(0, 300) + '\n')
      res.writeHead(204)
      res.end()
    })
  } else {
    res.writeHead(200)
    res.end('ok')
  }
})
await new Promise((r) => server.listen(beaconPort, '127.0.0.1', r))

spawn('pkill', ['-f', 'vite preview --port ' + port], { stdio: 'ignore' })
await new Promise(r => setTimeout(r, 600))
const vite = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
  { cwd: process.cwd(), stdio: 'ignore', detached: true })
try {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch('http://127.0.0.1:' + port); if (r.status < 500) break } catch {}
    await new Promise(r => setTimeout(r, 250))
  }
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: CHROME_ARGS })
  const page = await browser.newPage()
  const tok = 'bp' + Date.now().toString(36)
  const url = 'http://127.0.0.1:' + port + '/?bench=busy&seed=1337&bench-quality=off&bench-token=' + tok
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  console.log('t=' + ts() + 's goto done')

  // Watch loop: detect beacon gaps (spins) and completion.
  let reportedGap = 0
  for (let k = 0; k < 120; k++) {
    await new Promise(r => setTimeout(r, 4000))
    const now = Date.now()
    if (lastBeaconWall > 0 && now - lastBeaconWall > 15000) {
      const gap = Math.round((now - lastBeaconWall) / 1000)
      if (gap !== reportedGap) {
        console.log('t=' + ts() + 's BEACON GAP=' + gap + 's (no trail for ' + gap + 's)')
        reportedGap = gap
      }
      // if the gap is long, check whether the bench finished (loop stopped = done)
      if (gap > 40) {
        try {
          const done = await page.evaluate((t2) => localStorage.getItem('dsh_bench_done') === t2, tok)
          if (done) {
            console.log('t=' + ts() + 's DONE')
            await browser.close().catch(() => {})
            process.exit(0)
          }
        } catch { /* main thread stuck - still spinning */ }
      }
    } else {
      reportedGap = 0
    }
  }
  console.log('t=' + ts() + 's probe timeout')
  await browser.close().catch(() => {})
} finally {
  try { process.kill(-vite.pid, 'SIGTERM') } catch {}
  server.close()
}
