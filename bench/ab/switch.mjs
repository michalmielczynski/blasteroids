// bench/ab/switch.mjs <before|after> — swap the tree between pre- and post-optimization states.
// 'before' = original game code (as the user runs it today) + bench infrastructure.
// 'after'  = P0-optimized code + bench infrastructure.
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'

const mode = process.argv[2]
if (mode !== 'before' && mode !== 'after') { console.error('usage: node bench/ab/switch.mjs <before|after>'); process.exit(1) }

const ROOT = '/home/melon/Projects/blasteroids'
const P0 = ROOT + '/bench/ab/p0'
const read = (p) => readFileSync(p, 'utf8')
const write = (p, s) => writeFileSync(p, s)

// ---- file-level swaps (optimizations are whole-file rewrites) ----
if (mode === 'after') {
  for (const f of ['ParticleSystem.ts', 'ObjectPool.ts', 'Ship.ts', 'HUD.ts']) {
    copyFileSync(P0 + '/' + f, ROOT + '/src/asteroids/' + (f === 'ParticleSystem.ts' || f === 'ObjectPool.ts' ? 'systems/' : f === 'Ship.ts' ? 'entities/' : 'ui/') + f)
    console.log('restored P0 ' + f)
  }
} else {
  // before: original ParticleSystem/ObjectPool/Ship from git HEAD
  const { execSync } = await import('node:child_process')
  for (const f of ['src/asteroids/systems/ParticleSystem.ts', 'src/asteroids/systems/ObjectPool.ts', 'src/asteroids/entities/Ship.ts']) {
    execSync('git show HEAD:' + f, { cwd: ROOT }).toString()
    write(ROOT + '/' + f, execSync('git show HEAD:' + f, { cwd: ROOT }).toString())
    console.log('restored HEAD ' + f)
  }
  // bench-wiring only (not an optimization): HEAD Ship.update takes the concrete
  // Input class; the benchmark injects an AutopilotInput, so widen to ShipInput
  {
    const shipPath = ROOT + '/src/asteroids/entities/Ship.ts'
    let ship = read(shipPath)
    let changed = false
    if (ship.includes("import { Input } from '../systems/Input'")) {
      ship = ship.replace("import { Input } from '../systems/Input'", "import { Input, type ShipInput } from '../systems/Input'")
      changed = true
    }
    const sig = 'public update(deltaTime: number, input: Input, particleSystem?: ParticleSystem, soundManager?: SoundManager) {'
    if (ship.includes(sig)) {
      ship = ship.replace(sig, 'public update(deltaTime: number, input: ShipInput, particleSystem?: ParticleSystem, soundManager?: SoundManager) {')
      changed = true
    }
    if (changed) { write(shipPath, ship); console.log('patched HEAD Ship.ts for bench input (ShipInput)') }
  }
  // HUD: optimized file minus the change-detection edits (keep HoF + lives cap OFF)
  let hud = read(P0 + '/HUD.ts')
  // revert lives cap block
  const livesNew = '    if (lives !== this.lastLives) {\n      this.lastLives = lives\n      // Cap the number of triangles rendered: the benchmark grants 999999 lives\n      // and a multi-million-character text node made every subsequent style\n      // recalc + layout (triggered by any other DOM write) cost seconds.\n      const shown = Math.min(lives, 10)\n      let livesText = `${t.hud.lives}: `\n      for (let i = 0; i < shown; i++) {\n        livesText += \'▲ \'\n      }\n      if (lives > shown) livesText += lives.toString()\n      this.livesElement.textContent = livesText\n    }'
  const livesOld = '    // Update lives display (only when the count changes)\n    if (lives !== this.lastLives) {\n      this.lastLives = lives\n      let livesText = `${t.hud.lives}: `\n      for (let i = 0; i < lives; i++) {\n        livesText += \'▲ \'\n      }\n      this.livesElement.textContent = livesText\n    }'
  // NOTE: the lives display cap (max 10 triangles + number) is KEPT in the
  // before-state too: 999999 bench lives would otherwise create a ~2MB text
  // node that dominates every layout pass — a bench artifact, not the user's game.
  // revert score throttle block
  const scoreNew = '    // Update score display (throttled to 10Hz: a score ticker does not need\n    // per-frame DOM writes, which force per-frame style recalc + layout)\n    const now = performance.now()\n    const scoreText = `${t.hud.score}: ${score.toString().padStart(5, \'0\')}`\n    if (scoreText !== this.lastScoreText && now - this.lastScoreUpdate >= 100) {\n      this.scoreElement.textContent = scoreText\n      this.lastScoreText = scoreText\n      this.lastScoreUpdate = now\n    }'
  const scoreOld = '    // Update score display\n    this.scoreElement.textContent = `${t.hud.score}: ${score.toString().padStart(5, \'0\')}`'
  if (hud.includes(scoreNew)) hud = hud.replace(scoreNew, scoreOld)
  // revert level info block
  const liNew = '    // Update level info display (only when the value changes)\n    const levelInfoText = `${t.hud.level} ${wave} | ${t.hud.rocks}: ${asteroidsRemaining}`\n    if (levelInfoText !== this.lastLevelInfoText) {\n      this.levelInfoElement.textContent = levelInfoText\n      this.lastLevelInfoText = levelInfoText\n    }'
  const liOld = '    // Update level info display (center, small text)\n    this.levelInfoElement.textContent = `${t.hud.level} ${wave} | ${t.hud.rocks}: ${asteroidsRemaining}`'
  if (hud.includes(liNew)) hud = hud.replace(liNew, liOld)
  // revert effects early-return + final write
  const effNew = '    if (effects.size === 0) {\n      if (this.lastEffectsHTML !== \'\') {\n        this.activeEffectsElement.innerHTML = \'\'\n        this.lastEffectsHTML = \'\'\n      }\n      return\n    }'
  const effOld = '    if (effects.size === 0) {\n      this.activeEffectsElement.innerHTML = \'\'\n      return\n    }'
  if (hud.includes(effNew)) hud = hud.replace(effNew, effOld)
  const effWriteNew = '    // Write only when the string changes (ceil(remaining) / bar update ~1Hz)\n    if (html !== this.lastEffectsHTML) {\n      this.activeEffectsElement.innerHTML = html\n      this.lastEffectsHTML = html\n    }\n  }'
  const effWriteOld = '    this.activeEffectsElement.innerHTML = html\n  }'
  if (hud.includes(effWriteNew)) hud = hud.replace(effWriteNew, effWriteOld)
  // revert boss health
  const bossHideNew = '      // Hide boss health bar (write only when currently visible)\n      if (this.lastBossText !== \'\') {\n        this.bossHealthElement.style.opacity = \'0\'\n        this.lastBossText = \'\'\n      }\n      return'
  const bossHideOld = '      // Hide boss health bar\n      this.bossHealthElement.style.opacity = \'0\'\n      return'
  if (hud.includes(bossHideNew)) hud = hud.replace(bossHideNew, bossHideOld)
  const bossWriteNew = '    const bossText = `⚠️ BOSS: [${bar}] ${Math.ceil(healthPercent)}%${shieldText}${phaseText}`\n    // Write only when the displayed text or color changes (per-hit, not per-frame)\n    if (bossText !== this.lastBossText || color !== this.lastBossColor) {\n      this.bossHealthElement.textContent = bossText\n      this.bossHealthElement.style.color = color\n      this.bossHealthElement.style.textShadow = `2px 2px 4px rgba(0,0,0,0.8), 0 0 10px ${color}`\n      this.lastBossText = bossText\n      this.lastBossColor = color\n    }'
  const bossWriteOld = '    this.bossHealthElement.textContent = `⚠️ BOSS: [${bar}] ${Math.ceil(healthPercent)}%${shieldText}${phaseText}`\n    this.bossHealthElement.style.color = color\n    this.bossHealthElement.style.textShadow = `2px 2px 4px rgba(0,0,0,0.8), 0 0 10px ${color}`'
  if (hud.includes(bossWriteNew)) hud = hud.replace(bossWriteNew, bossWriteOld)
  write(ROOT + '/src/asteroids/ui/HUD.ts', hud)
  console.log('restored pre-optimization HUD.ts (per-frame writes)')
}

