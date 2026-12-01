import * as THREE from 'three'
import { Entity } from './Entity'
import type { EntityType } from './Entity'

/**
 * Rare bonus rock: same physics as an asteroid, but a single bullet shatters
 * it into 3-5 power-ups in one burst.
 */
export class Diamond extends Entity {
  private maxAge: number = 12
  private age: number = 0
  private blinking: boolean = false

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
    return this.age >= this.maxAge
  }

  public update(deltaTime: number): void {
    this.age += deltaTime
    this.position.add(this.velocity.clone().multiplyScalar(deltaTime))
    this.mesh.position.copy(this.position)
    this.mesh.rotation.z += deltaTime * 2.4
    this.mesh.rotation.x += deltaTime * 1.7
    // Blink in the final 3 seconds so the disappearance is announced
    const remaining = this.maxAge - this.age
    this.blinking = remaining < 3
    const material = (this.mesh as THREE.Mesh).material as THREE.MeshStandardMaterial
    material.emissiveIntensity = this.blinking ? (Math.sin(this.age * 14) * 0.5 + 0.5) * 1.4 : 1.0
  }
}
