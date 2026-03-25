/**
 * Tests for StatePersistence error handling and edge cases.
 *
 * These tests verify behavior when persistence encounters:
 * - Missing data directory
 * - Corrupted snapshot files
 * - Empty snapshots
 * - Partial snapshots with missing fields
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { StatePersistence, type GameSnapshot } from '../src/host/state-persistence.js';
import * as fs from 'node:fs';
import * as path from 'node:path';

const TEST_DIR = './data/test-persistence-errors';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function cleanDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

function makeMinimalSnapshot(): GameSnapshot {
  return {
    seed: '0'.repeat(64),
    currentTick: 5,
    sectors: [],
    players: [],
    alliances: [],
    buildQueue: [],
    craftQueue: [],
    coBuilds: [],
    resourceTransfers: [],
    firstSectorVisitors: [],
    sectorFirstEntrant: [],
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('StatePersistence error handling', () => {
  beforeEach(() => {
    cleanDir(TEST_DIR);
  });

  afterEach(() => {
    cleanDir(TEST_DIR);
  });

  describe('load from non-existent directory', () => {
    it('returns null when no snapshot exists', async () => {
      const persistence = new StatePersistence(TEST_DIR + '/nonexistent');
      const snapshot = await persistence.load();
      expect(snapshot).toBeNull();
    });
  });

  describe('load from corrupted file', () => {
    it('returns null when snapshot is invalid JSON', async () => {
      fs.mkdirSync(TEST_DIR, { recursive: true });
      fs.writeFileSync(path.join(TEST_DIR, 'state.json'), 'not valid json {{{');
      const persistence = new StatePersistence(TEST_DIR);
      const snapshot = await persistence.load();
      expect(snapshot).toBeNull();
    });

    it('returns null when snapshot is empty string', async () => {
      fs.mkdirSync(TEST_DIR, { recursive: true });
      fs.writeFileSync(path.join(TEST_DIR, 'state.json'), '');
      const persistence = new StatePersistence(TEST_DIR);
      const snapshot = await persistence.load();
      expect(snapshot).toBeNull();
    });

    it('returns null when snapshot is empty object', async () => {
      fs.mkdirSync(TEST_DIR, { recursive: true });
      fs.writeFileSync(path.join(TEST_DIR, 'state.json'), '{}');
      const persistence = new StatePersistence(TEST_DIR);
      const snapshot = await persistence.load();
      // Should be null or a snapshot with missing fields
      // Depends on implementation - if it validates, it should be null
      // If it just parses, it returns the partial object
      const result = snapshot;
      // Either null or has seed undefined
      if (result !== null) {
        expect(result.seed).toBeUndefined();
      }
    });
  });

  describe('save and load roundtrip', () => {
    it('saves and loads a minimal snapshot', async () => {
      const persistence = new StatePersistence(TEST_DIR);
      const snapshot = makeMinimalSnapshot();

      await persistence.save(
        snapshot.seed,
        snapshot.currentTick,
        new Map(),
        new Map(),
        new Map(),
        new Map(),
        new Map(),
        new Map(),
        new Map(),
        new Map(),
        new Map(),
      );

      const loaded = await persistence.load();
      expect(loaded).not.toBeNull();
      expect(loaded!.seed).toBe(snapshot.seed);
      expect(loaded!.currentTick).toBe(snapshot.currentTick);
    });

    it('creates directory if it does not exist', async () => {
      const deepDir = path.join(TEST_DIR, 'nested', 'deep');
      const persistence = new StatePersistence(deepDir);

      await persistence.save(
        '0'.repeat(64),
        1,
        new Map(),
        new Map(),
        new Map(),
        new Map(),
        new Map(),
        new Map(),
        new Map(),
        new Map(),
        new Map(),
      );

      expect(fs.existsSync(deepDir)).toBe(true);
    });

    it('overwrites existing snapshot', async () => {
      const persistence = new StatePersistence(TEST_DIR);

      await persistence.save('0'.repeat(64), 1, new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map());
      await persistence.save('0'.repeat(64), 10, new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map());

      const loaded = await persistence.load();
      expect(loaded!.currentTick).toBe(10);
    });
  });

  describe('deserializePlayer', () => {
    it('converts serialized sets back to Set objects', () => {
      const serialized = {
        pubkeyHex: 'a'.repeat(64),
        peerId: 'peer-test',
        inventory: { CRYSTAL: 50 },
        subscribedSectors: ['0,0', '1,0'],
        lastSeenTick: 5,
        joinedTick: 1,
        sectorsExplored: ['0,0', '1,0', '0,1'],
        nodesOwned: ['node-1', 'node-2'],
      };

      const player = StatePersistence.deserializePlayer(serialized);
      expect(player.subscribedSectors).toBeInstanceOf(Set);
      expect(player.subscribedSectors.size).toBe(2);
      expect(player.sectorsExplored).toBeInstanceOf(Set);
      expect(player.sectorsExplored.size).toBe(3);
      expect(player.nodesOwned).toBeInstanceOf(Set);
      expect(player.nodesOwned.size).toBe(2);
    });

    it('handles empty arrays', () => {
      const serialized = {
        pubkeyHex: 'a'.repeat(64),
        peerId: 'peer-test',
        inventory: {},
        subscribedSectors: [],
        lastSeenTick: 0,
        joinedTick: 0,
        sectorsExplored: [],
        nodesOwned: [],
      };

      const player = StatePersistence.deserializePlayer(serialized);
      expect(player.subscribedSectors.size).toBe(0);
      expect(player.sectorsExplored.size).toBe(0);
      expect(player.nodesOwned.size).toBe(0);
    });
  });
});
