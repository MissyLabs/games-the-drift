/**
 * Tests for DriftHost's embedded spectator server integration.
 */

import { describe, it, expect } from 'vitest';
import { DriftHost } from '../src/host/drift-host.js';

describe('DriftHost spectator server integration', () => {
  it('does not create spectator server when spectatorPort is 0', () => {
    const host = new DriftHost({ spectatorPort: 0 });
    expect(host.getSpectatorServer()).toBeNull();
  });

  it('does not create spectator server by default', () => {
    const host = new DriftHost();
    expect(host.getSpectatorServer()).toBeNull();
  });

  it('creates spectator server when spectatorPort is set', () => {
    const host = new DriftHost({ spectatorPort: 18200 });
    const ss = host.getSpectatorServer();
    expect(ss).not.toBeNull();
    expect(ss!.getPort()).toBe(18200);
    expect(ss!.isRunning()).toBe(false); // Not started until host.start()
  });
});
