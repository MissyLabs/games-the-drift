# BUILD STATUS

## Session 8 - 2026-03-25

### Status: REFACTORED, HARDENED, NEW FEATURES

### What Changed in Session 8

1. **Extracted DmValidator module** (`src/host/dm-validator.ts`):
   - Replay protection (SHA-256 dedup), timestamp validation, signature verification
   - Rate limiting with configurable cooldown threshold/duration
   - Per-tick maintenance methods (resetPerTick, pruneStaleEntries)
   - Self-contained with public accessors for stats/testing

2. **Extracted AllianceManager module** (`src/host/alliance-manager.ts`):
   - Alliance formation, leaving, expiry lifecycle
   - Per-player queries (getPlayerAlliances, areAllied)
   - Fixed alliance ID collision bug (Date.now + randomBytes instead of Date.now + slice)

3. **Per-tick challenge rotation** (PLAN.md anti-specialization):
   - Unclaimed nodes get challenges regenerated each tick using seed+nodeId+tick
   - Challenge type may change across ticks (hash-preimage/optimization/pattern-match)
   - Dynamic difficulty scales with active bots per sector

4. **Structured Logger utility** (`src/shared/logger.ts`):
   - ISO timestamps, component prefixes, level filtering (debug/info/warn/error)
   - Structured data output (JSON key-value)
   - Child loggers for sub-components
   - DriftHost and DriftPlayer fully migrated from console.log

5. **Stress/load tests** (`test/stress.test.ts`):
   - 50 players across sectors, all nodes claimed, resource cap enforcement
   - Mass disconnect decay, 1000 DM validation, dedup correctness
   - Cooldown isolation, 30-player alliance scaling, mass expiry
   - 500-tick rapid processing with timing assertion

6. **First-sector-entries scoring fix**:
   - Exploration scoring had `firstSectorEntries` hardcoded to 0
   - Added `sectorFirstEntrant` map tracking who entered each sector first
   - Persistence support for crash recovery
   - +2 exploration bonus now correctly awarded

7. **Test expansion**: 661 → 720 tests (+59)
   - 11 DmValidator tests
   - 19 AllianceManager tests
   - 4 challenge rotation tests
   - 5 challenge rotation edge case tests
   - 10 stress/load tests
   - 8 Logger tests
   - 2 first-sector-entries scoring tests

### Completed Components

#### Core Infrastructure
- [x] Project scaffolding (package.json, tsconfig.json, vitest.config.ts)
- [x] Leyline SDK cloned and built (v0.2.0)
- [x] TypeScript compiles cleanly with strict mode
- [x] 713 tests, all passing (~18s)
- [x] Structured logging (Logger class with timestamps, levels, structured data)

#### Shared Modules
- [x] Types (65+ exports: game types, alliance types, sector events, upgrades, crafting)
- [x] Constants (57+ exports: game mechanics, costs, tags, scoring, security, recipes, anti-cheat)
- [x] Message helpers with Ed25519 signing, canonical JSON, nonce, validation, pubkey format check
- [x] Scoring system (territory, exploration, cooperation — all active with real data)
- [x] Cross-game reputation computer (deterministic derivation from ledger entries)
- [x] Logger utility (timestamps, levels, component prefixes, structured data)

#### Host Bot (21 source files)
- [x] DriftHost class (MagicNode composition, full game lifecycle, DM serialisation)
- [x] DmValidator (extracted: dedup, timestamps, signatures, rate limiting, cooldowns)
- [x] AllianceManager (extracted: formation, leaving, expiry, queries)
- [x] World generator (deterministic from seed, infinite world, terrain-based resources, mixed challenge types)
- [x] Challenge generator (3 types: hash-preimage, optimization, pattern-match)
- [x] Sector manager (lazy generation, 4 structure types, upgrades, dynamic build costs, configurable radius)
- [x] Tick processor (production, decay, builds, crafting, sector events, resource caps, overlap guard, challenge rotation)
- [x] Spectator publisher (17 event types: territory, structures, alliances, leaderboard, lifecycle, discovery)
- [x] State persistence (JSON snapshots for crash recovery, includes dynamic sectors)
- [x] Operational diagnostics (getStats for monitoring)

#### Player Bot
- [x] DriftPlayer class (MagicNode composition, autonomous play, auto-reconnect)
- [x] Explorer (infinite world spiral navigation, terrain-aware, fallback sector selection)
- [x] Solver (multi-type challenge solving, concurrency guard)
- [x] Builder (multi-structure + upgrade + crafting strategy)
- [x] Alliance negotiation (auto-propose to nearby, auto-accept proposals)
- [x] Graceful leave (player:leave broadcast on stop)
- [x] Overcrowding resilience (10s timeout + fallback sector)

#### Security
- [x] Replay protection (SHA-256 dedup + nonce + timestamp validation)
- [x] Application-level Ed25519 signature verification
- [x] Message field validation + pubkey format validation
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
- [x] Join rate limiting (10s cooldown per pubkey)
- [x] Sector overcrowding cap (20 players per sector)
- [x] Long-session memory cleanup (every 50 ticks)
- [x] Per-tick challenge rotation (anti-specialization exploit prevention)

#### Full Version Features
- [x] Alliance system (propose, accept, leave, resource transfers, expiry)
- [x] Multiple resource types (CRYSTAL, ORE, PLASMA)
- [x] Multiple structure types (extractor, refinery, beacon, wall)
- [x] Structure level upgrades (max level 3, scaled costs and production)
- [x] Gradual decay with repair mechanics (20 HP/tick decay, 5 HP/tick repair)
- [x] Ally tending: allied players in sector pause decay for offline allies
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
- [x] Infinite world with dynamic sector loading
- [x] Cross-game reputation (ledger-derived, deterministic)
- [x] Configurable explore radius (host options + CLI)

### Build Output
- TypeScript: 0 errors, strict mode
- Tests: 720/720 passing (39 test files)
- Leyline SDK: built and integrated
- Commits: 104 on master
- Source: 21 files, ~7,600 lines
- Tests: 38 files, ~10,700 lines

### Remaining Work for Future Sessions
1. End-to-end network integration test (multi-process)
2. Host failover / multi-host model
3. Network partition handling
4. Ledger entry ordering under concurrent writes
5. Further refactoring of drift-host.ts (still ~2,090 lines)

### Recovery Notes
- `npm install && npm run build && npm test` to verify
- Leyline SDK in ./leyline/ (already built)
- State persistence snapshots saved to data directory
- Dynamic sectors are lazily generated and persisted correctly
- DM serialisation queue prevents race conditions
- Long-session cleanup runs every 50 ticks automatically
- DmValidator and AllianceManager are self-contained, testable modules
