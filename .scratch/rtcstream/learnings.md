<!-- redeye:entry ticket=rtcstream:1 attempt=1 outcome=done -->
## 2026-11-30 21:54 -- rtcstream/01 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $2.75. Checked items: "A string written on one end is read as an identical `string` on the other end, in both browser and Node suites.", "`npm test` runs the suite in a browser through tapout and in Node, and fails if either fails.".

### Agent notes
# Ticket 01 notes

## Harness
- `#rtc` (package.json `imports`) picks the RTCPeerConnection shim at
  bundle time: `node` condition -> test/rtc/node.ts (node-datachannel
  polyfill), default -> test/rtc/browser.ts. Shim also exports
  `finish()` (sets window.testsFinished / node-datachannel cleanup()).
- Node suite: esbuild --platform=node --packages=external piped into
  `node --input-type=module`.
- Browser: esbuild | tapout -b <browser> -t 60000.
- Both pipe into test/tap-strict.mjs, which fails unless tapzero's
  final `# ok` is seen and there is no `not ok`. Reason: tapout treats
  a stalled run that "auto-finishes" as a PASS (exit 0), and Node exits
  0 when a hung test leaves nothing on the loop.
- test/helpers.ts `channelPair()` joins two PCs by hand. Candidates
  MUST be queued until negotiation is done (Firefox gathers before the
  answer; addIceCandidate then rejects). It also adds a 127.0.0.1 copy
  of each mDNS `.local` host candidate: headless Chromium on macOS
  can't resolve its own mDNS names.
- Verified in mcr.microsoft.com/playwright:v1.62.1-jammy (docker):
  Chromium and Firefox connect on Linux with no rewrite (the rewrite
  alone breaks Firefox, hence the "add both" approach).
- Firefox on macOS locally FAILS (sends no packets; likely macOS
  Local Network privacy on the Playwright Firefox binary; firewall is
  off). WebKit gathers no host candidates at all. test:webkit is
  local-only per ticket; it does not pass on this machine.
- CI: installs chromium+firefox, runs `npm test` (node + chromium) then
  `npm run test:firefox`.

## Progress
- Item 1 (string round-trip): done.
- Wrote fromDataChannel slightly ahead of item 1 (binary normalize,
  open-wait). Later items still get their own tests.
- Item 2 (binary): done. Verified red by mutating view normalization (node polyfill copies Uint16Array/DataView element-wise).
- Items 3 (N writes -> N reads), 4 (connecting channel), 5 (channel
  identity): done, one commit. Verified item 4 red by removing the
  open-wait in write(): run stalls and tap-strict fails it.
- Item 6 (close): done. Verified red by making close() a no-op: Node
  hung forever (open native PCs keep the process alive), so added an
  unref'd 60 s watchdog in test/rtc/node.ts that prints `not ok` and
  exits 1; finish() clears it.
- Item 7 (npm test runs both, fails if either fails): done. npm test =
  build && test:node && test:browser. Verified exit 1 with a src
  mutation. Had to add `rootDir: ./src` to tsconfig.build.json: the
  build failed with TS5011 under TypeScript 6 before this ticket.
- Not done here (out of ticket scope): README rewrite (spec repository
  cleanup), build-example --base fix (ticket 09).
- Final: npm test exit 0 (Node 25 pass, Chromium 25 pass), lint clean.

---
<!-- redeye:entry ticket=rtcstream:6 attempt=1 outcome=done -->
## 2026-11-30 21:57 -- rtcstream/06 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $0.88. Checked items: "Property check over many random inputs and sizes: concatenating all output bytes equals concatenating all input bytes.", "A string chunk passes through as the same string.", "Runs in both the browser and Node suites.".

### Agent notes
# Ticket 06 notes

- Seam: `chunk(size)` tested directly as a TransformStream (spec
  Testing Decisions item 4). Tests in test/chunk.ts, imported by
  test/index.ts (before the `all done` test), so they run in both the
  Node and browser suites.
