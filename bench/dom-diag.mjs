import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'
const server = spawn('npx', ['vite', 'preview', '--port', '4212', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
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
// Inject DOM diagnostics: sample every 2s during the game, publish to localStorage
await game.evaluateOnNewDocument(() => {
  const results = []
  const t = (fn) => { const a = performance.now(); fn(); return performance.now() - a }
  setInterval(() => {
    try {
      if (!document.getElementById('hud-score') && !document.querySelector('[id*=score]')) return
      const scoreEl = document.querySelector('#hud-score, [id*=score]')
      const activeEl = document.querySelector('#hud-active-effects, [id*=active]')
      const r = {
        nodes: document.querySelectorAll('*').length,
        pureReflow: t(() => void document.body.offsetHeight),
      }
      if (scoreEl) {
        const before = scoreEl.textContent
        t(() => { scoreEl.textContent = 'X' + Date.now() })
        r.scoreReflow = t(() => void document.body.offsetHeight)
        scoreEl.textContent = before
      }
      if (activeEl) {
        r.activeChildren = activeEl.children.length
        r.activeHTMLlen = activeEl.innerHTML.length
        t(() => { activeEl.innerHTML = activeEl.innerHTML + '<div>x</div>' })
        r.activeReflow = t(() => void document.body.offsetHeight)
        t(() => { activeEl.lastElementChild?.remove() })
      }
      // list of top-level children with counts of animated/hidden
      const top = []
      for (const c of document.body.children) top.push(c.tagName + (c.id ? '#' + c.id : ''))
      r.top = top
      results.push(r)
      localStorage.setItem('dom_diag', JSON.stringify(results))
    } catch (e) { localStorage.setItem('dom_diag_err', String(e)) }
  }, 2500)
})
await game.goto('http://127.0.0.1:4212/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 60000 })
console.log('bench running (40s)...')
await game.waitForFunction(() => localStorage.getItem('dsh_bench_done') === '1', { timeout: 120000, polling: 500 })
const diag = await game.evaluate(() => localStorage.getItem('dom_diag'))
console.log(diag)
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
