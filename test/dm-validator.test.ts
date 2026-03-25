import { describe, it, expect } from 'vitest';
import { DmValidator } from '../src/host/dm-validator.js';
import { encodePayload } from '../src/shared/messages.js';

function makePayload(overrides: Record<string, unknown> = {}): Uint8Array {
  return encodePayload({
    type: 'sector:enter',
    sector: { x: 0, y: 0 },
    playerPubkeyHex: 'a'.repeat(64),
    timestamp: Date.now(),
    ...overrides,
  });
}

const SENDER = 'a'.repeat(64);

describe('DmValidator', () => {
  describe('validate', () => {
    it('accepts a valid message', async () => {
      const v = new DmValidator();
      const result = await v.validate(makePayload(), SENDER);
      expect(result.valid).toBe(true);
      expect(result.payload).toBeDefined();
      expect(result.payload!.type).toBe('sector:enter');
    });

    it('rejects duplicate messages', async () => {
      const v = new DmValidator();
      const bytes = makePayload();
      await v.validate(bytes, SENDER);
      const result = await v.validate(bytes, SENDER);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('duplicate');
    });

    it('accepts same logical content with different bytes', async () => {
      const v = new DmValidator();
      const bytes1 = makePayload({ nonce: 'aaa' });
      const bytes2 = makePayload({ nonce: 'bbb' });
      const r1 = await v.validate(bytes1, SENDER);
      const r2 = await v.validate(bytes2, SENDER);
      expect(r1.valid).toBe(true);
      expect(r2.valid).toBe(true);
    });

    it('rejects stale timestamps', async () => {
      const v = new DmValidator();
      const bytes = makePayload({ timestamp: Date.now() - 300_000 });
      const result = await v.validate(bytes, SENDER);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('timestamp');
    });

    it('rejects far-future timestamps', async () => {
      const v = new DmValidator();
      const bytes = makePayload({ timestamp: Date.now() + 60_000 });
      const result = await v.validate(bytes, SENDER);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('timestamp');
    });

    it('accepts messages without timestamps (backwards compat)', async () => {
      const v = new DmValidator();
      const bytes = encodePayload({ type: 'sector:enter', sector: { x: 0, y: 0 }, playerPubkeyHex: SENDER });
      const result = await v.validate(bytes, SENDER);
      expect(result.valid).toBe(true);
    });

    it('rejects malformed JSON', async () => {
      const v = new DmValidator();
      const bytes = new TextEncoder().encode('not json{');
      const result = await v.validate(bytes, SENDER);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('decode-error');
    });
  });

  describe('cooldown', () => {
    it('triggers cooldown after threshold invalid requests', async () => {
      const v = new DmValidator({ cooldownThreshold: 3, cooldownDurationMs: 100 });

      // Send 3 messages with stale timestamps to trigger cooldown
      for (let i = 0; i < 3; i++) {
        await v.validate(makePayload({ timestamp: 1, nonce: `n${i}` }), SENDER);
      }

      expect(v.isPlayerInCooldown(SENDER)).toBe(true);

      // Next valid message should be rejected due to cooldown
      const result = await v.validate(makePayload({ nonce: 'valid' }), SENDER);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('cooldown');
    });

    it('cooldown expires after duration', async () => {
      const v = new DmValidator({ cooldownThreshold: 1, cooldownDurationMs: 10 });

      await v.validate(makePayload({ timestamp: 1 }), SENDER);
      expect(v.isPlayerInCooldown(SENDER)).toBe(true);

      // Wait for cooldown to expire
      await new Promise(r => setTimeout(r, 15));
      expect(v.isPlayerInCooldown(SENDER)).toBe(false);
    });
  });

  describe('maintenance', () => {
    it('resetPerTick clears invalid request counters', async () => {
      const v = new DmValidator({ cooldownThreshold: 5 });

      // Accumulate 2 invalid requests
      await v.validate(makePayload({ timestamp: 1, nonce: 'a' }), SENDER);
      await v.validate(makePayload({ timestamp: 1, nonce: 'b' }), SENDER);

      // Reset counters
      v.resetPerTick();

      // 2 more shouldn't trigger cooldown (threshold is 5)
      await v.validate(makePayload({ timestamp: 1, nonce: 'c' }), SENDER);
      await v.validate(makePayload({ timestamp: 1, nonce: 'd' }), SENDER);
      expect(v.isPlayerInCooldown(SENDER)).toBe(false);
    });

    it('pruneStaleEntries cleans dedup cache and expired cooldowns', async () => {
      const v = new DmValidator({ cooldownThreshold: 1, cooldownDurationMs: 10 });

      // Add to dedup cache
      await v.validate(makePayload(), SENDER);
      expect(v.getDedupCacheSize()).toBe(1);

      // Trigger cooldown
      await v.validate(makePayload({ timestamp: 1, nonce: 'stale' }), SENDER);
      expect(v.getActiveCooldowns()).toBe(1);

      // Wait for cooldown to expire
      await new Promise(r => setTimeout(r, 15));
      v.pruneStaleEntries();
      expect(v.getActiveCooldowns()).toBe(0);
      // Dedup entries are recent so should still be there
      expect(v.getDedupCacheSize()).toBeGreaterThanOrEqual(1);
    });
  });
});
