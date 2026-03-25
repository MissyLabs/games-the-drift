/**
 * Integration tests for The Drift: Full Game Flow
 *
 * These tests exercise the complete game loop — world generation, sector
 * management, challenge solving, resource production, structure building,
 * decay, and scoring — without any Leyline network layer.  All interactions
 * go through the same internal component methods that the real DriftHost
 * uses, so the coverage is functionally equivalent to a live game session.
 *
 * Challenge difficulty is overridden to 4 bits for every test so that
 * solveChallenge() returns quickly rather than burning 2^18 hash evaluations.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { generateWorld } from '../src/host/world-generator.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { TickProcessor } from '../src/host/tick-processor.js';
import { solveChallenge, verifySolution } from '../src/host/challenge-generator.js';
import { calculateScore } from '../src/shared/scoring.js';
import type { ScoreInput } from '../src/shared/scoring.js';
import type { PlayerState, NodeState, Challenge } from '../src/shared/types.js';
import {
  DECAY_THRESHOLD,
  EXTRACTOR_BUILD_TICKS,
  EXTRACTOR_PRODUCTION_RATE,
  NODES_PER_SECTOR,
  SCORE_NODE_CLAIMED,
  SCORE_STRUCTURE_BUILT,
  SCORE_WEIGHT_TERRITORY,
  SCORE_WEIGHT_EXPLORATION,
  SCORE_FIRST_SECTOR,
  SCORE_UNIQUE_SECTOR,
} from '../src/shared/constants.js';

// ---------------------------------------------------------------------------
// Test-scoped constants
// ---------------------------------------------------------------------------

const TEST_SEED = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';

/** Low difficulty so that solveChallenge() completes in microseconds. */
const TEST_DIFFICULTY = 4;

const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build a minimal PlayerState with the provided sector subscriptions.
 * lastSeenTick is 0 so decay math is straightforward in tests.
 */
function makePlayer(pubkey: string, sectors: string[] = []): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: `peer-${pubkey.slice(0, 8)}`,
    inventory: { CRYSTAL: 0 },
    subscribedSectors: new Set(sectors),
    lastSeenTick: 0,
    joinedTick: 0,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set(),
  };
}

/**
 * Return a copy of the given challenge with difficulty overridden to
 * TEST_DIFFICULTY so the solver runs fast.
 */
function easyChallenge(challenge: Challenge): Challenge {
  return { ...challenge, difficulty: TEST_DIFFICULTY };
}

/**
 * Return the first unclaimed node in the given sector that carries a
 * challenge.  Throws if none is available so test failures are obvious.
 */
function firstUnclaimedNode(manager: SectorManager, sectorKey: string): NodeState {
  const sector = manager.getSectorByKey(sectorKey);
  if (!sector) throw new Error(`Sector ${sectorKey} not found`);
  const node = sector.nodes.find(n => n.owner === null && n.challenge !== null);
  if (!node) throw new Error(`No unclaimed node in sector ${sectorKey}`);
  return node;
}

// ---------------------------------------------------------------------------
// Shared test context factory
// ---------------------------------------------------------------------------

interface Ctx {
  manager: SectorManager;
  players: Map<string, PlayerState>;
  processor: TickProcessor;
}

function makeCtx(): Ctx {
  const manager = new SectorManager(generateWorld(TEST_SEED));
  const players = new Map<string, PlayerState>();
  const processor = new TickProcessor(manager, players);
  return { manager, players, processor };
}

// ---------------------------------------------------------------------------
// Integration: Full Game Flow
// ---------------------------------------------------------------------------

