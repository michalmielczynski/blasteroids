import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4196', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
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
// CDP focus emulation: make the page believe it is focused/visible
const cdp = await game.createCDPSession()
await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
await game.evaluateOnNewDocument(() => {
  let n = 0
  const origRAF = window.requestAnimationFrame
  window.requestAnimationFrame = (cb) => origRAF((t) => { n++; if (n <= 2000) cb(t) })
  setInterval(() => {
    try { localStorage.setItem('probe_frames', JSON.stringify({ n, vis: document.visibilityState })) } catch {}
  }, 2000)
  setTimeout(() => { try { localStorage.setItem('probe_frames', JSON.stringify({ n: 0, vis: document.visibilityState })) } catch {} }, 200)
})
await game.goto('http://127.0.0.1:4196/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 30000 })
await game.bringToFront()
console.log('after bringToFront:')
const vis1 = await game.evaluate(() => document.visibilityState)
await new Promise((r) => setTimeout(r, 8000))
const st = await game.evaluate(() => JSON.parse(localStorage.getItem('probe_frames') || '{}'))
console.log('vis=', vis1, ' frames@8s:', JSON.stringify(st))
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
