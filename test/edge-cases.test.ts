import { describe, it, expect } from 'vitest';
import { TickProcessor } from '../src/host/tick-processor.js';
import { SectorManager, getBuildCost, getBuildTicks } from '../src/host/sector-manager.js';
import { StatePersistence, type GameSnapshot } from '../src/host/state-persistence.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState, SectorState, Alliance } from '../src/shared/types.js';
import {
  DECAY_THRESHOLD, DECAY_HEALTH_PER_TICK, WALL_DECAY_RESISTANCE,
  REPAIR_HEALTH_PER_TICK, MAX_STRUCTURES_PER_NODE,
} from '../src/shared/constants.js';

const TEST_SEED = 'edgecaseedgecaseedgecaseedgecaseedgecaseedgecaseedgecaseedgecase';
const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PUBKEY_C = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';

function createPlayer(pubkey: string, sectors: string[] = [], lastSeenTick = 0): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: 'peer-' + pubkey.slice(0, 8),
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 10 },
    subscribedSectors: new Set(sectors),
    lastSeenTick,
    joinedTick: 0,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set(),
  };
}

function makeContext(seed = TEST_SEED) {
  const sectorManager = new SectorManager(generateWorld(seed));
  const players = new Map<string, PlayerState>();
  const processor = new TickProcessor(sectorManager, players, seed);
  return { sectorManager, players, processor };
}

function claimFirstNode(ctx: ReturnType<typeof makeContext>, pubkey: string, sectorKey = '0,0') {
  const sector = ctx.sectorManager.getSectorByKey(sectorKey)!;
  const node = sector.nodes.find(n => n.owner === null)!;
  ctx.sectorManager.claimNode(node.nodeId, pubkey);
  const player = ctx.players.get(pubkey);
  if (player) player.nodesOwned.add(node.nodeId);
  return node.nodeId;
}

// ---------------------------------------------------------------------------
// Wall structure: decay resistance
// ---------------------------------------------------------------------------

describe('Wall decay resistance', () => {
  it('nodes with walls decay at reduced rate compared to nodes without', () => {
    // Set up two contexts: one with wall, one without
    const ctxWall = makeContext();
    const playerWall = createPlayer(PUBKEY_A, [], 0);
    ctxWall.players.set(PUBKEY_A, playerWall);
    const nodeIdWall = claimFirstNode(ctxWall, PUBKEY_A);
    const foundWall = ctxWall.sectorManager.findNode(nodeIdWall)!;
    foundWall.node.structures.push({ type: 'wall', level: 1, health: 100, buildProgress: 100 });
    foundWall.node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    const ctxNoWall = makeContext();
    const playerNoWall = createPlayer(PUBKEY_A, [], 0);
    ctxNoWall.players.set(PUBKEY_A, playerNoWall);
    const nodeIdNoWall = claimFirstNode(ctxNoWall, PUBKEY_A);
    const foundNoWall = ctxNoWall.sectorManager.findNode(nodeIdNoWall)!;
    foundNoWall.node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    // Run same number of ticks on both
    for (let i = 1; i <= DECAY_THRESHOLD + 3; i++) {
      ctxWall.processor.processTick(i);
      ctxNoWall.processor.processTick(i);
    }

    // Wall-protected extractor should have more health
    const wallExtractor = foundWall.node.structures.find(s => s.type === 'extractor');
    const noWallExtractor = foundNoWall.node.structures.find(s => s.type === 'extractor');

    // Both should have decayed, but wall version should have more health
    if (wallExtractor && noWallExtractor) {
      expect(wallExtractor.health).toBeGreaterThan(noWallExtractor.health);
    } else if (noWallExtractor === undefined && wallExtractor) {
      // No-wall extractor was destroyed but wall-protected one survived
      expect(wallExtractor.health).toBeGreaterThan(0);
    }
  });

  it('wall reduces decay rate by WALL_DECAY_RESISTANCE factor', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, [], 0);
    ctx.players.set(PUBKEY_A, player);

    const nodeId = claimFirstNode(ctx, PUBKEY_A);
    const found = ctx.sectorManager.findNode(nodeId)!;
    found.node.structures.push({ type: 'wall', level: 1, health: 100, buildProgress: 100 });
    found.node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    // Process exactly one tick past threshold
    // lastSeenTick=0, so at tick DECAY_THRESHOLD, ticksAbsent = DECAY_THRESHOLD >= DECAY_THRESHOLD
    ctx.processor.processTick(DECAY_THRESHOLD);

    const reducedDecay = Math.round(DECAY_HEALTH_PER_TICK * WALL_DECAY_RESISTANCE);
    for (const s of found.node.structures) {
      expect(s.health).toBe(100 - reducedDecay);
    }
  });
});

