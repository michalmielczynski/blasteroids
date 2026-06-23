# Power-Up System Improvements Specification

## Current Problems
1. ❌ No visual feedback when collecting power-ups
2. ❌ Effects are not obvious or spectacular
3. ❌ Weapon upgrades look identical (yellow bullets)
4. ❌ Shield is permanent (not exciting)
5. ❌ No "wow factor" - feels underwhelming

---

## Improved Power-Up System

### Power-Up Types (Redesigned)

#### 1. **Rapid Fire** (Purple Diamond)
**Visual:** Purple/Magenta octahedron
**Effect:**
- Doubles fire rate for 10 seconds
- Bullets turn **purple**
- Muzzle flash more intense
- Sound effect changes (faster pew-pew)
**HUD Message:** "RAPID FIRE! 10s"
**Timer Display:** Purple bar showing remaining time

#### 2. **Spread Shot** (Green Diamond)
**Visual:** Green octahedron
**Effect:**
- Fires 5 bullets in spread pattern for 10 seconds
- Bullets turn **green**
- Wider spread angle (covers more area)
- Distinct firing sound
**HUD Message:** "SPREAD SHOT! 10s"
**Timer Display:** Green bar showing remaining time

#### 3. **Bomb** (Red Sphere with pulsing glow)
**Visual:** Pulsing red sphere
**Effect:**
- **Instant area damage** - destroys all asteroids on screen
- Massive explosion effect with shockwave
- **HUGE screen shake**
- Bright flash effect
- Dramatic explosion sound
**HUD Message:** "💣 BOMB! All asteroids destroyed!"
**Score:** +50 per asteroid destroyed

#### 4. **Shield** (Cyan Hexagon)
**Visual:** Cyan rotating hexagon
**Effect:**
- **Timed shield** - lasts 15 seconds
- Visible glowing shield ring around ship
- **Pulsing animation** - pulses faster as time runs out
- Absorbs **3 hits** or expires after 15s
- Visual hit feedback (shield flashes white)
**HUD Message:** "SHIELD ACTIVE! 15s"
**Timer Display:** Cyan bar + hit counter "🛡️ 3 hits"

#### 5. **Extra Life** (Red Heart)
**Visual:** Red pulsing sphere (heart shape)
**Effect:**
- Adds 1 life
- Heal effect particles (green sparkles around ship)
- Satisfying "power-up" sound
- Ship briefly glows green
**HUD Message:** "EXTRA LIFE! +1"

#### 6. **Score Multiplier** (Gold Star)
**Visual:** Yellow rotating cone (star)
**Effect:**
- **2x score multiplier** for 15 seconds
- All text on HUD turns gold
- Sparkle particles trail ship
- "Cha-ching" sound on asteroid destruction
**HUD Message:** "2X SCORE! 15s"
**Timer Display:** Gold bar "★ 2X"

---

## Visual Feedback System

### HUD Notification System
```
┌─────────────────────────────────┐
│  ⚡ RAPID FIRE! 10s             │  ← Big, centered message
│  [████████░░] 8s remaining      │  ← Progress bar
└─────────────────────────────────┘
```

**Notification Behavior:**
- Appears center-top of screen for 2 seconds
- Fades but leaves timer bar visible
- Multiple effects stack visually
- Color-coded to power-up type

### Active Effects Display (Top-right)
```
🛡️ Shield: [████░░] 5s (2 hits)
★ 2X Score: [████░░] 7s
⚡ Rapid Fire: [███░░░] 3s
```

---

## Bullet Visual Changes

### Current (Yellow bullets - boring)
```typescript
color: 0xffff00,
emissive: 0xffff00
```

### Improved Weapon-Based Colors

