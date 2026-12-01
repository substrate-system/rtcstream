# 03: Automatic role selection and glare

**What to build:** When `polite` is omitted, two peers running
identical code still connect. Before negotiating, each peer sends
`{type: 'hello', nonce}` with a random number over signaling. The peer
with the lower nonce is polite. If the nonces are equal, both re-roll
and send again. An explicit `polite` skips this exchange entirely.

Perfect negotiation must also handle glare: both peers creating offers
at the same moment still converge on one open channel.

**Blocked by:** 02
**Touches:** `src/index.ts` (`connect` role selection);
`src/signaling.ts` (`hello` message type, if not already present);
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
- [ ] Glare: both peers start `connect()` in the same tick and both
      resolve, with `polite` omitted and with explicit opposite roles.
- [ ] With an explicit `polite` on both sides, no `hello` message is
      written to signaling (observed by wrapping the signaling
      writable in the test).
