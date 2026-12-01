import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'

export type PowerUpType = 'rapid' | 'spread' | 'bomb' | 'shield' | 'life' | 'scoreMultiplier' | 'longRange' | 'rotatingWeapon' | 'homingMissiles' | 'blackhole' | 'laser'

// The ring is identical for every power-up - build it once, share the geometry.
const RING_GEOMETRY = new THREE.RingGeometry(0.6, 0.65, 32)

// Scratch vector reused by applyMagneticForce (called every frame per power-up).
const FORCE_DIR = new THREE.Vector3()

// Power-ups are NOT pooled (every spawn constructs a fresh PowerUp), and the old
// constructor built a geometry + two materials each time - i.e. the allocation
// landed exactly on the level transition / power-up drop, where hitches are most
// visible. Nothing about a power-up's look animates (update() only moves and
// rotates the meshes; opacity/emissive are constants per type), so geometry and
// both materials are memoised per PowerUpType and shared by every instance.
//
// BOUND: one entry per PowerUpType value (10 today) and hard-capped at 12, so
// even an unexpected key from a JS caller cannot grow the table. It is keyed
// only by type - never by wave/level - so it cannot grow during a game.
interface PowerUpVisual {
  geometry: THREE.BufferGeometry
  material: THREE.MeshPhongMaterial
  ringMaterial: THREE.MeshBasicMaterial
}

const POWER_UP_VISUALS = new Map<PowerUpType, PowerUpVisual>()
const POWER_UP_VISUAL_CACHE_LIMIT = 12

function getPowerUpVisual(type: PowerUpType): PowerUpVisual {
  let visual = POWER_UP_VISUALS.get(type)
  if (!visual) {
    visual = buildPowerUpVisual(type)
    // Past the cap we still return a working visual, we just don't retain it.
    if (POWER_UP_VISUALS.size < POWER_UP_VISUAL_CACHE_LIMIT) {
      POWER_UP_VISUALS.set(type, visual)
    }
  }
  return visual
}

// Built once per type, on first use. Materials/geometries are shared, so no
// PowerUp instance may dispose or mutate them: a per-instance fade/pulse added
// here later would leak into every power-up of that type (build a separate
// material for that effect instead). Game.destroy() disposes whatever is in the
// scene at teardown.
function buildPowerUpVisual(type: PowerUpType): PowerUpVisual {
  // Create different visual representations based on power-up type
  let geometry: THREE.BufferGeometry
  let material: THREE.MeshPhongMaterial

  switch (type) {
    case 'rapid':
      // Rapid Fire - purple diamond
      geometry = new THREE.OctahedronGeometry(0.4, 0) // Increased from 0.3
      material = new THREE.MeshPhongMaterial({
        color: 0xff00ff,
        emissive: 0xff00ff,
        emissiveIntensity: 0.5,
        shininess: 100
      })
      break
    case 'spread':
      // Spread Shot - green diamond
      geometry = new THREE.OctahedronGeometry(0.4, 0) // Increased from 0.3
      material = new THREE.MeshPhongMaterial({
        color: 0x00ff00,
        emissive: 0x00ff00,
        emissiveIntensity: 0.5,
        shininess: 100
      })
      break
    case 'bomb':
      // Bomb - pulsing red sphere
      geometry = new THREE.SphereGeometry(0.45, 12, 12) // Increased from 0.35
      material = new THREE.MeshPhongMaterial({
        color: 0xff0000,
        emissive: 0xff0000,
        emissiveIntensity: 0.8,
        shininess: 100
      })
      break
    case 'shield':
      // Shield - cyan hexagon
      geometry = new THREE.CylinderGeometry(0.4, 0.4, 0.15, 6) // Increased from 0.3, 0.3, 0.1
      material = new THREE.MeshPhongMaterial({
        color: 0x00ffff,
        emissive: 0x00ffff,
        emissiveIntensity: 0.5,
        shininess: 100,
        transparent: true,
        opacity: 0.7
      })
      break
    case 'life':
      // Extra Life - red heart (sphere)
      geometry = new THREE.SphereGeometry(0.4, 8, 8) // Increased from 0.3
      material = new THREE.MeshPhongMaterial({
        color: 0xff0000,
        emissive: 0xff0000,
        emissiveIntensity: 0.5,
        shininess: 100
      })
      break
    case 'scoreMultiplier':
      // Score Multiplier - gold star
      geometry = new THREE.ConeGeometry(0.4, 0.8, 5) // Increased from 0.3, 0.6
      material = new THREE.MeshPhongMaterial({
        color: 0xffd700,
        emissive: 0xffd700,
        emissiveIntensity: 0.5,
        shininess: 100
      })
      break
    case 'longRange':
      // Long Range - orange elongated crystal/arrow
      geometry = new THREE.ConeGeometry(0.25, 0.9, 4)
      material = new THREE.MeshPhongMaterial({
        color: 0xff8800,
        emissive: 0xff8800,
        emissiveIntensity: 0.6,
        shininess: 100
      })
      break
    case 'rotatingWeapon':
      // Rotating Weapon - spinning orange/red star
      geometry = new THREE.TorusGeometry(0.35, 0.15, 8, 3)
      material = new THREE.MeshPhongMaterial({
        color: 0xff6600,
        emissive: 0xff3300,
        emissiveIntensity: 0.7,
        shininess: 100
      })
      break
    case 'homingMissiles':
      // Homing Missiles - red cone/rocket shape
      geometry = new THREE.ConeGeometry(0.25, 0.8, 8)
      material = new THREE.MeshPhongMaterial({
        color: 0xff0033,
        emissive: 0xff0033,
        emissiveIntensity: 0.8,
        shininess: 100
      })
      break
    case 'laser':
      // Laser - bright cyan energy lance (elongated crystal, no cap at tip)
      geometry = new THREE.OctahedronGeometry(0.32, 0)
      material = new THREE.MeshPhongMaterial({
        color: 0x00ffff,
        emissive: 0x00ffff,
        emissiveIntensity: 0.85,
        shininess: 120
      })
      break
    case 'blackhole':
      // Black Hole - dark purple torus (gravity well)
      geometry = new THREE.TorusGeometry(0.4, 0.2, 12, 24)
      material = new THREE.MeshPhongMaterial({
        color: 0x220044,
        emissive: 0x4400ff,
        emissiveIntensity: 1.0,
        shininess: 100,
        transparent: true,
        opacity: 0.9
      })
      break
    default:
      // Fallback
      geometry = new THREE.SphereGeometry(0.4, 8, 8)
      material = new THREE.MeshPhongMaterial({
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: 0.5,
        shininess: 100
      })
      break
  }

  // Ring material: same derivation as before (body colour), built once per
  // type instead of once per spawned power-up.
  const ringMaterial = new THREE.MeshBasicMaterial({
    color: material.color.getHex(),
    transparent: true,
    opacity: 0.6,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  })

  return { geometry, material, ringMaterial }
}

