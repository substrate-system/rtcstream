# 05: Demo signals through the relay

**What to build:** two people on different browsers, profiles or
machines open the same demo room URL and their pages connect. The demo
no longer uses `BroadcastChannel`. Each attempt gets ICE servers from
the relay and signals over a WebSocket to the room. A room that already
has two tabs shows a "room full" status. `npm start` runs the relay and
Vite together.

**Blocked by:** 02, 03, 04
**Touches:** `example/index.ts` (`run()` loop, `loopback()` comment),
`example/components.ts` (`Status` gains `full`, `StatusLine` copy),
`example/index.html` or page copy in `example/index.ts`,
`package.json` (`start` script), `.github/workflows/gh-pages.yml`
(relay URL from a repository variable), `vite.config.js` (only if env
handling needs it), `README.md` ("Demo" and "Develop" sections),
`docs/GLOSSARY.md` ("Room")

**Status:** ready-for-agent

Notes:

- The relay base URL comes from a Vite env variable. Local dev
  defaults to the local Wrangler address. The Pages workflow sets it
  from a repository variable for `build-example`.
- Each attempt in `run()`:
  1. fetches the ICE server list from the relay,
  2. opens a new WebSocket to the room's path (replacing the
     per-attempt `BroadcastChannel`, for the same reason: no stale
     signaling from an old connection),
  3. calls `connect()` with `fromWebSocket` on that socket, the ICE
     servers in the RTC configuration, and the attempt's abort signal,
  4. closes the socket when the attempt ends.
- Keep the restart watcher (a `hello` with a new nonce before open
  aborts the attempt).
- Keep the `loopback()` rewrite; update its comment. The reason is now
  that two profiles on one machine may not resolve their own mDNS
  names; across machines the copy only adds a candidate pair that
  fails.
- When the socket closes with ticket 03's room-full code, show that the
  room is full and suggest another hash, then retry after `RETRY_MS`,
  so a reloaded tab whose old socket has not left yet still gets back
  in.
- When the relay is unreachable or the ICE fetch fails, show the error
  and retry, like other pre-open errors.
- Copy: a relay server introduces the two pages; chat and files then go
  directly between them over WebRTC (through TURN only when no direct
  path exists). The waiting text invites opening the link in another
  browser or on another device.
- `npm start` runs `wrangler dev` for the relay and Vite together, and
  stops both when it exits. Clean up both processes after manual
  checks.
- `.scratch/simple-example/spec.md` is not implemented. Its Demo
  section (a `join()` loop on `BroadcastChannel`) is replaced by this
  ticket. Whichever of the two lands second reconciles the demo with
  the first.
- No automated tests cover the demo. The criteria below are the manual
  Playwright check from `AGENTS.md` ("Demo"), but with separate browser
  contexts instead of one context, against a local relay and Vite.

- [ ] Two pages in separate Playwright browser contexts on the same
      room both reach the open status and exchange a chat message
- [ ] A page in a third context on that room shows the room-full status
- [ ] Reloading one of the two pages reconnects it to the other
- [ ] With the relay stopped, the page shows an error and keeps
      retrying; once the relay is back, the pages connect
- [ ] `npm start` brings up the relay and Vite, and exiting it stops
      both
- [ ] The example contains no reference to `BroadcastChannel` or
      `fromBroadcastChannel`
