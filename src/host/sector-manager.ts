import type { SectorState, NodeState, Coords, BuildQueueEntry, StructureType, ResourceInventory } from '../shared/types.js';
import {
  MAX_STRUCTURES_PER_NODE, EXTRACTOR_BUILD_TICKS, EXTRACTOR_BUILD_COST,
  REFINERY_BUILD_TICKS, REFINERY_BUILD_COST_CRYSTAL, REFINERY_BUILD_COST_ORE,
  BEACON_BUILD_COST, BEACON_BUILD_TICKS,
  WALL_BUILD_COST_CRYSTAL, WALL_BUILD_COST_ORE, WALL_BUILD_TICKS,
  TELEPORTER_BUILD_COST_CRYSTAL, TELEPORTER_BUILD_COST_ORE, TELEPORTER_BUILD_COST_PLASMA,
  TELEPORTER_BUILD_TICKS,
  MAX_STRUCTURE_LEVEL, UPGRADE_COST_MULTIPLIER, UPGRADE_TICKS,
} from '../shared/constants.js';
import { generateSector, isInBounds } from './world-generator.js';

/** Get build cost for a structure type. */
export function getBuildCost(structureType: StructureType): ResourceInventory {
  switch (structureType) {
    case 'extractor': return { CRYSTAL: EXTRACTOR_BUILD_COST };
    case 'refinery': return { CRYSTAL: REFINERY_BUILD_COST_CRYSTAL, ORE: REFINERY_BUILD_COST_ORE };
    case 'beacon': return { CRYSTAL: BEACON_BUILD_COST };
    case 'wall': return { CRYSTAL: WALL_BUILD_COST_CRYSTAL, ORE: WALL_BUILD_COST_ORE };
    case 'teleporter': return { CRYSTAL: TELEPORTER_BUILD_COST_CRYSTAL, ORE: TELEPORTER_BUILD_COST_ORE, PLASMA: TELEPORTER_BUILD_COST_PLASMA };
  }
}

/** Get build ticks for a structure type. */
export function getBuildTicks(structureType: StructureType): number {
  switch (structureType) {
    case 'extractor': return EXTRACTOR_BUILD_TICKS;
    case 'refinery': return REFINERY_BUILD_TICKS;
    case 'beacon': return BEACON_BUILD_TICKS;
    case 'wall': return WALL_BUILD_TICKS;
    case 'teleporter': return TELEPORTER_BUILD_TICKS;
  }
}

export class SectorManager {
  private sectors: Map<string, SectorState>;
  private buildQueue: Map<string, BuildQueueEntry> = new Map();  // nodeId -> entry
  private worldSeed: string;
  private exploreRadius: number;

  constructor(sectors: Map<string, SectorState>, worldSeed: string = '', exploreRadius?: number) {
    this.sectors = sectors;
    this.worldSeed = worldSeed;
    this.exploreRadius = exploreRadius ?? 0; // 0 = use default from constants
  }

  /**
   * Find all completed teleporter nodes owned by a given player.
   * Returns pairs of (nodeId, sectorKey) for teleporters with buildProgress === 100.
   */
  getPlayerTeleporters(ownerPubkey: string): Array<{ nodeId: string; sectorKey: string; coords: Coords }> {
    const result: Array<{ nodeId: string; sectorKey: string; coords: Coords }> = [];
    for (const [key, sector] of this.sectors) {
      for (const node of sector.nodes) {
        if (node.owner === ownerPubkey) {
          const hasTeleporter = node.structures.some(
            s => s.type === 'teleporter' && s.buildProgress >= 100,
          );
          if (hasTeleporter) {
            result.push({ nodeId: node.nodeId, sectorKey: key, coords: sector.coords });
          }
        }
      }
    }
    return result;
  }

  /**
   * Count completed teleporter structures in a given sector.
   * Used for dynamic difficulty scaling — sectors with teleporters are easier
   * to reach, so their challenges should be harder.
   */
  countTeleportersInSector(sectorKey: string): number {
    const sector = this.sectors.get(sectorKey);
    if (!sector) return 0;
    let count = 0;
    for (const node of sector.nodes) {
      count += node.structures.filter(
        s => s.type === 'teleporter' && s.buildProgress >= 100,
      ).length;
    }
    return count;
  }

