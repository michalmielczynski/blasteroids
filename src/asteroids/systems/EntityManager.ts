import * as THREE from "three";
import { Game } from "../Game";
import { Asteroid, type AsteroidSize } from "../entities/Asteroid";
import { Bullet } from "../entities/Bullet";
import { Torpedo, type TorpedoType } from "../entities/Torpedo";
import { AlienShip } from "../entities/AlienShip";
import { AlienFlock, type FlockPattern, type SwarmType } from "../entities/AlienFlock";
import { AlienCommandShip } from "../entities/AlienCommandShip";
import { PowerUp, type PowerUpType } from "../entities/PowerUp";
import { Bomb } from "../entities/Bomb";
import { Buildup, type BuildupType } from "../entities/Buildup";
import { HomingMissile } from "../entities/HomingMissile";
import { BlackHole } from "../entities/BlackHole";

// Interface for Game properties/methods that EntityManager needs access to
interface GameRef {
  scene: THREE.Scene;
  score: number;
  lives: number;
  wave: number;
  ship: import('../entities/Ship').Ship | null;
  soundManager: import('./SoundManager').SoundManager;
  particleSystem: import('./ParticleSystem').ParticleSystem;
  visualEffects: import('./VisualEffects').VisualEffects;
  cameraController: import('./CameraController').CameraController;
  hud: import('../ui/HUD').HUD;
  i18n: { getTranslations(): any };
  bulletPool: import('./ObjectPool').ObjectPool<Bullet>;
  torpedoPool: import('./ObjectPool').ObjectPool<Torpedo>;
  bombPool: import('./ObjectPool').ObjectPool<Bomb>;
  homingMissilePool: import('./ObjectPool').ObjectPool<HomingMissile>;
  blackHolePool: import('./ObjectPool').ObjectPool<BlackHole>;
  getScreenBounds(): { width: number; height: number; top: number; bottom: number; left: number; right: number };
}

export class EntityManager {
  private game!: GameRef;

  // Entity arrays (owned by manager)
  asteroids: Asteroid[] = [];
  bullets: Bullet[] = [];
  alienBullets: Bullet[] = [];
  torpedos: Torpedo[] = [];
  aliens: AlienShip[] = [];
  alienFlocks: AlienFlock[] = [];
  boss: AlienCommandShip | null = null;
  powerUps: PowerUp[] = [];
  bombs: Bomb[] = [];
  buildups: Buildup[] = [];
  homingMissiles: HomingMissile[] = [];
  blackholes: BlackHole[] = [];

  // Spawn state
  private alienFlockSpawnCooldown: number = 0;

  init(game: Game) {
    this.game = game as unknown as GameRef;
  }

  reset() {
    this.asteroids.length = 0;
    this.bullets.length = 0;
    this.alienBullets.length = 0;
    this.torpedos.length = 0;
    this.aliens.length = 0;
    this.alienFlocks.length = 0;
    if (this.boss) {
      this.game.scene.remove(this.boss.getMesh());
      this.game.scene.remove(this.boss.getShieldMesh());
      this.boss = null;
    }
    this.powerUps.length = 0;
    this.bombs.length = 0;
    this.buildups.length = 0;
    this.homingMissiles.length = 0;
    this.blackholes.length = 0;

    // Release pooled objects back to their pools
    for (const bullet of this.bullets) {
      this.game.bulletPool.release(bullet);
    }
    this.bullets.length = 0;

    for (const torpedo of this.torpedos) {
      this.game.torpedoPool.release(torpedo);
    }
    this.torpedos.length = 0;

    for (const bomb of this.bombs) {
      this.game.bombPool.release(bomb);
    }
    this.bombs.length = 0;

    for (const missile of this.homingMissiles) {
      this.game.homingMissilePool.release(missile);
    }
    this.homingMissiles.length = 0;

    for (const blackHole of this.blackholes) {
      this.game.blackHolePool.release(blackHole);
    }
    this.blackholes.length = 0;

    // Release alien bullets back to bullet pool
    for (const bullet of this.alienBullets) {
      this.game.bulletPool.release(bullet);
    }
    this.alienBullets.length = 0;

    this.alienFlockSpawnCooldown = 0;
  }

