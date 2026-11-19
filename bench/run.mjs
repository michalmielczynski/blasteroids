#!/usr/bin/env node
/**
 * Blasteroids benchmark driver (single-tab, headless Chrome + SwiftShader).
 *
 * Environment notes (learned the hard way):
 *  - The page must be the ONLY tab: extra tabs make the game tab occluded,
 *    which throttles requestAnimationFrame to ~0.5Hz.
 *  - No --disable-frame-rate-limit: uncapped rAF starves CDP events.
 *  - While the benchmark runs, the page main thread is 100% busy
 *    (back-to-back frames). The in-game runner stops the game loop once
 *    the report is published (stopBenchLoop), which is when CDP calls
 *    (waitForFunction/evaluate) finally get through.
 *  - requestFullscreen() must be skipped in bench mode (Game.startGame):
 *    it puts the headless page into a hidden state.
 *
 * Result channel: localStorage (dsh_bench_done / dsh_bench_result),
 * written by the in-game BenchmarkRunner.finish().
 *
 * Usage:
 *   node bench/run.mjs <scenario> [--seed N] [--rounds N] [--size WxH]
 *                       [--quality off|low|high] [--port N] [--no-build]
 *   node bench/run.mjs --all [...]
 *   node bench/run.mjs --list
 *
 * Quality: off (default) skips GL render — pure-JS benchmark (deterministic,
 * fast). low = full frames without MSAA. high = native quality.
 */
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const RESULTS = path.join(__dirname, 'results')

const argv = process.argv.slice(2)
function flag(name, def = undefined) {
  const i = argv.indexOf('--' + name)
  if (i === -1) return def
  return argv[i + 1]
}
const has = (name) => argv.includes('--' + name)
const seeds = flag('seed', '1337')
const rounds = parseInt(flag('rounds', '1'), 10)
const sizeArg = flag('size', '800x450')
const [width, height] = sizeArg.split('x').map((n) => parseInt(n, 10))
const quality = flag('quality', 'off')
// Post-processing quality for the GL rounds ('' = the game's own default).
const fx = flag('fx', '')
const port = parseInt(flag('port', '4173'), 10)
const noBuild = has('no-build')
const doList = has('list')
const all = has('all')
const scenarioArgs = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--seed' && argv[i - 1] !== '--rounds' && argv[i - 1] !== '--size' && argv[i - 1] !== '--quality' && argv[i - 1] !== '--port')

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome'
const CHROME_ARGS = [
  '--headless=new',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--allow-unsafe-swiftshader',
  '--mute-audio',
  '--autoplay-policy=no-user-gesture-required',
  '--force-device-scale-factor=1',
  '--window-size=' + width + ',' + height,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--max-frame-rate=60',
  '--hide-scrollbars',
]

async function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    p.on('close', (code) => {
      if (code === 0) resolve({ out, err })
      else reject(new Error(cmd + ' ' + args.join(' ') + ' exited ' + code + '\n' + err.slice(-2000)))
    })
  })
}

async function waitPort(url, ms = 30000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    try {
      const res = await fetch(url)
      if (res.status < 500) return
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('preview server did not come up at ' + url)
}

let puppeteer
try {
  puppeteer = await import('puppeteer-core')
} catch {
  console.error('puppeteer-core is not installed. Run: npm i -D puppeteer-core')
  process.exit(1)
}

async function gitShort() {
  try {
    const { out } = await run('git', ['rev-parse', '--short', 'HEAD'])
    return out.trim()
  } catch {
    return 'nogit'
  }
}

// Block non-localhost requests (Google Fonts etc.): flaky external network
// can hang navigation; the game falls back to system fonts.
async function blockExternal(page) {
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    const u = req.url()
    if (u.startsWith('http://127.0.0.1:') || u.startsWith('http://localhost:') || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('file:')) {
      req.continue()
    } else {
      req.abort()
    }
  })
}

