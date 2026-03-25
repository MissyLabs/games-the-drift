/**
 * Comprehensive tests for the SectorManager class and related helpers.
 *
 * Covers:
 *   - getBuildCost / getBuildTicks standalone functions
 *   - getSector (existing, lazy generation, out-of-bounds, no seed)
 *   - getSectorByKey (parsing, malformed keys, negative coords)
 *   - claimNode (success, already-owned, non-existent)
 *   - startBuild (success, unowned, max structures, duplicate, in-progress state, ticksRemaining)
 *   - processBuildTick (decrement, progress %, completion, upgrade path, multiple completions)
 *   - startUpgrade (success, incomplete structure, max level, build in progress, scaled cost)
 *   - validateTeleport (happy path, same sector, no teleporter, ally-owned)
 *   - getPlayerTeleporters (happy path, no teleporters)
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  SectorManager,
  getBuildCost,
  getBuildTicks,
} from '../src/host/sector-manager.js';
import {
  EXTRACTOR_BUILD_COST,
  EXTRACTOR_BUILD_TICKS,
  REFINERY_BUILD_COST_CRYSTAL,
  REFINERY_BUILD_COST_ORE,
  REFINERY_BUILD_TICKS,
  BEACON_BUILD_COST,
  BEACON_BUILD_TICKS,
  WALL_BUILD_COST_CRYSTAL,
  WALL_BUILD_COST_ORE,
  WALL_BUILD_TICKS,
  TELEPORTER_BUILD_COST_CRYSTAL,
  TELEPORTER_BUILD_COST_ORE,
  TELEPORTER_BUILD_COST_PLASMA,
  TELEPORTER_BUILD_TICKS,
  MAX_STRUCTURES_PER_NODE,
  MAX_STRUCTURE_LEVEL,
  UPGRADE_COST_MULTIPLIER,
  UPGRADE_TICKS,
} from '../src/shared/constants.js';
import type { SectorState, NodeState, Structure, StructureType } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Constants shared across tests
// ---------------------------------------------------------------------------

const SEED = 'cafebabecafebabecafebabecafebabecafebabecafebabecafebabecafebabe';
const PLAYER_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PLAYER_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const ALLY    = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';

// ---------------------------------------------------------------------------
// Builder helpers — keep test bodies free of boilerplate
// ---------------------------------------------------------------------------

/** Create a minimal Structure object. */
function makeStructure(
  type: StructureType = 'extractor',
  buildProgress = 100,
  level = 1,
): Structure {
  return { type, level, health: 100, buildProgress };
}

/** Create a minimal NodeState object. */
function makeNode(
  id: string,
  owner: string | null = null,
  structures: Structure[] = [],
): NodeState {
  return {
    nodeId: id,
    owner,
    resource: 'CRYSTAL',
    productionRate: 2,
    structures,
    challenge: owner === null ? { type: 'hash-preimage', difficulty: 18, target: 'ff', seed: '00' } : null,
  };
}

/** Create a minimal SectorState object. */
function makeSector(
  x: number,
  y: number,
  nodes: NodeState[] = [],
): SectorState {
  return {
    coords: { x, y },
    nodes,
    terrain: 'plains',
    adjacentSectors: [],
  };
}

/** Build a SectorManager backed by a hand-crafted in-memory map. */
function makeManager(
  extraSectors: Array<[string, SectorState]> = [],
  worldSeed = '',
  exploreRadius?: number,
): SectorManager {
  const map = new Map<string, SectorState>(extraSectors);
  return new SectorManager(map, worldSeed, exploreRadius);
}

/** Build a manager that has a single sector at (0,0) with one owned node. */
function makeManagerWithOwnedNode(owner = PLAYER_A): {
  manager: SectorManager;
  nodeId: string;
} {
  const node = makeNode('n-0.0.0', owner);
  const sector = makeSector(0, 0, [node]);
  const manager = makeManager([['0,0', sector]]);
  return { manager, nodeId: 'n-0.0.0' };
}

// ---------------------------------------------------------------------------
// getBuildCost
// ---------------------------------------------------------------------------

