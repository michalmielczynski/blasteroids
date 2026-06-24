import * as THREE from 'three'
import { Entity, type EntityType } from './Entity'
import { ParticleSystem } from '../systems/ParticleSystem'

export class HomingMissile extends Entity {
  private speed: number = 12 // Slightly slower than bullets for tracking
  private age: number = 0
  private maxAge: number = 4.0 // Long lifetime to reach targets
  private turnSpeed: number = 3.5 // Radians per second
  private target: THREE.Vector3 | null = null
  private material!: THREE.MeshPhongMaterial
  private exhaustMaterial!: THREE.MeshBasicMaterial
  private exhaustLight!: THREE.PointLight
  private lastTrailTime: number = 0
  private trailInterval: number = 0.03 // More frequent trails than bullets
  private hasExploded: boolean = false
  private acceleration: number = 8 // Speed increases over time

  constructor() {
    super()
  }

  public activate(position: THREE.Vector3, rotation: number, target?: THREE.Vector3): void {
    this.position.copy(position)
    this.rotation = rotation
    this.age = 0
    this.speed = 12
    this.lastTrailTime = 0
    this.hasExploded = false

    // Set initial velocity based on rotation
    this.velocity.x = Math.sin(-rotation) * this.speed
    this.velocity.y = Math.cos(-rotation) * this.speed

    if (target) {
      this.target = target.clone()
    } else {
      this.target = null
    }

    if (!this.mesh) {
      this.createMesh()
    } else {
      // Force visibility on (deactivate() sets it to false, must restore)
      this.mesh.visible = true
      if (this.mesh instanceof THREE.Group) {
        this.mesh.position.copy(this.position)
        this.mesh.rotation.z = this.rotation
      }
    }
  }

  public deactivate(): void {
    if (this.mesh && this.mesh.visible !== undefined) {
      this.mesh.visible = false
    }
    this.age = Infinity
    this.target = null
  }

  private createMesh() {
    const group = new THREE.Group()

    // Main missile body - sleek metallic cylinder
    const bodyGeometry = new THREE.CylinderGeometry(0.08, 0.12, 0.4, 8)
    this.material = new THREE.MeshPhongMaterial({
      color: 0x333333,
      emissive: 0xff3300,
      emissiveIntensity: 0.5,
      shininess: 100,
      specular: 0xffffff
    })
    const body = new THREE.Mesh(bodyGeometry, this.material)
    body.rotation.z = Math.PI / 2 // Point along x-axis
    group.add(body)

    // Nose cone - bright red tip
    const noseGeometry = new THREE.ConeGeometry(0.08, 0.15, 8)
    const noseMaterial = new THREE.MeshBasicMaterial({
      color: 0xff0000,
      transparent: true,
      opacity: 0.9
    })
    const nose = new THREE.Mesh(noseGeometry, noseMaterial)
    nose.rotation.z = -Math.PI / 2
    nose.position.x = 0.275
    group.add(nose)

    // Exhaust flame - glowing orange/yellow
    const exhaustGeometry = new THREE.ConeGeometry(0.1, 0.25, 6)
    this.exhaustMaterial = new THREE.MeshBasicMaterial({
      color: 0xff6600,
      transparent: true,
      opacity: 0.8
    })
    const exhaust = new THREE.Mesh(exhaustGeometry, this.exhaustMaterial)
    exhaust.rotation.z = Math.PI / 2
    exhaust.position.x = -0.325
    group.add(exhaust)
    group.userData.exhaust = exhaust

    // Fins - small stabilizers
    const finGeometry = new THREE.BoxGeometry(0.05, 0.2, 0.02)
    const finMaterial = new THREE.MeshPhongMaterial({
      color: 0x666666,
      emissive: 0xff0000,
      emissiveIntensity: 0.3
    })

    // Top fin
    const fin1 = new THREE.Mesh(finGeometry, finMaterial)
    fin1.position.x = -0.1
    fin1.position.y = 0.1
    group.add(fin1)

    // Bottom fin
    const fin2 = new THREE.Mesh(finGeometry, finMaterial)
    fin2.position.x = -0.1
    fin2.position.y = -0.1
    group.add(fin2)

    // Exhaust light - dynamic glow
    this.exhaustLight = new THREE.PointLight(0xff6600, 2, 3)
    this.exhaustLight.position.x = -0.4
    group.add(this.exhaustLight)

    this.mesh = group
    this.mesh.position.copy(this.position)
    this.mesh.rotation.z = this.rotation
  }

