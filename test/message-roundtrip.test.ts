/**
 * Message encode/decode round-trip and factory function tests.
 *
 * Verifies that all message factory functions produce valid payloads that
 * survive encode/decode round-trip and pass field validation.
 */

import { describe, it, expect } from 'vitest';
import {
  encodePayload,
  decodePayload,
  createWorldInit,
  createNodeClaimed,
  createBuildComplete,
  createBuildRejected,
  createAlreadyClaimed,
  createResourceProduced,
  createTickUpdate,
  createCraftComplete,
  createCraftRejected,
  createSectorEnter,
} from '../src/shared/messages.js';
import { validateMessage } from '../src/shared/messages.js';

// ---------------------------------------------------------------------------
// Round-trip tests
// ---------------------------------------------------------------------------

describe('Message encode/decode round-trip', () => {
  it('world:init survives round-trip', () => {
    const msg = createWorldInit('seed123', {
      gridSize: 3,
      tickInterval: 60000,
      challengeDifficultyBase: 18,
      maxStructuresPerNode: 3,
      resourceTypes: ['CRYSTAL', 'ORE', 'PLASMA'],
    }, 'peer-host', 'a'.repeat(64));
    const encoded = encodePayload(msg);
    const decoded = decodePayload<typeof msg>(encoded);
    expect(decoded.type).toBe('world:init');
    expect(decoded.seed).toBe('seed123');
  });

  it('node:claimed survives round-trip', () => {
    const msg = createNodeClaimed('node-1', { x: 0, y: 0 }, 'a'.repeat(64), 5, 'hash-preimage');
    const encoded = encodePayload(msg);
    const decoded = decodePayload<typeof msg>(encoded);
    expect(decoded.type).toBe('node:claimed');
    expect(decoded.nodeId).toBe('node-1');
    expect(decoded.owner).toBe('a'.repeat(64));
  });

  it('build:complete survives round-trip', () => {
    const msg = createBuildComplete('node-1', { x: 1, y: 2 }, 'extractor', 1, 'a'.repeat(64), 10);
    const encoded = encodePayload(msg);
    const decoded = decodePayload<typeof msg>(encoded);
    expect(decoded.type).toBe('build:complete');
    expect(decoded.structure).toBe('extractor');
  });

  it('build:rejected survives round-trip', () => {
    const msg = createBuildRejected('node-1', 'Max structures reached');
    const encoded = encodePayload(msg);
    const decoded = decodePayload<typeof msg>(encoded);
    expect(decoded.type).toBe('build:rejected');
    expect(decoded.reason).toBe('Max structures reached');
  });

  it('challenge:already-claimed survives round-trip', () => {
    const msg = createAlreadyClaimed('node-1', 'a'.repeat(64));
    const encoded = encodePayload(msg);
    const decoded = decodePayload<typeof msg>(encoded);
    expect(decoded.type).toBe('challenge:already-claimed');
    expect(decoded.owner).toBe('a'.repeat(64));
  });

  it('resource:produced survives round-trip', () => {
    const msg = createResourceProduced(5, { CRYSTAL: 10, ORE: 5 }, [
      { nodeId: 'node-1', resource: 'CRYSTAL' as any, amount: 10 },
    ]);
    const encoded = encodePayload(msg);
    const decoded = decodePayload<typeof msg>(encoded);
    expect(decoded.type).toBe('resource:produced');
    expect(decoded.resources.CRYSTAL).toBe(10);
  });

  it('tick:update survives round-trip', () => {
    const msg = createTickUpdate(42);
    const encoded = encodePayload(msg);
    const decoded = decodePayload<typeof msg>(encoded);
    expect(decoded.type).toBe('tick:update');
    expect(decoded.tick).toBe(42);
  });

  it('craft:complete survives round-trip', () => {
    const msg = createCraftComplete('smelt-ore', 'node-1', { x: 0, y: 0 }, 'a'.repeat(64), { CRYSTAL: 3 }, 10);
    const encoded = encodePayload(msg);
    const decoded = decodePayload<typeof msg>(encoded);
    expect(decoded.type).toBe('craft:complete');
    expect(decoded.recipeId).toBe('smelt-ore');
  });

  it('craft:rejected survives round-trip', () => {
    const msg = createCraftRejected('smelt-ore', 'Insufficient ORE');
    const encoded = encodePayload(msg);
    const decoded = decodePayload<typeof msg>(encoded);
    expect(decoded.type).toBe('craft:rejected');
    expect(decoded.reason).toBe('Insufficient ORE');
  });

  it('sector:enter survives round-trip', () => {
    const msg = createSectorEnter({ x: 1, y: 2 }, 'a'.repeat(64));
    const encoded = encodePayload(msg);
    const decoded = decodePayload<typeof msg>(encoded);
    expect(decoded.type).toBe('sector:enter');
    expect(decoded.sector).toEqual({ x: 1, y: 2 });
  });
});

