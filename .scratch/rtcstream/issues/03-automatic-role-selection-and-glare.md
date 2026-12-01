# 03: Automatic role selection and glare

**What to build:** When `polite` is omitted, two peers running
identical code still connect, including when one peer starts after the
other's first `hello` was sent and lost. Implement the acknowledged
nonce tie-break from the spec's "Nonce tie-break" section
(ADR-004):

- On start, send `{type: 'hello', nonce}` with no `ack`.
- On a `hello` with an equal nonce, pick a new nonce and send a plain
  `hello`.
- On a `hello` with a different nonce, settle roles (lower nonce is
  polite). If its `ack` is not our current nonce, first reply with
  `{type: 'hello', nonce, ack: remoteNonce}`.
- After roles are settled, ignore every `hello`.
- Start negotiating only after roles are settled.

An explicit `polite` skips this exchange entirely.

`pair()` queues messages until they are read, so it never loses a
`hello` on its own. To simulate a late join, tests wrap the signaling
writable to drop a chosen message.

Perfect negotiation must also handle glare: both peers creating offers
at the same moment still converge on one open channel.

**Blocked by:** 02
**Touches:** `src/index.ts` (`connect` role selection);
`src/signaling.ts` (`hello` message type with optional `ack`);
`test/index.ts`.

**Status:** ready-for-agent

- [ ] Two `connect()` calls joined by `pair()` with `polite` omitted on
      both sides resolve, and data round-trips both ways.
- [ ] Exactly one of the two resolved peers ended up polite (observable
      through a successful connection when both start simultaneously;
      do not assert on internal role state).
- [ ] An equal-nonce tie is re-rolled and the peers still connect (use
      a signaling wrapper in the test that rewrites the first `hello`
      from each side to the same nonce).
- [x] Glare: both peers start `connect()` in the same tick and both
      resolve, with `polite` omitted and with explicit opposite roles.
- [x] With an explicit `polite` on both sides, no `hello` message is
      written to signaling (observed by wrapping the signaling
      writable in the test).
- [x] Late join: a signaling wrapper drops the first `hello` written
      by one peer, and both `connect()` calls still resolve and
      round-trip data. Run it once dropping each peer's first `hello`.
- [x] Bounded exchange: with distinct nonces, each peer writes at most
      two `hello` messages, in both the simultaneous and late-join
      cases (observed by wrapping each signaling writable).
- [x] A `hello` injected into a peer's signaling readable after the
      connection is open gets no `hello` written in reply, and the
      connection stays open and keeps round-tripping data.
