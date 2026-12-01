# 05: Full close, abort and error lifecycle

**What to build:** The connection lifecycle follows `WebSocketStream`
semantics, and `AbortSignal` controls setup and teardown.

- `writable.close()` waits until `bufferedAmount` reaches 0, then closes
  the channel, so the last messages are not lost.
- `writable.abort(reason)` and `readable.cancel(reason)` close the
  channel immediately.
- A remote close ends the local readable normally, and later writes
  reject.
- An `RTCErrorEvent` on the channel, or `pc.connectionState ===
  'failed'` (in `connect()`), errors both streams and rejects `closed`.
- `connect()` owns the peer connection and closes it when the channel
  closes. `fromDataChannel` never touches a peer connection.
- `connect({signal})`: aborting before open rejects the promise and
  closes the peer connection. Aborting after open closes the connection.
  Timeouts use `AbortSignal.timeout(ms)`.
- When the connection closes, `connect()` releases its reader and
  writer locks on the signaling streams but never closes or cancels
  them, because the caller owns the transport.

This builds on the send sink from ticket 04 (the backpressure wait and
the close flush interact), so it is sequenced after it.

**Blocked by:** 04
**Touches:** `src/index.ts` (`fromDataChannel` lifecycle, `connect`
teardown and `signal` handling); `test/index.ts`.

**Status:** ready-for-agent

- [ ] Writing a large final burst then calling `writable.close()`
      delivers every message to the remote before the remote readable
      ends.
- [ ] `writable.abort()` on one side closes the channel: the remote
      readable ends and local `closed` settles.
- [ ] `readable.cancel()` on one side closes the channel.
- [ ] After a remote close, the local readable ends normally and a
      local write rejects.
- [ ] Closing the channel created by `connect()` leads to
      `pc.connectionState` becoming `'closed'`, while a channel wrapped
      by `fromDataChannel` leaves its peer connection open.
- [ ] Forcing the connection to fail (for example closing the remote
      peer connection abruptly, or dispatching an error on the channel)
      errors both streams and rejects `closed`.
- [ ] An `AbortSignal` aborted before the remote peer ever answers
      rejects `connect()` with the abort reason (assert on type) and
      leaves the peer connection closed.
- [ ] An `AbortSignal` aborted after open closes the connection and
      settles `closed`.
- [ ] After `connect()` closes, the caller's signaling readable and
      writable are unlocked and not closed (a fresh reader and writer
      can be acquired).
