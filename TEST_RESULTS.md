# Test Results

## Summary

- **Framework**: Vitest 1.6.1
- **Total Tests**: 2,630
- **Passing**: 2,630
- **Failing**: 0
- **Test Files**: 140
- **Duration**: ~24 seconds
- **Last Run**: Session 18

## Test Files

| File | Tests | Description |
|------|-------|-------------|
| alliance.test.ts | 45 | Alliance propose, accept, leave, expiry, resource sharing |
| anti-cheat.test.ts | 13 | Alliance limits, sector rate limiting, bounds checking |
| challenge.test.ts | 22 | SHA-256 hash preimage, difficulty, solution verification |
| challenge-types.test.ts | 28 | Optimization, pattern-match, unified solver/verifier |
| challenge-solvability.test.ts | 5 | End-to-end solvability for all challenge types |
| co-build.test.ts | 7 | Co-build detection: ally presence, alliances, disconnects |
| concurrency.test.ts | 12 | DM serialisation, tick overlap, configurable radius, atomicity |
| crafting.test.ts | 25 | Recipes, craft queue, validation, level gates, messages |
| disconnect.test.ts | 13 | Decay, reconnect, cancellation, state preservation |
| edge-cases.test.ts | 26 | Wall decay, simultaneous claims, repair, events, overflow, builds |
| game-logic-edge-cases.test.ts | 31 | Concurrent builds, overflow, multi-player, upgrades |
| host.test.ts | 32 | DriftHost construction, defaults, accessors, stats |
| infinite-world.test.ts | 24 | Dynamic sector generation, lazy loading, bounds |
| integration.test.ts | 15 | Full game flow: explore → solve → claim → build → score |
| messages.test.ts | 22 | Canonical JSON, sign/verify, wire encoding |
| multi-player-integration.test.ts | 9 | Competition, scoring, full game scenario |
| player.test.ts | 35 | Explorer (incl. fallback), solver, builder strategy modules |
| player-bot.test.ts | 35 | DriftPlayer construction, autonomous behavior |
| pubkey-validation.test.ts | 11 | Pubkey format validation: length, hex chars, edge cases |
| reputation.test.ts | 17 | Cross-game reputation derivation from ledger entries |
| resource-caps.test.ts | 4 | MAX_RESOURCE_BALANCE production/crafting caps |
| resource-transfer.test.ts | 14 | Transfer validation, balance updates |
| scoring.test.ts | 16 | Score calculation, weights, sub-categories |
| sector-manager.test.ts | 33 | Sector CRUD, build queue, upgrades |
| security.test.ts | 30 | Replay protection, dedup, timestamp, signatures, pubkey format |
| session7-hardening.test.ts | 13 | Join rate limiting, overcrowding, cleanup, session summary |
| session7-edge-cases.test.ts | 15 | Alliance expiry, scoring correctness, long sessions |
| spectator.test.ts | 17 | Spectator event publishing with mock MagicNode |
| state-persistence.test.ts | 14 | Snapshot save/load, Sets, craft queue, dynamic sectors |
| stress.test.ts | 10 | Load tests: many players, mass disconnect, rapid ticks |
| tick-processor.test.ts | 24 | Resources, decay, builds, crafting, challenge rotation |
| dm-validator.test.ts | 11 | Dedup, timestamps, cooldowns, maintenance |
| alliance-manager.test.ts | 19 | Formation, limits, leaving, expiry, queries |
| logger.test.ts | 8 | Logger routing, level filtering, child loggers, timestamps |
| upgrades.test.ts | 12 | Structure level upgrades, cost scaling |
| world-generator.test.ts | 21 | World generation, adjacency, determinism, challenges |
| challenge-rotation-edge.test.ts | 5 | Challenge rotation edge cases across ticks |
| join-flow.test.ts | 11 | Player join/reconnect flow |
| score-manager.test.ts | 16 | ScoreManager: co-builds, transfers, first-entrant, persistence |
| session9-edge-cases.test.ts | 27 | Tick processing, crafting, builds, challenges, sectors |
| dm-dispatch.test.ts | 12 | DM pubkey mismatch detection, DmValidator edge cases |
| persistence-roundtrip.test.ts | 11 | Full state persistence save/load round-trip |
| alliance-edge-cases.test.ts | 13 | Self-alliance, limits, leave/rejoin, expiry |
| explorer-solver.test.ts | 16 | Explorer navigation, terrain preference, Solver concurrency |
| builder.test.ts | 19 | Builder: build/upgrade/craft decisions, resource priority |
| session9-additional.test.ts | 30 | World determinism, messages, scoring, reputation, constants |
| drift-player-lifecycle.test.ts | 17 | DriftPlayer construction, inventory, strategies |
| host-handlers.test.ts | 37 | Build costs, challenges, sectors, crafting, scoring |
| resource-transfer-edge.test.ts | 22 | Validation, balance caps, multi-resource transfers |
| persistence-errors.test.ts | 8 | Corrupted files, roundtrip, deserialize edge cases |
| tick-crafting-events.test.ts | 10 | Craft queue, progression, production |
| player-manager.test.ts | 30 | Join, leave, disconnect, sector enter, cleanup |
| game-flow.test.ts | 11 | Claim-build-produce, multi-player, alliances, decay |
| world-determinism.test.ts | 13 | Seed determinism, terrain, lazy sectors |
| spectator-edge.test.ts | 18 | Broadcast failure, all event types |
| message-validation-edge.test.ts | 18 | Encoding/decoding, factory functions, validation |
| reputation-edge.test.ts | 11 | Empty input, territory, cooperation, determinism |
| player-manager-stress.test.ts | 8 | 100 players, overcrowding, cleanup |
| validation-coverage.test.ts | 24 | All 10 validated message types |
| tick-result-handler.test.ts | 32 | Resource DMs, decay, builds, crafts, periodic tasks, cleanup |
| player-action-loop.test.ts | 22 | Explorer spiral, solver guard, builder decisions, alliance logic |
| security-hardening.test.ts | 17 | Key sanitization, amount validation, registration enforcement |
| dm-handler-edge.test.ts | 29 | Sector manager, alliance manager, score manager, build costs |
| host-lifecycle.test.ts | 28 | Construction, periodic boundaries, subsystem configs, lazy gen |
| tick-result-error-handling.test.ts | 8 | Broadcast/ledger/spectator failures, concurrent events |
| scoring-edge-cases.test.ts | 12 | Formula correctness, integration, large values |
| constants-validation.test.ts | 35 | Tags, mechanics, costs, weights, recipes, resource types |
| tick-pipeline.test.ts | 9 | Full tick processor integration, decay, builds, crafts |
| message-roundtrip.test.ts | 24 | Encode/decode, factory functions, validation |
| dm-dispatcher.test.ts | 24 | DmDispatcher routing, validation, pubkey mismatch |
| dm-dispatcher-handlers.test.ts | 16 | Claim flows, build enqueue, upgrade rollback, transfer caps |
| host-state-transitions.test.ts | 15 | Lifecycle states, options, accessors, deterministic seeds |
| world-boundaries.test.ts | 20 | Grid structure, determinism, lazy generation, radius bounds |
| explorer-strategy.test.ts | 19 | Spiral navigation, terrain awareness, fallback sectors |
| solver-edge-cases.test.ts | 14 | Concurrency guard, challenge types, verification |
| reputation-edge-cases.test.ts | 11 | Determinism, scoring categories, complex scenarios |
| builder-strategy.test.ts | 13 | Structure selection, upgrades, crafting, resource awareness |
| teleporter.test.ts | 20 | Teleporter structure: build, cost, tick completion, sector link |
| state-persistence-advanced.test.ts | 8 | Advanced persistence: save returns boolean, error paths |
| teleporter-decay.test.ts | 5 | Teleporter decay: threshold, wall interaction, reconnect |
| teleporter-dm-integration.test.ts | 3 | Teleporter DM integration: build request, validation |
| logic-puzzle.test.ts | 17 | Logic-puzzle challenge: generation, solving, verification, 0xC0 mask |
| spectator-server.test.ts | 20 | HTTP serving, WebSocket snapshot/events, MIME types, 404 |
| spectator-server-edge.test.ts | 10 | Rapid events, disconnect, concurrent clients, double stop |
| spectator-host-integration.test.ts | 3 | DriftHost spectator server port config, default disabled |
| spectator-ui-content.test.ts | 15 | HTML structure, JS WebSocket handling, CSS properties |
| spectator-publisher-bridge.test.ts | 5 | SpectatorPublisher onEvent callback, all 17 event types |
| cli-spectator-args.test.ts | 9 | Spectator CLI args, host --spectator-port flag |
| spectator-http-security.test.ts | 8 | URL-encoded traversal, query strings, null bytes |
| build-world-snapshot.test.ts | 6 | Host snapshot accessors, seed, port config |
| spectator-e2e.test.ts | 4 | Publisher→server→WebSocket pipeline, late-joining |
| teleport-fast-travel.test.ts | 25 | SectorManager teleporter queries, validation, message factories |
| teleport-player-bot.test.ts | 8 | Player bot teleport decisions, DM response handling |
| spectator-ui-polish.test.ts | 20 | Color legend, event filters, tooltips, teleport event |
| teleport-dm-handler.test.ts | 9 | Full teleport dispatch flow, cooldown, alliance, validation |
| teleport-edge-cases.test.ts | 10 | Level 2+ teleporters, signatures, tampering, edge IDs |
| spectator-zoom-controls.test.ts | 15 | HTML/CSS/JS zoom controls |
| teleport-integration.test.ts | 5 | End-to-end flows, chain teleport, alliance teleport |
| sector-manager-comprehensive.test.ts | 43 | SectorManager: lazy gen, build queue, teleporters, bounds |
| snapshot-validation.test.ts | 29 | StatePersistence validateSnapshot, load rejection, roundtrip |
| spectator-ui-quality-filter.test.ts | 20 | Connection quality indicator, bot filter, event tagging |
| host-robustness.test.ts | 71 | Constructor, stats, managers, validators, cleanup |
| spectator-alliance-sparkline-toast.test.ts | 45 | Alliance links, sparklines, toast notifications |
| spectator-timeline-chart.test.ts | 28 | Production timeline chart, SVG rendering |
| spectator-pause-mute.test.ts | 29 | Event pause/resume, toast mute/unmute |
| crash-recovery-edge-cases.test.ts | 20 | Complex state round-trips, corruption handling |
| decay-build-queue-cleanup.test.ts | 4 | Orphaned build queue cleanup on decay |
| spectator-minimap.test.ts | 23 | Canvas minimap, click navigation |
| exploration-edge-cases.test.ts | 16 | Exhaustion, terrain, spiral, starting sectors |

