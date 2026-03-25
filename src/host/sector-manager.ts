import type { SectorState, NodeState, Coords, BuildQueueEntry, Structure, StructureType, ResourceInventory } from '../shared/types.js';
import {
  MAX_STRUCTURES_PER_NODE, EXTRACTOR_BUILD_TICKS, EXTRACTOR_BUILD_COST,
  REFINERY_BUILD_TICKS, REFINERY_BUILD_COST_CRYSTAL, REFINERY_BUILD_COST_ORE,
  BEACON_BUILD_COST, BEACON_BUILD_TICKS,
  WALL_BUILD_COST_CRYSTAL, WALL_BUILD_COST_ORE, WALL_BUILD_TICKS,
} from '../shared/constants.js';

/** Get build cost for a structure type. */
export function getBuildCost(structureType: StructureType): ResourceInventory {
  switch (structureType) {
    case 'extractor': return { CRYSTAL: EXTRACTOR_BUILD_COST };
    case 'refinery': return { CRYSTAL: REFINERY_BUILD_COST_CRYSTAL, ORE: REFINERY_BUILD_COST_ORE };
    case 'beacon': return { CRYSTAL: BEACON_BUILD_COST };
    case 'wall': return { CRYSTAL: WALL_BUILD_COST_CRYSTAL, ORE: WALL_BUILD_COST_ORE };
  }
}

/** Get build ticks for a structure type. */
export function getBuildTicks(structureType: StructureType): number {
  switch (structureType) {
    case 'extractor': return EXTRACTOR_BUILD_TICKS;
    case 'refinery': return REFINERY_BUILD_TICKS;
    case 'beacon': return BEACON_BUILD_TICKS;
    case 'wall': return WALL_BUILD_TICKS;
  }
}

export class SectorManager {
  private sectors: Map<string, SectorState>;
  private buildQueue: Map<string, BuildQueueEntry> = new Map();  // nodeId -> entry

  constructor(sectors: Map<string, SectorState>) {
    this.sectors = sectors;
  }

  getSector(coords: Coords): SectorState | undefined {
    return this.sectors.get(`${coords.x},${coords.y}`);
  }

  getSectorByKey(key: string): SectorState | undefined {
    return this.sectors.get(key);
  }

  getAllSectors(): Map<string, SectorState> {
    return this.sectors;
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

        // Mark structure as complete
        if (found) {
          const building = found.node.structures.find(s => s.buildProgress < 100);
          if (building) {
            building.buildProgress = 100;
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
}
