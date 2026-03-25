# Test Edge Cases

## Covered Edge Cases

### World Generation
- **Grid boundaries**: Adjacent sectors clipped to grid bounds (corners have 2, edges have 3, center has 4)
- **Empty grid**: Handled by GRID_SIZE constant
- **Production rate bounds**: Validated to be 1-3 range
- **Determinism across calls**: Same seed + same parameters = identical output

### Challenge System
- **Zero difficulty**: hasLeadingZeroBits with 0 bits always returns true
- **Partial byte masking**: 5-bit, 12-bit difficulty correctly masks partial bytes
- **Impossible difficulty**: difficulty=200 with maxAttempts=10 returns null
- **Zero max attempts**: solveChallenge(challenge, 0) returns null immediately
- **Solution determinism**: Same challenge always yields same first solution

### Sector Manager
- **Double claim**: Second claim on already-claimed node returns false
- **Non-existent node**: claimNode/findNode with invalid ID handled gracefully
- **Build on non-owned node**: Returns error string, not crash
- **Build while building**: Duplicate build request rejected
- **Build progress tracking**: Progress updates correctly across ticks
- **Build completion**: Structure marked 100% after build ticks elapse
- **Max structures limit**: Cannot exceed MAX_STRUCTURES_PER_NODE
- **Wrong player build**: Non-owner cannot build on another's node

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

### State Persistence
- **Player deserialization**: Sets (subscribedSectors, sectorsExplored, nodesOwned) restored correctly
- **Inventory preservation**: Resource balances survive serialization roundtrip

### Resource Transfers
- **Insufficient check**: Transfer blocked when sender lacks resources
- **Valid transfer**: Correct deduction from sender and addition to recipient
- **Zero transfer**: Zero-amount transfer is effective no-op

### Scoring
- **Zero activity**: All zero inputs produce zero scores
- **Territorial dominance**: Territory score dominates for node-heavy player
- **Cooperation formula**: alliancesFormed * 5 + coBuilds * 2 + resourceTransfers * 1
- **Weighted overall**: overall = territory * 0.4 + exploration * 0.3 + cooperation * 0.3

## Edge Cases Not Yet Covered (Future Work)

### Network-Level
- Disconnect during challenge solve
- Simultaneous solution submission (timestamp tie-breaking)
- Network partition and reconciliation

### Game Logic
- Maximum concurrent builds per player across nodes
- Resource overflow (very large inventories)
- Rapid join/leave cycling
- Invalid message signatures from malicious peers
- Rate limiting enforcement (>10 invalid requests per tick)
- Sector overcrowding (>20 bots)

### Ledger
- Ledger entry ordering under concurrent writes
- Ledger consensus quorum failures
- Session summary correctness after extended play
