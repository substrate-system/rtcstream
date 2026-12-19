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
| `@substrate-system/rtcstream/files` | `sendFile`, `receiveFiles`, types |
| `@substrate-system/rtcstream/relay` | `connectRelay`, `relaySignaling`, `fetchIceServers`, relay constants and checks |
| `@substrate-system/rtcstream/relay/cloudflare` | `createRelay`, types |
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

// give up if the channel is not open within 30 seconds
const timeout = new AbortController()
const timer = setTimeout(() => timeout.abort(), 30_000)

const conn = await connect({
    signaling: fromWebSocket(ws),
    rtcConfig: {
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
    },
    signal: timeout.signal
}).finally(() => clearTimeout(timer))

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
- **Timeouts.** There is no timeout option. Pass a `signal`, abort it
  from a timer, and clear the timer once `connect()` settles, as in the
  example above. Aborting before the channel opens rejects `connect()`
  with the signal's reason. Aborting after it opens closes the
  connection, so `AbortSignal.timeout(ms)` also limits how long the
  connection lasts.
- **Signaling errors.** If `signaling.readable` errors before the
  channel opens, `connect()` closes its peer connection and rejects
  with that error. After the channel opens, an error there is ignored.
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

Takes the same options as the other adapters, plus `loopback`.
Structured clone, so `encode` and `decode` default to identity. Every
other `BroadcastChannel` with the same name gets what this one posts,
so use one name per pair of peers.

```js
const bc = new BroadcastChannel('room-1')
const conn = await connect({ signaling: fromBroadcastChannel(bc) })
```

```ts
interface BroadcastChannelOptions<T = unknown> extends AdapterOptions<T> {
    loopback?:boolean;  // default true
}
```

**Loopback candidates.** A `BroadcastChannel` peer is always on the
same machine, and some machines (headless Chromium on macOS, and some
desktop browsers) cannot resolve their own mDNS `.local` host names. So
by default, each incoming `candidate` message whose candidate line has
a `.local` host is followed by a copy with that host replaced by
`127.0.0.1`. The copy is made after `decode` and `filter`, so a message
that `filter` drops gets no copy. Other messages, `null` candidates and
candidates without a `.local` host pass through as they are.

If your app rewrites candidates itself, turn the copy off:

```js
const signaling = fromBroadcastChannel(bc, { loopback: false })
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
know where a file ends, send that yourself, or use
[`/files`](#files).

```js
import { chunk } from '@substrate-system/rtcstream/util'

const conn = await connect({ signaling })
await file.stream()
    .pipeThrough(chunk(16 * 1024))
    .pipeTo(conn.writable)
```

## Files

```js
import { sendFile, receiveFiles } from '@substrate-system/rtcstream/files'
```

Send a `Blob` or `File` over a connection, and receive it on the other
side, next to the app's own messages. No runtime dependencies, so it
works in browsers and in Node 20 and later.

```js
const conn = await connect({ signaling })
const writer = conn.writable.getWriter()

// send a chat message, then a file, through one writer
await writer.write('here it comes')
await sendFile(writer, file)

// receive
for await (const msg of conn.readable.pipeThrough(receiveFiles())) {
    if (typeof msg === 'string') {
        console.log('chat', msg)
    } else if (msg instanceof Uint8Array) {
        console.log('app binary', msg)
    } else if (msg.type === 'complete') {
        console.log('file', msg.id, msg.blob)
    }
}
```

### `sendFile(writer, blob, opts?)`

```ts
function sendFile (
    writer:FileWriter,
    blob:Blob,
    opts?:SendFileOptions
):Promise<void>

type FileWriter = WritableStreamDefaultWriter<string|Uint8Array>

