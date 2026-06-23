export class PauseMenu {
  private overlay: HTMLDivElement | null = null
  private resumeCallback?: () => void
  private restartCallback?: () => void
  private quitCallback?: () => void

  // Stored labels (set by setLabels() before show())
  private labelTitle = 'PAUSE'
  private labelResume = 'RESUME'
  private labelRestart = 'RESTART'
  private labelQuit = 'QUIT TO MENU'

  show(): void {
    if (this.overlay) {
      this.overlay.style.display = 'flex'
      return
    }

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

    content.appendChild(title)
    content.appendChild(buttonsContainer)
    overlay.appendChild(content)
    document.getElementById('app')?.appendChild(overlay)

    this.overlay = overlay

    // Fade in after append
    requestAnimationFrame(() => {
      overlay.style.opacity = '1'
    })

    // Store button references and callbacks
    ;(overlay as any)._resumeBtn = resumeBtn
    ;(overlay as any)._restartBtn = restartBtn
    ;(overlay as any)._quitBtn = quitBtn
  }

  hide(): void {
    if (this.overlay) {
      this.overlay.style.opacity = '0'
      setTimeout(() => {
        if (this.overlay) {
          this.overlay.remove()
          this.overlay = null
        }
      }, 200)
    }
  }

  onResume(callback: () => void): void {
    this.resumeCallback = callback
    if (!this.overlay) return
    const btn = (this.overlay as any)._resumeBtn as HTMLButtonElement | undefined
    if (btn) {
      btn.addEventListener('click', () => this.resumeCallback?.())
    }
  }

  onRestart(callback: () => void): void {
    this.restartCallback = callback
    if (!this.overlay) return
    const btn = (this.overlay as any)._restartBtn as HTMLButtonElement | undefined
    if (btn) {
      btn.addEventListener('click', () => this.restartCallback?.())
    }
  }

  onQuit(callback: () => void): void {
    this.quitCallback = callback
    if (!this.overlay) return
    const btn = (this.overlay as any)._quitBtn as HTMLButtonElement | undefined
    if (btn) {
      btn.addEventListener('click', () => this.quitCallback?.())
    }
  }

  setLabels(title: string, resume: string, restart: string, quit: string): void {
    if (!this.overlay) return
    const titleEl = this.overlay.querySelector('.pause-title') as HTMLElement | null
    if (titleEl) {
      titleEl.textContent = title
    }
    const buttonsContainer = this.overlay.querySelectorAll('button')
    if (buttonsContainer[0]) buttonsContainer[0].textContent = resume
    if (buttonsContainer[1]) buttonsContainer[1].textContent = restart
    if (buttonsContainer[2]) buttonsContainer[2].textContent = quit
  }

  setCallbacks(resume: () => void, restart: () => void, quit: () => void): void {
    this.resumeCallback = resume
    this.restartCallback = restart
    this.quitCallback = quit
    if (!this.overlay) return
    const resumeBtn = (this.overlay as any)._resumeBtn as HTMLButtonElement | undefined
    const restartBtn = (this.overlay as any)._restartBtn as HTMLButtonElement | undefined
    const quitBtn = (this.overlay as any)._quitBtn as HTMLButtonElement | undefined

    if (resumeBtn) {
      resumeBtn.addEventListener('click', () => this.resumeCallback?.())
    }
    if (restartBtn) {
      restartBtn.addEventListener('click', () => this.restartCallback?.())
    }
    if (quitBtn) {
      quitBtn.addEventListener('click', () => this.quitCallback?.())
    }
  }
}
