/**
 * Tests for alliance-related types and DriftHost alliance accessor methods.
 *
 * Alliance formation in the live game requires active network peers and
 * encrypted DMs via MagicNode.  This suite avoids all of that by:
 *
 *   1. Validating the Alliance and AllianceTerms type shapes through plain
 *      object construction — no runtime coercion needed because TypeScript
 *      enforces structural typing at compile time and we verify field values
 *      at runtime.
 *
 *   2. Exercising DriftHost's getAlliances() and getPlayerAlliances() accessors
 *      against an instance constructed but never started — the private
 *      `alliances` Map is initialised at field-declaration time, so these
 *      methods are fully usable without network I/O.
 *
 * Integration-style scenarios that require a running host (ledger writes,
 * DM-based alliance acceptance) are covered in integration.test.ts.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import type {
  Alliance,
  AllianceTerms,
  AllianceProposePayload,
  AllianceAcceptPayload,
  AllianceLeavePayload,
} from '../src/shared/types.js';
import { DriftHost } from '../src/host/drift-host.js';

// ---------------------------------------------------------------------------
// Shared test data
// ---------------------------------------------------------------------------

/** A stable hex public key to use as alliance member A. */
const PUBKEY_A = 'aa'.repeat(32); // 64-char hex

/** A stable hex public key to use as alliance member B. */
const PUBKEY_B = 'bb'.repeat(32);

/** A stable hex public key to use as alliance member C (for multi-member tests). */
const PUBKEY_C = 'cc'.repeat(32);

/** Minimal AllianceTerms with all features enabled. */
const FULL_TERMS: AllianceTerms = {
  resourceSharing: true,
  coBuildEnabled: true,
  mutualDefense: true,
  duration: 100,
};

/** AllianceTerms representing an indefinite alliance (duration === 0). */
const INDEFINITE_TERMS: AllianceTerms = {
  resourceSharing: false,
  coBuildEnabled: false,
  mutualDefense: false,
  duration: 0,
};

