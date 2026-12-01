import type { LocalizationManager } from '../../systems/LocalizationManager'

function makeEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text: string,
  style: string,
  parent: ParentNode
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (style) el.setAttribute('style', style)
  el.textContent = text
  parent.appendChild(el)
  return el
}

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
  private lastLevelWave: number = -1
  private lastLevelRocks: number = -1
  private lastEffectsHTML: string = ''
  private lastBossText: string = ''
  private lastBossColor: string = ''
  private lastBossVisible: boolean = false
  private lastScoreValue: number = -1
  private lastScoreUpdate: number = 0
  private lastEffectsBuild: number = 0
  private lastEffectsSize: number = -1
  private i18n: LocalizationManager
  private restartHandler: (() => void) | undefined
  private notificationTimer: ReturnType<typeof setTimeout> | undefined
  // Running WAAPI animations of the power-up notification. Cancelled and
  // restarted on every new notification, same as the level announcement.
  private readonly notificationAnimations: Animation[] = []
  // Pending steps of the level-announcement animation (pulse, fade-out).
  private readonly announcementTimers: ReturnType<typeof setTimeout>[] = []
  // Running Web Animations for the level announcement. Cancelling an animation
  // is a synchronous restart that does NOT need a forced layout read, unlike
  // the CSS-transition version this replaced (see showLevelAnnouncement).
  private readonly announcementAnimations: Animation[] = []
  private lastGameOverHTML: string = ''
  private gameOverShown: boolean = false
  // Raw boss-health inputs last rendered. These gate the per-frame bar string
  // build (the DOM write was already gated on the text; the string was not).
  private lastBossHealth: number = -1
  private lastBossMaxHealth: number = -1
  private lastBossPhase: number = -1
  private lastBossShieldHits: number = -1
  private lastBossHasShield: boolean = false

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
    // No CSS transition: the pop-in / fade-out is driven by the Web Animations
    // API below, and a transition would fight it on every restart.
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
    // A pause-menu restart starts a fresh run while the previous game-over
    // panel is still on screen (nothing else hides it); clear it as soon as
    // update() runs again, i.e. the game is actually being played.
    if (this.gameOverShown && lives > 0) {
      this.gameOverShown = false
      this.lastGameOverHTML = ''
      this.gameOverElement.style.display = 'none'
    }

    const t = this.i18n.getTranslations()

    // Track wave changes to update colors
    if (this.currentWave !== wave) {
      this.currentWave = wave
      this.updateColors()
    }

    // Update score display (throttled to 10Hz: a score ticker does not need
    // per-frame DOM writes, which force per-frame style recalc + layout).
    // Gate on the numeric score first: skips padStart/template alloc at 60Hz.
    // Both caches are committed only on the frame that actually re-renders, so
    // a change deferred by the throttle is re-applied on the next update call
    // (a change that then stays constant can never be swallowed).
    const now = performance.now()
    if (score !== this.lastScoreValue && now - this.lastScoreUpdate >= 100) {
      this.lastScoreUpdate = now
      this.lastScoreValue = score
      const scoreText = `${t.hud.score}: ${score.toString().padStart(5, '0')}`
      if (scoreText !== this.lastScoreText) {
        this.scoreElement.textContent = scoreText
        this.lastScoreText = scoreText
      }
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

    // Update level info display (only when the value changes; also avoids
    // building the template string 60x/s when nothing changed)
    if (wave !== this.lastLevelWave || asteroidsRemaining !== this.lastLevelRocks) {
      this.lastLevelWave = wave
      this.lastLevelRocks = asteroidsRemaining
      const levelInfoText = `${t.hud.level} ${wave} | ${t.hud.rocks}: ${asteroidsRemaining}`
      if (levelInfoText !== this.lastLevelInfoText) {
        this.levelInfoElement.textContent = levelInfoText
        this.lastLevelInfoText = levelInfoText
      }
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
      const signature = [
        t.hud.gameOver,
        isHighScore ? t.highscores.title : '',
        `${t.hud.finalScore}: ${score.toString().padStart(5, '0')}`,
        scores ? scores.map(s => `${s.name}${s.score}`).join('|') : '',
        t.hud.clickToRestart,
      ].join('|')

      // Two collision handlers can both reach game over in the same frame;
      // re-building and re-binding the click handler is pure waste.
      if (this.gameOverElement.style.display === 'block' && signature === this.lastGameOverHTML) {
        return
      }
      this.lastGameOverHTML = signature
      const el = this.gameOverElement
      el.replaceChildren()

      makeEl('div', t.hud.gameOver, '', el)
      if (isHighScore) {
        makeEl('span', t.highscores.title, 'color: #ffd700; font-size: clamp(16px, 3vw, 24px);', el)
        el.appendChild(document.createElement('br'))
      }
      makeEl('div', `${t.hud.finalScore}: ${score.toString().padStart(5, '0')}`, '', el)

      // Hall of Fame table
      if (scores && scores.length > 0) {
        const medalEmojis = ['🥇', '🥈', '🥉']
        makeEl('span', t.highscores.hallOfFame, 'color: #ffd700; font-size: clamp(14px, 2.5vw, 20px); margin-top: clamp(10px, 2vh, 20px); display:inline-block;', el)
        el.appendChild(document.createElement('br'))
        const table = document.createElement('table')
        table.setAttribute('style', "margin-top: 8px; font-family: 'Orbitron', sans-serif; font-size: clamp(10px, 2vw, 14px); border-collapse: collapse;")
        for (let i = 0; i < scores.length; i++) {
          const s = scores[i]
          const rankLabel = i < 3 ? medalEmojis[i] : `${i + 1}`
          const color = i === 0 ? '#ffd700' : i === 1 ? '#c0c0c0' : i === 2 ? '#cd7f32' : '#ffffff'
          const tr = document.createElement('tr')
          tr.setAttribute('style', `color: ${color};`)
          const td1 = makeEl('td', rankLabel, 'padding: 2px 12px 2px 4px; text-align:center;', tr)
          const td2 = makeEl('td', s.name, 'padding: 2px 8px;', tr)
          const td3 = makeEl('td', s.score.toString().padStart(5, '0'), 'padding: 2px 4px 2px 8px; text-align:right;', tr)
          table.appendChild(tr)
        }
        el.appendChild(table)
      }

      makeEl('span', t.hud.clickToRestart, 'font-size: clamp(16px, 3vw, 24px); margin-top: clamp(10px, 2vh, 20px); display:inline-block;', el)
      el.style.display = 'block'
      el.style.cursor = 'pointer'
      this.gameOverShown = true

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

  // Only hides the name-entry overlay; the score/name are already stored by
  // HighScoreManager in the caller, hence the ignored parameters.
  public saveHighScoreName(_score: number, _name: string): void {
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
    const tbody = el.querySelector('.hof-full-table tbody') as HTMLElement | null
    if (tbody) {
      tbody.replaceChildren()
      for (let i = 0; i < scores.length; i++) {
        const s = scores[i]
        const rankLabel = i < 3 ? medalEmojis[i] : `${i + 1}`
        const color = i === 0 ? '#ffd700' : i === 1 ? '#c0c0c0' : i === 2 ? '#cd7f32' : '#ffffff'
        const tr = document.createElement('tr')
        tr.setAttribute('style', `color: ${color};`)
        makeEl('td', rankLabel, 'padding: 6px 20px 6px 8px; text-align:center;', tr)
        makeEl('td', s.name, 'padding: 6px 14px;', tr)
        makeEl('td', s.score.toString().padStart(5, '0'), 'padding: 6px 8px 6px 14px; text-align:right;', tr)
        tbody.appendChild(tr)
      }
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
    const el = this.notificationElement
    el.textContent = message
    el.style.color = color

    // Coloured halo matching the power-up colour, so the text still reads over
    // bright explosions. Written once per notification, never per frame.
    const glow = size === 'small' ? 8 : size === 'medium' ? 14 : 22
    el.style.textShadow =
      `2px 2px 4px rgba(0,0,0,0.8), 0 0 ${glow}px ${color}, 0 0 ${glow * 2}px ${color}`

    // Set font size based on notification type
    switch (size) {
      case 'large':
        // Power-ups: largest (default)
        el.style.fontSize = 'clamp(20px, 5vw, 36px)'
        break
      case 'medium':
        // Buildups: medium size
        el.style.fontSize = 'clamp(14px, 3.5vw, 24px)'
        break
      case 'small':
        // Swarm messages: smallest
        el.style.fontSize = 'clamp(12px, 2.5vw, 18px)'
        break
    }

    // A new notification replaces the running one outright: cancel its
    // animations and timer, otherwise the old fade-out hides the new text.
    this.cancelNotificationAnimation()
    if (this.notificationTimer !== undefined) {
      clearTimeout(this.notificationTimer)
      this.notificationTimer = undefined
    }

    // Entrance: pop in with a slight overshoot (arcade "stamp"), then drift up
    // a few pixels while it holds, then fade out shrinking a little. Like the
    // level announcement, only opacity and transform are animated, so the whole
    // thing runs on the compositor — no layout, no repaint of the canvas on the
    // frame a power-up is picked up. Every keyframe repeats translateX(-50%)
    // because that is the element's own centring transform.
    if (typeof el.animate === 'function') {
      const totalMs = Math.max(duration, 0.9) * 1000
      const fadeOutMs = 350
      const holdEnd = 1 - fadeOutMs / totalMs
      const pop = size === 'large' ? 1.14 : size === 'medium' ? 1.1 : 1.06

      this.notificationAnimations.push(el.animate([
        { offset: 0, opacity: 0, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1.2)' },
        { offset: 0.08, opacity: 1 },
        { offset: holdEnd, opacity: 1, easing: 'ease-in' },
        { offset: 1, opacity: 0 }
      ], { duration: totalMs, fill: 'none' }))

      this.notificationAnimations.push(el.animate([
        { offset: 0, transform: 'translateX(-50%) translateY(14px) scale(0.6)', easing: 'cubic-bezier(0.2, 1.4, 0.4, 1)' },
        { offset: 0.06, transform: 'translateX(-50%) translateY(0px) scale(1)', easing: 'ease-in-out' },
        { offset: 0.1, transform: `translateX(-50%) translateY(0px) scale(${pop})`, easing: 'ease-in-out' },
        { offset: 0.16, transform: 'translateX(-50%) translateY(0px) scale(1)', easing: 'linear' },
        { offset: 1, transform: 'translateX(-50%) translateY(-18px) scale(0.94)' }
      ], { duration: totalMs, fill: 'none' }))
      // fill: 'none' is enough: both animations end where the element's own
      // inline styles put it (opacity 0, translateX(-50%)), so no compositor
      // layer is kept alive once the notification is over.
      return
    }

    // Legacy fallback (no Element.animate): plain fade in, timer-driven fade out
    // after the hold, with no pop and no drift.
    el.style.opacity = '1'
    this.notificationTimer = setTimeout(() => {
      this.notificationTimer = undefined
      el.style.opacity = '0'
    }, duration * 1000)
  }

  private cancelNotificationAnimation(): void {
    for (let i = 0; i < this.notificationAnimations.length; i++) {
      this.notificationAnimations[i].cancel()
    }
    this.notificationAnimations.length = 0
  }

  public showLevelAnnouncement(level: number) {
    const t = this.i18n.getTranslations()
    const el = this.levelAnnouncementElement
    // The node already exists (built once in the constructor); only its text
    // string changes, once per level. No innerHTML, no node rebuild.
    el.textContent = `${t.hud.level} ${level}`

    // Waves can be cleared faster than the 2.5s animation, so a previous
    // announcement may still be running: cancel it before restarting.
    this.cancelAnnouncementAnimation()
    this.clearAnnouncementTimers()

    // Animate with the Web Animations API. The old CSS-transition version had
    // to set `transition: none`, then READ `offsetWidth` so the browser would
    // commit it, then set the transition and the target values again. That
    // offsetWidth read forced a synchronous style recalc + layout of the whole
    // page (canvas container included) on the level-change frame, which is
    // exactly the frame that already pays for spawning the new level.
    // Cancelling a WAAPI animation restarts it without any layout read, and the
    // keyframes below touch only transform/opacity, so the whole animation runs
    // on the compositor (no layout, no style-triggered repaint of the canvas).
    // Timing matches the old transitions: 0.3s opacity fade-in, 0.5s scale-up
    // (ease-out), pulse 1 -> 1.1 at 0.5s and back at 0.7s (0.2s ease-in-out),
    // fade-out 2.0s -> 2.5s (ease-in).
    if (typeof el.animate === 'function') {
      const duration = 2500
      // Two animations because opacity and transform have different segment
      // boundaries; both are compositor-friendly properties.
      this.announcementAnimations.push(el.animate([
        { offset: 0, opacity: 0, easing: 'ease-out' },
        { offset: 0.12, opacity: 1 },              // 300ms
        { offset: 0.8, opacity: 1, easing: 'ease-in' },
        { offset: 1, opacity: 0 }                  // 2000ms -> 2500ms
      ], { duration, fill: 'none' }))
      this.announcementAnimations.push(el.animate([
        { offset: 0, transform: 'translate(-50%, -50%) scale(0.5)', easing: 'ease-out' },
        { offset: 0.2, transform: 'translate(-50%, -50%) scale(1)', easing: 'ease-in-out' },   // 500ms
        { offset: 0.28, transform: 'translate(-50%, -50%) scale(1.1)', easing: 'ease-in-out' }, // 700ms
        { offset: 0.36, transform: 'translate(-50%, -50%) scale(1)' },                            // 900ms
        { offset: 1, transform: 'translate(-50%, -50%) scale(1)' }
      ], { duration, fill: 'none' }))
      // fill: 'none' is enough because both animations end on the element's
      // own inline values (opacity 0, translate(-50%, -50%)), so no
      // compositor layer is kept alive after the announcement finishes.
      return
    }

    // Legacy fallback (no Element.animate): show the announcement and fade it
    // out on a timer without the scale pulse and, importantly, without the
    // forced reflow the old transition restart required.
    el.style.opacity = '1'
    this.scheduleAnnouncement(() => {
      el.style.opacity = '0'
    }, 2000)
  }

  private cancelAnnouncementAnimation(): void {
    for (let i = 0; i < this.announcementAnimations.length; i++) {
      this.announcementAnimations[i].cancel()
    }
    this.announcementAnimations.length = 0
  }

  private scheduleAnnouncement(step: () => void, delayMs: number): void {
    this.announcementTimers.push(setTimeout(step, delayMs))
  }

  private clearAnnouncementTimers(): void {
    for (let i = 0; i < this.announcementTimers.length; i++) {
      clearTimeout(this.announcementTimers[i])
    }
    this.announcementTimers.length = 0
  }

  public updateActiveEffects(effects: Map<string, { remaining: number, data?: any }>) {
    const t = this.i18n.getTranslations()

    if (effects.size === 0) {
      if (this.lastEffectsHTML !== '') {
        this.activeEffectsElement.replaceChildren()
        this.lastEffectsHTML = ''
      }
      this.lastEffectsSize = 0
      return
    }

    // The rendered values only change at 1Hz (ceil(remaining), 10% bar steps),
    // so skip rebuilding the HTML string at 60Hz. Rebuild immediately when the
    // set of active effects changes, otherwise at most every 100ms.
    const now = performance.now()
    if (effects.size === this.lastEffectsSize && now - this.lastEffectsBuild < 100) return
    this.lastEffectsBuild = now
    this.lastEffectsSize = effects.size

    const rows: { color: string, label: string }[] = []
    effects.forEach((effect, type) => {
      const remaining = Math.ceil(effect.remaining)
      const percent = Math.max(0, Math.min(100, effect.data?.percent || 100)) // Clamp to 0-100
      const barLength = Math.max(0, Math.min(10, Math.floor(percent / 10))) // Clamp to 0-10
      const bar = '█'.repeat(barLength) + '░'.repeat(10 - barLength)

      switch (type) {
        case 'rapidFire':
          rows.push({ color: '#ff00ff', label: `⚡ ${t.activeEffects.rapidFire}: [${bar}] ${remaining}${t.time.seconds}` })
          break
        case 'spreadShot':
          rows.push({ color: '#00ff00', label: `🔫 ${t.activeEffects.spreadShot}: [${bar}] ${remaining}${t.time.seconds}` })
          break
        case 'longRange':
          rows.push({ color: '#ff8800', label: `🎯 ${t.activeEffects.longRange}: [${bar}] ${remaining}${t.time.seconds}` })
          break
        case 'shield':
          const hits = effect.data?.hits || 0
          rows.push({ color: '#00ffff', label: `🛡️ ${t.activeEffects.shield}: [${bar}] ${remaining}${t.time.seconds} (${hits} ${t.activeEffects.hits})` })
          break
        case 'laser':
          rows.push({ color: '#00ffff', label: `⚡ ${t.activeEffects.laser}: [${bar}] ${remaining}${t.time.seconds}` })
          break
        case 'scoreMultiplier':
          rows.push({ color: '#ffd700', label: `★ ${t.activeEffects.scoreMultiplier}: [${bar}] ${remaining}${t.time.seconds}` })
          break
      }
    })

    const html = rows.map(r => `${r.color}|${r.label}`).join('|')
    // Write only when the string changes (ceil(remaining) / bar update ~1Hz)
    if (html !== this.lastEffectsHTML) {
      this.activeEffectsElement.replaceChildren()
      for (const row of rows) {
        makeEl('div', row.label, `color: ${row.color}; margin-bottom: 5px;`, this.activeEffectsElement)
      }
      this.lastEffectsHTML = html
    }
  }

  public updateBossHealth(currentHealth: number, maxHealth: number, phase: number, shieldHits: number = 0, hasShield: boolean = false) {
    if (currentHealth <= 0 || maxHealth <= 0) {
      // Hide boss health bar (write only when currently visible)
      if (this.lastBossVisible) {
        this.bossHealthElement.style.opacity = '0'
        this.lastBossVisible = false
        this.lastBossText = ''
      }
      return
    }

    // Show boss health bar (style write only on the hidden -> visible edge;
    // writing opacity every frame forced a style recalc each boss-battle frame)
    if (!this.lastBossVisible) {
      this.bossHealthElement.style.opacity = '1'
      this.lastBossVisible = true
    }

    // This method runs every frame while a boss is alive. The DOM write below
    // is already gated on the text changing, but the 20-character bar string,
    // its repeat() calls and the template string were rebuilt 60x/s. Gate on
    // the raw integer inputs first so an unchanged frame allocates nothing.
    if (currentHealth === this.lastBossHealth && maxHealth === this.lastBossMaxHealth &&
        phase === this.lastBossPhase && shieldHits === this.lastBossShieldHits &&
        hasShield === this.lastBossHasShield) {
      return
    }
    this.lastBossHealth = currentHealth
    this.lastBossMaxHealth = maxHealth
    this.lastBossPhase = phase
    this.lastBossShieldHits = shieldHits
    this.lastBossHasShield = hasShield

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
    this.clearAnnouncementTimers()
    this.cancelAnnouncementAnimation()
    this.cancelNotificationAnimation()
    if (this.notificationTimer !== undefined) {
      clearTimeout(this.notificationTimer)
      this.notificationTimer = undefined
    }
    if (this.restartHandler) {
      this.gameOverElement.removeEventListener('click', this.restartHandler)
      this.restartHandler = undefined
    }

    // Remove every element this HUD created: notification, active effects and
    // the level announcement used to be left behind in the container.
    const elements: HTMLElement[] = [
      this.scoreElement,
      this.livesElement,
      this.levelInfoElement,
      this.gameOverElement,
      this.bossHealthElement,
      this.highScoreElement,
      this.notificationElement,
      this.activeEffectsElement,
      this.levelAnnouncementElement
    ]
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i]
      if (el.parentElement) {
        el.parentElement.removeChild(el)
      }
    }
  }
}