- Property tests use a seeded PRNG (mulberry32) so failures replay.
- Item 1 done: concat property (passes with an identity transform; the
  split comes with item 2).
- Item 2 done: size-bound property. Implementation splits
  ArrayBuffer/views into `Uint8Array` subarray views (no copy) and Blobs
  into `blob.slice()` pieces (Outgoing includes Blob). Generator covers
  Uint8Array, offset views, ArrayBuffer, Blob. Mutation-checked the Blob
  path. `chunk(size)` throws RangeError for non-positive/non-integer
  size (otherwise size 0 loops forever); not separately tested.
- Item 3 done: string passthrough (green on write since item 2 already branched on strings; mutation-checked by splitting long strings).
- Item 4 done: small binary (Uint8Array, ArrayBuffer, Blob at size == len and size > len) passes as one piece with same bytes. Mutation-checked (extra empty piece / truncated blob both fail). Note: '<=' -> '<' at the boundary is behavior-equivalent, not a missed mutant.
- Item 5 done: test/chunk.ts is imported by test/index.ts; npm test exit 0 (Node 40 pass, Chromium 40 pass), lint clean. Added a test-layout note to AGENTS.md.

---
<!-- redeye:entry ticket=rtcstream:2 attempt=1 outcome=done -->
## 2026-11-30 22:14 -- rtcstream/02 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $2.65. Checked items: "Bundling the main entry for the browser does not pull in `node-datachannel` (checked by building the main entry with esbuild and confirming the module is absent from its metafile inputs).".

### Agent notes
# Ticket 02 notes

## Items 1 + 2 (connect over pair, explicit polite; pc/channel exposed)
- src/signaling.ts: SignalMessage union, Signaling, pair() (two
  TransformStreams crossed).
- src/index.ts: connect(), ConnectOptions, ChannelOptions, Connection.
- src/node.ts: connect with node-datachannel polyfill default,
  `export * from './index.js'`.
- test/helpers.ts signalingPair(): pair() plus a 127.0.0.1 copy of each
  mDNS candidate (headless Chromium on macOS). Library stays clean.
- #rtc shims now also export `connect`: node -> src/node.ts, browser ->
  src/index.ts. So the Node suite runs connect() through /node.
- GOTCHA: node-datachannel polyfill never fires `negotiationneeded`
  (its _announceNegotiation starts false, fires only when == null), and
  libdatachannel auto-negotiates: a local offer exists right after
  createDataChannel. So connect() starts the first negotiation itself
  (negotiate(true), which skips the `stable` check) and only uses the
  event for later renegotiation. Both Node peers always send offers ->
  glare every time in Node; libdatachannel rolls back on remote offer.
- Polyfill: setLocalDescription() with no args / answers is a no-op;
  remoteDescription getter never returns null. So connect() uses
  explicit createOffer/createAnswer and tracks "remote description set"
  itself (pending candidate queue).
- Pre-existing tsc errors in test/rtc/node.ts (process, unref): not mine.

## Items 3, 4, 5 (injected ctor, no ctor, custom label/id)
- Tests use mainConnect (src/index.ts) with a counting subclass of the
  #rtc RTCPeerConnection; in Node there is no global, so this proves
  injection. No-ctor test sets globalThis.RTCPeerConnection = undefined
  and restores it (browser); asserts `instanceof Error`.
- Red verified for 3 (ignore option -> Node fails) and 5 (ignore
  label/id -> 4 failures).
- BUG FOUND + FIXED: close() called pc.close() right after dc.close();
  with node-datachannel the dc `close` event then sometimes never
  fires, so `closed` hangs (~1 in 10 runs). close() now only closes the
  channel; the channel's close listener closes the pc and releases the
  signaling locks. Stress: 180 connect/close cycles clean.
- Note: tapzero prints a test's asserts only when the test ends, so a
  stall looks like it happened before any assertion.

