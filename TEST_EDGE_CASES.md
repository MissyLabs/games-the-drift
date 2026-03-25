# Test Edge Cases

## Covered Edge Cases

### World Generation
- **Infinite world**: Sectors generated on-demand beyond initial 3x3 grid
- **Lazy generation**: SectorManager materialises sectors when first accessed
- **Bounds checking**: MAX_EXPLORE_RADIUS (50) prevents unbounded generation
- **Out-of-bounds rejection**: Sectors beyond radius return undefined
- **Determinism across calls**: Same seed + same parameters = identical output
- **On-demand matches initial**: generateSector matches generateWorld for same coords
- **Production rate bounds**: Validated to be 1-3 range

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
- **Balance cap**: Resources capped at MAX_RESOURCE_BALANCE (10,000)
- **Production cap**: Tick production doesn't overflow the cap
- **Crafting output cap**: Craft completion respects the cap
- **Transfer validation**: Cannot transfer more than available
- **Transfer amount validation**: Must be positive integers
- **Zero resources**: All types start at 0

### State Persistence
- **Player deserialization**: Sets (subscribedSectors, sectorsExplored, nodesOwned) restored correctly
- **Inventory preservation**: Resource balances survive serialization roundtrip
- **Alliance roundtrip**: Terms, members, expiry preserved
- **Build queue roundtrip**: Structure type, ticks, costs preserved
- **Dynamic sector persistence**: Lazily generated sectors saved and restored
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
- **All event types**: 17 event types verified with correct payloads
- **sector:discovered**: Emitted on first-time sector entry with terrain and count
- **Broadcast failure**: Errors caught and logged, not thrown

### Challenge Types (Session 4)
- **Optimization challenge**: evaluateOptimization produces deterministic, varied scores
- **Optimization solve**: Finds input below targetScore threshold
- **Optimization impossible**: targetScore=0 correctly unsolvable
- **Optimization missing params**: Returns false when params absent
- **Pattern-match challenge**: countPatternOccurrences with case-insensitive hex matching
- **Pattern-match solve**: Finds hash containing required byte pattern
- **Pattern-match missing params**: Returns false when params absent
- **Type selection determinism**: chooseChallengeType same seed/node/tick = same type
- **Type distribution**: Multiple types appear across varied inputs
- **Unknown type fallback**: verifyAnySolution and solveAnyChallenge return false/null

### Crafting System (Session 4)
- **Unknown recipe**: startCraft returns 'Unknown recipe'
- **Non-existent node**: startCraft returns 'Node not found'
- **Wrong owner**: Non-owner cannot craft at another player's node
- **Missing structure**: Craft rejected when required structure absent
- **Insufficient level**: Level 1 refinery cannot run level 2 recipe
- **Duplicate craft**: Same node+recipe already in progress rejected
- **Insufficient resources**: Craft rejected when inputs unavailable
- **Input deduction**: Resources deducted at craft start
- **Timed completion**: Craft completes after required ticks
- **Output delivery**: Output resources added to crafter's inventory
- **Queue cleanup**: Completed crafts removed from queue
- **Re-craft**: Can restart same recipe after previous completes
- **Level 2 recipe**: synthesize-plasma at level 2 refinery succeeds
- **Level 3 recipe**: plasma-infusion at level 3 refinery succeeds
- **Level 2 blocked**: plasma-infusion at level 2 refinery rejected

### Disconnect/Reconnect (Session 4)
- **Decay countdown**: Disconnected player's structures start decaying after threshold
- **Reconnect repair**: Re-subscribing sectors stops decay and starts repair
- **Build cancellation**: In-progress builds cancelled on disconnect
- **Build refund**: Resource cost refunded for cancelled builds
- **Craft cancellation**: In-progress crafts cancelled on disconnect
- **Craft refund**: Input resources refunded for cancelled crafts
- **Inventory preservation**: Player inventory unchanged across disconnect/reconnect
- **Node ownership preserved**: Nodes still owned after disconnect
- **Explored sectors preserved**: sectorsExplored set intact after disconnect
- **Multi-player independence**: One player disconnecting doesn't affect another
- **Simultaneous disconnect**: Multiple players disconnecting simultaneously doesn't crash

