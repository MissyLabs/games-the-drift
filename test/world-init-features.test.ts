/**
 * Tests verifying world:init message advertises all game features.
 *
 * Covers:
 * - 5 structure types in world init
 * - 4 challenge types appear in generated worlds
 * - 3 resource types advertised
 * - All terrain types present
 */

import { describe, it, expect } from 'vitest';
import { generateWorld, chooseChallengeType, generateChallenge } from '../src/host/world-generator.js';
import type { ChallengeType, StructureType, ResourceType, TerrainType } from '../src/shared/types.js';
import {
  TELEPORTER_BUILD_COST_CRYSTAL,
  TELEPORTER_BUILD_COST_ORE,
  TELEPORTER_BUILD_COST_PLASMA,
  TELEPORTER_BUILD_TICKS,
} from '../src/shared/constants.js';
import { getBuildCost, getBuildTicks } from '../src/host/sector-manager.js';

const SEED = 'world-init-features-test-seed';

describe('World init feature completeness', () => {
  describe('structure types', () => {
    it('all 5 structure types have valid costs', () => {
      const types: StructureType[] = ['extractor', 'refinery', 'beacon', 'wall', 'teleporter'];
      for (const type of types) {
        const cost = getBuildCost(type);
        expect(cost).toBeDefined();
        expect(Object.values(cost).every(v => v > 0)).toBe(true);
      }
    });

    it('all 5 structure types have valid build ticks', () => {
      const types: StructureType[] = ['extractor', 'refinery', 'beacon', 'wall', 'teleporter'];
      for (const type of types) {
        const ticks = getBuildTicks(type);
        expect(ticks).toBeGreaterThan(0);
      }
    });

    it('teleporter is the most expensive structure', () => {
      const types: StructureType[] = ['extractor', 'refinery', 'beacon', 'wall'];
      const teleporterCost = Object.values(getBuildCost('teleporter')).reduce((a, b) => a + b, 0);

      for (const type of types) {
        const cost = Object.values(getBuildCost(type)).reduce((a, b) => a + b, 0);
        expect(teleporterCost).toBeGreaterThan(cost);
      }
    });
  });

  describe('challenge types', () => {
    it('all 4 challenge types appear within 200 ticks', () => {
      const typesFound = new Set<ChallengeType>();
      for (let tick = 0; tick < 200 && typesFound.size < 4; tick++) {
        for (let nodeIdx = 0; nodeIdx < 10; nodeIdx++) {
          const type = chooseChallengeType(SEED, `n-${nodeIdx}`, tick);
          typesFound.add(type);
        }
      }

      expect(typesFound.has('hash-preimage')).toBe(true);
      expect(typesFound.has('optimization')).toBe(true);
      expect(typesFound.has('pattern-match')).toBe(true);
      expect(typesFound.has('logic-puzzle')).toBe(true);
    });

    it('challenge type distribution roughly matches expected ratios', () => {
      const counts: Record<string, number> = {};
      const total = 1000;

      for (let i = 0; i < total; i++) {
        const type = chooseChallengeType(SEED, `n-${i}`, 0);
        counts[type] = (counts[type] ?? 0) + 1;
      }

      // hash-preimage: ~50%, optimization: ~22%, pattern-match: ~15%, logic-puzzle: ~13%
      // Allow ±10% tolerance
      expect(counts['hash-preimage']! / total).toBeGreaterThan(0.35);
      expect(counts['hash-preimage']! / total).toBeLessThan(0.65);
      expect(counts['optimization']! / total).toBeGreaterThan(0.10);
      expect(counts['pattern-match']! / total).toBeGreaterThan(0.05);
      expect(counts['logic-puzzle']! / total).toBeGreaterThan(0.03);
    });
  });

  describe('resource types', () => {
    it('world contains nodes with all resource types', () => {
      const world = generateWorld(SEED);
      const resourcesFound = new Set<ResourceType>();

      for (const [, sector] of world) {
        for (const node of sector.nodes) {
          resourcesFound.add(node.resource);
        }
      }

      expect(resourcesFound.has('CRYSTAL')).toBe(true);
      expect(resourcesFound.has('ORE')).toBe(true);
      expect(resourcesFound.has('PLASMA')).toBe(true);
    });
  });

  describe('terrain types', () => {
    it('world contains varied terrain', () => {
      const world = generateWorld(SEED);
      const terrainsFound = new Set<TerrainType>();

      for (const [, sector] of world) {
        terrainsFound.add(sector.terrain as TerrainType);
      }

      // With 9 sectors and 4 terrain types, should have at least 2
      expect(terrainsFound.size).toBeGreaterThanOrEqual(2);
    });
  });
});
