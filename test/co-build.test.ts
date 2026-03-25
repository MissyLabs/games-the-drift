/**
 * Tests for co-build detection and scoring.
 *
 * A co-build occurs when a player completes a build in a sector where
 * an allied player is also present. This test verifies the logic used
 * by DriftHost to detect co-builds.
 */

import { describe, it, expect } from 'vitest';
import type { Alliance, PlayerState } from '../src/shared/types.js';

const PUBKEY_A = 'aaaa'.repeat(16);
const PUBKEY_B = 'bbbb'.repeat(16);
const PUBKEY_C = 'cccc'.repeat(16);

function createPlayer(pubkey: string, sectors: string[] = []): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: 'peer-' + pubkey.slice(0, 8),
    inventory: { CRYSTAL: 100 },
    subscribedSectors: new Set(sectors),
    lastSeenTick: 0,
    joinedTick: 0,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set(),
  };
}

function createAlliance(members: string[]): Alliance {
  return {
    id: `alliance-${Date.now()}`,
    name: 'Test Alliance',
    members,
    terms: { resourceSharing: true, duration: 0 },
    formedAtTick: 0,
    expiresAtTick: 0,
  };
}

/**
 * Simulate the co-build detection logic from DriftHost.
 * Returns true if an ally is in the same sector as the builder.
 */
function detectCoBuild(
  builderPubkey: string,
  sectorKey: string,
  players: Map<string, PlayerState>,
  alliances: Alliance[],
): boolean {
  const builderAlliances = alliances.filter(a => a.members.includes(builderPubkey));
  if (builderAlliances.length === 0) return false;

  return [...players.entries()].some(([pubkey, p]) => {
    if (pubkey === builderPubkey) return false;
    if (!p.subscribedSectors.has(sectorKey)) return false;
    return builderAlliances.some(a => a.members.includes(pubkey));
  });
}

describe('co-build detection', () => {
  it('detects co-build when ally is in the same sector', () => {
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, createPlayer(PUBKEY_A, ['0,0']));
    players.set(PUBKEY_B, createPlayer(PUBKEY_B, ['0,0']));

    const alliance = createAlliance([PUBKEY_A, PUBKEY_B]);

    expect(detectCoBuild(PUBKEY_A, '0,0', players, [alliance])).toBe(true);
  });

  it('does not detect co-build when no ally in sector', () => {
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, createPlayer(PUBKEY_A, ['0,0']));
    players.set(PUBKEY_B, createPlayer(PUBKEY_B, ['1,1'])); // different sector

    const alliance = createAlliance([PUBKEY_A, PUBKEY_B]);

    expect(detectCoBuild(PUBKEY_A, '0,0', players, [alliance])).toBe(false);
  });

  it('does not detect co-build when no alliance exists', () => {
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, createPlayer(PUBKEY_A, ['0,0']));
    players.set(PUBKEY_B, createPlayer(PUBKEY_B, ['0,0']));

    expect(detectCoBuild(PUBKEY_A, '0,0', players, [])).toBe(false);
  });

  it('does not detect co-build with non-allied player in sector', () => {
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, createPlayer(PUBKEY_A, ['0,0']));
    players.set(PUBKEY_B, createPlayer(PUBKEY_B, ['0,0']));
    players.set(PUBKEY_C, createPlayer(PUBKEY_C, ['0,0']));

    // Alliance is only between A and C, not B
    const alliance = createAlliance([PUBKEY_A, PUBKEY_C]);

    // B builds — C is ally and in same sector → co-build from C's perspective
    expect(detectCoBuild(PUBKEY_B, '0,0', players, [alliance])).toBe(false);
    // A builds — C is ally and in same sector → co-build
    expect(detectCoBuild(PUBKEY_A, '0,0', players, [alliance])).toBe(true);
  });

  it('handles multiple alliances correctly', () => {
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, createPlayer(PUBKEY_A, ['0,0']));
    players.set(PUBKEY_B, createPlayer(PUBKEY_B, ['1,1']));
    players.set(PUBKEY_C, createPlayer(PUBKEY_C, ['0,0']));

    const alliance1 = createAlliance([PUBKEY_A, PUBKEY_B]);
    const alliance2 = createAlliance([PUBKEY_A, PUBKEY_C]);

    // B is not in sector, but C is — should detect via alliance2
    expect(detectCoBuild(PUBKEY_A, '0,0', players, [alliance1, alliance2])).toBe(true);
  });

  it('does not count builder as their own co-builder', () => {
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, createPlayer(PUBKEY_A, ['0,0']));

    const alliance = createAlliance([PUBKEY_A, PUBKEY_B]);
    // PUBKEY_B is not in the players map (not connected)

    expect(detectCoBuild(PUBKEY_A, '0,0', players, [alliance])).toBe(false);
  });

  it('handles disconnected ally (sectors cleared) correctly', () => {
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, createPlayer(PUBKEY_A, ['0,0']));
    // B is disconnected — subscribedSectors cleared
    players.set(PUBKEY_B, createPlayer(PUBKEY_B, []));

    const alliance = createAlliance([PUBKEY_A, PUBKEY_B]);

    expect(detectCoBuild(PUBKEY_A, '0,0', players, [alliance])).toBe(false);
  });
});
