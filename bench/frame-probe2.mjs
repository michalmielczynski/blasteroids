import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const extra = (process.env.FLAGS || '').split(',').filter(Boolean)
const server = spawn('npx', ['vite', 'preview', '--port', '4195', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions', ...extra],
})
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
await game.evaluateOnNewDocument(() => {
  let n = 0
  const origRAF = window.requestAnimationFrame
  window.requestAnimationFrame = (cb) => origRAF((t) => { n++; if (n <= 1000) cb(t) })
  setInterval(() => {
    try {
      localStorage.setItem('probe_frames', JSON.stringify({ n, vis: document.visibilityState, hidden: document.hidden }))
    } catch {}
  }, 2000)
  setTimeout(() => { try { localStorage.setItem('probe_frames', JSON.stringify({ n: 0, vis: document.visibilityState })) } catch {} }, 200)
})
const t0 = Date.now()
await game.goto('http://127.0.0.1:4195/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 30000 })
const helper = await browser.newPage()
await helper.goto('http://127.0.0.1:4195/?bench=off', { waitUntil: 'domcontentloaded', timeout: 30000 })
await new Promise((r) => setTimeout(r, 10000))
const st = await helper.evaluate(() => localStorage.getItem('probe_frames'))
console.log('FLAGS=' + (process.env.FLAGS || '(none)') + '  frames@10s:', st)
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
