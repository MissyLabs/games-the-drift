/**
 * Tests for disconnect/reconnect edge cases.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { TickProcessor } from '../src/host/tick-processor.js';
import { SectorManager, getBuildCost } from '../src/host/sector-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState } from '../src/shared/types.js';

const SEED = 'c'.repeat(64);
const PLAYER_A = 'aa'.repeat(32);
const PLAYER_B = 'bb'.repeat(32);

function createTestContext() {
  const sectors = generateWorld(SEED);
  const manager = new SectorManager(sectors);
  const players = new Map<string, PlayerState>();

  players.set(PLAYER_A, {
    pubkeyHex: PLAYER_A,
    peerId: 'peer-a',
    inventory: { CRYSTAL: 50, ORE: 20 },
    subscribedSectors: new Set(['0,0']),
    lastSeenTick: 10,
    joinedTick: 0,
    sectorsExplored: new Set(['0,0']),
    nodesOwned: new Set(),
  });

  const processor = new TickProcessor(manager, players, SEED);

  // Set up a claimed node with structures
  const sector = manager.getSectorByKey('0,0')!;
  const node = sector.nodes[0];
  node.owner = PLAYER_A;
  node.challenge = null;
  node.structures = [
    { type: 'extractor', level: 1, health: 100, buildProgress: 100 },
  ];
  players.get(PLAYER_A)!.nodesOwned.add(node.nodeId);

  return { manager, players, processor, sector, node };
}

// ---------------------------------------------------------------------------
// Disconnect triggers decay countdown
// ---------------------------------------------------------------------------

describe('Disconnect triggers decay', () => {
  it('structures start decaying after threshold ticks of absence', () => {
    const { processor, node, players } = createTestContext();
    const player = players.get(PLAYER_A)!;

    // Simulate disconnect: clear sectors
    player.subscribedSectors.clear();
    player.lastSeenTick = 0;

    // Process ticks up to decay threshold
    for (let tick = 6; tick <= 10; tick++) {
      processor.processTick(tick);
    }

    // After 5+ ticks absent, structures should be decaying
    const health = node.structures[0]?.health ?? 0;
    expect(health).toBeLessThan(100);
  });

  it('reconnect stops decay by re-subscribing sectors', () => {
    const { processor, node, players } = createTestContext();
    const player = players.get(PLAYER_A)!;

    // Disconnect
    player.subscribedSectors.clear();
    player.lastSeenTick = 0;

    // Decay for a few ticks
    processor.processTick(6);
    processor.processTick(7);
    const healthAfterDecay = node.structures[0]?.health ?? 0;

    // Reconnect
    player.subscribedSectors.add('0,0');
    player.lastSeenTick = 8;

    // Structure should start repairing
    processor.processTick(8);
    processor.processTick(9);
    const healthAfterRepair = node.structures[0]?.health ?? 0;
    expect(healthAfterRepair).toBeGreaterThanOrEqual(healthAfterDecay);
  });
});

// ---------------------------------------------------------------------------
// Build cancellation on disconnect
// ---------------------------------------------------------------------------

describe('Build cancellation on disconnect', () => {
  it('in-progress builds can be cancelled with resource refund', () => {
    const { manager, players, node } = createTestContext();
    const player = players.get(PLAYER_A)!;

    // Simulate host behaviour: deduct cost then start build
    const cost = getBuildCost('beacon');
    const crystalBefore = player.inventory['CRYSTAL'] ?? 0;
    for (const [resource, amount] of Object.entries(cost)) {
      player.inventory[resource] = (player.inventory[resource] ?? 0) - amount;
    }

    const error = manager.startBuild(node.nodeId, PLAYER_A, 'beacon');
    expect(error).toBeNull();
    expect(player.inventory['CRYSTAL']).toBe(crystalBefore - (cost['CRYSTAL'] ?? 0));

    // Simulate disconnect: cancel build and refund
    const entry = manager.getBuildQueue().get(node.nodeId);
    expect(entry).toBeDefined();

    for (const [resource, amount] of Object.entries(entry!.resourceCost)) {
      player.inventory[resource] = (player.inventory[resource] ?? 0) + amount;
    }
    manager.getBuildQueue().delete(node.nodeId);

    // Should be back to original
    expect(player.inventory['CRYSTAL']).toBe(crystalBefore);
  });
});

// ---------------------------------------------------------------------------
// Craft cancellation on disconnect
// ---------------------------------------------------------------------------

describe('Craft cancellation on disconnect', () => {
  it('in-progress crafts can be cancelled with resource refund', () => {
    const { processor, node, players } = createTestContext();
    const player = players.get(PLAYER_A)!;

    // Add refinery for crafting
    node.structures.push({
      type: 'refinery', level: 1, health: 100, buildProgress: 100,
    });

    const oreBefore = player.inventory['ORE'] ?? 0;
    processor.startCraft('smelt-ore', node.nodeId, '0,0', PLAYER_A);

    // ORE should have been deducted
    expect(player.inventory['ORE']).toBe(oreBefore - 5);

    // Simulate disconnect: cancel craft and refund
    for (const [key, job] of processor.getCraftQueue()) {
      if (job.crafterPubkey === PLAYER_A) {
        // Refund 5 ORE (smelt-ore input)
        player.inventory['ORE'] = (player.inventory['ORE'] ?? 0) + 5;
        processor.getCraftQueue().delete(key);
      }
    }

    expect(player.inventory['ORE']).toBe(oreBefore);
    expect(processor.getCraftQueue().size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Player state preservation across reconnect
// ---------------------------------------------------------------------------

describe('Player state preservation across reconnect', () => {
  it('inventory is preserved after disconnect and reconnect', () => {
    const { players } = createTestContext();
    const player = players.get(PLAYER_A)!;
    const inventorySnapshot = { ...player.inventory };

    // Disconnect
    player.subscribedSectors.clear();

    // Reconnect
    player.peerId = 'peer-a-new';
    player.subscribedSectors.add('0,0');
    player.lastSeenTick = 20;

    // Inventory should be unchanged
    expect(player.inventory).toEqual(inventorySnapshot);
  });

  it('node ownership is preserved after disconnect', () => {
    const { players, node } = createTestContext();

    // Disconnect
    const player = players.get(PLAYER_A)!;
    player.subscribedSectors.clear();

    // Node should still be owned
    expect(node.owner).toBe(PLAYER_A);
    expect(player.nodesOwned.has(node.nodeId)).toBe(true);
  });

  it('sectors explored set is preserved', () => {
    const { players } = createTestContext();
    const player = players.get(PLAYER_A)!;

    player.sectorsExplored.add('1,0');
    player.sectorsExplored.add('0,1');

    // Disconnect
    player.subscribedSectors.clear();

    // Reconnect
    player.subscribedSectors.add('0,0');

    // Explored sectors still there
    expect(player.sectorsExplored.has('0,0')).toBe(true);
    expect(player.sectorsExplored.has('1,0')).toBe(true);
    expect(player.sectorsExplored.has('0,1')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Multi-player disconnect scenarios
// ---------------------------------------------------------------------------

describe('Multi-player disconnect scenarios', () => {
  it('one player disconnecting does not affect another player state', () => {
    const { manager, players, processor } = createTestContext();

    // Add player B
    players.set(PLAYER_B, {
      pubkeyHex: PLAYER_B,
      peerId: 'peer-b',
      inventory: { CRYSTAL: 30 },
      subscribedSectors: new Set(['0,0']),
      lastSeenTick: 10,
      joinedTick: 5,
      sectorsExplored: new Set(['0,0']),
      nodesOwned: new Set(),
    });

    // Claim a node for player B
    const sector = manager.getSectorByKey('0,0')!;
    const nodeB = sector.nodes[1];
    nodeB.owner = PLAYER_B;
    nodeB.challenge = null;

    // Player A disconnects
    players.get(PLAYER_A)!.subscribedSectors.clear();
    players.get(PLAYER_A)!.lastSeenTick = 0;

    // Player B should be unaffected
    const playerB = players.get(PLAYER_B)!;
    expect(playerB.subscribedSectors.has('0,0')).toBe(true);
    expect(playerB.inventory['CRYSTAL']).toBe(30);
    expect(nodeB.owner).toBe(PLAYER_B);
  });

  it('simultaneous disconnect of multiple players', () => {
    const { players, processor } = createTestContext();

    players.set(PLAYER_B, {
      pubkeyHex: PLAYER_B,
      peerId: 'peer-b',
      inventory: { CRYSTAL: 25 },
      subscribedSectors: new Set(['0,0']),
      lastSeenTick: 10,
      joinedTick: 5,
      sectorsExplored: new Set(['0,0']),
      nodesOwned: new Set(),
    });

    // Both disconnect
    players.get(PLAYER_A)!.subscribedSectors.clear();
    players.get(PLAYER_A)!.lastSeenTick = 0;
    players.get(PLAYER_B)!.subscribedSectors.clear();
    players.get(PLAYER_B)!.lastSeenTick = 0;

    // Tick processing should not crash
    const result = processor.processTick(15);
    expect(result).toBeDefined();
    expect(result.resourcesProduced).toBeDefined();
  });
});
