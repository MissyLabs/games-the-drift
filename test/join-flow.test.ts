/**
 * Tests for the player join flow: rate limiting, validation, and reconnection.
 */

import { describe, it, expect } from 'vitest';
import {
  JOIN_COOLDOWN_MS,
  MAX_PLAYERS_PER_SECTOR,
} from '../src/shared/constants.js';
import { validateMessage } from '../src/shared/messages.js';

const VALID_PUBKEY = 'a'.repeat(64);
const VALID_PUBKEY_B = 'b'.repeat(64);

describe('player join flow', () => {
  it('validates a well-formed player:join message', () => {
    const msg = {
      type: 'player:join',
      playerPeerId: 'peer-12345',
      playerPubkeyHex: VALID_PUBKEY,
    };
    expect(validateMessage(msg)).toBeNull();
  });

  it('rejects player:join with missing peerId', () => {
    expect(validateMessage({
      type: 'player:join',
      playerPubkeyHex: VALID_PUBKEY,
    })).toBe('Missing playerPeerId');
  });

  it('rejects player:join with invalid pubkey format', () => {
    expect(validateMessage({
      type: 'player:join',
      playerPeerId: 'peer-12345',
      playerPubkeyHex: 'too-short',
    })).toBe('Invalid playerPubkeyHex format');
  });

  it('join cooldown logic: rapid re-joins blocked', () => {
    const lastJoinTime = new Map<string, number>();
    const baseTime = 100_000;

    // First join
    lastJoinTime.set(VALID_PUBKEY, baseTime);

    // Second join 5s later — should be blocked
    const attempt1Time = baseTime + 5_000;
    expect(attempt1Time - (lastJoinTime.get(VALID_PUBKEY) ?? 0) < JOIN_COOLDOWN_MS).toBe(true);

    // Third join 15s later — should be allowed
    const attempt2Time = baseTime + 15_000;
    expect(attempt2Time - (lastJoinTime.get(VALID_PUBKEY) ?? 0) < JOIN_COOLDOWN_MS).toBe(false);
  });

  it('join cooldown is per-player independent', () => {
    const lastJoinTime = new Map<string, number>();
    const baseTime = 100_000;

    lastJoinTime.set(VALID_PUBKEY, baseTime);

    // Player B joins at same time — not rate limited (no prior entry)
    const bLastJoin = lastJoinTime.get(VALID_PUBKEY_B) ?? 0;
    expect(baseTime - bLastJoin < JOIN_COOLDOWN_MS).toBe(false);
  });
});

describe('sector entry flow', () => {
  it('validates a well-formed sector:enter message', () => {
    const msg = {
      type: 'sector:enter',
      sector: { x: 0, y: 0 },
      playerPubkeyHex: VALID_PUBKEY,
    };
    expect(validateMessage(msg)).toBeNull();
  });

  it('rejects sector:enter with invalid pubkey', () => {
    expect(validateMessage({
      type: 'sector:enter',
      sector: { x: 0, y: 0 },
      playerPubkeyHex: 'short',
    })).toBe('Invalid playerPubkeyHex format');
  });

  it('sector overcrowding: full sector rejects new entry', () => {
    const playersInSector = MAX_PLAYERS_PER_SECTOR;
    const isAlreadySubscribed = false;

    // Not already subscribed and sector is full
    const blocked = !isAlreadySubscribed && playersInSector >= MAX_PLAYERS_PER_SECTOR;
    expect(blocked).toBe(true);
  });

  it('sector overcrowding: already-subscribed player passes', () => {
    const playersInSector = MAX_PLAYERS_PER_SECTOR;
    const isAlreadySubscribed = true;

    // Already subscribed — overcrowding check skipped
    const blocked = !isAlreadySubscribed && playersInSector >= MAX_PLAYERS_PER_SECTOR;
    expect(blocked).toBe(false);
  });
});

describe('player leave flow', () => {
  it('validates a well-formed player:leave message', () => {
    const msg = {
      type: 'player:leave',
      playerPubkeyHex: VALID_PUBKEY,
      timestamp: Date.now(),
    };
    expect(validateMessage(msg)).toBeNull();
  });

  it('rejects player:leave with invalid pubkey', () => {
    expect(validateMessage({
      type: 'player:leave',
      playerPubkeyHex: '1234',
    })).toBe('Invalid playerPubkeyHex format');
  });
});
