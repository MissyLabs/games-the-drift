/**
 * DM Validation Pipeline
 *
 * Extracted from DriftHost to keep the main class focused on game logic.
 * Handles replay protection, timestamp validation, signature verification,
 * rate limiting (cooldowns), and message field validation.
 */

import { createHash } from 'crypto';
import { hexToPublicKey } from 'leyline';
import { MESSAGE_MAX_AGE_MS, DEDUP_CACHE_SIZE } from '../shared/constants.js';
import { verifyPayload, validateMessage, decodePayload } from '../shared/messages.js';

/** Result of validating a DM envelope payload. */
export interface ValidationResult {
  valid: boolean;
  /** The decoded payload (only present when valid=true). */
  payload?: Record<string, unknown> & { type: string; timestamp?: number; signature?: string };
  /** Human-readable rejection reason (only present when valid=false). */
  reason?: string;
}

/** Configuration for the validator thresholds. */
export interface ValidatorConfig {
  /** Number of invalid requests before cooldown is triggered. */
  cooldownThreshold: number;
  /** Duration of cooldown in milliseconds. */
  cooldownDurationMs: number;
}

const DEFAULT_CONFIG: ValidatorConfig = {
  cooldownThreshold: 10,
  cooldownDurationMs: 30_000,
};

/**
 * Message types that require application-level Ed25519 signature verification.
 */
const SIGNED_TYPES = new Set([
  'challenge:solution',
  'build:request',
  'upgrade:request',
  'alliance:accept',
  'alliance:leave',
  'resource:transfer',
  'craft:request',
]);

/**
 * Stateful DM validation pipeline.
 *
 * Maintains dedup cache, cooldown timers, and per-tick invalid request
 * counters. Call {@link resetPerTick} each game tick and
 * {@link pruneStaleEntries} periodically to bound memory.
 */
export class DmValidator {
  private readonly config: ValidatorConfig;

  /** Dedup cache: message content hash → timestamp of first receipt. */
  private readonly dedupCache: Map<string, number> = new Map();

  /** Per-tick invalid request counter: pubkey → count. */
  private readonly invalidRequestCounts: Map<string, number> = new Map();

  /** Cooldowns: pubkey → timestamp when cooldown expires. */
  private readonly cooldowns: Map<string, number> = new Map();

  constructor(config: Partial<ValidatorConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  // -------------------------------------------------------------------------
  // Public: full validation pipeline
  // -------------------------------------------------------------------------

  /**
   * Run the full validation pipeline on an incoming DM payload.
   *
   * Checks in order:
   *  1. Replay protection (dedup cache)
   *  2. Decode payload
   *  3. Rate limiting (cooldown check)
   *  4. Timestamp validation
   *  5. Application-level signature verification
   *  6. Message field validation
   *
   * On failure, the appropriate side effects (tracking invalid requests,
   * triggering cooldowns) are applied automatically.
   */
  async validate(
    payloadBytes: Uint8Array,
    senderPubkeyHex: string,
  ): Promise<ValidationResult> {
    // 1. Replay protection
    if (this.isDuplicate(payloadBytes)) {
      return { valid: false, reason: 'duplicate' };
    }

    // 2. Decode
    let payload: Record<string, unknown> & { type: string; timestamp?: number; signature?: string };
    try {
      payload = decodePayload<{ type: string; timestamp?: number; signature?: string }>(payloadBytes);
    } catch {
      return { valid: false, reason: 'decode-error' };
    }

    // 3. Rate limiting
    if (this.isInCooldown(senderPubkeyHex)) {
      return { valid: false, reason: 'cooldown' };
    }

    // 4. Timestamp validation
    if (!this.isTimestampValid(payload.timestamp)) {
      this.trackInvalidRequest(senderPubkeyHex);
      return { valid: false, reason: 'timestamp' };
    }

    // 5. Application-level signature verification for signed types
    if (SIGNED_TYPES.has(payload.type) && payload.signature) {
      const sigValid = await this.verifySignature(payload, senderPubkeyHex);
      if (!sigValid) {
        this.trackInvalidRequest(senderPubkeyHex);
        return { valid: false, reason: 'signature' };
      }
    }

    // 6. Field validation
    const fieldError = validateMessage(payload);
    if (fieldError) {
      this.trackInvalidRequest(senderPubkeyHex);
      return { valid: false, reason: `field: ${fieldError}` };
    }

    return { valid: true, payload };
  }

  // -------------------------------------------------------------------------
  // Public: per-tick maintenance
  // -------------------------------------------------------------------------

  /** Reset per-tick counters. Call at the start of each game tick. */
  resetPerTick(): void {
    this.invalidRequestCounts.clear();
  }

  /** Prune stale dedup cache entries and expired cooldowns. */
  pruneStaleEntries(): void {
    const now = Date.now();
    const cutoff = now - MESSAGE_MAX_AGE_MS;

    for (const [key, ts] of this.dedupCache) {
      if (ts < cutoff) this.dedupCache.delete(key);
    }

    for (const [key, expiresAt] of this.cooldowns) {
      if (now >= expiresAt) this.cooldowns.delete(key);
    }
  }

  // -------------------------------------------------------------------------
  // Public: accessors for stats / testing
  // -------------------------------------------------------------------------

  getDedupCacheSize(): number {
    return this.dedupCache.size;
  }

  getActiveCooldowns(): number {
    return this.cooldowns.size;
  }

  isPlayerInCooldown(pubkey: string): boolean {
    return this.isInCooldown(pubkey);
  }

  // -------------------------------------------------------------------------
  // Private: individual checks
  // -------------------------------------------------------------------------

  private isDuplicate(payloadBytes: Uint8Array): boolean {
    const hash = createHash('sha256').update(payloadBytes).digest('hex');
    if (this.dedupCache.has(hash)) return true;
    this.dedupCache.set(hash, Date.now());

    if (this.dedupCache.size > DEDUP_CACHE_SIZE) {
      const cutoff = Date.now() - MESSAGE_MAX_AGE_MS;
      for (const [key, ts] of this.dedupCache) {
        if (ts < cutoff) this.dedupCache.delete(key);
      }
    }
    return false;
  }

  private isInCooldown(pubkey: string): boolean {
    const expiresAt = this.cooldowns.get(pubkey);
    if (expiresAt === undefined) return false;
    if (Date.now() >= expiresAt) {
      this.cooldowns.delete(pubkey);
      return false;
    }
    return true;
  }

  private isTimestampValid(timestamp: number | undefined): boolean {
    if (timestamp === undefined) return true;
    const now = Date.now();
    const age = now - timestamp;
    return age <= MESSAGE_MAX_AGE_MS && age >= -30_000;
  }

  private async verifySignature(
    payload: Record<string, unknown>,
    senderPubkeyHex: string,
  ): Promise<boolean> {
    const signature = payload['signature'] as string | undefined;
    if (!signature) return true;
    try {
      const pubkeyBytes = hexToPublicKey(senderPubkeyHex);
      return await verifyPayload(payload, signature, pubkeyBytes);
    } catch {
      return false;
    }
  }

  private trackInvalidRequest(pubkey: string): void {
    const count = (this.invalidRequestCounts.get(pubkey) ?? 0) + 1;
    this.invalidRequestCounts.set(pubkey, count);
    if (count >= this.config.cooldownThreshold && !this.cooldowns.has(pubkey)) {
      this.cooldowns.set(pubkey, Date.now() + this.config.cooldownDurationMs);
    }
  }
}
