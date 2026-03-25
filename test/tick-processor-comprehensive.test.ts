/**
 * Comprehensive TickProcessor tests.
 *
 * Covers resource production (extractor/refinery/beacon at multiple levels),
 * resource cap enforcement, decay mechanics (wall resistance, ally tending),
 * build progression and upgrade completion, craft queue lifecycle, sector events,
 * challenge rotation, and edge cases (empty sectors, no players, multi-structure nodes).
 *
 * Uses real SectorManager and TickProcessor instances with generated worlds.
 * Only the alliances map is supplied as a plain Map when testing ally tending.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TickProcessor } from '../src/host/tick-processor.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld, generateSeed } from '../src/host/world-generator.js';
import type { PlayerState, SectorState, StructureType, Alliance } from '../src/shared/types.js';
import {
  MAX_RESOURCE_BALANCE,
  DECAY_HEALTH_PER_TICK,
  DECAY_THRESHOLD,
  WALL_DECAY_RESISTANCE,
  EXTRACTOR_PRODUCTION_RATE,
  REFINERY_PRODUCTION_RATE,
  BEACON_BONUS_RATE,
  REPAIR_HEALTH_PER_TICK,
  CRAFTING_RECIPES,
} from '../src/shared/constants.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const FIXED_SEED = 'b'.repeat(64);
const PUBKEY_A = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);
const PUBKEY_C = 'c'.repeat(64);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePlayer(pubkey: string, overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: `peer-${pubkey.slice(0, 8)}`,
    inventory: { CRYSTAL: 0, ORE: 0, PLASMA: 0 },
    nodesOwned: new Set<string>(),
    subscribedSectors: new Set<string>(),
    sectorsExplored: new Set<string>(),
    joinedTick: 0,
    lastSeenTick: 0,
    ...overrides,
  };
}

/** Set up a standard game with a fixed seed. */
function setupGame(seed = FIXED_SEED) {
  const sectors = generateWorld(seed);
  const sm = new SectorManager(sectors, seed);
  const players = new Map<string, PlayerState>();
  const tp = new TickProcessor(sm, players, seed);
  return { sm, players, tp, seed };
}

/** Claim a node and register it with the player. */
function claimAndRegister(sm: SectorManager, nodeId: string, pubkey: string, player: PlayerState) {
  sm.claimNode(nodeId, pubkey);
  player.nodesOwned.add(nodeId);
}

/** Add a completed structure to a node directly. */
function addCompletedStructure(
  node: { structures: Array<{ type: StructureType; buildProgress: number; level: number; health: number }> },
  type: StructureType,
  level = 1,
  health = 100,
) {
  node.structures.push({ type, buildProgress: 100, level, health });
}

// ---------------------------------------------------------------------------
// Resource production
// ---------------------------------------------------------------------------

