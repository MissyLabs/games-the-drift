/**
 * Edge case tests for Explorer and player exploration scenarios (session 18).
 *
 * Covers:
 * - All sectors visited (exhaustion)
 * - MAX_EXPLORE_RADIUS boundary
 * - Fallback sector when all ring sectors visited
 * - Large spiral navigation
 * - Terrain-aware sorting with all same terrain
 * - Starting sector determinism
 */

import { describe, it, expect } from 'vitest';
import { Explorer } from '../src/player/explorer.js';
import { MAX_EXPLORE_RADIUS } from '../src/shared/constants.js';
import type { Coords } from '../src/shared/types.js';

describe('Explorer - exhaustion scenarios', () => {
  it('returns null from chooseFallbackSector when entire world is visited', () => {
    const explorer = new Explorer();
    const maxR = MAX_EXPLORE_RADIUS > 0 ? MAX_EXPLORE_RADIUS : 50;

    // Visit all sectors in the explore radius
    for (let r = 0; r <= maxR; r++) {
      for (let x = -r; x <= r; x++) {
        for (let y = -r; y <= r; y++) {
          if (Math.abs(x) === r || Math.abs(y) === r || r === 0) {
            explorer.markVisited({ x, y });
          }
        }
      }
    }

    const fallback = explorer.chooseFallbackSector();
    expect(fallback).toBeNull();
  });

  it('chooseNextSector cycles through adjacent when all visited', () => {
    const explorer = new Explorer();
    const maxR = MAX_EXPLORE_RADIUS > 0 ? MAX_EXPLORE_RADIUS : 50;

    // Visit all sectors
    for (let r = 0; r <= maxR; r++) {
      for (let x = -r; x <= r; x++) {
        for (let y = -r; y <= r; y++) {
          if (Math.abs(x) === r || Math.abs(y) === r || r === 0) {
            explorer.markVisited({ x, y });
          }
        }
      }
    }

    const adjacent: Coords[] = [{ x: 0, y: 1 }, { x: 1, y: 0 }, { x: 0, y: -1 }];
    const result = explorer.chooseNextSector(adjacent);
    // Should return one of the adjacent sectors (cycling based on visited count)
    expect(result).not.toBeNull();
    expect(adjacent).toContainEqual(result);
  });

  it('chooseNextSector returns null when all visited and no adjacent', () => {
    const explorer = new Explorer();
    const maxR = MAX_EXPLORE_RADIUS > 0 ? MAX_EXPLORE_RADIUS : 50;

    for (let r = 0; r <= maxR; r++) {
      for (let x = -r; x <= r; x++) {
        for (let y = -r; y <= r; y++) {
          if (Math.abs(x) === r || Math.abs(y) === r || r === 0) {
            explorer.markVisited({ x, y });
          }
        }
      }
    }

    const result = explorer.chooseNextSector([]);
    expect(result).toBeNull();
  });
});

describe('Explorer - terrain-aware navigation edge cases', () => {
  it('handles all sectors having unknown terrain', () => {
    const explorer = new Explorer();
    explorer.markVisited({ x: 0, y: 0 });

    const adjacent: Coords[] = [
      { x: 1, y: 0 },
      { x: -1, y: 0 },
      { x: 0, y: 1 },
    ];

    // No terrain recorded, all get score 1.5 (unknown middle)
    const result = explorer.chooseNextSector(adjacent);
    expect(result).not.toBeNull();
    // Should pick one (first in stable sort order)
    expect(adjacent).toContainEqual(result);
  });

  it('prefers crystalline over volcanic when both unvisited', () => {
    const explorer = new Explorer();
    explorer.markVisited({ x: 0, y: 0 });
    explorer.recordTerrain({ x: 1, y: 0 }, 'volcanic');
    explorer.recordTerrain({ x: -1, y: 0 }, 'crystalline');

    const adjacent: Coords[] = [
      { x: 1, y: 0 },
      { x: -1, y: 0 },
    ];

    const result = explorer.chooseNextSector(adjacent);
    expect(result).toEqual({ x: -1, y: 0 }); // crystalline has higher score
  });

  it('prefers unknown terrain over barren', () => {
    const explorer = new Explorer();
    explorer.markVisited({ x: 0, y: 0 });
    explorer.recordTerrain({ x: 1, y: 0 }, 'barren');
    // { x: -1, y: 0 } has no terrain recorded → score 1.5 > barren 1

    const adjacent: Coords[] = [
      { x: 1, y: 0 },
      { x: -1, y: 0 },
    ];

    const result = explorer.chooseNextSector(adjacent);
    expect(result).toEqual({ x: -1, y: 0 }); // unknown (1.5) > barren (1)
  });
});

