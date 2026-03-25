#!/usr/bin/env node
import { DriftHost } from '../host/drift-host.js';
import { Logger } from '../shared/logger.js';

const log = new Logger({ component: 'start-host' });

const args = process.argv.slice(2);
const seed = args.find((a) => a.startsWith('--seed='))?.split('=')[1];
const tickInterval = parseInt(args.find((a) => a.startsWith('--tick='))?.split('=')[1] || '60000', 10);
const port = parseInt(args.find((a) => a.startsWith('--port='))?.split('=')[1] || '9876', 10);
const exploreRadius = parseInt(args.find((a) => a.startsWith('--radius='))?.split('=')[1] || '0', 10);
const spectatorPort = parseInt(args.find((a) => a.startsWith('--spectator-port='))?.split('=')[1] || '8080', 10);

const host = new DriftHost({
  seed,
  tickInterval,
  port,
  exploreRadius,
  spectatorPort,
});

process.on('unhandledRejection', (reason) => {
  log.error('Unhandled rejection', { reason: String(reason) });
});

process.on('SIGINT', async () => {
  log.info('Shutting down (SIGINT)...');
  try {
    await host.stop();
  } catch (err) {
    log.error('Error during shutdown', { error: String(err) });
  }
  process.exit(0);
});

process.on('SIGTERM', async () => {
  log.info('Shutting down (SIGTERM)...');
  try {
    await host.stop();
  } catch (err) {
    log.error('Error during shutdown', { error: String(err) });
  }
  process.exit(0);
});

host.start().catch((err) => {
  log.error('Failed to start host', { error: String(err) });
  process.exit(1);
});
