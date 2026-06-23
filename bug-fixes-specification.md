# Asteroids Game Bug Fixes - Technical Specification

## Overview
This document outlines the required fixes for four critical issues in the Asteroids game that affect gameplay, visual display, and performance.

---

## Issue 1: Ship Screen Wrapping Not Working Properly

### Problem
The ship flies off the screen and doesn't reappear on the opposite side as expected in classic Asteroids gameplay.

### Root Cause
The [`wrapScreen()`](my-vite-app/src/asteroids/systems/Physics.ts:20) method in [`Physics.ts`](my-vite-app/src/asteroids/systems/Physics.ts) uses hardcoded dimensions (30x20) that don't match the actual camera frustum size.

**Current Implementation:**
```typescript
// Line 178 in Game.ts
this.physics.wrapScreen(this.ship, 30, 20)
```

**Camera Configuration:**
```typescript
// Lines 48-57 in Game.ts
const frustumSize = 20
this.camera = new THREE.OrthographicCamera(
  -frustumSize * aspect,
  frustumSize * aspect,
  frustumSize,
  -frustumSize,
  0.1,
  1000
)
```

### Solution
1. Calculate actual visible width and height from camera frustum
2. Pass dynamic dimensions to `wrapScreen()` instead of hardcoded values
3. Apply fix to ship, bullets, asteroids, and power-ups

**Implementation Steps:**
- In [`Game.ts`](my-vite-app/src/asteroids/Game.ts), add method to calculate screen bounds from camera
- Update all `wrapScreen()` calls in the `update()` method (lines 178, 205, 211, 226)
- Use camera's left/right/top/bottom properties to calculate actual viewport dimensions

---

## Issue 2: Asteroids Limited to Central Area

### Problem
Asteroids only appear in the central portion of the screen, not utilizing the full visible canvas area.

### Root Cause
Asteroid spawning uses the same hardcoded 30x20 dimensions instead of actual camera viewport:

```typescript
// Lines 126-130 in Game.ts
position = new THREE.Vector3(
  (Math.random() - 0.5) * 30,  // Hardcoded width
  (Math.random() - 0.5) * 20,  // Hardcoded height
  0
)
```

Power-up spawning has the same issue (lines 145-149).

### Solution
1. Use actual camera frustum dimensions for spawning
2. Calculate proper bounds based on `camera.left`, `camera.right`, `camera.top`, `camera.bottom`
3. Update both [`createAsteroids()`](my-vite-app/src/asteroids/Game.ts:120) and [`spawnPowerUp()`](my-vite-app/src/asteroids/Game.ts:139)

---

## Issue 3: Lives Display Showing Gibberish

### Problem
The lives indicator displays corrupted characters instead of triangle symbols (▲).

### Root Cause
Character encoding corruption in [`HUD.ts`](my-vite-app/src/asteroids/ui/HUD.ts:55):

```typescript
// Line 55
livesText += 'â–² '  // Corrupted UTF-8 encoding
```

### Solution
Replace corrupted character with proper Unicode triangle:
```typescript
livesText += '▲ '  // U+25B2 BLACK UP-POINTING TRIANGLE
```

**File to Edit:** [`my-vite-app/src/asteroids/ui/HUD.ts`](my-vite-app/src/asteroids/ui/HUD.ts:55)

---

## Issue 4: Poor Framerate / Performance Issues

### Problem
Game experiences performance degradation, likely due to multiple factors.

### Root Causes

#### A. Initial deltaTime Spike
[`lastTime`](my-vite-app/src/asteroids/Game.ts:31) is initialized to 0, causing a massive deltaTime on the first frame:

```typescript
// Lines 166-168 in Game.ts
const currentTime = performance.now()
const deltaTime = (currentTime - this.lastTime) / 1000
this.lastTime = currentTime
```

On first frame: `deltaTime = (currentTime - 0) / 1000` could be several seconds!

**Solution:** Initialize `lastTime` in constructor:
```typescript
constructor(container: HTMLElement) {
  // ... existing code ...
  this.lastTime = performance.now()  // Add this
}
```

#### B. Potential Optimization Areas
1. **Particle System**: Check particle count and cleanup
2. **Rendering**: Ensure only visible objects are rendered
3. **Object Pooling**: Consider reusing bullet/particle objects
4. **Update Frequency**: Verify requestAnimationFrame isn't being called multiple times

### Performance Audit Steps
1. Fix deltaTime initialization
2. Add deltaTime clamping to prevent physics explosions:
   ```typescript
   deltaTime = Math.min(deltaTime, 0.1) // Max 100ms per frame
   ```
3. Log particle count and verify cleanup
4. Profile rendering with browser DevTools
5. Consider adding FPS counter for debugging

---

## Implementation Order

1. ✅ **Fix deltaTime initialization** (simplest, prevents physics issues)
2. ✅ **Fix lives display character encoding** (one-line fix)
3. ✅ **Fix screen wrapping with dynamic dimensions** (affects ship behavior)
4. ✅ **Fix asteroid spawn range** (improves gameplay)
5. ✅ **Optimize performance** (review and apply as needed)

---

## Testing Checklist

After implementing fixes:

- [ ] Ship wraps correctly at all screen edges (left, right, top, bottom)
- [ ] Asteroids spawn across entire visible area
- [ ] Asteroids wrap properly at screen edges
- [ ] Bullets wrap correctly
- [ ] Power-ups spawn in full area and wrap correctly
- [ ] Lives display shows proper triangle symbols (▲)
- [ ] No initial physics "jump" or teleportation
- [ ] Game runs smoothly at 60 FPS
- [ ] No performance degradation over time
- [ ] Resize window - wrapping still works correctly

---

## Files to Modify

1. [`my-vite-app/src/asteroids/Game.ts`](my-vite-app/src/asteroids/Game.ts)
   - Add screen bounds calculation method
   - Update all `wrapScreen()` calls
   - Fix asteroid/power-up spawn ranges
   - Initialize `lastTime`
   - Add deltaTime clamping

2. [`my-vite-app/src/asteroids/ui/HUD.ts`](my-vite-app/src/asteroids/ui/HUD.ts)
   - Fix character encoding on line 55

3. [`my-vite-app/src/asteroids/systems/Physics.ts`](my-vite-app/src/asteroids/systems/Physics.ts)
   - No changes needed, but verify logic is correct

---

## Additional Notes

- The frustumSize is 20, so vertical bounds are -20 to +20
- Horizontal bounds depend on aspect ratio: -20*aspect to +20*aspect
- Window resize already updates camera, but wrapping needs to use current values
- Consider extracting screen bounds to a class property for efficiency