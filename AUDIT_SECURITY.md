# Security Audit

## Implemented Security Measures

### Ed25519 Signatures
- **Status**: IMPLEMENTED + VERIFIED
- All game action payloads include `signature` field
- `signPayload()` uses canonical JSON (sorted keys, no whitespace) for deterministic signing
- `verifyPayload()` strips the signature field before verification
- **Host-side verification**: DriftHost verifies application-level signatures on all signed DM types (challenge:solution, build:request, upgrade:request, alliance:accept, alliance:leave, resource:transfer)
- Leyline's MagicNode transport-layer signatures protect all broadcasts and DMs

### Encrypted Direct Messages
- **Status**: IMPLEMENTED (via Leyline SDK)
- Challenge solutions submitted via encrypted DM (X25519 + XChaCha20-Poly1305)
- Build requests via encrypted DM
- Prevents front-running of challenge solutions

### Trust Policy
- **Status**: IMPLEMENTED
- Deny-first trust model via Leyline's PersistentTrustPolicy
- `game:drift` tag opened for lobby joins (`allowTagOpen`)
- `game:drift/spectate` tag opened for spectators
- Individual players trusted via `allowAgent` on join
- Sector tags opened as needed

### World Seed Commitment
- **Status**: IMPLEMENTED
- Seed committed to shared ledger before game starts
- Enables post-game verification of challenge fairness
- Challenges deterministically generated from seed + coords + tick

### Challenge Anti-Cheating
- **Status**: IMPLEMENTED + ENHANCED (Session 4)
- Challenges include current tick, limiting pre-computation to 1 tick window
- Solutions verified computationally by host via `verifyAnySolution` dispatcher
- Three challenge types: hash-preimage, optimization, pattern-match
- Solutions submitted via encrypted DM (not public broadcast)
- Already-claimed nodes reject duplicate solutions
- Challenge type deterministically assigned from seed (not host-chosen)

### Replay Protection
- **Status**: IMPLEMENTED (Session 3)
- SHA-256 hash of message payload bytes tracked in dedup cache
- Duplicate messages silently rejected
- Cache auto-prunes entries older than MESSAGE_MAX_AGE_MS (2 minutes)
- Cache size capped at DEDUP_CACHE_SIZE (10,000) with overflow pruning
- All signed messages include unique 16-byte random nonce (via `generateNonce()`)
- Nonce ensures same logical message produces different payload bytes each time

### Timestamp Validation
- **Status**: IMPLEMENTED (Session 3)
- Messages with timestamps older than 2 minutes are rejected
- Messages with timestamps more than 30 seconds in the future are rejected (allows clock skew)
- Stale/future messages count toward rate limiting

### Message Validation
- **Status**: IMPLEMENTED (Session 3)
- `validateMessage()` checks required fields for each DM message type
- Missing or invalid fields rejected before processing
- Validation covers: challenge:solution, build:request, player:join, player:leave, alliance:accept, resource:transfer, upgrade:request, craft:request

### Rate Limiting
- **Status**: IMPLEMENTED + ENHANCED (Session 3)
- Leyline's built-in SpamFilter provides 60 msg/min per sender
- Application-level invalid request tracking: per-player per-tick counter
- **Cooldown system**: Players exceeding 10 invalid requests per tick enter 30-second cooldown
- During cooldown, all DMs from the player are silently rejected
- Cooldowns auto-expire and are pruned during tick processing
- Counters reset each tick

### Sender Verification
- **Status**: IMPLEMENTED + HARDENED (Session 11)
- DM handler verifies envelope senderPubkeyHex matches claimed pubkey in payload
- Rejects DMs from unregistered players for ALL message types (sector:enter exemption removed in Session 11)
- Pubkey mismatches logged and counted toward rate limiting
- Craft request crafter pubkey verified against envelope sender

### Disconnect Handling
- **Status**: IMPLEMENTED (Session 4)
- Peer disconnect detected via MagicNode transport callback
- In-progress builds cancelled with full resource refund
- In-progress crafts cancelled with full input resource refund
- Player state preserved for reconnection (inventory, nodes, explored sectors)
- Subscribed sectors cleared to start decay countdown
- No resource loss from unexpected disconnection

### Resource Balance Caps
- **Status**: IMPLEMENTED (Session 5)
- All resource inventories capped at MAX_RESOURCE_BALANCE (10,000)
- Applied to: tick production, windfall events, crafting outputs, resource transfers
- Prevents unbounded resource accumulation

