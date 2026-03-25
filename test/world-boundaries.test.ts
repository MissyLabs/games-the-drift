/**
 * World generation boundary condition tests.
 *
 * Tests edge cases in world generation, sector materialisation, and
 * explore radius enforcement.
 */
import { describe, it, expect } from 'vitest';
import { generateWorld, generateSeed, generateSectorFromSeed } from '../src/host/world-generator.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { GRID_SIZE } from '../src/shared/constants.js';

describe('World generation boundaries', () => {
  const seed = generateSeed();

  describe('initial grid', () => {
    it('generates exactly GRID_SIZE * GRID_SIZE sectors', () => {
      const sectors = generateWorld(seed);
      expect(sectors.size).toBe(GRID_SIZE * GRID_SIZE);
    });

    it('generates sectors centered on origin', () => {
      const sectors = generateWorld(seed);
      const half = Math.floor(GRID_SIZE / 2);
      for (let x = -half; x <= half; x++) {
        for (let y = -half; y <= half; y++) {
          expect(sectors.has(`${x},${y}`)).toBe(true);
        }
      }
    });

    it('each sector has at least one node', () => {
      const sectors = generateWorld(seed);
      for (const sector of sectors.values()) {
        expect(sector.nodes.length).toBeGreaterThan(0);
      }
    });

    it('each sector has valid terrain type', () => {
      const sectors = generateWorld(seed);
      const validTerrains = ['plains', 'volcanic', 'crystalline', 'barren'];
      for (const sector of sectors.values()) {
        expect(validTerrains).toContain(sector.terrain);
      }
    });

    it('each sector has adjacent sector list', () => {
      const sectors = generateWorld(seed);
      for (const sector of sectors.values()) {
        expect(sector.adjacentSectors).toBeDefined();
        expect(sector.adjacentSectors.length).toBeGreaterThan(0);
      }
    });

    it('all nodes have unique IDs within the world', () => {
      const sectors = generateWorld(seed);
      const nodeIds = new Set<string>();
      for (const sector of sectors.values()) {
        for (const node of sector.nodes) {
          expect(nodeIds.has(node.nodeId)).toBe(false);
          nodeIds.add(node.nodeId);
        }
      }
    });

    it('all unclaimed nodes have challenges', () => {
      const sectors = generateWorld(seed);
      for (const sector of sectors.values()) {
        for (const node of sector.nodes) {
          if (node.owner === null) {
            expect(node.challenge).not.toBeNull();
          }
        }
      }
    });
  });

  describe('deterministic generation', () => {
    it('same seed produces identical worlds', () => {
      const world1 = generateWorld(seed);
      const world2 = generateWorld(seed);

      expect(world1.size).toBe(world2.size);
      for (const [key, sector1] of world1) {
        const sector2 = world2.get(key)!;
        expect(sector1.terrain).toBe(sector2.terrain);
        expect(sector1.nodes.length).toBe(sector2.nodes.length);
        for (let i = 0; i < sector1.nodes.length; i++) {
          expect(sector1.nodes[i].nodeId).toBe(sector2.nodes[i].nodeId);
          expect(sector1.nodes[i].resource).toBe(sector2.nodes[i].resource);
          expect(sector1.nodes[i].productionRate).toBe(sector2.nodes[i].productionRate);
        }
      }
    });

    it('different seeds produce different worlds', () => {
      const seed2 = generateSeed();
      if (seed === seed2) return; // astronomically unlikely
      const world1 = generateWorld(seed);
      const world2 = generateWorld(seed2);

      // At least some sectors should differ
      let differences = 0;
      for (const [key] of world1) {
        const s1 = world1.get(key)!;
        const s2 = world2.get(key)!;
        if (s1.terrain !== s2.terrain) differences++;
      }
      expect(differences).toBeGreaterThan(0);
    });
  });

  describe('SectorManager lazy generation', () => {
    it('generates sectors on demand beyond initial grid', () => {
      const sectors = generateWorld(seed);
      const mgr = new SectorManager(sectors, seed, 50);

      const initialSize = mgr.getMaterialisedCount();
      const farSector = mgr.getSector({ x: 10, y: 10 });
      expect(farSector).not.toBeNull();
      expect(mgr.getMaterialisedCount()).toBe(initialSize + 1);
    });

    it('rejects sectors beyond explore radius', () => {
      const sectors = generateWorld(seed);
      const mgr = new SectorManager(sectors, seed, 5);

      const farSector = mgr.getSector({ x: 100, y: 100 });
      expect(farSector).toBeFalsy();
    });

    it('returns cached sector on second access', () => {
      const sectors = generateWorld(seed);
      const mgr = new SectorManager(sectors, seed, 50);

      const sector1 = mgr.getSector({ x: 15, y: 15 });
      const countAfterFirst = mgr.getMaterialisedCount();
      const sector2 = mgr.getSector({ x: 15, y: 15 });
      expect(mgr.getMaterialisedCount()).toBe(countAfterFirst);
      expect(sector1).toBe(sector2); // Same reference
    });

    it('lazily generated sectors have valid structure', () => {
      const sectors = generateWorld(seed);
      const mgr = new SectorManager(sectors, seed, 50);

      const sector = mgr.getSector({ x: 20, y: -15 })!;
      expect(sector.nodes.length).toBeGreaterThan(0);
      expect(sector.coords).toEqual({ x: 20, y: -15 });
      expect(sector.terrain).toBeTruthy();
      expect(sector.adjacentSectors.length).toBeGreaterThan(0);
    });

    it('lazily generated nodes have unique IDs', () => {
      const sectors = generateWorld(seed);
      const mgr = new SectorManager(sectors, seed, 50);

      const ids = new Set<string>();
      // Check initial sectors
      for (const s of mgr.getAllSectors().values()) {
        for (const n of s.nodes) ids.add(n.nodeId);
      }
      // Generate new sectors and check uniqueness
      for (let x = 5; x <= 10; x++) {
        const sector = mgr.getSector({ x, y: 5 })!;
        for (const n of sector.nodes) {
          expect(ids.has(n.nodeId)).toBe(false);
          ids.add(n.nodeId);
        }
      }
    });
  });

  describe('explore radius boundary', () => {
    it('allows sectors at exact radius', () => {
      const sectors = generateWorld(seed);
      const radius = 10;
      const mgr = new SectorManager(sectors, seed, radius);

      const atRadius = mgr.getSector({ x: radius, y: 0 });
      expect(atRadius).not.toBeNull();
    });

    it('rejects sectors at radius + 1', () => {
      const sectors = generateWorld(seed);
      const radius = 10;
      const mgr = new SectorManager(sectors, seed, radius);

      const beyondRadius = mgr.getSector({ x: radius + 1, y: 0 });
      expect(beyondRadius).toBeFalsy();
    });

    it('handles negative coordinates within radius', () => {
      const sectors = generateWorld(seed);
      const mgr = new SectorManager(sectors, seed, 20);

      const negative = mgr.getSector({ x: -15, y: -15 });
      expect(negative).not.toBeNull();
    });

    it('radius 0 uses default', () => {
      const sectors = generateWorld(seed);
      const mgr = new SectorManager(sectors, seed, 0);

      // With radius 0, should use the constant default (50)
      const farSector = mgr.getSector({ x: 40, y: 0 });
      expect(farSector).not.toBeNull();
    });
  });
});

describe('generateSeed', () => {
  it('produces 64-character hex strings', () => {
    const seed = generateSeed();
    expect(seed.length).toBe(64);
    expect(seed).toMatch(/^[0-9a-f]+$/);
  });

  it('produces unique seeds', () => {
    const seeds = new Set(Array.from({ length: 10 }, () => generateSeed()));
    expect(seeds.size).toBe(10);
  });
});
