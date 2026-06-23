import * as THREE from 'three'

export class LightPool {
  private pool: THREE.PointLight[] = []
  private active: Map<THREE.PointLight, { startTime: number, duration: number, initialIntensity: number }> = new Map()
  private scene: THREE.Scene
  private readonly poolSize: number = 10

  constructor(scene: THREE.Scene) {
    this.scene = scene

    // Pre-allocate pool of lights
    for (let i = 0; i < this.poolSize; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 50)
      light.visible = false
      this.scene.add(light) // Add to scene once
      this.pool.push(light)
    }
  }

  public acquire(position: THREE.Vector3, color: number, intensity: number, duration: number): THREE.PointLight | null {
    // Try to get an inactive light from pool
    const light = this.pool.pop()

    if (!light) {
      // Pool exhausted - return null (caller handles gracefully)
      return null
    }

    // Configure light
    light.color.setHex(color)
    light.intensity = intensity
    light.position.copy(position)
    light.visible = true

    // Track active light
    this.active.set(light, {
      startTime: performance.now() / 1000,
      duration,
      initialIntensity: intensity
    })

    return light
  }

  public update(deltaTime: number): void {
    const currentTime = performance.now() / 1000

    // Update and release expired lights
    for (const [light, data] of this.active.entries()) {
      const elapsed = currentTime - data.startTime
      const progress = elapsed / data.duration

      if (progress >= 1.0) {
        // Release expired light back to pool
        this.release(light)
      } else {
        // Fade out the light intensity (quadratic falloff for dramatic effect)
        const fadeOut = Math.pow(1.0 - progress, 2)
        light.intensity = data.initialIntensity * fadeOut
      }
    }
  }

  private release(light: THREE.PointLight): void {
    // Hide light and return to pool
    light.visible = false
    light.intensity = 0
    this.active.delete(light)
    this.pool.push(light)
  }

  public clear(): void {
    // Return all active lights to pool
    for (const [light] of this.active.entries()) {
      this.release(light)
    }
  }

  public getActiveCount(): number {
    return this.active.size
  }

  public getPoolSize(): number {
    return this.pool.length
  }
}
