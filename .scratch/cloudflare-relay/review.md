<!-- redeye:review from=ab2d3319e281c2298a53394233d8a2f7da4cdf23 to=70bcadf36ad2eb260ebd9f7554f3be4407203e3f status=fixed -->
## 2026-12-02 10:52 -- review ab2d331..70bcadf -- 2 of 3 fixed
- [x] A half-open socket keeps its room slot with no time limit, so a reconnecting peer keeps getting ROOM_FULL
    relay/src/index.ts:134 -- capacity is `getWebSockets().length >= 2`, and the relay has no keepalive or stale-socket eviction (no `setWebSocketAutoResponse` ping/pong, no last-seen time in the attachment). If a laptop sleeps or drops Wi-Fi without sending a close frame, its server socket stays in `getWebSockets()`. When that tab's page (or the other peer) reconnects, the room already holds the ghost plus the live peer, so the new socket is closed with 4000 on every retry, until the edge notices the dead TCP connection. The spec's "retry after the delay" only covers a socket that is about to leave.
- [x] The disallowed-origin test passes on any failed upgrade, and no test covers a missing Origin
    test/relay/index.ts:141 -- the test only waits for `error` vs `open`. A request that fails for any other reason (404, a 500, the relay unreachable) also reads as 'refused', so it does not show that the origin check is what refused it. Pair it with the same room and an allowed origin opening, or check the 403. There is also no test for a request with no `Origin` header (relay/src/index.ts:63), the case a scripted client hits first.
- [ ] AGENTS.md has two overlapping bullets about unref'd `AbortSignal.timeout()` timers that prescribe different fixes
    AGENTS.md:61 and AGENTS.md:65 -- one says hold the loop with a ref'd `setTimeout`, the next says use a `setInterval`. Both were added by this change. An agent that reads them will not know which one is the convention. Merge them into one bullet.

### Fix
- attempts: 1 of 4
- effort: medium
- agent exit code: 0
- result: merged

# Review-fix notes

## Finding 2: origin test (done, commit "relay tests: check the 403...")
- test/relay/index.ts: `upgradeStatus()` sends a raw upgrade with
  node:http and returns the HTTP status. The disallowed-origin test now
  checks the same room gives 101 to an allowed origin and 403 to a
  disallowed one. New test: no Origin header -> 403.
- Proven red by temporarily allowing every origin in the relay (both
  403 assertions failed with 101), then reverted.

## Finding 3: AGENTS.md duplicate bullets (done)
- Merged into one bullet. The code (test/lifecycle.ts) uses a long
  ref'd setTimeout cleared in finally, so the merged bullet prescribes
  that, not setInterval.

## Finding 1: half-open socket holds its slot (done)
- relay/src/index.ts: Hibernation auto-response `{"type":"ping"}` ->
  `{"type":"pong"}`. Attachment gains `seen` (accept time, updated on
  each message) and `evicted`. When a new socket finds the room full,
  sockets silent longer than STALE_MS (default 60 s, `STALE_MS` var
  overrides) are closed with new code CLOSE.STALE = 4004, marked
  evicted, and no longer counted or forwarded to; then the newcomer is
  admitted. Messages from an evicted socket are dropped.
- Rate window still starts at the first message (attachment start: 0
  at accept).
- test/relay/run.mjs sets STALE_MS=1000 for the run.
- Test: ghost socket never sends; live socket pings; newcomer retries
  on ROOM_FULL (each retry is a round trip, no sleeps) until admitted;
  ghost gets 4004; newcomer and live exchange messages. Proven red with
  eviction disabled ("the newcomer joins" fails).
- Reading of the criterion: no server-side way exists to detect a
  half-open socket without client cooperation, so the fix requires
  clients to ping. A silent socket is only evicted when a newcomer
  needs its slot.
- Gotcha: refuse() accepts the upgrade, so a refused socket fires
  `open` before its close. join() waits for pong vs close.

## For the demo ticket (not done here; demo does not use the relay yet)
- The demo should send `{"type":"ping"}` every ~20 s on its relay
  socket, and filter `{"type":"pong"}` out with fromWebSocket's
  `filter` option, or connect() will see it as a signal message.
- Handle close code 4004 like a dropped relay: retry.
---
<!-- redeye:review from=70bcadf36ad2eb260ebd9f7554f3be4407203e3f to=665e0e51c0628a1d6aee767f4de57434cfd98c9e status=fixed -->
## 2026-12-02 11:51 -- review 70bcadf..665e0e5 -- 5 of 5 fixed
- [x] Room `ice-servers` collides with the relay's `/ice-servers` route, so that room can never connect
    relay/src/index.ts:106 -- the `/ice-servers` path check runs before the WebSocket upgrade handling, and `ice-servers` passes `ROOM_NAME`. Open the demo at `#ice-servers`: `new WebSocket(<relay>/ice-servers)` gets a plain 200 JSON response (the ICE list) instead of a 101, so the upgrade fails with close code 1006, and `run()` (example/index.ts:270) shows "Lost the connection to the relay (code 1006)" and retries every 2 s forever instead of the BAD_ROOM message. Route on the upgrade header first, or reserve the name in `ROOM_NAME`.
