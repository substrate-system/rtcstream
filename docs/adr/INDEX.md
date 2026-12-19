# Architecture Decision Records

Cross-cutting decisions for `@substrate-system/rtcstream`: the rationale,
the alternatives, and the consequences. Current runtime facts live in
[`docs/architecture/`](../architecture/INDEX.md). Canonical terms live in
[`docs/GLOSSARY.md`](../GLOSSARY.md).

The source for the initial set is the feature spec,
[`.scratch/rtcstream/spec.md`](../../.scratch/rtcstream/spec.md).

| # | Decision | Date |
|---|----------|------|
| [ADR-001](ADR-001-web-streams-message-semantics.md) | Expose a data channel as a web stream pair with message semantics | 2026-11-30 |
| [ADR-002](ADR-002-zero-deps-injected-peer-connection.md) | Zero runtime dependencies and an injected `RTCPeerConnection` | 2026-11-30 |
| [ADR-003](ADR-003-perfect-negotiation-prenegotiated-channel.md) | Perfect negotiation over a pre-negotiated channel with trickle ICE | 2026-11-30 |
| [ADR-004](ADR-004-nonce-role-selection.md) | Choose the polite peer with an acknowledged nonce tie-break (partly superseded by ADR-009) | 2026-11-30 |
| [ADR-005](ADR-005-signaling-as-stream-pair.md) | Model signaling as a caller-owned stream pair of plain messages | 2026-11-30 |
| [ADR-006](ADR-006-flow-control.md) | Send backpressure from `bufferedAmount`, optional receive cap | 2026-11-30 |
| [ADR-007](ADR-007-websocketstream-lifecycle.md) | Lifecycle follows `WebSocketStream`; `connect()` owns the peer connection | 2026-11-30 |
| [ADR-008](ADR-008-real-peer-testing.md) | Test real WebRTC peers through the public API | 2026-11-30 |
| [ADR-009](ADR-009-peer-restart-before-open.md) | Reject `connect()` when the peer restarts before open | 2026-12-02 |
| [ADR-010](ADR-010-ship-a-relay.md) | Ship a relay: generic helpers plus a Cloudflare adapter | 2026-12-07 |
