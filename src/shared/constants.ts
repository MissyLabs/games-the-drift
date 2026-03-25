/**
 * Game constants for The Drift.
 *
 * All numeric values match the MVP specification in reference/PLAN.md.
 * Pure constants -- no Leyline SDK imports.
 */

// ---------------------------------------------------------------------------
// World / grid
// ---------------------------------------------------------------------------

/** Side length of the initial square sector grid (3 → 3×3 = 9 sectors). */
export const GRID_SIZE = 3;

/**
 * Maximum coordinate magnitude for sector exploration.
 * Sectors can be generated on-demand up to ±MAX_EXPLORE_RADIUS from the origin.
 * Set to 0 to disable (infinite world, bounded only by integer range).
 */
export const MAX_EXPLORE_RADIUS = 50;

/** Number of claimable nodes in each sector. */
export const NODES_PER_SECTOR = 4;

// ---------------------------------------------------------------------------
// Tick / timing
// ---------------------------------------------------------------------------

/** Duration of one game tick in milliseconds. */
export const TICK_INTERVAL = 60_000;

// ---------------------------------------------------------------------------
// Decay
// ---------------------------------------------------------------------------

/**
 * Number of consecutive ticks a node's owner must be absent before its
 * structures are destroyed.
 */
export const DECAY_THRESHOLD = 5;

/** Health lost per tick while structure is decaying (owner absent past threshold). */
export const DECAY_HEALTH_PER_TICK = 20;

/** Health recovered per tick while owner is present (repair). */
export const REPAIR_HEALTH_PER_TICK = 5;

// ---------------------------------------------------------------------------
// Structures
// ---------------------------------------------------------------------------

/** Maximum number of structures that may be placed on a single node. */
export const MAX_STRUCTURES_PER_NODE = 3;

/** Resource produced by a fully-built extractor per tick. */
export const EXTRACTOR_PRODUCTION_RATE = 2;

/** CRYSTAL cost to initiate an extractor build. */
export const EXTRACTOR_BUILD_COST = 10;

/** Ticks required to complete an extractor build. */
export const EXTRACTOR_BUILD_TICKS = 3;

/** CRYSTAL + ORE cost to build a refinery. */
export const REFINERY_BUILD_COST_CRYSTAL = 20;
export const REFINERY_BUILD_COST_ORE = 10;

/** Ticks required to complete a refinery build. */
export const REFINERY_BUILD_TICKS = 5;

/** Refinery converts raw resources into PLASMA per tick. */
export const REFINERY_PRODUCTION_RATE = 1;

/** CRYSTAL cost to build a beacon. */
export const BEACON_BUILD_COST = 15;

/** Ticks required to complete a beacon build. */
export const BEACON_BUILD_TICKS = 2;

/** Beacon increases production rate of all extractors in the sector. */
export const BEACON_BONUS_RATE = 1;

/** CRYSTAL + ORE cost to build a wall. */
export const WALL_BUILD_COST_CRYSTAL = 8;
export const WALL_BUILD_COST_ORE = 5;

/** Ticks required to complete a wall build. */
export const WALL_BUILD_TICKS = 2;

/** Decay resistance multiplier for nodes with a wall (structures decay slower). */
export const WALL_DECAY_RESISTANCE = 0.5;

/** Cost to build a teleporter (all three resources). */
export const TELEPORTER_BUILD_COST_CRYSTAL = 25;
export const TELEPORTER_BUILD_COST_ORE = 15;
export const TELEPORTER_BUILD_COST_PLASMA = 10;

/** Ticks required to complete a teleporter build. */
export const TELEPORTER_BUILD_TICKS = 6;

/** Cooldown in milliseconds between teleport uses for the same player. */
export const TELEPORT_COOLDOWN_MS = 10_000;

/** Maximum level a structure can be upgraded to. */
export const MAX_STRUCTURE_LEVEL = 3;

/** Maximum number of alliances a single player can be a member of simultaneously. */
export const MAX_ALLIANCES_PER_PLAYER = 3;

/** Minimum interval (in ms) between sector:enter messages from the same player. */
export const SECTOR_ENTER_COOLDOWN_MS = 2_000;

/** Minimum interval (in ms) between player:join messages from the same pubkey. */
export const JOIN_COOLDOWN_MS = 10_000;

/** Maximum number of players that can be subscribed to a single sector. */
export const MAX_PLAYERS_PER_SECTOR = 20;

/** CRYSTAL cost multiplier per upgrade level (cost = base * level). */
export const UPGRADE_COST_MULTIPLIER = 1.5;

/** Ticks required per upgrade level. */
export const UPGRADE_TICKS = 2;

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

/** Starting resource balance for every player. */
export const INITIAL_CRYSTAL = 0;
export const INITIAL_ORE = 0;
export const INITIAL_PLASMA = 0;

/** Maximum resource balance per type. Excess production is discarded. */
export const MAX_RESOURCE_BALANCE = 10_000;

/** Terrain-to-resource mapping for procedural generation. */
export const TERRAIN_RESOURCES: Record<string, string[]> = {
  plains: ['CRYSTAL'],
  volcanic: ['ORE', 'CRYSTAL'],
  crystalline: ['CRYSTAL', 'PLASMA'],
  barren: ['ORE'],
};