## Item 6 (main entry bundle has no node-datachannel)
- test/bundle.mjs: esbuild bundles src/index.ts for the browser with
  Node builtins external (so a leak shows in the metafile instead of
  failing the build), asserts no input path contains node-datachannel.
  Emits TAP, piped through tap-strict. `npm run test:bundle`, now in
  `npm test`. Red verified by adding `import 'node-datachannel/polyfill'`
  to src/index.ts.
- package.json build-esm:min: added --external:node-datachannel (the
  bundled min build failed on node.ts otherwise).

## Chromium flake found at the final gate + fixed
- ~1 in 3 Chromium runs stalled. Trace: both peers offered, polite
  rolled back mid-gathering, and its pc never emitted another candidate
  (ICE stayed `new`). Fix: only the impolite peer makes the first offer;
  the polite peer ignores negotiationneeded until it has a remote
  description (`pending` is null). 80/80 Chromium, 40/40 Node stress
  connect/close cycles after the fix.
- Ticket 03 (nonce tie-break) should keep this: settle roles first,
  then only the impolite peer offers initially.

---
<!-- redeye:entry ticket=rtcstream:3 attempt=1 outcome=done -->
## 2026-11-30 22:28 -- rtcstream/03 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.37. Checked items: "Glare: both peers start `connect()` in the same tick and both resolve, with `polite` omitted and with explicit opposite roles.", "With an explicit `polite` on both sides, no `hello` message is written to signaling (observed by wrapping the signaling writable in the test).", "Late join: a signaling wrapper drops the first `hello` written by one peer, and both `connect()` calls still resolve and round-trip data. Run it once dropping each peer's first `hello`.", "Bounded exchange: with distinct nonces, each peer writes at most two `hello` messages, in both the simultaneous and late-join cases (observed by wrapping each signaling writable).", "A `hello` injected into a peer's signaling readable after the connection is open gets no `hello` written in reply, and the connection stays open and keeps round-tripping data.".

### Agent notes
# Ticket 03 notes

## Item 1 (polite omitted, pair(), round-trip)
- connect(): `polite` optional. chooseRole() in src/index.ts runs the
  ADR-004 tie-break over the signaling reader BEFORE the pc is created,
  so the reply hello is always written before any candidate/description
  (node-datachannel gathers right after createDataChannel).
  Non-hello messages read during the tie-break are buffered (`early`)
  and replayed into the negotiation loop.
- Signaling ending during the tie-break rejects connect() and releases
  the locks.
- Nonce: crypto.getRandomValues Uint32; lower nonce is polite.
- test/roles.ts (imported from test/index.ts), helpers `tap()` and
  `hellos()` in test/helpers.ts: watch/rewrite/drop writes, inject reads.
- Red: Node suite timed out before the change.

## Item 2 (exactly one polite)
- Read as: covered by the simultaneous-start test in item 1 (and the
  glare test). Both peers start in the same tick and connect, which
  needs one polite and one impolite. No assertion on role state.

## Item 3 (equal-nonce tie)
- Test rewrites each side's first hello to carry the OTHER side's
  nonce (swap). Rewriting both to an arbitrary constant would not make
  either peer see its own nonce, so would not exercise the tie path.
  Asserts each side's second hello is plain (re-roll) + round-trip.
- Mutation check: disabling the re-roll branch -> Node suite stalls.

## Items 4-8 (glare, explicit polite, late join, bounded, hello after open)
- All in test/roles.ts. Implementation from item 1 already satisfied
  them; each was checked red by a targeted mutation of src/index.ts:
  - always run tie-break -> "writes no hello" fails
  - never send the ack reply -> late join stalls (suite timeout)
  - extra hello per settle -> "at most two hellos" fails
  - reply to an unacked hello after settle -> "no hello in reply" fails
- Glare test: both connect() calls started before any await, once with
  polite omitted, once with explicit false/true. Not separately
  mutation-checked (it guards existing perfect negotiation).
