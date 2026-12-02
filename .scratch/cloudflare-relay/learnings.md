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
<!-- redeye:entry ticket=cloudflare-relay:4 attempt=1 outcome=done -->
## 2026-12-02 10:30 -- cloudflare-relay/04 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.31. Checked items: "With no TURN secrets set, the endpoint returns only the Cloudflare STUN entry", "With TURN secrets set and the credentials API stubbed, the endpoint returns the STUN entry plus the stubbed TURN entries", "The response carries a CORS header for an allowed origin, and none for a disallowed origin", "Neither the TURN key id nor the API token appears in any response body or header".

### Agent notes
# Notes: 04-ice-server-endpoint, attempt 1

## Implemented
- `GET /ice-servers` on the relay Worker (`relay/src/index.ts`).
  Always `[{urls:'stun:stun.cloudflare.com:3478'}, ...turn]`.
- TURN: POST `${TURN_API}/turn/keys/<TURN_KEY_ID>/credentials/
  generate-ice-servers`, `Authorization: Bearer <TURN_API_TOKEN>`,
  body `{ttl: 7200}`. Keeps only entries with username + credential
  (the API's own STUN entries would duplicate ours). Accepts
  `iceServers` as an array or a single object. On API failure: STUN
  only, logs the status (never the token).
- TTL: 2 hours. Recorded in relay/README.md (new file; ticket 02 had
  set up no README section, ticket 03 said "README.md or
  relay/README.md, whichever ticket 02 set up").
- CORS: allowed origin -> 200 + ACAO: origin, Vary: Origin,
  Cache-Control: no-store. Disallowed or missing Origin -> 403, no
  ACAO, and no TURN API call. Non-GET from allowed origin -> 405.
- Secret names in a comment in wrangler.jsonc; `.dev.vars` added to
  .gitignore.

## Deviation: stub mechanism
- Spec says "Miniflare's outbound fetch hook". Wrangler's
  `createTestHarness` exposes no outbound option, and using raw
  Miniflare (5.x beta, transitive dep) would mean re-bundling the
  Worker by hand. Instead: Worker var `TURN_API` (defaults to
  https://rtc.live.cloudflare.com/v1), a Node HTTP stub in
  test/relay/run.mjs, and a second harness with `vars` + `secrets`.
  Real API is never called from tests. The stub answers 401 unless
  path, method and bearer token match, so the TURN test also proves
  the relay sends the right request.

## Tests (test/relay/index.ts)
- STUN only with no secrets; STUN + stub TURN with secrets; CORS for
  allowed vs disallowed; key id/token absent from headers + body for
  both origins. Saw all red before the route existed. Leak test seen
  red by adding an `X-Leak: TURN_KEY_ID` header, then reverted.

## Real-API shape is unverified
- The generate-ice-servers request/response shape comes from memory,
  not docs (no web research allowed). Ticket 06 (deploy and verify)
  should confirm production returns TURN entries.

---
<!-- redeye:entry ticket=cloudflare-relay:3 attempt=1 outcome=done -->
## 2026-12-02 10:33 -- cloudflare-relay/03 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.11. Checked items: "A third socket in a room that already has two is closed with the room-full close code, and the two existing sockets keep exchanging messages", "Sending faster than the rate cap closes the sending socket with the rate close code", "A room name that is too long, or uses a disallowed character, cannot join", "The relay README section lists every limit and close code".

### Agent notes
# Notes: 03-relay-limits

## Decisions
- Close codes live in `relay/src/close-codes.ts` (no Workers types), so
  the relay tests and the demo (ticket 05) import the same values.
- Bad room names: accepted then closed by the Worker (not the Durable
  Object) with their own code, so a browser can tell why.

## Limits chosen
- Capacity 2 (4000), 16 KiB UTF-8 bytes per message (4001), 100
  messages per fixed 10 s window per socket (4002), room names
  `^[A-Za-z0-9_-]{1,64}$` on the raw path (4003). Missing room stays
  404; non-upgrade stays 426.
- Rate window is in `serializeAttachment`, so it survives hibernation.
- Binary frames count toward size/rate but are still not forwarded.

## Items
- Each limit: test written first, seen red (timeout, since no close
  arrived), then green. Commits a955268.. for each item.
- README item: docs only, no test. Created `relay/README.md` (ticket 02
  had no relay README section).
- Do NOT export constants from relay/src/index.ts: workerd treats
  named exports of the main module as entrypoints.
- Demo note for ticket 05: percent-escaped room names are rejected, so
  the demo must keep hashes to the allowed character set (or map them).

## Final gate
- lint clean, `tsc -p relay` clean, root tsc exit 0, `npm test` exit 0
  (relay 17/17).

---
<!-- redeye:entry ticket=cloudflare-relay:4 attempt=0 outcome=merge -->
## 2026-12-02 10:35 -- cloudflare-relay/04 -- merge failed

Merge failed.
```
Rebasing (1/1)error: could not apply 42c9abc... relay: GET /ice-servers returns STUN plus short-lived TURN
hint: Resolve all conflicts manually, mark them as resolved with
hint: "git add/rm <conflicted_files>", then run "git rebase --continue".
hint: You can instead skip this commit: run "git rebase --skip".
hint: To abort and get back to the state before "git rebase", run "git rebase --abort".
hint: Disable this message with "git config set advice.mergeConflict false"
Could not apply 42c9abc... relay: GET /ice-servers returns STUN plus short-lived TURN

```

---
<!-- redeye:entry ticket=cloudflare-relay:4 attempt=1 outcome=done -->
## 2026-12-02 11:24 -- cloudflare-relay/04 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $0.51. Checked items: "With no TURN secrets set, the endpoint returns only the Cloudflare STUN entry", "With TURN secrets set and the credentials API stubbed, the endpoint returns the STUN entry plus the stubbed TURN entries", "The response carries a CORS header for an allowed origin, and none for a disallowed origin", "Neither the TURN key id nor the API token appears in any response body or header".

### Agent notes
# Notes: 04-ice-server-endpoint, attempt 2

## Starting state
- Attempt 1's commit (42c9abc, "relay: GET /ice-servers returns STUN
  plus short-lived TURN") is already an ancestor of HEAD. It arrived
  through the ticket 03 branch merge (wip -> this branch), which is
  why attempt 1's own rebase conflicted: the same change was already
  upstream, merged alongside 03's limit work.
- Checked the merged relay/src/index.ts by hand: the /ice-servers
  route, origin check, CORS headers, TURN call and 03's limits
  (room-full, size, rate, bad room name) all sit together with no
  conflict markers or lost code.

## Verification (no code changes this attempt)
- npm run test:relay: 27/27, including the four ICE checks (STUN
  only, STUN + stubbed TURN, CORS allowed vs disallowed, no key id or
  token in headers/body).
- npm run lint: clean. npx tsc -p relay: clean.
- npm test (full gate): every suite ends with "# ok" (node 173,
  chromium 173, cjs 7, relay 27).

## Carried over from attempt 1
- The stub is a Node HTTP server plus a second harness with
  `vars.TURN_API` and fake secrets. createTestHarness has no outbound
  fetch hook, so this replaces the spec's "Miniflare outbound fetch
  hook". The real API is never called.
- The real generate-ice-servers request/response shape is unverified
  (no web research allowed). Ticket 06 should confirm production
  returns TURN entries.
- TURN credential TTL: 2 hours, documented in relay/README.md with
  the `wrangler secret put` commands.

---
<!-- redeye:entry ticket=cloudflare-relay:5 attempt=1 outcome=done -->
## 2026-12-02 11:36 -- cloudflare-relay/05 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $1.57. Checked items: "Two pages in separate Playwright browser contexts on the same room both reach the open status and exchange a chat message", "A page in a third context on that room shows the room-full status", "Reloading one of the two pages reconnects it to the other", "With the relay stopped, the page shows an error and keeps retrying; once the relay is back, the pages connect", "`npm start` brings up the relay and Vite, and exiting it stops both", "The example contains no reference to `BroadcastChannel` or `fromBroadcastChannel`".

### Agent notes
# Notes: 05-demo-over-relay

## Test-first decision
- The spec (Testing Decisions, seam 3) and AGENTS.md say no automated
  tests cover the demo. Every checklist item is a manual Playwright
  check against a local relay + Vite, so no test-first cycle; recorded
  here as the TDD skip.

## Implemented (commits c5aef91, docs, gitignore)
- example/index.ts: run() fetches /ice-servers, opens a WebSocket per
  attempt to RELAY_URL/<room>, connect() with fromWebSocket, the ICE
  servers and the attempt signal. Pings every 20 s (relay keepalive);
  relayFilter drops the pong, sets status `waiting` on it (admitted),
  and keeps the restart watcher. Socket close before open aborts the
  attempt: 4000 -> `full` + retry after RETRY_MS, 4003 -> error, stop
  (retrying cannot help), other codes -> error + retry. Unreachable
  relay -> "Cannot reach the relay at ..." + retry.
- example/components.ts: Status gains `full`; new copy.
- scripts/start.mjs + `npm start`: wrangler dev (8787) + vite (8888),
  stops both on SIGINT/SIGTERM or when either exits.
- relay/wrangler.jsonc: ALLOWED_ORIGINS gained localhost/127.0.0.1:8888
  (the demo's Vite port; only 5173 was listed, so every socket from
  the dev server would have got a 403).
- gh-pages.yml: VITE_RELAY_URL from `vars.RELAY_URL`.
- README Demo/Develop, GLOSSARY Room, AGENTS.md Demo.

## Manual checks (Playwright, separate contexts; scripts in .redeye/)
- check.mjs: open+chat both ways, third context `full`, reload of one
  page reconnects and chats. All ok.
- down.mjs: Vite only -> error shown, ICE fetch retried; wrangler dev
  started -> both pages open. ok.
- npm start: both ports up; SIGINT -> no wrangler/vite/workerd left.
- grep for BroadcastChannel in example/: none.
- Final gate: lint 0, npm test 0 (node 173, chromium 173, cjs 7,
  relay 33, cross ok).

## For later
- The repo variable RELAY_URL must be set in GitHub before the Pages
  build is useful; without it the build falls back to localhost:8787.

---
