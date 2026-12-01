# 04: Flow control: send backpressure, max message size, and `maxQueued`

**What to build:** Sending large amounts of data does not exhaust memory
or make the browser close the channel, oversized messages fail loudly,
and a fast remote peer cannot grow the receiver's memory without limit.

Send side (in `fromDataChannel`, passed through by `connect()`):

- The writable uses a byte-length queuing strategy with a configurable
  `highWaterMark` (default 1 MiB).
- The channel's `bufferedAmountLowThreshold` is set to a configurable
  value (default 256 KiB).
- Before sending, if `bufferedAmount` plus the chunk would exceed the
  high-water mark, the sink waits for `bufferedamountlow`, or for the
  channel to close or error, whichever comes first.
- `maxMessageSize` option: when set, a write whose byte length exceeds
  it rejects with an error and the channel stays open. When unset, no
  check is done and `send()` failures propagate. `connect()` always
  supplies it from `pc.sctp.maxMessageSize`.

Receive side: incoming messages queue without limit by default. An
optional `maxQueued` (count of unread messages) errors the readable and
closes the channel when exceeded.

**Blocked by:** 02
**Touches:** `src/index.ts` (`fromDataChannel` sink and source, option
types, `connect` pass-through of `highWaterMark`,
`bufferedAmountLowThreshold`, `maxQueued`, `maxMessageSize`);
`test/index.ts`.

**Status:** ready-for-agent

- [ ] A burst of writes totalling several times `highWaterMark` (for
      example 8 MiB in 16 KiB messages) completes, and the receiver
      reads every byte in order (browser and Node suites).
- [ ] While the burst is in flight, a pending `writer.write()` promise
      does not resolve until buffered data has drained (observed via
      `writer.desiredSize` going non-positive and the write promise
      settling later; no fixed sleeps).
- [ ] With `fromDataChannel(dc, {maxMessageSize})`, a write larger than
      the limit rejects, and a subsequent small write on the same
      writable still arrives.
- [ ] Through `connect()`, a write larger than
      `pc.sctp.maxMessageSize` rejects and the channel stays open.
- [ ] With `maxQueued: n`, sending more than `n` messages to a peer that
      never reads errors that peer's readable and closes the channel.
- [ ] A sink waiting on backpressure settles (rejects) instead of
      hanging when the channel closes during the wait.
