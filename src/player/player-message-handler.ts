/**
 * PlayerMessageHandler -- handles all incoming messages for DriftPlayer.
 *
 * Processes both tag messages (world:init, sector:state, node:claimed,
 * build:complete) and encrypted DM messages from the host (resource:produced,
 * build:rejected, challenge:already-claimed, craft:complete, craft:rejected,
 * alliance:propose).
 *
 * Extracted from DriftPlayer to keep the main class focused on lifecycle
 * orchestration and the autonomous action loop.
 */

import type { DirectEnvelope } from 'leyline';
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
  ResourceInventory,
  NodeState,
  TerrainType,
} from '../shared/types.js';
import { decodePayload, encodePayload } from '../shared/messages.js';
import type { Logger } from '../shared/logger.js';
import type { Explorer } from './explorer.js';

// ---------------------------------------------------------------------------
// Context interface — provided by DriftPlayer
// ---------------------------------------------------------------------------

/** Shared mutable state exposed to the message handler by DriftPlayer. */
export interface PlayerMessageContext {
  readonly log: Logger;
  readonly explorer: Explorer;

  /** Underlying MagicNode public key. */
  getPublicKeyHex(): string;

  // --- Host info (mutable) ---
  hostPeerId: string | null;
  hostPubkeyHex: string | null;
  worldSeed: string | null;
  gameConfig: import('../shared/types.js').GameConfig | null;

  // --- Player state (mutable) ---
  inventory: ResourceInventory;
  readonly ownedNodes: Map<string, NodeState>;
  currentSectorState: SectorStatePayload | null;
  sectorEnteredAt: number;
  allies: Set<string>;

  // --- Actions ---
  /** Subscribe to a sector tag and enter the sector. */
  enterSector(coords: Coords): Promise<void>;
  /** Trust a remote agent's public key. */
  allowAgent(pubkeyHex: string): Promise<void>;
  /** Send an encrypted DM to a peer. */
  sendDirect(peerId: string, payload: Uint8Array, pubkeyHex?: string): Promise<boolean>;
}

// ---------------------------------------------------------------------------
// PlayerMessageHandler
// ---------------------------------------------------------------------------

export class PlayerMessageHandler {
  private readonly ctx: PlayerMessageContext;

  constructor(ctx: PlayerMessageContext) {
    this.ctx = ctx;
  }

  // -------------------------------------------------------------------------
  // Tag message dispatch
  // -------------------------------------------------------------------------

  /**
   * Handle a message received on the game:drift lobby tag.
   * Dispatches world:init and alliance:formed events.
   */
  handleGameTagMessage(payload: { type: string }): void {
    switch (payload.type) {
      case 'world:init':
        this.handleWorldInit(payload as unknown as WorldInitPayload);
        break;
      case 'alliance:formed': {
        const formed = payload as unknown as { members: string[] };
        const myPubkey = this.ctx.getPublicKeyHex();
        if (formed.members?.includes(myPubkey)) {
          for (const m of formed.members) {
            if (m !== myPubkey) this.ctx.allies.add(m);
          }
          this.ctx.log.info(` Alliance formed! Allies: ${this.ctx.allies.size}`);
        }
        break;
      }
      default:
        break;
    }
  }

  /**
   * Handle a message received on a sector-specific tag.
   * Dispatches sector:state, node:claimed, and build:complete events.
   */
  handleSectorTagMessage(payload: { type: string }): void {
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
  }

  // -------------------------------------------------------------------------
  // DM dispatch
  // -------------------------------------------------------------------------

  /**
   * Dispatch an incoming encrypted DM from the host to the appropriate handler.
   */
  handleDirectMessage(envelope: DirectEnvelope): void {
    try {
      const payload = decodePayload<{ type: string }>(envelope.payload);

      switch (payload.type) {
        case 'resource:produced':
          this.handleResourceProduced(payload as unknown as ResourceProducedPayload);
          break;

        case 'build:rejected': {
          const br = payload as unknown as BuildRejectedPayload;
          this.ctx.log.info(` Build rejected for ${br.nodeId}: ${br.reason}`);
          break;
        }

        case 'challenge:already-claimed': {
          const ac = payload as unknown as ChallengeAlreadyClaimedPayload;
          this.ctx.log.info(
            ` Node ${ac.nodeId} already claimed by ${ac.owner.slice(0, 16)}...`,
          );
          break;
        }

        case 'craft:complete':
          this.handleCraftComplete(payload as unknown as {
            craftedBy: string;
            recipeId: string;
            outputs: Record<string, number>;
          });
          break;

        case 'craft:rejected': {
          const cr = payload as unknown as { recipeId: string; reason: string };
          this.ctx.log.info(` Craft rejected: ${cr.recipeId} - ${cr.reason}`);
          break;
        }

        case 'alliance:propose': {
          const ap = payload as unknown as AllianceProposePayload;
          if (!envelope.senderPeerId) { this.ctx.log.warn(' Missing senderPeerId for alliance:propose'); break; }
          void this.handleAllianceProposal(
            ap,
            envelope.senderPeerId,
            envelope.senderPubkeyHex ?? '',
          );
          break;
        }

        case 'teleport:success': {
          const ts = payload as unknown as { fromSector: { x: number; y: number }; toSector: { x: number; y: number } };
          this.ctx.log.info(
            ` Teleported from (${ts.fromSector.x},${ts.fromSector.y}) to (${ts.toSector.x},${ts.toSector.y})`,
          );
          // Enter the destination sector so we get its state
          void this.ctx.enterSector(ts.toSector);
          break;
        }

        case 'teleport:rejected': {
          const tr = payload as unknown as { reason: string };
          this.ctx.log.info(` Teleport rejected: ${tr.reason}`);
          break;
        }

        default:
          break;
      }
    } catch (err) {
      this.ctx.log.error('Error handling direct message', { error: String(err) });
    }
  }

