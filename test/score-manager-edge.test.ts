/**
 * ScoreManager edge case tests.
 *
 * Tests score computation, co-build tracking, resource transfer tracking,
 * first-sector-entrant tracking, and cleanup.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { ScoreManager } from '../src/host/score-manager.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld, generateSeed } from '../src/host/world-generator.js';
import type { PlayerState, Alliance } from '../src/shared/types.js';

const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    peerId: 'peer-a',
    joinedTick: 0,
    lastSeenTick: 0,
    inventory: {},
    nodesOwned: new Set(),
    sectorsExplored: new Set(),
    subscribedSectors: new Set(),
    ...overrides,
  } as PlayerState;
}

describe('ScoreManager', () => {
  let scoreManager: ScoreManager;

  beforeEach(() => {
    scoreManager = new ScoreManager();
  });

  describe('co-build tracking', () => {
    it('starts at 0', () => {
      expect(scoreManager.getCoBuilds(PUBKEY_A)).toBe(0);
    });

    it('increments co-builds', () => {
      scoreManager.incrementCoBuilds(PUBKEY_A);
      scoreManager.incrementCoBuilds(PUBKEY_A);
      expect(scoreManager.getCoBuilds(PUBKEY_A)).toBe(2);
    });

    it('tracks co-builds per player', () => {
      scoreManager.incrementCoBuilds(PUBKEY_A);
      scoreManager.incrementCoBuilds(PUBKEY_B);
      scoreManager.incrementCoBuilds(PUBKEY_B);
      expect(scoreManager.getCoBuilds(PUBKEY_A)).toBe(1);
      expect(scoreManager.getCoBuilds(PUBKEY_B)).toBe(2);
    });
  });

  describe('resource transfer tracking', () => {
    it('starts at 0', () => {
      expect(scoreManager.getResourceTransfers(PUBKEY_A)).toBe(0);
    });

    it('increments transfers', () => {
      scoreManager.incrementResourceTransfers(PUBKEY_A);
      expect(scoreManager.getResourceTransfers(PUBKEY_A)).toBe(1);
    });
  });

  describe('sector entry tracking', () => {
    it('records first entrant for sector', () => {
      scoreManager.recordSectorEntry(PUBKEY_A, '0,0');
      const firstVisitors = scoreManager.getFirstSectorVisitors();
      expect(firstVisitors.has(`${PUBKEY_A}:0,0`)).toBe(true);
    });

    it('does not override first entrant', () => {
      scoreManager.recordSectorEntry(PUBKEY_A, '0,0');
      scoreManager.recordSectorEntry(PUBKEY_B, '0,0');
      const entrant = scoreManager.getSectorFirstEntrant();
      expect(entrant.get('0,0')).toBe(PUBKEY_A);
    });

    it('tracks first entrants for different sectors', () => {
      scoreManager.recordSectorEntry(PUBKEY_A, '0,0');
      scoreManager.recordSectorEntry(PUBKEY_B, '1,0');
      const entrant = scoreManager.getSectorFirstEntrant();
      expect(entrant.get('0,0')).toBe(PUBKEY_A);
      expect(entrant.get('1,0')).toBe(PUBKEY_B);
    });
  });

  describe('computeScore', () => {
    it('returns score with all categories', () => {
      const seed = generateSeed();
      const sectors = generateWorld(seed);
      const sectorManager = new SectorManager(sectors, seed, 50);

      const player = makePlayer({
        nodesOwned: new Set(['n1']),
        sectorsExplored: new Set(['0,0', '1,0']),
      });

      const score = scoreManager.computeScore(
        PUBKEY_A, player, sectorManager, () => [],
      );

      expect(score).toHaveProperty('territory');
      expect(score).toHaveProperty('exploration');
      expect(score).toHaveProperty('cooperation');
      expect(score).toHaveProperty('overall');
    });

    it('returns zero scores for empty player', () => {
      const seed = generateSeed();
      const sectors = generateWorld(seed);
      const sectorManager = new SectorManager(sectors, seed, 50);

      const player = makePlayer();
      const score = scoreManager.computeScore(
        PUBKEY_A, player, sectorManager, () => [],
      );

      expect(score.territory).toBe(0);
    });

    it('awards exploration points for explored sectors', () => {
      const seed = generateSeed();
      const sectors = generateWorld(seed);
      const sectorManager = new SectorManager(sectors, seed, 50);

      const player = makePlayer({
        sectorsExplored: new Set(['0,0', '1,0', '0,1', '-1,0', '0,-1']),
      });
      scoreManager.recordSectorEntry(PUBKEY_A, '0,0');

      const score = scoreManager.computeScore(
        PUBKEY_A, player, sectorManager, () => [],
      );

      expect(score.exploration).toBeGreaterThan(0);
    });
  });

  describe('cleanup', () => {
    it('removes departed players from tracking maps', () => {
      scoreManager.incrementCoBuilds(PUBKEY_A);
      scoreManager.incrementCoBuilds(PUBKEY_B);
      scoreManager.incrementResourceTransfers(PUBKEY_A);

      // Cleanup: only PUBKEY_B remains active
      const activePlayers = new Map<string, PlayerState>();
      activePlayers.set(PUBKEY_B, makePlayer());

      const cleaned = scoreManager.cleanup(activePlayers);

      expect(scoreManager.getCoBuilds(PUBKEY_A)).toBe(0); // Removed
      expect(scoreManager.getCoBuilds(PUBKEY_B)).toBe(1); // Kept
      expect(cleaned).toBeGreaterThan(0);
    });
  });

  describe('persistence maps', () => {
    it('exposes co-builds map', () => {
      scoreManager.incrementCoBuilds(PUBKEY_A);
      const map = scoreManager.getCoBuildsMap();
      expect(map.get(PUBKEY_A)).toBe(1);
    });

    it('exposes resource transfers map', () => {
      scoreManager.incrementResourceTransfers(PUBKEY_A);
      const map = scoreManager.getResourceTransfersMap();
      expect(map.get(PUBKEY_A)).toBe(1);
    });
  });

  describe('restore', () => {
    it('restores from snapshot', () => {
      const snapshot = {
        coBuildsCount: { [PUBKEY_A]: 5 },
        resourceTransfersCount: { [PUBKEY_B]: 3 },
        firstSectorVisitors: [`${PUBKEY_A}:0,0`],
        sectorFirstEntrant: { '0,0': PUBKEY_A },
      };

      scoreManager.restore(snapshot);

      expect(scoreManager.getCoBuilds(PUBKEY_A)).toBe(5);
      expect(scoreManager.getResourceTransfers(PUBKEY_B)).toBe(3);
      expect(scoreManager.isFirstEntrant(PUBKEY_A, '0,0')).toBe(true);
    });
  });
});
