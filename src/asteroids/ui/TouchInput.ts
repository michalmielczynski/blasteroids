import { Input } from '../systems/Input'

export class TouchInputManager {
  private container: HTMLDivElement | null = null
  private joystickBase: HTMLDivElement | null = null
  private joystickKnob: HTMLDivElement | null = null
  private fireButton: HTMLDivElement | null = null
  private pauseButton: HTMLDivElement | null = null
  private input: Input | null = null

  // Joystick state
  private joystickActive: boolean = false
  private joystickCenterX: number = 0
  private joystickCenterY: number = 0
  private readonly JOYSTICK_MAX_RADIUS: number = 25

  // Touch event references for cleanup
  private touchStartHandler?: (e: TouchEvent) => void
  private touchMoveHandler?: (e: TouchEvent) => void
  private touchEndHandler?: (e: TouchEvent) => void
  private fireTouchStartHandler?: (e: TouchEvent) => void
  private fireTouchEndHandler?: (e: TouchEvent) => void
  private pauseClickHandler?: () => void

  // Screen size threshold for showing controls
  private readonly SCREEN_WIDTH_THRESHOLD: number = 768

  isTouchDevice(): boolean {
    return ('ontouchstart' in window) || (navigator.maxTouchPoints > 0)
  }

  shouldShowControls(): boolean {
    if (!this.isTouchDevice()) return false
    return window.innerWidth <= this.SCREEN_WIDTH_THRESHOLD
  }

  enable(input: Input): void {
    this.input = input

    if (!this.shouldShowControls()) return

    this.createUI()
    this.attachEventListeners()
  }

  disable(): void {
    this.detachEventListeners()

    if (this.container && this.container.parentElement) {
      this.container.parentElement.removeChild(this.container)
    }

    this.container = null
    this.joystickBase = null
    this.joystickKnob = null
    this.fireButton = null
    this.pauseButton = null
    this.input = null
  }

  private createUI(): void {
    // Main container
    this.container = document.createElement('div')
    this.container.className = 'touch-controls-container'
    this.container.style.display = 'flex'
    this.container.style.position = 'fixed'
    this.container.style.bottom = '0'
    this.container.style.left = '0'
    this.container.style.width = '100%'
    this.container.style.height = '100%'
    this.container.style.pointerEvents = 'none'
    this.container.style.zIndex = '998'

    // Joystick area (left side)
    const joystickArea = document.createElement('div')
    joystickArea.className = 'touch-joystick-area'
    joystickArea.style.position = 'absolute'
    joystickArea.style.bottom = '20px'
    joystickArea.style.left = '20px'
    joystickArea.style.pointerEvents = 'auto'

    this.joystickBase = document.createElement('div')
    this.joystickBase.className = 'touch-joystick-base'
    this.joystickBase.style.position = 'relative'

    this.joystickKnob = document.createElement('div')
    this.joystickKnob.className = 'touch-joystick-knob'
    this.joystickBase.appendChild(this.joystickKnob!)

    joystickArea.appendChild(this.joystickBase!)
    this.container!.appendChild(joystickArea)

    // Right side controls container (fire + pause)
    const rightControls = document.createElement('div')
    rightControls.style.position = 'absolute'
    rightControls.style.bottom = '20px'
    rightControls.style.right = '20px'
    rightControls.style.display = 'flex'
    rightControls.style.flexDirection = 'column'
    rightControls.style.alignItems = 'center'
    rightControls.style.gap = '15px'
    rightControls.style.pointerEvents = 'auto'

    // Fire button
    this.fireButton = document.createElement('div')
    this.fireButton.className = 'touch-fire-btn'
    this.fireButton.textContent = 'FIRE'
    this.fireButton.style.display = 'flex'
    this.fireButton.style.alignItems = 'center'
    this.fireButton.style.justifyContent = 'center'
    this.fireButton.style.fontFamily = "'Orbitron', system-ui, sans-serif"
    this.fireButton.style.fontSize = '10px'
    this.fireButton.style.fontWeight = 'bold'
    this.fireButton.style.color = 'rgba(255, 100, 100, 0.8)'
    this.fireButton.style.pointerEvents = 'auto'
    rightControls.appendChild(this.fireButton!)

    // Pause button (top-right corner)
    const pauseArea = document.createElement('div')
    pauseArea.style.position = 'absolute'
    pauseArea.style.top = '60px'
    pauseArea.style.right = '10px'
    pauseArea.style.pointerEvents = 'auto'

    this.pauseButton = document.createElement('div')
    this.pauseButton.className = 'touch-pause-btn'
    this.pauseButton.textContent = 'II'
    pauseArea.appendChild(this.pauseButton!)
    this.container!.appendChild(pauseArea)

    this.container!.appendChild(rightControls)

    // Add to body
    document.body.appendChild(this.container!)
  }

