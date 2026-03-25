/**
 * Edge case tests for message creation, encoding, and validation.
 *
 * Tests boundary conditions, malformed inputs, and canonical JSON.
 */

import { describe, it, expect } from 'vitest';
import {
  encodePayload,
  decodePayload,
  validateMessage,
  createWorldInit,
  createNodeClaimed,
  createBuildComplete,
  createBuildRejected,
  createAlreadyClaimed,
  createResourceProduced,
  createTickUpdate,
  createSectorEnter,
  createCraftComplete,
  createCraftRejected,
} from '../src/shared/messages.js';
import type { GameConfig } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const PUBKEY = 'a'.repeat(64);
const SEED = '0'.repeat(64);

function makeConfig(): GameConfig {
  return {
    gridSize: 3,
    decayRate: 0,
    decayThreshold: 5,
    maxStructuresPerNode: 3,
    challengeDifficultyBase: 18,
    tickInterval: 60000,
    resourceTypes: ['CRYSTAL', 'ORE', 'PLASMA'],
    structureTypes: ['extractor', 'refinery', 'beacon', 'wall', 'teleporter'],
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Message encoding/decoding', () => {
  it('encodes and decodes a simple object', () => {
    const payload = { type: 'test', data: 42 };
    const encoded = encodePayload(payload);
    const decoded = decodePayload<typeof payload>(encoded);
    expect(decoded.type).toBe('test');
    expect(decoded.data).toBe(42);
  });

  it('preserves nested objects', () => {
    const payload = { type: 'test', nested: { a: 1, b: [2, 3] } };
    const encoded = encodePayload(payload);
    const decoded = decodePayload<typeof payload>(encoded);
    expect(decoded.nested.a).toBe(1);
    expect(decoded.nested.b).toEqual([2, 3]);
  });

  it('handles empty objects', () => {
    const encoded = encodePayload({});
    const decoded = decodePayload<Record<string, unknown>>(encoded);
    expect(decoded).toEqual({});
  });

  it('handles special characters in strings', () => {
    const payload = { type: 'test', data: 'hello "world" \n\t' };
    const encoded = encodePayload(payload);
    const decoded = decodePayload<typeof payload>(encoded);
    expect(decoded.data).toBe('hello "world" \n\t');
  });
});

describe('Message factory functions', () => {
  it('createWorldInit produces valid payload', () => {
    const msg = createWorldInit(SEED, 60000, 0, makeConfig(), 'peer-1', PUBKEY);
    expect(msg.type).toBe('world:init');
    expect(msg.seed).toBe(SEED);
    expect(msg.tickInterval).toBe(60000);
    expect(msg.currentTick).toBe(0);
    expect(msg.config).toBeDefined();
    expect(msg.hostPeerId).toBe('peer-1');
    expect(msg.hostPubkeyHex).toBe(PUBKEY);
  });

  it('createNodeClaimed produces valid payload', () => {
    const msg = createNodeClaimed('node-1', { x: 0, y: 0 }, PUBKEY, 5, 'hash-preimage');
    expect(msg.type).toBe('node:claimed');
    expect(msg.nodeId).toBe('node-1');
    expect(msg.owner).toBe(PUBKEY);
    expect(msg.tick).toBe(5);
  });

  it('createBuildComplete produces valid payload', () => {
    const msg = createBuildComplete('node-1', { x: 0, y: 0 }, 'extractor', 1, PUBKEY, 10);
    expect(msg.type).toBe('build:complete');
    expect(msg.nodeId).toBe('node-1');
    expect(msg.structure).toBe('extractor');
    expect(msg.level).toBe(1);
  });

  it('createBuildRejected includes reason', () => {
    const msg = createBuildRejected('node-1', 'Insufficient CRYSTAL');
    expect(msg.type).toBe('build:rejected');
    expect(msg.nodeId).toBe('node-1');
    expect(msg.reason).toBe('Insufficient CRYSTAL');
  });

  it('createAlreadyClaimed includes owner', () => {
    const msg = createAlreadyClaimed('node-1', PUBKEY);
    expect(msg.type).toBe('challenge:already-claimed');
    expect(msg.nodeId).toBe('node-1');
    expect(msg.owner).toBe(PUBKEY);
  });

  it('createResourceProduced includes resources and details', () => {
    const msg = createResourceProduced(5, { CRYSTAL: 10 }, [
      { nodeId: 'node-1', resource: 'CRYSTAL', amount: 10 },
    ]);
    expect(msg.type).toBe('resource:produced');
    expect(msg.tick).toBe(5);
    expect(msg.resources.CRYSTAL).toBe(10);
    expect(msg.details).toHaveLength(1);
  });

  it('createTickUpdate includes tick number', () => {
    const msg = createTickUpdate(42);
    expect(msg.type).toBe('tick:update');
    expect(msg.tick).toBe(42);
  });

  it('createSectorEnter includes sector and pubkey', () => {
    const msg = createSectorEnter({ x: 1, y: 2 }, PUBKEY);
    expect(msg.type).toBe('sector:enter');
    expect(msg.sector).toEqual({ x: 1, y: 2 });
    expect(msg.playerPubkeyHex).toBe(PUBKEY);
  });

  it('createCraftComplete includes recipe details', () => {
    const msg = createCraftComplete(
      'smelt-ore', 'node-1', { x: 0, y: 0 }, PUBKEY, { CRYSTAL: 3 }, 10,
    );
    expect(msg.type).toBe('craft:complete');
    expect(msg.recipeId).toBe('smelt-ore');
    expect(msg.outputs.CRYSTAL).toBe(3);
  });

  it('createCraftRejected includes reason', () => {
    const msg = createCraftRejected('smelt-ore', 'Unknown recipe');
    expect(msg.type).toBe('craft:rejected');
    expect(msg.recipeId).toBe('smelt-ore');
    expect(msg.reason).toBe('Unknown recipe');
  });
});

describe('validateMessage edge cases', () => {
  it('returns null for unknown message types (permissive)', () => {
    // Unknown types should pass validation (no fields to check)
    const result = validateMessage({ type: 'unknown:type' });
    expect(result).toBeNull();
  });

  it('validates challenge:solution required fields', () => {
    expect(validateMessage({ type: 'challenge:solution' })).toBe('Missing nodeId');
    expect(validateMessage({
      type: 'challenge:solution', nodeId: 'n-0',
    })).toBe('Missing sector');
    expect(validateMessage({
      type: 'challenge:solution', nodeId: 'n-0', sector: { x: 0, y: 0 },
    })).toBe('Missing solution');
    expect(validateMessage({
      type: 'challenge:solution', nodeId: 'n-0', sector: { x: 0, y: 0 },
      solution: { preimage: 'abc', nonce: 0 }, solverPubkeyHex: 'a'.repeat(64),
    })).toBeNull();
  });

  it('validates build:request required fields', () => {
    expect(validateMessage({ type: 'build:request' })).toBe('Missing nodeId');
  });

  it('validates alliance:leave required fields', () => {
    expect(validateMessage({ type: 'alliance:leave' })).toBe('Missing allianceName');
    expect(validateMessage({
      type: 'alliance:leave', allianceName: 'Test Alliance',
    })).toBeNull();
  });
});
