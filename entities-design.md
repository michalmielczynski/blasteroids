# Game Entities Design

## Player Ship

### Visual Design
- Sleek, angular spaceship with a clear front (nose) for shooting
- Triangular or arrowhead shape for easy orientation
- Engine thrusters at the rear with glowing effect
- Simple color scheme (e.g., white/silver body with blue accents)

### Properties
- Position (Vector3): Current location in 3D space
- Rotation (number): Current rotation in radians
- Velocity (Vector3): Current movement vector
- Acceleration (number): Rate of speed increase when thrusting
- Rotation Speed (number): Rate of rotation when turning
- Health (number): Ship integrity (1 for alive, 0 for destroyed)
- Thrust Power (number): Force applied when thrusting
- Size (number): Scale factor for collision detection

### Methods
- thrust(): Apply forward force based on current rotation
- rotate(direction: number): Rotate ship (positive for right, negative for left)
- shoot(): Create a new bullet at ship's position with ship's rotation
- update(): Update position based on velocity
- render(): Update visual representation

## Asteroids

### Visual Design
- Multiple rock shapes (irregular polyhedrons) to avoid repetition
- Three size variants:
  - Large (scale: 1.0) - Base asteroid
  - Medium (scale: 0.5) - Created when large asteroid is hit
  - Small (scale: 0.25) - Created when medium asteroid is hit
- Dark gray/brown coloration with texture details
- Slow rotation to add visual interest

### Properties
- Position (Vector3): Current location in 3D space
- Rotation (Vector3): Current rotation on all axes
- Velocity (Vector3): Current movement vector
- Rotation Speed (Vector3): Rotation speed on each axis
- Size (string): "large", "medium", or "small"
- Scale (number): Visual scale factor
- Health (number): Integrity points (1 for all sizes)

### Methods
- split(): Create smaller asteroids when hit (large→2 medium, medium→2 small)
- update(): Update position and rotation
- render(): Update visual representation

## Bullets

### Visual Design
- Simple elongated capsule or cylinder shape
- Bright color (e.g., yellow or white) for visibility
- Glowing effect to make them stand out
- Small size relative to other objects

### Properties
- Position (Vector3): Current location in 3D space
- Velocity (Vector3): Current movement vector
- Speed (number): Base speed of the bullet
- Lifetime (number): Time until automatic destruction (in seconds)
- Age (number): Time since creation (in seconds)
- Size (number): Scale factor for collision detection

### Methods
- update(): Update position based on velocity, check lifetime
- render(): Update visual representation
- destroy(): Mark for removal from game

## Power-Ups

### Visual Design
- Distinct shapes for different power-up types:
  - Diamond shape for weapon upgrades
  - Hexagon for shield power-ups
  - Sphere for extra lives
  - Star shape for score bonuses
- Bright, glowing colors with emissive properties
- Animated rotation and bobbing motion
- Transparent or semi-transparent materials

### Properties
- Position (Vector3): Current location in 3D space
- Type (string): "weapon", "shield", "life", or "score"
- Rotation (Vector3): Current rotation on all axes
- Rotation Speed (number): Rate of rotation
- Size (number): Scale factor for collision detection

### Methods
- update(): Update rotation and bobbing animation
- collect(): Handle collection by player ship
- getType(): Return power-up type

## Visual Style Notes

All entities will use a modern, clean visual style with:
- Smooth shading and basic lighting
- Glowing effects for engine thrust and bullets
- Particle effects for explosions, engine trails, and bullet tracers
- Consistent color palette with good contrast against space background
- Emissive materials for power-ups
- Animated effects for visual interest