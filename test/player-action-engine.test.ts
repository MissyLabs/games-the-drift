/**
 * Tests for PlayerActionEngine — the extracted autonomous decision cycle
 * for DriftPlayer. Tests challenge solving, build/upgrade/craft requests,
 * alliance negotiation, exploration fallback, and reconnection triggers.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PlayerActionEngine, type ActionEngineContext } from '../src/player/player-action-engine.js';
import { Explorer } from '../src/player/explorer.js';
import { Solver } from '../src/player/solver.js';
import { Builder } from '../src/player/builder.js';
import { Logger } from '../src/shared/logger.js';
import type { NodeState, SectorStatePayload, Challenge } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MY_PUBKEY = 'aa'.repeat(32);
const OTHER_PUBKEY = 'bb'.repeat(32);

function makeChallenge(difficulty = 4): Challenge {
  return {
    type: 'hash-preimage',
    difficulty,
    target: '00'.repeat(32),
    seed: 'test-seed-1234567890abcdef',
  };
}

function makeNode(overrides: Partial<NodeState> = {}): NodeState {
  return {
    nodeId: `node-${Math.random().toString(36).slice(2, 8)}`,
    resource: 'CRYSTAL',
    owner: null,
    structures: [],
    challenge: null,
    health: 100,
    lastOwnerPresenceTick: 0,
    productionRate: 2,
    ...overrides,
  } as NodeState;
}

function makeSectorState(overrides: Partial<SectorStatePayload> = {}): SectorStatePayload {
  return {
    type: 'sector:state',
    sector: { x: 0, y: 0 },
    tick: 1,
    nodes: [],
    terrain: 'plains' as any,
    adjacentSectors: [{ x: 1, y: 0 }, { x: 0, y: 1 }],
    ...overrides,
  };
}

function makeContext(overrides: Partial<ActionEngineContext> = {}): ActionEngineContext {
  return {
    log: new Logger({ component: 'test', level: 'error' }),
    explorer: new Explorer(),
    solver: new Solver(),
    builder: new Builder(),
    getPublicKeyHex: () => MY_PUBKEY,
    hostPeerId: 'host-peer',
    hostPubkeyHex: 'cc'.repeat(32),
    worldSeed: 'seed1234',
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 10 },
    ownedNodes: new Map(),
    currentSectorState: null,
    allies: new Set(),
    proposedTo: new Set(),
    nearbyPlayers: new Set(),
    running: true,
    reconnecting: false,
    sectorEnteredAt: 0,
    enterSector: vi.fn().mockResolvedValue(undefined),
    attemptReconnect: vi.fn().mockResolvedValue(undefined),
    sendDirect: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('PlayerActionEngine', () => {
  let ctx: ActionEngineContext;
  let engine: PlayerActionEngine;

  beforeEach(() => {
    ctx = makeContext();
    engine = new PlayerActionEngine(ctx);
  });

  // -------------------------------------------------------------------------
  // Precondition checks
  // -------------------------------------------------------------------------

  describe('precondition checks', () => {
    it('does nothing without host', async () => {
      ctx.hostPeerId = null;
      ctx.reconnecting = true; // Already reconnecting
      await engine.execute();
      expect(ctx.sendDirect).not.toHaveBeenCalled();
    });

    it('triggers reconnect when host lost and not already reconnecting', async () => {
      ctx.hostPeerId = null;
      ctx.reconnecting = false;
      ctx.running = true;
      await engine.execute();
      expect(ctx.attemptReconnect).toHaveBeenCalled();
    });

    it('does not reconnect when not running', async () => {
      ctx.hostPeerId = null;
      ctx.running = false;
      await engine.execute();
      expect(ctx.attemptReconnect).not.toHaveBeenCalled();
    });

    it('does nothing without world seed', async () => {
      ctx.worldSeed = null;
      await engine.execute();
      expect(ctx.sendDirect).not.toHaveBeenCalled();
    });

    it('does nothing without sector state', async () => {
      ctx.currentSectorState = null;
      await engine.execute();
      expect(ctx.sendDirect).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Challenge solving
  // -------------------------------------------------------------------------

  describe('challenge solving', () => {
    it('attempts to solve unclaimed node challenges', async () => {
      const challenge = makeChallenge(4);
      const solveSpy = vi.spyOn(ctx.solver, 'solve').mockResolvedValue({
        preimage: 'solution-preimage',
        nonce: 42,
      });

      ctx.currentSectorState = makeSectorState({
        nodes: [makeNode({ nodeId: 'n-1', challenge })],
      });

      await engine.execute();

      expect(solveSpy).toHaveBeenCalledWith(challenge);
      expect(ctx.sendDirect).toHaveBeenCalled();
      // Verify payload contains solution
      const callArgs = (ctx.sendDirect as any).mock.calls[0];
      expect(callArgs[0]).toBe('host-peer');
    });

    it('skips solving when solver is busy', async () => {
      vi.spyOn(ctx.solver, 'isSolving').mockReturnValue(true);
      const solveSpy = vi.spyOn(ctx.solver, 'solve');

      ctx.currentSectorState = makeSectorState({
        nodes: [makeNode({ nodeId: 'n-1', challenge: makeChallenge(4) })],
      });

      await engine.execute();

      expect(solveSpy).not.toHaveBeenCalled();
    });

    it('skips already-claimed nodes', async () => {
      const solveSpy = vi.spyOn(ctx.solver, 'solve');

      ctx.currentSectorState = makeSectorState({
        nodes: [makeNode({ nodeId: 'n-1', owner: OTHER_PUBKEY, challenge: makeChallenge(4) })],
      });

      await engine.execute();

      expect(solveSpy).not.toHaveBeenCalled();
    });

    it('does not send DM when solve returns null', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);

      ctx.currentSectorState = makeSectorState({
        nodes: [makeNode({ nodeId: 'n-1', challenge: makeChallenge(4) })],
      });

      await engine.execute();

      // sendDirect should not be called for challenge solution
      // (may still be called for build/upgrade/craft)
      const calls = (ctx.sendDirect as any).mock.calls;
      for (const call of calls) {
        // Ensure no challenge:solution DMs sent
        const decoded = new TextDecoder().decode(call[1]);
        expect(decoded).not.toContain('challenge:solution');
      }
    });

    it('only attempts one challenge per cycle', async () => {
      const solveSpy = vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);

      ctx.currentSectorState = makeSectorState({
        nodes: [
          makeNode({ nodeId: 'n-1', challenge: makeChallenge(4) }),
          makeNode({ nodeId: 'n-2', challenge: makeChallenge(4) }),
        ],
      });

      await engine.execute();

      expect(solveSpy).toHaveBeenCalledTimes(1);
    });
  });

  // -------------------------------------------------------------------------
  // Build decisions
  // -------------------------------------------------------------------------

  describe('build decisions', () => {
    it('sends build request when builder decides to build', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue({
        nodeId: 'n-owned',
        structure: 'extractor' as any,
      });

      ctx.currentSectorState = makeSectorState({
        nodes: [makeNode({ nodeId: 'n-owned', owner: MY_PUBKEY })],
      });

      await engine.execute();

      expect(ctx.sendDirect).toHaveBeenCalled();
    });

    it('updates ownedNodes map from sector state', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      const ownedNode = makeNode({ nodeId: 'n-mine', owner: MY_PUBKEY });

      ctx.currentSectorState = makeSectorState({
        nodes: [ownedNode, makeNode({ nodeId: 'n-other', owner: OTHER_PUBKEY })],
      });

      await engine.execute();

      expect(ctx.ownedNodes.has('n-mine')).toBe(true);
      expect(ctx.ownedNodes.has('n-other')).toBe(false);
    });

    it('does not send build request when builder returns null', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideUpgrade').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideCraft').mockReturnValue(null);

      ctx.currentSectorState = makeSectorState({
        nodes: [makeNode({ nodeId: 'n-1', owner: MY_PUBKEY })],
        adjacentSectors: [],
      });

      await engine.execute();

      expect(ctx.sendDirect).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Upgrade decisions
  // -------------------------------------------------------------------------

  describe('upgrade decisions', () => {
    it('sends upgrade request when builder decides to upgrade', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideUpgrade').mockReturnValue({
        nodeId: 'n-1',
        structureIndex: 0,
      });

      ctx.currentSectorState = makeSectorState({
        nodes: [makeNode({ nodeId: 'n-1', owner: MY_PUBKEY })],
      });

      await engine.execute();

      expect(ctx.sendDirect).toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Craft decisions
  // -------------------------------------------------------------------------

  describe('craft decisions', () => {
    it('sends craft request when builder decides to craft', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideUpgrade').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideCraft').mockReturnValue({
        recipeId: 'smelt-ore',
        nodeId: 'n-1',
      });

      ctx.currentSectorState = makeSectorState({
        nodes: [makeNode({ nodeId: 'n-1', owner: MY_PUBKEY })],
      });

      await engine.execute();

      expect(ctx.sendDirect).toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Alliance negotiation
  // -------------------------------------------------------------------------

  describe('alliance negotiation', () => {
    it('proposes alliance to nearby non-allied players', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideUpgrade').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideCraft').mockReturnValue(null);

      ctx.currentSectorState = makeSectorState({
        nodes: [
          makeNode({ nodeId: 'n-mine', owner: MY_PUBKEY }),
          makeNode({ nodeId: 'n-other', owner: OTHER_PUBKEY }),
        ],
      });

      await engine.execute();

      expect(ctx.proposedTo.has(OTHER_PUBKEY)).toBe(true);
      expect(ctx.sendDirect).toHaveBeenCalled();
    });

    it('does not propose to already-allied players', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideUpgrade').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideCraft').mockReturnValue(null);
      ctx.allies.add(OTHER_PUBKEY);

      ctx.currentSectorState = makeSectorState({
        nodes: [
          makeNode({ nodeId: 'n-mine', owner: MY_PUBKEY }),
          makeNode({ nodeId: 'n-other', owner: OTHER_PUBKEY }),
        ],
      });

      await engine.execute();

      expect(ctx.sendDirect).not.toHaveBeenCalled();
    });

    it('does not re-propose to previously proposed players', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideUpgrade').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideCraft').mockReturnValue(null);
      ctx.proposedTo.add(OTHER_PUBKEY);

      ctx.currentSectorState = makeSectorState({
        nodes: [
          makeNode({ nodeId: 'n-mine', owner: MY_PUBKEY }),
          makeNode({ nodeId: 'n-other', owner: OTHER_PUBKEY }),
        ],
      });

      await engine.execute();

      expect(ctx.sendDirect).not.toHaveBeenCalled();
    });

    it('handles sendDirect failure gracefully during alliance proposal', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideUpgrade').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideCraft').mockReturnValue(null);
      (ctx.sendDirect as any).mockRejectedValue(new Error('network error'));

      ctx.currentSectorState = makeSectorState({
        nodes: [
          makeNode({ nodeId: 'n-mine', owner: MY_PUBKEY }),
          makeNode({ nodeId: 'n-other', owner: OTHER_PUBKEY }),
        ],
      });

      // Should not throw
      await engine.execute();
      expect(ctx.proposedTo.has(OTHER_PUBKEY)).toBe(true);
    });

    it('only proposes one alliance per cycle', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideUpgrade').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideCraft').mockReturnValue(null);

      const player2 = 'dd'.repeat(32);
      ctx.currentSectorState = makeSectorState({
        nodes: [
          makeNode({ nodeId: 'n-mine', owner: MY_PUBKEY }),
          makeNode({ nodeId: 'n-1', owner: OTHER_PUBKEY }),
          makeNode({ nodeId: 'n-2', owner: player2 }),
        ],
      });

      await engine.execute();

      // Should only propose to one player per cycle
      expect(ctx.proposedTo.size).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // Exploration
  // -------------------------------------------------------------------------

  describe('exploration', () => {
    it('moves to next sector when all nodes are claimed', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideUpgrade').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideCraft').mockReturnValue(null);

      ctx.currentSectorState = makeSectorState({
        nodes: [makeNode({ nodeId: 'n-1', owner: MY_PUBKEY })],
        adjacentSectors: [{ x: 1, y: 0 }],
      });

      await engine.execute();

      expect(ctx.enterSector).toHaveBeenCalled();
    });

    it('stays when unclaimed nodes with challenges exist', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideUpgrade').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideCraft').mockReturnValue(null);

      ctx.currentSectorState = makeSectorState({
        nodes: [makeNode({ nodeId: 'n-1', challenge: makeChallenge(4) })],
        adjacentSectors: [{ x: 1, y: 0 }],
      });

      await engine.execute();

      expect(ctx.enterSector).not.toHaveBeenCalled();
    });

    it('uses fallback sector after 10s timeout with no sector state', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      ctx.currentSectorState = null;
      ctx.sectorEnteredAt = Date.now() - 11_000;

      await engine.execute();

      expect(ctx.enterSector).toHaveBeenCalled();
      expect(ctx.sectorEnteredAt).toBe(0);
    });

    it('does not use fallback before timeout', async () => {
      ctx.currentSectorState = null;
      ctx.sectorEnteredAt = Date.now() - 5_000; // Only 5s

      await engine.execute();

      expect(ctx.enterSector).not.toHaveBeenCalled();
    });

    it('handles missing adjacentSectors defensively', async () => {
      vi.spyOn(ctx.solver, 'solve').mockResolvedValue(null);
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideUpgrade').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideCraft').mockReturnValue(null);

      ctx.currentSectorState = {
        ...(makeSectorState({
          nodes: [makeNode({ nodeId: 'n-1', owner: MY_PUBKEY })],
        }) as any),
        adjacentSectors: undefined,
      };

      await expect(engine.execute()).resolves.toBeUndefined();
    });

    it('handles missing nodes defensively', async () => {
      vi.spyOn(ctx.builder, 'decideBuild').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideUpgrade').mockReturnValue(null);
      vi.spyOn(ctx.builder, 'decideCraft').mockReturnValue(null);

      ctx.currentSectorState = {
        ...(makeSectorState() as any),
        nodes: undefined,
      };

      await expect(engine.execute()).resolves.toBeUndefined();
    });
  });
});
