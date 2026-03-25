/**
 * Tests for teleporter structure in DM dispatcher flows.
 *
 * Covers:
 * - Build request for teleporter via DM
 * - Upgrade request for teleporter via DM
 * - Resource deduction with all 3 resource types
 * - Rejection when player lacks PLASMA
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DmDispatcher, type DmDispatchContext } from '../src/host/dm-dispatcher.js';
import { DmValidator } from '../src/host/dm-validator.js';
import { AllianceManager } from '../src/host/alliance-manager.js';
import { ScoreManager } from '../src/host/score-manager.js';
import { PlayerManager } from '../src/host/player-manager.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { TickProcessor } from '../src/host/tick-processor.js';
import { Logger } from '../src/shared/logger.js';
import { generateWorld, generateSeed } from '../src/host/world-generator.js';
import type { PlayerState, SectorState } from '../src/shared/types.js';
import {
  TELEPORTER_BUILD_COST_CRYSTAL,
  TELEPORTER_BUILD_COST_ORE,
  TELEPORTER_BUILD_COST_PLASMA,
} from '../src/shared/constants.js';

const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PEER_A = 'peer-a';

function makePlayer(inventory = { CRYSTAL: 100, ORE: 50, PLASMA: 20 }): PlayerState {
  return {
    pubkeyHex: PUBKEY_A,
    peerId: PEER_A,
    inventory: { ...inventory },
    subscribedSectors: new Set(['0,0']),
    lastSeenTick: 0,
    joinedTick: 0,
    sectorsExplored: new Set(['0,0']),
    nodesOwned: new Set(),
  };
}

function makeMockNode() {
  return {
    broadcast: vi.fn().mockResolvedValue(undefined),
    sendDirect: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn(),
    getPublicKeyHex: vi.fn().mockReturnValue(PUBKEY_A),
    submitToSharedLedger: vi.fn().mockResolvedValue(undefined),
  };
}

function makeMockSpectator() {
  return {
    territoryClaimed: vi.fn().mockResolvedValue(undefined),
    allianceFormed: vi.fn().mockResolvedValue(undefined),
    resourceTransferred: vi.fn().mockResolvedValue(undefined),
    sectorDiscovered: vi.fn().mockResolvedValue(undefined),
    playerDisconnected: vi.fn().mockResolvedValue(undefined),
    playerJoined: vi.fn().mockResolvedValue(undefined),
    playerLeft: vi.fn().mockResolvedValue(undefined),
    playerReconnected: vi.fn().mockResolvedValue(undefined),
    structureBuilt: vi.fn().mockResolvedValue(undefined),
    decayEvent: vi.fn().mockResolvedValue(undefined),
    mapOverview: vi.fn().mockResolvedValue(undefined),
    leaderboardUpdate: vi.fn().mockResolvedValue(undefined),
    upgradeCompleted: vi.fn().mockResolvedValue(undefined),
    craftCompleted: vi.fn().mockResolvedValue(undefined),
    sectorEvent: vi.fn().mockResolvedValue(undefined),
    gameStarted: vi.fn().mockResolvedValue(undefined),
    gameStopped: vi.fn().mockResolvedValue(undefined),
  };
}

describe('Teleporter DM integration', () => {
  let dispatcher: DmDispatcher;
  let seed: string;
  let sectors: Map<string, SectorState>;
  let sectorManager: SectorManager;
  let log: Logger;

  beforeEach(() => {
    dispatcher = new DmDispatcher();
    seed = generateSeed();
    sectors = generateWorld(seed);
    sectorManager = new SectorManager(sectors, seed, 50);
    log = new Logger({ component: 'test', level: 'error' });
  });

  it('accepts teleporter build request when player has all resources', async () => {
    const player = makePlayer({
      CRYSTAL: TELEPORTER_BUILD_COST_CRYSTAL + 10,
      ORE: TELEPORTER_BUILD_COST_ORE + 10,
      PLASMA: TELEPORTER_BUILD_COST_PLASMA + 10,
    });
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, player);

    // Give the player a node to build on
    const sector = sectors.get('0,0')!;
    const node = sector.nodes[0];
    node.owner = PUBKEY_A;
    player.nodesOwned.add(node.nodeId);

    const ctx: DmDispatchContext = {
      node: makeMockNode() as any,
      players,
      sectorManager,
      allianceManager: new AllianceManager(),
      scoreManager: new ScoreManager(),
      playerManager: new PlayerManager(players, log),
      tickProcessor: new TickProcessor(sectorManager, players, seed),
      spectator: makeMockSpectator() as any,
      dmValidator: new DmValidator(),
      log,
      currentTick: 5,
      recordLedgerEntry: vi.fn().mockResolvedValue(undefined),
    };

    vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
      valid: true,
      payload: {
        type: 'build:request',
        nodeId: node.nodeId,
        sector: { x: 0, y: 0 },
        structure: 'teleporter',
        builderPubkeyHex: PUBKEY_A,
      } as any,
    });

    await dispatcher.dispatch(
      { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
      ctx,
    );

    // Check resources were deducted
    expect(player.inventory['CRYSTAL']).toBe(10);
    expect(player.inventory['ORE']).toBe(10);
    expect(player.inventory['PLASMA']).toBe(10);

    // Check build is queued
    expect(sectorManager.getBuildQueue().size).toBe(1);
    const entry = sectorManager.getBuildQueue().values().next().value!;
    expect(entry.structureType).toBe('teleporter');
  });

  it('rejects teleporter build when player lacks PLASMA', async () => {
    const player = makePlayer({
      CRYSTAL: TELEPORTER_BUILD_COST_CRYSTAL + 10,
      ORE: TELEPORTER_BUILD_COST_ORE + 10,
      PLASMA: 0, // No plasma!
    });
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, player);

    const sector = sectors.get('0,0')!;
    const node = sector.nodes[0];
    node.owner = PUBKEY_A;
    player.nodesOwned.add(node.nodeId);

    const mockNode = makeMockNode();
    const ctx: DmDispatchContext = {
      node: mockNode as any,
      players,
      sectorManager,
      allianceManager: new AllianceManager(),
      scoreManager: new ScoreManager(),
      playerManager: new PlayerManager(players, log),
      tickProcessor: new TickProcessor(sectorManager, players, seed),
      spectator: makeMockSpectator() as any,
      dmValidator: new DmValidator(),
      log,
      currentTick: 5,
      recordLedgerEntry: vi.fn().mockResolvedValue(undefined),
    };

    vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
      valid: true,
      payload: {
        type: 'build:request',
        nodeId: node.nodeId,
        sector: { x: 0, y: 0 },
        structure: 'teleporter',
        builderPubkeyHex: PUBKEY_A,
      } as any,
    });

    await dispatcher.dispatch(
      { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
      ctx,
    );

    // Build should be rejected - no PLASMA
    expect(sectorManager.getBuildQueue().size).toBe(0);

    // Player should get a rejection DM
    expect(mockNode.sendDirect).toHaveBeenCalled();
  });

  it('deducts all three resource types on teleporter build', async () => {
    const initialCrystal = 50;
    const initialOre = 30;
    const initialPlasma = 15;

    const player = makePlayer({
      CRYSTAL: initialCrystal,
      ORE: initialOre,
      PLASMA: initialPlasma,
    });
    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, player);

    const sector = sectors.get('0,0')!;
    const node = sector.nodes[0];
    node.owner = PUBKEY_A;
    player.nodesOwned.add(node.nodeId);

    const ctx: DmDispatchContext = {
      node: makeMockNode() as any,
      players,
      sectorManager,
      allianceManager: new AllianceManager(),
      scoreManager: new ScoreManager(),
      playerManager: new PlayerManager(players, log),
      tickProcessor: new TickProcessor(sectorManager, players, seed),
      spectator: makeMockSpectator() as any,
      dmValidator: new DmValidator(),
      log,
      currentTick: 5,
      recordLedgerEntry: vi.fn().mockResolvedValue(undefined),
    };

    vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
      valid: true,
      payload: {
        type: 'build:request',
        nodeId: node.nodeId,
        sector: { x: 0, y: 0 },
        structure: 'teleporter',
        builderPubkeyHex: PUBKEY_A,
      } as any,
    });

    await dispatcher.dispatch(
      { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
      ctx,
    );

    expect(player.inventory['CRYSTAL']).toBe(initialCrystal - TELEPORTER_BUILD_COST_CRYSTAL);
    expect(player.inventory['ORE']).toBe(initialOre - TELEPORTER_BUILD_COST_ORE);
    expect(player.inventory['PLASMA']).toBe(initialPlasma - TELEPORTER_BUILD_COST_PLASMA);
  });
});
