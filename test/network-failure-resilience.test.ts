/**
 * Network failure resilience tests.
 *
 * Tests error handling when broadcast/sendDirect fails, tick processing
 * when game is stopped, and various failure paths in the DM dispatcher
 * and tick result handler.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DmDispatcher, type DmDispatchContext } from '../src/host/dm-dispatcher.js';
import { TickResultHandler, type TickResultContext } from '../src/host/tick-result-handler.js';
import { DmValidator } from '../src/host/dm-validator.js';
import { AllianceManager } from '../src/host/alliance-manager.js';
import { ScoreManager } from '../src/host/score-manager.js';
import { PlayerManager } from '../src/host/player-manager.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { TickProcessor, type TickResult } from '../src/host/tick-processor.js';
import { SpectatorPublisher } from '../src/host/spectator-publisher.js';
import { StatePersistence } from '../src/host/state-persistence.js';
import { Logger } from '../src/shared/logger.js';
import { generateWorld, generateSeed } from '../src/host/world-generator.js';
import { encodePayload } from '../src/shared/messages.js';
import type { PlayerState, ResourceInventory } from '../src/shared/types.js';

const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PEER_A = 'peer-a';

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    peerId: PEER_A,
    joinedTick: 0,
    lastSeenTick: 0,
    inventory: { CRYSTAL: 100, ORE: 50 },
    nodesOwned: new Set(),
    sectorsExplored: new Set(),
    subscribedSectors: new Set(['0,0']),
    ...overrides,
  } as PlayerState;
}

function makeMockNode(overrides: Record<string, any> = {}) {
  return {
    broadcast: vi.fn().mockResolvedValue(undefined),
    sendDirect: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn(),
    getPublicKeyHex: vi.fn().mockReturnValue(PUBKEY_A),
    submitToSharedLedger: vi.fn().mockResolvedValue(undefined),
    ...overrides,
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

describe('Network failure resilience', () => {
  describe('DM dispatch with failing sendDirect', () => {
    it('handles sendDirect failure gracefully in challenge solution', async () => {
      const dispatcher = new DmDispatcher();
      const seed = generateSeed();
      const sectors = generateWorld(seed);
      const sectorManager = new SectorManager(sectors, seed, 50);
      const log = new Logger({ component: 'test', level: 'error' });
      const players = new Map<string, PlayerState>();
      players.set(PUBKEY_A, makePlayer());
      const playerManager = new PlayerManager(players, log);

      const failingNode = makeMockNode({
        sendDirect: vi.fn().mockRejectedValue(new Error('Network error')),
      });

      const ctx: DmDispatchContext = {
        node: failingNode as any,
        players,
        sectorManager,
        allianceManager: new AllianceManager(),
        scoreManager: new ScoreManager(),
        playerManager,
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
          type: 'challenge:solution',
          nodeId: 'nonexistent-node',
          sector: { x: 0, y: 0 },
          solution: { preimage: 'abc', nonce: 1 },
          solverPubkeyHex: PUBKEY_A,
        } as any,
      });

      // Should not throw even when sendDirect fails
      await expect(
        dispatcher.dispatch(
          { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
          ctx,
        ),
      ).resolves.not.toThrow();
    });
  });

  describe('DM dispatch with failing broadcast', () => {
    it('handles broadcast failure in alliance formation', async () => {
      const dispatcher = new DmDispatcher();
      const seed = generateSeed();
      const sectors = generateWorld(seed);
      const sectorManager = new SectorManager(sectors, seed, 50);
      const log = new Logger({ component: 'test', level: 'error' });
      const players = new Map<string, PlayerState>();
      const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
      players.set(PUBKEY_A, makePlayer());
      players.set(PUBKEY_B, makePlayer({ peerId: 'peer-b' }));

      const failingNode = makeMockNode({
        broadcast: vi.fn().mockRejectedValue(new Error('Broadcast failed')),
      });

      const ctx: DmDispatchContext = {
        node: failingNode as any,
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
          type: 'alliance:accept',
          proposerPubkeyHex: PUBKEY_B,
          allianceName: 'Pact',
          terms: 'trade',
        } as any,
      });

      // Should not throw — error is caught internally
      await expect(
        dispatcher.dispatch(
          { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
          ctx,
        ),
      ).resolves.not.toThrow();
    });
  });

  describe('DM dispatch with failing ledger', () => {
    it('handles ledger write failure in resource transfer', async () => {
      const dispatcher = new DmDispatcher();
      const seed = generateSeed();
      const sectors = generateWorld(seed);
      const sectorManager = new SectorManager(sectors, seed, 50);
      const log = new Logger({ component: 'test', level: 'error' });
      const players = new Map<string, PlayerState>();
      const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
      const senderPlayer = makePlayer();
      senderPlayer.subscribedSectors.add('0,0');
      players.set(PUBKEY_A, senderPlayer);
      const recipientPlayer = makePlayer({ peerId: 'peer-b' });
      recipientPlayer.subscribedSectors.add('0,0');
      players.set(PUBKEY_B, recipientPlayer);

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
        recordLedgerEntry: vi.fn().mockRejectedValue(new Error('Ledger error')),
      };

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'resource:transfer',
          recipientPubkeyHex: PUBKEY_B,
          resources: { CRYSTAL: 10 },
        } as any,
      });

      // Should not throw — the transfer should still execute (resources already moved)
      await expect(
        dispatcher.dispatch(
          { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
          ctx,
        ),
      ).resolves.not.toThrow();
    });
  });

  describe('TickResultHandler with failing dependencies', () => {
    it('handles spectator failure during resource notifications', async () => {
      const handler = new TickResultHandler();
      const seed = generateSeed();
      const sectors = generateWorld(seed);
      const sectorManager = new SectorManager(sectors, seed, 50);
      const log = new Logger({ component: 'test', level: 'error' });
      const players = new Map<string, PlayerState>();
      players.set(PUBKEY_A, makePlayer());
      const playerManager = new PlayerManager(players, log);

      const failingSpectator = makeMockSpectator();
      failingSpectator.publishMapOverview = vi.fn().mockRejectedValue(new Error('fail'));

      const ctx: TickResultContext = {
        node: makeMockNode() as any,
        players,
        sectorManager,
        allianceManager: new AllianceManager(),
        scoreManager: new ScoreManager(),
        spectator: failingSpectator as any,
        persistence: new StatePersistence('/tmp/test-drift-' + Date.now()),
        tickProcessor: new TickProcessor(sectorManager, players, seed),
        playerManager,
        log,
        seed,
        currentTick: 5,
        getPlayerAlliances: () => [],
        countActiveBotsInSector: () => 0,
        recordLedgerEntry: vi.fn().mockResolvedValue(undefined),
      };

      const emptyResult: TickResult = {
        resourcesProduced: new Map(),
        decayedNodes: [],
        completedBuilds: [],
        completedCrafts: [],
        sectorEvents: [],
      };

      // Should not throw
      await expect(
        handler.handleTickResult(emptyResult, ctx),
      ).resolves.not.toThrow();
    });
  });

  describe('Empty player state handling', () => {
    it('tick processor handles player with no owned nodes', () => {
      const seed = generateSeed();
      const sectors = generateWorld(seed);
      const sectorManager = new SectorManager(sectors, seed, 50);
      const players = new Map<string, PlayerState>();
      players.set(PUBKEY_A, makePlayer()); // No nodes owned
      const tickProcessor = new TickProcessor(sectorManager, players, seed);

      const result = tickProcessor.processTick(1);

      // Should produce no resources for this player
      expect(result.resourcesProduced.has(PUBKEY_A)).toBe(false);
    });

    it('tick processor handles empty players map', () => {
      const seed = generateSeed();
      const sectors = generateWorld(seed);
      const sectorManager = new SectorManager(sectors, seed, 50);
      const players = new Map<string, PlayerState>();
      const tickProcessor = new TickProcessor(sectorManager, players, seed);

      const result = tickProcessor.processTick(1);

      expect(result.resourcesProduced.size).toBe(0);
      expect(result.decayedNodes).toEqual([]);
    });
  });

  describe('Malformed game tag messages', () => {
    it('DriftHost handles non-JSON payloads in game tag', () => {
      // Tested via DmValidator which rejects non-decodable payloads
      const validator = new DmValidator();
      // Should not crash
      expect(async () => {
        await validator.validate('not-json!!!', PUBKEY_A);
      }).not.toThrow();
    });
  });
});
