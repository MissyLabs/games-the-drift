/**
 * State persistence round-trip tests.
 *
 * Verifies that game state survives save/load cycles with all fields intact,
 * including scoring counters, craft queues, and dynamic sectors.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { StatePersistence, type GameSnapshot } from '../src/host/state-persistence.js';
import { ScoreManager } from '../src/host/score-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState, Alliance, CraftJob } from '../src/shared/types.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TEST_SEED = 'persistpersistpersistpersistpersistpersistpersistpersistpersist';
const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'drift-test-'));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

function createPlayer(pubkey: string, sectors: string[] = []): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: 'peer-' + pubkey.slice(0, 8),
    inventory: { CRYSTAL: 42, ORE: 17, PLASMA: 3 },
    subscribedSectors: new Set(sectors),
    lastSeenTick: 10,
    joinedTick: 1,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set(['node-1', 'node-2']),
  };
}

describe('StatePersistence round-trip', () => {
  it('saves and loads basic game state', async () => {
    const persistence = new StatePersistence(tempDir);
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, createPlayer(PUBKEY_A, ['0,0', '1,0']));
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map();

    await persistence.save(TEST_SEED, 25, sectors, players, alliances, buildQueue);

    const snapshot = await persistence.load();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.seed).toBe(TEST_SEED);
    expect(snapshot!.currentTick).toBe(25);
    expect(snapshot!.sectors.length).toBeGreaterThan(0);
    expect(snapshot!.players.length).toBe(1);
  });

  it('preserves player inventory through round-trip', async () => {
    const persistence = new StatePersistence(tempDir);
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    const player = createPlayer(PUBKEY_A, ['0,0']);
    player.inventory = { CRYSTAL: 999, ORE: 500, PLASMA: 42 };
    players.set(PUBKEY_A, player);

    await persistence.save(TEST_SEED, 1, sectors, players, new Map(), new Map());
    const snapshot = await persistence.load();
    const restored = StatePersistence.deserializePlayer(snapshot!.players[0]);

    expect(restored.inventory.CRYSTAL).toBe(999);
    expect(restored.inventory.ORE).toBe(500);
    expect(restored.inventory.PLASMA).toBe(42);
  });

  it('preserves player sets through round-trip', async () => {
    const persistence = new StatePersistence(tempDir);
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    const player = createPlayer(PUBKEY_A, ['0,0', '1,1', '-1,0']);
    player.nodesOwned = new Set(['n1', 'n2', 'n3']);
    players.set(PUBKEY_A, player);

    await persistence.save(TEST_SEED, 5, sectors, players, new Map(), new Map());
    const snapshot = await persistence.load();
    const restored = StatePersistence.deserializePlayer(snapshot!.players[0]);

    expect(restored.subscribedSectors.size).toBe(3);
    expect(restored.subscribedSectors.has('0,0')).toBe(true);
    expect(restored.sectorsExplored.size).toBe(3);
    expect(restored.nodesOwned.size).toBe(3);
    expect(restored.nodesOwned.has('n1')).toBe(true);
  });

  it('preserves alliances through round-trip', async () => {
    const persistence = new StatePersistence(tempDir);
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    const alliances = new Map<string, Alliance>();
    alliances.set('a1', {
      id: 'a1',
      name: 'TestAlliance',
      members: [PUBKEY_A, PUBKEY_B],
      terms: 'mutual defense',
      formedAtTick: 10,
      expiresAtTick: 110,
    });

    await persistence.save(TEST_SEED, 20, sectors, players, alliances, new Map());
    const snapshot = await persistence.load();

    expect(snapshot!.alliances.length).toBe(1);
    expect(snapshot!.alliances[0].name).toBe('TestAlliance');
    expect(snapshot!.alliances[0].members).toEqual([PUBKEY_A, PUBKEY_B]);
    expect(snapshot!.alliances[0].expiresAtTick).toBe(110);
  });

  it('preserves build queue through round-trip', async () => {
    const persistence = new StatePersistence(tempDir);
    const sectors = generateWorld(TEST_SEED);
    const buildQueue = new Map();
    buildQueue.set('node-1', {
      nodeId: 'node-1',
      sectorKey: '0,0',
      structureType: 'refinery',
      builderPubkey: PUBKEY_A,
      ticksRemaining: 3,
      resourceCost: { CRYSTAL: 20, ORE: 10 },
    });

    await persistence.save(TEST_SEED, 15, sectors, new Map(), new Map(), buildQueue);
    const snapshot = await persistence.load();

    expect(snapshot!.buildQueue.length).toBe(1);
    expect(snapshot!.buildQueue[0].structureType).toBe('refinery');
    expect(snapshot!.buildQueue[0].ticksRemaining).toBe(3);
    expect(snapshot!.buildQueue[0].resourceCost).toEqual({ CRYSTAL: 20, ORE: 10 });
  });

  it('preserves craft queue through round-trip', async () => {
    const persistence = new StatePersistence(tempDir);
    const sectors = generateWorld(TEST_SEED);
    const craftQueue = new Map<string, CraftJob>();
    craftQueue.set('node-1:smelt-ore', {
      recipeId: 'smelt-ore',
      nodeId: 'node-1',
      sectorKey: '0,0',
      crafterPubkey: PUBKEY_A,
      ticksRemaining: 2,
    });

    await persistence.save(TEST_SEED, 30, sectors, new Map(), new Map(), new Map(), craftQueue);
    const snapshot = await persistence.load();

    expect(snapshot!.craftQueue).toBeDefined();
    expect(snapshot!.craftQueue!.length).toBe(1);
    expect(snapshot!.craftQueue![0].recipeId).toBe('smelt-ore');
    expect(snapshot!.craftQueue![0].ticksRemaining).toBe(2);
  });

  it('preserves scoring counters through round-trip', async () => {
    const persistence = new StatePersistence(tempDir);
    const sectors = generateWorld(TEST_SEED);
    const coBuilds = new Map<string, number>([[PUBKEY_A, 5]]);
    const transfers = new Map<string, number>([[PUBKEY_B, 3]]);
    const visitors = new Set(['a:0,0', 'b:1,1']);
    const firstEntrant = new Map([['0,0', PUBKEY_A], ['1,1', PUBKEY_B]]);

    await persistence.save(
      TEST_SEED, 50, sectors, new Map(), new Map(), new Map(),
      new Map(), coBuilds, transfers, visitors, firstEntrant,
    );
    const snapshot = await persistence.load();

    expect(snapshot!.coBuildsCount).toEqual({ [PUBKEY_A]: 5 });
    expect(snapshot!.resourceTransfersCount).toEqual({ [PUBKEY_B]: 3 });
    expect(snapshot!.firstSectorVisitors).toContain('a:0,0');
    expect(snapshot!.sectorFirstEntrant).toEqual({ '0,0': PUBKEY_A, '1,1': PUBKEY_B });
  });

  it('ScoreManager restores correctly from persistence snapshot', async () => {
    const persistence = new StatePersistence(tempDir);
    const sectors = generateWorld(TEST_SEED);
    const coBuilds = new Map<string, number>([[PUBKEY_A, 7]]);
    const transfers = new Map<string, number>([[PUBKEY_A, 4]]);
    const visitors = new Set([`${PUBKEY_A}:0,0`]);
    const firstEntrant = new Map([['0,0', PUBKEY_A]]);

    await persistence.save(
      TEST_SEED, 100, sectors, new Map(), new Map(), new Map(),
      new Map(), coBuilds, transfers, visitors, firstEntrant,
    );
    const snapshot = await persistence.load();

    const sm = new ScoreManager();
    sm.restore(snapshot!);

    expect(sm.getCoBuilds(PUBKEY_A)).toBe(7);
    expect(sm.getResourceTransfers(PUBKEY_A)).toBe(4);
    expect(sm.isFirstEntrant(PUBKEY_A, '0,0')).toBe(true);
    expect(sm.countFirstSectorEntries(PUBKEY_A)).toBe(1);
  });

  it('returns null when no snapshot file exists', async () => {
    const persistence = new StatePersistence(join(tempDir, 'nonexistent'));
    const snapshot = await persistence.load();
    expect(snapshot).toBeNull();
  });

  it('preserves sector node state through round-trip', async () => {
    const persistence = new StatePersistence(tempDir);
    const sectors = generateWorld(TEST_SEED);

    // Modify a node's state
    const sector = sectors.values().next().value!;
    const node = sector.nodes[0];
    node.owner = PUBKEY_A;
    node.challenge = null;
    node.structures.push({ type: 'extractor', buildProgress: 100, level: 2, health: 80 });

    await persistence.save(TEST_SEED, 10, sectors, new Map(), new Map(), new Map());
    const snapshot = await persistence.load();

    const restoredSector = snapshot!.sectors.find(s => s.nodes.some(n => n.nodeId === node.nodeId));
    expect(restoredSector).toBeDefined();
    const restoredNode = restoredSector!.nodes.find(n => n.nodeId === node.nodeId)!;
    expect(restoredNode.owner).toBe(PUBKEY_A);
    expect(restoredNode.challenge).toBeNull();
    expect(restoredNode.structures.length).toBe(1);
    expect(restoredNode.structures[0].level).toBe(2);
    expect(restoredNode.structures[0].health).toBe(80);
  });

  it('multiple players survive round-trip', async () => {
    const persistence = new StatePersistence(tempDir);
    const sectors = generateWorld(TEST_SEED);
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, createPlayer(PUBKEY_A, ['0,0']));
    players.set(PUBKEY_B, createPlayer(PUBKEY_B, ['1,1']));

    await persistence.save(TEST_SEED, 5, sectors, players, new Map(), new Map());
    const snapshot = await persistence.load();

    expect(snapshot!.players.length).toBe(2);
    const pA = snapshot!.players.find(p => p.pubkeyHex === PUBKEY_A)!;
    const pB = snapshot!.players.find(p => p.pubkeyHex === PUBKEY_B)!;
    expect(pA).toBeDefined();
    expect(pB).toBeDefined();
    expect(StatePersistence.deserializePlayer(pA).subscribedSectors.has('0,0')).toBe(true);
    expect(StatePersistence.deserializePlayer(pB).subscribedSectors.has('1,1')).toBe(true);
  });
});
