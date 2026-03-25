#!/usr/bin/env node
import { DriftPlayer } from '../player/drift-player.js';

const args = process.argv.slice(2);
const port = parseInt(args.find((a) => a.startsWith('--port='))?.split('=')[1] || '0', 10);
const dataDir = args.find((a) => a.startsWith('--data='))?.split('=')[1];

const player = new DriftPlayer({
  port,
  ...(dataDir ? { dataDir } : {}),
});

process.on('SIGINT', async () => {
  console.log('\nShutting down...');
  await player.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  await player.stop();
  process.exit(0);
});

player.start().catch((err) => {
  console.error('Failed to start player:', err);
  process.exit(1);
});
