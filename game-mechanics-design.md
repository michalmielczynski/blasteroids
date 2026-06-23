# Game Mechanics Design

## Ship Movement Mechanics

### Rotation
- Left Arrow Key: Rotate ship counter-clockwise at constant rate
- Right Arrow Key: Rotate ship clockwise at constant rate
- Rotation is instant and not affected by velocity

### Thrust
- Up Arrow Key: Apply forward thrust in direction ship is facing
- Thrust applies acceleration to velocity vector
- Velocity accumulates over time while thrust is applied
- Maximum velocity cap to prevent excessive speed
- Visual engine glow effect when thrusting

### Momentum
- Ship continues moving in current direction when thrust is released
- No friction or drag in space environment
- Allows for realistic drifting and momentum-based movement

## Shooting Mechanics

### Firing
- Spacebar: Fire bullet from ship's nose in direction ship is facing
- Bullets inherit ship's velocity plus their own forward velocity
- Limited fire rate to prevent spamming (cooldown period)

### Bullet Behavior
- Travel in straight line at constant high velocity
- Automatically destroyed after set lifetime (e.g., 1.5 seconds)
- Limited number of bullets on screen at once (e.g., 4 bullets)
- Visual effect for bullet creation and destruction

## Asteroid Mechanics

### Generation
- Start with 4-6 large asteroids in random positions
- Asteroids placed away from ship's initial position
- Random initial velocity and rotation on all axes

### Movement
- Constant linear velocity with no acceleration
- Screen wrapping on all edges
- Rotation on all three axes for visual interest

### Splitting
- Large Asteroid (size 1.0):
  - When hit by bullet, splits into 2 medium asteroids (size 0.5)
  - Each new asteroid has random velocity vectors
- Medium Asteroid (size 0.5):
  - When hit by bullet, splits into 2 small asteroids (size 0.25)
- Small Asteroid (size 0.25):
  - When hit by bullet, is completely destroyed
  - No further splitting

### Spawning New Asteroids
- When all asteroids are destroyed:
  - Spawn new wave with one additional asteroid (up to a maximum)
  - Player gets brief invulnerability period
  - Score bonus for clearing wave

## Scoring System

### Points
- Large Asteroid: 20 points
- Medium Asteroid: 50 points
- Small Asteroid: 100 points
- Bonus: 200 points for clearing all asteroids in a wave

### Lives
- Player starts with 3 lives
- Lose life when ship collides with asteroid
- Game over when all lives are lost
- Extra life awarded every 10,000 points (optional)

## Game States

### Playing
- Normal gameplay with ship movement, shooting, and asteroid destruction
- Score updates in real-time
- Lives display

### Wave Clear
- Brief pause when all asteroids destroyed
- Bonus points awarded
- New wave spawns with additional asteroid
- Player invulnerability for short period

### Death
- Ship explosion animation when colliding with asteroid
- Lose one life
- Respawn after delay if lives remain
- Brief invulnerability period after respawn

### Game Over
- Display final score
- Option to restart game
- High score tracking

## Difficulty Progression

### Wave Increase
- Each wave adds one more large asteroid
- Maximum of 10 large asteroids
- New waves spawn further from player

### Speed Adjustments
- Asteroid velocity may slightly increase with each wave
- Bullet lifetime might decrease in later waves

## Power-Up System

### Spawning
- Power-ups spawn randomly when asteroids are destroyed (20% chance)
- Appear at the location where the asteroid was destroyed
- Drift slowly in a random direction

### Types
- **Weapon Upgrade**: Progressively improves weapon (single → rapid → spread)
- **Shield**: Provides one-time protection from asteroid collisions
- **Extra Life**: Adds one life to the player's remaining lives
- **Score Bonus**: Instantly adds points to the player's score

### Collection
- Player ship must collide with power-up to collect it
- Visual and audio feedback when collected
- Power-up disappears after collection

### Weapon Upgrades
- **Level 1**: Single shot with standard fire rate
- **Level 2**: Rapid fire with increased fire rate
- **Level 3**: Spread shot firing 3 bullets in a pattern
- Weapon level persists until player loses a life

### Shield Mechanics
- Visual ring appears around the ship when active
- Absorbs one asteroid collision without losing a life
- Shield is consumed after protecting from one hit
- New shield power-ups can be collected while shield is active