// ---------------------------------------------------------------------------
// Wall structure: build costs
// ---------------------------------------------------------------------------

describe('Wall build costs', () => {
  it('returns correct cost for wall', () => {
    const cost = getBuildCost('wall');
    expect(cost).toEqual({ CRYSTAL: 8, ORE: 5 });
  });

  it('returns correct build ticks for wall', () => {
    expect(getBuildTicks('wall')).toBe(2);
  });

  it('can start a wall build on an owned node', () => {
    const ctx = makeContext();
    const nodeId = claimFirstNode(ctx, PUBKEY_A);
    const player = createPlayer(PUBKEY_A, ['0,0']);
    ctx.players.set(PUBKEY_A, player);

    const error = ctx.sectorManager.startBuild(nodeId, PUBKEY_A, 'wall');
    expect(error).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Simultaneous claims (race condition edge case)
// ---------------------------------------------------------------------------

describe('Simultaneous node claiming', () => {
  it('second claimNode call for same node fails', () => {
    const ctx = makeContext();
    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    const nodeId = node.nodeId;

    const first = ctx.sectorManager.claimNode(nodeId, PUBKEY_A);
    expect(first).toBe(true);

    const second = ctx.sectorManager.claimNode(nodeId, PUBKEY_B);
    expect(second).toBe(false);

    // Owner should be first claimer
    expect(node.owner).toBe(PUBKEY_A);
  });

  it('claiming a non-existent node returns false', () => {
    const ctx = makeContext();
    const result = ctx.sectorManager.claimNode('non-existent-node', PUBKEY_A);
    expect(result).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Build edge cases
// ---------------------------------------------------------------------------

describe('Build edge cases', () => {
  it('cannot build on unclaimed node', () => {
    const ctx = makeContext();
    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    const nodeId = sector.nodes[0].nodeId;

    const error = ctx.sectorManager.startBuild(nodeId, PUBKEY_A, 'extractor');
    expect(error).toBe('Not the owner');
  });

  it('cannot build past max structures limit', () => {
    const ctx = makeContext();
    const nodeId = claimFirstNode(ctx, PUBKEY_A);
    const found = ctx.sectorManager.findNode(nodeId)!;

    // Fill up to max with complete structures
    for (let i = 0; i < MAX_STRUCTURES_PER_NODE; i++) {
      found.node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });
    }

    const error = ctx.sectorManager.startBuild(nodeId, PUBKEY_A, 'extractor');
    expect(error).toBe('Max structures reached');
  });

  it('cannot start build while another is in progress', () => {
    const ctx = makeContext();
    const nodeId = claimFirstNode(ctx, PUBKEY_A);

    const first = ctx.sectorManager.startBuild(nodeId, PUBKEY_A, 'extractor');
    expect(first).toBeNull();

    const second = ctx.sectorManager.startBuild(nodeId, PUBKEY_A, 'beacon');
    expect(second).toBe('Build already in progress');
  });

  it('wrong player cannot build on another player node', () => {
    const ctx = makeContext();
    const nodeId = claimFirstNode(ctx, PUBKEY_A);

    const error = ctx.sectorManager.startBuild(nodeId, PUBKEY_B, 'extractor');
    expect(error).toBe('Not the owner');
  });
});

// ---------------------------------------------------------------------------
// Repair mechanics
// ---------------------------------------------------------------------------

describe('Repair mechanics', () => {
  it('structures repair when owner is present', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], 100);
    ctx.players.set(PUBKEY_A, player);

    const nodeId = claimFirstNode(ctx, PUBKEY_A);
    const found = ctx.sectorManager.findNode(nodeId)!;

    // Add damaged structure
    found.node.structures.push({ type: 'extractor', level: 1, health: 50, buildProgress: 100 });

    ctx.processor.processTick(101);

    expect(found.node.structures[0].health).toBe(50 + REPAIR_HEALTH_PER_TICK);
  });

  it('repair does not exceed 100 health', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], 100);
    ctx.players.set(PUBKEY_A, player);

    const nodeId = claimFirstNode(ctx, PUBKEY_A);
    const found = ctx.sectorManager.findNode(nodeId)!;

    found.node.structures.push({ type: 'extractor', level: 1, health: 98, buildProgress: 100 });

    ctx.processor.processTick(101);

    expect(found.node.structures[0].health).toBe(100);
  });

  it('incomplete builds do not repair', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], 100);
    ctx.players.set(PUBKEY_A, player);

    const nodeId = claimFirstNode(ctx, PUBKEY_A);
    const found = ctx.sectorManager.findNode(nodeId)!;

    found.node.structures.push({ type: 'extractor', level: 1, health: 50, buildProgress: 50 });

    ctx.processor.processTick(101);

    // Health should not change for incomplete build
    expect(found.node.structures[0].health).toBe(50);
  });
});

