export class PauseMenu {
  // Built once on the first pause, then only toggled. Rebuilding ~15 styled
  // nodes (and re-binding 3 buttons) on every pause forced a style recalc +
  // layout of a full-screen blurred overlay each time the player paused.
  private overlay: HTMLDivElement | null = null
  private titleElement: HTMLDivElement | null = null
  private buttons: HTMLButtonElement[] = []
  private hideTimer: ReturnType<typeof setTimeout> | undefined
  private fadeInFrame: number | undefined
  private isShown = false
  private resumeCallback?: () => void
  private restartCallback?: () => void
  private quitCallback?: () => void

  // Stored labels (set by setLabels() before show())
  private labelTitle = 'PAUSE'
  private labelResume = 'RESUME'
  private labelRestart = 'RESTART'
  private labelQuit = 'QUIT TO MENU'

  show(): void {
    // Cancel a pending fade-out removal: re-pausing within 200ms used to let
    // the old hide timer delete the freshly shown overlay (paused, no menu).
    this.cancelHideTimer()
    this.isShown = true

    const existing = this.overlay
    if (existing && existing.style.display !== 'none') {
      // Re-paused during the 200ms fade-out: snap back to opaque instead of
      // replaying the fade from a half-transparent overlay.
      this.cancelFadeIn()
      existing.style.opacity = '1'
      return
    }

    const overlay = existing ?? this.buildOverlay()
    overlay.style.display = 'flex'
    overlay.style.opacity = '0'
    // Commit the transparent start state (style recalc only — cheaper than an
    // offsetWidth layout flush), otherwise a display:none -> flex element has
    // no previous style change to transition from and the fade is skipped.
    void getComputedStyle(overlay).opacity

    this.cancelFadeIn()
    this.fadeInFrame = requestAnimationFrame(() => {
      this.fadeInFrame = undefined
      if (this.isShown) overlay.style.opacity = '1'
    })
  }

  hide(): void {
    if (!this.isShown) return
    this.isShown = false
    this.cancelFadeIn()
    const overlay = this.overlay
    if (!overlay) return

    overlay.style.opacity = '0'
    this.cancelHideTimer()
    this.hideTimer = setTimeout(() => {
      this.hideTimer = undefined
      // Hide instead of remove: the node (and its button listeners) is reused
      // by the next pause.
      overlay.style.display = 'none'
    }, 200)
  }

  setLabels(title: string, resume: string, restart: string, quit: string): void {
    // Store first: Game.ts calls setLabels() *before* show(), and the overlay
    // does not exist yet on the first pause, so labels were silently dropped.
    this.labelTitle = title
    this.labelResume = resume
    this.labelRestart = restart
    this.labelQuit = quit
    if (!this.overlay) return
    if (this.titleElement) this.titleElement.textContent = title
    if (this.buttons[0]) this.buttons[0].textContent = resume
    if (this.buttons[1]) this.buttons[1].textContent = restart
    if (this.buttons[2]) this.buttons[2].textContent = quit
  }

  setCallbacks(resume: () => void, restart: () => void, quit: () => void): void {
    this.resumeCallback = resume
    this.restartCallback = restart
    this.quitCallback = quit
  }

  private cancelHideTimer(): void {
    if (this.hideTimer !== undefined) {
      clearTimeout(this.hideTimer)
      this.hideTimer = undefined
    }
  }

  private cancelFadeIn(): void {
    if (this.fadeInFrame !== undefined) {
      cancelAnimationFrame(this.fadeInFrame)
      this.fadeInFrame = undefined
    }
  }