interface SendFileOptions {
    name?:string;
    onProgress?:(bytesSent:number) => void;
    signal?:AbortSignal;
}
```

Writes a start message, the file's bytes in binary frames of at most
16 KiB, then an end message. Each write is awaited, so the connection's
send backpressure paces the transfer. The promise resolves after the
end message is written, and rejects if a write rejects.

- `writer` is a writer for a connection's writable. You keep owning it,
  and can write other messages through it while a file is sending.
  Files sent at the same time through one writer interleave.
- The file name is `File.name`, or the `name` option for a plain
  `Blob`. The MIME type is `blob.type`.
- `onProgress` is called after each frame with the bytes sent so far.
- When `signal` aborts, `sendFile` stops reading the file, tells the
  receiver on a best-effort basis, and rejects with `signal.reason`.
  Once the last frame is sent and the end message is queued, the file
  is complete for the receiver: an abort after that is ignored, and
  `sendFile` resolves.

```js
const controller = new AbortController()
await sendFile(writer, new Blob([bytes], { type: 'image/png' }), {
    name: 'photo.png',
    onProgress: sent => console.log(`${sent} bytes sent`),
    signal: controller.signal
})
```

### `receiveFiles(opts?)`

```ts
function receiveFiles (
    opts?:ReceiveFilesOptions
):TransformStream<Incoming, Incoming|FileEvent>

interface ReceiveFilesOptions {
    mode?:FileMode;  // 'blob' (the default) or 'stream'
    maxFileSize?:number;  // bytes, no limit by default
}

type FileMode = 'blob'|'stream'
```

A `TransformStream` for a connection's readable. Messages that are not
file traffic pass through unchanged and in order. File traffic becomes
file events, each with the transfer `id`:

```ts
type FileEvent =
    FileStartEvent|
    FileProgressEvent|
    FileCompleteEvent|
    FileErrorEvent

interface FileStartEvent {
    type:'file';
    id:number;
    name:string;
    size:number;
    mime:string;
}

interface FileProgressEvent {
    type:'progress';
    id:number;
    received:number;  // bytes received so far
}

interface FileCompleteEvent {
    type:'complete';
    id:number;
    blob:Blob;  // typed with the MIME type from the start message
}

interface FileErrorEvent {
    type:'error';
    id:number;
    reason:Error;
}
```

A file gets `error`, and no `complete`, when it declares a size over
`maxFileSize`, when more bytes arrive than it declared, when the sender
aborts it, or when the input ends first. Its later frames are dropped.

```js
const files = new Map()
const incoming = conn.readable.pipeThrough(receiveFiles({
    maxFileSize: 50 * 1024 * 1024
}))

for await (const msg of incoming) {
    if (typeof msg === 'string' || msg instanceof Uint8Array) continue
    switch (msg.type) {
        case 'file':
            files.set(msg.id, { name: msg.name, size: msg.size })
            break
        case 'progress':
            console.log(files.get(msg.id).name, msg.received)
            break
        case 'complete':
            console.log('got', files.get(msg.id).name, msg.blob)
            files.delete(msg.id)
            break
        case 'error':
            console.log('failed', msg.reason.message)
            files.delete(msg.id)
    }
}
```

### Stream mode

With `mode: 'stream'`, each file arrives as a `ReadableStream` of its
bytes instead of a `Blob`, so a large file never has to fit in memory.
The events are `FileStreamEvent`s:

```ts
type FileStreamEvent =
    FileStreamStartEvent|
    FileProgressEvent|
    FileStreamCompleteEvent|
    FileErrorEvent

interface FileStreamStartEvent extends FileStartEvent {
    stream:ReadableStream<Uint8Array>;  // the file's bytes
}

interface FileStreamCompleteEvent {
    type:'complete';
    id:number;  // no blob: the bytes went through the stream
}
```

The file's stream closes at the end of the file, just before
`complete`. When the file gets `error`, its stream errors too. When the
connection's readable errors, the output errors as with any
`pipeThrough`, and so does the stream of every unfinished file.

```js
const incoming = conn.readable.pipeThrough(receiveFiles({
    mode: 'stream'
}))

