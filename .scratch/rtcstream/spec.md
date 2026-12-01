# Spec: rtcstream -- WebRTC data channels as web streams

**Status:** ready-for-agent

## Problem Statement

Setting up a WebRTC data connection takes a lot of event-driven
code. The developer has to create an `RTCPeerConnection`, exchange offers,
answers and ICE candidates over some out-of-band signaling transport,
handle offer collisions, wait for the channel to open, and then deal with
an `onmessage` callback API that has no backpressure story on the send
side unless they hand-roll `bufferedAmount` polling. The result does not
compose with the rest of the platform: it cannot be piped, transformed, or
consumed with standard stream tooling, and the same code does not run in
Node without reworking it around a polyfill.

The repository is currently an unmodified package template. All template
content (source, example, tests, README) is to be replaced.

## Solution

A small, zero-dependency library, published as
`@substrate-system/rtcstream`, that turns a WebRTC data channel into a
pair of standard web streams.

There are two layers:

- A low-level function that wraps an existing `RTCDataChannel` and
  returns a `ReadableStream` of incoming messages and a `WritableStream`
  for outgoing messages, with correct send backpressure and lifecycle
  handling.
- A high-level `connect()` function that takes everything needed to
  establish a connection (signaling streams, ICE configuration, channel
  options, optional politeness, optional abort signal), performs perfect
  negotiation, and resolves to the same stream pair once the channel is
  open.

Signaling is itself modelled as a stream pair. The library ships adapters
that turn common transports (BroadcastChannel, WebSocket, MessagePort,
plain callbacks, in-memory) into signaling stream pairs, so most callers
never touch the signaling protocol directly.

It works in browsers using the global `RTCPeerConnection`, and in Node
via an injected implementation. A dedicated Node entry point comes
pre-wired with `node-datachannel`.

The demo page is a two-tab chat and file-transfer app over
BroadcastChannel signaling, using `@substrate-system/stream` to process
the incoming stream.

## User Stories

1. As a web developer, I want to call one function with my signaling
   transport and get back a readable and writable stream, so that I can
   use a peer-to-peer data connection without learning the WebRTC
   negotiation dance.
2. As a web developer, I want to wrap an `RTCDataChannel` I already
   created, so that I can use stream APIs on connections managed by other
   code (for example one that also carries media).
3. As a developer, I want `writable.getWriter().write()` to wait when
   the channel's send buffer is full, so that sending a large file does
   not exhaust memory or make the browser close the channel.
4. As a developer, I want each write to arrive as exactly one read on
   the remote side, so that my message framing (JSON, RPC) survives
   transport.
5. As a developer, I want writes that exceed the connection's maximum
   message size to reject with a clear error, so that I find framing bugs
   immediately instead of seeing silent truncation or a closed channel.
6. As a developer, I want incoming binary messages as `Uint8Array` and
   text messages as `string`, so that I do not have to care about
   `binaryType` differences between browsers.
7. As a developer, I want to optionally cap how many unread incoming
   messages are buffered, so that a fast remote peer cannot grow my
   memory without bound.
8. As a developer, I want to omit the polite/impolite role and have the
   two peers decide it themselves, so that symmetric code (two identical
   tabs) just works.
9. As a developer, I want to pass an explicit `polite` flag, so that I
   can skip the tie-break when my app already knows the roles.
10. As a developer, I want to plug in a BroadcastChannel, WebSocket,
    MessagePort, or callback-based transport as signaling with a single
    adapter call, so that I do not have to write stream glue.
11. As a developer, I want an in-memory signaling pair, so that I can
    connect two peers in one process for tests or local loopback.
12. As a developer, I want to pass an `AbortSignal`, so that I can time
    out or cancel connection setup and tear down a live connection.
13. As a developer, I want a `closed` promise and a `close()` method, so
    that I can observe and control the connection lifecycle like
    `WebSocketStream`.
14. As a developer, I want closing the writable to flush pending data
    before closing the channel, so that the last messages are not lost.
15. As a Node developer, I want to import a Node entry point that
    already supplies an `RTCPeerConnection`, so that the same
    connection code runs on a server.
16. As a Node developer, I want to inject a different WebRTC
    implementation (such as `werift`), so that I am not locked into one
    native dependency.
17. As a developer, I want a `TransformStream` helper that splits large
    binary chunks into fixed-size pieces, so that I can pipe
    `file.stream()` straight into the writable.
18. As a developer, I want access to the underlying peer connection and
    data channel, so that I can read stats or use features the library
    does not wrap.
19. As someone evaluating the library, I want a demo where I open two
    tabs and chat and send files between them, so that I can see it work
    without running a server.

## Implementation Decisions

### Modules and entry points

