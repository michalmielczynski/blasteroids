import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'

// A bomb's size is a constant (activate() always sets radius 0.3 before
// createMesh() runs), so one geometry serves every bomb. It used to be built per
// instance: a bomb power-up detonates into 1 + 3 + 9 = 13 bombs at once, i.e. 13
// geometry creations and GPU uploads in a single frame. Built once here instead.
// Shared, so no Bomb may dispose it.
const BOMB_RADIUS = 0.3
const BOMB_GEOMETRY = new THREE.SphereGeometry(BOMB_RADIUS, 6, 6)

export class Bomb extends Entity {
  private age: number = 0
  private maxAge: number = 0.8 // Lifespan before explosion
  private generation!: number // 0 = initial, 1 = first split, 2 = second split
  // Per-instance on purpose: update() pulses opacity from this.age, and the 13
  // bombs of one detonation do not all share an age (generation 0/1/2).
  private material!: THREE.MeshBasicMaterial

  constructor() {
    super()
  }

  public activate(position: THREE.Vector3, velocity: THREE.Vector3, generation: number = 0): void {
    this.position.copy(position)
    this.velocity.copy(velocity)
    this.generation = generation
    this.age = 0
    this.radius = BOMB_RADIUS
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
    this.material = new THREE.MeshBasicMaterial({
      color: 0xff3300,
      transparent: true,
      opacity: 1.0
    })

    this.mesh = new THREE.Mesh(BOMB_GEOMETRY, this.material)
    this.mesh.position.copy(this.position)
  }

  // No rest-parameter array: Game drives bombs with deltaTime only, and the
  // old `...args` allocated an array per bomb per frame.
  public update(deltaTime: number): void {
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
