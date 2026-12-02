<!-- redeye:entry ticket=simple-example:3 attempt=1 outcome=done -->
## 2026-12-02 13:58 -- simple-example/03 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.85. Checked items: "A file and a chat string sent over a real `connect()` pair both arrive intact", "`test/cjs.cjs` loads the `/files` CJS entry, and the README documents every export with an example that type-checks".

### Agent notes
# Notes: 03-files-blob-mode

## Design
- `src/files.ts`: `sendFile(writer, blob, {name, onProgress, signal})`,
  `receiveFiles({mode, maxFileSize})`, types `FileWriter`,
  `SendFileOptions`, `ReceiveFilesOptions`, `FileMode` (only `'blob'`
  for now; ticket 04 widens it), `FileEvent` union of
  `FileStartEvent|FileProgressEvent|FileCompleteEvent|FileErrorEvent`.
- Events: `{type:'file', id, name, size, mime}`,
  `{type:'progress', id, received}`, `{type:'complete', id, blob}`,
  `{type:'error', id, reason:Error}`. Stream mode (04) can add a
  `stream` field to `file` and make `complete.blob` mode-dependent
  (e.g. overloads on `mode`).
- Wire: JSON control with key `rtcstream/file` = start|end|abort;
  frames = marker F7 52 54 46, uint32 BE id, bytes; 16 KiB total.
- Sender races each write against `signal`, then queues a best-effort
  abort control (not awaited, so it cannot hang on backpressure).
- Receiver: after an `error`, the id goes into a `failed` set so its
  later frames/end are swallowed (not passed through). Frames for an
  unknown id are dropped. An `end` with fewer bytes than declared
  gives `error`.
- onProgress is not called for a 0-byte file (no frames).

## Progress
- Item 1 (sizes around frame boundary): test/files.ts, src/files.ts.
  The first implementation slice was written in one go (full module);
  later items add tests against it and each test was checked to fail
  by breaking the matching code path.
- Items 2-4 (progress, concurrent, pass-through): one commit. Each test
  was checked against a sabotaged src/files.ts.
- Items 5-8 (maxFileSize, over declared size, abort, input ends):
  - "Over declared size" is driven through the public API with a
    `ShortBlob` test class (reports a smaller `size` than its bytes).
    Without the per-frame check the file still fails at `end` (size
    mismatch), so the test also asserts no `progress` passes the
    declared size.
  - Abort: without the abort control, the receiver still errors at
    flush, so the test asserts the `error` precedes the next app
    message.
  - Dropped the per-frame `received > maxFileSize` check: a declared
    size over the limit fails at start, so received bytes can only
    pass the limit after passing the declared size. Dead code.
  - "Input ends mid-file": the test closes the in-memory writer from
    `onProgress` after the first frame.
- Item 9 (real connect() pair): test in test/files.ts; passes in Node
  and Chromium.
- Item 10 (CJS + README): test/cjs.cjs line (red before build, green
  after). README "Files" section documents every export; examples
  type-checked with the AGENTS.md scratch-file recipe. Glossary: "File
  transfer", "File event". Modules table row added.
- AGENTS.md: new "Files (`src/files.ts`)" section with testing notes.
- `chunk()` from util is not used: framing needs a header per piece, so
  slicing the Blob directly was simpler.
- Final gate: `npm test` passed in full (node 247, chromium 247, cross,
  relay, cjs, bundle). Lint clean.

---
<!-- redeye:entry ticket=simple-example:1 attempt=1 outcome=done -->
## 2026-12-02 13:59 -- simple-example/01 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.52. Checked items: none.

### Agent notes
# Ticket 01: PeerRestartError

## Item 1+2: reject with PeerRestartError, pc closed
- src/index.ts: chooseRole returns {polite, remoteNonce}. The connect()
  signal loop handles hello itself; before open a hello with a nonce
  other than remoteNonce calls the per-phase `onRestart`, which uses the
  same `stop()` as abort-before-open. Reset to a no-op after open.