**Normal (No power-up):**
- Color: Yellow (#FFFF00)
- Size: Small
- Trail: Yellow particles

**Rapid Fire:**
- Color: Purple/Magenta (#FF00FF)
- Size: Slightly smaller
- Trail: Purple particles
- Speed: Same, but fires 2x faster

**Spread Shot:**
- Color: Green (#00FF00)
- Size: Medium
- Trail: Green particles
- Pattern: 5 bullets in spread

---

## Implementation Plan

### Phase 1: HUD Notifications
**Files:** `HUD.ts`
- Add notification div element
- `showPowerUpMessage(type, duration)`
- Fade in/out animations
- CSS styling

### Phase 2: Power-Up Timers
**Files:** `Ship.ts`, `HUD.ts`
- Track active power-ups with timers
- `activePowerUps: Map<PowerUpType, { endTime, data }>`
- Update timers each frame
- Remove expired effects
- Display active effects in HUD

### Phase 3: Weapon Visual Changes
**Files:** `Bullet.ts`, `Ship.ts`
- Add `bulletColor` property to Ship
- Pass color to Bullet constructor
- Change bullet material based on weapon type
- Update particle trail colors

### Phase 4: Timed Weapon Upgrades
**Files:** `Ship.ts`
- Remove permanent weapon upgrades
- Implement timed rapid fire (10s)
- Implement timed spread shot (10s)
- Auto-revert to normal when expired

### Phase 5: Improved Shield
**Files:** `Ship.ts`, `Game.ts`
- Add shield duration timer (15s)
- Add hit counter (3 hits max)
- Pulse animation (faster as time runs low)
- Visual hit feedback (flash white)
- HUD display for hits remaining

### Phase 6: Bomb Power-Up
**Files:** `Game.ts`, `PowerUp.ts`
- New power-up type: 'bomb'
- On collection: destroy all asteroids
- Massive explosion at each asteroid
- Screen flash effect
- Huge screen shake
- Award points for all destroyed

### Phase 7: Score Multiplier
**Files:** `Game.ts`, `Ship.ts`, `HUD.ts`
- Add score multiplier system
- Apply 2x to all score gains
- Gold HUD styling when active
- Sparkle particle trail

---

## Code Changes Required

### Ship.ts Additions
```typescript
private activePowerUps: Map<string, {
  endTime: number,
  hitCount?: number  // For shield
}> = new Map()

private currentBulletColor: number = 0xffff00
private scoreMultiplier: number = 1

public activateRapidFire(duration: number) {
  this.activePowerUps.set('rapidFire', {
    endTime: performance.now()/1000 + duration
  })
  this.shootDelay = 0.05  // 2x faster
  this.currentBulletColor = 0xff00ff
}

public getRemainingTime(powerUpType: string): number {
  const powerUp = this.activePowerUps.get(powerUpType)
  if (!powerUp) return 0
  return Math.max(0, powerUp.endTime - performance.now()/1000)
}
```

### HUD.ts Additions
```typescript
private notificationDiv: HTMLDivElement
private activeEffectsDiv: HTMLDivElement

public showPowerUpNotification(message: string, color: string, duration: number) {
  // Show big notification
  // Add timer bar
}

public updateActiveEffects(effects: Map<string, any>) {
  // Display all active power-ups with timers
}
```

### Game.ts Changes
```typescript
private handlePowerUpCollection(powerUp: PowerUp, index: number) {
  switch (powerUp.getType()) {
    case 'rapid':
      this.ship.activateRapidFire(10)
      this.hud.showPowerUpNotification('⚡ RAPID FIRE! 10s', '#ff00ff', 2)
      break

    case 'spread':
      this.ship.activateSpreadShot(10)
      this.hud.showPowerUpNotification('🔫 SPREAD SHOT! 10s', '#00ff00', 2)
      break

    case 'bomb':
      this.destroyAllAsteroids()  // New method
      this.hud.showPowerUpNotification('💣 BOMB!', '#ff0000', 2)
      // Massive effects
      break

    case 'shield':
      this.ship.activateTimedShield(15, 3)  // 15s, 3 hits
      this.hud.showPowerUpNotification('🛡️ SHIELD! 15s', '#00ffff', 2)
      break
  }
}
```

---

## Testing Checklist

- [ ] Power-up notifications appear on collection
- [ ] Timer bars show remaining duration
- [ ] Rapid fire: purple bullets, 2x fire rate, 10s duration
- [ ] Spread shot: green bullets, 5-bullet spread, 10s duration
- [ ] Bomb: destroys all asteroids with spectacular effects
- [ ] Shield: lasts 15s OR 3 hits, visible timer & hit count
- [ ] Extra life: adds 1 life with visual feedback
- [ ] Score multiplier: 2x score, gold HUD, 15s duration
- [ ] Multiple effects can be active simultaneously
- [ ] Effects expire correctly and revert to normal
- [ ] HUD shows all active effects clearly

---

## Priority Order

1. **HUD notifications** - Essential for feedback
2. **Weapon colors & timers** - Makes weapons obvious
3. **Timed shield** - More exciting than permanent
4. **Bomb power-up** - Spectacular "oh wow" moment
5. **Score multiplier** - Nice-to-have bonus
6. **Polish & effects** - Extra particles, sounds, etc.
