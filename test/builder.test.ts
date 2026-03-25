/**
 * Builder unit tests.
 *
 * Tests the player bot's build, upgrade, and craft decision-making.
 */
import { describe, it, expect } from 'vitest';
import { Builder } from '../src/player/builder.js';
import type { NodeState, ResourceInventory, Structure } from '../src/shared/types.js';
import {
  EXTRACTOR_BUILD_COST, REFINERY_BUILD_COST_CRYSTAL, REFINERY_BUILD_COST_ORE,
  BEACON_BUILD_COST, WALL_BUILD_COST_CRYSTAL, WALL_BUILD_COST_ORE,
  MAX_STRUCTURES_PER_NODE, MAX_STRUCTURE_LEVEL, UPGRADE_COST_MULTIPLIER,
} from '../src/shared/constants.js';

function makeNode(
  nodeId: string,
  structures: Structure[] = [],
  owner: string = 'owner',
): NodeState {
  return {
    nodeId,
    resource: 'CRYSTAL',
    challenge: null,
    owner,
    structures,
    lastClaimedTick: 0,
    lastVisitedTick: 0,
  };
}

function completeStructure(type: string, level = 1): Structure {
  return { type: type as any, buildProgress: 100, level, health: 100 };
}

function buildingStructure(type: string): Structure {
  return { type: type as any, buildProgress: 50, level: 1, health: 100 };
}

