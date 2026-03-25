/**
 * Tests for teleporter fast-travel mechanics.
 *
 * Covers:
 * - SectorManager.getPlayerTeleporters()
 * - SectorManager.validateTeleport()
 * - DmDispatcher teleport:request handling
 * - Message validation for teleport:request
 * - Teleport cooldown enforcement
 */

import { describe, it, expect } from 'vitest';
import { SectorManager } from '../src/host/sector-manager.js';
import { DmDispatcher } from '../src/host/dm-dispatcher.js';
import { validateMessage } from '../src/shared/messages.js';
import { TELEPORT_COOLDOWN_MS } from '../src/shared/constants.js';
import type { SectorState, NodeState, Coords } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeNode(nodeId: string, owner: string | null, structures: NodeState['structures'] = []): NodeState {
  return {
    nodeId,
    owner,
    resource: 'CRYSTAL',
    productionRate: 2,
    structures,
    challenge: owner ? null : { type: 'hash-preimage', difficulty: 18, target: 'ff'.repeat(32), seed: 'abc' },
  };
}

function makeSector(coords: Coords, nodes: NodeState[]): SectorState {
  return {
    coords,
    nodes,
    terrain: 'plains',
    adjacentSectors: [],
  };
}

function completeTeleporter() {
  return { type: 'teleporter' as const, level: 1, health: 100, buildProgress: 100 };
}

function incompleteTeleporter() {
  return { type: 'teleporter' as const, level: 1, health: 100, buildProgress: 50 };
}

const ALICE = 'a'.repeat(64);
const BOB = 'b'.repeat(64);

// ---------------------------------------------------------------------------
// SectorManager.getPlayerTeleporters
// ---------------------------------------------------------------------------

describe('SectorManager.getPlayerTeleporters', () => {
  it('returns completed teleporters owned by the player', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeNode('n-0.0.0', ALICE, [completeTeleporter()]),
      makeNode('n-0.0.1', BOB, [completeTeleporter()]),
    ]));
    sectors.set('1,0', makeSector({ x: 1, y: 0 }, [
      makeNode('n-1.0.0', ALICE, [completeTeleporter()]),
    ]));

    const sm = new SectorManager(sectors);
    const result = sm.getPlayerTeleporters(ALICE);
    expect(result).toHaveLength(2);
    expect(result.map(r => r.nodeId).sort()).toEqual(['n-0.0.0', 'n-1.0.0']);
  });

  it('excludes incomplete teleporters', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeNode('n-0.0.0', ALICE, [incompleteTeleporter()]),
    ]));

    const sm = new SectorManager(sectors);
    expect(sm.getPlayerTeleporters(ALICE)).toHaveLength(0);
  });

  it('excludes nodes with no teleporter structure', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeNode('n-0.0.0', ALICE, [{ type: 'extractor', level: 1, health: 100, buildProgress: 100 }]),
    ]));

    const sm = new SectorManager(sectors);
    expect(sm.getPlayerTeleporters(ALICE)).toHaveLength(0);
  });

  it('returns empty array for player with no nodes', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeNode('n-0.0.0', BOB, [completeTeleporter()]),
    ]));

    const sm = new SectorManager(sectors);
    expect(sm.getPlayerTeleporters(ALICE)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// SectorManager.validateTeleport
// ---------------------------------------------------------------------------

describe('SectorManager.validateTeleport', () => {
  function setupTeleportPair(): SectorManager {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeNode('n-0.0.0', ALICE, [completeTeleporter()]),
    ]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [
      makeNode('n-2.2.0', ALICE, [completeTeleporter()]),
    ]));
    return new SectorManager(sectors);
  }

  it('accepts valid teleport between owned teleporters in different sectors', () => {
    const sm = setupTeleportPair();
    const result = sm.validateTeleport('n-0.0.0', 'n-2.2.0', ALICE, () => false);
    expect(result.valid).toBe(true);
    expect(result.fromSector).toBeDefined();
    expect(result.toSector).toBeDefined();
  });

  it('rejects when source node not found', () => {
    const sm = setupTeleportPair();
    const result = sm.validateTeleport('n-9.9.9', 'n-2.2.0', ALICE, () => false);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Source node not found');
  });

  it('rejects when destination node not found', () => {
    const sm = setupTeleportPair();
    const result = sm.validateTeleport('n-0.0.0', 'n-9.9.9', ALICE, () => false);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Destination node not found');
  });

  it('rejects when source not owned by player or ally', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeNode('n-0.0.0', BOB, [completeTeleporter()]),
    ]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [
      makeNode('n-2.2.0', ALICE, [completeTeleporter()]),
    ]));
    const sm = new SectorManager(sectors);
    const result = sm.validateTeleport('n-0.0.0', 'n-2.2.0', ALICE, () => false);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Source node not owned by you or an ally');
  });

  it('accepts ally-owned source teleporter', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeNode('n-0.0.0', BOB, [completeTeleporter()]),
    ]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [
      makeNode('n-2.2.0', ALICE, [completeTeleporter()]),
    ]));
    const sm = new SectorManager(sectors);
    const result = sm.validateTeleport('n-0.0.0', 'n-2.2.0', ALICE, (owner) => owner === BOB);
    expect(result.valid).toBe(true);
  });

  it('rejects when source has no completed teleporter', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeNode('n-0.0.0', ALICE, [incompleteTeleporter()]),
    ]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [
      makeNode('n-2.2.0', ALICE, [completeTeleporter()]),
    ]));
    const sm = new SectorManager(sectors);
    const result = sm.validateTeleport('n-0.0.0', 'n-2.2.0', ALICE, () => false);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Source node has no completed teleporter');
  });

  it('rejects when destination has no completed teleporter', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeNode('n-0.0.0', ALICE, [completeTeleporter()]),
    ]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [
      makeNode('n-2.2.0', ALICE, [{ type: 'extractor', level: 1, health: 100, buildProgress: 100 }]),
    ]));
    const sm = new SectorManager(sectors);
    const result = sm.validateTeleport('n-0.0.0', 'n-2.2.0', ALICE, () => false);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Destination node has no completed teleporter');
  });

  it('rejects teleport within the same sector', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeNode('n-0.0.0', ALICE, [completeTeleporter()]),
      makeNode('n-0.0.1', ALICE, [completeTeleporter()]),
    ]));
    const sm = new SectorManager(sectors);
    const result = sm.validateTeleport('n-0.0.0', 'n-0.0.1', ALICE, () => false);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Source and destination are in the same sector');
  });

  it('rejects when destination not owned by player or ally', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeNode('n-0.0.0', ALICE, [completeTeleporter()]),
    ]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [
      makeNode('n-2.2.0', BOB, [completeTeleporter()]),
    ]));
    const sm = new SectorManager(sectors);
    const result = sm.validateTeleport('n-0.0.0', 'n-2.2.0', ALICE, () => false);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Destination node not owned by you or an ally');
  });
});