  getAvailablePowerUpTypes(): PowerUpType[] {
    const powerUpTypes: PowerUpType[] = [
      'rapid', 'spread', 'longRange',
      'shield', 'shield',
      'life',
    ];

    if (this.game.wave >= 2) {
      powerUpTypes.push('scoreMultiplier');
    }
    if (this.game.wave >= 3) {
      powerUpTypes.push('rotatingWeapon');
    }
    if (this.game.wave >= 4) {
      powerUpTypes.push('bomb');
    }
    if (this.game.wave >= 5) {
      powerUpTypes.push('homingMissiles');
    }
    if (this.game.wave >= 6) {
      powerUpTypes.push('blackhole');
    }

    if (this.game.lives === 1) {
      powerUpTypes.push('life', 'life', 'life');
    } else if (this.game.lives === 2) {
      powerUpTypes.push('life');
    }

    return powerUpTypes;
  }

  spawnPowerUp(spawnPosition?: THREE.Vector3): void {
    const baseChance = 0.08;
    const waveBonus = Math.min(this.game.wave * 0.025, 0.42);
    const spawnChance = Math.min(baseChance + waveBonus, 0.50);

    if (Math.random() < spawnChance) {
      if (this.powerUps.length >= 5) return;

      let position: THREE.Vector3;
      if (spawnPosition) {
        position = spawnPosition.clone();
      } else {
        const bounds = this.game.getScreenBounds();
        const spawnMargin = 2.0;
        do {
          position = new THREE.Vector3(
            (Math.random() - 0.5) * (bounds.width - spawnMargin * 2),
            (Math.random() - 0.5) * (bounds.height - spawnMargin * 2),
            0
          );
        } while (this.game.ship && position.distanceTo(this.game.ship.getPosition()) < 8);
      }

      const powerUpTypes = this.getAvailablePowerUpTypes();
      const randomType = powerUpTypes[Math.floor(Math.random() * powerUpTypes.length)];
      const powerUp = new PowerUp(randomType, position);
      this.powerUps.push(powerUp);
      this.game.scene.add(powerUp.getMesh());

      const ring = powerUp.getRing();
      if (ring) {
        this.game.scene.add(ring);
      }

      this.game.soundManager.playPowerUpAppear(randomType);
    }
  }

  summonPowerupNearShip(): void {
    if (!this.game.ship) return;
    const shipPosition = this.game.ship.getPosition();
    const angle = Math.random() * Math.PI * 2;
    const distance = 5 + Math.random() * 3;

    const position = new THREE.Vector3(
      shipPosition.x + Math.cos(angle) * distance,
      shipPosition.y + Math.sin(angle) * distance,
      0
    );

    const powerUpTypes = this.getAvailablePowerUpTypes();
    const randomType = powerUpTypes[Math.floor(Math.random() * powerUpTypes.length)];
    const powerUp = new PowerUp(randomType, position);
    this.powerUps.push(powerUp);
    this.game.scene.add(powerUp.getMesh());

    const ring = powerUp.getRing();
    if (ring) {
      this.game.scene.add(ring);
    }

    this.game.particleSystem.createExplosion(position, 0xffff00, 25);
    this.game.visualEffects.createFlashLight(position, 0xffff00, 100, 0.3);
    this.game.soundManager.playPowerUp();
    this.game.cameraController.addShake('impact', 0.2);

    const cooldown = this.game.ship.getSummonCooldown();
    const t = this.game.i18n.getTranslations();
    this.game.hud.showPowerUpNotification(
      `✨ ${t.notifications.powerupSummoned} (${cooldown}${t.time.seconds} ${t.cooldown.cd})`,
      '#ffff00', 1.5
    );
  }

  spawnAsteroid(size: AsteroidSize, position: THREE.Vector3): void {
    const asteroid = new Asteroid(size, position, this.game.wave, false);
    this.asteroids.push(asteroid);
    this.game.scene.add(asteroid.getMesh());
  }

  spawnAlien(position: THREE.Vector3, difficultyLevel: number = 1): void {
    const alien = new AlienShip(position, difficultyLevel);
    alien.setBulletPool(this.game.bulletPool);
    this.aliens.push(alien);
    this.game.scene.add(alien.getMesh());
  }

