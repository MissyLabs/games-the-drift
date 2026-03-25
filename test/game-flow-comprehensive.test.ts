/**
 * Comprehensive game flow tests (session 18).
 *
 * Tests multi-step game scenarios that exercise multiple subsystems:
 * - Claim → build → produce → transfer → craft chain
 * - Multi-player competition and decay
 * - Alliance formation and cooperative scoring
 * - World expansion and exploration scoring
 */

import { describe, it, expect } from 'vitest';
import { SectorManager } from '../src/host/sector-manager.js';
import { TickProcessor } from '../src/host/tick-processor.js';
import { AllianceManager } from '../src/host/alliance-manager.js';
import { calculateScore, type ScoreInput } from '../src/shared/scoring.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState, Alliance, StructureType } from '../src/shared/types.js';
import { DECAY_THRESHOLD } from '../src/shared/constants.js';

const SEED = 'game-flow-test-seed-2024';
const PUBKEY_A = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);
const PUBKEY_C = 'c'.repeat(64);

function makePlayer(pubkey: string, tick: number, sectors: string[]): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: 'peer-' + pubkey.slice(0, 8),
    inventory: { CRYSTAL: 0, ORE: 0, PLASMA: 0 },
    subscribedSectors: new Set(sectors),
    lastSeenTick: tick,
    joinedTick: 0,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set(),
  };
}

describe('game flow - claim to production chain', () => {
  it('claiming a node, building an extractor, and producing resources', () => {
    const sectors = generateWorld(SEED);
    const sm = new SectorManager(sectors, SEED, 50);
    const players = new Map<string, PlayerState>();
    const playerA = makePlayer(PUBKEY_A, 0, ['0,0']);
    players.set(PUBKEY_A, playerA);

    // Step 1: Find an unclaimed node
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    expect(node.owner).toBeNull();

    // Step 2: Claim the node
    sm.claimNode(node.nodeId, PUBKEY_A);
    expect(node.owner).toBe(PUBKEY_A);
    playerA.nodesOwned.add(node.nodeId);

    // Step 3: Build an extractor (give resources first)
    playerA.inventory.CRYSTAL = 100;
    playerA.inventory.ORE = 50;
    const buildErr = sm.startBuild(node.nodeId, PUBKEY_A, 'extractor');
    expect(buildErr).toBeNull();

    // Step 4: Run ticks until build completes
    const tp = new TickProcessor(sm, players, SEED);
    let buildCompleted = false;
    for (let tick = 1; tick <= 10; tick++) {
      playerA.lastSeenTick = tick;
      const result = tp.processTick(tick);
      if (result.completedBuilds.length > 0) {
        buildCompleted = true;
        break;
      }
    }
    expect(buildCompleted).toBe(true);

    // Step 5: Verify production happens
    const prodTick = 11;
    playerA.lastSeenTick = prodTick;
    const prodResult = tp.processTick(prodTick);
    // Production should have added resources (Map has entries)
    expect(prodResult.resourcesProduced.size).toBeGreaterThan(0);
  });
});

describe('game flow - multi-player competition', () => {
  it('two players claim different nodes in the same sector', () => {
    const sectors = generateWorld(SEED);
    const sm = new SectorManager(sectors, SEED, 50);

    const sector = sm.getSector({ x: 0, y: 0 })!;
    expect(sector.nodes.length).toBeGreaterThanOrEqual(2);

    // Player A claims first node
    sm.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    expect(sector.nodes[0].owner).toBe(PUBKEY_A);

    // Player B claims second node
    sm.claimNode(sector.nodes[1].nodeId, PUBKEY_B);
    expect(sector.nodes[1].owner).toBe(PUBKEY_B);

    // Both nodes should have different owners
    expect(sector.nodes[0].owner).not.toBe(sector.nodes[1].owner);
  });

  it('player cannot claim an already-owned node', () => {
    const sectors = generateWorld(SEED);
    const sm = new SectorManager(sectors, SEED, 50);

    const sector = sm.getSector({ x: 0, y: 0 })!;
    sm.claimNode(sector.nodes[0].nodeId, PUBKEY_A);

    // Player B tries to claim the same node — returns false
    const ok = sm.claimNode(sector.nodes[0].nodeId, PUBKEY_B);
    expect(ok).toBe(false);
    expect(sector.nodes[0].owner).toBe(PUBKEY_A); // Still A
  });
});

describe('game flow - decay and reclaim cycle', () => {
  it('absent player loses structures, another player reclaims', () => {
    const sectors = generateWorld(SEED);
    const sm = new SectorManager(sectors, SEED, 50);
    const players = new Map<string, PlayerState>();

    const playerA = makePlayer(PUBKEY_A, 0, ['0,0']);
    const playerB = makePlayer(PUBKEY_B, 0, ['0,0']);
    players.set(PUBKEY_A, playerA);
    players.set(PUBKEY_B, playerB);

    const sector = sm.getSector({ x: 0, y: 0 })!;

    // Player A claims and builds
    sm.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    playerA.nodesOwned.add(sector.nodes[0].nodeId);

    // Manually add a completed structure
    sector.nodes[0].structures = [{
      type: 'extractor',
      level: 1,
      buildProgress: 100,
      health: 100,
      maxHealth: 100,
    }];

    // Player A leaves (not in sector)
    playerA.subscribedSectors = new Set(['1,1']); // Different sector
    playerA.lastSeenTick = 0;

    // Run ticks until decay destroys structures
    const tp = new TickProcessor(sm, players, SEED);
    let nodeDecayed = false;
    for (let tick = 1; tick <= 100; tick++) {
      playerB.lastSeenTick = tick;
      const result = tp.processTick(tick);
      if (result.decayedNodes.some(d => d.nodeId === sector.nodes[0].nodeId)) {
        nodeDecayed = true;
        break;
      }
    }

    expect(nodeDecayed).toBe(true);
    expect(sector.nodes[0].owner).toBeNull();

    // Player B can now claim the node
    const claimed = sm.claimNode(sector.nodes[0].nodeId, PUBKEY_B);
    expect(claimed).toBe(true);
    expect(sector.nodes[0].owner).toBe(PUBKEY_B);
  });
});

