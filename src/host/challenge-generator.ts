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
import type { Challenge } from '../shared/types.js';
import { CHALLENGE_DIFFICULTY_BASE } from '../shared/constants.js';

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

// Re-export the base difficulty so callers can reference it without importing
// constants directly.
export { CHALLENGE_DIFFICULTY_BASE };
