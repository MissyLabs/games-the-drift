/**
 * DM Dispatcher -- routes and handles all incoming encrypted direct messages.
 *
 * Extracted from DriftHost to keep the main class focused on lifecycle and
 * coordination.  Each DM type has its own handler method that validates the
 * request and mutates game state via the provided context.
 */

import type { MagicNode, DirectEnvelope } from 'leyline';
import type { DmValidator } from './dm-validator.js';
import type { AllianceManager } from './alliance-manager.js';
import type { ScoreManager } from './score-manager.js';
import type { PlayerManager } from './player-manager.js';
import type { SectorManager } from './sector-manager.js';
import { getBuildCost } from './sector-manager.js';
import type { TickProcessor } from './tick-processor.js';
import type { SpectatorPublisher } from './spectator-publisher.js';
import type { Logger } from '../shared/logger.js';
import type {
  PlayerState,
  Coords,
  ChallengeSolutionPayload,
  BuildRequestPayload,
  AllianceAcceptPayload,
  AllianceLeavePayload,
  ResourceTransferPayload,
  SectorEnterPayload,
  CraftRequestPayload,
  TeleportRequestPayload,
  LedgerEntry,
} from '../shared/types.js';
import { RESOURCE_TYPES } from '../shared/types.js';
import {
  GAME_TAG,
  sectorTag,
  CRAFTING_RECIPES,
  MAX_RESOURCE_BALANCE,
  TELEPORT_COOLDOWN_MS,
} from '../shared/constants.js';
import {
  encodePayload,
  createNodeClaimed,
  createBuildRejected,
  createAlreadyClaimed,
  createCraftRejected,
  createTeleportSuccess,
  createTeleportRejected,
} from '../shared/messages.js';
import { verifyAnySolution } from './challenge-generator.js';

// ---------------------------------------------------------------------------
// Context interface -- everything the dispatcher needs from DriftHost
// ---------------------------------------------------------------------------

/** Runtime context provided by DriftHost for each DM dispatch cycle. */
export interface DmDispatchContext {
  readonly node: MagicNode;
  readonly players: Map<string, PlayerState>;
  readonly sectorManager: SectorManager;
  readonly allianceManager: AllianceManager;
  readonly scoreManager: ScoreManager;
  readonly playerManager: PlayerManager;
  readonly tickProcessor: TickProcessor;
  readonly spectator: SpectatorPublisher;
  readonly dmValidator: DmValidator;
  readonly log: Logger;
  currentTick: number;
  recordLedgerEntry: (entry: LedgerEntry) => Promise<void>;
}

// ---------------------------------------------------------------------------
// DmDispatcher
// ---------------------------------------------------------------------------

export class DmDispatcher {
  /** Per-player cooldown for teleport usage. */
  private teleportCooldowns: Map<string, number> = new Map();

  /** Expose cooldown map for testing. */
  getTeleportCooldowns(): Map<string, number> {
    return this.teleportCooldowns;
  }