/** Factory for creating a minimal valid Alliance object. */
function makeAlliance(overrides: Partial<Alliance> = {}): Alliance {
  return {
    id: 'test-alliance-id',
    name: 'Test Alliance',
    members: [PUBKEY_A, PUBKEY_B],
    terms: { ...FULL_TERMS },
    formedAtTick: 1,
    expiresAtTick: 101,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Alliance type structure
// ---------------------------------------------------------------------------

describe('Alliance type structure', () => {
  describe('Alliance object', () => {
    it('has an id field of type string', () => {
      const alliance = makeAlliance();
      expect(typeof alliance.id).toBe('string');
    });

    it('has a name field of type string', () => {
      const alliance = makeAlliance({ name: 'Iron Pact' });
      expect(alliance.name).toBe('Iron Pact');
    });

    it('members is an array of hex public key strings', () => {
      const alliance = makeAlliance();
      expect(Array.isArray(alliance.members)).toBe(true);
      expect(alliance.members).toHaveLength(2);
      expect(alliance.members[0]).toBe(PUBKEY_A);
      expect(alliance.members[1]).toBe(PUBKEY_B);
    });

    it('formedAtTick is a non-negative integer', () => {
      const alliance = makeAlliance({ formedAtTick: 42 });
      expect(typeof alliance.formedAtTick).toBe('number');
      expect(Number.isInteger(alliance.formedAtTick)).toBe(true);
      expect(alliance.formedAtTick).toBeGreaterThanOrEqual(0);
    });

    it('expiresAtTick is a non-negative integer', () => {
      const alliance = makeAlliance({ expiresAtTick: 142 });
      expect(typeof alliance.expiresAtTick).toBe('number');
      expect(Number.isInteger(alliance.expiresAtTick)).toBe(true);
      expect(alliance.expiresAtTick).toBeGreaterThanOrEqual(0);
    });

    it('terms is an object with all required fields', () => {
      const alliance = makeAlliance();
      expect(typeof alliance.terms).toBe('object');
      expect(alliance.terms).not.toBeNull();
      expect('resourceSharing' in alliance.terms).toBe(true);
      expect('coBuildEnabled' in alliance.terms).toBe(true);
      expect('mutualDefense' in alliance.terms).toBe(true);
      expect('duration' in alliance.terms).toBe(true);
    });

    it('stores the exact terms object values provided', () => {
      const alliance = makeAlliance({ terms: FULL_TERMS });
      expect(alliance.terms.resourceSharing).toBe(true);
      expect(alliance.terms.coBuildEnabled).toBe(true);
      expect(alliance.terms.mutualDefense).toBe(true);
      expect(alliance.terms.duration).toBe(100);
    });

    it('can hold three or more members', () => {
      const alliance = makeAlliance({
        members: [PUBKEY_A, PUBKEY_B, PUBKEY_C],
      });
      expect(alliance.members).toHaveLength(3);
      expect(alliance.members).toContain(PUBKEY_C);
    });

    it('id is distinct from name', () => {
      const alliance = makeAlliance({ id: 'abc-123', name: 'Iron Pact' });
      expect(alliance.id).toBe('abc-123');
      expect(alliance.name).toBe('Iron Pact');
      expect(alliance.id).not.toBe(alliance.name);
    });
  });

  // -------------------------------------------------------------------------
  // AllianceTerms
  // -------------------------------------------------------------------------

  describe('AllianceTerms with all options enabled', () => {
    it('resourceSharing is true', () => {
      expect(FULL_TERMS.resourceSharing).toBe(true);
    });

    it('coBuildEnabled is true', () => {
      expect(FULL_TERMS.coBuildEnabled).toBe(true);
    });

    it('mutualDefense is true', () => {
      expect(FULL_TERMS.mutualDefense).toBe(true);
    });

    it('duration is a positive integer when set to 100', () => {
      expect(FULL_TERMS.duration).toBe(100);
      expect(FULL_TERMS.duration).toBeGreaterThan(0);
    });
  });

  describe('AllianceTerms with all options disabled (indefinite)', () => {
    it('resourceSharing is false', () => {
      expect(INDEFINITE_TERMS.resourceSharing).toBe(false);
    });

    it('coBuildEnabled is false', () => {
      expect(INDEFINITE_TERMS.coBuildEnabled).toBe(false);
    });

    it('mutualDefense is false', () => {
      expect(INDEFINITE_TERMS.mutualDefense).toBe(false);
    });

    it('duration === 0 means indefinite', () => {
      expect(INDEFINITE_TERMS.duration).toBe(0);
    });
  });

  describe('AllianceTerms duration semantics', () => {
    it('duration 0 represents an indefinite alliance', () => {
      const terms: AllianceTerms = { ...FULL_TERMS, duration: 0 };
      // By convention in PLAN.md, 0 means no expiry.
      expect(terms.duration).toBe(0);
    });

    it('expiresAtTick === 0 on an Alliance represents no expiry', () => {
      const alliance = makeAlliance({
        terms: { ...FULL_TERMS, duration: 0 },
        expiresAtTick: 0,
      });
      expect(alliance.expiresAtTick).toBe(0);
    });

    it('expiresAtTick equals formedAtTick + duration for timed alliances', () => {
      const formed = 10;
      const duration = 50;
      const alliance = makeAlliance({
        formedAtTick: formed,
        expiresAtTick: formed + duration,
        terms: { ...FULL_TERMS, duration },
      });
      expect(alliance.expiresAtTick).toBe(alliance.formedAtTick + alliance.terms.duration);
    });
  });
});

// ---------------------------------------------------------------------------
// Alliance payload types
// ---------------------------------------------------------------------------

describe('Alliance protocol payload types', () => {
  describe('AllianceProposePayload', () => {
    it('contains the expected discriminant type field', () => {
      const payload: AllianceProposePayload = {
        type: 'alliance:propose',
        allianceName: 'Test',
        terms: { ...FULL_TERMS },
        proposerPubkeyHex: PUBKEY_A,
        timestamp: 1_700_000_000_000,
        signature: 'sig-placeholder',
      };
      expect(payload.type).toBe('alliance:propose');
    });

    it('carries the alliance name as a string', () => {
      const payload: AllianceProposePayload = {
        type: 'alliance:propose',
        allianceName: 'Crystal Syndicate',
        terms: { ...FULL_TERMS },
        proposerPubkeyHex: PUBKEY_A,
        timestamp: 1_700_000_000_000,
        signature: 'sig-placeholder',
      };
      expect(payload.allianceName).toBe('Crystal Syndicate');
    });

    it('carries the proposer public key', () => {
      const payload: AllianceProposePayload = {
        type: 'alliance:propose',
        allianceName: 'Test',
        terms: { ...FULL_TERMS },
        proposerPubkeyHex: PUBKEY_A,
        timestamp: 1_700_000_000_000,
        signature: 'sig-placeholder',
      };
      expect(payload.proposerPubkeyHex).toBe(PUBKEY_A);
    });
  });

  describe('AllianceAcceptPayload', () => {
    it('contains the expected discriminant type field', () => {
      const payload: AllianceAcceptPayload = {
        type: 'alliance:accept',
        allianceName: 'Test',
        proposerPubkeyHex: PUBKEY_A,
        accepterPubkeyHex: PUBKEY_B,
        terms: { ...FULL_TERMS },
        timestamp: 1_700_000_000_000,
        signature: 'sig-placeholder',
      };
      expect(payload.type).toBe('alliance:accept');
    });

    it('records both proposer and accepter public keys', () => {
      const payload: AllianceAcceptPayload = {
        type: 'alliance:accept',
        allianceName: 'Test',
        proposerPubkeyHex: PUBKEY_A,
        accepterPubkeyHex: PUBKEY_B,
        terms: { ...FULL_TERMS },
        timestamp: 1_700_000_000_000,
        signature: 'sig-placeholder',
      };
      expect(payload.proposerPubkeyHex).toBe(PUBKEY_A);
      expect(payload.accepterPubkeyHex).toBe(PUBKEY_B);
      expect(payload.proposerPubkeyHex).not.toBe(payload.accepterPubkeyHex);
    });
  });

  describe('AllianceLeavePayload', () => {
    it('contains the expected discriminant type field', () => {
      const payload: AllianceLeavePayload = {
        type: 'alliance:leave',
        allianceName: 'Test',
        leaverPubkeyHex: PUBKEY_A,
        timestamp: 1_700_000_000_000,
        signature: 'sig-placeholder',
      };
      expect(payload.type).toBe('alliance:leave');
    });

    it('carries the leaver public key', () => {
      const payload: AllianceLeavePayload = {
        type: 'alliance:leave',
        allianceName: 'Test',
        leaverPubkeyHex: PUBKEY_B,
        timestamp: 1_700_000_000_000,
        signature: 'sig-placeholder',
      };
      expect(payload.leaverPubkeyHex).toBe(PUBKEY_B);
    });
  });
});

// ---------------------------------------------------------------------------
// DriftHost alliance accessors (pre-start state)
// ---------------------------------------------------------------------------

describe('DriftHost alliance accessors (pre-start)', () => {
  let host: DriftHost;

  beforeEach(() => {
    // A unique dataDir prevents any cross-test pollution from MagicNode's
    // internal LevelDB path computation (no I/O occurs until start()).
    host = new DriftHost({ seed: 'a0'.repeat(32), dataDir: '/tmp/drift-alliance-test' });
  });

  describe('getAlliances()', () => {
    it('returns a Map instance before start', () => {
      expect(host.getAlliances()).toBeInstanceOf(Map);
    });

    it('returns an empty Map initially', () => {
      expect(host.getAlliances().size).toBe(0);
    });

    it('returns the same Map instance on repeated calls', () => {
      // Accessor must not allocate a fresh Map on each call.
      expect(host.getAlliances()).toBe(host.getAlliances());
    });

    it('returned Map is mutable (callers can read without throwing)', () => {
      const alliances = host.getAlliances();
      // forEach over an empty Map should complete without error.
      expect(() => alliances.forEach(() => {})).not.toThrow();
    });
  });

  describe('getPlayerAlliances()', () => {
    it('returns an empty array for an unknown pubkey', () => {
      const result = host.getPlayerAlliances(PUBKEY_A);
      expect(Array.isArray(result)).toBe(true);
      expect(result).toHaveLength(0);
    });

    it('returns an empty array for a different unknown pubkey', () => {
      expect(host.getPlayerAlliances(PUBKEY_B)).toHaveLength(0);
    });

    it('returns an empty array for an all-zeros pubkey', () => {
      expect(host.getPlayerAlliances('0'.repeat(64))).toHaveLength(0);
    });

    it('returns an empty array for an empty-string pubkey', () => {
      // Edge case: malformed or missing key should not throw.
      expect(host.getPlayerAlliances('')).toHaveLength(0);
    });

    it('returns a new array on each call for the same unknown pubkey', () => {
      // getPlayerAlliances spreads the Map values into a new array each time.
      const first = host.getPlayerAlliances(PUBKEY_A);
      const second = host.getPlayerAlliances(PUBKEY_A);
      // Both empty, but distinct array instances.
      expect(first).not.toBe(second);
    });
  });
});

// ---------------------------------------------------------------------------
// DriftHost alliance state manipulation (integration-style, no network)
// ---------------------------------------------------------------------------

describe('DriftHost alliance state via direct Map access', () => {
  /**
   * DriftHost exposes getAlliances() which returns the live internal Map.
   * By writing directly to it we can simulate what the host's own
   * handleDirectMessage code would do on receiving an alliance:accept DM,
   * then verify that getPlayerAlliances() filters correctly — the same
   * code path that live gameplay uses for scoring and coalition checks.
   */

  let host: DriftHost;

  beforeEach(() => {
    host = new DriftHost({ seed: 'b1'.repeat(32), dataDir: '/tmp/drift-alliance-sim' });
  });

  it('getPlayerAlliances returns an alliance after it is inserted into the Map', () => {
    const alliance = makeAlliance({ id: 'a1', members: [PUBKEY_A, PUBKEY_B] });
    host.getAlliances().set(alliance.id, alliance);

    const result = host.getPlayerAlliances(PUBKEY_A);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('a1');
  });

  it('getPlayerAlliances filters to only alliances the queried player belongs to', () => {
    const allianceAB = makeAlliance({ id: 'ab', members: [PUBKEY_A, PUBKEY_B] });
    const allianceBC = makeAlliance({ id: 'bc', members: [PUBKEY_B, PUBKEY_C] });
    host.getAlliances().set(allianceAB.id, allianceAB);
    host.getAlliances().set(allianceBC.id, allianceBC);

    // PUBKEY_A belongs only to 'ab'.
    expect(host.getPlayerAlliances(PUBKEY_A)).toHaveLength(1);
    expect(host.getPlayerAlliances(PUBKEY_A)[0].id).toBe('ab');

    // PUBKEY_C belongs only to 'bc'.
    expect(host.getPlayerAlliances(PUBKEY_C)).toHaveLength(1);
    expect(host.getPlayerAlliances(PUBKEY_C)[0].id).toBe('bc');
  });

  it('getPlayerAlliances returns multiple alliances when a player belongs to more than one', () => {
    const allianceAB = makeAlliance({ id: 'ab', members: [PUBKEY_A, PUBKEY_B] });
    const allianceAC = makeAlliance({ id: 'ac', members: [PUBKEY_A, PUBKEY_C] });
    host.getAlliances().set(allianceAB.id, allianceAB);
    host.getAlliances().set(allianceAC.id, allianceAC);

    const result = host.getPlayerAlliances(PUBKEY_A);
    expect(result).toHaveLength(2);
    const ids = result.map(a => a.id).sort();
    expect(ids).toEqual(['ab', 'ac']);
  });

  it('getAlliances size reflects inserted entries', () => {
    expect(host.getAlliances().size).toBe(0);
    host.getAlliances().set('x', makeAlliance({ id: 'x' }));
    expect(host.getAlliances().size).toBe(1);
    host.getAlliances().set('y', makeAlliance({ id: 'y' }));
    expect(host.getAlliances().size).toBe(2);
  });

  it('removing an alliance from the Map is reflected in getPlayerAlliances', () => {
    const alliance = makeAlliance({ id: 'removable', members: [PUBKEY_A, PUBKEY_B] });
    host.getAlliances().set(alliance.id, alliance);
    expect(host.getPlayerAlliances(PUBKEY_A)).toHaveLength(1);

    host.getAlliances().delete(alliance.id);
    expect(host.getPlayerAlliances(PUBKEY_A)).toHaveLength(0);
  });

  it('alliance terms are preserved exactly when stored and retrieved', () => {
    const terms: AllianceTerms = {
      resourceSharing: true,
      coBuildEnabled: false,
      mutualDefense: true,
      duration: 200,
    };
    const alliance = makeAlliance({ id: 'terms-check', terms });
    host.getAlliances().set(alliance.id, alliance);

    const retrieved = host.getPlayerAlliances(PUBKEY_A);
    expect(retrieved).toHaveLength(1);
    expect(retrieved[0].terms.resourceSharing).toBe(true);
    expect(retrieved[0].terms.coBuildEnabled).toBe(false);
    expect(retrieved[0].terms.mutualDefense).toBe(true);
    expect(retrieved[0].terms.duration).toBe(200);
  });

  it('a three-member alliance is returned for all three members', () => {
    const alliance = makeAlliance({
      id: 'triple',
      members: [PUBKEY_A, PUBKEY_B, PUBKEY_C],
    });
    host.getAlliances().set(alliance.id, alliance);

    expect(host.getPlayerAlliances(PUBKEY_A)).toHaveLength(1);
    expect(host.getPlayerAlliances(PUBKEY_B)).toHaveLength(1);
    expect(host.getPlayerAlliances(PUBKEY_C)).toHaveLength(1);
  });

  it('getPlayerAlliances does not return alliances for a player not in members', () => {
    const outsider = 'dd'.repeat(32);
    const alliance = makeAlliance({ id: 'exclusive', members: [PUBKEY_A, PUBKEY_B] });
    host.getAlliances().set(alliance.id, alliance);

    expect(host.getPlayerAlliances(outsider)).toHaveLength(0);
  });

  it('two separate DriftHost instances do not share their alliance Maps', () => {
    const hostX = new DriftHost({ dataDir: '/tmp/drift-isolation-x' });
    const hostY = new DriftHost({ dataDir: '/tmp/drift-isolation-y' });

    const alliance = makeAlliance({ id: 'shared-test', members: [PUBKEY_A, PUBKEY_B] });
    hostX.getAlliances().set(alliance.id, alliance);

    // hostY must remain untouched.
    expect(hostY.getAlliances().size).toBe(0);
    expect(hostY.getPlayerAlliances(PUBKEY_A)).toHaveLength(0);
  });
});
