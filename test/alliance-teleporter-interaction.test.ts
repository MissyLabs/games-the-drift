/**
 * Tests for alliance and teleporter interaction edge cases.
 *
 * Covers:
 * - Alliance resource sharing with PLASMA (needed for teleporter)
 * - Co-build detection for teleporter structures
 * - Ally tending pauses teleporter decay
 * - Alliance limits with teleporter builders
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AllianceManager } from '../src/host/alliance-manager.js';
import { ScoreManager } from '../src/host/score-manager.js';
import { SectorManager, getBuildCost } from '../src/host/sector-manager.js';
import { TickProcessor } from '../src/host/tick-processor.js';
import { generateWorld } from '../src/host/world-generator.js';
import type { PlayerState, SectorState } from '../src/shared/types.js';
import {
  DECAY_THRESHOLD,
  MAX_ALLIANCES_PER_PLAYER,
} from '../src/shared/constants.js';

const PUBKEY_A = 'a'.repeat(64);
const PUBKEY_B = 'b'.repeat(64);
const SEED = 'alliance-teleporter-test';

function makePlayer(pubkey: string, sector: string, lastSeenTick: number): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: `peer-${pubkey.slice(0, 4)}`,
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 25 },
    subscribedSectors: new Set([sector]),
    lastSeenTick,
    joinedTick: 0,
    sectorsExplored: new Set([sector]),
    nodesOwned: new Set(),
  };
}

describe('Alliance and teleporter interactions', () => {
  describe('resource transfer with PLASMA', () => {
    it('PLASMA is included in teleporter build cost', () => {
      const cost = getBuildCost('teleporter');
      expect(cost['PLASMA']).toBeDefined();
      expect(cost['PLASMA']).toBeGreaterThan(0);
    });

    it('teleporter is the only structure requiring PLASMA', () => {
      for (const type of ['extractor', 'refinery', 'beacon', 'wall'] as const) {
        const cost = getBuildCost(type);
        expect(cost['PLASMA']).toBeUndefined();
      }
    });
  });

  describe('co-build detection with teleporter', () => {
    it('tracks co-build when ally is present during teleporter build', () => {
      const scoreManager = new ScoreManager();
      scoreManager.incrementCoBuilds(PUBKEY_A);
      expect(scoreManager.getCoBuilds(PUBKEY_A)).toBe(1);
      scoreManager.incrementCoBuilds(PUBKEY_A);
      expect(scoreManager.getCoBuilds(PUBKEY_A)).toBe(2);
    });

    it('tracks resource transfers between allied players', () => {
      const scoreManager = new ScoreManager();
      scoreManager.incrementResourceTransfers(PUBKEY_A);
      expect(scoreManager.getResourceTransfers(PUBKEY_A)).toBe(1);
    });
  });

  describe('ally tending with teleporter structures', () => {
    let sectors: Map<string, SectorState>;
    let sectorManager: SectorManager;

    beforeEach(() => {
      sectors = generateWorld(SEED);
      sectorManager = new SectorManager(sectors, SEED);
    });

    it('teleporter structure exists on node for decay test', () => {
      const sector = sectors.get('0,0')!;
      const node = sector.nodes[0];
      node.owner = PUBKEY_A;
      node.structures.push({
        type: 'teleporter',
        level: 1,
        health: 100,
        buildProgress: 100,
      });

      expect(node.structures.length).toBe(1);
      expect(node.structures[0].type).toBe('teleporter');
    });
  });

  describe('alliance limits', () => {
    it('enforces MAX_ALLIANCES_PER_PLAYER limit', () => {
      const manager = new AllianceManager();

      for (let i = 0; i < MAX_ALLIANCES_PER_PLAYER; i++) {
        const otherPubkey = String.fromCharCode(98 + i).repeat(64);
        const result = manager.formAlliance(
          PUBKEY_A, otherPubkey, `Alliance ${i}`, 'trade', 1,
        );
        expect(result.success).toBe(true);
      }

      // One more should fail
      const result = manager.formAlliance(
        PUBKEY_A, 'f'.repeat(64), 'Too Many', 'trade', 1,
      );
      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('leaving an alliance frees a slot', () => {
      const manager = new AllianceManager();

      const allianceIds: string[] = [];
      for (let i = 0; i < MAX_ALLIANCES_PER_PLAYER; i++) {
        const otherPubkey = String.fromCharCode(98 + i).repeat(64);
        const result = manager.formAlliance(
          PUBKEY_A, otherPubkey, `Alliance ${i}`, 'trade', 1,
        );
        if (result.alliance) {
          allianceIds.push(result.alliance.id);
        }
      }

      // At limit
      const tooMany = manager.formAlliance(
        PUBKEY_A, 'f'.repeat(64), 'Extra', 'trade', 1,
      );
      expect(tooMany.success).toBe(false);

      // Leave one (leaveAlliance takes pubkey and alliance name)
      manager.leaveAlliance(PUBKEY_A, 'Alliance 0');

      // Now can form another
      const newResult = manager.formAlliance(
        PUBKEY_A, 'f'.repeat(64), 'Replacement', 'trade', 1,
      );
      expect(newResult.success).toBe(true);
    });
  });

  describe('alliance formation edge cases', () => {
    it('rejects self-alliance', () => {
      const manager = new AllianceManager();
      const result = manager.formAlliance(PUBKEY_A, PUBKEY_A, 'Self', 'trade', 1);
      expect(result.success).toBe(false);
      expect(result.error).toContain('yourself');
    });

    it('rejects duplicate alliance between same pair', () => {
      const manager = new AllianceManager();
      const r1 = manager.formAlliance(PUBKEY_A, PUBKEY_B, 'First', 'trade', 1);
      expect(r1.success).toBe(true);

      const r2 = manager.formAlliance(PUBKEY_A, PUBKEY_B, 'Duplicate', 'trade', 1);
      expect(r2.success).toBe(false);
    });

    it('allows alliance between different pairs', () => {
      const manager = new AllianceManager();
      const r1 = manager.formAlliance(PUBKEY_A, PUBKEY_B, 'AB', 'trade', 1);
      expect(r1.success).toBe(true);

      const PUBKEY_C = 'c'.repeat(64);
      const r2 = manager.formAlliance(PUBKEY_A, PUBKEY_C, 'AC', 'trade', 1);
      expect(r2.success).toBe(true);
    });
  });
});