- test/roles.ts: `settledPair()` taps forward only hellos (no side can
  open); the first side to write a description has settled roles and
  gets the injected hello. `recording()` subclasses #rtc
  RTCPeerConnection to observe the rejecting side's pc state.
- Red confirmed (Node suite hung on the new test), then green.

## Items 3+4: repeat nonce ignored, explicit polite not rejected
- `injectOnSettle()` in test/roles.ts forwards everything and injects
  into the first side to write a description.
- These pass on the implementation from item 1 (regression guards).
  Proven able to fail by temporary breaks: dropping the
  `remoteNonce !== undefined` guard fails the polite test; dropping the
  nonce comparison fails the repeat test (run with test.only via a
  temporary entry, since that break stalls the full suite).

## Docs (no test-first: docs only)
- README: "Peer restart" bullet after "Connection limit" with a TS
  example; type-checked via a scratch file (deleted).
- docs/adr/ADR-009-peer-restart-before-open.md (new), ADR-004 marks its
  "ignore every hello" rule superseded for before-open, INDEX.md row.
- docs/GLOSSARY.md: "Peer restart" under Signaling and negotiation.
- AGENTS.md: how to inject into the before-open window; running one
  test file alone.

## Final gate
- `npm run lint` clean; `npm test` exit 0 (bundle, cjs, node 179,
  chromium 179, cross 7, relay 37). All checklist items done.

---
<!-- redeye:entry ticket=simple-example:2 attempt=1 outcome=done -->
## 2026-12-02 14:01 -- simple-example/02 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.39. Checked items: "With the opt-out, only the original arrives", "The existing `fromBroadcastChannel` connect tests pass without the `loopback()` helper", "The README documents the default and the opt-out with an example that type-checks, and the glossary has "Loopback candidate"".

### Agent notes
# 02: fromBroadcastChannel loopback

## Implemented
- `src/broadcast-channel.ts`: new `BroadcastChannelOptions<T>` (extends
  `AdapterOptions<T>`, adds `loopback?:boolean`, default true).
  `fromBroadcastChannel` pipes the `fromCallbacks` readable through a
  TransformStream that enqueues each message, then a `127.0.0.1` copy
  for `.local` candidates. Done on the readable, so it runs after
  decode and filter. Private helper `loopbackCopy()`; nothing new in
  `src/signaling.ts`.
- `test/adapters.ts`: four new tests (copy, opt-out, non-.local + null,
  filter) using a `readAll()` helper that posts a `hello` nonce -1 as
  an end marker. BroadcastChannel connect tests no longer use
  `loopback()`.
- README `fromBroadcastChannel` section, GLOSSARY "Loopback candidate",
  AGENTS.md adapter-tests note.

## Verification
- Mutation-checked each new test: removing the opt-out branch, the
  null guard, broadening the `.local` match, and copying before filter
  each turned its test red.
