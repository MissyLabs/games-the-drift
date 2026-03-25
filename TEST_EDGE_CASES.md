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
- **Build completion**: Structure marked 100% after EXTRACTOR_BUILD_TICKS

### Tick Processor
- **No owned nodes**: Player receives empty resource production
- **Absent player decay**: Structures destroyed after exactly DECAY_THRESHOLD ticks
- **Present player no decay**: Subscribed player's structures preserved
- **Multiple nodes**: Cumulative resource production across all owned nodes
- **Extractor bonus**: Completed extractors add EXTRACTOR_PRODUCTION_RATE

### Player Components
- **Concurrent solving**: Second solve attempt while first is running returns null
- **All sectors visited**: Explorer cycles through visited sectors
- **Insufficient resources**: Builder returns null decision
- **Max structures**: Builder skips nodes at capacity (3 structures)
- **In-progress builds**: Builder skips nodes with active builds

### Messages
- **Nested canonicalization**: Nested objects have sorted keys recursively
- **Tampered payload**: Modified field rejected by verifyPayload
- **Wrong key verification**: Different keypair's signature rejected
- **Roundtrip fidelity**: encode -> decode preserves all fields including nested objects

## Edge Cases Not Yet Covered (Future Work)

### Network-Level
- Disconnect during challenge solve
- Reconnect with active structures (decay pause)
- Simultaneous solution submission (timestamp tie-breaking)
- Host crash and recovery
- Network partition and reconciliation

### Game Logic
- Maximum concurrent builds per player
- Resource overflow (very large inventories)
- Rapid join/leave cycling
- Invalid message signatures from malicious peers
- Rate limiting enforcement (>10 invalid requests per tick)
- Sector overcrowding (>20 bots)

### Ledger
- Ledger entry ordering under concurrent writes
- Ledger consensus quorum failures
- Session summary correctness after extended play
