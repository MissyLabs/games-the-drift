/**
 * Stress and boundary tests for PlayerManager.
 *
 * Tests behavior under high player counts, rapid operations,
 * and edge conditions.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { PlayerManager } from '../src/host/player-manager.js';
import { MAX_PLAYERS_PER_SECTOR } from '../src/shared/constants.js';

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('PlayerManager stress tests', () => {
  let pm: PlayerManager;

  beforeEach(() => {
    pm = new PlayerManager();
  });

  describe('many players', () => {
    it('handles 100 concurrent players', () => {
      for (let i = 0; i < 100; i++) {
        const pubkey = `${i}`.padStart(64, '0');
        pm.tryJoin(pubkey, `peer-${i}`, 0);
      }
      expect(pm.size).toBe(100);
    });

    it('all 100 players can enter different sectors', () => {
      for (let i = 0; i < 100; i++) {
        const pubkey = `${i}`.padStart(64, '0');
        pm.tryJoin(pubkey, `peer-${i}`, 0);
        pm.getLastSectorEnterTimeMap().set(pubkey, 0);
        const result = pm.trySectorEnter(pubkey, `${i % 10},${Math.floor(i / 10)}`, true, 1);
        expect(result.allowed).toBe(true);
      }
    });

    it('sector overcrowding enforced at exact limit', () => {
      // Fill sector to exactly MAX_PLAYERS_PER_SECTOR
      for (let i = 0; i < MAX_PLAYERS_PER_SECTOR; i++) {
        const pubkey = `${i}`.padStart(64, '0');
        pm.tryJoin(pubkey, `peer-${i}`, 0);
        pm.getLastSectorEnterTimeMap().set(pubkey, 0);
        const result = pm.trySectorEnter(pubkey, '0,0', true, 1);
        expect(result.allowed).toBe(true);
      }

      expect(pm.countPlayersInSector('0,0')).toBe(MAX_PLAYERS_PER_SECTOR);

      // One more should fail
      const pubkey = 'x'.repeat(64);
      pm.tryJoin(pubkey, 'peer-extra', 0);
      pm.getLastSectorEnterTimeMap().set(pubkey, 0);
      const result = pm.trySectorEnter(pubkey, '0,0', true, 1);
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('overcrowded');
    });
  });

  describe('cleanup efficiency', () => {
    it('cleans up rate limit maps for 50 departed players', () => {
      // Join 50 players
      for (let i = 0; i < 50; i++) {
        const pubkey = `${i}`.padStart(64, '0');
        pm.tryJoin(pubkey, `peer-${i}`, 0);
        pm.getLastSectorEnterTimeMap().set(pubkey, Date.now());
      }

      // Remove all players from map (simulating departure)
      for (let i = 0; i < 50; i++) {
        const pubkey = `${i}`.padStart(64, '0');
        pm.getPlayers().delete(pubkey);
      }

      const cleaned = pm.cleanupStaleMaps();
      expect(cleaned).toBe(50);
    });

    it('does not clean active player entries', () => {
      for (let i = 0; i < 10; i++) {
        const pubkey = `${i}`.padStart(64, '0');
        pm.tryJoin(pubkey, `peer-${i}`, 0);
        pm.getLastSectorEnterTimeMap().set(pubkey, Date.now());
      }

      const cleaned = pm.cleanupStaleMaps();
      expect(cleaned).toBe(0);
    });
  });

  describe('explored sector counting', () => {
    it('counts explored sectors across many players correctly', () => {
      // 10 players each explore 5 sectors (some overlap)
      for (let i = 0; i < 10; i++) {
        const pubkey = `${i}`.padStart(64, '0');
        pm.tryJoin(pubkey, `peer-${i}`, 0);

        for (let s = 0; s < 5; s++) {
          pm.getLastSectorEnterTimeMap().set(pubkey, 0);
          pm.trySectorEnter(pubkey, `${s},0`, true, 1);
        }
      }

      // 5 unique sectors (0,0 through 4,0) explored by multiple players
      expect(pm.getExploredSectorCount()).toBe(5);
    });
  });

  describe('disconnect and reconnect cycle', () => {
    it('handles rapid disconnect/reconnect cycle', () => {
      pm.tryJoin('a'.repeat(64), 'peer-1', 0);
      pm.trySectorEnter('a'.repeat(64), '0,0', true, 1);

      // Disconnect
      pm.handleDisconnect('peer-1', 5);
      expect(pm.get('a'.repeat(64))!.subscribedSectors.size).toBe(0);

      // Reconnect (clear rate limit)
      pm.getLastJoinTimeMap().set('a'.repeat(64), 0);
      const result = pm.tryJoin('a'.repeat(64), 'peer-2', 10);
      expect(result.action).toBe('reconnect');

      // Re-enter sector
      pm.getLastSectorEnterTimeMap().set('a'.repeat(64), 0);
      const enterResult = pm.trySectorEnter('a'.repeat(64), '0,0', true, 11);
      expect(enterResult.allowed).toBe(true);
    });

    it('preserves inventory across disconnect/reconnect', () => {
      pm.tryJoin('a'.repeat(64), 'peer-1', 0);
      pm.get('a'.repeat(64))!.inventory = { CRYSTAL: 500, ORE: 200 };

      pm.handleDisconnect('peer-1', 5);

      pm.getLastJoinTimeMap().set('a'.repeat(64), 0);
      pm.tryJoin('a'.repeat(64), 'peer-2', 10);

      expect(pm.get('a'.repeat(64))!.inventory.CRYSTAL).toBe(500);
      expect(pm.get('a'.repeat(64))!.inventory.ORE).toBe(200);
    });
  });
});
