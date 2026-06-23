import * as THREE from 'three'

export interface ShakeConfig {
  intensity: number
  duration: number
  frequency: number
}

export type ShakeType = 'impact' | 'explosion' | 'continuous'

export class CameraController {
  private camera: THREE.OrthographicCamera
  private originalPosition: THREE.Vector3
  private targetPosition: THREE.Vector3
  private currentShake: THREE.Vector3

  // Shake system
  private shakes: Array<{
    type: ShakeType
    config: ShakeConfig
    elapsed: number
  }> = []

  private shakePresets: Record<ShakeType, ShakeConfig> = {
    impact: { intensity: 0.08, duration: 0.12, frequency: 30 },
    explosion: { intensity: 0.15, duration: 0.25, frequency: 20 },
    continuous: { intensity: 0.03, duration: 0.05, frequency: 60 }
  }

  // Camera follow settings
  private followEnabled: boolean = false
  private followSmoothing: number = 0.1
  private lookAheadFactor: number = 0.3
  private cameraMovementFactor: number = 0.5 // Restricts camera movement to keep action in center

  // Playfield boundaries for camera clamping
  private playfieldWidth: number = 0
  private playfieldHeight: number = 0

  // Zoom settings
  private baseFrustumSize: number = 20
  private targetFrustumSize: number = 20
  private currentFrustumSize: number = 20
  private zoomSmoothing: number = 0.05

  constructor(camera: THREE.OrthographicCamera) {
    this.camera = camera
    this.originalPosition = new THREE.Vector3()
    this.targetPosition = new THREE.Vector3()
    this.currentShake = new THREE.Vector3()

    // Store initial camera position
    this.originalPosition.copy(camera.position)
    this.targetPosition.copy(camera.position)
  }

  /**
   * Add a screen shake effect
   * @param type - Type of shake (impact, explosion, continuous)
   * @param intensityMultiplier - Optional multiplier for intensity (default 1.0)
   */
  public addShake(type: ShakeType, intensityMultiplier: number = 1.0): void {
    const config = { ...this.shakePresets[type] }
    config.intensity *= intensityMultiplier

    this.shakes.push({
      type,
      config,
      elapsed: 0
    })
  }

  /**
   * Enable camera following with look-ahead
   * @param enabled - Whether to enable camera follow
   */
  public setFollowEnabled(enabled: boolean): void {
    this.followEnabled = enabled
  }

  /**
   * Set the look-ahead factor (how much the camera leads based on velocity)
   * @param factor - Look-ahead factor (0 = no look-ahead, higher = more lead)
   */
  public setLookAheadFactor(factor: number): void {
    this.lookAheadFactor = factor
  }

  /**
   * Set playfield boundaries for camera clamping
   * @param width - Playfield width
   * @param height - Playfield height
   */
  public setPlayfieldBounds(width: number, height: number): void {
    this.playfieldWidth = width
    this.playfieldHeight = height
  }

  /**
   * Update camera follow target based on ship position and velocity
   * @param position - Target position (usually ship position)
   * @param velocity - Target velocity (for look-ahead)
   */
  public updateFollowTarget(position: THREE.Vector3, velocity: THREE.Vector3): void {
    if (!this.followEnabled) {
      this.targetPosition.copy(this.originalPosition)
      return
    }

    // Calculate look-ahead based on velocity
    const lookAhead = velocity.clone().multiplyScalar(this.lookAheadFactor)

    // Set target position to follow ship with look-ahead
    this.targetPosition.set(
      position.x + lookAhead.x,
      position.y + lookAhead.y,
      this.originalPosition.z
    )

    // Clamp camera position to keep action in golden center of viewport
    // CRITICAL: Must ensure ship never goes off-screen!
    if (this.playfieldWidth > 0 && this.playfieldHeight > 0) {
      const viewportWidth = this.camera.right - this.camera.left
      const viewportHeight = this.camera.top - this.camera.bottom

      // Calculate maximum camera movement (playfield bounds minus viewport size)
      // Multiply by factor < 1.0 to restrict camera movement
      // This keeps player in center area when reaching playfield edges
      const maxX = Math.max(0, (this.playfieldWidth - viewportWidth) / 2) * this.cameraMovementFactor
      const maxY = Math.max(0, (this.playfieldHeight - viewportHeight) / 2) * this.cameraMovementFactor

      // Apply restricted camera movement
      this.targetPosition.x = Math.max(-maxX, Math.min(maxX, this.targetPosition.x))
      this.targetPosition.y = Math.max(-maxY, Math.min(maxY, this.targetPosition.y))

      // SAFETY CHECK: Ensure player never leaves viewport
      // Calculate player position relative to restricted camera
      const playerRelativeX = position.x - this.targetPosition.x
      const playerRelativeY = position.y - this.targetPosition.y

      // Calculate safe zone (keep player within 80% of viewport to ensure visibility)
      const safeZoneX = (viewportWidth / 2) * 0.8
      const safeZoneY = (viewportHeight / 2) * 0.8

      // If player would be outside safe zone, move camera to keep them visible
      if (Math.abs(playerRelativeX) > safeZoneX) {
        const sign = playerRelativeX > 0 ? 1 : -1
        this.targetPosition.x = position.x - (safeZoneX * sign)
      }
      if (Math.abs(playerRelativeY) > safeZoneY) {
        const sign = playerRelativeY > 0 ? 1 : -1
        this.targetPosition.y = position.y - (safeZoneY * sign)
      }

      // Final clamp: ensure camera never shows outside playfield
      const absoluteMaxX = Math.max(0, (this.playfieldWidth - viewportWidth) / 2)
      const absoluteMaxY = Math.max(0, (this.playfieldHeight - viewportHeight) / 2)
      this.targetPosition.x = Math.max(-absoluteMaxX, Math.min(absoluteMaxX, this.targetPosition.x))
      this.targetPosition.y = Math.max(-absoluteMaxY, Math.min(absoluteMaxY, this.targetPosition.y))
    }
  }

