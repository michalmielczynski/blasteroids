import * as THREE from 'three'

export interface ParticleConfig {
  position: THREE.Vector3
  velocity: THREE.Vector3
  color: number
  size: number
  lifetime: number
  fadeOut?: boolean
  gravity?: THREE.Vector3
}

/**
 * Buffer-based particle system (performance rewrite).
 *
 * The old implementation gave every particle its own Mesh + SphereGeometry
 * + MeshBasicMaterial and added/removed/disposed them from the scene per
 * frame: up to 200 extra draw calls and constant scene-graph + buffer churn.
 *
 * This version renders ALL particles as a single THREE.Points object with
 * pre-allocated attribute buffers (one draw call, zero per-particle
 * allocation after startup). Dead particles are swap-removed in O(1).
 * Appearance is a soft additive point sprite; world-space sizes are mapped
 * to pixels via an orthographic-camera scale uniform.
 *
 * Two sprite kinds share the pool, picked per particle by the aKind attribute:
 * a soft dot (explosion debris, thrust, trails) and a hollow ring (shockwaves,
 * which grow by adding to their size every frame).
 */
const MAX_PARTICLES = 400

const PARTICLE_VERT = `
uniform float uPixelScale;
attribute float aSize;
attribute vec3 aColor;
attribute float aKind;
varying vec3 vColor;
varying float vKind;
void main() {
  vColor = aColor;
  vKind = aKind;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * 2.0 * uPixelScale;
  gl_Position = projectionMatrix * mvPosition;
}
`

const PARTICLE_FRAG = `
precision mediump float;
varying vec3 vColor;
varying float vKind;
void main() {
  vec2 c = gl_PointCoord - vec2(0.5);
  float d = length(c) * 2.0;
  if (vKind > 0.5) {
    // Shockwave: a thin bright band riding the sprite rim, with a faint gas
    // halo behind it. The CPU grows the sprite over the particle's life, so the
    // band sweeps outward for free.
    float band = 1.0 - smoothstep(0.0, 0.16, abs(d - 0.9));
    float halo = smoothstep(0.95, 0.25, d) * 0.12;
    float a = max(band, halo);
    if (a <= 0.002) discard;
    gl_FragColor = vec4(vColor * a, a);
    return;
  }
  if (d > 1.0) discard;
  float alpha = (1.0 - d) * (1.0 - d);
  gl_FragColor = vec4(vColor * alpha, alpha);
}
`

/** Sprite kinds written to aKind. */
const KIND_DOT = 0
const KIND_RING = 1

/**
 * Pool slots one createExplosion() request takes: the requested debris plus the
 * burst dressing (shockwave ring, core flash, embers). Exported so the tests can
 * assert exact counts without restating the formula.
 */
export function explosionBurstSize(particleCount: number): number {
  return particleCount + 2 + Math.round(burstIntensity(particleCount) * 4)
}

/** Size class of a burst: the caller's debris count normalised to 12 = 1.0. */
function burstIntensity(particleCount: number): number {
  return Math.min(3, Math.max(0.35, particleCount / 12))
}

/** Longest lifetime any part of an explosion can have (embers), in seconds. */
export const EXPLOSION_MAX_LIFETIME = 2.0

export class ParticleSystem {
  private scene: THREE.Scene
  private camera: THREE.OrthographicCamera
  private points: THREE.Points
  private geometry: THREE.BufferGeometry
  private material: THREE.ShaderMaterial

  private count = 0

  // GPU attribute arrays (shared with the CPU simulation state)
  private pos: Float32Array
  private col: Float32Array
  private siz: Float32Array

  // Cached attribute handles: avoids three getAttribute(name) string lookups per frame
  private posAttr: THREE.BufferAttribute
  private colAttr: THREE.BufferAttribute
  private sizAttr: THREE.BufferAttribute
  private kindAttr: THREE.BufferAttribute
  // aSize only changes on spawn/kill, so it does not need an upload every frame
  // — except while a growing particle (shockwave) is alive, which sets it.
  private sizeDirty = true

  // Reusable upload ranges (see markUpload)
  private posRange = { start: 0, count: 0 }
  private colRange = { start: 0, count: 0 }
  private sizRange = { start: 0, count: 0 }

  // Viewport height cached from the resize event: no layout read in the frame loop
  private viewportHeight = 0
  private lastFrustumHeight = 0
  private onResize = (): void => {
    this.viewportHeight = window.innerHeight
    this.lastFrustumHeight = 0 // force a scale refresh next frame
  }