  private buildOverlay(): HTMLDivElement {
    // Create overlay container
    const overlay = document.createElement('div')
    overlay.style.position = 'fixed'
    overlay.style.top = '0'
    overlay.style.left = '0'
    overlay.style.width = '100vw'
    overlay.style.height = '100vh'
    overlay.style.backgroundColor = 'rgba(0, 0, 17, 0.85)'
    overlay.style.display = 'flex'
    overlay.style.justifyContent = 'center'
    overlay.style.alignItems = 'center'
    overlay.style.zIndex = '999'
    overlay.style.backdropFilter = 'blur(3px)'
    overlay.style.opacity = '0'
    overlay.style.transition = 'opacity 0.2s ease-in-out'
    overlay.style.fontFamily = "'Orbitron', system-ui, sans-serif"

    // Create content wrapper
    const content = document.createElement('div')
    content.style.display = 'flex'
    content.style.flexDirection = 'column'
    content.style.alignItems = 'center'
    content.style.gap = '2em'

    // Title
    const title = document.createElement('div')
    title.className = 'pause-title'
    title.textContent = this.labelTitle
    title.style.fontSize = '4em'
    title.style.fontWeight = '900'
    title.style.color = '#00ffff'
    title.style.textShadow = [
      '0 0 20px rgba(0, 255, 255, 0.8)',
      '0 0 40px rgba(0, 255, 255, 0.6)',
      '0 0 60px rgba(0, 255, 255, 0.4)'
    ].join(', ')
    title.style.letterSpacing = '0.1em'

    // Buttons container
    const buttonsContainer = document.createElement('div')
    buttonsContainer.style.display = 'flex'
    buttonsContainer.style.flexDirection = 'column'
    buttonsContainer.style.gap = '1em'
    buttonsContainer.style.alignItems = 'center'

    // Create button helper
    const createButton = (text: string, color: string, bgColor: string): HTMLButtonElement => {
      const btn = document.createElement('button')
      btn.textContent = text
      btn.style.fontFamily = "'Orbitron', system-ui, sans-serif"
      btn.style.fontSize = '1.2em'
      btn.style.fontWeight = '600'
      btn.style.color = color
      btn.style.backgroundColor = bgColor
      btn.style.border = `2px solid ${color}`
      btn.style.borderRadius = '8px'
      btn.style.padding = '0.7em 2.5em'
      btn.style.cursor = 'pointer'
      btn.style.transition = 'all 0.2s ease-in-out'
      btn.style.textShadow = `0 0 10px ${color}`
      btn.style.boxShadow = `0 0 15px ${color}40, inset 0 0 10px ${color}10`
      btn.style.letterSpacing = '0.05em'

      btn.addEventListener('mouseenter', () => {
        btn.style.boxShadow = `0 0 25px ${color}80, inset 0 0 15px ${color}30`
        btn.style.transform = 'scale(1.05)'
      })

      btn.addEventListener('mouseleave', () => {
        btn.style.boxShadow = `0 0 15px ${color}40, inset 0 0 10px ${color}10`
        btn.style.transform = 'scale(1)'
      })

      return btn
    }

    const resumeBtn = createButton(this.labelResume, '#00ffff', 'rgba(0, 255, 255, 0.1)')
    const restartBtn = createButton(this.labelRestart, '#88ccff', 'rgba(136, 204, 255, 0.05)')
    const quitBtn = createButton(this.labelQuit, '#6688aa', 'rgba(102, 136, 170, 0.05)')

    buttonsContainer.appendChild(resumeBtn)
    buttonsContainer.appendChild(restartBtn)
    buttonsContainer.appendChild(quitBtn)

    // Bound once; the handlers read the stored callbacks at click time so
    // setCallbacks() can change them without re-binding.
    resumeBtn.addEventListener('click', () => this.resumeCallback?.())
    restartBtn.addEventListener('click', () => this.restartCallback?.())
    quitBtn.addEventListener('click', () => this.quitCallback?.())

    content.appendChild(title)
    content.appendChild(buttonsContainer)
    overlay.appendChild(content)
    document.getElementById('app')?.appendChild(overlay)

    this.overlay = overlay
    this.titleElement = title
    this.buttons = [resumeBtn, restartBtn, quitBtn]
    return overlay
  }
}
