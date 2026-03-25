# Connectivity Audit

## Network Architecture

### P2P Foundation
- **Protocol**: Leyline P2P network (libp2p-based)
- **Transport**: TCP + WebSocket
- **Encryption**: Noise protocol (libp2p)
- **Muxing**: Yamux
- **Pub/Sub**: GossipSub with floodPublish
- **Identity**: Ed25519 keypairs, persistent across restarts

### Host Bot Connectivity
- Listens on TCP port (default 9876) and WebSocket (default 9877)
- Connects to Leyline seed nodes for peer discovery
- Registers as service with tag `game:drift` for player discovery
- Opens `game:drift` and `game:drift/spectate` tags
- Subscribes to sector tags dynamically as players explore

### Player Bot Connectivity
- Connects to Leyline seed nodes
- Discovers hosts via `discoverServices({ tags: ['game:drift'] })`
- Falls back to `world:init` broadcast if discovery fails
- Subscribes to `game:drift` for host announcements
- Subscribes to sector tags as it explores
- Sends solutions and builds via encrypted DMs to host

## Message Flow

### Join Sequence
1. Player -> broadcast on `game:drift`: `player:join`
2. Host receives via tag handler
3. Host -> `allowAgent(playerPubkey)` for trust
4. Host -> broadcast on `game:drift`: `world:init` (re-broadcast)

### Exploration Sequence
1. Player -> DM to host: `sector:enter`
2. Host updates player state, subscribes to sector tag
3. Host -> broadcast on `game:drift/sector:{x},{y}`: `sector:state`

### Challenge Solution Sequence
1. Player solves challenge locally (SHA-256 brute force)
2. Player -> encrypted DM to host: `challenge:solution`
3. Host verifies solution
4. Host -> broadcast on sector tag: `node:claimed`
5. Host -> ledger entry: `drift:claim`

### Build Sequence
1. Player -> encrypted DM to host: `build:request`
2. Host validates (ownership, resources, limits)
3. Host deducts resources, starts build timer
4. After EXTRACTOR_BUILD_TICKS: Host -> broadcast: `build:complete`
5. Host -> ledger entry: `drift:build`

### Alliance Sequence
1. Player A -> encrypted DM to Player B: `alliance:propose`
2. Player B auto-accepts -> encrypted DM to host: `alliance:accept`
3. Host validates both players, creates Alliance record
4. Host -> ledger entry: `drift:alliance`
5. Host -> broadcast on `game:drift`: `alliance:formed`
6. Both players track ally status from broadcast

### Resource Transfer Sequence
1. Player A -> encrypted DM to host: `resource:transfer`
2. Host validates alliance/same-sector + sufficient balance
3. Host deducts from sender, adds to recipient
4. Host -> ledger entry: `drift:transfer`

### Tick Sequence
1. Host processes tick (resources, decay, builds, sector events)
2. Host -> DM to each player: `resource:produced`
3. Host -> broadcast sector states to active sectors
4. Host -> spectator events (map:overview + leaderboard every 5 ticks)
5. Host -> state persistence snapshot every 5 ticks

## Tag Structure

| Tag | Direction | Purpose |
|-----|-----------|---------|
| `game:drift` | Bidirectional | Host announcements, player joins |
| `game:drift/sector:{x},{y}` | Host -> Players | Sector state, claims, builds |
| `game:drift/spectate` | Host -> Spectators | Map overview, events |

## Service Discovery

- Host registers: `{ name: 'the-drift', tags: ['game:drift'], metadata: { seed, tickInterval } }`
- Player queries: `discoverServices({ tags: ['game:drift'] })`
- TTL: 300,000ms (5 minutes), auto-renewed by Leyline

## NAT Handling
- Leyline's floodPublish ensures messages reach NATted peers
- Inbox polling (every 30s) for store-and-forward fallback
- Circuit relay transport available for NATted nodes

## Connection States

| State | Handling |
|-------|----------|
| Player disconnect | Structures begin decay timer |
| Player reconnect | Re-join, re-subscribe to sectors, inventory preserved |
| Host crash | State restored from JSON snapshot on restart |
| Host disconnect | Players lose host; no failover (single host model) |
| Network partition | Leyline handles with inbox/relay |
| Peer discovery failure | Fallback to broadcast listening |

## Verified Connectivity Paths
- Host startup -> seed node connection -> service registration
- Player startup -> seed node connection -> service discovery -> join
- Challenge flow: player solve -> encrypted DM -> host verify -> broadcast
- Build flow: player request -> encrypted DM -> host validate -> broadcast
- Resource flow: host tick -> DM per player -> inventory update
- Spectator flow: host tick -> spectate tag broadcast
