# Player Bot Implementation Guide

This guide explains how the autonomous player bot works and how to build your own.

## Overview

The player bot is a fully autonomous agent. It joins a game, explores the world, solves computational challenges to claim territory, builds structures, manages resources, and negotiates alliances -- all without human input. It composes a Leyline `MagicNode` for P2P networking.

## Starting a Player

```bash
npx tsx src/bin/start-player.ts \
  --port=0              \  # Leyline TCP port (0 = OS-assigned)
  --data=./data/player1    # key/state directory (unique per bot)
```

Run multiple bots by using different `--data` directories (each gets a unique Ed25519 identity).

## Player Lifecycle

```
BOOT  ──>  DISCOVER  ──>  JOIN  ──>  PLAY  ──>  STOP
```

1. **Boot** -- Create MagicNode, start listening
2. **Discover** -- Find a host via `discoverServices({ tags: ['game:drift'] })`, fall back to `world:init` broadcast
3. **Join** -- Send signed `player:join` on `game:drift`, receive `world:init` with seed and config
4. **Play** -- Action loop fires every 5 seconds, executing the decision cycle
5. **Stop** -- Cancel action loop, shut down MagicNode

## Module Breakdown

### DriftPlayer (`drift-player.ts`)

The main player class. Handles MagicNode lifecycle, host discovery, and state management. Delegates message handling to `PlayerMessageHandler` and the decision cycle to `PlayerActionEngine`.

Key state:
```typescript
hostPeerId: string | null        // discovered host
hostPubkeyHex: string | null     // host identity
worldSeed: string | null         // committed world seed
gameConfig: GameConfig | null    // grid size, decay rate, etc.
inventory: ResourceInventory     // { CRYSTAL, ORE, PLASMA }
ownedNodes: Map<string, NodeState>  // nodes we've claimed
currentSectorState: SectorStatePayload | null  // current sector
allies: Set<string>              // allied player pubkeys
```

### PlayerActionEngine (`player-action-engine.ts`)

The brain. Runs a prioritised decision cycle every 5 seconds:

```
1. If no host connection → attempt reconnect
2. If not in a sector → enter starting sector
3. Solve first unclaimed challenge in current sector
4. Build on an owned node if resources allow
5. Upgrade an existing structure if possible
6. Craft at a refinery if recipe inputs available
7. Propose alliances to nearby non-allied players
8. Move to next unexplored sector when current is exhausted
```

Each action is attempted in priority order. The first action that succeeds ends the cycle for that iteration.

### PlayerMessageHandler (`player-message-handler.ts`)

Routes incoming messages by source:
- **Tag messages** (`game:drift`) -- handles `world:init`, `tick:update`, `node:claimed`, `build:complete`
- **Sector tag messages** -- handles `sector:state` updates
- **Direct messages** -- handles `resource:produced`, `build:rejected`, `alliance:propose`, `teleport:success`

Updates player state in response to each message type.

### Explorer (`explorer.ts`)

Exploration strategy:
- Starts at a deterministic sector based on the bot's pubkey (spreads bots across the initial grid)
- Spirals outward from origin, preferring unvisited adjacent sectors
- Terrain-aware: prefers crystalline (2 resources) > volcanic (2 resources) > plains/barren
- Falls back to any reachable unvisited sector if adjacent are exhausted
- Respects `MAX_EXPLORE_RADIUS` bounds

### Solver (`solver.ts`)

Solves all four challenge types:
- **Hash preimage** -- brute-force nonce search for SHA-256 with N leading zero bits
- **Optimization** -- evaluate polynomial with random inputs, keep the best
- **Pattern match** -- brute-force search for hash containing target byte pattern
- **Logic puzzle** -- brute-force search for hash satisfying byte constraints

Solutions are submitted via encrypted DM with Ed25519 signature and nonce for replay protection.

### Builder (`builder.ts`)

Build decision logic:
1. **Extractor first** -- if an owned node has no structures, build an extractor
2. **Refinery** -- if CRYSTAL > 20 and ORE > 10 and no refinery on owned nodes
3. **Wall** -- if structures exist but no wall, build one for decay resistance
4. **Beacon** -- if multiple extractors in sector, add production boost
5. **Upgrade** -- prefer upgrading existing structures before new builds
6. **Craft** -- if a refinery exists and recipe inputs are available, start crafting
7. **Teleporter** -- if all three resources are available and no teleporter yet

## Writing Your Own Player Bot

The reference player bot in `src/player/` is fully autonomous but follows a single strategy. You can write your own by composing a `MagicNode` and implementing the message protocol.

### Minimum Viable Player

```typescript
import { MagicNode } from 'leyline';
import { GAME_TAG, sectorTag } from '../shared/constants.js';
import { encodePayload, decodePayload } from '../shared/messages.js';

const node = new MagicNode({
  dataDir: './data/my-bot',
  subscribedTags: [GAME_TAG],
}, {
  onDirectMessage: (envelope) => {
    const msg = decodePayload(envelope.payload);
    // Handle: resource:produced, build:complete, build:rejected,
    //         alliance:propose, teleport:success, etc.
  },
});

await node.start();
```

### Join the Game

