# Physics and Collision System Design

## Physics System

### Movement Model
- Newtonian physics with momentum
- Objects continue moving at constant velocity unless acted upon by a force
- No friction or air resistance (space environment)

### Ship Movement
- Rotation: Instant rotation for responsive controls
  - Rotate left/right at a constant angular velocity
- Thrust: Apply force in the direction the ship is facing
  - Acceleration applied only when thrust key is pressed
  - Velocity accumulates over time
- Maximum velocity: Cap to prevent excessive speed

### Asteroid Movement
- Constant velocity with no acceleration
- Random initial velocity and rotation
- Rotation on all three axes for visual interest

### Bullet Movement
- Constant high velocity in the direction fired
- No acceleration or deceleration
- Limited lifetime for automatic cleanup

### Screen Wrapping
- When an object moves beyond one edge of the screen, it reappears on the opposite edge
- Boundary detection for all entities
- Seamless transition to maintain game flow

### Position Updates
- Frame-rate independent movement using delta time
- Position = Position + Velocity × DeltaTime

## Collision System

### Collision Detection
- Bounding sphere collision detection for simplicity and performance
- Each entity has a radius property for collision detection
- Distance calculation between object centers
- Collision occurs when distance < (radius1 + radius2)

### Ship-Asteroid Collision
- Immediate game over or life loss
- Ship destruction effect
- Possible invulnerability period after respawn

### Bullet-Asteroid Collision
- Bullet is destroyed
- Asteroid is either:
  - Split into smaller asteroids (if large/medium)
  - Completely destroyed (if small)
- Explosion effect at collision point

### Collision Response
- Momentum transfer for realistic physics (optional)
- Scoring updates for successful hits
- Entity state changes (destruction, splitting)

### Optimization
- Spatial partitioning for large numbers of asteroids
- Broad-phase collision detection to reduce calculations
- Only check relevant object pairs

## Implementation Details

### Vector Math
- Use Three.js Vector3 for position, velocity, and force calculations
- Built-in methods for vector operations (add, subtract, multiply, normalize)

### Time Management
- Use requestAnimationFrame delta time for frame-rate independent updates
- Fixed time step for physics calculations if needed

### Performance Considerations
- Limit the number of active asteroids
- Efficient collision detection algorithms
- Object pooling for bullets to reduce garbage collection

## Visual Effects Integration

### Particle System
- Particles are not part of the physics simulation
- Visual effects that follow entity positions
- Independent update cycle from game physics
- Automatic cleanup when particle lifetime expires

### Screen Effects
- Camera shake is a visual-only effect
- Does not affect game physics or entity positions
- Intensity and duration are configurable
- Smooth interpolation back to normal view