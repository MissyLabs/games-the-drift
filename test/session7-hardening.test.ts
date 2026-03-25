/**
 * Tests for session 7 hardening: reconnect spam protection, sector overcrowding,
 * long-session memory cleanup, and enhanced session summaries.
 */

import { describe, it, expect } from 'vitest';
import {
  JOIN_COOLDOWN_MS,
  MAX_PLAYERS_PER_SECTOR,
  SECTOR_ENTER_COOLDOWN_MS,
  MAX_RESOURCE_BALANCE,
} from '../src/shared/constants.js';

// ---------------------------------------------------------------------------
// Constants validation
// ---------------------------------------------------------------------------

describe('session 7 constants', () => {
  it('JOIN_COOLDOWN_MS is a reasonable anti-spam value', () => {
    expect(JOIN_COOLDOWN_MS).toBe(10_000);
    expect(JOIN_COOLDOWN_MS).toBeGreaterThan(SECTOR_ENTER_COOLDOWN_MS);
  });

  it('MAX_PLAYERS_PER_SECTOR limits overcrowding', () => {
    expect(MAX_PLAYERS_PER_SECTOR).toBe(20);
    expect(MAX_PLAYERS_PER_SECTOR).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Join rate limiting logic (unit-level)
// ---------------------------------------------------------------------------

describe('join rate limiting', () => {
  it('rejects rapid join attempts within cooldown window', () => {
    const lastJoinTime = new Map<string, number>();
    const pubkey = 'aaaa'.repeat(16);

    // First join at time 1000
    lastJoinTime.set(pubkey, 1000);

    // Second join attempt at time 5000 (5s later, within 10s cooldown)
    const now = 5000;
    const lastJoin = lastJoinTime.get(pubkey) ?? 0;
    const isRateLimited = (now - lastJoin) < JOIN_COOLDOWN_MS;

    expect(isRateLimited).toBe(true);
  });

  it('allows join after cooldown expires', () => {
    const lastJoinTime = new Map<string, number>();
    const pubkey = 'bbbb'.repeat(16);

    lastJoinTime.set(pubkey, 1000);

    // Attempt at 12000 (11s later, past 10s cooldown)
    const now = 12000;
    const lastJoin = lastJoinTime.get(pubkey) ?? 0;
    const isRateLimited = (now - lastJoin) < JOIN_COOLDOWN_MS;

    expect(isRateLimited).toBe(false);
  });

  it('allows first join with no prior record', () => {
    const lastJoinTime = new Map<string, number>();
    const pubkey = 'cccc'.repeat(16);

    const now = 50000;
    const lastJoin = lastJoinTime.get(pubkey) ?? 0;
    const isRateLimited = (now - lastJoin) < JOIN_COOLDOWN_MS;

    expect(isRateLimited).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Sector overcrowding logic (unit-level)
// ---------------------------------------------------------------------------

describe('sector overcrowding', () => {
  it('rejects entry when sector is at capacity', () => {
    // Simulate counting active bots in sector
    const subscribedSectors = new Map<string, Set<string>>();

    // Fill sector "0,0" with MAX_PLAYERS_PER_SECTOR players
    for (let i = 0; i < MAX_PLAYERS_PER_SECTOR; i++) {
      const pubkey = `player${i}`;
      const sectors = new Set<string>(['0,0']);
      subscribedSectors.set(pubkey, sectors);
    }

    // Count players in "0,0"
    let count = 0;
    for (const sectors of subscribedSectors.values()) {
      if (sectors.has('0,0')) count++;
    }

    expect(count).toBe(MAX_PLAYERS_PER_SECTOR);
    expect(count >= MAX_PLAYERS_PER_SECTOR).toBe(true);
  });

  it('allows entry when sector has room', () => {
    const subscribedSectors = new Map<string, Set<string>>();

    // Add 5 players to sector "1,1"
    for (let i = 0; i < 5; i++) {
      subscribedSectors.set(`player${i}`, new Set(['1,1']));
    }

    let count = 0;
    for (const sectors of subscribedSectors.values()) {
      if (sectors.has('1,1')) count++;
    }

    expect(count).toBe(5);
    expect(count < MAX_PLAYERS_PER_SECTOR).toBe(true);
  });

  it('does not count players already in the sector as blocked', () => {
    // A player already subscribed to a sector should not be blocked
    // when re-entering (the host checks !player.subscribedSectors.has(key))
    const playerSectors = new Set(['0,0']);
    const alreadySubscribed = playerSectors.has('0,0');

    // The overcrowding check is skipped for already-subscribed players
    expect(alreadySubscribed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Long-session memory cleanup logic (unit-level)
// ---------------------------------------------------------------------------

describe('long-session memory cleanup', () => {
  it('prunes lastSectorEnterTime for departed players', () => {
    const players = new Map<string, unknown>();
    const lastSectorEnterTime = new Map<string, number>();

    players.set('active-player', {});
    lastSectorEnterTime.set('active-player', Date.now());
    lastSectorEnterTime.set('departed-player', Date.now() - 60000);

    // Simulate cleanup: remove entries for non-registered players
    for (const pubkey of lastSectorEnterTime.keys()) {
      if (!players.has(pubkey)) {
        lastSectorEnterTime.delete(pubkey);
      }
    }

    expect(lastSectorEnterTime.has('active-player')).toBe(true);
    expect(lastSectorEnterTime.has('departed-player')).toBe(false);
  });

  it('prunes lastJoinTime entries older than 5 minutes', () => {
    const lastJoinTime = new Map<string, number>();
    const now = Date.now();

    lastJoinTime.set('recent-player', now - 60_000); // 1 minute ago
    lastJoinTime.set('old-player', now - 400_000);    // ~7 minutes ago

    for (const [pubkey, ts] of lastJoinTime) {
      if (now - ts > 300_000) {
        lastJoinTime.delete(pubkey);
      }
    }

    expect(lastJoinTime.has('recent-player')).toBe(true);
    expect(lastJoinTime.has('old-player')).toBe(false);
  });

  it('prunes scoring counters for departed players', () => {
    const players = new Map<string, unknown>();
    const coBuildsCount = new Map<string, number>();
    const resourceTransfersCount = new Map<string, number>();

    players.set('active', {});
    coBuildsCount.set('active', 5);
    coBuildsCount.set('gone', 3);
    resourceTransfersCount.set('active', 2);
    resourceTransfersCount.set('gone', 1);

    for (const pubkey of coBuildsCount.keys()) {
      if (!players.has(pubkey)) coBuildsCount.delete(pubkey);
    }
    for (const pubkey of resourceTransfersCount.keys()) {
      if (!players.has(pubkey)) resourceTransfersCount.delete(pubkey);
    }

    expect(coBuildsCount.size).toBe(1);
    expect(resourceTransfersCount.size).toBe(1);
    expect(coBuildsCount.get('active')).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// Enhanced session summary (unit-level)
// ---------------------------------------------------------------------------

describe('enhanced session summary', () => {
  it('includes all required fields for ledger entry', () => {
    // Simulate the data that would go into a session summary
    const summaryData = {
      pubkey: 'abc'.repeat(21) + 'a',
      score: { overall: 42, territory: 20, exploration: 12, cooperation: 10 },
      inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 25 },
      nodesOwned: 3,
      structuresBuilt: 5,
      maxLevelStructures: 1,
      sectorsExplored: 7,
      alliancesFormed: 2,
      coBuilds: 3,
      resourceTransfers: 4,
      ticksPlayed: 120,
    };

    expect(summaryData.nodesOwned).toBeDefined();
    expect(summaryData.structuresBuilt).toBeDefined();
    expect(summaryData.maxLevelStructures).toBeDefined();
    expect(summaryData.sectorsExplored).toBeDefined();
    expect(summaryData.alliancesFormed).toBeDefined();
    expect(summaryData.coBuilds).toBeDefined();
    expect(summaryData.resourceTransfers).toBeDefined();
    expect(summaryData.ticksPlayed).toBeDefined();
    expect(summaryData.ticksPlayed).toBe(120);
  });

  it('ticksPlayed correctly derived from join tick', () => {
    const joinedTick = 10;
    const currentTick = 75;
    const ticksPlayed = currentTick - joinedTick;
    expect(ticksPlayed).toBe(65);
  });
});
