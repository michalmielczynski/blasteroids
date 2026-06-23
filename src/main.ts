import './style.css'
import { Game } from './asteroids/Game'
import { LocalizationManager } from './systems/LocalizationManager'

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

  // Handle hot module replacement
  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      game.destroy()
    })
  }
}