The package exposes ESM and CJS through the existing template's
`exports` map, which already maps each top-level source file to a subpath.

- **Main entry** -- `fromDataChannel` and `connect`, plus all public
  types. No runtime dependencies.
- **`/signaling` subpath** -- signaling adapters and the signal message
  types.
- **`/util` subpath** -- the `chunk(size)` TransformStream helper.
- **`/node` subpath** -- a `connect` (and re-exported
  `fromDataChannel`) whose default `RTCPeerConnection` is
  `node-datachannel`'s W3C polyfill. `node-datachannel` is an
  **optional peerDependency**. Only this subpath imports it. The main
  entry must never import it, so browser bundles stay clean.

`@substrate-system/stream` is used by the demo. The library itself
depends on nothing. Add `@substrate-system/stream` as a devDependency
unless a library module ends up using it.

### Result shape

Both layers resolve to a connection object modelled on `WebSocketStream`:

- `readable` -- `ReadableStream<string|Uint8Array>`
- `writable` -- `WritableStream<string|ArrayBuffer|ArrayBufferView|Blob>`
- `closed` -- a promise that resolves on clean close and rejects on error
- `close()` -- closes the channel (and, for `connect()`, the peer
  connection)
- `channel` -- the underlying `RTCDataChannel`
- `pc` -- the underlying `RTCPeerConnection` (`connect()` only)

`fromDataChannel` returns this object as soon as it is called. If the
channel is still `connecting`, the streams wait for `open` internally.
`connect()` returns a promise that resolves once the channel is open.

### Message semantics

- Message semantics, not byte-stream semantics. One write is one
  `send()`, and one received message is one chunk on the readable.
- `binaryType` is always set to `'arraybuffer'` explicitly. Incoming
  `ArrayBuffer` is wrapped as `Uint8Array`, and strings pass through.
- No codecs. Serialization is the caller's job.

### Max message size

- `fromDataChannel(dc, opts)` accepts an optional `maxMessageSize`.
  When it is set, a write whose byte length exceeds it rejects with a
  descriptive error and the channel stays open. When it is not set, no
  check is done and `send()` failures propagate.
- `connect()` always supplies `maxMessageSize` from
  `pc.sctp.maxMessageSize`.

### Send backpressure

- The writable uses a byte-length queuing strategy with a configurable
  `highWaterMark` (default 1 MiB).
- The channel's `bufferedAmountLowThreshold` is set to a configurable
  value (default 256 KiB).
- Before sending, if `bufferedAmount` plus the chunk would exceed the
  high-water mark, the sink waits for `bufferedamountlow`, or for the
  channel to close or error.

### Receive buffering

- WebRTC cannot pause a remote sender, so incoming messages queue in the
  readable without limit by default.
- An optional `maxQueued` (count of unread messages) errors the readable
  and closes the channel when it is exceeded.

### Close and error semantics (follow `WebSocketStream`)

- `writable.close()` waits until `bufferedAmount` reaches 0, then closes
  the channel.
- `writable.abort(reason)` and `readable.cancel(reason)` close the
  channel immediately.
- A remote close ends the readable normally. Later writes reject.
- An `RTCErrorEvent` on the channel, or `pc.connectionState === 'failed'`
  (in `connect()`), errors both streams and rejects `closed`.
- `connect()` owns the peer connection and closes it when the channel
  closes. `fromDataChannel` never touches a peer connection.

### `connect()` options

- `signaling` -- required. A `{readable, writable}` pair of signal
  messages. (The name avoids clashing with `signal`.)
- `signal` -- optional `AbortSignal`. Aborting before open rejects the
  promise and closes the peer connection. Aborting after open closes the
  connection. Timeouts are done with `AbortSignal.timeout(ms)`, and
  there is no separate timeout option.
- `polite` -- optional boolean. See role selection below.
- `rtcConfig` -- optional `RTCConfiguration` (ICE servers and so on).
- `channel` -- optional data channel options: `label`, `id` (default
  0), `ordered`, `maxRetransmits`, `maxPacketLifeTime`, `protocol`.
  Both peers must pass compatible values.
- `RTCPeerConnection` -- optional constructor. The default is
  `globalThis.RTCPeerConnection`. When neither exists, throw a clear
  error that points Node users to the `/node` entry.
- Stream tuning: `highWaterMark`, `bufferedAmountLowThreshold`,
  `maxQueued`. These are passed through to the low-level layer.

### Negotiation

- **Perfect negotiation** (the W3C/MDN pattern), so offer collisions
  ("glare") are handled and both peers can start at the same time.
- **Pre-negotiated channel**: both peers call `createDataChannel` with
  `negotiated: true` and the agreed `id`. There is no `ondatachannel`
  path in `connect()`.
