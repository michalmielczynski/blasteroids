import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4194', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--max-frame-rate=60', '--hide-scrollbars'],
})

// game page with rAF instrumentation
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
await game.evaluateOnNewDocument(() => {
  const times = []
  let idx = 0
  const origRAF = window.requestAnimationFrame
  window.requestAnimationFrame = (cb) => origRAF((t) => {
    const s = performance.now()
    let out
    try { out = cb(t) } finally {
      const d = performance.now() - s
      if (times.length < 500) times.push(Math.round(d))
      idx++
    }
    return out
  })
  // publish stats to localStorage every second (best effort)
  const publish = () => {
    try {
      if (times.length) {
        const sum = times.reduce((a, b) => a + b, 0)
        const max = Math.max(...times)
        localStorage.setItem('probe_frames', JSON.stringify({
          n: times.length,
          avg: Math.round(sum / times.length),
          max,
          last5: times.slice(-5),
        }))
      }
    } catch {}
  }
  setInterval(publish, 1000)
  setTimeout(publish, 200)
})
game.on('pageerror', (e) => console.log('PAGEERROR:', String(e).slice(0, 200)))
const t0 = Date.now()
await game.goto('http://127.0.0.1:4194/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 30000 })
console.log('nav ok in', Date.now() - t0, 'ms')

const helper = await browser.newPage()
await helper.goto('http://127.0.0.1:4194/?bench=off', { waitUntil: 'domcontentloaded', timeout: 30000 })

for (let i = 0; i < 12; i++) {
  await new Promise((r) => setTimeout(r, 5000))
  const st = await helper.evaluate(() => ({
    f: localStorage.getItem('probe_frames'),
    hb: localStorage.getItem('dsh_bench_hb'),
    done: localStorage.getItem('dsh_bench_done'),
  }))
  console.log('t+' + Math.round((Date.now() - t0) / 1000) + 's frames=' + st.f + ' hb=' + (st.hb || 'null') + ' done=' + st.done)
  if (st.done === '1') break
}
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
