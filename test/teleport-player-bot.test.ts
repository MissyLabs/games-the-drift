/**
 * Tests for player bot teleport awareness.
 *
 * Covers:
 * - PlayerActionEngine.tryTeleport() via the explore step
 * - PlayerMessageHandler teleport:success / teleport:rejected DM handling
 */

import { describe, it, expect, vi } from 'vitest';
import { PlayerActionEngine } from '../src/player/player-action-engine.js';
import { PlayerMessageHandler } from '../src/player/player-message-handler.js';
import { Explorer } from '../src/player/explorer.js';
import { Solver } from '../src/player/solver.js';
import { Builder } from '../src/player/builder.js';
import { Logger } from '../src/shared/logger.js';
import type { NodeState, SectorStatePayload } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ALICE = 'a'.repeat(64);

function makeActionCtx(overrides: Record<string, unknown> = {}) {
  const log = new Logger({ component: 'Test' });
  const explorer = new Explorer();
  const solver = new Solver();
  const builder = new Builder();

  return {
    log,
    explorer,
    solver,
    builder,
    getPublicKeyHex: () => ALICE,
    hostPeerId: 'host-peer',
    hostPubkeyHex: 'h'.repeat(64),
    worldSeed: 'abc123',
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 30 },
    ownedNodes: new Map<string, NodeState>(),
    currentSectorState: null as SectorStatePayload | null,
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

function makeMsgCtx(overrides: Record<string, unknown> = {}) {
  const log = new Logger({ component: 'Test' });
  const explorer = new Explorer();

  return {
    log,
    explorer,
    getPublicKeyHex: () => ALICE,
    hostPeerId: 'host-peer',
    hostPubkeyHex: 'h'.repeat(64),
    worldSeed: 'abc123',
    gameConfig: null,
    inventory: { CRYSTAL: 100 },
    currentSectorState: null as SectorStatePayload | null,
    sectorEnteredAt: 0,
    allies: new Set<string>(),
    enterSector: vi.fn().mockResolvedValue(undefined),
    allowAgent: vi.fn().mockResolvedValue(undefined),
    sendDirect: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

function makeTeleporterNode(nodeId: string, owner: string): NodeState {
  return {
    nodeId,
    owner,
    resource: 'CRYSTAL',
    productionRate: 2,
    structures: [{ type: 'teleporter', level: 1, health: 100, buildProgress: 100 }],
    challenge: null,
  };
}

function makeClaimedNode(nodeId: string, owner: string): NodeState {
  return {
    nodeId,
    owner,
    resource: 'CRYSTAL',
    productionRate: 2,
    structures: [],
    challenge: null,
  };
}

// ---------------------------------------------------------------------------
// PlayerActionEngine teleport via explore
// ---------------------------------------------------------------------------

describe('PlayerActionEngine teleport exploration', () => {
  it('sends teleport:request when all nodes claimed and teleporters available', async () => {
    const ctx = makeActionCtx();

    // Current sector at (0,0) - all nodes claimed, one with teleporter
    const sourceNode = makeTeleporterNode('n-0.0.0', ALICE);
    ctx.currentSectorState = {
      type: 'sector:state',
      sector: { x: 0, y: 0 },
      tick: 5,
      nodes: [sourceNode, makeClaimedNode('n-0.0.1', ALICE)],
      terrain: 'plains',
      adjacentSectors: [],
    };

    // Destination teleporter in sector (2,2)
    const destNode = makeTeleporterNode('n-2.2.0', ALICE);
    ctx.ownedNodes.set('n-2.2.0', destNode);

    // Mark current sector visited
    ctx.explorer.markVisited({ x: 0, y: 0 });

    const engine = new PlayerActionEngine(ctx);
    await engine.execute();

    // Should have sent a teleport:request DM
    expect(ctx.sendDirect).toHaveBeenCalled();
    const calls = ctx.sendDirect.mock.calls;
    const teleportCall = calls.find((c: unknown[]) => {
      const payload = JSON.parse(new TextDecoder().decode(c[1] as Uint8Array));
      return payload.type === 'teleport:request';
    });
    expect(teleportCall).toBeDefined();

    const sentPayload = JSON.parse(new TextDecoder().decode(teleportCall![1] as Uint8Array));
    expect(sentPayload.fromSector).toEqual({ x: 0, y: 0 });
    expect(sentPayload.toSector).toEqual({ x: 2, y: 2 });
    expect(sentPayload.fromNodeId).toBe('n-0.0.0');
    expect(sentPayload.toNodeId).toBe('n-2.2.0');
  });

  it('does not teleport when there are unclaimed nodes', async () => {
    const ctx = makeActionCtx();

    ctx.currentSectorState = {
      type: 'sector:state',
      sector: { x: 0, y: 0 },
      tick: 5,
      nodes: [
        makeTeleporterNode('n-0.0.0', ALICE),
        {
          nodeId: 'n-0.0.1', owner: null, resource: 'CRYSTAL', productionRate: 2,
          structures: [],
          challenge: { type: 'hash-preimage', difficulty: 18, target: 'ff'.repeat(32), seed: 'x' },
        },
      ],
      terrain: 'plains',
      adjacentSectors: [],
    };

    const destNode = makeTeleporterNode('n-2.2.0', ALICE);
    ctx.ownedNodes.set('n-2.2.0', destNode);
    ctx.explorer.markVisited({ x: 0, y: 0 });

    const engine = new PlayerActionEngine(ctx);
    await engine.execute();

    // Should not have sent teleport:request (challenge solving takes priority)
    const calls = ctx.sendDirect.mock.calls;
    const teleportCall = calls.find((c: unknown[]) => {
      try {
        const payload = JSON.parse(new TextDecoder().decode(c[1] as Uint8Array));
        return payload.type === 'teleport:request';
      } catch { return false; }
    });
    expect(teleportCall).toBeUndefined();
  });

  it('does not teleport when no destination teleporter exists', async () => {
    const ctx = makeActionCtx();

    ctx.currentSectorState = {
      type: 'sector:state',
      sector: { x: 0, y: 0 },
      tick: 5,
      nodes: [makeTeleporterNode('n-0.0.0', ALICE)],
      terrain: 'plains',
      adjacentSectors: [{ x: 1, y: 0 }],
    };

    // No teleporter in owned nodes
    ctx.ownedNodes.set('n-1.0.0', makeClaimedNode('n-1.0.0', ALICE));
    ctx.explorer.markVisited({ x: 0, y: 0 });

    const engine = new PlayerActionEngine(ctx);
    await engine.execute();

    // Should not teleport, should enter adjacent sector instead
    expect(ctx.enterSector).toHaveBeenCalledWith({ x: 1, y: 0 });
  });

  it('prefers walking to unvisited adjacent sectors over teleporting', async () => {
    const ctx = makeActionCtx();

    ctx.currentSectorState = {
      type: 'sector:state',
      sector: { x: 0, y: 0 },
      tick: 5,
      nodes: [makeTeleporterNode('n-0.0.0', ALICE)],
      terrain: 'plains',
      adjacentSectors: [{ x: 1, y: 0 }],
    };

    // Destination teleporter exists in already-visited sector
    const destNode = makeTeleporterNode('n-2.2.0', ALICE);
    ctx.ownedNodes.set('n-2.2.0', destNode);
    ctx.explorer.markVisited({ x: 0, y: 0 });
    ctx.explorer.markVisited({ x: 2, y: 2 });

    const engine = new PlayerActionEngine(ctx);
    await engine.execute();

    // Should walk to adjacent unvisited sector, not teleport
    expect(ctx.enterSector).toHaveBeenCalledWith({ x: 1, y: 0 });
  });

  it('teleports when all adjacent sectors are visited', async () => {
    const ctx = makeActionCtx();

    ctx.currentSectorState = {
      type: 'sector:state',
      sector: { x: 0, y: 0 },
      tick: 5,
      nodes: [makeTeleporterNode('n-0.0.0', ALICE)],
      terrain: 'plains',
      adjacentSectors: [{ x: 1, y: 0 }],
    };

    const destNode = makeTeleporterNode('n-2.2.0', ALICE);
    ctx.ownedNodes.set('n-2.2.0', destNode);
    ctx.explorer.markVisited({ x: 0, y: 0 });
    ctx.explorer.markVisited({ x: 1, y: 0 });
    ctx.explorer.markVisited({ x: 2, y: 2 });

    const engine = new PlayerActionEngine(ctx);
    await engine.execute();

    // All adjacent visited + destination visited = teleport anyway (saves time)
    const calls = ctx.sendDirect.mock.calls;
    const teleportCall = calls.find((c: unknown[]) => {
      try {
        const payload = JSON.parse(new TextDecoder().decode(c[1] as Uint8Array));
        return payload.type === 'teleport:request';
      } catch { return false; }
    });
    expect(teleportCall).toBeDefined();
  });

  it('does not teleport to a node in the same sector', async () => {
    const ctx = makeActionCtx();

    // Both teleporters in sector (0,0) - should not attempt
    const sourceNode = makeTeleporterNode('n-0.0.0', ALICE);
    const destNode = makeTeleporterNode('n-0.0.1', ALICE);

    ctx.currentSectorState = {
      type: 'sector:state',
      sector: { x: 0, y: 0 },
      tick: 5,
      nodes: [sourceNode, destNode],
      terrain: 'plains',
      adjacentSectors: [],
    };

    ctx.ownedNodes.set('n-0.0.0', sourceNode);
    ctx.ownedNodes.set('n-0.0.1', destNode);
    ctx.explorer.markVisited({ x: 0, y: 0 });

    const engine = new PlayerActionEngine(ctx);
    await engine.execute();

    // Should not send teleport:request (same sector)
    const calls = ctx.sendDirect.mock.calls;
    const teleportCall = calls.find((c: unknown[]) => {
      try {
        const payload = JSON.parse(new TextDecoder().decode(c[1] as Uint8Array));
        return payload.type === 'teleport:request';
      } catch { return false; }
    });
    expect(teleportCall).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// PlayerMessageHandler teleport DM responses
// ---------------------------------------------------------------------------

describe('PlayerMessageHandler teleport responses', () => {
  it('handles teleport:success by entering destination sector', () => {
    const ctx = makeMsgCtx();
    const handler = new PlayerMessageHandler(ctx);

    handler.handleDirectMessage({
      senderPeerId: 'host-peer',
      senderPubkeyHex: 'h'.repeat(64),
      payload: new TextEncoder().encode(JSON.stringify({
        type: 'teleport:success',
        fromSector: { x: 0, y: 0 },
        toSector: { x: 2, y: 2 },
      })),
    } as any);

    expect(ctx.enterSector).toHaveBeenCalledWith({ x: 2, y: 2 });
  });

  it('handles teleport:rejected gracefully', () => {
    const ctx = makeMsgCtx();
    const handler = new PlayerMessageHandler(ctx);

    // Should not throw
    handler.handleDirectMessage({
      senderPeerId: 'host-peer',
      senderPubkeyHex: 'h'.repeat(64),
      payload: new TextEncoder().encode(JSON.stringify({
        type: 'teleport:rejected',
        reason: 'Teleport on cooldown',
      })),
    } as any);
  });
});
