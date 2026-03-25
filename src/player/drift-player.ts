/**
 * DriftPlayer - Autonomous player bot for The Drift game.
 *
 * Uses MagicNode composition to connect to the Leyline P2P network, discover
 * a game host, join the game, and autonomously explore sectors, solve hash-
 * preimage challenges to claim nodes, and build structures.
 *
 * Lifecycle:
 *   1. `start()` - boots MagicNode, waits for peers, discovers host, sends join.
 *   2. Action loop fires every 5 s: solve challenge → build → explore.
 *   3. `stop()` - cancels the action loop, shuts MagicNode down cleanly.
 *
 * Message handling is delegated to {@link PlayerMessageHandler}.
 * The autonomous decision cycle is delegated to {@link PlayerActionEngine}.
 */

import { MagicNode, type MagicNodeEvents, type DirectEnvelope } from 'leyline';
import type {
  Coords,
  NodeState,
  ResourceInventory,
  SectorStatePayload,
  GameConfig,
} from '../shared/types.js';
import { GAME_TAG, sectorTag } from '../shared/constants.js';
import { Logger } from '../shared/logger.js';
import { encodePayload, decodePayload, createSectorEnter } from '../shared/messages.js';
import { Explorer } from './explorer.js';
import { Solver } from './solver.js';
import { Builder } from './builder.js';
import { PlayerMessageHandler } from './player-message-handler.js';
import { PlayerActionEngine } from './player-action-engine.js';

// ---------------------------------------------------------------------------
// Public option types
// ---------------------------------------------------------------------------

/** Construction options for {@link DriftPlayer}. */
export interface DriftPlayerOptions {
  /** Directory used by MagicNode for key material and peer data. */
  dataDir?: string;
  /** TCP port for the libp2p listener; 0 = OS-assigned ephemeral port. */
  port?: number;
}

// ---------------------------------------------------------------------------
// DriftPlayer
// ---------------------------------------------------------------------------

/**
 * Autonomous player bot for The Drift.
 *
 * Composes a {@link MagicNode} rather than inheriting from it so that the
 * public surface area of this class is controlled explicitly.
 */
export class DriftPlayer {
  // --- Leyline node (composition, not inheritance) ---
  private readonly node: MagicNode;
  private readonly log = new Logger({ component: 'DriftPlayer' });

  // --- Strategy helpers ---
  private readonly explorer: Explorer;
  private readonly solver: Solver;
  private readonly builder: Builder;

  // --- Extracted modules ---
  private readonly messageHandler: PlayerMessageHandler;
  private readonly actionEngine: PlayerActionEngine;

  // --- Game state ---
  hostPeerId: string | null = null;
  hostPubkeyHex: string | null = null;
  worldSeed: string | null = null;
  gameConfig: GameConfig | null = null;
  inventory: ResourceInventory = { CRYSTAL: 0 };
  /** nodeId → NodeState for all nodes the local player currently owns. */
  readonly ownedNodes: Map<string, NodeState> = new Map();
  /** Most recent sector:state payload received from the host. */
  currentSectorState: SectorStatePayload | null = null;

  // --- Alliance state ---
  /** Pubkey hex of players we are allied with. */
  readonly allies: Set<string> = new Set();
  /** Pubkey hex of players we've already proposed to (avoid spam). */
  readonly proposedTo: Set<string> = new Set();
  /** Other player pubkeys observed owning nodes in current sector. */
  readonly nearbyPlayers: Set<string> = new Set();

  // --- Loop control ---
  running = false;
  private actionLoop: ReturnType<typeof setInterval> | null = null;
  /** Timestamp when the last sector:enter was sent (for timeout detection). */
  sectorEnteredAt = 0;

  /** Whether the player is attempting reconnection. */
  reconnecting = false;
  /** Number of reconnection attempts since last successful connection. */
  private reconnectAttempts = 0;
  private static readonly MAX_RECONNECT_ATTEMPTS = 5;
  private static readonly RECONNECT_DELAY_MS = 5_000;

