<!-- redeye:entry ticket=cloudflare-relay:1 attempt=1 outcome=tests -->
## 2026-12-02 10:16 -- cloudflare-relay/01 attempt 1 -- failed (tests)

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.35. Checked items: "README examples for the moved section type-check against `src` (per the README rule in `AGENTS.md`)".

Test gate failed.
Last 40 lines of `01-broadcast-channel-subpath.test.log`:
```
ok 81 callbacks
# writable.close() delivers a final burst before the remote ends
ok 82 should read every message before the end
ok 83 messages should arrive intact and in order
ok 84 writer.close() should resolve
ok 85 the channel should be closed
# writable.abort() closes the channel on both ends
ok 86 the remote readable should end
ok 87 local closed should settle
# readable.cancel() closes the channel
ok 88 the remote readable should end
ok 89 the local channel should close
# after a remote close the readable ends and writes reject
ok 90 the local readable should end normally
ok 91 local closed should resolve
ok 92 the write should reject
# closing a connect() channel closes its peer connection
ok 93 the closing peer connection should be closed
ok 94 the remote peer connection should be closed
# fromDataChannel leaves its peer connection open
ok 95 the peer connection should not be closed
ok 96 the remote peer connection should not be closed
# an error on the channel errors both streams and rejects closed
ok 97 closed should reject with an Error
ok 98 the readable should be errored
ok 99 the writable should be errored
# a failed connect() peer connection errors both streams
ok 100 closed should reject with an Error
ok 101 the readable should be errored
ok 102 the writable should be errored
ok 103 the peer connection should be closed
# aborting before the remote answers rejects and closes the pc
ok 104 should reject with the abort reason
ok 105 a peer connection should have been made
ok 106 the peer connection should be closed
# aborting during the role tie-break rejects with the reason
ok 107 should reject with the abort reason
ok 108 no peer connection should be left open
# an AbortSignal.timeout() rejects with a TimeoutError
# tap-strict: the run did not finish cleanly
```

### Agent notes
# Ticket 01: fromBroadcastChannel -> /broadcast-channel subpath

## Implemented
- src/broadcast-channel.ts (new): fromBroadcastChannel built on public
  fromCallbacks with its own structured-clone callbacks. Doc comment names
  the reach limits.
- src/signaling.ts: dropped fromBroadcastChannel; cloneCallbacks stays
  private, typed for MessagePort only.
- test/adapters.ts, example/index.ts: import from ../src/broadcast-channel.js.
- test/cjs.cjs: two new checks (/broadcast-channel loads under
  --no-experimental-require-module and exports a function; /signaling has
  no fromBroadcastChannel). Verified red against a build of the previous
  src, green after.
- test/bundle.mjs: bundles src/index.ts and src/signaling.ts, checks each
  for node-datachannel and src/broadcast-channel.ts. Verified red by
  temporarily re-exporting from signaling.ts.
- README: opening example uses fromWebSocket with a relay URL; modules
  table row; fromBroadcastChannel moved out of "Adapters" to its own
  "/broadcast-channel" section. Examples type-checked with the scratch tsc
  command from AGENTS.md (scratch file deleted).
- docs: modules.md table + boundary bullet, GLOSSARY "Signaling adapter",
  ADR-005 dated note (no new ADR, so INDEX.md unchanged).

## Readings / decisions
- Docs items: no test (docs rule), skipped test-first.
- GLOSSARY "Room" and README "Demo" section still describe the
  BroadcastChannel demo; left for ticket 05 (demo switches to the relay),
  since this ticket only lists "Signaling adapter".
- Item 2 (/signaling has no export) is checked in test/cjs.cjs against the
  built package surface.

## Pre-existing flake (not fixed, out of scope)
- test/lifecycle.ts "an AbortSignal.timeout() rejects with a TimeoutError"
  stalls test:node often (3 of 4 runs on base commit e9e3d1c too, machine
  load ~11). Likely cause: Node's AbortSignal.timeout() timer is unref'd,
  so with nothing else on the event loop the process exits before it
  fires, and tap-strict reports no "# ok". Fix idea for a separate ticket:
  hold a ref'd timer/handle in that test, or use an AbortController with a
  plain setTimeout. Full `npm test` passed on a rerun.

---
<!-- redeye:entry ticket=cloudflare-relay:2 attempt=1 outcome=tests -->
## 2026-12-02 10:18 -- cloudflare-relay/02 attempt 1 -- failed (tests)

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.65. Checked items: "Two rooms are isolated: a message sent in one room never arrives in the other", "A sender does not receive its own message back", "`npm test` runs the relay runner, and it fails when a check fails (strict TAP)".