  private attachEventListeners(): void {
    if (!this.joystickBase || !this.fireButton) return

    // Joystick touch events
    this.touchStartHandler = (e: TouchEvent) => {
      if (e.target === this.joystickBase || e.target === this.joystickKnob) {
        e.preventDefault()
        this.handleJoystickTouchStart(e)
      }
    }

    this.touchMoveHandler = (e: TouchEvent) => {
      if (this.joystickActive) {
        e.preventDefault()
        this.handleJoystickTouchMove(e)
      }
    }

    this.touchEndHandler = (e: TouchEvent) => {
      if (this.joystickActive) {
        e.preventDefault()
        this.handleJoystickTouchEnd()
      }
    }

    // Fire button touch events
    this.fireTouchStartHandler = (e: TouchEvent) => {
      e.preventDefault()
      this.handleFireButtonPress(true)
    }

    this.fireTouchEndHandler = (e: TouchEvent) => {
      e.preventDefault()
      this.handleFireButtonPress(false)
    }

    // Pause button click/touch
    this.pauseClickHandler = () => {
      if (this.input) {
        const event = new KeyboardEvent('keydown', { code: 'Escape' })
        window.dispatchEvent(event)
      }
    }

    this.joystickBase!.addEventListener('touchstart', this.touchStartHandler, { passive: false })
    document.addEventListener('touchmove', this.touchMoveHandler, { passive: false })
    document.addEventListener('touchend', this.touchEndHandler, { passive: false })

    this.fireButton!.addEventListener('touchstart', this.fireTouchStartHandler, { passive: false })
    this.fireButton!.addEventListener('touchend', this.fireTouchEndHandler, { passive: false })
    this.fireButton!.addEventListener('touchcancel', this.fireTouchEndHandler, { passive: false })

    if (this.pauseButton) {
      this.pauseButton.addEventListener('click', this.pauseClickHandler)
      this.pauseButton.addEventListener('touchend', this.pauseClickHandler)
    }
  }

  private detachEventListeners(): void {
    if (this.joystickBase && this.touchStartHandler) {
      this.joystickBase.removeEventListener('touchstart', this.touchStartHandler)
    }
    if (this.touchMoveHandler) {
      document.removeEventListener('touchmove', this.touchMoveHandler)
    }
    if (this.touchEndHandler) {
      document.removeEventListener('touchend', this.touchEndHandler)
    }
    if (this.fireButton && this.fireTouchStartHandler) {
      this.fireButton.removeEventListener('touchstart', this.fireTouchStartHandler)
    }
    if (this.fireButton && this.fireTouchEndHandler) {
      this.fireButton.removeEventListener('touchend', this.fireTouchEndHandler)
      this.fireButton.removeEventListener('touchcancel', this.fireTouchEndHandler)
    }
    if (this.pauseButton && this.pauseClickHandler) {
      this.pauseButton.removeEventListener('click', this.pauseClickHandler)
      this.pauseButton.removeEventListener('touchend', this.pauseClickHandler)
    }

    this.joystickActive = false
  }

  private handleJoystickTouchStart(e: TouchEvent): void {
    if (!this.joystickBase || !this.input) return

    const rect = this.joystickBase.getBoundingClientRect()
    this.joystickCenterX = rect.left + rect.width / 2
    this.joystickCenterY = rect.top + rect.height / 2
    this.joystickActive = true

    this.updateJoystickFromTouch(e.touches[0])
  }

  private handleJoystickTouchMove(e: TouchEvent): void {
    if (!this.joystickActive || !this.input) return
    this.updateJoystickFromTouch(e.touches[0])
  }

  private handleJoystickTouchEnd(): void {
    if (!this.joystickBase || !this.joystickKnob || !this.input) return

    this.joystickActive = false
    this.joystickKnob.style.transform = 'translate(-50%, -50%)'
    this.input.setTouchThrust(0)
    this.input.setTouchRotation(0)
  }

  private updateJoystickFromTouch(touch: Touch): void {
    if (!this.joystickBase || !this.joystickKnob || !this.input) return

    const dx = touch.clientX - this.joystickCenterX
    const dy = touch.clientY - this.joystickCenterY

    // Calculate distance and angle
    const distance = Math.sqrt(dx * dx + dy * dy)
    const maxRadius = this.JOYSTICK_MAX_RADIUS

    // Clamp to max radius
    const clampedDistance = Math.min(distance, maxRadius)
    const ratio = distance > 0 ? clampedDistance / distance : 0

    const knobX = dx * ratio
    const knobY = dy * ratio

    this.joystickKnob.style.transform = `translate(calc(-50% + ${knobX}px), calc(-50% + ${knobY}px))`

    // Map joystick input to game controls:
    // Y-axis (up/down) -> thrust (push up = negative dy = thrust)
    // X-axis (left/right) -> rotation (push left = rotate left, push right = rotate right)
    const normalizedDy = -dy / maxRadius  // Invert Y so pushing up = positive thrust
    const normalizedDx = dx / maxRadius   // Pushing right = positive rotation

    const thrust = Math.max(0, normalizedDy)
    const rotation = normalizedDx

    this.input.setTouchThrust(thrust)
    this.input.setTouchRotation(rotation)
  }

  private handleFireButtonPress(pressed: boolean): void {
    if (!this.fireButton || !this.input) return

    this.input.setTouchShoot(pressed)

    if (pressed) {
      this.fireButton.classList.add('active')
    } else {
      this.fireButton.classList.remove('active')
    }
  }
}
