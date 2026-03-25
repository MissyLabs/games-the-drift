/**
 * Tests for message helpers in src/shared/messages.ts.
 *
 * Covers canonical serialization, Ed25519 sign/verify round-trips, payload
 * wire encoding, and the factory functions for WorldInit and NodeClaimed.
 *
 * A real keypair is generated via the Leyline SDK for signing tests so that
 * the Ed25519 implementation under test is exercised end-to-end.
 */

import {
  canonicalize,
  signPayload,
  verifyPayload,
  encodePayload,
  decodePayload,
  createWorldInit,
  createNodeClaimed,
} from '../src/shared/messages.js';
import { generateKeypair } from 'leyline';
import type { GameConfig } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const GAME_CONFIG: GameConfig = {
  gridSize: 3,
  decayRate: 1,
  decayThreshold: 5,
  maxStructuresPerNode: 3,
  challengeDifficultyBase: 18,
  tickInterval: 60_000,
  resourceTypes: ['CRYSTAL'],
  structureTypes: ['extractor'],
};

// ---------------------------------------------------------------------------
// canonicalize
// ---------------------------------------------------------------------------

describe('canonicalize', () => {
  it('sorts object keys alphabetically', () => {
    const result = canonicalize({ z: 1, a: 2, m: 3 });
    expect(result).toBe('{"a":2,"m":3,"z":1}');
  });

  it('produces the same output for the same object regardless of insertion order', () => {
    const objA = { b: 'beta', a: 'alpha' };
    const objB = { a: 'alpha', b: 'beta' };
    expect(canonicalize(objA)).toBe(canonicalize(objB));
  });

  it('sorts keys in nested objects recursively', () => {
    const result = canonicalize({ outer: { z: 1, a: 2 }, flag: true });
    expect(result).toBe('{"flag":true,"outer":{"a":2,"z":1}}');
  });

  it('handles arrays without reordering elements', () => {
    const result = canonicalize([3, 1, 2]);
    expect(result).toBe('[3,1,2]');
  });

  it('handles null', () => {
    expect(canonicalize(null)).toBe('null');
  });

  it('handles primitive strings', () => {
    expect(canonicalize('hello')).toBe('"hello"');
  });

  it('handles numbers', () => {
    expect(canonicalize(42)).toBe('42');
  });

  it('handles an empty object', () => {
    expect(canonicalize({})).toBe('{}');
  });

  it('produces deterministic output for objects with identical content', () => {
    const first = canonicalize({ type: 'test', value: 99 });
    const second = canonicalize({ value: 99, type: 'test' });
    expect(first).toBe(second);
  });
});

// ---------------------------------------------------------------------------
// encodePayload / decodePayload
// ---------------------------------------------------------------------------

describe('encodePayload / decodePayload', () => {
  it('round-trips a simple object through encode then decode', () => {
    const original = { type: 'tick:update', tick: 7, timestamp: 1000 };
    const encoded = encodePayload(original);
    const decoded = decodePayload<typeof original>(encoded);
    expect(decoded).toEqual(original);
  });

  it('encodePayload returns a Uint8Array', () => {
    const encoded = encodePayload({ hello: 'world' });
    expect(encoded).toBeInstanceOf(Uint8Array);
  });

  it('round-trips nested objects and arrays', () => {
    const original = {
      nodes: [{ x: 0, y: 0 }, { x: 1, y: -1 }],
      meta: { count: 2, active: true },
    };
    const decoded = decodePayload<typeof original>(encodePayload(original));
    expect(decoded).toEqual(original);
  });
});

// ---------------------------------------------------------------------------
// signPayload / verifyPayload
// ---------------------------------------------------------------------------

describe('signPayload', () => {
  it('returns a non-empty hex string', async () => {
    const { privateKey } = await generateKeypair();
    const payload = { type: 'player:join', playerPubkeyHex: 'aabb', timestamp: 1000 };
    const sig = await signPayload(payload, privateKey);
    expect(typeof sig).toBe('string');
    expect(sig.length).toBeGreaterThan(0);
    expect(sig).toMatch(/^[0-9a-f]+$/);
  });

  it('produces a 128-character hex string (64-byte Ed25519 signature)', async () => {
    const { privateKey } = await generateKeypair();
    const sig = await signPayload({ value: 1 }, privateKey);
    expect(sig).toHaveLength(128);
  });
});

