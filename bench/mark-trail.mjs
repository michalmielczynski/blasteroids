// Read the spin-locator mark trail from the profile's LevelDB on disk
// (works while the renderer main thread is stuck; no CDP needed).
import { spawn } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import puppeteer from 'puppeteer-core'

const port = 4173
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome'
const CHROME_ARGS = [
  '--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--allow-unsafe-swiftshader', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
  '--force-device-scale-factor=1', '--window-size=800,450', '--no-first-run',
  '--no-default-browser-check', '--disable-extensions',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--max-frame-rate=60', '--hide-scrollbars',
]

function readTrail(profileDir) {
  try {
    const dir = profileDir + '/Local Storage/leveldb'
    const files = readdirSync(dir)
    let best = null
    for (const f of files) {
      try {
        const st = statSync(dir + '/' + f)
        if (st.size > 8 * 1024 * 1024) continue
        const buf = readFileSync(dir + '/' + f)
        const s = buf.toString('latin1')
        const idx = s.lastIndexOf('dsh_marktrail')
        if (idx !== -1) {
          const window = s.slice(idx, idx + 400)
          const m = window.match(/u[0-9]:\d+(?:,u[0-9]:\d+)*/g)
          if (m) {
            for (const cand of m) {
              const lastT = Number(cand.split(',').pop().split(':')[1])
              if (!best || lastT > best.t) best = { trail: cand, t: lastT }
            }
          }
        }
        const bidx = s.lastIndexOf('dsh_boot')
        if (bidx !== -1) {
          const window = s.slice(bidx, bidx + 120)
          const m = window.match(/boot[123]:\d+/g)
          if (m) {
            for (const cand of m) {
              const lastT = Number(cand.split(':')[1])
              if (!best || lastT > best.t) best = { trail: 'BOOT ' + cand, t: lastT }
            }
          }
        }
      } catch { /* skip file */ }
    }
    return best
  } catch {
    return null
  }
}

spawn('pkill', ['-f', 'vite preview --port ' + port], { stdio: 'ignore' })
await new Promise(r => setTimeout(r, 600))
const server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
  { cwd: process.cwd(), stdio: 'ignore', detached: true })
let profileDir = null
try {
  const t0 = Date.now()
  const ts = () => ((Date.now() - t0) / 1000).toFixed(0)
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch('http://127.0.0.1:' + port); if (r.status < 500) break } catch {}
    await new Promise(r => setTimeout(r, 250))
  }
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: true, args: CHROME_ARGS,
    userDataDir: '/tmp/puppeteer_dev_chrome_profile-marktrail',
  })
  profileDir = '/tmp/puppeteer_dev_chrome_profile-marktrail'
  const page = await browser.newPage()
  const tok = 'mt' + Date.now().toString(36)
  const url = 'http://127.0.0.1:' + port + '/?bench=busy&seed=1337&bench-quality=off&bench-token=' + tok
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
  console.log('t=' + ts() + 's goto done')

  let lastTrail = ''
  for (let k = 0; k < 80; k++) {
    await new Promise(r => setTimeout(r, 3000))
    const best = readTrail(profileDir)
    const hb = best ? Math.round(best.t / 1000) + 's' : '-'
    const trail = best ? best.trail : 'none'
    if (trail !== lastTrail) {
      console.log('t=' + ts() + 's pageHb=' + hb + ' trail=' + trail)
      lastTrail = trail
    }
    // done check via disk too (result key)
    try {
      const dir = profileDir + '/Local Storage/leveldb'
      for (const f of readdirSync(dir)) {
        const s = readFileSync(dir + '/' + f).toString('latin1')
        if (s.includes('dsh_bench_done') && s.includes(tok)) {
          console.log('t=' + ts() + 's DONE (disk) lastTrail=' + trail)
          await browser.close().catch(() => {})
          process.exit(0)
        }
      }
    } catch { /* profile not ready yet */ }
  }
  console.log('t=' + ts() + 's timeout waiting, lastTrail=' + lastTrail)
  await browser.close().catch(() => {})
} finally {
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
}
