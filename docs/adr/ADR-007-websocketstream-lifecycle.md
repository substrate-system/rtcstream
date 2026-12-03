# ADR-007: Lifecycle follows `WebSocketStream`; `connect()` owns the peer connection

**Date:** 2026-11-30

## Context

The connection object copies the `WebSocketStream` shape
([ADR-001](ADR-001-web-streams-message-semantics.md)), so callers will
expect the same close and error behavior. `fromDataChannel` can wrap a
channel on a peer connection that other code manages, for example one
that also carries media.

## Decision

Stream semantics:

- `writable.close()` waits until `bufferedAmount` reaches 0, then closes
  the channel.
- `writable.abort(reason)` and `readable.cancel(reason)` close the
  channel immediately.
- A remote close ends the readable normally. Later writes reject.
- An `RTCErrorEvent` on the channel, or `pc.connectionState ===
  'failed'` in `connect()`, errors both streams and rejects `closed`.

Ownership:

- `connect()` owns its peer connection and closes it when the channel
  closes.
- `fromDataChannel` never touches a peer connection.

Cancellation: `connect({signal})` takes an `AbortSignal`. Aborting before
open rejects the promise and closes the peer connection. Aborting after
open closes the connection. Timeouts use `AbortSignal.timeout(ms)`, and
there is no separate timeout option.

## Consequences

- A graceful close does not lose the last messages.
- Code that manages its own peer connection keeps control of it when it
  uses `fromDataChannel`.
- Cancellation and timeouts both go through `AbortSignal`.
