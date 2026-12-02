# rtcstream
[![tests](https://img.shields.io/github/actions/workflow/status/substrate-system/rtcstream/nodejs.yml?style=flat-square)](https://github.com/substrate-system/rtcstream/actions/workflows/nodejs.yml)
[![types](https://img.shields.io/npm/types/@substrate-system/rtcstream?style=flat-square)](README.md)
[![module](https://img.shields.io/badge/module-ESM%2FCJS-blue?style=flat-square)](README.md)
[![semantic versioning](https://img.shields.io/badge/semver-2.0.0-blue?logo=semver&style=flat-square)](https://semver.org/)
[![Common Changelog](https://nichoth.github.io/badge/common-changelog.svg)](./CHANGELOG.md)
[![install size](https://flat.badgen.net/packagephobia/install/@substrate-system/rtcstream)](https://packagephobia.com/result?p=@substrate-system/rtcstream)
[![gzip size](https://flat.badgen.net/bundlephobia/minzip/@substrate-system/rtcstream)](https://bundlephobia.com/package/@substrate-system/rtcstream)
[![dependencies](https://img.shields.io/badge/dependencies-zero-brightgreen.svg?style=flat-square)](package.json)
[![license](https://img.shields.io/badge/license-Big_Time-blue?style=flat-square)](LICENSE)


[WebRTC](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API)
data channels as
[web streams](https://developer.mozilla.org/en-US/docs/Web/API/Streams_API).

Pass in a signaling transport, and get back a `ReadableStream` of
incoming messages and a `WritableStream` with real send backpressure.
Negotiation (perfect negotiation, trickle ICE, glare handling) happens
inside `connect()`. Works in browsers, and in Node through
[node-datachannel](https://github.com/murat-dogan/node-datachannel) or
any other `RTCPeerConnection` implementation.

[See a live demo](https://substrate-system.github.io/rtcstream/)

<details><summary><h2>Contents</h2></summary>
<!-- toc -->
</details>

## Install

```sh
npm i -S @substrate-system/rtcstream
```

For Node, also install the optional peer dependency:

```sh
npm i -S node-datachannel
```

## Example

Two peers, signaling over a WebSocket relay that forwards each message
to the other socket in the room:

```js
import { connect } from '@substrate-system/rtcstream'
import { fromWebSocket } from '@substrate-system/rtcstream/signaling'

const ws = new WebSocket('wss://relay.example.com/my-room')
const conn = await connect({ signaling: fromWebSocket(ws) })

// write
const writer = conn.writable.getWriter()
await writer.write('hello')
await writer.write(new Uint8Array([1, 2, 3]))

// read
for await (const msg of conn.readable) {
    console.log(msg)  // a string or a Uint8Array
}
```

Run the same code on both peers. Neither side needs to know which one
started first.

## Modules

This exposes ESM and common JS via
[package.json `exports` field](https://nodejs.org/api/packages.html#exports).

| Import path | Exports |
| --- | --- |
| `@substrate-system/rtcstream` | `connect`, `fromDataChannel`, types |
| `@substrate-system/rtcstream/signaling` | signaling adapters, `pair` |
| `@substrate-system/rtcstream/broadcast-channel` | `fromBroadcastChannel`, for tests |
| `@substrate-system/rtcstream/util` | `chunk` |
| `@substrate-system/rtcstream/node` | `connect` for Node, `fromDataChannel` |

The main entry has no dependencies and never imports `node-datachannel`,
so browser bundles stay clean. Only the `/node` entry imports it.

### ESM
```js
import { connect } from '@substrate-system/rtcstream'
```

### Common JS
```js
const { connect } = require('@substrate-system/rtcstream')
```

## API

### `connect(opts)`

```ts
function connect (opts:ConnectOptions):Promise<Connection>
```

Create an `RTCPeerConnection`, negotiate it over `opts.signaling`, and
resolve with the data channel as a stream pair once the channel is open.

```js
import { connect } from '@substrate-system/rtcstream'
import { fromWebSocket } from '@substrate-system/rtcstream/signaling'

const ws = new WebSocket('wss://signal.example.com/room/abc')
const conn = await connect({
    signaling: fromWebSocket(ws),
    rtcConfig: {
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
    },
    signal: AbortSignal.timeout(30_000)
})

console.log(conn.pc.connectionState)  // 'connected'
```

#### `ConnectOptions`

```ts
interface ConnectOptions {
    // required. The signaling transport for one remote peer.
    signaling:Signaling;
    // This peer's role in perfect negotiation. When omitted, the
    // peers pick roles with a `hello` exchange.
    polite?:boolean;
    // ICE servers and so on. Passed to `new RTCPeerConnection()`.
    rtcConfig?:RTCConfiguration;
    // Data channel options. Both peers must pass compatible values.
    channel?:ChannelOptions;
    // Default `globalThis.RTCPeerConnection`.
    RTCPeerConnection?:typeof globalThis.RTCPeerConnection;
    // Abort before open: reject and close the peer connection.
    // Abort after open: close the connection.
    signal?:AbortSignal;
    // The most peer connections connect() may hold, across every call.
    // Default 100.
    maxPeerConnections?:number;
    // Stream tuning, passed to `fromDataChannel`. See below.
    highWaterMark?:number;
    bufferedAmountLowThreshold?:number;
    maxQueued?:number;
}

interface ChannelOptions {
    label?:string;  // default 'rtcstream'
    id?:number;  // default 0
    ordered?:boolean;
    maxRetransmits?:number;
    maxPacketLifeTime?:number;
    protocol?:string;
}
```

How it connects:

- **Perfect negotiation.** Both peers may start at the same time. Offer
  collisions ("glare") are handled with the
  [W3C pattern](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Perfect_negotiation).
- **Pre-negotiated channel.** Both peers call `createDataChannel` with
  `negotiated: true` and the same `id`. There is no `ondatachannel`.
- **Trickle ICE.** Candidates are sent as they are gathered.
- **Roles.** If `polite` is given, it is used as is, and the other peer
  must pass the opposite value. If it is omitted on both sides, the
  peers exchange random nonces in `hello` messages, and the lower nonce
  is polite. A `hello` sent before the other peer was listening is
  recovered, so the peers can start in any order.
- **Timeouts.** There is no timeout option. Pass
  `signal: AbortSignal.timeout(ms)`. Aborting before the channel opens
  rejects `connect()` with the signal's reason.
- **No `RTCPeerConnection`.** If neither the option nor the global
  exists, `connect()` rejects with an error that points to the `/node`
  entry.
- **Connection limit.** Chromium refuses to create more than 500 peer
  connections in one renderer, and a closed one still counts until it
  is garbage collected. `connect()` keeps its own count the same way,
  across every call in the page (or Node process). When the count
  reaches `maxPeerConnections` (default 100), `connect()` rejects with
  an `Error` named `PeerConnectionLimitError`, before it sends any
  signaling. A loop that reconnects on every failure stops there with a
  clear error, instead of at Chromium's limit.

  ```js
  try {
      conn = await connect({ signaling, maxPeerConnections: 200 })
  } catch (err) {
      if (err.name === 'PeerConnectionLimitError') {
          // too many connections that are not yet garbage collected
      }
  }
  ```
- **Peer restart.** When roles come from the nonce tie-break, and the
  other peer restarts (for example, its tab reloads) before the channel
  opens, its fresh `hello` carries a new nonce. `connect()` then stops
  waiting for the old peer: it closes its peer connection, releases the
  signaling locks, and rejects with an `Error` named `PeerRestartError`.
  Call `connect()` again to connect to the new peer. A `hello` that
  repeats the settled nonce is ignored. After the channel opens, every
  `hello` is ignored, and an open connection ends only when the channel
  closes or fails. With an explicit `polite`, no restart is detected.

  ```ts
  async function join ():Promise<Connection> {
      try {
          return await connect({ signaling })
      } catch (err) {
          if ((err as Error).name === 'PeerRestartError') {
              // the other peer restarted before the channel opened
              return join()
          }
          throw err
      }
  }
  ```

`connect()` sets `maxMessageSize` from `pc.sctp.maxMessageSize`, so a
write that is too large rejects and the channel stays open.

The signaling streams stay in use for the life of the connection
(perfect negotiation needs them for ICE restarts). When the connection
closes, `connect()` releases its reader and writer locks, but never
closes or cancels the signaling streams. The caller owns the transport.

### `fromDataChannel(dc, opts?)`

```ts
function fromDataChannel (
    dc:RTCDataChannel,
    opts?:StreamOptions
):DataChannelStream
```

Wrap a data channel that you made yourself. Returns right away. If the
channel is still `connecting`, the streams wait for it to open.
`fromDataChannel` never touches the peer connection.

Use it for a second channel on a connection from `connect()`:

```js
import { connect, fromDataChannel } from '@substrate-system/rtcstream'

const conn = await connect({ signaling })

// both peers make the same negotiated channel
const dc = conn.pc.createDataChannel('files', { negotiated: true, id: 1 })
const files = fromDataChannel(dc, {
    maxMessageSize: conn.pc.sctp.maxMessageSize
})

await files.writable.getWriter().write(new Uint8Array(1024))
```

#### `StreamOptions`

```ts
interface StreamOptions {
    // Bytes the writable queues before it applies backpressure.
    // Default 1 MiB.
    highWaterMark?:number;
    // The channel's `bufferedAmountLowThreshold`. Default 256 KiB.
    bufferedAmountLowThreshold?:number;
    // The largest write, in bytes. Larger writes reject. When unset,
    // nothing is checked and errors from `send()` propagate.
    maxMessageSize?:number;
    // The most unread messages to hold. One more errors the readable
    // and closes the channel. Default: no limit.
    maxQueued?:number;
}
```

### The connection object

Both functions return the same shape, modelled on
[`WebSocketStream`](https://developer.chrome.com/docs/capabilities/web-apis/websocketstream):

```ts
interface DataChannelStream {
    readable:ReadableStream<string|Uint8Array>;
    writable:WritableStream<string|ArrayBuffer|ArrayBufferView|Blob>;
    // resolves on a clean close, rejects on error
    closed:Promise<void>;
    close():void;
    channel:RTCDataChannel;
}

// returned by `connect()`
interface Connection extends DataChannelStream {
    pc:RTCPeerConnection;
}
```

The types `Incoming` (`string|Uint8Array`) and `Outgoing`
(`string|ArrayBuffer|ArrayBufferView|Blob`) are exported too.

### Messages

- **Message semantics, not a byte stream.** One write is one `send()`,
  and one received message is one chunk on the readable. Nothing is
  joined or split.
- **Binary arrives as `Uint8Array`.** `binaryType` is set to
  `'arraybuffer'`, and each `ArrayBuffer` is wrapped. Strings pass
  through.
- **No codecs.** Serialize your data before you write it, for example
  with `JSON.stringify`.
- **Message size.** About 16 KiB works in every browser. The real limit
  is `pc.sctp.maxMessageSize`. To send something larger, split it with
  [`chunk`](#chunksize) and reassemble it on the other side.

### Flow control

- **Sending.** The writable has a byte-length queuing strategy with
  `highWaterMark` (default 1 MiB). Before each send, if the channel's
  `bufferedAmount` plus the message would go over `highWaterMark`, the
  write waits until the buffer drains to `bufferedAmountLowThreshold`
  (default 256 KiB). So `await writer.ready` and `pipeTo` respect the
  network speed.
- **Receiving.** WebRTC cannot pause a remote sender, so unread
  messages queue in the readable without limit. Set `maxQueued` to cap
  the queue. Going over it errors the readable and closes the channel.

### Lifecycle

These follow `WebSocketStream`.

- `writable.close()` waits until everything buffered is sent, then
  closes the channel.
- `writable.abort(reason)`, `readable.cancel(reason)` and `close()`
  close the channel right away.
- When the remote peer closes, the readable ends normally, and later
  writes reject.
- An error event on the channel, or (for `connect()`) the peer
  connection's `connectionState` becoming `'failed'`, errors both
  streams and rejects `closed`.
- `connect()` owns its peer connection, and closes it when the channel
  closes.

```js
const conn = await connect({ signaling })

conn.closed
    .then(() => console.log('closed'))
    .catch(err => console.log('failed', err))

// flush, then close
await conn.writable.close()
```

## Signaling

`connect()` takes signaling as a stream pair of signal messages:

```ts
interface Signaling {
    readable:ReadableStream<SignalMessage>;
    writable:WritableStream<SignalMessage>;
}
```

Signal messages are plain, JSON-serializable objects:

```ts
type SignalMessage =
    | { type:'hello', nonce:number, ack?:number }
    | { type:'description', description:RTCSessionDescriptionInit }
    | { type:'candidate', candidate:RTCIceCandidateInit|null }
```

One signaling pair carries traffic for exactly one remote peer. Rooms,
addressing and routing between more peers are up to you or your
signaling server.

A signaling transport must:

1. Deliver one peer's messages in the order they were sent.
2. Deliver messages once both ends are listening. A message sent before
   the other end is listening may be lost, and the `hello` exchange
   recovers from that. Loss after both ends are listening is not
   handled.

`BroadcastChannel`, `MessagePort` and WebSocket meet both. A transport
you wrap with `fromCallbacks` must meet them too.

### Adapters

```js
import {
    fromWebSocket,
    fromMessagePort,
    fromCallbacks,
    pair
} from '@substrate-system/rtcstream/signaling'
```

Each adapter returns a `Signaling` pair. Every adapter starts listening
when it is created, so messages that arrive before you call `connect()`
are queued, not lost.

All adapters take the same options:

```ts
interface AdapterOptions<T = unknown> {
    // signal message -> what the transport sends
    encode?:(msg:SignalMessage) => T;
    // what the transport delivers -> signal message
    decode?:(data:T) => unknown;
    // return false to drop a decoded message
    filter?:(msg:unknown) => boolean;
}
```

`filter` runs after `decode`, so a shared transport can carry other
traffic. A `decode` that throws errors the readable.

#### `fromWebSocket(ws, opts?)`

Works with the browser `WebSocket`, Node's global `WebSocket`, and
[`ws`](https://github.com/websockets/ws) sockets. Messages are JSON by
default (`encode` is `JSON.stringify`, `decode` parses strings). A
write made while the socket is connecting is sent once it opens. A
write to a closing or closed socket rejects.

```js
const ws = new WebSocket('wss://signal.example.com/room/abc')
const conn = await connect({ signaling: fromWebSocket(ws) })
```

The server only needs to relay each message to the other peer in the
room.

With a shared socket, wrap your messages and drop everything else.
`filter` sees the decoded value, so `decode` unwraps the message:

```js
const signaling = fromWebSocket(ws, {
    encode: msg => JSON.stringify({ rtc: msg }),
    decode: data => JSON.parse(data).rtc ?? null,
    filter: msg => msg !== null
})
```

#### `fromMessagePort(port, opts?)`

Structured clone. Starts the port.

```js
const { port1, port2 } = new MessageChannel()

const [a, b] = await Promise.all([
    connect({ signaling: fromMessagePort(port1) }),
    connect({ signaling: fromMessagePort(port2) })
])
```

#### `fromCallbacks({ send, onMessage }, opts?)`

Bridge any other transport. `send(data)` sends one message.
`onMessage(cb)` registers a listener and returns a function that
removes it. Nothing is encoded by default.

```js
import { EventEmitter } from 'node:events'

const bus = new EventEmitter()
const signaling = fromCallbacks({
    send: data => bus.emit('to-remote', data),
    onMessage: cb => {
        bus.on('from-remote', cb)
        return () => bus.off('from-remote', cb)
    }
})
```

#### `pair()`

Two linked in-memory signaling pairs. What one writes, the other
reads. Good for tests, or two peers in one page.

```js
const [a, b] = pair()

const [left, right] = await Promise.all([
    connect({ signaling: a }),
    connect({ signaling: b })
])
```

### `/broadcast-channel`

```js
import {
    fromBroadcastChannel
} from '@substrate-system/rtcstream/broadcast-channel'
```

**For tests and local experiments.** A `BroadcastChannel` only reaches
pages on the same origin that share browser storage: the same browser
and the same profile. It does not reach another profile, an incognito
window next to a normal one, another browser, or another machine. Use a
server-backed adapter such as `fromWebSocket` in production. The main
entry and `/signaling` never import this module.

#### `fromBroadcastChannel(bc, opts?)`

Takes the same options as the other adapters. Structured clone, so
`encode` and `decode` default to identity. Every other
`BroadcastChannel` with the same name gets what this one posts, so use
one name per pair of peers.

```js
const bc = new BroadcastChannel('room-1')
const conn = await connect({ signaling: fromBroadcastChannel(bc) })
```

## Utility

### `chunk(size)`

```ts
import { chunk } from '@substrate-system/rtcstream/util'

function chunk (size:number):TransformStream<Chunkable, Chunkable>
type Chunkable = string|ArrayBuffer|ArrayBufferView|Blob
```

A `TransformStream` that splits each binary chunk into pieces of at
most `size` bytes. Strings, and chunks no larger than `size`, pass
through unchanged. Split buffers come out as `Uint8Array` views, and
split blobs as `Blob` slices. `size` must be a positive integer, or
`chunk` throws a `RangeError`.

It does not frame or reassemble anything. If the receiver needs to
know where a file ends, send that yourself.

```js
import { chunk } from '@substrate-system/rtcstream/util'

const conn = await connect({ signaling })
await file.stream()
    .pipeThrough(chunk(16 * 1024))
    .pipeTo(conn.writable)
```

## Node

Node has no `RTCPeerConnection`. The `/node` entry exports a `connect`
whose default `RTCPeerConnection` is `node-datachannel`'s W3C polyfill,
plus everything from the main entry. Install `node-datachannel` first
(it is an optional peer dependency).

```js
import { connect } from '@substrate-system/rtcstream/node'
import { fromWebSocket } from '@substrate-system/rtcstream/signaling'

// Node 22+ has a global WebSocket
const ws = new WebSocket('wss://signal.example.com/room/abc')
const conn = await connect({ signaling: fromWebSocket(ws) })

const writer = conn.writable.getWriter()
await writer.write('hello from node')
```

A Node peer can connect to a browser peer, as long as they share a
signaling transport.

### Other implementations

To use a different implementation, for example
[werift](https://github.com/shinyoshiaki/werift-webrtc), pass its
constructor to the main entry's `connect`:

```ts
import { RTCPeerConnection } from 'werift'
import { connect } from '@substrate-system/rtcstream'

const conn = await connect({
    signaling,
    RTCPeerConnection:
        RTCPeerConnection as unknown as typeof globalThis.RTCPeerConnection
})
```

The `RTCPeerConnection` option also works with the `/node` entry, where
it overrides the default.

## Demo

[substrate-system.github.io/rtcstream](https://substrate-system.github.io/rtcstream/)

A chat and file-transfer app between two pages, in any two browsers on
any two devices. The URL hash is the room name, for example `#lobby`
(1 to 64 letters, digits, `-` or `_`). **A room holds two pages.** Open
the demo with the same hash in two browsers, or on two machines, to
connect them. A third page sees that the room is full. When one page
leaves, the other waits for the next page to join.

A small Cloudflare Worker, the relay ([`relay/`](./relay/)), introduces
the two pages. Each page opens a WebSocket to its room on the relay and
signals with `fromWebSocket`. The relay also hands out ICE servers:
Cloudflare STUN, and short-lived Cloudflare TURN credentials. After
that, chat and files go directly between the pages over WebRTC, through
TURN only when there is no direct path.

Files are piped through `chunk()` into framed binary messages, and
reassembled on the receiving side with
[@substrate-system/stream](https://github.com/substrate-system/stream).
See [`example/`](./example/).

To run it locally:

```sh
npm start
```

This runs the relay with `wrangler dev` on port 8787 and the demo with
Vite on port 8888, and stops both when it exits. The demo reads the
relay's URL from `VITE_RELAY_URL` (default `http://localhost:8787`).
The GitHub Pages build sets it from the `RELAY_URL` repository
variable. A staging or production build (`npm run build-example`)
fails when it is not set, so the public demo never points at
localhost. Deploy the relay with `npm run deploy:relay`; see
[`relay/README.md`](./relay/README.md) for its limits and secrets.

## Develop

```sh
npm test
```

Runs the suite in Node (with `node-datachannel`) and in Chromium, then
a cross-runtime test between a Node peer and a browser peer, then the
relay tests in Miniflare.

## See Also

* [The WebRTC perfect negotiation pattern](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Perfect_negotiation)
* [WebSocketStream](https://developer.chrome.com/docs/capabilities/web-apis/websocketstream)
* [node-datachannel](https://github.com/murat-dogan/node-datachannel)
