/**
 * Scoring pipeline integration tests for The Drift.
 *
 * Exercises the full path from raw game state (SectorManager nodes /
 * structures) through ScoreManager.computeScore and down into
 * calculateScore, verifying concrete arithmetic at every layer.
 *
 * All tests use real SectorManager, ScoreManager, and calculateScore --
 * no mocking.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { calculateScore, type ScoreInput } from '../src/shared/scoring.js';
import { ScoreManager } from '../src/host/score-manager.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState, Alliance, NodeState } from '../src/shared/types.js';
import {
  SCORE_NODE_CLAIMED,
  SCORE_STRUCTURE_BUILT,
  SCORE_MAX_LEVEL_STRUCTURE,
  SCORE_FIRST_SECTOR,
  SCORE_UNIQUE_SECTOR,
  SCORE_ALLIANCE_FORMED,
  SCORE_CO_BUILD,
  SCORE_RESOURCE_TRANSFER,
  SCORE_WEIGHT_TERRITORY,
  SCORE_WEIGHT_EXPLORATION,
  SCORE_WEIGHT_COOPERATION,
} from '../src/shared/constants.js';

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const SEED = 'integrationtestintegrationtestintegrationtestintegrationtestinte';
const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PUBKEY_C = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';

function makePlayer(
  pubkey: string,
  sectors: string[] = [],
  overrides: Partial<PlayerState> = {},
): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: 'peer-' + pubkey.slice(0, 6),
    inventory: { CRYSTAL: 0, ORE: 0, PLASMA: 0 },
    subscribedSectors: new Set(sectors),
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set(),
    lastSeenTick: 0,
    joinedTick: 0,
    ...overrides,
  };
}

/** Build a minimal ScoreInput with everything zeroed except for provided overrides. */
function makeInput(overrides: Partial<ScoreInput> = {}): ScoreInput {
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

/** Returns a fresh SectorManager seeded with SEED. */
function makeSectorManager(): SectorManager {
  return new SectorManager(generateWorld(SEED), SEED);
}

// ---------------------------------------------------------------------------
// 1. Scoring constants match PLAN.md specification
// ---------------------------------------------------------------------------

describe('scoring constants match PLAN.md specification', () => {
  it('SCORE_NODE_CLAIMED equals 1', () => {
    expect(SCORE_NODE_CLAIMED).toBe(1);
  });

  it('SCORE_STRUCTURE_BUILT equals 3', () => {
    expect(SCORE_STRUCTURE_BUILT).toBe(3);
  });

  it('SCORE_MAX_LEVEL_STRUCTURE equals 5', () => {
    expect(SCORE_MAX_LEVEL_STRUCTURE).toBe(5);
  });

  it('SCORE_FIRST_SECTOR equals 2', () => {
    expect(SCORE_FIRST_SECTOR).toBe(2);
  });

  it('SCORE_UNIQUE_SECTOR equals 1', () => {
    expect(SCORE_UNIQUE_SECTOR).toBe(1);
  });

  it('SCORE_ALLIANCE_FORMED equals 5', () => {
    expect(SCORE_ALLIANCE_FORMED).toBe(5);
  });

  it('SCORE_CO_BUILD equals 2', () => {
    expect(SCORE_CO_BUILD).toBe(2);
  });

  it('SCORE_RESOURCE_TRANSFER equals 1', () => {
    expect(SCORE_RESOURCE_TRANSFER).toBe(1);
  });

  it('territory weight is 0.4, exploration 0.3, cooperation 0.3, and weights sum to 1', () => {
    expect(SCORE_WEIGHT_TERRITORY).toBe(0.4);
    expect(SCORE_WEIGHT_EXPLORATION).toBe(0.3);
    expect(SCORE_WEIGHT_COOPERATION).toBe(0.3);
    expect(SCORE_WEIGHT_TERRITORY + SCORE_WEIGHT_EXPLORATION + SCORE_WEIGHT_COOPERATION)
      .toBeCloseTo(1.0, 10);
  });
});

// ---------------------------------------------------------------------------
// 2. calculateScore: zero input yields zero output
// ---------------------------------------------------------------------------

describe('calculateScore: zero input yields zero output', () => {
  it('all sub-scores and overall are exactly 0 when ScoreInput is all zeros', () => {
    const result = calculateScore(makeInput());
    expect(result.territory).toBe(0);
    expect(result.exploration).toBe(0);
    expect(result.cooperation).toBe(0);
    expect(result.overall).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 3. calculateScore: only cooperation produces correct weighted overall
// ---------------------------------------------------------------------------

describe('calculateScore: only cooperation produces correct weighted overall', () => {
  it('overall equals cooperation * SCORE_WEIGHT_COOPERATION when territory and exploration are zero', () => {
    // 1 alliance (5) + 3 co-builds (6) + 2 transfers (2) = 13 cooperation
    const result = calculateScore(makeInput({
      alliancesFormed: 1,
      coBuilds: 3,
      resourceTransfers: 2,
    }));

    const expectedCooperation = 1 * SCORE_ALLIANCE_FORMED + 3 * SCORE_CO_BUILD + 2 * SCORE_RESOURCE_TRANSFER;
    expect(result.territory).toBe(0);
    expect(result.exploration).toBe(0);
    expect(result.cooperation).toBe(expectedCooperation);
    expect(result.overall).toBeCloseTo(expectedCooperation * SCORE_WEIGHT_COOPERATION, 10);
  });
});

// ---------------------------------------------------------------------------
// 4. Full game-state score: nodes, structures, exploration, cooperation
// ---------------------------------------------------------------------------

describe('full game-state score computation with real SectorManager', () => {
  let sectorManager: SectorManager;
  let scoreManager: ScoreManager;

  beforeEach(() => {
    sectorManager = makeSectorManager();
    scoreManager = new ScoreManager();
  });

  it('computes correct territory for player owning nodes and a completed structure', () => {
    // Claim two nodes in different sectors
    const sector00 = sectorManager.getSectorByKey('0,0')!;
    const sector10 = sectorManager.getSectorByKey('1,0')!;
    const nodeA = sector00.nodes[0];
    const nodeB = sector10.nodes[0];

    sectorManager.claimNode(nodeA.nodeId, PUBKEY_A);
    sectorManager.claimNode(nodeB.nodeId, PUBKEY_A);

    // Manually attach a fully-built level-1 structure to nodeA
    nodeA.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    const player = makePlayer(PUBKEY_A, ['0,0', '1,0']);
    const score = scoreManager.computeScore(PUBKEY_A, player, sectorManager, () => []);

    // territory = 2 nodes * 1 + 1 structure * 3 = 5
    expect(score.territory).toBe(2 * SCORE_NODE_CLAIMED + 1 * SCORE_STRUCTURE_BUILT);
    expect(score.pubkeyHex).toBe(PUBKEY_A);
  });

  it('includes max-level structure bonus in territory score', () => {
    const sector = sectorManager.getSectorByKey('0,0')!;
    const node = sector.nodes[0];
    sectorManager.claimNode(node.nodeId, PUBKEY_A);

    // Add one level-3 (max-level) completed structure
    node.structures.push({ type: 'extractor', level: 3, health: 100, buildProgress: 100 });

    const player = makePlayer(PUBKEY_A, ['0,0']);
    const score = scoreManager.computeScore(PUBKEY_A, player, sectorManager, () => []);

    // territory = 1 node * 1 + 1 structure * 3 + 1 max-level * 5 = 9
    const expectedTerritory = 1 * SCORE_NODE_CLAIMED + 1 * SCORE_STRUCTURE_BUILT + 1 * SCORE_MAX_LEVEL_STRUCTURE;
    expect(score.territory).toBe(expectedTerritory);
  });

  it('does not count incomplete (in-progress) structures in territory score', () => {
    const sector = sectorManager.getSectorByKey('0,0')!;
    const node = sector.nodes[0];
    sectorManager.claimNode(node.nodeId, PUBKEY_A);

    // Only in-progress structure (buildProgress < 100)
    node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 50 });

    const player = makePlayer(PUBKEY_A, ['0,0']);
    const score = scoreManager.computeScore(PUBKEY_A, player, sectorManager, () => []);

    // territory = 1 node only; incomplete structure not counted
    expect(score.territory).toBe(1 * SCORE_NODE_CLAIMED);
  });

  it('exploration score reflects first-sector entries and unique-sector count', () => {
    const player = makePlayer(PUBKEY_A, ['0,0', '1,0', '-1,0']);

    scoreManager.recordSectorEntry(PUBKEY_A, '0,0');  // first in this sector
    scoreManager.recordSectorEntry(PUBKEY_A, '1,0');  // first in this sector
    // '-1,0' visited but not recorded as first-entry (simulate another player beat them)
    scoreManager.recordSectorEntry(PUBKEY_B, '-1,0');
    scoreManager.recordSectorEntry(PUBKEY_A, '-1,0'); // not first

    const score = scoreManager.computeScore(PUBKEY_A, player, sectorManager, () => []);

    // exploration = 2 first-entries * 2 + 3 unique sectors * 1 = 7
    const expectedExploration = 2 * SCORE_FIRST_SECTOR + 3 * SCORE_UNIQUE_SECTOR;
    expect(score.exploration).toBe(expectedExploration);
  });

  it('computeScore cooperation includes alliances, co-builds, and transfers', () => {
    const player = makePlayer(PUBKEY_A);
    scoreManager.incrementCoBuilds(PUBKEY_A);
    scoreManager.incrementCoBuilds(PUBKEY_A);
    scoreManager.incrementCoBuilds(PUBKEY_A);
    scoreManager.incrementResourceTransfers(PUBKEY_A);
    scoreManager.incrementResourceTransfers(PUBKEY_A);

    const alliances: Alliance[] = [
      {
        id: 'al-1',
        name: 'Alpha Pact',
        members: [PUBKEY_A, PUBKEY_B],
        terms: { resourceSharing: true, coBuildEnabled: true, mutualDefense: false, duration: 0 },
        formedAtTick: 1,
        expiresAtTick: 0,
      },
    ];

    const score = scoreManager.computeScore(PUBKEY_A, player, sectorManager, () => alliances);

    // cooperation = 1 alliance * 5 + 3 co-builds * 2 + 2 transfers * 1 = 13
    const expectedCooperation = 1 * SCORE_ALLIANCE_FORMED + 3 * SCORE_CO_BUILD + 2 * SCORE_RESOURCE_TRANSFER;
    expect(score.cooperation).toBe(expectedCooperation);
  });

  it('overall score is the correct weighted sum of all three sub-scores', () => {
    const sector = sectorManager.getSectorByKey('0,0')!;
    const node = sector.nodes[0];
    sectorManager.claimNode(node.nodeId, PUBKEY_A);
    node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    const player = makePlayer(PUBKEY_A, ['0,0', '1,0']);
    scoreManager.recordSectorEntry(PUBKEY_A, '0,0');
    scoreManager.incrementCoBuilds(PUBKEY_A);

    const score = scoreManager.computeScore(PUBKEY_A, player, sectorManager, () => []);

    const expectedOverall =
      score.territory * SCORE_WEIGHT_TERRITORY +
      score.exploration * SCORE_WEIGHT_EXPLORATION +
      score.cooperation * SCORE_WEIGHT_COOPERATION;

    expect(score.overall).toBeCloseTo(expectedOverall, 10);
  });
});

// ---------------------------------------------------------------------------
// 5. ScoreManager.computeScore delegates correctly to calculateScore
// ---------------------------------------------------------------------------

describe('ScoreManager.computeScore delegates to calculateScore', () => {
  it('produces the same result as calling calculateScore directly with equivalent ScoreInput', () => {
    const sectorManager = makeSectorManager();
    const scoreManager = new ScoreManager();

    const sector = sectorManager.getSectorByKey('0,0')!;
    const node = sector.nodes[0];
    sectorManager.claimNode(node.nodeId, PUBKEY_A);
    node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    scoreManager.recordSectorEntry(PUBKEY_A, '0,0');
    scoreManager.recordSectorEntry(PUBKEY_A, '1,0');
    scoreManager.incrementCoBuilds(PUBKEY_A);
    scoreManager.incrementResourceTransfers(PUBKEY_A);

    const player = makePlayer(PUBKEY_A, ['0,0', '1,0']);

    const managerScore = scoreManager.computeScore(PUBKEY_A, player, sectorManager, () => []);

    // Build the equivalent ScoreInput manually and call calculateScore directly
    const directInput: ScoreInput = {
      pubkeyHex: PUBKEY_A,
      nodesOwned: 1,           // one claimed node in '0,0'
      structuresBuilt: 1,      // one complete structure
      maxLevelStructures: 0,   // level 1, not max
      firstSectorEntries: 2,   // first in both sectors
      uniqueSectorsVisited: 2, // player.sectorsExplored.size
      alliancesFormed: 0,
      coBuilds: 1,
      resourceTransfers: 1,
    };
    const directScore = calculateScore(directInput);

    expect(managerScore.territory).toBe(directScore.territory);
    expect(managerScore.exploration).toBe(directScore.exploration);
    expect(managerScore.cooperation).toBe(directScore.cooperation);
    expect(managerScore.overall).toBeCloseTo(directScore.overall, 10);
  });
});

// ---------------------------------------------------------------------------
// 6. Co-build tracking increments correctly
// ---------------------------------------------------------------------------

describe('co-build tracking increments correctly', () => {
  it('starts at 0 for unknown player and increments by 1 per call', () => {
    const sm = new ScoreManager();
    expect(sm.getCoBuilds(PUBKEY_A)).toBe(0);
    sm.incrementCoBuilds(PUBKEY_A);
    expect(sm.getCoBuilds(PUBKEY_A)).toBe(1);
    sm.incrementCoBuilds(PUBKEY_A);
    expect(sm.getCoBuilds(PUBKEY_A)).toBe(2);
  });

  it('tracks co-builds independently across multiple players', () => {
    const sm = new ScoreManager();
    sm.incrementCoBuilds(PUBKEY_A);
    sm.incrementCoBuilds(PUBKEY_B);
    sm.incrementCoBuilds(PUBKEY_B);
    sm.incrementCoBuilds(PUBKEY_C);
    sm.incrementCoBuilds(PUBKEY_C);
    sm.incrementCoBuilds(PUBKEY_C);

    expect(sm.getCoBuilds(PUBKEY_A)).toBe(1);
    expect(sm.getCoBuilds(PUBKEY_B)).toBe(2);
    expect(sm.getCoBuilds(PUBKEY_C)).toBe(3);
  });

  it('co-build count flows into cooperation sub-score at SCORE_CO_BUILD rate', () => {
    const sm = new ScoreManager();
    const sectorManager = makeSectorManager();
    sm.incrementCoBuilds(PUBKEY_A);
    sm.incrementCoBuilds(PUBKEY_A);

    const player = makePlayer(PUBKEY_A);
    const score = sm.computeScore(PUBKEY_A, player, sectorManager, () => []);

    expect(score.cooperation).toBe(2 * SCORE_CO_BUILD);
  });
});

// ---------------------------------------------------------------------------
// 7. Resource transfer tracking increments correctly
// ---------------------------------------------------------------------------

describe('resource transfer tracking increments correctly', () => {
  it('starts at 0 and increments by 1 per call', () => {
    const sm = new ScoreManager();
    expect(sm.getResourceTransfers(PUBKEY_A)).toBe(0);
    sm.incrementResourceTransfers(PUBKEY_A);
    sm.incrementResourceTransfers(PUBKEY_A);
    expect(sm.getResourceTransfers(PUBKEY_A)).toBe(2);
  });

  it('resource transfer count flows into cooperation sub-score at SCORE_RESOURCE_TRANSFER rate', () => {
    const sm = new ScoreManager();
    const sectorManager = makeSectorManager();
    sm.incrementResourceTransfers(PUBKEY_A);
    sm.incrementResourceTransfers(PUBKEY_A);
    sm.incrementResourceTransfers(PUBKEY_A);

    const player = makePlayer(PUBKEY_A);
    const score = sm.computeScore(PUBKEY_A, player, sectorManager, () => []);

    expect(score.cooperation).toBe(3 * SCORE_RESOURCE_TRANSFER);
  });
});

// ---------------------------------------------------------------------------
// 8. First sector visitor tracking
// ---------------------------------------------------------------------------

describe('first sector visitor tracking', () => {
  it('recordSectorEntry returns true only for the very first player per sector', () => {
    const sm = new ScoreManager();
    expect(sm.recordSectorEntry(PUBKEY_A, '0,0')).toBe(true);
    expect(sm.recordSectorEntry(PUBKEY_B, '0,0')).toBe(false);
    expect(sm.recordSectorEntry(PUBKEY_C, '0,0')).toBe(false);
  });

  it('first entrant for each sector wins the bonus independently', () => {
    const sm = new ScoreManager();
    // A is first in '0,0', B is first in '1,0'
    sm.recordSectorEntry(PUBKEY_A, '0,0');
    sm.recordSectorEntry(PUBKEY_B, '1,0');
    sm.recordSectorEntry(PUBKEY_A, '1,0'); // arrives after B

    expect(sm.countFirstSectorEntries(PUBKEY_A)).toBe(1);
    expect(sm.countFirstSectorEntries(PUBKEY_B)).toBe(1);
  });

  it('countFirstSectorEntries flows correctly into exploration sub-score', () => {
    const sm = new ScoreManager();
    const sectorManager = makeSectorManager();

    sm.recordSectorEntry(PUBKEY_A, '0,0');
    sm.recordSectorEntry(PUBKEY_A, '1,0');
    sm.recordSectorEntry(PUBKEY_A, '-1,0');

    const player = makePlayer(PUBKEY_A, ['0,0', '1,0', '-1,0']);
    const score = sm.computeScore(PUBKEY_A, player, sectorManager, () => []);

    // 3 first-entries * 2 + 3 unique * 1 = 9
    expect(score.exploration).toBe(3 * SCORE_FIRST_SECTOR + 3 * SCORE_UNIQUE_SECTOR);
  });
});

// ---------------------------------------------------------------------------
// 9. Score cleanup when player departs
// ---------------------------------------------------------------------------

describe('score cleanup when player departs', () => {
  it('removes co-build and transfer entries for players absent from active map', () => {
    const sm = new ScoreManager();
    sm.incrementCoBuilds(PUBKEY_A);
    sm.incrementCoBuilds(PUBKEY_B);
    sm.incrementResourceTransfers(PUBKEY_A);
    sm.incrementResourceTransfers(PUBKEY_C);

    const activePlayers = new Map<string, PlayerState>();
    activePlayers.set(PUBKEY_B, makePlayer(PUBKEY_B));

    const cleaned = sm.cleanup(activePlayers);

    // Departed: A's coBuilds, A's transfers, C's transfers = 3 entries removed
    expect(cleaned).toBe(3);
    expect(sm.getCoBuilds(PUBKEY_A)).toBe(0);
    expect(sm.getResourceTransfers(PUBKEY_A)).toBe(0);
    expect(sm.getResourceTransfers(PUBKEY_C)).toBe(0);
    // Remaining player B is unaffected
    expect(sm.getCoBuilds(PUBKEY_B)).toBe(1);
  });

  it('returns 0 cleaned when no players have departed', () => {
    const sm = new ScoreManager();
    sm.incrementCoBuilds(PUBKEY_A);

    const activePlayers = new Map<string, PlayerState>();
    activePlayers.set(PUBKEY_A, makePlayer(PUBKEY_A));

    expect(sm.cleanup(activePlayers)).toBe(0);
    expect(sm.getCoBuilds(PUBKEY_A)).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 10. Score persistence / restore from snapshot
// ---------------------------------------------------------------------------

describe('score persistence and restore from snapshot', () => {
  it('restores co-builds, transfers, sector visitors, and first entrants from snapshot', () => {
    const sm = new ScoreManager();
    sm.restore({
      coBuildsCount: { [PUBKEY_A]: 4, [PUBKEY_B]: 1 },
      resourceTransfersCount: { [PUBKEY_B]: 7 },
      firstSectorVisitors: [`${PUBKEY_A}:0,0`, `${PUBKEY_B}:1,0`],
      sectorFirstEntrant: { '0,0': PUBKEY_A, '1,0': PUBKEY_B },
    });

    expect(sm.getCoBuilds(PUBKEY_A)).toBe(4);
    expect(sm.getCoBuilds(PUBKEY_B)).toBe(1);
    expect(sm.getResourceTransfers(PUBKEY_B)).toBe(7);
    expect(sm.isFirstEntrant(PUBKEY_A, '0,0')).toBe(true);
    expect(sm.isFirstEntrant(PUBKEY_B, '1,0')).toBe(true);
    expect(sm.countFirstSectorEntries(PUBKEY_A)).toBe(1);
    expect(sm.countFirstSectorEntries(PUBKEY_B)).toBe(1);
  });

  it('score computed after restore matches score computed before serialization', () => {
    const sm1 = new ScoreManager();
    const sectorManager = makeSectorManager();

    const sector = sectorManager.getSectorByKey('0,0')!;
    const node = sector.nodes[0];
    sectorManager.claimNode(node.nodeId, PUBKEY_A);
    node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    sm1.recordSectorEntry(PUBKEY_A, '0,0');
    sm1.incrementCoBuilds(PUBKEY_A);
    sm1.incrementResourceTransfers(PUBKEY_A);

    const player = makePlayer(PUBKEY_A, ['0,0']);
    const scoreBefore = sm1.computeScore(PUBKEY_A, player, sectorManager, () => []);

    // Serialize
    const snapshot = {
      coBuildsCount: Object.fromEntries(sm1.getCoBuildsMap()),
      resourceTransfersCount: Object.fromEntries(sm1.getResourceTransfersMap()),
      firstSectorVisitors: [...sm1.getFirstSectorVisitors()],
      sectorFirstEntrant: Object.fromEntries(sm1.getSectorFirstEntrant()),
    };

    // Restore into a fresh ScoreManager
    const sm2 = new ScoreManager();
    sm2.restore(snapshot);

    const scoreAfter = sm2.computeScore(PUBKEY_A, player, sectorManager, () => []);

    expect(scoreAfter.territory).toBe(scoreBefore.territory);
    expect(scoreAfter.exploration).toBe(scoreBefore.exploration);
    expect(scoreAfter.cooperation).toBe(scoreBefore.cooperation);
    expect(scoreAfter.overall).toBeCloseTo(scoreBefore.overall, 10);
  });

  it('handles empty snapshot without throwing', () => {
    const sm = new ScoreManager();
    expect(() => sm.restore({})).not.toThrow();
    expect(sm.getCoBuilds(PUBKEY_A)).toBe(0);
    expect(sm.getResourceTransfers(PUBKEY_A)).toBe(0);
  });
});