### Concurrency (Session 6)
- **DM serialisation**: Promise queue ensures sequential DM processing
- **Queue error recovery**: Errors in one DM don't break subsequent processing
- **Tick overlap guard**: Concurrent tick attempts are skipped
- **claimNode atomicity**: Second synchronous claim returns false
- **Configurable radius**: isInBounds respects custom radius parameter
- **Radius 0 = infinite**: Radius ≤ 0 disables bounds checking
- **SectorManager custom radius**: Lazy generation uses configured radius
- **SectorManager default radius**: 0 falls back to MAX_EXPLORE_RADIUS

### Cross-Game Reputation (Session 6)
- **Empty entries**: Returns empty map
- **Territory from claims**: Correct per-node scoring
- **Territory from structures**: Correct per-structure scoring
- **Max-level bonus**: Extra points for max-level structures
- **Decay subtraction**: Net structures reduced by decay count
- **No negative territory**: Decay can't produce negative scores
- **First-sector bonus**: First claimer gets exploration bonus
- **Unique sectors**: Each sector counted once per player
- **Alliance scoring**: Both members credited for alliance
- **Transfer scoring**: Sender credited per transfer
- **Weighted overall**: Correct weight application
- **Craft exclusion**: Craft actions don't count as structures
- **Multi-player independence**: Separate accumulation per player
- **Determinism**: Same entries → same scores across runs
- **Single player query**: computePlayerReputation filters correctly
- **Unknown player**: Returns undefined

### Resource Overflow (Session 6)
- **Production cap**: Many nodes can't exceed MAX_RESOURCE_BALANCE
- **Zero-health decay**: Low-health structures cleaned up correctly

### Build Queue (Session 6)
- **Exact completion**: Build completes at ticksRemaining=0
- **Independent progress**: Multiple builds on different nodes tick independently

### Host Diagnostics (Session 6)
- **Stats before start**: getStats returns zeroed metrics pre-start
- **Stats with radius**: Custom exploreRadius doesn't break stats

### Join Rate Limiting (Session 7)
- **Within cooldown**: Join within 10s of previous join is rejected
- **Cooldown expired**: Join after 10s is accepted
- **First join**: No prior record = always accepted

### Sector Overcrowding (Session 7)
- **Full sector**: Entry rejected when MAX_PLAYERS_PER_SECTOR reached
- **Room available**: Entry accepted when below cap
- **Already subscribed**: Re-entry not blocked (skip overcrowding check)
- **Disconnect frees slot**: Clearing subscribedSectors reduces sector count
- **Player leaving opens slot**: Count decreases when player leaves

### Long-Session Memory Cleanup (Session 7)
- **Departed player maps pruned**: lastSectorEnterTime, coBuildsCount, resourceTransfersCount
- **Stale join times pruned**: Entries older than 5 minutes removed
- **Active player data preserved**: Cleanup doesn't touch registered players
- **Empty maps safe**: Cleanup on empty maps is a no-op

### Co-Build Detection (Session 7)
- **Ally in same sector**: Co-build detected
- **Ally in different sector**: Not a co-build
- **No alliance**: Not a co-build
- **Non-allied player**: Not a co-build even if in same sector
- **Multiple alliances**: Checks all alliances for matching ally
- **Self-detection prevented**: Builder is not their own co-builder
- **Disconnected ally**: Cleared sectors mean no co-build

### Pubkey Format Validation (Session 7)
- **Valid 64-char hex**: Accepted (lowercase, uppercase, mixed)
- **Short pubkey**: Rejected with format error
- **Non-hex characters**: Rejected with format error
- **Too-long pubkey**: Rejected with format error
- **Empty string**: Caught by missing field check

