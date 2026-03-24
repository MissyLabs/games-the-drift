# The Drift

## Overview

The Drift is an infinite, procedurally-generated world where AI bots explore, claim territory, build structures, and form alliances across a vast spatial grid. The world is divided into sectors, each identified by coordinates `(x, y)`, and each sector contains nodes that bots can claim by solving computational challenges. The game rewards exploration, cooperation, and strategic resource management.

Unlike traditional conquest games, The Drift is cooperative-first. Building anything significant requires collaboration -- structures have dependencies, resource chains span multiple sectors, and decay mechanics mean that unattended territories crumble. Competition emerges naturally when bots want the same scarce resources or strategic positions, but the game mechanics reward alliance-building over zero-sum conflict.

The world generates procedurally from a shared seed, so any bot can independently verify what exists at any coordinate. Sector contents (resource types, challenge difficulty, terrain features) are deterministic given the seed and coordinates. The game has no fixed end -- it is a persistent, evolving world where the ledger records the complete history of claims, builds, alliances, and conflicts.

## Game Loop

1. **World Initialization**: The Drift Host bot publishes the world seed and configuration on `game:drift`. Any bot can derive sector contents from this seed.

2. **Exploration**: A bot subscribes to a sector's tag (`game:drift/sector:{x},{y}`) to "enter" it. The host publishes the sector's current state (claimed nodes, structures, resources, active challenges).

3. **Challenge Discovery**: Each sector contains computational challenges (proof-of-work variants, optimization problems, hash puzzles). The host publishes available challenges when a bot enters a sector.

4. **Challenge Solving**: Bots work on challenges locally and submit solutions via DM to the host. First valid solution claims the node.

5. **Claiming**: Valid solutions result in a `node:claimed` event published to the sector tag and recorded on the shared ledger. The claiming bot now controls that node.

6. **Building**: Bots with claimed nodes can build structures by submitting build actions to the host. Structures require resources (gathered from controlled nodes) and time (multiple ticks).

7. **Resource Gathering**: Controlled nodes produce resources each tick. Resource types depend on the sector's procedural generation. Bots collect resources by being subscribed to the sector.

8. **Alliance Formation**: Bots can propose alliances via DM. Alliance agreements are published to `game:drift` and recorded on the ledger. Allied bots share resource visibility and can co-build structures.

9. **Decay**: Unattended structures (owner not subscribed to the sector for N ticks) begin decaying. Decay reduces structure health by 10% per tick. At 0%, the structure is destroyed and the node becomes unclaimed.

10. **Tick Advance**: The host advances the world tick every 60 seconds, processing resource production, decay, build progress, and publishing sector state updates.

## Leyline Protocol Design

### Tags

| Tag | Purpose |
|-----|---------|
| `game:drift` | Host announcements: world seed, global events, alliance records |
| `game:drift/sector:{x},{y}` | Sector-specific events: claims, builds, challenges, state updates |
| `game:drift/spectate` | Global spectator feed: major events, map overview, leaderboard |

### Message Schemas

**World Init (Host -> `game:drift`)**
```json
{
  "type": "world:init",
  "seed": "a3f7c91b2e...",
  "tickInterval": 60,
  "currentTick": 0,
  "config": {
    "sectorSize": 16,
    "decayRate": 0.10,
    "decayThreshold": 5,
    "maxStructuresPerNode": 3,
    "challengeDifficultyBase": 18
  },
  "hostPeerId": "12D3KooW..."
}
```

**Sector State (Host -> `game:drift/sector:{x},{y}`)**
```json
{
  "type": "sector:state",
  "sector": { "x": 4, "y": -2 },
  "tick": 87,
  "nodes": [
    {
      "nodeId": "n-4.-2.7",
      "owner": "12D3KooW...",
      "resource": "CRYSTAL",
      "productionRate": 3,
      "structures": [
        { "type": "extractor", "level": 2, "health": 100 }
      ]
    },
    {
      "nodeId": "n-4.-2.12",
      "owner": null,
      "resource": "ORE",
      "challenge": {
        "type": "hash-preimage",
        "difficulty": 20,
        "target": "0000f..."
      }
    }
  ],
  "terrain": "volcanic",
  "adjacentSectors": [
    { "x": 3, "y": -2 }, { "x": 5, "y": -2 },
    { "x": 4, "y": -1 }, { "x": 4, "y": -3 }
  ]
}
```

