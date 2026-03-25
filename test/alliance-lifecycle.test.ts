/**
 * Alliance lifecycle scenario tests.
 *
 * These tests exercise the AllianceManager through complete end-to-end
 * lifecycle flows: formation, membership queries, expiry, dissolution, and
 * snapshot restoration.  They use the real AllianceManager without mocking.
 *
 * Coverage targets:
 *   1.  Form → areAllied → leave → not allied
 *   2.  Form 3 alliances → 4th fails at MAX_ALLIANCES_PER_PLAYER
 *   3.  Expiry: form with finite duration → tick past expiry → removed
 *   4.  A-B allied, B-C allied → A and C are not allied
 *   5.  AllianceTerms objects with different field combinations preserved
 *   6.  getPlayerAlliances count tracks correctly across formations
 *   7.  Alliance IDs are unique across rapid successive formations
 *   8.  Snapshot restoration via set() makes alliances queryable
 *   9.  Two-member alliance: one member leaves → alliance dissolved
 *  10.  Three-member alliance: one member leaves → alliance continues with 2
 *  11.  size property tracks correctly through form / leave / expire
 *  12.  Self-alliance prevention (distinct error message path)
 *  13.  Indefinite alliance (duration 0) is not expired by expireAlliances
 *  14.  Restored alliance via set() is included in getPlayerAlliances count
 *  15.  Proposer-at-limit blocks formation even when accepter has room
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AllianceManager } from '../src/host/alliance-manager.js';
import { MAX_ALLIANCES_PER_PLAYER } from '../src/shared/constants.js';
import type { Alliance, AllianceTerms } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Stable test pubkeys
// ---------------------------------------------------------------------------

const PLAYER_A = 'aa'.repeat(32); // 64-char hex
const PLAYER_B = 'bb'.repeat(32);
const PLAYER_C = 'cc'.repeat(32);
const PLAYER_D = 'dd'.repeat(32);
const PLAYER_E = 'ee'.repeat(32);

// ---------------------------------------------------------------------------
// Term fixtures
// ---------------------------------------------------------------------------

/** Full-featured, time-limited terms. */
const FULL_TERMS: AllianceTerms = {
  resourceSharing: true,
  coBuildEnabled: true,
  mutualDefense: true,
  duration: 50,
};

/** Minimal terms — no features, indefinite duration. */
const MINIMAL_TERMS: AllianceTerms = {
  resourceSharing: false,
  coBuildEnabled: false,
  mutualDefense: false,
  duration: 0,
};

/** Trade-only terms. */
const TRADE_TERMS: AllianceTerms = {
  resourceSharing: true,
  coBuildEnabled: false,
  mutualDefense: false,
  duration: 100,
};

