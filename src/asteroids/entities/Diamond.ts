import * as THREE from 'three'
import { Entity } from './Entity'
import type { EntityType } from './Entity'

/**
 * Rare bonus rock: same physics as an asteroid, but it needs 10 hits to
 * burst into 3 power-ups in one go.
 */
export class Diamond extends Entity {
  private maxAge: number = 12
  private age: number = 0
  private blinking: boolean = false
  private maxHealth: number = 10
  private currentHealth: number = 10
  private hitFlashTimer: number = 0

  constructor(position: THREE.Vector3) {
    super()
    const geometry = new THREE.OctahedronGeometry(1.1, 0)
    const material = new THREE.MeshStandardMaterial({
      color: 0x00ffdd,
      emissive: 0x00ffdd,
      emissiveIntensity: 0.9,
      roughness: 0.2,
      metalness: 0.7,
    })
    this.mesh = new THREE.Mesh(geometry, material)
    this.position.copy(position)
    this.mesh.position.copy(position)
    const speed = 0.9 + Math.random() * 0.6
    const angle = Math.random() * Math.PI * 2
    this.velocity.set(Math.cos(angle) * speed, Math.sin(angle) * speed, 0)
    this.radius = 1.1
  }

  getType(): EntityType {
    return 'diamond'
  }

  public getAge(): number {
    return this.age
  }

  public shouldRemove(): boolean {
    return this.age >= this.maxAge || this.currentHealth <= 0
  }

  /**
   * Damage by `amount` (default 1). Returns true when the diamond is destroyed.
   */
  public takeDamage(amount: number = 1): boolean {
    this.currentHealth -= amount
    if (this.currentHealth <= 0) {
      return true
    }
    // Flash a hot fracture on each hit so the countdown is visible.
    this.hitFlashTimer = 0.14
    return false
  }

  public isCarrierDead(): boolean {
    return this.currentHealth <= 0
  }

  public getHealth(): number {
    return this.currentHealth
  }

  public getMaxHealth(): number {
    return this.maxHealth
  }

  public update(deltaTime: number): void {
    this.age += deltaTime

    // Expire the hit flash so it decays back to the calm pulse
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer -= deltaTime
    }
    this.position.add(this.velocity.clone().multiplyScalar(deltaTime))
    this.mesh.position.copy(this.position)
    this.mesh.rotation.z += deltaTime * 2.4
    this.mesh.rotation.x += deltaTime * 1.7
    // Blink in the final 3 seconds so the disappearance is announced
    const remaining = this.maxAge - this.age
    this.blinking = remaining < 3
    const material = (this.mesh as THREE.Mesh).material as THREE.MeshStandardMaterial
    // Damage shows as a brief hot white-cyan pulse that decays over the hit flash
    const flash = this.hitFlashTimer > 0 ? this.hitFlashTimer / 0.14 : 0
    material.emissiveIntensity = flash > 0
      ? 1.6 + flash * 2.2
      : this.blinking ? (Math.sin(this.age * 14) * 0.5 + 0.5) * 1.4 : 1.0
    material.emissive.setHex(flash > 0 ? 0xeeffff : 0x00ffdd)
  }
}
