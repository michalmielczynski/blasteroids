import * as THREE from 'three'
import type { Ship } from '../entities/Ship'
import { LightPool } from '../utils/LightPool'
import type { ParticleSystem } from './ParticleSystem'
import type { SoundManager } from './SoundManager'
import type { CameraController } from './CameraController'
import type { HUD } from '../ui/HUD'
import type { LocalizationManager } from '../../systems/LocalizationManager'

/**
 * Manages visual effects: starfield parallax, screen flashes, and dynamic lighting.
 */
export class VisualEffects {
  private starLayers: THREE.Points[] = []
  private starMaterials: THREE.PointsMaterial[] = []
  private flashOverlay!: THREE.Mesh
  private flashOverlayMaterial!: THREE.MeshBasicMaterial
  private flashActive: boolean = false
  private flashStartTime: number = 0
  private flashDuration: number = 0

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

    layerConfigs.forEach((config) => {
      const geometry = new THREE.BufferGeometry()
      const positions: number[] = []
      const sizes: number[] = []

      for (let i = 0; i < config.count; i++) {
        positions.push(
          THREE.MathUtils.randFloatSpread(200),
          THREE.MathUtils.randFloatSpread(200),
          config.depth + THREE.MathUtils.randFloatSpread(0.5)
        )
        sizes.push(config.size * (0.5 + Math.random() * 0.5))
      }

      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      geometry.setAttribute('size', new THREE.Float32BufferAttribute(sizes, 1))

      const material = new THREE.PointsMaterial({
        color: config.color,
        size: config.size,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.8,
        vertexColors: false,
        depthWrite: false,
      })

      const stars = new THREE.Points(geometry, material)
      stars.userData.speed = config.speed
      stars.userData.twinkleOffset = Math.random() * Math.PI * 2
      this.starLayers.push(stars)
      this.starMaterials.push(material)
      this.sceneRef.add(stars)
    })
  }

  /** Update starfield parallax and twinkling each frame. */
  public updateStarfield(deltaTime: number): void {
    const time = performance.now() / 1000
    const shipVelocity = this.shipRef.getVelocity()

    this.starLayers.forEach((starLayer, index) => {
      const material = this.starMaterials[index]
      const speed = starLayer.userData.speed as number
      const twinkleOffset = starLayer.userData.twinkleOffset as number

      starLayer.position.x -= shipVelocity.x * deltaTime * speed * 0.15
      starLayer.position.y -= shipVelocity.y * deltaTime * speed * 0.15
      starLayer.rotation.z += deltaTime * 0.05 * speed

      const twinkle = Math.sin(time * 3 + twinkleOffset) * 0.5 + 0.5
      material.opacity = 0.5 + twinkle * 0.4
    })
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

    // Fade out: opacity goes from maxOpacity to 0
    const currentMax = this.flashOverlayMaterial.opacity
    this.flashOverlayMaterial.opacity = currentMax * (1 - progress)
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
}