// ---------------------------------------------------------------------------
// Challenges
// ---------------------------------------------------------------------------

/** Base difficulty for hash-preimage challenges (leading zero bits). */
export const CHALLENGE_DIFFICULTY_BASE = 18;

// ---------------------------------------------------------------------------
// Security / replay protection
// ---------------------------------------------------------------------------

/** Maximum age (in ms) before a signed message timestamp is considered stale. */
export const MESSAGE_MAX_AGE_MS = 120_000; // 2 minutes

/** Maximum number of recent message hashes to retain for dedup. */
export const DEDUP_CACHE_SIZE = 10_000;

/** How often (in ms) to prune the dedup cache of expired entries. */
export const DEDUP_PRUNE_INTERVAL_MS = 60_000;

// ---------------------------------------------------------------------------
// Pub/sub tags
// ---------------------------------------------------------------------------

/** Top-level game tag used for lobby announcements and world:init. */
export const GAME_TAG = 'game:drift';

/** Tag for the spectator event feed. */
export const SPECTATE_TAG = 'game:drift/spectate';

/**
 * Returns the pub/sub tag for a specific sector.
 *
 * @param x - Sector x coordinate.
 * @param y - Sector y coordinate.
 * @returns Tag string in the form `game:drift/sector:{x},{y}`.
 */
export const sectorTag = (x: number, y: number): string =>
  `game:drift/sector:${x},${y}`;

// ---------------------------------------------------------------------------
// Scoring weights (must sum to 1.0)
// ---------------------------------------------------------------------------

/** Weight applied to the territory sub-score when computing overall score. */
export const SCORE_WEIGHT_TERRITORY = 0.4;

/** Weight applied to the exploration sub-score when computing overall score. */
export const SCORE_WEIGHT_EXPLORATION = 0.3;

/** Weight applied to the cooperation sub-score when computing overall score. */
export const SCORE_WEIGHT_COOPERATION = 0.3;

// ---------------------------------------------------------------------------
// Scoring point values
// ---------------------------------------------------------------------------

/** Territory points awarded for claiming a node. */
export const SCORE_NODE_CLAIMED = 1;

/** Territory points awarded for completing a structure build. */
export const SCORE_STRUCTURE_BUILT = 3;

/** Bonus territory points for a structure that reaches the maximum level. */
export const SCORE_MAX_LEVEL_STRUCTURE = 5;

/** Exploration points awarded the first time a player enters any sector. */
export const SCORE_FIRST_SECTOR = 2;

/** Exploration points awarded for each additional unique sector visited. */
export const SCORE_UNIQUE_SECTOR = 1;

/** Cooperation points awarded when an alliance is successfully formed. */
export const SCORE_ALLIANCE_FORMED = 5;

/** Cooperation points awarded for participating in a co-build. */
export const SCORE_CO_BUILD = 2;

/** Cooperation points awarded per resource transfer to another player. */
export const SCORE_RESOURCE_TRANSFER = 1;

// ---------------------------------------------------------------------------
// Crafting recipes
// ---------------------------------------------------------------------------

import type { CraftingRecipe } from './types.js';

/** All available crafting recipes. */
export const CRAFTING_RECIPES: readonly CraftingRecipe[] = [
  {
    id: 'smelt-ore',
    name: 'Smelt Ore',
    inputs: { ORE: 5 },
    outputs: { CRYSTAL: 3 },
    requiredStructure: 'refinery',
    minLevel: 1,
    craftTicks: 2,
  },
  {
    id: 'synthesize-plasma',
    name: 'Synthesize Plasma',
    inputs: { CRYSTAL: 8, ORE: 4 },
    outputs: { PLASMA: 3 },
    requiredStructure: 'refinery',
    minLevel: 2,
    craftTicks: 3,
  },
  {
    id: 'refine-crystal',
    name: 'Refine Crystal',
    inputs: { CRYSTAL: 10 },
    outputs: { PLASMA: 2 },
    requiredStructure: 'refinery',
    minLevel: 1,
    craftTicks: 2,
  },
  {
    id: 'plasma-infusion',
    name: 'Plasma Infusion',
    inputs: { PLASMA: 5, ORE: 10 },
    outputs: { CRYSTAL: 15 },
    requiredStructure: 'refinery',
    minLevel: 3,
    craftTicks: 4,
  },
] as const;

// ---------------------------------------------------------------------------
// Optimization challenge tuning
// ---------------------------------------------------------------------------

/** Number of polynomial coefficients in an optimization challenge. */
export const OPTIMIZATION_NUM_COEFFICIENTS = 8;

/** Maximum value for each coefficient (range is 1..OPTIMIZATION_COEFFICIENT_MAX). */
export const OPTIMIZATION_COEFFICIENT_MAX = 8;

/** Base target score before difficulty adjustment. */
export const OPTIMIZATION_BASE_TARGET = 2000;

/** Minimum target score (floor after difficulty reduction). */
export const OPTIMIZATION_MIN_TARGET = 500;

/** Difficulty multiplier subtracted per difficulty level. */
export const OPTIMIZATION_DIFFICULTY_MULTIPLIER = 50;

/** Score normalisation modulus (keeps scores within uint16 range). */
export const OPTIMIZATION_SCORE_MODULUS = 65536;
