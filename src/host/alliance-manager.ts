/**
 * Alliance Manager
 *
 * Extracted from DriftHost to isolate alliance lifecycle logic:
 * formation, leaving, expiry, and per-player queries.
 */

import { randomBytes } from 'crypto';
import type { Alliance, AllianceTerms, PlayerState } from '../shared/types.js';
import { MAX_ALLIANCES_PER_PLAYER } from '../shared/constants.js';

/** Result of attempting to form an alliance. */
export interface AllianceFormResult {
  success: boolean;
  alliance?: Alliance;
  error?: string;
}

/**
 * Manages the full lifecycle of alliances: creation, membership changes,
 * expiry, and queries.
 */
export class AllianceManager {
  private readonly alliances: Map<string, Alliance>;

  constructor(alliances?: Map<string, Alliance>) {
    this.alliances = alliances ?? new Map();
  }

  // -------------------------------------------------------------------------
  // Formation
  // -------------------------------------------------------------------------

  /**
   * Form a new alliance between proposer and accepter.
   * Returns an error if either player is already at max alliances or
   * if they are already allied.
   */
  formAlliance(
    proposer: string,
    accepter: string,
    name: string,
    terms: AllianceTerms,
    currentTick: number,
  ): AllianceFormResult {
    // Prevent self-alliance
    if (proposer === accepter) {
      return { success: false, error: 'Cannot form alliance with yourself' };
    }

    // Check existing
    const existing = this.findAllianceBetween(proposer, accepter);
    if (existing) {
      return { success: false, error: `Already allied in "${existing.name}"` };
    }

    // Check limits
    if (this.getPlayerAlliances(proposer).length >= MAX_ALLIANCES_PER_PLAYER) {
      return { success: false, error: 'Proposer at max alliances' };
    }
    if (this.getPlayerAlliances(accepter).length >= MAX_ALLIANCES_PER_PLAYER) {
      return { success: false, error: 'Accepter at max alliances' };
    }

    const allianceId = `alliance-${Date.now()}-${randomBytes(4).toString('hex')}`;
    const alliance: Alliance = {
      id: allianceId,
      name,
      members: [proposer, accepter],
      terms,
      formedAtTick: currentTick,
      expiresAtTick: terms.duration > 0 ? currentTick + terms.duration : 0,
    };

    this.alliances.set(allianceId, alliance);
    return { success: true, alliance };
  }

  // -------------------------------------------------------------------------
  // Leaving
  // -------------------------------------------------------------------------

  /**
   * Remove a player from an alliance by name.
   * If only one member remains, the alliance is dissolved.
   * Returns the alliance (possibly dissolved) or null if not found.
   */
  leaveAlliance(
    playerPubkey: string,
    allianceName: string,
  ): { alliance: Alliance; dissolved: boolean } | null {
    const alliance = [...this.alliances.values()].find(
      a => a.name === allianceName && a.members.includes(playerPubkey),
    );
    if (!alliance) return null;

    alliance.members = alliance.members.filter(m => m !== playerPubkey);

    if (alliance.members.length <= 1) {
      this.alliances.delete(alliance.id);
      return { alliance, dissolved: true };
    }

    return { alliance, dissolved: false };
  }

  // -------------------------------------------------------------------------
  // Expiry
  // -------------------------------------------------------------------------

  /**
   * Expire alliances whose expiresAtTick has been reached.
   * Returns the list of expired alliance names.
   */
  expireAlliances(currentTick: number): string[] {
    const expired: string[] = [];
    for (const [id, alliance] of this.alliances) {
      if (alliance.expiresAtTick > 0 && currentTick >= alliance.expiresAtTick) {
        this.alliances.delete(id);
        expired.push(alliance.name);
      }
    }
    return expired;
  }

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  /** Get all alliances a player belongs to. */
  getPlayerAlliances(pubkey: string): Alliance[] {
    return [...this.alliances.values()].filter(a => a.members.includes(pubkey));
  }

  /** Check if two players share an alliance. */
  areAllied(pubkeyA: string, pubkeyB: string): boolean {
    return this.findAllianceBetween(pubkeyA, pubkeyB) !== undefined;
  }

  /** Get the underlying alliances map (for persistence / stats). */
  getAll(): Map<string, Alliance> {
    return this.alliances;
  }

  get size(): number {
    return this.alliances.size;
  }

  /** Set an alliance directly (for snapshot restoration). */
  set(id: string, alliance: Alliance): void {
    this.alliances.set(id, alliance);
  }

  // -------------------------------------------------------------------------
  // Private
  // -------------------------------------------------------------------------

  private findAllianceBetween(a: string, b: string): Alliance | undefined {
    return [...this.alliances.values()].find(
      al => al.members.includes(a) && al.members.includes(b),
    );
  }
}
