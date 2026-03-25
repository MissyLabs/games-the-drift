/**
 * Snapshot validation tests for StatePersistence.validateSnapshot (via load()).
 *
 * validateSnapshot is private, so all cases are exercised by writing a crafted
 * JSON file to a temp directory and calling load(). A valid snapshot returns a
 * GameSnapshot object; an invalid snapshot returns null.
 *
 * Coverage:
 * - Valid minimal snapshot passes
 * - Null / undefined / non-object rejected
 * - Missing or empty seed rejected
 * - Negative or non-integer currentTick rejected
 * - Missing or zero timestamp rejected
 * - Missing sectors array rejected
 * - Sector missing key, coords, non-numeric coords, nodes, terrain
 * - Missing players array rejected
 * - Player with invalid pubkeyHex (wrong length, non-hex chars)
 * - Player with missing peerId, non-object inventory, missing subscribedSectors
 * - Missing alliances array rejected
 * - Alliance missing id or members
 * - Missing buildQueue array rejected
 * - BuildQueue entry missing nodeId or ticksRemaining
 * - Valid snapshot with optional fields (craftQueue, coBuildsCount) passes
 * - load() returns null for invalid snapshot on disk
 * - load() returns valid snapshot that passes validation
 * - getSnapshotPath() returns correct path
 */

import { describe, it, expect } from 'vitest';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { StatePersistence } from '../src/host/state-persistence.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function uniqueTmpDir(): string {
  return join(tmpdir(), `drift-validate-${randomBytes(8).toString('hex')}`);
}

/** Writes arbitrary JSON to game-state.json inside dir and returns a loaded StatePersistence. */
async function writeSnapshot(dir: string, data: unknown): Promise<StatePersistence> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'game-state.json'), JSON.stringify(data), 'utf-8');
  return new StatePersistence(dir);
}

/** Minimal valid snapshot object that passes all validation rules. */
function validSnapshot(): Record<string, unknown> {
  return {
    version: 1,
    timestamp: 1_700_000_000_000,
    seed: 'test-seed',
    currentTick: 0,
    sectors: [],
    players: [],
    alliances: [],
    buildQueue: [],
  };
}

/** A valid 64-character lowercase hex string (simulates a pubkeyHex). */
const VALID_PUBKEY = 'a'.repeat(64);

// ---------------------------------------------------------------------------
// Valid snapshot
// ---------------------------------------------------------------------------