### Alliance Limits
- **Status**: IMPLEMENTED (Session 5)
- Maximum 3 alliances per player (MAX_ALLIANCES_PER_PLAYER)
- Prevents alliance spam and excessive cooperation exploitation

### Sector Enter Rate Limiting
- **Status**: IMPLEMENTED (Session 5)
- 2-second cooldown between sector:enter messages per player
- Prevents rapid automated sector scanning

### Transfer Validation
- **Status**: IMPLEMENTED + HARDENED (Session 11)
- Transfer amounts must be positive integers
- Non-numeric, negative, or fractional amounts rejected
- Resource keys validated against RESOURCE_TYPES allowlist (CRYSTAL, ORE, PLASMA)
- Prevents prototype pollution via arbitrary keys (__proto__, constructor, etc.)
- Key validation runs before amount validation and balance checks

### World Bounds Checking
- **Status**: IMPLEMENTED (Session 5)
- MAX_EXPLORE_RADIUS (50) limits world generation
- Out-of-bounds sector:enter requests rejected
- Prevents resource exhaustion from unbounded sector generation

### Ledger Recording
- **Status**: IMPLEMENTED
- All state changes recorded: claims, builds, decay, session summaries, alliances, transfers
- Ledger entries include tick and timestamp
- Enables independent score verification

### DM Serialisation (Session 6)
- **Status**: IMPLEMENTED
- All incoming DMs processed through a promise-based serialisation queue
- Prevents race conditions when two players submit solutions for the same node simultaneously
- Without serialisation, both could pass the owner-null check concurrently
- Queue ensures first-come-first-claimed atomicity

### Tick Overlap Guard (Session 6)
- **Status**: IMPLEMENTED
- Boolean guard prevents concurrent tick execution
- If a tick takes longer than the interval, subsequent ticks are skipped
- Prevents inconsistent state from overlapping tick processing

### Graceful Shutdown DM Drain (Session 6)
- **Status**: IMPLEMENTED
- On shutdown, host awaits completion of all in-flight DM processing
- Prevents state corruption from partially-processed messages during shutdown

### Cross-Game Reputation (Session 6)
- **Status**: IMPLEMENTED
- ReputationComputer derives scores from ledger entries per §1.2.6 spec
- Deterministic: same entries → same scores across all network nodes
- Covers territory, exploration, and cooperation scoring categories

### Pubkey Format Validation (Session 7)
- **Status**: IMPLEMENTED
- All pubkeyHex fields validated as 64-character hex strings (case-insensitive)
- Applied to: player:join, player:leave, challenge:solution, build:request, sector:enter
- Rejects malformed pubkeys before game logic processes them
- Prevents potential issues from invalid key formats

### Join Rate Limiting (Session 7)
- **Status**: IMPLEMENTED
- JOIN_COOLDOWN_MS (10,000ms / 10s) between join messages per pubkey
- Prevents reconnection spam attacks that could overwhelm the host
- Rate limit applied before any trust or state changes

### Sector Overcrowding Protection (Session 7)
- **Status**: IMPLEMENTED
- MAX_PLAYERS_PER_SECTOR (20) limits concurrent players per sector
- Already-subscribed players not blocked on re-entry
- Prevents resource exhaustion from sector overload

### Long-Session Memory Safety (Session 7)
- **Status**: IMPLEMENTED
- cleanupStaleMaps() runs every 50 ticks
- Prunes: lastSectorEnterTime, lastJoinTime, coBuildsCount, resourceTransfersCount
- Prevents unbounded memory growth during very long game sessions

### Per-Tick Challenge Rotation (Session 8)
- **Status**: IMPLEMENTED
- Unclaimed nodes get challenges regenerated each tick using seed+nodeId+tick
- Challenge type (hash-preimage/optimization/pattern-match) may change per tick
- Prevents bots from specializing in a single challenge type
- Dynamic difficulty scales with active bots per sector
- Challenges remain deterministic and independently verifiable

### Validation Pipeline Isolation (Session 8)
- **Status**: IMPLEMENTED
- DmValidator module isolates all message validation (dedup, timestamps, signatures, cooldowns)
- AllianceManager module isolates alliance lifecycle (prevents logic bypass)
- Each module independently testable with 30 dedicated unit tests