  spawnBoss(): void {
    if (this.boss) {
      this.game.scene.remove(this.boss.getMesh());
      this.game.scene.remove(this.boss.getShieldMesh());
      this.boss = null;
    }

    const bounds = this.game.getScreenBounds();
    const shipPosition = this.game.ship?.getPosition() ?? new THREE.Vector3(0, 0, 0);
    const safeDistance = 20;
    let position: THREE.Vector3;
    let attempts = 0;

    do {
      const side = Math.floor(Math.random() * 4);
      switch (side) {
        case 0: // Top
          position = new THREE.Vector3((Math.random() - 0.5) * bounds.width * 0.6, bounds.top - 5, 0);
          break;
        case 1: // Bottom
          position = new THREE.Vector3((Math.random() - 0.5) * bounds.width * 0.6, bounds.bottom + 5, 0);
          break;
        case 2: // Left
          position = new THREE.Vector3(bounds.left + 5, (Math.random() - 0.5) * bounds.height * 0.6, 0);
          break;
        default: // Right
          position = new THREE.Vector3(bounds.right - 5, (Math.random() - 0.5) * bounds.height * 0.6, 0);
          break;
      }
      attempts++;
    } while (position.distanceTo(shipPosition) < safeDistance && attempts < 10);

    this.boss = new AlienCommandShip(position, this.game.wave, (spawnPos: THREE.Vector3) => {
      this.spawnAlienFlockAtPosition(spawnPos);
    });
    this.boss.setBulletPool(this.game.bulletPool);
    this.game.scene.add(this.boss.getMesh());
    this.game.scene.add(this.boss.getShieldMesh());

    const t = this.game.i18n.getTranslations();
    this.game.hud.showPowerUpNotification('⚠️ BOSS INCOMING!', '#ff0000', 3.0);
    this.game.soundManager.playSwarmSound();
  }

  spawnAlienFlockAtPosition(position: THREE.Vector3): void {
    const bounds = this.game.getScreenBounds();
    const currentSwarmId = (this as any).nextSwarmId !== undefined ? ((this as any).nextSwarmId++) : 0;

    const swarmEffectiveWave = 1 + Math.floor((this.game.wave - 1) / 2);

    let swarmType: SwarmType = 'elite';
    if (swarmEffectiveWave <= 3) {
      swarmType = Math.random() < 0.5 ? 'assault' : 'fighter';
    } else if (swarmEffectiveWave <= 6) {
      swarmType = Math.random() < 0.6 ? 'assault' : 'elite';
    }

    const patterns: FlockPattern[] = ['spiral-tight', 'dive-aggressive', 'pincer', 'kamikaze'];
    const pattern = patterns[Math.floor(Math.random() * patterns.length)];

    const minSize = 6;
    const maxSize = 10;
    const formationSize = minSize + Math.floor(Math.random() * (maxSize - minSize + 1));

    for (let i = 0; i < formationSize; i++) {
      const offset = this.calculateFormationOffset(i, formationSize, 'spiral', 0);
      const individualSpawnPos = new THREE.Vector3(position.x + offset.x, position.y + offset.y, 0);

      const flock = new AlienFlock(pattern, swarmType, individualSpawnPos, formationSize, this.game.wave, i, currentSwarmId);
      flock.setBulletPool(this.game.bulletPool);
      flock.setTorpedoPool(this.game.torpedoPool);
      this.alienFlocks.push(flock);
      this.game.scene.add(flock.getMesh());
    }
  }

  spawnAliens(): void {
    if (this.game.wave % 2 === 0 && this.game.wave >= 4) {
      const alienCount = Math.floor(this.game.wave / 2);
      const bounds = this.game.getScreenBounds();

      for (let i = 0; i < alienCount; i++) {
        let position: THREE.Vector3;
        const side = Math.floor(Math.random() * 4);
        switch (side) {
          case 0: // Top
            position = new THREE.Vector3((Math.random() - 0.5) * bounds.width, bounds.top - 2, 0);
            break;
          case 1: // Bottom
            position = new THREE.Vector3((Math.random() - 0.5) * bounds.width, bounds.bottom + 2, 0);
            break;
          case 2: // Left
            position = new THREE.Vector3(bounds.left + 2, (Math.random() - 0.5) * bounds.height, 0);
            break;
          default: // Right
            position = new THREE.Vector3(bounds.right - 2, (Math.random() - 0.5) * bounds.height, 0);
            break;
        }

        const alien = new AlienShip(position, this.game.wave);
        alien.setBulletPool(this.game.bulletPool);
        this.aliens.push(alien);
        this.game.scene.add(alien.getMesh());
      }
    }
  }