async function runScenario(browser, scenario, seed, round) {
  const base = 'http://127.0.0.1:' + port
  const gamePage = await browser.newPage()
  await gamePage.setViewport({ width, height })
  await blockExternal(gamePage)
  await gamePage.evaluateOnNewDocument(() => {
    console.log = () => {}
    console.info = () => {}
    console.warn = () => {}
    console.debug = () => {}
    console.group = () => {}
    console.groupEnd = () => {}
  })
  const pageErrors = []
  gamePage.on('pageerror', (e) => pageErrors.push(String(e)))
  const pageConsole = []
  gamePage.on('console', (msg) => {
    const t = msg.type()
    if (t === 'error' || t === 'warning') {
      pageConsole.push('[' + t + '] ' + msg.text())
      if (pageConsole.length > 40) pageConsole.shift()
    }
  })

  // Unique per-run token: a stale done flag from a previous scenario
  // (localStorage persists across scenarios in one browser session) must not match.
  const token = scenario + ':' + seed + ':r' + round + ':' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  const url = base + '/?bench=' + encodeURIComponent(scenario) + '&seed=' + seed + '&bench-quality=' + quality + (fx ? '&fx=' + encodeURIComponent(fx) : '') + '&bench-token=' + encodeURIComponent(token)
  const t0 = Date.now()
  let result = null
  // Diagnostic timeline: sample the heartbeat (page rAF activity) + page clock
  // every second while the scenario runs. Reveals where wall time goes.
  let stopTl = false
  const _tl = (async () => {
    let lastHb = null
    while (!result && !stopTl) {
      await new Promise((r) => setTimeout(r, 1000))
      try {
        const s = await gamePage.evaluate(() => ({
          hb: localStorage.getItem('dsh_bench_hb'),
          pn: performance.now(),
        }))
        const wall = Math.round((Date.now() - t0) / 1000)
        if (s.hb) {
          const v = Number(s.hb)
          if (lastHb === null) console.log('[bench] t=' + wall + 's hb FIRST=' + Math.round(v / 1000) + 's')
          else if (v !== lastHb) console.log('[bench] t=' + wall + 's hb ' + Math.round(lastHb / 1000) + 's -> ' + Math.round(v / 1000) + 's')
          lastHb = v
        } else if (wall === 5 || wall === 30) {
          console.log('[bench] t=' + wall + 's hb=- (no frames yet) pn=' + Math.round(s.pn / 1000) + 's')
        }
      } catch { /* probe busy - fine */ }
    }
  })()
  try {
    console.log('[bench] game navigating: ' + url)
    await gamePage.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    console.log('[bench] game page loaded')

    // Two-phase wait: the headless frame scheduler can stall for minutes
    // (machine contention starves the SwiftShader GPU process), delaying the
    // bench auto-start; once the bench starts it takes ~24s of frames. Wait
    // for the first heartbeat first (generous timeout), then for completion.
    try {
      await gamePage.waitForFunction(
        () => localStorage.getItem('dsh_bench_hb') !== null,
        { timeout: 600_000, polling: 1000 }
      )
      await gamePage.waitForFunction(
        (tok) => localStorage.getItem('dsh_bench_done') === tok,
        { timeout: 300_000, polling: 500 },
        token
      )
    } catch (waitErr) {
      // Diagnostics: was the runner still alive, and why did it stop signaling?
      try {
        const diag = await gamePage.evaluate(() => {
          const keys = {}
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i)
            keys[k] = (localStorage.getItem(k) || '').slice(0, 100)
          }
          return keys
        })
        console.log('[bench] diag localStorage: ' + JSON.stringify(diag))
      } catch (e2) {
        console.log('[bench] diag evaluate failed: ' + e2.message + ' (main thread hung)')
      }
      if (pageErrors.length) console.log('[bench] diag page errors: ' + pageErrors.slice(0, 3).join(' | '))
      if (pageConsole.length) console.log('[bench] diag console: ' + pageConsole.slice(0, 6).join(' | '))
      throw waitErr
    }
    result = await gamePage.evaluate(() => {
      const raw = localStorage.getItem('dsh_bench_result')
      return raw ? JSON.parse(raw) : null
    })
    if (!result) throw new Error('no bench result in localStorage')
    if (result.bench === 'error') throw new Error('bench error: ' + JSON.stringify(result))
    const bulletDiag = await gamePage.evaluate(() => window.__BULLET_DIAG__ || null)
    if (bulletDiag) console.log('[bench] BULLET_DIAG: ' + JSON.stringify(bulletDiag).slice(0, 2500))

    const rev = await gitShort()
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const fname = scenario + '__' + rev + '__r' + round + '__' + stamp + '.json'
    await mkdir(RESULTS, { recursive: true })
    const text = JSON.stringify(result, null, 2)
    await writeFile(path.join(RESULTS, fname), text)
    await writeFile(path.join(RESULTS, scenario + '.latest.json'), text)

    const s = result
    console.log(
      '[bench] ' + scenario + ' r' + round + ' (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)' +
      ' frames=' + s.frames +
      ' fps=' + s.fps.avg.toFixed(1) +
      ' frameMs p50=' + s.frameMs.p50.toFixed(1) +
      ' p95=' + s.frameMs.p95.toFixed(1) +
      ' p99=' + s.frameMs.p99.toFixed(1) +
      ' hitches>33ms=' + s.hitches.over33ms +
      ' update p50=' + s.updateMs.p50.toFixed(1) +
      ' p95=' + s.updateMs.p95.toFixed(1) +
      ' render p95=' + s.renderMs.p95.toFixed(1) +
      ' callback p95=' + (s.callbackMs ? s.callbackMs.p95.toFixed(1) : '?') +
      ' reflow p95=' + (s.reflowMs ? s.reflowMs.p95.toFixed(1) : '?') +
      ' drawCalls=' + s.drawCalls.avg.toFixed(0) +
      ' -> ' + fname
    )
    if (pageErrors.length) console.log('[bench] page errors: ' + pageErrors.slice(0, 3).join(' | '))
    return result
  } finally {
    stopTl = true
    await gamePage.close().catch(() => {})
  }
}

