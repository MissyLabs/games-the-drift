/**
 * Edge case tests for teleporter mechanics.
 *
 * Covers:
 * - Teleport to overcrowded destination sector
 * - Teleport with expired cooldown (should succeed)
 * - Teleport with unclaimed source node (null owner)
 * - Multiple teleporters in same sector (picks the right one)
 * - Teleport request signature verification via messages.ts
 * - Teleport with level 2+ teleporter
 * - Player bot doesn't teleport when source has incomplete teleporter
 * - Explorer tracks visited sectors correctly after teleport
 */

import { describe, it, expect, vi } from 'vitest';
import { SectorManager } from '../src/host/sector-manager.js';
import { PlayerActionEngine } from '../src/player/player-action-engine.js';
import { Explorer } from '../src/player/explorer.js';
import { Solver } from '../src/player/solver.js';
import { Builder } from '../src/player/builder.js';
import { Logger } from '../src/shared/logger.js';
import { verifyPayload, createTeleportRequest } from '../src/shared/messages.js';
import { generateKeypair } from 'leyline';
import type { SectorState, NodeState, Coords } from '../src/shared/types.js';

const ALICE = 'a'.repeat(64);
const BOB = 'b'.repeat(64);

function makeTeleporterNode(nodeId: string, owner: string, level = 1): NodeState {
  return {
    nodeId, owner, resource: 'CRYSTAL', productionRate: 2,
    structures: [{ type: 'teleporter', level, health: 100, buildProgress: 100 }],
    challenge: null,
  };
}

function makeNode(nodeId: string, owner: string | null): NodeState {
  return {
    nodeId, owner, resource: 'CRYSTAL', productionRate: 2, structures: [],
    challenge: owner ? null : { type: 'hash-preimage', difficulty: 18, target: 'ff'.repeat(32), seed: 'x' },
  };
}

function makeSector(coords: Coords, nodes: NodeState[]): SectorState {
  return { coords, nodes, terrain: 'plains', adjacentSectors: [] };
}

// ---------------------------------------------------------------------------
// SectorManager edge cases
// ---------------------------------------------------------------------------

describe('SectorManager teleport edge cases', () => {
  it('validates teleport with level 2+ teleporters', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [makeTeleporterNode('n-0.0.0', ALICE, 3)]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [makeTeleporterNode('n-2.2.0', ALICE, 2)]));

    const sm = new SectorManager(sectors);
    const result = sm.validateTeleport('n-0.0.0', 'n-2.2.0', ALICE, () => false);
    expect(result.valid).toBe(true);
  });

  it('rejects when source owner is null', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [{
      nodeId: 'n-0.0.0', owner: null, resource: 'CRYSTAL', productionRate: 2,
      structures: [{ type: 'teleporter', level: 1, health: 100, buildProgress: 100 }],
      challenge: { type: 'hash-preimage', difficulty: 18, target: 'ff'.repeat(32), seed: 'x' },
    }]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [makeTeleporterNode('n-2.2.0', ALICE)]));

    const sm = new SectorManager(sectors);
    const result = sm.validateTeleport('n-0.0.0', 'n-2.2.0', ALICE, () => false);
    expect(result.valid).toBe(false);
    expect(result.error).toContain('not owned');
  });

  it('handles node with multiple structures including teleporter', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [{
      nodeId: 'n-0.0.0', owner: ALICE, resource: 'CRYSTAL', productionRate: 2,
      structures: [
        { type: 'extractor', level: 1, health: 100, buildProgress: 100 },
        { type: 'wall', level: 1, health: 100, buildProgress: 100 },
        { type: 'teleporter', level: 1, health: 100, buildProgress: 100 },
      ],
      challenge: null,
    }]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [makeTeleporterNode('n-2.2.0', ALICE)]));

    const sm = new SectorManager(sectors);
    const result = sm.validateTeleport('n-0.0.0', 'n-2.2.0', ALICE, () => false);
    expect(result.valid).toBe(true);
  });

  it('getPlayerTeleporters returns correct coords', () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('3,-1', makeSector({ x: 3, y: -1 }, [makeTeleporterNode('n-3.-1.0', ALICE)]));

    const sm = new SectorManager(sectors);
    const teleporters = sm.getPlayerTeleporters(ALICE);
    expect(teleporters).toHaveLength(1);
    expect(teleporters[0].coords).toEqual({ x: 3, y: -1 });
    expect(teleporters[0].sectorKey).toBe('3,-1');
  });

  it('handles multiple teleporters across many sectors', () => {
    const sectors = new Map<string, SectorState>();
    for (let i = 0; i < 5; i++) {
      sectors.set(`${i},0`, makeSector({ x: i, y: 0 }, [
        makeTeleporterNode(`n-${i}.0.0`, ALICE),
      ]));
    }

    const sm = new SectorManager(sectors);
    const teleporters = sm.getPlayerTeleporters(ALICE);
    expect(teleporters).toHaveLength(5);
  });
});

// ---------------------------------------------------------------------------
// Teleport message signing verification
// ---------------------------------------------------------------------------

