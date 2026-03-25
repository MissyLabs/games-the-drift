import { describe, it, expect, beforeEach } from 'vitest';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { SectorState, NodeState, Coords } from '../src/shared/types.js';
import { MAX_STRUCTURES_PER_NODE, EXTRACTOR_BUILD_TICKS } from '../src/shared/constants.js';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const TEST_SEED = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
const OWNER_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const OWNER_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

function makeManager(): SectorManager {
  return new SectorManager(generateWorld(TEST_SEED));
}

/** Returns the nodeId of the first node in sector (0,0). */
function firstNodeId(manager: SectorManager): string {
  const sector = manager.getSector({ x: 0, y: 0 })!;
  return sector.nodes[0].nodeId;
}

// ---------------------------------------------------------------------------
// getSector
// ---------------------------------------------------------------------------

describe('SectorManager.getSector', () => {
  it('returns the correct sector for valid coordinates', () => {
    const manager = makeManager();
    const sector = manager.getSector({ x: 0, y: 0 });
    expect(sector).toBeDefined();
    expect(sector!.coords).toEqual({ x: 0, y: 0 });
  });

  it('returns undefined for coordinates outside the grid', () => {
    const manager = makeManager();
    // Grid is 3x3 centred on origin — (5,5) is out of range
    const sector = manager.getSector({ x: 5, y: 5 });
    expect(sector).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// findNode
// ---------------------------------------------------------------------------

describe('SectorManager.findNode', () => {
  it('returns the node and its sector for a valid nodeId', () => {
    const manager = makeManager();
    const nodeId = firstNodeId(manager);
    const result = manager.findNode(nodeId);
    expect(result).toBeDefined();
    expect(result!.node.nodeId).toBe(nodeId);
    expect(result!.sector.coords).toEqual({ x: 0, y: 0 });
  });

  it('returns undefined for an unknown nodeId', () => {
    const manager = makeManager();
    const result = manager.findNode('n-99.99.0');
    expect(result).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// claimNode
// ---------------------------------------------------------------------------

describe('SectorManager.claimNode', () => {
  it('sets the owner and removes the challenge on a successful claim', () => {
    const manager = makeManager();
    const nodeId = firstNodeId(manager);

    const ok = manager.claimNode(nodeId, OWNER_A);

    expect(ok).toBe(true);
    const { node } = manager.findNode(nodeId)!;
    expect(node.owner).toBe(OWNER_A);
    expect(node.challenge).toBeNull();
  });

  it('returns false when the node is already claimed', () => {
    const manager = makeManager();
    const nodeId = firstNodeId(manager);

    manager.claimNode(nodeId, OWNER_A);
    const second = manager.claimNode(nodeId, OWNER_B);

    expect(second).toBe(false);
    // Original owner is preserved
    expect(manager.findNode(nodeId)!.node.owner).toBe(OWNER_A);
  });

  it('returns false for a non-existent nodeId', () => {
    const manager = makeManager();
    const ok = manager.claimNode('n-99.99.0', OWNER_A);
    expect(ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// startBuild
// ---------------------------------------------------------------------------

describe('SectorManager.startBuild', () => {
  it('returns null (success) when the owner starts a build on their node', () => {
    const manager = makeManager();
    const nodeId = firstNodeId(manager);
    manager.claimNode(nodeId, OWNER_A);

    const result = manager.startBuild(nodeId, OWNER_A);

    expect(result).toBeNull();
    // An in-progress structure should have been added to the node
    const { node } = manager.findNode(nodeId)!;
    expect(node.structures).toHaveLength(1);
    expect(node.structures[0].buildProgress).toBe(0);
  });

  it('returns an error string when a non-owner attempts a build', () => {
    const manager = makeManager();
    const nodeId = firstNodeId(manager);
    manager.claimNode(nodeId, OWNER_A);

    const result = manager.startBuild(nodeId, OWNER_B);

    expect(typeof result).toBe('string');
    expect(result).toBeTruthy();
  });

  it('returns an error string when a build is already in progress on the node', () => {
    const manager = makeManager();
    const nodeId = firstNodeId(manager);
    manager.claimNode(nodeId, OWNER_A);

    manager.startBuild(nodeId, OWNER_A); // first build — should succeed
    const duplicate = manager.startBuild(nodeId, OWNER_A); // second attempt

    expect(typeof duplicate).toBe('string');
    expect(duplicate).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// processBuildTick
// ---------------------------------------------------------------------------

describe('SectorManager.processBuildTick', () => {
  it('advances build progress after each tick', () => {
    const manager = makeManager();
    const nodeId = firstNodeId(manager);
    manager.claimNode(nodeId, OWNER_A);
    manager.startBuild(nodeId, OWNER_A);

    manager.processBuildTick();

    const { node } = manager.findNode(nodeId)!;
    const structure = node.structures[0];
    // Progress should have moved above 0 but not yet reached 100 after one tick
    // (EXTRACTOR_BUILD_TICKS is 3, so 1/3 ≈ 33%)
    expect(structure.buildProgress).toBeGreaterThan(0);
    expect(structure.buildProgress).toBeLessThan(100);
  });

  it(`returns completed builds after ${EXTRACTOR_BUILD_TICKS} ticks`, () => {
    const manager = makeManager();
    const nodeId = firstNodeId(manager);
    manager.claimNode(nodeId, OWNER_A);
    manager.startBuild(nodeId, OWNER_A);

    let completed: ReturnType<typeof manager.processBuildTick> = [];
    for (let i = 0; i < EXTRACTOR_BUILD_TICKS; i++) {
      completed = manager.processBuildTick();
    }

    expect(completed).toHaveLength(1);
    expect(completed[0].nodeId).toBe(nodeId);
    expect(completed[0].builderPubkey).toBe(OWNER_A);

    // Structure should be marked complete
    const { node } = manager.findNode(nodeId)!;
    expect(node.structures[0].buildProgress).toBe(100);
  });
});

// ---------------------------------------------------------------------------
// getOwnedNodes
// ---------------------------------------------------------------------------

describe('SectorManager.getOwnedNodes', () => {
  it('returns all nodes owned by a specific player', () => {
    const manager = makeManager();
    // Claim two distinct nodes for OWNER_A
    const nodeA1 = manager.getSector({ x: 0, y: 0 })!.nodes[0].nodeId;
    const nodeA2 = manager.getSector({ x: 0, y: 0 })!.nodes[1].nodeId;
    const nodeB1 = manager.getSector({ x: 1, y: 0 })!.nodes[0].nodeId;

    manager.claimNode(nodeA1, OWNER_A);
    manager.claimNode(nodeA2, OWNER_A);
    manager.claimNode(nodeB1, OWNER_B);

    const owned = manager.getOwnedNodes(OWNER_A);

    expect(owned).toHaveLength(2);
    const ids = owned.map(o => o.node.nodeId);
    expect(ids).toContain(nodeA1);
    expect(ids).toContain(nodeA2);
  });

  it('returns an empty array for a player who owns no nodes', () => {
    const manager = makeManager();
    const owned = manager.getOwnedNodes(OWNER_A);
    expect(owned).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Composite: claim then build
// ---------------------------------------------------------------------------

describe('claim then build', () => {
  it('node has a structure with incremented buildProgress after claim and build start', () => {
    const manager = makeManager();
    const nodeId = firstNodeId(manager);

    manager.claimNode(nodeId, OWNER_A);
    manager.startBuild(nodeId, OWNER_A);
    manager.processBuildTick(); // advance one tick

    const { node } = manager.findNode(nodeId)!;
    expect(node.owner).toBe(OWNER_A);
    expect(node.structures).toHaveLength(1);
    expect(node.structures[0].buildProgress).toBeGreaterThan(0);
  });
});
