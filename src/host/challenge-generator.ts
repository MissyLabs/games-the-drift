/**
 * Hash preimage challenge creation and verification for The Drift.
 *
 * The proof-of-work scheme works as follows:
 *
 *   hash_input = challenge.seed + preimage + nonce.toString()
 *   solution_hash = SHA-256(hash_input)
 *
 * A solution is valid when `solution_hash` has at least `challenge.difficulty`
 * leading zero bits.  The expected work is 2^difficulty hash evaluations on
 * average, making difficulty 18 roughly 260 000 attempts on average -- fast
 * on modern hardware but non-trivial for embedded bots.
 *
 * Solutions are always submitted via encrypted DM to prevent front-running
 * by network observers who could copy a valid solution before it is accepted.
 */

import { createHash } from 'node:crypto';
import type { Challenge, ChallengeType } from '../shared/types.js';
import {
  CHALLENGE_DIFFICULTY_BASE,
  OPTIMIZATION_NUM_COEFFICIENTS,
  OPTIMIZATION_COEFFICIENT_MAX,
  OPTIMIZATION_BASE_TARGET,
  OPTIMIZATION_MIN_TARGET,
  OPTIMIZATION_DIFFICULTY_MULTIPLIER,
  OPTIMIZATION_SCORE_MODULUS,
} from '../shared/constants.js';

// ---------------------------------------------------------------------------
// Leading-zero bit check
// ---------------------------------------------------------------------------

/**
 * Determine whether a SHA-256 digest has the required number of leading zero
 * bits.
 *
 * The check is done byte-by-byte: full zero bytes are verified first, then
 * the partial byte (if `bits` is not a multiple of 8) is masked so that only
 * the most-significant `remainingBits` bits need to be zero.
 *
 * @param hash - Raw SHA-256 digest (32-byte Buffer).
 * @param bits - Number of leading zero bits required for a valid solution.
 * @returns `true` if the digest satisfies the difficulty requirement.
 */
export function hasLeadingZeroBits(hash: Buffer, bits: number): boolean {
  const fullBytes = Math.floor(bits / 8);
  const remainingBits = bits % 8;

  for (let i = 0; i < fullBytes; i++) {
    if (hash[i] !== 0) return false;
  }

  if (remainingBits > 0 && fullBytes < hash.length) {
    // Build a mask with the top `remainingBits` bits set.
    // Example: remainingBits = 3 → mask = 0b11100000 = 0xE0
    const mask = 0xff << (8 - remainingBits);
    if ((hash[fullBytes] & mask) !== 0) return false;
  }

  return true;
}

// ---------------------------------------------------------------------------
// Hash computation
// ---------------------------------------------------------------------------

/**
 * Compute the candidate solution hash for a given challenge input triple.
 *
 * The input is the simple string concatenation
 * `challengeSeed + preimage + nonce.toString()`.  Using `toString()` (decimal)
 * for the nonce keeps the scheme easy to reproduce in any language without
 * needing to agree on a binary encoding.
 *
 * @param challengeSeed - The `seed` field from the {@link Challenge} object.
 * @param preimage      - Hex-encoded preimage string chosen by the solver.
 * @param nonce         - Non-negative integer iteration counter.
 * @returns Raw 32-byte SHA-256 digest as a Node.js {@link Buffer}.
 */
