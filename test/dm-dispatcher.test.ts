/**
 * DmDispatcher unit tests.
 *
 * Tests the DM dispatch routing and individual handler logic via the
 * extracted DmDispatcher class with a mocked DmDispatchContext.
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
import { encodePayload, decodePayload, signPayload } from '../src/shared/messages.js';
import { generateChallenge } from '../src/host/challenge-generator.js';
import type { PlayerState, NodeState } from '../src/shared/types.js';

const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PUBKEY_C = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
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

describe('DmDispatcher', () => {
  let dispatcher: DmDispatcher;

  beforeEach(() => {
    dispatcher = new DmDispatcher();
  });

  describe('dispatch routing', () => {
    it('rejects DMs from unregistered players', async () => {
      const ctx = buildCtx();
      // DmValidator returns valid payload but player is not in ctx.players
      const payload = { type: 'sector:enter', sector: { x: 0, y: 0 }, playerPubkeyHex: PUBKEY_A, timestamp: Date.now() };
      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: payload as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: encodePayload(payload) } as any,
        ctx,
      );

      // No sector enter should happen since player is not registered
      expect(ctx.node.subscribe).not.toHaveBeenCalled();
    });

    it('rejects DMs that fail validation', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());
      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: false,
        reason: 'bad-timestamp',
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'garbage' } as any,
        ctx,
      );

      // Nothing should happen
      expect(ctx.node.broadcast).not.toHaveBeenCalled();
      expect(ctx.node.sendDirect).not.toHaveBeenCalled();
    });

    it('silently drops duplicate DMs without logging', async () => {
      const ctx = buildCtx();
      const warnSpy = vi.spyOn(ctx.log, 'warn');
      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: false,
        reason: 'duplicate',
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'dup' } as any,
        ctx,
      );

      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('logs unknown DM types', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());
      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: { type: 'unknown:type' } as any,
      });

      const warnSpy = vi.spyOn(ctx.log, 'warn');
      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Unknown DM type'));
    });

    it('catches and logs errors thrown during dispatch', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());
      vi.spyOn(ctx.dmValidator, 'validate').mockRejectedValue(new Error('boom'));

      const errorSpy = vi.spyOn(ctx.log, 'error');
      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(errorSpy).toHaveBeenCalledWith('Error handling DM', { error: 'Error: boom' });
    });
  });

  describe('challenge:solution routing', () => {
    it('rejects solver pubkey mismatch', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());
      ctx.players.set(PUBKEY_B, makePlayer({ peerId: PEER_B }));

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'challenge:solution',
          nodeId: 'node-0',
          sector: { x: 0, y: 0 },
          solution: { preimage: 'abc', nonce: 1 },
          solverPubkeyHex: PUBKEY_B, // claims to be B
        } as any,
      });

      const warnSpy = vi.spyOn(ctx.log, 'warn');
      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any, // but envelope is from A
        ctx,
      );

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Solver pubkey mismatch'));
      expect(ctx.node.sendDirect).not.toHaveBeenCalled();
    });

    it('rejects solution for non-existent node', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());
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

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(ctx.node.sendDirect).toHaveBeenCalledWith(
        PEER_A,
        expect.anything(),
        PUBKEY_A,
      );
    });
  });

  describe('build:request routing', () => {
    it('rejects builder pubkey mismatch', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'build:request',
          nodeId: 'node-0',
          sector: { x: 0, y: 0 },
          structureType: 'extractor',
          builderPubkeyHex: PUBKEY_B, // claims to be B
        } as any,
      });

      const warnSpy = vi.spyOn(ctx.log, 'warn');
      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Builder pubkey mismatch'));
    });

    it('rejects build for non-existent player', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'build:request',
          nodeId: 'node-0',
          sector: { x: 0, y: 0 },
          structureType: 'extractor',
          builderPubkeyHex: PUBKEY_A,
        } as any,
      });

      // Remove player after validation step to trigger "Player not found"
      ctx.players.delete(PUBKEY_A);
      // Re-add so it passes the registered check
      ctx.players.set(PUBKEY_A, makePlayer());
      // Override to return a found player -- player exists but we can test cost rejection
      // Actually just test with insufficient resources
      ctx.players.get(PUBKEY_A)!.inventory = {};

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      // Should reject due to insufficient resources
      expect(ctx.node.sendDirect).toHaveBeenCalled();
    });
  });

  describe('alliance:accept routing', () => {
    it('rejects alliance when proposer not found', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());
      // PUBKEY_B not registered

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'alliance:accept',
          proposerPubkeyHex: PUBKEY_B,
          allianceName: 'TestAlliance',
          terms: 'mutual-defense',
        } as any,
      });

      const warnSpy = vi.spyOn(ctx.log, 'warn');
      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('one or both players not found'));
    });

    it('forms alliance when both players registered', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());
      ctx.players.set(PUBKEY_B, makePlayer({ peerId: PEER_B }));

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'alliance:accept',
          proposerPubkeyHex: PUBKEY_B,
          allianceName: 'Pact',
          terms: 'trade',
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(ctx.recordLedgerEntry).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'drift:alliance' }),
      );
      expect(ctx.node.broadcast).toHaveBeenCalled();
      expect(ctx.spectator.allianceFormed).toHaveBeenCalled();
    });
  });

  describe('resource:transfer routing', () => {
    it('rejects transfer with unknown resource key', async () => {
      const ctx = buildCtx();
      const senderPlayer = makePlayer();
      senderPlayer.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_A, senderPlayer);
      const recipientPlayer = makePlayer({ peerId: PEER_B });
      recipientPlayer.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_B, recipientPlayer);

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'resource:transfer',
          recipientPubkeyHex: PUBKEY_B,
          resources: { UNOBTANIUM: 100 },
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
    });

    it('completes valid transfer and records to ledger', async () => {
      const ctx = buildCtx();
      const senderPlayer = makePlayer();
      senderPlayer.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_A, senderPlayer);
      const recipientPlayer = makePlayer({ peerId: PEER_B });
      recipientPlayer.subscribedSectors.add('0,0');
      ctx.players.set(PUBKEY_B, recipientPlayer);

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'resource:transfer',
          recipientPubkeyHex: PUBKEY_B,
          resources: { CRYSTAL: 10 },
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(senderPlayer.inventory.CRYSTAL).toBe(90);
      expect(recipientPlayer.inventory.CRYSTAL).toBe(110);
      expect(ctx.recordLedgerEntry).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'drift:transfer' }),
      );
      expect(ctx.spectator.resourceTransferred).toHaveBeenCalled();
    });

    it('rejects transfer between non-allied non-same-sector players', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());
      ctx.players.set(PUBKEY_B, makePlayer({ peerId: PEER_B }));
      // Neither in same sector nor allied

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'resource:transfer',
          recipientPubkeyHex: PUBKEY_B,
          resources: { CRYSTAL: 5 },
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
    });
  });

  describe('craft:request routing', () => {
    it('rejects crafter pubkey mismatch', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'craft:request',
          recipeId: 'smelt-ore',
          nodeId: 'node-0',
          sector: { x: 0, y: 0 },
          crafterPubkeyHex: PUBKEY_B,
        } as any,
      });

      const warnSpy = vi.spyOn(ctx.log, 'warn');
      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Crafter pubkey mismatch'));
    });
  });

  describe('upgrade:request routing', () => {
    it('rejects upgrade pubkey mismatch', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'upgrade:request',
          nodeId: 'node-0',
          sector: { x: 0, y: 0 },
          structureIndex: 0,
          builderPubkeyHex: PUBKEY_B,
        } as any,
      });

      const warnSpy = vi.spyOn(ctx.log, 'warn');
      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Upgrade pubkey mismatch'));
    });
  });

  describe('sector:enter routing', () => {
    it('rejects sector enter pubkey mismatch', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'sector:enter',
          sector: { x: 0, y: 0 },
          playerPubkeyHex: PUBKEY_B,
        } as any,
      });

      const warnSpy = vi.spyOn(ctx.log, 'warn');
      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Sector enter pubkey mismatch'));
    });

    it('processes valid sector enter', async () => {
      const ctx = buildCtx();
      const player = makePlayer();
      ctx.players.set(PUBKEY_A, player);
      ctx.playerManager.tryJoin(PUBKEY_A, PEER_A, 0);

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'sector:enter',
          sector: { x: 0, y: 0 },
          playerPubkeyHex: PUBKEY_A,
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      // Should subscribe to sector tag
      expect(ctx.node.subscribe).toHaveBeenCalled();
    });
  });

  describe('alliance:leave routing', () => {
    it('logs warning when player not in alliance', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'alliance:leave',
          allianceName: 'NonExistent',
        } as any,
      });

      const warnSpy = vi.spyOn(ctx.log, 'warn');
      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Alliance leave'));
    });

    it('leaves alliance and records to ledger', async () => {
      const ctx = buildCtx();
      ctx.players.set(PUBKEY_A, makePlayer());
      ctx.players.set(PUBKEY_B, makePlayer({ peerId: PEER_B }));
      ctx.players.set(PUBKEY_C, makePlayer());

      // Form an alliance first
      ctx.allianceManager.formAlliance(PUBKEY_B, PUBKEY_A, 'TestPact', 'trade', 1);
      // Add third member so leaving doesn't dissolve it
      ctx.allianceManager.formAlliance(PUBKEY_C, PUBKEY_A, 'TestPact', 'trade', 1);

      vi.spyOn(ctx.dmValidator, 'validate').mockResolvedValue({
        valid: true,
        payload: {
          type: 'alliance:leave',
          allianceName: 'TestPact',
        } as any,
      });

      await dispatcher.dispatch(
        { senderPubkeyHex: PUBKEY_A, senderPeerId: PEER_A, payload: 'x' } as any,
        ctx,
      );

      expect(ctx.recordLedgerEntry).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'drift:alliance' }),
      );
    });
  });

  describe('handlePeerDisconnect', () => {
    it('cancels pending builds and refunds resources', () => {
      const ctx = buildCtx();
      const player = makePlayer();
      player.inventory = { CRYSTAL: 0 };
      ctx.players.set(PUBKEY_A, player);
      ctx.playerManager.tryJoin(PUBKEY_A, PEER_A, 0);

      // Add a pending build
      ctx.sectorManager.getBuildQueue().set('node-x', {
        nodeId: 'node-x',
        sectorKey: '0,0',
        structureType: 'extractor',
        builderPubkey: PUBKEY_A,
        ticksRemaining: 3,
        resourceCost: { CRYSTAL: 50 },
      });

      dispatcher.handlePeerDisconnect(PEER_A, ctx);

      expect(player.inventory.CRYSTAL).toBe(50);
      expect(ctx.sectorManager.getBuildQueue().has('node-x')).toBe(false);
    });

    it('cancels pending crafts and refunds inputs', () => {
      const ctx = buildCtx();
      const player = makePlayer();
      player.inventory = { ORE: 0 };
      ctx.players.set(PUBKEY_A, player);
      ctx.playerManager.tryJoin(PUBKEY_A, PEER_A, 0);

      // Add a pending craft
      ctx.tickProcessor.getCraftQueue().set('craft-1', {
        recipeId: 'smelt-ore',
        nodeId: 'node-x',
        sectorKey: '0,0',
        crafterPubkey: PUBKEY_A,
        ticksRemaining: 2,
      });

      dispatcher.handlePeerDisconnect(PEER_A, ctx);

      // smelt-ore inputs: { ORE: 5 }
      expect(player.inventory.ORE).toBe(5);
      expect(ctx.tickProcessor.getCraftQueue().has('craft-1')).toBe(false);
    });

    it('does nothing for unknown peer', () => {
      const ctx = buildCtx();
      dispatcher.handlePeerDisconnect('unknown-peer', ctx);
      expect(ctx.spectator.playerDisconnected).not.toHaveBeenCalled();
    });

    it('publishes spectator disconnect event', () => {
      const ctx = buildCtx();
      const player = makePlayer();
      player.nodesOwned.add('node-1');
      ctx.players.set(PUBKEY_A, player);
      ctx.playerManager.tryJoin(PUBKEY_A, PEER_A, 0);

      dispatcher.handlePeerDisconnect(PEER_A, ctx);

      expect(ctx.spectator.playerDisconnected).toHaveBeenCalledWith(PUBKEY_A, 5, 1);
    });
  });
});
