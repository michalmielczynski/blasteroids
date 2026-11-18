import type { LocalizationManager } from '../../systems/LocalizationManager'

export class HUD {
  private scoreElement: HTMLElement
  private livesElement: HTMLElement
  private gameOverElement: HTMLElement
  private notificationElement: HTMLElement
  private activeEffectsElement: HTMLElement
  private levelAnnouncementElement: HTMLElement
  private levelInfoElement: HTMLElement
  private bossHealthElement: HTMLElement
  private highScoreElement: HTMLElement
  private container: HTMLElement
  private currentWave: number = 1
  // Change-detection caches: per-frame DOM writes forced a full style+layout
  // pass every frame (measured 200-400ms under software GL). The HUD now
  // writes only when the displayed value actually changes.
  private lastLives: number = -1
  private lastScoreText: string = ''
  private lastLevelInfoText: string = ''
  private lastEffectsHTML: string = ''
  private lastBossText: string = ''
  private lastBossColor: string = ''
  private lastScoreUpdate: number = 0
  private i18n: LocalizationManager
  private restartHandler: (() => void) | undefined

  // Wave-based color palettes matching asteroids
  private readonly wavePalettes = [
    { base: '#7A6A5A', emissive: '#9A8A7A', name: 'Warm Brown' },      // Wave 1
    { base: '#5A6A7A', emissive: '#7A8A9A', name: 'Cool Gray/Blue' },  // Wave 2
    { base: '#6A5A7A', emissive: '#8A7A9A', name: 'Soft Purple' },     // Wave 3
    { base: '#7A5A5A', emissive: '#9A7A7A', name: 'Dusty Red' },       // Wave 4
    { base: '#5A7A6A', emissive: '#7A9A8A', name: 'Forest Green' },    // Wave 5
    { base: '#7A5A5A', emissive: '#9A7A7A', name: 'Deep Crimson' },    // Wave 6
    { base: '#5A7A7A', emissive: '#7A9A9A', name: 'Steel Teal' },      // Wave 7
    { base: '#7A6A5A', emissive: '#9A8A7A', name: 'Amber Bronze' },    // Wave 8
    { base: '#6A6A5A', emissive: '#8A8A7A', name: 'Olive Drab' },      // Wave 9
    { base: '#7A6A7A', emissive: '#9A8A9A', name: 'Dusky Magenta' }    // Wave 10+
  ]

