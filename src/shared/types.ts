/**
 * Shared TypeScript interfaces and types for The Drift game.
 *
 * Pure game types -- no Leyline SDK imports.
 */

// ---------------------------------------------------------------------------
// Primitive / enum types
// ---------------------------------------------------------------------------

/** Resource types available in the game. */
export type ResourceType = 'CRYSTAL' | 'ORE' | 'PLASMA';

/** All valid resource type values. */
export const RESOURCE_TYPES: readonly ResourceType[] = ['CRYSTAL', 'ORE', 'PLASMA'] as const;

/** Buildable structure types. */
export type StructureType = 'extractor' | 'refinery' | 'beacon' | 'wall' | 'teleporter';

/** Proof-of-work challenge variant. */
export type ChallengeType = 'hash-preimage' | 'optimization' | 'pattern-match' | 'logic-puzzle';

/** Terrain varieties a sector can have. */
export type TerrainType = 'plains' | 'volcanic' | 'crystalline' | 'barren';

// ---------------------------------------------------------------------------
// Spatial
// ---------------------------------------------------------------------------

/** Integer grid coordinate identifying a sector. */
export interface Coords {
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// World objects
// ---------------------------------------------------------------------------

/**
 * An active proof-of-work challenge that must be solved to claim a node.
 * A `null` challenge on a NodeState means the node is already claimed.
 */
export interface Challenge {
  type: ChallengeType;
  /** Number of required leading zero bits in the solution hash. */
  difficulty: number;
  /** Hex-encoded target hash ceiling. */
  target: string;
  /** Challenge-specific seed used to construct the hash input. */
  seed: string;
  /** Additional challenge-type-specific parameters. */
  params?: ChallengeParams;
}

/**
 * Type-specific parameters for challenges beyond basic hash-preimage.
 *
 * - `optimization`: find an input that minimises a scoring function.
 * - `pattern-match`: find an input whose hash contains a specific byte pattern.
 * - `logic-puzzle`: find an input whose hash satisfies multiple byte constraints.
 */
export interface ChallengeParams {
  /** For optimization: coefficients of the scoring polynomial. */
  coefficients?: number[];
  /** For optimization: threshold score the solution must beat. */
  targetScore?: number;
  /** For pattern-match: hex byte pattern that must appear in the hash. */
  pattern?: string;
  /** For pattern-match: minimum number of occurrences of the pattern. */
  minOccurrences?: number;
  /** For logic-puzzle: array of byte-position constraints the hash must satisfy. */
  constraints?: Array<{ position: number; mask: number; value: number }>;
}

/**
 * A structure placed on a node by a player.
 * `buildProgress === 100` means the structure is fully operational.
 */
export interface Structure {
  type: StructureType;
  level: number;
  /** Hit-points expressed as 0–100. */
  health: number;
  /** Construction progress expressed as 0–100; 100 means complete. */
  buildProgress: number;
}

/**
 * State of a single claimable node within a sector.
 * Node IDs follow the format `n-{x}.{y}.{index}`.
 */
export interface NodeState {
  /** Format: `n-{x}.{y}.{index}` */
  nodeId: string;
  /** Hex-encoded public key of the current owner, or `null` if unclaimed. */
  owner: string | null;
  resource: ResourceType;
  productionRate: number;
  structures: Structure[];
  /** `null` when the node is already claimed. */
  challenge: Challenge | null;
}

/** Full state of a sector including its nodes and adjacency list. */
export interface SectorState {
  coords: Coords;
  nodes: NodeState[];
  terrain: TerrainType;
  /** Coords of neighbouring sectors (up to 4 cardinal neighbours). */
  adjacentSectors: Coords[];
  /** Active sector event, if any. */
  activeEvent?: SectorEvent | null;
}

/** Types of events that can occur in a sector. */
export type SectorEventType = 'storm' | 'windfall' | 'rare-node';

/** A temporary event affecting a sector. */
export interface SectorEvent {
  type: SectorEventType;
  /** Tick the event started. */
  startTick: number;
  /** Ticks remaining until the event ends. */
  ticksRemaining: number;
  /** Event-specific data. */
  data: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Player state
// ---------------------------------------------------------------------------

/** Resource balances keyed by ResourceType string. */
export interface ResourceInventory {
  [resource: string]: number;
}

/** Full player state as tracked by the host. */
export interface PlayerState {
  /** Hex-encoded Ed25519 public key. */
  pubkeyHex: string;
  peerId: string;
  inventory: ResourceInventory;
  /** Sector keys in `"x,y"` format that the player is currently subscribed to. */
  subscribedSectors: Set<string>;
  lastSeenTick: number;
  joinedTick: number;
  /** Sector keys the player has visited at least once. */
  sectorsExplored: Set<string>;
  /** Node IDs the player currently owns. */
  nodesOwned: Set<string>;
}

// ---------------------------------------------------------------------------
// Build queue
// ---------------------------------------------------------------------------

/** A pending build job held in the host's in-memory queue. */
export interface BuildQueueEntry {
  nodeId: string;
  sectorKey: string;
  structureType: StructureType;
  builderPubkey: string;
  ticksRemaining: number;
  resourceCost: ResourceInventory;
  /** If true, this is a level upgrade rather than a new build. */
  isUpgrade?: boolean;
  /** For upgrades, the index of the structure being upgraded. */
  upgradeStructureIndex?: number;
}

// ---------------------------------------------------------------------------
// Game configuration
// ---------------------------------------------------------------------------

/**
 * Configuration broadcast inside `world:init` so players can validate
 * world-generation and scoring parameters without trusting the host blindly.
 */
export interface GameConfig {
  gridSize: number;
  decayRate: number;
  decayThreshold: number;
  maxStructuresPerNode: number;
  challengeDifficultyBase: number;
  tickInterval: number;
  resourceTypes: ResourceType[];
  structureTypes: StructureType[];
}

// ---------------------------------------------------------------------------
// Message type union
// ---------------------------------------------------------------------------

/** Discriminated-union discriminant for all Drift protocol messages. */
export type DriftMessageType =
  | 'world:init'
  | 'sector:state'
  | 'sector:enter'
  | 'node:claimed'
  | 'build:complete'
  | 'build:rejected'
  | 'player:join'
  | 'player:leave'
  | 'challenge:solution'
  | 'challenge:already-claimed'
  | 'build:request'
  | 'upgrade:request'
  | 'upgrade:complete'
  | 'alliance:propose'
  | 'alliance:accept'
  | 'alliance:leave'
  | 'resource:transfer'
  | 'resource:produced'
  | 'craft:request'
  | 'craft:complete'
  | 'craft:rejected'
  | 'teleport:request'
  | 'teleport:success'
  | 'teleport:rejected'
  | 'tick:update';

// ---------------------------------------------------------------------------
// Message payload interfaces (discriminated union members)
// ---------------------------------------------------------------------------

/** Broadcast by the host on game start (tag: `game:drift`). */
export interface WorldInitPayload {
  type: 'world:init';
  seed: string;
  tickInterval: number;
  currentTick: number;
  config: GameConfig;
  hostPeerId: string;
  hostPubkeyHex: string;
}

/** Broadcast on the sector-specific tag whenever sector state changes. */
export interface SectorStatePayload {
  type: 'sector:state';
  sector: Coords;
  tick: number;
  nodes: NodeState[];
  terrain: TerrainType;
  adjacentSectors: Coords[];
}

/** Sent by a player to the host to announce they are joining. */
export interface PlayerJoinPayload {
  type: 'player:join';
  playerPeerId: string;
  playerPubkeyHex: string;
  timestamp: number;
  /** Unique random nonce for replay protection. */
  nonce?: string;
  /** Ed25519 signature over canonical JSON of the other fields. */
  signature: string;
}

/** Sent by a player to the host to announce they are leaving. */
export interface PlayerLeavePayload {
  type: 'player:leave';
  playerPubkeyHex: string;
  timestamp: number;
  /** Unique random nonce for replay protection. */
  nonce?: string;
  /** Ed25519 signature over canonical JSON of the other fields. */
  signature: string;
}

/**
 * Sent via encrypted DM from player to host to submit a challenge solution.
 * Encrypted to prevent front-running by observers.
 */
export interface ChallengeSolutionPayload {
  type: 'challenge:solution';
  nodeId: string;
  sector: Coords;
  solution: {
    /** Hex-encoded preimage bytes. */
    preimage: string;
    nonce: number;
  };
  solverPubkeyHex: string;
  timestamp: number;
  /** Unique random nonce for replay protection. */
  nonce?: string;
  /** Ed25519 signature over canonical JSON of the other fields. */
  signature: string;
}

/** Broadcast by the host when a node is successfully claimed. */
export interface NodeClaimedPayload {
  type: 'node:claimed';
  nodeId: string;
  sector: Coords;
  /** Hex-encoded public key of the new owner. */
  owner: string;
  tick: number;
  challengeType: ChallengeType;
}

/** Sent via encrypted DM from player to host to request a structure build. */
export interface BuildRequestPayload {
  type: 'build:request';
  nodeId: string;
  sector: Coords;
  structure: StructureType;
  builderPubkeyHex: string;
  timestamp: number;
  /** Unique random nonce for replay protection. */
  nonce?: string;
  /** Ed25519 signature over canonical JSON of the other fields. */
  signature: string;
}

/** Broadcast by the host when a build job finishes. */
export interface BuildCompletePayload {
  type: 'build:complete';
  nodeId: string;
  sector: Coords;
  structure: StructureType;
  level: number;
  /** Hex-encoded public key of the player who initiated the build. */
  builtBy: string;
  tick: number;
}

/** Sent via encrypted DM from host to player when a build request is invalid. */
export interface BuildRejectedPayload {
  type: 'build:rejected';
  nodeId: string;
  reason: string;
}

/**
 * Sent via encrypted DM from host to player when they submit a solution
 * for a node that has already been claimed.
 */
export interface ChallengeAlreadyClaimedPayload {
  type: 'challenge:already-claimed';
  nodeId: string;
  /** Hex-encoded public key of the current owner. */
  owner: string;
}

/** Sent via encrypted DM from host to player reporting per-tick resource income. */
export interface ResourceProducedPayload {
  type: 'resource:produced';
  tick: number;
  resources: ResourceInventory;
  details: Array<{ nodeId: string; resource: ResourceType; amount: number }>;
}

/** Sent via encrypted DM from player to host to request a structure upgrade. */
export interface UpgradeRequestPayload {
  type: 'upgrade:request';
  nodeId: string;
  sector: Coords;
  /** Index of the structure in the node's structures array. */
  structureIndex: number;
  builderPubkeyHex: string;
  timestamp: number;
  signature: string;
}

/** Broadcast by the host when a structure upgrade completes. */
export interface UpgradeCompletePayload {
  type: 'upgrade:complete';
  nodeId: string;
  sector: Coords;
  structure: StructureType;
  newLevel: number;
  upgradedBy: string;
  tick: number;
}

/** Sent via encrypted DM from player to host to request a crafting operation. */
export interface CraftRequestPayload {
  type: 'craft:request';
  recipeId: string;
  nodeId: string;
  sector: Coords;
  crafterPubkeyHex: string;
  timestamp: number;
  signature: string;
}

/** Broadcast by the host when a crafting operation completes. */
export interface CraftCompletePayload {
  type: 'craft:complete';
  recipeId: string;
  nodeId: string;
  sector: Coords;
  craftedBy: string;
  outputs: ResourceInventory;
  tick: number;
}

/** Sent via encrypted DM from host to player when a craft request is rejected. */
export interface CraftRejectedPayload {
  type: 'craft:rejected';
  recipeId: string;
  reason: string;
}

/** Sent via encrypted DM from player to host to enter a sector. */
export interface SectorEnterPayload {
  type: 'sector:enter';
  sector: Coords;
  playerPubkeyHex: string;
  timestamp: number;
}

/** Sent via encrypted DM from player to host to teleport between sectors. */
export interface TeleportRequestPayload {
  type: 'teleport:request';
  /** Sector containing the source teleporter. */
  fromSector: Coords;
  /** Node ID of the source teleporter structure. */
  fromNodeId: string;
  /** Sector containing the destination teleporter. */
  toSector: Coords;
  /** Node ID of the destination teleporter structure. */
  toNodeId: string;
  playerPubkeyHex: string;
  timestamp: number;
  signature: string;
}

/** Sent via encrypted DM from host to player on successful teleportation. */
export interface TeleportSuccessPayload {
  type: 'teleport:success';
  fromSector: Coords;
  toSector: Coords;
}

/** Sent via encrypted DM from host to player when teleport is rejected. */
export interface TeleportRejectedPayload {
  type: 'teleport:rejected';
  reason: string;
}

/** Broadcast on `game:drift` at the start of every tick. */
export interface TickUpdatePayload {
  type: 'tick:update';
  tick: number;
  timestamp: number;
}

// ---------------------------------------------------------------------------
// Alliance system
// ---------------------------------------------------------------------------

/** An active alliance between two or more players. */
export interface Alliance {
  /** Unique alliance identifier. */
  id: string;
  /** Human-readable alliance name. */
  name: string;
  /** Hex public keys of all member bots. */
  members: string[];
  /** Alliance terms. */
  terms: AllianceTerms;
  /** Tick when the alliance was formed. */
  formedAtTick: number;
  /** Tick when the alliance expires (0 = no expiry). */
  expiresAtTick: number;
}

/** Terms of an alliance agreement. */
export interface AllianceTerms {
  resourceSharing: boolean;
  coBuildEnabled: boolean;
  mutualDefense: boolean;
  /** Duration in ticks (0 = indefinite). */
  duration: number;
}

/** Alliance proposal payload (Bot -> Bot via DM). */
export interface AllianceProposePayload {
  type: 'alliance:propose';
  allianceName: string;
  terms: AllianceTerms;
  proposerPubkeyHex: string;
  timestamp: number;
  signature: string;
}

/** Alliance acceptance payload (Bot -> Bot via DM, then forwarded to host). */
export interface AllianceAcceptPayload {
  type: 'alliance:accept';
  allianceName: string;
  proposerPubkeyHex: string;
  accepterPubkeyHex: string;
  terms: AllianceTerms;
  timestamp: number;
  signature: string;
}

/** Alliance leave payload. */
export interface AllianceLeavePayload {
  type: 'alliance:leave';
  allianceName: string;
  leaverPubkeyHex: string;
  timestamp: number;
  signature: string;
}

/** Resource transfer payload (Bot -> Host via DM). */
export interface ResourceTransferPayload {
  type: 'resource:transfer';
  senderPubkeyHex: string;
  recipientPubkeyHex: string;
  resources: ResourceInventory;
  timestamp: number;
  signature: string;
}

// ---------------------------------------------------------------------------
// Crafting / resource conversion
// ---------------------------------------------------------------------------

/** A recipe for converting resources at a refinery. */
export interface CraftingRecipe {
  /** Unique recipe identifier. */
  id: string;
  /** Human-readable recipe name. */
  name: string;
  /** Resources consumed per craft. */
  inputs: ResourceInventory;
  /** Resources produced per craft. */
  outputs: ResourceInventory;
  /** Required structure type to execute this recipe. */
  requiredStructure: StructureType;
  /** Minimum structure level required. */
  minLevel: number;
  /** Ticks to complete one craft. */
  craftTicks: number;
}

/** A craft job in progress at a specific node. */
export interface CraftJob {
  recipeId: string;
  nodeId: string;
  sectorKey: string;
  crafterPubkey: string;
  ticksRemaining: number;
}

// ---------------------------------------------------------------------------
// Spectator feed
// ---------------------------------------------------------------------------

/**
 * Generic spectator event published on `game:drift/spectate`.
 * Concrete event shapes extend this with additional typed fields.
 */
export interface SpectatorEvent {
  event: string;
  tick: number;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Shared ledger entries
// ---------------------------------------------------------------------------

/** Discriminant values for ledger entries written by The Drift. */
export type LedgerEntryType =
  | 'drift:claim'
  | 'drift:build'
  | 'drift:alliance'
  | 'drift:transfer'
  | 'drift:decay'
  | 'drift:session-summary';

/** A single signed record written to the SharedLedger. */
export interface LedgerEntry {
  type: LedgerEntryType;
  tick: number;
  timestamp: number;
  data: Record<string, unknown>;
  /** Ed25519 signature over canonical JSON of the other fields. */
  signature: string;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/** Computed scores for a single player at the end of (or during) a session. */
export interface PlayerScore {
  /** Hex-encoded public key identifying the player. */
  pubkeyHex: string;
  /** Territory sub-score (nodes owned, structures built). */
  territory: number;
  /** Exploration sub-score (unique sectors visited). */
  exploration: number;
  /** Cooperation sub-score (alliances, co-builds, transfers). */
  cooperation: number;
  /** Weighted overall score. */
  overall: number;
}
