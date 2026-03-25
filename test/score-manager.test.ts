import { describe, it, expect } from 'vitest';
import { ScoreManager } from '../src/host/score-manager.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState } from '../src/shared/types.js';

const TEST_SEED = 'scoremgrscoremgrscoremgrscoremgrscoremgrscoremgrscoremgrscoremgr';
const PUBKEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PUBKEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PUBKEY_C = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';

function createPlayer(pubkey: string, sectors: string[] = []): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: 'peer-' + pubkey.slice(0, 8),
    inventory: { CRYSTAL: 0, ORE: 0, PLASMA: 0 },
    subscribedSectors: new Set(sectors),
    lastSeenTick: 0,
    joinedTick: 0,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set(),
  };
}

describe('ScoreManager', () => {
  describe('co-builds tracking', () => {
    it('increments and retrieves co-build count', () => {
      const sm = new ScoreManager();
      expect(sm.getCoBuilds(PUBKEY_A)).toBe(0);
      sm.incrementCoBuilds(PUBKEY_A);
      sm.incrementCoBuilds(PUBKEY_A);
      expect(sm.getCoBuilds(PUBKEY_A)).toBe(2);
    });

    it('tracks co-builds independently per player', () => {
      const sm = new ScoreManager();
      sm.incrementCoBuilds(PUBKEY_A);
      sm.incrementCoBuilds(PUBKEY_B);
      sm.incrementCoBuilds(PUBKEY_B);
      expect(sm.getCoBuilds(PUBKEY_A)).toBe(1);
      expect(sm.getCoBuilds(PUBKEY_B)).toBe(2);
    });
  });

  describe('resource transfers tracking', () => {
    it('increments and retrieves transfer count', () => {
      const sm = new ScoreManager();
      expect(sm.getResourceTransfers(PUBKEY_A)).toBe(0);
      sm.incrementResourceTransfers(PUBKEY_A);
      expect(sm.getResourceTransfers(PUBKEY_A)).toBe(1);
    });
  });

  describe('first sector entrant tracking', () => {
    it('records first entrant correctly', () => {
      const sm = new ScoreManager();
      const isFirst = sm.recordSectorEntry(PUBKEY_A, '0,0');
      expect(isFirst).toBe(true);
      expect(sm.isFirstEntrant(PUBKEY_A, '0,0')).toBe(true);
    });

    it('second entrant is not first', () => {
      const sm = new ScoreManager();
      sm.recordSectorEntry(PUBKEY_A, '0,0');
      const isFirst = sm.recordSectorEntry(PUBKEY_B, '0,0');
      expect(isFirst).toBe(false);
      expect(sm.isFirstEntrant(PUBKEY_B, '0,0')).toBe(false);
    });

    it('same player re-entering is not first again', () => {
      const sm = new ScoreManager();
      sm.recordSectorEntry(PUBKEY_A, '0,0');
      const isFirst = sm.recordSectorEntry(PUBKEY_A, '0,0');
      expect(isFirst).toBe(false); // already recorded
    });

    it('counts first entries across multiple sectors', () => {
      const sm = new ScoreManager();
      sm.recordSectorEntry(PUBKEY_A, '0,0');
      sm.recordSectorEntry(PUBKEY_A, '1,0');
      sm.recordSectorEntry(PUBKEY_B, '0,1');
      expect(sm.countFirstSectorEntries(PUBKEY_A)).toBe(2);
      expect(sm.countFirstSectorEntries(PUBKEY_B)).toBe(1);
      expect(sm.countFirstSectorEntries(PUBKEY_C)).toBe(0);
    });
  });

  describe('computeScore', () => {
    it('computes score for player with no activity', () => {
      const sm = new ScoreManager();
      const sectorManager = new SectorManager(generateWorld(TEST_SEED));
      const player = createPlayer(PUBKEY_A);
      const score = sm.computeScore(PUBKEY_A, player, sectorManager, () => []);
      expect(score.territory).toBe(0);
      expect(score.exploration).toBe(0);
      expect(score.cooperation).toBe(0);
      expect(score.overall).toBe(0);
    });

    it('computes exploration score with first-sector entries', () => {
      const sm = new ScoreManager();
      const sectorManager = new SectorManager(generateWorld(TEST_SEED));
      sm.recordSectorEntry(PUBKEY_A, '0,0');
      sm.recordSectorEntry(PUBKEY_A, '1,0');
      const player = createPlayer(PUBKEY_A, ['0,0', '1,0']);
      const score = sm.computeScore(PUBKEY_A, player, sectorManager, () => []);
      // 2 first-sector entries * 2 + 2 unique sectors * 1
      expect(score.exploration).toBe(6);
    });

    it('computes territory score with claimed nodes and structures', () => {
      const sm = new ScoreManager();
      const sectorManager = new SectorManager(generateWorld(TEST_SEED));
      // Claim a node
      const sector = sectorManager.getSectorByKey('0,0')!;
      const node = sector.nodes[0];
      sectorManager.claimNode(node.nodeId, PUBKEY_A);
      // Add a completed structure
      node.structures.push({
        type: 'extractor',
        buildProgress: 100,
        level: 1,
        health: 100,
      });

      const player = createPlayer(PUBKEY_A, ['0,0']);
      player.nodesOwned.add(node.nodeId);
      const score = sm.computeScore(PUBKEY_A, player, sectorManager, () => []);
      // 1 node * 1 + 1 structure * 3
      expect(score.territory).toBe(4);
    });

    it('computes cooperation score', () => {
      const sm = new ScoreManager();
      const sectorManager = new SectorManager(generateWorld(TEST_SEED));
      sm.incrementCoBuilds(PUBKEY_A);
      sm.incrementCoBuilds(PUBKEY_A);
      sm.incrementResourceTransfers(PUBKEY_A);

      const player = createPlayer(PUBKEY_A);
      const mockAlliances = [{ id: 'a1', name: 'test', members: [PUBKEY_A, PUBKEY_B], terms: '', formedTick: 0, expiresAtTick: 100 }];
      const score = sm.computeScore(PUBKEY_A, player, sectorManager, () => mockAlliances);
      // 1 alliance * 5 + 2 co-builds * 2 + 1 transfer * 1
      expect(score.cooperation).toBe(10);
    });
  });

  describe('cleanup', () => {
    it('removes entries for departed players', () => {
      const sm = new ScoreManager();
      sm.incrementCoBuilds(PUBKEY_A);
      sm.incrementCoBuilds(PUBKEY_B);
      sm.incrementResourceTransfers(PUBKEY_A);
      sm.incrementResourceTransfers(PUBKEY_C);

      const activePlayers = new Map<string, PlayerState>();
      activePlayers.set(PUBKEY_B, createPlayer(PUBKEY_B));

      const cleaned = sm.cleanup(activePlayers);
      expect(cleaned).toBe(3); // A's coBuilds, A's transfers, C's transfers
      expect(sm.getCoBuilds(PUBKEY_A)).toBe(0);
      expect(sm.getCoBuilds(PUBKEY_B)).toBe(1);
      expect(sm.getResourceTransfers(PUBKEY_C)).toBe(0);
    });

    it('returns 0 when nothing to clean', () => {
      const sm = new ScoreManager();
      const activePlayers = new Map<string, PlayerState>();
      expect(sm.cleanup(activePlayers)).toBe(0);
    });
  });

  describe('persistence', () => {
    it('restores state from snapshot', () => {
      const sm = new ScoreManager();
      sm.restore({
        coBuildsCount: { [PUBKEY_A]: 3 },
        resourceTransfersCount: { [PUBKEY_B]: 2 },
        firstSectorVisitors: [`${PUBKEY_A}:0,0`, `${PUBKEY_B}:1,1`],
        sectorFirstEntrant: { '0,0': PUBKEY_A, '1,1': PUBKEY_B },
      });

      expect(sm.getCoBuilds(PUBKEY_A)).toBe(3);
      expect(sm.getResourceTransfers(PUBKEY_B)).toBe(2);
      expect(sm.isFirstEntrant(PUBKEY_A, '0,0')).toBe(true);
      expect(sm.isFirstEntrant(PUBKEY_B, '1,1')).toBe(true);
      expect(sm.countFirstSectorEntries(PUBKEY_A)).toBe(1);
    });

    it('handles partial snapshot gracefully', () => {
      const sm = new ScoreManager();
      sm.restore({});
      expect(sm.getCoBuilds(PUBKEY_A)).toBe(0);
    });

    it('round-trips through restore', () => {
      const sm1 = new ScoreManager();
      sm1.incrementCoBuilds(PUBKEY_A);
      sm1.incrementResourceTransfers(PUBKEY_B);
      sm1.recordSectorEntry(PUBKEY_A, '0,0');

      // Simulate persistence
      const snapshot = {
        coBuildsCount: Object.fromEntries(sm1.getCoBuildsMap()),
        resourceTransfersCount: Object.fromEntries(sm1.getResourceTransfersMap()),
        firstSectorVisitors: [...sm1.getFirstSectorVisitors()],
        sectorFirstEntrant: Object.fromEntries(sm1.getSectorFirstEntrant()),
      };

      const sm2 = new ScoreManager();
      sm2.restore(snapshot);

      expect(sm2.getCoBuilds(PUBKEY_A)).toBe(1);
      expect(sm2.getResourceTransfers(PUBKEY_B)).toBe(1);
      expect(sm2.isFirstEntrant(PUBKEY_A, '0,0')).toBe(true);
    });
  });
});