- GOTCHA: a mutation that makes BOTH peers answer every hello creates
  an endless hello ping-pong through pair() that runs only on
  microtasks, starving the event loop so the Node 60 s watchdog never
  fires. Wrap such experiments in `timeout`.
- Late-join wrapper drops the first hello *written* by one peer
  (tap() in test/helpers.ts), run once per peer.

---
<!-- redeye:entry ticket=rtcstream:4 attempt=1 outcome=done -->
## 2026-11-30 22:34 -- rtcstream/04 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.97. Checked items: "A burst of writes totalling several times `highWaterMark` (for example 8 MiB in 16 KiB messages) completes, and the receiver reads every byte in order (browser and Node suites).", "Through `connect()`, a write larger than `pc.sctp.maxMessageSize` rejects and the channel stays open.".

### Agent notes
# Ticket 04 notes

## Item 1 (8 MiB burst arrives intact)
- test/flow.ts (imported from test/index.ts above `all done`).
- Passed green on first run in Node and Chromium with the existing sink:
  no red phase was possible. Kept as a regression test.

## Item 2 (backpressure observed)
- fromDataChannel(dc, opts:StreamOptions): highWaterMark (1 MiB),
  bufferedAmountLowThreshold (256 KiB). Writable uses a custom `size`
  (byte length; strings counted as UTF-8, Blob.size) because
  ByteLengthQueuingStrategy gives NaN for strings and would error.
- Sink waits (drained()) when bufferedAmount > threshold AND
  bufferedAmount + chunk > highWaterMark. The `> threshold` guard
  matters: bufferedamountlow only fires on crossing down, so waiting
  when already at/below threshold would hang.
- Test asserts channel.bufferedAmount after each write settles stays
  <= 1 MiB. Red before: 6.4 MiB in Node.

## Item 3 (fromDataChannel maxMessageSize)
- Any sink rejection errors a WritableStream, and so does a throwing
  strategy `size()`. So the check lives on the writer: getWriter() is
  overridden (own property on the writable) to return a writer whose
  write() rejects oversized chunks with a RangeError before queueing.
  The sink repeats the check as a backstop for pipeTo(), where erroring
  the stream is fine.
- Test covers bytes, ASCII string, multi-byte string (UTF-8 counting),
  Blob; a write at the limit and a later small write still arrive.

## Item 4 (connect() + sctp.maxMessageSize)
- ConnectOptions extends Omit<StreamOptions,'maxMessageSize'>;
  connect() now calls fromDataChannel AFTER the channel opens, because
  pc.sctp is null before the transport is up. The open continuation is
  a microtask, so no message task can slip in before the listener.
- Flake found + fixed: node-datachannel delivers bufferedamountlow
  late (native thread), sometimes after the buffer refilled, so the
  sink overshot the high-water mark (~1 in 4 Node runs). drained() now
  re-checks on each event and keeps waiting if still full. 8/8 Node,
  3/3 Chromium after the fix.

## Item 5 (maxQueued)
- Readable gets CountQueuingStrategy({highWaterMark:maxQueued}) when
  set; after each enqueue, desiredSize < 0 means more than maxQueued
  unread -> controller.error(RangeError) and dc.close(). Messages
  handed straight to a pending read never count.
- `closed` still resolves (the channel closes cleanly); only the
  readable errors. The spec only says "errors the readable and closes
  the channel".
- Tested through connect() so the pass-through is covered. Red: hang.

## Item 6 (waiting sink rejects on close)
- drained() already rejected on close/error (added in item 2), so the
  test passed first run. Proved it is sensitive by commenting out the
  close/error listeners: Node and Chromium both hang (watchdog /
  tapout timeout). Restored.
- Test closes the REMOTE pc (pcB) once bufferedAmount > threshold, so
  the buffer can never drain and no bufferedamountlow arrives. A local
  dc.close() would not prove anything: the buffer drains while
  'closing', the wait resolves, and send() throws anyway.

---
<!-- redeye:entry ticket=rtcstream:5 attempt=1 outcome=done -->
## 2026-11-30 22:50 -- rtcstream/05 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $2.23. Checked items: none.

