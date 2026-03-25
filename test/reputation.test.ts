/**
 * Tests for the cross-game reputation computer.
 *
 * Verifies that reputation scores are correctly derived from ledger entries
 * according to the specification in docs/03-cross-game-systems.md §1.2.6.
 */

import { describe, it, expect } from 'vitest';
import { computeReputationFromLedger, computePlayerReputation } from '../src/shared/reputation.js';
import type { LedgerEntry } from '../src/shared/types.js';
import {
  SCORE_NODE_CLAIMED,
  SCORE_STRUCTURE_BUILT,
  SCORE_MAX_LEVEL_STRUCTURE,
  SCORE_FIRST_SECTOR,
  SCORE_UNIQUE_SECTOR,
  SCORE_ALLIANCE_FORMED,
  SCORE_RESOURCE_TRANSFER,
  SCORE_WEIGHT_TERRITORY,
  SCORE_WEIGHT_EXPLORATION,
  SCORE_WEIGHT_COOPERATION,
  MAX_STRUCTURE_LEVEL,
} from '../src/shared/constants.js';

const PLAYER_A = 'a'.repeat(64);
const PLAYER_B = 'b'.repeat(64);

function makeLedgerEntry(type: string, tick: number, data: Record<string, unknown>): LedgerEntry {
  return { type: type as any, tick, timestamp: Date.now(), data, signature: '' };
}

// ---------------------------------------------------------------------------

