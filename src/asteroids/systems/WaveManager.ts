import type { Asteroid } from '../entities/Asteroid'
import type { AlienCommandShip } from '../entities/AlienCommandShip'
import type { Bomb } from '../entities/Bomb'

/**
 * Manages wave progression: level completion detection, celebration effects.
 */
export class WaveManager {
  // Helper alien state (shared between wave management and entity spawning)
  helperAliensTriggered = false
  lastHelperAlienSpawnTime = 0
  readonly helperAlienSpawnDelay = 1.5
  targetHelperAliens = 1
  helperSwarmsSpawned = 0
  targetHelperSwarms = 2

  // References to Game.ts state and methods
  private getAsteroids!: () => Asteroid[]
  private getBoss!: () => AlienCommandShip | null
  private getBombs!: () => Bomb[]
  private getWave!: () => number
  private setWave!: (w: number) => void
  private addScore!: (n: number) => void
  private shipGetScoreMultiplier!: () => number
  private getProgressingToNextLevel!: () => boolean
  private setProgressingToNextLevel!: (v: boolean) => void
  private getGameOver!: () => boolean
  private getGameStarted!: () => boolean
  private activeTimeouts!: Set<number>

  // Callbacks for operations that need to stay in Game.ts
  private celebrateCallback!: () => void
  private createAsteroidsCallback!: () => void
  private playMusicWave!: (wave: number) => void

  /** Initialize all references from Game.ts. Called once after construction. */
  public init(
    getAsteroids: () => Asteroid[],
    getBoss: () => AlienCommandShip | null,
    getBombs: () => Bomb[],
    getWave: () => number,
    setWave: (w: number) => void,
    addScore: (n: number) => void,
    shipGetScoreMultiplier: () => number,
    getProgressingToNextLevel: () => boolean,
    setProgressingToNextLevel: (v: boolean) => void,
    getGameOver: () => boolean,
    getGameStarted: () => boolean,
    activeTimeouts: Set<number>,
    celebrateCallback: () => void,
    createAsteroidsCallback: () => void,
    playMusicWave: (wave: number) => void
  ): void {
    this.getAsteroids = getAsteroids
    this.getBoss = getBoss
    this.getBombs = getBombs
    this.getWave = getWave
    this.setWave = setWave
    this.addScore = addScore
    this.shipGetScoreMultiplier = shipGetScoreMultiplier
    this.getProgressingToNextLevel = getProgressingToNextLevel
    this.setProgressingToNextLevel = setProgressingToNextLevel
    this.getGameOver = getGameOver
    this.getGameStarted = getGameStarted
    this.activeTimeouts = activeTimeouts
    this.celebrateCallback = celebrateCallback
    this.createAsteroidsCallback = createAsteroidsCallback
    this.playMusicWave = playMusicWave
  }

  /** True if at least one asteroid is still alive. Zero-alloc, early-exits on the first live one. */
  private hasLiveAsteroids(): boolean {
    const asteroids = this.getAsteroids()
    for (let i = 0; i < asteroids.length; i++) {
      if (!asteroids[i].isDyingNow()) return true
    }
    return false
  }

  /** Check if all entities are cleared and trigger next wave. */
  public checkForLevelCompletion(): void {
    // Cheap gates first: these conditions already made the old code fall through to
    // exactly the same no-op, so testing them up front skips the per-frame asteroid
    // scan during the 1.5s transition, game over and the menu.
    if (this.getGameOver() || !this.getGameStarted() || this.getProgressingToNextLevel()) return

    const boss = this.getBoss()
    const bossAlive = boss !== null && !boss.isDead()
    const wave = this.getWave()
    const isBossWave = wave % 5 === 0 && wave >= 5

    // A boss killed by the laser is already nulled out by the main loop before this
    // check runs (laser damage lands earlier in the frame than bullet collisions,
    // and the loop nulls the boss the same frame it sees isDead()). Requiring a
    // non-null corpse here meant laser kills never advanced the level: a null boss
    // on a boss wave is by definition a dead boss — the spawner creates it
    // synchronously with the wave, so it is never null *before* the kill.
    const canProceed = isBossWave
      ? !bossAlive
      : (!this.hasLiveAsteroids() && this.getBombs().length === 0 && !bossAlive)

    // (Debug per-frame console.log removed here: it ran on most frames,
    // allocated a string per frame and stalled the renderer under CDP.)
    if (!canProceed) return

    this.setProgressingToNextLevel(true)

    const levelTimer = setTimeout(() => {
      this.activeTimeouts.delete(levelTimer as unknown as number)

      const stillActive = this.getAsteroids().filter(a => !a.isDyingNow())
      const bossStillAlive = this.getBoss() && !this.getBoss()!.isDead()
      const isBossWaveCheck = this.getWave() % 5 === 0 && this.getWave() >= 5
      const canProceedCheck = isBossWaveCheck
        ? (!bossStillAlive && this.getBombs().length === 0)
        : (stillActive.length === 0 && this.getBombs().length === 0)

      if (canProceedCheck) {
        this.setWave(this.getWave() + 1)
        this.addScore(200 * this.shipGetScoreMultiplier())
        this.celebrateCallback()
        this.playMusicWave(this.getWave())
        this.createAsteroidsCallback()
        this.setProgressingToNextLevel(false)
      } else {
        this.setProgressingToNextLevel(false)
      }
    }, 1500)

    this.activeTimeouts.add(levelTimer as unknown as number)
  }
}
