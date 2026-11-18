// End-to-end smoke test: the *built* game in headless Chromium.
//
// The whole file shares one browser session (a real player session is one
// sequence of events: load -> welcome -> start -> play), which keeps the suite
// at ~12 s instead of paying ~3 s of page load per assertion.
//
// Behaviour pinned here (verified against src/asteroids/Game.ts):
//  - the game starts when the welcome OVERLAY IS CLICKED (Game.ts:261-267 ->
//    startGame() at Game.ts:530). Enter/Space are NOT start keys: the only
//    window keydown handler (Game.ts:501-513) handles P/Escape/F only, and the
//    welcome text says "CLICK TO START". The brief assumed Enter/Space start
//    the game; the real behaviour is asserted instead (see test 4).
//  - the rAF loop and the renderer keep running in headless fullscreen
//    (startGame() requests fullscreen, which does not hide the headless page).
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Page } from 'puppeteer-core'
import { browserPath, countFrames, openGame, sleep, type Session } from '../helpers/browser'
import { startPreview, type PreviewServer } from '../helpers/server'

const PORT = 4321
const VIEWPORT = { width: 800, height: 450 }

// Skip the whole file when no Chromium binary is installed instead of failing.
const chromium = browserPath()

if (!chromium) {
  test.skip('e2e smoke: skipped — no Chromium binary found (set CHROME_PATH)', () => {})
} else {
  let server!: PreviewServer
  let game!: Session
  let page!: Page

  before(async () => {
    server = await startPreview(PORT)
    // ?lang=en pins the UI language (LocalizationManager reads navigator
    // language, which depends on the host): text assertions below must not
    // flip to "POZIOM"/"SKAŁY" on a non-English machine.
    game = await openGame(`${server.url}?lang=en`, VIEWPORT)
    page = game.page
  }, { timeout: 60_000 })

  after(async () => {
    // Close the browser first, then the preview server, so the process exits.
    await game?.close()
    await server?.stop()
  })

  /** Visual/DOM state of the canvas the renderer appends to #scene-container. */
  const canvasState = () =>
    page.evaluate(() => {
      const canvas = document.querySelector('canvas')
      if (!canvas) return null
      const rect = canvas.getBoundingClientRect()
      return {
        count: document.querySelectorAll('canvas').length,
        width: canvas.width,
        height: canvas.height,
        cssWidth: Math.round(rect.width),
        cssHeight: Math.round(rect.height)
      }
    })

  /** State of the click-to-start overlay. */
  const welcomeState = () =>
    page.evaluate(() => {
      const el = document.getElementById('welcome-screen')
      if (!el) return null
      const style = getComputedStyle(el)
      return {
        hiddenClass: el.classList.contains('hidden'),
        display: style.display,
        visibility: style.visibility,
        title: document.querySelector('.welcome-title')?.textContent?.trim() ?? '',
        subtitle: document.querySelector('.welcome-subtitle')?.textContent?.trim() ?? ''
      }
    })

  /** Rocks counter from the HUD, the cheapest observable "the game is live" signal. */
  const hudRocks = async (): Promise<number> => {
    const text = await page.evaluate(() => document.body.innerText)
    const match = /ROCKS:\s*(\d+)/.exec(text)
    return match ? Number(match[1]) : -1
  }

  /** Starts the game if the welcome overlay is still up and waits for live play. */
  async function ensureStarted(): Promise<void> {
    const state = await welcomeState()
    assert.ok(state, 'welcome screen exists')
    if (!state.hiddenClass) {
      await page.click('#welcome-screen')
      await page.waitForFunction(
        () => document.getElementById('welcome-screen')?.classList.contains('hidden') === true,
        { timeout: 5_000 }
      )
    }
    // First asteroid spawns immediately (Game.ts createAsteroids), the rest are
    // staggered over ~2.4 s for wave 1; >0 is enough to prove updates run.
    await page.waitForFunction(
      () => /ROCKS:\s*[1-9]/.test(document.body.innerText),
      { timeout: 8_000 }
    )
  }

  test('the built page loads with zero console errors and zero page errors', async () => {
    assert.equal(await page.title(), 'Blasteroids')

    const pageErrors = game.consoleErrors.filter((entry) => entry.startsWith('PAGEERROR:'))
    assert.deepEqual(pageErrors, [], 'no uncaught exceptions during boot')
    assert.deepEqual(game.consoleErrors, [], 'no console errors during boot')
  })

  test('a WebGL canvas is mounted and covers the viewport', async () => {
    const canvas = await canvasState()
    assert.ok(canvas, 'a <canvas> is mounted')
    assert.equal(canvas.count, 1, 'the game owns exactly one canvas')

    // Non-zero drawing-buffer size (device pixel ratio is 1 in headless).
    assert.ok(canvas.width > 0 && canvas.height > 0, `drawing buffer ${canvas.width}x${canvas.height}`)
    // CSS size matches the 800x450 viewport passed to openGame.
    assert.equal(canvas.cssWidth, VIEWPORT.width, 'canvas CSS width fills the viewport')
    assert.equal(canvas.cssHeight, VIEWPORT.height, 'canvas CSS height fills the viewport')

    // The renderer really initialised WebGL (three r180 requires WebGL2).
    const hasGL = await page.evaluate(() => {
      const canvas = document.querySelector('canvas')
      if (!canvas) return false
      try {
        return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'))
      } catch {
        return false
      }
    })
    assert.equal(hasGL, true, 'canvas has a WebGL context')
  })

  test('the welcome overlay is visible before play and invites a click', async () => {
    const welcome = await welcomeState()
    assert.ok(welcome, '#welcome-screen exists')
    assert.equal(welcome.hiddenClass, false, 'no .hidden class before starting')
    assert.equal(welcome.display, 'flex', 'overlay is displayed')
    assert.equal(welcome.visibility, 'visible', 'overlay is visible')
    assert.equal(welcome.title, 'BLASTEROIDS')
    assert.match(welcome.subtitle, /START/i, `start prompt: "${welcome.subtitle}"`)

    // Nothing has been spawned yet: the HUD rocks counter is 0.
    assert.equal(await hudRocks(), 0, 'no asteroids before the game starts')
  })

  test('starting is click-only: Enter and Space leave the welcome overlay up', async () => {
    // Brief assumed Enter/Space start the game; the source has no such binding
    // (Game.ts:501-513 handles P/Escape/F). If a start key is added later this
    // test is meant to be flipped.
    await page.keyboard.press('Enter')
    await sleep(100)
    await page.keyboard.press('Space')
    await sleep(150)

    const welcome = await welcomeState()
    assert.ok(welcome, '#welcome-screen exists')
    assert.equal(welcome.hiddenClass, false, 'Enter/Space do not hide the welcome overlay')
    assert.equal(await hudRocks(), 0, 'Enter/Space do not spawn asteroids')
    assert.deepEqual(game.consoleErrors, [], 'key presses on the welcome screen are harmless')
  })

  test('clicking the welcome overlay starts the game and the HUD becomes live', async () => {
    assert.equal((await welcomeState())?.hiddenClass, false, 'precondition: not started yet')

    await page.click('#welcome-screen')
    await page.waitForFunction(
      () => document.getElementById('welcome-screen')?.classList.contains('hidden') === true,
      { timeout: 5_000 }
    )
    await ensureStarted() // also waits for the first rock (ROCKS >= 1)

    const welcome = await welcomeState()
    assert.ok(welcome, '#welcome-screen still exists (hidden, not removed)')
    assert.equal(welcome.hiddenClass, true, 'welcome overlay gets .hidden')
    assert.equal(welcome.display, 'none', 'welcome overlay is not shown')

    assert.ok((await hudRocks()) > 0, 'wave 1 asteroids spawned')
    assert.ok(await canvasState(), 'canvas survives game start')
  })

  test('requestAnimationFrame keeps running after start (>= 30 frames in 2000 ms)', async () => {
    await ensureStarted()
    // Small settle for shader compilation / first-frame hitches so the frame
    // budget measures steady-state, not one-off warm-up.
    await sleep(300)

    const { frames, fps } = await countFrames(page, 2_000)
    assert.ok(frames >= 30, `expected >= 30 frames in 2000 ms, got ${frames} (${fps.toFixed(1)} fps)`)

    // Software rendering must not have throttled the page into the background.
    const visibility = await page.evaluate(() => document.visibilityState)
    assert.equal(visibility, 'visible')
  })

  test('3 s of auto-fire (Space held) adds no console or page errors', async () => {
    await ensureStarted()
    const errorsBefore = game.consoleErrors.length

    await page.keyboard.down('Space')
    await sleep(3_000)
    await page.keyboard.up('Space')

    assert.equal(game.consoleErrors.length, errorsBefore, `new errors: ${game.consoleErrors.slice(errorsBefore).join(' | ')}`)
    assert.deepEqual(game.consoleErrors, [], 'no errors accumulated during play')

    const welcome = await welcomeState()
    assert.equal(welcome?.hiddenClass, true, 'game still in play, welcome stays hidden')
    assert.ok(await canvasState(), 'canvas still mounted after 3 s of play')
  })

  test('P pauses and resumes the running game', async () => {
    await ensureStarted()

    await page.keyboard.press('KeyP')
    await page.waitForFunction(
      () => {
        const title = document.querySelector('.pause-title')
        const overlay = title?.parentElement?.parentElement
        if (!title || !overlay) return false
        const style = getComputedStyle(overlay)
        return (
          title.getClientRects().length > 0 &&
          style.display === 'flex' &&
          Number(style.opacity) > 0.9
        )
      },
      { timeout: 3_000 }
    )
    const pauseTitle = await page.evaluate(
      () => document.querySelector('.pause-title')?.textContent?.trim() ?? ''
    )
    assert.match(pauseTitle, /PAUSE/i, 'pause menu shows its title')

    await page.keyboard.press('KeyP')
    await page.waitForFunction(
      () => {
        const title = document.querySelector('.pause-title')
        return !!title && title.getClientRects().length === 0
      },
      { timeout: 3_000 }
    )

    assert.deepEqual(game.consoleErrors, [], 'pause/resume is error-free')
    assert.equal((await welcomeState())?.hiddenClass, true, 'resuming returns to the game, not the menu')
  })
}
