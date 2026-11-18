// Timeline of when the game's rAF actually runs, sampled from a same-origin
// helper tab (works even while the game tab's CDP session is unresponsive).
import { chromium } from 'playwright'

const port = 4173
const url = `http://127.0.0.1:${port}/?bench=busy&seed=1337&bench-quality=off&bench-token=hbtl${Date.now().toString(36)}`

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: [
    '--headless=new',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--window-size=1280,960',
    '--max-frame-rate=60',
    '--hide-scrollbars',
    '--mute-audio',
    '--no-sandbox',
    '--disable-dev-shm-usage',
  ],
})

// helper tab: same origin, minimal content
const ctx = await browser.newContext({ viewport: { width: 1280, height: 960 } })
const helper = await ctx.newPage()
await helper.goto(`http://127.0.0.1:${port}/__nonexistent_hb_probe__.html`, { waitUntil: 'domcontentloaded' }).catch(() => {})

// game tab
const game = await ctx.newPage()
await game.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })

const t0 = Date.now()
let lastHb = null
let lastWall = Date.now()
console.log('started; polling heartbeat every 2s')

const seen = new Set()
for (let k = 0; k < 180; k++) {
  await new Promise(r => setTimeout(r, 2000))
  let hb = null
  try {
    hb = await helper.evaluate(() => localStorage.getItem('dsh_bench_hb'))
  } catch {}
  const done = await helper.evaluate(() => localStorage.getItem('dsh_bench_done')).catch(() => null)
  const wall = Math.round((Date.now() - t0) / 1000)
  if (hb) {
    const v = Number(hb)
    if (!seen.has(v)) {
      seen.add(v)
      const gap = lastHb !== null ? Math.round(v - lastHb) : 0
      const wallGap = Math.round(Date.now() - lastWall)
      console.log(`t=${wall}s hb=${Math.round(v)}ms dHb=${gap}ms dWall=${wallGap}ms`)
      lastHb = v
      lastWall = Date.now()
    } else {
      console.log(`t=${wall}s hb STALE (no rAF) dWall since last=${Math.round((Date.now() - lastWall) / 1000)}s`)
    }
  } else {
    console.log(`t=${wall}s no heartbeat yet`)
  }
  if (done) {
    console.log(`DONE at t=${wall}s`)
    break
  }
}
await browser.close().catch(() => {})
