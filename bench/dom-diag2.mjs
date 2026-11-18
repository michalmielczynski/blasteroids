import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'
const server = spawn('npx', ['vite', 'preview', '--port', '4213', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 300000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--max-frame-rate=60'],
})
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
await game.evaluateOnNewDocument(() => {
  const results = []
  setInterval(() => {
    try {
      const r = {
        t: Math.round(performance.now() / 1000),
        nodes: document.querySelectorAll('*').length,
        top: []
      }
      for (const c of document.body.children) {
        r.top.push(c.tagName + (c.id ? '#' + c.id : '') + ':' + c.querySelectorAll('*').length)
      }
      results.push(r)
      localStorage.setItem('dom_diag', JSON.stringify(results))
    } catch (e) { localStorage.setItem('dom_diag_err', String(e)) }
  }, 5000)
})
await game.goto('http://127.0.0.1:4213/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 60000 })
console.log('bench running...')
await game.waitForFunction(() => localStorage.getItem('dsh_bench_done') === '1', { timeout: 120000, polling: 500 })
const diag = await game.evaluate(() => localStorage.getItem('dom_diag'))
console.log(diag)
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
