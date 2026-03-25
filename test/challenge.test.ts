/**
 * Tests for the challenge generator module.
 *
 * All assertions operate against the public API:
 *   - hasLeadingZeroBits(hash, bits)
 *   - computeSolutionHash(challengeSeed, preimage, nonce)
 *   - verifySolution(challenge, preimage, nonce)
 *   - solveChallenge(challenge, maxAttempts?)
 *
 * generateChallenge from world-generator is used to build Challenge fixtures,
 * with difficulty overridden to a low value (4-8 bits) for speed.
 */

import {
  hasLeadingZeroBits,
  computeSolutionHash,
  verifySolution,
  solveChallenge,
} from '../src/host/challenge-generator.js';
import { generateChallenge } from '../src/host/world-generator.js';
import type { Challenge } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const WORLD_SEED = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
const NODE_ID = 'n-0.0.0';
const TICK = 1;

/** Return a real Challenge from the world generator with an overridden difficulty. */
function makeChallenge(difficulty: number, tick = TICK): Challenge {
  return { ...generateChallenge(WORLD_SEED, NODE_ID, tick), difficulty };
}

// A challenge easy enough that solveChallenge finds a solution quickly.
const EASY_DIFFICULTY = 6; // ~64 attempts on average
const easyChallenge = makeChallenge(EASY_DIFFICULTY);

// ---------------------------------------------------------------------------
// hasLeadingZeroBits
// ---------------------------------------------------------------------------

