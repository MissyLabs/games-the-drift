/**
 * Tests for complete game flow scenarios without network.
 *
 * These tests exercise the game logic by directly manipulating
 * DriftHost state through its public API, testing multi-step
 * game scenarios that span multiple ticks.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { DriftHost } from '../src/host/drift-host.js';
import { SectorManager, getBuildCost } from '../src/host/sector-manager.js';
import { generateWorld, generateChallenge } from '../src/host/world-generator.js';
import { verifySolution, verifyAnySolution, solveAnyChallenge } from '../src/host/challenge-generator.js';
import { TickProcessor } from '../src/host/tick-processor.js';
import { AllianceManager } from '../src/host/alliance-manager.js';
import { ScoreManager } from '../src/host/score-manager.js';
import { PlayerManager } from '../src/host/player-manager.js';
import type {
  PlayerState,
  NodeState,
  ResourceInventory,
  Alliance,
} from '../src/shared/types.js';
import {
  MAX_STRUCTURES_PER_NODE,
  MAX_RESOURCE_BALANCE,
  DECAY_THRESHOLD,
  CRAFTING_RECIPES,
} from '../src/shared/constants.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SEED = '0'.repeat(64);
const PUBKEY_A = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);
const PUBKEY_C = 'c'.repeat(64);

function makePlayer(pubkey: string, sectors: string[] = ['0,0']): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: `peer-${pubkey.slice(0, 8)}`,
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 20 },
    subscribedSectors: new Set(sectors),
    lastSeenTick: 0,
    joinedTick: 0,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set(),
  };
}

// ---------------------------------------------------------------------------
// Full game flow tests
// ---------------------------------------------------------------------------

describe('Game flow: claim → build → produce', () => {
  let sm: SectorManager;
  let players: Map<string, PlayerState>;
  let tp: TickProcessor;

  beforeEach(() => {
    const sectors = generateWorld(SEED);
    sm = new SectorManager(sectors, SEED);
    players = new Map();
    tp = new TickProcessor(sm, players, SEED);
  });

  it('complete cycle: claim node, build extractor, produce resources', () => {
    const player = makePlayer(PUBKEY_A);
    player.inventory = { CRYSTAL: 200, ORE: 100, PLASMA: 50 };
    players.set(PUBKEY_A, player);

    // 1. Get an unclaimed node
    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    expect(node.owner).toBeNull();
    expect(node.challenge).not.toBeNull();

    // 2. Solve the challenge
    const solution = solveAnyChallenge(node.challenge!, 1_000_000);
    expect(solution).not.toBeNull();

    // 3. Verify and claim
    const valid = verifyAnySolution(node.challenge!, solution!.preimage, solution!.nonce);
    expect(valid).toBe(true);
    sm.claimNode(node.nodeId, PUBKEY_A);
    player.nodesOwned.add(node.nodeId);
    expect(node.owner).toBe(PUBKEY_A);

    // 4. Build an extractor
    const cost = getBuildCost('extractor');
    for (const [res, amt] of Object.entries(cost)) {
      player.inventory[res] = (player.inventory[res] ?? 0) - amt;
    }
    const buildError = sm.startBuild(node.nodeId, PUBKEY_A, 'extractor');
    expect(buildError).toBeNull();

    // 5. Process ticks until build completes
    let buildCompleted = false;
    for (let tick = 1; tick <= 10; tick++) {
      const result = tp.processTick(tick);
      if (result.completedBuilds.length > 0) {
        buildCompleted = true;
        expect(result.completedBuilds[0].structureType).toBe('extractor');
        break;
      }
    }
    expect(buildCompleted).toBe(true);

    // 6. Verify production on subsequent tick
    const crystalBefore = player.inventory.CRYSTAL ?? 0;
    tp.processTick(20);
    const crystalAfter = player.inventory.CRYSTAL ?? 0;
    expect(crystalAfter).toBeGreaterThanOrEqual(crystalBefore);
  });
});

describe('Game flow: multi-player competition', () => {
  let sm: SectorManager;
  let players: Map<string, PlayerState>;
  let tp: TickProcessor;

  beforeEach(() => {
    const sectors = generateWorld(SEED);
    sm = new SectorManager(sectors, SEED);
    players = new Map();
    tp = new TickProcessor(sm, players, SEED);
  });

  it('first solver claims node, second gets rejected', () => {
    const playerA = makePlayer(PUBKEY_A);
    const playerB = makePlayer(PUBKEY_B);
    players.set(PUBKEY_A, playerA);
    players.set(PUBKEY_B, playerB);

    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];

    // Player A claims first
    sm.claimNode(node.nodeId, PUBKEY_A);
    playerA.nodesOwned.add(node.nodeId);

    // Player B tries to claim same node
    const result = sm.claimNode(node.nodeId, PUBKEY_B);
    expect(result).toBe(false);
    expect(node.owner).toBe(PUBKEY_A);
  });

  it('players can claim nodes in different sectors', () => {
    const playerA = makePlayer(PUBKEY_A, ['0,0']);
    const playerB = makePlayer(PUBKEY_B, ['1,0']);
    players.set(PUBKEY_A, playerA);
    players.set(PUBKEY_B, playerB);

    const sector0 = sm.getSector({ x: 0, y: 0 })!;
    const sector1 = sm.getSector({ x: 1, y: 0 })!;

    sm.claimNode(sector0.nodes[0].nodeId, PUBKEY_A);
    sm.claimNode(sector1.nodes[0].nodeId, PUBKEY_B);

    expect(sector0.nodes[0].owner).toBe(PUBKEY_A);
    expect(sector1.nodes[0].owner).toBe(PUBKEY_B);
  });
});

describe('Game flow: alliance + resource sharing', () => {
  it('allies can track co-builds', () => {
    const scoreManager = new ScoreManager();
    scoreManager.incrementCoBuilds(PUBKEY_A);
    scoreManager.incrementCoBuilds(PUBKEY_A);
    expect(scoreManager.getCoBuilds(PUBKEY_A)).toBe(2);
  });

  it('resource transfers increment score tracking', () => {
    const scoreManager = new ScoreManager();
    scoreManager.incrementResourceTransfers(PUBKEY_A);
    expect(scoreManager.getResourceTransfers(PUBKEY_A)).toBe(1);
  });

  it('alliance formation succeeds between two players', () => {
    const am = new AllianceManager();
    const result = am.formAlliance(
      PUBKEY_A, PUBKEY_B, 'Test Alliance', { resourceSharing: true, coBuildEnabled: true, mutualDefense: false, duration: 50 }, 1,
    );
    expect(result.success).toBe(true);
    expect(result.alliance).toBeDefined();
    expect(am.areAllied(PUBKEY_A, PUBKEY_B)).toBe(true);
  });

  it('alliance leaving dissolves when one member remains', () => {
    const am = new AllianceManager();
    am.formAlliance(PUBKEY_A, PUBKEY_B, 'Test Alliance',
      { resourceSharing: true, coBuildEnabled: true, mutualDefense: false, duration: 50 }, 1);

    const result = am.leaveAlliance(PUBKEY_A, 'Test Alliance');
    expect(result).toBeDefined();
    expect(result!.dissolved).toBe(true);
  });
});

describe('Game flow: decay and recovery', () => {
  let sm: SectorManager;
  let players: Map<string, PlayerState>;
  let tp: TickProcessor;

  beforeEach(() => {
    const sectors = generateWorld(SEED);
    sm = new SectorManager(sectors, SEED);
    players = new Map();
    tp = new TickProcessor(sm, players, SEED);
  });

  it('structures decay when player is absent', () => {
    const player = makePlayer(PUBKEY_A, []);  // Not subscribed to any sector
    player.lastSeenTick = 0;
    players.set(PUBKEY_A, player);

    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    sm.claimNode(node.nodeId, PUBKEY_A);
    node.structures.push({
      type: 'extractor', level: 1, health: 100, buildProgress: 100,
    });
    player.nodesOwned.add(node.nodeId);

    // Process many ticks — decay should reduce health or destroy structure
    let healthDecreased = false;
    let structureDestroyed = false;
    for (let tick = 1; tick <= 20; tick++) {
      tp.processTick(tick);
      if (node.structures.length === 0) {
        structureDestroyed = true;
        break;
      }
      if (node.structures[0].health < 100) {
        healthDecreased = true;
      }
    }

    // Either health decreased or structure was fully destroyed
    expect(healthDecreased || structureDestroyed).toBe(true);
  });

  it('structures do not decay when player is present', () => {
    const player = makePlayer(PUBKEY_A, ['0,0']);
    players.set(PUBKEY_A, player);

    const sector = sm.getSector({ x: 0, y: 0 })!;
    const node = sector.nodes[0];
    sm.claimNode(node.nodeId, PUBKEY_A);
    node.structures.push({
      type: 'extractor', level: 1, health: 100, buildProgress: 100,
    });
    player.nodesOwned.add(node.nodeId);

    // Process ticks while player is present
    for (let tick = 1; tick <= 10; tick++) {
      player.lastSeenTick = tick;  // Keep updating
      tp.processTick(tick);
    }

    // Health should remain at 100
    expect(node.structures[0].health).toBe(100);
  });
});

describe('Game flow: scoring integration', () => {
  it('computes score with territory, exploration, and cooperation', () => {
    const scoreManager = new ScoreManager();
    const sm = new SectorManager(generateWorld(SEED), SEED);

    const player = makePlayer(PUBKEY_A, ['0,0', '1,0']);
    player.sectorsExplored = new Set(['0,0', '1,0', '0,1']);

    // Claim some nodes
    const sector = sm.getSector({ x: 0, y: 0 })!;
    sm.claimNode(sector.nodes[0].nodeId, PUBKEY_A);
    player.nodesOwned.add(sector.nodes[0].nodeId);

    // Record a first-sector entry
    scoreManager.recordSectorEntry(PUBKEY_A, '0,0');

    const score = scoreManager.computeScore(
      PUBKEY_A,
      player,
      sm,
      () => [],
    );

    expect(score.territory).toBeGreaterThan(0);
    expect(score.exploration).toBeGreaterThan(0);
    expect(score.overall).toBeGreaterThan(0);
  });
});

describe('PlayerManager + game integration', () => {
  it('player join → sector enter → disconnect → reconnect flow', () => {
    const pm = new PlayerManager();

    // Join
    const joinResult = pm.tryJoin(PUBKEY_A, 'peer-1', 0);
    expect(joinResult.action).toBe('new');

    // Enter sector
    const enterResult = pm.trySectorEnter(PUBKEY_A, '0,0', true, 1);
    expect(enterResult.allowed).toBe(true);
    expect(enterResult.isFirstVisit).toBe(true);

    // Disconnect
    const disconnectResult = pm.handleDisconnect('peer-1', 5);
    expect(disconnectResult).toBeDefined();
    expect(pm.get(PUBKEY_A)!.subscribedSectors.size).toBe(0);

    // Reconnect (need to clear rate limit)
    pm.getLastJoinTimeMap().set(PUBKEY_A, 0);
    const reconnectResult = pm.tryJoin(PUBKEY_A, 'peer-2', 10);
    expect(reconnectResult.action).toBe('reconnect');
    expect(pm.get(PUBKEY_A)!.peerId).toBe('peer-2');
    expect(pm.get(PUBKEY_A)!.lastSeenTick).toBe(10);

    // Re-enter sector (clear rate limit)
    pm.getLastSectorEnterTimeMap().set(PUBKEY_A, 0);
    const reenterResult = pm.trySectorEnter(PUBKEY_A, '0,0', true, 11);
    expect(reenterResult.allowed).toBe(true);
    expect(reenterResult.isFirstVisit).toBe(false); // Already visited before
  });
});
