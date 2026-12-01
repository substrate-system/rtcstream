# ADR-008: Test real WebRTC peers through the public API

**Date:** 2026-11-30

## Context

Mocked WebRTC hides the behavior this library exists to handle: engine
differences in `binaryType`, buffering, message size limits, close
events, and negotiation timing. The library also runs on two runtimes
([ADR-002](ADR-002-zero-deps-injected-peer-connection.md)).

## Decision

- Tests use only the public surface: `connect`, `fromDataChannel`, the
  signaling adapters, and `chunk`. No assertions on internal state,
  listener counts, or negotiation internals.
- Tests use real peers, not mocks. The main suite joins two `connect()`
  calls with `pair()` signaling in one process.
- One shared tapzero suite runs in browsers through tapout (Chromium and
  Firefox in CI, WebKit locally) and in Node through the `/node` entry.
- A cross-runtime test connects a Node peer and a browser peer through a
  `ws` relay. It is part of `npm test`.
- `chunk(size)` gets property-style checks.
- Tests assert on error types and observable behavior, not error text.
  They wait on conditions, never on fixed sleeps.

## Consequences

- Tests catch real engine and runtime differences.
- CI needs headless browsers (under `xvfb`) and the native
  `node-datachannel` build.
- Real ICE on loopback is slower than mocks and can time out on
  constrained CI runners.
