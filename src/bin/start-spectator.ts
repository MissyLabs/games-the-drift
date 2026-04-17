#!/usr/bin/env node
/**
 * CLI entry point for a standalone spectator web server.
 *
 * Usage:
 *   npx tsx src/bin/start-spectator.ts [--port=8080]
 *
 * The standalone spectator server subscribes to `game:drift/spectate` via its
 * own MagicNode and relays events to connected browsers over WebSocket.
 * It also serves the static spectator UI on HTTP.
 */

import { MagicNode } from 'leyline';
import { SpectatorServer, type WorldSnapshot } from '../spectator/spectator-server.js';
import { SPECTATE_TAG, GAME_TAG } from '../shared/constants.js';
import { decodePayload } from '../shared/messages.js';
import { Logger } from '../shared/logger.js';

const log = new Logger({ component: 'start-spectator' });

const args = process.argv.slice(2);
const port = parseInt(args.find((a) => a.startsWith('--port='))?.split('=')[1] || '8080', 10);
const nodePort = parseInt(args.find((a) => a.startsWith('--node-port='))?.split('=')[1] || '9900', 10);

const spectatorServer = new SpectatorServer({ port });

// Create a Leyline node to subscribe to the spectator feed.
const node = new MagicNode(
  {
    dataDir: './data/spectator',
    subscribedTags: [SPECTATE_TAG, GAME_TAG],
    listenAddresses: [
      `/ip4/0.0.0.0/tcp/${nodePort}`,
      `/ip4/0.0.0.0/tcp/${nodePort + 1}/ws`,
    ],
    enableWebSocket: true,
  },
  {
    onDirectMessage: () => { /* spectator doesn't handle DMs */ },
  },
);

process.on('unhandledRejection', (reason) => {
  log.error('Unhandled rejection', { reason: String(reason) });
});

async function shutdown() {
  log.info('Shutting down...');
  try {
    await spectatorServer.stop();
    await node.stop();
  } catch (err) {
    log.error('Error during shutdown', { error: String(err) });
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function main() {
  await node.start();
  await node.waitForPeers(1, 15_000);
  log.info('Leyline node started, subscribing to spectator feed');

  // Subscribe to spectator events and relay them to browsers.
  node.subscribe(SPECTATE_TAG);

  // Listen for spectator events on the spectate tag.
  node.onTag(SPECTATE_TAG, (msg) => {
    try {
      const event = decodePayload<Record<string, unknown>>(msg.payload);
      spectatorServer.pushEvent(event);

      // Update snapshot from map:overview events.
      if (event.event === 'map:overview') {
        const snapshot: WorldSnapshot = {
          tick: event.tick as number,
          timestamp: Date.now(),
          gameState: 'active',
          sectors: [],
          players: [],
          alliances: [],
          leaderboard: [],
        };
        spectatorServer.updateSnapshot(snapshot);
      }

      // Update leaderboard from leaderboard:update events.
      if (event.event === 'leaderboard:update' && event.leaderboard) {
        // Leaderboard updates are pushed as events to browsers.
      }
    } catch (err) {
      log.error('Failed to process spectator event', { error: String(err) });
    }
  });

  // Also listen for tick:update on the game tag.
  node.subscribe(GAME_TAG);
  node.onTag(GAME_TAG, (msg) => {
    try {
      const payload = decodePayload<Record<string, unknown>>(msg.payload);
      if (payload.type === 'tick:update') {
        spectatorServer.pushTick(
          payload.tick as number,
          payload.timestamp as number,
        );
      }
    } catch {
      /* ignore non-tick messages */
    }
  });

  await spectatorServer.start();
  log.info(`Spectator UI ready at http://localhost:${port}`);
}

main().catch((err) => {
  log.error('Failed to start spectator server', { error: String(err) });
  process.exit(1);
});
