/**
 * SpectatorPublisher -- publishes spectator events to the `game:drift/spectate`
 * tag via MagicNode's broadcast method.
 *
 * All methods silently swallow network errors so that a failed spectator
 * publish never disrupts core game logic.
 */

import type { MagicNode } from 'leyline';
import type { Coords, StructureType, PlayerScore, ResourceInventory } from '../shared/types.js';
import { SPECTATE_TAG } from '../shared/constants.js';
import { encodePayload } from '../shared/messages.js';
import { Logger } from '../shared/logger.js';

/**
 * Publishes structured spectator events to the `game:drift/spectate` pub/sub
 * tag.  Consumers (dashboards, replays, observers) can subscribe to that tag
 * to receive a live feed of notable in-game events without participating in
 * the game itself.
 */
export class SpectatorPublisher {
  private readonly log = new Logger({ component: 'Spectator' });
  private _onEvent: ((event: Record<string, unknown>) => void) | null = null;
  constructor(private node: MagicNode) {}

  /**
   * Register a callback that is invoked for every published event.
   * Used by the embedded spectator web server to relay events to browsers.
   */
  setOnEvent(cb: ((event: Record<string, unknown>) => void) | null): void {
    this._onEvent = cb;
  }

  /**
   * Encode `event` as UTF-8 JSON and broadcast it on {@link SPECTATE_TAG}.
   * Any thrown errors are caught and logged so callers are never interrupted.
   *
   * @param event - Arbitrary spectator event record.
   */
  private async publish(event: Record<string, unknown>): Promise<void> {
    try {
      await this.node.broadcast([SPECTATE_TAG], encodePayload(event));
    } catch (err) {
      this.log.error('Failed to publish event', { error: String(err) });
    }
    // Relay to embedded web server if configured.
    if (this._onEvent) {
      try { this._onEvent(event); } catch { /* ignore */ }
    }
  }

  /**
   * Publish a `territory:claimed` event when a player successfully solves a
   * challenge and claims a node.
   *
   * @param sector - Grid coordinates of the sector containing the node.
   * @param nodeId - Identifier of the claimed node.
   * @param claimedBy - Hex-encoded public key of the claiming player.
   * @param resource - Resource type produced by the node.
   * @param tick - Tick number at which the claim was confirmed.
   * @param totalClaimsBy - Total number of nodes the player now owns.
   */
  async territoryClaimed(
    sector: Coords,
    nodeId: string,
    claimedBy: string,
    resource: string,
    tick: number,
    totalClaimsBy: number,
  ): Promise<void> {
    await this.publish({
      event: 'territory:claimed',
      sector,
      nodeId,
      claimedBy,
      resource,
      tick,
      totalClaimsBy,
    });
  }

  /**
   * Publish a `structure:built` event when a build job completes on a node.
   *
   * @param sector - Grid coordinates of the sector containing the node.
   * @param nodeId - Identifier of the node on which the structure was built.
   * @param structure - Type of structure that was completed.
   * @param level - Level of the completed structure.
   * @param builtBy - Hex-encoded public key of the player who initiated the build.
   * @param tick - Tick number at which the build completed.
   */
  async structureBuilt(
    sector: Coords,
    nodeId: string,
    structure: StructureType,
    level: number,
    builtBy: string,
    tick: number,
  ): Promise<void> {
    await this.publish({
      event: 'structure:built',
      sector,
      nodeId,
      structure,
      level,
      builtBy,
      tick,
    });
  }

  /**
   * Publish an `alliance:formed` event when two or more players successfully
   * complete an alliance negotiation.
   *
   * @param allianceName - Human-readable name agreed upon by the alliance members.
   * @param members - Hex-encoded public keys of all alliance members.
   * @param sectorsCovered - Number of distinct sectors the alliance collectively controls.
   * @param tick - Tick number at which the alliance was finalised.
   */
  async allianceFormed(
    allianceName: string,
    members: string[],
    sectorsCovered: number,
    tick: number,
  ): Promise<void> {
    await this.publish({
      event: 'alliance:formed',
      allianceName,
      members,
      sectorsCovered,
      tick,
    });
  }

