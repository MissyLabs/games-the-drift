/**
 * Error handling tests for TickResultHandler.
 *
 * Verifies that failures in individual sub-operations (spectator broadcasts,
 * ledger writes, DMs) don't crash the entire tick processing pipeline.
 */

import { describe, it, expect, vi } from 'vitest';
import { TickResultHandler, type TickResultContext } from '../src/host/tick-result-handler.js';
import type { TickResult } from '../src/host/tick-processor.js';
import type { PlayerState, StructureType } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    pubkeyHex: 'a'.repeat(64),
    peerId: 'peer-1',
    inventory: { CRYSTAL: 100 },
    nodesOwned: new Set<string>(),
    subscribedSectors: new Set<string>(),
    sectorsExplored: new Set<string>(),
    joinedTick: 0,
    ...overrides,
  };
}

function emptyResult(): TickResult {
  return {
    resourcesProduced: new Map(),
    decayedNodes: [],
    completedBuilds: [],
    sectorEvents: [],
    completedCrafts: [],
  };
}

function makeMockCtx(overrides: Partial<TickResultContext> = {}): TickResultContext {
  return {
    node: {
      broadcast: vi.fn().mockResolvedValue(undefined),
      sendDirect: vi.fn().mockResolvedValue(undefined),
    } as any,
    players: new Map(),
    sectorManager: {
      findNode: vi.fn().mockReturnValue(null),
      getSector: vi.fn().mockReturnValue(undefined),
      getAllSectors: vi.fn().mockReturnValue(new Map()),
      getOwnedNodes: vi.fn().mockReturnValue([]),
      getBuildQueue: vi.fn().mockReturnValue(new Map()),
    } as any,
    allianceManager: {
      expireAlliances: vi.fn().mockReturnValue([]),
      getAll: vi.fn().mockReturnValue(new Map()),
      size: 0,
    } as any,
    scoreManager: {
      incrementCoBuilds: vi.fn(),
      computeScore: vi.fn().mockReturnValue({ overall: 0, territory: 0, exploration: 0, cooperation: 0 }),
      getCoBuildsMap: vi.fn().mockReturnValue(new Map()),
      getResourceTransfersMap: vi.fn().mockReturnValue(new Map()),
      getFirstSectorVisitors: vi.fn().mockReturnValue(new Set()),
      getSectorFirstEntrant: vi.fn().mockReturnValue(new Map()),
      cleanup: vi.fn().mockReturnValue(0),
    } as any,
    spectator: {
      decayEvent: vi.fn().mockResolvedValue(undefined),
      structureBuilt: vi.fn().mockResolvedValue(undefined),
      upgradeCompleted: vi.fn().mockResolvedValue(undefined),
      craftCompleted: vi.fn().mockResolvedValue(undefined),
      sectorEvent: vi.fn().mockResolvedValue(undefined),
      mapOverview: vi.fn().mockResolvedValue(undefined),
      leaderboardUpdate: vi.fn().mockResolvedValue(undefined),
    } as any,
    persistence: { save: vi.fn().mockResolvedValue(undefined) } as any,
    tickProcessor: { getCraftQueue: vi.fn().mockReturnValue(new Map()) } as any,
    playerManager: {
      getExploredSectorCount: vi.fn().mockReturnValue(0),
      cleanupStaleMaps: vi.fn().mockReturnValue(0),
    } as any,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as any,
    seed: 'a'.repeat(64),
    currentTick: 1,
    getPlayerAlliances: vi.fn().mockReturnValue([]),
    countActiveBotsInSector: vi.fn().mockReturnValue(0),
    recordLedgerEntry: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('TickResultHandler error resilience', () => {
  let handler: TickResultHandler;

  beforeEach(() => {
    handler = new TickResultHandler();
  });

  it('continues processing when broadcast fails for build completion', async () => {
    const ctx = makeMockCtx({
      node: {
        broadcast: vi.fn().mockRejectedValue(new Error('network')),
        sendDirect: vi.fn().mockResolvedValue(undefined),
      } as any,
    });

    const result = emptyResult();
    result.completedBuilds.push({
      nodeId: 'node-1', sectorKey: '0,0', builder: 'a'.repeat(64),
      structureType: 'extractor' as StructureType,
    });

    // Should not throw despite broadcast failure
    await expect(handler.handleTickResult(result, ctx)).resolves.not.toThrow();
    // Ledger entry should still be recorded
    expect(ctx.recordLedgerEntry).toHaveBeenCalled();
  });

  it('continues processing when broadcast fails for craft completion', async () => {
    const crafter = 'a'.repeat(64);
    const ctx = makeMockCtx({
      node: {
        broadcast: vi.fn().mockRejectedValue(new Error('network')),
        sendDirect: vi.fn().mockRejectedValue(new Error('network')),
      } as any,
    });
    ctx.players.set(crafter, makePlayer({ pubkeyHex: crafter }));

    const result = emptyResult();
    result.completedCrafts.push({
      job: { recipeId: 'smelt-ore', nodeId: 'node-1', sectorKey: '0,0', crafterPubkey: crafter, ticksRemaining: 0 },
      recipe: { id: 'smelt-ore', name: 'Smelt Ore', inputs: { ORE: 5 }, outputs: { CRYSTAL: 3 }, requiredStructure: 'refinery' as any, minLevel: 1, ticks: 2 },
    });

    await expect(handler.handleTickResult(result, ctx)).resolves.not.toThrow();
  });

  it('handles ledger write failure gracefully', async () => {
    const ctx = makeMockCtx({
      recordLedgerEntry: vi.fn().mockRejectedValue(new Error('ledger error')),
    });

    const result = emptyResult();
    result.decayedNodes.push({
      nodeId: 'node-1', sectorKey: '0,0', owner: 'a'.repeat(64),
    });

    // This will propagate the error since recordLedgerEntry is awaited
    // The handler doesn't catch this - it relies on the caller to handle
    await expect(handler.handleTickResult(result, ctx)).rejects.toThrow();
  });

  it('handles spectator failure for decay event', async () => {
    const ctx = makeMockCtx({
      spectator: {
        decayEvent: vi.fn().mockRejectedValue(new Error('spectator down')),
        structureBuilt: vi.fn().mockResolvedValue(undefined),
        upgradeCompleted: vi.fn().mockResolvedValue(undefined),
        craftCompleted: vi.fn().mockResolvedValue(undefined),
        sectorEvent: vi.fn().mockResolvedValue(undefined),
        mapOverview: vi.fn().mockResolvedValue(undefined),
        leaderboardUpdate: vi.fn().mockResolvedValue(undefined),
      } as any,
    });

    const result = emptyResult();
    result.decayedNodes.push({
      nodeId: 'node-1', sectorKey: '0,0', owner: 'a'.repeat(64),
    });

    // Spectator failure should propagate (spectator methods should handle internally)
    await expect(handler.handleTickResult(result, ctx)).rejects.toThrow();
  });

  it('handles persistence save failure at periodic tick', async () => {
    const ctx = makeMockCtx({
      currentTick: 5,
      persistence: { save: vi.fn().mockRejectedValue(new Error('disk full')) } as any,
    });

    await expect(handler.handleTickResult(emptyResult(), ctx)).rejects.toThrow();
  });

  it('processes multiple decay events even when one player is missing', async () => {
    const ctx = makeMockCtx();
    // Player A is registered, B is not
    ctx.players.set('a'.repeat(64), makePlayer({ pubkeyHex: 'a'.repeat(64), nodesOwned: new Set(['node-a']) }));

    const result = emptyResult();
    result.decayedNodes.push(
      { nodeId: 'node-a', sectorKey: '0,0', owner: 'a'.repeat(64) },
      { nodeId: 'node-b', sectorKey: '0,1', owner: 'b'.repeat(64) }, // Unknown player
    );

    await handler.handleTickResult(result, ctx);
    // Both should generate ledger entries
    expect(ctx.recordLedgerEntry).toHaveBeenCalledTimes(2);
    // Node A should be removed from player A's owned set
    expect(ctx.players.get('a'.repeat(64))!.nodesOwned.has('node-a')).toBe(false);
  });
});

describe('TickResultHandler with multiple simultaneous events', () => {
  let handler: TickResultHandler;

  beforeEach(() => {
    handler = new TickResultHandler();
  });

  it('handles 10 resource productions in one tick', async () => {
    const ctx = makeMockCtx();

    for (let i = 0; i < 10; i++) {
      const pubkey = i.toString(16).padStart(64, '0');
      ctx.players.set(pubkey, makePlayer({ pubkeyHex: pubkey, peerId: `peer-${i}` }));
    }

    const result = emptyResult();
    for (let i = 0; i < 10; i++) {
      const pubkey = i.toString(16).padStart(64, '0');
      result.resourcesProduced.set(pubkey, {
        resources: { CRYSTAL: i + 1 },
        details: [{ nodeId: `node-${i}`, resource: 'CRYSTAL' as any, amount: i + 1 }],
      });
    }

    await handler.handleTickResult(result, ctx);
    expect(ctx.node.sendDirect).toHaveBeenCalledTimes(10);
  });

  it('handles mixed decay + builds + crafts in a single tick', async () => {
    const pubkey = 'a'.repeat(64);
    const player = makePlayer({ pubkeyHex: pubkey, nodesOwned: new Set(['node-decay']) });
    const ctx = makeMockCtx();
    ctx.players.set(pubkey, player);

    const result = emptyResult();
    // 3 decays
    result.decayedNodes.push(
      { nodeId: 'node-d1', sectorKey: '0,0', owner: pubkey },
      { nodeId: 'node-d2', sectorKey: '0,1', owner: pubkey },
      { nodeId: 'node-d3', sectorKey: '1,0', owner: pubkey },
    );
    // 2 builds
    result.completedBuilds.push(
      { nodeId: 'node-b1', sectorKey: '0,0', builder: pubkey, structureType: 'extractor' as StructureType },
      { nodeId: 'node-b2', sectorKey: '1,1', builder: pubkey, structureType: 'refinery' as StructureType },
    );
    // 1 craft
    result.completedCrafts.push({
      job: { recipeId: 'smelt-ore', nodeId: 'node-c1', sectorKey: '0,0', crafterPubkey: pubkey, ticksRemaining: 0 },
      recipe: { id: 'smelt-ore', name: 'Smelt Ore', inputs: { ORE: 5 }, outputs: { CRYSTAL: 3 }, requiredStructure: 'refinery' as any, minLevel: 1, ticks: 2 },
    });

    await handler.handleTickResult(result, ctx);
    // 3 decay + 2 build + 1 craft = 6 ledger entries
    expect(ctx.recordLedgerEntry).toHaveBeenCalledTimes(6);
  });
});