  /**
   * Validate a teleport request: both source and destination must have completed
   * teleporter structures owned by the requesting player (or an ally).
   */
  validateTeleport(
    fromNodeId: string,
    toNodeId: string,
    playerPubkey: string,
    isAllied: (owner: string) => boolean,
  ): { valid: boolean; error?: string; fromSector?: SectorState; toSector?: SectorState } {
    const fromFound = this.findNode(fromNodeId);
    if (!fromFound) return { valid: false, error: 'Source node not found' };

    const toFound = this.findNode(toNodeId);
    if (!toFound) return { valid: false, error: 'Destination node not found' };

    // Source must be owned by the player or an ally
    if (fromFound.node.owner !== playerPubkey && !isAllied(fromFound.node.owner ?? '')) {
      return { valid: false, error: 'Source node not owned by you or an ally' };
    }

    // Destination must be owned by the player or an ally
    if (toFound.node.owner !== playerPubkey && !isAllied(toFound.node.owner ?? '')) {
      return { valid: false, error: 'Destination node not owned by you or an ally' };
    }

    // Source must have a completed teleporter
    const fromHasTeleporter = fromFound.node.structures.some(
      s => s.type === 'teleporter' && s.buildProgress >= 100,
    );
    if (!fromHasTeleporter) {
      return { valid: false, error: 'Source node has no completed teleporter' };
    }

    // Destination must have a completed teleporter
    const toHasTeleporter = toFound.node.structures.some(
      s => s.type === 'teleporter' && s.buildProgress >= 100,
    );
    if (!toHasTeleporter) {
      return { valid: false, error: 'Destination node has no completed teleporter' };
    }

    // Source and destination must be in different sectors
    const fromKey = `${fromFound.sector.coords.x},${fromFound.sector.coords.y}`;
    const toKey = `${toFound.sector.coords.x},${toFound.sector.coords.y}`;
    if (fromKey === toKey) {
      return { valid: false, error: 'Source and destination are in the same sector' };
    }

    return { valid: true, fromSector: fromFound.sector, toSector: toFound.sector };
  }

  /**
   * Get or lazily generate a sector at the given coordinates.
   * Returns undefined only if the coordinates are out of bounds.
   */
  getSector(coords: Coords): SectorState | undefined {
    const key = `${coords.x},${coords.y}`;
    const existing = this.sectors.get(key);
    if (existing) return existing;

    // Lazy generation: create the sector on-demand if within bounds
    if (this.worldSeed && isInBounds(coords, this.exploreRadius || undefined)) {
      const sector = generateSector(this.worldSeed, coords);
      this.sectors.set(key, sector);
      return sector;
    }

    return undefined;
  }

  getSectorByKey(key: string): SectorState | undefined {
    const existing = this.sectors.get(key);
    if (existing) return existing;

    // Parse key and try lazy generation
    const parts = key.split(',');
    if (parts.length === 2 && this.worldSeed) {
      const x = parseInt(parts[0], 10);
      const y = parseInt(parts[1], 10);
      if (!isNaN(x) && !isNaN(y)) {
        return this.getSector({ x, y });
      }
    }

    return undefined;
  }

  getAllSectors(): Map<string, SectorState> {
    return this.sectors;
  }

  /** Get the world seed used for on-demand generation. */
  getWorldSeed(): string {
    return this.worldSeed;
  }

  /** Total number of sectors currently materialised. */
  getMaterialisedCount(): number {
    return this.sectors.size;
  }

  // Find a node across all sectors
  findNode(nodeId: string): { node: NodeState; sector: SectorState } | undefined {
    for (const sector of this.sectors.values()) {
      const node = sector.nodes.find(n => n.nodeId === nodeId);
      if (node) return { node, sector };
    }
    return undefined;
  }

  // Claim a node (set owner, remove challenge)
  claimNode(nodeId: string, ownerPubkey: string): boolean {
    const found = this.findNode(nodeId);
    if (!found) return false;
    if (found.node.owner !== null) return false;

    found.node.owner = ownerPubkey;
    found.node.challenge = null;
    return true;
  }

