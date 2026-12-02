# Demo signaling through a Cloudflare relay, and BroadcastChannel moved to its own subpath

**Status:** ready-for-agent

## Problem Statement

The demo is public, linked from GitHub Pages, and meant for anyone who
wants to try the library. Today two people (or one person with two
browsers) open the same room URL and nothing happens: both pages say
"Waiting for a second tab" forever.

The cause is the demo's signaling. The tabs find each other only
through a `BroadcastChannel`, and a `BroadcastChannel` reaches only
same-origin pages that share browser storage: the same browser and the
same profile, not incognito next to a normal window. Two Chrome
profiles, two browsers, or two machines never exchange a single signal
message, so no peer connection is ever created. A reproduction with two
Playwright pages in separate browser contexts confirmed this: zero
`BroadcastChannel` messages arrived on either page, while two pages in
one context connected over host candidates with no ICE servers at all.

Even with working signaling, the demo configures no ICE servers, so two
machines behind NAT could not find a path to each other.

Separately, `fromBroadcastChannel` is exported from `/signaling` next
to the adapters a production app would use. It only connects tabs that
share browser storage, so it is useful for tests and local experiments,
and should not sit in the same import as production code.

## Solution

The demo signals through a small Cloudflare Worker, the relay. Each
room (the URL hash) is one WebSocket room on the relay, holding at most
two tabs. Each peer connection uses Cloudflare's STUN server and
Cloudflare TURN, so two pages on any two machines on the internet can
connect, including behind NAT and strict firewalls.

The demo no longer uses `BroadcastChannel` at all. The library keeps
`fromBroadcastChannel`, but moves it to its own subpath,
`@substrate-system/rtcstream/broadcast-channel`, documented as meant
for tests. The main entry and `/signaling` never pull it in.

## User Stories

1. As a visitor to the public demo, I want to send the room link to
   someone on another machine and have our pages connect, so that I can
   see the library work over the internet.
2. As a visitor, I want the demo to connect when one of us is on a
   mobile network or behind a corporate firewall, so that a strict NAT
   does not make the demo look broken.
3. As a visitor, I want two windows in different browser profiles, or a
   normal and an incognito window, on my own machine to connect, so that
   I can try the demo alone.
4. As a visitor who opens a room that already has two tabs, I want to be
   told the room is full, so that I am not left on "waiting" forever.
5. As a visitor, I want a tab that reloads to rejoin its room and
   reconnect to the other tab, as the demo does today.
6. As a visitor, I want the page to say plainly that a relay server
   introduces the two tabs and that the data itself goes peer to peer,
   so that the description matches what happens.
7. As the maintainer, I want the relay to accept connections only from
   the demo's own origins and to cap message size and message rate, so
   that a public relay is not free infrastructure for anyone.
8. As the maintainer, I want the Cloudflare TURN key to stay on the
   server, so that it never ships to browsers.
9. As the maintainer, I want one command that runs the relay and the
   Vite dev server together, so that the demo works locally the same way
   it works in production.
10. As a library user, I want production imports (`.` and
    `/signaling`) to never include the `BroadcastChannel` adapter, so
    that test-only code stays out of my app.
11. As a library user writing tests, I want to import
    `fromBroadcastChannel` from `/broadcast-channel` with the same
    signature and options as before.

## Implementation Decisions

### Library: `/broadcast-channel` subpath

- A new top-level module becomes the subpath
  `@substrate-system/rtcstream/broadcast-channel`. It exports
  `fromBroadcastChannel(bc, opts?)` with the same signature, the same
  shared adapter options (`encode`, `decode`, `filter`), and the same
  behavior as today.
- `/signaling` no longer exports `fromBroadcastChannel`. Its private
  structured-clone callbacks helper stays private and is used only by
  `fromMessagePort`. The new module builds its own callbacks on the
  public `fromCallbacks`, so `/signaling` gains no export.
- No other `src` module may import the new module. The existing `./*`
  export map and the one-file-per-subpath build cover the new subpath,
  so the package manifest does not change. The CJS build gets the
  sibling `.cjs` automatically.
- The module's doc comment says it is meant for tests and same-profile
  experiments, and names the reach limits (same origin, same browser
  storage).
