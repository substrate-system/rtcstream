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

The build compiles each top-level `src/*.ts` file on its own (no
bundling), and each one becomes a package subpath. Internal modules
must also live at the top level of `src/`. The main entry must never
import `node-datachannel`.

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
- Tests for one module can live in their own file (for example
  `test/chunk.ts`). Import it from `test/index.ts` above the `all done`
  test so it runs in every suite. Property-style tests use a seeded
  PRNG, so a failure can be replayed.
- To observe or perturb signaling in a test, wrap a pair with `tap()`
  from `test/helpers.ts`: it records every written message, can
  rewrite or drop writes, and can inject messages into the readable.
  `connect()` runs the `hello` tie-break before it creates the peer
  connection, so nothing but `hello` is written until roles settle.
- A broken signaling protocol that ping-pongs through `pair()` runs on
  microtasks only, so it starves the event loop and the Node watchdog
  never fires. Run such experiments under `timeout`.