  spawnTestAlien(): void {
    const bounds = this.game.getScreenBounds();
    const side = Math.floor(Math.random() * 4);
    let position: THREE.Vector3;

    switch (side) {
      case 0: // Top
        position = new THREE.Vector3((Math.random() - 0.5) * bounds.width * 0.8, bounds.top - 2, 0);
        break;
      case 1: // Bottom
        position = new THREE.Vector3((Math.random() - 0.5) * bounds.width * 0.8, bounds.bottom + 2, 0);
        break;
      case 2: // Left
        position = new THREE.Vector3(bounds.left + 2, (Math.random() - 0.5) * bounds.height * 0.8, 0);
        break;
      default: // Right
        position = new THREE.Vector3(bounds.right - 2, (Math.random() - 0.5) * bounds.height * 0.8, 0);
        break;
    }

    const alien = new AlienShip(position, this.game.wave);
    alien.setBulletPool(this.game.bulletPool);
    this.aliens.push(alien);
    this.game.scene.add(alien.getMesh());

    this.game.hud.showPowerUpNotification('👽 Test Alien Spawned!', '#ff3366', 1);
  }

  spawnHelperAlien(): void {
    const bounds = this.game.getScreenBounds();
    const side = Math.floor(Math.random() * 4);
    let position: THREE.Vector3;
    const inset = 5.0;

    switch (side) {
      case 0: // Top
        position = new THREE.Vector3((Math.random() - 0.5) * bounds.width * 0.6, bounds.top - inset, 0);
        break;
      case 1: // Bottom
        position = new THREE.Vector3((Math.random() - 0.5) * bounds.width * 0.6, bounds.bottom + inset, 0);
        break;
      case 2: // Left
        position = new THREE.Vector3(bounds.left + inset, (Math.random() - 0.5) * bounds.height * 0.6, 0);
        break;
      default: // Right
        position = new THREE.Vector3(bounds.right - inset, (Math.random() - 0.5) * bounds.height * 0.6, 0);
        break;
    }

    const alien = new AlienShip(position, 1);
    alien.setBulletPool(this.game.bulletPool);
    this.aliens.push(alien);
    this.game.scene.add(alien.getMesh());

    console.log('=== HELPER ALIEN SPAWNED ===');
    console.log('Position:', position);
    console.log('Aliens count:', this.aliens.length);
    console.log('Mesh visible:', alien.getMesh().visible);
    console.log('Mesh position:', alien.getMesh().position);

    this.game.hud.showPowerUpNotification('👽 TEST: Helper Alien Spawned!', '#00ffff', 1.5);
    this.game.soundManager.playAlienBuzz();
  }

  spawnAutoHelperAlien(): void {
    if (!this.game.ship) return;
    const shipPos = this.game.ship.getPosition();
    const bounds = this.game.getScreenBounds();

    let position: THREE.Vector3;
    const side = Math.floor(Math.random() * 4);
    const farDistance = 10;
    switch (side) {
      case 0: // Top
        position = new THREE.Vector3((Math.random() - 0.5) * bounds.width * 0.8, bounds.top + farDistance, 0);
        break;
      case 1: // Bottom
        position = new THREE.Vector3((Math.random() - 0.5) * bounds.width * 0.8, bounds.bottom - farDistance, 0);
        break;
      case 2: // Left
        position = new THREE.Vector3(bounds.left - farDistance, (Math.random() - 0.5) * bounds.height * 0.8, 0);
        break;
      default: // Right
        position = new THREE.Vector3(bounds.right + farDistance, (Math.random() - 0.5) * bounds.height * 0.8, 0);
        break;
    }

    const alien = new AlienShip(position, this.game.wave);
    alien.setBulletPool(this.game.bulletPool);
    this.aliens.push(alien);
    this.game.scene.add(alien.getMesh());
  }

  checkForHelperAlienSpawn(): void {
    const currentTime = performance.now() / 1000;
    const smallAsteroids = this.asteroids.filter(asteroid => {
      const size = asteroid.getSize();
      return size === 'small' || size === 'tiny';
    });
    const smallCount = smallAsteroids.length;
    const totalCount = this.asteroids.length;

    const shouldSpawnAliens = totalCount < 7 && smallCount < 5 && smallCount > 0;

    // These fields are on Game, accessed via cast
    const gameAny = this.game as any;
    if (!gameAny.helperAliensTriggered && shouldSpawnAliens) {
      gameAny.helperAliensTriggered = true;
      gameAny.lastHelperAlienSpawnTime = currentTime;
    }

    if (gameAny.helperAliensTriggered) {
      const needMoreAliens = this.aliens.length < gameAny.targetHelperAliens;
      const enoughTimePassed = currentTime - gameAny.lastHelperAlienSpawnTime >= gameAny.helperAlienSpawnDelay;

      if (needMoreAliens && enoughTimePassed) {
        this.spawnAutoHelperAlien();
        gameAny.lastHelperAlienSpawnTime = currentTime;
      }
    }
  }