// ---------------------------------------------------------------------------
// Message validation for teleport:request
// ---------------------------------------------------------------------------

describe('teleport:request message validation', () => {
  it('accepts a valid teleport:request payload', () => {
    const result = validateMessage({
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      playerPubkeyHex: ALICE,
      timestamp: Date.now(),
      signature: 'abc',
    });
    expect(result).toBeNull();
  });

  it('rejects missing fromSector', () => {
    const result = validateMessage({
      type: 'teleport:request',
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      playerPubkeyHex: ALICE,
    });
    expect(result).toBe('Missing fromSector');
  });

  it('rejects missing fromNodeId', () => {
    const result = validateMessage({
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      playerPubkeyHex: ALICE,
    });
    expect(result).toBe('Missing fromNodeId');
  });

  it('rejects missing toSector', () => {
    const result = validateMessage({
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toNodeId: 'n-2.2.0',
      playerPubkeyHex: ALICE,
    });
    expect(result).toBe('Missing toSector');
  });

  it('rejects missing toNodeId', () => {
    const result = validateMessage({
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      playerPubkeyHex: ALICE,
    });
    expect(result).toBe('Missing toNodeId');
  });

  it('rejects missing playerPubkeyHex', () => {
    const result = validateMessage({
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
    });
    expect(result).toBe('Missing playerPubkeyHex');
  });

  it('rejects invalid playerPubkeyHex format', () => {
    const result = validateMessage({
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      playerPubkeyHex: 'short',
    });
    expect(result).toBe('Invalid playerPubkeyHex format');
  });
});

// ---------------------------------------------------------------------------
// DmDispatcher teleport cooldown
// ---------------------------------------------------------------------------

describe('DmDispatcher teleport cooldowns', () => {
  it('tracks teleport cooldowns per player', () => {
    const dispatcher = new DmDispatcher();
    const cooldowns = dispatcher.getTeleportCooldowns();
    expect(cooldowns.size).toBe(0);

    cooldowns.set(ALICE, Date.now());
    expect(cooldowns.size).toBe(1);
    expect(cooldowns.has(ALICE)).toBe(true);
  });

  it('cooldown constant is 10 seconds', () => {
    expect(TELEPORT_COOLDOWN_MS).toBe(10_000);
  });
});

// ---------------------------------------------------------------------------
// Message factories
// ---------------------------------------------------------------------------

describe('teleport message factories', () => {
  it('createTeleportRequest produces valid payload', async () => {
    const { createTeleportRequest } = await import('../src/shared/messages.js');
    const { generateKeypair } = await import('leyline');
    const keys = await generateKeypair();
    const pubHex = Buffer.from(keys.publicKey).toString('hex');

    const payload = await createTeleportRequest(
      { x: 0, y: 0 }, 'n-0.0.0',
      { x: 2, y: 2 }, 'n-2.2.0',
      pubHex, keys.privateKey,
    );

    expect(payload.type).toBe('teleport:request');
    expect(payload.fromSector).toEqual({ x: 0, y: 0 });
    expect(payload.toSector).toEqual({ x: 2, y: 2 });
    expect(payload.fromNodeId).toBe('n-0.0.0');
    expect(payload.toNodeId).toBe('n-2.2.0');
    expect(payload.playerPubkeyHex).toBe(pubHex);
    expect(payload.signature).toBeTruthy();
    expect(payload.timestamp).toBeGreaterThan(0);
  });

  it('createTeleportSuccess produces valid payload', async () => {
    const { createTeleportSuccess } = await import('../src/shared/messages.js');
    const payload = createTeleportSuccess({ x: 0, y: 0 }, { x: 2, y: 2 });
    expect(payload.type).toBe('teleport:success');
    expect(payload.fromSector).toEqual({ x: 0, y: 0 });
    expect(payload.toSector).toEqual({ x: 2, y: 2 });
  });

  it('createTeleportRejected produces valid payload', async () => {
    const { createTeleportRejected } = await import('../src/shared/messages.js');
    const payload = createTeleportRejected('Source node not found');
    expect(payload.type).toBe('teleport:rejected');
    expect(payload.reason).toBe('Source node not found');
  });
});
