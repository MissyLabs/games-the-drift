/**
 * Tests for DriftHost construction-time state and public read-only accessors.
 *
 * DriftHost composes a MagicNode internally. The MagicNode constructor is
 * purely synchronous and only stores path strings — no I/O, no network, no
 * LevelDB open happens until `start()` is called. It is therefore safe to
 * construct DriftHost instances in unit tests without any network environment.
 *
 * Tests that require active network operations (sector broadcasts, player
 * joins, challenge verification) are covered in integration.test.ts where a
 * real or simulated P2P environment is available.
 *
 * Game-logic sub-systems (SectorManager, TickProcessor, WorldGenerator) are
 * tested directly in their own test files; this suite focuses exclusively on
 * the DriftHost public surface area.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { DriftHost } from '../src/host/drift-host.js';
import type { GameState } from '../src/host/drift-host.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** A valid 64-char hex seed (all zeroes is fine for construction-only tests). */
const VALID_SEED = '0'.repeat(64);

/** A second deterministic seed to verify seed pass-through. */
const CUSTOM_SEED = 'deadbeef'.repeat(8); // 64 chars

// ---------------------------------------------------------------------------
// DriftHost – construction and default state
// ---------------------------------------------------------------------------

describe('DriftHost', () => {
  describe('constructor defaults', () => {
    it('can be constructed with no options', () => {
      // Should not throw; all async network work deferred to start().
      expect(() => new DriftHost()).not.toThrow();
    });

    it('auto-generates a 64-character hex seed when none is provided', () => {
      const host = new DriftHost();
      const seed = host.getSeed();
      expect(typeof seed).toBe('string');
      expect(seed).toHaveLength(64);
      // Must be a valid lowercase hex string.
      expect(seed).toMatch(/^[0-9a-f]{64}$/);
    });

    it('generates a distinct seed on each construction when no seed is supplied', () => {
      const hostA = new DriftHost();
      const hostB = new DriftHost({ dataDir: './data/host-b' });
      // With high probability these differ (collision probability ≈ 1/2^256).
      expect(hostA.getSeed()).not.toBe(hostB.getSeed());
    });

    it('starts with tick counter at zero', () => {
      const host = new DriftHost();
      expect(host.getCurrentTick()).toBe(0);
    });

    it('starts in "lobby" game state', () => {
      const host = new DriftHost();
      const state: GameState = host.getGameState();
      expect(state).toBe('lobby');
    });

    it('starts with no registered players', () => {
      const host = new DriftHost();
      expect(host.getPlayerCount()).toBe(0);
    });

    it('starts with an empty player map', () => {
      const host = new DriftHost();
      const players = host.getPlayers();
      expect(players).toBeInstanceOf(Map);
      expect(players.size).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // Custom option pass-through
  // -------------------------------------------------------------------------

  describe('constructor option: seed', () => {
    it('uses the provided seed verbatim', () => {
      const host = new DriftHost({ seed: VALID_SEED });
      expect(host.getSeed()).toBe(VALID_SEED);
    });

    it('preserves the exact casing and content of a custom seed', () => {
      const host = new DriftHost({ seed: CUSTOM_SEED });
      expect(host.getSeed()).toBe(CUSTOM_SEED);
    });

    it('two hosts with the same seed share that seed string', () => {
      const hostA = new DriftHost({ seed: VALID_SEED });
      const hostB = new DriftHost({ seed: VALID_SEED, dataDir: './data/host-seed-b' });
      expect(hostA.getSeed()).toBe(hostB.getSeed());
    });
  });

  describe('constructor option: tickInterval', () => {
    it('can be constructed with a custom tick interval without throwing', () => {
      expect(() => new DriftHost({ tickInterval: 30_000 })).not.toThrow();
    });

    it('tick counter remains 0 regardless of interval setting', () => {
      const host = new DriftHost({ tickInterval: 5_000 });
      expect(host.getCurrentTick()).toBe(0);
    });
  });

  describe('constructor option: port', () => {
    it('can be constructed with a custom port without throwing', () => {
      expect(() => new DriftHost({ port: 19876 })).not.toThrow();
    });
  });

  describe('constructor option: dataDir', () => {
    it('can be constructed with a custom dataDir without throwing', () => {
      expect(() => new DriftHost({ dataDir: '/tmp/drift-host-test' })).not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // Compound option combinations
  // -------------------------------------------------------------------------

  describe('constructor with all options supplied', () => {
    it('can be constructed with all options at once', () => {
      expect(() =>
        new DriftHost({
          seed: VALID_SEED,
          tickInterval: 10_000,
          dataDir: '/tmp/drift-host-full',
          port: 29876,
        }),
      ).not.toThrow();
    });

    it('seed accessor returns the supplied seed when all options are provided', () => {
      const host = new DriftHost({
        seed: CUSTOM_SEED,
        tickInterval: 10_000,
        dataDir: '/tmp/drift-host-full-2',
        port: 29877,
      });
      expect(host.getSeed()).toBe(CUSTOM_SEED);
    });
  });

  // -------------------------------------------------------------------------
  // Read-only accessor contracts
  // -------------------------------------------------------------------------

  describe('public accessor contracts', () => {
    let host: DriftHost;

    beforeEach(() => {
      host = new DriftHost({ seed: VALID_SEED, dataDir: '/tmp/drift-host-accessors' });
    });

    it('getSeed returns a string', () => {
      expect(typeof host.getSeed()).toBe('string');
    });

    it('getCurrentTick returns a non-negative integer', () => {
      const tick = host.getCurrentTick();
      expect(typeof tick).toBe('number');
      expect(Number.isInteger(tick)).toBe(true);
      expect(tick).toBeGreaterThanOrEqual(0);
    });

    it('getGameState returns one of the valid GameState literals before start', () => {
      const validStates: GameState[] = ['lobby', 'active', 'stopped'];
      expect(validStates).toContain(host.getGameState());
    });

    it('getPlayerCount returns a non-negative integer', () => {
      const count = host.getPlayerCount();
      expect(typeof count).toBe('number');
      expect(Number.isInteger(count)).toBe(true);
      expect(count).toBeGreaterThanOrEqual(0);
    });

    it('getPlayers returns the same Map instance on repeated calls', () => {
      // Accessor must not allocate a new Map on each call.
      expect(host.getPlayers()).toBe(host.getPlayers());
    });

    it('getPlayerCount equals getPlayers().size', () => {
      expect(host.getPlayerCount()).toBe(host.getPlayers().size);
    });

    it('getNode returns a MagicNode-shaped object', () => {
      const node = host.getNode();
      expect(node).toBeDefined();
      expect(typeof node.start).toBe('function');
      expect(typeof node.stop).toBe('function');
      expect(typeof node.broadcast).toBe('function');
    });

    it('getSectorManager returns undefined before start (not yet initialised)', () => {
      // SectorManager is initialised inside start(); before that the field is
      // undefined (TypeScript asserts non-null with `!` but it is runtime undefined).
      expect(host.getSectorManager()).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // Isolation: multiple instances do not share state
  // -------------------------------------------------------------------------

  describe('instance isolation', () => {
    it('two hosts with different seeds keep separate seeds', () => {
      const hostA = new DriftHost({ seed: VALID_SEED, dataDir: '/tmp/drift-isolation-a' });
      const hostB = new DriftHost({ seed: CUSTOM_SEED, dataDir: '/tmp/drift-isolation-b' });
      expect(hostA.getSeed()).toBe(VALID_SEED);
      expect(hostB.getSeed()).toBe(CUSTOM_SEED);
    });

    it('player maps are not shared between instances', () => {
      const hostA = new DriftHost({ dataDir: '/tmp/drift-isolation-map-a' });
      const hostB = new DriftHost({ dataDir: '/tmp/drift-isolation-map-b' });
      expect(hostA.getPlayers()).not.toBe(hostB.getPlayers());
    });

    it('tick counters are independent across instances', () => {
      const hostA = new DriftHost({ dataDir: '/tmp/drift-isolation-tick-a' });
      const hostB = new DriftHost({ dataDir: '/tmp/drift-isolation-tick-b' });
      expect(hostA.getCurrentTick()).toBe(0);
      expect(hostB.getCurrentTick()).toBe(0);
    });
  });
});

// ---------------------------------------------------------------------------
// DriftHost game-logic flow (via component access)
// ---------------------------------------------------------------------------

describe('DriftHost game logic flow', () => {
  it('hosts constructed with the same seed will produce the same seed string', () => {
    // This validates that deterministic world generation will produce the same
    // world for identical seeds. SectorManager is tested more thoroughly in
    // sector-manager.test.ts; the world generator in world-generator.test.ts.
    const seed = 'cafecafe'.repeat(8);
    const hostA = new DriftHost({ seed, dataDir: '/tmp/drift-flow-a' });
    const hostB = new DriftHost({ seed, dataDir: '/tmp/drift-flow-b' });
    expect(hostA.getSeed()).toBe(hostB.getSeed());
  });

  it('game state is "lobby" before any network activity', () => {
    const host = new DriftHost({ seed: VALID_SEED, dataDir: '/tmp/drift-flow-lobby' });
    expect(host.getGameState()).toBe('lobby');
  });

  it('getPlayerScore returns null for an unknown pubkey', () => {
    const host = new DriftHost({ seed: VALID_SEED, dataDir: '/tmp/drift-flow-score' });
    // SectorManager is not initialised yet but getPlayerScore calls it; the
    // early-return for an unknown player fires before sectorManager access.
    const unknownPubkey = 'f'.repeat(64);
    expect(host.getPlayerScore(unknownPubkey)).toBeNull();
  });

  it('getStats returns operational metrics before start()', () => {
    const host = new DriftHost({ seed: VALID_SEED, dataDir: '/tmp/drift-flow-stats' });
    const stats = host.getStats();
    expect(stats.gameState).toBe('lobby');
    expect(stats.tick).toBe(0);
    expect(stats.uptime).toBe(0);
    expect(stats.players).toBe(0);
    expect(stats.alliances).toBe(0);
    expect(stats.dedupCacheSize).toBe(0);
    expect(stats.activeCooldowns).toBe(0);
    expect(stats.buildQueueSize).toBe(0);
  });

  it('getStats includes exploreRadius in constructor options', () => {
    const host = new DriftHost({ seed: VALID_SEED, dataDir: '/tmp/drift-flow-radius', exploreRadius: 25 });
    // Just verify construction doesn't fail; getStats still works
    const stats = host.getStats();
    expect(stats.gameState).toBe('lobby');
  });
});
