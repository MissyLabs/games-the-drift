/**
 * Tests for resource balance caps and overflow protection.
 */

import { describe, it, expect } from 'vitest';
import { TickProcessor } from '../src/host/tick-processor.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import { MAX_RESOURCE_BALANCE } from '../src/shared/constants.js';
import type { PlayerState, SectorState } from '../src/shared/types.js';

const SEED = 'b'.repeat(64);

function makePlayer(pubkey: string, inventory: Record<string, number> = {}): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: `peer-${pubkey}`,
    inventory: { CRYSTAL: 0, ORE: 0, PLASMA: 0, ...inventory },
    subscribedSectors: new Set(['0,0']),
    lastSeenTick: 0,
    joinedTick: 0,
    sectorsExplored: new Set(['0,0']),
    nodesOwned: new Set(),
  };
}

describe('resource balance caps', () => {
  it('caps resource production at MAX_RESOURCE_BALANCE', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);
    const players = new Map<string, PlayerState>();

    // Create a player at near-max balance
    const player = makePlayer('player1', { CRYSTAL: MAX_RESOURCE_BALANCE - 1 });
    players.set('player1', player);

    // Give the player a node with high production
    const sector = sm.getSector({ x: 0, y: 0 })!;
    sector.nodes[0].owner = 'player1';
    sector.nodes[0].resource = 'CRYSTAL';
    sector.nodes[0].productionRate = 100; // Will overflow without cap
    player.nodesOwned.add(sector.nodes[0].nodeId);

    const tp = new TickProcessor(sm, players, SEED);
    tp.processTick(1);

    // Should be capped, not overflow
    expect(player.inventory.CRYSTAL).toBeLessThanOrEqual(MAX_RESOURCE_BALANCE);
    expect(player.inventory.CRYSTAL).toBe(MAX_RESOURCE_BALANCE);
  });

  it('allows normal production when below cap', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);
    const players = new Map<string, PlayerState>();

    const player = makePlayer('player1', { CRYSTAL: 100 });
    players.set('player1', player);

    const sector = sm.getSector({ x: 0, y: 0 })!;
    sector.nodes[0].owner = 'player1';
    sector.nodes[0].resource = 'CRYSTAL';
    sector.nodes[0].productionRate = 5;
    player.nodesOwned.add(sector.nodes[0].nodeId);

    const tp = new TickProcessor(sm, players, SEED);
    tp.processTick(1);

    // 100 + 5 = 105, well below cap
    expect(player.inventory.CRYSTAL).toBe(105);
  });

  it('caps crafting output at MAX_RESOURCE_BALANCE', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);
    const players = new Map<string, PlayerState>();

    // Player with near-max CRYSTAL and enough ORE to craft
    const player = makePlayer('player1', {
      CRYSTAL: MAX_RESOURCE_BALANCE - 1,
      ORE: 100,
    });
    players.set('player1', player);

    // Give the player a node with a refinery
    const sector = sm.getSector({ x: 0, y: 0 })!;
    sector.nodes[0].owner = 'player1';
    sector.nodes[0].structures = [{
      type: 'refinery',
      level: 1,
      health: 100,
      buildProgress: 100,
    }];
    player.nodesOwned.add(sector.nodes[0].nodeId);

    const tp = new TickProcessor(sm, players, SEED);

    // Start smelt-ore craft (5 ORE → 3 CRYSTAL)
    const err = tp.startCraft('smelt-ore', sector.nodes[0].nodeId, '0,0', 'player1');
    expect(err).toBeNull();

    // Process enough ticks to complete
    tp.processTick(1);
    tp.processTick(2);

    // CRYSTAL should be capped
    expect(player.inventory.CRYSTAL).toBeLessThanOrEqual(MAX_RESOURCE_BALANCE);
  });

  it('MAX_RESOURCE_BALANCE constant is a reasonable value', () => {
    expect(MAX_RESOURCE_BALANCE).toBe(10_000);
    expect(MAX_RESOURCE_BALANCE).toBeGreaterThan(0);
  });
});
