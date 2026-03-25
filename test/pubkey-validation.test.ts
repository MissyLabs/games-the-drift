/**
 * Tests for pubkey format validation in message validation.
 */

import { describe, it, expect } from 'vitest';
import { validateMessage } from '../src/shared/messages.js';

const VALID_PUBKEY = 'a'.repeat(64);
const VALID_PUBKEY_UPPER = 'A'.repeat(64);
const VALID_PUBKEY_MIXED = 'aB3c4D5e'.repeat(8);

describe('pubkey format validation', () => {
  it('accepts valid 64-char lowercase hex pubkey', () => {
    expect(validateMessage({
      type: 'player:join',
      playerPeerId: 'peer1',
      playerPubkeyHex: VALID_PUBKEY,
    })).toBeNull();
  });

  it('accepts valid 64-char uppercase hex pubkey', () => {
    expect(validateMessage({
      type: 'player:join',
      playerPeerId: 'peer1',
      playerPubkeyHex: VALID_PUBKEY_UPPER,
    })).toBeNull();
  });

  it('accepts valid mixed-case hex pubkey', () => {
    expect(validateMessage({
      type: 'player:join',
      playerPeerId: 'peer1',
      playerPubkeyHex: VALID_PUBKEY_MIXED,
    })).toBeNull();
  });

  it('rejects short pubkey', () => {
    expect(validateMessage({
      type: 'player:join',
      playerPeerId: 'peer1',
      playerPubkeyHex: 'abc',
    })).toBe('Invalid playerPubkeyHex format');
  });

  it('rejects pubkey with non-hex characters', () => {
    expect(validateMessage({
      type: 'player:join',
      playerPeerId: 'peer1',
      playerPubkeyHex: 'g'.repeat(64),
    })).toBe('Invalid playerPubkeyHex format');
  });

  it('rejects pubkey that is too long', () => {
    expect(validateMessage({
      type: 'player:join',
      playerPeerId: 'peer1',
      playerPubkeyHex: 'a'.repeat(65),
    })).toBe('Invalid playerPubkeyHex format');
  });

  it('rejects empty string pubkey', () => {
    expect(validateMessage({
      type: 'player:join',
      playerPeerId: 'peer1',
      playerPubkeyHex: '',
    })).toBe('Missing playerPubkeyHex');
  });

  it('validates pubkey in challenge:solution', () => {
    expect(validateMessage({
      type: 'challenge:solution',
      nodeId: 'n-0',
      sector: { x: 0, y: 0 },
      solution: { preimage: 'abc', nonce: 0 },
      solverPubkeyHex: 'short',
    })).toBe('Invalid solverPubkeyHex format');
  });

  it('validates pubkey in build:request', () => {
    expect(validateMessage({
      type: 'build:request',
      nodeId: 'n-0',
      sector: { x: 0, y: 0 },
      structure: 'extractor',
      builderPubkeyHex: 'xyz123',
    })).toBe('Invalid builderPubkeyHex format');
  });

  it('validates pubkey in sector:enter', () => {
    expect(validateMessage({
      type: 'sector:enter',
      sector: { x: 0, y: 0 },
      playerPubkeyHex: 'not-hex',
    })).toBe('Invalid playerPubkeyHex format');
  });

  it('validates pubkey in player:leave', () => {
    expect(validateMessage({
      type: 'player:leave',
      playerPubkeyHex: '123',
    })).toBe('Invalid playerPubkeyHex format');

    expect(validateMessage({
      type: 'player:leave',
      playerPubkeyHex: VALID_PUBKEY,
    })).toBeNull();
  });
});
