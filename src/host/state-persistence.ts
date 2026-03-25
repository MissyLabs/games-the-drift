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

export class StatePersistence {
  private readonly dir: string;
  private readonly log: Logger;

  constructor(dataDir: string) {
    this.dir = dataDir;
    this.log = new Logger({ component: 'StatePersistence' });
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

  /** Load the most recent game state snapshot from disk. Returns null if none exists. */
  async load(): Promise<GameSnapshot | null> {
    try {
      const path = join(this.dir, SNAPSHOT_FILE);
      await access(path);
      const data = await readFile(path, 'utf-8');
      const snapshot = JSON.parse(data) as GameSnapshot;
      if (snapshot.version !== 1) {
        this.log.warn('Unknown snapshot version', { version: snapshot.version });
        return null;
      }
      return snapshot;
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
