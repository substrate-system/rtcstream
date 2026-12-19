# ADR-010: Ship a relay: generic helpers plus a Cloudflare adapter

**Date:** 2026-12-07

## Context

Two peers need a way to find each other before `connect()` can run.
Until now the repo had a relay Worker under `relay/` that served only
the demo and was not published. Its protocol (the keepalive ping,
admission by `pong`, the 4000-range close codes, the `/ice-servers`
response) lived half in the Worker and half in the demo's client
code, so an app that wanted the same setup had to copy both.

## Decision

The package ships a relay as two subpaths:

- `relay` (`src/relay/index.ts`) holds the runtime-neutral parts: the
  protocol constants (`CLOSE`, ping and pong), default limits, small
  pure checks (origin, room name, rate window, staleness), and the
  client side. The client side takes a WebSocket the app created (a
  browser `WebSocket` or a `partysocket`) and never opens one itself.
  `relaySignaling(ws)` returns a `Signaling` with the keepalive,
  admission and close-code handling added. `connectRelay(ws)` passes
  that to `connect()`. `fetchIceServers(url)` reads `/ice-servers`.
- `relay/cloudflare` (`src/relay/cloudflare.ts`) holds a
  `createRelay(options)` factory that returns a Durable Object room
  class and a Worker `fetch` handler, plus the Cloudflare TURN
  credentials route. The app exports both from its Worker.

`relay/cloudflare` imports nothing at runtime. The room is a plain
class with a `(ctx, env)` constructor, typed with local structural
types, so `@cloudflare/workers-types` does not reach the published
declarations and the module builds like any other `src` file.

One `relaySignaling` call covers one socket session. If the socket
closes or reconnects before the channel opens, the `Signaling` errors
and `connect()` rejects. The app retries with a new call.

Alternatives considered:

- Keep the relay demo-only. Every app would re-derive the protocol
  from the demo's source.
- A platform-neutral relay core with a thin Cloudflare layer. The
  design depends on Durable Object hibernation, auto-response pings
  and socket attachments, so a neutral core would be speculative.
- Extend `DurableObject` from `cloudflare:workers`. That needs a
  runtime import the CJS and DOM-typed builds cannot resolve, and it
  leaks Workers types to every consumer.
- Ship a function that opens the WebSocket too. Apps pick their own
  socket (a reconnecting one, auth headers, a URL scheme), so the
  library takes the socket instead.
- Let a reconnecting socket ride through a drop before open.
  `partysocket` queues sends while down and replays them after
  reconnecting, which would send stale SDP into a new room session.

## Consequences

- Limits, close codes, the ping text and the `/ice-servers` format are
  public API under semver.
- `src/` gains a subfolder. The build collects `src/relay/*.ts`, and
  the CJS build rewrites cross-folder relative imports to `.cjs` so
  every entry still shares one copy of each module.
- The demo becomes two example apps: `example/client` and
  `example/server`, the latter a Worker built on `createRelay`. Relay
  tests run against a test-owned fixture Worker, not the example.
- `connectRelay` is tested with a real `partysocket` client.
