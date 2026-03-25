/**
 * Integration tests for logic-puzzle challenge type in the game flow.
 *
 * Covers:
 * - Challenge generation includes logic-puzzle type
 * - Logic-puzzle challenges are solvable at various difficulty levels
 * - Challenge rotation can produce logic-puzzle
 * - Unified solver handles logic-puzzle in automated player flow
 * - Constraint determinism across ticks
 */

import { describe, it, expect } from 'vitest';
import { generateChallenge, chooseChallengeType } from '../src/host/world-generator.js';
import {
  verifyAnySolution,
  solveAnyChallenge,
  generateTypedChallenge,
  verifyLogicPuzzle,
} from '../src/host/challenge-generator.js';

const SEED = 'logic-puzzle-integration-test-seed-xyz';

describe('Logic puzzle integration', () => {
  describe('challenge generation', () => {
    it('some nodes get logic-puzzle type across ticks', () => {
      let found = false;
      for (let tick = 0; tick < 100; tick++) {
        const type = chooseChallengeType(SEED, 'node-0', tick);
        if (type === 'logic-puzzle') {
          found = true;
          break;
        }
      }
      expect(found).toBe(true);
    });

    it('logic-puzzle challenges are deterministic per seed+node+tick', () => {
      // Find a tick that produces logic-puzzle
      let logicTick = -1;
      for (let tick = 0; tick < 100; tick++) {
        if (chooseChallengeType(SEED, 'node-0', tick) === 'logic-puzzle') {
          logicTick = tick;
          break;
        }
      }
      expect(logicTick).toBeGreaterThanOrEqual(0);

      const c1 = generateChallenge(SEED, 'node-0', logicTick);
      const c2 = generateChallenge(SEED, 'node-0', logicTick);
      expect(c1.type).toBe('logic-puzzle');
      expect(c1.params?.constraints).toEqual(c2.params?.constraints);
    });

    it('different nodes can get different challenge types at same tick', () => {
      const types = new Set<string>();
      for (let i = 0; i < 50; i++) {
        const type = chooseChallengeType(SEED, `node-${i}`, 0);
        types.add(type);
      }
      // With 50 nodes, we should see multiple types
      expect(types.size).toBeGreaterThanOrEqual(2);
    });
  });

  describe('solvability at various difficulties', () => {
    const difficulties = [10, 14, 18, 20];

    for (const diff of difficulties) {
      it(`logic-puzzle solvable at difficulty ${diff}`, () => {
        // Logic puzzles don't use difficulty for constraint complexity,
        // but we verify the generator and solver still work
        const challenge = generateTypedChallenge('logic-puzzle', `diff-${diff}`, diff);
        expect(challenge.type).toBe('logic-puzzle');
        expect(challenge.params?.constraints).toBeDefined();

        const solution = solveAnyChallenge(challenge, 2_000_000);
        expect(solution).not.toBeNull();
        if (solution) {
          expect(verifyAnySolution(challenge, solution.preimage, solution.nonce)).toBe(true);
        }
      });
    }
  });

  describe('constraint validation', () => {
    it('generated constraints have valid positions (0-31)', () => {
      for (let i = 0; i < 20; i++) {
        const challenge = generateTypedChallenge('logic-puzzle', `pos-test-${i}`, 18);
        for (const c of challenge.params!.constraints!) {
          expect(c.position).toBeGreaterThanOrEqual(0);
          expect(c.position).toBeLessThan(32);
        }
      }
    });

    it('generated constraints have no position collisions', () => {
      for (let i = 0; i < 20; i++) {
        const challenge = generateTypedChallenge('logic-puzzle', `collision-${i}`, 18);
        const positions = challenge.params!.constraints!.map(c => c.position);
        const uniquePositions = new Set(positions);
        expect(uniquePositions.size).toBe(positions.length);
      }
    });

    it('constraint values are within mask', () => {
      for (let i = 0; i < 20; i++) {
        const challenge = generateTypedChallenge('logic-puzzle', `mask-${i}`, 18);
        for (const c of challenge.params!.constraints!) {
          // value & mask should equal value (no bits outside mask)
          expect(c.value & c.mask).toBe(c.value);
        }
      }
    });
  });

  describe('cross-verification', () => {
    it('solution for one logic-puzzle does not verify for another', () => {
      const c1 = generateTypedChallenge('logic-puzzle', 'cross-1', 18);
      const c2 = generateTypedChallenge('logic-puzzle', 'cross-2', 18);

      const s1 = solveAnyChallenge(c1);
      expect(s1).not.toBeNull();

      if (s1) {
        // Different challenges should (usually) not cross-verify
        // This is probabilistic, so check multiple pairs
        let allCross = true;
        for (let i = 0; i < 5; i++) {
          const ca = generateTypedChallenge('logic-puzzle', `cross-a-${i}`, 18);
          const cb = generateTypedChallenge('logic-puzzle', `cross-b-${i}`, 18);
          const sa = solveAnyChallenge(ca);
          if (sa && !verifyAnySolution(cb, sa.preimage, sa.nonce)) {
            allCross = false;
            break;
          }
        }
        expect(allCross).toBe(false);
      }
    });
  });
});
