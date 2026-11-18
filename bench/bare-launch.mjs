import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'
const mode = process.argv[2] || 'none'
const server = spawn('npx', ['vite', 'preview', '--port', '4210', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--max-frame-rate=60'],
})
const page = await browser.newPage()
await page.setViewport({ width: 800, height: 450 })
await page.goto('http://127.0.0.1:4210/bare.html?mode=' + mode, { waitUntil: 'domcontentloaded', timeout: 30000 })
await new Promise((r) => setTimeout(r, 30000))
const probe = await page.evaluate(() => localStorage.getItem('bare_probe'))
console.log('probe:', probe)
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