- [x] Every retry, including the room-full loop, mints a fresh Cloudflare TURN credential before the socket is admitted
    example/index.ts:215 -- `getIceServers()` runs at the start of each attempt, before the relay admits the socket. A third page on a full room (status `full`, retry every `RETRY_MS` = 2 s) and a page stuck in the relay-error retry path each call `/ice-servers`, which POSTs to Cloudflare's TURN credentials API (relay/src/index.ts turnServers) about 30 times a minute for as long as the tab stays open, with no cache or rate cap on the route. Fetch ICE servers only after the `pong` (admitted), or cache them for the credential TTL.
- [x] `npm start` breaks when the checkout path has spaces or non-ASCII characters, and a failed spawn orphans the other child
    scripts/start.mjs:8 -- `new URL(...).pathname` keeps percent-escapes, so a repo at `/Users/x/My Code/rtcstream` spawns `/Users/x/My%20Code/...wrangler`, which fails with ENOENT. `spawn` then emits `error` with no listener, the script throws and exits, and the Vite child that did start keeps running. Use `fileURLToPath` and handle the child `error` event by calling `stop()`.
- [x] The documented "TURN API fails -> STUN only" fallback has no test
    test/relay/index.ts:243 -- relay/README.md and the `turnServers()` doc comment promise STUN-only when Cloudflare's credentials API errors, but the stub only ever answers 201 to the TURN relay. A regression that lets a non-OK response or a thrown fetch fail the whole `/ice-servers` request (500, so the demo never connects) would pass the suite. Add a stub path that returns 500 (for example a third harness with a bad token) and assert `[STUN]`.
- [x] The Pages build silently points the public demo at `http://localhost:8787` when the `RELAY_URL` repository variable is unset
    .github/workflows/gh-pages.yml:40 -- `${{ vars.RELAY_URL }}` expands to an empty string when the variable is missing, and example/index.ts:49 falls back to the local Wrangler address with `||`, so the deployed demo shows "Cannot reach the relay at http://localhost:8787" for every visitor. Fail the build step when `VITE_RELAY_URL` is empty in staging/production mode.

### Fix
- attempts: 1 of 4
- effort: medium
- agent exit code: 0
- result: merged

# Notes: review-fix attempt

## 1. `ice-servers` room collides with `/ice-servers` route -- done
- relay/src/index.ts: the fetch handler checks the Upgrade header first;
  only a non-upgrade request to `/ice-servers` reaches the ICE route.
- test/relay/index.ts: "a room named like the ICE server route still
  joins" (join('ice-servers') is admitted; GET /ice-servers still 200).
  Red before the fix, green after.

## 4. TURN API failure -> STUN only had no test -- done
- test/relay/run.mjs: the stub now answers 500 (was 401) to any request
  that is not the well-formed one, and a third harness runs the relay
  with the right key id and a wrong token, injected as
  BAD_TURN_RELAY_URL.
- test/relay/index.ts: "when the TURN credentials API fails the ICE
  servers are STUN only" asserts 200 and [STUN].
- The relay already behaved correctly, so the test passed at once. To
  prove it can fail, I broke turnServers() on purpose (throw on !ok and
  rethrow in catch): the test went red (500 + HTML body), then reverted.

## 3. `npm start` breaks with spaces in the path; failed spawn orphans -- done
- scripts/start.mjs: binary paths use fileURLToPath (no `%20`), and each
  child gets an `error` listener that logs the message and calls stop(1).
- No automated test: scripts/ has no test seam and the project has no
  test for start.mjs. Verified by hand in a gitignored scratch dir
  `.redeye/my code/` (copy of the script, symlinked node_modules etc.):
  before the fix, spawn ENOENT on `.../my%20code/.../wrangler` and an
  unhandled 'error' crash; after, wrangler and Vite both start, and with
  wrangler missing from .bin the script prints the ENOENT, exits 1 and
  stops Vite. SIGINT stops both. Scratch dir removed.

## 5. Pages build silently uses localhost:8787 when RELAY_URL is unset -- done
- vite.config.js: defineConfig now takes ({command, mode}); a `build` in
  any mode other than `development` throws when VITE_RELAY_URL (env or
  .env files via loadEnv) is empty. The Pages workflow runs
  `build-example` (mode staging), so its Build step fails. `vite` dev
  (command serve) is unaffected.
- README.md demo section mentions the check.
- No automated test (demo has no test seam, and the project rule says
  no tests for the demo). Verified by hand: before, `VITE_RELAY_URL=
  npm run build-example` exited 0 with localhost:8787 in the bundle;
  after, it exits 1 with the error, and with a URL set it builds and the
  URL is in the bundle.

## 2. Every retry mints a fresh TURN credential -- done
- example/index.ts: getIceServers() reuses the last successful list for
  ICE_CACHE_MS (1 hour, half the relay's 2 h TURN TTL, so a connection
  made from a cached list keeps at least an hour of TURN). The fetch
  moved to fetchIceServers(). Failed fetches are not cached.
- Chose caching over "fetch after pong": connect() takes rtcConfig up
  front, and creating the signaling adapter after the pong could miss
  the peer's hello (fromCallbacks subscribes when created).
- A STUN-only answer (TURN API down) is also cached for the hour. Kept
  simple; a later attempt could cache STUN-only lists for less time.
- No automated test (demo rule: no tests for the demo). Verified by
  hand with `npm start` + Playwright, three contexts on one room: the
  third page showed `status full`; over ~9 s it made 5 /ice-servers
  requests with the old code and 1 with the new. Servers stopped after.

## Final gate
npm test passed in full (bundle, cjs, node 173, chromium 173, cross 7, relay 37). Lint clean.
---