describe('Resource production', () => {
  it('base node production rate is included in output even without structures', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(['0,0']) });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    players.set(PUBKEY_A, player);

    const before = player.inventory[node.resource] ?? 0;
    const result = tp.processTick(1);

    // The node's own productionRate contributes even without structures
    expect(result.resourcesProduced.has(PUBKEY_A)).toBe(true);
    expect(player.inventory[node.resource]!).toBeGreaterThan(before);
  });

  it('a level-1 extractor adds EXTRACTOR_PRODUCTION_RATE to output', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(['0,0']) });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'extractor', 1);
    players.set(PUBKEY_A, player);

    const result = tp.processTick(1);
    const detail = result.resourcesProduced.get(PUBKEY_A)!.details.find(
      d => d.nodeId === node.nodeId && d.resource === node.resource,
    );
    // Amount must include at least the extractor contribution
    expect(detail!.amount).toBeGreaterThanOrEqual(EXTRACTOR_PRODUCTION_RATE * 1);
  });

  it('a level-2 extractor produces twice the per-level rate of a level-1 extractor', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const [nodeA, nodeB] = sector.nodes;

    const playerA = makePlayer(PUBKEY_A, { subscribedSectors: new Set(['0,0']) });
    const playerB = makePlayer(PUBKEY_B, { subscribedSectors: new Set(['0,0']) });
    claimAndRegister(sm, nodeA.nodeId, PUBKEY_A, playerA);
    claimAndRegister(sm, nodeB.nodeId, PUBKEY_B, playerB);
    players.set(PUBKEY_A, playerA);
    players.set(PUBKEY_B, playerB);

    // Force identical base production rates for a clean comparison
    nodeA.productionRate = 0;
    nodeB.productionRate = 0;
    addCompletedStructure(nodeA, 'extractor', 1);
    addCompletedStructure(nodeB, 'extractor', 2);

    tp.processTick(1);

    const amtA = playerA.inventory[nodeA.resource] ?? 0;
    const amtB = playerB.inventory[nodeB.resource] ?? 0;
    // Level-2 should produce exactly twice level-1 when resources match
    if (nodeA.resource === nodeB.resource) {
      expect(amtB).toBe(amtA * 2);
    } else {
      expect(amtB).toBe(EXTRACTOR_PRODUCTION_RATE * 2);
    }
  });

  it('a completed refinery produces PLASMA each tick regardless of node resource', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    // Zero out base rate so only the refinery contributes PLASMA
    node.productionRate = 0;
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(['0,0']) });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'refinery', 1);
    players.set(PUBKEY_A, player);

    tp.processTick(1);

    expect(player.inventory['PLASMA']!).toBe(REFINERY_PRODUCTION_RATE * 1);
  });

  it('a level-3 refinery produces 3x the PLASMA of a level-1 refinery', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    // Zero out base rate so only the refinery contributes PLASMA
    node.productionRate = 0;
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(['0,0']) });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'refinery', 3);
    players.set(PUBKEY_A, player);

    tp.processTick(1);

    expect(player.inventory['PLASMA']!).toBe(REFINERY_PRODUCTION_RATE * 3);
  });

  it('a beacon in the same sector adds BEACON_BONUS_RATE per beacon level to every node', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const [ownerNode, beaconNode] = sector.nodes;

    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(['0,0']) });
    claimAndRegister(sm, ownerNode.nodeId, PUBKEY_A, player);
    // Place a beacon on the second node (does not need to be owned for production bonus)
    addCompletedStructure(beaconNode, 'beacon', 2);
    // Zero out base rate for clean arithmetic
    ownerNode.productionRate = 0;
    players.set(PUBKEY_A, player);

    tp.processTick(1);

    const detail = tp['sectorManager'] // access via cast — we verify the final inventory
    const produced = player.inventory[ownerNode.resource] ?? 0;
    // Should include 2 levels of beacon bonus
    expect(produced).toBeGreaterThanOrEqual(BEACON_BONUS_RATE * 2);
  });

  it('an incomplete extractor (buildProgress < 100) contributes nothing', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    node.productionRate = 0; // eliminate base production
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(['0,0']) });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    node.structures.push({ type: 'extractor', buildProgress: 50, level: 1, health: 100 });
    players.set(PUBKEY_A, player);

    tp.processTick(1);

    // With base rate = 0 and no complete structures, no resource gain
    expect(player.inventory[node.resource] ?? 0).toBe(0);
  });

  it('resource cap: inventory cannot exceed MAX_RESOURCE_BALANCE from production', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, {
      subscribedSectors: new Set(['0,0']),
      inventory: { [node.resource]: MAX_RESOURCE_BALANCE },
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'extractor', 3);
    players.set(PUBKEY_A, player);

    tp.processTick(1);

    expect(player.inventory[node.resource]!).toBeLessThanOrEqual(MAX_RESOURCE_BALANCE);
  });

  it('resource cap enforced when already at MAX_RESOURCE_BALANCE - 1', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const resource = node.resource;
    const player = makePlayer(PUBKEY_A, {
      subscribedSectors: new Set(['0,0']),
      inventory: { [resource]: MAX_RESOURCE_BALANCE - 1 },
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'extractor', 1);
    players.set(PUBKEY_A, player);

    tp.processTick(1);

    expect(player.inventory[resource]!).toBe(MAX_RESOURCE_BALANCE);
  });
});

