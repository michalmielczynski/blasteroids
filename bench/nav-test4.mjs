import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const port = process.env.P || '4185'
const server = spawn('npx', ['vite', 'preview', '--port', port, '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 90000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-frame-rate-limit', '--hide-scrollbars'],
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
    console.info = () => {}
    console.warn = () => {}
    console.debug = () => {}
    console.group = () => {}
    console.groupEnd = () => {}
  })
}
const base = 'http://127.0.0.1:' + port
const mode = process.argv[2] || 'full'
// mirror runScenario order: gamePage first (no nav), then helperPage nav, then gamePage nav
const gamePage = await browser.newPage()
await gamePage.setViewport({ width: 800, height: 450 })
if (mode === 'full' || mode === 'game-stub') await consoleStub(gamePage)
if (mode === 'full' || mode === 'game-int') await blockExternal(gamePage)
const pageErrors = []
gamePage.on('pageerror', (e) => pageErrors.push(String(e)))

const helperPage = await browser.newPage()
await helperPage.setViewport({ width: 320, height: 200 })
if (mode === 'full' || mode === 'helper-stub') await consoleStub(helperPage)
if (mode === 'full' || mode === 'helper-int') await blockExternal(helperPage)
let t0 = Date.now()
try {
  await helperPage.goto(base + '/?bench=off', { waitUntil: 'domcontentloaded', timeout: 20000 })
  console.log('helper nav OK in', Date.now() - t0, 'ms')
} catch (e) {
  console.log('helper nav FAILED after', Date.now() - t0, 'ms:', String(e).slice(0, 80))
}
t0 = Date.now()
try {
  await gamePage.goto(base + '/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 25000 })
  console.log('game nav OK in', Date.now() - t0, 'ms')
} catch (e) {
  console.log('game nav FAILED after', Date.now() - t0, 'ms:', String(e).slice(0, 80))
}
console.log('pageerrors:', pageErrors.slice(0, 3).join(' | '))
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