describe('game flow - scoring integration', () => {
  function makeScoreInput(overrides: Partial<ScoreInput> = {}): ScoreInput {
    return {
      pubkeyHex: PUBKEY_A,
      nodesOwned: 0,
      structuresBuilt: 0,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 0,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
      ...overrides,
    };
  }

  it('territory score increases with owned nodes and structures', () => {
    const score1 = calculateScore(makeScoreInput({ nodesOwned: 2, uniqueSectorsVisited: 2 }));
    expect(score1.territory).toBeGreaterThan(0);

    const score2 = calculateScore(makeScoreInput({ nodesOwned: 2, structuresBuilt: 1, uniqueSectorsVisited: 2 }));
    expect(score2.territory).toBeGreaterThan(score1.territory);
  });

  it('exploration score increases with sector exploration', () => {
    const score1 = calculateScore(makeScoreInput({ uniqueSectorsVisited: 1 }));
    const score2 = calculateScore(makeScoreInput({ uniqueSectorsVisited: 5, firstSectorEntries: 2 }));
    expect(score2.exploration).toBeGreaterThan(score1.exploration);
  });

  it('cooperation score increases with alliances', () => {
    const score1 = calculateScore(makeScoreInput());
    const score2 = calculateScore(makeScoreInput({ alliancesFormed: 2 }));
    expect(score2.cooperation).toBeGreaterThan(score1.cooperation);
  });
});

describe('game flow - multi-sector expansion', () => {
  it('player can claim nodes in different sectors', () => {
    const sectors = generateWorld(SEED);
    const sm = new SectorManager(sectors, SEED, 50);

    const sector00 = sm.getSector({ x: 0, y: 0 })!;
    const sector10 = sm.getSector({ x: 1, y: 0 })!;

    sm.claimNode(sector00.nodes[0].nodeId, PUBKEY_A);
    sm.claimNode(sector10.nodes[0].nodeId, PUBKEY_A);

    expect(sector00.nodes[0].owner).toBe(PUBKEY_A);
    expect(sector10.nodes[0].owner).toBe(PUBKEY_A);

    // Both should be in getOwnedNodes
    const owned = sm.getOwnedNodes(PUBKEY_A);
    expect(owned.length).toBe(2);
  });

  it('world generates lazily beyond initial grid', () => {
    const sectors = generateWorld(SEED);
    const sm = new SectorManager(sectors, SEED, 50);

    // Initial grid is 3x3 (-1 to 1)
    expect(sm.getSector({ x: 0, y: 0 })).toBeDefined();

    // Sector at (5, 5) should be lazily generated
    const farSector = sm.getSector({ x: 5, y: 5 });
    expect(farSector).toBeDefined();
    expect(farSector!.nodes.length).toBeGreaterThan(0);
    expect(farSector!.terrain).toBeDefined();
  });
});

describe('game flow - alliance manager integration', () => {
  it('alliance formation and member queries', () => {
    const am = new AllianceManager();

    const alliance: Alliance = {
      id: 'test-alliance-1',
      name: 'TestAlliance',
      members: [PUBKEY_A, PUBKEY_B],
      terms: { shareResources: true, shareTerritoryVision: true, nonAggression: true },
      formedAtTick: 5,
      expiresAtTick: 105,
    };

    am.set(alliance.id, alliance);

    // Query alliances for a player
    const playerAlliances = am.getPlayerAlliances(PUBKEY_A);
    expect(playerAlliances.length).toBe(1);
    expect(playerAlliances[0].name).toBe('TestAlliance');

    // Check if two players are allied
    expect(am.areAllied(PUBKEY_A, PUBKEY_B)).toBe(true);
    expect(am.areAllied(PUBKEY_A, PUBKEY_C)).toBe(false);
  });

  it('alliance expiry removes stale alliances', () => {
    const am = new AllianceManager();

    am.set('exp-alliance', {
      id: 'exp-alliance',
      name: 'Expired',
      members: [PUBKEY_A, PUBKEY_B],
      terms: { shareResources: true, shareTerritoryVision: true, nonAggression: true },
      formedAtTick: 0,
      expiresAtTick: 10,
    });

    expect(am.areAllied(PUBKEY_A, PUBKEY_B)).toBe(true);

    // Expire at tick 11
    const expired = am.expireAlliances(11);
    expect(expired.length).toBe(1);
    expect(am.areAllied(PUBKEY_A, PUBKEY_B)).toBe(false);
  });
});
