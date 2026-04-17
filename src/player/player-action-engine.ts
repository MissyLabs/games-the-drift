/**
 * PlayerActionEngine -- autonomous decision cycle for DriftPlayer.
 *
 * Runs the prioritised action loop each cycle:
 *   1. Solve the first unclaimed challenge in the current sector.
 *   2. Request a build on an owned node if resources allow.
 *   2b. Request an upgrade on an existing structure.
 *   2c. Request a craft at a refinery.
 *   3. Propose alliances to nearby players.
 *   4. Move to the next unexplored sector when current sector is exhausted.
 *
 * Extracted from DriftPlayer to keep the main class focused on lifecycle.
 */

import type {
  Coords,
  NodeState,
  ResourceInventory,
  SectorStatePayload,
  AllianceProposePayload,
  AllianceTerms,
} from '../shared/types.js';
import { encodePayload } from '../shared/messages.js';
import type { Logger } from '../shared/logger.js';
import type { Explorer } from './explorer.js';
import type { Solver } from './solver.js';
import type { Builder } from './builder.js';

// ---------------------------------------------------------------------------
// Context interface — provided by DriftPlayer
// ---------------------------------------------------------------------------

/** Shared mutable state exposed to the action engine by DriftPlayer. */
export interface ActionEngineContext {
  readonly log: Logger;
  readonly explorer: Explorer;
  readonly solver: Solver;
  readonly builder: Builder;

  /** Underlying MagicNode public key. */
  getPublicKeyHex(): string;

  // --- Host info ---
  hostPeerId: string | null;
  hostPubkeyHex: string | null;
  worldSeed: string | null;

  // --- Player state (mutable) ---
  inventory: ResourceInventory;
  readonly ownedNodes: Map<string, NodeState>;
  currentSectorState: SectorStatePayload | null;
  allies: Set<string>;
  proposedTo: Set<string>;
  nearbyPlayers: Set<string>;
  running: boolean;
  reconnecting: boolean;
  sectorEnteredAt: number;

  // --- Actions ---
  enterSector(coords: Coords): Promise<void>;
  attemptReconnect(): Promise<void>;
  sendDirect(peerId: string, payload: Uint8Array, pubkeyHex?: string): Promise<boolean>;
}

// ---------------------------------------------------------------------------
// PlayerActionEngine
// ---------------------------------------------------------------------------

export class PlayerActionEngine {
  private readonly ctx: ActionEngineContext;

  constructor(ctx: ActionEngineContext) {
    this.ctx = ctx;
  }

  /**
   * One iteration of the autonomous decision cycle.
   */
  async execute(): Promise<void> {
    if (this.ctx.hostPeerId === null || this.ctx.worldSeed === null) {
      if (this.ctx.hostPeerId === null && !this.ctx.reconnecting && this.ctx.running) {
        void this.ctx.attemptReconnect();
      }
      return;
    }

    const myPubkey = this.ctx.getPublicKeyHex();
    const state = this.ctx.currentSectorState;

    await this.solveChallenge(state, myPubkey);
    await this.requestBuild(state, myPubkey);
    await this.requestUpgrade(state, myPubkey);
    await this.requestCraft(state, myPubkey);
    await this.negotiateAlliance(state, myPubkey);
    await this.explore(state);
  }

  private nodesOf(state: SectorStatePayload | null): NodeState[] {
    return Array.isArray(state?.nodes) ? state.nodes : [];
  }

  private adjacentOf(state: SectorStatePayload | null): Coords[] {
    return Array.isArray(state?.adjacentSectors) ? state.adjacentSectors : [];
  }

  // -------------------------------------------------------------------------
  // Step 1: Challenge solving
  // -------------------------------------------------------------------------

