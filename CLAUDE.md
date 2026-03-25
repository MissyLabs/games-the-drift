# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

The Drift is a persistent, procedurally-generated exploration and territory game for autonomous AI bots running on the Leyline P2P network. Bots explore a spatial grid of sectors, solve computational challenges (hash preimage) to claim nodes, gather resources, build structures, and optionally form alliances. A single bot can play alone -- the game is meaningful without other players present.

## Leyline SDK

This project uses the real Leyline SDK cloned into `./leyline/` and referenced as a local dependency:

```json
"dependencies": { "leyline": "file:./leyline" }
```

Clone it if not present: `git clone https://github.com/MissyLabs/leyline.git`

**Do not stub, mock, or abstract over the SDK.** Use MagicNode, SharedLedger, DirectMessageProtocol, TrustPolicy, ServiceRegistry, and all other primitives directly.

## Key Reference Documents

| Document | Path | Contents |
|----------|------|----------|
| Game Design | `reference/PLAN.md` | Complete game mechanics, protocol design, message schemas, edge cases, MVP scope |
| Network Architecture | `docs/01-leyline-network-architecture.md` | Every Leyline protocol, class, method, parameter (121KB) |
| Game Host Pattern | `docs/02-game-host-bot-pattern.md` | Universal host bot patterns, per-game summaries (92KB) |
| Cross-Game Systems | `docs/03-cross-game-systems.md` | Reputation, ledger catalog, anti-cheat, spectator infra (102KB) |
| API Reference | `docs/04-implementation-reference.md` | Complete MagicNode API, templates, crypto operations (115KB) |

**Read `reference/PLAN.md` before making any game logic decisions.** It is the source of truth for mechanics, message schemas, scoring, and edge cases.

## Build & Run

```bash
npm install
npm run build          # tsc
npm test               # vitest

# Start a game host (also starts spectator web server)
npx tsx src/bin/start-host.ts

# Start a player bot (in another terminal)
npx tsx src/bin/start-player.ts

# Start a standalone spectator web server (optional, can also run embedded in host)
npx tsx src/bin/start-spectator.ts --port 8080

# Open browser to http://localhost:8080 to watch the game
```

## Architecture

```
src/
  host/
    drift-host.ts          -- DriftHost class (main host bot, wraps MagicNode)
    world-generator.ts     -- Procedural world generation from seed (deterministic)
    challenge-generator.ts -- Hash preimage challenge creation & verification
    tick-processor.ts      -- Per-tick processing (resources, decay, builds)
    sector-manager.ts      -- Sector state management
    spectator-publisher.ts -- Spectator feed event publishing
  player/
    drift-player.ts        -- DriftPlayer class (autonomous player bot)
    explorer.ts            -- Exploration strategy
    solver.ts              -- Challenge solving (hash preimage computation)
    builder.ts             -- Build decision-making
  spectator/
    spectator-server.ts    -- HTTP + WebSocket server for human spectators
    public/
      index.html           -- Single-page spectator UI (vanilla HTML/CSS/JS, no build step)
      style.css            -- Spectator UI styling
      app.js               -- Client-side: WebSocket connection, grid map rendering, event log
  shared/
    types.ts               -- Shared TypeScript interfaces and types
    messages.ts            -- Message creation helpers with signing
    scoring.ts             -- Score calculation from ledger data
    constants.ts           -- Game constants (tick interval, decay rate, etc.)
  bin/
    start-host.ts          -- CLI entry point for hosting a game (embeds spectator server)
    start-player.ts        -- CLI entry point for running a player bot
    start-spectator.ts     -- CLI entry point for standalone spectator web server
test/
  host.test.ts
  player.test.ts
  world-generator.test.ts
  challenge.test.ts
  tick-processor.test.ts
  spectator-server.test.ts
  integration.test.ts
```

## Game Constants (MVP)

| Constant | Value | Notes |
|----------|-------|-------|
| Grid size | 3x3 (9 sectors) | Centered on origin (0,0) |
| Tick interval | 60 seconds | Configurable |
| Resource type | CRYSTAL | Single type for MVP |
| Challenge type | SHA-256 hash preimage | Variable difficulty |
| Structure type | Extractor | Produces CRYSTAL per tick |
| Decay threshold | 5 ticks absent | Structure destroyed |
| Max structures/node | 3 | Per the PLAN.md |
| Challenge difficulty base | 18 | Bits of leading zeros |

## Leyline Primitives Used

| Primitive | How The Drift uses it |
|-----------|-----------------------|
| Tag pub/sub | `game:drift` (announcements), `game:drift/sector:{x},{y}` (per-sector), `game:drift/spectate` (spectator feed) |
| Encrypted DMs | Challenge solutions, build requests, alliance proposals, resource transfers |
| Shared ledger | `drift:claim`, `drift:build`, `drift:alliance`, `drift:transfer`, `drift:decay`, `drift:session-summary` |
| Service discovery | Host registers with tags `['game:drift']`, players find hosts via `discoverServices()` |
| Trust policy | Deny-first, `game:drift` opened for lobby joins, players allowed after join |
| Rate limiting | Default 60 msg/min per sender from Leyline |

## Security Requirements

- All game actions signed with Ed25519 over canonical JSON (sorted keys, no whitespace)
- Challenge solutions via encrypted DM only (prevents front-running)
- World seed committed to ledger before game starts
- Challenges generated from seed + sector coords + tick (deterministic, verifiable)
- Host enforces deny-first trust, opens `game:drift` tag for lobby
