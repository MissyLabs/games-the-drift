/**
 * TickResultHandler -- processes the result of each tick and dispatches
 * notifications, ledger entries, spectator events, and state broadcasts.
 *
 * Extracted from DriftHost.processTickInner() to reduce the size of
 * drift-host.ts and improve testability.
 */

import type { MagicNode } from 'leyline';
import type {
  Coords,
  PlayerState,
  Alliance,
  LedgerEntry,
} from '../shared/types.js';
import type { TickResult } from './tick-processor.js';
import type { SectorManager } from './sector-manager.js';
import type { AllianceManager } from './alliance-manager.js';
import type { ScoreManager } from './score-manager.js';
import type { SpectatorPublisher } from './spectator-publisher.js';
import type { StatePersistence } from './state-persistence.js';
import type { TickProcessor } from './tick-processor.js';
import type { PlayerManager } from './player-manager.js';
import type { Logger } from '../shared/logger.js';
import {
  sectorTag,
} from '../shared/constants.js';
import {
  encodePayload,
  createResourceProduced,
  createBuildComplete,
  createCraftComplete,
} from '../shared/messages.js';
import { generateChallenge } from './world-generator.js';

/**
 * Context object containing all subsystems the tick result handler needs.
 * Passed in each call to avoid storing mutable references.
 */
export interface TickResultContext {
  node: MagicNode;
  players: Map<string, PlayerState>;
  sectorManager: SectorManager;
  allianceManager: AllianceManager;
  scoreManager: ScoreManager;
  spectator: SpectatorPublisher;
  persistence: StatePersistence;
  tickProcessor: TickProcessor;
  playerManager: PlayerManager;
  log: Logger;
  seed: string;
  currentTick: number;
  getPlayerAlliances: (pubkey: string) => Alliance[];
  countActiveBotsInSector: (sectorKey: string) => number;
  recordLedgerEntry: (entry: LedgerEntry) => Promise<void>;
}

/**
 * Processes a {@link TickResult} by dispatching resource notifications, decay
 * events, build completions, craft completions, sector state broadcasts,
 * sector events, alliance expiry, and periodic overviews/leaderboards.
 */
export class TickResultHandler {
  /**
   * Process a full tick result.  This replaces the inline processing that was
   * previously in DriftHost.processTickInner().
   */
  async handleTickResult(
    result: TickResult,
    ctx: TickResultContext,
  ): Promise<void> {
    await this.handleResourceIncome(result, ctx);
    await this.handleDecayedNodes(result, ctx);
    await this.handleCompletedBuilds(result, ctx);
    await this.handleCompletedCrafts(result, ctx);
    await this.broadcastActiveSectorStates(ctx);
    await this.handleSectorEvents(result, ctx);
    this.handleAllianceExpiry(ctx);
    await this.handlePeriodicTasks(ctx);
    this.handleLongSessionCleanup(ctx);
  }

  // ---------------------------------------------------------------------------
  // Resource income notifications
  // ---------------------------------------------------------------------------

  private async handleResourceIncome(
    result: TickResult,
    ctx: TickResultContext,
  ): Promise<void> {
    for (const [pubkey, production] of result.resourcesProduced) {
      const player = ctx.players.get(pubkey);
      if (!player) continue;

      const resourceMsg = createResourceProduced(
        ctx.currentTick,
        production.resources,
        production.details,
      );

      await ctx.node
        .sendDirect(player.peerId, encodePayload(resourceMsg), pubkey)
        .catch(() =>
          ctx.log.error(
            `Failed to send resource DM to ${pubkey.slice(0, 16)}...`,
          ),
        );
    }
  }

  // ---------------------------------------------------------------------------
  // Decay events
  // ---------------------------------------------------------------------------