describe('getBuildCost', () => {
  it('returns correct cost for extractor', () => {
    expect(getBuildCost('extractor')).toEqual({ CRYSTAL: EXTRACTOR_BUILD_COST });
  });

  it('returns correct cost for refinery', () => {
    expect(getBuildCost('refinery')).toEqual({
      CRYSTAL: REFINERY_BUILD_COST_CRYSTAL,
      ORE: REFINERY_BUILD_COST_ORE,
    });
  });

  it('returns correct cost for beacon', () => {
    expect(getBuildCost('beacon')).toEqual({ CRYSTAL: BEACON_BUILD_COST });
  });

  it('returns correct cost for wall', () => {
    expect(getBuildCost('wall')).toEqual({
      CRYSTAL: WALL_BUILD_COST_CRYSTAL,
      ORE: WALL_BUILD_COST_ORE,
    });
  });

  it('returns correct cost for teleporter', () => {
    expect(getBuildCost('teleporter')).toEqual({
      CRYSTAL: TELEPORTER_BUILD_COST_CRYSTAL,
      ORE: TELEPORTER_BUILD_COST_ORE,
      PLASMA: TELEPORTER_BUILD_COST_PLASMA,
    });
  });
});

// ---------------------------------------------------------------------------
// getBuildTicks
// ---------------------------------------------------------------------------

describe('getBuildTicks', () => {
  it('returns correct ticks for extractor', () => {
    expect(getBuildTicks('extractor')).toBe(EXTRACTOR_BUILD_TICKS);
  });

  it('returns correct ticks for refinery', () => {
    expect(getBuildTicks('refinery')).toBe(REFINERY_BUILD_TICKS);
  });

  it('returns correct ticks for beacon', () => {
    expect(getBuildTicks('beacon')).toBe(BEACON_BUILD_TICKS);
  });

  it('returns correct ticks for wall', () => {
    expect(getBuildTicks('wall')).toBe(WALL_BUILD_TICKS);
  });

  it('returns correct ticks for teleporter', () => {
    expect(getBuildTicks('teleporter')).toBe(TELEPORTER_BUILD_TICKS);
  });
});

// ---------------------------------------------------------------------------
// getSector
// ---------------------------------------------------------------------------