  /**
   * Set target zoom based on game state (e.g., ship speed)
   * @param frustumSize - Target frustum size
   */
  public setTargetZoom(frustumSize: number): void {
    this.targetFrustumSize = frustumSize
  }

  /**
   * Update camera controller - call this every frame
   * @param deltaTime - Time since last frame
   */
  public update(deltaTime: number): void {
    // Update all active shakes
    this.updateShakes(deltaTime)

    // Smooth camera follow
    if (this.followEnabled) {
      this.camera.position.lerp(this.targetPosition, this.followSmoothing)
    } else {
      this.camera.position.copy(this.originalPosition)
    }

    // Apply shake offset
    this.camera.position.add(this.currentShake)

    // Update zoom
    this.updateZoom(deltaTime)
  }

  /**
   * Update all active screen shakes
   */
  private updateShakes(deltaTime: number): void {
    this.currentShake.set(0, 0, 0)

    // Update and accumulate all active shakes
    for (let i = this.shakes.length - 1; i >= 0; i--) {
      const shake = this.shakes[i]
      shake.elapsed += deltaTime

      // Remove expired shakes
      if (shake.elapsed >= shake.config.duration) {
        this.shakes.splice(i, 1)
        continue
      }

      // Calculate shake offset with falloff
      const shakeOffset = this.calculateShakeOffset(shake)
      this.currentShake.add(shakeOffset)
    }
  }

  /**
   * Calculate shake offset using sine wave and quadratic falloff
   */
  private calculateShakeOffset(shake: {
    type: ShakeType
    config: ShakeConfig
    elapsed: number
  }): THREE.Vector3 {
    const { config, elapsed } = shake
    const progress = elapsed / config.duration

    // Quadratic falloff (starts strong, ends gentle)
    const falloff = 1 - Math.pow(progress, 2)

    // Sine wave for smooth oscillation
    const angle = elapsed * config.frequency
    const offsetX = Math.sin(angle) * config.intensity * falloff
    const offsetY = Math.cos(angle * 1.3) * config.intensity * falloff // Different frequency for Y

    return new THREE.Vector3(offsetX, offsetY, 0)
  }

  /**
   * Update camera zoom with smooth interpolation
   */
  private updateZoom(deltaTime: number): void {
    // Smooth zoom transition
    this.currentFrustumSize += (this.targetFrustumSize - this.currentFrustumSize) * this.zoomSmoothing

    // Only update if zoom changed significantly
    if (Math.abs(this.currentFrustumSize - this.baseFrustumSize) > 0.01) {
      const aspect = (this.camera.right - this.camera.left) / (this.camera.top - this.camera.bottom)

      this.camera.left = -this.currentFrustumSize * aspect
      this.camera.right = this.currentFrustumSize * aspect
      this.camera.top = this.currentFrustumSize
      this.camera.bottom = -this.currentFrustumSize

      this.camera.updateProjectionMatrix()

      this.baseFrustumSize = this.currentFrustumSize
    }
  }

  /**
   * Reset camera to original position and clear all effects
   */
  public reset(): void {
    this.camera.position.copy(this.originalPosition)
    this.targetPosition.copy(this.originalPosition)
    this.currentShake.set(0, 0, 0)
    this.shakes = []
    this.currentFrustumSize = 20
    this.targetFrustumSize = 20
    this.camera.updateProjectionMatrix()
  }

  /**
   * Get the number of active shakes (useful for debugging)
   */
  public getActiveShakeCount(): number {
    return this.shakes.length
  }
}