- The package is at `0.0.0` and unpublished, so this move needs no
  major version bump.
- README: the opening example switches to `fromWebSocket` with a relay
  URL. The `fromBroadcastChannel` section moves under its own subpath
  heading that states the test-only purpose and the reach limits.
- Docs: the architecture module table, the glossary entries for
  "Signaling adapter" and "Room", and ADR-005 (which lists the adapters
  `/signaling` ships) are updated. ADR-005 gets a dated note that the
  adapter moved to its own subpath, and why. The ADR index is updated
  if that note is written as a new ADR instead.

### Relay Worker

- A Cloudflare Worker with one Durable Object class. Each room is one
  Durable Object instance, addressed by name from the room in the
  request path. It uses the WebSocket Hibernation API, so idle rooms
  cost nothing.
- It lives in its own directory outside `src/`, with its own Wrangler
  config and its own TypeScript config, so Workers types never reach
  the library's type check and the relay is never part of the
  published package. Wrangler and the Workers types are dev
  dependencies. The library keeps zero runtime dependencies (ADR-002).
- Protocol: a WebSocket upgrade on a room path joins that room. Every
  text message from one socket is forwarded unchanged to the other
  socket in the room, never echoed to the sender. The relay does not
  parse, rewrite, or add signal messages. It is transparent, like the
  `ws` relay in the cross-runtime test, so the demo uses the stock
  `fromWebSocket` adapter with JSON encoding.
- Room capacity is two. A third socket is accepted and then closed at
  once with an application close code (4000 range) that means "room
  full". A browser cannot read the HTTP status of a refused upgrade,
  which is why the relay accepts first and then closes.
- When a socket closes, it leaves the room, and the slot is free.
- Limits:
  - Origin allowlist from Worker configuration: the GitHub Pages origin
    and the local dev origins. A request from any other origin is
    refused before the upgrade.
  - A maximum message size well above the largest description or
    candidate message (SDP is a few KB). An oversized message closes
    that socket with an application close code.
  - A per-socket message rate cap. Exceeding it closes that socket with
    an application close code.
  - Room names are limited in length and character set.
  - Exact numbers are the builder's call. Record them in the relay's
    README section.
- ICE servers: an HTTP endpoint on the same Worker returns the list of
  ICE servers to use, as an `RTCIceServer[]`-shaped JSON body, with
  CORS limited to the allowed origins.
  - It always includes Cloudflare STUN (`stun:stun.cloudflare.com:3478`).
  - When the TURN key id and API token are configured as Worker
    secrets, it asks Cloudflare's TURN credentials API for short-lived
    credentials and includes the TURN entries it returns. The key and
    token never leave the Worker.
  - When no TURN secrets are configured (local dev, tests), it returns
    STUN only.
  - Credential lifetime is the builder's call: long enough for a demo
    session, short enough that a leaked credential is of little use.
- Deployment is a package script that runs `wrangler deploy` for the
  relay. Secrets are set with Wrangler.

### Demo

- The demo stops using `BroadcastChannel` entirely.
- The relay base URL comes from a Vite environment variable. Local dev
  defaults to the local Wrangler address. The GitHub Pages workflow
  sets the deployed relay URL from a repository variable.
- Each attempt in the existing `run()` loop:
  1. fetches the ICE server list from the relay,
  2. opens a new WebSocket to the room's path (this replaces the
     per-attempt `BroadcastChannel`, for the same reason: no stale
     signaling from an old connection),
  3. calls `connect()` with `fromWebSocket` on that socket, the ICE
     servers in the RTC configuration, and the attempt's abort signal,
  4. closes the socket when the attempt ends.
- The demo's restart watcher (a `hello` with a new nonce before open
  aborts the attempt) stays. A reloaded tab gets a new socket and a new
  nonce, exactly as before.
- The demo's loopback rewrite (a `127.0.0.1` copy of each `.local`
  candidate) stays, because two profiles on one machine still need it
  when the machine cannot resolve its own mDNS names. Across machines
  the copy only adds a candidate pair that fails. Its comment is
  updated: the reason is no longer "BroadcastChannel only reaches this
  browser".