  // -------------------------------------------------------------------------
  // Individual handlers
  // -------------------------------------------------------------------------

  /**
   * Handle a `world:init` payload.
   * Idempotent: ignored if the world has already been initialised.
   */
  private handleWorldInit(payload: WorldInitPayload): void {
    if (this.ctx.worldSeed !== null) return;

    this.ctx.worldSeed = payload.seed;
    this.ctx.gameConfig = payload.config;
    this.ctx.hostPeerId = this.ctx.hostPeerId ?? payload.hostPeerId;
    this.ctx.hostPubkeyHex = this.ctx.hostPubkeyHex ?? payload.hostPubkeyHex;

    if (payload.hostPubkeyHex) {
      void this.ctx.allowAgent(payload.hostPubkeyHex);
    }

    this.ctx.log.info(
      ` World initialised. Seed: ${this.ctx.worldSeed!.slice(0, 16)}...`,
    );

    const startSector = this.ctx.explorer.chooseStartingSector(this.ctx.getPublicKeyHex());
    void this.ctx.enterSector(startSector);
  }

  /** Update local sector snapshot on every host push. */
  private handleSectorState(payload: SectorStatePayload): void {
    this.ctx.currentSectorState = payload;
    this.ctx.sectorEnteredAt = 0;

    if (payload.terrain && payload.sector) {
      this.ctx.explorer.recordTerrain(
        payload.sector,
        payload.terrain as TerrainType,
      );
    }
  }

  /** React to a node:claimed broadcast — track if the new owner is us. */
  private handleNodeClaimed(payload: NodeClaimedPayload): void {
    const myPubkey = this.ctx.getPublicKeyHex();
    if (payload.owner === myPubkey) {
      this.ctx.ownedNodes.set(payload.nodeId, {
        nodeId: payload.nodeId,
        owner: myPubkey,
        resource: ((payload as unknown as Record<string, string>).resource ?? 'CRYSTAL') as import('../shared/types.js').ResourceType,
        productionRate: 1,
        structures: [],
        challenge: null,
      });
      this.ctx.log.info(` Successfully claimed node ${payload.nodeId}!`);
    }
  }

  /** React to a build:complete broadcast — log if the builder is us. */
  private handleBuildComplete(payload: BuildCompletePayload): void {
    const myPubkey = this.ctx.getPublicKeyHex();
    if (payload.builtBy === myPubkey) {
      this.ctx.log.info(
        ` Build complete: ${payload.structure} on ${payload.nodeId} (tick ${payload.tick}).`,
      );
    }
  }

  /** Accumulate resources from resource:produced DM. */
  private handleResourceProduced(payload: ResourceProducedPayload): void {
    for (const [res, amt] of Object.entries(payload.resources)) {
      this.ctx.inventory[res] = (this.ctx.inventory[res] ?? 0) + amt;
    }
    this.ctx.log.info(
      ` Resources received: +${JSON.stringify(payload.resources)} ` +
        `(total: ${JSON.stringify(this.ctx.inventory)})`,
    );
  }

  /** Apply craft outputs to local inventory and log completion. */
  private handleCraftComplete(payload: {
    craftedBy: string;
    recipeId: string;
    outputs: Record<string, number>;
  }): void {
    if (payload.craftedBy === this.ctx.getPublicKeyHex()) {
      for (const [res, amt] of Object.entries(payload.outputs)) {
        this.ctx.inventory[res] = (this.ctx.inventory[res] ?? 0) + amt;
      }
      this.ctx.log.info(
        ` Craft complete: ${payload.recipeId} → ${JSON.stringify(payload.outputs)} ` +
          `(total: ${JSON.stringify(this.ctx.inventory)})`,
      );
    }
  }

  /**
   * Handle an incoming alliance proposal from another player.
   * Auto-accepts proposals.
   */
  private async handleAllianceProposal(
    proposal: AllianceProposePayload,
    _senderPeerId: string,
    senderPubkey: string,
  ): Promise<void> {
    if (this.ctx.allies.has(senderPubkey)) return;

    this.ctx.log.info(
      ` Alliance proposal from ${senderPubkey.slice(0, 16)}...: "${proposal.allianceName}"`,
    );

    this.ctx.allies.add(senderPubkey);

    const myPubkey = this.ctx.getPublicKeyHex();
    const acceptPayload = {
      type: 'alliance:accept' as const,
      allianceName: proposal.allianceName,
      proposerPubkeyHex: senderPubkey,
      accepterPubkeyHex: myPubkey,
      terms: proposal.terms,
      timestamp: Date.now(),
      signature: '',
    };

    if (this.ctx.hostPeerId) {
      await this.ctx.sendDirect(
        this.ctx.hostPeerId,
        encodePayload(acceptPayload),
        this.ctx.hostPubkeyHex ?? undefined,
      );
    }

    this.ctx.log.info(` Alliance accepted with ${senderPubkey.slice(0, 16)}...`);
  }
}
