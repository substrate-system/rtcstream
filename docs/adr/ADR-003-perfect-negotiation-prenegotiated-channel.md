# ADR-003: Perfect negotiation over a pre-negotiated channel with trickle ICE

**Date:** 2026-11-30

## Context

Two peers that start at the same time both create offers. This offer
collision is called glare. Hand-written offer/answer code usually
deadlocks or needs one side to be designated the caller. A live
connection may also need renegotiation or an ICE restart.

## Decision

- `connect()` implements **perfect negotiation**, the W3C/MDN pattern
  with one polite and one impolite peer. See
  [ADR-004](ADR-004-nonce-role-selection.md) for how roles are chosen.
- The data channel is **pre-negotiated**. Both peers call
  `createDataChannel` with `negotiated: true` and an agreed `id`
  (default 0). `connect()` has no `ondatachannel` path.
- **Trickle ICE only.** Candidates are sent as they are gathered.
- Signaling stays live for the whole lifetime of the connection, so
  ICE restarts and renegotiation keep working.

## Consequences

- Both peers can run identical code and start at the same time.
- Both peers must pass compatible `channel` options (`id`, `ordered`,
  and so on). The library cannot detect a mismatch.
- Non-trickle ICE, and copy-paste or QR-code signaling, are out of
  scope.
- The signaling transport must stay up while the connection is in use.