// ---------------------------------------------------------------------------
// Decay mechanics
// ---------------------------------------------------------------------------

describe('Decay mechanics', () => {
  it('reduces structure health by DECAY_HEALTH_PER_TICK when owner absent past threshold', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, {
      subscribedSectors: new Set(), // absent
      lastSeenTick: 0,
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'extractor', 1, 100);
    players.set(PUBKEY_A, player);

    // Tick beyond threshold
    tp.processTick(DECAY_THRESHOLD + 1);

    expect(node.structures[0].health).toBe(100 - DECAY_HEALTH_PER_TICK);
  });

  it('does not decay when owner is present in sector', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, {
      subscribedSectors: new Set(['0,0']), // present
      lastSeenTick: 0,
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'extractor', 1, 100);
    players.set(PUBKEY_A, player);

    tp.processTick(DECAY_THRESHOLD + 5);

    expect(node.structures[0].health).toBe(100);
  });

  it('wall reduces decay rate by WALL_DECAY_RESISTANCE multiplier', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const [wallNode, plainNode] = sector.nodes;

    const playerA = makePlayer(PUBKEY_A, { subscribedSectors: new Set(), lastSeenTick: 0 });
    const playerB = makePlayer(PUBKEY_B, { subscribedSectors: new Set(), lastSeenTick: 0 });
    claimAndRegister(sm, wallNode.nodeId, PUBKEY_A, playerA);
    claimAndRegister(sm, plainNode.nodeId, PUBKEY_B, playerB);
    players.set(PUBKEY_A, playerA);
    players.set(PUBKEY_B, playerB);

    // Node A: extractor + completed wall
    addCompletedStructure(wallNode, 'extractor', 1, 100);
    addCompletedStructure(wallNode, 'wall', 1, 100);

    // Node B: extractor only
    addCompletedStructure(plainNode, 'extractor', 1, 100);

    tp.processTick(DECAY_THRESHOLD + 1);

    const wallNodeExtractor = wallNode.structures.find(s => s.type === 'extractor')!;
    const plainExtractor = plainNode.structures[0];

    const expectedWallDecay = Math.round(DECAY_HEALTH_PER_TICK * WALL_DECAY_RESISTANCE);
    const expectedPlainDecay = DECAY_HEALTH_PER_TICK;

    expect(wallNodeExtractor.health).toBe(100 - expectedWallDecay);
    expect(plainExtractor.health).toBe(100 - expectedPlainDecay);
  });

  it('removes structure and unclaims node when all structures reach 0 HP', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(), lastSeenTick: 0 });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    // Start at 1 HP so one decay tick destroys it
    addCompletedStructure(node, 'extractor', 1, 1);
    players.set(PUBKEY_A, player);

    const result = tp.processTick(DECAY_THRESHOLD + 1);

    expect(node.owner).toBeNull();
    expect(node.structures).toHaveLength(0);
    expect(result.decayedNodes.some(d => d.nodeId === node.nodeId)).toBe(true);
  });

  it('ally tending pauses decay when an alliance member is present in the sector', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];

    // Owner is absent
    const owner = makePlayer(PUBKEY_A, { subscribedSectors: new Set(), lastSeenTick: 0 });
    // Ally is present in owner's sector
    const ally = makePlayer(PUBKEY_B, { subscribedSectors: new Set(['0,0']) });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, owner);
    addCompletedStructure(node, 'extractor', 1, 100);
    players.set(PUBKEY_A, owner);
    players.set(PUBKEY_B, ally);

    const alliances = new Map<string, Alliance>();
    alliances.set('alliance-1', {
      id: 'alliance-1',
      members: [PUBKEY_A, PUBKEY_B],
      formedTick: 0,
    });
    tp.setAlliances(alliances);

    tp.processTick(DECAY_THRESHOLD + 1);

    // Ally tending should prevent decay
    expect(node.structures[0].health).toBe(100);
  });

  it('repairs structures slowly when owner is present (health < 100)', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, {
      subscribedSectors: new Set(['0,0']), // present
      lastSeenTick: 0,
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'extractor', 1, 60);
    players.set(PUBKEY_A, player);

    tp.processTick(1);

    expect(node.structures[0].health).toBe(60 + REPAIR_HEALTH_PER_TICK);
  });

  it('does not decay incomplete structures even when owner is absent past threshold', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(), lastSeenTick: 0 });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    node.structures.push({ type: 'extractor', buildProgress: 50, level: 1, health: 100 });
    players.set(PUBKEY_A, player);

    tp.processTick(DECAY_THRESHOLD + 10);

    // Incomplete structure should not be touched by decay
    expect(node.structures[0].health).toBe(100);
  });
});

