# ADR-005: Model signaling as a caller-owned stream pair of plain messages

**Date:** 2026-11-30

## Context

WebRTC needs an out-of-band transport for descriptions and ICE
candidates. Callers use many transports: `BroadcastChannel`, WebSocket,
`MessagePort`, app-specific callbacks. The core should not know which one
is in use, and tests need an in-process transport.

## Decision

Signaling is a `{readable, writable}` pair of **signal messages**. These
are plain, JSON-serializable objects in a discriminated union on `type`:

- `{type: 'hello', nonce: number, ack?: number}`
- `{type: 'description', description: RTCSessionDescriptionInit}`
- `{type: 'candidate', candidate: RTCIceCandidateInit|null}`

One signaling pair carries traffic for exactly one remote peer.
Addressing, rooms, and multi-peer routing belong to the caller.

A signaling transport must deliver one peer's messages in order. It may
lose messages sent before the remote peer is listening, but not after.
The `hello` acknowledgement in
[ADR-004](ADR-004-nonce-role-selection.md) recovers from that early
loss. Adapters start listening when they are created, so messages that
arrive before `connect()` reads are queued, not dropped.

The caller owns the transport. `connect()` holds reader and writer locks
on the signaling streams for the connection's lifetime. On close it
releases the locks, but it never closes or cancels the streams.

The `/signaling` subpath ships the adapters `fromWebSocket`,
`fromMessagePort`, `fromCallbacks`, and `pair()` (two linked in-memory
pairs). `fromBroadcastChannel` lives in its own subpath,
`/broadcast-channel` (see the note below). They share the options
`encode`, `decode`, and `filter`.

**Note (2026-12-02):** `fromBroadcastChannel` moved from `/signaling`
to `/broadcast-channel`. A `BroadcastChannel` only reaches same-origin
pages that share browser storage (one browser, one profile), so it
cannot connect two profiles, two browsers, or two machines. It is useful
for tests and local experiments, and should not sit in the same import
as the adapters a production app uses. No other module imports it, so
the main entry and `/signaling` never bundle it. Its signature, options
and behavior did not change.

## Consequences

- Any transport works after one adapter call, and tests connect two
  peers in one process with `pair()`.
- Multi-peer apps must give each remote peer its own signaling pair. On
  a shared transport, `filter` can drop traffic meant for other peers.
- Callers close their own transport after the connection closes.
- A custom `fromCallbacks` transport must preserve order and must not
  drop messages once both ends are listening.
