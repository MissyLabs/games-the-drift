/**
 * SpectatorPublisher lifecycle and cross-event tests.
 *
 * Tests multi-event scenarios: game lifecycle sequences, concurrent events,
 * payload structure validation, and event ordering guarantees.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SpectatorPublisher } from '../src/host/spectator-publisher.js';
import { SPECTATE_TAG } from '../src/shared/constants.js';
import { decodePayload } from '../src/shared/messages.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeMockNode() {
  const broadcasts: Array<{ tags: string[]; payload: Record<string, unknown> }> = [];
  return {
    broadcast: vi.fn().mockImplementation(async (tags: string[], payload: Uint8Array) => {
      broadcasts.push({ tags, payload: decodePayload(payload) });
    }),
    _broadcasts: broadcasts,
  };
}

const PUBKEY_A = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SpectatorPublisher lifecycle', () => {
  let node: ReturnType<typeof makeMockNode>;
  let spectator: SpectatorPublisher;

  beforeEach(() => {
    node = makeMockNode();
    spectator = new SpectatorPublisher(node as any);
  });

  describe('game lifecycle sequence', () => {
    it('publishes start → join → claim → build → leaderboard → stop in order', async () => {
      await spectator.gameStarted('seed123', 3, 60000, 0);
      await spectator.playerJoined(PUBKEY_A, 1);
      await spectator.territoryClaimed({ x: 0, y: 0 }, 'n-1', PUBKEY_A, 'CRYSTAL', 2, 1);
      await spectator.structureBuilt({ x: 0, y: 0 }, 'n-1', 'extractor', 1, PUBKEY_A, 3);
      await spectator.leaderboardUpdate(4, [
        { pubkeyHex: PUBKEY_A, overall: 15, territory: 10, exploration: 5, cooperation: 0, nodesOwned: 1, structuresBuilt: 1 },
      ]);
      await spectator.gameStopped(5, 1, 1);

      expect(node._broadcasts).toHaveLength(6);
      expect(node._broadcasts[0].payload.event).toBe('game:started');
      expect(node._broadcasts[1].payload.event).toBe('player:joined');
      expect(node._broadcasts[2].payload.event).toBe('territory:claimed');
      expect(node._broadcasts[3].payload.event).toBe('structure:built');
      expect(node._broadcasts[4].payload.event).toBe('leaderboard:update');
      expect(node._broadcasts[5].payload.event).toBe('game:stopped');
    });

    it('all events publish to SPECTATE_TAG', async () => {
      await spectator.gameStarted('seed', 3, 60000, 0);
      await spectator.playerJoined(PUBKEY_A, 1);
      await spectator.gameStopped(2, 0, 0);

      for (const b of node._broadcasts) {
        expect(b.tags).toEqual([SPECTATE_TAG]);
      }
    });
  });

  describe('payload structure validation', () => {
    it('gameStarted includes seed (truncated), gridSize, tickInterval', async () => {
      await spectator.gameStarted('seed-abc-1234567890abcdef', 5, 30000, 0);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('game:started');
      expect(payload.gridSize).toBe(5);
      expect(payload.tickInterval).toBe(30000);
      // Seed is truncated to 16 chars + '...'
      expect(typeof payload.seed).toBe('string');
    });

    it('territoryClaimed includes sector, nodeId, resource, totalClaims', async () => {
      await spectator.territoryClaimed({ x: 2, y: -1 }, 'node-42', PUBKEY_A, 'ORE', 7, 5);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('territory:claimed');
      expect(payload.sector).toEqual({ x: 2, y: -1 });
      expect(payload.nodeId).toBe('node-42');
      expect(payload.claimedBy).toBe(PUBKEY_A);
      expect(payload.resource).toBe('ORE');
      expect(payload.tick).toBe(7);
      expect(payload.totalClaimsBy).toBe(5);
    });

    it('structureBuilt includes structure type, level, and builtBy', async () => {
      await spectator.structureBuilt({ x: 1, y: 1 }, 'n-5', 'refinery', 2, PUBKEY_B, 10);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('structure:built');
      expect(payload.structure).toBe('refinery');
      expect(payload.level).toBe(2);
      expect(payload.builtBy).toBe(PUBKEY_B);
    });

    it('allianceFormed includes name, members, and sectors covered', async () => {
      await spectator.allianceFormed('Alliance-X', [PUBKEY_A, PUBKEY_B], 4, 8);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('alliance:formed');
      expect(payload.allianceName).toBe('Alliance-X');
      expect(payload.members).toEqual([PUBKEY_A, PUBKEY_B]);
      expect(payload.sectorsCovered).toBe(4);
    });

    it('mapOverview includes explored sectors and alliances', async () => {
      await spectator.mapOverview(10, 5, 12, 2, [
        { peerId: PUBKEY_A, nodesClaimed: 5, sectorsExplored: 3, structuresBuilt: 2 },
      ]);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('map:overview');
      expect(payload.exploredSectors).toBe(5);
      expect(payload.totalNodesClaimed).toBe(12);
      expect(payload.activeAlliances).toBe(2);
      expect(payload.topExplorers).toHaveLength(1);
    });

    it('leaderboardUpdate includes ranked scores', async () => {
      const scores = [
        { pubkeyHex: PUBKEY_A, overall: 35, territory: 20, exploration: 10, cooperation: 5, nodesOwned: 3, structuresBuilt: 2 },
        { pubkeyHex: PUBKEY_B, overall: 30, territory: 15, exploration: 8, cooperation: 7, nodesOwned: 2, structuresBuilt: 1 },
      ];
      await spectator.leaderboardUpdate(15, scores);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('leaderboard:update');
      expect(payload.leaderboard).toHaveLength(2);
      expect(payload.tick).toBe(15);
    });

    it('playerLeft includes scores object', async () => {
      const scores = { territory: 10, exploration: 5, cooperation: 3, total: 18 };
      await spectator.playerLeft(PUBKEY_A, 20, scores as any);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('player:left');
      expect(payload.pubkeyHex).toBe(PUBKEY_A);
      expect(payload.scores).toEqual(scores);
    });

    it('decayEvent includes nodeId and sector', async () => {
      await spectator.decayEvent('n-3', { x: 1, y: 0 }, PUBKEY_A, 12);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('structure:decayed');
      expect(payload.nodeId).toBe('n-3');
      expect(payload.sector).toEqual({ x: 1, y: 0 });
      expect(payload.previousOwner).toBe(PUBKEY_A);
    });

    it('sectorEvent includes event type and description', async () => {
      await spectator.sectorEvent({ x: 0, y: 1 }, 'storm', 'Electrical storm damages structures', 8);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('sector:event');
      expect(payload.eventType).toBe('storm');
      expect(payload.description).toBe('Electrical storm damages structures');
    });

    it('playerReconnected includes pubkey and nodesOwned', async () => {
      await spectator.playerReconnected(PUBKEY_A, 15, 3);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('player:reconnected');
      expect(payload.pubkeyHex).toBe(PUBKEY_A);
      expect(payload.nodesOwned).toBe(3);
    });

    it('resourceTransferred includes sender, recipient, and resources', async () => {
      await spectator.resourceTransferred(PUBKEY_A, PUBKEY_B, { CRYSTAL: 20, ORE: 5 }, 10);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('resource:transferred');
      expect(payload.sender).toBe(PUBKEY_A);
      expect(payload.recipient).toBe(PUBKEY_B);
      expect(payload.resources).toEqual({ CRYSTAL: 20, ORE: 5 });
    });

    it('playerDisconnected includes pubkey and nodesOwned', async () => {
      await spectator.playerDisconnected(PUBKEY_A, 8, 4);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('player:disconnected');
      expect(payload.pubkeyHex).toBe(PUBKEY_A);
      expect(payload.nodesOwned).toBe(4);
    });

    it('upgradeCompleted includes level, structure, and upgrader', async () => {
      await spectator.upgradeCompleted({ x: 0, y: 0 }, 'n-1', 'extractor', 2, PUBKEY_A, 12);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('upgrade:completed');
      expect(payload.newLevel).toBe(2);
      expect(payload.structure).toBe('extractor');
      expect(payload.upgradedBy).toBe(PUBKEY_A);
    });

    it('sectorDiscovered includes terrain and total materialised count', async () => {
      await spectator.sectorDiscovered({ x: 5, y: -3 }, PUBKEY_A, 'volcanic', 15, 12);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('sector:discovered');
      expect(payload.terrain).toBe('volcanic');
      expect(payload.totalSectorsMaterialised).toBe(12);
      expect(payload.discoveredBy).toBe(PUBKEY_A);
    });

    it('craftCompleted includes recipe, outputs, and crafter', async () => {
      await spectator.craftCompleted({ x: 0, y: 0 }, 'n-1', 'smelt-ore', 'Smelt Ore', PUBKEY_A, { CRYSTAL: 5 }, 20);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('craft:completed');
      expect(payload.recipeId).toBe('smelt-ore');
      expect(payload.recipeName).toBe('Smelt Ore');
      expect(payload.outputs).toEqual({ CRYSTAL: 5 });
      expect(payload.craftedBy).toBe(PUBKEY_A);
    });
  });

  describe('error resilience', () => {
    it('continues after broadcast failure', async () => {
      const failNode = {
        broadcast: vi.fn()
          .mockRejectedValueOnce(new Error('network down'))
          .mockResolvedValue(undefined),
      };
      const failSpectator = new SpectatorPublisher(failNode as any);

      // First call fails silently
      await failSpectator.playerJoined(PUBKEY_A, 1);
      // Second call succeeds
      await failSpectator.playerJoined(PUBKEY_B, 2);

      expect(failNode.broadcast).toHaveBeenCalledTimes(2);
    });

    it('does not throw when broadcast throws synchronously', async () => {
      const throwNode = {
        broadcast: vi.fn().mockImplementation(() => {
          throw new Error('sync boom');
        }),
      };
      const throwSpectator = new SpectatorPublisher(throwNode as any);

      // Should not throw
      await throwSpectator.gameStopped(1, 0, 0);
    });
  });

  describe('gameStopped summary', () => {
    it('includes tick, playerCount, and totalClaims', async () => {
      await spectator.gameStopped(100, 5, 27);

      const payload = node._broadcasts[0].payload;
      expect(payload.event).toBe('game:stopped');
      expect(payload.tick).toBe(100);
      expect(payload.playerCount).toBe(5);
      expect(payload.totalClaims).toBe(27);
    });
  });
});
