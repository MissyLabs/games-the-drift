import { createHash } from 'node:crypto';
import type { PlayerState, ResourceInventory, NodeState, ResourceType, SectorEvent, SectorEventType, StructureType, CraftJob, CraftingRecipe, Alliance } from '../shared/types.js';
import {
  DECAY_THRESHOLD, EXTRACTOR_PRODUCTION_RATE, REFINERY_PRODUCTION_RATE,
  BEACON_BONUS_RATE, DECAY_HEALTH_PER_TICK, REPAIR_HEALTH_PER_TICK,
  WALL_DECAY_RESISTANCE, CRAFTING_RECIPES, MAX_RESOURCE_BALANCE,
} from '../shared/constants.js';
import { SectorManager } from './sector-manager.js';
import { generateChallenge } from './world-generator.js';

export interface TickResult {
  resourcesProduced: Map<string, { resources: ResourceInventory; details: Array<{ nodeId: string; resource: ResourceType; amount: number }> }>;
  decayedNodes: Array<{ nodeId: string; sectorKey: string; owner: string }>;
  completedBuilds: Array<{ nodeId: string; sectorKey: string; builder: string; structureType: StructureType; isUpgrade?: boolean; newLevel?: number }>;
  sectorEvents: Array<{ sectorKey: string; event: SectorEvent }>;
  completedCrafts: Array<{ job: CraftJob; recipe: CraftingRecipe }>;
}

export class TickProcessor {
  private worldSeed: string;
  /** Active craft jobs keyed by `nodeId:recipeId`. */
  private readonly craftQueue: Map<string, CraftJob> = new Map();

  /** Reference to alliances map for ally tending mechanic. */
  private alliances: Map<string, Alliance> = new Map();

  constructor(
    private sectorManager: SectorManager,
    private players: Map<string, PlayerState>,
    worldSeed: string = '',
  ) {
    this.worldSeed = worldSeed;
  }

  /** Set the alliances map reference (for ally tending during decay). */
  setAlliances(alliances: Map<string, Alliance>): void {
    this.alliances = alliances;
  }

  /** Get the craft queue (for persistence / inspection). */
  getCraftQueue(): Map<string, CraftJob> {
    return this.craftQueue;
  }

  /**
   * Start a craft job. Returns null on success, or an error string.
   */
  startCraft(recipeId: string, nodeId: string, sectorKey: string, crafterPubkey: string): string | null {
    const recipe = CRAFTING_RECIPES.find(r => r.id === recipeId);
    if (!recipe) return 'Unknown recipe';

    // Check node has the required structure at the right level
    const found = this.sectorManager.findNode(nodeId);
    if (!found) return 'Node not found';
    if (found.node.owner !== crafterPubkey) return 'Not the owner';

    const requiredStructure = found.node.structures.find(
      s => s.type === recipe.requiredStructure && s.buildProgress >= 100 && s.level >= recipe.minLevel,
    );
    if (!requiredStructure) {
      return `Requires ${recipe.requiredStructure} level ${recipe.minLevel}`;
    }

    // Check not already crafting at this node
    const craftKey = `${nodeId}:${recipeId}`;
    if (this.craftQueue.has(craftKey)) return 'Craft already in progress';

    // Check player has enough resources
    const player = this.players.get(crafterPubkey);
    if (!player) return 'Player not found';

    for (const [resource, amount] of Object.entries(recipe.inputs)) {
      if ((player.inventory[resource] ?? 0) < amount) {
        return `Insufficient ${resource} (need ${amount}, have ${player.inventory[resource] ?? 0})`;
      }
    }

    // Deduct input resources
    for (const [resource, amount] of Object.entries(recipe.inputs)) {
      player.inventory[resource] = (player.inventory[resource] ?? 0) - amount;
    }

    this.craftQueue.set(craftKey, {
      recipeId,
      nodeId,
      sectorKey,
      crafterPubkey,
      ticksRemaining: recipe.craftTicks,
    });

    return null;
  }

  processTick(currentTick: number): TickResult {
    const result: TickResult = {
      resourcesProduced: new Map(),
      decayedNodes: [],
      completedBuilds: [],
      sectorEvents: [],
      completedCrafts: [],
    };

    // 1. Process sector events
    this.processSectorEvents(currentTick, result);

    // 2. Process resource production
    this.processResources(currentTick, result);

    // 3. Process decay
    this.processDecay(currentTick, result);

    // 4. Process builds
    this.processBuilds(result);

    // 5. Process crafting
    this.processCrafts(result);

    // 6. Rotate challenges for unclaimed nodes (per PLAN.md anti-specialization)
    this.rotateChallenges(currentTick);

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

        // Bonus from completed extractors (production scales with level)
        const extractors = node.structures.filter(
          s => s.type === 'extractor' && s.buildProgress >= 100,
        );
        for (const ext of extractors) {
          amount += EXTRACTOR_PRODUCTION_RATE * ext.level;
        }

        // Beacon bonus: check if any beacon exists in same sector (scales with level)
        const sector = this.sectorManager.getSectorByKey(sectorKey);
        if (sector) {
          for (const sectorNode of sector.nodes) {
            const beacons = sectorNode.structures.filter(
              s => s.type === 'beacon' && s.buildProgress >= 100,
            );
            for (const beacon of beacons) {
              amount += BEACON_BONUS_RATE * beacon.level;
            }
          }
        }

        resources[resource] = (resources[resource] || 0) + amount;
        details.push({ nodeId: node.nodeId, resource, amount });

        // Refinery: produces PLASMA from other resources (scales with level)
        const refineries = node.structures.filter(
          s => s.type === 'refinery' && s.buildProgress >= 100,
        );
        if (refineries.length > 0) {
          let plasmaAmount = 0;
          for (const ref of refineries) {
            plasmaAmount += REFINERY_PRODUCTION_RATE * ref.level;
          }
          resources['PLASMA'] = (resources['PLASMA'] || 0) + plasmaAmount;
          details.push({ nodeId: node.nodeId, resource: 'PLASMA', amount: plasmaAmount });
        }
      }