describe('SectorManager.getSector', () => {
  it('returns an existing sector from the map without generating', () => {
    const sector = makeSector(0, 0, [makeNode('n-0.0.0')]);
    const manager = makeManager([['0,0', sector]]);

    const result = manager.getSector({ x: 0, y: 0 });

    expect(result).toBe(sector); // same reference — no copy was made
  });

  it('lazily generates a sector when worldSeed is set and coords are in bounds', () => {
    // Use exploreRadius = 5 so coord (2,2) is within range
    const manager = makeManager([], SEED, 5);

    const result = manager.getSector({ x: 2, y: 2 });

    expect(result).toBeDefined();
    expect(result!.coords).toEqual({ x: 2, y: 2 });
    // The sector should now be cached — a second call returns the same object
    expect(manager.getSector({ x: 2, y: 2 })).toBe(result);
  });

  it('returns undefined for out-of-bounds coordinates', () => {
    // exploreRadius = 1 → only coords with |x|<=1 and |y|<=1 are in bounds
    const manager = makeManager([], SEED, 1);

    const result = manager.getSector({ x: 10, y: 10 });

    expect(result).toBeUndefined();
  });

  it('returns undefined when worldSeed is empty even if coords are in bounds', () => {
    const manager = makeManager([], '', 50);

    const result = manager.getSector({ x: 0, y: 0 });

    expect(result).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// getSectorByKey
// ---------------------------------------------------------------------------

describe('SectorManager.getSectorByKey', () => {
  it('parses key correctly and returns the matching sector', () => {
    const sector = makeSector(1, 2);
    const manager = makeManager([['1,2', sector]]);

    expect(manager.getSectorByKey('1,2')).toBe(sector);
  });

  it('returns undefined for a key missing its comma separator', () => {
    const manager = makeManager([], SEED, 5);

    expect(manager.getSectorByKey('12')).toBeUndefined();
  });

  it('returns undefined for a key whose parts are not numeric', () => {
    const manager = makeManager([], SEED, 5);

    expect(manager.getSectorByKey('x,y')).toBeUndefined();
  });

  it('handles negative coordinates expressed in the key', () => {
    // Use a seeded manager so lazy generation can fulfill the request
    const manager = makeManager([], SEED, 5);

    const result = manager.getSectorByKey('-1,-1');

    expect(result).toBeDefined();
    expect(result!.coords).toEqual({ x: -1, y: -1 });
  });
});

// ---------------------------------------------------------------------------
// claimNode
// ---------------------------------------------------------------------------

describe('SectorManager.claimNode', () => {
  it('claims an unclaimed node and clears its challenge', () => {
    const { manager, nodeId } = makeManagerWithOwnedNode(null as unknown as string);
    // Reconstruct with genuinely null owner
    const node = makeNode(nodeId, null);
    const sec = makeSector(0, 0, [node]);
    const mgr = makeManager([['0,0', sec]]);

    const ok = mgr.claimNode(nodeId, PLAYER_A);

    expect(ok).toBe(true);
    const found = mgr.findNode(nodeId)!.node;
    expect(found.owner).toBe(PLAYER_A);
    expect(found.challenge).toBeNull();
  });

  it('refuses to claim a node that already has an owner', () => {
    const { manager, nodeId } = makeManagerWithOwnedNode(PLAYER_A);

    const ok = manager.claimNode(nodeId, PLAYER_B);

    expect(ok).toBe(false);
    // Original owner is preserved
    expect(manager.findNode(nodeId)!.node.owner).toBe(PLAYER_A);
  });

  it('returns false when nodeId does not exist', () => {
    const manager = makeManager();

    expect(manager.claimNode('n-99.99.0', PLAYER_A)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// startBuild
// ---------------------------------------------------------------------------

describe('SectorManager.startBuild', () => {
  it('successfully starts a build on an owned node and returns null', () => {
    const { manager, nodeId } = makeManagerWithOwnedNode(PLAYER_A);

    const result = manager.startBuild(nodeId, PLAYER_A, 'extractor');

    expect(result).toBeNull();
  });

  it('fails with an error string when the node is not owned by the caller', () => {
    const { manager, nodeId } = makeManagerWithOwnedNode(PLAYER_A);

    const result = manager.startBuild(nodeId, PLAYER_B, 'extractor');

    expect(typeof result).toBe('string');
    expect(result).toBeTruthy();
  });

  it('fails when the node has already reached the max completed structure limit', () => {
    // Fill node with MAX_STRUCTURES_PER_NODE complete structures
    const fullStructures = Array.from({ length: MAX_STRUCTURES_PER_NODE }, () =>
      makeStructure('extractor', 100),
    );
    const node = makeNode('n-0.0.0', PLAYER_A, fullStructures);
    const mgr = makeManager([['0,0', makeSector(0, 0, [node])]]);

    const result = mgr.startBuild('n-0.0.0', PLAYER_A, 'wall');

    expect(typeof result).toBe('string');
    expect(result).toMatch(/max/i);
  });

  it('fails when a build is already in progress on that node', () => {
    const { manager, nodeId } = makeManagerWithOwnedNode(PLAYER_A);
    manager.startBuild(nodeId, PLAYER_A, 'extractor'); // first build succeeds

    const duplicate = manager.startBuild(nodeId, PLAYER_A, 'extractor');

    expect(typeof duplicate).toBe('string');
    expect(duplicate).toBeTruthy();
  });

  it('adds an in-progress structure with buildProgress === 0', () => {
    const { manager, nodeId } = makeManagerWithOwnedNode(PLAYER_A);

    manager.startBuild(nodeId, PLAYER_A, 'extractor');

    const { node } = manager.findNode(nodeId)!;
    expect(node.structures).toHaveLength(1);
    expect(node.structures[0].buildProgress).toBe(0);
    expect(node.structures[0].type).toBe('extractor');
  });

  it('enqueues the build with the correct ticksRemaining for each structure type', () => {
    const structureTypes: StructureType[] = ['extractor', 'refinery', 'beacon', 'wall', 'teleporter'];

    for (const type of structureTypes) {
      // Each iteration gets its own fresh node
      const node = makeNode(`n-0.0.${type}`, PLAYER_A);
      const sector = makeSector(0, 0, [node]);
      const mgr = makeManager([[`0,0`, sector]]);

      mgr.startBuild(node.nodeId, PLAYER_A, type);

      const queue = mgr.getBuildQueue();
      const entry = queue.get(node.nodeId);
      expect(entry).toBeDefined();
      expect(entry!.ticksRemaining).toBe(getBuildTicks(type));
    }
  });
});

// ---------------------------------------------------------------------------
// processBuildTick
// ---------------------------------------------------------------------------

describe('SectorManager.processBuildTick', () => {
  it('decrements ticksRemaining on each tick', () => {
    const { manager, nodeId } = makeManagerWithOwnedNode(PLAYER_A);
    manager.startBuild(nodeId, PLAYER_A, 'extractor');

    manager.processBuildTick();

    const entry = manager.getBuildQueue().get(nodeId);
    expect(entry).toBeDefined();
    expect(entry!.ticksRemaining).toBe(EXTRACTOR_BUILD_TICKS - 1);
  });

  it('updates buildProgress as a percentage of completion', () => {
    const { manager, nodeId } = makeManagerWithOwnedNode(PLAYER_A);
    manager.startBuild(nodeId, PLAYER_A, 'extractor');

    manager.processBuildTick(); // 1 of EXTRACTOR_BUILD_TICKS ticks elapsed

    const { node } = manager.findNode(nodeId)!;
    const expectedProgress = Math.round((1 / EXTRACTOR_BUILD_TICKS) * 100);
    expect(node.structures[0].buildProgress).toBe(expectedProgress);
  });

  it('marks structure as complete and removes queue entry when ticksRemaining reaches 0', () => {
    const { manager, nodeId } = makeManagerWithOwnedNode(PLAYER_A);
    manager.startBuild(nodeId, PLAYER_A, 'extractor');

    let completed: ReturnType<typeof manager.processBuildTick> = [];
    for (let i = 0; i < EXTRACTOR_BUILD_TICKS; i++) {
      completed = manager.processBuildTick();
    }

    expect(completed).toHaveLength(1);
    expect(completed[0].nodeId).toBe(nodeId);
    expect(manager.getBuildQueue().has(nodeId)).toBe(false);
    expect(manager.findNode(nodeId)!.node.structures[0].buildProgress).toBe(100);
  });

  it('handles upgrade completion by incrementing the structure level', () => {
    // Set up a node with one complete structure at level 1
    const structure = makeStructure('extractor', 100, 1);
    const node = makeNode('n-0.0.0', PLAYER_A, [structure]);
    const mgr = makeManager([['0,0', makeSector(0, 0, [node])]]);

    const { error } = mgr.startUpgrade('n-0.0.0', PLAYER_A, 0);
    expect(error).toBeNull();

    for (let i = 0; i < UPGRADE_TICKS; i++) {
      mgr.processBuildTick();
    }

    const upgraded = mgr.findNode('n-0.0.0')!.node.structures[0];
    expect(upgraded.level).toBe(2);
  });

  it('completes multiple independent builds in the same tick', () => {
    // Two separate sectors, each with an owned node at 1-tick-to-complete
    const nodeA = makeNode('n-0.0.0', PLAYER_A);
    const nodeB = makeNode('n-1.0.0', PLAYER_B);
    const secA = makeSector(0, 0, [nodeA]);
    const secB = makeSector(1, 0, [nodeB]);
    const mgr = makeManager([['0,0', secA], ['1,0', secB]]);

    // Use beacon (2 ticks) and run 1 tick before the final tick
    mgr.startBuild('n-0.0.0', PLAYER_A, 'beacon');
    mgr.startBuild('n-1.0.0', PLAYER_B, 'beacon');

    // Advance to the tick before completion
    for (let i = 0; i < BEACON_BUILD_TICKS - 1; i++) {
      mgr.processBuildTick();
    }
    // Final tick should complete both
    const completed = mgr.processBuildTick();

    expect(completed).toHaveLength(2);
    const completedIds = completed.map(e => e.nodeId).sort();
    expect(completedIds).toContain('n-0.0.0');
    expect(completedIds).toContain('n-1.0.0');
  });
});

// ---------------------------------------------------------------------------
// startUpgrade
// ---------------------------------------------------------------------------

describe('SectorManager.startUpgrade', () => {
  it('successfully starts an upgrade on a completed structure', () => {
    const structure = makeStructure('extractor', 100, 1);
    const node = makeNode('n-0.0.0', PLAYER_A, [structure]);
    const mgr = makeManager([['0,0', makeSector(0, 0, [node])]]);

    const { error, cost } = mgr.startUpgrade('n-0.0.0', PLAYER_A, 0);

    expect(error).toBeNull();
    expect(cost).not.toBeNull();
    expect(mgr.getBuildQueue().has('n-0.0.0')).toBe(true);
    const entry = mgr.getBuildQueue().get('n-0.0.0')!;
    expect(entry.isUpgrade).toBe(true);
    expect(entry.upgradeStructureIndex).toBe(0);
  });

  it('fails when the structure is not yet complete', () => {
    const structure = makeStructure('extractor', 50, 1);
    const node = makeNode('n-0.0.0', PLAYER_A, [structure]);
    const mgr = makeManager([['0,0', makeSector(0, 0, [node])]]);

    const { error } = mgr.startUpgrade('n-0.0.0', PLAYER_A, 0);

    expect(error).toBeTruthy();
    expect(error).toMatch(/not complete/i);
  });

  it('fails when the structure is already at max level', () => {
    const structure = makeStructure('extractor', 100, MAX_STRUCTURE_LEVEL);
    const node = makeNode('n-0.0.0', PLAYER_A, [structure]);
    const mgr = makeManager([['0,0', makeSector(0, 0, [node])]]);

    const { error } = mgr.startUpgrade('n-0.0.0', PLAYER_A, 0);

    expect(error).toBeTruthy();
    expect(error).toMatch(/max/i);
  });

  it('fails when a build or upgrade is already queued for the node', () => {
    const structure = makeStructure('extractor', 100, 1);
    const node = makeNode('n-0.0.0', PLAYER_A, [structure]);
    const mgr = makeManager([['0,0', makeSector(0, 0, [node])]]);

    mgr.startUpgrade('n-0.0.0', PLAYER_A, 0); // first upgrade succeeds
    const { error } = mgr.startUpgrade('n-0.0.0', PLAYER_A, 0); // duplicate

    expect(error).toBeTruthy();
    expect(error).toMatch(/in progress/i);
  });

  it('returns a cost scaled by UPGRADE_COST_MULTIPLIER * currentLevel', () => {
    const level = 1;
    const structure = makeStructure('extractor', 100, level);
    const node = makeNode('n-0.0.0', PLAYER_A, [structure]);
    const mgr = makeManager([['0,0', makeSector(0, 0, [node])]]);

    const { cost } = mgr.startUpgrade('n-0.0.0', PLAYER_A, 0);

    expect(cost).not.toBeNull();
    const expectedCrystal = Math.ceil(EXTRACTOR_BUILD_COST * UPGRADE_COST_MULTIPLIER * level);
    expect(cost!.CRYSTAL).toBe(expectedCrystal);
  });
});

// ---------------------------------------------------------------------------
// validateTeleport
// ---------------------------------------------------------------------------

describe('SectorManager.validateTeleport', () => {
  /** Build a sector with a node that has a completed teleporter, owned by `owner`. */
  function makeTeleporterSector(sectorCoords: { x: number; y: number }, nodeId: string, owner: string): SectorState {
    const structure = makeStructure('teleporter', 100);
    const node = makeNode(nodeId, owner, [structure]);
    return makeSector(sectorCoords.x, sectorCoords.y, [node]);
  }

  it('validates teleport between two owned teleporter nodes in different sectors', () => {
    const secA = makeTeleporterSector({ x: 0, y: 0 }, 'n-0.0.0', PLAYER_A);
    const secB = makeTeleporterSector({ x: 1, y: 0 }, 'n-1.0.0', PLAYER_A);
    const mgr = makeManager([['0,0', secA], ['1,0', secB]]);

    const result = mgr.validateTeleport('n-0.0.0', 'n-1.0.0', PLAYER_A, () => false);

    expect(result.valid).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.fromSector?.coords).toEqual({ x: 0, y: 0 });
    expect(result.toSector?.coords).toEqual({ x: 1, y: 0 });
  });

  it('rejects teleport when source and destination are in the same sector', () => {
    // Both nodes share sector (0,0)
    const tp1 = makeStructure('teleporter', 100);
    const tp2 = makeStructure('teleporter', 100);
    const node1 = makeNode('n-0.0.0', PLAYER_A, [tp1]);
    const node2 = makeNode('n-0.0.1', PLAYER_A, [tp2]);
    const sec = makeSector(0, 0, [node1, node2]);
    const mgr = makeManager([['0,0', sec]]);

    const result = mgr.validateTeleport('n-0.0.0', 'n-0.0.1', PLAYER_A, () => false);

    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/same sector/i);
  });

  it('rejects teleport when the source node has no completed teleporter', () => {
    // Source has an incomplete teleporter (progress < 100)
    const incompleteTp = makeStructure('teleporter', 50);
    const srcNode = makeNode('n-0.0.0', PLAYER_A, [incompleteTp]);
    const srcSec = makeSector(0, 0, [srcNode]);

    const completeTp = makeStructure('teleporter', 100);
    const dstNode = makeNode('n-1.0.0', PLAYER_A, [completeTp]);
    const dstSec = makeSector(1, 0, [dstNode]);

    const mgr = makeManager([['0,0', srcSec], ['1,0', dstSec]]);

    const result = mgr.validateTeleport('n-0.0.0', 'n-1.0.0', PLAYER_A, () => false);

    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/no completed teleporter/i);
  });

  it('accepts a teleport when the source is owned by an allied player', () => {
    // Source owned by ALLY, destination owned by PLAYER_A
    const allyTp = makeStructure('teleporter', 100);
    const srcNode = makeNode('n-0.0.0', ALLY, [allyTp]);
    const srcSec = makeSector(0, 0, [srcNode]);

    const playerTp = makeStructure('teleporter', 100);
    const dstNode = makeNode('n-1.0.0', PLAYER_A, [playerTp]);
    const dstSec = makeSector(1, 0, [dstNode]);

    const mgr = makeManager([['0,0', srcSec], ['1,0', dstSec]]);

    // isAllied returns true for ALLY
    const result = mgr.validateTeleport('n-0.0.0', 'n-1.0.0', PLAYER_A, (owner) => owner === ALLY);

    expect(result.valid).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// getPlayerTeleporters
// ---------------------------------------------------------------------------

describe('SectorManager.getPlayerTeleporters', () => {
  it('returns only completed teleporters owned by the specified player', () => {
    // PLAYER_A has one complete and one incomplete teleporter
    // PLAYER_B has one complete teleporter — should NOT appear in results
    const completeTp = makeStructure('teleporter', 100);
    const incompleteTp = makeStructure('teleporter', 50);

    const nodeA1 = makeNode('n-0.0.0', PLAYER_A, [completeTp]);
    const nodeA2 = makeNode('n-0.0.1', PLAYER_A, [incompleteTp]);
    const nodeB  = makeNode('n-1.0.0', PLAYER_B, [makeStructure('teleporter', 100)]);

    const sec0 = makeSector(0, 0, [nodeA1, nodeA2]);
    const sec1 = makeSector(1, 0, [nodeB]);
    const mgr = makeManager([['0,0', sec0], ['1,0', sec1]]);

    const teleporters = mgr.getPlayerTeleporters(PLAYER_A);

    expect(teleporters).toHaveLength(1);
    expect(teleporters[0].nodeId).toBe('n-0.0.0');
    expect(teleporters[0].sectorKey).toBe('0,0');
    expect(teleporters[0].coords).toEqual({ x: 0, y: 0 });
  });

  it('returns an empty array for a player who has no teleporters', () => {
    const node = makeNode('n-0.0.0', PLAYER_A, [makeStructure('extractor', 100)]);
    const sec = makeSector(0, 0, [node]);
    const mgr = makeManager([['0,0', sec]]);

    const teleporters = mgr.getPlayerTeleporters(PLAYER_A);

    expect(teleporters).toHaveLength(0);
  });
});
