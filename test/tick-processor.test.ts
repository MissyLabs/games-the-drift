import { describe, it, expect, beforeEach } from 'vitest';
import { TickProcessor } from '../src/host/tick-processor.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState, ResourceInventory } from '../src/shared/types.js';
import { DECAY_THRESHOLD, EXTRACTOR_PRODUCTION_RATE } from '../src/shared/constants.js';

// ---------------------------------------------------------------------------
// Constants used across tests
// ---------------------------------------------------------------------------

const TEST_SEED = 'cafecafecafecafecafecafecafecafecafecafecafecafecafecafecafecafe';
const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createTestPlayer(pubkey: string, sectors: string[] = []): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: 'peer-' + pubkey,
    inventory: { CRYSTAL: 0 },
    subscribedSectors: new Set(sectors),
    lastSeenTick: 0,
    joinedTick: 0,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set(),
  };
}

interface TestContext {
  sectorManager: SectorManager;
  players: Map<string, PlayerState>;
  processor: TickProcessor;
}

function makeContext(): TestContext {
  const sectorManager = new SectorManager(generateWorld(TEST_SEED));
  const players = new Map<string, PlayerState>();
  const processor = new TickProcessor(sectorManager, players);
  return { sectorManager, players, processor };
}

/**
 * Claim a node for a player and register the player in the players map.
 * Returns the nodeId that was claimed.
 */
function claimNodeForPlayer(
  ctx: TestContext,
  pubkey: string,
  sectorKey: string,
  nodeIndex: number = 0,
): string {
  const sector = ctx.sectorManager.getSectorByKey(sectorKey)!;
  const nodeId = sector.nodes[nodeIndex].nodeId;
  ctx.sectorManager.claimNode(nodeId, pubkey);

  if (!ctx.players.has(pubkey)) {
    // Subscribe the player to the sector so they are considered present by default
    const player = createTestPlayer(pubkey, [sectorKey]);
    ctx.players.set(pubkey, player);
  }
  ctx.players.get(pubkey)!.nodesOwned.add(nodeId);

  return nodeId;
}

// ---------------------------------------------------------------------------
// Resource production
// ---------------------------------------------------------------------------

