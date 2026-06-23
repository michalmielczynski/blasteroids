# Ship Rotation and Direction Mismatch - Root Cause Analysis

## Problem Statement
The ship rotates visually in one direction, but thrust and bullets go in a different direction. This creates an unplayable game experience.

## Root Cause

### Current Code Behavior
In [`Ship.ts:47-52`](file:///home/melon/Projects/nanocoder-01/my-vite-app/src/asteroids/entities/Ship.ts:47-52):
```typescript
if (input.isPressed('ArrowLeft')) {
  this.rotation -= this.rotationSpeed * deltaTime  // DECREASES rotation
}
if (input.isPressed('ArrowRight')) {
  this.rotation += this.rotationSpeed * deltaTime  // INCREASES rotation
}
```

### The Mismatch Explained

1. **Ship's Visual Representation:**
   - Triangle with nose at (0, 0.5) pointing UP when rotation = 0
   - `mesh.rotation.z` is set directly from `this.rotation`

2. **Three.js Rotation Convention:**
   - Positive `rotation.z` = Counter-clockwise rotation (CCW)
   - Negative `rotation.z` = Clockwise rotation (CW)

3. **Direction Calculation (Lines 61-62):**
   ```typescript
   const forwardX = Math.sin(this.rotation)
   const forwardY = Math.cos(this.rotation)
   ```
   - These assume standard mathematical angles:
     - 0 radians = pointing UP (0, 1)
     - π/2 radians = pointing RIGHT (1, 0)
     - π radians = pointing DOWN (0, -1)
     - 3π/2 radians = pointing LEFT (-1, 0)

4. **The Problem:**

   When player presses **ArrowLeft**:
   - `rotation` becomes negative (e.g., -0.5)
   - Visual: Ship rotates CLOCKWISE (to the right)
   - Physics: `sin(-0.5) = -0.48`, `cos(-0.5) = 0.88`
   - Result: Vector points NORTHWEST, but ship is facing NORTHEAST!
   - **MISMATCH!**

## Visual Demonstration

```
Initial State (rotation = 0):
        ▲ (0, 1)
       ╱ ╲
      ╱   ╲     Ship points UP
     ╱_____╲

Press ArrowLeft → rotation = -0.5:
VISUAL:           PHYSICS:
    ╱▶            ◀╲
   ╱              ╲     
  ╱____            ____╲
  
Ship LOOKS        But bullets/thrust
like it points    go to the LEFT!
to the RIGHT      
```

## The Solution

**Swap the rotation direction in the controls:**

```typescript
// BEFORE (INCORRECT):
if (input.isPressed('ArrowLeft')) {
  this.rotation -= this.rotationSpeed * deltaTime  // Makes rotation negative
}
if (input.isPressed('ArrowRight')) {
  this.rotation += this.rotationSpeed * deltaTime  // Makes rotation positive
}

// AFTER (CORRECT):
if (input.isPressed('ArrowLeft')) {
  this.rotation += this.rotationSpeed * deltaTime  // Makes rotation positive → CCW
}
if (input.isPressed('ArrowRight')) {
  this.rotation -= this.rotationSpeed * deltaTime  // Makes rotation negative → CW
}
```

## Why This Works

With the fix:

1. **Press ArrowLeft:**
   - `rotation` increases (becomes positive)
   - Visual: Ship rotates COUNTER-CLOCKWISE (to the left) ✓
   - Physics: `sin(+0.5) = +0.48`, `cos(+0.5) = 0.88`
   - Result: Vector points NORTHEAST
   - Ship is facing NORTHEAST
   - **MATCH!**

2. **Press ArrowRight:**
   - `rotation` decreases (becomes negative)
   - Visual: Ship rotates CLOCKWISE (to the right) ✓
   - Physics: `sin(-0.5) = -0.48`, `cos(-0.5) = 0.88`
   - Result: Vector points NORTHWEST
   - Ship is facing NORTHWEST
   - **MATCH!**

## Implementation Steps

1. Open `my-vite-app/src/asteroids/entities/Ship.ts`
2. Find line 48: `this.rotation -= this.rotationSpeed * deltaTime`
3. Change `-=` to `+=`
4. Find line 51: `this.rotation += this.rotationSpeed * deltaTime`
5. Change `+=` to `-=`
6. Save the file
7. Test in browser - ship rotation should now match thrust/bullet direction perfectly

## Testing Checklist

- [ ] Press ArrowLeft - ship rotates counter-clockwise (left)
- [ ] While rotated left, press ArrowUp - ship thrusts in the direction it's facing
- [ ] While rotated left, press Space - bullets fire in the direction ship is facing
- [ ] Press ArrowRight - ship rotates clockwise (right)
- [ ] While rotated right, press ArrowUp - ship thrusts in the direction it's facing
- [ ] While rotated right, press Space - bullets fire in the direction ship is facing
- [ ] Rotate ship 360 degrees - all directions should work correctly