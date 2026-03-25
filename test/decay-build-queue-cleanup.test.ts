/**
 * Tests for build queue cleanup on decay (session 18 bug fix).
 *
 * When decay destroys all structures on a node and unclaims it, any
 * orphaned build queue entries for that node must be removed. Otherwise
 * a new player who claims the node can't build because the queue says
 * "Build already in progress".
 */

import { describe, it, expect } from 'vitest';
import { SectorManager } from '../src/host/sector-manager.js';
import { TickProcessor } from '../src/host/tick-processor.js';
import type { PlayerState, SectorState, StructureType } from '../src/shared/types.js';
import { DECAY_THRESHOLD } from '../src/shared/constants.js';

const PUBKEY_A = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);
const SEED = 'test-seed-decay';

function makeSector(): SectorState {
  return {
    coords: { x: 0, y: 0 },
    nodes: [
      {
        nodeId: '0,0-node-0',
        resource: 'CRYSTAL',
        owner: PUBKEY_A,
        challengeType: 'hash-preimage',
        challengeDifficulty: 18,
        productionRate: 5,
        structures: [
          { type: 'extractor', level: 1, buildProgress: 100, health: 100, maxHealth: 100 },
        ],
      },
      {
        nodeId: '0,0-node-1',
        resource: 'ORE',
        owner: null,
        challengeType: 'hash-preimage',
        challengeDifficulty: 18,
        productionRate: 0,
        structures: [],
      },
    ],
    terrain: 'plains',
    adjacentSectors: [],
    activeEvent: null,
  };
}

function makePlayer(pubkey: string, tick: number, sectors: string[]): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: 'peer-' + pubkey.slice(0, 8),
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 25 },
    subscribedSectors: new Set(sectors),
    lastSeenTick: tick,
    joinedTick: 0,
    sectorsExplored: new Set(['0,0']),
    nodesOwned: new Set(),
  };
}

