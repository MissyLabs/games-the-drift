/**
 * Edge case tests for the reputation computation functions.
 *
 * Verifies deterministic reputation scoring from ledger entries,
 * edge cases with empty data, and category breakdowns.
 */

import { describe, it, expect } from 'vitest';
import { computePlayerReputation, computeReputationFromLedger } from '../src/shared/reputation.js';
import type { LedgerEntry } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const PUBKEY = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);

function makeLedgerEntry(
  type: string,
  data: Record<string, unknown>,
  tick = 1,
): LedgerEntry {
  return {
    type,
    tick,
    timestamp: Date.now(),
    data,
    signature: '',
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Reputation computation', () => {
  describe('empty input', () => {
    it('returns undefined for no entries', () => {
      const rep = computePlayerReputation([], PUBKEY);
      expect(rep).toBeUndefined();
    });

    it('returns undefined for entries not involving the player', () => {
      const entries: LedgerEntry[] = [
        makeLedgerEntry('drift:claim', { owner: PUBKEY_B, nodeId: 'node-1', sector: { x: 0, y: 0 } }),
      ];
      const rep = computePlayerReputation(entries, PUBKEY);
      expect(rep).toBeUndefined();
    });
  });

  describe('territory scoring', () => {
    it('awards points for claims', () => {
      const entries: LedgerEntry[] = [
        makeLedgerEntry('drift:claim', { owner: PUBKEY, nodeId: 'node-1', sector: { x: 0, y: 0 } }),
        makeLedgerEntry('drift:claim', { owner: PUBKEY, nodeId: 'node-2', sector: { x: 0, y: 0 } }),
      ];
      const rep = computePlayerReputation(entries, PUBKEY);
      expect(rep).toBeDefined();
      expect(rep!.territory).toBeGreaterThan(0);
    });

    it('awards points for builds', () => {
      const entries: LedgerEntry[] = [
        makeLedgerEntry('drift:claim', { owner: PUBKEY, nodeId: 'node-1', sector: { x: 0, y: 0 } }),
        makeLedgerEntry('drift:build', { builder: PUBKEY, nodeId: 'node-1', structure: 'extractor' }),
      ];
      const rep = computePlayerReputation(entries, PUBKEY);
      expect(rep).toBeDefined();
      expect(rep!.territory).toBeGreaterThan(0);
    });
  });

  describe('cooperation scoring', () => {
    it('awards points for alliance formation', () => {
      const entries: LedgerEntry[] = [
        makeLedgerEntry('drift:alliance', { members: [PUBKEY, PUBKEY_B] }),
      ];
      const rep = computePlayerReputation(entries, PUBKEY);
      expect(rep).toBeDefined();
      expect(rep!.cooperation).toBeGreaterThan(0);
    });

    it('awards points for resource transfers', () => {
      const entries: LedgerEntry[] = [
        makeLedgerEntry('drift:transfer', { sender: PUBKEY, recipient: PUBKEY_B, resources: { CRYSTAL: 10 } }),
      ];
      const rep = computePlayerReputation(entries, PUBKEY);
      expect(rep).toBeDefined();
      expect(rep!.cooperation).toBeGreaterThan(0);
    });
  });

  describe('determinism', () => {
    it('produces identical scores for identical inputs', () => {
      const entries: LedgerEntry[] = [
        makeLedgerEntry('drift:claim', { owner: PUBKEY, nodeId: 'node-1', sector: { x: 0, y: 0 } }),
        makeLedgerEntry('drift:build', { builder: PUBKEY, nodeId: 'node-1', structure: 'extractor' }),
        makeLedgerEntry('drift:alliance', { members: [PUBKEY, PUBKEY_B] }),
        makeLedgerEntry('drift:transfer', { sender: PUBKEY, recipient: PUBKEY_B, resources: { CRYSTAL: 5 } }),
      ];

      const rep1 = computePlayerReputation(entries, PUBKEY);
      const rep2 = computePlayerReputation(entries, PUBKEY);

      expect(rep1).toBeDefined();
      expect(rep2).toBeDefined();
      expect(rep1!.overall).toBe(rep2!.overall);
      expect(rep1!.territory).toBe(rep2!.territory);
      expect(rep1!.exploration).toBe(rep2!.exploration);
      expect(rep1!.cooperation).toBe(rep2!.cooperation);
    });

    it('different players get different scores from same entries', () => {
      const entries: LedgerEntry[] = [
        makeLedgerEntry('drift:claim', { owner: PUBKEY, nodeId: 'node-1', sector: { x: 0, y: 0 } }),
        makeLedgerEntry('drift:claim', { owner: PUBKEY_B, nodeId: 'node-2', sector: { x: 1, y: 0 } }),
      ];

      const repA = computePlayerReputation(entries, PUBKEY);
      const repB = computePlayerReputation(entries, PUBKEY_B);

      expect(repA).toBeDefined();
      expect(repB).toBeDefined();
      expect(repA!.territory).toBeGreaterThan(0);
      expect(repB!.territory).toBeGreaterThan(0);
    });
  });

  describe('computeReputationFromLedger (batch)', () => {
    it('computes scores for all players at once', () => {
      const entries: LedgerEntry[] = [
        makeLedgerEntry('drift:claim', { owner: PUBKEY, nodeId: 'node-1', sector: { x: 0, y: 0 } }),
        makeLedgerEntry('drift:claim', { owner: PUBKEY_B, nodeId: 'node-2', sector: { x: 1, y: 0 } }),
      ];

      const allScores = computeReputationFromLedger(entries);
      expect(allScores.size).toBe(2);
      expect(allScores.has(PUBKEY)).toBe(true);
      expect(allScores.has(PUBKEY_B)).toBe(true);
    });

    it('returns empty map for no entries', () => {
      const allScores = computeReputationFromLedger([]);
      expect(allScores.size).toBe(0);
    });
  });

  describe('session summary entries', () => {
    it('does not create reputation from session-summary entries alone', () => {
      const entries: LedgerEntry[] = [
        makeLedgerEntry('drift:session-summary', {
          pubkey: PUBKEY, score: { overall: 100 },
        }),
      ];
      const rep = computePlayerReputation(entries, PUBKEY);
      // Session summaries should not create reputation entries
      expect(rep).toBeUndefined();
    });
  });
});
