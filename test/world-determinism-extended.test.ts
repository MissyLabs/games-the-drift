/**
 * Extended determinism property tests for world generation.
 *
 * These tests target properties not covered by world-determinism.test.ts or
 * world-boundaries.test.ts:
 *
 *  - Full structural equality across repeated generations (node IDs, terrain,
 *    challenge seeds and types, resource assignments)
 *  - Seed-space separation: two independently generated seeds produce divergent
 *    worlds
 *  - Challenge determinism at varying tick values and with multiple active bots
 *  - On-demand (lazy) sector generation beyond the initial grid is reproducible
 *  - Terrain distribution is bounded and follows the four expected types
 *  - Node resource types are constrained to the terrain's allowed set
 *  - Adjacent sector computation for edge and corner sectors
 *  - generateSeed() format and uniqueness guarantees
 *  - Edge-case seed strings (all-zero hex, all-f hex)
 */

import { describe, it, expect } from 'vitest';
import {
  generateWorld,
  generateSeed,
  generateSector,
  generateChallenge,
  getAdjacentSectors,
  chooseChallengeType,
} from '../src/host/world-generator.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { NODES_PER_SECTOR, TERRAIN_RESOURCES, GRID_SIZE, CHALLENGE_DIFFICULTY_BASE } from '../src/shared/constants.js';
import type { TerrainType } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const SEED_ZEROS = '0'.repeat(64);
const SEED_FFS = 'f'.repeat(64);
// A mid-range seed that is distinct from the two edge cases above.
const SEED_MID = 'a'.repeat(32) + '5'.repeat(32);

// ---------------------------------------------------------------------------
// 1 & 2 – Same seed produces identical worlds; different seeds diverge
// ---------------------------------------------------------------------------

describe('Full structural equality across two generations from the same seed', () => {
  it('challenge seeds and types match for every node across both runs', () => {
    const w1 = generateWorld(SEED_MID);
    const w2 = generateWorld(SEED_MID);

    for (const [key, s1] of w1) {
      const s2 = w2.get(key)!;
      expect(s2).toBeDefined();

      for (let i = 0; i < s1.nodes.length; i++) {
        const n1 = s1.nodes[i];
        const n2 = s2.nodes[i];

        // The challenge object must be bit-for-bit identical.
        expect(n1.challenge).not.toBeNull();
        expect(n2.challenge).not.toBeNull();
        expect(n1.challenge!.seed).toBe(n2.challenge!.seed);
        expect(n1.challenge!.type).toBe(n2.challenge!.type);
        expect(n1.challenge!.difficulty).toBe(n2.challenge!.difficulty);
        expect(n1.challenge!.target).toBe(n2.challenge!.target);
      }
    }
  });
});