  spawnHelperSwarm(): void {
    const bounds = this.game.getScreenBounds();
    let currentSwarmId: number = 0;
    const gameAny = this.game as any;
    if (gameAny.nextSwarmId !== undefined) {
      currentSwarmId = gameAny.nextSwarmId++;
    }

    const swarmEffectiveWave = 1 + Math.floor((this.game.wave - 1) / 2);

    let swarmType: 'scout' | 'fighter' | 'assault' | 'elite';
    let patterns: FlockPattern[];

    if (swarmEffectiveWave <= 1) {
      swarmType = 'scout';
      patterns = ['wave', 'circle-strafe', 'spiral-wide'];
    } else if (swarmEffectiveWave <= 3) {
      swarmType = Math.random() < 0.7 ? 'fighter' : 'scout';
      patterns = ['wave', 'circle-strafe', 'spiral-tight', 'spiral'];
    } else if (swarmEffectiveWave <= 6) {
      swarmType = Math.random() < 0.6 ? 'assault' : 'fighter';
      patterns = ['spiral-tight', 'spiral-wide', 'circle-strafe', 'pincer', 'dive-aggressive'];
    } else if (swarmEffectiveWave <= 9) {
      const roll = Math.random();
      if (roll < 0.5) swarmType = 'elite';
      else if (roll < 0.8) swarmType = 'assault';
      else swarmType = 'fighter';
      patterns = ['spiral-tight', 'spiral-wide', 'circle-strafe', 'pincer', 'wave'];
    } else {
      const roll = Math.random();
      if (roll < 0.6) swarmType = 'elite';
      else if (roll < 0.9) swarmType = 'assault';
      else swarmType = 'fighter';
      patterns = ['spiral-tight', 'spiral-wide', 'circle-strafe', 'pincer', 'wave', 'kamikaze'];
    }

    const pattern = patterns[Math.floor(Math.random() * patterns.length)];

    let minSize: number, maxSize: number;
    if (swarmType === 'scout') { minSize = 4; maxSize = 6; }
    else if (swarmType === 'fighter') { minSize = 5; maxSize = 8; }
    else if (swarmType === 'assault') { minSize = 6; maxSize = 10; }
    else { minSize = 8; maxSize = 12; }

    const waveBonus = Math.floor(swarmEffectiveWave * 0.3);
    const formationSize = Math.min(Math.max(minSize + waveBonus, minSize), maxSize);

    const shipPos = this.game.ship?.getPosition() ?? new THREE.Vector3(0, 0, 0);
    const minDistanceFromShip = 25;
    let spawnX: number, spawnY: number;
    let side: number;
    let attempts = 0;
    let distanceFromShip = 0;

    do {
      side = Math.floor(Math.random() * 4);
      const farDistance = 10;
      switch (side) {
        case 0: // Top
          spawnX = (Math.random() - 0.5) * bounds.width * 0.8;
          spawnY = bounds.top + farDistance;
          break;
        case 1: // Bottom
          spawnX = (Math.random() - 0.5) * bounds.width * 0.8;
          spawnY = bounds.bottom - farDistance;
          break;
        case 2: // Left
          spawnX = bounds.left - farDistance;
          spawnY = (Math.random() - 0.5) * bounds.height * 0.8;
          break;
        case 3: // Right
        default:
          spawnX = bounds.right + farDistance;
          spawnY = (Math.random() - 0.5) * bounds.height * 0.8;
          break;
      }

      const dx = spawnX - shipPos.x;
      const dy = spawnY - shipPos.y;
      distanceFromShip = Math.sqrt(dx * dx + dy * dy);
      attempts++;
    } while (distanceFromShip < minDistanceFromShip && attempts < 10);

    const formations = ['spiral', 'arc', 'circle', 'v-formation', 'line', 'wave', 'lissajous', 'double-helix', 'diamond'];
    const formation = formations[Math.floor(Math.random() * formations.length)];

    for (let i = 0; i < formationSize; i++) {
      const offset = this.calculateFormationOffset(i, formationSize, formation, side);
      const individualSpawnPos = new THREE.Vector3(spawnX + offset.x, spawnY + offset.y, 0);

      const flock = new AlienFlock(pattern, swarmType, individualSpawnPos, formationSize, this.game.wave, i, currentSwarmId);
      flock.setBulletPool(this.game.bulletPool);
      flock.setTorpedoPool(this.game.torpedoPool);
      this.alienFlocks.push(flock);
      this.game.scene.add(flock.getMesh());
    }

    this.game.soundManager.playSwarmSound();

    const t = this.game.i18n.getTranslations();
    const swarmTypeName = (t.swarmTypes as Record<string, string>)[swarmType];
    const notificationText = `🛸 ${swarmTypeName} (${formationSize})`;

    const swarmColors: Record<SwarmType, string> = {
      scout: '#00ffff', fighter: '#00ff00', assault: '#ff6600', elite: '#ff00ff', interceptor: '#ffff00'
    };

    this.game.hud.showPowerUpNotification(notificationText, swarmColors[swarmType], 1.5, 'small');
  }

