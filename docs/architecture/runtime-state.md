# Runtime state

Sources: [spec](../../.scratch/rtcstream/spec.md),
[`src/index.ts`](../../src/index.ts),
[ADR-006](../adr/ADR-006-flow-control.md),
[ADR-007](../adr/ADR-007-websocketstream-lifecycle.md).

Status: everything on this page is **planned** (tickets 01 to 05). No
connection code exists yet.

## Persistence

The library keeps no durable state. It uses no storage APIs, files, or
caches, and nothing survives a page reload or process exit. All state
belongs to a single connection and is released when that connection
closes.

## Resources per connection

| Resource | Created by | Closed by | Notes |
|----------|------------|-----------|-------|
| `RTCPeerConnection` | `connect()`, or the caller when it uses `fromDataChannel` | `connect()` when the channel closes. `fromDataChannel` never closes it. | Exposed as `pc` (`connect()` only) |
| `RTCDataChannel` | `connect()` (`negotiated: true`, `id` default 0), or the caller | The connection object (`close()`, `writable.abort`, `readable.cancel`, remote close) | Exposed as `channel`. `binaryType` is forced to `'arraybuffer'`. |
| Signaling streams | The caller, usually through a `/signaling` adapter | The caller, always | `connect()` holds reader and writer locks for the connection's lifetime and releases them on close |
| `readable` queue | `fromDataChannel` | Ends on close, errors on failure | Unread incoming messages |
| `writable` queue | `fromDataChannel` | Flushed on `close()`, dropped on `abort()` | Pending outgoing chunks, byte-length strategy |
| `closed` promise | `fromDataChannel` / `connect()` | Resolves on clean close, rejects on error | |

## Buffers and limits

| Option | Default | Scope | Effect when exceeded |
|--------|---------|-------|----------------------|
| `highWaterMark` | 1 MiB | Send | The sink waits for `bufferedamountlow`, close, or error before sending |
| `bufferedAmountLowThreshold` | 256 KiB | Send | Sets `channel.bufferedAmountLowThreshold` |
| `maxMessageSize` | Unset in `fromDataChannel`. `pc.sctp.maxMessageSize` in `connect()`. | Send | The write rejects and the channel stays open |
| `maxQueued` | Unset (unbounded) | Receive | The readable errors and the channel closes |

When `maxMessageSize` is unset, the library does no size check, and the
engine's own `send()` failure is what surfaces.

## Security properties

- Data channel payloads are encrypted by WebRTC (DTLS).
- Signal messages contain session descriptions and ICE candidates,
  which include the peer's IP addresses. The library sends them over
  the caller's transport as given, with no encryption or
  authentication. Securing and authenticating that transport is the
  caller's job.
- The library logs nothing.
