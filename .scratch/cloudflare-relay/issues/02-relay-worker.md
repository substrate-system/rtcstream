# 02: Relay Worker that forwards messages between two sockets in a room

**What to build:** a Cloudflare Worker, the relay, where a WebSocket
upgrade on a room path joins that room, and every text message from
one socket is forwarded unchanged to the other socket in the room
(never echoed to the sender). Two peers using the stock
`fromWebSocket` adapter with JSON encoding can connect through it.
Only allowed origins may connect. A new test runner exercises the
relay in Miniflare, and is part of `npm test` and CI. A package script
deploys it.

**Blocked by:** None (can start immediately)
**Touches:** `relay/` (new: Worker, Durable Object class, Wrangler
config, its own tsconfig), new relay test runner and test file under
`test/` (modeled on `test/cross/run.mjs`), `package.json` (dev deps
`wrangler` and Workers types, `test:relay` script added to `test`,
`deploy:relay` script), `.github/workflows/nodejs.yml` (only if
`npm test` does not already cover it), `AGENTS.md` (a short section on
the relay runner)

**Status:** ready-for-agent

Notes:

- One Durable Object per room, addressed by name from the room in the
  request path. Use the WebSocket Hibernation API, so idle rooms cost
  nothing.
- The relay is transparent like the `ws` relay in the cross-runtime
  test: it does not parse, rewrite or add signal messages.
- When a socket closes it leaves the room and its slot is free.
- Origin allowlist comes from Worker configuration: the GitHub Pages
  origin and the local dev origins. Any other origin is refused before
  the upgrade. It lives here, not in ticket 03, because ticket 04's
  CORS reuses it.
- Keep Workers types out of the library's type check: the relay has
  its own tsconfig, and the root tsconfig must not include `relay/`.
  The relay is never part of the published package (`files` is
  `./dist/*`). The library keeps zero runtime dependencies (ADR-002).
- Lint runs over `./**/*.ts`. The relay code must pass the existing
  lint config. Do not change ESLint settings.
- The runner starts the relay, runs the checks, shuts the relay down
  in `finally`, and pipes TAP through `test/tap-strict.mjs`. No sleeps;
  wait on events and promises. Assert on public behavior (connections
  opening, messages arriving, close codes), never on Durable Object
  state (ADR-008).
- Room-full, size, rate and room-name limits are ticket 03.

- [x] Two Node peers (`connect` from `/node`, `fromWebSocket` on
      Node's global `WebSocket`) join one room through the relay,
      reach open, and exchange a message
- [x] Two rooms are isolated: a message sent in one room never arrives
      in the other
- [x] A sender does not receive its own message back
- [x] An upgrade request from a disallowed origin is refused
- [x] After a socket leaves a room, a new socket can join and exchange
      messages with the one that stayed
- [x] `npm test` runs the relay runner, and it fails when a check
      fails (strict TAP)