  spawnBlackHole(): void {
    const shipPos = this.game.ship?.getPosition() ?? new THREE.Vector3(0, 0, 0);
    const bounds = this.game.getScreenBounds();

    let bestDistance = 0;
    let bestPosition = new THREE.Vector3();

    for (let i = 0; i < 20; i++) {
      const testPos = new THREE.Vector3(
        (Math.random() - 0.5) * bounds.width * 0.8,
        (Math.random() - 0.5) * bounds.height * 0.8,
        0
      );
      const distance = testPos.distanceTo(shipPos);
      if (distance > bestDistance) {
        bestDistance = distance;
        bestPosition.copy(testPos);
      }
    }

    const blackhole = this.game.blackHolePool.acquire(bestPosition);
    this.blackholes.push(blackhole);
    this.game.scene.add(blackhole.getMesh());

    this.game.soundManager.playBlackHole();
  }

  launchCascadingBomb(): void {
    if (!this.game.ship) return;
    const shipPos = this.game.ship.getPosition();
    const numBombs = 4;

    for (let i = 0; i < numBombs; i++) {
      const angle = (i / numBombs) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
      const speed = 18 + Math.random() * 5;
      const velocity = new THREE.Vector3(Math.cos(angle) * speed, Math.sin(angle) * speed, 0);

      const bomb = this.game.bombPool.acquire(shipPos.clone(), velocity, 0);
      this.bombs.push(bomb);
      this.game.scene.add(bomb.getMesh());
    }
  }

  spawnRandomTestSwarm(): void {
    const allPatterns: FlockPattern[] = ['spiral', 'spiral-tight', 'spiral-wide', 'wave', 'dive-aggressive', 'pincer', 'circle-strafe', 'kamikaze'];

    const randomType: SwarmType = 'interceptor';
    const randomPattern = allPatterns[Math.floor(Math.random() * allPatterns.length)];
    const randomSize = Math.floor(Math.random() * 7) + 5;

    let currentSwarmId: number = 0;
    const gameAny = this.game as any;
    if (gameAny.nextSwarmId !== undefined) {
      currentSwarmId = gameAny.nextSwarmId++;
    }

    const shipPos = this.game.ship?.getPosition() ?? new THREE.Vector3(0, 0, 0);
    const bounds = this.game.getScreenBounds();

    const side = Math.floor(Math.random() * 4);
    const farDistance = 12;
    let spawnX: number, spawnY: number;

    switch (side) {
      case 0: // Top
        spawnX = (Math.random() - 0.5) * bounds.width * 0.8;
        spawnY = bounds.top + farDistance;
        break;
      case 1: // Bottom
        spawnX = (Math.random() - 0.5) * bounds.width * 0.8;
        spawnY = bounds.bottom - farDistance;
        break;
      case 2: // Left
        spawnX = bounds.left - farDistance;
        spawnY = (Math.random() - 0.5) * bounds.height * 0.8;
        break;
      case 3: // Right
      default:
        spawnX = bounds.right + farDistance;
        spawnY = (Math.random() - 0.5) * bounds.height * 0.8;
        break;
    }

    const formations = ['spiral', 'arc', 'circle', 'v-formation', 'line', 'wave', 'lissajous', 'double-helix', 'diamond'];
    const formation = formations[Math.floor(Math.random() * formations.length)];

    for (let i = 0; i < randomSize; i++) {
      const offset = this.calculateFormationOffset(i, randomSize, formation, side);
      const individualSpawnPos = new THREE.Vector3(spawnX + offset.x, spawnY + offset.y, 0);

      const flock = new AlienFlock(randomPattern, randomType, individualSpawnPos, randomSize, this.game.wave, i, currentSwarmId);
      flock.setBulletPool(this.game.bulletPool);
      flock.setTorpedoPool(this.game.torpedoPool);
      this.alienFlocks.push(flock);
      this.game.scene.add(flock.getMesh());
    }

    this.game.soundManager.playSwarmSound();
  }

