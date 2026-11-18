import * as THREE from 'three'
import type { Ship } from '../entities/Ship'
import { LightPool } from '../utils/LightPool'
import type { ParticleSystem } from './ParticleSystem'
import type { SoundManager } from './SoundManager'
import type { CameraController } from './CameraController'
import type { HUD } from '../ui/HUD'
import type { LocalizationManager } from '../../systems/LocalizationManager'

// The whole starfield (all four parallax layers) is one Points object with one
// draw call. Per-layer drift and rotation used to be applied by moving/rotating
// four separate Points objects; they are reconstructed here per vertex from
// aSpeed, so the layers keep their exact original motion. The CPU only writes
// three scalars and one vec2 per frame.
const STARFIELD_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;      // twinkle clock (seconds, wall clock like before)
  uniform float uSpinTime;  // accumulated rotation time (seconds)
  uniform vec2 uParallax;   // accumulated drift for speed == 1
  uniform float uTwinkle;   // 0 until the first update (flat 0.8, old initial opacity)

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aSpeed;
  attribute float aPhase;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float angle = 0.05 * uSpinTime * aSpeed;
    float c = cos(angle);
    float s = sin(angle);
    vec2 p = vec2(c * position.x - s * position.y, s * position.x + c * position.y)
           + uParallax * aSpeed;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, position.z, 1.0);
    gl_PointSize = aSize;

    float twinkle = sin(uTime * 3.0 + aPhase) * 0.5 + 0.5;
    vAlpha = mix(0.8, 0.5 + twinkle * 0.4, uTwinkle);
    vColor = aColor;
  }
