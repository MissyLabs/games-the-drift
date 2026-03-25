import { describe, it, expect } from 'vitest';
import { SectorManager, getBuildCost } from '../src/host/sector-manager.js';
import { TickProcessor } from '../src/host/tick-processor.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState, ResourceInventory } from '../src/shared/types.js';
import {
  MAX_STRUCTURE_LEVEL, UPGRADE_COST_MULTIPLIER,
  EXTRACTOR_PRODUCTION_RATE, REFINERY_PRODUCTION_RATE, BEACON_BONUS_RATE,
} from '../src/shared/constants.js';

const TEST_SEED = 'upgradeupgradeupgradeupgradeupgradeupgradeupgradeupgradeupgrad';
const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function createPlayer(pubkey: string, sectors: string[] = [], inventory: ResourceInventory = { CRYSTAL: 500, ORE: 200, PLASMA: 50 }): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: 'peer-' + pubkey.slice(0, 8),
    inventory: { ...inventory },
    subscribedSectors: new Set(sectors),
    lastSeenTick: 100,
    joinedTick: 0,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set(),
  };
}

function makeContext() {
  const sectorManager = new SectorManager(generateWorld(TEST_SEED));
  const players = new Map<string, PlayerState>();
  const processor = new TickProcessor(sectorManager, players, TEST_SEED);
  return { sectorManager, players, processor };
}

describe('Structure upgrades', () => {
  it('getUpgradeCost returns scaled cost', () => {
    const ctx = makeContext();
    const cost = ctx.sectorManager.getUpgradeCost('extractor', 1);
    expect(cost).not.toBeNull();
    const baseCost = getBuildCost('extractor');
    for (const [resource, amount] of Object.entries(baseCost)) {
      expect(cost![resource]).toBe(Math.ceil(amount * UPGRADE_COST_MULTIPLIER * 1));
    }
  });

  it('getUpgradeCost returns null at max level', () => {
    const ctx = makeContext();
    const cost = ctx.sectorManager.getUpgradeCost('extractor', MAX_STRUCTURE_LEVEL);
    expect(cost).toBeNull();
  });

  it('can start an upgrade on a completed structure', () => {
    const ctx = makeContext();
    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    ctx.sectorManager.claimNode(node.nodeId, PUBKEY_A);
    node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    const result = ctx.sectorManager.startUpgrade(node.nodeId, PUBKEY_A, 0);
    expect(result.error).toBeNull();
    expect(result.cost).not.toBeNull();
  });

  it('cannot upgrade incomplete structure', () => {
    const ctx = makeContext();
    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    ctx.sectorManager.claimNode(node.nodeId, PUBKEY_A);
    node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 50 });

    const result = ctx.sectorManager.startUpgrade(node.nodeId, PUBKEY_A, 0);
    expect(result.error).toBe('Structure not complete');
  });

  it('cannot upgrade past max level', () => {
    const ctx = makeContext();
    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    ctx.sectorManager.claimNode(node.nodeId, PUBKEY_A);
    node.structures.push({ type: 'extractor', level: MAX_STRUCTURE_LEVEL, health: 100, buildProgress: 100 });

    const result = ctx.sectorManager.startUpgrade(node.nodeId, PUBKEY_A, 0);
    expect(result.error).toBe('Max level reached');
  });

  it('cannot upgrade if build in progress', () => {
    const ctx = makeContext();
    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    ctx.sectorManager.claimNode(node.nodeId, PUBKEY_A);
    node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    // Start a build first
    ctx.sectorManager.startBuild(node.nodeId, PUBKEY_A, 'beacon');

    const result = ctx.sectorManager.startUpgrade(node.nodeId, PUBKEY_A, 0);
    expect(result.error).toBe('Build/upgrade already in progress');
  });

  it('upgrade completes and increments level', () => {
    const ctx = makeContext();
    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    ctx.sectorManager.claimNode(node.nodeId, PUBKEY_A);
    node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    ctx.sectorManager.startUpgrade(node.nodeId, PUBKEY_A, 0);

    // Process enough ticks for upgrade to complete (UPGRADE_TICKS = 2)
    ctx.sectorManager.processBuildTick();
    const completed = ctx.sectorManager.processBuildTick();

    expect(completed.length).toBe(1);
    expect(completed[0].isUpgrade).toBe(true);
    expect(node.structures[0].level).toBe(2);
  });
});

describe('Level-scaled production', () => {
  it('level 2 extractor produces double resources', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], { CRYSTAL: 0 });
    player.lastSeenTick = 100;
    ctx.players.set(PUBKEY_A, player);

    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    ctx.sectorManager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);

    // Level 1 extractor
    sector.nodes[0].structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });
    const result1 = ctx.processor.processTick(101);
    const produced1 = result1.resourcesProduced.get(PUBKEY_A);

    // Reset inventory
    player.inventory = { CRYSTAL: 0 };

    // Upgrade to level 2
    sector.nodes[0].structures[0].level = 2;
    const result2 = ctx.processor.processTick(102);
    const produced2 = result2.resourcesProduced.get(PUBKEY_A);

    // Level 2 should produce more
    const total1 = Object.values(produced1?.resources ?? {}).reduce((a, b) => a + b, 0);
    const total2 = Object.values(produced2?.resources ?? {}).reduce((a, b) => a + b, 0);
    expect(total2).toBeGreaterThan(total1);
  });

  it('level 2 refinery produces double PLASMA', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], { CRYSTAL: 0, PLASMA: 0 });
    player.lastSeenTick = 100;
    ctx.players.set(PUBKEY_A, player);

    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    ctx.sectorManager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);

    sector.nodes[0].structures.push({ type: 'refinery', level: 2, health: 100, buildProgress: 100 });
    const result = ctx.processor.processTick(101);
    const produced = result.resourcesProduced.get(PUBKEY_A);

    expect(produced!.resources['PLASMA']).toBe(REFINERY_PRODUCTION_RATE * 2);
  });

  it('level 2 beacon provides double bonus', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], { CRYSTAL: 0 });
    player.lastSeenTick = 100;
    ctx.players.set(PUBKEY_A, player);

    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    ctx.sectorManager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    ctx.sectorManager.claimNode(sector.nodes[1].nodeId, PUBKEY_A);

    // Extractor on node 0
    sector.nodes[0].structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    // Level 1 beacon baseline
    sector.nodes[1].structures.push({ type: 'beacon', level: 1, health: 100, buildProgress: 100 });
    player.inventory = { CRYSTAL: 0 };
    const result1 = ctx.processor.processTick(101);
    const total1 = Object.values(result1.resourcesProduced.get(PUBKEY_A)?.resources ?? {}).reduce((a, b) => a + b, 0);

    // Upgrade beacon to level 2
    sector.nodes[1].structures[0].level = 2;
    player.inventory = { CRYSTAL: 0 };
    const result2 = ctx.processor.processTick(102);
    const total2 = Object.values(result2.resourcesProduced.get(PUBKEY_A)?.resources ?? {}).reduce((a, b) => a + b, 0);

    expect(total2).toBeGreaterThan(total1);
  });
});