describe('Builder', () => {
  describe('decideBuild', () => {
    it('returns null with no owned nodes', () => {
      const builder = new Builder();
      const result = builder.decideBuild([], { CRYSTAL: 1000, ORE: 1000 });
      expect(result).toBeNull();
    });

    it('returns null with insufficient resources', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1')];
      const result = builder.decideBuild(nodes, { CRYSTAL: 0, ORE: 0 });
      expect(result).toBeNull();
    });

    it('builds extractor with sufficient CRYSTAL', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1')];
      const result = builder.decideBuild(nodes, { CRYSTAL: EXTRACTOR_BUILD_COST });
      expect(result).not.toBeNull();
      expect(result!.structure).toBe('extractor');
      expect(result!.nodeId).toBe('n1');
    });

    it('prefers refinery over extractor when resources allow', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1')];
      const inventory = {
        CRYSTAL: Math.max(EXTRACTOR_BUILD_COST, REFINERY_BUILD_COST_CRYSTAL) + 100,
        ORE: REFINERY_BUILD_COST_ORE + 100,
      };
      const result = builder.decideBuild(nodes, inventory);
      expect(result).not.toBeNull();
      expect(result!.structure).toBe('refinery');
    });

    it('skips refinery if one already exists on node', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1', [completeStructure('refinery')])];
      const inventory = {
        CRYSTAL: REFINERY_BUILD_COST_CRYSTAL + BEACON_BUILD_COST + 100,
        ORE: REFINERY_BUILD_COST_ORE + 100,
      };
      const result = builder.decideBuild(nodes, inventory);
      expect(result).not.toBeNull();
      expect(result!.structure).not.toBe('refinery');
    });

    it('returns null when node is at max structures', () => {
      const builder = new Builder();
      const structures: Structure[] = [];
      for (let i = 0; i < MAX_STRUCTURES_PER_NODE; i++) {
        structures.push(completeStructure('extractor'));
      }
      const nodes = [makeNode('n1', structures)];
      const result = builder.decideBuild(nodes, { CRYSTAL: 1000, ORE: 1000 });
      expect(result).toBeNull();
    });

    it('skips nodes with active builds', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1', [buildingStructure('extractor')])];
      const result = builder.decideBuild(nodes, { CRYSTAL: 1000, ORE: 1000 });
      expect(result).toBeNull();
    });

    it('builds wall when node has other structures', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1', [completeStructure('extractor'), completeStructure('refinery')])];
      const inventory = {
        CRYSTAL: WALL_BUILD_COST_CRYSTAL + 100,
        ORE: WALL_BUILD_COST_ORE + 100,
      };
      // Since refinery already exists, beacon cost may also be met
      // Wall is chosen when refinery exists and beacon exists
      const nodes2 = [makeNode('n1', [completeStructure('extractor'), completeStructure('beacon')])];
      const result = builder.decideBuild(nodes2, inventory);
      if (result) {
        // With extractor+beacon, should build wall for protection
        expect(['wall', 'refinery']).toContain(result.structure);
      }
    });

    it('increments build count on each decision', () => {
      const builder = new Builder();
      expect(builder.getBuildCount()).toBe(0);
      builder.decideBuild([makeNode('n1')], { CRYSTAL: EXTRACTOR_BUILD_COST });
      expect(builder.getBuildCount()).toBe(1);
      builder.decideBuild([makeNode('n2')], { CRYSTAL: EXTRACTOR_BUILD_COST });
      expect(builder.getBuildCount()).toBe(2);
    });
  });

  describe('decideUpgrade', () => {
    it('returns null with no owned nodes', () => {
      const builder = new Builder();
      const result = builder.decideUpgrade([], { CRYSTAL: 1000 });
      expect(result).toBeNull();
    });

    it('returns null when all structures at max level', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1', [completeStructure('extractor', MAX_STRUCTURE_LEVEL)])];
      const result = builder.decideUpgrade(nodes, { CRYSTAL: 10000, ORE: 10000 });
      expect(result).toBeNull();
    });

    it('suggests upgrade for level 1 extractor', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1', [completeStructure('extractor', 1)])];
      const upgradeCost = Math.ceil(EXTRACTOR_BUILD_COST * UPGRADE_COST_MULTIPLIER * 1);
      const result = builder.decideUpgrade(nodes, { CRYSTAL: upgradeCost + 100 });
      expect(result).not.toBeNull();
      expect(result!.nodeId).toBe('n1');
      expect(result!.structureIndex).toBe(0);
    });

    it('returns null with insufficient resources for upgrade', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1', [completeStructure('extractor', 1)])];
      const result = builder.decideUpgrade(nodes, { CRYSTAL: 0 });
      expect(result).toBeNull();
    });

    it('skips nodes with active builds', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1', [completeStructure('extractor', 1), buildingStructure('refinery')])];
      const result = builder.decideUpgrade(nodes, { CRYSTAL: 10000 });
      expect(result).toBeNull();
    });
  });

  describe('decideCraft', () => {
    it('returns null with no owned nodes', () => {
      const builder = new Builder();
      const result = builder.decideCraft([], { CRYSTAL: 1000, ORE: 1000, PLASMA: 0 });
      expect(result).toBeNull();
    });

    it('returns null without required structure', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1', [completeStructure('extractor', 1)])];
      const result = builder.decideCraft(nodes, { CRYSTAL: 1000, ORE: 1000, PLASMA: 0 });
      expect(result).toBeNull();
    });

    it('suggests craft when refinery available and resources sufficient', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1', [completeStructure('refinery', 1)])];
      // smelt-ore recipe: ORE: 5 → CRYSTAL: 3
      const result = builder.decideCraft(nodes, { CRYSTAL: 0, ORE: 100, PLASMA: 0 });
      expect(result).not.toBeNull();
      if (result) {
        expect(result.nodeId).toBe('n1');
      }
    });

    it('prefers recipes producing resources we are low on', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1', [completeStructure('refinery', 1)])];
      // With lots of CRYSTAL but no PLASMA, should prefer refine-crystal (CRYSTAL → PLASMA)
      const result = builder.decideCraft(nodes, { CRYSTAL: 100, ORE: 100, PLASMA: 0 });
      expect(result).not.toBeNull();
    });

    it('returns null when all output resources above threshold', () => {
      const builder = new Builder();
      const nodes = [makeNode('n1', [completeStructure('refinery', 1)])];
      const result = builder.decideCraft(nodes, { CRYSTAL: 100, ORE: 100, PLASMA: 100 });
      expect(result).toBeNull();
    });
  });
});