  /**
   * Publish a `map:overview` event summarising the current game state.
   * Intended to be called periodically (e.g. once per tick) so spectators can
   * maintain an up-to-date world picture without replaying all prior events.
   *
   * @param tick - Current tick number.
   * @param exploredSectors - Number of sectors visited by at least one player.
   * @param totalNodesClaimed - Total nodes claimed across the entire grid.
   * @param activeAlliances - Number of currently active alliances.
   * @param topExplorers - Leaderboard of top players by exploration and territory.
   */
  async mapOverview(
    tick: number,
    exploredSectors: number,
    totalNodesClaimed: number,
    activeAlliances: number,
    topExplorers: Array<{
      peerId: string;
      nodesClaimed: number;
      sectorsExplored: number;
      structuresBuilt: number;
    }>,
  ): Promise<void> {
    await this.publish({
      event: 'map:overview',
      tick,
      exploredSectors,
      totalNodesClaimed,
      activeAlliances,
      topExplorers,
    });
  }

  /**
   * Publish a `player:joined` event when a new player is admitted to the game.
   *
   * @param pubkeyHex - Hex-encoded Ed25519 public key of the joining player.
   * @param tick - Tick number at which the player joined.
   */
  async playerJoined(pubkeyHex: string, tick: number): Promise<void> {
    await this.publish({ event: 'player:joined', pubkeyHex, tick });
  }

  /**
   * Publish a `player:left` event when a player disconnects or explicitly
   * leaves the game.
   *
   * @param pubkeyHex - Hex-encoded Ed25519 public key of the departing player.
   * @param tick - Tick number at which the player left.
   * @param scores - Final computed scores for the departing player.
   */
  async playerLeft(
    pubkeyHex: string,
    tick: number,
    scores: PlayerScore,
  ): Promise<void> {
    await this.publish({ event: 'player:left', pubkeyHex, tick, scores });
  }

  /**
   * Publish a `structure:decayed` event when a node's structures are destroyed
   * because the owner has been absent for more than {@link DECAY_THRESHOLD} ticks.
   *
   * @param nodeId - Identifier of the node whose structures decayed.
   * @param sector - Grid coordinates of the sector containing the node.
   * @param previousOwner - Hex-encoded public key of the former node owner.
   * @param tick - Tick number at which the decay was applied.
   */
  async decayEvent(
    nodeId: string,
    sector: Coords,
    previousOwner: string,
    tick: number,
  ): Promise<void> {
    await this.publish({ event: 'structure:decayed', nodeId, sector, previousOwner, tick });
  }

  /**
   * Publish a `leaderboard:update` event with scored player rankings.
   * Includes overall, territory, exploration, and cooperation sub-scores.
   */
  async leaderboardUpdate(
    tick: number,
    leaderboard: Array<{
      pubkeyHex: string;
      overall: number;
      territory: number;
      exploration: number;
      cooperation: number;
      nodesOwned: number;
      structuresBuilt: number;
    }>,
  ): Promise<void> {
    await this.publish({
      event: 'leaderboard:update',
      tick,
      leaderboard,
    });
  }

  /**
   * Publish a `sector:event` spectator event for storms, windfalls, etc.
   */
  async sectorEvent(
    sector: Coords,
    eventType: string,
    description: string,
    tick: number,
  ): Promise<void> {
    await this.publish({
      event: 'sector:event',
      sector,
      eventType,
      description,
      tick,
    });
  }

  /**
   * Publish a `game:started` event when the game transitions from lobby to active.
   *
   * @param seed - Hex-encoded world seed.
   * @param gridSize - Side length of the sector grid.
   * @param tickInterval - Milliseconds between ticks.
   * @param tick - Current tick number (usually 0).
   */
  async gameStarted(
    seed: string,
    gridSize: number,
    tickInterval: number,
    tick: number,
  ): Promise<void> {
    await this.publish({
      event: 'game:started',
      seed: seed.slice(0, 16) + '...', // Truncated for display
      gridSize,
      tickInterval,
      tick,
    });
  }

