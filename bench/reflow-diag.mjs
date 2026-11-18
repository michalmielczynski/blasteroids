import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'
const server = spawn('npx', ['vite', 'preview', '--port', '4211', '--strictPort', '--host', '127.0.0.1'], { cwd: process.cwd(), stdio: 'ignore', detached: true })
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
await page.goto('http://127.0.0.1:4211/?bench=off', { waitUntil: 'domcontentloaded', timeout: 30000 })
await new Promise((r) => setTimeout(r, 4000))
const res = await page.evaluate(() => {
  const t = (fn) => { const a = performance.now(); fn(); return performance.now() - a }
  // 1: pure forced reflow, no changes
  const pure = Math.round(t(() => void document.body.offsetHeight) * 100) / 100
  // 2: change welcome pilot text then reflow
  const el = document.getElementById('welcome-pilot') || document.body.firstElementChild
  const before = el ? el.textContent : ''
  const mutate = t(() => { el.textContent = 'TESTPILOT' + Date.now() })
  const afterMutate = Math.round(t(() => void document.body.offsetHeight) * 100) / 100
  // 3: second reflow without change (should be clean)
  const second = Math.round(t(() => void document.body.offsetHeight) * 100) / 100
  el.textContent = before
  // 4: count total DOM nodes
  const nodes = document.querySelectorAll('*').length
  return { pure, mutate: Math.round(mutate * 100) / 100, afterMutate, second, nodes, tag: el ? el.tagName + '.' + el.className : 'none' }
})
console.log('reflow diag:', JSON.stringify(res, null, 1))
await browser.close()
try { process.kill(-server.pid, 'SIGKILL') } catch {}
process.exit(0)
