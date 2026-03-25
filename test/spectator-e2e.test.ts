/**
 * End-to-end tests for the spectator system flow:
 * SpectatorPublisher -> onEvent bridge -> SpectatorServer -> WebSocket -> Browser
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { SpectatorPublisher } from '../src/host/spectator-publisher.js';
import { SpectatorServer, type WorldSnapshot } from '../src/spectator/spectator-server.js';

let portCounter = 18600;
function nextPort() { return portCounter++; }

function makeMockNode() {
  return {
    broadcast: vi.fn().mockResolvedValue(undefined),
  } as any;
}

describe('Spectator end-to-end flow', () => {
  let server: SpectatorServer;

  afterEach(async () => {
    if (server?.isRunning()) {
      await server.stop();
    }
  });

  it('publishes event through entire pipeline to browser', async () => {
    const port = nextPort();
    server = new SpectatorServer({ port });
    await server.start();

    // Set up the publisher with onEvent bridge
    const node = makeMockNode();
    const publisher = new SpectatorPublisher(node);
    publisher.setOnEvent((event) => server.pushEvent(event));

    // Connect a browser
    const ws = new WebSocket(`ws://localhost:${port}`);
    const messages: any[] = [];
    ws.onmessage = (evt) => messages.push(JSON.parse(evt.data as string));
    await new Promise<void>((resolve) => { ws.onopen = () => resolve(); });
    await new Promise((r) => setTimeout(r, 50));

    // Publish a claim event through SpectatorPublisher
    await publisher.territoryClaimed({ x: 0, y: 0 }, 'n-0.0.0', 'aabb', 'CRYSTAL', 1, 1);
    await new Promise((r) => setTimeout(r, 50));

    ws.close();

    // Should have snapshot + 1 event
    const events = messages.filter((m) => m.type === 'event');
    expect(events.length).toBe(1);
    expect(events[0].event.event).toBe('territory:claimed');
    expect(events[0].event.nodeId).toBe('n-0.0.0');
    expect(events[0].event.claimedBy).toBe('aabb');
  });

  it('delivers multiple event types in sequence', async () => {
    const port = nextPort();
    server = new SpectatorServer({ port });
    await server.start();

    const node = makeMockNode();
    const publisher = new SpectatorPublisher(node);
    publisher.setOnEvent((event) => server.pushEvent(event));

    const ws = new WebSocket(`ws://localhost:${port}`);
    const messages: any[] = [];
    ws.onmessage = (evt) => messages.push(JSON.parse(evt.data as string));
    await new Promise<void>((resolve) => { ws.onopen = () => resolve(); });
    await new Promise((r) => setTimeout(r, 50));

    await publisher.playerJoined('aabb', 0);
    await publisher.territoryClaimed({ x: 0, y: 0 }, 'n-0.0.0', 'aabb', 'CRYSTAL', 1, 1);
    await publisher.structureBuilt({ x: 0, y: 0 }, 'n-0.0.0', 'extractor', 1, 'aabb', 2);
    await new Promise((r) => setTimeout(r, 50));

    ws.close();

    const events = messages.filter((m) => m.type === 'event');
    expect(events.length).toBe(3);
    expect(events.map((e: any) => e.event.event)).toEqual([
      'player:joined',
      'territory:claimed',
      'structure:built',
    ]);
  });

  it('snapshot + events reach late-joining browser', async () => {
    const port = nextPort();
    server = new SpectatorServer({ port });

    const snap: WorldSnapshot = {
      tick: 5,
      timestamp: Date.now(),
      gameState: 'active',
      seed: 'test',
      sectors: [{
        key: '0,0',
        coords: { x: 0, y: 0 },
        terrain: 'plains',
        nodes: [{
          nodeId: 'n-0.0.0',
          owner: 'aabb',
          resource: 'CRYSTAL',
          productionRate: 2,
          structures: [],
        }],
      }],
      players: [{ pubkeyHex: 'aabb', nodesOwned: 1, sectorsExplored: 1, inventory: {} }],
      alliances: [],
      leaderboard: [{ pubkeyHex: 'aabb', overall: 5, territory: 2, exploration: 2, cooperation: 1 }],
    };
    server.updateSnapshot(snap);
    await server.start();

    // Connect after snapshot is set
    const ws = new WebSocket(`ws://localhost:${port}`);
    const msg = await new Promise<any>((resolve) => {
      ws.onmessage = (evt) => resolve(JSON.parse(evt.data as string));
    });
    ws.close();

    expect(msg.type).toBe('snapshot');
    expect(msg.world.tick).toBe(5);
    expect(msg.world.sectors[0].nodes[0].owner).toBe('aabb');
    expect(msg.world.leaderboard[0].overall).toBe(5);
  });

  it('tick updates combine with events', async () => {
    const port = nextPort();
    server = new SpectatorServer({ port });
    await server.start();

    const ws = new WebSocket(`ws://localhost:${port}`);
    const messages: any[] = [];
    ws.onmessage = (evt) => messages.push(JSON.parse(evt.data as string));
    await new Promise<void>((resolve) => { ws.onopen = () => resolve(); });
    await new Promise((r) => setTimeout(r, 50));

    // Simulate a tick
    server.pushTick(1, Date.now());
    server.pushEvent({ event: 'territory:claimed', tick: 1, nodeId: 'n-0.0.0' });
    server.pushTick(2, Date.now());
    await new Promise((r) => setTimeout(r, 50));

    ws.close();

    const ticks = messages.filter((m) => m.type === 'tick');
    const events = messages.filter((m) => m.type === 'event');
    expect(ticks.length).toBe(2);
    expect(events.length).toBe(1);
    expect(ticks[0].tick).toBe(1);
    expect(ticks[1].tick).toBe(2);
  });
});
