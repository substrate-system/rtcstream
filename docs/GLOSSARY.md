# Glossary

Canonical vocabulary for `@substrate-system/rtcstream`. One entry per
term. Mechanics live in the [ADRs](adr/INDEX.md) and the
[architecture inventory](architecture/INDEX.md).

## Library

- **Connection** -- The object returned by `fromDataChannel` and
  `connect`: `readable`, `writable`, `closed`, `close()`, `channel`, and
  (for `connect()`) `pc`. Its shape copies `WebSocketStream`.
- **Message semantics** -- One write is one `send()`, and one received
  message is one chunk on the readable. Message boundaries are
  preserved, and bytes are never coalesced or split by the library.
- **Send backpressure** -- The writable waits while the channel's
  `bufferedAmount` plus the next chunk is above `highWaterMark`.
- **Receive queue** -- Incoming messages that the readable has not yet
  delivered. Unbounded unless `maxQueued` is set.
- **File transfer** -- One `Blob` or `File` sent by `sendFile` from
  the `/files` subpath: a start control message, binary frames tagged
  with a transfer id, then an end (or abort) control message. Transfer
  ids are unique per writer, so transfers through one writer can
  interleave with each other and with app messages.
- **File event** -- An object that `receiveFiles()` emits for a file
  transfer, next to the app messages it passes through: `file` (a
  transfer started), `progress`, `complete` (with the `Blob`), or
  `error` (the file will not finish).

## Signaling and negotiation

- **Signaling** -- The out-of-band exchange of signal messages that
  sets up and maintains a peer connection.
- **Signaling pair** -- A `{readable, writable}` pair of signal messages
  that carries traffic for exactly one remote peer. The caller owns it.
- **Signal message** -- A plain, JSON-serializable object discriminated
  on `type`: `hello`, `description`, or `candidate`.
- **Signaling adapter** -- A function that turns a transport
  (WebSocket, MessagePort, callbacks) into a signaling pair. They live
  in `/signaling`, and `pair()` is the in-memory adapter. The
  BroadcastChannel adapter lives in its own subpath,
  `/broadcast-channel`, because it only reaches pages that share browser
  storage, so it is meant for tests.
- **Perfect negotiation** -- The W3C/MDN negotiation pattern that
  `connect()` uses. One peer is polite and one is impolite, so offer
  collisions resolve without coordination.
- **Polite peer** -- In perfect negotiation, the peer that rolls back
  its own offer when the two offers collide. The other peer is the
  **impolite peer**.
- **Glare** -- Both peers sending an offer at the same time.
- **Nonce tie-break** -- Automatic role selection. Each peer sends a
  `hello` with a random nonce, and the lower nonce is polite. A peer
  replies to any `hello` that does not acknowledge its own nonce, so a
  peer that starts late still learns the other's nonce.
- **Ack** -- The `ack` field of a `hello`: the remote nonce the sender
  has seen.
- **Loopback candidate** -- A copy of an ICE candidate whose mDNS
  `.local` host is replaced by `127.0.0.1`, for a peer on the same
  machine that cannot resolve its own mDNS name. `fromBroadcastChannel`
  adds one after each `.local` candidate it reads, unless `loopback` is
  false.
- **Peer restart** -- The other peer starting over (for example, its
  tab reloads) after the nonce tie-break settled roles and before the
  channel opened. It shows as a `hello` with a new nonce, and
  `connect()` rejects with `PeerRestartError`.
- **Pre-negotiated channel** -- A data channel that both peers create
  with `negotiated: true` and an agreed `id`, instead of one peer
  receiving it through `ondatachannel`.

## Demo

- **Room** -- In the demo, the name taken from the URL hash. Each room
  is one WebSocket room on the relay (one Durable Object), and holds
  two pages.
