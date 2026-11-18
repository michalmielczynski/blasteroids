import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4201', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--max-frame-rate=60', '--hide-scrollbars'],
})
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
await game.evaluateOnNewDocument(() => {
  let last = 0
  const periods = []
  const origRAF = window.requestAnimationFrame
  window.requestAnimationFrame = (cb) => origRAF((t) => {
    if (last) {
      const d = Math.round(t - last)
      if (periods.length < 400) periods.push(d)
    }
    last = t
    cb(t)
  })
  setInterval(() => {
    try {
      localStorage.setItem('probe_raf', JSON.stringify({
        vis: document.visibilityState,
        n: periods.length,
        periods: periods.slice(-12),
      }))
    } catch {}
  }, 3000)
})
await game.goto('http://127.0.0.1:4201/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 30000 })
// wait until after game start (1.2s) and a few seconds of frames
await new Promise((r) => setTimeout(r, 12000))
const st = await game.evaluate(() => localStorage.getItem('probe_raf'))
console.log('raf@12s:', st)
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
