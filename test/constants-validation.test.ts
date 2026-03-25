/**
 * Constants validation tests.
 *
 * Verifies that game constants are properly defined, within expected
 * ranges, and consistent with each other.
 */

import { describe, it, expect } from 'vitest';
import {
  GAME_TAG,
  SPECTATE_TAG,
  sectorTag,
  TICK_INTERVAL,
  GRID_SIZE,
  DECAY_THRESHOLD,
  MAX_STRUCTURES_PER_NODE,
  CHALLENGE_DIFFICULTY_BASE,
  EXTRACTOR_BUILD_COST,
  EXTRACTOR_PRODUCTION_RATE,
  EXTRACTOR_BUILD_TICKS,
  REFINERY_BUILD_COST_CRYSTAL,
  REFINERY_BUILD_COST_ORE,
  REFINERY_PRODUCTION_RATE,
  REFINERY_BUILD_TICKS,
  BEACON_BUILD_COST,
  BEACON_BONUS_RATE,
  BEACON_BUILD_TICKS,
  WALL_BUILD_COST_CRYSTAL,
  WALL_BUILD_COST_ORE,
  WALL_BUILD_TICKS,
  WALL_DECAY_RESISTANCE,
  DECAY_HEALTH_PER_TICK,
  REPAIR_HEALTH_PER_TICK,
  MAX_RESOURCE_BALANCE,
  MAX_EXPLORE_RADIUS,
  MAX_STRUCTURE_LEVEL,
  UPGRADE_COST_MULTIPLIER,
  MAX_ALLIANCES_PER_PLAYER,
  CRAFTING_RECIPES,
  SCORE_WEIGHT_TERRITORY,
  SCORE_WEIGHT_EXPLORATION,
  SCORE_WEIGHT_COOPERATION,
  SCORE_NODE_CLAIMED,
  SCORE_STRUCTURE_BUILT,
  SCORE_MAX_LEVEL_STRUCTURE,
  SCORE_FIRST_SECTOR,
  SCORE_UNIQUE_SECTOR,
  SCORE_ALLIANCE_FORMED,
  SCORE_CO_BUILD,
  SCORE_RESOURCE_TRANSFER,
} from '../src/shared/constants.js';
import { RESOURCE_TYPES } from '../src/shared/types.js';

describe('Tag constants', () => {
  it('GAME_TAG is game:drift', () => {
    expect(GAME_TAG).toBe('game:drift');
  });

  it('SPECTATE_TAG is game:drift/spectate', () => {
    expect(SPECTATE_TAG).toBe('game:drift/spectate');
  });

  it('sectorTag generates correct format', () => {
    expect(sectorTag(0, 0)).toBe('game:drift/sector:0,0');
    expect(sectorTag(1, -2)).toBe('game:drift/sector:1,-2');
    expect(sectorTag(-3, 5)).toBe('game:drift/sector:-3,5');
  });
});

describe('Game mechanics constants', () => {
  it('TICK_INTERVAL is 60 seconds', () => {
    expect(TICK_INTERVAL).toBe(60_000);
  });

  it('GRID_SIZE is 3 (3x3 = 9 sectors)', () => {
    expect(GRID_SIZE).toBe(3);
  });

  it('DECAY_THRESHOLD is 5 ticks', () => {
    expect(DECAY_THRESHOLD).toBe(5);
  });

  it('MAX_STRUCTURES_PER_NODE is 3', () => {
    expect(MAX_STRUCTURES_PER_NODE).toBe(3);
  });

  it('CHALLENGE_DIFFICULTY_BASE is 18', () => {
    expect(CHALLENGE_DIFFICULTY_BASE).toBe(18);
  });

  it('MAX_STRUCTURE_LEVEL is 3', () => {
    expect(MAX_STRUCTURE_LEVEL).toBe(3);
  });

  it('MAX_EXPLORE_RADIUS is 50', () => {
    expect(MAX_EXPLORE_RADIUS).toBe(50);
  });

  it('MAX_RESOURCE_BALANCE is 10000', () => {
    expect(MAX_RESOURCE_BALANCE).toBe(10_000);
  });

  it('MAX_ALLIANCES_PER_PLAYER is 3', () => {
    expect(MAX_ALLIANCES_PER_PLAYER).toBe(3);
  });
});

describe('Structure cost constants', () => {
  it('extractor costs CRYSTAL only', () => {
    expect(EXTRACTOR_BUILD_COST).toBeGreaterThan(0);
  });

  it('refinery costs both CRYSTAL and ORE', () => {
    expect(REFINERY_BUILD_COST_CRYSTAL).toBeGreaterThan(0);
    expect(REFINERY_BUILD_COST_ORE).toBeGreaterThan(0);
  });

  it('beacon costs CRYSTAL', () => {
    expect(BEACON_BUILD_COST).toBeGreaterThan(0);
  });

  it('wall costs CRYSTAL and ORE', () => {
    expect(WALL_BUILD_COST_CRYSTAL).toBeGreaterThan(0);
    expect(WALL_BUILD_COST_ORE).toBeGreaterThan(0);
  });

  it('all build ticks are positive', () => {
    expect(EXTRACTOR_BUILD_TICKS).toBeGreaterThan(0);
    expect(REFINERY_BUILD_TICKS).toBeGreaterThan(0);
    expect(BEACON_BUILD_TICKS).toBeGreaterThan(0);
    expect(WALL_BUILD_TICKS).toBeGreaterThan(0);
  });
});

