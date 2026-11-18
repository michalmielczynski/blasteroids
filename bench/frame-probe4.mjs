import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const display = process.env.DISPLAY || ':0'
const headed = process.env.HEADED === '1'
const server = spawn('npx', ['vite', 'preview', '--port', '4197', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: !headed,
  protocolTimeout: 60000,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions',
    ...(headed ? [] : ['--headless=new']),
  ],
})
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
await game.evaluateOnNewDocument(() => {
  let n = 0
  const origRAF = window.requestAnimationFrame
  window.requestAnimationFrame = (cb) => origRAF((t) => { n++; if (n <= 2000) cb(t) })
  setInterval(() => {
    try { localStorage.setItem('probe_frames', JSON.stringify({ n, vis: document.visibilityState })) } catch {}
  }, 2000)
  setTimeout(() => { try { localStorage.setItem('probe_frames', JSON.stringify({ n: 0, vis: document.visibilityState })) } catch {} }, 200)
})
const t0 = Date.now()
await game.goto('http://127.0.0.1:4197/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 30000 })
await new Promise((r) => setTimeout(r, 8000))
let st
try {
  st = await game.evaluate(() => JSON.parse(localStorage.getItem('probe_frames') || '{}'))
} catch (e) {
  st = { error: 'evaluate failed: ' + String(e).slice(0, 80) }
}
console.log('DISPLAY=' + display + ' headed=' + headed + '  frames@8s:', JSON.stringify(st), ' in', Date.now() - t0, 'ms')
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
