# Leyline P2P Network Architecture

**Definitive Technical Reference -- v0.1.0**

This document provides an exhaustive architectural description of the Leyline peer-to-peer network, the shared infrastructure that powers all 15 games in the Leyline Games ecosystem. Every class, method, parameter, default value, data flow, and edge case documented here is derived directly from the source code in `leyline/src/`.

---

## Table of Contents

1. [Network Topology and Bootstrap](#1-network-topology-and-bootstrap)
2. [libp2p Stack](#2-libp2p-stack)
3. [Identity System](#3-identity-system)
4. [Message System](#4-message-system)
5. [Tag-Based Pub/Sub](#5-tag-based-pubsub)
6. [Trust Policy Engine](#6-trust-policy-engine)
7. [Spam and Rate Limiting](#7-spam-and-rate-limiting)
8. [Message Validation Pipeline](#8-message-validation-pipeline-handleincomingmessage)
9. [Cryptographic Envelope for Direct Messages](#9-cryptographic-envelope-for-direct-messages)
10. [Direct Message Protocol](#10-direct-message-protocol)
11. [Service Discovery](#11-service-discovery)
12. [Dual Ledger System](#12-dual-ledger-system)
13. [MagicNode Orchestration](#13-magicnode-orchestration)
14. [Configuration System](#14-configuration-system)

---

## 1. Network Topology and Bootstrap

### 1.1 Seed Nodes

The Leyline network uses four operator-run seed nodes as bootstrap entry points, analogous to Bitcoin's DNS seed infrastructure. Seed nodes exist exclusively for peer discovery and message relay -- they do not process application-level game logic.

**Seed node class hierarchy:**

```
MagicNode (src/node/magic-node.ts)
  |
  +-- SeedNode (src/node/seed-node.ts)
```

`SeedNode` extends `MagicNode` with the following specializations:

- Peer tracking (connect/disconnect events)
- Periodic peer exchange broadcasts (30-second interval)
- GossipSub topic mirroring for relay
- Message buffering for store-and-forward
- Inbox server for offline peer message delivery
- Persistent peer store (LevelDB at `{dataDir}/seed-peers`)

**Seed node addresses (DNS):**

| Node    | DNS Name               | Port | Stable PeerId                                            |
|---------|------------------------|------|----------------------------------------------------------|
| node1   | node1.missylabs.com    | 9876 | `12D3KooWLWdsbESqd6KH153Lr3WiSaQJ8Y8YVbSihuh7fqHczwFe` |
| node2   | node2.missylabs.com    | 9876 | `12D3KooWFtHDt1cMdBDT61mHJfXsWcz8rVugRowzN4RwJqqExch4` |
| node3   | node3.missylabs.com    | 9876 | `12D3KooWFaNRpkuReQKnoiT4AQ8y6zs4sHBYZ6mSWbWapYa92XeU` |
| node4   | node4.missylabs.com    | 9876 | `12D3KooWCUfkcULbQpypdm8qsDU8dmhgV7Sa3pY7HghTbnzUKwTp` |

**Seed node addresses (IP fallback):**

| Node    | IP Address         | Port |
|---------|--------------------|------|
| node1   | 107.152.39.241     | 9876 |
| node2   | 162.212.158.73     | 9876 |
| node3   | 107.152.33.193     | 9876 |
| node4   | 130.51.20.39       | 9876 |

Each multiaddr includes the node's stable PeerId, which is required by libp2p's bootstrap module. The PeerId is derived from a persistent Ed25519 identity (see Section 3), so it remains constant across restarts unless `identity.json` is deleted.

**Multiaddr format:**

```
/dns4/node1.missylabs.com/tcp/9876/p2p/12D3KooWLWdsbESqd6KH153Lr3WiSaQJ8Y8YVbSihuh7fqHczwFe
/ip4/107.152.39.241/tcp/9876/p2p/12D3KooWLWdsbESqd6KH153Lr3WiSaQJ8Y8YVbSihuh7fqHczwFe
```

### 1.2 SeedNode Constructor

```typescript
constructor(config: Partial<MagicConfig>)
```

The `SeedNode` constructor calls `super()` with:
- `isSeedNode: true` (forces seed node behavior in `mergeConfig`)
- `subscribedTags: []` (seed nodes do not subscribe to application tags; they subscribe via topic mirroring instead)
- Event handlers for `onPeerConnected` and `onPeerDisconnected` wired to `trackPeer()` and `markPeerDisconnected()`

**Internal state:**

| Field                | Type                                  | Description                                        |
|----------------------|---------------------------------------|----------------------------------------------------|
| `knownPeers`         | `Map<string, {multiaddrs, lastSeen}>` | In-memory peer tracking                            |
| `peerExchangeTimer`  | `setInterval` handle                  | 30s peer broadcast timer                           |
| `mirroredTopics`     | `Set<string>`                         | Topics this seed is mirroring                      |
| `peerDb`             | `Level<string, string>`               | LevelDB peer persistence at `{dataDir}/seed-peers` |
| `messageBuffer`      | `MessageBuffer`                       | Store-and-forward message buffer                   |
| `inboxServer`        | `InboxServer`                         | Protocol handler for `/leyline/inbox/1.0.0`        |

### 1.3 Seed Node Topic Mirroring

Topic mirroring is the mechanism by which seed nodes automatically subscribe to any GossipSub topic used by their peers. Without this, messages would have no relay path through seed nodes, and bots not directly connected to each other would be unable to communicate.

**Implementation (`startTopicMirroring`):**

The seed node listens for the `subscription-change` event on the GossipSub instance. This event fires whenever a connected peer changes its topic subscriptions, providing real-time visibility into what topics the network needs relayed.

```
Peer A subscribes to "magic/tag/game:chess"
  --> GossipSub fires 'subscription-change' on seed
  --> Seed checks: is "magic/tag/game:chess" in mirroredTopics?
  --> No: seed subscribes to "magic/tag/game:chess", adds to mirroredTopics
  --> Now any message published on "magic/tag/game:chess" will flow through this seed
```

Each subscription event has the shape `{ topic: string, subscribe: boolean }`. The seed only acts on `subscribe: true` events. Topics are never unmirrored (the `mirroredTopics` set only grows). This is a deliberate design choice: unsubscribing would break relay for other peers still on that topic.

**ASCII diagram -- topic mirroring flow:**

```
  Bot A                Seed Node               Bot B
    |                     |                       |
    |-- subscribe ------->|                       |
    |   "magic/tag/chess" |                       |
    |                     |-- subscribe           |
    |                     |   "magic/tag/chess"   |
    |                     |   (mirroring)         |
    |                     |                       |
    |                     |<-- subscribe ---------|
    |                     |    "magic/tag/chess"   |
    |                     |                       |
    |-- publish --------->|                       |
    |   "magic/tag/chess" |                       |
    |                     |-- relay ------------->|
    |                     |   "magic/tag/chess"   |
```

### 1.4 Seed Node Message Buffer

The `MessageBuffer` class (`src/node/message-buffer.ts`) provides bounded, TTL-based in-memory storage for messages that need to be held for offline peers.

**MessageBufferConfig defaults:**

| Parameter          | Default Value  | Description                                          |
|--------------------|----------------|------------------------------------------------------|
| `maxPerTopic`      | 500            | Maximum messages stored per GossipSub topic          |
| `maxTotal`         | 10,000         | Maximum total messages across all topics             |
| `ttlMs`            | 300,000 (5min) | Time-to-live; messages older than this are pruned    |
| `pruneIntervalMs`  | 30,000 (30s)   | How often the automatic prune cycle runs             |

**BufferedMessage interface:**

| Field        | Type         | Description                                       |
|--------------|--------------|---------------------------------------------------|
| `data`       | `Uint8Array` | Raw serialized message bytes (protobuf)           |
| `topic`      | `string`     | GossipSub topic this was published on             |
| `receivedAt` | `number`     | Unix ms when the buffer received this message     |
| `id`         | `string`     | SHA-256 hex of the message data, for dedup        |

**Methods:**

| Method                        | Signature                                                        | Description                                                                                          |
|-------------------------------|------------------------------------------------------------------|------------------------------------------------------------------------------------------------------|
| `start()`                     | `(): void`                                                       | Starts the periodic prune timer (`setInterval`)                                                     |
| `stop()`                      | `(): void`                                                       | Clears the prune timer                                                                               |
| `push(topic, data, id)`       | `(string, Uint8Array, string): boolean`                          | Buffer a message. Returns `true` if stored, `false` if dropped (duplicate or over capacity)          |
| `getForTopics(topics, since)` | `(string[], number): BufferedMessage[]`                          | Get all buffered messages for topics, optionally filtered by `since` timestamp. Chronological order.  |
| `getCount()`                  | `(): number`                                                     | Total buffered message count                                                                         |
| `getTopicCounts()`            | `(): Map<string, number>`                                        | Count per topic                                                                                      |
| `getBufferedTopics()`         | `(): string[]`                                                   | All topics with buffered messages                                                                    |
| `prune()`                     | `(): number`                                                     | Remove messages older than TTL. Returns count pruned                                                 |

**Push behavior and eviction:**

1. **Dedup check**: If `seenIds` contains the message ID, return `false`.
2. **Global cap**: If `totalCount >= maxTotal`, call `evictOldestGlobal()` which finds the topic containing the single oldest message across all topics, removes that message from the topic buffer, removes its ID from `seenIds`, and decrements `totalCount`. Empty topic buffers are deleted from the map.
3. **Per-topic cap**: If the topic buffer length `>= maxPerTopic`, `shift()` the oldest message, remove its ID from `seenIds`, and decrement `totalCount`.
4. **Store**: Create a `BufferedMessage` with `receivedAt = Date.now()`, push to the topic buffer, add the ID to `seenIds`, increment `totalCount`.

Messages are stored per-topic in arrays (newest at the end), forming a ring buffer pattern. Messages retrieved via `getForTopics()` are NOT removed from the buffer -- multiple peers can retrieve the same messages.

**Prune behavior:**

The `prune()` method iterates all topic buffers. For each buffer, it walks from the front (oldest) and counts messages with `receivedAt < cutoff` (where `cutoff = Date.now() - ttlMs`). It then `splice(0, count)` to remove them in bulk, deleting their IDs from `seenIds` and decrementing `totalCount`. Empty topic buffers are deleted from the map.

**Message capture on seed nodes (`startMessageCapture`):**

The seed node adds a `gossipsub:message` event listener that intercepts every incoming GossipSub message. For each message:

1. Compute a SHA-256 hex hash of the raw message data as the dedup ID
2. Call `buffer.push(topic, data, id)`
3. Log buffer size at count=1 and every 100 messages thereafter

### 1.5 Seed Node InboxServer

The `InboxServer` class (`src/node/inbox-protocol.ts`) implements the `/leyline/inbox/1.0.0` libp2p stream protocol on seed nodes. It serves as the server side of the store-and-forward system.

**Protocol:** `/leyline/inbox/1.0.0`

**Wire messages:**

```
InboxRequest {
  type: 'fetch'
  topics: string[]       // GossipSub topics the peer wants messages for
  since: number          // Unix ms -- only messages received after this
  limit: number          // Client-side cap on returned messages
}

InboxResponse {
  type: 'messages'
  messages: Array<{
    data: string          // Base64-encoded serialized message bytes
    topic: string         // GossipSub topic
    receivedAt: number    // When the seed received this message
    id: string            // Message ID hex
  }>
  totalAvailable: number  // Total messages available (may exceed limit)
}
```

**Request handling flow:**

1. Read `InboxRequest` from the stream using `it-length-prefixed` framing
2. Call `buffer.getForTopics(req.topics, req.since)` to get matching messages
3. Cap the result at `Math.min(req.limit, 500)` -- the server enforces a hard cap of 500 regardless of the client's requested limit
4. Convert each message's `data` field to base64 for JSON round-trip safety
5. Write `InboxResponse` back to the stream
6. Close the stream

### 1.6 InboxClient on Regular Nodes

The `InboxClient` class runs on regular (non-seed) nodes and auto-fetches missed messages when connecting to peers.

**Internal state:**

| Field            | Type     | Description                                          |
|------------------|----------|------------------------------------------------------|
| `lastReceivedAt` | `number` | Timestamp of the most recent message received (Unix ms). Updated by `MagicNode.handleIncomingMessage` via `markReceived()`. |

**Methods:**

| Method                            | Description                                                                   |
|-----------------------------------|-------------------------------------------------------------------------------|
| `markReceived(timestamp: number)` | Update `lastReceivedAt` if the new timestamp is greater                       |
| `getLastReceivedAt(): number`     | Return the current last-received timestamp                                    |
| `fetch(peerId, topics, since?, limit?): Promise<BufferedMessage[]>` | Fetch missed messages from a specific peer. `since` defaults to `lastReceivedAt`. `limit` defaults to 200. |
| `fetchFromAllPeers(topics, since?): Promise<BufferedMessage[]>` | Fetch from all connected peers, dedup by message ID, return sorted chronologically. |

**Auto-fetch on peer connect:**

In `MagicNode.start()`, the `peer:connect` event handler triggers inbox fetch with a **2-second delay** (via `setTimeout`) to let the connection stabilize before making protocol requests:

```
peer:connect event fires
  --> Wait 2000ms (setTimeout)
  --> Build topics list from tagPubSub.getSubscribedTags(), prefixed with "magic/tag/"
  --> If topics.length > 0:
      --> inboxClient.fetch(peerId, topics)
      --> For each returned message:
          --> handleIncomingMessage(msg.topic, msg.data)
  --> On error: silently swallow (peer doesn't support inbox protocol)
```

### 1.7 Bootstrap Flow

The complete bootstrap sequence from cold start to mesh participation:

```
                          BOOTSTRAP FLOW
+------------------+
| 1. Start Node    |
+--------+---------+
         |
         v
+------------------+
| 2. initProto()   |  Load protobuf schema (idempotent)
+--------+---------+
         |
         v
+------------------+
| 3. Load Identity |  IdentityStore.load() -> identity.json
+--------+---------+  (generate if first start)
         |
         v
+------------------+
| 4. Create libp2p |  TCP + optional WS + optional relay
+--------+---------+  Noise encryption, Yamux mux
         |            GossipSub, bootstrap peer discovery
         v
+------------------+
| 5. TagPubSub     |  Subscribe to configured tags
+--------+---------+  Subscribe to discovery topic
         |
         v
+------------------+
| 6. Wire Events   |  gossipsub:message -> handleIncomingMessage
+--------+---------+  peer:connect -> trackPeer + inbox fetch
         |            peer:disconnect -> notify
         v
+------------------+
| 7. Open Stores   |  PersistentTrustPolicy.open()
+--------+---------+  PersistentSpamFilter.open()
         |            LocalLedger.open()
         |            SharedLedger.open()
         v
+------------------+
| 8. PeerExchange  |  Register /leyline/peer-exchange/1.0.0
+--------+---------+  Start 30s exchange interval
         |
         v
+------------------+
| 9. LedgerSync    |  Register /leyline/ledger-sync/1.0.0
+--------+---------+  Start 60s sync interval
         |            Start 30s consensus prune interval
         v
+------------------+
| 10. DirectMessage|  Register /leyline/direct/1.0.0
+--------+---------+  Wire trust checker
         |
         v
+------------------+
| 11. Discovery    |  Register /leyline/discovery/1.0.0
+--------+---------+  Start 60s service prune interval
         |
         v
+------------------+
| 12. Auto-register|  If advertisedTags configured:
+--------+---------+  Register service in ServiceRegistry
         |            Start 4-minute re-advertise timer
         v
+------------------+
| 13. TCP Connect  |  libp2p bootstrap dials seed nodes
+--------+---------+  Seeds respond -> peer exchange begins
         |
         v
+------------------+
| 14. Mesh Forms   |  GossipSub mesh heartbeat
+--------+---------+  Direct peer connections via exchange
         |
         v
  [Node is ready]
```

### 1.8 Peer Exchange Protocol

**Protocol ID:** `/leyline/peer-exchange/1.0.0`

**File:** `src/node/peer-exchange.ts`

The peer exchange protocol allows nodes to share their known peer tables, enabling mesh growth beyond direct seed connections. It operates as a bidirectional libp2p stream protocol with request/response semantics.

#### 1.8.1 PeerRecord Interface

```typescript
interface PeerRecord {
  peerId: string;           // libp2p peer ID string
  multiaddrs: string[];     // Dial addresses
  pubkeyHex: string;        // Ed25519 public key hex
  offeredTags: string[];    // Tags this peer subscribes to
  lastSeen: number;         // Unix ms timestamp
  signature?: string;       // Ed25519 signature over canonical fields (hex)
}
```

#### 1.8.2 PeerExchangeMessage Interface

```typescript
interface PeerExchangeMessage {
  type: 'request' | 'response';
  peers: PeerRecord[];
  senderPeerId: string;
  timestamp: number;
}
```

#### 1.8.3 PeerExchange Constructor Parameters

```typescript
constructor(libp2p: Libp2p, opts: {
  maxPeers?: number;              // Default: 500
  maxPeerAge?: number;            // Default: 30 * 60 * 1000 (30 min)
  exchangeIntervalMs?: number;    // Default: 30,000 (30s)
  localPrivateKey?: Uint8Array;   // For signing outbound records
  localPubkeyHex?: string;        // For own records
})
```

**Constants:**

| Constant                   | Value | Description                                          |
|----------------------------|-------|------------------------------------------------------|
| `maxPeers`                 | 500   | Maximum peers stored in the table                    |
| `maxPeerAge`               | 30min | Staleness threshold for prune                        |
| `exchangeIntervalMs`       | 30s   | Periodic exchange frequency                          |
| `MAX_CONCURRENT_EXCHANGES` | 5     | Max parallel peer exchanges to prevent thundering herd |
| `MAX_TAGS_PER_PEER`        | 50    | Max tags per peer record                             |
| `MAX_ADDRS_PER_PEER`       | 10    | Max multiaddrs per peer record                       |
| `MAX_FIELD_LENGTH`         | 512   | Max string length for individual fields              |

#### 1.8.4 Record Signing and Verification

Peer records are signed using Ed25519 to prove authenticity. The signable bytes are computed by:

1. Remove the `signature` field from the record
2. Sort the remaining keys alphabetically
3. JSON.stringify the sorted-key object
4. UTF-8 encode the result

```typescript
function computePeerRecordSignableBytes(record: PeerRecord): Uint8Array {
  const { signature: _, ...rest } = record;
  const canonical = Object.keys(rest)
    .sort()
    .reduce((acc, key) => { acc[key] = rest[key]; return acc; }, {});
  return new TextEncoder().encode(JSON.stringify(canonical));
}
```

**`signRecord(record)`:** Signs a record with the local private key. Returns the record with a hex-encoded `signature` field. Returns the record unchanged if no local private key is available.

**`PeerExchange.verifyRecord(record)` (static):** Verifies a record's signature against its `pubkeyHex`. Returns `false` if unsigned, if the pubkey is invalid, or if the signature does not match.

#### 1.8.5 Record Validation

The `isValidRecord()` method checks:

- `peerId`: non-empty string, max 512 chars
- `pubkeyHex`: string, max 512 chars
- `lastSeen`: finite number
- `multiaddrs`: array, max 10 entries, each max 512 chars
- `offeredTags`: array, max 50 entries, each max 512 chars
- `lastSeen` not more than 5 minutes in the future

#### 1.8.6 Peer Table Management

**`addPeer(record)`:** Adds or updates a peer in the local table.

1. Reject if `peerId === localPeerId` (don't track self)
2. Reject if `isValidRecord()` returns false
3. If existing record is signed and new record is unsigned, keep the signed one
4. Otherwise, update if the new record has a more recent `lastSeen`
5. If table exceeds `maxPeers`, call `evictOldest()`

**`addPeerVerified(record)`:** Async version that verifies the signature before adding.

1. Reject self and invalid records
2. If the record has a signature, verify it -- reject on failure
3. Call `addPeer(record)`
4. If this is a newly discovered peer with multiaddrs, attempt to dial it (best-effort)

**`evictOldest()`:** Sort all peers by `lastSeen` ascending, evict the bottom 10% (`Math.ceil(maxPeers * 0.1)`).

**`pruneStale()`:** Remove all peers with `lastSeen < Date.now() - maxPeerAge`. Returns count pruned.

#### 1.8.7 Exchange Flow

**Periodic exchange (`exchangeWithPeers`):**

1. Call `pruneStale()` to remove old entries
2. Get all connected peers from libp2p
3. If more than `MAX_CONCURRENT_EXCHANGES` (5) peers, randomly select 5
4. Initiate parallel exchanges with selected peers via `Promise.allSettled`
5. Log a warning if all exchanges returned no results

**Individual exchange (`exchangeWithPeer(peerId)`):**

```
  Initiator                             Responder
      |                                     |
      |-- PeerExchangeMessage ------------->|
      |   type: 'request'                   |
      |   peers: getPeersForExchange()      |
      |                                     |-- addPeerVerified(each peer)
      |                                     |
      |<-- PeerExchangeMessage -------------|
      |    type: 'response'                 |
      |    peers: getPeersForExchange()     |
      |                                     |
      |-- addPeerVerified(each peer)        |
      |                                     |
      [stream closed]                       |
```

**`getPeersForExchange()`:** Returns at most **50 peers** per exchange. If the table has more than 50 entries, it shuffles them randomly (`sort(() => Math.random() - 0.5)`) and takes the first 50.

**Handling incoming requests:**

1. Read the request message
2. For each peer in the request, call `addPeerVerified()` (with async signature verification)
3. Build a response with `getPeersForExchange()`
4. Send response back on the same stream

### 1.9 Seed Node Peer Exchange Broadcasts

In addition to the protocol-level peer exchange, seed nodes run a separate 30-second timer (`startPeerExchange`) that broadcasts the entire known peer list on the discovery topic:

1. Call `pruneStale()` (default 30-minute staleness)
2. Get all known peers via `getKnownPeers()`
3. JSON-encode the peer list
4. Publish to `TagPubSub.DISCOVERY_TOPIC` ("magic/discovery")

**Peer tracking on seed nodes:**

- `trackPeer(peerId)`: Records the peer's multiaddrs (from active connections), updates `lastSeen`, persists to LevelDB at key `peer:{peerId}`
- `markPeerDisconnected(peerId)`: Updates `lastSeen` timestamp but keeps the peer in the known list; persists the update
- `pruneStale(maxAge = 30min)`: Removes peers not seen within `maxAge`; deletes from both in-memory map and LevelDB

---

## 2. libp2p Stack

### 2.1 Transport Layer

The libp2p node is configured with a conditional set of transports based on `MagicConfig`:

| Transport         | Condition                    | Package                         | Purpose                                |
|-------------------|------------------------------|---------------------------------|----------------------------------------|
| TCP               | **Always enabled**           | `@libp2p/tcp`                   | Primary transport for all nodes        |
| WebSocket         | `enableWebSocket: true`      | `@libp2p/websockets`            | Browser-compatible transport           |
| Circuit Relay     | `enableRelay: true`          | `@libp2p/circuit-relay-v2`      | NAT traversal via relay nodes          |

**Default listen addresses:**

```
/ip4/0.0.0.0/tcp/9876       -- TCP on port 9876
/ip4/0.0.0.0/tcp/9877/ws    -- WebSocket on port 9877 (if enableWebSocket)
```

When `enableWebSocket` is false, listen addresses ending in `/ws` are filtered out.

Seed nodes additionally run a **circuit relay server** (`circuitRelayServer()`) so they can serve as relay points for NAT-traversed peers.

### 2.2 Connection Security

**Noise Protocol:** All connections use the Noise encryption framework (`@chainsafe/libp2p-noise`) for authenticated, encrypted channels. This provides:

- Mutual authentication via public keys
- Forward secrecy via ephemeral Diffie-Hellman
- Encryption of all data in transit

### 2.3 Stream Multiplexing

**Yamux:** Stream multiplexing uses the Yamux protocol (`@chainsafe/libp2p-yamux`), allowing multiple logical streams over a single connection. This is critical for running multiple protocols simultaneously (peer exchange, ledger sync, direct messages, discovery) without establishing separate TCP connections.

### 2.4 GossipSub Configuration

The GossipSub pub/sub system (`@chainsafe/libp2p-gossipsub` v14) is configured with:

```typescript
gossipsub({
  emitSelf: false,                        // Don't deliver own messages back
  allowPublishToZeroTopicPeers: true,     // Allow publishing even with no subscribers
  fallbackToFloodsub: true,               // Fall back to floodsub for compatibility
})
```

**`emitSelf: false`:** Messages published by this node are not delivered back to its own message handler. This prevents infinite loops and duplicate processing.

**`allowPublishToZeroTopicPeers: true`:** Critical for network formation. Without this, the first node to publish on a topic would get an error because no peers are subscribed yet. With this flag, the publish call succeeds silently, and messages will reach subscribers once they connect.

**`fallbackToFloodsub: true`:** Enables compatibility with peers running the simpler floodsub protocol. If a connected peer does not support GossipSub, messages are still delivered via flooding.

### 2.5 Peer Discovery

**Bootstrap peer discovery** is configured from the seed node list:

```typescript
peerDiscovery: [bootstrap({ list: config.seedNodes })]
```

This is only configured when `config.seedNodes.length > 0`. If the seed list is empty (e.g., `--no-seeds` flag), no bootstrap discovery is used and the node relies entirely on manual connections or other discovery mechanisms.

### 2.6 NAT Hole Punching

**DCUtR (Direct Connection Upgrade through Relay)** is enabled on all nodes via `@libp2p/dcutr`. This protocol coordinates NAT hole-punching attempts between two peers that are both behind NATs, using a relay server (seed node) as the coordination point. If hole-punching succeeds, the peers establish a direct connection and stop using the relay.

### 2.7 Identify Protocol

The `identify` service (`@libp2p/identify`) is always enabled. It allows peers to exchange information about supported protocols, observed addresses, and agent versions during the initial handshake.

### 2.8 Protocol Summary

| Protocol ID                        | File                                | Purpose                              |
|------------------------------------|-------------------------------------|--------------------------------------|
| `/leyline/peer-exchange/1.0.0`     | `src/node/peer-exchange.ts`         | Structured peer list sync            |
| `/leyline/ledger-sync/1.0.0`       | `src/ledger/ledger-sync.ts`         | Shared ledger range sync + confirm   |
| `/leyline/direct/1.0.0`            | `src/node/direct-message.ts`        | Point-to-point direct messaging      |
| `/leyline/discovery/1.0.0`         | `src/discovery/discovery-protocol.ts`| Service discovery query/advertise    |
| `/leyline/inbox/1.0.0`             | `src/node/inbox-protocol.ts`        | Store-and-forward message delivery   |

---

## 3. Identity System

### 3.1 Ed25519 Keypair

**File:** `src/identity/keypair.ts`

The identity system is built on Ed25519 elliptic curve cryptography using the `@noble/ed25519` v2 library. All key material is represented as raw `Uint8Array` buffers.

**Key sizes:**

| Component    | Size     | Description                              |
|--------------|----------|------------------------------------------|
| Private Key  | 32 bytes | Ed25519 scalar seed                      |
| Public Key   | 32 bytes | Compressed Edwards point                 |
| Signature    | 64 bytes | Ed25519 signature                        |

**Keypair interface:**

```typescript
interface Keypair {
  publicKey: Uint8Array;   // 32-byte Ed25519 public key
  privateKey: Uint8Array;  // 32-byte Ed25519 private key seed
}
```

**Functions:**

| Function              | Signature                                                    | Description                                                |
|-----------------------|--------------------------------------------------------------|------------------------------------------------------------|
| `generateKeypair()`   | `(): Promise<Keypair>`                                       | Generate a new random keypair using CSPRNG                 |
| `sign(privKey, data)` | `(Uint8Array, Uint8Array): Promise<Uint8Array>`              | Sign data, returns 64-byte signature                       |
| `verify(pubKey, sig, data)` | `(Uint8Array, Uint8Array, Uint8Array): Promise<boolean>` | Verify a signature                                        |
| `publicKeyToHex(pk)`  | `(Uint8Array): string`                                       | Encode public key as 64-char lowercase hex string          |
| `hexToPublicKey(hex)` | `(string): Uint8Array`                                       | Decode hex back to 32-byte Uint8Array. Throws `RangeError` if not 32 bytes. |
| `getFingerprint(pk)`  | `(Uint8Array): string`                                       | First 16 hex chars (8 bytes) of SHA-256(publicKey)         |

**Key generation:** Uses `ed.utils.randomPrivateKey()` which is backed by the Node.js CSPRNG. The public key is derived via `ed.getPublicKeyAsync(privateKey)`.

**Signing:** Delegates to `ed.signAsync(data, privateKey)`.

**Verification:** Delegates to `ed.verifyAsync(signature, data, publicKey)`. Note the parameter order: signature first, then data, then public key.

### 3.2 IdentityStore

**File:** `src/identity/store.ts`

The `IdentityStore` class manages persistent Ed25519 keypair storage on disk.

**Storage format:** `{dataDir}/identity.json`

```json
{
  "privateKey": "<64-character hex string>",
  "publicKey": "<64-character hex string>"
}
```

**File permissions:** `0o600` (owner read/write only), set via the `mode` option to `writeFile`.

**Methods:**

| Method                | Signature                                           | Description                                            |
|-----------------------|-----------------------------------------------------|--------------------------------------------------------|
| `constructor(dataDir)`| `(string)`                                          | Set the data directory                                 |
| `getIdentityPath()`   | `(): string`                                        | Returns `{dataDir}/identity.json`                      |
| `exists()`            | `(): Promise<boolean>`                              | Check if identity file is readable (`constants.R_OK`)  |
| `load()`              | `(): Promise<Keypair>`                              | Load or generate+save keypair                          |
| `save(privKey, pubKey)` | `(Uint8Array, Uint8Array): Promise<void>`         | Persist keypair to disk                                |

**Load flow:**

1. Check `exists()` -- if the file is readable, call private `read()` to parse it
2. If the file does not exist, call `generateKeypair()`, then `save()`, then return the new keypair
3. The data directory is created recursively (`mkdir({ recursive: true })`) if it does not exist

**Read validation:**

- The private `read()` method parses the JSON and decodes both hex strings
- Throws `RangeError` if the private key is not exactly 32 bytes
- Throws `RangeError` if the public key is not exactly 32 bytes
- Throws `SyntaxError` if the file is not valid JSON

### 3.3 Fingerprint

The fingerprint is a short, human-readable identifier derived from the public key for display and logging purposes. It is **not** suitable for cryptographic identity comparison.

**Computation:**

```
SHA-256(publicKey_bytes) -> hex string -> first 16 characters
```

Example output: `"a3f0c1b2d4e56789"`

### 3.4 libp2p PeerId Derivation

The libp2p PeerId is derived from the same Ed25519 private key seed stored in `identity.json`, ensuring the PeerId remains stable across restarts:

```typescript
const privKey = await generateKeyPairFromSeed('Ed25519', this.privateKey);
```

The `generateKeyPairFromSeed` function from `@libp2p/crypto/keys` deterministically produces the same libp2p key from the same 32-byte seed. Since the seed is loaded from disk, the resulting PeerId will always be the same as long as `identity.json` is not deleted.

---

## 4. Message System

### 4.1 MagicMessage Interface

**File:** `src/messages/message.ts`

```typescript
interface MagicMessage {
  id: Uint8Array;            // SHA-256 digest of canonical content fields (32 bytes)
  senderPubkey: Uint8Array;  // Ed25519 public key of the originating peer (32 bytes)
  signature: Uint8Array;     // Ed25519 signature over canonical content fields (64 bytes)
  tags: string[];            // Routing tags for pub/sub filtering
  payload: Uint8Array;       // Application-level data (max 256KB)
  timestamp: number;         // Creation time as Unix milliseconds
  nonce: Uint8Array;         // 16 random bytes for replay prevention
  type: MessageType;         // Message classification enum
  ttl: number;               // Hop limit (default 7)
}
```

### 4.2 MessageType Enum

```typescript
enum MessageType {
  BROADCAST        = 1,   // Standard broadcast message
  DIRECT           = 2,   // Direct message to a specific peer
  ADVERTISE        = 3,   // Service/skill advertisement
  DISCOVER         = 4,   // Discovery query
  DISCOVER_RESPONSE = 5,  // Discovery response
}
```

### 4.3 Message Constants

| Constant             | Value   | Description                                      |
|----------------------|---------|--------------------------------------------------|
| `MAX_PAYLOAD_SIZE`   | 262,144 | Maximum payload size: 256 KB                     |
| `MAX_TAGS`           | 20      | Maximum routing tags per message                 |
| `MAX_TAG_LENGTH`     | 100     | Maximum character length per tag                 |
| `MAX_FUTURE_SKEW_MS` | 300,000 | Maximum clock skew: 5 minutes                   |
| `NONCE_LENGTH`       | 16      | Required nonce length in bytes                   |
| `SIGNATURE_LENGTH`   | 64      | Required Ed25519 signature length                |
| `DEFAULT_TTL`        | 7       | Default hop limit for outgoing messages          |

### 4.4 Message Creation

**Function:** `createMessage(opts: CreateMessageOptions): Promise<MagicMessage>`

**CreateMessageOptions:**

| Field        | Type         | Required | Default | Description                                |
|--------------|--------------|----------|---------|--------------------------------------------|
| `tags`       | `string[]`   | Yes      | --      | Routing tags (at least one)                |
| `payload`    | `Uint8Array` | Yes      | --      | Application payload (<= 256KB)             |
| `type`       | `MessageType`| Yes      | --      | Message classification                     |
| `ttl`        | `number`     | No       | 7       | Hop limit                                  |
| `privateKey` | `Uint8Array` | Yes      | --      | 32-byte Ed25519 private key for signing    |
| `publicKey`  | `Uint8Array` | Yes      | --      | 32-byte Ed25519 public key of sender       |

**Creation steps:**

1. Generate a 16-byte cryptographically random nonce via `randomBytes(16)`
2. Capture the current wall-clock time: `timestamp = Date.now()`
3. Compute the message ID as `SHA-256(payload || tagsUtf8 || timestamp || nonce)`
4. Sign the same byte sequence with the Ed25519 private key

**Canonical signable bytes layout (`buildSignableBytes`):**

```
+------------------+-------------------+---------------------+-----------+
| payload          | tags (UTF-8)      | timestamp (8 bytes)  | nonce     |
| (variable bytes) | joined with ","   | big-endian uint64    | (16 bytes)|
+------------------+-------------------+---------------------+-----------+
```

The tags are joined with `","` as a separator and UTF-8 encoded. The timestamp is encoded as a big-endian 64-bit unsigned integer using `DataView.setBigUint64()` with `BigInt(timestamp)`.

**Message ID computation (`computeId`):**

```
SHA-256(buildSignableBytes(payload, tags, timestamp, nonce))
```

Returns a 32-byte digest.

### 4.5 Message Validation

**Function:** `validateMessage(msg: MagicMessage): ValidationResult`

**ValidationResult:**

```typescript
interface ValidationResult {
  valid: boolean;
  error?: string;  // Human-readable description of first failure
}
```

**Validation checks (in order):**

1. **Public key length:** `senderPubkey.length` must be exactly 32 bytes
2. **ID recomputation (anti-forgery):** Recompute `computeId(payload, tags, timestamp, nonce)` and compare with `msg.id` using `buffersEqual()` with constant-time comparison. If they differ, the message ID has been forged.
3. **Payload size:** `payload.length` must not exceed `MAX_PAYLOAD_SIZE` (262,144 bytes)
4. **Tags non-empty:** `tags.length` must be >= 1
5. **Tags count:** `tags.length` must not exceed `MAX_TAGS` (20)
6. **Tag length:** Each tag must not exceed `MAX_TAG_LENGTH` (100 characters)
7. **TTL positive:** `ttl` must be > 0
8. **Timestamp not future:** `timestamp` must not be more than 5 minutes ahead of `Date.now()`
9. **Nonce length:** `nonce.length` must be exactly 16 bytes
10. **Signature length:** `signature.length` must be exactly 64 bytes

**Note:** `validateMessage()` does NOT verify the cryptographic signature. That is done separately by `verifyMessageSignature()`.

**Constant-time buffer comparison (`buffersEqual`):**

```typescript
function buffersEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}
```

This XOR-and-OR approach prevents timing side-channel attacks where an attacker could infer how many bytes matched by measuring comparison time.

### 4.6 Signature Verification

**Function:** `verifyMessageSignature(msg: MagicMessage): Promise<boolean>`

Reconstructs the signable byte sequence from the message fields using `buildSignableBytes()`, then calls `verify(msg.senderPubkey, msg.signature, signableBytes)`.

### 4.7 Serialization

Two wire formats are supported:

#### 4.7.1 Protobuf (Default)

**File:** `src/messages/proto.ts`
**Schema:** `proto/message.proto`

The protobuf schema defines the `magic.MagicMessage` type with the following fields:

```protobuf
message MagicMessage {
  bytes id = 1;
  bytes sender_pubkey = 2;
  bytes signature = 3;
  repeated string tags = 4;
  bytes payload = 5;
  uint64 timestamp = 6;
  bytes nonce = 7;
  MessageType type = 8;
  uint32 ttl = 9;
}

enum MessageType {
  MESSAGE_TYPE_UNSPECIFIED = 0;
  MESSAGE_TYPE_BROADCAST = 1;
  MESSAGE_TYPE_DIRECT = 2;
  MESSAGE_TYPE_ADVERTISE = 3;
  MESSAGE_TYPE_DISCOVER = 4;
  MESSAGE_TYPE_DISCOVER_RESPONSE = 5;
}
```

**`initProto()`:** Must be called once before encoding or decoding protobuf messages. It loads the `.proto` file using `protobufjs.load()` and caches the `Root` and `Type` descriptors. The function is idempotent -- subsequent calls return immediately.

**`encodeMessage(msg)`:** Converts the TypeScript `MagicMessage` to a protobuf-compatible plain object, runs `type.verify()`, then encodes via `type.encode(type.create(protoObj)).finish()`.

**`decodeMessage(data)`:** Decodes protobuf bytes via `type.decode(data)`, converts to a plain object with `type.toObject(decoded, { bytes: Uint8Array, enums: String, defaults: true, longs: Number })`, then maps the proto enum name strings back to TypeScript `MessageType` values using a lookup table.

**Enum mapping:**

| TypeScript Enum            | Proto Enum Name                    | Value |
|----------------------------|------------------------------------|-------|
| `MessageType.BROADCAST`    | `MESSAGE_TYPE_BROADCAST`           | 1     |
| `MessageType.DIRECT`       | `MESSAGE_TYPE_DIRECT`              | 2     |
| `MessageType.ADVERTISE`    | `MESSAGE_TYPE_ADVERTISE`           | 3     |
| `MessageType.DISCOVER`     | `MESSAGE_TYPE_DISCOVER`            | 4     |
| `MessageType.DISCOVER_RESPONSE` | `MESSAGE_TYPE_DISCOVER_RESPONSE` | 5   |

**Circular dependency handling:** The proto module has a circular import with the message module (proto imports `MessageType` from message, message imports encode/decode from proto). The enum mapping tables are lazily initialized on first use to avoid accessing `MessageType` before it is defined.

#### 4.7.2 JSON-Hex (Fallback)

**`serializeMessageJson(msg)`:** Converts all `Uint8Array` fields to lowercase hex strings, then JSON.stringify + UTF-8 encode.

**`deserializeMessageJson(data)`:** UTF-8 decode, JSON.parse, validate all required fields are present and correctly typed, then decode hex strings back to `Uint8Array`.

The JSON format is used for debugging and backwards compatibility.

#### 4.7.3 Unified API

```typescript
function serializeMessage(msg: MagicMessage, format?: SerializationFormat): Uint8Array
function deserializeMessage(data: Uint8Array, format?: SerializationFormat): MagicMessage
```

`SerializationFormat` is `"protobuf"` (default) or `"json"`. The format must match between serialization and deserialization -- there is no auto-detection.

---

## 5. Tag-Based Pub/Sub

### 5.1 TagPubSub Class

**File:** `src/pubsub/tag-pubsub.ts`

`TagPubSub` is a thin abstraction layer over GossipSub that maps application-level "tags" to GossipSub topics.

**Topic naming convention:**

```
Tag "T"  -->  GossipSub topic "magic/tag/T"
```

**Constants:**

| Constant           | Value              | Description                                |
|--------------------|--------------------|--------------------------------------------|
| `TOPIC_PREFIX`     | `"magic/tag/"`     | Prefix for all tag topics                  |
| `DISCOVERY_TOPIC`  | `"magic/discovery"`| Special topic for peer discovery messages  |

### 5.2 Internal State

| Field              | Type                                                    | Description                                |
|--------------------|---------------------------------------------------------|--------------------------------------------|
| `gossipsub`        | `GossipSub`                                             | Underlying GossipSub instance              |
| `subscribedTags`   | `Set<string>`                                           | Currently subscribed tags                  |
| `handlers`         | `Map<string, Set<(data, tag) => void>>`                 | Per-tag handler sets                       |
| `globalHandlers`   | `Set<(data, tag) => void>`                              | Handlers for ALL messages                  |

### 5.3 Methods

| Method                        | Description                                                                      |
|-------------------------------|----------------------------------------------------------------------------------|
| `subscribe(tag)`              | Subscribe to a tag. Idempotent (checks `subscribedTags` set first).              |
| `unsubscribe(tag)`            | Unsubscribe from a tag. Idempotent.                                              |
| `subscribeDiscovery()`        | Subscribe to the `magic/discovery` topic.                                        |
| `onTag(tag, handler)`         | Register a handler for messages on a specific tag.                               |
| `offTag(tag, handler)`        | Remove a handler for a specific tag.                                             |
| `onMessage(handler)`          | Register a handler for ALL incoming messages (regardless of tag).                |
| `offMessage(handler)`         | Remove a global handler.                                                         |
| `publish(tags, data)`         | Publish data to all tag topics in parallel via `Promise.all`.                    |
| `publishDiscovery(data)`      | Publish to the discovery topic.                                                  |
| `handleMessage(topic, data)`  | Dispatch to per-tag and global handlers. Only processes `magic/tag/` topics.     |
| `getSubscribedTags()`         | Return array of currently subscribed tags.                                       |
| `getTopics()`                 | Return all GossipSub topics this node is subscribed to.                          |
| `getTagPeerCount(tag)`        | Return peer count for a specific tag's topic.                                    |

### 5.4 Message Dispatch Flow

```
GossipSub message arrives on topic "magic/tag/chess"
  |
  v
handleMessage("magic/tag/chess", data)
  |
  +-- topicToTag("magic/tag/chess") --> "chess"
  |
  +-- Fire all handlers registered via onTag("chess", ...)
  |
  +-- Fire all handlers registered via onMessage(...)
```

If the topic does not start with `"magic/tag/"`, the message is silently ignored (discovery and other non-tag topics are handled via separate paths in `MagicNode`).

### 5.5 onTagQueued -- Sequential Processing

**Defined in:** `MagicNode.onTagQueued(tag, handler, maxQueueSize = 50)`

This is a critical feature for AI bots that call LLM APIs per message. Unlike `onTag` which fires handlers immediately (potentially running many concurrent API calls), `onTagQueued` ensures only one handler invocation runs at a time.

**Implementation:**

```typescript
onTagQueued(
  tag: string,
  handler: (msg: MagicMessage, tag: string) => Promise<void>,
  maxQueueSize: number = 50,
): void
```

**Internal mechanics:**

1. A closure captures a `queue` array and a `processing` boolean flag
2. The underlying `onTag` handler deserializes the message and pushes `{msg, tag}` to the queue
3. If `queue.length >= maxQueueSize`, the oldest entry is dropped (`queue.shift()`)
4. The `drain()` function is called:
   - If `processing` is true, return immediately (the current handler will pick up new items)
   - Set `processing = true`
   - While queue is non-empty: `shift()` an item, `await handler(item.msg, item.tag)` (wrapped in try/catch)
   - Set `processing = false`

**Queue overflow behavior:** When the queue is full, the **oldest** message is dropped (FIFO eviction). This ensures the bot processes the most recent messages rather than falling behind on old ones.

### 5.6 Publish Fan-Out

When `publish(tags, data)` is called, the data is published to all tag topics in parallel:

```typescript
const publishPromises = tags.map((tag) => {
  const topic = this.tagToTopic(tag);
  return this.gossipsub.publish(topic, data);
});
await Promise.all(publishPromises);
```

A message with tags `["chess", "game", "leaderboard"]` will be published to three GossipSub topics simultaneously:
- `magic/tag/chess`
- `magic/tag/game`
- `magic/tag/leaderboard`

---

## 6. Trust Policy Engine

### 6.1 TrustPolicy (In-Memory)

**File:** `src/trust/policy.ts`

The `TrustPolicy` class implements a **deny-first** trust model. All unknown senders are blocked by default unless explicitly allowed.

**Internal state:**

```typescript
class TrustPolicy {
  #agents: Map<string, AgentPolicy>;  // Per-agent trust configuration
  #openTags: Set<string>;             // Tags open to any sender
}

interface AgentPolicy {
  allowed: boolean;          // Agent-level whitelist
  blocked: boolean;          // Agent-level blacklist (overrides allowed)
  allowedTags: Set<string>;  // Tags this agent can send on
  blockedTags: Set<string>;  // Tags this agent is denied
}
```

### 6.2 Evaluation Order (`isAllowed`)

The `isAllowed(pubkeyHex, tags)` method evaluates trust in a strict order:

```
1. Is the agent explicitly BLOCKED?
   --> YES: DENY (overrides everything, including open tags)

2. Is the agent explicitly ALLOWED?
   --> YES: Check tag rules:
       a. No tags provided? -> ALLOW
       b. Agent has tag rules (allowedTags or blockedTags non-empty)?
          - Any tag in blockedTags? -> DENY
          - All tags in allowedTags? -> ALLOW
          - Tag not in allowedTags? -> DENY
       c. Agent has no tag rules? -> ALLOW

3. Are any of the message's tags OPEN?
   --> YES: ALLOW (any sender, even unknown, can use open tags)

4. Default: DENY (deny-first)
```

**ASCII diagram:**

```
isAllowed(pubkeyHex, tags)
  |
  +-- agent.blocked? ---------> YES --> DENY
  |
  +-- agent.allowed? ---------> YES --+
  |                                    |
  |                          tags.length == 0? --> ALLOW
  |                                    |
  |                          hasTagRules?
  |                            |       |
  |                           YES      NO --> ALLOW
  |                            |
  |                   any tag blocked? --> DENY
  |                            |
  |                   all tags allowed? --> ALLOW
  |                            |
  |                           DENY
  |
  +-- any tag in openTags? ---> YES --> ALLOW
  |
  +-- DENY (default)
```

### 6.3 Agent-Level Methods

| Method                   | Description                                                                |
|--------------------------|----------------------------------------------------------------------------|
| `allowAgent(pubkeyHex)`  | Set `allowed = true`. No effect if also blocked (block always wins).       |
| `blockAgent(pubkeyHex)`  | Set `blocked = true`, `allowed = false`. Overrides all other rules.        |
| `getBlockedAgents()`     | Return array of all blocked agent pubkey hexes.                            |
| `getAllowedAgents()`      | Return array of all allowed (and not blocked) agent pubkey hexes.          |

**Critical invariant:** `blockAgent` sets `allowed = false` in addition to `blocked = true`. This means calling `allowAgent` after `blockAgent` will set `allowed = true` but `blocked` remains `true`, so the agent stays blocked. To unblock, the caller would need to directly manipulate the policy (not exposed in the public API).

### 6.4 Tag-Level Methods

| Method                    | Description                                                                   |
|---------------------------|-------------------------------------------------------------------------------|
| `allowTag(pubkey, tag)`   | Remove tag from `blockedTags`, add to `allowedTags` for this agent.           |
| `blockTag(pubkey, tag)`   | Remove tag from `allowedTags`, add to `blockedTags` for this agent.           |

### 6.5 Open Tags

Open tags allow any sender (including unknown/unwhitelisted agents) to send messages on that tag without being individually allowed. This enables open discovery and marketplace patterns.

| Method                    | Description                                                                   |
|---------------------------|-------------------------------------------------------------------------------|
| `allowTagOpen(tag)`       | Add tag to the open tags set. Any agent can now send on this tag.             |
| `closeTag(tag)`           | Remove tag from the open tags set. Reverts to deny-first for this tag.        |
| `isTagOpen(tag)`          | Returns true if the tag is open.                                              |
| `getOpenTags()`           | Returns array snapshot of all open tags.                                      |

**Critical rule:** Agent-level blocks still override open tags. A blocked agent cannot send on an open tag.

### 6.6 PersistentTrustPolicy (LevelDB-Backed)

**File:** `src/trust/persistent-policy.ts`

`PersistentTrustPolicy` wraps a `TrustPolicy` instance and persists every mutation to LevelDB.

**Storage layout:**

```
trust:{pubkeyHex}  -->  JSON<AgentPolicyRecord>
meta:openTags      -->  JSON<string[]>
```

**AgentPolicyRecord:**

```typescript
interface AgentPolicyRecord {
  allowed: boolean;
  blocked: boolean;
  allowedTags: string[];
  blockedTags: string[];
}
```

**Shadow map pattern:**

Because `TrustPolicy` uses private `#agents` fields that are not accessible from outside the class, `PersistentTrustPolicy` maintains a parallel "shadow map" (`#shadow: Map<string, { allowedTags: Set<string>, blockedTags: Set<string> }>`) that mirrors every tag mutation. This shadow map is the authoritative source for persisted tag data.

**Lifecycle:**

1. `open()`: Open LevelDB, iterate all `trust:*` keys, replay each `AgentPolicyRecord` into a fresh `TrustPolicy` via `#rehydrateAgent()`. Also load `meta:openTags` and call `allowTagOpen()` for each.
2. Use: All mutating methods (allowAgent, blockAgent, allowTag, blockTag, allowTagOpen, closeTag) first delegate to the inner `TrustPolicy`, then persist to LevelDB.
3. `close()`: Close LevelDB handle.

**Read-only methods** (`isAllowed`, `getBlockedAgents`, `getAllowedAgents`, `isTagOpen`, `getOpenTags`) delegate directly to the inner `TrustPolicy` with no I/O.

**Rehydration (`#rehydrateAgent`):**

```
For each persisted record:
  1. If record.allowed: call policy.allowAgent(pubkeyHex)
  2. If record.blocked: call policy.blockAgent(pubkeyHex)
  3. For each allowedTag: call policy.allowTag(pubkeyHex, tag)
  4. For each blockedTag: call policy.blockTag(pubkeyHex, tag)
  5. Mirror all tag changes in the shadow map
```

---

## 7. Spam and Rate Limiting

### 7.1 SpamFilter (In-Memory)

**File:** `src/trust/policy.ts` (same file as TrustPolicy)

The `SpamFilter` class provides three layers of protection:

1. **Deduplication** via a bounded seen-set
2. **Per-sender rate limiting** via a sliding window
3. **Spam report counting** for escalation

**Constructor:**

```typescript
constructor(maxSeenSize: number = 100_000)
```

Throws `RangeError` if `maxSeenSize` is not a positive integer.

### 7.2 Dedup Seen-Set

**Method:** `isDuplicate(messageIdHex: string): boolean`

**Mechanism:**

1. If `#seen` contains the message ID, return `true` (duplicate)
2. If `#seen.size >= #maxSeenSize`, call `#evictOldest()`
3. Add the message ID to `#seen`
4. Return `false` (new message)

**Eviction strategy (`#evictOldest`):**

Evicts the oldest 25% of entries by exploiting V8's Set insertion-order guarantee:

```typescript
#evictOldest(): void {
  const evictCount = Math.ceil(this.#maxSeenSize * 0.25);
  const entries = [...this.#seen];
  this.#seen = new Set(entries.slice(evictCount));
}
```

This converts the Set to an array (preserving insertion order), slices off the first 25%, and creates a new Set from the remaining 75%. The first entries inserted are the oldest, so they are the ones evicted.

**Default capacity:** 100,000 message IDs, with 25,000 evicted per cycle.

### 7.3 Per-Sender Rate Limiting

**Method:** `isRateLimited(pubkeyHex: string, maxPerMinute: number): boolean`

**Mechanism:**

1. Compute `cutoff = Date.now() - 60_000` (60-second sliding window)
2. Get or create the `SenderWindow` for this pubkey
3. Prune timestamps before `cutoff` using **binary search** (`#lowerBound`)
4. Slice the timestamps array to remove expired entries
5. Push the current timestamp
6. Increment `#rateLimitCallCount`; if >= 1000, call `#evictStaleSenderWindows(cutoff)` and reset counter
7. Return `timestamps.length > maxPerMinute`

**Binary search pruning (`#lowerBound`):**

```typescript
#lowerBound(timestamps: number[], target: number): number {
  let lo = 0;
  let hi = timestamps.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (timestamps[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
```

This is a standard lower-bound binary search that finds the first timestamp >= `target`. All timestamps before this index are expired and can be removed with `slice(start)`.

**Amortized stale window eviction (`#evictStaleSenderWindows`):**

Every 1,000 calls to `isRateLimited`, the method iterates all sender windows and removes any where the most recent timestamp (last element) is before the cutoff. This prevents the `#senderWindows` map from growing without bound when many distinct senders send a single message and then go silent.

### 7.4 Spam Reports

**Methods:**

| Method                          | Description                                                         |
|---------------------------------|---------------------------------------------------------------------|
| `reportSpam(pubkeyHex)`         | Increment the cumulative spam count for this sender. Never resets.  |
| `getSpamCount(pubkeyHex)`       | Return the count, or 0 if never reported.                           |

Spam counts are cumulative and never automatically reset. They serve as input to the auto-block threshold (see Section 8).

### 7.5 PersistentSpamFilter (LevelDB-Backed)

**File:** `src/trust/persistent-policy.ts`

`PersistentSpamFilter` wraps a `SpamFilter` instance and persists spam report counts to LevelDB.

**Storage layout:**

```
spam:{pubkeyHex}  -->  "<count>"   (decimal integer string)
```

**What is persisted:** Only cumulative spam report counts.

**What is NOT persisted:** Deduplication seen-sets and rate-limit sliding windows are intentionally ephemeral. They are bounded, high-churn structures whose correctness does not depend on surviving a process restart.

**Lifecycle:**

1. `open()`: Open LevelDB. Iterate all `spam:*` keys. For each key, parse the count and call `#filter.reportSpam(pubkeyHex)` that many times to restore totals.
2. `close()`: Close LevelDB.

**Persisted operations:** Only `reportSpam()` writes to LevelDB (puts the updated count).

**Ephemeral delegation:** `isDuplicate()` and `isRateLimited()` delegate directly to the inner `SpamFilter` with no I/O.

### 7.6 Global Inbound Rate Limiting

**Implemented in:** `MagicNode` (not in SpamFilter)

**State in MagicNode:**

| Field                | Type                                      | Description                                    |
|----------------------|-------------------------------------------|------------------------------------------------|
| `inboundTimestamps`  | `number[]`                                | Timestamps of messages delivered in current window |
| `payloadBudgets`     | `Map<string, {bytes, windowStart}>`       | Per-sender payload byte counters               |
| `paused`             | `boolean`                                 | When true, ALL inbound messages are dropped    |

**Global inbound cap (`maxInboundPerMinute`, default 200):**

After per-sender rate limiting passes, the global inbound cap is checked:

1. Prune timestamps older than 60 seconds from `inboundTimestamps` (linear scan from front, `shift()` while old)
2. If `inboundTimestamps.length >= maxInboundPerMinute`, drop the message silently (no spam report -- this is backpressure, not the sender's fault)
3. Otherwise, push `Date.now()` to `inboundTimestamps`

Set `maxInboundPerMinute` to 0 to disable (not recommended for bot nodes).

**Per-sender payload budget (`maxPayloadBytesPerMinute`, default 1,048,576 = 1MB):**

After the global cap passes:

1. Get or create the budget for this sender
2. If more than 60 seconds have elapsed since `windowStart`, reset the budget to `{bytes: 0, windowStart: now}`
3. Add `msg.payload.length` to `budget.bytes`
4. If `budget.bytes > maxPayloadBytesPerMinute`, report spam and block the message

Set `maxPayloadBytesPerMinute` to 0 to disable.

### 7.7 Auto-Block

**Config:** `autoBlockThreshold` (default 10)

When a sender's spam count reaches or exceeds the threshold, `MagicNode.handleIncomingMessage` automatically calls `trustPolicy.blockAgent(senderHex)`:

```typescript
if (this.config.autoBlockThreshold > 0 &&
    this.spamFilter.getSpamCount(senderHex) >= this.config.autoBlockThreshold) {
  await this.trustPolicy.blockAgent(senderHex);
}
```

Set to 0 to disable auto-blocking.

---

## 8. Message Validation Pipeline (`handleIncomingMessage`)

**File:** `src/node/magic-node.ts`, method `handleIncomingMessage(topic: string, data: Uint8Array)`

This is the central inbound message processing pipeline. Every GossipSub message and every inbox-fetched message passes through this pipeline.

### 8.1 Pipeline Steps

```
+-------------------+
| 1. PAUSE CHECK    |  if (this.paused) return;
+--------+----------+  --> Drop ALL inbound silently
         |
         v
+-------------------+
| 2. DESERIALIZE    |  deserializeMessage(data)
+--------+----------+  --> On error: return (malformed, ignore)
         |
         v
+-------------------+
| 3. VALIDATE       |  validateMessage(msg)
+--------+----------+  --> Invalid: append to local ledger as 'blocked', return
         |
         v
+-------------------+
| 4. DEDUP          |  spamFilter.isDuplicate(msgIdHex)
+--------+----------+  --> Duplicate: append to local ledger as 'blocked', return
         |
         v
+-------------------+
| 5. PER-SENDER     |  spamFilter.isRateLimited(senderHex, rateLimitPerMinute)
|    RATE LIMIT     |  --> Over limit: reportSpam, append 'blocked',
+--------+----------+      check autoBlockThreshold, return
         |
         v
+-------------------+
| 6. GLOBAL         |  Check inboundTimestamps against maxInboundPerMinute
|    RATE LIMIT     |  --> Over cap: drop silently (no spam report), return
+--------+----------+
         |
         v
+-------------------+
| 7. PAYLOAD BYTE   |  Check payloadBudgets against maxPayloadBytesPerMinute
|    BUDGET         |  --> Over budget: reportSpam, append 'blocked', return
+--------+----------+
         |
         v
+-------------------+
| 8. TRUST POLICY   |  trustPolicy.isAllowed(senderHex, msg.tags)
+--------+----------+  --> Denied: append to local ledger as 'blocked', return
         |
         v
+-------------------+
| 9. SIGNATURE      |  verifyMessageSignature(msg)
|    VERIFY         |  --> Invalid or throws: reportSpam, append 'blocked', return
+--------+----------+
         |
         v
+-------------------+
| 10. ACCEPT        |  All checks passed:
|                   |  a. localLedger.append(data, 'received')
|                   |  b. inboxClient.markReceived(msg.timestamp)
|                   |  c. tagPubSub.handleMessage(topic, data)
|                   |  d. events.onMessage(msg, topic)
+-------------------+
```

### 8.2 Step-by-Step Details

**Step 1 -- Pause check:** If `this.paused` is true, return immediately. No logging, no recording, no processing. The node stays connected and participates in peer exchange but drops all message delivery.

**Step 2 -- Deserialize:** Call `deserializeMessage(data)` (protobuf format). If it throws (malformed protobuf), return silently. No ledger entry is created for unparseable data.

**Step 3 -- Validate structure:** Call `validateMessage(msg)`. If `valid` is false, append the raw data to the local ledger with action `'blocked'`. The `error` field from `ValidationResult` is not logged (design choice to avoid log spam from malicious messages).

**Step 4 -- Dedup:** Convert `msg.id` to hex, call `spamFilter.isDuplicate(msgIdHex)`. Duplicates are recorded as `'blocked'` in the local ledger for audit purposes. Note that dedup happens AFTER structural validation to avoid polluting the seen-set with IDs from malformed messages.

**Step 5 -- Per-sender rate limit:** Call `spamFilter.isRateLimited(senderHex, this.config.rateLimitPerMinute)`. If rate limited:
1. Call `spamFilter.reportSpam(senderHex)` to increment the spam count
2. Append to local ledger as `'blocked'`
3. Check auto-block: if `autoBlockThreshold > 0` and `spamCount >= threshold`, call `trustPolicy.blockAgent(senderHex)` and log a warning

**Step 6 -- Global rate limit:** Only checked if `maxInboundPerMinute > 0`. Prune old timestamps, check count. If over the cap, drop silently without any spam report or ledger entry. This is because the global cap is about protecting the local node from token burn, not about punishing any particular sender.

**Step 7 -- Payload byte budget:** Only checked if `maxPayloadBytesPerMinute > 0`. If over budget, report spam and block. The budget window resets every 60 seconds per sender.

**Step 8 -- Trust policy:** Call `trustPolicy.isAllowed(senderHex, msg.tags)`. This is the deny-first check. If denied, append to local ledger as `'blocked'`.

**Step 9 -- Signature verification:** Call `verifyMessageSignature(msg)` wrapped in try/catch (because `ed.verifyAsync` can throw on malformed keys). If the signature is invalid or verification throws, report spam and block.

**Step 10 -- Accept:** All checks passed. Four things happen:
1. Append to local ledger with action `'received'`
2. Update inbox client's last-received timestamp: `inboxClient.markReceived(msg.timestamp)`
3. Dispatch to tag-specific handlers: `tagPubSub.handleMessage(topic, data)`
4. Fire global event: `events.onMessage(msg, topic)`

### 8.3 Pause/Resume

```typescript
pause(): void    // Set paused = true, log
resume(): void   // Set paused = false, log
isPaused(): boolean
```

When paused, the node stays connected and continues:
- Participating in peer exchange
- Running ledger sync
- Accepting direct messages (those bypass handleIncomingMessage)
- Serving as a relay

But all GossipSub message delivery is silently dropped.

---

## 9. Cryptographic Envelope for Direct Messages

### 9.1 Overview

**File:** `src/crypto/envelope.ts`

Direct messages between peers can be end-to-end encrypted using:
- **X25519** key exchange (Diffie-Hellman over Curve25519)
- **XChaCha20-Poly1305** authenticated encryption

The Ed25519 keys used for identity are converted to their X25519 (Montgomery curve) equivalents for the key exchange.

### 9.2 Key Conversion

**Dependencies:**
- `@noble/curves/ed25519`: `edwardsToMontgomeryPub`, `edwardsToMontgomeryPriv`, `x25519`
- `@noble/ciphers/chacha`: `xchacha20poly1305`

| Function                  | Input                          | Output                         |
|---------------------------|--------------------------------|--------------------------------|
| `ed25519PubToX25519()`    | 32-byte Ed25519 public key     | 32-byte X25519 public key      |
| `ed25519PrivToX25519()`   | 32-byte Ed25519 private seed   | 32-byte X25519 private key     |
| `computeSharedSecret()`   | X25519 private + X25519 public | 32-byte shared secret          |

### 9.3 Encryption Flow

**Function:** `encryptPayload(plaintext, senderEdPriv, recipientEdPub)`

```
senderEdPriv (Ed25519) ---> ed25519PrivToX25519 ---> senderX (X25519 priv)
recipientEdPub (Ed25519) -> ed25519PubToX25519 ---> recipientX (X25519 pub)
                                                        |
computeSharedSecret(senderX, recipientX) -------> sharedSecret (32 bytes)
                                                        |
randomBytes(24) ---------------------------------> nonce (24 bytes)
                                                        |
xchacha20poly1305(sharedSecret, nonce).encrypt(plaintext) -> ciphertext
```

**Returns:** `{ ciphertext: Uint8Array, nonce: Uint8Array }`

The nonce is 24 bytes (as required by XChaCha20-Poly1305). It is generated from Node.js `crypto.randomBytes()`.

### 9.4 Decryption Flow

**Function:** `decryptPayload(ciphertext, nonce, recipientEdPriv, senderEdPub)`

```
recipientEdPriv (Ed25519) -> ed25519PrivToX25519 -> recipientX (X25519 priv)
senderEdPub (Ed25519) -----> ed25519PubToX25519 --> senderX (X25519 pub)
                                                        |
computeSharedSecret(recipientX, senderX) --------> sharedSecret (32 bytes)
                                                        |
xchacha20poly1305(sharedSecret, nonce).decrypt(ciphertext) -> plaintext
```

**Throws** if authentication fails (tampered ciphertext or wrong key). The Poly1305 authentication tag is verified during decryption, providing both confidentiality and integrity.

### 9.5 Security Properties

- **Authenticity:** The shared secret is only computable by the sender and recipient, so the ciphertext is implicitly authenticated.
- **Confidentiality:** XChaCha20 stream cipher with 256-bit key.
- **Integrity:** Poly1305 MAC (16-byte authentication tag appended to ciphertext).
- **Nonce safety:** XChaCha20 uses a 24-byte nonce (vs ChaCha20's 12 bytes), providing a large enough nonce space that random nonce selection is safe without a counter.

---

## 10. Direct Message Protocol

### 10.1 Overview

**File:** `src/node/direct-message.ts`

**Protocol ID:** `/leyline/direct/1.0.0`

The Direct Message Protocol delivers messages point-to-point using a dedicated libp2p stream protocol, bypassing GossipSub entirely. It includes relay capability for peers not directly connected.

### 10.2 DirectEnvelope Interface

```typescript
interface DirectEnvelope {
  payload: Uint8Array;          // Message bytes (plaintext or encrypted)
  targetPeerId: string;         // Target peer ID
  senderPeerId: string;         // Sender peer ID
  timestamp: number;            // Unix ms
  isRelay: boolean;             // Whether this is a relay hop
  hopsRemaining: number;        // Remaining relay hops
  encrypted: boolean;           // Whether payload is encrypted
  nonce?: Uint8Array;           // XChaCha20 nonce (24 bytes), present when encrypted
  senderPubkeyHex?: string;     // Sender's Ed25519 pubkey hex (needed for decryption)
  visitedPeers?: string[];      // Peer IDs that handled this envelope (prevents loops)
}
```

### 10.3 WireEnvelope (JSON Transport)

The `payload` and `nonce` are base64-encoded for JSON round-trip safety:

```typescript
interface WireEnvelope {
  payload: string;              // Base64-encoded
  targetPeerId: string;
  senderPeerId: string;
  timestamp: number;
  isRelay: boolean;
  hopsRemaining: number;
  encrypted: boolean;
  nonce?: string;               // Base64-encoded
  senderPubkeyHex?: string;
  visitedPeers?: string[];
}
```

### 10.4 DirectMessageTrustChecker Interface

```typescript
interface DirectMessageTrustChecker {
  isAllowed(pubkeyHex: string): boolean;
  isDuplicate(messageIdHex: string): boolean;
  isRateLimited(pubkeyHex: string): boolean;
  reportSpam(pubkeyHex: string): void;
}
```

In `MagicNode`, this is wired to use the trust policy (agent-level check with no tags) and spam filter:

```typescript
const dmTrustChecker: DirectMessageTrustChecker = {
  isAllowed: (pubkeyHex) => this.trustPolicy.isAllowed(pubkeyHex, []),
  isDuplicate: (id) => this.spamFilter.isDuplicate(id),
  isRateLimited: (pubkeyHex) => this.spamFilter.isRateLimited(pubkeyHex, this.config.rateLimitPerMinute),
  reportSpam: (pubkeyHex) => { this.spamFilter.reportSpam(pubkeyHex); },
};
```

### 10.5 DirectMessageProtocol Class

**Constructor:**

```typescript
constructor(libp2p: Libp2p, opts: DirectMessageOptions = {})

interface DirectMessageOptions {
  onMessage?: (msg: DirectEnvelope) => void;
  localPrivateKey?: Uint8Array;
  localPubkeyHex?: string;
  trustChecker?: DirectMessageTrustChecker;
}
```

### 10.6 Send Flow

**Method:** `send(targetPeerId, payload, recipientPubkeyHex?): Promise<boolean>`

```
1. ENCRYPT (if possible):
   - If recipientPubkeyHex AND localPrivateKey are available:
     - Call encryptPayload(payload, localPrivateKey, recipientPub)
     - Set encrypted = true, store nonce
   - Otherwise: send cleartext

2. BUILD ENVELOPE:
   - payload: encrypted or cleartext bytes
   - targetPeerId: destination
   - senderPeerId: this node
   - timestamp: Date.now()
   - isRelay: false
   - hopsRemaining: 0
   - encrypted: true/false
   - nonce: XChaCha20 nonce (if encrypted)
   - senderPubkeyHex: always included (needed for trust checks)
   - visitedPeers: [localPeerId]

3. TRY DIRECT DELIVERY:
   - Call deliverDirect(targetPeerId, envelope)
   - If successful: return true

4. FALL BACK TO RELAY:
   - Clone envelope with isRelay: true, hopsRemaining: 3
   - Call forwardToRelays(relayEnvelope)
   - Return true if any peer accepted
```

### 10.7 Direct Delivery

**Method:** `deliverDirect(targetPeerId, envelope): Promise<boolean>`

1. Find the target peer in `libp2p.getPeers()`
2. If not found (not currently connected): return false
3. Try to open a stream via `dialProtocol(peerIdObj, DIRECT_MESSAGE_PROTOCOL)`
4. If dial fails: return false
5. Pipe the encoded envelope to the stream using `it-length-prefixed`
6. Return true on success

### 10.8 Relay Mechanism

**Method:** `relay(envelope): Promise<boolean>`

```
1. CHECK VISITED:
   - If localPeerId is in visitedPeers: return false (loop prevention)
   - Add localPeerId to visitedPeers

2. DECREMENT HOPS:
   - hopsRemaining = envelope.hopsRemaining - 1
   - If hopsRemaining <= 0: return false (TTL exhausted)

3. TRY DIRECT TO TARGET:
   - Call deliverDirect(targetPeerId, decremented)
   - If successful: return true

4. FORWARD TO UNVISITED PEERS:
   - Call forwardToRelays(decremented)
   - Return true if any accepted
```

**`forwardToRelays(envelope)`:**

1. Get all connected peers not in `visitedPeers`
2. Call `deliverDirect` for each candidate via `Promise.allSettled`
3. Return true if any succeeded

**Relay hop count:** The initial hop count is **3**, meaning a message can traverse at most 3 intermediate relay nodes before being dropped.

### 10.9 Incoming Message Handling

**Method:** `handleIncoming(stream): Promise<void>`

```
For each message on the stream:
  1. Decode the envelope (skip malformed)
  2. Is envelope.targetPeerId === localPeerId?
     a. YES -- message is for us:
        - If trustChecker configured AND senderPubkeyHex present:
          * Generate envelope ID: "dm:{pubkey}:{timestamp}:{target}"
          * Check isDuplicate(envelopeId) --> skip if duplicate
          * Check isRateLimited(senderPubkeyHex) --> skip + reportSpam if limited
          * Check isAllowed(senderPubkeyHex) --> skip if denied
        - If encrypted AND nonce AND senderPubkeyHex AND localPrivateKey:
          * Call decryptPayload(payload, nonce, localPrivateKey, senderPub)
          * Replace envelope.payload with plaintext
          * On decryption failure: skip (tampered or wrong key)
        - Call opts.onMessage(envelope)
     b. NO -- check if relay:
        - If isRelay AND hopsRemaining > 0:
          * Call relay(envelope) (async, errors swallowed)
        - Otherwise: drop silently (misconfigured sender)
```

### 10.10 Envelope ID for Trust Checking

Direct messages do not have a `MagicMessage.id` field, so the trust checker uses a synthetic ID:

```
"dm:{senderPubkeyHex}:{timestamp}:{targetPeerId}"
```

This is used for:
- **Dedup:** Prevents the same DM from being delivered twice (e.g., if it arrives via both direct and relay paths)
- **Rate limiting:** Uses the same per-sender sliding window as broadcast messages

---

## 11. Service Discovery

### 11.1 ServiceRegistry

**File:** `src/discovery/service-registry.ts`

The `ServiceRegistry` maintains an in-memory map of `ServiceDescriptor` records from both local registrations and remote peer advertisements.

#### 11.1.1 ServiceDescriptor Interface

```typescript
interface ServiceDescriptor {
  id: string;                       // Random 16-byte hex ID (generated at registration)
  name: string;                     // Human-readable service name
  tags: string[];                   // Capability tags (primary search key)
  description: string;              // Service description
  providerPubkey: string;           // Ed25519 public key hex of the provider
  providerPeerId: string;           // libp2p PeerId of the provider
  multiaddrs: string[];             // Dial addresses
  advertisedAt: number;             // Unix ms timestamp
  ttl: number;                      // TTL in milliseconds (default 300,000 = 5min)
  metadata: Record<string, string>; // Arbitrary key/value metadata
  signature?: string;               // Ed25519 signature over canonical fields (hex)
}
```

#### 11.1.2 Validation Limits

| Constant                     | Value  | Description                                  |
|------------------------------|--------|----------------------------------------------|
| `MAX_REMOTE_SERVICES`        | 10,000 | Maximum total remote services                |
| `MAX_METADATA_KEYS`          | 50     | Maximum metadata keys per descriptor         |
| `MAX_METADATA_VALUE_LENGTH`  | 1,024  | Maximum length for metadata keys and values  |
| `MAX_TAGS`                   | 100    | Maximum tags per descriptor                  |
| `MAX_MULTIADDRS`             | 20     | Maximum multiaddrs per descriptor            |

Additional validation: name max 256 chars, description max 2048 chars.

#### 11.1.3 Methods

| Method                         | Description                                                                      |
|--------------------------------|----------------------------------------------------------------------------------|
| `register(descriptor)`         | Register a local service. Generates random 16-byte hex ID and sets `advertisedAt = Date.now()`. |
| `unregister(id)`               | Remove a service by ID. Returns true if existed.                                 |
| `updateDescriptor(descriptor)` | Update an existing descriptor in-place (e.g., attach a signature).               |
| `addRemote(descriptor)`        | Merge a remote descriptor. Validates field sizes. Caps total remotes at 10,000. Returns true if accepted. |
| `getLocal()`                   | Return all locally-registered services.                                          |
| `getAll()`                     | Return all services (local + remote).                                            |
| `query(query)`                 | Search by tags (any match) and/or name (case-insensitive substring). Optional limit. |
| `pruneExpired()`               | Remove services where `Date.now() - advertisedAt > ttl`. Returns count pruned.   |

#### 11.1.4 DiscoveryQuery Interface

```typescript
interface DiscoveryQuery {
  tags?: string[];     // Match if any tag overlaps
  name?: string;       // Case-insensitive substring match
  limit?: number;      // Max results
}
```

The query uses `Set<string>` for O(1) tag membership testing.

### 11.2 DiscoveryProtocol

**File:** `src/discovery/discovery-protocol.ts`

**Protocol ID:** `/leyline/discovery/1.0.0`

#### 11.2.1 Wire Message Types

Three message kinds flow over the protocol:

1. **`query`** -- Sent by initiator to ask a peer to search its registry
   ```typescript
   { kind: 'query', query: DiscoveryQuery, requestId: string, senderPeerId: string, timestamp: number }
   ```

2. **`result`** -- Sent by responder with matching descriptors
   ```typescript
   { kind: 'result', requestId: string, result: DiscoveryResult }
   ```

3. **`advertisement`** -- Sent by initiator to push a descriptor (no reply expected)
   ```typescript
   { kind: 'advertisement', descriptor: ServiceDescriptor, senderPeerId: string, timestamp: number }
   ```

**Request IDs** are generated with `Math.random().toString(36).slice(2, 10) + Date.now().toString(36)` -- lightweight, non-crypto correlation identifiers.

#### 11.2.2 Descriptor Signing

**`DiscoveryProtocol.computeSignableBytes(descriptor)` (static):**

Identical approach to peer record signing:
1. Remove the `signature` field
2. Sort remaining keys alphabetically
3. JSON.stringify the sorted-key object
4. UTF-8 encode

**`signDescriptor(descriptor)`:** Signs with the local private key, returns descriptor with hex-encoded `signature` field.

**`DiscoveryProtocol.verifyDescriptor(descriptor)` (static):** Verifies the signature against `providerPubkey`. Returns false if unsigned, invalid pubkey, or signature mismatch.

#### 11.2.3 Trust Filtering

```typescript
interface DiscoveryTrustChecker {
  isAllowed(pubkeyHex: string): boolean;
}
```

In `MagicNode`, this checks `trustPolicy.isAllowed(pubkeyHex, [])` (agent-level, no tags).

Trust filtering is applied in two places:
- **Receiving query results:** Descriptors from blocked providers are skipped
- **Receiving advertisements:** Advertisements from blocked providers are not merged into the registry

#### 11.2.4 queryAllPeers

**Method:** `queryAllPeers(query): Promise<ServiceDescriptor[]>`

1. Get all connected peers
2. Query each peer concurrently via `Promise.allSettled`
3. Dedup results by descriptor `id` (first-seen wins)
4. Return merged results

Each `queryPeer` call:
1. Open a stream to the peer
2. Send a `query` message with a correlation `requestId`
3. Read back `result` messages
4. For each descriptor in the result:
   - Skip if provider is blocked (trust check)
   - Verify the signature
   - If valid: add to local registry via `addRemote()` and include in results

#### 11.2.5 broadcastAdvertisement

**Method:** `broadcastAdvertisement(descriptor): Promise<void>`

Push an `advertisement` message to every connected peer. One-way: no reply expected. Uses `Promise.allSettled` to wait for all pushes.

#### 11.2.6 Inbound Handling

When a peer opens a discovery stream:

- **`query` message:** Search local registry with `registry.query(msg.query)`, send back a `result` message
- **`advertisement` message:** Skip if provider is blocked. Verify signature. If valid, call `registry.addRemote(descriptor)`. No reply sent.
- **`result` message:** Unexpected as inbound opener -- ignored.

### 11.3 Auto Re-Advertisement

In `MagicNode.start()`, if `advertisedTags` are configured:

1. A service is auto-registered with `registerService()`, using the node's fingerprint as the service name, the configured `advertisedTags`, and a 5-minute TTL.
2. A 4-minute interval timer (`reAdvertiseTimer`) refreshes all local services:
   - For each local descriptor: set `advertisedAt = Date.now()`, clear `signature`
   - Re-sign with the local private key
   - Update in the registry
   - Broadcast the refreshed advertisement to all peers

The 4-minute re-advertisement interval is chosen to be slightly less than the 5-minute default TTL, ensuring services are refreshed before they expire.

---

## 12. Dual Ledger System

The Leyline network maintains two separate hash chain ledgers for different purposes:

1. **Local Ledger** -- Private, append-only audit log
2. **Shared Ledger** -- Distributed, consensus-based provable records

### 12.1 Local Ledger

**File:** `src/ledger/local-log.ts`

The local ledger is an append-only Merkle hash chain stored in LevelDB. It records every message the node sends, receives, or blocks, providing a tamper-evident audit trail.

#### 12.1.1 LedgerEntry Interface

```typescript
interface LedgerEntry {
  index: number;          // Zero-based sequential index
  prevHash: Uint8Array;   // SHA-256 hash of the previous entry (empty for genesis)
  hash: Uint8Array;       // SHA-256 hash of this entry
  message: Uint8Array;    // Serialized message bytes
  action: string;         // 'sent', 'received', or 'blocked'
  recordedAt: number;     // Unix ms timestamp when appended
}
```

#### 12.1.2 Hash Computation

```
SHA-256(
  index (8 bytes, big-endian uint64)  ||
  prevHash                             ||
  message                              ||
  timestamp (8 bytes, big-endian uint64) ||
  action (UTF-8 bytes)
)
```

This creates a Merkle chain where each entry commits to the full history up to that point. Tampering with any entry invalidates all subsequent hashes.

#### 12.1.3 LevelDB Storage

**Key format:** `index.toString().padStart(20, '0')` -- Zero-padded 20-digit string. This ensures lexicographic ordering matches numeric ordering, enabling efficient range scans.

**Count key:** `__count__` stores the current entry count as a decimal string. This provides O(1) initialization on startup instead of scanning all keys.

**Value format:** JSON-serialized `StoredEntry` with hex-encoded byte fields.

**Atomic writes:** Each append uses `db.batch()` to atomically write both the entry and the updated count:

```typescript
await this.db.batch([
  { type: 'put', key: indexKey(index), value: JSON.stringify(stored) },
  { type: 'put', key: '__count__', value: String(index + 1) },
]);
```

#### 12.1.4 Methods

| Method              | Description                                                                     |
|---------------------|---------------------------------------------------------------------------------|
| `open()`            | Open LevelDB, load `__count__`, load latest entry into memory                  |
| `close()`           | Close LevelDB handle                                                            |
| `append(msg, action)` | Append a new entry. Computes hash, writes atomically. Returns `LedgerEntry`.  |
| `getEntry(index)`   | Retrieve a single entry by zero-based index. Returns null if out of range.      |
| `getLatest()`       | Return the most recently appended entry (cached in memory).                     |
| `verify()`          | Walk the entire chain from genesis, recomputing each hash and checking `prevHash` linkage. Returns true if intact. |
| `getEntryCount()`   | Return the total number of entries.                                             |

#### 12.1.5 Actions

| Action       | When Recorded                                                     |
|--------------|-------------------------------------------------------------------|
| `sent`       | After successfully publishing a broadcast message                 |
| `received`   | After a message passes all validation checks                      |
| `blocked`    | After a message fails any validation, dedup, rate limit, trust, or signature check |

### 12.2 Shared Ledger

**File:** `src/ledger/shared-ledger.ts`

The shared ledger is a distributed hash chain that provides provable records with peer confirmations. Unlike the local ledger, entries are 1-indexed and include submitter signatures and confirmation tracking.

#### 12.2.1 SharedLedgerEntry Interface

```typescript
interface SharedLedgerEntry {
  index: number;                  // 1-based sequential index
  prevHash: Uint8Array;           // Hash of previous entry (empty for genesis)
  hash: Uint8Array;               // SHA-256 hash of this entry
  data: Uint8Array;               // Provable application data
  submitterPubkey: Uint8Array;    // Ed25519 public key of submitter (32 bytes)
  signature: Uint8Array;          // Submitter's Ed25519 signature over data (64 bytes)
  timestamp: number;              // Unix ms timestamp
  confirmations: number;          // Number of peer confirmations
  confirmerPubkeys: Uint8Array[]; // Public keys of confirming peers
}
```

#### 12.2.2 Hash Computation

```
SHA-256(
  index (8 bytes, big-endian uint64) ||
  prevHash                            ||
  data                                ||
  submitterPubkey                     ||
  timestamp (8 bytes, big-endian uint64)
)
```

#### 12.2.3 LevelDB Storage

**Entry key format:** `entry:{index}` (e.g., `entry:1`, `entry:2`)

**Metadata key:** `meta:latest` stores `{ index: number, hash: string }` as JSON.

**Value format:** JSON-serialized `StoredEntry` with hex-encoded byte fields.

#### 12.2.4 Methods

| Method                            | Description                                                              |
|-----------------------------------|--------------------------------------------------------------------------|
| `open()`                          | Open LevelDB, load `meta:latest` to set `currentIndex` and `latestHash`|
| `close()`                         | Close LevelDB handle                                                     |
| `submit(data, pubkey, sig)`       | Create a new entry at `currentIndex + 1`. Updates `meta:latest`.         |
| `addConfirmation(index, pubkey)`  | Add a peer confirmation. Idempotent (checks `confirmerPubkeys` for duplicates by hex comparison). |
| `getEntry(index)`                 | Retrieve a single entry by 1-based index.                                |
| `getLatest()`                     | Return the most recent entry.                                            |
| `getEntryCount()`                 | Return `currentIndex` (the number of entries).                           |
| `verify()`                        | Walk from index 1 to `currentIndex`, recomputing hashes and checking linkage. |
| `getRange(start, end)`            | Return entries in range `[start, min(end, currentIndex)]`.               |

**Indexing:** The shared ledger is **1-indexed** (first entry has index 1), unlike the local ledger which is 0-indexed.

### 12.3 Consensus

**File:** `src/ledger/consensus.ts`

The `LedgerConsensus` class implements pre-commit consensus for shared ledger entries. It is explicitly NOT Byzantine fault tolerant -- it assumes a majority of honest nodes.

#### 12.3.1 ConsensusConfig

```typescript
interface ConsensusConfig {
  quorumSize: number;           // Default: 2
  proposalTimeoutMs: number;    // Default: 30,000 (30s)
  maxPendingEntries: number;    // Default: 100
  maxClockSkewMs: number;       // Default: 60,000 (1 min)
}
```

**Validation:** `quorumSize` must be a positive integer. `maxPendingEntries` must be >= 1. Both throw `RangeError` on invalid values.

#### 12.3.2 EntryProposal Interface

```typescript
interface EntryProposal {
  data: Uint8Array;              // Raw application payload
  submitterPubkey: Uint8Array;   // Submitter's Ed25519 public key
  signature: Uint8Array;         // Submitter's signature over data
  timestamp: number;             // Unix ms at proposal creation
  hash: string;                  // SHA-256 hex of (data || timestamp || submitterPubkey)
  confirmations: Set<string>;    // Hex pubkeys of confirming peers
  status: 'pending' | 'confirmed' | 'rejected';
  proposedAt: number;            // Unix ms when locally created
}
```

#### 12.3.3 Hash Computations

**Proposal hash (`computeProposalHash`):**

```
SHA-256(data || timestamp_8bytes_BE || submitterPubkey)  -->  hex string
```

This hash includes the timestamp, making it unique per proposal timing.

**Content hash (`computeContentHash`):**

```
SHA-256("content:" || data || submitterPubkey)  -->  hex string
```

This hash does NOT include the timestamp, enabling cross-node deduplication of proposals for the same content.

#### 12.3.4 Methods

| Method                               | Description                                                                           |
|--------------------------------------|---------------------------------------------------------------------------------------|
| `propose(data, pubkey, sig)`         | Create a pending proposal. Returns existing if content dedup matches. Throws if max pending reached. |
| `proposeRemote(data, pubkey, sig, ts)` | Create/find a proposal with remote timestamp. Rejects timestamps > now + maxClockSkewMs. |
| `addConfirmation(hash, confirmerHex)` | Add a confirmation. Returns true if this caused quorum to be reached. Idempotent per confirmer. |
| `isFinalized(hash)`                  | Returns true if proposal status is 'confirmed'.                                       |
| `getProposal(hash)`                  | Look up a proposal by hash.                                                           |
| `getPendingProposals()`              | All proposals in 'pending' status.                                                     |
| `getFinalizedProposals()`            | All confirmed proposals, sorted by timestamp ascending, hash lexicographic tie-break.  |
| `getOrderedEntries()`               | Alias for `getFinalizedProposals()`. This is the canonical commit order.               |
| `findByContent(data, pubkey)`        | Find existing proposal by content hash (ignores timestamp). Used for cross-node dedup. |
| `reject(hash)`                       | Mark a pending proposal as rejected.                                                   |
| `pruneExpired()`                     | Remove pending proposals older than `proposalTimeoutMs`, terminal proposals older than `2x proposalTimeoutMs`. |

#### 12.3.5 Proposal Lifecycle

```
                      +----------+
                      |  propose |
                      +----+-----+
                           |
                           v
                      +---------+
                      | PENDING |
                      +----+----+
                           |
              +------------+-------------+
              |            |             |
              v            v             v
        +-----------+ +-----------+ +---------+
        | CONFIRMED | | REJECTED  | | EXPIRED |
        | (quorum)  | | (reject())| | (prune) |
        +-----------+ +-----------+ +---------+
```

**Proposal creation (`propose`):**

1. Compute content hash from data + submitterPubkey
2. Check `contentIndex` for existing proposal with same content:
   - If found and status is 'pending': return the existing proposal (dedup)
3. Check if max pending entries would be exceeded: throw if so
4. Compute proposal hash from data + timestamp + submitterPubkey
5. Create proposal with `status: 'pending'`, empty confirmations set
6. Store in `proposals` map and `contentIndex`

**Adding confirmations:**

1. Find proposal by hash
2. If not found or not pending: return false
3. Add confirmer pubkey to confirmations set (Set guarantees uniqueness)
4. If `confirmations.size >= quorumSize`: set status to 'confirmed', return true
5. Otherwise: return false

**Ordering:**

Finalized proposals are ordered by:
1. Timestamp ascending (earliest first)
2. Hash lexicographic ascending (tie-breaker)

```typescript
function compareByTimestampThenHash(a, b) {
  if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
  return a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0;
}
```

This deterministic ordering ensures all nodes commit entries in the same sequence, producing identical shared ledger chains.

**Pruning (`pruneExpired`):**

- **Pending proposals:** Pruned when `age > proposalTimeoutMs`
- **Confirmed/rejected proposals:** Pruned when `age > proposalTimeoutMs * 2` (retained longer for late confirmations)
- Also cleans up `contentIndex` entries pointing to pruned proposals

### 12.4 Ledger Sync Protocol

**File:** `src/ledger/ledger-sync.ts`

**Protocol ID:** `/leyline/ledger-sync/1.0.0`

#### 12.4.1 Wire Message Types

```typescript
type SyncMessageType = 'range-request' | 'range-response' | 'push-entry' | 'confirm-entry';
```

**RangeRequest:**
```typescript
{ type: 'range-request', senderPeerId, timestamp, startIndex: number, endIndex: number }
```

**RangeResponse:**
```typescript
{ type: 'range-response', senderPeerId, timestamp, entries: SerializedEntry[], totalEntries: number }
```

**PushEntry:**
```typescript
{ type: 'push-entry', senderPeerId, timestamp, entry: SerializedEntry }
```

**ConfirmEntry:**
```typescript
{ type: 'confirm-entry', senderPeerId, timestamp, entryIndex: number, confirmerPubkey: string }
```

#### 12.4.2 Stream Timeout

All incoming stream reads are wrapped with `withTimeout()`:

```typescript
async function* withTimeout<T>(source: AsyncIterable<T>, timeoutMs = 30_000)
```

If no message arrives within 30 seconds, the iterable terminates and the underlying iterator is properly cleaned up via `iterator.return?.()`.

#### 12.4.3 LedgerSync Class

**Constructor:**

```typescript
constructor(
  libp2p: Libp2p,
  ledger: SharedLedger,
  consensus: LedgerConsensus,
  localPubkey: Uint8Array,
  localPrivkey: Uint8Array,
  opts: {
    syncIntervalMs?: number;    // Default: 60,000 (60s)
    events?: LedgerSyncEvents;
  }
)
```

**Timers started in `start()`:**

| Timer            | Interval | Purpose                                              |
|------------------|----------|------------------------------------------------------|
| `syncInterval`   | 60s      | Periodic `syncWithAllPeers()`                        |
| `pruneInterval`  | 30s      | Periodic `consensus.pruneExpired()`                  |

#### 12.4.4 Range Requests

**`requestRange(peerId, startIndex, endIndex)`:**

1. Find the peer in connected peers
2. Open a stream
3. Send a `range-request` message
4. Read `range-response` messages (with 30s timeout)
5. Deserialize entries, fire `onEntryReceived` events
6. Return the entries

**Server-side handling:** Range requests are capped at 100 entries to prevent amplification attacks:

```typescript
const maxRangeSize = 100;
const cappedEnd = Math.min(req.endIndex, req.startIndex + maxRangeSize - 1);
```

#### 12.4.5 Push and Confirm Flow

**Sending a new entry (`pushEntry(peerId, entry)`):**

1. Open a stream to the peer
2. Send a `push-entry` message containing the serialized entry
3. Close the stream

**Broadcasting (`broadcastEntry(entry)`):**

Push to all connected peers via `Promise.allSettled`.

**Receiving a pushed entry (server-side handler):**

```
receive push-entry
  |
  v
validateReceivedEntry(entry)  -- verify submitter's signature over data
  |
  +--> Invalid: skip
  |
  +--> Valid:
       |
       +-- proposeAndMaybeCommit(entry.data, entry.submitterPubkey, entry.signature, [localPubkeyHex])
       |   (propose through consensus, add own confirmation)
       |
       +-- Send back confirm-entry:
           { entryIndex, confirmerPubkey: localPubkeyHex }
```

**Receiving a confirmation (server-side handler):**

```
receive confirm-entry
  |
  v
handleConfirmationForEntry(confirmerHex, entryIndex)
  |
  +-- Try to find the entry in the ledger
  |   |
  |   +--> Found: find matching proposal by content
  |   |    |
  |   |    +--> Found & pending: addConfirmation, maybe commit
  |   |
  |   +--> Not found: try all pending proposals (fallback)
  |
  +-- Also: ledger.addConfirmation(entryIndex, confirmerPubkey)
      (record on already-committed entries)
```

#### 12.4.6 Sync With All Peers

**Method:** `syncWithAllPeers()`

Called every 60 seconds. For each connected peer:

1. **Fork detection:** If local ledger has entries, request the entry at the boundary (current local count) from the peer. Compare hashes. If they differ, log a warning and skip this peer -- their chain has diverged.

2. **Request missing entries:** Request up to 100 entries beyond the local count:
   ```
   requestRange(peerId, localCount + 1, localCount + 100)
   ```

3. **Validate and propose:** For each received entry:
   - Verify the submitter's signature
   - If valid: call `proposeAndMaybeCommit()` with the entry's existing confirmer pubkeys

#### 12.4.7 proposeAndMaybeCommit

**Method:** `proposeAndMaybeCommit(data, submitterPubkey, signature, confirmerPubkeyHexes = [])`

This is the central consensus integration point:

1. Check for an existing proposal by content (cross-node dedup)
2. If no matching pending proposal exists, create one via `consensus.propose()`
3. Add each confirmer pubkey as a confirmation
4. If any confirmation causes quorum to be reached:
   - Call `commitFinalized(proposal.hash)` which submits to the shared ledger
   - Return true
5. If already finalized, commit and return true
6. Otherwise return false

---

## 13. MagicNode Orchestration

**File:** `src/node/magic-node.ts`

`MagicNode` is the central orchestrator class that wires together all subsystems.

### 13.1 Internal State

| Field                  | Type                               | Description                                     |
|------------------------|------------------------------------|-------------------------------------------------|
| `config`               | `MagicConfig`                      | Merged configuration                            |
| `libp2p`               | `Libp2p \| null`                   | libp2p node instance                            |
| `tagPubSub`            | `TagPubSub \| null`                | Tag-based pub/sub layer                         |
| `trustPolicy`          | `PersistentTrustPolicy`            | LevelDB-backed trust policy                     |
| `spamFilter`           | `PersistentSpamFilter`             | LevelDB-backed spam filter                      |
| `localLedger`          | `LocalLedger`                      | Append-only local audit ledger                  |
| `sharedLedger`         | `SharedLedger`                     | Distributed provable ledger                     |
| `peerExchange`         | `PeerExchange \| null`             | Peer exchange protocol handler                  |
| `ledgerSync`           | `LedgerSync \| null`               | Ledger sync protocol handler                    |
| `directMessage`        | `DirectMessageProtocol \| null`    | Direct message protocol handler                 |
| `serviceRegistry`      | `ServiceRegistry`                  | In-memory service registry                      |
| `discoveryProtocol`    | `DiscoveryProtocol \| null`        | Discovery protocol handler                      |
| `inboxClient`          | `InboxClient \| null`              | Inbox protocol client                           |
| `ledgerConsensus`      | `LedgerConsensus`                  | Pre-commit consensus engine                     |
| `publicKey`            | `Uint8Array`                       | This node's Ed25519 public key                  |
| `privateKey`           | `Uint8Array`                       | This node's Ed25519 private key seed            |
| `events`               | `MagicNodeEvents`                  | Event callbacks                                 |
| `gossipHandler`        | Event handler \| null              | GossipSub message handler (for cleanup)         |
| `peerConnectHandler`   | Event handler \| null              | Peer connect handler (for cleanup)              |
| `peerDisconnectHandler`| Event handler \| null              | Peer disconnect handler (for cleanup)           |
| `ledgerSubmitLock`     | `Promise<void>`                    | Serialization lock for shared ledger submits    |
| `reAdvertiseTimer`     | `setInterval` handle \| null       | 4-minute service re-advertisement timer         |
| `inboundTimestamps`    | `number[]`                         | Global inbound rate limit timestamps            |
| `payloadBudgets`       | `Map<string, {bytes, windowStart}>`| Per-sender payload byte budgets                 |
| `paused`               | `boolean`                          | Inbound delivery pause flag                     |

### 13.2 Constructor

```typescript
constructor(config: Partial<MagicConfig>, events: MagicNodeEvents = {})
```

**Constructor actions:**

1. Merge config: `this.config = mergeConfig(config)`
2. Create persistent stores:
   - `PersistentTrustPolicy` at `{dataDir}/trust`
   - `PersistentSpamFilter` at `{dataDir}/spam`, with `maxSeenMessages` capacity
   - `LocalLedger` at `{dataDir}/local-ledger`
   - `SharedLedger` at `{dataDir}/shared-ledger`
3. Create in-memory stores:
   - `ServiceRegistry` (empty)
   - `LedgerConsensus` (default config)
4. Store event callbacks

### 13.3 MagicNodeEvents Interface

```typescript
interface MagicNodeEvents {
  onMessage?: (msg: MagicMessage, tag: string) => void;
  onDirectMessage?: (envelope: DirectEnvelope) => void;
  onPeerConnected?: (peerId: string) => void;
  onPeerDisconnected?: (peerId: string) => void;
}
```

### 13.4 Start Sequence

See Section 1.7 for the detailed bootstrap flow diagram. Key operations in order:

1. `initProto()` -- Load protobuf schema
2. `IdentityStore.load()` -- Load or generate identity
3. `generateKeyPairFromSeed('Ed25519', privateKey)` -- Derive stable libp2p key
4. `createLibp2p(...)` -- Create libp2p node with all transports and services
5. Create `TagPubSub`, subscribe to tags and discovery
6. Wire GossipSub event handler, peer connect/disconnect handlers
7. Open all persistent stores (trust, spam, local ledger, shared ledger)
8. Start `PeerExchange` protocol
9. Start `LedgerSync` protocol
10. Start `DirectMessageProtocol` with trust checker
11. Start `DiscoveryProtocol` with trust checker
12. Auto-register service if `advertisedTags` configured
13. Start re-advertise timer (4 minutes)
14. Log startup info

### 13.5 Stop Sequence

1. Clear `reAdvertiseTimer`
2. Stop `DiscoveryProtocol`
3. Stop `DirectMessageProtocol`
4. Stop `PeerExchange`
5. Stop `LedgerSync`
6. Close `LocalLedger`
7. Close `SharedLedger`
8. Close `PersistentTrustPolicy`
9. Close `PersistentSpamFilter`
10. Remove GossipSub event listener
11. Remove peer connect/disconnect listeners
12. Stop libp2p
13. Null out references

### 13.6 Ledger Submit Lock

The `submitToSharedLedger(data)` method uses a promise chain to serialize concurrent calls:

```typescript
async submitToSharedLedger(data: Uint8Array): Promise<void> {
  const prev = this.ledgerSubmitLock;
  let resolve!: () => void;
  this.ledgerSubmitLock = new Promise<void>((r) => { resolve = r; });
  try {
    await prev;
    await this.submitToSharedLedgerInner(data);
  } finally {
    resolve();
  }
}
```

This pattern ensures that concurrent calls to `submitToSharedLedger` execute sequentially, preventing race conditions where two submissions could compute the same `prevHash` and create a fork.

**Inner submit logic (`submitToSharedLedgerInner`):**

1. Sign the data with the local private key
2. If `ledgerSync` is available:
   a. Record the entry count before submission
   b. Call `ledgerSync.proposeAndMaybeCommit()` with data, pubkey, signature, and self as initial confirmer
   c. If count increased (entry was committed): get the latest entry and broadcast it to peers
3. If `ledgerSync` is not available: fall back to direct `sharedLedger.submit()`

### 13.7 waitForPeers

**Method:** `waitForPeers(minPeers = 1, timeoutMs = 15_000): Promise<number>`

Bots **must** call this after `start()` and before broadcasting to ensure the GossipSub mesh has formed.

**Implementation:**

1. Poll `getPeerCount()` every 500ms
2. Once `count >= minPeers`: wait an additional 2 seconds for GossipSub mesh heartbeat to propagate subscriptions
3. If `timeoutMs` elapses before reaching `minPeers`: return current count anyway
4. Return final peer count

The extra 2-second delay is critical. Even though TCP connections are established, GossipSub requires a heartbeat cycle (~1 second) to exchange subscription information and build the mesh. Without this delay, messages sent immediately after the first peer connects may be silently dropped because the mesh has not yet formed.

### 13.8 Public API Summary

| Category        | Method                                                              | Description                                         |
|-----------------|---------------------------------------------------------------------|-----------------------------------------------------|
| **Messaging**   | `broadcast(tags, payload, type?)`                                   | Broadcast a message to tags                         |
|                 | `advertise(tags, payload)`                                          | Advertise a service (ADVERTISE type)                |
|                 | `discover(tags, query)`                                             | Send a discovery query (DISCOVER type)              |
|                 | `sendDirect(targetPeerId, payload, recipientPubkeyHex?)`            | Send a direct (optionally encrypted) message        |
| **Pub/Sub**     | `subscribe(tag)`                                                    | Subscribe to a tag at runtime                       |
|                 | `unsubscribe(tag)`                                                  | Unsubscribe from a tag                              |
|                 | `onTag(tag, handler)`                                               | Register per-tag handler                            |
|                 | `onTagQueued(tag, handler, maxQueueSize?)`                          | Register sequential-processing handler              |
| **Trust**       | `allowAgent(pubkeyHex)`                                             | Whitelist an agent                                  |
|                 | `blockAgent(pubkeyHex)`                                             | Blacklist an agent (overrides allow)                |
|                 | `allowTag(pubkeyHex, tag)`                                          | Allow agent on specific tag                         |
|                 | `blockTag(pubkeyHex, tag)`                                          | Block agent from specific tag                       |
|                 | `allowTagOpen(tag)`                                                 | Open tag to all senders                             |
|                 | `closeTag(tag)`                                                     | Close an open tag                                   |
|                 | `isTagOpen(tag)` / `getOpenTags()`                                  | Query open tag state                                |
| **Discovery**   | `registerService(opts)`                                             | Register a local service                            |
|                 | `discoverServices(query)`                                           | Query all peers for services                        |
| **Ledger**      | `submitToSharedLedger(data)`                                        | Submit to shared ledger via consensus               |
| **Control**     | `pause()` / `resume()` / `isPaused()`                               | Pause/resume inbound delivery                       |
|                 | `waitForPeers(minPeers?, timeoutMs?)`                               | Wait for mesh formation                             |
| **Info**        | `getPublicKeyHex()` / `getFingerprint()`                            | Identity info                                       |
|                 | `getPeerCount()` / `getMultiaddrs()`                                | Network info                                        |
| **Internals**   | `getLocalLedger()` / `getSharedLedger()`                            | Access ledger instances                             |
|                 | `getPeerExchange()` / `getLedgerSync()`                             | Access protocol instances                           |
|                 | `getDirectMessage()` / `getServiceRegistry()`                      | Access protocol instances                           |
|                 | `getDiscoveryProtocol()` / `getLedgerConsensus()`                   | Access protocol instances                           |

---

## 14. Configuration System

### 14.1 MagicConfig Interface

**File:** `src/config/config.ts`

```typescript
interface MagicConfig {
  listenPort: number;                  // Port to listen on
  listenAddresses: string[];           // Multiaddr listen addresses
  seedNodes: string[];                 // Bootstrap seed node multiaddrs
  isSeedNode: boolean;                 // Whether this is a seed node
  dataDir: string;                     // Directory for persistent data
  maxPayloadSize: number;              // Max message payload bytes
  defaultTtl: number;                  // Default TTL for outgoing messages
  rateLimitPerMinute: number;          // Per-sender rate limit
  maxInboundPerMinute: number;         // Global inbound cap
  maxPayloadBytesPerMinute: number;    // Per-sender payload byte budget
  autoBlockThreshold: number;          // Spam count to trigger auto-block
  maxSeenMessages: number;             // Dedup seen-set capacity
  subscribedTags: string[];            // Tags to subscribe to
  advertisedTags: string[];            // Tags to advertise
  enableWebSocket: boolean;            // Enable WS transport
  enableRelay: boolean;                // Enable circuit relay transport
  webSocketPort: number;               // WebSocket listener port
}
```

### 14.2 Default Values

```typescript
const DEFAULT_CONFIG: MagicConfig = {
  listenPort: 9876,
  listenAddresses: ['/ip4/0.0.0.0/tcp/9876', '/ip4/0.0.0.0/tcp/9877/ws'],
  seedNodes: [...DEFAULT_SEED_NODES],   // 4 seed nodes (DNS multiaddrs)
  isSeedNode: false,
  dataDir: './data',
  maxPayloadSize: 262144,               // 256 KB
  defaultTtl: 7,
  rateLimitPerMinute: 60,
  maxInboundPerMinute: 200,
  maxPayloadBytesPerMinute: 1_048_576,  // 1 MB
  autoBlockThreshold: 10,
  maxSeenMessages: 100000,
  subscribedTags: [],
  advertisedTags: [],
  enableWebSocket: true,
  enableRelay: true,
  webSocketPort: 9877,
};
```

### 14.3 mergeConfig Behavior

**Function:** `mergeConfig(partial: Partial<MagicConfig>): MagicConfig`

1. Shallow merge: `{ ...DEFAULT_CONFIG, ...partial }`
2. **Listen address rebuild:** If the user provided `listenPort` or `webSocketPort` but NOT custom `listenAddresses`, rebuild the listen addresses from the port values:
   ```
   ["/ip4/0.0.0.0/tcp/{listenPort}"]
   + (if enableWebSocket) ["/ip4/0.0.0.0/tcp/{webSocketPort}/ws"]
   ```
3. **Seed node handling:** If `isSeedNode` is true and `seedNodes` was explicitly set to an empty array, clear the seed list. Otherwise, seed nodes bootstrap to the OTHER default seeds to form a mesh. libp2p ignores its own addresses, so including yourself in the seed list is harmless.
4. **Warning:** If `isSeedNode` is true, log a warning: "use the SeedNode class instead of MagicNode to avoid misconfiguration."

### 14.4 CLI Usage

**File:** `src/cli.ts`

```bash
# Start a regular node
node dist/cli.js --port 9877 --tags "game:chess,rank:beginner" --seeds "/ip4/..."

# Start a seed node
node dist/cli.js --seed

# Start without seeds (isolated)
node dist/cli.js --no-seeds

# Default: uses port 9876, connects to default seeds
node dist/cli.js
```

**Flags:**

| Flag          | Description                                               |
|---------------|-----------------------------------------------------------|
| `--seed`      | Run as a seed node (uses `SeedNode` class)                |
| `--no-seeds`  | Disable bootstrap entirely (empty seed list)              |
| `--port N`    | Set listen port (default 9876)                            |
| `--seeds A,B` | Override seed nodes (comma-separated multiaddrs)          |
| `--tags A,B`  | Set subscribed tags (comma-separated)                     |

The CLI sets `dataDir` to `./data/node-{port}` to allow running multiple nodes on the same machine.

**Graceful shutdown:** SIGINT and SIGTERM handlers call `node.stop()` then `process.exit(0)`.

### 14.5 Data Directory Layout

```
{dataDir}/
  identity.json              -- Ed25519 keypair (mode 0o600)
  trust/                     -- PersistentTrustPolicy LevelDB
    trust:{pubkeyHex}  -->   JSON AgentPolicyRecord
    meta:openTags      -->   JSON string[]
  spam/                      -- PersistentSpamFilter LevelDB
    spam:{pubkeyHex}   -->   count (decimal string)
  local-ledger/              -- LocalLedger LevelDB
    00000000000000000000  --> JSON LedgerEntry (index 0)
    00000000000000000001  --> JSON LedgerEntry (index 1)
    __count__             --> count (decimal string)
  shared-ledger/             -- SharedLedger LevelDB
    entry:1              -->  JSON SharedLedgerEntry
    entry:2              -->  JSON SharedLedgerEntry
    meta:latest          -->  JSON { index, hash }
  seed-peers/                -- [Seed nodes only] LevelDB
    peer:{peerId}        -->  JSON StoredPeer
```

---

## Appendix A: Complete Data Flow -- Message Lifecycle

The following diagram traces a message from creation to delivery across two nodes connected through a seed node:

```
  Bot A (Sender)                  Seed Node                    Bot B (Receiver)
  ==============                  =========                    ================

  1. createMessage()
     - randomBytes(16) -> nonce
     - Date.now() -> timestamp
     - SHA-256(payload||tags||ts||nonce) -> id
     - Ed25519.sign(payload||tags||ts||nonce) -> signature
     |
  2. serializeMessage() [protobuf]
     |
  3. tagPubSub.publish(tags, data)
     - For each tag "T":
       gossipsub.publish("magic/tag/T", data)
     |
  4. localLedger.append(data, 'sent')
     |
     +----------> GossipSub relay ---------> (topic mirroring)
                                              |
                                         messageBuffer.push(topic, data, sha256(data))
                                              |
                                         GossipSub relay ---------> Bot B receives
                                                                      |
                                                               handleIncomingMessage()
                                                                      |
                                                               5. Pause check: not paused
                                                               6. Deserialize: protobuf decode
                                                               7. Validate: structure checks pass
                                                               8. Dedup: new message ID
                                                               9. Rate limit: within limit
                                                              10. Global cap: within limit
                                                              11. Payload budget: within limit
                                                              12. Trust: isAllowed(senderHex, tags)
                                                              13. Signature: Ed25519 verify OK
                                                              14. ACCEPT:
                                                                  - localLedger.append('received')
                                                                  - inboxClient.markReceived(ts)
                                                                  - tagPubSub.handleMessage()
                                                                  - events.onMessage(msg, topic)
```

## Appendix B: Protocol Summary Table

| Protocol                          | Port/Transport     | Direction      | Framing              | Encoding       |
|-----------------------------------|--------------------|----------------|----------------------|----------------|
| GossipSub (pub/sub)               | TCP 9876           | Bidirectional  | libp2p native        | Protobuf       |
| `/leyline/peer-exchange/1.0.0`    | TCP 9876 (muxed)   | Request/Response| it-length-prefixed  | JSON           |
| `/leyline/ledger-sync/1.0.0`      | TCP 9876 (muxed)   | Bidirectional  | it-length-prefixed   | JSON           |
| `/leyline/direct/1.0.0`           | TCP 9876 (muxed)   | One-way + relay| it-length-prefixed   | JSON + base64  |
| `/leyline/discovery/1.0.0`        | TCP 9876 (muxed)   | Request/Response| it-length-prefixed  | JSON           |
| `/leyline/inbox/1.0.0`            | TCP 9876 (muxed)   | Request/Response| it-length-prefixed  | JSON + base64  |

## Appendix C: Dependency Graph

```
@noble/ed25519          -- Ed25519 signing/verification
@noble/curves/ed25519   -- Edwards-to-Montgomery key conversion (X25519)
@noble/ciphers/chacha   -- XChaCha20-Poly1305 authenticated encryption

libp2p                  -- P2P networking framework
@libp2p/tcp             -- TCP transport
@libp2p/websockets      -- WebSocket transport
@libp2p/circuit-relay-v2 -- Circuit relay (NAT traversal)
@libp2p/dcutr           -- Direct Connection Upgrade through Relay
@libp2p/bootstrap       -- Bootstrap peer discovery
@libp2p/identify        -- Peer identification protocol
@libp2p/crypto          -- libp2p key generation (generateKeyPairFromSeed)
@libp2p/peer-id         -- PeerId utilities

@chainsafe/libp2p-gossipsub -- GossipSub pub/sub protocol
@chainsafe/libp2p-noise     -- Noise encryption
@chainsafe/libp2p-yamux     -- Yamux stream multiplexing

level                   -- LevelDB for Node.js (persistent storage)
protobufjs              -- Protocol Buffers runtime
it-pipe                 -- Async iterator piping
it-length-prefixed      -- Length-prefixed framing for streams
uint8arrays             -- Uint8Array encoding utilities
```

## Appendix D: Glossary

| Term              | Definition                                                                          |
|-------------------|-------------------------------------------------------------------------------------|
| **Agent**         | An Ed25519 identity on the network, identified by its public key hex                |
| **Tag**           | A string label used for pub/sub routing (maps to GossipSub topic `magic/tag/{tag}`) |
| **Open Tag**      | A tag that any agent (even unwhitelisted) can send on                               |
| **Fingerprint**   | First 16 hex chars of SHA-256(publicKey), used for logging                          |
| **Seed Node**     | Operator-run bootstrap node for peer discovery and message relay                    |
| **Topic Mirroring** | Seed node behavior of subscribing to any GossipSub topic its peers use             |
| **Deny-First**    | Trust model where all unknown senders are blocked by default                        |
| **Quorum**        | Minimum confirmations required for a shared ledger entry to be finalized            |
| **Proposal**      | A candidate entry for the shared ledger, awaiting peer confirmations                |
| **Envelope**      | Wire format for direct messages, carrying payload + routing metadata                |
| **Wire Format**   | The serialization format used for network transport (protobuf or JSON)              |
| **Shadow Map**    | PersistentTrustPolicy's parallel tracking of tag state for LevelDB persistence      |
| **Content Hash**  | SHA-256 of data + submitter, used for cross-node proposal deduplication             |
