import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'

// Event horizon + both accretion disks are fixed-size, so one set of geometries
// serves every black hole. Built once at module load instead of inside
// createMesh(); the pool reuses instances, but a second/third black hole would
// otherwise still have paid three geometry creations plus GPU uploads mid-game.
// Shared, so no BlackHole may dispose them.
const CORE_GEOMETRY = new THREE.SphereGeometry(1.2, 16, 16)
const INNER_RING_GEOMETRY = new THREE.TorusGeometry(1.8, 0.3, 8, 32)
const OUTER_RING_GEOMETRY = new THREE.TorusGeometry(2.8, 0.2, 8, 32)

export class BlackHole extends Entity {
  private lifetime!: number
  private maxLifetime: number = 10.0 // 10 seconds active
  private rotationSpeed!: number
  private pulseSpeed!: number
  // Per-instance on purpose: all three pulse/fade from this hole's own animTime
  // and lifetime, and up to three holes can be alive at once (pool size 3).
  private material!: THREE.MeshStandardMaterial
  private innerRing!: THREE.Mesh
  private outerRing!: THREE.Mesh
  private attractionRadius: number = 25.0 // Attracts asteroids within 25 units
  private animTime: number = 0 // Local clock (avoids a performance.now() call per frame)

  constructor() {
    super()
  }

  public activate(position: THREE.Vector3): void {
    this.position.copy(position)
    this.lifetime = 0
    this.rotationSpeed = 2.0
    this.pulseSpeed = 4.0
    this.radius = 2.0

    if (!this.mesh) {
      this.createMesh()
    } else {
      if (this.mesh instanceof THREE.Group || this.mesh instanceof THREE.Mesh) {
        this.mesh.position.copy(this.position)
      }
    }

    // Pool reuse: a previous life faded the core out, restore it (otherwise a
    // re-acquired black hole shows rings around an invisible event horizon).
    this.material.opacity = 1
    this.material.transparent = false
  }

  public deactivate(): void {
    if (this.mesh && this.mesh.visible !== undefined) {
      this.mesh.visible = false
    }
    this.lifetime = Infinity
  }

  private createMesh() {
    // Create central dark sphere (event horizon)
    this.material = new THREE.MeshStandardMaterial({
      color: 0x0a0a0a, // Near-black
      emissive: 0x220044, // Deep purple glow
      emissiveIntensity: 0.8,
      metalness: 1.0,
      roughness: 0.2,
    })

    this.mesh = new THREE.Mesh(CORE_GEOMETRY, this.material)
    this.mesh.position.copy(this.position)

    // Create inner accretion disk
    const innerRingMaterial = new THREE.MeshStandardMaterial({
      color: 0x4400ff,
      emissive: 0x4400ff,
      emissiveIntensity: 1.2,
      transparent: true,
      opacity: 0.8,
    })
    this.innerRing = new THREE.Mesh(INNER_RING_GEOMETRY, innerRingMaterial)
    this.innerRing.rotation.x = Math.PI / 2

    // Create outer accretion disk
    const outerRingMaterial = new THREE.MeshStandardMaterial({
      color: 0x8800ff,
      emissive: 0x8800ff,
      emissiveIntensity: 0.8,
      transparent: true,
      opacity: 0.5,
    })
    this.outerRing = new THREE.Mesh(OUTER_RING_GEOMETRY, outerRingMaterial)
    this.outerRing.rotation.x = Math.PI / 2

    // Add rings to the main mesh as children
    this.mesh.add(this.innerRing)
    this.mesh.add(this.outerRing)
  }

  public update(deltaTime: number, ...args: any[]) {
    this.lifetime += deltaTime
    this.animTime += deltaTime

    // Rotate rings in opposite directions
    this.innerRing.rotation.z += this.rotationSpeed * deltaTime
    this.outerRing.rotation.z -= this.rotationSpeed * 0.7 * deltaTime

    // Pulsing effect
    const pulse = Math.sin(this.animTime * this.pulseSpeed) * 0.5 + 0.5

    // Pulse emissive intensity
    this.material.emissiveIntensity = 0.6 + pulse * 0.4

    // Pulse ring opacity
    const innerMaterial = this.innerRing.material as THREE.MeshStandardMaterial
    const outerMaterial = this.outerRing.material as THREE.MeshStandardMaterial
    innerMaterial.opacity = 0.6 + pulse * 0.3
    outerMaterial.opacity = 0.3 + pulse * 0.3

    // Fade out in last 2 seconds
    if (this.lifetime > this.maxLifetime - 2.0) {
      const fadeProgress = (this.lifetime - (this.maxLifetime - 2.0)) / 2.0
      const opacity = 1.0 - fadeProgress

      this.material.opacity = opacity
      this.material.transparent = true
      innerMaterial.opacity *= opacity
      outerMaterial.opacity *= opacity
    }

    // Update mesh position
    this.mesh.position.copy(this.position)
  }

  public hasExpired(): boolean {
    return this.lifetime >= this.maxLifetime
  }

  public getAttractionRadius(): number {
    return this.attractionRadius
  }

  public getLifetimeProgress(): number {
    return this.lifetime / this.maxLifetime
  }

  public getType(): EntityType {
    return 'blackhole'
  }
}
