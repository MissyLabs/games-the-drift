/**
 * Advanced state persistence tests.
 *
 * Covers:
 * - save() return value (boolean success indicator)
 * - Logger integration (no direct console.* calls)
 * - Unknown snapshot version handling
 * - Empty/minimal state roundtrip
 * - Teleporter structures in persistence
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { StatePersistence } from '../src/host/state-persistence.js';
import type { PlayerState, SectorState, Alliance, ResourceInventory, CraftJob } from '../src/shared/types.js';
import { generateWorld } from '../src/host/world-generator.js';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

function tmpDir(): string {
  return `/tmp/drift-persistence-test-${randomBytes(8).toString('hex')}`;
}

function makePlayers(): Map<string, PlayerState> {
  return new Map([
    ['a'.repeat(64), {
      pubkeyHex: 'a'.repeat(64),
      peerId: 'peer-a',
      inventory: { CRYSTAL: 50, ORE: 20, PLASMA: 5 },
      subscribedSectors: new Set(['0,0']),
      lastSeenTick: 3,
      joinedTick: 0,
      sectorsExplored: new Set(['0,0', '1,0']),
      nodesOwned: new Set(['node-1']),
    }],
  ]);
}

describe('StatePersistence advanced', () => {
  describe('save() return value', () => {
    it('returns true on successful save', async () => {
      const persistence = new StatePersistence(tmpDir());
      const sectors = generateWorld('test-seed');
      const players = makePlayers();
      const alliances = new Map<string, Alliance>();
      const buildQueue = new Map();

      const result = await persistence.save(
        'test-seed', 5, sectors, players, alliances, buildQueue,
      );
      expect(result).toBe(true);
    });

    it('returns false when directory creation fails', async () => {
      // Use a path that can't be created (file as parent)
      const persistence = new StatePersistence('/dev/null/impossible-path');

      const sectors = generateWorld('test-seed');
      const players = makePlayers();
      const alliances = new Map<string, Alliance>();
      const buildQueue = new Map();

      const result = await persistence.save(
        'test-seed', 5, sectors, players, alliances, buildQueue,
      );
      expect(result).toBe(false);
    });
  });

  describe('load() edge cases', () => {
    it('returns null for unknown snapshot version', async () => {
      const dir = tmpDir();
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'game-state.json'), JSON.stringify({
        version: 99,
        timestamp: Date.now(),
        seed: 'test',
        currentTick: 0,
        sectors: [],
        players: [],
        alliances: [],
        buildQueue: [],
      }));

      const persistence = new StatePersistence(dir);
      const result = await persistence.load();
      expect(result).toBeNull();
    });

    it('returns null for invalid JSON', async () => {
      const dir = tmpDir();
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'game-state.json'), 'not valid json {{{');

      const persistence = new StatePersistence(dir);
      const result = await persistence.load();
      expect(result).toBeNull();
    });

    it('returns null for nonexistent directory', async () => {
      const persistence = new StatePersistence('/tmp/nonexistent-drift-dir-xyz');
      const result = await persistence.load();
      expect(result).toBeNull();
    });
  });

  describe('roundtrip with teleporter structures', () => {
    it('preserves teleporter structure in node state', async () => {
      const dir = tmpDir();
      const persistence = new StatePersistence(dir);

      const sectors = generateWorld('teleporter-seed');
      const firstSector = sectors.values().next().value!;
      const node = firstSector.nodes[0];
      node.owner = 'a'.repeat(64);
      node.structures.push({
        type: 'teleporter',
        level: 2,
        health: 80,
        buildProgress: 100,
      });

      const players = makePlayers();
      const alliances = new Map<string, Alliance>();
      const buildQueue = new Map();

      await persistence.save('teleporter-seed', 10, sectors, players, alliances, buildQueue);
      const loaded = await persistence.load();

      expect(loaded).not.toBeNull();
      const savedSector = loaded!.sectors.find(s => s.key === `${firstSector.coords.x},${firstSector.coords.y}`);
      expect(savedSector).toBeDefined();
      const savedNode = savedSector!.nodes.find(n => n.nodeId === node.nodeId);
      expect(savedNode).toBeDefined();
      expect(savedNode!.structures).toHaveLength(1);
      expect(savedNode!.structures[0].type).toBe('teleporter');
      expect(savedNode!.structures[0].level).toBe(2);
      expect(savedNode!.structures[0].health).toBe(80);
    });
  });

  describe('roundtrip with scoring state', () => {
    it('preserves co-build and transfer counts', async () => {
      const dir = tmpDir();
      const persistence = new StatePersistence(dir);

      const sectors = generateWorld('scoring-seed');
      const players = makePlayers();
      const alliances = new Map<string, Alliance>();
      const buildQueue = new Map();
      const craftQueue = new Map<string, CraftJob>();
      const coBuilds = new Map([['a'.repeat(64), 5]]);
      const transfers = new Map([['a'.repeat(64), 3]]);
      const firstVisitors = new Set(['a'.repeat(64) + ':0,0']);
      const sectorFirstEntrant = new Map([['0,0', 'a'.repeat(64)]]);

      await persistence.save(
        'scoring-seed', 20, sectors, players, alliances, buildQueue,
        craftQueue, coBuilds, transfers, firstVisitors, sectorFirstEntrant,
      );

      const loaded = await persistence.load();
      expect(loaded).not.toBeNull();
      expect(loaded!.coBuildsCount).toEqual({ ['a'.repeat(64)]: 5 });
      expect(loaded!.resourceTransfersCount).toEqual({ ['a'.repeat(64)]: 3 });
      expect(loaded!.firstSectorVisitors).toContain('a'.repeat(64) + ':0,0');
      expect(loaded!.sectorFirstEntrant).toEqual({ '0,0': 'a'.repeat(64) });
    });
  });

  describe('empty state roundtrip', () => {
    it('handles empty maps', async () => {
      const dir = tmpDir();
      const persistence = new StatePersistence(dir);

      const sectors = new Map<string, SectorState>();
      const players = new Map<string, PlayerState>();
      const alliances = new Map<string, Alliance>();
      const buildQueue = new Map();

      const result = await persistence.save('empty', 0, sectors, players, alliances, buildQueue);
      expect(result).toBe(true);

      const loaded = await persistence.load();
      expect(loaded).not.toBeNull();
      expect(loaded!.sectors).toEqual([]);
      expect(loaded!.players).toEqual([]);
      expect(loaded!.alliances).toEqual([]);
      expect(loaded!.buildQueue).toEqual([]);
      expect(loaded!.currentTick).toBe(0);
    });
  });
});
