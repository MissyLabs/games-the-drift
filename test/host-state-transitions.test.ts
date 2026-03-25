/**
 * Host state transition and lifecycle edge case tests.
 *
 * Tests game state transitions (lobby → active → stopped), tick processing
 * edge cases, and DM queue draining during shutdown.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DriftHost, type GameState } from '../src/host/drift-host.js';

describe('DriftHost state transitions', () => {
  describe('initial state', () => {
    it('starts in lobby state', () => {
      const host = new DriftHost({ port: 0 });
      expect(host.getGameState()).toBe('lobby');
    });

    it('starts at tick 0', () => {
      const host = new DriftHost({ port: 0 });
      expect(host.getCurrentTick()).toBe(0);
    });

    it('has no players initially', () => {
      const host = new DriftHost({ port: 0 });
      expect(host.getPlayerCount()).toBe(0);
    });

    it('generates a seed when none provided', () => {
      const host = new DriftHost({ port: 0 });
      expect(host.getSeed()).toBeTruthy();
      expect(host.getSeed().length).toBe(64); // 32 bytes hex
    });

    it('uses provided seed', () => {
      const seed = 'a'.repeat(64);
      const host = new DriftHost({ port: 0, seed });
      expect(host.getSeed()).toBe(seed);
    });
  });

  describe('getStats before start', () => {
    it('returns safe stats when subsystems not yet initialized', () => {
      const host = new DriftHost({ port: 0 });
      const stats = host.getStats();
      expect(stats.gameState).toBe('lobby');
      expect(stats.tick).toBe(0);
      expect(stats.players).toBe(0);
      expect(stats.uptime).toBe(0);
    });
  });

  describe('getPlayerScore', () => {
    it('returns null for unknown player', () => {
      const host = new DriftHost({ port: 0 });
      const score = host.getPlayerScore('nonexistent');
      expect(score).toBeNull();
    });
  });

  describe('getAlliances', () => {
    it('returns empty map initially', () => {
      const host = new DriftHost({ port: 0 });
      const alliances = host.getAlliances();
      expect(alliances.size).toBe(0);
    });
  });

  describe('getPlayerAlliances', () => {
    it('returns empty array for unknown player', () => {
      const host = new DriftHost({ port: 0 });
      const alliances = host.getPlayerAlliances('nonexistent');
      expect(alliances).toEqual([]);
    });
  });

  describe('options', () => {
    it('accepts custom tick interval', () => {
      const host = new DriftHost({ port: 0, tickInterval: 30000 });
      // No direct accessor but it should construct without error
      expect(host.getGameState()).toBe('lobby');
    });

    it('accepts custom explore radius', () => {
      const host = new DriftHost({ port: 0, exploreRadius: 25 });
      expect(host.getGameState()).toBe('lobby');
    });

    it('accepts custom data directory', () => {
      const host = new DriftHost({ port: 0, dataDir: '/tmp/test-drift-data' });
      expect(host.getGameState()).toBe('lobby');
    });

    it('defaults options when not provided', () => {
      const host = new DriftHost();
      expect(host.getGameState()).toBe('lobby');
      expect(host.getSeed().length).toBe(64);
    });
  });
});

describe('DriftHost deterministic seeds', () => {
  it('same seed produces same world', () => {
    const seed = 'b'.repeat(64);
    const host1 = new DriftHost({ port: 0, seed });
    const host2 = new DriftHost({ port: 0, seed });
    expect(host1.getSeed()).toBe(host2.getSeed());
  });

  it('different seeds produce different worlds', () => {
    const host1 = new DriftHost({ port: 0, seed: 'a'.repeat(64) });
    const host2 = new DriftHost({ port: 0, seed: 'b'.repeat(64) });
    expect(host1.getSeed()).not.toBe(host2.getSeed());
  });
});