  // CPU-only state
  private vel: Float32Array
  private grav: Float32Array
  private life: Float32Array
  private maxLife: Float32Array
  private baseCol: Float32Array
  private fade: Uint8Array
  private kind: Uint8Array
  /** World units of sprite growth per second (0 for everything but shockwaves). */
  private grow: Float32Array

  constructor(scene: THREE.Scene, camera: THREE.OrthographicCamera) {
    this.scene = scene
    this.camera = camera

    this.pos = new Float32Array(MAX_PARTICLES * 3)
    this.col = new Float32Array(MAX_PARTICLES * 3)
    this.siz = new Float32Array(MAX_PARTICLES)
    this.vel = new Float32Array(MAX_PARTICLES * 3)
    this.grav = new Float32Array(MAX_PARTICLES * 3)
    this.life = new Float32Array(MAX_PARTICLES)
    this.maxLife = new Float32Array(MAX_PARTICLES)
    this.baseCol = new Float32Array(MAX_PARTICLES * 3)
    this.fade = new Uint8Array(MAX_PARTICLES)
    this.kind = new Uint8Array(MAX_PARTICLES)
    this.grow = new Float32Array(MAX_PARTICLES)

    this.geometry = new THREE.BufferGeometry()
    this.posAttr = new THREE.BufferAttribute(this.pos, 3)
    this.colAttr = new THREE.BufferAttribute(this.col, 3)
    this.sizAttr = new THREE.BufferAttribute(this.siz, 1)
    this.kindAttr = new THREE.BufferAttribute(this.kind, 1)
    this.geometry.setAttribute('position', this.posAttr)
    this.geometry.setAttribute('aColor', this.colAttr)
    this.geometry.setAttribute('aSize', this.sizAttr)
    this.geometry.setAttribute('aKind', this.kindAttr)
    this.geometry.setDrawRange(0, 0)
    // All three are re-specified every frame; the default STATIC_DRAW hint makes
    // some drivers keep a stale shadow copy of the buffer.
    this.posAttr.setUsage(THREE.DynamicDrawUsage)
    this.colAttr.setUsage(THREE.DynamicDrawUsage)
    this.sizAttr.setUsage(THREE.DynamicDrawUsage)
    this.kindAttr.setUsage(THREE.DynamicDrawUsage)

    this.material = new THREE.ShaderMaterial({
      uniforms: { uPixelScale: { value: 22.5 } },
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })

    this.points = new THREE.Points(this.geometry, this.material)
    this.points.frustumCulled = false
    // The object never moves (only its attribute data does): skip the per-frame
    // local-matrix compose.
    this.points.matrixAutoUpdate = false
    this.points.visible = false // mirrors the empty draw range until the first spawn
    scene.add(this.points)

    if (typeof window !== 'undefined') {
      this.viewportHeight = window.innerHeight
      window.addEventListener('resize', this.onResize)
    }
  }

  /** Pixels per world unit for the orthographic camera (recomputed only when the zoom changes). */
  private updatePixelScale(): void {
    const frustumHeight = this.camera.top - this.camera.bottom
    if (frustumHeight <= 0) return
    if (frustumHeight === this.lastFrustumHeight && this.viewportHeight > 0) return
    this.lastFrustumHeight = frustumHeight
    if (this.viewportHeight > 0) {
      this.material.uniforms.uPixelScale.value = this.viewportHeight / frustumHeight
    }
  }

  private spawn(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    color: number, size: number, lifetime: number,
    fadeOut: boolean,
    gx: number, gy: number, gz: number,
    kind: number = KIND_DOT,
    grow: number = 0
  ): boolean {
    if (this.count >= MAX_PARTICLES) return false
    const i = this.count
    const i3 = i * 3

    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz
    this.grav[i3] = gx; this.grav[i3 + 1] = gy; this.grav[i3 + 2] = gz

    const r = ((color >> 16) & 0xff) / 255
    const g = ((color >> 8) & 0xff) / 255
    const b = (color & 0xff) / 255
    this.baseCol[i3] = r; this.baseCol[i3 + 1] = g; this.baseCol[i3 + 2] = b
    this.col[i3] = r; this.col[i3 + 1] = g; this.col[i3 + 2] = b

    this.siz[i] = size
    this.kind[i] = kind
    this.grow[i] = grow
    this.sizeDirty = true
    this.life[i] = lifetime
    this.maxLife[i] = lifetime
    this.fade[i] = fadeOut ? 1 : 0

    this.count = i + 1
    return true
  }

