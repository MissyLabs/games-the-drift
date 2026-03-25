/**
 * CLI argument parsing tests for start-host.ts and start-player.ts.
 *
 * Tests the argument extraction patterns used in both CLI entry points
 * without actually starting MagicNode instances.
 */

import { describe, it, expect } from 'vitest';

// ---------------------------------------------------------------------------
// Extract the arg-parsing logic used in start-host.ts and start-player.ts
// into testable functions.
// ---------------------------------------------------------------------------

function parseHostArgs(argv: string[]) {
  const args = argv;
  const seed = args.find((a) => a.startsWith('--seed='))?.split('=')[1];
  const tickInterval = parseInt(args.find((a) => a.startsWith('--tick='))?.split('=')[1] || '60000', 10);
  const port = parseInt(args.find((a) => a.startsWith('--port='))?.split('=')[1] || '9876', 10);
  const exploreRadius = parseInt(args.find((a) => a.startsWith('--radius='))?.split('=')[1] || '0', 10);
  return { seed, tickInterval, port, exploreRadius };
}

function parsePlayerArgs(argv: string[]) {
  const args = argv;
  const port = parseInt(args.find((a) => a.startsWith('--port='))?.split('=')[1] || '0', 10);
  const dataDir = args.find((a) => a.startsWith('--data='))?.split('=')[1];
  return { port, dataDir };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('CLI argument parsing', () => {
  describe('host arguments', () => {
    it('parses all arguments', () => {
      const result = parseHostArgs([
        '--seed=abc123',
        '--tick=30000',
        '--port=1234',
        '--radius=25',
      ]);

      expect(result.seed).toBe('abc123');
      expect(result.tickInterval).toBe(30000);
      expect(result.port).toBe(1234);
      expect(result.exploreRadius).toBe(25);
    });

    it('uses defaults when no arguments provided', () => {
      const result = parseHostArgs([]);

      expect(result.seed).toBeUndefined();
      expect(result.tickInterval).toBe(60000);
      expect(result.port).toBe(9876);
      expect(result.exploreRadius).toBe(0);
    });

    it('handles partial arguments', () => {
      const result = parseHostArgs(['--seed=myseed', '--port=5000']);

      expect(result.seed).toBe('myseed');
      expect(result.tickInterval).toBe(60000);
      expect(result.port).toBe(5000);
      expect(result.exploreRadius).toBe(0);
    });

    it('handles seed with hex characters', () => {
      const hexSeed = 'abcdef1234567890'.repeat(4);
      const result = parseHostArgs([`--seed=${hexSeed}`]);

      expect(result.seed).toBe(hexSeed);
    });

    it('handles tick interval of 1 second', () => {
      const result = parseHostArgs(['--tick=1000']);
      expect(result.tickInterval).toBe(1000);
    });

    it('ignores unknown arguments', () => {
      const result = parseHostArgs(['--unknown=value', '--seed=test']);
      expect(result.seed).toBe('test');
    });
  });

  describe('player arguments', () => {
    it('parses all arguments', () => {
      const result = parsePlayerArgs(['--port=9877', '--data=./data/player1']);

      expect(result.port).toBe(9877);
      expect(result.dataDir).toBe('./data/player1');
    });

    it('uses defaults when no arguments provided', () => {
      const result = parsePlayerArgs([]);

      expect(result.port).toBe(0);
      expect(result.dataDir).toBeUndefined();
    });

    it('handles port only', () => {
      const result = parsePlayerArgs(['--port=5555']);

      expect(result.port).toBe(5555);
      expect(result.dataDir).toBeUndefined();
    });

    it('handles data dir with spaces escaped', () => {
      const result = parsePlayerArgs(['--data=./data/my player']);
      expect(result.dataDir).toBe('./data/my player');
    });

    it('handles port 0 for ephemeral', () => {
      const result = parsePlayerArgs(['--port=0']);
      expect(result.port).toBe(0);
    });
  });
});