### Upgrade Pubkey Verification (Session 9)
- **Status**: IMPLEMENTED
- upgrade:request DMs now verify claimed builderPubkeyHex matches envelope sender
- Previously missing check that existed for other DM types (challenge:solution, build:request, craft:request)
- Prevents spoofed upgrade requests using another player's identity

### Self-Alliance Prevention (Session 9)
- **Status**: IMPLEMENTED
- AllianceManager rejects formAlliance when proposer === accepter
- Prevents degenerate self-alliances that could exploit cooperation scoring

### Upgrade Request Field Validation (Session 10)
- **Status**: IMPLEMENTED
- upgrade:request DMs now validated for required `sector` and `builderPubkeyHex` fields
- Previously only checked signature and ownership but not field presence
- Prevents malformed upgrade requests from reaching game logic

### Static Import Fix (Session 10)
- **Status**: FIXED
- `getBuildCost` was loaded via dynamic `import()` which could fail at runtime
- Replaced with static import for compile-time safety and deterministic module resolution
- Eliminates potential race condition where dynamic import resolves after state change

### Resource Key Sanitization (Session 11)
- **Status**: IMPLEMENTED
- resource:transfer handler validates resource keys against RESOURCE_TYPES allowlist
- Only CRYSTAL, ORE, PLASMA accepted as valid resource keys
- Prevents prototype pollution attacks via __proto__, constructor, etc.
- Prevents injection of arbitrary resource types

### DM Registration Enforcement (Session 11)
- **Status**: IMPLEMENTED
- Removed sector:enter exemption from registered-player check
- ALL DM types now require sender to be a registered player
- Prevents unauthenticated peers from mutating scoring state or triggering broadcasts
- Players must complete join flow before any DM interactions

### DM Handler Isolation (Session 12)
- **Status**: IMPLEMENTED
- DmDispatcher module isolates all DM routing and handler logic from DriftHost
- Each DM handler independently testable (40 dedicated unit tests)
- Pubkey mismatch detection for all 6 DM types verified in isolation
- Build/craft resource rollback on failure paths tested independently
- drift-host.ts reduced from 1,593 to 868 lines, reducing attack surface

### Process-Level Error Handling (Session 14)
- **Status**: IMPLEMENTED
- `unhandledRejection` handlers in start-host.ts and start-player.ts catch uncaught async errors
- `try/catch` in signal handlers (SIGINT/SIGTERM) prevents shutdown crashes from masking errors
- Prevents silent process exits that could leave game state in an inconsistent state
- All entry point logging migrated from console.* to structured Logger

### Save Failure Detection (Session 14)
- **Status**: IMPLEMENTED
- StatePersistence.save() now returns boolean indicating success/failure
- Callers (shutdown handlers, periodic saves) can detect and log save failures
- Prevents silent data loss during state persistence

### Spectator Web Server Security (Session 15)
- **Status**: IMPLEMENTED
- HTTP server only serves files from the static `public/` directory
- Path traversal prevention: `..` sequences stripped from request paths
- No authentication required for spectator connections (read-only viewers)
- WebSocket connections are one-way (server → browser), no user input processed
- Spectator server is isolated from game logic — crashes don't affect host
- Embedded and standalone modes both safe

### Teleport Security (Session 16)
- **Status**: IMPLEMENTED
- Teleport requests validated via DmDispatcher with full security pipeline:
  - Sender pubkey mismatch check (claimed vs. envelope)
  - Unregistered player rejection (all DMs require registration)
  - 10-second per-player cooldown (TELEPORT_COOLDOWN_MS) prevents spam
  - Source sector subscription validation (player must be in source sector)
  - Source/destination teleporter completion check (buildProgress >= 100)
  - Ownership validation (player or ally must own both teleporters)
  - Same-sector rejection (source and destination must differ)
- Alliance-aware: can use allied players' teleporters
- Message validation: teleport:request requires fromSector, fromNodeId, toSector, toNodeId, valid playerPubkeyHex
- Signed teleport requests: Ed25519 over canonical JSON (createTeleportRequest with signature)
- Tampering detection: verified in tests (tampered destination field invalidates signature)
- No resource cost bypass: teleportation doesn't skip sector entry scoring

