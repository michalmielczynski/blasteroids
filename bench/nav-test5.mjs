import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const port = process.env.P || '4187'
const extra = (process.env.FLAGS || '').split(',').filter(Boolean)
const server = spawn('npx', ['vite', 'preview', '--port', port, '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 90000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions', ...extra],
})
async function blockExternal(page) {
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    const u = req.url()
    if (u.startsWith('http://127.0.0.1:') || u.startsWith('http://localhost:') || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('file:')) req.continue()
    else req.abort()
  })
}
async function consoleStub(page) {
  await page.evaluateOnNewDocument(() => {
    console.log = () => {}
    console.warn = () => {}
  })
}
const base = 'http://127.0.0.1:' + port
const gamePage = await browser.newPage()
await gamePage.setViewport({ width: 800, height: 450 })
await consoleStub(gamePage)
await blockExternal(gamePage)
const helperPage = await browser.newPage()
await helperPage.setViewport({ width: 320, height: 200 })
await consoleStub(helperPage)
await blockExternal(helperPage)
let t0 = Date.now()
try {
  await helperPage.goto(base + '/?bench=off', { waitUntil: 'domcontentloaded', timeout: 20000 })
  console.log('helper nav OK in', Date.now() - t0, 'ms')
} catch (e) {
  console.log('helper nav FAILED after', Date.now() - t0, 'ms')
}
t0 = Date.now()
try {
  await gamePage.goto(base + '/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 25000 })
  console.log('game nav OK in', Date.now() - t0, 'ms')
} catch (e) {
  console.log('game nav FAILED after', Date.now() - t0, 'ms')
}
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
