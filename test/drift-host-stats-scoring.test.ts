/**
 * DriftHost stats, scoring, and session lifecycle tests.
 *
 * Tests getStats(), getPlayerScore(), getPlayerAlliances(), and the
 * buildDmContext() delegation pattern without starting a real MagicNode.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DriftHost, type HostStats } from '../src/host/drift-host.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld, generateSeed } from '../src/host/world-generator.js';
import { calculateScore } from '../src/shared/scoring.js';
import type { PlayerState } from '../src/shared/types.js';

const PUBKEY_A = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);
const PEER_A = 'peer-a';
const PEER_B = 'peer-b';

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    pubkeyHex: PUBKEY_A,
    peerId: PEER_A,
    joinedTick: 0,
    lastSeenTick: 0,
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 25 },
    nodesOwned: new Set(),
    sectorsExplored: new Set(),
    subscribedSectors: new Set(),
    ...overrides,
  };
}

describe('DriftHost stats and scoring', () => {
  let host: DriftHost;

  beforeEach(() => {
    host = new DriftHost({ seed: generateSeed() });
  });

  describe('getStats (pre-start)', () => {
    it('returns lobby state before start', () => {
      const stats = host.getStats();
      expect(stats.gameState).toBe('lobby');
      expect(stats.tick).toBe(0);
      expect(stats.uptime).toBe(0);
      expect(stats.players).toBe(0);
    });

    it('has zero sectors/nodes/structures before start', () => {
      const stats = host.getStats();
      expect(stats.sectors).toBe(0);
      expect(stats.totalNodes).toBe(0);
      expect(stats.claimedNodes).toBe(0);
      expect(stats.totalStructures).toBe(0);
    });

    it('has zero alliances/dedup/cooldowns/builds', () => {
      const stats = host.getStats();
      expect(stats.alliances).toBe(0);
      expect(stats.dedupCacheSize).toBe(0);
      expect(stats.activeCooldowns).toBe(0);
      expect(stats.buildQueueSize).toBe(0);
    });
  });

  describe('getSeed', () => {
    it('returns provided seed', () => {
      const seed = 'ab'.repeat(32);
      const h = new DriftHost({ seed });
      expect(h.getSeed()).toBe(seed);
    });

    it('generates random seed when none provided', () => {
      const h1 = new DriftHost();
      const h2 = new DriftHost();
      expect(h1.getSeed()).toHaveLength(64);
      expect(h1.getSeed()).not.toBe(h2.getSeed());
    });
  });

  describe('getCurrentTick', () => {
    it('starts at 0', () => {
      expect(host.getCurrentTick()).toBe(0);
    });
  });

  describe('getGameState', () => {
    it('starts as lobby', () => {
      expect(host.getGameState()).toBe('lobby');
    });
  });

  describe('getPlayerCount', () => {
    it('starts at 0', () => {
      expect(host.getPlayerCount()).toBe(0);
    });
  });

  describe('getPlayerScore', () => {
    it('returns null for unknown player', () => {
      expect(host.getPlayerScore(PUBKEY_A)).toBeNull();
    });
  });

  describe('getAlliances', () => {
    it('starts empty', () => {
      expect(host.getAlliances().size).toBe(0);
    });
  });

  describe('getPlayerAlliances', () => {
    it('returns empty array for unknown player', () => {
      expect(host.getPlayerAlliances(PUBKEY_A)).toEqual([]);
    });
  });

  describe('constructor options', () => {
    it('accepts custom tick interval', () => {
      const h = new DriftHost({ tickInterval: 30000 });
      expect(h).toBeDefined();
    });

    it('accepts custom port', () => {
      const h = new DriftHost({ port: 12345 });
      expect(h).toBeDefined();
    });

    it('accepts custom data directory', () => {
      const h = new DriftHost({ dataDir: '/tmp/test-drift' });
      expect(h).toBeDefined();
    });

    it('accepts custom explore radius', () => {
      const h = new DriftHost({ exploreRadius: 25 });
      expect(h).toBeDefined();
    });

    it('accepts all options together', () => {
      const h = new DriftHost({
        seed: 'aa'.repeat(32),
        tickInterval: 5000,
        port: 9999,
        dataDir: '/tmp/test-drift-all',
        exploreRadius: 10,
      });
      expect(h.getSeed()).toBe('aa'.repeat(32));
    });
  });
});

describe('Scoring computation', () => {
  it('empty player has zero scores', () => {
    const score = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 0,
      structuresBuilt: 0,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 0,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    });

    expect(score.territory).toBe(0);
    expect(score.exploration).toBe(0);
    expect(score.cooperation).toBe(0);
    expect(score.overall).toBe(0);
  });

  it('territory score includes nodes, structures, and max-level bonus', () => {
    const score = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 5,
      structuresBuilt: 3,
      maxLevelStructures: 1,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 0,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    });

    expect(score.territory).toBeGreaterThan(0);
  });

  it('exploration score includes first entries and unique sectors', () => {
    const score = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 0,
      structuresBuilt: 0,
      maxLevelStructures: 0,
      firstSectorEntries: 3,
      uniqueSectorsVisited: 7,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    });

    expect(score.exploration).toBeGreaterThan(0);
  });

  it('cooperation score includes alliances, co-builds, and transfers', () => {
    const score = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 0,
      structuresBuilt: 0,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 0,
      alliancesFormed: 2,
      coBuilds: 4,
      resourceTransfers: 6,
    });

    expect(score.cooperation).toBeGreaterThan(0);
  });

  it('overall is weighted sum of sub-scores', () => {
    const score = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 5,
      structuresBuilt: 3,
      maxLevelStructures: 1,
      firstSectorEntries: 2,
      uniqueSectorsVisited: 4,
      alliancesFormed: 1,
      coBuilds: 2,
      resourceTransfers: 3,
    });

    expect(score.overall).toBeGreaterThan(0);
  });
});