- **Trickle ICE only.** Candidates are sent as they are gathered.
- **Role selection**: if `polite` is given, use it and send no `hello`.
  Otherwise the peers run the nonce tie-break described below before
  negotiating.
- Signaling stays live for the whole lifetime of the connection
  (perfect negotiation needs it for ICE restarts and renegotiation).
  When the connection closes, `connect()` releases its reader and writer
  locks on the signaling streams but never closes or cancels them,
  because the caller owns the transport.

### Nonce tie-break

A peer that starts first may send its `hello` before the remote peer is
listening (for example, a second tab that opens later on the same
`BroadcastChannel`). That message is lost. The tie-break recovers by
having each peer acknowledge the remote nonce it has seen.

Each peer holds a current random `nonce`. The protocol:

1. On start, send `{type: 'hello', nonce}` with no `ack`.
2. On receiving a `hello` before roles are settled:
   - If its `nonce` equals ours, pick a new nonce and send
     `{type: 'hello', nonce}` with no `ack`. Roles stay unsettled.
   - Otherwise, settle roles: the peer with the lower nonce is polite.
     If the message's `ack` is not our current nonce, first send
     `{type: 'hello', nonce, ack: remoteNonce}`.
3. After roles are settled, ignore every `hello`.
4. Start negotiating only after roles are settled. The reply in step 2
   is written before any `description` or `candidate`, so an ordered
   transport delivers it to the remote peer first.

Worked cases:

- Late join: A's `hello(a)` is lost. B sends `hello(b)`. A settles and
  replies `hello(a, ack b)`. B settles and does not reply. Three
  messages in total.
- Simultaneous start: each peer receives a plain `hello`, settles and
  replies once with an `ack`. Each reply acknowledges its receiver, so
  nobody replies again. Four messages in total.
- Equal nonces: each peer that sees the equal nonce re-rolls and sends
  a plain `hello`, and the same rules apply to the new nonces.

When nonces differ, each peer writes at most two `hello` messages.

A peer that restarts during a live connection (for example, a reloaded
tab) sends a fresh `hello`, which the surviving peer ignores. Once the
old connection closes and the surviving side calls `connect()` again,
its plain `hello` gets an `ack` reply and the two peers reconnect.
Automatic reconnection is not part of the library.

### Signal message protocol

Signal messages are plain, JSON-serializable objects, a discriminated
union on `type`:

- `{type: 'hello', nonce: number, ack?: number}` -- role tie-break.
  `ack` is the remote nonce this peer has seen.
- `{type: 'description', description: RTCSessionDescriptionInit}`
- `{type: 'candidate', candidate: RTCIceCandidateInit|null}`

The core assumes that one signaling stream pair carries traffic for
exactly one remote peer. Addressing, rooms and multi-peer routing belong
to the caller or their signaling server.

The core also requires two things of a signaling transport:

- **Ordered delivery.** Messages from one peer arrive in the order they
  were sent.
- **Delivery once both ends are listening.** A message may be lost if
  the remote peer is not yet listening, and the nonce tie-break
  recovers from that. Loss after both ends are listening is not
  handled.

`BroadcastChannel`, `MessagePort` and WebSocket meet both. A
`fromCallbacks` transport must meet them too, and the README says so.

### Signaling adapters (`/signaling`)

Each adapter returns a `{readable, writable}` pair of signal messages:

- `fromBroadcastChannel(bc, opts?)` -- structured clone, so identity
  encoding by default.
- `fromWebSocket(ws, opts?)` -- works with browser `WebSocket`, Node's
  global `WebSocket` client, and `ws` sockets (it uses the shared
  `addEventListener`/`send` surface). JSON encoding by default. Waits
  for `open` before writing.
- `fromMessagePort(port, opts?)` -- structured clone. Starts the port.
- `fromCallbacks({send, onMessage}, opts?)` -- generic bridge.
  `onMessage(cb)` returns an unsubscribe function.
- `pair()` -- returns two linked in-memory signaling pairs, `[a, b]`.

Shared adapter options: `encode`, `decode` and `filter(msg)`. `filter`
lets a caller ignore unrelated traffic on a shared transport.

Every adapter starts listening to its transport when it is created, not
when its readable is first read. Messages that arrive between creation
and `connect()` are queued in the readable, not lost.

### Utility (`/util`)

- `chunk(size)` -- a `TransformStream` that splits each binary chunk into
  pieces of at most `size` bytes. Strings and smaller chunks pass through
  unchanged. Reassembly is the caller's job.

### Demo (example page)

- Two tabs on the same origin, with signaling over `BroadcastChannel`.
  The channel name, taken from the URL hash or a default, acts as the
  room. A room holds two tabs, and this is stated in the UI copy and the
  README.