- Status gains a `full` state. When the socket closes with the
  room-full code, the page shows that the room is full and suggests
  another hash. It retries after the existing retry delay, so a tab
  that reloads, and whose old socket has not left the room yet, still
  gets back in.
- When the relay cannot be reached, or the ICE server fetch fails, the
  page shows the error and retries, as other pre-open errors do today.
- Page copy: the description says a relay server introduces the two
  pages, and chat and files then go directly between them over WebRTC
  (through TURN only when no direct path exists). The waiting text
  invites opening the link in another browser or on another device.
- `npm start` runs the relay (Wrangler dev) and Vite together, and
  stops both when it exits.

### Relationship to the simple-example spec

`.scratch/simple-example/spec.md` is not implemented yet. Its Demo
section (a `join()` loop built on `BroadcastChannel`) is replaced by
this spec: the demo's signaling is the relay. Its other decisions
(`PeerRestartError`, the `/files` module) are unaffected. Its decision
that `fromBroadcastChannel` adds loopback candidates by default still
applies, to the adapter in its new subpath. Whichever spec is
implemented second reconciles the demo with the first.

## Testing Decisions

- Good tests here exercise only the public surface and real peers
  (ADR-008): they assert on connections opening, messages arriving, and
  close codes, never on relay internals or Durable Object state. No
  sleeps; wait on events and promises.
- Seam 1, the package surface, for the subpath move:
  - The existing `BroadcastChannel` adapter tests import
    `fromBroadcastChannel` from the new subpath and otherwise stay the
    same. They keep running in every suite.
  - The existing bundle check (which already fails if the main entry
    pulls in `node-datachannel`) also fails if bundling the main entry
    or `/signaling` pulls in the `BroadcastChannel` module. This is how
    "stays out of production code" is enforced.
  - The CJS check covers the new subpath.
- Seam 2, the relay Worker, run in Cloudflare's local simulator
  (Miniflare, which ships with Wrangler), in a new test runner modeled
  on the cross-runtime runner: start the relay, run the checks, shut
  the relay down in `finally`, and pipe TAP through the strict TAP
  check.
  - Two Node peers (`connect` from `/node`, `fromWebSocket` on Node's
    global `WebSocket`) join one room through the relay, open, and
    exchange a message.
  - Two rooms are isolated: traffic in one does not reach the other.
  - A third socket in a full room is closed with the room-full code.
  - A disallowed origin is refused.
  - The ICE server endpoint returns STUN only when no TURN secrets are
    set. With secrets set and Cloudflare's credentials API stubbed
    through the simulator's outbound fetch hook, it returns the STUN
    entry plus the stubbed TURN entries.
  - The new runner is added to `npm test` and to CI.
- Seam 3, the demo: no automated tests, per the project's demo rule.
  The manual check drives a local relay and Vite with Playwright and
  opens the room in two separate browser contexts (separate storage,
  like two profiles). Both must reach the open status and exchange a
  chat message. Also check a third context gets the room-full status,
  and a reloaded page reconnects.
- After deploying, check once by hand that two different machines on
  different networks connect, and that the ICE server list in
  production includes TURN.

## Out of Scope

- Deploying the relay from CI. Deployment is a manual script for now,
  because CI would need a Cloudflare API token secret.
- Moving the demo itself off GitHub Pages.
- Rooms with more than two peers, or any multi-peer routing in the
  library.
- Authentication or accounts on the relay.
- A relay or ICE-server helper in the library's public API. The relay
  serves the demo only.
- Changes to `connect()`, the signal message format, or the `hello`
  tie-break.

## Further Notes

- The root cause was confirmed by experiment, not inferred: in
  Playwright, two pages in one browser context connected with
  `iceServers: []`, and two pages in separate contexts received no
  `BroadcastChannel` messages at all.
- STUN alone is not enough for "any two machines": peers behind
  symmetric NAT or restrictive firewalls need TURN. Cloudflare TURN's
  free tier covers 1,000 GB of relayed traffic a month.
- The origin allowlist stops browsers on other sites, not scripted
  clients, which can send any `Origin` header. The rate and size caps
  and short TURN credential lifetimes are what bound abuse from those.
