import './style.css'
import { Game } from './asteroids/Game'
import { LocalizationManager } from './systems/LocalizationManager'
import { bloomExclusions } from './asteroids/systems/PostProcessing'

// Initialize localization
const i18n = new LocalizationManager()
const t = i18n.getTranslations()

// Update welcome screen with localized text
const welcomeTitle = document.querySelector<HTMLHeadingElement>('.welcome-title')
const welcomeSubtitle = document.querySelector<HTMLParagraphElement>('.welcome-subtitle')
const controlLabels = document.querySelectorAll<HTMLSpanElement>('.control-label')

if (welcomeTitle) {
  welcomeTitle.textContent = t.welcome.title
}

if (welcomeSubtitle) {
  welcomeSubtitle.textContent = t.welcome.subtitle
}

// Update control labels (thrust, rotate left, rotate right)
if (controlLabels.length >= 3) {
  controlLabels[0].textContent = t.welcome.controls.thrust
  controlLabels[1].textContent = t.welcome.controls.rotateLeft
  controlLabels[2].textContent = t.welcome.controls.rotateRight
}

// Initialize the Asteroids game
const sceneContainer = document.querySelector<HTMLDivElement>('#scene-container')

if (sceneContainer) {
  const game = new Game(sceneContainer, i18n)

  // Diagnostic hook: ?debug=1 exposes the instance so a profiler can read
  // renderer.info (program count, draw calls) and drive spawn routines.
  if (new URLSearchParams(window.location.search).get('debug') === '1') {
    ;(window as unknown as { __game?: Game }).__game = game
    // Bloom opt-outs, so a test can prove the player's tracers really are in
    // the set that the glow pass skips.
    // SAFETY: debug-only global; this is its only writer and the shape is read nowhere else.
    const debugWindow = window as unknown as { __bloomExclusions?: Set<unknown> }
    debugWindow.__bloomExclusions = bloomExclusions
  }

  // Handle hot module replacement
  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      game.destroy()
    })
  }
}