  // ---------------------------------------------------------------------------
  // Construction
  // ---------------------------------------------------------------------------

  constructor(options: DriftPlayerOptions = {}) {
    this.explorer = new Explorer();
    this.solver = new Solver();
    this.builder = new Builder();

    const events: MagicNodeEvents = {
      onDirectMessage: (envelope: DirectEnvelope) =>
        this.messageHandler.handleDirectMessage(envelope),
      onPeerDisconnected: (peerId: string) => {
        if (this.hostPeerId === peerId) {
          this.log.info(' Host disconnected! Will attempt reconnect...');
          void this.attemptReconnect();
        }
      },
    };

    this.node = new MagicNode(
      {
        dataDir: options.dataDir ?? `./data/player-${Date.now()}`,
        subscribedTags: [GAME_TAG],
        listenAddresses: [`/ip4/0.0.0.0/tcp/${options.port ?? 0}`],
      },
      events,
    );

    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;

    // Build the context object that both extracted modules share.
    // Getters/setters proxy mutable state back to `this` (via `self`).
    const ctx = {
      log: this.log,
      explorer: this.explorer,
      solver: this.solver,
      builder: this.builder,
      getPublicKeyHex: () => this.node.getPublicKeyHex(),
      get hostPeerId() { return self.hostPeerId; },
      set hostPeerId(v: string | null) { self.hostPeerId = v; },
      get hostPubkeyHex() { return self.hostPubkeyHex; },
      set hostPubkeyHex(v: string | null) { self.hostPubkeyHex = v; },
      get worldSeed() { return self.worldSeed; },
      set worldSeed(v: string | null) { self.worldSeed = v; },
      get gameConfig() { return self.gameConfig; },
      set gameConfig(v: GameConfig | null) { self.gameConfig = v; },
      get inventory() { return self.inventory; },
      set inventory(v: ResourceInventory) { self.inventory = v; },
      get currentSectorState() { return self.currentSectorState; },
      set currentSectorState(v: SectorStatePayload | null) { self.currentSectorState = v; },
      get sectorEnteredAt() { return self.sectorEnteredAt; },
      set sectorEnteredAt(v: number) { self.sectorEnteredAt = v; },
      allies: this.allies,
      proposedTo: this.proposedTo,
      nearbyPlayers: this.nearbyPlayers,
      ownedNodes: this.ownedNodes,
      get running() { return self.running; },
      get reconnecting() { return self.reconnecting; },
      enterSector: (coords: Coords) => this.enterSector(coords),
      attemptReconnect: () => this.attemptReconnect(),
      allowAgent: (pubkeyHex: string) => this.node.allowAgent(pubkeyHex),
      sendDirect: (peerId: string, payload: Uint8Array, pubkeyHex?: string) =>
        this.node.sendDirect(peerId, payload, pubkeyHex),
    };

    this.messageHandler = new PlayerMessageHandler(ctx);
    this.actionEngine = new PlayerActionEngine(ctx);
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  /**
   * Start the player bot.
   *
   * Boots the underlying MagicNode, waits for at least one network peer,
   * discovers a game host via service discovery, sends a join broadcast, and
   * starts the autonomous action loop.
   */
  async start(): Promise<void> {
    this.log.info(' Starting...');
    await this.node.start();

    // Allow messages on the lobby tag so the host can reach us.
    await this.node.allowTagOpen(GAME_TAG);

    // Listen for world:init broadcasts on the lobby tag.
    this.node.onTag(GAME_TAG, (msg) => {
      try {
        const payload = decodePayload<{ type: string }>(msg.payload);
        this.messageHandler.handleGameTagMessage(payload);
      } catch (err) {
        this.log.error('Error handling game tag message', { error: String(err) });
      }
    });

    // Block until at least one peer is reachable (15 s timeout).
    this.log.info(' Waiting for network peers...');
    await this.node.waitForPeers(1, 15_000);

    // Discover a game host and send the join announcement.
    await this.discoverAndJoin();

    this.running = true;
    this.startActionLoop();

    this.log.info(' Active and exploring!');
  }

  /**
   * Stop the player bot cleanly.
   *
   * Cancels the action loop and shuts the underlying MagicNode down.
   */
  async stop(): Promise<void> {
    this.log.info(' Stopping...');
    this.running = false;

    if (this.actionLoop !== null) {
      clearInterval(this.actionLoop);
      this.actionLoop = null;
    }

    // Send player:leave so the host can write a session summary immediately
    // instead of waiting for a transport-level disconnect.
    try {
      await this.node.broadcast([GAME_TAG], encodePayload({
        type: 'player:leave',
        playerPubkeyHex: this.node.getPublicKeyHex(),
        timestamp: Date.now(),
      }));
    } catch {
      // Best-effort: if the network is already down, the host will
      // detect the disconnect via the transport callback.
    }

    await this.node.stop();
    this.log.info(' Stopped.');
  }

  // ---------------------------------------------------------------------------
  // Public accessors
  // ---------------------------------------------------------------------------

  /** Current resource balances. */
  getInventory(): ResourceInventory {
    return this.inventory;
  }

  /** All nodes currently owned by this player, keyed by nodeId. */
  getOwnedNodes(): Map<string, NodeState> {
    return this.ownedNodes;
  }

  /** Underlying exploration strategy helper. */
  getExplorer(): Explorer {
    return this.explorer;
  }

  /** Underlying challenge-solving helper. */
  getSolver(): Solver {
    return this.solver;
  }

  /** Underlying build-decision helper. */
  getBuilder(): Builder {
    return this.builder;
  }

  /** Direct access to the composed MagicNode (e.g. for testing). */
  getNode(): MagicNode {
    return this.node;
  }

  /** Whether the action loop is currently active. */
  isRunning(): boolean {
    return this.running;
  }

  /** Get current allies. */
  getAllies(): Set<string> {
    return this.allies;
  }

  /** Whether the player is currently reconnecting. */
  isReconnecting(): boolean {
    return this.reconnecting;
  }

  /** The extracted message handler (exposed for testing). */
  getMessageHandler(): PlayerMessageHandler {
    return this.messageHandler;
  }

  /** The extracted action engine (exposed for testing). */
  getActionEngine(): PlayerActionEngine {
    return this.actionEngine;
  }

  // ---------------------------------------------------------------------------
  // Private: host discovery and join
  // ---------------------------------------------------------------------------

  /**
   * Query service discovery for a Drift game host.
   * If a host is found, trust its public key and record its peer info.
   * Regardless, broadcast a player:join so any listening host can register us.
   */
  private async discoverAndJoin(): Promise<void> {
    this.log.info(' Discovering game hosts...');

    const services = await this.node.discoverServices({ tags: [GAME_TAG] });

    if (services.length > 0) {
      const host = services[0];
      this.hostPeerId = host.providerPeerId;
      this.hostPubkeyHex = host.providerPubkey;
      this.log.info(
        ` Found host: ${this.hostPeerId.slice(0, 16)}...`,
      );

      // Allow encrypted messages from the host.
      if (this.hostPubkeyHex) {
        await this.node.allowAgent(this.hostPubkeyHex);
      }
    } else {
      this.log.info('No hosts found via discovery, waiting for world:init broadcast...');
    }

    const joinPayload = {
      type: 'player:join' as const,
      playerPeerId: this.node.getFingerprint(),
      playerPubkeyHex: this.node.getPublicKeyHex(),
      timestamp: Date.now(),
      signature: '',
    };

    await this.node.broadcast([GAME_TAG], encodePayload(joinPayload));
    this.log.info(' Join message broadcast.');
  }

  // ---------------------------------------------------------------------------
  // Private: sector entry
  // ---------------------------------------------------------------------------

  /**
   * Subscribe to a sector tag, register event handlers for that sector's
   * messages, and notify the host that we are entering.
   */
  private async enterSector(coords: Coords): Promise<void> {
    const tag = sectorTag(coords.x, coords.y);

    this.node.subscribe(tag);
    await this.node.allowTagOpen(tag);

    this.node.onTag(tag, (msg) => {
      try {
        const payload = decodePayload<{ type: string }>(msg.payload);
        this.messageHandler.handleSectorTagMessage(payload);
      } catch (err) {
        this.log.error(`Error handling sector tag message (${tag})`, { error: String(err) });
      }
    });

    this.explorer.markVisited(coords);
    this.currentSectorState = null;
    this.sectorEnteredAt = Date.now();

    // Inform the host so it can push sector:state to us.
    if (this.hostPeerId !== null) {
      const enterPayload = createSectorEnter(coords, this.node.getPublicKeyHex());
      await this.node.sendDirect(
        this.hostPeerId,
        encodePayload(enterPayload),
        this.hostPubkeyHex ?? undefined,
      );
    }

    this.log.info(` Entered sector (${coords.x}, ${coords.y}).`);
  }

  // ---------------------------------------------------------------------------
  // Private: autonomous action loop
  // ---------------------------------------------------------------------------

  /** Start the recurring action loop (fires every 5 seconds). */
  private startActionLoop(): void {
    this.actionLoop = setInterval(() => {
      if (!this.running) return;
      void this.actionEngine.execute().catch((err) => {
        this.log.error('Action loop error', { error: String(err) });
      });
    }, 5_000);
  }

  // ---------------------------------------------------------------------------
  // Private: reconnection
  // ---------------------------------------------------------------------------

  /**
   * Attempt to reconnect to the host after a disconnect.
   * Uses exponential backoff with a maximum number of retries.
   */
  async attemptReconnect(): Promise<void> {
    if (this.reconnecting || !this.running) return;
    this.reconnecting = true;

    while (this.reconnectAttempts < DriftPlayer.MAX_RECONNECT_ATTEMPTS && this.running) {
      this.reconnectAttempts++;
      const delay = DriftPlayer.RECONNECT_DELAY_MS * this.reconnectAttempts;
      this.log.info(
        ` Reconnect attempt ${this.reconnectAttempts}/${DriftPlayer.MAX_RECONNECT_ATTEMPTS} in ${delay / 1000}s...`,
      );

      await new Promise(resolve => setTimeout(resolve, delay));
      if (!this.running) break;

      try {
        // Try to re-discover the host
        const services = await this.node.discoverServices({ tags: [GAME_TAG] });
        if (services.length > 0) {
          const host = services[0];
          this.hostPeerId = host.providerPeerId;
          this.hostPubkeyHex = host.providerPubkey;

          if (this.hostPubkeyHex) {
            await this.node.allowAgent(this.hostPubkeyHex);
          }

          // Re-send join to register with the host again
          const joinPayload = {
            type: 'player:join' as const,
            playerPeerId: this.node.getFingerprint(),
            playerPubkeyHex: this.node.getPublicKeyHex(),
            timestamp: Date.now(),
            signature: '',
          };
          await this.node.broadcast([GAME_TAG], encodePayload(joinPayload));

          this.log.info(' Reconnected to host!');
          this.reconnecting = false;
          this.reconnectAttempts = 0;
          return;
        }
      } catch (err) {
        this.log.error(`Reconnect attempt ${this.reconnectAttempts} failed`, { error: String(err) });
      }
    }

    this.reconnecting = false;
    if (this.reconnectAttempts >= DriftPlayer.MAX_RECONNECT_ATTEMPTS) {
      this.log.error('Max reconnect attempts reached. Giving up.');
    }
  }
}
