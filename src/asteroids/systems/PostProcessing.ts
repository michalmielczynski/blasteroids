import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { LensingPass } from './LensingPass'

/**
 * Post-processing chain for the game.
 *
 * Why the passes are in this exact order
 * --------------------------------------
 * `renderer.toneMapping` is only applied by materials when the destination is
 * the canvas — `WebGLPrograms` skips it for any render target (three.module.js
 * `toneMapping: NoToneMapping` unless `currentRenderTarget === null`). The
 * composer renders into a HalfFloat render target, so the scene arrives here
 * as linear HDR: bloom must run on linear values (a threshold means something
 * there, it means nothing after ACES), and `OutputPass` must be last because
 * it is what applies tone mapping + sRGB encoding to the whole chain.
 *
 * Every pass after `OutputPass` therefore works in display space — that is
 * exactly what the CRT pass wants (scanlines are a physical property of the
 * screen, not of the scene's radiance).
 */

export type FXQuality = 'off' | 'standard' | 'performance'

/**
 * Objects that carry this layer participate in bloom. Everything does by
 * default; the player's bullets are opted out (see addBloomExclusion) because
 * a bloomed tracer is a smear that hides exactly what it is about to hit.
 */
export const BLOOM_LAYER = 1

/**
 * Objects kept out of the bloom halo, shared module-wide so an entity can opt
 * itself out without the game wiring a reference through. A Set, because the
 * same pooled bullet is fired thousands of times and must register once.
 */
export const bloomExclusions = new Set<THREE.Object3D>()

export function excludeFromBloom(object: THREE.Object3D): void {
  bloomExclusions.add(object)
}

interface BloomPreset {
  /** Fraction of the nominal bloom strength. */
  scale: number
  strength: number
  radius: number
  threshold: number
  /** Composer buffer scale: 1 = renderer pixel ratio, 0.5 = half resolution. */
  bufferScale: number
}

const BLOOM_PRESETS: Record<'standard' | 'performance', BloomPreset> = {
  // Threshold sits above the lit hull colours (Phong/Standard diffuse tops out
  // around 0.5 here) and below the emissive/additive neon, so the glow lands on
  // the things the game already marks as bright without a second scene render.
  // scale trims the bloom input before the blur, so it dims the halo without
  // touching the threshold (which decides what glows at all).
  standard: { scale: 1, strength: 0.9, radius: 0.55, threshold: 0.62, bufferScale: 1 },
  performance: { scale: 1, strength: 0.75, radius: 0.5, threshold: 0.66, bufferScale: 0.5 },
}

