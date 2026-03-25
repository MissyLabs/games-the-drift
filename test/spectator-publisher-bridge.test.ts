/**
 * Tests for SpectatorPublisher's onEvent callback (used to bridge to web UI).
 */

import { describe, it, expect, vi } from 'vitest';
import { SpectatorPublisher } from '../src/host/spectator-publisher.js';

function makeMockNode() {
  return {
    broadcast: vi.fn().mockResolvedValue(undefined),
  } as any;
}

describe('SpectatorPublisher onEvent bridge', () => {
  it('invokes onEvent callback for each published event', async () => {
    const node = makeMockNode();
    const publisher = new SpectatorPublisher(node);
    const events: Record<string, unknown>[] = [];
    publisher.setOnEvent((e) => events.push(e));

    await publisher.playerJoined('aabb', 1);
    expect(events).toHaveLength(1);
    expect(events[0].event).toBe('player:joined');
    expect(events[0].pubkeyHex).toBe('aabb');

    await publisher.territoryClaimed({ x: 0, y: 0 }, 'n-0.0.0', 'aabb', 'CRYSTAL', 2, 1);
    expect(events).toHaveLength(2);
    expect(events[1].event).toBe('territory:claimed');
  });

  it('does not invoke callback after setOnEvent(null)', async () => {
    const node = makeMockNode();
    const publisher = new SpectatorPublisher(node);
    const events: Record<string, unknown>[] = [];
    publisher.setOnEvent((e) => events.push(e));

    await publisher.playerJoined('aabb', 1);
    expect(events).toHaveLength(1);

    publisher.setOnEvent(null);
    await publisher.playerLeft('aabb', 2, { pubkeyHex: 'aabb', territory: 0, exploration: 0, cooperation: 0, overall: 0 });
    expect(events).toHaveLength(1); // Unchanged
  });

  it('does not throw if callback throws', async () => {
    const node = makeMockNode();
    const publisher = new SpectatorPublisher(node);
    publisher.setOnEvent(() => { throw new Error('callback error'); });

    // Should not throw
    await expect(publisher.playerJoined('aabb', 1)).resolves.toBeUndefined();
  });

  it('still publishes to Leyline when callback is set', async () => {
    const node = makeMockNode();
    const publisher = new SpectatorPublisher(node);
    publisher.setOnEvent(() => {});

    await publisher.gameStarted('abc', 3, 60000, 0);
    expect(node.broadcast).toHaveBeenCalled();
  });

  it('relays all event types', async () => {
    const node = makeMockNode();
    const publisher = new SpectatorPublisher(node);
    const eventTypes: string[] = [];
    publisher.setOnEvent((e) => eventTypes.push(e.event as string));

    await publisher.playerJoined('a', 1);
    await publisher.playerLeft('a', 2, { pubkeyHex: 'a', territory: 0, exploration: 0, cooperation: 0, overall: 0 });
    await publisher.territoryClaimed({ x: 0, y: 0 }, 'n', 'a', 'CRYSTAL', 1, 1);
    await publisher.structureBuilt({ x: 0, y: 0 }, 'n', 'extractor', 1, 'a', 1);
    await publisher.decayEvent('n', { x: 0, y: 0 }, 'a', 1);
    await publisher.allianceFormed('Test', ['a', 'b'], 1, 1);
    await publisher.gameStarted('seed', 3, 60000, 0);
    await publisher.gameStopped(10, 2, 5);
    await publisher.playerReconnected('a', 3, 1);
    await publisher.resourceTransferred('a', 'b', { CRYSTAL: 5 }, 4);
    await publisher.craftCompleted({ x: 0, y: 0 }, 'n', 'smelt', 'Smelt Ore', 'a', { CRYSTAL: 3 }, 5);
    await publisher.playerDisconnected('a', 6, 1);
    await publisher.upgradeCompleted({ x: 0, y: 0 }, 'n', 'extractor', 2, 'a', 7);
    await publisher.sectorDiscovered({ x: 2, y: 2 }, 'a', 'volcanic', 8, 10);
    await publisher.mapOverview(9, 5, 10, 1, []);
    await publisher.leaderboardUpdate(9, []);
    await publisher.sectorEvent({ x: 0, y: 0 }, 'storm', 'A storm rages', 10);

    expect(eventTypes).toEqual([
      'player:joined',
      'player:left',
      'territory:claimed',
      'structure:built',
      'structure:decayed',
      'alliance:formed',
      'game:started',
      'game:stopped',
      'player:reconnected',
      'resource:transferred',
      'craft:completed',
      'player:disconnected',
      'upgrade:completed',
      'sector:discovered',
      'map:overview',
      'leaderboard:update',
      'sector:event',
    ]);
  });
});