`

// ShaderMaterial does not run three's tone mapping / output colour space for us;
// including these chunks keeps the star colours identical to the old
// PointsMaterial under the renderer's ACES tone mapping.
const STARFIELD_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    gl_FragColor = vec4(vColor, vAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

/**
 * Manages visual effects: starfield parallax, screen flashes, and dynamic lighting.
 */
export class VisualEffects {
  private starfield: THREE.Points | null = null
  private starMaterial: THREE.ShaderMaterial | null = null
  private starUniforms!: {
    uTime: { value: number }
    uSpinTime: { value: number }
    uParallax: { value: THREE.Vector2 }
    uTwinkle: { value: number }
  }
  private flashOverlay!: THREE.Mesh
  private flashOverlayMaterial!: THREE.MeshBasicMaterial
  private flashActive: boolean = false
  private flashStartTime: number = 0
  private flashDuration: number = 0
  private flashMaxOpacity: number = 0

  // References to Game.ts objects needed for visual effects
  private sceneRef!: THREE.Scene
  private lightPoolRef!: LightPool
  private shipRef!: Ship
  private particleSystemRef!: ParticleSystem
  private soundManagerRef!: SoundManager
  private cameraControllerRef!: CameraController
  private hudRef!: HUD
  private i18nRef!: LocalizationManager
  private playfieldWidthRef: number = 0
  private playfieldHeightRef: number = 0

  constructor(
    scene: THREE.Scene,
    lightPool: LightPool,
    ship: Ship,
    particleSystem: ParticleSystem,
    soundManager: SoundManager,
    cameraController: CameraController,
    hud: HUD,
    i18n: LocalizationManager,
    playfieldWidth: number,
    playfieldHeight: number
  ) {
    this.sceneRef = scene
    this.lightPoolRef = lightPool
    this.shipRef = ship
    this.particleSystemRef = particleSystem
    this.soundManagerRef = soundManager
    this.cameraControllerRef = cameraController
    this.hudRef = hud
    this.i18nRef = i18n
    this.playfieldWidthRef = playfieldWidth
    this.playfieldHeightRef = playfieldHeight
    this.createFlashOverlay()
    this.addStarfield()
  }

  // ── Flash overlay setup ────────────────────────────────────────

  private createFlashOverlay(): void {
    const flashGeometry = new THREE.PlaneGeometry(100, 100)
    this.flashOverlayMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false
    })
    this.flashOverlay = new THREE.Mesh(flashGeometry, this.flashOverlayMaterial)
    this.flashOverlay.position.z = 9 // In front of camera (camera is at z=10)
    this.flashOverlay.visible = false
    this.sceneRef.add(this.flashOverlay)
  }

  // ── Starfield ──────────────────────────────────────────────────

  private addStarfield(): void {
    const layerConfigs = [
      { count: 1200, size: 0.5, speed: 0.3, color: 0xaaaaff, depth: -4 },
      { count: 1000, size: 0.7, speed: 0.6, color: 0xffffee, depth: -3 },
      { count: 700, size: 1.0, speed: 1.0, color: 0xffffff, depth: -2 },
      { count: 400, size: 1.5, speed: 1.5, color: 0xffffcc, depth: -1 },
    ]

    let totalStars = 0
    for (let i = 0; i < layerConfigs.length; i++) totalStars += layerConfigs[i].count

    const positions = new Float32Array(totalStars * 3)
    const colors = new Float32Array(totalStars * 3)
    const sizes = new Float32Array(totalStars)
    const speeds = new Float32Array(totalStars)
    const phases = new Float32Array(totalStars)

    // Keep the random draw order of the old per-layer loop (including the one
    // draw per layer for its twinkle phase) so star placement is unchanged.
    const color = new THREE.Color()
    let index = 0
    for (let layer = 0; layer < layerConfigs.length; layer++) {
      const config = layerConfigs[layer]
      color.setHex(config.color) // converted to the renderer's working colour space
      const layerStart = index

      for (let i = 0; i < config.count; i++) {
        const p = index * 3
        positions[p] = THREE.MathUtils.randFloatSpread(200)
        positions[p + 1] = THREE.MathUtils.randFloatSpread(200)
        positions[p + 2] = config.depth + THREE.MathUtils.randFloatSpread(0.5)
        colors[p] = color.r
        colors[p + 1] = color.g
        colors[p + 2] = color.b
        // The old size attribute was ignored by PointsMaterial; using it now
        // gives each star a slightly different size at the same layer average.
        sizes[index] = config.size * (0.85 + Math.random() * 0.3)
        speeds[index] = config.speed
        index++
      }

      const layerPhase = Math.random() * Math.PI * 2
      for (let i = layerStart; i < index; i++) {
        // Golden-ratio offset: stars of a layer twinkle out of phase instead of
        // pulsing as one sheet, while the layer keeps its old phase.
        phases[i] = layerPhase + ((i * 0.6180339887498949) % 1) * 0.8 - 0.4
      }
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))

    this.starUniforms = {
      uTime: { value: 0 },
      uSpinTime: { value: 0 },
      uParallax: { value: new THREE.Vector2() },
      uTwinkle: { value: 0 },
    }

    this.starMaterial = new THREE.ShaderMaterial({
      uniforms: this.starUniforms,
      vertexShader: STARFIELD_VERTEX_SHADER,
      fragmentShader: STARFIELD_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    })

    const stars = new THREE.Points(geometry, this.starMaterial)
    // The object itself never moves: all motion happens in the vertex shader.
    stars.matrixAutoUpdate = false
    this.starfield = stars
    this.sceneRef.add(stars)
  }

  /** Update starfield parallax and twinkling each frame. */
  public updateStarfield(deltaTime: number): void {
    if (!this.starMaterial) return

    const uniforms = this.starUniforms
    const shipVelocity = this.shipRef.getVelocity()

    // Old code moved each layer by -velocity * dt * 0.15 * speed; accumulate the
    // speed-1 drift and let the shader scale it per star.
    const parallax = uniforms.uParallax.value
    parallax.x -= shipVelocity.x * deltaTime * 0.15
    parallax.y -= shipVelocity.y * deltaTime * 0.15
    uniforms.uSpinTime.value += deltaTime
    uniforms.uTime.value = performance.now() / 1000
    // Switch the field from the flat initial 0.8 opacity to twinkling.
    uniforms.uTwinkle.value = 1
  }

  // ── Screen flash ───────────────────────────────────────────────

  /** Create a full-screen flash overlay effect for celebrations. */
  public createScreenFlash(color: number = 0xffd700, duration: number = 0.8, maxOpacity: number = 0.6): void {
    this.flashOverlayMaterial.color.setHex(color)
    this.flashOverlayMaterial.opacity = maxOpacity
    this.flashOverlay.visible = true
    this.flashActive = true
    this.flashStartTime = performance.now()
    this.flashDuration = duration * 1000
    this.flashMaxOpacity = maxOpacity
  }

  /** Call each frame to fade out the flash overlay. Returns true while active. */
  public updateFlash(): boolean {
    if (!this.flashActive) return false

    const elapsed = performance.now() - this.flashStartTime
    const progress = elapsed / this.flashDuration

    if (progress >= 1.0) {
      this.flashOverlay.visible = false
      this.flashOverlayMaterial.opacity = 0
      this.flashActive = false
      return false
    }

    // Fade out: opacity goes from maxOpacity to 0 (frame-rate independent,
    // instead of compounding a per-frame multiplier)
    this.flashOverlayMaterial.opacity = this.flashMaxOpacity * (1 - progress)
    return true
  }

  // ── Dynamic lighting ───────────────────────────────────────────

  /** Create a flash light at position using the shared LightPool. */
  public createFlashLight(position: THREE.Vector3, color: number = 0xffffff, intensity: number = 50, duration: number = 0.2): void {
    this.lightPoolRef.acquire(position, color, intensity, duration)
  }

  // ── Wave celebration ───────────────────────────────────────────

  /** Celebrate wave progression with sound, screen flash, particles, and HUD notification. */
  public celebrateWaveProgression(getScreenBounds: () => { width: number; height: number }, currentWave: number): void {
    this.soundManagerRef.playLevelUp()
    this.createScreenFlash(0xffd700, 0.8, 0.5)
    this.cameraControllerRef.addShake('explosion', 0.8)

    const bounds = getScreenBounds()
    const corners = [
      new THREE.Vector3(-bounds.width / 2, bounds.height / 2, 0),
      new THREE.Vector3(bounds.width / 2, bounds.height / 2, 0),
      new THREE.Vector3(-bounds.width / 2, -bounds.height / 2, 0),
      new THREE.Vector3(bounds.width / 2, -bounds.height / 2, 0),
    ]

    corners.forEach(corner => {
      this.particleSystemRef.createExplosion(corner, 0xffd700, 30)
    })

    const t = this.i18nRef.getTranslations()
    this.hudRef.showPowerUpNotification(
      `${t.hud.level} ${currentWave}!`,
      '#ffd700',
      2.0
    )
  }

  // ── Teardown ───────────────────────────────────────────────────

  /**
   * Release the starfield and flash overlay GPU resources.
   * Game.destroy() must call this: its scene sweep only disposes THREE.Mesh
   * objects, so the Points geometry/material would otherwise leak.
   */
  public dispose(): void {
    if (this.starfield) {
      this.sceneRef.remove(this.starfield)
      this.starfield.geometry.dispose()
      this.starMaterial?.dispose()
      this.starfield = null
      this.starMaterial = null
    }
    this.sceneRef.remove(this.flashOverlay)
    this.flashOverlay.geometry.dispose()
    this.flashOverlayMaterial.dispose()
  }
}
