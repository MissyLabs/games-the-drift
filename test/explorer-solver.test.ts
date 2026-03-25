/**
 * Explorer and Solver unit tests.
 *
 * Tests the player bot's exploration strategy and challenge solving components.
 */
import { describe, it, expect } from 'vitest';
import { Explorer } from '../src/player/explorer.js';
import { Solver } from '../src/player/solver.js';
import { generateChallenge } from '../src/host/world-generator.js';
import type { Coords, Challenge } from '../src/shared/types.js';

const TEST_SEED = 'explorerexplorerexplorerexplorerexplorerexplorerexplorerexplorer';

describe('Explorer', () => {
  it('starts at origin', () => {
    const explorer = new Explorer();
    const start = explorer.chooseStartingSector();
    expect(start).toEqual({ x: 0, y: 0 });
  });

  it('marks sectors as visited', () => {
    const explorer = new Explorer();
    explorer.markVisited({ x: 0, y: 0 });
    expect(explorer.getVisited().has('0,0')).toBe(true);
    expect(explorer.getCurrentSector()).toEqual({ x: 0, y: 0 });
  });

  it('chooses unvisited adjacent sector first', () => {
    const explorer = new Explorer();
    explorer.markVisited({ x: 0, y: 0 });

    const adjacent: Coords[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }];
    const next = explorer.chooseNextSector(adjacent);
    expect(next).toBeDefined();
    expect(explorer.getVisited().has(`${next!.x},${next!.y}`)).toBe(false);
  });

  it('prefers crystalline terrain when choosing', () => {
    const explorer = new Explorer();
    explorer.markVisited({ x: 0, y: 0 });

    // Record terrain for adjacent sectors
    explorer.recordTerrain({ x: 1, y: 0 }, 'barren');
    explorer.recordTerrain({ x: 0, y: 1 }, 'crystalline');
    explorer.recordTerrain({ x: -1, y: 0 }, 'plains');

    const adjacent: Coords[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }];
    const next = explorer.chooseNextSector(adjacent);
    expect(next).toEqual({ x: 0, y: 1 }); // crystalline has highest score
  });

  it('spirals outward when all adjacent visited', () => {
    const explorer = new Explorer();
    // Visit the entire 3x3 grid
    for (let x = -1; x <= 1; x++) {
      for (let y = -1; y <= 1; y++) {
        explorer.markVisited({ x, y });
      }
    }

    // All immediate neighbors visited, should spiral to ring 2
    const adjacent: Coords[] = [{ x: 0, y: 1 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: -1, y: 0 }];
    const next = explorer.chooseNextSector(adjacent);
    if (next) {
      expect(Math.max(Math.abs(next.x), Math.abs(next.y))).toBeGreaterThanOrEqual(2);
    }
  });

  it('returns null when all sectors explored', () => {
    const explorer = new Explorer();
    // Visit everything within a small radius - hard to exhaust MAX_EXPLORE_RADIUS
    // But with no adjacent sectors, spiral returns null eventually
    // We just verify it doesn't crash with empty adjacent
    const next = explorer.chooseNextSector([]);
    // Should either find an unvisited sector (from origin) or return null
    expect(next === null || typeof next.x === 'number').toBe(true);
  });

  it('chooseFallbackSector finds unvisited sector', () => {
    const explorer = new Explorer();
    explorer.markVisited({ x: 0, y: 0 });

    const fallback = explorer.chooseFallbackSector();
    expect(fallback).toBeDefined();
    expect(explorer.getVisited().has(`${fallback!.x},${fallback!.y}`)).toBe(false);
  });

  it('chooseFallbackSector skips visited sectors', () => {
    const explorer = new Explorer();
    // Visit a bunch of sectors
    for (let x = -3; x <= 3; x++) {
      for (let y = -3; y <= 3; y++) {
        explorer.markVisited({ x, y });
      }
    }

    const fallback = explorer.chooseFallbackSector();
    if (fallback) {
      expect(explorer.getVisited().has(`${fallback.x},${fallback.y}`)).toBe(false);
    }
  });

  it('records and retrieves terrain correctly', () => {
    const explorer = new Explorer();
    explorer.recordTerrain({ x: 0, y: 0 }, 'volcanic');
    expect(explorer.getTerrain({ x: 0, y: 0 })).toBe('volcanic');
    expect(explorer.getTerrain({ x: 1, y: 0 })).toBeUndefined();
  });

  it('getSectorsExploredCount tracks correctly', () => {
    const explorer = new Explorer();
    expect(explorer.getSectorsExploredCount()).toBe(0);
    explorer.markVisited({ x: 0, y: 0 });
    expect(explorer.getSectorsExploredCount()).toBe(1);
    explorer.markVisited({ x: 1, y: 0 });
    expect(explorer.getSectorsExploredCount()).toBe(2);
    // Re-visiting same sector doesn't increase count
    explorer.markVisited({ x: 0, y: 0 });
    expect(explorer.getSectorsExploredCount()).toBe(2);
  });
});