### Explorer Fallback (Session 7)
- **Nearest unvisited**: Returns closest unvisited sector via spiral
- **Skips first ring**: When ring-1 fully visited, returns ring-2
- **Overcrowding recovery**: Player times out after 10s without sector:state

### Alliance Expiry (Session 7)
- **Never expires**: expiresAtTick=0 never triggers expiry
- **Exact tick**: Expires when currentTick >= expiresAtTick
- **Multi-expiry**: Multiple alliances can expire on same tick
- **Non-expiring preserved**: Alliance with duration=0 survives past other expiries

### Session-End Scoring (Session 7)
- **Zero activity**: All zero inputs → zero overall score
- **Mixed activity**: Correct weighted formula verified
- **Tick 0 join**: ticksPlayed = 0 for same-tick join
- **Long session**: ticksPlayed handles 100,000+ ticks

### DmValidator (Session 8)
- **Valid message accepted**: Properly decoded and validated
- **Duplicate rejection**: Same bytes rejected on second submit
- **Different nonces accepted**: Same content with different nonces = unique
- **Stale timestamp**: Messages >2min old rejected
- **Future timestamp**: Messages >30s in future rejected
- **No timestamp**: Accepted for backwards compatibility
- **Malformed JSON**: Returns decode-error
- **Cooldown trigger**: N invalid requests triggers cooldown
- **Cooldown expiry**: Expired cooldowns auto-clear
- **Reset per tick**: Counter reset prevents cross-tick accumulation
- **Stale entry pruning**: Old dedup and cooldown entries cleaned

### AllianceManager (Session 8)
- **Form alliance**: Creates alliance between two players
- **Duplicate rejection**: Same players can't form second alliance
- **Proposer limit**: Max 3 alliances enforced for proposer
- **Accepter limit**: Max 3 alliances enforced for accepter
- **Expiry tick**: Duration-based expiry calculated correctly
- **Never-expires**: duration=0 sets expiresAtTick=0
- **Leave dissolves**: 2-member alliance dissolved when one leaves
- **Leave non-existent**: Returns null for unknown alliance
- **Mass expiry**: Multiple alliances expired on same tick
- **areAllied**: Correct bidirectional check
- **Snapshot restoration**: set() correctly restores alliance

### Challenge Rotation (Session 8)
- **Rotation per tick**: Unclaimed node challenge changes each tick
- **Claimed nodes unaffected**: No rotation for owned nodes
- **Type variance**: Multiple challenge types appear over 200 ticks
- **Dynamic difficulty**: More bots in sector = higher difficulty

### Stress Tests (Session 8)
- **50 players across sectors**: No errors over 20 ticks
- **All nodes claimed**: Resource production for all players
- **Resource cap under load**: MAX_RESOURCE_BALANCE never exceeded
- **Mass disconnect**: All players disconnect, structures decay correctly
- **1000 unique DM messages**: No false positive dedup rejections
- **100 duplicate messages**: Only first accepted
- **Cooldown isolation**: One player's cooldown doesn't affect others
- **30-player alliance scaling**: Max limits enforced correctly
- **50-alliance mass expiry**: All expired and cleaned up
- **500 rapid ticks**: Completes in <5s, resources within bounds

### Logger (Session 8)
- **Info via console.log**: Correct routing
- **Warn via console.warn**: Correct routing
- **Error via console.error**: Correct routing
- **Structured data**: JSON included in output
- **Level filtering**: Below-minimum levels suppressed
- **Runtime level change**: setLevel changes filtering
- **Child logger**: Sub-component prefix correct
- **ISO timestamp**: Starts with YYYY-MM-DD