  constructor(container: HTMLElement, i18n: LocalizationManager) {
    this.container = container
    this.i18n = i18n
    const t = i18n.getTranslations()

    // Create score element (top-left)
    this.scoreElement = document.createElement('div')
    this.scoreElement.style.position = 'absolute'
    this.scoreElement.style.top = 'clamp(10px, 2vh, 20px)'
    this.scoreElement.style.left = 'clamp(10px, 2vw, 20px)'
    this.scoreElement.style.color = 'white'
    this.scoreElement.style.fontFamily = "'Orbitron', sans-serif"
    this.scoreElement.style.fontSize = 'clamp(14px, 3vw, 24px)'
    this.scoreElement.style.fontWeight = 'bold'
    this.scoreElement.style.textShadow = '2px 2px 4px rgba(0,0,0,0.5)'
    this.scoreElement.textContent = `${t.hud.score}: 00000`
    container.appendChild(this.scoreElement)

    // Create lives element (top-right)
    this.livesElement = document.createElement('div')
    this.livesElement.style.position = 'absolute'
    this.livesElement.style.top = 'clamp(10px, 2vh, 20px)'
    this.livesElement.style.right = 'clamp(10px, 2vw, 20px)'
    this.livesElement.style.color = 'white'
    this.livesElement.style.fontFamily = "'Orbitron', sans-serif"
    this.livesElement.style.fontSize = 'clamp(14px, 3vw, 24px)'
    this.livesElement.style.fontWeight = 'bold'
    this.livesElement.style.textShadow = '2px 2px 4px rgba(0,0,0,0.5)'
    container.appendChild(this.livesElement)

    // Create level info element (bottom-center, small subtle text)
    this.levelInfoElement = document.createElement('div')
    this.levelInfoElement.style.position = 'absolute'
    this.levelInfoElement.style.bottom = 'clamp(10px, 2vh, 20px)'
    this.levelInfoElement.style.left = '50%'
    this.levelInfoElement.style.transform = 'translateX(-50%)'
    this.levelInfoElement.style.color = '#556677'
    this.levelInfoElement.style.fontFamily = "'Orbitron', sans-serif"
    this.levelInfoElement.style.fontSize = 'clamp(10px, 2vw, 14px)'
    this.levelInfoElement.style.fontWeight = '500'
    this.levelInfoElement.style.textAlign = 'center'
    this.levelInfoElement.style.textShadow = '1px 1px 2px rgba(0,0,0,0.5)'
    this.levelInfoElement.style.letterSpacing = '0.03em'
    this.levelInfoElement.style.opacity = '0.7'
    this.levelInfoElement.textContent = `${t.hud.level} 1 | ${t.hud.rocks}: 0`
    container.appendChild(this.levelInfoElement)

    // Create game over element (center, responsive)
    this.gameOverElement = document.createElement('div')
    this.gameOverElement.style.position = 'absolute'
    this.gameOverElement.style.top = '50%'
    this.gameOverElement.style.left = '50%'
    this.gameOverElement.style.transform = 'translate(-50%, -50%)'
    this.gameOverElement.style.color = 'white'
    this.gameOverElement.style.fontFamily = "'Orbitron', sans-serif"
    this.gameOverElement.style.fontSize = 'clamp(24px, 6vw, 48px)'
    this.gameOverElement.style.fontWeight = 'bold'
    this.gameOverElement.style.textAlign = 'center'
    this.gameOverElement.style.textShadow = '2px 2px 4px rgba(0,0,0,0.5)'
    this.gameOverElement.style.display = 'none'
    this.gameOverElement.style.padding = '0 clamp(10px, 2vw, 20px)'
    container.appendChild(this.gameOverElement)

    // Create notification element (center-top, responsive)
    this.notificationElement = document.createElement('div')
    this.notificationElement.style.position = 'absolute'
    this.notificationElement.style.top = 'clamp(60px, 12vh, 100px)'
    this.notificationElement.style.left = '50%'
    this.notificationElement.style.transform = 'translateX(-50%)'
    this.notificationElement.style.color = 'white'
    this.notificationElement.style.fontFamily = "'Orbitron', sans-serif"
    this.notificationElement.style.fontSize = 'clamp(20px, 5vw, 36px)'
    this.notificationElement.style.fontWeight = 'bold'
    this.notificationElement.style.textAlign = 'center'
    this.notificationElement.style.textShadow = '3px 3px 6px rgba(0,0,0,0.8)'
    this.notificationElement.style.opacity = '0'
    this.notificationElement.style.transition = 'opacity 0.3s'
    this.notificationElement.style.pointerEvents = 'none'
    this.notificationElement.style.zIndex = '1000'
    this.notificationElement.style.padding = '0 clamp(10px, 2vw, 20px)'
    this.notificationElement.style.maxWidth = '90vw'
    container.appendChild(this.notificationElement)

    // Create active effects display (top-right, below lives, responsive)
    this.activeEffectsElement = document.createElement('div')
    this.activeEffectsElement.style.position = 'absolute'
    this.activeEffectsElement.style.top = 'clamp(40px, 8vh, 60px)'
    this.activeEffectsElement.style.right = 'clamp(10px, 2vw, 20px)'
    this.activeEffectsElement.style.color = 'white'
    this.activeEffectsElement.style.fontFamily = "'Orbitron', sans-serif"
    this.activeEffectsElement.style.fontSize = 'clamp(10px, 2vw, 16px)'
    this.activeEffectsElement.style.fontWeight = 'bold'
    this.activeEffectsElement.style.textAlign = 'right'
    this.activeEffectsElement.style.textShadow = '2px 2px 4px rgba(0,0,0,0.5)'
    this.activeEffectsElement.style.lineHeight = '1.4'
    container.appendChild(this.activeEffectsElement)

    // Create boss health bar element (top-center, below notification)
    this.bossHealthElement = document.createElement('div')
    this.bossHealthElement.style.position = 'absolute'
    this.bossHealthElement.style.top = 'clamp(120px, 18vh, 160px)'
    this.bossHealthElement.style.left = '50%'
    this.bossHealthElement.style.transform = 'translateX(-50%)'
    this.bossHealthElement.style.color = '#ff0000'
    this.bossHealthElement.style.fontFamily = "'Orbitron', sans-serif"
    this.bossHealthElement.style.fontSize = 'clamp(14px, 3vw, 20px)'
    this.bossHealthElement.style.fontWeight = 'bold'
    this.bossHealthElement.style.textAlign = 'center'
    this.bossHealthElement.style.textShadow = '2px 2px 4px rgba(0,0,0,0.8), 0 0 10px rgba(255,0,0,0.6)'
    this.bossHealthElement.style.opacity = '0'
    this.bossHealthElement.style.transition = 'opacity 0.3s'
    this.bossHealthElement.style.pointerEvents = 'none'
    this.bossHealthElement.style.zIndex = '999'
    this.bossHealthElement.style.padding = '0 clamp(10px, 2vw, 20px)'
    this.bossHealthElement.style.maxWidth = '90vw'
    container.appendChild(this.bossHealthElement)

    // Create high score display element (bottom-right corner, small subtle text)
    this.highScoreElement = document.createElement('div')
    this.highScoreElement.style.position = 'absolute'
    this.highScoreElement.style.bottom = 'clamp(10px, 2vh, 20px)'
    this.highScoreElement.style.right = 'clamp(10px, 2vw, 20px)'
    this.highScoreElement.style.color = '#556677'
    this.highScoreElement.style.fontFamily = "'Orbitron', sans-serif"
    this.highScoreElement.style.fontSize = 'clamp(9px, 1.8vw, 12px)'
    this.highScoreElement.style.fontWeight = '500'
    this.highScoreElement.style.textAlign = 'right'
    this.highScoreElement.style.textShadow = '1px 1px 2px rgba(0,0,0,0.5)'
    this.highScoreElement.style.letterSpacing = '0.03em'
    this.highScoreElement.style.opacity = '0.7'
    container.appendChild(this.highScoreElement)

    // Create level announcement element (big centered text, very responsive)
    this.levelAnnouncementElement = document.createElement('div')
    this.levelAnnouncementElement.style.position = 'absolute'
    this.levelAnnouncementElement.style.top = '50%'
    this.levelAnnouncementElement.style.left = '50%'
    this.levelAnnouncementElement.style.transform = 'translate(-50%, -50%)'
    this.levelAnnouncementElement.style.color = '#00ffff'
    this.levelAnnouncementElement.style.fontFamily = "'Orbitron', sans-serif"
    this.levelAnnouncementElement.style.fontSize = 'clamp(32px, 12vw, 120px)'
    this.levelAnnouncementElement.style.fontWeight = '900'
    this.levelAnnouncementElement.style.textAlign = 'center'
    this.levelAnnouncementElement.style.textShadow = '0 0 20px rgba(0,255,255,0.8), 0 0 40px rgba(0,255,255,0.6), 0 0 60px rgba(0,255,255,0.4)'
    this.levelAnnouncementElement.style.opacity = '0'
    this.levelAnnouncementElement.style.pointerEvents = 'none'
    this.levelAnnouncementElement.style.zIndex = '2000'
    this.levelAnnouncementElement.style.letterSpacing = '0.1em'
    this.levelAnnouncementElement.style.padding = '0 clamp(10px, 2vw, 20px)'
    this.levelAnnouncementElement.style.maxWidth = '95vw'
    this.levelAnnouncementElement.style.wordWrap = 'break-word'
    container.appendChild(this.levelAnnouncementElement)

    // Initialize colors for wave 1
    this.updateColors()
  }

