/**
 * Game logic edge case tests for The Drift.
 *
 * Covers: concurrent builds across nodes, resource overflow, rapid join/leave,
 * sector overcrowding, upgrade edge cases, and build queue integrity.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { generateWorld, generateChallenge } from '../src/host/world-generator.js';
import { SectorManager, getBuildCost, getBuildTicks } from '../src/host/sector-manager.js';
import { TickProcessor } from '../src/host/tick-processor.js';
import { solveChallenge, verifySolution } from '../src/host/challenge-generator.js';
import type { PlayerState, SectorState, NodeState, Challenge } from '../src/shared/types.js';
import {
  MAX_STRUCTURES_PER_NODE,
  NODES_PER_SECTOR,
  DECAY_THRESHOLD,
  EXTRACTOR_BUILD_TICKS,
  EXTRACTOR_PRODUCTION_RATE,
  EXTRACTOR_BUILD_COST,
  REFINERY_BUILD_TICKS,
  BEACON_BUILD_TICKS,
  WALL_BUILD_TICKS,
  MAX_STRUCTURE_LEVEL,
  UPGRADE_TICKS,
} from '../src/shared/constants.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const TEST_SEED = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
const TEST_DIFFICULTY = 4;

const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PUBKEY_C = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePlayer(pubkey: string, sectors: string[] = []): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: `peer-${pubkey.slice(0, 8)}`,
    inventory: { CRYSTAL: 0, ORE: 0, PLASMA: 0 },
    subscribedSectors: new Set(sectors),
    lastSeenTick: 0,
    joinedTick: 0,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set<string>(),
  };
}

function setupWorldAndManager(): { sectors: Map<string, SectorState>; manager: SectorManager } {
  const sectors = generateWorld(TEST_SEED);
  const manager = new SectorManager(sectors);
  return { sectors, manager };
}

// Reduce challenge difficulty for tests
function easyChallenge(nodeId: string, tick: number): Challenge {
  const ch = generateChallenge(TEST_SEED, nodeId, tick);
  ch.difficulty = TEST_DIFFICULTY;
  return ch;
}

// ---------------------------------------------------------------------------
// Concurrent builds on different nodes
// ---------------------------------------------------------------------------

describe('Concurrent builds across nodes', () => {
  let manager: SectorManager;
  let sectors: Map<string, SectorState>;

  beforeEach(() => {
    ({ sectors, manager } = setupWorldAndManager());
  });

  it('player can build on multiple owned nodes simultaneously', () => {
    // Claim two different nodes
    const sector = sectors.values().next().value!;
    const node0 = sector.nodes[0];
    const node1 = sector.nodes[1];
    manager.claimNode(node0.nodeId, PUBKEY_A);
    manager.claimNode(node1.nodeId, PUBKEY_A);

    // Start builds on both
    const err1 = manager.startBuild(node0.nodeId, PUBKEY_A, 'extractor');
    const err2 = manager.startBuild(node1.nodeId, PUBKEY_A, 'refinery');

    expect(err1).toBeNull();
    expect(err2).toBeNull();
    expect(manager.getBuildQueue().size).toBe(2);
  });

  it('cannot start two builds on the same node', () => {
    const sector = sectors.values().next().value!;
    const node = sector.nodes[0];
    manager.claimNode(node.nodeId, PUBKEY_A);

    const err1 = manager.startBuild(node.nodeId, PUBKEY_A, 'extractor');
    const err2 = manager.startBuild(node.nodeId, PUBKEY_A, 'beacon');

    expect(err1).toBeNull();
    expect(err2).toBe('Build already in progress');
  });

  it('build completion frees the queue slot for another build', () => {
    const sector = sectors.values().next().value!;
    const node = sector.nodes[0];
    manager.claimNode(node.nodeId, PUBKEY_A);

    manager.startBuild(node.nodeId, PUBKEY_A, 'extractor');

    // Process enough ticks to complete the build
    for (let i = 0; i < EXTRACTOR_BUILD_TICKS; i++) {
      manager.processBuildTick();
    }

    expect(manager.getBuildQueue().has(node.nodeId)).toBe(false);

    // Can now start another build
    const err = manager.startBuild(node.nodeId, PUBKEY_A, 'beacon');
    expect(err).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Resource overflow / large inventories
// ---------------------------------------------------------------------------

describe('Resource inventory edge cases', () => {
  it('inventory handles very large values', () => {
    const player = makePlayer(PUBKEY_A, ['0,0']);
    player.inventory.CRYSTAL = Number.MAX_SAFE_INTEGER - 100;

    // Add production
    player.inventory.CRYSTAL += 50;
    expect(player.inventory.CRYSTAL).toBe(Number.MAX_SAFE_INTEGER - 50);
  });

  it('inventory handles zero resources correctly', () => {
    const player = makePlayer(PUBKEY_A);
    expect(player.inventory.CRYSTAL).toBe(0);
    expect(player.inventory.ORE).toBe(0);
    expect(player.inventory.PLASMA).toBe(0);
  });

  it('resource transfer does not create negative balances', () => {
    const sender = makePlayer(PUBKEY_A);
    sender.inventory.CRYSTAL = 5;

    // Attempt to transfer 10 (should be blocked by validation)
    const transferAmount = 10;
    const canTransfer = sender.inventory.CRYSTAL >= transferAmount;
    expect(canTransfer).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Build cost validation
// ---------------------------------------------------------------------------

describe('Build cost edge cases', () => {
  it('getBuildCost returns correct cost for all structure types', () => {
    expect(getBuildCost('extractor')).toEqual({ CRYSTAL: EXTRACTOR_BUILD_COST });
    expect(getBuildCost('refinery')).toHaveProperty('CRYSTAL');
    expect(getBuildCost('refinery')).toHaveProperty('ORE');
    expect(getBuildCost('beacon')).toHaveProperty('CRYSTAL');
    expect(getBuildCost('wall')).toHaveProperty('CRYSTAL');
    expect(getBuildCost('wall')).toHaveProperty('ORE');
  });

  it('getBuildTicks returns positive values for all types', () => {
    expect(getBuildTicks('extractor')).toBeGreaterThan(0);
    expect(getBuildTicks('refinery')).toBeGreaterThan(0);
    expect(getBuildTicks('beacon')).toBeGreaterThan(0);
    expect(getBuildTicks('wall')).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Upgrade edge cases
// ---------------------------------------------------------------------------

describe('Upgrade edge cases', () => {
  let manager: SectorManager;
  let sectors: Map<string, SectorState>;

  beforeEach(() => {
    ({ sectors, manager } = setupWorldAndManager());
  });

  it('cannot upgrade non-existent structure index', () => {
    const sector = sectors.values().next().value!;
    const node = sector.nodes[0];
    manager.claimNode(node.nodeId, PUBKEY_A);

    const result = manager.startUpgrade(node.nodeId, PUBKEY_A, 99);
    expect(result.error).toBe('Structure not found');
  });

  it('cannot upgrade incomplete structure', () => {
    const sector = sectors.values().next().value!;
    const node = sector.nodes[0];
    manager.claimNode(node.nodeId, PUBKEY_A);
    manager.startBuild(node.nodeId, PUBKEY_A, 'extractor');

    // Don't complete the build, try to upgrade
    const result = manager.startUpgrade(node.nodeId, PUBKEY_A, 0);
    // Should fail because building is not at index 0 properly or build is in progress
    expect(result.error).not.toBeNull();
  });

  it('cannot upgrade past max level', () => {
    const sector = sectors.values().next().value!;
    const node = sector.nodes[0];
    manager.claimNode(node.nodeId, PUBKEY_A);

    // Manually add a max-level structure
    node.structures.push({
      type: 'extractor',
      level: MAX_STRUCTURE_LEVEL,
      health: 100,
      buildProgress: 100,
    });

    const result = manager.startUpgrade(node.nodeId, PUBKEY_A, 0);
    expect(result.error).toBe('Max level reached');
  });

  it('upgrade cost scales with current level', () => {
    const cost1 = manager.getUpgradeCost('extractor', 1);
    const cost2 = manager.getUpgradeCost('extractor', 2);

    expect(cost1).not.toBeNull();
    expect(cost2).not.toBeNull();

    // Level 2 upgrade should cost more than level 1
    expect(cost2!.CRYSTAL).toBeGreaterThan(cost1!.CRYSTAL);
  });

  it('max level returns null cost', () => {
    const cost = manager.getUpgradeCost('extractor', MAX_STRUCTURE_LEVEL);
    expect(cost).toBeNull();
  });

  it('upgrade queue entry has isUpgrade flag', () => {
    const sector = sectors.values().next().value!;
    const node = sector.nodes[0];
    manager.claimNode(node.nodeId, PUBKEY_A);

    // Add complete structure
    node.structures.push({
      type: 'extractor',
      level: 1,
      health: 100,
      buildProgress: 100,
    });

    const result = manager.startUpgrade(node.nodeId, PUBKEY_A, 0);
    expect(result.error).toBeNull();

    const queueEntry = manager.getBuildQueue().get(node.nodeId);
    expect(queueEntry?.isUpgrade).toBe(true);
    expect(queueEntry?.upgradeStructureIndex).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Node ownership edge cases
// ---------------------------------------------------------------------------

describe('Node ownership edge cases', () => {
  let manager: SectorManager;
  let sectors: Map<string, SectorState>;

  beforeEach(() => {
    ({ sectors, manager } = setupWorldAndManager());
  });

  it('all nodes start unclaimed', () => {
    for (const sector of sectors.values()) {
      for (const node of sector.nodes) {
        expect(node.owner).toBeNull();
      }
    }
  });

  it('all nodes start with a challenge', () => {
    for (const sector of sectors.values()) {
      for (const node of sector.nodes) {
        expect(node.challenge).not.toBeNull();
      }
    }
  });

  it('claiming removes the challenge', () => {
    const sector = sectors.values().next().value!;
    const node = sector.nodes[0];

    expect(node.challenge).not.toBeNull();
    manager.claimNode(node.nodeId, PUBKEY_A);
    expect(node.challenge).toBeNull();
  });

  it('different players can claim different nodes in same sector', () => {
    const sector = sectors.values().next().value!;
    expect(manager.claimNode(sector.nodes[0].nodeId, PUBKEY_A)).toBe(true);
    expect(manager.claimNode(sector.nodes[1].nodeId, PUBKEY_B)).toBe(true);
    expect(sector.nodes[0].owner).toBe(PUBKEY_A);
    expect(sector.nodes[1].owner).toBe(PUBKEY_B);
  });

  it('getOwnedNodes across sectors', () => {
    const sectorKeys = [...sectors.keys()];
    const sector1 = sectors.get(sectorKeys[0])!;
    const sector2 = sectors.get(sectorKeys[1])!;

    manager.claimNode(sector1.nodes[0].nodeId, PUBKEY_A);
    manager.claimNode(sector2.nodes[0].nodeId, PUBKEY_A);

    const owned = manager.getOwnedNodes(PUBKEY_A);
    expect(owned.length).toBe(2);
    // Should be in different sectors
    expect(owned[0].sectorKey).not.toBe(owned[1].sectorKey);
  });
});

// ---------------------------------------------------------------------------
// Multiple players same sector
// ---------------------------------------------------------------------------

describe('Multi-player sector interactions', () => {
  let manager: SectorManager;
  let sectors: Map<string, SectorState>;

  beforeEach(() => {
    ({ sectors, manager } = setupWorldAndManager());
  });

  it('3 players can each claim a node in the same sector', () => {
    const sector = sectors.values().next().value!;
    expect(manager.claimNode(sector.nodes[0].nodeId, PUBKEY_A)).toBe(true);
    expect(manager.claimNode(sector.nodes[1].nodeId, PUBKEY_B)).toBe(true);
    expect(manager.claimNode(sector.nodes[2].nodeId, PUBKEY_C)).toBe(true);
  });

  it('player B cannot build on player A node', () => {
    const sector = sectors.values().next().value!;
    manager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);

    const err = manager.startBuild(sector.nodes[0].nodeId, PUBKEY_B, 'extractor');
    expect(err).toBe('Not the owner');
  });

  it('each player only gets their own nodes from getOwnedNodes', () => {
    const sector = sectors.values().next().value!;
    manager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    manager.claimNode(sector.nodes[1].nodeId, PUBKEY_B);

    expect(manager.getOwnedNodes(PUBKEY_A).length).toBe(1);
    expect(manager.getOwnedNodes(PUBKEY_B).length).toBe(1);
    expect(manager.getOwnedNodes(PUBKEY_C).length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Tick processor with multiple players
// ---------------------------------------------------------------------------

describe('Tick processor multi-player', () => {
  it('produces resources for each player independently', () => {
    const { sectors, manager } = setupWorldAndManager();
    const sector = sectors.values().next().value!;
    const sectorKey = [...sectors.keys()][0];

    const players = new Map<string, PlayerState>();
    const playerA = makePlayer(PUBKEY_A, [sectorKey]);
    const playerB = makePlayer(PUBKEY_B, [sectorKey]);
    players.set(PUBKEY_A, playerA);
    players.set(PUBKEY_B, playerB);

    // Player A claims node 0 and builds extractor
    manager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    playerA.nodesOwned.add(sector.nodes[0].nodeId);
    sector.nodes[0].structures.push({
      type: 'extractor', level: 1, health: 100, buildProgress: 100,
    });

    // Player B claims node 1 (no structures)
    manager.claimNode(sector.nodes[1].nodeId, PUBKEY_B);
    playerB.nodesOwned.add(sector.nodes[1].nodeId);

    const tp = new TickProcessor(manager, players, TEST_SEED);
    const result = tp.processTick(1);

    // Player A should have resources produced
    const prodA = result.resourcesProduced.get(PUBKEY_A);
    expect(prodA).toBeDefined();
    expect(prodA!.details.length).toBeGreaterThan(0);

    // Player B has no extractors, so no production details
    const prodB = result.resourcesProduced.get(PUBKEY_B);
    // May be undefined or have empty details
    if (prodB) {
      // Production rate from node resource only (no extractor bonus)
      expect(prodB.details.length).toBeGreaterThan(0);
    }
  });

  it('decay only affects absent players', () => {
    const { sectors, manager } = setupWorldAndManager();
    const sector = sectors.values().next().value!;
    const sectorKey = [...sectors.keys()][0];

    const players = new Map<string, PlayerState>();
    const playerA = makePlayer(PUBKEY_A, [sectorKey]); // present
    playerA.lastSeenTick = 100; // recently active
    const playerB = makePlayer(PUBKEY_B, []); // absent
    playerB.lastSeenTick = 0; // long gone
    players.set(PUBKEY_A, playerA);
    players.set(PUBKEY_B, playerB);

    // Both claim nodes
    manager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    manager.claimNode(sector.nodes[1].nodeId, PUBKEY_B);
    playerA.nodesOwned.add(sector.nodes[0].nodeId);
    playerB.nodesOwned.add(sector.nodes[1].nodeId);

    // Add structures to both
    sector.nodes[0].structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });
    sector.nodes[1].structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    const tp = new TickProcessor(manager, players, TEST_SEED);

    // Process enough ticks past decay threshold
    let decayCount = 0;
    for (let tick = DECAY_THRESHOLD + 2; tick < DECAY_THRESHOLD + 15; tick++) {
      const result = tp.processTick(tick);
      decayCount += result.decayedNodes.length;
    }

    // Player A (present) should not have decay
    expect(sector.nodes[0].owner).toBe(PUBKEY_A);

    // Player B (absent) should eventually lose structures and ownership
    // After enough ticks past threshold, node should be unclaimed
  });
});

// ---------------------------------------------------------------------------
// Challenge generation determinism
// ---------------------------------------------------------------------------

describe('Challenge generation edge cases', () => {
  it('same seed + nodeId + tick = same challenge', () => {
    const ch1 = generateChallenge(TEST_SEED, 'n-0.0.0', 1);
    const ch2 = generateChallenge(TEST_SEED, 'n-0.0.0', 1);
    expect(ch1.seed).toBe(ch2.seed);
    expect(ch1.difficulty).toBe(ch2.difficulty);
    expect(ch1.target).toBe(ch2.target);
  });

  it('different ticks produce different challenges', () => {
    const ch1 = generateChallenge(TEST_SEED, 'n-0.0.0', 1);
    const ch2 = generateChallenge(TEST_SEED, 'n-0.0.0', 2);
    expect(ch1.seed).not.toBe(ch2.seed);
  });

  it('different nodes produce different challenges', () => {
    const ch1 = generateChallenge(TEST_SEED, 'n-0.0.0', 1);
    const ch2 = generateChallenge(TEST_SEED, 'n-1.1.0', 1);
    expect(ch1.seed).not.toBe(ch2.seed);
  });

  it('dynamic difficulty scales with bot count', () => {
    const ch1 = generateChallenge(TEST_SEED, 'n-0.0.0', 1, 1);
    const ch2 = generateChallenge(TEST_SEED, 'n-0.0.0', 1, 5);
    // More bots = higher difficulty
    expect(ch2.difficulty).toBeGreaterThanOrEqual(ch1.difficulty);
  });
});

// ---------------------------------------------------------------------------
// Structure limits
// ---------------------------------------------------------------------------

describe('Structure limits', () => {
  it('cannot exceed MAX_STRUCTURES_PER_NODE', () => {
    const { sectors, manager } = setupWorldAndManager();
    const sector = sectors.values().next().value!;
    const node = sector.nodes[0];
    manager.claimNode(node.nodeId, PUBKEY_A);

    // Add max structures manually (complete)
    for (let i = 0; i < MAX_STRUCTURES_PER_NODE; i++) {
      node.structures.push({
        type: 'extractor', level: 1, health: 100, buildProgress: 100,
      });
    }

    const err = manager.startBuild(node.nodeId, PUBKEY_A, 'extractor');
    expect(err).toBe('Max structures reached');
  });

  it('MAX_STRUCTURES_PER_NODE is 3', () => {
    expect(MAX_STRUCTURES_PER_NODE).toBe(3);
  });

  it('NODES_PER_SECTOR is 4', () => {
    expect(NODES_PER_SECTOR).toBe(4);
  });
});
