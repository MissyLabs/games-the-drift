/**
 * ScoreManager -- encapsulates scoring state and computation for The Drift.
 *
 * Owns the per-player counters (co-builds, resource transfers) and the
 * first-sector-entrant tracking that together drive the scoring formula.
 * Keeps drift-host.ts focused on game lifecycle and DM handling.
 */

import type { PlayerState, PlayerScore, Alliance } from '../shared/types.js';
import { calculateScore, type ScoreInput } from '../shared/scoring.js';
import { SectorManager } from './sector-manager.js';

export class ScoreManager {
  /** Counter for co-builds per player (pubkey → count). */
  private readonly coBuildsCount: Map<string, number> = new Map();

  /** Counter for resource transfers per player (pubkey → count). */
  private readonly resourceTransfersCount: Map<string, number> = new Map();

  /**
   * Tracks `"pubkeyHex:sectorKey"` pairs — all players who visited each sector.
   * Used for persistence and scoring context.
   */
  private readonly firstSectorVisitors: Set<string> = new Set();

  /**
   * Maps sector key → pubkey of the first bot to enter that sector.
   * Used for +2 "first to enter" exploration scoring.
   */
  private readonly sectorFirstEntrant: Map<string, string> = new Map();

  // -- Co-builds --

  incrementCoBuilds(pubkey: string): void {
    this.coBuildsCount.set(pubkey, (this.coBuildsCount.get(pubkey) ?? 0) + 1);
  }

  getCoBuilds(pubkey: string): number {
    return this.coBuildsCount.get(pubkey) ?? 0;
  }

  getCoBuildsMap(): Map<string, number> {
    return this.coBuildsCount;
  }

  // -- Resource transfers --

  incrementResourceTransfers(pubkey: string): void {
    this.resourceTransfersCount.set(
      pubkey,
      (this.resourceTransfersCount.get(pubkey) ?? 0) + 1,
    );
  }

  getResourceTransfers(pubkey: string): number {
    return this.resourceTransfersCount.get(pubkey) ?? 0;
  }

  getResourceTransfersMap(): Map<string, number> {
    return this.resourceTransfersCount;
  }

  // -- First sector entrant tracking --

  /**
   * Record that a player has entered a sector. If they are the first player
   * in that sector, record them as the first entrant.
   * @returns true if this player is the first entrant in this sector
   */
  recordSectorEntry(pubkey: string, sectorKey: string): boolean {
    const key = `${pubkey}:${sectorKey}`;
    this.firstSectorVisitors.add(key);

    if (!this.sectorFirstEntrant.has(sectorKey)) {
      this.sectorFirstEntrant.set(sectorKey, pubkey);
      return true;
    }
    return false;
  }

  isFirstEntrant(pubkey: string, sectorKey: string): boolean {
    return this.sectorFirstEntrant.get(sectorKey) === pubkey;
  }

  getFirstSectorVisitors(): Set<string> {
    return this.firstSectorVisitors;
  }

  getSectorFirstEntrant(): Map<string, string> {
    return this.sectorFirstEntrant;
  }

  /** Count sectors where this player was the first entrant. */
  countFirstSectorEntries(pubkey: string): number {
    let count = 0;
    for (const first of this.sectorFirstEntrant.values()) {
      if (first === pubkey) count++;
    }
    return count;
  }

  // -- Score computation --

  /**
   * Build a ScoreInput for the given player and compute their score.
   */
  computeScore(
    pubkey: string,
    player: PlayerState,
    sectorManager: SectorManager,
    getAlliances: (pubkey: string) => Alliance[],
  ): PlayerScore {
    const owned = sectorManager.getOwnedNodes(pubkey);
    let structuresBuilt = 0;
    let maxLevelStructures = 0;
    for (const { node } of owned) {
      for (const s of node.structures) {
        if (s.buildProgress >= 100) {
          structuresBuilt++;
          if (s.level >= 3) maxLevelStructures++;
        }
      }
    }

    const alliancesFormed = getAlliances(pubkey).length;

    const input: ScoreInput = {
      pubkeyHex: pubkey,
      nodesOwned: owned.length,
      structuresBuilt,
      maxLevelStructures,
      firstSectorEntries: this.countFirstSectorEntries(pubkey),
      uniqueSectorsVisited: player.sectorsExplored.size,
      alliancesFormed,
      coBuilds: this.coBuildsCount.get(pubkey) ?? 0,
      resourceTransfers: this.resourceTransfersCount.get(pubkey) ?? 0,
    };

    return calculateScore(input);
  }

  // -- Cleanup --

  /**
   * Remove stale entries for players who are no longer registered.
   * @returns number of entries cleaned
   */
  cleanup(activePlayers: Map<string, PlayerState>): number {
    let cleaned = 0;
    for (const pubkey of this.coBuildsCount.keys()) {
      if (!activePlayers.has(pubkey)) {
        this.coBuildsCount.delete(pubkey);
        cleaned++;
      }
    }
    for (const pubkey of this.resourceTransfersCount.keys()) {
      if (!activePlayers.has(pubkey)) {
        this.resourceTransfersCount.delete(pubkey);
        cleaned++;
      }
    }
    return cleaned;
  }

  // -- Persistence support --

  /**
   * Restore state from a persistence snapshot.
   */
  restore(snapshot: {
    coBuildsCount?: Record<string, number>;
    resourceTransfersCount?: Record<string, number>;
    firstSectorVisitors?: string[];
    sectorFirstEntrant?: Record<string, string>;
  }): void {
    if (snapshot.coBuildsCount) {
      for (const [k, v] of Object.entries(snapshot.coBuildsCount)) {
        this.coBuildsCount.set(k, v);
      }
    }
    if (snapshot.resourceTransfersCount) {
      for (const [k, v] of Object.entries(snapshot.resourceTransfersCount)) {
        this.resourceTransfersCount.set(k, v);
      }
    }
    if (snapshot.firstSectorVisitors) {
      for (const key of snapshot.firstSectorVisitors) {
        this.firstSectorVisitors.add(key);
      }
    }
    if (snapshot.sectorFirstEntrant) {
      for (const [k, v] of Object.entries(snapshot.sectorFirstEntrant)) {
        this.sectorFirstEntrant.set(k, v);
      }
    }
  }
}
