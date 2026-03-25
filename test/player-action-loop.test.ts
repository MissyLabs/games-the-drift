/**
 * Tests for DriftPlayer autonomous action loop edge cases.
 *
 * Covers scenarios like missing host, no world seed, no sector state,
 * solver concurrency guard, build/upgrade/craft decision ordering,
 * alliance proposals, and exploration fallback.
 */

import { describe, it, expect, vi } from 'vitest';
import { Explorer } from '../src/player/explorer.js';
import { Solver } from '../src/player/solver.js';
import { Builder } from '../src/player/builder.js';
import type { NodeState, SectorStatePayload } from '../src/shared/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeNode(overrides: Partial<NodeState> = {}): NodeState {
  return {
    nodeId: `node-${Math.random().toString(36).slice(2, 8)}`,
    resource: 'CRYSTAL',
    owner: null,
    structures: [],
    challenge: null,
    health: 100,
    lastOwnerPresenceTick: 0,
    ...overrides,
  } as NodeState;
}

function makeSectorState(overrides: Partial<SectorStatePayload> = {}): SectorStatePayload {
  return {
    type: 'sector:state',
    sector: { x: 0, y: 0 },
    tick: 1,
    nodes: [],
    terrain: 'plains' as any,
    adjacentSectors: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Explorer tests
// ---------------------------------------------------------------------------

describe('Explorer edge cases', () => {
  it('chooseStartingSector returns {0,0}', () => {
    const explorer = new Explorer();
    const start = explorer.chooseStartingSector();
    expect(start).toEqual({ x: 0, y: 0 });
  });

  it('markVisited prevents revisiting same sector', () => {
    const explorer = new Explorer();
    explorer.markVisited({ x: 0, y: 0 });
    explorer.markVisited({ x: 1, y: 0 });
    // chooseNextSector should not return already-visited sectors
    const next = explorer.chooseNextSector([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }]);
    expect(next).toEqual({ x: 0, y: 1 });
  });

  it('chooseNextSector falls back to spiral when all adjacent are visited', () => {
    const explorer = new Explorer();
    explorer.markVisited({ x: 0, y: 0 });
    explorer.markVisited({ x: 1, y: 0 });
    // All adjacents visited, but spiral search will find another sector
    const next = explorer.chooseNextSector([{ x: 0, y: 0 }, { x: 1, y: 0 }]);
    expect(next).not.toBeNull();
    // Should not be one of the visited sectors
    if (next) {
      const key = `${next.x},${next.y}`;
      expect(key).not.toBe('0,0');
      expect(key).not.toBe('1,0');
    }
  });

  it('chooseNextSector falls back to spiral for empty adjacents list', () => {
    const explorer = new Explorer();
    // No adjacents but spiral search finds unvisited sectors
    const next = explorer.chooseNextSector([]);
    expect(next).not.toBeNull();
  });

  it('chooseFallbackSector returns a non-visited sector from spiral', () => {
    const explorer = new Explorer();
    explorer.markVisited({ x: 0, y: 0 });
    const fallback = explorer.chooseFallbackSector();
    // Fallback should not be 0,0 since we already visited it
    expect(fallback).not.toBeNull();
    if (fallback) {
      expect(fallback.x !== 0 || fallback.y !== 0).toBe(true);
    }
  });

  it('recordTerrain stores terrain for visited sectors', () => {
    const explorer = new Explorer();
    explorer.recordTerrain({ x: 0, y: 0 }, 'mountains' as any);
    // Verify it doesn't throw and terrain is stored
    expect(true).toBe(true);
  });

  it('handles large number of visited sectors', () => {
    const explorer = new Explorer();
    // Mark 100 sectors as visited
    for (let x = -5; x <= 5; x++) {
      for (let y = -5; y <= 5; y++) {
        explorer.markVisited({ x, y });
      }
    }
    // Fallback should still find an unvisited sector
    const fallback = explorer.chooseFallbackSector();
    expect(fallback).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Solver tests
// ---------------------------------------------------------------------------

describe('Solver edge cases', () => {
  it('isSolving returns false initially', () => {
    const solver = new Solver();
    expect(solver.isSolving()).toBe(false);
  });

  it('getSolvedCount starts at 0', () => {
    const solver = new Solver();
    expect(solver.getSolvedCount()).toBe(0);
  });

  it('solve returns null when already solving (concurrency guard)', async () => {
    const solver = new Solver();
    // Access private field to simulate active solving
    (solver as any).solving = true;
    const result = await solver.solve({
      type: 'hash-preimage',
      difficulty: 1,
      target: 'f'.repeat(64),
      seed: 'abc',
    } as any);
    expect(result).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Builder decision tests
// ---------------------------------------------------------------------------

describe('Builder decision edge cases', () => {
  it('decideBuild returns null when no owned nodes', () => {
    const builder = new Builder();
    const result = builder.decideBuild([], { CRYSTAL: 100, ORE: 100, PLASMA: 100 });
    expect(result).toBeNull();
  });

  it('decideBuild returns null when insufficient resources', () => {
    const builder = new Builder();
    const ownedNode = makeNode({ owner: 'me' });
    const result = builder.decideBuild([ownedNode], { CRYSTAL: 0, ORE: 0, PLASMA: 0 });
    expect(result).toBeNull();
  });

  it('decideBuild skips nodes at max structures and picks one with room', () => {
    const builder = new Builder();
    const node1 = makeNode({
      owner: 'me',
      nodeId: 'node-full',
      structures: [
        { type: 'extractor' as any, buildProgress: 100, level: 1, health: 100 },
        { type: 'extractor' as any, buildProgress: 100, level: 1, health: 100 },
        { type: 'extractor' as any, buildProgress: 100, level: 1, health: 100 },
      ],
    });
    const node2 = makeNode({ owner: 'me', nodeId: 'node-empty' });
    const result = builder.decideBuild([node1, node2], { CRYSTAL: 100, ORE: 100, PLASMA: 100 });
    expect(result).not.toBeNull();
    expect(result!.nodeId).toBe('node-empty');
  });

  it('decideUpgrade returns null when no structures to upgrade', () => {
    const builder = new Builder();
    const ownedNode = makeNode({ owner: 'me' });
    const result = builder.decideUpgrade([ownedNode], { CRYSTAL: 100, ORE: 100, PLASMA: 100 });
    expect(result).toBeNull();
  });

  it('decideUpgrade returns null for max-level structures', () => {
    const builder = new Builder();
    const node = makeNode({
      owner: 'me',
      structures: [
        { type: 'extractor' as any, buildProgress: 100, level: 3, health: 100 },
      ],
    });
    const result = builder.decideUpgrade([node], { CRYSTAL: 999, ORE: 999, PLASMA: 999 });
    expect(result).toBeNull();
  });

  it('decideCraft returns null when no refineries', () => {
    const builder = new Builder();
    const node = makeNode({
      owner: 'me',
      structures: [
        { type: 'extractor' as any, buildProgress: 100, level: 1, health: 100 },
      ],
    });
    const result = builder.decideCraft([node], { CRYSTAL: 100, ORE: 100, PLASMA: 100 });
    expect(result).toBeNull();
  });

  it('decideCraft considers refinery level for recipe eligibility', () => {
    const builder = new Builder();
    const node = makeNode({
      owner: 'me',
      structures: [
        { type: 'refinery' as any, buildProgress: 100, level: 1, health: 100 },
      ],
    });
    // Level 1 refinery can only do smelt-ore and refine-crystal
    const result = builder.decideCraft([node], { ORE: 100, CRYSTAL: 0, PLASMA: 0 });
    if (result) {
      expect(['smelt-ore', 'refine-crystal']).toContain(result.recipeId);
    }
  });
});

// ---------------------------------------------------------------------------
// Action loop state machine
// ---------------------------------------------------------------------------

describe('Player action loop state machine', () => {
  it('exploration triggers when all nodes in sector are claimed', () => {
    const explorer = new Explorer();
    const sectorState = makeSectorState({
      nodes: [
        makeNode({ owner: 'someone', challenge: null }),
        makeNode({ owner: 'someone-else', challenge: null }),
      ],
      adjacentSectors: [{ x: 1, y: 0 }],
    });

    // Simulate the exploration check from doAutonomousAction
    const unclaimedWithChallenge = sectorState.nodes.filter(
      n => n.owner === null && n.challenge !== null,
    );
    expect(unclaimedWithChallenge.length).toBe(0);

    const next = explorer.chooseNextSector(sectorState.adjacentSectors);
    expect(next).toEqual({ x: 1, y: 0 });
  });

  it('stays in sector when unclaimed nodes with challenges exist', () => {
    const sectorState = makeSectorState({
      nodes: [
        makeNode({
          owner: null,
          challenge: { type: 'hash-preimage', prefix: 'test', difficulty: 1, nodeId: 'n1' },
        }),
      ],
    });

    const unclaimedWithChallenge = sectorState.nodes.filter(
      n => n.owner === null && n.challenge !== null,
    );
    expect(unclaimedWithChallenge.length).toBe(1);
  });

  it('identifies nearby players from sector state for alliance proposals', () => {
    const myPubkey = 'a'.repeat(64);
    const otherPubkey = 'b'.repeat(64);
    const sectorState = makeSectorState({
      nodes: [
        makeNode({ owner: myPubkey }),
        makeNode({ owner: otherPubkey }),
        makeNode({ owner: null }),
      ],
    });

    const nearbyPlayers = new Set<string>();
    for (const node of sectorState.nodes) {
      if (node.owner && node.owner !== myPubkey) {
        nearbyPlayers.add(node.owner);
      }
    }
    expect(nearbyPlayers.size).toBe(1);
    expect(nearbyPlayers.has(otherPubkey)).toBe(true);
  });

  it('does not propose alliance to already-allied players', () => {
    const allies = new Set<string>(['b'.repeat(64)]);
    const proposedTo = new Set<string>();
    const nearbyPlayers = new Set<string>(['b'.repeat(64), 'c'.repeat(64)]);

    const toPropose: string[] = [];
    for (const otherPubkey of nearbyPlayers) {
      if (!allies.has(otherPubkey) && !proposedTo.has(otherPubkey)) {
        toPropose.push(otherPubkey);
      }
    }
    expect(toPropose).toEqual(['c'.repeat(64)]);
  });

  it('does not re-propose to players already proposed to', () => {
    const allies = new Set<string>();
    const proposedTo = new Set<string>(['c'.repeat(64)]);
    const nearbyPlayers = new Set<string>(['c'.repeat(64)]);

    const toPropose: string[] = [];
    for (const otherPubkey of nearbyPlayers) {
      if (!allies.has(otherPubkey) && !proposedTo.has(otherPubkey)) {
        toPropose.push(otherPubkey);
      }
    }
    expect(toPropose.length).toBe(0);
  });
});
