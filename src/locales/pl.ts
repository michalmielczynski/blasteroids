import type { Translations } from './en'

export const pl: Translations = {
  // Welcome screen
  welcome: {
    title: 'BLASTEROIDY',
    subtitle: 'KLIKNIJ ABY ROZPOCZĄĆ',
    controls: {
      thrust: 'Napęd',
      rotateLeft: 'Obróć w lewo',
      rotateRight: 'Obróć w prawo',
    },
  },

  // HUD elements
  hud: {
    score: 'PUNKTY',
    lives: 'ŻYCIA',
    level: 'POZIOM',
    rocks: 'SKAŁY',
    gameOver: 'KONIEC GRY',
    finalScore: 'WYNIK KOŃCOWY',
    clickToRestart: 'KLIKNIJ ABY ZRESTARTOWAĆ',
  },

  // Power-up names
  powerups: {
    rapidFire: 'SZYBKI OGIEŃ',
    spreadShot: 'STRZAŁ ROZPROSZONY',
    cascadingBomb: 'KASKADOWA BOMBA',
    shield: 'TARCZA',
    extraLife: 'DODATKOWE ŻYCIE',
    score: 'PUNKTY',
    longRange: 'DŁUGI ZASIĘG',
    rotatingBlades: 'WIRUJĄCE OSTRZA',
    homingMissiles: 'POCISKI NAPROWADZANE',
    blackHole: 'CZARNA DZIURA',
    laser: 'LASER',
  },

  // Active effects display
  activeEffects: {
    rapidFire: 'Szybki Ogień',
    spreadShot: 'Strzał Rozproszony',
    longRange: 'Długi Zasięg',
    shield: 'Tarcza',
    laser: 'LASER',
    scoreMultiplier: '2X Punkty',
    hits: 'trafień',
  },

  // Notifications
  notifications: {
    powerupSummoned: 'ULEPSZENIE PRZYWOŁANE!',
    summonCooldown: 'Przywołanie w czasie odnowienia:',
    allBuildupMaxed: 'WSZYSTKIE ULEPSZENIA NA MAKSIE!',
    fireFrozen: 'OGIEŃ ZAMROŻONY!',
    thrustFrozen: 'NAPĘD ZAMROŻONY!',
    shieldOff: 'TARCZA WYŁĄCZONA',
    shieldOn: 'TARCZA WŁĄCZONA',
    testAlienSpawned: 'Testowy Obcy Przywołany!',
    testHelperAlienSpawned: 'TEST: Pomocniczy Obcy Przywołany!',
    testHomingMissiles: 'TEST: POCISKI NAPROWADZANE!',
    testBlackHoleSpawned: 'TEST: CZARNA DZIURA PRZYWOŁANA!',
    testSwarm: 'TEST:',
    ships: 'statków',
  },

  // Buildup types
  buildups: {
    speed: 'PRĘDKOŚĆ',
    range: 'ZASIĘG',
    firepower: 'SIŁA OGNIA',
    rearFire: 'OGIEŃ TYLNY',
  },

  // Swarm types
  swarmTypes: {
    scout: 'Zwiadowca',
    fighter: 'Myśliwiec',
    assault: 'Szturmowiec',
    elite: 'Elita',
    interceptor: 'Przechwytywacz',
  },

  // Time unit
  time: {
    seconds: 's',
    secondsShort: 's',
  },

  // High scores
  highscores: {
    title: 'NAJWYSOKIE WYNIKI',
    enterName: 'WPISZ SWOJE IMIE',
    save: 'ZAPISZ',
    topScores: 'NAJWYŻSZY WYNIK',
    hallOfFame: 'HALL OF FAME',
    rank: '#',
  },

  // Pause menu
  pauseMenu: {
    title: 'PAUZA',
    resume: 'KONTYNUUJ',
    restart: 'ZACZNJ OD NOWA',
    quit: 'DO MENU GLOWNEGO',
  },

  // Cooldown abbreviation
  cooldown: {
    cd: 'OD',
  },

  // Arms/count
  units: {
    arms: 'ramion',
  },
}
