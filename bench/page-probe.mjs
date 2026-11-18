import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4193', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 90000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--max-frame-rate=60', '--hide-scrollbars'],
})
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
game.on('pageerror', (e) => console.log('PAGEERROR:', String(e).slice(0, 250)))
game.on('console', (msg) => { const t = msg.text(); if (t.includes('BENCH') || t.includes('Error') || t.includes('error')) console.log('CONSOLE:', msg.type(), t.slice(0, 150)) })
const t0 = Date.now()
await game.goto('http://127.0.0.1:4193/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 30000 })
console.log('nav ok in', Date.now() - t0, 'ms')

// wait for the 1200ms bench timer to fire, then inspect
await new Promise((r) => setTimeout(r, 4000))
const st = await game.evaluate(() => {
  const done = typeof window.__DSH_BENCH_DONE__
  const canvases = Array.from(document.querySelectorAll('canvas')).map((c) => c.width + 'x' + c.height)
  // count rAF frames over 2s
  let n = 0
  const f = () => { n++; requestAnimationFrame(f) }
  requestAnimationFrame(f)
  return new Promise((res) => setTimeout(() => res({ done, canvases, rafIn2s: n }), 2000))
})
console.log(JSON.stringify(st))

// localStorage check from same page
const ls = await game.evaluate(() => ({
  hb: localStorage.getItem('dsh_bench_hb'),
  done: localStorage.getItem('dsh_bench_done'),
}))
console.log('local ls:', JSON.stringify(ls))

await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
