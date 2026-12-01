# ADR-002: Zero runtime dependencies and an injected `RTCPeerConnection`

**Date:** 2026-11-30

## Context

Browsers provide a global `RTCPeerConnection`. Node does not, and there
are two candidate implementations:

- `node-datachannel`: native libdatachannel, Node >= 18.
- `werift`: pure TypeScript, Node >= 22.

Browser bundles must not pull in a native Node dependency. Node users
should not be locked into one implementation.

## Decision

The main entry, `/signaling`, and `/util` import nothing at runtime.

`connect()` takes an optional `RTCPeerConnection` constructor. The
default is `globalThis.RTCPeerConnection`. When neither exists, it throws
an error that points Node users to the `/node` entry.

The `/node` subpath exports a `connect` whose default constructor is
`node-datachannel`'s W3C polyfill, and it re-exports `fromDataChannel`.
`node-datachannel` is an **optional peerDependency**, and only `/node`
imports it.

Packages used only by the demo or the tests, such as
`@substrate-system/stream`, are devDependencies unless a library module
uses them.

## Consequences

- Browser bundles stay free of Node and native code.
- Node users either install `node-datachannel` and use `/node`, or
  inject another implementation such as `werift`.
- Differences between WebRTC implementations become test surface. See
  [ADR-008](ADR-008-real-peer-testing.md).
- The build must keep `node-datachannel` out of any bundled output for
  `/node`.
