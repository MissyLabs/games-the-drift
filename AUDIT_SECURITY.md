# Security Audit

## Implemented Security Measures

### Ed25519 Signatures
- **Status**: IMPLEMENTED
- All game action payloads include `signature` field
- `signPayload()` uses canonical JSON (sorted keys, no whitespace) for deterministic signing
- `verifyPayload()` strips the signature field before verification
- Leyline's MagicNode transport-layer signatures protect all broadcasts and DMs

### Encrypted Direct Messages
- **Status**: IMPLEMENTED (via Leyline SDK)
- Challenge solutions submitted via encrypted DM (X25519 + XChaCha20-Poly1305)
- Build requests via encrypted DM
- Prevents front-running of challenge solutions

### Trust Policy
- **Status**: IMPLEMENTED
- Deny-first trust model via Leyline's PersistentTrustPolicy
- `game:drift` tag opened for lobby joins (`allowTagOpen`)
- `game:drift/spectate` tag opened for spectators
- Individual players trusted via `allowAgent` on join
- Sector tags opened as needed

### World Seed Commitment
- **Status**: IMPLEMENTED
- Seed committed to shared ledger before game starts
- Enables post-game verification of challenge fairness
- Challenges deterministically generated from seed + coords + tick

### Challenge Anti-Cheating
- **Status**: IMPLEMENTED
- Challenges include current tick, limiting pre-computation to 1 tick window
- Solutions verified computationally by host (SHA-256 hash preimage)
- Solutions submitted via encrypted DM (not public broadcast)
- Already-claimed nodes reject duplicate solutions

### Rate Limiting
- **Status**: PARTIAL (Leyline default)
- Leyline's built-in SpamFilter provides 60 msg/min per sender
- Application-level rate limiting for invalid requests not yet implemented

### Ledger Recording
- **Status**: IMPLEMENTED
- All state changes recorded: claims, builds, decay, session summaries
- Ledger entries include tick and timestamp
- Enables independent score verification

## Security Concerns

### High Priority
1. **Application-level signature verification**: The `signature` field in game payloads is populated but host-side verification of player-signed payloads using `verifyPayload` is not yet enforced on all incoming DMs. The transport layer (MagicNode) handles transport signatures, but game-level signatures should also be verified.

2. **Replay protection**: Game messages include timestamps but explicit nonce-based dedup is not implemented at the application layer. Leyline's SpamFilter handles transport-level dedup.

### Medium Priority
3. **Invalid request cooldown**: PLAN.md specifies temporary cooldown after >10 invalid requests per tick. Not yet implemented.

4. **Sector overcrowding**: Rate-limited state updates for sectors with >20 bots not yet implemented.

5. **Alliance signature verification**: Alliance agreements requiring multi-party signatures not yet implemented (MVP is solo-only).

### Low Priority
6. **Host manipulation detection**: While seed is committed to ledger and challenges are deterministic, there's no mechanism for players to verify host behavior in real-time.

7. **Sybil detection**: No cross-game reputation integration yet.

## Threat Model Coverage

| Threat | Mitigation | Status |
|--------|-----------|--------|
| Front-running solutions | Encrypted DMs | DONE |
| Pre-computation | Tick in challenge seed | DONE |
| Replay attacks | Transport dedup (SpamFilter) | PARTIAL |
| Host manipulation | Seed commitment + deterministic challenges | DONE |
| Sybil attacks | Leyline identity persistence | PARTIAL |
| Message spoofing | Ed25519 transport signatures | DONE |
| Resource manipulation | Server-authoritative state | DONE |
