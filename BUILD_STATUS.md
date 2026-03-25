# BUILD STATUS

## Session 6 - 2026-03-25

### Status: CONCURRENCY HARDENED & REPUTATION INTEGRATED

### What Changed in Session 6

1. **DM serialisation queue (race condition fix)**:
   - All incoming DMs now processed through a promise-based serialisation queue
   - Prevents race condition where two players submit solutions for the same node simultaneously
   - Both passing the owner-null check was possible before; now first-come-first-claimed
   - Queue uses `.then(handler, handler)` pattern to survive errors without breaking the chain

2. **Tick overlap guard**:
   - Boolean `tickProcessing` flag prevents concurrent tick execution
   - If a tick takes longer than the interval, subsequent ticks are skipped with a warning
   - `processTick()` wraps `processTickInner()` with try/finally to ensure flag reset

3. **Configurable explore radius**:
   - `DriftHostOptions.exploreRadius` passed through to SectorManager and isInBounds
   - CLI supports `--radius=N` flag (0 = use constant default)
   - `isInBounds()` accepts optional radius override parameter

4. **Cross-game reputation computer**:
   - `computeReputationFromLedger()` derives reputation from ledger entries per §1.2.6 spec
   - Covers territory (claims, structures, decay), exploration (first entry, unique sectors), cooperation (alliances, transfers)
   - Deterministic: same entries in same order = same scores on any network node
   - `computePlayerReputation()` for single-player queries

5. **Host operational diagnostics**:
   - `getStats()` returns HostStats snapshot: game state, uptime, player/sector/node/structure counts
   - Includes internal queue sizes (dedup cache, cooldowns, build queue) for monitoring
   - Safe to call before `start()` (returns zeroed metrics)

6. **Bug fixes**:
   - Challenge type in claim events now uses actual node challenge type instead of hardcoded `'hash-preimage'`
   - DM queue drained during graceful shutdown before final state save
   - Player bot auto-triggers reconnect from action loop when host is lost

7. **Scoring counter persistence**:
   - coBuildsCount and resourceTransfersCount now survive crash recovery
   - firstSectorVisitors set persisted for exploration scoring accuracy
   - Previously these were lost on host restart, causing score drift

8. **Code quality**:
   - Extracted optimization challenge magic numbers to named constants
   - Fixed bare catch in craft DM send (now logs errors)
   - Added --data CLI option to player bot

9. **Test expansion**: 559 → 596 tests (+37)
   - 12 concurrency tests (DM queue, tick overlap, configurable radius, atomicity)
   - 17 reputation tests (ledger derivation, determinism, edge cases)
   - 2 host stats tests
   - 4 edge case tests (resource overflow, decay, build queue)
   - 2 state persistence tests (scoring counters, first visitors)

### Completed Components

#### Core Infrastructure
- [x] Project scaffolding (package.json, tsconfig.json, vitest.config.ts)
- [x] Leyline SDK cloned and built (v0.2.0)
- [x] TypeScript compiles cleanly with strict mode
- [x] 594 tests, all passing (~17s)

#### Shared Modules
- [x] Types (65+ exports: game types, alliance types, sector events, upgrades, crafting)
- [x] Constants (55+ exports: game mechanics, costs, tags, scoring, security, recipes, anti-cheat)
- [x] Message helpers with Ed25519 signing, canonical JSON, nonce, validation
- [x] Scoring system (territory, exploration, cooperation — all active with real data)
- [x] Cross-game reputation computer (deterministic derivation from ledger entries)

#### Host Bot (18 source files)
- [x] DriftHost class (MagicNode composition, full game lifecycle, DM serialisation)
- [x] World generator (deterministic from seed, infinite world, terrain-based resources, mixed challenge types)
- [x] Challenge generator (3 types: hash-preimage, optimization, pattern-match)
- [x] Sector manager (lazy generation, 4 structure types, upgrades, dynamic build costs, configurable radius)
- [x] Tick processor (production, decay, builds, crafting, sector events, resource caps, overlap guard)
- [x] Spectator publisher (17 event types: territory, structures, alliances, leaderboard, lifecycle, discovery)
- [x] State persistence (JSON snapshots for crash recovery, includes dynamic sectors)
- [x] Operational diagnostics (getStats for monitoring)