## Test Categories

### Unit Tests (~760)
- World generator determinism and correctness
- Challenge generation and solution verification (4 types incl. logic-puzzle)
- Sector manager CRUD operations
- Tick processor logic (resources, decay, builds, crafting)
- Message signing/verification with canonical JSON
- Score calculation with weighted sub-scores
- Builder, solver, explorer strategy modules
- State persistence serialization roundtrip
- Cross-game reputation computation from ledger entries
- Pubkey format validation

### Integration Tests (~100)
- Full game flow: join → explore → solve → claim → build → score
- Multi-player competition scenarios
- Alliance formation and resource sharing
- Disconnect/reconnect with state preservation
- Crafting with resource deduction and output

### Edge Case Tests (~380)
- Wall decay resistance
- Simultaneous claim attempts
- Max structures per node
- Concurrent builds across nodes
- Resource overflow protection
- Dynamic sector bounds checking
- Malformed message handling
- DM serialisation queue correctness
- Tick overlap guard behavior
- Configurable explore radius
- Cross-game reputation determinism
- Host stats before/after initialization
- Join rate limiting (reconnect spam)
- Sector overcrowding interactions
- Long-session memory cleanup
- Alliance expiry during tick processing
- Co-build detection with alliances
- Session-end scoring correctness
- Explorer fallback sector selection
- Pubkey format edge cases
- Per-tick challenge rotation and type variance
- DmValidator pipeline isolation
- AllianceManager lifecycle correctness
- ScoreManager state tracking and cleanup
- State persistence round-trip for all data types
- Builder decision priority and capacity limits
- Explorer terrain preference and spiral navigation
- Solver concurrency guard
- World generator determinism across seeds
- Message encode/decode round-trip
- Scoring formula weight validation
- Reputation computation determinism
- Self-alliance prevention
- Upgrade pubkey mismatch detection
- PlayerManager join/leave/disconnect lifecycle
- PlayerManager sector enter and cleanup
- DriftPlayer construction and inventory management
- Host handler build costs, challenges, crafting, scoring
- Resource transfer validation, balance caps, multi-resource
- Persistence error handling (corrupted files, deserialization)
- Tick crafting queue progression and production
- Game flow: claim-build-produce, multi-player, alliances, decay
- World seed determinism, terrain distribution, lazy sectors
- TickResultHandler: resource DMs, decay processing, build/craft completions
- TickResultHandler: periodic tasks, alliance expiry, long-session cleanup
- Player action loop: explorer spiral, solver concurrency, builder decisions
- Security: resource key sanitization, prototype pollution prevention
- Security: transfer amount validation, registration enforcement
- DM handler: sector manager, alliance manager, score manager edge cases
- DmDispatcher: routing, pubkey mismatch detection, handler-level paths
- Host lifecycle state transitions, constructor options, accessors
- World boundary conditions: grid structure, lazy gen, radius enforcement
- Explorer strategy: spiral navigation, terrain sorting, fallback
- Solver: concurrency guard, challenge type verification
- Reputation: deterministic computation, multi-player scenarios
- Builder: structure selection, upgrade/craft decisions
- Teleporter: build costs, tick completion, decay, DM integration
- Logic-puzzle: byte constraint satisfaction, 0xC0 mask, collision prevention
- State persistence: save return value, advanced error paths

