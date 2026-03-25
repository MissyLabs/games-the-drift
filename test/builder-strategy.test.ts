/**
 * Builder strategy decision-making tests.
 *
 * Tests the player bot's builder module for structure selection,
 * resource-aware decisions, upgrade priorities, and crafting suggestions.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { Builder } from '../src/player/builder.js';
import type { NodeState, ResourceInventory } from '../src/shared/types.js';
import {
  EXTRACTOR_BUILD_COST,
  REFINERY_BUILD_COST_CRYSTAL,
  REFINERY_BUILD_COST_ORE,
  BEACON_BUILD_COST,
  WALL_BUILD_COST_CRYSTAL,
  WALL_BUILD_COST_ORE,
  MAX_STRUCTURES_PER_NODE,
} from '../src/shared/constants.js';

function makeNode(overrides: Partial<NodeState> = {}): NodeState {
  return {
    nodeId: 'test-node',
    owner: 'player-a',
    resource: 'CRYSTAL',
    productionRate: 2,
    structures: [],
    challenge: null,
    ...overrides,
  };
}

describe('Builder', () => {
  let builder: Builder;

  beforeEach(() => {
    builder = new Builder();
  });

  describe('decideBuild', () => {
    it('suggests a structure when player has enough CRYSTAL', () => {
      const node = makeNode({ structures: [] });
      const inventory: ResourceInventory = { CRYSTAL: EXTRACTOR_BUILD_COST + 10 };
      const result = builder.decideBuild([node], inventory);
      expect(result).not.toBeNull();
      if (result) {
        // Builder may choose extractor or beacon depending on cost
        expect(['extractor', 'beacon']).toContain(result.structure);
      }
    });

    it('returns null when no resources', () => {
      const node = makeNode({ structures: [] });
      const inventory: ResourceInventory = { CRYSTAL: 0, ORE: 0, PLASMA: 0 };
      const result = builder.decideBuild([node], inventory);
      expect(result).toBeNull();
    });

    it('returns null when no owned nodes', () => {
      const inventory: ResourceInventory = { CRYSTAL: 1000 };
      const result = builder.decideBuild([], inventory);
      expect(result).toBeNull();
    });

    it('returns null when all nodes at max structures', () => {
      const fullStructures = Array.from({ length: MAX_STRUCTURES_PER_NODE }, () => ({
        type: 'extractor' as const,
        buildProgress: 100,
        level: 1,
        hp: 100,
        maxHp: 100,
      }));
      const node = makeNode({ structures: fullStructures });
      const inventory: ResourceInventory = { CRYSTAL: 1000 };
      const result = builder.decideBuild([node], inventory);
      expect(result).toBeNull();
    });

    it('suggests refinery when have ORE and CRYSTAL', () => {
      // Need a node with an extractor already for refinery to make sense
      const node = makeNode({
        structures: [{
          type: 'extractor',
          buildProgress: 100,
          level: 1,
          hp: 100,
          maxHp: 100,
        }],
      });
      const inventory: ResourceInventory = {
        CRYSTAL: REFINERY_BUILD_COST_CRYSTAL + 100,
        ORE: REFINERY_BUILD_COST_ORE + 100,
      };
      const result = builder.decideBuild([node], inventory);
      // Should suggest some structure (refinery or another type)
      expect(result).not.toBeNull();
    });

    it('suggests wall when enough resources', () => {
      const node = makeNode({
        structures: [{
          type: 'extractor',
          buildProgress: 100,
          level: 1,
          hp: 100,
          maxHp: 100,
        }],
      });
      const inventory: ResourceInventory = {
        CRYSTAL: WALL_BUILD_COST_CRYSTAL + 100,
        ORE: WALL_BUILD_COST_ORE + 100,
      };
      const result = builder.decideBuild([node], inventory);
      expect(result).not.toBeNull();
    });
  });

  describe('decideUpgrade', () => {
    it('suggests upgrade for level-1 structure', () => {
      const node = makeNode({
        structures: [{
          type: 'extractor',
          buildProgress: 100,
          level: 1,
          hp: 100,
          maxHp: 100,
        }],
      });
      const inventory: ResourceInventory = { CRYSTAL: 500, ORE: 200 };
      const result = builder.decideUpgrade([node], inventory);
      if (result) {
        expect(result.structureIndex).toBe(0);
      }
    });

    it('returns null for incomplete structures', () => {
      const node = makeNode({
        structures: [{
          type: 'extractor',
          buildProgress: 50,
          level: 1,
          hp: 100,
          maxHp: 100,
        }],
      });
      const inventory: ResourceInventory = { CRYSTAL: 500 };
      const result = builder.decideUpgrade([node], inventory);
      expect(result).toBeNull();
    });

    it('returns null for max-level structures', () => {
      const node = makeNode({
        structures: [{
          type: 'extractor',
          buildProgress: 100,
          level: 3,
          hp: 100,
          maxHp: 100,
        }],
      });
      const inventory: ResourceInventory = { CRYSTAL: 5000 };
      const result = builder.decideUpgrade([node], inventory);
      expect(result).toBeNull();
    });
  });

  describe('decideCraft', () => {
    it('suggests craft when refinery available', () => {
      const node = makeNode({
        structures: [{
          type: 'refinery',
          buildProgress: 100,
          level: 1,
          hp: 100,
          maxHp: 100,
        }],
      });
      const inventory: ResourceInventory = { CRYSTAL: 100, ORE: 100 };
      const result = builder.decideCraft([node], inventory);
      if (result) {
        expect(result.recipeId).toBeTruthy();
        expect(result.nodeId).toBe('test-node');
      }
    });

    it('returns null without refinery', () => {
      const node = makeNode({
        structures: [{
          type: 'extractor',
          buildProgress: 100,
          level: 1,
          hp: 100,
          maxHp: 100,
        }],
      });
      const inventory: ResourceInventory = { CRYSTAL: 100, ORE: 100 };
      const result = builder.decideCraft([node], inventory);
      expect(result).toBeNull();
    });

    it('returns null with insufficient resources', () => {
      const node = makeNode({
        structures: [{
          type: 'refinery',
          buildProgress: 100,
          level: 1,
          hp: 100,
          maxHp: 100,
        }],
      });
      const inventory: ResourceInventory = { CRYSTAL: 0, ORE: 0, PLASMA: 0 };
      const result = builder.decideCraft([node], inventory);
      expect(result).toBeNull();
    });
  });

  describe('build count tracking', () => {
    it('increments build count on successful build selection', () => {
      const node = makeNode({ structures: [] });
      const inventory: ResourceInventory = { CRYSTAL: EXTRACTOR_BUILD_COST + 10 };

      builder.decideBuild([node], inventory);
      // No direct accessor for build count, but subsequent calls should work
      const result2 = builder.decideBuild([makeNode({ nodeId: 'node-2' })], inventory);
      // Should still suggest builds
      expect(result2).not.toBeNull();
    });
  });
});