  public update(score: number, lives: number, wave: number, asteroidsRemaining: number) {
    const t = this.i18n.getTranslations()

    // Track wave changes to update colors
    if (this.currentWave !== wave) {
      this.currentWave = wave
      this.updateColors()
    }

    // Update score display (throttled to 10Hz: a score ticker does not need
    // per-frame DOM writes, which force per-frame style recalc + layout)
    const now = performance.now()
    const scoreText = `${t.hud.score}: ${score.toString().padStart(5, '0')}`
    if (scoreText !== this.lastScoreText && now - this.lastScoreUpdate >= 100) {
      this.scoreElement.textContent = scoreText
      this.lastScoreText = scoreText
      this.lastScoreUpdate = now
    }

    // Update lives display (only when the count changes)
    if (lives !== this.lastLives) {
      this.lastLives = lives
      // Cap the number of triangles rendered: the benchmark grants 999999 lives
      // and a multi-million-character text node made every subsequent style
      // recalc + layout (triggered by any other DOM write) cost seconds.
      const shown = Math.min(lives, 10)
      let livesText = `${t.hud.lives}: `
      for (let i = 0; i < shown; i++) {
        livesText += '▲ '
      }
      if (lives > shown) livesText += lives.toString()
      this.livesElement.textContent = livesText
    }

    // Update level info display (only when the value changes)
    const levelInfoText = `${t.hud.level} ${wave} | ${t.hud.rocks}: ${asteroidsRemaining}`
    if (levelInfoText !== this.lastLevelInfoText) {
      this.levelInfoElement.textContent = levelInfoText
      this.lastLevelInfoText = levelInfoText
    }
  }

