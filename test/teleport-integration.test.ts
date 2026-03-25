/**
 * Integration tests for teleporter fast-travel end-to-end flow.
 *
 * Covers multi-step scenarios:
 * - Player claims nodes in two sectors, builds teleporters, teleports
 * - Alliance formation enables cross-player teleporter usage
 * - Teleport chain: A→B→C across 3 sectors
 * - Spectator publisher receives all teleport events
 */

import { describe, it, expect, vi } from 'vitest';
import { DmDispatcher, type DmDispatchContext } from '../src/host/dm-dispatcher.js';
import { AllianceManager } from '../src/host/alliance-manager.js';
import { ScoreManager } from '../src/host/score-manager.js';
import { PlayerManager } from '../src/host/player-manager.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { Logger } from '../src/shared/logger.js';
import type { PlayerState, SectorState, NodeState, Coords } from '../src/shared/types.js';

const ALICE = 'a'.repeat(64);
const BOB = 'b'.repeat(64);

function makeTeleporterNode(nodeId: string, owner: string): NodeState {
  return {
    nodeId, owner, resource: 'CRYSTAL', productionRate: 2,
    structures: [{ type: 'teleporter', level: 1, health: 100, buildProgress: 100 }],
    challenge: null,
  };
}

function makeClaimedNode(nodeId: string, owner: string): NodeState {
  return {
    nodeId, owner, resource: 'CRYSTAL', productionRate: 2,
    structures: [], challenge: null,
  };
}

function makeSector(coords: Coords, nodes: NodeState[]): SectorState {
  return { coords, nodes, terrain: 'plains', adjacentSectors: [] };
}

function makePlayer(pubkey: string, subscribedSectors: string[]): PlayerState {
  return {
    pubkeyHex: pubkey, peerId: pubkey.slice(0, 8),
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 30 },
    subscribedSectors: new Set(subscribedSectors),
    lastSeenTick: 5, joinedTick: 0,
    sectorsExplored: new Set(subscribedSectors),
    nodesOwned: new Set<string>(),
  };
}

function buildContext(opts: {
  players?: Map<string, PlayerState>;
  sectors?: Map<string, SectorState>;
}) {
  const players = opts.players ?? new Map();
  const sectors = opts.sectors ?? new Map();
  const sentMessages: Array<{ peerId: string; data: any }> = [];

  const mockNode = {
    broadcast: vi.fn().mockResolvedValue(undefined),
    sendDirect: vi.fn().mockImplementation(async (peerId: string, data: Uint8Array) => {
      sentMessages.push({ peerId, data: JSON.parse(new TextDecoder().decode(data)) });
      return true;
    }),
    subscribe: vi.fn(),
  } as any;

  const spectatorEvents: any[] = [];
  const mockSpectator = {
    teleportUsed: vi.fn().mockImplementation(async (...args: any[]) => {
      spectatorEvents.push({ type: 'teleport:used', args });
    }),
    sectorDiscovered: vi.fn().mockResolvedValue(undefined),
  } as any;

  const dmValidator = {
    validate: vi.fn(),
  } as any;

  const playerManager = new PlayerManager(players);
  const sectorManager = new SectorManager(sectors);
  const allianceManager = new AllianceManager();
  const scoreManager = new ScoreManager();

  const ctx: DmDispatchContext = {
    node: mockNode, players, sectorManager, allianceManager, scoreManager,
    playerManager,
    tickProcessor: { getCraftQueue: () => new Map() } as any,
    spectator: mockSpectator, dmValidator,
    log: new Logger({ component: 'IntTest' }),
    currentTick: 10,
    recordLedgerEntry: vi.fn().mockResolvedValue(undefined),
  };

  return { ctx, sentMessages, spectatorEvents };
}

function mockPayload(ctx: DmDispatchContext, payload: Record<string, unknown>) {
  (ctx.dmValidator.validate as any).mockResolvedValue({ valid: true, payload });
}

function makeEnvelope(pubkey: string) {
  return {
    senderPeerId: pubkey.slice(0, 8),
    senderPubkeyHex: pubkey,
    payload: new Uint8Array(),
  } as any;
}

