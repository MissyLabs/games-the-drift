/**
 * Edge case tests for SpectatorPublisher.
 *
 * Tests error handling, boundary conditions, and data formatting.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SpectatorPublisher } from '../src/host/spectator-publisher.js';

// ---------------------------------------------------------------------------
// Mock MagicNode
// ---------------------------------------------------------------------------

function makeMockNode() {
  return {
    broadcast: vi.fn().mockResolvedValue(undefined),
    getPublicKeyHex: vi.fn().mockReturnValue('a'.repeat(64)),
  };
}

function makeFailingNode() {
  return {
    broadcast: vi.fn().mockRejectedValue(new Error('network error')),
    getPublicKeyHex: vi.fn().mockReturnValue('a'.repeat(64)),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SpectatorPublisher edge cases', () => {
  describe('broadcast failure handling', () => {
    it('does not throw when broadcast fails', async () => {
      const node = makeFailingNode();
      const sp = new SpectatorPublisher(node as any);

      // Should not throw despite broadcast failure
      await expect(
        sp.territoryClaimed(
          { x: 0, y: 0 }, 'node-1', 'a'.repeat(64), 'CRYSTAL', 1, 5,
        ),
      ).resolves.not.toThrow();
    });

    it('does not throw when gameStarted broadcast fails', async () => {
      const node = makeFailingNode();
      const sp = new SpectatorPublisher(node as any);

      await expect(
        sp.gameStarted('seed', 3, 60000, 0),
      ).resolves.not.toThrow();
    });

    it('does not throw when gameStopped broadcast fails', async () => {
      const node = makeFailingNode();
      const sp = new SpectatorPublisher(node as any);

      await expect(
        sp.gameStopped(100, 5, 20),
      ).resolves.not.toThrow();
    });
  });

  describe('event data formatting', () => {
    it('broadcasts territory:claimed with correct tag', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.territoryClaimed(
        { x: 1, y: 2 }, 'node-1', 'a'.repeat(64), 'CRYSTAL', 5, 3,
      );

      expect(node.broadcast).toHaveBeenCalledTimes(1);
      const [tags] = node.broadcast.mock.calls[0];
      expect(tags).toContain('game:drift/spectate');
    });

    it('broadcasts player:joined event', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.playerJoined('a'.repeat(64), 1);
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts player:left event', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.playerLeft('a'.repeat(64), 10, {
        overall: 100,
        territory: 40,
        exploration: 30,
        cooperation: 30,
      });
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts map:overview with empty explorer list', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.mapOverview(5, 0, 0, 0, []);
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts leaderboard:update with empty rankings', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.leaderboardUpdate(5, []);
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts structure:built event', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.structureBuilt(
        { x: 0, y: 0 }, 'node-1', 'extractor', 1, 'a'.repeat(64), 5,
      );
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts alliance:formed event', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.allianceFormed(
        'Test Alliance', ['a'.repeat(64), 'b'.repeat(64)], 3, 5,
      );
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts decay event', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.decayEvent(
        'node-1', { x: 0, y: 0 }, 'a'.repeat(64), 10,
      );
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts sector:event', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.sectorEvent(
        { x: 1, y: 1 }, 'storm', 'A storm rages', 15,
      );
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts resource:transferred event', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.resourceTransferred(
        'a'.repeat(64), 'b'.repeat(64), { CRYSTAL: 10 }, 5,
      );
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts upgrade:completed event', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.upgradeCompleted(
        { x: 0, y: 0 }, 'node-1', 'extractor', 2, 'a'.repeat(64), 10,
      );
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts player:reconnected event', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.playerReconnected('a'.repeat(64), 5, 3);
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts player:disconnected event', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.playerDisconnected('a'.repeat(64), 10, 5);
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts sector:discovered event', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.sectorDiscovered(
        { x: 3, y: 3 }, 'a'.repeat(64), 'crystalline', 5, 15,
      );
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });

    it('broadcasts craft:completed event', async () => {
      const node = makeMockNode();
      const sp = new SpectatorPublisher(node as any);

      await sp.craftCompleted(
        { x: 0, y: 0 }, 'node-1', 'smelt-ore', 'Smelt Ore',
        'a'.repeat(64), { CRYSTAL: 3 }, 10,
      );
      expect(node.broadcast).toHaveBeenCalledTimes(1);
    });
  });
});
