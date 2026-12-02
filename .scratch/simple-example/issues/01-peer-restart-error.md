# 01: `connect()` rejects with `PeerRestartError` when the peer restarts before open

**What to build:** when the other peer restarts (for example, its tab
reloads) after the nonce tie-break has settled roles but before the
data channel opens, `connect()` stops waiting for the old peer and
rejects with an error named `PeerRestartError`. The app can then call
`connect()` again. An open connection is not affected: after open,
every `hello` is still ignored.

**Blocked by:** None (can start immediately)
**Touches:** `src/index.ts` (`connect()`, the tie-break helper near
`randomNonce()`, the error built like `PeerConnectionLimitError`),
`test/roles.ts`, `test/helpers.ts` (`tap()`, `signalingPair()`),
`README.md` (`connect()` errors section, next to
`PeerConnectionLimitError`), `docs/adr/` (new ADR-009,
`ADR-004-nonce-role-selection.md`, `INDEX.md`), `docs/GLOSSARY.md`
("Signaling and negotiation": "Peer restart")

**Status:** done

Notes:

- Spec: `.scratch/simple-example/spec.md`, "`connect()`: peer restart".
- A peer restart is a `hello` whose nonce differs from the settled
  remote nonce, arriving after roles settle and before the channel
  opens. `connect()` rejects, closes its peer connection and releases
  the signaling locks: the same cleanup as an abort before open (see
  the per-phase `onAbort` in AGENTS.md "Lifecycle").
- A `hello` repeating the settled remote nonce (for example, one
  carrying an `ack`) is still ignored.
- With an explicit `polite`, no tie-break runs, no `hello` is written,
  and no restart is detected.
- `PeerConnectionLimitError` is a plain `Error` with its `name` set and
  no exported class or type. Make `PeerRestartError` the same way.
- Write ADR-009 for the restart rule. In ADR-004, mark the part that
  says every `hello` after roles settle is ignored as superseded by
  ADR-009 (for the window before open). Add ADR-009 to the index.
- Use `tap()` to inject a `hello` into one side's readable. Wait on
  promises, never sleep.

- [x] Injecting a `hello` with a new nonce after roles settle and
      before open makes `connect()` reject with an error whose `name`
      is `PeerRestartError`
- [x] After that rejection, the rejecting side's peer connection is
      closed
- [x] Injecting a `hello` that repeats the settled remote nonce before
      open does not reject, and both sides open
- [x] With explicit `polite` on both sides, an injected `hello` does
      not reject, and both sides open
- [x] The existing test "a hello after open gets no reply" still passes
- [x] The README documents `PeerRestartError` with an example that
      type-checks against the source
- [x] ADR-009 exists and is in the index, ADR-004 points to it, and the
      glossary has "Peer restart"
