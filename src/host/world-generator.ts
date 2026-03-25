/**
 * Procedural world generation for The Drift.
 *
 * All generation is deterministic given the same seed, so any peer can
 * independently reproduce and verify the world without trusting the host.
 * SHA-256 is used as the sole mixing primitive so that verification
 * requires only standard cryptographic primitives.
 */

import { createHash } from 'node:crypto';
import type { SectorState, NodeState, Coords, TerrainType, Challenge, ChallengeType, ResourceType } from '../shared/types.js';
import { GRID_SIZE, MAX_EXPLORE_RADIUS, NODES_PER_SECTOR, CHALLENGE_DIFFICULTY_BASE, TERRAIN_RESOURCES } from '../shared/constants.js';
import { generateTypedChallenge } from './challenge-generator.js';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Produce a deterministic hex digest by hashing the concatenation of a seed
 * string and one or more additional domain-separation parts.
 *
 * @param seed  - Game world seed.
 * @param parts - Domain labels and variable identifiers to mix in.
 * @returns 64-character lowercase hex string.
 */
function hashHex(seed: string, ...parts: string[]): string {
  return createHash('sha256').update(seed + ':' + parts.join(':')).digest('hex');
}

/**
 * Extract an unsigned integer from a slice of a hex string.
 *
 * @param hex    - Source hex string (e.g. SHA-256 digest).
 * @param offset - Starting character index within the string.
 * @param length - Number of hex characters to consume (max 8 for safe JS int).
 * @returns Parsed integer value.
 */
function hexToNumber(hex: string, offset: number, length: number): number {
  return parseInt(hex.slice(offset, offset + length), 16);
}

// ---------------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------------

/**
 * Deterministically assign terrain to a sector from the world seed and its
 * coordinates.  Distribution across the four types is roughly uniform.
 *
 * @param seed   - World seed.
 * @param coords - Sector grid coordinates.
 * @returns One of the four {@link TerrainType} values.
 */
function generateTerrain(seed: string, coords: Coords): TerrainType {
  const hash = hashHex(seed, 'terrain', `${coords.x},${coords.y}`);
  const terrains: TerrainType[] = ['plains', 'volcanic', 'crystalline', 'barren'];
  return terrains[hexToNumber(hash, 0, 2) % terrains.length];
}

// ---------------------------------------------------------------------------
// Challenges
// ---------------------------------------------------------------------------

/**
 * Generate a deterministic proof-of-work challenge for a node at a specific
 * game tick.
 *
 * The challenge seed is derived from the world seed, the node ID, and the
 * tick number so that:
 * - Different nodes have different challenges even at the same tick.
 * - The same node gets a fresh challenge each time it is reclaimed (tick
 *   advances after every successful claim).
 * - Any verifier can reproduce the expected challenge without contacting the
 *   host.
 *
 * @param seed   - World seed committed to the ledger at game start.
 * @param nodeId - Canonical node identifier (`n-{x}.{y}.{index}`).
 * @param tick   - Current game tick at the time the challenge is issued.
 * @returns A {@link Challenge} ready to be embedded in {@link NodeState}.
 */
/**
 * Deterministically choose a challenge type based on the node hash.
 * Distribution: 50% hash-preimage, 22% optimization, 15% pattern-match, 13% logic-puzzle.
 */
export function chooseChallengeType(seed: string, nodeId: string, tick: number): ChallengeType {
  const typeHash = hashHex(seed, 'challenge-type', nodeId, `${tick}`);
  const roll = hexToNumber(typeHash, 0, 4) % 100;
  if (roll < 50) return 'hash-preimage';
  if (roll < 72) return 'optimization';
  if (roll < 87) return 'pattern-match';
  return 'logic-puzzle';
}

/**
 * Compute a distance-based difficulty bonus from a node ID.
 *
 * Sectors farther from the origin have slightly higher difficulty, making
 * exploration more rewarding but riskier.  The bonus is +1 difficulty per
 * 5 sectors of Chebyshev distance from the origin (max +5 at radius 25+).
 *
 * @param nodeId - Node identifier in format `n-{x}.{y}.{index}`.
 * @returns Non-negative difficulty bonus.
 */
export function distanceDifficultyBonus(nodeId: string): number {
  const match = nodeId.match(/^n-(-?\d+)\.(-?\d+)\.\d+$/);
  if (!match) return 0;
  const x = parseInt(match[1], 10);
  const y = parseInt(match[2], 10);
  const distance = Math.max(Math.abs(x), Math.abs(y));
  return Math.min(5, Math.floor(distance / 5));
}

export function generateChallenge(
  seed: string,
  nodeId: string,
  tick: number,
  activeBotCount: number = 0,
  teleporterCount: number = 0,
): Challenge {
  const challengeSeed = hashHex(seed, 'challenge', nodeId, `${tick}`);

  // Dynamic difficulty: base + bot scaling + distance bonus + teleporter network bonus
  // Each bot beyond the first adds 1 bit of difficulty
  // Distance from origin adds up to 5 bits
  // Each 3 teleporters in the sector's vicinity adds 1 bit (teleporter networks
  // make sectors easier to reach, so challenges should be harder to compensate)
  const teleporterBonus = Math.floor(teleporterCount / 3);
  const dynamicDifficulty = CHALLENGE_DIFFICULTY_BASE
    + Math.max(0, activeBotCount - 1)
    + distanceDifficultyBonus(nodeId)
    + teleporterBonus;

  // Choose challenge type deterministically
  const challengeType = chooseChallengeType(seed, nodeId, tick);

  return generateTypedChallenge(challengeType, challengeSeed, dynamicDifficulty);
}

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------

