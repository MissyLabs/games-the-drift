/**
 * Session 9 additional tests: world generator determinism, reputation
 * computation, message helpers, and constants validation.
 */
import { describe, it, expect } from 'vitest';
import { generateWorld, generateSeed, generateChallenge } from '../src/host/world-generator.js';
import { computePlayerReputation, computeReputationFromLedger } from '../src/shared/reputation.js';
import { calculateScore, type ScoreInput } from '../src/shared/scoring.js';
import {
  encodePayload, decodePayload, createWorldInit, createNodeClaimed,
  createBuildComplete, createBuildRejected, createAlreadyClaimed,
  createResourceProduced, createTickUpdate,
} from '../src/shared/messages.js';
import {
  GRID_SIZE, TICK_INTERVAL, DECAY_THRESHOLD, MAX_STRUCTURES_PER_NODE,
  CHALLENGE_DIFFICULTY_BASE, CRAFTING_RECIPES, MAX_RESOURCE_BALANCE,
  SCORE_WEIGHT_TERRITORY, SCORE_WEIGHT_EXPLORATION, SCORE_WEIGHT_COOPERATION,
} from '../src/shared/constants.js';
import type { LedgerEntry } from '../src/shared/types.js';

const TEST_SEED = 'deterministicdeterministicdeterministicdeterministicdeterministic';
const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

// ---------------------------------------------------------------------------
// World generator determinism
// ---------------------------------------------------------------------------

