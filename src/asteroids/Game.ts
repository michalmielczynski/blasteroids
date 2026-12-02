import * as THREE from 'three'
import { Ship } from './entities/Ship'
import { Asteroid, type AsteroidSize } from './entities/Asteroid'
import { Bullet } from './entities/Bullet'
import { Torpedo } from './entities/Torpedo'
import { Bomb } from './entities/Bomb'
import { HomingMissile } from './entities/HomingMissile'
import { BlackHole } from './entities/BlackHole'
import { AlienShip } from './entities/AlienShip'
import { AlienFlock, type FlockPattern, type SwarmType } from './entities/AlienFlock'
import { AlienCommandShip } from './entities/AlienCommandShip'
import { Physics } from './systems/Physics'
import { Collision } from './systems/Collision'
import { Input, isTextEntryActive } from './systems/Input'
import { HUD } from './ui/HUD'
import { PauseMenu } from './ui/PauseMenu'
import { TouchInputManager } from './ui/TouchInput'
import { ParticleSystem } from './systems/ParticleSystem'
import { HitStop } from './systems/HitStop'
import { PostProcessing } from './systems/PostProcessing'
import { SoundManager } from './systems/SoundManager'
import { PowerUp } from './entities/PowerUp'
import type { PowerUpType } from './entities/PowerUp'
import { CameraController } from './systems/CameraController'
import { RotatingWeaponArm } from './entities/RotatingWeapon'
import { Buildup } from './entities/Buildup'
import { Diamond } from './entities/Diamond'
import type { LocalizationManager } from '../systems/LocalizationManager'
import { LightPool } from './utils/LightPool'
import { SpatialGrid } from './systems/SpatialGrid'
import { FORCE_FIELD_RADIUS_SQ, pushAcceleration } from './systems/ForceField'
import { HighScoreManager } from './systems/HighScoreManager'
import { VisualEffects } from './systems/VisualEffects'
import { WaveManager } from './systems/WaveManager'
import { ObjectPool } from './systems/ObjectPool'
import { warmupShaders } from './systems/ShaderWarmup'
import { maybeStartBenchmark } from './bench'
import type { BenchmarkRunner } from './bench/Benchmark'
import type { BenchStateCounts, BenchPowerupKind } from './bench/types'
import type { ShipInput } from './systems/Input'

// Wave-burst volley tuning: a wall of three PARALLEL tracers (never converging)
// at 80% of a fast tracer's speed, spaced wide enough that a ship can fly
// through the gaps.
const WAVE_BURST_SPEED = 20.8
const WAVE_BURST_SPACING = 2.4

export class Game {
  private i18n: LocalizationManager
  // Fixed playfield dimensions (gameplay area is always this size)
  private readonly PLAYFIELD_WIDTH = 80
  private readonly PLAYFIELD_HEIGHT = 60

  private scene: THREE.Scene
  private camera: THREE.OrthographicCamera
  private renderer: THREE.WebGLRenderer
   private ship: Ship
   private asteroids: Asteroid[] = []
   private bullets: Bullet[] = []
   private alienBullets: Bullet[] = []
   private torpedos: Torpedo[] = []
   private aliens: AlienShip[] = []
   private alienFlocks: AlienFlock[] = []
   private boss: AlienCommandShip | null = null
   private powerUps: PowerUp[] = []
  private diamonds: Diamond[] = []
  private firstDiamondSpawned = false
  private diamondPendingForWave = false
  // The one rock this wave hides its diamond in, plus the spawn slot it is
  // assigned to and how many slots have been filled so far.
  private diamondCarrier: Asteroid | null = null
  private diamondCarrierSlot = -1
  private asteroidSlotsSpawned = 0
  private testWaveFireKind: 'assault' | 'elite' = 'assault'
  // Per-swarm-ID wave-fire bookkeeping: one entry per active wave-fire swarm,
  // members reused across frames to avoid per-frame allocation.
  // One entry per live wave-fire swarm: it gets exactly ONE volley, fired the
  // moment the formation is on screen. `fired` latches so it cannot repeat.
  private waveFireGroups = new Map<number, { fired: boolean; members: AlienFlock[] }>()
  private readonly waveBurstOrigin: THREE.Vector3 = new THREE.Vector3()
   private bombs: Bomb[] = []
   private buildups: Buildup[] = []
   private homingMissiles: HomingMissile[] = []
   private blackholes: BlackHole[] = []
   private bulletPool!: ObjectPool<Bullet>
   private torpedoPool!: ObjectPool<Torpedo>
   private bombPool!: ObjectPool<Bomb>
   private homingMissilePool!: ObjectPool<HomingMissile>
   private blackHolePool!: ObjectPool<BlackHole>
   private lastFlockSpawnTime: number = 0
   private physics: Physics
  private collision: Collision
  private input: Input
  private touchInput = new TouchInputManager()
  private hud: HUD
  private pauseMenu = new PauseMenu()
  private score: number = 0
  private lives: number = 3
  private wave: number = 1
  private gameOver: boolean = false
  private pendingGameOver: boolean = false // defer showGameOver until name entry done
  private paused: boolean = false
  private gameStarted: boolean = false
  private lastTime: number = 0
  private progressingToNextLevel: boolean = false // Prevent multiple level transitions

  // Late-game alien spawning (when only small rocks remain)
  private helperAliensTriggered: boolean = false
  private lastHelperAlienSpawnTime: number = 0
  private helperAlienSpawnDelay: number = 1.5 // Spawn one every 1.5 seconds
  private targetHelperAliens: number = 1 // Spawn 1 alien
  private helperSwarmsSpawned: number = 0 // Track how many swarms spawned
  private targetHelperSwarms: number = 2 // Spawn 2 extra swarms
  private particleSystem!: ParticleSystem
  private soundManager!: SoundManager
  private cameraController!: CameraController
  private visualEffects!: VisualEffects
  private postFX!: PostProcessing
  private waveManager!: WaveManager
  private lightPool: LightPool
  private spatialGrid: SpatialGrid
  // Second grid holding ONLY non-projectile entities (asteroids, aliens,
  // flocks, boss). Projectiles query this instead of the full grid: with the
  // full weapon stack the field can hold thousands of bullets, and querying
  // the full grid makes each projectile iterate over every other projectile
  // (O(n²) type checks per frame). Targets are ~100 or fewer.
  private targetGrid: SpatialGrid

  // Hard cap on live bullets. Full weapon stack (rapid 12.5ms + spread 17 +
  // range buildups → 3s lifetime) can otherwise sustain 3–9k live bullets,
  // which stalls the main thread (see bench: bullet-hell cascade). The oldest
  // bullets (closest to expiry) are dropped first. Gameplay impact at this
  // density is nil (the screen is already a solid curtain of fire).
  private readonly MAX_LIVE_BULLETS = 1200
  private readonly MAX_LIVE_ALIEN_BULLETS = 600

  // Persistent entity→index maps for checkCollisions. Rebuilt every frame but
  // the Map instances are reused (.clear() only) instead of allocating four
  // new Maps (and their internal tables) per frame.
  private readonly asteroidMap = new Map<Asteroid, number>()
  private readonly alienMap = new Map<AlienShip, number>()
  private readonly flockMap = new Map<AlienFlock, number>()
  private readonly torpedoMap = new Map<Torpedo, number>()
  // Persistent pair-key set for asteroid-asteroid collision dedup.
  // Numeric keys (minIdx * 4096 + maxIdx) avoid a string template literal per pair.
  private readonly checkedPairKeys = new Set<number>()

  private highScoreManager = new HighScoreManager()

  // Swarm tracking for power-up drops when all buildups are maxed
  private nextSwarmId: number = 0 // Unique ID counter for swarms
  private swarmsWithDrops: Set<number> = new Set() // Track which swarms have dropped items

  // Viewport dimensions (what the camera actually shows)
  private viewportWidth: number = 0
  private viewportHeight: number = 0

  // Performance: cached arrays/objects to avoid allocations in update loop
  // Pre-allocated to avoid allocations during gameplay (grows as needed, never shrinks)
  private cachedAsteroidPositions: THREE.Vector3[] = []
  // Reused per-frame alien-separation snapshot (one vector per alien, never
  // re-allocated per entity per frame).
  private cachedAlienPositions: THREE.Vector3[] = []
  // Interceptor asteroid-avoidance scratch. applyAsteroidAvoidance() iterates
  // every entry of the array it is given, so stale entries must not be passed:
  // the pool holds the Vector3s (never shrinks) and the view holds references
  // to the first N of them, rebuilt per flock without allocating vectors.
  private flockAvoidancePool: THREE.Vector3[] = []
  private readonly flockAvoidanceView: THREE.Vector3[] = []
  // Per-frame scratch vectors for getPositionOut()/getVelocityOut(). Each one is
  // written and consumed inside a single loop iteration (or a single call), so
  // one shared instance per role is safe and saves a clone per entity per frame.
  private readonly cachedShipPosition: THREE.Vector3 = new THREE.Vector3()
  private readonly cachedFollowPosition: THREE.Vector3 = new THREE.Vector3()
  private readonly cachedFollowVelocity: THREE.Vector3 = new THREE.Vector3()
  private readonly cachedEntityPosition: THREE.Vector3 = new THREE.Vector3()
  private readonly cachedEntityVelocity: THREE.Vector3 = new THREE.Vector3()
  private readonly cachedBlackHolePos: THREE.Vector3 = new THREE.Vector3()
  // Ship force field scratch (see ForceField.ts): reused every frame, never stored.
  private readonly cachedFieldAsteroidPos: THREE.Vector3 = new THREE.Vector3()
  private readonly cachedFieldAsteroidVel: THREE.Vector3 = new THREE.Vector3()
  // Split scratch (splitAsteroid): reused per split, never stored on an entity.
  private readonly cachedSplitParentVel: THREE.Vector3 = new THREE.Vector3()
  private readonly cachedSplitChildVel: THREE.Vector3 = new THREE.Vector3()
  private cachedBounds = {
    width: 0,
    height: 0,
    left: 0,
    right: 0,
    top: 0,
    bottom: 0
  }

  // Laser beam: built once, reused. Geometry/material shared, never disposed
  // per shot.
  private laserBeamMesh: THREE.Mesh | null = null
  private laserCooldownUntil = 0

  // Memory leak prevention: track all setTimeout IDs for cleanup
  private activeTimeouts: Set<number> = new Set()
  private isDestroyed: boolean = false

  // Event listener references for cleanup
  private welcomeScreenClickHandler?: () => void
  private welcomeScreenKeyHandler?: (event: KeyboardEvent) => void
  private windowResizeHandler?: () => void
  private welcomeHofTimerId?: number
  private welcomeHofHideTimerId?: number

  // Cached vectors for black hole calculations (reused to avoid allocations)
  private cachedBlackHoleDirection: THREE.Vector3 = new THREE.Vector3()

  // Benchmark mode (see src/asteroids/bench) — null when not running a bench
  private benchRunner: BenchmarkRunner | null = null
  private benchInput: ShipInput | null = null
  private benchSkipRender = false
  private benchNoHud = false

  // Shader warm-up state (see systems/ShaderWarmup.ts)
  private shaderWarmupTimer: number | null = null
  private shaderWarmupMs = 0
  // ?debug=1: publish renderer counters to window.__perf once per second
  private debugPerfEnabled = false
  private lastPerfPublish = 0

  // Spin-locator: per-frame section trail, mirrored to localStorage (disk)
  // so a driver can read it even while the main thread is stuck.
  private markTrailArr: { n: string, t: number }[] = []
  private lastMarkWrite = 0
  // The DNS beacon was a one-off debugging aid (it throws ERR_CONNECTION_REFUSED
  // into the console every 500 ms during bench runs). Opt in with ?bench-beacon=1.
  private benchBeaconEnabled = new URLSearchParams(window.location.search).get('bench-beacon') === '1'
  private recordMarkRaw(name: string): void {
    this.recordMark(name, performance.now())
  }
  private recordMark(name: string, t: number): void {
    if (!this.benchRunner) return
    const w = window as unknown as { __DSH_MARK__?: (n: string) => void }
    if (!w.__DSH_MARK__) w.__DSH_MARK__ = (n: string) => this.recordMarkRaw(n)
    const a = this.markTrailArr
    a.push({ n: name, t: Math.round(t) })
    if (a.length > 24) a.shift()
    if (this.benchBeaconEnabled && t - this.lastMarkWrite > 500) {
      this.lastMarkWrite = t
      try {
        // Beacon travels through Chrome's network service, so it keeps
        // arriving even while the renderer main thread is stuck.
        navigator.sendBeacon(
          'http://127.0.0.1:4179/t',
          JSON.stringify({ m: a.slice(-10).map((x) => x.n + ':' + x.t).join(','), pn: Math.round(t), wall: Date.now() })
        )
      } catch { /* ignore */ }
    }
  }
  private benchLoopStopped = false
  private prevFrameNow = 0

  /** Slow-motion window opened by the hits that should land (see systems/HitStop). */
  private hitStop = new HitStop()

  /** Reusable lensing input: one slot per possible black hole, never reallocated. */
  private readonly lensHoles = Array.from({ length: 4 }, () => ({ x: 0, y: 0, radius: 0 }))

  /**
   * Fills the reusable lens list with the active black holes (radius 0 marks a
   * slot unused, which is what switches the pass off), so a frame without holes
   * allocates nothing.
   */
  private collectLensingHoles(): { x: number; y: number; radius: number }[] {
    const count = Math.min(this.blackholes.length, this.lensHoles.length)
    for (let i = 0; i < this.lensHoles.length; i++) {
      const slot = this.lensHoles[i]!
      if (i >= count) {
        slot.radius = 0
        continue
      }
      const p = this.blackholes[i]!.getPosition()
      slot.x = p.x
      slot.y = p.y
      slot.radius = 1.6 // visual event horizon (core sphere is 1.2, rings reach 3.0)
    }
    return this.lensHoles
  }
  private cachedBlackHolePullForce: THREE.Vector3 = new THREE.Vector3()

  // Cached HUD power-up snapshot. ship.getActivePowerUps() allocates a Map plus
  // one object per active effect; the HUD rebuilds its DOM at most every 100 ms,
  // so refreshing this snapshot at 10 Hz is visually identical and 6x cheaper.
  // The HUD is still fed every frame so its own dirty check keeps its cadence.
  private cachedActiveEffects = new Map<string, { remaining: number, data?: any }>()
  private activeEffectsRefreshTimer = 0.1 // >= interval → refresh on the first frame

  // Performance profiler — toggle with F2 key, prints stats every 5 seconds
  private profilingEnabled: boolean = false
  private profileTimer: number = 0
  private profileStats = {
    shipUpdate: 0,
    entityUpdates: 0,
    collisionDetection: 0,
    spatialGridRebuild: 0,
    asteroidUpdates: 0,
    alienUpdates: 0,
    flockUpdates: 0,
    bulletUpdates: 0,
    totalUpdate: 0,
    renderTime: 0,
    frameCount: 0,
    asteroids: 0,
    aliens: 0,
    flocks: 0,
    bullets: 0,
    alienBullets: 0,
    torpedos: 0,
  }

  constructor(container: HTMLElement, i18n: LocalizationManager) {
    this.i18n = i18n

    // ?debug=1: the same hook main.ts uses to expose __game; we additionally
    // publish cheap renderer counters as window.__perf.
    this.debugPerfEnabled = new URLSearchParams(window.location.search).get('debug') === '1'

    // Create scene
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x000011)

    // Initialize light pool for flash effects
    this.lightPool = new LightPool(this.scene)

    // Initialize spatial grid for efficient collision detection
    // Grid cell size of 5 units provides good balance
    // Pass wrap dimensions so entities near edges find wrapped neighbors
    this.spatialGrid = new SpatialGrid(this.PLAYFIELD_WIDTH, this.PLAYFIELD_HEIGHT, 5, this.PLAYFIELD_WIDTH, this.PLAYFIELD_HEIGHT)
    this.targetGrid = new SpatialGrid(this.PLAYFIELD_WIDTH, this.PLAYFIELD_HEIGHT, 5, this.PLAYFIELD_WIDTH, this.PLAYFIELD_HEIGHT)

    // Initialize sound manager
    this.soundManager = new SoundManager()

    // Welcome screen click handler (store reference for cleanup)
    const welcomeScreen = document.getElementById('welcome-screen')
    if (welcomeScreen) {
      this.welcomeScreenClickHandler = () => {
        if (document.activeElement instanceof HTMLInputElement) return
        this.startGame()
      }
      welcomeScreen.addEventListener('click', this.welcomeScreenClickHandler)
      this.welcomeScreenKeyHandler = (event: KeyboardEvent) => {
        const ws = document.getElementById('welcome-screen')
        if (!ws || ws.classList.contains('hidden')) return
        if (document.activeElement instanceof HTMLInputElement) return
        if (event.code === 'Space' || event.code === 'Enter') {
          event.preventDefault()
          this.startGame()
        }
      }
      window.addEventListener('keydown', this.welcomeScreenKeyHandler)
    }

    // Welcome-screen pilot-name field: editable at any time. Bench mode skips
    // the auto-focus entirely (auto-start must not stall on a dialog).
    const welcomePilot = document.getElementById('welcome-pilot') as HTMLInputElement | null
    if (welcomePilot) {
      welcomePilot.value = this.highScoreManager.getPilotName() || ''
      const commitPilotName = () => {
        const name = welcomePilot.value.trim().toUpperCase()
        if (name) this.highScoreManager.setPilotName(name)
        welcomePilot.value = this.highScoreManager.getPilotName() || ''
      }
      welcomePilot.addEventListener('change', commitPilotName)
      welcomePilot.addEventListener('blur', commitPilotName)
      welcomePilot.addEventListener('keydown', (e) => {
        e.stopPropagation()
        if (e.key === 'Enter') {
          commitPilotName()
          welcomePilot.blur()
          this.startGame()
        }
      })
      welcomePilot.addEventListener('click', (e) => e.stopPropagation())
      const isBench = (() => { const p = new URLSearchParams(window.location.search).get('bench'); return !!p && p !== 'off' })()
      if (!isBench && !this.highScoreManager.getPilotName()) {
        welcomePilot.focus()
      }
    }

    // Create camera (orthographic for top-down view)
    const aspect = container.clientWidth / container.clientHeight
    const frustumSize = 20
    this.camera = new THREE.OrthographicCamera(
      -frustumSize * aspect,
      frustumSize * aspect,
      frustumSize,
      -frustumSize,
      0.1,
      1000
    )
    this.camera.position.z = 10

    // Initialize cached bounds
    this.updateCachedBounds()

    // Create renderer with advanced settings for better visuals.
    // ?bench-quality=low (used by the automated benchmark under software GL)
    // disables MSAA and forces pixelRatio 1 so frames leave the main thread
    // often enough for the driver to collect metrics.
    const benchQuality = new URLSearchParams(window.location.search).get('bench-quality')
    const benchLowQuality = benchQuality === 'low'
    // bench-quality=off: skip GL rendering entirely (pure-JS benchmark mode)
    this.benchSkipRender = benchQuality === 'off'
    // ?nohud=1 (bisect only): skip per-frame HUD DOM writes
    this.benchNoHud = new URLSearchParams(window.location.search).get('nohud') === '1'
    this.renderer = new THREE.WebGLRenderer({
      antialias: !benchLowQuality,
      alpha: false,
      powerPreference: 'high-performance',
      // ?debug=1: keep the backbuffer so a screenshot harness can read the canvas
      // with toDataURL(). Headless Chromium's page.screenshot() under SwiftShader
      // hands back a frame from an unknown point in the past — it lagged the game
      // by up to a second, which made every timed visual check lie.
      preserveDrawingBuffer: this.debugPerfEnabled,
    })
    this.renderer.setSize(container.clientWidth, container.clientHeight)
    // Cap pixel ratio for better performance on high-DPI displays
    this.renderer.setPixelRatio(benchLowQuality ? 1 : Math.min(window.devicePixelRatio, 2))
    // Shadows disabled — causes aliasing and slowdowns with orthographic camera (top-down game)
    // this.renderer.shadowMap.enabled = true
    // this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    // Better color output
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.2
    container.appendChild(this.renderer.domElement)

    // Post-processing chain (bloom + CRT grade). ?bench-quality=low keeps the
    // old direct-render path so the software-GL benchmark measures the scene,
    // not the composer.
    this.postFX = new PostProcessing(
      this.renderer,
      this.scene,
      this.camera,
      container.clientWidth,
      container.clientHeight,
    )
    if (benchLowQuality) {
      this.postFX.setQuality('off', container.clientWidth, container.clientHeight)
    }

    // Enhanced lighting for PBR materials
    // Ambient light provides base illumination
    const ambientLight = new THREE.AmbientLight(0x404060, 0.4)
    this.scene.add(ambientLight)

    // Main directional light from above (key light)
    const directionalLight = new THREE.DirectionalLight(0xffffee, 1.2)
    directionalLight.position.set(5, 5, 10)
    // Shadows disabled — causes aliasing and slowdowns with orthographic camera (top-down game)
    // directionalLight.castShadow = true
    this.scene.add(directionalLight)

    // Fill light from the side for better depth
    const fillLight = new THREE.DirectionalLight(0x8080ff, 0.3)
    fillLight.position.set(-5, -3, 8)
    this.scene.add(fillLight)

    // Rim light from behind for edge definition
    const rimLight = new THREE.DirectionalLight(0xff8844, 0.4)
    rimLight.position.set(0, -5, -5)
    this.scene.add(rimLight)

    // Initialize systems
    this.physics = new Physics()
    this.collision = new Collision()
    this.input = new Input()
    this.touchInput.enable(this.input)
    this.hud = new HUD(container, this.i18n)

    // Set up high score name prompt callback
    this.highScoreManager.setOnNamePrompt((_score: number) => {
      const overlay = document.getElementById('highscore-name-overlay') as HTMLElement | null
      if (!overlay) {
        // No prompt to answer - write the score under the default name rather
        // than leaving it staged forever.
        this.highScoreManager.commitPendingScore()
        return
      }
      overlay.style.display = 'flex'
      const input = overlay.querySelector('#highscore-name-input') as HTMLInputElement | null
      if (input) {
        // Pre-fill with last saved pilot name, or default
        input.value = this.highScoreManager.getPilotName() || this.highScoreManager.getDefaultName()
        input.focus()
      }
    })

