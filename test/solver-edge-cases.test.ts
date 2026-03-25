/**
 * Solver edge case tests.
 *
 * Tests the challenge solver's concurrency guard, multi-type solving,
 * and edge cases around challenge types.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Solver } from '../src/player/solver.js';
import { generateTypedChallenge, verifySolution, verifyAnySolution } from '../src/host/challenge-generator.js';
import type { Challenge } from '../src/shared/types.js';

describe('Solver', () => {
  let solver: Solver;

  beforeEach(() => {
    solver = new Solver();
  });

  describe('concurrency guard', () => {
    it('returns null when already solving', async () => {
      const challenge = generateTypedChallenge('hash-preimage', 'concurrency-test', 8);

      // Start solving (don't await)
      const promise = solver.solve(challenge);

      // Try to solve again while first is in progress
      const result2 = await solver.solve(challenge);
      expect(result2).toBeNull();

      // Clean up
      await promise;
    });

    it('allows solving after previous solve completes', async () => {
      const challenge = generateTypedChallenge('hash-preimage', 'seq-test-1', 4);
      const result1 = await solver.solve(challenge);
      expect(result1).not.toBeNull();

      // Should be able to solve again
      const challenge2 = generateTypedChallenge('hash-preimage', 'seq-test-2', 4);
      const result2 = await solver.solve(challenge2);
      expect(result2).not.toBeNull();
    });
  });

  describe('hash-preimage solving', () => {
    it('produces valid solution for easy challenge', async () => {
      const challenge = generateTypedChallenge('hash-preimage', 'easy-test', 4);

      const result = await solver.solve(challenge);
      expect(result).not.toBeNull();
      expect(result!.preimage).toBeDefined();
      expect(result!.nonce).toBeDefined();

      // Verify the solution
      const valid = verifyAnySolution(challenge, result!.preimage, result!.nonce);
      expect(valid).toBe(true);
    });
  });
});

describe('Challenge generation and verification', () => {
  describe('hash-preimage challenges', () => {
    it('generates challenge with correct type and fields', () => {
      const challenge = generateTypedChallenge('hash-preimage', 'test-seed', 8);
      expect(challenge.type).toBe('hash-preimage');
      expect(challenge.target).toBeTruthy();
      expect(challenge.seed).toBeTruthy();
      expect(challenge.difficulty).toBe(8);
    });

    it('is deterministic for same inputs', () => {
      const c1 = generateTypedChallenge('hash-preimage', 'seed1', 8);
      const c2 = generateTypedChallenge('hash-preimage', 'seed1', 8);
      expect(c1.target).toBe(c2.target);
      expect(c1.seed).toBe(c2.seed);
      expect(c1.difficulty).toBe(c2.difficulty);
    });

    it('differs for different seeds', () => {
      const c1 = generateTypedChallenge('hash-preimage', 'seed1', 8);
      const c2 = generateTypedChallenge('hash-preimage', 'seed2', 8);
      expect(c1.seed).not.toBe(c2.seed);
    });

    it('preserves difficulty', () => {
      const c1 = generateTypedChallenge('hash-preimage', 'seed1', 12);
      const c2 = generateTypedChallenge('hash-preimage', 'seed1', 16);
      expect(c1.difficulty).toBe(12);
      expect(c2.difficulty).toBe(16);
    });
  });

  describe('optimization challenges', () => {
    it('generates challenge with correct type and params', () => {
      const challenge = generateTypedChallenge('optimization', 'test-seed', 8);
      expect(challenge.type).toBe('optimization');
      expect(challenge.target).toBeTruthy();
      expect(challenge.params).toBeDefined();
      expect(challenge.params!.coefficients).toBeDefined();
    });
  });

  describe('pattern-match challenges', () => {
    it('generates challenge with correct type and pattern', () => {
      const challenge = generateTypedChallenge('pattern-match', 'test-seed', 8);
      expect(challenge.type).toBe('pattern-match');
      expect(challenge.target).toBeTruthy();
      expect(challenge.params).toBeDefined();
      expect(challenge.params!.pattern).toBeDefined();
    });
  });

  describe('verifySolution', () => {
    it('rejects empty preimage with high difficulty', () => {
      const challenge = generateTypedChallenge('hash-preimage', 'test-verify', 20);
      expect(verifySolution(challenge, '', 0)).toBe(false);
    });

    it('rejects wrong preimage', () => {
      const challenge = generateTypedChallenge('hash-preimage', 'test-verify-2', 20);
      expect(verifySolution(challenge, 'wrong', 999)).toBe(false);
    });
  });

  describe('verifyAnySolution', () => {
    it('dispatches to correct verifier based on type', () => {
      const challenge = generateTypedChallenge('hash-preimage', 'test-any', 20);
      expect(verifyAnySolution(challenge, 'bad', 0)).toBe(false);
    });

    it('rejects invalid optimization solution', () => {
      const challenge = generateTypedChallenge('optimization', 'test-opt', 8);
      expect(verifyAnySolution(challenge, 'bad', 0)).toBe(false);
    });

    it('dispatches to pattern-match verifier', () => {
      const challenge = generateTypedChallenge('pattern-match', 'test-pat', 8);
      // Pattern-match verifier should run without error
      const result = verifyAnySolution(challenge, 'test-input', 42);
      expect(typeof result).toBe('boolean');
    });
  });
});