  /**
   * Publish a `game:stopped` event when the game ends.
   *
   * @param tick - Final tick number.
   * @param playerCount - Number of players who participated.
   * @param totalClaims - Total nodes claimed during the session.
   */
  async gameStopped(
    tick: number,
    playerCount: number,
    totalClaims: number,
  ): Promise<void> {
    await this.publish({
      event: 'game:stopped',
      tick,
      playerCount,
      totalClaims,
    });
  }

  /**
   * Publish a `player:reconnected` event when a previously disconnected player
   * rejoins the game.
   *
   * @param pubkeyHex - Hex-encoded public key of the reconnecting player.
   * @param tick - Tick number at which the reconnection occurred.
   * @param nodesOwned - Number of nodes the player still owns.
   */
  async playerReconnected(
    pubkeyHex: string,
    tick: number,
    nodesOwned: number,
  ): Promise<void> {
    await this.publish({
      event: 'player:reconnected',
      pubkeyHex,
      tick,
      nodesOwned,
    });
  }

  /**
   * Publish a `resource:transferred` event when a player transfers resources
   * to another player.
   *
   * @param sender - Hex-encoded public key of the sender.
   * @param recipient - Hex-encoded public key of the recipient.
   * @param resources - Resources transferred.
   * @param tick - Tick at which the transfer occurred.
   */
  async resourceTransferred(
    sender: string,
    recipient: string,
    resources: Record<string, number>,
    tick: number,
  ): Promise<void> {
    await this.publish({
      event: 'resource:transferred',
      sender,
      recipient,
      resources,
      tick,
    });
  }

  /**
   * Publish a `craft:completed` event when a crafting operation finishes.
   */
  async craftCompleted(
    sector: Coords,
    nodeId: string,
    recipeId: string,
    recipeName: string,
    craftedBy: string,
    outputs: ResourceInventory,
    tick: number,
  ): Promise<void> {
    await this.publish({
      event: 'craft:completed',
      sector,
      nodeId,
      recipeId,
      recipeName,
      craftedBy,
      outputs,
      tick,
    });
  }

  /**
   * Publish a `player:disconnected` event when a player unexpectedly drops.
   */
  async playerDisconnected(
    pubkeyHex: string,
    tick: number,
    nodesOwned: number,
  ): Promise<void> {
    await this.publish({
      event: 'player:disconnected',
      pubkeyHex,
      tick,
      nodesOwned,
    });
  }

  /**
   * Publish an `upgrade:completed` event when a structure is upgraded to a new level.
   */
  async upgradeCompleted(
    sector: Coords,
    nodeId: string,
    structure: StructureType,
    newLevel: number,
    upgradedBy: string,
    tick: number,
  ): Promise<void> {
    await this.publish({
      event: 'upgrade:completed',
      sector,
      nodeId,
      structure,
      newLevel,
      upgradedBy,
      tick,
    });
  }

  /**
   * Publish a `teleport:used` event when a player uses a teleporter to
   * fast-travel between sectors.
   */
  async teleportUsed(
    playerPubkey: string,
    fromSector: Coords,
    toSector: Coords,
    tick: number,
  ): Promise<void> {
    await this.publish({
      event: 'teleport:used',
      playerPubkey,
      fromSector,
      toSector,
      tick,
    });
  }

  /**
   * Publish a `sector:discovered` event when a player enters a sector for the
   * first time, especially notable for sectors beyond the initial grid.
   */
  async sectorDiscovered(
    sector: Coords,
    discoveredBy: string,
    terrain: string,
    tick: number,
    totalSectorsMaterialised: number,
  ): Promise<void> {
    await this.publish({
      event: 'sector:discovered',
      sector,
      discoveredBy,
      terrain,
      tick,
      totalSectorsMaterialised,
    });
  }
}
