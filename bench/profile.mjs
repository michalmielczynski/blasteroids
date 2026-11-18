import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4202', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 300000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--max-frame-rate=60', '--hide-scrollbars'],
})
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
await game.goto('http://127.0.0.1:4202/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 60000 })
const cdp = await game.createCDPSession()
console.log('starting profiler (queued until main thread frees)...')
await cdp.send('Profiler.enable')
await cdp.send('Profiler.start', { samplesPerSecond: 200 })
console.log('profiler running for 20s...')
await new Promise((r) => setTimeout(r, 20000))
const { profile } = await cdp.send('Profiler.stop')
console.log('profile stopped, nodes:', profile.nodes.length, 'samples:', profile.samples.length)

// aggregate self time per function
const nodeById = new Map(profile.nodes.map((n) => [n.id, n]))
const agg = new Map()
let total = 0
for (let i = 0; i < profile.samples.length; i++) {
  const node = nodeById.get(profile.samples[i])
  if (!node) continue
  const cf = node.callFrame
  const name = cf.functionName || '(anon)'
  const url = (cf.url || '').slice(-40)
  const key = name + (url.includes('index-') ? ' [bundle]' : url ? ' [' + url + ']' : '')
  agg.set(key, (agg.get(key) || 0) + 1)
  total++
}
console.log('total samples:', total)
const top = [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)
for (const [k, v] of top) console.log(String(Math.round((100 * v) / total)).padStart(4) + '%  ' + k)
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
