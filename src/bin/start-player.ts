#!/usr/bin/env node
import { DriftPlayer } from '../player/drift-player.js';
import { Logger } from '../shared/logger.js';

const log = new Logger({ component: 'start-player' });

const args = process.argv.slice(2);
const port = parseInt(args.find((a) => a.startsWith('--port='))?.split('=')[1] || '0', 10);
const dataDir = args.find((a) => a.startsWith('--data='))?.split('=')[1];

const player = new DriftPlayer({
  port,
  ...(dataDir ? { dataDir } : {}),
});

process.on('unhandledRejection', (reason) => {
  log.error('Unhandled rejection', { reason: String(reason) });
});

process.on('SIGINT', async () => {
  log.info('Shutting down (SIGINT)...');
  try {
    await player.stop();
  } catch (err) {
    log.error('Error during shutdown', { error: String(err) });
  }
  process.exit(0);
});

process.on('SIGTERM', async () => {
  log.info('Shutting down (SIGTERM)...');
  try {
    await player.stop();
  } catch (err) {
    log.error('Error during shutdown', { error: String(err) });
  }
  process.exit(0);
});

player.start().catch((err) => {
  log.error('Failed to start player', { error: String(err) });
  process.exit(1);
});
