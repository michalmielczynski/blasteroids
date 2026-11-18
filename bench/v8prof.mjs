import { spawn } from 'node:child_process'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'

const UDATA = path.join(process.cwd(), 'bench', 'v8-u-data')
try { rmSync(UDATA, { recursive: true, force: true }) } catch {}

const server = spawn('npx', ['vite', 'preview', '--port', '4205', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  userDataDir: UDATA,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--max-frame-rate=60',
    '--js-flags=--prof --profile-gc'],
})
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
await game.goto('http://127.0.0.1:4205/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 60000 })
console.log('game running for 25s (v8 --prof active)...')
await new Promise((r) => setTimeout(r, 25000))
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}

// find and dump the v8 prof log
const files = readdirSync(UDATA).filter((f) => f.startsWith('isolated-') && f.endsWith('.log'))
console.log('prof files:', files)
for (const f of files) {
  const txt = readFileSync(path.join(UDATA, f), 'utf8')
  const lines = txt.split('\n')
  console.log('=== ' + f + ' lines=' + lines.length + ' ===')
  // GC events
  let gcCount = 0, gcTotal = 0
  for (const l of lines) {
    if (l.startsWith('# gc start')) gcCount++
  }
  console.log('gc start markers:', gcCount)
  // aggregate by function name (ignore address columns)
  const agg = new Map()
  for (const l of lines) {
    if (l.startsWith('//') || l.startsWith('#')) continue
    const m = l.match(/^(0x[0-9a-f]+)\s+(\d+)\s+\((.+?)\)\s+(\d+)\s+(.*)$/)
    if (!m) continue
    const count = parseInt(m[4], 10)
    const file = m[3].split('/').pop()
    const fn = m[5] || '(anon)'
    const key = fn + '  [' + file + ']'
    agg.set(key, (agg.get(key) || 0) + count)
  }
  let total = 0
  for (const v of agg.values()) total += v
  console.log('total samples:', total)
  const top = [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)
  for (const [k, v] of top) console.log(String(Math.round((100 * v) / total)).padStart(4) + '%  ' + k)
}
process.exit(0)
