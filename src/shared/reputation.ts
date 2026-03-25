/**
 * Cross-game reputation computer for The Drift.
 *
 * Derives a player's Drift reputation from shared ledger entries, following
 * the specification in docs/03-cross-game-systems.md §1.2.6.  This allows
 * any node on the Leyline network to independently compute reputation by
 * replaying the relevant ledger entries.
 *
 * Reputation is deterministic: the same set of entries in the same order
 * always produces the same score.
 */

import type { LedgerEntry, PlayerScore } from './types.js';
import {
  SCORE_NODE_CLAIMED,
  SCORE_STRUCTURE_BUILT,
  SCORE_MAX_LEVEL_STRUCTURE,
  SCORE_FIRST_SECTOR,
  SCORE_UNIQUE_SECTOR,
  SCORE_ALLIANCE_FORMED,
  SCORE_CO_BUILD,
  SCORE_RESOURCE_TRANSFER,
  SCORE_WEIGHT_TERRITORY,
  SCORE_WEIGHT_EXPLORATION,
  SCORE_WEIGHT_COOPERATION,
  MAX_STRUCTURE_LEVEL,
} from './constants.js';

// ---------------------------------------------------------------------------
// Per-player accumulator
// ---------------------------------------------------------------------------

interface PlayerAccumulator {
  claims: number;
  structures: number;
  maxLevelStructures: number;
  decayedStructures: number;
  sectorsClaimed: Set<string>;
  firstSectorEntries: number;
  alliancesFormed: number;
  coBuilds: number;
  resourceTransfers: number;
}

function emptyAccumulator(): PlayerAccumulator {
  return {
    claims: 0,
    structures: 0,
    maxLevelStructures: 0,
    decayedStructures: 0,
    sectorsClaimed: new Set(),
    firstSectorEntries: 0,
    alliancesFormed: 0,
    coBuilds: 0,
    resourceTransfers: 0,
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Compute Drift reputation scores for all players from a sequence of ledger
 * entries.  Entries should be in chronological order (as they appear in the
 * shared ledger hash chain).
 *
 * @param entries - All `drift:*` ledger entries, in order.
 * @returns Map of pubkeyHex to PlayerScore.
 */
export function computeReputationFromLedger(
  entries: LedgerEntry[],
): Map<string, PlayerScore> {
  const accumulators = new Map<string, PlayerAccumulator>();
  const sectorFirstClaimer = new Map<string, string>();

  const getAcc = (pubkey: string): PlayerAccumulator => {
    let acc = accumulators.get(pubkey);
    if (!acc) {
      acc = emptyAccumulator();
      accumulators.set(pubkey, acc);
    }
    return acc;
  };

  for (const entry of entries) {
    const d = entry.data;

    switch (entry.type) {
      case 'drift:claim': {
        const owner = d.owner as string;
        const sector = d.sector as { x: number; y: number };
        const sectorKey = `${sector.x},${sector.y}`;
        const acc = getAcc(owner);

        acc.claims++;
        acc.sectorsClaimed.add(sectorKey);

        // First-to-enter bonus
        if (!sectorFirstClaimer.has(sectorKey)) {
          sectorFirstClaimer.set(sectorKey, owner);
          acc.firstSectorEntries++;
        }
        break;
      }

      case 'drift:build': {
        const builder = d.builder as string | undefined;
        const crafter = d.crafter as string | undefined;
        const action = d.action as string | undefined;

        if (action === 'craft') break; // Crafts don't count as structures

        if (builder) {
          const acc = getAcc(builder);
          acc.structures++;

          const level = d.level as number | undefined;
          if (level !== undefined && level >= MAX_STRUCTURE_LEVEL) {
            acc.maxLevelStructures++;
          }

          const isUpgrade = d.isUpgrade as boolean | undefined;
          if (isUpgrade) {
            // Co-build detection: if the builder is in an alliance, this
            // could be a co-build.  For now, count all builds.  A more
            // precise count would cross-reference alliance membership.
          }
        }
        break;
      }

      case 'drift:alliance': {
        const members = d.members as string[] | undefined;
        if (members) {
          for (const member of members) {
            getAcc(member).alliancesFormed++;
          }
        }
        break;
      }

      case 'drift:transfer': {
        const sender = d.sender as string;
        if (sender) {
          getAcc(sender).resourceTransfers++;
        }
        break;
      }

      case 'drift:decay': {
        const formerOwner = d.formerOwner as string;
        if (formerOwner) {
          getAcc(formerOwner).decayedStructures++;
        }
        break;
      }

      // drift:session-summary is informational; reputation is derived from
      // the individual event entries, not summaries.
      default:
        break;
    }
  }

  // Convert accumulators to PlayerScore
  const scores = new Map<string, PlayerScore>();

  for (const [pubkey, acc] of accumulators) {
    const territory =
      acc.claims * SCORE_NODE_CLAIMED +
      Math.max(0, acc.structures - acc.decayedStructures) * SCORE_STRUCTURE_BUILT +
      acc.maxLevelStructures * SCORE_MAX_LEVEL_STRUCTURE;

    const exploration =
      acc.firstSectorEntries * SCORE_FIRST_SECTOR +
      acc.sectorsClaimed.size * SCORE_UNIQUE_SECTOR;

    const cooperation =
      acc.alliancesFormed * SCORE_ALLIANCE_FORMED +
      acc.coBuilds * SCORE_CO_BUILD +
      acc.resourceTransfers * SCORE_RESOURCE_TRANSFER;

    const overall =
      territory * SCORE_WEIGHT_TERRITORY +
      exploration * SCORE_WEIGHT_EXPLORATION +
      cooperation * SCORE_WEIGHT_COOPERATION;

    scores.set(pubkey, {
      pubkeyHex: pubkey,
      territory,
      exploration,
      cooperation,
      overall,
    });
  }

  return scores;
}

/**
 * Compute Drift reputation for a single player from ledger entries.
 *
 * @param entries - All `drift:*` ledger entries, in order.
 * @param pubkeyHex - The player's public key.
 * @returns PlayerScore, or undefined if the player has no entries.
 */
export function computePlayerReputation(
  entries: LedgerEntry[],
  pubkeyHex: string,
): PlayerScore | undefined {
  return computeReputationFromLedger(entries).get(pubkeyHex);
}