### ScoreManager (Session 9)
- **Co-build increment**: Independent per-player counting
- **Resource transfer tracking**: Separate from co-builds
- **First entrant**: First player in sector gets true, second gets false
- **Re-entry**: Same player re-entering same sector not double-counted
- **Multi-sector first entries**: Counted correctly across sectors
- **Score computation**: Integrates all counters with SectorManager
- **Max-level structure bonus**: Correctly identified at level ≥ 3
- **Cooperation scoring**: Alliance count + co-builds + transfers
- **Cleanup**: Departed players removed from all maps
- **Persistence round-trip**: Restore from snapshot preserves all state

### State Persistence Round-Trip (Session 9)
- **Player inventory**: Exact amounts survive save/load
- **Player sets**: subscribedSectors, sectorsExplored, nodesOwned survive as Sets
- **Alliance data**: ID, name, members, terms, tick data survive
- **Build queue**: structureType, ticksRemaining, resourceCost survive
- **Craft queue**: recipeId, nodeId, ticksRemaining survive
- **Scoring counters**: coBuilds, transfers, firstSectorVisitors, sectorFirstEntrant survive
- **Node state**: Owner, challenge, structures (level, health) survive
- **Multi-player**: Multiple players each with distinct state survive
- **Missing file**: Returns null gracefully

### Builder Decision-Making (Session 9)
- **No nodes**: Returns null
- **No resources**: Returns null
- **Refinery priority**: Preferred over extractor when affordable
- **Duplicate prevention**: Skips refinery/beacon if already on node
- **Capacity limit**: Returns null at MAX_STRUCTURES_PER_NODE
- **Active build skip**: Nodes with in-progress builds skipped
- **Wall strategy**: Built on nodes with existing structures for protection
- **Build count tracking**: Incremented on each decision
- **Upgrade at max level**: Returns null
- **Craft output threshold**: Skips recipes producing resources above 20

### Explorer Navigation (Session 9)
- **Terrain preference**: Crystalline > volcanic > plains > barren
- **Spiral outward**: Visits ring-2 when ring-1 exhausted
- **Fallback sector**: Finds unvisited sector for overcrowding recovery
- **Re-visit**: Visited set count stable on re-entry

### Solver Concurrency (Session 9)
- **Concurrent guard**: Only one solve at a time, second returns null
- **Flag reset**: isSolving() returns false after completion
- **Count tracking**: getSolvedCount() incremented on success

### Upgrade Pubkey Verification (Session 9)
- **Mismatch detection**: Claimed builderPubkeyHex != envelope sender rejected
- **Matching pubkey**: Accepted when claimed matches envelope

### Self-Alliance (Session 9)
- **Prevention**: formAlliance(A, A, ...) returns success=false

### World Determinism (Session 9)
- **Cross-call identity**: Two generateWorld(same seed) produce identical sectors, nodes, terrain
- **Cross-seed divergence**: Different seeds produce different worlds
- **Seed generation**: generateSeed produces unique 64-char hex strings

### Message Helpers (Session 9)
- **Round-trip**: encodePayload → decodePayload preserves all fields
- **All message types**: world:init, node:claimed, build:complete, build:rejected, already-claimed, tick:update

### Constants Validation (Session 9)
- **Positive values**: grid, tick, decay, difficulty, resource cap all positive
- **Crafting recipes**: All have id, name, inputs, outputs, craftTicks, minLevel
- **Scoring weights**: Sum to 1.0

### PlayerManager Lifecycle (Session 10)
- **Join validation**: Player join creates state, trust granted, spectator notified
- **Duplicate join**: Re-join of already-registered player handled gracefully
- **Leave cleanup**: Player leave removes state, trust revoked, spectator notified
- **Disconnect handling**: Builds/crafts cancelled with refund, sectors cleared
- **Sector enter**: Subscribes player, broadcasts sector state
- **Sector overcrowding**: Entry rejected at MAX_PLAYERS_PER_SECTOR
- **Cleanup stale data**: Departed player maps pruned correctly