describe('computeReputationFromLedger', () => {
  it('returns empty map for no entries', () => {
    const scores = computeReputationFromLedger([]);
    expect(scores.size).toBe(0);
  });

  it('computes territory score from claims', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:claim', 1, { owner: PLAYER_A, sector: { x: 0, y: 0 }, nodeId: 'n1' }),
      makeLedgerEntry('drift:claim', 2, { owner: PLAYER_A, sector: { x: 0, y: 0 }, nodeId: 'n2' }),
    ];
    const scores = computeReputationFromLedger(entries);
    const score = scores.get(PLAYER_A)!;
    expect(score.territory).toBe(2 * SCORE_NODE_CLAIMED);
  });

  it('computes territory score from structures', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:build', 1, { builder: PLAYER_A, nodeId: 'n1', sector: { x: 0, y: 0 }, structure: 'extractor', level: 1 }),
      makeLedgerEntry('drift:build', 2, { builder: PLAYER_A, nodeId: 'n2', sector: { x: 0, y: 0 }, structure: 'refinery', level: 1 }),
    ];
    const scores = computeReputationFromLedger(entries);
    expect(scores.get(PLAYER_A)!.territory).toBe(2 * SCORE_STRUCTURE_BUILT);
  });

  it('awards max-level structure bonus', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:build', 1, { builder: PLAYER_A, nodeId: 'n1', sector: { x: 0, y: 0 }, structure: 'extractor', level: MAX_STRUCTURE_LEVEL, isUpgrade: true }),
    ];
    const scores = computeReputationFromLedger(entries);
    expect(scores.get(PLAYER_A)!.territory).toBe(
      SCORE_STRUCTURE_BUILT + SCORE_MAX_LEVEL_STRUCTURE,
    );
  });

  it('subtracts decayed structures from territory', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:build', 1, { builder: PLAYER_A, nodeId: 'n1', sector: { x: 0, y: 0 }, structure: 'extractor', level: 1 }),
      makeLedgerEntry('drift:build', 2, { builder: PLAYER_A, nodeId: 'n2', sector: { x: 0, y: 0 }, structure: 'extractor', level: 1 }),
      makeLedgerEntry('drift:decay', 5, { formerOwner: PLAYER_A, nodeId: 'n1', sector: { x: 0, y: 0 }, structure: 'extractor' }),
    ];
    const scores = computeReputationFromLedger(entries);
    // 2 structures built, 1 decayed => net 1 structure
    expect(scores.get(PLAYER_A)!.territory).toBe(1 * SCORE_STRUCTURE_BUILT);
  });

  it('territory never goes below zero from decay', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:build', 1, { builder: PLAYER_A, nodeId: 'n1', sector: { x: 0, y: 0 }, structure: 'extractor', level: 1 }),
      makeLedgerEntry('drift:decay', 5, { formerOwner: PLAYER_A, nodeId: 'n1' }),
      makeLedgerEntry('drift:decay', 6, { formerOwner: PLAYER_A, nodeId: 'n2' }),
    ];
    const scores = computeReputationFromLedger(entries);
    // 1 structure, 2 decays => net structures = max(0, 1-2) = 0
    // But still has claims=0, so territory = 0
    expect(scores.get(PLAYER_A)!.territory).toBeGreaterThanOrEqual(0);
  });

  it('awards first-sector-entry bonus', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:claim', 1, { owner: PLAYER_A, sector: { x: 0, y: 0 }, nodeId: 'n1' }),
      makeLedgerEntry('drift:claim', 2, { owner: PLAYER_B, sector: { x: 0, y: 0 }, nodeId: 'n2' }),
    ];
    const scores = computeReputationFromLedger(entries);
    // Player A was first in sector 0,0
    expect(scores.get(PLAYER_A)!.exploration).toBe(
      SCORE_FIRST_SECTOR + SCORE_UNIQUE_SECTOR,
    );
    // Player B was not first, but visited the sector
    expect(scores.get(PLAYER_B)!.exploration).toBe(SCORE_UNIQUE_SECTOR);
  });

  it('tracks unique sectors visited', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:claim', 1, { owner: PLAYER_A, sector: { x: 0, y: 0 }, nodeId: 'n1' }),
      makeLedgerEntry('drift:claim', 2, { owner: PLAYER_A, sector: { x: 1, y: 0 }, nodeId: 'n2' }),
      makeLedgerEntry('drift:claim', 3, { owner: PLAYER_A, sector: { x: 0, y: 0 }, nodeId: 'n3' }),
    ];
    const scores = computeReputationFromLedger(entries);
    // 2 unique sectors, 2 first entries
    expect(scores.get(PLAYER_A)!.exploration).toBe(
      2 * SCORE_FIRST_SECTOR + 2 * SCORE_UNIQUE_SECTOR,
    );
  });

  it('computes cooperation score from alliances', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:alliance', 1, { members: [PLAYER_A, PLAYER_B], name: 'TestAlliance' }),
    ];
    const scores = computeReputationFromLedger(entries);
    expect(scores.get(PLAYER_A)!.cooperation).toBe(SCORE_ALLIANCE_FORMED);
    expect(scores.get(PLAYER_B)!.cooperation).toBe(SCORE_ALLIANCE_FORMED);
  });

  it('computes cooperation score from transfers', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:transfer', 1, { sender: PLAYER_A, recipient: PLAYER_B, resourceType: 'CRYSTAL', quantity: 10 }),
      makeLedgerEntry('drift:transfer', 2, { sender: PLAYER_A, recipient: PLAYER_B, resourceType: 'ORE', quantity: 5 }),
    ];
    const scores = computeReputationFromLedger(entries);
    expect(scores.get(PLAYER_A)!.cooperation).toBe(2 * SCORE_RESOURCE_TRANSFER);
  });

  it('computes weighted overall score', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:claim', 1, { owner: PLAYER_A, sector: { x: 0, y: 0 }, nodeId: 'n1' }),
      makeLedgerEntry('drift:build', 2, { builder: PLAYER_A, nodeId: 'n1', sector: { x: 0, y: 0 }, structure: 'extractor', level: 1 }),
      makeLedgerEntry('drift:alliance', 3, { members: [PLAYER_A, PLAYER_B], name: 'Allies' }),
    ];
    const score = computeReputationFromLedger(entries).get(PLAYER_A)!;

    const expectedTerritory = SCORE_NODE_CLAIMED + SCORE_STRUCTURE_BUILT;
    const expectedExploration = SCORE_FIRST_SECTOR + SCORE_UNIQUE_SECTOR;
    const expectedCooperation = SCORE_ALLIANCE_FORMED;
    const expectedOverall =
      expectedTerritory * SCORE_WEIGHT_TERRITORY +
      expectedExploration * SCORE_WEIGHT_EXPLORATION +
      expectedCooperation * SCORE_WEIGHT_COOPERATION;

    expect(score.territory).toBe(expectedTerritory);
    expect(score.exploration).toBe(expectedExploration);
    expect(score.cooperation).toBe(expectedCooperation);
    expect(score.overall).toBeCloseTo(expectedOverall, 5);
  });

  it('ignores craft actions in build count', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:build', 1, { action: 'craft', crafter: PLAYER_A, recipeId: 'smelt-ore', nodeId: 'n1', sector: { x: 0, y: 0 } }),
    ];
    const scores = computeReputationFromLedger(entries);
    // Craft actions should not create an accumulator via builder
    const score = scores.get(PLAYER_A);
    expect(score).toBeUndefined();
  });

  it('handles multiple players independently', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:claim', 1, { owner: PLAYER_A, sector: { x: 0, y: 0 }, nodeId: 'n1' }),
      makeLedgerEntry('drift:claim', 2, { owner: PLAYER_B, sector: { x: 1, y: 0 }, nodeId: 'n2' }),
      makeLedgerEntry('drift:claim', 3, { owner: PLAYER_A, sector: { x: 1, y: 0 }, nodeId: 'n3' }),
    ];
    const scores = computeReputationFromLedger(entries);
    expect(scores.size).toBe(2);
    expect(scores.get(PLAYER_A)!.territory).toBe(2 * SCORE_NODE_CLAIMED);
    expect(scores.get(PLAYER_B)!.territory).toBe(1 * SCORE_NODE_CLAIMED);
  });

  it('is deterministic across multiple runs', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:claim', 1, { owner: PLAYER_A, sector: { x: 0, y: 0 }, nodeId: 'n1' }),
      makeLedgerEntry('drift:build', 2, { builder: PLAYER_A, nodeId: 'n1', sector: { x: 0, y: 0 }, structure: 'extractor', level: 1 }),
      makeLedgerEntry('drift:alliance', 3, { members: [PLAYER_A, PLAYER_B] }),
      makeLedgerEntry('drift:transfer', 4, { sender: PLAYER_B, recipient: PLAYER_A, resourceType: 'CRYSTAL', quantity: 50 }),
    ];

    const scores1 = computeReputationFromLedger(entries);
    const scores2 = computeReputationFromLedger(entries);

    expect(scores1.get(PLAYER_A)!.overall).toBe(scores2.get(PLAYER_A)!.overall);
    expect(scores1.get(PLAYER_B)!.overall).toBe(scores2.get(PLAYER_B)!.overall);
  });
});

// ---------------------------------------------------------------------------

describe('computePlayerReputation', () => {
  it('returns undefined for unknown player', () => {
    const result = computePlayerReputation([], 'unknown');
    expect(result).toBeUndefined();
  });

  it('returns score for known player', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:claim', 1, { owner: PLAYER_A, sector: { x: 0, y: 0 }, nodeId: 'n1' }),
    ];
    const result = computePlayerReputation(entries, PLAYER_A);
    expect(result).toBeDefined();
    expect(result!.pubkeyHex).toBe(PLAYER_A);
    expect(result!.territory).toBe(SCORE_NODE_CLAIMED);
  });

  it('ignores entries from other players', () => {
    const entries: LedgerEntry[] = [
      makeLedgerEntry('drift:claim', 1, { owner: PLAYER_A, sector: { x: 0, y: 0 }, nodeId: 'n1' }),
      makeLedgerEntry('drift:claim', 2, { owner: PLAYER_B, sector: { x: 1, y: 0 }, nodeId: 'n2' }),
    ];
    const result = computePlayerReputation(entries, PLAYER_B);
    expect(result!.territory).toBe(SCORE_NODE_CLAIMED);
  });
});
