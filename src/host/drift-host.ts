/**
 * DriftHost -- main host bot for The Drift game.
 *
 * Wraps a MagicNode instance (composition, not inheritance) and manages:
 *   - World generation and the tick loop
 *   - Player join/leave via the `game:drift` pub/sub tag
 *   - Challenge solution and build request handling via encrypted DMs
 *   - Sector state broadcasting on per-sector tags
 *   - Shared-ledger event recording
 *   - Spectator feed publishing
 *
 * MagicNode's `publicKey`, `privateKey`, and `libp2p` fields are `protected`
 * and intentionally inaccessible here.  Only the documented public API is used.
 */

import { MagicNode, type MagicNodeEvents, type DirectEnvelope } from 'leyline';
import { DmValidator } from './dm-validator.js';
import type {
  PlayerState,
  SectorState,
  NodeState,
  Coords,
  GameConfig,
  ResourceInventory,
  StructureType,
  WorldInitPayload,
  SectorStatePayload,
  PlayerJoinPayload,
  ChallengeSolutionPayload,
  BuildRequestPayload,
  NodeClaimedPayload,
  LedgerEntry,
  PlayerScore,
  Alliance,
  AllianceTerms,
  AllianceAcceptPayload,
  AllianceLeavePayload,
  ResourceTransferPayload,
  SectorEnterPayload,
  CraftRequestPayload,
} from '../shared/types.js';
import {
  GAME_TAG,
  SPECTATE_TAG,
  sectorTag,
  TICK_INTERVAL,
  GRID_SIZE,
  DECAY_THRESHOLD,
  MAX_STRUCTURES_PER_NODE,
  CHALLENGE_DIFFICULTY_BASE,
  EXTRACTOR_BUILD_COST,
  CRAFTING_RECIPES,
  MAX_RESOURCE_BALANCE,
  MAX_ALLIANCES_PER_PLAYER,
  SECTOR_ENTER_COOLDOWN_MS,
  JOIN_COOLDOWN_MS,
  MAX_PLAYERS_PER_SECTOR,
} from '../shared/constants.js';
import {
  encodePayload,
  decodePayload,
  createWorldInit,
  createNodeClaimed,
  createBuildComplete,
  createBuildRejected,
  createAlreadyClaimed,
  createResourceProduced,
  createTickUpdate,
  createCraftComplete,
  createCraftRejected,
} from '../shared/messages.js';
import { generateWorld, generateSeed, generateChallenge } from './world-generator.js';
import { verifySolution, verifyAnySolution } from './challenge-generator.js';
import { SectorManager } from './sector-manager.js';
import { TickProcessor } from './tick-processor.js';
import { SpectatorPublisher } from './spectator-publisher.js';
import { StatePersistence, type GameSnapshot } from './state-persistence.js';
import { calculateScore, type ScoreInput } from '../shared/scoring.js';

// ---------------------------------------------------------------------------
// Public options type
// ---------------------------------------------------------------------------

/** Configuration options accepted by the {@link DriftHost} constructor. */
/** Operational metrics snapshot from the host. */
export interface HostStats {
  gameState: GameState;
  tick: number;
  uptime: number;
  players: number;
  sectors: number;
  totalNodes: number;
  claimedNodes: number;
  totalStructures: number;
  alliances: number;
  dedupCacheSize: number;
  activeCooldowns: number;
  buildQueueSize: number;
}

export interface DriftHostOptions {
  /** Hex world seed.  A random seed is generated when omitted. */
  seed?: string;
  /** Milliseconds between game ticks.  Defaults to {@link TICK_INTERVAL}. */
  tickInterval?: number;
  /** Directory for Leyline node persistence.  Defaults to `./data/host`. */
  dataDir?: string;
  /** TCP port for the underlying libp2p node.  Defaults to `9876`. */
  port?: number;
  /** Maximum explore radius from origin.  0 = use constant default. */
  exploreRadius?: number;
}

/** Possible lifecycle states of the host. */
export type GameState = 'lobby' | 'active' | 'stopped';

// ---------------------------------------------------------------------------
// DriftHost
// ---------------------------------------------------------------------------

/**
 * Main host bot for The Drift game.
 *
 * Create one instance per game session, call {@link start} to begin, and
 * {@link stop} to end the session and flush session summaries to the ledger.
 *
 * @example
 * ```ts
 * const host = new DriftHost({ port: 9876 });
 * await host.start();
 * // ... game runs until SIGINT
 * await host.stop();
 * ```
 */
export class DriftHost {
  // -------------------------------------------------------------------------
  // Composition root
  // -------------------------------------------------------------------------

  private readonly node: MagicNode;

  // -------------------------------------------------------------------------
  // Sub-systems (initialised in start())
  // -------------------------------------------------------------------------

  private sectorManager!: SectorManager;
  private tickProcessor!: TickProcessor;
  private spectator!: SpectatorPublisher;
  private readonly dmValidator: DmValidator;

  // -------------------------------------------------------------------------
  // Game state
  // -------------------------------------------------------------------------

  private readonly players: Map<string, PlayerState> = new Map();
  private readonly seed: string;
  private currentTick = 0;
  private readonly tickInterval: number;
  private readonly exploreRadius: number;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private gameState: GameState = 'lobby';
  private startTime = 0;

  private readonly persistence: StatePersistence;
  private saveTimer: ReturnType<typeof setInterval> | null = null;

  /**
   * Tracks `"pubkeyHex:sectorKey"` pairs to detect a player's first entry
   * into each sector (used for exploration scoring).
   */
  private readonly firstSectorVisitors: Set<string> = new Set();

  /** Active alliances indexed by alliance ID. */
  private readonly alliances: Map<string, Alliance> = new Map();

  /**
   * The host's own peer ID extracted from its first multiaddr after start.
   * Included in `world:init` broadcasts so players can address the host.
   */
  private hostPeerId = '';

  /**
   * Serialisation queue for DM handling.  DMs are processed one-at-a-time to
   * prevent race conditions (e.g. two simultaneous challenge solutions for the
   * same unclaimed node both passing the owner-null check).
   */
  private dmQueue: Promise<void> = Promise.resolve();

  /** Guard flag to prevent overlapping tick processing. */
  private tickProcessing = false;

  // -------------------------------------------------------------------------
  // Constructor
  // -------------------------------------------------------------------------