describe('hasLeadingZeroBits', () => {
  it('returns true for an all-zero buffer with any positive bit count', () => {
    const allZeros = Buffer.alloc(32, 0);
    expect(hasLeadingZeroBits(allZeros, 1)).toBe(true);
    expect(hasLeadingZeroBits(allZeros, 8)).toBe(true);
    expect(hasLeadingZeroBits(allZeros, 16)).toBe(true);
    expect(hasLeadingZeroBits(allZeros, 32)).toBe(true);
  });

  it('returns false when first byte is non-zero and 8 bits are required', () => {
    const buf = Buffer.alloc(32, 0);
    buf[0] = 0x01; // one bit set in the first byte
    expect(hasLeadingZeroBits(buf, 8)).toBe(false);
  });

  it('returns false when first byte has any high bit set for 8-bit requirement', () => {
    const buf = Buffer.alloc(32, 0);
    buf[0] = 0xff;
    expect(hasLeadingZeroBits(buf, 8)).toBe(false);
  });

  it('correctly handles partial-byte check: 5 leading zero bits required', () => {
    // 5 bits required: mask = 0b11111000 = 0xF8
    // A first byte of 0b00000111 = 0x07 has 5 leading zeros → should pass
    const passing = Buffer.alloc(32, 0);
    passing[0] = 0x07; // 0b00000111 — top 5 bits are zero
    expect(hasLeadingZeroBits(passing, 5)).toBe(true);

    // A first byte of 0b00001000 = 0x08 has only 4 leading zeros → should fail
    const failing = Buffer.alloc(32, 0);
    failing[0] = 0x08; // 0b00001000 — bit 4 from top is set
    expect(hasLeadingZeroBits(failing, 5)).toBe(false);
  });

  it('requires the full zero byte before checking the partial byte', () => {
    // 12 bits required: first byte must be 0x00, top 4 bits of second byte must be 0
    const passing = Buffer.alloc(32, 0);
    passing[1] = 0x0f; // second byte: top 4 bits clear → pass
    expect(hasLeadingZeroBits(passing, 12)).toBe(true);

    const failing = Buffer.alloc(32, 0);
    failing[1] = 0x10; // second byte: bit 4 from top set → fail
    expect(hasLeadingZeroBits(failing, 12)).toBe(false);
  });

  it('returns true when 0 bits are required (any hash)', () => {
    const anyBuf = Buffer.from('ff'.repeat(32), 'hex');
    expect(hasLeadingZeroBits(anyBuf, 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// computeSolutionHash
// ---------------------------------------------------------------------------

describe('computeSolutionHash', () => {
  const CHALLENGE_SEED = easyChallenge.seed;
  const PREIMAGE = 'deadbeefcafe0000';
  const NONCE = 42;

  it('returns a 32-byte Buffer', () => {
    const hash = computeSolutionHash(CHALLENGE_SEED, PREIMAGE, NONCE);
    expect(hash).toBeInstanceOf(Buffer);
    expect(hash.length).toBe(32);
  });

  it('is deterministic for the same inputs', () => {
    const h1 = computeSolutionHash(CHALLENGE_SEED, PREIMAGE, NONCE);
    const h2 = computeSolutionHash(CHALLENGE_SEED, PREIMAGE, NONCE);
    expect(h1.equals(h2)).toBe(true);
  });

  it('changes when the nonce changes', () => {
    const h1 = computeSolutionHash(CHALLENGE_SEED, PREIMAGE, NONCE);
    const h2 = computeSolutionHash(CHALLENGE_SEED, PREIMAGE, NONCE + 1);
    expect(h1.equals(h2)).toBe(false);
  });

  it('changes when the preimage changes', () => {
    const h1 = computeSolutionHash(CHALLENGE_SEED, PREIMAGE, NONCE);
    const h2 = computeSolutionHash(CHALLENGE_SEED, 'ffffffffffffffff', NONCE);
    expect(h1.equals(h2)).toBe(false);
  });

  it('changes when the challenge seed changes', () => {
    const altSeed = generateChallenge(WORLD_SEED, 'n-1.1.0', 99).seed;
    const h1 = computeSolutionHash(CHALLENGE_SEED, PREIMAGE, NONCE);
    const h2 = computeSolutionHash(altSeed, PREIMAGE, NONCE);
    expect(h1.equals(h2)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// verifySolution
// ---------------------------------------------------------------------------

describe('verifySolution', () => {
  it('accepts a manually constructed valid solution', () => {
    // Brute-force a valid nonce directly so the test has no dependency on
    // solveChallenge's internal behaviour.
    const challenge = makeChallenge(4); // 4 bits → ~16 attempts on average
    const preimage = challenge.seed.slice(0, 16);
    let found = false;
    for (let nonce = 0; nonce < 100_000; nonce++) {
      const hash = computeSolutionHash(challenge.seed, preimage, nonce);
      if (hasLeadingZeroBits(hash, challenge.difficulty)) {
        expect(verifySolution(challenge, preimage, nonce)).toBe(true);
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
  });

  it('rejects a solution with the wrong nonce', () => {
    // Use an astronomically high difficulty so no random nonce will accidentally pass
    const hardChallenge = makeChallenge(200);
    expect(verifySolution(hardChallenge, 'aabbccdd', 0)).toBe(false);
    expect(verifySolution(hardChallenge, 'aabbccdd', 1)).toBe(false);
  });

  it('rejects a solution with a nonce that produces insufficient leading zeros', () => {
    const challenge = makeChallenge(18); // real game difficulty
    // The chance of nonce 0 passing is 1 in 2^18 (~262 144), negligible
    expect(verifySolution(challenge, 'deadbeef', 0)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// solveChallenge
// ---------------------------------------------------------------------------

describe('solveChallenge', () => {
  it('finds a solution for a low-difficulty challenge', () => {
    const solution = solveChallenge(easyChallenge);
    expect(solution).not.toBeNull();
    expect(solution).toHaveProperty('preimage');
    expect(solution).toHaveProperty('nonce');
  });

  it('returns null when maxAttempts is too low for a high-difficulty challenge', () => {
    // Difficulty 200 requires ~2^200 hashes; 10 attempts will never succeed
    const impossibleChallenge = makeChallenge(200);
    const solution = solveChallenge(impossibleChallenge, 10);
    expect(solution).toBeNull();
  });

  it('returns null when maxAttempts is 0', () => {
    const solution = solveChallenge(easyChallenge, 0);
    expect(solution).toBeNull();
  });

  it('found solution passes verifySolution', () => {
    const solution = solveChallenge(easyChallenge);
    expect(solution).not.toBeNull();
    expect(verifySolution(easyChallenge, solution!.preimage, solution!.nonce)).toBe(true);
  });

  it('solution hash meets the required leading-zero bit count', () => {
    const solution = solveChallenge(easyChallenge);
    expect(solution).not.toBeNull();
    const hash = computeSolutionHash(easyChallenge.seed, solution!.preimage, solution!.nonce);
    expect(hasLeadingZeroBits(hash, easyChallenge.difficulty)).toBe(true);
  });

  it('solutions are deterministic: same challenge yields the same first solution', () => {
    const s1 = solveChallenge(easyChallenge);
    const s2 = solveChallenge(easyChallenge);
    expect(s1).not.toBeNull();
    expect(s2).not.toBeNull();
    expect(s1!.preimage).toBe(s2!.preimage);
    expect(s1!.nonce).toBe(s2!.nonce);
  });

  it('uses the first 16 hex characters of the challenge seed as the preimage', () => {
    // The implementation documents that preimage = challenge.seed.slice(0, 16)
    const solution = solveChallenge(easyChallenge);
    expect(solution).not.toBeNull();
    expect(solution!.preimage).toBe(easyChallenge.seed.slice(0, 16));
  });

  it('returns a different solution for a different challenge', () => {
    const altChallenge = makeChallenge(EASY_DIFFICULTY, TICK + 1);
    const s1 = solveChallenge(easyChallenge);
    const s2 = solveChallenge(altChallenge);
    expect(s1).not.toBeNull();
    expect(s2).not.toBeNull();
    // The preimage or nonce should differ because the challenge seed differs
    expect(s1!.preimage === s2!.preimage && s1!.nonce === s2!.nonce).toBe(false);
  });
});
