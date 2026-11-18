import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'

export type BuildupType = 'speed' | 'range' | 'firepower' | 'rearFire'

export class Buildup extends Entity {
  private type: BuildupType
  private age: number = 0
  private maxAge: number = 20 // Buildups last 20 seconds before despawning
  private pulseSpeed: number
  private material!: THREE.MeshStandardMaterial
  private attractionRadius: number = 12.0 // Magnetic attraction distance
  private isBeingAttracted: boolean = false

  constructor(position: THREE.Vector3, type: BuildupType) {
    super()
    this.type = type
    this.position.copy(position)
    this.radius = 0.3
    this.pulseSpeed = 3.0

    // Small initial velocity (gentle spread from death location)
    const angle = Math.random() * Math.PI * 2
    const speed = 1.0 + Math.random() * 2.0
    this.velocity.set(Math.cos(angle) * speed, Math.sin(angle) * speed, 0)

    this.createMesh()
  }

  private createMesh() {
    // Different colors for different buildup types
    let color: number
    let emissiveColor: number

    switch (this.type) {
      case 'speed':
        // Blue - represents speed/acceleration
        color = 0x4444ff
        emissiveColor = 0x6666ff
        break
      case 'range':
        // Green - represents reach/distance
        color = 0x44ff44
        emissiveColor = 0x66ff66
        break
      case 'firepower':
        // Orange - represents power/damage
        color = 0xff8844
        emissiveColor = 0xffaa66
        break
      case 'rearFire':
        // Red - represents defensive rear weapons
        color = 0xff4444
        emissiveColor = 0xff6666
        break
    }

    // Create a small octahedron (crystal-like shape)
    const geometry = new THREE.OctahedronGeometry(this.radius, 0)

    this.material = new THREE.MeshStandardMaterial({
      color: color,
      emissive: emissiveColor,
      emissiveIntensity: 0.8,
      transparent: true,
      opacity: 0.9,
      metalness: 0.3,
      roughness: 0.7
    })

    this.mesh = new THREE.Mesh(geometry, this.material)
    this.mesh.position.copy(this.position)

    // Disable shadows for performance
    this.mesh.castShadow = false
    this.mesh.receiveShadow = false
  }

  public update(deltaTime: number, shipPosition?: THREE.Vector3) {
    this.age += deltaTime

    // Apply magnetic attraction if ship is nearby
    // (squared-distance early-out + one sqrt; no per-frame Vector3 temporaries)
    if (shipPosition) {
      const dx = shipPosition.x - this.position.x
      const dy = shipPosition.y - this.position.y
      const dz = shipPosition.z - this.position.z
      const distSq = dx * dx + dy * dy + dz * dz
      const radiusSq = this.attractionRadius * this.attractionRadius

      if (distSq < radiusSq) {
        this.isBeingAttracted = true
        const distanceToShip = Math.sqrt(distSq)

        // Strong cubic falloff for dramatic attraction
        const pullStrength = Math.pow(1 - distanceToShip / this.attractionRadius, 3)
        const pullSpeed = 25.0 * pullStrength

        // Direction toward ship, scaled in one pass (same result as normalize + multiply)
        const inv = distanceToShip > 1e-6 ? pullSpeed / distanceToShip : 0
        this.velocity.set(dx * inv, dy * inv, dz * inv)
      } else {
        this.isBeingAttracted = false
      }
    }

    // Apply velocity damping when not being attracted (slow down over time)
    if (!this.isBeingAttracted) {
      this.velocity.multiplyScalar(0.98)
    }

    // Update position
    this.position.x += this.velocity.x * deltaTime
    this.position.y += this.velocity.y * deltaTime

    // Rotate for visual interest
    this.mesh.rotation.x += 2.0 * deltaTime
    this.mesh.rotation.y += 2.5 * deltaTime

    // Pulsing glow effect
    const pulse = Math.sin(this.age * this.pulseSpeed) * 0.5 + 0.5
    this.material.emissiveIntensity = 0.6 + pulse * 0.4

    // Fade out in last 3 seconds
    if (this.age > this.maxAge - 3) {
      const fadeProgress = (this.age - (this.maxAge - 3)) / 3
      this.material.opacity = 0.9 * (1 - fadeProgress)
    }

    // Update mesh position
    this.mesh.position.copy(this.position)
  }

  public getBuildupType(): BuildupType {
    return this.type
  }

  public getType(): EntityType {
    return 'buildup'
  }

  public applyPushForce(pushVelocity: THREE.Vector3, strength: number = 0.3): void {
    // Apply a fraction of the pusher's velocity to this buildup
    // Only apply if not being strongly attracted to ship
    if (!this.isBeingAttracted) {
      this.velocity.addScaledVector(pushVelocity, strength)
    }
  }

  public shouldRemove(): boolean {
    return this.age >= this.maxAge
  }

  public getAge(): number {
    return this.age
  }
}
