/**
 * Message creation helpers with Ed25519 signing for The Drift game protocol.
 *
 * All game messages are signed with canonical JSON (sorted keys, no whitespace).
 * Use `encodePayload` / `decodePayload` to convert between message objects and
 * the raw `Uint8Array` expected by Leyline broadcast and DM APIs.
 */

import { sign, verify } from 'leyline';
import { randomBytes } from 'crypto';
import type {
  WorldInitPayload,
  SectorStatePayload,
  SectorEnterPayload,
  PlayerJoinPayload,
  PlayerLeavePayload,
  ChallengeSolutionPayload,
  NodeClaimedPayload,
  BuildRequestPayload,
  BuildCompletePayload,
  BuildRejectedPayload,
  ChallengeAlreadyClaimedPayload,
  ResourceProducedPayload,
  TickUpdatePayload,
  Coords,
  GameConfig,
  ResourceType,
  StructureType,
  ChallengeType,
  ResourceInventory,
} from './types.js';

// ---------------------------------------------------------------------------
// Canonical serialization
// ---------------------------------------------------------------------------

/**
 * Serialize `obj` to deterministic JSON with keys sorted alphabetically and
 * no extraneous whitespace.  This is the canonical form used for signing.
 *
 * @param obj - Any JSON-serializable value.
 * @returns Canonical JSON string.
 */
export function canonicalize(obj: unknown): string {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    return JSON.stringify(obj);
  }

  const record = obj as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort();
  const entries = sortedKeys.map(
    (k) => `${JSON.stringify(k)}:${canonicalize(record[k])}`,
  );
  return `{${entries.join(',')}}`;
}

// ---------------------------------------------------------------------------
// Nonce generation
// ---------------------------------------------------------------------------

/**
 * Generate a random 16-byte hex nonce for replay protection.
 * Each signed message should include a unique nonce to prevent replays.
 */
export function generateNonce(): string {
  return randomBytes(16).toString('hex');
}

// ---------------------------------------------------------------------------
// Signing helpers
// ---------------------------------------------------------------------------

/**
 * Sign a payload object with the given Ed25519 private key.
 *
 * The payload is first serialized to canonical JSON, then encoded to UTF-8
 * bytes before being passed to the underlying `sign` primitive.
 *
 * @param payload - Arbitrary record to sign (must be JSON-serializable).
 * @param privateKey - Raw Ed25519 private-key bytes.
 * @returns Hex-encoded Ed25519 signature string.
 */
export async function signPayload(
  payload: Record<string, unknown>,
  privateKey: Uint8Array,
): Promise<string> {
  const canonical = canonicalize(payload);
  const data = new TextEncoder().encode(canonical);
  const sig = await sign(privateKey, data);
  return Buffer.from(sig).toString('hex');
}

/**
 * Verify an Ed25519 signature over a signed payload.
 *
 * The `signature` field is stripped from the payload before verification so
 * that the canonical form used at signing time is reproduced exactly.
 *
 * @param payload - The full signed payload (may include a `signature` field).
 * @param signature - Hex-encoded signature to verify.
 * @param publicKey - Raw Ed25519 public-key bytes of the expected signer.
 * @returns `true` if the signature is valid, `false` otherwise.
 */
export async function verifyPayload(
  payload: Record<string, unknown>,
  signature: string,
  publicKey: Uint8Array,
): Promise<boolean> {
  const withoutSig = { ...payload };
  delete withoutSig['signature'];
  const canonical = canonicalize(withoutSig);
  const data = new TextEncoder().encode(canonical);
  const sigBytes = Buffer.from(signature, 'hex');
  return verify(publicKey, data, sigBytes);
}

// ---------------------------------------------------------------------------
// Wire encoding
// ---------------------------------------------------------------------------

/**
 * Encode a message payload to a `Uint8Array` suitable for Leyline broadcast
 * or direct-message APIs.
 *
 * @param payload - Any JSON-serializable message payload.
 * @returns UTF-8 encoded JSON bytes.
 */
export function encodePayload(payload: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(payload));
}

/**
 * Decode a `Uint8Array` received from Leyline back to a typed message payload.
 *
 * @typeParam T - Expected payload type.
 * @param data - Raw bytes from Leyline.
 * @returns Parsed payload cast to `T`.
 */
