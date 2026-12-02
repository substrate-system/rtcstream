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
