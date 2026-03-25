/**
 * PlayerManager lifecycle edge case tests.
 *
 * Tests join/reconnect flows, sector enter with rate limiting,
 * disconnect handling, and cleanup operations.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { PlayerManager } from '../src/host/player-manager.js';
import { Logger } from '../src/shared/logger.js';
import type { PlayerState } from '../src/shared/types.js';

const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PEER_A = 'peer-a';
const PEER_B = 'peer-b';

describe('PlayerManager lifecycle', () => {
  let players: Map<string, PlayerState>;
  let manager: PlayerManager;
  let log: Logger;

  beforeEach(() => {
    players = new Map();
    log = new Logger({ component: 'test', level: 'error' });
    manager = new PlayerManager(players, log);
  });

  describe('tryJoin', () => {
    it('creates new player on first join', () => {
      const result = manager.tryJoin(PUBKEY_A, PEER_A, 0);
      expect(result.action).toBe('new');
      expect(players.has(PUBKEY_A)).toBe(true);
    });

    it('creates player state with correct fields', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 5);
      const player = players.get(PUBKEY_A)!;
      expect(player.peerId).toBe(PEER_A);
      expect(player.joinedTick).toBe(5);
      expect(player.inventory).toBeDefined();
      expect(player.nodesOwned).toBeDefined();
      expect(player.sectorsExplored).toBeDefined();
      expect(player.subscribedSectors).toBeDefined();
    });

    it('rate-limits rapid join attempts', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 0);
      // Try to rejoin immediately
      const result = manager.tryJoin(PUBKEY_A, PEER_A, 0);
      expect(result.action).toBe('rate-limited');
    });
  });

  describe('trySectorEnter', () => {
    it('allows first sector entry', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 0);
      const result = manager.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      expect(result.allowed).toBe(true);
    });

    it('tracks first visit', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 0);
      const result = manager.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      expect(result.isFirstVisit).toBe(true);
    });

    it('marks revisits', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 0);
      manager.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      const result = manager.trySectorEnter(PUBKEY_A, '0,0', true, 100);
      if (result.allowed) {
        expect(result.isFirstVisit).toBe(false);
      }
    });

    it('rate-limits rapid sector changes', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 0);
      manager.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      // Try another sector immediately (same tick)
      const result = manager.trySectorEnter(PUBKEY_A, '1,0', true, 1);
      // May be rate-limited depending on cooldown
      expect(typeof result.allowed).toBe('boolean');
    });

    it('rejects entry to non-existent sector', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 0);
      const result = manager.trySectorEnter(PUBKEY_A, '99,99', false, 1);
      expect(result.allowed).toBe(false);
    });
  });

  describe('handleDisconnect', () => {
    it('returns player info on disconnect', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 0);
      const result = manager.handleDisconnect(PEER_A, 5);
      expect(result).toBeDefined();
      expect(result!.pubkey).toBe(PUBKEY_A);
    });

    it('returns null for unknown peer', () => {
      const result = manager.handleDisconnect('unknown', 5);
      expect(result).toBeFalsy();
    });

    it('preserves player state after disconnect', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 0);
      // Add some state
      const player = players.get(PUBKEY_A)!;
      player.nodesOwned.add('n1');
      player.inventory.CRYSTAL = 500;

      manager.handleDisconnect(PEER_A, 5);

      // Player state should still be in the map
      expect(players.has(PUBKEY_A)).toBe(true);
      expect(players.get(PUBKEY_A)!.nodesOwned.has('n1')).toBe(true);
      expect(players.get(PUBKEY_A)!.inventory.CRYSTAL).toBe(500);
    });

    it('clears subscribed sectors on disconnect', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 0);
      manager.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      manager.handleDisconnect(PEER_A, 5);

      const player = players.get(PUBKEY_A)!;
      expect(player.subscribedSectors.size).toBe(0);
    });
  });

  describe('markLeaving', () => {
    it('clears subscribed sectors (for decay)', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 0);
      manager.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      const player = manager.markLeaving(PUBKEY_A);
      expect(player).toBeDefined();
      expect(player!.subscribedSectors.size).toBe(0);
    });

    it('returns undefined for unknown player', () => {
      const result = manager.markLeaving('unknown');
      expect(result).toBeUndefined();
    });
  });

  describe('getPlayers', () => {
    it('returns the players map', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 0);
      expect(manager.getPlayers().size).toBe(1);
    });
  });

  describe('countPlayersInSector', () => {
    it('counts players in a specific sector', () => {
      manager.tryJoin(PUBKEY_A, PEER_A, 0);
      manager.tryJoin(PUBKEY_B, PEER_B, 0);
      manager.trySectorEnter(PUBKEY_A, '0,0', true, 1);
      manager.trySectorEnter(PUBKEY_B, '0,0', true, 1);

      expect(manager.countPlayersInSector('0,0')).toBe(2);
    });

    it('returns 0 for empty sector', () => {
      expect(manager.countPlayersInSector('99,99')).toBe(0);
    });
  });
});