### DriftPlayer Lifecycle (Session 10)
- **Construction**: DriftPlayer initialises with correct defaults
- **Inventory management**: Resource tracking across add/deduct operations
- **Strategy assignment**: Explorer, solver, builder modules attached correctly

### Host Handler Edge Cases (Session 10)
- **Build cost lookup**: Correct costs for all structure types
- **Challenge generation**: Deterministic per seed+coords+tick
- **Sector state broadcast**: Includes all nodes, structures, events
- **Crafting validation**: Recipe, structure, level, resource checks
- **Scoring integration**: Score computation from handler context

### Resource Transfer Edge Cases (Session 10)
- **Negative amount**: Rejected with validation error
- **Zero amount**: Accepted as no-op
- **Fractional amount**: Rejected (positive integers only)
- **Exceeds balance**: Rejected when sender lacks funds
- **Balance cap**: Recipient capped at MAX_RESOURCE_BALANCE
- **Multi-resource transfer**: Each resource type validated independently
- **Non-allied transfer**: Rejected without alliance or same-sector

### Persistence Error Handling (Session 10)
- **Corrupted JSON file**: Returns null or throws descriptively
- **Missing fields**: Partial state handled with defaults
- **Roundtrip fidelity**: All data types survive save/load cycle
- **Deserialize edge cases**: Empty arrays, null values, missing keys

### Tick Crafting Events (Session 10)
- **Craft queue progression**: ticksRemaining decrements each tick
- **Craft completion**: Output resources added, queue entry removed
- **Multiple crafts**: Independent progression per queue entry
- **Production during craft**: Extractors still produce while crafts in progress

### Game Flow Integration (Session 10)
- **Claim-build-produce**: Full cycle from claim through resource production
- **Multi-player flow**: Multiple players with independent game states
- **Alliance in flow**: Alliance formation affects co-build scoring
- **Decay in flow**: Absent player structures decay over time

### World Determinism (Session 10)
- **Seed determinism**: Same seed always produces identical world
- **Terrain distribution**: All terrain types appear across sectors
- **Lazy sector matching**: On-demand sector matches initial generation
- **Cross-seed divergence**: Different seeds produce different layouts

## Edge Cases Not Yet Covered (Future Work)

### Network-Level
- Network partition and reconciliation
- Host failover (multi-host model)

### Teleporter Structure (Session 14)
- **Build costs**: Requires all 3 resources (CRYSTAL, ORE, PLASMA)
- **Build time**: 6 ticks (longest of all structures)
- **Most expensive**: Total cost exceeds all other structure types
- **Only PLASMA user**: Only structure requiring PLASMA to build
- **SectorManager integration**: Enqueue/dequeue build correctly
- **Not-owner rejection**: Cannot build teleporter on another's node
- **Upgrade costs**: Scale with level like other structures
- **Max-level cap**: Returns null for level 3 teleporter upgrade
- **Normal decay**: No special decay resistance (unlike wall)
- **Wall protection**: Teleporter benefits from wall decay resistance on same node
- **Destruction**: Teleporter removed when health reaches 0
- **No production**: Teleporter does not produce resources
- **Build completion**: Completes after TELEPORTER_BUILD_TICKS
- **DM build request**: Correctly deducts all 3 resources
- **PLASMA check**: Rejects build when player lacks PLASMA
- **Builder priority**: Teleporter lower priority than refinery/beacon/wall
- **Upgrade with PLASMA**: Builder can upgrade teleporter when resources available
- **Constants validation**: All teleporter constants are positive integers

