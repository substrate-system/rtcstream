<!-- redeye:start -->
## Agent skills

### Issue tracker

Issues are tracked as local markdown files under `.scratch/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default label vocabulary. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout. See `docs/agents/domain.md`.
<!-- redeye:end -->

## Source layout

The build compiles each `src/*.ts` and `src/relay/*.ts` file on its
own (no bundling), and each one becomes a package subpath. Internal
modules must also live in one of those two folders. A new folder must
be added to `build-cjs`, `build-esm` and `build-esm:min` in
`package.json`. A folder's `index.ts` needs its own `exports` entry
(as `./relay` has); other files resolve through the `./*` wildcard. The
main entry must never import `node-datachannel`.

The CJS build rewrites each relative `.js` import (`./x.js`,
`../x.js`, `./relay/x.js`) to the matching `.cjs` (or `.min.cjs`) file
and keeps it external, so a CJS entry never requires an ESM file and
every entry shares one copy of `index`. `npm run test:cjs` checks this against
`dist` with `--no-experimental-require-module`, as on Node < 20.19.

## Tests

- One tapzero suite, `test/index.ts`, runs in Node (`npm run
  test:node`) and in browsers (`test:browser` is Chromium,
  `test:firefox`, `test:webkit`). `npm test` builds, then runs Node and
  Chromium. CI also runs Firefox.
- Test code gets `RTCPeerConnection` from `#rtc` (the `imports` map in
  `package.json`). esbuild picks `test/rtc/node.ts`
  (node-datachannel polyfill) under `--platform=node`, and
  `test/rtc/browser.ts` (the global) otherwise. Keep the
  `all done` test last: it calls `finish()` from the shim.
- Every runner pipes into `test/tap-strict.mjs`, which fails unless
  tapzero prints its final `# ok`. Without it, a stalled test passes:
  tapout "auto-finishes" with exit 0, and Node exits 0 when nothing is
  left on the event loop. The Node shim also has a 60 s watchdog,
  because open native peer connections otherwise hang the process.
- `#rtc` also exports `connect`: the `/node` entry under Node, the main
  entry in browsers. Join two `connect()` calls with
  `signalingPair()` from `test/helpers.ts`, which wraps `pair()` and
  adds the loopback copy of mDNS candidates described below.
- tapzero prints a test's assertions only when the test ends, so a
  stalled test shows none of its `ok` lines.
- When joining peers by hand, queue ICE candidates until the remote
  description is set (Firefox gathers early). Headless Chromium on
  macOS cannot resolve its own mDNS `.local` candidates, so
  `test/helpers.ts` also adds a `127.0.0.1` copy of each.
- Local limits on macOS: Playwright's Firefox sends no packets to LAN
  or loopback addresses, and WebKit gathers no host candidates, so
  `test:firefox` and `test:webkit` fail locally. Firefox passes on
  Linux (CI).
- Do not sleep in tests. Wait on stream reads and promises.
- Node unrefs the timer behind `AbortSignal.timeout()`, the shim's
  watchdog is unrefed too, and `pair()` holds no handle. A test that
  waits only on such a signal, with no peer connection open, lets Node
  exit 0 mid-test, and `tap-strict` then reports an unfinished run.
  Hold the loop with a ref'd timer that outlasts the wait (a long
  `setTimeout`, as in `test/lifecycle.ts`), cleared in `finally`.
- Tests for one module can live in their own file (for example
  `test/chunk.ts`). Import it from `test/index.ts` above the `all done`
  test so it runs in every suite. Property-style tests use a seeded
  PRNG, so a failure can be replayed.

## Streams and flow control

- A `WritableStream` errors as a whole when the sink rejects or the
  strategy's `size()` throws. A write that must fail on its own (for
  example `maxMessageSize`) is checked on the writer, before queueing:
  `fromDataChannel` overrides `getWriter()` on its writable for this.
- `ByteLengthQueuingStrategy` returns NaN for strings, so the writable
  uses its own `size` (UTF-8 length, `Blob.size`, `byteLength`).
- node-datachannel can deliver `bufferedamountlow` late, after the
  buffer has filled again. Re-check `bufferedAmount` on each event
  instead of trusting it. `bufferedamountlow` only fires on crossing
  down, so never wait when already at or below the threshold.
- `pc.sctp` is null until the transport is up. `connect()` builds the
  streams after the channel opens, so `sctp.maxMessageSize` is known.
- To test a send stuck on backpressure, close the remote peer
  connection. Closing the local channel lets the buffer drain while
  `closing`, so a missing close handler would not show.
- To observe or perturb signaling in a test, wrap a pair with `tap()`
  from `test/helpers.ts`: it records every written message, can
  rewrite or drop writes, and can inject messages into the readable.
  `connect()` runs the `hello` tie-break before it creates the peer
  connection, so nothing but `hello` is written until roles settle.
  So a side's first written `description` proves its roles are settled
  and it has not opened: inject there to hit the window before open
  (see `test/roles.ts`). Drop every non-`hello` write to keep both
  sides from ever opening. To observe the peer connection of a
  `connect()` that rejects, pass a recording subclass of `#rtc`'s
  `RTCPeerConnection` as the `RTCPeerConnection` option.
- To run one test file alone, bundle a scratch entry that imports it
  and ends with an `all done` test calling `finish()` from `#rtc`
  (`test.only` works too). Delete the scratch entry afterwards.
- A broken signaling protocol that ping-pongs through `pair()` runs on
  microtasks only, so it starves the event loop and the Node watchdog
  never fires. Run such experiments under `timeout`.

## Signaling adapters

- Every adapter in `src/signaling.ts` is built on `fromCallbacks`,
  which applies the shared `encode`/`decode`/`filter` options
  (`decode`, then `filter` on the decoded value). It subscribes in the
  readable's `start()`, so listening begins when the adapter is
  created. New adapters should wrap `fromCallbacks` too.
- `fromBroadcastChannel` lives in `src/broadcast-channel.ts` (the
  `/broadcast-channel` subpath), not in `src/signaling.ts`, because it
  only reaches same-profile tabs and is meant for tests. No other `src`
  module may import it. `test/bundle.mjs` bundles `src/index.ts`,
  `src/signaling.ts`, `src/relay/index.ts` and `src/relay/cloudflare.ts`
  and fails if any pulls it (or `node-datachannel`) in. The generic
  `relay` entry must also not pull in `relay/cloudflare`. A new
  subpath also needs a line in `test/cjs.cjs`.
- Adapter tests live in `test/adapters.ts`. Wrap an adapter's pair in
  `loopback()` from `test/helpers.ts` before passing it to `connect()`
  (the mDNS loopback copy). `fromBroadcastChannel` adds that copy
  itself (option `loopback`, default true), so its tests pass it to
  `connect()` bare; with `loopback: false`, headless Chromium on macOS
  fails to connect. `BroadcastChannel` and `MessageChannel`
  also work in Node, so these tests run in every suite. Close ports and
  channels at the end of a test, or Node will not exit.
- Shared test helpers (`roundTrip`, `closeBoth`, `tap`, `loopback`)
  belong in `test/helpers.ts`. Importing from another test file also
  registers that file's tests.
## Cross-runtime test

- `npm run test:cross` runs `test/cross/run.mjs`: a `ws` relay on a
  random port (each URL path is its own room), the Node peer
  (`test/cross/node-peer.ts`, a child process) and the browser side
  (`test/cross/browser.ts`, through tapout). Esbuild's `define`
  injects the relay URL as `RELAY_URL`. The runner prints the Node
  peer's verdict as a TAP line after tapout finishes, and in `finally`
  kills both children and closes the relay.
- Browser tests in `test/cross/browser.ts` that use the relay must
  pick their own room (`room(name)`). The `/peer` room belongs to the
  Node peer.
- Closing a connection between Chromium and node-datachannel errors
  the Chromium channel ("User-Initiated Abort") instead of closing it
  cleanly, so cross-runtime tests do not assert a clean `closed`.

## Lifecycle

- `fromDataChannel` is a thin wrapper over the internal `wrap()`,
  which also returns `fail(err)`: it rejects `closed` and errors the
  writable. The readable errors through `closed`. `connect()` calls
  `fail()` when `pc.connectionState` becomes `'failed'` after open.
- Guard every readable controller call with the shared `done` flag.
  `cancel()` sets it, because the channel's later `close` event would
  otherwise call `controller.close()` on a cancelled stream, and Node
  throws on that.
- Chromium and node-datachannel both send buffered data after
  `dc.close()`, so a test cannot tell a flushing `writable.close()`
  from a plain close. It flushes anyway because the spec says so.
- `fromDataChannel` may get a channel that is already `closed`, which
  fires no more events. node-datachannel also throws when
  `bufferedAmountLowThreshold` is set on a closed channel.
- To simulate a failed peer connection in a test, shadow
  `connectionState` on the instance with a getter and dispatch
  `connectionstatechange`. Real ICE failure takes about 30 s, and
  closing the remote peer connection gives a clean close. To simulate
  a channel error, dispatch `new Event('error')` on the channel.
- `connect({signal})` keeps one `abort` listener whose action
  (`onAbort`) changes per phase: tie-break, waiting for open, open.
  `unlock()` removes it along with the signaling locks.
## Relay client (`src/relay/index.ts`)

- `relaySignaling` hands `fromWebSocket` a facade socket. The facade
  takes `pong` off before the caller's `decode`, and reports `CLOSED`
  once the session is over, so a reconnecting socket sends nothing.
- `fromWebSocket` spreads its options over its JSON defaults, so an
  `encode: undefined` key replaces the default. Pass the caller's
  options object through; do not rebuild it key by key.
- `/relay` and `/relay/cloudflare` load the main entry, so
  `src/index.ts` must stay free of load-time globals that a Worker may
  lack (`FinalizationRegistry` is made on first use).
- `connect()` rejects when the signaling readable errors before open.
  `unlock()` also rejects the pending read, which the `unlocked` flag
  tells apart.
- Client tests live in `test/relay/index.ts`. A `FakeSocket` there
  drives what a real socket cannot (a reconnect after close). A leaked
  keepalive timer keeps Node alive after `finish()`, so the run hangs
  instead of failing: run such experiments under `timeout`.

## Files (`src/files.ts`)

- `/files` imports only types from the main entry, so it adds no
  runtime import. Its wire format is internal, but both peers must run
  compatible versions; the README's "Wire format" section describes it.
- Tests in `test/files.ts` mostly run without WebRTC: `sendFile` writes
  into an in-memory `TransformStream` whose readable goes through
  `receiveFiles()`. Read the output concurrently with sending, or the
  writer stalls on backpressure.
- To drive a misbehaving sender through the public API, pass a `Blob`
  subclass whose `size` is smaller than its bytes (`ShortBlob`).
- A failed file usually fails again later by another path (size
  mismatch at `end`, unfinished at flush), so a test that only checks
  for an `error` event can pass with the code under test removed.
  Also assert when the error arrives (before the next app message, or
  no `progress` past the declared size).
- Headless Chromium never calls a `Transformer`'s `cancel`, so a
  transform cannot see its input error that way. Stream mode wraps the
  writable in a `WritableStream` whose `abort()` errors the file
  streams. A write blocked on backpressure defers that abort until it
  settles.
- To hit the moment a given `sendFile` write is pending, write into a
  `WritableStream` whose sink forwards each message into
  `receiveFiles()` and holds the write until the receiver's matching
  event is read (an empty file gives `file`, then `complete`). To make
  the first write wait, do not read the output until after the abort.
- In stream mode, a test that reads only the output stalls once a file
  stream fills. Read each file's stream next to the output (see
  `drainStreams` in `test/files.ts`).

## Relay Worker (`src/relay/cloudflare.ts`, `example/server/`)

- `src/relay/index.ts` is also compiled into Workers apps (through
  `cloudflare.ts`), so it uses no DOM-only type: it declares its own
  `IceServer` instead of `RTCIceServer`.
- For an HTTP reply the relay never sends (a bad status or body), use
  `answering()` in the relay tests, a one-off local Node server.
- `src/relay/cloudflare.ts` is the shipped relay (`createRelay`). It
  has no runtime import from the platform: the Durable Object state and
  socket calls are local structural types, and `WebSocketPair` is read
  from `globalThis` at call time. Never import `cloudflare:workers` or
  Workers types there.
- `example/server/` is the demo's relay: a Worker that calls
  `createRelay` from `../../src/`, with its own `wrangler.jsonc` and
  `tsconfig.json` (Workers types). The root tsconfig must not include
  it. `npm run test:types` (part of `npm test`) type checks it; no
  test runs against it. That check follows the Worker's imports into
  `src/`, so its `lib` needs `DOM` as well as the Workers types, and
  `src/` code it reaches must compile with both (DOM and Workers
  declare some globals, such as timers, differently). Its `wrangler.jsonc` describes the deployed Worker: do
  not change the name, binding or migration tags.
- `npm run test:relay` runs `test/relay/run.mjs`: wrangler's
  `createTestHarness` starts the fixture Worker (`test/relay/fixture/`)
  in Miniflare (its worker entries also take `vars` and `secrets`
  overrides), then `test/relay/index.ts` runs in a Node child with the
  relay's `ws://` URL injected as `RELAY_URL`.
- The fixture holds two relays: the default routes, and one with other
  options mounted under `/custom/`, with its own room class and
  Durable Object binding. Add option tests to the second one. Every
  relay in the fixture needs the stub `turnApi`: without it, a harness
  with TURN secrets calls Cloudflare's real API, and the test still
  passes, because a rejected request falls back to STUN.
- Each relay test picks its own room with `room(name)`. Node's global
  `WebSocket` takes `{headers: {Origin}}` as its second argument, so
  tests send an allowed origin (or a disallowed one) the way a browser
  would. Read raw sockets through `inbox()` so no message is missed.
  To check an HTTP status (such as the origin 403), send a raw upgrade
  with `node:http` (`upgradeStatus()`): a `WebSocket` error event
  looks the same for every failed upgrade.
- A refused socket fires `open` before its close, so `open` does not
  mean admitted. `join()` in the relay tests waits for the keepalive
  `pong` (admitted) or a close code (refused).
- Worker `console.log` output does not reach the relay runner's
  output. To inspect relay state while debugging, put it in a close
  reason, then revert.
- To prove a relay test can fail, break the relay on purpose (for
  example, echo to the sender), watch the test go red, then revert.
- `createTestHarness` has no outbound-fetch hook. To stub an API the
  relay calls (Cloudflare TURN), make its base URL a Worker var
  (`TURN_API`), start a Node HTTP stub in `run.mjs`, and run a second
  harness with `vars`/`secrets` overrides pointing at it. Two
  harnesses run side by side fine. Tests never call real Cloudflare
  APIs. `example/server/README.md` records the deploy and the
  `wrangler secret put` commands.
- npm blocks workerd's postinstall script (`allowScripts`), but the
  platform binary arrives as an optional dependency and works without
  it.
- Do not add named exports to a Worker's main module (the fixture,
  `example/server/index.ts`) other than the default handler and
  Durable Object classes: workerd treats each named export as an
  entrypoint. Tests and the demo import close codes from
  `src/relay/index.ts`.
- The relay's fetch handler routes on the `Upgrade` header first:
  every WebSocket upgrade is a room join, so a room may share a name
  with an HTTP route (`/ice-servers`). Add HTTP routes on the
  non-upgrade branch.
- The relay refuses a socket by accepting it and closing it with a
  4000-range code (`refuse()`), because a browser cannot read the
  status of a refused upgrade. Per-socket state, such as the rate
  window and last-seen time, lives in the socket's attachment so it
  survives hibernation. Every accepted socket gets an attachment at
  once. The keepalive ping is a Hibernation auto-response: it never
  wakes the room, so read its time with
  `getWebSocketAutoResponseTimestamp()`. A stale socket is closed and
  marked `evicted` in its attachment, because a half-open socket
  stays in `getWebSockets()`; count and forward through `members()`.
  Limits and codes are listed in the README ("Relay"); keep them in
  step with the code.
- The `partysocket` tests (end of `test/relay/index.ts`) use the real
  client with a `ws` subclass as its `WebSocket`, which sets `Origin`
  and records each underlying socket. Drop it with `reconnect()`, and
  close it at the end of the test. Its `open` fires again after every
  reconnect, but nothing in `src/` may depend on that.
- `partysocket` queues any `send` made while it is not open and replays
  it on reconnect, so check `readyState` before every send. To catch a
  leak, read the other peer with `inbox()` and send a marker after
  `readmitted()`; `drainQueuedMessages()` empties the queue, so calling
  it first hides the replay. To hold a socket in `CLOSING`, `pause()`
  the underlying `ws` socket, then close it.

## Demo (`example/client/`)

- Vite serves `example/client/` (root) and builds into `public/`. The
  demo imports the library from `../../src/*.js`, not from `dist`.
  `build-example` uses `--base="/rtcstream/"` for GitHub Pages.
- Chat messages are plain strings. Files go through the library's
  `/files` module: `sendFile` on the shared writer, and one pass over
  `conn.readable.pipeThrough(receiveFiles())` (blob mode) that adds
  chat entries and updates file entries from file events.
- The demo signals through the relay (`example/server/`). Its base URL is
  `VITE_RELAY_URL` (default `http://localhost:8787`). `npm start`
  runs `wrangler dev` and Vite (port 8888)
  together; the relay's `ALLOWED_ORIGINS` must list the Vite origin,
  or every socket is refused with a 403.
- The demo shows how an app uses `/relay`: `relaySignaling` for the
  room socket and `fetchIceServers` for ICE servers. The retry loop is
  the demo's own. `State.joinRoom` makes one attempt per call, with a
  new socket, and schedules the next with `setTimeout`. `admitted`
  shows the waiting status. A failed attempt's status comes from the
  error `connect()` rejects with: `RelayRefusedError` and its `code`,
  or the `code` of any other socket close. The demo closes the socket
  when the attempt or connection ends, which stops the keepalive. A
  reloaded peer makes `connect()` reject with `PeerRestartError`; after
  that or a closed connection, the next attempt waits a random delay
  of up to 1 s, so pages do not restart each other in step.
- `vite.config.js` refuses a non-`development` build without
  `VITE_RELAY_URL`, so `npm run build-example` needs it set (any URL
  works for a local check).
- Each `/ice-servers` request makes the relay ask Cloudflare for a new
  TURN credential, so the demo reuses its ICE server list across
  attempts instead of fetching per retry.
- No automated tests cover the demo (the test seams are the package
  surface). To check it end to end, run `npm start` with
  `BROWSER=none` (or the relay and Vite by hand) and drive Playwright
  pages in separate browser contexts (separate storage, like two
  profiles). No candidate patch is needed: the demo's `loopback()` adds a
  `127.0.0.1` copy of each `.local` candidate it reads, because some
  machines (desktop Chrome too, not only headless) cannot resolve
  their own mDNS names. Playwright's `page.close()` fires no
  `pagehide`, so to make a tab leave cleanly, navigate it to
  `about:blank`. To check the error statuses, close the relay socket
  with a chosen code through `page.routeWebSocket()`, or abort the
  `/ice-servers` request with `page.route()`. Routed sockets fire no
  `websocket` event, so count attempts in the route handler.
- Another checkout may already hold ports 8787 and 8888. Set
  `RELAY_PORT` for the relay. Vite then moves to the next free port,
  which the allowlist does not have: put
  `ALLOWED_ORIGINS=http://localhost:<port>` in a temporary
  `example/server/.dev.vars` before starting, and delete it after.
- `npm run test:types` does not cover `example/client/`. Type check it
  with `npx tsc --noEmit -p tsconfig.json --listFiles false`.
- Two pages on one machine do not settle on the same candidate pair.
  The pair changes over the first stats polls, and where mDNS names
  resolve, one page can end on the `.local` pair (`host` at both ends,
  both addresses `null`) while the other shows `127.0.0.1`. To act as a
  machine that cannot resolve them, ignore `.local` candidates in
  `addIceCandidate` from a Playwright init script.
- To show the connection view stats a real connection will not give
  (such as a candidate with no type), wrap
  `RTCPeerConnection.prototype.getStats` in an init script and return a
  changed copy of the report. The same wrapper can keep `this`, to
  shadow `connectionState` on the demo's peer connection.
- To get a TURN path locally (the local relay returns STUN only), route
  `/ice-servers` to a throwaway TURN server and set a temporary
  `iceTransportPolicy: 'relay'`. Chromium needs the server to send the
  401 challenge and sign replies with MESSAGE-INTEGRITY; listening on a
  LAN address works.
  The routed `/ice-servers` reply is a bare array of ICE servers, not
  `{iceServers}`, and needs `access-control-allow-origin`.
- A script that starts the demo's servers itself should run
  `node_modules/.bin/wrangler` and `node_modules/.bin/vite`, not
  `npx`: killing the `npx` process can leave `workerd` on the port.
## README

- The README documents every public export with an example. When a
  signature in `src/` changes, update the README too.
- A `signal` given to `connect()` or `connectRelay()` still closes the
  connection after open, so a connect timeout in an example must be an
  `AbortController` with a timer cleared when the call settles, not
  `AbortSignal.timeout()`.
- To check that README examples match the source, paste them into a
  scratch `.ts` file that imports from `../src/*.js`, and run `npx tsc
  --ignoreConfig --noEmit --strict --module nodenext --moduleResolution
  nodenext --lib es2022,dom,dom.iterable,dom.asynciterable <file>`.
  Delete the file afterwards, or lint picks it up.
