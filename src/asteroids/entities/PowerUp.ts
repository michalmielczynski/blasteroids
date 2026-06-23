import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'

export type PowerUpType = 'rapid' | 'spread' | 'bomb' | 'shield' | 'life' | 'scoreMultiplier' | 'longRange' | 'rotatingWeapon' | 'homingMissiles' | 'blackhole'

export class PowerUp extends Entity {
  private type: PowerUpType
  private rotationSpeed: number
  private bobOffset: number
  private bobSpeed: number
  private bobHeight: number
  private magneticVelocity: THREE.Vector3 // Velocity from magnetic attraction
  private ring: THREE.Mesh | null = null // Rotating ring around power-up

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
    // Create different visual representations based on power-up type
    let geometry: THREE.BufferGeometry
    let material: THREE.MeshPhongMaterial

    switch (this.type) {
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

    this.mesh = new THREE.Mesh(geometry, material)
    this.mesh.position.copy(this.position)
    this.radius = 0.4 // Increased from 0.3
  }

  private createRing() {
    // Create a thin rotating ring around the power-up
    const ringGeometry = new THREE.RingGeometry(0.6, 0.65, 32)

    // Get the color from the power-up material
    const ringColor = this.mesh instanceof THREE.Mesh
      ? (this.mesh.material as THREE.MeshPhongMaterial).color.getHex()
      : 0xffffff

    const ringMaterial = new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.6,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })

    this.ring = new THREE.Mesh(ringGeometry, ringMaterial)
    this.ring.position.copy(this.position)
    this.ring.renderOrder = 2 // Render in front
  }

  public getRing(): THREE.Mesh | null {
    return this.ring
  }

  public update(deltaTime: number, ...args: any[]) {
    // Apply magnetic velocity to position
    this.position.x += this.magneticVelocity.x * deltaTime
    this.position.y += this.magneticVelocity.y * deltaTime

    // Dampen magnetic velocity
    this.magneticVelocity.multiplyScalar(0.95)

    // Rotate the power-up
    this.mesh.rotation.x += this.rotationSpeed * deltaTime
    this.mesh.rotation.y += this.rotationSpeed * deltaTime

    // Bob up and down
    const time = performance.now() / 1000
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
    // Calculate direction from power-up to target
    const direction = new THREE.Vector3()
      .subVectors(targetPosition, this.position)
      .normalize()
      .multiplyScalar(strength)

    // Add to magnetic velocity
    this.magneticVelocity.add(direction)
  }

  public applyPushForce(pushVelocity: THREE.Vector3, strength: number = 0.3): void {
    // Apply a fraction of the pusher's velocity to this power-up
    // This creates a gentle "billiard ball" effect
    const pushForce = pushVelocity.clone().multiplyScalar(strength)
    this.magneticVelocity.add(pushForce)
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