// ── CRT pass ─────────────────────────────────────────────────────
// Replaces the two CSS pseudo-elements on #scene-container (static scanlines at
// a fixed 2 px period and a fixed vignette). On a 2× display the CSS period is
// one device pixel wide but laid out in CSS pixels, so half the screen got no
// scanline at all; here the period is derived from the real device pixel size.
const CRT_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uScanlineOpacity: { value: 0.08 },
    uScanlinePeriod: { value: 3 }, // device pixels per dark line
    uVignette: { value: 0.3 },
    uGrain: { value: 0.02 },
    uTime: { value: 0 },
    uPulse: { value: 0 }, // 0..1, bumped by the game on impacts
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uScanlineOpacity;
    uniform float uScanlinePeriod;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uTime;
    uniform float uPulse;
    varying vec2 vUv;

    float hash( vec2 p ) {
      return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
    }

    void main() {
      vec4 texel = texture2D( tDiffuse, vUv );

      // Scanlines: period in device pixels, so the pattern is identical at any
      // DPR. uPulse brightens the gaps on an impact instead of leaving them flat.
      float lines = sin( vUv.y * uResolution.y * 6.28318530718 / uScanlinePeriod );
      float scanline = 1.0 - uScanlineOpacity * ( 1.0 - 0.5 * lines ) * ( 1.0 + uPulse * 1.5 );
      texel.rgb *= scanline;

      // Vignette anchored to the corners of a 16:9-ish field, widened by hits.
      vec2 d = vUv - 0.5;
      float radius = length( d * vec2( 1.05, 1.0 ) );
      float vig = smoothstep( 0.35, 0.78, radius ) * ( uVignette + uPulse * 0.25 );
      texel.rgb *= 1.0 - vig;

      // Film grain, static per frame: keeps dark gradients from banding.
      float n = hash( floor( vUv * uResolution ) + floor( uTime * 60.0 ) );
      texel.rgb += ( n - 0.5 ) * uGrain;

      gl_FragColor = texel;
    }
  `,
}

export class PostProcessing {
  private composer: EffectComposer | null = null
  private bloomPass: UnrealBloomPass | null = null
  private crtPass: ShaderPass | null = null
  private lensingPass: LensingPass | null = null

  /** Selective bloom: a second render of the scene with the excluded objects hidden. */
  private bloomRT: THREE.WebGLRenderTarget | null = null
  private bloomCamera: THREE.Camera | null = null
  /** Kept so the composite can be repointed when the exclusion set empties. */
  private bloomInputPass: ShaderPass | null = null
  private quality: FXQuality = 'standard'
  private pulse = 0
  private pulseDecay = 0

  /** Bloom is on by default; the CRT layer can be disabled for A/B screenshots. */
  public crtEnabled = true

  private renderer: THREE.WebGLRenderer
  private scene: THREE.Scene
  private camera: THREE.Camera

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
  ) {
    this.renderer = renderer
    this.scene = scene
    this.camera = camera

    const forced = new URLSearchParams(window.location.search).get('fx') as FXQuality | null
    if (forced === 'off' || forced === 'standard' || forced === 'performance') {
      this.quality = forced
    }
    this.build(width, height)
  }

  public getQuality(): FXQuality {
    return this.quality
  }

  public setQuality(quality: FXQuality, width: number, height: number): void {
    if (quality === this.quality) return
    this.quality = quality
    this.disposeChain()
    this.build(width, height)
  }

  /** True when the composer is in the path (callers must not also call renderer.render). */
  public isActive(): boolean {
    return this.composer !== null
  }

  /** Bump the CRT pulse (0..1); decays on its own, no per-event timer. */
  public addPulse(amount: number): void {
    this.pulse = Math.min(1, this.pulse + amount)
  }

  /**
   * Keep an object out of the bloom halo. It still renders normally — only the
   * glow pass skips it. Cheap: one visibility flag flipped twice per frame.
   */
  public addBloomExclusion(object: THREE.Object3D): void {
    excludeFromBloom(object)
  }

  public render(deltaTime: number): void {
    if (!this.composer) {
      this.renderer.render(this.scene, this.camera)
      return
    }

    if (this.pulse > 0) {
      // ~0.25 s to silence at 60 fps, frame-rate independent.
      this.pulseDecay = deltaTime * 4
      this.pulse = Math.max(0, this.pulse - this.pulseDecay)
    }

    if (this.crtPass) {
      this.crtPass.uniforms.uPulse.value = this.pulse
      this.crtPass.uniforms.uTime.value = performance.now() / 1000
    }

    // The lens works in world units, and the camera chases the ship, so its
    // offset has to be refreshed every frame or the bend sits off the hole.
    this.lensingPass?.setCamera(this.camera.position.x, this.camera.position.y)

    this.renderBloomPass()
    this.composer.render(deltaTime)
  }

  /**
   * Renders the bloom-only view (everything except the excluded objects) into
   * its own target, which the composite pass adds onto the scene. Runs on a
   * cloned camera so hiding objects here cannot touch the real one.
   */
  private renderBloomPass(): void {
    if (!this.bloomRT || !this.bloomCamera) return

    const live = [...bloomExclusions].filter((object) => object.visible)
    const input = this.bloomInputPass
    if (!input) return

    if (live.length === 0) {
      // Nothing to hide this frame: bloom straight off the scene pass and skip
      // a whole extra render of the scene.
      input.uniforms.uUseExclusion.value = 0
      return
    }

    // Remember and restore visibility: a pooled bullet sitting in the exclusion
    // set is normally hidden, and forcing it visible would draw it in the scene.
    const previous: boolean[] = []
    for (const object of live) {
      previous.push(object.visible)
      object.visible = false
    }
    this.renderer.setRenderTarget(this.bloomRT)
    this.renderer.render(this.scene, this.bloomCamera)
    this.renderer.setRenderTarget(null)
    live.forEach((object, i) => {
      object.visible = previous[i] ?? true
    })

    if (this.bloomRT.texture !== input.uniforms.tBloom.value) {
      input.uniforms.tBloom.value = this.bloomRT.texture
      input.uniforms.uUseExclusion.value = 1
    }
  }

  /** CSS pixel size (same value passed to renderer.setSize). */
  public setSize(width: number, height: number): void {
    if (!this.composer) return
    this.composer.setSize(width, height)
    this.updateResolutionUniform()
    this.updateLensExtent()
  }

  private build(width: number, height: number): void {
    if (this.quality === 'off') {
      this.composer = null
      return
    }

    const preset = BLOOM_PRESETS[this.quality]

    // Second view of the scene for selective bloom. Same orthographic frustum,
    // separate object so per-camera state (layers, matrices) stays ours.
    this.bloomCamera = this.camera.clone()
    this.bloomRT = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
    })

    const composer = new EffectComposer(this.renderer)
    const dpr = this.renderer.getPixelRatio()
    composer.setPixelRatio(dpr * preset.bufferScale)
    composer.setSize(width, height)

    const scenePass = new RenderPass(this.scene, this.camera)
    composer.addPass(scenePass)

    // Bloom input: the exclusion render when there is something to exclude,
    // otherwise the scene pass itself (one full-screen render cheaper). The
    // scene pass writes into the composer's read buffer, which arrives here as
    // tDiffuse, so switching the source is one uniform, not a texture swap.
    const bloomInput = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null as THREE.Texture | null },
        tBloom: { value: this.bloomRT.texture },
        uUseExclusion: { value: 0 },
        uScale: { value: preset.scale },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tBloom;
        uniform float uUseExclusion;
        uniform float uScale;
        varying vec2 vUv;
        void main() {
          vec3 src = mix(texture2D(tDiffuse, vUv).rgb, texture2D(tBloom, vUv).rgb, uUseExclusion);
          gl_FragColor = vec4(src * uScale, 1.0);
        }
      `,
    })
    this.bloomInputPass = bloomInput
    composer.addPass(bloomInput)

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width * dpr * preset.bufferScale, height * dpr * preset.bufferScale),
      preset.strength,
      preset.radius,
      preset.threshold,
    )
    composer.addPass(this.bloomPass)

    // Applies renderer.toneMapping + outputColorSpace to the linear chain.
    composer.addPass(new OutputPass())

    this.crtPass = new ShaderPass(CRT_SHADER)
    this.crtPass.enabled = this.crtEnabled
    composer.addPass(this.crtPass)

    // Black-hole light bending. Last, because it warps the finished image and
    // must not have scanlines dragged around with it.
    this.lensingPass = new LensingPass()
    composer.addPass(this.lensingPass)
    this.updateLensExtent()
    this.resizeBloomTarget(width, height)

    this.composer = composer
    this.updateResolutionUniform()
  }

  /** The lens works in world units; the orthographic frustum gives the scale. */
  private updateLensExtent(): void {
    if (!this.lensingPass) return
    const cam = this.camera as THREE.OrthographicCamera
    if (cam.isOrthographicCamera !== true) return
    this.lensingPass.setWorldExtent(cam.right - cam.left, cam.top - cam.bottom)
  }

  /**
   * World-space black holes to bend light around this frame. Cheap when the
   * list is empty: the pass disables itself.
   */
  public setLensingHoles(holes: readonly { x: number; y: number; radius: number }[]): void {
    this.lensingPass?.setHoles(holes)
  }

  private resizeBloomTarget(width: number, height: number): void {
    if (!this.bloomRT) return
    const dpr = this.renderer.getPixelRatio()
    this.bloomRT.setSize(Math.max(1, Math.floor(width * dpr)), Math.max(1, Math.floor(height * dpr)))
  }

  /** The CRT pass measures scanlines in device pixels, so it needs the buffer size. */
  private updateResolutionUniform(): void {
    if (!this.crtPass || !this.composer) return
    const size = new THREE.Vector2()
    this.renderer.getDrawingBufferSize(size)
    this.crtPass.uniforms.uResolution.value.set(size.x, size.y)
  }

  private disposeChain(): void {
    this.composer?.dispose()
    this.composer = null
    this.bloomPass = null
    this.crtPass = null
    this.lensingPass = null
    this.bloomRT?.dispose()
    this.bloomRT = null
    this.bloomCamera = null
    this.bloomInputPass = null
  }

  public dispose(): void {
    this.disposeChain()
  }
}
