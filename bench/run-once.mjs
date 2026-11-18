// one-shot: run a single scenario with an extra query param (bisecting)
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import puppeteer from 'puppeteer-core'

const scenario = process.argv[2] || 'calm'
const extra = process.argv[3] || ''
const width = 800, height = 450, port = 4180
const ROOT = process.cwd()
const RESULTS = path.resolve('bench/results')

const CHROME_ARGS = ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
  '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1',
  '--window-size=' + width + ',' + height, '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--max-frame-rate=60', '--hide-scrollbars']

spawn('pkill', ['-f', 'vite preview --port ' + port], { stdio: 'ignore' }).on('close', () => {})
await new Promise((r) => setTimeout(r, 600))
const server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore', detached: true })
const t0 = Date.now()
while (Date.now() - t0 < 30000) {
  try { if ((await fetch('http://127.0.0.1:' + port)).status < 500) break } catch {}
  await new Promise((r) => setTimeout(r, 250))
}
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: CHROME_ARGS, protocolTimeout: 300000 })
let exitCode = 0
try {
  const gamePage = await browser.newPage()
  await gamePage.setViewport({ width, height })
  await gamePage.evaluateOnNewDocument(() => {
    console.log = () => {}; console.info = () => {}; console.warn = () => {}; console.debug = () => {}
    console.group = () => {}; console.groupEnd = () => {}
  })
  const url = 'http://127.0.0.1:' + port + '/?bench=' + encodeURIComponent(scenario) + '&seed=1337&bench-quality=off' + extra
  await gamePage.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await gamePage.waitForFunction(() => localStorage.getItem('dsh_bench_done') === '1', { timeout: 240000, polling: 500 })
  const result = await gamePage.evaluate(() => JSON.parse(localStorage.getItem('dsh_bench_result') || 'null'))
  if (!result) throw new Error('no result')
  await writeFile(path.join(RESULTS, scenario + '__bisect' + (extra ? extra : '') + '.json'), JSON.stringify(result, null, 2))
  console.log('[bisect] ' + scenario + extra)
  console.log('  frameMs p50=' + result.frameMs.p50.toFixed(1) + ' p95=' + result.frameMs.p95.toFixed(1) + '  frames=' + result.frames)
  console.log('  updateMs p50=' + result.updateMs.p50.toFixed(1) + ' p95=' + result.updateMs.p95.toFixed(1))
  console.log('  callbackMs p50=' + (result.callbackMs ? result.callbackMs.p50.toFixed(1) : '?') + ' p95=' + (result.callbackMs ? result.callbackMs.p95.toFixed(1) : '?'))
  console.log('  reflowMs p50=' + (result.reflowMs ? result.reflowMs.p50.toFixed(1) : '?') + ' p95=' + (result.reflowMs ? result.reflowMs.p95.toFixed(1) : '?'))
  await gamePage.close()
} catch (e) {
  console.error('[bisect] FAILED: ' + e.message)
  exitCode = 1
} finally {
  await browser.close()
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
}
process.exit(exitCode)
