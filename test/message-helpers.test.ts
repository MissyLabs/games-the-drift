/**
 * Message helpers comprehensive tests.
 *
 * Tests encode/decode, factory functions for all message types,
 * signing/verification, canonical JSON, and edge cases.
 */
import { describe, it, expect } from 'vitest';
import {
  encodePayload,
  decodePayload,
  signPayload,
  verifyPayload,
  generateNonce,
  createWorldInit,
  createNodeClaimed,
  createBuildRejected,
  createAlreadyClaimed,
  createTickUpdate,
  createCraftRejected,
  createSectorEnter,
  validateMessage,
} from '../src/shared/messages.js';
import { generateKeypair, publicKeyToHex } from 'leyline';

describe('Message encode/decode', () => {
  it('round-trips simple object', () => {
    const obj = { type: 'test', value: 42, nested: { a: 1 } };
    const encoded = encodePayload(obj);
    const decoded = decodePayload<typeof obj>(encoded);
    expect(decoded).toEqual(obj);
  });

  it('handles arrays', () => {
    const obj = { type: 'test', items: [1, 2, 3] };
    const encoded = encodePayload(obj);
    const decoded = decodePayload<typeof obj>(encoded);
    expect(decoded.items).toEqual([1, 2, 3]);
  });

  it('handles empty object', () => {
    const obj = { type: 'empty' };
    const encoded = encodePayload(obj);
    const decoded = decodePayload<typeof obj>(encoded);
    expect(decoded.type).toBe('empty');
  });

  it('handles special characters', () => {
    const obj = { type: 'test', text: 'hello "world" \n\t' };
    const encoded = encodePayload(obj);
    const decoded = decodePayload<typeof obj>(encoded);
    expect(decoded.text).toBe('hello "world" \n\t');
  });

  it('handles unicode', () => {
    const obj = { type: 'test', text: '🎮🌍' };
    const encoded = encodePayload(obj);
    const decoded = decodePayload<typeof obj>(encoded);
    expect(decoded.text).toBe('🎮🌍');
  });

  it('handles boolean values', () => {
    const obj = { type: 'test', flag: true, other: false };
    const encoded = encodePayload(obj);
    const decoded = decodePayload<typeof obj>(encoded);
    expect(decoded.flag).toBe(true);
    expect(decoded.other).toBe(false);
  });

  it('handles null values', () => {
    const obj = { type: 'test', value: null };
    const encoded = encodePayload(obj);
    const decoded = decodePayload<typeof obj>(encoded);
    expect(decoded.value).toBeNull();
  });
});

describe('Message factory functions', () => {
  it('createWorldInit has correct type', () => {
    const msg = createWorldInit('seed', 60000, 0, {
      gridSize: 3,
      decayRate: 0,
      decayThreshold: 5,
      maxStructuresPerNode: 3,
      challengeDifficultyBase: 18,
      tickInterval: 60000,
      resourceTypes: ['CRYSTAL'],
      structureTypes: ['extractor'],
    }, 'peer-id', 'host-pubkey');
    expect(msg.type).toBe('world:init');
    expect(msg.seed).toBe('seed');
    expect(msg.hostPeerId).toBe('peer-id');
  });

  it('createNodeClaimed has correct type', () => {
    const msg = createNodeClaimed('n1', { x: 0, y: 0 }, 'claimer', 5, 'hash-preimage');
    expect(msg.type).toBe('node:claimed');
    expect(msg.nodeId).toBe('n1');
    expect(msg.owner).toBe('claimer');
  });

  it('createBuildRejected has correct type', () => {
    const msg = createBuildRejected('n1', 'Not the owner');
    expect(msg.type).toBe('build:rejected');
    expect(msg.reason).toBe('Not the owner');
  });

  it('createAlreadyClaimed has correct type', () => {
    const msg = createAlreadyClaimed('n1', 'owner-pub');
    expect(msg.type).toBe('challenge:already-claimed');
    expect(msg.owner).toBe('owner-pub');
  });

  it('createTickUpdate has correct type', () => {
    const msg = createTickUpdate(42);
    expect(msg.type).toBe('tick:update');
    expect(msg.tick).toBe(42);
  });

  it('createCraftRejected has correct type', () => {
    const msg = createCraftRejected('smelt-ore', 'No refinery');
    expect(msg.type).toBe('craft:rejected');
  });

  it('createSectorEnter has correct type', () => {
    const msg = createSectorEnter({ x: 3, y: -1 }, 'player-pub');
    expect(msg.type).toBe('sector:enter');
    expect(msg.sector).toEqual({ x: 3, y: -1 });
  });
});

