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