### Spectator Web UI Tests (~97)
- SpectatorServer HTTP file serving and MIME types
- WebSocket snapshot delivery on connect
- WebSocket event and tick relay
- Concurrent client management
- Rapid event pushing
- Client disconnect during broadcast
- Double stop safety
- Directory traversal prevention
- DriftHost spectator server integration
- Client-side UI structure validation
- SpectatorPublisher onEvent bridge
- CLI argument parsing
- Connection quality indicator (tick timing, green/yellow/red)
- Bot filter dropdown (filtering, event tagging, compose with category)
- Zoom controls (in/out/reset, scale range, percentage display)

### Robustness Tests (~71)
- DriftHost constructor with default and custom options
- HostStats shape and initial values
- SectorManager lazy generation, build queue, teleporter queries
- PlayerManager lifecycle: join, leave, disconnect, reconnect, sector enter
- PlayerManager rate limiting: join cooldown, overcrowding, cleanup
- DmValidator pipeline: dedup, timestamp, cooldown, signature
- AllianceManager: formation, limits, expiry, self-alliance prevention
- ScoreManager: co-builds, transfers, first-entrant, cleanup

### Snapshot Validation Tests (~29)
- Valid/invalid snapshot structural checks
- Missing/malformed fields rejection (seed, tick, timestamp, sectors, players, alliances, buildQueue)
- Pubkey format validation (64-char hex)
- load() returns null for invalid snapshots
- getSnapshotPath() correctness

### Stress/Load Tests (~10)
- 50 players across sectors
- Mass disconnect and decay
- 1000 unique DM validation
- 500-tick rapid processing
- 30-player alliance scaling
