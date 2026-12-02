# Simple example: move connection and file plumbing into the library

**Status:** ready-for-agent

## Problem Statement

The demo is meant to show how little code an app needs to use
rtcstream. Today its entry module is over 400 lines, and most of them
are not the app. The demo reconnects in a loop with backoff timers,
watches signaling for a peer that reloaded (because `connect()` waits
forever for the old peer), adds a `127.0.0.1` copy of each mDNS
candidate so ICE can connect, and implements a whole file-transfer
protocol: framing, chunking, reassembly and progress. A reader who
opens the demo to learn the library has to get through all of that
before finding the one `connect()` call that matters.

## Solution

The library takes over the plumbing, so the demo reads as usage: build
a signaling pair, call `connect()`, and use `{ readable, writable }`.

- `connect()` notices when the other peer restarts before the channel
  opens, and rejects with a typed `PeerRestartError` instead of waiting
  forever.
- `fromBroadcastChannel` adds the `127.0.0.1` copy of each `.local`
  candidate by default, because a `BroadcastChannel` peer is always on
  the same machine.
- A new subpath, `rtcstream/files`, sends a `Blob` or `File` over a
  connection's writer, and turns a connection's readable into file
  events, with every other message passed through unchanged.

A connection stays single-use: when the other tab leaves, the
connection ends, and the app calls `connect()` again. The demo does
this with a short recursive `join()` function. Its Preact UI does not
change.

## User Stories

1. As a developer reading the demo, I want the connection code to be a
   `connect()` call and a few lines around it, so that I can see how to
   use the library without studying reconnect machinery.
2. As a developer, I want `connect()` to reject with a
   `PeerRestartError` when the other peer restarts before the channel
   opens, so that my app can retry instead of hanging.
3. As a developer, I want a `hello` from a third tab after open to be
   ignored, so that a full room does not break an open connection.
4. As a developer using `fromBroadcastChannel`, I want two tabs in one
   browser to connect even on machines that cannot resolve their own
   mDNS names, without writing a candidate rewriter.
5. As a developer who rewrites candidates myself, I want to turn the
   loopback copy off.
6. As a developer, I want to send a file with one call that takes my
   connection's writer, so that chat and other messages keep flowing
   through the same writer while the file sends.
7. As a developer, I want send progress, so that I can show a progress
   bar.
8. As a developer, I want to cancel a send with an `AbortSignal`, and
   have the receiver learn that the file will not finish.
9. As a developer, I want received files as events -- a new file, its
   progress, and the finished `Blob` -- so that my receive loop is one
   pass over the readable.
10. As a developer handling large files, I want to receive a file as a
    stream of its bytes instead of a `Blob`, so that it does not have
    to fit in memory.
11. As a developer, I want a size limit on incoming files, so that a
    peer cannot make my page buffer an unbounded file.
12. As a developer, I want messages the file module does not recognize
    -- my own strings, JSON and binary -- to pass through untouched, so
    that I keep my own wire format alongside file transfer.
13. As a developer, I want a file that is cut off by the connection
    closing to end with an error event, so that the UI does not show it
    in progress forever.

## Implementation Decisions

### `connect()`: peer restart

- After the nonce tie-break settles roles, and until the data channel
  opens, a `hello` whose nonce differs from the settled remote nonce
  means the other peer restarted. `connect()` rejects with an error
  whose `name` is `PeerRestartError`, closes its peer connection and
  releases the signaling locks, the same cleanup as an abort before
  open.
- A `hello` with the settled remote nonce (for example, one carrying
  an `ack`) is still ignored.
- After open, every `hello` is still ignored, as today. An open
  connection ends only through the channel closing or failing.
- When the caller passes `polite`, no tie-break runs and no restart is
  detected. That matches the existing rule that explicit roles write no
  `hello`.
- `PeerRestartError` is created the way `PeerConnectionLimitError` is
  (an `Error` with its `name` set) and is documented in the README. If
  the main entry exports a class or a type for that error, export one
  for this error the same way.
- This changes ADR-004, which says every `hello` after roles are
  settled is ignored. Write a new ADR for the restart rule, mark the
  affected part of ADR-004 as superseded, and add it to the ADR index.

### `fromBroadcastChannel`: loopback candidates

