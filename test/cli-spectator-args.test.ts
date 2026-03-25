/**
 * Tests for start-spectator.ts CLI argument parsing logic.
 */

import { describe, it, expect } from 'vitest';

/**
 * Simulate the argument parsing logic from start-spectator.ts.
 */
function parseSpectatorArgs(argv: string[]) {
  const port = parseInt(argv.find((a) => a.startsWith('--port='))?.split('=')[1] || '8080', 10);
  const nodePort = parseInt(argv.find((a) => a.startsWith('--node-port='))?.split('=')[1] || '9900', 10);
  return { port, nodePort };
}

/**
 * Simulate the argument parsing logic from start-host.ts.
 */
function parseHostArgs(argv: string[]) {
  const seed = argv.find((a) => a.startsWith('--seed='))?.split('=')[1];
  const tickInterval = parseInt(argv.find((a) => a.startsWith('--tick='))?.split('=')[1] || '60000', 10);
  const port = parseInt(argv.find((a) => a.startsWith('--port='))?.split('=')[1] || '9876', 10);
  const exploreRadius = parseInt(argv.find((a) => a.startsWith('--radius='))?.split('=')[1] || '0', 10);
  const spectatorPort = parseInt(argv.find((a) => a.startsWith('--spectator-port='))?.split('=')[1] || '8080', 10);
  return { seed, tickInterval, port, exploreRadius, spectatorPort };
}

describe('start-spectator.ts CLI argument parsing', () => {
  it('uses default port 8080', () => {
    const args = parseSpectatorArgs([]);
    expect(args.port).toBe(8080);
  });

  it('parses --port flag', () => {
    const args = parseSpectatorArgs(['--port=3000']);
    expect(args.port).toBe(3000);
  });

  it('uses default node-port 9900', () => {
    const args = parseSpectatorArgs([]);
    expect(args.nodePort).toBe(9900);
  });

  it('parses --node-port flag', () => {
    const args = parseSpectatorArgs(['--node-port=9950']);
    expect(args.nodePort).toBe(9950);
  });

  it('handles both flags together', () => {
    const args = parseSpectatorArgs(['--port=5000', '--node-port=5100']);
    expect(args.port).toBe(5000);
    expect(args.nodePort).toBe(5100);
  });

  it('ignores unknown flags', () => {
    const args = parseSpectatorArgs(['--unknown=123', '--port=4000']);
    expect(args.port).toBe(4000);
    expect(args.nodePort).toBe(9900);
  });
});

describe('start-host.ts --spectator-port argument', () => {
  it('defaults spectator port to 8080', () => {
    const args = parseHostArgs([]);
    expect(args.spectatorPort).toBe(8080);
  });

  it('parses --spectator-port flag', () => {
    const args = parseHostArgs(['--spectator-port=9090']);
    expect(args.spectatorPort).toBe(9090);
  });

  it('parses all host flags together', () => {
    const args = parseHostArgs([
      '--seed=abc123',
      '--tick=30000',
      '--port=9000',
      '--radius=25',
      '--spectator-port=7070',
    ]);
    expect(args.seed).toBe('abc123');
    expect(args.tickInterval).toBe(30000);
    expect(args.port).toBe(9000);
    expect(args.exploreRadius).toBe(25);
    expect(args.spectatorPort).toBe(7070);
  });
});
