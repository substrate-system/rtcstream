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
