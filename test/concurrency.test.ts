/**
 * Tests for concurrency safety: DM serialisation queue, tick overlap guard,
 * and configurable explore radius.
 */

import { describe, it, expect } from 'vitest';
import { isInBounds } from '../src/host/world-generator.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import { MAX_EXPLORE_RADIUS } from '../src/shared/constants.js';

const SEED = 'b'.repeat(64);

// ---------------------------------------------------------------------------
// isInBounds with custom radius
// ---------------------------------------------------------------------------

describe('isInBounds with custom radius', () => {
  it('uses default MAX_EXPLORE_RADIUS when no radius specified', () => {
    expect(isInBounds({ x: MAX_EXPLORE_RADIUS, y: 0 })).toBe(true);
    expect(isInBounds({ x: MAX_EXPLORE_RADIUS + 1, y: 0 })).toBe(false);
  });

  it('respects a custom radius when provided', () => {
    expect(isInBounds({ x: 10, y: 0 }, 10)).toBe(true);
    expect(isInBounds({ x: 11, y: 0 }, 10)).toBe(false);
    expect(isInBounds({ x: -10, y: -10 }, 10)).toBe(true);
    expect(isInBounds({ x: -11, y: 0 }, 10)).toBe(false);
  });

  it('treats radius 0 as infinite (no bounds)', () => {
    expect(isInBounds({ x: 9999, y: -9999 }, 0)).toBe(true);
    expect(isInBounds({ x: 0, y: 0 }, 0)).toBe(true);
  });

  it('handles very small radius', () => {
    expect(isInBounds({ x: 1, y: 0 }, 1)).toBe(true);
    expect(isInBounds({ x: 2, y: 0 }, 1)).toBe(false);
    expect(isInBounds({ x: 0, y: 0 }, 1)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// SectorManager with configurable radius
// ---------------------------------------------------------------------------

describe('SectorManager with configurable radius', () => {
  it('generates sectors within custom radius', () => {
    const sectors = generateWorld(SEED);
    const manager = new SectorManager(sectors, SEED, 5);

    const sector = manager.getSector({ x: 5, y: 0 });
    expect(sector).toBeDefined();
  });

  it('rejects sectors beyond custom radius', () => {
    const sectors = generateWorld(SEED);
    const manager = new SectorManager(sectors, SEED, 5);

    const sector = manager.getSector({ x: 6, y: 0 });
    expect(sector).toBeUndefined();
  });

  it('uses default radius when 0 is passed', () => {
    const sectors = generateWorld(SEED);
    const manager = new SectorManager(sectors, SEED, 0);

    // With radius 0 (default), uses MAX_EXPLORE_RADIUS from constants
    const sector = manager.getSector({ x: MAX_EXPLORE_RADIUS, y: 0 });
    expect(sector).toBeDefined();

    const oob = manager.getSector({ x: MAX_EXPLORE_RADIUS + 1, y: 0 });
    expect(oob).toBeUndefined();
  });

  it('allows unlimited exploration when radius is negative (treated as 0 by isInBounds)', () => {
    const sectors = generateWorld(SEED);
    // Negative radius treated like <=0 = no bounds
    const manager = new SectorManager(sectors, SEED, -1);

    // No bounds - very far sector should still be generated
    // Actually, -1 is passed as radius; isInBounds: if (r <= 0) return true
    // But SectorManager passes: exploreRadius || undefined => -1 || undefined => undefined
    // So it falls back to default. Let me test the actual behavior.
    // -1 is truthy so it passes -1 to isInBounds, which checks r <= 0 => true
    const farSector = manager.getSector({ x: 999, y: 999 });
    expect(farSector).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// DM queue serialisation (unit test of the pattern)
// ---------------------------------------------------------------------------

describe('DM queue serialisation pattern', () => {
  it('serialises concurrent operations to prevent race conditions', async () => {
    const results: number[] = [];
    let queue: Promise<void> = Promise.resolve();

    const process = (id: number, delayMs: number): Promise<void> =>
      new Promise((resolve) => {
        setTimeout(() => {
          results.push(id);
          resolve();
        }, delayMs);
      });

    // Enqueue 3 operations with different delays
    // Without serialisation, order would be 3, 2, 1
    // With serialisation, order is 1, 2, 3
    queue = queue.then(() => process(1, 30));
    queue = queue.then(() => process(2, 20));
    queue = queue.then(() => process(3, 10));

    await queue;
    expect(results).toEqual([1, 2, 3]);
  });

  it('continues processing after an error in the queue', async () => {
    const results: string[] = [];
    let queue: Promise<void> = Promise.resolve();

    const succeed = (id: string): Promise<void> => {
      results.push(id);
      return Promise.resolve();
    };

    const fail = (): Promise<void> => Promise.reject(new Error('test'));

    // Same pattern as DriftHost: .then(handler, handler) so errors don't break the chain
    queue = queue.then(() => succeed('a'), () => succeed('a'));
    queue = queue.then(() => fail(), () => fail()).then(() => {}, () => {});
    queue = queue.then(() => succeed('c'), () => succeed('c'));

    await queue;
    expect(results).toContain('a');
    expect(results).toContain('c');
  });
});

// ---------------------------------------------------------------------------
// Tick overlap guard pattern
// ---------------------------------------------------------------------------

describe('tick overlap guard pattern', () => {
  it('skips overlapping tick execution', async () => {
    let processing = false;
    let tickCount = 0;
    let skippedCount = 0;

    const processTick = async (): Promise<void> => {
      if (processing) {
        skippedCount++;
        return;
      }
      processing = true;
      try {
        tickCount++;
        await new Promise((resolve) => setTimeout(resolve, 50));
      } finally {
        processing = false;
      }
    };

    // Fire 3 ticks simultaneously
    await Promise.all([processTick(), processTick(), processTick()]);

    expect(tickCount).toBe(1);
    expect(skippedCount).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// SectorManager.claimNode atomicity
// ---------------------------------------------------------------------------

describe('SectorManager.claimNode atomicity', () => {
  it('only allows one claim per node', () => {
    const sectors = generateWorld(SEED);
    const manager = new SectorManager(sectors, SEED);

    // Find an unclaimed node
    const sector = manager.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    expect(node.owner).toBeNull();

    // Both claims execute synchronously - second should fail
    const claim1 = manager.claimNode(node.nodeId, 'player-a');
    const claim2 = manager.claimNode(node.nodeId, 'player-b');

    expect(claim1).toBe(true);
    expect(claim2).toBe(false);
    expect(node.owner).toBe('player-a');
  });
});