      // Add to player inventory (capped at MAX_RESOURCE_BALANCE)
      for (const [res, amt] of Object.entries(resources)) {
        player.inventory[res] = Math.min(
          MAX_RESOURCE_BALANCE,
          (player.inventory[res] || 0) + amt,
        );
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

        // Check if an ally is present in this sector (ally tending pauses decay)
        const isAllyTending = !isPresent && this.isAllyPresentInSector(node.owner, key);

        const ticksAbsent = (isPresent || isAllyTending) ? 0 : (currentTick - player.lastSeenTick);

        if (ticksAbsent >= DECAY_THRESHOLD) {
          // Wall structures reduce decay rate for all structures on the node
          const hasWall = node.structures.some(
            s => s.type === 'wall' && s.buildProgress >= 100 && s.health > 0,
          );
          const decayRate = hasWall
            ? Math.round(DECAY_HEALTH_PER_TICK * WALL_DECAY_RESISTANCE)
            : DECAY_HEALTH_PER_TICK;

          // Gradual decay: reduce health of all completed structures
          let hasCompletedAlive = false;
          let hasCompleted = false;
          for (const structure of node.structures) {
            if (structure.buildProgress < 100) continue; // Don't decay incomplete builds
            hasCompleted = true;
            structure.health = Math.max(0, structure.health - decayRate);
            if (structure.health > 0) hasCompletedAlive = true;
          }

          // Remove destroyed structures (health === 0)
          node.structures = node.structures.filter(s => s.health > 0 || s.buildProgress < 100);

          // If all completed structures destroyed, unclaim the node
          // (but not if there are only incomplete builds remaining)
          if (hasCompleted && !hasCompletedAlive && node.structures.filter(s => s.buildProgress >= 100).length === 0) {
            node.structures = [];
            node.owner = null;
            // Clean up any orphaned build queue entry for this node
            this.sectorManager.getBuildQueue().delete(node.nodeId);
            // Clean up any orphaned craft queue entries for this node
            for (const [craftKey] of this.craftQueue) {
              if (craftKey.startsWith(node.nodeId + ':')) {
                this.craftQueue.delete(craftKey);
              }
            }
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

  /**
   * Check if an allied player is present (subscribed) in the given sector.
   * Per PLAN.md, allies can "tend" structures for offline players, pausing decay.
   */
  private isAllyPresentInSector(ownerPubkey: string, sectorKey: string): boolean {
    for (const alliance of this.alliances.values()) {
      if (!alliance.members.includes(ownerPubkey)) continue;
      for (const memberPubkey of alliance.members) {
        if (memberPubkey === ownerPubkey) continue;
        const member = this.players.get(memberPubkey);
        if (member && member.subscribedSectors.has(sectorKey)) {
          return true;
        }
      }
    }
    return false;
  }

  private processBuilds(result: TickResult): void {
    const completed = this.sectorManager.processBuildTick();
    for (const entry of completed) {
      // For upgrades, find the new level
      let newLevel: number | undefined;
      if (entry.isUpgrade && entry.upgradeStructureIndex !== undefined) {
        const found = this.sectorManager.findNode(entry.nodeId);
        if (found) {
          const structure = found.node.structures[entry.upgradeStructureIndex];
          newLevel = structure?.level;
        }
      }

      result.completedBuilds.push({
        nodeId: entry.nodeId,
        sectorKey: entry.sectorKey,
        builder: entry.builderPubkey,
        structureType: entry.structureType,
        isUpgrade: entry.isUpgrade,
        newLevel,
      });
    }
  }

  /**
   * Process active craft jobs: advance timers and complete finished crafts.
   */
  private processCrafts(result: TickResult): void {
    for (const [key, job] of this.craftQueue) {
      job.ticksRemaining--;
      if (job.ticksRemaining <= 0) {
        const recipe = CRAFTING_RECIPES.find(r => r.id === job.recipeId);
        if (recipe) {
          // Grant output resources to the crafter (capped)
          const player = this.players.get(job.crafterPubkey);
          if (player) {
            for (const [resource, amount] of Object.entries(recipe.outputs)) {
              player.inventory[resource] = Math.min(
                MAX_RESOURCE_BALANCE,
                (player.inventory[resource] ?? 0) + amount,
              );
            }
          }
          result.completedCrafts.push({ job: { ...job }, recipe });
        }
        this.craftQueue.delete(key);
      }
    }
  }

  /**
   * Process sector events: spawn new events, advance existing ones,
   * apply effects (storm damage, windfall bonuses).
   */
  private processSectorEvents(currentTick: number, result: TickResult): void {
    for (const [key, sector] of this.sectorManager.getAllSectors()) {
      // Advance existing events
      if (sector.activeEvent) {
        sector.activeEvent.ticksRemaining--;
        if (sector.activeEvent.ticksRemaining <= 0) {
          sector.activeEvent = null;
        } else {
          // Apply ongoing event effects
          this.applyEventEffect(key, sector, sector.activeEvent, result);
        }
        continue; // Don't spawn new events while one is active
      }

      // Probabilistic event spawning (deterministic from seed + tick + sector)
      if (this.worldSeed) {
        const eventHash = createHash('sha256')
          .update(this.worldSeed + ':event:' + key + ':' + currentTick)
          .digest('hex');
        const eventRoll = parseInt(eventHash.slice(0, 4), 16) % 100;

        // 5% chance of event per sector per tick
        if (eventRoll < 5) {
          const eventType = this.determineEventType(eventHash);
          const event: SectorEvent = {
            type: eventType,
            startTick: currentTick,
            ticksRemaining: eventType === 'storm' ? 3 : eventType === 'windfall' ? 1 : 5,
            data: this.generateEventData(eventType, eventHash),
          };
          sector.activeEvent = event;
          result.sectorEvents.push({ sectorKey: key, event });
        }
      }
    }
  }

  private determineEventType(hash: string): SectorEventType {
    const roll = parseInt(hash.slice(4, 6), 16) % 3;
    switch (roll) {
      case 0: return 'storm';
      case 1: return 'windfall';
      default: return 'rare-node';
    }
  }

  private generateEventData(type: SectorEventType, hash: string): Record<string, unknown> {
    switch (type) {
      case 'storm':
        return { damagePerTick: 10, description: 'A violent storm damages structures' };
      case 'windfall':
        return {
          resource: 'CRYSTAL',
          amount: 5 + (parseInt(hash.slice(6, 8), 16) % 10),
          description: 'A resource windfall grants bonus materials',
        };
      case 'rare-node':
        return { productionBonus: 2, description: 'A rare mineral deposit is discovered' };
    }
  }

  private applyEventEffect(
    sectorKey: string,
    sector: { nodes: NodeState[] },
    event: SectorEvent,
    result: TickResult,
  ): void {
    switch (event.type) {
      case 'storm':
        // Damage all structures in the sector
        for (const node of sector.nodes) {
          for (const structure of node.structures) {
            if (structure.buildProgress >= 100) {
              structure.health = Math.max(0, structure.health - (event.data.damagePerTick as number));
            }
          }
        }
        break;

      case 'windfall': {
        // Grant bonus resources to all players in this sector (capped)
        const resource = event.data.resource as string;
        const amount = event.data.amount as number;
        for (const player of this.players.values()) {
          if (player.subscribedSectors.has(sectorKey)) {
            player.inventory[resource] = Math.min(
              MAX_RESOURCE_BALANCE,
              (player.inventory[resource] ?? 0) + amount,
            );
          }
        }
        break;
      }

      case 'rare-node': {
        // Temporarily boost production for all owned nodes in this sector
        const bonus = (event.data.productionBonus as number) ?? 2;
        for (const node of sector.nodes) {
          if (node.owner) {
            const player = this.players.get(node.owner);
            if (player) {
              const resource = node.resource;
              const amount = bonus;
              player.inventory[resource] = Math.min(
                MAX_RESOURCE_BALANCE,
                (player.inventory[resource] ?? 0) + amount,
              );
            }
          }
        }
        break;
      }
    }
  }

  /**
   * Rotate challenge types for unclaimed nodes each tick.
   *
   * Per PLAN.md: "The host can rotate challenge types per tick to prevent
   * specialization exploits."  Regenerating from seed + nodeId + tick
   * ensures the type may change while remaining deterministic and verifiable.
   */
  private rotateChallenges(currentTick: number): void {
    for (const [sectorKey, sector] of this.sectorManager.getAllSectors()) {
      // Count active bots for dynamic difficulty
      let activeBots = 0;
      for (const player of this.players.values()) {
        if (player.subscribedSectors.has(sectorKey)) activeBots++;
      }

      // Count teleporters in this sector for difficulty scaling
      let teleporterCount = 0;
      for (const node of sector.nodes) {
        teleporterCount += node.structures.filter(
          s => s.type === 'teleporter' && s.buildProgress >= 100,
        ).length;
      }

      for (const node of sector.nodes) {
        if (node.owner === null && node.challenge !== null) {
          node.challenge = generateChallenge(
            this.worldSeed,
            node.nodeId,
            currentTick,
            activeBots,
            teleporterCount,
          );
        }
      }
    }
  }
}
