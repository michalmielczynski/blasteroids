import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4181', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions',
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

const helper = await browser.newPage()
await helper.setViewport({ width: 320, height: 200 })
await blockExternal(helper)
helper.on('requestfailed', (r) => console.log('helper requestfailed:', r.url().slice(0, 60)))
let t0 = Date.now()
try {
  await helper.goto('http://127.0.0.1:4181/?bench=off', { waitUntil: 'domcontentloaded', timeout: 25000 })
  console.log('helper+interception nav ok in', Date.now() - t0, 'ms')
} catch (e) {
  console.log('helper+interception nav FAILED:', String(e).slice(0, 100))
}
await helper.close()

const plain = await browser.newPage()
await plain.setViewport({ width: 320, height: 200 })
t0 = Date.now()
try {
  await plain.goto('http://127.0.0.1:4181/?bench=off', { waitUntil: 'domcontentloaded', timeout: 25000 })
  console.log('helper-no-interception nav ok in', Date.now() - t0, 'ms')
} catch (e) {
  console.log('helper-no-interception nav FAILED:', String(e).slice(0, 100))
}
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
