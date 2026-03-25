/**
 * SpectatorServer -- HTTP + WebSocket server for human spectators.
 *
 * Subscribes to `game:drift/spectate` via its own MagicNode (or accepts events
 * pushed directly from a host) and relays them to connected browsers over
 * WebSocket.  Also serves the static client-side UI from `public/`.
 *
 * New browser connections receive an immediate `snapshot` message containing
 * the current world state so they don't need to wait for the next tick.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { Logger } from '../shared/logger.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** World snapshot sent to newly connected browsers. */
export interface WorldSnapshot {
  tick: number;
  timestamp: number;
  gameState: string;
  seed?: string;
  /** Milliseconds between game ticks. */
  tickInterval?: number;
  /** Unix ms when the game started (lobby → active transition). */
  startTime?: number;
  sectors: Array<{
    key: string;
    coords: { x: number; y: number };
    terrain: string;
    nodes: Array<{
      nodeId: string;
      owner: string | null;
      resource: string;
      productionRate: number;
      structures: Array<{ type: string; level: number; health: number; buildProgress: number }>;
    }>;
  }>;
  players: Array<{
    pubkeyHex: string;
    nodesOwned: number;
    sectorsExplored: number;
    inventory: Record<string, number>;
  }>;
  alliances: Array<{
    id: string;
    name: string;
    members: string[];
  }>;
  leaderboard: Array<{
    pubkeyHex: string;
    overall: number;
    territory: number;
    exploration: number;
    cooperation: number;
  }>;
}

/** Message sent from server to browser. */
export type SpectatorWsMessage =
  | { type: 'snapshot'; world: WorldSnapshot }
  | { type: 'event'; event: Record<string, unknown> }
  | { type: 'tick'; tick: number; timestamp: number };

/** Options for SpectatorServer. */
export interface SpectatorServerOptions {
  /** HTTP port to listen on. Defaults to 8080. */
  port?: number;
  /** Host to bind to. Defaults to '0.0.0.0'. */
  host?: string;
}

// ---------------------------------------------------------------------------
// MIME types
// ---------------------------------------------------------------------------

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// ---------------------------------------------------------------------------
// SpectatorServer
// ---------------------------------------------------------------------------

export class SpectatorServer {
  private readonly log = new Logger({ component: 'SpectatorServer' });
  private readonly port: number;
  private readonly bindHost: string;
  private readonly publicDir: string;
  private server: ReturnType<typeof createServer> | null = null;
  private wss: WebSocketServer | null = null;
  private clients: Set<WebSocket> = new Set();
  private pingInterval: ReturnType<typeof setInterval> | null = null;
  /** Ring buffer of recent events for late-joining browsers. */
  private readonly recentEvents: Array<Record<string, unknown>> = [];
  private readonly maxRecentEvents = 50;
  private snapshot: WorldSnapshot = {
    tick: 0,
    timestamp: Date.now(),
    gameState: 'lobby',
    sectors: [],
    players: [],
    alliances: [],
    leaderboard: [],
  };

  constructor(options: SpectatorServerOptions = {}) {
    this.port = options.port ?? 8080;
    this.bindHost = options.host ?? '0.0.0.0';
    // Resolve the public/ directory relative to this file.
    const thisDir = typeof __dirname !== 'undefined'
      ? __dirname
      : fileURLToPath(new URL('.', import.meta.url));
    this.publicDir = join(thisDir, 'public');
  }