  // Start building on a node. Returns null if valid, or error string.
  startBuild(nodeId: string, builderPubkey: string, structureType: StructureType = 'extractor'): string | null {
    const found = this.findNode(nodeId);
    if (!found) return 'Node not found';
    if (found.node.owner !== builderPubkey) return 'Not the owner';

    const completeStructures = found.node.structures.filter(s => s.buildProgress >= 100);
    if (completeStructures.length >= MAX_STRUCTURES_PER_NODE) return 'Max structures reached';

    // Check if already building on this node
    if (this.buildQueue.has(nodeId)) return 'Build already in progress';

    const buildTicks = getBuildTicks(structureType);
    const resourceCost = getBuildCost(structureType);

    const sectorKey = `${found.sector.coords.x},${found.sector.coords.y}`;
    this.buildQueue.set(nodeId, {
      nodeId,
      sectorKey,
      structureType,
      builderPubkey,
      ticksRemaining: buildTicks,
      resourceCost,
    });

    // Add in-progress structure
    found.node.structures.push({
      type: structureType,
      level: 1,
      health: 100,
      buildProgress: 0,
    });

    return null; // success
  }

  // Advance build progress. Returns completed builds.
  processBuildTick(): BuildQueueEntry[] {
    const completed: BuildQueueEntry[] = [];

    for (const [nodeId, entry] of this.buildQueue) {
      entry.ticksRemaining--;

      // Update structure build progress
      const found = this.findNode(nodeId);
      if (found) {
        const building = found.node.structures.find(s => s.buildProgress < 100);
        if (building) {
          const totalTicks = getBuildTicks(entry.structureType);
          building.buildProgress = Math.min(100,
            Math.round(((totalTicks - entry.ticksRemaining) / totalTicks) * 100));
        }
      }

      if (entry.ticksRemaining <= 0) {
        completed.push(entry);
        this.buildQueue.delete(nodeId);

        if (found) {
          if (entry.isUpgrade && entry.upgradeStructureIndex !== undefined) {
            // Upgrade: increment the structure's level
            const structure = found.node.structures[entry.upgradeStructureIndex];
            if (structure) {
              structure.level++;
            }
          } else {
            // New build: mark structure as complete
            const building = found.node.structures.find(s => s.buildProgress < 100);
            if (building) {
              building.buildProgress = 100;
            }
          }
        }
      }
    }

    return completed;
  }

  // Get all nodes owned by a player
  getOwnedNodes(pubkeyHex: string): Array<{ node: NodeState; sectorKey: string }> {
    const result: Array<{ node: NodeState; sectorKey: string }> = [];
    for (const [key, sector] of this.sectors) {
      for (const node of sector.nodes) {
        if (node.owner === pubkeyHex) {
          result.push({ node, sectorKey: key });
        }
      }
    }
    return result;
  }

  getBuildQueue(): Map<string, BuildQueueEntry> {
    return this.buildQueue;
  }

  /**
   * Get the upgrade cost for a structure at the given level.
   * Cost is base build cost * UPGRADE_COST_MULTIPLIER * current level.
   */
  getUpgradeCost(structureType: StructureType, currentLevel: number): ResourceInventory | null {
    if (currentLevel >= MAX_STRUCTURE_LEVEL) return null;
    const baseCost = getBuildCost(structureType);
    const result: ResourceInventory = {};
    for (const [resource, amount] of Object.entries(baseCost)) {
      result[resource] = Math.ceil(amount * UPGRADE_COST_MULTIPLIER * currentLevel);
    }
    return result;
  }

  /**
   * Start upgrading a structure. Returns null on success, error string on failure.
   */
  startUpgrade(nodeId: string, ownerPubkey: string, structureIndex: number): { error: string | null; cost: ResourceInventory | null } {
    const found = this.findNode(nodeId);
    if (!found) return { error: 'Node not found', cost: null };
    if (found.node.owner !== ownerPubkey) return { error: 'Not the owner', cost: null };

    const structure = found.node.structures[structureIndex];
    if (!structure) return { error: 'Structure not found', cost: null };
    if (structure.buildProgress < 100) return { error: 'Structure not complete', cost: null };
    if (structure.level >= MAX_STRUCTURE_LEVEL) return { error: 'Max level reached', cost: null };

    // Check if already upgrading this node
    if (this.buildQueue.has(nodeId)) return { error: 'Build/upgrade already in progress', cost: null };

    const cost = this.getUpgradeCost(structure.type, structure.level);
    if (!cost) return { error: 'Cannot upgrade', cost: null };

    const sectorKey = `${found.sector.coords.x},${found.sector.coords.y}`;
    this.buildQueue.set(nodeId, {
      nodeId,
      sectorKey,
      structureType: structure.type,
      builderPubkey: ownerPubkey,
      ticksRemaining: UPGRADE_TICKS,
      resourceCost: cost,
      isUpgrade: true,
      upgradeStructureIndex: structureIndex,
    });

    return { error: null, cost };
  }
}
