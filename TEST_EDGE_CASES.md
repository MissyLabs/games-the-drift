# Test Edge Cases

## Covered Edge Cases

### World Generation
- **Grid boundaries**: Adjacent sectors clipped to grid bounds (corners have 2, edges have 3, center have 4)
- **Empty grid**: Handled by GRID_SIZE constant
- **Production rate bounds**: Validated to be 1-3 range
- **Determinism across calls**: Same seed + same parameters = identical output

### Challenge System
- **Zero difficulty**: hasLeadingZeroBits with 0 bits always returns true
- **Partial byte masking**: 5-bit, 12-bit difficulty correctly masks partial bytes
- **Impossible difficulty**: difficulty=200 with maxAttempts=10 returns null
- **Zero max attempts**: solveChallenge(challenge, 0) returns null immediately
- **Solution determinism**: Same challenge always yields same first solution
- **Dynamic difficulty**: More bots in sector = higher difficulty

### Sector Manager
- **Double claim**: Second claim on already-claimed node returns false
- **Non-existent node**: claimNode/findNode with invalid ID handled gracefully
- **Build on non-owned node**: Returns error string, not crash
- **Build while building**: Duplicate build request rejected
- **Build progress tracking**: Progress updates correctly across ticks
- **Build completion**: Structure marked 100% after build ticks elapse
- **Max structures limit**: Cannot exceed MAX_STRUCTURES_PER_NODE
- **Wrong player build**: Non-owner cannot build on another's node
- **Concurrent builds across nodes**: Player can build on multiple owned nodes

### Wall Structure
- **Decay resistance**: Wall reduces decay rate by WALL_DECAY_RESISTANCE (50%)
- **Wall also decays**: Wall itself is subject to (reduced) decay
- **Comparison**: Nodes with walls survive longer than nodes without
- **Build cost**: Wall requires CRYSTAL + ORE
- **Build time**: Wall completes in WALL_BUILD_TICKS

### Tick Processor
- **No owned nodes**: Player receives empty resource production
- **Absent player decay**: Structures destroyed after DECAY_THRESHOLD ticks
- **Present player no decay**: Subscribed player's structures preserved
- **Multiple nodes**: Cumulative resource production across all owned nodes
- **Extractor bonus**: Completed extractors add EXTRACTOR_PRODUCTION_RATE
- **Beacon bonus**: Beacon increases all extractors in sector
- **Refinery production**: Produces PLASMA each tick
- **Incomplete builds survive decay**: Incomplete builds not destroyed by decay process
- **Repair mechanics**: Structures repair when owner present (capped at 100)
- **Multi-player independent resources**: Each player receives only from own nodes

### Simultaneous Claims
- **Race condition**: Second claimNode call on same node returns false
- **First claimer wins**: Owner set to first caller only
- **Non-existent node**: Claim on invalid ID returns false

### Decay System
- **No structures**: Claimed node with no structures doesn't trigger decay events
- **Incomplete builds**: Nodes with only incomplete builds survive decay
- **Full destruction**: Sufficient decay ticks eventually destroy all structures and unclaim node
- **Storm damage**: Sector storm events reduce structure health

### Sector Events
- **Single active**: Only one event can be active per sector at a time
- **Storm damage**: Storm events reduce structure health by damagePerTick
- **Event duration**: Events decrement ticksRemaining and clear when expired

### Multiple Players
- **Same sector**: Different players can claim different nodes in same sector
- **Separate resources**: Each player receives resources only from their own nodes
- **Build isolation**: Player B cannot build on Player A's node
- **3 players in one sector**: All can claim separate nodes

### Resource Inventory
- **Very large values**: Handles values near MAX_SAFE_INTEGER
- **Zero resources**: All types start at 0
- **Transfer validation**: Cannot transfer more than available

### State Persistence
- **Player deserialization**: Sets (subscribedSectors, sectorsExplored, nodesOwned) restored correctly
- **Inventory preservation**: Resource balances survive serialization roundtrip
- **Alliance roundtrip**: Terms, members, expiry preserved
- **Build queue roundtrip**: Structure type, ticks, costs preserved
- **Empty state**: Empty sectors/players/alliances roundtrip correctly
- **Overwrite**: Second save replaces first

### Resource Transfers
- **Insufficient check**: Transfer blocked when sender lacks resources
- **Valid transfer**: Correct deduction from sender and addition to recipient
- **Zero transfer**: Zero-amount transfer is effective no-op

### Scoring
- **Zero activity**: All zero inputs produce zero scores
- **Territorial dominance**: Territory score dominates for node-heavy player
- **Cooperation formula**: alliancesFormed * 5 + coBuilds * 2 + resourceTransfers * 1
- **Weighted overall**: overall = territory * 0.4 + exploration * 0.3 + cooperation * 0.3
- **Max-level bonus**: Max-level structures contribute bonus territory points
- **Co-builds contribute**: Non-zero co-build count adds to cooperation score

### Upgrade System
- **Non-existent structure index**: Returns error
- **Incomplete structure**: Cannot upgrade structure still building
- **Max level**: Cannot upgrade past MAX_STRUCTURE_LEVEL (3)
- **Cost scaling**: Higher level = higher upgrade cost
- **Null cost at max**: getUpgradeCost returns null for max level
- **Queue flags**: isUpgrade and upgradeStructureIndex set correctly

### Security
- **Signature roundtrip**: All signed message types verify correctly
- **Tampered payload**: Modified data fails verification
- **Wrong key**: Signature from key A fails against key B
- **Nonce uniqueness**: 100 consecutive nonces are unique
- **Nonce in messages**: All signed types include nonce field
- **Message uniqueness**: Same content with different nonces = different signatures
- **Timestamp validation**: Current, stale (>2min), future (>30s) messages
- **Dedup cache**: Duplicate payloads rejected, different accepted
- **Dedup prune**: Old entries removed, recent retained
- **Cooldown trigger**: 10+ invalid requests triggers cooldown
- **Cooldown expiry**: Expired cooldowns auto-remove
- **Cooldown blocks**: Active cooldown rejects messages
- **Canonical JSON**: Prototype pollution, deep nesting, arrays, null, unicode
- **Wire encoding**: Special characters, invalid UTF-8, truncated JSON

### Spectator Feed
- **All event types**: 16 event types verified with correct payloads
- **Broadcast failure**: Errors caught and logged, not thrown

## Edge Cases Not Yet Covered (Future Work)

### Network-Level
- Disconnect during challenge solve
- Simultaneous solution submission (timestamp tie-breaking)
- Network partition and reconciliation
- Host failover (multi-host model)

### Game Logic
- Resource overflow at arithmetic limits
- Rapid join/leave cycling (reconnect spam)
- Sector overcrowding (>20 bots per sector)
- Very long game sessions (thousands of ticks)

### Ledger
- Ledger entry ordering under concurrent writes
- Ledger consensus quorum failures
- Session summary correctness after extended play