describe('Nonce generation', () => {
  it('generates unique nonces', () => {
    const nonces = new Set(Array.from({ length: 100 }, () => generateNonce()));
    expect(nonces.size).toBe(100);
  });

  it('generates non-empty strings', () => {
    const nonce = generateNonce();
    expect(nonce.length).toBeGreaterThan(0);
  });
});

describe('Message validation', () => {
  it('validates challenge:solution fields', () => {
    const error = validateMessage({
      type: 'challenge:solution',
      nodeId: 'n1',
      sector: { x: 0, y: 0 },
      solution: { preimage: 'abc', nonce: 1 },
      solverPubkeyHex: 'a'.repeat(64),
      timestamp: Date.now(),
    });
    expect(error).toBeNull();
  });

  it('rejects challenge:solution without nodeId', () => {
    const error = validateMessage({
      type: 'challenge:solution',
      sector: { x: 0, y: 0 },
      solution: { preimage: 'abc', nonce: 1 },
      solverPubkeyHex: 'a'.repeat(64),
      timestamp: Date.now(),
    });
    expect(error).not.toBeNull();
    expect(error).toContain('nodeId');
  });

  it('validates build:request fields', () => {
    const error = validateMessage({
      type: 'build:request',
      nodeId: 'n1',
      sector: { x: 0, y: 0 },
      builderPubkeyHex: 'a'.repeat(64),
      structure: 'extractor',
      timestamp: Date.now(),
    });
    expect(error).toBeNull();
  });

  it('validates sector:enter fields', () => {
    const error = validateMessage({
      type: 'sector:enter',
      sector: { x: 0, y: 0 },
      playerPubkeyHex: 'a'.repeat(64),
      timestamp: Date.now(),
    });
    expect(error).toBeNull();
  });

  it('accepts unknown types (passthrough)', () => {
    const error = validateMessage({
      type: 'unknown:type',
      timestamp: Date.now(),
    });
    expect(error).toBeNull();
  });
});

describe('Signing and verification', () => {
  it('signPayload returns hex signature', async () => {
    const keypair = await generateKeypair();
    const payload = { type: 'test', value: 42, timestamp: Date.now() };
    const signature = await signPayload(payload, keypair.privateKey);
    expect(typeof signature).toBe('string');
    expect(signature.length).toBeGreaterThan(0);
    expect(signature).toMatch(/^[0-9a-f]+$/);
  });

  it('verifyPayload validates signed message', async () => {
    const keypair = await generateKeypair();
    const payload = { type: 'test', value: 42, timestamp: Date.now() };
    const signature = await signPayload(payload, keypair.privateKey);
    const valid = await verifyPayload(payload, signature, keypair.publicKey);
    expect(valid).toBe(true);
  });

  it('verifyPayload rejects tampered message', async () => {
    const keypair = await generateKeypair();
    const payload: Record<string, unknown> = { type: 'test', value: 42, timestamp: Date.now() };
    const signature = await signPayload(payload, keypair.privateKey);
    payload.value = 99; // Tamper
    const valid = await verifyPayload(payload, signature, keypair.publicKey);
    expect(valid).toBe(false);
  });
});