for await (const msg of incoming) {
    if (typeof msg === 'string') {
        console.log('chat', msg)
    } else if (!(msg instanceof Uint8Array) && msg.type === 'file') {
        // do not await here: read the file next to the other messages
        msg.stream.pipeTo(await openFileSink(msg.name))
            .catch(err => console.log('failed', err))
    }
}
```

**Read every file's stream.** The transform waits while a file's stream
is full, so the connection's whole readable waits with it. If the app
does not read a file's stream, nothing after that file's bytes comes
out, chat included (head-of-line blocking). To drop a file, cancel its
stream: its remaining bytes are then discarded.

### Wire format

Both peers must run compatible versions of this module. Control
messages are JSON strings with an `rtcstream/file` key. File bytes are
binary frames: a 4-byte marker (`f7 52 54 46`), the transfer id as a
4-byte big-endian integer, then the chunk bytes.

App binary that begins with the marker bytes is read as file traffic:
it is taken as a frame of a file in flight with that id, or dropped. If
your app sends binary that could start with these bytes, prefix it with
something else.

## Relay

A relay introduces two peers. It forwards each signaling message from
one peer in a room, unchanged, to the other. The
`@substrate-system/rtcstream/relay` subpath holds the relay protocol:
the client side, plus the constants, the default limits and a few pure
checks, so a relay and its clients share one definition. It runs in any
JavaScript runtime and never opens a socket.

```js
import {
    connectRelay,
    relaySignaling,
    CLOSE,
    PING,
    PONG,
    LIMITS,
    isAllowedOrigin,
    isRoomName,
    rateStep,
    isStale,
    fetchIceServers
} from '@substrate-system/rtcstream/relay'
```

### `connectRelay(ws, opts?)`

```ts
function connectRelay (
    ws:WebSocketLike,
    opts?:ConnectRelayOptions
):Promise<Connection>
```

`connect()` over a WebSocket to a relay room. You create the socket: a
browser `WebSocket`, Node's global `WebSocket`, a
[`ws`](https://github.com/websockets/ws) socket, or anything else with
`readyState`, `send` and `addEventListener`.

```js
import { connectRelay } from '@substrate-system/rtcstream/relay'

const ws = new WebSocket('wss://relay.example.com/my-room')

// give up if the channel is not open within 30 seconds
const timeout = new AbortController()
const timer = setTimeout(() => timeout.abort(), 30_000)

const conn = await connectRelay(ws, {
    signal: timeout.signal
}).finally(() => clearTimeout(timer))
```

`opts` takes every [`connect()` option](#connectoptions) except
`signaling`, and every `relaySignaling` option. In Node, pass
`RTCPeerConnection` (for example, from `node-datachannel/polyfill`).

Signaling is only needed until the channel opens. After that the socket
may close without touching the connection. Until you close it, the
socket keeps pinging and holds its slot in the room.

#### With `partysocket`

A [`partysocket`](https://www.npmjs.com/package/partysocket) works in
place of a `WebSocket`. Install it yourself; this package does not
depend on it. Set `basePath` to the room, because the default
`PartySocket` path (`/parties/...`) is not a room on this relay.

```js
import PartySocket from 'partysocket'
import { connectRelay } from '@substrate-system/rtcstream/relay'

const ws = new PartySocket({
    host: 'relay.example.com',
    basePath: 'my-room'
})

try {
    const conn = await connectRelay(ws)
    console.log('connected', conn)
} finally {
    // signaling is over, so stop it reconnecting
    ws.close()
}
```

A `partysocket` reconnects by itself, but one `connectRelay` call covers
only one of its sessions:

* A drop before the channel opens rejects the call. Nothing from that
  attempt is left in the socket's send queue, so no old signaling reaches
  the room after it reconnects. To retry, close it and make a new one.
* A reconnect after the channel opens leaves the connection up.
* A refused `partysocket` keeps reconnecting until you close it.

In Node, pass a `WebSocket` implementation, such as `ws`, as the
`PartySocket` option `WebSocket`.

### `relaySignaling(ws, opts?)`

```ts
function relaySignaling (
    ws:WebSocketLike,
    opts?:RelaySignalingOptions
):Signaling&{ admitted:Promise<void> }
```

[`fromWebSocket`](#fromwebsocketws-opts) for a relay room, for when you
call `connect()` yourself.

* It sends `PING` once the socket is open, and then every `pingMs`.
* Each `PONG` is dropped before `decode`, so it is never read.
* `admitted` resolves on the first `PONG`. A socket that the relay
  refuses opens before it closes, so `open` does not mean admitted.

```js
import { connect } from '@substrate-system/rtcstream'
import { relaySignaling } from '@substrate-system/rtcstream/relay'

