/**
 * Tests for the world generator module.
 *
 * All assertions operate against the public API:
 *   - generateWorld(seed)
 *   - generateSeed()
 *   - generateChallenge(seed, nodeId, tick)
 */

import { generateWorld, generateSeed, generateChallenge } from '../src/host/world-generator.js';
import { GRID_SIZE, NODES_PER_SECTOR, CHALLENGE_DIFFICULTY_BASE } from '../src/shared/constants.js';
import type { TerrainType } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const FIXED_SEED_A = 'aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899';
const FIXED_SEED_B = '0011223344556677889900aabbccddeeff0011223344556677889900aabbccdd';

const VALID_TERRAIN_TYPES: TerrainType[] = ['plains', 'volcanic', 'crystalline', 'barren'];

// ---------------------------------------------------------------------------
// generateWorld
// ---------------------------------------------------------------------------

describe('generateWorld', () => {
  describe('grid structure', () => {
    it('produces exactly 9 sectors for a 3x3 grid', () => {
      const world = generateWorld(FIXED_SEED_A);
      expect(world.size).toBe(GRID_SIZE * GRID_SIZE);
      expect(world.size).toBe(9);
    });

    it('contains all coordinate keys from -1,-1 to 1,1', () => {
      const world = generateWorld(FIXED_SEED_A);
      const half = Math.floor(GRID_SIZE / 2); // 1

      for (let x = -half; x <= half; x++) {
        for (let y = -half; y <= half; y++) {
          expect(world.has(`${x},${y}`), `missing sector key "${x},${y}"`).toBe(true);
        }
      }
    });

    it('stores correct coords on each sector', () => {
      const world = generateWorld(FIXED_SEED_A);
      for (const [key, sector] of world) {
        const [x, y] = key.split(',').map(Number);
        expect(sector.coords.x).toBe(x);
        expect(sector.coords.y).toBe(y);
      }
    });
  });

  describe('nodes per sector', () => {
    it('gives each sector exactly NODES_PER_SECTOR (4) nodes', () => {
      const world = generateWorld(FIXED_SEED_A);
      for (const [key, sector] of world) {
        expect(sector.nodes.length, `sector "${key}" node count`).toBe(NODES_PER_SECTOR);
        expect(sector.nodes.length).toBe(4);
      }
    });
  });

  describe('node ID format', () => {
    it('follows the pattern "n-{x}.{y}.{index}"', () => {
      const world = generateWorld(FIXED_SEED_A);
      for (const [, sector] of world) {
        const { x, y } = sector.coords;
        sector.nodes.forEach((node, index) => {
          expect(node.nodeId).toBe(`n-${x}.${y}.${index}`);
        });
      }
    });
  });

  describe('initial ownership', () => {
    it('all nodes start unclaimed (owner === null)', () => {
      const world = generateWorld(FIXED_SEED_A);
      for (const [, sector] of world) {
        for (const node of sector.nodes) {
          expect(node.owner).toBeNull();
        }
      }
    });
  });

  describe('challenges', () => {
    it('all nodes have a challenge (not null)', () => {
      const world = generateWorld(FIXED_SEED_A);
      for (const [, sector] of world) {
        for (const node of sector.nodes) {
          expect(node.challenge).not.toBeNull();
        }
      }
    });

    it('all challenges have the base difficulty', () => {
      const world = generateWorld(FIXED_SEED_A);
      for (const [, sector] of world) {
        for (const node of sector.nodes) {
          expect(node.challenge!.difficulty).toBe(CHALLENGE_DIFFICULTY_BASE);
        }
      }
    });

    it('all challenges have a valid challenge type', () => {
      const validTypes = ['hash-preimage', 'optimization', 'pattern-match'];
      const world = generateWorld(FIXED_SEED_A);
      for (const [, sector] of world) {
        for (const node of sector.nodes) {
          expect(validTypes).toContain(node.challenge!.type);
        }
      }
    });
  });

  describe('terrain', () => {
    it('each sector has a valid terrain type', () => {
      const world = generateWorld(FIXED_SEED_A);
      for (const [key, sector] of world) {
        expect(
          VALID_TERRAIN_TYPES,
          `sector "${key}" has invalid terrain "${sector.terrain}"`
        ).toContain(sector.terrain);
      }
    });
  });

  describe('adjacent sectors', () => {
    it('all adjacent-sector coords are within the grid bounds', () => {
      const world = generateWorld(FIXED_SEED_A);
      const half = Math.floor(GRID_SIZE / 2);

      for (const [key, sector] of world) {
        for (const adj of sector.adjacentSectors) {
          expect(
            adj.x >= -half && adj.x <= half,
            `sector "${key}" adj x=${adj.x} out of bounds`
          ).toBe(true);
          expect(
            adj.y >= -half && adj.y <= half,
            `sector "${key}" adj y=${adj.y} out of bounds`
          ).toBe(true);
        }
      }
    });

    it('corner sectors have exactly 2 adjacent sectors', () => {
      const world = generateWorld(FIXED_SEED_A);
      // (-1,-1) is a corner in a 3x3 grid centred on origin
      const corner = world.get('-1,-1')!;
      expect(corner.adjacentSectors.length).toBe(2);
    });

    it('edge (non-corner) sectors have exactly 3 adjacent sectors', () => {
      const world = generateWorld(FIXED_SEED_A);
      // (0,-1) is an edge sector
      const edge = world.get('0,-1')!;
      expect(edge.adjacentSectors.length).toBe(3);
    });

    it('the centre sector has exactly 4 adjacent sectors', () => {
      const world = generateWorld(FIXED_SEED_A);
      const centre = world.get('0,0')!;
      expect(centre.adjacentSectors.length).toBe(4);
    });

    it('adjacent sector keys map to real sectors in the world', () => {
      const world = generateWorld(FIXED_SEED_A);
      for (const [, sector] of world) {
        for (const adj of sector.adjacentSectors) {
          expect(world.has(`${adj.x},${adj.y}`)).toBe(true);
        }
      }
    });
  });

  describe('determinism', () => {
    it('same seed produces an identical world', () => {
      const worldA = generateWorld(FIXED_SEED_A);
      const worldB = generateWorld(FIXED_SEED_A);

      expect(worldA.size).toBe(worldB.size);

      for (const [key, sectorA] of worldA) {
        const sectorB = worldB.get(key)!;
        expect(sectorA.terrain).toBe(sectorB.terrain);
        expect(sectorA.nodes.length).toBe(sectorB.nodes.length);
        sectorA.nodes.forEach((nodeA, i) => {
          const nodeB = sectorB.nodes[i];
          expect(nodeA.nodeId).toBe(nodeB.nodeId);
          expect(nodeA.productionRate).toBe(nodeB.productionRate);
          expect(nodeA.challenge!.seed).toBe(nodeB.challenge!.seed);
          expect(nodeA.challenge!.target).toBe(nodeB.challenge!.target);
        });
      }
    });

    it('different seeds produce different worlds', () => {
      const worldA = generateWorld(FIXED_SEED_A);
      const worldB = generateWorld(FIXED_SEED_B);

      // Collect all terrain values; at least one sector must differ across seeds
      const terrainsA = Array.from(worldA.values()).map(s => s.terrain).join(',');
      const terrainsB = Array.from(worldB.values()).map(s => s.terrain).join(',');

      // Collect all challenge seeds; they must all differ (derived from world seed)
      const challengeSeedsA = Array.from(worldA.values())
        .flatMap(s => s.nodes.map(n => n.challenge!.seed))
        .join(',');
      const challengeSeedsB = Array.from(worldB.values())
        .flatMap(s => s.nodes.map(n => n.challenge!.seed))
        .join(',');

      // Both sets should differ since the world seed is different
      expect(terrainsA === terrainsB && challengeSeedsA === challengeSeedsB).toBe(false);
    });
  });

  describe('production rates', () => {
    it('all node production rates are between 1 and 3 inclusive', () => {
      const world = generateWorld(FIXED_SEED_A);
      for (const [key, sector] of world) {
        for (const node of sector.nodes) {
          expect(
            node.productionRate >= 1 && node.productionRate <= 3,
            `sector "${key}" node "${node.nodeId}" productionRate=${node.productionRate} out of range`
          ).toBe(true);
        }
      }
    });

    it('production rates are integers', () => {
      const world = generateWorld(FIXED_SEED_A);
      for (const [, sector] of world) {
        for (const node of sector.nodes) {
          expect(Number.isInteger(node.productionRate)).toBe(true);
        }
      }
    });
  });
});

