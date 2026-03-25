import type { NodeState, ResourceInventory } from '../shared/types.js';
import { EXTRACTOR_BUILD_COST } from '../shared/constants.js';

export interface BuildDecision {
  nodeId: string;
  structure: 'extractor';
}

export class Builder {
  private buildCount = 0;

  getBuildCount(): number {
    return this.buildCount;
  }

  // Decide whether to build and on which node
  decideBuild(
    ownedNodes: NodeState[],
    inventory: ResourceInventory
  ): BuildDecision | null {
    const crystals = inventory['CRYSTAL'] || 0;
    if (crystals < EXTRACTOR_BUILD_COST) return null;

    // Find a node with room for more structures and no in-progress builds
    for (const node of ownedNodes) {
      const completeStructures = node.structures.filter(s => s.buildProgress >= 100);
      const buildingStructures = node.structures.filter(s => s.buildProgress < 100);

      if (completeStructures.length < 3 && buildingStructures.length === 0) {
        this.buildCount++;
        return { nodeId: node.nodeId, structure: 'extractor' };
      }
    }

    return null;
  }
}
