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

interface BloomPreset {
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
  // Strength is 20% below the values that shipped first: the halo read as a
  // wash over the ship rather than as light off it. threshold is untouched —
  // it decides *what* glows, strength only how loud.
  standard: { strength: 0.52, radius: 0.5, threshold: 0.66, bufferScale: 1 },
  performance: { strength: 0.45, radius: 0.45, threshold: 0.7, bufferScale: 0.5 },
}

/** Linear luminance every bullet is pushed to — clears both preset thresholds. */
const BLOOM_TARGET_LUMINANCE = 0.8

/**
 * Rec.709 luminance of a hex colour, in the linear space the bloom pass reads.
 *
 * `LuminosityHighPassShader` gates the glow on `luminance(texel)`, which weights
 * green at 0.7152 and blue at 0.0722. A saturated colour made of the two cheap
 * channels is therefore dark to the pass no matter how bright it looks: pure
 * magenta (0xff00ff) lands at 0.285 against a 0.62 threshold, so a rapid-fire
 * tracer glowed less than a dim grey hull plate and lost its halo entirely.
 */
export function linearLuminance(hex: number): number {
  const channel = (shift: number) => {
    const srgb = ((hex >> shift) & 0xff) / 255
    return srgb <= 0.04045 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
}

/**
 * `emissiveIntensity` that lifts a colour over the bloom threshold.
 *
 * The composer target is HalfFloat, so an intensity above 1 is real HDR head-
 * room and not clipping. Floored at 1 so already-bright colours (yellow, cyan,
 * green) are left exactly as they were; capped at 3.5 so a pure red — the one
 * colour in the palette whose only lit channel weighs 0.2126 — still clears the
 * 0.66 `performance` threshold without blowing out the whole screen.
 */
export function bloomEmissiveCompensation(hex: number): number {
  return Math.min(3.5, Math.max(1, BLOOM_TARGET_LUMINANCE / linearLuminance(hex)))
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

    this.composer.render(deltaTime)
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

    const composer = new EffectComposer(this.renderer)
    const dpr = this.renderer.getPixelRatio()
    composer.setPixelRatio(dpr * preset.bufferScale)
    composer.setSize(width, height)

    composer.addPass(new RenderPass(this.scene, this.camera))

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
  }

  public dispose(): void {
    this.disposeChain()
  }
}