describe('validateSnapshot -- valid snapshot', () => {
  it('returns a GameSnapshot for a minimal valid snapshot', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, validSnapshot());
    const result = await sp.load();
    expect(result).not.toBeNull();
    expect(result!.seed).toBe('test-seed');
    expect(result!.currentTick).toBe(0);
    expect(result!.sectors).toEqual([]);
  });

  it('returns a GameSnapshot when optional fields craftQueue and coBuildsCount are present', async () => {
    const dir = uniqueTmpDir();
    const data = {
      ...validSnapshot(),
      craftQueue: [
        {
          key: 'ck1',
          recipeId: 'recipe-alpha',
          nodeId: 'node-1',
          sectorKey: '0,0',
          crafterPubkey: VALID_PUBKEY,
          ticksRemaining: 3,
        },
      ],
      coBuildsCount: { [VALID_PUBKEY]: 7 },
    };
    const sp = await writeSnapshot(dir, data);
    const result = await sp.load();
    expect(result).not.toBeNull();
    expect(result!.craftQueue).toHaveLength(1);
    expect(result!.coBuildsCount).toEqual({ [VALID_PUBKEY]: 7 });
  });

  it('returns a GameSnapshot when all optional scoring fields are present', async () => {
    const dir = uniqueTmpDir();
    const data = {
      ...validSnapshot(),
      craftQueue: [],
      coBuildsCount: { [VALID_PUBKEY]: 2 },
      resourceTransfersCount: { [VALID_PUBKEY]: 1 },
      firstSectorVisitors: [`${VALID_PUBKEY}:0,0`],
      sectorFirstEntrant: { '0,0': VALID_PUBKEY },
    };
    const sp = await writeSnapshot(dir, data);
    const result = await sp.load();
    expect(result).not.toBeNull();
    expect(result!.firstSectorVisitors).toContain(`${VALID_PUBKEY}:0,0`);
    expect(result!.sectorFirstEntrant).toEqual({ '0,0': VALID_PUBKEY });
  });

  it('returns a GameSnapshot with sectors that have populated nodes', async () => {
    const dir = uniqueTmpDir();
    const data = {
      ...validSnapshot(),
      sectors: [
        {
          key: '0,0',
          coords: { x: 0, y: 0 },
          nodes: [{ nodeId: 'n1', owner: null, structures: [], resources: {} }],
          terrain: 'plains',
          adjacentSectors: [],
          activeEvent: null,
        },
      ],
    };
    const sp = await writeSnapshot(dir, data);
    const result = await sp.load();
    expect(result).not.toBeNull();
    expect(result!.sectors).toHaveLength(1);
    expect(result!.sectors[0].key).toBe('0,0');
  });

  it('returns a GameSnapshot with a valid player entry', async () => {
    const dir = uniqueTmpDir();
    const data = {
      ...validSnapshot(),
      players: [
        {
          pubkeyHex: VALID_PUBKEY,
          peerId: 'peer-abc',
          inventory: { CRYSTAL: 10 },
          subscribedSectors: ['0,0'],
          lastSeenTick: 5,
          joinedTick: 1,
          sectorsExplored: ['0,0'],
          nodesOwned: [],
        },
      ],
    };
    const sp = await writeSnapshot(dir, data);
    const result = await sp.load();
    expect(result).not.toBeNull();
    expect(result!.players).toHaveLength(1);
    expect(result!.players[0].pubkeyHex).toBe(VALID_PUBKEY);
  });

  it('returns a GameSnapshot with a valid alliance entry', async () => {
    const dir = uniqueTmpDir();
    const data = {
      ...validSnapshot(),
      alliances: [
        {
          id: 'alliance-1',
          name: 'The Order',
          members: [VALID_PUBKEY],
          terms: {},
          formedAtTick: 0,
          expiresAtTick: 100,
        },
      ],
    };
    const sp = await writeSnapshot(dir, data);
    const result = await sp.load();
    expect(result).not.toBeNull();
    expect(result!.alliances[0].id).toBe('alliance-1');
  });

  it('returns a GameSnapshot with a valid buildQueue entry', async () => {
    const dir = uniqueTmpDir();
    const data = {
      ...validSnapshot(),
      buildQueue: [
        {
          nodeId: 'node-42',
          sectorKey: '1,0',
          structureType: 'extractor',
          builderPubkey: VALID_PUBKEY,
          ticksRemaining: 2,
          resourceCost: { CRYSTAL: 5 },
        },
      ],
    };
    const sp = await writeSnapshot(dir, data);
    const result = await sp.load();
    expect(result).not.toBeNull();
    expect(result!.buildQueue[0].nodeId).toBe('node-42');
  });
});

// ---------------------------------------------------------------------------
// Top-level shape rejections
// ---------------------------------------------------------------------------

describe('validateSnapshot -- top-level shape', () => {
  it('returns null when the snapshot file contains null', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, null);
    expect(await sp.load()).toBeNull();
  });

  it('returns null when the snapshot file contains a number', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, 42);
    expect(await sp.load()).toBeNull();
  });

  it('returns null when the snapshot file contains a string', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, 'just a string');
    expect(await sp.load()).toBeNull();
  });

  it('returns null when the snapshot file contains an array', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, []);
    expect(await sp.load()).toBeNull();
  });

  it('returns null when snapshot version is unknown', async () => {
    const dir = uniqueTmpDir();
    const data = { ...validSnapshot(), version: 99 };
    const sp = await writeSnapshot(dir, data);
    expect(await sp.load()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// seed
// ---------------------------------------------------------------------------

describe('validateSnapshot -- seed', () => {
  it('returns null when seed is missing', async () => {
    const dir = uniqueTmpDir();
    const data = validSnapshot();
    delete data['seed'];
    const sp = await writeSnapshot(dir, data);
    expect(await sp.load()).toBeNull();
  });

  it('returns null when seed is an empty string', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), seed: '' });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when seed is a number', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), seed: 12345 });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when seed is null', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), seed: null });
    expect(await sp.load()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// currentTick
// ---------------------------------------------------------------------------

describe('validateSnapshot -- currentTick', () => {
  it('returns null when currentTick is missing', async () => {
    const dir = uniqueTmpDir();
    const data = validSnapshot();
    delete data['currentTick'];
    const sp = await writeSnapshot(dir, data);
    expect(await sp.load()).toBeNull();
  });

  it('returns null when currentTick is negative', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), currentTick: -1 });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when currentTick is a float', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), currentTick: 1.5 });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when currentTick is a string', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), currentTick: '5' });
    expect(await sp.load()).toBeNull();
  });

  it('accepts currentTick of 0 (valid boundary)', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), currentTick: 0 });
    expect(await sp.load()).not.toBeNull();
  });

  it('accepts a positive integer currentTick', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), currentTick: 999 });
    const result = await sp.load();
    expect(result).not.toBeNull();
    expect(result!.currentTick).toBe(999);
  });
});

