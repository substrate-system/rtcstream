# 03: Room capacity and abuse limits on the relay

**What to build:** the relay holds at most two sockets per room, and
bounds abuse from any client: a third socket is told the room is full,
and oversized messages, too-fast senders and bad room names are shut
out, each with its own application close code.

**Blocked by:** 02
**Touches:** `relay/` (Worker and Durable Object), the relay test file
from ticket 02, the relay README section (in `README.md` or
`relay/README.md`, whichever ticket 02 set up)

**Status:** ready-for-agent

Notes:

- A browser cannot read the HTTP status of a refused upgrade, so a
  third socket is accepted and then closed at once with a 4000-range
  close code meaning "room full". Ticket 05 reads this code, so export
  or document it where the demo can use the same value.
- Message size cap: well above the largest description or candidate
  message (SDP is a few KB). Oversized closes that socket with its own
  application close code.
- Per-socket message rate cap. Exceeding it closes that socket with
  its own application close code.
- Room names: limited length and character set. Decide whether a bad
  name is refused before the upgrade or accepted-then-closed; either
  way it is observable from a client.
- Exact numbers are the builder's call. Record them, and every close
  code, in the relay's README section.
- The origin allowlist stops browsers on other sites, not scripted
  clients. These caps are what bound abuse from scripted clients.

- [x] A third socket in a room that already has two is closed with the
      room-full close code, and the two existing sockets keep
      exchanging messages
- [ ] A message over the size cap closes the sending socket with the
      size close code
- [x] Sending faster than the rate cap closes the sending socket with
      the rate close code
- [x] A room name that is too long, or uses a disallowed character,
      cannot join
- [x] The relay README section lists every limit and close code
