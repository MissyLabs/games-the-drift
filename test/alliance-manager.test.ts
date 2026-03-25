import { describe, it, expect } from 'vitest';
import { AllianceManager } from '../src/host/alliance-manager.js';
import type { AllianceTerms } from '../src/shared/types.js';

const PLAYER_A = 'a'.repeat(64);
const PLAYER_B = 'b'.repeat(64);
const PLAYER_C = 'c'.repeat(64);
const PLAYER_D = 'd'.repeat(64);

const DEFAULT_TERMS: AllianceTerms = {
  resourceSharing: true,
  coBuildEnabled: true,
  mutualDefense: true,
  duration: 0, // never expires
};

describe('AllianceManager', () => {
  describe('formAlliance', () => {
    it('creates an alliance between two players', () => {
      const mgr = new AllianceManager();
      const result = mgr.formAlliance(PLAYER_A, PLAYER_B, 'TestAlliance', DEFAULT_TERMS, 10);
      expect(result.success).toBe(true);
      expect(result.alliance).toBeDefined();
      expect(result.alliance!.name).toBe('TestAlliance');
      expect(result.alliance!.members).toEqual([PLAYER_A, PLAYER_B]);
      expect(result.alliance!.formedAtTick).toBe(10);
    });

    it('rejects duplicate alliance between same players', () => {
      const mgr = new AllianceManager();
      mgr.formAlliance(PLAYER_A, PLAYER_B, 'First', DEFAULT_TERMS, 0);
      const result = mgr.formAlliance(PLAYER_A, PLAYER_B, 'Second', DEFAULT_TERMS, 0);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Already allied');
    });

    it('rejects when proposer at max alliances (3)', () => {
      const mgr = new AllianceManager();
      mgr.formAlliance(PLAYER_A, PLAYER_B, 'A1', DEFAULT_TERMS, 0);
      mgr.formAlliance(PLAYER_A, PLAYER_C, 'A2', DEFAULT_TERMS, 0);
      mgr.formAlliance(PLAYER_A, PLAYER_D, 'A3', DEFAULT_TERMS, 0);

      const newPlayer = 'e'.repeat(64);
      const result = mgr.formAlliance(PLAYER_A, newPlayer, 'A4', DEFAULT_TERMS, 0);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Proposer at max');
    });

    it('rejects when accepter at max alliances', () => {
      const mgr = new AllianceManager();
      mgr.formAlliance(PLAYER_B, PLAYER_A, 'A1', DEFAULT_TERMS, 0);
      mgr.formAlliance(PLAYER_C, PLAYER_A, 'A2', DEFAULT_TERMS, 0);
      mgr.formAlliance(PLAYER_D, PLAYER_A, 'A3', DEFAULT_TERMS, 0);

      const newPlayer = 'e'.repeat(64);
      const result = mgr.formAlliance(newPlayer, PLAYER_A, 'A4', DEFAULT_TERMS, 0);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Accepter at max');
    });

    it('sets expiry tick when duration > 0', () => {
      const mgr = new AllianceManager();
      const terms: AllianceTerms = { ...DEFAULT_TERMS, duration: 50 };
      const result = mgr.formAlliance(PLAYER_A, PLAYER_B, 'Timed', terms, 10);
      expect(result.alliance!.expiresAtTick).toBe(60);
    });

    it('sets expiresAtTick=0 for duration=0 (never expires)', () => {
      const mgr = new AllianceManager();
      const result = mgr.formAlliance(PLAYER_A, PLAYER_B, 'Eternal', DEFAULT_TERMS, 10);
      expect(result.alliance!.expiresAtTick).toBe(0);
    });
  });

  describe('leaveAlliance', () => {
    it('removes a player from an alliance', () => {
      const mgr = new AllianceManager();
      mgr.formAlliance(PLAYER_A, PLAYER_B, 'Test', DEFAULT_TERMS, 0);

      const result = mgr.leaveAlliance(PLAYER_A, 'Test');
      expect(result).not.toBeNull();
      expect(result!.dissolved).toBe(true); // Only 1 member left
    });

    it('returns null for non-existent alliance', () => {
      const mgr = new AllianceManager();
      const result = mgr.leaveAlliance(PLAYER_A, 'DoesNotExist');
      expect(result).toBeNull();
    });

    it('returns null for player not in the named alliance', () => {
      const mgr = new AllianceManager();
      mgr.formAlliance(PLAYER_A, PLAYER_B, 'Test', DEFAULT_TERMS, 0);

      const result = mgr.leaveAlliance(PLAYER_C, 'Test');
      expect(result).toBeNull();
    });

    it('dissolves alliance when only 1 member remains', () => {
      const mgr = new AllianceManager();
      mgr.formAlliance(PLAYER_A, PLAYER_B, 'Test', DEFAULT_TERMS, 0);
      mgr.leaveAlliance(PLAYER_A, 'Test');

      expect(mgr.size).toBe(0);
      expect(mgr.getPlayerAlliances(PLAYER_B)).toHaveLength(0);
    });
  });

  describe('expireAlliances', () => {
    it('expires alliances past their tick', () => {
      const mgr = new AllianceManager();
      mgr.formAlliance(PLAYER_A, PLAYER_B, 'Timed', { ...DEFAULT_TERMS, duration: 10 }, 5);

      const expired = mgr.expireAlliances(15);
      expect(expired).toEqual(['Timed']);
      expect(mgr.size).toBe(0);
    });

    it('does not expire alliance with duration=0', () => {
      const mgr = new AllianceManager();
      mgr.formAlliance(PLAYER_A, PLAYER_B, 'Eternal', DEFAULT_TERMS, 0);

      const expired = mgr.expireAlliances(999);
      expect(expired).toHaveLength(0);
      expect(mgr.size).toBe(1);
    });

    it('expires multiple alliances on same tick', () => {
      const mgr = new AllianceManager();
      mgr.formAlliance(PLAYER_A, PLAYER_B, 'A1', { ...DEFAULT_TERMS, duration: 5 }, 10);
      mgr.formAlliance(PLAYER_C, PLAYER_D, 'A2', { ...DEFAULT_TERMS, duration: 5 }, 10);

      const expired = mgr.expireAlliances(15);
      expect(expired).toHaveLength(2);
      expect(mgr.size).toBe(0);
    });

    it('preserves non-expiring alliances when others expire', () => {
      const mgr = new AllianceManager();
      mgr.formAlliance(PLAYER_A, PLAYER_B, 'Timed', { ...DEFAULT_TERMS, duration: 5 }, 10);
      mgr.formAlliance(PLAYER_C, PLAYER_D, 'Eternal', DEFAULT_TERMS, 10);

      mgr.expireAlliances(15);
      expect(mgr.size).toBe(1);
      expect(mgr.getPlayerAlliances(PLAYER_C)).toHaveLength(1);
    });
  });

  describe('queries', () => {
    it('getPlayerAlliances returns all alliances for a player', () => {
      const mgr = new AllianceManager();
      mgr.formAlliance(PLAYER_A, PLAYER_B, 'A1', DEFAULT_TERMS, 0);
      mgr.formAlliance(PLAYER_A, PLAYER_C, 'A2', DEFAULT_TERMS, 0);

      const alliances = mgr.getPlayerAlliances(PLAYER_A);
      expect(alliances).toHaveLength(2);
    });

    it('areAllied returns true for allied players', () => {
      const mgr = new AllianceManager();
      mgr.formAlliance(PLAYER_A, PLAYER_B, 'Test', DEFAULT_TERMS, 0);

      expect(mgr.areAllied(PLAYER_A, PLAYER_B)).toBe(true);
      expect(mgr.areAllied(PLAYER_B, PLAYER_A)).toBe(true);
    });

    it('areAllied returns false for non-allied players', () => {
      const mgr = new AllianceManager();
      expect(mgr.areAllied(PLAYER_A, PLAYER_B)).toBe(false);
    });

    it('size tracks alliance count', () => {
      const mgr = new AllianceManager();
      expect(mgr.size).toBe(0);

      mgr.formAlliance(PLAYER_A, PLAYER_B, 'A1', DEFAULT_TERMS, 0);
      expect(mgr.size).toBe(1);

      mgr.formAlliance(PLAYER_C, PLAYER_D, 'A2', DEFAULT_TERMS, 0);
      expect(mgr.size).toBe(2);
    });
  });

  describe('set (restoration)', () => {
    it('restores an alliance from snapshot', () => {
      const mgr = new AllianceManager();
      mgr.set('restored-id', {
        id: 'restored-id',
        name: 'Restored',
        members: [PLAYER_A, PLAYER_B],
        terms: DEFAULT_TERMS,
        formedAtTick: 5,
        expiresAtTick: 0,
      });

      expect(mgr.size).toBe(1);
      expect(mgr.areAllied(PLAYER_A, PLAYER_B)).toBe(true);
    });
  });
});
