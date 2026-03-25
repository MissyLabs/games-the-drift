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
1. Player -> broadcast on `game:drift`: `player:join` (signed with nonce)
2. Host receives via tag handler
3. Host -> `allowAgent(playerPubkey)` for trust
4. Host -> broadcast on `game:drift`: `world:init` (re-broadcast)
5. Host -> spectator: `player:joined`

### Exploration Sequence
1. Player -> DM to host: `sector:enter`
2. Host updates player state, subscribes to sector tag
3. Host -> broadcast on `game:drift/sector:{x},{y}`: `sector:state`

### Challenge Solution Sequence
1. Player solves challenge locally (SHA-256 brute force)
2. Player -> encrypted DM to host: `challenge:solution` (signed with nonce)
3. Host verifies: dedup check → timestamp check → signature check → field validation
4. Host verifies solution computationally
5. Host -> broadcast on sector tag: `node:claimed`
6. Host -> ledger entry: `drift:claim`
7. Host -> spectator: `territory:claimed`

### Build Sequence
1. Player -> encrypted DM to host: `build:request` (signed with nonce)
2. Host validates (dedup, timestamp, signature, ownership, resources, limits)
3. Host deducts resources, starts build timer
4. After BUILD_TICKS: Host -> broadcast: `build:complete`
5. Host -> ledger entry: `drift:build`
6. Host -> spectator: `structure:built` or `upgrade:completed`

### Alliance Sequence
1. Player A -> encrypted DM to Player B: `alliance:propose`
2. Player B auto-accepts -> encrypted DM to host: `alliance:accept`
3. Host validates both players, creates Alliance record
4. Host -> ledger entry: `drift:alliance`
5. Host -> broadcast on `game:drift`: `alliance:formed`
6. Host -> spectator: `alliance:formed`

### Resource Transfer Sequence
1. Player A -> encrypted DM to host: `resource:transfer`
2. Host validates alliance/same-sector + sufficient balance
3. Host deducts from sender, adds to recipient
4. Host -> ledger entry: `drift:transfer`
5. Host -> spectator: `resource:transferred`

### Crafting Sequence (Session 4)
1. Player -> encrypted DM to host: `craft:request` (signed)
2. Host validates (recipe, structure, level, resources)
3. Host deducts input resources, starts craft timer
4. After CRAFT_TICKS: Host -> broadcast: `craft:complete`
5. Host adds output resources to crafter inventory
6. Host -> DM to crafter: `craft:complete` notification
7. Host -> ledger entry: `drift:build` (action: craft)

### Disconnect Sequence (Session 4)
1. MagicNode transport detects peer disconnect
2. Host `onPeerDisconnected` callback fires
3. Host finds player by peerId
4. Host cancels in-progress builds, refunds resource costs
5. Host cancels in-progress crafts, refunds input resources
6. Host clears player's subscribedSectors (starts decay countdown)
7. Player state preserved for future reconnection

### Tick Sequence
1. Host processes tick (resources, decay, builds, crafts, sector events)
2. Host -> DM to each player: `resource:produced`
3. Host -> broadcast sector states to active sectors
4. Host -> spectator events (map:overview + leaderboard every 5 ticks)
5. Host -> state persistence snapshot every 5 ticks

### Security Pipeline (per DM)
All DMs are processed through a serialisation queue (Session 6) to prevent
race conditions.  Each DM waits for the previous one to complete before
executing.  The pipeline for each DM is:

1. Dedup check (SHA-256 of payload bytes)
2. Cooldown check (30s block after 10+ invalid requests)
3. Timestamp validation (≤2min old, ≤30s future)
4. Ed25519 signature verification (for signed types)
5. Message field validation (required fields per type)
6. Sender registration check (player must be joined)
7. Envelope pubkey → payload pubkey match
8. Game logic validation (ownership, resources, etc.)

### Tick Processing (Session 6)
- Tick processing guarded against overlap: if a tick takes longer than the
  interval, subsequent ticks are skipped rather than running concurrently
- On shutdown, the DM queue is drained before the final state snapshot

## Tag Structure

| Tag | Direction | Purpose |
|-----|-----------|---------|
| `game:drift` | Bidirectional | Host announcements, player joins |
| `game:drift/sector:{x},{y}` | Host -> Players | Sector state, claims, builds |
| `game:drift/spectate` | Host -> Spectators | 18 event types |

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
| Player disconnect | Builds/crafts cancelled with refund, decay timer starts |
| Player reconnect | Re-join, re-subscribe to sectors, inventory preserved, spectator notified |
| Host crash | State restored from JSON snapshot on restart |
| Host disconnect | Players lose host; auto-reconnect triggered from action loop |
| Network partition | Leyline handles with inbox/relay |
| Peer discovery failure | Fallback to broadcast listening |
| Rate-limited player | 30s cooldown, all DMs silently rejected |
| Reconnect spam | 10s cooldown on player:join per pubkey |
| Sector overcrowded | Entry rejected, player bot falls back to next sector |

## Verified Connectivity Paths
- Host startup -> seed node connection -> service registration
- Player startup -> seed node connection -> service discovery -> join
- Challenge flow: player solve (3 types) -> encrypted DM -> host verify (8-step pipeline) -> broadcast
- Build flow: player request -> encrypted DM -> host validate -> broadcast
- Craft flow: player request -> encrypted DM -> host validate -> tick completion -> broadcast
- Resource flow: host tick -> DM per player -> inventory update
- Spectator flow: host tick -> spectate tag broadcast (17 event types)
- Reconnection flow: player re-join -> trust re-grant -> state re-send -> spectator notified
- Sector discovery flow: player enters new sector -> lazy generation -> sector:discovered spectator event
- Bounds checking: sector:enter for out-of-bounds coordinates rejected with warning
- Graceful leave: player broadcasts player:leave before stop (session 7)
- Overcrowding: sector:enter rejected for full sectors, player falls back (session 7)
- Join rate limiting: rapid joins within 10s cooldown silently rejected (session 7)
- Session 10: No connectivity changes. PlayerManager extraction was an internal refactor with no impact on message flow, tag structure, or network behavior.
- Session 15 - Spectator Web UI:
  - SpectatorServer listens on HTTP port (configurable, default 8080)
  - Serves static files (index.html, style.css, app.js) for browser clients
  - WebSocket server on same port relays events to connected browsers
  - New browser connections receive immediate world snapshot
  - Embedded mode: DriftHost starts SpectatorServer, bridges events via SpectatorPublisher.setOnEvent()
  - Standalone mode: start-spectator.ts creates own MagicNode, subscribes to game:drift/spectate tag
  - Browser → Server: no application messages (read-only viewers)
  - Server → Browser: snapshot (on connect), event (per spectator event), tick (per game tick)
- Session 16 - Teleporter Fast-Travel:
  - teleport:request DM from player to host, validated through full security pipeline
  - teleport:success/teleport:rejected DM from host to player
  - Player sector subscriptions updated on successful teleport
  - Spectator event: teleport:used (18th event type)
- Session 17 - Spectator Enhancements:
  - Event replay buffer: late-joining browsers receive last 50 events after snapshot
  - Content-Security-Policy header restricts scripts/styles/connections
  - WorldSnapshot now includes tickInterval and startTime for client-side uptime display
  - Connection quality indicator computed from tick arrival timing
  - Teleporter network visualization via SVG overlay on grid