Test gate failed.
Last 40 lines of `02-relay-worker.test.log`:
```
ok 81 callbacks
# writable.close() delivers a final burst before the remote ends
ok 82 should read every message before the end
ok 83 messages should arrive intact and in order
ok 84 writer.close() should resolve
ok 85 the channel should be closed
# writable.abort() closes the channel on both ends
ok 86 the remote readable should end
ok 87 local closed should settle
# readable.cancel() closes the channel
ok 88 the remote readable should end
ok 89 the local channel should close
# after a remote close the readable ends and writes reject
ok 90 the local readable should end normally
ok 91 local closed should resolve
ok 92 the write should reject
# closing a connect() channel closes its peer connection
ok 93 the closing peer connection should be closed
ok 94 the remote peer connection should be closed
# fromDataChannel leaves its peer connection open
ok 95 the peer connection should not be closed
ok 96 the remote peer connection should not be closed
# an error on the channel errors both streams and rejects closed
ok 97 closed should reject with an Error
ok 98 the readable should be errored
ok 99 the writable should be errored
# a failed connect() peer connection errors both streams
ok 100 closed should reject with an Error
ok 101 the readable should be errored
ok 102 the writable should be errored
ok 103 the peer connection should be closed
# aborting before the remote answers rejects and closes the pc
ok 104 should reject with the abort reason
ok 105 a peer connection should have been made
ok 106 the peer connection should be closed
# aborting during the role tie-break rejects with the reason
ok 107 should reject with the abort reason
ok 108 no peer connection should be left open
# an AbortSignal.timeout() rejects with a TimeoutError
# tap-strict: the run did not finish cleanly
```

### Agent notes
# Notes: 02-relay-worker

## Approach
- Relay in `relay/` (wrangler.jsonc, tsconfig.json, src/index.ts). One
  Durable Object class `Room`, `idFromName(path)`, Hibernation API
  (`ctx.acceptWebSocket`, `webSocketMessage`, `webSocketClose`).
- Runner `test/relay/run.mjs` uses wrangler's `createTestHarness`
  (Miniflare under the hood) with `configPath: ./relay/wrangler.jsonc`.
  `createTestHarness` workers entries accept `vars` and `secrets`
  overrides (useful for ticket 04). Starts in about 1 s.
- Tests in `test/relay/index.ts`, bundled for Node, use `#rtc`.
- Node's global WebSocket (undici) accepts `{headers:{Origin}}` as the
  second constructor arg; tests use it to send an allowed or a
  disallowed Origin.
- A missing Origin header is refused too (stricter reading of the
  allowlist).
- Only text frames are forwarded (ticket says "every text message").

## Dependencies
- Added dev deps `wrangler` and `@cloudflare/workers-types` with
  `npm install --save-dev ... --no-package-lock`. npm blocked
  workerd's postinstall (allowScripts), but the platform binary
  package installs as an optional dep and works without it.

## Progress
- [x] Two Node peers connect through a relay room (red: stalled
  against a 501 stub; green after implementing the Worker).
- [x] Rooms isolated, no echo, disallowed origin refused: each test was
  checked red against a deliberately broken relay (one shared room;
  echo to sender; origin check disabled), then reverted.
- [x] Leave and rejoin: passed on first run, because the Hibernation
  API drops closed sockets from `getWebSockets()`. Checked red against
  a mutant that keeps an in-memory socket list and lets `send()` on a
  closed socket throw.
- [x] `npm test` runs `test:relay` (appended last). Checked: with the
  origin check disabled `npm run test:relay` exits 1; real relay exits
  0. CI already runs `npm test`, so `.github/workflows/nodejs.yml` is
  unchanged.
- Added `deploy:relay` (`wrangler deploy --config ./relay/wrangler.jsonc`).
  Not run (deploy is ticket 06).
- AGENTS.md: new "Relay Worker" section.
- Full `npm test` passed before the final commit.

## For later tickets
- 03 (limits): room-full etc. go in `Room.fetch` / `webSocketMessage`.
  README "Relay" section does not exist yet; 03 should add it with the
  limit numbers.
- 04 (ICE endpoint): reuse `allowedOrigins(env)` for CORS. For stubbing
  Cloudflare's TURN API, `createTestHarness` accepts `secrets`; outbound
  fetch stubbing still needs a way in (check Miniflare 5 options, e.g.
  `outboundService`, or a second worker plus `bindingOverrides`).

---
<!-- redeye:entry ticket=cloudflare-relay:1 attempt=2 outcome=done -->
## 2026-12-02 10:20 -- cloudflare-relay/01 attempt 2 -- done

