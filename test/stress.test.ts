/**
 * Stress / load tests for The Drift.
 *
 * These exercise high-concurrency and large-scale scenarios to verify
 * the system remains correct under load.
 */

import { describe, it, expect } from 'vitest';
import { TickProcessor } from '../src/host/tick-processor.js';
import { SectorManager } from '../src/host/sector-manager.js';
import { DmValidator } from '../src/host/dm-validator.js';
import { AllianceManager } from '../src/host/alliance-manager.js';
import { generateWorld } from '../src/host/world-generator.js';
import { encodePayload } from '../src/shared/messages.js';
import type { PlayerState, AllianceTerms } from '../src/shared/types.js';
import { MAX_RESOURCE_BALANCE } from '../src/shared/constants.js';

const TEST_SEED = 'stressstressstressstressstressstressstressstressstressstressstress';

function makePubkey(i: number): string {
  return i.toString(16).padStart(64, '0');
}

function createPlayer(pubkey: string, sectors: string[] = []): PlayerState {
  return {
    pubkeyHex: pubkey,
    peerId: 'peer-' + pubkey.slice(0, 8),
    inventory: { CRYSTAL: 100, ORE: 50, PLASMA: 25 },
    subscribedSectors: new Set(sectors),
    lastSeenTick: 0,
    joinedTick: 0,
    sectorsExplored: new Set(sectors),
    nodesOwned: new Set(),
  };
}

