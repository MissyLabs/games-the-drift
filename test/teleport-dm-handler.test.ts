/**
 * Tests for DmDispatcher teleport:request handling.
 *
 * Covers:
 * - Full dispatch flow with mock context
 * - Cooldown enforcement
 * - Pubkey mismatch rejection
 * - Alliance-aware teleportation
 * - Unregistered player rejection
 * - Sector subscription validation
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DmDispatcher } from '../src/host/dm-dispatcher.js';
import { DmValidator } from '../src/host/dm-validator.js';
import { AllianceManager } from '../src/host/alliance-manager.js';
import { ScoreManager } from '../src/host/score-manager.js';
import { PlayerManager } from '../src/host/player-manager.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { SpectatorPublisher } from '../src/host/spectator-publisher.js';
import { Logger } from '../src/shared/logger.js';
import type { PlayerState, SectorState, NodeState, Coords, LedgerEntry } from '../src/shared/types.js';
import type { DmDispatchContext } from '../src/host/dm-dispatcher.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ALICE = 'a'.repeat(64);
const BOB = 'b'.repeat(64);

function makeTeleporterNode(nodeId: string, owner: string): NodeState {
  return {
    nodeId, owner, resource: 'CRYSTAL', productionRate: 2,
    structures: [{ type: 'teleporter', level: 1, health: 100, buildProgress: 100 }],
    challenge: null,
  };
}

function makeSector(coords: Coords, nodes: NodeState[]): SectorState {
  return { coords, nodes, terrain: 'plains', adjacentSectors: [] };
}

function makePlayer(pubkey: string, subscribedSectors: string[]): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: pubkey.slice(0, 8),
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 30 },
    subscribedSectors: new Set(subscribedSectors),
    lastSeenTick: 5,
    joinedTick: 0,
    sectorsExplored: new Set(subscribedSectors),
    nodesOwned: new Set<string>(),
  };
}

function encodeTeleportRequest(overrides: Record<string, unknown> = {}): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({
    type: 'teleport:request',
    fromSector: { x: 0, y: 0 },
    fromNodeId: 'n-0.0.0',
    toSector: { x: 2, y: 2 },
    toNodeId: 'n-2.2.0',
    playerPubkeyHex: ALICE,
    timestamp: Date.now(),
    signature: 'fakesig',
    ...overrides,
  }));
}

function makeContext(opts: {
  players?: Map<string, PlayerState>;
  sectors?: Map<string, SectorState>;
} = {}): { ctx: DmDispatchContext; sentMessages: Array<{ peerId: string; data: unknown }> } {
  const players = opts.players ?? new Map<string, PlayerState>();
  const sectors = opts.sectors ?? new Map<string, SectorState>();
  const sentMessages: Array<{ peerId: string; data: unknown }> = [];

  const mockNode = {
    broadcast: vi.fn().mockResolvedValue(undefined),
    sendDirect: vi.fn().mockImplementation(async (peerId: string, data: Uint8Array) => {
      sentMessages.push({ peerId, data: JSON.parse(new TextDecoder().decode(data)) });
      return true;
    }),
    subscribe: vi.fn(),
  } as any;

  const mockSpectator = {
    teleportUsed: vi.fn().mockResolvedValue(undefined),
    sectorDiscovered: vi.fn().mockResolvedValue(undefined),
  } as any;

  // Create a real DmValidator that passes everything
  const dmValidator = {
    validate: vi.fn().mockResolvedValue({
      valid: true,
      payload: null, // will be overridden per test
    }),
  } as any;

  const playerManager = new PlayerManager(players);
  const sectorManager = new SectorManager(sectors);
  const allianceManager = new AllianceManager();
  const scoreManager = new ScoreManager();

  const ctx: DmDispatchContext = {
    node: mockNode,
    players,
    sectorManager,
    allianceManager,
    scoreManager,
    playerManager,
    tickProcessor: { getCraftQueue: () => new Map() } as any,
    spectator: mockSpectator,
    dmValidator,
    log: new Logger({ component: 'Test' }),
    currentTick: 10,
    recordLedgerEntry: vi.fn().mockResolvedValue(undefined),
  };

  return { ctx, sentMessages };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('DmDispatcher teleport:request handler', () => {
  let dispatcher: DmDispatcher;

  beforeEach(() => {
    dispatcher = new DmDispatcher();
  });

  it('accepts valid teleport and sends success response', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [makeTeleporterNode('n-0.0.0', ALICE)]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [makeTeleporterNode('n-2.2.0', ALICE)]));

    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['0,0']));

    const { ctx, sentMessages } = makeContext({ players, sectors });
    const payload = {
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      playerPubkeyHex: ALICE,
      timestamp: Date.now(),
      signature: 'fakesig',
    };
    (ctx.dmValidator.validate as any).mockResolvedValue({ valid: true, payload });

    await dispatcher.dispatch({
      senderPeerId: ALICE.slice(0, 8),
      senderPubkeyHex: ALICE,
      payload: encodeTeleportRequest(),
    } as any, ctx);

    // Should have sent teleport:success
    const successMsg = sentMessages.find(m => (m.data as any).type === 'teleport:success');
    expect(successMsg).toBeDefined();
    expect((successMsg!.data as any).fromSector).toEqual({ x: 0, y: 0 });
    expect((successMsg!.data as any).toSector).toEqual({ x: 2, y: 2 });

    // Should have published spectator event
    expect(ctx.spectator.teleportUsed).toHaveBeenCalledWith(ALICE, { x: 0, y: 0 }, { x: 2, y: 2 }, 10);
  });

  it('rejects teleport when player not in source sector', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [makeTeleporterNode('n-0.0.0', ALICE)]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [makeTeleporterNode('n-2.2.0', ALICE)]));

    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['1,1'])); // Not in sector 0,0

    const { ctx, sentMessages } = makeContext({ players, sectors });
    const payload = {
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      playerPubkeyHex: ALICE,
      timestamp: Date.now(),
      signature: 'fakesig',
    };
    (ctx.dmValidator.validate as any).mockResolvedValue({ valid: true, payload });

    await dispatcher.dispatch({
      senderPeerId: ALICE.slice(0, 8),
      senderPubkeyHex: ALICE,
      payload: encodeTeleportRequest(),
    } as any, ctx);

    const rejectMsg = sentMessages.find(m => (m.data as any).type === 'teleport:rejected');
    expect(rejectMsg).toBeDefined();
    expect((rejectMsg!.data as any).reason).toBe('Not in source sector');
  });

  it('rejects teleport on cooldown', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [makeTeleporterNode('n-0.0.0', ALICE)]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [makeTeleporterNode('n-2.2.0', ALICE)]));

    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['0,0']));

    const { ctx, sentMessages } = makeContext({ players, sectors });
    const payload = {
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      playerPubkeyHex: ALICE,
      timestamp: Date.now(),
      signature: 'fakesig',
    };
    (ctx.dmValidator.validate as any).mockResolvedValue({ valid: true, payload });

    // Set cooldown
    dispatcher.getTeleportCooldowns().set(ALICE, Date.now());

    await dispatcher.dispatch({
      senderPeerId: ALICE.slice(0, 8),
      senderPubkeyHex: ALICE,
      payload: encodeTeleportRequest(),
    } as any, ctx);

    const rejectMsg = sentMessages.find(m => (m.data as any).type === 'teleport:rejected');
    expect(rejectMsg).toBeDefined();
    expect((rejectMsg!.data as any).reason).toBe('Teleport on cooldown');
  });

  it('rejects teleport with pubkey mismatch', async () => {
    const sectors = new Map<string, SectorState>();
    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['0,0']));

    const { ctx, sentMessages } = makeContext({ players, sectors });
    const payload = {
      type: 'teleport:request',
      playerPubkeyHex: BOB, // Mismatch: claims to be BOB but envelope is ALICE
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      timestamp: Date.now(),
      signature: 'fakesig',
    };
    (ctx.dmValidator.validate as any).mockResolvedValue({ valid: true, payload });

    await dispatcher.dispatch({
      senderPeerId: ALICE.slice(0, 8),
      senderPubkeyHex: ALICE,
      payload: new TextEncoder().encode(JSON.stringify(payload)),
    } as any, ctx);

    // Should be silently dropped (pubkey mismatch)
    expect(sentMessages).toHaveLength(0);
  });

  it('rejects teleport when source node has no teleporter', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [{
      nodeId: 'n-0.0.0', owner: ALICE, resource: 'CRYSTAL', productionRate: 2,
      structures: [{ type: 'extractor', level: 1, health: 100, buildProgress: 100 }],
      challenge: null,
    }]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [makeTeleporterNode('n-2.2.0', ALICE)]));

    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['0,0']));

    const { ctx, sentMessages } = makeContext({ players, sectors });
    const payload = {
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      playerPubkeyHex: ALICE,
      timestamp: Date.now(),
      signature: 'fakesig',
    };
    (ctx.dmValidator.validate as any).mockResolvedValue({ valid: true, payload });

    await dispatcher.dispatch({
      senderPeerId: ALICE.slice(0, 8),
      senderPubkeyHex: ALICE,
      payload: encodeTeleportRequest(),
    } as any, ctx);

    const rejectMsg = sentMessages.find(m => (m.data as any).type === 'teleport:rejected');
    expect(rejectMsg).toBeDefined();
    expect((rejectMsg!.data as any).reason).toContain('no completed teleporter');
  });

  it('allows teleport via ally-owned teleporter', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [makeTeleporterNode('n-0.0.0', ALICE)]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [makeTeleporterNode('n-2.2.0', BOB)]));

    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['0,0']));
    players.set(BOB, makePlayer(BOB, ['2,2']));

    const { ctx, sentMessages } = makeContext({ players, sectors });

    // Form alliance between Alice and Bob
    ctx.allianceManager.formAlliance(ALICE, BOB, 'TestAlliance', {
      resourceSharing: true, coBuildEnabled: true, mutualDefense: true, duration: 0,
    }, 5);

    const payload = {
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      playerPubkeyHex: ALICE,
      timestamp: Date.now(),
      signature: 'fakesig',
    };
    (ctx.dmValidator.validate as any).mockResolvedValue({ valid: true, payload });

    await dispatcher.dispatch({
      senderPeerId: ALICE.slice(0, 8),
      senderPubkeyHex: ALICE,
      payload: encodeTeleportRequest(),
    } as any, ctx);

    const successMsg = sentMessages.find(m => (m.data as any).type === 'teleport:success');
    expect(successMsg).toBeDefined();
  });

  it('rejects teleport for unregistered player', async () => {
    const sectors = new Map<string, SectorState>();
    const players = new Map<string, PlayerState>(); // ALICE not registered

    const { ctx, sentMessages } = makeContext({ players, sectors });
    const payload = {
      type: 'teleport:request',
      playerPubkeyHex: ALICE,
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      timestamp: Date.now(),
      signature: 'fakesig',
    };
    (ctx.dmValidator.validate as any).mockResolvedValue({ valid: true, payload });

    await dispatcher.dispatch({
      senderPeerId: 'somepeer',
      senderPubkeyHex: ALICE,
      payload: new TextEncoder().encode(JSON.stringify(payload)),
    } as any, ctx);

    // Silently dropped — unregistered player
    expect(sentMessages).toHaveLength(0);
  });

  it('sets teleport cooldown after successful teleport', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [makeTeleporterNode('n-0.0.0', ALICE)]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [makeTeleporterNode('n-2.2.0', ALICE)]));

    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['0,0']));

    const { ctx } = makeContext({ players, sectors });
    const payload = {
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      playerPubkeyHex: ALICE,
      timestamp: Date.now(),
      signature: 'fakesig',
    };
    (ctx.dmValidator.validate as any).mockResolvedValue({ valid: true, payload });

    expect(dispatcher.getTeleportCooldowns().has(ALICE)).toBe(false);

    await dispatcher.dispatch({
      senderPeerId: ALICE.slice(0, 8),
      senderPubkeyHex: ALICE,
      payload: encodeTeleportRequest(),
    } as any, ctx);

    expect(dispatcher.getTeleportCooldowns().has(ALICE)).toBe(true);
  });

  it('subscribes host to destination sector tag on teleport', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [makeTeleporterNode('n-0.0.0', ALICE)]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [makeTeleporterNode('n-2.2.0', ALICE)]));

    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['0,0']));

    const { ctx } = makeContext({ players, sectors });
    const payload = {
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 },
      toNodeId: 'n-2.2.0',
      playerPubkeyHex: ALICE,
      timestamp: Date.now(),
      signature: 'fakesig',
    };
    (ctx.dmValidator.validate as any).mockResolvedValue({ valid: true, payload });

    await dispatcher.dispatch({
      senderPeerId: ALICE.slice(0, 8),
      senderPubkeyHex: ALICE,
      payload: encodeTeleportRequest(),
    } as any, ctx);

    expect(ctx.node.subscribe).toHaveBeenCalledWith('game:drift/sector:2,2');
  });
});
