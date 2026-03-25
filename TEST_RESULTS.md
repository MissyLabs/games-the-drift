# Test Results

## Summary

- **Framework**: Vitest 1.6.1
- **Total Tests**: 547
- **Passing**: 547
- **Failing**: 0
- **Test Files**: 26
- **Duration**: ~17 seconds
- **Last Run**: Session 5

## Test Files

| File | Tests | Description |
|------|-------|-------------|
| alliance.test.ts | 45 | Alliance propose, accept, leave, expiry, resource sharing |
| anti-cheat.test.ts | 13 | Alliance limits, sector rate limiting, bounds checking |
| challenge.test.ts | 22 | SHA-256 hash preimage, difficulty, solution verification |
| challenge-types.test.ts | 28 | Optimization, pattern-match, unified solver/verifier |
| challenge-solvability.test.ts | 5 | End-to-end solvability for all challenge types |
| crafting.test.ts | 25 | Recipes, craft queue, validation, level gates, messages |
| disconnect.test.ts | 13 | Decay, reconnect, cancellation, state preservation |
| edge-cases.test.ts | 22 | Wall decay, simultaneous claims, repair, sector events |
| game-logic-edge-cases.test.ts | 31 | Concurrent builds, overflow, multi-player, upgrades |
| host.test.ts | 30 | DriftHost construction, defaults, accessors |
| infinite-world.test.ts | 24 | Dynamic sector generation, lazy loading, bounds |
| integration.test.ts | 15 | Full game flow: explore → solve → claim → build → score |
| messages.test.ts | 22 | Canonical JSON, sign/verify, wire encoding |
| multi-player-integration.test.ts | 9 | Competition, scoring, full game scenario |
| player.test.ts | 29 | DriftPlayer construction, strategy modules |
| player-bot.test.ts | 35 | Explorer, solver, builder autonomous behavior |
| resource-caps.test.ts | 4 | MAX_RESOURCE_BALANCE production/crafting caps |
| resource-transfer.test.ts | 14 | Transfer validation, balance updates |
| scoring.test.ts | 16 | Score calculation, weights, sub-categories |
| sector-manager.test.ts | 33 | Sector CRUD, build queue, upgrades |
| security.test.ts | 27 | Replay protection, dedup, timestamp, signatures |
| spectator.test.ts | 17 | Spectator event publishing with mock MagicNode |
| state-persistence.test.ts | 14 | Snapshot save/load, Sets, craft queue, dynamic sectors |
| tick-processor.test.ts | 20 | Resources, decay, builds, crafting per tick |
| upgrades.test.ts | 12 | Structure level upgrades, cost scaling |
| world-generator.test.ts | 21 | World generation, adjacency, determinism, challenges |

## Test Categories

### Unit Tests (~380)
- World generator determinism and correctness
- Challenge generation and solution verification (3 types)
- Sector manager CRUD operations
- Tick processor logic (resources, decay, builds, crafting)
- Message signing/verification with canonical JSON
- Score calculation with weighted sub-scores
- Builder, solver, explorer strategy modules
- State persistence serialization roundtrip

### Integration Tests (~90)
- Full game flow: join → explore → solve → claim → build → score
- Multi-player competition scenarios
- Alliance formation and resource sharing
- Disconnect/reconnect with state preservation
- Crafting with resource deduction and output

### Edge Case Tests (~77)
- Wall decay resistance
- Simultaneous claim attempts
- Max structures per node
- Concurrent builds across nodes
- Resource overflow protection
- Dynamic sector bounds checking
- Malformed message handling
