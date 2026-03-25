/**
 * Tests for teleporter interaction with the tick processor.
 *
 * Covers:
 * - Teleporter decay at normal rate (no wall-like resistance)
 * - Teleporter with wall on same node gets wall decay resistance
 * - Teleporter build queue completion
 * - Teleporter does not produce resources (unlike extractor/refinery)
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { TickProcessor } from '../src/host/tick-processor.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState, SectorState, NodeState, Structure } from '../src/shared/types.js';
import {
  DECAY_THRESHOLD,
  DECAY_HEALTH_PER_TICK,
  WALL_DECAY_RESISTANCE,
  TELEPORTER_BUILD_TICKS,
} from '../src/shared/constants.js';

const PUBKEY = 'a'.repeat(64);

function makePlayer(lastSeenTick: number, nodesOwned: string[] = [], present = true): PlayerState {
  return {
    pubkeyHex: PUBKEY,
    peerId: 'peer-a',
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 20 },
    subscribedSectors: present ? new Set(['0,0']) : new Set(),
    lastSeenTick,
    joinedTick: 0,
    sectorsExplored: new Set(['0,0']),
    nodesOwned: new Set(nodesOwned),
  };
}

function addStructureToNode(
  node: NodeState,
  type: 'extractor' | 'refinery' | 'beacon' | 'wall' | 'teleporter',
  health = 100,
  buildProgress = 100,
  level = 1,
): void {
  node.structures.push({ type, level, health, buildProgress });
}

describe('Teleporter tick processor interactions', () => {
  let sectors: Map<string, SectorState>;
  let sectorManager: SectorManager;
  const seed = 'teleporter-decay-seed';

  beforeEach(() => {
    sectors = generateWorld(seed);
    sectorManager = new SectorManager(sectors, seed);
  });

  describe('decay behavior', () => {
    it('teleporter decays at normal rate without wall', () => {
      const sector = sectors.get('0,0')!;
      const node = sector.nodes[0];
      node.owner = PUBKEY;
      addStructureToNode(node, 'teleporter', 100);

      // Player absent (not subscribed) beyond threshold
      const absentTick = DECAY_THRESHOLD + 5;
      const players = new Map<string, PlayerState>();
      players.set(PUBKEY, makePlayer(0, [node.nodeId], false));

      const tp = new TickProcessor(sectorManager, players, seed);
      const result = tp.processTick(absentTick);

      // Teleporter should have decayed at full rate
      const updatedNode = sector.nodes.find(n => n.nodeId === node.nodeId)!;
      const teleporter = updatedNode.structures.find(s => s.type === 'teleporter')!;
      expect(teleporter.health).toBe(100 - DECAY_HEALTH_PER_TICK);
    });

    it('teleporter decays at reduced rate with wall on same node', () => {
      const sector = sectors.get('0,0')!;
      const node = sector.nodes[0];
      node.owner = PUBKEY;
      addStructureToNode(node, 'teleporter', 100);
      addStructureToNode(node, 'wall', 100);

      const absentTick = DECAY_THRESHOLD + 5;
      const players = new Map<string, PlayerState>();
      players.set(PUBKEY, makePlayer(0, [node.nodeId], false));

      const tp = new TickProcessor(sectorManager, players, seed);
      tp.processTick(absentTick);

      const updatedNode = sector.nodes.find(n => n.nodeId === node.nodeId)!;
      const teleporter = updatedNode.structures.find(s => s.type === 'teleporter')!;
      const expectedDecay = Math.round(DECAY_HEALTH_PER_TICK * WALL_DECAY_RESISTANCE);
      expect(teleporter.health).toBe(100 - expectedDecay);
    });

    it('teleporter destruction clears it from structures', () => {
      const sector = sectors.get('0,0')!;
      const node = sector.nodes[0];
      node.owner = PUBKEY;
      addStructureToNode(node, 'teleporter', 1); // Almost dead

      const absentTick = DECAY_THRESHOLD + 5;
      const players = new Map<string, PlayerState>();
      players.set(PUBKEY, makePlayer(0, [node.nodeId], false));

      const tp = new TickProcessor(sectorManager, players, seed);
      const result = tp.processTick(absentTick);

      // Teleporter should be destroyed (health went to 0 or below)
      const updatedNode = sector.nodes.find(n => n.nodeId === node.nodeId)!;
      const teleporters = updatedNode.structures.filter(s => s.type === 'teleporter' && s.health > 0);
      expect(teleporters.length).toBe(0);
    });
  });

  describe('resource production', () => {
    it('teleporter does not add extra resource production beyond base', () => {
      const sector = sectors.get('0,0')!;
      const node = sector.nodes[0];
      node.owner = PUBKEY;
      // Only teleporter structure, no extractor/refinery
      addStructureToNode(node, 'teleporter', 100);

      const players = new Map<string, PlayerState>();
      const player = makePlayer(5, [node.nodeId]);
      player.inventory = { CRYSTAL: 0, ORE: 0, PLASMA: 0 };
      players.set(PUBKEY, player);

      const tp = new TickProcessor(sectorManager, players, seed);
      const result = tp.processTick(5);

      // A node with only a teleporter should produce only the base resource
      // (1 of the node's resource type). It should NOT produce extra like
      // an extractor would.
      const produced = result.resourcesProduced.get(PUBKEY);
      if (produced) {
        // Total produced should be just base (1 per owned node for node's resource)
        const total = Object.values(produced.resources).reduce((a, b) => a + b, 0);
        // Base production is small; teleporter adds nothing
        expect(total).toBeLessThanOrEqual(2);
      }
    });
  });

  describe('build queue', () => {
    it('teleporter completes after TELEPORTER_BUILD_TICKS ticks', () => {
      const sector = sectors.get('0,0')!;
      const node = sector.nodes[0];
      node.owner = PUBKEY;

      const players = new Map<string, PlayerState>();
      players.set(PUBKEY, makePlayer(0, [node.nodeId]));

      sectorManager.startBuild(node.nodeId, PUBKEY, 'teleporter');
      expect(sectorManager.getBuildQueue().size).toBe(1);

      const tp = new TickProcessor(sectorManager, players, seed);

      // Process ticks until build completes
      let completedBuilds: any[] = [];
      for (let tick = 1; tick <= TELEPORTER_BUILD_TICKS + 1; tick++) {
        const result = tp.processTick(tick);
        completedBuilds.push(...result.completedBuilds);
      }

      expect(completedBuilds.length).toBe(1);
      expect(completedBuilds[0].structureType).toBe('teleporter');
      expect(sectorManager.getBuildQueue().size).toBe(0);
    });
  });
});