Effort: high. Agent exit: 0. Subagents: 0. Cost: $0.69. Checked items: "The existing `BroadcastChannel` adapter tests import `fromBroadcastChannel` from the new subpath and pass in every suite (Node, Chromium)", "`/signaling` has no `fromBroadcastChannel` export", "`npm run test:bundle` fails if bundling `src/index.ts` or `src/signaling.ts` pulls in the `BroadcastChannel` module, and passes on this branch", "`npm run test:cjs` loads `@substrate-system/rtcstream/broadcast-channel` without require(esm) and gets a `fromBroadcastChannel` function", "README examples for the moved section type-check against `src` (per the README rule in `AGENTS.md`)".

### Agent notes
# Ticket 01: fromBroadcastChannel -> /broadcast-channel subpath (attempt 2)

## Starting state
Attempt 1 committed all ticket work (0e1ddc3..79f180e): src/broadcast-channel.ts,
signaling.ts export dropped, test/adapters.ts + example import, test/cjs.cjs
checks, test/bundle.mjs checks for index and signaling, README, docs, ADR-005
note, AGENTS.md. Re-reviewed the diff; it meets every checklist item. Its
gate failed only on a stalled Node test.

## Gate fix (this attempt)
- test/lifecycle.ts "an AbortSignal.timeout() rejects with a TimeoutError"
  stalled `test:node` 3 of 3 runs here (also on the base commit, per
  attempt 1). Cause: Node unrefs the timer behind `AbortSignal.timeout()`,
  the shim watchdog is unrefed too, and the test opens no peer connection,
  so nothing holds the event loop and Node exits before the signal fires.
- Fix: the test holds a `setInterval` and clears it in `finally`. The
  assertion is unchanged. After the fix: 3 of 3 `test:node` runs pass.
- This is outside the ticket's file list, but it blocked the required
  `npm test` gate. Recorded the gotcha in AGENTS.md (Tests section).
- Commit c5fd3be.

## Final gate
`npm test` exit 0: bundle ok, cjs ok, node 173 pass, chromium 173 pass,
cross 7 pass. Lint clean.

## Readings carried over from attempt 1
- Docs items: no test (docs rule), skipped test-first.
- GLOSSARY "Room" and README "Demo" still describe the BroadcastChannel
  demo; left for ticket 05 (demo switches to the relay).
- ADR-005 got a dated note, not a new ADR, so docs/adr/INDEX.md unchanged.

---
<!-- redeye:entry ticket=cloudflare-relay:2 attempt=2 outcome=done -->
## 2026-12-02 10:25 -- cloudflare-relay/02 attempt 2 -- done

Effort: high. Agent exit: 0. Subagents: 0. Cost: $0.88. Checked items: "Two Node peers (`connect` from `/node`, `fromWebSocket` on Node's global `WebSocket`) join one room through the relay, reach open, and exchange a message", "Two rooms are isolated: a message sent in one room never arrives in the other", "A sender does not receive its own message back", "An upgrade request from a disallowed origin is refused", "After a socket leaves a room, a new socket can join and exchange messages with the one that stayed", "`npm test` runs the relay runner, and it fails when a check fails (strict TAP)".

### Agent notes
# Notes: 02-relay-worker, attempt 2

## Starting state
- Attempt 1 left the whole ticket implemented and committed (relay/,
  test/relay/, package.json scripts and dev deps, AGENTS.md section).
  `npm run test:relay` passed 8/8 on the first run of this attempt.
- The gate failed in `test:node`, not in the relay runner. The run
  stopped at "an AbortSignal.timeout() rejects with a TimeoutError"
  (test/lifecycle.ts), and the process exited 0 mid-test (2 of 3 runs).

## Cause of the gate failure
- Node's `AbortSignal.timeout()` uses an unref'd timer, and the
  in-memory `pair()` signaling holds no handle. When the earlier
  tests' native peer connections were already gone, nothing kept the
  event loop alive for the 10 ms, so Node exited before the signal
  fired. No `# ok`, so tap-strict failed the run.
- This was not a regression from the relay work: e9e3d1c..HEAD
  touched nothing in src/ or the shared test files. It is a timing
  race that this machine now hits often.

## Fix (commit 9b2d48d)
- The test holds a ref'd `setTimeout` until `connect()` settles and
  clears it in `finally`. The assertion did not change. Before: 2 of 3
  `test:node` runs failed. After: 5 of 5 passed.
- AGENTS.md (Tests) gained a bullet about unref'd timers in Node tests.

## Checks
- lint: clean. `npx tsc --noEmit` (root): exit 0, no Workers types in
  the program. `npx tsc -p relay`: clean.

## Checklist items (all implemented in attempt 1; re-verified here)
- Each relay test was checked red against a broken relay in attempt
  1 (see its notes). Re-verified green here by `test:relay` and the
  full `npm test`.

---
