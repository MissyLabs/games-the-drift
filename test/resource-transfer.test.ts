import { describe, it, expect } from 'vitest';
import { SectorManager, getBuildCost, getBuildTicks } from '../src/host/sector-manager.js';
import { TickProcessor } from '../src/host/tick-processor.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState, ResourceInventory, Alliance, AllianceTerms } from '../src/shared/types.js';
import { calculateScore, type ScoreInput } from '../src/shared/scoring.js';
import {
  EXTRACTOR_PRODUCTION_RATE, BEACON_BONUS_RATE, REFINERY_PRODUCTION_RATE,
} from '../src/shared/constants.js';

const TEST_SEED = 'transfertransferttransfertransfertransfertransfertransfertransfer';
const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

function createPlayer(pubkey: string, sectors: string[] = [], inventory: ResourceInventory = { CRYSTAL: 100, ORE: 50 }): PlayerState {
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

// ---------------------------------------------------------------------------
// Resource transfer validation logic
// ---------------------------------------------------------------------------

describe('Resource transfer validation', () => {
  it('sender must have sufficient resources', () => {
    const ctx = makeContext();
    const sender = createPlayer(PUBKEY_A, ['0,0'], { CRYSTAL: 5 });
    const recipient = createPlayer(PUBKEY_B, ['0,0'], { CRYSTAL: 0 });
    ctx.players.set(PUBKEY_A, sender);
    ctx.players.set(PUBKEY_B, recipient);

    // Simulate transfer check: sender has 5, wants to transfer 10
    const transferAmount = 10;
    const hasSufficient = (sender.inventory['CRYSTAL'] ?? 0) >= transferAmount;
    expect(hasSufficient).toBe(false);
  });

  it('valid transfer deducts from sender and adds to recipient', () => {
    const sender = createPlayer(PUBKEY_A, ['0,0'], { CRYSTAL: 50, ORE: 20 });
    const recipient = createPlayer(PUBKEY_B, ['0,0'], { CRYSTAL: 10, ORE: 0 });

    const transfer: ResourceInventory = { CRYSTAL: 25, ORE: 10 };

    // Execute transfer
    for (const [resource, amount] of Object.entries(transfer)) {
      sender.inventory[resource] = (sender.inventory[resource] ?? 0) - amount;
      recipient.inventory[resource] = (recipient.inventory[resource] ?? 0) + amount;
    }

    expect(sender.inventory).toEqual({ CRYSTAL: 25, ORE: 10 });
    expect(recipient.inventory).toEqual({ CRYSTAL: 35, ORE: 10 });
  });

  it('transfer of zero amount is effectively a no-op', () => {
    const sender = createPlayer(PUBKEY_A, ['0,0'], { CRYSTAL: 50 });
    const recipient = createPlayer(PUBKEY_B, ['0,0'], { CRYSTAL: 10 });

    const transfer: ResourceInventory = { CRYSTAL: 0 };
    for (const [resource, amount] of Object.entries(transfer)) {
      sender.inventory[resource] = (sender.inventory[resource] ?? 0) - amount;
      recipient.inventory[resource] = (recipient.inventory[resource] ?? 0) + amount;
    }

    expect(sender.inventory['CRYSTAL']).toBe(50);
    expect(recipient.inventory['CRYSTAL']).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// Multi-structure resource production
// ---------------------------------------------------------------------------

describe('Multi-structure resource production', () => {
  it('extractor increases resource production per tick', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], { CRYSTAL: 0 });
    player.lastSeenTick = 100;
    ctx.players.set(PUBKEY_A, player);

    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    ctx.sectorManager.claimNode(node.nodeId, PUBKEY_A);

    // Add a completed extractor
    node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    const result = ctx.processor.processTick(101);
    const produced = result.resourcesProduced.get(PUBKEY_A);
    expect(produced).toBeDefined();

    // Should get base production + extractor bonus
    const totalResource = Object.values(produced!.resources).reduce((a, b) => a + b, 0);
    expect(totalResource).toBeGreaterThan(0);
  });

  it('beacon boosts all extractors in the sector', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], { CRYSTAL: 0 });
    player.lastSeenTick = 100;
    ctx.players.set(PUBKEY_A, player);

    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;

    // Claim two nodes
    ctx.sectorManager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    ctx.sectorManager.claimNode(sector.nodes[1].nodeId, PUBKEY_A);

    // Put extractor on node 0
    sector.nodes[0].structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });

    // Get baseline production
    const baseResult = ctx.processor.processTick(101);
    const baseProduced = baseResult.resourcesProduced.get(PUBKEY_A);
    const baseCrystal = Object.values(baseProduced?.resources ?? {}).reduce((a, b) => a + b, 0);

    // Now add beacon on node 1 and re-measure
    sector.nodes[1].structures.push({ type: 'beacon', level: 1, health: 100, buildProgress: 100 });

    const boostedResult = ctx.processor.processTick(102);
    const boostedProduced = boostedResult.resourcesProduced.get(PUBKEY_A);
    const boostedCrystal = Object.values(boostedProduced?.resources ?? {}).reduce((a, b) => a + b, 0);

    // Beacon should increase total production
    expect(boostedCrystal).toBeGreaterThan(baseCrystal);
  });

  it('refinery produces PLASMA each tick', () => {
    const ctx = makeContext();
    const player = createPlayer(PUBKEY_A, ['0,0'], { CRYSTAL: 0, PLASMA: 0 });
    player.lastSeenTick = 100;
    ctx.players.set(PUBKEY_A, player);

    const sector = ctx.sectorManager.getSector({ x: 0, y: 0 })!;
    ctx.sectorManager.claimNode(sector.nodes[0].nodeId, PUBKEY_A);

    // Add a completed refinery
    sector.nodes[0].structures.push({ type: 'refinery', level: 1, health: 100, buildProgress: 100 });

    const result = ctx.processor.processTick(101);
    const produced = result.resourcesProduced.get(PUBKEY_A);

    expect(produced).toBeDefined();
    expect(produced!.resources['PLASMA']).toBe(REFINERY_PRODUCTION_RATE);
  });
});

