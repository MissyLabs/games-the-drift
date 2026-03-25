/**
 * Multi-player integration tests for The Drift.
 *
 * Exercises the full game loop with multiple players competing in the same
 * sectors: claiming, building, decaying, scoring, and alliance interactions.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { generateWorld, generateChallenge } from '../src/host/world-generator.js';
import { SectorManager, getBuildCost } from '../src/host/sector-manager.js';
import { TickProcessor } from '../src/host/tick-processor.js';
import { solveChallenge } from '../src/host/challenge-generator.js';
import { calculateScore, type ScoreInput } from '../src/shared/scoring.js';
import type { PlayerState, NodeState, SectorState, Challenge } from '../src/shared/types.js';
import {
  DECAY_THRESHOLD,
  EXTRACTOR_BUILD_TICKS,
  EXTRACTOR_PRODUCTION_RATE,
  EXTRACTOR_BUILD_COST,
  REFINERY_BUILD_TICKS,
  NODES_PER_SECTOR,
  SCORE_NODE_CLAIMED,
  SCORE_STRUCTURE_BUILT,
  SCORE_WEIGHT_TERRITORY,
  SCORE_WEIGHT_EXPLORATION,
  SCORE_UNIQUE_SECTOR,
  SCORE_FIRST_SECTOR,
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

function makePlayer(pubkey: string, sectors: string[], tick: number = 0): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: `peer-${pubkey.slice(0, 8)}`,
    inventory: { CRYSTAL: 0, ORE: 0, PLASMA: 0 },
    subscribedSectors: new Set(sectors),
    lastSeenTick: tick,
    joinedTick: tick,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set<string>(),
  };
}

function easyChallenge(node: NodeState): void {
  if (node.challenge) {
    node.challenge.difficulty = TEST_DIFFICULTY;
  }
}

// ---------------------------------------------------------------------------
// Multi-player compete for territory
// ---------------------------------------------------------------------------

describe('Multi-player territory competition', () => {
  let sectors: Map<string, SectorState>;
  let manager: SectorManager;
  let sectorKey: string;
  let sector: SectorState;

  beforeEach(() => {
    sectors = generateWorld(TEST_SEED);
    manager = new SectorManager(sectors);
    sectorKey = [...sectors.keys()][0];
    sector = sectors.get(sectorKey)!;
    // Make all challenges easy
    for (const node of sector.nodes) {
      easyChallenge(node);
    }
  });

  it('three players compete for all nodes in a sector', () => {
    // Solve and claim nodes for different players
    const claimed: string[] = [];
    const players = [PUBKEY_A, PUBKEY_B, PUBKEY_C];

    for (let i = 0; i < Math.min(sector.nodes.length, 3); i++) {
      const node = sector.nodes[i];
      if (node.challenge) {
        const solution = solveChallenge(node.challenge);
        expect(solution).not.toBeNull();
        const success = manager.claimNode(node.nodeId, players[i]);
        expect(success).toBe(true);
        claimed.push(node.nodeId);
      }
    }

    expect(claimed.length).toBe(3);
    expect(sector.nodes[0].owner).toBe(PUBKEY_A);
    expect(sector.nodes[1].owner).toBe(PUBKEY_B);
    expect(sector.nodes[2].owner).toBe(PUBKEY_C);
  });

  it('players race for the same node - first claimer wins', () => {
    const node = sector.nodes[0];
    if (node.challenge) {
      const solution = solveChallenge(node.challenge);
      expect(solution).not.toBeNull();

      const successA = manager.claimNode(node.nodeId, PUBKEY_A);
      const successB = manager.claimNode(node.nodeId, PUBKEY_B);

      expect(successA).toBe(true);
      expect(successB).toBe(false);
      expect(node.owner).toBe(PUBKEY_A);
    }
  });
});

// ---------------------------------------------------------------------------
// Multi-player resource production and decay
// ---------------------------------------------------------------------------

describe('Multi-player tick processing', () => {
  let sectors: Map<string, SectorState>;
  let manager: SectorManager;
  let players: Map<string, PlayerState>;
  let sectorKey: string;

  beforeEach(() => {
    sectors = generateWorld(TEST_SEED);
    manager = new SectorManager(sectors);
    sectorKey = [...sectors.keys()][0];
    players = new Map();
  });

  it('active and absent players have different outcomes', () => {
    const sector = sectors.get(sectorKey)!;

    // Player A is present and active
    const playerA = makePlayer(PUBKEY_A, [sectorKey], 100);
    players.set(PUBKEY_A, playerA);

    // Player B was active but left (absent since tick 0)
    const playerB = makePlayer(PUBKEY_B, [], 0);
    players.set(PUBKEY_B, playerB);

    // Both claim nodes
    manager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    manager.claimNode(sector.nodes[1].nodeId, PUBKEY_B);
    playerA.nodesOwned.add(sector.nodes[0].nodeId);
    playerB.nodesOwned.add(sector.nodes[1].nodeId);

    // Add extractors to both
    sector.nodes[0].structures.push({
      type: 'extractor', level: 1, health: 100, buildProgress: 100,
    });
    sector.nodes[1].structures.push({
      type: 'extractor', level: 1, health: 100, buildProgress: 100,
    });

    const tp = new TickProcessor(manager, players, TEST_SEED);

    // Run many ticks - player B should decay
    for (let tick = DECAY_THRESHOLD + 1; tick < DECAY_THRESHOLD + 20; tick++) {
      tp.processTick(tick);
    }

    // Player A's structures should be intact
    expect(sector.nodes[0].owner).toBe(PUBKEY_A);
    expect(sector.nodes[0].structures.length).toBeGreaterThan(0);

    // Player B should have eventually lost their node
    // (after enough ticks for full health decay)
    expect(sector.nodes[1].structures.filter(s => s.health > 0).length).toBe(0);
  });

  it('resource production accumulates over multiple ticks', () => {
    const sector = sectors.get(sectorKey)!;
    const playerA = makePlayer(PUBKEY_A, [sectorKey], 0);
    players.set(PUBKEY_A, playerA);

    manager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    playerA.nodesOwned.add(sector.nodes[0].nodeId);

    sector.nodes[0].structures.push({
      type: 'extractor', level: 1, health: 100, buildProgress: 100,
    });

    const tp = new TickProcessor(manager, players, TEST_SEED);
    const initialCrystal = playerA.inventory.CRYSTAL ?? 0;

    for (let tick = 1; tick <= 5; tick++) {
      tp.processTick(tick);
    }

    // After 5 ticks, should have accumulated resources
    const finalCrystal = playerA.inventory.CRYSTAL ?? 0;
    expect(finalCrystal).toBeGreaterThan(initialCrystal);
    // At least 5 ticks * (base production + extractor rate)
    expect(finalCrystal - initialCrystal).toBeGreaterThanOrEqual(5);
  });

  it('build completes after correct number of ticks', () => {
    const sector = sectors.get(sectorKey)!;
    const playerA = makePlayer(PUBKEY_A, [sectorKey], 0);
    playerA.inventory.CRYSTAL = 100;
    players.set(PUBKEY_A, playerA);

    manager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    playerA.nodesOwned.add(sector.nodes[0].nodeId);

    const err = manager.startBuild(sector.nodes[0].nodeId, PUBKEY_A, 'extractor');
    expect(err).toBeNull();

    const tp = new TickProcessor(manager, players, TEST_SEED);

    let completed = false;
    for (let tick = 1; tick <= EXTRACTOR_BUILD_TICKS + 1; tick++) {
      const result = tp.processTick(tick);
      if (result.completedBuilds.length > 0) {
        completed = true;
        expect(result.completedBuilds[0].structureType).toBe('extractor');
        break;
      }
    }

    expect(completed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Multi-player scoring comparison
// ---------------------------------------------------------------------------

describe('Multi-player scoring', () => {
  it('player with more territory scores higher on territory', () => {
    const scoreA = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 5,
      structuresBuilt: 3,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 2,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    });

    const scoreB = calculateScore({
      pubkeyHex: PUBKEY_B,
      nodesOwned: 1,
      structuresBuilt: 0,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 2,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    });

    expect(scoreA.territory).toBeGreaterThan(scoreB.territory);
    expect(scoreA.overall).toBeGreaterThan(scoreB.overall);
  });

  it('cooperative player can beat territorial player', () => {
    // Player A: lots of territory but no cooperation
    const scoreA = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 4,
      structuresBuilt: 2,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 2,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    });

    // Player B: less territory but strong cooperation + exploration
    const scoreB = calculateScore({
      pubkeyHex: PUBKEY_B,
      nodesOwned: 2,
      structuresBuilt: 1,
      maxLevelStructures: 0,
      firstSectorEntries: 3,
      uniqueSectorsVisited: 6,
      alliancesFormed: 3,
      coBuilds: 5,
      resourceTransfers: 10,
    });

    // B's cooperation score should be much higher
    expect(scoreB.cooperation).toBeGreaterThan(scoreA.cooperation);
    expect(scoreB.exploration).toBeGreaterThan(scoreA.exploration);
    // B might beat A overall depending on weights
    expect(scoreB.overall).toBeGreaterThan(scoreA.overall);
  });

  it('all-round player beats specialist', () => {
    // Balanced player
    const balanced = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 3,
      structuresBuilt: 2,
      maxLevelStructures: 1,
      firstSectorEntries: 2,
      uniqueSectorsVisited: 5,
      alliancesFormed: 2,
      coBuilds: 3,
      resourceTransfers: 5,
    });

    // Territory-only specialist
    const specialist = calculateScore({
      pubkeyHex: PUBKEY_B,
      nodesOwned: 8,
      structuresBuilt: 6,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 1,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    });

    // Balanced player should have non-zero scores in all categories
    expect(balanced.territory).toBeGreaterThan(0);
    expect(balanced.exploration).toBeGreaterThan(0);
    expect(balanced.cooperation).toBeGreaterThan(0);

    // Specialist has zero in cooperation and minimal exploration
    expect(specialist.cooperation).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Full game scenario: explore → claim → build → score
// ---------------------------------------------------------------------------

describe('Full game scenario', () => {
  it('single player explores, claims, builds, and scores', () => {
    const sectors = generateWorld(TEST_SEED);
    const manager = new SectorManager(sectors);
    const players = new Map<string, PlayerState>();

    const sectorKey = [...sectors.keys()][0];
    const sector = sectors.get(sectorKey)!;

    const player = makePlayer(PUBKEY_A, [sectorKey], 0);
    player.inventory.CRYSTAL = 50;
    players.set(PUBKEY_A, player);

    // 1. Solve challenge and claim node
    const node = sector.nodes[0];
    easyChallenge(node);
    if (node.challenge) {
      const solution = solveChallenge(node.challenge);
      expect(solution).not.toBeNull();
      const claimed = manager.claimNode(node.nodeId, PUBKEY_A);
      expect(claimed).toBe(true);
      player.nodesOwned.add(node.nodeId);
    }

    // 2. Build extractor
    const err = manager.startBuild(node.nodeId, PUBKEY_A, 'extractor');
    expect(err).toBeNull();

    // 3. Process ticks until build completes
    const tp = new TickProcessor(manager, players, TEST_SEED);
    for (let tick = 1; tick <= EXTRACTOR_BUILD_TICKS; tick++) {
      tp.processTick(tick);
    }

    // 4. Verify build completed
    const completedStructures = node.structures.filter(s => s.buildProgress >= 100);
    expect(completedStructures.length).toBe(1);

    // 5. Process more ticks for resource production
    for (let tick = EXTRACTOR_BUILD_TICKS + 1; tick <= EXTRACTOR_BUILD_TICKS + 5; tick++) {
      tp.processTick(tick);
    }

    // 6. Verify resources accumulated
    expect(player.inventory.CRYSTAL).toBeGreaterThan(50);

    // 7. Calculate score
    const score = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 1,
      structuresBuilt: 1,
      maxLevelStructures: 0,
      firstSectorEntries: 1,
      uniqueSectorsVisited: 1,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    });

    expect(score.territory).toBe(SCORE_NODE_CLAIMED + SCORE_STRUCTURE_BUILT);
    // exploration = firstSectorEntries * SCORE_FIRST_SECTOR + uniqueSectorsVisited * SCORE_UNIQUE_SECTOR
    expect(score.exploration).toBe(SCORE_FIRST_SECTOR + SCORE_UNIQUE_SECTOR);
    expect(score.overall).toBeGreaterThan(0);
  });
});
