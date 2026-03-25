/**
 * Edge case tests for crash recovery scenarios (session 18).
 *
 * Tests the StatePersistence save/load cycle with complex game states,
 * covering scenarios like mid-tick state, large inventories, edge-case
 * alliance configurations, and build/craft queue integrity.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StatePersistence, type GameSnapshot } from '../src/host/state-persistence.js';
import type { SectorState, PlayerState, Alliance, ResourceInventory, CraftJob } from '../src/shared/types.js';

let tempDir: string;
let persistence: StatePersistence;

function makeSector(key: string, x: number, y: number): SectorState {
  return {
    coords: { x, y },
    nodes: [
      { nodeId: `${key}-node-0`, resource: 'CRYSTAL', owner: null, challengeType: 'hash-preimage', challengeDifficulty: 18, productionRate: 0, structures: [] },
      { nodeId: `${key}-node-1`, resource: 'ORE', owner: null, challengeType: 'optimization', challengeDifficulty: 18, productionRate: 0, structures: [] },
    ],
    terrain: 'plains',
    adjacentSectors: [],
    activeEvent: null,
  };
}

function makePlayer(pubkey: string, tick: number): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: 'peer-' + pubkey.slice(0, 8),
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 25 },
    subscribedSectors: new Set(['0,0']),
    lastSeenTick: tick,
    joinedTick: 0,
    sectorsExplored: new Set(['0,0', '1,0']),
    nodesOwned: new Set([`0,0-node-0`]),
  };
}

const PUBKEY_A = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);
const PUBKEY_C = 'c'.repeat(64);

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'drift-crash-'));
  persistence = new StatePersistence(tempDir);
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Save + load round-trips for complex state
// ---------------------------------------------------------------------------

describe('crash recovery - complex state round-trips', () => {
  it('preserves multi-player state with claimed nodes and structures', async () => {
    const sectors = new Map<string, SectorState>();
    const sector = makeSector('0,0', 0, 0);
    sector.nodes[0].owner = PUBKEY_A;
    sector.nodes[0].productionRate = 5;
    sector.nodes[0].structures = [
      { type: 'extractor', level: 2, buildProgress: 100, health: 80, maxHealth: 100 },
    ];
    sector.nodes[1].owner = PUBKEY_B;
    sector.nodes[1].structures = [
      { type: 'wall', level: 1, buildProgress: 100, health: 100, maxHealth: 100 },
    ];
    sectors.set('0,0', sector);

    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, 10));
    players.set(PUBKEY_B, makePlayer(PUBKEY_B, 10));

    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map();
    const craftQueue = new Map<string, CraftJob>();
    const coBuilds = new Map([[PUBKEY_A, 3]]);
    const transfers = new Map([[PUBKEY_B, 2]]);

    const saved = await persistence.save(
      'test-seed', 10, sectors, players, alliances,
      buildQueue, craftQueue, coBuilds, transfers,
    );
    expect(saved).toBe(true);

    const loaded = await persistence.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.currentTick).toBe(10);
    expect(loaded!.players).toHaveLength(2);
    expect(loaded!.sectors).toHaveLength(1);
    expect(loaded!.sectors[0].nodes[0].owner).toBe(PUBKEY_A);
    expect(loaded!.sectors[0].nodes[0].structures).toHaveLength(1);
    expect(loaded!.sectors[0].nodes[0].structures[0].level).toBe(2);
    expect(loaded!.sectors[0].nodes[1].owner).toBe(PUBKEY_B);
  });

  it('preserves build queue entries across save/load', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector('0,0', 0, 0));

    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, 5));

    const buildQueue = new Map<string, { nodeId: string; sectorKey: string; structureType: string; builderPubkey: string; ticksRemaining: number; resourceCost: ResourceInventory }>();
    buildQueue.set('0,0-node-0', {
      nodeId: '0,0-node-0',
      sectorKey: '0,0',
      structureType: 'refinery',
      builderPubkey: PUBKEY_A,
      ticksRemaining: 3,
      resourceCost: { CRYSTAL: 20, ORE: 10, PLASMA: 0 },
    });

    const saved = await persistence.save(
      'test-seed', 5, sectors, players, new Map(), buildQueue,
    );
    expect(saved).toBe(true);

    const loaded = await persistence.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.buildQueue).toHaveLength(1);
    expect(loaded!.buildQueue[0].structureType).toBe('refinery');
    expect(loaded!.buildQueue[0].ticksRemaining).toBe(3);
  });

  it('preserves craft queue entries across save/load', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector('0,0', 0, 0));

    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, 8));

    const craftQueue = new Map<string, CraftJob>();
    craftQueue.set('craft-1', {
      recipeId: 'smelt-ore',
      nodeId: '0,0-node-0',
      sectorKey: '0,0',
      crafterPubkey: PUBKEY_A,
      ticksRemaining: 2,
    });

    const saved = await persistence.save(
      'test-seed', 8, sectors, players, new Map(), new Map(), craftQueue,
    );
    expect(saved).toBe(true);

    const loaded = await persistence.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.craftQueue).toHaveLength(1);
    expect(loaded!.craftQueue![0].recipeId).toBe('smelt-ore');
    expect(loaded!.craftQueue![0].ticksRemaining).toBe(2);
  });

  it('preserves alliance data across save/load', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector('0,0', 0, 0));

    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, 15));
    players.set(PUBKEY_B, makePlayer(PUBKEY_B, 15));

    const alliances = new Map<string, Alliance>();
    alliances.set('alliance-1', {
      id: 'alliance-1',
      name: 'TestAlliance',
      members: [PUBKEY_A, PUBKEY_B],
      terms: { shareResources: true, shareTerritoryVision: true, nonAggression: true },
      formedAtTick: 5,
      expiresAtTick: 105,
    });

    const saved = await persistence.save(
      'test-seed', 15, sectors, players, alliances, new Map(),
    );
    expect(saved).toBe(true);

    const loaded = await persistence.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.alliances).toHaveLength(1);
    expect(loaded!.alliances[0].name).toBe('TestAlliance');
    expect(loaded!.alliances[0].members).toEqual([PUBKEY_A, PUBKEY_B]);
    expect(loaded!.alliances[0].expiresAtTick).toBe(105);
  });

  it('preserves scoring counters across save/load', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector('0,0', 0, 0));

    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, 20));

    const coBuilds = new Map<string, number>([[PUBKEY_A, 5]]);
    const transfers = new Map<string, number>([[PUBKEY_A, 10]]);
    const firstVisitors = new Set([`${PUBKEY_A}:0,0`, `${PUBKEY_A}:1,0`]);
    const firstEntrant = new Map([['0,0', PUBKEY_A], ['1,0', PUBKEY_A]]);

    const saved = await persistence.save(
      'test-seed', 20, sectors, players, new Map(), new Map(),
      new Map(), coBuilds, transfers, firstVisitors, firstEntrant,
    );
    expect(saved).toBe(true);

    const loaded = await persistence.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.coBuildsCount).toEqual({ [PUBKEY_A]: 5 });
    expect(loaded!.resourceTransfersCount).toEqual({ [PUBKEY_A]: 10 });
    expect(loaded!.firstSectorVisitors).toContain(`${PUBKEY_A}:0,0`);
    expect(loaded!.sectorFirstEntrant).toEqual({ '0,0': PUBKEY_A, '1,0': PUBKEY_A });
  });
});

// ---------------------------------------------------------------------------
// Corruption and edge cases
// ---------------------------------------------------------------------------

describe('crash recovery - corruption handling', () => {
  it('returns null for truncated JSON', async () => {
    const filePath = join(tempDir, 'game-state.json');
    await writeFile(filePath, '{"seed":"abc","currentTick":5,"timestamp":12345');
    const loaded = await persistence.load();
    expect(loaded).toBeNull();
  });

  it('returns null for empty file', async () => {
    const filePath = join(tempDir, 'game-state.json');
    await writeFile(filePath, '');
    const loaded = await persistence.load();
    expect(loaded).toBeNull();
  });

  it('returns null for valid JSON but wrong structure', async () => {
    const filePath = join(tempDir, 'game-state.json');
    await writeFile(filePath, JSON.stringify({ wrong: 'structure' }));
    const loaded = await persistence.load();
    expect(loaded).toBeNull();
  });

  it('returns null when sectors is a string instead of array', async () => {
    const filePath = join(tempDir, 'game-state.json');
    await writeFile(filePath, JSON.stringify({
      version: 1,
      seed: 'test',
      currentTick: 0,
      timestamp: Date.now(),
      sectors: 'not-an-array',
      players: [],
      alliances: [],
      buildQueue: [],
    }));
    const loaded = await persistence.load();
    expect(loaded).toBeNull();
  });

  it('returns null when player has invalid pubkey format', async () => {
    const filePath = join(tempDir, 'game-state.json');
    await writeFile(filePath, JSON.stringify({
      version: 1,
      seed: 'test',
      currentTick: 0,
      timestamp: Date.now(),
      sectors: [],
      players: [{ pubkeyHex: 'too-short', peerId: 'p', inventory: {}, subscribedSectors: [], lastSeenTick: 0, joinedTick: 0, sectorsExplored: [], nodesOwned: [] }],
      alliances: [],
      buildQueue: [],
    }));
    const loaded = await persistence.load();
    expect(loaded).toBeNull();
  });

  it('returns null for binary garbage', async () => {
    const filePath = join(tempDir, 'game-state.json');
    const garbage = Buffer.from([0x00, 0xff, 0xfe, 0x01, 0x80, 0x7f]);
    await writeFile(filePath, garbage);
    const loaded = await persistence.load();
    expect(loaded).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Seed mismatch handling
// ---------------------------------------------------------------------------

describe('crash recovery - seed mismatch', () => {
  it('load returns snapshot regardless of seed (host checks seed)', async () => {
    // The persistence layer loads any valid snapshot.
    // The host (DriftHost.start()) checks if snapshot.seed === this.seed.
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector('0,0', 0, 0));
    const players = new Map<string, PlayerState>();

    await persistence.save('seed-alpha', 5, sectors, players, new Map(), new Map());

    const loaded = await persistence.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.seed).toBe('seed-alpha');
    // Host would compare: if (snapshot.seed !== this.seed) => fresh start
    // The persistence layer itself doesn't filter by seed
  });
});

// ---------------------------------------------------------------------------
// Multiple save cycles (overwrite behavior)
// ---------------------------------------------------------------------------

describe('crash recovery - multiple saves', () => {
  it('latest save overwrites previous', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector('0,0', 0, 0));
    const players = new Map<string, PlayerState>();
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map();

    await persistence.save('test-seed', 5, sectors, players, alliances, buildQueue);
    await persistence.save('test-seed', 10, sectors, players, alliances, buildQueue);
    await persistence.save('test-seed', 15, sectors, players, alliances, buildQueue);

    const loaded = await persistence.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.currentTick).toBe(15);
  });

  it('player count can change between saves', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector('0,0', 0, 0));
    const alliances = new Map<string, Alliance>();
    const buildQueue = new Map();

    // Save with 1 player
    const players1 = new Map<string, PlayerState>();
    players1.set(PUBKEY_A, makePlayer(PUBKEY_A, 5));
    await persistence.save('test-seed', 5, sectors, players1, alliances, buildQueue);

    // Save with 3 players
    const players3 = new Map<string, PlayerState>();
    players3.set(PUBKEY_A, makePlayer(PUBKEY_A, 10));
    players3.set(PUBKEY_B, makePlayer(PUBKEY_B, 10));
    players3.set(PUBKEY_C, makePlayer(PUBKEY_C, 10));
    await persistence.save('test-seed', 10, sectors, players3, alliances, buildQueue);

    const loaded = await persistence.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.players).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// Large state handling
// ---------------------------------------------------------------------------

describe('crash recovery - large state', () => {
  it('handles many sectors (50+)', async () => {
    const sectors = new Map<string, SectorState>();
    for (let x = -5; x <= 5; x++) {
      for (let y = -5; y <= 5; y++) {
        const key = `${x},${y}`;
        sectors.set(key, makeSector(key, x, y));
      }
    }
    // 121 sectors
    expect(sectors.size).toBe(121);

    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, 100));

    await persistence.save('test-seed', 100, sectors, players, new Map(), new Map());

    const loaded = await persistence.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.sectors).toHaveLength(121);
  });

  it('handles player with maximum resource balance', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector('0,0', 0, 0));

    const player = makePlayer(PUBKEY_A, 50);
    player.inventory = { CRYSTAL: 10000, ORE: 10000, PLASMA: 10000 };
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, player);

    await persistence.save('test-seed', 50, sectors, players, new Map(), new Map());

    const loaded = await persistence.load();
    expect(loaded).not.toBeNull();
    const p = loaded!.players.find(p => p.pubkeyHex === PUBKEY_A);
    expect(p).toBeDefined();
    expect(p!.inventory.CRYSTAL).toBe(10000);
    expect(p!.inventory.ORE).toBe(10000);
    expect(p!.inventory.PLASMA).toBe(10000);
  });
});

// ---------------------------------------------------------------------------
// Player state deserialization
// ---------------------------------------------------------------------------

describe('crash recovery - player state integrity', () => {
  it('preserves Set fields as arrays in snapshot', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector('0,0', 0, 0));

    const player = makePlayer(PUBKEY_A, 10);
    player.subscribedSectors = new Set(['0,0', '1,0', '-1,0']);
    player.sectorsExplored = new Set(['0,0', '1,0', '-1,0', '0,1']);
    player.nodesOwned = new Set(['0,0-node-0', '1,0-node-1']);

    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, player);

    await persistence.save('test-seed', 10, sectors, players, new Map(), new Map());

    const raw = JSON.parse(await readFile(join(tempDir, 'game-state.json'), 'utf-8'));
    const savedPlayer = raw.players[0];

    // Verify Sets are serialized as arrays
    expect(Array.isArray(savedPlayer.subscribedSectors)).toBe(true);
    expect(savedPlayer.subscribedSectors).toHaveLength(3);
    expect(Array.isArray(savedPlayer.sectorsExplored)).toBe(true);
    expect(savedPlayer.sectorsExplored).toHaveLength(4);
    expect(Array.isArray(savedPlayer.nodesOwned)).toBe(true);
    expect(savedPlayer.nodesOwned).toHaveLength(2);
  });

  it('deserializePlayer converts arrays back to Sets', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector('0,0', 0, 0));

    const player = makePlayer(PUBKEY_A, 10);
    player.subscribedSectors = new Set(['0,0', '1,0']);
    player.sectorsExplored = new Set(['0,0', '1,0']);
    player.nodesOwned = new Set(['0,0-node-0']);

    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, player);

    await persistence.save('test-seed', 10, sectors, players, new Map(), new Map());

    // Load and use deserializePlayer
    const snapshot = await persistence.load();
    expect(snapshot).not.toBeNull();
    const deserialized = StatePersistence.deserializePlayer(snapshot!.players[0]);
    expect(deserialized.subscribedSectors).toBeInstanceOf(Set);
    expect(deserialized.sectorsExplored).toBeInstanceOf(Set);
    expect(deserialized.nodesOwned).toBeInstanceOf(Set);
    expect(deserialized.subscribedSectors.size).toBe(2);
    expect(deserialized.sectorsExplored.size).toBe(2);
    expect(deserialized.nodesOwned.size).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Sector state with active events
// ---------------------------------------------------------------------------

describe('crash recovery - sector events', () => {
  it('preserves active sector event across save/load', async () => {
    const sectors = new Map<string, SectorState>();
    const sector = makeSector('0,0', 0, 0);
    sector.activeEvent = {
      type: 'storm',
      remainingTicks: 3,
      affectedNodeIds: ['0,0-node-0'],
    };
    sectors.set('0,0', sector);

    await persistence.save('test-seed', 10, sectors, new Map(), new Map(), new Map());

    const loaded = await persistence.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.sectors[0].activeEvent).not.toBeNull();
    expect(loaded!.sectors[0].activeEvent!.type).toBe('storm');
    expect(loaded!.sectors[0].activeEvent!.remainingTicks).toBe(3);
  });

  it('preserves null activeEvent', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector('0,0', 0, 0));

    await persistence.save('test-seed', 10, sectors, new Map(), new Map(), new Map());

    const loaded = await persistence.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.sectors[0].activeEvent).toBeNull();
  });
});