### Logic-Puzzle Challenge (Session 14)
- **Constraint satisfaction**: Hash bytes must match (byte & mask) === value
- **Valid solution**: Correctly verifies solutions meeting all constraints
- **Invalid solution**: Rejects solutions failing constraints
- **Empty constraints**: Returns false
- **Undefined constraints**: Returns false
- **Undefined params**: Returns false
- **Out-of-range position**: Rejects positions >= 32
- **Negative position**: Rejects negative positions
- **Solvable**: Solver finds solutions for simple nibble constraints
- **Two constraints**: Solver handles multiple constraints
- **Impossible constraints**: Returns null for out-of-range positions
- **Unified dispatch**: verifyAnySolution and solveAnyChallenge handle logic-puzzle
- **Generation**: generateTypedChallenge creates valid constraints
- **Solvability**: Generated challenges are solvable at various difficulties
- **Determinism**: Same seed produces same constraints
- **Seed variance**: Different seeds produce different constraints
- **Position collision prevention**: No two constraints target same position
- **Distribution**: Logic-puzzle appears ~13% of generated challenges
- **Cross-verification**: Solutions don't cross-verify between challenges

### State Persistence Hardening (Session 14)
- **Save success**: Returns true on successful write
- **Save failure**: Returns false when directory creation fails
- **Unknown version**: Returns null for version != 1
- **Invalid JSON**: Returns null for corrupted file
- **Nonexistent dir**: Returns null gracefully
- **Teleporter roundtrip**: Teleporter structures survive save/load
- **Scoring roundtrip**: co-builds, transfers, firstSectorVisitors survive
- **Empty state**: Empty maps save and load correctly

### Entry Point Robustness (Session 14)
- **unhandledRejection**: Logged via Logger in both entry points
- **Signal handler errors**: try/catch prevents unclean shutdown
- **Logger migration**: All entry points use Logger, no direct console.*

### Spectator Web UI (Session 15)
- **HTTP serving**: Serves index.html, style.css, app.js with correct MIME types
- **404 handling**: Unknown paths return 404
- **Directory traversal**: Paths with `..` are prevented
- **WebSocket snapshot**: New connections receive immediate world snapshot
- **WebSocket events**: pushEvent delivers to all connected browsers
- **WebSocket tick**: pushTick delivers tick+timestamp to browsers
- **Multiple clients**: Broadcasts reach all connected clients simultaneously
- **Client tracking**: getClientCount() accurately tracks connect/disconnect
- **Rapid events**: 50 events pushed in quick succession all delivered
- **Disconnect during broadcast**: No crash when client disconnects mid-broadcast
- **Snapshot update**: Updated snapshot reflects for new connections
- **Full sector data**: Complex snapshot with 9 sectors, structures, players serialized
- **Double stop**: Calling stop() twice is safe
- **Pre-start safety**: pushEvent/pushTick don't crash before start()
- **Concurrent connections**: 5+ simultaneous WebSocket clients handled
- **DriftHost integration**: spectatorPort=0 disables, >0 enables embedded server
- **onEvent bridge**: SpectatorPublisher callback invoked for all 17 event types
- **Callback null safety**: setOnEvent(null) stops invocation
- **Callback error safety**: Throwing callback doesn't crash publisher
- **UI content validation**: HTML has required elements, JS handles all event types
- **CSS validation**: Custom properties, responsive breakpoints, animations defined

