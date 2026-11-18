import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort', '--host', '127.0.0.1'], { cwd: '/home/melon/Projects/blasteroids', stdio: 'ignore' })
await new Promise(r => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  args: [
    '--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1',
    '--window-size=1280,720', '--no-first-run', '--disable-extensions',
  ],
})
const page = await browser.newPage()
page.on('console', (m) => console.log('[page]', m.type(), m.text().slice(0, 200)))
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)))
page.on('requestfailed', (r) => console.log('[reqfail]', r.url().slice(0, 120), r.failure()?.errorText))
try {
  await page.goto('http://127.0.0.1:4173/?bench=calm', { waitUntil: 'load', timeout: 20000 })
  console.log('loaded, waiting 25s...')
  await new Promise(r => setTimeout(r, 25000))
  const state = await page.evaluate(() => ({
    done: !!window.__DSH_BENCH_DONE__,
    result: !!window.__DSH_BENCH_RESULT__,
    canvas: !!document.querySelector('canvas'),
    gl: (() => { const c = document.querySelector('canvas'); if (!c) return 'no-canvas'; const gl = c.getContext('webgl2'); return gl ? 'webgl2' : 'no-gl' })(),
    title: document.title,
  }))
  console.log('state:', JSON.stringify(state))
} catch (e) {
  console.log('PROBE ERROR:', String(e).slice(0, 300))
}
await browser.close()
server.kill()
process.exit(0)
