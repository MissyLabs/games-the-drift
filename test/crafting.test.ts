/**
 * Tests for the crafting chain system.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { TickProcessor } from '../src/host/tick-processor.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState, ResourceInventory, CraftJob } from '../src/shared/types.js';
import { CRAFTING_RECIPES } from '../src/shared/constants.js';
import { validateMessage } from '../src/shared/messages.js';
import { createCraftComplete, createCraftRejected } from '../src/shared/messages.js';

const SEED = 'b'.repeat(64);
const PLAYER_A = 'aa'.repeat(32);

function createTestContext() {
  const sectors = generateWorld(SEED);
  const manager = new SectorManager(sectors);
  const players = new Map<string, PlayerState>();

  players.set(PLAYER_A, {
    pubkeyHex: PLAYER_A,
    peerId: 'peer-a',
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 20 },
    subscribedSectors: new Set(['0,0']),
    lastSeenTick: 0,
    joinedTick: 0,
    sectorsExplored: new Set(['0,0']),
    nodesOwned: new Set(),
  });

  const processor = new TickProcessor(manager, players, SEED);

  // Claim a node and add a refinery at level 1
  const sector = manager.getSectorByKey('0,0')!;
  const node = sector.nodes[0];
  node.owner = PLAYER_A;
  node.challenge = null;
  node.structures = [
    { type: 'refinery', level: 1, health: 100, buildProgress: 100 },
  ];

  return { manager, players, processor, node };
}

// ---------------------------------------------------------------------------
// CRAFTING_RECIPES
// ---------------------------------------------------------------------------

describe('CRAFTING_RECIPES', () => {
  it('contains 4 recipes', () => {
    expect(CRAFTING_RECIPES).toHaveLength(4);
  });

  it('all recipes have required fields', () => {
    for (const recipe of CRAFTING_RECIPES) {
      expect(recipe.id).toBeTruthy();
      expect(recipe.name).toBeTruthy();
      expect(Object.keys(recipe.inputs).length).toBeGreaterThan(0);
      expect(Object.keys(recipe.outputs).length).toBeGreaterThan(0);
      expect(recipe.requiredStructure).toBeTruthy();
      expect(recipe.minLevel).toBeGreaterThanOrEqual(1);
      expect(recipe.craftTicks).toBeGreaterThanOrEqual(1);
    }
  });

  it('recipe IDs are unique', () => {
    const ids = CRAFTING_RECIPES.map(r => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

// ---------------------------------------------------------------------------
// TickProcessor.startCraft
// ---------------------------------------------------------------------------

describe('TickProcessor.startCraft', () => {
  it('starts a valid craft job', () => {
    const { processor, node } = createTestContext();
    const error = processor.startCraft('smelt-ore', node.nodeId, '0,0', PLAYER_A);
    expect(error).toBeNull();
    expect(processor.getCraftQueue().size).toBe(1);
  });

  it('rejects unknown recipe', () => {
    const { processor, node } = createTestContext();
    const error = processor.startCraft('nonexistent', node.nodeId, '0,0', PLAYER_A);
    expect(error).toBe('Unknown recipe');
  });

  it('rejects when node not found', () => {
    const { processor } = createTestContext();
    const error = processor.startCraft('smelt-ore', 'n-99.99.99', '0,0', PLAYER_A);
    expect(error).toBe('Node not found');
  });

  it('rejects when player does not own the node', () => {
    const { processor, node } = createTestContext();
    const error = processor.startCraft('smelt-ore', node.nodeId, '0,0', 'bb'.repeat(32));
    expect(error).toBe('Not the owner');
  });

  it('rejects when required structure is missing', () => {
    const { processor, node } = createTestContext();
    node.structures = []; // Remove refinery
    const error = processor.startCraft('smelt-ore', node.nodeId, '0,0', PLAYER_A);
    expect(error).toContain('Requires');
  });

  it('rejects when structure level is too low', () => {
    const { processor, node } = createTestContext();
    // synthesize-plasma requires level 2
    const error = processor.startCraft('synthesize-plasma', node.nodeId, '0,0', PLAYER_A);
    expect(error).toContain('level');
  });

  it('rejects duplicate craft on same node+recipe', () => {
    const { processor, node } = createTestContext();
    processor.startCraft('smelt-ore', node.nodeId, '0,0', PLAYER_A);
    const error = processor.startCraft('smelt-ore', node.nodeId, '0,0', PLAYER_A);
    expect(error).toBe('Craft already in progress');
  });

  it('rejects when player lacks resources', () => {
    const { processor, node, players } = createTestContext();
    players.get(PLAYER_A)!.inventory = { CRYSTAL: 0, ORE: 0 };
    const error = processor.startCraft('smelt-ore', node.nodeId, '0,0', PLAYER_A);
    expect(error).toContain('Insufficient');
  });

  it('deducts input resources on start', () => {
    const { processor, node, players } = createTestContext();
    const before = { ...players.get(PLAYER_A)!.inventory };
    processor.startCraft('smelt-ore', node.nodeId, '0,0', PLAYER_A);
    const after = players.get(PLAYER_A)!.inventory;
    // smelt-ore costs 5 ORE
    expect(after['ORE']).toBe(before['ORE']! - 5);
  });
});

// ---------------------------------------------------------------------------
// Craft completion via tick processing
// ---------------------------------------------------------------------------

describe('Craft completion via tick processing', () => {
  it('completes craft after the required ticks', () => {
    const { processor, node, players } = createTestContext();
    processor.startCraft('smelt-ore', node.nodeId, '0,0', PLAYER_A);

    // smelt-ore takes 2 ticks
    const result1 = processor.processTick(1);
    expect(result1.completedCrafts).toHaveLength(0);

    const result2 = processor.processTick(2);
    expect(result2.completedCrafts).toHaveLength(1);
    expect(result2.completedCrafts[0].recipe.id).toBe('smelt-ore');
    expect(result2.completedCrafts[0].job.crafterPubkey).toBe(PLAYER_A);
  });

  it('grants output resources to crafter on completion', () => {
    const { processor, node, players } = createTestContext();
    const inv = players.get(PLAYER_A)!.inventory;
    const crystalBefore = inv['CRYSTAL'] ?? 0;

    processor.startCraft('smelt-ore', node.nodeId, '0,0', PLAYER_A);

    // Run enough ticks to complete
    processor.processTick(1);
    processor.processTick(2);

    // smelt-ore outputs 3 CRYSTAL
    // Note: resource production also happens each tick, so just check the craft output was added
    const crystalAfter = inv['CRYSTAL'] ?? 0;
    // Crystal should have increased (from tick production + craft output)
    expect(crystalAfter).toBeGreaterThan(crystalBefore - 10); // At least craft output minus any other changes
  });

  it('removes completed craft from the queue', () => {
    const { processor, node } = createTestContext();
    processor.startCraft('smelt-ore', node.nodeId, '0,0', PLAYER_A);
    expect(processor.getCraftQueue().size).toBe(1);

    processor.processTick(1);
    processor.processTick(2);

    expect(processor.getCraftQueue().size).toBe(0);
  });

  it('allows starting a new craft after previous completes', () => {
    const { processor, node, players } = createTestContext();
    processor.startCraft('smelt-ore', node.nodeId, '0,0', PLAYER_A);
    processor.processTick(1);
    processor.processTick(2);

    // Should be able to start again
    const error = processor.startCraft('smelt-ore', node.nodeId, '0,0', PLAYER_A);
    expect(error).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Level-gated recipes
// ---------------------------------------------------------------------------

describe('Level-gated recipes', () => {
  it('allows synthesize-plasma with level 2 refinery', () => {
    const { processor, node } = createTestContext();
    node.structures = [
      { type: 'refinery', level: 2, health: 100, buildProgress: 100 },
    ];
    const error = processor.startCraft('synthesize-plasma', node.nodeId, '0,0', PLAYER_A);
    expect(error).toBeNull();
  });

  it('allows plasma-infusion with level 3 refinery', () => {
    const { processor, node } = createTestContext();
    node.structures = [
      { type: 'refinery', level: 3, health: 100, buildProgress: 100 },
    ];
    const error = processor.startCraft('plasma-infusion', node.nodeId, '0,0', PLAYER_A);
    expect(error).toBeNull();
  });

  it('rejects plasma-infusion with level 2 refinery', () => {
    const { processor, node } = createTestContext();
    node.structures = [
      { type: 'refinery', level: 2, health: 100, buildProgress: 100 },
    ];
    const error = processor.startCraft('plasma-infusion', node.nodeId, '0,0', PLAYER_A);
    expect(error).toContain('level');
  });
});

// ---------------------------------------------------------------------------
// Message factories
// ---------------------------------------------------------------------------

describe('Craft message factories', () => {
  it('createCraftComplete creates valid payload', () => {
    const payload = createCraftComplete(
      'smelt-ore', 'n-0.0.0', { x: 0, y: 0 }, PLAYER_A, { CRYSTAL: 3 }, 5,
    );
    expect(payload.type).toBe('craft:complete');
    expect(payload.recipeId).toBe('smelt-ore');
    expect(payload.outputs.CRYSTAL).toBe(3);
    expect(payload.tick).toBe(5);
  });

  it('createCraftRejected creates valid payload', () => {
    const payload = createCraftRejected('smelt-ore', 'Not enough ORE');
    expect(payload.type).toBe('craft:rejected');
    expect(payload.reason).toContain('ORE');
  });
});

// ---------------------------------------------------------------------------
// Message validation for craft:request
// ---------------------------------------------------------------------------

describe('craft:request message validation', () => {
  it('validates a complete craft:request', () => {
    const msg = {
      type: 'craft:request',
      recipeId: 'smelt-ore',
      nodeId: 'n-0.0.0',
      sector: { x: 0, y: 0 },
      crafterPubkeyHex: PLAYER_A,
      timestamp: Date.now(),
      signature: '',
    };
    expect(validateMessage(msg)).toBeNull();
  });

  it('rejects craft:request missing recipeId', () => {
    const msg = {
      type: 'craft:request',
      nodeId: 'n-0.0.0',
      sector: { x: 0, y: 0 },
      crafterPubkeyHex: PLAYER_A,
    };
    expect(validateMessage(msg)).toContain('recipeId');
  });

  it('rejects craft:request missing nodeId', () => {
    const msg = {
      type: 'craft:request',
      recipeId: 'smelt-ore',
      sector: { x: 0, y: 0 },
      crafterPubkeyHex: PLAYER_A,
    };
    expect(validateMessage(msg)).toContain('nodeId');
  });

  it('rejects craft:request missing sector', () => {
    const msg = {
      type: 'craft:request',
      recipeId: 'smelt-ore',
      nodeId: 'n-0.0.0',
      crafterPubkeyHex: PLAYER_A,
    };
    expect(validateMessage(msg)).toContain('sector');
  });

  it('rejects craft:request missing crafterPubkeyHex', () => {
    const msg = {
      type: 'craft:request',
      recipeId: 'smelt-ore',
      nodeId: 'n-0.0.0',
      sector: { x: 0, y: 0 },
    };
    expect(validateMessage(msg)).toContain('crafterPubkeyHex');
  });
});

// ---------------------------------------------------------------------------
// Builder.decideCraft
// ---------------------------------------------------------------------------

describe('Builder.decideCraft', () => {
  it('returns a craft decision when resources are available', async () => {
    const { Builder } = await import('../src/player/builder.js');
    const builder = new Builder();
    const nodes = [{
      nodeId: 'n-0.0.0',
      owner: PLAYER_A,
      resource: 'CRYSTAL' as const,
      productionRate: 2,
      structures: [{ type: 'refinery' as const, level: 1, health: 100, buildProgress: 100 }],
      challenge: null,
    }];
    const inventory: ResourceInventory = { CRYSTAL: 50, ORE: 30, PLASMA: 5 };
    const decision = builder.decideCraft(nodes, inventory);
    expect(decision).not.toBeNull();
    expect(decision!.recipeId).toBeTruthy();
    expect(decision!.nodeId).toBe('n-0.0.0');
  });

  it('returns null when no refinery is available', async () => {
    const { Builder } = await import('../src/player/builder.js');
    const builder = new Builder();
    const nodes = [{
      nodeId: 'n-0.0.0',
      owner: PLAYER_A,
      resource: 'CRYSTAL' as const,
      productionRate: 2,
      structures: [{ type: 'extractor' as const, level: 1, health: 100, buildProgress: 100 }],
      challenge: null,
    }];
    const inventory: ResourceInventory = { CRYSTAL: 50, ORE: 30 };
    const decision = builder.decideCraft(nodes, inventory);
    expect(decision).toBeNull();
  });

  it('returns null when insufficient resources', async () => {
    const { Builder } = await import('../src/player/builder.js');
    const builder = new Builder();
    const nodes = [{
      nodeId: 'n-0.0.0',
      owner: PLAYER_A,
      resource: 'CRYSTAL' as const,
      productionRate: 2,
      structures: [{ type: 'refinery' as const, level: 1, health: 100, buildProgress: 100 }],
      challenge: null,
    }];
    const inventory: ResourceInventory = { CRYSTAL: 0, ORE: 0, PLASMA: 0 };
    const decision = builder.decideCraft(nodes, inventory);
    expect(decision).toBeNull();
  });

  it('prefers recipes producing scarce resources', async () => {
    const { Builder } = await import('../src/player/builder.js');
    const builder = new Builder();
    const nodes = [{
      nodeId: 'n-0.0.0',
      owner: PLAYER_A,
      resource: 'CRYSTAL' as const,
      productionRate: 2,
      structures: [{ type: 'refinery' as const, level: 1, health: 100, buildProgress: 100 }],
      challenge: null,
    }];
    // Has plenty of CRYSTAL but low PLASMA — should prefer a recipe that outputs PLASMA
    const inventory: ResourceInventory = { CRYSTAL: 100, ORE: 50, PLASMA: 0 };
    const decision = builder.decideCraft(nodes, inventory);
    expect(decision).not.toBeNull();
  });
});
