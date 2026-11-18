# Tests

A small, fast, dependency-free suite. No jest, no vitest, no jsdom — Node 26's
built-in test runner executes the TypeScript sources directly (type stripping),
and a 20-line resolver hook makes the game's extensionless imports resolvable.

```bash
npm test          # unit tests  (~0.4 s, 69 tests)
npm run test:e2e  # browser tests (~30 s, 19 tests, needs Chromium)
npm run test:all  # both
npm run test:watch
```

## Layout

```
tests/
  register.mjs        # --import entry: installs the resolver hook
  resolver.mjs        # resolves './Foo' -> './Foo.ts' (Vite-style imports)
  helpers/
    server.ts         # vite build/preview lifecycle for e2e
    browser.ts        # headless Chromium session, frame counting
    dom.ts            # minimal document/window stub for UI-ish unit tests
  unit/*.test.ts      # 6 files, pure logic, no network
  e2e/*.test.ts       # 2 files, real browser
```

Unit files import game source directly:

```ts
import { SpatialGrid } from '../../src/asteroids/systems/SpatialGrid'
```

## What is pinned down

| File | Protects |
|---|---|
| `unit/spatial-grid.test.ts` | queries match a brute-force reference, torus seams, growth, shared-buffer contract |
| `unit/object-pool.test.ts` | acquire/release, double-release guard, mesh visibility reuse |
| `unit/collision-physics.test.ts` | momentum + energy in elastic collisions, separation, wrap-around, no NaN |
| `unit/particles.test.ts` | `createExplosion(position, color, count)` argument order, pool cap, draw range |
| `unit/aliens.test.ts` | swarm configs, shared geometry, formation maths, firing gate |
| `unit/audio.test.ts` | 64-voice budget, rate limiting, no per-sound timers, thrust reuse |
| `unit/force-field.test.ts` | shield force field: strength curve, falloff, size response |
| `unit/no-runtime-lights.test.ts` | **no entity may own a light** — the program-cache invariant behind the level-start stutter |
| `e2e/smoke.test.ts` | page boots clean, click-to-start, canvas, rAF runs, pause works |
| `e2e/bench.test.ts` | in-game `?bench=calm` run completes at >= 55 fps |

## Measuring stutter

```bash
npm run build
npx vite preview --port 4331 --host 127.0.0.1 &
node bench/stall-probe.mjs "http://127.0.0.1:4331/?debug=1" level10
```

`bench/stall-probe.mjs` loads the game with the `?debug=1` hook, records rAF
gaps and long tasks, and can drive `aliens`, `flock`, `asteroids`, `boss`,
`level1` and `level10` spawn bursts. It reports the shader-program count, lights,
materials and draw calls before/after, which is how the light-driven program
recompilation was found.

## Adding a test

Create `tests/unit/<area>.test.ts` and run it alone:

```bash
node --import ./tests/register.mjs --test tests/unit/<area>.test.ts
```

Rules that keep the suite useful: assert behaviour the game depends on (not
private field names), keep unit files under ~2 s, seed any randomness with a
local LCG, and never touch `src/**` to make a test pass — if a test exposes a
real bug, pin the current behaviour with a `// BUG:` comment and report it.

## Known environment limitation

The in-game benchmark crashes the headless browser on the heavy scenarios
(`busy`, `chaos`) because spawning swarm ships under SwiftShader kills the
browser process. Only `calm` is used in `e2e/bench.test.ts`. Real hardware runs
all six scenarios via `npm run bench --all`.