/** Defense-only terms. */
const DEFENSE_TERMS: AllianceTerms = {
  resourceSharing: false,
  coBuildEnabled: false,
  mutualDefense: true,
  duration: 200,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build a minimal valid Alliance object for direct set() restoration.
 * The terms field uses a proper AllianceTerms object so TypeScript is satisfied.
 */
function makeStoredAlliance(overrides: Partial<Alliance> = {}): Alliance {
  return {
    id: 'stored-id',
    name: 'Stored Alliance',
    members: [PLAYER_A, PLAYER_B],
    terms: { ...MINIMAL_TERMS },
    formedAtTick: 1,
    expiresAtTick: 0,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('AllianceManager full lifecycle scenarios', () => {
  let manager: AllianceManager;

  beforeEach(() => {
    manager = new AllianceManager();
  });

  // -------------------------------------------------------------------------
  // Scenario 1: Form → areAllied → leave → not allied
  // -------------------------------------------------------------------------

  it('scenario 1: players are allied after formation and not allied after leaving', () => {
    // Arrange
    const tick = 1;

    // Act: form
    const result = manager.formAlliance(PLAYER_A, PLAYER_B, 'Iron Pact', FULL_TERMS, tick);
    expect(result.success).toBe(true);
    const allianceName = result.alliance!.name;

    // Assert: allied
    expect(manager.areAllied(PLAYER_A, PLAYER_B)).toBe(true);
    expect(manager.areAllied(PLAYER_B, PLAYER_A)).toBe(true); // symmetrical

    // Act: leave (two-member → dissolution)
    const leaveResult = manager.leaveAlliance(PLAYER_A, allianceName);
    expect(leaveResult).not.toBeNull();

    // Assert: no longer allied
    expect(manager.areAllied(PLAYER_A, PLAYER_B)).toBe(false);
  });

  // -------------------------------------------------------------------------
  // Scenario 2: Form 3 alliances → 4th attempt fails at MAX_ALLIANCES_PER_PLAYER
  // -------------------------------------------------------------------------

  it('scenario 2: fourth alliance attempt is rejected once a player reaches the limit', () => {
    // Confirm the constant is 3 so the test logic makes sense.
    expect(MAX_ALLIANCES_PER_PLAYER).toBe(3);

    const tick = 1;

    // Form exactly MAX_ALLIANCES_PER_PLAYER alliances for PLAYER_A.
    const r1 = manager.formAlliance(PLAYER_A, PLAYER_B, 'Pact1', MINIMAL_TERMS, tick);
    const r2 = manager.formAlliance(PLAYER_A, PLAYER_C, 'Pact2', MINIMAL_TERMS, tick);
    const r3 = manager.formAlliance(PLAYER_A, PLAYER_D, 'Pact3', MINIMAL_TERMS, tick);
    expect(r1.success).toBe(true);
    expect(r2.success).toBe(true);
    expect(r3.success).toBe(true);

    // 4th must fail.
    const r4 = manager.formAlliance(PLAYER_A, PLAYER_E, 'Pact4', MINIMAL_TERMS, tick);
    expect(r4.success).toBe(false);
    expect(r4.alliance).toBeUndefined();
    expect(r4.error).toMatch(/max/i);
  });

  // -------------------------------------------------------------------------
  // Scenario 3: Expiry flow — form with finite duration, advance tick, verify removed
  // -------------------------------------------------------------------------

  it('scenario 3: alliance with finite duration is removed after tick reaches expiresAtTick', () => {
    // Arrange: form at tick 10 with duration 5 → expires at tick 15.
    const formedAt = 10;
    const terms: AllianceTerms = { ...FULL_TERMS, duration: 5 };
    const result = manager.formAlliance(PLAYER_A, PLAYER_B, 'Temp Pact', terms, formedAt);
    expect(result.success).toBe(true);
    expect(result.alliance!.expiresAtTick).toBe(15);

    // Before expiry: still allied.
    expect(manager.areAllied(PLAYER_A, PLAYER_B)).toBe(true);

    // Act: advance past expiry.
    const expired = manager.expireAlliances(15);

    // Assert: the alliance name is in the expired list.
    expect(expired).toContain('Temp Pact');

    // Assert: no longer allied, removed from storage.
    expect(manager.areAllied(PLAYER_A, PLAYER_B)).toBe(false);
    expect(manager.size).toBe(0);
  });

  // -------------------------------------------------------------------------
  // Scenario 4: A-B allied, B-C allied → A and C share no alliance
  // -------------------------------------------------------------------------

  it('scenario 4: separate pairwise alliances do not transitively make non-members allied', () => {
    const tick = 1;
    manager.formAlliance(PLAYER_A, PLAYER_B, 'AB Pact', MINIMAL_TERMS, tick);
    manager.formAlliance(PLAYER_B, PLAYER_C, 'BC Pact', MINIMAL_TERMS, tick);

    // A and B are allied.
    expect(manager.areAllied(PLAYER_A, PLAYER_B)).toBe(true);
    // B and C are allied.
    expect(manager.areAllied(PLAYER_B, PLAYER_C)).toBe(true);
    // A and C are NOT allied (no transitive alliance).
    expect(manager.areAllied(PLAYER_A, PLAYER_C)).toBe(false);
    expect(manager.areAllied(PLAYER_C, PLAYER_A)).toBe(false);
  });

  // -------------------------------------------------------------------------
  // Scenario 5: AllianceTerms with different field combinations are preserved
  // -------------------------------------------------------------------------

  it('scenario 5: alliance stores and returns each distinct terms configuration accurately', () => {
    const tick = 1;

    const r1 = manager.formAlliance(PLAYER_A, PLAYER_B, 'Trade Only', TRADE_TERMS, tick);
    const r2 = manager.formAlliance(PLAYER_A, PLAYER_C, 'Defense Only', DEFENSE_TERMS, tick);

    expect(r1.success).toBe(true);
    expect(r2.success).toBe(true);

    const tradeAlliance = r1.alliance!;
    expect(tradeAlliance.terms.resourceSharing).toBe(true);
    expect(tradeAlliance.terms.coBuildEnabled).toBe(false);
    expect(tradeAlliance.terms.mutualDefense).toBe(false);
    expect(tradeAlliance.terms.duration).toBe(100);

    const defenseAlliance = r2.alliance!;
    expect(defenseAlliance.terms.resourceSharing).toBe(false);
    expect(defenseAlliance.terms.coBuildEnabled).toBe(false);
    expect(defenseAlliance.terms.mutualDefense).toBe(true);
    expect(defenseAlliance.terms.duration).toBe(200);
  });

  // -------------------------------------------------------------------------
  // Scenario 6: getPlayerAlliances count tracks across multiple formations
  // -------------------------------------------------------------------------

  it('scenario 6: getPlayerAlliances count reflects every alliance the player belongs to', () => {
    const tick = 1;

    expect(manager.getPlayerAlliances(PLAYER_A)).toHaveLength(0);

    manager.formAlliance(PLAYER_A, PLAYER_B, 'First', MINIMAL_TERMS, tick);
    expect(manager.getPlayerAlliances(PLAYER_A)).toHaveLength(1);

    manager.formAlliance(PLAYER_A, PLAYER_C, 'Second', MINIMAL_TERMS, tick);
    expect(manager.getPlayerAlliances(PLAYER_A)).toHaveLength(2);

    manager.formAlliance(PLAYER_A, PLAYER_D, 'Third', MINIMAL_TERMS, tick);
    expect(manager.getPlayerAlliances(PLAYER_A)).toHaveLength(3);

    // PLAYER_B is in only one alliance.
    expect(manager.getPlayerAlliances(PLAYER_B)).toHaveLength(1);
    // PLAYER_E has none.
    expect(manager.getPlayerAlliances(PLAYER_E)).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // Scenario 7: Alliance IDs are unique across rapid successive formations
  // -------------------------------------------------------------------------

  it('scenario 7: IDs produced in rapid succession are all distinct', () => {
    const tick = 1;

    // Use a set of disjoint pairs so each formation succeeds.
    const pairs: [string, string][] = [
      [PLAYER_A, PLAYER_B],
      [PLAYER_A, PLAYER_C],
      [PLAYER_A, PLAYER_D],
    ];

    const ids: string[] = pairs.map(([p, a], i) => {
      const result = manager.formAlliance(p, a, `Pact${i}`, MINIMAL_TERMS, tick);
      expect(result.success).toBe(true);
      return result.alliance!.id;
    });

    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);
  });

  // -------------------------------------------------------------------------
  // Scenario 8: Restore alliances via set() and verify they are queryable
  // -------------------------------------------------------------------------

  it('scenario 8: alliances restored via set() are visible to areAllied and getPlayerAlliances', () => {
    const restored = makeStoredAlliance({
      id: 'snapshot-01',
      name: 'Restored Pact',
      members: [PLAYER_A, PLAYER_B],
      terms: { ...FULL_TERMS, duration: 0 },
      formedAtTick: 5,
      expiresAtTick: 0,
    });

    manager.set(restored.id, restored);

    // Size reflects the restoration.
    expect(manager.size).toBe(1);

    // areAllied works for restored members.
    expect(manager.areAllied(PLAYER_A, PLAYER_B)).toBe(true);

    // getPlayerAlliances includes the restored alliance.
    const playerAlliances = manager.getPlayerAlliances(PLAYER_A);
    expect(playerAlliances).toHaveLength(1);
    expect(playerAlliances[0].id).toBe('snapshot-01');
    expect(playerAlliances[0].name).toBe('Restored Pact');
  });

  // -------------------------------------------------------------------------
  // Scenario 9: Two-member alliance — one member leaves → dissolved
  // -------------------------------------------------------------------------

  it('scenario 9: two-member alliance is dissolved when one member leaves', () => {
    manager.formAlliance(PLAYER_A, PLAYER_B, 'Duo Pact', MINIMAL_TERMS, 1);
    expect(manager.size).toBe(1);

    const result = manager.leaveAlliance(PLAYER_A, 'Duo Pact');

    expect(result).not.toBeNull();
    expect(result!.dissolved).toBe(true);

    // Alliance is gone from storage.
    expect(manager.size).toBe(0);

    // Both players no longer allied.
    expect(manager.areAllied(PLAYER_A, PLAYER_B)).toBe(false);
    expect(manager.getPlayerAlliances(PLAYER_A)).toHaveLength(0);
    expect(manager.getPlayerAlliances(PLAYER_B)).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // Scenario 10: Three-member alliance — one leaves → continues with 2
  // -------------------------------------------------------------------------

  it('scenario 10: three-member alliance continues with two members after one leaves', () => {
    // Build a three-member alliance via set() since formAlliance only adds two.
    const threeWay = makeStoredAlliance({
      id: 'trio-01',
      name: 'Trio Pact',
      members: [PLAYER_A, PLAYER_B, PLAYER_C],
      terms: { ...MINIMAL_TERMS },
      formedAtTick: 1,
      expiresAtTick: 0,
    });
    manager.set(threeWay.id, threeWay);
    expect(manager.size).toBe(1);

    // PLAYER_A leaves.
    const result = manager.leaveAlliance(PLAYER_A, 'Trio Pact');
    expect(result).not.toBeNull();
    expect(result!.dissolved).toBe(false);

    // Alliance still exists.
    expect(manager.size).toBe(1);

    // B and C are still allied.
    expect(manager.areAllied(PLAYER_B, PLAYER_C)).toBe(true);

    // A is no longer in the alliance.
    expect(manager.areAllied(PLAYER_A, PLAYER_B)).toBe(false);
    expect(manager.areAllied(PLAYER_A, PLAYER_C)).toBe(false);
    expect(manager.getPlayerAlliances(PLAYER_A)).toHaveLength(0);

    // Remaining members each have one alliance.
    expect(manager.getPlayerAlliances(PLAYER_B)).toHaveLength(1);
    expect(manager.getPlayerAlliances(PLAYER_C)).toHaveLength(1);
  });

  // -------------------------------------------------------------------------
  // Scenario 11: size property tracks through form / leave / expire
  // -------------------------------------------------------------------------

  it('scenario 11: size property reflects additions, removals, and expirations accurately', () => {
    expect(manager.size).toBe(0);

    // Form two alliances.
    manager.formAlliance(PLAYER_A, PLAYER_B, 'Alpha', MINIMAL_TERMS, 1);
    expect(manager.size).toBe(1);

    const expiringTerms: AllianceTerms = { ...MINIMAL_TERMS, duration: 10 };
    manager.formAlliance(PLAYER_C, PLAYER_D, 'Beta', expiringTerms, 1);
    expect(manager.size).toBe(2);

    // One player leaves the first alliance → dissolution.
    manager.leaveAlliance(PLAYER_A, 'Alpha');
    expect(manager.size).toBe(1);

    // Expire the second alliance (formed at tick 1, duration 10 → expires at 11).
    const expired = manager.expireAlliances(11);
    expect(expired).toContain('Beta');
    expect(manager.size).toBe(0);
  });

  // -------------------------------------------------------------------------
  // Scenario 12: Self-alliance prevention
  // -------------------------------------------------------------------------

  it('scenario 12: formAlliance rejects a player attempting to ally with themselves', () => {
    const result = manager.formAlliance(PLAYER_A, PLAYER_A, 'Solo', MINIMAL_TERMS, 1);

    expect(result.success).toBe(false);
    expect(result.alliance).toBeUndefined();
    // Error message must reference the self-alliance concept.
    expect(result.error).toBeTruthy();
    expect(result.error!.toLowerCase()).toMatch(/self|yourself/);

    // Manager state is unchanged.
    expect(manager.size).toBe(0);
    expect(manager.areAllied(PLAYER_A, PLAYER_A)).toBe(false);
  });

  // -------------------------------------------------------------------------
  // Scenario 13: Indefinite alliance (duration 0) survives expireAlliances
  // -------------------------------------------------------------------------

  it('scenario 13: alliance with duration 0 is not removed by expireAlliances at any tick', () => {
    manager.formAlliance(PLAYER_A, PLAYER_B, 'Forever Pact', MINIMAL_TERMS, 1);
    expect(manager.size).toBe(1);

    // Run expiry at an extremely high tick.
    const expired = manager.expireAlliances(999_999);

    expect(expired).toHaveLength(0);
    expect(manager.size).toBe(1);
    expect(manager.areAllied(PLAYER_A, PLAYER_B)).toBe(true);
  });

  // -------------------------------------------------------------------------
  // Scenario 14: Restored alliance is included in getPlayerAlliances count
  // -------------------------------------------------------------------------

  it('scenario 14: player count reflects both formed and set()-restored alliances', () => {
    // Form one alliance normally.
    manager.formAlliance(PLAYER_A, PLAYER_B, 'Organic', MINIMAL_TERMS, 1);
    expect(manager.getPlayerAlliances(PLAYER_A)).toHaveLength(1);

    // Restore a second alliance via set() for the same player.
    const restored = makeStoredAlliance({
      id: 'restored-02',
      name: 'Snapshot',
      members: [PLAYER_A, PLAYER_C],
      terms: { ...MINIMAL_TERMS },
      formedAtTick: 0,
      expiresAtTick: 0,
    });
    manager.set(restored.id, restored);

    // Player A should now appear in two alliances.
    const alliances = manager.getPlayerAlliances(PLAYER_A);
    expect(alliances).toHaveLength(2);

    const names = alliances.map(a => a.name).sort();
    expect(names).toEqual(['Organic', 'Snapshot']);

    // Total storage reflects both.
    expect(manager.size).toBe(2);
  });

  // -------------------------------------------------------------------------
  // Scenario 15: Proposer at limit blocks formation even when accepter has room
  // -------------------------------------------------------------------------

  it('scenario 15: formation fails when proposer is at the limit even if accepter has capacity', () => {
    expect(MAX_ALLIANCES_PER_PLAYER).toBe(3);

    // Fill PLAYER_A up to the limit using distinct accepters.
    manager.formAlliance(PLAYER_A, PLAYER_B, 'Fill1', MINIMAL_TERMS, 1);
    manager.formAlliance(PLAYER_A, PLAYER_C, 'Fill2', MINIMAL_TERMS, 1);
    manager.formAlliance(PLAYER_A, PLAYER_D, 'Fill3', MINIMAL_TERMS, 1);
    expect(manager.getPlayerAlliances(PLAYER_A)).toHaveLength(3);

    // PLAYER_E has zero alliances — plenty of room on the accepter side.
    expect(manager.getPlayerAlliances(PLAYER_E)).toHaveLength(0);

    // Attempt: PLAYER_A (full) proposes to PLAYER_E (empty).
    const result = manager.formAlliance(PLAYER_A, PLAYER_E, 'Overflow', MINIMAL_TERMS, 1);

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/proposer|max/i);

    // PLAYER_E is unaffected.
    expect(manager.getPlayerAlliances(PLAYER_E)).toHaveLength(0);
  });
});