describe('Explorer - spiral ring generation', () => {
  it('ring at r=1 generates 8 coordinates', () => {
    const explorer = new Explorer();
    explorer.markVisited({ x: 0, y: 0 });

    // We can test indirectly: visit origin, then ask for next sector
    // Ring at r=1 should have the 8 surrounding cells
    const result = explorer.chooseNextSector([]);
    // Should pick from ring 1 since origin is visited and no adjacent provided
    expect(result).not.toBeNull();
    expect(Math.abs(result!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(result!.y)).toBeLessThanOrEqual(1);
  });

  it('ring at r=2 generates 16 coordinates', () => {
    const explorer = new Explorer();
    // Visit all of ring 0 and ring 1
    for (let x = -1; x <= 1; x++) {
      for (let y = -1; y <= 1; y++) {
        explorer.markVisited({ x, y });
      }
    }

    const result = explorer.chooseNextSector([]);
    expect(result).not.toBeNull();
    // Should pick from ring 2
    const maxCoord = Math.max(Math.abs(result!.x), Math.abs(result!.y));
    expect(maxCoord).toBe(2);
  });
});

describe('Explorer - starting sector distribution', () => {
  it('different pubkeys produce different starting sectors', () => {
    const explorer = new Explorer();
    const sectors = new Set<string>();

    // Generate starting sectors for many different pubkeys
    // Use pubkeys where the first 4 hex chars vary widely
    for (let i = 0; i < 100; i++) {
      const prefix = (i * 659).toString(16).padStart(4, '0'); // varies across 0000-FFFF range
      const pubkey = prefix.padEnd(64, 'a');
      const sector = explorer.chooseStartingSector(pubkey);
      sectors.add(`${sector.x},${sector.y}`);
    }

    // Should produce at least 5 distinct starting sectors across 100 pubkeys
    // (3x3 grid = 9 possible sectors)
    expect(sectors.size).toBeGreaterThanOrEqual(5);
  });

  it('starting sectors are within [-1, 1] range', () => {
    const explorer = new Explorer();

    for (let i = 0; i < 50; i++) {
      const pubkey = (i * 7919).toString(16).padStart(64, '0'); // different pattern
      const sector = explorer.chooseStartingSector(pubkey);
      expect(sector.x).toBeGreaterThanOrEqual(-1);
      expect(sector.x).toBeLessThanOrEqual(1);
      expect(sector.y).toBeGreaterThanOrEqual(-1);
      expect(sector.y).toBeLessThanOrEqual(1);
    }
  });

  it('returns origin for empty pubkey', () => {
    const explorer = new Explorer();
    expect(explorer.chooseStartingSector('')).toEqual({ x: 0, y: 0 });
  });

  it('returns origin for short pubkey', () => {
    const explorer = new Explorer();
    expect(explorer.chooseStartingSector('abc')).toEqual({ x: 0, y: 0 });
  });

  it('returns origin when no pubkey provided', () => {
    const explorer = new Explorer();
    expect(explorer.chooseStartingSector()).toEqual({ x: 0, y: 0 });
  });
});

describe('Explorer - visited state management', () => {
  it('getSectorsExploredCount reflects visited count', () => {
    const explorer = new Explorer();
    expect(explorer.getSectorsExploredCount()).toBe(0);

    explorer.markVisited({ x: 0, y: 0 });
    expect(explorer.getSectorsExploredCount()).toBe(1);

    explorer.markVisited({ x: 1, y: 0 });
    expect(explorer.getSectorsExploredCount()).toBe(2);
  });

  it('visiting the same sector twice does not increase count', () => {
    const explorer = new Explorer();
    explorer.markVisited({ x: 0, y: 0 });
    explorer.markVisited({ x: 0, y: 0 });
    expect(explorer.getSectorsExploredCount()).toBe(1);
  });

  it('getCurrentSector updates on markVisited', () => {
    const explorer = new Explorer();
    expect(explorer.getCurrentSector()).toBeNull();

    explorer.markVisited({ x: 5, y: -3 });
    expect(explorer.getCurrentSector()).toEqual({ x: 5, y: -3 });
  });
});