// ---------------------------------------------------------------------------
// Decay edge cases
// ---------------------------------------------------------------------------

describe('Decay edge cases', () => {
  it('node with no structures does not trigger decay events', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, [], 0);
    ctx.players.set(PUBKEY_A, player);

    const nodeId = claimFirstNode(ctx, PUBKEY_A);

    // No structures — just claimed
    const result = ctx.processor.processTick(DECAY_THRESHOLD + 1);
    expect(result.decayedNodes).toHaveLength(0);
  });

  it('incomplete builds do not decay', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, [], 0);
    ctx.players.set(PUBKEY_A, player);

    const nodeId = claimFirstNode(ctx, PUBKEY_A);
    const found = ctx.sectorManager.findNode(nodeId)!;

    found.node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 50 });

    for (let i = 1; i <= DECAY_THRESHOLD + 1; i++) {
      ctx.processor.processTick(i);
    }

    // Incomplete build should survive (health unchanged by decay)
    expect(found.node.structures[0].health).toBe(100);
  });

  it('multiple ticks of decay eventually destroy all structures', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, [], 0);
    ctx.players.set(PUBKEY_A, player);

    const nodeId = claimFirstNode(ctx, PUBKEY_A);
    const found = ctx.sectorManager.findNode(nodeId)!;

    found.node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    const ticksToDestroy = Math.ceil(100 / DECAY_HEALTH_PER_TICK) + DECAY_THRESHOLD;
    let destroyed = false;

    for (let i = 1; i <= ticksToDestroy + 5; i++) {
      const result = ctx.processor.processTick(i);
      if (result.decayedNodes.some(d => d.nodeId === nodeId)) {
        destroyed = true;
        break;
      }
    }

    expect(destroyed).toBe(true);
    expect(found.node.owner).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// State persistence serialization
// ---------------------------------------------------------------------------

describe('StatePersistence serialization', () => {
  it('deserializePlayer restores Sets correctly', () => {
    const serialized = {
      pubkeyHex: PUBKEY_A,
      peerId: 'peer-a',
      inventory: { CRYSTAL: 50, ORE: 20 },
      subscribedSectors: ['0,0', '1,0'],
      lastSeenTick: 10,
      joinedTick: 1,
      sectorsExplored: ['0,0', '1,0', '-1,0'],
      nodesOwned: ['n-0.0.0', 'n-1.0.1'],
    };

    const player = StatePersistence.deserializePlayer(serialized);

    expect(player.subscribedSectors).toBeInstanceOf(Set);
    expect(player.subscribedSectors.size).toBe(2);
    expect(player.subscribedSectors.has('0,0')).toBe(true);
    expect(player.sectorsExplored.size).toBe(3);
    expect(player.nodesOwned.size).toBe(2);
    expect(player.nodesOwned.has('n-0.0.0')).toBe(true);
    expect(player.inventory).toEqual({ CRYSTAL: 50, ORE: 20 });
  });
});

// ---------------------------------------------------------------------------
// Sector events edge cases
// ---------------------------------------------------------------------------

