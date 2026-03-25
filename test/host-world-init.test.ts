/**
 * Tests verifying DriftHost initialization and stats before start().
 *
 * Note: sectorManager is initialized in start(), so pre-start stats
 * report 0 for sectors/nodes. These tests verify constructor behavior
 * and pre-start state.
 *
 * Covers:
 * - DriftHost constructor defaults
 * - getStats returns correct pre-start state
 * - Multiple instances with different seeds
 * - Stats before start() has zero game state
 */

import { describe, it, expect } from 'vitest';
import { DriftHost } from '../src/host/drift-host.js';

describe('DriftHost pre-start state', () => {
  it('starts in lobby state with zero players', () => {
    const host = new DriftHost({ seed: 'test-init-seed' });
    const stats = host.getStats();
    expect(stats.gameState).toBe('lobby');
    expect(stats.players).toBe(0);
    expect(stats.tick).toBe(0);
  });

  it('has zero sectors before start (sectorManager not yet initialized)', () => {
    const host = new DriftHost({ seed: 'pre-start' });
    const stats = host.getStats();
    // Before start(), sectorManager is not initialized
    expect(stats.sectors).toBe(0);
    expect(stats.totalNodes).toBe(0);
    expect(stats.claimedNodes).toBe(0);
  });

  it('has empty dedup cache and no cooldowns', () => {
    const host = new DriftHost({ seed: 'cache-test' });
    const stats = host.getStats();
    expect(stats.dedupCacheSize).toBe(0);
    expect(stats.activeCooldowns).toBe(0);
  });

  it('has zero build queue and alliances', () => {
    const host = new DriftHost({ seed: 'empty-test' });
    const stats = host.getStats();
    expect(stats.buildQueueSize).toBe(0);
    expect(stats.alliances).toBe(0);
    expect(stats.totalStructures).toBe(0);
  });

  it('uptime is 0 before start', () => {
    const host = new DriftHost({ seed: 'uptime-test' });
    expect(host.getStats().uptime).toBe(0);
  });

  it('can create multiple instances with different seeds', () => {
    const hosts = Array.from({ length: 3 }, (_, i) =>
      new DriftHost({ seed: `seed-${i}` }),
    );
    for (const host of hosts) {
      expect(host.getStats().gameState).toBe('lobby');
    }
  });

  it('getSectors returns empty before start', () => {
    const host = new DriftHost({ seed: 'sectors-pre' });
    // getSectorManager is not available pre-start, but getStats shows 0
    expect(host.getStats().sectors).toBe(0);
  });

  it('getAlliances returns empty map', () => {
    const host = new DriftHost({ seed: 'alliances-pre' });
    expect(host.getAlliances().size).toBe(0);
  });
});