### Snapshot Validation (Session 17)
- **Status**: IMPLEMENTED
- StatePersistence.validateSnapshot() checks structural integrity before restore
- Validates: seed (non-empty string), currentTick (non-negative integer), timestamp (positive)
- Validates: sectors array with key, coords (numeric x/y), nodes array, terrain string
- Validates: players array with pubkeyHex (64-char hex), peerId, inventory (object), subscribedSectors
- Validates: alliances array with id, name, members array
- Validates: buildQueue entries with nodeId, sectorKey, structureType, builderPubkey, ticksRemaining
- load() returns null for invalid snapshots instead of crashing on malformed data
- Prevents host crash from corrupted or tampered snapshot files

### HTTP Security Headers (Session 17)
- **Status**: IMPLEMENTED
- `X-Content-Type-Options: nosniff` prevents MIME type sniffing attacks
- `X-Frame-Options: SAMEORIGIN` prevents clickjacking via iframe embedding
- `Cache-Control: no-cache` for HTML (fresh on every request)
- `Cache-Control: public, max-age=300` for static assets (CSS/JS cached 5 min)

## Security Concerns

### Low Priority
1. **Host manipulation detection**: While seed is committed to ledger and challenges are deterministic, there's no mechanism for players to verify host behavior in real-time.
2. **Alliance signature verification**: Alliance agreements requiring multi-party signatures not yet implemented.

## Threat Model Coverage

| Threat | Mitigation | Status |
|--------|-----------|--------|
| Front-running solutions | Encrypted DMs | DONE |
| Pre-computation | Tick in challenge seed | DONE |
| Replay attacks | Dedup cache + nonce + timestamp validation | DONE |
| Host manipulation | Seed commitment + deterministic challenges | DONE |
| Sybil attacks | Leyline identity + cross-game reputation | DONE |
| Message spoofing | Ed25519 transport + application signatures | DONE |
| Resource manipulation | Server-authoritative state | DONE |
| Pubkey impersonation | Envelope sender verification | DONE |
| Request flooding | Cooldown system (30s after 10 invalid/tick) | DONE |
| Alliance abuse | Same-sector/alliance checks + alliance limit | DONE |
| Teleport spam | Per-player 10s cooldown + sector subscription check | DONE |
| Teleport spoofing | Pubkey mismatch check + Ed25519 signature | DONE |
| Message tampering | Application-level Ed25519 verification | DONE |
| Stale message injection | Timestamp validation (2min window) | DONE |
| Malformed messages | Field validation before processing | DONE |
| Resource overflow | MAX_RESOURCE_BALANCE cap on all sources | DONE |
| Sector scanning | 2s cooldown between sector:enter | DONE |
| Transfer manipulation | Positive integer validation | DONE |
| World exhaustion | MAX_EXPLORE_RADIUS bounds checking | DONE |
| Simultaneous claims | DM serialisation queue | DONE |
| Tick overlap | Boolean processing guard | DONE |
| Shutdown corruption | DM queue drain before save | DONE |
| Reconnect spam | JOIN_COOLDOWN_MS (10s) per pubkey | DONE |
| Sector overload | MAX_PLAYERS_PER_SECTOR (20) cap | DONE |
| Malformed pubkeys | 64-char hex validation on all types | DONE |
| Long-session memory leak | Periodic stale map cleanup (every 50 ticks) | DONE |
| Challenge specialization | Per-tick challenge rotation (type may change) | DONE |
| Upgrade spoofing | Envelope sender vs claimed pubkey verification | DONE |
| Self-alliance scoring exploit | AllianceManager rejects proposer === accepter | DONE |
| Malformed upgrade requests | Field validation for sector + builderPubkeyHex | DONE |
| Dynamic import failure | Static import of getBuildCost for compile-time safety | DONE |
| Prototype pollution | Resource key allowlist on transfers | DONE |
| Unauthenticated sector:enter | Registration required for all DM types | DONE |
| Uncaught async errors | unhandledRejection handlers in entry points | DONE |
| Signal handler crashes | try/catch in SIGINT/SIGTERM handlers | DONE |
| Silent save failures | StatePersistence.save() returns boolean | DONE |
| Corrupted snapshot restore | validateSnapshot() rejects malformed snapshots | DONE |
| Path traversal (URL-encoded) | decodeURIComponent + publicDir containment | DONE |
| Missing security headers | X-Content-Type-Options, X-Frame-Options | DONE |
