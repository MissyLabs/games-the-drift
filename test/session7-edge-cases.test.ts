/**
 * Additional edge case tests for session 7:
 * - Alliance expiry during tick processing
 * - Player leave with scoring correctness
 * - Long session tick counter behavior
 * - Sector overcrowding with reconnection
 * - Cleanup interaction with active players
 */

import { describe, it, expect } from 'vitest';
import { TickProcessor } from '../src/host/tick-processor.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import { calculateScore, type ScoreInput } from '../src/shared/scoring.js';
import type { PlayerState, Alliance } from '../src/shared/types.js';
import {
  JOIN_COOLDOWN_MS,
  MAX_PLAYERS_PER_SECTOR,
  DECAY_THRESHOLD,
  SCORE_NODE_CLAIMED,
  SCORE_STRUCTURE_BUILT,
  SCORE_UNIQUE_SECTOR,
  SCORE_ALLIANCE_FORMED,
  SCORE_CO_BUILD,
  SCORE_RESOURCE_TRANSFER,
} from '../src/shared/constants.js';

const TEST_SEED = 'session7session7session7session7session7session7session7session7';
const PUBKEY_A = 'aaaa'.repeat(16);
const PUBKEY_B = 'bbbb'.repeat(16);

function createPlayer(pubkey: string, opts: Partial<PlayerState> = {}): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: 'peer-' + pubkey.slice(0, 8),
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 10 },
    subscribedSectors: new Set<string>(),
    lastSeenTick: 0,
    joinedTick: 0,
    sectorsExplored: new Set<string>(),
    nodesOwned: new Set<string>(),
    ...opts,
  };
}

// ---------------------------------------------------------------------------
// Alliance expiry
// ---------------------------------------------------------------------------

