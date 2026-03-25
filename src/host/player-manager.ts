/**
 * Player Manager
 *
 * Extracted from DriftHost to isolate player state management:
 * join/leave lifecycle, rate limiting, sector enter, and cleanup.
 */

import type { PlayerState, Coords } from '../shared/types.js';
import {
  JOIN_COOLDOWN_MS,
  SECTOR_ENTER_COOLDOWN_MS,
  MAX_PLAYERS_PER_SECTOR,
} from '../shared/constants.js';
import { Logger } from '../shared/logger.js';

/** Result of a player join attempt. */
export interface JoinResult {
  action: 'new' | 'reconnect' | 'rate-limited';
  player?: PlayerState;
}

/** Result of a sector enter attempt. */
export interface SectorEnterResult {
  allowed: boolean;
  reason?: 'rate-limited' | 'out-of-bounds' | 'overcrowded' | 'unknown-player';
  isFirstVisit?: boolean;
}

/**
 * Manages the player registry: join, leave, disconnect, sector enter,
 * and rate-limiting maps.
 */
export class PlayerManager {
  private readonly players: Map<string, PlayerState>;
  private readonly log: Logger;

  /** Last player:join timestamp per pubkey. */
  private readonly lastJoinTime: Map<string, number> = new Map();

  /** Last sector:enter timestamp per pubkey. */
  private readonly lastSectorEnterTime: Map<string, number> = new Map();

  constructor(players?: Map<string, PlayerState>, log?: Logger) {
    this.players = players ?? new Map();
    this.log = log ?? new Logger({ component: 'PlayerManager' });
  }

  // -------------------------------------------------------------------------
  // Player registry
  // -------------------------------------------------------------------------

  /** Get the underlying players map. */
  getPlayers(): Map<string, PlayerState> {
    return this.players;
  }

  /** Get a player by pubkey. */
  get(pubkey: string): PlayerState | undefined {
    return this.players.get(pubkey);
  }

  /** Check if a player is registered. */
  has(pubkey: string): boolean {
    return this.players.has(pubkey);
  }

  /** Number of registered players. */
  get size(): number {
    return this.players.size;
  }

  // -------------------------------------------------------------------------
  // Join / Leave
  // -------------------------------------------------------------------------

  /**
   * Attempt to register or reconnect a player.
   *
   * Returns the action taken:
   * - `'new'`: fresh player registered
   * - `'reconnect'`: existing player's peerId updated
   * - `'rate-limited'`: join rejected due to rate limit
   */
  tryJoin(pubkey: string, peerId: string, currentTick: number): JoinResult {
    const now = Date.now();
    const lastJoin = this.lastJoinTime.get(pubkey) ?? 0;
    if (now - lastJoin < JOIN_COOLDOWN_MS) {
      this.log.warn(`Join rate limited for ${pubkey.slice(0, 16)}...`);
      return { action: 'rate-limited' };
    }
    this.lastJoinTime.set(pubkey, now);

    // Reconnect existing player
    if (this.players.has(pubkey)) {
      const existing = this.players.get(pubkey)!;
      existing.peerId = peerId;
      existing.lastSeenTick = currentTick;
      this.log.info(
        `Player reconnected: ${pubkey.slice(0, 16)}...`,
        { inventory: existing.inventory, nodes: existing.nodesOwned.size },
      );
      return { action: 'reconnect', player: existing };
    }

    // New player
    const player: PlayerState = {
      pubkeyHex: pubkey,
      peerId,
      inventory: { CRYSTAL: 0 },
      subscribedSectors: new Set<string>(),
      lastSeenTick: currentTick,
      joinedTick: currentTick,
      sectorsExplored: new Set<string>(),
      nodesOwned: new Set<string>(),
    };

    this.players.set(pubkey, player);
    this.log.info(
      `Player joined: ${pubkey.slice(0, 16)}... (${this.players.size} total)`,
    );
    return { action: 'new', player };
  }

  /**
   * Mark a player as leaving. Clears subscribed sectors so decay kicks in.
   * Does NOT remove from map so session summary can be written.
   */
  markLeaving(pubkey: string): PlayerState | undefined {
    const player = this.players.get(pubkey);
    if (!player) return undefined;

    player.subscribedSectors.clear();
    player.lastSeenTick = 0;
    this.log.info(`Player left: ${pubkey.slice(0, 16)}...`);
    return player;
  }