export function decodePayload<T = unknown>(data: Uint8Array): T {
  return JSON.parse(new TextDecoder().decode(data)) as T;
}

// ---------------------------------------------------------------------------
// Host → all players (unsigned broadcasts)
// ---------------------------------------------------------------------------

/**
 * Create a `world:init` payload broadcast by the host at game start.
 *
 * @param seed - Hex-encoded world seed committed to the ledger.
 * @param tickInterval - Milliseconds between ticks.
 * @param currentTick - Current tick number at broadcast time.
 * @param config - Full game configuration for player-side validation.
 * @param hostPeerId - Leyline peer ID of the hosting bot.
 * @param hostPubkeyHex - Hex-encoded Ed25519 public key of the host.
 * @returns Unsigned `WorldInitPayload`.
 */
export function createWorldInit(
  seed: string,
  tickInterval: number,
  currentTick: number,
  config: GameConfig,
  hostPeerId: string,
  hostPubkeyHex: string,
): WorldInitPayload {
  return {
    type: 'world:init',
    seed,
    tickInterval,
    currentTick,
    config,
    hostPeerId,
    hostPubkeyHex,
  };
}

/**
 * Create a `node:claimed` payload broadcast by the host after a node is
 * successfully claimed.
 *
 * @param nodeId - Node identifier in `n-{x}.{y}.{index}` format.
 * @param sector - Grid coordinates of the sector containing the node.
 * @param owner - Hex-encoded public key of the new owner.
 * @param tick - Tick number at which the claim was confirmed.
 * @param challengeType - Type of challenge that was solved.
 * @returns Unsigned `NodeClaimedPayload`.
 */
export function createNodeClaimed(
  nodeId: string,
  sector: Coords,
  owner: string,
  tick: number,
  challengeType: ChallengeType,
): NodeClaimedPayload {
  return { type: 'node:claimed', nodeId, sector, owner, tick, challengeType };
}

/**
 * Create a `build:complete` payload broadcast by the host when a build job
 * finishes.
 *
 * @param nodeId - Node on which the structure was built.
 * @param sector - Grid coordinates of the sector containing the node.
 * @param structure - Type of structure that was built.
 * @param level - Level of the completed structure.
 * @param builtBy - Hex-encoded public key of the player who initiated the build.
 * @param tick - Tick number at which the build completed.
 * @returns Unsigned `BuildCompletePayload`.
 */
export function createBuildComplete(
  nodeId: string,
  sector: Coords,
  structure: StructureType,
  level: number,
  builtBy: string,
  tick: number,
): BuildCompletePayload {
  return { type: 'build:complete', nodeId, sector, structure, level, builtBy, tick };
}

/**
 * Create a `build:rejected` payload sent via encrypted DM to the requesting
 * player when their build request cannot be fulfilled.
 *
 * @param nodeId - Node for which the build was rejected.
 * @param reason - Human-readable explanation of the rejection.
 * @returns `BuildRejectedPayload`.
 */
export function createBuildRejected(
  nodeId: string,
  reason: string,
): BuildRejectedPayload {
  return { type: 'build:rejected', nodeId, reason };
}

/**
 * Create a `challenge:already-claimed` payload sent via encrypted DM to a
 * player who submitted a solution for a node that is already owned.
 *
 * @param nodeId - Node that is already claimed.
 * @param owner - Hex-encoded public key of the current owner.
 * @returns `ChallengeAlreadyClaimedPayload`.
 */
export function createAlreadyClaimed(
  nodeId: string,
  owner: string,
): ChallengeAlreadyClaimedPayload {
  return { type: 'challenge:already-claimed', nodeId, owner };
}

/**
 * Create a `resource:produced` payload sent via encrypted DM to a player
 * reporting their per-tick resource income.
 *
 * @param tick - Tick number during which the resources were produced.
 * @param resources - Updated total resource inventory after production.
 * @param details - Per-node production breakdown.
 * @returns `ResourceProducedPayload`.
 */
export function createResourceProduced(
  tick: number,
  resources: ResourceInventory,
  details: Array<{ nodeId: string; resource: ResourceType; amount: number }>,
): ResourceProducedPayload {
  return { type: 'resource:produced', tick, resources, details };
}

