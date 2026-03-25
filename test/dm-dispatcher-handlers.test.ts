/**
 * DmDispatcher handler-level tests.
 *
 * Tests specific handler paths through the DmDispatcher: successful claim flows,
 * build enqueue paths, upgrade rollback, craft rejection, and transfer edge cases.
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
import { encodePayload, decodePayload } from '../src/shared/messages.js';
import { MAX_RESOURCE_BALANCE, CRAFTING_RECIPES } from '../src/shared/constants.js';
import type { PlayerState, NodeState, SectorState } from '../src/shared/types.js';

const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PEER_A = 'peer-a';
const PEER_B = 'peer-b';

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    peerId: PEER_A,
    joinedTick: 0,
    inventory: { CRYSTAL: 500, ORE: 200, PLASMA: 100 },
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
    structureBuilt: vi.fn().mockResolvedValue(undefined),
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

describe('DmDispatcher handler paths', () => {
  let dispatcher: DmDispatcher;

  beforeEach(() => {
    dispatcher = new DmDispatcher();
  });

  describe('handleChallengeSolution - already claimed node', () => {
    it('sends already-claimed reply when node is owned', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      // Find a real node and claim it
      const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];
      ctx.sectorManager.claimNode(node.nodeId, PUBKEY_B);

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'challenge:solution',
          nodeId: node.nodeId,
          sector: { x: 0, y: 0 },
          solution: { preimage: 'abc', nonce: 1 },
          solverPubkeyHex: PUBKEY_A,
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(ctx.node.sendDirect).toHaveBeenCalledWith(
        PEER_A,
        expect.anything(),
        PUBKEY_A,
      );
      // Decode the reply to verify it's an already-claimed response
      const sentPayload = decodePayload<{ type: string }>(ctx.node.sendDirect.mock.calls[0][1]);
      expect(sentPayload.type).toBe('challenge:already-claimed');
    });
  });

  describe('handleChallengeSolution - no active challenge', () => {
    it('sends rejection when node has no challenge', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];
      // Clear the challenge
      node.challenge = null;

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'challenge:solution',
          nodeId: node.nodeId,
          sector: { x: 0, y: 0 },
          solution: { preimage: 'abc', nonce: 1 },
          solverPubkeyHex: PUBKEY_A,
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      const sentPayload = decodePayload<{ type: string; reason: string }>(ctx.node.sendDirect.mock.calls[0][1]);
      expect(sentPayload.type).toBe('build:rejected');
      expect(sentPayload.reason).toBe('No active challenge');
    });
  });

  describe('handleChallengeSolution - invalid solution', () => {
    it('sends rejection for wrong preimage', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];

      // Force a hash-preimage challenge with high difficulty so a random
      // string can never pass verification.
      node.challenge = {
        type: 'hash-preimage',
        difficulty: 32,
        target: '00'.repeat(32),
        seed: 'test-challenge-seed',
      };

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'challenge:solution',
          nodeId: node.nodeId,
          sector: { x: 0, y: 0 },
          solution: { preimage: 'definitely-wrong', nonce: 999 },
          solverPubkeyHex: PUBKEY_A,
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      const sentPayload = decodePayload<{ type: string; reason: string }>(ctx.node.sendDirect.mock.calls[0][1]);
      expect(sentPayload.type).toBe('build:rejected');
      expect(sentPayload.reason).toBe('Invalid solution');
    });
  });

  describe('handleBuildRequest - successful enqueue', () => {
    it('deducts resources and enqueues build', async () => {
      const ctx = buildCtx();
      const player = makePlayer({ inventory: { CRYSTAL: 200, ORE: 100, PLASMA: 50 } });
      ctx.players.set(PUBKEY_A, player);

      // Claim a node first so the player can build on it
      const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];
      ctx.sectorManager.claimNode(node.nodeId, PUBKEY_A);

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'build:request',
          nodeId: node.nodeId,
          sector: { x: 0, y: 0 },
          structure: 'extractor',
          builderPubkeyHex: PUBKEY_A,
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      // Resources should be deducted (10 CRYSTAL for extractor)
      expect(player.inventory.CRYSTAL).toBe(190);
      // Build should be queued
      expect(ctx.sectorManager.getBuildQueue().has(node.nodeId)).toBe(true);
      // No rejection sent
      expect(ctx.node.sendDirect).not.toHaveBeenCalled();
    });

    it('rejects build when node not owned by builder', async () => {
      const ctx = buildCtx();
      const player = makePlayer();
      ctx.players.set(PUBKEY_A, player);

      // Node not owned by anyone
      const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'build:request',
          nodeId: node.nodeId,
          sector: { x: 0, y: 0 },
          structureType: 'extractor',
          builderPubkeyHex: PUBKEY_A,
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(ctx.node.sendDirect).toHaveBeenCalled();
    });
  });

  describe('handleUpgradeRequest - insufficient resources rollback', () => {
    it('removes from build queue when resources insufficient', async () => {
      const ctx = buildCtx();
      const player = makePlayer({ inventory: { CRYSTAL: 0, ORE: 0, PLASMA: 0 } });
      ctx.players.set(PUBKEY_A, player);

      // Need a claimed node with a completed structure
      const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];
      ctx.sectorManager.claimNode(node.nodeId, PUBKEY_A);
      node.structures = [{
        type: 'extractor',
        buildProgress: 100,
        level: 1,
        hp: 100,
        maxHp: 100,
      }];

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'upgrade:request',
          nodeId: node.nodeId,
          sector: { x: 0, y: 0 },
          structureIndex: 0,
          builderPubkeyHex: PUBKEY_A,
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      // Should have sent a rejection
      expect(ctx.node.sendDirect).toHaveBeenCalled();
      // Build queue should not contain this entry (rollback)
      expect(ctx.sectorManager.getBuildQueue().has(node.nodeId)).toBe(false);
    });
  });

  describe('handleCraftRequest - successful start', () => {
    it('starts craft when player has valid refinery', async () => {
      const ctx = buildCtx();
      const player = makePlayer({ inventory: { CRYSTAL: 100, ORE: 100, PLASMA: 50 } });
      ctx.players.set(PUBKEY_A, player);

      // Set up a claimed node with a completed refinery
      const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];
      ctx.sectorManager.claimNode(node.nodeId, PUBKEY_A);
      node.structures = [{
        type: 'refinery',
        buildProgress: 100,
        level: 1,
        hp: 100,
        maxHp: 100,
      }];

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'craft:request',
          recipeId: 'smelt-ore',
          nodeId: node.nodeId,
          sector: { x: 0, y: 0 },
          crafterPubkeyHex: PUBKEY_A,
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      // Should not have sent a rejection
      expect(ctx.node.sendDirect).not.toHaveBeenCalled();
      // Craft should be in queue
      expect(ctx.tickProcessor.getCraftQueue().size).toBe(1);
    });

    it('rejects craft with invalid recipe', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'craft:request',
          recipeId: 'nonexistent-recipe',
          nodeId: 'node-x',
          sector: { x: 0, y: 0 },
          crafterPubkeyHex: PUBKEY_A,
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(ctx.node.sendDirect).toHaveBeenCalled();
      const sentPayload = decodePayload<{ type: string }>(ctx.node.sendDirect.mock.calls[0][1]);
      expect(sentPayload.type).toBe('craft:rejected');
    });
  });

  describe('handleResourceTransfer - balance cap', () => {
    it('caps recipient balance at MAX_RESOURCE_BALANCE', async () => {
      const ctx = buildCtx();
      const sender = makePlayer({ inventory: { CRYSTAL: 5000 } });
      sender.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_A, sender);

      const recipient = makePlayer({
        peerId: PEER_B,
        inventory: { CRYSTAL: MAX_RESOURCE_BALANCE - 10 },
      });
      recipient.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_B, recipient);

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'resource:transfer',
          recipientPubkeyHex: PUBKEY_B,
          resources: { CRYSTAL: 100 },
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      // Sender loses full amount
      expect(sender.inventory.CRYSTAL).toBe(4900);
      // Recipient capped at MAX_RESOURCE_BALANCE
      expect(recipient.inventory.CRYSTAL).toBe(MAX_RESOURCE_BALANCE);
    });

    it('rejects negative transfer amount', async () => {
      const ctx = buildCtx();
      const sender = makePlayer();
      sender.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_A, sender);
      const recipient = makePlayer({ peerId: PEER_B });
      recipient.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_B, recipient);

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'resource:transfer',
          recipientPubkeyHex: PUBKEY_B,
          resources: { CRYSTAL: -50 },
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(ctx.node.sendDirect).toHaveBeenCalled();
      // Balance should not have changed
      expect(sender.inventory.CRYSTAL).toBe(500);
    });

    it('rejects non-integer transfer amount', async () => {
      const ctx = buildCtx();
      const sender = makePlayer();
      sender.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_A, sender);
      const recipient = makePlayer({ peerId: PEER_B });
      recipient.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_B, recipient);

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'resource:transfer',
          recipientPubkeyHex: PUBKEY_B,
          resources: { CRYSTAL: 5.5 },
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(ctx.node.sendDirect).toHaveBeenCalled();
    });
  });

  describe('handleResourceTransfer - allied transfer', () => {
    it('allows transfer between allied players in different sectors', async () => {
      const ctx = buildCtx();
      const sender = makePlayer({ inventory: { CRYSTAL: 100 } });
      sender.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_A, sender);
      const recipient = makePlayer({ peerId: PEER_B, inventory: { CRYSTAL: 50 } });
      recipient.subscribedSectors.add('1,1'); // different sector
      ctx.players.set(PUBKEY_B, recipient);

      // Form alliance
      ctx.allianceManager.formAlliance(PUBKEY_A, PUBKEY_B, 'Pact', 'trade', 1);

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'resource:transfer',
          recipientPubkeyHex: PUBKEY_B,
          resources: { CRYSTAL: 20 },
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(sender.inventory.CRYSTAL).toBe(80);
      expect(recipient.inventory.CRYSTAL).toBe(70);
      expect(ctx.recordLedgerEntry).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'drift:transfer' }),
      );
    });
  });

  describe('handlePeerDisconnect - multiple pending operations', () => {
    it('refunds resources for multiple builds and crafts', () => {
      const ctx = buildCtx();
      const player = makePlayer({ inventory: { CRYSTAL: 0, ORE: 0 } });
      ctx.players.set(PUBKEY_A, player);
      ctx.playerManager.tryJoin(PUBKEY_A, PEER_A, 0);

      // Add two pending builds
      ctx.sectorManager.getBuildQueue().set('node-1', {
        nodeId: 'node-1', sectorKey: '0,0', structureType: 'extractor',
        builderPubkey: PUBKEY_A, ticksRemaining: 3,
        resourceCost: { CRYSTAL: 30 },
      });
      ctx.sectorManager.getBuildQueue().set('node-2', {
        nodeId: 'node-2', sectorKey: '0,0', structureType: 'wall',
        builderPubkey: PUBKEY_A, ticksRemaining: 2,
        resourceCost: { CRYSTAL: 20, ORE: 10 },
      });

      // Add a pending craft
      ctx.tickProcessor.getCraftQueue().set('craft-1', {
        recipeId: 'smelt-ore', nodeId: 'node-3', sectorKey: '0,0',
        crafterPubkey: PUBKEY_A, ticksRemaining: 2,
      });

      dispatcher.handlePeerDisconnect(PEER_A, ctx);

      // Should refund all: 30 + 20 CRYSTAL from builds, 5 ORE from craft (smelt-ore inputs)
      expect(player.inventory.CRYSTAL).toBe(50);
      expect(player.inventory.ORE).toBe(15); // 10 from build + 5 from craft
      expect(ctx.sectorManager.getBuildQueue().size).toBe(0);
      expect(ctx.tickProcessor.getCraftQueue().size).toBe(0);
    });

    it('does not refund builds belonging to other players', () => {
      const ctx = buildCtx();
      const playerA = makePlayer({ inventory: { CRYSTAL: 0 } });
      const playerB = makePlayer({ peerId: PEER_B, inventory: { CRYSTAL: 0 } });
      ctx.players.set(PUBKEY_A, playerA);
      ctx.players.set(PUBKEY_B, playerB);
      ctx.playerManager.tryJoin(PUBKEY_A, PEER_A, 0);
      ctx.playerManager.tryJoin(PUBKEY_B, PEER_B, 0);

      ctx.sectorManager.getBuildQueue().set('node-1', {
        nodeId: 'node-1', sectorKey: '0,0', structureType: 'extractor',
        builderPubkey: PUBKEY_A, ticksRemaining: 3,
        resourceCost: { CRYSTAL: 30 },
      });
      ctx.sectorManager.getBuildQueue().set('node-2', {
        nodeId: 'node-2', sectorKey: '0,0', structureType: 'extractor',
        builderPubkey: PUBKEY_B, ticksRemaining: 3,
        resourceCost: { CRYSTAL: 40 },
      });

      dispatcher.handlePeerDisconnect(PEER_A, ctx);

      expect(playerA.inventory.CRYSTAL).toBe(30);
      expect(playerB.inventory.CRYSTAL).toBe(0); // Not refunded
      expect(ctx.sectorManager.getBuildQueue().has('node-2')).toBe(true); // Still queued
    });
  });

  describe('sector:enter - first visit tracking', () => {
    it('records first sector entrant for scoring', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());
      ctx.playerManager.tryJoin(PUBKEY_A, PEER_A, 0);

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'sector:enter',
          sector: { x: 0, y: 0 },
          playerPubkeyHex: PUBKEY_A,
        } as any,
      });

      const recordSpy = vi.spyOn(ctx.scoreManager, 'recordSectorEntry');

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(recordSpy).toHaveBeenCalledWith(PUBKEY_A, '0,0');
    });
  });

  describe('alliance:accept - self-alliance prevention', () => {
    it('rejects alliance where proposer equals accepter', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'alliance:accept',
          proposerPubkeyHex: PUBKEY_A, // same as sender
          allianceName: 'SelfPact',
          terms: 'myself',
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      // Alliance should not be formed
      expect(ctx.allianceManager.getPlayerAlliances(PUBKEY_A)).toHaveLength(0);
    });
  });
});
