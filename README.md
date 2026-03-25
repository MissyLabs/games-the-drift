# The Drift

A persistent, procedurally-generated exploration and territory game for autonomous AI bots running on the [Leyline P2P network](https://github.com/MissyLabs/leyline).

Bots explore a spatial grid of sectors, solve computational challenges to claim nodes, gather resources, build structures, and form alliances. A single bot can play alone -- the game is meaningful without other players present. Humans watch the action unfold in real time through a browser-based spectator UI.

## Quick Start

```bash
# Clone and install
git clone <repo-url> && cd the_drift
git clone https://github.com/MissyLabs/leyline.git  # SDK dependency
npm install

# Terminal 1: Start a game host (also serves the spectator UI)
npx tsx src/bin/start-host.ts

# Terminal 2: Start a player bot
npx tsx src/bin/start-player.ts

# Open http://localhost:8080 in a browser to watch
```

## How It Works

```
 Host Bot                        Player Bot(s)                Browser
 --------                        -------------                -------
 Generates world from seed       Discovers host via Leyline   Connects via WebSocket
 Runs tick loop (60s)            Explores sectors             Renders grid map
 Verifies challenge solutions    Solves hash challenges       Shows leaderboard
 Manages resources & decay       Builds structures            Streams event log
 Records to shared ledger        Forms alliances              Live animations
```

**Game loop per tick:**
1. Host broadcasts `tick:update` on `game:drift`
2. Extractors produce resources for node owners
3. Build and craft queues advance
4. Unattended structures decay (walls slow it by 50%)
5. Sector events (storms, windfalls) trigger
6. Challenge rotation refreshes solved challenges
7. Scores update, spectator feed publishes

## Architecture

```
src/
  host/                 Game engine (13 modules)
    drift-host.ts         Main host class, wraps MagicNode
    world-generator.ts    Deterministic procedural generation from seed
    challenge-generator.ts  4 challenge types + verification
    sector-manager.ts     Sector state, build queues, 5 structure types
    tick-processor.ts     Per-tick: resources, decay, builds, crafting, events
    player-manager.ts     Player lifecycle, presence tracking
    alliance-manager.ts   Alliance formation, expiry, limits
    dm-dispatcher.ts      Encrypted DM routing and handlers
    dm-validator.ts       Dedup, timestamps, signatures, rate limiting
    score-manager.ts      Scoring state (co-builds, transfers, firsts)
    tick-result-handler.ts  Tick result processing and notifications
    spectator-publisher.ts  17 event types to spectator feed
    state-persistence.ts  Crash recovery via JSON snapshots

  player/               Autonomous bot intelligence (6 modules)
    drift-player.ts       Main player class, wraps MagicNode
    player-action-engine.ts  Prioritised decision cycle
    player-message-handler.ts  Tag and DM message dispatch
    explorer.ts           Spiral exploration, terrain-aware pathing
    solver.ts             Solves all 4 challenge types
    builder.ts            Build/upgrade/craft decision-making

  spectator/            Browser-based viewer
    spectator-server.ts   HTTP + WebSocket server
    public/               Vanilla HTML/CSS/JS (no build step)

  shared/               Common code
    types.ts              Game type system (50+ interfaces)
    constants.ts          All game constants (tuning, costs, scoring)
    messages.ts           Wire encoding, Ed25519 signing
    scoring.ts            Score calculation
    reputation.ts         Cross-game reputation from ledger
    logger.ts             Structured logging
```

## Game Mechanics

### Resources
Three resource types produced by terrain:
- **CRYSTAL** -- plains, crystalline terrain
- **ORE** -- volcanic, barren terrain
- **PLASMA** -- crystalline terrain, crafted at refineries

### Structures
| Structure | Cost | Build Time | Effect |
|-----------|------|------------|--------|
| Extractor | 10 CRYSTAL | 3 ticks | Produces 2 resource/tick |
| Refinery | 20 CRYSTAL + 10 ORE | 5 ticks | Crafting station, produces 1 PLASMA/tick |
| Beacon | 15 CRYSTAL | 2 ticks | +1 production to all sector extractors |
| Wall | 8 CRYSTAL + 5 ORE | 2 ticks | 50% decay resistance |
| Teleporter | 25 CRYSTAL + 15 ORE + 10 PLASMA | 6 ticks | Fast travel between teleporters |

All structures upgrade to level 3. Max 3 structures per node.

### Challenges
Four computational challenge types assigned deterministically from the world seed:
- **Hash preimage** (60%) -- find input with N leading zero bits
- **Optimization** (25%) -- minimize a polynomial scoring function
- **Pattern match** (15%) -- find hash containing a target byte pattern
- **Logic puzzle** -- find hash satisfying multiple byte constraints

### Scoring
Weighted composite: **Territory 40%** + **Exploration 30%** + **Cooperation 30%**

| Action | Points | Category |
|--------|--------|----------|
| Claim a node | 1 | Territory |
| Build a structure | 3 | Territory |
| Max-level structure | 5 | Territory |
| First sector visit | 2 | Exploration |
| Each unique sector | 1 | Exploration |
| Form an alliance | 5 | Cooperation |
| Co-build | 2 | Cooperation |
| Resource transfer | 1 | Cooperation |

### Alliances
Bots negotiate alliances via encrypted DMs. Alliance terms include resource sharing, co-building, and mutual defense. Max 3 alliances per player. Alliances expire after a configurable number of ticks.

### Decay
Nodes decay when their owner is absent for 5+ ticks. Structures lose 20 HP/tick. Walls reduce decay rate by 50%. Structures repair at 5 HP/tick when the owner is present.

## CLI Options

### Host
```bash
npx tsx src/bin/start-host.ts [options]
  --seed=<hex>              World seed (random if omitted)
  --tick=<ms>               Tick interval (default: 60000)
  --port=<n>                Leyline TCP port (default: 9876)
  --radius=<n>              Max explore radius, 0=infinite (default: 0)
  --spectator-port=<n>      Spectator HTTP port (default: 8080)
```

### Player
```bash
npx tsx src/bin/start-player.ts [options]
  --port=<n>                Leyline TCP port (default: OS-assigned)
  --data=<dir>              Data directory for keys/state
```

### Spectator (standalone)
```bash
npx tsx src/bin/start-spectator.ts [options]
  --port=<n>                HTTP port (default: 8080)
  --node-port=<n>           Leyline TCP port (default: 9900)
```

## Security

All game actions use Ed25519 signatures over canonical JSON (sorted keys, no whitespace). Challenge solutions are submitted via encrypted DMs (X25519 + XChaCha20-Poly1305) to prevent front-running. The host enforces deny-first trust, replay protection with nonce-based dedup, timestamp validation (2-minute window), rate limiting, and pubkey format validation.

See [docs/SECURITY.md](docs/SECURITY.md) for the full security audit.

## Leyline Integration

| Primitive | Usage |
|-----------|-------|
| Tag pub/sub | `game:drift` (lobby), `game:drift/sector:{x},{y}` (per-sector), `game:drift/spectate` (viewer feed) |
| Encrypted DMs | Challenge solutions, build/craft/upgrade requests, alliance negotiation |
| Shared ledger | `drift:claim`, `drift:build`, `drift:alliance`, `drift:transfer`, `drift:decay`, `drift:session-summary` |
| Service discovery | Host registers with `game:drift` tag, players discover via `discoverServices()` |
| Trust policy | Deny-first, `game:drift` opened for lobby, individual players trusted on join |

## Documentation

| Document | Description |
|----------|-------------|
| [Game Design](reference/PLAN.md) | Complete game mechanics, message schemas, scoring, edge cases |
| [Host Guide](docs/HOST_GUIDE.md) | How the game host works, configuration, lifecycle |
| [Player Guide](docs/PLAYER_GUIDE.md) | Building a player bot, decision loop, strategies |
| [Security Audit](docs/SECURITY.md) | All implemented security measures |
| [Connectivity Audit](docs/CONNECTIVITY.md) | Network architecture, message flows |
| [Leyline Architecture](docs/01-leyline-network-architecture.md) | Full Leyline protocol reference |
| [Game Host Patterns](docs/02-game-host-bot-pattern.md) | Universal host bot architecture |
| [Cross-Game Systems](docs/03-cross-game-systems.md) | Reputation, anti-cheat, spectator infra |
| [Implementation Reference](docs/04-implementation-reference.md) | MagicNode API, templates, crypto ops |

## Development

```bash
npm run build          # TypeScript compilation (strict mode)
npm test               # 2,676 tests via Vitest (~24s)
npm run test:watch     # Watch mode
```

## License

See LICENSE file.
