<!-- redeye:review from=1e6fc9c6b207080cde15f8af018c0d7a843d05c2 to=08155962d7a93bb00b4e7ac7e71cb046303e411f status=fixed -->
## 2026-12-02 14:17 -- review 1e6fc9c..0815596 -- 2 of 2 fixed
- [x] sendFile writes no abort control message when the signal aborts during the start write, so the receiver keeps a file that never ends
    src/files.ts:139-145 -- the `start` send sits outside the try/catch that writes `abort`. If `signal` aborts while that write waits on backpressure (for example, a chat backlog or a slow channel), `send()` rejects with the reason, but `writer.write(start)` is already queued and is delivered. The receiver emits `file`, then nothing more until the whole input ends. In stream mode the file's `ReadableStream` stays open for the rest of the connection. The spec says an abort writes an abort control message, best effort. No test covers an abort before the first frame.
- [x] sendFile rejects as aborted even though the end message was already queued, so the receiver completes a file the sender reports as cancelled
    src/files.ts:165 -- `send(writer, end, signal)` queues `end` and then races it against `signal`. If the signal aborts while that last write is pending, `sendFile` rejects with `signal.reason`, but `end` is still delivered and the receiver emits `complete` with the full Blob. The catch that writes `abort` does not cover this write, and it would arrive too late anyway. The sender UI shows "failed" while the peer shows a finished file.

### Fix
- attempts: 1 of 4
- effort: medium
- agent exit code: 0
- result: merged

# Notes

## Finding 1: no abort message when the signal aborts during the start write
- Test: `files: aborting during the start write gives error` in
  `test/files.ts`. Nothing reads the output while `sendFile` queues the
  start, so the start write is pending when the signal aborts.
  Asserts the receiver's `error` comes before the next app message.
- Fix: `src/files.ts` -- the start write moved inside the `try` whose
  catch writes the `abort` control message.

## Finding 2: sendFile rejects as aborted after `end` was queued
- Test: `files: an abort after the file completes does not reject`.
  A `WritableStream` sink forwards each write into `receiveFiles()` and
  holds it until the receiver emits that message's event (an empty file
  gives `file`, then `complete`). On `complete` the test aborts, then
  releases the write. Expects `sendFile` to resolve.
- Interpretation: the `end` write cannot be recalled once queued, so the
  honest outcome is to resolve (the receiver completed). The signal is
  checked right before queuing `end` (inside the try, so an earlier
  abort still writes `abort`); the `end` write itself is no longer
  raced against the signal.
- Files: `src/files.ts` (JSDoc too), `README.md` (sendFile signal
  bullet), `test/files.ts`.

## Final gate
- `npm test` passed in full (exit 0). Lint and `tsc --noEmit` clean.
- AGENTS.md: added how to test a pending `sendFile` write.
---
