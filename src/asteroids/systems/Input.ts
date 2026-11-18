/**
 * Minimal input surface the ship (and bench autopilot) needs.
 * Extracted so non-physical input sources can drive the ship without
 * requiring a full Input instance (which has private state).
 */
export interface ShipInput {
  isPressed(key: string): boolean
  wasJustPressed(key: string): boolean
}

/**
 * True when a global keyboard shortcut must NOT fire, because the key press
 * belongs to the Hall of Fame pilot-name field. Two cases:
 *  - the event comes from a focused text field (typing "PILOT" must not mean
 *    pause (P), fullscreen (F), fire (Space) or the preventDefault() that
 *    swallows Space / E / R / Z / X so they never reach the input),
 *  - the name-entry overlay is open at all, so a stray click that moves focus
 *    out of the field cannot resurrect the shortcuts mid-entry.
 */
export function isTextEntryActive(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  const tag = el?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) {
    return true
  }

  const overlay = document.getElementById('highscore-name-overlay')
  return overlay !== null && overlay.style.display !== 'none'
}

export class Input {
  private keys: { [key: string]: boolean } = {}
  private justPressed: { [key: string]: boolean } = {} // Track keys just pressed this frame
  private debug: boolean = false // Set to true to enable debug logging

  // Touch/virtual input state
  private touchThrust: number = 0      // 0-1, how much thrust from joystick
  private touchRotation: number = 0    // -1 to 1, left/right rotation from joystick
  private touchShoot: boolean = false   // true if fire button pressed

  constructor() {
    window.addEventListener('keydown', this.handleKeyDown.bind(this))
    window.addEventListener('keyup', this.handleKeyUp.bind(this))
  }

  private handleKeyDown(event: KeyboardEvent) {
    // Keys typed into the pilot-name field are text, not game input.
    if (isTextEntryActive(event.target)) return

    // Prevent default browser behavior for game keys
    if (this.isGameKey(event.code)) {
      event.preventDefault()
    }

    // Only set to true if not already pressed (prevents key repeat)
    if (!this.keys[event.code]) {
      this.keys[event.code] = true
      this.justPressed[event.code] = true // Mark as just pressed

      if (this.debug) {
        console.log('Key down:', event.code, '| Active keys:', this.getActiveKeys())
      }
    }
  }

  private handleKeyUp(event: KeyboardEvent) {
    if (isTextEntryActive(event.target)) return

    // Prevent default browser behavior for game keys
    if (this.isGameKey(event.code)) {
      event.preventDefault()
    }

    this.keys[event.code] = false

    if (this.debug) {
      console.log('Key up:', event.code, '| Active keys:', this.getActiveKeys())
    }
  }

  private isGameKey(code: string): boolean {
    // List of keys used by the game
    return code === 'ArrowUp' ||
           code === 'ArrowDown' ||
           code === 'ArrowLeft' ||
           code === 'ArrowRight' ||
           code === 'Space' ||
           code === 'ShiftLeft' ||
           code === 'ShiftRight' ||
           code === 'ControlLeft' ||
           code === 'ControlRight' ||
           code === 'KeyZ' ||
           code === 'KeyX' ||
           code === 'KeyP' ||
           code === 'KeyR' ||
           code === 'KeyE' // Summon powerup
  }

  // Check if any shoot key is pressed
  public isShootPressed(): boolean {
    return this.isPressed('Space') ||
           this.isPressed('ShiftLeft') ||
           this.isPressed('ShiftRight') ||
           this.isPressed('ControlLeft') ||
           this.isPressed('ControlRight') ||
           this.isPressed('KeyZ') ||
           this.isPressed('KeyX') ||
           this.touchShoot
  }

  public isPressed(key: string): boolean {
    if (this.keys[key]) return true

    // Consider touch input for directional keys
    switch (key) {
      case 'ArrowUp':
        return this.touchThrust > 0.1
      case 'ArrowLeft':
        return this.touchRotation < -0.1
      case 'ArrowRight':
        return this.touchRotation > 0.1
    }

    return false
  }

  public wasJustPressed(key: string): boolean {
    // Touch input doesn't support "just pressed" semantics (it's held, not tapped)
    const result = !!this.justPressed[key]
    if (result) {
      this.justPressed[key] = false // Clear after checking
    }
    return result
  }

  public setTouchThrust(value: number): void {
    this.touchThrust = Math.max(0, Math.min(1, value))
  }

  public setTouchRotation(value: number): void {
    this.touchRotation = Math.max(-1, Math.min(1, value))
  }

  public setTouchShoot(pressed: boolean): void {
    const wasPressed = this.touchShoot
    this.touchShoot = pressed
    if (pressed && !wasPressed) {
      // Register as just pressed for the shoot keys
      this.justPressed['Space'] = true
    }
  }

  public getTouchThrust(): number { return this.touchThrust }
  public getTouchRotation(): number { return this.touchRotation }
  public getTouchShoot(): boolean { return this.touchShoot }

  public getActiveKeys(): string[] {
    return Object.keys(this.keys).filter(key => this.keys[key])
  }

  public setDebug(enabled: boolean): void {
    this.debug = enabled
  }

  public dispose() {
    window.removeEventListener('keydown', this.handleKeyDown.bind(this))
    window.removeEventListener('keyup', this.handleKeyUp.bind(this))
  }
}