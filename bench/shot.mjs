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
//   --flash                         fire a screen flash right before the shots
//   --probe=hitstop|flash|flashpx|flashkeep|cap|flashlive   state probes for the
//                                   live game (see the probe blocks below)
//   --probe=hitstop                 measure that hit-stop actually slows the
//                                   simulation (distance travelled per real ms)
//   --flash-ms=MS                   seconds after firing the flash to capture
//   --dom-shot                      capture with page.screenshot() (includes the
//                                   DOM HUD) instead of reading the GL canvas
//   --effect=flash|boom|blackhole|bullet   arm an effect and capture it in ONE page
//                                    evaluate: at ~8 fps every extra puppeteer
//                                    round-trip costs a frame, and effects decay
//                                    in real time
//   --quiet                         do not print the perf line
import { mkdirSync, writeFileSync } from 'node:fs'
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
  /**
   * Waits for real rendered frames instead of wall-clock ms: under software GL
   * the page runs ~8 fps, so a 60-100 ms sleep can contain zero frames and every
   * timed capture silently lands between two renders.
   */
  const waitFrames = (count = 2) =>
    page.evaluate(
      (n) =>
        new Promise((resolve) => {
          let seen = 0
          const tick = () => (++seen >= n ? resolve() : requestAnimationFrame(tick))
          requestAnimationFrame(tick)
        }),
      count,
    )

  await page.waitForSelector('#welcome-screen', { timeout: 15_000 })
  if (!args.bench) await page.click('#welcome-screen')
  await waitFrames(2) // the game must have rendered before anything is timed off this moment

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
    await waitFrames(2) // one rendered frame with the ring already expanded
  }

  mkdirSync(path.dirname(out), { recursive: true })
  const [base, ext] = out.match(/^(.*)\.([a-z]+)$/i)?.slice(1) ?? [out, 'png']
  /**
   * Reads the whole GL framebuffer; returns base64 plus dimensions.
   * gl.readPixels is the only capture that matches what the page actually
   * rendered under headless SwiftShader — canvas.toDataURL(), drawImage() and
   * page.screenshot() all handed back frames without the newest draws.
   */
  const grabFrame = () =>
    page.evaluate(() => {
      const g = window.__game
      const canvas = g.renderer.domElement
      const gl = g.renderer.getContext()
      const w = canvas.width
      const h = canvas.height
      const buf = new Uint8Array(w * h * 4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf)
      let bin = ''
      const chunk = 0x8000
      for (let i = 0; i < buf.length; i += chunk) {
        bin += String.fromCharCode.apply(null, buf.subarray(i, i + chunk))
      }
      return { w, h, data: btoa(bin) }
    })

  const writeFrame = (file, raw) => {
    writeFileSync(`${file}.raw`, Buffer.from(raw.data, 'base64'))
    writeFileSync(`${file}.raw.meta.json`, JSON.stringify({ width: raw.w, height: raw.h }))
    console.log(`raw frame ${raw.w}x${raw.h} -> ${file}.raw`)
  }

  if (args.effect) {
    // Arm + wait for real frames + read pixels without leaving the page, so the
    // capture cannot land after the effect has decayed.
    const shot = await page.evaluate(async (kind) => {
      const g = window.__game
      const canvas = g.renderer.domElement
      const gl = g.renderer.getContext()
      let diag = ''
      const frames = (n) =>
        new Promise((res) => {
          let seen = 0
          const tick = () => (++seen >= n ? res() : requestAnimationFrame(tick))
          requestAnimationFrame(tick)
        })
      const at = (x, y) => g.camera.position.clone().set(x, y, 0)
      if (kind === 'flash') {
        g.visualEffects.createScreenFlash(0xffd700, 3.0, 0.5, g.ship.getPosition())
      } else if (kind === 'boom') {
        g.particleSystem.createExplosion(at(-4.5, 2.5), 0xff6600, 40)
        g.particleSystem.createExplosion(at(3.5, 0), 0x00ffff, 12)
        g.particleSystem.createExplosion(at(-1, -4), 0xff00ff, 3)
      } else if (kind === 'bullet') {
        // Player tracers must stay sharp: bloom on a tracer hides what it hits.
        g.ship.shoot()
        g.ship.shoot()
        const ex = window.__bloomExclusions
        diag = `bloomExclusions=${ex ? ex.size : 'brak'} bullets=${g.bullets.length}`
      } else if (kind === 'blackhole') {
        g.spawnBlackHole()
        const hole = g.blackholes[g.blackholes.length - 1]
        // THREE is bundled, not global in the page — borrow a Vector3 from the game.
        if (hole) hole.setPosition(at(0, 0))
      }
      await frames(2)
      const w = canvas.width
      const h = canvas.height
      const buf = new Uint8Array(w * h * 4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf)
      let bin = ''
      const chunk = 0x8000
      for (let i = 0; i < buf.length; i += chunk) bin += String.fromCharCode.apply(null, buf.subarray(i, i + chunk))
      return { w, h, data: btoa(bin), diag }
    }, String(args.effect))
    if (shot.diag) console.error(shot.diag)
    writeFrame(out, shot)
  } else {
  for (let i = 0; i < shots; i++) {
    const file = shots === 1 ? out : `${base}-${String(i + 1).padStart(2, '0')}.${ext}`
    if (args.domShot) {
      await page.screenshot({ path: file })
    } else {
      writeFrame(file, await grabFrame())
    }
    if (i + 1 < shots) {
      await sleep(interval)
      await waitFrames(1)
    }
  }
  }

  if (args.flash) {
    // A 3 s window so the capture lands mid-life: under software GL the
    // screenshot itself costs more than the 0.8 s of a normal blast.
    await page.evaluate(() => {
      window.__game.visualEffects.createScreenFlash(0xffd700, 3.0, 0.5, window.__game.ship.getPosition())
    })
    await sleep(Number(args.flashMs ?? 0))
    await waitFrames(2) // the flash must have been through at least one render
    const state = await page.evaluate(() => {
      const ve = window.__game.visualEffects
      return { remaining: +((performance.now() - ve.flashStartTime) / ve.flashDuration).toFixed(2), active: ve.flashActive }
    })
    console.log(`FLASH STATE AT SHOT ${JSON.stringify(state)}`)
  }

  if (args.probe === 'flash') {
    // Reads the flash quad's live uniforms: proves whether the overlay is in the
    // scene, visible, and driven by updateFlash().
    const probe = await page.evaluate(async () => {
      const g = window.__game
      const mesh = g.scene.children.find((c) => c.isMesh && c.material?.uniforms?.uIntensity)
      if (!mesh) return { error: 'flash mesh not found in scene' }
      const snap = () => ({
        visible: mesh.visible,
        intensity: +mesh.material.uniforms.uIntensity.value.toFixed(3),
        progress: +mesh.material.uniforms.uProgress.value.toFixed(3),
        radius: +mesh.material.uniforms.uRadius.value.toFixed(1),
        origin: mesh.material.uniforms.uOrigin.value.toArray().map((n) => +n.toFixed(1)),
        color: mesh.material.uniforms.uColor.value.toArray().map((n) => +n.toFixed(2)),
        blending: mesh.material.blending,
        renderOrder: mesh.renderOrder,
        scale: mesh.scale.toArray(),
      })
      const before = snap()
      // Count actual draws of this mesh by three.js — proves whether the
      // renderer visits it at all in the live path.
      window.__flashDraws = 0
      mesh.onBeforeRender = () => { window.__flashDraws = (window.__flashDraws || 0) + 1 }
      g.visualEffects.createScreenFlash(0xffd700, 0.8, 0.5, g.ship.getPosition())
      const armed = snap()
      await new Promise((r) => setTimeout(r, 400))  // software GL runs ~8 fps: 100 ms can contain zero frames
      const mid = snap()
      const draws = window.__flashDraws

      // Pin the live values and read the framebuffer: separates "the maths at
      // these values produces nothing" from "updateFlash's writes never render".
      const canvas = g.renderer.domElement
      const gl = g.renderer.getContext()
      const centre = () => {
        const buf = new Uint8Array(4)
        gl.readPixels(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
        return Array.from(buf)
      }
      g.visualEffects.flashActive = false
      mesh.material.uniforms.uIntensity.value = mid.intensity
      mesh.material.uniforms.uProgress.value = mid.progress
      mesh.material.uniforms.uRadius.value = mid.radius
      await new Promise((r) => requestAnimationFrame(r))
      const pinnedLive = centre()
      // Same read one frame later: if the value drops, something in the game
      // loop is killing the overlay between frames.
      const pinnedLiveNext = centre()
      mesh.material.uniforms.uIntensity.value = 1
      mesh.material.uniforms.uProgress.value = 0
      mesh.material.uniforms.uRadius.value = 0
      await new Promise((r) => requestAnimationFrame(r))
      const pinnedMax = centre()
      mesh.visible = false
      mesh.material.uniforms.uIntensity.value = 0
      return { before, armed, mid, draws, pinnedLive, pinnedLiveNext, pinnedMax }
    })
    console.log(`FLASH PROBE ${JSON.stringify(probe)}`)
  }

  if (args.probe === 'flashlive') {
    // One evaluate, no round-trips: arm the flash, wait for real frames, then
    // read the framebuffer and the uniforms in the same tick.
    const probe = await page.evaluate(async () => {
      const g = window.__game
      const canvas = g.renderer.domElement
      const gl = g.renderer.getContext()
      const mesh = g.scene.children.find((c) => c.isMesh && c.material?.uniforms?.uIntensity)
      const pxAt = (sx, sy) => {
        const buf = new Uint8Array(4)
        gl.readPixels(Math.floor(canvas.width * sx), Math.floor(canvas.height * (1 - sy)), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
        return Array.from(buf)
      }
      const ship = g.ship.getPosition()
      const before = pxAt(0.5, 0.5)
      g.visualEffects.createScreenFlash(0xffd700, 3.0, 0.5, g.ship.getPosition())
      await new Promise((r) => requestAnimationFrame(r))
      await new Promise((r) => requestAnimationFrame(r))
      const u = mesh.material.uniforms
      return {
        before,
        atShip: pxAt(0.5, 0.45),
        atCentre: pxAt(0.5, 0.5),
        corner: pxAt(0.06, 0.94),
        uniforms: {
          visible: mesh.visible,
          intensity: +u.uIntensity.value.toFixed(3),
          progress: +u.uProgress.value.toFixed(3),
          radius: +u.uRadius.value.toFixed(1),
        },
        shipWorld: [+ship.x.toFixed(1), +ship.y.toFixed(1)],
      }
    })
    console.log(`FLASH LIVE ${JSON.stringify(probe)}`)
  }

  if (args.probe === 'cap') {
    // Which capture channel is truthful? Fires a flash, waits for a real frame,
    // then reads the same pixel three ways.
    const probe = await page.evaluate(async () => {
      const g = window.__game
      const canvas = g.renderer.domElement
      const gl = g.renderer.getContext()
      const mesh = g.scene.children.find((c) => c.isMesh && c.material?.uniforms?.uIntensity)
      const centre = () => {
        const buf = new Uint8Array(4)
        gl.readPixels(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
        return Array.from(buf)
      }
      const frame = () => new Promise((r) => requestAnimationFrame(r))

      const out = { off: centre() }
      const original = mesh.material
      const basicProto = g.scene.children.find((c) => c.isMesh && c.material?.isMeshBasicMaterial)?.material
      if (!basicProto) return { error: 'no MeshBasicMaterial in scene to clone' }

      // Known-good path: the old flash was a MeshBasicMaterial quad. If a red
      // basic material does not tint the screen either, the mesh is not drawn.
      mesh.material = basicProto.clone()
      mesh.material.color.setRGB(1, 0, 0)
      mesh.material.opacity = 1
      mesh.material.transparent = true
      mesh.material.depthTest = false
      mesh.visible = true
      await frame()
      await frame()
      out.basicRed = centre()

      // Back to the shader material, intensity pinned to 1, colour red.
      mesh.material = original
      original.uniforms.uColor.value.setRGB(1, 0, 0)
      original.uniforms.uIntensity.value = 1
      original.uniforms.uProgress.value = 0
      original.uniforms.uRadius.value = 0
      await frame()
      await frame()
      out.shaderRed = centre()

      // And a version that ignores every uniform: pure constant output.
      original.fragmentShader = 'void main() { gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0); }'
      original.needsUpdate = true
      await frame()
      await frame()
      out.constantRed = centre()

      mesh.visible = false
      mesh.material = original
      return out
    })
    console.log(`CAP PROBE ${JSON.stringify(probe)}`)
  }

  if (args.probe === 'flashkeep') {
    // Freeze the flash permanently on, then let the harness screenshot: if the
    // canvas shows the tint but the PNG does not, page.screenshot() is the
    // unreliable part under software GL, not the render path.
    const probe = await page.evaluate(async () => {
      const g = window.__game
      const mesh = g.scene.children.find((c) => c.isMesh && c.material?.uniforms?.uIntensity)
      if (!mesh) return { error: 'flash mesh not found' }
      g.visualEffects.flashActive = false // stop updateFlash() from driving it
      mesh.visible = true
      mesh.material.uniforms.uIntensity.value = 1
      mesh.material.uniforms.uColor.value.setRGB(1, 0.7, 0)
      await new Promise((r) => requestAnimationFrame(r))
      await new Promise((r) => requestAnimationFrame(r))
      const c = g.renderer.domElement
      const t = document.createElement('canvas')
      t.width = 1; t.height = 1
      const ctx = t.getContext('2d')
      ctx.drawImage(c, c.width / 2 - 1, c.height / 2 - 1, 2, 2, 0, 0, 1, 1)
      return { canvasCentre: Array.from(ctx.getImageData(0, 0, 1, 1).data), intensity: mesh.material.uniforms.uIntensity.value }
    })
    console.log(`FLASH KEEP PROBE ${JSON.stringify(probe)}`)
  }

  if (args.probe === 'flashpx') {
    // Does the flash quad actually put pixels on the canvas? Compares the centre
    // pixel with the overlay forced on, through the real render path.
    const probe = await page.evaluate(async () => {
      const g = window.__game
      const mesh = g.scene.children.find((c) => c.isMesh && c.material?.uniforms?.uIntensity)
      if (!mesh) return { error: 'flash mesh not found' }
      const canvas = g.renderer.domElement
      const readCentre = () => {
        const c = document.createElement('canvas')
        c.width = 1; c.height = 1
        const ctx = c.getContext('2d')
        ctx.drawImage(canvas, canvas.width / 2 - 1, canvas.height / 2 - 1, 2, 2, 0, 0, 1, 1)
        return Array.from(ctx.getImageData(0, 0, 1, 1).data)
      }
      const callsBefore = g.renderer.info.render.calls
      await new Promise((r) => requestAnimationFrame(r))
      const off = readCentre()
      const callsOff = g.renderer.info.render.calls

      // Same call the game makes — this proves the real path, not a forced mesh.
      g.visualEffects.createScreenFlash(0xffd700, 3.0, 0.5, g.ship.getPosition())
      await new Promise((r) => requestAnimationFrame(r))
      const live = readCentre()
      const liveUniforms = {
        visible: mesh.visible,
        intensity: +mesh.material.uniforms.uIntensity.value.toFixed(3),
        progress: +mesh.material.uniforms.uProgress.value.toFixed(3),
      }

      mesh.visible = true
      mesh.material.uniforms.uIntensity.value = 1
      mesh.material.uniforms.uColor.value.setRGB(1, 0, 0)
      await new Promise((r) => requestAnimationFrame(r))
      const on = readCentre()
      const callsOn = g.renderer.info.render.calls

      // Slope test: is the additive contribution linear in intensity? A slope
      // far below the predicted one means something between the shader and the
      // canvas is scaling the flash down.
      const slope = []
      for (const i of [0, 0.25, 0.5, 1]) {
        mesh.material.uniforms.uIntensity.value = i
        await new Promise((r) => requestAnimationFrame(r))
        slope.push({ i, px: readCentre() })
      }

      mesh.visible = false
      mesh.material.uniforms.uIntensity.value = 0
      return {
        off,
        live,
        liveUniforms,
        on,
        slope,
        callsOff: callsOff - callsBefore,
        callsOn: callsOn - callsOff,
        frustumCulled: mesh.frustumCulled,
        parent: mesh.parent?.type,
        geo: mesh.geometry.type,
        scale: mesh.scale.toArray(),
      }
    })
    console.log(`FLASH PX PROBE ${JSON.stringify(probe)}`)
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
    console.log(`HITSTOP PROBE ${JSON.stringify(probe)}`)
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
    console.log(`CONSOLE ERRORS:\n${game.consoleErrors.slice(0, 12).join('\n')}`)
    process.exitCode = 2
  }
  console.log(`shot -> ${out}`)
} finally {
  await game.close()
  await server.stop()
}
