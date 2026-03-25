/**
 * Tests for SpectatorPublisher event shapes.
 *
 * Since SpectatorPublisher requires a MagicNode for broadcast, these tests
 * use a minimal mock that captures the published payloads and verifies their
 * structure.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { SpectatorPublisher } from '../src/host/spectator-publisher.js';
import { SPECTATE_TAG } from '../src/shared/constants.js';
import { decodePayload } from '../src/shared/messages.js';

// ---------------------------------------------------------------------------
// Minimal MagicNode mock (only broadcast is needed)
// ---------------------------------------------------------------------------

class MockMagicNode {
  /** Captured broadcast calls: [tags, payload] */
  broadcasts: Array<{ tags: string[]; payload: Record<string, unknown> }> = [];

  async broadcast(tags: string[], data: Uint8Array): Promise<void> {
    const payload = decodePayload<Record<string, unknown>>(data);
    this.broadcasts.push({ tags, payload });
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SpectatorPublisher', () => {
  let mockNode: MockMagicNode;
  let publisher: SpectatorPublisher;

  beforeEach(() => {
    mockNode = new MockMagicNode();
    publisher = new SpectatorPublisher(mockNode as any);
  });

  it('publishes territory:claimed on spectate tag', async () => {
    await publisher.territoryClaimed(
      { x: 0, y: 1 }, 'n-0.1.0', 'pubkey123', 'CRYSTAL', 5, 3,
    );

    expect(mockNode.broadcasts.length).toBe(1);
    expect(mockNode.broadcasts[0].tags).toEqual([SPECTATE_TAG]);
    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('territory:claimed');
    expect(event.sector).toEqual({ x: 0, y: 1 });
    expect(event.nodeId).toBe('n-0.1.0');
    expect(event.claimedBy).toBe('pubkey123');
    expect(event.resource).toBe('CRYSTAL');
    expect(event.tick).toBe(5);
    expect(event.totalClaimsBy).toBe(3);
  });

  it('publishes structure:built with level', async () => {
    await publisher.structureBuilt(
      { x: 1, y: 1 }, 'n-1.1.0', 'refinery', 2, 'builder1', 10,
    );

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('structure:built');
    expect(event.structure).toBe('refinery');
    expect(event.level).toBe(2);
    expect(event.builtBy).toBe('builder1');
  });

  it('publishes alliance:formed', async () => {
    await publisher.allianceFormed('Team Alpha', ['pk1', 'pk2'], 4, 15);

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('alliance:formed');
    expect(event.allianceName).toBe('Team Alpha');
    expect(event.members).toEqual(['pk1', 'pk2']);
    expect(event.sectorsCovered).toBe(4);
  });

  it('publishes map:overview with leaderboard', async () => {
    await publisher.mapOverview(20, 5, 12, 2, [
      { peerId: 'pk1', nodesClaimed: 5, sectorsExplored: 3, structuresBuilt: 2 },
    ]);

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('map:overview');
    expect(event.tick).toBe(20);
    expect(event.exploredSectors).toBe(5);
    expect(event.totalNodesClaimed).toBe(12);
    expect(event.activeAlliances).toBe(2);
    expect((event.topExplorers as any[]).length).toBe(1);
  });

  it('publishes player:joined', async () => {
    await publisher.playerJoined('newplayer', 3);

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('player:joined');
    expect(event.pubkeyHex).toBe('newplayer');
    expect(event.tick).toBe(3);
  });

  it('publishes player:left with scores', async () => {
    await publisher.playerLeft('leavingplayer', 50, {
      pubkeyHex: 'leavingplayer',
      territory: 10, exploration: 5, cooperation: 3, overall: 18,
    });

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('player:left');
    expect(event.pubkeyHex).toBe('leavingplayer');
    expect((event.scores as any).overall).toBe(18);
  });

  it('publishes structure:decayed', async () => {
    await publisher.decayEvent('n-0.0.0', { x: 0, y: 0 }, 'formerowner', 25);

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('structure:decayed');
    expect(event.nodeId).toBe('n-0.0.0');
    expect(event.previousOwner).toBe('formerowner');
  });

  it('publishes leaderboard:update', async () => {
    await publisher.leaderboardUpdate(30, [
      {
        pubkeyHex: 'pk1', overall: 50, territory: 20,
        exploration: 15, cooperation: 15, nodesOwned: 5, structuresBuilt: 3,
      },
    ]);

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('leaderboard:update');
    expect((event.leaderboard as any[]).length).toBe(1);
    expect((event.leaderboard as any[])[0].overall).toBe(50);
  });

  it('publishes sector:event', async () => {
    await publisher.sectorEvent({ x: 1, y: 0 }, 'storm', 'Fierce storm', 12);

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('sector:event');
    expect(event.eventType).toBe('storm');
    expect(event.description).toBe('Fierce storm');
  });

  // New game-phase events

  it('publishes game:started', async () => {
    await publisher.gameStarted('abcdef1234567890abcdef', 3, 60000, 0);

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('game:started');
    expect(event.gridSize).toBe(3);
    expect(event.tickInterval).toBe(60000);
    expect(event.tick).toBe(0);
    // Seed should be truncated
    expect((event.seed as string).endsWith('...')).toBe(true);
  });

  it('publishes game:stopped', async () => {
    await publisher.gameStopped(100, 5, 20);

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('game:stopped');
    expect(event.tick).toBe(100);
    expect(event.playerCount).toBe(5);
    expect(event.totalClaims).toBe(20);
  });

  it('publishes player:reconnected', async () => {
    await publisher.playerReconnected('reconnecting', 42, 3);

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('player:reconnected');
    expect(event.pubkeyHex).toBe('reconnecting');
    expect(event.tick).toBe(42);
    expect(event.nodesOwned).toBe(3);
  });

  it('publishes resource:transferred', async () => {
    await publisher.resourceTransferred(
      'sender', 'recipient', { CRYSTAL: 10, ORE: 5 }, 15,
    );

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('resource:transferred');
    expect(event.sender).toBe('sender');
    expect(event.recipient).toBe('recipient');
    expect((event.resources as any).CRYSTAL).toBe(10);
    expect((event.resources as any).ORE).toBe(5);
  });

  it('publishes upgrade:completed', async () => {
    await publisher.upgradeCompleted(
      { x: 0, y: 0 }, 'n-0.0.0', 'extractor', 3, 'upgrader', 20,
    );

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('upgrade:completed');
    expect(event.structure).toBe('extractor');
    expect(event.newLevel).toBe(3);
    expect(event.upgradedBy).toBe('upgrader');
  });

  it('publishes craft:completed', async () => {
    await publisher.craftCompleted(
      { x: 1, y: -1 }, 'n-1.-1.0', 'smelt-ore', 'Smelt Ore',
      'crafter-pubkey', { CRYSTAL: 3 }, 15,
    );

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('craft:completed');
    expect(event.recipeId).toBe('smelt-ore');
    expect(event.recipeName).toBe('Smelt Ore');
    expect(event.craftedBy).toBe('crafter-pubkey');
    expect((event.outputs as any).CRYSTAL).toBe(3);
    expect(event.tick).toBe(15);
  });

  it('publishes player:disconnected', async () => {
    await publisher.playerDisconnected('disc-pubkey', 8, 3);

    const event = mockNode.broadcasts[0].payload;
    expect(event.event).toBe('player:disconnected');
    expect(event.pubkeyHex).toBe('disc-pubkey');
    expect(event.tick).toBe(8);
    expect(event.nodesOwned).toBe(3);
  });

  it('broadcast failure does not throw', async () => {
    // Replace broadcast with a throwing version
    mockNode.broadcast = async () => { throw new Error('Network error'); };

    // Should not throw
    await expect(
      publisher.territoryClaimed({ x: 0, y: 0 }, 'n', 'pk', 'CRYSTAL', 1, 1),
    ).resolves.toBeUndefined();
  });
});
