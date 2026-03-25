/**
 * Tests for the SpectatorServer (HTTP + WebSocket).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SpectatorServer, type WorldSnapshot } from '../src/spectator/spectator-server.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

// Use dynamic ports to avoid conflicts.
let portCounter = 18100;
function nextPort(): number {
  return portCounter++;
}

// ---------------------------------------------------------------------------
// Unit tests (no network)
// ---------------------------------------------------------------------------

describe('SpectatorServer unit tests', () => {
  it('defaults port to 8080', () => {
    const server = new SpectatorServer();
    expect(server.getPort()).toBe(8080);
  });

  it('accepts custom port', () => {
    const server = new SpectatorServer({ port: 9999 });
    expect(server.getPort()).toBe(9999);
  });

  it('is not running before start', () => {
    const server = new SpectatorServer();
    expect(server.isRunning()).toBe(false);
  });

  it('has zero clients initially', () => {
    const server = new SpectatorServer();
    expect(server.getClientCount()).toBe(0);
  });

  it('updateSnapshot stores the snapshot', () => {
    const server = new SpectatorServer();
    const snap = makeSnapshot({ tick: 42, gameState: 'active' });
    server.updateSnapshot(snap);
    // Verify via the internal field (since there's no getter, we access it for test)
    expect((server as any).snapshot.tick).toBe(42);
    expect((server as any).snapshot.gameState).toBe('active');
  });

  it('pushEvent does not throw with no clients', () => {
    const server = new SpectatorServer();
    expect(() => {
      server.pushEvent({ event: 'territory:claimed', tick: 1, nodeId: 'n-0.0.0' });
    }).not.toThrow();
  });

  it('pushTick does not throw with no clients', () => {
    const server = new SpectatorServer();
    expect(() => {
      server.pushTick(5, Date.now());
    }).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Integration tests (HTTP + WebSocket)
// ---------------------------------------------------------------------------

describe('SpectatorServer HTTP tests', () => {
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

  it('starts and is running', () => {
    expect(server.isRunning()).toBe(true);
  });

  it('serves index.html on /', async () => {
    const res = await fetch(`http://localhost:${port}/`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('The Drift');
    expect(text).toContain('sector-grid');
    expect(res.headers.get('content-type')).toContain('text/html');
  });

  it('serves style.css', async () => {
    const res = await fetch(`http://localhost:${port}/style.css`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('--bg-primary');
    expect(res.headers.get('content-type')).toContain('text/css');
  });

  it('serves app.js', async () => {
    const res = await fetch(`http://localhost:${port}/app.js`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('WebSocket');
    expect(res.headers.get('content-type')).toContain('javascript');
  });

  it('returns 404 for unknown paths', async () => {
    const res = await fetch(`http://localhost:${port}/nonexistent.html`);
    expect(res.status).toBe(404);
  });

  it('prevents directory traversal', async () => {
    const res = await fetch(`http://localhost:${port}/../../../etc/passwd`);
    expect(res.status).toBe(404);
  });

  it('stops cleanly', async () => {
    await server.stop();
    expect(server.isRunning()).toBe(false);
    // Prevent double-stop in afterEach
    server = new SpectatorServer({ port: nextPort() });
  });
});

describe('SpectatorServer WebSocket tests', () => {
  let server: SpectatorServer;
  let port: number;

  beforeEach(async () => {
    port = nextPort();
    server = new SpectatorServer({ port });
    server.updateSnapshot(makeSnapshot({ tick: 10, gameState: 'active' }));
    await server.start();
  });

  afterEach(async () => {
    await server.stop();
  });

  it('sends snapshot on connect', async () => {
    const ws = new WebSocket(`ws://localhost:${port}`);
    const msg = await new Promise<any>((resolve, reject) => {
      ws.onmessage = (evt) => resolve(JSON.parse(evt.data as string));
      ws.onerror = reject;
      setTimeout(() => reject(new Error('timeout')), 3000);
    });
    ws.close();

    expect(msg.type).toBe('snapshot');
    expect(msg.world.tick).toBe(10);
    expect(msg.world.gameState).toBe('active');
  });

  it('tracks client count', async () => {
    const ws = new WebSocket(`ws://localhost:${port}`);
    await new Promise<void>((resolve) => { ws.onopen = () => resolve(); });
    // Wait a bit for the server to register the connection
    await new Promise((r) => setTimeout(r, 50));
    expect(server.getClientCount()).toBe(1);
    ws.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(server.getClientCount()).toBe(0);
  });

  it('pushEvent reaches connected clients', async () => {
    const ws = new WebSocket(`ws://localhost:${port}`);
    const messages: any[] = [];

    // Collect messages
    ws.onmessage = (evt) => {
      messages.push(JSON.parse(evt.data as string));
    };

    await new Promise<void>((resolve) => { ws.onopen = () => resolve(); });
    await new Promise((r) => setTimeout(r, 50)); // Wait for snapshot

    // Push an event
    server.pushEvent({ event: 'territory:claimed', tick: 11, nodeId: 'n-0.0.0', claimedBy: 'abc' });
    await new Promise((r) => setTimeout(r, 50));

    ws.close();

    // First message is snapshot, second is the event
    expect(messages.length).toBeGreaterThanOrEqual(2);
    const eventMsg = messages.find((m) => m.type === 'event');
    expect(eventMsg).toBeDefined();
    expect(eventMsg.event.event).toBe('territory:claimed');
    expect(eventMsg.event.nodeId).toBe('n-0.0.0');
  });

  it('pushTick reaches connected clients', async () => {
    const ws = new WebSocket(`ws://localhost:${port}`);
    const messages: any[] = [];

    ws.onmessage = (evt) => {
      messages.push(JSON.parse(evt.data as string));
    };

    await new Promise<void>((resolve) => { ws.onopen = () => resolve(); });
    await new Promise((r) => setTimeout(r, 50));

    server.pushTick(42, 1711100000000);
    await new Promise((r) => setTimeout(r, 50));

    ws.close();

    const tickMsg = messages.find((m) => m.type === 'tick');
    expect(tickMsg).toBeDefined();
    expect(tickMsg.tick).toBe(42);
    expect(tickMsg.timestamp).toBe(1711100000000);
  });

  it('multiple clients receive broadcast', async () => {
    const ws1 = new WebSocket(`ws://localhost:${port}`);
    const ws2 = new WebSocket(`ws://localhost:${port}`);
    const msgs1: any[] = [];
    const msgs2: any[] = [];

    ws1.onmessage = (evt) => msgs1.push(JSON.parse(evt.data as string));
    ws2.onmessage = (evt) => msgs2.push(JSON.parse(evt.data as string));

    await Promise.all([
      new Promise<void>((resolve) => { ws1.onopen = () => resolve(); }),
      new Promise<void>((resolve) => { ws2.onopen = () => resolve(); }),
    ]);
    await new Promise((r) => setTimeout(r, 50));

    expect(server.getClientCount()).toBe(2);

    server.pushEvent({ event: 'test:broadcast', tick: 1 });
    await new Promise((r) => setTimeout(r, 50));

    ws1.close();
    ws2.close();

    const ev1 = msgs1.find((m) => m.type === 'event' && m.event.event === 'test:broadcast');
    const ev2 = msgs2.find((m) => m.type === 'event' && m.event.event === 'test:broadcast');
    expect(ev1).toBeDefined();
    expect(ev2).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// WorldSnapshot tests
// ---------------------------------------------------------------------------

describe('WorldSnapshot structure', () => {
  it('has all required fields', () => {
    const snap = makeSnapshot({
      tick: 5,
      gameState: 'active',
      seed: 'abc123',
      sectors: [
        {
          key: '0,0',
          coords: { x: 0, y: 0 },
          terrain: 'plains',
          nodes: [
            {
              nodeId: 'n-0.0.0',
              owner: 'aabb',
              resource: 'CRYSTAL',
              productionRate: 2,
              structures: [{ type: 'extractor', level: 1, health: 100, buildProgress: 100 }],
            },
          ],
        },
      ],
      players: [{ pubkeyHex: 'aabb', nodesOwned: 1, sectorsExplored: 1, inventory: { CRYSTAL: 10 } }],
      alliances: [{ id: 'a1', name: 'TestAlliance', members: ['aabb', 'ccdd'] }],
      leaderboard: [{ pubkeyHex: 'aabb', overall: 10, territory: 4, exploration: 3, cooperation: 3 }],
    });

    expect(snap.sectors).toHaveLength(1);
    expect(snap.sectors[0].nodes[0].structures[0].type).toBe('extractor');
    expect(snap.players[0].inventory.CRYSTAL).toBe(10);
    expect(snap.alliances[0].members).toHaveLength(2);
    expect(snap.leaderboard[0].overall).toBe(10);
  });
});
