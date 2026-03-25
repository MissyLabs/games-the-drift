/**
 * Tests for the infinite world / dynamic sector loading system.
 *
 * Validates that sectors are generated on-demand, the SectorManager
 * lazily materialises sectors, and bounds checking works correctly.
 */

import { describe, it, expect } from 'vitest';
import {
  generateWorld,
  generateSeed,
  generateSector,
  getAdjacentSectors,
  isInBounds,
  distanceDifficultyBonus,
} from '../src/host/world-generator.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { GRID_SIZE, MAX_EXPLORE_RADIUS, NODES_PER_SECTOR } from '../src/shared/constants.js';
import type { Coords } from '../src/shared/types.js';

const SEED = 'a'.repeat(64);

// ---------------------------------------------------------------------------
// generateSector (on-demand single-sector generation)
// ---------------------------------------------------------------------------

describe('generateSector', () => {
  it('generates a valid sector at any coordinates', () => {
    const sector = generateSector(SEED, { x: 10, y: 20 });
    expect(sector.coords).toEqual({ x: 10, y: 20 });
    expect(sector.nodes).toHaveLength(NODES_PER_SECTOR);
    expect(['plains', 'volcanic', 'crystalline', 'barren']).toContain(sector.terrain);
  });

  it('is deterministic for the same seed and coordinates', () => {
    const a = generateSector(SEED, { x: 5, y: -3 });
    const b = generateSector(SEED, { x: 5, y: -3 });
    expect(a.terrain).toBe(b.terrain);
    expect(a.nodes.map(n => n.nodeId)).toEqual(b.nodes.map(n => n.nodeId));
    expect(a.nodes.map(n => n.productionRate)).toEqual(b.nodes.map(n => n.productionRate));
  });

  it('produces different sectors for different coordinates', () => {
    const a = generateSector(SEED, { x: 0, y: 0 });
    const b = generateSector(SEED, { x: 10, y: 10 });
    // Node IDs differ because they encode coordinates
    expect(a.nodes[0].nodeId).not.toBe(b.nodes[0].nodeId);
  });

  it('matches the corresponding sector in generateWorld for initial grid', () => {
    const world = generateWorld(SEED);
    const onDemand = generateSector(SEED, { x: 1, y: -1 });
    const fromWorld = world.get('1,-1')!;
    expect(onDemand.terrain).toBe(fromWorld.terrain);
    expect(onDemand.nodes.map(n => n.nodeId)).toEqual(fromWorld.nodes.map(n => n.nodeId));
    expect(onDemand.nodes.map(n => n.productionRate)).toEqual(fromWorld.nodes.map(n => n.productionRate));
  });

  it('generates sectors far from origin', () => {
    const farSector = generateSector(SEED, { x: 40, y: -30 });
    expect(farSector.nodes).toHaveLength(NODES_PER_SECTOR);
    expect(farSector.coords).toEqual({ x: 40, y: -30 });
  });

  it('distant sectors have higher production rates than origin sectors', () => {
    const originSector = generateSector(SEED, { x: 0, y: 0 });
    const distantSector = generateSector(SEED, { x: 20, y: 20 });

    const originMaxRate = Math.max(...originSector.nodes.map(n => n.productionRate));
    const distantMinRate = Math.min(...distantSector.nodes.map(n => n.productionRate));

    // Origin: base 1-3, no bonus. Distant (dist=20): base 1-3 + 2 bonus = 3-5
    expect(originMaxRate).toBeLessThanOrEqual(3);
    expect(distantMinRate).toBeGreaterThanOrEqual(3); // at least base 1 + 2 bonus
  });
});

// ---------------------------------------------------------------------------
// distanceDifficultyBonus
// ---------------------------------------------------------------------------