  private updateColors() {
    // Get color palette for current wave
    const paletteIndex = Math.min(this.currentWave - 1, this.wavePalettes.length - 1)
    const palette = this.wavePalettes[paletteIndex]

    // Update score color
    this.scoreElement.style.color = palette.emissive
    this.scoreElement.style.textShadow = `0 0 10px ${palette.base}, 2px 2px 4px rgba(0,0,0,0.8)`

    // Update lives color
    this.livesElement.style.color = palette.emissive
    this.livesElement.style.textShadow = `0 0 10px ${palette.base}, 2px 2px 4px rgba(0,0,0,0.8)`

    // Update level info color (brighter for visibility)
    this.levelInfoElement.style.color = palette.emissive
    this.levelInfoElement.style.textShadow = `0 0 8px ${palette.base}, 1px 1px 3px rgba(0,0,0,0.8)`
    this.levelInfoElement.style.opacity = '0.85' // Slightly more visible
  }

  public showGameOver(score: number, isHighScore: boolean = false, scores?: Array<{name: string, score: number, date: string}>) {
      const t = this.i18n.getTranslations()
      let html = `${t.hud.gameOver}<br>`
      if (isHighScore) {
        html += `<span style="color: #ffd700; font-size: clamp(16px, 3vw, 24px);">${t.highscores.title}</span><br>`
      }
      html += `${t.hud.finalScore}: ${score.toString().padStart(5, '0')}<br>`

      // Hall of Fame table
      if (scores && scores.length > 0) {
        const medalEmojis = ['🥇', '🥈', '🥉']
        html += `<span style="color: #ffd700; font-size: clamp(14px, 2.5vw, 20px); margin-top: clamp(10px, 2vh, 20px); display:inline-block;">${t.highscores.hallOfFame}</span><br>`
        html += `<table style="margin-top: 8px; font-family: 'Orbitron', sans-serif; font-size: clamp(10px, 2vw, 14px); border-collapse: collapse;">`
        for (let i = 0; i < scores.length; i++) {
          const s = scores[i]
          const rankLabel = i < 3 ? medalEmojis[i] : `${i + 1}`
          const color = i === 0 ? '#ffd700' : i === 1 ? '#c0c0c0' : i === 2 ? '#cd7f32' : '#ffffff'
          html += `<tr style="color: ${color};"><td style="padding: 2px 12px 2px 4px; text-align:center;">${rankLabel}</td><td style="padding: 2px 8px;">${s.name}</td><td style="padding: 2px 4px 2px 8px; text-align:right;">${s.score.toString().padStart(5, '0')}</td></tr>`
        }
        html += `</table>`
      }

      html += `<span style="font-size: clamp(16px, 3vw, 24px); margin-top: clamp(10px, 2vh, 20px); display:inline-block;">${t.hud.clickToRestart}</span>`
      this.gameOverElement.innerHTML = html
      this.gameOverElement.style.display = 'block'
      this.gameOverElement.style.cursor = 'pointer'

      // Remove any existing click listeners to avoid duplicates
      if (this.restartHandler) {
        this.gameOverElement.removeEventListener('click', this.restartHandler)
      }

      // Create restart handler
      this.restartHandler = () => {
        location.reload()
      }

      // Add click listener to the entire game over element
      this.gameOverElement.addEventListener('click', this.restartHandler)
    }

  public updateHighScoreDisplay(scores: Array<{name: string, score: number, date: string}>) {
    const t = this.i18n.getTranslations()
    if (scores.length === 0) {
      this.highScoreElement.textContent = ''
      return
    }
    const top = scores[0]
    this.highScoreElement.textContent = `${t.highscores.topScores}: ${top.score} (${top.name})`
  }