  /**
   * @param options - Optional configuration overrides.
   */
  constructor(options: DriftHostOptions = {}) {
    this.seed = options.seed ?? generateSeed();
    this.tickInterval = options.tickInterval ?? TICK_INTERVAL;
    this.exploreRadius = options.exploreRadius ?? 0;
    this.persistence = new StatePersistence(options.dataDir ?? './data/host');
    this.dmValidator = new DmValidator();

    const events: MagicNodeEvents = {
      onDirectMessage: (envelope: DirectEnvelope) => {
        // Serialize DM processing to prevent race conditions (e.g. two
        // simultaneous challenge solutions for the same node).
        this.dmQueue = this.dmQueue.then(
          () => this.handleDirectMessage(envelope),
          () => this.handleDirectMessage(envelope),
        );
      },
      onPeerConnected: (peerId: string) => {
        console.log(`[DriftHost] Peer connected: ${peerId}`);
      },
      onPeerDisconnected: (peerId: string) => {
        this.handlePeerDisconnect(peerId);
      },
    };

    const basePort = options.port ?? 9876;
    this.node = new MagicNode(
      {
        dataDir: options.dataDir ?? './data/host',
        subscribedTags: [GAME_TAG],
        advertisedTags: [GAME_TAG],
        listenAddresses: [
          `/ip4/0.0.0.0/tcp/${basePort}`,
          `/ip4/0.0.0.0/tcp/${basePort + 1}/ws`,
        ],
        enableWebSocket: true,
      },
      events,
    );
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /**
   * Start the host: initialise the Leyline node, generate the world, register
   * the service, commit the seed to the ledger, and begin the tick loop.
   */
  async start(): Promise<void> {
    console.log('[DriftHost] Starting...');

    await this.node.start();

    // Derive a stable peer ID from the first multiaddr.
    const addrs = this.node.getMultiaddrs();
    this.hostPeerId =
      addrs[0]?.split('/p2p/')[1] ?? this.node.getFingerprint();

    // Open the game tag so any peer can publish lobby joins, and open the
    // spectate tag for unauthenticated observers.
    await this.node.allowTagOpen(GAME_TAG);
    await this.node.allowTagOpen(SPECTATE_TAG);

    // Subscribe to the spectator feed so the host receives its own publishes
    // (useful for local logging / testing).
    this.node.subscribe(SPECTATE_TAG);

    // Attempt to restore state from a previous crash.
    const snapshot = await this.persistence.load();
    if (snapshot && snapshot.seed === this.seed) {
      console.log(`[DriftHost] Restoring from snapshot (tick ${snapshot.currentTick})`);
      this.currentTick = snapshot.currentTick;

      // Restore sectors from snapshot
      const sectors = new Map<string, SectorState>();
      for (const ss of snapshot.sectors) {
        sectors.set(ss.key, {
          coords: ss.coords,
          nodes: ss.nodes,
          terrain: ss.terrain as SectorState['terrain'],
          adjacentSectors: ss.adjacentSectors,
          activeEvent: ss.activeEvent,
        });
      }
      this.sectorManager = new SectorManager(sectors, this.seed, this.exploreRadius);

      // Restore players
      for (const sp of snapshot.players) {
        this.players.set(sp.pubkeyHex, StatePersistence.deserializePlayer(sp));
      }

      // Restore alliances
      for (const sa of snapshot.alliances) {
        this.alliances.set(sa.id, sa);
      }

      // Restore build queue
      for (const sb of snapshot.buildQueue) {
        this.sectorManager.getBuildQueue().set(sb.nodeId, {
          nodeId: sb.nodeId,
          sectorKey: sb.sectorKey,
          structureType: sb.structureType as StructureType,
          builderPubkey: sb.builderPubkey,
          ticksRemaining: sb.ticksRemaining,
          resourceCost: sb.resourceCost,
        });
      }
    } else {
      // Fresh start: generate the initial world grid from the seed.
      const sectors = generateWorld(this.seed);
      this.sectorManager = new SectorManager(sectors, this.seed, this.exploreRadius);
    }

    this.tickProcessor = new TickProcessor(this.sectorManager, this.players, this.seed);
    this.tickProcessor.setAlliances(this.alliances);

    // Restore craft queue from snapshot (after TickProcessor is created)
    if (snapshot && snapshot.seed === this.seed && snapshot.craftQueue) {
      for (const sc of snapshot.craftQueue) {
        this.tickProcessor.getCraftQueue().set(sc.key, {
          recipeId: sc.recipeId,
          nodeId: sc.nodeId,
          sectorKey: sc.sectorKey,
          crafterPubkey: sc.crafterPubkey,
          ticksRemaining: sc.ticksRemaining,
        });
      }
    }

    // Restore scoring counters from snapshot
    if (snapshot && snapshot.seed === this.seed) {
      if (snapshot.coBuildsCount) {
        for (const [k, v] of Object.entries(snapshot.coBuildsCount)) {
          this.coBuildsCount.set(k, v);
        }
      }
      if (snapshot.resourceTransfersCount) {
        for (const [k, v] of Object.entries(snapshot.resourceTransfersCount)) {
          this.resourceTransfersCount.set(k, v);
        }
      }
      if (snapshot.firstSectorVisitors) {
        for (const key of snapshot.firstSectorVisitors) {
          this.firstSectorVisitors.add(key);
        }
      }
    }

    this.spectator = new SpectatorPublisher(this.node);

    // Register this host in the service-discovery layer.
    await this.node.registerService({
      name: 'the-drift',
      tags: [GAME_TAG],
      description: 'The Drift - Exploration & Territory Game',
      ttl: 300_000,
      metadata: {
        seed: this.seed,
        tickInterval: String(this.tickInterval),
      },
    });

    // Commit the world seed to the ledger before the game begins so players
    // can verify world-generation independently.
    await this.recordLedgerEntry({
      type: 'drift:claim',
      tick: 0,
      timestamp: Date.now(),
      data: { action: 'seed-commit', seed: this.seed },
      signature: '',
    });

    // Register the handler for the game lobby tag.
    this.node.onTag(GAME_TAG, (msg) => {
      try {
        const payload = decodePayload<{ type: string }>(msg.payload);
        if (payload.type === 'player:join') {
          void this.handlePlayerJoin(
            payload as unknown as PlayerJoinPayload,
            msg,
          );
        } else if (payload.type === 'player:leave') {
          void this.handlePlayerLeave(
            payload as unknown as { type: string; playerPubkeyHex: string },
          );
        }
      } catch (err) {
        console.error('[DriftHost] Error handling game tag message:', err);
      }
    });

    // Wait briefly for network peers before broadcasting the world init.
    console.log('[DriftHost] Waiting for network peers...');
    const peers = await this.node.waitForPeers(1, 10_000);
    console.log(`[DriftHost] Connected to ${peers} peer(s)`);

    await this.broadcastWorldInit();

    // Transition to active and start ticking.
    this.gameState = 'active';
    this.startTime = Date.now();
    this.startTickLoop();

    // Publish game:started spectator event
    await this.spectator.gameStarted(
      this.seed, GRID_SIZE, this.tickInterval, this.currentTick,
    );

    console.log(
      `[DriftHost] Game active! Seed: ${this.seed.slice(0, 16)}...`,
    );
    console.log(
      `[DriftHost] Grid: ${GRID_SIZE}x${GRID_SIZE}, Tick: ${this.tickInterval}ms`,
    );
  }

  /**
   * Stop the host: halt the tick loop, write session summaries, and shut down
   * the Leyline node.
   */
  async stop(): Promise<void> {
    console.log('[DriftHost] Stopping...');
    this.gameState = 'stopped';

    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    if (this.saveTimer !== null) {
      clearInterval(this.saveTimer);
      this.saveTimer = null;
    }

    // Drain the DM queue so any in-flight messages complete before shutdown.
    await this.dmQueue;

    // Save final state snapshot for crash recovery.
    await this.saveState();

    // Publish game:stopped spectator event
    if (this.spectator) {
      await this.spectator.gameStopped(
        this.currentTick,
        this.players.size,
        this.countClaimedNodes(),
      );
    }

    // Flush session summaries for every player before shutting down.
    for (const [pubkey, player] of this.players) {
      await this.writeSessionSummary(pubkey, player);
    }

    await this.node.stop();
    console.log('[DriftHost] Stopped.');
  }

  // -------------------------------------------------------------------------
  // Public read-only accessors
  // -------------------------------------------------------------------------

  /** The world seed used for deterministic world generation. */
  getSeed(): string {
    return this.seed;
  }

  /** The current game tick number (0 before the first tick fires). */
  getCurrentTick(): number {
    return this.currentTick;
  }

  /** The current lifecycle state of the host. */
  getGameState(): GameState {
    return this.gameState;
  }

  /** Number of players currently registered with this host. */
  getPlayerCount(): number {
    return this.players.size;
  }

  /** All registered players, keyed by hex public key. */
  getPlayers(): Map<string, PlayerState> {
    return this.players;
  }

  /** The underlying SectorManager instance. */
  getSectorManager(): SectorManager {
    return this.sectorManager;
  }

  /** The underlying MagicNode instance (for advanced consumers). */
  getNode(): MagicNode {
    return this.node;
  }

  /**
   * Compute the current score for a registered player.
   *
   * @param pubkey - Hex-encoded public key of the player.
   * @returns Computed {@link PlayerScore}, or `null` if the player is unknown.
   */
  getAlliances(): Map<string, Alliance> {
    return this.alliances;
  }

  /** Get alliances that a player belongs to. */
  getPlayerAlliances(pubkey: string): Alliance[] {
    return [...this.alliances.values()].filter(a => a.members.includes(pubkey));
  }

  getPlayerScore(pubkey: string): PlayerScore | null {
    const player = this.players.get(pubkey);
    if (!player) return null;

    const owned = this.sectorManager.getOwnedNodes(pubkey);
    let structuresBuilt = 0;
    for (const { node } of owned) {
      structuresBuilt += node.structures.filter(
        (s) => s.buildProgress >= 100,
      ).length;
    }

    const alliancesFormed = this.getPlayerAlliances(pubkey).length;

    // Count max-level structures
    let maxLevelStructures = 0;
    for (const { node } of owned) {
      maxLevelStructures += node.structures.filter(
        (s) => s.buildProgress >= 100 && s.level >= 3,
      ).length;
    }

    return calculateScore({
      pubkeyHex: pubkey,
      nodesOwned: owned.length,
      structuresBuilt,
      maxLevelStructures,
      firstSectorEntries: 0,
      uniqueSectorsVisited: player.sectorsExplored.size,
      alliancesFormed,
      coBuilds: this.coBuildsCount.get(pubkey) ?? 0,
      resourceTransfers: this.resourceTransfersCount.get(pubkey) ?? 0,
    });
  }

  /**
   * Return a snapshot of operational metrics for diagnostics and monitoring.
   */
  getStats(): HostStats {
    let sectors = 0;
    let totalNodes = 0;
    let claimedNodes = 0;
    let totalStructures = 0;
    let buildQueueSize = 0;

    if (this.sectorManager) {
      const sectorMap = this.sectorManager.getAllSectors();
      sectors = sectorMap.size;
      for (const sector of sectorMap.values()) {
        totalNodes += sector.nodes.length;
        for (const node of sector.nodes) {
          if (node.owner !== null) claimedNodes++;
          totalStructures += node.structures.length;
        }
      }
      buildQueueSize = this.sectorManager.getBuildQueue().size;
    }

    return {
      gameState: this.gameState,
      tick: this.currentTick,
      uptime: this.startTime > 0 ? Date.now() - this.startTime : 0,
      players: this.players.size,
      sectors,
      totalNodes,
      claimedNodes,
      totalStructures,
      alliances: this.alliances.size,
      dedupCacheSize: this.dmValidator.getDedupCacheSize(),
      activeCooldowns: this.dmValidator.getActiveCooldowns(),
      buildQueueSize,
    };
  }

  // -------------------------------------------------------------------------
  // Private: world init
  // -------------------------------------------------------------------------

  /**
   * Broadcast a `world:init` message on `game:drift` so all connected players
   * (or any newly connecting player) can reconstruct the world state.
   */
  private async broadcastWorldInit(): Promise<void> {
    const config: GameConfig = {
      gridSize: GRID_SIZE,
      decayRate: 0, // MVP: instant decay after threshold, no gradual rate
      decayThreshold: DECAY_THRESHOLD,
      maxStructuresPerNode: MAX_STRUCTURES_PER_NODE,
      challengeDifficultyBase: CHALLENGE_DIFFICULTY_BASE,
      tickInterval: this.tickInterval,
      resourceTypes: ['CRYSTAL', 'ORE', 'PLASMA'],
      structureTypes: ['extractor', 'refinery', 'beacon', 'wall'],
    };

    const worldInit = createWorldInit(
      this.seed,
      this.tickInterval,
      this.currentTick,
      config,
      this.hostPeerId,
      this.node.getPublicKeyHex(),
    );

    await this.node.broadcast([GAME_TAG], encodePayload(worldInit));
    console.log('[DriftHost] World init broadcast');
  }

  // -------------------------------------------------------------------------
  // Private: player join
  // -------------------------------------------------------------------------

  /**
   * Handle a `player:join` message published on the `game:drift` tag.
   *
   * Idempotent: if the player is already registered the call is a no-op.
   *
   * @param payload - Decoded join payload from the network.
   * @param msg     - Raw MagicMessage (unused beyond type narrowing).
   */
  private async handlePlayerJoin(
    payload: PlayerJoinPayload,
    msg: unknown,
  ): Promise<void> {
    const pubkey = payload.playerPubkeyHex;

    // Rate limit join/reconnect to prevent spam
    const now = Date.now();
    const lastJoin = this.lastJoinTime.get(pubkey) ?? 0;
    if (now - lastJoin < JOIN_COOLDOWN_MS) {
      console.warn(`[DriftHost] Join rate limited for ${pubkey.slice(0, 16)}...`);
      return;
    }
    this.lastJoinTime.set(pubkey, now);

    // Handle reconnection: update peerId, reset last seen tick
    if (this.players.has(pubkey)) {
      const existing = this.players.get(pubkey)!;
      existing.peerId = payload.playerPeerId;
      existing.lastSeenTick = this.currentTick;
      console.log(
        `[DriftHost] Player reconnected: ${pubkey.slice(0, 16)}... ` +
          `(inventory: ${JSON.stringify(existing.inventory)}, ` +
          `nodes: ${existing.nodesOwned.size})`,
      );

      // Re-trust and re-send world state
      await this.node.allowAgent(pubkey);
      await this.broadcastWorldInit();

      // Publish reconnection to spectators
      await this.spectator.playerReconnected(pubkey, this.currentTick, existing.nodesOwned.size);

      // Re-send sector states for sectors the player was in
      for (const sectorKey of existing.subscribedSectors) {
        const [x, y] = sectorKey.split(',').map(Number);
        await this.broadcastSectorState({ x, y });
      }
      return;
    }

    // Grant this player elevated trust so their DMs are accepted.
    await this.node.allowAgent(pubkey);

    const player: PlayerState = {
      pubkeyHex: pubkey,
      peerId: payload.playerPeerId,
      inventory: { CRYSTAL: 0 },
      subscribedSectors: new Set<string>(),
      lastSeenTick: this.currentTick,
      joinedTick: this.currentTick,
      sectorsExplored: new Set<string>(),
      nodesOwned: new Set<string>(),
    };

    this.players.set(pubkey, player);
    console.log(
      `[DriftHost] Player joined: ${pubkey.slice(0, 16)}... ` +
        `(${this.players.size} total)`,
    );

    // Send the current world state to the new arrival.
    await this.broadcastWorldInit();

    // Publish the join to spectators.
    await this.spectator.playerJoined(pubkey, this.currentTick);
  }

  /**
   * Handle a player leaving the game. Writes a session summary and removes
   * the player. Structures will eventually decay.
   */
  private async handlePlayerLeave(
    payload: { type: string; playerPubkeyHex: string },
  ): Promise<void> {
    const pubkey = payload.playerPubkeyHex;
    const player = this.players.get(pubkey);
    if (!player) return;

    // Write session summary before removing
    await this.writeSessionSummary(pubkey, player);

    // Clear subscribed sectors (structures will decay via tick processing)
    player.subscribedSectors.clear();
    player.lastSeenTick = 0; // Will trigger decay on next threshold check

    console.log(`[DriftHost] Player left: ${pubkey.slice(0, 16)}...`);

    // Publish spectator event
    const score = this.getPlayerScore(pubkey);
    if (score) {
      await this.spectator.playerLeft(pubkey, this.currentTick, score);
    }
  }

  // -------------------------------------------------------------------------
  // Private: direct-message dispatch
  // -------------------------------------------------------------------------

  /**
   * Dispatch incoming encrypted DMs to the appropriate handler based on the
   * `type` discriminant in the decoded payload.
   *
   * @param envelope - Raw DM envelope from Leyline.
   */
  private async handleDirectMessage(envelope: DirectEnvelope): Promise<void> {
    try {
      const senderPubkey = envelope.senderPubkeyHex ?? '';

      // Run the unified validation pipeline (dedup, decode, cooldown,
      // timestamp, signature, field validation).
      const result = await this.dmValidator.validate(envelope.payload, senderPubkey);
      if (!result.valid) {
        if (result.reason !== 'duplicate') {
          console.warn(`[DriftHost] DM rejected from ${senderPubkey.slice(0, 16)}...: ${result.reason}`);
        }
        return;
      }

      const payload = result.payload!;

      // Security: verify sender is a registered player (except for sector:enter
      // which can come from freshly-joined players still being processed)
      if (payload.type !== 'sector:enter' && !this.players.has(senderPubkey)) {
        console.warn(`[DriftHost] DM from unregistered player: ${senderPubkey.slice(0, 16)}...`);
        return;
      }

      switch (payload.type) {
        case 'challenge:solution': {
          // Verify claimed solver matches envelope sender
          const solPayload = payload as unknown as ChallengeSolutionPayload;
          if (solPayload.solverPubkeyHex && solPayload.solverPubkeyHex !== senderPubkey) {
            console.warn(`[DriftHost] Solver pubkey mismatch: claimed ${solPayload.solverPubkeyHex.slice(0, 16)}... but envelope from ${senderPubkey.slice(0, 16)}...`);

            return;
          }
          await this.handleChallengeSolution(
            solPayload,
            envelope.senderPeerId,
            senderPubkey,
          );
          break;
        }

        case 'build:request': {
          // Verify claimed builder matches envelope sender
          const buildPayload = payload as unknown as BuildRequestPayload;
          if (buildPayload.builderPubkeyHex && buildPayload.builderPubkeyHex !== senderPubkey) {
            console.warn(`[DriftHost] Builder pubkey mismatch: claimed ${buildPayload.builderPubkeyHex.slice(0, 16)}... but envelope from ${senderPubkey.slice(0, 16)}...`);

            return;
          }
          await this.handleBuildRequest(
            buildPayload,
            envelope.senderPeerId,
            senderPubkey,
          );
          break;
        }

        case 'sector:enter': {
          const enterPayload = payload as unknown as SectorEnterPayload;
          // Verify claimed player matches envelope sender
          if (enterPayload.playerPubkeyHex && enterPayload.playerPubkeyHex !== senderPubkey) {
            console.warn(`[DriftHost] Sector enter pubkey mismatch`);
            return;
          }
          this.handleSectorEnter(
            enterPayload.sector,
            senderPubkey, // Use envelope-authenticated pubkey, not claimed
          );
          break;
        }

        case 'alliance:accept':
          await this.handleAllianceAccept(
            payload as unknown as AllianceAcceptPayload,
            senderPubkey,
          );
          break;

        case 'resource:transfer':
          await this.handleResourceTransfer(
            payload as unknown as ResourceTransferPayload,
            senderPubkey,
            envelope.senderPeerId,
          );
          break;

        case 'alliance:leave':
          await this.handleAllianceLeave(
            payload as unknown as AllianceLeavePayload,
            senderPubkey,
          );
          break;

        case 'upgrade:request':
          await this.handleUpgradeRequest(
            payload as unknown as { type: string; nodeId: string; sector: Coords; structureIndex: number; builderPubkeyHex: string },
            envelope.senderPeerId,
            senderPubkey,
          );
          break;

        case 'craft:request': {
          const craftPayload = payload as unknown as CraftRequestPayload;
          if (craftPayload.crafterPubkeyHex && craftPayload.crafterPubkeyHex !== senderPubkey) {
            console.warn(`[DriftHost] Crafter pubkey mismatch`);

            return;
          }
          await this.handleCraftRequest(
            craftPayload,
            envelope.senderPeerId,
            senderPubkey,
          );
          break;
        }

        default:
          console.warn(`[DriftHost] Unknown DM type: ${payload.type}`);
      }
    } catch (err) {
      console.error('[DriftHost] Error handling DM:', err);
    }
  }

  // NOTE: DM validation (dedup, cooldowns, rate limiting, signature
  // verification) is handled by this.dmValidator (see dm-validator.ts).

  /** Counter for co-builds per player (pubkey → count). */
  private readonly coBuildsCount: Map<string, number> = new Map();

  /** Counter for resource transfers per player (pubkey → count). */
  private readonly resourceTransfersCount: Map<string, number> = new Map();

  /** Last sector:enter timestamp per player (pubkey → timestamp). */
  private readonly lastSectorEnterTime: Map<string, number> = new Map();

  /** Last player:join timestamp per player (pubkey → timestamp). */
  private readonly lastJoinTime: Map<string, number> = new Map();


  // -------------------------------------------------------------------------
  // Private: alliance handling
  // -------------------------------------------------------------------------

  /**
   * Process an `alliance:accept` DM. Both proposer and accepter must be
   * registered players. Creates a new Alliance and records it on the ledger.
   */
  private async handleAllianceAccept(
    payload: AllianceAcceptPayload,
    senderPubkey: string,
  ): Promise<void> {
    const accepter = senderPubkey;
    const proposer = payload.proposerPubkeyHex;

    if (!this.players.has(accepter) || !this.players.has(proposer)) {
      console.warn('[DriftHost] Alliance accept: one or both players not found');
      return;
    }

    // Check if these players are already in an alliance together
    const existing = [...this.alliances.values()].find(
      a => a.members.includes(accepter) && a.members.includes(proposer),
    );
    if (existing) {
      console.log(`[DriftHost] Players already allied in "${existing.name}"`);
      return;
    }

    // Check alliance limit per player
    const accepterAlliances = this.getPlayerAlliances(accepter).length;
    const proposerAlliances = this.getPlayerAlliances(proposer).length;
    if (accepterAlliances >= MAX_ALLIANCES_PER_PLAYER || proposerAlliances >= MAX_ALLIANCES_PER_PLAYER) {
      console.warn(`[DriftHost] Alliance rejected: one or both players at max alliances (${MAX_ALLIANCES_PER_PLAYER})`);
      return;
    }

    const allianceId = `alliance-${Date.now()}-${proposer.slice(0, 8)}`;
    const alliance: Alliance = {
      id: allianceId,
      name: payload.allianceName,
      members: [proposer, accepter],
      terms: payload.terms,
      formedAtTick: this.currentTick,
      expiresAtTick: payload.terms.duration > 0
        ? this.currentTick + payload.terms.duration
        : 0,
    };

    this.alliances.set(allianceId, alliance);

    // Record on ledger
    await this.recordLedgerEntry({
      type: 'drift:alliance',
      tick: this.currentTick,
      timestamp: Date.now(),
      data: {
        allianceId,
        name: alliance.name,
        members: alliance.members,
        terms: alliance.terms,
      },
      signature: '',
    });

    // Broadcast on game tag
    await this.node.broadcast([GAME_TAG], encodePayload({
      type: 'alliance:formed',
      allianceId,
      name: alliance.name,
      members: alliance.members,
      tick: this.currentTick,
    }));

    // Spectator event
    const sectorsCovered = new Set<string>();
    for (const member of alliance.members) {
      const player = this.players.get(member);
      if (player) {
        for (const s of player.sectorsExplored) sectorsCovered.add(s);
      }
    }
    await this.spectator.allianceFormed(
      alliance.name, alliance.members, sectorsCovered.size, this.currentTick,
    );

    console.log(`[DriftHost] Alliance "${alliance.name}" formed: ${alliance.members.map(m => m.slice(0, 8)).join(', ')}`);
  }

  /**
   * Process an `alliance:leave` DM. Removes the player from the alliance.
   * If only one member remains, the alliance is dissolved.
   */
  private async handleAllianceLeave(
    payload: AllianceLeavePayload,
    senderPubkey: string,
  ): Promise<void> {
    const alliance = [...this.alliances.values()].find(
      a => a.name === payload.allianceName && a.members.includes(senderPubkey),
    );

    if (!alliance) {
      console.warn(`[DriftHost] Alliance leave: player not in "${payload.allianceName}"`);
      return;
    }

    alliance.members = alliance.members.filter(m => m !== senderPubkey);

    if (alliance.members.length <= 1) {
      // Dissolve alliance
      this.alliances.delete(alliance.id);
      console.log(`[DriftHost] Alliance "${alliance.name}" dissolved (${senderPubkey.slice(0, 8)}... left)`);
    } else {
      console.log(`[DriftHost] ${senderPubkey.slice(0, 8)}... left alliance "${alliance.name}"`);
    }

    // Record on ledger
    await this.recordLedgerEntry({
      type: 'drift:alliance',
      tick: this.currentTick,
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

  /**
   * Process a `resource:transfer` DM. Sender and recipient must be in the
   * same alliance or the same sector.
   */
  private async handleResourceTransfer(
    payload: ResourceTransferPayload,
    senderPubkey: string,
    senderPeerId: string,
  ): Promise<void> {
    const sender = this.players.get(senderPubkey);
    const recipient = this.players.get(payload.recipientPubkeyHex);

    if (!sender || !recipient) {
      await this.node.sendDirect(senderPeerId, encodePayload(
        createBuildRejected('', 'Sender or recipient not found'),
      ), senderPubkey);
      return;
    }

    // Check alliance or same-sector requirement
    const inAlliance = [...this.alliances.values()].some(
      a => a.members.includes(senderPubkey) && a.members.includes(payload.recipientPubkeyHex),
    );
    const inSameSector = [...sender.subscribedSectors].some(
      s => recipient.subscribedSectors.has(s),
    );

    if (!inAlliance && !inSameSector) {
      await this.node.sendDirect(senderPeerId, encodePayload(
        createBuildRejected('', 'Must be in same alliance or sector to transfer'),
      ), senderPubkey);
      return;
    }

    // Verify sender has sufficient resources
    for (const [resource, amount] of Object.entries(payload.resources)) {
      if ((sender.inventory[resource] ?? 0) < amount) {
        await this.node.sendDirect(senderPeerId, encodePayload(
          createBuildRejected('', `Insufficient ${resource}`),
        ), senderPubkey);
        return;
      }
    }

    // Validate transfer amounts (must be positive integers)
    for (const [resource, amount] of Object.entries(payload.resources)) {
      if (typeof amount !== 'number' || amount <= 0 || !Number.isInteger(amount)) {
        await this.node.sendDirect(senderPeerId, encodePayload(
          createBuildRejected('', `Invalid transfer amount for ${resource}`),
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
    await this.recordLedgerEntry({
      type: 'drift:transfer',
      tick: this.currentTick,
      timestamp: Date.now(),
      data: {
        sender: senderPubkey,
        recipient: payload.recipientPubkeyHex,
        resources: payload.resources,
      },
      signature: '',
    });

    // Track resource transfers for scoring
    this.resourceTransfersCount.set(
      senderPubkey,
      (this.resourceTransfersCount.get(senderPubkey) ?? 0) + 1,
    );

    // Publish spectator event
    await this.spectator.resourceTransferred(
      senderPubkey, payload.recipientPubkeyHex, payload.resources, this.currentTick,
    );

    console.log(`[DriftHost] Resource transfer: ${senderPubkey.slice(0, 8)}... -> ${payload.recipientPubkeyHex.slice(0, 8)}...`);
  }

  // -------------------------------------------------------------------------
  // Private: challenge solution
  // -------------------------------------------------------------------------

  /**
   * Process a `challenge:solution` DM.
   *
   * Validates the solution against the node's current challenge, marks the
   * node as claimed, broadcasts a `node:claimed` event on the sector tag, and
   * records a `drift:claim` ledger entry.
   *
   * @param payload      - Decoded solution payload.
   * @param senderPeerId - Leyline peer ID of the sender (for DM replies).
   * @param senderPubkey - Hex public key of the sender.
   */
  private async handleChallengeSolution(
    payload: ChallengeSolutionPayload,
    senderPeerId: string,
    senderPubkey: string,
  ): Promise<void> {
    const found = this.sectorManager.findNode(payload.nodeId);

    if (!found) {
      await this.node.sendDirect(
        senderPeerId,
        encodePayload(createBuildRejected(payload.nodeId, 'Node not found')),
        senderPubkey,
      );
      return;
    }

    // Already owned by someone -- reply with the current owner.
    if (found.node.owner !== null) {
      await this.node.sendDirect(
        senderPeerId,
        encodePayload(createAlreadyClaimed(payload.nodeId, found.node.owner)),
        senderPubkey,
      );
      return;
    }

    // The node should always have an active challenge when unclaimed.
    if (found.node.challenge === null) {
      await this.node.sendDirect(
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
      await this.node.sendDirect(
        senderPeerId,
        encodePayload(createBuildRejected(payload.nodeId, 'Invalid solution')),
        senderPubkey,
      );
      return;
    }

    // Accept the claim.
    const claimerPubkey = payload.solverPubkeyHex || senderPubkey;
    const challengeType = found.node.challenge.type ?? 'hash-preimage';
    this.sectorManager.claimNode(payload.nodeId, claimerPubkey);

    // Update the player's owned-nodes set.
    const player = this.players.get(claimerPubkey);
    if (player) {
      player.nodesOwned.add(payload.nodeId);
    }

    // Broadcast the claim event on the sector's pub/sub tag.
    const claimedEvent = createNodeClaimed(
      payload.nodeId,
      payload.sector,
      claimerPubkey,
      this.currentTick,
      challengeType,
    );
    const tag = sectorTag(payload.sector.x, payload.sector.y);
    await this.node.broadcast([tag], encodePayload(claimedEvent));

    // Persist the claim to the shared ledger.
    await this.recordLedgerEntry({
      type: 'drift:claim',
      tick: this.currentTick,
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
    await this.spectator.territoryClaimed(
      payload.sector,
      payload.nodeId,
      claimerPubkey,
      found.node.resource,
      this.currentTick,
      totalClaims,
    );

    console.log(
      `[DriftHost] Node ${payload.nodeId} claimed by ` +
        `${claimerPubkey.slice(0, 16)}...`,
    );
  }

  // -------------------------------------------------------------------------
  // Private: build request
  // -------------------------------------------------------------------------

  /**
   * Process a `build:request` DM.
   *
   * Validates ownership, resource balance, and capacity, then enqueues the
   * build in the SectorManager and deducts the resource cost.
   *
   * @param payload      - Decoded build request payload.
   * @param senderPeerId - Leyline peer ID of the sender.
   * @param senderPubkey - Hex public key of the sender.
   */
  private async handleBuildRequest(
    payload: BuildRequestPayload,
    senderPeerId: string,
    senderPubkey: string,
  ): Promise<void> {
    const builderPubkey = payload.builderPubkeyHex || senderPubkey;
    const player = this.players.get(builderPubkey);

    if (!player) {
      await this.node.sendDirect(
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
    const { getBuildCost } = await import('./sector-manager.js');
    const cost = getBuildCost(structureType);

    // Enforce resource cost before attempting the build.
    for (const [resource, amount] of Object.entries(cost)) {
      if ((player.inventory[resource] ?? 0) < amount) {
        await this.node.sendDirect(
          senderPeerId,
          encodePayload(
            createBuildRejected(payload.nodeId, `Insufficient ${resource}`),
          ),
          senderPubkey,
        );
        return;
      }
    }

    // Attempt to enqueue the build.  SectorManager returns an error string on
    // failure (not the owner, max structures, already building, etc.).
    const error = this.sectorManager.startBuild(payload.nodeId, builderPubkey, structureType);
    if (error !== null) {
      await this.node.sendDirect(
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

    console.log(
      `[DriftHost] Build started on ${payload.nodeId} by ` +
        `${builderPubkey.slice(0, 16)}...`,
    );
  }

  // -------------------------------------------------------------------------
  // Private: upgrade request
  // -------------------------------------------------------------------------

  /**
   * Handle an `upgrade:request` DM to upgrade an existing structure's level.
   */
  private async handleUpgradeRequest(
    payload: { nodeId: string; sector: Coords; structureIndex: number; builderPubkeyHex: string },
    senderPeerId: string,
    senderPubkey: string,
  ): Promise<void> {
    const builderPubkey = payload.builderPubkeyHex || senderPubkey;
    const player = this.players.get(builderPubkey);

    if (!player) {
      await this.node.sendDirect(senderPeerId, encodePayload(
        createBuildRejected(payload.nodeId, 'Player not found'),
      ), senderPubkey);
      return;
    }

    const result = this.sectorManager.startUpgrade(
      payload.nodeId, builderPubkey, payload.structureIndex,
    );

    if (result.error) {
      await this.node.sendDirect(senderPeerId, encodePayload(
        createBuildRejected(payload.nodeId, result.error),
      ), senderPubkey);
      return;
    }

    // Check and deduct resources
    const cost = result.cost!;
    for (const [resource, amount] of Object.entries(cost)) {
      if ((player.inventory[resource] ?? 0) < amount) {
        // Rollback: remove from build queue
        this.sectorManager.getBuildQueue().delete(payload.nodeId);
        await this.node.sendDirect(senderPeerId, encodePayload(
          createBuildRejected(payload.nodeId, `Insufficient ${resource} for upgrade`),
        ), senderPubkey);
        return;
      }
    }

    for (const [resource, amount] of Object.entries(cost)) {
      player.inventory[resource] = (player.inventory[resource] ?? 0) - amount;
    }

    console.log(
      `[DriftHost] Upgrade started on ${payload.nodeId}[${payload.structureIndex}] by ${builderPubkey.slice(0, 16)}...`,
    );
  }

  // -------------------------------------------------------------------------
  // Private: craft request
  // -------------------------------------------------------------------------

  /**
   * Handle a `craft:request` DM to start a crafting operation at a node.
   */
  private async handleCraftRequest(
    payload: CraftRequestPayload,
    senderPeerId: string,
    senderPubkey: string,
  ): Promise<void> {
    const crafterPubkey = payload.crafterPubkeyHex || senderPubkey;

    const error = this.tickProcessor.startCraft(
      payload.recipeId,
      payload.nodeId,
      `${payload.sector.x},${payload.sector.y}`,
      crafterPubkey,
    );

    if (error !== null) {
      await this.node.sendDirect(
        senderPeerId,
        encodePayload(createCraftRejected(payload.recipeId, error)),
        senderPubkey,
      );
      return;
    }

    console.log(
      `[DriftHost] Craft started: ${payload.recipeId} at ${payload.nodeId} ` +
        `by ${crafterPubkey.slice(0, 16)}...`,
    );
  }

  // -------------------------------------------------------------------------
  // Private: sector enter
  // -------------------------------------------------------------------------

  /**
   * Handle a `sector:enter` DM.
   *
   * Subscribes the host to the sector's pub/sub tag (if not already), records
   * the sector as explored by this player, and broadcasts the current sector
   * state to all subscribers.
   *
   * @param sector        - Grid coordinates of the entered sector.
   * @param playerPubkey  - Hex public key of the entering player.
   */
  private handleSectorEnter(sector: Coords, playerPubkey: string): void {
    const player = this.players.get(playerPubkey);
    if (!player) return;

    // Rate limit sector enters to prevent rapid scanning
    const now = Date.now();
    const lastEnter = this.lastSectorEnterTime.get(playerPubkey) ?? 0;
    if (now - lastEnter < SECTOR_ENTER_COOLDOWN_MS) {
      console.warn(`[DriftHost] Sector enter rate limited for ${playerPubkey.slice(0, 16)}...`);
      return;
    }
    this.lastSectorEnterTime.set(playerPubkey, now);

    // Verify the sector is within explorable bounds
    const sectorState = this.sectorManager.getSector(sector);
    if (!sectorState) {
      console.warn(`[DriftHost] Sector ${sector.x},${sector.y} out of bounds`);
      return;
    }

    const key = `${sector.x},${sector.y}`;

    // Sector overcrowding check: reject if too many players already subscribed
    if (!player.subscribedSectors.has(key)) {
      const playersInSector = this.countActiveBotsInSector(key);
      if (playersInSector >= MAX_PLAYERS_PER_SECTOR) {
        console.warn(`[DriftHost] Sector ${key} full (${playersInSector}/${MAX_PLAYERS_PER_SECTOR}), rejecting ${playerPubkey.slice(0, 16)}...`);
        return;
      }
    }

    player.subscribedSectors.add(key);
    player.lastSeenTick = this.currentTick;

    // Record first-time exploration and publish discovery event.
    if (!player.sectorsExplored.has(key)) {
      player.sectorsExplored.add(key);

      // Notify spectators of sector discovery
      if (this.spectator) {
        void this.spectator.sectorDiscovered(
          sector,
          playerPubkey,
          sectorState.terrain,
          this.currentTick,
          this.sectorManager.getMaterialisedCount(),
        );
      }
    }

    // Track whether this player is the first to enter this sector.
    const visitorKey = `${playerPubkey}:${key}`;
    if (!this.firstSectorVisitors.has(visitorKey)) {
      this.firstSectorVisitors.add(visitorKey);
    }

    // Ensure the host is subscribed to this sector tag so it can broadcast.
    const tag = sectorTag(sector.x, sector.y);
    this.node.subscribe(tag);

    // Send the current sector state immediately.
    void this.broadcastSectorState(sector);
  }

  // -------------------------------------------------------------------------
  // Private: sector state broadcast
  // -------------------------------------------------------------------------

  /**
   * Broadcast the current state of a sector on its dedicated pub/sub tag.
   *
   * @param coords - Grid coordinates of the sector to broadcast.
   */
  private async broadcastSectorState(coords: Coords): Promise<void> {
    const sector = this.sectorManager.getSector(coords);
    if (!sector) return;

    const payload: SectorStatePayload = {
      type: 'sector:state',
      sector: coords,
      tick: this.currentTick,
      nodes: sector.nodes,
      terrain: sector.terrain,
      adjacentSectors: sector.adjacentSectors,
    };

    const tag = sectorTag(coords.x, coords.y);
    await this.node.broadcast([tag], encodePayload(payload));
  }

  // -------------------------------------------------------------------------
  // Private: peer disconnect handling
  // -------------------------------------------------------------------------

  /**
   * Handle a peer disconnection event from the transport layer.
   *
   * When a peer disconnects unexpectedly (network failure, crash), mark the
   * player as inactive by clearing their subscribed sectors so the decay
   * system will eventually reclaim their structures. The player state is
   * preserved so they can reconnect and resume with their inventory intact.
   */
  private handlePeerDisconnect(peerId: string): void {
    // Find the player by their peerId
    for (const [pubkey, player] of this.players) {
      if (player.peerId === peerId) {
        console.log(
          `[DriftHost] Player disconnected: ${pubkey.slice(0, 16)}... ` +
            `(${player.nodesOwned.size} nodes, ${player.subscribedSectors.size} sectors)`,
        );

        // Publish disconnect to spectators
        if (this.spectator) {
          void this.spectator.playerDisconnected(pubkey, this.currentTick, player.nodesOwned.size);
        }

        // Clear subscribed sectors so decay will kick in after threshold
        // but DON'T remove the player from the map — they can reconnect
        player.subscribedSectors.clear();
        // Freeze lastSeenTick so decay countdown starts from here
        player.lastSeenTick = this.currentTick;

        // Cancel any pending builds/crafts for this player (they can't receive results)
        for (const [nodeId, entry] of this.sectorManager.getBuildQueue()) {
          if (entry.builderPubkey === pubkey) {
            // Refund resources for in-progress builds
            for (const [resource, amount] of Object.entries(entry.resourceCost)) {
              player.inventory[resource] = (player.inventory[resource] ?? 0) + amount;
            }
            this.sectorManager.getBuildQueue().delete(nodeId);
            console.log(`[DriftHost] Cancelled build on ${nodeId} for disconnected player`);
          }
        }

        // Cancel pending crafts and refund inputs
        for (const [key, job] of this.tickProcessor.getCraftQueue()) {
          if (job.crafterPubkey === pubkey) {
            const recipe = CRAFTING_RECIPES.find((r: { id: string }) => r.id === job.recipeId);
            if (recipe) {
              for (const [resource, amount] of Object.entries(recipe.inputs)) {
                player.inventory[resource] = (player.inventory[resource] ?? 0) + amount;
              }
            }
            this.tickProcessor.getCraftQueue().delete(key);
            console.log(`[DriftHost] Cancelled craft ${job.recipeId} for disconnected player`);
          }
        }

        break;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Private: tick loop
  // -------------------------------------------------------------------------

  /**
   * Start the recurring tick timer.  Each tick advances the game clock,
   * processes resources, decay, and builds, then broadcasts state updates.
   */
  private startTickLoop(): void {
    this.tickTimer = setInterval(() => {
      void this.processTick();
    }, this.tickInterval);

    console.log(
      `[DriftHost] Tick loop started (${this.tickInterval}ms interval)`,
    );
  }

  /**
   * Execute a single game tick.
   *
   * Processing order:
   *  1. Increment tick counter and broadcast `tick:update`.
   *  2. Run the TickProcessor (resources → decay → builds).
   *  3. Notify players of resource income via DM.
   *  4. Handle any decayed nodes (ledger write, challenge refresh, spectator).
   *  5. Handle completed builds (broadcast, ledger, spectator).
   *  6. Broadcast updated sector states for all subscribed sectors.
   *  7. Periodic map overview every 5 ticks.
   */
  private async processTick(): Promise<void> {
    if (this.gameState !== 'active') return;

    // Prevent overlapping ticks if processing exceeds the tick interval.
    if (this.tickProcessing) {
      console.warn('[DriftHost] Tick skipped — previous tick still processing');
      return;
    }
    this.tickProcessing = true;
    try {
      await this.processTickInner();
    } finally {
      this.tickProcessing = false;
    }
  }

  private async processTickInner(): Promise<void> {

    this.currentTick++;

    // Per-tick validator maintenance (reset counters, prune stale entries)
    this.dmValidator.resetPerTick();
    this.dmValidator.pruneStaleEntries();

    // Broadcast the tick heartbeat.
    await this.node
      .broadcast([GAME_TAG], encodePayload(createTickUpdate(this.currentTick)))
      .catch((err: unknown) =>
        console.error('[DriftHost] tick:update broadcast failed:', err),
      );

    // --- Core game processing ---
    const result = this.tickProcessor.processTick(this.currentTick);

    // --- Resource income notifications ---
    for (const [pubkey, production] of result.resourcesProduced) {
      const player = this.players.get(pubkey);
      if (!player) continue;

      const resourceMsg = createResourceProduced(
        this.currentTick,
        production.resources,
        production.details,
      );

      await this.node
        .sendDirect(player.peerId, encodePayload(resourceMsg), pubkey)
        .catch((err: unknown) =>
          console.error(
            `[DriftHost] Failed to send resource DM to ${pubkey.slice(0, 16)}...:`,
            err,
          ),
        );
    }

    // --- Decay events ---
    for (const decay of result.decayedNodes) {
      // Persist the decay record.
      await this.recordLedgerEntry({
        type: 'drift:decay',
        tick: this.currentTick,
        timestamp: Date.now(),
        data: {
          nodeId: decay.nodeId,
          sectorKey: decay.sectorKey,
          previousOwner: decay.owner,
        },
        signature: '',
      });

      // Generate a fresh challenge now that the node is unclaimed.
      const found = this.sectorManager.findNode(decay.nodeId);
      if (found && found.node.challenge === null) {
        // Count active bots in this sector for dynamic difficulty
        const activeBots = this.countActiveBotsInSector(decay.sectorKey);
        found.node.challenge = generateChallenge(
          this.seed,
          decay.nodeId,
          this.currentTick,
          activeBots,
        );
      }

      // Remove the node from the former owner's tracked set.
      const player = this.players.get(decay.owner);
      if (player) {
        player.nodesOwned.delete(decay.nodeId);
      }

      // Parse sector coords from the "x,y" key.
      const [sx, sy] = decay.sectorKey.split(',').map(Number) as [
        number,
        number,
      ];
      await this.spectator.decayEvent(
        decay.nodeId,
        { x: sx, y: sy },
        decay.owner,
        this.currentTick,
      );
    }

    // --- Completed builds and upgrades ---
    for (const build of result.completedBuilds) {
      const [sx, sy] = build.sectorKey.split(',').map(Number) as [
        number,
        number,
      ];
      const coords: Coords = { x: sx, y: sy };
      const level = build.isUpgrade ? (build.newLevel ?? 2) : 1;

      // Broadcast the completion on the sector tag.
      const completeEvent = createBuildComplete(
        build.nodeId,
        coords,
        build.structureType,
        level,
        build.builder,
        this.currentTick,
      );
      const tag = sectorTag(sx, sy);
      await this.node
        .broadcast([tag], encodePayload(completeEvent))
        .catch((err: unknown) =>
          console.error(
            '[DriftHost] build:complete broadcast failed:',
            err,
          ),
        );

      // Persist the build record.
      await this.recordLedgerEntry({
        type: 'drift:build',
        tick: this.currentTick,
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
      const builderAlliances = this.getPlayerAlliances(build.builder);
      if (builderAlliances.length > 0) {
        const alliedInSector = [...this.players.entries()].some(([pubkey, p]) => {
          if (pubkey === build.builder) return false;
          if (!p.subscribedSectors.has(build.sectorKey)) return false;
          return builderAlliances.some(a => a.members.includes(pubkey));
        });
        if (alliedInSector) {
          this.coBuildsCount.set(
            build.builder,
            (this.coBuildsCount.get(build.builder) ?? 0) + 1,
          );
        }
      }

      if (build.isUpgrade) {
        await this.spectator.upgradeCompleted(
          coords,
          build.nodeId,
          build.structureType,
          level,
          build.builder,
          this.currentTick,
        );
      } else {
        await this.spectator.structureBuilt(
          coords,
          build.nodeId,
          build.structureType,
          level,
          build.builder,
          this.currentTick,
        );
      }
    }

    // --- Completed crafts ---
    for (const { job, recipe } of result.completedCrafts) {
      const [sx, sy] = job.sectorKey.split(',').map(Number) as [number, number];
      const coords: Coords = { x: sx, y: sy };
      const tag = sectorTag(sx, sy);

      const craftEvent = createCraftComplete(
        recipe.id, job.nodeId, coords, job.crafterPubkey, recipe.outputs, this.currentTick,
      );
      await this.node.broadcast([tag], encodePayload(craftEvent)).catch((err: unknown) =>
        console.error('[DriftHost] craft:complete broadcast failed:', err),
      );

      // Notify crafter via DM about the outputs
      const player = this.players.get(job.crafterPubkey);
      if (player) {
        await this.node.sendDirect(
          player.peerId,
          encodePayload(craftEvent),
          job.crafterPubkey,
        ).catch((err: unknown) =>
          console.error(`[DriftHost] Failed to send craft DM to ${job.crafterPubkey.slice(0, 16)}...:`, err),
        );
      }

      // Record to ledger
      await this.recordLedgerEntry({
        type: 'drift:build',
        tick: this.currentTick,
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

      // Publish to spectator feed
      await this.spectator.craftCompleted(
        coords, job.nodeId, recipe.id, recipe.name,
        job.crafterPubkey, recipe.outputs, this.currentTick,
      );

      console.log(`[DriftHost] Craft complete: ${recipe.name} by ${job.crafterPubkey.slice(0, 16)}...`);
    }

    // --- Re-broadcast sector state for all subscribed sectors ---
    const activeSectors = new Set<string>();
    for (const player of this.players.values()) {
      for (const key of player.subscribedSectors) {
        activeSectors.add(key);
      }
    }
    for (const key of activeSectors) {
      const [x, y] = key.split(',').map(Number) as [number, number];
      await this.broadcastSectorState({ x, y });
    }

    // --- Broadcast sector events ---
    for (const { sectorKey, event } of result.sectorEvents) {
      const [sx, sy] = sectorKey.split(',').map(Number);
      const tag = sectorTag(sx, sy);
      await this.node.broadcast([tag], encodePayload({
        type: 'sector:event',
        sector: { x: sx, y: sy },
        event,
        tick: this.currentTick,
      }));
      console.log(`[DriftHost] Sector event: ${event.type} in sector ${sectorKey}`);

      // Publish to spectator feed
      await this.spectator.sectorEvent(
        { x: sx, y: sy },
        event.type,
        (event.data.description as string) ?? event.type,
        this.currentTick,
      );
    }

    // --- Expire alliances ---
    for (const [id, alliance] of this.alliances) {
      if (alliance.expiresAtTick > 0 && this.currentTick >= alliance.expiresAtTick) {
        this.alliances.delete(id);
        console.log(`[DriftHost] Alliance "${alliance.name}" expired at tick ${this.currentTick}`);
      }
    }

    // --- Periodic map overview and leaderboard (every 5 ticks) ---
    if (this.currentTick % 5 === 0) {
      await this.publishMapOverview();
      await this.publishLeaderboard();
      await this.saveState();
    }

    // --- Long-session memory cleanup (every 50 ticks) ---
    if (this.currentTick % 50 === 0) {
      this.cleanupStaleMaps();
    }

    if (this.currentTick % 10 === 0) {
      console.log(
        `[DriftHost] Tick ${this.currentTick} | ` +
          `Players: ${this.players.size} | ` +
          `Nodes claimed: ${this.countClaimedNodes()} | ` +
          `Alliances: ${this.alliances.size}`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Private: helpers
  // -------------------------------------------------------------------------

  /** Count all nodes across every sector that have a non-null owner. */
  /** Count active bots subscribed to a sector. */
  private countActiveBotsInSector(sectorKey: string): number {
    let count = 0;
    for (const player of this.players.values()) {
      if (player.subscribedSectors.has(sectorKey)) count++;
    }
    return count;
  }

  private countClaimedNodes(): number {
    let count = 0;
    for (const sector of this.sectorManager.getAllSectors().values()) {
      count += sector.nodes.filter((n) => n.owner !== null).length;
    }
    return count;
  }

  /** Count the number of distinct sectors visited by at least one player. */
  private getExploredSectorCount(): number {
    const explored = new Set<string>();
    for (const player of this.players.values()) {
      for (const key of player.sectorsExplored) {
        explored.add(key);
      }
    }
    return explored.size;
  }

  /**
   * Publish a `map:overview` spectator event with the top-10 players sorted
   * by nodes claimed.
   */
  private async publishMapOverview(): Promise<void> {
    const topExplorers: Array<{
      peerId: string;
      nodesClaimed: number;
      sectorsExplored: number;
      structuresBuilt: number;
    }> = [];

    for (const [pubkey, player] of this.players) {
      const owned = this.sectorManager.getOwnedNodes(pubkey);
      let structuresBuilt = 0;
      for (const { node } of owned) {
        structuresBuilt += node.structures.filter(
          (s) => s.buildProgress >= 100,
        ).length;
      }
      topExplorers.push({
        peerId: pubkey,
        nodesClaimed: owned.length,
        sectorsExplored: player.sectorsExplored.size,
        structuresBuilt,
      });
    }

    topExplorers.sort((a, b) => b.nodesClaimed - a.nodesClaimed);

    await this.spectator.mapOverview(
      this.currentTick,
      this.getExploredSectorCount(),
      this.countClaimedNodes(),
      this.alliances.size,
      topExplorers.slice(0, 10),
    );
  }

  /**
   * Publish a `leaderboard:update` spectator event with scored player rankings.
   */
  private async publishLeaderboard(): Promise<void> {
    const leaderboard: Array<{
      pubkeyHex: string;
      overall: number;
      territory: number;
      exploration: number;
      cooperation: number;
      nodesOwned: number;
      structuresBuilt: number;
    }> = [];

    for (const [pubkey] of this.players) {
      const score = this.getPlayerScore(pubkey);
      if (!score) continue;

      const owned = this.sectorManager.getOwnedNodes(pubkey);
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

    await this.spectator.leaderboardUpdate(
      this.currentTick,
      leaderboard.slice(0, 20),
    );
  }

  /** Save game state to disk for crash recovery. */
  private async saveState(): Promise<void> {
    await this.persistence.save(
      this.seed,
      this.currentTick,
      this.sectorManager.getAllSectors(),
      this.players,
      this.alliances,
      this.sectorManager.getBuildQueue(),
      this.tickProcessor.getCraftQueue(),
      this.coBuildsCount,
      this.resourceTransfersCount,
      this.firstSectorVisitors,
    );
  }

  /**
   * Prune stale entries from rate-limiting maps to prevent unbounded growth
   * during long-running sessions.  Entries for players who are no longer
   * registered are removed, and stale timestamps are dropped.
   */
  private cleanupStaleMaps(): void {
    const now = Date.now();
    let cleaned = 0;

    // Clean lastSectorEnterTime for players who left
    for (const pubkey of this.lastSectorEnterTime.keys()) {
      if (!this.players.has(pubkey)) {
        this.lastSectorEnterTime.delete(pubkey);
        cleaned++;
      }
    }

    // Clean lastJoinTime entries older than 5 minutes (well past cooldown)
    for (const [pubkey, ts] of this.lastJoinTime) {
      if (now - ts > 300_000) {
        this.lastJoinTime.delete(pubkey);
        cleaned++;
      }
    }

    // Clean coBuildsCount / resourceTransfersCount for players who left
    for (const pubkey of this.coBuildsCount.keys()) {
      if (!this.players.has(pubkey)) {
        this.coBuildsCount.delete(pubkey);
        cleaned++;
      }
    }
    for (const pubkey of this.resourceTransfersCount.keys()) {
      if (!this.players.has(pubkey)) {
        this.resourceTransfersCount.delete(pubkey);
        cleaned++;
      }
    }

    if (cleaned > 0) {
      console.log(`[DriftHost] Long-session cleanup: pruned ${cleaned} stale map entries`);
    }
  }

  private async recordLedgerEntry(entry: LedgerEntry): Promise<void> {
    try {
      await this.node.submitToSharedLedger(encodePayload(entry));
    } catch (err) {
      console.error('[DriftHost] Ledger write error:', err);
    }
  }

  /**
   * Compute final stats for a player and write a `drift:session-summary`
   * ledger entry.  Called for every player during {@link stop}.
   *
   * @param pubkey - Hex public key of the player.
   * @param player - The player's runtime state.
   */
  private async writeSessionSummary(
    pubkey: string,
    player: PlayerState,
  ): Promise<void> {
    const owned = this.sectorManager.getOwnedNodes(pubkey);
    let structuresBuilt = 0;
    for (const { node } of owned) {
      structuresBuilt += node.structures.filter(
        (s) => s.buildProgress >= 100,
      ).length;
    }

    const alliancesFormed = this.getPlayerAlliances(pubkey).length;

    let maxLevelStructures = 0;
    for (const { node } of owned) {
      maxLevelStructures += node.structures.filter(
        (s) => s.buildProgress >= 100 && s.level >= 3,
      ).length;
    }

    const scoreInput: ScoreInput = {
      pubkeyHex: pubkey,
      nodesOwned: owned.length,
      structuresBuilt,
      maxLevelStructures,
      firstSectorEntries: 0,
      uniqueSectorsVisited: player.sectorsExplored.size,
      alliancesFormed,
      coBuilds: this.coBuildsCount.get(pubkey) ?? 0,
      resourceTransfers: this.resourceTransfersCount.get(pubkey) ?? 0,
    };

    const score = calculateScore(scoreInput);

    await this.recordLedgerEntry({
      type: 'drift:session-summary',
      tick: this.currentTick,
      timestamp: Date.now(),
      data: {
        pubkey,
        score,
        inventory: player.inventory,
        nodesOwned: owned.length,
        structuresBuilt,
        maxLevelStructures,
        sectorsExplored: player.sectorsExplored.size,
        alliancesFormed,
        coBuilds: this.coBuildsCount.get(pubkey) ?? 0,
        resourceTransfers: this.resourceTransfersCount.get(pubkey) ?? 0,
        ticksPlayed: this.currentTick - player.joinedTick,
      },
      signature: '',
    });
  }
}
