import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4198', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions'],
})
const page = await browser.newPage()
await page.setViewport({ width: 800, height: 450 })
// empty about:blank-ish page via data URL (no game) to measure raw timer behavior
await page.goto('about:blank', { waitUntil: 'domcontentloaded', timeout: 15000 })
const st = await page.evaluate(() => new Promise((res) => {
  const counts = { '100ms': 0, '20ms': 0 }
  const stamps = []
  const iv100 = setInterval(() => { counts['100ms']++ }, 100)
  const iv20 = setInterval(() => { counts['20ms']++ }, 20)
  setTimeout(() => {
    clearInterval(iv100)
    clearInterval(iv20)
    res({ vis: document.visibilityState, counts, elapsed: Math.round(performance.now()) })
  }, 10000)
}))
console.log(JSON.stringify(st))
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