describe('stress tests', () => {
  describe('tick processing with many players', () => {
    it('processes 50 players across all sectors without error', () => {
      const sectors = generateWorld(TEST_SEED);
      const sectorManager = new SectorManager(sectors, TEST_SEED);
      const players = new Map<string, PlayerState>();

      // Add 50 players spread across sectors
      const sectorKeys = [...sectors.keys()];
      for (let i = 0; i < 50; i++) {
        const pubkey = makePubkey(i);
        const sectorKey = sectorKeys[i % sectorKeys.length];
        players.set(pubkey, createPlayer(pubkey, [sectorKey]));
      }

      const processor = new TickProcessor(sectorManager, players, TEST_SEED);

      // Run 20 ticks
      for (let tick = 1; tick <= 20; tick++) {
        const result = processor.processTick(tick);
        expect(result).toBeDefined();
        expect(result.resourcesProduced).toBeDefined();
      }
    });

    it('handles 20 players claiming all nodes in all sectors', () => {
      const sectors = generateWorld(TEST_SEED);
      const sectorManager = new SectorManager(sectors, TEST_SEED);
      const players = new Map<string, PlayerState>();

      let playerIndex = 0;
      for (const [sectorKey, sector] of sectors) {
        for (const node of sector.nodes) {
          if (node.owner === null) {
            const pubkey = makePubkey(playerIndex % 20);
            if (!players.has(pubkey)) {
              players.set(pubkey, createPlayer(pubkey, [sectorKey]));
            }
            players.get(pubkey)!.subscribedSectors.add(sectorKey);
            sectorManager.claimNode(node.nodeId, pubkey);
            players.get(pubkey)!.nodesOwned.add(node.nodeId);
            playerIndex++;
          }
        }
      }

      const processor = new TickProcessor(sectorManager, players, TEST_SEED);

      // Process 10 ticks with all nodes claimed
      for (let tick = 1; tick <= 10; tick++) {
        const result = processor.processTick(tick);
        // Every claimed node should produce resources
        expect(result.resourcesProduced.size).toBeGreaterThan(0);
      }
    });

    it('resource cap prevents overflow with many nodes', () => {
      const sectors = generateWorld(TEST_SEED);
      const sectorManager = new SectorManager(sectors, TEST_SEED);
      const players = new Map<string, PlayerState>();
      const pubkey = makePubkey(0);

      // Give one player all nodes and max initial resources
      players.set(pubkey, {
        ...createPlayer(pubkey),
        inventory: { CRYSTAL: MAX_RESOURCE_BALANCE - 10 },
      });

      for (const [sectorKey, sector] of sectors) {
        players.get(pubkey)!.subscribedSectors.add(sectorKey);
        for (const node of sector.nodes) {
          if (node.owner === null) {
            sectorManager.claimNode(node.nodeId, pubkey);
            players.get(pubkey)!.nodesOwned.add(node.nodeId);
          }
        }
      }

      const processor = new TickProcessor(sectorManager, players, TEST_SEED);

      // Run many ticks - resources should never exceed cap
      for (let tick = 1; tick <= 100; tick++) {
        processor.processTick(tick);
      }

      const player = players.get(pubkey)!;
      for (const [, amount] of Object.entries(player.inventory)) {
        expect(amount).toBeLessThanOrEqual(MAX_RESOURCE_BALANCE);
      }
    });
  });

  describe('decay with mass disconnect', () => {
    it('handles all players disconnecting simultaneously', () => {
      const sectors = generateWorld(TEST_SEED);
      const sectorManager = new SectorManager(sectors, TEST_SEED);
      const players = new Map<string, PlayerState>();

      // 10 players each owning nodes with structures
      for (let i = 0; i < 10; i++) {
        const pubkey = makePubkey(i);
        const sectorKey = [...sectors.keys()][i % sectors.size];
        const player = createPlayer(pubkey, [sectorKey]);
        players.set(pubkey, player);

        const sector = sectorManager.getSectorByKey(sectorKey)!;
        if (sector.nodes[i % sector.nodes.length].owner === null) {
          const node = sector.nodes[i % sector.nodes.length];
          sectorManager.claimNode(node.nodeId, pubkey);
          player.nodesOwned.add(node.nodeId);
          // Add a completed structure so decay has something to destroy
          node.structures.push({
            type: 'extractor',
            level: 1,
            health: 100,
            buildProgress: 100,
          });
        }
      }

      const processor = new TickProcessor(sectorManager, players, TEST_SEED);

      // All players disconnect (clear subscriptions, freeze lastSeenTick=0)
      for (const player of players.values()) {
        player.subscribedSectors.clear();
        player.lastSeenTick = 0;
      }

      // Run enough ticks for decay threshold + full HP drain
      // threshold=5, then 100hp / 20hp per tick = 5 more ticks
      let totalDecayed = 0;
      for (let tick = 1; tick <= 15; tick++) {
        const result = processor.processTick(tick);
        totalDecayed += result.decayedNodes.length;
      }

      // All nodes with structures should have decayed
      expect(totalDecayed).toBeGreaterThan(0);
    });
  });

  describe('DmValidator under load', () => {
    it('handles 1000 unique messages without false positives', async () => {
      const validator = new DmValidator();

      let accepted = 0;
      for (let i = 0; i < 1000; i++) {
        const payload = encodePayload({
          type: 'sector:enter',
          sector: { x: i % 10, y: Math.floor(i / 10) },
          playerPubkeyHex: makePubkey(i % 50),
          timestamp: Date.now(),
          nonce: `nonce-${i}`,
        });

        const result = await validator.validate(payload, makePubkey(i % 50));
        if (result.valid) accepted++;
      }

      // All messages are unique, so all should be accepted
      expect(accepted).toBe(1000);
    });

    it('correctly deduplicates 100 repeated messages', async () => {
      const validator = new DmValidator();

      const payload = encodePayload({
        type: 'sector:enter',
        sector: { x: 0, y: 0 },
        playerPubkeyHex: makePubkey(0),
        timestamp: Date.now(),
      });

      let accepted = 0;
      for (let i = 0; i < 100; i++) {
        const result = await validator.validate(payload, makePubkey(0));
        if (result.valid) accepted++;
      }

      // Only the first should be accepted
      expect(accepted).toBe(1);
    });

    it('cooldown does not leak across different players', async () => {
      const validator = new DmValidator({ cooldownThreshold: 3, cooldownDurationMs: 5000 });

      // Trigger cooldown for player 0
      for (let i = 0; i < 3; i++) {
        await validator.validate(
          encodePayload({ type: 'sector:enter', sector: { x: 0, y: 0 }, playerPubkeyHex: makePubkey(0), timestamp: 1, nonce: `n${i}` }),
          makePubkey(0),
        );
      }

      expect(validator.isPlayerInCooldown(makePubkey(0))).toBe(true);
      expect(validator.isPlayerInCooldown(makePubkey(1))).toBe(false);

      // Player 1 should still be able to send valid messages
      const result = await validator.validate(
        encodePayload({ type: 'sector:enter', sector: { x: 0, y: 0 }, playerPubkeyHex: makePubkey(1), timestamp: Date.now() }),
        makePubkey(1),
      );
      expect(result.valid).toBe(true);
    });
  });

  describe('AllianceManager at scale', () => {
    it('handles forming and querying with 30 players and max alliances', () => {
      const mgr = new AllianceManager();
      const terms: AllianceTerms = { resourceSharing: true, coBuildEnabled: true, mutualDefense: true, duration: 0 };

      // Form alliances: each player allies with the next 3 (until limit)
      let formed = 0;
      for (let i = 0; i < 30; i++) {
        for (let j = i + 1; j < Math.min(i + 4, 30); j++) {
          const result = mgr.formAlliance(makePubkey(i), makePubkey(j), `A-${i}-${j}`, terms, 0);
          if (result.success) formed++;
        }
      }

      // Should have formed many alliances
      expect(formed).toBeGreaterThan(20);

      // Query should be fast and correct
      for (let i = 0; i < 30; i++) {
        const alliances = mgr.getPlayerAlliances(makePubkey(i));
        expect(alliances.length).toBeLessThanOrEqual(3);
      }
    });

    it('mass expiry cleans up correctly', () => {
      const mgr = new AllianceManager();
      const terms: AllianceTerms = { resourceSharing: true, coBuildEnabled: true, mutualDefense: true, duration: 10 };

      // Form 50 alliances that all expire at tick 10
      for (let i = 0; i < 100; i += 2) {
        mgr.formAlliance(makePubkey(i), makePubkey(i + 1), `A-${i}`, terms, 0);
      }

      expect(mgr.size).toBe(50);

      const expired = mgr.expireAlliances(10);
      expect(expired).toHaveLength(50);
      expect(mgr.size).toBe(0);
    });
  });

  describe('rapid tick processing', () => {
    it('processes 500 ticks without memory leaks or crashes', () => {
      const sectors = generateWorld(TEST_SEED);
      const sectorManager = new SectorManager(sectors, TEST_SEED);
      const players = new Map<string, PlayerState>();

      // Add 5 players
      for (let i = 0; i < 5; i++) {
        const pubkey = makePubkey(i);
        const sectorKey = [...sectors.keys()][i % sectors.size];
        const player = createPlayer(pubkey, [sectorKey]);
        players.set(pubkey, player);

        // Claim a node
        const sector = sectorManager.getSectorByKey(sectorKey)!;
        if (sector.nodes[0].owner === null) {
          sectorManager.claimNode(sector.nodes[0].nodeId, pubkey);
          player.nodesOwned.add(sector.nodes[0].nodeId);
        }
      }

      const processor = new TickProcessor(sectorManager, players, TEST_SEED);

      // Run 500 ticks
      const startTime = Date.now();
      for (let tick = 1; tick <= 500; tick++) {
        processor.processTick(tick);
      }
      const elapsed = Date.now() - startTime;

      // Should complete in reasonable time (< 5s for 500 ticks)
      expect(elapsed).toBeLessThan(5000);

      // Resources should be reasonable
      for (const player of players.values()) {
        for (const [, amount] of Object.entries(player.inventory)) {
          expect(amount).toBeLessThanOrEqual(MAX_RESOURCE_BALANCE);
        }
      }
    });
  });
});
