#!/usr/bin/env node
import { DriftHost } from '../host/drift-host.js';

const args = process.argv.slice(2);
const seed = args.find((a) => a.startsWith('--seed='))?.split('=')[1];
const tickInterval = parseInt(args.find((a) => a.startsWith('--tick='))?.split('=')[1] || '60000', 10);
const port = parseInt(args.find((a) => a.startsWith('--port='))?.split('=')[1] || '9876', 10);
const exploreRadius = parseInt(args.find((a) => a.startsWith('--radius='))?.split('=')[1] || '0', 10);

const host = new DriftHost({
  seed,
  tickInterval,
  port,
  exploreRadius,
});

process.on('SIGINT', async () => {
  console.log('\nShutting down...');
  await host.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  await host.stop();
  process.exit(0);
});

host.start().catch((err) => {
  console.error('Failed to start host:', err);
  process.exit(1);
});
