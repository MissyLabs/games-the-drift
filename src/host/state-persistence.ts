/**
 * StatePersistence -- serializes and restores DriftHost game state to disk.
 *
 * Enables crash recovery by periodically writing a JSON snapshot of the
 * game world, players, alliances, and tick counter to the host's data
 * directory. On restart, the host can load the most recent snapshot and
 * resume the game from the last checkpoint.
 */

import { writeFile, readFile, access, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Logger } from '../shared/logger.js';
import type {
  SectorState,
  PlayerState,
  Alliance,
  ResourceInventory,
  NodeState,
  Coords,
  SectorEvent,
  CraftJob,
} from '../shared/types.js';

/** Serializable snapshot of the full game state. */
export interface GameSnapshot {
  version: 1;
  timestamp: number;
  seed: string;
  currentTick: number;
  sectors: SerializedSector[];
  players: SerializedPlayer[];
  alliances: SerializedAlliance[];
  buildQueue: SerializedBuildEntry[];
  craftQueue?: SerializedCraftEntry[];
  /** Per-player co-build counts (for scoring persistence). */
  coBuildsCount?: Record<string, number>;
  /** Per-player resource transfer counts (for scoring persistence). */
  resourceTransfersCount?: Record<string, number>;
  /** "pubkey:sectorKey" pairs tracking first-to-enter for exploration scoring. */
  firstSectorVisitors?: string[];
  /** Maps sectorKey → pubkey of first entrant (for +2 exploration scoring). */
  sectorFirstEntrant?: Record<string, string>;
}

interface SerializedSector {
  key: string;
  coords: Coords;
  nodes: NodeState[];
  terrain: string;
  adjacentSectors: Coords[];
  activeEvent: SectorEvent | null;
}

interface SerializedPlayer {
  pubkeyHex: string;
  peerId: string;
  inventory: ResourceInventory;
  subscribedSectors: string[];
  lastSeenTick: number;
  joinedTick: number;
  sectorsExplored: string[];
  nodesOwned: string[];
}

interface SerializedAlliance {
  id: string;
  name: string;
  members: string[];
  terms: Alliance['terms'];
  formedAtTick: number;
  expiresAtTick: number;
}

interface SerializedBuildEntry {
  nodeId: string;
  sectorKey: string;
  structureType: string;
  builderPubkey: string;
  ticksRemaining: number;
  resourceCost: ResourceInventory;
}

interface SerializedCraftEntry {
  key: string;
  recipeId: string;
  nodeId: string;
  sectorKey: string;
  crafterPubkey: string;
  ticksRemaining: number;
}

const SNAPSHOT_FILE = 'game-state.json';

/** Result type returned by {@link StatePersistence.validateSnapshot}. */
type ValidationResult = { valid: true } | { valid: false; reason: string };

export class StatePersistence {
  private readonly dir: string;
  private readonly log: Logger;

  constructor(dataDir: string) {
    this.dir = dataDir;
    this.log = new Logger({ component: 'StatePersistence' });
  }

  /** Returns the absolute path to the snapshot file (useful for diagnostics). */
  getSnapshotPath(): string {
    return join(this.dir, SNAPSHOT_FILE);
  }

