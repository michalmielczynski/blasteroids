import type { Translations } from './en'

export const fr: Translations = {
  // Welcome screen
  welcome: {
    title: 'BLASTEROIDS',
    subtitle: 'CLIQUEZ POUR COMMENCER',
    controls: {
      thrust: 'Poussée',
      rotateLeft: 'Tourner à gauche',
      rotateRight: 'Tourner à droite',
    },
  },

  // HUD elements
  hud: {
    score: 'SCORE',
    lives: 'VIES',
    level: 'NIVEAU',
    rocks: 'ROCHERS',
    gameOver: 'JEU TERMINÉ',
    finalScore: 'SCORE FINAL',
    clickToRestart: 'CLIQUEZ POUR REDÉMARRER',
  },

  // Power-up names
  powerups: {
    rapidFire: 'TIR RAPIDE',
    spreadShot: 'TIR DISPERSÉ',
    cascadingBomb: 'BOMBE EN CASCADE',
    shield: 'BOUCLIER',
    extraLife: 'VIE SUPPLÉMENTAIRE',
    score: 'SCORE',
    longRange: 'LONGUE PORTÉE',
    rotatingBlades: 'LAMES ROTATIVES',
    homingMissiles: 'MISSILES GUIDÉS',
    blackHole: 'TROU NOIR',
    laser: 'LASER',
  },

  // Active effects display
  activeEffects: {
    rapidFire: 'Tir Rapide',
    spreadShot: 'Tir Dispersé',
    longRange: 'Longue Portée',
    shield: 'Bouclier',
    laser: 'LASER',
    scoreMultiplier: '2X Score',
    hits: 'coups',
  },

  // Notifications
  notifications: {
    powerupSummoned: 'POWER-UP INVOQUÉ!',
    summonCooldown: 'Invocation en recharge:',
    allBuildupMaxed: 'TOUTES LES AMÉLIORATIONS MAXIMISÉES!',
    fireFrozen: 'TIR GELÉ!',
    thrustFrozen: 'POUSSÉE GELÉE!',
    shieldOff: 'BOUCLIER DÉSACTIVÉ',
    shieldOn: 'BOUCLIER ACTIVÉ',
    testAlienSpawned: 'Alien de Test Apparu!',
    testHelperAlienSpawned: 'TEST: Alien Auxiliaire Apparu!',
    testHomingMissiles: 'TEST: MISSILES GUIDÉS!',
    testBlackHoleSpawned: 'TEST: TROU NOIR APPARU!',
    testSwarm: 'TEST:',
    ships: 'vaisseaux',
  },

  // Buildup types
  buildups: {
    speed: 'VITESSE',
    range: 'PORTÉE',
    firepower: 'PUISSANCE DE FEU',
    rearFire: 'TIR ARRIÈRE',
  },

  // Swarm types
  swarmTypes: {
    scout: 'Éclaireur',
    fighter: 'Chasseur',
    assault: 'Assaut',
    elite: 'Élite',
    interceptor: 'Intercepteur',
  },

  // Time unit
  time: {
    seconds: 's',
    secondsShort: 's',
  },

  // High scores
  highscores: {
    title: 'MEILLEURS SCORES',
    enterName: 'ENTREZ VOTRE NOM',
    save: 'ENREGISTRER',
    topScores: 'MEILLEUR SCORE',
    hallOfFame: 'PANTHÉON DES CHAMPIONS',
    rank: '#',
  },

  // Pause menu
  pauseMenu: {
    title: 'PAUSE',
    resume: 'REPRENDRE',
    restart: 'RECOMMENCER',
    quit: 'QUITTER MENU',
  },

  // Cooldown abbreviation
  cooldown: {
    cd: 'RC',
  },

  // Arms/count
  units: {
    arms: 'bras',
  },
}