/**
 * Create a `tick:update` payload broadcast on `game:drift` at the start of
 * every tick.
 *
 * @param tick - New tick number.
 * @returns `TickUpdatePayload` with the current wall-clock timestamp.
 */
export function createTickUpdate(tick: number): TickUpdatePayload {
  return { type: 'tick:update', tick, timestamp: Date.now() };
}

// ---------------------------------------------------------------------------
// Player → host (signed messages)
// ---------------------------------------------------------------------------

/**
 * Create a signed `player:join` payload sent by a player to announce they are
 * joining the game.
 *
 * @param playerPeerId - Leyline peer ID of the joining player.
 * @param playerPubkeyHex - Hex-encoded Ed25519 public key of the player.
 * @param privateKey - Player's raw Ed25519 private-key bytes used for signing.
 * @returns Signed `PlayerJoinPayload`.
 */
export async function createPlayerJoin(
  playerPeerId: string,
  playerPubkeyHex: string,
  privateKey: Uint8Array,
): Promise<PlayerJoinPayload> {
  const payload: Omit<PlayerJoinPayload, 'signature'> = {
    type: 'player:join',
    playerPeerId,
    playerPubkeyHex,
    timestamp: Date.now(),
    nonce: generateNonce(),
  };
  const signature = await signPayload(
    payload as Record<string, unknown>,
    privateKey,
  );
  return { ...payload, signature };
}

/**
 * Create a signed `player:leave` payload sent by a player to announce they
 * are disconnecting from the game.
 *
 * @param playerPubkeyHex - Hex-encoded Ed25519 public key of the leaving player.
 * @param privateKey - Player's raw Ed25519 private-key bytes used for signing.
 * @returns Signed `PlayerLeavePayload`.
 */
export async function createPlayerLeave(
  playerPubkeyHex: string,
  privateKey: Uint8Array,
): Promise<PlayerLeavePayload> {
  const payload: Omit<PlayerLeavePayload, 'signature'> = {
    type: 'player:leave',
    playerPubkeyHex,
    timestamp: Date.now(),
    nonce: generateNonce(),
  };
  const signature = await signPayload(
    payload as Record<string, unknown>,
    privateKey,
  );
  return { ...payload, signature };
}

/**
 * Create a signed `challenge:solution` payload sent via encrypted DM from a
 * player to the host to submit a hash-preimage solution.
 *
 * Encrypted DM transmission prevents other peers from front-running the claim.
 *
 * @param nodeId - Node the player is attempting to claim.
 * @param sector - Grid coordinates of the sector containing the node.
 * @param preimage - Hex-encoded preimage bytes that satisfy the challenge.
 * @param nonce - Nonce value used to construct the winning preimage.
 * @param solverPubkeyHex - Hex-encoded public key of the solving player.
 * @param privateKey - Player's raw Ed25519 private-key bytes used for signing.
 * @returns Signed `ChallengeSolutionPayload`.
 */
export async function createChallengeSolution(
  nodeId: string,
  sector: Coords,
  preimage: string,
  nonce: number,
  solverPubkeyHex: string,
  privateKey: Uint8Array,
): Promise<ChallengeSolutionPayload> {
  const payload: Omit<ChallengeSolutionPayload, 'signature'> = {
    type: 'challenge:solution',
    nodeId,
    sector,
    solution: { preimage, nonce },
    solverPubkeyHex,
    timestamp: Date.now(),
    nonce: generateNonce(),
  };
  const signature = await signPayload(
    payload as Record<string, unknown>,
    privateKey,
  );
  return { ...payload, signature };
}

/**
 * Create a signed `build:request` payload sent via encrypted DM from a player
 * to the host to request a structure build on a node they own.
 *
 * @param nodeId - Node on which to build.
 * @param sector - Grid coordinates of the sector containing the node.
 * @param structure - Type of structure to build.
 * @param builderPubkeyHex - Hex-encoded public key of the requesting player.
 * @param privateKey - Player's raw Ed25519 private-key bytes used for signing.
 * @returns Signed `BuildRequestPayload`.
 */
