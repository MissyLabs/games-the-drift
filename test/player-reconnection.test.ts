/**
 * Tests for DriftPlayer.attemptReconnect() reconnection logic.
 *
 * DriftPlayer composes a MagicNode internally. These tests access the node
 * via `getNode()` (public accessor) and internal state via casted fields to
 * inject mock behavior without starting a real network connection.
 *
 * The reconnect loop uses setTimeout-based delays (RECONNECT_DELAY_MS * attempt).
 * All timing is controlled with vi.useFakeTimers() so tests run synchronously.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DriftPlayer } from '../src/player/drift-player.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FAKE_HOST_PEER_ID = 'host-peer-1234567890abcdef';
const FAKE_HOST_PUBKEY = 'a'.repeat(64);

/** A minimal service discovery result that looks like a live host. */
function makeService(
  peerId = FAKE_HOST_PEER_ID,
  pubkey = FAKE_HOST_PUBKEY,
) {
  return { providerPeerId: peerId, providerPubkey: pubkey };
}

/**
 * Build a DriftPlayer with its MagicNode methods mocked so no real network
 * activity occurs. Returns both the player and the mocked node so individual
 * tests can override specific methods.
 */
function makePlayer() {
  const player = new DriftPlayer({ dataDir: `/tmp/test-player-${Date.now()}` });

  // Replace node methods with silent stubs so accidental calls do not throw.
  const node = player.getNode();
  vi.spyOn(node, 'discoverServices').mockResolvedValue([]);
  vi.spyOn(node, 'allowAgent').mockResolvedValue(undefined);
  vi.spyOn(node, 'broadcast').mockResolvedValue(undefined);
  vi.spyOn(node, 'getFingerprint').mockReturnValue('player-fingerprint-abc');
  vi.spyOn(node, 'getPublicKeyHex').mockReturnValue('b'.repeat(64));

  return { player, node };
}

/**
 * Advance fake timers and flush the microtask queue repeatedly until the
 * promise settles. Each call to `advanceTimersByTimeAsync` lets a pending
 * `setTimeout` resolve and then drains any resulting microtasks.
 *
 * @param promise   - the promise returned by `attemptReconnect()`
 * @param delaysMs  - ordered list of timer durations to advance through
 */