export class PowerUp extends Entity {
  private type: PowerUpType
  private rotationSpeed: number
  private bobOffset: number
  private bobSpeed: number
  private bobHeight: number
  private magneticVelocity: THREE.Vector3 // Velocity from magnetic attraction
  private ring: THREE.Mesh | null = null // Rotating ring around power-up
  private animTime: number = 0 // Local clock (avoids a performance.now() call per frame)

  constructor(type: PowerUpType, position: THREE.Vector3) {
    super()
    this.type = type
    this.position.copy(position)
    this.rotationSpeed = 2
    this.bobOffset = Math.random() * Math.PI * 2
    this.bobSpeed = 3
    this.bobHeight = 0.2
    this.magneticVelocity = new THREE.Vector3(0, 0, 0)

    this.createMesh()
    this.createRing()
  }

  private createMesh() {
    // Geometry and material are shared per type (see POWER_UP_VISUALS); only the
    // mesh is per instance, because Game adds it to the scene and animates it.
    const visual = getPowerUpVisual(this.type)
    this.mesh = new THREE.Mesh(visual.geometry, visual.material)
    this.mesh.position.copy(this.position)
    this.radius = 0.4 // Increased from 0.3
  }

  private createRing() {
    // Ring geometry AND material are shared (RING_GEOMETRY / visual.ringMaterial):
    // the ring only rotates/translates per instance, its look never changes.
    const visual = getPowerUpVisual(this.type)
    this.ring = new THREE.Mesh(RING_GEOMETRY, visual.ringMaterial)
    this.ring.position.copy(this.position)
    this.ring.renderOrder = 2 // Render in front
  }

  public getRing(): THREE.Mesh | null {
    return this.ring
  }

  public update(deltaTime: number, ...args: any[]) {
    this.animTime += deltaTime
    const time = this.animTime

    // Apply magnetic velocity to position
    this.position.x += this.magneticVelocity.x * deltaTime
    this.position.y += this.magneticVelocity.y * deltaTime

    // Dampen magnetic velocity
    this.magneticVelocity.multiplyScalar(0.95)

    // Rotate the power-up
    this.mesh.rotation.x += this.rotationSpeed * deltaTime
    this.mesh.rotation.y += this.rotationSpeed * deltaTime

    // Bob up and down
    this.mesh.position.y = this.position.y + Math.sin(time * this.bobSpeed + this.bobOffset) * this.bobHeight

    // Slowly move in a circle
    this.mesh.position.x = this.position.x + Math.sin(time * 0.5) * 0.5
    this.mesh.position.z = Math.sin(time * 0.3) * 0.2

    // Update ring position and rotation
    if (this.ring) {
      this.ring.position.copy(this.mesh.position)
      this.ring.rotation.z += 1.5 * deltaTime // Rotate the ring
    }
  }

  public getPowerUpType(): PowerUpType {
    return this.type
  }

  public getType(): EntityType {
    return 'powerUp'
  }

  public applyMagneticForce(targetPosition: THREE.Vector3, strength: number): void {
    // Zero-allocation: reuse a scratch vector and scale in place.
    FORCE_DIR.subVectors(targetPosition, this.position)
    const lengthSq = FORCE_DIR.x * FORCE_DIR.x + FORCE_DIR.y * FORCE_DIR.y + FORCE_DIR.z * FORCE_DIR.z
    if (lengthSq < 1e-8) return
    const scale = strength / Math.sqrt(lengthSq)

    this.magneticVelocity.x += FORCE_DIR.x * scale
    this.magneticVelocity.y += FORCE_DIR.y * scale
    this.magneticVelocity.z += FORCE_DIR.z * scale
  }

  public applyPushForce(pushVelocity: THREE.Vector3, strength: number = 0.3): void {
    // Apply a fraction of the pusher's velocity to this power-up
    // This creates a gentle "billiard ball" effect (no clone per call)
    this.magneticVelocity.x += pushVelocity.x * strength
    this.magneticVelocity.y += pushVelocity.y * strength
    this.magneticVelocity.z += pushVelocity.z * strength
  }

  public collect(): void {
    // Remove from scene when collected
    if (this.mesh.parent) {
      this.mesh.parent.remove(this.mesh)
    }
    if (this.ring && this.ring.parent) {
      this.ring.parent.remove(this.ring)
    }
  }
}