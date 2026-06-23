import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'

export class Bomb extends Entity {
  private age: number = 0
  private maxAge: number = 0.8 // Lifespan before explosion
  private generation!: number // 0 = initial, 1 = first split, 2 = second split
  private material!: THREE.MeshBasicMaterial

  constructor() {
    super()
  }

  public activate(position: THREE.Vector3, velocity: THREE.Vector3, generation: number = 0): void {
    this.position.copy(position)
    this.velocity.copy(velocity)
    this.generation = generation
    this.age = 0
    this.radius = 0.3
    this.maxAge = 0.8 - (generation * 0.2)

    if (!this.mesh) {
      this.createMesh()
    } else {
      const material = this.material
      material.color.setHex(0xff3300)
      material.opacity = 1.0
      this.mesh.position.copy(this.position)
    }
  }

  public deactivate(): void {
    if (this.mesh && this.mesh.visible !== undefined) {
      this.mesh.visible = false
    }
    this.age = Infinity
  }

  private createMesh() {
    const geometry = new THREE.SphereGeometry(this.radius, 6, 6)
    this.material = new THREE.MeshBasicMaterial({
      color: 0xff3300,
      transparent: true,
      opacity: 1.0
    })

    this.mesh = new THREE.Mesh(geometry, this.material)
    this.mesh.position.copy(this.position)
  }

  public update(deltaTime: number, ...args: any[]) {
    // Update position based on velocity
    this.position.x += this.velocity.x * deltaTime
    this.position.y += this.velocity.y * deltaTime

    // Slow down over time
    this.velocity.multiplyScalar(0.95)

    // Update age
    this.age += deltaTime

    // Simple pulsing opacity (removed expensive emissive calculation)
    const pulse = Math.sin(this.age * 15) * 0.2 + 0.8
    this.material.opacity = pulse

    // Expand size slightly
    const scale = 1.0 + (this.age / this.maxAge) * 0.3
    this.mesh.scale.set(scale, scale, scale)

    // Update mesh position
    this.mesh.position.copy(this.position)
  }

  public shouldExplode(): boolean {
    return this.age >= this.maxAge
  }

  public getAge(): number {
    return this.age
  }

  public getGeneration(): number {
    return this.generation
  }

  public getType(): EntityType {
    return 'bomb'
  }
}
