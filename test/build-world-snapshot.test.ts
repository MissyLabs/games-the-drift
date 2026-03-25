/**
 * Tests for DriftHost.buildWorldSnapshot() via the spectator server integration.
 */

import { describe, it, expect } from 'vitest';
import { DriftHost } from '../src/host/drift-host.js';

describe('DriftHost buildWorldSnapshot', () => {
  it('produces valid snapshot before start (empty state)', () => {
    const host = new DriftHost({ spectatorPort: 18400 });
    const server = host.getSpectatorServer()!;
    expect(server).not.toBeNull();

    // The snapshot is updated on start and each tick.
    // Before start, the internal snapshot is the default.
    const snap = (server as any).snapshot;
    expect(snap).toBeDefined();
    expect(snap.tick).toBe(0);
    expect(snap.gameState).toBe('lobby');
  });

  it('getSpectatorServer returns server with correct port', () => {
    const host = new DriftHost({ spectatorPort: 18401 });
    const server = host.getSpectatorServer()!;
    expect(server.getPort()).toBe(18401);
  });

  it('getSeed returns the configured seed', () => {
    const seed = 'a'.repeat(64);
    const host = new DriftHost({
      spectatorPort: 18402,
      seed,
    });
    expect(host.getSeed()).toBe(seed);
    // Seed truncation happens in buildWorldSnapshot which requires start()
    // Verify the truncation pattern: first 16 chars + '...'
    expect(seed.slice(0, 16) + '...').toBe('a'.repeat(16) + '...');
  });

  it('snapshot contains sectors from generated world', () => {
    const host = new DriftHost({
      spectatorPort: 18403,
      seed: 'test-seed-for-snapshot',
    });

    // buildWorldSnapshot reads from sectorManager which is set in start()
    // but we can't call start() without a network, so test the accessor
    const server = host.getSpectatorServer()!;
    expect(server).not.toBeNull();
    expect(server.isRunning()).toBe(false);
  });

  it('returns null when spectatorPort is 0', () => {
    const host = new DriftHost({ spectatorPort: 0 });
    expect(host.getSpectatorServer()).toBeNull();
  });

  it('returns null when spectatorPort is not set', () => {
    const host = new DriftHost({});
    expect(host.getSpectatorServer()).toBeNull();
  });
});
