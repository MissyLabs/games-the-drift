import type { PlayerState, ResourceInventory, NodeState, ResourceType } from '../shared/types.js';
import {
  DECAY_THRESHOLD, EXTRACTOR_PRODUCTION_RATE, REFINERY_PRODUCTION_RATE,
  BEACON_BONUS_RATE, DECAY_HEALTH_PER_TICK, REPAIR_HEALTH_PER_TICK,
} from '../shared/constants.js';
import { SectorManager } from './sector-manager.js';

export interface TickResult {
  resourcesProduced: Map<string, { resources: ResourceInventory; details: Array<{ nodeId: string; resource: ResourceType; amount: number }> }>;
  decayedNodes: Array<{ nodeId: string; sectorKey: string; owner: string }>;
  completedBuilds: Array<{ nodeId: string; sectorKey: string; builder: string }>;
}

export class TickProcessor {
  constructor(
    private sectorManager: SectorManager,
    private players: Map<string, PlayerState>,
  ) {}

  processTick(currentTick: number): TickResult {
    const result: TickResult = {
      resourcesProduced: new Map(),
      decayedNodes: [],
      completedBuilds: [],
    };

    // 1. Process resource production
    this.processResources(currentTick, result);

    // 2. Process decay
    this.processDecay(currentTick, result);

    // 3. Process builds
    this.processBuilds(result);

    return result;
  }

  private processResources(currentTick: number, result: TickResult): void {
    for (const [pubkey, player] of this.players) {
      const owned = this.sectorManager.getOwnedNodes(pubkey);
      if (owned.length === 0) continue;

      const resources: ResourceInventory = {};
      const details: Array<{ nodeId: string; resource: ResourceType; amount: number }> = [];

      for (const { node, sectorKey } of owned) {
        // Base production of the node's resource type
        let amount = node.productionRate;
        const resource = node.resource;

        // Bonus from completed extractors
        const extractors = node.structures.filter(
          s => s.type === 'extractor' && s.buildProgress >= 100,
        );
        amount += extractors.length * EXTRACTOR_PRODUCTION_RATE;

        // Beacon bonus: check if any beacon exists in same sector
        const sector = this.sectorManager.getSectorByKey(sectorKey);
        if (sector) {
          for (const sectorNode of sector.nodes) {
            const beacons = sectorNode.structures.filter(
              s => s.type === 'beacon' && s.buildProgress >= 100,
            );
            amount += beacons.length * BEACON_BONUS_RATE;
          }
        }

        resources[resource] = (resources[resource] || 0) + amount;
        details.push({ nodeId: node.nodeId, resource, amount });

        // Refinery: produces PLASMA from other resources
        const refineries = node.structures.filter(
          s => s.type === 'refinery' && s.buildProgress >= 100,
        );
        if (refineries.length > 0) {
          const plasmaAmount = refineries.length * REFINERY_PRODUCTION_RATE;
          resources['PLASMA'] = (resources['PLASMA'] || 0) + plasmaAmount;
          details.push({ nodeId: node.nodeId, resource: 'PLASMA', amount: plasmaAmount });
        }
      }

      // Add to player inventory
      for (const [res, amt] of Object.entries(resources)) {
        player.inventory[res] = (player.inventory[res] || 0) + amt;
      }

      result.resourcesProduced.set(pubkey, { resources, details });
    }
  }

  private processDecay(currentTick: number, result: TickResult): void {
    for (const [key, sector] of this.sectorManager.getAllSectors()) {
      for (const node of sector.nodes) {
        if (!node.owner) continue;
        if (node.structures.length === 0) continue;

        const player = this.players.get(node.owner);
        if (!player) continue;

        // Check if player is present in this sector
        const isPresent = player.subscribedSectors.has(key);
        const ticksAbsent = isPresent ? 0 : (currentTick - player.lastSeenTick);

        if (ticksAbsent >= DECAY_THRESHOLD) {
          // Gradual decay: reduce health of all structures
          let allDestroyed = true;
          for (const structure of node.structures) {
            if (structure.buildProgress < 100) continue; // Don't decay incomplete builds
            structure.health = Math.max(0, structure.health - DECAY_HEALTH_PER_TICK);
            if (structure.health > 0) allDestroyed = false;
          }

          // Remove destroyed structures (health === 0)
          node.structures = node.structures.filter(s => s.health > 0 || s.buildProgress < 100);

          // If all structures destroyed, unclaim the node
          if (allDestroyed || node.structures.length === 0) {
            node.structures = [];
            node.owner = null;
            result.decayedNodes.push({
              nodeId: node.nodeId,
              sectorKey: key,
              owner: player.pubkeyHex,
            });
          }
        } else if (isPresent) {
          // Repair: slowly restore health when owner is present
          for (const structure of node.structures) {
            if (structure.health < 100 && structure.buildProgress >= 100) {
              structure.health = Math.min(100, structure.health + REPAIR_HEALTH_PER_TICK);
            }
          }
        }
      }
    }
  }

  private processBuilds(result: TickResult): void {
    const completed = this.sectorManager.processBuildTick();
    for (const entry of completed) {
      result.completedBuilds.push({
        nodeId: entry.nodeId,
        sectorKey: entry.sectorKey,
        builder: entry.builderPubkey,
      });
    }
  }
}
