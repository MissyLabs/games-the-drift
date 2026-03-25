/**
 * Tests for world generation determinism and edge cases.
 *
 * Verifies that the world generator produces identical output
 * from the same seed, handles edge cases, and generates valid
 * sector data.
 */

import { describe, it, expect } from 'vitest';
import { generateWorld, generateSeed, generateChallenge } from '../src/host/world-generator.js';
import { SectorManager } from '../src/host/sector-manager.js';
import type { SectorState, NodeState } from '../src/shared/types.js';
import { GRID_SIZE } from '../src/shared/constants.js';

const SEED = '0'.repeat(64);
const SEED_B = '1'.repeat(64);

describe('World generation determinism', () => {
  it('same seed produces identical worlds', () => {
    const w1 = generateWorld(SEED);
    const w2 = generateWorld(SEED);

    expect(w1.size).toBe(w2.size);

    for (const [key, s1] of w1) {
      const s2 = w2.get(key);
      expect(s2).toBeDefined();
      expect(s1.coords).toEqual(s2!.coords);
      expect(s1.terrain).toBe(s2!.terrain);
      expect(s1.nodes.length).toBe(s2!.nodes.length);

      for (let i = 0; i < s1.nodes.length; i++) {
        expect(s1.nodes[i].nodeId).toBe(s2!.nodes[i].nodeId);
        expect(s1.nodes[i].resource).toBe(s2!.nodes[i].resource);
        expect(s1.nodes[i].productionRate).toBe(s2!.nodes[i].productionRate);
      }
    }
  });

  it('different seeds produce different worlds', () => {
    const w1 = generateWorld(SEED);
    const w2 = generateWorld(SEED_B);

    // At least some terrain types or node IDs should differ
    let differences = 0;
    for (const [key, s1] of w1) {
      const s2 = w2.get(key);
      if (s2 && s1.terrain !== s2.terrain) differences++;
    }
    expect(differences).toBeGreaterThan(0);
  });

  it('generates expected grid size', () => {
    const world = generateWorld(SEED);
    expect(world.size).toBe(GRID_SIZE * GRID_SIZE);
  });

  it('all sectors have valid terrain types', () => {
    const validTerrains = ['plains', 'mountains', 'forest', 'desert', 'swamp', 'crystalline', 'volcanic', 'tundra', 'barren'];
    const world = generateWorld(SEED);
    for (const sector of world.values()) {
      expect(validTerrains).toContain(sector.terrain);
    }
  });

  it('all sectors have at least one node', () => {
    const world = generateWorld(SEED);
    for (const sector of world.values()) {
      expect(sector.nodes.length).toBeGreaterThan(0);
    }
  });

  it('all nodes start unclaimed with active challenges', () => {
    const world = generateWorld(SEED);
    for (const sector of world.values()) {
      for (const node of sector.nodes) {
        expect(node.owner).toBeNull();
        expect(node.challenge).not.toBeNull();
        expect(node.structures).toEqual([]);
      }
    }
  });

  it('node IDs are unique across all sectors', () => {
    const world = generateWorld(SEED);
    const allIds = new Set<string>();
    for (const sector of world.values()) {
      for (const node of sector.nodes) {
        expect(allIds.has(node.nodeId)).toBe(false);
        allIds.add(node.nodeId);
      }
    }
  });

  it('seed generation produces valid 64-char hex', () => {
    for (let i = 0; i < 5; i++) {
      const seed = generateSeed();
      expect(seed).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('seed generation produces unique seeds', () => {
    const seeds = new Set<string>();
    for (let i = 0; i < 10; i++) {
      seeds.add(generateSeed());
    }
    expect(seeds.size).toBe(10);
  });

  it('challenges are deterministic for same seed/node/tick', () => {
    const c1 = generateChallenge(SEED, 'node-0', 5, 0);
    const c2 = generateChallenge(SEED, 'node-0', 5, 0);
    expect(c1).toEqual(c2);
  });
});

describe('SectorManager lazy generation', () => {
  it('generates new sectors on demand within radius', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED, 10);

    // Request a sector outside the initial 3x3 grid
    const sector = sm.getSector({ x: 3, y: 3 });
    expect(sector).not.toBeNull();
    expect(sector!.coords).toEqual({ x: 3, y: 3 });
  });

  it('rejects sectors outside explore radius', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED, 5);

    const sector = sm.getSector({ x: 100, y: 100 });
    expect(sector).toBeUndefined();
  });

  it('tracks materialised sector count', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED, 10);

    const initial = sm.getMaterialisedCount();
    sm.getSector({ x: 5, y: 5 });
    expect(sm.getMaterialisedCount()).toBe(initial + 1);
  });
});
