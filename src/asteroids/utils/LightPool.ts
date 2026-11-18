import * as THREE from 'three'

/**
 * Scene lights reused by one-shot flash effects (explosions, hits, pickups).
 *
 * LIGHT-COUNT INVARIANT — do not break:
 * Three.js keys every material's shader program on the number of *visible*
 * lights of each type (WebGLLights.state.hash.pointLength), and projectObject()
 * skips invisible objects. So adding/removing a PointLight at runtime, or merely
 * toggling `light.visible`, changes the key and recompiles EVERY lit material in
 * the scene — a measured 100-700 ms hitch per change.
 *
 * Therefore all `poolSize` lights are mounted in the scene exactly once, in the
 * constructor, and their membership/visibility never changes afterwards. An idle
 * light is `intensity = 0`: it still occupies its slot in the shader (the price
 * of a stable program) but contributes no light. Only intensity, colour and
 * position are animated at runtime. Never re-add a `visible = false` / scene
 * remove here — `release()` and `clear()` must only zero the intensity.
 */
export class LightPool {
  private pool: THREE.PointLight[] = []
  private active: THREE.PointLight[] = []
  // One reusable record per pooled light: no object allocation on acquire/frame.
  // Keyed by the lights created in the constructor, so it is bounded by poolSize
  // and never grows with wave/level count.
  private fx: Map<THREE.PointLight, { startTime: number, duration: number, initialIntensity: number }> = new Map()
  private scene: THREE.Scene
  private readonly poolSize: number = 10

  constructor(scene: THREE.Scene) {
    this.scene = scene

    // Mount the whole pool up front and never touch the count again (see the
    // class comment). `visible` stays true for the session; idle means intensity 0.
    for (let i = 0; i < this.poolSize; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 50)
      light.visible = true // explicit: hiding a light would change the program key
      this.scene.add(light) // Added once, at construction — never removed
      this.fx.set(light, { startTime: 0, duration: 0, initialIntensity: 0 })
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

    // Configure light. `visible` is deliberately left untouched (it stays true
    // forever — see the class comment); the flash is driven by intensity alone.
    light.color.setHex(color)
    light.intensity = intensity
    light.position.copy(position)

    // Track active light (mutating the pre-allocated record)
    const data = this.fx.get(light)!
    data.startTime = performance.now() / 1000
    data.duration = duration
    data.initialIntensity = intensity
    this.active.push(light)

    return light
  }

  public update(_deltaTime: number): void {
    const currentTime = performance.now() / 1000

    // Update and release expired lights (indexed loop: no Map iterator allocation)
    for (let i = this.active.length - 1; i >= 0; i--) {
      const light = this.active[i]
      const data = this.fx.get(light)!
      const progress = (currentTime - data.startTime) / data.duration

      if (progress >= 1.0) {
        // Release expired light back to pool
        this.release(light, i)
      } else {
        // Fade out the light intensity (quadratic falloff for dramatic effect)
        const fadeOut = 1.0 - progress
        light.intensity = data.initialIntensity * fadeOut * fadeOut
      }
    }
  }

  private release(light: THREE.PointLight, index: number): void {
    // Return to pool (swap-remove, O(1)). Idle = intensity 0, NOT visible = false:
    // hiding the light would change the point-light count and recompile every
    // material in the scene (see the class comment).
    light.intensity = 0
    const last = this.active.pop()
    if (last && last !== light) this.active[index] = last
    this.pool.push(light)
  }

  public clear(): void {
    // Return all active lights to pool. Same invariant as release(): zero the
    // intensity but keep every light mounted and visible.
    for (let i = this.active.length - 1; i >= 0; i--) {
      const light = this.active[i]
      light.intensity = 0
      this.pool.push(light)
    }
    this.active.length = 0
  }

  public getActiveCount(): number {
    return this.active.length
  }

  public getPoolSize(): number {
    return this.pool.length
  }
}