describe('verifyPayload', () => {
  it('returns true for a valid signature from the matching keypair', async () => {
    const { publicKey, privateKey } = await generateKeypair();
    const payload = { type: 'player:join', playerPubkeyHex: 'cafe', timestamp: 9999 };
    const sig = await signPayload(payload, privateKey);
    const valid = await verifyPayload(payload, sig, publicKey);
    expect(valid).toBe(true);
  });

  it('returns false when the payload is tampered after signing', async () => {
    const { publicKey, privateKey } = await generateKeypair();
    const payload = { type: 'player:join', playerPubkeyHex: 'cafe', timestamp: 9999 };
    const sig = await signPayload(payload, privateKey);
    const tampered = { ...payload, timestamp: 12345 };
    const valid = await verifyPayload(tampered, sig, publicKey);
    expect(valid).toBe(false);
  });

  it('returns false when verified against the wrong public key', async () => {
    const { privateKey } = await generateKeypair();
    const { publicKey: wrongPublicKey } = await generateKeypair();
    const payload = { type: 'player:join', playerPubkeyHex: 'cafe', timestamp: 9999 };
    const sig = await signPayload(payload, privateKey);
    const valid = await verifyPayload(payload, sig, wrongPublicKey);
    expect(valid).toBe(false);
  });

  it('strips the signature field from the payload before verification', async () => {
    const { publicKey, privateKey } = await generateKeypair();
    const base = { type: 'test', value: 'abc' };
    const sig = await signPayload(base, privateKey);
    // Include the signature field in the payload as signed messages do
    const withSig = { ...base, signature: sig };
    const valid = await verifyPayload(withSig, sig, publicKey);
    expect(valid).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// createWorldInit
// ---------------------------------------------------------------------------

describe('createWorldInit', () => {
  it('produces a payload with type "world:init"', () => {
    const payload = createWorldInit(
      'seedhex',
      60_000,
      0,
      GAME_CONFIG,
      'peer-id-1',
      'pubkey-hex-1',
    );
    expect(payload.type).toBe('world:init');
  });

  it('carries all provided fields unchanged', () => {
    const seed = 'aabbccdd';
    const tickInterval = 30_000;
    const currentTick = 5;
    const hostPeerId = 'peer123';
    const hostPubkeyHex = 'pubkey456';

    const payload = createWorldInit(
      seed,
      tickInterval,
      currentTick,
      GAME_CONFIG,
      hostPeerId,
      hostPubkeyHex,
    );

    expect(payload.seed).toBe(seed);
    expect(payload.tickInterval).toBe(tickInterval);
    expect(payload.currentTick).toBe(currentTick);
    expect(payload.config).toEqual(GAME_CONFIG);
    expect(payload.hostPeerId).toBe(hostPeerId);
    expect(payload.hostPubkeyHex).toBe(hostPubkeyHex);
  });
});

// ---------------------------------------------------------------------------
// createNodeClaimed
// ---------------------------------------------------------------------------

describe('createNodeClaimed', () => {
  it('produces a payload with type "node:claimed"', () => {
    const payload = createNodeClaimed(
      'n-0.0.0',
      { x: 0, y: 0 },
      'owner-pubkey',
      3,
      'hash-preimage',
    );
    expect(payload.type).toBe('node:claimed');
  });

  it('carries all provided fields unchanged', () => {
    const nodeId = 'n-1.0.2';
    const sector = { x: 1, y: 0 };
    const owner = 'deadbeef';
    const tick = 7;
    const challengeType = 'hash-preimage' as const;

    const payload = createNodeClaimed(nodeId, sector, owner, tick, challengeType);

    expect(payload.nodeId).toBe(nodeId);
    expect(payload.sector).toEqual(sector);
    expect(payload.owner).toBe(owner);
    expect(payload.tick).toBe(tick);
    expect(payload.challengeType).toBe(challengeType);
  });
});