- With `loopback: false` on the "two BroadcastChannels with one name"
  test, headless Chromium (macOS) fails ("The peer connection
  failed"); with the default it passes. So the default is what makes it
  connect.

## Decisions
- `.local` match uses `/\S+\.local\b/` (helper used no `\b`).
- `BroadcastChannelOptions` is exported (needed to document/type the
  option); not re-exported anywhere else.
- Opt-out code was written in the first green step (one-line early
  return); its test was proved by mutation instead of a red run.

---
<!-- redeye:entry ticket=simple-example:5 attempt=1 outcome=tests -->
## 2026-12-02 14:07 -- simple-example/05 attempt 1 -- failed (tests)

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.21. Checked items: "Two pages in separate browser contexts on one room reach the open status and exchange chat messages", "A file sent in each direction arrives, shows progress, and opens as a download link", "Reloading one page reconnects it to the other", "A page in a third context shows the room-full status, and the two connected pages stay connected", "`example/protocol.ts` is gone, the example has no restart watcher and no `for(;;)` loop, and `npx tsc` and the example build pass", "AGENTS.md "Demo" no longer mentions the protocol module, and describes `join()` and the file module".

Test gate failed.
Last 40 lines of `05-demo-join.test.log`:
```
ok 253 should reject with an Error
# an explicit undefined RTCPeerConnection keeps the default
ok 254 should carry data both ways
# custom channel label and id are used on both peers
ok 255 label on a
ok 256 label on b
ok 257 id on a
ok 258 id on b
# all done

1..258
# tests 258
# pass  258

# ok
npm notice run @substrate-system/rtcstream@0.0.0 test:browser
npm notice run esbuild ./test/index.ts --bundle | tapout -b chromium -t 60000 | node ./test/tap-strict.mjs
node:events:505
    throw er; // Unhandled 'error' event
    ^

Error: listen EADDRINUSE: address already in use :::8123
    at Server.setupListenHandle [as _listen2] (node:net:2390:16)
    at listenInCluster (node:net:2499:12)
    at Server.listen (node:net:2624:7)
    at runTestsInBrowser (file:///Users/nick/code/rtcstream.simple-example-05-demo-join/node_modules/@substrate-system/tapout/dist/index.js:111:12)
    at main (file:///Users/nick/code/rtcstream.simple-example-05-demo-join/node_modules/@substrate-system/tapout/dist/cli.js:108:11)
    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
Emitted 'error' event on Server instance at:
    at emitErrorNT (node:net:2478:8)
    at process.processTicksAndRejections (node:internal/process/task_queues:90:21) {
  code: 'EADDRINUSE',
  errno: -48,
  syscall: 'listen',
  address: '::',
  port: 8123
}

Node.js v26.11.1
# tap-strict: the run did not finish cleanly
```

### Agent notes
# Ticket 05: demo join()

No test-first: the demo has no automated tests (AGENTS.md, "Demo"); the
test seams are the package surface. Checked end to end instead with a
Playwright script (`.redeye/e2e.mjs`, not committed) against
`BROWSER=none npm start`.

## Changes
- example/index.ts: `run()`'s `for(;;)` -> recursive `join()` that calls
  `tryOnce()` (async: ICE servers -> socket -> connect -> use) and
  schedules the next `join()` with setTimeout unless leaving. The socket
  is still opened after the ICE fetch, so the adapter subscribes before
  any peer message can arrive.
- Backoff in `onFail()`: bad room stops; room full -> 2 s + `full`;
  PeerRestartError -> random <= 1 s; other error -> shown, 2 s; plain
  abort (page leaving) -> stop. A closed connection -> random <= 1 s.
- `relayFilter` is now a plain filter: drops `pong`, marks admitted. No
  restart watcher.
- Chat is plain strings. Receive is one `pipeThrough(receiveFiles())`
  into a WritableStream sink; sending uses `sendFile` with onProgress.
  Removed `@substrate-system/stream` and `chunk` imports from the demo
  (the package dependency is left alone).
- example/protocol.ts deleted. Demo `loopback()` kept (ticket note).
- AGENTS.md Demo section updated.

## E2E result (all ok)
both open, chat both ways, 3 MiB file a->b and 1 MiB b->a intact with
sender and receiver progress, reload reconnects + chat, third page sees
`full`, pair stays open and chats with the third page present.
`npx tsc`, lint and `npm run build-example` (VITE_RELAY_URL set) pass.

## Final gate
npm run lint clean; npm test exit 0 (node 258, chromium 258, cross 7,
relay 37, bundle, cjs). All checklist items done.

---
<!-- redeye:entry ticket=simple-example:5 attempt=2 outcome=done -->
## 2026-12-02 14:10 -- simple-example/05 attempt 2 -- done

Effort: high. Agent exit: 0. Subagents: 0. Cost: $0.70. Checked items: "Two pages in separate browser contexts on one room reach the open status and exchange chat messages", "A file sent in each direction arrives, shows progress, and opens as a download link", "Reloading one page reconnects it to the other", "A page in a third context shows the room-full status, and the two connected pages stay connected", "`example/protocol.ts` is gone, the example has no restart watcher and no `for(;;)` loop, and `npx tsc` and the example build pass", "AGENTS.md "Demo" no longer mentions the protocol module, and describes `join()` and the file module".

### Agent notes
# Ticket 05: demo join() -- attempt 2

Attempt 1 finished every checklist item and committed it (7269ba0).
Its gate failed only in `test:browser`, with `EADDRINUSE :::8123`:
tapout binds the fixed port 8123, and another worktree
(`rtcstream.simple-example-04-files-stream-mode`) was running its
Chromium suite at the same time. The node suite had passed (258/258).
This is an environment collision between parallel worktrees, not a
defect in this ticket.

Attempt 2: re-checked the committed demo against the ticket (recursive
`join()`, `tryOnce()`, `onFail()` backoff, `relayFilter` drops pong,
demo `loopback()` kept, `receiveFiles()` blob mode, `sendFile` with
onProgress, protocol.ts gone). No code changes needed. Re-ran lint,
tsc and the full `npm test` once port 8123 was free.

For the orchestrator: running two worktrees' `npm test` at once makes
`test:browser` fail on port 8123. Serialize browser suites across
worktrees.

## Final gate (attempt 2)
`npm run lint` clean, `npx tsc` clean. First full `npm test` hit
EADDRINUSE on 8123 again (a parallel worktree). After waiting for the
port, `npm test` passed in full: exit 0 (bundle, cjs, node 258,
chromium 258, cross 7, relay 37). No new commits: the work is in
7269ba0. All checklist items done (verified e2e in attempt 1).

---
<!-- redeye:entry ticket=simple-example:4 attempt=1 outcome=done -->
## 2026-12-02 14:11 -- simple-example/04 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.87. Checked items: "When the transfer fails (abort through `signal`, or the input ending mid-file), the file's stream errors and `error` is emitted", "The README documents stream mode and the head-of-line blocking, with an example that type-checks".

### Agent notes
# Notes: 04-files-stream-mode

## Design
- `receiveFiles({mode:'stream'})`: overloads on `mode` give
  `TransformStream<Incoming, Incoming|FileStreamEvent>`; blob mode keeps
  `FileEvent`. New types: `FileStreamStartEvent` (FileStartEvent +
  `stream`), `FileStreamCompleteEvent` (no blob), `FileStreamEvent`.
  `FileMode` = 'blob'|'stream'.
- Internal `FileSink` per file: ReadableStream with a byte-length
  strategy, highWaterMark 64 KiB (4 frames). Transform enqueues the
  bytes, emits `progress`, then awaits `pull` when desiredSize <= 0.
  That stalls the whole transform (head-of-line blocking, documented).
- Cancelling a file's stream: remaining bytes dropped, progress and
  `complete` still emitted, later messages flow. Documented + tested.
- Input errors: headless Chromium does not call `Transformer.cancel`
  (Node 26 does). So in stream mode only, receiveFiles returns
  `{readable, writable}` where writable is a wrapper WritableStream whose
  `abort()` errors every unfinished file stream. Not an `instanceof
  TransformStream` in stream mode; blob mode returns the plain
  TransformStream unchanged.
- Small refactor: a short `end` now goes through `fail()` (same
  observable behaviour) so it also errors the file stream.

## Tests (test/files.ts)
- stream mode bytes + close-then-complete; abort and input-ends error
  the stream; input errors -> output and stream error; unread stream
  holds back chat; cancel drops the file.
- Each later test was proven by sabotaging the matching src line.
- The head-of-line test needs a quiescence point for a negative claim:
  it waits until the sender has made no progress for 300 ms (timer
  reset on each onProgress), not a fixed sleep. Without backpressure it
  fails (chat delivered, sender finished).
- Item 1 implementation was written in one slice (incl. error paths);
  items 2-3 tests passed on first run, then were checked red by
  sabotage.

## Result
- All 5 checklist items done. `npm test` passed in full (node 279,
  chromium 279, cross 7, relay 37, cjs, bundle). Lint clean. README
  examples type-checked with the scratch recipe.

---