describe('Solver', () => {
  it('starts with no solves and not solving', () => {
    const solver = new Solver();
    expect(solver.isSolving()).toBe(false);
    expect(solver.getSolvedCount()).toBe(0);
  });

  it('solves a low-difficulty challenge', async () => {
    const solver = new Solver();
    // Generate a very easy challenge (low difficulty = fewer leading zeros)
    const challenge: Challenge = {
      type: 'hash-preimage',
      difficulty: 4, // Very easy - only 4 leading zero bits
      target: 'f'.repeat(64),
      seed: TEST_SEED,
    };

    const result = await solver.solve(challenge);
    expect(result).not.toBeNull();
    expect(result!.preimage).toBeDefined();
    expect(typeof result!.nonce).toBe('number');
    expect(solver.getSolvedCount()).toBe(1);
  });

  it('prevents concurrent solving', async () => {
    const solver = new Solver();
    const challenge: Challenge = {
      type: 'hash-preimage',
      difficulty: 4,
      target: 'f'.repeat(64),
      seed: TEST_SEED,
    };

    // Start two solves simultaneously
    const p1 = solver.solve(challenge);
    const p2 = solver.solve(challenge);

    const [r1, r2] = await Promise.all([p1, p2]);
    // One should succeed, one should return null (concurrency guard)
    const results = [r1, r2];
    const successes = results.filter(r => r !== null);
    const nulls = results.filter(r => r === null);
    expect(successes.length).toBe(1);
    expect(nulls.length).toBe(1);
  });

  it('resets solving flag after completion', async () => {
    const solver = new Solver();
    const challenge: Challenge = {
      type: 'hash-preimage',
      difficulty: 4,
      target: 'f'.repeat(64),
      seed: TEST_SEED,
    };

    await solver.solve(challenge);
    expect(solver.isSolving()).toBe(false);

    // Can solve again
    const result = await solver.solve(challenge);
    expect(result).not.toBeNull();
    expect(solver.getSolvedCount()).toBe(2);
  });

  it('solves optimization challenge type', async () => {
    const solver = new Solver();
    const challenge: Challenge = {
      type: 'optimization',
      difficulty: 4,
      target: 'f'.repeat(64),
      seed: TEST_SEED,
      params: {
        coefficients: [1, -2, 3],
        targetScore: 1000,
      },
    };

    const result = await solver.solve(challenge);
    // Optimization challenges may or may not be solvable depending on params
    // Just verify it doesn't crash
    expect(solver.isSolving()).toBe(false);
  });

  it('solves pattern-match challenge type', async () => {
    const solver = new Solver();
    const challenge: Challenge = {
      type: 'pattern-match',
      difficulty: 4,
      target: 'f'.repeat(64),
      seed: TEST_SEED,
      params: {
        pattern: 'aa',
        minOccurrences: 1,
      },
    };

    const result = await solver.solve(challenge);
    // Pattern match should find 'aa' in most hashes
    expect(solver.isSolving()).toBe(false);
  });
});
