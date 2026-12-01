export const en = {
  // Welcome screen
  welcome: {
    title: 'BLASTEROIDS',
    subtitle: 'CLICK TO START',
    controls: {
      thrust: 'Thrust',
      rotateLeft: 'Rotate Left',
      rotateRight: 'Rotate Right',
    },
  },

  // HUD elements
  hud: {
    score: 'SCORE',
    lives: 'LIVES',
    level: 'LEVEL',
    rocks: 'ROCKS',
    gameOver: 'GAME OVER',
    finalScore: 'FINAL SCORE',
    clickToRestart: 'CLICK TO RESTART',
  },

  // Power-up names
  powerups: {
    rapidFire: 'RAPID FIRE',
    spreadShot: 'SPREAD SHOT',
    cascadingBomb: 'CASCADING BOMB',
    shield: 'SHIELD',
    extraLife: 'EXTRA LIFE',
    score: 'SCORE',
    longRange: 'LONG RANGE',
    rotatingBlades: 'ROTATING BLADES',
    homingMissiles: 'HOMING MISSILES',
    blackHole: 'BLACK HOLE',
    laser: 'LASER',
  },

  // Active effects display
  activeEffects: {
    rapidFire: 'Rapid Fire',
    spreadShot: 'Spread Shot',
    longRange: 'Long Range',
    shield: 'Shield',
    scoreMultiplier: '2X Score',
    laser: 'Laser',
    hits: 'hits',
  },

  // Notifications
  notifications: {
    powerupSummoned: 'POWERUP SUMMONED!',
    summonCooldown: 'Summon on cooldown:',
    allBuildupMaxed: 'ALL BUILDUPS MAXED!',
    fireFrozen: 'FIRE FROZEN!',
    thrustFrozen: 'THRUST FROZEN!',
    shieldOff: 'SHIELD OFF',
    shieldOn: 'SHIELD ON',
    testAlienSpawned: 'Test Alien Spawned!',
    testHelperAlienSpawned: 'TEST: Helper Alien Spawned!',
    testHomingMissiles: 'TEST: HOMING MISSILES!',
    testBlackHoleSpawned: 'TEST: BLACK HOLE SPAWNED!',
    testSwarm: 'TEST:',
    ships: 'ships',
  },

  // Buildup types
  buildups: {
    speed: 'SPEED',
    range: 'RANGE',
    firepower: 'FIREPOWER',
    rearFire: 'REAR FIRE',
  },

  // Swarm types
  swarmTypes: {
    scout: 'Scout',
    fighter: 'Fighter',
    assault: 'Assault',
    elite: 'Elite',
    interceptor: 'Interceptor',
  },

  // Time unit
  time: {
    seconds: 's',
    secondsShort: 's',
  },

  // High scores
  highscores: {
    title: 'HIGH SCORES',
    enterName: 'ENTER YOUR NAME',
    save: 'SAVE',
    topScores: 'TOP SCORE',
    hallOfFame: 'HALL OF FAME',
    rank: '#',
  },

  // Pause menu
  pauseMenu: {
    title: 'PAUSED',
    resume: 'RESUME',
    restart: 'RESTART',
    quit: 'QUIT TO MENU',
  },

  // Cooldown abbreviation
  cooldown: {
    cd: 'CD',
  },

  // Arms/count
  units: {
    arms: 'arms',
  },
}

// Define the Translations type structure without literal types
export type Translations = {
  welcome: {
    title: string
    subtitle: string
    controls: {
      thrust: string
      rotateLeft: string
      rotateRight: string
    }
  }
  hud: {
    score: string
    lives: string
    level: string
    rocks: string
    gameOver: string
    finalScore: string
    clickToRestart: string
  }
  powerups: {
    rapidFire: string
    spreadShot: string
    cascadingBomb: string
    shield: string
    extraLife: string
    score: string
    longRange: string
    rotatingBlades: string
    homingMissiles: string
    blackHole: string
    laser: string
  }
  activeEffects: {
    rapidFire: string
    spreadShot: string
    longRange: string
    shield: string
    scoreMultiplier: string
    laser: string
    hits: string
  }
  notifications: {
    powerupSummoned: string
    summonCooldown: string
    allBuildupMaxed: string
    fireFrozen: string
    thrustFrozen: string
    shieldOff: string
    shieldOn: string
    testAlienSpawned: string
    testHelperAlienSpawned: string
    testHomingMissiles: string
    testBlackHoleSpawned: string
    testSwarm: string
    ships: string
  }
  buildups: {
    speed: string
    range: string
    firepower: string
    rearFire: string
  }
  swarmTypes: {
    scout: string
    fighter: string
    assault: string
    elite: string
    interceptor: string
  }
  time: {
    seconds: string
    secondsShort: string
  }
  highscores: {
    title: string
    enterName: string
    save: string
    topScores: string
    hallOfFame: string
    rank: string
  }
  pauseMenu: {
    title: string
    resume: string
    restart: string
    quit: string
  }
  cooldown: {
    cd: string
  }
  units: {
    arms: string
  }
}
