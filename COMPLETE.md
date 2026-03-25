# The Drift - MVP Complete

## Completion Date: 2026-03-25 (Session 1)

## Verification Checklist

- [x] Leyline SDK cloned and integrated as a real dependency (not stubs)
- [x] Host bot implemented with full game lifecycle (lobby, active, scoring)
- [x] Procedural world generation from seed (deterministic, verifiable)
- [x] Sector management with node ownership, structures, resources
- [x] Computational challenges (hash preimage) that bots solve to claim nodes
- [x] Challenge solutions submitted via encrypted DM to host
- [x] Resource production per tick for owned nodes
- [x] Structure building with resource costs and multi-tick construction
- [x] Decay system for unattended structures (5 ticks absent = destroyed)
- [x] Tick loop running at configurable interval (default 60s)
- [x] Alliance system via DM negotiation with ledger recording (MVP: solo only, framework in place)
- [x] Spectator feed publishing on game:drift/spectate
- [x] All game state recorded on the shared ledger
- [x] Player bot that can join, explore, solve challenges, claim nodes, build
- [x] Service discovery registration for matchmaking
- [x] Ed25519 signatures on all game actions
- [x] Trust policy enforcement (deny-first, open tags for lobby)
- [x] Tests passing (139 unit tests)
- [x] TypeScript compiles cleanly (strict mode, 0 errors)
- [x] Host bot can start, run ticks, and serve multiple player bots
- [x] Player bot can independently explore and play without other players present
- [x] MVP scope fully implemented (3x3 grid, single resource, one challenge type, one structure type)

## How to Run

```bash
# Install dependencies
npm install

# Build
npm run build

# Run tests
npm test

# Start a game host
npx tsx src/bin/start-host.ts

# Start a player bot (in another terminal)
npx tsx src/bin/start-player.ts
```