  private async solveChallenge(
    state: SectorStatePayload | null,
    myPubkey: string,
  ): Promise<void> {
    if (state === null || this.ctx.solver.isSolving()) return;

    for (const node of this.nodesOf(state)) {
      if (node.owner === null && node.challenge !== null) {
        this.ctx.log.info(
          ` Attempting to solve challenge on ${node.nodeId}...`,
        );
        const solution = await this.ctx.solver.solve(node.challenge);

        if (solution !== null) {
          this.ctx.log.info(
            ` Solved! Submitting solution for ${node.nodeId}.`,
          );

          const solutionPayload = {
            type: 'challenge:solution' as const,
            nodeId: node.nodeId,
            sector: state.sector,
            solution: { preimage: solution.preimage, nonce: solution.nonce },
            solverPubkeyHex: myPubkey,
            timestamp: Date.now(),
            signature: '',
          };

          await this.ctx.sendDirect(
            this.ctx.hostPeerId!,
            encodePayload(solutionPayload),
            this.ctx.hostPubkeyHex ?? undefined,
          );
        }

        // Only attempt one challenge per action cycle.
        break;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Step 2: Build decisions
  // -------------------------------------------------------------------------

  private async requestBuild(
    state: SectorStatePayload | null,
    myPubkey: string,
  ): Promise<void> {
    if (state === null) return;

    // Refresh owned-node map from the latest sector snapshot.
    for (const node of this.nodesOf(state)) {
      if (node.owner === myPubkey) {
        this.ctx.ownedNodes.set(node.nodeId, node);
      }
    }

    const myNodes = this.nodesOf(state).filter((n) => n.owner === myPubkey);
    const buildDecision = this.ctx.builder.decideBuild(myNodes, this.ctx.inventory);

    if (buildDecision !== null) {
      this.ctx.log.info(
        ` Requesting build of ${buildDecision.structure} on ${buildDecision.nodeId}.`,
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

      await this.ctx.sendDirect(
        this.ctx.hostPeerId!,
        encodePayload(buildPayload),
        this.ctx.hostPubkeyHex ?? undefined,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Step 2b: Upgrade decisions
  // -------------------------------------------------------------------------

  private async requestUpgrade(
    state: SectorStatePayload | null,
    myPubkey: string,
  ): Promise<void> {
    if (state === null || this.ctx.hostPeerId === null) return;

    const myNodes = this.nodesOf(state).filter((n) => n.owner === myPubkey);
    const upgradeDecision = this.ctx.builder.decideUpgrade(myNodes, this.ctx.inventory);

    if (upgradeDecision !== null) {
      this.ctx.log.info(
        ` Requesting upgrade on ${upgradeDecision.nodeId}[${upgradeDecision.structureIndex}].`,
      );

      const upgradePayload = {
        type: 'upgrade:request' as const,
        nodeId: upgradeDecision.nodeId,
        sector: state.sector,
        structureIndex: upgradeDecision.structureIndex,
        builderPubkeyHex: myPubkey,
        timestamp: Date.now(),
        signature: '',
      };

      await this.ctx.sendDirect(
        this.ctx.hostPeerId,
        encodePayload(upgradePayload),
        this.ctx.hostPubkeyHex ?? undefined,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Step 2c: Crafting decisions
  // -------------------------------------------------------------------------

  private async requestCraft(
    state: SectorStatePayload | null,
    myPubkey: string,
  ): Promise<void> {
    if (state === null || this.ctx.hostPeerId === null) return;

    const myNodes = this.nodesOf(state).filter((n) => n.owner === myPubkey);
    const craftDecision = this.ctx.builder.decideCraft(myNodes, this.ctx.inventory);

    if (craftDecision !== null) {
      this.ctx.log.info(
        ` Requesting craft: ${craftDecision.recipeId} at ${craftDecision.nodeId}.`,
      );

      const craftPayload = {
        type: 'craft:request' as const,
        recipeId: craftDecision.recipeId,
        nodeId: craftDecision.nodeId,
        sector: state.sector,
        crafterPubkeyHex: myPubkey,
        timestamp: Date.now(),
        signature: '',
      };

      await this.ctx.sendDirect(
        this.ctx.hostPeerId,
        encodePayload(craftPayload),
        this.ctx.hostPubkeyHex ?? undefined,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Step 3: Alliance negotiation
  // -------------------------------------------------------------------------

  private async negotiateAlliance(
    state: SectorStatePayload | null,
    myPubkey: string,
  ): Promise<void> {
    if (state === null) return;

    // Track other players in this sector
    this.ctx.nearbyPlayers.clear();
    for (const node of this.nodesOf(state)) {
      if (node.owner && node.owner !== myPubkey) {
        this.ctx.nearbyPlayers.add(node.owner);
      }
    }

    // Propose alliance to co-located players we haven't proposed to yet
    for (const otherPubkey of this.ctx.nearbyPlayers) {
      if (!this.ctx.allies.has(otherPubkey) && !this.ctx.proposedTo.has(otherPubkey)) {
        await this.proposeAlliance(otherPubkey, myPubkey);
        break; // One proposal per action cycle
      }
    }
  }

  /**
   * Propose an alliance to another player seen in the current sector.
   */
  private async proposeAlliance(
    targetPubkey: string,
    myPubkey: string,
  ): Promise<void> {
    this.ctx.proposedTo.add(targetPubkey);

    const terms: AllianceTerms = {
      resourceSharing: true,
      coBuildEnabled: true,
      mutualDefense: true,
      duration: 50,
    };

    const proposal: AllianceProposePayload = {
      type: 'alliance:propose',
      allianceName: `Alliance-${myPubkey.slice(0, 6)}-${targetPubkey.slice(0, 6)}`,
      terms,
      proposerPubkeyHex: myPubkey,
      timestamp: Date.now(),
      signature: '',
    };

    try {
      await this.ctx.sendDirect(
        targetPubkey,
        encodePayload(proposal),
        targetPubkey,
      );
      this.ctx.log.info(
        ` Alliance proposed to ${targetPubkey.slice(0, 16)}...`,
      );
    } catch {
      this.ctx.log.info(
        ` Could not reach ${targetPubkey.slice(0, 16)}... for alliance proposal`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Step 4: Exploration (with teleport awareness)
  // -------------------------------------------------------------------------

  private async explore(state: SectorStatePayload | null): Promise<void> {
    if (state !== null) {
      const unclaimedWithChallenge = this.nodesOf(state).filter(
        (n) => n.owner === null && n.challenge !== null,
      );

      if (unclaimedWithChallenge.length === 0) {
        // Try teleporting if we own teleporters in multiple sectors
        const teleported = await this.tryTeleport(state);
        if (teleported) return;

        const nextSector = this.ctx.explorer.chooseNextSector(
          this.adjacentOf(state),
        );
        if (nextSector !== null) {
          await this.ctx.enterSector(nextSector);
        }
      }
    } else if (
      this.ctx.sectorEnteredAt > 0 &&
      Date.now() - this.ctx.sectorEnteredAt > 10_000
    ) {
      this.ctx.log.warn(' No sector state received, trying spiral fallback');
      const fallback = this.ctx.explorer.chooseFallbackSector();
      if (fallback !== null) {
        this.ctx.sectorEnteredAt = 0;
        await this.ctx.enterSector(fallback);
      }
    }
  }

  /**
   * Try to use a teleporter to fast-travel to a distant sector.
   * Looks for a completed teleporter in the current sector owned by us,
   * and a destination teleporter in a different sector (also owned by us or an ally).
   * Returns true if a teleport request was sent.
   */
  private async tryTeleport(state: SectorStatePayload): Promise<boolean> {
    if (this.ctx.hostPeerId === null) return false;

    const myPubkey = this.ctx.getPublicKeyHex();

    // Find a teleporter in the current sector that we own
    const sourceTeleporterNode = this.nodesOf(state).find(n =>
      n.owner === myPubkey &&
      n.structures.some(s => s.type === 'teleporter' && s.buildProgress >= 100),
    );
    if (!sourceTeleporterNode) return false;

    // Find a destination teleporter we own in a different sector (from ownedNodes)
    let destNodeId: string | null = null;
    let destSector: Coords | null = null;
    const currentKey = `${state.sector.x},${state.sector.y}`;

    for (const [nodeId, node] of this.ctx.ownedNodes) {
      if (nodeId === sourceTeleporterNode.nodeId) continue;

      // Check if in a different sector (nodeId format: n-{x}.{y}.{index})
      const match = nodeId.match(/^n-(-?\d+)\.(-?\d+)\.\d+$/);
      if (!match) continue;
      const nx = parseInt(match[1], 10);
      const ny = parseInt(match[2], 10);
      const nodeKey = `${nx},${ny}`;
      if (nodeKey === currentKey) continue;

      // Check if this node has a completed teleporter
      const hasTeleporter = node.structures.some(
        s => s.type === 'teleporter' && s.buildProgress >= 100,
      );
      if (hasTeleporter) {
        destNodeId = nodeId;
        destSector = { x: nx, y: ny };
        break;
      }
    }

    if (!destNodeId || !destSector) return false;

    // Prefer teleporting to unvisited sectors or sectors far away
    if (this.ctx.explorer.getVisited().has(`${destSector.x},${destSector.y}`)) {
      // Only teleport to visited sectors if we've visited most adjacent ones
      const unvisitedAdj = this.adjacentOf(state).filter(
        adj => !this.ctx.explorer.getVisited().has(`${adj.x},${adj.y}`),
      );
      if (unvisitedAdj.length > 0) return false;
    }

    this.ctx.log.info(
      ` Teleporting from (${state.sector.x},${state.sector.y}) to (${destSector.x},${destSector.y})`,
    );

    const teleportPayload = {
      type: 'teleport:request' as const,
      fromSector: state.sector,
      fromNodeId: sourceTeleporterNode.nodeId,
      toSector: destSector,
      toNodeId: destNodeId,
      playerPubkeyHex: myPubkey,
      timestamp: Date.now(),
      signature: '',
    };

    await this.ctx.sendDirect(
      this.ctx.hostPeerId,
      encodePayload(teleportPayload),
      this.ctx.hostPubkeyHex ?? undefined,
    );

    return true;
  }
}
