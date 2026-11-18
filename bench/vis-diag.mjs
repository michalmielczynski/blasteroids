import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const url = process.env.URL || 'http://127.0.0.1:4199/?bench=off'
const server = spawn('npx', ['vite', 'preview', '--port', '4199', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions'],
})
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
await game.evaluateOnNewDocument(() => {
  window.__vislog = []
  document.addEventListener('visibilitychange', () => {
    window.__vislog.push([Math.round(performance.now()), document.visibilityState])
  })
  let rafN = 0
  const origRAF = window.requestAnimationFrame
  window.requestAnimationFrame = (cb) => origRAF((t) => { rafN++; if (rafN <= 3000) cb(t) })
  const origGC = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (type, ...a) {
    if (type === 'webgl2' || type === 'webgl') window.__webglAt = Math.round(performance.now())
    return origGC.call(this, type, ...a)
  }
  setInterval(() => {
    try {
      localStorage.setItem('probe_vis', JSON.stringify({
        t: Math.round(performance.now()),
        rafN,
        vis: document.visibilityState,
        vislog: window.__vislog,
        webglAt: window.__webglAt || null,
      }))
    } catch {}
  }, 1000)
})
const t0 = Date.now()
await game.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
console.log('nav ok in', Date.now() - t0, 'ms:', url)
await new Promise((r) => setTimeout(r, 6000))
const st = await game.evaluate(() => localStorage.getItem('probe_vis'))
console.log('state@6s:', st)
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