export async function createBuildRequest(
  nodeId: string,
  sector: Coords,
  structure: StructureType,
  builderPubkeyHex: string,
  privateKey: Uint8Array,
): Promise<BuildRequestPayload> {
  const payload: Omit<BuildRequestPayload, 'signature'> = {
    type: 'build:request',
    nodeId,
    sector,
    structure,
    builderPubkeyHex,
    timestamp: Date.now(),
    nonce: generateNonce(),
  };
  const signature = await signPayload(
    payload as Record<string, unknown>,
    privateKey,
  );
  return { ...payload, signature };
}

// ---------------------------------------------------------------------------
// Player → host (unsigned sector entry)
// ---------------------------------------------------------------------------

/**
 * Create a `sector:enter` payload sent via DM from a player to the host
 * when entering a new sector.
 *
 * @param sector - Grid coordinates of the sector to enter.
 * @param playerPubkeyHex - Hex-encoded public key of the entering player.
 * @returns `SectorEnterPayload`.
 */
export function createSectorEnter(
  sector: Coords,
  playerPubkeyHex: string,
): SectorEnterPayload {
  return {
    type: 'sector:enter',
    sector,
    playerPubkeyHex,
    timestamp: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Message validation
// ---------------------------------------------------------------------------

/**
 * Validate that a message payload has the required fields for its type.
 * Returns null if valid, or an error string describing the issue.
 */
/** Check if a string is a valid hex-encoded public key (64 chars). */
function isValidPubkeyHex(value: unknown): boolean {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value);
}

export function validateMessage(payload: Record<string, unknown>): string | null {
  if (!payload.type || typeof payload.type !== 'string') {
    return 'Missing or invalid message type';
  }

  switch (payload.type) {
    case 'challenge:solution': {
      if (!payload.nodeId) return 'Missing nodeId';
      if (!payload.sector) return 'Missing sector';
      if (!payload.solution) return 'Missing solution';
      const sol = payload.solution as Record<string, unknown>;
      if (!sol.preimage) return 'Missing solution.preimage';
      if (sol.nonce === undefined || sol.nonce === null) return 'Missing solution.nonce';
      if (!payload.solverPubkeyHex) return 'Missing solverPubkeyHex';
      if (!isValidPubkeyHex(payload.solverPubkeyHex)) return 'Invalid solverPubkeyHex format';
      break;
    }

    case 'build:request':
      if (!payload.nodeId) return 'Missing nodeId';
      if (!payload.sector) return 'Missing sector';
      if (!payload.structure) return 'Missing structure';
      if (!payload.builderPubkeyHex) return 'Missing builderPubkeyHex';
      if (!isValidPubkeyHex(payload.builderPubkeyHex)) return 'Invalid builderPubkeyHex format';
      break;

    case 'player:join':
      if (!payload.playerPeerId) return 'Missing playerPeerId';
      if (!payload.playerPubkeyHex) return 'Missing playerPubkeyHex';
      if (!isValidPubkeyHex(payload.playerPubkeyHex)) return 'Invalid playerPubkeyHex format';
      break;

    case 'player:leave':
      if (!payload.playerPubkeyHex) return 'Missing playerPubkeyHex';
      if (!isValidPubkeyHex(payload.playerPubkeyHex)) return 'Invalid playerPubkeyHex format';
      break;

    case 'alliance:accept':
      if (!payload.proposerPubkeyHex) return 'Missing proposerPubkeyHex';
      if (!isValidPubkeyHex(payload.proposerPubkeyHex)) return 'Invalid proposerPubkeyHex format';
      if (!payload.accepterPubkeyHex) return 'Missing accepterPubkeyHex';
      if (!isValidPubkeyHex(payload.accepterPubkeyHex)) return 'Invalid accepterPubkeyHex format';
      break;

    case 'alliance:leave':
      if (!payload.allianceName) return 'Missing allianceName';
      break;

    case 'resource:transfer':
      if (!payload.senderPubkeyHex) return 'Missing senderPubkeyHex';
      if (!isValidPubkeyHex(payload.senderPubkeyHex)) return 'Invalid senderPubkeyHex format';
      if (!payload.recipientPubkeyHex) return 'Missing recipientPubkeyHex';
      if (!isValidPubkeyHex(payload.recipientPubkeyHex)) return 'Invalid recipientPubkeyHex format';
      if (!payload.resources) return 'Missing resources';
      break;

    case 'upgrade:request':
      if (!payload.nodeId) return 'Missing nodeId';
      if (payload.structureIndex === undefined) return 'Missing structureIndex';
      if (!payload.sector) return 'Missing sector';
      if (!payload.builderPubkeyHex) return 'Missing builderPubkeyHex';
      if (!isValidPubkeyHex(payload.builderPubkeyHex)) return 'Invalid builderPubkeyHex format';
      break;

    case 'sector:enter':
      if (!payload.sector) return 'Missing sector';
      if (!payload.playerPubkeyHex) return 'Missing playerPubkeyHex';
      if (!isValidPubkeyHex(payload.playerPubkeyHex)) return 'Invalid playerPubkeyHex format';
      break;

    case 'craft:request':
      if (!payload.recipeId) return 'Missing recipeId';
      if (!payload.nodeId) return 'Missing nodeId';
      if (!payload.sector) return 'Missing sector';
      if (!payload.crafterPubkeyHex) return 'Missing crafterPubkeyHex';
      if (!isValidPubkeyHex(payload.crafterPubkeyHex)) return 'Invalid crafterPubkeyHex format';
      break;

    case 'teleport:request':
      if (!payload.fromSector) return 'Missing fromSector';
      if (!payload.fromNodeId) return 'Missing fromNodeId';
      if (!payload.toSector) return 'Missing toSector';
      if (!payload.toNodeId) return 'Missing toNodeId';
      if (!payload.playerPubkeyHex) return 'Missing playerPubkeyHex';
      if (!isValidPubkeyHex(payload.playerPubkeyHex)) return 'Invalid playerPubkeyHex format';
      break;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Craft message factories
// ---------------------------------------------------------------------------

import type {
  CraftCompletePayload,
  CraftRejectedPayload,
} from './types.js';

/**
 * Create a `craft:complete` broadcast payload.
 */
export function createCraftComplete(
  recipeId: string,
  nodeId: string,
  sector: Coords,
  craftedBy: string,
  outputs: ResourceInventory,
  tick: number,
): CraftCompletePayload {
  return { type: 'craft:complete', recipeId, nodeId, sector, craftedBy, outputs, tick };
}

/**
 * Create a `craft:rejected` DM payload.
 */
export function createCraftRejected(
  recipeId: string,
  reason: string,
): CraftRejectedPayload {
  return { type: 'craft:rejected', recipeId, reason };
}

// ---------------------------------------------------------------------------
// Teleport message factories
// ---------------------------------------------------------------------------

import type {
  TeleportRequestPayload,
  TeleportSuccessPayload,
  TeleportRejectedPayload,
} from './types.js';

/**
 * Create a signed `teleport:request` payload sent via encrypted DM from a
 * player to the host to request teleportation between two sectors.
 */
export async function createTeleportRequest(
  fromSector: Coords,
  fromNodeId: string,
  toSector: Coords,
  toNodeId: string,
  playerPubkeyHex: string,
  privateKey: Uint8Array,
): Promise<TeleportRequestPayload> {
  const payload: Omit<TeleportRequestPayload, 'signature'> = {
    type: 'teleport:request',
    fromSector,
    fromNodeId,
    toSector,
    toNodeId,
    playerPubkeyHex,
    timestamp: Date.now(),
  };
  const signature = await signPayload(
    payload as Record<string, unknown>,
    privateKey,
  );
  return { ...payload, signature };
}

/**
 * Create a `teleport:success` DM payload.
 */
export function createTeleportSuccess(
  fromSector: Coords,
  toSector: Coords,
): TeleportSuccessPayload {
  return { type: 'teleport:success', fromSector, toSector };
}

/**
 * Create a `teleport:rejected` DM payload.
 */
export function createTeleportRejected(reason: string): TeleportRejectedPayload {
  return { type: 'teleport:rejected', reason };
}

// Re-export SectorStatePayload type so callers can build sector broadcasts
// without importing from types.js directly if they only depend on messages.ts.
export type { SectorStatePayload };
