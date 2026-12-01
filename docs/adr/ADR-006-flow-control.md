# ADR-006: Send backpressure from `bufferedAmount`, optional receive cap

**Date:** 2026-11-30

## Context

- Chrome has historically closed a data channel once about 16 MiB is
  buffered for sending.
- The real message size limit is `pc.sctp.maxMessageSize`. About 16 KiB
  is the size every browser handles.
- WebRTC has no way to pause a remote sender.

## Decision

**Send side** (in `fromDataChannel`):

- The writable uses a byte-length queuing strategy with a configurable
  `highWaterMark` (default 1 MiB).
- The channel's `bufferedAmountLowThreshold` is configurable (default
  256 KiB).
- If `bufferedAmount` plus the next chunk would exceed the high-water
  mark, the sink waits for `bufferedamountlow`, or for close or error.

**Message size:** `fromDataChannel` accepts an optional
`maxMessageSize`. When it is set, an oversized write rejects and the
channel stays open. When it is unset, `send()` failures propagate.
`connect()` always supplies it from `pc.sctp.maxMessageSize`.

**Receive side:** incoming messages queue without limit by default.
An optional `maxQueued` (a count of unread messages) errors the readable
and closes the channel when it is exceeded.

Credit-based or app-level receive flow control is out of scope, because
it would need the library on both ends.

## Consequences

- Large write bursts finish without exhausting memory or closing the
  channel.
- Framing bugs show up as rejected writes, not truncation or a dropped
  channel.
- Without `maxQueued`, a slow reader's memory grows with a fast
  sender's output. With `maxQueued`, overflow ends the connection
  instead of slowing the sender.