  /** Swap-remove slot i (copy data from the last live slot). */
  private kill(i: number): void {
    const last = this.count - 1
    if (i !== last) {
      const i3 = i * 3
      const l3 = last * 3
      this.pos[i3] = this.pos[l3]; this.pos[i3 + 1] = this.pos[l3 + 1]; this.pos[i3 + 2] = this.pos[l3 + 2]
      this.col[i3] = this.col[l3]; this.col[i3 + 1] = this.col[l3 + 1]; this.col[i3 + 2] = this.col[l3 + 2]
      this.vel[i3] = this.vel[l3]; this.vel[i3 + 1] = this.vel[l3 + 1]; this.vel[i3 + 2] = this.vel[l3 + 2]
      this.grav[i3] = this.grav[l3]; this.grav[i3 + 1] = this.grav[l3 + 1]; this.grav[i3 + 2] = this.grav[l3 + 2]
      this.baseCol[i3] = this.baseCol[l3]; this.baseCol[i3 + 1] = this.baseCol[l3 + 1]; this.baseCol[i3 + 2] = this.baseCol[l3 + 2]
      this.siz[i] = this.siz[last]
      this.kind[i] = this.kind[last]
      this.grow[i] = this.grow[last]
      this.life[i] = this.life[last]
      this.maxLife[i] = this.maxLife[last]
      this.fade[i] = this.fade[last]
      this.sizeDirty = true
    }
    this.count = last
  }

  public createParticle(config: ParticleConfig): void {
    const gravity = config.gravity
    this.spawn(
      config.position.x, config.position.y, config.position.z,
      config.velocity.x, config.velocity.y, config.velocity.z,
      config.color, config.size, config.lifetime,
      config.fadeOut ?? false,
      gravity ? gravity.x : 0, gravity ? gravity.y : 0, gravity ? gravity.z : 0
    )
  }

  public createExplosion(position: THREE.Vector3, color: number = 0xff5500, particleCount: number = 12): void {
    const intensity = burstIntensity(particleCount)

    this.createShockwave(position, color, 1.1 + intensity * 1.5, 0.26 + intensity * 0.12)
    // Core flash: one large, very short sprite, so the hit reads as a flash of
    // light before the debris becomes legible.
    this.spawn(
      position.x, position.y, position.z,
      0, 0, 0,
      color, 0.35 + intensity * 0.3, 0.12,
      true,
      0, 0, 0
    )

    for (let i = 0; i < particleCount; i++) {
      const angle = Math.random() * Math.PI * 2
      const speed = 2 + Math.random() * 3
      this.spawn(
        position.x, position.y, position.z,
        Math.cos(angle) * speed, Math.sin(angle) * speed, (Math.random() - 0.5) * 2,
        color, 0.1 + Math.random() * 0.2, 0.5 + Math.random() * 1.0,
        true,
        0, -1, 0
      )
    }

    // Embers: slow, long-lived leftovers. Only worth pool slots on the big hits.
    const embers = Math.round(intensity * 4)
    for (let i = 0; i < embers; i++) {
      const angle = Math.random() * Math.PI * 2
      const speed = 0.4 + Math.random() * 1.1
      this.spawn(
        position.x, position.y, position.z,
        Math.cos(angle) * speed, Math.sin(angle) * speed, (Math.random() - 0.5) * 0.4,
        color, 0.05 + Math.random() * 0.06, 1.1 + Math.random() * 0.9,
        true,
        0, -0.35, 0
      )
    }
  }

  /**
   * Expanding shockwave ring. One pool slot: the sprite grows instead of the
   * ring being traced by many particles.
   */
  public createShockwave(position: THREE.Vector3, color: number, maxRadius: number, lifetime: number): void {
    const startRadius = maxRadius * 0.18
    this.spawn(
      position.x, position.y, position.z,
      0, 0, 0,
      color, startRadius, lifetime,
      true,
      0, 0, 0,
      KIND_RING,
      (maxRadius - startRadius) / Math.max(0.001, lifetime)
    )
  }


