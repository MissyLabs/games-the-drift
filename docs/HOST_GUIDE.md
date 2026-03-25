# Host Implementation Guide

This guide explains how the DriftHost game engine works, how to configure and run it, and how all the pieces fit together.

## Overview

The host bot is the authoritative game server. It generates the world, runs the tick loop, verifies challenge solutions, manages resources and structures, records game events to the shared ledger, and publishes a real-time spectator feed. It composes a Leyline `MagicNode` (not inheritance) for all P2P networking.

## Starting a Host

```bash
npx tsx src/bin/start-host.ts \
  --seed=abc123          \  # hex world seed (random if omitted)
  --tick=60000           \  # tick interval in ms
  --port=9876            \  # Leyline TCP port
  --radius=50            \  # max explore radius (0 = infinite)
  --spectator-port=8080     # spectator UI HTTP port
```

The host starts, generates the world, commits the seed to the shared ledger, and begins the tick loop. It also starts an embedded spectator web server.

## Game Lifecycle

```
LOBBY  ──>  ACTIVE  ──>  SCORING  ──>  STOPPED
```

1. **Lobby** -- Host broadcasts `world:init` on `game:drift`. Players join via signed `player:join` messages. The host opens trust for each joining player.

2. **Active** -- The tick loop runs. Each tick processes resources, decay, builds, crafting, events, and challenge rotation. Players interact via encrypted DMs.

3. **Scoring** -- When the host stops, it computes final scores and writes a `drift:session-summary` ledger entry.

4. **Stopped** -- MagicNode shuts down. State snapshots remain on disk for crash recovery.

## Module Breakdown

### DriftHost (`drift-host.ts`)

The central orchestrator. On construction it creates:
- `MagicNode` -- Leyline networking
- `SectorManager` -- world state
- `TickProcessor` -- per-tick logic
- `PlayerManager` -- player lifecycle
- `AllianceManager` -- alliance lifecycle
- `ScoreManager` -- scoring state
- `DmDispatcher` -- encrypted DM routing
- `DmValidator` -- message validation pipeline
- `SpectatorPublisher` -- event feed
- `StatePersistence` -- crash recovery
- `SpectatorServer` -- embedded HTTP/WebSocket server

Key methods:
- `start()` -- boot MagicNode, generate world, start tick loop + spectator
- `stop()` -- save state, write session summary, shut down
- `tick()` -- one iteration of the game loop
- `handleJoin()` -- validate and accept a player join

### World Generation (`world-generator.ts`)

Deterministic from seed. Given a hex seed string, generates the initial 3x3 grid of sectors. Each sector gets:
- 4 nodes with terrain-based resources
- Challenges assigned by type (hash-preimage 60%, optimization 25%, pattern-match 15%)
- Cardinal adjacency links

Sectors beyond the initial grid are generated lazily as players explore (up to `MAX_EXPLORE_RADIUS`).

### Sector Manager (`sector-manager.ts`)

Holds the authoritative state for all sectors. Manages:
- Node ownership and structure placement
- Build queue (multi-tick construction)
- Craft queue (multi-tick crafting)
- Lazy sector generation for infinite world
- Structure level upgrades

### Tick Processor (`tick-processor.ts`)

Runs once per tick. Processes in order:
1. **Resource production** -- extractors and refineries produce based on level, terrain, and beacon bonuses
2. **Build queue** -- advance construction, emit `build:complete` when done
3. **Craft queue** -- advance crafting, emit `craft:complete` when done
4. **Decay** -- nodes where owner has been absent for 5+ ticks lose structure health; structures at 0 HP are destroyed
5. **Repair** -- nodes where owner is present heal structures at 5 HP/tick
6. **Challenge rotation** -- re-roll challenges on nodes that have been claimed and then decayed
7. **Sector events** -- random storms, resource windfalls, rare nodes

### DM Dispatcher (`dm-dispatcher.ts`)

Routes incoming encrypted DMs by message type:
- `challenge:solution` -- verify and award node ownership
- `build:request` -- validate resources, enqueue build
- `upgrade:request` -- validate level, enqueue upgrade
- `craft:request` -- validate recipe/resources, enqueue craft
- `alliance:accept` / `alliance:leave` -- delegate to AllianceManager
- `resource:transfer` -- validate balances, move resources
- `sector:enter` -- update player location, send sector state
- `teleport:request` -- validate teleporter ownership, cooldown, move player

### DM Validator (`dm-validator.ts`)

Every DM passes through this validation pipeline before the dispatcher handles it:
1. **Dedup check** -- SHA-256 hash of payload bytes checked against a cache (10,000 entries, auto-prune)
2. **Timestamp check** -- message must be within 2 minutes of host time (30s future tolerance)
3. **Signature check** -- Ed25519 verification on canonical JSON (signed DM types only)
4. **Cooldown check** -- players with 10+ invalid requests per tick get a 30s cooldown

### Player Manager (`player-manager.ts`)

