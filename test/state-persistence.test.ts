/**
 * Tests for StatePersistence -- game state serialization and restoration.
 *
 * Covers roundtrip serialization of sectors, players, alliances, and
 * build queue through disk-based snapshots.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { StatePersistence, type GameSnapshot } from '../src/host/state-persistence.js';
import { generateWorld, generateSector } from '../src/host/world-generator.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { GRID_SIZE } from '../src/shared/constants.js';
import type {
  PlayerState,
  SectorState,
  Alliance,
  AllianceTerms,
  BuildQueueEntry,
} from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const TEST_SEED = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePlayer(pubkey: string, sectors: string[] = []): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: `peer-${pubkey.slice(0, 8)}`,
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 10 },
    subscribedSectors: new Set(sectors),
    lastSeenTick: 42,
    joinedTick: 1,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set(['n-0.0.0', 'n-1.1.0']),
  };
}

function makeAlliance(): Alliance {
  return {
    id: 'alliance-test-1',
    name: 'Test Alliance',
    members: [PUBKEY_A, PUBKEY_B],
    terms: {
      resourceSharing: true,
      coBuildEnabled: true,
      mutualDefense: false,
      duration: 100,
    },
    formedAtTick: 5,
    expiresAtTick: 105,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('StatePersistence', () => {
  let tempDir: string;
  let persistence: StatePersistence;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'drift-test-'));
    persistence = new StatePersistence(tempDir);
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('load returns null when no snapshot exists', async () => {
    const result = await persistence.load();
    expect(result).toBeNull();
  });

  it('save and load roundtrip preserves seed and tick', async () => {
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map<string, BuildQueueEntry>();

    await persistence.save(TEST_SEED, 42, sectors, players, alliances, buildQueue);
    const snapshot = await persistence.load();

    expect(snapshot).not.toBeNull();
    expect(snapshot!.seed).toBe(TEST_SEED);
    expect(snapshot!.currentTick).toBe(42);
    expect(snapshot!.version).toBe(1);
  });

  it('roundtrip preserves sector data', async () => {
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map<string, BuildQueueEntry>();

    await persistence.save(TEST_SEED, 10, sectors, players, alliances, buildQueue);
    const snapshot = await persistence.load();

    expect(snapshot!.sectors.length).toBe(sectors.size);

    // Verify sector keys match
    const snapshotKeys = new Set(snapshot!.sectors.map(s => s.key));
    for (const key of sectors.keys()) {
      expect(snapshotKeys.has(key)).toBe(true);
    }

    // Verify nodes are preserved
    const firstSector = snapshot!.sectors[0];
    expect(firstSector.nodes.length).toBeGreaterThan(0);
    expect(firstSector.terrain).toBeTruthy();
  });

  it('roundtrip preserves player data with Sets', async () => {
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, ['0,0', '1,1']));

    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map<string, BuildQueueEntry>();

    await persistence.save(TEST_SEED, 20, sectors, players, alliances, buildQueue);
    const snapshot = await persistence.load();

    expect(snapshot!.players.length).toBe(1);
    const sp = snapshot!.players[0];
    expect(sp.pubkeyHex).toBe(PUBKEY_A);
    expect(sp.inventory.CRYSTAL).toBe(100);
    expect(sp.inventory.ORE).toBe(50);
    expect(sp.subscribedSectors).toContain('0,0');
    expect(sp.subscribedSectors).toContain('1,1');
    expect(sp.nodesOwned).toContain('n-0.0.0');

    // Deserialize and verify Sets
    const restored = StatePersistence.deserializePlayer(sp);
    expect(restored.subscribedSectors).toBeInstanceOf(Set);
    expect(restored.subscribedSectors.has('0,0')).toBe(true);
    expect(restored.sectorsExplored.has('1,1')).toBe(true);
    expect(restored.nodesOwned.has('n-0.0.0')).toBe(true);
    expect(restored.nodesOwned.has('n-1.1.0')).toBe(true);
  });

  it('roundtrip preserves alliance data', async () => {
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    const alliances = new Map<string, Alliance>();
    const alliance = makeAlliance();
    alliances.set(alliance.id, alliance);
    const buildQueue = new Map<string, BuildQueueEntry>();

    await persistence.save(TEST_SEED, 15, sectors, players, alliances, buildQueue);
    const snapshot = await persistence.load();

    expect(snapshot!.alliances.length).toBe(1);
    const sa = snapshot!.alliances[0];
    expect(sa.id).toBe('alliance-test-1');
    expect(sa.name).toBe('Test Alliance');
    expect(sa.members).toEqual([PUBKEY_A, PUBKEY_B]);
    expect(sa.terms.resourceSharing).toBe(true);
    expect(sa.terms.coBuildEnabled).toBe(true);
    expect(sa.formedAtTick).toBe(5);
    expect(sa.expiresAtTick).toBe(105);
  });

  it('roundtrip preserves build queue', async () => {
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map<string, BuildQueueEntry>();
    buildQueue.set('n-0.0.0', {
      nodeId: 'n-0.0.0',
      sectorKey: '0,0',
      structureType: 'refinery',
      builderPubkey: PUBKEY_A,
      ticksRemaining: 3,
      resourceCost: { CRYSTAL: 20, ORE: 10 },
    });

    await persistence.save(TEST_SEED, 8, sectors, players, alliances, buildQueue);
    const snapshot = await persistence.load();

    expect(snapshot!.buildQueue.length).toBe(1);
    const bq = snapshot!.buildQueue[0];
    expect(bq.nodeId).toBe('n-0.0.0');
    expect(bq.structureType).toBe('refinery');
    expect(bq.ticksRemaining).toBe(3);
    expect(bq.resourceCost.CRYSTAL).toBe(20);
    expect(bq.resourceCost.ORE).toBe(10);
  });

  it('overwrite replaces previous snapshot', async () => {
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map<string, BuildQueueEntry>();

    await persistence.save(TEST_SEED, 10, sectors, players, alliances, buildQueue);
    await persistence.save(TEST_SEED, 50, sectors, players, alliances, buildQueue);

    const snapshot = await persistence.load();
    expect(snapshot!.currentTick).toBe(50);
  });

  it('multiple players roundtrip correctly', async () => {
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, ['0,0']));
    players.set(PUBKEY_B, makePlayer(PUBKEY_B, ['1,1']));
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map<string, BuildQueueEntry>();

    await persistence.save(TEST_SEED, 30, sectors, players, alliances, buildQueue);
    const snapshot = await persistence.load();

    expect(snapshot!.players.length).toBe(2);
    const pubkeys = snapshot!.players.map(p => p.pubkeyHex);
    expect(pubkeys).toContain(PUBKEY_A);
    expect(pubkeys).toContain(PUBKEY_B);
  });

  it('empty state roundtrips correctly', async () => {
    const sectors = new Map<string, SectorState>();
    const players = new Map<string, PlayerState>();
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map<string, BuildQueueEntry>();

    await persistence.save(TEST_SEED, 0, sectors, players, alliances, buildQueue);
    const snapshot = await persistence.load();

    expect(snapshot!.sectors.length).toBe(0);
    expect(snapshot!.players.length).toBe(0);
    expect(snapshot!.alliances.length).toBe(0);
    expect(snapshot!.buildQueue.length).toBe(0);
  });

  it('snapshot includes timestamp', async () => {
    const before = Date.now();
    const sectors = generateWorld(TEST_SEED);
    await persistence.save(TEST_SEED, 1, sectors, new Map(), new Map(), new Map());
    const after = Date.now();

    const snapshot = await persistence.load();
    expect(snapshot!.timestamp).toBeGreaterThanOrEqual(before);
    expect(snapshot!.timestamp).toBeLessThanOrEqual(after);
  });

  it('craft queue roundtrips correctly', async () => {
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map<string, BuildQueueEntry>();
    const craftQueue = new Map<string, { recipeId: string; nodeId: string; sectorKey: string; crafterPubkey: string; ticksRemaining: number }>();

    craftQueue.set('n-0.0.0:smelt-ore', {
      recipeId: 'smelt-ore',
      nodeId: 'n-0.0.0',
      sectorKey: '0,0',
      crafterPubkey: PUBKEY_A,
      ticksRemaining: 2,
    });

    await persistence.save(TEST_SEED, 12, sectors, players, alliances, buildQueue, craftQueue as any);
    const snapshot = await persistence.load();

    expect(snapshot!.craftQueue).toBeDefined();
    expect(snapshot!.craftQueue!.length).toBe(1);
    const cq = snapshot!.craftQueue![0];
    expect(cq.recipeId).toBe('smelt-ore');
    expect(cq.nodeId).toBe('n-0.0.0');
    expect(cq.crafterPubkey).toBe(PUBKEY_A);
    expect(cq.ticksRemaining).toBe(2);
  });

  it('snapshot without craft queue loads with undefined craftQueue', async () => {
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map<string, BuildQueueEntry>();

    // Save without craft queue (backwards compat)
    await persistence.save(TEST_SEED, 1, sectors, players, alliances, buildQueue);
    const snapshot = await persistence.load();

    // craftQueue should be empty array or undefined
    expect(snapshot!.craftQueue?.length ?? 0).toBe(0);
  });

  it('persists dynamically generated sectors beyond initial grid', async () => {
    // Generate world and add a dynamic sector via SectorManager
    const world = generateWorld(TEST_SEED);
    const sm = new SectorManager(world, TEST_SEED);

    // Trigger lazy generation of a sector beyond the 3x3 grid
    const dynamicSector = sm.getSector({ x: 5, y: 5 });
    expect(dynamicSector).toBeDefined();

    const allSectors = sm.getAllSectors();
    expect(allSectors.size).toBe(GRID_SIZE * GRID_SIZE + 1);

    const players = new Map<string, PlayerState>();
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map<string, BuildQueueEntry>();

    await persistence.save(TEST_SEED, 10, allSectors, players, alliances, buildQueue);
    const snapshot = await persistence.load();

    expect(snapshot!.sectors.length).toBe(GRID_SIZE * GRID_SIZE + 1);
    const keys = snapshot!.sectors.map(s => s.key);
    expect(keys).toContain('5,5');

    // Verify the dynamic sector data is correct
    const saved = snapshot!.sectors.find(s => s.key === '5,5');
    expect(saved).toBeDefined();
    expect(saved!.coords).toEqual({ x: 5, y: 5 });
    expect(saved!.nodes.length).toBeGreaterThan(0);
  });

  it('deserializePlayer handles empty sets', () => {
    const sp = {
      pubkeyHex: PUBKEY_A,
      peerId: 'peer-a',
      inventory: { CRYSTAL: 0 },
      subscribedSectors: [],
      lastSeenTick: 0,
      joinedTick: 0,
      sectorsExplored: [],
      nodesOwned: [],
    };
    const player = StatePersistence.deserializePlayer(sp);
    expect(player.subscribedSectors.size).toBe(0);
    expect(player.sectorsExplored.size).toBe(0);
    expect(player.nodesOwned.size).toBe(0);
  });

  it('persists and restores scoring counters (coBuilds, resourceTransfers)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'drift-persist-scoring-'));
    const persistence = new StatePersistence(dir);

    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, ['0,0']));
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map();

    const coBuilds = new Map<string, number>([[PUBKEY_A, 3]]);
    const transfers = new Map<string, number>([[PUBKEY_A, 7]]);

    await persistence.save(
      TEST_SEED, 50, sectors, players, alliances, buildQueue,
      undefined, coBuilds, transfers,
    );

    const snapshot = await persistence.load();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.coBuildsCount).toEqual({ [PUBKEY_A]: 3 });
    expect(snapshot!.resourceTransfersCount).toEqual({ [PUBKEY_A]: 7 });

    await rm(dir, { recursive: true });
  });

  it('persists and restores firstSectorVisitors for exploration scoring', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'drift-persist-visitors-'));
    const persistence = new StatePersistence(dir);

    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map();

    const visitors = new Set([`${PUBKEY_A}:0,0`, `${PUBKEY_B}:1,0`]);

    await persistence.save(
      TEST_SEED, 50, sectors, players, alliances, buildQueue,
      undefined, undefined, undefined, visitors,
    );

    const snapshot = await persistence.load();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.firstSectorVisitors).toEqual(
      expect.arrayContaining([`${PUBKEY_A}:0,0`, `${PUBKEY_B}:1,0`]),
    );
    expect(snapshot!.firstSectorVisitors).toHaveLength(2);

    await rm(dir, { recursive: true });
  });
});