// ---------------------------------------------------------------------------
// Build progression
// ---------------------------------------------------------------------------

describe('Build progression', () => {
  it('extractor build completes within EXTRACTOR_BUILD_TICKS ticks', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(['0,0']) });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    players.set(PUBKEY_A, player);

    sm.startBuild(node.nodeId, PUBKEY_A, 'extractor');

    const completed: string[] = [];
    for (let tick = 1; tick <= 10; tick++) {
      const result = tp.processTick(tick);
      for (const build of result.completedBuilds) {
        completed.push(build.structureType);
      }
    }

    expect(completed).toContain('extractor');
  });

  it('completed build sets structure buildProgress to 100', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(['0,0']) });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    players.set(PUBKEY_A, player);

    sm.startBuild(node.nodeId, PUBKEY_A, 'extractor');

    for (let tick = 1; tick <= 10; tick++) {
      const result = tp.processTick(tick);
      if (result.completedBuilds.length > 0) break;
    }

    const structure = node.structures.find(s => s.type === 'extractor');
    expect(structure).toBeDefined();
    expect(structure!.buildProgress).toBe(100);
  });

  it('completed build result includes correct builder pubkey and structure type', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(['0,0']) });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    players.set(PUBKEY_A, player);

    sm.startBuild(node.nodeId, PUBKEY_A, 'beacon');

    let buildResult: { builder: string; structureType: StructureType } | undefined;
    for (let tick = 1; tick <= 10; tick++) {
      const result = tp.processTick(tick);
      if (result.completedBuilds.length > 0) {
        buildResult = result.completedBuilds[0];
        break;
      }
    }

    expect(buildResult).toBeDefined();
    expect(buildResult!.builder).toBe(PUBKEY_A);
    expect(buildResult!.structureType).toBe('beacon');
  });

  it('upgrade completion increments structure level and reports newLevel', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, {
      subscribedSectors: new Set(['0,0']),
      inventory: { CRYSTAL: 1000, ORE: 1000, PLASMA: 0 },
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'extractor', 1, 100);
    players.set(PUBKEY_A, player);

    const { error } = sm.startUpgrade(node.nodeId, PUBKEY_A, 0);
    expect(error).toBeNull();

    let upgradeResult: { newLevel?: number; isUpgrade?: boolean } | undefined;
    for (let tick = 1; tick <= 10; tick++) {
      const result = tp.processTick(tick);
      if (result.completedBuilds.length > 0) {
        upgradeResult = result.completedBuilds[0];
        break;
      }
    }

    expect(upgradeResult).toBeDefined();
    expect(upgradeResult!.isUpgrade).toBe(true);
    expect(upgradeResult!.newLevel).toBe(2);

    const structure = node.structures.find(s => s.type === 'extractor');
    expect(structure!.level).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Craft queue
// ---------------------------------------------------------------------------

describe('Craft queue', () => {
  it('startCraft deducts input resources from player inventory immediately', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, {
      inventory: { CRYSTAL: 0, ORE: 20, PLASMA: 0 },
      subscribedSectors: new Set(['0,0']),
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'refinery', 1, 100);
    players.set(PUBKEY_A, player);

    const recipe = CRAFTING_RECIPES.find(r => r.id === 'smelt-ore')!;
    tp.startCraft('smelt-ore', node.nodeId, '0,0', PUBKEY_A);

    expect(player.inventory['ORE']!).toBe(20 - recipe.inputs['ORE']!);
  });

  it('smelt-ore craft completes after craftTicks ticks and grants CRYSTAL output', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, {
      inventory: { CRYSTAL: 0, ORE: 100, PLASMA: 0 },
      subscribedSectors: new Set(['0,0']),
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'refinery', 1, 100);
    players.set(PUBKEY_A, player);

    const recipe = CRAFTING_RECIPES.find(r => r.id === 'smelt-ore')!;
    tp.startCraft('smelt-ore', node.nodeId, '0,0', PUBKEY_A);

    let craftEvent: { job: unknown; recipe: unknown } | undefined;
    for (let tick = 1; tick <= recipe.craftTicks + 1; tick++) {
      const result = tp.processTick(tick);
      if (result.completedCrafts.length > 0) {
        craftEvent = result.completedCrafts[0];
        break;
      }
    }

    expect(craftEvent).toBeDefined();
    expect(player.inventory['CRYSTAL']!).toBeGreaterThanOrEqual(recipe.outputs['CRYSTAL']!);
  });

  it('craft output is capped at MAX_RESOURCE_BALANCE', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const recipe = CRAFTING_RECIPES.find(r => r.id === 'smelt-ore')!;
    const player = makePlayer(PUBKEY_A, {
      inventory: {
        CRYSTAL: MAX_RESOURCE_BALANCE - 1, // nearly full
        ORE: 100,
        PLASMA: 0,
      },
      subscribedSectors: new Set(['0,0']),
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'refinery', 1, 100);
    players.set(PUBKEY_A, player);

    tp.startCraft('smelt-ore', node.nodeId, '0,0', PUBKEY_A);

    for (let tick = 1; tick <= recipe.craftTicks + 1; tick++) {
      tp.processTick(tick);
    }

    expect(player.inventory['CRYSTAL']!).toBeLessThanOrEqual(MAX_RESOURCE_BALANCE);
  });

  it('duplicate craft on same node+recipe is rejected', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, {
      inventory: { CRYSTAL: 0, ORE: 100, PLASMA: 0 },
      subscribedSectors: new Set(['0,0']),
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'refinery', 1, 100);
    players.set(PUBKEY_A, player);

    const first = tp.startCraft('smelt-ore', node.nodeId, '0,0', PUBKEY_A);
    const second = tp.startCraft('smelt-ore', node.nodeId, '0,0', PUBKEY_A);

    expect(first).toBeNull();
    expect(second).toBe('Craft already in progress');
  });

  it('craft is rejected when player lacks required structure level', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, {
      inventory: { CRYSTAL: 100, ORE: 100, PLASMA: 0 },
      subscribedSectors: new Set(['0,0']),
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    // synthesize-plasma requires refinery level 2, add only level 1
    addCompletedStructure(node, 'refinery', 1, 100);
    players.set(PUBKEY_A, player);

    const error = tp.startCraft('synthesize-plasma', node.nodeId, '0,0', PUBKEY_A);
    expect(error).toContain('refinery level 2');
  });

  it('craft is rejected when player has insufficient input resources', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, {
      inventory: { CRYSTAL: 0, ORE: 0, PLASMA: 0 },
      subscribedSectors: new Set(['0,0']),
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'refinery', 1, 100);
    players.set(PUBKEY_A, player);

    const error = tp.startCraft('smelt-ore', node.nodeId, '0,0', PUBKEY_A);
    expect(error).toContain('Insufficient');
  });

  it('getCraftQueue is empty before any crafts are started', () => {
    const { tp } = setupGame();
    expect(tp.getCraftQueue().size).toBe(0);
  });

  it('craft entry is removed from queue after completion', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const recipe = CRAFTING_RECIPES.find(r => r.id === 'smelt-ore')!;
    const player = makePlayer(PUBKEY_A, {
      inventory: { CRYSTAL: 0, ORE: 100, PLASMA: 0 },
      subscribedSectors: new Set(['0,0']),
    });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'refinery', 1, 100);
    players.set(PUBKEY_A, player);

    tp.startCraft('smelt-ore', node.nodeId, '0,0', PUBKEY_A);
    expect(tp.getCraftQueue().size).toBe(1);

    for (let tick = 1; tick <= recipe.craftTicks + 1; tick++) {
      tp.processTick(tick);
    }

    expect(tp.getCraftQueue().size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Sector events
// ---------------------------------------------------------------------------

describe('Sector events', () => {
  it('sector events are deterministic: same seed + tick always produce same result', () => {
    const seed = generateSeed();
    const sectorsA = generateWorld(seed);
    const sectorsB = generateWorld(seed);
    const smA = new SectorManager(sectorsA, seed);
    const smB = new SectorManager(sectorsB, seed);
    const tpA = new TickProcessor(smA, new Map(), seed);
    const tpB = new TickProcessor(smB, new Map(), seed);

    const resultA = tpA.processTick(42);
    const resultB = tpB.processTick(42);

    const eventKeysA = resultA.sectorEvents.map(e => `${e.sectorKey}:${e.event.type}`).sort();
    const eventKeysB = resultB.sectorEvents.map(e => `${e.sectorKey}:${e.event.type}`).sort();
    expect(eventKeysA).toEqual(eventKeysB);
  });

  it('storm events damage completed structures in the sector', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    // Player is absent from the sector so the repair path does not run.
    // Tick 1 yields ticksAbsent = 1 - 0 = 1 which is below DECAY_THRESHOLD (5),
    // so no decay either — only storm damage applies.
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set() });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'extractor', 1, 100);
    players.set(PUBKEY_A, player);

    // Inject a storm with ticksRemaining: 2. processSectorEvents decrements it
    // to 1 then applies the ongoing effect, dealing damagePerTick to structures.
    sector.activeEvent = {
      type: 'storm',
      startTick: 1,
      ticksRemaining: 2,
      data: { damagePerTick: 10, description: 'test storm' },
    };

    const preHealth = node.structures[0].health;
    tp.processTick(1);

    // Storm reduces health by damagePerTick; no repair because player is absent
    expect(node.structures[0].health).toBe(preHealth - 10);
  });

  it('windfall events grant bonus resources to players present in the sector', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const player = makePlayer(PUBKEY_A, {
      subscribedSectors: new Set(['0,0']),
      inventory: { CRYSTAL: 0, ORE: 0, PLASMA: 0 },
    });
    players.set(PUBKEY_A, player);

    const windfallAmount = 7;
    sector.activeEvent = {
      type: 'windfall',
      startTick: 1,
      ticksRemaining: 2,
      data: { resource: 'CRYSTAL', amount: windfallAmount, description: 'test windfall' },
    };

    tp.processTick(1);

    expect(player.inventory['CRYSTAL']!).toBe(windfallAmount);
  });

  it('windfall does not grant resources to players not in the sector', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const player = makePlayer(PUBKEY_A, {
      subscribedSectors: new Set(['1,1']), // different sector
      inventory: { CRYSTAL: 0, ORE: 0, PLASMA: 0 },
    });
    players.set(PUBKEY_A, player);

    sector.activeEvent = {
      type: 'windfall',
      startTick: 1,
      ticksRemaining: 2,
      data: { resource: 'CRYSTAL', amount: 50, description: 'test windfall' },
    };

    tp.processTick(1);

    // Player was not subscribed to this sector
    expect(player.inventory['CRYSTAL']!).toBe(0);
  });

  it('active event expires when ticksRemaining reaches 0', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;

    sector.activeEvent = {
      type: 'storm',
      startTick: 1,
      ticksRemaining: 1,
      data: { damagePerTick: 5, description: 'expiring storm' },
    };

    tp.processTick(1); // ticksRemaining goes to 0

    expect(sector.activeEvent).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Challenge rotation
// ---------------------------------------------------------------------------

describe('Challenge rotation', () => {
  it('unclaimed nodes always have a non-null challenge after tick processing', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const unclaimed = sector.nodes.filter(n => n.owner === null);
    expect(unclaimed.length).toBeGreaterThan(0);

    tp.processTick(1);

    for (const node of unclaimed) {
      expect(node.challenge).not.toBeNull();
    }
  });

  it('claimed nodes are not given a new challenge during rotation', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(['0,0']) });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    players.set(PUBKEY_A, player);

    // Claimed nodes have challenge = null after claim
    expect(node.challenge).toBeNull();

    tp.processTick(1);

    expect(node.challenge).toBeNull();
  });

  it('challenge rotates to a deterministically generated value per tick', () => {
    const seed = FIXED_SEED;
    const sectorsA = generateWorld(seed);
    const sectorsB = generateWorld(seed);
    const smA = new SectorManager(sectorsA, seed);
    const smB = new SectorManager(sectorsB, seed);
    const tpA = new TickProcessor(smA, new Map(), seed);
    const tpB = new TickProcessor(smB, new Map(), seed);

    const nodeA = sectorsA.get('0,0')!.nodes.find(n => n.owner === null)!;
    const nodeB = sectorsB.get('0,0')!.nodes.find(n => n.owner === null)!;

    tpA.processTick(5);
    tpB.processTick(5);

    // Both instances with same seed must produce identical challenges at same tick
    expect(nodeA.challenge?.type).toBe(nodeB.challenge?.type);
    expect(nodeA.challenge?.difficulty).toBe(nodeB.challenge?.difficulty);
  });
});

