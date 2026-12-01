import type { Translations } from './en'

export const de: Translations = {
  // Welcome screen
  welcome: {
    title: 'BLASTEROIDS',
    subtitle: 'KLICKEN ZUM STARTEN',
    controls: {
      thrust: 'Schub',
      rotateLeft: 'Links drehen',
      rotateRight: 'Rechts drehen',
    },
  },

  // HUD elements
  hud: {
    score: 'PUNKTE',
    lives: 'LEBEN',
    level: 'LEVEL',
    rocks: 'FELSEN',
    gameOver: 'SPIEL VORBEI',
    finalScore: 'ENDPUNKTZAHL',
    clickToRestart: 'KLICKEN ZUM NEUSTARTEN',
  },

  // Power-up names
  powerups: {
    rapidFire: 'SCHNELLFEUER',
    spreadShot: 'STREUSCHUSS',
    cascadingBomb: 'KASKADENBOMBE',
    shield: 'SCHILD',
    extraLife: 'EXTRA LEBEN',
    score: 'PUNKTE',
    longRange: 'LANGE REICHWEITE',
    rotatingBlades: 'ROTIERENDE KLINGEN',
    homingMissiles: 'LENKRAKETEN',
    blackHole: 'SCHWARZES LOCH',
    laser: 'LASER',
  },

  // Active effects display
  activeEffects: {
    rapidFire: 'Schnellfeuer',
    spreadShot: 'Streuschuss',
    longRange: 'Lange Reichweite',
    shield: 'Schild',
    laser: 'LASER',
    scoreMultiplier: '2X Punkte',
    hits: 'Treffer',
  },

  // Notifications
  notifications: {
    powerupSummoned: 'POWER-UP BESCHWOREN!',
    summonCooldown: 'Beschwörung auf Abklingzeit:',
    allBuildupMaxed: 'ALLE UPGRADES MAXIMIERT!',
    fireFrozen: 'FEUER GEFROREN!',
    thrustFrozen: 'SCHUB GEFROREN!',
    shieldOff: 'SCHILD AUS',
    shieldOn: 'SCHILD AN',
    testAlienSpawned: 'Test-Alien Gespawnt!',
    testHelperAlienSpawned: 'TEST: Helfer-Alien Gespawnt!',
    testHomingMissiles: 'TEST: LENKRAKETEN!',
    testBlackHoleSpawned: 'TEST: SCHWARZES LOCH GESPAWNT!',
    testSwarm: 'TEST:',
    ships: 'Schiffe',
  },

  // Buildup types
  buildups: {
    speed: 'GESCHWINDIGKEIT',
    range: 'REICHWEITE',
    firepower: 'FEUERKRAFT',
    rearFire: 'HECKFEUER',
  },

  // Swarm types
  swarmTypes: {
    scout: 'Späher',
    fighter: 'Jäger',
    assault: 'Angriff',
    elite: 'Elite',
    interceptor: 'Abfangjäger',
  },

  // Time unit
  time: {
    seconds: 's',
    secondsShort: 's',
  },

  // High scores
  highscores: {
    title: 'HOCHSCORING',
    enterName: 'NAMEN EINGEBEN',
    save: 'SPEICHERN',
    topScores: 'BESTER SCORE',
    hallOfFame: 'HOF DER BERÜHMTHEIT',
    rank: '#',
  },

  // Pause menu
  pauseMenu: {
    title: 'PAUSIERT',
    resume: 'WEITER',
    restart: 'NEUSTART',
    quit: 'ZURÜCK ZUM MENÜ',
  },

  // Cooldown abbreviation
  cooldown: {
    cd: 'AZ',
  },

  // Arms/count
  units: {
    arms: 'Arme',
  },
}