describe('Production and decay constants', () => {
  it('extractor production rate is positive', () => {
    expect(EXTRACTOR_PRODUCTION_RATE).toBeGreaterThan(0);
  });

  it('refinery production rate is positive', () => {
    expect(REFINERY_PRODUCTION_RATE).toBeGreaterThan(0);
  });

  it('beacon bonus rate is positive', () => {
    expect(BEACON_BONUS_RATE).toBeGreaterThan(0);
  });

  it('decay health per tick is positive', () => {
    expect(DECAY_HEALTH_PER_TICK).toBeGreaterThan(0);
  });

  it('repair health per tick is positive', () => {
    expect(REPAIR_HEALTH_PER_TICK).toBeGreaterThan(0);
  });

  it('wall decay resistance is between 0 and 1', () => {
    expect(WALL_DECAY_RESISTANCE).toBeGreaterThan(0);
    expect(WALL_DECAY_RESISTANCE).toBeLessThan(1);
  });

  it('upgrade cost multiplier is > 1', () => {
    expect(UPGRADE_COST_MULTIPLIER).toBeGreaterThan(1);
  });
});

describe('Scoring weight constants', () => {
  it('score weights sum to 1.0', () => {
    const sum = SCORE_WEIGHT_TERRITORY + SCORE_WEIGHT_EXPLORATION + SCORE_WEIGHT_COOPERATION;
    expect(sum).toBeCloseTo(1.0, 10);
  });

  it('all score point values are positive', () => {
    expect(SCORE_NODE_CLAIMED).toBeGreaterThan(0);
    expect(SCORE_STRUCTURE_BUILT).toBeGreaterThan(0);
    expect(SCORE_MAX_LEVEL_STRUCTURE).toBeGreaterThan(0);
    expect(SCORE_FIRST_SECTOR).toBeGreaterThan(0);
    expect(SCORE_UNIQUE_SECTOR).toBeGreaterThan(0);
    expect(SCORE_ALLIANCE_FORMED).toBeGreaterThan(0);
    expect(SCORE_CO_BUILD).toBeGreaterThan(0);
    expect(SCORE_RESOURCE_TRANSFER).toBeGreaterThan(0);
  });

  it('max-level structure worth more than regular structure', () => {
    expect(SCORE_MAX_LEVEL_STRUCTURE).toBeGreaterThan(SCORE_STRUCTURE_BUILT);
  });

  it('first-sector worth more than unique-sector', () => {
    expect(SCORE_FIRST_SECTOR).toBeGreaterThan(SCORE_UNIQUE_SECTOR);
  });
});

describe('Crafting recipes', () => {
  it('has 4 recipes', () => {
    expect(CRAFTING_RECIPES.length).toBe(4);
  });

  it('all recipes have required fields', () => {
    for (const recipe of CRAFTING_RECIPES) {
      expect(recipe.id).toBeDefined();
      expect(recipe.name).toBeDefined();
      expect(recipe.inputs).toBeDefined();
      expect(recipe.outputs).toBeDefined();
      expect(recipe.requiredStructure).toBe('refinery');
      expect(recipe.minLevel).toBeGreaterThan(0);
      expect(recipe.craftTicks).toBeGreaterThan(0);
    }
  });

  it('all recipe inputs and outputs use valid resource types', () => {
    const validTypes = new Set(RESOURCE_TYPES);
    for (const recipe of CRAFTING_RECIPES) {
      for (const key of Object.keys(recipe.inputs)) {
        expect(validTypes.has(key as any)).toBe(true);
      }
      for (const key of Object.keys(recipe.outputs)) {
        expect(validTypes.has(key as any)).toBe(true);
      }
    }
  });

  it('all recipe IDs are unique', () => {
    const ids = CRAFTING_RECIPES.map(r => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('recipe min levels are within structure level range', () => {
    for (const recipe of CRAFTING_RECIPES) {
      expect(recipe.minLevel).toBeGreaterThanOrEqual(1);
      expect(recipe.minLevel).toBeLessThanOrEqual(MAX_STRUCTURE_LEVEL);
    }
  });
});

describe('Resource types', () => {
  it('has 3 resource types', () => {
    expect(RESOURCE_TYPES.length).toBe(3);
  });

  it('includes CRYSTAL, ORE, PLASMA', () => {
    expect(RESOURCE_TYPES).toContain('CRYSTAL');
    expect(RESOURCE_TYPES).toContain('ORE');
    expect(RESOURCE_TYPES).toContain('PLASMA');
  });
});