const ws = new WebSocket('wss://relay.example.com/my-room')
const signaling = relaySignaling(ws)
signaling.admitted.then(
    () => console.log('in the room, waiting for the other peer'),
    err => console.log('not admitted', err.name)
)
const conn = await connect({ signaling })
```

```ts
interface RelaySignalingOptions<T = unknown> extends AdapterOptions<T> {
    // milliseconds between pings, default 20 000
    pingMs?:number;
    // aborting ends the session
    signal?:AbortSignal;
}
```

`encode`, `decode` and `filter` work as in the other
[adapters](#adapters).

One call covers one socket session. The first `close` event ends it, as
does aborting `signal`. The keepalive stops, the readable errors,
`admitted` rejects (if it has not resolved), and later writes reject.
Anything the socket does after that is ignored, including a reconnect
by a socket that reconnects by itself. The socket is never closed for
you.

### Refusal and retry

When the socket closes, the readable and `admitted` fail with an
`Error` that has the close code in its numeric `code`. `connect()` and
`connectRelay()` reject with the same error if the channel is not open
yet.

* A code from 4000 to 4999 comes from the relay. The error's `name` is
  `RelayRefusedError`, and `code` is one of the
  [close codes](#close-codes).
* Any other code (1006 for a lost network, say) leaves `name` as
  `Error`.

A closed session cannot be reused. To retry, call again with a new
socket:

```ts
import { CLOSE, connectRelay } from '@substrate-system/rtcstream/relay'
import type { Connection } from '@substrate-system/rtcstream'

async function join (url:string):Promise<Connection> {
    const ws = new WebSocket(url)
    try {
        return await connectRelay(ws)
    } catch (err) {
        ws.close()
        const { code } = err as Error&{ code?:number }
        // retrying cannot fix a bad room name
        if (code === CLOSE.BAD_ROOM) throw err
        await new Promise(resolve => setTimeout(resolve, 1000))
        return join(url)
    }
}
```

### Limits

An origin allowlist stops browsers on other sites, but a script can
send any `Origin` header. These caps bound what a scripted client can
do.

| Limit | Default | When exceeded |
| --- | --- | --- |
| Origins | the relay's allowlist | upgrade refused (403) |
| Sockets per room | 2 | the new socket is closed with 4000 |
| Message size | 16 KiB (UTF-8 bytes) | the sender is closed with 4001 |
| Message rate | 100 messages per 10 s window, per socket | the sender is closed with 4002 |
| Room name | 1 to 64 of `A-Z a-z 0-9 - _` | the socket is closed with 4003 |
| Silence | 60 s with no message and no ping | if a new socket finds the room full, the silent socket is closed with 4004 and the new one joins |

The rate window is fixed: it starts with a socket's first message and
resets 10 s later. Binary frames count toward the size and rate caps,
but are never forwarded.

### Close codes

A browser cannot read the HTTP status of a refused upgrade, so a relay
accepts the socket and then closes it with an application close code.

| Code | Name | Meaning |
| --- | --- | --- |
| 4000 | `ROOM_FULL` | The room is at capacity. Try another room, or retry once a socket leaves. |
| 4001 | `TOO_LARGE` | A message was over the size cap. |
| 4002 | `RATE_LIMITED` | The socket sent faster than the rate cap. |
| 4003 | `BAD_ROOM` | The room name is too long or uses a disallowed character. |
| 4004 | `STALE` | The socket sent nothing, not even a ping, for longer than the stale limit, and a new socket needed its slot. |

### `CLOSE`

The close codes above, by name.

```js
ws.addEventListener('close', ev => {
    if (ev.code === CLOSE.ROOM_FULL) console.log('the room is full')
})
```

### `PING` and `PONG`

The keepalive. A socket that sends `PING` (the text `{"type":"ping"}`)
gets `PONG` (`{"type":"pong"}`) back. It is never forwarded or counted
against the rate cap. A client should ping well inside the stale limit
(every 20 s, say) for as long as it wants to keep its slot.

```js
const timer = setInterval(() => ws.send(PING), 20_000)
ws.addEventListener('close', () => clearInterval(timer))
ws.addEventListener('message', ev => {
    if (ev.data === PONG) return  // not a signaling message
})
```

### `LIMITS`

The default limits.

```js
LIMITS.capacity  // 2
LIMITS.maxMessageBytes  // 16384
LIMITS.rate  // { limit: 100, windowMs: 10000 }
LIMITS.staleMs  // 60000
```

### `isAllowedOrigin(origin, allowed)`

Whether `origin` is exactly one of the strings in `allowed`. A missing
origin (`null` or `undefined`) is not allowed.

```js
const allowed = ['https://app.example.com']
if (!isAllowedOrigin(req.headers.get('Origin'), allowed)) {
    return new Response('Origin not allowed', { status: 403 })
}
```

### `isRoomName(name)`

Whether `name` is 1 to 64 of `A-Z a-z 0-9 - _`. Pass the name as it
appears in the request path: a percent-escape is not allowed.

```js
const name = new URL(req.url).pathname.slice(1)
isRoomName(name)  // true for `my-room`, false for `my%20room`
```

### `rateStep(window, now, rate?)`

Counts one message, sent at `now` (in milliseconds), against a socket's
rate window. A new socket starts with `{ start: 0, count: 0 }`. Store
the returned `window` for the next message. `rate` is
`{ limit, windowMs }`, and defaults to `LIMITS.rate`.

```js
let rateWindow = { start: 0, count: 0 }

