/**
 * Tests for PlayerManager: join, leave, disconnect, sector enter,
 * rate limiting, and cleanup.
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { PlayerManager } from '../src/host/player-manager.js';
import { JOIN_COOLDOWN_MS, SECTOR_ENTER_COOLDOWN_MS, MAX_PLAYERS_PER_SECTOR } from '../src/shared/constants.js';
import type { PlayerState } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const PUBKEY_A = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);
const PUBKEY_C = 'c'.repeat(64);
const PEER_A = 'peer-a';
const PEER_B = 'peer-b';

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('PlayerManager', () => {
  let pm: PlayerManager;

  beforeEach(() => {
    pm = new PlayerManager();
  });

  describe('construction', () => {
    it('starts with no players', () => {
      expect(pm.size).toBe(0);
      expect(pm.has(PUBKEY_A)).toBe(false);
    });

    it('can be constructed with existing players', () => {
      const players = new Map<string, PlayerState>();
      players.set(PUBKEY_A, {
        pubkeyHex: PUBKEY_A,
        peerId: PEER_A,
        inventory: { CRYSTAL: 50 },
        subscribedSectors: new Set(['0,0']),
        lastSeenTick: 5,
        joinedTick: 1,
        sectorsExplored: new Set(['0,0']),
        nodesOwned: new Set(),
      });
      const pm2 = new PlayerManager(players);
      expect(pm2.size).toBe(1);
      expect(pm2.has(PUBKEY_A)).toBe(true);
    });
  });

  describe('tryJoin', () => {
    it('registers a new player', () => {
      const result = pm.tryJoin(PUBKEY_A, PEER_A, 0);
      expect(result.action).toBe('new');
      expect(result.player).toBeDefined();
      expect(result.player!.pubkeyHex).toBe(PUBKEY_A);
      expect(pm.size).toBe(1);
    });

    it('initializes new player with empty inventory', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      const player = pm.get(PUBKEY_A)!;
      expect(player.inventory.CRYSTAL).toBe(0);
      expect(player.subscribedSectors.size).toBe(0);
      expect(player.nodesOwned.size).toBe(0);
    });

    it('reconnects existing player', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);

      // Wait for cooldown
      pm.getLastJoinTimeMap().set(PUBKEY_A, Date.now() - JOIN_COOLDOWN_MS - 1);

      const result = pm.tryJoin(PUBKEY_A, 'new-peer', 5);
      expect(result.action).toBe('reconnect');
      expect(result.player!.peerId).toBe('new-peer');
      expect(result.player!.lastSeenTick).toBe(5);
    });

    it('rate-limits rapid joins', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      const result = pm.tryJoin(PUBKEY_A, PEER_A, 1);
      expect(result.action).toBe('rate-limited');
    });

    it('allows join after cooldown', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      // Fake the timestamp to be past cooldown
      pm.getLastJoinTimeMap().set(PUBKEY_A, Date.now() - JOIN_COOLDOWN_MS - 1);
      const result = pm.tryJoin(PUBKEY_A, PEER_A, 1);
      expect(result.action).toBe('reconnect');
    });

    it('registers multiple players', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      pm.tryJoin(PUBKEY_B, PEER_B, 0);
      expect(pm.size).toBe(2);
    });
  });

  describe('markLeaving', () => {
    it('clears subscribed sectors', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      pm.trySectorEnter(PUBKEY_A, '0,0', true, 0);
      expect(pm.get(PUBKEY_A)!.subscribedSectors.size).toBeGreaterThan(0);

      pm.markLeaving(PUBKEY_A);
      expect(pm.get(PUBKEY_A)!.subscribedSectors.size).toBe(0);
      expect(pm.get(PUBKEY_A)!.lastSeenTick).toBe(0);
    });

    it('returns undefined for unknown player', () => {
      expect(pm.markLeaving('unknown')).toBeUndefined();
    });

    it('preserves player in map (for session summary)', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      pm.markLeaving(PUBKEY_A);
      expect(pm.has(PUBKEY_A)).toBe(true);
    });
  });

  describe('handleDisconnect', () => {
    it('finds player by peerId and clears sectors', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      pm.trySectorEnter(PUBKEY_A, '0,0', true, 0);

      const result = pm.handleDisconnect(PEER_A, 5);
      expect(result).toBeDefined();
      expect(result!.pubkey).toBe(PUBKEY_A);
      expect(result!.player.subscribedSectors.size).toBe(0);
      expect(result!.player.lastSeenTick).toBe(5);
    });

    it('returns undefined for unknown peerId', () => {
      expect(pm.handleDisconnect('unknown-peer', 5)).toBeUndefined();
    });

    it('preserves player state for reconnect', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      const player = pm.get(PUBKEY_A)!;
      player.inventory.CRYSTAL = 100;
      player.nodesOwned.add('node-1');

      pm.handleDisconnect(PEER_A, 5);
      expect(pm.get(PUBKEY_A)!.inventory.CRYSTAL).toBe(100);
      expect(pm.get(PUBKEY_A)!.nodesOwned.has('node-1')).toBe(true);
    });
  });

  describe('trySectorEnter', () => {
    it('allows entering a valid sector', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      const result = pm.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      expect(result.allowed).toBe(true);
    });

    it('marks first visit correctly', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      const result = pm.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      expect(result.isFirstVisit).toBe(true);

      // Override rate limit for second enter
      pm.getLastSectorEnterTimeMap().set(PUBKEY_A, Date.now() - SECTOR_ENTER_COOLDOWN_MS - 1);

      const result2 = pm.trySectorEnter(PUBKEY_A, '0,0', true, 2);
      expect(result2.isFirstVisit).toBe(false);
    });

    it('rejects unknown player', () => {
      const result = pm.trySectorEnter('unknown', '0,0', true, 1);
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('unknown-player');
    });

    it('rejects out-of-bounds sector', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      const result = pm.trySectorEnter(PUBKEY_A, '999,999', false, 1);
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('out-of-bounds');
    });

    it('rate-limits rapid sector enters', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      pm.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      const result = pm.trySectorEnter(PUBKEY_A, '1,0', true, 1);
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('rate-limited');
    });

    it('rejects overcrowded sector', () => {
      // Fill the sector with MAX_PLAYERS_PER_SECTOR players
      for (let i = 0; i < MAX_PLAYERS_PER_SECTOR; i++) {
        const pubkey = `${i}`.padStart(64, '0');
        pm.tryJoin(pubkey, `peer-${i}`, 0);
        pm.getLastSectorEnterTimeMap().set(pubkey, 0); // Clear rate limit
        pm.trySectorEnter(pubkey, '0,0', true, 1);
      }

      // Now try to add one more
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      pm.getLastSectorEnterTimeMap().set(PUBKEY_A, 0);
      const result = pm.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('overcrowded');
    });

    it('adds sector to subscribedSectors on success', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      pm.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      expect(pm.get(PUBKEY_A)!.subscribedSectors.has('0,0')).toBe(true);
    });

    it('updates lastSeenTick on success', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      pm.trySectorEnter(PUBKEY_A, '0,0', true, 10);
      expect(pm.get(PUBKEY_A)!.lastSeenTick).toBe(10);
    });
  });

  describe('countPlayersInSector', () => {
    it('counts zero for empty sector', () => {
      expect(pm.countPlayersInSector('0,0')).toBe(0);
    });

    it('counts players correctly', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      pm.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      pm.tryJoin(PUBKEY_B, PEER_B, 0);
      pm.getLastSectorEnterTimeMap().set(PUBKEY_B, 0);
      pm.trySectorEnter(PUBKEY_B, '0,0', true, 1);

      expect(pm.countPlayersInSector('0,0')).toBe(2);
    });
  });

  describe('getExploredSectorCount', () => {
    it('returns zero initially', () => {
      expect(pm.getExploredSectorCount()).toBe(0);
    });

    it('counts distinct sectors across players', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      pm.trySectorEnter(PUBKEY_A, '0,0', true, 1);

      pm.tryJoin(PUBKEY_B, PEER_B, 0);
      pm.getLastSectorEnterTimeMap().set(PUBKEY_B, 0);
      pm.trySectorEnter(PUBKEY_B, '1,0', true, 1);

      expect(pm.getExploredSectorCount()).toBe(2);
    });

    it('does not double-count same sector visited by multiple players', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      pm.trySectorEnter(PUBKEY_A, '0,0', true, 1);

      pm.tryJoin(PUBKEY_B, PEER_B, 0);
      pm.getLastSectorEnterTimeMap().set(PUBKEY_B, 0);
      pm.trySectorEnter(PUBKEY_B, '0,0', true, 1);

      expect(pm.getExploredSectorCount()).toBe(1);
    });
  });

  describe('cleanupStaleMaps', () => {
    it('removes sector enter times for departed players', () => {
      pm.tryJoin(PUBKEY_A, PEER_A, 0);
      pm.trySectorEnter(PUBKEY_A, '0,0', true, 1);

      // Simulate player gone from players map
      pm.getPlayers().delete(PUBKEY_A);

      const cleaned = pm.cleanupStaleMaps();
      expect(cleaned).toBeGreaterThan(0);
    });

    it('removes old join timestamps', () => {
      pm.getLastJoinTimeMap().set(PUBKEY_A, Date.now() - 400_000); // 6+ min old
      const cleaned = pm.cleanupStaleMaps();
      expect(cleaned).toBeGreaterThan(0);
      expect(pm.getLastJoinTimeMap().has(PUBKEY_A)).toBe(false);
    });

    it('returns zero when nothing to clean', () => {
      expect(pm.cleanupStaleMaps()).toBe(0);
    });
  });
});
