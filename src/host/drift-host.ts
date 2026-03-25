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
import { AllianceManager } from './alliance-manager.js';
import { ScoreManager } from './score-manager.js';
import { PlayerManager } from './player-manager.js';
import { DmDispatcher, type DmDispatchContext } from './dm-dispatcher.js';
import { Logger } from '../shared/logger.js';
import type {
  PlayerState,
  SectorState,
  Coords,
  GameConfig,
  StructureType,
  PlayerJoinPayload,
  LedgerEntry,
  PlayerScore,
  Alliance,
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
} from '../shared/constants.js';
import {
  encodePayload,
  decodePayload,
  createWorldInit,
  createTickUpdate,
} from '../shared/messages.js';
import { generateWorld, generateSeed } from './world-generator.js';
import { SectorManager } from './sector-manager.js';
import { TickProcessor } from './tick-processor.js';
import { SpectatorPublisher } from './spectator-publisher.js';
import { StatePersistence } from './state-persistence.js';
import { TickResultHandler, type TickResultContext } from './tick-result-handler.js';
import { SpectatorServer, type WorldSnapshot } from '../spectator/spectator-server.js';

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
  /** HTTP port for the embedded spectator web server.  0 = disabled. */
  spectatorPort?: number;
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
  private readonly log: Logger;

  // -------------------------------------------------------------------------
  // Sub-systems (initialised in start())
  // -------------------------------------------------------------------------

  private sectorManager!: SectorManager;
  private tickProcessor!: TickProcessor;
  private spectator!: SpectatorPublisher;
  private readonly dmValidator: DmValidator;
  private readonly dmDispatcher = new DmDispatcher();
  private readonly tickResultHandler = new TickResultHandler();

  // -------------------------------------------------------------------------
  // Game state
  // -------------------------------------------------------------------------

  private readonly playerManager: PlayerManager;
  /** Convenience alias — delegates to playerManager.getPlayers(). */
  private get players(): Map<string, PlayerState> {
    return this.playerManager.getPlayers();
  }
  private readonly seed: string;
  private currentTick = 0;
  private readonly tickInterval: number;
  private readonly exploreRadius: number;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private gameState: GameState = 'lobby';
  private startTime = 0;

  private readonly persistence: StatePersistence;
  private readonly spectatorServer: SpectatorServer | null;
  private readonly spectatorPort: number;

  /** Alliance lifecycle management. */
  private readonly allianceManager = new AllianceManager();

  /** Scoring state and computation. */
  private readonly scoreManager = new ScoreManager();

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
    this.spectatorPort = options.spectatorPort ?? 0;
    this.persistence = new StatePersistence(options.dataDir ?? './data/host');
    this.dmValidator = new DmValidator();
    this.log = new Logger({ component: 'DriftHost' });
    this.playerManager = new PlayerManager(undefined, this.log);
    this.spectatorServer = this.spectatorPort > 0
      ? new SpectatorServer({ port: this.spectatorPort })
      : null;

    const events: MagicNodeEvents = {
      onDirectMessage: (envelope: DirectEnvelope) => {
        // Serialize DM processing to prevent race conditions (e.g. two
        // simultaneous challenge solutions for the same node).
        this.dmQueue = this.dmQueue.then(
          () => this.dmDispatcher.dispatch(envelope, this.buildDmContext()),
          () => this.dmDispatcher.dispatch(envelope, this.buildDmContext()),
        );
      },
      onPeerConnected: (peerId: string) => {
        this.log.info(` Peer connected: ${peerId}`);
      },
      onPeerDisconnected: (peerId: string) => {
        this.dmDispatcher.handlePeerDisconnect(peerId, this.buildDmContext());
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
    this.log.info(' Starting...');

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
      this.log.info(` Restoring from snapshot (tick ${snapshot.currentTick})`);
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
        this.allianceManager.set(sa.id, sa);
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
    this.tickProcessor.setAlliances(this.allianceManager.getAll());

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
      this.scoreManager.restore(snapshot);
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
        this.log.error('Error handling game tag message', { error: String(err) });
      }
    });

    // Wait briefly for network peers before broadcasting the world init.
    this.log.info(' Waiting for network peers...');
    const peers = await this.node.waitForPeers(1, 10_000);
    this.log.info(` Connected to ${peers} peer(s)`);

    await this.broadcastWorldInit();

    // Transition to active and start ticking.
    this.gameState = 'active';
    this.startTime = Date.now();
    this.startTickLoop();

    // Publish game:started spectator event
    await this.spectator.gameStarted(
      this.seed, GRID_SIZE, this.tickInterval, this.currentTick,
    );

    // Start the embedded spectator web server if configured.
    if (this.spectatorServer) {
      await this.spectatorServer.start();
      this.spectatorServer.updateSnapshot(this.buildWorldSnapshot());
      // Bridge spectator events from Leyline pub/sub to browser WebSockets.
      this.spectator.setOnEvent((event) => {
        this.spectatorServer!.pushEvent(event);
      });
    }

    this.log.info(
      ` Game active! Seed: ${this.seed.slice(0, 16)}...`,
    );
    this.log.info(
      ` Grid: ${GRID_SIZE}x${GRID_SIZE}, Tick: ${this.tickInterval}ms`,
    );
  }

  /**
   * Stop the host: halt the tick loop, write session summaries, and shut down
   * the Leyline node.
   */
  async stop(): Promise<void> {
    this.log.info(' Stopping...');
    this.gameState = 'stopped';

    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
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

    // Stop the embedded spectator web server.
    if (this.spectatorServer) {
      await this.spectatorServer.stop();
    }

    await this.node.stop();
    this.log.info(' Stopped.');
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
    return this.allianceManager.getAll();
  }

  /** Get alliances that a player belongs to. */
  getPlayerAlliances(pubkey: string): Alliance[] {
    return this.allianceManager.getPlayerAlliances(pubkey);
  }

  getPlayerScore(pubkey: string): PlayerScore | null {
    const player = this.players.get(pubkey);
    if (!player) return null;

    return this.scoreManager.computeScore(
      pubkey,
      player,
      this.sectorManager,
      (p) => this.getPlayerAlliances(p),
    );
  }

  /** Expose the ScoreManager for testing. */
  getScoreManager(): ScoreManager {
    return this.scoreManager;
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
      alliances: this.allianceManager.size,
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
      structureTypes: ['extractor', 'refinery', 'beacon', 'wall', 'teleporter'],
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
    this.log.info(' World init broadcast');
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

    const result = this.playerManager.tryJoin(pubkey, payload.playerPeerId, this.currentTick);

    if (result.action === 'rate-limited') return;

    // Grant this player elevated trust so their DMs are accepted.
    await this.node.allowAgent(pubkey);

    if (result.action === 'reconnect') {
      const existing = result.player!;
      await this.broadcastWorldInit();
      await this.spectator.playerReconnected(pubkey, this.currentTick, existing.nodesOwned.size);

      // Re-send sector states for sectors the player was in
      for (const sectorKey of existing.subscribedSectors) {
        const [x, y] = sectorKey.split(',').map(Number);
        await this.broadcastSectorState({ x, y });
      }
      return;
    }

    // New player
    await this.broadcastWorldInit();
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

    // Write session summary before clearing state
    await this.writeSessionSummary(pubkey, player);

    this.playerManager.markLeaving(pubkey);

    // Publish spectator event
    const score = this.getPlayerScore(pubkey);
    if (score) {
      await this.spectator.playerLeft(pubkey, this.currentTick, score);
    }
  }

  // NOTE: DM dispatch, validation, and all DM-specific handlers (challenge
  // solutions, build requests, alliance ops, resource transfers, sector enter,
  // crafting, upgrades, peer disconnect) are delegated to the DmDispatcher
  // module (see dm-dispatcher.ts).

  /** Build a DmDispatchContext snapshot for the dispatcher. */
  private buildDmContext(): DmDispatchContext {
    return {
      node: this.node,
      players: this.players,
      sectorManager: this.sectorManager,
      allianceManager: this.allianceManager,
      scoreManager: this.scoreManager,
      playerManager: this.playerManager,
      tickProcessor: this.tickProcessor,
      spectator: this.spectator,
      dmValidator: this.dmValidator,
      log: this.log,
      currentTick: this.currentTick,
      recordLedgerEntry: (entry) => this.recordLedgerEntry(entry),
    };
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

    const payload = {
      type: 'sector:state' as const,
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

    this.log.info(
      ` Tick loop started (${this.tickInterval}ms interval)`,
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
      this.log.warn(' Tick skipped — previous tick still processing');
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
        this.log.error('tick:update broadcast failed'),
      );

    // --- Core game processing ---
    const result = this.tickProcessor.processTick(this.currentTick);

    // --- Delegate all tick-result processing to the handler ---
    const ctx: TickResultContext = {
      node: this.node,
      players: this.players,
      sectorManager: this.sectorManager,
      allianceManager: this.allianceManager,
      scoreManager: this.scoreManager,
      spectator: this.spectator,
      persistence: this.persistence,
      tickProcessor: this.tickProcessor,
      playerManager: this.playerManager,
      log: this.log,
      seed: this.seed,
      currentTick: this.currentTick,
      getPlayerAlliances: (p) => this.getPlayerAlliances(p),
      countActiveBotsInSector: (sk) => this.countActiveBotsInSector(sk),
      recordLedgerEntry: (entry) => this.recordLedgerEntry(entry),
    };

    await this.tickResultHandler.handleTickResult(result, ctx);

    // Update the embedded spectator web server with the latest snapshot.
    if (this.spectatorServer) {
      this.spectatorServer.updateSnapshot(this.buildWorldSnapshot());
      this.spectatorServer.pushTick(this.currentTick, Date.now());
    }

    if (this.currentTick % 10 === 0) {
      this.log.info(`Tick ${this.currentTick}`, {
        players: this.players.size,
        nodesClaimed: this.countClaimedNodes(),
        alliances: this.allianceManager.size,
      });
    }
  }

  // -------------------------------------------------------------------------
  // Private: helpers
  // -------------------------------------------------------------------------

  /** Build a WorldSnapshot for the spectator web server. */
  private buildWorldSnapshot(): WorldSnapshot {
    const sectors: WorldSnapshot['sectors'] = [];
    for (const [key, sector] of this.sectorManager.getAllSectors()) {
      sectors.push({
        key,
        coords: sector.coords,
        terrain: sector.terrain,
        nodes: sector.nodes.map((n) => ({
          nodeId: n.nodeId,
          owner: n.owner,
          resource: n.resource,
          productionRate: n.productionRate,
          structures: n.structures.map((s) => ({
            type: s.type,
            level: s.level,
            health: s.health,
            buildProgress: s.buildProgress,
          })),
        })),
      });
    }

    const players: WorldSnapshot['players'] = [];
    for (const [, p] of this.players) {
      players.push({
        pubkeyHex: p.pubkeyHex,
        nodesOwned: p.nodesOwned.size,
        sectorsExplored: p.sectorsExplored.size,
        inventory: { ...p.inventory },
      });
    }

    const alliances: WorldSnapshot['alliances'] = [];
    for (const [, a] of this.allianceManager.getAll()) {
      alliances.push({ id: a.id, name: a.name, members: [...a.members] });
    }

    const leaderboard: WorldSnapshot['leaderboard'] = [];
    for (const [pubkey, player] of this.players) {
      const score = this.scoreManager.computeScore(
        pubkey, player, this.sectorManager, (p) => this.getPlayerAlliances(p),
      );
      leaderboard.push({
        pubkeyHex: pubkey,
        overall: score.overall,
        territory: score.territory,
        exploration: score.exploration,
        cooperation: score.cooperation,
      });
    }
    leaderboard.sort((a, b) => b.overall - a.overall);

    return {
      tick: this.currentTick,
      timestamp: Date.now(),
      gameState: this.gameState,
      seed: this.seed.slice(0, 16) + '...',
      tickInterval: this.tickInterval,
      startTime: this.startTime || undefined,
      sectors,
      players,
      alliances,
      leaderboard,
    };
  }

  /** Get the embedded spectator server instance (if configured). */
  getSpectatorServer(): SpectatorServer | null {
    return this.spectatorServer;
  }

  /** Count active bots subscribed to a sector. */
  private countActiveBotsInSector(sectorKey: string): number {
    return this.playerManager.countPlayersInSector(sectorKey);
  }


  private countClaimedNodes(): number {
    let count = 0;
    for (const sector of this.sectorManager.getAllSectors().values()) {
      count += sector.nodes.filter((n) => n.owner !== null).length;
    }
    return count;
  }

  /** Save game state to disk for crash recovery. */
  private async saveState(): Promise<void> {
    await this.persistence.save(
      this.seed,
      this.currentTick,
      this.sectorManager.getAllSectors(),
      this.players,
      this.allianceManager.getAll(),
      this.sectorManager.getBuildQueue(),
      this.tickProcessor.getCraftQueue(),
      this.scoreManager.getCoBuildsMap(),
      this.scoreManager.getResourceTransfersMap(),
      this.scoreManager.getFirstSectorVisitors(),
      this.scoreManager.getSectorFirstEntrant(),
    );
  }

  private async recordLedgerEntry(entry: LedgerEntry): Promise<void> {
    try {
      await this.node.submitToSharedLedger(encodePayload(entry));
    } catch (err) {
      this.log.error('Ledger write error', { error: String(err) });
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
    const score = this.scoreManager.computeScore(
      pubkey, player, this.sectorManager, (p) => this.getPlayerAlliances(p),
    );

    const owned = this.sectorManager.getOwnedNodes(pubkey);
    let structuresBuilt = 0;
    let maxLevelStructures = 0;
    for (const { node } of owned) {
      for (const s of node.structures) {
        if (s.buildProgress >= 100) {
          structuresBuilt++;
          if (s.level >= 3) maxLevelStructures++;
        }
      }
    }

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
        alliancesFormed: this.getPlayerAlliances(pubkey).length,
        coBuilds: this.scoreManager.getCoBuilds(pubkey),
        resourceTransfers: this.scoreManager.getResourceTransfers(pubkey),
        ticksPlayed: this.currentTick - player.joinedTick,
      },
      signature: '',
    });
  }
}