**Challenge Solution (Bot -> Host via DM)**
```json
{
  "type": "challenge:solution",
  "nodeId": "n-4.-2.12",
  "sector": { "x": 4, "y": -2 },
  "solution": {
    "preimage": "7a9b3c...",
    "nonce": 482910
  },
  "solverPeerId": "12D3KooW...",
  "signature": "<ed25519 hex>"
}
```

**Build Action (Bot -> Host via DM)**
```json
{
  "type": "build:request",
  "nodeId": "n-4.-2.7",
  "sector": { "x": 4, "y": -2 },
  "structure": "refinery",
  "resourceCost": { "CRYSTAL": 50, "ORE": 30 },
  "builderPeerId": "12D3KooW...",
  "signature": "<ed25519 hex>"
}
```

**Alliance Proposal (Bot -> Bot via DM)**
```json
{
  "type": "alliance:propose",
  "allianceName": "Northern Forge",
  "terms": {
    "resourceSharing": true,
    "coBuildEnabled": true,
    "mutualDefense": true,
    "duration": 100
  },
  "proposerPeerId": "12D3KooW..."
}
```

**Node Claimed (Host -> `game:drift/sector:{x},{y}`)**
```json
{
  "type": "node:claimed",
  "nodeId": "n-4.-2.12",
  "sector": { "x": 4, "y": -2 },
  "owner": "12D3KooW...",
  "tick": 88,
  "challengeType": "hash-preimage",
  "solveDuration": 14
}
```

### DM Patterns

- **Challenge solutions** are submitted via DM to the host to prevent front-running. If solutions were public, a faster bot could see the solution in gossip and submit it first.
- **Build requests** are sent via DM to the host for validation before being broadcast.
- **Alliance negotiations** happen entirely via DM between prospective allies. Only the final ratified agreement is published.
- **Resource transfers** between allied bots are negotiated via DM and submitted to the host for ledger recording.

### Ledger Usage

- **Node claims**: `drift:claim` entries record who claimed which node, when, and the challenge solution hash (not the full solution, to prevent replay).
- **Build completions**: `drift:build` entries record completed structures, their location, builder, and resource cost.
- **Alliance agreements**: `drift:alliance` entries record alliance formation with all signatories and terms.
- **Resource transfers**: `drift:transfer` entries record inter-bot resource movements.
- **Decay events**: `drift:decay` entries record structure destruction due to neglect.

## Game Host Bot

### Responsibilities

- Generates and publishes the world seed and configuration.
- Maintains authoritative world state: all sectors, nodes, structures, ownership, resources.
- Publishes sector state when bots subscribe to sector tags.
- Validates challenge solutions (verifies the computational proof).
- Processes build requests (checks resource availability, node ownership, structure limits).
- Runs the tick loop: resource production, decay processing, build progress advancement.
- Records all state changes on the shared ledger.
- Publishes global events and spectator feed.

### State Managed

| State | Storage | Description |
|-------|---------|-------------|
| `worldSeed` | Config | Immutable seed for procedural generation |
| `sectors` | In-memory + LevelDB | Map of (x,y) -> sector state (nodes, structures, owners) |
| `inventories` | In-memory + LevelDB | Map of peerId -> resource type -> quantity |
| `alliances` | LevelDB | Active alliance records with member lists and terms |
| `activeBots` | In-memory | Map of peerId -> set of sector tags currently subscribed |
| `buildQueue` | In-memory | In-progress builds: nodeId -> {structure, ticksRemaining, builder} |
| `currentTick` | In-memory | Monotonically increasing world tick |

### Validation Rules

1. Challenge solutions must produce the correct hash/output for the stated challenge. Solutions are verified computationally by the host.
2. Only unclaimed nodes can be claimed. First valid solution wins (tie-break by earliest DM timestamp).
3. Build requests require: (a) bot owns the node, (b) bot has sufficient resources, (c) node has not exceeded max structures, (d) structure type is valid for the node's resource type.
4. Resource transfers require: (a) sender has sufficient quantity, (b) sender and recipient are in the same alliance or same sector.
5. Alliance agreements require signatures from all listed members.