// ---------------------------------------------------------------------------
// timestamp
// ---------------------------------------------------------------------------

describe('validateSnapshot -- timestamp', () => {
  it('returns null when timestamp is missing', async () => {
    const dir = uniqueTmpDir();
    const data = validSnapshot();
    delete data['timestamp'];
    const sp = await writeSnapshot(dir, data);
    expect(await sp.load()).toBeNull();
  });

  it('returns null when timestamp is zero', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), timestamp: 0 });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when timestamp is negative', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), timestamp: -100 });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when timestamp is a string', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), timestamp: '1700000000000' });
    expect(await sp.load()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// sectors array
// ---------------------------------------------------------------------------

describe('validateSnapshot -- sectors array', () => {
  it('returns null when sectors is missing', async () => {
    const dir = uniqueTmpDir();
    const data = validSnapshot();
    delete data['sectors'];
    const sp = await writeSnapshot(dir, data);
    expect(await sp.load()).toBeNull();
  });

  it('returns null when sectors is not an array', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), sectors: {} });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when sectors is null', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), sectors: null });
    expect(await sp.load()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Sector entry validation
// ---------------------------------------------------------------------------

describe('validateSnapshot -- sector entries', () => {
  function sectorWith(overrides: Record<string, unknown>) {
    return {
      key: '0,0',
      coords: { x: 0, y: 0 },
      nodes: [],
      terrain: 'plains',
      adjacentSectors: [],
      activeEvent: null,
      ...overrides,
    };
  }

  it('returns null when a sector is missing key', async () => {
    const dir = uniqueTmpDir();
    const sec = sectorWith({});
    delete (sec as Record<string, unknown>)['key'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), sectors: [sec] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when a sector key is a number', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), sectors: [sectorWith({ key: 99 })] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when a sector is missing coords', async () => {
    const dir = uniqueTmpDir();
    const sec = sectorWith({});
    delete (sec as Record<string, unknown>)['coords'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), sectors: [sec] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when sector coords is null', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), sectors: [sectorWith({ coords: null })] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when sector coords.x is a string', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      sectors: [sectorWith({ coords: { x: '0', y: 0 } })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when sector coords.y is missing', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      sectors: [sectorWith({ coords: { x: 0 } })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when sector coords.x is missing', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      sectors: [sectorWith({ coords: { y: 0 } })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when sector nodes is missing', async () => {
    const dir = uniqueTmpDir();
    const sec = sectorWith({});
    delete (sec as Record<string, unknown>)['nodes'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), sectors: [sec] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when sector nodes is not an array', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), sectors: [sectorWith({ nodes: 'bad' })] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when sector terrain is missing', async () => {
    const dir = uniqueTmpDir();
    const sec = sectorWith({});
    delete (sec as Record<string, unknown>)['terrain'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), sectors: [sec] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when sector terrain is a number', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), sectors: [sectorWith({ terrain: 42 })] });
    expect(await sp.load()).toBeNull();
  });

  it('catches the second sector in an array when first is valid', async () => {
    const dir = uniqueTmpDir();
    const goodSec = sectorWith({});
    const badSec = sectorWith({ terrain: null });
    const sp = await writeSnapshot(dir, { ...validSnapshot(), sectors: [goodSec, badSec] });
    expect(await sp.load()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// players array
// ---------------------------------------------------------------------------

describe('validateSnapshot -- players array', () => {
  it('returns null when players is missing', async () => {
    const dir = uniqueTmpDir();
    const data = validSnapshot();
    delete data['players'];
    const sp = await writeSnapshot(dir, data);
    expect(await sp.load()).toBeNull();
  });

  it('returns null when players is not an array', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), players: {} });
    expect(await sp.load()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Player entry validation
// ---------------------------------------------------------------------------

describe('validateSnapshot -- player entries', () => {
  function playerWith(overrides: Record<string, unknown>) {
    return {
      pubkeyHex: VALID_PUBKEY,
      peerId: 'peer-1',
      inventory: { CRYSTAL: 0 },
      subscribedSectors: [],
      lastSeenTick: 0,
      joinedTick: 0,
      sectorsExplored: [],
      nodesOwned: [],
      ...overrides,
    };
  }

  it('returns null when player pubkeyHex is too short', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      players: [playerWith({ pubkeyHex: 'abc123' })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when player pubkeyHex is 64 chars but contains non-hex characters', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      players: [playerWith({ pubkeyHex: 'z'.repeat(64) })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when player pubkeyHex is too long (65 hex chars)', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      players: [playerWith({ pubkeyHex: 'a'.repeat(65) })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when player pubkeyHex is missing', async () => {
    const dir = uniqueTmpDir();
    const p = playerWith({});
    delete (p as Record<string, unknown>)['pubkeyHex'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), players: [p] });
    expect(await sp.load()).toBeNull();
  });

  it('accepts uppercase hex pubkeyHex', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      players: [playerWith({ pubkeyHex: 'A'.repeat(64) })],
    });
    expect(await sp.load()).not.toBeNull();
  });

  it('returns null when player peerId is missing', async () => {
    const dir = uniqueTmpDir();
    const p = playerWith({});
    delete (p as Record<string, unknown>)['peerId'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), players: [p] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when player peerId is a number', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      players: [playerWith({ peerId: 12345 })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when player inventory is null', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      players: [playerWith({ inventory: null })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when player inventory is an array', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      players: [playerWith({ inventory: [] })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when player inventory is a string', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      players: [playerWith({ inventory: 'bad' })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when player subscribedSectors is missing', async () => {
    const dir = uniqueTmpDir();
    const p = playerWith({});
    delete (p as Record<string, unknown>)['subscribedSectors'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), players: [p] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when player subscribedSectors is not an array', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      players: [playerWith({ subscribedSectors: '0,0' })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('catches the second player in an array when first is valid', async () => {
    const dir = uniqueTmpDir();
    const good = playerWith({});
    const bad = playerWith({ peerId: null });
    const sp = await writeSnapshot(dir, { ...validSnapshot(), players: [good, bad] });
    expect(await sp.load()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// alliances array
// ---------------------------------------------------------------------------

describe('validateSnapshot -- alliances array', () => {
  it('returns null when alliances is missing', async () => {
    const dir = uniqueTmpDir();
    const data = validSnapshot();
    delete data['alliances'];
    const sp = await writeSnapshot(dir, data);
    expect(await sp.load()).toBeNull();
  });

  it('returns null when alliances is not an array', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), alliances: 'none' });
    expect(await sp.load()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Alliance entry validation
// ---------------------------------------------------------------------------

describe('validateSnapshot -- alliance entries', () => {
  function allianceWith(overrides: Record<string, unknown>) {
    return {
      id: 'alliance-1',
      name: 'Iron Pact',
      members: [VALID_PUBKEY],
      terms: {},
      formedAtTick: 0,
      expiresAtTick: 100,
      ...overrides,
    };
  }

  it('returns null when alliance id is missing', async () => {
    const dir = uniqueTmpDir();
    const a = allianceWith({});
    delete (a as Record<string, unknown>)['id'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), alliances: [a] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when alliance id is a number', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      alliances: [allianceWith({ id: 1 })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when alliance name is missing', async () => {
    const dir = uniqueTmpDir();
    const a = allianceWith({});
    delete (a as Record<string, unknown>)['name'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), alliances: [a] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when alliance members is missing', async () => {
    const dir = uniqueTmpDir();
    const a = allianceWith({});
    delete (a as Record<string, unknown>)['members'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), alliances: [a] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when alliance members is not an array', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      alliances: [allianceWith({ members: VALID_PUBKEY })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('accepts an alliance with an empty members array', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      alliances: [allianceWith({ members: [] })],
    });
    expect(await sp.load()).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// buildQueue array
// ---------------------------------------------------------------------------

describe('validateSnapshot -- buildQueue array', () => {
  it('returns null when buildQueue is missing', async () => {
    const dir = uniqueTmpDir();
    const data = validSnapshot();
    delete data['buildQueue'];
    const sp = await writeSnapshot(dir, data);
    expect(await sp.load()).toBeNull();
  });

  it('returns null when buildQueue is not an array', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, { ...validSnapshot(), buildQueue: null });
    expect(await sp.load()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// BuildQueue entry validation
// ---------------------------------------------------------------------------

describe('validateSnapshot -- buildQueue entries', () => {
  function buildEntryWith(overrides: Record<string, unknown>) {
    return {
      nodeId: 'node-7',
      sectorKey: '0,0',
      structureType: 'extractor',
      builderPubkey: VALID_PUBKEY,
      ticksRemaining: 3,
      resourceCost: { CRYSTAL: 10 },
      ...overrides,
    };
  }

  it('returns null when buildQueue entry nodeId is missing', async () => {
    const dir = uniqueTmpDir();
    const b = buildEntryWith({});
    delete (b as Record<string, unknown>)['nodeId'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), buildQueue: [b] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when buildQueue entry nodeId is a number', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      buildQueue: [buildEntryWith({ nodeId: 99 })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when buildQueue entry ticksRemaining is missing', async () => {
    const dir = uniqueTmpDir();
    const b = buildEntryWith({});
    delete (b as Record<string, unknown>)['ticksRemaining'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), buildQueue: [b] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when buildQueue entry ticksRemaining is a string', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, {
      ...validSnapshot(),
      buildQueue: [buildEntryWith({ ticksRemaining: '3' })],
    });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when buildQueue entry sectorKey is missing', async () => {
    const dir = uniqueTmpDir();
    const b = buildEntryWith({});
    delete (b as Record<string, unknown>)['sectorKey'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), buildQueue: [b] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when buildQueue entry structureType is missing', async () => {
    const dir = uniqueTmpDir();
    const b = buildEntryWith({});
    delete (b as Record<string, unknown>)['structureType'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), buildQueue: [b] });
    expect(await sp.load()).toBeNull();
  });

  it('returns null when buildQueue entry builderPubkey is missing', async () => {
    const dir = uniqueTmpDir();
    const b = buildEntryWith({});
    delete (b as Record<string, unknown>)['builderPubkey'];
    const sp = await writeSnapshot(dir, { ...validSnapshot(), buildQueue: [b] });
    expect(await sp.load()).toBeNull();
  });

  it('catches the second buildQueue entry when first is valid', async () => {
    const dir = uniqueTmpDir();
    const good = buildEntryWith({});
    const bad = buildEntryWith({ nodeId: null });
    const sp = await writeSnapshot(dir, { ...validSnapshot(), buildQueue: [good, bad] });
    expect(await sp.load()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// load() integration -- file-level edge cases
// ---------------------------------------------------------------------------

describe('load() integration', () => {
  it('returns null when the snapshot file does not exist', async () => {
    const dir = uniqueTmpDir();
    // Directory does not exist at all -- no file created
    const sp = new StatePersistence(dir);
    expect(await sp.load()).toBeNull();
  });

  it('returns null when the snapshot file contains invalid JSON', async () => {
    const dir = uniqueTmpDir();
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'game-state.json'), '{ broken json <<<', 'utf-8');
    const sp = new StatePersistence(dir);
    expect(await sp.load()).toBeNull();
  });

  it('returns null when the snapshot file is empty', async () => {
    const dir = uniqueTmpDir();
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'game-state.json'), '', 'utf-8');
    const sp = new StatePersistence(dir);
    expect(await sp.load()).toBeNull();
  });

  it('returns a GameSnapshot when the file contains a valid snapshot', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, validSnapshot());
    const result = await sp.load();
    expect(result).not.toBeNull();
    expect(result!.version).toBe(1);
    expect(result!.seed).toBe('test-seed');
    expect(result!.timestamp).toBe(1_700_000_000_000);
  });

  it('preserves all top-level fields of a valid snapshot on load', async () => {
    const dir = uniqueTmpDir();
    const data = {
      ...validSnapshot(),
      currentTick: 42,
      sectors: [],
      players: [],
      alliances: [],
      buildQueue: [],
    };
    const sp = await writeSnapshot(dir, data);
    const result = await sp.load();
    expect(result).not.toBeNull();
    expect(result!.currentTick).toBe(42);
    expect(result!.sectors).toEqual([]);
    expect(result!.buildQueue).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// getSnapshotPath()
// ---------------------------------------------------------------------------

describe('getSnapshotPath()', () => {
  it('returns the expected absolute path to game-state.json', () => {
    const dir = '/tmp/drift-test-path-check';
    const sp = new StatePersistence(dir);
    expect(sp.getSnapshotPath()).toBe('/tmp/drift-test-path-check/game-state.json');
  });

  it('is consistent with the file written by writeSnapshot helper', async () => {
    const dir = uniqueTmpDir();
    const sp = await writeSnapshot(dir, validSnapshot());
    expect(sp.getSnapshotPath()).toBe(join(dir, 'game-state.json'));
  });

  it('uses the exact dataDir passed to the constructor', () => {
    const dir = '/some/custom/data/dir';
    const sp = new StatePersistence(dir);
    expect(sp.getSnapshotPath()).toContain('game-state.json');
    expect(sp.getSnapshotPath()).toContain(dir);
  });
});
