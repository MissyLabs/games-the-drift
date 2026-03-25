/**
 * Tests for anti-cheat hardening: alliance limits, sector rate limiting,
 * transfer validation, and resource overflow protection.
 */

import { describe, it, expect } from 'vitest';
import {
  MAX_ALLIANCES_PER_PLAYER,
  SECTOR_ENTER_COOLDOWN_MS,
  MAX_RESOURCE_BALANCE,
  MAX_EXPLORE_RADIUS,
} from '../src/shared/constants.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld, isInBounds } from '../src/host/world-generator.js';
import type { Coords } from '../src/shared/types.js';

const SEED = 'c'.repeat(64);

describe('anti-cheat constants', () => {
  it('MAX_ALLIANCES_PER_PLAYER is a reasonable limit', () => {
    expect(MAX_ALLIANCES_PER_PLAYER).toBe(3);
    expect(MAX_ALLIANCES_PER_PLAYER).toBeGreaterThan(0);
  });

  it('SECTOR_ENTER_COOLDOWN_MS prevents rapid scanning', () => {
    expect(SECTOR_ENTER_COOLDOWN_MS).toBe(2_000);
    expect(SECTOR_ENTER_COOLDOWN_MS).toBeGreaterThan(0);
  });

  it('MAX_RESOURCE_BALANCE prevents unbounded accumulation', () => {
    expect(MAX_RESOURCE_BALANCE).toBe(10_000);
  });

  it('MAX_EXPLORE_RADIUS limits world size', () => {
    expect(MAX_EXPLORE_RADIUS).toBe(50);
    expect(MAX_EXPLORE_RADIUS).toBeGreaterThan(0);
  });
});

describe('bounds checking', () => {
  it('rejects coordinates at radius + 1', () => {
    expect(isInBounds({ x: MAX_EXPLORE_RADIUS + 1, y: 0 })).toBe(false);
    expect(isInBounds({ x: 0, y: MAX_EXPLORE_RADIUS + 1 })).toBe(false);
    expect(isInBounds({ x: -(MAX_EXPLORE_RADIUS + 1), y: 0 })).toBe(false);
  });

  it('accepts coordinates at exactly the radius', () => {
    expect(isInBounds({ x: MAX_EXPLORE_RADIUS, y: MAX_EXPLORE_RADIUS })).toBe(true);
    expect(isInBounds({ x: -MAX_EXPLORE_RADIUS, y: -MAX_EXPLORE_RADIUS })).toBe(true);
  });

  it('SectorManager refuses out-of-bounds generation', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);

    expect(sm.getSector({ x: MAX_EXPLORE_RADIUS + 1, y: 0 })).toBeUndefined();
    expect(sm.getSector({ x: 0, y: -(MAX_EXPLORE_RADIUS + 1) })).toBeUndefined();
  });

  it('SectorManager generates at boundary', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);

    const sector = sm.getSector({ x: MAX_EXPLORE_RADIUS, y: 0 });
    expect(sector).toBeDefined();
    expect(sector!.coords).toEqual({ x: MAX_EXPLORE_RADIUS, y: 0 });
  });

  it('large negative coordinates within bounds work', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);

    const sector = sm.getSector({ x: -MAX_EXPLORE_RADIUS, y: -MAX_EXPLORE_RADIUS });
    expect(sector).toBeDefined();
  });
});

describe('sector manager without world seed', () => {
  it('does not lazily generate when no seed is provided', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world); // no seed

    // Beyond the initial grid, should return undefined without seed
    const sector = sm.getSector({ x: 5, y: 5 });
    expect(sector).toBeUndefined();
  });

  it('still returns initial grid sectors without seed', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world);

    const sector = sm.getSector({ x: 0, y: 0 });
    expect(sector).toBeDefined();
  });
});

describe('getSectorByKey edge cases', () => {
  it('handles malformed keys gracefully', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);

    expect(sm.getSectorByKey('invalid')).toBeUndefined();
    expect(sm.getSectorByKey('')).toBeUndefined();
    expect(sm.getSectorByKey('a,b')).toBeUndefined();
  });

  it('parses valid keys correctly', () => {
    const world = generateWorld(SEED);
    const sm = new SectorManager(world, SEED);

    const sector = sm.getSectorByKey('10,-5');
    expect(sector).toBeDefined();
    expect(sector!.coords).toEqual({ x: 10, y: -5 });
  });
});
