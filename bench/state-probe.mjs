import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'
const server = spawn('npx', ['vite', 'preview', '--port', '4182', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 300000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--max-frame-rate=60'],
})
// helper tab FIRST (stays background), game tab LAST (foreground)
const helper = await browser.newPage()
await helper.setViewport({ width: 320, height: 200 })
await helper.goto('http://127.0.0.1:4182/?bench=off', { waitUntil: 'domcontentloaded', timeout: 30000 })
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
await game.goto('http://127.0.0.1:4182/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 60000 })
// poll state from helper
for (let i = 0; i < 20; i++) {
  await new Promise((r) => setTimeout(r, 15000))
  const st = await helper.evaluate(() => ({
    done: localStorage.getItem('dsh_bench_done'),
    hb: localStorage.getItem('dsh_bench_hb'),
    now: Math.round(performance.now()),
    resLen: (localStorage.getItem('dsh_bench_result') || '').length,
  }))
  console.log('t=' + (i + 1) * 15 + 's', JSON.stringify(st))
  if (st.done === '1') { console.log('DONE AT ' + (i + 1) * 15 + 's'); break }
}
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
