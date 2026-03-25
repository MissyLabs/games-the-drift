/**
 * Tests for DriftHost lifecycle and state management.
 *
 * Covers constructor defaults, game state transitions, operational stats,
 * accessor methods, and tick processing guards.
 */

import { describe, it, expect, vi } from 'vitest';
import { DriftHost } from '../src/host/drift-host.js';
import { TickResultHandler, type TickResultContext } from '../src/host/tick-result-handler.js';
import { AllianceManager } from '../src/host/alliance-manager.js';
import { ScoreManager } from '../src/host/score-manager.js';
import { PlayerManager } from '../src/host/player-manager.js';
import { DmValidator } from '../src/host/dm-validator.js';
import { generateWorld, generateSeed } from '../src/host/world-generator.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { TickProcessor } from '../src/host/tick-processor.js';
import type { PlayerState } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// DriftHost constructor
// ---------------------------------------------------------------------------

describe('DriftHost construction', () => {
  it('creates with default options', () => {
    const host = new DriftHost();
    expect(host.getGameState()).toBe('lobby');
    expect(host.getCurrentTick()).toBe(0);
    expect(host.getPlayerCount()).toBe(0);
  });

  it('creates with custom seed', () => {
    const seed = 'a'.repeat(64);
    const host = new DriftHost({ seed });
    expect(host.getSeed()).toBe(seed);
  });

  it('generates random seed when none provided', () => {
    const host1 = new DriftHost();
    const host2 = new DriftHost();
    // Seeds should be different (very high probability)
    expect(host1.getSeed()).not.toBe(host2.getSeed());
  });

  it('getAlliances returns empty map initially', () => {
    const host = new DriftHost();
    expect(host.getAlliances().size).toBe(0);
  });

  it('getPlayerAlliances returns empty for unknown player', () => {
    const host = new DriftHost();
    expect(host.getPlayerAlliances('unknown')).toEqual([]);
  });

  it('getPlayerScore returns null for unknown player', () => {
    const host = new DriftHost();
    expect(host.getPlayerScore('unknown')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// TickResultHandler with various tick numbers
// ---------------------------------------------------------------------------

describe('TickResultHandler periodic task boundaries', () => {
  let handler: TickResultHandler;

  function makeCtx(tick: number): TickResultContext {
    return {
      node: {
        broadcast: vi.fn().mockResolvedValue(undefined),
        sendDirect: vi.fn().mockResolvedValue(undefined),
      } as any,
      players: new Map(),
      sectorManager: {
        findNode: vi.fn(),
        getSector: vi.fn(),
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
      currentTick: tick,
      getPlayerAlliances: vi.fn().mockReturnValue([]),
      countActiveBotsInSector: vi.fn().mockReturnValue(0),
      recordLedgerEntry: vi.fn().mockResolvedValue(undefined),
    };
  }

  beforeEach(() => {
    handler = new TickResultHandler();
  });

  const emptyResult = () => ({
    resourcesProduced: new Map(),
    decayedNodes: [],
    completedBuilds: [],
    sectorEvents: [],
    completedCrafts: [],
  });

  it('tick 1: no periodic tasks', async () => {
    const ctx = makeCtx(1);
    await handler.handleTickResult(emptyResult(), ctx);
    expect(ctx.spectator.mapOverview).not.toHaveBeenCalled();
    expect(ctx.persistence.save).not.toHaveBeenCalled();
    expect(ctx.playerManager.cleanupStaleMaps).not.toHaveBeenCalled();
  });

  it('tick 5: overview + leaderboard + save', async () => {
    const ctx = makeCtx(5);
    await handler.handleTickResult(emptyResult(), ctx);
    expect(ctx.spectator.mapOverview).toHaveBeenCalled();
    expect(ctx.spectator.leaderboardUpdate).toHaveBeenCalled();
    expect(ctx.persistence.save).toHaveBeenCalled();
  });

  it('tick 10: overview + save', async () => {
    const ctx = makeCtx(10);
    await handler.handleTickResult(emptyResult(), ctx);
    expect(ctx.spectator.mapOverview).toHaveBeenCalled();
    expect(ctx.persistence.save).toHaveBeenCalled();
  });

  it('tick 49: no cleanup', async () => {
    const ctx = makeCtx(49);
    await handler.handleTickResult(emptyResult(), ctx);
    expect(ctx.playerManager.cleanupStaleMaps).not.toHaveBeenCalled();
  });

  it('tick 50: cleanup runs', async () => {
    const ctx = makeCtx(50);
    await handler.handleTickResult(emptyResult(), ctx);
    expect(ctx.playerManager.cleanupStaleMaps).toHaveBeenCalled();
    expect(ctx.scoreManager.cleanup).toHaveBeenCalled();
  });

  it('tick 100: both save and cleanup', async () => {
    const ctx = makeCtx(100);
    await handler.handleTickResult(emptyResult(), ctx);
    expect(ctx.spectator.mapOverview).toHaveBeenCalled();
    expect(ctx.persistence.save).toHaveBeenCalled();
    expect(ctx.playerManager.cleanupStaleMaps).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// DmValidator standalone
// ---------------------------------------------------------------------------

describe('DmValidator configuration', () => {
  it('creates with default config', () => {
    const validator = new DmValidator();
    expect(validator.getDedupCacheSize()).toBe(0);
    expect(validator.getActiveCooldowns()).toBe(0);
  });

  it('resetPerTick clears invalid request counters', () => {
    const validator = new DmValidator();
    validator.resetPerTick();
    // Should not throw
    expect(validator.getActiveCooldowns()).toBe(0);
  });

  it('pruneStaleEntries runs without error on empty state', () => {
    const validator = new DmValidator();
    validator.pruneStaleEntries();
    expect(validator.getDedupCacheSize()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// AllianceManager size tracking
// ---------------------------------------------------------------------------

describe('AllianceManager size tracking', () => {
  it('tracks size through formation and dissolution', () => {
    const am = new AllianceManager();
    expect(am.size).toBe(0);

    am.formAlliance('a'.repeat(64), 'b'.repeat(64), 'a1', 'open', 1);
    expect(am.size).toBe(1);

    am.formAlliance('c'.repeat(64), 'd'.repeat(64), 'a2', 'open', 1);
    expect(am.size).toBe(2);

    am.leaveAlliance('a'.repeat(64), 'a1');
    expect(am.size).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// PlayerManager edge cases
// ---------------------------------------------------------------------------

describe('PlayerManager edge cases', () => {
  it('creates with undefined logger', () => {
    const pm = new PlayerManager();
    expect(pm.getPlayers().size).toBe(0);
  });

  it('countPlayersInSector returns 0 for empty game', () => {
    const pm = new PlayerManager();
    expect(pm.countPlayersInSector('0,0')).toBe(0);
  });

  it('getExploredSectorCount returns 0 for empty game', () => {
    const pm = new PlayerManager();
    expect(pm.getExploredSectorCount()).toBe(0);
  });

  it('cleanupStaleMaps returns 0 for empty game', () => {
    const pm = new PlayerManager();
    expect(pm.cleanupStaleMaps()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// SectorManager lazy generation
// ---------------------------------------------------------------------------

describe('SectorManager lazy generation', () => {
  it('generates sector on demand within bounds', () => {
    const seed = 'a'.repeat(64);
    const sectors = generateWorld(seed);
    const sm = new SectorManager(sectors, seed);

    // Initial 3x3 grid should exist
    const center = sm.getSector({ x: 0, y: 0 });
    expect(center).toBeDefined();

    // Beyond initial grid but within bounds should be lazily generated
    const distant = sm.getSector({ x: 5, y: 5 });
    expect(distant).toBeDefined();
    expect(distant!.nodes.length).toBeGreaterThan(0);
  });

  it('returns undefined for out-of-bounds sector', () => {
    const seed = 'a'.repeat(64);
    const sectors = generateWorld(seed);
    const sm = new SectorManager(sectors, seed, 10);

    const oob = sm.getSector({ x: 100, y: 100 });
    expect(oob).toBeUndefined();
  });

  it('getMaterialisedCount returns initial grid size', () => {
    const seed = 'a'.repeat(64);
    const sectors = generateWorld(seed);
    const sm = new SectorManager(sectors, seed);

    expect(sm.getMaterialisedCount()).toBe(9); // 3x3 grid
  });
});

// ---------------------------------------------------------------------------
// TickProcessor with empty state
// ---------------------------------------------------------------------------

describe('TickProcessor with no players', () => {
  it('produces empty result for empty game', () => {
    const seed = 'a'.repeat(64);
    const sectors = generateWorld(seed);
    const sm = new SectorManager(sectors, seed);
    const players = new Map<string, PlayerState>();
    const tp = new TickProcessor(sm, players, seed);

    const result = tp.processTick(1);
    expect(result.resourcesProduced.size).toBe(0);
    expect(result.decayedNodes.length).toBe(0);
    expect(result.completedBuilds.length).toBe(0);
    expect(result.completedCrafts.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// World generation edge cases
// ---------------------------------------------------------------------------

describe('World generation edge cases', () => {
  it('generateSeed produces 64-char hex strings', () => {
    const seed = generateSeed();
    expect(seed.length).toBe(64);
    expect(/^[0-9a-f]{64}$/.test(seed)).toBe(true);
  });

  it('generateWorld produces 9 sectors for default grid', () => {
    const seed = generateSeed();
    const sectors = generateWorld(seed);
    expect(sectors.size).toBe(9);
  });

  it('all sectors have at least 1 node', () => {
    const seed = generateSeed();
    const sectors = generateWorld(seed);
    for (const sector of sectors.values()) {
      expect(sector.nodes.length).toBeGreaterThan(0);
    }
  });

  it('all unclaimed nodes have challenges', () => {
    const seed = generateSeed();
    const sectors = generateWorld(seed);
    for (const sector of sectors.values()) {
      for (const node of sector.nodes) {
        if (node.owner === null) {
          expect(node.challenge).not.toBeNull();
        }
      }
    }
  });
});
