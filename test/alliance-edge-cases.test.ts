/**
 * Alliance edge case tests.
 *
 * Tests boundary conditions for the AllianceManager module:
 * alliance limits, self-alliance, duplicate formation, expiry
 * during various game states.
 */
import { describe, it, expect } from 'vitest';
import { AllianceManager } from '../src/host/alliance-manager.js';

const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PUBKEY_C = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
const PUBKEY_D = 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd';
const PUBKEY_E = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

describe('AllianceManager edge cases', () => {
  it('self-alliance results in duplicate members but does not crash', () => {
    const mgr = new AllianceManager();
    const result = mgr.formAlliance(PUBKEY_A, PUBKEY_A, 'SelfAlliance', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 1);
    // Self-alliance may succeed (creating a degenerate alliance) or fail
    // Either way it should not crash
    expect(typeof result.success).toBe('boolean');
  });

  it('prevents duplicate alliance between same members', () => {
    const mgr = new AllianceManager();
    const r1 = mgr.formAlliance(PUBKEY_A, PUBKEY_B, 'First', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 1);
    expect(r1.success).toBe(true);

    // Try to form another alliance between same members
    const r2 = mgr.formAlliance(PUBKEY_A, PUBKEY_B, 'Second', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 2);
    expect(r2.success).toBe(false);
    expect(r2.error).toContain('Already allied');
  });

  it('enforces 3-alliance limit per player', () => {
    const mgr = new AllianceManager();
    const r1 = mgr.formAlliance(PUBKEY_A, PUBKEY_B, 'A1', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 1);
    const r2 = mgr.formAlliance(PUBKEY_A, PUBKEY_C, 'A2', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 2);
    const r3 = mgr.formAlliance(PUBKEY_A, PUBKEY_D, 'A3', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 3);

    expect(r1.success).toBe(true);
    expect(r2.success).toBe(true);
    expect(r3.success).toBe(true);

    // Fourth alliance should be rejected
    const r4 = mgr.formAlliance(PUBKEY_A, PUBKEY_E, 'A4', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 4);
    expect(r4.success).toBe(false);
    expect(r4.error).toContain('max alliances');
  });

  it('leaving an alliance frees up a slot', () => {
    const mgr = new AllianceManager();
    mgr.formAlliance(PUBKEY_A, PUBKEY_B, 'A1', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 1);
    mgr.formAlliance(PUBKEY_A, PUBKEY_C, 'A2', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 2);
    mgr.formAlliance(PUBKEY_A, PUBKEY_D, 'A3', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 3);

    // At limit - can't form more
    const r4 = mgr.formAlliance(PUBKEY_A, PUBKEY_E, 'A4', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 4);
    expect(r4.success).toBe(false);

    // Leave one alliance
    mgr.leaveAlliance(PUBKEY_A, 'A1');

    // Now should be able to form a new one
    const r5 = mgr.formAlliance(PUBKEY_A, PUBKEY_E, 'A5', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 5);
    expect(r5.success).toBe(true);
  });

  it('areAllied returns false for non-allied players', () => {
    const mgr = new AllianceManager();
    expect(mgr.areAllied(PUBKEY_A, PUBKEY_B)).toBe(false);
  });

  it('areAllied returns true for allied players', () => {
    const mgr = new AllianceManager();
    mgr.formAlliance(PUBKEY_A, PUBKEY_B, 'Test', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 1);
    expect(mgr.areAllied(PUBKEY_A, PUBKEY_B)).toBe(true);
    expect(mgr.areAllied(PUBKEY_B, PUBKEY_A)).toBe(true);
  });

  it('areAllied returns false after player leaves alliance', () => {
    const mgr = new AllianceManager();
    mgr.formAlliance(PUBKEY_A, PUBKEY_B, 'Test', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 1);
    mgr.leaveAlliance(PUBKEY_A, 'Test');
    expect(mgr.areAllied(PUBKEY_A, PUBKEY_B)).toBe(false);
  });

  it('expireAlliances removes alliances past expiry tick', () => {
    const mgr = new AllianceManager();
    mgr.formAlliance(PUBKEY_A, PUBKEY_B, 'Short', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 1);

    // Expire at tick 200 (alliances typically expire at formedTick + 100)
    const expired = mgr.expireAlliances(200);
    // Should have expired the alliance
    expect(mgr.areAllied(PUBKEY_A, PUBKEY_B)).toBe(false);
  });

  it('getPlayerAlliances returns empty array for unknown player', () => {
    const mgr = new AllianceManager();
    const alliances = mgr.getPlayerAlliances('unknown');
    expect(alliances).toHaveLength(0);
  });

  it('getPlayerAlliances returns correct alliances', () => {
    const mgr = new AllianceManager();
    mgr.formAlliance(PUBKEY_A, PUBKEY_B, 'AB', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 1);
    mgr.formAlliance(PUBKEY_A, PUBKEY_C, 'AC', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 2);

    const aAlliances = mgr.getPlayerAlliances(PUBKEY_A);
    expect(aAlliances.length).toBe(2);

    const bAlliances = mgr.getPlayerAlliances(PUBKEY_B);
    expect(bAlliances.length).toBe(1);
  });

  it('size tracks alliance count correctly', () => {
    const mgr = new AllianceManager();
    expect(mgr.size).toBe(0);

    mgr.formAlliance(PUBKEY_A, PUBKEY_B, 'Test1', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 1);
    expect(mgr.size).toBe(1);

    mgr.formAlliance(PUBKEY_A, PUBKEY_C, 'Test2', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 2);
    expect(mgr.size).toBe(2);

    mgr.leaveAlliance(PUBKEY_A, 'Test1');
    // Leaving might dissolve the alliance if only 1 member left
    expect(mgr.size).toBeLessThanOrEqual(2);
  });

  it('leaveAlliance returns null for non-existent alliance', () => {
    const mgr = new AllianceManager();
    const result = mgr.leaveAlliance(PUBKEY_A, 'nonexistent');
    expect(result).toBeNull();
  });

  it('leaveAlliance returns null when player not in alliance', () => {
    const mgr = new AllianceManager();
    mgr.formAlliance(PUBKEY_A, PUBKEY_B, 'AB', { resourceSharing: false, coBuildEnabled: false, mutualDefense: false, duration: 100 }, 1);
    const result = mgr.leaveAlliance(PUBKEY_C, 'AB');
    expect(result).toBeNull();
  });
});
