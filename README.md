# BLASTEROIDS

> **The best vibes of the arcade era, rebuilt for the browser.** A nostalgic mash-up of the
> 1990s greats — Asteroids' Newtonian drift, Galaga's diving swarms, Boulder Dash's greedy
> diamonds — wrapped in a modern 3D engine and an 8-bit soundtrack that lives rent-free in
> your head.

<video src="https://github.com/michalmielczynski/blasteroids/releases/download/v0.1.0/gameplay.mp4" controls muted loop playsinline width="100%">Your browser does not support the video tag.</video>

**Play now, no install:** <https://blasteroids-1ns.pages.dev/>

Drop into the cockpit, name your pilot once, and chase a spot on the shared **Hall of Fame**
that every player on the deployment races for. It's the coin-op feeling you remember — minus
the quarter.

---

## Why you'll love it

- **Pure arcade adrenaline.** Continuous auto-fire, momentum physics and screen-wrapping
  mayhem. Easy to pick up, impossible to put down.
- **A love letter to the '90s.** Wave after wave of homages: splitting asteroids, Galaga-style
  flocks, a boss every 5 levels, and power-ups that hit like a high-score jingle.
- **Best-voice 8-bit audio.** Every laser zap, explosion and engine hum is synthesized live
  with the Web Audio API — crunchy chiptune energy, zero audio files.
- **Glowing retro visuals.** Bloom, screen shake, parallax starfields and neon particle
  trails that make every kill feel like a jackpot.
- **Roguelike buildups.** Grab speed, range, firepower and rear-fire upgrades that persist
  through a run — then lose it all on death and chase it again.
- **One shared leaderboard.** A server-side Hall of Fame means you're not beating your own
  browser — you're beating everyone else online.

## The arsenal

| | |
|---|---|
| **Enemies** | Splitting asteroids · Galaga flocks (dive / circle / spiral) · durable torpedoes · accelerating homing missiles · gravity-well black holes · a multi-phase boss with a health bar |
| **Power-ups** | Rapid fire · spread shot · long range · multi-hit shield · cascading bombs · rotating blades · extra lives · score multiplier · piercing laser |
| **Buildups** | Permanent speed, range, firepower and rear-fire — dropped by aliens, lost on death |

## Controls

| Key | Action |
|---|---|
| **↑** | Thrust |
| **↓** | Brake |
| **← / →** | Rotate |
| **P** | Pause |
| **F** | Fullscreen |

Firing is automatic — just fly and survive. On the welcome screen, type your pilot name once;
it's saved to your browser and stamped on every Hall of Fame run. Touch controls work on
mobile.

## Built with

TypeScript · Three.js · Vite · Web Audio API · Cloudflare Pages + KV. No game engine, no
framework bloat — just a hand-tuned render loop and a lot of love for the golden age of
arcades.

## Run it locally

```bash
npm install
npm run dev        # Vite dev server with hot reload
npm run build      # production bundle into dist/
npm start          # serve dist/ + /api/hof on :8080
npm test           # unit tests
npm run test:e2e   # Playwright end-to-end
```

## Deploy

The static bundle ships from `dist/`, and the shared Hall of Fame is a **Pages Function** at
`functions/api/hof.js` backed by a KV namespace bound to the project as `HOF_KV`.

```bash
wrangler kv namespace create HOF_KV     # create once; note the returned id
# Dashboard -> Pages -> blasteroids -> Settings -> Functions -> KV namespace bindings:
#   Variable name: HOF_KV  ->  the namespace you just created

npm run build
wrangler pages deploy dist              # ships to blasteroids-1ns.pages.dev
```

> **Heads-up:** `wrangler pages deploy` (v4) has no `--functions` flag, so confirm `/api/hof`
> responds after deploying. A missing `HOF_KV` binding returns a loud `500` from `/api/hof`
> rather than silently showing an empty table.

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
server/hof.mjs + server/index.mjs      # local Node server (same API, for local testing)
docs/                                  # gameplay screencast + screenshot
tests/                                 # unit + e2e
```

## License

MIT — built by fans of the era, for fans of the era.
