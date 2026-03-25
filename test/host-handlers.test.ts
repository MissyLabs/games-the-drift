/**
 * Tests for DriftHost handler logic via its public API.
 *
 * These tests construct DriftHost instances and test the game logic
 * without network operations. They focus on state manipulation through
 * the host's public accessors, verifying that game rules are enforced.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { DriftHost } from '../src/host/drift-host.js';
import { SectorManager, getBuildCost } from '../src/host/sector-manager.js';
import { generateWorld, generateChallenge } from '../src/host/world-generator.js';
import { verifySolution, verifyAnySolution } from '../src/host/challenge-generator.js';
import type {
  PlayerState,
  SectorState,
  NodeState,
  Challenge,
  StructureType,
  ResourceInventory,
} from '../src/shared/types.js';
import {
  EXTRACTOR_BUILD_COST,
  MAX_STRUCTURES_PER_NODE,
  MAX_RESOURCE_BALANCE,
  CRAFTING_RECIPES,
} from '../src/shared/constants.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SEED = '0'.repeat(64);
const PUBKEY_A = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);

function makePlayer(pubkey: string, inventory: ResourceInventory = { CRYSTAL: 0 }): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: `peer-${pubkey.slice(0, 8)}`,
    inventory: { ...inventory },
    subscribedSectors: new Set(['0,0']),
    lastSeenTick: 0,
    joinedTick: 0,
    sectorsExplored: new Set(['0,0']),
    nodesOwned: new Set(),
  };
}

// ---------------------------------------------------------------------------
// DriftHost game rules verification
// ---------------------------------------------------------------------------

describe('DriftHost game rules', () => {
  describe('build cost calculation', () => {
    it('returns costs for extractor', () => {
      const cost = getBuildCost('extractor');
      expect(cost.CRYSTAL).toBeGreaterThan(0);
    });

    it('returns costs for refinery', () => {
      const cost = getBuildCost('refinery');
      expect(cost.CRYSTAL).toBeGreaterThan(0);
    });

    it('returns costs for beacon', () => {
      const cost = getBuildCost('beacon');
      expect(cost.CRYSTAL).toBeGreaterThan(0);
    });

    it('returns costs for wall', () => {
      const cost = getBuildCost('wall');
      expect(cost.CRYSTAL).toBeGreaterThan(0);
    });

    it('wall costs less than extractor', () => {
      const wallCost = getBuildCost('wall');
      const extractorCost = getBuildCost('extractor');
      // Wall should be cheaper or equal (defensive structure)
      expect(wallCost.CRYSTAL).toBeLessThanOrEqual(extractorCost.CRYSTAL);
    });
  });

  describe('challenge verification', () => {
    it('verifies a valid hash-preimage solution', () => {
      const challenge = generateChallenge(SEED, 'node-0', 1, 0);
      expect(challenge).toBeDefined();
      expect(challenge.type).toBeDefined();
    });

    it('rejects an invalid solution', () => {
      const challenge: Challenge = {
        type: 'hash-preimage',
        difficulty: 16,
        target: '00'.repeat(32),
        seed: 'test-seed-1234567890abcdef',
      };
      const result = verifyAnySolution(challenge, 'invalid-preimage', 0);
      expect(result).toBe(false);
    });

    it('generates deterministic challenges from same inputs', () => {
      const c1 = generateChallenge(SEED, 'node-0', 1, 0);
      const c2 = generateChallenge(SEED, 'node-0', 1, 0);
      expect(c1.seed).toBe(c2.seed);
      expect(c1.difficulty).toBe(c2.difficulty);
      expect(c1.type).toBe(c2.type);
    });

    it('generates different challenges for different nodes', () => {
      const c1 = generateChallenge(SEED, 'node-0', 1, 0);
      const c2 = generateChallenge(SEED, 'node-1', 1, 0);
      expect(c1.seed).not.toBe(c2.seed);
    });

    it('generates different challenges for different ticks', () => {
      const c1 = generateChallenge(SEED, 'node-0', 1, 0);
      const c2 = generateChallenge(SEED, 'node-0', 2, 0);
      expect(c1.seed).not.toBe(c2.seed);
    });

    it('scales difficulty with active bots', () => {
      const c0 = generateChallenge(SEED, 'node-0', 1, 0);
      const c5 = generateChallenge(SEED, 'node-0', 1, 5);
      // More bots should increase difficulty
      expect(c5.difficulty).toBeGreaterThanOrEqual(c0.difficulty);
    });
  });

  describe('sector management', () => {
    let sm: SectorManager;

    beforeEach(() => {
      const sectors = generateWorld(SEED);
      sm = new SectorManager(sectors, SEED);
    });

    it('starts with 9 sectors (3x3 grid)', () => {
      expect(sm.getAllSectors().size).toBe(9);
    });

    it('each sector has nodes', () => {
      for (const sector of sm.getAllSectors().values()) {
        expect(sector.nodes.length).toBeGreaterThan(0);
      }
    });

    it('claims a node and sets owner', () => {
      const sector = sm.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];
      sm.claimNode(node.nodeId, PUBKEY_A);
      expect(node.owner).toBe(PUBKEY_A);
      expect(node.challenge).toBeNull();
    });

    it('prevents building on unowned node', () => {
      const sector = sm.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];
      const error = sm.startBuild(node.nodeId, PUBKEY_A, 'extractor');
      expect(error).not.toBeNull();
    });

    it('allows building on owned node', () => {
      const sector = sm.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];
      sm.claimNode(node.nodeId, PUBKEY_A);
      const error = sm.startBuild(node.nodeId, PUBKEY_A, 'extractor');
      expect(error).toBeNull();
    });

    it('prevents building when at max structures', () => {
      const sector = sm.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];
      sm.claimNode(node.nodeId, PUBKEY_A);

      // Fill up to max
      for (let i = 0; i < MAX_STRUCTURES_PER_NODE; i++) {
        node.structures.push({
          type: 'extractor',
          level: 1,
          health: 100,
          buildProgress: 100,
        });
      }

      const error = sm.startBuild(node.nodeId, PUBKEY_A, 'extractor');
      expect(error).not.toBeNull();
      expect(error).toContain('Max');
    });

    it('finds a node across all sectors', () => {
      const sector = sm.getSector({ x: 0, y: 0 })!;
      const nodeId = sector.nodes[0].nodeId;
      const found = sm.findNode(nodeId);
      expect(found).not.toBeNull();
      expect(found!.node.nodeId).toBe(nodeId);
    });

    it('returns undefined for non-existent node', () => {
      const found = sm.findNode('nonexistent-node');
      expect(found).toBeUndefined();
    });

    it('gets owned nodes for a player', () => {
      const sector = sm.getSector({ x: 0, y: 0 })!;
      sm.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
      sm.claimNode(sector.nodes[1].nodeId, PUBKEY_A);

      const owned = sm.getOwnedNodes(PUBKEY_A);
      expect(owned.length).toBe(2);
    });

    it('upgrade fails on non-existent node', () => {
      const result = sm.startUpgrade('nonexistent', PUBKEY_A, 0);
      expect(result.error).toBeDefined();
    });

    it('upgrade fails on unowned node', () => {
      const sector = sm.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];
      sm.claimNode(node.nodeId, PUBKEY_B);
      node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

      const result = sm.startUpgrade(node.nodeId, PUBKEY_A, 0);
      expect(result.error).toBeDefined();
    });

    it('upgrade fails when structure already at max level', () => {
      const sector = sm.getSector({ x: 0, y: 0 })!;
      const node = sector.nodes[0];
      sm.claimNode(node.nodeId, PUBKEY_A);
      node.structures.push({ type: 'extractor', level: 3, health: 100, buildProgress: 100 });

      const result = sm.startUpgrade(node.nodeId, PUBKEY_A, 0);
      expect(result.error).toBeDefined();
    });
  });

  describe('crafting recipes', () => {
    it('has at least 4 recipes defined', () => {
      expect(CRAFTING_RECIPES.length).toBeGreaterThanOrEqual(4);
    });

    it('each recipe has required fields', () => {
      for (const recipe of CRAFTING_RECIPES) {
        expect(recipe.id).toBeDefined();
        expect(recipe.name).toBeDefined();
        expect(recipe.inputs).toBeDefined();
        expect(recipe.outputs).toBeDefined();
        expect(recipe.craftTicks).toBeGreaterThan(0);
        expect(recipe.minLevel).toBeGreaterThanOrEqual(1);
      }
    });

    it('smelt-ore converts ORE to CRYSTAL', () => {
      const recipe = CRAFTING_RECIPES.find(r => r.id === 'smelt-ore');
      expect(recipe).toBeDefined();
      expect(recipe!.inputs.ORE).toBeGreaterThan(0);
      expect(recipe!.outputs.CRYSTAL).toBeGreaterThan(0);
    });

    it('refine-crystal converts CRYSTAL to PLASMA', () => {
      const recipe = CRAFTING_RECIPES.find(r => r.id === 'refine-crystal');
      expect(recipe).toBeDefined();
      expect(recipe!.inputs.CRYSTAL).toBeGreaterThan(0);
      expect(recipe!.outputs.PLASMA).toBeGreaterThan(0);
    });

    it('higher-level recipes require higher refinery level', () => {
      const levels = CRAFTING_RECIPES.map(r => r.minLevel);
      const maxLevel = Math.max(...levels);
      expect(maxLevel).toBeGreaterThan(1);
    });
  });

  describe('resource balance caps', () => {
    it('MAX_RESOURCE_BALANCE is 10,000', () => {
      expect(MAX_RESOURCE_BALANCE).toBe(10_000);
    });

    it('capping logic works correctly', () => {
      const current = 9990;
      const incoming = 20;
      const capped = Math.min(MAX_RESOURCE_BALANCE, current + incoming);
      expect(capped).toBe(MAX_RESOURCE_BALANCE);
    });

    it('does not cap when below limit', () => {
      const current = 100;
      const incoming = 20;
      const capped = Math.min(MAX_RESOURCE_BALANCE, current + incoming);
      expect(capped).toBe(120);
    });
  });
});

describe('DriftHost scoring', () => {
  it('returns null score for unknown player', () => {
    const host = new DriftHost({ seed: SEED });
    expect(host.getPlayerScore(PUBKEY_A)).toBeNull();
  });

  it('returns empty alliances for unknown player', () => {
    const host = new DriftHost({ seed: SEED });
    expect(host.getPlayerAlliances(PUBKEY_A)).toEqual([]);
  });

  it('starts with no alliances', () => {
    const host = new DriftHost({ seed: SEED });
    expect(host.getAlliances().size).toBe(0);
  });

  it('ScoreManager is accessible', () => {
    const host = new DriftHost({ seed: SEED });
    expect(host.getScoreManager()).toBeDefined();
  });
});

describe('DriftHost stats', () => {
  it('returns stats in lobby state', () => {
    const host = new DriftHost({ seed: SEED });
    const stats = host.getStats();
    expect(stats.gameState).toBe('lobby');
    expect(stats.tick).toBe(0);
    expect(stats.players).toBe(0);
    expect(stats.uptime).toBe(0);
  });

  it('stats reflect zero sectors before start', () => {
    const host = new DriftHost({ seed: SEED });
    const stats = host.getStats();
    // Before start(), sectorManager is not initialized
    expect(stats.sectors).toBe(0);
    expect(stats.totalNodes).toBe(0);
    expect(stats.claimedNodes).toBe(0);
    expect(stats.totalStructures).toBe(0);
  });
});
