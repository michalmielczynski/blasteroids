import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4179', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 2500))
console.log('step: server up')

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 120000,
  args: [
    '--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1',
    '--window-size=1280,720', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  ],
})
console.log('step: browser launched')

const page = await browser.newPage()
await page.setViewport({ width: 800, height: 450 })
await page.evaluateOnNewDocument(() => {
  console.log = () => {}
  console.info = () => {}
  console.warn = () => {}
  console.debug = () => {}
  console.group = () => {}
  console.groupEnd = () => {}
})
page.on('pageerror', (e) => console.log('pageerror:', String(e).slice(0, 300)))
console.log('step: page ready')

const t0 = Date.now()
try {
  await page.goto('http://127.0.0.1:4179/?bench=calm&bench-quality=low', { waitUntil: 'load', timeout: 30000 })
  console.log('step: goto done in', Date.now() - t0, 'ms')
} catch (e) {
  console.log('goto failed:', String(e).slice(0, 200))
}

try {
  await page.waitForFunction(() => !!window.__DSH_BENCH_DONE__, { timeout: 60000 })
  console.log('step: bench runner started (done-promise exists) at', Date.now() - t0, 'ms')
} catch (e) {
  console.log('waitForFunction failed:', String(e).slice(0, 200))
}

try {
  const result = await page.evaluate(() => window.__DSH_BENCH_DONE__ && window.__DSH_BENCH_DONE__.promise)
  console.log('step: bench finished in', Date.now() - t0, 'ms')
  if (result) {
    console.log('frames:', result.frames, 'fps:', result.fps.avg.toFixed(1), 'p95:', result.frameMs.p95, 'hitches:', result.hitches.over33ms)
    console.log('drawCalls avg/max:', result.drawCalls.avg, '/', result.drawCalls.max)
    console.log('update p95:', result.updateMs.p95, 'render p95:', result.renderMs.p95)
  } else {
    console.log('result was nullish — bench did not start')
  }
} catch (e) {
  console.log('evaluate failed:', String(e).slice(0, 200))
}
await browser.close()
server.kill()
process.exit(0)
