/**
 * Tests for teleporter-aware difficulty scaling.
 *
 * Covers:
 *   - generateChallenge difficulty with varying teleporterCount values
 *   - Interaction between activeBotCount and teleporterCount on difficulty
 *   - Determinism of difficulty given the same inputs
 *   - Default parameter behaviour (teleporterCount omitted)
 *   - SectorManager.countTeleportersInSector accuracy
 */

import { describe, it, expect } from 'vitest';
import { generateChallenge } from '../src/host/world-generator.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { CHALLENGE_DIFFICULTY_BASE } from '../src/shared/constants.js';
import type { SectorState, NodeState, Structure } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const WORLD_SEED = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';

/**
 * A node ID at the origin so distanceDifficultyBonus returns 0,
 * keeping test assertions simple.
 */
const ORIGIN_NODE_ID = 'n-0.0.0';
const TICK = 1;

/** Build a minimal NodeState for use in SectorManager tests. */
function makeNode(
  nodeId: string,
  structures: Structure[] = [],
  owner: string | null = null,
): NodeState {
  return {
    nodeId,
    owner,
    resource: 'CRYSTAL',
    productionRate: 1,
    structures,
    challenge: null,
  };
}

/** Build a completed teleporter structure. */
function completedTeleporter(): Structure {
  return { type: 'teleporter', level: 1, health: 100, buildProgress: 100 };
}

/** Build an in-progress teleporter structure (buildProgress < 100). */
function incompleteTeleporter(progress = 50): Structure {
  return { type: 'teleporter', level: 1, health: 100, buildProgress: progress };
}

/** Build a completed extractor structure. */
function completedExtractor(): Structure {
  return { type: 'extractor', level: 1, health: 100, buildProgress: 100 };
}

/** Create a minimal SectorState. */
function makeSector(key: string, nodes: NodeState[]): SectorState {
  const [x, y] = key.split(',').map(Number);
  return {
    coords: { x, y },
    nodes,
    terrain: 'plains',
    adjacentSectors: [],
  };
}

/** Create a SectorManager pre-loaded with the given sectors. */
function makeManager(sectorMap: Record<string, SectorState>): SectorManager {
  const map = new Map<string, SectorState>(Object.entries(sectorMap));
  return new SectorManager(map);
}

// ---------------------------------------------------------------------------
// generateChallenge – teleporter difficulty scaling
// ---------------------------------------------------------------------------

describe('generateChallenge teleporter difficulty scaling', () => {
  it('produces base difficulty when teleporterCount is 0', () => {
    const challenge = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1, 0);
    // activeBotCount=1 → bot bonus = max(0, 1-1) = 0; distance bonus = 0; teleporter bonus = 0
    expect(challenge.difficulty).toBe(CHALLENGE_DIFFICULTY_BASE);
  });

  it('produces base difficulty when teleporterCount is 1 (floor(1/3) = 0)', () => {
    const challenge = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1, 1);
    expect(challenge.difficulty).toBe(CHALLENGE_DIFFICULTY_BASE);
  });

  it('produces base difficulty when teleporterCount is 2 (floor(2/3) = 0)', () => {
    const challenge = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1, 2);
    expect(challenge.difficulty).toBe(CHALLENGE_DIFFICULTY_BASE);
  });

  it('adds +1 difficulty when teleporterCount is 3 (floor(3/3) = 1)', () => {
    const challenge = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1, 3);
    expect(challenge.difficulty).toBe(CHALLENGE_DIFFICULTY_BASE + 1);
  });

  it('adds +2 difficulty when teleporterCount is 6 (floor(6/3) = 2)', () => {
    const challenge = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1, 6);
    expect(challenge.difficulty).toBe(CHALLENGE_DIFFICULTY_BASE + 2);
  });

  it('adds +3 difficulty when teleporterCount is 9 (floor(9/3) = 3)', () => {
    const challenge = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1, 9);
    expect(challenge.difficulty).toBe(CHALLENGE_DIFFICULTY_BASE + 3);
  });

  it('stacks teleporter bonus on top of activeBotCount bonus', () => {
    // activeBotCount=4 → bot bonus = max(0, 4-1) = 3
    // teleporterCount=6 → teleporter bonus = floor(6/3) = 2
    // distance = 0, so expected = base + 3 + 2
    const challenge = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 4, 6);
    expect(challenge.difficulty).toBe(CHALLENGE_DIFFICULTY_BASE + 3 + 2);
  });

  it('teleporterCount defaults to 0 when the parameter is omitted', () => {
    // Calling with only seed, nodeId, tick, activeBotCount – teleporterCount not provided
    const withDefault = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1);
    const explicit0 = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1, 0);
    expect(withDefault.difficulty).toBe(explicit0.difficulty);
  });

  it('difficulty is deterministic: identical inputs always produce the same value', () => {
    const first = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1, 6);
    const second = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1, 6);
    expect(first.difficulty).toBe(second.difficulty);
  });

  it('different teleporterCounts produce different difficulty values', () => {
    const noTeleporters = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1, 0);
    const threeTeleporters = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1, 3);
    const sixTeleporters = generateChallenge(WORLD_SEED, ORIGIN_NODE_ID, TICK, 1, 6);

    expect(noTeleporters.difficulty).toBeLessThan(threeTeleporters.difficulty);
    expect(threeTeleporters.difficulty).toBeLessThan(sixTeleporters.difficulty);
  });
});