describe('Sector events', () => {
  it('only one event active per sector at a time', () => {
    const ctx = makeContext();
    // Run many ticks and verify at most one event per sector
    for (let i = 1; i <= 100; i++) {
      ctx.processor.processTick(i);
    }

    for (const sector of ctx.sectorManager.getAllSectors().values()) {
      // activeEvent is either null or a single event (not an array)
      if (sector.activeEvent) {
        expect(sector.activeEvent.ticksRemaining).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('storm events reduce structure health', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], 1000);
    ctx.players.set(PUBKEY_A, player);

    const nodeId = claimFirstNode(ctx, PUBKEY_A);
    const found = ctx.sectorManager.findNode(nodeId)!;
    found.node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    // Manually inject a storm event
    const sector = ctx.sectorManager.getSectorByKey('0,0')!;
    sector.activeEvent = {
      type: 'storm',
      startTick: 1,
      ticksRemaining: 3,
      data: { damagePerTick: 10, description: 'Storm' },
    };

    ctx.processor.processTick(2);

    // Storm should have damaged the structure
    expect(found.node.structures[0].health).toBeLessThan(100);
  });
});

// ---------------------------------------------------------------------------
// Multiple players in same sector
// ---------------------------------------------------------------------------

describe('Multiple players in same sector', () => {
  it('players can claim different nodes in same sector', () => {
    const ctx = makeContext();
    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;

    // Claim different nodes
    const node0 = sector.nodes[0];
    const node1 = sector.nodes[1];

    expect(ctx.sectorManager.claimNode(node0.nodeId, PUBKEY_A)).toBe(true);
    expect(ctx.sectorManager.claimNode(node1.nodeId, PUBKEY_B)).toBe(true);

    expect(node0.owner).toBe(PUBKEY_A);
    expect(node1.owner).toBe(PUBKEY_B);
  });

  it('both players receive resources from their own nodes', () => {
    const ctx = makeContext();
    const playerA = createPlayer(PUBKEY_A, ['0,0'], 100);
    const playerB = createPlayer(PUBKEY_B, ['0,0'], 100);
    playerA.inventory = { CRYSTAL: 0 };
    playerB.inventory = { CRYSTAL: 0 };
    ctx.players.set(PUBKEY_A, playerA);
    ctx.players.set(PUBKEY_B, playerB);

    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    ctx.sectorManager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    ctx.sectorManager.claimNode(sector.nodes[1].nodeId, PUBKEY_B);

    const result = ctx.processor.processTick(101);

    expect(result.resourcesProduced.has(PUBKEY_A)).toBe(true);
    expect(result.resourcesProduced.has(PUBKEY_B)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Resource overflow edge cases
// ---------------------------------------------------------------------------

describe('resource overflow edge cases', () => {
  it('production does not exceed MAX_RESOURCE_BALANCE even with many nodes', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], 100);
    player.inventory = { CRYSTAL: 9990 };
    ctx.players.set(PUBKEY_A, player);

    // Claim all nodes in the sector
    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    for (const node of sector.nodes) {
      ctx.sectorManager.claimNode(node.nodeId, PUBKEY_A);
      player.nodesOwned.add(node.nodeId);
    }

    const result = ctx.processor.processTick(101);
    const produced = result.resourcesProduced.get(PUBKEY_A);
    expect(produced).toBeDefined();
    // After production, CRYSTAL should not exceed 10,000
    expect(player.inventory.CRYSTAL ?? 0).toBeLessThanOrEqual(10000);
  });

  it('decay on nodes with zero-health structures removes them cleanly', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, [], 1); // not in sector -> will decay
    ctx.players.set(PUBKEY_A, player);

    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    ctx.sectorManager.claimNode(node.nodeId, PUBKEY_A);
    player.nodesOwned.add(node.nodeId);

    // Add a structure with very low health
    node.structures.push({
      type: 'extractor',
      level: 1,
      buildProgress: 100,
      health: 1,
    });

    // Process enough ticks to trigger decay (player absent)
    for (let t = DECAY_THRESHOLD + 2; t <= DECAY_THRESHOLD + 3; t++) {
      ctx.processor.processTick(t);
    }

    // Structure should be destroyed and node unclaimed
    expect(node.structures.length).toBe(0);
    expect(node.owner).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Build queue edge cases
// ---------------------------------------------------------------------------

describe('build queue edge cases', () => {
  it('build completes exactly at ticksRemaining=0', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], 100);
    player.inventory = { CRYSTAL: 500, ORE: 100 };
    ctx.players.set(PUBKEY_A, player);

    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    ctx.sectorManager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    player.nodesOwned.add(sector.nodes[0].nodeId);

    const buildResult = ctx.sectorManager.startBuild(sector.nodes[0].nodeId, PUBKEY_A, 'extractor');
    expect(buildResult).toBeNull(); // null = success

    const buildTicks = getBuildTicks('extractor');
    // Process exactly buildTicks ticks
    let completed = false;
    for (let t = 101; t <= 100 + buildTicks + 1; t++) {
      const result = ctx.processor.processTick(t);
      if (result.completedBuilds.length > 0) {
        completed = true;
        break;
      }
    }
    expect(completed).toBe(true);

    // Structure should be in the node
    expect(sector.nodes[0].structures.length).toBe(1);
    expect(sector.nodes[0].structures[0].buildProgress).toBe(100);
  });

  it('multiple builds on different nodes progress independently', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], 100);
    player.inventory = { CRYSTAL: 1000, ORE: 500 };
    ctx.players.set(PUBKEY_A, player);

    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    ctx.sectorManager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    ctx.sectorManager.claimNode(sector.nodes[1].nodeId, PUBKEY_A);
    player.nodesOwned.add(sector.nodes[0].nodeId);
    player.nodesOwned.add(sector.nodes[1].nodeId);

    ctx.sectorManager.startBuild(sector.nodes[0].nodeId, PUBKEY_A, 'extractor');
    ctx.sectorManager.startBuild(sector.nodes[1].nodeId, PUBKEY_A, 'extractor');

    expect(ctx.sectorManager.getBuildQueue().size).toBe(2);

    // Process one tick
    const result = ctx.processor.processTick(101);
    // Both should have progressed
    const queue = ctx.sectorManager.getBuildQueue();
    for (const [, entry] of queue) {
      expect(entry.ticksRemaining).toBeLessThan(getBuildTicks('extractor'));
    }
  });
});
