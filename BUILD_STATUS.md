# BUILD STATUS

## Session 7 - 2026-03-25

### Status: ROBUSTNESS HARDENED & SCORING FIXED

### What Changed in Session 7

1. **Join rate limiting (reconnect spam protection)**:
   - JOIN_COOLDOWN_MS (10s) prevents rapid join/reconnect cycling
   - lastJoinTime map tracks per-player timestamps
   - Rate check applied before any trust or state changes

2. **Sector overcrowding mechanics**:
   - MAX_PLAYERS_PER_SECTOR (20) caps concurrent players per sector
   - Already-subscribed players bypass the check (no false blocking)
   - Rejected entries logged with sector key and player ID

3. **Long-session memory cleanup**:
   - cleanupStaleMaps() runs every 50 ticks
   - Prunes: lastSectorEnterTime, lastJoinTime (>5min), coBuildsCount, resourceTransfersCount
   - Only removes entries for departed players; active players untouched

4. **Co-build scoring fix**:
   - coBuildsCount was never incremented during gameplay (always 0)
   - Now incremented when a build completes in a sector where an allied player is present
   - Cooperation scoring now reflects actual cooperative play

5. **Player bot improvements**:
   - Sends player:leave broadcast on graceful stop (triggers host session summary)
   - Detects sector entry rejection via 10s timeout (overcrowding, rate limiting)
   - chooseFallbackSector() on Explorer finds nearest unvisited sector via spiral
   - currentSectorState cleared on sector change, restored on sector:state receipt

6. **Pubkey format validation**:
   - isValidPubkeyHex() checks 64-char hex string (case-insensitive regex)
   - Applied to: player:join, player:leave, challenge:solution, build:request, sector:enter
   - Rejects malformed pubkeys before game logic processes them

7. **Enhanced session summary**:
   - Now includes: nodesOwned, structuresBuilt, maxLevelStructures, sectorsExplored,
     alliancesFormed, coBuilds, resourceTransfers, ticksPlayed
   - ticksPlayed derived from currentTick - joinedTick

8. **Code quality**:
   - `as any` → `as StructureType` in build queue restoration
   - Unknown DM type log upgraded from console.log to console.warn

9. **Ally tending mechanic (PLAN.md spec compliance)**:
   - Allied bots in the same sector can "tend" structures for offline allies
   - Pauses decay until the last ally also leaves the sector
   - TickProcessor checks alliances for presence in each decaying node's sector

10. **Test expansion**: 596 → 661 tests (+65)
   - 13 session 7 hardening tests (join rate limiting, overcrowding, cleanup, summary)
   - 15 session 7 edge case tests (alliance expiry, scoring, long sessions)
   - 7 co-build detection tests
   - 11 pubkey format validation tests
   - 11 join/leave/sector flow tests
   - 3 Explorer fallback sector tests
   - 5 ally tending mechanic tests

### Completed Components

#### Core Infrastructure
- [x] Project scaffolding (package.json, tsconfig.json, vitest.config.ts)
- [x] Leyline SDK cloned and built (v0.2.0)
- [x] TypeScript compiles cleanly with strict mode
- [x] 645 tests, all passing (~17s)

#### Shared Modules
- [x] Types (65+ exports: game types, alliance types, sector events, upgrades, crafting)
- [x] Constants (57+ exports: game mechanics, costs, tags, scoring, security, recipes, anti-cheat)
- [x] Message helpers with Ed25519 signing, canonical JSON, nonce, validation, pubkey format check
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
- [x] Join rate limiting (10s cooldown)
- [x] Sector overcrowding protection (20 player cap)
- [x] Long-session memory cleanup (every 50 ticks)
- [x] Co-build tracking (allied player in same sector)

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
- Tests: 661/661 passing (34 test files)
- Leyline SDK: built and integrated
- Commits: 88 on master
- Source: 18 files, ~7,400 lines
- Tests: 32 files, ~9,600 lines

### Remaining Work for Future Sessions
1. Performance profiling under load
2. End-to-end network integration test (multi-process)
3. Host failover / multi-host model
4. Network partition handling
5. Ledger entry ordering under concurrent writes

### Recovery Notes
- `npm install && npm run build && npm test` to verify
- Leyline SDK in ./leyline/ (already built)
- State persistence snapshots saved to data directory
- Dynamic sectors are lazily generated and persisted correctly
- DM serialisation queue prevents race conditions
- Long-session cleanup runs every 50 ticks automatically