// ---- hunk-level swaps (Game.ts bullet expiry, EntityManager bomb explosion) ----
{
  let game = read(ROOT + '/src/asteroids/Game.ts')
  const gAfter = '      if (bullet.getAge() > bullet.getMaxAge()) {\n        // Return to pool (mesh stays in scene, hidden): scene.remove + dispose\n        // was the only remaining O(n) removal + GL resource churn on bullet expiry\n        this.bulletPool.release(bullet)\n        this.bullets.splice(i, 1)\n        continue\n      }'
  const gBefore = '      if (bullet.getAge() > bullet.getMaxAge()) {\n        this.scene.remove(bullet.getMesh())\n        bullet.dispose()\n        this.bullets.splice(i, 1)\n        continue\n      }'
  if (mode === 'before' && game.includes(gAfter)) { game = game.replace(gAfter, gBefore); write(ROOT + '/src/asteroids/Game.ts', game); console.log('reverted Game.ts bullet expiry to scene.remove+dispose') }
  if (mode === 'after' && game.includes(gBefore)) { game = game.replace(gBefore, gAfter); write(ROOT + '/src/asteroids/Game.ts', game); console.log('applied Game.ts bullet expiry pool release') }

  let em = read(ROOT + '/src/asteroids/systems/EntityManager.ts')
  const emAfter = '    // NOTE: args were swapped here (position, 50, 0xff6600) which parsed as\n    // color=50, count=0xff6600=16,711,680 particles per bomb explosion\n    this.game.particleSystem.createExplosion(bombPos, 0xff6600, 50);'
  const emBefore = '    this.game.particleSystem.createExplosion(bombPos, 50, 0xff6600);'
  if (mode === 'before' && em.includes(emAfter)) { em = em.replace(emAfter, emBefore); write(ROOT + '/src/asteroids/systems/EntityManager.ts', em); console.log('reverted EntityManager bomb explosion arg swap') }
  if (mode === 'after' && em.includes(emBefore)) { em = em.replace(emBefore, emAfter); write(ROOT + '/src/asteroids/systems/EntityManager.ts', em); console.log('applied EntityManager bomb explosion arg fix') }
}

console.log('switch to ' + mode + ' complete')
