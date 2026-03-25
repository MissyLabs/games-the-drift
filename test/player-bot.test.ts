/**
 * Tests for DriftPlayer construction-time state and public read-only accessors.
 *
 * DriftPlayer composes a MagicNode internally. The MagicNode constructor is
 * purely synchronous and only stores path strings — no I/O, no network, no
 * LevelDB open happens until `start()` is called. It is therefore safe to
 * construct DriftPlayer instances in unit tests without any network environment.
 *
 * Tests for the autonomous action loop, challenge solving, and build logic
 * are covered in player.test.ts (Explorer, Solver, Builder tested directly)
 * and integration.test.ts.
 */

import { describe, it, expect } from 'vitest';
import { DriftPlayer } from '../src/player/drift-player.js';
import { Explorer } from '../src/player/explorer.js';
import { Solver } from '../src/player/solver.js';
import { Builder } from '../src/player/builder.js';

// ---------------------------------------------------------------------------
// DriftPlayer – construction and default state
// ---------------------------------------------------------------------------

describe('DriftPlayer', () => {
  describe('constructor defaults', () => {
    it('can be constructed with no options', () => {
      // Should not throw; all async network work is deferred to start().
      expect(() => new DriftPlayer()).not.toThrow();
    });

    it('starts in a not-running state', () => {
      const player = new DriftPlayer();
      expect(player.isRunning()).toBe(false);
    });

    it('starts with a zero CRYSTAL inventory', () => {
      const player = new DriftPlayer();
      const inventory = player.getInventory();
      expect(inventory).toEqual({ CRYSTAL: 0 });
    });

    it('CRYSTAL balance is exactly 0', () => {
      const player = new DriftPlayer();
      expect(player.getInventory()['CRYSTAL']).toBe(0);
    });

    it('starts with an empty owned-nodes map', () => {
      const player = new DriftPlayer();
      const owned = player.getOwnedNodes();
      expect(owned).toBeInstanceOf(Map);
      expect(owned.size).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // Component accessors
  // -------------------------------------------------------------------------

  describe('component accessors', () => {
    it('getExplorer returns an Explorer instance', () => {
      const player = new DriftPlayer();
      expect(player.getExplorer()).toBeInstanceOf(Explorer);
    });

    it('getSolver returns a Solver instance', () => {
      const player = new DriftPlayer();
      expect(player.getSolver()).toBeInstanceOf(Solver);
    });

    it('getBuilder returns a Builder instance', () => {
      const player = new DriftPlayer();
      expect(player.getBuilder()).toBeInstanceOf(Builder);
    });

    it('each call to getExplorer returns the same instance', () => {
      const player = new DriftPlayer();
      expect(player.getExplorer()).toBe(player.getExplorer());
    });

    it('each call to getSolver returns the same instance', () => {
      const player = new DriftPlayer();
      expect(player.getSolver()).toBe(player.getSolver());
    });

    it('each call to getBuilder returns the same instance', () => {
      const player = new DriftPlayer();
      expect(player.getBuilder()).toBe(player.getBuilder());
    });
  });

  // -------------------------------------------------------------------------
  // Explorer initial state
  // -------------------------------------------------------------------------

  describe('Explorer initial state', () => {
    it('starts with zero sectors explored', () => {
      const player = new DriftPlayer();
      expect(player.getExplorer().getSectorsExploredCount()).toBe(0);
    });

    it('starts with no current sector', () => {
      const player = new DriftPlayer();
      expect(player.getExplorer().getCurrentSector()).toBeNull();
    });

    it('visited set is empty', () => {
      const player = new DriftPlayer();
      expect(player.getExplorer().getVisited().size).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // Solver initial state
  // -------------------------------------------------------------------------

  describe('Solver initial state', () => {
    it('starts idle (not solving)', () => {
      const player = new DriftPlayer();
      expect(player.getSolver().isSolving()).toBe(false);
    });

    it('starts with zero solved challenges', () => {
      const player = new DriftPlayer();
      expect(player.getSolver().getSolvedCount()).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // Builder initial state
  // -------------------------------------------------------------------------

  describe('Builder initial state', () => {
    it('starts with zero build decisions made', () => {
      const player = new DriftPlayer();
      expect(player.getBuilder().getBuildCount()).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // Constructor option: port
  // -------------------------------------------------------------------------

  describe('constructor option: port', () => {
    it('can be constructed with a custom port without throwing', () => {
      expect(() => new DriftPlayer({ port: 12345 })).not.toThrow();
    });

    it('is not running after construction with a custom port', () => {
      const player = new DriftPlayer({ port: 12345 });
      expect(player.isRunning()).toBe(false);
    });

    it('inventory is still zero CRYSTAL when constructed with a custom port', () => {
      const player = new DriftPlayer({ port: 12345 });
      expect(player.getInventory()).toEqual({ CRYSTAL: 0 });
    });
  });

  // -------------------------------------------------------------------------
  // Constructor option: dataDir
  // -------------------------------------------------------------------------

  describe('constructor option: dataDir', () => {
    it('can be constructed with a custom dataDir without throwing', () => {
      expect(() => new DriftPlayer({ dataDir: '/tmp/drift-player-test' })).not.toThrow();
    });

    it('is not running after construction with a custom dataDir', () => {
      const player = new DriftPlayer({ dataDir: '/tmp/drift-player-test-2' });
      expect(player.isRunning()).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Constructor with all options
  // -------------------------------------------------------------------------

  describe('constructor with all options supplied', () => {
    it('can be constructed with both dataDir and port without throwing', () => {
      expect(() =>
        new DriftPlayer({ dataDir: '/tmp/drift-player-full', port: 13579 }),
      ).not.toThrow();
    });

    it('starts not running when all options are provided', () => {
      const player = new DriftPlayer({ dataDir: '/tmp/drift-player-full-2', port: 13580 });
      expect(player.isRunning()).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // MagicNode access
  // -------------------------------------------------------------------------

  describe('getNode', () => {
    it('returns a MagicNode-shaped object with start and stop methods', () => {
      const player = new DriftPlayer();
      const node = player.getNode();
      expect(node).toBeDefined();
      expect(typeof node.start).toBe('function');
      expect(typeof node.stop).toBe('function');
    });

    it('returns the same instance on repeated calls', () => {
      const player = new DriftPlayer();
      expect(player.getNode()).toBe(player.getNode());
    });
  });

  // -------------------------------------------------------------------------
  // Isolation: multiple instances do not share state
  // -------------------------------------------------------------------------

  describe('instance isolation', () => {
    it('two players have independent inventory objects', () => {
      const playerA = new DriftPlayer({ dataDir: '/tmp/drift-player-iso-a' });
      const playerB = new DriftPlayer({ dataDir: '/tmp/drift-player-iso-b' });
      expect(playerA.getInventory()).not.toBe(playerB.getInventory());
    });

    it('two players have independent owned-node maps', () => {
      const playerA = new DriftPlayer({ dataDir: '/tmp/drift-player-iso-map-a' });
      const playerB = new DriftPlayer({ dataDir: '/tmp/drift-player-iso-map-b' });
      expect(playerA.getOwnedNodes()).not.toBe(playerB.getOwnedNodes());
    });

    it('two players have independent Explorer instances', () => {
      const playerA = new DriftPlayer({ dataDir: '/tmp/drift-player-iso-exp-a' });
      const playerB = new DriftPlayer({ dataDir: '/tmp/drift-player-iso-exp-b' });
      expect(playerA.getExplorer()).not.toBe(playerB.getExplorer());
    });

    it('two players have independent Solver instances', () => {
      const playerA = new DriftPlayer({ dataDir: '/tmp/drift-player-iso-solver-a' });
      const playerB = new DriftPlayer({ dataDir: '/tmp/drift-player-iso-solver-b' });
      expect(playerA.getSolver()).not.toBe(playerB.getSolver());
    });

    it('two players have independent Builder instances', () => {
      const playerA = new DriftPlayer({ dataDir: '/tmp/drift-player-iso-builder-a' });
      const playerB = new DriftPlayer({ dataDir: '/tmp/drift-player-iso-builder-b' });
      expect(playerA.getBuilder()).not.toBe(playerB.getBuilder());
    });

    it('isRunning state is independent between instances', () => {
      const playerA = new DriftPlayer({ dataDir: '/tmp/drift-player-iso-run-a' });
      const playerB = new DriftPlayer({ dataDir: '/tmp/drift-player-iso-run-b' });
      expect(playerA.isRunning()).toBe(false);
      expect(playerB.isRunning()).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Read-only accessor contracts
  // -------------------------------------------------------------------------

  describe('accessor contract invariants', () => {
    it('getOwnedNodes returns the same Map instance on repeated calls', () => {
      const player = new DriftPlayer();
      expect(player.getOwnedNodes()).toBe(player.getOwnedNodes());
    });

    it('getInventory returns the same object instance on repeated calls', () => {
      const player = new DriftPlayer();
      expect(player.getInventory()).toBe(player.getInventory());
    });

    it('isRunning returns a boolean', () => {
      const player = new DriftPlayer();
      expect(typeof player.isRunning()).toBe('boolean');
    });
  });
});
