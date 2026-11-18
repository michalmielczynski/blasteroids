import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const server = spawn('npx', ['vite', 'preview', '--port', '4207', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 2500))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 60000,
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run', '--disable-extensions',
    '--js-flags=--trace-gc'],
})
const game = await browser.newPage()
await game.setViewport({ width: 800, height: 450 })
let gcLines = []
game.on('console', (msg) => {
  const t = msg.text()
  if (t.includes('Scavenge') || t.includes('Marking') || t.includes(' GC ') || t.startsWith('[') && t.includes('ms')) gcLines.push(t)
})
await game.goto('http://127.0.0.1:4207/?bench=calm&seed=1337&bench-quality=off', { waitUntil: 'domcontentloaded', timeout: 60000 })
console.log('running bench 35s with --trace-gc...')
await new Promise((r) => setTimeout(r, 35000))
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
console.log('gc lines captured:', gcLines.length)
const scavenges = gcLines.filter((l) => l.includes('Scavenge'))
console.log('scavenges:', scavenges.length)
if (scavenges.length) {
  console.log('first 10:'); scavenges.slice(0, 10).forEach((l) => console.log(' ', l))
  console.log('last 5:'); scavenges.slice(-5).forEach((l) => console.log(' ', l))
}
process.exit(0)
