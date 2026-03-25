/**
 * Tests for TickResultHandler -- the extracted tick-result processing module.
 *
 * Verifies that resource notifications, decay events, build completions,
 * craft completions, sector broadcasts, periodic tasks, and cleanup are
 * dispatched correctly.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TickResultHandler, type TickResultContext } from '../src/host/tick-result-handler.js';
import type { TickResult } from '../src/host/tick-processor.js';
import type { PlayerState, Alliance, StructureType } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    pubkeyHex: 'a'.repeat(64),
    peerId: 'peer-1',
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 25 },
    nodesOwned: new Set<string>(),
    subscribedSectors: new Set<string>(),
    sectorsExplored: new Set<string>(),
    joinedTick: 0,
    ...overrides,
  };
}

function emptyTickResult(): TickResult {
  return {
    resourcesProduced: new Map(),
    decayedNodes: [],
    completedBuilds: [],
    sectorEvents: [],
    completedCrafts: [],
  };
}

function makeMockCtx(overrides: Partial<TickResultContext> = {}): TickResultContext {
  const players = new Map<string, PlayerState>();
  return {
    node: {
      broadcast: vi.fn().mockResolvedValue(undefined),
      sendDirect: vi.fn().mockResolvedValue(undefined),
    } as any,
    players,
    sectorManager: {
      findNode: vi.fn().mockReturnValue(null),
      getSector: vi.fn().mockReturnValue(undefined),
      getAllSectors: vi.fn().mockReturnValue(new Map()),
      getOwnedNodes: vi.fn().mockReturnValue([]),
      getBuildQueue: vi.fn().mockReturnValue(new Map()),
      countTeleportersInSector: vi.fn().mockReturnValue(0),
    } as any,
    allianceManager: {
      expireAlliances: vi.fn().mockReturnValue([]),
      getAll: vi.fn().mockReturnValue(new Map()),
      size: 0,
    } as any,
    scoreManager: {
      incrementCoBuilds: vi.fn(),
      computeScore: vi.fn().mockReturnValue({
        overall: 10, territory: 4, exploration: 3, cooperation: 3,
      }),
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
    persistence: {
      save: vi.fn().mockResolvedValue(undefined),
    } as any,
    tickProcessor: {
      getCraftQueue: vi.fn().mockReturnValue(new Map()),
    } as any,
    playerManager: {
      getExploredSectorCount: vi.fn().mockReturnValue(0),
      cleanupStaleMaps: vi.fn().mockReturnValue(0),
    } as any,
    log: {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    } as any,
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

describe('TickResultHandler', () => {
  let handler: TickResultHandler;

  beforeEach(() => {
    handler = new TickResultHandler();
  });

  describe('empty tick result', () => {
    it('handles an empty tick result without errors', async () => {
      const ctx = makeMockCtx();
      await expect(handler.handleTickResult(emptyTickResult(), ctx)).resolves.not.toThrow();
    });

    it('does not send any DMs for empty result', async () => {
      const ctx = makeMockCtx();
      await handler.handleTickResult(emptyTickResult(), ctx);
      expect(ctx.node.sendDirect).not.toHaveBeenCalled();
    });

    it('does not record ledger entries for empty result', async () => {
      const ctx = makeMockCtx();
      await handler.handleTickResult(emptyTickResult(), ctx);
      expect(ctx.recordLedgerEntry).not.toHaveBeenCalled();
    });
  });

  describe('resource income notifications', () => {
    it('sends resource DM to each player with production', async () => {
      const pubkey = 'b'.repeat(64);
      const player = makePlayer({ pubkeyHex: pubkey, peerId: 'peer-b' });
      const ctx = makeMockCtx();
      ctx.players.set(pubkey, player);

      const result = emptyTickResult();
      result.resourcesProduced.set(pubkey, {
        resources: { CRYSTAL: 5 },
        details: [{ nodeId: 'node-1', resource: 'CRYSTAL' as any, amount: 5 }],
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.node.sendDirect).toHaveBeenCalledWith(
        'peer-b',
        expect.any(Uint8Array),
        pubkey,
      );
    });

    it('skips resource DM for unknown player', async () => {
      const ctx = makeMockCtx();
      const result = emptyTickResult();
      result.resourcesProduced.set('unknown'.padEnd(64, '0'), {
        resources: { CRYSTAL: 5 },
        details: [],
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.node.sendDirect).not.toHaveBeenCalled();
    });

    it('does not throw if sendDirect fails', async () => {
      const pubkey = 'c'.repeat(64);
      const player = makePlayer({ pubkeyHex: pubkey });
      const ctx = makeMockCtx({
        node: {
          broadcast: vi.fn().mockResolvedValue(undefined),
          sendDirect: vi.fn().mockRejectedValue(new Error('network')),
        } as any,
      });
      ctx.players.set(pubkey, player);

      const result = emptyTickResult();
      result.resourcesProduced.set(pubkey, {
        resources: { CRYSTAL: 5 },
        details: [],
      });

      await expect(handler.handleTickResult(result, ctx)).resolves.not.toThrow();
    });
  });

  describe('decay events', () => {
    it('records ledger entry for each decayed node', async () => {
      const ctx = makeMockCtx({ currentTick: 10 });
      const result = emptyTickResult();
      result.decayedNodes.push({
        nodeId: 'node-1',
        sectorKey: '0,0',
        owner: 'a'.repeat(64),
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.recordLedgerEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'drift:decay',
          tick: 10,
          data: expect.objectContaining({ nodeId: 'node-1' }),
        }),
      );
    });

    it('removes decayed node from owner nodesOwned set', async () => {
      const pubkey = 'd'.repeat(64);
      const player = makePlayer({ pubkeyHex: pubkey, nodesOwned: new Set(['node-1']) });
      const ctx = makeMockCtx();
      ctx.players.set(pubkey, player);

      const result = emptyTickResult();
      result.decayedNodes.push({ nodeId: 'node-1', sectorKey: '0,0', owner: pubkey });

      await handler.handleTickResult(result, ctx);
      expect(player.nodesOwned.has('node-1')).toBe(false);
    });

    it('publishes spectator decay event', async () => {
      const ctx = makeMockCtx();
      const result = emptyTickResult();
      result.decayedNodes.push({
        nodeId: 'node-1', sectorKey: '1,2', owner: 'e'.repeat(64),
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.spectator.decayEvent).toHaveBeenCalledWith(
        'node-1', { x: 1, y: 2 }, 'e'.repeat(64), ctx.currentTick,
      );
    });

    it('generates challenge for decayed node with null challenge', async () => {
      const node = { challenge: null, owner: null };
      const ctx = makeMockCtx();
      (ctx.sectorManager.findNode as any).mockReturnValue({ node, sectorKey: '0,0' });

      const result = emptyTickResult();
      result.decayedNodes.push({
        nodeId: 'node-1', sectorKey: '0,0', owner: 'f'.repeat(64),
      });

      await handler.handleTickResult(result, ctx);
      expect(node.challenge).not.toBeNull();
    });
  });

  describe('completed builds', () => {
    it('broadcasts build:complete on sector tag', async () => {
      const ctx = makeMockCtx();
      const result = emptyTickResult();
      result.completedBuilds.push({
        nodeId: 'node-1',
        sectorKey: '1,0',
        builder: 'a'.repeat(64),
        structureType: 'extractor' as StructureType,
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.node.broadcast).toHaveBeenCalled();
    });

    it('records ledger entry for build', async () => {
      const ctx = makeMockCtx({ currentTick: 5 });
      const result = emptyTickResult();
      result.completedBuilds.push({
        nodeId: 'node-1',
        sectorKey: '0,1',
        builder: 'a'.repeat(64),
        structureType: 'refinery' as StructureType,
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.recordLedgerEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'drift:build',
          data: expect.objectContaining({
            structure: 'refinery',
            level: 1,
          }),
        }),
      );
    });

    it('publishes spectator structureBuilt for new builds', async () => {
      const ctx = makeMockCtx();
      const result = emptyTickResult();
      result.completedBuilds.push({
        nodeId: 'node-1', sectorKey: '0,0', builder: 'a'.repeat(64),
        structureType: 'extractor' as StructureType,
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.spectator.structureBuilt).toHaveBeenCalled();
      expect(ctx.spectator.upgradeCompleted).not.toHaveBeenCalled();
    });

    it('publishes spectator upgradeCompleted for upgrades', async () => {
      const ctx = makeMockCtx();
      const result = emptyTickResult();
      result.completedBuilds.push({
        nodeId: 'node-1', sectorKey: '0,0', builder: 'a'.repeat(64),
        structureType: 'extractor' as StructureType, isUpgrade: true, newLevel: 2,
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.spectator.upgradeCompleted).toHaveBeenCalled();
      expect(ctx.spectator.structureBuilt).not.toHaveBeenCalled();
    });

    it('increments co-builds when allied player is in sector', async () => {
      const builder = 'a'.repeat(64);
      const ally = 'b'.repeat(64);
      const allyPlayer = makePlayer({
        pubkeyHex: ally,
        subscribedSectors: new Set(['0,0']),
      });

      const ctx = makeMockCtx({
        getPlayerAlliances: vi.fn().mockReturnValue([
          { id: 'alliance-1', name: 'test', members: [builder, ally], terms: 'open', formedTick: 0 },
        ]),
      });
      ctx.players.set(builder, makePlayer({ pubkeyHex: builder }));
      ctx.players.set(ally, allyPlayer);

      const result = emptyTickResult();
      result.completedBuilds.push({
        nodeId: 'node-1', sectorKey: '0,0', builder,
        structureType: 'extractor' as StructureType,
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.scoreManager.incrementCoBuilds).toHaveBeenCalledWith(builder);
    });

    it('does not increment co-builds when no ally in sector', async () => {
      const builder = 'a'.repeat(64);
      const ctx = makeMockCtx({
        getPlayerAlliances: vi.fn().mockReturnValue([
          { id: 'alliance-1', name: 'test', members: [builder, 'b'.repeat(64)], terms: 'open', formedTick: 0 },
        ]),
      });
      ctx.players.set(builder, makePlayer({ pubkeyHex: builder }));

      const result = emptyTickResult();
      result.completedBuilds.push({
        nodeId: 'node-1', sectorKey: '0,0', builder,
        structureType: 'extractor' as StructureType,
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.scoreManager.incrementCoBuilds).not.toHaveBeenCalled();
    });
  });

  describe('completed crafts', () => {
    it('broadcasts craft:complete and sends DM to crafter', async () => {
      const crafter = 'a'.repeat(64);
      const player = makePlayer({ pubkeyHex: crafter, peerId: 'peer-a' });
      const ctx = makeMockCtx();
      ctx.players.set(crafter, player);

      const result = emptyTickResult();
      result.completedCrafts.push({
        job: { recipeId: 'smelt-ore', nodeId: 'node-1', sectorKey: '0,0', crafterPubkey: crafter, ticksRemaining: 0 },
        recipe: { id: 'smelt-ore', name: 'Smelt Ore', inputs: { ORE: 5 }, outputs: { CRYSTAL: 3 }, requiredStructure: 'refinery' as any, minLevel: 1, ticks: 2 },
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.node.broadcast).toHaveBeenCalled();
      expect(ctx.node.sendDirect).toHaveBeenCalledWith(
        'peer-a', expect.any(Uint8Array), crafter,
      );
    });

    it('records ledger entry for craft', async () => {
      const ctx = makeMockCtx();
      const result = emptyTickResult();
      result.completedCrafts.push({
        job: { recipeId: 'smelt-ore', nodeId: 'node-1', sectorKey: '0,0', crafterPubkey: 'a'.repeat(64), ticksRemaining: 0 },
        recipe: { id: 'smelt-ore', name: 'Smelt Ore', inputs: { ORE: 5 }, outputs: { CRYSTAL: 3 }, requiredStructure: 'refinery' as any, minLevel: 1, ticks: 2 },
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.recordLedgerEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'drift:build',
          data: expect.objectContaining({ action: 'craft', recipeId: 'smelt-ore' }),
        }),
      );
    });

    it('publishes spectator craft completed event', async () => {
      const ctx = makeMockCtx();
      const result = emptyTickResult();
      result.completedCrafts.push({
        job: { recipeId: 'smelt-ore', nodeId: 'node-1', sectorKey: '1,2', crafterPubkey: 'a'.repeat(64), ticksRemaining: 0 },
        recipe: { id: 'smelt-ore', name: 'Smelt Ore', inputs: { ORE: 5 }, outputs: { CRYSTAL: 3 }, requiredStructure: 'refinery' as any, minLevel: 1, ticks: 2 },
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.spectator.craftCompleted).toHaveBeenCalledWith(
        { x: 1, y: 2 }, 'node-1', 'smelt-ore', 'Smelt Ore',
        'a'.repeat(64), { CRYSTAL: 3 }, ctx.currentTick,
      );
    });
  });

  describe('sector events', () => {
    it('broadcasts sector events on sector tag', async () => {
      const ctx = makeMockCtx();
      const result = emptyTickResult();
      result.sectorEvents.push({
        sectorKey: '0,1',
        event: {
          type: 'storm' as any,
          data: { description: 'A fierce storm sweeps through' },
          tick: 1,
        } as any,
      });

      await handler.handleTickResult(result, ctx);
      expect(ctx.node.broadcast).toHaveBeenCalled();
      expect(ctx.spectator.sectorEvent).toHaveBeenCalled();
    });
  });

  describe('alliance expiry', () => {
    it('calls expireAlliances with current tick', async () => {
      const ctx = makeMockCtx({ currentTick: 42 });
      await handler.handleTickResult(emptyTickResult(), ctx);
      expect(ctx.allianceManager.expireAlliances).toHaveBeenCalledWith(42);
    });

    it('logs expired alliance names', async () => {
      const ctx = makeMockCtx({ currentTick: 10 });
      (ctx.allianceManager.expireAlliances as any).mockReturnValue(['Alpha', 'Beta']);

      await handler.handleTickResult(emptyTickResult(), ctx);
      expect(ctx.log.info).toHaveBeenCalledWith(expect.stringContaining('Alpha'));
      expect(ctx.log.info).toHaveBeenCalledWith(expect.stringContaining('Beta'));
    });
  });

  describe('periodic tasks (every 5 ticks)', () => {
    it('publishes map overview and leaderboard at tick 5', async () => {
      const ctx = makeMockCtx({ currentTick: 5 });
      await handler.handleTickResult(emptyTickResult(), ctx);
      expect(ctx.spectator.mapOverview).toHaveBeenCalled();
      expect(ctx.spectator.leaderboardUpdate).toHaveBeenCalled();
    });

    it('saves state at tick 5', async () => {
      const ctx = makeMockCtx({ currentTick: 10 });
      await handler.handleTickResult(emptyTickResult(), ctx);
      expect(ctx.persistence.save).toHaveBeenCalled();
    });

    it('does NOT publish overview at tick 3', async () => {
      const ctx = makeMockCtx({ currentTick: 3 });
      await handler.handleTickResult(emptyTickResult(), ctx);
      expect(ctx.spectator.mapOverview).not.toHaveBeenCalled();
      expect(ctx.persistence.save).not.toHaveBeenCalled();
    });

    it('includes player data in leaderboard', async () => {
      const pubkey = 'a'.repeat(64);
      const player = makePlayer({ pubkeyHex: pubkey, sectorsExplored: new Set(['0,0', '1,1']) });
      const ctx = makeMockCtx({ currentTick: 5 });
      ctx.players.set(pubkey, player);

      await handler.handleTickResult(emptyTickResult(), ctx);
      expect(ctx.spectator.leaderboardUpdate).toHaveBeenCalledWith(
        5,
        expect.arrayContaining([
          expect.objectContaining({ pubkeyHex: pubkey }),
        ]),
      );
    });
  });

  describe('long-session cleanup (every 50 ticks)', () => {
    it('runs cleanup at tick 50', async () => {
      const ctx = makeMockCtx({ currentTick: 50 });
      await handler.handleTickResult(emptyTickResult(), ctx);
      expect(ctx.playerManager.cleanupStaleMaps).toHaveBeenCalled();
      expect(ctx.scoreManager.cleanup).toHaveBeenCalled();
    });

    it('does NOT run cleanup at tick 25', async () => {
      const ctx = makeMockCtx({ currentTick: 25 });
      await handler.handleTickResult(emptyTickResult(), ctx);
      expect(ctx.playerManager.cleanupStaleMaps).not.toHaveBeenCalled();
    });

    it('logs cleanup when entries were pruned', async () => {
      const ctx = makeMockCtx({ currentTick: 100 });
      (ctx.playerManager.cleanupStaleMaps as any).mockReturnValue(3);
      (ctx.scoreManager.cleanup as any).mockReturnValue(2);

      await handler.handleTickResult(emptyTickResult(), ctx);
      expect(ctx.log.info).toHaveBeenCalledWith(
        expect.stringContaining('5 stale map entries'),
      );
    });
  });

  describe('sector state re-broadcast', () => {
    it('broadcasts sector state for all active player sectors', async () => {
      const pubkey = 'a'.repeat(64);
      const player = makePlayer({
        pubkeyHex: pubkey,
        subscribedSectors: new Set(['0,0', '1,1']),
      });
      const ctx = makeMockCtx();
      ctx.players.set(pubkey, player);
      (ctx.sectorManager.getSector as any).mockReturnValue({
        coords: { x: 0, y: 0 },
        nodes: [],
        terrain: 'plains',
        activeEvent: null,
      });

      await handler.handleTickResult(emptyTickResult(), ctx);
      // Should broadcast for each subscribed sector
      expect(ctx.sectorManager.getSector).toHaveBeenCalledTimes(2);
    });

    it('skips broadcast for undefined sectors', async () => {
      const pubkey = 'a'.repeat(64);
      const player = makePlayer({
        pubkeyHex: pubkey,
        subscribedSectors: new Set(['99,99']),
      });
      const ctx = makeMockCtx();
      ctx.players.set(pubkey, player);
      (ctx.sectorManager.getSector as any).mockReturnValue(undefined);

      await handler.handleTickResult(emptyTickResult(), ctx);
      // Should call getSector but not broadcast
      expect(ctx.sectorManager.getSector).toHaveBeenCalled();
      expect(ctx.node.broadcast).not.toHaveBeenCalled();
    });
  });

  describe('multiple events in single tick', () => {
    it('handles decay, build, and craft in the same tick', async () => {
      const pubkey = 'a'.repeat(64);
      const player = makePlayer({ pubkeyHex: pubkey, nodesOwned: new Set(['node-decay']) });
      const ctx = makeMockCtx({ currentTick: 5 });
      ctx.players.set(pubkey, player);

      const result = emptyTickResult();
      result.decayedNodes.push({ nodeId: 'node-decay', sectorKey: '0,0', owner: pubkey });
      result.completedBuilds.push({
        nodeId: 'node-build', sectorKey: '1,1', builder: pubkey,
        structureType: 'extractor' as StructureType,
      });
      result.completedCrafts.push({
        job: { recipeId: 'smelt-ore', nodeId: 'node-craft', sectorKey: '2,2', crafterPubkey: pubkey, ticksRemaining: 0 },
        recipe: { id: 'smelt-ore', name: 'Smelt Ore', inputs: { ORE: 5 }, outputs: { CRYSTAL: 3 }, requiredStructure: 'refinery' as any, minLevel: 1, ticks: 2 },
      });

      await handler.handleTickResult(result, ctx);
      // decay + build + craft = 3 ledger entries, plus periodic save
      expect(ctx.recordLedgerEntry).toHaveBeenCalledTimes(3);
      expect(ctx.spectator.decayEvent).toHaveBeenCalled();
      expect(ctx.spectator.structureBuilt).toHaveBeenCalled();
      expect(ctx.spectator.craftCompleted).toHaveBeenCalled();
    });
  });
});