// ---------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------

describe('Edge cases', () => {
  it('tick runs cleanly with no players registered', () => {
    const { tp } = setupGame();
    const result = tp.processTick(1);

    expect(result.resourcesProduced.size).toBe(0);
    expect(result.decayedNodes).toEqual([]);
    expect(result.completedBuilds).toEqual([]);
    expect(result.completedCrafts).toEqual([]);
  });

  it('tick runs cleanly when all sectors are empty of owners', () => {
    const { players, tp } = setupGame();
    // Player exists but owns nothing
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, { subscribedSectors: new Set(['0,0']) }));

    const result = tp.processTick(1);
    expect(result.resourcesProduced.size).toBe(0);
  });

  it('multiple structures on one node all decay independently when absent', () => {
    const { sm, players, tp } = setupGame();
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const player = makePlayer(PUBKEY_A, { subscribedSectors: new Set(), lastSeenTick: 0 });
    claimAndRegister(sm, node.nodeId, PUBKEY_A, player);
    addCompletedStructure(node, 'extractor', 1, 100);
    addCompletedStructure(node, 'beacon', 1, 100);
    players.set(PUBKEY_A, player);

    tp.processTick(DECAY_THRESHOLD + 1);

    for (const structure of node.structures) {
      expect(structure.health).toBe(100 - DECAY_HEALTH_PER_TICK);
    }
  });

  it('processTick returns all expected fields in its result', () => {
    const { tp } = setupGame();
    const result = tp.processTick(1);

    expect(result).toHaveProperty('resourcesProduced');
    expect(result).toHaveProperty('decayedNodes');
    expect(result).toHaveProperty('completedBuilds');
    expect(result).toHaveProperty('sectorEvents');
    expect(result).toHaveProperty('completedCrafts');
    expect(result.resourcesProduced).toBeInstanceOf(Map);
    expect(Array.isArray(result.decayedNodes)).toBe(true);
    expect(Array.isArray(result.completedBuilds)).toBe(true);
  });
});
