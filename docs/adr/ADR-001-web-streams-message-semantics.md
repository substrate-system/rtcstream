# ADR-001: Expose a data channel as a web stream pair with message semantics

**Date:** 2026-11-30

## Context

An `RTCDataChannel` exposes an event API: `onmessage` for receiving and
`send()` with manual `bufferedAmount` polling for sending. It cannot be
piped, transformed, or consumed with standard stream tooling.

`WebSocketStream` shows a good shape for a message transport as streams,
but it is Chromium-only and non-standard, so it cannot be a dependency.

## Decision

The library has two layers that resolve to the same connection object:

- `fromDataChannel(dc, opts)` wraps an existing channel and returns the
  connection synchronously. If the channel is still `connecting`, the
  streams wait for `open` internally.
- `connect(opts)` establishes a peer connection and resolves once the
  channel is open.

The connection object copies the `WebSocketStream` shape: `readable`,
`writable`, `closed`, `close()`, `channel`, and (for `connect()` only)
`pc`.

Streams carry **messages, not bytes**. One write is one `send()`, and one
received message is one chunk. `binaryType` is always set to
`'arraybuffer'` explicitly. Incoming binary is wrapped as `Uint8Array`,
and strings pass through. The library ships no codecs.

## Consequences

- The connection composes with `pipeTo`, `pipeThrough`, and any
  `TransformStream`.
- Caller framing (JSON, RPC) survives transport, because message
  boundaries are preserved.
- Callers own serialization, and they own reassembly of anything they
  split. The `/util` `chunk(size)` helper splits; nothing reassembles.
- Byte-stream (TCP-like) semantics are out of scope.
- `connect()` opens exactly one channel. For more channels, use `pc`
  and `fromDataChannel`.
- The underlying `channel` and `pc` stay reachable for stats and
  unwrapped features.