  private async handleDecayedNodes(
    result: TickResult,
    ctx: TickResultContext,
  ): Promise<void> {
    for (const decay of result.decayedNodes) {
      await ctx.recordLedgerEntry({
        type: 'drift:decay',
        tick: ctx.currentTick,
        timestamp: Date.now(),
        data: {
          nodeId: decay.nodeId,
          sectorKey: decay.sectorKey,
          previousOwner: decay.owner,
        },
        signature: '',
      });

      // Generate a fresh challenge now that the node is unclaimed.
      const found = ctx.sectorManager.findNode(decay.nodeId);
      if (found && found.node.challenge === null) {
        const activeBots = ctx.countActiveBotsInSector(decay.sectorKey);
        const teleporterCount = ctx.sectorManager.countTeleportersInSector(decay.sectorKey);
        found.node.challenge = generateChallenge(
          ctx.seed,
          decay.nodeId,
          ctx.currentTick,
          activeBots,
          teleporterCount,
        );
      }

      // Remove the node from the former owner's tracked set.
      const player = ctx.players.get(decay.owner);
      if (player) {
        player.nodesOwned.delete(decay.nodeId);
      }

      const [sx, sy] = decay.sectorKey.split(',').map(Number) as [number, number];
      await ctx.spectator.decayEvent(
        decay.nodeId,
        { x: sx, y: sy },
        decay.owner,
        ctx.currentTick,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Completed builds and upgrades
  // ---------------------------------------------------------------------------

  private async handleCompletedBuilds(
    result: TickResult,
    ctx: TickResultContext,
  ): Promise<void> {
    for (const build of result.completedBuilds) {
      const [sx, sy] = build.sectorKey.split(',').map(Number) as [number, number];
      const coords: Coords = { x: sx, y: sy };
      const level = build.isUpgrade ? (build.newLevel ?? 2) : 1;

      // Broadcast on the sector tag.
      const completeEvent = createBuildComplete(
        build.nodeId,
        coords,
        build.structureType,
        level,
        build.builder,
        ctx.currentTick,
      );
      const tag = sectorTag(sx, sy);
      await ctx.node
        .broadcast([tag], encodePayload(completeEvent))
        .catch(() => ctx.log.error('build:complete broadcast failed'));

      // Persist the build record.
      await ctx.recordLedgerEntry({
        type: 'drift:build',
        tick: ctx.currentTick,
        timestamp: Date.now(),
        data: {
          nodeId: build.nodeId,
          sector: coords,
          structure: build.structureType,
          builder: build.builder,
          level,
          isUpgrade: build.isUpgrade ?? false,
        },
        signature: '',
      });

      // Track co-builds: increment if an ally is in the same sector
      const builderAlliances = ctx.getPlayerAlliances(build.builder);
      if (builderAlliances.length > 0) {
        const alliedInSector = [...ctx.players.entries()].some(([pubkey, p]) => {
          if (pubkey === build.builder) return false;
          if (!p.subscribedSectors.has(build.sectorKey)) return false;
          return builderAlliances.some(a => a.members.includes(pubkey));
        });
        if (alliedInSector) {
          ctx.scoreManager.incrementCoBuilds(build.builder);
        }
      }

      if (build.isUpgrade) {
        await ctx.spectator.upgradeCompleted(
          coords, build.nodeId, build.structureType, level,
          build.builder, ctx.currentTick,
        );
      } else {
        await ctx.spectator.structureBuilt(
          coords, build.nodeId, build.structureType, level,
          build.builder, ctx.currentTick,
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Completed crafts
  // ---------------------------------------------------------------------------

  private async handleCompletedCrafts(
    result: TickResult,
    ctx: TickResultContext,
  ): Promise<void> {
    for (const { job, recipe } of result.completedCrafts) {
      const [sx, sy] = job.sectorKey.split(',').map(Number) as [number, number];
      const coords: Coords = { x: sx, y: sy };
      const tag = sectorTag(sx, sy);

      const craftEvent = createCraftComplete(
        recipe.id, job.nodeId, coords, job.crafterPubkey, recipe.outputs, ctx.currentTick,
      );
      await ctx.node.broadcast([tag], encodePayload(craftEvent)).catch(() =>
        ctx.log.error('craft:complete broadcast failed'),
      );

      // Notify crafter via DM
      const player = ctx.players.get(job.crafterPubkey);
      if (player) {
        await ctx.node.sendDirect(
          player.peerId, encodePayload(craftEvent), job.crafterPubkey,
        ).catch(() =>
          ctx.log.error(`Failed to send craft DM to ${job.crafterPubkey.slice(0, 16)}...`),
        );
      }

      // Record to ledger
      await ctx.recordLedgerEntry({
        type: 'drift:build',
        tick: ctx.currentTick,
        timestamp: Date.now(),
        data: {
          action: 'craft',
          recipeId: recipe.id,
          nodeId: job.nodeId,
          sector: coords,
          crafter: job.crafterPubkey,
          outputs: recipe.outputs,
        },
        signature: '',
      });

      // Spectator feed
      await ctx.spectator.craftCompleted(
        coords, job.nodeId, recipe.id, recipe.name,
        job.crafterPubkey, recipe.outputs, ctx.currentTick,
      );

      ctx.log.info(` Craft complete: ${recipe.name} by ${job.crafterPubkey.slice(0, 16)}...`);
    }
  }

  // ---------------------------------------------------------------------------
  // Sector state re-broadcast
  // ---------------------------------------------------------------------------

  private async broadcastActiveSectorStates(
    ctx: TickResultContext,
  ): Promise<void> {
    const activeSectors = new Set<string>();
    for (const player of ctx.players.values()) {
      for (const key of player.subscribedSectors) {
        activeSectors.add(key);
      }
    }
    for (const key of activeSectors) {
      const [x, y] = key.split(',').map(Number) as [number, number];
      const sector = ctx.sectorManager.getSector({ x, y });
      if (!sector) continue;

      const tag = sectorTag(x, y);
      await ctx.node.broadcast([tag], encodePayload({
        type: 'sector:state',
        sector: { x, y },
        nodes: sector.nodes,
        terrain: sector.terrain,
        activeEvent: sector.activeEvent ?? null,
        tick: ctx.currentTick,
      })).catch(() => ctx.log.error(`sector:state broadcast failed for ${key}`));
    }
  }

  // ---------------------------------------------------------------------------
  // Sector events
  // ---------------------------------------------------------------------------

  private async handleSectorEvents(
    result: TickResult,
    ctx: TickResultContext,
  ): Promise<void> {
    for (const { sectorKey, event } of result.sectorEvents) {
      const [sx, sy] = sectorKey.split(',').map(Number);
      const tag = sectorTag(sx, sy);
      await ctx.node.broadcast([tag], encodePayload({
        type: 'sector:event',
        sector: { x: sx, y: sy },
        event,
        tick: ctx.currentTick,
      }));
      ctx.log.info(` Sector event: ${event.type} in sector ${sectorKey}`);

      await ctx.spectator.sectorEvent(
        { x: sx, y: sy },
        event.type,
        (event.data.description as string) ?? event.type,
        ctx.currentTick,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Alliance expiry
  // ---------------------------------------------------------------------------

  private handleAllianceExpiry(ctx: TickResultContext): void {
    const expired = ctx.allianceManager.expireAlliances(ctx.currentTick);
    for (const name of expired) {
      ctx.log.info(` Alliance "${name}" expired at tick ${ctx.currentTick}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Periodic tasks (every 5 ticks: overview, leaderboard, save)
  // ---------------------------------------------------------------------------

  private async handlePeriodicTasks(ctx: TickResultContext): Promise<void> {
    if (ctx.currentTick % 5 !== 0) return;

    // Map overview
    const topExplorers: Array<{
      peerId: string;
      nodesClaimed: number;
      sectorsExplored: number;
      structuresBuilt: number;
    }> = [];

    for (const [pubkey, player] of ctx.players) {
      const owned = ctx.sectorManager.getOwnedNodes(pubkey);
      let structuresBuilt = 0;
      for (const { node } of owned) {
        structuresBuilt += node.structures.filter(s => s.buildProgress >= 100).length;
      }
      topExplorers.push({
        peerId: pubkey,
        nodesClaimed: owned.length,
        sectorsExplored: player.sectorsExplored.size,
        structuresBuilt,
      });
    }
    topExplorers.sort((a, b) => b.nodesClaimed - a.nodesClaimed);

    const exploredCount = ctx.playerManager.getExploredSectorCount();
    let claimedNodes = 0;
    for (const sector of ctx.sectorManager.getAllSectors().values()) {
      claimedNodes += sector.nodes.filter(n => n.owner !== null).length;
    }

    await ctx.spectator.mapOverview(
      ctx.currentTick,
      exploredCount,
      claimedNodes,
      ctx.allianceManager.size,
      topExplorers.slice(0, 10),
    );

    // Leaderboard
    const leaderboard: Array<{
      pubkeyHex: string;
      overall: number;
      territory: number;
      exploration: number;
      cooperation: number;
      nodesOwned: number;
      structuresBuilt: number;
    }> = [];

    for (const [pubkey] of ctx.players) {
      const player = ctx.players.get(pubkey);
      if (!player) continue;

      const score = ctx.scoreManager.computeScore(
        pubkey, player, ctx.sectorManager, ctx.getPlayerAlliances,
      );
      if (!score) continue;

      const owned = ctx.sectorManager.getOwnedNodes(pubkey);
      let structuresBuilt = 0;
      for (const { node } of owned) {
        structuresBuilt += node.structures.filter(s => s.buildProgress >= 100).length;
      }

      leaderboard.push({
        pubkeyHex: pubkey,
        overall: score.overall,
        territory: score.territory,
        exploration: score.exploration,
        cooperation: score.cooperation,
        nodesOwned: owned.length,
        structuresBuilt,
      });
    }
    leaderboard.sort((a, b) => b.overall - a.overall);

    await ctx.spectator.leaderboardUpdate(
      ctx.currentTick,
      leaderboard.slice(0, 20),
    );

    // Save state
    await ctx.persistence.save(
      ctx.seed,
      ctx.currentTick,
      ctx.sectorManager.getAllSectors(),
      ctx.players,
      ctx.allianceManager.getAll(),
      ctx.sectorManager.getBuildQueue(),
      ctx.tickProcessor.getCraftQueue(),
      ctx.scoreManager.getCoBuildsMap(),
      ctx.scoreManager.getResourceTransfersMap(),
      ctx.scoreManager.getFirstSectorVisitors(),
      ctx.scoreManager.getSectorFirstEntrant(),
    );
  }

  // ---------------------------------------------------------------------------
  // Long-session cleanup (every 50 ticks)
  // ---------------------------------------------------------------------------

  private handleLongSessionCleanup(ctx: TickResultContext): void {
    if (ctx.currentTick % 50 !== 0) return;

    let cleaned = ctx.playerManager.cleanupStaleMaps();
    cleaned += ctx.scoreManager.cleanup(ctx.players);

    if (cleaned > 0) {
      ctx.log.info(` Long-session cleanup: pruned ${cleaned} stale map entries`);
    }
  }
}