// ---------------------------------------------------------------------------
// Integration: Full teleport flow
// ---------------------------------------------------------------------------

describe('teleport integration flow', () => {
  it('complete flow: player teleports between owned sectors', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeTeleporterNode('n-0.0.0', ALICE),
      makeClaimedNode('n-0.0.1', ALICE),
    ]));
    sectors.set('3,3', makeSector({ x: 3, y: 3 }, [
      makeTeleporterNode('n-3.3.0', ALICE),
      makeClaimedNode('n-3.3.1', BOB),
    ]));

    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['0,0']));
    players.set(BOB, makePlayer(BOB, ['3,3']));

    const { ctx, sentMessages, spectatorEvents } = buildContext({ players, sectors });
    const dispatcher = new DmDispatcher();

    const teleportPayload = {
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 3, y: 3 },
      toNodeId: 'n-3.3.0',
      playerPubkeyHex: ALICE,
      timestamp: Date.now(),
      signature: 'sig',
    };
    mockPayload(ctx, teleportPayload);

    await dispatcher.dispatch(makeEnvelope(ALICE), ctx);

    // Should succeed
    const success = sentMessages.find(m => m.data.type === 'teleport:success');
    expect(success).toBeDefined();
    expect(success!.data.toSector).toEqual({ x: 3, y: 3 });

    // Should have published spectator event
    expect(spectatorEvents).toHaveLength(1);
    expect(spectatorEvents[0].type).toBe('teleport:used');

    // Player should now be subscribed to destination sector
    expect(players.get(ALICE)!.subscribedSectors.has('3,3')).toBe(true);

    // Host should have subscribed to destination sector tag
    expect(ctx.node.subscribe).toHaveBeenCalledWith('game:drift/sector:3,3');
  });

  it('alliance teleport: Alice uses Bob\'s teleporter after forming alliance', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [
      makeTeleporterNode('n-0.0.0', ALICE),
    ]));
    sectors.set('5,5', makeSector({ x: 5, y: 5 }, [
      makeTeleporterNode('n-5.5.0', BOB), // Owned by BOB
    ]));

    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['0,0']));
    players.set(BOB, makePlayer(BOB, ['5,5']));

    const { ctx, sentMessages } = buildContext({ players, sectors });
    const dispatcher = new DmDispatcher();

    // Form alliance first
    ctx.allianceManager.formAlliance(ALICE, BOB, 'TestAlliance', {
      resourceSharing: true, coBuildEnabled: true, mutualDefense: true, duration: 0,
    }, 5);

    const teleportPayload = {
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 },
      fromNodeId: 'n-0.0.0',
      toSector: { x: 5, y: 5 },
      toNodeId: 'n-5.5.0',
      playerPubkeyHex: ALICE,
      timestamp: Date.now(),
      signature: 'sig',
    };
    mockPayload(ctx, teleportPayload);

    await dispatcher.dispatch(makeEnvelope(ALICE), ctx);

    const success = sentMessages.find(m => m.data.type === 'teleport:success');
    expect(success).toBeDefined();
  });

  it('teleport chain: A→B, then B→C across three sectors', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [makeTeleporterNode('n-0.0.0', ALICE)]));
    sectors.set('3,0', makeSector({ x: 3, y: 0 }, [makeTeleporterNode('n-3.0.0', ALICE)]));
    sectors.set('6,0', makeSector({ x: 6, y: 0 }, [makeTeleporterNode('n-6.0.0', ALICE)]));

    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['0,0']));

    const { ctx, sentMessages, spectatorEvents } = buildContext({ players, sectors });
    const dispatcher = new DmDispatcher();

    // First teleport: 0,0 → 3,0
    const tp1 = {
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 }, fromNodeId: 'n-0.0.0',
      toSector: { x: 3, y: 0 }, toNodeId: 'n-3.0.0',
      playerPubkeyHex: ALICE, timestamp: Date.now(), signature: 'sig',
    };
    mockPayload(ctx, tp1);
    await dispatcher.dispatch(makeEnvelope(ALICE), ctx);

    const success1 = sentMessages.find(m => m.data.type === 'teleport:success');
    expect(success1).toBeDefined();
    expect(success1!.data.toSector).toEqual({ x: 3, y: 0 });

    // Player is now in sector 3,0
    expect(players.get(ALICE)!.subscribedSectors.has('3,0')).toBe(true);

    // Clear cooldowns for second teleport
    dispatcher.getTeleportCooldowns().delete(ALICE);
    ctx.playerManager.getLastSectorEnterTimeMap().delete(ALICE);
    sentMessages.length = 0;

    // Second teleport: 3,0 → 6,0
    const tp2 = {
      type: 'teleport:request',
      fromSector: { x: 3, y: 0 }, fromNodeId: 'n-3.0.0',
      toSector: { x: 6, y: 0 }, toNodeId: 'n-6.0.0',
      playerPubkeyHex: ALICE, timestamp: Date.now(), signature: 'sig',
    };
    mockPayload(ctx, tp2);
    await dispatcher.dispatch(makeEnvelope(ALICE), ctx);

    const success2 = sentMessages.find(m => m.data.type === 'teleport:success');
    expect(success2).toBeDefined();
    expect(success2!.data.toSector).toEqual({ x: 6, y: 0 });

    // Two spectator events total
    expect(spectatorEvents).toHaveLength(2);
  });

  it('rejects teleport when destination has no teleporter', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [makeTeleporterNode('n-0.0.0', ALICE)]));
    sectors.set('2,2', makeSector({ x: 2, y: 2 }, [makeClaimedNode('n-2.2.0', ALICE)])); // No teleporter

    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['0,0']));

    const { ctx, sentMessages } = buildContext({ players, sectors });
    const dispatcher = new DmDispatcher();

    const payload = {
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 }, fromNodeId: 'n-0.0.0',
      toSector: { x: 2, y: 2 }, toNodeId: 'n-2.2.0',
      playerPubkeyHex: ALICE, timestamp: Date.now(), signature: 'sig',
    };
    mockPayload(ctx, payload);
    await dispatcher.dispatch(makeEnvelope(ALICE), ctx);

    const reject = sentMessages.find(m => m.data.type === 'teleport:rejected');
    expect(reject).toBeDefined();
    expect(reject!.data.reason).toContain('no completed teleporter');
  });

  it('second teleport within cooldown is rejected', async () => {
    const sectors = new Map<string, SectorState>();
    sectors.set('0,0', makeSector({ x: 0, y: 0 }, [makeTeleporterNode('n-0.0.0', ALICE)]));
    sectors.set('3,0', makeSector({ x: 3, y: 0 }, [makeTeleporterNode('n-3.0.0', ALICE)]));

    const players = new Map<string, PlayerState>();
    players.set(ALICE, makePlayer(ALICE, ['0,0']));

    const { ctx, sentMessages } = buildContext({ players, sectors });
    const dispatcher = new DmDispatcher();

    // First teleport succeeds
    const tp1 = {
      type: 'teleport:request',
      fromSector: { x: 0, y: 0 }, fromNodeId: 'n-0.0.0',
      toSector: { x: 3, y: 0 }, toNodeId: 'n-3.0.0',
      playerPubkeyHex: ALICE, timestamp: Date.now(), signature: 'sig',
    };
    mockPayload(ctx, tp1);
    await dispatcher.dispatch(makeEnvelope(ALICE), ctx);
    expect(sentMessages.some(m => m.data.type === 'teleport:success')).toBe(true);

    // Second teleport (same direction, back) rejected by cooldown
    sentMessages.length = 0;
    const tp2 = {
      type: 'teleport:request',
      fromSector: { x: 3, y: 0 }, fromNodeId: 'n-3.0.0',
      toSector: { x: 0, y: 0 }, toNodeId: 'n-0.0.0',
      playerPubkeyHex: ALICE, timestamp: Date.now(), signature: 'sig',
    };
    mockPayload(ctx, tp2);
    await dispatcher.dispatch(makeEnvelope(ALICE), ctx);

    const reject = sentMessages.find(m => m.data.type === 'teleport:rejected');
    expect(reject).toBeDefined();
    expect(reject!.data.reason).toBe('Teleport on cooldown');
  });
});
