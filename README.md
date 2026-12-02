# Blasteroids

A modern 3D arcade space shooter built with TypeScript, Three.js, and Vite. Wave-based asteroid blasting with momentum physics, power-ups, permanent buildups and a server-side Hall of Fame shared between every player.

![Blasteroids in action](docs/screenshot.png)

**Play:** <https://blasteroids-1ns.pages.dev/>

## Features

### Core gameplay
- Intense asteroid-blasting action with a 3D twist
- Player controls a spaceship with automatic continuous firing
- Newtonian physics: momentum-based movement and angular velocity rotation
- Screen wrapping for all entities
- Wave-based progression with increasing difficulty and boss waves every 5 levels

### Enemies & hazards
- **Asteroids**: destructible rocks that split into smaller pieces (3 sizes)
- **Alien ships** (`AlienShip`): AI enemies that push rocks toward the player — and shove the player's ship too (knock-back, no life lost)
- **Alien flocks**: Galaga-style formation attacks with dive/circle/spiral patterns
- **Torpedoes**: slow, durable projectiles (3 HP) fired by alien flocks
- **Homing missiles**: tracking projectiles that accelerate and seek targets
- **Black holes**: gravitational hazards that attract nearby asteroids
- **Boss** (every 5 waves): big enemy with a health bar, shield hits and phases, summons swarms

### Visuals & audio
- **Particle effects**: explosions, engine trails, bullet tracers, smoke
- **Dynamic camera**: shake + flash lights for impacts
- **Starfield background**: multi-layer parallax with twinkling stars
- **Procedural sound**: Web Audio API synthesis for effects, music and spatial panning
- **Welder-buzz laser beam**: persistent per-tick laser voice, not a fresh zap each tick

### Power-ups & buildups
- **Weapon upgrades**: rapid fire, spread shot, long-range bullets
- **Shield** (multi-hit), **bombs** (cascading), **rotating blades**, **extra lives**, **score multiplier**, **laser**
- **Permanent buildups**: speed, range, firepower, rear fire — dropped by aliens, lost on death (roguelike progression)

### Shared Hall of Fame
- Server-side ranked table (`/api/hof`) shared across all players on the deployment
- Served from a Cloudflare Pages Function backed by KV — zero DB, seeds live server-side

## Controls
- **↑** thrust · **↓** brake · **← / →** rotate
- **P** pause · **F** fullscreen
- Automatic firing — no button required
- On the welcome screen: edit your pilot name (saved per browser)

## Development

```bash
npm install
npm run dev        # Vite dev server
npm run build      # production build into dist/
npm start          # serve dist/ + /api/hof on :8080 (node server/index.mjs)
npm test           # unit tests
npm run test:e2e   # Playwright e2e
```

## Deploy

The static bundle lives in `dist/` and the shared Hall of Fame is a **Pages
Function** at `functions/api/hof.js` backed by a KV namespace bound to the
project as `HOF_KV`.

**Recommended: Cloudflare Pages → Builds (Git integration).** The Git flow
reads `functions/` from the repo automatically and deploys on every push to
`main`; the production domain is `blasteroids-1ns.pages.dev`. This is the only
flow that ships `functions/` with no extra flags.

Before the first deploy, create the namespace and bind it to the project:

```bash
wrangler kv namespace create HOF_KV          # note the returned id
wrangler pages project list                   # confirm the project name
# then in Dashboard -> Pages -> <project> -> Settings -> Functions -> KV namespace bindings:
#   Variable name: HOF_KV   ->   the namespace you just created
```

> `wrangler pages deploy dist` (v4) has **no `--functions` flag**, so a bare
> CLI deploy can ship the static bundle **without** `/api/hof` — the client
> then silently falls back to the seed aliens and no user scores appear. If you
> must deploy from the CLI, verify `/api/hof` responds after the deploy, or use
> the Git-integration flow.

A missing `HOF_KV` binding now returns a `500 {"error":"HOF_KV KV namespace is
not bound..."}` from `/api/hof` instead of an empty table, so misconfiguration
is visible rather than mistaken for "no scores yet".

## Repository layout

```
src/
  ├── main.ts
  └── asteroids/
      ├── Game.ts                      # main game coordinator
      ├── entities/                    # Ship, Asteroid, AlienShip, AlienFlock, ...
      ├── systems/                     # Physics, Collision, Input, ParticleSystem, ...
      ├── ui/HUD.ts
      └── bench/                       # benchmark mode (?bench=...)
functions/api/hof.js                   # Cloudflare Pages Function (shared Hall of Fame)
server/hof.mjs + server/index.mjs     # local Node server (same API, for local prod testing)
tests/                                 # unit + e2e
```

## License
MIT
