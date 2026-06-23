import * as THREE from 'three'

export interface ParticleConfig {
  position: THREE.Vector3
  velocity: THREE.Vector3
  color: number
  size: number
  lifetime: number
  fadeOut?: boolean
  gravity?: THREE.Vector3
}

export class Particle {
  public mesh: THREE.Mesh
  private velocity: THREE.Vector3
  private lifetime: number
  private maxLifetime: number
  private fadeOut: boolean
  private gravity: THREE.Vector3
  private material: THREE.MeshBasicMaterial

  constructor(config: ParticleConfig) {
    this.velocity = config.velocity.clone()
    this.lifetime = config.lifetime
    this.maxLifetime = config.lifetime
    this.fadeOut = config.fadeOut ?? false
    this.gravity = config.gravity ?? new THREE.Vector3(0, 0, 0)

    // Create particle geometry
    const geometry = new THREE.SphereGeometry(config.size, 4, 4)
    this.material = new THREE.MeshBasicMaterial({
      color: config.color,
      transparent: true,
      opacity: 1.0
    })

    this.mesh = new THREE.Mesh(geometry, this.material)
    this.mesh.position.copy(config.position)
  }

  public update(deltaTime: number): boolean {
    // Update position
    this.mesh.position.x += this.velocity.x * deltaTime
    this.mesh.position.y += this.velocity.y * deltaTime
    this.mesh.position.z += this.velocity.z * deltaTime
    
    // Apply gravity
    this.velocity.x += this.gravity.x * deltaTime
    this.velocity.y += this.gravity.y * deltaTime
    this.velocity.z += this.gravity.z * deltaTime
    
    // Update lifetime
    this.lifetime -= deltaTime
    
    // Handle fade out
    if (this.fadeOut && this.material) {
      const ratio = this.lifetime / this.maxLifetime
      this.material.opacity = Math.max(0, ratio)
    }
    
    // Return true if particle is still alive
    return this.lifetime > 0
  }

  public dispose() {
    if (this.mesh) {
      this.mesh.geometry.dispose()
      if (this.mesh.material instanceof THREE.Material) {
        this.mesh.material.dispose()
      }
    }
  }
}

export class ParticleSystem {
  private particles: Particle[] = []
  private scene: THREE.Scene
  private readonly maxParticles: number = 200

  constructor(scene: THREE.Scene, camera: THREE.OrthographicCamera) {
    this.scene = scene
  }

  public createParticle(config: ParticleConfig): Particle | null {
    // Don't create new particles if we've hit the limit
    if (this.particles.length >= this.maxParticles) {
      return null
    }

    const particle = new Particle(config)
    this.particles.push(particle)
    this.scene.add(particle.mesh)
    return particle
  }

  public createExplosion(position: THREE.Vector3, color: number = 0xff5500, particleCount: number = 12): void {
    for (let i = 0; i < particleCount; i++) {
      const angle = Math.random() * Math.PI * 2
      const speed = 2 + Math.random() * 3
      const velocity = new THREE.Vector3(
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        (Math.random() - 0.5) * 2
      )
      
      const config: ParticleConfig = {
        position: new THREE.Vector3(
          position.x,
          position.y,
          position.z
        ),
        velocity: velocity,
        color: color,
        size: 0.1 + Math.random() * 0.2,
        lifetime: 0.5 + Math.random() * 1.0,
        fadeOut: true,
        gravity: new THREE.Vector3(0, -1, 0)
      }
      
      this.createParticle(config)
    }
  }

  public createThrustEffect(position: THREE.Vector3, rotation: number, particleCount: number = 3): void {
    for (let i = 0; i < particleCount; i++) {
      // Calculate backward direction (opposite to ship's facing)
      const backwardX = Math.sin(-rotation) * -1
      const backwardY = Math.cos(-rotation) * -1
      
      const config: ParticleConfig = {
        position: new THREE.Vector3(
          position.x + (Math.random() - 0.5) * 0.2,
          position.y + (Math.random() - 0.5) * 0.2,
          position.z
        ),
        velocity: new THREE.Vector3(
          backwardX * (1 + Math.random() * 2),
          backwardY * (1 + Math.random() * 2),
          (Math.random() - 0.5) * 0.5
        ),
        color: 0x00ffff,
        size: 0.05 + Math.random() * 0.1,
        lifetime: 0.2 + Math.random() * 0.3,
        fadeOut: true
      }
      
      this.createParticle(config)
    }
  }

  public createBulletTrail(position: THREE.Vector3, rotation: number, length: number = 0.5): void {
    // Create a line of particles trailing behind the bullet
    const particleCount = 2;
    for (let i = 0; i < particleCount; i++) {
      // Calculate backward direction for trail
      const backwardX = Math.sin(-rotation) * -length * (i / particleCount);
      const backwardY = Math.cos(-rotation) * -length * (i / particleCount);
      
      const config: ParticleConfig = {
        position: new THREE.Vector3(
          position.x + backwardX,
          position.y + backwardY,
          position.z
        ),
        velocity: new THREE.Vector3(0, 0, 0),
        color: 0xffff00,
        size: 0.02 + (particleCount - i) * 0.01,
        lifetime: 0.1 + (particleCount - i) * 0.05,
        fadeOut: true
      }
      
      this.createParticle(config)
    }
  }

  public update(deltaTime: number) {
    // Update all particles and remove dead ones
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const particle = this.particles[i]
      const isAlive = particle.update(deltaTime)
      
      if (!isAlive) {
        this.scene.remove(particle.mesh)
        particle.dispose()
        this.particles.splice(i, 1)
      }
    }
  }

  public clear() {
    for (const particle of this.particles) {
      this.scene.remove(particle.mesh)
      particle.dispose()
    }
    this.particles = []
  }

  public getParticleCount(): number {
    return this.particles.length
  }
}