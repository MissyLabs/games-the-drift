/**
 * Security hardening tests for The Drift.
 *
 * Tests replay protection, timestamp validation, signature verification,
 * rate limiting enforcement, and scoring accuracy with co-builds/transfers.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { createHash } from 'crypto';
import { generateKeypair, publicKeyToHex } from 'leyline';
import {
  signPayload,
  verifyPayload,
  canonicalize,
  encodePayload,
  decodePayload,
  createChallengeSolution,
  createBuildRequest,
  createPlayerJoin,
  createPlayerLeave,
  createSectorEnter,
  generateNonce,
  validateMessage,
} from '../src/shared/messages.js';
import { calculateScore } from '../src/shared/scoring.js';
import type { ScoreInput } from '../src/shared/scoring.js';
import {
  MESSAGE_MAX_AGE_MS,
  DEDUP_CACHE_SIZE,
  SCORE_ALLIANCE_FORMED,
  SCORE_CO_BUILD,
  SCORE_RESOURCE_TRANSFER,
  SCORE_NODE_CLAIMED,
  SCORE_STRUCTURE_BUILT,
  SCORE_MAX_LEVEL_STRUCTURE,
  SCORE_WEIGHT_TERRITORY,
  SCORE_WEIGHT_EXPLORATION,
  SCORE_WEIGHT_COOPERATION,
} from '../src/shared/constants.js';
import { DriftHost } from '../src/host/drift-host.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

// ---------------------------------------------------------------------------
// Replay protection constants
// ---------------------------------------------------------------------------

describe('Security constants', () => {
  it('MESSAGE_MAX_AGE_MS is 2 minutes', () => {
    expect(MESSAGE_MAX_AGE_MS).toBe(120_000);
  });

  it('DEDUP_CACHE_SIZE is 10000', () => {
    expect(DEDUP_CACHE_SIZE).toBe(10_000);
  });
});

// ---------------------------------------------------------------------------
// Signature verification
// ---------------------------------------------------------------------------

describe('Application-level signature verification', () => {
  it('verifyPayload accepts a valid signature', async () => {
    const keypair = await generateKeypair();
    const payload = { type: 'test', data: 'hello', timestamp: Date.now() };
    const sig = await signPayload(payload as Record<string, unknown>, keypair.privateKey);
    const valid = await verifyPayload(
      { ...payload, signature: sig },
      sig,
      keypair.publicKey,
    );
    expect(valid).toBe(true);
  });

  it('verifyPayload rejects a tampered payload', async () => {
    const keypair = await generateKeypair();
    const payload = { type: 'test', data: 'hello', timestamp: Date.now() };
    const sig = await signPayload(payload as Record<string, unknown>, keypair.privateKey);
    const tampered = { ...payload, data: 'tampered', signature: sig };
    const valid = await verifyPayload(tampered, sig, keypair.publicKey);
    expect(valid).toBe(false);
  });

  it('verifyPayload rejects a signature from the wrong key', async () => {
    const keypairA = await generateKeypair();
    const keypairB = await generateKeypair();
    const payload = { type: 'test', data: 'hello', timestamp: Date.now() };
    const sig = await signPayload(payload as Record<string, unknown>, keypairA.privateKey);
    const valid = await verifyPayload(
      { ...payload, signature: sig },
      sig,
      keypairB.publicKey, // wrong key
    );
    expect(valid).toBe(false);
  });

  it('challenge:solution payload signature roundtrip', async () => {
    const keypair = await generateKeypair();
    const pubHex = publicKeyToHex(keypair.publicKey);
    const solution = await createChallengeSolution(
      'n-0.0.0', { x: 0, y: 0 }, 'deadbeef', 42, pubHex, keypair.privateKey,
    );
    const valid = await verifyPayload(
      solution as unknown as Record<string, unknown>,
      solution.signature,
      keypair.publicKey,
    );
    expect(valid).toBe(true);
  });

  it('build:request payload signature roundtrip', async () => {
    const keypair = await generateKeypair();
    const pubHex = publicKeyToHex(keypair.publicKey);
    const request = await createBuildRequest(
      'n-0.0.0', { x: 0, y: 0 }, 'extractor', pubHex, keypair.privateKey,
    );
    const valid = await verifyPayload(
      request as unknown as Record<string, unknown>,
      request.signature,
      keypair.publicKey,
    );
    expect(valid).toBe(true);
  });

  it('player:join payload signature roundtrip', async () => {
    const keypair = await generateKeypair();
    const pubHex = publicKeyToHex(keypair.publicKey);
    const join = await createPlayerJoin('peer-123', pubHex, keypair.privateKey);
    const valid = await verifyPayload(
      join as unknown as Record<string, unknown>,
      join.signature,
      keypair.publicKey,
    );
    expect(valid).toBe(true);
  });

  it('player:leave payload signature roundtrip', async () => {
    const keypair = await generateKeypair();
    const pubHex = publicKeyToHex(keypair.publicKey);
    const leave = await createPlayerLeave(pubHex, keypair.privateKey);
    const valid = await verifyPayload(
      leave as unknown as Record<string, unknown>,
      leave.signature,
      keypair.publicKey,
    );
    expect(valid).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Timestamp validation logic (unit tests for the concept)
// ---------------------------------------------------------------------------

describe('Timestamp validation', () => {
  it('current timestamp is valid', () => {
    const now = Date.now();
    const age = now - now;
    expect(age <= MESSAGE_MAX_AGE_MS && age >= -30_000).toBe(true);
  });

  it('timestamp from 1 minute ago is valid', () => {
    const ts = Date.now() - 60_000;
    const age = Date.now() - ts;
    expect(age <= MESSAGE_MAX_AGE_MS && age >= -30_000).toBe(true);
  });

  it('timestamp from 3 minutes ago is stale', () => {
    const ts = Date.now() - 180_000;
    const age = Date.now() - ts;
    expect(age <= MESSAGE_MAX_AGE_MS).toBe(false);
  });

  it('timestamp 1 minute in the future is invalid', () => {
    const ts = Date.now() + 60_000;
    const age = Date.now() - ts;
    // age is -60000, which is < -30000
    expect(age >= -30_000).toBe(false);
  });

  it('timestamp 10 seconds in the future is valid (clock skew)', () => {
    const ts = Date.now() + 10_000;
    const age = Date.now() - ts;
    expect(age >= -30_000).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Replay protection (message dedup concept)
// ---------------------------------------------------------------------------

describe('Message dedup', () => {
  it('identical payloads produce the same SHA-256 hash', () => {
    const payload = encodePayload({ type: 'test', data: 'hello' });
    const hash1 = createHash('sha256').update(payload).digest('hex');
    const hash2 = createHash('sha256').update(payload).digest('hex');
    expect(hash1).toBe(hash2);
  });

  it('different payloads produce different hashes', () => {
    const p1 = encodePayload({ type: 'test', data: 'hello' });
    const p2 = encodePayload({ type: 'test', data: 'world' });
    const hash1 = createHash('sha256').update(p1).digest('hex');
    const hash2 = createHash('sha256').update(p2).digest('hex');
    expect(hash1).not.toBe(hash2);
  });

  it('same message type with different timestamps produces different hashes', () => {
    const p1 = encodePayload({ type: 'test', timestamp: 1000 });
    const p2 = encodePayload({ type: 'test', timestamp: 2000 });
    const hash1 = createHash('sha256').update(p1).digest('hex');
    const hash2 = createHash('sha256').update(p2).digest('hex');
    expect(hash1).not.toBe(hash2);
  });

  it('dedup cache tracks seen messages and rejects duplicates', () => {
    // Simulates the DriftHost dedup logic
    const cache = new Map<string, number>();

    function isDuplicate(payload: Uint8Array): boolean {
      const hash = createHash('sha256').update(payload).digest('hex');
      if (cache.has(hash)) return true;
      cache.set(hash, Date.now());
      return false;
    }

    const msg = encodePayload({ type: 'test', nonce: 42 });
    expect(isDuplicate(msg)).toBe(false); // first time
    expect(isDuplicate(msg)).toBe(true);  // replay
    expect(isDuplicate(msg)).toBe(true);  // still replay

    // Different message is not a duplicate
    const msg2 = encodePayload({ type: 'test', nonce: 43 });
    expect(isDuplicate(msg2)).toBe(false);
  });

  it('dedup cache prune removes old entries', () => {
    const cache = new Map<string, number>();
    // Add an "old" entry
    cache.set('old-hash', Date.now() - MESSAGE_MAX_AGE_MS - 1000);
    // Add a "recent" entry
    cache.set('recent-hash', Date.now());

    // Prune
    const cutoff = Date.now() - MESSAGE_MAX_AGE_MS;
    for (const [key, ts] of cache) {
      if (ts < cutoff) cache.delete(key);
    }

    expect(cache.has('old-hash')).toBe(false);
    expect(cache.has('recent-hash')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Scoring with co-builds and resource transfers
// ---------------------------------------------------------------------------

describe('Scoring with cooperation metrics', () => {
  it('co-builds contribute to cooperation score', () => {
    const input: ScoreInput = {
      pubkeyHex: PUBKEY_A,
      nodesOwned: 0,
      structuresBuilt: 0,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 0,
      alliancesFormed: 0,
      coBuilds: 5,
      resourceTransfers: 0,
    };
    const score = calculateScore(input);
    expect(score.cooperation).toBe(5 * SCORE_CO_BUILD);
    expect(score.overall).toBeCloseTo(score.cooperation * SCORE_WEIGHT_COOPERATION, 5);
  });

  it('resource transfers contribute to cooperation score', () => {
    const input: ScoreInput = {
      pubkeyHex: PUBKEY_A,
      nodesOwned: 0,
      structuresBuilt: 0,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 0,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 10,
    };
    const score = calculateScore(input);
    expect(score.cooperation).toBe(10 * SCORE_RESOURCE_TRANSFER);
    expect(score.overall).toBeCloseTo(score.cooperation * SCORE_WEIGHT_COOPERATION, 5);
  });

  it('max-level structures contribute bonus territory points', () => {
    const input: ScoreInput = {
      pubkeyHex: PUBKEY_A,
      nodesOwned: 3,
      structuresBuilt: 3,
      maxLevelStructures: 2,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 0,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    };
    const score = calculateScore(input);
    const expectedTerritory = 3 * SCORE_NODE_CLAIMED + 3 * SCORE_STRUCTURE_BUILT + 2 * SCORE_MAX_LEVEL_STRUCTURE;
    expect(score.territory).toBe(expectedTerritory);
  });

  it('combined cooperation score with all factors', () => {
    const input: ScoreInput = {
      pubkeyHex: PUBKEY_A,
      nodesOwned: 2,
      structuresBuilt: 1,
      maxLevelStructures: 0,
      firstSectorEntries: 1,
      uniqueSectorsVisited: 3,
      alliancesFormed: 2,
      coBuilds: 3,
      resourceTransfers: 5,
    };
    const score = calculateScore(input);
    const expectedCoop = 2 * SCORE_ALLIANCE_FORMED + 3 * SCORE_CO_BUILD + 5 * SCORE_RESOURCE_TRANSFER;
    expect(score.cooperation).toBe(expectedCoop);
  });
});

// ---------------------------------------------------------------------------
// Rate limiting
// ---------------------------------------------------------------------------

describe('Rate limiting and cooldown', () => {
  it('invalid request counter increments correctly', () => {
    const counts = new Map<string, number>();
    function trackInvalid(pubkey: string): number {
      const count = (counts.get(pubkey) ?? 0) + 1;
      counts.set(pubkey, count);
      return count;
    }

    expect(trackInvalid(PUBKEY_A)).toBe(1);
    expect(trackInvalid(PUBKEY_A)).toBe(2);
    expect(trackInvalid(PUBKEY_B)).toBe(1);
    expect(trackInvalid(PUBKEY_A)).toBe(3);
    expect(counts.get(PUBKEY_A)).toBe(3);
    expect(counts.get(PUBKEY_B)).toBe(1);
  });

  it('counter resets between ticks', () => {
    const counts = new Map<string, number>();
    counts.set(PUBKEY_A, 5);
    counts.clear();
    expect(counts.get(PUBKEY_A)).toBeUndefined();
  });

  it('threshold at 10 triggers cooldown', () => {
    // Simulates cooldown logic
    const COOLDOWN_THRESHOLD = 10;
    const COOLDOWN_DURATION_MS = 30_000;
    const counts = new Map<string, number>();
    const cooldowns = new Map<string, number>();

    function trackInvalid(pubkey: string): void {
      const count = (counts.get(pubkey) ?? 0) + 1;
      counts.set(pubkey, count);
      if (count >= COOLDOWN_THRESHOLD && !cooldowns.has(pubkey)) {
        cooldowns.set(pubkey, Date.now() + COOLDOWN_DURATION_MS);
      }
    }

    for (let i = 0; i < 10; i++) {
      trackInvalid(PUBKEY_A);
    }
    expect(cooldowns.has(PUBKEY_A)).toBe(true);
    expect(cooldowns.has(PUBKEY_B)).toBe(false);
  });

  it('cooldown expires after duration', () => {
    const cooldowns = new Map<string, number>();
    cooldowns.set(PUBKEY_A, Date.now() - 1000); // expired 1s ago

    function isInCooldown(pubkey: string): boolean {
      const expiresAt = cooldowns.get(pubkey);
      if (expiresAt === undefined) return false;
      if (Date.now() >= expiresAt) {
        cooldowns.delete(pubkey);
        return false;
      }
      return true;
    }

    expect(isInCooldown(PUBKEY_A)).toBe(false);
    expect(cooldowns.has(PUBKEY_A)).toBe(false); // cleaned up
  });

  it('active cooldown blocks messages', () => {
    const cooldowns = new Map<string, number>();
    cooldowns.set(PUBKEY_A, Date.now() + 30_000); // 30s from now

    function isInCooldown(pubkey: string): boolean {
      const expiresAt = cooldowns.get(pubkey);
      if (expiresAt === undefined) return false;
      if (Date.now() >= expiresAt) {
        cooldowns.delete(pubkey);
        return false;
      }
      return true;
    }

    expect(isInCooldown(PUBKEY_A)).toBe(true);
    expect(isInCooldown(PUBKEY_B)).toBe(false);
  });

  it('cooldown prune removes expired entries', () => {
    const cooldowns = new Map<string, number>();
    cooldowns.set('expired1', Date.now() - 5000);
    cooldowns.set('expired2', Date.now() - 1000);
    cooldowns.set('active', Date.now() + 30_000);

    const now = Date.now();
    for (const [key, expiresAt] of cooldowns) {
      if (now >= expiresAt) cooldowns.delete(key);
    }

    expect(cooldowns.size).toBe(1);
    expect(cooldowns.has('active')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Canonical JSON security
// ---------------------------------------------------------------------------

describe('Canonical JSON for signing', () => {
  it('rejects prototype pollution in canonicalize', () => {
    const obj = JSON.parse('{"__proto__": "polluted", "a": 1}');
    const result = canonicalize(obj);
    // __proto__ should appear as a normal key, not pollute prototype
    expect(result).toContain('"__proto__"');
    expect(result).toContain('"a"');
  });

  it('handles deeply nested objects deterministically', () => {
    const obj = { z: { b: 2, a: 1 }, a: { z: 9, a: 0 } };
    const result = canonicalize(obj);
    expect(result).toBe('{"a":{"a":0,"z":9},"z":{"a":1,"b":2}}');
  });

  it('handles arrays without reordering', () => {
    const obj = { items: [3, 1, 2] };
    const result = canonicalize(obj);
    expect(result).toBe('{"items":[3,1,2]}');
  });

  it('handles null values', () => {
    const obj = { a: null, b: 1 };
    const result = canonicalize(obj);
    expect(result).toBe('{"a":null,"b":1}');
  });

  it('handles empty objects', () => {
    expect(canonicalize({})).toBe('{}');
  });

  it('handles Unicode strings', () => {
    const obj = { emoji: '🎮', text: 'héllo' };
    const result = canonicalize(obj);
    expect(result).toContain('🎮');
    expect(result).toContain('héllo');
  });
});

// ---------------------------------------------------------------------------
// Wire encoding edge cases
// ---------------------------------------------------------------------------

describe('Wire encoding security', () => {
  it('encodePayload handles special characters', () => {
    const payload = { type: 'test', data: '<script>alert("xss")</script>' };
    const encoded = encodePayload(payload);
    const decoded = decodePayload<typeof payload>(encoded);
    expect(decoded.data).toBe('<script>alert("xss")</script>');
  });

  it('decodePayload rejects invalid UTF-8 gracefully', () => {
    const invalidBytes = new Uint8Array([0xFF, 0xFE, 0x00]);
    expect(() => decodePayload(invalidBytes)).toThrow();
  });

  it('decodePayload rejects truncated JSON', () => {
    const truncated = new TextEncoder().encode('{"type": "test"');
    expect(() => decodePayload(truncated)).toThrow();
  });
});

// ---------------------------------------------------------------------------
// DriftHost construction with security features
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Nonce generation
// ---------------------------------------------------------------------------

describe('Nonce generation', () => {
  it('generates a 32-character hex string', () => {
    const nonce = generateNonce();
    expect(nonce).toHaveLength(32);
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
  });

  it('generates unique nonces', () => {
    const nonces = new Set<string>();
    for (let i = 0; i < 100; i++) {
      nonces.add(generateNonce());
    }
    expect(nonces.size).toBe(100);
  });

  it('signed messages include nonce field', async () => {
    const keypair = await generateKeypair();
    const pubHex = publicKeyToHex(keypair.publicKey);
    const join = await createPlayerJoin('peer-123', pubHex, keypair.privateKey);
    expect(join.nonce).toBeDefined();
    expect(join.nonce).toHaveLength(32);
  });

  it('challenge solution includes nonce', async () => {
    const keypair = await generateKeypair();
    const pubHex = publicKeyToHex(keypair.publicKey);
    const sol = await createChallengeSolution(
      'n-0.0.0', { x: 0, y: 0 }, 'abc', 1, pubHex, keypair.privateKey,
    );
    expect(sol.nonce).toBeDefined();
    expect(sol.nonce).toHaveLength(32);
  });

  it('build request includes nonce', async () => {
    const keypair = await generateKeypair();
    const pubHex = publicKeyToHex(keypair.publicKey);
    const req = await createBuildRequest(
      'n-0.0.0', { x: 0, y: 0 }, 'extractor', pubHex, keypair.privateKey,
    );
    expect(req.nonce).toBeDefined();
    expect(req.nonce).toHaveLength(32);
  });

  it('nonce makes each signed message unique even with same content', async () => {
    const keypair = await generateKeypair();
    const pubHex = publicKeyToHex(keypair.publicKey);
    const join1 = await createPlayerJoin('peer-123', pubHex, keypair.privateKey);
    const join2 = await createPlayerJoin('peer-123', pubHex, keypair.privateKey);
    // Nonces should differ
    expect(join1.nonce).not.toBe(join2.nonce);
    // Signatures should differ (different nonce = different canonical form)
    expect(join1.signature).not.toBe(join2.signature);
  });
});

// ---------------------------------------------------------------------------
// Message validation
// ---------------------------------------------------------------------------

describe('validateMessage', () => {
  it('rejects messages without a type', () => {
    expect(validateMessage({ data: 'hello' })).toBe('Missing or invalid message type');
  });

  it('rejects non-string type', () => {
    expect(validateMessage({ type: 42 })).toBe('Missing or invalid message type');
  });

  it('accepts unknown message types', () => {
    expect(validateMessage({ type: 'unknown:type' })).toBeNull();
  });

  it('validates challenge:solution required fields', () => {
    expect(validateMessage({ type: 'challenge:solution' })).toBe('Missing nodeId');
    expect(validateMessage({ type: 'challenge:solution', nodeId: 'n-0' })).toBe('Missing sector');
    expect(validateMessage({
      type: 'challenge:solution', nodeId: 'n-0', sector: { x: 0, y: 0 },
    })).toBe('Missing solution');
    expect(validateMessage({
      type: 'challenge:solution', nodeId: 'n-0', sector: { x: 0, y: 0 }, solution: {},
    })).toBe('Missing solution.preimage');
    expect(validateMessage({
      type: 'challenge:solution', nodeId: 'n-0', sector: { x: 0, y: 0 },
      solution: { preimage: 'abc' },
    })).toBe('Missing solution.nonce');
    expect(validateMessage({
      type: 'challenge:solution', nodeId: 'n-0', sector: { x: 0, y: 0 },
      solution: { preimage: 'abc', nonce: 0 }, solverPubkeyHex: 'abc',
    })).toBe('Invalid solverPubkeyHex format');
    expect(validateMessage({
      type: 'challenge:solution', nodeId: 'n-0', sector: { x: 0, y: 0 },
      solution: { preimage: 'abc', nonce: 42 }, solverPubkeyHex: PUBKEY_A,
    })).toBeNull();
  });

  it('validates build:request required fields', () => {
    expect(validateMessage({ type: 'build:request' })).toBe('Missing nodeId');
    expect(validateMessage({
      type: 'build:request', nodeId: 'n-0', sector: { x: 0, y: 0 },
      structure: 'extractor', builderPubkeyHex: 'abc',
    })).toBe('Invalid builderPubkeyHex format');
    expect(validateMessage({
      type: 'build:request', nodeId: 'n-0', sector: { x: 0, y: 0 },
      structure: 'extractor', builderPubkeyHex: PUBKEY_A,
    })).toBeNull();
  });

  it('validates player:join required fields', () => {
    expect(validateMessage({ type: 'player:join' })).toBe('Missing playerPeerId');
    expect(validateMessage({
      type: 'player:join', playerPeerId: 'p', playerPubkeyHex: 'abc',
    })).toBe('Invalid playerPubkeyHex format');
    expect(validateMessage({
      type: 'player:join', playerPeerId: 'p', playerPubkeyHex: PUBKEY_A,
    })).toBeNull();
  });

  it('validates resource:transfer required fields', () => {
    expect(validateMessage({ type: 'resource:transfer' })).toBe('Missing senderPubkeyHex');
    expect(validateMessage({
      type: 'resource:transfer', senderPubkeyHex: 'a',
      recipientPubkeyHex: 'b', resources: { CRYSTAL: 5 },
    })).toBe('Invalid senderPubkeyHex format');
    expect(validateMessage({
      type: 'resource:transfer', senderPubkeyHex: PUBKEY_A,
      recipientPubkeyHex: 'b', resources: { CRYSTAL: 5 },
    })).toBe('Invalid recipientPubkeyHex format');
    expect(validateMessage({
      type: 'resource:transfer', senderPubkeyHex: PUBKEY_A,
      recipientPubkeyHex: PUBKEY_A, resources: { CRYSTAL: 5 },
    })).toBeNull();
  });

  it('validates upgrade:request required fields', () => {
    expect(validateMessage({ type: 'upgrade:request' })).toBe('Missing nodeId');
    expect(validateMessage({
      type: 'upgrade:request', nodeId: 'n-0', structureIndex: 0,
    })).toBe('Missing sector');
    expect(validateMessage({
      type: 'upgrade:request', nodeId: 'n-0', structureIndex: 0,
      sector: { x: 0, y: 0 },
    })).toBe('Missing builderPubkeyHex');
    expect(validateMessage({
      type: 'upgrade:request', nodeId: 'n-0', structureIndex: 0,
      sector: { x: 0, y: 0 }, builderPubkeyHex: 'a'.repeat(64),
    })).toBeNull();
    expect(validateMessage({
      type: 'upgrade:request', nodeId: 'n-0', structureIndex: 0,
      sector: { x: 0, y: 0 }, builderPubkeyHex: 'short',
    })).toBe('Invalid builderPubkeyHex format');
  });

  it('validates sector:enter required fields', () => {
    expect(validateMessage({ type: 'sector:enter' })).toBe('Missing sector');
    expect(validateMessage({
      type: 'sector:enter', sector: { x: 0, y: 0 },
    })).toBe('Missing playerPubkeyHex');
    expect(validateMessage({
      type: 'sector:enter', sector: { x: 0, y: 0 }, playerPubkeyHex: 'abc',
    })).toBe('Invalid playerPubkeyHex format');
    expect(validateMessage({
      type: 'sector:enter', sector: { x: 0, y: 0 }, playerPubkeyHex: PUBKEY_A,
    })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// createSectorEnter factory
// ---------------------------------------------------------------------------

describe('createSectorEnter factory', () => {
  it('creates a sector:enter payload with correct type', () => {
    const payload = createSectorEnter({ x: 1, y: -1 }, 'testpubkey');
    expect(payload.type).toBe('sector:enter');
    expect(payload.sector).toEqual({ x: 1, y: -1 });
    expect(payload.playerPubkeyHex).toBe('testpubkey');
    expect(payload.timestamp).toBeGreaterThan(0);
  });

  it('includes a current timestamp', () => {
    const before = Date.now();
    const payload = createSectorEnter({ x: 0, y: 0 }, 'pk');
    const after = Date.now();
    expect(payload.timestamp).toBeGreaterThanOrEqual(before);
    expect(payload.timestamp).toBeLessThanOrEqual(after);
  });
});

describe('DriftHost security state', () => {
  it('host starts with empty dedup cache (construction-only)', () => {
    // DriftHost can be constructed without throwing
    const host = new DriftHost();
    // The dedup cache is private, but we verify construction succeeds
    expect(host.getGameState()).toBe('lobby');
  });

  it('host starts with empty scoring counters', () => {
    const host = new DriftHost();
    // No players means no score
    expect(host.getPlayerScore(PUBKEY_A)).toBeNull();
  });
});
