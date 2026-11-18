#!/usr/bin/env node
// Stall probe: measures long frames, shader-program growth and draw calls while
// spawning entities through the game's own bench helpers (?debug=1 hook).
// Usage: node .stall-probe.mjs <url> [spawnPlan]
import puppeteer from 'puppeteer-core'

const URL = process.argv[2] || 'http://127.0.0.1:4331/'
const PLAN = process.argv[3] || 'aliens'

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/chromium',
  headless: 'new',
  args: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--allow-unsafe-swiftshader', '--no-sandbox', '--mute-audio', '--window-size=800,450']
})

const page = await browser.newPage()
await page.setViewport({ width: 800, height: 450 })

// Recorder installed before any game code runs.
await page.evaluateOnNewDocument(() => {
  window.__stalls = []
  window.__longTasks = []
  let last = performance.now()
  const tick = (t) => {
    const d = t - last
    last = t
    if (d > 20) window.__stalls.push({ d: Math.round(d), at: Math.round(t) })
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__longTasks.push({ d: Math.round(e.duration), at: Math.round(e.startTime) })
    }).observe({ entryTypes: ['longtask'] })
  } catch { /* longtask unsupported */ }
})

const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })

await page.goto(URL, { waitUntil: 'load', timeout: 30000 })
await new Promise((r) => setTimeout(r, 2500))

const snapshot = async () => page.evaluate(() => {
  const g = window.__game
  if (!g) return { error: 'no __game — did you load with ?debug=1' }
  let lights = 0
  let meshes = 0
  let materials = new Set()
  g.scene.traverse((o) => {
    if (o.isLight) lights++
    if (o.isMesh) { meshes++; if (o.material) materials.add(o.material.uuid) }
  })
  const info = g.renderer.info
  return {
    programs: info.programs ? info.programs.length : -1,
    calls: info.render.calls,
    triangles: info.render.triangles,
    geometries: info.memory.geometries,
    textures: info.memory.textures,
    lights,
    meshes,
    materials: materials.size
  }
})

const before = await snapshot()

// Start the game the way a player does.
await page.click('#welcome-screen').catch(() => {})
await new Promise((r) => setTimeout(r, 2500))
const afterStart = await snapshot()

const plan = {
  aliens: `for (let i = 0; i < 10; i++) g.benchSpawnAlien()`,
  alien1: `g.benchSpawnAlien()`,
  // Same 10 aliens, but every light they added is detached before the next
  // render, so the light-count signature stays at the baseline value. If the
  // stall disappears, shader recompilation caused by the light count is proven.
  aliens_nolight2: `const origAdd = g.scene.add.bind(g.scene);
    g.scene.add = (obj) => {
      if (obj && obj.traverse) obj.traverse((o) => { if (o.isPointLight && o.parent) o.parent.remove(o) });
      return origAdd(obj);
    };
    for (let i = 0; i < 10; i++) g.benchSpawnAlien();
    g.scene.add = origAdd`,
  aliens_nolight: `const base = 15;
    for (let i = 0; i < 10; i++) g.benchSpawnAlien();
    const extra = [];
    g.scene.traverse((o) => { if (o.isPointLight) extra.push(o) });
    extra.slice(base).forEach((l) => { if (l.parent) l.parent.remove(l) })`,
  asteroids: `g.benchSpawnAsteroid('large'); g.benchSpawnAsteroid('medium'); g.benchSpawnAsteroid('small')`,
  flock: `g.benchSpawnFlock('fighter', 8, 'spiral-tight')`,
  boss: `g.benchSpawnBoss ? g.benchSpawnBoss() : null`,
  // Replicates the player's worst case: the level-start spawn burst at wave 10.
  level10: `g.wave = 10; g.createAsteroids()`,
  level1: `g.createAsteroids()`,
  // Two consecutive level transitions: proves the stall does not grow with level.
  level10x2: `g.wave = 10; g.createAsteroids(); g.wave = 11; g.createAsteroids()`
}[PLAN]

let spawn = null
if (plan) {
  spawn = await page.evaluate((code) => {
    const g = window.__game
    window.__stalls.length = 0
    window.__longTasks.length = 0
    const fn = new Function('g', code)
    const t0 = performance.now()
    fn(g)
    return { ms: performance.now() - t0 }
  }, plan).catch((e) => ({ error: e.message.split('\n')[0] }))

  await new Promise((r) => setTimeout(r, 1500))
}

const afterSpawn = await snapshot().catch(() => ({ error: 'page died' }))
const stalls = await page.evaluate(() => window.__stalls.slice().sort((a, b) => b.d - a.d).slice(0, 8)).catch(() => [])
const longTasks = await page.evaluate(() => window.__longTasks.slice().sort((a, b) => b.d - a.d).slice(0, 8)).catch(() => [])

console.log(JSON.stringify({
  plan: PLAN,
  spawn,
  before,
  afterStart,
  afterSpawn,
  programDelta: (afterSpawn && afterStart && afterSpawn.programs >= 0) ? afterSpawn.programs - afterStart.programs : null,
  topStalls: stalls,
  topLongTasks: longTasks,
  errors: errors.slice(0, 5)
}, null, 2))

await browser.close().catch(() => {})