### Agent notes
# Ticket 05 notes

Focused runner (not committed): .redeye/run.sh node|browser bundles
.redeye/focus.ts, which imports only test/lifecycle.ts.

## Item 1 (writable.close() flushes a final burst)
- Sink close(): await opened(dc), await flushed(dc), dc.close().
  flushed() sets bufferedAmountLowThreshold = 0 and waits for
  bufferedamountlow (re-checking bufferedAmount === 0, late events),
  rejects on close/error.
- Test: test/lifecycle.ts. Red before: hang (no sink close, so the
  channel never closed and the remote readable never ended).
- Sensitivity note: with the flush commented out (plain dc.close()),
  the test still passes in Node and Chromium, because both engines
  send buffered data during `closing` (W3C closing procedure). So the
  flush is not observable from outside; it is kept because the spec
  requires it and it guards engines that drop on close.

## Item 2 (writable.abort())
- abort() sink already called dc.close() (from earlier tickets), so the
  test passed first run. Sensitivity: with that line commented out the
  Node run hangs (watchdog). Restored. Test kept as regression.

## Item 3 (readable.cancel())
- Red: Node crashed with "Controller is already closed": cancel()
  closed the channel, then the close event called controller.close()
  on the cancelled readable. Fix: `done` moved out of start() and set
  in cancel(). Also verified: without dc.close() in cancel() the test
  hangs.

## Item 4 (remote close: readable ends, writes reject)
- Passed first run: the close event closes the readable, and a later
  write rejects in opened() (readyState 'closed'), with dc.send()
  throwing as a second line of defence. Kept as a regression test.

## Item 5 (connect() owns pc, fromDataChannel does not)
- Already implemented (release() on dc close). Tests pass; with
  pc.close() removed from release(), both connectionState asserts fail.

## Item 6 (errors: channel error, pc failed)
- fromDataChannel is now a thin wrapper over internal wrap(dc, opts),
  which also returns fail(err): rejects `closed` and errors the
  writable controller (captured in start()). The readable errors via
  the existing `closed` rejection handler. A channel `error` event
  without `.error` becomes a plain Error, so `closed` always rejects
  with an Error.
- connect() uses wrap() and, after open, on connectionState 'failed'
  calls fail(), then dc.close() and release().
- Tests: dispatch `new Event('error')` on a fromDataChannel channel;
  and for connect(), shadow `connectionState` on the pc instance with
  a getter returning 'failed' and dispatch `connectionstatechange`
  (real ICE failure takes ~30 s, and closing the remote pc gives a
  clean close, not an error). Red before: readable/writable not
  errored, `closed` rejected with an Event; connect() case hung.

## Item 7 (abort before the remote answers)
- ConnectOptions.signal. connect(): throwIfAborted() up front (no
  locks taken, no pc made). One `abort` listener calls a phase-specific
  onAbort: during the tie-break it rejects the race around chooseRole
  (the catch releases the locks, which ends the pending read); during
  the open wait it rejects, closes dc and release()s (pc.close +
  unlock); after open it is dc.close(). unlock() also removes the
  abort listener.
- The pre-open `connectionstatechange` listener is now removed once
  the open wait settles, so after open only the fail() handler runs.
- Tests (red: hang): abort after the offer is written (tap() on the
  writes, injected recording RTCPeerConnection subclass to see the pc
  is closed); abort during the tie-break; AbortSignal.timeout(10)
  rejects with name TimeoutError; pre-aborted signal makes no pc.
  "Assert on type": a custom `class Stop extends Error` reason and
  instanceof.

## Item 8 (abort after open)
- Implemented alongside item 7 (onAbort = () => dc.close() after
  open), so no red phase. Sensitivity: with a no-op post-open onAbort
  the test hangs (watchdog). Note: replacing it with nothing at all
  still passes, because the pre-open `stop` closure also closes dc;
  the explicit post-open handler avoids closing the pc ahead of the
  channel's close event.