// ---------------------------------------------------------------------------
// generateSeed
// ---------------------------------------------------------------------------

describe('generateSeed', () => {
  it('returns a 64-character string', () => {
    const seed = generateSeed();
    expect(seed).toHaveLength(64);
  });

  it('returns a lowercase hexadecimal string', () => {
    const seed = generateSeed();
    expect(seed).toMatch(/^[0-9a-f]{64}$/);
  });

  it('produces different values on successive calls', () => {
    const seed1 = generateSeed();
    const seed2 = generateSeed();
    expect(seed1).not.toBe(seed2);
  });
});

// ---------------------------------------------------------------------------
// generateChallenge
// ---------------------------------------------------------------------------

describe('generateChallenge', () => {
  const NODE_ID = 'n-0.0.0';
  const TICK = 5;

  it('is deterministic for the same inputs', () => {
    const c1 = generateChallenge(FIXED_SEED_A, NODE_ID, TICK);
    const c2 = generateChallenge(FIXED_SEED_A, NODE_ID, TICK);
    expect(c1).toEqual(c2);
  });

  it('changes when the tick changes', () => {
    const c1 = generateChallenge(FIXED_SEED_A, NODE_ID, TICK);
    const c2 = generateChallenge(FIXED_SEED_A, NODE_ID, TICK + 1);
    expect(c1.seed).not.toBe(c2.seed);
    expect(c1.target).not.toBe(c2.target);
  });

  it('changes when the node ID changes', () => {
    const c1 = generateChallenge(FIXED_SEED_A, 'n-0.0.0', TICK);
    const c2 = generateChallenge(FIXED_SEED_A, 'n-0.0.1', TICK);
    expect(c1.seed).not.toBe(c2.seed);
  });

  it('changes when the world seed changes', () => {
    const c1 = generateChallenge(FIXED_SEED_A, NODE_ID, TICK);
    const c2 = generateChallenge(FIXED_SEED_B, NODE_ID, TICK);
    expect(c1.seed).not.toBe(c2.seed);
  });

  it('sets difficulty to CHALLENGE_DIFFICULTY_BASE', () => {
    const challenge = generateChallenge(FIXED_SEED_A, NODE_ID, TICK);
    expect(challenge.difficulty).toBe(CHALLENGE_DIFFICULTY_BASE);
  });

  it('sets a valid challenge type', () => {
    const challenge = generateChallenge(FIXED_SEED_A, NODE_ID, TICK);
    expect(['hash-preimage', 'optimization', 'pattern-match']).toContain(challenge.type);
  });

  it('returns a 64-character hex seed', () => {
    const challenge = generateChallenge(FIXED_SEED_A, NODE_ID, TICK);
    expect(challenge.seed).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns a 64-character hex target', () => {
    const challenge = generateChallenge(FIXED_SEED_A, NODE_ID, TICK);
    expect(challenge.target).toMatch(/^[0-9a-f]{64}$/);
  });
});
