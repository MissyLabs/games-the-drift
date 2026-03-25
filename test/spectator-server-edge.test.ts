/**
 * Edge case tests for SpectatorServer.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SpectatorServer, type WorldSnapshot } from '../src/spectator/spectator-server.js';

let portCounter = 18300;
function nextPort() { return portCounter++; }

function makeSnapshot(overrides: Partial<WorldSnapshot> = {}): WorldSnapshot {
  return {
    tick: 0,
    timestamp: Date.now(),
    gameState: 'lobby',
    sectors: [],
    players: [],
    alliances: [],
    leaderboard: [],
    ...overrides,
  };
}

describe('SpectatorServer edge cases', () => {
  let server: SpectatorServer;
  let port: number;

  beforeEach(async () => {
    port = nextPort();
    server = new SpectatorServer({ port });
    await server.start();
  });

  afterEach(async () => {
    await server.stop();
  });

  it('handles rapid event pushing', async () => {
    const ws = new WebSocket(`ws://localhost:${port}`);
    const messages: any[] = [];

    ws.onmessage = (evt) => messages.push(JSON.parse(evt.data as string));
    await new Promise<void>((resolve) => { ws.onopen = () => resolve(); });
    await new Promise((r) => setTimeout(r, 50));

    // Push 50 events rapidly
    for (let i = 0; i < 50; i++) {
      server.pushEvent({ event: 'test', tick: i });
    }

    await new Promise((r) => setTimeout(r, 200));
    ws.close();

    // Should receive snapshot + 50 events
    const events = messages.filter((m) => m.type === 'event');
    expect(events.length).toBe(50);
  });

  it('handles client disconnect during broadcast', async () => {
    const ws = new WebSocket(`ws://localhost:${port}`);
    await new Promise<void>((resolve) => { ws.onopen = () => resolve(); });
    await new Promise((r) => setTimeout(r, 30));

    // Close connection then push event
    ws.close();
    await new Promise((r) => setTimeout(r, 30));

    // Should not throw
    expect(() => server.pushEvent({ event: 'after:close', tick: 1 })).not.toThrow();
    expect(() => server.pushTick(1, Date.now())).not.toThrow();
  });

  it('snapshot updates are reflected for new connections', async () => {
    server.updateSnapshot(makeSnapshot({ tick: 100, gameState: 'active' }));

    const ws = new WebSocket(`ws://localhost:${port}`);
    const msg = await new Promise<any>((resolve) => {
      ws.onmessage = (evt) => resolve(JSON.parse(evt.data as string));
    });
    ws.close();

    expect(msg.world.tick).toBe(100);
    expect(msg.world.gameState).toBe('active');
  });

  it('handles snapshot with full sector data', async () => {
    const fullSnapshot = makeSnapshot({
      tick: 42,
      gameState: 'active',
      seed: 'abc123',
      sectors: Array.from({ length: 9 }, (_, i) => ({
        key: `${i % 3 - 1},${Math.floor(i / 3) - 1}`,
        coords: { x: i % 3 - 1, y: Math.floor(i / 3) - 1 },
        terrain: 'plains' as const,
        nodes: Array.from({ length: 4 }, (_, j) => ({
          nodeId: `n-${i}-${j}`,
          owner: j === 0 ? 'aabb' : null,
          resource: 'CRYSTAL',
          productionRate: 2,
          structures: j === 0 ? [{ type: 'extractor', level: 1, health: 100, buildProgress: 100 }] : [],
        })),
      })),
      players: [{ pubkeyHex: 'aabb', nodesOwned: 9, sectorsExplored: 9, inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 25 } }],
      leaderboard: [{ pubkeyHex: 'aabb', overall: 50, territory: 20, exploration: 15, cooperation: 15 }],
    });

    server.updateSnapshot(fullSnapshot);

    const ws = new WebSocket(`ws://localhost:${port}`);
    const msg = await new Promise<any>((resolve) => {
      ws.onmessage = (evt) => resolve(JSON.parse(evt.data as string));
    });
    ws.close();

    expect(msg.world.sectors).toHaveLength(9);
    expect(msg.world.sectors[0].nodes).toHaveLength(4);
    expect(msg.world.players[0].inventory.CRYSTAL).toBe(100);
  });

  it('double stop is safe', async () => {
    await server.stop();
    await expect(server.stop()).resolves.toBeUndefined();
  });

  it('serves index.html for root path', async () => {
    const res = await fetch(`http://localhost:${port}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
  });

  it('handles concurrent WebSocket connections', async () => {
    const clients: WebSocket[] = [];
    const snapshots: any[] = [];

    for (let i = 0; i < 5; i++) {
      const ws = new WebSocket(`ws://localhost:${port}`);
      clients.push(ws);
      ws.onmessage = (evt) => {
        const msg = JSON.parse(evt.data as string);
        if (msg.type === 'snapshot') snapshots.push(msg);
      };
    }

    await new Promise((r) => setTimeout(r, 200));

    expect(server.getClientCount()).toBe(5);
    expect(snapshots.length).toBe(5);

    clients.forEach((ws) => ws.close());
    await new Promise((r) => setTimeout(r, 100));
    expect(server.getClientCount()).toBe(0);
  });
});

describe('SpectatorServer not started edge cases', () => {
  it('stop before start is safe', async () => {
    const server = new SpectatorServer({ port: nextPort() });
    await expect(server.stop()).resolves.toBeUndefined();
  });

  it('pushEvent before start does not throw', () => {
    const server = new SpectatorServer({ port: nextPort() });
    expect(() => server.pushEvent({ event: 'test', tick: 1 })).not.toThrow();
  });

  it('pushTick before start does not throw', () => {
    const server = new SpectatorServer({ port: nextPort() });
    expect(() => server.pushTick(1, Date.now())).not.toThrow();
  });
});
