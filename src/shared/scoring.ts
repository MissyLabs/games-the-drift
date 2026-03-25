/**
 * Score calculation for The Drift game.
 *
 * Scores are derived from a `ScoreInput` snapshot of a player's accumulated
 * statistics and weighted into the three sub-categories defined in PLAN.md:
 * territory, exploration, and cooperation.
 */

import type { PlayerScore } from './types.js';
import {
  SCORE_WEIGHT_TERRITORY,
  SCORE_WEIGHT_EXPLORATION,
  SCORE_WEIGHT_COOPERATION,
  SCORE_NODE_CLAIMED,
  SCORE_STRUCTURE_BUILT,
  SCORE_MAX_LEVEL_STRUCTURE,
  SCORE_FIRST_SECTOR,
  SCORE_UNIQUE_SECTOR,
  SCORE_ALLIANCE_FORMED,
  SCORE_CO_BUILD,
  SCORE_RESOURCE_TRANSFER,
} from './constants.js';

// ---------------------------------------------------------------------------
// Input type
// ---------------------------------------------------------------------------

/**
 * All statistics needed to compute a player's score at any point during or
 * after a session.  The host accumulates these counters in `PlayerState` and
 * snapshots them here for scoring.
 */
export interface ScoreInput {
  /** Hex-encoded Ed25519 public key that identifies the player. */
  pubkeyHex: string;

  /** Number of nodes the player currently owns. */
  nodesOwned: number;

  /** Total number of structure builds the player has completed. */
  structuresBuilt: number;

  /**
   * Number of structures that have reached the maximum level.
   * These earn a bonus on top of the base `SCORE_STRUCTURE_BUILT` points.
   */
  maxLevelStructures: number;

  /**
   * Number of times the player was the *first* explorer to enter any given
   * sector during the current session.
   */
  firstSectorEntries: number;

  /**
   * Total number of distinct sectors the player has visited at least once
   * (includes sectors where another player arrived first).
   */
  uniqueSectorsVisited: number;

  /**
   * Number of alliances the player has formed.
   * Reserved for post-MVP; should be `0` in the MVP build.
   */
  alliancesFormed: number;

  /**
   * Number of co-build actions the player has participated in.
   * Reserved for post-MVP; should be `0` in the MVP build.
   */
  coBuilds: number;

  /**
   * Number of resource transfers the player has sent to other players.
   * Reserved for post-MVP; should be `0` in the MVP build.
   */
  resourceTransfers: number;
}

// ---------------------------------------------------------------------------
// Score calculation
// ---------------------------------------------------------------------------

/**
 * Compute a `PlayerScore` from a `ScoreInput` snapshot.
 *
 * Sub-score formulae:
 * - **territory** = `nodesOwned * SCORE_NODE_CLAIMED`
 *                 + `structuresBuilt * SCORE_STRUCTURE_BUILT`
 *                 + `maxLevelStructures * SCORE_MAX_LEVEL_STRUCTURE`
 * - **exploration** = `firstSectorEntries * SCORE_FIRST_SECTOR`
 *                   + `uniqueSectorsVisited * SCORE_UNIQUE_SECTOR`
 * - **cooperation** = `alliancesFormed * SCORE_ALLIANCE_FORMED`
 *                   + `coBuilds * SCORE_CO_BUILD`
 *                   + `resourceTransfers * SCORE_RESOURCE_TRANSFER`
 * - **overall** = `territory * SCORE_WEIGHT_TERRITORY`
 *               + `exploration * SCORE_WEIGHT_EXPLORATION`
 *               + `cooperation * SCORE_WEIGHT_COOPERATION`
 *
 * @param input - Accumulated player statistics.
 * @returns Computed `PlayerScore` with all four fields populated.
 */
export function calculateScore(input: ScoreInput): PlayerScore {
  const territory =
    input.nodesOwned * SCORE_NODE_CLAIMED +
    input.structuresBuilt * SCORE_STRUCTURE_BUILT +
    input.maxLevelStructures * SCORE_MAX_LEVEL_STRUCTURE;

  const exploration =
    input.firstSectorEntries * SCORE_FIRST_SECTOR +
    input.uniqueSectorsVisited * SCORE_UNIQUE_SECTOR;

  const cooperation =
    input.alliancesFormed * SCORE_ALLIANCE_FORMED +
    input.coBuilds * SCORE_CO_BUILD +
    input.resourceTransfers * SCORE_RESOURCE_TRANSFER;

  const overall =
    territory * SCORE_WEIGHT_TERRITORY +
    exploration * SCORE_WEIGHT_EXPLORATION +
    cooperation * SCORE_WEIGHT_COOPERATION;

  return {
    pubkeyHex: input.pubkeyHex,
    territory,
    exploration,
    cooperation,
    overall,
  };
}
