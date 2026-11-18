import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4203', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions'],
})
const page = await browser.newPage()
await page.setViewport({ width: 800, height: 450 })
await page.goto('http://127.0.0.1:4203/?bench=off', { waitUntil: 'domcontentloaded', timeout: 30000 })
// find the renderer pid of this page (youngest)
const { execSync } = await import('node:child_process')
await new Promise((r) => setTimeout(r, 5000))
const out = execSync("ps -eo pid,etimes,args | grep 'chrome.*--type=renderer' | grep -v grep | sort -k2 -n | head -1").toString().trim()
const pid = out.split(' ')[0]
console.log('renderer pid:', pid)
const CLK = 100
const readStat = () => {
  const line = execSync('cat /proc/' + pid + '/stat').toString()
  const m = line.match(/\) .* (.*)$/)
  const f = m[1].split(' ')
  return parseInt(f[11], 10) + parseInt(f[12], 10)
}
let t0 = readStat()
const tStart = Date.now()
for (let i = 0; i < 4; i++) {
  await new Promise((r) => setTimeout(r, 3000))
  const v = readStat()
  const el = (Date.now() - tStart) / 1000
  console.log('main cpu over 3s:', ((100 * (v - t0)) / (CLK * 3)).toFixed(1) + '%')
  t0 = v
}
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
