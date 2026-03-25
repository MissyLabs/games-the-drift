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
 */

import { MagicNode, type MagicNodeEvents, type DirectEnvelope } from 'leyline';
import type {
  Coords,
  WorldInitPayload,
  SectorStatePayload,
  NodeClaimedPayload,
  BuildCompletePayload,
  ResourceProducedPayload,
  BuildRejectedPayload,
  ChallengeAlreadyClaimedPayload,
  AllianceProposePayload,
  AllianceTerms,
  NodeState,
  ResourceInventory,
  GameConfig,
} from '../shared/types.js';
import { GAME_TAG, sectorTag } from '../shared/constants.js';
import { encodePayload, decodePayload, createSectorEnter } from '../shared/messages.js';
import { Explorer } from './explorer.js';
import { Solver } from './solver.js';
import { Builder } from './builder.js';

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

  // --- Strategy helpers ---
  private readonly explorer: Explorer;
  private readonly solver: Solver;
  private readonly builder: Builder;

  // --- Game state ---
  private hostPeerId: string | null = null;
  private hostPubkeyHex: string | null = null;
  private worldSeed: string | null = null;
  private gameConfig: GameConfig | null = null;
  private inventory: ResourceInventory = { CRYSTAL: 0 };
  /** nodeId → NodeState for all nodes the local player currently owns. */
  private readonly ownedNodes: Map<string, NodeState> = new Map();
  /** Most recent sector:state payload received from the host. */
  private currentSectorState: SectorStatePayload | null = null;

  // --- Alliance state ---
  /** Pubkey hex of players we are allied with. */
  private readonly allies: Set<string> = new Set();
  /** Pubkey hex of players we've already proposed to (avoid spam). */
  private readonly proposedTo: Set<string> = new Set();
  /** Other player pubkeys observed owning nodes in current sector. */
  private readonly nearbyPlayers: Set<string> = new Set();

  // --- Loop control ---
  private running = false;
  private actionLoop: ReturnType<typeof setInterval> | null = null;
  /** Timestamp when the last sector:enter was sent (for timeout detection). */
  private sectorEnteredAt = 0;

  /** Whether the player is attempting reconnection. */
  private reconnecting = false;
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
        this.handleDirectMessage(envelope),
      onPeerDisconnected: (peerId: string) => {
        if (this.hostPeerId === peerId) {
          console.log('[DriftPlayer] Host disconnected! Will attempt reconnect...');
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
    console.log('[DriftPlayer] Starting...');
    await this.node.start();

    // Allow messages on the lobby tag so the host can reach us.
    await this.node.allowTagOpen(GAME_TAG);

    // Listen for world:init broadcasts on the lobby tag.
    this.node.onTag(GAME_TAG, (msg) => {
      try {
        const payload = decodePayload<{ type: string }>(msg.payload);
        if (payload.type === 'world:init') {
          this.handleWorldInit(payload as unknown as WorldInitPayload);
        } else if (payload.type === 'alliance:formed') {
          const formed = payload as unknown as { members: string[] };
          const myPubkey = this.node.getPublicKeyHex();
          if (formed.members?.includes(myPubkey)) {
            for (const m of formed.members) {
              if (m !== myPubkey) this.allies.add(m);
            }
            console.log(`[DriftPlayer] Alliance formed! Allies: ${this.allies.size}`);
          }
        }
      } catch (err) {
        console.error('[DriftPlayer] Error handling game tag message:', err);
      }
    });

    // Block until at least one peer is reachable (15 s timeout).
    console.log('[DriftPlayer] Waiting for network peers...');
    await this.node.waitForPeers(1, 15_000);

    // Discover a game host and send the join announcement.
    await this.discoverAndJoin();

    this.running = true;
    this.startActionLoop();

    console.log('[DriftPlayer] Active and exploring!');
  }

  /**
   * Stop the player bot cleanly.
   *
   * Cancels the action loop and shuts the underlying MagicNode down.
   */
  async stop(): Promise<void> {
    console.log('[DriftPlayer] Stopping...');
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
    console.log('[DriftPlayer] Stopped.');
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

  // ---------------------------------------------------------------------------
  // Private: host discovery and join
  // ---------------------------------------------------------------------------

  /**
   * Query service discovery for a Drift game host.
   * If a host is found, trust its public key and record its peer info.
   * Regardless, broadcast a player:join so any listening host can register us.
   */
  private async discoverAndJoin(): Promise<void> {
    console.log('[DriftPlayer] Discovering game hosts...');

    const services = await this.node.discoverServices({ tags: [GAME_TAG] });

    if (services.length > 0) {
      const host = services[0];
      this.hostPeerId = host.providerPeerId;
      this.hostPubkeyHex = host.providerPubkey;
      console.log(
        `[DriftPlayer] Found host: ${this.hostPeerId.slice(0, 16)}...`,
      );

      // Allow encrypted messages from the host.
      if (this.hostPubkeyHex) {
        await this.node.allowAgent(this.hostPubkeyHex);
      }
    } else {
      console.log(
        '[DriftPlayer] No hosts found via discovery, waiting for world:init broadcast...',
      );
    }

    // Build a minimal join payload.  The host authenticates us via the
    // Ed25519 signature that MagicNode attaches to every broadcast; we do
    // not have access to the raw private key here, so we leave the
    // application-level signature field empty and rely on the transport layer.
    const joinPayload = {
      type: 'player:join' as const,
      playerPeerId: this.node.getFingerprint(),
      playerPubkeyHex: this.node.getPublicKeyHex(),
      timestamp: Date.now(),
      signature: '',
    };

    await this.node.broadcast([GAME_TAG], encodePayload(joinPayload));
    console.log('[DriftPlayer] Join message broadcast.');
  }

  // ---------------------------------------------------------------------------
  // Private: game-message handlers
  // ---------------------------------------------------------------------------

  /**
   * Handle a `world:init` payload received from the host.
   * Idempotent: ignored if the world has already been initialised.
   */
  private handleWorldInit(payload: WorldInitPayload): void {
    if (this.worldSeed !== null) return;

    this.worldSeed = payload.seed;
    this.gameConfig = payload.config;
    this.hostPeerId = this.hostPeerId ?? payload.hostPeerId;
    this.hostPubkeyHex = this.hostPubkeyHex ?? payload.hostPubkeyHex;

    // Trust the host key in case we discovered it here rather than via
    // service discovery.
    if (payload.hostPubkeyHex) {
      // allowAgent is async but fire-and-forget is safe here; the trust
      // update will be in effect before the next DM arrives.
      void this.node.allowAgent(payload.hostPubkeyHex);
    }

    console.log(
      `[DriftPlayer] World initialised. Seed: ${this.worldSeed.slice(0, 16)}...`,
    );

    // Begin exploration at the centre of the grid.
    const startSector = this.explorer.chooseStartingSector();
    void this.enterSector(startSector);
  }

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
        switch (payload.type) {
          case 'sector:state':
            this.handleSectorState(payload as unknown as SectorStatePayload);
            break;
          case 'node:claimed':
            this.handleNodeClaimed(payload as unknown as NodeClaimedPayload);
            break;
          case 'build:complete':
            this.handleBuildComplete(payload as unknown as BuildCompletePayload);
            break;
          default:
            break;
        }
      } catch (err) {
        console.error(
          `[DriftPlayer] Error handling sector tag message (${tag}):`,
          err,
        );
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

    console.log(`[DriftPlayer] Entered sector (${coords.x}, ${coords.y}).`);
  }

  /** Update local sector snapshot on every host push. */
  private handleSectorState(payload: SectorStatePayload): void {
    this.currentSectorState = payload;
    this.sectorEnteredAt = 0; // Clear timeout since we received state

    // Record terrain for smarter exploration decisions
    if (payload.terrain && payload.sector) {
      this.explorer.recordTerrain(
        payload.sector,
        payload.terrain as import('../shared/types.js').TerrainType,
      );
    }
  }

  /**
   * React to a node:claimed broadcast.
   * If the new owner is us, record the node in `ownedNodes`.
   */
  private handleNodeClaimed(payload: NodeClaimedPayload): void {
    const myPubkey = this.node.getPublicKeyHex();
    if (payload.owner === myPubkey) {
      console.log(`[DriftPlayer] Successfully claimed node ${payload.nodeId}!`);
      // The full NodeState will arrive in the next sector:state push; the
      // map is populated/refreshed there via doAutonomousAction.
    }
  }

  /**
   * React to a build:complete broadcast.
   * Logs a confirmation when the completed structure belongs to us.
   */
  private handleBuildComplete(payload: BuildCompletePayload): void {
    const myPubkey = this.node.getPublicKeyHex();
    if (payload.builtBy === myPubkey) {
      console.log(
        `[DriftPlayer] Build complete: ${payload.structure} on ${payload.nodeId} (tick ${payload.tick}).`,
      );
    }
  }

  /**
   * Dispatch incoming encrypted DMs from the host to the appropriate handler.
   */
  private handleDirectMessage(envelope: DirectEnvelope): void {
    try {
      const payload = decodePayload<{ type: string }>(envelope.payload);

      switch (payload.type) {
        case 'resource:produced': {
          const rp = payload as unknown as ResourceProducedPayload;
          for (const [res, amt] of Object.entries(rp.resources)) {
            this.inventory[res] = (this.inventory[res] ?? 0) + amt;
          }
          console.log(
            `[DriftPlayer] Resources received: +${JSON.stringify(rp.resources)} ` +
              `(total: ${JSON.stringify(this.inventory)})`,
          );
          break;
        }

        case 'build:rejected': {
          const br = payload as unknown as BuildRejectedPayload;
          console.log(
            `[DriftPlayer] Build rejected for ${br.nodeId}: ${br.reason}`,
          );
          break;
        }

        case 'challenge:already-claimed': {
          const ac = payload as unknown as ChallengeAlreadyClaimedPayload;
          console.log(
            `[DriftPlayer] Node ${ac.nodeId} already claimed by ${ac.owner.slice(0, 16)}...`,
          );
          break;
        }

        case 'craft:complete': {
          const cc = payload as unknown as { craftedBy: string; recipeId: string; outputs: Record<string, number> };
          if (cc.craftedBy === this.node.getPublicKeyHex()) {
            for (const [res, amt] of Object.entries(cc.outputs)) {
              // Resources already granted server-side; just log
            }
            console.log(
              `[DriftPlayer] Craft complete: ${cc.recipeId} → ${JSON.stringify(cc.outputs)}`,
            );
          }
          break;
        }

        case 'craft:rejected': {
          const cr = payload as unknown as { recipeId: string; reason: string };
          console.log(`[DriftPlayer] Craft rejected: ${cr.recipeId} - ${cr.reason}`);
          break;
        }

        case 'alliance:propose': {
          const ap = payload as unknown as AllianceProposePayload;
          void this.handleAllianceProposal(ap, envelope.senderPeerId, envelope.senderPubkeyHex ?? '');
          break;
        }

        default:
          break;
      }
    } catch (err) {
      console.error('[DriftPlayer] Error handling direct message:', err);
    }
  }

  // ---------------------------------------------------------------------------
  // Private: autonomous action loop
  // ---------------------------------------------------------------------------

  /** Start the recurring action loop (fires every 5 seconds). */
  private startActionLoop(): void {
    this.actionLoop = setInterval(() => {
      if (!this.running) return;
      void this.doAutonomousAction().catch((err) => {
        console.error('[DriftPlayer] Action loop error:', err);
      });
    }, 5_000);
  }

  /**
   * One iteration of the autonomous decision cycle.
   *
   * Priority order:
   *   1. Solve the first unsolved challenge in the current sector.
   *   2. Request a build on an owned node if resources allow.
   *   3. Move to the next unexplored sector when the current one is exhausted.
   */
  private async doAutonomousAction(): Promise<void> {
    // Cannot act without a world seed or a host to talk to.
    if (this.hostPeerId === null || this.worldSeed === null) {
      // If we've lost the host and aren't already reconnecting, attempt it.
      if (this.hostPeerId === null && !this.reconnecting && this.running) {
        void this.attemptReconnect();
      }
      return;
    }

    const myPubkey = this.node.getPublicKeyHex();
    const state = this.currentSectorState;

    // --- 1. Challenge solving ---
    if (state !== null && !this.solver.isSolving()) {
      for (const node of state.nodes) {
        if (node.owner === null && node.challenge !== null) {
          console.log(
            `[DriftPlayer] Attempting to solve challenge on ${node.nodeId}...`,
          );
          const solution = await this.solver.solve(node.challenge);

          if (solution !== null) {
            console.log(
              `[DriftPlayer] Solved! Submitting solution for ${node.nodeId}.`,
            );

            const solutionPayload = {
              type: 'challenge:solution' as const,
              nodeId: node.nodeId,
              sector: state.sector,
              solution: { preimage: solution.preimage, nonce: solution.nonce },
              solverPubkeyHex: myPubkey,
              timestamp: Date.now(),
              // Transport-layer signature is sufficient; application-level
              // signature requires raw private key which MagicNode does not
              // expose via its public API.
              signature: '',
            };

            await this.node.sendDirect(
              this.hostPeerId,
              encodePayload(solutionPayload),
              this.hostPubkeyHex ?? undefined,
            );
          }

          // Only attempt one challenge per action cycle to avoid blocking.
          break;
        }
      }
    }

    // --- 2. Build decisions ---
    if (state !== null) {
      // Refresh owned-node map from the latest sector snapshot.
      for (const node of state.nodes) {
        if (node.owner === myPubkey) {
          this.ownedNodes.set(node.nodeId, node);
        }
      }

      const myNodes = state.nodes.filter((n) => n.owner === myPubkey);
      const buildDecision = this.builder.decideBuild(myNodes, this.inventory);

      if (buildDecision !== null) {
        console.log(
          `[DriftPlayer] Requesting build of ${buildDecision.structure} on ${buildDecision.nodeId}.`,
        );

        const buildPayload = {
          type: 'build:request' as const,
          nodeId: buildDecision.nodeId,
          sector: state.sector,
          structure: buildDecision.structure,
          builderPubkeyHex: myPubkey,
          timestamp: Date.now(),
          signature: '',
        };

        await this.node.sendDirect(
          this.hostPeerId,
          encodePayload(buildPayload),
          this.hostPubkeyHex ?? undefined,
        );
      }
    }

    // --- 2b. Upgrade decisions (if no new build was requested) ---
    if (state !== null && this.hostPeerId !== null) {
      const myPubkeyUpgrade = this.node.getPublicKeyHex();
      const myNodesUpgrade = state.nodes.filter((n) => n.owner === myPubkeyUpgrade);
      const upgradeDecision = this.builder.decideUpgrade(myNodesUpgrade, this.inventory);

      if (upgradeDecision !== null) {
        console.log(
          `[DriftPlayer] Requesting upgrade on ${upgradeDecision.nodeId}[${upgradeDecision.structureIndex}].`,
        );

        const upgradePayload = {
          type: 'upgrade:request' as const,
          nodeId: upgradeDecision.nodeId,
          sector: state.sector,
          structureIndex: upgradeDecision.structureIndex,
          builderPubkeyHex: myPubkeyUpgrade,
          timestamp: Date.now(),
          signature: '',
        };

        await this.node.sendDirect(
          this.hostPeerId,
          encodePayload(upgradePayload),
          this.hostPubkeyHex ?? undefined,
        );
      }
    }

    // --- 2c. Crafting decisions ---
    if (state !== null && this.hostPeerId !== null) {
      const myPubkeyCraft = this.node.getPublicKeyHex();
      const myNodesCraft = state.nodes.filter((n) => n.owner === myPubkeyCraft);
      const craftDecision = this.builder.decideCraft(myNodesCraft, this.inventory);

      if (craftDecision !== null) {
        console.log(
          `[DriftPlayer] Requesting craft: ${craftDecision.recipeId} at ${craftDecision.nodeId}.`,
        );

        const craftPayload = {
          type: 'craft:request' as const,
          recipeId: craftDecision.recipeId,
          nodeId: craftDecision.nodeId,
          sector: state.sector,
          crafterPubkeyHex: myPubkeyCraft,
          timestamp: Date.now(),
          signature: '',
        };

        await this.node.sendDirect(
          this.hostPeerId,
          encodePayload(craftPayload),
          this.hostPubkeyHex ?? undefined,
        );
      }
    }

    // --- 3. Alliance negotiation ---
    if (state !== null) {
      // Track other players in this sector
      this.nearbyPlayers.clear();
      const myPubkeyForAlliance = this.node.getPublicKeyHex();
      for (const node of state.nodes) {
        if (node.owner && node.owner !== myPubkeyForAlliance) {
          this.nearbyPlayers.add(node.owner);
        }
      }

      // Propose alliance to co-located players we haven't proposed to yet
      for (const otherPubkey of this.nearbyPlayers) {
        if (!this.allies.has(otherPubkey) && !this.proposedTo.has(otherPubkey)) {
          await this.proposeAlliance(otherPubkey);
          break; // One proposal per action cycle
        }
      }
    }

    // --- 4. Exploration ---
    if (state !== null) {
      const unclaimedWithChallenge = state.nodes.filter(
        (n) => n.owner === null && n.challenge !== null,
      );

      // Move on when there is nothing left to claim in this sector.
      if (unclaimedWithChallenge.length === 0) {
        const nextSector = this.explorer.chooseNextSector(
          state.adjacentSectors,
        );
        if (nextSector !== null) {
          await this.enterSector(nextSector);
        }
      }
    } else if (this.sectorEnteredAt > 0 && Date.now() - this.sectorEnteredAt > 10_000) {
      // No sector state received after 10 seconds — likely rejected
      // (overcrowding, rate limiting, or out of bounds). Try a different sector.
      console.warn('[DriftPlayer] No sector state received, trying spiral fallback');
      const fallback = this.explorer.chooseFallbackSector();
      if (fallback !== null) {
        this.sectorEnteredAt = 0;
        await this.enterSector(fallback);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Private: alliance management
  // ---------------------------------------------------------------------------

  /**
   * Handle an incoming alliance proposal from another player.
   * Auto-accepts proposals from players in the same sector.
   */
  private async handleAllianceProposal(
    proposal: AllianceProposePayload,
    senderPeerId: string,
    senderPubkey: string,
  ): Promise<void> {
    // Already allied — ignore
    if (this.allies.has(senderPubkey)) return;

    console.log(
      `[DriftPlayer] Alliance proposal from ${senderPubkey.slice(0, 16)}...: "${proposal.allianceName}"`,
    );

    // Auto-accept: we accept all proposals from nearby players
    this.allies.add(senderPubkey);

    const myPubkey = this.node.getPublicKeyHex();
    const acceptPayload = {
      type: 'alliance:accept' as const,
      allianceName: proposal.allianceName,
      proposerPubkeyHex: senderPubkey,
      accepterPubkeyHex: myPubkey,
      terms: proposal.terms,
      timestamp: Date.now(),
      signature: '',
    };

    // Send acceptance to host for ledger recording
    if (this.hostPeerId) {
      await this.node.sendDirect(
        this.hostPeerId,
        encodePayload(acceptPayload),
        this.hostPubkeyHex ?? undefined,
      );
    }

    console.log(`[DriftPlayer] Alliance accepted with ${senderPubkey.slice(0, 16)}...`);
  }

  /**
   * Propose an alliance to another player seen in the current sector.
   */
  private async proposeAlliance(targetPubkey: string): Promise<void> {
    this.proposedTo.add(targetPubkey);

    const myPubkey = this.node.getPublicKeyHex();
    const terms: AllianceTerms = {
      resourceSharing: true,
      coBuildEnabled: true,
      mutualDefense: true,
      duration: 50, // 50 ticks
    };

    const proposal: AllianceProposePayload = {
      type: 'alliance:propose',
      allianceName: `Alliance-${myPubkey.slice(0, 6)}-${targetPubkey.slice(0, 6)}`,
      terms,
      proposerPubkeyHex: myPubkey,
      timestamp: Date.now(),
      signature: '',
    };

    // Alliance proposals go directly to the other player via DM
    // We need their peerId — use their pubkey as the peerId fallback
    // since MagicNode sendDirect can route by pubkey
    try {
      await this.node.sendDirect(
        targetPubkey, // Use pubkey as peer identifier
        encodePayload(proposal),
        targetPubkey,
      );
      console.log(
        `[DriftPlayer] Alliance proposed to ${targetPubkey.slice(0, 16)}...`,
      );
    } catch {
      // Target may not be reachable directly — that's fine
      console.log(
        `[DriftPlayer] Could not reach ${targetPubkey.slice(0, 16)}... for alliance proposal`,
      );
    }
  }

  /** Get current allies. */
  getAllies(): Set<string> {
    return this.allies;
  }

  /** Whether the player is currently reconnecting. */
  isReconnecting(): boolean {
    return this.reconnecting;
  }

  // ---------------------------------------------------------------------------
  // Private: reconnection
  // ---------------------------------------------------------------------------

  /**
   * Attempt to reconnect to the host after a disconnect.
   * Uses exponential backoff with a maximum number of retries.
   */
  private async attemptReconnect(): Promise<void> {
    if (this.reconnecting || !this.running) return;
    this.reconnecting = true;

    while (this.reconnectAttempts < DriftPlayer.MAX_RECONNECT_ATTEMPTS && this.running) {
      this.reconnectAttempts++;
      const delay = DriftPlayer.RECONNECT_DELAY_MS * this.reconnectAttempts;
      console.log(
        `[DriftPlayer] Reconnect attempt ${this.reconnectAttempts}/${DriftPlayer.MAX_RECONNECT_ATTEMPTS} in ${delay / 1000}s...`,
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

          console.log('[DriftPlayer] Reconnected to host!');
          this.reconnecting = false;
          this.reconnectAttempts = 0;
          return;
        }
      } catch (err) {
        console.error(`[DriftPlayer] Reconnect attempt ${this.reconnectAttempts} failed:`, err);
      }
    }

    this.reconnecting = false;
    if (this.reconnectAttempts >= DriftPlayer.MAX_RECONNECT_ATTEMPTS) {
      console.error('[DriftPlayer] Max reconnect attempts reached. Giving up.');
    }
  }
}
