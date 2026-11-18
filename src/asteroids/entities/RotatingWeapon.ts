import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'

// Shared geometry and material for all weapon arms (performance optimization)
let sharedGeometry: THREE.BufferGeometry | null = null
let sharedMaterial: THREE.MeshStandardMaterial | null = null

function getSharedGeometry(): THREE.BufferGeometry {
  if (!sharedGeometry) {
    // Create small equilateral triangle using BufferGeometry
    const size = 0.3 // Small triangle
    const height = (size * Math.sqrt(3)) / 2

    // Vertices for equilateral triangle centered at origin
    const vertices = new Float32Array([
      0, height * 0.66, 0,           // Top vertex
      -size / 2, -height * 0.33, 0,  // Bottom left
      size / 2, -height * 0.33, 0    // Bottom right
    ])

    // Indices for front and back faces (double-sided)
    const indices = new Uint16Array([
      0, 1, 2,  // Front face
      0, 2, 1   // Back face (reversed winding)
    ])

    sharedGeometry = new THREE.BufferGeometry()
    sharedGeometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
    sharedGeometry.setIndex(new THREE.BufferAttribute(indices, 1))
    sharedGeometry.computeVertexNormals()
  }
  return sharedGeometry
}

function getSharedMaterial(): THREE.MeshStandardMaterial {
  if (!sharedMaterial) {
    // Golden material with metallic sheen
    sharedMaterial = new THREE.MeshStandardMaterial({
      color: 0xffd700,        // Gold color
      emissive: 0xffaa00,     // Warm golden glow
      emissiveIntensity: 0.5, // Good glow for visibility
      metalness: 0.8,         // Very metallic
      roughness: 0.2,         // Smooth/shiny
      side: THREE.DoubleSide, // Visible from both sides
      transparent: false
    })
  }
  return sharedMaterial
}

export class RotatingWeaponArm extends Entity {
  private rotationAngle: number
  private rotationSpeed: number
  private orbitRadius: number
  private baseOpacity: number = 0.95
  private pulsePhase: number

  constructor(orbitRadius: number = 1.5, initialAngle: number = 0) {
    super()
    this.orbitRadius = orbitRadius
    this.rotationAngle = initialAngle
    this.rotationSpeed = 3.0 // Radians per second
    this.radius = 0.2 // Small collision radius for triangle
    this.pulsePhase = Math.random() * Math.PI * 2 // Random phase for varied pulsing
    this.createMesh()
  }

  private createMesh() {
    // Reuse shared geometry and material for all arms (huge performance boost!)
    const geometry = getSharedGeometry()
    const material = getSharedMaterial()

    this.mesh = new THREE.Mesh(geometry, material)
    this.mesh.position.copy(this.position)

    // Triangles lie flat in XY plane (pointing up by default)

    // Enable shadow casting for nice triangle shadows
    this.mesh.castShadow = true
    this.mesh.receiveShadow = false
  }

  public update(deltaTime: number, centerPosition: THREE.Vector3) {
    // Rotate around center
    this.rotationAngle += this.rotationSpeed * deltaTime

    // Calculate position based on rotation
    this.position.x = centerPosition.x + Math.cos(this.rotationAngle) * this.orbitRadius
    this.position.y = centerPosition.y + Math.sin(this.rotationAngle) * this.orbitRadius
    this.position.z = centerPosition.z

    // Update mesh position
    this.mesh.position.copy(this.position)

    // Make triangles spin continuously around Z axis for visual interest
    // This creates a nice "shuriken" effect
    this.mesh.rotation.z += deltaTime * 6
  }

  public getRotationAngle(): number {
    return this.rotationAngle
  }

  public getType(): EntityType {
    return 'weaponArm'
  }
}

export class RotatingWeaponSystem {
  private arms: RotatingWeaponArm[] = []
  private startTime: number
  private duration: number
  private centerPosition: THREE.Vector3

  constructor(centerPosition: THREE.Vector3, duration: number = 12, armCount: number = 3) {
    this.centerPosition = centerPosition
    this.duration = duration
    this.startTime = performance.now() / 1000

    // Create arms evenly spaced around the circle
    const angleStep = (Math.PI * 2) / armCount
    for (let i = 0; i < armCount; i++) {
      const arm = new RotatingWeaponArm(1.5, i * angleStep)
      this.arms.push(arm)
    }
  }

  public update(deltaTime: number, centerPosition: THREE.Vector3) {
    this.centerPosition.copy(centerPosition)

    // Indexed loop: for..of allocated an array iterator object every frame
    const arms = this.arms
    for (let i = 0; i < arms.length; i++) {
      arms[i].update(deltaTime, this.centerPosition)
    }
  }

  public getArms(): RotatingWeaponArm[] {
    return this.arms
  }

  public removeArm(arm: RotatingWeaponArm): boolean {
    const index = this.arms.indexOf(arm)
    if (index > -1) {
      this.arms.splice(index, 1)
      return true
    }
    return false
  }

  public hasArmsRemaining(): boolean {
    return this.arms.length > 0
  }

  public isExpired(): boolean {
    const currentTime = performance.now() / 1000
    return currentTime >= this.startTime + this.duration || !this.hasArmsRemaining()
  }

  public getRemainingTime(): number {
    const currentTime = performance.now() / 1000
    return Math.max(0, this.startTime + this.duration - currentTime)
  }

  public getArmCount(): number {
    return this.arms.length
  }

  public addArms(count: number): RotatingWeaponArm[] {
    // Add more arms evenly distributed around the circle
    const currentCount = this.arms.length
    const totalCount = currentCount + count
    const angleStep = (Math.PI * 2) / totalCount

    // Re-distribute all arms for even spacing
    for (let i = 0; i < currentCount; i++) {
      // Update existing arm angles for even distribution
      this.arms[i]['rotationAngle'] = i * angleStep
    }

    // Create new arms
    const newArms: RotatingWeaponArm[] = []
    for (let i = currentCount; i < totalCount; i++) {
      const arm = new RotatingWeaponArm(1.5, i * angleStep)
      this.arms.push(arm)
      newArms.push(arm)
    }

    return newArms
  }
}