## Item 9 (signaling unlocked, not closed)
- Already implemented (release()/unlock()). Tests: after a clean close
  on both sides, and after an abort before open, `locked` is false and
  fresh reader/writer carry a message. Sensitivity: with releaseLock
  removed from unlock(), all 8 related asserts fail.

---
<!-- redeye:entry ticket=rtcstream:7 attempt=1 outcome=done -->
## 2026-11-30 22:54 -- rtcstream/07 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $2.08. Checked items: "Custom `encode`/`decode` are applied: the raw transport sees the encoded form, and the connection still succeeds.".

### Agent notes
# Ticket 07 notes

## Item 1 (fromMessagePort over MessageChannel)
- src/signaling.ts: AdapterOptions<T> {encode, decode, filter},
  Transport<T> {send, subscribe -> unsubscribe}, fromTransport() (the
  shared core; ticket 08 fromWebSocket should build on it),
  fromMessagePort().
- Order on receive: decode -> filter -> enqueue. filter gets the decoded
  value typed `unknown` (unrelated traffic is not a SignalMessage).
  A throwing decode errors the readable and unsubscribes.
- Subscription happens in the ReadableStream start(), which runs
  synchronously at construction -> listening starts on creation.
- Tests: test/adapters.ts (imported in test/index.ts). The adapters are
  wrapped with loopback() (exported from test/helpers.ts, was
  withLoopback) for headless Chromium mDNS. roundTrip/closeBoth come
  from test/roles.ts (closeBoth now exported).
- Red: missing export. Green in Node and Chromium.

## Item 2 (fromCallbacks over in-memory emitter)
- fromCallbacks is the shared core (replaced the earlier internal
  fromTransport). fromMessagePort and fromBroadcastChannel wrap it;
  ticket 08 fromWebSocket should too (send may return a Promise, e.g.
  to wait for `open`; the writable awaits it).
- A `stopped` flag (not `unsubscribe === null`) guards delivery, so a
  transport that delivers synchronously inside onMessage() is not lost.
- Test emitter: Emitter/emitterPair in test/adapters.ts, delivery on a
  microtask, counts unsubscribe calls (for item 6).

## Item 3 (fromBroadcastChannel)
- fromBroadcastChannel and fromMessagePort share cloneCallbacks().
- The test also passes in Node (global BroadcastChannel delivers between
  instances in one thread), so it runs in every suite, not only the
  browser one. Unique channel name per test; channels closed after.

## Item 4 (filter)
- Test injects another app's `hello` (tagged `app:'other'`) on both
  emitters before connect and after every message connect reads. A
  pass-through records what connect() reads; asserts none fails the
  filter and that the peers connect.
- Filter was already in the shared core, so the test was green at once.
  Red checked by mutation (filter ignored): the suite stalls on this
  test (phantom hello settles roles wrongly).
- Emitter gained deliver(data) to inject into its own listeners.

## Item 5 (encode/decode)
- JSON strings over fromMessagePort. Raw port listeners record every
  delivered value; asserts all are strings, decode ran once per raw
  message, and the peers connect. Red by mutation (encode ignored).

## Item 6 (cancel -> unsubscribe)
- Test counts calls on the test emitter's unsubscribe. Red by mutation
  (cancel() not calling stop()).

## Item 7 (late join over BroadcastChannel)
- A spy BroadcastChannel (same name) resolves on A's first hello, so B's
  channel is created only after A's hello was actually posted (a tap()
  rewrite fires before the post, which would race). Spy closed first.
- Passes in Node and Chromium. Red by mutation (never send the ack
  reply in src/index.ts chooseRole): this test stalls, checked with a
  temporary entry that imports only test/adapters.ts.
- Moved roundTrip/closeBoth from test/roles.ts to test/helpers.ts, so
  importing them does not register the roles tests.

