/**
 * Tests for ally tending mechanic: allied bots in the same sector
 * can "tend" structures for offline allies, pausing decay.
 *
 * Per PLAN.md: "Allied bots in the same sector can 'tend' structures
 * owned by offline allies, pausing decay."
 */

import { describe, it, expect } from 'vitest';
import { TickProcessor } from '../src/host/tick-processor.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState, Alliance } from '../src/shared/types.js';
import { DECAY_THRESHOLD, DECAY_HEALTH_PER_TICK } from '../src/shared/constants.js';

const SEED = 'allytend'.repeat(8);
const PUBKEY_A = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);
const PUBKEY_C = 'c'.repeat(64);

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

function makeContext() {
  const sectors = generateWorld(SEED);
  const sm = new SectorManager(sectors, SEED);
  const players = new Map<string, PlayerState>();
  const alliances = new Map<string, Alliance>();
  const tp = new TickProcessor(sm, players, SEED);
  tp.setAlliances(alliances);
  return { sm, players, alliances, tp };
}

function claimAndBuild(ctx: ReturnType<typeof makeContext>, pubkey: string) {
  const sector = ctx.sm.getSector({ x: 0, y: 0 })!;
  const node = sector.nodes[0];
  ctx.sm.claimNode(node.nodeId, pubkey);
  node.structures.push({ type: 'extractor', level: 1, health: 100, buildProgress: 100 });
  ctx.players.get(pubkey)!.nodesOwned.add(node.nodeId);
  return node.nodeId;
}

describe('ally tending', () => {
  it('offline player structures decay normally without ally present', () => {
    const ctx = makeContext();
    // Player A owns a structure but is offline (no subscribed sectors)
    ctx.players.set(PUBKEY_A, createPlayer(PUBKEY_A, [], 0));
    const nodeId = claimAndBuild(ctx, PUBKEY_A);

    // Run ticks past decay threshold
    for (let tick = 1; tick <= DECAY_THRESHOLD + 2; tick++) {
      ctx.tp.processTick(tick);
    }

    // Structure should have taken decay damage
    const found = ctx.sm.findNode(nodeId);
    if (found) {
      const struct = found.node.structures.find(s => s.buildProgress >= 100);
      if (struct) {
        expect(struct.health).toBeLessThan(100);
      }
    }
  });

  it('ally present in sector pauses decay for offline player', () => {
    const ctx = makeContext();
    // Player A owns a structure but is offline
    ctx.players.set(PUBKEY_A, createPlayer(PUBKEY_A, [], 0));
    // Player B is in the sector and allied with A
    ctx.players.set(PUBKEY_B, createPlayer(PUBKEY_B, ['0,0'], 100));

    const alliance: Alliance = {
      id: 'alliance-1',
      name: 'Protectors',
      members: [PUBKEY_A, PUBKEY_B],
      terms: { resourceSharing: true, duration: 0 },
      formedAtTick: 0,
      expiresAtTick: 0,
    };
    ctx.alliances.set(alliance.id, alliance);

    const nodeId = claimAndBuild(ctx, PUBKEY_A);

    // Run ticks past decay threshold
    for (let tick = 1; tick <= DECAY_THRESHOLD + 3; tick++) {
      ctx.tp.processTick(tick);
    }

    // Structure should still be at full health (ally is tending)
    const found = ctx.sm.findNode(nodeId)!;
    const struct = found.node.structures.find(s => s.buildProgress >= 100);
    expect(struct).toBeDefined();
    expect(struct!.health).toBe(100);
  });

  it('non-allied player in sector does not pause decay', () => {
    const ctx = makeContext();
    ctx.players.set(PUBKEY_A, createPlayer(PUBKEY_A, [], 0));
    ctx.players.set(PUBKEY_B, createPlayer(PUBKEY_B, ['0,0'], 100));
    // No alliance between A and B

    const nodeId = claimAndBuild(ctx, PUBKEY_A);

    for (let tick = 1; tick <= DECAY_THRESHOLD + 2; tick++) {
      ctx.tp.processTick(tick);
    }

    const found = ctx.sm.findNode(nodeId);
    if (found) {
      const struct = found.node.structures.find(s => s.buildProgress >= 100);
      if (struct) {
        expect(struct.health).toBeLessThan(100);
      }
    }
  });

  it('ally in different sector does not pause decay', () => {
    const ctx = makeContext();
    ctx.players.set(PUBKEY_A, createPlayer(PUBKEY_A, [], 0));
    // Player B is allied but in a different sector
    ctx.players.set(PUBKEY_B, createPlayer(PUBKEY_B, ['1,1'], 100));

    const alliance: Alliance = {
      id: 'alliance-2',
      name: 'Distant Pact',
      members: [PUBKEY_A, PUBKEY_B],
      terms: { resourceSharing: true, duration: 0 },
      formedAtTick: 0,
      expiresAtTick: 0,
    };
    ctx.alliances.set(alliance.id, alliance);

    const nodeId = claimAndBuild(ctx, PUBKEY_A);

    for (let tick = 1; tick <= DECAY_THRESHOLD + 2; tick++) {
      ctx.tp.processTick(tick);
    }

    const found = ctx.sm.findNode(nodeId);
    if (found) {
      const struct = found.node.structures.find(s => s.buildProgress >= 100);
      if (struct) {
        expect(struct.health).toBeLessThan(100);
      }
    }
  });

  it('tending resumes decay when ally also leaves', () => {
    const ctx = makeContext();
    ctx.players.set(PUBKEY_A, createPlayer(PUBKEY_A, [], 0));
    ctx.players.set(PUBKEY_B, createPlayer(PUBKEY_B, ['0,0'], 100));

    const alliance: Alliance = {
      id: 'alliance-3',
      name: 'Temporary Guards',
      members: [PUBKEY_A, PUBKEY_B],
      terms: { resourceSharing: true, duration: 0 },
      formedAtTick: 0,
      expiresAtTick: 0,
    };
    ctx.alliances.set(alliance.id, alliance);

    const nodeId = claimAndBuild(ctx, PUBKEY_A);

    // First few ticks: ally is tending, no decay
    for (let tick = 1; tick <= DECAY_THRESHOLD + 1; tick++) {
      ctx.tp.processTick(tick);
    }

    const found1 = ctx.sm.findNode(nodeId)!;
    const struct1 = found1.node.structures.find(s => s.buildProgress >= 100);
    expect(struct1!.health).toBe(100); // Still healthy

    // Ally leaves the sector
    ctx.players.get(PUBKEY_B)!.subscribedSectors.clear();

    // More ticks: now decay should start
    for (let tick = DECAY_THRESHOLD + 2; tick <= 2 * DECAY_THRESHOLD + 3; tick++) {
      ctx.tp.processTick(tick);
    }

    const found2 = ctx.sm.findNode(nodeId);
    if (found2) {
      const struct2 = found2.node.structures.find(s => s.buildProgress >= 100);
      if (struct2) {
        expect(struct2.health).toBeLessThan(100);
      }
    }
  });
});
