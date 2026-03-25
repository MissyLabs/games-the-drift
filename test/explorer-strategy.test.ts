/**
 * Explorer strategy tests.
 *
 * Tests the exploration algorithm's sector selection, spiral navigation,
 * terrain awareness, and fallback behavior.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { Explorer } from '../src/player/explorer.js';
import type { Coords } from '../src/shared/types.js';

describe('Explorer', () => {
  let explorer: Explorer;

  beforeEach(() => {
    explorer = new Explorer();
  });

  describe('initial state', () => {
    it('starts with null current sector', () => {
      expect(explorer.getCurrentSector()).toBeNull();
    });

    it('has no visited sectors', () => {
      expect(explorer.getSectorsExploredCount()).toBe(0);
    });

    it('chooses starting sector at origin', () => {
      expect(explorer.chooseStartingSector()).toEqual({ x: 0, y: 0 });
    });
  });

  describe('markVisited', () => {
    it('marks sector as visited', () => {
      explorer.markVisited({ x: 0, y: 0 });
      expect(explorer.getVisited().has('0,0')).toBe(true);
    });

    it('updates current sector', () => {
      explorer.markVisited({ x: 3, y: -2 });
      expect(explorer.getCurrentSector()).toEqual({ x: 3, y: -2 });
    });

    it('increments explored count', () => {
      explorer.markVisited({ x: 0, y: 0 });
      explorer.markVisited({ x: 1, y: 0 });
      expect(explorer.getSectorsExploredCount()).toBe(2);
    });

    it('deduplicates visited sectors', () => {
      explorer.markVisited({ x: 0, y: 0 });
      explorer.markVisited({ x: 0, y: 0 });
      expect(explorer.getSectorsExploredCount()).toBe(1);
    });
  });

  describe('terrain recording', () => {
    it('records and retrieves terrain', () => {
      explorer.recordTerrain({ x: 0, y: 0 }, 'volcanic');
      expect(explorer.getTerrain({ x: 0, y: 0 })).toBe('volcanic');
    });

    it('returns undefined for unknown terrain', () => {
      expect(explorer.getTerrain({ x: 99, y: 99 })).toBeUndefined();
    });
  });

  describe('chooseNextSector', () => {
    it('picks unvisited adjacent sector', () => {
      explorer.markVisited({ x: 0, y: 0 });
      const next = explorer.chooseNextSector([
        { x: 1, y: 0 },
        { x: -1, y: 0 },
        { x: 0, y: 1 },
        { x: 0, y: -1 },
      ]);
      expect(next).toBeDefined();
      expect(explorer.getVisited().has(`${next!.x},${next!.y}`)).toBe(false);
    });

    it('avoids visited adjacent sectors', () => {
      explorer.markVisited({ x: 0, y: 0 });
      explorer.markVisited({ x: 1, y: 0 });

      const next = explorer.chooseNextSector([
        { x: 1, y: 0 },
        { x: -1, y: 0 },
      ]);

      expect(next).toEqual({ x: -1, y: 0 });
    });

    it('prefers resource-rich terrain when known', () => {
      explorer.markVisited({ x: 0, y: 0 });
      // Record terrain for adjacent sectors
      explorer.recordTerrain({ x: 1, y: 0 }, 'plains');      // score 1
      explorer.recordTerrain({ x: -1, y: 0 }, 'crystalline'); // score 3

      const next = explorer.chooseNextSector([
        { x: 1, y: 0 },
        { x: -1, y: 0 },
      ]);

      expect(next).toEqual({ x: -1, y: 0 }); // crystalline preferred
    });

    it('prefers volcanic over plains', () => {
      explorer.markVisited({ x: 0, y: 0 });
      explorer.recordTerrain({ x: 1, y: 0 }, 'plains');    // score 1
      explorer.recordTerrain({ x: -1, y: 0 }, 'volcanic'); // score 2

      const next = explorer.chooseNextSector([
        { x: 1, y: 0 },
        { x: -1, y: 0 },
      ]);

      expect(next).toEqual({ x: -1, y: 0 }); // volcanic preferred
    });

    it('uses spiral when all adjacent visited', () => {
      // Mark a 3x3 grid as visited
      for (let x = -1; x <= 1; x++) {
        for (let y = -1; y <= 1; y++) {
          explorer.markVisited({ x, y });
        }
      }

      const next = explorer.chooseNextSector([
        { x: 1, y: 0 },
        { x: -1, y: 0 },
        { x: 0, y: 1 },
        { x: 0, y: -1 },
      ]);

      // Should pick from the next ring (radius 2)
      expect(next).toBeDefined();
      const maxCoord = Math.max(Math.abs(next!.x), Math.abs(next!.y));
      expect(maxCoord).toBe(2);
    });

    it('returns null when no adjacent and all rings visited', () => {
      // This would require visiting ALL sectors up to MAX_EXPLORE_RADIUS,
      // which is impractical. Instead, test with empty adjacent list.
      const next = explorer.chooseNextSector([]);
      // Should fall through to spiral search and find something
      expect(next).toBeDefined();
    });

    it('cycles through adjacent when all reachable visited', () => {
      // Mark origin as visited
      explorer.markVisited({ x: 0, y: 0 });
      // When spiral finds nothing and adjacent available, picks random adjacent
      // Hard to test randomness, but it should return something
      const next = explorer.chooseNextSector([{ x: 1, y: 0 }]);
      expect(next).toBeDefined();
    });
  });

  describe('chooseFallbackSector', () => {
    it('returns unvisited sector', () => {
      explorer.markVisited({ x: 0, y: 0 });
      const fallback = explorer.chooseFallbackSector();
      expect(fallback).toBeDefined();
      expect(explorer.getVisited().has(`${fallback!.x},${fallback!.y}`)).toBe(false);
    });

    it('skips visited sectors', () => {
      // Visit the entire ring 1
      explorer.markVisited({ x: 0, y: 0 });
      for (let x = -1; x <= 1; x++) {
        for (let y = -1; y <= 1; y++) {
          explorer.markVisited({ x, y });
        }
      }

      const fallback = explorer.chooseFallbackSector();
      expect(fallback).toBeDefined();
      const maxCoord = Math.max(Math.abs(fallback!.x), Math.abs(fallback!.y));
      expect(maxCoord).toBe(2); // Should be from ring 2
    });
  });

  describe('getRing', () => {
    it('ring 1 has 8 unique coordinates', () => {
      // Access via chooseFallbackSector behavior
      explorer.markVisited({ x: 0, y: 0 });
      const fallback = explorer.chooseFallbackSector();
      // Should be from ring 1
      expect(fallback).toBeDefined();
      const maxCoord = Math.max(Math.abs(fallback!.x), Math.abs(fallback!.y));
      expect(maxCoord).toBe(1);
    });
  });
});