  /**
   * Handle a peer disconnect (transport-level).
   * Find the player by peerId, clear their subscribed sectors, and return
   * the pubkey and player for further processing.
   */
  handleDisconnect(peerId: string, currentTick: number): { pubkey: string; player: PlayerState } | undefined {
    for (const [pubkey, player] of this.players) {
      if (player.peerId === peerId) {
        this.log.info(
          `Player disconnected: ${pubkey.slice(0, 16)}...`,
          { nodes: player.nodesOwned.size, sectors: player.subscribedSectors.size },
        );
        player.subscribedSectors.clear();
        player.lastSeenTick = currentTick;
        return { pubkey, player };
      }
    }
    return undefined;
  }

  // -------------------------------------------------------------------------
  // Sector enter
  // -------------------------------------------------------------------------

  /**
   * Attempt sector enter. Validates rate limits, bounds (via callback),
   * and overcrowding.
   *
   * @param pubkey - Player public key.
   * @param sectorKey - "x,y" string.
   * @param sectorExists - Whether the sector is within bounds.
   * @param currentTick - Current game tick.
   */
  trySectorEnter(
    pubkey: string,
    sectorKey: string,
    sectorExists: boolean,
    currentTick: number,
  ): SectorEnterResult {
    const player = this.players.get(pubkey);
    if (!player) return { allowed: false, reason: 'unknown-player' };

    // Rate limit
    const now = Date.now();
    const lastEnter = this.lastSectorEnterTime.get(pubkey) ?? 0;
    if (now - lastEnter < SECTOR_ENTER_COOLDOWN_MS) {
      this.log.warn(`Sector enter rate limited for ${pubkey.slice(0, 16)}...`);
      return { allowed: false, reason: 'rate-limited' };
    }
    this.lastSectorEnterTime.set(pubkey, now);

    // Bounds check
    if (!sectorExists) {
      this.log.warn(`Sector ${sectorKey} out of bounds`);
      return { allowed: false, reason: 'out-of-bounds' };
    }

    // Overcrowding check
    if (!player.subscribedSectors.has(sectorKey)) {
      const playersInSector = this.countPlayersInSector(sectorKey);
      if (playersInSector >= MAX_PLAYERS_PER_SECTOR) {
        this.log.warn(
          `Sector ${sectorKey} full (${playersInSector}/${MAX_PLAYERS_PER_SECTOR})`,
        );
        return { allowed: false, reason: 'overcrowded' };
      }
    }

    // Apply
    const isFirstVisit = !player.sectorsExplored.has(sectorKey);
    player.subscribedSectors.add(sectorKey);
    player.lastSeenTick = currentTick;
    if (isFirstVisit) {
      player.sectorsExplored.add(sectorKey);
    }

    return { allowed: true, isFirstVisit };
  }

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  /** Count players subscribed to a sector. */
  countPlayersInSector(sectorKey: string): number {
    let count = 0;
    for (const player of this.players.values()) {
      if (player.subscribedSectors.has(sectorKey)) count++;
    }
    return count;
  }

  /** Count all distinct explored sectors across all players. */
  getExploredSectorCount(): number {
    const explored = new Set<string>();
    for (const player of this.players.values()) {
      for (const key of player.sectorsExplored) {
        explored.add(key);
      }
    }
    return explored.size;
  }

  // -------------------------------------------------------------------------
  // Cleanup
  // -------------------------------------------------------------------------

  /**
   * Remove stale rate-limiting entries for long-running sessions.
   * Returns number of entries cleaned.
   */
  cleanupStaleMaps(): number {
    const now = Date.now();
    let cleaned = 0;

    for (const pubkey of this.lastSectorEnterTime.keys()) {
      if (!this.players.has(pubkey)) {
        this.lastSectorEnterTime.delete(pubkey);
        cleaned++;
      }
    }

    for (const [pubkey, ts] of this.lastJoinTime) {
      if (now - ts > 300_000) {
        this.lastJoinTime.delete(pubkey);
        cleaned++;
      }
    }

    return cleaned;
  }

  /** Get the last join time map (for testing). */
  getLastJoinTimeMap(): Map<string, number> {
    return this.lastJoinTime;
  }

  /** Get the last sector enter time map (for testing). */
  getLastSectorEnterTimeMap(): Map<string, number> {
    return this.lastSectorEnterTime;
  }
}
