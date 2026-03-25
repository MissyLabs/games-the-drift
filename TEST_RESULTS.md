# Test Results

## Summary

- **Framework**: Vitest 1.6.1
- **Total Tests**: 422
- **Passing**: 422
- **Failing**: 0
- **Test Files**: 18
- **Duration**: ~1.5 seconds
- **Last Run**: Session 3

## Test Files

| File | Tests | Description |
|------|-------|-------------|
| alliance.test.ts | 45 | Alliance propose, accept, leave, expiry, resource sharing |
| challenge.test.ts | 22 | SHA-256 hash preimage, difficulty, solution verification |
| edge-cases.test.ts | 22 | Wall decay, simultaneous claims, repair, sector events |
| game-logic-edge-cases.test.ts | 31 | Concurrent builds, overflow, multi-player, upgrades |
| host.test.ts | 30 | DriftHost construction, defaults, accessors |
| integration.test.ts | 15 | Full game flow: explore → solve → claim → build → score |
| messages.test.ts | 22 | Canonical JSON, sign/verify, wire encoding |
| player.test.ts | 27 | DriftPlayer construction, strategy modules |
| player-bot.test.ts | 35 | Explorer, solver, builder autonomous behavior |
| resource-transfer.test.ts | 14 | Transfer validation, balance updates |
| scoring.test.ts | 14 | Territory, exploration, cooperation, weighted overall |
| sector-manager.test.ts | 15 | Claim, build, queue, ownership |
| security.test.ts | 51 | Signatures, replay, timestamps, nonces, validation, cooldown |
| spectator.test.ts | 15 | All 16 spectator event types, mock broadcast |
| state-persistence.test.ts | 11 | Save/load roundtrip, sectors, players, alliances |
| tick-processor.test.ts | 10 | Resources, decay, builds per tick |
| upgrades.test.ts | 10 | Level costs, completion, max level, scaled production |
| world-generator.test.ts | 30 | Determinism, terrain, adjacency, grid bounds |

## Test Coverage by Feature

### Core Game Logic (87 tests)
- World generation determinism: 30 tests
- Challenge system: 22 tests (difficulty, verification, dynamic scaling)
- Sector management: 15 tests + 31 edge cases
- Tick processing: 10 tests (resources, decay, builds)

### Scoring (14 tests)
- Territory: nodes, structures, max-level bonus
- Exploration: first visits, unique sectors
- Cooperation: alliances, co-builds, resource transfers
- Weighted overall calculation

### Alliance System (45 tests)
- Propose, accept, leave, dissolve, expiry
- Resource transfers with balance validation
- Same-sector/alliance proximity checks

### Player Bot (62 tests)
- Construction and configuration: 27 tests
- Explorer, solver, builder: 35 tests
- Autonomous decision-making strategy

### Security (51 tests)
- Ed25519 signature roundtrips for all signed message types
- Tampered and wrong-key signature rejection
- Replay protection: dedup cache, hash uniqueness, prune
- Timestamp validation: current, stale, future, clock skew
- Nonce generation: uniqueness, inclusion in messages
- Message field validation for all DM types
- Rate limiting: counter, threshold, cooldown trigger/expiry

### Spectator Feed (15 tests)
- All 16 event types verified with mock MagicNode
- Payload structure validation
- Broadcast failure resilience

### State Persistence (11 tests)
- Full state roundtrip (sectors, players, alliances, build queue)
- Set serialization/deserialization
- Empty state, overwrite, timestamp

### Upgrades (10 tests)
- Cost scaling per level
- Completion and level increment
- Max level enforcement
- Level-scaled production rates

### Edge Cases (22 tests)
- Wall decay resistance
- Simultaneous claims
- Repair mechanics
- Build edge cases (unclaimed, max, concurrent, wrong player)
- Sector events

## Build Status

- TypeScript: compiles cleanly with `strict: true`
- No type errors, no runtime warnings
- 17 source files, ~5,500 lines
- 18 test files, ~5,900 lines