function onMessage (ws, message) {
    const { window, allowed } = rateStep(rateWindow, Date.now())
    rateWindow = window
    if (!allowed) return ws.close(CLOSE.RATE_LIMITED)
    // forward the message
}
```

### `isStale({ lastSeen, lastPing }, now, staleMs?)`

Whether a socket has been silent for `staleMs` or longer.
`lastSeen` is when it joined or last sent a message, and `lastPing` is
when its keepalive was last answered (leave it out, or pass `null`, if
never). The socket is stale only when both are that old. `staleMs`
defaults to `LIMITS.staleMs`.

```js
if (isStale({ lastSeen, lastPing }, Date.now())) {
    ws.close(CLOSE.STALE)
}
```

### `fetchIceServers(url, init?)`

```ts
function fetchIceServers (
    url:string|URL,
    init?:RequestInit
):Promise<IceServer[]>
```

Gets the ICE servers a relay issues. Pass them to `connect()` as
`rtcConfig.iceServers`.

```ts
import { connect } from '@substrate-system/rtcstream'
import type { Signaling } from '@substrate-system/rtcstream/signaling'
import { fetchIceServers } from '@substrate-system/rtcstream/relay'

async function join (signaling:Signaling) {
    const iceServers = await fetchIceServers(
        'https://relay.example.com/ice-servers',
        { signal: AbortSignal.timeout(5000) }
    )
    return connect({ signaling, rtcConfig: { iceServers } })
}
```

`url` is the full URL of the ICE server route, not the relay's base URL,
so it also works when [`iceServers`](#createrelayopts) is mounted under
your own path. A `ws:` or `wss:` URL is fetched over `http:` or
`https:`.

`init` is passed to `fetch`, for example to set a `signal` or headers. A
browser sets the `Origin` header itself. Elsewhere, send an origin the
relay allows: `{ headers: { Origin: 'https://app.example.com' } }`.

It rejects when the request fails or is aborted, when the status is not
OK (a relay answers 403 to an origin it does not allow), and when the
body is not a list of ICE servers. `IceServer` is the exported type of
one entry, with the same shape as `RTCIceServer`.

## Relay on Cloudflare

`@substrate-system/rtcstream/relay/cloudflare` is a complete relay for
Cloudflare Workers: a Durable Object class for the rooms, and the
Worker routes. This is the whole Worker:

```ts
import { createRelay } from '@substrate-system/rtcstream/relay/cloudflare'

const relay = createRelay({
    allowedOrigins: ['https://app.example.com']
})