- By default, the readable of `fromBroadcastChannel` delivers each
  incoming `candidate` message and, when its candidate line contains a
  `.local` host, a second `candidate` message with that host replaced
  by `127.0.0.1`. The copy follows the original.
- A new `fromBroadcastChannel` option turns this off. It is specific
  to this adapter, not part of the shared adapter options, because
  only a `BroadcastChannel` guarantees that the peer is on the same
  machine.
- The copy is made after `decode` and `filter`, so a filtered-out
  message produces no copy.
- The test helper that does the same thing stays for the other
  adapters.

### `rtcstream/files`

A new top-level module with no runtime dependencies (ADR-002). It must
not import `node-datachannel`. It may use `chunk()` from the util
module.

**Sending.** `sendFile(writer, blob, options)` returns a promise.

- `writer` is a `WritableStreamDefaultWriter` for a connection's
  writable. The caller owns it and can keep writing other messages
  through it.
- `blob` is any `Blob`. The file name comes from `File.name`, or from
  the `name` option for a plain `Blob`. The MIME type comes from
  `blob.type`.
- Options: `name`, `onProgress(bytesSent)`, and `signal`.
- It writes a start control message, then the file's bytes as binary
  frames, then an end control message. It awaits each write, so the
  connection's send backpressure paces it.
- The promise resolves after the end message is written. It rejects
  if a write rejects. When `signal` aborts, it stops reading the file,
  writes an abort control message on a best-effort basis, and rejects
  with the signal's reason.
- Transfer ids are unique per writer, so two files sent at once
  through one writer can interleave.

**Receiving.** `receiveFiles(options)` returns a `TransformStream`
whose input is a connection's incoming messages, and whose output is
those messages plus file events.

- Messages that are not file traffic pass through unchanged and in
  order: strings that are not file control messages, and binary
  messages that do not carry the frame marker.
- File events, each carrying the transfer id:
  - `file`: name, size and MIME type, sent when the start message
    arrives. In stream mode it also carries a
    `ReadableStream<Uint8Array>` of the file's bytes.
  - `progress`: bytes received so far, sent after each frame.
  - `complete`: sent at the end message. In blob mode it carries the
    `Blob`, with the MIME type from the start message. In stream mode
    the file's stream closes, and `complete` carries no `Blob`.
  - `error`: the file will not finish, with a reason. In stream mode
    the file's stream errors too.
- Options: `mode` (`'blob'` by default, or `'stream'`) and
  `maxFileSize` (bytes, no limit by default).
- A start message that declares a size over `maxFileSize`, or a file
  whose received bytes go over the declared size or `maxFileSize`,
  emits `error` for that file. Its later frames are dropped and do not
  pass through.
- An abort control message emits `error` for that file.
- When the input ends, every unfinished file emits `error`. When the
  input errors, the error propagates as with any `pipeThrough`, and in
  stream mode every unfinished file's stream errors as well.
- In stream mode the transform honours each file stream's
  backpressure. If the app does not read a file's stream, the whole
  connection's readable stalls, chat included. Document this
  head-of-line blocking in the README.
- Frames for an unknown transfer id are dropped.

**Wire format.** This is internal to the module, but both peers must
run compatible versions.

- Control messages are JSON strings. The object is namespaced with a
  key that app messages are unlikely to use, and that key gives the
  kind: start, end or abort. A start message carries the id, name,
  size and MIME type.
- Binary frames are a fixed marker, then the transfer id as a 4-byte
  big-endian integer, then the chunk bytes. Each frame is at most
  16 KiB in total, the message size every browser handles.
- App binary that begins with the marker bytes and an in-flight
  transfer id would be read as a file frame. Document that limitation.

### Demo

- The connection code becomes a recursive `join()` function, not a
  `for(;;)` loop. Each call opens a new `BroadcastChannel` for the
  room, calls `connect()` with `fromBroadcastChannel` and the page's
  abort signal, and when the attempt ends (opened then closed,
  rejected, or aborted) closes the channel and schedules the next
  `join()` with `setTimeout`.
- After a `PeerRestartError` or a closed connection, the next attempt
  waits a random delay of up to about one second. That breaks the
  cycle where three tabs in a room keep restarting each other. After
  any other error, the demo shows the error and waits about two
  seconds.