  /**
   * Dispatch an incoming encrypted DM to the appropriate handler based on
   * the `type` discriminant in the decoded payload.
   */
  async dispatch(envelope: DirectEnvelope, ctx: DmDispatchContext): Promise<void> {
    try {
      const senderPubkey = envelope.senderPubkeyHex ?? '';

      // Run the unified validation pipeline (dedup, decode, cooldown,
      // timestamp, signature, field validation).
      const result = await ctx.dmValidator.validate(envelope.payload, senderPubkey);
      if (!result.valid) {
        if (result.reason !== 'duplicate') {
          ctx.log.warn(` DM rejected from ${senderPubkey.slice(0, 16)}...: ${result.reason}`);
        }
        return;
      }

      const payload = result.payload!;

      // Security: verify sender is a registered player for all DM types.
      if (!ctx.players.has(senderPubkey)) {
        ctx.log.warn(` DM from unregistered player: ${senderPubkey.slice(0, 16)}...`);
        return;
      }

      switch (payload.type) {
        case 'challenge:solution': {
          const solPayload = payload as unknown as ChallengeSolutionPayload;
          if (solPayload.solverPubkeyHex && solPayload.solverPubkeyHex !== senderPubkey) {
            ctx.log.warn(` Solver pubkey mismatch: claimed ${solPayload.solverPubkeyHex.slice(0, 16)}... but envelope from ${senderPubkey.slice(0, 16)}...`);
            return;
          }
          if (!envelope.senderPeerId) { ctx.log.warn(' Missing senderPeerId for challenge:solution'); return; }
          await this.handleChallengeSolution(
            solPayload, envelope.senderPeerId, senderPubkey, ctx,
          );
          break;
        }

        case 'build:request': {
          const buildPayload = payload as unknown as BuildRequestPayload;
          if (buildPayload.builderPubkeyHex && buildPayload.builderPubkeyHex !== senderPubkey) {
            ctx.log.warn(` Builder pubkey mismatch: claimed ${buildPayload.builderPubkeyHex.slice(0, 16)}... but envelope from ${senderPubkey.slice(0, 16)}...`);
            return;
          }
          if (!envelope.senderPeerId) { ctx.log.warn(' Missing senderPeerId for build:request'); return; }
          await this.handleBuildRequest(
            buildPayload, envelope.senderPeerId, senderPubkey, ctx,
          );
          break;
        }

        case 'sector:enter': {
          const enterPayload = payload as unknown as SectorEnterPayload;
          if (enterPayload.playerPubkeyHex && enterPayload.playerPubkeyHex !== senderPubkey) {
            ctx.log.warn(` Sector enter pubkey mismatch`);
            return;
          }
          this.handleSectorEnter(enterPayload.sector, senderPubkey, ctx);
          break;
        }

        case 'alliance:accept':
          await this.handleAllianceAccept(
            payload as unknown as AllianceAcceptPayload, senderPubkey, ctx,
          );
          break;

        case 'resource:transfer':
          if (!envelope.senderPeerId) { ctx.log.warn(' Missing senderPeerId for resource:transfer'); return; }
          await this.handleResourceTransfer(
            payload as unknown as ResourceTransferPayload,
            senderPubkey, envelope.senderPeerId, ctx,
          );
          break;

        case 'alliance:leave':
          await this.handleAllianceLeave(
            payload as unknown as AllianceLeavePayload, senderPubkey, ctx,
          );
          break;

        case 'upgrade:request': {
          const upgradePayload = payload as unknown as { type: string; nodeId: string; sector: Coords; structureIndex: number; builderPubkeyHex: string };
          if (upgradePayload.builderPubkeyHex && upgradePayload.builderPubkeyHex !== senderPubkey) {
            ctx.log.warn(` Upgrade pubkey mismatch: claimed ${upgradePayload.builderPubkeyHex.slice(0, 16)}... but envelope from ${senderPubkey.slice(0, 16)}...`);
            return;
          }
          if (!envelope.senderPeerId) { ctx.log.warn(' Missing senderPeerId for upgrade:request'); return; }
          await this.handleUpgradeRequest(
            upgradePayload, envelope.senderPeerId, senderPubkey, ctx,
          );
          break;
        }

        case 'craft:request': {
          const craftPayload = payload as unknown as CraftRequestPayload;
          if (craftPayload.crafterPubkeyHex && craftPayload.crafterPubkeyHex !== senderPubkey) {
            ctx.log.warn(` Crafter pubkey mismatch`);
            return;
          }
          if (!envelope.senderPeerId) { ctx.log.warn(' Missing senderPeerId for craft:request'); return; }
          await this.handleCraftRequest(
            craftPayload, envelope.senderPeerId, senderPubkey, ctx,
          );
          break;
        }

        case 'teleport:request': {
          const teleportPayload = payload as unknown as TeleportRequestPayload;
          if (teleportPayload.playerPubkeyHex && teleportPayload.playerPubkeyHex !== senderPubkey) {
            ctx.log.warn(` Teleport pubkey mismatch`);
            return;
          }
          if (!envelope.senderPeerId) { ctx.log.warn(' Missing senderPeerId for teleport:request'); return; }
          await this.handleTeleportRequest(
            teleportPayload, envelope.senderPeerId, senderPubkey, ctx,
          );
          break;
        }

        default:
          ctx.log.warn(` Unknown DM type: ${payload.type}`);
      }
    } catch (err) {
      ctx.log.error('Error handling DM', { error: String(err) });
    }
  }

