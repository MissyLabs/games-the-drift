/**
 * Tests for the calculateScore function in src/shared/scoring.ts.
 *
 * Verifies that each sub-score category (territory, exploration, cooperation)
 * is computed correctly from a ScoreInput snapshot, and that the weighted
 * overall score is derived from the three sub-scores.
 */

import { calculateScore } from '../src/shared/scoring.js';
import type { ScoreInput } from '../src/shared/scoring.js';
import {
  SCORE_NODE_CLAIMED,
  SCORE_STRUCTURE_BUILT,
  SCORE_MAX_LEVEL_STRUCTURE,
  SCORE_FIRST_SECTOR,
  SCORE_UNIQUE_SECTOR,
  SCORE_WEIGHT_TERRITORY,
  SCORE_WEIGHT_EXPLORATION,
  SCORE_WEIGHT_COOPERATION,
} from '../src/shared/constants.js';

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

function makeInput(overrides: Partial<ScoreInput> = {}): ScoreInput {
  return {
    pubkeyHex: 'aabbcc',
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

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('calculateScore', () => {
  describe('zero input', () => {
    it('produces zero for all sub-scores when all inputs are zero', () => {
      const result = calculateScore(makeInput());
      expect(result.territory).toBe(0);
      expect(result.exploration).toBe(0);
      expect(result.cooperation).toBe(0);
      expect(result.overall).toBe(0);
    });
  });

  describe('territory score', () => {
    it('awards SCORE_NODE_CLAIMED points per node owned', () => {
      const result = calculateScore(makeInput({ nodesOwned: 3 }));
      expect(result.territory).toBe(3 * SCORE_NODE_CLAIMED);
    });

    it('awards SCORE_STRUCTURE_BUILT points per completed structure', () => {
      const result = calculateScore(makeInput({ structuresBuilt: 2 }));
      expect(result.territory).toBe(2 * SCORE_STRUCTURE_BUILT);
    });

    it('awards SCORE_MAX_LEVEL_STRUCTURE bonus per max-level structure', () => {
      const result = calculateScore(makeInput({ maxLevelStructures: 1 }));
      expect(result.territory).toBe(1 * SCORE_MAX_LEVEL_STRUCTURE);
    });

    it('sums nodes, structures, and max-level structures correctly', () => {
      const input = makeInput({
        nodesOwned: 4,
        structuresBuilt: 3,
        maxLevelStructures: 1,
      });
      const expected =
        4 * SCORE_NODE_CLAIMED +
        3 * SCORE_STRUCTURE_BUILT +
        1 * SCORE_MAX_LEVEL_STRUCTURE;
      expect(calculateScore(input).territory).toBe(expected);
    });
  });

  describe('exploration score', () => {
    it('awards SCORE_FIRST_SECTOR points per first-entry sector', () => {
      const result = calculateScore(makeInput({ firstSectorEntries: 5 }));
      expect(result.exploration).toBe(5 * SCORE_FIRST_SECTOR);
    });

    it('awards SCORE_UNIQUE_SECTOR points per unique sector visited', () => {
      const result = calculateScore(makeInput({ uniqueSectorsVisited: 9 }));
      expect(result.exploration).toBe(9 * SCORE_UNIQUE_SECTOR);
    });

    it('sums first entries and unique sectors correctly', () => {
      const input = makeInput({ firstSectorEntries: 3, uniqueSectorsVisited: 7 });
      const expected = 3 * SCORE_FIRST_SECTOR + 7 * SCORE_UNIQUE_SECTOR;
      expect(calculateScore(input).exploration).toBe(expected);
    });
  });

  describe('cooperation score', () => {
    it('computes from alliances, co-builds, and transfers', () => {
      const input = makeInput({
        alliancesFormed: 2,
        coBuilds: 3,
        resourceTransfers: 5,
      });
      const result = calculateScore(input);
      // 2*5 + 3*2 + 5*1 = 10 + 6 + 5 = 21
      expect(result.cooperation).toBe(21);
    });

    it('is 0 when no cooperation actions taken', () => {
      const input = makeInput();
      expect(calculateScore(input).cooperation).toBe(0);
    });
  });

  describe('overall score', () => {
    it('is the weighted sum of territory, exploration, and cooperation', () => {
      const input = makeInput({
        nodesOwned: 5,
        structuresBuilt: 2,
        maxLevelStructures: 1,
        firstSectorEntries: 4,
        uniqueSectorsVisited: 6,
      });
      const result = calculateScore(input);
      const expected =
        result.territory * SCORE_WEIGHT_TERRITORY +
        result.exploration * SCORE_WEIGHT_EXPLORATION +
        result.cooperation * SCORE_WEIGHT_COOPERATION;
      expect(result.overall).toBeCloseTo(expected, 10);
    });

    it('overall is zero when all sub-scores are zero', () => {
      expect(calculateScore(makeInput()).overall).toBe(0);
    });

    it('overall reflects only territory when exploration and cooperation are zero', () => {
      const input = makeInput({ nodesOwned: 10 });
      const result = calculateScore(input);
      expect(result.overall).toBeCloseTo(
        result.territory * SCORE_WEIGHT_TERRITORY,
        10,
      );
    });
  });

  describe('pubkeyHex passthrough', () => {
    it('passes pubkeyHex through unchanged', () => {
      const hex = 'deadbeef01234567';
      const result = calculateScore(makeInput({ pubkeyHex: hex }));
      expect(result.pubkeyHex).toBe(hex);
    });
  });

  describe('first sector entries', () => {
    it('awards +2 per first-to-enter sector', () => {
      const result = calculateScore(makeInput({ firstSectorEntries: 5 }));
      expect(result.exploration).toBe(5 * SCORE_FIRST_SECTOR);
    });

    it('combines first-sector and unique-sector bonuses', () => {
      const result = calculateScore(makeInput({
        firstSectorEntries: 3,
        uniqueSectorsVisited: 7,
      }));
      expect(result.exploration).toBe(
        3 * SCORE_FIRST_SECTOR + 7 * SCORE_UNIQUE_SECTOR,
      );
    });
  });
});
