/**
 * Comprehensive game state serialization and deserialization roundtrip tests.
 *
 * Targets the full breadth of GameSnapshot fields: complex multi-player states,
 * scoring counters, craft queues, alliance term variants, sector events, build
 * queue diversity, and backward-compatibility with missing optional fields.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StatePersistence, type GameSnapshot } from '../src/host/state-persistence.js';
import type {
  PlayerState,
  SectorState,
  Alliance,
  AllianceTerms,
  NodeState,
  Structure,
  CraftJob,
  ResourceInventory,
  SectorEvent,
} from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SEED = 'cafebabecafebabecafebabecafebabecafebabecafebabecafebabecafebabe';

function pubkey(char: string): string {
  return char.repeat(64);
}

const PK_A = pubkey('a');
const PK_B = pubkey('b');
const PK_C = pubkey('c');

// ---------------------------------------------------------------------------
// Factories
// ---------------------------------------------------------------------------

function makeNode(index: number, owner: string | null = null): NodeState {
  return {
    nodeId: `n-0.0.${index}`,
    owner,
    resource: 'CRYSTAL',
    productionRate: 2,
    structures: owner !== null
      ? [{ type: 'extractor', level: 1, health: 100, buildProgress: 100 }]
      : [],
    challenge: owner === null
      ? { type: 'hash-preimage', difficulty: 18, target: '0'.repeat(64), seed: `seed-${index}` }
      : null,
  };
}

function makeSector(x: number, y: number, nodes: NodeState[] = [], activeEvent?: SectorEvent | null): SectorState {
  return {
    coords: { x, y },
    nodes: nodes.length > 0 ? nodes : [makeNode(0), makeNode(1)],
    terrain: 'plains',
    adjacentSectors: [{ x: x + 1, y }, { x, y: y + 1 }],
    activeEvent: activeEvent ?? null,
  };
}

function makePlayer(pk: string, opts: Partial<{
  sectors: string[];
  nodesOwned: string[];
  crystal: number;
  ore: number;
  plasma: number;
  lastSeenTick: number;
  joinedTick: number;
}> = {}): PlayerState {
  return {
    pubkeyHex: pk,
    peerId: `peer-${pk.slice(0, 8)}`,
    inventory: {
      CRYSTAL: opts.crystal ?? 0,
      ORE: opts.ore ?? 0,
      PLASMA: opts.plasma ?? 0,
    },
    subscribedSectors: new Set(opts.sectors ?? []),
    lastSeenTick: opts.lastSeenTick ?? 1,
    joinedTick: opts.joinedTick ?? 0,
    sectorsExplored: new Set(opts.sectors ?? []),
    nodesOwned: new Set(opts.nodesOwned ?? []),
  };
}

function makeAlliance(id: string, members: string[], terms: AllianceTerms): Alliance {
  return {
    id,
    name: `Alliance-${id}`,
    members,
    terms,
    formedAtTick: 5,
    expiresAtTick: 105,
  };
}

function fullTerms(): AllianceTerms {
  return { resourceSharing: true, coBuildEnabled: true, mutualDefense: true, duration: 100 };
}

function minimalTerms(): AllianceTerms {
  return { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 0 };
}

function makeCraftJob(key: string, nodeId: string, sectorKey: string, crafter: string, ticksRemaining: number, recipeId = 'smelt-ore'): [string, CraftJob] {
  return [key, { recipeId, nodeId, sectorKey, crafterPubkey: crafter, ticksRemaining }];
}

function makeBuildEntry(nodeId: string, sectorKey: string, type: string, builder: string, ticks: number, cost: ResourceInventory) {
  return { nodeId, sectorKey, structureType: type, builderPubkey: builder, ticksRemaining: ticks, resourceCost: cost };
}

// ---------------------------------------------------------------------------
// Test setup
// ---------------------------------------------------------------------------

let tempDir: string;
let persistence: StatePersistence;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'drift-roundtrip-'));
  persistence = new StatePersistence(tempDir);
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('game-state-roundtrip', () => {

  it('full complex state roundtrip with multiple players, alliances, builds, crafts, and scores', async () => {
    // Arrange
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector(0, 0, [makeNode(0, PK_A), makeNode(1, PK_B), makeNode(2)]));
    sectors.set('1,0', makeSector(1, 0, [makeNode(0, PK_C), makeNode(1)]));
    sectors.set('-1,0', makeSector(-1, 0));

    const players = new Map<string, PlayerState>([
      [PK_A, makePlayer(PK_A, { sectors: ['0,0', '1,0'], nodesOwned: ['n-0.0.0'], crystal: 200, ore: 50 })],
      [PK_B, makePlayer(PK_B, { sectors: ['0,0'], nodesOwned: ['n-0.0.1'], crystal: 100, plasma: 10 })],
      [PK_C, makePlayer(PK_C, { sectors: ['1,0'], nodesOwned: ['n-1.0.0'], ore: 75, joinedTick: 3 })],
    ]);

    const alliances = new Map<string, Alliance>([
      ['al-1', makeAlliance('al-1', [PK_A, PK_B], fullTerms())],
    ]);

    const buildQueue = new Map<string, ReturnType<typeof makeBuildEntry>>();
    buildQueue.set('n-0.0.2', makeBuildEntry('n-0.0.2', '0,0', 'extractor', PK_A, 2, { CRYSTAL: 10 }));
    buildQueue.set('n-1.0.1', makeBuildEntry('n-1.0.1', '1,0', 'refinery', PK_C, 5, { CRYSTAL: 30, ORE: 15 }));

    const craftQueue = new Map<string, CraftJob>([
      makeCraftJob('n-0.0.0:smelt-ore', 'n-0.0.0', '0,0', PK_A, 3),
      makeCraftJob('n-1.0.0:smelt-ore', 'n-1.0.0', '1,0', PK_C, 1),
    ]);

    const coBuildsCount = new Map([[PK_A, 4], [PK_B, 2]]);
    const resourceTransfersCount = new Map([[PK_B, 6], [PK_C, 1]]);
    const firstSectorVisitors = new Set([`${PK_A}:0,0`, `${PK_B}:0,0`, `${PK_C}:1,0`]);
    const sectorFirstEntrant = new Map([['0,0', PK_A], ['1,0', PK_C]]);

    // Act
    await persistence.save(
      SEED, 75, sectors, players, alliances, buildQueue,
      craftQueue, coBuildsCount, resourceTransfersCount,
      firstSectorVisitors, sectorFirstEntrant,
    );
    const snap = await persistence.load();

    // Assert - snapshot metadata
    expect(snap).not.toBeNull();
    expect(snap!.version).toBe(1);
    expect(snap!.seed).toBe(SEED);
    expect(snap!.currentTick).toBe(75);

    // Assert - sector count and content
    expect(snap!.sectors.length).toBe(3);
    const s00 = snap!.sectors.find(s => s.key === '0,0')!;
    expect(s00).toBeDefined();
    expect(s00.nodes.length).toBe(3);
    expect(s00.nodes.find(n => n.nodeId === 'n-0.0.0')!.owner).toBe(PK_A);

    // Assert - all three players restored
    expect(snap!.players.length).toBe(3);
    const spA = snap!.players.find(p => p.pubkeyHex === PK_A)!;
    expect(spA.inventory.CRYSTAL).toBe(200);
    expect(spA.subscribedSectors).toContain('0,0');
    expect(spA.subscribedSectors).toContain('1,0');

    // Assert - deserialized player has proper Sets
    const pA = StatePersistence.deserializePlayer(spA);
    expect(pA.subscribedSectors).toBeInstanceOf(Set);
    expect(pA.subscribedSectors.has('0,0')).toBe(true);
    expect(pA.nodesOwned.has('n-0.0.0')).toBe(true);

    // Assert - alliance
    expect(snap!.alliances.length).toBe(1);
    expect(snap!.alliances[0].members).toContain(PK_A);
    expect(snap!.alliances[0].members).toContain(PK_B);

    // Assert - build queue
    expect(snap!.buildQueue.length).toBe(2);
    const bq = snap!.buildQueue.find(b => b.nodeId === 'n-0.0.2')!;
    expect(bq.structureType).toBe('extractor');
    expect(bq.ticksRemaining).toBe(2);

    // Assert - craft queue
    expect(snap!.craftQueue!.length).toBe(2);

    // Assert - scoring fields
    expect(snap!.coBuildsCount).toEqual({ [PK_A]: 4, [PK_B]: 2 });
    expect(snap!.resourceTransfersCount).toEqual({ [PK_B]: 6, [PK_C]: 1 });
    expect(snap!.firstSectorVisitors).toHaveLength(3);
    expect(snap!.sectorFirstEntrant).toEqual({ '0,0': PK_A, '1,0': PK_C });
  });

  it('score persistence: coBuildsCount, resourceTransfersCount, firstSectorVisitors, sectorFirstEntrant all round-trip correctly', async () => {
    const coBuildsCount = new Map([[PK_A, 10], [PK_B, 3], [PK_C, 7]]);
    const resourceTransfersCount = new Map([[PK_A, 2], [PK_C, 15]]);
    const firstSectorVisitors = new Set([
      `${PK_A}:0,0`, `${PK_A}:1,0`, `${PK_B}:0,0`, `${PK_C}:-1,0`,
    ]);
    const sectorFirstEntrant = new Map([
      ['0,0', PK_A], ['1,0', PK_A], ['-1,0', PK_C],
    ]);

    await persistence.save(
      SEED, 50, new Map(), new Map(), new Map(), new Map(),
      undefined, coBuildsCount, resourceTransfersCount,
      firstSectorVisitors, sectorFirstEntrant,
    );
    const snap = await persistence.load();

    expect(snap!.coBuildsCount![PK_A]).toBe(10);
    expect(snap!.coBuildsCount![PK_B]).toBe(3);
    expect(snap!.coBuildsCount![PK_C]).toBe(7);

    expect(snap!.resourceTransfersCount![PK_A]).toBe(2);
    expect(snap!.resourceTransfersCount![PK_C]).toBe(15);
    expect(snap!.resourceTransfersCount![PK_B]).toBeUndefined();

    expect(snap!.firstSectorVisitors).toHaveLength(4);
    expect(snap!.firstSectorVisitors).toContain(`${PK_A}:0,0`);
    expect(snap!.firstSectorVisitors).toContain(`${PK_C}:-1,0`);

    expect(snap!.sectorFirstEntrant!['0,0']).toBe(PK_A);
    expect(snap!.sectorFirstEntrant!['1,0']).toBe(PK_A);
    expect(snap!.sectorFirstEntrant!['-1,0']).toBe(PK_C);
  });

  it('craft queue: multiple jobs with different recipes, nodes, sectors, and ticks remaining', async () => {
    const craftQueue = new Map<string, CraftJob>([
      makeCraftJob('n-0.0.0:smelt-ore', 'n-0.0.0', '0,0', PK_A, 1),
      makeCraftJob('n-1.0.0:refine-plasma', 'n-1.0.0', '1,0', PK_B, 4, 'refine-plasma'),
      makeCraftJob('n-0.0.1:smelt-ore', 'n-0.0.1', '0,0', PK_C, 2),
    ]);

    await persistence.save(SEED, 20, new Map(), new Map(), new Map(), new Map(), craftQueue);
    const snap = await persistence.load();

    expect(snap!.craftQueue).toBeDefined();
    expect(snap!.craftQueue!.length).toBe(3);

    const job1 = snap!.craftQueue!.find(c => c.key === 'n-0.0.0:smelt-ore')!;
    expect(job1.recipeId).toBe('smelt-ore');
    expect(job1.nodeId).toBe('n-0.0.0');
    expect(job1.sectorKey).toBe('0,0');
    expect(job1.crafterPubkey).toBe(PK_A);
    expect(job1.ticksRemaining).toBe(1);

    const job2 = snap!.craftQueue!.find(c => c.key === 'n-1.0.0:refine-plasma')!;
    expect(job2.recipeId).toBe('refine-plasma');
    expect(job2.crafterPubkey).toBe(PK_B);
    expect(job2.ticksRemaining).toBe(4);
  });

  it('alliance terms roundtrip: all-enabled terms vs all-disabled terms', async () => {
    const alliances = new Map<string, Alliance>([
      ['al-full', makeAlliance('al-full', [PK_A, PK_B], fullTerms())],
      ['al-min', makeAlliance('al-min', [PK_B, PK_C], minimalTerms())],
    ]);

    await persistence.save(SEED, 30, new Map(), new Map(), alliances, new Map());
    const snap = await persistence.load();

    expect(snap!.alliances.length).toBe(2);

    const full = snap!.alliances.find(a => a.id === 'al-full')!;
    expect(full.terms.resourceSharing).toBe(true);
    expect(full.terms.coBuildEnabled).toBe(true);
    expect(full.terms.mutualDefense).toBe(true);
    expect(full.terms.duration).toBe(100);

    const min = snap!.alliances.find(a => a.id === 'al-min')!;
    expect(min.terms.resourceSharing).toBe(false);
    expect(min.terms.coBuildEnabled).toBe(false);
    expect(min.terms.mutualDefense).toBe(false);
    expect(min.terms.duration).toBe(0);
  });

  it('player with empty sets survives roundtrip and deserializes to empty Sets', async () => {
    const emptyPlayer = makePlayer(PK_A, { sectors: [], nodesOwned: [] });
    const players = new Map([[PK_A, emptyPlayer]]);

    await persistence.save(SEED, 1, new Map(), players, new Map(), new Map());
    const snap = await persistence.load();

    const sp = snap!.players[0];
    expect(sp.subscribedSectors).toHaveLength(0);
    expect(sp.sectorsExplored).toHaveLength(0);
    expect(sp.nodesOwned).toHaveLength(0);

    const restored = StatePersistence.deserializePlayer(sp);
    expect(restored.subscribedSectors).toBeInstanceOf(Set);
    expect(restored.subscribedSectors.size).toBe(0);
    expect(restored.sectorsExplored).toBeInstanceOf(Set);
    expect(restored.sectorsExplored.size).toBe(0);
    expect(restored.nodesOwned).toBeInstanceOf(Set);
    expect(restored.nodesOwned.size).toBe(0);
  });

  it('player with populated sets survives roundtrip and deserializes with correct membership', async () => {
    const sectorKeys = ['0,0', '1,0', '-1,0', '0,1', '1,1'];
    const nodeIds = ['n-0.0.0', 'n-0.0.1', 'n-1.0.0', 'n-0.1.0'];
    const player = makePlayer(PK_A, { sectors: sectorKeys, nodesOwned: nodeIds, crystal: 500 });
    const players = new Map([[PK_A, player]]);

    await persistence.save(SEED, 40, new Map(), players, new Map(), new Map());
    const snap = await persistence.load();
    const restored = StatePersistence.deserializePlayer(snap!.players[0]);

    expect(restored.subscribedSectors.size).toBe(5);
    for (const key of sectorKeys) {
      expect(restored.subscribedSectors.has(key)).toBe(true);
    }
    expect(restored.nodesOwned.size).toBe(4);
    for (const nodeId of nodeIds) {
      expect(restored.nodesOwned.has(nodeId)).toBe(true);
    }
    expect(restored.inventory.CRYSTAL).toBe(500);
  });

  it('sector with active storm event roundtrips with all event fields intact', async () => {
    const stormEvent: SectorEvent = {
      type: 'storm',
      startTick: 10,
      ticksRemaining: 3,
      data: { damagePerTick: 5, affectedNodeIds: ['n-0.0.0'] },
    };
    const sectors = new Map<string, SectorState>([
      ['0,0', makeSector(0, 0, [makeNode(0), makeNode(1)], stormEvent)],
      ['1,0', makeSector(1, 0)],
    ]);

    await persistence.save(SEED, 12, sectors, new Map(), new Map(), new Map());
    const snap = await persistence.load();

    const s00 = snap!.sectors.find(s => s.key === '0,0')!;
    expect(s00.activeEvent).not.toBeNull();
    expect(s00.activeEvent!.type).toBe('storm');
    expect(s00.activeEvent!.startTick).toBe(10);
    expect(s00.activeEvent!.ticksRemaining).toBe(3);
    expect(s00.activeEvent!.data['damagePerTick']).toBe(5);

    const s10 = snap!.sectors.find(s => s.key === '1,0')!;
    expect(s10.activeEvent).toBeNull();
  });

  it('sector with windfall event roundtrips correctly', async () => {
    const windfallEvent: SectorEvent = {
      type: 'windfall',
      startTick: 20,
      ticksRemaining: 1,
      data: { bonusMultiplier: 3, resource: 'CRYSTAL' },
    };
    const sectors = new Map<string, SectorState>([
      ['0,0', makeSector(0, 0, undefined, windfallEvent)],
    ]);

    await persistence.save(SEED, 21, sectors, new Map(), new Map(), new Map());
    const snap = await persistence.load();

    const s = snap!.sectors[0];
    expect(s.activeEvent!.type).toBe('windfall');
    expect(s.activeEvent!.ticksRemaining).toBe(1);
    expect(s.activeEvent!.data['bonusMultiplier']).toBe(3);
  });

  it('build queue with multiple structure types and varied resource costs roundtrips correctly', async () => {
    const buildQueue = new Map<string, ReturnType<typeof makeBuildEntry>>([
      ['n-0.0.0', makeBuildEntry('n-0.0.0', '0,0', 'extractor', PK_A, 1, { CRYSTAL: 10 })],
      ['n-0.0.1', makeBuildEntry('n-0.0.1', '0,0', 'refinery', PK_B, 5, { CRYSTAL: 30, ORE: 15 })],
      ['n-1.0.0', makeBuildEntry('n-1.0.0', '1,0', 'beacon', PK_C, 3, { CRYSTAL: 20, PLASMA: 5 })],
      ['n-1.0.1', makeBuildEntry('n-1.0.1', '1,0', 'wall', PK_A, 2, { ORE: 25 })],
    ]);

    await persistence.save(SEED, 15, new Map(), new Map(), new Map(), buildQueue);
    const snap = await persistence.load();

    expect(snap!.buildQueue.length).toBe(4);

    const extractor = snap!.buildQueue.find(b => b.structureType === 'extractor')!;
    expect(extractor.resourceCost).toEqual({ CRYSTAL: 10 });
    expect(extractor.ticksRemaining).toBe(1);

    const refinery = snap!.buildQueue.find(b => b.structureType === 'refinery')!;
    expect(refinery.resourceCost.CRYSTAL).toBe(30);
    expect(refinery.resourceCost.ORE).toBe(15);
    expect(refinery.builderPubkey).toBe(PK_B);

    const beacon = snap!.buildQueue.find(b => b.structureType === 'beacon')!;
    expect(beacon.resourceCost.PLASMA).toBe(5);

    const wall = snap!.buildQueue.find(b => b.structureType === 'wall')!;
    expect(wall.resourceCost).toEqual({ ORE: 25 });
    expect(wall.sectorKey).toBe('1,0');
  });

  it('large state with 50 players and many sectors roundtrips without data loss', async () => {
    // Arrange: 50 players
    const players = new Map<string, PlayerState>();
    for (let i = 0; i < 50; i++) {
      const pk = i.toString(16).padStart(2, '0').repeat(32);
      players.set(pk, makePlayer(pk, {
        sectors: [`${i},0`, `${i},1`],
        nodesOwned: [`n-${i}.0.0`],
        crystal: i * 10,
        ore: i * 5,
        lastSeenTick: 100 + i,
        joinedTick: i,
      }));
    }

    // 25 sectors
    const sectors = new Map<string, SectorState>();
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        sectors.set(`${x},${y}`, makeSector(x, y, [makeNode(0), makeNode(1), makeNode(2)]));
      }
    }

    const alliances = new Map<string, Alliance>();
    for (let i = 0; i < 5; i++) {
      const pk1 = (i * 2).toString(16).padStart(2, '0').repeat(32);
      const pk2 = (i * 2 + 1).toString(16).padStart(2, '0').repeat(32);
      alliances.set(`al-${i}`, makeAlliance(`al-${i}`, [pk1, pk2], fullTerms()));
    }

    // Act
    await persistence.save(SEED, 999, sectors, players, alliances, new Map());
    const snap = await persistence.load();

    // Assert
    expect(snap!.players.length).toBe(50);
    expect(snap!.sectors.length).toBe(25);
    expect(snap!.alliances.length).toBe(5);
    expect(snap!.currentTick).toBe(999);

    // Spot check a few players to confirm data fidelity
    const firstSerialized = snap!.players.find(p => p.lastSeenTick === 100)!;
    expect(firstSerialized).toBeDefined();
    expect(firstSerialized.inventory.CRYSTAL).toBe(0);

    const lastSerialized = snap!.players.find(p => p.lastSeenTick === 149)!;
    expect(lastSerialized).toBeDefined();
    expect(lastSerialized.inventory.CRYSTAL).toBe(490);
  });

  it('snapshot version !== 1 causes load to return null', async () => {
    // Write a snapshot with an unsupported version directly to disk
    const snapshotPath = join(tempDir, 'game-state.json');
    const badSnapshot = {
      version: 2,
      timestamp: Date.now(),
      seed: SEED,
      currentTick: 5,
      sectors: [],
      players: [],
      alliances: [],
      buildQueue: [],
    };
    await writeFile(snapshotPath, JSON.stringify(badSnapshot, null, 2), 'utf-8');

    const result = await persistence.load();
    expect(result).toBeNull();
  });

  it('snapshot with missing optional fields loads successfully (backward compatibility)', async () => {
    // Simulate an older snapshot that lacks craftQueue, coBuildsCount, etc.
    const snapshotPath = join(tempDir, 'game-state.json');
    const legacySnapshot = {
      version: 1,
      timestamp: Date.now(),
      seed: SEED,
      currentTick: 42,
      sectors: [
        {
          key: '0,0',
          coords: { x: 0, y: 0 },
          nodes: [makeNode(0)],
          terrain: 'plains',
          adjacentSectors: [],
          activeEvent: null,
        },
      ],
      players: [
        {
          pubkeyHex: PK_A,
          peerId: 'peer-a',
          inventory: { CRYSTAL: 50 },
          subscribedSectors: ['0,0'],
          lastSeenTick: 40,
          joinedTick: 0,
          sectorsExplored: ['0,0'],
          nodesOwned: [],
        },
      ],
      alliances: [],
      buildQueue: [],
      // craftQueue, coBuildsCount, resourceTransfersCount, firstSectorVisitors, sectorFirstEntrant all absent
    };
    await writeFile(snapshotPath, JSON.stringify(legacySnapshot, null, 2), 'utf-8');

    const snap = await persistence.load();

    // Must load without error
    expect(snap).not.toBeNull();
    expect(snap!.version).toBe(1);
    expect(snap!.seed).toBe(SEED);
    expect(snap!.currentTick).toBe(42);
    expect(snap!.sectors.length).toBe(1);
    expect(snap!.players.length).toBe(1);
    expect(snap!.alliances.length).toBe(0);

    // Optional fields absent or undefined -- callers must handle both
    const craftLen = snap!.craftQueue?.length ?? 0;
    expect(craftLen).toBe(0);
    expect(snap!.coBuildsCount).toBeUndefined();
    expect(snap!.resourceTransfersCount).toBeUndefined();
    expect(snap!.firstSectorVisitors).toBeUndefined();
    expect(snap!.sectorFirstEntrant).toBeUndefined();
  });

  it('sector nodes with health values and structures survive roundtrip', async () => {
    const nodes: NodeState[] = [
      {
        nodeId: 'n-0.0.0',
        owner: PK_A,
        resource: 'CRYSTAL',
        productionRate: 3,
        challenge: null,
        structures: [
          { type: 'extractor', level: 2, health: 75, buildProgress: 100 },
          { type: 'beacon', level: 1, health: 50, buildProgress: 100 },
        ],
      },
      {
        nodeId: 'n-0.0.1',
        owner: null,
        resource: 'ORE',
        productionRate: 1,
        challenge: { type: 'hash-preimage', difficulty: 20, target: '0'.repeat(64), seed: 'xyz' },
        structures: [],
      },
    ];
    const sectors = new Map<string, SectorState>([
      ['0,0', { coords: { x: 0, y: 0 }, nodes, terrain: 'volcanic', adjacentSectors: [], activeEvent: null }],
    ]);

    await persistence.save(SEED, 33, sectors, new Map(), new Map(), new Map());
    const snap = await persistence.load();

    const restoredSector = snap!.sectors.find(s => s.key === '0,0')!;
    const ownedNode = restoredSector.nodes.find(n => n.nodeId === 'n-0.0.0')!;

    expect(ownedNode.owner).toBe(PK_A);
    expect(ownedNode.challenge).toBeNull();
    expect(ownedNode.structures.length).toBe(2);
    expect(ownedNode.structures[0].type).toBe('extractor');
    expect(ownedNode.structures[0].level).toBe(2);
    expect(ownedNode.structures[0].health).toBe(75);
    expect(ownedNode.structures[0].buildProgress).toBe(100);
    expect(ownedNode.structures[1].type).toBe('beacon');
    expect(ownedNode.structures[1].health).toBe(50);

    const unclaimedNode = restoredSector.nodes.find(n => n.nodeId === 'n-0.0.1')!;
    expect(unclaimedNode.owner).toBeNull();
    expect(unclaimedNode.challenge).not.toBeNull();
    expect(unclaimedNode.challenge!.difficulty).toBe(20);
    expect(unclaimedNode.structures).toHaveLength(0);
  });

  it('rare-node sector event with data roundtrips all event fields', async () => {
    const rareNodeEvent: SectorEvent = {
      type: 'rare-node',
      startTick: 50,
      ticksRemaining: 5,
      data: { rareResource: 'PLASMA', bonusRate: 10, nodeId: 'n-0.0.0' },
    };
    const sectors = new Map<string, SectorState>([
      ['0,0', makeSector(0, 0, undefined, rareNodeEvent)],
    ]);

    await persistence.save(SEED, 52, sectors, new Map(), new Map(), new Map());
    const snap = await persistence.load();

    const s = snap!.sectors[0];
    expect(s.activeEvent!.type).toBe('rare-node');
    expect(s.activeEvent!.startTick).toBe(50);
    expect(s.activeEvent!.ticksRemaining).toBe(5);
    expect(s.activeEvent!.data['rareResource']).toBe('PLASMA');
    expect(s.activeEvent!.data['bonusRate']).toBe(10);
  });

  it('save creates the data directory recursively if it does not exist', async () => {
    const deepDir = join(tempDir, 'nested', 'game-data');
    const deepPersistence = new StatePersistence(deepDir);

    await deepPersistence.save(SEED, 1, new Map(), new Map(), new Map(), new Map());
    const snap = await deepPersistence.load();

    expect(snap).not.toBeNull();
    expect(snap!.seed).toBe(SEED);
  });

  it('overwriting snapshot replaces all fields including scoring counters', async () => {
    // First save: tick 10, player A has 2 co-builds
    const coBuilds1 = new Map([[PK_A, 2]]);
    await persistence.save(SEED, 10, new Map(), new Map(), new Map(), new Map(),
      undefined, coBuilds1);

    // Second save: tick 20, player A has 8 co-builds, player B also present
    const coBuilds2 = new Map([[PK_A, 8], [PK_B, 3]]);
    const players2 = new Map([[PK_B, makePlayer(PK_B, { crystal: 300 })]]);
    await persistence.save(SEED, 20, new Map(), players2, new Map(), new Map(),
      undefined, coBuilds2);

    const snap = await persistence.load();
    expect(snap!.currentTick).toBe(20);
    expect(snap!.coBuildsCount![PK_A]).toBe(8);
    expect(snap!.coBuildsCount![PK_B]).toBe(3);
    expect(snap!.players.length).toBe(1);
    expect(snap!.players[0].pubkeyHex).toBe(PK_B);
  });

  it('alliance expiry tick and formation tick roundtrip exactly', async () => {
    const alliances = new Map<string, Alliance>([
      ['al-timed', {
        id: 'al-timed',
        name: 'Timed Alliance',
        members: [PK_A, PK_B, PK_C],
        terms: { resourceSharing: true, coBuildEnabled: false, mutualDefense: true, duration: 50 },
        formedAtTick: 77,
        expiresAtTick: 127,
      }],
      ['al-indefinite', {
        id: 'al-indefinite',
        name: 'Indefinite Alliance',
        members: [PK_A, PK_C],
        terms: { resourceSharing: false, coBuildEnabled: true, mutualDefense: false, duration: 0 },
        formedAtTick: 1,
        expiresAtTick: 0, // 0 = no expiry
      }],
    ]);

    await persistence.save(SEED, 80, new Map(), new Map(), alliances, new Map());
    const snap = await persistence.load();

    const timed = snap!.alliances.find(a => a.id === 'al-timed')!;
    expect(timed.formedAtTick).toBe(77);
    expect(timed.expiresAtTick).toBe(127);
    expect(timed.members).toHaveLength(3);
    expect(timed.members).toContain(PK_C);

    const indefinite = snap!.alliances.find(a => a.id === 'al-indefinite')!;
    expect(indefinite.expiresAtTick).toBe(0);
    expect(indefinite.terms.duration).toBe(0);
  });

  it('sector terrain types are preserved across all valid terrain values', async () => {
    const terrainTypes = ['plains', 'volcanic', 'crystalline', 'barren'] as const;
    const sectors = new Map<string, SectorState>();
    terrainTypes.forEach((terrain, i) => {
      const key = `${i},0`;
      sectors.set(key, {
        coords: { x: i, y: 0 },
        nodes: [makeNode(0)],
        terrain,
        adjacentSectors: [],
        activeEvent: null,
      });
    });

    await persistence.save(SEED, 5, sectors, new Map(), new Map(), new Map());
    const snap = await persistence.load();

    expect(snap!.sectors.length).toBe(4);
    for (const terrain of terrainTypes) {
      const sector = snap!.sectors.find(s => s.terrain === terrain);
      expect(sector).toBeDefined();
    }
  });
});
