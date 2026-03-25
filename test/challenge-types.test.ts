/**
 * Tests for the multi-challenge-type system: hash-preimage, optimization, pattern-match, and logic-puzzle.
 */

import { describe, it, expect } from 'vitest';
import {
  hasLeadingZeroBits,
  computeSolutionHash,
  verifySolution,
  verifyAnySolution,
  verifyOptimization,
  verifyPatternMatch,
  evaluateOptimization,
  countPatternOccurrences,
  solveChallenge,
  solveAnyChallenge,
  solveOptimization,
  solvePatternMatch,
  generateTypedChallenge,
} from '../src/host/challenge-generator.js';
import { generateChallenge, chooseChallengeType } from '../src/host/world-generator.js';
import type { Challenge } from '../src/shared/types.js';

const SEED = 'a'.repeat(64);
const NODE_ID = 'n-0.0.0';

// ---------------------------------------------------------------------------
// generateTypedChallenge
// ---------------------------------------------------------------------------

describe('generateTypedChallenge', () => {
  it('creates a hash-preimage challenge', () => {
    const c = generateTypedChallenge('hash-preimage', SEED, 18);
    expect(c.type).toBe('hash-preimage');
    expect(c.difficulty).toBe(18);
    expect(c.seed).toBe(SEED);
    expect(c.target).toHaveLength(64);
    expect(c.params).toBeUndefined();
  });

  it('creates an optimization challenge with coefficients and target score', () => {
    const c = generateTypedChallenge('optimization', SEED, 18);
    expect(c.type).toBe('optimization');
    expect(c.params).toBeDefined();
    expect(c.params!.coefficients).toBeInstanceOf(Array);
    expect(c.params!.coefficients!.length).toBe(8);
    expect(c.params!.targetScore).toBeGreaterThan(0);
    // All coefficients should be in range 1-16
    for (const coeff of c.params!.coefficients!) {
      expect(coeff).toBeGreaterThanOrEqual(1);
      expect(coeff).toBeLessThanOrEqual(16);
    }
  });

  it('creates a pattern-match challenge with pattern and min occurrences', () => {
    const c = generateTypedChallenge('pattern-match', SEED, 18);
    expect(c.type).toBe('pattern-match');
    expect(c.params).toBeDefined();
    expect(c.params!.pattern!.length).toBeGreaterThanOrEqual(1);
    expect(c.params!.minOccurrences).toBeGreaterThanOrEqual(1);
  });

  it('optimization target score decreases with higher difficulty', () => {
    const easy = generateTypedChallenge('optimization', SEED, 10);
    const hard = generateTypedChallenge('optimization', SEED, 20);
    expect(easy.params!.targetScore!).toBeGreaterThan(hard.params!.targetScore!);
  });
});

// ---------------------------------------------------------------------------
// chooseChallengeType
// ---------------------------------------------------------------------------

describe('chooseChallengeType', () => {
  it('returns a valid challenge type', () => {
    const valid = ['hash-preimage', 'optimization', 'pattern-match', 'logic-puzzle'];
    for (let tick = 0; tick < 20; tick++) {
      const type = chooseChallengeType(SEED, NODE_ID, tick);
      expect(valid).toContain(type);
    }
  });

  it('is deterministic', () => {
    const a = chooseChallengeType(SEED, NODE_ID, 5);
    const b = chooseChallengeType(SEED, NODE_ID, 5);
    expect(a).toBe(b);
  });

  it('varies with different inputs', () => {
    const types = new Set<string>();
    // Try many seeds to get all types
    for (let i = 0; i < 100; i++) {
      types.add(chooseChallengeType(SEED, `n-${i}.0.0`, i));
    }
    expect(types.size).toBeGreaterThanOrEqual(2); // Should see at least 2 types
  });
});

// ---------------------------------------------------------------------------
// evaluateOptimization
// ---------------------------------------------------------------------------