- The demo's own restart watcher, its loopback function, and its file
  protocol module are removed. Chat messages become plain strings that
  pass through `receiveFiles()`.
- The receive path is one pass over
  `conn.readable.pipeThrough(receiveFiles())` that adds chat entries
  and updates file entries from file events. It uses blob mode.
- Sending a file calls `sendFile` with the shared writer and an
  `onProgress` that updates the entry.
- These stay: the Preact UI and components, and the page lifecycle
  handlers (`pagehide`, `pageshow`, `hashchange`, and the HMR dispose
  hook).

### Docs

- The README documents `PeerRestartError`, the loopback default and
  its opt-out, and every export of `rtcstream/files`, each with an
  example that type-checks against the source.
- The glossary gets entries for the new terms: peer restart, loopback
  candidate, file transfer, and file event.
- AGENTS.md: update the demo section (the protocol module is gone, and
  `fromBroadcastChannel` now adds the loopback copy).

## Testing Decisions

- Tests exercise the public surface only. They do not inspect wire
  bytes or internal state, with one exception: the pass-through tests
  build an app message by hand to check that it comes out unchanged.
  Do not sleep in tests. Wait on stream reads and promises.
- **`connect()` restart (`connect()` over real peers).** Two
  `connect()` calls joined with `signalingPair()`, one wrapped in
  `tap()`. Before open, inject a `hello` with a new nonce: `connect()`
  rejects with `PeerRestartError`, and its peer connection is closed.
  Also: a `hello` repeating the settled remote nonce before open does
  not reject, and explicit `polite` on both sides does not reject.
  The existing test "a hello after open gets no reply" must still
  pass. Prior art: the role-selection tests.
- **Loopback (signaling adapters).** Post a `candidate` message with a
  `.local` host into one `BroadcastChannel` and read it from
  `fromBroadcastChannel` on another with the same name. The original
  is followed by a `127.0.0.1` copy. With the opt-out, only the
  original arrives. A non-`.local` candidate and a `null` candidate
  get no copy. Close the channels at the end of each test. Prior art:
  the adapter tests.
- **Files (the `rtcstream/files` public API), mostly without WebRTC.**
  `sendFile` writes to the writer of an in-memory `TransformStream`,
  whose readable is piped through `receiveFiles()`. Cover:
  - byte-for-byte reassembly for sizes around the frame boundary (0,
    1, one frame, one frame plus one, many frames), using a seeded
    PRNG so a failure can be replayed
  - `progress` and `onProgress` totals that end at the file size
  - two files sent at once through one writer
  - chat strings, app JSON and unmarked binary passing through in
    order between file traffic
  - `maxFileSize`, both for an oversized declared size and for a file
    whose bytes go over the declared size
  - abort through `signal`: `sendFile` rejects with the signal's
    reason, and the receiver emits `error`
  - an input that ends mid-file emits `error`
  - stream mode: the file's stream yields the bytes and closes, and it
    errors when the transfer fails
- One test sends a file over a real `connect()` pair and checks that
  it arrives intact, alongside a chat string.
- The new test module is imported by the main test suite above the
  `all done` test, so it runs in Node and in every browser suite.
  Prior art: the chunk tests (property style with a seeded PRNG).
- The demo has no automated tests (AGENTS.md). Check it by hand, or
  with two Playwright pages against a Vite server: chat, a file in
  each direction, reloading one tab, and opening a third tab.

## Out of Scope

- Reconnecting a connection across peers. A new tab is a new
  connection, and the loop stays in the app.
- A library helper that yields connections (for example, an async
  iterator of connections for a room).
- Restarting the tie-break inside `connect()` when the peer restarts.
- Resuming an interrupted file transfer, or checksums.
- Changing the Preact UI or the demo's styles.
- Loopback copies in the WebSocket, MessagePort or callback adapters.

## Further Notes

- The `./*` export in `package.json` already publishes each top-level
  `src/*.ts` file as a subpath, so `rtcstream/files` needs no change
  to `package.json`. The CJS build and `npm run test:cjs` should cover
  the new entry like the others.
- `sendFile` and `receiveFiles` rely on `Blob`, which Node 20 and later
  provide, so the module works in Node as well as in browsers.
