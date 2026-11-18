import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4183', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 90000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions'],
})
async function blockExternal(page) {
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    const u = req.url()
    if (u.startsWith('http://127.0.0.1:') || u.startsWith('data:') || u.startsWith('blob:')) req.continue()
    else req.abort()
  })
}
async function probe(name, url, { intercept, waitUntil, timeout }) {
  const page = await browser.newPage()
  await page.setViewport({ width: 800, height: 450 })
  if (intercept) await blockExternal(page)
  const t0 = Date.now()
  try {
    await page.goto(url, { waitUntil, timeout })
    console.log(name, 'OK in', Date.now() - t0, 'ms')
  } catch (e) {
    console.log(name, 'FAILED after', Date.now() - t0, 'ms:', String(e).slice(0, 80))
  }
  await page.close()
}
const base = 'http://127.0.0.1:4183'
await probe('A: game-only intercept DCL ', base + '/?bench=calm&seed=1337&bench-quality=off', { intercept: true, waitUntil: 'domcontentloaded', timeout: 20000 })
await probe('B: game-only no-int DCL ', base + '/?bench=calm&seed=1337&bench-quality=off', { intercept: false, waitUntil: 'domcontentloaded', timeout: 20000 })
await probe('C: game-only intercept LOAD', base + '/?bench=calm&seed=1337&bench-quality=off', { intercept: true, waitUntil: 'load', timeout: 20000 })
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
