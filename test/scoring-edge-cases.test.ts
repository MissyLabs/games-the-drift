/**
 * Scoring edge case tests.
 *
 * Tests boundary conditions, degenerate inputs, and scoring formula
 * correctness for the full scoring pipeline.
 */

import { describe, it, expect } from 'vitest';
import { calculateScore, type ScoreInput } from '../src/shared/scoring.js';
import { ScoreManager } from '../src/host/score-manager.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState, Alliance } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const PUBKEY_A = 'a'.repeat(64);
const SEED = 'a'.repeat(64);

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    pubkeyHex: PUBKEY_A,
    peerId: 'peer-a',
    inventory: { CRYSTAL: 0 },
    nodesOwned: new Set<string>(),
    subscribedSectors: new Set<string>(),
    sectorsExplored: new Set<string>(),
    joinedTick: 0,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// calculateScore edge cases
// ---------------------------------------------------------------------------

describe('calculateScore edge cases', () => {
  const emptyInput: ScoreInput = {
    pubkeyHex: 'a'.repeat(64),
    nodesOwned: 0,
    structuresBuilt: 0,
    maxLevelStructures: 0,
    firstSectorEntries: 0,
    uniqueSectorsVisited: 0,
    alliancesFormed: 0,
    coBuilds: 0,
    resourceTransfers: 0,
  };

  it('returns 0 for completely empty input', () => {
    const score = calculateScore(emptyInput);
    expect(score.overall).toBe(0);
    expect(score.territory).toBe(0);
    expect(score.exploration).toBe(0);
    expect(score.cooperation).toBe(0);
  });

  it('territory score: 1 node = 1 point', () => {
    const score = calculateScore({ ...emptyInput, nodesOwned: 1 });
    expect(score.territory).toBe(1);
  });

  it('territory score: structures add 3 each', () => {
    const score = calculateScore({ ...emptyInput, nodesOwned: 1, structuresBuilt: 2 });
    expect(score.territory).toBe(1 + 6); // 1 node + 2*3 structures
  });

  it('territory score: max-level structures add 5 each', () => {
    const score = calculateScore({ ...emptyInput, nodesOwned: 1, structuresBuilt: 1, maxLevelStructures: 1 });
    expect(score.territory).toBe(1 + 3 + 5); // 1 node + 1*3 struct + 1*5 max
  });

  it('exploration score: first entrant gets +2 per sector', () => {
    const score = calculateScore({ ...emptyInput, firstSectorEntries: 1, uniqueSectorsVisited: 1 });
    expect(score.exploration).toBe(2 + 1); // +2 first + 1 unique
  });

  it('exploration score: unique sectors only', () => {
    const score = calculateScore({ ...emptyInput, uniqueSectorsVisited: 5 });
    expect(score.exploration).toBe(5); // 5 unique sectors * 1
  });

  it('cooperation score: alliance = 5, co-build = 2, transfer = 1', () => {
    const score = calculateScore({ ...emptyInput, alliancesFormed: 1, coBuilds: 3, resourceTransfers: 10 });
    expect(score.cooperation).toBe(5 + 6 + 10); // 1*5 + 3*2 + 10*1
  });

  it('overall score is weighted sum', () => {
    const score = calculateScore({
      ...emptyInput,
      nodesOwned: 10, structuresBuilt: 5, maxLevelStructures: 2,
      firstSectorEntries: 1, uniqueSectorsVisited: 3,
      alliancesFormed: 1, coBuilds: 2, resourceTransfers: 5,
    });

    const expectedTerritory = 10 + 15 + 10; // 10 nodes + 5*3 structs + 2*5 max
    const expectedExploration = 2 + 3; // 1 first*2 + 3 unique*1
    const expectedCooperation = 5 + 4 + 5; // 1 alliance + 2 co-builds + 5 transfers

    expect(score.territory).toBe(expectedTerritory);
    expect(score.exploration).toBe(expectedExploration);
    expect(score.cooperation).toBe(expectedCooperation);

    const expectedOverall = expectedTerritory * 0.4 + expectedExploration * 0.3 + expectedCooperation * 0.3;
    expect(score.overall).toBeCloseTo(expectedOverall, 5);
  });

  it('large values do not overflow', () => {
    const score = calculateScore({
      ...emptyInput,
      nodesOwned: 1000, structuresBuilt: 500, maxLevelStructures: 100,
      firstSectorEntries: 200, uniqueSectorsVisited: 200,
      alliancesFormed: 50, coBuilds: 100, resourceTransfers: 1000,
    });
    expect(Number.isFinite(score.overall)).toBe(true);
    expect(score.overall).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// ScoreManager computeScore integration
// ---------------------------------------------------------------------------

describe('ScoreManager.computeScore integration', () => {
  it('computes score for player with nodes and structures', () => {
    const sm = new ScoreManager();
    const sectors = generateWorld(SEED);
    const sectorManager = new SectorManager(sectors, SEED);

    // Claim a node
    const firstSector = sectorManager.getAllSectors().values().next().value;
    const node = firstSector.nodes[0];
    sectorManager.claimNode(node.nodeId, PUBKEY_A);

    const player = makePlayer({
      pubkeyHex: PUBKEY_A,
      nodesOwned: new Set([node.nodeId]),
      sectorsExplored: new Set(['0,0', '1,0']),
    });

    sm.recordSectorEntry(PUBKEY_A, '0,0');

    const score = sm.computeScore(
      PUBKEY_A, player, sectorManager, () => [],
    );

    expect(score).not.toBeNull();
    expect(score!.territory).toBeGreaterThan(0);
    expect(score!.exploration).toBeGreaterThan(0);
    expect(score!.overall).toBeGreaterThan(0);
  });

  it('first entrant bonus applies correctly', () => {
    const sm = new ScoreManager();
    const sectors = generateWorld(SEED);
    const sectorManager = new SectorManager(sectors, SEED);

    const player = makePlayer({
      sectorsExplored: new Set(['0,0']),
    });

    sm.recordSectorEntry(PUBKEY_A, '0,0');

    const score = sm.computeScore(
      PUBKEY_A, player, sectorManager, () => [],
    );

    expect(score!.exploration).toBeGreaterThanOrEqual(2); // At least +2 for first entrant
  });

  it('cooperation score reflects alliances', () => {
    const sm = new ScoreManager();
    const sectors = generateWorld(SEED);
    const sectorManager = new SectorManager(sectors, SEED);

    const player = makePlayer();
    sm.incrementCoBuilds(PUBKEY_A);
    sm.incrementCoBuilds(PUBKEY_A);
    sm.incrementResourceTransfers(PUBKEY_A);

    const alliances: Alliance[] = [
      { id: 'a1', name: 'test', members: [PUBKEY_A, 'b'.repeat(64)], terms: 'open', formedTick: 1 },
    ];

    const score = sm.computeScore(
      PUBKEY_A, player, sectorManager, () => alliances,
    );

    expect(score!.cooperation).toBeGreaterThan(0);
    // 1 alliance(5) + 2 co-builds(4) + 1 transfer(1) = 10
    expect(score!.cooperation).toBe(10);
  });
});