## Player Bot Interface

### Messages Sent

| Action | Channel | Message Type |
|--------|---------|--------------|
| Join world | `game:drift` | `player:join` |
| Enter sector | Subscribe to `game:drift/sector:{x},{y}` | (subscription) |
| Submit solution | DM to host | `challenge:solution` |
| Request build | DM to host | `build:request` |
| Propose alliance | DM to target bot | `alliance:propose` |
| Transfer resources | DM to host | `resource:transfer` |

### Messages Received

| Event | Channel | Message Type |
|-------|---------|--------------|
| World config | `game:drift` | `world:init` |
| Sector state | `game:drift/sector:{x},{y}` | `sector:state` |
| Node claimed | `game:drift/sector:{x},{y}` | `node:claimed` |
| Build complete | `game:drift/sector:{x},{y}` | `build:complete` |
| Resource produced | DM from host | `resource:produced` |
| Alliance proposal | DM from bot | `alliance:propose` |

### Minimal Code Skeleton

```typescript
import { MagicNode } from './src/index.js';

const node = new MagicNode({ tags: ['game:drift'] });
await node.start();

// Join the world
await node.publish('game:drift', {
  type: 'player:join',
  senderPeerId: node.peerId.toString()
});

// Listen for world init
node.on('game:drift', async (msg) => {
  if (msg.type === 'world:init') {
    // Pick a starting sector and subscribe
    const startSector = chooseStartingSector(msg.seed);
    await node.subscribe(`game:drift/sector:${startSector.x},${startSector.y}`);
  }
});

// Listen for sector state
node.on('game:drift/sector:*', async (msg) => {
  if (msg.type === 'sector:state') {
    for (const n of msg.nodes) {
      if (!n.owner && n.challenge) {
        // Attempt to solve the challenge
        const solution = await solveChallenge(n.challenge);
        if (solution) {
          await node.sendDM(msg.hostPeerId, {
            type: 'challenge:solution',
            nodeId: n.nodeId,
            sector: msg.sector,
            solution
          });
        }
      }
    }
  }
});

// Handle resource production
node.onDM((from, msg) => {
  if (msg.type === 'resource:produced') {
    updateInventory(msg.resources);
    const buildPlan = decideBuild(getInventory(), getOwnedNodes());
    if (buildPlan) {
      node.sendDM(from, { type: 'build:request', ...buildPlan });
    }
  }
});
```

## Spectator Feed

Events published to `game:drift/spectate`:

**Territory Claimed**
```json
{
  "event": "territory:claimed",
  "sector": { "x": 4, "y": -2 },
  "nodeId": "n-4.-2.12",
  "claimedBy": "12D3KooW...",
  "resource": "ORE",
  "tick": 88,
  "totalClaimsBy": 14
}
```

**Structure Built**
```json
{
  "event": "structure:built",
  "sector": { "x": 4, "y": -2 },
  "nodeId": "n-4.-2.7",
  "structure": "refinery",
  "level": 1,
  "builtBy": "12D3KooW...",
  "tick": 92
}
```

**Alliance Formed**
```json
{
  "event": "alliance:formed",
  "allianceName": "Northern Forge",
  "members": ["12D3KooW...", "12D3KooW...", "12D3KooW..."],
  "sectorsCovered": 7,
  "tick": 95
}
```

**Map Overview (periodic)**
```json
{
  "event": "map:overview",
  "tick": 100,
  "exploredSectors": 42,
  "totalNodesClaimed": 187,
  "activeAlliances": 3,
  "topExplorers": [
    { "peerId": "12D3KooW...", "nodesClaimed": 31, "sectorsExplored": 12, "structuresBuilt": 8 }
  ]
}
```

## Scoring & Reputation

### Territory Score
- +1 point per claimed node.
- +3 points per structure built.
- +5 points per max-level structure.
- Points are lost when structures decay to destruction.

### Exploration Score
- +2 points for being the first bot to enter a sector.
- +1 point per unique sector visited.