  public saveHighScoreName(score: number, name: string): void {
    // This is called from Game.ts after the user enters their name
    const overlay = document.getElementById('highscore-name-overlay') as HTMLElement | null
    if (overlay) {
      overlay.style.display = 'none'
    }
  }

  public showWelcomeHallOfFame(scores: Array<{name: string, score: number, date: string}>) {
    const el = document.getElementById('hof-screen') as HTMLElement | null
    if (!el || scores.length === 0) return

    const medalEmojis = ['🥇', '🥈', '🥉']
    let rows = ''
    for (let i = 0; i < scores.length; i++) {
      const s = scores[i]
      const rankLabel = i < 3 ? medalEmojis[i] : `${i + 1}`
      const color = i === 0 ? '#ffd700' : i === 1 ? '#c0c0c0' : i === 2 ? '#cd7f32' : '#ffffff'
      rows += `<tr style="color: ${color};"><td style="padding: 6px 20px 6px 8px; text-align:center;">${rankLabel}</td><td style="padding: 6px 14px;">${s.name}</td><td style="padding: 6px 8px 6px 14px; text-align:right;">${s.score.toString().padStart(5, '0')}</td></tr>`
    }

    const tbody = el.querySelector('.hof-full-table tbody') as HTMLElement | null
    if (tbody) {
      tbody.innerHTML = rows
    }
    el.classList.add('visible')
  }

  public hideWelcomeHallOfFame() {
    const el = document.getElementById('hof-screen') as HTMLElement | null
    if (el) {
      el.classList.remove('visible')
    }
  }

  public showPowerUpNotification(message: string, color: string, duration: number = 2, size: 'large' | 'medium' | 'small' = 'large') {
    this.notificationElement.textContent = message
    this.notificationElement.style.color = color
    this.notificationElement.style.opacity = '1'

    // Set font size based on notification type
    switch (size) {
      case 'large':
        // Power-ups: largest (default)
        this.notificationElement.style.fontSize = 'clamp(20px, 5vw, 36px)'
        break
      case 'medium':
        // Buildups: medium size
        this.notificationElement.style.fontSize = 'clamp(14px, 3.5vw, 24px)'
        break
      case 'small':
        // Swarm messages: smallest
        this.notificationElement.style.fontSize = 'clamp(12px, 2.5vw, 18px)'
        break
    }

    // Fade out after duration
    setTimeout(() => {
      this.notificationElement.style.opacity = '0'
    }, duration * 1000)
  }

  public showLevelAnnouncement(level: number) {
    const t = this.i18n.getTranslations()
    this.levelAnnouncementElement.textContent = `${t.hud.level} ${level}`

    // Animate: fade in, scale pulse, fade out
    this.levelAnnouncementElement.style.opacity = '0'
    this.levelAnnouncementElement.style.transform = 'translate(-50%, -50%) scale(0.5)'
    this.levelAnnouncementElement.style.transition = 'none'

    // Force reflow to reset animation
    void this.levelAnnouncementElement.offsetWidth

    // Fade in and scale up
    this.levelAnnouncementElement.style.transition = 'opacity 0.3s ease-out, transform 0.5s ease-out'
    this.levelAnnouncementElement.style.opacity = '1'
    this.levelAnnouncementElement.style.transform = 'translate(-50%, -50%) scale(1)'

    // Pulse effect
    setTimeout(() => {
      this.levelAnnouncementElement.style.transition = 'transform 0.2s ease-in-out'
      this.levelAnnouncementElement.style.transform = 'translate(-50%, -50%) scale(1.1)'

      setTimeout(() => {
        this.levelAnnouncementElement.style.transform = 'translate(-50%, -50%) scale(1)'
      }, 200)
    }, 500)

    // Fade out
    setTimeout(() => {
      this.levelAnnouncementElement.style.transition = 'opacity 0.5s ease-in'
      this.levelAnnouncementElement.style.opacity = '0'
    }, 2000)
  }