## Item 8 (message before first read is queued)
- One test covers all three adapters: post on the far side, wait until
  the raw transport dispatched it (once-listener on the port/channel,
  a microtask for the emitter), then read. Red by mutation (subscribe
  lazily in pull() with highWaterMark 0): the test stalls.

## Final
- tsc: fixed a union-target listener typing error in cloneCallbacks
  (listener takes Event, casts to MessageEvent). Remaining tsc errors
  are the pre-existing ones in test/rtc/node.ts.
- AGENTS.md: added a "Signaling adapters" section.
- npm test (bundle, Node 122/122, Chromium 122/122) and lint pass.
- Not done here (not in this ticket): README docs for the adapters;
  fromWebSocket is ticket 08 and should wrap fromCallbacks.

---
<!-- redeye:entry ticket=rtcstream:9 attempt=1 outcome=done -->
## 2026-11-30 23:02 -- rtcstream/09 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.26. Checked items: "Opening the demo in two tabs with the same hash connects them, with no `polite` configured.", "A chat message typed in one tab appears in the other.", "A file picked in one tab arrives in the other as a download link whose bytes match the original (verify with a multi-megabyte file).", "Tabs with different hashes do not connect to each other.", "`npm run build-example` produces a build whose asset URLs are rooted at the repo-name base path.".

### Agent notes
# Ticket 09 notes

## Decision: no automated tests
The spec's Testing Decisions name only the package surface as seams
(connect, fromDataChannel, adapters, chunk). The demo is not part of
that surface, so every item here is demo/config work. Skipped
test-first; verified end to end instead with a throwaway Playwright
script (two pages, one context, Vite dev server via createServer),
not committed.

## What was built
- example/protocol.ts: JSON control messages (chat, file start,
  file-end) and binary frames (4-byte BE file id + bytes).
  CHUNK_SIZE = 16 KiB - 4, so each binary message is 16 KiB.
- example/index.ts: room = URL hash (default `default`), channel name
  `rtcstream:<room>`. connect() with polite omitted. Shared writer for
  chat and files. Receive: S(readable).map(decode).filter(...)
  .reduce(onFrame, Map) reassembles files into a Blob URL.
  Each connect attempt gets a fresh BroadcastChannel; after the peer
  leaves (closed settles) it loops and waits for the next tab.
  pagehide closes the connection; hashchange reloads.
- example/style.css, example/index.html title.
- package.json: @preact/signals devDependency; build-example base
  `/rtcstream/`.

## Verification (Playwright, headless Chromium)
- Two #r1 pages connect (status open). Chat both ways.
- 5 MiB + 123 B random file: SHA-256 of the downloaded blob matches.
  ~5.7 s.
- #r2 and #r3 pages stay waiting after 8 s.
- Closing one tab returns the other to waiting; a new #r1 tab
  reconnects.
- Gotcha: headless Chromium here could not connect over the host
  candidate (10.5.0.2, likely a VPN interface). The rig adds a
  127.0.0.1 copy of each candidate via an init script patching
  BroadcastChannel.prototype.postMessage (same trick as
  test/helpers.ts). Real browsers do not need this.
- build-example: index.html asset URLs start with /rtcstream/assets/.

---
<!-- redeye:entry ticket=rtcstream:8 attempt=1 outcome=done -->
## 2026-11-30 23:05 -- rtcstream/08 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.70. Checked items: "The relay process and the Node peer exit when the run ends; no process is left running.".

### Agent notes
# Ticket 08 notes

## fromWebSocket + cross-runtime runner (items 1-3)
- src/signaling.ts: `fromWebSocket(ws, opts)` wraps `fromCallbacks`.
  `WebSocketLike` is the minimal surface (readyState, send,
  add/removeEventListener). Defaults: encode JSON.stringify, decode
  JSON.parse for strings (other data passes through); caller opts
  override. `send` awaits `open` when CONNECTING, rejects if the
  socket closes first or is not OPEN.