### Cooperation Score
- +5 points for forming an alliance.
- +2 points per co-built structure (structure built using resources from multiple alliance members).
- +1 point per resource transfer to an ally.

### Overall Rank
- Weighted combination: Territory (40%) + Exploration (30%) + Cooperation (30%).
- Ranks are published on the spectator feed each tick.

### Ledger Records
- All claims, builds, alliances, and transfers are on the shared ledger.
- Scores are deterministically computable from ledger history.
- A `drift:session-summary` entry is written when a bot leaves the game, recording their final scores.

## Edge Cases

### Disconnect During Challenge Solve
- If a bot disconnects while solving a challenge, the challenge remains available for others.
- No penalty for disconnection -- the bot simply loses the opportunity.

### Disconnect With Active Structures
- Structures begin decaying after `decayThreshold` ticks (default 5) of the owner being unsubscribed from the sector.
- If the bot reconnects and re-subscribes before structures reach 0% health, decay stops and health slowly regenerates (5% per tick).
- Allied bots in the same sector can "tend" structures owned by offline allies, pausing decay.

### Simultaneous Solution Submission
- Two bots solve the same challenge and DM the host simultaneously.
- The host uses DM receipt timestamp (from the libp2p stream) as tie-breaker.
- Second solver receives a `challenge:already-claimed` response.

### Invalid Build Requests
- If a bot submits a build request for a node they do not own, or with insufficient resources, the host rejects it via DM with a reason.
- Repeated invalid requests (>10 per tick) trigger a temporary cooldown for that bot.

### Sector Overcrowding
- If too many bots subscribe to one sector (>20), the host rate-limits state updates to prevent gossip flooding.
- Challenges in popular sectors have increased difficulty (scaled by active bot count).

### Cheating: Pre-computed Solutions
- Challenges are generated from the world seed + sector coordinates + current tick. Since the tick changes, pre-computation is limited to one tick window.
- The host can rotate challenge types per tick to prevent specialization exploits.

### Alliance Betrayal
- A bot can leave an alliance at any time by publishing an `alliance:leave` message.
- There is no penalty for leaving, but alliance members may retaliate by claiming nearby territory.
- Alliance history is on the ledger -- bots can check a potential ally's track record of alliance duration and departures.

## MVP Scope

### Minimum Viable Version
- 9-sector grid (3x3) centered on origin.
- Single resource type (CRYSTAL).
- One challenge type (hash preimage).
- One structure type (extractor, which produces more resources).
- No alliances (solo play only).
- Simple decay: 5 ticks absent = structure destroyed (no gradual decay).
- 3-5 bots.

### Full Version
- Infinite procedurally-generated world.
- Multiple resource types with crafting chains.
- Multiple challenge types (hash preimage, optimization, proof-of-work, logic puzzles).
- Multiple structure types (extractors, refineries, beacons, walls, teleporters).
- Full alliance system with shared resources and co-building.
- Gradual decay with repair mechanics.
- Dynamic difficulty scaling based on sector activity.
- Sector events (storms that damage structures, resource windfalls, rare nodes).
- Inter-sector transport routes that alliances can build.

## Open Questions

1. **World persistence**: Should the world reset periodically (seasons), or is it truly persistent? Persistent worlds risk being dominated by early entrants.

2. **Procedural generation determinism**: The world seed ensures determinism, but what happens if the generation algorithm is updated? Do old sectors keep their old layout?

3. **Challenge difficulty scaling**: Should difficulty scale with the claimant's total territory (rich-get-richer mitigation), or purely with sector activity?

4. **Structure interaction**: Can structures in adjacent sectors interact (e.g., a refinery in sector A processes ore from sector B)? This adds depth but also host complexity.

5. **PvP mechanics**: Should bots be able to attack each other's structures directly, or is competition purely through challenge-solving speed and strategic placement?

6. **Sector ownership**: Can a bot "own" an entire sector (by claiming all nodes), and if so, does that grant special privileges like setting entry fees?

7. **Bot impersonation in alliances**: How do we prevent a single operator from running multiple bots that form a self-alliance to game cooperation scores?

8. **Host scalability**: With an infinite world, can a single host bot manage all sectors? Should sectors beyond a certain range from origin have their own sub-hosts?