describe('decay cleans up orphaned build queue entries', () => {
  it('removes build queue entry when decay unclaims a node', () => {
    const sectors = new Map<string, SectorState>();
    const sector = makeSector();

    // Add an in-progress structure AND a completed one
    sector.nodes[0].structures = [
      { type: 'extractor', level: 1, buildProgress: 100, health: 0, maxHealth: 100 }, // Will be destroyed by decay
    ];
    sectors.set('0,0', sector);

    const sm = new SectorManager(sectors, SEED, 50);

    // Manually put a build queue entry (simulating a build started then player left)
    sm.getBuildQueue().set('0,0-node-0', {
      nodeId: '0,0-node-0',
      sectorKey: '0,0',
      structureType: 'refinery' as StructureType,
      builderPubkey: PUBKEY_A,
      ticksRemaining: 3,
      resourceCost: { CRYSTAL: 20, ORE: 10, PLASMA: 0 },
    });

    expect(sm.getBuildQueue().has('0,0-node-0')).toBe(true);

    const players = new Map<string, PlayerState>();
    // Player is NOT present in the sector (absent)
    const player = makePlayer(PUBKEY_A, 0, ['1,1']); // subscribed to different sector
    players.set(PUBKEY_A, player);

    const processor = new TickProcessor(sm, players, SEED);
    // Run a tick far enough after lastSeenTick to trigger decay
    const currentTick = DECAY_THRESHOLD + 1;
    const result = processor.processTick(currentTick);

    // The node should be unclaimed
    expect(sector.nodes[0].owner).toBeNull();
    // The build queue should be cleaned up
    expect(sm.getBuildQueue().has('0,0-node-0')).toBe(false);
    // Decay event should be recorded
    expect(result.decayedNodes).toHaveLength(1);
    expect(result.decayedNodes[0].nodeId).toBe('0,0-node-0');
  });

  it('after cleanup, new player can build on the reclaimed node', () => {
    const sectors = new Map<string, SectorState>();
    const sector = makeSector();

    // Node with dead structure (will be unclaimed by decay)
    sector.nodes[0].structures = [
      { type: 'extractor', level: 1, buildProgress: 100, health: 0, maxHealth: 100 },
    ];
    sectors.set('0,0', sector);

    const sm = new SectorManager(sectors, SEED, 50);

    // Old build queue entry
    sm.getBuildQueue().set('0,0-node-0', {
      nodeId: '0,0-node-0',
      sectorKey: '0,0',
      structureType: 'refinery' as StructureType,
      builderPubkey: PUBKEY_A,
      ticksRemaining: 2,
      resourceCost: { CRYSTAL: 20, ORE: 10, PLASMA: 0 },
    });

    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, 0, ['1,1']));
    players.set(PUBKEY_B, makePlayer(PUBKEY_B, DECAY_THRESHOLD + 1, ['0,0']));

    const processor = new TickProcessor(sm, players, SEED);
    processor.processTick(DECAY_THRESHOLD + 1);

    // Node is now unclaimed
    expect(sector.nodes[0].owner).toBeNull();
    expect(sm.getBuildQueue().has('0,0-node-0')).toBe(false);

    // Player B claims the node (simulate)
    sector.nodes[0].owner = PUBKEY_B;
    sector.nodes[0].structures = [];

    // Player B should now be able to build
    const buildError = sm.startBuild('0,0-node-0', PUBKEY_B, 'extractor');
    expect(buildError).toBeNull(); // success!
    expect(sm.getBuildQueue().has('0,0-node-0')).toBe(true);
    expect(sm.getBuildQueue().get('0,0-node-0')!.builderPubkey).toBe(PUBKEY_B);
  });

  it('does not remove build queue for nodes that are NOT unclaimed', () => {
    const sectors = new Map<string, SectorState>();
    const sector = makeSector();

    // Node with a healthy structure (won't be fully decayed in one tick)
    sector.nodes[0].structures = [
      { type: 'extractor', level: 1, buildProgress: 100, health: 100, maxHealth: 100 },
    ];
    sectors.set('0,0', sector);

    const sm = new SectorManager(sectors, SEED, 50);

    // Build queue entry
    sm.getBuildQueue().set('0,0-node-0', {
      nodeId: '0,0-node-0',
      sectorKey: '0,0',
      structureType: 'refinery' as StructureType,
      builderPubkey: PUBKEY_A,
      ticksRemaining: 2,
      resourceCost: { CRYSTAL: 20, ORE: 10, PLASMA: 0 },
    });

    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, 0, ['1,1']));

    const processor = new TickProcessor(sm, players, SEED);
    processor.processTick(DECAY_THRESHOLD + 1);

    // Node should still be owned (structures have health > 0 after one decay tick)
    expect(sector.nodes[0].owner).toBe(PUBKEY_A);
    // Build queue should still exist
    expect(sm.getBuildQueue().has('0,0-node-0')).toBe(true);
  });

  it('handles multiple nodes decaying simultaneously', () => {
    const sectors = new Map<string, SectorState>();
    const sector: SectorState = {
      coords: { x: 0, y: 0 },
      nodes: [
        {
          nodeId: '0,0-node-0',
          resource: 'CRYSTAL',
          owner: PUBKEY_A,
          challengeType: 'hash-preimage',
          challengeDifficulty: 18,
          productionRate: 5,
          structures: [{ type: 'extractor', level: 1, buildProgress: 100, health: 0, maxHealth: 100 }],
        },
        {
          nodeId: '0,0-node-1',
          resource: 'ORE',
          owner: PUBKEY_A,
          challengeType: 'hash-preimage',
          challengeDifficulty: 18,
          productionRate: 3,
          structures: [{ type: 'extractor', level: 1, buildProgress: 100, health: 0, maxHealth: 100 }],
        },
      ],
      terrain: 'plains',
      adjacentSectors: [],
      activeEvent: null,
    };
    sectors.set('0,0', sector);

    const sm = new SectorManager(sectors, SEED, 50);

    // Queue entries for both nodes
    sm.getBuildQueue().set('0,0-node-0', {
      nodeId: '0,0-node-0', sectorKey: '0,0', structureType: 'refinery' as StructureType,
      builderPubkey: PUBKEY_A, ticksRemaining: 2, resourceCost: { CRYSTAL: 0, ORE: 0, PLASMA: 0 },
    });
    sm.getBuildQueue().set('0,0-node-1', {
      nodeId: '0,0-node-1', sectorKey: '0,0', structureType: 'wall' as StructureType,
      builderPubkey: PUBKEY_A, ticksRemaining: 1, resourceCost: { CRYSTAL: 0, ORE: 0, PLASMA: 0 },
    });

    const players = new Map<string, PlayerState>();
    players.set(PUBKEY_A, makePlayer(PUBKEY_A, 0, ['1,1']));

    const processor = new TickProcessor(sm, players, SEED);
    processor.processTick(DECAY_THRESHOLD + 1);

    // Both nodes unclaimed
    expect(sector.nodes[0].owner).toBeNull();
    expect(sector.nodes[1].owner).toBeNull();
    // Both queue entries removed
    expect(sm.getBuildQueue().size).toBe(0);
  });
});