describe('distanceDifficultyBonus', () => {
  it('returns 0 for nodes at the origin', () => {
    expect(distanceDifficultyBonus('n-0.0.0')).toBe(0);
    expect(distanceDifficultyBonus('n-0.0.3')).toBe(0);
  });

  it('returns 0 for nodes within distance 4 of origin', () => {
    expect(distanceDifficultyBonus('n-1.1.0')).toBe(0);
    expect(distanceDifficultyBonus('n-4.0.0')).toBe(0);
  });

  it('returns 1 for nodes at distance 5-9', () => {
    expect(distanceDifficultyBonus('n-5.0.0')).toBe(1);
    expect(distanceDifficultyBonus('n-0.9.0')).toBe(1);
  });

  it('returns 2 for nodes at distance 10-14', () => {
    expect(distanceDifficultyBonus('n-10.0.0')).toBe(2);
  });

  it('caps at 5 for nodes at distance 25+', () => {
    expect(distanceDifficultyBonus('n-25.0.0')).toBe(5);
    expect(distanceDifficultyBonus('n-50.50.0')).toBe(5);
  });

  it('works with negative coordinates', () => {
    expect(distanceDifficultyBonus('n--10.5.0')).toBe(2);
    expect(distanceDifficultyBonus('n-0.-15.0')).toBe(3);
  });

  it('returns 0 for malformed node IDs', () => {
    expect(distanceDifficultyBonus('invalid')).toBe(0);
    expect(distanceDifficultyBonus('')).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// getAdjacentSectors (infinite world adjacency)
// ---------------------------------------------------------------------------

describe('getAdjacentSectors', () => {
  it('returns 4 neighbours for sectors well within bounds', () => {
    const adj = getAdjacentSectors({ x: 0, y: 0 });
    expect(adj).toHaveLength(4);
    expect(adj).toContainEqual({ x: -1, y: 0 });
    expect(adj).toContainEqual({ x: 1, y: 0 });
    expect(adj).toContainEqual({ x: 0, y: -1 });
    expect(adj).toContainEqual({ x: 0, y: 1 });
  });

  it('returns 4 neighbours for sectors at the old grid boundary', () => {
    // In infinite world, (-1,-1) which was a "corner" now has 4 neighbours
    const adj = getAdjacentSectors({ x: -1, y: -1 });
    expect(adj).toHaveLength(4);
  });

  it('clips neighbours at MAX_EXPLORE_RADIUS boundary', () => {
    const adj = getAdjacentSectors({ x: MAX_EXPLORE_RADIUS, y: 0 });
    // Should not include (MAX_EXPLORE_RADIUS + 1, 0) which is out of bounds
    expect(adj).not.toContainEqual({ x: MAX_EXPLORE_RADIUS + 1, y: 0 });
    // But should still have west, north, south
    expect(adj).toContainEqual({ x: MAX_EXPLORE_RADIUS - 1, y: 0 });
  });

  it('corner of explore bounds has only 2 neighbours', () => {
    const adj = getAdjacentSectors({ x: MAX_EXPLORE_RADIUS, y: MAX_EXPLORE_RADIUS });
    expect(adj).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// isInBounds
// ---------------------------------------------------------------------------

describe('isInBounds', () => {
  it('returns true for origin', () => {
    expect(isInBounds({ x: 0, y: 0 })).toBe(true);
  });

  it('returns true for coordinates within radius', () => {
    expect(isInBounds({ x: MAX_EXPLORE_RADIUS, y: 0 })).toBe(true);
    expect(isInBounds({ x: -MAX_EXPLORE_RADIUS, y: MAX_EXPLORE_RADIUS })).toBe(true);
  });

  it('returns false for coordinates beyond radius', () => {
    expect(isInBounds({ x: MAX_EXPLORE_RADIUS + 1, y: 0 })).toBe(false);
    expect(isInBounds({ x: 0, y: -MAX_EXPLORE_RADIUS - 1 })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// SectorManager lazy generation
// ---------------------------------------------------------------------------

describe('SectorManager lazy generation', () => {
  it('initially contains only the starting grid sectors', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);
    expect(sm.getMaterialisedCount()).toBe(GRID_SIZE * GRID_SIZE);
  });

  it('lazily generates sectors on getSector beyond initial grid', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);
    const initialCount = sm.getMaterialisedCount();

    const sector = sm.getSector({ x: 5, y: 5 });
    expect(sector).toBeDefined();
    expect(sector!.coords).toEqual({ x: 5, y: 5 });
    expect(sm.getMaterialisedCount()).toBe(initialCount + 1);
  });

  it('lazily generates sectors on getSectorByKey', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);

    const sector = sm.getSectorByKey('8,8');
    expect(sector).toBeDefined();
    expect(sector!.coords).toEqual({ x: 8, y: 8 });
  });

  it('returns undefined for out-of-bounds sectors', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);

    const sector = sm.getSector({ x: MAX_EXPLORE_RADIUS + 1, y: 0 });
    expect(sector).toBeUndefined();
  });

  it('caches lazily generated sectors', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);

    const first = sm.getSector({ x: 3, y: 3 });
    const second = sm.getSector({ x: 3, y: 3 });
    expect(first).toBe(second); // Same reference
  });

  it('lazily generated sectors are deterministic', () => {
    const worldA = generateWorld(SEED);
    const smA = new SectorManager(worldA, SEED);
    const worldB = generateWorld(SEED);
    const smB = new SectorManager(worldB, SEED);

    const sectorA = smA.getSector({ x: 15, y: -7 });
    const sectorB = smB.getSector({ x: 15, y: -7 });

    expect(sectorA!.terrain).toBe(sectorB!.terrain);
    expect(sectorA!.nodes.map(n => n.nodeId)).toEqual(sectorB!.nodes.map(n => n.nodeId));
  });

  it('findNode works across lazily generated sectors', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);

    // First materialise a sector beyond the grid
    const sector = sm.getSector({ x: 4, y: 4 });
    const nodeId = sector!.nodes[0].nodeId;

    // findNode should find it
    const found = sm.findNode(nodeId);
    expect(found).toBeDefined();
    expect(found!.node.nodeId).toBe(nodeId);
  });

  it('claimNode works on lazily generated sectors', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);

    const sector = sm.getSector({ x: 6, y: 6 });
    const nodeId = sector!.nodes[0].nodeId;

    expect(sm.claimNode(nodeId, 'player1')).toBe(true);
    const found = sm.findNode(nodeId);
    expect(found!.node.owner).toBe('player1');
  });
});
