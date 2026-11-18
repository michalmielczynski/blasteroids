import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'

export type TorpedoType = 'deadly' | 'fireFreeze' | 'thrustFreeze'

// A torpedo's dimensions are constants (activate() always sets radius 0.175
// before createMesh() runs), so both geometries are identical for every
// instance. They used to be built inside createMesh(): a barrage of N torpedoes
// created - and GPU-uploaded - 2N geometries in a single frame. Created once
// here, at module load, instead. The geometries are never per-instance, so no
// Torpedo.dispose() path may dispose them.
const TORPEDO_RADIUS = 0.175
const TORPEDO_SPHERE_GEOMETRY = new THREE.SphereGeometry(TORPEDO_RADIUS * 0.6, 12, 12)
const TORPEDO_RING_GEOMETRY = new THREE.TorusGeometry(TORPEDO_RADIUS * 1.8, TORPEDO_RADIUS * 0.25, 8, 24)

export class Torpedo extends Entity {
  private speed: number = 4 // Base speed (type 1)
  private age: number = 0
  private maxAge: number = 8.0 // Long lifetime
  // The two materials deliberately stay per-instance: the core pulses its own
  // emissiveIntensity from this.age and flashes red when hit, and the ring
  // pulses its own opacity. Sharing them would sync every torpedo on screen to
  // one phase (and make one hit flash all of them).
  private material!: THREE.MeshStandardMaterial
  private ringMaterial!: THREE.MeshBasicMaterial
  private ring!: THREE.Mesh // The rotating ring
  private health: number = 3 // Takes 3 bullets to destroy
  private maxHealth: number = 3
  private type!: TorpedoType // Torpedo type determines behavior
  private flashAge: number = 0 // Remaining hit-flash time (frame-driven, no setTimeout)

  constructor() {
    super()
  }

  public activate(position: THREE.Vector3, targetPosition: THREE.Vector3, color: number = 0xff3300, type: TorpedoType = 'deadly'): void {
    this.position.copy(position)
    this.type = type
    this.age = 0
    this.flashAge = 0
    this.health = 3

    // Torpedo size - smaller (fixed; the shared geometries are sized from it)
    this.radius = TORPEDO_RADIUS

    // Set speed based on type
    if (type === 'fireFreeze' || type === 'thrustFreeze') {
      this.speed = 5.76
    } else {
      this.speed = 4
    }

    // Aim at target (scalar math — no throwaway Vector3 per spawn)
    const dirX = targetPosition.x - position.x
    const dirY = targetPosition.y - position.y
    const dirLen = Math.sqrt(dirX * dirX + dirY * dirY)
    const invLen = dirLen > 1e-6 ? 1 / dirLen : 0

    this.velocity.x = dirX * invLen * this.speed
    this.velocity.y = dirY * invLen * this.speed
    this.rotation = Math.atan2(dirX * invLen, dirY * invLen)

    if (!this.mesh) {
      this.createMesh(color)
    } else {
      // Force visibility on (deactivate() sets it to false, must restore)
      this.mesh.visible = true

      const innerSphereColor = this.getInnerSphereColor()
      this.material.color.setHex(innerSphereColor)
      this.material.emissive.setHex(innerSphereColor)
      this.material.emissiveIntensity = 0.8

      const ringColor = this.lightenColor(color, 0.3)
      this.ringMaterial.color.setHex(ringColor)
      this.ringMaterial.opacity = 0.9
      this.ring.visible = true
      if (this.mesh instanceof THREE.Group) {
        this.mesh.position.copy(this.position)
      }
    }
  }

  public deactivate(): void {
    if (this.mesh && this.mesh.visible !== undefined) {
      this.mesh.visible = false
    }
    this.age = Infinity
  }

  private getInnerSphereColor(): number {
    switch (this.type) {
      case 'deadly': return 0xff3333
      case 'fireFreeze': return 0x00ccff
      case 'thrustFreeze': return 0xffaa00
    }
  }

  private createMesh(color: number): void {
    const group = new THREE.Group()

    let innerSphereColor: number
    switch (this.type) {
      case 'deadly':
        innerSphereColor = 0xff3333
        break
      case 'fireFreeze':
        innerSphereColor = 0x00ccff
        break
      case 'thrustFreeze':
        innerSphereColor = 0xffaa00
        break
    }

    this.material = new THREE.MeshStandardMaterial({
      color: innerSphereColor,
      emissive: innerSphereColor,
      emissiveIntensity: 0.8,
      metalness: 0.6,
      roughness: 0.3
    })

    const sphere = new THREE.Mesh(TORPEDO_SPHERE_GEOMETRY, this.material)
    group.add(sphere)

    const ringColor = this.lightenColor(color, 0.3)
    this.ringMaterial = new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide
    })

    this.ring = new THREE.Mesh(TORPEDO_RING_GEOMETRY, this.ringMaterial)
    group.add(this.ring)

    this.mesh = group
    this.mesh.position.copy(this.position)
  }

  private lightenColor(color: number, amount: number): number {
    // Convert hex to RGB
    const r = (color >> 16) & 0xff
    const g = (color >> 8) & 0xff
    const b = color & 0xff

    // Lighten each component
    const newR = Math.min(255, Math.floor(r + (255 - r) * amount))
    const newG = Math.min(255, Math.floor(g + (255 - g) * amount))
    const newB = Math.min(255, Math.floor(b + (255 - b) * amount))

    // Convert back to hex
    return (newR << 16) | (newG << 8) | newB
  }

  public update(deltaTime: number) {
    // Update position based on velocity (never changes direction!)
    this.position.x += this.velocity.x * deltaTime
    this.position.y += this.velocity.y * deltaTime

    // Update age
    this.age += deltaTime

    // Pulsing warning effect
    const pulse = Math.sin(this.age * 10) * 0.5 + 0.5

    // Hit flash takes priority for ~100ms (replaces the old setTimeout closure,
    // which also fought the per-frame pulse write below)
    const flashing = this.flashAge > 0
    if (flashing) {
      this.flashAge -= deltaTime
      this.material.emissive.setHex(0xff0000)
      this.material.emissiveIntensity = 1.5
      if (this.flashAge <= 0) {
        this.flashAge = 0
        this.material.emissive.setHex(this.getInnerSphereColor())
      }
    } else {
      // Pulse the core sphere emissive
      this.material.emissiveIntensity = 0.6 + pulse * 0.4 // 0.6-1.0
    }

    // Pulse the ring opacity
    this.ringMaterial.opacity = 0.7 + pulse * 0.3 // 0.7-1.0

    // FAST rotation of the ring around X axis (visible spinning in top-down view!)
    this.ring.rotation.x += deltaTime * 15 // Very fast spin!

    // Slight wobble on Y axis for dynamic effect
    this.ring.rotation.y = Math.sin(this.age * 3) * 0.2

    // Update mesh position
    this.mesh.position.copy(this.position)
  }

  public shouldRemove(): boolean {
    return this.age >= this.maxAge
  }

  public getAge(): number {
    return this.age
  }

  public takeDamage(amount: number): boolean {
    this.health -= amount

    // Flash red when hit (frame timer; the old setTimeout leaked a closure and
    // its restore raced the per-frame emissive pulse)
    this.flashAge = 0.1

    // If down to 1 health, lose the ring (visual damage indicator)
    if (this.health === 1) {
      this.ring.visible = false
    }

    // Return true if destroyed
    return this.health <= 0
  }

  public getHealth(): number {
    return this.health
  }

  public getTorpedoType(): TorpedoType {
    return this.type
  }

  public getType(): EntityType {
    return 'torpedo'
  }
}
