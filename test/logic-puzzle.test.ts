/**
 * Tests for the logic-puzzle challenge type.
 *
 * Covers:
 * - Logic puzzle generation with deterministic constraints
 * - Verification with valid and invalid solutions
 * - Solver can find valid solutions
 * - Edge cases: empty constraints, out-of-range positions
 * - Integration with generateTypedChallenge
 */

import { describe, it, expect } from 'vitest';
import {
  verifyLogicPuzzle,
  solveLogicPuzzle,
  computeSolutionHash,
  verifyAnySolution,
  solveAnyChallenge,
  generateTypedChallenge,
} from '../src/host/challenge-generator.js';
import type { Challenge } from '../src/shared/types.js';

describe('Logic puzzle challenge type', () => {
  describe('verifyLogicPuzzle', () => {
    it('accepts a solution that satisfies all constraints', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'test-logic-seed-abc',
        params: {
          constraints: [
            { position: 0, mask: 0xF0, value: 0x00 }, // upper nibble of byte 0 must be 0
          ],
        },
      };

      // Find a solution that works
      const solution = solveLogicPuzzle(challenge);
      expect(solution).not.toBeNull();
      if (solution) {
        expect(verifyLogicPuzzle(challenge, solution.preimage, solution.nonce)).toBe(true);
      }
    });

    it('rejects a solution that does not satisfy constraints', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'test-logic-seed-abc',
        params: {
          constraints: [
            { position: 0, mask: 0xFF, value: 0x42 }, // byte 0 must be exactly 0x42
          ],
        },
      };

      // Use nonce 0 and check - likely fails
      const hash = computeSolutionHash(challenge.seed, challenge.seed.slice(0, 16), 0);
      const expected = (hash[0] & 0xFF) === 0x42;
      expect(verifyLogicPuzzle(challenge, challenge.seed.slice(0, 16), 0)).toBe(expected);
    });

    it('returns false when constraints are empty', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'test-seed',
        params: { constraints: [] },
      };
      expect(verifyLogicPuzzle(challenge, 'abc', 0)).toBe(false);
    });

    it('returns false when constraints are undefined', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'test-seed',
        params: {},
      };
      expect(verifyLogicPuzzle(challenge, 'abc', 0)).toBe(false);
    });

    it('returns false when params is undefined', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'test-seed',
      };
      expect(verifyLogicPuzzle(challenge, 'abc', 0)).toBe(false);
    });

    it('rejects out-of-range position', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'test-seed',
        params: {
          constraints: [
            { position: 100, mask: 0xFF, value: 0x00 }, // position beyond 32 bytes
          ],
        },
      };
      expect(verifyLogicPuzzle(challenge, 'abc', 0)).toBe(false);
    });

    it('rejects negative position', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'test-seed',
        params: {
          constraints: [
            { position: -1, mask: 0xFF, value: 0x00 },
          ],
        },
      };
      expect(verifyLogicPuzzle(challenge, 'abc', 0)).toBe(false);
    });
  });

  describe('solveLogicPuzzle', () => {
    it('finds a solution for simple nibble constraint', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'solve-logic-test-seed',
        params: {
          constraints: [
            { position: 5, mask: 0xF0, value: 0x30 }, // upper nibble of byte 5 = 3
          ],
        },
      };

      const solution = solveLogicPuzzle(challenge);
      expect(solution).not.toBeNull();
      if (solution) {
        const hash = computeSolutionHash(challenge.seed, solution.preimage, solution.nonce);
        expect((hash[5] & 0xF0)).toBe(0x30);
      }
    });

    it('finds a solution for two constraints', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'two-constraint-seed',
        params: {
          constraints: [
            { position: 0, mask: 0xF0, value: 0x00 },
            { position: 10, mask: 0xF0, value: 0x50 },
          ],
        },
      };

      const solution = solveLogicPuzzle(challenge, 2_000_000);
      expect(solution).not.toBeNull();
      if (solution) {
        expect(verifyLogicPuzzle(challenge, solution.preimage, solution.nonce)).toBe(true);
      }
    });

    it('returns null for impossible constraints', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'impossible',
        params: {
          constraints: [
            { position: 200, mask: 0xFF, value: 0x00 }, // position out of range
          ],
        },
      };

      const solution = solveLogicPuzzle(challenge, 100);
      expect(solution).toBeNull();
    });

    it('returns null for empty constraints', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'empty',
        params: { constraints: [] },
      };

      expect(solveLogicPuzzle(challenge)).toBeNull();
    });
  });

  describe('unified verification and solving', () => {
    it('verifyAnySolution dispatches to logic-puzzle verifier', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'unified-test',
        params: {
          constraints: [
            { position: 0, mask: 0xF0, value: 0x00 },
          ],
        },
      };

      const solution = solveAnyChallenge(challenge);
      expect(solution).not.toBeNull();
      if (solution) {
        expect(verifyAnySolution(challenge, solution.preimage, solution.nonce)).toBe(true);
      }
    });

    it('solveAnyChallenge dispatches to logic-puzzle solver', () => {
      const challenge: Challenge = {
        type: 'logic-puzzle',
        difficulty: 18,
        target: '0'.repeat(64),
        seed: 'any-solve-test',
        params: {
          constraints: [
            { position: 3, mask: 0xF0, value: 0x20 },
          ],
        },
      };

      const solution = solveAnyChallenge(challenge);
      expect(solution).not.toBeNull();
    });
  });

  describe('generateTypedChallenge', () => {
    it('generates a logic-puzzle challenge with constraints', () => {
      const challenge = generateTypedChallenge('logic-puzzle', 'gen-test-seed', 18);
      expect(challenge.type).toBe('logic-puzzle');
      expect(challenge.params?.constraints).toBeDefined();
      expect(challenge.params!.constraints!.length).toBeGreaterThan(0);
      expect(challenge.params!.constraints!.length).toBeLessThanOrEqual(2);

      for (const c of challenge.params!.constraints!) {
        expect(c.position).toBeGreaterThanOrEqual(0);
        expect(c.position).toBeLessThan(32);
        expect(c.mask).toBe(0xC0);
        expect(c.value).toBe(c.value & c.mask); // value should be masked
      }
    });

    it('generated logic-puzzle challenges are solvable', () => {
      for (let i = 0; i < 5; i++) {
        const challenge = generateTypedChallenge('logic-puzzle', `solvable-${i}`, 18);
        const solution = solveAnyChallenge(challenge, 2_000_000);
        expect(solution).not.toBeNull();
        if (solution) {
          expect(verifyAnySolution(challenge, solution.preimage, solution.nonce)).toBe(true);
        }
      }
    });

    it('generated constraints are deterministic', () => {
      const c1 = generateTypedChallenge('logic-puzzle', 'determinism-test', 18);
      const c2 = generateTypedChallenge('logic-puzzle', 'determinism-test', 18);
      expect(c1.params?.constraints).toEqual(c2.params?.constraints);
    });

    it('different seeds produce different constraints', () => {
      const c1 = generateTypedChallenge('logic-puzzle', 'seed-a', 18);
      const c2 = generateTypedChallenge('logic-puzzle', 'seed-b', 18);
      // At least one constraint should differ (positions or values)
      const str1 = JSON.stringify(c1.params?.constraints);
      const str2 = JSON.stringify(c2.params?.constraints);
      expect(str1).not.toBe(str2);
    });
  });
});
