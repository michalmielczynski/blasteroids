import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4192', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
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
const pageErrors = []
game.on('pageerror', (e) => { pageErrors.push(String(e).slice(0, 300)); console.log('PAGEERROR:', String(e).slice(0, 300)) })
// keep console visible for BENCH markers only
game.on('console', (msg) => { const t = msg.text(); if (t.includes('BENCH') || t.includes('DSH')) console.log('CONSOLE:', t.slice(0, 200)) })
let t0 = Date.now()
await game.goto('http://127.0.0.1:4192/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 30000 })
console.log('game nav ok in', Date.now() - t0, 'ms')

// helper for localStorage reads
const helper = await browser.newPage()
await helper.goto('http://127.0.0.1:4192/?bench=off', { waitUntil: 'domcontentloaded', timeout: 30000 })

for (let i = 0; i < 30; i++) {
  await new Promise((r) => setTimeout(r, 5000))
  const st = await helper.evaluate(() => ({
    hb: localStorage.getItem('dsh_bench_hb'),
    done: localStorage.getItem('dsh_bench_done'),
    result: localStorage.getItem('dsh_bench_result') ? 'YES' : 'no',
  }))
  const el = Math.round((Date.now() - t0) / 1000)
  console.log('t+' + el + 's hb=' + st.hb + ' done=' + st.done + ' result=' + st.result + ' errors=' + pageErrors.length)
  if (st.done === '1') break
}
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