describe('TickProcessor resource production', () => {
  it('produces resources for a player who owns a node', () => {
    const ctx = makeContext();
    const nodeId = claimNodeForPlayer(ctx, PUBKEY_A, '0,0');
    const node = ctx.sectorManager.findNode(nodeId)!.node;

    const result = ctx.processor.processTick(1);

    expect(result.resourcesProduced.has(PUBKEY_A)).toBe(true);
    const produced = result.resourcesProduced.get(PUBKEY_A)!;
    // Check that the node's resource type was produced
    expect(produced.resources[node.resource]).toBeGreaterThan(0);
  });

  it('production amount reflects the node base production rate', () => {
    const ctx = makeContext();
    const nodeId = claimNodeForPlayer(ctx, PUBKEY_A, '0,0', 0);

    const result = ctx.processor.processTick(1);

    const node = ctx.sectorManager.findNode(nodeId)!.node;
    const produced = result.resourcesProduced.get(PUBKEY_A)!;
    // With no extractor, total production should include the node's productionRate
    // (may also include beacon bonuses from other nodes in the sector)
    expect(produced.resources[node.resource]).toBeGreaterThanOrEqual(node.productionRate);
  });

  it('a completed extractor structure increases production by EXTRACTOR_PRODUCTION_RATE', () => {
    const ctx = makeContext();
    const nodeId = claimNodeForPlayer(ctx, PUBKEY_A, '0,0', 0);

    // Directly inject a completed extractor onto the node
    const node = ctx.sectorManager.findNode(nodeId)!.node;
    const baseRate = node.productionRate;
    node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    const result = ctx.processor.processTick(1);

    const produced = result.resourcesProduced.get(PUBKEY_A)!;
    // Production includes base rate + extractor bonus (may also include beacon bonuses)
    expect(produced.resources[node.resource]).toBeGreaterThanOrEqual(baseRate + EXTRACTOR_PRODUCTION_RATE);
  });

  it('updates the player inventory with produced resources', () => {
    const ctx = makeContext();
    const nodeId = claimNodeForPlayer(ctx, PUBKEY_A, '0,0');
    const node = ctx.sectorManager.findNode(nodeId)!.node;

    ctx.processor.processTick(1);

    const player = ctx.players.get(PUBKEY_A)!;
    expect(player.inventory[node.resource]).toBeGreaterThan(0);
  });

  it('does not produce resources for a player with no owned nodes', () => {
    const ctx = makeContext();
    const player = createTestPlayer(PUBKEY_A, ['0,0']);
    ctx.players.set(PUBKEY_A, player);

    const result = ctx.processor.processTick(1);

    expect(result.resourcesProduced.has(PUBKEY_A)).toBe(false);
    expect(player.inventory['CRYSTAL']).toBe(0);
  });

  it('accumulates resources across multiple owned nodes', () => {
    const ctx = makeContext();
    // Claim two nodes in different sectors for the same player
    const nodeId0 = claimNodeForPlayer(ctx, PUBKEY_A, '0,0', 0);
    // Add the second sector subscription before claiming
    ctx.players.get(PUBKEY_A)!.subscribedSectors.add('1,0');
    ctx.players.get(PUBKEY_A)!.sectorsExplored.add('1,0');
    const nodeId1 = claimNodeForPlayer(ctx, PUBKEY_A, '1,0', 0);

    const result = ctx.processor.processTick(1);

    const produced = result.resourcesProduced.get(PUBKEY_A)!;
    // Should have production details from both nodes
    expect(produced.details.length).toBeGreaterThanOrEqual(2);
    // Total resources should be positive
    const totalResources = Object.values(produced.resources).reduce((a, b) => a + b, 0);
    expect(totalResources).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Decay
// ---------------------------------------------------------------------------

describe('TickProcessor decay', () => {
  it(`gradually decays structures when owner is absent past threshold`, () => {
    const ctx = makeContext();
    const nodeId = claimNodeForPlayer(ctx, PUBKEY_A, '0,0', 0);

    // Remove the sector subscription so the player is considered absent
    ctx.players.get(PUBKEY_A)!.subscribedSectors.clear();

    const node = ctx.sectorManager.findNode(nodeId)!.node;
    node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    // First tick past threshold: health reduces but structure survives
    const absentTick = DECAY_THRESHOLD + 1;
    let result = ctx.processor.processTick(absentTick);
    expect(node.structures[0].health).toBeLessThan(100);
    expect(node.structures.length).toBe(1); // Not yet destroyed
    expect(result.decayedNodes).toHaveLength(0);

    // Keep ticking until structure is destroyed (health reaches 0)
    // 100 HP / 20 per tick = 5 ticks to destroy
    for (let i = 2; i <= 5; i++) {
      result = ctx.processor.processTick(absentTick + i);
    }

    expect(result.decayedNodes.length).toBeGreaterThanOrEqual(1);
    expect(node.structures).toHaveLength(0);
    expect(node.owner).toBeNull();
  });

  it('does not decay structures when the owner is present in the sector', () => {
    const ctx = makeContext();
    const nodeId = claimNodeForPlayer(ctx, PUBKEY_A, '0,0', 0);

    const node = ctx.sectorManager.findNode(nodeId)!.node;
    node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    // Player is subscribed to the sector (present) — set up in claimNodeForPlayer
    const absentTick = DECAY_THRESHOLD + 1;
    const result = ctx.processor.processTick(absentTick);

    expect(result.decayedNodes).toHaveLength(0);
    expect(node.structures).toHaveLength(1);
    expect(node.owner).toBe(PUBKEY_A);
  });
});

// ---------------------------------------------------------------------------
// Build progress
// ---------------------------------------------------------------------------

describe('TickProcessor build progress', () => {
  it('advances build progress each tick via processBuildTick delegation', () => {
    const ctx = makeContext();
    const nodeId = claimNodeForPlayer(ctx, PUBKEY_A, '0,0', 0);

    // Start a build through SectorManager so the queue is populated
    ctx.sectorManager.startBuild(nodeId, PUBKEY_A);

    ctx.processor.processTick(1);

    const node = ctx.sectorManager.findNode(nodeId)!.node;
    const structure = node.structures[0];
    expect(structure.buildProgress).toBeGreaterThan(0);
  });

  it('reports completed builds in TickResult', () => {
    const ctx = makeContext();
    const nodeId = claimNodeForPlayer(ctx, PUBKEY_A, '0,0', 0);
    ctx.sectorManager.startBuild(nodeId, PUBKEY_A);

    let result: ReturnType<typeof ctx.processor.processTick> | undefined;
    // Drive enough ticks to complete the build (EXTRACTOR_BUILD_TICKS via
    // processTick — each call delegates one processBuildTick internally)
    for (let tick = 1; tick <= 3; tick++) {
      result = ctx.processor.processTick(tick);
    }

    expect(result!.completedBuilds.length).toBeGreaterThanOrEqual(1);
    const build = result!.completedBuilds.find(b => b.nodeId === nodeId);
    expect(build).toBeDefined();
    expect(build!.builder).toBe(PUBKEY_A);
  });
});

// ---------------------------------------------------------------------------
// Challenge rotation
// ---------------------------------------------------------------------------

describe('challenge rotation', () => {
  it('rotates challenges for unclaimed nodes each tick', () => {
    const ctx = makeContext();
    const processor = new TickProcessor(ctx.sectorManager, ctx.players, TEST_SEED);
    const sector = ctx.sectorManager.getSectorByKey('0,0')!;

    // Get the initial challenge on an unclaimed node
    const node = sector.nodes[0];
    expect(node.owner).toBeNull();
    const initialChallenge = { ...node.challenge! };

    // Process a tick - this should rotate the challenge
    processor.processTick(100);

    // The challenge should be regenerated with the new tick
    // (type may or may not change depending on the seed, but the challenge
    // object should be a fresh generation from tick 100)
    expect(node.challenge).not.toBeNull();
    // At least the target hash should differ (different tick = different seed mix)
    // Note: with the same seed+nodeId, changing tick changes the challenge seed
    const newChallenge = node.challenge!;
    expect(
      newChallenge.target !== initialChallenge.target ||
      newChallenge.type !== initialChallenge.type ||
      newChallenge.difficulty !== initialChallenge.difficulty
    ).toBe(true);
  });

  it('does not rotate challenges for claimed nodes', () => {
    const ctx = makeContext();
    const processor = new TickProcessor(ctx.sectorManager, ctx.players, TEST_SEED);

    // Claim a node
    const nodeId = claimNodeForPlayer(ctx, PUBKEY_A, '0,0', 0);
    const node = ctx.sectorManager.findNode(nodeId)!.node;

    // Claimed node should have no challenge
    expect(node.challenge).toBeNull();

    processor.processTick(50);

    // Still no challenge after tick
    expect(node.challenge).toBeNull();
  });

  it('challenge type can change across ticks for the same node', () => {
    const ctx = makeContext();
    const processor = new TickProcessor(ctx.sectorManager, ctx.players, TEST_SEED);
    const sector = ctx.sectorManager.getSectorByKey('0,0')!;
    const node = sector.nodes[0];

    // Run many ticks and collect challenge types
    const types = new Set<string>();
    for (let tick = 1; tick <= 200; tick++) {
      processor.processTick(tick);
      if (node.challenge) types.add(node.challenge.type);
    }

    // With 200 ticks and the 60/25/15 distribution, we should see > 1 type
    expect(types.size).toBeGreaterThan(1);
  });

  it('dynamic difficulty increases with active bots in sector', () => {
    const ctx = makeContext();
    const processor = new TickProcessor(ctx.sectorManager, ctx.players, TEST_SEED);
    const sector = ctx.sectorManager.getSectorByKey('0,0')!;
    const node = sector.nodes[1]; // use node 1 (unclaimed)

    // No players in sector
    processor.processTick(10);
    const difficultyAlone = node.challenge!.difficulty;

    // Add 3 players to the sector
    for (const suffix of ['aa', 'bb', 'cc']) {
      const pubkey = suffix.repeat(32);
      ctx.players.set(pubkey, createTestPlayer(pubkey, ['0,0']));
    }

    processor.processTick(10);
    const difficultyWithBots = node.challenge!.difficulty;

    // More bots = higher difficulty
    expect(difficultyWithBots).toBeGreaterThan(difficultyAlone);
  });
});