let scenarios = scenarioArgs.filter((s) => s !== 'all')
if (all) scenarios = []

if (!noBuild) {
  console.log('[bench] building...')
  await run('npm', ['run', 'build'])
}

console.log('[bench] starting vite preview on port ' + port + '...')
spawn('pkill', ['-f', 'vite preview --port ' + port], { stdio: 'ignore' }).on('close', () => {})
await new Promise((r) => setTimeout(r, 600))
const server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
  cwd: ROOT,
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
})
let serverOut = ''
server.stdout.on('data', (d) => (serverOut += d))
server.stderr.on('data', (d) => (serverOut += d))

let exitCode = 0
try {
  await waitPort('http://127.0.0.1:' + port)
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: CHROME_ARGS, protocolTimeout: 300_000 })
  try {
    if (scenarios.length === 0) {
      const page = await browser.newPage()
      await blockExternal(page)
      await page.goto('http://127.0.0.1:' + port + '/?bench=list', { waitUntil: 'domcontentloaded', timeout: 30_000 })
      await page.waitForFunction(() => !!window.__DSH_BENCH_DONE__, { timeout: 30_000 })
      const list = await page.evaluate(() => window.__DSH_BENCH_DONE__.promise)
      await page.close()
      scenarios = list.scenarios
      if (doList) {
        console.log(JSON.stringify(scenarios, null, 2))
        process.exit(0)
      }
    }
    for (const scenario of scenarios) {
      for (let round = 1; round <= rounds; round++) {
        await runScenario(browser, scenario, seeds, round)
      }
    }
  } finally {
    await browser.close()
  }
} catch (e) {
  console.error('[bench] FAILED: ' + (e && e.message ? e.message : e))
  if (serverOut) console.error('[bench] server output tail:\n' + serverOut.slice(-1500))
  exitCode = 1
} finally {
  try { process.kill(-server.pid, 'SIGTERM') } catch { try { server.kill('SIGTERM') } catch {} }
}
process.exit(exitCode)
