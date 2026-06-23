# Blasteroids

A modern 3D arcade space shooter built with TypeScript, Three.js, and Vite. Features classic asteroid-blasting gameplay with enhanced visual effects, procedural audio, and deep gameplay mechanics.

## Features

### Core Gameplay
- Intense asteroid-blasting action with a 3D twist
- Player controls a spaceship with automatic continuous firing
- Newtonian physics with momentum-based movement and angular velocity rotation
- Screen wrapping for all entities
- Wave-based progression with increasing difficulty

### Enemies & Hazards
- **Asteroids**: Destructible rocks that split into smaller pieces (3 sizes)
- **Alien Ships**: AI enemies with pathfinding and shooting abilities
- **Alien Flocks**: Galaga-style formation attacks with dive/circle/spiral patterns
- **Torpedoes**: Slow, durable projectiles (3 HP) with rotating rings fired by alien flocks
- **Homing Missiles**: Tracking projectiles that accelerate and seek targets
- **Black Holes**: Gravitational hazards that attract nearby asteroids

### Visual Enhancements
- **Particle Effects System**: Explosions, engine trails, bullet tracers, and smoke
- **Screen Shake**: Dynamic camera effects for impacts and explosions
- **Dynamic Lighting**: Flash lights with color-coded damage sources
- **Starfield Background**: Multi-layer parallax with twinkling stars
- **Enhanced Graphics**: Detailed 3D models with materials and shading

### Audio System
- **Procedural Sound Generation**: Web Audio API-based sound synthesis
- **Rich Sound Effects**: Welcome fanfare, shooting, explosions, thrust, shields, power-ups, respawn, and alien swarms
- **Background Music**: Arpeggiated melodies with dynamic generation
- **Spatial Audio**: Context-aware sound design

### Power-Up System
- **Weapon Upgrades**: Rapid fire, spread shot (3-way), long-range bullets
- **Shield Protection**: Multi-hit absorption (3 hits) with duration timer
- **Bombs**: Cascading explosive weapons that spawn child bombs
- **Rotating Weapons**: Spinning blades that orbit the ship
- **Extra Lives**: Additional lives for extended gameplay
- **Score Multiplier**: 2x score bonus with duration timer

### Buildup System (Permanent Upgrades)
- **Speed**: +5% acceleration and max velocity per level (max 10)
- **Range**: +10% bullet lifetime per level (max 10)
- **Firepower**: +8% bullet size, extra spread bullets every 3 levels (max 12)
- **Rear Fire**: Adds backward-firing guns (max 5)
- Dropped by aliens and alien flocks
- Lost on death for roguelike progression

### Special Abilities
- **Summon Power-Up**: Press E to spawn a random power-up (30s cooldown, reduced by range buildups)

### Game Mechanics
- **Scoring System**: Points for asteroid/alien destruction with score multiplier
- **Wave Progression**: Increasing asteroid count, alien spawns, and shorter power-up durations
- **Lives System**: Multiple lives with 5-second invincibility after respawn
- **Collision Detection**: Comprehensive bounding sphere collision system
- **HUD System**: Score, lives, wave info, active effects with timers, level announcements

## Controls
- **Arrow Keys**: Rotate and thrust the ship
  - **Up Arrow**: Thrust forward
  - **Down Arrow**: Brake
  - **Left/Right Arrow**: Rotate ship
- **E**: Summon power-up (ability with 30s cooldown)
- **P**: Pause the game
- **Automatic Firing**: Ship fires continuously (no button required)

### Debug Keys (for testing)
- **V**: Spawn test alien
- **M**: Launch homing missile barrage
- **B**: Spawn rear fire buildup
- **N**: Spawn black hole

## Technical Implementation

### Architecture
```
src/
  ├── main.ts          # Entry point and welcome screen
  ├── asteroids/
  │   ├── Game.ts      # Main game coordinator
  │   ├── entities/
  │   │   ├── Entity.ts         # Base entity class
  │   │   ├── Ship.ts           # Player ship with power-ups
  │   │   ├── Asteroid.ts       # Destructible asteroids
  │   │   ├── Bullet.ts         # Player projectiles
  │   │   ├── AlienShip.ts      # AI enemy ships
  │   │   ├── AlienFlock.ts     # Formation enemies
  │   │   ├── PowerUp.ts        # Temporary boosts
  │   │   ├── Buildup.ts        # Permanent upgrades
  │   │   ├── Bomb.ts           # Explosive weapon
  │   │   ├── RotatingWeapon.ts # Orbital blade system
  │   │   ├── HomingMissile.ts  # Tracking projectiles
  │   │   ├── Torpedo.ts        # Durable enemy projectile
  │   │   └── BlackHole.ts      # Gravitational hazard
  │   ├── systems/
  │   │   ├── Physics.ts        # Movement & screen wrapping
  │   │   ├── Collision.ts      # Collision detection
  │   │   ├── Input.ts          # Keyboard handling
  │   │   ├── ParticleSystem.ts # Visual effects
  │   │   ├── SoundManager.ts   # Procedural audio
  │   │   └── CameraController.ts # Screen shake
  │   └── ui/
  │       └── HUD.ts            # UI display & notifications
```

### Key Systems

#### Particle System
- Configurable particle properties (position, velocity, color, size, lifetime)
- Gravity and fade-out effects
- Specialized methods for different effect types
- Automatic cleanup of expired particles

#### Sound Manager
- Oscillator-based sound synthesis
- Envelope shaping for realistic sound effects
- Sound layering and timing controls
- Background music looping

#### Entity System
- Base Entity class with position, rotation, and velocity
- Bounding sphere collision detection
- Frame-rate independent movement using delta time
- Screen wrapping for all entities

## Development

### Prerequisites
- Node.js
- npm or yarn

### Setup
```bash
cd my-vite-app
npm install
```

### Running the Game
```bash
npm run dev
```

### Building for Production
```bash
npm run build
```

## Version History

### Version 1.0
- Blasteroids: Enhanced space shooter with Visual Effects, Audio, and Power-ups
- Implemented particle system for explosions, engine trails, and bullet tracers
- Added procedural audio system with sound effects and background music
- Created power-up system with weapon upgrades, shields, extra lives, and score bonuses
- Fixed shooting mechanism to properly respond to space key presses
- Made shooting sound more subtle

## Design Documentation
- [Game Plan](asteroids-plan.md)
- [Entities Design](entities-design.md)
- [Game Mechanics Design](game-mechanics-design.md)
- [Physics and Collision Design](physics-collision-design.md)
- [UI/UX Design](ui-ux-design.md)

## License
This project is licensed under the MIT License.