/**
 * Generate all nodes for a single sector.
 *
 * Production rates range from 1 to 3 CRYSTAL per tick and are derived
 * deterministically from the world seed and node identifier.
 *
 * @param seed   - World seed.
 * @param coords - Sector grid coordinates.
 * @returns Array of {@link NodeState} objects, length equal to {@link NODES_PER_SECTOR}.
 */
function generateNodes(seed: string, coords: Coords, terrain: TerrainType): NodeState[] {
  const nodes: NodeState[] = [];
  const terrainResources = TERRAIN_RESOURCES[terrain] ?? ['CRYSTAL'];

  for (let i = 0; i < NODES_PER_SECTOR; i++) {
    const nodeId = `n-${coords.x}.${coords.y}.${i}`;
    const nodeHash = hashHex(seed, 'node', nodeId);
    // Base production 1–3, plus distance bonus (up to +2 at radius 20+)
    const baseProduction = 1 + (hexToNumber(nodeHash, 0, 2) % 3);
    const distance = Math.max(Math.abs(coords.x), Math.abs(coords.y));
    const distanceBonus = Math.min(2, Math.floor(distance / 10));
    const productionRate = baseProduction + distanceBonus;

    // Assign resource based on terrain and node index
    const resourceIndex = hexToNumber(nodeHash, 2, 2) % terrainResources.length;
    const resource = terrainResources[resourceIndex] as ResourceType;

    nodes.push({
      nodeId,
      owner: null,
      resource,
      productionRate,
      structures: [],
      challenge: generateChallenge(seed, nodeId, 0), // initial challenge at tick 0
    });
  }
  return nodes;
}

// ---------------------------------------------------------------------------
// Adjacency
// ---------------------------------------------------------------------------

/**
 * Return the coordinates of all cardinal neighbours of a sector.
 *
 * If `MAX_EXPLORE_RADIUS` is non-zero, neighbours that fall outside
 * the exploration boundary are excluded.  Otherwise the world is infinite
 * and all four neighbours are always returned.
 *
 * @param coords - The sector whose neighbours are needed.
 * @returns Array of up to four adjacent {@link Coords}.
 */
export function getAdjacentSectors(coords: Coords): Coords[] {
  const adjacent: Coords[] = [];
  const directions: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (const [dx, dy] of directions) {
    const nx = coords.x + dx;
    const ny = coords.y + dy;
    if (MAX_EXPLORE_RADIUS > 0 && (Math.abs(nx) > MAX_EXPLORE_RADIUS || Math.abs(ny) > MAX_EXPLORE_RADIUS)) {
      continue;
    }
    adjacent.push({ x: nx, y: ny });
  }
  return adjacent;
}

/**
 * Check whether a coordinate pair is within the explorable world bounds.
 */
export function isInBounds(coords: Coords, radius?: number): boolean {
  const r = radius ?? MAX_EXPLORE_RADIUS;
  if (r <= 0) return true;
  return Math.abs(coords.x) <= r && Math.abs(coords.y) <= r;
}

/**
 * Generate a single sector on-demand from its coordinates and the world seed.
 *
 * This is the building block for the infinite world: sectors are materialised
 * lazily the first time any player enters them.
 *
 * @param seed   - World seed committed to the ledger.
 * @param coords - Sector grid coordinates.
 * @returns A fully populated {@link SectorState}.
 */
export function generateSector(seed: string, coords: Coords): SectorState {
  const terrain = generateTerrain(seed, coords);
  return {
    coords,
    nodes: generateNodes(seed, coords, terrain),
    terrain,
    adjacentSectors: getAdjacentSectors(coords),
  };
}

// ---------------------------------------------------------------------------
// World
// ---------------------------------------------------------------------------

/**
 * Generate the initial world from a seed.
 *
 * Materialises the `GRID_SIZE × GRID_SIZE` starting grid centred on the
 * origin.  Additional sectors beyond this grid are generated on-demand via
 * {@link generateSector} when players explore outward.
 *
 * @param seed - World seed (hex string, typically 64 characters from SHA-256).
 * @returns Map from sector key (`"x,y"`) to its initial {@link SectorState}.
 */
export function generateWorld(seed: string): Map<string, SectorState> {
  const sectors = new Map<string, SectorState>();
  const half = Math.floor(GRID_SIZE / 2);

  for (let x = -half; x <= half; x++) {
    for (let y = -half; y <= half; y++) {
      const coords: Coords = { x, y };
      const key = `${x},${y}`;
      sectors.set(key, generateSector(seed, coords));
    }
  }

  return sectors;
}

// ---------------------------------------------------------------------------
// Seed generation
// ---------------------------------------------------------------------------

/**
 * Generate a cryptographically random world seed.
 *
 * Uses `crypto.randomUUID()` as entropy input so the seed is both random
 * and human-distinguishable (64 hex characters after hashing).  The seed
 * should be committed to the shared ledger before the game starts so that
 * all participants can verify world generation independently.
 *
 * @returns 64-character lowercase hex string suitable for use as a world seed.
 */
export function generateSeed(): string {
  return createHash('sha256').update(crypto.randomUUID()).digest('hex');
}