// ---------------------------------------------------------------------------
// SectorManager.countTeleportersInSector
// ---------------------------------------------------------------------------

describe('SectorManager.countTeleportersInSector', () => {
  it('returns 0 for an empty sector (no nodes)', () => {
    const manager = makeManager({ '0,0': makeSector('0,0', []) });
    expect(manager.countTeleportersInSector('0,0')).toBe(0);
  });

  it('returns 0 for a sector whose nodes have no structures', () => {
    const manager = makeManager({
      '0,0': makeSector('0,0', [
        makeNode('n-0.0.0'),
        makeNode('n-0.0.1'),
      ]),
    });
    expect(manager.countTeleportersInSector('0,0')).toBe(0);
  });

  it('returns 0 when all teleporters are still under construction (buildProgress < 100)', () => {
    const manager = makeManager({
      '0,0': makeSector('0,0', [
        makeNode('n-0.0.0', [incompleteTeleporter(0)]),
        makeNode('n-0.0.1', [incompleteTeleporter(99)]),
      ]),
    });
    expect(manager.countTeleportersInSector('0,0')).toBe(0);
  });

  it('returns the correct count for completed teleporters across multiple nodes', () => {
    const manager = makeManager({
      '1,1': makeSector('1,1', [
        makeNode('n-1.1.0', [completedTeleporter()]),
        makeNode('n-1.1.1', [completedTeleporter()]),
        makeNode('n-1.1.2'),
      ]),
    });
    expect(manager.countTeleportersInSector('1,1')).toBe(2);
  });

  it('counts multiple completed teleporters on a single node', () => {
    const manager = makeManager({
      '0,0': makeSector('0,0', [
        makeNode('n-0.0.0', [completedTeleporter(), completedTeleporter()]),
      ]),
    });
    expect(manager.countTeleportersInSector('0,0')).toBe(2);
  });

  it('ignores non-teleporter structures (extractors, beacons, etc.)', () => {
    const manager = makeManager({
      '0,0': makeSector('0,0', [
        makeNode('n-0.0.0', [completedExtractor(), completedExtractor()]),
        makeNode('n-0.0.1', [
          { type: 'beacon', level: 1, health: 100, buildProgress: 100 },
          { type: 'wall', level: 1, health: 100, buildProgress: 100 },
        ]),
      ]),
    });
    expect(manager.countTeleportersInSector('0,0')).toBe(0);
  });

  it('ignores incomplete teleporters while counting only completed ones', () => {
    const manager = makeManager({
      '0,0': makeSector('0,0', [
        makeNode('n-0.0.0', [completedTeleporter(), incompleteTeleporter(75)]),
        makeNode('n-0.0.1', [incompleteTeleporter(10)]),
      ]),
    });
    // Only the one with buildProgress === 100 should be counted
    expect(manager.countTeleportersInSector('0,0')).toBe(1);
  });

  it('returns 0 for a sector key that does not exist', () => {
    const manager = makeManager({ '0,0': makeSector('0,0', []) });
    expect(manager.countTeleportersInSector('9,9')).toBe(0);
  });

  it('does not cross-contaminate counts between sectors', () => {
    const manager = makeManager({
      '0,0': makeSector('0,0', [
        makeNode('n-0.0.0', [completedTeleporter()]),
      ]),
      '1,0': makeSector('1,0', [
        makeNode('n-1.0.0', [completedTeleporter(), completedTeleporter()]),
      ]),
    });
    expect(manager.countTeleportersInSector('0,0')).toBe(1);
    expect(manager.countTeleportersInSector('1,0')).toBe(2);
  });
});