    // Set up high score name save/cancel handlers
    const hsOverlay = document.getElementById('highscore-name-overlay')
    if (hsOverlay) {
      const saveBtn = hsOverlay.querySelector('#highscore-save-btn') as HTMLElement | null
      const cancelBtn = hsOverlay.querySelector('#highscore-cancel-btn') as HTMLElement | null
      const input = hsOverlay.querySelector('#highscore-name-input') as HTMLInputElement | null

      if (saveBtn) {
        saveBtn.addEventListener('click', () => {
          const name = input?.value.trim() || 'PILOT'
          this.highScoreManager.setLatestName(name)
          this.highScoreManager.setPilotName(name)
          this.hud.updateHighScoreDisplay(this.highScoreManager.getTopScores())
          this.hud.saveHighScoreName(this.score, name)
          // Show game over screen after name entry
          if (this.pendingGameOver) {
            this.pendingGameOver = false
            this.hud.showGameOver(this.score, true, this.highScoreManager.getTopScores())
          }
        })
      }

      if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
          // Declining to sign the score still records it, under the default
          // name - the run was good enough to make the table.
          this.highScoreManager.commitPendingScore()
          const overlay = document.getElementById('highscore-name-overlay') as HTMLElement | null
          if (overlay) {
            overlay.style.display = 'none'
          }
          this.hud.updateHighScoreDisplay(this.highScoreManager.getTopScores())
          // Show game over screen after cancelling name entry
          if (this.pendingGameOver) {
            this.pendingGameOver = false
            this.hud.showGameOver(this.score, true, this.highScoreManager.getTopScores())
          }
        })
      }

      if (input) {
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            saveBtn?.click()
          } else if (e.key === 'Escape') {
            cancelBtn?.click()
          }
        })
      }
    }

    // Initialize high score display
    this.hud.updateHighScoreDisplay(this.highScoreManager.getTopScores())

    // Update pilot name on welcome screen
    this.updateWelcomePilotName()

    // Start periodic Hall of Fame on welcome screen (every 7s, show for 3s)
    this.startWelcomeHallOfFame()

    // Set up pause menu callbacks
    this.pauseMenu.setCallbacks(
      () => this.togglePause(),
      () => this.restartGame(),
      () => {
        this.pauseMenu.hide()
        const welcomeScreen = document.getElementById('welcome-screen')
        if (welcomeScreen) {
          welcomeScreen.classList.remove('hidden')
        }
        this.score = 0
        this.lives = 3
        this.wave = 1
        this.gameOver = false
        this.paused = false
        this.gameStarted = false
        this.soundManager.stopBackgroundMusic()
        this.startWelcomeHallOfFame()
        this.updateWelcomePilotName()
      }
    )

    this.particleSystem = new ParticleSystem(this.scene, this.camera)
    this.cameraController = new CameraController(this.camera)
    this.cameraController.setPlayfieldBounds(this.PLAYFIELD_WIDTH, this.PLAYFIELD_HEIGHT)

    // Update cached bounds now that cameraController exists
    // This enables camera following from the start if viewport is smaller than playfield
    this.updateCachedBounds()

    // Create player ship
    this.ship = new Ship()
    this.scene.add(this.ship.getMesh())

    // Add all buildup glow layers to scene for soft glow effect
    const glowLayers = this.ship.getBuildupGlowLayers()
    glowLayers.forEach(layer => {
      this.scene.add(layer)
    })

    // Add ship's dynamic point light to scene (illuminates nearby objects)
    const shipLight = this.ship.getShipLight()
    if (shipLight) {
      this.scene.add(shipLight)
    }

    // Initialize visual effects (starfield, flashes, dynamic lighting)
    this.visualEffects = new VisualEffects(
      this.scene, this.lightPool, this.ship, this.particleSystem,
      this.soundManager, this.cameraController, this.hud, this.i18n,
      this.PLAYFIELD_WIDTH, this.PLAYFIELD_HEIGHT
    )

    // Initialize wave manager
    this.waveManager = new WaveManager()
    this.waveManager.init(
      () => this.asteroids,
      () => this.boss,
      () => this.bombs,
      () => this.wave,
      (w: number) => { this.wave = w },
      (n: number) => { this.score += n },
      () => this.ship.getScoreMultiplier(),
      () => this.progressingToNextLevel,
      (v: boolean) => { this.progressingToNextLevel = v },
      () => this.gameOver,
      () => this.gameStarted,
      this.activeTimeouts,
      () => this.visualEffects.celebrateWaveProgression(this.getScreenBounds.bind(this), this.wave),
      () => this.createAsteroids(),
      (w: number) => this.soundManager.playBackgroundMusicMP3(w)
    )

    // Initialize object pools for frequently-created entities
    this.bulletPool = new ObjectPool(() => new Bullet(), 50, this.scene)
    this.torpedoPool = new ObjectPool(() => new Torpedo(), 10, this.scene)
    this.bombPool = new ObjectPool(() => new Bomb(), 20, this.scene)
    this.homingMissilePool = new ObjectPool(() => new HomingMissile(), 8, this.scene)
    this.blackHolePool = new ObjectPool(() => new BlackHole(), 3, this.scene)

    // Set bullet pool reference on ship
    this.ship.setBulletPool(this.bulletPool)

    // Handle window resize (store bound reference for cleanup)
    this.windowResizeHandler = this.onWindowResize.bind(this)
    window.addEventListener('resize', this.windowResizeHandler, false)

    // Initialize lastTime to prevent huge deltaTime on first frame
    this.lastTime = performance.now()

    // Handle key events for pause and fullscreen
    window.addEventListener('keydown', (event) => {
      // While the pilot-name field is open, every key is text: typing "PILOT"
      // would otherwise pause on P and toggle fullscreen on F.
      if (isTextEntryActive(event.target)) return

      if (event.code === 'KeyP' || event.code === 'Escape') {
        this.togglePause()
      }
      if (event.code === 'KeyF') {
        const canvas = this.renderer.domElement.parentElement
        if (!document.fullscreenElement) {
          canvas?.requestFullscreen()
        } else {
          document.exitFullscreen()
        }
      }
    })

    // Hide/show cursor on fullscreen toggle (unless paused)
    document.addEventListener('fullscreenchange', () => {
      if (!this.paused) {
        document.body.style.cursor = document.fullscreenElement ? 'none' : 'default'
      }
    })

    // Start animation loop (game will begin when startGame() is called)
    this.animate()

    // Benchmark mode: ?bench=<scenarioId> auto-starts the game and runs a
    // measured scenario (see src/asteroids/bench). No-op without the param.
    maybeStartBenchmark(this)

    // Shader warm-up: instantiate one of every spawnable entity invisibly in
    // the real scene and compile it after the first frame has been painted.
    // Fire-and-forget by design — the game must run even if this fails, and it
    // must never delay the first frame. ?bench-quality=off skips GL rendering
    // entirely, so there is nothing to compile in that mode.
    if (!this.benchSkipRender) {
      // Wait for one animation frame (i.e. one painted frame) and a task turn
      // before compiling: compileAsync's synchronous part acquires programs on
      // the main thread, and the welcome screen must paint before that.
      requestAnimationFrame(() => {
        if (this.isDestroyed) return
        this.shaderWarmupTimer = window.setTimeout(() => {
          this.shaderWarmupTimer = null
          warmupShaders(this.renderer, this.scene, this.camera)
            .then((result) => {
              this.shaderWarmupMs = result.compileMs
              console.log(
                `[ShaderWarmup] ${result.compileMs.toFixed(0)} ms, ` +
                `+${result.programsAdded} programs (${result.programsTotal} total), ` +
                `${result.materialCount} materials`
              )
            })
            .catch((error) => {
              // Worst case we play without pre-warmed shaders; never break the game.
              console.warn('[ShaderWarmup] skipped:', error)
            })
        }, 0)
      })
    }
  }

  private startGame() {
    if (this.gameStarted) return

    this.stopWelcomeHallOfFame()

    this.gameStarted = true

    // Hide welcome screen
    const welcomeScreen = document.getElementById('welcome-screen')
    if (welcomeScreen) {
      welcomeScreen.classList.add('hidden')
    }

    // Resume audio context and play welcome sound
    this.soundManager.resume()
    this.soundManager.playWelcome()
    this.soundManager.playBackgroundMusicMP3(this.wave)

    // Enter fullscreen automatically on game start (user gesture context
    // allows it). Skipped in benchmark mode: requestFullscreen puts the
    // headless page into a hidden/occluded state which stops requestAnimationFrame.
    const benchParam = new URLSearchParams(window.location.search).get('bench')
    const isBench = !!benchParam && benchParam !== 'off'
    if (!isBench) {
      const canvas = this.renderer.domElement.parentElement
      canvas?.requestFullscreen().catch(() => {})
      // Hide cursor in fullscreen
      document.body.style.cursor = 'none'
    }

    // Enable invincibility at game start (longer duration to cover approach animation)
    this.ship.enableInvincibility(7.0) // 2s approach + 5s normal invincibility

    // Start ship approach animation for level 1
    if (this.wave === 1) {
      this.ship.startApproachAnimation()
    }

    // Create initial asteroids
    this.createAsteroids()

    // Start background music after a brief delay
    const musicTimer = setTimeout(() => {
      this.activeTimeouts.delete(musicTimer as any)
      this.soundManager.playBackgroundMusicMP3(this.wave)
    }, 2000)
    this.activeTimeouts.add(musicTimer as any)

    // Reset lastTime to prevent huge deltaTime
    this.lastTime = performance.now()
  }

  private startWelcomeHallOfFame() {
    this.stopWelcomeHallOfFame() // Clear any existing timer first

    const scores = this.highScoreManager.getTopScores();
    if (scores.length === 0) return

    // Cycle: welcome 7s → fade HOF in → show 3s → fade out → repeat
    const cycle = () => {
      if (!this.gameStarted && !this.isDestroyed) {
        // Wait 7s on welcome, then show HOF
        this.welcomeHofTimerId = setTimeout(() => {
          if (this.gameStarted || this.isDestroyed) return
          const currentScores = this.highScoreManager.getTopScores()
          if (currentScores.length > 0) {
            this.hud.showWelcomeHallOfFame(currentScores) // fade in
          }

          // Hide after 3s, then restart cycle
          this.welcomeHofHideTimerId = setTimeout(() => {
            this.hud.hideWelcomeHallOfFame() // fade out
            delete (this as any).welcomeHofHideTimerId
            cycle() // restart the loop
          }, 6000) as unknown as number
        }, 7000) as unknown as number
      }
    }

    cycle()
  }

  private stopWelcomeHallOfFame() {
    if (this.welcomeHofTimerId !== undefined) {
      clearTimeout(this.welcomeHofTimerId)
      delete (this as any).welcomeHofTimerId
    }
    if (this.welcomeHofHideTimerId !== undefined) {
      clearTimeout(this.welcomeHofHideTimerId)
      delete (this as any).welcomeHofHideTimerId
    }
    this.hud.hideWelcomeHallOfFame()
  }

  private updateWelcomePilotName(): void {
    const el = document.getElementById('welcome-pilot') as HTMLElement | null
    if (!el) return
    const name = this.highScoreManager.getPilotName()
    const elInput = el as HTMLInputElement
    if (typeof elInput.value === 'string') {
      elInput.value = name || ''
    } else {
      el.textContent = name ? `PILOT: ${name}` : ''
    }
  }

  private onWindowResize() {
    const container = this.renderer.domElement.parentElement
    if (container) {
      const aspect = container.clientWidth / container.clientHeight
      const frustumSize = 20
      this.camera.left = -frustumSize * aspect
      this.camera.right = frustumSize * aspect
      this.camera.updateProjectionMatrix()
      this.renderer.setSize(container.clientWidth, container.clientHeight)
      this.postFX?.setSize(container.clientWidth, container.clientHeight)
      this.updateCachedBounds()
    }
  }

  // Performance: update cached bounds object instead of creating new one
  private updateCachedBounds() {
    // Calculate viewport dimensions (what the camera shows)
    this.viewportWidth = this.camera.right - this.camera.left
    this.viewportHeight = this.camera.top - this.camera.bottom

    // Always return playfield bounds (fixed gameplay area)
    this.cachedBounds.width = this.PLAYFIELD_WIDTH
    this.cachedBounds.height = this.PLAYFIELD_HEIGHT
    this.cachedBounds.left = -this.PLAYFIELD_WIDTH / 2
    this.cachedBounds.right = this.PLAYFIELD_WIDTH / 2
    this.cachedBounds.top = this.PLAYFIELD_HEIGHT / 2
    this.cachedBounds.bottom = -this.PLAYFIELD_HEIGHT / 2

    // Enable camera following if viewport is smaller than playfield
    const needsFollow = this.viewportWidth < this.PLAYFIELD_WIDTH || this.viewportHeight < this.PLAYFIELD_HEIGHT
    if (this.cameraController) {
      this.cameraController.setFollowEnabled(needsFollow)
    }
  }

  private createAsteroids() {
    // Reset level progression flag
    this.progressingToNextLevel = false

    this.firstDiamondSpawned = false
    this.diamondCarrier = null
    this.diamondCarrierSlot = -1
    this.asteroidSlotsSpawned = 0
    // Wave-burst volleys are once-per-swarm-per-wave: forget the old swarms.
    this.waveFireGroups.clear()

    // Show big "LEVEL X" announcement
    this.hud.showLevelAnnouncement(this.wave)

    // Reset late-game alien spawning for the new wave
    this.helperAliensTriggered = false
    this.helperSwarmsSpawned = 0

    // Remove all existing aliens from previous level
    for (let i = this.aliens.length - 1; i >= 0; i--) {
      this.scene.remove(this.aliens[i].getMesh())
    }
    this.aliens = []

    // Enable invincibility to prevent instant death from large asteroids
    // Duration scales with asteroid size (larger asteroids = longer invincibility)
    const invincibilityDuration = 3.0 + Math.min(this.wave * 0.2, 3.0) // 3-6 seconds
    this.ship.enableInvincibility(invincibilityDuration)

    // Boss waves (every 5 waves) have NO asteroids - only boss and swarms
    const isBossWave = this.wave % 5 === 0 && this.wave >= 5

    // Diamond policy: level 1 and boss levels always carry one (feature discovery
    // and the boss fight's own bonus); other levels roll ~1 in 4. On a pending
    // wave the diamond is not a drop from whatever rock breaks first - one named
    // rock hides it invisibly, and only that rock's death bursts it out.
    this.diamondPendingForWave = this.wave === 1 || isBossWave || Math.random() < 0.25

    // Boss levels have no rocks to hide it in, so the diamond is on screen from
    // the start, placed at the edge like the boss so it does not block the arena.
    if (isBossWave) {
      const bounds = this.getScreenBounds()
      const side = Math.floor(Math.random() * 4)
      const offset = 6
      const position = side === 0
        ? new THREE.Vector3((Math.random() - 0.5) * bounds.width * 0.6, bounds.top - offset, 0)
        : side === 1
          ? new THREE.Vector3((Math.random() - 0.5) * bounds.width * 0.6, bounds.bottom + offset, 0)
          : side === 2
            ? new THREE.Vector3(bounds.left + offset, (Math.random() - 0.5) * bounds.height * 0.6, 0)
            : new THREE.Vector3(bounds.right - offset, (Math.random() - 0.5) * bounds.height * 0.6, 0)
      this.addDiamond(position)
    }

    if (!isBossWave) {
      // Progressive difficulty: more asteroids each wave (exciting growth)
      const asteroidCount = 3 + Math.floor(this.wave * 1.2) // More aggressive growth for excitement
      this.diamondCarrierSlot = this.pickDiamondCarrierSlot(asteroidCount)
      const bounds = this.getScreenBounds()

      // Calculate safe distance based on asteroid difficulty (even waves only)
      const asteroidEffectiveWave = 1 + Math.floor(this.wave / 2)
      const waveScale = Math.min(1.0 + (asteroidEffectiveWave - 1) * 0.2, 3.0)
      const safeDistance = 12 * waveScale // Scales with asteroid difficulty

      // Stagger asteroid spawning over ~10 seconds to avoid FPS spike
      const staggerDuration = Math.min(asteroidCount * 600, 10000) // ~600ms per asteroid, up to 10s total
      const spawnInterval = staggerDuration / asteroidCount

      for (let i = 0; i < asteroidCount; i++) {
        const delay = i * spawnInterval

        if (delay > 0) {
          const timer = setTimeout(() => {
            this.activeTimeouts.delete(timer as any)
            this.spawnSingleAsteroid(bounds, safeDistance)
          }, delay)
          this.activeTimeouts.add(timer as any)
        } else {
          // Spawn first one immediately for instant visual feedback
          this.spawnSingleAsteroid(bounds, safeDistance)
        }
      }
    }

    // Spawn alien ships (chance increases with wave)
    this.spawnAliens()

    // Boss waves (every 5 waves) have more swarms, regular waves have normal progression
    if (isBossWave) {
      // Boss waves: spawn boss immediately (no delay)
      this.spawnBoss()
      
      // Boss waves: spawn fewer swarms initially, more will come from boss
      const bossSwarmCount = 1 + Math.floor(this.wave / 10) // 1 at wave 5, 2 at wave 15, etc.
      for (let i = 0; i < bossSwarmCount; i++) {
        // Small delay between swarms for visual effect
        const swarmTimer = setTimeout(() => {
          this.activeTimeouts.delete(swarmTimer as any)
          this.spawnAlienFlock()
        }, (i + 1) * 1000) // 1s delay between each swarm, start after boss spawns
        this.activeTimeouts.add(swarmTimer as any)
      }
    } else {
      // Regular waves: normal swarm progression
      if (this.wave >= 2) {
        // Much gentler growth: 1 swarm at wave 2-3, 2 at wave 4-5, etc.
        const swarmCount = Math.min(Math.floor(this.wave / 2), 3) // Cap at 3 initial swarms
        for (let i = 0; i < swarmCount; i++) {
          this.spawnAlienFlock()
        }
      }
    }
  }

  private spawnSingleAsteroid(bounds: { width: number; height: number }, safeDistance: number): void {
    const edgeMargin = 5
    let position: THREE.Vector3
    do {
      position = new THREE.Vector3(
        (Math.random() - 0.5) * bounds.width,
        (Math.random() - 0.5) * bounds.height,
        0
      )
    } while (
      position.distanceTo(this.ship.getPosition()) < safeDistance ||
      Math.abs(position.x) > bounds.width / 2 - edgeMargin ||
      Math.abs(position.y) > bounds.height / 2 - edgeMargin
    )

    const asteroid = new Asteroid('xlarge', position, this.wave, false)
    asteroid.enableWarpIn()
    if (this.asteroidSlotsSpawned === this.diamondCarrierSlot) {
      asteroid.markDiamondCarrier()
      this.diamondCarrier = asteroid
    }
    this.asteroidSlotsSpawned++
    this.asteroids.push(asteroid)
    this.scene.add(asteroid.getMesh())
  }

  /**
   * Which of the wave's rocks gets to hide the diamond. The first rock to spawn
   * is skipped on purpose: it is the one every player shoots first, and a bonus
   * that lands within the opening volley is a footnote, not a find. The last
   * slot is fair game, so on a small wave the hunt can run the whole level.
   */
  private pickDiamondCarrierSlot(asteroidCount: number): number {
    if (!this.diamondPendingForWave) return -1
    if (asteroidCount < 2) return 0
    return 1 + Math.floor(Math.random() * (asteroidCount - 1))
  }

  private spawnBoss() {
    // Remove existing boss if any
    if (this.boss) {
      this.scene.remove(this.boss.getMesh())
      this.scene.remove(this.boss.getShieldMesh())
      this.boss = null
    }

    const bounds = this.getScreenBounds()
    // Spawn boss at a safe distance from player, but visible
    const shipPosition = this.ship.getPosition()
    const safeDistance = 20
    let position: THREE.Vector3
    let attempts = 0
    
    do {
      const side = Math.floor(Math.random() * 4)
      switch (side) {
        case 0: // Top
          position = new THREE.Vector3(
            (Math.random() - 0.5) * bounds.width * 0.6,
            bounds.top - 5,
            0
          )
          break
        case 1: // Bottom
          position = new THREE.Vector3(
            (Math.random() - 0.5) * bounds.width * 0.6,
            bounds.bottom + 5,
            0
          )
          break
        case 2: // Left
          position = new THREE.Vector3(
            bounds.left + 5,
            (Math.random() - 0.5) * bounds.height * 0.6,
            0
          )
          break
        default: // Right
          position = new THREE.Vector3(
            bounds.right - 5,
            (Math.random() - 0.5) * bounds.height * 0.6,
            0
          )
          break
      }
      attempts++
    } while (position.distanceTo(shipPosition) < safeDistance && attempts < 10)

    // Create boss with callback for summoning swarms
    this.boss = new AlienCommandShip(position, this.wave, (spawnPosition: THREE.Vector3) => {
      this.spawnAlienFlockAtPosition(spawnPosition)
    })
    this.boss.setBulletPool(this.bulletPool)

    this.scene.add(this.boss.getMesh())
    this.scene.add(this.boss.getShieldMesh())

    // Show boss notification
    this.hud.showPowerUpNotification('⚠️ BOSS INCOMING!', '#ff0000', 3.0)
    this.soundManager.playSwarmSound() // Use swarm sound for boss warning
  }

  private spawnAlienFlockAtPosition(position: THREE.Vector3) {
    // Spawn a single alien flock at the specified position
    const currentSwarmId = this.nextSwarmId++
    
    // Use current wave difficulty for swarm
    const swarmEffectiveWave = 1 + Math.floor((this.wave - 1) / 2)
    
    // Determine swarm type - boss summons elite swarms
    let swarmType: SwarmType = 'elite'
    if (swarmEffectiveWave <= 3) {
      swarmType = Math.random() < 0.5 ? 'assault' : 'fighter'
    } else if (swarmEffectiveWave <= 6) {
      swarmType = Math.random() < 0.6 ? 'assault' : 'elite'
    }
    
    const patterns: FlockPattern[] = ['spiral-tight', 'dive-aggressive', 'pincer', 'kamikaze']
    const pattern = patterns[Math.floor(Math.random() * patterns.length)]
    
    // Smaller formation for boss summons
    const minSize = 6
    const maxSize = 10
    const formationSize = minSize + Math.floor(Math.random() * (maxSize - minSize + 1))
    
    // Create formation
    for (let i = 0; i < formationSize; i++) {
      const offset = this.calculateFormationOffset(i, formationSize, 'spiral', 0)
      const individualSpawnPos = new THREE.Vector3(
        position.x + offset.x,
        position.y + offset.y,
        0
      )
       
      const flock = new AlienFlock(pattern, swarmType, individualSpawnPos, formationSize, this.wave, i, currentSwarmId)
      flock.setBulletPool(this.bulletPool)
      flock.setTorpedoPool(this.torpedoPool)
      this.alienFlocks.push(flock)
      this.scene.add(flock.getMesh())
    }
    
    this.soundManager.playSwarmSound()
  }

  private spawnAliens() {
    // Spawn 2 aliens every 2 waves for more exciting gameplay
    if (this.wave % 2 === 0 && this.wave >= 4) {
      const alienCount = Math.floor(this.wave / 2)
      const bounds = this.getScreenBounds()

      for (let i = 0; i < alienCount; i++) {
        // Spawn aliens at screen edges
        let position: THREE.Vector3
        const side = Math.floor(Math.random() * 4)
        switch (side) {
          case 0: // Top
            position = new THREE.Vector3(
              (Math.random() - 0.5) * bounds.width,
              bounds.top - 2,
              0
            )
            break
          case 1: // Bottom
            position = new THREE.Vector3(
              (Math.random() - 0.5) * bounds.width,
              bounds.bottom + 2,
              0
            )
            break
          case 2: // Left
            position = new THREE.Vector3(
              bounds.left + 2,
              (Math.random() - 0.5) * bounds.height,
              0
            )
            break
          default: // Right
            position = new THREE.Vector3(
              bounds.right - 2,
              (Math.random() - 0.5) * bounds.height,
              0
            )
            break
        }

        const alien = new AlienShip(position, this.wave)
        alien.setBulletPool(this.bulletPool)
        this.aliens.push(alien)
        this.scene.add(alien.getMesh())
      }
    }
  }

  private spawnTestAlien() {
    // Spawn a single alien for testing purposes at a screen edge
    const bounds = this.getScreenBounds()
    const side = Math.floor(Math.random() * 4)
    let position: THREE.Vector3

    switch (side) {
      case 0: // Top
        position = new THREE.Vector3(
          (Math.random() - 0.5) * bounds.width * 0.8,
          bounds.top - 2,
          0
        )
        break
      case 1: // Bottom
        position = new THREE.Vector3(
          (Math.random() - 0.5) * bounds.width * 0.8,
          bounds.bottom + 2,
          0
        )
        break
      case 2: // Left
        position = new THREE.Vector3(
          bounds.left + 2,
          (Math.random() - 0.5) * bounds.height * 0.8,
          0
        )
        break
      default: // Right
        position = new THREE.Vector3(
          bounds.right - 2,
          (Math.random() - 0.5) * bounds.height * 0.8,
          0
        )
        break
    }

    // Spawn with current wave difficulty
    const alien = new AlienShip(position, this.wave)
    alien.setBulletPool(this.bulletPool)
    this.aliens.push(alien)
    this.scene.add(alien.getMesh())

    // Visual feedback - small notification
    this.hud.showPowerUpNotification('👽 Test Alien Spawned!', '#ff3366', 1)
  }

  private spawnHelperAlien() {
    // Test spawn for helper alien (B key)
    const bounds = this.getScreenBounds()
    const side = Math.floor(Math.random() * 4)
    let position: THREE.Vector3

    // Spawn inside visible area, near edges but not too close
    const inset = 5.0 // 5 units inside the edge

    switch (side) {
      case 0: // Top
        position = new THREE.Vector3(
          (Math.random() - 0.5) * bounds.width * 0.6,
          bounds.top - inset,
          0
        )
        break
      case 1: // Bottom
        position = new THREE.Vector3(
          (Math.random() - 0.5) * bounds.width * 0.6,
          bounds.bottom + inset,
          0
        )
        break
      case 2: // Left
        position = new THREE.Vector3(
          bounds.left + inset,
          (Math.random() - 0.5) * bounds.height * 0.6,
          0
        )
        break
      default: // Right
        position = new THREE.Vector3(
          bounds.right - inset,
          (Math.random() - 0.5) * bounds.height * 0.6,
          0
        )
        break
    }

    // Spawn helper alien (difficulty 1)
    const alien = new AlienShip(position, 1)
    alien.setBulletPool(this.bulletPool)
    this.aliens.push(alien)
    this.scene.add(alien.getMesh())

    // Debug logging
    console.log('=== HELPER ALIEN SPAWNED ===')
    console.log('Position:', position)
    console.log('Aliens count:', this.aliens.length)
    console.log('Mesh visible:', alien.getMesh().visible)
    console.log('Mesh position:', alien.getMesh().position)

    // Visual and audio feedback
    this.hud.showPowerUpNotification('👽 TEST: Helper Alien Spawned!', '#00ffff', 1.5)
    this.soundManager.playAlienBuzz() // Distinctive alien arrival sound
  }

  private checkForHelperAlienSpawn() {
    // Sequential spawning system:
    // - Trigger when total < 7 AND small/tiny < 5 (near end of level)
    // - Spawn 3 aliens one by one with 1.5s delay
    // - Aliens push rocks toward player to help locate them
    // - Maintain 3 aliens until level ends

    const currentTime = performance.now() / 1000

    // Count only small and tiny asteroids. This runs every frame, so count
    // in-place (the old filter() allocated a throwaway array per frame) and
    // stop as soon as the threshold can no longer be met.
    const asteroids = this.asteroids
    const totalCount = asteroids.length
    let smallCount = 0
    for (let i = 0; i < totalCount && smallCount < 5; i++) {
      const size = asteroids[i].getSize()
      if (size === 'small' || size === 'tiny') smallCount++
    }

    // Trigger alien spawning when:
    // - Total asteroids < 7
    // - Small/tiny asteroids < 5
    const shouldSpawnAliens = totalCount < 7 && smallCount < 5 && smallCount > 0

    if (!this.helperAliensTriggered && shouldSpawnAliens) {
      this.helperAliensTriggered = true
      this.lastHelperAlienSpawnTime = currentTime
    }

    // If triggered, spawn 1 alien and 2 swarms with delays
    if (this.helperAliensTriggered) {
      const needMoreAliens = this.aliens.length < this.targetHelperAliens
      const needMoreSwarms = this.helperSwarmsSpawned < this.targetHelperSwarms
      const enoughTimePassed = currentTime - this.lastHelperAlienSpawnTime >= this.helperAlienSpawnDelay

      if (needMoreAliens && enoughTimePassed) {
        // Spawn one alien
        this.spawnAutoHelperAlien()
        this.lastHelperAlienSpawnTime = currentTime
      } else if (needMoreSwarms && enoughTimePassed) {
        // Spawn a swarm after the alien
        this.spawnHelperSwarm()
        this.helperSwarmsSpawned++
        this.lastHelperAlienSpawnTime = currentTime
      }
    }
  }

  private spawnAutoHelperAlien() {
    // Spawn an alien at a screen edge (inside visible area)
    const bounds = this.getScreenBounds()
    const side = Math.floor(Math.random() * 4)
    let position: THREE.Vector3

    // Spawn inside visible area, near edges but not too close
    const inset = 5.0 // 5 units inside the edge

    switch (side) {
      case 0: // Top
        position = new THREE.Vector3(
          (Math.random() - 0.5) * bounds.width * 0.6,
          bounds.top - inset,
          0
        )
        break
      case 1: // Bottom
        position = new THREE.Vector3(
          (Math.random() - 0.5) * bounds.width * 0.6,
          bounds.bottom + inset,
          0
        )
        break
      case 2: // Left
        position = new THREE.Vector3(
          bounds.left + inset,
          (Math.random() - 0.5) * bounds.height * 0.6,
          0
        )
        break
      default: // Right
        position = new THREE.Vector3(
          bounds.right - inset,
          (Math.random() - 0.5) * bounds.height * 0.6,
          0
        )
        break
    }

    // Spawn alien (difficulty 1)
    const alien = new AlienShip(position, 1)
    alien.setBulletPool(this.bulletPool)
    this.aliens.push(alien)
    this.scene.add(alien.getMesh())

    // Audio feedback only (no visual notification)
    this.soundManager.playAlienBuzz()
  }

  private spawnHelperSwarm() {
    // Spawn a swarm with wave-based difficulty (similar to spawnAlienFlock)
    const bounds = this.getScreenBounds()

    // Assign unique swarm ID for this entire swarm
    const currentSwarmId = this.nextSwarmId++

    // Alternating difficulty: Swarms only upgrade on ODD waves (3, 5, 7...)
    const swarmEffectiveWave = 1 + Math.floor((this.wave - 1) / 2)

    // Determine swarm type based on swarm difficulty (same logic as regular swarms)
    let swarmType: 'scout' | 'fighter' | 'assault' | 'elite'
    let patterns: FlockPattern[]

    if (swarmEffectiveWave <= 1) {
      swarmType = 'scout'
      patterns = ['wave', 'circle-strafe', 'spiral-wide']
    } else if (swarmEffectiveWave <= 3) {
      swarmType = Math.random() < 0.7 ? 'fighter' : 'scout'
      patterns = ['wave', 'circle-strafe', 'spiral-tight', 'spiral']
    } else if (swarmEffectiveWave <= 6) {
      swarmType = Math.random() < 0.6 ? 'assault' : 'fighter'
      patterns = ['spiral-tight', 'spiral-wide', 'circle-strafe', 'pincer', 'dive-aggressive']
    } else if (swarmEffectiveWave <= 9) {
      const roll = Math.random()
      if (roll < 0.5) {
        swarmType = 'elite'
      } else if (roll < 0.8) {
        swarmType = 'assault'
      } else {
        swarmType = 'fighter'
      }
      patterns = ['spiral-tight', 'spiral-wide', 'circle-strafe', 'pincer', 'wave']
    } else {
      const roll = Math.random()
      if (roll < 0.6) {
        swarmType = 'elite'
      } else if (roll < 0.9) {
        swarmType = 'assault'
      } else {
        swarmType = 'fighter'
      }
      patterns = ['spiral-tight', 'spiral-wide', 'circle-strafe', 'pincer', 'wave', 'kamikaze']
    }

    const pattern = patterns[Math.floor(Math.random() * patterns.length)]

    // Formation sizes based on swarm type and wave
    let minSize, maxSize
    if (swarmType === 'scout') {
      minSize = 4; maxSize = 6
    } else if (swarmType === 'fighter') {
      minSize = 5; maxSize = 8
    } else if (swarmType === 'assault') {
      minSize = 6; maxSize = 10
    } else { // elite
      minSize = 8; maxSize = 12
    }

    const waveBonus = Math.floor(swarmEffectiveWave * 0.3)
    const formationSize = Math.min(Math.max(minSize + waveBonus, minSize), maxSize)

    // Spawn far from ship
    const shipPos = this.ship.getPosition()
    const minDistanceFromShip = 25
    const farDistance = 10

    let spawnX: number
    let spawnY: number
    let side: number
    let attempts = 0
    let distanceFromShip = 0

    // Try to find a spawn position far from the ship
    do {
      side = Math.floor(Math.random() * 4)

      switch (side) {
        case 0: // Top
          spawnX = (Math.random() - 0.5) * bounds.width * 0.8
          spawnY = bounds.top + farDistance
          break
        case 1: // Bottom
          spawnX = (Math.random() - 0.5) * bounds.width * 0.8
          spawnY = bounds.bottom - farDistance
          break
        case 2: // Left
          spawnX = bounds.left - farDistance
          spawnY = (Math.random() - 0.5) * bounds.height * 0.8
          break
        case 3: // Right
        default:
          spawnX = bounds.right + farDistance
          spawnY = (Math.random() - 0.5) * bounds.height * 0.8
          break
      }

      // Calculate distance from ship
      const dx = spawnX - shipPos.x
      const dy = spawnY - shipPos.y
      distanceFromShip = Math.sqrt(dx * dx + dy * dy)
      attempts++

    } while (distanceFromShip < minDistanceFromShip && attempts < 10)

    // Choose a random spawn formation (geometric pattern for visual variety)
    const formations = ['spiral', 'arc', 'circle', 'v-formation', 'line', 'wave', 'lissajous', 'double-helix', 'diamond']
    const formation = formations[Math.floor(Math.random() * formations.length)]

    // Create formation - each ship spawns at a unique position in the geometric pattern
    for (let i = 0; i < formationSize; i++) {
      const offset = this.calculateFormationOffset(i, formationSize, formation, side)
      const individualSpawnPos = new THREE.Vector3(
        spawnX + offset.x,
        spawnY + offset.y,
        0
      )

      const flock = new AlienFlock(pattern, swarmType, individualSpawnPos, formationSize, this.wave, i, currentSwarmId)
      flock.setBulletPool(this.bulletPool)
      flock.setTorpedoPool(this.torpedoPool)
      this.alienFlocks.push(flock)
      this.scene.add(flock.getMesh())
    }

    // Audio feedback and show small notification
    this.soundManager.playSwarmSound()

    // Show small notification with swarm type and size
    const t = this.i18n.getTranslations()
    const swarmTypeName = t.swarmTypes[swarmType]
    const notificationText = `🛸 ${swarmTypeName} (${formationSize})`

    // Swarm type colors for notification
    const swarmColors: Record<SwarmType, string> = {
      scout: '#00ffff',
      fighter: '#00ff00',
      assault: '#ff6600',
      elite: '#ff00ff',
      interceptor: '#ffff00' // Yellow for tactical interceptors
    }

    this.hud.showPowerUpNotification(notificationText, swarmColors[swarmType], 1.5, 'small')
  }

  private getAvailablePowerUpTypes(): PowerUpType[] {
    // Gradual powerup unlocking system based on wave
    // Wave 1: Basic offensive + shield + life
    // Wave 2: Add scoreMultiplier
    // Wave 3: Add rotatingWeapon
    // Wave 4: Add bomb
    // Wave 5: Add homingMissiles
    // Wave 6: Add blackhole

    const powerUpTypes: PowerUpType[] = [
      // Always available: Basic offensive and defensive
      'rapid', 'spread', 'longRange', // Offensive - 3
      'shield', 'shield', // Defensive - 2 (doubled weight)
      'life', // Base - 1
    ]

    // Wave 2+: Add score multiplier
    if (this.wave >= 2) {
      powerUpTypes.push('scoreMultiplier')
    }

    // Wave 3+: Add rotating weapon
    if (this.wave >= 3) {
      powerUpTypes.push('rotatingWeapon')
    }

    // Wave 4+: Add bomb
    if (this.wave >= 4) {
      powerUpTypes.push('bomb')
    }

    // Wave 5+: Add homing missiles
    if (this.wave >= 5) {
      powerUpTypes.push('homingMissiles')
    }

    // Wave 6+: Add black hole
    if (this.wave >= 6) {
      powerUpTypes.push('blackhole')
    }

    // Wave 3+: Add laser
    if (this.wave >= 3) {
      powerUpTypes.push('laser')
    }

    // Increase life power-up chance when low on lives
    if (this.lives === 1) {
      // 1 life left: CRITICAL - add 3 extra life entries
      powerUpTypes.push('life', 'life', 'life')
    } else if (this.lives === 2) {
      // 2 lives left: Add 1 extra life entry
      powerUpTypes.push('life')
    }

    return powerUpTypes
  }

  private spawnPowerUp(spawnPosition?: THREE.Vector3) {
    // Aggressive spawn chance at higher waves for exciting gameplay
    const baseChance = 0.05 // 5% base chance at wave 1
    // Rapid increase with wave progression
    const waveBonus = Math.min(this.wave * 0.018, 0.32) // +1.8% per wave, up to +32% at wave 18+
    const spawnChance = Math.min(baseChance + waveBonus, 0.38) // Max 38% chance

    if (Math.random() < spawnChance) {
      // Allow more power-ups on screen for exciting high-level gameplay
      if (this.powerUps.length >= 5) {
        return // Don't spawn if already 5+ power-ups on screen
      }

      // Use provided position (from destroyed entity) or random position
      let position: THREE.Vector3
      if (spawnPosition) {
        // Spawn at the location where entity was destroyed
        position = spawnPosition.clone()
      } else {
        // Fallback: Create power-up away from ship (random position with edge margin)
        const bounds = this.getScreenBounds()
        const spawnMargin = 2.0 // Keep 2 units inside screen edges to prevent clipping
        do {
          position = new THREE.Vector3(
            (Math.random() - 0.5) * (bounds.width - spawnMargin * 2),
            (Math.random() - 0.5) * (bounds.height - spawnMargin * 2),
            0
          )
        } while (position.distanceTo(this.ship.getPosition()) < 8)
      }

      // Get available powerup types based on current wave
      const powerUpTypes = this.getAvailablePowerUpTypes()
      const randomType = powerUpTypes[Math.floor(Math.random() * powerUpTypes.length)]

      const powerUp = new PowerUp(randomType, position)
      this.powerUps.push(powerUp)
      this.scene.add(powerUp.getMesh())

      // Add the rotating ring around the power-up
      const ring = powerUp.getRing()
      if (ring) {
        this.scene.add(ring)
      }

      // Play sweet "ding" sound when power-up appears (unique per type)
      this.soundManager.playPowerUpAppear(randomType)
    }
  }

  private summonPowerupNearShip() {
    // Spawn a random powerup near the ship (within 5-8 units)
    const shipPosition = this.ship.getPosition()
    const angle = Math.random() * Math.PI * 2
    const distance = 5 + Math.random() * 3 // 5-8 units away

    const position = new THREE.Vector3(
      shipPosition.x + Math.cos(angle) * distance,
      shipPosition.y + Math.sin(angle) * distance,
      0
    )

    // Use same gradual unlocking system as regular powerup spawning
    const powerUpTypes = this.getAvailablePowerUpTypes()
    const randomType = powerUpTypes[Math.floor(Math.random() * powerUpTypes.length)]

    const powerUp = new PowerUp(randomType, position)
    this.powerUps.push(powerUp)
    this.scene.add(powerUp.getMesh())

    // Add the rotating ring around the power-up
    const ring = powerUp.getRing()
    if (ring) {
      this.scene.add(ring)
    }

    // Visual and audio feedback
    this.particleSystem.createExplosion(position, 0xffff00, 25)
    this.visualEffects.createFlashLight(position, 0xffff00, 100, 0.3)
    this.soundManager.playPowerUp()
    this.cameraController.addShake('impact', 0.2)

    // Show notification
    const cooldown = this.ship.getSummonCooldown()
    const t = this.i18n.getTranslations()
    this.hud.showPowerUpNotification(
      `✨ ${t.notifications.powerupSummoned} (${cooldown}${t.time.seconds} ${t.cooldown.cd})`,
      '#ffff00',
      1.5
    )
  }
  
  private animate = () => {
    // The benchmark stops the loop once its report is published; the main
    // thread must go idle so the driver can collect results via CDP.
    if (this.benchLoopStopped) return
    requestAnimationFrame(this.animate)

    const benchActive = this.benchRunner !== null
    const prof = this.profilingEnabled || benchActive
    const frameNow = performance.now()
    let updateMs = 0

    if (!this.paused && !this.gameOver && this.gameStarted) {
      // Tab switch / long stall: discard the elapsed wall time instead of
      // simulating a clamped 100 ms step (update() caps dt at 0.1 s), which
      // teleports every entity several frames' worth and can kill the player
      // the instant they come back to the tab.
      const rawDelta = (frameNow - this.lastTime) / 1000
      let deltaTime = rawDelta > 0.25 ? 1 / 60 : rawDelta
      this.lastTime = frameNow

      // Hit-stop: the heavy hits buy the eye a few frames of slow motion.
      deltaTime = this.hitStop.consume(deltaTime)

      const updateStart = prof ? performance.now() : 0
      this.update(deltaTime)
      updateMs = prof ? performance.now() - updateStart : 0

      if (prof) {
        this.profileStats.totalUpdate = updateMs
        this.profileStats.frameCount++
        this.profileTimer += deltaTime

        // Print stats every 5 seconds
        if (this.profilingEnabled && this.profileTimer >= 5.0) {
          this.printProfileStats(this.profileStats.frameCount, this.profileTimer)
          this.profileStats.frameCount = 0
          this.profileTimer = 0
        }
      }
    } else if (!this.paused) {
      // Render on game over screen
    }

    // Post-processing chain (falls back to a direct render when quality is off)
    const renderStart = prof ? performance.now() : 0
    if (!this.benchSkipRender) {
      const frameDelta = this.prevFrameNow
        ? Math.min((frameNow - this.prevFrameNow) / 1000, 0.1)
        : 1 / 60
      this.postFX.setLensingHoles(this.collectLensingHoles())
      this.postFX.render(frameDelta)
    }
    const renderMs = prof ? performance.now() - renderStart : 0

    if (prof) {
      // Measure the ACTUAL render call (the old profiler measured the gap
      // between two timestamps taken before the render, which was ~0)
      this.profileStats.renderTime = renderMs
    }

    // ?debug=1 diagnostic snapshot, throttled to once per second.
    if (this.debugPerfEnabled) this.publishDebugPerf()

    if (benchActive) {
      const _stStart = performance.now()
      const st = this.benchState()
      const benchStateMs = performance.now() - _stStart
      // Forced reflow: measures style+layout cost of DOM invalidations queued
      // by per-frame HUD writes (Blink runs layout as a separate main-thread task)
      const _rfStart = performance.now()
      void document.body.offsetHeight
      const reflowMs = performance.now() - _rfStart
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
      this.benchRunner!.onFrame({
        frameMs: this.prevFrameNow ? frameNow - this.prevFrameNow : 16.7,
        updateMs,
        renderMs,
        benchStateMs,
        callbackMs: performance.now() - frameNow,
        reflowMs,
        drawCalls: st.drawCalls,
        triangles: st.triangles,
        sceneChildren: st.sceneChildren,
        asteroids: st.asteroids,
        aliens: st.aliens,
        flocks: st.flocks,
        bullets: st.bullets,
        alienBullets: st.alienBullets,
        torpedoes: st.torpedoes,
        missiles: st.missiles,
        particles: st.particles,
        lights: st.lights,
        heapMB: mem ? mem.usedJSHeapSize / 1048576 : 0,
      })
    }
    this.prevFrameNow = frameNow

    return
  }

  /**
   * ?debug=1 diagnostic: expose { programs, calls, compileMs } on window.__perf
   * once per second. One object assignment per second (not per frame) keeps the
   * hook invisible to the measurement it is meant to describe.
   */
  private publishDebugPerf(): void {
    const now = performance.now()
    if (now - this.lastPerfPublish < 1000) return
    this.lastPerfPublish = now

    const target = window as unknown as {
      __perf?: { programs: number, calls: number, compileMs: number }
    }
    target.__perf = {
      programs: this.renderer.info.programs?.length ?? 0,
      calls: this.renderer.info.render.calls,
      compileMs: this.shaderWarmupMs,
    }
  }

  // Performance: return cached bounds instead of creating new object
  private getScreenBounds() {
    return this.cachedBounds
  }

  private update(deltaTime: number) {
    // Clamp deltaTime to prevent physics explosions
    deltaTime = Math.min(deltaTime, 0.1) // Max 100ms per frame
    // Spin-locator marks are bench/debug instrumentation (bench/spin-stack2.mjs
    // reads u0..u6). performance.mark() creates a PerformanceEntry, so keep the
    // six marks off the always-on path and only emit them during bench runs.
    const spinMarks = this.benchRunner !== null
    if (spinMarks) {
      performance.mark('u0')
      this.recordMark('u0', performance.now())
    }

    // Bench mode drives the ship with an autopilot input
    const input = this.benchInput ?? this.input

    // Update ship
    this.ship.update(deltaTime, input, this.particleSystem, this.soundManager)
    if (spinMarks) {
      performance.mark('u1')
      this.recordMark('u1', performance.now())
    }

    // Update camera controller (follow ship and apply effects). The controller
    // reads the values immediately, so scratch vectors are safe here.
    this.ship.getPositionOut(this.cachedFollowPosition)
    this.ship.getVelocityOut(this.cachedFollowVelocity)
    this.cameraController.updateFollowTarget(this.cachedFollowPosition, this.cachedFollowVelocity)
    this.cameraController.update(deltaTime)
    if (spinMarks) {
      performance.mark('u2')
      this.recordMark('u2', performance.now())
    }

    // Hide laser beam when the power-up lapses
    if (!this.ship.hasLaser()) {
      if (this.laserBeamMesh) this.laserBeamMesh.visible = false
    }

    // Wrap ship at screen edges
    const bounds = this.getScreenBounds()
    this.physics.wrapScreen(this.ship, bounds.width, bounds.height)

    // Automatic continuous shooting (no fire button required)
    // Skip shooting during approach animation
    if (!this.ship.isInApproachAnimation() && this.ship.hasLaser()) {
      this.applyLaserBeam()
    } else if (!this.ship.isInApproachAnimation()) {
      const bulletResult = this.ship.shoot()
      if (bulletResult) {
        // Prepare powerup configuration for sound volume scaling
        const powerupConfig = {
          hasRapidFire: this.ship.getHasRapidFire(),
          hasSpreadShot: this.ship.getHasSpreadShot(),
          hasLongRange: this.ship.getHasLongRange(),
          spreadCount: Array.isArray(bulletResult) ? bulletResult.length : undefined
        }

        if (Array.isArray(bulletResult)) {
          for (const bullet of bulletResult) {
            this.bullets.push(bullet)
            this.scene.add(bullet.getMesh())
          }
          this.soundManager.setPan(0)
          this.soundManager.playShoot(powerupConfig)
        } else {
          this.bullets.push(bulletResult)
          this.scene.add(bulletResult.getMesh())
          this.soundManager.setPan(0)
          this.soundManager.playShoot(powerupConfig)
        }
      }

      // Handle automatic rear fire (constant backward bullets)
      const rearBullets = this.ship.shootRear()
      if (rearBullets) {
        for (const bullet of rearBullets) {
          this.bullets.push(bullet)
          this.scene.add(bullet.getMesh())
        }
        // Rear fire is silent (no sound effect to avoid spam)
      }
    }

    // Test helper: L spawns a laser pickup near the ship
    if (input.wasJustPressed('KeyL')) {
      const shipPos = this.ship.getPosition()
      const angle = Math.random() * Math.PI * 2
      const position = new THREE.Vector3(
        shipPos.x + Math.cos(angle) * 5,
        shipPos.y + Math.sin(angle) * 5,
        0
      )
      const powerUp = new PowerUp('laser', position)
      this.powerUps.push(powerUp)
      this.scene.add(powerUp.getMesh())
      const ring = powerUp.getRing()
      if (ring) this.scene.add(ring)
      this.soundManager.playPowerUpAppear('laser')
    }

    // Test helper: N spawns a single AlienShip near the ship
    if (input.wasJustPressed('KeyN')) {
      const shipPos = this.ship.getPosition()
      const angle = Math.random() * Math.PI * 2
      const position = new THREE.Vector3(
        shipPos.x + Math.cos(angle) * 8,
        shipPos.y + Math.sin(angle) * 8,
        0
      )
      const alien = new AlienShip(position, this.wave)
      alien.setBulletPool(this.bulletPool)
      this.aliens.push(alien)
      this.scene.add(alien.getMesh())
      this.soundManager.playPowerUpAppear('shield')
    }

    // Test helper: T spawns a wave-fire swarm (assault, then elite, cycling)
    if (input.wasJustPressed('KeyT')) {
      this.testWaveFireKind = this.testWaveFireKind === 'assault' ? 'elite' : 'assault'
      const bounds = this.getScreenBounds()
      const swarmId = this.nextSwarmId++
      const formationSize = 6
      const baseX = (Math.random() - 0.5) * bounds.width * 0.4
      const baseY = bounds.top + 8
      for (let i = 0; i < formationSize; i++) {
        const offset = this.calculateFormationOffset(i, formationSize, 'line', 0)
        const flock = new AlienFlock('circle-strafe', this.testWaveFireKind, new THREE.Vector3(baseX + offset.x, baseY + offset.y, 0), formationSize, this.wave, i, swarmId)
        flock.setBulletPool(this.bulletPool)
        flock.setTorpedoPool(this.torpedoPool)
        this.alienFlocks.push(flock)
        this.scene.add(flock.getMesh())
      }
      this.soundManager.playPowerUpAppear('shield')
    }

    // Handle summon powerup ability (E key)
    if (input.wasJustPressed('KeyE')) {
      if (this.ship.attemptSummonPowerup()) {
        // Summon a random powerup near the ship
        this.summonPowerupNearShip()
      } else {
        // Show cooldown remaining notification
        const remaining = this.ship.getSummonCooldownRemaining()
        const t = this.i18n.getTranslations()
        this.hud.showPowerUpNotification(
          `⏳ ${t.notifications.summonCooldown} ${remaining.toFixed(1)}${t.time.seconds}`,
          '#888888',
          1.0
        )
      }
    }

    // Update power-ups with magnetic attraction
    const magneticRange = 16.5 // 3x larger range (was 5.5)
    const magneticRangeSquared = magneticRange * magneticRange // Pre-calculate squared range
    const magneticStrength = 36.0 // 3x stronger (was 12.0)
    // Shared for this frame's power-up/buildup/alien/flock updates: nothing in
    // that stretch moves the ship, and every callee copies or reads immediately.
    const shipPosition = this.ship.getPositionOut(this.cachedShipPosition)

    for (const powerUp of this.powerUps) {
      // Check squared distance to ship (avoid expensive sqrt)
      const powerUpPos = powerUp.getPositionOut(this.cachedEntityPosition)
      const dx = powerUpPos.x - shipPosition.x
      const dy = powerUpPos.y - shipPosition.y
      const distanceSquared = dx * dx + dy * dy

      // Apply magnetic force if within range (compare squared distances)
      if (distanceSquared < magneticRangeSquared && distanceSquared > 0.25) {
        // Calculate actual distance only when needed
        const distance = Math.sqrt(distanceSquared)
        // Force increases as power-up gets closer (inverse square falloff)
        const falloff = 1.0 - (distance / magneticRange)
        // Apply stronger force when very close (cubic falloff for faster pull)
        const force = magneticStrength * falloff * falloff * falloff
        powerUp.applyMagneticForce(shipPosition, force * deltaTime)
      }

      powerUp.update(deltaTime)
      this.physics.wrapScreen(powerUp, bounds.width, bounds.height)
    }

    // Update diamonds (rare bonus rocks)
    for (let i = this.diamonds.length - 1; i >= 0; i--) {
      const diamond = this.diamonds[i]
      diamond.update(deltaTime)
      this.physics.wrapScreen(diamond, bounds.width, bounds.height)
      if (diamond.shouldRemove()) {
        this.scene.remove(diamond.getMesh())
        this.diamonds.splice(i, 1)
      }
    }

    // Update buildups (also magnetic attraction)
    for (let i = this.buildups.length - 1; i >= 0; i--) {
      const buildup = this.buildups[i]
      buildup.update(deltaTime, shipPosition)
      this.physics.wrapScreen(buildup, bounds.width, bounds.height)

      // Remove expired buildups
      if (buildup.shouldRemove()) {
        this.scene.remove(buildup.getMesh())
        this.buildups.splice(i, 1)
      }
    }

    // Update asteroids (reverse loop to allow safe removal)
    const _profAsteroidsStart = this.profilingEnabled ? performance.now() : 0
    // Shield aura doubles as a weak anti-gravity field: resolve its strength
    // once per frame (0 when the ship has no shield) instead of per asteroid.
    const forceFieldStrength = this.ship.getForceFieldStrength()
    for (let i = this.asteroids.length - 1; i >= 0; i--) {
      const asteroid = this.asteroids[i]
      asteroid.update(deltaTime)
      this.physics.wrapScreen(asteroid, bounds.width, bounds.height)

      // Force field push: squared-distance reject first, one sqrt only for the
      // few rocks inside the field, no allocations. Dying rocks are left alone
      // so the nudge never fights a death animation.
      if (forceFieldStrength > 0 && !asteroid.isDyingNow()) {
        const asteroidPos = asteroid.getPositionOut(this.cachedFieldAsteroidPos)
        const dx = asteroidPos.x - shipPosition.x
        const dy = asteroidPos.y - shipPosition.y
        const distSq = dx * dx + dy * dy
        if (distSq < FORCE_FIELD_RADIUS_SQ && distSq > 1e-6) {
          const dist = Math.sqrt(distSq)
          const accel = pushAcceleration(dist, forceFieldStrength, asteroid.getSize())
          if (accel > 0) {
            const scale = (accel * deltaTime) / dist
            const vel = asteroid.getVelocityOut(this.cachedFieldAsteroidVel)
            vel.x += dx * scale
            vel.y += dy * scale
            asteroid.setVelocity(vel)
          }
        }
      }

      // Remove asteroids with completed death animations
      if (asteroid.isDeathAnimationComplete()) {
        this.scene.remove(asteroid.getMesh())
        this.asteroids.splice(i, 1)
        // Level completion check is handled in checkForLevelCompletion() at end of update()
      }
    }
    if (this.profilingEnabled) this.profileStats.asteroidUpdates = performance.now() - _profAsteroidsStart

    // Update alien ships - reuse cached arrays to avoid allocations
    const _profAlienStart = this.profilingEnabled ? performance.now() : 0
    // Pre-allocate enough vectors to avoid allocations during gameplay
    // Update cached asteroid positions array in-place
    while (this.cachedAsteroidPositions.length < this.asteroids.length) {
      this.cachedAsteroidPositions.push(new THREE.Vector3())
    }
    this.cachedAsteroidPositions.length = this.asteroids.length
    for (let i = 0; i < this.asteroids.length; i++) {
      this.asteroids[i].getPositionOut(this.cachedAsteroidPositions[i])
    }

    // Snapshot alien positions once per frame into reused vectors instead of
    // rebuilding an "other aliens" array for every alien (O(n²) per frame).
    while (this.cachedAlienPositions.length < this.aliens.length) {
      this.cachedAlienPositions.push(new THREE.Vector3())
    }
    this.cachedAlienPositions.length = this.aliens.length
    for (let i = 0; i < this.aliens.length; i++) {
      this.aliens[i].getPositionOut(this.cachedAlienPositions[i])
    }

    for (let i = this.aliens.length - 1; i >= 0; i--) {
      const alien = this.aliens[i]

      // Separation only reacts to neighbours closer than 0.1 units, so passing
      // the shared snapshot (which includes the alien itself at distance 0)
      // is behaviourally identical to the old per-alien filtered array.
      const alienBullet = alien.update(deltaTime, shipPosition, this.cachedAsteroidPositions, this.PLAYFIELD_WIDTH, this.PLAYFIELD_HEIGHT, this.cachedAlienPositions)

      // Add alien bullet if fired
      if (alienBullet) {
        this.alienBullets.push(alienBullet)
        this.scene.add(alienBullet.getMesh())
        this.soundManager.playShoot() // Reuse player shoot sound for now
      }

      this.physics.wrapScreen(alien, bounds.width, bounds.height)
    }

    // Update alien flocks with distance-based throttling for performance
    for (let i = this.alienFlocks.length - 1; i >= 0; i--) {
      const flock = this.alienFlocks[i]

      // Calculate distance to player for LOD
      const flockPosition = flock.getPositionOut(this.cachedEntityPosition)
      const distanceToShip = flockPosition.distanceTo(shipPosition)

      // Throttle distant flock updates (>15 units away)
      // Update every other frame for distant flocks
      const shouldUpdate = distanceToShip < 15 || (Math.floor(performance.now() / 16) + i) % 2 === 0

      // Calculate formation index
      const totalFlocks = this.alienFlocks.length
      if (shouldUpdate) {
        flock.update(deltaTime, shipPosition, i, totalFlocks)

        // Apply asteroid avoidance for intelligent swarm types (interceptors)
        // Use spatial grid to get nearby asteroids instead of all asteroids
        const nearbyAsteroids = this.targetGrid.getNearby(flock)
        // Build the avoidance list into the preallocated vector pool: this used
        // to allocate one Vector3 per nearby asteroid per flock per frame.
        // `view` is a fresh list of references to the first N pool vectors.
        const pool = this.flockAvoidancePool
        const view = this.flockAvoidanceView
        view.length = 0
        for (const entity of nearbyAsteroids) {
          if (entity.getType() === 'asteroid') {
            const asteroid = entity as Asteroid
            // Only consider asteroids not in death animation
            if (!asteroid.isDyingNow()) {
              const idx = view.length
              if (idx === pool.length) pool.push(new THREE.Vector3())
              const asteroidPos = pool[idx]
              asteroid.getPositionOut(asteroidPos)
              view.push(asteroidPos)
            }
          }
        }
        flock.applyAsteroidAvoidance(view, deltaTime)
      } else {
        // Still update position for smooth movement, but skip expensive calculations
        flock.getMesh().position.copy(flockPosition)
      }

      // Try to shoot at player (wave 3+, fighter/assault/elite only). A ship
      // already powering down does not open fire on its way out.
      const flockBullet = flock.isRetiringNow() ? null : flock.shoot(shipPosition)
      if (flockBullet) {
        this.alienBullets.push(flockBullet)
        this.scene.add(flockBullet.getMesh())
        // Don't play sound for every flock shot (would be too noisy with many ships)
      }

      // Wave-burst: ships in a wave-fire swarm volley together, tracked per swarm
      if (flock.isWaveFireSwarm() && !flock.isRetiringNow()) {
        const swarmId = flock.getSwarmId()
        let group = this.waveFireGroups.get(swarmId)
        if (!group) {
          group = { fired: false, members: [] }
          this.waveFireGroups.set(swarmId, group)
        }
        group.members.push(flock)
      }

      // Individual ships fire torpedos based on wave progression
      // Wave 1: 1 torpedo at a time from swarm
      // Wave 3: Up to 2 torpedos at once
      // Wave 5+: Up to 3+ torpedos at once
      // Ships fire individually in waves, never all at once

      if (!flock.isRetiringNow() && flock.canFireTorpedo()) {
        const torpedo = flock.fireTorpedo(shipPosition)
        if (torpedo) {
          this.torpedos.push(torpedo)
          this.scene.add(torpedo.getMesh())

          // Play torpedo launch buzz — distinct per type
          this.soundManager.playTorpedo(torpedo.getTorpedoType())
        }
      }

      // Remove expired flocks
      if (flock.shouldRemove()) {
        this.scene.remove(flock.getMesh())
        this.alienFlocks.splice(i, 1)
      }
    }
    if (this.profilingEnabled) this.profileStats.alienUpdates = performance.now() - _profAlienStart

    // Wave-burst volleys: fire every wave-fire group every interval, all ships at once.
    // Bullets are fast, straight-line and non-lethal (see handleWaveBurstHit).
    for (const [swarmId, group] of this.waveFireGroups) {
      if (group.members.length === 0) {
        // Swarm expired - drop the stale entry.
        this.waveFireGroups.delete(swarmId)
        continue
      }
      if (group.fired) {
        group.members.length = 0
        continue
      }

      // Swarm centre - the volley is a 3-shot wall from the middle of the
      // formation, not a bullet per ship.
      let cx = 0
      let cy = 0
      for (const member of group.members) {
        const p = member.getPosition()
        cx += p.x
        cy += p.y
      }
      cx /= group.members.length
      cy /= group.members.length

      // Only while the formation is inside the camera view - the volley must
      // visibly come FROM the ships, so a swarm still inbound above the top
      // edge (or already flown off) does not get its shot.
      const halfViewX = this.viewportWidth / 2
      const halfViewY = this.viewportHeight / 2
      const cam = this.camera.position
      if (Math.abs(cx - cam.x) > halfViewX || Math.abs(cy - cam.y) > halfViewY) {
        group.members.length = 0
        continue
      }

      // One volley per swarm, for the lifetime of this wave.
      group.fired = true
      this.soundManager.playWaveBurst()

      // All three travel in ONE direction (parallel, never converging) and are
      // spread sideways instead of fanned, so the wall has gaps the player can
      // slip through. Speed is deliberately below a normal tracer: the volley
      // is meant to be read and dodged, not eaten.
      const aim = Math.atan2(shipPosition.y - cy, shipPosition.x - cx)
      // Bullet.activate() turns `rotation` into (sin -r, cos -r), so a world
      // aim angle a maps to rotation = a - PI/2. Same for every bullet -> parallel.
      const rotation = aim - Math.PI / 2
      // Perpendicular to the travel direction, for the sideways offset.
      const perpX = -Math.sin(aim)
      const perpY = Math.cos(aim)
      for (let s = 0; s < 3; s++) {
        const offset = (s - 1) * WAVE_BURST_SPACING
        this.waveBurstOrigin.set(cx + perpX * offset, cy + perpY * offset, 0)
        const bullet = this.bulletPool.acquire(this.waveBurstOrigin, rotation, 0xeeffff, 0, WAVE_BURST_SPEED)
        bullet.setWaveBurst(true)
        this.alienBullets.push(bullet)
        this.scene.add(bullet.getMesh())
      }
      group.members.length = 0
    }

    // Randomly spawn alien flocks (Galaga-style attacks)
    this.trySpawnAlienFlock(deltaTime)

    // Update boss
    if (this.boss && !this.boss.isDead()) {
      const bounds = this.getScreenBounds()
      const bossBullets = this.boss.update(deltaTime, shipPosition, bounds.width, bounds.height)
      
      // Add boss bullets to alien bullets
      for (const bullet of bossBullets) {
        this.alienBullets.push(bullet)
        this.scene.add(bullet.getMesh())
      }
      
      // Update boss shield position
      const shieldMesh = this.boss.getShieldMesh()
      if (shieldMesh) {
        this.boss.getPositionOut(shieldMesh.position)
      }
    } else if (this.boss && this.boss.isDead()) {
      // Boss is dead, remove it
      this.scene.remove(this.boss.getMesh())
      this.scene.remove(this.boss.getShieldMesh())
      
      // Big explosion effect with positional panning for boss death
      const bossPos = this.boss.getPosition()
      this.particleSystem.createExplosion(bossPos, 0xff0000, 100)
      this.cameraController.addShake('explosion', 1.5)
      this.hitStop.add(0.14)
      this.soundManager.playPositionalSfx('alienExplosion', bossPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)
      
      // Award points for boss kill
      const bossPoints = 1000 * this.ship.getScoreMultiplier()
      this.score += bossPoints
      
      // Spawn multiple power-ups
      for (let i = 0; i < 5; i++) {
        const angle = (i * Math.PI * 2) / 5
        const distance = 3 + Math.random() * 2
        const powerUpPosition = new THREE.Vector3(
          bossPos.x + Math.cos(angle) * distance,
          bossPos.y + Math.sin(angle) * distance,
          0
        )
        this.spawnPowerUp(powerUpPosition)
      }
      
      // Show notification
      this.hud.showPowerUpNotification(`💀 BOSS DEFEATED! +${bossPoints}`, '#ff0000', 3.0)
      
      this.boss = null
    }

    // Update player bullets
    const _profBulletsStart = this.profilingEnabled ? performance.now() : 0
    // Forward compaction (write index) instead of a reverse
    // loop with splice(i, 1): at 1k+ live bullets each expiry memmoved the
    // whole tail. Expired bullets go back to the pool exactly as before.
    const bullets = this.bullets
    let bulletWrite = 0
    for (let i = 0; i < bullets.length; i++) {
      const bullet = bullets[i]
      bullet.update(deltaTime, this.particleSystem)

      if (bullet.getAge() > bullet.getMaxAge()) {
        // Return to pool (mesh stays in scene, hidden): scene.remove + dispose
        // was the only remaining O(n) removal + GL resource churn on bullet expiry
        this.bulletPool.release(bullet)
        continue
      }

      this.physics.wrapScreen(bullet, bounds.width, bounds.height)
      bullets[bulletWrite++] = bullet
    }
    bullets.length = bulletWrite

    // Performance guard: cap live player bullets (drop oldest = closest to expiry)
    if (this.bullets.length > this.MAX_LIVE_BULLETS) {
      const dropCount = this.bullets.length - this.MAX_LIVE_BULLETS
      for (let i = 0; i < dropCount; i++) {
        this.bulletPool.release(this.bullets[i])
      }
      this.bullets.splice(0, dropCount)
    }

    // ── Bench: bullet-explosion detector (diagnoses unbounded bullet growth) ──
    if (this.benchRunner && this.bullets.length > 1500) {
      const w = window as unknown as { __BULLET_DIAG__?: any }
      if (!w.__BULLET_DIAG__) {
        w.__BULLET_DIAG__ = {
          first: performance.now(),
          samples: [] as { t: number, n: number, delta: number }[],
          snapshot: {
            len: this.bullets.length,
            unique: new Set(this.bullets).size,
            ages: this.bullets.slice(-3).map((b) => [Number(b.getAge().toFixed(2)), Number(b.getMaxAge().toFixed(2))]),
            sceneChildren: this.scene.children.length,
            pool: this.bulletPool ? ((this.bulletPool as { size?: () => number }).size?.() ?? -1) : -1,
          },
        }
      }
      const diag = w.__BULLET_DIAG__
      if (diag.samples.length < 120) {
        diag.samples.push({ t: Math.round(performance.now()), n: this.bullets.length, delta: Number(deltaTime.toFixed(3)) })
      }
    }

    // Update alien bullets (same forward-compaction as player bullets)
    const alienBullets = this.alienBullets
    let alienBulletWrite = 0
    for (let i = 0; i < alienBullets.length; i++) {
      const bullet = alienBullets[i]
      bullet.update(deltaTime, this.particleSystem)

      if (bullet.getAge() > bullet.getMaxAge()) {
        this.bulletPool.release(bullet)
        continue
      }

      this.physics.wrapScreen(bullet, bounds.width, bounds.height)
      alienBullets[alienBulletWrite++] = bullet
    }
    alienBullets.length = alienBulletWrite

    // Performance guard: cap live alien bullets (drop oldest)
    if (this.alienBullets.length > this.MAX_LIVE_ALIEN_BULLETS) {
      const dropCount = this.alienBullets.length - this.MAX_LIVE_ALIEN_BULLETS
      for (let i = 0; i < dropCount; i++) {
        this.bulletPool.release(this.alienBullets[i])
      }
      this.alienBullets.splice(0, dropCount)
    }

    // Update torpedos
    for (let i = this.torpedos.length - 1; i >= 0; i--) {
      const torpedo = this.torpedos[i]
      torpedo.update(deltaTime)

      if (torpedo.shouldRemove()) {
        this.torpedoPool.release(torpedo)
        this.torpedos.splice(i, 1)
        continue
      }

      this.physics.wrapScreen(torpedo, bounds.width, bounds.height)
    }

    // Update bombs
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const bomb = this.bombs[i]
      bomb.update(deltaTime)

      // Check if bomb should explode
      if (bomb.shouldExplode()) {
        this.explodeBomb(bomb, i)
      } else {
        this.physics.wrapScreen(bomb, bounds.width, bounds.height)
      }
    }

    // Update homing missiles
    for (let i = this.homingMissiles.length - 1; i >= 0; i--) {
      const missile = this.homingMissiles[i]
      missile.update(deltaTime, this.particleSystem)

      if (missile.hasExpired()) {
        this.homingMissilePool.release(missile)
        this.homingMissiles.splice(i, 1)
        continue
      }

      this.physics.wrapScreen(missile, bounds.width, bounds.height)
    }

    // Update black holes
    for (let i = this.blackholes.length - 1; i >= 0; i--) {
      const blackhole = this.blackholes[i]
      blackhole.update(deltaTime)

      if (blackhole.hasExpired()) {
        this.blackHolePool.release(blackhole)
        this.blackholes.splice(i, 1)
        continue
      }

      // Apply gravitational pull to asteroids - USE SPATIAL GRID
      const attractionRadius = blackhole.getAttractionRadius()
      // Cached: read repeatedly below and by mergeAsteroid(), which only copies it.
      const blackholePos = blackhole.getPositionOut(this.cachedBlackHolePos)

      // Use spatial grid to find asteroids in range instead of iterating all
      const nearbyAsteroids = this.spatialGrid.getInRegion(
        blackholePos.x - attractionRadius,
        blackholePos.y - attractionRadius,
        blackholePos.x + attractionRadius,
        blackholePos.y + attractionRadius
      )

      for (const entity of nearbyAsteroids) {
        if (entity.getType() !== 'asteroid') continue

        const asteroid = entity as Asteroid
        const asteroidPos = asteroid.getPositionOut(this.cachedEntityPosition)
        const distance = asteroidPos.distanceTo(blackholePos)

        if (distance < attractionRadius) {
          // Pull asteroid towards black hole (reuse cached vector)
          this.cachedBlackHoleDirection
            .subVectors(blackholePos, asteroidPos)
            .normalize()

          // Stronger pull when closer (inverse square law)
          const pullStrength = Math.pow(1 - (distance / attractionRadius), 2) * 50.0

          // Get current velocity, add pull force, and set back (reuse cached vector)
          const currentVel = asteroid.getVelocityOut(this.cachedEntityVelocity)
          this.cachedBlackHolePullForce
            .copy(this.cachedBlackHoleDirection)
            .multiplyScalar(pullStrength * deltaTime)
          asteroid.setVelocity(currentVel.add(this.cachedBlackHolePullForce))

          // Shrink asteroid as it gets closer to black hole
          // Scale from 1.0 (at attraction radius) to 0.1 (at center)
          const shrinkFactor = Math.max(0.1, distance / attractionRadius)
          const mesh = asteroid.getMesh()

          // Get target scale from userData or store it if not present
          if (!mesh.userData.originalScale) {
            mesh.userData.originalScale = mesh.scale.clone()
          }

          const originalScale = mesh.userData.originalScale as THREE.Vector3
          mesh.scale.set(
            originalScale.x * shrinkFactor,
            originalScale.y * shrinkFactor,
            originalScale.z * shrinkFactor
          )
        } else {
          // Restore original scale if outside attraction radius
          const mesh = asteroid.getMesh()
          if (mesh.userData.originalScale) {
            const originalScale = mesh.userData.originalScale as THREE.Vector3
            mesh.scale.copy(originalScale)
            delete mesh.userData.originalScale
          }
        }
      }

      // Check for asteroid merging (small asteroids within black hole) - USE SPATIAL GRID
      const mergeRadius = blackhole.getRadius()
      const nearbyForMerge = this.spatialGrid.getInRegion(
        blackholePos.x - mergeRadius,
        blackholePos.y - mergeRadius,
        blackholePos.x + mergeRadius,
        blackholePos.y + mergeRadius
      )

      for (const entity of nearbyForMerge) {
        if (entity.getType() !== 'asteroid') continue

        const asteroid = entity as Asteroid
        // Skip if asteroid is dying (playing death animation)
        if (asteroid.isDyingNow()) {
          continue
        }
        const distance = asteroid.getPositionOut(this.cachedEntityPosition).distanceTo(blackholePos)

        if (distance < mergeRadius) {
          // Merge small asteroids into larger ones
          this.mergeAsteroid(asteroid, this.asteroids.indexOf(asteroid), blackholePos)
        }
      }
    }
    if (this.profilingEnabled) this.profileStats.bulletUpdates = performance.now() - _profBulletsStart

    // Update particle system
    if (spinMarks) {
      performance.mark('u4')
      this.recordMark('u4', performance.now())
    }
    this.particleSystem.update(deltaTime)

    // Update animated starfield
    this.visualEffects.updateStarfield(deltaTime)

    // Update screen flash overlay (managed by VisualEffects)
    this.visualEffects.updateFlash()
    // Update flash lights (light pool)
    this.lightPool.update(deltaTime)

    // Check if we should spawn a helper alien (when few small asteroids remain)
    this.checkForHelperAlienSpawn()

    // Update dynamic music intensity based on danger level
    const totalEnemies = this.aliens.length + this.alienFlocks.length + (this.boss && !this.boss.isDead() ? 1 : 0)
    const maxDanger = 3.0
    this.soundManager.updateMusicIntensity(Math.min(totalEnemies / maxDanger, 1.0))

    // Populate spatial grid with all entities for efficient collision detection
    const _profGridStart = this.profilingEnabled ? performance.now() : 0
    if (spinMarks) {
      performance.mark('u5')
      this.recordMark('u5', performance.now())
    }
    this.updateSpatialGrid()
    if (this.profilingEnabled) this.profileStats.spatialGridRebuild = performance.now() - _profGridStart

    // Shield is an active repelling field: push rocks away before collisions resolve
    this.applyShieldRepulsion()

    // Check collisions (now using spatial grid)
    const _profCollisionStart = this.profilingEnabled ? performance.now() : 0
    if (spinMarks) {
      performance.mark('u6')
      this.recordMark('u6', performance.now())
    }
    this.checkCollisions()
    if (this.profilingEnabled) this.profileStats.collisionDetection = performance.now() - _profCollisionStart

    // Update HUD with active power-ups and asteroids count
    if (!this.benchNoHud) {
      this.hud.update(this.score, this.lives, this.wave, this.asteroids.length)

      // Refresh the snapshot at 10 Hz: getActivePowerUps() allocates a Map and
      // one object per effect, while the HUD repaints its DOM at most every
      // 100 ms anyway. Picking up a power-up forces a refresh next frame.
      this.activeEffectsRefreshTimer += deltaTime
      if (this.activeEffectsRefreshTimer >= 0.1) {
        this.activeEffectsRefreshTimer = 0
        this.cachedActiveEffects = this.ship.getActivePowerUps()
      }
      this.hud.updateActiveEffects(this.cachedActiveEffects)

      // Update boss health bar if boss is alive
      if (this.boss && !this.boss.isDead()) {
        this.hud.updateBossHealth(
          this.boss.getCurrentHealth(),
          this.boss.getMaxHealth(),
          this.boss.getPhase(),
          this.boss.getShieldHits(),
          this.boss.hasShieldActive()
        )
      } else {
        this.hud.updateBossHealth(0, 0, 0, 0, false) // Hide boss health bar
      }
    }

    // Check if all asteroids are destroyed (including those in death animation)
    this.waveManager.checkForLevelCompletion()
  }

  /**
   * Check if all asteroids are destroyed and proceed to next level
   * This handles cases where asteroids are in death animation but not yet removed
   */
  /**
   * Print performance profiling stats to console (toggled with F2)
   */
  private printProfileStats(frameCount: number, elapsedSeconds: number) {
    const fps = frameCount / elapsedSeconds
    const s = this.profileStats

    // Capture current entity counts
    s.asteroids = this.asteroids.length
    s.aliens = this.aliens.length
    s.flocks = this.alienFlocks.length
    s.bullets = this.bullets.length
    s.alienBullets = this.alienBullets.length
    s.torpedos = this.torpedos.length

    const phaseTotal = (s.asteroidUpdates + s.alienUpdates + s.collisionDetection + s.spatialGridRebuild + s.bulletUpdates)
    const otherTime = Math.max(0, s.totalUpdate - phaseTotal)

    console.group(`📊 Performance Profile (${elapsedSeconds.toFixed(1)}s window)`)
    console.log(`FPS: ${fps.toFixed(1)} | Frames: ${frameCount}`)
    console.log(`Total Update: ${s.totalUpdate.toFixed(2)}ms | Render: ${s.renderTime.toFixed(2)}ms`)
    console.log(`  Asteroids:   ${s.asteroidUpdates.toFixed(2)}ms (${s.asteroids} entities)`)
    console.log(`  Aliens/Flocks: ${s.alienUpdates.toFixed(2)}ms (${s.aliens + s.flocks} entities)`)
    console.log(`  Bullets/Projectiles: ${s.bulletUpdates.toFixed(2)}ms (${s.bullets + s.alienBullets + s.torpedos} entities)`)
    console.log(`  Spatial Grid: ${s.spatialGridRebuild.toFixed(2)}ms`)
    console.log(`  Collisions:   ${s.collisionDetection.toFixed(2)}ms`)
    console.log(`  Other:        ${otherTime.toFixed(2)}ms`)
    console.groupEnd()
  }

  private updateSpatialGrid() {
    // Clear and repopulate both grids each frame
    this.spatialGrid.clear()
    this.targetGrid.clear()

    // Single pass per entity list: every collision-relevant entity goes into
    // the broad grid, and everything a projectile can hit goes into the target
    // grid. (Was two forEach passes per list = 10 closures + double iteration
    // every frame.) Player bullets are NOT inserted: nothing queries them as
    // targets — their collisions are driven by the bullet loop against the
    // targetGrid. With full weapon stacks a 1200-bullet cluster near the ship
    // would otherwise make every nearby query walk thousands of slots.
    const asteroids = this.asteroids
    for (let i = 0; i < asteroids.length; i++) {
      this.spatialGrid.insert(asteroids[i])
      this.targetGrid.insert(asteroids[i])
    }
    const aliens = this.aliens
    for (let i = 0; i < aliens.length; i++) {
      this.spatialGrid.insert(aliens[i])
      this.targetGrid.insert(aliens[i])
    }
    const flocks = this.alienFlocks
    for (let i = 0; i < flocks.length; i++) {
      this.spatialGrid.insert(flocks[i])
      this.targetGrid.insert(flocks[i])
    }
    const torpedos = this.torpedos
    for (let i = 0; i < torpedos.length; i++) {
      this.spatialGrid.insert(torpedos[i])
      this.targetGrid.insert(torpedos[i])
    }
    const missiles = this.homingMissiles
    for (let i = 0; i < missiles.length; i++) {
      this.spatialGrid.insert(missiles[i])
    }

    // Ship needs to be in grid for ship-entity collisions
    this.spatialGrid.insert(this.ship)

    // Boss needs to be in grid for collisions (and in target grid: projectiles
    // can hit it)
    const boss = this.boss
    if (boss && !boss.isDead()) {
      this.spatialGrid.insert(boss)
      this.targetGrid.insert(boss)
    }

    // Rotating weapon arms (if active)
    const weaponSystem = this.ship.getRotatingWeaponSystem()
    if (weaponSystem) {
      const arms = weaponSystem.getArms()
      for (let i = 0; i < arms.length; i++) {
        this.spatialGrid.insert(arms[i])
      }
    }
  }


  // ── Benchmark hooks (src/asteroids/bench) ──────────────────────────────
  // Intentionally public; only exercised when running ?bench=<scenario>.

  public setBenchInput(input: ShipInput | null): void {
    this.benchInput = input
  }

  // Stop the rAF loop entirely (benchmark done): frees the main thread so
  // the driver's CDP evaluate can run and collect the report.
  public stopBenchLoop(): void {
    this.benchLoopStopped = true
  }

  public benchSetWave(wave: number): void {
    this.wave = wave
  }

  public benchSetLives(lives: number): void {
    this.lives = lives
  }

  public benchResetField(): void {
    this.clearLevel()
    for (let i = this.torpedos.length - 1; i >= 0; i--) this.torpedoPool.release(this.torpedos[i])
    this.torpedos = []
    for (let i = this.bombs.length - 1; i >= 0; i--) this.bombPool.release(this.bombs[i])
    this.bombs = []
    for (let i = this.homingMissiles.length - 1; i >= 0; i--) this.homingMissilePool.release(this.homingMissiles[i])
    this.homingMissiles = []
    for (let i = this.blackholes.length - 1; i >= 0; i--) this.blackHolePool.release(this.blackholes[i])
    this.blackholes = []
    this.particleSystem.clear()
    this.progressingToNextLevel = false
  }

  public benchSpawnAsteroid(size: AsteroidSize): void {
    const bounds = this.getScreenBounds()
    const position = new THREE.Vector3(
      (Math.random() - 0.5) * (bounds.width - 6),
      (Math.random() - 0.5) * (bounds.height - 6),
      0
    )
    if (position.distanceTo(this.ship.getPosition()) < 8) {
      position.x += 12
    }
    const asteroid = new Asteroid(size, position, this.wave, false)
    this.asteroids.push(asteroid)
    this.scene.add(asteroid.getMesh())
  }

  public benchSpawnAlien(): void {
    const bounds = this.getScreenBounds()
    const side = Math.floor(Math.random() * 4)
    let x: number
    let y: number
    switch (side) {
      case 0:
        x = (Math.random() - 0.5) * bounds.width
        y = bounds.top + 1
        break
      case 1:
        x = (Math.random() - 0.5) * bounds.width
        y = bounds.bottom - 1
        break
      case 2:
        x = bounds.left + 1
        y = (Math.random() - 0.5) * bounds.height
        break
      default:
        x = bounds.right - 1
        y = (Math.random() - 0.5) * bounds.height
        break
    }
    const alien = new AlienShip(new THREE.Vector3(x, y, 0), Math.min(10, 1 + Math.floor(this.wave / 2)))
    this.aliens.push(alien)
    this.scene.add(alien.getMesh())
  }

  public benchSpawnFlock(type: SwarmType, size: number, pattern: FlockPattern): void {
    const bounds = this.getScreenBounds()
    const baseX = (Math.random() - 0.5) * bounds.width * 0.6
    const baseY = bounds.top + 8
    const swarmId = this.nextSwarmId++
    for (let i = 0; i < size; i++) {
      const offset = this.calculateFormationOffset(i, size, 'line', 0)
      const pos = new THREE.Vector3(baseX + offset.x, baseY + offset.y, 0)
      const flock = new AlienFlock(pattern, type, pos, size, this.wave, i, swarmId)
      flock.setBulletPool(this.bulletPool)
      flock.setTorpedoPool(this.torpedoPool)
      this.alienFlocks.push(flock)
      this.scene.add(flock.getMesh())
    }
  }

  public benchSpawnTorpedo(): void {
    const bounds = this.getScreenBounds()
    const pos = new THREE.Vector3((Math.random() - 0.5) * bounds.width, bounds.top + 1, 0)
    const torpedo = this.torpedoPool.acquire(pos, this.ship.getPosition(), 0xff3300, 'deadly')
    this.torpedos.push(torpedo)
    this.scene.add(torpedo.getMesh())
  }

  public benchSpawnMissile(): void {
    const bounds = this.getScreenBounds()
    const pos = new THREE.Vector3(
      (Math.random() - 0.5) * (bounds.width - 10),
      (Math.random() - 0.5) * (bounds.height - 10),
      0
    )
    const missile = this.homingMissilePool.acquire(pos, Math.random() * Math.PI * 2, this.ship.getPosition())
    this.homingMissiles.push(missile)
    this.scene.add(missile.getMesh())
  }

  public benchSpawnBoss(): void {
    if (this.boss && !this.boss.isDead()) return
    if (this.boss) {
      this.scene.remove(this.boss.getMesh())
      this.scene.remove(this.boss.getShieldMesh())
    }
    this.spawnBoss()
  }

  public benchExplosion(particleCount: number): void {
    const bounds = this.getScreenBounds()
    const pos = new THREE.Vector3(
      (Math.random() - 0.5) * bounds.width,
      (Math.random() - 0.5) * bounds.height,
      0
    )
    this.particleSystem.createExplosion(pos, 0xff5500, particleCount)
  }

  public benchApplyPowerups(kinds: BenchPowerupKind[]): void {
    const duration = 600 // covers the whole bench run
    for (const kind of kinds) {
      switch (kind) {
        case 'rapid':
          this.ship.activateRapidFire(duration)
          break
        case 'spread':
          this.ship.activateSpreadShot(duration)
          break
        case 'longRange':
          this.ship.activateLongRange(duration)
          break
        case 'shield':
          this.ship.activateTimedShield(duration, 15, this.scene)
          break
        case 'multiplier':
          this.ship.activateScoreMultiplier(duration)
          break
        case 'rotating':
          this.ship.activateRotatingWeapon(duration, this.scene, 3)
          break
        case 'rearFire':
          for (let i = 0; i < 3; i++) this.ship.addBuildup('rearFire')
          break
      }
    }
  }

  public benchState(): BenchStateCounts {
    return {
      boss: !!(this.boss && !this.boss.isDead()),
      asteroids: this.asteroids.length,
      aliens: this.aliens.length,
      flocks: this.alienFlocks.length,
      bullets: this.bullets.length,
      alienBullets: this.alienBullets.length,
      torpedoes: this.torpedos.length,
      missiles: this.homingMissiles.length,
      particles: this.particleSystem.getParticleCount(),
      lights: this.lightPool.getActiveCount(),
      sceneChildren: this.scene.children.length,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    }
  }

  private checkCollisions() {
    // Rebuild entity-to-index maps for O(1) lookups (avoid indexOf O(n) calls).
    // The Maps are persistent fields; clear() reuses their storage.
    const asteroidMap = this.asteroidMap
    asteroidMap.clear()
    for (let i = 0; i < this.asteroids.length; i++) {
      asteroidMap.set(this.asteroids[i], i)
    }
    const alienMap = this.alienMap
    alienMap.clear()
    for (let i = 0; i < this.aliens.length; i++) {
      alienMap.set(this.aliens[i], i)
    }
    const flockMap = this.flockMap
    flockMap.clear()
    for (let i = 0; i < this.alienFlocks.length; i++) {
      flockMap.set(this.alienFlocks[i], i)
    }
    const torpedoMap = this.torpedoMap
    torpedoMap.clear()
    for (let i = 0; i < this.torpedos.length; i++) {
      torpedoMap.set(this.torpedos[i], i)
    }

    // Ship collisions - USE SPATIAL GRID
    const nearbyShip = this.spatialGrid.getNearby(this.ship)
    for (const entity of nearbyShip) {
      if (entity === this.ship) continue

      // Check ship-asteroid collisions
      if (entity.getType() === 'asteroid') {
        const asteroid = entity as Asteroid
        const asteroidIndex = asteroidMap.get(asteroid)
        if (asteroidIndex !== undefined) {
          // Skip collision if asteroid is dying (playing death animation)
          if (asteroid.isDyingNow && asteroid.isDyingNow()) {
            continue
          }
          if (this.collision.checkCollision(this.ship, entity)) {
            this.handleShipAsteroidCollision(asteroid, asteroidIndex)
            break // Ship can only collide with one asteroid per frame
          }
        }
      }

      // Check ship-flock collisions
      if (entity.getType() === 'flock') {
        const flock = entity as AlienFlock
        const flockIndex = flockMap.get(flock)
        if (flockIndex !== undefined && flockIndex < this.alienFlocks.length) {
          if (this.alienFlocks[flockIndex] !== flock) continue
          if (this.collision.checkCollision(this.ship, entity)) {
            this.handleShipFlockCollision(flock, flockIndex)
          }
        }
      }

      // Check ship-alien collisions: aliens nudge the player's ship, never
      // deal damage or cost a life - a push, not a hit.
      if (entity.getType() === 'alien') {
        const alien = entity as AlienShip
        if (this.collision.checkCollision(this.ship, entity)) {
          this.handleAlienShipCollision(alien)
        }
      }

      // Check ship-torpedo collisions
      if (entity.getType() === 'torpedo') {
        const torpedo = entity as Torpedo
        const torpedoIndex = torpedoMap.get(torpedo)
        if (torpedoIndex !== undefined && torpedoIndex < this.torpedos.length) {
          if (this.torpedos[torpedoIndex] !== torpedo) continue
          if (this.collision.checkCollision(this.ship, entity)) {
            this.handleShipTorpedoCollision(torpedo, torpedoIndex)
          }
        }
      }
    }
    
    // Check ship-boss collision
    if (this.boss && !this.boss.isDead() && this.collision.checkCollision(this.ship, this.boss)) {
      this.handleShipBossCollision()
    }

    // Wave-burst projectiles vs ship: debuffs, never a life lost
    for (let i = this.alienBullets.length - 1; i >= 0; i--) {
      const bullet = this.alienBullets[i]
      if (!bullet.isWaveBurst()) continue
      if (this.collision.checkCollision(this.ship, bullet)) {
        this.handleWaveBurstHit(bullet, i)
      }
    }

    // Torpedo-asteroid collisions (torpedos destroy asteroids) - USE SPATIAL GRID
    for (let i = this.torpedos.length - 1; i >= 0; i--) {
      const torpedo = this.torpedos[i]
      const nearby = this.targetGrid.getNearby(torpedo)
      // Write-only flag: nothing reads it, so a torpedo can still hit twice in
      // one frame. Left in place, it marks where the break should go.
      let _torpedoHit = false

      for (const entity of nearby) {
        if (entity === torpedo) continue

        if (entity.getType() === 'asteroid') {
          const asteroid = entity as Asteroid
          const asteroidIndex = asteroidMap.get(asteroid)
          if (asteroidIndex !== undefined && asteroidIndex < this.asteroids.length) {
            // Verify the asteroid is still at the expected index (index may be stale after removals)
            if (this.asteroids[asteroidIndex] !== asteroid) continue
            // Skip collision if asteroid is dying (playing death animation)
            if (asteroid.isDyingNow()) {
              continue
            }
            if (this.collision.checkCollision(torpedo, asteroid)) {
              this.handleTorpedoAsteroidCollision(torpedo, asteroid, i, asteroidIndex)
              _torpedoHit = true
              break
            }
          }
        }
      }
    }

    // Bullet collisions - USE SPATIAL GRID FOR MASSIVE PERFORMANCE BOOST
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const bullet = this.bullets[i]
      // Target grid: non-projectiles only. The full grid would make each
      // bullet iterate over every other live bullet (O(n²) at high counts).
      const nearby = this.targetGrid.getNearby(bullet)
      let bulletHit = false

      // Check diamonds (rare bonus rocks: one bullet bursts them into power-ups)
      for (let d = this.diamonds.length - 1; d >= 0; d--) {
        const diamond = this.diamonds[d]
        if (this.collision.checkCollision(bullet, diamond)) {
          this.bulletPool.release(bullet)
          this.bullets.splice(i, 1)
          this.handleDiamondHit(diamond, d)
          bulletHit = true
          break
        }
      }
      if (bulletHit) continue

      // Check bullet against nearby asteroids only
      for (const entity of nearby) {
        if (entity === bullet) continue

        // Check asteroids (use pre-built map for O(1) lookup)
        if (entity.getType() === 'asteroid') {
          const asteroid = entity as Asteroid
          const asteroidIndex = asteroidMap.get(asteroid)
          if (asteroidIndex !== undefined && asteroidIndex < this.asteroids.length) {
            // Verify the asteroid is still at the expected index (index may be stale)
            if (this.asteroids[asteroidIndex] !== asteroid) continue
            // Skip collision if asteroid is dying (playing death animation)
            if (asteroid.isDyingNow && asteroid.isDyingNow()) {
              continue
            }
            if (this.collision.checkCollision(bullet, entity)) {
              this.handleBulletAsteroidCollision(bullet, asteroid, i, asteroidIndex)
              bulletHit = true
              break
            }
          }
        }

        if (bulletHit) break

        // Check aliens (use pre-built map for O(1) lookup)
        if (entity.getType() === 'alien') {
          const alien = entity as AlienShip
          const alienIndex = alienMap.get(alien)
          if (alienIndex !== undefined && alienIndex < this.aliens.length) {
            if (this.aliens[alienIndex] !== alien) continue
            if (this.collision.checkCollision(bullet, entity)) {
              this.handleBulletAlienCollision(bullet, alien, i, alienIndex)
              bulletHit = true
              break
            }
          }
        }

        if (bulletHit) break

        // Check flocks (use pre-built map for O(1) lookup)
        if (entity.getType() === 'flock') {
          const flock = entity as AlienFlock
          const flockIndex = flockMap.get(flock)
          if (flockIndex !== undefined && flockIndex < this.alienFlocks.length) {
            if (this.alienFlocks[flockIndex] !== flock) continue
            if (this.collision.checkCollision(bullet, entity)) {
              this.handleBulletFlockCollision(bullet, flock, i, flockIndex)
              bulletHit = true
              break
            }
          }
        }

        if (bulletHit) break

        // Check torpedos (use pre-built map for O(1) lookup)
        if (entity.getType() === 'torpedo') {
          const torpedo = entity as Torpedo
          const torpedoIndex = torpedoMap.get(torpedo)
          if (torpedoIndex !== undefined && torpedoIndex < this.torpedos.length) {
            if (this.torpedos[torpedoIndex] !== torpedo) continue
            if (this.collision.checkCollision(bullet, entity)) {
              this.handleBulletTorpedoCollision(bullet, torpedo, i, torpedoIndex)
              bulletHit = true
              break
            }
          }
        }

        if (bulletHit) break
      }
      
      // Check boss collision (separate check since boss is not in entity arrays)
      if (!bulletHit && this.boss && !this.boss.isDead()) {
        if (this.collision.checkCollision(bullet, this.boss)) {
          this.handleBulletBossCollision(bullet, i)
          bulletHit = true
        }
      }
    }

    // Alien-asteroid collisions (alien pushes rocks toward player) - USE SPATIAL GRID
    for (let i = this.aliens.length - 1; i >= 0; i--) {
      const alien = this.aliens[i]
      const nearby = this.spatialGrid.getNearby(alien)
      
      for (const entity of nearby) {
        if (entity === alien) continue

        if (entity.getType() === 'asteroid') {
          const asteroid = entity as Asteroid
          const asteroidIndex = asteroidMap.get(asteroid)
          if (asteroidIndex !== undefined && asteroidIndex < this.asteroids.length) {
            // Verify asteroid is still at expected index
            if (this.asteroids[asteroidIndex] !== asteroid) continue
            // Skip collision if asteroid is dying
            if (asteroid.isDyingNow()) continue
            
            if (this.collision.checkCollision(alien, asteroid)) {
              this.handleAlienAsteroidCollision(alien, asteroid)
              break
            }
          }
        }
      }
    }

    // Flock-asteroid collisions (swarms crash into rocks) - USE SPATIAL GRID
    for (let i = this.alienFlocks.length - 1; i >= 0; i--) {
      const flock = this.alienFlocks[i]
      const nearby = this.targetGrid.getNearby(flock)
      
      for (const entity of nearby) {
        if (entity === flock) continue

        if (entity.getType() === 'asteroid') {
          const asteroid = entity as Asteroid
          const asteroidIndex = asteroidMap.get(asteroid)
          if (asteroidIndex !== undefined && asteroidIndex < this.asteroids.length) {
            // Verify asteroid is still at expected index
            if (this.asteroids[asteroidIndex] !== asteroid) continue
            // Skip collision if asteroid is dying
            if (asteroid.isDyingNow()) continue
            
            if (this.collision.checkCollision(flock, asteroid)) {
              this.handleFlockAsteroidCollision(flock, i, asteroid)
              break
            }
          }
        }
      }
    }

    // Homing missile collisions - USE SPATIAL GRID
    for (let i = this.homingMissiles.length - 1; i >= 0; i--) {
      const missile = this.homingMissiles[i]
      const nearby = this.targetGrid.getNearby(missile)
      let missileHit = false

      for (const entity of nearby) {
        if (entity === missile) continue

        // Check against asteroids (use pre-built map for O(1) lookup)
        if (entity.getType() === 'asteroid') {
          const asteroid = entity as Asteroid
          const asteroidIndex = asteroidMap.get(asteroid)
          if (asteroidIndex !== undefined && asteroidIndex < this.asteroids.length) {
            // Verify asteroid is still at expected index
            if (this.asteroids[asteroidIndex] !== asteroid) continue
            // A collapsing rock is a ghost: no second missile may split it again
            if (asteroid.isDyingNow()) continue
            if (this.collision.checkCollision(missile, asteroid)) {
              this.handleMissileAsteroidCollision(missile, asteroid, i, asteroidIndex)
              missileHit = true
              break
            }
          }
        }

        if (missileHit) break

        // Check against aliens (use pre-built map for O(1) lookup)
        if (entity.getType() === 'alien') {
          const alien = entity as AlienShip
          const alienIndex = alienMap.get(alien)
          if (alienIndex !== undefined && alienIndex < this.aliens.length) {
            if (this.aliens[alienIndex] !== alien) continue
            if (this.collision.checkCollision(missile, alien)) {
              this.handleMissileAlienCollision(missile, alien, i, alienIndex)
              missileHit = true
              break
            }
          }
        }

        if (missileHit) break

        // Check against flocks (use pre-built map for O(1) lookup)
        if (entity.getType() === 'flock') {
          const flock = entity as AlienFlock
          const flockIndex = flockMap.get(flock)
          if (flockIndex !== undefined && flockIndex < this.alienFlocks.length) {
            if (this.alienFlocks[flockIndex] !== flock) continue
            if (this.collision.checkCollision(missile, flock)) {
              this.handleMissileFlockCollision(missile, flock, i, flockIndex)
              missileHit = true
              break
            }
          }
        }

        if (missileHit) break
      }
    }

    // Ship-diamond collisions (ship collects a diamond -> bursts into power-ups)
    for (let i = this.diamonds.length - 1; i >= 0; i--) {
      const diamond = this.diamonds[i]
      if (this.collision.checkCollision(this.ship, diamond)) {
        this.handleDiamondHit(diamond, i)
      }
    }

    // Ship-powerup collisions
    for (let i = this.powerUps.length - 1; i >= 0; i--) {
      const powerUp = this.powerUps[i]
      if (this.collision.checkCollision(this.ship, powerUp)) {
        this.handlePowerUpCollection(powerUp, i)
      }
    }

    // Asteroid-powerup collisions (asteroids push powerups around)
    for (let i = this.powerUps.length - 1; i >= 0; i--) {
      const powerUp = this.powerUps[i]
      for (let j = this.asteroids.length - 1; j >= 0; j--) {
        const asteroid = this.asteroids[j]
        // Skip collision if asteroid is dying (playing death animation)
        if (asteroid.isDyingNow()) {
          continue
        }
        if (this.collision.checkCollision(powerUp, asteroid)) {
          // Use proper elastic collision handling for separation
          this.collision.handleElasticCollision(powerUp, asteroid, 0.3) // Lower restitution for gentler separation
          break // Only handle collision with one asteroid per frame
        }
      }
    }

    // Ship-buildup collisions
    for (let i = this.buildups.length - 1; i >= 0; i--) {
      const buildup = this.buildups[i]
      if (this.collision.checkCollision(this.ship, buildup)) {
        this.handleBuildupCollection(buildup, i)
      }
    }

    // Asteroid-buildup collisions (asteroids push buildups around)
    for (let i = this.buildups.length - 1; i >= 0; i--) {
      const buildup = this.buildups[i]
      for (let j = this.asteroids.length - 1; j >= 0; j--) {
        const asteroid = this.asteroids[j]
        // Skip collision if asteroid is dying (playing death animation)
        if (asteroid.isDyingNow()) {
          continue
        }
        if (this.collision.checkCollision(buildup, asteroid)) {
          // Push buildup based on asteroid's velocity
          const asteroidVelocity = asteroid.getVelocity()
          buildup.applyPushForce(asteroidVelocity, 0.4) // 40% of asteroid velocity
          break // Only push by one asteroid per frame
        }
      }
    }

    // Rotating weapon collisions with asteroids and aliens
    const weaponSystem = this.ship.getRotatingWeaponSystem()
    if (weaponSystem) {
      const arms = weaponSystem.getArms()

      // Weapon arms vs asteroids
      for (let armIndex = arms.length - 1; armIndex >= 0; armIndex--) {
        const arm = arms[armIndex]
        let armDestroyed = false

        // Check collision with asteroids
        for (let i = this.asteroids.length - 1; i >= 0; i--) {
          const asteroid = this.asteroids[i]
          // Skip collision if asteroid is dying (playing death animation)
          if (asteroid.isDyingNow()) {
            continue
          }
          if (this.collision.checkCollision(arm, asteroid)) {
            this.handleWeaponArmAsteroidCollision(arm, asteroid, i, weaponSystem)
            armDestroyed = true
            break
          }
        }

        // Check collision with aliens if arm not already destroyed
        if (!armDestroyed) {
          for (let i = this.aliens.length - 1; i >= 0; i--) {
            const alien = this.aliens[i]
            if (this.collision.checkCollision(arm, alien)) {
              this.handleWeaponArmAlienCollision(arm, alien, i, weaponSystem)
              armDestroyed = true
              break
            }
          }
        }

        // Check collision with alien flocks if arm not already destroyed
        if (!armDestroyed) {
          for (let i = this.alienFlocks.length - 1; i >= 0; i--) {
            const flock = this.alienFlocks[i]
            if (this.collision.checkCollision(arm, flock)) {
              this.handleWeaponArmFlockCollision(arm, flock, i, weaponSystem)
              armDestroyed = true
              break
            }
          }
        }
      }
    }

    // Asteroid-to-asteroid collisions (elastic physics) - USE SPATIAL GRID
    // Use spatial grid to only check nearby asteroids instead of all pairs (O(n²) -> O(n))
    const checkedPairs = this.checkedPairKeys
    checkedPairs.clear()
    for (let i = 0; i < this.asteroids.length; i++) {
      const asteroidA = this.asteroids[i]
      // Skip if asteroid is dying
      if (asteroidA.isDyingNow()) continue

      const nearby = this.spatialGrid.getNearby(asteroidA)
      for (const entity of nearby) {
        // Only check other asteroids
        if (entity.getType() !== 'asteroid') continue
        const asteroidB = entity as Asteroid
        if (asteroidB === asteroidA || asteroidB.isDyingNow()) continue

        // O(1) membership via the index map (was an O(n) Array.includes per candidate)
        const asteroidBIndex = asteroidMap.get(asteroidB)
        if (asteroidBIndex === undefined) continue // not in the asteroid list

        // Create unique numeric pair key to avoid checking same pair twice.
        // min*4096+max needs no string allocation (max index << 4096).
        const pairKey = (i < asteroidBIndex ? i * 4096 + asteroidBIndex : asteroidBIndex * 4096 + i)

        if (checkedPairs.has(pairKey)) continue
        checkedPairs.add(pairKey)

        if (this.collision.checkCollision(asteroidA, asteroidB)) {
          // Apply elastic collision physics with moderate restitution
          // Restitution 0.5 = 50% energy retention (more dynamic, interesting collisions)
          this.collision.handleElasticCollision(asteroidA, asteroidB, 0.5)
        }
      }
    }
  }
  
  private handlePowerUpCollection(powerUp: PowerUp, index: number) {
    // Remove power-up from scene and array (including ring)
    powerUp.collect()
    this.powerUps.splice(index, 1)

    // A timed effect (may) have just been added: refresh the HUD snapshot on the
    // next frame instead of waiting for the 10 Hz tick, so the bar appears at once.
    this.activeEffectsRefreshTimer = 0.1

    // Power-up duration stays constant - don't punish players at high waves!
    const baseDuration = 10
    const durationPenalty = 0 // No penalty - more power-ups is enough challenge
    const duration = baseDuration // Always 10 seconds

    // Apply power-up effect based on type
    const type = powerUp.getPowerUpType()
    const t = this.i18n.getTranslations()
    switch (type) {
      case 'rapid':
        this.ship.activateRapidFire(duration)
        const rapidLevel = this.ship.getPowerUpLevel('rapidFire')
        this.hud.showPowerUpNotification(`⚡ ${t.powerups.rapidFire}${rapidLevel > 1 ? ` x${rapidLevel}` : ''}!`, '#ff00ff')
        this.soundManager.playPowerUpSmall()
        this.particleSystem.createExplosion(powerUp.getPosition(), 0xff00ff, 15)
        break
      case 'spread':
        this.ship.activateSpreadShot(duration)
        const spreadLevel = this.ship.getPowerUpLevel('spreadShot')
        this.hud.showPowerUpNotification(`🔫 ${t.powerups.spreadShot}${spreadLevel > 1 ? ` x${spreadLevel}` : ''}!`, '#00ff00')
        this.soundManager.playPowerUpSmall()
        this.particleSystem.createExplosion(powerUp.getPosition(), 0x00ff00, 15)
        break
      case 'bomb':
        // Activate bomb powerup on ship to track level
        this.ship.activateBomb(duration)
        this.launchCascadingBomb()
        const bombLevel = this.ship.getBombLevel()
        this.hud.showPowerUpNotification(`💣 ${t.powerups.cascadingBomb}${bombLevel > 1 ? ` x${bombLevel}` : ''}!`, '#ff0000', 1.5)
        this.soundManager.playPowerUpBig()
        this.particleSystem.createExplosion(powerUp.getPosition(), 0xff3300, 20)
        break
      case 'shield':
        // Shield duration also scales down
        const shieldDuration = Math.max(15 - durationPenalty * 1.5, 8) // Minimum 8 seconds
        this.ship.activateTimedShield(shieldDuration, 3, this.scene)
        const shieldHits = this.ship.getPowerUpHits('shield') || 3
        this.hud.showPowerUpNotification(`🛡️ ${t.powerups.shield} (${shieldHits} ${t.activeEffects.hits})!`, '#00ffff')
        this.soundManager.playPowerUpBig()
        this.particleSystem.createExplosion(powerUp.getPosition(), 0x00ffff, 15)
        break
      case 'life':
        this.lives++
        this.hud.showPowerUpNotification(`❤️ ${t.powerups.extraLife}!`, '#ff0000')
        this.soundManager.playPowerUpBig()
        this.particleSystem.createExplosion(powerUp.getPosition(), 0xff0000, 20)
        break
      case 'scoreMultiplier':
        // Score multiplier duration also scales down
        const multiplierDuration = Math.max(15 - durationPenalty * 1.5, 8)
        this.ship.activateScoreMultiplier(multiplierDuration)
        const multiplier = this.ship.getScoreMultiplier()
        this.hud.showPowerUpNotification(`★ ${multiplier}X ${t.powerups.score}!`, '#ffd700')
        this.soundManager.playPowerUpSmall()
        this.particleSystem.createExplosion(powerUp.getPosition(), 0xffd700, 15)
        break
      case 'longRange':
        this.ship.activateLongRange(duration)
        const longRangeLevel = this.ship.getLongRangeLevel()
        this.hud.showPowerUpNotification(`🎯 ${t.powerups.longRange}${longRangeLevel > 1 ? ` x${longRangeLevel}` : ''}!`, '#ff8800')
        this.soundManager.playPowerUpSmall()
        this.particleSystem.createExplosion(powerUp.getPosition(), 0xff8800, 15)
        break
      case 'rotatingWeapon':
        // Rotating weapon duration stays constant
        const weaponDuration = 12 // Always 12 seconds
        this.ship.activateRotatingWeapon(weaponDuration, this.scene, 3)
        const weaponSystem = this.ship.getRotatingWeaponSystem()
        const armCount = weaponSystem?.getArmCount() || 3
        this.hud.showPowerUpNotification(`⚡ ${t.powerups.rotatingBlades} (${armCount} ${t.units.arms})!`, '#ff6600')
        this.soundManager.playPowerUpBig()
        this.particleSystem.createExplosion(powerUp.getPosition(), 0xff6600, 20)
        break
      case 'laser':
        this.ship.activateLaser(duration)
        const laserLevel = this.ship.getLaserLevel()
        this.hud.showPowerUpNotification(`🔥 ${t.powerups.laser}${laserLevel > 1 ? ` x${laserLevel}` : ''}!`, '#00ffff', 1.5)
        this.soundManager.playPowerUpBig()
        this.particleSystem.createExplosion(powerUp.getPosition(), 0x00ffff, 20)
        this.soundManager.playLaserBeam()
        break
      case 'homingMissiles':
        this.launchHomingMissileBarrage()
        this.hud.showPowerUpNotification(`🚀 ${t.powerups.homingMissiles}!`, '#ff0033', 1.5)
        this.soundManager.playPowerUpBig()
        this.particleSystem.createExplosion(powerUp.getPosition(), 0xff0033, 25)
        break
      case 'blackhole':
        this.spawnBlackHole()
        this.hud.showPowerUpNotification(`🌀 ${t.powerups.blackHole}!`, '#4400ff', 2.0)
        this.soundManager.playPowerUpBig()
        this.particleSystem.createExplosion(powerUp.getPosition(), 0x4400ff, 30)
        break
    }

    this.cameraController.addShake('impact', 0.5)
  }

  private spawnBlackHole() {
    // Spawn black hole far from player
    const shipPos = this.ship.getPosition()
    const bounds = this.getScreenBounds()

    // Find position far from ship (opposite side of screen)
    let position: THREE.Vector3
    const attempts = 20
    let bestDistance = 0
    let bestPosition = new THREE.Vector3()

    for (let i = 0; i < attempts; i++) {
      const testPos = new THREE.Vector3(
        (Math.random() - 0.5) * bounds.width * 0.8,
        (Math.random() - 0.5) * bounds.height * 0.8,
        0
      )
      const distance = testPos.distanceTo(shipPos)
      if (distance > bestDistance) {
        bestDistance = distance
        bestPosition.copy(testPos)
      }
    }

    position = bestPosition

    const blackhole = this.blackHolePool.acquire(position)
    this.blackholes.push(blackhole)
    this.scene.add(blackhole.getMesh())

    // Play special blackhole sound
    this.soundManager.playBlackHole()
  }

  private launchCascadingBomb() {
    // Launch 4 initial bombs from ship position in different directions
    const shipPos = this.ship.getPosition()
    const numBombs = 4

    for (let i = 0; i < numBombs; i++) {
      const angle = (i / numBombs) * Math.PI * 2 + (Math.random() - 0.5) * 0.3
      const speed = 18 + Math.random() * 5 // 3x faster (was 7+2)
      const velocity = new THREE.Vector3(
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        0
      )

      const bomb = this.bombPool.acquire(shipPos.clone(), velocity, 0)
      this.bombs.push(bomb)
      this.scene.add(bomb.getMesh())
    }
  }

  private spawnRandomTestSwarm() {
    // Spawn an interceptor swarm for testing asteroid avoidance AI
    const allPatterns: FlockPattern[] = ['spiral', 'spiral-tight', 'spiral-wide', 'wave', 'dive-aggressive', 'pincer', 'circle-strafe', 'kamikaze']

    const randomType: SwarmType = 'interceptor' // Always spawn interceptor for testing
    const randomPattern = allPatterns[Math.floor(Math.random() * allPatterns.length)]
    const randomSize = Math.floor(Math.random() * 7) + 5 // 5-11 ships (interceptor formation size)

    // Assign unique swarm ID for this entire swarm
    const currentSwarmId = this.nextSwarmId++

    const bounds = this.getScreenBounds()

    // Spawn from random edge, far from player
    const side = Math.floor(Math.random() * 4)
    const farDistance = 12
    let spawnX: number, spawnY: number

    switch (side) {
      case 0: // Top
        spawnX = (Math.random() - 0.5) * bounds.width * 0.8
        spawnY = bounds.top + farDistance
        break
      case 1: // Bottom
        spawnX = (Math.random() - 0.5) * bounds.width * 0.8
        spawnY = bounds.bottom - farDistance
        break
      case 2: // Left
        spawnX = bounds.left - farDistance
        spawnY = (Math.random() - 0.5) * bounds.height * 0.8
        break
      case 3: // Right
      default:
        spawnX = bounds.right + farDistance
        spawnY = (Math.random() - 0.5) * bounds.height * 0.8
        break
    }

    // Choose random spawn formation
    const formations = ['spiral', 'arc', 'circle', 'v-formation', 'line', 'wave', 'lissajous', 'double-helix', 'diamond']
    const formation = formations[Math.floor(Math.random() * formations.length)]

    // Create swarm
    for (let i = 0; i < randomSize; i++) {
      const offset = this.calculateFormationOffset(i, randomSize, formation, side)
      const individualSpawnPos = new THREE.Vector3(
        spawnX + offset.x,
        spawnY + offset.y,
        0
      )

      const flock = new AlienFlock(randomPattern, randomType, individualSpawnPos, randomSize, this.wave, i, currentSwarmId)
      flock.setBulletPool(this.bulletPool)
      flock.setTorpedoPool(this.torpedoPool)
      this.alienFlocks.push(flock)
      this.scene.add(flock.getMesh())
    }

    // Play sound and show notification
    this.soundManager.playSwarmSound()
    this.hud.showPowerUpNotification(
      `🛸 TEST: INTERCEPTOR SWARM (${randomSize} ships, ${randomPattern})`,
      '#ffff00', // Yellow for interceptor
      2.0
    )
  }

  private launchHomingMissileBarrage() {
    // Launch 8 homing missiles from ship in a circular pattern
    const shipPos = this.ship.getPosition()
    const shipRotation = this.ship.getRotation()
    const numMissiles = 8
    // Scratch target: acquire() clones it inside activate() before the next
    // iteration overwrites it, so one vector serves all eight missiles.
    const targetPos = this.cachedEntityPosition

    for (let i = 0; i < numMissiles; i++) {
      // Target priority unchanged: aliens, then flocks, then asteroids.
      let target: THREE.Vector3 | undefined
      if (i < this.aliens.length) {
        target = this.aliens[i].getPositionOut(targetPos)
      } else if (i - this.aliens.length < this.alienFlocks.length) {
        target = this.alienFlocks[i - this.aliens.length].getPositionOut(targetPos)
      } else if (this.asteroids.length > 0) {
        const asteroidIndex = (i - this.aliens.length - this.alienFlocks.length) % this.asteroids.length
        target = this.asteroids[asteroidIndex].getPositionOut(targetPos)
      }

      // Spread missiles in a circle around ship's facing direction
      const spreadAngle = (i / numMissiles) * Math.PI * 2
      const missileRotation = shipRotation + spreadAngle

      // Offset spawn position slightly from ship (scalars: no temp vectors)
      const spawnPos = new THREE.Vector3(
        shipPos.x + Math.sin(-spreadAngle) * 0.5,
        shipPos.y + Math.cos(-spreadAngle) * 0.5,
        shipPos.z
      )

      const missile = this.homingMissilePool.acquire(spawnPos, missileRotation, target)
      this.homingMissiles.push(missile)
      this.scene.add(missile.getMesh())
    }

    // Play dramatic missile launch sound
    this.soundManager.playMissileLaunch()

    // Camera shake for dramatic effect
    this.cameraController.addShake('explosion', 0.8)
  }

  private explodeBomb(bomb: Bomb, bombIndex: number) {
    const position = bomb.getPosition()
    const generation = bomb.getGeneration()

    // Remove this bomb
    this.bombPool.release(bomb)
    this.bombs.splice(bombIndex, 1)

    // Create explosion effect - reduced particles and effects
    this.particleSystem.createExplosion(position, 0xff3300, 12) // Reduced from 25
    this.visualEffects.createFlashLight(position, 0xff5500, 60, 0.15) // Reduced intensity and duration
    // Only shake on first generation
    if (generation === 0) {
      this.cameraController.addShake('explosion', 0.4) // Stronger shake for gen 0
    }
    // Play deep bomb boom for generation 0, regular explosion for others with positional panning
    if (generation === 0) {
      this.soundManager.playBombBoom()
    } else if (Math.random() < 0.3) {
      this.soundManager.playPositionalSfx('explosion', position.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)
    }

    // Destroy nearby asteroids - blast radius scales with firepower buildups
    // Base: 10.5, Each firepower buildup adds +15% range (at 20 buildups: 10.5 * 4 = 42 units!)
    const firepowerBuildups = this.ship.getFirepowerBuildups()
    const blastRadius = 10.5 * (1 + firepowerBuildups * 0.15)
    for (let i = this.asteroids.length - 1; i >= 0; i--) {
      const asteroid = this.asteroids[i]
      const distance = asteroid.getPosition().distanceTo(position)

      if (distance < blastRadius) {
        if (asteroid.isDyingNow()) continue
        // Destroy asteroid: it collapses (visual ghost) so the blast does not
        // make a whole ring of rocks vanish on one frame
        asteroid.triggerShatterAnimation()
        this.maybeSpawnDiamond(asteroid)

        // Add score with multiplier (half points for bomb kills)
        let baseScore = 5 // Default fallback
        switch (asteroid.getSize()) {
          case 'xlarge': baseScore = 5; break
          case 'large': baseScore = 10; break
          case 'medium': baseScore = 25; break
          case 'small': baseScore = 50; break
          case 'tiny': baseScore = 75; break
        }
        this.score += baseScore * this.ship.getScoreMultiplier()

        // Create small explosion - reduced particles
        this.particleSystem.createExplosion(asteroid.getPosition(), 0xff5500, 8)
      }
    }

    // Spawn child bombs based on bomb powerup level
    // Level 1: 1 generation (gen 0 splits)
    // Level 2: 2 generations (gen 0 and 1 split)
    // Level 3: 3 generations (gen 0, 1, and 2 split)
    const maxGeneration = this.ship.getBombLevel() || 1
    if (generation < maxGeneration) {
      const numChildren = 3 // 3 children per split
      for (let i = 0; i < numChildren; i++) {
        // Random direction with some spread
        const angle = (Math.random() * Math.PI * 2)
        const speed = 15 + Math.random() * 8 // 3x faster (was 6+3)
        const velocity = new THREE.Vector3(
          Math.cos(angle) * speed,
          Math.sin(angle) * speed,
          0
        )

        const childBomb = this.bombPool.acquire(position.clone(), velocity, generation + 1)
        this.bombs.push(childBomb)
        this.scene.add(childBomb.getMesh())
      }
    }
    // Generation 1 bombs just explode without spawning children

    // Level completion check is handled in checkForLevelCompletion() at end of update()
  }
  
  private handleShipAlienCollision(alien: AlienShip, alienIndex: number) {
    // Check if ship is invincible
    if (this.ship.isInvincibleState()) {
      return;
    }

    // Check if ship has shield
    if (this.ship.hasShieldActive()) {
      this.ship.decrementShieldHits();

      // Remove the alien
      this.scene.remove(alien.getMesh())
      this.aliens.splice(alienIndex, 1)

      // Create explosion effect
      this.particleSystem.createExplosion(alien.getPosition(), 0xff3366, 30)

      // Create flash light
      this.visualEffects.createFlashLight(alien.getPosition(), 0xff3366, 80, 0.25)

      // Shake and sound with positional panning based on alien position
      const shieldAlienPos = alien.getPosition()
      this.cameraController.addShake('explosion', 0.6)
      this.soundManager.playPositionalSfx('alienExplosion', shieldAlienPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

      return;
    }

    // Remove one life
    this.lives--

    // Reduce buildups on death (keep 75%)
    this.ship.reduceBuildupsOnDeath()

    // Remove the alien
    this.scene.remove(alien.getMesh())
    this.aliens.splice(alienIndex, 1)

    // Create explosion effect
    this.particleSystem.createExplosion(alien.getPosition(), 0xff3366, 30)

    // Create flash light
    this.visualEffects.createFlashLight(alien.getPosition(), 0xff3366, 100, 0.3)

    // Shake and sound
    this.cameraController.addShake('explosion', 0.8)
    this.soundManager.playDeath()

    if (this.lives <= 0) {
      this.triggerGameOver()
    } else {
      this.ship.reset()
      const respawnTimer = setTimeout(() => {
        this.activeTimeouts.delete(respawnTimer as any)
        this.soundManager.playRespawn()
      }, 200)
      this.activeTimeouts.add(respawnTimer as any)
    }
  }

  // Wave-burst projectiles never kill the player. They drain power-ups,
  // halve buildups and sometimes freeze fire or thrust (same effects the
  // fireFreeze/thrustFreeze torpedos apply).
  private handleWaveBurstHit(bullet: Bullet, bulletIndex: number) {
    if (this.ship.isInvincibleState()) {
      this.bulletPool.release(bullet)
      this.alienBullets.splice(bulletIndex, 1)
      return
    }

    // Drain one active power-up and halve buildups
    this.ship.expireRandomPowerUp()
    this.ship.reduceBuildupsOnDeath()

    // Remove the bullet
    this.bulletPool.release(bullet)
    this.alienBullets.splice(bulletIndex, 1)

    // Effects
    const pos = bullet.getPosition()
    this.particleSystem.createExplosion(pos, 0x00ccff, 10)
    this.visualEffects.createFlashLight(pos, 0x00ccff, 70, 0.22)
    this.cameraController.addShake('impact', 0.45)
    this.soundManager.playFreezeHit()

    // ~1 in 2: freeze fire or thrust for 2.5s (non-lethal)
    const t = this.i18n.getTranslations()
    if (Math.random() < 0.5) {
      this.ship.freezeFire(2.5)
      this.hud.showPowerUpNotification(`❄️ ${t.notifications.fireFrozen}`, '#00ccff', 2.5)
    } else {
      this.ship.freezeThrust(2.5)
      this.hud.showPowerUpNotification(`❄️ ${t.notifications.thrustFrozen}`, '#ffaa00', 2.5)
    }
  }

  private handleShipAlienBulletCollision(bullet: Bullet, bulletIndex: number) {
    // Check if ship is invincible
    if (this.ship.isInvincibleState()) {
      return;
    }

    // Check if ship has shield
    if (this.ship.hasShieldActive()) {
      this.ship.decrementShieldHits();

      // Remove the bullet
      this.bulletPool.release(bullet)
      this.alienBullets.splice(bulletIndex, 1)

      // Small flash
      this.visualEffects.createFlashLight(bullet.getPosition(), 0x00ffff, 40, 0.1)

      // Shake and sound
      this.cameraController.addShake('impact', 0.4)
      this.soundManager.playHit()

      return;
    }

    // Remove one life
    this.lives--

    // Reduce buildups on death (keep 75%)
    this.ship.reduceBuildupsOnDeath()

    // Remove the bullet
    this.bulletPool.release(bullet)
    this.alienBullets.splice(bulletIndex, 1)

    // Flash and effects
    this.visualEffects.createFlashLight(bullet.getPosition(), 0xff0000, 80, 0.2)
    this.cameraController.addShake('explosion', 0.6)
    this.soundManager.playDeath()

    if (this.lives <= 0) {
      this.triggerGameOver()
    } else {
      this.ship.reset()
      const respawnTimer = setTimeout(() => {
        this.activeTimeouts.delete(respawnTimer as any)
        this.soundManager.playRespawn()
      }, 200)
      this.activeTimeouts.add(respawnTimer as any)
    }
  }

  private handleAlienShipCollision(alien: AlienShip) {
    // Momentum transfer, mirroring the asteroid push but gentler for a player
    // ship that is much smaller and harder to shove: a knock — no damage, no life.
    const alienVelocity = alien.getVelocity()
    if (alienVelocity.lengthSq() < 0.01) return
    const pushDirection = alienVelocity.clone().normalize()
    const shipVelocity = this.ship.getVelocity()
    shipVelocity.add(pushDirection.multiplyScalar(12.0))
    this.ship.setVelocity(shipVelocity)

    // Alien bounces off and keeps pursuing its target.
    alien.setVelocity(alienVelocity.multiplyScalar(0.6))

    this.visualEffects.createFlashLight(this.ship.getPosition(), 0x00ffff, 40, 0.12)
    this.soundManager.playHit()
  }

  private handleAlienAsteroidCollision(alien: AlienShip, asteroid: Asteroid) {
    // Alien pushes asteroid - transfer momentum from alien to asteroid
    const alienVelocity = alien.getVelocity()
    const asteroidVelocity = asteroid.getVelocity()

    // Calculate push force based on alien's velocity
    const pushStrength = 18.0 // Very strong push
    const pushDirection = alienVelocity.clone().normalize()

    // Add alien's momentum to asteroid (scaled)
    const newVelocity = asteroidVelocity.add(pushDirection.multiplyScalar(pushStrength))
    asteroid.setVelocity(newVelocity)

    // Small bounce back so alien can quickly re-engage (no cooldown system)
    // Alien maintains most of its velocity to immediately pursue next target
    const bounceBack = alienVelocity.multiplyScalar(0.7) // Minimal bounce
    alien.setVelocity(bounceBack)

    // Visual and audio feedback
    this.particleSystem.createExplosion(asteroid.getPosition(), 0x00ffff, 12)
    this.visualEffects.createFlashLight(asteroid.getPosition(), 0x00ffff, 50, 0.15)
    this.cameraController.addShake('impact', 0.25)
    this.soundManager.playHit()
  }

  private handleBulletBossCollision(bullet: Bullet, bulletIndex: number) {
    if (!this.boss || this.boss.isDead()) return

    // Remove bullet
    this.bulletPool.release(bullet)
    this.bullets.splice(bulletIndex, 1)

    // Check if shield is active
    if (this.boss.hasShieldActive()) {
      // Shield absorbs damage
      this.boss.takeDamage() // This decrements shield hits
      this.visualEffects.createFlashLight(bullet.getPosition(), 0x00ffff, 50, 0.15)
      this.cameraController.addShake('impact', 0.3)
      this.soundManager.playHit()
      
      // Show shield breaking if shield is down
      if (!this.boss.hasShieldActive()) {
        this.hud.showPowerUpNotification('🛡️ BOSS SHIELD DOWN!', '#ff0000', 2.0)
      }
    } else {
      // Direct damage to boss
      const stillAlive = this.boss.takeDamage()
      this.visualEffects.createFlashLight(bullet.getPosition(), 0xff0000, 60, 0.2)
      this.cameraController.addShake('impact', 0.4)
      this.soundManager.playHit()
      
      // Award points for hitting boss
      const hitPoints = 50 * this.ship.getScoreMultiplier()
      this.score += hitPoints
      
      if (!stillAlive) {
        // Boss is dead (handled in update loop) - positional sound set here, actual play happens in update loop
        const bossDeathPos = this.boss.getPosition()
        this.soundManager.playPositionalSfx('alienExplosion', bossDeathPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)
      } else {
        // Show phase change notification
        const phase = this.boss.getPhase()
        const healthPercent = (this.boss.getCurrentHealth() / this.boss.getMaxHealth()) * 100
        if (phase === 2 && healthPercent > 33 && healthPercent <= 66) {
          this.hud.showPowerUpNotification('⚠️ BOSS PHASE 2!', '#ff8800', 2.0)
        } else if (phase === 3 && healthPercent <= 33) {
          this.hud.showPowerUpNotification('⚠️ BOSS PHASE 3!', '#ff0000', 2.0)
        }
      }
    }
  }

  private handleShipBossCollision() {
    if (!this.boss || this.boss.isDead()) return

    // Check if ship has shield
    if (this.ship.hasShieldActive()) {
      this.ship.decrementShieldHits()
      
      // Small flash
      this.visualEffects.createFlashLight(this.ship.getPosition(), 0x00ffff, 40, 0.1)
      
      // Shake and sound
      this.cameraController.addShake('impact', 0.5)
      this.soundManager.playHit()
      
      return
    }

    // Remove one life
    this.lives--

    // Reduce buildups on death (keep 75%)
    this.ship.reduceBuildupsOnDeath()

    // Flash and effects
    this.visualEffects.createFlashLight(this.ship.getPosition(), 0xff0000, 80, 0.2)
    this.cameraController.addShake('explosion', 0.8)
    this.soundManager.playDeath()

    if (this.lives <= 0) {
      this.triggerGameOver()
    } else {
      this.ship.reset()
      const respawnTimer = setTimeout(() => {
        this.activeTimeouts.delete(respawnTimer as any)
        this.soundManager.playRespawn()
      }, 200)
      this.activeTimeouts.add(respawnTimer as any)
    }
  }

  private triggerGameOver(): void {
    this.gameOver = true

    // Exit fullscreen — browser blocks input focus on overlays in fullscreen mode
    if (document.fullscreenElement) {
      document.exitFullscreen()
      document.body.style.cursor = 'default'
    }

    const isHighScore = this.highScoreManager.save(this.score)
    if (isHighScore) {
      // Name prompt overlay appeared — defer HOF until player confirms name
      this.pendingGameOver = true
    } else {
      const topScores = this.highScoreManager.getTopScores()
      this.hud.showGameOver(this.score, false, topScores)
    }
  }

  private clearLevel() {
    // Remove all asteroids
    for (let i = this.asteroids.length - 1; i >= 0; i--) {
      this.scene.remove(this.asteroids[i].getMesh())
    }
    this.asteroids = []

    // Remove all aliens
    for (let i = this.aliens.length - 1; i >= 0; i--) {
      this.scene.remove(this.aliens[i].getMesh())
    }
    this.aliens = []

    // Send the flocks out with the same power-down as any other exit - deleting
    // them here is what made a whole swarm blink off between levels. They stay
    // in the list; the update loop drops each one when its fade finishes.
    for (const flock of this.alienFlocks) {
      flock.beginRetire()
    }

    // Remove all bullets
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      this.bulletPool.release(this.bullets[i])
    }
    this.bullets = []

    // Remove all alien bullets
    for (let i = this.alienBullets.length - 1; i >= 0; i--) {
      this.bulletPool.release(this.alienBullets[i])
    }
    this.alienBullets = []

    // Remove boss if present
    if (this.boss) {
      this.scene.remove(this.boss.getMesh())
      this.scene.remove(this.boss.getShieldMesh())
      this.boss = null
    }

    // Remove power-ups
    for (let i = this.powerUps.length - 1; i >= 0; i--) {
      this.scene.remove(this.powerUps[i].getMesh())
      const ring = this.powerUps[i].getRing()
      if (ring) {
        this.scene.remove(ring)
      }
    }
    this.powerUps = []

    // Remove buildups
    for (let i = this.buildups.length - 1; i >= 0; i--) {
      this.scene.remove(this.buildups[i].getMesh())
    }
    this.buildups = []
  }

  private handleBulletAlienCollision(bullet: Bullet, alien: AlienShip, bulletIndex: number, alienIndex: number) {
    this.bulletPool.release(bullet)
    this.bullets.splice(bulletIndex, 1)

    // Damage the alien (returns true if still alive)
    const stillAlive = alien.takeDamage()

    if (stillAlive) {
      // Alien took damage but is still alive - create hit effect
      this.particleSystem.createExplosion(alien.getPosition(), 0xff6600, 10) // Small orange hit particles
      this.visualEffects.createFlashLight(alien.getPosition(), 0xff6600, 40, 0.15) // Small orange flash
      this.cameraController.addShake('impact', 0.2) // Light shake
      this.soundManager.playHit() // Play hit sound

      // Small score reward for damaging alien
      const multiplier = this.ship.getScoreMultiplier()
      this.score += 50 * multiplier
    } else {
      // Alien destroyed - full explosion
      // Spawn buildup at alien death position
      this.spawnBuildup(alien.getPosition())

      // Remove alien
      this.scene.remove(alien.getMesh())
      this.aliens.splice(alienIndex, 1)

      // Create explosion effect
      this.particleSystem.createExplosion(alien.getPosition(), 0xff3366, 30)

        // Create flash light effect - pink/red for alien
      this.visualEffects.createFlashLight(alien.getPosition(), 0xff3366, 80, 0.25)

      // Create screen shake effect
      this.cameraController.addShake('explosion', 0.5)

      // Play explosion sound with positional panning based on alien position
      const alienPos = alien.getPosition()
      this.soundManager.playPositionalSfx('alienExplosion', alienPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

      // Add score based on difficulty (with multiplier)
      const multiplier = this.ship.getScoreMultiplier()
      const baseScore = 200 + (alien.getDifficultyLevel() * 50) // 250-700 points
      this.score += baseScore * multiplier

      // Good chance to spawn power-up from aliens (at alien death location)
      if (Math.random() < 0.40) { // 40% chance from aliens
        this.spawnPowerUp(alien.getPosition())
      }
    }
  }

  private applyShieldRepulsion(): void {
    if (!this.ship.hasShieldActive()) return
    const shipPos = this.ship.getPosition()
    const repelRadius = 5.0
    const tmp = new THREE.Vector3()
    for (let i = 0; i < this.asteroids.length; i++) {
      const asteroid = this.asteroids[i]
      if (asteroid.isDyingNow()) continue
      const pos = asteroid.getPositionOut(tmp)
      const dx = pos.x - shipPos.x
      const dy = pos.y - shipPos.y
      const dist = Math.sqrt(dx * dx + dy * dy)
      if (dist >= repelRadius || dist === 0) continue
      const push = 16 * (1 - dist / repelRadius) + 8
      asteroid.setVelocity(new THREE.Vector3(dx / dist * push, dy / dist * push, 0))
      this.visualEffects.createFlashLight(pos, 0x00ffff, 25, 0.06)
      this.soundManager.playShieldRepel()
    }
  }

  /**
   * The wave's diamond lives inside one specific rock (see pickDiamondCarrierSlot).
   * Only that rock's death lets it out; every other collapse is an ordinary rock.
   */
  private maybeSpawnDiamond(asteroid: Asteroid): void {
    if (this.firstDiamondSpawned) return
    if (!this.diamondPendingForWave) return
    if (asteroid !== this.diamondCarrier) return
    this.addDiamond(asteroid.getPosition())
  }

  private addDiamond(position: THREE.Vector3): void {
    this.firstDiamondSpawned = true
    const diamond = new Diamond(position.clone())
    this.diamonds.push(diamond)
    this.scene.add(diamond.getMesh())
  }

  // Diamond hit: the last 3 hits each drop one power-up (1, then 2, then 3);
  // the diamond bursts on the 10th hit. Releasing is staggered so the player
  // sees the diamond crack open one pickup at a time near the end.
  private handleDiamondHit(diamond: Diamond, diamondIndex: number): void {
    // takeDamage returns true when the diamond dies -> the 10th hit
    const destroyed = diamond.takeDamage(1)
    const remaining = diamond.getHealth()

    if (!destroyed) {
      // Last three hits: release 1, 2, 3 power-ups respectively
      const bonusCount = remaining >= 1 && remaining <= 3 ? 1 : 0
      if (bonusCount > 0) {
        this.spawnDiamondPowerUps(diamond, bonusCount)
      }

      const pos = diamond.getPosition()
      this.particleSystem.createExplosion(pos, 0x00ffdd, 4 + bonusCount * 3)
      this.visualEffects.createFlashLight(pos, 0x00ffdd, 40 + bonusCount * 30, 0.12)
      this.soundManager.playHit()
      return
    }

    // Final hit: the diamond itself blows apart, no extra power-ups
    const pos = diamond.getPosition()
    this.scene.remove(diamond.getMesh())
    this.diamonds.splice(diamondIndex, 1)

    this.particleSystem.createExplosion(pos, 0x00ffdd, 30)
    this.visualEffects.createFlashLight(pos, 0x00ffdd, 90, 0.3)
    this.cameraController.addShake('explosion', 0.6)
    this.soundManager.playPowerUpBig()
  }

  private spawnDiamondPowerUps(diamond: Diamond, count: number): void {
    const pos = diamond.getPosition()
    const pool = ['shield', 'rotatingWeapon', 'spread'] as const
    const placed = new Set<string>()
    const angle0 = Math.random() * Math.PI * 2
    for (let i = 0; i < count; i++) {
      let type = pool[Math.floor(Math.random() * pool.length)]
      let tries = 0
      while (placed.has(type) && tries < 12) {
        type = pool[Math.floor(Math.random() * pool.length)]
        tries++
      }
      placed.add(type)
      const angle = angle0 + (i / count) * Math.PI * 2
      const radius = 1.6 + Math.random() * 1.4
      const powerUp = new PowerUp(type as any, new THREE.Vector3(
        pos.x + Math.cos(angle) * radius,
        pos.y + Math.sin(angle) * radius,
        0
      ))
      this.powerUps.push(powerUp)
      this.scene.add(powerUp.getMesh())
      const ring = powerUp.getRing()
      if (ring) this.scene.add(ring)
      this.soundManager.playPowerUpAppear(type as any)
    }
  }

  private applyLaserBeam(): void {
    const now = performance.now() / 1000
    if (now < this.laserCooldownUntil) {
      this.updateLaserBeamMesh(this.ship.getPosition())
      return
    }
    this.laserCooldownUntil = now + 0.1 // ~10 beams/s: hits are per-tick, not per frame

    const shipPos = this.ship.getPosition()
    const rotation = this.ship.getRotation()
    const dirX = Math.sin(-rotation)
    const dirY = Math.cos(-rotation)

    // Damage everything along the ray
    const beamHalf = 0.5 // generous hit width vs the thin visual core

    // Asteroids
    for (let i = this.asteroids.length - 1; i >= 0; i--) {
      const asteroid = this.asteroids[i]
      if (asteroid.isDyingNow()) continue
      const pos = asteroid.getPosition()
      const dx = pos.x - shipPos.x
      const dy = pos.y - shipPos.y
      const along = dx * dirX + dy * dirY
      if (along < 0) continue
      const perp = Math.abs(dx * dirY - dy * dirX)
      if (perp > asteroid.getRadius() + beamHalf) continue

      const destroyed = asteroid.takeDamage(1, new THREE.Vector3(dirX * 12, dirY * 12, 0))
      if (destroyed) {
        asteroid.triggerShatterAnimation()
        this.maybeSpawnDiamond(asteroid)
        this.particleSystem.createExplosion(pos, 0x00ffff, 20)
        this.visualEffects.createFlashLight(pos, 0x00ffff, 60, 0.2)
        this.soundManager.playPositionalSfx('explosion', pos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)
        const multiplier = this.ship.getScoreMultiplier()
        switch (asteroid.getSize()) {
          case 'xlarge': this.score += 10 * multiplier; this.splitAsteroid(asteroid); break
          case 'large': this.score += 20 * multiplier; this.splitAsteroid(asteroid); break
          case 'medium': this.score += 50 * multiplier; this.splitAsteroid(asteroid); break
          case 'small': this.score += 100 * multiplier; this.splitAsteroid(asteroid); break
        }
      } else {
        this.particleSystem.createExplosion(pos, 0x00aaaa, 6)
        this.soundManager.playHit()
      }
    }

    // Diamonds
    for (let i = this.diamonds.length - 1; i >= 0; i--) {
      const diamond = this.diamonds[i]
      const pos = diamond.getPosition()
      const dx = pos.x - shipPos.x
      const dy = pos.y - shipPos.y
      const along = dx * dirX + dy * dirY
      if (along < 0) continue
      const perp = Math.abs(dx * dirY - dy * dirX)
      if (perp > diamond.getRadius() + beamHalf) continue
      this.handleDiamondHit(diamond, i)
    }

    // Aliens
    for (let i = this.aliens.length - 1; i >= 0; i--) {
      const alien = this.aliens[i]
      const pos = alien.getPosition()
      const dx = pos.x - shipPos.x
      const dy = pos.y - shipPos.y
      const along = dx * dirX + dy * dirY
      if (along < 0) continue
      const perp = Math.abs(dx * dirY - dy * dirX)
      if (perp > alien.getRadius() + beamHalf) continue

      this.spawnBuildup(pos)
      this.scene.remove(alien.getMesh())
      this.aliens.splice(i, 1)
      this.particleSystem.createExplosion(pos, 0xff3366, 30)
      this.visualEffects.createFlashLight(pos, 0xff3366, 80, 0.25)
      this.soundManager.playPositionalSfx('alienExplosion', pos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)
      const multiplier = this.ship.getScoreMultiplier()
      const baseScore = 200 + (alien.getDifficultyLevel() * 50)
      this.score += baseScore * multiplier
    }

    // Flocks
    for (let i = this.alienFlocks.length - 1; i >= 0; i--) {
      const flock = this.alienFlocks[i]
      const pos = flock.getPosition()
      const dx = pos.x - shipPos.x
      const dy = pos.y - shipPos.y
      const along = dx * dirX + dy * dirY
      if (along < 0) continue
      const perp = Math.abs(dx * dirY - dy * dirX)
      if (perp > flock.getRadius() + beamHalf) continue

      this.spawnBuildup(pos, flock.getSwarmId())
      this.scene.remove(flock.getMesh())
      this.alienFlocks.splice(i, 1)
      this.particleSystem.createExplosion(pos, 0x00cccc, 20)
      this.visualEffects.createFlashLight(pos, 0x00ccff, 60, 0.2)
      this.soundManager.playPositionalSfx('alienExplosion', pos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)
      this.score += 50 * this.ship.getScoreMultiplier()
    }

    // Boss
    if (this.boss && !this.boss.isDead()) {
      const pos = this.boss.getPosition()
      const dx = pos.x - shipPos.x
      const dy = pos.y - shipPos.y
      const along = dx * dirX + dy * dirY
      if (along >= 0) {
        const perp = Math.abs(dx * dirY - dy * dirX)
        if (perp <= this.boss.getRadius() + beamHalf) {
          const stillAlive = this.boss.takeDamage()
          this.visualEffects.createFlashLight(pos, 0x00ffff, 60, 0.2)
          this.soundManager.playHit()
          this.score += 50 * this.ship.getScoreMultiplier()
          if (!stillAlive) {
            // Deferred death handling happens in the main loop; nothing to do here
          }
        }
      }
    }

    // Beam visuals and sound (per tick is enough)
    this.updateLaserBeamMesh(shipPos)
    this.soundManager.playLaserBeam()
  }

  private updateLaserBeamMesh(shipPos: THREE.Vector3): void {
    const laserOn = this.ship.hasLaser()
    if (!laserOn) {
      if (this.laserBeamMesh) this.laserBeamMesh.visible = false
      return
    }
    if (!this.laserBeamMesh) {
      const geometry = new THREE.PlaneGeometry(0.4, 60)
      const material = new THREE.MeshBasicMaterial({
        color: 0x00ffff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide
      })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.renderOrder = 50
      mesh.visible = false
      this.scene.add(mesh)
      this.laserBeamMesh = mesh
    }
    const rotation = this.ship.getRotation()
    const dirX = Math.sin(-rotation)
    const dirY = Math.cos(-rotation)
    const mesh = this.laserBeamMesh
    mesh.visible = true
    mesh.position.set(shipPos.x + dirX * 30, shipPos.y + dirY * 30, 0)
    mesh.rotation.z = rotation
  }

  private handleShipAsteroidCollision(asteroid: Asteroid, asteroidIndex: number) {
    // Check if ship is invincible
    if (this.ship.isInvincibleState()) {
      return; // Ignore collision during invincibility
    }

    // Check if ship has shield: the shield is a repelling field - it pushes
    // the rock away instead of shattering it
    if (this.ship.hasShieldActive()) {
      this.ship.decrementShieldHits()

      const asteroidPos = asteroid.getPosition()
      const shipPos = this.ship.getPosition()
      const dx = asteroidPos.x - shipPos.x
      const dy = asteroidPos.y - shipPos.y
      const dist = Math.sqrt(dx * dx + dy * dy) || 1
      asteroid.setVelocity(new THREE.Vector3(dx / dist * 22, dy / dist * 22, 0))

      // Create cyan flash for shield hit
      this.visualEffects.createFlashLight(asteroidPos, 0x00ffff, 60, 0.2)

      // Create screen shake effect
      this.cameraController.addShake('impact', 0.5)

      // Play shield repel sound instead of explosion
      this.soundManager.playShieldRepel()

      return
    }

    // Remove one life
    this.lives--

    // Reduce buildups on death (keep 75%)
    this.ship.reduceBuildupsOnDeath()

    // Remove the asteroid using splice (preserves array reference)
    this.scene.remove(asteroid.getMesh())
    this.asteroids.splice(asteroidIndex, 1)

    // Create explosion effect
    this.particleSystem.createExplosion(asteroid.getPosition())

    // Create bright red flash for ship hit
    this.visualEffects.createFlashLight(asteroid.getPosition(), 0xff3300, 100, 0.3)

    // Create screen shake effect (stronger for ship death)
    this.cameraController.addShake('explosion', 0.8)

    // The player's own death is the heaviest hit in the game.
    this.hitStop.add(0.12)

    // Play death sound with positional panning based on collision point
    const collisionPos = asteroid.getPosition()
    this.soundManager.playPositionalSfx('explosion', collisionPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

    if (this.lives <= 0) {
      this.gameOver = true
      this.highScoreManager.save(this.score)
      this.hud.showGameOver(this.score, false, this.highScoreManager.getTopScores())
    } else {
      // Reset ship position and play respawn sound
      this.ship.reset()
      const respawnTimer = setTimeout(() => {
        this.activeTimeouts.delete(respawnTimer as any)
        this.soundManager.playRespawn()
      }, 200) // Small delay so death sound finishes first
      this.activeTimeouts.add(respawnTimer as any)
    }
  }

  private handleShipTorpedoCollision(torpedo: Torpedo, torpedoIndex: number) {
    // Check if ship is invincible
    if (this.ship.isInvincibleState()) {
      return; // Ignore collision during invincibility
    }

    const torpedoType = torpedo.getTorpedoType()

    // Check if ship has shield
    if (this.ship.hasShieldActive()) {
      // Shield blocks freeze torpedoes without applying freeze effect
      this.ship.decrementShieldHits();

      // Remove the torpedo
      this.torpedoPool.release(torpedo)
      this.torpedos.splice(torpedoIndex, 1)

      // Create explosion effect (color based on torpedo type - bright colors for visibility)
      const explosionColor = torpedoType === 'deadly' ? 0xff3333 : torpedoType === 'fireFreeze' ? 0x00ccff : 0xffaa00
      this.particleSystem.createExplosion(torpedo.getPosition(), explosionColor, 15)

      // Create cyan flash for shield hit
      this.visualEffects.createFlashLight(torpedo.getPosition(), 0x00ffff, 70, 0.25)

      // Create screen shake effect
      this.cameraController.addShake('impact', 0.6)

      // Play hit sound
      this.soundManager.playHit()

      return;
    }

    // Remove torpedo
    this.torpedoPool.release(torpedo)
    this.torpedos.splice(torpedoIndex, 1)

    // Apply effect based on torpedo type
    if (torpedoType === 'deadly') {
      // Type 1: Deadly - kills player
      this.lives--

      // Create large explosion effect (torpedo is big!)
      this.particleSystem.createExplosion(torpedo.getPosition(), 0xff3300, 20)

      // Create red flash light
      this.visualEffects.createFlashLight(torpedo.getPosition(), 0xff3300, 100, 0.3)

      // Create screen shake effect (stronger for ship death)
      this.cameraController.addShake('explosion', 0.9)

      // Play death sound
      this.soundManager.playDeath()

        if (this.lives <= 0) {
          this.gameOver = true
          this.highScoreManager.save(this.score)
          this.hud.showGameOver(this.score, false, this.highScoreManager.getTopScores())
        } else {
          // Reset ship position and play respawn sound
          this.ship.reset()
          const respawnTimer = setTimeout(() => {
            this.activeTimeouts.delete(respawnTimer as any)
            this.soundManager.playRespawn()
          }, 200)
          this.activeTimeouts.add(respawnTimer as any)
        }
    } else if (torpedoType === 'fireFreeze') {
      // Type 2: Freeze fire for 3 seconds
      this.ship.freezeFire(3.0)

      // Create bright cyan-blue explosion effect
      this.particleSystem.createExplosion(torpedo.getPosition(), 0x00ccff, 15)

      // Create bright cyan-blue flash light
      this.visualEffects.createFlashLight(torpedo.getPosition(), 0x00ccff, 80, 0.25)

      // Create screen shake effect
      this.cameraController.addShake('impact', 0.5)

      // Play freeze hit sound
      this.soundManager.playFreezeHit()

      // Show HUD notification
      const t = this.i18n.getTranslations()
      this.hud.showPowerUpNotification(`❄️ ${t.notifications.fireFrozen}`, '#00ccff', 3.0)
    } else if (torpedoType === 'thrustFreeze') {
      // Type 3: Freeze thrust for 3 seconds
      this.ship.freezeThrust(3.0)

      // Create bright orange explosion effect
      this.particleSystem.createExplosion(torpedo.getPosition(), 0xffaa00, 15)

      // Create bright orange flash light
      this.visualEffects.createFlashLight(torpedo.getPosition(), 0xffaa00, 80, 0.25)

      // Create screen shake effect
      this.cameraController.addShake('impact', 0.5)

      // Play freeze hit sound
      this.soundManager.playFreezeHit()

      // Show HUD notification
      const t = this.i18n.getTranslations()
      this.hud.showPowerUpNotification(`❄️ ${t.notifications.thrustFrozen}`, '#ffaa00', 3.0)
    }
  }

  private handleTorpedoAsteroidCollision(torpedo: Torpedo, asteroid: Asteroid, torpedoIndex: number, _asteroidIndex: number) {
    this.torpedoPool.release(torpedo)
    this.torpedos.splice(torpedoIndex, 1)

    // The rock collapses (visual ghost, see triggerShatterAnimation) instead of
    // blinking out; the update loop removes the mesh when the collapse ends.
    asteroid.triggerShatterAnimation()
    this.maybeSpawnDiamond(asteroid)

    // Create large explosion effect
    this.particleSystem.createExplosion(asteroid.getPosition(), 0xffaa00, 18)

    // Create bright orange flash
    this.visualEffects.createFlashLight(asteroid.getPosition(), 0xffaa00, 90, 0.3)

    // Screen shake
    this.cameraController.addShake('explosion', 0.7)

    // Play explosion sound with positional panning based on asteroid position
    const torpedoAsteroidPos = asteroid.getPosition()
    this.soundManager.playPositionalSfx('explosion', torpedoAsteroidPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

    // No score for torpedo kills (they didn't shoot it)
  }

  private handleBulletTorpedoCollision(bullet: Bullet, torpedo: Torpedo, bulletIndex: number, torpedoIndex: number) {
    this.bulletPool.release(bullet)
    this.bullets.splice(bulletIndex, 1)

    // Damage torpedo (takes 3 hits to destroy)
    const isDestroyed = torpedo.takeDamage(1)

    if (isDestroyed) {
      this.torpedoPool.release(torpedo)
      this.torpedos.splice(torpedoIndex, 1)

      // Create explosion effect
      this.particleSystem.createExplosion(torpedo.getPosition(), 0xff6600, 12)

      // Create orange flash
      this.visualEffects.createFlashLight(torpedo.getPosition(), 0xff6600, 70, 0.2)

      // Small screen shake
      this.cameraController.addShake('impact', 0.4)

      // Play explosion sound
      this.soundManager.playExplosion('small')

      // Award points for destroying torpedo
      const multiplier = this.ship.getScoreMultiplier()
      this.score += 75 * multiplier
    } else {
      // Just hit it - small spark effect
      this.particleSystem.createExplosion(torpedo.getPosition(), 0xffaa00, 3)
      this.soundManager.playHit()
    }
  }

  // Celebrate wave progression with sound, screen flash, and visual effects
  private handleBulletAsteroidCollision(bullet: Bullet, asteroid: Asteroid, bulletIndex: number, _asteroidIndex: number) {
    // Get bullet velocity before removing it
    const bulletVelocity = bullet.getVelocity()

    // Remove bullet
    this.bulletPool.release(bullet)
    this.bullets.splice(bulletIndex, 1)

    // Deal damage to asteroid, passing bullet velocity for momentum transfer
    const isDestroyed = asteroid.takeDamage(1, bulletVelocity)

    if (isDestroyed) {
      // Create explosion effect
      this.particleSystem.createExplosion(asteroid.getPosition())

      // Create flash light effect - bright orange flash
      this.visualEffects.createFlashLight(asteroid.getPosition(), 0xff6600, 80, 0.25)

      // Create screen shake effect
      this.cameraController.addShake('explosion', 0.5)

      // Play explosion sound with positional panning based on asteroid position
      const asteroidPos = asteroid.getPosition()
      this.soundManager.playPositionalSfx('explosion', asteroidPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

      // Add to score based on asteroid size (with multiplier)
      // Scoring: smaller asteroids = more points (harder to hit)
      const multiplier = this.ship.getScoreMultiplier()

      switch (asteroid.getSize()) {
        case 'xlarge':
          this.score += 10 * multiplier
          this.splitAsteroid(asteroid, bulletVelocity)
          break
        case 'large':
          this.score += 20 * multiplier
          this.splitAsteroid(asteroid, bulletVelocity)
          break
        case 'medium':
          this.score += 50 * multiplier
          this.splitAsteroid(asteroid, bulletVelocity)
          break
        case 'small':
          this.score += 100 * multiplier
          this.splitAsteroid(asteroid, bulletVelocity)
          break
        case 'tiny':
          this.score += 150 * multiplier
          // Trigger fancy death animation for tiny asteroids
          asteroid.triggerDeathAnimation()
          // Don't remove immediately - let animation complete
          return
      }

      // A split rock collapses into its fragments instead of blinking out; the
      // update loop removes the ghost mesh when the collapse is over.
      asteroid.triggerShatterAnimation()

      // Chance to spawn buildup or power-up when asteroid is destroyed
      this.spawnBuildupOrPowerUp(asteroid.getPosition())
      this.maybeSpawnDiamond(asteroid)
      // Level completion check is handled in checkForLevelCompletion() at end of update()
    } else {
      // Asteroid still alive - create smaller hit effect
      this.particleSystem.createExplosion(asteroid.getPosition(), 0xff8833, 5) // Smaller particles
      this.visualEffects.createFlashLight(asteroid.getPosition(), 0xff8833, 40, 0.15) // Weaker flash
      this.cameraController.addShake('impact', 0.2) // Light shake
      this.soundManager.playHit() // Play hit sound instead of explosion
    }
  }

  /**
   * Break a rock into its children. The children are spawned AT the parent's
   * centre and thrown outward in a fan around the impact direction, each one
   * carrying a share of the parent's momentum plus the burst. Before, each
   * child was placed at a random point 1-2.5 units away with a random velocity
   * kick, so a split looked like three unrelated rocks blinking into existence
   * instead of one rock coming apart.
   */
  private splitAsteroid(asteroid: Asteroid, burstDir?: THREE.Vector3) {
    // A carrier rock is not split - it becomes a diamond.
    if (asteroid.isDiamondCarrierRock()) return
    const position = asteroid.getPosition()
    const parentVelocity = asteroid.getVelocityOut(this.cachedSplitParentVel)
    const size = asteroid.getSize()
    let nextSize: AsteroidSize | null = null
    let splitCount = 2 // Most asteroids split into 2

    // Progressive size reduction: xlarge -> large -> medium -> small -> tiny -> nothing
    switch (size) {
      case 'xlarge':
        nextSize = 'large'
        splitCount = 3 // Xlarge splits into 3 for more debris
        break
      case 'large':
        nextSize = 'medium'
        splitCount = 2
        break
      case 'medium':
        nextSize = 'small'
        splitCount = 2
        break
      case 'small':
        nextSize = 'tiny'
        splitCount = 2
        break
      case 'tiny':
        // Tiny asteroids don't split - final stage
        nextSize = null
        break
    }

    // Create child asteroids if there's a next size
    if (nextSize) {
      // Burst axis: the bullet/missile direction when the caller knows it, a
      // random one otherwise. Fragments leave in a fan around that axis.
      const baseAngle = burstDir
        ? Math.atan2(burstDir.y, burstDir.x)
        : Math.random() * Math.PI * 2

      for (let i = 0; i < splitCount; i++) {
        // Even fan with jitter, so children never leave along the same line and
        // the debris does not look perfectly symmetric.
        const angle = baseAngle + (i / splitCount) * Math.PI * 2 + (Math.random() - 0.5) * 1.1
        const burst = 2.4 + Math.random() * 1.8 // outward kick, units/sec

        // Spawned AT the parent, not at a random offset: the eye has to see the
        // pieces come out of the rock that just broke.
        const newAsteroid = new Asteroid(nextSize, position, this.wave, false)
        const childVelocity = this.cachedSplitChildVel
        childVelocity.x = parentVelocity.x * 0.55 + Math.cos(angle) * burst
        childVelocity.y = parentVelocity.y * 0.55 + Math.sin(angle) * burst
        newAsteroid.setVelocity(childVelocity)

        // Fragment grows out of the parent instead of appearing at full size
        newAsteroid.triggerSplitAnimation()

        this.asteroids.push(newAsteroid)
        this.scene.add(newAsteroid.getMesh())
      }
    }

    // Only the big breaks get a window: a tiny rock popping every few frames
    // would put the game permanently in slow motion.
    if (size === 'xlarge') this.hitStop.add(0.055)
    else if (size === 'large') this.hitStop.add(0.035)
  }

  private mergeAsteroid(asteroid: Asteroid, asteroidIndex: number, blackholePos: THREE.Vector3) {
    const size = asteroid.getSize()
    let nextSize: AsteroidSize | null = null

    // Progressive size increase: tiny -> small -> medium -> large -> xlarge (max)
    switch (size) {
      case 'tiny':
        nextSize = 'small'
        break
      case 'small':
        nextSize = 'medium'
        break
      case 'medium':
        nextSize = 'large'
        break
      case 'large':
        nextSize = 'xlarge'
        break
      case 'xlarge':
        // Already maximum size, just consume without creating new
        nextSize = null
        break
    }

    // Remove the absorbed asteroid
    this.scene.remove(asteroid.getMesh())
    this.asteroids.splice(asteroidIndex, 1)

    // Create purple absorption effect
    this.particleSystem.createExplosion(asteroid.getPosition(), 0x8800ff, 15)

    // Create larger merged asteroid at black hole position if not max size
    if (nextSize) {
      const mergedAsteroid = new Asteroid(nextSize, blackholePos.clone(), this.wave, false)
      // Give it slow outward velocity from black hole
      const outwardDirection = new THREE.Vector3()
        .subVectors(asteroid.getPosition(), blackholePos)
        .normalize()
        .multiplyScalar(2.0)

      const mergedVelocity = mergedAsteroid.getVelocity().add(outwardDirection)
      mergedAsteroid.setVelocity(mergedVelocity)

      this.asteroids.push(mergedAsteroid)
      this.scene.add(mergedAsteroid.getMesh())
    }
  }

  public shoot() {
    if (!this.gameOver && !this.paused) {
      const bulletResult = this.ship.shoot()
      if (bulletResult) {
        if (Array.isArray(bulletResult)) {
          // Multiple bullets (spread shot)
          for (const bullet of bulletResult) {
            this.bullets.push(bullet)
            this.scene.add(bullet.getMesh())
          }
        } else {
          // Single bullet
          this.bullets.push(bulletResult)
          this.scene.add(bulletResult.getMesh())
        }
      }
    }
  }

  public togglePause() {
    this.paused = !this.paused

    // Pause/resume background music
    if (this.paused) {
      this.soundManager.pauseBackgroundMusic()
    } else {
      this.soundManager.resumeBackgroundMusic()
    }

    // Show cursor when paused, hide when unpaused
    if (this.paused) {
      document.body.style.cursor = 'default'
      const t = this.i18n.getTranslations()
      this.pauseMenu.setLabels(
        t.pauseMenu.title,
        t.pauseMenu.resume,
        t.pauseMenu.restart,
        t.pauseMenu.quit
      )
      this.pauseMenu.show()
    } else {
      document.body.style.cursor = 'none'
      this.pauseMenu.hide()
    }
  }

  public restartGame(): void {
    // Clear all entities from the scene
    this.clearLevel()

    // Remove remaining bullets and torpedos
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      this.bulletPool.release(this.bullets[i])
    }
    this.bullets = []

    for (let i = this.alienBullets.length - 1; i >= 0; i--) {
      this.bulletPool.release(this.alienBullets[i])
    }
    this.alienBullets = []

    for (let i = this.torpedos.length - 1; i >= 0; i--) {
      this.torpedoPool.release(this.torpedos[i])
    }
    this.torpedos = []

    for (let i = this.bombs.length - 1; i >= 0; i--) {
      this.bombPool.release(this.bombs[i])
    }
    this.bombs = []

    for (let i = this.homingMissiles.length - 1; i >= 0; i--) {
      this.homingMissilePool.release(this.homingMissiles[i])
    }
    this.homingMissiles = []

    for (let i = this.blackholes.length - 1; i >= 0; i--) {
      this.blackHolePool.release(this.blackholes[i])
    }
    this.blackholes = []

    // Reset game state
    this.score = 0
    this.lives = 3
    this.wave = 1
    this.gameOver = false
    this.firstDiamondSpawned = false
    for (const diamond of this.diamonds) { this.scene.remove(diamond.getMesh()) }
    this.diamonds.length = 0
    this.paused = false
    this.gameStarted = false
    this.progressingToNextLevel = false
    this.helperAliensTriggered = false

    // Reset ship position and state
    this.ship.reset()

    // Drop the cached HUD power-up snapshot so no stale effect bars survive a
    // restart (the next frame re-reads the fresh, empty set).
    this.cachedActiveEffects.clear()
    this.activeEffectsRefreshTimer = 0.1

    // Hide pause menu, show welcome screen
    this.pauseMenu.hide()
    const welcomeScreen = document.getElementById('welcome-screen')
    if (welcomeScreen) {
      welcomeScreen.classList.remove('hidden')
    }
  }

  private trySpawnAlienFlock(_deltaTime: number): void {
    const currentTime = performance.now() / 1000

    // ULTRA AGGRESSIVE spawn frequency for exciting high-level gameplay!
    // Wave 1: 10-18s, Wave 5+: 5-12s, Wave 10+: 5-10s, Wave 20+: 5-8s
    const timeSinceLastFlock = currentTime - this.lastFlockSpawnTime
    const waveSpeedMultiplier = Math.max(0.25, 1.0 - this.wave * 0.06) // Faster speed increase, bottoms at 0.25x
    const minInterval = Math.max(5, 15 * waveSpeedMultiplier) // 15s → 5s minimum (much faster)
    const maxInterval = Math.max(8, 25 * waveSpeedMultiplier) // 25s → 8s maximum (much faster)
    const spawnInterval = minInterval + Math.random() * (maxInterval - minInterval)

    // Allow fewer flocks at lower waves (1 at waves 1-3, 2 at 4-7, etc.)
    const maxFlocks = Math.min(1 + Math.floor((this.wave - 1) / 4), 4) // Slower growth, cap at 4

    // Don't spawn if already at max flocks for this wave
    if (this.alienFlocks.length >= maxFlocks) {
      return
    }

    // Check if enough time has passed
    if (timeSinceLastFlock < spawnInterval) {
      return
    }

    // Gradual spawn chance increase
    const spawnChance = Math.min(0.8, 0.3 + this.wave * 0.04) // 30% → 80% (more gradual)
    if (Math.random() < spawnChance) {
      // Higher chance for multiple swarms at higher waves for chaos!
      const multiSpawnRoll = Math.random()
      let swarmsToSpawn = 1

      // Allow multi-spawn from wave 3+, with increased frequency
      if (this.wave >= 3 && multiSpawnRoll < 0.30 && this.alienFlocks.length + 2 <= maxFlocks) {
        // 20% chance for 3 swarms, 10% chance for 2 swarms
        swarmsToSpawn = multiSpawnRoll < 0.20 ? 3 : 2
      }

      // Spawn the swarms with slight delays between them for visual effect
      for (let i = 0; i < swarmsToSpawn; i++) {
        // Use different formations/patterns for variety
        this.spawnAlienFlock()
      }

      this.lastFlockSpawnTime = currentTime
    }
  }


  private spawnAlienFlock(): void {
    const bounds = this.getScreenBounds()

    // Assign unique swarm ID for this entire swarm
    const currentSwarmId = this.nextSwarmId++

    // Alternating difficulty: Swarms only upgrade on ODD waves (3, 5, 7...)
    // Wave 1→1, Wave 2→1, Wave 3→2, Wave 4→2, Wave 5→3, Wave 6→3, etc.
    const swarmEffectiveWave = 1 + Math.floor((this.wave - 1) / 2)

    // Determine swarm type based on swarm difficulty
    let swarmType: SwarmType
    let patterns: FlockPattern[]

    if (swarmEffectiveWave === 1) {
      // Swarm level 1 (Waves 1-2): Scout swarms only - basic patterns, NO FIRING
      swarmType = 'scout'
      patterns = ['wave', 'circle-strafe', 'spiral-wide']
    } else if (swarmEffectiveWave === 2) {
      // Swarm level 2 (Waves 3-4): Introduce fighters early with variety
      swarmType = Math.random() < 0.5 ? 'scout' : 'fighter'
      patterns = ['wave', 'circle-strafe', 'spiral-wide', 'spiral-tight', 'spiral', 'pincer']
    } else if (swarmEffectiveWave === 3) {
      // Swarm level 3 (Waves 5-6): More fighters, introduce assault and interceptor
      const roll = Math.random()
      swarmType = roll < 0.4 ? 'fighter' : roll < 0.6 ? 'scout' : roll < 0.8 ? 'assault' : 'interceptor'
      patterns = ['wave', 'circle-strafe', 'spiral-tight', 'spiral', 'pincer', 'dive-aggressive']
    } else if (swarmEffectiveWave <= 6) {
      // Swarm level 4-6 (Waves 7-12): ASSAULT DOMINATES - interceptors add tactical variety!
      const roll = Math.random()
      swarmType = roll < 0.4 ? 'assault' : roll < 0.65 ? 'fighter' : roll < 0.85 ? 'elite' : 'interceptor'
      patterns = ['spiral-tight', 'dive-aggressive', 'pincer', 'kamikaze', 'circle-strafe']
    } else if (swarmEffectiveWave <= 9) {
      // Swarm level 7-9 (Waves 13-18): Elite and assault - MAXIMUM AGGRESSION + interceptors
      const roll = Math.random()
      swarmType = roll < 0.5 ? 'elite' : roll < 0.8 ? 'assault' : 'interceptor'
      patterns = ['spiral-tight', 'dive-aggressive', 'pincer', 'kamikaze', 'circle-strafe']
    } else if (swarmEffectiveWave <= 12) {
      // Swarm level 10-12 (Waves 19-24): Elite swarms dominate with interceptor support
      const roll = Math.random()
      if (roll < 0.45) {
        swarmType = 'elite'
      } else if (roll < 0.75) {
        swarmType = 'assault'
      } else if (roll < 0.9) {
        swarmType = 'interceptor'
      } else {
        swarmType = 'fighter'
      }
      patterns = ['spiral-tight', 'spiral-wide', 'circle-strafe', 'pincer', 'wave']
    } else {
      // Swarm level 13+ (Waves 25+): MAXIMUM CHAOS - all types including smart interceptors
      const roll = Math.random()
      if (roll < 0.5) {
        swarmType = 'elite'
      } else if (roll < 0.75) {
        swarmType = 'assault'
      } else if (roll < 0.9) {
        swarmType = 'interceptor'
      } else {
        swarmType = 'fighter'
      }
      patterns = ['spiral-tight', 'spiral-wide', 'circle-strafe', 'pincer', 'wave', 'kamikaze']
    }

    const pattern = patterns[Math.floor(Math.random() * patterns.length)]

    // Formation sizes - grow more aggressively to create longer chains and garlands
    let minSize, maxSize, baseChainLength
    if (swarmType === 'scout') {
      minSize = 5; maxSize = 12 // Start larger
      baseChainLength = 1.0 // Multiplier for chain formations
    } else if (swarmType === 'fighter') {
      minSize = 7; maxSize = 18 // Longer chains
      baseChainLength = 1.3
    } else if (swarmType === 'assault') {
      minSize = 10; maxSize = 25 // Long assault chains
      baseChainLength = 1.6
    } else if (swarmType === 'interceptor') {
      minSize = 8; maxSize = 20 // Medium tactical chains
      baseChainLength = 1.4
    } else { // elite
      minSize = 12; maxSize = 30 // Very long elite chains
      baseChainLength = 1.8
    }

    // Progressive scaling - forms longer and more complex chains with each wave
    // Wave 1-3: Normal sizes
    // Wave 4-6: +30% length
    // Wave 7-10: +60% length, start creating double chains
    // Wave 11+: +100% length, complex garlands and multi-chain patterns
    const waveMultiplier = 1.0 + (swarmEffectiveWave - 1) * 0.15 // 15% per level
    const chainLength = baseChainLength * waveMultiplier
    
    // Calculate formation size with wave progression
    const waveBonus = Math.floor((swarmEffectiveWave - 1) * 1.5) // More aggressive growth
    const baseFormationSize = minSize + waveBonus
    const formationSize = Math.min(Math.floor(baseFormationSize * chainLength), maxSize)

    // Always spawn FAR from the ship's current position
    const shipPos = this.ship.getPosition()
    const minDistanceFromShip = 25 // Must be at least 25 units away from ship
    const farDistance = 10 // Spawn well outside screen bounds

    let spawnX: number
    let spawnY: number
    let side: number
    let attempts = 0
    let distanceFromShip = 0

    // Try to find a spawn position far from the ship
    do {
      side = Math.floor(Math.random() * 4)

      switch (side) {
        case 0: // Top
          spawnX = (Math.random() - 0.5) * bounds.width * 0.8
          spawnY = bounds.top + farDistance
          break
        case 1: // Bottom
          spawnX = (Math.random() - 0.5) * bounds.width * 0.8
          spawnY = bounds.bottom - farDistance
          break
        case 2: // Left
          spawnX = bounds.left - farDistance
          spawnY = (Math.random() - 0.5) * bounds.height * 0.8
          break
        case 3: // Right
        default:
          spawnX = bounds.right + farDistance
          spawnY = (Math.random() - 0.5) * bounds.height * 0.8
          break
      }

      // Calculate distance from ship
      const dx = spawnX - shipPos.x
      const dy = spawnY - shipPos.y
      distanceFromShip = Math.sqrt(dx * dx + dy * dy)
      attempts++

    } while (distanceFromShip < minDistanceFromShip && attempts < 10)

    // Choose spawn formation - favor chain/garland patterns on higher waves
    let formations: string[]
    if (swarmEffectiveWave <= 2) {
      // Early waves: simple patterns
      formations = ['spiral', 'arc', 'circle', 'v-formation', 'line', 'wave']
    } else if (swarmEffectiveWave <= 4) {
      // Mid waves: introduce chains
      formations = ['spiral', 'arc', 'circle', 'line', 'wave', 'lissajous', 'chain-straight', 'chain-sine']
    } else if (swarmEffectiveWave <= 7) {
      // Higher waves: more chain patterns
      formations = ['chain-straight', 'chain-sine', 'chain-spiral', 'garland', 'ribbon', 'wave', 'lissajous', 'double-helix']
    } else {
      // Very high waves: complex multi-chain patterns
      formations = ['chain-straight', 'chain-sine', 'chain-spiral', 'chain-spiral-double', 'garland', 'garland-double', 'ribbon', 'ribbon-wave', 'snake-chain', 'flowing-ribbon']
    }
    const formation = formations[Math.floor(Math.random() * formations.length)]

    // Create formation - each ship spawns at a unique position in the geometric pattern
    for (let i = 0; i < formationSize; i++) {
      const offset = this.calculateFormationOffset(i, formationSize, formation, side)
      const individualSpawnPos = new THREE.Vector3(
        spawnX + offset.x,
        spawnY + offset.y,
        0
      )

      const flock = new AlienFlock(pattern, swarmType, individualSpawnPos, formationSize, this.wave, i, currentSwarmId)
      flock.setBulletPool(this.bulletPool)
      flock.setTorpedoPool(this.torpedoPool)
      this.alienFlocks.push(flock)
      this.scene.add(flock.getMesh())
    }

    // Play warning sound and show small notification for swarm spawns
    this.soundManager.playSwarmSound()

    // Show small notification with swarm type and size
    const t = this.i18n.getTranslations()
    const swarmTypeName = t.swarmTypes[swarmType]
    const notificationText = `🛸 ${swarmTypeName} (${formationSize})`

    // Swarm type colors for notification
    const swarmColors: Record<SwarmType, string> = {
      scout: '#00ffff',
      fighter: '#00ff00',
      assault: '#ff6600',
      elite: '#ff00ff',
      interceptor: '#ffff00' // Yellow for tactical interceptors
    }

    this.hud.showPowerUpNotification(notificationText, swarmColors[swarmType], 1.5, 'small')
  }

  private calculateFormationOffset(index: number, total: number, formation: string, side: number): { x: number, y: number } {
    // Calculate spacing between ships
    const baseSpacing = 1.2 // Base distance between ships
    const progress = index / Math.max(total - 1, 1) // 0 to 1

    switch (formation) {
      case 'spiral': {
        // Archimedean spiral: r = a * theta
        const angle = progress * Math.PI * 4 // 2 full rotations
        const radius = progress * 3.0
        return {
          x: Math.cos(angle) * radius,
          y: Math.sin(angle) * radius
        }
      }

      case 'arc': {
        // Curved arc formation
        const arcAngle = progress * Math.PI * 0.6 - Math.PI * 0.3 // 108° arc centered
        const radius = 4.0
        // Perpendicular to spawn side
        if (side === 0 || side === 1) {
          // Top/bottom: arc along x-axis
          return {
            x: Math.sin(arcAngle) * radius,
            y: (Math.cos(arcAngle) - 1) * radius * 0.5
          }
        } else {
          // Left/right: arc along y-axis
          return {
            x: (Math.cos(arcAngle) - 1) * radius * 0.5,
            y: Math.sin(arcAngle) * radius
          }
        }
      }

      case 'circle': {
        // Perfect circle formation
        const angle = (index / total) * Math.PI * 2
        const radius = Math.max(2.0, total * 0.25)
        return {
          x: Math.cos(angle) * radius,
          y: Math.sin(angle) * radius
        }
      }

      case 'v-formation': {
        // Classic V formation
        const isLeft = index < total / 2
        const sideIndex = isLeft ? index : index - Math.floor(total / 2)
        const sign = isLeft ? -1 : 1
        return {
          x: sign * sideIndex * baseSpacing * 1.5,
          y: -sideIndex * baseSpacing * 0.8
        }
      }

      case 'line': {
        // Straight line formation perpendicular to approach
        const centered = (index - total / 2) * baseSpacing
        if (side === 0 || side === 1) {
          // Top/bottom: line along x-axis
          return { x: centered, y: 0 }
        } else {
          // Left/right: line along y-axis
          return { x: 0, y: centered }
        }
      }

      case 'wave': {
        // Sine wave formation
        const waveLength = 2.0
        const amplitude = 2.0
        const x = (index - total / 2) * baseSpacing
        const y = Math.sin((x / total) * Math.PI * waveLength) * amplitude
        if (side === 0 || side === 1) {
          return { x, y }
        } else {
          return { x: y, y: x }
        }
      }

      case 'lissajous': {
        // Lissajous curve (3:2 ratio for interesting pattern)
        const t = progress * Math.PI * 2
        const scale = 2.5
        return {
          x: Math.sin(3 * t) * scale,
          y: Math.sin(2 * t) * scale
        }
      }

      case 'double-helix': {
        // DNA-like double helix
        const angle = progress * Math.PI * 4
        const radius = 1.5
        const isFirstHelix = index % 2 === 0
        const phase = isFirstHelix ? 0 : Math.PI
        return {
          x: Math.cos(angle + phase) * radius,
          y: progress * total * 0.4 - total * 0.2
        }
      }

      case 'diamond': {
        // Diamond/rhombus formation
        const quarterSize = Math.ceil(total / 4)
        const side = Math.floor(index / quarterSize)
        const sideProgress = (index % quarterSize) / Math.max(quarterSize - 1, 1)

        switch (side) {
          case 0: // Top-right edge
            return {
              x: sideProgress * 3,
              y: -sideProgress * 3
            }
          case 1: // Bottom-right edge
            return {
              x: 3 - sideProgress * 3,
              y: -3 - sideProgress * 3
            }
          case 2: // Bottom-left edge
            return {
              x: -sideProgress * 3,
              y: -6 + sideProgress * 3
            }
          default: // Top-left edge
            return {
              x: -3 + sideProgress * 3,
              y: -3 + sideProgress * 3
            }
        }
        // Every side is covered above; this only closes the fall-through path
        // the linter insists a case body must not have.
        return { x: 0, y: 0 }
      }

      case 'chain-straight': {
        // Long straight chain - ships in a line
        const offset = (index - total / 2) * baseSpacing
        if (side === 0 || side === 1) {
          // Top/bottom: horizontal chain
          return { x: offset, y: 0 }
        } else {
          // Left/right: vertical chain
          return { x: 0, y: offset }
        }
      }

      case 'chain-sine': {
        // Sine wave chain - flowing wave pattern
        const chainLength = total * baseSpacing
        const x = (index - total / 2) * baseSpacing
        const wavePhase = (x / chainLength) * Math.PI * 3 // Multiple waves along chain
        const amplitude = 2.5
        const y = Math.sin(wavePhase) * amplitude
        if (side === 0 || side === 1) {
          return { x, y }
        } else {
          return { x: y, y: x }
        }
      }

      case 'chain-spiral': {
        // Spiral chain - ships follow a spiral path
        const spiralTurns = 2.5 // Number of full rotations
        const angle = progress * Math.PI * 2 * spiralTurns
        const radius = progress * 4.5 // Expanding spiral
        return {
          x: Math.cos(angle) * radius,
          y: Math.sin(angle) * radius
        }
      }

      case 'chain-spiral-double': {
        // Double spiral chain - two intertwined spirals
        const spiralTurns = 3.0
        const isFirstSpiral = index % 2 === 0
        const phase = isFirstSpiral ? 0 : Math.PI
        const normalizedIndex = Math.floor(index / 2) / Math.max(Math.floor(total / 2) - 1, 1)
        const angle = normalizedIndex * Math.PI * 2 * spiralTurns + phase
        const radius = normalizedIndex * 5.0
        const offset = isFirstSpiral ? 0 : 1.2 // Slight offset for second spiral
        return {
          x: Math.cos(angle) * (radius + offset),
          y: Math.sin(angle) * (radius + offset)
        }
      }

      case 'garland': {
        // Garland pattern - decorative curved chain
        const garlandLength = total * baseSpacing * 1.8
        const x = (index - total / 2) * baseSpacing
        // Create a smooth garland curve (sine wave with varying amplitude)
        const phase1 = (x / garlandLength) * Math.PI * 4
        const phase2 = (x / garlandLength) * Math.PI * 2
        const amplitude = 3.0 + Math.sin(phase2) * 1.5 // Varying amplitude
        const y = Math.sin(phase1) * amplitude
        if (side === 0 || side === 1) {
          return { x, y }
        } else {
          return { x: y, y: x }
        }
      }

      case 'garland-double': {
        // Double garland - two parallel flowing garlands
        const isFirstGarland = index % 2 === 0
        const garlandIndex = Math.floor(index / 2)
        const garlandTotal = Math.ceil(total / 2)
        const garlandProgress = garlandIndex / Math.max(garlandTotal - 1, 1)
        const garlandLength = garlandTotal * baseSpacing * 1.8
        const x = (garlandProgress - 0.5) * garlandLength
        const phase1 = (garlandProgress) * Math.PI * 4
        const phase2 = (garlandProgress) * Math.PI * 2
        const baseAmplitude = 3.0 + Math.sin(phase2) * 1.5
        const offset = isFirstGarland ? 1.5 : -1.5 // Separate the two garlands
        const y = Math.sin(phase1) * baseAmplitude + offset
        if (side === 0 || side === 1) {
          return { x, y }
        } else {
          return { x: y, y: x }
        }
      }

      case 'ribbon': {
        // Flowing ribbon - smooth curved band
        const ribbonLength = total * baseSpacing * 2.0
        const x = (index - total / 2) * baseSpacing
        // Create ribbon with smooth curves
        const phase = (x / ribbonLength) * Math.PI * 5
        const y = Math.sin(phase) * 2.0 + Math.sin(phase * 2.3) * 1.0 // Combined frequencies
        if (side === 0 || side === 1) {
          return { x, y }
        } else {
          return { x: y, y: x }
        }
      }

      case 'ribbon-wave': {
        // Wavy ribbon - flowing ribbon with wave motion
        const ribbonLength = total * baseSpacing * 2.2
        const x = (index - total / 2) * baseSpacing
        const phase1 = (x / ribbonLength) * Math.PI * 6
        const phase2 = (x / ribbonLength) * Math.PI * 3
        // Complex wave pattern
        const y = Math.sin(phase1) * 2.5 + Math.cos(phase2) * 1.5 + Math.sin(phase1 * 1.7) * 0.8
        if (side === 0 || side === 1) {
          return { x, y }
        } else {
          return { x: y, y: x }
        }
      }

      case 'snake-chain': {
        // Snake-like chain - undulating path
        const snakeLength = total * baseSpacing * 1.6
        const x = (index - total / 2) * baseSpacing
        const snakePhase = (x / snakeLength) * Math.PI * 4
        // Snake undulation
        const y = Math.sin(snakePhase) * 3.0 + Math.sin(snakePhase * 1.5) * 1.2
        // Add slight S-curve effect
        const sCurve = Math.sin((x / snakeLength) * Math.PI) * 0.5
        if (side === 0 || side === 1) {
          return { x, y: y + sCurve }
        } else {
          return { x: y + sCurve, y: x }
        }
      }

      case 'flowing-ribbon': {
        // Flowing ribbon - most complex and beautiful pattern
        const ribbonLength = total * baseSpacing * 2.5
        const x = (index - total / 2) * baseSpacing
        const t = x / ribbonLength
        // Multiple frequency components for complex flow
        const phase1 = t * Math.PI * 7
        const phase2 = t * Math.PI * 4.3
        const phase3 = t * Math.PI * 2.1
        // Layered wave pattern
        const y = Math.sin(phase1) * 2.0 +
                  Math.cos(phase2) * 1.5 +
                  Math.sin(phase3) * 0.8 +
                  Math.sin(phase1 * 2.7) * 0.5
        // Add gradual amplitude modulation
        const amplitudeMod = 1.0 + Math.sin(t * Math.PI * 1.2) * 0.3
        if (side === 0 || side === 1) {
          return { x, y: y * amplitudeMod }
        } else {
          return { x: y * amplitudeMod, y: x }
        }
      }

      default:
        return { x: 0, y: 0 }
    }
  }

  private handleShipFlockCollision(flock: AlienFlock, flockIndex: number): void {
    // Check if ship is invincible
    if (this.ship.isInvincibleState()) {
      return
    }

    // Check if ship has shield
    if (this.ship.hasShieldActive()) {
      this.ship.decrementShieldHits()

      // Remove the flock member
      this.scene.remove(flock.getMesh())
      this.alienFlocks.splice(flockIndex, 1)

      // Create explosion effect - cyan/teal
      this.particleSystem.createExplosion(flock.getPosition(), 0x00cccc, 20)

      // Create flash light - cyan
      this.visualEffects.createFlashLight(flock.getPosition(), 0x00ccff, 60, 0.2)

      // Shake and sound
      this.cameraController.addShake('impact', 0.4)
      this.soundManager.playHit()

      return
    }

    // Remove one life
    this.lives--

    // Reduce buildups on death (keep 75%)
    this.ship.reduceBuildupsOnDeath()

    // Remove the flock member
    this.scene.remove(flock.getMesh())
    this.alienFlocks.splice(flockIndex, 1)

    // Create explosion effect - cyan/teal
    this.particleSystem.createExplosion(flock.getPosition(), 0x00cccc, 25)

    // Create flash light - cyan
    this.visualEffects.createFlashLight(flock.getPosition(), 0x00ccff, 80, 0.25)

    // Shake and sound
    this.cameraController.addShake('explosion', 0.7)
    this.soundManager.playDeath()

    if (this.lives <= 0) {
      this.gameOver = true
      this.highScoreManager.save(this.score)
      this.hud.showGameOver(this.score, false, this.highScoreManager.getTopScores())
    } else {
      this.ship.reset()
      const respawnTimer = setTimeout(() => {
        this.activeTimeouts.delete(respawnTimer as any)
        this.soundManager.playRespawn()
      }, 200)
      this.activeTimeouts.add(respawnTimer as any)
    }
  }

  private handleBulletFlockCollision(bullet: Bullet, flock: AlienFlock, bulletIndex: number, flockIndex: number): void {
    this.bulletPool.release(bullet)
    this.bullets.splice(bulletIndex, 1)

    // Spawn buildup at flock death position (pass swarm ID)
    this.spawnBuildup(flock.getPosition(), flock.getSwarmId())

    // Remove flock member
    this.scene.remove(flock.getMesh())
    this.alienFlocks.splice(flockIndex, 1)

    // Create explosion effect - cyan/teal
    this.particleSystem.createExplosion(flock.getPosition(), 0x00cccc, 20)

    // Create flash light effect - cyan
    this.visualEffects.createFlashLight(flock.getPosition(), 0x00ccff, 60, 0.2)

    // Create screen shake effect
    this.cameraController.addShake('impact', 0.4)

    // Play explosion sound with positional panning based on flock position
    const bulletFlockPos = flock.getPosition()
    this.soundManager.playPositionalSfx('alienExplosion', bulletFlockPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

    // Add score (with multiplier) - lower than regular aliens
    const multiplier = this.ship.getScoreMultiplier()
    const baseScore = 50 // Smaller score since they're weaker
    this.score += baseScore * multiplier
  }

  private handleFlockAsteroidCollision(flock: AlienFlock, flockIndex: number, asteroid: Asteroid): void {
    // Spawn buildup at flock death position (pass swarm ID)
    this.spawnBuildup(flock.getPosition(), flock.getSwarmId())

    // Remove flock member (swarm dies)
    this.scene.remove(flock.getMesh())
    this.alienFlocks.splice(flockIndex, 1)

    // Create explosion effect - cyan/teal
    this.particleSystem.createExplosion(flock.getPosition(), 0x00cccc, 20)

    // Create flash light effect - cyan
    this.visualEffects.createFlashLight(flock.getPosition(), 0x00ccff, 60, 0.2)

    // Play explosion sound with positional panning based on flock position
    const flockAsteroidPos = flock.getPosition()
    this.soundManager.playPositionalSfx('alienExplosion', flockAsteroidPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

    // Add score (with multiplier) - same as shooting them
    const multiplier = this.ship.getScoreMultiplier()
    const baseScore = 50
    this.score += baseScore * multiplier

    // Apply MASSIVE momentum transfer to asteroid - visibly bounces rocks toward player!
    // Calculate direction from asteroid to ship (bias toward ship most of the time)
    const asteroidPos = asteroid.getPosition()
    const shipPos = this.ship.getPosition()
    const directionToShip = new THREE.Vector3()
      .subVectors(shipPos, asteroidPos)
      .normalize()

    // Add randomness (±20 degrees) so it's "most of the time" toward ship, not always
    const randomAngle = (Math.random() - 0.5) * (Math.PI / 4.5) // ±20 degrees
    const cos = Math.cos(randomAngle)
    const sin = Math.sin(randomAngle)

    // Rotate direction vector
    const deflectedX = directionToShip.x * cos - directionToShip.y * sin
    const deflectedY = directionToShip.x * sin + directionToShip.y * cos

    // Create VERY STRONG swarm impact velocity (visibly bounces asteroids!)
    // Swarm hits are 20-30x stronger than bullet impacts for dramatic visible bounce
    const swarmImpactStrength = 20.0 + Math.random() * 10.0 // 20-30 total momentum (was 3.5-5.0)
    const swarmVelocity = new THREE.Vector3(
      deflectedX * swarmImpactStrength,
      deflectedY * swarmImpactStrength,
      0
    )

    // Apply momentum transfer (no damage, just dramatic velocity change)
    asteroid.takeDamage(0, swarmVelocity)

    // Stronger shake for dramatic bounce effect
    this.cameraController.addShake('impact', 0.7) // Increased from 0.5

    // NOTE: Asteroid takes no damage and survives the collision, but bounces dramatically!
  }

  private handleWeaponArmAsteroidCollision(arm: RotatingWeaponArm, asteroid: Asteroid, _asteroidIndex: number, weaponSystem: any): void {
    this.soundManager.playWeaponArmHit()
    // Calculate impact velocity from rotating weapon (tangential velocity)
    const weaponVelocity = arm.getVelocity()

    // Deal damage to asteroid with momentum transfer
    const isDestroyed = asteroid.takeDamage(1, weaponVelocity)

    if (isDestroyed) {
      // The rock collapses into its fragments (visual ghost, see
      // triggerShatterAnimation) instead of disappearing in one frame.
      asteroid.triggerShatterAnimation()
      this.maybeSpawnDiamond(asteroid)

      // Create explosion effect
      this.particleSystem.createExplosion(asteroid.getPosition(), 0xff6600, 20)

      // Create flash light effect - orange flash
      this.visualEffects.createFlashLight(asteroid.getPosition(), 0xff6600, 60, 0.2)

      // Create screen shake effect
      this.cameraController.addShake('impact', 0.5)

      // Play explosion sound with positional panning based on asteroid position
      const weaponAsteroidPos = asteroid.getPosition()
      this.soundManager.playPositionalSfx('explosion', weaponAsteroidPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

      // Add to score based on asteroid size (with multiplier)
      const multiplier = this.ship.getScoreMultiplier()
      switch (asteroid.getSize()) {
        case 'xlarge':
          this.score += 10 * multiplier
          this.splitAsteroid(asteroid)
          break
        case 'large':
          this.score += 20 * multiplier
          this.splitAsteroid(asteroid)
          break
        case 'medium':
          this.score += 50 * multiplier
          this.splitAsteroid(asteroid)
          break
        case 'small':
          this.score += 100 * multiplier
          this.splitAsteroid(asteroid)
          break
        case 'tiny':
          this.score += 150 * multiplier
          break
      }

      // Remove the weapon arm
      this.scene.remove(arm.getMesh())
      weaponSystem.removeArm(arm)
      // Level completion check is handled in checkForLevelCompletion() at end of update()
    } else {
      // Asteroid still alive - create smaller hit effect
      this.particleSystem.createExplosion(asteroid.getPosition(), 0xff8833, 5)
      this.visualEffects.createFlashLight(asteroid.getPosition(), 0xff8833, 40, 0.15)
      this.cameraController.addShake('impact', 0.2)
      this.soundManager.playHit()

      // Weapon arm is destroyed on hit regardless
      this.scene.remove(arm.getMesh())
      weaponSystem.removeArm(arm)
    }
  }

  private handleWeaponArmAlienCollision(arm: RotatingWeaponArm, alien: AlienShip, alienIndex: number, weaponSystem: any): void {
    this.soundManager.playWeaponArmHit()
    // Spawn buildup at alien death position
    this.spawnBuildup(alien.getPosition())

    // Remove alien
    this.scene.remove(alien.getMesh())
    this.aliens.splice(alienIndex, 1)

    // Create explosion effect
    this.particleSystem.createExplosion(alien.getPosition(), 0xff3366, 30)

    // Create flash light effect - pink/red for alien
    this.visualEffects.createFlashLight(alien.getPosition(), 0xff3366, 80, 0.25)

    // Create screen shake effect
    this.cameraController.addShake('explosion', 0.5)

    // Play explosion sound with positional panning based on alien position
    const weaponAlienPos = alien.getPosition()
    this.soundManager.playPositionalSfx('alienExplosion', weaponAlienPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

    // Add score based on difficulty (with multiplier)
    const multiplier = this.ship.getScoreMultiplier()
    const baseScore = 200 + (alien.getDifficultyLevel() * 50)
    this.score += baseScore * multiplier

    // Remove the weapon arm
    this.scene.remove(arm.getMesh())
    weaponSystem.removeArm(arm)
  }

  private handleWeaponArmFlockCollision(arm: RotatingWeaponArm, flock: AlienFlock, flockIndex: number, weaponSystem: any): void {
    this.soundManager.playWeaponArmHit()
    // Spawn buildup at flock death position (pass swarm ID)
    this.spawnBuildup(flock.getPosition(), flock.getSwarmId())

    // Remove flock member
    this.scene.remove(flock.getMesh())
    this.alienFlocks.splice(flockIndex, 1)

    // Create explosion effect - cyan/teal
    this.particleSystem.createExplosion(flock.getPosition(), 0x00cccc, 20)

    // Create flash light effect - cyan
    this.visualEffects.createFlashLight(flock.getPosition(), 0x00ccff, 60, 0.2)

    // Create screen shake effect
    this.cameraController.addShake('impact', 0.4)

    // Play explosion sound with positional panning based on flock position
    const weaponFlockPos = flock.getPosition()
    this.soundManager.playPositionalSfx('alienExplosion', weaponFlockPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

    // Add score (with multiplier)
    const multiplier = this.ship.getScoreMultiplier()
    const baseScore = 50
    this.score += baseScore * multiplier

    // Remove the weapon arm
    this.scene.remove(arm.getMesh())
    weaponSystem.removeArm(arm)
  }

  private handleMissileAsteroidCollision(missile: HomingMissile, asteroid: Asteroid, missileIndex: number, _asteroidIndex: number): void {
    // Get missile velocity before removing it
    const missileVelocity = missile.getVelocity()

    // Remove missile
    this.homingMissilePool.release(missile)
    this.homingMissiles.splice(missileIndex, 1)

    // Homing missiles deal 3x damage compared to regular bullets (3 damage vs 1)
    // This makes them more powerful and can destroy larger asteroids faster
    const isDestroyed = asteroid.takeDamage(3, missileVelocity)

    if (isDestroyed) {
      // Remove asteroid from scene and array
      // Collapse into the fragments rather than blinking out (see
      // triggerShatterAnimation); the update loop drops the ghost later.
      asteroid.triggerShatterAnimation()
      this.maybeSpawnDiamond(asteroid)

      // Create explosion effect - red/orange for missile impact
      this.particleSystem.createExplosion(asteroid.getPosition(), 0xff3300, 25)

      // Create flash light effect - bright red-orange flash
      this.visualEffects.createFlashLight(asteroid.getPosition(), 0xff3300, 100, 0.3)

      // Create screen shake effect (stronger than bullet)
      this.cameraController.addShake('explosion', 0.7)

      // Play explosion sound with positional panning based on asteroid position
      const missileAsteroidPos = asteroid.getPosition()
      this.soundManager.playPositionalSfx('explosion', missileAsteroidPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

      // Add to score based on asteroid size (with multiplier)
      const multiplier = this.ship.getScoreMultiplier()
      switch (asteroid.getSize()) {
        case 'xlarge':
          this.score += 10 * multiplier
          this.splitAsteroid(asteroid, missileVelocity)
          break
        case 'large':
          this.score += 20 * multiplier
          this.splitAsteroid(asteroid, missileVelocity)
          break
        case 'medium':
          this.score += 50 * multiplier
          this.splitAsteroid(asteroid, missileVelocity)
          break
        case 'small':
          this.score += 100 * multiplier
          this.splitAsteroid(asteroid, missileVelocity)
          break
        case 'tiny':
          this.score += 150 * multiplier
          break
      }

      // Chance to spawn buildup or power-up when asteroid is destroyed
      this.spawnBuildupOrPowerUp(asteroid.getPosition())
      this.maybeSpawnDiamond(asteroid)
      // Level completion check is handled in checkForLevelCompletion() at end of update()
    } else {
      // Asteroid still alive - create hit effect
      this.particleSystem.createExplosion(asteroid.getPosition(), 0xff6600, 8)
      this.visualEffects.createFlashLight(asteroid.getPosition(), 0xff6600, 50, 0.2)
      this.cameraController.addShake('impact', 0.3)
      this.soundManager.playHit()
    }
  }

  private handleMissileAlienCollision(missile: HomingMissile, alien: AlienShip, missileIndex: number, alienIndex: number): void {
    this.homingMissilePool.release(missile)
    this.homingMissiles.splice(missileIndex, 1)

    // Spawn buildup at alien death position
    this.spawnBuildup(alien.getPosition())

    // Remove alien
    this.scene.remove(alien.getMesh())
    this.aliens.splice(alienIndex, 1)

    // Create explosion effect - red/pink for missile vs alien
    this.particleSystem.createExplosion(alien.getPosition(), 0xff0066, 35)

    // Create flash light effect - bright pink/red
    this.visualEffects.createFlashLight(alien.getPosition(), 0xff0066, 120, 0.3)

    // Create screen shake effect (strong impact)
    this.cameraController.addShake('explosion', 0.8)

    // Play explosion sound with positional panning based on alien position
    const missileAlienPos = alien.getPosition()
    this.soundManager.playPositionalSfx('alienExplosion', missileAlienPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

    // Add score based on difficulty (with multiplier)
    const multiplier = this.ship.getScoreMultiplier()
    const baseScore = 200 + (alien.getDifficultyLevel() * 50) // 250-700 points
    this.score += baseScore * multiplier

    // Good chance to spawn power-up from aliens
    if (Math.random() < 0.40) {
      this.spawnPowerUp()
    }
  }

  private handleMissileFlockCollision(missile: HomingMissile, flock: AlienFlock, missileIndex: number, flockIndex: number): void {
    this.homingMissilePool.release(missile)
    this.homingMissiles.splice(missileIndex, 1)

    // Spawn buildup at flock death position (pass swarm ID)
    this.spawnBuildup(flock.getPosition(), flock.getSwarmId())

    // Remove flock member
    this.scene.remove(flock.getMesh())
    this.alienFlocks.splice(flockIndex, 1)

    // Create explosion effect - cyan/red mix for missile vs flock
    this.particleSystem.createExplosion(flock.getPosition(), 0xff3399, 25)

    // Create flash light effect - pink/cyan mix
    this.visualEffects.createFlashLight(flock.getPosition(), 0xff3399, 80, 0.25)

    // Create screen shake effect
    this.cameraController.addShake('impact', 0.4)

    // Play explosion sound with positional panning based on flock position
    const weaponFlockPos = flock.getPosition()
    this.soundManager.playPositionalSfx('alienExplosion', weaponFlockPos.x + this.PLAYFIELD_WIDTH / 2, this.PLAYFIELD_WIDTH)

    // Add score (with multiplier)
    const multiplier = this.ship.getScoreMultiplier()
    const baseScore = 50
    this.score += baseScore * multiplier
  }

  /** Spawn buildup first (if not maxed), otherwise power-up. Used by asteroid destruction. */
  private spawnBuildupOrPowerUp(position: THREE.Vector3): void {
    // Check available buildup types (not maxed out)
    const availableTypes = this.ship.getAvailableBuildupTypes()

    if (availableTypes.length > 0) {
      // Spawn a random buildup from available types
      const randomType = availableTypes[Math.floor(Math.random() * availableTypes.length)]
      const buildup = new Buildup(position.clone(), randomType)
      this.buildups.push(buildup)
      this.scene.add(buildup.getMesh())
    } else {
      // All buildups maxed, spawn power-up instead
      this.spawnPowerUp(position)
    }
  }

  private spawnBuildup(position: THREE.Vector3, swarmId?: number): void {
    // Check available buildup types (not maxed out)
    const availableTypes = this.ship.getAvailableBuildupTypes()

    // If all buildups are maxed, spawn a regular power-up instead (at same location)
    // BUT: only one per swarm, and not every swarm (50% chance)
    if (availableTypes.length === 0) {
      // If this is from a swarm member
      if (swarmId !== undefined) {
        // Check if this swarm has already dropped an item
        if (this.swarmsWithDrops.has(swarmId)) {
          return // Already dropped something from this swarm
        }

        // 50% chance to drop a power-up when all buildups are maxed
        if (Math.random() < 0.5) {
          this.spawnPowerUp(position)
          this.swarmsWithDrops.add(swarmId) // Mark this swarm as having dropped
        }
      } else {
        // Not from a swarm (e.g., from aliens), 100% spawn power-up when buildups maxed
        this.spawnPowerUp(position)
      }
      return
    }

    // Normal buildup spawning (buildups not maxed)
    // 50% chance to spawn buildup from aliens (for balance)
    if (swarmId === undefined && Math.random() > 0.5) {
      return // Skip buildup spawn (50% chance)
    }

    // Randomly choose from available types
    const randomType = availableTypes[Math.floor(Math.random() * availableTypes.length)]

    const buildup = new Buildup(position.clone(), randomType)
    this.buildups.push(buildup)
    this.scene.add(buildup.getMesh())
  }

  private handleBuildupCollection(buildup: Buildup, index: number): void {
    // Remove buildup from scene and array
    this.scene.remove(buildup.getMesh())
    this.buildups.splice(index, 1)

    // Apply buildup to ship
    const type = buildup.getBuildupType()
    const wasAdded = this.ship.addBuildup(type)

    // If buildup was already maxed (shouldn't happen with smart spawning, but safety check)
    if (!wasAdded) {
      // Just play a small feedback and don't show notification
      this.soundManager.playHit()
      return
    }

    // Create small particle effect based on type
    const t = this.i18n.getTranslations()
    let color: number
    let notificationText: string
    switch (type) {
      case 'speed':
        color = 0x4444ff
        notificationText = `⚡ ${t.buildups.speed} +5% (${this.ship.getSpeedBuildups()}/${10})`
        break
      case 'range':
        color = 0x44ff44
        notificationText = `🎯 ${t.buildups.range} +10% (${this.ship.getRangeBuildups()}/${10})`
        break
      case 'firepower':
        color = 0xff8844
        notificationText = `💥 ${t.buildups.firepower} +8% (${this.ship.getFirepowerBuildups()}/${12})`
        break
      case 'rearFire':
        color = 0xff4444
        notificationText = `🔴 ${t.buildups.rearFire} +1 (${this.ship.getRearFireBuildups()}/${5})`
        break
    }

    // Visual and audio feedback
    this.particleSystem.createExplosion(buildup.getPosition(), color, 10)
    this.soundManager.playPowerUp()
    this.hud.showPowerUpNotification(notificationText, `#${color.toString(16).padStart(6, '0')}`, 1.0, 'medium')
    this.cameraController.addShake('impact', 0.2)

    // Show notification if all buildups are maxed
    if (this.ship.areAllBuildupsMaxed()) {
      const t = this.i18n.getTranslations()
      const buildupTimer = setTimeout(() => {
        this.activeTimeouts.delete(buildupTimer as any)
        this.hud.showPowerUpNotification(`✨ ${t.notifications.allBuildupMaxed}`, '#ffff00', 2.0)
      }, 1000)
      this.activeTimeouts.add(buildupTimer as any)
    }
  }

  public destroy() {
    if (this.isDestroyed) return
    this.isDestroyed = true

    // Cancel a warm-up that has not started yet (an in-flight one cleans up
    // after itself; its rejection is caught by the caller).
    if (this.shaderWarmupTimer !== null) {
      clearTimeout(this.shaderWarmupTimer)
      this.shaderWarmupTimer = null
    }

    // Clear all active timeouts to prevent memory leaks
    this.activeTimeouts.forEach(timerId => clearTimeout(timerId))
    this.activeTimeouts.clear()

    // Remove event listeners
    if (this.windowResizeHandler) {
      window.removeEventListener('resize', this.windowResizeHandler)
    }

    const welcomeScreen = document.getElementById('welcome-screen')
    if (welcomeScreen && this.welcomeScreenClickHandler) {
      welcomeScreen.removeEventListener('click', this.welcomeScreenClickHandler)
    }
    if (this.welcomeScreenKeyHandler) {
      window.removeEventListener('keydown', this.welcomeScreenKeyHandler)
      this.welcomeScreenKeyHandler = undefined
    }

    // Clean up Three.js objects
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose()
        if (object.material instanceof THREE.Material) {
          object.material.dispose()
        }
      }
    })

    this.postFX?.dispose()
    this.renderer.dispose()

    if (this.renderer.domElement.parentElement) {
      this.renderer.domElement.parentElement.removeChild(this.renderer.domElement)
    }

    // Clean up touch input controls
    this.touchInput.disable()

    // Clean up sound manager
    if (this.soundManager) {
      this.soundManager.destroy()
    }
  }
}
