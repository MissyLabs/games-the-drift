import type { NodeState, ResourceInventory, StructureType } from '../shared/types.js';
import {
  EXTRACTOR_BUILD_COST, REFINERY_BUILD_COST_CRYSTAL, REFINERY_BUILD_COST_ORE,
  BEACON_BUILD_COST, WALL_BUILD_COST_CRYSTAL, WALL_BUILD_COST_ORE,
  MAX_STRUCTURES_PER_NODE,
} from '../shared/constants.js';

export interface BuildDecision {
  nodeId: string;
  structure: StructureType;
}

export class Builder {
  private buildCount = 0;

  getBuildCount(): number {
    return this.buildCount;
  }

  /**
   * Decide whether to build and on which node.
   * Strategy:
   * 1. If we have ORE + CRYSTAL, prefer refinery (produces PLASMA)
   * 2. If we have enough CRYSTAL, build beacon for sector-wide bonus
   * 3. Default to extractor for more resource production
   */
  decideBuild(
    ownedNodes: NodeState[],
    inventory: ResourceInventory,
  ): BuildDecision | null {
    const crystals = inventory['CRYSTAL'] || 0;
    const ore = inventory['ORE'] || 0;

    // Find a node with room and no active build
    const buildableNode = ownedNodes.find(node => {
      const complete = node.structures.filter(s => s.buildProgress >= 100);
      const building = node.structures.filter(s => s.buildProgress < 100);
      return complete.length < MAX_STRUCTURES_PER_NODE && building.length === 0;
    });

    if (!buildableNode) return null;

    // Strategy: try refinery first, then beacon, then wall for defense, then extractor
    if (crystals >= REFINERY_BUILD_COST_CRYSTAL && ore >= REFINERY_BUILD_COST_ORE) {
      // Only build refinery if we don't already have one on this node
      const hasRefinery = buildableNode.structures.some(
        s => s.type === 'refinery' && s.buildProgress >= 100,
      );
      if (!hasRefinery) {
        this.buildCount++;
        return { nodeId: buildableNode.nodeId, structure: 'refinery' };
      }
    }

    if (crystals >= BEACON_BUILD_COST) {
      // Only one beacon per node
      const hasBeacon = buildableNode.structures.some(
        s => s.type === 'beacon' && s.buildProgress >= 100,
      );
      if (!hasBeacon) {
        this.buildCount++;
        return { nodeId: buildableNode.nodeId, structure: 'beacon' };
      }
    }

    // Build wall on nodes with existing structures for decay protection
    if (crystals >= WALL_BUILD_COST_CRYSTAL && ore >= WALL_BUILD_COST_ORE) {
      const hasWall = buildableNode.structures.some(
        s => s.type === 'wall' && s.buildProgress >= 100,
      );
      const hasOtherStructures = buildableNode.structures.some(
        s => s.type !== 'wall' && s.buildProgress >= 100,
      );
      if (!hasWall && hasOtherStructures) {
        this.buildCount++;
        return { nodeId: buildableNode.nodeId, structure: 'wall' };
      }
    }

    if (crystals >= EXTRACTOR_BUILD_COST) {
      this.buildCount++;
      return { nodeId: buildableNode.nodeId, structure: 'extractor' };
    }

    return null;
  }
}
