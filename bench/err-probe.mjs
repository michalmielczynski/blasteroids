import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'
const server = spawn('npx', ['vite', 'preview', '--port', '4181', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--max-frame-rate=60'],
})
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
const errors = []
game.on('pageerror', (e) => errors.push(String(e)))
game.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300)) })
await game.goto('http://127.0.0.1:4181/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 60000 })
console.log('waiting 15s for errors...')
await new Promise((r) => setTimeout(r, 15000))
console.log('errors:', errors.length)
errors.slice(0, 10).forEach((e) => console.log(' -', e.slice(0, 400)))
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