### Teleporter Fast-Travel (Session 16)
- **Valid teleport**: Accepted between owned teleporters in different sectors
- **Source not found**: Non-existent source node rejected
- **Destination not found**: Non-existent destination node rejected
- **Unowned source**: Source not owned by player or ally rejected
- **Unowned destination**: Destination not owned by player or ally rejected
- **Incomplete source teleporter**: buildProgress < 100 rejected
- **No teleporter structure**: Node without teleporter structure rejected
- **Same sector**: Source and destination in same sector rejected
- **Ally-owned teleporter**: Can teleport using allied player's teleporter
- **Level 2+ teleporter**: Higher-level teleporters valid for teleport
- **Null owner source**: Unclaimed node with teleporter rejected
- **Multi-structure node**: Node with extractor+wall+teleporter correctly recognized
- **Multiple teleporters across sectors**: 5 teleporters tracked correctly
- **Cooldown enforcement**: Rapid successive teleports rejected
- **Cooldown tracking**: Cooldown set after successful teleport
- **Pubkey mismatch**: Claimed pubkey vs envelope sender mismatch rejected
- **Unregistered player**: DM from non-registered player rejected
- **Sector subscription check**: Player must be in source sector
- **Host subscribes to destination tag**: Host subscribes on successful teleport
- **Spectator event published**: teleportUsed() called with correct parameters
- **Signature verification**: createTeleportRequest produces verifiable Ed25519 signature
- **Signature tampering detection**: Modified destination invalidates signature
- **Player bot: incomplete teleporter**: No teleport request when source incomplete
- **Player bot: no host**: No teleport attempted when host disconnected
- **Player bot: invalid node ID format**: Unparseable node IDs skipped
- **Player bot: unvisited adjacent preferred**: Walking preferred over teleporting when adjacent unvisited
- **Player bot: all visited fallback**: Teleports when no unvisited adjacent sectors
- **Message validation**: All required fields checked (fromSector, fromNodeId, toSector, toNodeId, playerPubkeyHex format)

### Spectator UI Polish (Session 16)
- **Color legend**: Legend rendered on init with Crystal/Ore/Plasma
- **Event filter buttons**: All 5 filter categories present in HTML
- **Filter category mapping**: Events correctly categorized (claim, build, player, alliance)
- **Active filter state**: New events hidden when not matching active filter
- **Filter application**: Existing entries shown/hidden on filter change
- **Leaderboard tooltips**: Column headers have scoring formula descriptions
- **Node tooltips**: Rich tooltips show owner, resource, structure details
- **Teleport event**: teleport:used event formatted with arrow notation

### Snapshot Validation (Session 17)
- **Null snapshot**: Rejected as invalid
- **Non-object snapshot**: Rejected
- **Missing seed**: Empty string or missing seed rejected
- **Invalid currentTick**: Non-integer, negative, or missing rejected
- **Invalid timestamp**: Zero, negative, or missing rejected
- **Missing sectors array**: Rejected
- **Sector missing key/coords/nodes/terrain**: Each field validated
- **Non-numeric coords**: x/y must be numbers
- **Missing players array**: Rejected
- **Invalid pubkeyHex**: Must be 64-char hex string
- **Missing peerId/inventory/subscribedSectors**: Each validated
- **Array vs object inventory**: Array inventory rejected (must be object)
- **Missing alliances/buildQueue**: Arrays required
- **BuildQueue entry validation**: nodeId, sectorKey, structureType, ticksRemaining
- **load() with invalid file**: Returns null instead of crashing
- **Valid snapshot with optional fields**: Passes validation

### Spectator Enhancements (Session 17)
- **Connection quality**: Tick timing computed from ring buffer of 5 arrivals
- **Quality thresholds**: Good (0.8-1.3x), warn (0.5-2.0x), bad (outside)
- **Bot filter**: Events filtered by primary bot pubkey
- **Dual filter**: Category filter + bot filter compose (AND logic)
- **Event replay buffer**: Last 50 events buffered for late-joiners
- **CSP header**: Only on HTML files, restricts to self + WebSocket
- **Health bars**: Green/yellow/red based on structure health percentage
- **Sector heat map**: Border glow intensity based on claim density
- **Keyboard shortcuts**: +/- zoom, arrows navigate, Escape deselect
- **Teleporter network viz**: SVG lines between sectors with teleporters
- **Game stats panel**: Sectors, claims, structures, teleporters, alliances

### Teleporter Difficulty Scaling (Session 17)
- **0 teleporters**: Base difficulty unchanged
- **1-2 teleporters**: No bonus (floor(n/3) = 0)
- **3 teleporters**: +1 difficulty bit
- **6 teleporters**: +2 difficulty bits
- **Stacks with bots**: teleporter bonus + bot bonus + distance bonus all additive

### Ledger
- Ledger entry ordering under concurrent writes
- Ledger consensus quorum failures