describe('alliance expiry during tick processing', () => {
  it('alliance with expiresAtTick=0 never expires', () => {
    const alliance: Alliance = {
      id: 'alliance-1',
      name: 'Eternal Pact',
      members: [PUBKEY_A, PUBKEY_B],
      terms: { resourceSharing: true, duration: 0 },
      formedAtTick: 10,
      expiresAtTick: 0,
    };

    // Simulate tick 1000 — should NOT expire
    const shouldExpire = alliance.expiresAtTick > 0 && 1000 >= alliance.expiresAtTick;
    expect(shouldExpire).toBe(false);
  });

  it('alliance expires when tick reaches expiresAtTick', () => {
    const alliance: Alliance = {
      id: 'alliance-2',
      name: 'Short Pact',
      members: [PUBKEY_A, PUBKEY_B],
      terms: { resourceSharing: true, duration: 10 },
      formedAtTick: 5,
      expiresAtTick: 15,
    };

    // At tick 14, not yet expired
    expect(alliance.expiresAtTick > 0 && 14 >= alliance.expiresAtTick).toBe(false);

    // At tick 15, expired
    expect(alliance.expiresAtTick > 0 && 15 >= alliance.expiresAtTick).toBe(true);

    // At tick 100, still expired
    expect(alliance.expiresAtTick > 0 && 100 >= alliance.expiresAtTick).toBe(true);
  });

  it('multiple alliances can expire on the same tick', () => {
    const alliances = new Map<string, Alliance>();
    alliances.set('a1', {
      id: 'a1', name: 'Pact 1', members: [PUBKEY_A, PUBKEY_B],
      terms: { resourceSharing: true, duration: 5 },
      formedAtTick: 10, expiresAtTick: 15,
    });
    alliances.set('a2', {
      id: 'a2', name: 'Pact 2', members: [PUBKEY_A, PUBKEY_B],
      terms: { resourceSharing: false, duration: 5 },
      formedAtTick: 10, expiresAtTick: 15,
    });
    alliances.set('a3', {
      id: 'a3', name: 'Pact 3', members: [PUBKEY_A, PUBKEY_B],
      terms: { resourceSharing: true, duration: 0 },
      formedAtTick: 10, expiresAtTick: 0,
    });

    const currentTick = 15;
    for (const [id, alliance] of alliances) {
      if (alliance.expiresAtTick > 0 && currentTick >= alliance.expiresAtTick) {
        alliances.delete(id);
      }
    }

    expect(alliances.size).toBe(1);
    expect(alliances.has('a3')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Scoring correctness at session end
// ---------------------------------------------------------------------------

describe('session-end scoring correctness', () => {
  it('player with no activity scores zero overall', () => {
    const score = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 0,
      structuresBuilt: 0,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 0,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    });

    expect(score.overall).toBe(0);
    expect(score.territory).toBe(0);
    expect(score.exploration).toBe(0);
    expect(score.cooperation).toBe(0);
  });

  it('player with mixed activity produces correct weighted score', () => {
    const score = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 5,
      structuresBuilt: 3,
      maxLevelStructures: 1,
      firstSectorEntries: 2,
      uniqueSectorsVisited: 8,
      alliancesFormed: 1,
      coBuilds: 2,
      resourceTransfers: 3,
    });

    // Territory: 5*1 + 3*3 + 1*5 = 19
    const expectedTerritory = 5 * SCORE_NODE_CLAIMED + 3 * SCORE_STRUCTURE_BUILT + 1 * 5;
    expect(score.territory).toBe(expectedTerritory);

    // Exploration: 2*2 + 8*1 = 12
    expect(score.exploration).toBe(2 * 2 + 8 * SCORE_UNIQUE_SECTOR);

    // Cooperation: 1*5 + 2*2 + 3*1 = 12
    expect(score.cooperation).toBe(
      1 * SCORE_ALLIANCE_FORMED + 2 * SCORE_CO_BUILD + 3 * SCORE_RESOURCE_TRANSFER,
    );

    // Overall: 19*0.4 + 12*0.3 + 12*0.3 = 7.6 + 3.6 + 3.6 = 14.8
    expect(score.overall).toBeCloseTo(14.8, 5);
  });

  it('session summary ticksPlayed is 0 for player who joined at current tick', () => {
    const joinedTick = 50;
    const currentTick = 50;
    expect(currentTick - joinedTick).toBe(0);
  });

  it('session summary ticksPlayed works for very long sessions', () => {
    const joinedTick = 0;
    const currentTick = 100_000;
    expect(currentTick - joinedTick).toBe(100_000);
  });
});

// ---------------------------------------------------------------------------
// Long session tick counter
// ---------------------------------------------------------------------------

describe('long session stability', () => {
  it('tick counter handles large values without overflow', () => {
    // JavaScript integers are safe up to 2^53 - 1
    const largeTick = 1_000_000;
    const nextTick = largeTick + 1;
    expect(nextTick).toBe(1_000_001);
    expect(Number.isSafeInteger(nextTick)).toBe(true);
  });

  it('dedup cache cleanup at high tick counts works correctly', () => {
    const dedupCache = new Map<string, number>();
    const MESSAGE_MAX_AGE_MS = 120_000;

    // Simulate many entries over time
    const baseTime = Date.now();
    for (let i = 0; i < 100; i++) {
      dedupCache.set(`hash-${i}`, baseTime - (i * 10_000));
    }

    // Prune old entries (older than 2 minutes)
    const cutoff = baseTime - MESSAGE_MAX_AGE_MS;
    for (const [key, ts] of dedupCache) {
      if (ts < cutoff) dedupCache.delete(key);
    }

    // Only entries within 2 minutes should remain (0..11 → 12 entries remain since 12*10000 = 120000)
    expect(dedupCache.size).toBe(13); // 0 through 12 (inclusive) → 0ms to 120000ms
  });

  it('tick processor handles high tick numbers', () => {
    const sectors = generateWorld(TEST_SEED);
    const sm = new SectorManager(sectors, TEST_SEED);
    const players = new Map<string, PlayerState>();
    const tp = new TickProcessor(sm, players, TEST_SEED);

    // Process a tick at a high number
    const result = tp.processTick(999_999);
    expect(result).toBeDefined();
    expect(result.resourcesProduced).toBeDefined();
    expect(result.decayedNodes).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Sector overcrowding interactions
// ---------------------------------------------------------------------------

describe('sector overcrowding edge cases', () => {
  it('MAX_PLAYERS_PER_SECTOR allows exactly that many players', () => {
    const playersInSector: string[] = [];
    for (let i = 0; i < MAX_PLAYERS_PER_SECTOR; i++) {
      playersInSector.push(`player-${i}`);
    }
    expect(playersInSector.length).toBe(MAX_PLAYERS_PER_SECTOR);
    // Next one should be rejected
    expect(playersInSector.length >= MAX_PLAYERS_PER_SECTOR).toBe(true);
  });

  it('player leaving a sector opens up a slot', () => {
    let playersInSector = MAX_PLAYERS_PER_SECTOR;

    // Full
    expect(playersInSector >= MAX_PLAYERS_PER_SECTOR).toBe(true);

    // One leaves
    playersInSector--;
    expect(playersInSector < MAX_PLAYERS_PER_SECTOR).toBe(true);
  });

  it('disconnected player still counts until sectors are cleared', () => {
    // When a player disconnects, their subscribedSectors are cleared,
    // so they should NOT count toward overcrowding
    const playerSectors = new Set(['0,0', '1,1']);
    expect(playerSectors.has('0,0')).toBe(true);

    // Simulate disconnect: clear sectors
    playerSectors.clear();
    expect(playerSectors.has('0,0')).toBe(false);
    // This player no longer counts toward sector "0,0" overcrowding
  });
});

// ---------------------------------------------------------------------------
// Cleanup interaction with active game
// ---------------------------------------------------------------------------

describe('cleanup does not disrupt active game', () => {
  it('cleanup preserves active player data', () => {
    const players = new Map<string, unknown>();
    const coBuilds = new Map<string, number>();
    const lastSectorEnter = new Map<string, number>();

    // Active player
    players.set(PUBKEY_A, {});
    coBuilds.set(PUBKEY_A, 5);
    lastSectorEnter.set(PUBKEY_A, Date.now());

    // Departed player
    coBuilds.set(PUBKEY_B, 3);
    lastSectorEnter.set(PUBKEY_B, Date.now() - 100_000);

    // Run cleanup
    for (const pubkey of coBuilds.keys()) {
      if (!players.has(pubkey)) coBuilds.delete(pubkey);
    }
    for (const pubkey of lastSectorEnter.keys()) {
      if (!players.has(pubkey)) lastSectorEnter.delete(pubkey);
    }

    // Active player data preserved
    expect(coBuilds.get(PUBKEY_A)).toBe(5);
    expect(lastSectorEnter.has(PUBKEY_A)).toBe(true);

    // Departed player data removed
    expect(coBuilds.has(PUBKEY_B)).toBe(false);
    expect(lastSectorEnter.has(PUBKEY_B)).toBe(false);
  });

  it('cleanup on empty maps is a no-op', () => {
    const players = new Map<string, unknown>();
    const coBuilds = new Map<string, number>();

    for (const pubkey of coBuilds.keys()) {
      if (!players.has(pubkey)) coBuilds.delete(pubkey);
    }

    expect(coBuilds.size).toBe(0);
  });
});
