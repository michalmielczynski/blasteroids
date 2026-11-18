import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4179', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions'],
})

// helper-style nav first (like run.mjs does)
const helper = await browser.newPage()
await helper.setViewport({ width: 320, height: 200 })
let t0 = Date.now()
try {
  await helper.goto('http://127.0.0.1:4179/?bench=off', { waitUntil: 'load', timeout: 40000 })
  console.log('helper nav ok in', Date.now() - t0, 'ms')
} catch (e) {
  console.log('helper nav FAILED:', String(e).slice(0, 120))
}

// now the game page with quality=off
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
game.on('pageerror', (e) => console.log('game pageerror:', String(e).slice(0, 200)))
t0 = Date.now()
try {
  await game.goto('http://127.0.0.1:4179/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'load', timeout: 40000 })
  console.log('game nav ok in', Date.now() - t0, 'ms')
} catch (e) {
  console.log('game nav FAILED:', String(e).slice(0, 120))
}

// check localStorage from helper
await new Promise((r) => setTimeout(r, 5000))
const hb = await helper.evaluate(() => localStorage.getItem('dsh_bench_hb'))
const done = await helper.evaluate(() => localStorage.getItem('dsh_bench_done'))
console.log('hb:', hb, 'done:', done)
await browser.close()
server.kill()
process.exit(0)