// ---------------------------------------------------------------------------
// Payload encoding edge cases
// ---------------------------------------------------------------------------

describe('Payload encoding edge cases', () => {
  it('handles empty object', () => {
    const encoded = encodePayload({});
    const decoded = decodePayload<Record<string, never>>(encoded);
    expect(decoded).toEqual({});
  });

  it('handles nested objects', () => {
    const payload = { type: 'test', nested: { a: 1, b: { c: 'deep' } } };
    const encoded = encodePayload(payload);
    const decoded = decodePayload<typeof payload>(encoded);
    expect(decoded.nested.b.c).toBe('deep');
  });

  it('handles arrays', () => {
    const payload = { type: 'test', items: [1, 2, 3] };
    const encoded = encodePayload(payload);
    const decoded = decodePayload<typeof payload>(encoded);
    expect(decoded.items).toEqual([1, 2, 3]);
  });

  it('handles unicode strings', () => {
    const payload = { type: 'test', name: '日本語テスト' };
    const encoded = encodePayload(payload);
    const decoded = decodePayload<typeof payload>(encoded);
    expect(decoded.name).toBe('日本語テスト');
  });

  it('handles large payloads', () => {
    const payload = { type: 'test', data: 'x'.repeat(10000) };
    const encoded = encodePayload(payload);
    const decoded = decodePayload<typeof payload>(encoded);
    expect(decoded.data.length).toBe(10000);
  });
});

// ---------------------------------------------------------------------------
// validateMessage for DM types
// ---------------------------------------------------------------------------

describe('validateMessage for all DM types', () => {
  it('validates challenge:solution with valid fields', () => {
    const error = validateMessage({
      type: 'challenge:solution',
      nodeId: 'node-1',
      sector: { x: 0, y: 0 },
      solution: { preimage: 'abc', nonce: 42 },
      solverPubkeyHex: 'a'.repeat(64),
      timestamp: Date.now(),
      signature: '',
    });
    expect(error).toBeNull();
  });

  it('rejects challenge:solution without nodeId', () => {
    const error = validateMessage({
      type: 'challenge:solution',
      sector: { x: 0, y: 0 },
      solution: { preimage: 'abc', nonce: 42 },
      solverPubkeyHex: 'a'.repeat(64),
    });
    expect(error).not.toBeNull();
  });

  it('validates build:request with valid fields', () => {
    const error = validateMessage({
      type: 'build:request',
      nodeId: 'node-1',
      sector: { x: 0, y: 0 },
      structure: 'extractor',
      builderPubkeyHex: 'a'.repeat(64),
      timestamp: Date.now(),
      signature: '',
    });
    expect(error).toBeNull();
  });

  it('rejects build:request without nodeId', () => {
    const error = validateMessage({
      type: 'build:request',
      sector: { x: 0, y: 0 },
      builderPubkeyHex: 'a'.repeat(64),
    });
    expect(error).not.toBeNull();
  });

  it('validates resource:transfer with valid fields', () => {
    const error = validateMessage({
      type: 'resource:transfer',
      senderPubkeyHex: 'a'.repeat(64),
      recipientPubkeyHex: 'b'.repeat(64),
      resources: { CRYSTAL: 10 },
      timestamp: Date.now(),
      signature: '',
    });
    expect(error).toBeNull();
  });

  it('rejects resource:transfer without resources', () => {
    const error = validateMessage({
      type: 'resource:transfer',
      recipientPubkeyHex: 'b'.repeat(64),
    });
    expect(error).not.toBeNull();
  });

  it('validates sector:enter with valid fields', () => {
    const error = validateMessage({
      type: 'sector:enter',
      sector: { x: 0, y: 0 },
      playerPubkeyHex: 'a'.repeat(64),
      timestamp: Date.now(),
    });
    expect(error).toBeNull();
  });

  it('rejects sector:enter without sector', () => {
    const error = validateMessage({
      type: 'sector:enter',
      playerPubkeyHex: 'a'.repeat(64),
    });
    expect(error).not.toBeNull();
  });

  it('returns null for unknown message type', () => {
    const error = validateMessage({ type: 'unknown:type' });
    expect(error).toBeNull(); // Unknown types pass validation
  });
});