  /**
   * Validates that a parsed snapshot has the structural shape expected by the
   * host. Every check is intentionally permissive about optional fields added
   * in later versions; it only rejects values that would definitely crash the
   * restore path.
   */
  private validateSnapshot(snapshot: unknown): ValidationResult {
    if (snapshot === null || typeof snapshot !== 'object') {
      return { valid: false, reason: 'snapshot is not an object' };
    }

    const s = snapshot as Record<string, unknown>;

    // --- seed ---
    if (typeof s['seed'] !== 'string' || s['seed'].length === 0) {
      return { valid: false, reason: 'seed must be a non-empty string' };
    }

    // --- currentTick ---
    if (
      typeof s['currentTick'] !== 'number' ||
      !Number.isInteger(s['currentTick']) ||
      s['currentTick'] < 0
    ) {
      return { valid: false, reason: 'currentTick must be a non-negative integer' };
    }

    // --- timestamp ---
    if (typeof s['timestamp'] !== 'number' || s['timestamp'] <= 0) {
      return { valid: false, reason: 'timestamp must be a positive number' };
    }

    // --- sectors ---
    if (!Array.isArray(s['sectors'])) {
      return { valid: false, reason: 'sectors must be an array' };
    }
    for (let i = 0; i < s['sectors'].length; i++) {
      const sec = s['sectors'][i] as Record<string, unknown>;
      if (typeof sec['key'] !== 'string') {
        return { valid: false, reason: `sectors[${i}].key must be a string` };
      }
      if (
        sec['coords'] === null ||
        typeof sec['coords'] !== 'object' ||
        typeof (sec['coords'] as Record<string, unknown>)['x'] !== 'number' ||
        typeof (sec['coords'] as Record<string, unknown>)['y'] !== 'number'
      ) {
        return { valid: false, reason: `sectors[${i}].coords must be an object with numeric x and y` };
      }
      if (!Array.isArray(sec['nodes'])) {
        return { valid: false, reason: `sectors[${i}].nodes must be an array` };
      }
      if (typeof sec['terrain'] !== 'string') {
        return { valid: false, reason: `sectors[${i}].terrain must be a string` };
      }
    }

    // --- players ---
    if (!Array.isArray(s['players'])) {
      return { valid: false, reason: 'players must be an array' };
    }
    const hexPattern = /^[0-9a-fA-F]{64}$/;
    for (let i = 0; i < s['players'].length; i++) {
      const p = s['players'][i] as Record<string, unknown>;
      if (typeof p['pubkeyHex'] !== 'string' || !hexPattern.test(p['pubkeyHex'])) {
        return { valid: false, reason: `players[${i}].pubkeyHex must be a 64-character hex string` };
      }
      if (typeof p['peerId'] !== 'string') {
        return { valid: false, reason: `players[${i}].peerId must be a string` };
      }
      if (p['inventory'] === null || typeof p['inventory'] !== 'object' || Array.isArray(p['inventory'])) {
        return { valid: false, reason: `players[${i}].inventory must be an object` };
      }
      if (!Array.isArray(p['subscribedSectors'])) {
        return { valid: false, reason: `players[${i}].subscribedSectors must be an array` };
      }
      if (typeof p['lastSeenTick'] !== 'number') {
        return { valid: false, reason: `players[${i}].lastSeenTick must be a number` };
      }
      if (typeof p['joinedTick'] !== 'number') {
        return { valid: false, reason: `players[${i}].joinedTick must be a number` };
      }
    }

    // --- alliances ---
    if (!Array.isArray(s['alliances'])) {
      return { valid: false, reason: 'alliances must be an array' };
    }
    for (let i = 0; i < s['alliances'].length; i++) {
      const a = s['alliances'][i] as Record<string, unknown>;
      if (typeof a['id'] !== 'string') {
        return { valid: false, reason: `alliances[${i}].id must be a string` };
      }
      if (typeof a['name'] !== 'string') {
        return { valid: false, reason: `alliances[${i}].name must be a string` };
      }
      if (!Array.isArray(a['members'])) {
        return { valid: false, reason: `alliances[${i}].members must be an array` };
      }
    }

    // --- buildQueue ---
    if (!Array.isArray(s['buildQueue'])) {
      return { valid: false, reason: 'buildQueue must be an array' };
    }
    for (let i = 0; i < s['buildQueue'].length; i++) {
      const b = s['buildQueue'][i] as Record<string, unknown>;
      if (typeof b['nodeId'] !== 'string') {
        return { valid: false, reason: `buildQueue[${i}].nodeId must be a string` };
      }
      if (typeof b['sectorKey'] !== 'string') {
        return { valid: false, reason: `buildQueue[${i}].sectorKey must be a string` };
      }
      if (typeof b['structureType'] !== 'string') {
        return { valid: false, reason: `buildQueue[${i}].structureType must be a string` };
      }
      if (typeof b['builderPubkey'] !== 'string') {
        return { valid: false, reason: `buildQueue[${i}].builderPubkey must be a string` };
      }
      if (typeof b['ticksRemaining'] !== 'number') {
        return { valid: false, reason: `buildQueue[${i}].ticksRemaining must be a number` };
      }
    }

    return { valid: true };
  }