- `polite` is omitted, so the nonce tie-break is used.
- Chat: text messages are encoded as JSON.
- File transfer: `file.stream()` -> `chunk(...)` -> framed binary
  messages -> writable. On receive,
  `S(readable).map(decode).filter(...)` reassembles the chunks and
  offers a download link. `@substrate-system/stream` is used for the
  incoming pipeline.
- Built with the existing Preact + htm + Vite setup. Fix the
  template's placeholder `--base` in the example build script to the
  repo name for GitHub Pages.

### Repository cleanup

- Replace the template's `src`, `example`, `test` and README content.
  Rewrite README sections (install, API, signaling adapters, Node usage,
  demo link). Update `package.json` name and description. Remove
  template-only placeholders.

## Testing Decisions

### What makes a good test here

- Test only through the public package surface: `connect`,
  `fromDataChannel`, the signaling adapters, and `chunk`. Do not assert
  on internal state, event-listener counts, or negotiation internals.
- Use real WebRTC peers, not mocks. Browser tests run in a real browser
  through tapout. Node tests use `node-datachannel`.
- No assertions on specific human-readable error text. Assert on error
  type or class and on observable behavior (rejects, stream errored,
  channel closed).
- Wait on conditions (promises, stream reads), never on fixed sleeps.

### Seams

1. **Primary seam -- the public API, two peers in one process.** Two
   `connect()` calls are joined by `pair()` signaling. The same test
   suite runs in:
   - browsers through tapout (Chromium and Firefox in CI, WebKit
     through a local-only script, added to CI only if it proves reliable
     there)
   - Node, injecting `node-datachannel`'s polyfill (through the `/node`
     entry)

   This seam covers: round-trip of strings and binary, message
   boundaries, max-message-size rejection, send backpressure (a large
   write burst completes and every byte arrives in order), `maxQueued`
   overflow, close and abort semantics in both directions, `closed`
   resolution and rejection, `AbortSignal` before and after open,
   explicit and automatic `polite`, glare (both peers start at the same
   time), and `fromDataChannel` on a channel created by test code.
2. **Adapter seam.** Each adapter is exercised by running `connect()`
   over it: `fromMessagePort` through a `MessageChannel`,
   `fromCallbacks` over an in-memory emitter, `fromBroadcastChannel` in
   the browser suite, and `fromWebSocket` in the cross-runtime test.
   Also check that `filter` drops unrelated messages and that the
   adapters' `encode`/`decode` hooks are applied.
3. **Cross-runtime seam.** A Node runner starts a `ws` relay on a random
   port and a Node peer (the `/node` entry with `fromWebSocket` over
   Node's global `WebSocket`). It then builds the browser side with
   esbuild, injecting the relay URL, and pipes it into tapout. Both
   peers must exchange data both ways for the run to pass. `ws` is a
   devDependency. This runs as its own npm script and is part of
   `npm test`.
4. **`chunk(size)`** is a pure TransformStream. Test it directly with
   property-style checks: concatenating the output equals the input, and
   no piece is larger than `size`.

### Prior art

The template's tapzero tests, bundled with esbuild and piped into tapout.
The template has no Node test runner yet. Add one by bundling the same
test entry for the Node platform with esbuild and running it with
`node`.

## Out of Scope

- Multi-peer or mesh connections, rooms, and peer addressing inside the
  library.
- A hosted signaling server.
- Non-trickle ICE and copy-paste or QR-code signaling.
- Built-in serialization codecs (JSON, CBOR, and so on).
- Byte-stream (TCP-like) semantics over a data channel, and reassembly of
  chunked messages.
- Credit-based or app-level receive flow control (it would need the
  library on both ends).
- Multiple data channels from one `connect()` call. Use `pc` and
  `fromDataChannel` for that.
- Media tracks.
- Transferring the streams or channels to workers.

## Further Notes

- Research basis:
  - `binaryType` now defaults to `arraybuffer` in all engines (W3C
    resolution, Dec 2023), but we set it explicitly anyway.
  - About 16 KiB is the message size every browser handles. The real
    limit comes from `pc.sctp.maxMessageSize`.
  - Chrome has historically closed a channel once roughly 16 MiB is
    buffered, which is why the send-side high-water mark is well below
    that.
  - `WebSocketStream` is the model for the API shape, but it is
    Chromium-only and non-standard, so we copy its shape and do not
    depend on it.
- The Node implementations considered were `node-datachannel` (native
  libdatachannel, Node >= 18, chosen as the pre-wired default) and
  `werift` (pure TypeScript, Node >= 22, supported through injection).
- Code style follows the user's global conventions: no space between a
  colon and its type annotation, the multi-line ternary style, 80-column
  lines, no em dashes or arrow glyphs in comments or docs.