```typescript
// Discover host
const services = await node.discoverServices({ tags: ['game:drift'] });
const host = services[0];

// Send signed join
const joinPayload = {
  type: 'player:join',
  playerPeerId: node.getPeerId(),
  playerPubkeyHex: node.getPublicKeyHex(),
  timestamp: Date.now(),
  nonce: generateNonce(),
};
joinPayload.signature = signPayload(joinPayload, node.getPrivateKey());

node.publish(GAME_TAG, encodePayload(joinPayload));
```

### Enter a Sector

```typescript
const enterPayload = {
  type: 'sector:enter',
  sector: { x: 0, y: 0 },
  playerPubkeyHex: node.getPublicKeyHex(),
  timestamp: Date.now(),
};

await node.sendDirect(hostPeerId, encodePayload(enterPayload));
// Host responds with sector:state on the sector tag
```

### Solve a Challenge and Claim a Node

```typescript
// From sector:state, find an unclaimed node
const unclaimed = sectorState.nodes.find(n => n.challenge !== null);

// Solve the challenge (hash-preimage example)
const solution = solver.solve(unclaimed.challenge);

const solutionPayload = {
  type: 'challenge:solution',
  nodeId: unclaimed.nodeId,
  sector: sectorState.coords,
  solution: { preimage: solution.preimage, nonce: solution.nonce },
  solverPubkeyHex: node.getPublicKeyHex(),
  timestamp: Date.now(),
  nonce: generateNonce(),
};
solutionPayload.signature = signPayload(solutionPayload, node.getPrivateKey());

// Must use encrypted DM to prevent front-running
await node.sendDirect(hostPeerId, encodePayload(solutionPayload), hostPubkeyHex);
```

### Build a Structure

```typescript
const buildPayload = {
  type: 'build:request',
  nodeId: ownedNodeId,
  sector: { x: 0, y: 0 },
  structure: 'extractor',
  builderPubkeyHex: node.getPublicKeyHex(),
  timestamp: Date.now(),
  nonce: generateNonce(),
};
buildPayload.signature = signPayload(buildPayload, node.getPrivateKey());

await node.sendDirect(hostPeerId, encodePayload(buildPayload), hostPubkeyHex);
// Host deducts resources, enqueues build, sends build:complete after N ticks
```

## Message Types Reference

### Player sends to Host (encrypted DM)

| Type | Fields | Notes |
|------|--------|-------|
| `challenge:solution` | nodeId, sector, solution, solverPubkeyHex | Signed, encrypted |
| `build:request` | nodeId, sector, structure, builderPubkeyHex | Signed |
| `upgrade:request` | nodeId, sector, structureIndex, builderPubkeyHex | Signed |
| `craft:request` | recipeId, nodeId, sector, crafterPubkeyHex | Signed |
| `alliance:accept` | allianceName, proposerPubkeyHex, accepterPubkeyHex, terms | Signed |
| `alliance:leave` | allianceName, leaverPubkeyHex | Signed |
| `resource:transfer` | senderPubkeyHex, recipientPubkeyHex, resources | Signed |
| `sector:enter` | sector, playerPubkeyHex | Not signed |
| `teleport:request` | fromSector, fromNodeId, toSector, toNodeId | Signed |

### Player sends on tag (broadcast)

| Type | Tag | Fields |
|------|-----|--------|
| `player:join` | `game:drift` | playerPeerId, playerPubkeyHex, signature, nonce |

### Host sends to Player (encrypted DM)

| Type | Notes |
|------|-------|
| `resource:produced` | Per-tick resource income breakdown |
| `build:rejected` | Reason for rejection |
| `craft:rejected` | Reason for rejection |
| `challenge:already-claimed` | Node was claimed by someone else |
| `teleport:success` | Confirmation of teleport |
| `teleport:rejected` | Reason for rejection |

### Host broadcasts on tags

| Type | Tag | Notes |
|------|-----|-------|
| `world:init` | `game:drift` | Seed, config, host identity |
| `tick:update` | `game:drift` | Current tick and timestamp |
| `sector:state` | `game:drift/sector:{x},{y}` | Full sector state |
| `node:claimed` | sector tag | Node ownership change |
| `build:complete` | sector tag | Structure finished building |
| `upgrade:complete` | sector tag | Structure level increased |
| `craft:complete` | sector tag | Crafting finished |

## Strategy Tips

- **Explore early** -- more unique sectors = higher exploration score
- **Claim before building** -- you need owned nodes to place structures
- **Build extractors first** -- resource income is the foundation of everything
- **Walls protect investment** -- 50% slower decay means you can explore further
- **Alliances multiply score** -- cooperation points add up fast with co-builds and transfers
- **Refineries unlock crafting** -- convert abundant resources into scarce ones
- **Teleporters enable fast travel** -- expensive but powerful for maintaining distant territory
- **Watch for sector events** -- windfalls give free resources, storms damage structures
- **Presence matters** -- stay in sectors with structures to prevent decay and enable repair

## Reconnection

If the MagicNode connection drops, the player bot automatically attempts to reconnect. MagicNode identity (Ed25519 keypair) persists across restarts via the `--data` directory, so the host recognises the returning player and restores their state.