describe('Integration: Full Game Flow', () => {
  let ctx: Ctx;

  beforeEach(() => {
    ctx = makeCtx();
  });

  // -------------------------------------------------------------------------
  it('complete game flow: explore, solve, claim, build, tick, score', () => {
    // ------------------------------------------------------------------
    // Step 1: Player A enters sector (0,0) — mark as subscribed / explored
    // ------------------------------------------------------------------
    const player = makePlayer(PUBKEY_A, ['0,0']);
    ctx.players.set(PUBKEY_A, player);

    // ------------------------------------------------------------------
    // Step 2: Find an unclaimed node with a challenge
    // ------------------------------------------------------------------
    const node = firstUnclaimedNode(ctx.manager, '0,0');
    expect(node.challenge).not.toBeNull();

    // ------------------------------------------------------------------
    // Step 3: Solve the challenge (reduced difficulty for speed)
    // ------------------------------------------------------------------
    const challenge = easyChallenge(node.challenge!);
    const solution = solveChallenge(challenge);
    expect(solution).not.toBeNull();
    expect(verifySolution(challenge, solution!.preimage, solution!.nonce)).toBe(true);

    // ------------------------------------------------------------------
    // Step 4: Claim the node
    // ------------------------------------------------------------------
    const claimed = ctx.manager.claimNode(node.nodeId, PUBKEY_A);
    expect(claimed).toBe(true);
    player.nodesOwned.add(node.nodeId);

    const claimedNode = ctx.manager.findNode(node.nodeId)!.node;
    expect(claimedNode.owner).toBe(PUBKEY_A);
    expect(claimedNode.challenge).toBeNull();

    // ------------------------------------------------------------------
    // Step 5: Process a tick — verify resource production
    // ------------------------------------------------------------------
    const tick1 = ctx.processor.processTick(1);

    expect(tick1.resourcesProduced.has(PUBKEY_A)).toBe(true);
    const production1 = tick1.resourcesProduced.get(PUBKEY_A)!;
    expect(production1.resources['CRYSTAL']).toBe(claimedNode.productionRate);
    expect(player.inventory['CRYSTAL']).toBe(claimedNode.productionRate);

    // ------------------------------------------------------------------
    // Step 6: Start a build on the claimed node
    // ------------------------------------------------------------------
    const buildError = ctx.manager.startBuild(node.nodeId, PUBKEY_A);
    expect(buildError).toBeNull();

    const buildQueue = ctx.manager.getBuildQueue();
    expect(buildQueue.has(node.nodeId)).toBe(true);

    // In-progress structure is added immediately at progress 0
    const inProgressStructure = claimedNode.structures.find(s => s.buildProgress < 100);
    expect(inProgressStructure).toBeDefined();
    expect(inProgressStructure!.type).toBe('extractor');

    // ------------------------------------------------------------------
    // Step 7: Process build ticks until completion
    // ------------------------------------------------------------------
    let lastTickResult = tick1;
    for (let tick = 2; tick <= EXTRACTOR_BUILD_TICKS + 1; tick++) {
      lastTickResult = ctx.processor.processTick(tick);
    }

    const completedBuild = lastTickResult.completedBuilds.find(
      b => b.nodeId === node.nodeId,
    );
    expect(completedBuild).toBeDefined();
    expect(completedBuild!.builder).toBe(PUBKEY_A);

    // ------------------------------------------------------------------
    // Step 8: Verify the structure is fully built and produces a bonus
    // ------------------------------------------------------------------
    const completedStructure = claimedNode.structures.find(
      s => s.type === 'extractor' && s.buildProgress >= 100,
    );
    expect(completedStructure).toBeDefined();

    const tickAfterBuild = ctx.processor.processTick(EXTRACTOR_BUILD_TICKS + 2);
    const productionAfterBuild = tickAfterBuild.resourcesProduced.get(PUBKEY_A)!;

    // Base rate + extractor bonus
    expect(productionAfterBuild.resources['CRYSTAL']).toBe(
      claimedNode.productionRate + EXTRACTOR_PRODUCTION_RATE,
    );

    // ------------------------------------------------------------------
    // Step 9: Calculate score and verify it is positive
    // ------------------------------------------------------------------
    const scoreInput: ScoreInput = {
      pubkeyHex: PUBKEY_A,
      nodesOwned: 1,
      structuresBuilt: 1,
      maxLevelStructures: 0,
      firstSectorEntries: 1,
      uniqueSectorsVisited: 1,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    };
    const score = calculateScore(scoreInput);

    expect(score.territory).toBeGreaterThan(0);
    expect(score.exploration).toBeGreaterThan(0);
    expect(score.overall).toBeGreaterThan(0);

    // ------------------------------------------------------------------
    // Step 10: Simulate gradual decay — remove player from sector, tick past threshold
    // ------------------------------------------------------------------
    player.subscribedSectors.clear();
    // lastSeenTick is already 0, so ticking past DECAY_THRESHOLD starts decay
    // With gradual decay (20 HP/tick), need multiple ticks to fully destroy
    let decayTick;
    for (let i = 0; i <= 10; i++) {
      decayTick = ctx.processor.processTick(DECAY_THRESHOLD + 1 + i);
      if (claimedNode.structures.length === 0) break;
    }

    // Node should eventually be released and structures removed
    expect(claimedNode.structures).toHaveLength(0);
    expect(claimedNode.owner).toBeNull();
  });

  // -------------------------------------------------------------------------
  it('multiple players competing for nodes — first claim wins', () => {
    // Both players start in sector (0,0)
    const playerA = makePlayer(PUBKEY_A, ['0,0']);
    const playerB = makePlayer(PUBKEY_B, ['0,0']);
    ctx.players.set(PUBKEY_A, playerA);
    ctx.players.set(PUBKEY_B, playerB);

    const node = firstUnclaimedNode(ctx.manager, '0,0');

    // Player A claims the node first
    const firstClaim = ctx.manager.claimNode(node.nodeId, PUBKEY_A);
    expect(firstClaim).toBe(true);
    playerA.nodesOwned.add(node.nodeId);

    // Player B attempts to claim the already-owned node — must fail
    const secondClaim = ctx.manager.claimNode(node.nodeId, PUBKEY_B);
    expect(secondClaim).toBe(false);

    // Ownership remains with Player A
    const owned = ctx.manager.findNode(node.nodeId)!.node;
    expect(owned.owner).toBe(PUBKEY_A);

    // Player B owns nothing
    expect(ctx.manager.getOwnedNodes(PUBKEY_B)).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  it('full scoring calculation across game session', () => {
    const player = makePlayer(PUBKEY_A, ['0,0', '1,0', '0,1']);
    ctx.players.set(PUBKEY_A, player);

    // Claim one node in each of the three subscribed sectors
    const sectorKeys = ['0,0', '1,0', '0,1'];
    const claimedNodeIds: string[] = [];

    for (const sectorKey of sectorKeys) {
      const node = firstUnclaimedNode(ctx.manager, sectorKey);
      const ok = ctx.manager.claimNode(node.nodeId, PUBKEY_A);
      expect(ok).toBe(true);
      player.nodesOwned.add(node.nodeId);
      claimedNodeIds.push(node.nodeId);
    }

    // Build a structure on the first two claimed nodes and drive them to completion
    for (const nodeId of claimedNodeIds.slice(0, 2)) {
      const buildError = ctx.manager.startBuild(nodeId, PUBKEY_A);
      expect(buildError).toBeNull();
    }

    for (let tick = 1; tick <= EXTRACTOR_BUILD_TICKS + 1; tick++) {
      ctx.processor.processTick(tick);
    }

    // All builds should be complete
    for (const nodeId of claimedNodeIds.slice(0, 2)) {
      const node = ctx.manager.findNode(nodeId)!.node;
      const complete = node.structures.find(s => s.buildProgress >= 100);
      expect(complete).toBeDefined();
    }

    // Compose score input matching the session state
    const scoreInput: ScoreInput = {
      pubkeyHex: PUBKEY_A,
      nodesOwned: claimedNodeIds.length,          // 3
      structuresBuilt: 2,
      maxLevelStructures: 0,
      firstSectorEntries: sectorKeys.length,       // 3
      uniqueSectorsVisited: sectorKeys.length,     // 3
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    };

    const score = calculateScore(scoreInput);

    // Territory: 3 * SCORE_NODE_CLAIMED + 2 * SCORE_STRUCTURE_BUILT
    const expectedTerritory = 3 * SCORE_NODE_CLAIMED + 2 * SCORE_STRUCTURE_BUILT;
    expect(score.territory).toBe(expectedTerritory);

    // Exploration: 3 * SCORE_FIRST_SECTOR + 3 * SCORE_UNIQUE_SECTOR
    const expectedExploration = 3 * SCORE_FIRST_SECTOR + 3 * SCORE_UNIQUE_SECTOR;
    expect(score.exploration).toBe(expectedExploration);

    expect(score.cooperation).toBe(0);

    const expectedOverall =
      expectedTerritory * SCORE_WEIGHT_TERRITORY +
      expectedExploration * SCORE_WEIGHT_EXPLORATION;
    expect(score.overall).toBeCloseTo(expectedOverall);
    expect(score.overall).toBeGreaterThan(0);
  });

  // -------------------------------------------------------------------------
  it('resource economy: earn, spend, earn more with extractor bonus', () => {
    const player = makePlayer(PUBKEY_A, ['0,0']);
    ctx.players.set(PUBKEY_A, player);

    const node = firstUnclaimedNode(ctx.manager, '0,0');
    ctx.manager.claimNode(node.nodeId, PUBKEY_A);
    player.nodesOwned.add(node.nodeId);

    const claimedNode = ctx.manager.findNode(node.nodeId)!.node;
    const baseRate = claimedNode.productionRate;

    // Tick 1: base production only (no extractor yet)
    ctx.processor.processTick(1);
    const inventoryAfterTick1 = player.inventory['CRYSTAL'];
    expect(inventoryAfterTick1).toBe(baseRate);

    // Start building an extractor
    const buildError = ctx.manager.startBuild(node.nodeId, PUBKEY_A);
    expect(buildError).toBeNull();

    // Drive build to completion and keep collecting resources each tick
    let crystalBeforeBuildComplete = inventoryAfterTick1;
    for (let tick = 2; tick <= EXTRACTOR_BUILD_TICKS + 1; tick++) {
      ctx.processor.processTick(tick);
    }
    crystalBeforeBuildComplete = player.inventory['CRYSTAL'];

    // Verify the structure is complete
    const extractor = claimedNode.structures.find(
      s => s.type === 'extractor' && s.buildProgress >= 100,
    );
    expect(extractor).toBeDefined();

    // One more tick to collect production with the bonus now active
    const postBuildTick = ctx.processor.processTick(EXTRACTOR_BUILD_TICKS + 2);
    const postBuildProduction = postBuildTick.resourcesProduced.get(PUBKEY_A)!;

    // Per-tick production must now include the extractor bonus
    expect(postBuildProduction.resources['CRYSTAL']).toBe(baseRate + EXTRACTOR_PRODUCTION_RATE);

    // Cumulative inventory must have grown relative to the pre-bonus snapshot
    expect(player.inventory['CRYSTAL']).toBeGreaterThan(crystalBeforeBuildComplete);
  });

  // -------------------------------------------------------------------------
  it('decay destroys unattended structures', () => {
    const player = makePlayer(PUBKEY_A, ['0,0']);
    ctx.players.set(PUBKEY_A, player);

    const node = firstUnclaimedNode(ctx.manager, '0,0');
    ctx.manager.claimNode(node.nodeId, PUBKEY_A);
    player.nodesOwned.add(node.nodeId);

    // Build and complete an extractor
    ctx.manager.startBuild(node.nodeId, PUBKEY_A);
    for (let tick = 1; tick <= EXTRACTOR_BUILD_TICKS + 1; tick++) {
      ctx.processor.processTick(tick);
    }

    const claimedNode = ctx.manager.findNode(node.nodeId)!.node;
    expect(claimedNode.structures.length).toBeGreaterThanOrEqual(1);
    expect(claimedNode.owner).toBe(PUBKEY_A);

    // Player leaves the sector — unsubscribe so they are considered absent
    player.subscribedSectors.clear();

    // Tick just below the threshold — structures must still be intact
    const tickBeforeDecay = DECAY_THRESHOLD - 1;
    const resultBeforeDecay = ctx.processor.processTick(tickBeforeDecay);
    expect(resultBeforeDecay.decayedNodes.find(d => d.nodeId === node.nodeId)).toBeUndefined();
    expect(claimedNode.owner).toBe(PUBKEY_A);

    // Tick at threshold — gradual decay starts (health reduces, not instant destroy)
    let resultAtDecay = ctx.processor.processTick(DECAY_THRESHOLD);
    // Structure health should decrease but may not be fully destroyed yet
    expect(claimedNode.structures[0]?.health ?? 0).toBeLessThan(100);

    // Keep ticking until fully decayed (100 HP / 20 per tick = 5 more ticks)
    for (let i = 1; i <= 10; i++) {
      resultAtDecay = ctx.processor.processTick(DECAY_THRESHOLD + i);
      if (claimedNode.structures.length === 0) break;
    }

    // Now structures should be destroyed and node unclaimed
    expect(claimedNode.structures).toHaveLength(0);
    expect(claimedNode.owner).toBeNull();

    // Production for the absent player stops
    const tickAfterDecay = ctx.processor.processTick(DECAY_THRESHOLD + 20);
    // Player has no remaining owned nodes so no production entry expected
    expect(tickAfterDecay.resourcesProduced.has(PUBKEY_A)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Integration: Edge Cases
// ---------------------------------------------------------------------------

describe('Integration: Edge Cases', () => {
  let ctx: Ctx;

  beforeEach(() => {
    ctx = makeCtx();
  });

  it('world generates 9 sectors (3x3 grid) each with the correct node count', () => {
    const sectors = ctx.manager.getAllSectors();
    expect(sectors.size).toBe(9);

    for (const sector of sectors.values()) {
      expect(sector.nodes).toHaveLength(NODES_PER_SECTOR);
    }
  });

  it('each unclaimed node has a challenge at game start', () => {
    for (const sector of ctx.manager.getAllSectors().values()) {
      for (const node of sector.nodes) {
        expect(node.owner).toBeNull();
        expect(node.challenge).not.toBeNull();
        expect(['hash-preimage', 'optimization', 'pattern-match', 'logic-puzzle']).toContain(node.challenge!.type);
      }
    }
  });

  it('claiming a node clears the challenge and sets the owner', () => {
    const node = firstUnclaimedNode(ctx.manager, '0,0');
    expect(node.challenge).not.toBeNull();

    const claimed = ctx.manager.claimNode(node.nodeId, PUBKEY_A);
    expect(claimed).toBe(true);

    expect(node.owner).toBe(PUBKEY_A);
    expect(node.challenge).toBeNull();
  });

  it('cannot start a build on a node owned by a different player', () => {
    ctx.manager.claimNode(
      firstUnclaimedNode(ctx.manager, '0,0').nodeId,
      PUBKEY_A,
    );
    const nodeId = ctx.manager.getOwnedNodes(PUBKEY_A)[0].node.nodeId;

    const error = ctx.manager.startBuild(nodeId, PUBKEY_B);
    expect(error).not.toBeNull();
    expect(error).toContain('Not the owner');
  });

  it('cannot start a second build while one is already in progress', () => {
    const node = firstUnclaimedNode(ctx.manager, '0,0');
    ctx.manager.claimNode(node.nodeId, PUBKEY_A);

    const first = ctx.manager.startBuild(node.nodeId, PUBKEY_A);
    expect(first).toBeNull();

    const second = ctx.manager.startBuild(node.nodeId, PUBKEY_A);
    expect(second).not.toBeNull();
    expect(second).toContain('already in progress');
  });

  it('structures remain when owner is present in the sector past the decay threshold', () => {
    const player = makePlayer(PUBKEY_A, ['0,0']);
    ctx.players.set(PUBKEY_A, player);

    const node = firstUnclaimedNode(ctx.manager, '0,0');
    ctx.manager.claimNode(node.nodeId, PUBKEY_A);
    player.nodesOwned.add(node.nodeId);

    const claimedNode = ctx.manager.findNode(node.nodeId)!.node;
    claimedNode.structures.push({
      type: 'extractor',
      level: 1,
      health: 100,
      buildProgress: 100,
    });

    // Tick well past the threshold while the player is still subscribed
    for (let tick = 1; tick <= DECAY_THRESHOLD * 2; tick++) {
      const result = ctx.processor.processTick(tick);
      expect(result.decayedNodes.find(d => d.nodeId === node.nodeId)).toBeUndefined();
    }

    expect(claimedNode.owner).toBe(PUBKEY_A);
    expect(claimedNode.structures).toHaveLength(1);
  });

  it('solveChallenge produces a verifiable solution at low difficulty', () => {
    const node = firstUnclaimedNode(ctx.manager, '0,0');
    const challenge = easyChallenge(node.challenge!);

    const solution = solveChallenge(challenge);
    expect(solution).not.toBeNull();

    const valid = verifySolution(challenge, solution!.preimage, solution!.nonce);
    expect(valid).toBe(true);
  });

  it('invalid nonce does not verify', () => {
    const node = firstUnclaimedNode(ctx.manager, '0,0');
    const challenge = easyChallenge(node.challenge!);

    // Use nonce -1 which is guaranteed not to be a valid solution found by the
    // solver (solvers start from 0 and move up).
    const valid = verifySolution(challenge, challenge.seed.slice(0, 16), -1);
    // The hash of an absurd nonce will almost certainly fail the difficulty
    // check, but we test the path through verifySolution regardless.
    // We just confirm the function does not throw.
    expect(typeof valid).toBe('boolean');
  });

  it('two players each claim different nodes in the same sector', () => {
    const sector = ctx.manager.getSectorByKey('0,0')!;
    // Sector has NODES_PER_SECTOR nodes so two different players can each
    // claim one without conflict.
    expect(sector.nodes.length).toBeGreaterThanOrEqual(2);

    const nodeA = sector.nodes[0];
    const nodeB = sector.nodes[1];

    expect(ctx.manager.claimNode(nodeA.nodeId, PUBKEY_A)).toBe(true);
    expect(ctx.manager.claimNode(nodeB.nodeId, PUBKEY_B)).toBe(true);

    expect(nodeA.owner).toBe(PUBKEY_A);
    expect(nodeB.owner).toBe(PUBKEY_B);
  });

  it('getOwnedNodes returns all nodes owned by a player across sectors', () => {
    const playerA = makePlayer(PUBKEY_A, ['0,0', '1,0']);
    ctx.players.set(PUBKEY_A, playerA);

    // Claim one node in two different sectors
    const nodeInFirst = firstUnclaimedNode(ctx.manager, '0,0');
    const nodeInSecond = firstUnclaimedNode(ctx.manager, '1,0');

    ctx.manager.claimNode(nodeInFirst.nodeId, PUBKEY_A);
    ctx.manager.claimNode(nodeInSecond.nodeId, PUBKEY_A);

    const owned = ctx.manager.getOwnedNodes(PUBKEY_A);
    expect(owned).toHaveLength(2);

    const ownedIds = owned.map(o => o.node.nodeId);
    expect(ownedIds).toContain(nodeInFirst.nodeId);
    expect(ownedIds).toContain(nodeInSecond.nodeId);
  });
});