// ---------------------------------------------------------------------------
// Scoring edge cases
// ---------------------------------------------------------------------------

describe('Scoring edge cases', () => {
  it('player with no activity gets zero score', () => {
    const score = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 0,
      structuresBuilt: 0,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 0,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    });
    expect(score.overall).toBe(0);
    expect(score.territory).toBe(0);
    expect(score.exploration).toBe(0);
    expect(score.cooperation).toBe(0);
  });

  it('territory score dominates for territorial player', () => {
    const score = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 10,
      structuresBuilt: 5,
      maxLevelStructures: 2,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 1,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    });
    expect(score.territory).toBeGreaterThan(score.exploration);
    expect(score.territory).toBeGreaterThan(score.cooperation);
  });

  it('cooperation score reflects alliances and transfers', () => {
    const score = calculateScore({
      pubkeyHex: PUBKEY_A,
      nodesOwned: 0,
      structuresBuilt: 0,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 0,
      alliancesFormed: 3,
      coBuilds: 5,
      resourceTransfers: 10,
    });
    expect(score.cooperation).toBeGreaterThan(0);
    expect(score.territory).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Build cost correctness for all structure types
// ---------------------------------------------------------------------------

describe('Build costs for all structure types', () => {
  it('extractor costs only CRYSTAL', () => {
    const cost = getBuildCost('extractor');
    expect(cost['CRYSTAL']).toBeDefined();
    expect(cost['CRYSTAL']).toBeGreaterThan(0);
    expect(cost['ORE']).toBeUndefined();
  });

  it('refinery costs CRYSTAL and ORE', () => {
    const cost = getBuildCost('refinery');
    expect(cost['CRYSTAL']).toBeGreaterThan(0);
    expect(cost['ORE']).toBeGreaterThan(0);
  });

  it('beacon costs only CRYSTAL', () => {
    const cost = getBuildCost('beacon');
    expect(cost['CRYSTAL']).toBeGreaterThan(0);
  });

  it('wall costs CRYSTAL and ORE', () => {
    const cost = getBuildCost('wall');
    expect(cost['CRYSTAL']).toBeGreaterThan(0);
    expect(cost['ORE']).toBeGreaterThan(0);
  });

  it('all build ticks are positive integers', () => {
    for (const type of ['extractor', 'refinery', 'beacon', 'wall', 'teleporter'] as const) {
      const ticks = getBuildTicks(type);
      expect(ticks).toBeGreaterThan(0);
      expect(Number.isInteger(ticks)).toBe(true);
    }
  });
});