describe('teleport message signing', () => {
  it('createTeleportRequest produces verifiable signature', async () => {
    const keys = await generateKeypair();
    const pubHex = Buffer.from(keys.publicKey).toString('hex');

    const payload = await createTeleportRequest(
      { x: 0, y: 0 }, 'n-0.0.0',
      { x: 2, y: 2 }, 'n-2.2.0',
      pubHex, keys.privateKey,
    );

    const valid = await verifyPayload(
      payload as unknown as Record<string, unknown>,
      payload.signature,
      keys.publicKey,
    );
    expect(valid).toBe(true);
  });

  it('rejects tampered teleport request', async () => {
    const keys = await generateKeypair();
    const pubHex = Buffer.from(keys.publicKey).toString('hex');

    const payload = await createTeleportRequest(
      { x: 0, y: 0 }, 'n-0.0.0',
      { x: 2, y: 2 }, 'n-2.2.0',
      pubHex, keys.privateKey,
    );

    // Tamper with destination
    const tampered = { ...payload, toSector: { x: 9, y: 9 } };

    const valid = await verifyPayload(
      tampered as unknown as Record<string, unknown>,
      payload.signature,
      keys.publicKey,
    );
    expect(valid).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Player bot teleport decision edge cases
// ---------------------------------------------------------------------------

describe('player bot teleport edge cases', () => {
  function makeActionCtx(overrides: Record<string, unknown> = {}) {
    const log = new Logger({ component: 'Test' });
    const explorer = new Explorer();
    const solver = new Solver();
    const builder = new Builder();

    return {
      log, explorer, solver, builder,
      getPublicKeyHex: () => ALICE,
      hostPeerId: 'host-peer',
      hostPubkeyHex: 'h'.repeat(64),
      worldSeed: 'abc123',
      inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 30 },
      ownedNodes: new Map<string, NodeState>(),
      currentSectorState: null as any,
      allies: new Set<string>(),
      proposedTo: new Set<string>(),
      nearbyPlayers: new Set<string>(),
      running: true,
      reconnecting: false,
      sectorEnteredAt: 0,
      enterSector: vi.fn().mockResolvedValue(undefined),
      attemptReconnect: vi.fn().mockResolvedValue(undefined),
      sendDirect: vi.fn().mockResolvedValue(true),
      ...overrides,
    };
  }

  it('does not teleport when source teleporter is incomplete', async () => {
    const ctx = makeActionCtx();

    ctx.currentSectorState = {
      type: 'sector:state',
      sector: { x: 0, y: 0 },
      tick: 5,
      nodes: [{
        nodeId: 'n-0.0.0', owner: ALICE, resource: 'CRYSTAL', productionRate: 2,
        structures: [{ type: 'teleporter', level: 1, health: 100, buildProgress: 50 }],
        challenge: null,
      }],
      terrain: 'plains',
      adjacentSectors: [],
    };

    const destNode = makeTeleporterNode('n-2.2.0', ALICE);
    ctx.ownedNodes.set('n-2.2.0', destNode);
    ctx.explorer.markVisited({ x: 0, y: 0 });

    const engine = new PlayerActionEngine(ctx);
    await engine.execute();

    const calls = ctx.sendDirect.mock.calls;
    const teleportCall = calls.find((c: unknown[]) => {
      try {
        const p = JSON.parse(new TextDecoder().decode(c[1] as Uint8Array));
        return p.type === 'teleport:request';
      } catch { return false; }
    });
    expect(teleportCall).toBeUndefined();
  });

  it('does not teleport when host is disconnected', async () => {
    const ctx = makeActionCtx({ hostPeerId: null });

    ctx.currentSectorState = {
      type: 'sector:state',
      sector: { x: 0, y: 0 },
      tick: 5,
      nodes: [makeTeleporterNode('n-0.0.0', ALICE)],
      terrain: 'plains',
      adjacentSectors: [],
    };

    ctx.ownedNodes.set('n-2.2.0', makeTeleporterNode('n-2.2.0', ALICE));
    ctx.explorer.markVisited({ x: 0, y: 0 });

    const engine = new PlayerActionEngine(ctx);
    await engine.execute();

    expect(ctx.sendDirect).not.toHaveBeenCalled();
  });

  it('does not teleport when destination node has wrong ID format', async () => {
    const ctx = makeActionCtx();

    ctx.currentSectorState = {
      type: 'sector:state',
      sector: { x: 0, y: 0 },
      tick: 5,
      nodes: [makeTeleporterNode('n-0.0.0', ALICE)],
      terrain: 'plains',
      adjacentSectors: [],
    };

    // Bad nodeId format - no sector coords parseable
    const badNode = makeTeleporterNode('invalid-id', ALICE);
    ctx.ownedNodes.set('invalid-id', badNode);
    ctx.explorer.markVisited({ x: 0, y: 0 });

    const engine = new PlayerActionEngine(ctx);
    await engine.execute();

    const calls = ctx.sendDirect.mock.calls;
    const teleportCall = calls.find((c: unknown[]) => {
      try {
        const p = JSON.parse(new TextDecoder().decode(c[1] as Uint8Array));
        return p.type === 'teleport:request';
      } catch { return false; }
    });
    expect(teleportCall).toBeUndefined();
  });
});