  public setTarget(target: THREE.Vector3) {
    this.target = target.clone()
  }

  public update(deltaTime: number, ...args: any[]) {
    // Update age
    this.age += deltaTime

    // Accelerate over time (missiles get faster as they fly)
    this.speed += this.acceleration * deltaTime
    this.speed = Math.min(this.speed, 25) // Cap max speed

    // Homing behavior - track target if available
    if (this.target) {
      // Calculate direction to target
      const dx = this.target.x - this.position.x
      const dy = this.target.y - this.position.y
      const targetAngle = Math.atan2(-dx, dy)

      // Calculate angle difference
      let angleDiff = targetAngle - this.rotation

      // Normalize angle to -PI to PI
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2

      // Turn towards target (smooth turning)
      const maxTurn = this.turnSpeed * deltaTime
      if (Math.abs(angleDiff) < maxTurn) {
        this.rotation = targetAngle
      } else {
        this.rotation += Math.sign(angleDiff) * maxTurn
      }

      // Update velocity based on new rotation
      this.velocity.x = Math.sin(-this.rotation) * this.speed
      this.velocity.y = Math.cos(-this.rotation) * this.speed
    }

    // Update position
    this.position.x += this.velocity.x * deltaTime
    this.position.y += this.velocity.y * deltaTime

    // Update mesh position and rotation
    this.mesh.position.copy(this.position)
    this.mesh.rotation.z = this.rotation

    // Animate exhaust flame
    const exhaust = this.mesh.userData.exhaust
    if (exhaust) {
      const time = performance.now() / 1000
      const flicker = Math.sin(time * 30) * 0.2 + 0.8
      const scaleX = 0.8 + Math.sin(time * 25) * 0.3
      exhaust.scale.set(flicker, scaleX, flicker)
      this.exhaustMaterial.opacity = flicker * 0.8
    }

    // Pulsing exhaust light
    if (this.exhaustLight) {
      const time = performance.now() / 1000
      const pulse = Math.sin(time * 20) * 0.5 + 1.5
      this.exhaustLight.intensity = pulse
    }

    // Pulsing body glow (increases as missile accelerates)
    const speedRatio = Math.min(this.speed / 25, 1.0)
    this.material.emissiveIntensity = 0.3 + speedRatio * 0.7

    // Create smoke/fire trail
    if (args[0] instanceof ParticleSystem) {
      const particleSystem = args[0] as ParticleSystem
      this.lastTrailTime += deltaTime

      if (this.lastTrailTime > this.trailInterval) {
        // Calculate exhaust position (back of missile)
        const exhaustOffset = new THREE.Vector3(
          Math.sin(-this.rotation) * -0.4,
          Math.cos(-this.rotation) * -0.4,
          0
        )
        const exhaustPos = this.position.clone().add(exhaustOffset)

        // Create multiple trail particles for thick smoke trail
        for (let i = 0; i < 3; i++) {
          const offset = new THREE.Vector3(
            (Math.random() - 0.5) * 0.1,
            (Math.random() - 0.5) * 0.1,
            0
          )
          particleSystem.createParticle({
            position: exhaustPos.clone().add(offset),
            velocity: new THREE.Vector3(
              (Math.random() - 0.5) * 2,
              (Math.random() - 0.5) * 2,
              0
            ),
            color: i === 0 ? 0xff6600 : (i === 1 ? 0xff9900 : 0x666666),
            size: 0.08 + Math.random() * 0.08,
            lifetime: 0.4 + Math.random() * 0.3,
            fadeOut: true
          })
        }

        this.lastTrailTime = 0
      }
    }
  }

  public getAge(): number {
    return this.age
  }

  public getMaxAge(): number {
    return this.maxAge
  }

  public hasExpired(): boolean {
    return this.age >= this.maxAge
  }

  public explode() {
    this.hasExploded = true
  }

  public hasExplodedFlag(): boolean {
    return this.hasExploded
  }

  public getType(): EntityType {
    return 'homingMissile'
  }
}
