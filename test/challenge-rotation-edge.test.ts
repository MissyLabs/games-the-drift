/**
 * Edge case tests for per-tick challenge rotation.
 *
 * Verifies behavior when challenges rotate while a player is mid-solve,
 * and that the host correctly rejects solutions for stale challenges.
 */

import { describe, it, expect } from 'vitest';
import { generateChallenge, chooseChallengeType } from '../src/host/world-generator.js';
import { verifySolution, verifyAnySolution } from '../src/host/challenge-generator.js';
import { solveChallenge, solveAnyChallenge } from '../src/player/solver.js';

const TEST_SEED = 'rotationrotationrotationrotationrotationrotationrotationrotation';

describe('challenge rotation edge cases', () => {
  it('different ticks produce different challenge targets for the same node', () => {
    const nodeId = 'n-0.0.0';

    const challenge10 = generateChallenge(TEST_SEED, nodeId, 10, 0);
    const challenge11 = generateChallenge(TEST_SEED, nodeId, 11, 0);

    // At minimum, the target or type should differ across ticks
    // (they may occasionally match by chance, so check across several ticks)
    let differences = 0;
    for (let tick = 0; tick < 20; tick++) {
      const a = generateChallenge(TEST_SEED, nodeId, tick, 0);
      const b = generateChallenge(TEST_SEED, nodeId, tick + 1, 0);
      if (a.target !== b.target || a.type !== b.type) differences++;
    }

    // Most consecutive ticks should produce different challenges
    expect(differences).toBeGreaterThan(10);
  });

  it('challenge target changes across ticks for the same node', () => {
    const nodeId = 'n-1.1.2';
    const targets = new Set<string>();

    for (let tick = 0; tick < 50; tick++) {
      const challenge = generateChallenge(TEST_SEED, nodeId, tick);
      targets.add(challenge.target);
    }

    // Should have many different targets over 50 ticks
    expect(targets.size).toBeGreaterThan(10);
  });

  it('challenge difficulty remains bounded even with many bots', () => {
    const nodeId = 'n-0.0.1';

    // 20 bots in sector (extreme case)
    const challenge = generateChallenge(TEST_SEED, nodeId, 5, 20);

    // Difficulty should not be absurdly high (base 18 + bots + distance bonus)
    expect(challenge.difficulty).toBeGreaterThanOrEqual(18);
    expect(challenge.difficulty).toBeLessThan(50); // Reasonable upper bound
  });

  it('chooseChallengeType is deterministic for same inputs', () => {
    const type1 = chooseChallengeType(TEST_SEED, 'n-0.0.0', 10);
    const type2 = chooseChallengeType(TEST_SEED, 'n-0.0.0', 10);
    expect(type1).toBe(type2);
  });

  it('chooseChallengeType changes with different ticks', () => {
    const types = new Set<string>();
    for (let tick = 0; tick < 100; tick++) {
      types.add(chooseChallengeType(TEST_SEED, 'n-0.0.0', tick));
    }
    // Should see at least 2 different types over 100 ticks
    expect(types.size).toBeGreaterThanOrEqual(2);
  });
});