  public updateActiveEffects(effects: Map<string, { remaining: number, data?: any }>) {
    const t = this.i18n.getTranslations()

    if (effects.size === 0) {
      if (this.lastEffectsHTML !== '') {
        this.activeEffectsElement.innerHTML = ''
        this.lastEffectsHTML = ''
      }
      return
    }

    let html = ''
    effects.forEach((effect, type) => {
      const remaining = Math.ceil(effect.remaining)
      const percent = Math.max(0, Math.min(100, effect.data?.percent || 100)) // Clamp to 0-100
      const barLength = Math.max(0, Math.min(10, Math.floor(percent / 10))) // Clamp to 0-10
      const bar = '█'.repeat(barLength) + '░'.repeat(10 - barLength)

      switch (type) {
        case 'rapidFire':
          html += `<div style="color: #ff00ff; margin-bottom: 5px;">⚡ ${t.activeEffects.rapidFire}: [${bar}] ${remaining}${t.time.seconds}</div>`
          break
        case 'spreadShot':
          html += `<div style="color: #00ff00; margin-bottom: 5px;">🔫 ${t.activeEffects.spreadShot}: [${bar}] ${remaining}${t.time.seconds}</div>`
          break
        case 'longRange':
          html += `<div style="color: #ff8800; margin-bottom: 5px;">🎯 ${t.activeEffects.longRange}: [${bar}] ${remaining}${t.time.seconds}</div>`
          break
        case 'shield':
          const hits = effect.data?.hits || 0
          html += `<div style="color: #00ffff; margin-bottom: 5px;">🛡️ ${t.activeEffects.shield}: [${bar}] ${remaining}${t.time.seconds} (${hits} ${t.activeEffects.hits})</div>`
          break
        case 'scoreMultiplier':
          html += `<div style="color: #ffd700; margin-bottom: 5px;">★ ${t.activeEffects.scoreMultiplier}: [${bar}] ${remaining}${t.time.seconds}</div>`
          break
      }
    })

    // Write only when the string changes (ceil(remaining) / bar update ~1Hz)
    if (html !== this.lastEffectsHTML) {
      this.activeEffectsElement.innerHTML = html
      this.lastEffectsHTML = html
    }
  }

  public updateBossHealth(currentHealth: number, maxHealth: number, phase: number, shieldHits: number = 0, hasShield: boolean = false) {
    if (currentHealth <= 0 || maxHealth <= 0) {
      // Hide boss health bar (write only when currently visible)
      if (this.lastBossText !== '') {
        this.bossHealthElement.style.opacity = '0'
        this.lastBossText = ''
      }
      return
    }

    // Show boss health bar
    this.bossHealthElement.style.opacity = '1'

    const healthPercent = (currentHealth / maxHealth) * 100
    const barLength = 20 // Total bar length
    const filledLength = Math.floor((healthPercent / 100) * barLength)
    const emptyLength = barLength - filledLength
    const bar = '█'.repeat(filledLength) + '░'.repeat(emptyLength)

    // Color based on health percentage
    let color = '#ff0000' // Red
    if (healthPercent > 66) {
      color = '#ff0000' // Red
    } else if (healthPercent > 33) {
      color = '#ff8800' // Orange
    } else {
      color = '#ffaa00' // Yellow-orange
    }

    // Shield indicator
    let shieldText = ''
    if (hasShield && shieldHits > 0) {
      shieldText = ` | 🛡️ ${shieldHits}`
    }

    // Phase indicator
    const phaseText = ` | Phase ${phase}`

    const bossText = `⚠️ BOSS: [${bar}] ${Math.ceil(healthPercent)}%${shieldText}${phaseText}`
    // Write only when the displayed text or color changes (per-hit, not per-frame)
    if (bossText !== this.lastBossText || color !== this.lastBossColor) {
      this.bossHealthElement.textContent = bossText
      this.bossHealthElement.style.color = color
      this.bossHealthElement.style.textShadow = `2px 2px 4px rgba(0,0,0,0.8), 0 0 10px ${color}`
      this.lastBossText = bossText
      this.lastBossColor = color
    }
  }

  public dispose() {
    // Remove elements from DOM
    if (this.scoreElement.parentElement) {
      this.scoreElement.parentElement.removeChild(this.scoreElement)
    }
    if (this.livesElement.parentElement) {
      this.livesElement.parentElement.removeChild(this.livesElement)
    }
    if (this.levelInfoElement.parentElement) {
      this.levelInfoElement.parentElement.removeChild(this.levelInfoElement)
    }
    if (this.gameOverElement.parentElement) {
      this.gameOverElement.parentElement.removeChild(this.gameOverElement)
    }
    if (this.bossHealthElement.parentElement) {
      this.bossHealthElement.parentElement.removeChild(this.bossHealthElement)
    }
    if (this.highScoreElement.parentElement) {
      this.highScoreElement.parentElement.removeChild(this.highScoreElement)
    }
  }
}