  /**
   * Handle a peer disconnection event. Cancel pending builds/crafts and
   * refund resources.
   */
  handlePeerDisconnect(peerId: string, ctx: DmDispatchContext): void {
    const result = ctx.playerManager.handleDisconnect(peerId, ctx.currentTick);
    if (!result) return;

    const { pubkey, player } = result;

    // Publish disconnect to spectators
    if (ctx.spectator) {
      void ctx.spectator.playerDisconnected(pubkey, ctx.currentTick, player.nodesOwned.size);
    }

    // Cancel any pending builds for this player and refund resources
    for (const [nodeId, entry] of ctx.sectorManager.getBuildQueue()) {
      if (entry.builderPubkey === pubkey) {
        for (const [resource, amount] of Object.entries(entry.resourceCost)) {
          player.inventory[resource] = (player.inventory[resource] ?? 0) + amount;
        }
        ctx.sectorManager.getBuildQueue().delete(nodeId);
        ctx.log.info(` Cancelled build on ${nodeId} for disconnected player`);
      }
    }

    // Cancel pending crafts and refund inputs
    for (const [key, job] of ctx.tickProcessor.getCraftQueue()) {
      if (job.crafterPubkey === pubkey) {
        const recipe = CRAFTING_RECIPES.find((r: { id: string }) => r.id === job.recipeId);
        if (recipe) {
          for (const [resource, amount] of Object.entries(recipe.inputs)) {
            player.inventory[resource] = (player.inventory[resource] ?? 0) + amount;
          }
        }
        ctx.tickProcessor.getCraftQueue().delete(key);
        ctx.log.info(` Cancelled craft ${job.recipeId} for disconnected player`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Private handlers
  // -------------------------------------------------------------------------

  private async handleAllianceAccept(
    payload: AllianceAcceptPayload,
    senderPubkey: string,
    ctx: DmDispatchContext,
  ): Promise<void> {
    const accepter = senderPubkey;
    const proposer = payload.proposerPubkeyHex;

    if (!ctx.players.has(accepter) || !ctx.players.has(proposer)) {
      ctx.log.warn(' Alliance accept: one or both players not found');
      return;
    }

    const result = ctx.allianceManager.formAlliance(
      proposer, accepter, payload.allianceName, payload.terms, ctx.currentTick,
    );
    if (!result.success) {
      ctx.log.warn(` Alliance rejected: ${result.error}`);
      return;
    }

    const alliance = result.alliance!;

    // Record on ledger
    await ctx.recordLedgerEntry({
      type: 'drift:alliance',
      tick: ctx.currentTick,
      timestamp: Date.now(),
      data: {
        allianceId: alliance.id,
        name: alliance.name,
        members: alliance.members,
        terms: alliance.terms,
      },
      signature: '',
    });

    // Broadcast on game tag
    await ctx.node.broadcast([GAME_TAG], encodePayload({
      type: 'alliance:formed',
      allianceId: alliance.id,
      name: alliance.name,
      members: alliance.members,
      tick: ctx.currentTick,
    }));

    // Spectator event
    const sectorsCovered = new Set<string>();
    for (const member of alliance.members) {
      const player = ctx.players.get(member);
      if (player) {
        for (const s of player.sectorsExplored) sectorsCovered.add(s);
      }
    }
    await ctx.spectator.allianceFormed(
      alliance.name, alliance.members, sectorsCovered.size, ctx.currentTick,
    );

    ctx.log.info(` Alliance "${alliance.name}" formed: ${alliance.members.map(m => m.slice(0, 8)).join(', ')}`);
  }

  private async handleAllianceLeave(
    payload: AllianceLeavePayload,
    senderPubkey: string,
    ctx: DmDispatchContext,
  ): Promise<void> {
    const result = ctx.allianceManager.leaveAlliance(senderPubkey, payload.allianceName);
    if (!result) {
      ctx.log.warn(` Alliance leave: player not in "${payload.allianceName}"`);
      return;
    }

    const { alliance, dissolved } = result;
    if (dissolved) {
      ctx.log.info(` Alliance "${alliance.name}" dissolved (${senderPubkey.slice(0, 8)}... left)`);
    } else {
      ctx.log.info(` ${senderPubkey.slice(0, 8)}... left alliance "${alliance.name}"`);
    }

    // Record on ledger
    await ctx.recordLedgerEntry({
      type: 'drift:alliance',
      tick: ctx.currentTick,
      timestamp: Date.now(),
      data: {
        action: 'leave',
        allianceName: alliance.name,
        allianceId: alliance.id,
        leaver: senderPubkey,
        remainingMembers: alliance.members,
      },
      signature: '',
    });
  }

  private async handleResourceTransfer(
    payload: ResourceTransferPayload,
    senderPubkey: string,
    senderPeerId: string,
    ctx: DmDispatchContext,
  ): Promise<void> {
    const sender = ctx.players.get(senderPubkey);
    const recipient = ctx.players.get(payload.recipientPubkeyHex);

    if (!sender || !recipient) {
      await ctx.node.sendDirect(senderPeerId, encodePayload(
        createBuildRejected('', 'Sender or recipient not found'),
      ), senderPubkey);
      return;
    }

    // Check alliance or same-sector requirement
    const inAlliance = ctx.allianceManager.areAllied(senderPubkey, payload.recipientPubkeyHex);
    const inSameSector = [...sender.subscribedSectors].some(
      s => recipient.subscribedSectors.has(s),
    );

    if (!inAlliance && !inSameSector) {
      await ctx.node.sendDirect(senderPeerId, encodePayload(
        createBuildRejected('', 'Must be in same alliance or sector to transfer'),
      ), senderPubkey);
      return;
    }

    // Validate resource keys and transfer amounts
    const validResourceKeys = new Set<string>(RESOURCE_TYPES);
    for (const [resource, amount] of Object.entries(payload.resources)) {
      // Reject unknown resource keys to prevent prototype pollution
      if (!validResourceKeys.has(resource)) {
        await ctx.node.sendDirect(senderPeerId, encodePayload(
          createBuildRejected('', `Unknown resource type: ${resource}`),
        ), senderPubkey);
        return;
      }
      // Validate amounts are positive integers
      if (typeof amount !== 'number' || amount <= 0 || !Number.isInteger(amount)) {
        await ctx.node.sendDirect(senderPeerId, encodePayload(
          createBuildRejected('', `Invalid transfer amount for ${resource}`),
        ), senderPubkey);
        return;
      }
    }

    // Verify sender has sufficient resources
    for (const [resource, amount] of Object.entries(payload.resources)) {
      if ((sender.inventory[resource] ?? 0) < amount) {
        await ctx.node.sendDirect(senderPeerId, encodePayload(
          createBuildRejected('', `Insufficient ${resource}`),
        ), senderPubkey);
        return;
      }
    }

    // Execute transfer (capped at MAX_RESOURCE_BALANCE for recipient)
    for (const [resource, amount] of Object.entries(payload.resources)) {
      sender.inventory[resource] = (sender.inventory[resource] ?? 0) - amount;
      recipient.inventory[resource] = Math.min(
        MAX_RESOURCE_BALANCE,
        (recipient.inventory[resource] ?? 0) + amount,
      );
    }

    // Record on ledger
    await ctx.recordLedgerEntry({
      type: 'drift:transfer',
      tick: ctx.currentTick,
      timestamp: Date.now(),
      data: {
        sender: senderPubkey,
        recipient: payload.recipientPubkeyHex,
        resources: payload.resources,
      },
      signature: '',
    });

    // Track resource transfers for scoring
    ctx.scoreManager.incrementResourceTransfers(senderPubkey);

    // Publish spectator event
    await ctx.spectator.resourceTransferred(
      senderPubkey, payload.recipientPubkeyHex, payload.resources, ctx.currentTick,
    );

    ctx.log.info(` Resource transfer: ${senderPubkey.slice(0, 8)}... -> ${payload.recipientPubkeyHex.slice(0, 8)}...`);
  }

  private async handleChallengeSolution(
    payload: ChallengeSolutionPayload,
    senderPeerId: string,
    senderPubkey: string,
    ctx: DmDispatchContext,
  ): Promise<void> {
    const found = ctx.sectorManager.findNode(payload.nodeId);

    if (!found) {
      await ctx.node.sendDirect(
        senderPeerId,
        encodePayload(createBuildRejected(payload.nodeId, 'Node not found')),
        senderPubkey,
      );
      return;
    }

    // Already owned by someone -- reply with the current owner.
    if (found.node.owner !== null) {
      await ctx.node.sendDirect(
        senderPeerId,
        encodePayload(createAlreadyClaimed(payload.nodeId, found.node.owner)),
        senderPubkey,
      );
      return;
    }

    // The node should always have an active challenge when unclaimed.
    if (found.node.challenge === null) {
      await ctx.node.sendDirect(
        senderPeerId,
        encodePayload(
          createBuildRejected(payload.nodeId, 'No active challenge'),
        ),
        senderPubkey,
      );
      return;
    }

    const valid = verifyAnySolution(
      found.node.challenge,
      payload.solution.preimage,
      payload.solution.nonce,
    );

    if (!valid) {
      await ctx.node.sendDirect(
        senderPeerId,
        encodePayload(createBuildRejected(payload.nodeId, 'Invalid solution')),
        senderPubkey,
      );
      return;
    }

    // Accept the claim.
    const claimerPubkey = payload.solverPubkeyHex || senderPubkey;
    const challengeType = found.node.challenge.type ?? 'hash-preimage';
    ctx.sectorManager.claimNode(payload.nodeId, claimerPubkey);

    // Update the player's owned-nodes set.
    const player = ctx.players.get(claimerPubkey);
    if (player) {
      player.nodesOwned.add(payload.nodeId);
    }

    // Broadcast the claim event on the sector's pub/sub tag.
    const claimedEvent = createNodeClaimed(
      payload.nodeId,
      payload.sector,
      claimerPubkey,
      ctx.currentTick,
      challengeType,
    );
    const tag = sectorTag(payload.sector.x, payload.sector.y);
    await ctx.node.broadcast([tag], encodePayload(claimedEvent));

    // Persist the claim to the shared ledger.
    await ctx.recordLedgerEntry({
      type: 'drift:claim',
      tick: ctx.currentTick,
      timestamp: Date.now(),
      data: {
        nodeId: payload.nodeId,
        sector: payload.sector,
        owner: claimerPubkey,
        challengeType,
      },
      signature: '',
    });

    // Publish spectator event.
    const totalClaims = player?.nodesOwned.size ?? 1;
    await ctx.spectator.territoryClaimed(
      payload.sector,
      payload.nodeId,
      claimerPubkey,
      found.node.resource,
      ctx.currentTick,
      totalClaims,
    );

    ctx.log.info(
      ` Node ${payload.nodeId} claimed by ` +
        `${claimerPubkey.slice(0, 16)}...`,
    );
  }

  private async handleBuildRequest(
    payload: BuildRequestPayload,
    senderPeerId: string,
    senderPubkey: string,
    ctx: DmDispatchContext,
  ): Promise<void> {
    const builderPubkey = payload.builderPubkeyHex || senderPubkey;
    const player = ctx.players.get(builderPubkey);

    if (!player) {
      await ctx.node.sendDirect(
        senderPeerId,
        encodePayload(
          createBuildRejected(payload.nodeId, 'Player not found'),
        ),
        senderPubkey,
      );
      return;
    }

    // Determine structure type and costs
    const structureType = payload.structure || 'extractor';
    const cost = getBuildCost(structureType);

    // Enforce resource cost before attempting the build.
    for (const [resource, amount] of Object.entries(cost)) {
      if ((player.inventory[resource] ?? 0) < amount) {
        await ctx.node.sendDirect(
          senderPeerId,
          encodePayload(
            createBuildRejected(payload.nodeId, `Insufficient ${resource}`),
          ),
          senderPubkey,
        );
        return;
      }
    }

    // Attempt to enqueue the build.
    const error = ctx.sectorManager.startBuild(payload.nodeId, builderPubkey, structureType);
    if (error !== null) {
      await ctx.node.sendDirect(
        senderPeerId,
        encodePayload(createBuildRejected(payload.nodeId, error)),
        senderPubkey,
      );
      return;
    }

    // Deduct the resource cost only after a successful enqueue.
    for (const [resource, amount] of Object.entries(cost)) {
      player.inventory[resource] = (player.inventory[resource] ?? 0) - amount;
    }

    ctx.log.info(
      ` Build started on ${payload.nodeId} by ` +
        `${builderPubkey.slice(0, 16)}...`,
    );
  }

  private async handleUpgradeRequest(
    payload: { nodeId: string; sector: Coords; structureIndex: number; builderPubkeyHex: string },
    senderPeerId: string,
    senderPubkey: string,
    ctx: DmDispatchContext,
  ): Promise<void> {
    const builderPubkey = payload.builderPubkeyHex || senderPubkey;
    const player = ctx.players.get(builderPubkey);

    if (!player) {
      await ctx.node.sendDirect(senderPeerId, encodePayload(
        createBuildRejected(payload.nodeId, 'Player not found'),
      ), senderPubkey);
      return;
    }

    const result = ctx.sectorManager.startUpgrade(
      payload.nodeId, builderPubkey, payload.structureIndex,
    );

    if (result.error) {
      await ctx.node.sendDirect(senderPeerId, encodePayload(
        createBuildRejected(payload.nodeId, result.error),
      ), senderPubkey);
      return;
    }

    // Check and deduct resources
    const cost = result.cost!;
    for (const [resource, amount] of Object.entries(cost)) {
      if ((player.inventory[resource] ?? 0) < amount) {
        // Rollback: remove from build queue
        ctx.sectorManager.getBuildQueue().delete(payload.nodeId);
        await ctx.node.sendDirect(senderPeerId, encodePayload(
          createBuildRejected(payload.nodeId, `Insufficient ${resource} for upgrade`),
        ), senderPubkey);
        return;
      }
    }

    for (const [resource, amount] of Object.entries(cost)) {
      player.inventory[resource] = (player.inventory[resource] ?? 0) - amount;
    }

    ctx.log.info(
      ` Upgrade started on ${payload.nodeId}[${payload.structureIndex}] by ${builderPubkey.slice(0, 16)}...`,
    );
  }

  private async handleCraftRequest(
    payload: CraftRequestPayload,
    senderPeerId: string,
    senderPubkey: string,
    ctx: DmDispatchContext,
  ): Promise<void> {
    const crafterPubkey = payload.crafterPubkeyHex || senderPubkey;

    const error = ctx.tickProcessor.startCraft(
      payload.recipeId,
      payload.nodeId,
      `${payload.sector.x},${payload.sector.y}`,
      crafterPubkey,
    );

    if (error !== null) {
      await ctx.node.sendDirect(
        senderPeerId,
        encodePayload(createCraftRejected(payload.recipeId, error)),
        senderPubkey,
      );
      return;
    }

    ctx.log.info(
      ` Craft started: ${payload.recipeId} at ${payload.nodeId} ` +
        `by ${crafterPubkey.slice(0, 16)}...`,
    );
  }

  private handleSectorEnter(sector: Coords, playerPubkey: string, ctx: DmDispatchContext): void {
    const key = `${sector.x},${sector.y}`;
    const sectorState = ctx.sectorManager.getSector(sector);

    const result = ctx.playerManager.trySectorEnter(
      playerPubkey, key, sectorState !== null && sectorState !== undefined, ctx.currentTick,
    );

    if (!result.allowed) return;

    // Notify spectators of first-time sector discovery.
    if (result.isFirstVisit && ctx.spectator && sectorState) {
      void ctx.spectator.sectorDiscovered(
        sector,
        playerPubkey,
        sectorState.terrain,
        ctx.currentTick,
        ctx.sectorManager.getMaterialisedCount(),
      );
    }

    // Track first-sector-entrant for exploration scoring (+2 bonus).
    ctx.scoreManager.recordSectorEntry(playerPubkey, key);

    // Ensure the host is subscribed to this sector tag so it can broadcast.
    const tag = sectorTag(sector.x, sector.y);
    ctx.node.subscribe(tag);

    // Send the current sector state immediately.
    void this.broadcastSectorState(sector, ctx);
  }

  private async handleTeleportRequest(
    payload: TeleportRequestPayload,
    senderPeerId: string,
    senderPubkey: string,
    ctx: DmDispatchContext,
  ): Promise<void> {
    // Cooldown check
    const lastTeleport = this.teleportCooldowns.get(senderPubkey) ?? 0;
    if (Date.now() - lastTeleport < TELEPORT_COOLDOWN_MS) {
      await ctx.node.sendDirect(senderPeerId, encodePayload(
        createTeleportRejected('Teleport on cooldown'),
      ), senderPubkey);
      return;
    }

    // Player must be in the source sector
    const player = ctx.players.get(senderPubkey);
    if (!player) {
      await ctx.node.sendDirect(senderPeerId, encodePayload(
        createTeleportRejected('Player not found'),
      ), senderPubkey);
      return;
    }

    const fromKey = `${payload.fromSector.x},${payload.fromSector.y}`;
    if (!player.subscribedSectors.has(fromKey)) {
      await ctx.node.sendDirect(senderPeerId, encodePayload(
        createTeleportRejected('Not in source sector'),
      ), senderPubkey);
      return;
    }

    // Validate the teleporter pair
    const isAllied = (owner: string) => ctx.allianceManager.areAllied(senderPubkey, owner);
    const result = ctx.sectorManager.validateTeleport(
      payload.fromNodeId, payload.toNodeId, senderPubkey, isAllied,
    );

    if (!result.valid) {
      await ctx.node.sendDirect(senderPeerId, encodePayload(
        createTeleportRejected(result.error!),
      ), senderPubkey);
      return;
    }

    // Execute the teleport: move player to destination sector
    const toKey = `${payload.toSector.x},${payload.toSector.y}`;

    // Register the sector entry via PlayerManager
    const enterResult = ctx.playerManager.trySectorEnter(
      senderPubkey, toKey, true, ctx.currentTick,
    );

    if (!enterResult.allowed) {
      await ctx.node.sendDirect(senderPeerId, encodePayload(
        createTeleportRejected('Cannot enter destination sector'),
      ), senderPubkey);
      return;
    }

    // Record cooldown
    this.teleportCooldowns.set(senderPubkey, Date.now());

    // Track first-sector-entrant scoring
    ctx.scoreManager.recordSectorEntry(senderPubkey, toKey);

    // Ensure the host is subscribed to the destination sector tag
    const destTag = sectorTag(payload.toSector.x, payload.toSector.y);
    ctx.node.subscribe(destTag);

    // Send success response
    await ctx.node.sendDirect(senderPeerId, encodePayload(
      createTeleportSuccess(payload.fromSector, payload.toSector),
    ), senderPubkey);

    // Broadcast the destination sector state
    void this.broadcastSectorState(payload.toSector, ctx);

    // Spectator event
    await ctx.spectator.teleportUsed(
      senderPubkey, payload.fromSector, payload.toSector, ctx.currentTick,
    );

    ctx.log.info(
      ` Teleport: ${senderPubkey.slice(0, 8)}... from (${payload.fromSector.x},${payload.fromSector.y}) to (${payload.toSector.x},${payload.toSector.y})`,
    );
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /** Broadcast the current state of a sector on its dedicated pub/sub tag. */
  private async broadcastSectorState(coords: Coords, ctx: DmDispatchContext): Promise<void> {
    const sector = ctx.sectorManager.getSector(coords);
    if (!sector) return;

    const payload = {
      type: 'sector:state' as const,
      sector: coords,
      tick: ctx.currentTick,
      nodes: sector.nodes,
      terrain: sector.terrain,
      adjacentSectors: sector.adjacentSectors,
    };

    const tag = sectorTag(coords.x, coords.y);
    await ctx.node.broadcast([tag], encodePayload(payload));
  }
}
