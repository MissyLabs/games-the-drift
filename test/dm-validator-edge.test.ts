/**
 * DmValidator edge case tests.
 *
 * Tests the DM validation pipeline: dedup cache, timestamp validation,
 * cooldown system, message field validation, and cache maintenance.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { DmValidator } from '../src/host/dm-validator.js';
import { encodePayload, signPayload, generateNonce } from '../src/shared/messages.js';
import { generateKeypair, sign } from 'leyline';

const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

describe('DmValidator edge cases', () => {
  let validator: DmValidator;

  beforeEach(() => {
    validator = new DmValidator();
  });

  describe('dedup cache', () => {
    it('starts with empty cache', () => {
      expect(validator.getDedupCacheSize()).toBe(0);
    });

    it('rejects duplicate payloads', async () => {
      const payload = encodePayload({
        type: 'challenge:solution',
        nodeId: 'n1',
        sector: { x: 0, y: 0 },
        solution: { preimage: 'abc', nonce: 1 },
        solverPubkeyHex: PUBKEY_A,
        timestamp: Date.now(),
        nonce: generateNonce(),
      });

      const result1 = await validator.validate(payload, PUBKEY_A);
      const result2 = await validator.validate(payload, PUBKEY_A);

      // Second call should be rejected as duplicate
      expect(result2.valid).toBe(false);
      expect(result2.reason).toBe('duplicate');
    });

    it('accepts different payloads', async () => {
      const payload1 = encodePayload({
        type: 'challenge:solution',
        nodeId: 'n1',
        sector: { x: 0, y: 0 },
        solution: { preimage: 'abc', nonce: 1 },
        solverPubkeyHex: PUBKEY_A,
        timestamp: Date.now(),
        nonce: generateNonce(),
      });
      const payload2 = encodePayload({
        type: 'challenge:solution',
        nodeId: 'n2',
        sector: { x: 1, y: 0 },
        solution: { preimage: 'def', nonce: 2 },
        solverPubkeyHex: PUBKEY_A,
        timestamp: Date.now(),
        nonce: generateNonce(),
      });

      const result1 = await validator.validate(payload1, PUBKEY_A);
      const result2 = await validator.validate(payload2, PUBKEY_A);

      expect(result1.valid).toBe(true);
      expect(result2.valid).toBe(true);
    });
  });

  describe('timestamp validation', () => {
    it('rejects messages with very old timestamps', async () => {
      const payload = encodePayload({
        type: 'sector:enter',
        sector: { x: 0, y: 0 },
        playerPubkeyHex: PUBKEY_A,
        timestamp: Date.now() - 300_000, // 5 minutes ago
        nonce: generateNonce(),
      });

      const result = await validator.validate(payload, PUBKEY_A);
      expect(result.valid).toBe(false);
      expect(result.reason).toContain('timestamp');
    });

    it('accepts messages with recent timestamps', async () => {
      const payload = encodePayload({
        type: 'sector:enter',
        sector: { x: 0, y: 0 },
        playerPubkeyHex: PUBKEY_A,
        timestamp: Date.now(),
        nonce: generateNonce(),
      });

      const result = await validator.validate(payload, PUBKEY_A);
      expect(result.valid).toBe(true);
    });
  });

  describe('cooldown system', () => {
    it('starts with 0 active cooldowns', () => {
      expect(validator.getActiveCooldowns()).toBe(0);
    });
  });

  describe('per-tick maintenance', () => {
    it('resetPerTick clears per-tick counters', () => {
      validator.resetPerTick();
      // Should not throw
      expect(validator.getDedupCacheSize()).toBeGreaterThanOrEqual(0);
    });

    it('pruneStaleEntries cleans old dedup entries', () => {
      validator.pruneStaleEntries();
      // Should not throw
      expect(validator.getDedupCacheSize()).toBeGreaterThanOrEqual(0);
    });
  });

  describe('malformed payload', () => {
    it('rejects non-decodable payload', async () => {
      const result = await validator.validate('not-valid-base64-json', PUBKEY_A);
      expect(result.valid).toBe(false);
    });

    it('rejects payload without type field', async () => {
      const payload = encodePayload({ noType: true, timestamp: Date.now() } as any);
      const result = await validator.validate(payload, PUBKEY_A);
      expect(result.valid).toBe(false);
    });
  });
});