async function driveReconnect(
  promise: Promise<void>,
  delaysMs: number[],
): Promise<void> {
  for (const delay of delaysMs) {
    await vi.advanceTimersByTimeAsync(delay);
  }
  await promise;
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('DriftPlayer.attemptReconnect()', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // Guards
  // -------------------------------------------------------------------------

  describe('re-entry guard', () => {
    it('returns immediately when already reconnecting', async () => {
      const { player, node } = makePlayer();
      player.running = true;
      player.reconnecting = true;

      await player.attemptReconnect();

      // discoverServices should never be called if we returned early
      expect(node.discoverServices).not.toHaveBeenCalled();
    });

    it('does not change the reconnecting flag when already reconnecting', async () => {
      const { player } = makePlayer();
      player.running = true;
      player.reconnecting = true;

      await player.attemptReconnect();

      // Flag should remain true (set by the earlier caller, not us)
      expect(player.reconnecting).toBe(true);
    });
  });

  describe('not-running guard', () => {
    it('returns immediately when player is not running', async () => {
      const { player, node } = makePlayer();
      player.running = false;
      player.reconnecting = false;

      await player.attemptReconnect();

      expect(node.discoverServices).not.toHaveBeenCalled();
    });

    it('leaves reconnecting false when not running', async () => {
      const { player } = makePlayer();
      player.running = false;
      player.reconnecting = false;

      await player.attemptReconnect();

      expect(player.reconnecting).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Successful reconnect
  // -------------------------------------------------------------------------

  describe('successful reconnect on first attempt', () => {
    it('sets hostPeerId and hostPubkeyHex from discovery result', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      vi.mocked(node.discoverServices).mockResolvedValue([makeService()]);

      // Attempt 1: delay = 5000 * 1 = 5000 ms
      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000]);

      expect(player.hostPeerId).toBe(FAKE_HOST_PEER_ID);
      expect(player.hostPubkeyHex).toBe(FAKE_HOST_PUBKEY);
    });

    it('calls allowAgent with the host pubkey', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      vi.mocked(node.discoverServices).mockResolvedValue([makeService()]);

      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000]);

      expect(node.allowAgent).toHaveBeenCalledWith(FAKE_HOST_PUBKEY);
    });

    it('broadcasts a player:join after finding the host', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      vi.mocked(node.discoverServices).mockResolvedValue([makeService()]);

      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000]);

      expect(node.broadcast).toHaveBeenCalledOnce();
      const [tags, payloadBytes] = vi.mocked(node.broadcast).mock.calls[0];
      expect(tags).toContain('game:drift');
      // payload is a Uint8Array; verify it exists and has content
      expect(payloadBytes).toBeInstanceOf(Uint8Array);
      expect((payloadBytes as Uint8Array).length).toBeGreaterThan(0);
    });

    it('clears the reconnecting flag on success', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      vi.mocked(node.discoverServices).mockResolvedValue([makeService()]);

      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000]);

      expect(player.reconnecting).toBe(false);
    });

    it('resets the reconnect attempt counter to zero on success', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      // Pre-seed some failed attempts so we verify the reset path
      (player as any).reconnectAttempts = 2;

      vi.mocked(node.discoverServices).mockResolvedValue([makeService()]);

      // Attempt 3 delay = 5000 * 3 = 15000
      const promise = player.attemptReconnect();
      await driveReconnect(promise, [15_000]);

      expect((player as any).reconnectAttempts).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // Successful reconnect after prior failures
  // -------------------------------------------------------------------------

  describe('successful reconnect on subsequent attempt', () => {
    it('succeeds on the third attempt after two empty-service responses', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      // First two calls return no hosts; third returns a host
      vi.mocked(node.discoverServices)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([makeService()]);

      // Delays: attempt 1 = 5000, attempt 2 = 10000, attempt 3 = 15000
      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000, 10_000, 15_000]);

      expect(player.hostPeerId).toBe(FAKE_HOST_PEER_ID);
      expect(node.discoverServices).toHaveBeenCalledTimes(3);
    });

    it('resets attempt counter after eventual success', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      vi.mocked(node.discoverServices)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([makeService()]);

      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000, 10_000]);

      expect((player as any).reconnectAttempts).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // Max attempts exhaustion
  // -------------------------------------------------------------------------

  describe('max attempts exhaustion', () => {
    it('gives up after 5 failed attempts', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      vi.mocked(node.discoverServices).mockResolvedValue([]);

      // 5 attempts: 5000 + 10000 + 15000 + 20000 + 25000
      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000, 10_000, 15_000, 20_000, 25_000]);

      expect(node.discoverServices).toHaveBeenCalledTimes(5);
    });

    it('clears the reconnecting flag after max attempts', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      vi.mocked(node.discoverServices).mockResolvedValue([]);

      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000, 10_000, 15_000, 20_000, 25_000]);

      expect(player.reconnecting).toBe(false);
    });

    it('does not overwrite a previously found host after giving up', async () => {
      const { player, node } = makePlayer();
      player.running = true;
      player.hostPeerId = 'old-host-peer';

      vi.mocked(node.discoverServices).mockResolvedValue([]);

      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000, 10_000, 15_000, 20_000, 25_000]);

      // host info should be unchanged (no new host found)
      expect(player.hostPeerId).toBe('old-host-peer');
    });
  });

  // -------------------------------------------------------------------------
  // Running flag check inside the loop
  // -------------------------------------------------------------------------

  describe('running flag checked within the loop', () => {
    it('aborts the loop early when running is set to false mid-reconnect', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      // After the first delay resolves, mark the player as stopped
      vi.mocked(node.discoverServices).mockImplementation(async () => {
        player.running = false;
        return [];
      });

      // Only advance past attempt 1 delay; the loop should exit without
      // making a second discoverServices call
      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000]);

      expect(node.discoverServices).toHaveBeenCalledTimes(1);
      expect(player.reconnecting).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Service discovery edge cases
  // -------------------------------------------------------------------------

  describe('service discovery returning empty array', () => {
    it('does not update hostPeerId when no services are found', async () => {
      const { player, node } = makePlayer();
      player.running = true;
      player.hostPeerId = null;

      vi.mocked(node.discoverServices).mockResolvedValue([]);

      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000, 10_000, 15_000, 20_000, 25_000]);

      expect(player.hostPeerId).toBeNull();
    });

    it('does not call allowAgent or broadcast when no hosts are found', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      vi.mocked(node.discoverServices).mockResolvedValue([]);

      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000, 10_000, 15_000, 20_000, 25_000]);

      expect(node.allowAgent).not.toHaveBeenCalled();
      expect(node.broadcast).not.toHaveBeenCalled();
    });
  });

  describe('service discovery throwing errors', () => {
    it('survives a discoverServices rejection and continues to next attempt', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      vi.mocked(node.discoverServices)
        .mockRejectedValueOnce(new Error('Network timeout'))
        .mockResolvedValue([makeService()]);

      // Attempt 1 fails (error caught), attempt 2 succeeds
      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000, 10_000]);

      expect(player.hostPeerId).toBe(FAKE_HOST_PEER_ID);
    });

    it('exhausts all attempts gracefully when every call throws', async () => {
      const { player, node } = makePlayer();
      player.running = true;

      vi.mocked(node.discoverServices).mockRejectedValue(new Error('DNS failure'));

      const promise = player.attemptReconnect();
      await driveReconnect(promise, [5_000, 10_000, 15_000, 20_000, 25_000]);

      // All 5 calls threw; reconnecting must be cleared, player not crashed
      expect(node.discoverServices).toHaveBeenCalledTimes(5);
      expect(player.reconnecting).toBe(false);
    });
  });
});