  public createThrustEffect(position: THREE.Vector3, rotation: number, particleCount: number = 3): void {
    // Backward direction (opposite to ship's facing)
    const backwardX = Math.sin(-rotation) * -1
    const backwardY = Math.cos(-rotation) * -1
    for (let i = 0; i < particleCount; i++) {
      this.spawn(
        position.x + (Math.random() - 0.5) * 0.2,
        position.y + (Math.random() - 0.5) * 0.2,
        position.z,
        backwardX * (1 + Math.random() * 2),
        backwardY * (1 + Math.random() * 2),
        (Math.random() - 0.5) * 0.5,
        0x00ffff, 0.05 + Math.random() * 0.1, 0.2 + Math.random() * 0.3,
        true,
        0, 0, 0
      )
    }
  }

  public createBulletTrail(position: THREE.Vector3, rotation: number, length: number = 0.5): void {
    const particleCount = 2
    for (let i = 0; i < particleCount; i++) {
      const backwardX = Math.sin(-rotation) * -length * (i / particleCount)
      const backwardY = Math.cos(-rotation) * -length * (i / particleCount)
      this.spawn(
        position.x + backwardX,
        position.y + backwardY,
        position.z,
        0, 0, 0,
        0xffff00, 0.02 + (particleCount - i) * 0.01, 0.1 + (particleCount - i) * 0.05,
        true,
        0, 0, 0
      )
    }
  }

  /**
   * Queue the [0, count) slice of an attribute for upload.
   *
   * Hand-rolled instead of addUpdateRange(): that allocates a fresh
   * {start, count} object per call (2-3 per frame, i.e. per-frame garbage) and
   * the range list is only ever drained by the renderer. If a frame is
   * rendered late or not at all (benchSkipRender), the list grows without
   * bound. Clearing first and re-pushing one reused object keeps it at exactly
   * one range and allocation-free; the renderer still clears it after upload.
   */
  private markUpload(
    attr: THREE.BufferAttribute,
    range: { start: number; count: number },
    count: number
  ): void {
    if (count <= 0) return
    range.count = count
    attr.clearUpdateRanges()
    attr.updateRanges.push(range)
    attr.needsUpdate = true
  }

  public update(deltaTime: number): void {
    this.updatePixelScale()

    for (let i = this.count - 1; i >= 0; i--) {
      this.life[i] -= deltaTime
      if (this.life[i] <= 0) {
        this.kill(i)
        continue
      }
      const i3 = i * 3

      this.vel[i3] += this.grav[i3] * deltaTime
      this.vel[i3 + 1] += this.grav[i3 + 1] * deltaTime
      this.vel[i3 + 2] += this.grav[i3 + 2] * deltaTime

      this.pos[i3] += this.vel[i3] * deltaTime
      this.pos[i3 + 1] += this.vel[i3 + 1] * deltaTime
      this.pos[i3 + 2] += this.vel[i3 + 2] * deltaTime

      if (this.fade[i]) {
        const ratio = Math.max(0, this.life[i] / this.maxLife[i])
        this.col[i3] = this.baseCol[i3] * ratio
        this.col[i3 + 1] = this.baseCol[i3 + 1] * ratio
        this.col[i3 + 2] = this.baseCol[i3 + 2] * ratio
      }

      if (this.grow[i] > 0) {
        // Shockwaves expand by size, not by velocity — the ring shader draws at
        // the sprite rim, so growth here is what makes it sweep outward.
        this.siz[i] += this.grow[i] * deltaTime
        this.sizeDirty = true
      }
    }

    this.geometry.setDrawRange(0, this.count)
    // An empty Points object still costs a program/binding setup and a
    // zero-count draw per frame, so keep it out of the render list entirely.
    this.points.visible = this.count > 0
    if (this.count > 0) {
      // Upload only the live slice instead of the whole MAX_PARTICLES buffer
      this.markUpload(this.posAttr, this.posRange, this.count * 3)
      this.markUpload(this.colAttr, this.colRange, this.count * 3)
      if (this.sizeDirty) this.markUpload(this.sizAttr, this.sizRange, this.count)
    } else {
      this.posAttr.clearUpdateRanges()
      this.colAttr.clearUpdateRanges()
      this.sizAttr.clearUpdateRanges()
    }
    this.sizeDirty = false
  }

  public clear(): void {
    this.count = 0
    this.geometry.setDrawRange(0, 0)
    this.points.visible = false
    this.posAttr.clearUpdateRanges()
    this.colAttr.clearUpdateRanges()
    this.sizAttr.clearUpdateRanges()
  }

  public getParticleCount(): number {
    return this.count
  }

  public dispose(): void {
    if (typeof window !== 'undefined') window.removeEventListener('resize', this.onResize)
    this.scene.remove(this.points)
    this.geometry.dispose()
    this.material.dispose()
  }
}
