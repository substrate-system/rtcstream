# ADR-004: Choose the polite peer with an acknowledged nonce tie-break

**Date:** 2026-11-30

## Context

Perfect negotiation ([ADR-003][adr-003]) needs one polite and one
impolite peer. Two identical tabs have no prior
knowledge of which one should be polite. Some apps do know, and should
not pay for a tie-break.

A peer that starts first may send its tie-break message before the
remote peer is listening. On `BroadcastChannel`, a tab that opens later
never sees messages posted before it opened. With a send-once exchange,
the late peer learns nothing and waits forever.

## Decision

If the caller passes `polite`, use it and send no tie-break messages.

Otherwise each peer holds a random nonce and exchanges
`{type: 'hello', nonce, ack?}`, where `ack` is the remote nonce the
sender has seen:

- On start, send a `hello` with no `ack`.
- On a `hello` with an equal nonce, pick a new nonce and send a `hello`
  with no `ack`.
- On a `hello` with a different nonce, settle roles (lower nonce is
  polite). If its `ack` is not our current nonce, reply with
  `{type: 'hello', nonce, ack: remoteNonce}` first.
- After roles are settled, ignore every `hello`. *Superseded by
  [ADR-009][adr-009] for the window before the channel opens: a `hello`
  with a new nonce there rejects `connect()` with `PeerRestartError`.*

The step-by-step protocol and worked cases are in the
[spec](../../.scratch/rtcstream/spec.md) under "Nonce tie-break".

Alternatives considered:

- Reply once to each new remote nonce, with no `ack` field. This keeps
  the message shape unchanged, but it costs an extra message when one
  peer joins late, and a peer cannot tell whether the remote has heard
  it.
- Resend `hello` on a timer until a reply arrives. This needs timers
  and tuning, and it is unnecessary when the late peer's own `hello`
  always reaches the early peer.

## Consequences

- Symmetric code, such as two identical tabs, connects regardless of
  which peer starts first.
- Automatic role selection costs three or four signaling messages
  before negotiation starts.
- The protocol relies on the transport requirements in
  [ADR-005](ADR-005-signaling-as-stream-pair.md): ordered delivery, and
  adapters that listen as soon as they are created.
- A peer that restarts mid-connection is ignored until the surviving
  peer calls `connect()` again. Its fresh, unacknowledged `hello` then
  completes the exchange. Automatic reconnection stays with the caller.
  A peer that restarts before open makes the surviving `connect()`
  reject ([ADR-009][adr-009]).

[adr-003]: ADR-003-perfect-negotiation-prenegotiated-channel.md
[adr-009]: ADR-009-peer-restart-before-open.md
