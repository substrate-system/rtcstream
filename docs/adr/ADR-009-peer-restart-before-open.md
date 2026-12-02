# ADR-009: Reject `connect()` when the peer restarts before open

**Date:** 2026-12-02

## Context

[ADR-004][adr-004] settles roles with a nonce tie-break and then ignores
every `hello`. When the other peer restarts after roles settle but
before the data channel opens (for example, its tab reloads), the
restarted peer sends a fresh `hello` with a new nonce, and starts a new
tie-break that never completes. The surviving `connect()` keeps waiting
for the old peer, which is gone. Each app had to watch signaling for a
new nonce itself and abort the attempt.

## Decision

After the tie-break settles roles, and until the data channel opens, a
`hello` whose nonce differs from the settled remote nonce means the
other peer restarted. `connect()` rejects with an `Error` whose `name`
is `PeerRestartError`. It closes its peer connection and releases the
signaling locks, the same cleanup as an abort before open.

- A `hello` that repeats the settled remote nonce (for example, a reply
  that carries an `ack`) is still ignored.
- After open, every `hello` is still ignored. An open connection ends
  only when the channel closes or fails.
- When the caller passes `polite`, no tie-break runs, no `hello` is
  written, and no restart is detected.
- The error is a plain `Error` with its `name` set, like
  `PeerConnectionLimitError`. No class or type is exported.

Alternatives considered:

- Restart the tie-break inside `connect()`, reusing the call. This
  makes one `connect()` span two remote peers, and the caller cannot
  tell that the peer changed. A connection stays single-use.
- Leave detection to the app. Every app that reconnects needs the same
  watcher, and it must read signaling that `connect()` holds locked.
- Treat a new nonce after open as a restart too. An open connection
  already ends through the channel closing or failing, and a stray
  `hello` must not tear down a working channel.

## Consequences

- The caller's loop calls `connect()` again after `PeerRestartError`,
  and the new attempt's `hello` completes a tie-break with the new peer.
- Three or more peers sharing one signaling room can keep restarting
  each other. Apps break that cycle with a random delay before retrying.
- This supersedes the part of ADR-004 that ignores every `hello` after
  roles settle, for the window before open.

[adr-004]: ADR-004-nonce-role-selection.md