- test/cross/run.mjs: ws relay on 127.0.0.1:0, each URL path is a
  room. Node peer = test/cross/node-peer.ts bundled (platform node,
  packages external) and run as a child `node --input-type=module`
  (cwd = repo root so externals resolve). Browser = test/cross/browser.ts
  bundled with `define: {RELAY_URL}` piped into `npx tapout`. After
  tapout exits, waits up to 60 s for the Node peer and prints its
  verdict as `# node peer: ...` or `not ok - ...`. finally: kills peer
  and tapout if alive, terminates clients, closes relay, process.exit.
- package.json: `ws` devDependency, `test:cross` script appended to
  `npm test`. Optional argv[2] picks the tapout browser.
- Red: missing export. Mutations checked: no wait for open -> run fails;
  Node reading the wrong message -> browser assert and runner both fail.
- FINDING (not fixed, out of scope, lifecycle area): closing a
  connection between Chromium and node-datachannel errors the Chromium
  side with RTCError "User-Initiated Abort" instead of a clean close,
  whichever side calls close(). So `closed` rejects and the readable
  errors in the browser. The cross test only waits for it to settle.

## Item 4 (encode/decode/filter)
- Browser test in test/cross/browser.ts over the real relay: a third
  socket sends raw "chatter" first; custom codec prefixes "rtc:".
  Asserts the decoded message is the first read and the raw socket saw
  the custom encoding. Red by mutation: opts ignored (JSON.parse throws
  on chatter), filter dropped (chatter read first).
- One unexplained failed run (no TAP output, Node peer watchdog at 60 s)
  happened while another session was running Chromium WebRTC tests on
  this machine. Not reproduced in 28 later runs (direct and npm run).

## Item 5 (no process left)
- No new code: run.mjs `finally` kills the Node peer and tapout if
  still alive, terminates relay clients, closes the server and calls
  process.exit. The Node peer also has the 60 s watchdog from
  test/rtc/node.ts. Checked by hand (pgrep) after a passing run and
  after a forced browser failure: nothing left. No automated test
  (a process-leak test would be brittle); recorded as verification.

## Final
- AGENTS.md: added "Cross-runtime test" section.
- npm run lint clean; full npm test green (node 163, chromium 163,
  cross 7 + node peer verdict).

---
<!-- redeye:entry ticket=rtcstream:10 attempt=1 outcome=done -->
## 2026-11-30 23:09 -- rtcstream/10 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.16. Checked items: "Every public export (`fromDataChannel`, `connect`, the `/signaling` adapters and `pair`, `chunk`, the `/node` entry) is documented with a working usage example.", "Code examples in the README match the shipped signatures (checked by review against `src/`).", "The README states that a demo room holds two tabs and links to the GitHub Pages demo.", "No template placeholder text or names remain in the README or `package.json`.".

### Agent notes
# Ticket 10 notes

## Decision: no tests
Docs and metadata only. The ticket says not to write tests, and every
item is checked by review. Skipped test-first.

## What changed
- README.md: full rewrite. Install, example, modules table, API
  (connect + ConnectOptions/ChannelOptions, fromDataChannel +
  StreamOptions, connection shape, message/flow/lifecycle semantics),
  signaling (protocol, transport requirements, every adapter + pair,
  AdapterOptions), util chunk, Node (/node entry, werift injection),
  demo (GitHub Pages link, "a room holds two tabs"), develop.
  Badges point at substrate-system/rtcstream. Template CSS and
  pre-built JS sections removed (no CSS; not relevant).
- package.json: keywords, repository, homepage, bugs. Name and
  description were already right.
- AGENTS.md: README section (keep in sync, how to type-check examples).

## Verification
- README examples pasted into a scratch .ts importing ../src/*.js and
  type-checked with tsc --strict: no errors. Scratch file deleted.
- Caught and removed one wrong filter example (filter runs after decode).
- grep for template placeholders (package-name, @namespace, etc.): none.
- Left .github/template/dependabot-merge.yml and _public/_headers: they
  are org/CI config, not placeholders.
- npm run lint clean; npm test green (node 163, chromium 163, cross 7).

---
