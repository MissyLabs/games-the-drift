/**
 * Tests for PlayerMessageHandler — the extracted message dispatch module
 * for DriftPlayer. Tests tag message handling (world:init, sector:state,
 * node:claimed, build:complete), DM dispatch (resource:produced, build:rejected,
 * challenge:already-claimed, craft:complete, craft:rejected, alliance:propose),
 * and edge cases (idempotent init, unknown types, decode errors).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PlayerMessageHandler, type PlayerMessageContext } from '../src/player/player-message-handler.js';
import { encodePayload } from '../src/shared/messages.js';
import { Explorer } from '../src/player/explorer.js';
import { Logger } from '../src/shared/logger.js';
import type { DirectEnvelope } from 'leyline';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeContext(overrides: Partial<PlayerMessageContext> = {}): PlayerMessageContext {
  return {
    log: new Logger({ component: 'test', level: 'error' }),
    explorer: new Explorer(),
    getPublicKeyHex: () => 'aa'.repeat(32),
    hostPeerId: null,
    hostPubkeyHex: null,
    worldSeed: null,
    gameConfig: null,
    inventory: { CRYSTAL: 0 },
    ownedNodes: new Map(),
    currentSectorState: null,
    sectorEnteredAt: 0,
    allies: new Set(),
    enterSector: vi.fn().mockResolvedValue(undefined),
    allowAgent: vi.fn().mockResolvedValue(undefined),
    sendDirect: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

function makeDmEnvelope(payload: Record<string, unknown>): DirectEnvelope {
  return {
    senderPeerId: 'peer-sender',
    senderPubkeyHex: 'bb'.repeat(32),
    payload: encodePayload(payload),
  } as DirectEnvelope;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('PlayerMessageHandler', () => {
  let ctx: PlayerMessageContext;
  let handler: PlayerMessageHandler;

  beforeEach(() => {
    ctx = makeContext();
    handler = new PlayerMessageHandler(ctx);
  });

  // -------------------------------------------------------------------------
  // Game tag messages
  // -------------------------------------------------------------------------

  describe('handleGameTagMessage', () => {
    it('processes world:init and sets world seed', () => {
      handler.handleGameTagMessage({
        type: 'world:init',
        seed: 'abcdef1234567890'.repeat(4),
        config: { gridSize: 3, tickInterval: 60000 },
        hostPeerId: 'host-peer-id',
        hostPubkeyHex: 'cc'.repeat(32),
      } as any);

      expect(ctx.worldSeed).toBe('abcdef1234567890'.repeat(4));
      expect(ctx.hostPeerId).toBe('host-peer-id');
      expect(ctx.hostPubkeyHex).toBe('cc'.repeat(32));
      expect(ctx.enterSector).toHaveBeenCalledWith({ x: 0, y: 0 });
      expect(ctx.allowAgent).toHaveBeenCalledWith('cc'.repeat(32));
    });

    it('ignores world:init when already initialised (idempotent)', () => {
      ctx.worldSeed = 'already-set';
      handler.handleGameTagMessage({
        type: 'world:init',
        seed: 'new-seed',
        config: {},
        hostPeerId: 'new-host',
        hostPubkeyHex: 'dd'.repeat(32),
      } as any);

      expect(ctx.worldSeed).toBe('already-set');
      expect(ctx.enterSector).not.toHaveBeenCalled();
    });

    it('preserves existing hostPeerId from service discovery', () => {
      ctx.hostPeerId = 'discovery-host';
      ctx.hostPubkeyHex = 'ee'.repeat(32);
      handler.handleGameTagMessage({
        type: 'world:init',
        seed: 'seed123',
        config: {},
        hostPeerId: 'init-host',
        hostPubkeyHex: 'ff'.repeat(32),
      } as any);

      expect(ctx.hostPeerId).toBe('discovery-host');
      expect(ctx.hostPubkeyHex).toBe('ee'.repeat(32));
    });

    it('processes alliance:formed for local player', () => {
      const myPubkey = 'aa'.repeat(32);
      const allyPubkey = 'bb'.repeat(32);
      handler.handleGameTagMessage({
        type: 'alliance:formed',
        members: [myPubkey, allyPubkey],
      });

      expect(ctx.allies.has(allyPubkey)).toBe(true);
      expect(ctx.allies.has(myPubkey)).toBe(false);
    });

    it('ignores alliance:formed for other players', () => {
      handler.handleGameTagMessage({
        type: 'alliance:formed',
        members: ['cc'.repeat(32), 'dd'.repeat(32)],
      });

      expect(ctx.allies.size).toBe(0);
    });

    it('ignores unknown game tag types', () => {
      // Should not throw
      handler.handleGameTagMessage({ type: 'unknown:type' });
    });
  });

  // -------------------------------------------------------------------------
  // Sector tag messages
  // -------------------------------------------------------------------------

  describe('handleSectorTagMessage', () => {
    it('processes sector:state and updates currentSectorState', () => {
      ctx.sectorEnteredAt = Date.now();
      const sectorState = {
        type: 'sector:state',
        sector: { x: 1, y: 2 },
        tick: 5,
        nodes: [],
        terrain: 'mountains',
        adjacentSectors: [],
      };

      handler.handleSectorTagMessage(sectorState as any);

      expect(ctx.currentSectorState).toEqual(sectorState);
      expect(ctx.sectorEnteredAt).toBe(0);
    });

    it('records terrain in explorer', () => {
      const recordTerrainSpy = vi.spyOn(ctx.explorer, 'recordTerrain');
      handler.handleSectorTagMessage({
        type: 'sector:state',
        sector: { x: 1, y: 0 },
        tick: 1,
        nodes: [],
        terrain: 'volcanic',
        adjacentSectors: [],
      } as any);

      expect(recordTerrainSpy).toHaveBeenCalledWith({ x: 1, y: 0 }, 'volcanic');
    });

    it('handles node:claimed for own nodes', () => {
      const logSpy = vi.spyOn(ctx.log, 'info');
      handler.handleSectorTagMessage({
        type: 'node:claimed',
        nodeId: 'n-1',
        owner: 'aa'.repeat(32),
        sector: { x: 0, y: 0 },
      } as any);

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('claimed node n-1'));
    });

    it('ignores node:claimed for other players', () => {
      const logSpy = vi.spyOn(ctx.log, 'info');
      handler.handleSectorTagMessage({
        type: 'node:claimed',
        nodeId: 'n-1',
        owner: 'bb'.repeat(32),
        sector: { x: 0, y: 0 },
      } as any);

      expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining('claimed node'));
    });

    it('handles build:complete for own builds', () => {
      const logSpy = vi.spyOn(ctx.log, 'info');
      handler.handleSectorTagMessage({
        type: 'build:complete',
        nodeId: 'n-1',
        structure: 'extractor',
        builtBy: 'aa'.repeat(32),
        tick: 10,
      } as any);

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Build complete'));
    });

    it('ignores build:complete for other players', () => {
      const logSpy = vi.spyOn(ctx.log, 'info');
      handler.handleSectorTagMessage({
        type: 'build:complete',
        nodeId: 'n-1',
        structure: 'extractor',
        builtBy: 'bb'.repeat(32),
        tick: 10,
      } as any);

      expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining('Build complete'));
    });

    it('ignores unknown sector tag types', () => {
      handler.handleSectorTagMessage({ type: 'some:unknown' });
    });
  });

  // -------------------------------------------------------------------------
  // DM dispatch
  // -------------------------------------------------------------------------

  describe('handleDirectMessage', () => {
    it('accumulates resources from resource:produced', () => {
      ctx.inventory = { CRYSTAL: 10 };
      handler.handleDirectMessage(makeDmEnvelope({
        type: 'resource:produced',
        resources: { CRYSTAL: 5, ORE: 3 },
      }));

      expect(ctx.inventory.CRYSTAL).toBe(15);
      expect(ctx.inventory.ORE).toBe(3);
    });

    it('accumulates multiple resource types', () => {
      ctx.inventory = { CRYSTAL: 0, ORE: 0, PLASMA: 0 };
      handler.handleDirectMessage(makeDmEnvelope({
        type: 'resource:produced',
        resources: { CRYSTAL: 1, ORE: 2, PLASMA: 3 },
      }));

      expect(ctx.inventory).toEqual({ CRYSTAL: 1, ORE: 2, PLASMA: 3 });
    });

    it('logs build:rejected with reason', () => {
      const logSpy = vi.spyOn(ctx.log, 'info');
      handler.handleDirectMessage(makeDmEnvelope({
        type: 'build:rejected',
        nodeId: 'n-5',
        reason: 'insufficient resources',
      }));

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Build rejected'));
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('insufficient resources'));
    });

    it('logs challenge:already-claimed', () => {
      const logSpy = vi.spyOn(ctx.log, 'info');
      handler.handleDirectMessage(makeDmEnvelope({
        type: 'challenge:already-claimed',
        nodeId: 'n-3',
        owner: 'cc'.repeat(32),
      }));

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('already claimed'));
    });

    it('logs craft:complete for own crafts', () => {
      const logSpy = vi.spyOn(ctx.log, 'info');
      handler.handleDirectMessage(makeDmEnvelope({
        type: 'craft:complete',
        craftedBy: 'aa'.repeat(32),
        recipeId: 'smelt-ore',
        outputs: { CRYSTAL: 10 },
      }));

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Craft complete'));
    });

    it('ignores craft:complete from other players', () => {
      const logSpy = vi.spyOn(ctx.log, 'info');
      handler.handleDirectMessage(makeDmEnvelope({
        type: 'craft:complete',
        craftedBy: 'bb'.repeat(32),
        recipeId: 'smelt-ore',
        outputs: { CRYSTAL: 10 },
      }));

      expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining('Craft complete'));
    });

    it('logs craft:rejected', () => {
      const logSpy = vi.spyOn(ctx.log, 'info');
      handler.handleDirectMessage(makeDmEnvelope({
        type: 'craft:rejected',
        recipeId: 'refine-crystal',
        reason: 'no refinery',
      }));

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Craft rejected'));
    });

    it('auto-accepts alliance proposals via DM', async () => {
      ctx.hostPeerId = 'host-peer';
      const senderPubkey = 'bb'.repeat(32);

      handler.handleDirectMessage({
        senderPeerId: 'peer-sender',
        senderPubkeyHex: senderPubkey,
        payload: encodePayload({
          type: 'alliance:propose',
          allianceName: 'TestAlliance',
          terms: { resourceSharing: true, coBuildEnabled: true, mutualDefense: true, duration: 50 },
          proposerPubkeyHex: senderPubkey,
          timestamp: Date.now(),
          signature: '',
        }),
      } as DirectEnvelope);

      // Allow async handler to complete
      await new Promise(r => setTimeout(r, 10));

      expect(ctx.allies.has(senderPubkey)).toBe(true);
      expect(ctx.sendDirect).toHaveBeenCalled();
    });

    it('ignores duplicate alliance proposals', async () => {
      const senderPubkey = 'bb'.repeat(32);
      ctx.allies.add(senderPubkey); // Already allied

      handler.handleDirectMessage({
        senderPeerId: 'peer-sender',
        senderPubkeyHex: senderPubkey,
        payload: encodePayload({
          type: 'alliance:propose',
          allianceName: 'TestAlliance',
          terms: { resourceSharing: true },
          proposerPubkeyHex: senderPubkey,
          timestamp: Date.now(),
          signature: '',
        }),
      } as DirectEnvelope);

      await new Promise(r => setTimeout(r, 10));
      expect(ctx.sendDirect).not.toHaveBeenCalled();
    });

    it('handles decode errors gracefully', () => {
      const logSpy = vi.spyOn(ctx.log, 'error');
      handler.handleDirectMessage({
        senderPeerId: 'peer',
        senderPubkeyHex: 'aa'.repeat(32),
        payload: new Uint8Array([0xff, 0xfe]),
      } as DirectEnvelope);

      expect(logSpy).toHaveBeenCalledWith(
        'Error handling direct message',
        expect.any(Object),
      );
    });

    it('silently ignores unknown DM types', () => {
      const logSpy = vi.spyOn(ctx.log, 'error');
      handler.handleDirectMessage(makeDmEnvelope({
        type: 'unknown:dm:type',
      }));

      expect(logSpy).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Alliance acceptance without host
  // -------------------------------------------------------------------------

  describe('alliance acceptance edge cases', () => {
    it('adds ally but does not send DM when no host connected', async () => {
      const senderPubkey = 'bb'.repeat(32);
      ctx.hostPeerId = null; // No host

      handler.handleDirectMessage({
        senderPeerId: 'peer',
        senderPubkeyHex: senderPubkey,
        payload: encodePayload({
          type: 'alliance:propose',
          allianceName: 'NoHost',
          terms: { resourceSharing: true },
          proposerPubkeyHex: senderPubkey,
          timestamp: Date.now(),
          signature: '',
        }),
      } as DirectEnvelope);

      await new Promise(r => setTimeout(r, 10));
      expect(ctx.allies.has(senderPubkey)).toBe(true);
      expect(ctx.sendDirect).not.toHaveBeenCalled();
    });
  });
});
