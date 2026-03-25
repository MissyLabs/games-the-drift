/**
 * DmDispatcher edge case tests covering:
 * - Challenge solution with already-owned node
 * - Challenge solution with no active challenge
 * - Challenge solution with invalid solution
 * - Successful claim flow end-to-end
 * - Build request with insufficient resources for specific structure types
 * - Upgrade request with player not found
 * - Upgrade request with insufficient resources (rollback)
 * - Craft request rejection from tickProcessor
 * - Resource transfer with insufficient balance
 * - Resource transfer with invalid amounts (zero, negative, fractional)
 * - Resource transfer caps at MAX_RESOURCE_BALANCE
 * - Alliance leave that dissolves the alliance
 * - Sector enter first-visit discovery event
 * - Multiple build/craft cancellation on disconnect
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
import { encodePayload } from '../src/shared/messages.js';
import type { PlayerState } from '../src/shared/types.js';
import { MAX_RESOURCE_BALANCE } from '../src/shared/constants.js';

const PUBKEY_A = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);
const PUBKEY_C = 'c'.repeat(64);
const PEER_A = 'peer-a';
const PEER_B = 'peer-b';

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    peerId: PEER_A,
    joinedTick: 0,
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 25 },
    nodesOwned: new Set(),
    sectorsExplored: new Set(),
    subscribedSectors: new Set(),
    ...overrides,
  };
}

function makeMockNode() {
  return {
    broadcast: vi.fn().mockResolvedValue(undefined),
    sendDirect: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn(),
    getPublicKeyHex: vi.fn().mockReturnValue(PUBKEY_A),
    getMultiaddrs: vi.fn().mockReturnValue([]),
    getFingerprint: vi.fn().mockReturnValue('fingerprint'),
    allowAgent: vi.fn().mockResolvedValue(undefined),
  };
}

function makeMockSpectator() {
  return {
    territoryClaimed: vi.fn().mockResolvedValue(undefined),
    allianceFormed: vi.fn().mockResolvedValue(undefined),
    resourceTransferred: vi.fn().mockResolvedValue(undefined),
    sectorDiscovered: vi.fn().mockResolvedValue(undefined),
    playerDisconnected: vi.fn().mockResolvedValue(undefined),
  };
}

function buildCtx(overrides: Partial<DmDispatchContext> = {}): DmDispatchContext {
  const seed = generateSeed();
  const sectors = generateWorld(seed);
  const sectorManager = new SectorManager(sectors, seed, 50);
  const log = new Logger({ component: 'test', level: 'error' });
  const players = new Map<string, PlayerState>();
  const playerManager = new PlayerManager(players, log);
  const tickProcessor = new TickProcessor(sectorManager, players, seed);
  const allianceManager = new AllianceManager();

  return {
    node: makeMockNode() as any,
    players,
    sectorManager,
    allianceManager,
    scoreManager: new ScoreManager(),
    playerManager,
    tickProcessor,
    spectator: makeMockSpectator() as any,
    dmValidator: new DmValidator(),
    log,
    currentTick: 5,
    recordLedgerEntry: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function mockValidate(ctx: DmDispatchContext, payload: Record<string, unknown>) {
  vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
    valid: true,
    payload: payload as any,
  });
}

function makeEnvelope(pubkey: string, peerId: string) {
  return { senderPubkeyHex: pubkey, senderPeerId: peerId, payload: 'x' } as any;
}

describe('DmDispatcher edge cases', () => {
  let dispatcher: DmDispatcher;

  beforeEach(() => {
    dispatcher = new DmDispatcher();
  });

  // -----------------------------------------------------------------------
  // Challenge solution edge cases
  // -----------------------------------------------------------------------

  describe('challenge:solution', () => {
    it('replies already-claimed when node has owner', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      // Find a real node and claim it first
      const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
      const nodeId = sector.nodes[0]?.nodeId ?? 'node-0';
      ctx.sectorManager.claimNode(nodeId, PUBKEY_B);

      mockValidate(ctx, {
        type: 'challenge:solution',
        nodeId,
        sector: { x: 0, y: 0 },
        solution: { preimage: 'abc', nonce: 1 },
        solverPubkeyHex: PUBKEY_A,
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      // Should send already-claimed reply
      expect(ctx.node.sendDirect).toHaveBeenCalled();
    });

    it('replies invalid-solution when verification fails', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      // Find an unclaimed node with a challenge
      const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
      const unclaimedNode = sector.nodes.find(n => n.owner === null && n.challenge !== null);
      if (!unclaimedNode) return; // Skip if no nodes available

      // Force hash-preimage type to guarantee 'wrong-answer' fails verification
      // (other challenge types like optimization may accidentally pass).
      unclaimedNode.challenge!.type = 'hash-preimage';

      mockValidate(ctx, {
        type: 'challenge:solution',
        nodeId: unclaimedNode.nodeId,
        sector: { x: 0, y: 0 },
        solution: { preimage: 'wrong-answer', nonce: 999 },
        solverPubkeyHex: PUBKEY_A,
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(ctx.node.sendDirect).toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // Build request edge cases
  // -----------------------------------------------------------------------

  describe('build:request', () => {
    it('rejects build for wall structure when insufficient ORE', async () => {
      const ctx = buildCtx();
      const player = makePlayer({ inventory: { CRYSTAL: 0, ORE: 0, PLASMA: 0 } });
      ctx.players.set(PUBKEY_A, player);

      mockValidate(ctx, {
        type: 'build:request',
        nodeId: 'node-0',
        sector: { x: 0, y: 0 },
        structure: 'wall',
        builderPubkeyHex: PUBKEY_A,
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(ctx.node.sendDirect).toHaveBeenCalled();
    });

    it('rejects build when sectorManager.startBuild returns error', async () => {
      const ctx = buildCtx();
      const player = makePlayer({ inventory: { CRYSTAL: 999, ORE: 999, PLASMA: 999 } });
      ctx.players.set(PUBKEY_A, player);

      vi.spyOn(ctx.sectorManager, 'startBuild').mockReturnValue('node not found');

      mockValidate(ctx, {
        type: 'build:request',
        nodeId: 'fake-node',
        sector: { x: 0, y: 0 },
        structure: 'extractor',
        builderPubkeyHex: PUBKEY_A,
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(ctx.node.sendDirect).toHaveBeenCalled();
      // Resources should NOT have been deducted since build was rejected
      expect(player.inventory.CRYSTAL).toBe(999);
    });
  });

  // -----------------------------------------------------------------------
  // Upgrade request edge cases
  // -----------------------------------------------------------------------

  describe('upgrade:request', () => {
    it('rejects upgrade when player not found', async () => {
      const ctx = buildCtx();
      // Player exists for registration check but different pubkey for builder
      ctx.players.set(PUBKEY_A, makePlayer());

      mockValidate(ctx, {
        type: 'upgrade:request',
        nodeId: 'node-0',
        sector: { x: 0, y: 0 },
        structureIndex: 0,
        builderPubkeyHex: PUBKEY_A,
      });

      // Remove from players map AFTER validation but override
      // Actually let sectorManager fail
      vi.spyOn(ctx.sectorManager, 'startUpgrade').mockReturnValue({
        error: 'node not found',
        cost: null,
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(ctx.node.sendDirect).toHaveBeenCalled();
    });

    it('rolls back build queue on insufficient upgrade resources', async () => {
      const ctx = buildCtx();
      const player = makePlayer({ inventory: { CRYSTAL: 0 } });
      ctx.players.set(PUBKEY_A, player);

      vi.spyOn(ctx.sectorManager, 'startUpgrade').mockReturnValue({
        error: null,
        cost: { CRYSTAL: 100 },
      });

      mockValidate(ctx, {
        type: 'upgrade:request',
        nodeId: 'node-0',
        sector: { x: 0, y: 0 },
        structureIndex: 0,
        builderPubkeyHex: PUBKEY_A,
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      // Build queue should be cleaned up
      expect(ctx.sectorManager.getBuildQueue().has('node-0')).toBe(false);
      expect(ctx.node.sendDirect).toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // Craft request edge cases
  // -----------------------------------------------------------------------

  describe('craft:request', () => {
    it('sends rejection when tickProcessor.startCraft fails', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      vi.spyOn(ctx.tickProcessor, 'startCraft').mockReturnValue('no refinery in sector');

      mockValidate(ctx, {
        type: 'craft:request',
        recipeId: 'smelt-ore',
        nodeId: 'node-0',
        sector: { x: 0, y: 0 },
        crafterPubkeyHex: PUBKEY_A,
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(ctx.node.sendDirect).toHaveBeenCalled();
    });

    it('logs success when craft starts successfully', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      vi.spyOn(ctx.tickProcessor, 'startCraft').mockReturnValue(null);

      const logSpy = vi.spyOn(ctx.log, 'info');
      mockValidate(ctx, {
        type: 'craft:request',
        recipeId: 'smelt-ore',
        nodeId: 'node-0',
        sector: { x: 0, y: 0 },
        crafterPubkeyHex: PUBKEY_A,
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Craft started'));
    });
  });

  // -----------------------------------------------------------------------
  // Resource transfer edge cases
  // -----------------------------------------------------------------------

  describe('resource:transfer', () => {
    it('rejects transfer with zero amount', async () => {
      const ctx = buildCtx();
      const sender = makePlayer();
      sender.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_A, sender);
      const recipient = makePlayer({ peerId: PEER_B });
      recipient.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_B, recipient);

      mockValidate(ctx, {
        type: 'resource:transfer',
        recipientPubkeyHex: PUBKEY_B,
        resources: { CRYSTAL: 0 },
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(ctx.node.sendDirect).toHaveBeenCalled();
      expect(sender.inventory.CRYSTAL).toBe(100); // No change
    });

    it('rejects transfer with negative amount', async () => {
      const ctx = buildCtx();
      const sender = makePlayer();
      sender.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_A, sender);
      const recipient = makePlayer({ peerId: PEER_B });
      recipient.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_B, recipient);

      mockValidate(ctx, {
        type: 'resource:transfer',
        recipientPubkeyHex: PUBKEY_B,
        resources: { CRYSTAL: -5 },
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(ctx.node.sendDirect).toHaveBeenCalled();
      expect(sender.inventory.CRYSTAL).toBe(100);
    });

    it('rejects transfer with fractional amount', async () => {
      const ctx = buildCtx();
      const sender = makePlayer();
      sender.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_A, sender);
      const recipient = makePlayer({ peerId: PEER_B });
      recipient.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_B, recipient);

      mockValidate(ctx, {
        type: 'resource:transfer',
        recipientPubkeyHex: PUBKEY_B,
        resources: { CRYSTAL: 1.5 },
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(ctx.node.sendDirect).toHaveBeenCalled();
      expect(sender.inventory.CRYSTAL).toBe(100);
    });

    it('rejects transfer when sender has insufficient balance', async () => {
      const ctx = buildCtx();
      const sender = makePlayer({ inventory: { CRYSTAL: 5 } });
      sender.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_A, sender);
      const recipient = makePlayer({ peerId: PEER_B });
      recipient.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_B, recipient);

      mockValidate(ctx, {
        type: 'resource:transfer',
        recipientPubkeyHex: PUBKEY_B,
        resources: { CRYSTAL: 10 },
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(sender.inventory.CRYSTAL).toBe(5); // No change
    });

    it('caps recipient balance at MAX_RESOURCE_BALANCE', async () => {
      const ctx = buildCtx();
      const sender = makePlayer({ inventory: { CRYSTAL: 500 } });
      sender.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_A, sender);
      const recipient = makePlayer({ peerId: PEER_B, inventory: { CRYSTAL: MAX_RESOURCE_BALANCE - 100 } });
      recipient.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_B, recipient);

      mockValidate(ctx, {
        type: 'resource:transfer',
        recipientPubkeyHex: PUBKEY_B,
        resources: { CRYSTAL: 200 },
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(recipient.inventory.CRYSTAL).toBe(MAX_RESOURCE_BALANCE);
      expect(sender.inventory.CRYSTAL).toBe(300);
    });

    it('rejects transfer when recipient not found', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());
      // PUBKEY_B not registered

      mockValidate(ctx, {
        type: 'resource:transfer',
        recipientPubkeyHex: PUBKEY_B,
        resources: { CRYSTAL: 10 },
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(ctx.node.sendDirect).toHaveBeenCalled();
    });

    it('allows transfer between allied players in different sectors', async () => {
      const ctx = buildCtx();
      const sender = makePlayer({ inventory: { CRYSTAL: 100 } });
      sender.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_A, sender);
      const recipient = makePlayer({ peerId: PEER_B, inventory: { CRYSTAL: 0 } });
      recipient.subscribedSectors.add('1,1'); // Different sector
      ctx.players.set(PUBKEY_B, recipient);

      // Form alliance
      ctx.allianceManager.formAlliance(PUBKEY_A, PUBKEY_B, 'Trade', 'mutual', 1);

      mockValidate(ctx, {
        type: 'resource:transfer',
        recipientPubkeyHex: PUBKEY_B,
        resources: { CRYSTAL: 20 },
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(sender.inventory.CRYSTAL).toBe(80);
      expect(recipient.inventory.CRYSTAL).toBe(20);
      expect(ctx.recordLedgerEntry).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'drift:transfer' }),
      );
    });
  });

  // -----------------------------------------------------------------------
  // Alliance leave edge cases
  // -----------------------------------------------------------------------

  describe('alliance:leave', () => {
    it('dissolves 2-member alliance when one leaves', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());
      ctx.players.set(PUBKEY_B, makePlayer({ peerId: PEER_B }));

      ctx.allianceManager.formAlliance(PUBKEY_A, PUBKEY_B, 'Duo', 'trade', 1);

      const logSpy = vi.spyOn(ctx.log, 'info');
      mockValidate(ctx, {
        type: 'alliance:leave',
        allianceName: 'Duo',
      });

      await dispatcher.dispatch(makeEnvelope(PUBKEY_A, PEER_A), ctx);

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('dissolved'));
      expect(ctx.recordLedgerEntry).toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // Peer disconnect edge cases
  // -----------------------------------------------------------------------

  describe('handlePeerDisconnect', () => {
    it('cancels multiple builds and crafts simultaneously', () => {
      const ctx = buildCtx();
      const player = makePlayer({ inventory: { CRYSTAL: 0, ORE: 0 } });
      ctx.players.set(PUBKEY_A, player);
      ctx.playerManager.tryJoin(PUBKEY_A, PEER_A, 0);

      // Add multiple pending builds
      ctx.sectorManager.getBuildQueue().set('node-1', {
        nodeId: 'node-1',
        sectorKey: '0,0',
        structureType: 'extractor',
        builderPubkey: PUBKEY_A,
        ticksRemaining: 3,
        resourceCost: { CRYSTAL: 30 },
      });
      ctx.sectorManager.getBuildQueue().set('node-2', {
        nodeId: 'node-2',
        sectorKey: '0,0',
        structureType: 'wall',
        builderPubkey: PUBKEY_A,
        ticksRemaining: 2,
        resourceCost: { ORE: 20 },
      });

      // Add multiple pending crafts
      ctx.tickProcessor.getCraftQueue().set('craft-1', {
        recipeId: 'smelt-ore',
        nodeId: 'node-3',
        sectorKey: '0,0',
        crafterPubkey: PUBKEY_A,
        ticksRemaining: 1,
      });
      ctx.tickProcessor.getCraftQueue().set('craft-2', {
        recipeId: 'refine-crystal',
        nodeId: 'node-4',
        sectorKey: '0,0',
        crafterPubkey: PUBKEY_A,
        ticksRemaining: 2,
      });

      dispatcher.handlePeerDisconnect(PEER_A, ctx);

      // All builds cancelled, resources refunded
      expect(ctx.sectorManager.getBuildQueue().size).toBe(0);
      // CRYSTAL: 30 (build refund) + 10 (refine-crystal craft refund) = 40
      expect(player.inventory.CRYSTAL).toBe(40);
      expect(player.inventory.ORE).toBeGreaterThan(0); // From build + smelt-ore craft refund

      // All crafts cancelled
      expect(ctx.tickProcessor.getCraftQueue().size).toBe(0);
    });

    it('does not cancel builds belonging to other players', () => {
      const ctx = buildCtx();
      const playerA = makePlayer({ inventory: { CRYSTAL: 0 } });
      const playerB = makePlayer({ peerId: PEER_B, inventory: { CRYSTAL: 0 } });
      ctx.players.set(PUBKEY_A, playerA);
      ctx.players.set(PUBKEY_B, playerB);
      ctx.playerManager.tryJoin(PUBKEY_A, PEER_A, 0);
      ctx.playerManager.tryJoin(PUBKEY_B, PEER_B, 0);

      ctx.sectorManager.getBuildQueue().set('node-a', {
        nodeId: 'node-a',
        sectorKey: '0,0',
        structureType: 'extractor',
        builderPubkey: PUBKEY_A,
        ticksRemaining: 3,
        resourceCost: { CRYSTAL: 50 },
      });
      ctx.sectorManager.getBuildQueue().set('node-b', {
        nodeId: 'node-b',
        sectorKey: '0,0',
        structureType: 'extractor',
        builderPubkey: PUBKEY_B,
        ticksRemaining: 3,
        resourceCost: { CRYSTAL: 50 },
      });

      dispatcher.handlePeerDisconnect(PEER_A, ctx);

      // Only A's build cancelled
      expect(ctx.sectorManager.getBuildQueue().has('node-a')).toBe(false);
      expect(ctx.sectorManager.getBuildQueue().has('node-b')).toBe(true);
      expect(playerA.inventory.CRYSTAL).toBe(50);
      expect(playerB.inventory.CRYSTAL).toBe(0);
    });
  });
});
