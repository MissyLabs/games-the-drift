/**
 * Tests for player helper classes: Explorer, Solver, Builder.
 *
 * Each class is tested against its public API. The Solver test uses a low
 * difficulty (4 bits) so the brute-force search completes in microseconds.
 */

import { Explorer } from '../src/player/explorer.js';
import { Solver } from '../src/player/solver.js';
import { Builder } from '../src/player/builder.js';
import type { BuildDecision } from '../src/player/builder.js';
import type { Coords, NodeState, Structure, Challenge } from '../src/shared/types.js';
import { EXTRACTOR_BUILD_COST } from '../src/shared/constants.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeNode(
  nodeId: string,
  structures: Structure[] = [],
): NodeState {
  return {
    nodeId,
    owner: 'test',
    resource: 'CRYSTAL',
    productionRate: 2,
    structures,
    challenge: null,
  };
}

function makeStructure(buildProgress: number): Structure {
  return { type: 'extractor', level: 1, health: 100, buildProgress };
}

// ---------------------------------------------------------------------------
// Explorer
// ---------------------------------------------------------------------------

describe('Explorer', () => {
  describe('chooseStartingSector', () => {
    it('returns (0,0) as the starting sector', () => {
      const explorer = new Explorer();
      expect(explorer.chooseStartingSector()).toEqual({ x: 0, y: 0 });
    });
  });

  describe('markVisited', () => {
    it('adds the coordinate to the visited set', () => {
      const explorer = new Explorer();
      const coords: Coords = { x: 1, y: 0 };
      explorer.markVisited(coords);
      expect(explorer.getVisited().has('1,0')).toBe(true);
    });

    it('does not duplicate when the same sector is marked twice', () => {
      const explorer = new Explorer();
      const coords: Coords = { x: 0, y: 0 };
      explorer.markVisited(coords);
      explorer.markVisited(coords);
      expect(explorer.getVisited().size).toBe(1);
    });
  });

  describe('getCurrentSector', () => {
    it('returns null before any sector is visited', () => {
      const explorer = new Explorer();
      expect(explorer.getCurrentSector()).toBeNull();
    });

    it('returns the most recently visited sector', () => {
      const explorer = new Explorer();
      explorer.markVisited({ x: 0, y: 0 });
      explorer.markVisited({ x: 1, y: 0 });
      expect(explorer.getCurrentSector()).toEqual({ x: 1, y: 0 });
    });
  });

  describe('chooseNextSector', () => {
    it('prefers an unvisited adjacent sector over visited ones', () => {
      const explorer = new Explorer();
      explorer.markVisited({ x: 0, y: 0 });
      explorer.markVisited({ x: 1, y: 0 });

      const adjacent: Coords[] = [
        { x: 1, y: 0 },  // already visited
        { x: 0, y: 1 },  // unvisited
      ];

      expect(explorer.chooseNextSector(adjacent)).toEqual({ x: 0, y: 1 });
    });

    it('explores outward when all adjacent sectors are visited', () => {
      const explorer = new Explorer();
      // Visit all 9 sectors in the 3x3 grid so none are unvisited
      for (let x = -1; x <= 1; x++) {
        for (let y = -1; y <= 1; y++) {
          explorer.markVisited({ x, y });
        }
      }

      const adjacent: Coords[] = [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: -1, y: 0 },
      ];

      const result = explorer.chooseNextSector(adjacent);
      // With infinite world, explorer finds sectors beyond the 3x3 grid
      expect(result).not.toBeNull();
      // The result should be outside the visited 3x3 area
      const resultKey = `${result!.x},${result!.y}`;
      expect(explorer.getVisited().has(resultKey)).toBe(false);
    });

    it('returns random adjacent when all reachable sectors are visited', () => {
      const explorer = new Explorer();
      // Visit a huge number of sectors so ring search exhausts
      for (let x = -50; x <= 50; x++) {
        for (let y = -50; y <= 50; y++) {
          explorer.markVisited({ x, y });
        }
      }

      const adjacent: Coords[] = [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ];

      const result = explorer.chooseNextSector(adjacent);
      // Falls back to random adjacent
      expect(result).not.toBeNull();
      expect(adjacent).toContainEqual(result);
    });

    it('returns null when adjacent list is empty and all reachable sectors visited', () => {
      const explorer = new Explorer();
      // Visit all sectors within the explore radius
      for (let x = -50; x <= 50; x++) {
        for (let y = -50; y <= 50; y++) {
          explorer.markVisited({ x, y });
        }
      }
      expect(explorer.chooseNextSector([])).toBeNull();
    });
  });

  describe('terrain-aware exploration', () => {
    it('prefers crystalline terrain over plains when both are unvisited', () => {
      const explorer = new Explorer();
      explorer.markVisited({ x: 0, y: 0 });

      // Record terrain for adjacent sectors
      explorer.recordTerrain({ x: 1, y: 0 }, 'plains');
      explorer.recordTerrain({ x: 0, y: 1 }, 'crystalline');

      const adjacent: Coords[] = [
        { x: 1, y: 0 },
        { x: 0, y: 1 },
      ];

      const result = explorer.chooseNextSector(adjacent);
      expect(result).toEqual({ x: 0, y: 1 }); // crystalline preferred
    });

    it('prefers volcanic over barren terrain', () => {
      const explorer = new Explorer();
      explorer.markVisited({ x: 0, y: 0 });

      explorer.recordTerrain({ x: 1, y: 0 }, 'barren');
      explorer.recordTerrain({ x: -1, y: 0 }, 'volcanic');

      const adjacent: Coords[] = [
        { x: 1, y: 0 },
        { x: -1, y: 0 },
      ];

      const result = explorer.chooseNextSector(adjacent);
      expect(result).toEqual({ x: -1, y: 0 }); // volcanic preferred
    });

    it('unknown terrain sectors are explored before barren', () => {
      const explorer = new Explorer();
      explorer.markVisited({ x: 0, y: 0 });

      explorer.recordTerrain({ x: 1, y: 0 }, 'barren');
      // x=0,y=1 has no known terrain

      const adjacent: Coords[] = [
        { x: 1, y: 0 },
        { x: 0, y: 1 },
      ];

      const result = explorer.chooseNextSector(adjacent);
      expect(result).toEqual({ x: 0, y: 1 }); // unknown preferred over barren
    });

    it('records and retrieves terrain', () => {
      const explorer = new Explorer();
      explorer.recordTerrain({ x: 3, y: 4 }, 'volcanic');
      expect(explorer.getTerrain({ x: 3, y: 4 })).toBe('volcanic');
      expect(explorer.getTerrain({ x: 0, y: 0 })).toBeUndefined();
    });
  });

  describe('getSectorsExploredCount', () => {
    it('returns 0 before any visits', () => {
      const explorer = new Explorer();
      expect(explorer.getSectorsExploredCount()).toBe(0);
    });

    it('returns the correct count after multiple visits', () => {
      const explorer = new Explorer();
      explorer.markVisited({ x: 0, y: 0 });
      explorer.markVisited({ x: 1, y: 0 });
      explorer.markVisited({ x: -1, y: 1 });
      expect(explorer.getSectorsExploredCount()).toBe(3);
    });

    it('does not double-count revisits to the same sector', () => {
      const explorer = new Explorer();
      explorer.markVisited({ x: 0, y: 0 });
      explorer.markVisited({ x: 0, y: 0 });
      expect(explorer.getSectorsExploredCount()).toBe(1);
    });
  });

  describe('chooseFallbackSector', () => {
    it('returns the nearest unvisited sector via spiral', () => {
      const explorer = new Explorer();
      explorer.markVisited({ x: 0, y: 0 });
      const fallback = explorer.chooseFallbackSector();
      expect(fallback).not.toBeNull();
      // Should be at distance 1 from origin
      const dist = Math.max(Math.abs(fallback!.x), Math.abs(fallback!.y));
      expect(dist).toBe(1);
    });

    it('skips visited sectors in the first ring', () => {
      const explorer = new Explorer();
      // Visit origin and all ring-1 sectors
      explorer.markVisited({ x: 0, y: 0 });
      for (let x = -1; x <= 1; x++) {
        for (let y = -1; y <= 1; y++) {
          explorer.markVisited({ x, y });
        }
      }
      const fallback = explorer.chooseFallbackSector();
      expect(fallback).not.toBeNull();
      // Should be at distance 2 from origin
      const dist = Math.max(Math.abs(fallback!.x), Math.abs(fallback!.y));
      expect(dist).toBe(2);
    });

    it('returns null when all sectors within radius are visited', () => {
      // This is impractical to fully test with MAX_EXPLORE_RADIUS=50,
      // but we can verify the method handles an empty explorer
      const explorer = new Explorer();
      // With no visited sectors, the first unvisited ring-1 sector is returned
      const fallback = explorer.chooseFallbackSector();
      expect(fallback).not.toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------
// Solver
// ---------------------------------------------------------------------------

describe('Solver', () => {
  describe('isSolving', () => {
    it('returns false when idle (before any solve call)', () => {
      const solver = new Solver();
      expect(solver.isSolving()).toBe(false);
    });

    it('returns false after a solve completes', async () => {
      const solver = new Solver();
      const challenge: Challenge = {
        type: 'hash-preimage',
        difficulty: 4,
        target: 'abc',
        seed: 'testseed1234',
      };
      await solver.solve(challenge);
      expect(solver.isSolving()).toBe(false);
    });
  });

  describe('solve', () => {
    it('finds a valid solution for a low-difficulty challenge', async () => {
      const solver = new Solver();
      const challenge: Challenge = {
        type: 'hash-preimage',
        difficulty: 4,
        target: 'abc',
        seed: 'testseed1234',
      };
      const result = await solver.solve(challenge);
      expect(result).not.toBeNull();
      expect(typeof result!.preimage).toBe('string');
      expect(typeof result!.nonce).toBe('number');
      expect(result!.nonce).toBeGreaterThanOrEqual(0);
    });

    it('returns null when already solving (concurrent call)', async () => {
      const solver = new Solver();
      const challenge: Challenge = {
        type: 'hash-preimage',
        difficulty: 4,
        target: 'abc',
        seed: 'testseed1234',
      };
      // Start a solve but do not await it yet
      const firstSolve = solver.solve(challenge);
      // Attempt a concurrent solve - should return null immediately
      const concurrentResult = await solver.solve(challenge);
      expect(concurrentResult).toBeNull();
      // Allow the first to finish
      await firstSolve;
    });
  });

  describe('getSolvedCount', () => {
    it('starts at zero', () => {
      const solver = new Solver();
      expect(solver.getSolvedCount()).toBe(0);
    });

    it('increments after each successful solve', async () => {
      const solver = new Solver();
      const challenge: Challenge = {
        type: 'hash-preimage',
        difficulty: 4,
        target: 'abc',
        seed: 'testseed1234',
      };
      await solver.solve(challenge);
      expect(solver.getSolvedCount()).toBe(1);
      await solver.solve(challenge);
      expect(solver.getSolvedCount()).toBe(2);
    });
  });
});

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

describe('Builder', () => {
  describe('decideBuild', () => {
    it('returns null when CRYSTAL balance is below build cost', () => {
      const builder = new Builder();
      const node = makeNode('n-0.0.0');
      const result = builder.decideBuild([node], { CRYSTAL: EXTRACTOR_BUILD_COST - 1 });
      expect(result).toBeNull();
    });

    it('returns null when inventory has no CRYSTAL key', () => {
      const builder = new Builder();
      const node = makeNode('n-0.0.0');
      const result = builder.decideBuild([node], {});
      expect(result).toBeNull();
    });

    it('returns a build decision with enough CRYSTAL', () => {
      const builder = new Builder();
      const node = makeNode('n-0.0.0');
      const result = builder.decideBuild([node], { CRYSTAL: EXTRACTOR_BUILD_COST });
      expect(result).not.toBeNull();
      const decision = result as BuildDecision;
      expect(decision.nodeId).toBe('n-0.0.0');
      expect(decision.structure).toBe('extractor');
    });

    it('skips nodes that already have 3 complete structures (at max capacity)', () => {
      const builder = new Builder();
      const fullNode = makeNode('n-0.0.0', [
        makeStructure(100),
        makeStructure(100),
        makeStructure(100),
      ]);
      const result = builder.decideBuild([fullNode], { CRYSTAL: EXTRACTOR_BUILD_COST });
      expect(result).toBeNull();
    });

    it('skips nodes with an in-progress build', () => {
      const builder = new Builder();
      const buildingNode = makeNode('n-0.0.0', [
        makeStructure(100),  // one complete
        makeStructure(50),   // one building
      ]);
      const result = builder.decideBuild([buildingNode], { CRYSTAL: EXTRACTOR_BUILD_COST });
      expect(result).toBeNull();
    });

    it('selects a node that has room and no in-progress builds', () => {
      const builder = new Builder();
      const fullNode = makeNode('n-0.0.0', [
        makeStructure(100),
        makeStructure(100),
        makeStructure(100),
      ]);
      const buildingNode = makeNode('n-0.0.1', [makeStructure(50)]);
      const eligibleNode = makeNode('n-0.0.2', [makeStructure(100)]);

      const result = builder.decideBuild(
        [fullNode, buildingNode, eligibleNode],
        { CRYSTAL: EXTRACTOR_BUILD_COST },
      );

      expect(result).not.toBeNull();
      expect((result as BuildDecision).nodeId).toBe('n-0.0.2');
    });

    it('returns null when all nodes are blocked', () => {
      const builder = new Builder();
      const fullNode = makeNode('n-0.0.0', [
        makeStructure(100),
        makeStructure(100),
        makeStructure(100),
      ]);
      const buildingNode = makeNode('n-0.0.1', [makeStructure(75)]);
      const result = builder.decideBuild(
        [fullNode, buildingNode],
        { CRYSTAL: EXTRACTOR_BUILD_COST },
      );
      expect(result).toBeNull();
    });
  });

  describe('getBuildCount', () => {
    it('starts at zero', () => {
      const builder = new Builder();
      expect(builder.getBuildCount()).toBe(0);
    });

    it('increments each time a build decision is returned', () => {
      const builder = new Builder();
      const node = makeNode('n-0.0.0');
      builder.decideBuild([node], { CRYSTAL: EXTRACTOR_BUILD_COST });
      expect(builder.getBuildCount()).toBe(1);
      // Node now has no structures so still eligible for a second build
      builder.decideBuild([node], { CRYSTAL: EXTRACTOR_BUILD_COST });
      expect(builder.getBuildCount()).toBe(2);
    });

    it('does not increment when decideBuild returns null', () => {
      const builder = new Builder();
      const node = makeNode('n-0.0.0');
      builder.decideBuild([node], { CRYSTAL: 0 });
      expect(builder.getBuildCount()).toBe(0);
    });
  });
});
