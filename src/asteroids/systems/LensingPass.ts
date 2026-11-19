import * as THREE from 'three'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'

/**
 * Gravitational lensing for the black holes.
 *
 * A black hole here is a dark sphere with two glowing tori, which reads as "a
 * purple donut" rather than as something that bends space. This pass warps the
 * finished image around each hole: the background is sampled from further out,
 * so stars, the nebula and rocks all appear dragged toward the horizon, and the
 * area inside the horizon is pulled from so far away that it smears into the
 * hole. That is the one effect that makes a black hole feel like a black hole.
 *
 * It runs after OutputPass (display space) because it is a geometric warp, not
 * a lighting operation, and because sampling in display space keeps the smear
 * looking like bent light rather than bent radiance.
 *
 * Positions arrive in WORLD units: the camera is orthographic and axis-aligned,
 * so world→uv is a scale and a shift, and the caller does not have to know the
 * viewport to describe where a hole is.
 */

/** Hard cap on simultaneous holes (the entity pool is 3). */
export const MAX_LENSED_HOLES = 4

const LENS_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    /** xy: world position, z: horizon radius in world units (0 = slot unused). */
    uHoles: { value: Array.from({ length: MAX_LENSED_HOLES }, () => new THREE.Vector3(0, 0, 0)) },
    /** World units covered by one uv unit, so the bend is round and not elliptical. */
    uWorldPerUv: { value: new THREE.Vector2(40, 20) },
    /** Camera world xy — the camera follows the ship, so screen centre is not world origin. */
    uCamera: { value: new THREE.Vector2(0, 0) },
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
    uniform vec3 uHoles[${MAX_LENSED_HOLES}];
    uniform vec2 uWorldPerUv;
    uniform vec2 uCamera;
    varying vec2 vUv;

    void main() {
      vec2 uv = vUv;

      for (int i = 0; i < ${MAX_LENSED_HOLES}; i++) {
        float horizon = uHoles[i].z;
        if (horizon <= 0.0) continue;

        vec2 fromHole = (vUv - 0.5) * uWorldPerUv + uCamera - uHoles[i].xy;
        float r = length(fromHole);
        vec2 dir = r > 1e-5 ? fromHole / r : vec2(0.0);

        // Deflection ~ horizon² / r, which is the 1/r tail of a point-mass lens,
        // clamped so the sample point never lands inside the horizon.
        float pull = (horizon * horizon * 1.5) / max(r, horizon * 0.7);
        uv += (dir * pull) / uWorldPerUv;
      }

      vec3 col = texture2D(tDiffuse, uv).rgb;

      // Photon ring: a thin bright band hugging each horizon, where the bent
      // background piles up. Added in display space so it cannot go negative.
      for (int i = 0; i < ${MAX_LENSED_HOLES}; i++) {
        float horizon = uHoles[i].z;
        if (horizon <= 0.0) continue;
        vec2 fromHole = (vUv - 0.5) * uWorldPerUv + uCamera - uHoles[i].xy;
        float r = length(fromHole);
        float ring = exp(-abs(r - horizon * 1.12) / (horizon * 0.16));
        col += vec3(0.42, 0.26, 0.85) * ring * 0.4;
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `,
}

export class LensingPass extends ShaderPass {
  constructor() {
    super(LENS_SHADER)
    this.enabled = false
  }

  /**
   * World-space holes for this frame. Slots beyond the list are zeroed, which
   * the shader treats as "no lens here", so an empty list costs one compare.
   */
  public setHoles(holes: readonly { x: number; y: number; radius: number }[]): void {
    const slots = this.uniforms.uHoles.value as THREE.Vector3[]
    let live = 0
    for (let i = 0; i < MAX_LENSED_HOLES; i++) {
      const hole = holes[i]
      if (hole && hole.radius > 0) {
        slots[i]!.set(hole.x, hole.y, hole.radius)
        live++
      } else {
        slots[i]!.set(0, 0, 0)
      }
    }
    this.enabled = live > 0
  }

  /** Frustum size of the orthographic camera, per axis, in world units. */
  public setWorldExtent(width: number, height: number): void {
    this.uniforms.uWorldPerUv.value.set(width, height)
  }

  /** Where the camera is looking, in world units. */
  public setCamera(x: number, y: number): void {
    this.uniforms.uCamera.value.set(x, y)
  }
}