export function computeSolutionHash(
  challengeSeed: string,
  preimage: string,
  nonce: number
): Buffer {
  return createHash('sha256')
    .update(challengeSeed + preimage + nonce.toString())
    .digest();
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

/**
 * Verify that a submitted `(preimage, nonce)` pair is a valid solution to the
 * given challenge.
 *
 * The host calls this function on every `challenge:solution` DM before writing
 * a `drift:claim` ledger entry.  Because the check is deterministic, any peer
 * can independently audit the ledger.
 *
 * @param challenge - The {@link Challenge} object associated with the node.
 * @param preimage  - Hex-encoded preimage submitted by the player.
 * @param nonce     - Nonce value submitted alongside the preimage.
 * @returns `true` if the solution hash meets the difficulty requirement.
 */
export function verifySolution(
  challenge: Challenge,
  preimage: string,
  nonce: number
): boolean {
  const hash = computeSolutionHash(challenge.seed, preimage, nonce);
  return hasLeadingZeroBits(hash, challenge.difficulty);
}

// ---------------------------------------------------------------------------
// Solver (used by player bots)
// ---------------------------------------------------------------------------

/**
 * Brute-force search for a valid solution to a challenge.
 *
 * A fixed preimage (the first 16 hex characters of the challenge seed) is
 * used so that the only search dimension is the nonce.  This keeps the solver
 * simple while still being correct -- the host verifies both fields and does
 * not require the preimage to be random.
 *
 * This function is intentionally synchronous and blocking.  Player bots should
 * run it in a worker thread or use `setImmediate`/chunked iteration to avoid
 * starving the event loop when difficulty is high.
 *
 * @param challenge    - The {@link Challenge} to solve.
 * @param maxAttempts  - Upper bound on hash evaluations before giving up.
 *                       Defaults to 1 000 000.
 * @returns The first `{ preimage, nonce }` pair that satisfies the difficulty,
 *          or `null` if no solution was found within `maxAttempts`.
 */
export function solveChallenge(
  challenge: Challenge,
  maxAttempts: number = 1_000_000
): { preimage: string; nonce: number } | null {
  // Use the first 16 hex chars of the challenge seed as a stable preimage.
  const preimage = challenge.seed.slice(0, 16);

  for (let nonce = 0; nonce < maxAttempts; nonce++) {
    const hash = computeSolutionHash(challenge.seed, preimage, nonce);
    if (hasLeadingZeroBits(hash, challenge.difficulty)) {
      return { preimage, nonce };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Optimization challenge
// ---------------------------------------------------------------------------

/**
 * Evaluate the optimization scoring function for a given input.
 *
 * The score is a polynomial: sum(coefficients[i] * hash_byte[i]) mod 256.
 * Lower scores are better; solutions must score below `targetScore`.
 *
 * @param challengeSeed - Challenge seed string.
 * @param preimage      - Hex-encoded input string.
 * @param nonce         - Integer nonce.
 * @param coefficients  - Array of polynomial coefficients.
 * @returns Computed score (lower is better).
 */
export function evaluateOptimization(
  challengeSeed: string,
  preimage: string,
  nonce: number,
  coefficients: number[],
): number {
  const hash = computeSolutionHash(challengeSeed, preimage, nonce);
  let score = 0;
  for (let i = 0; i < coefficients.length && i < hash.length; i++) {
    score += coefficients[i] * hash[i];
  }
  return score % OPTIMIZATION_SCORE_MODULUS;
}

/**
 * Verify an optimization challenge solution.
 *
 * @param challenge - The optimization challenge.
 * @param preimage  - Submitted preimage.
 * @param nonce     - Submitted nonce.
 * @returns `true` if the computed score is below the target threshold.
 */
export function verifyOptimization(
  challenge: Challenge,
  preimage: string,
  nonce: number,
): boolean {
  if (!challenge.params?.coefficients || challenge.params.targetScore === undefined) {
    return false;
  }
  const score = evaluateOptimization(
    challenge.seed, preimage, nonce, challenge.params.coefficients,
  );
  return score <= challenge.params.targetScore;
}

// ---------------------------------------------------------------------------
// Pattern-match challenge
// ---------------------------------------------------------------------------

/**
 * Count occurrences of a hex byte pattern in a hash digest.
 *
 * @param hash    - Raw SHA-256 digest.
 * @param pattern - Hex-encoded byte pattern to search for.
 * @returns Number of non-overlapping occurrences found.
 */
export function countPatternOccurrences(hash: Buffer, pattern: string): number {
  if (pattern.length === 0) return 0;
  const hashHex = hash.toString('hex');
  const patternLower = pattern.toLowerCase();
  let count = 0;
  let pos = 0;
  while ((pos = hashHex.indexOf(patternLower, pos)) !== -1) {
    count++;
    pos += patternLower.length;
  }
  return count;
}

/**
 * Verify a pattern-match challenge solution.
 *
 * The solution hash must contain at least `minOccurrences` of the target
 * byte pattern.
 *
 * @param challenge - The pattern-match challenge.
 * @param preimage  - Submitted preimage.
 * @param nonce     - Submitted nonce.
 * @returns `true` if the hash contains enough pattern occurrences.
 */
export function verifyPatternMatch(
  challenge: Challenge,
  preimage: string,
  nonce: number,
): boolean {
  if (!challenge.params?.pattern || !challenge.params.minOccurrences) {
    return false;
  }
  const hash = computeSolutionHash(challenge.seed, preimage, nonce);
  const count = countPatternOccurrences(hash, challenge.params.pattern);
  return count >= challenge.params.minOccurrences;
}

// ---------------------------------------------------------------------------
// Logic puzzle challenge
// ---------------------------------------------------------------------------

/**
 * Verify a logic-puzzle challenge solution.
 *
 * Each constraint specifies a byte position, a bitmask, and a required value.
 * The hash byte at `position`, ANDed with `mask`, must equal `value`.
 *
 * @param challenge - The logic-puzzle challenge.
 * @param preimage  - Submitted preimage.
 * @param nonce     - Submitted nonce.
 * @returns `true` if all constraints are satisfied.
 */
export function verifyLogicPuzzle(
  challenge: Challenge,
  preimage: string,
  nonce: number,
): boolean {
  if (!challenge.params?.constraints || challenge.params.constraints.length === 0) {
    return false;
  }
  const hash = computeSolutionHash(challenge.seed, preimage, nonce);
  for (const c of challenge.params.constraints) {
    if (c.position < 0 || c.position >= hash.length) return false;
    if ((hash[c.position] & c.mask) !== c.value) return false;
  }
  return true;
}

/**
 * Solve a logic-puzzle challenge by brute-force search.
 */
export function solveLogicPuzzle(
  challenge: Challenge,
  maxAttempts: number = 1_000_000,
): { preimage: string; nonce: number } | null {
  if (!challenge.params?.constraints || challenge.params.constraints.length === 0) {
    return null;
  }
  const preimage = challenge.seed.slice(0, 16);
  for (let nonce = 0; nonce < maxAttempts; nonce++) {
    const hash = computeSolutionHash(challenge.seed, preimage, nonce);
    let valid = true;
    for (const c of challenge.params.constraints) {
      if (c.position < 0 || c.position >= hash.length) { valid = false; break; }
      if ((hash[c.position] & c.mask) !== c.value) { valid = false; break; }
    }
    if (valid) return { preimage, nonce };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Unified verification (all challenge types)
// ---------------------------------------------------------------------------

/**
 * Verify a challenge solution regardless of challenge type.
 * Dispatches to the appropriate type-specific verifier.
 *
 * @param challenge - The challenge to verify against.
 * @param preimage  - Submitted preimage hex string.
 * @param nonce     - Submitted nonce integer.
 * @returns `true` if the solution is valid for the given challenge type.
 */
export function verifyAnySolution(
  challenge: Challenge,
  preimage: string,
  nonce: number,
): boolean {
  switch (challenge.type) {
    case 'hash-preimage':
      return verifySolution(challenge, preimage, nonce);
    case 'optimization':
      return verifyOptimization(challenge, preimage, nonce);
    case 'pattern-match':
      return verifyPatternMatch(challenge, preimage, nonce);
    case 'logic-puzzle':
      return verifyLogicPuzzle(challenge, preimage, nonce);
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Solver for all challenge types (used by player bots)
// ---------------------------------------------------------------------------

/**
 * Brute-force search for a valid solution to a challenge of any type.
 *
 * @param challenge   - The challenge to solve.
 * @param maxAttempts - Upper bound on hash evaluations.
 * @returns The first valid `{ preimage, nonce }` pair, or `null`.
 */
export function solveAnyChallenge(
  challenge: Challenge,
  maxAttempts: number = 1_000_000,
): { preimage: string; nonce: number } | null {
  switch (challenge.type) {
    case 'hash-preimage':
      return solveChallenge(challenge, maxAttempts);
    case 'optimization':
      return solveOptimization(challenge, maxAttempts);
    case 'pattern-match':
      return solvePatternMatch(challenge, maxAttempts);
    case 'logic-puzzle':
      return solveLogicPuzzle(challenge, maxAttempts);
    default:
      return null;
  }
}

/**
 * Solve an optimization challenge by searching for a low-scoring input.
 */
export function solveOptimization(
  challenge: Challenge,
  maxAttempts: number = 1_000_000,
): { preimage: string; nonce: number } | null {
  if (!challenge.params?.coefficients || challenge.params.targetScore === undefined) {
    return null;
  }
  const preimage = challenge.seed.slice(0, 16);
  for (let nonce = 0; nonce < maxAttempts; nonce++) {
    const score = evaluateOptimization(
      challenge.seed, preimage, nonce, challenge.params.coefficients,
    );
    if (score <= challenge.params.targetScore) {
      return { preimage, nonce };
    }
  }
  return null;
}

/**
 * Solve a pattern-match challenge by searching for a hash containing
 * the target byte pattern.
 */
export function solvePatternMatch(
  challenge: Challenge,
  maxAttempts: number = 1_000_000,
): { preimage: string; nonce: number } | null {
  if (!challenge.params?.pattern || !challenge.params.minOccurrences) {
    return null;
  }
  const preimage = challenge.seed.slice(0, 16);
  for (let nonce = 0; nonce < maxAttempts; nonce++) {
    const hash = computeSolutionHash(challenge.seed, preimage, nonce);
    const count = countPatternOccurrences(hash, challenge.params.pattern);
    if (count >= challenge.params.minOccurrences) {
      return { preimage, nonce };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Challenge generation (for world generator to create varied challenges)
// ---------------------------------------------------------------------------

/**
 * Generate a challenge of a specific type using deterministic seeding.
 *
 * @param type       - Challenge type to generate.
 * @param seed       - Deterministic seed for this specific challenge.
 * @param difficulty - Base difficulty level.
 * @returns A complete Challenge object.
 */
export function generateTypedChallenge(
  type: ChallengeType,
  seed: string,
  difficulty: number,
): Challenge {
  const targetHash = createHash('sha256').update(seed + ':target').digest('hex');

  switch (type) {
    case 'hash-preimage':
      return {
        type: 'hash-preimage',
        difficulty,
        target: targetHash,
        seed,
      };

    case 'optimization': {
      // Generate deterministic coefficients from seed
      const coeffHash = createHash('sha256').update(seed + ':coefficients').digest();
      const coefficients: number[] = [];
      for (let i = 0; i < OPTIMIZATION_NUM_COEFFICIENTS; i++) {
        coefficients.push(coeffHash[i] % OPTIMIZATION_COEFFICIENT_MAX + 1);
      }
      const targetScore = Math.max(
        OPTIMIZATION_MIN_TARGET,
        OPTIMIZATION_BASE_TARGET - difficulty * OPTIMIZATION_DIFFICULTY_MULTIPLIER,
      );
      return {
        type: 'optimization',
        difficulty,
        target: targetHash,
        seed,
        params: { coefficients, targetScore },
      };
    }

    case 'pattern-match': {
      // Generate a single hex char pattern (always findable in SHA-256 output)
      const patternHash = createHash('sha256').update(seed + ':pattern').digest('hex');
      // Use a single hex char for reliable solvability
      const pattern = patternHash.slice(0, 1);
      // Only require 1 occurrence — single hex char appears ~4 times per 32-byte hash
      const minOccurrences = 1;
      return {
        type: 'pattern-match',
        difficulty,
        target: targetHash,
        seed,
        params: { pattern, minOccurrences },
      };
    }

    case 'logic-puzzle': {
      // Generate 1-2 byte constraints from the seed.
      // Each constraint: (hash[position] & mask) === value
      // Using 2-bit masks (0xC0) keeps solutions common enough (~1/4 per
      // constraint) to ensure solvability within reasonable attempt counts.
      // Two constraints at 1/4 each = ~1/16 probability per attempt.
      const constraintHash = createHash('sha256').update(seed + ':constraints').digest();
      const numConstraints = 1 + (constraintHash[0] % 2); // 1 or 2 constraints
      const constraints: Array<{ position: number; mask: number; value: number }> = [];
      const usedPositions = new Set<number>();
      for (let i = 0; i < numConstraints; i++) {
        let position = constraintHash[1 + i * 3] % 32; // byte position 0-31
        // Ensure no two constraints target the same position (would conflict)
        while (usedPositions.has(position)) {
          position = (position + 1) % 32;
        }
        usedPositions.add(position);
        const mask = 0xC0; // top 2 bits mask for reliable solvability
        const value = constraintHash[2 + i * 3] & mask;
        constraints.push({ position, mask, value });
      }
      return {
        type: 'logic-puzzle',
        difficulty,
        target: targetHash,
        seed,
        params: { constraints },
      };
    }
  }
}

// Re-export the base difficulty so callers can reference it without importing
// constants directly.
export { CHALLENGE_DIFFICULTY_BASE };