describe('evaluateOptimization', () => {
  it('returns a numeric score', () => {
    const coefficients = [1, 2, 3, 4, 5, 6, 7, 8];
    const score = evaluateOptimization(SEED, 'abc123', 0, coefficients);
    expect(typeof score).toBe('number');
    expect(score).toBeGreaterThanOrEqual(0);
    expect(score).toBeLessThan(65536);
  });

  it('is deterministic', () => {
    const coefficients = [1, 2, 3, 4, 5, 6, 7, 8];
    const a = evaluateOptimization(SEED, 'test', 42, coefficients);
    const b = evaluateOptimization(SEED, 'test', 42, coefficients);
    expect(a).toBe(b);
  });

  it('varies with different nonces', () => {
    const coefficients = [1, 2, 3, 4, 5, 6, 7, 8];
    const scores = new Set<number>();
    for (let i = 0; i < 10; i++) {
      scores.add(evaluateOptimization(SEED, 'test', i, coefficients));
    }
    expect(scores.size).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------------------
// verifyOptimization
// ---------------------------------------------------------------------------

describe('verifyOptimization', () => {
  it('returns false when params are missing', () => {
    const challenge: Challenge = {
      type: 'optimization',
      difficulty: 18,
      target: 'a'.repeat(64),
      seed: SEED,
    };
    expect(verifyOptimization(challenge, 'abc', 0)).toBe(false);
  });

  it('verifies a solved optimization challenge', () => {
    const challenge = generateTypedChallenge('optimization', SEED, 10);
    // Make it easy enough to solve
    challenge.params!.targetScore = 60000;
    const solution = solveOptimization(challenge, 1000);
    if (solution) {
      expect(verifyOptimization(challenge, solution.preimage, solution.nonce)).toBe(true);
    }
  });

  it('rejects inputs above the target score', () => {
    const challenge = generateTypedChallenge('optimization', SEED, 18);
    challenge.params!.targetScore = 0; // Impossible
    expect(verifyOptimization(challenge, 'abc', 0)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// countPatternOccurrences
// ---------------------------------------------------------------------------

describe('countPatternOccurrences', () => {
  it('counts occurrences in a hash', () => {
    const hash = Buffer.from('aabbccaabbdd', 'hex');
    expect(countPatternOccurrences(hash, 'aa')).toBe(2);
    expect(countPatternOccurrences(hash, 'bb')).toBe(2);
    expect(countPatternOccurrences(hash, 'dd')).toBe(1);
    expect(countPatternOccurrences(hash, 'ee')).toBe(0);
  });

  it('handles case insensitivity', () => {
    const hash = Buffer.from('aabb', 'hex');
    expect(countPatternOccurrences(hash, 'AA')).toBe(1);
    expect(countPatternOccurrences(hash, 'aA')).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// verifyPatternMatch
// ---------------------------------------------------------------------------

describe('verifyPatternMatch', () => {
  it('returns false when params are missing', () => {
    const challenge: Challenge = {
      type: 'pattern-match',
      difficulty: 18,
      target: 'a'.repeat(64),
      seed: SEED,
    };
    expect(verifyPatternMatch(challenge, 'abc', 0)).toBe(false);
  });

  it('verifies a solved pattern-match challenge', () => {
    const challenge = generateTypedChallenge('pattern-match', SEED, 8);
    // Make it easy: require just 1 occurrence of a common pattern
    challenge.params!.minOccurrences = 1;
    const solution = solvePatternMatch(challenge, 10000);
    if (solution) {
      expect(verifyPatternMatch(challenge, solution.preimage, solution.nonce)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// verifyAnySolution (unified dispatcher)
// ---------------------------------------------------------------------------

describe('verifyAnySolution', () => {
  it('dispatches hash-preimage correctly', () => {
    const challenge = generateTypedChallenge('hash-preimage', SEED, 8);
    const solution = solveChallenge(challenge, 1_000_000);
    expect(solution).not.toBeNull();
    if (solution) {
      expect(verifyAnySolution(challenge, solution.preimage, solution.nonce)).toBe(true);
    }
  });

  it('dispatches optimization correctly', () => {
    const challenge = generateTypedChallenge('optimization', SEED, 10);
    challenge.params!.targetScore = 60000;
    const solution = solveOptimization(challenge, 1000);
    if (solution) {
      expect(verifyAnySolution(challenge, solution.preimage, solution.nonce)).toBe(true);
    }
  });

  it('dispatches pattern-match correctly', () => {
    const challenge = generateTypedChallenge('pattern-match', SEED, 8);
    challenge.params!.minOccurrences = 1;
    const solution = solvePatternMatch(challenge, 10000);
    if (solution) {
      expect(verifyAnySolution(challenge, solution.preimage, solution.nonce)).toBe(true);
    }
  });

  it('returns false for unknown challenge type', () => {
    const challenge: Challenge = {
      type: 'unknown' as any,
      difficulty: 18,
      target: 'a'.repeat(64),
      seed: SEED,
    };
    expect(verifyAnySolution(challenge, 'abc', 0)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// solveAnyChallenge (unified solver)
// ---------------------------------------------------------------------------

describe('solveAnyChallenge', () => {
  it('solves a hash-preimage challenge', () => {
    const challenge = generateTypedChallenge('hash-preimage', SEED, 8);
    const solution = solveAnyChallenge(challenge, 1_000_000);
    expect(solution).not.toBeNull();
    if (solution) {
      expect(verifySolution(challenge, solution.preimage, solution.nonce)).toBe(true);
    }
  });

  it('solves an optimization challenge', () => {
    const challenge = generateTypedChallenge('optimization', SEED, 10);
    challenge.params!.targetScore = 60000;
    const solution = solveAnyChallenge(challenge, 10000);
    expect(solution).not.toBeNull();
  });

  it('solves a pattern-match challenge', () => {
    const challenge = generateTypedChallenge('pattern-match', SEED, 8);
    challenge.params!.minOccurrences = 1;
    const solution = solveAnyChallenge(challenge, 100000);
    expect(solution).not.toBeNull();
  });

  it('returns null for unknown type', () => {
    const challenge: Challenge = {
      type: 'unknown' as any,
      difficulty: 18,
      target: 'a'.repeat(64),
      seed: SEED,
    };
    expect(solveAnyChallenge(challenge, 100)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// generateChallenge (world generator) with mixed types
// ---------------------------------------------------------------------------

describe('generateChallenge with mixed types', () => {
  it('generates challenges with varied types across many nodes/ticks', () => {
    const types = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const challenge = generateChallenge(SEED, `n-${i}.0.${i % 4}`, i);
      types.add(challenge.type);
    }
    // Should see at least 2 different types across 100 challenges
    expect(types.size).toBeGreaterThanOrEqual(2);
  });

  it('non-hash-preimage challenges have params', () => {
    for (let i = 0; i < 50; i++) {
      const challenge = generateChallenge(SEED, `n-${i}.${i}.0`, i * 3);
      if (challenge.type === 'optimization') {
        expect(challenge.params).toBeDefined();
        expect(challenge.params!.coefficients).toBeDefined();
        expect(challenge.params!.targetScore).toBeDefined();
      } else if (challenge.type === 'pattern-match') {
        expect(challenge.params).toBeDefined();
        expect(challenge.params!.pattern).toBeDefined();
        expect(challenge.params!.minOccurrences).toBeDefined();
      }
    }
  });
});