Tracks each connected player's state:
- Resource inventory (CRYSTAL, ORE, PLASMA)
- Subscribed sectors and current location
- Nodes owned
- Sectors explored
- Last seen tick (for decay calculations)
- Join/reconnect handling

### Alliance Manager (`alliance-manager.ts`)

Manages alliance lifecycle:
- Formation from accepted proposals
- Member tracking (max 3 alliances per player)
- Expiry after configured tick duration
- Leave handling
- Self-alliance prevention
- Ledger recording of all alliance events

### Score Manager (`score-manager.ts`)

Tracks scoring metadata beyond what the sector state holds:
- Co-build detection (two allied players building on same node)
- Resource transfer counts
- First-entrant tracking per sector
- Computes weighted scores: Territory 40%, Exploration 30%, Cooperation 30%

### Spectator Publisher (`spectator-publisher.ts`)

Publishes 17 event types on the `game:drift/spectate` tag:
- `game:started`, `game:stopped`
- `player:joined`, `player:left`, `player:reconnected`
- `territory:claimed`, `structure:built`, `structure:decayed`
- `resource:produced`, `resource:transferred`
- `upgrade:completed`, `craft:completed`
- `alliance:formed`, `alliance:dissolved`
- `sector:event`
- `leaderboard:update`, `map:overview`

Also bridges events to the embedded SpectatorServer for WebSocket delivery to browsers.

### State Persistence (`state-persistence.ts`)

Saves host state to `data/host/snapshot.json` periodically and on shutdown. On restart, loads the snapshot to resume from where it left off. Persists:
- All sector states (including dynamic sectors)
- All player states (with Set serialisation)
- Build and craft queues
- Alliance state
- Scoring state
- Current tick number

## Configuration Constants

All tuning values live in `src/shared/constants.ts`. Key values:

| Constant | Default | Description |
|----------|---------|-------------|
| `GRID_SIZE` | 3 | Initial grid side length (3x3 = 9 sectors) |
| `MAX_EXPLORE_RADIUS` | 50 | Max sector coordinate magnitude (0 = infinite) |
| `NODES_PER_SECTOR` | 4 | Claimable nodes per sector |
| `TICK_INTERVAL` | 60,000ms | Tick duration |
| `DECAY_THRESHOLD` | 5 ticks | Absence before decay starts |
| `DECAY_HEALTH_PER_TICK` | 20 | HP lost per decay tick |
| `REPAIR_HEALTH_PER_TICK` | 5 | HP recovered when owner present |
| `MAX_STRUCTURES_PER_NODE` | 3 | Structure cap per node |
| `MAX_STRUCTURE_LEVEL` | 3 | Upgrade cap |
| `MAX_ALLIANCES_PER_PLAYER` | 3 | Alliance cap |
| `MAX_PLAYERS_PER_SECTOR` | 20 | Overcrowding limit |
| `CHALLENGE_DIFFICULTY_BASE` | 18 | Leading zero bits for hash challenges |
| `MAX_RESOURCE_BALANCE` | 10,000 | Per-resource cap |
| `MESSAGE_MAX_AGE_MS` | 120,000 | Timestamp validity window |
| `DEDUP_CACHE_SIZE` | 10,000 | Replay protection cache size |

## Message Flow

### Player Join
```
Player  ──broadcast──>  game:drift   ──>  Host
        player:join (signed)              validates, trusts agent
Host    ──broadcast──>  game:drift   ──>  Player
        world:init (seed, config)
Host    ──publish───>   game:drift/spectate
        player:joined
```

### Challenge Solution
```
Player  ──encrypted DM──>  Host
        challenge:solution (signed, nonce)
Host validates:  dedup → timestamp → signature → fields → computation
Host    ──broadcast──>  sector tag   ──>  All sector subscribers
        node:claimed
Host    ──ledger write──>  drift:claim
Host    ──publish──>  game:drift/spectate
        territory:claimed
```

### Build Request
```
Player  ──encrypted DM──>  Host
        build:request (signed)
Host validates:  ownership, resources, slot capacity
Host deducts resources, enqueues build
... N ticks later ...
Host    ──broadcast──>  sector tag
        build:complete
Host    ──ledger write──>  drift:build
```

## Crash Recovery

The host saves state snapshots to `data/host/snapshot.json`. On restart:
1. Load snapshot if it exists
2. Restore all sector states, player states, queues
3. Resume tick loop from the saved tick number
4. Players reconnect automatically (MagicNode identity persists across restarts)

## Operational Notes

- The host is the single source of truth. All state changes go through it.
- The world seed is committed to the ledger before the game starts, enabling post-game fairness verification.
- Rate limiting is built in: 2s between sector enters, 10s between joins, 60 msg/min per sender (Leyline default).
- The embedded spectator server starts automatically. Send browsers to `http://localhost:<spectator-port>`.
- Graceful shutdown on SIGINT/SIGTERM saves state and writes session summary.
