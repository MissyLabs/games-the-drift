/**
 * Tests for SpectatorServer event replay buffer and heartbeat features.
 *
 * Covers:
 *   - getRecentEventCount() before and after pushEvent
 *   - Buffer cap at 50 events (FIFO eviction of oldest)
 *   - Late-joining browser receives snapshot + buffered recent events
 *   - Late-joining browser with empty buffer receives only the snapshot
 *   - Server lifecycle (start / stop cleans up ping interval)
 *   - Ping -> pong heartbeat over WebSocket
 *   - Security response headers for HTML and CSS files
 */

import { describe, it, expect, afterEach } from 'vitest';
import * as http from 'node:http';
import WebSocket from 'ws';
import { SpectatorServer, type WorldSnapshot } from '../src/spectator/spectator-server.js';

// ---------------------------------------------------------------------------
// Port allocation — stay clear of other test files (18100+, 18600+)
// ---------------------------------------------------------------------------

let portCounter = 19000;
function nextPort(): number {
  return portCounter++;
}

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

/**
 * Collect the first `count` messages from a ws WebSocket, resolving once all
 * have arrived or rejecting after `timeoutMs`.
 */
function collectMessages(
  ws: WebSocket,
  count: number,
  timeoutMs = 3000,
): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const msgs: unknown[] = [];
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for ${count} messages (got ${msgs.length})`)),
      timeoutMs,
    );
    ws.on('message', (raw) => {
      msgs.push(JSON.parse(raw.toString()));
      if (msgs.length >= count) {
        clearTimeout(timer);
        resolve(msgs);
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/**
 * Wait until the WebSocket connection is open, or reject after timeoutMs.
 */
function waitForOpen(ws: WebSocket, timeoutMs = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (ws.readyState === WebSocket.OPEN) {
      resolve();
      return;
    }
    const timer = setTimeout(() => reject(new Error('WebSocket open timeout')), timeoutMs);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve();
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/**
 * Wait for a specific duration (ms). Use sparingly — only where a tiny settling
 * window is genuinely needed between async network operations.
 */
function settle(ms = 50): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Perform an HTTP GET and resolve with the IncomingMessage (headers + status).
 * The response body is consumed and discarded so the socket is freed.
 */
function httpGet(url: string): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      // Drain the body so the socket closes cleanly.
      res.resume();
      res.once('end', () => resolve(res));
    });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// Event Replay Buffer — unit-level (no network required)
// ---------------------------------------------------------------------------

describe('SpectatorServer — event replay buffer (unit)', () => {
  it('getRecentEventCount() is 0 on a fresh instance', () => {
    const server = new SpectatorServer({ port: nextPort() });
    expect(server.getRecentEventCount()).toBe(0);
  });

  it('pushEvent increments getRecentEventCount()', () => {
    const server = new SpectatorServer({ port: nextPort() });
    server.pushEvent({ event: 'territory:claimed', tick: 1 });
    expect(server.getRecentEventCount()).toBe(1);
  });

  it('getRecentEventCount() reflects the exact number of pushed events', () => {
    const server = new SpectatorServer({ port: nextPort() });
    for (let i = 0; i < 5; i++) {
      server.pushEvent({ event: 'tick:resource', tick: i });
    }
    expect(server.getRecentEventCount()).toBe(5);
  });

  it('buffer caps at 50 after pushing 60 events', () => {
    const server = new SpectatorServer({ port: nextPort() });
    for (let i = 0; i < 60; i++) {
      server.pushEvent({ event: 'test:event', seq: i });
    }
    expect(server.getRecentEventCount()).toBe(50);
  });

  it('oldest events are dropped (FIFO) when buffer exceeds 50', () => {
    const server = new SpectatorServer({ port: nextPort() });
    for (let i = 0; i < 60; i++) {
      server.pushEvent({ event: 'test:event', seq: i });
    }

    // Access the internal ring buffer directly to verify FIFO eviction.
    const buffer = (server as unknown as { recentEvents: Array<Record<string, unknown>> })
      .recentEvents;

    // The first surviving event should be seq=10 (events 0-9 were evicted).
    expect(buffer[0].seq).toBe(10);
    // The last surviving event should be seq=59.
    expect(buffer[buffer.length - 1].seq).toBe(59);
  });
});

// ---------------------------------------------------------------------------
// Event Replay Buffer — integration (late-joining clients)
// ---------------------------------------------------------------------------

describe('SpectatorServer — late-join replay (integration)', () => {
  let server: SpectatorServer;

  afterEach(async () => {
    if (server?.isRunning()) {
      await server.stop();
    }
  });

  it('late-joining browser receives snapshot then all buffered recent events', async () => {
    const port = nextPort();
    server = new SpectatorServer({ port });
    server.updateSnapshot(makeSnapshot({ tick: 7, gameState: 'active' }));

    // Buffer 3 events before any client connects.
    server.pushEvent({ event: 'territory:claimed', tick: 5, nodeId: 'n-0.0.0' });
    server.pushEvent({ event: 'structure:built', tick: 6, nodeId: 'n-0.0.1' });
    server.pushEvent({ event: 'territory:claimed', tick: 7, nodeId: 'n-1.0.0' });

    await server.start();

    const ws = new WebSocket(`ws://localhost:${port}`);
    // Expect 1 snapshot + 3 replayed events = 4 total messages.
    const messages = await collectMessages(ws, 4);
    ws.close();

    const [snap, ...events] = messages as Array<{ type: string; world?: WorldSnapshot; event?: Record<string, unknown> }>;
    expect(snap.type).toBe('snapshot');
    expect(snap.world!.tick).toBe(7);
    expect(snap.world!.gameState).toBe('active');

    expect(events).toHaveLength(3);
    expect(events.every((m) => m.type === 'event')).toBe(true);
    expect(events[0].event!['event']).toBe('territory:claimed');
    expect(events[1].event!['event']).toBe('structure:built');
    expect(events[2].event!['event']).toBe('territory:claimed');
  });

  it('late-joining browser with empty buffer receives only the snapshot', async () => {
    const port = nextPort();
    server = new SpectatorServer({ port });
    server.updateSnapshot(makeSnapshot({ tick: 1, gameState: 'lobby' }));
    await server.start();

    const ws = new WebSocket(`ws://localhost:${port}`);
    // Collect the snapshot then wait briefly to confirm no more messages arrive.
    const [snap] = await collectMessages(ws, 1);
    await settle(100);

    // No additional messages should have been queued.
    const extra: unknown[] = [];
    ws.on('message', (raw) => extra.push(JSON.parse(raw.toString())));
    await settle(100);
    ws.close();

    expect((snap as { type: string }).type).toBe('snapshot');
    expect(extra).toHaveLength(0);
    expect(server.getRecentEventCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// WebSocket Heartbeat
// ---------------------------------------------------------------------------

describe('SpectatorServer — WebSocket heartbeat', () => {
  let server: SpectatorServer;

  afterEach(async () => {
    if (server?.isRunning()) {
      await server.stop();
    }
  });

  it('server starts without errors', async () => {
    const port = nextPort();
    server = new SpectatorServer({ port });
    await expect(server.start()).resolves.toBeUndefined();
    expect(server.isRunning()).toBe(true);
  });

  it('connected client receives pong in response to ping', async () => {
    const port = nextPort();
    server = new SpectatorServer({ port });
    await server.start();

    const ws = new WebSocket(`ws://localhost:${port}`);
    await waitForOpen(ws);

    const pongReceived = await new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Pong timeout')), 3000);
      ws.once('pong', () => {
        clearTimeout(timer);
        resolve(true);
      });
      ws.ping();
    });

    ws.close();
    expect(pongReceived).toBe(true);
  });

  it('stop() clears the ping interval', async () => {
    const port = nextPort();
    server = new SpectatorServer({ port });
    await server.start();

    // Confirm the interval is active while running.
    expect(
      (server as unknown as { pingInterval: ReturnType<typeof setInterval> | null }).pingInterval,
    ).not.toBeNull();

    await server.stop();

    // After stop the interval reference must be cleared.
    expect(
      (server as unknown as { pingInterval: ReturnType<typeof setInterval> | null }).pingInterval,
    ).toBeNull();
    expect(server.isRunning()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Security Headers
// ---------------------------------------------------------------------------

describe('SpectatorServer — security headers', () => {
  let server: SpectatorServer;
  let port: number;

  afterEach(async () => {
    if (server?.isRunning()) {
      await server.stop();
    }
  });

  async function startAndGet(path: string): Promise<http.IncomingMessage> {
    port = nextPort();
    server = new SpectatorServer({ port });
    await server.start();
    return httpGet(`http://localhost:${port}${path}`);
  }

  it('HTML files include Content-Security-Policy header', async () => {
    const res = await startAndGet('/');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
  });

  it('HTML files include X-Content-Type-Options: nosniff', async () => {
    const res = await startAndGet('/');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('HTML files include X-Frame-Options: SAMEORIGIN', async () => {
    const res = await startAndGet('/');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('HTML files include Cache-Control: no-cache', async () => {
    const res = await startAndGet('/');
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('CSS files include Cache-Control: public, max-age=300', async () => {
    const res = await startAndGet('/style.css');
    expect(res.headers['cache-control']).toBe('public, max-age=300');
  });

  it('CSS files do not receive a Content-Security-Policy header', async () => {
    const res = await startAndGet('/style.css');
    // CSP is only emitted for HTML documents.
    expect(res.headers['content-security-policy']).toBeUndefined();
  });

  it('CSS files still include X-Content-Type-Options: nosniff', async () => {
    const res = await startAndGet('/style.css');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