export const Room = relay.Room
export default { fetch: relay.fetch }
```

[`example/server/`](./example/server/) is a deployable copy.

Its Wrangler config binds the room class:

```jsonc
{
    "name": "my-relay",
    "main": "src/index.ts",
    "compatibility_date": "2026-11-01",
    "durable_objects": {
        "bindings": [{ "name": "ROOMS", "class_name": "Room" }]
    },
    "migrations": [{ "tag": "v1", "new_sqlite_classes": ["Room"] }]
}
```

### `createRelay(opts)`

```ts
function createRelay<E extends object> (opts:RelayOptions<E>):Relay<E>
```

`E` is the type of the Worker's `env`. It returns:

| Property | What it is |
| --- | --- |
| `Room` | The Durable Object class. Export it under the name the config binds. |
| `fetch(req, env)` | The default routes, below. |
| `join(req, env, room)` | Joins a WebSocket upgrade to the room named `room`. |
| `iceServers(req, env)` | Answers a request for the ICE servers. |

`fetch` routes a WebSocket upgrade on `/<room>` to `join`, and
`/ice-servers` to `iceServers`. Anything else gets a 426. The upgrade
is checked first, so a room may be named `ice-servers`.

Use `join` and `iceServers` to mount the routes under your own paths:

```ts
export default {
    fetch (req:Request, env:Env) {
        const path = new URL(req.url).pathname
        if (path.startsWith('/signal/')) {
            return relay.join(req, env, path.slice('/signal/'.length))
        }
        if (path === '/api/ice') return relay.iceServers(req, env)
        return new Response('Not found', { status: 404 })
    }
}
```

`join` refuses a request that is not a WebSocket upgrade (426), an
origin that is not allowed (403) and an empty room name (404). A bad
room name or a full room is refused with a [close code](#close-codes).

`iceServers` answers a `GET` with a JSON list of ICE servers: Cloudflare
STUN, plus TURN when there is a TURN key. An allowed origin gets a CORS
header. Any other origin gets a 403, and another method gets a 405.

### Options

Only `allowedOrigins` is required. The [limits](#limits) default to
`LIMITS`.

| Option | Type | Default |
| --- | --- | --- |
| `allowedOrigins` | `string[]` or `(origin, env) => boolean` | required |
| `capacity` | sockets per room | 2 |
| `maxMessageBytes` | largest message, in UTF-8 bytes | 16384 |
| `rate` | `{ limit, windowMs }`, per socket | `{ limit: 100, windowMs: 10000 }` |
| `staleMs` | silence before a socket may lose its slot | 60000 |
| `turn` | `(env) => { keyId, token }` or `null` | reads `env.TURN_KEY_ID` and `env.TURN_API_TOKEN` |
| `turnApi` | `string` or `(env) => string` | `https://rtc.live.cloudflare.com/v1` |
| `binding` | name of the Durable Object binding for `Room` | `'ROOMS'` |

A request with no `Origin` header is refused before `allowedOrigins` is
asked.

```ts
const relay = createRelay<Env>({
    allowedOrigins: (origin, env) => origin === env.APP_ORIGIN,
    capacity: 4,
    maxMessageBytes: 32 * 1024,
    rate: { limit: 200, windowMs: 10_000 },
    staleMs: 30_000,
    turn: env => env.TURN_TOKEN ?
        { keyId: env.TURN_KEY, token: env.TURN_TOKEN } :
        null,
    // must always return a URL, so fall back to Cloudflare's
    turnApi: env => env.TURN_API || 'https://rtc.live.cloudflare.com/v1',
    binding: 'SIGNAL_ROOMS'
})
```

### TURN

With a [Cloudflare TURN](https://developers.cloudflare.com/realtime/turn/)
key, `iceServers` asks Cloudflare for a credential that is valid for two
hours, once per request. The key id and API token stay in the Worker.
Set `TURN_KEY_ID` as a var or a secret, and store the token as a secret:

```sh
npx wrangler secret put TURN_API_TOKEN
```

Without a key, or when the TURN API fails, the response is STUN only.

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

A small Cloudflare Worker, the relay, introduces the two pages. Each
page opens a WebSocket to its room on the relay and signals with
[`relaySignaling`](#relaysignalingws-opts). The relay also hands out
ICE servers: Cloudflare STUN, and short-lived Cloudflare TURN
credentials. After that, chat and files go directly between the pages
over WebRTC, through TURN only when there is no direct path.

Files are piped through `chunk()` into framed binary messages, and
reassembled on the receiving side with
[@substrate-system/stream](https://github.com/substrate-system/stream).
The demo is two example apps: the page
([`example/client/`](./example/client/)), and the relay
([`example/server/`](./example/server/)), a Worker built on
[`createRelay`](#relay-on-cloudflare).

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
localhost. Deploy the relay with `npm run deploy:example-server`; see
[`example/server/README.md`](./example/server/README.md) for its
settings and secrets.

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
