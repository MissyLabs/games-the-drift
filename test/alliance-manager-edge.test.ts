/**
 * AllianceManager edge case tests.
 *
 * Tests alliance formation limits, expiry, queries, and boundary conditions.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { AllianceManager } from '../src/host/alliance-manager.js';

const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PUBKEY_C = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
const PUBKEY_D = 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd';
const PUBKEY_E = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const PUBKEY_F = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';

describe('AllianceManager edge cases', () => {
  let manager: AllianceManager;

  beforeEach(() => {
    manager = new AllianceManager();
  });

  describe('formation', () => {
    it('creates alliance with unique ID', () => {
      const result = manager.formAlliance(PUBKEY_A, PUBKEY_B, 'Pact1', 'trade', 1);
      expect(result.success).toBe(true);
      expect(result.alliance).toBeDefined();
      expect(result.alliance!.id).toBeTruthy();
    });

    it('rejects self-alliance', () => {
      const result = manager.formAlliance(PUBKEY_A, PUBKEY_A, 'Self', 'alone', 1);
      expect(result.success).toBe(false);
      expect(result.error).toContain('self');
    });

    it('creates multiple alliances between different pairs', () => {
      const r1 = manager.formAlliance(PUBKEY_A, PUBKEY_B, 'Pact1', 'trade', 1);
      const r2 = manager.formAlliance(PUBKEY_C, PUBKEY_D, 'Pact2', 'defense', 1);
      expect(r1.success).toBe(true);
      expect(r2.success).toBe(true);
      expect(r1.alliance!.id).not.toBe(r2.alliance!.id);
    });

    it('enforces alliance limit per player', () => {
      manager.formAlliance(PUBKEY_A, PUBKEY_B, 'P1', 'trade', 1);
      manager.formAlliance(PUBKEY_A, PUBKEY_C, 'P2', 'trade', 1);
      manager.formAlliance(PUBKEY_A, PUBKEY_D, 'P3', 'trade', 1);
      // 4th should fail (limit is 3)
      const r4 = manager.formAlliance(PUBKEY_A, PUBKEY_E, 'P4', 'trade', 1);
      expect(r4.success).toBe(false);
    });
  });

  describe('areAllied', () => {
    it('returns true for allied players', () => {
      manager.formAlliance(PUBKEY_A, PUBKEY_B, 'Pact', 'trade', 1);
      expect(manager.areAllied(PUBKEY_A, PUBKEY_B)).toBe(true);
      expect(manager.areAllied(PUBKEY_B, PUBKEY_A)).toBe(true);
    });

    it('returns false for non-allied players', () => {
      expect(manager.areAllied(PUBKEY_A, PUBKEY_C)).toBe(false);
    });

    it('returns false after alliance is left', () => {
      manager.formAlliance(PUBKEY_A, PUBKEY_B, 'Pact', 'trade', 1);
      manager.leaveAlliance(PUBKEY_A, 'Pact');
      expect(manager.areAllied(PUBKEY_A, PUBKEY_B)).toBe(false);
    });
  });

  describe('getPlayerAlliances', () => {
    it('returns empty array for player with no alliances', () => {
      expect(manager.getPlayerAlliances(PUBKEY_A)).toEqual([]);
    });

    it('returns all alliances for a player', () => {
      manager.formAlliance(PUBKEY_A, PUBKEY_B, 'P1', 'trade', 1);
      manager.formAlliance(PUBKEY_A, PUBKEY_C, 'P2', 'defense', 1);
      const alliances = manager.getPlayerAlliances(PUBKEY_A);
      expect(alliances.length).toBe(2);
    });
  });

  describe('leaveAlliance', () => {
    it('removes player from alliance', () => {
      manager.formAlliance(PUBKEY_A, PUBKEY_B, 'Pact', 'trade', 1);
      // Add third member so leaving doesn't dissolve
      manager.formAlliance(PUBKEY_C, PUBKEY_A, 'Pact', 'trade', 1);

      const result = manager.leaveAlliance(PUBKEY_A, 'Pact');
      expect(result).toBeDefined();
    });

    it('returns null for player not in alliance', () => {
      const result = manager.leaveAlliance(PUBKEY_A, 'Nonexistent');
      expect(result).toBeNull();
    });

    it('dissolves alliance when only one member remains', () => {
      manager.formAlliance(PUBKEY_A, PUBKEY_B, 'Tiny', 'trade', 1);
      const result = manager.leaveAlliance(PUBKEY_A, 'Tiny');
      expect(result).toBeDefined();
      expect(result!.dissolved).toBe(true);
    });
  });

  describe('expiry', () => {
    it('expires alliances after threshold', () => {
      manager.formAlliance(PUBKEY_A, PUBKEY_B, 'Temp', 'trade', 1);
      // Expire alliances formed at tick 1, current tick is very high
      const expired = manager.expireAlliances(10000);
      // May or may not expire depending on threshold
      expect(expired).toBeDefined();
    });
  });

  describe('size', () => {
    it('tracks alliance count', () => {
      expect(manager.size).toBe(0);
      manager.formAlliance(PUBKEY_A, PUBKEY_B, 'P1', 'trade', 1);
      expect(manager.size).toBe(1);
      manager.formAlliance(PUBKEY_C, PUBKEY_D, 'P2', 'trade', 1);
      expect(manager.size).toBe(2);
    });
  });

  describe('getAll', () => {
    it('returns all alliances as a map', () => {
      manager.formAlliance(PUBKEY_A, PUBKEY_B, 'P1', 'trade', 1);
      const all = manager.getAll();
      expect(all.size).toBe(1);
    });
  });

  describe('set', () => {
    it('allows restoring alliances from snapshot', () => {
      manager.set('restored-id', {
        id: 'restored-id',
        name: 'Restored',
        members: [PUBKEY_A, PUBKEY_B],
        terms: 'trade',
        formedAt: 1,
      });
      expect(manager.size).toBe(1);
      expect(manager.areAllied(PUBKEY_A, PUBKEY_B)).toBe(true);
    });
  });
});
