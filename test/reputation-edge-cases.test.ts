/**
 * Cross-game reputation computer edge case tests.
 *
 * Tests deterministic reputation computation from ledger entries,
 * empty inputs, and category scoring.
 */
import { describe, it, expect } from 'vitest';
import { computeReputationFromLedger } from '../src/shared/reputation.js';
import type { LedgerEntry } from '../src/shared/types.js';

const PUBKEY = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

function makeEntry(type: string, data: Record<string, unknown>): LedgerEntry {
  return {
    type: type as any,
    tick: 1,
    timestamp: Date.now(),
    data,
    signature: '',
  };
}

describe('computeReputationFromLedger', () => {
  describe('empty inputs', () => {
    it('returns empty map for no entries', () => {
      const scores = computeReputationFromLedger([]);
      expect(scores.size).toBe(0);
    });
  });

  describe('territory scoring', () => {
    it('awards territory points for claims', () => {
      const entries = [
        makeEntry('drift:claim', { owner: PUBKEY, nodeId: 'n1', sector: { x: 0, y: 0 } }),
        makeEntry('drift:claim', { owner: PUBKEY, nodeId: 'n2', sector: { x: 1, y: 0 } }),
      ];
      const scores = computeReputationFromLedger(entries);
      const score = scores.get(PUBKEY);
      expect(score).toBeDefined();
      expect(score!.territory).toBeGreaterThan(0);
    });

    it('awards territory points for builds', () => {
      const entries = [
        makeEntry('drift:claim', { owner: PUBKEY, nodeId: 'n1', sector: { x: 0, y: 0 } }),
        makeEntry('drift:build', { builder: PUBKEY, nodeId: 'n1', structureType: 'extractor' }),
      ];
      const scores = computeReputationFromLedger(entries);
      const score = scores.get(PUBKEY);
      expect(score).toBeDefined();
      expect(score!.territory).toBeGreaterThan(0);
    });

    it('separate players get separate scores', () => {
      const entries = [
        makeEntry('drift:claim', { owner: PUBKEY, nodeId: 'n1', sector: { x: 0, y: 0 } }),
        makeEntry('drift:claim', { owner: PUBKEY_B, nodeId: 'n2', sector: { x: 1, y: 0 } }),
      ];
      const scores = computeReputationFromLedger(entries);
      expect(scores.has(PUBKEY)).toBe(true);
      expect(scores.has(PUBKEY_B)).toBe(true);
    });
  });

  describe('exploration scoring', () => {
    it('awards first-sector bonus', () => {
      const entries = [
        makeEntry('drift:claim', { owner: PUBKEY, nodeId: 'n1', sector: { x: 0, y: 0 } }),
        makeEntry('drift:claim', { owner: PUBKEY, nodeId: 'n2', sector: { x: 1, y: 0 } }),
        makeEntry('drift:claim', { owner: PUBKEY, nodeId: 'n3', sector: { x: 2, y: 0 } }),
      ];
      const scores = computeReputationFromLedger(entries);
      const score = scores.get(PUBKEY);
      expect(score).toBeDefined();
      expect(score!.exploration).toBeGreaterThan(0);
    });
  });

  describe('cooperation scoring', () => {
    it('awards cooperation points for alliances', () => {
      const entries = [
        makeEntry('drift:alliance', {
          allianceId: 'a1',
          members: [PUBKEY, PUBKEY_B],
          name: 'Pact',
        }),
      ];
      const scores = computeReputationFromLedger(entries);
      const scoreA = scores.get(PUBKEY);
      const scoreB = scores.get(PUBKEY_B);
      expect(scoreA).toBeDefined();
      expect(scoreB).toBeDefined();
      expect(scoreA!.cooperation).toBeGreaterThan(0);
      expect(scoreB!.cooperation).toBeGreaterThan(0);
    });

    it('awards cooperation points for transfers', () => {
      const entries = [
        makeEntry('drift:transfer', {
          sender: PUBKEY,
          recipient: PUBKEY_B,
          resources: { CRYSTAL: 10 },
        }),
      ];
      const scores = computeReputationFromLedger(entries);
      const score = scores.get(PUBKEY);
      expect(score).toBeDefined();
      expect(score!.cooperation).toBeGreaterThan(0);
    });
  });

  describe('determinism', () => {
    it('same entries produce identical scores', () => {
      const entries = [
        makeEntry('drift:claim', { owner: PUBKEY, nodeId: 'n1', sector: { x: 0, y: 0 } }),
        makeEntry('drift:build', { builder: PUBKEY, nodeId: 'n1', structureType: 'extractor' }),
        makeEntry('drift:alliance', { allianceId: 'a1', members: [PUBKEY, PUBKEY_B], name: 'Pact' }),
        makeEntry('drift:transfer', { sender: PUBKEY, recipient: PUBKEY_B, resources: { CRYSTAL: 5 } }),
      ];
      const scores1 = computeReputationFromLedger(entries);
      const scores2 = computeReputationFromLedger(entries);
      expect(scores1.get(PUBKEY)).toEqual(scores2.get(PUBKEY));
    });
  });

  describe('overall score', () => {
    it('is weighted combination', () => {
      const entries = [
        makeEntry('drift:claim', { owner: PUBKEY, nodeId: 'n1', sector: { x: 0, y: 0 } }),
        makeEntry('drift:alliance', { allianceId: 'a1', members: [PUBKEY, PUBKEY_B], name: 'Pact' }),
      ];
      const scores = computeReputationFromLedger(entries);
      const score = scores.get(PUBKEY)!;
      expect(score.overall).toBeGreaterThan(0);
    });
  });

  describe('decay entries', () => {
    it('handles decay entries without error', () => {
      const entries = [
        makeEntry('drift:decay', { nodeId: 'n1', sector: { x: 0, y: 0 }, owner: PUBKEY }),
      ];
      const scores = computeReputationFromLedger(entries);
      // Should not crash, may or may not have entries
      expect(scores).toBeDefined();
    });
  });

  describe('multiple players and actions', () => {
    it('computes correct scores for complex scenario', () => {
      const entries = [
        // Player A claims in 3 sectors
        makeEntry('drift:claim', { owner: PUBKEY, nodeId: 'n1', sector: { x: 0, y: 0 } }),
        makeEntry('drift:claim', { owner: PUBKEY, nodeId: 'n2', sector: { x: 1, y: 0 } }),
        makeEntry('drift:claim', { owner: PUBKEY, nodeId: 'n3', sector: { x: 0, y: 1 } }),
        // Player B claims in 1 sector
        makeEntry('drift:claim', { owner: PUBKEY_B, nodeId: 'n4', sector: { x: -1, y: 0 } }),
        // Player A builds
        makeEntry('drift:build', { builder: PUBKEY, nodeId: 'n1', structureType: 'extractor' }),
        // Alliance
        makeEntry('drift:alliance', { allianceId: 'a1', members: [PUBKEY, PUBKEY_B], name: 'Pact' }),
        // Transfer
        makeEntry('drift:transfer', { sender: PUBKEY, recipient: PUBKEY_B, resources: { CRYSTAL: 50 } }),
      ];
      const scores = computeReputationFromLedger(entries);

      // Player A should have higher territory and exploration
      const scoreA = scores.get(PUBKEY)!;
      const scoreB = scores.get(PUBKEY_B)!;
      expect(scoreA.territory).toBeGreaterThan(scoreB.territory);
      expect(scoreA.exploration).toBeGreaterThanOrEqual(scoreB.exploration);
    });
  });
});