describe('World generator determinism', () => {
  it('generates identical worlds from same seed', () => {
    const world1 = generateWorld(TEST_SEED);
    const world2 = generateWorld(TEST_SEED);

    expect(world1.size).toBe(world2.size);

    for (const [key, sector1] of world1) {
      const sector2 = world2.get(key)!;
      expect(sector2).toBeDefined();
      expect(sector1.coords).toEqual(sector2.coords);
      expect(sector1.terrain).toBe(sector2.terrain);
      expect(sector1.nodes.length).toBe(sector2.nodes.length);

      for (let i = 0; i < sector1.nodes.length; i++) {
        expect(sector1.nodes[i].nodeId).toBe(sector2.nodes[i].nodeId);
        expect(sector1.nodes[i].resource).toBe(sector2.nodes[i].resource);
      }
    }
  });

  it('generates different worlds from different seeds', () => {
    const world1 = generateWorld(TEST_SEED);
    const world2 = generateWorld('different' + TEST_SEED.slice(9));

    // At least some sectors should have different terrain
    let hasDifference = false;
    for (const [key, sector1] of world1) {
      const sector2 = world2.get(key);
      if (sector2 && sector1.terrain !== sector2.terrain) {
        hasDifference = true;
        break;
      }
    }
    expect(hasDifference).toBe(true);
  });

  it('generates correct grid size', () => {
    const world = generateWorld(TEST_SEED);
    expect(world.size).toBe(GRID_SIZE * GRID_SIZE);
  });

  it('all nodes start unclaimed with challenges', () => {
    const world = generateWorld(TEST_SEED);
    for (const sector of world.values()) {
      for (const node of sector.nodes) {
        expect(node.owner).toBeNull();
        expect(node.challenge).not.toBeNull();
        expect(node.structures).toHaveLength(0);
      }
    }
  });

  it('generateSeed produces 64-char hex strings', () => {
    const seed = generateSeed();
    expect(seed).toHaveLength(64);
    expect(/^[0-9a-f]{64}$/.test(seed)).toBe(true);
  });

  it('generateSeed is unique across calls', () => {
    const seeds = new Set<string>();
    for (let i = 0; i < 10; i++) {
      seeds.add(generateSeed());
    }
    expect(seeds.size).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// Message encode/decode round-trip
// ---------------------------------------------------------------------------

describe('Message encode/decode round-trip', () => {
  it('round-trips arbitrary payload', () => {
    const payload = { type: 'test', data: { foo: 'bar', num: 42 } };
    const encoded = encodePayload(payload);
    const decoded = decodePayload<typeof payload>(encoded);
    expect(decoded).toEqual(payload);
  });

  it('handles empty objects', () => {
    const payload = {};
    const encoded = encodePayload(payload);
    const decoded = decodePayload(encoded);
    expect(decoded).toEqual(payload);
  });

  it('creates correct world:init message shape', () => {
    const msg = createWorldInit(TEST_SEED, 60000, 0, {
      gridSize: 3,
      decayRate: 0,
      decayThreshold: 5,
      maxStructuresPerNode: 3,
      challengeDifficultyBase: 18,
      tickInterval: 60000,
      resourceTypes: ['CRYSTAL'],
      structureTypes: ['extractor'],
    }, 'host-peer-id', 'host-pubkey-hex');

    expect(msg.type).toBe('world:init');
    expect(msg.seed).toBe(TEST_SEED);
    expect(msg.hostPeerId).toBe('host-peer-id');
  });

  it('creates correct node:claimed message', () => {
    const msg = createNodeClaimed('node-1', { x: 0, y: 0 }, PUBKEY_A, 5, 'hash-preimage');
    expect(msg.type).toBe('node:claimed');
    expect(msg.nodeId).toBe('node-1');
    expect(msg.owner).toBe(PUBKEY_A);
    expect(msg.tick).toBe(5);
  });

  it('creates correct build:complete message', () => {
    const msg = createBuildComplete('node-1', { x: 0, y: 0 }, 'extractor', 1, PUBKEY_A, 10);
    expect(msg.type).toBe('build:complete');
    expect(msg.structure).toBe('extractor');
    expect(msg.level).toBe(1);
  });

  it('creates correct build:rejected message', () => {
    const msg = createBuildRejected('node-1', 'insufficient resources');
    expect(msg.type).toBe('build:rejected');
    expect(msg.reason).toBe('insufficient resources');
  });

  it('creates correct already-claimed message', () => {
    const msg = createAlreadyClaimed('node-1', PUBKEY_A);
    expect(msg.type).toBe('challenge:already-claimed');
    expect(msg.owner).toBe(PUBKEY_A);
  });

  it('creates correct tick:update message', () => {
    const msg = createTickUpdate(42);
    expect(msg.type).toBe('tick:update');
    expect(msg.tick).toBe(42);
  });
});

// ---------------------------------------------------------------------------
// Scoring formula validation
// ---------------------------------------------------------------------------

describe('Scoring formula', () => {
  it('weights sum to 1.0', () => {
    const total = SCORE_WEIGHT_TERRITORY + SCORE_WEIGHT_EXPLORATION + SCORE_WEIGHT_COOPERATION;
    expect(total).toBeCloseTo(1.0);
  });

  it('zero input yields zero score', () => {
    const input: ScoreInput = {
      pubkeyHex: PUBKEY_A,
      nodesOwned: 0,
      structuresBuilt: 0,
      maxLevelStructures: 0,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 0,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    };
    const score = calculateScore(input);
    expect(score.overall).toBe(0);
    expect(score.territory).toBe(0);
    expect(score.exploration).toBe(0);
    expect(score.cooperation).toBe(0);
  });

  it('territory-only player has cooperation=0', () => {
    const input: ScoreInput = {
      pubkeyHex: PUBKEY_A,
      nodesOwned: 5,
      structuresBuilt: 10,
      maxLevelStructures: 2,
      firstSectorEntries: 0,
      uniqueSectorsVisited: 0,
      alliancesFormed: 0,
      coBuilds: 0,
      resourceTransfers: 0,
    };
    const score = calculateScore(input);
    expect(score.territory).toBeGreaterThan(0);
    expect(score.cooperation).toBe(0);
    expect(score.overall).toBeGreaterThan(0);
  });

  it('overall is weighted sum of sub-scores', () => {
    const input: ScoreInput = {
      pubkeyHex: PUBKEY_A,
      nodesOwned: 3,
      structuresBuilt: 5,
      maxLevelStructures: 1,
      firstSectorEntries: 2,
      uniqueSectorsVisited: 4,
      alliancesFormed: 1,
      coBuilds: 3,
      resourceTransfers: 2,
    };
    const score = calculateScore(input);
    const expected =
      score.territory * SCORE_WEIGHT_TERRITORY +
      score.exploration * SCORE_WEIGHT_EXPLORATION +
      score.cooperation * SCORE_WEIGHT_COOPERATION;
    expect(score.overall).toBeCloseTo(expected);
  });
});

// ---------------------------------------------------------------------------
// Reputation computer
// ---------------------------------------------------------------------------

describe('Reputation computation', () => {
  it('returns undefined for no entries for a player', () => {
    const score = computePlayerReputation([], PUBKEY_A);
    expect(score).toBeUndefined();
  });

  it('computes reputation from claim entries', () => {
    const entries: LedgerEntry[] = [
      { type: 'drift:claim', tick: 1, timestamp: 1000, data: { owner: PUBKEY_A, nodeId: 'n1', sector: { x: 0, y: 0 } }, signature: '' },
      { type: 'drift:claim', tick: 2, timestamp: 2000, data: { owner: PUBKEY_A, nodeId: 'n2', sector: { x: 1, y: 0 } }, signature: '' },
    ];
    const score = computePlayerReputation(entries, PUBKEY_A);
    expect(score).toBeDefined();
    expect(score!.overall).toBeGreaterThan(0);
  });

  it('is deterministic - same entries yield same score', () => {
    const entries: LedgerEntry[] = [
      { type: 'drift:claim', tick: 1, timestamp: 1000, data: { owner: PUBKEY_A, nodeId: 'n1', sector: { x: 0, y: 0 } }, signature: '' },
      { type: 'drift:build', tick: 2, timestamp: 2000, data: { builder: PUBKEY_A, nodeId: 'n1', sector: { x: 0, y: 0 }, structure: 'extractor', level: 1 }, signature: '' },
    ];
    const score1 = computePlayerReputation(entries, PUBKEY_A);
    const score2 = computePlayerReputation(entries, PUBKEY_A);
    expect(score1).toEqual(score2);
  });

  it('returns undefined for player not in entries', () => {
    const entries: LedgerEntry[] = [
      { type: 'drift:claim', tick: 1, timestamp: 1000, data: { owner: 'other' + 'a'.repeat(54), nodeId: 'n1', sector: { x: 0, y: 0 } }, signature: '' },
    ];
    const score = computePlayerReputation(entries, PUBKEY_A);
    expect(score).toBeUndefined();
  });

  it('computes all player reputations at once', () => {
    const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const entries: LedgerEntry[] = [
      { type: 'drift:claim', tick: 1, timestamp: 1000, data: { owner: PUBKEY_A, nodeId: 'n1', sector: { x: 0, y: 0 } }, signature: '' },
      { type: 'drift:claim', tick: 2, timestamp: 2000, data: { owner: PUBKEY_B, nodeId: 'n2', sector: { x: 1, y: 0 } }, signature: '' },
    ];
    const allScores = computeReputationFromLedger(entries);
    expect(allScores.size).toBe(2);
    expect(allScores.has(PUBKEY_A)).toBe(true);
    expect(allScores.has(PUBKEY_B)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Constants validation
// ---------------------------------------------------------------------------

describe('Game constants', () => {
  it('grid size is positive', () => {
    expect(GRID_SIZE).toBeGreaterThan(0);
  });

  it('tick interval is positive', () => {
    expect(TICK_INTERVAL).toBeGreaterThan(0);
  });

  it('decay threshold is positive', () => {
    expect(DECAY_THRESHOLD).toBeGreaterThan(0);
  });

  it('max structures per node is reasonable', () => {
    expect(MAX_STRUCTURES_PER_NODE).toBeGreaterThanOrEqual(1);
    expect(MAX_STRUCTURES_PER_NODE).toBeLessThanOrEqual(10);
  });

  it('challenge difficulty base is sane', () => {
    expect(CHALLENGE_DIFFICULTY_BASE).toBeGreaterThanOrEqual(1);
    expect(CHALLENGE_DIFFICULTY_BASE).toBeLessThanOrEqual(32);
  });

  it('crafting recipes all have valid structure', () => {
    for (const recipe of CRAFTING_RECIPES) {
      expect(recipe.id).toBeTruthy();
      expect(recipe.name).toBeTruthy();
      expect(Object.keys(recipe.inputs).length).toBeGreaterThan(0);
      expect(Object.keys(recipe.outputs).length).toBeGreaterThan(0);
      expect(recipe.craftTicks).toBeGreaterThan(0);
      expect(recipe.minLevel).toBeGreaterThanOrEqual(1);
    }
  });

  it('resource balance cap is positive', () => {
    expect(MAX_RESOURCE_BALANCE).toBeGreaterThan(0);
  });
});
