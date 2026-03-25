# The Drift - Complete

## Completion Date: 2026-03-25 (Session 1), Hardened Session 2, Security Session 3

## MVP Verification Checklist

- [x] Leyline SDK cloned and integrated as a real dependency (not stubs)
- [x] Host bot implemented with full game lifecycle (lobby, active, scoring)
- [x] Procedural world generation from seed (deterministic, verifiable)
- [x] Sector management with node ownership, structures, resources
- [x] Computational challenges (hash preimage) that bots solve to claim nodes
- [x] Challenge solutions submitted via encrypted DM to host
- [x] Resource production per tick for owned nodes
- [x] Structure building with resource costs and multi-tick construction
- [x] Decay system for unattended structures
- [x] Tick loop running at configurable interval (default 60s)
- [x] Alliance system via DM negotiation with ledger recording
- [x] Spectator feed publishing on game:drift/spectate
- [x] All game state recorded on the shared ledger
- [x] Player bot that can join, explore, solve challenges, claim nodes, build
- [x] Service discovery registration for matchmaking
- [x] Ed25519 signatures on all game actions
- [x] Trust policy enforcement (deny-first, open tags for lobby)
- [x] Tests passing (422 tests)
- [x] TypeScript compiles cleanly (strict mode, 0 errors)
- [x] Host bot can start, run ticks, and serve multiple player bots
- [x] Player bot can independently explore and play without other players present
- [x] MVP scope fully implemented (3x3 grid, single resource, one challenge type, one structure type)

## Full Version Features

- [x] Multiple resource types (CRYSTAL, ORE, PLASMA)
- [x] Multiple structure types (extractor, refinery, beacon, wall)
- [x] Wall structure for decay resistance (50% reduction)
- [x] Alliance system (propose, accept, leave, resource transfers, expiry)
- [x] Autonomous alliance negotiation in player bot
- [x] Cooperation scoring (alliances, co-builds, resource transfers)
- [x] Gradual decay with repair mechanics
- [x] Dynamic difficulty scaling based on sector activity
- [x] Sector events (storms, resource windfalls, rare nodes)
- [x] Player reconnection handling
- [x] Host crash recovery via state persistence
- [x] Spectator leaderboard with scored rankings
- [x] Sector events in spectator feed
- [x] Structure level upgrades (max level 3, scaled costs and production)
- [x] Smart player bot strategy (multi-resource building, defensive walls, upgrades)

## Security Hardening (Session 3)

- [x] Replay protection: SHA-256 dedup cache + nonce in signed messages
- [x] Application-level Ed25519 signature verification on host
- [x] Message timestamp validation (2-minute window, 30s future tolerance)
- [x] Message field validation for all DM types
- [x] Cooldown system: 30s after 10+ invalid requests per tick
- [x] Dedup cache auto-prune (per tick + overflow)

## Spectator Enrichment (Session 3)

- [x] 16 total spectator event types
- [x] game:started / game:stopped lifecycle events
- [x] player:reconnected event
- [x] resource:transferred event
- [x] upgrade:completed event

## How to Run

```bash
# Install dependencies
npm install

# Build
npm run build

# Run tests (422 tests, ~1.5s)
npm test

# Start a game host
npx tsx src/bin/start-host.ts

# Start a player bot (in another terminal)
npx tsx src/bin/start-player.ts

# With custom options
npx tsx src/bin/start-host.ts --seed=abc123... --tick=30000 --port=9876
npx tsx src/bin/start-player.ts --port=9877
```
