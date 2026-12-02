# 05: Demo: a recursive `join()` on the library's restart error and file module

**What to build:** a developer who opens the demo to learn rtcstream
finds a short `join()` function around a single `connect()` call, and
file transfer done with `sendFile` and `receiveFiles()`. The page looks
and behaves as it does today: chat, files in both directions, a
reloaded tab reconnecting, and a third tab seeing a full room.

**Blocked by:** 01, 03
**Touches:** `example/index.ts` (`run()` becomes `join()`, `relayFilter`,
`receive`/`onFrame`, `sendChat`, `sendFile`/`writeFile`), delete
`example/protocol.ts`, `AGENTS.md` ("Demo (`example/`)")

**Status:** ready-for-agent

Notes:

- Spec: `.scratch/simple-example/spec.md`, "Demo". That section
  predates the relay (`.scratch/cloudflare-relay/`, done) and assumes
  `BroadcastChannel`. Keep the relay: this ticket replaces the spec's
  per-attempt `BroadcastChannel` with the existing per-attempt relay
  socket.
- `join()` is recursive, not a `for(;;)` loop. Each call: gets the ICE
  servers (keep the one-hour cache), opens a new WebSocket to the room,
  starts the keepalive ping, and calls `connect()` with `fromWebSocket`,
  the ICE servers and the attempt's abort signal. When the attempt
  ends (opened then closed, rejected, or aborted), it clears the ping,
  closes the socket, and schedules the next `join()` with `setTimeout`,
  unless the page is leaving.
- Backoff: after a `PeerRestartError` or a closed connection, a random
  delay of up to about 1 s (breaks the three-tab restart cycle); after
  a room-full close, about 2 s with the `full` status; after any other
  error, show it and wait about 2 s. A bad-room close shows its message
  and stops.
- Remove the restart watcher: `connect()` now rejects with
  `PeerRestartError` (ticket 01). The signaling `filter` still drops
  the relay's `pong` and marks the socket as admitted.
- Keep the demo's `loopback()`. The spec removes it, but it assumed
  `fromBroadcastChannel`'s new default (ticket 02), which the relay
  demo does not use.
- Chat messages become plain strings. Receiving is one pass over
  `conn.readable.pipeThrough(receiveFiles())` in blob mode, which adds
  chat entries and updates file entries from file events. Sending a
  file calls `sendFile` with the shared writer and an `onProgress` that
  updates the entry; a rejected send marks the entry failed.
- The Preact UI, components, styles and lifecycle handlers
  (`pagehide`, `pageshow`, `hashchange`, HMR dispose) do not change.
- No automated tests cover the demo. Check it with `npm start`
  (`BROWSER=none`) and Playwright pages in separate browser contexts,
  as described in AGENTS.md "Demo". Stop the relay and Vite afterwards.

- [ ] Two pages in separate browser contexts on one room reach the open
      status and exchange chat messages
- [ ] A file sent in each direction arrives, shows progress, and opens
      as a download link
- [ ] Reloading one page reconnects it to the other
- [ ] A page in a third context shows the room-full status, and the two
      connected pages stay connected
- [ ] `example/protocol.ts` is gone, the example has no restart watcher
      and no `for(;;)` loop, and `npx tsc` and the example build pass
- [ ] AGENTS.md "Demo" no longer mentions the protocol module, and
      describes `join()` and the file module
