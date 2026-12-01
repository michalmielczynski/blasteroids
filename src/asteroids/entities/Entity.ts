import * as THREE from 'three'

export type EntityType = 'ship' | 'asteroid' | 'alien' | 'flock' | 'bullet' | 'torpedo' | 'homingMissile' | 'bomb' | 'blackhole' | 'powerUp' | 'buildup' | 'boss' | 'weaponArm' | 'diamond'

export abstract class Entity {
  protected mesh!: THREE.Mesh | THREE.Group
  protected position: THREE.Vector3
  protected velocity: THREE.Vector3
  protected rotation: number
  protected radius: number

  constructor() {
    this.position = new THREE.Vector3(0, 0, 0)
    this.velocity = new THREE.Vector3(0, 0, 0)
    this.rotation = 0
    this.radius = 1
  }

  public getMesh(): THREE.Mesh | THREE.Group {
    return this.mesh
  }

  public getPosition(): THREE.Vector3 {
    return this.position.clone()
  }

  /**
   * Zero-allocation variant of getPosition(): copies into the caller's vector.
   * Hot loops (spatial grid, collision) use this to avoid a per-call Vector3.
   */
  public getPositionOut(target: THREE.Vector3): THREE.Vector3 {
    target.copy(this.position)
    return target
  }

  public getVelocity(): THREE.Vector3 {
    return this.velocity.clone()
  }

  /**
   * Zero-allocation variant of getVelocity(): copies into the caller's vector.
   * Same contract as getPositionOut() — the caller owns the target and must not
   * assume the returned vector is stable across other entity calls.
   */
  public getVelocityOut(target: THREE.Vector3): THREE.Vector3 {
    target.copy(this.velocity)
    return target
  }

  public getRotation(): number {
    return this.rotation
  }

  public getRadius(): number {
    return this.radius
  }

  public setPosition(position: THREE.Vector3): void {
    this.position.copy(position)
    this.mesh.position.copy(position)
  }

  public setVelocity(velocity: THREE.Vector3): void {
    this.velocity.copy(velocity)
  }

  public setRotation(rotation: number): void {
    this.rotation = rotation
    this.mesh.rotation.z = rotation
  }

  public setRadius(radius: number): void {
    this.radius = radius
  }

  public abstract update(deltaTime: number, ...args: any[]): void

  public abstract getType(): EntityType
}