#### Player Bot
- [x] DriftPlayer class (MagicNode composition, autonomous play, auto-reconnect from action loop)
- [x] Explorer (infinite world spiral navigation, terrain-aware, unvisited preference)
- [x] Solver (multi-type challenge solving, concurrency guard)
- [x] Builder (multi-structure + upgrade + crafting strategy)
- [x] Alliance negotiation (auto-propose to nearby, auto-accept proposals)
- [x] Upgrade requests (autonomous structure level upgrades)
- [x] Crafting requests (autonomous recipe selection based on resource needs)

#### Security
- [x] Replay protection (SHA-256 dedup + nonce + timestamp validation)
- [x] Application-level Ed25519 signature verification
- [x] Message field validation
- [x] Cooldown system for rate-limited players
- [x] Sender envelope verification
- [x] Per-tick invalid request tracking
- [x] Resource balance caps (10,000 max per type)
- [x] Alliance limits (3 max per player)
- [x] Sector enter rate limiting (2s cooldown)
- [x] Transfer amount validation (positive integers)
- [x] World bounds checking (configurable MAX_EXPLORE_RADIUS)
- [x] DM serialisation queue (prevents concurrent claim race conditions)
- [x] Tick overlap guard (prevents concurrent tick processing)
- [x] Graceful shutdown DM queue drain

#### Full Version Features
- [x] Alliance system (propose, accept, leave, resource transfers, expiry)
- [x] Multiple resource types (CRYSTAL, ORE, PLASMA)
- [x] Multiple structure types (extractor, refinery, beacon, wall)
- [x] Structure level upgrades (max level 3, scaled costs and production)
- [x] Gradual decay with repair mechanics (20 HP/tick decay, 5 HP/tick repair)
- [x] Wall decay resistance (50% reduction)
- [x] Dynamic difficulty scaling (scales with active bots per sector)
- [x] Sector events (storms, windfalls, rare nodes)
- [x] Player reconnection handling with state preservation
- [x] Disconnect handling with build/craft cancellation and resource refund
- [x] Player leave with session summary
- [x] Cooperation scoring (alliances, co-builds, transfers)
- [x] Host crash recovery (state persistence)
- [x] Spectator leaderboard with ranked scores
- [x] Multiple challenge types (hash-preimage, optimization, pattern-match)
- [x] Crafting chain system (4 recipes, level-gated, timed completion)
- [x] Player bot auto-reconnect with exponential backoff
- [x] Crafting spectator events (craft:completed, player:disconnected)
- [x] Craft queue persistence in state snapshots
- [x] Challenge solvability verified end-to-end for all types
- [x] Infinite world with dynamic sector loading (beyond 3x3 grid)
- [x] Resource balance caps and overflow protection
- [x] Sector discovery spectator events
- [x] Distance-based difficulty scaling (+1 per 5 sectors, max +5)
- [x] Distance-based production bonus (+1 per 10 sectors, max +2)
- [x] Terrain-aware explorer (crystalline > volcanic > unknown > barren)
- [x] Cross-game reputation (ledger-derived, deterministic)
- [x] Configurable explore radius (host options + CLI)
- [x] Host operational metrics (getStats)

### Build Output
- TypeScript: 0 errors, strict mode
- Tests: 596/596 passing (28 test files)
- Leyline SDK: built and integrated
- Commits: 81 on master
- Source: 18 files, ~7,200 lines
- Tests: 28 files, ~8,714 lines

### Remaining Work for Future Sessions
1. Performance profiling under load
2. End-to-end network integration test (multi-process)
3. Host failover / multi-host model
4. Network partition handling
5. Sector overcrowding mechanics

### Recovery Notes
- `npm install && npm run build && npm test` to verify
- Leyline SDK in ./leyline/ (already built)
- 74 commits on master branch
- State persistence snapshots saved to data directory
- Dynamic sectors are lazily generated and persisted correctly
- DM serialisation queue prevents race conditions
