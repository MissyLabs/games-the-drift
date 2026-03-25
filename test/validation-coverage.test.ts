/**
 * Comprehensive validation coverage tests.
 *
 * Ensures every validated message type has complete field checking,
 * including pubkey format validation where applicable.
 */

import { describe, it, expect } from 'vitest';
import { validateMessage } from '../src/shared/messages.js';

const VALID_PUBKEY = 'a'.repeat(64);
const INVALID_PUBKEY_SHORT = 'abc123';
const INVALID_PUBKEY_UPPER = 'A'.repeat(64);

describe('Validation coverage: all message types', () => {
  describe('player:join', () => {
    it('requires playerPeerId', () => {
      expect(validateMessage({ type: 'player:join' })).toBe('Missing playerPeerId');
    });

    it('requires valid playerPubkeyHex', () => {
      expect(validateMessage({
        type: 'player:join', playerPeerId: 'p1',
      })).toBe('Missing playerPubkeyHex');

      expect(validateMessage({
        type: 'player:join', playerPeerId: 'p1', playerPubkeyHex: INVALID_PUBKEY_SHORT,
      })).toBe('Invalid playerPubkeyHex format');
    });

    it('accepts valid message', () => {
      expect(validateMessage({
        type: 'player:join', playerPeerId: 'p1', playerPubkeyHex: VALID_PUBKEY,
      })).toBeNull();
    });
  });

  describe('player:leave', () => {
    it('requires valid playerPubkeyHex', () => {
      expect(validateMessage({ type: 'player:leave' })).toBe('Missing playerPubkeyHex');
      expect(validateMessage({
        type: 'player:leave', playerPubkeyHex: 'short',
      })).toBe('Invalid playerPubkeyHex format');
    });

    it('accepts valid message', () => {
      expect(validateMessage({
        type: 'player:leave', playerPubkeyHex: VALID_PUBKEY,
      })).toBeNull();
    });
  });

  describe('challenge:solution', () => {
    it('validates complete field chain', () => {
      expect(validateMessage({ type: 'challenge:solution' })).toBe('Missing nodeId');
      expect(validateMessage({
        type: 'challenge:solution', nodeId: 'n-0',
      })).toBe('Missing sector');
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
        solution: { preimage: 'abc', nonce: 0 },
      })).toBe('Missing solverPubkeyHex');
      expect(validateMessage({
        type: 'challenge:solution', nodeId: 'n-0', sector: { x: 0, y: 0 },
        solution: { preimage: 'abc', nonce: 0 }, solverPubkeyHex: 'short',
      })).toBe('Invalid solverPubkeyHex format');
    });

    it('accepts valid message', () => {
      expect(validateMessage({
        type: 'challenge:solution', nodeId: 'n-0', sector: { x: 0, y: 0 },
        solution: { preimage: 'abc', nonce: 42 }, solverPubkeyHex: VALID_PUBKEY,
      })).toBeNull();
    });
  });

  describe('build:request', () => {
    it('validates complete field chain', () => {
      expect(validateMessage({ type: 'build:request' })).toBe('Missing nodeId');
      expect(validateMessage({
        type: 'build:request', nodeId: 'n-0',
      })).toBe('Missing sector');
      expect(validateMessage({
        type: 'build:request', nodeId: 'n-0', sector: { x: 0, y: 0 },
      })).toBe('Missing structure');
      expect(validateMessage({
        type: 'build:request', nodeId: 'n-0', sector: { x: 0, y: 0 }, structure: 'extractor',
      })).toBe('Missing builderPubkeyHex');
      expect(validateMessage({
        type: 'build:request', nodeId: 'n-0', sector: { x: 0, y: 0 },
        structure: 'extractor', builderPubkeyHex: 'short',
      })).toBe('Invalid builderPubkeyHex format');
    });

    it('accepts valid message', () => {
      expect(validateMessage({
        type: 'build:request', nodeId: 'n-0', sector: { x: 0, y: 0 },
        structure: 'extractor', builderPubkeyHex: VALID_PUBKEY,
      })).toBeNull();
    });
  });

  describe('upgrade:request', () => {
    it('validates complete field chain', () => {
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
        sector: { x: 0, y: 0 }, builderPubkeyHex: 'short',
      })).toBe('Invalid builderPubkeyHex format');
    });

    it('accepts valid message', () => {
      expect(validateMessage({
        type: 'upgrade:request', nodeId: 'n-0', structureIndex: 0,
        sector: { x: 0, y: 0 }, builderPubkeyHex: VALID_PUBKEY,
      })).toBeNull();
    });
  });

  describe('craft:request', () => {
    it('validates complete field chain', () => {
      expect(validateMessage({ type: 'craft:request' })).toBe('Missing recipeId');
      expect(validateMessage({
        type: 'craft:request', recipeId: 'smelt-ore',
      })).toBe('Missing nodeId');
      expect(validateMessage({
        type: 'craft:request', recipeId: 'smelt-ore', nodeId: 'n-0',
      })).toBe('Missing sector');
      expect(validateMessage({
        type: 'craft:request', recipeId: 'smelt-ore', nodeId: 'n-0',
        sector: { x: 0, y: 0 },
      })).toBe('Missing crafterPubkeyHex');
      expect(validateMessage({
        type: 'craft:request', recipeId: 'smelt-ore', nodeId: 'n-0',
        sector: { x: 0, y: 0 }, crafterPubkeyHex: 'short',
      })).toBe('Invalid crafterPubkeyHex format');
    });

    it('accepts valid message', () => {
      expect(validateMessage({
        type: 'craft:request', recipeId: 'smelt-ore', nodeId: 'n-0',
        sector: { x: 0, y: 0 }, crafterPubkeyHex: VALID_PUBKEY,
      })).toBeNull();
    });
  });

  describe('sector:enter', () => {
    it('validates complete field chain', () => {
      expect(validateMessage({ type: 'sector:enter' })).toBe('Missing sector');
      expect(validateMessage({
        type: 'sector:enter', sector: { x: 0, y: 0 },
      })).toBe('Missing playerPubkeyHex');
      expect(validateMessage({
        type: 'sector:enter', sector: { x: 0, y: 0 }, playerPubkeyHex: 'short',
      })).toBe('Invalid playerPubkeyHex format');
    });

    it('accepts valid message', () => {
      expect(validateMessage({
        type: 'sector:enter', sector: { x: 0, y: 0 }, playerPubkeyHex: VALID_PUBKEY,
      })).toBeNull();
    });
  });

  describe('alliance:accept', () => {
    it('validates proposer and accepter pubkeys', () => {
      expect(validateMessage({ type: 'alliance:accept' })).toBe('Missing proposerPubkeyHex');
      expect(validateMessage({
        type: 'alliance:accept', proposerPubkeyHex: VALID_PUBKEY,
      })).toBe('Missing accepterPubkeyHex');
      expect(validateMessage({
        type: 'alliance:accept', proposerPubkeyHex: VALID_PUBKEY,
        accepterPubkeyHex: 'short',
      })).toBe('Invalid accepterPubkeyHex format');
    });

    it('accepts valid message', () => {
      expect(validateMessage({
        type: 'alliance:accept', proposerPubkeyHex: VALID_PUBKEY,
        accepterPubkeyHex: 'b'.repeat(64),
      })).toBeNull();
    });
  });

  describe('alliance:leave', () => {
    it('requires allianceName', () => {
      expect(validateMessage({ type: 'alliance:leave' })).toBe('Missing allianceName');
    });

    it('accepts valid message', () => {
      expect(validateMessage({
        type: 'alliance:leave', allianceName: 'Test Alliance',
      })).toBeNull();
    });
  });

  describe('resource:transfer', () => {
    it('validates sender, recipient, and resources', () => {
      expect(validateMessage({ type: 'resource:transfer' })).toBe('Missing senderPubkeyHex');
      expect(validateMessage({
        type: 'resource:transfer', senderPubkeyHex: VALID_PUBKEY,
      })).toBe('Missing recipientPubkeyHex');
      expect(validateMessage({
        type: 'resource:transfer', senderPubkeyHex: VALID_PUBKEY,
        recipientPubkeyHex: 'b'.repeat(64),
      })).toBe('Missing resources');
    });

    it('accepts valid message', () => {
      expect(validateMessage({
        type: 'resource:transfer', senderPubkeyHex: VALID_PUBKEY,
        recipientPubkeyHex: 'b'.repeat(64), resources: { CRYSTAL: 10 },
      })).toBeNull();
    });
  });

  describe('unknown types', () => {
    it('passes validation for unknown types', () => {
      expect(validateMessage({ type: 'some:future:type' })).toBeNull();
    });
  });

  describe('missing type', () => {
    it('rejects messages without type', () => {
      expect(validateMessage({})).toBe('Missing or invalid message type');
    });

    it('rejects messages with non-string type', () => {
      expect(validateMessage({ type: 42 })).toBe('Missing or invalid message type');
    });
  });
});