  launchHomingMissileBarrage(): void {
    if (!this.game.ship) return;
    const shipPos = this.game.ship.getPosition();

    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const offset = new THREE.Vector3(Math.cos(angle) * 20, Math.sin(angle) * 20, 0);
      const spawnPos = new THREE.Vector3(shipPos.x + offset.x, shipPos.y + offset.y, 0);

      // Find nearest asteroid as target
      let nearestTarget: THREE.Vector3 | undefined;
      let minDist = Infinity;
      for (const asteroid of this.asteroids) {
        const dist = spawnPos.distanceTo(asteroid.getPosition());
        if (dist < minDist) {
          minDist = dist;
          nearestTarget = asteroid.getPosition();
        }
      }

      const missile = this.game.homingMissilePool.acquire(spawnPos, 0, nearestTarget);
      this.homingMissiles.push(missile);
      this.game.scene.add(missile.getMesh());
    }

    this.game.visualEffects.createFlashLight(shipPos.clone(), 0x00ffff, 100, 0.3);
  }

  explodeBomb(bomb: Bomb): void {
    const bombPos = bomb.getPosition();

    // Create explosion effect
    this.game.particleSystem.createExplosion(bombPos, 50, 0xff6600);
    this.game.soundManager.playExplosion();

    // Camera shake
    this.game.cameraController.addShake('explosion', 2.0);

    // Flash light effect
    this.game.visualEffects.createFlashLight(bombPos.clone(), 1.5, 0xff4400);

    // Check for collisions with asteroids
    const blastRadius = 150;
    for (let i = this.asteroids.length - 1; i >= 0; i--) {
      const asteroid = this.asteroids[i];
      if (!asteroid) continue;
      const distance = bombPos.distanceTo(asteroid.getPosition());
      if (distance < blastRadius) {
        this.splitAsteroid(asteroid);
      }
    }

    // Check for collisions with aliens
    for (let i = this.aliens.length - 1; i >= 0; i--) {
      const alien = this.aliens[i];
      if (!alien) continue;
      const distance = bombPos.distanceTo(alien.getPosition());
      if (distance < blastRadius) {
        // Remove alien
        this.game.scene.remove(alien.getMesh());
        this.aliens.splice(i, 1);

        // Add score
        this.game.score += 50;
      }
    }

    // Remove the bomb and return to pool
    this.game.scene.remove(bomb.getMesh());
    this.bombs.splice(this.bombs.indexOf(bomb), 1);
    this.game.bombPool.release(bomb);
  }

  calculateFormationOffset(index: number, total: number, formation: string, side: number): THREE.Vector3 {
    const radius = formation === 'v-formation' ? 25 : 40;
    let angle: number;

    switch (formation) {
      case 'spiral':
        angle = (index / total) * Math.PI * 4 - Math.PI / 2;
        break;
      case 'arc':
        angle = (index / (total - 1 || 1)) * Math.PI - Math.PI / 2;
        break;
      case 'circle':
        angle = (index / total) * Math.PI * 2;
        break;
      case 'v-formation':
        angle = index === 0 ? -Math.PI / 2 : ((index % 2 === 0 ? -1 : 1) * Math.ceil(index / 2) / (total / 2)) * Math.PI / 3 - Math.PI / 2;
        break;
      case 'line':
        angle = side === 0 || side === 1 ? 0 : Math.PI / 2;
        break;
      case 'wave':
        angle = (index / total) * Math.PI * 2;
        break;
      default:
        angle = (index / total) * Math.PI * 2 - Math.PI / 2;
    }

    return new THREE.Vector3(
      Math.cos(angle) * radius,
      Math.sin(angle) * radius,
      0
    );
  }

  clearLevel(): void {
    // Remove all asteroids
    for (let i = this.asteroids.length - 1; i >= 0; i--) {
      this.game.scene.remove(this.asteroids[i].getMesh());
    }
    this.asteroids = [];

    // Remove all aliens
    for (let i = this.aliens.length - 1; i >= 0; i--) {
      this.game.scene.remove(this.aliens[i].getMesh());
    }
    this.aliens = [];

    // Remove all alien flocks
    for (let i = this.alienFlocks.length - 1; i >= 0; i--) {
      this.game.scene.remove(this.alienFlocks[i].getMesh());
    }
    this.alienFlocks = [];

    // Remove all bullets
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      this.game.bulletPool.release(this.bullets[i]);
    }
    this.bullets = [];

    // Remove all alien bullets
    for (let i = this.alienBullets.length - 1; i >= 0; i--) {
      this.game.bulletPool.release(this.alienBullets[i]);
    }
    this.alienBullets = [];

    // Remove boss if present
    if (this.boss) {
      this.game.scene.remove(this.boss.getMesh());
      this.game.scene.remove(this.boss.getShieldMesh());
      this.boss = null;
    }

    // Remove power-ups
    for (let i = this.powerUps.length - 1; i >= 0; i--) {
      this.game.scene.remove(this.powerUps[i].getMesh());
      const ring = this.powerUps[i].getRing();
      if (ring) {
        this.game.scene.remove(ring);
      }
    }
    this.powerUps = [];

    // Remove buildups
    for (let i = this.buildups.length - 1; i >= 0; i--) {
      this.game.scene.remove(this.buildups[i].getMesh());
    }
    this.buildups = [];
  }

  splitAsteroid(asteroid: Asteroid): void {
    const position = asteroid.getPosition();
    const size = asteroid.getSize();
    let nextSize: AsteroidSize | null = null;
    let splitCount = 2;

    switch (size) {
      case 'xlarge':
        nextSize = 'large';
        splitCount = 3;
        break;
      case 'large':
        nextSize = 'medium';
        splitCount = 2;
        break;
      case 'medium':
        nextSize = 'small';
        splitCount = 2;
        break;
      case 'small':
        nextSize = 'tiny';
        splitCount = 2;
        break;
      case 'tiny':
        nextSize = null;
        break;
    }

    if (nextSize) {
      for (let i = 0; i < splitCount; i++) {
        const spreadAngle = Math.random() * Math.PI * 2;
        const spreadDistance = 1.0 + Math.random() * 1.5;
        const childPosition = new THREE.Vector3(
          position.x + Math.cos(spreadAngle) * spreadDistance,
          position.y + Math.sin(spreadAngle) * spreadDistance,
          0
        );

        const newAsteroid = new Asteroid(nextSize!, childPosition, this.game.wave, false);
        newAsteroid.triggerSplitAnimation();

        this.asteroids.push(newAsteroid);
        this.game.scene.add(newAsteroid.getMesh());
      }
    }
  }

  mergeAsteroid(asteroid: Asteroid, asteroidIndex: number, blackholePos: THREE.Vector3): void {
    const size = asteroid.getSize();
    let nextSize: AsteroidSize | null = null;

    switch (size) {
      case 'tiny':
        nextSize = 'small';
        break;
      case 'small':
        nextSize = 'medium';
        break;
      case 'medium':
        nextSize = 'large';
        break;
      case 'large':
        nextSize = 'xlarge';
        break;
      case 'xlarge':
        nextSize = null;
        break;
    }

    this.game.scene.remove(asteroid.getMesh());
    this.asteroids.splice(asteroidIndex, 1);

    this.game.particleSystem.createExplosion(asteroid.getPosition(), 0x8800ff, 15);

    if (nextSize) {
      const mergedAsteroid = new Asteroid(nextSize, blackholePos.clone(), this.game.wave, false);
      const outwardDirection = new THREE.Vector3()
        .subVectors(asteroid.getPosition(), blackholePos)
        .normalize()
        .multiplyScalar(2.0);

      const mergedVelocity = mergedAsteroid.getVelocity().add(outwardDirection);
      mergedAsteroid.setVelocity(mergedVelocity);

      this.asteroids.push(mergedAsteroid);
      this.game.scene.add(mergedAsteroid.getMesh());
    }
  }

  spawnBuildup(position: THREE.Vector3, swarmId?: number): void {
    if (!this.game.ship) return;

    const availableTypes = (this.game.ship as any).getAvailableBuildupTypes?.() ?? [];

    if (availableTypes.length === 0) {
      if (swarmId !== undefined) {
        let swarmsWithDrops: Set<number>;
        const gameAny = this.game as any;
        if (!gameAny.swarmsWithDrops) {
          gameAny.swarmsWithDrops = new Set();
        }
        swarmsWithDrops = (this.game as any).swarmsWithDrops;

        if (swarmsWithDrops.has(swarmId)) return;

        if (Math.random() < 0.5) {
          this.spawnPowerUp(position);
          swarmsWithDrops.add(swarmId);
        }
      } else {
        this.spawnPowerUp(position);
      }
      return;
    }

    if (swarmId === undefined && Math.random() > 0.5) {
      return;
    }

    const randomType = availableTypes[Math.floor(Math.random() * availableTypes.length)];
    const buildup = new Buildup(position.clone(), randomType as BuildupType);
    this.buildups.push(buildup);
    this.game.scene.add(buildup.getMesh());
  }
}