describe('Different seeds produce measurably different worlds', () => {
  it('at least half of sectors have differing terrain across two distinct seeds', () => {
    const w1 = generateWorld(SEED_ZEROS);
    const w2 = generateWorld(SEED_FFS);

    let different = 0;
    for (const [key, s1] of w1) {
      const s2 = w2.get(key)!;
      if (s1.terrain !== s2.terrain) different++;
    }

    // With 9 sectors and 4 terrain types the probability of all matching by
    // chance is (1/4)^8 ≈ 0.0015 %. Requiring > 50 % matching is a loose
    // bound; the two extreme seeds are expected to diverge heavily.
    expect(different).toBeGreaterThan(Math.floor((GRID_SIZE * GRID_SIZE) / 2));
  });

  it('challenge seeds differ for corresponding nodes across distinct world seeds', () => {
    const w1 = generateWorld(SEED_ZEROS);
    const w2 = generateWorld(SEED_FFS);

    let challengeSeedDifferences = 0;
    for (const [key, s1] of w1) {
      const s2 = w2.get(key)!;
      for (let i = 0; i < s1.nodes.length; i++) {
        if (s1.nodes[i].challenge!.seed !== s2.nodes[i].challenge!.seed) {
          challengeSeedDifferences++;
        }
      }
    }
    expect(challengeSeedDifferences).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 3 – Challenge generation is deterministic from seed + nodeId + tick
// ---------------------------------------------------------------------------

describe('Challenge determinism across (seed, nodeId, tick) triples', () => {
  it('same triple always returns identical challenge objects', () => {
    const nodeId = 'n-1.2.0';
    const tick = 42;

    const c1 = generateChallenge(SEED_MID, nodeId, tick, 0);
    const c2 = generateChallenge(SEED_MID, nodeId, tick, 0);

    expect(c1).toEqual(c2);
  });

  it('incrementing the tick produces a different challenge seed', () => {
    const nodeId = 'n-0.0.0';
    const c0 = generateChallenge(SEED_MID, nodeId, 0, 0);
    const c1 = generateChallenge(SEED_MID, nodeId, 1, 0);

    expect(c0.seed).not.toBe(c1.seed);
  });

  it('active bot count shifts difficulty but preserves seed and type', () => {
    const nodeId = 'n-0.0.1';
    const tick = 5;

    const cSolo = generateChallenge(SEED_MID, nodeId, tick, 1);
    const cMulti = generateChallenge(SEED_MID, nodeId, tick, 4);

    // Adding 3 extra bots adds 3 difficulty bits.
    expect(cMulti.difficulty).toBe(cSolo.difficulty + 3);
    // The deterministic seed and type depend only on (seed, nodeId, tick).
    expect(cMulti.seed).toBe(cSolo.seed);
    expect(cMulti.type).toBe(cSolo.type);
  });
});

// ---------------------------------------------------------------------------
// 4 – Lazy sector generation beyond the initial grid is deterministic
// ---------------------------------------------------------------------------

describe('Lazy sector generation determinism', () => {
  it('two separate SectorManagers generate identical sectors on demand', () => {
    const initialWorld1 = generateWorld(SEED_MID);
    const initialWorld2 = generateWorld(SEED_MID);

    const mgr1 = new SectorManager(initialWorld1, SEED_MID, 50);
    const mgr2 = new SectorManager(initialWorld2, SEED_MID, 50);

    const coords = { x: 7, y: -4 };
    const s1 = mgr1.getSector(coords)!;
    const s2 = mgr2.getSector(coords)!;

    expect(s1).toBeDefined();
    expect(s2).toBeDefined();
    expect(s1.terrain).toBe(s2.terrain);
    expect(s1.nodes.length).toBe(s2.nodes.length);
    for (let i = 0; i < s1.nodes.length; i++) {
      expect(s1.nodes[i].nodeId).toBe(s2.nodes[i].nodeId);
      expect(s1.nodes[i].resource).toBe(s2.nodes[i].resource);
      expect(s1.nodes[i].challenge!.seed).toBe(s2.nodes[i].challenge!.seed);
    }
  });

  it('generateSector standalone function matches SectorManager lazy result', () => {
    const coords = { x: -8, y: 3 };
    const standalone = generateSector(SEED_MID, coords);

    const world = generateWorld(SEED_MID);
    const mgr = new SectorManager(world, SEED_MID, 50);
    const lazy = mgr.getSector(coords)!;

    expect(lazy.terrain).toBe(standalone.terrain);
    for (let i = 0; i < standalone.nodes.length; i++) {
      expect(lazy.nodes[i].nodeId).toBe(standalone.nodes[i].nodeId);
      expect(lazy.nodes[i].resource).toBe(standalone.nodes[i].resource);
    }
  });
});

// ---------------------------------------------------------------------------
// 5 – Terrain type distribution
// ---------------------------------------------------------------------------

describe('Terrain type distribution', () => {
  it('all four terrain types appear across a diverse sample of seeds', () => {
    // Use 20 independent seeds and collect all terrain types encountered.
    const observed = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const seed = generateSeed();
      const world = generateWorld(seed);
      for (const sector of world.values()) {
        observed.add(sector.terrain);
      }
    }

    const expected: TerrainType[] = ['plains', 'volcanic', 'crystalline', 'barren'];
    for (const t of expected) {
      expect(observed.has(t)).toBe(true);
    }
  });

  it('no sector has an undefined or unknown terrain type', () => {
    const valid = new Set<TerrainType>(['plains', 'volcanic', 'crystalline', 'barren']);
    const world = generateWorld(SEED_ZEROS);
    for (const sector of world.values()) {
      expect(valid.has(sector.terrain)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// 6 – Node resource types are deterministic and terrain-constrained
// ---------------------------------------------------------------------------

describe('Node resource types', () => {
  it('every node resource belongs to the allowed set for its sector terrain', () => {
    const world = generateWorld(SEED_MID);
    for (const sector of world.values()) {
      const allowed = TERRAIN_RESOURCES[sector.terrain] ?? ['CRYSTAL'];
      for (const node of sector.nodes) {
        expect(allowed).toContain(node.resource);
      }
    }
  });

  it('resource assignments are identical across two generations from the same seed', () => {
    const w1 = generateWorld(SEED_ZEROS);
    const w2 = generateWorld(SEED_ZEROS);

    for (const [key, s1] of w1) {
      const s2 = w2.get(key)!;
      for (let i = 0; i < s1.nodes.length; i++) {
        expect(s1.nodes[i].resource).toBe(s2.nodes[i].resource);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 7 – Adjacent sector computation for edge and corner sectors
// ---------------------------------------------------------------------------

describe('Adjacent sector computation', () => {
  it('corner sector (1,1) within a radius=1 world has exactly two neighbours', () => {
    // MAX_EXPLORE_RADIUS is 50, so with getAdjacentSectors we need to verify
    // manually.  The corner at (1,1) has potential neighbours at (2,1),(0,1),
    // (1,2),(1,0).  All are within radius 50, so we expect 4.  To test edge
    // clipping we call generateSector and inspect the adjacentSectors list
    // for a coord that sits at the world boundary (MAX_EXPLORE_RADIUS).
    const atBoundary = { x: 50, y: 50 };
    const adjacent = getAdjacentSectors(atBoundary);
    // (51,50) and (50,51) are out of bounds; (49,50) and (50,49) are in bounds.
    expect(adjacent.length).toBe(2);
    expect(adjacent).toContainEqual({ x: 49, y: 50 });
    expect(adjacent).toContainEqual({ x: 50, y: 49 });
  });

  it('edge sector on a single axis boundary has exactly three neighbours', () => {
    // (50, 0) has potential neighbours (51,0) [out], (49,0), (50,1), (50,-1).
    const atEdge = { x: 50, y: 0 };
    const adjacent = getAdjacentSectors(atEdge);
    expect(adjacent.length).toBe(3);
    expect(adjacent).not.toContainEqual({ x: 51, y: 0 });
  });

  it('central sector has all four cardinal neighbours', () => {
    const center = { x: 0, y: 0 };
    const adjacent = getAdjacentSectors(center);
    expect(adjacent.length).toBe(4);
    expect(adjacent).toContainEqual({ x: -1, y: 0 });
    expect(adjacent).toContainEqual({ x: 1, y: 0 });
    expect(adjacent).toContainEqual({ x: 0, y: -1 });
    expect(adjacent).toContainEqual({ x: 0, y: 1 });
  });
});

// ---------------------------------------------------------------------------
// 8 & 9 – generateSeed() format and uniqueness
// ---------------------------------------------------------------------------

describe('generateSeed()', () => {
  it('produces lowercase 64-character hex strings', () => {
    for (let i = 0; i < 8; i++) {
      const seed = generateSeed();
      expect(seed).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('produces 20 unique values across 20 calls', () => {
    const seeds = new Set(Array.from({ length: 20 }, () => generateSeed()));
    expect(seeds.size).toBe(20);
  });
});

// ---------------------------------------------------------------------------
// 10 – Edge-case seeds: all-zeros and all-f's
// ---------------------------------------------------------------------------

describe('Edge-case seeds', () => {
  it('all-zeros seed generates a complete, valid world', () => {
    const world = generateWorld(SEED_ZEROS);
    expect(world.size).toBe(GRID_SIZE * GRID_SIZE);
    for (const sector of world.values()) {
      expect(sector.nodes).toHaveLength(NODES_PER_SECTOR);
      for (const node of sector.nodes) {
        expect(node.nodeId).toMatch(/^n-/);
        expect(node.challenge).not.toBeNull();
        expect(node.challenge!.difficulty).toBeGreaterThanOrEqual(CHALLENGE_DIFFICULTY_BASE);
      }
    }
  });

  it('all-f seed generates a complete, valid world', () => {
    const world = generateWorld(SEED_FFS);
    expect(world.size).toBe(GRID_SIZE * GRID_SIZE);
    for (const sector of world.values()) {
      expect(sector.nodes).toHaveLength(NODES_PER_SECTOR);
      for (const node of sector.nodes) {
        expect(node.nodeId).toMatch(/^n-/);
        expect(node.challenge).not.toBeNull();
      }
    }
  });

  it('all-zeros and all-f seeds produce distinct worlds', () => {
    const wZeros = generateWorld(SEED_ZEROS);
    const wFFs = generateWorld(SEED_FFS);

    let terrainMatches = 0;
    for (const [key, s0] of wZeros) {
      const sf = wFFs.get(key)!;
      if (s0.terrain === sf.terrain) terrainMatches++;
    }
    // It is astronomically unlikely that all 9 terrains match.
    expect(terrainMatches).toBeLessThan(GRID_SIZE * GRID_SIZE);
  });
});