  /** Save a full game state snapshot to disk. */
  async save(
    seed: string,
    currentTick: number,
    sectors: Map<string, SectorState>,
    players: Map<string, PlayerState>,
    alliances: Map<string, Alliance>,
    buildQueue: Map<string, { nodeId: string; sectorKey: string; structureType: string; builderPubkey: string; ticksRemaining: number; resourceCost: ResourceInventory }>,
    craftQueue?: Map<string, CraftJob>,
    coBuildsCount?: Map<string, number>,
    resourceTransfersCount?: Map<string, number>,
    firstSectorVisitors?: Set<string>,
    sectorFirstEntrant?: Map<string, string>,
  ): Promise<boolean> {
    const snapshot: GameSnapshot = {
      version: 1,
      timestamp: Date.now(),
      seed,
      currentTick,
      sectors: [...sectors.entries()].map(([key, s]) => ({
        key,
        coords: s.coords,
        nodes: s.nodes,
        terrain: s.terrain,
        adjacentSectors: s.adjacentSectors,
        activeEvent: s.activeEvent ?? null,
      })),
      players: [...players.values()].map(p => ({
        pubkeyHex: p.pubkeyHex,
        peerId: p.peerId,
        inventory: p.inventory,
        subscribedSectors: [...p.subscribedSectors],
        lastSeenTick: p.lastSeenTick,
        joinedTick: p.joinedTick,
        sectorsExplored: [...p.sectorsExplored],
        nodesOwned: [...p.nodesOwned],
      })),
      alliances: [...alliances.values()].map(a => ({
        id: a.id,
        name: a.name,
        members: a.members,
        terms: a.terms,
        formedAtTick: a.formedAtTick,
        expiresAtTick: a.expiresAtTick,
      })),
      buildQueue: [...buildQueue.values()].map(b => ({
        nodeId: b.nodeId,
        sectorKey: b.sectorKey,
        structureType: b.structureType,
        builderPubkey: b.builderPubkey,
        ticksRemaining: b.ticksRemaining,
        resourceCost: b.resourceCost,
      })),
      craftQueue: craftQueue ? [...craftQueue.entries()].map(([key, c]) => ({
        key,
        recipeId: c.recipeId,
        nodeId: c.nodeId,
        sectorKey: c.sectorKey,
        crafterPubkey: c.crafterPubkey,
        ticksRemaining: c.ticksRemaining,
      })) : [],
      coBuildsCount: coBuildsCount ? Object.fromEntries(coBuildsCount) : undefined,
      resourceTransfersCount: resourceTransfersCount ? Object.fromEntries(resourceTransfersCount) : undefined,
      firstSectorVisitors: firstSectorVisitors ? [...firstSectorVisitors] : undefined,
      sectorFirstEntrant: sectorFirstEntrant ? Object.fromEntries(sectorFirstEntrant) : undefined,
    };

    try {
      await mkdir(this.dir, { recursive: true });
      const path = join(this.dir, SNAPSHOT_FILE);
      await writeFile(path, JSON.stringify(snapshot, null, 2), 'utf-8');
      return true;
    } catch (err) {
      this.log.error('Failed to save snapshot', { error: String(err) });
      return false;
    }
  }

  /** Load the most recent game state snapshot from disk. Returns null if none exists or if the snapshot is invalid. */
  async load(): Promise<GameSnapshot | null> {
    try {
      const path = join(this.dir, SNAPSHOT_FILE);
      await access(path);
      const data = await readFile(path, 'utf-8');
      const parsed = JSON.parse(data);
      if (typeof parsed === 'object' && parsed !== null && parsed.version !== 1) {
        this.log.warn('Unknown snapshot version', { version: parsed.version });
        return null;
      }
      const result = this.validateSnapshot(parsed);
      if (!result.valid) {
        this.log.warn('Invalid snapshot structure, ignoring', { reason: result.reason });
        return null;
      }
      return parsed as GameSnapshot;
    } catch {
      return null;
    }
  }

  /** Restore player state from a serialized snapshot entry. */
  static deserializePlayer(sp: SerializedPlayer): PlayerState {
    return {
      pubkeyHex: sp.pubkeyHex,
      peerId: sp.peerId,
      inventory: sp.inventory,
      subscribedSectors: new Set(sp.subscribedSectors),
      lastSeenTick: sp.lastSeenTick,
      joinedTick: sp.joinedTick,
      sectorsExplored: new Set(sp.sectorsExplored),
      nodesOwned: new Set(sp.nodesOwned),
    };
  }
}
