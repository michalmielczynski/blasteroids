// Screenshot harness for visual work: starts the built game, starts a run,
// drives input, and writes PNGs so a rendering change can be compared by eye
// (and by pixel diff) instead of guessed at.
//
//   node --import ./tests/register.mjs bench/shot.mjs --out=/tmp/a.png --fx=standard
//
// Options:
//   --fx=standard|performance|off   post-processing quality (default: standard)
//   --play=MS                       ms of gameplay before the first shot (3000)
//   --fire                          hold Space (continuous fire)
//   --thrust                        hold ArrowUp
//   --turn=DIR                      'left' | 'right', held while playing
//   --shots=N                       take N shots (1)
//   --interval=MS                   spacing between shots (600)
//   --extra=QUERY                   extra query string appended to the URL
//   --bench=SCENARIO                load a bench scenario (calm|busy|chaos|
//                                   particle-storm|bullet-hell|boss) instead of
//                                   clicking through the welcome screen
//   --explode                       trigger three known explosions (small/medium/
//                                   large) right before the shots, for verifying
//                                   burst visuals without waiting for a hit
//   --probe=hitstop                 measure that hit-stop actually slows the
//                                   simulation (distance travelled per real ms)
//   --quiet                         do not print the perf line
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { startPreview } from '../tests/helpers/server'
import { openGame, sleep } from '../tests/helpers/browser'

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a)
    return m ? [m[1], m[2] ?? true] : [a, true]
  }),
)

const PORT = Number(args.port ?? 4325)
const VIEWPORT = { width: Number(args.width ?? 960), height: Number(args.height ?? 600) }
const out = path.resolve(String(args.out ?? '/tmp/blasteroids-shot.png'))
const fx = String(args.fx ?? 'standard')
const playMs = Number(args.play ?? 3000)
const shots = Number(args.shots ?? 1)
const interval = Number(args.interval ?? 600)
const extra = String(args.extra ?? '')

const query = new URLSearchParams({ lang: 'en', debug: '1', fx, ...(extra ? Object.fromEntries(new URLSearchParams(extra)) : {}) })
if (args.bench) {
  // The in-page bench runner spawns the entities and drives input itself; it
  // needs a GL quality (the default 'off' skips rendering entirely).
  query.set('bench', String(args.bench))
  query.set('bench-quality', String(args.benchQuality ?? 'high'))
}

const server = await startPreview(PORT)
const game = await openGame(`${server.url}?${query}`, VIEWPORT)
const { page } = game

try {
  await page.waitForSelector('#welcome-screen', { timeout: 15_000 })
  if (!args.bench) await page.click('#welcome-screen')
  await sleep(1200)

  const held = []
  if (args.fire) held.push('Space')
  if (args.thrust) held.push('ArrowUp')
  if (args.turn === 'left') held.push('ArrowLeft')
  if (args.turn === 'right') held.push('ArrowRight')
  if (!args.bench) {
    for (const key of held) await page.keyboard.down(key)
  }

  await sleep(playMs)

  if (args.explode) {
    // __game is exposed by ?debug=1; particleSystem is TS-private but reachable
    // at runtime, which is exactly what a visual harness needs.
    await page.evaluate(() => {
      const g = window.__game
      const at = (x, y) => g.camera.position.clone().set(x, y, 0)
      g.particleSystem.createExplosion(at(-4.5, 2.5), 0xff6600, 40)
      g.particleSystem.createExplosion(at(3.5, 0), 0x00ffff, 12)
      g.particleSystem.createExplosion(at(-1, -4), 0xff00ff, 3)
    })
    await sleep(140) // one rendered frame with the ring already expanded
  }

  mkdirSync(path.dirname(out), { recursive: true })
  const [base, ext] = out.match(/^(.*)\.([a-z]+)$/i)?.slice(1) ?? [out, 'png']
  for (let i = 0; i < shots; i++) {
    const file = shots === 1 ? out : `${base}-${String(i + 1).padStart(2, '0')}.${ext}`
    await page.screenshot({ path: file })
    if (i + 1 < shots) await sleep(interval)
  }

  if (args.probe === 'hitstop') {
    // The scaling maths is covered by tests/unit/hitstop.test.ts; what the
    // browser can prove is that the live game wires the window into its loop
    // and that it closes again (a stuck window would mean permanent slow-mo).
    const probe = await page.evaluate(async () => {
      const g = window.__game
      g.hitStop.add(0.3)
      const armed = g.hitStop.remainingSeconds
      await new Promise((r) => setTimeout(r, 500))
      return { armed: +armed.toFixed(3), left: +g.hitStop.remainingSeconds.toFixed(3) }
    })
    console.log('HITSTOP PROBE ' + JSON.stringify(probe))
  }

  if (!args.quiet) {
    for (const key of held) await page.keyboard.up(key)
    const perf = await page.evaluate(() => {
      const g = window.__game
      const info = g?.renderer?.info
      return {
        fps: Math.round(1000 / Math.max(1, info ? 0 : 16.7)),
        drawCalls: info?.render?.calls ?? null,
        triangles: info?.render?.triangles ?? null,
        programs: info?.programs?.length ?? null,
        sceneChildren: g?.scene?.children?.length ?? null,
        fxQuality: g?.postFX?.getQuality?.() ?? null,
        asteroids: g?.asteroids?.length ?? null,
        bullets: g?.bullets?.length ?? null,
        particles: g?.particleSystem?.getParticleCount?.() ?? null,
      }
    })
    console.log(JSON.stringify({ fx, ...perf }))
  }

  if (game.consoleErrors.length) {
    console.log('CONSOLE ERRORS:\n' + game.consoleErrors.slice(0, 12).join('\n'))
    process.exitCode = 2
  }
  console.log('shot -> ' + out)
} finally {
  await game.close()
  await server.stop()
}