  /**
   * Start the HTTP + WebSocket server.
   */
  async start(): Promise<void> {
    this.server = createServer((req, res) => this.handleHttp(req, res));
    this.wss = new WebSocketServer({ server: this.server });

    this.wss.on('connection', (ws: WebSocket) => {
      this.clients.add(ws);
      (ws as WebSocket & { isAlive: boolean }).isAlive = true;
      this.log.info('Browser connected', { clients: this.clients.size });

      // Send current snapshot immediately, then replay recent events.
      this.send(ws, { type: 'snapshot', world: this.snapshot });
      for (const event of this.recentEvents) {
        this.send(ws, { type: 'event', event });
      }

      ws.on('pong', () => {
        (ws as WebSocket & { isAlive: boolean }).isAlive = true;
      });

      ws.on('close', () => {
        this.clients.delete(ws);
        this.log.info('Browser disconnected', { clients: this.clients.size });
      });

      ws.on('error', (err) => {
        this.log.error('WebSocket error', { error: String(err) });
        this.clients.delete(ws);
      });
    });

    // Heartbeat: detect dead connections every 30 seconds.
    this.pingInterval = setInterval(() => {
      for (const ws of this.clients) {
        const alive = (ws as WebSocket & { isAlive: boolean });
        if (!alive.isAlive) {
          this.clients.delete(ws);
          try { ws.terminate(); } catch { /* ignore */ }
          continue;
        }
        alive.isAlive = false;
        try { ws.ping(); } catch { /* ignore */ }
      }
    }, 30_000);

    return new Promise<void>((resolve) => {
      this.server!.listen(this.port, this.bindHost, () => {
        this.log.info(`Spectator UI available at http://localhost:${this.port}`);
        resolve();
      });
    });
  }

  /**
   * Stop the server and disconnect all clients.
   */
  async stop(): Promise<void> {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }

    for (const ws of this.clients) {
      try { ws.close(); } catch { /* ignore */ }
    }
    this.clients.clear();

    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }

    return new Promise<void>((resolve) => {
      if (this.server) {
        this.server.close(() => {
          this.server = null;
          resolve();
        });
      } else {
        resolve();
      }
    });
  }

  /**
   * Update the cached world snapshot. Called by the host (or Leyline subscriber)
   * whenever authoritative state changes.
   */
  updateSnapshot(snapshot: WorldSnapshot): void {
    this.snapshot = snapshot;
  }

  /**
   * Push a spectator event to all connected browsers and buffer it
   * for late-joining clients.
   */
  pushEvent(event: Record<string, unknown>): void {
    // Buffer for late-joiners.
    this.recentEvents.push(event);
    if (this.recentEvents.length > this.maxRecentEvents) {
      this.recentEvents.shift();
    }
    const msg: SpectatorWsMessage = { type: 'event', event };
    this.broadcast(msg);
  }

  /**
   * Push a tick notification to all connected browsers.
   */
  pushTick(tick: number, timestamp: number): void {
    const msg: SpectatorWsMessage = { type: 'tick', tick, timestamp };
    this.broadcast(msg);
  }

  /** Number of connected browser clients. */
  getClientCount(): number {
    return this.clients.size;
  }

  /** Whether the server is running. */
  isRunning(): boolean {
    return this.server !== null && this.server.listening;
  }

  /** The port the server is listening on. */
  getPort(): number {
    return this.port;
  }

  /** Number of recent events in the replay buffer. */
  getRecentEventCount(): number {
    return this.recentEvents.length;
  }

  // -------------------------------------------------------------------------
  // Private
  // -------------------------------------------------------------------------

  private broadcast(msg: SpectatorWsMessage): void {
    const json = JSON.stringify(msg);
    for (const ws of this.clients) {
      try {
        if (ws.readyState === ws.OPEN) {
          ws.send(json);
        }
      } catch {
        /* ignore send failures */
      }
    }
  }

  private send(ws: WebSocket, msg: SpectatorWsMessage): void {
    try {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    } catch {
      /* ignore */
    }
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? '/';
    // Decode URL-encoded characters first, then sanitize.
    const decoded = decodeURIComponent(url.split('?')[0]);
    const path = decoded === '/' ? '/index.html' : decoded;

    // Only serve files from the public directory.
    // Strip directory traversal sequences and normalize slashes.
    const safePath = path.replace(/\.\./g, '').replace(/\/+/g, '/');
    const filePath = join(this.publicDir, safePath);

    // Verify the resolved path is still within publicDir.
    if (!filePath.startsWith(this.publicDir)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    try {
      const data = await readFile(filePath);
      const ext = extname(filePath);
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      const headers: Record<string, string> = {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
      };
      // CSP for HTML documents only — restrict to self and inline styles
      if (ext === '.html') {
        headers['Content-Security-Policy'] = "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:";
      }
      res.writeHead(200, headers);
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
    }
  }
}
