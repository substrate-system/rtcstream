# 02: `connect()` over `pair()` signaling with explicit `polite`, plus the `/node` entry

**What to build:** A caller passes a signaling stream pair and gets back
a promise for an open connection: `{readable, writable, closed, close(),
channel, pc}`. `connect()` creates the peer connection, creates a
pre-negotiated data channel (`negotiated: true`, agreed `id`, default 0)
and runs perfect negotiation (the W3C/MDN pattern) with trickle ICE. In
this ticket the caller must pass `polite`; automatic role selection is
ticket 03. The promise resolves once the channel is open, and the
streams come from `fromDataChannel`.

Signal messages are the discriminated union from the spec:
`{type: 'description', description}` and `{type: 'candidate',
candidate}` (and `hello`, which ticket 03 uses). The `/signaling` subpath
exports these types and `pair()`, which returns two linked in-memory
signaling pairs `[a, b]`.

Options handled here: `signaling` (required), `polite`, `rtcConfig`,
`channel` (`label`, `id`, `ordered`, `maxRetransmits`,
`maxPacketLifeTime`, `protocol`), and `RTCPeerConnection` (constructor,
defaulting to `globalThis.RTCPeerConnection`). If neither exists,
`connect()` throws an error that points Node users to the `/node` entry.

The `/node` subpath exports a `connect` whose default
`RTCPeerConnection` is `node-datachannel`'s W3C polyfill, and re-exports
`fromDataChannel`. Only this subpath imports `node-datachannel`. The main
entry must never import it. From this ticket on, the Node suite runs
`connect()` through the `/node` entry.

**Blocked by:** 01
**Touches:** `src/index.ts` (`connect`, `ConnectOptions`, result type);
new `src/signaling.ts` (`pair`, `SignalMessage` types); new
`src/node.ts`; `test/index.ts` and the Node test shim; `package.json`
(`node-datachannel` optional peerDependency metadata).

**Status:** ready-for-agent

- [ ] Two `connect()` calls joined by `pair()`, one `polite: true` and
      one `polite: false`, both resolve, and strings and binary
      round-trip in both directions (browser and Node suites).
- [ ] The resolved result exposes `pc` and `channel`, and
      `channel.readyState` is `'open'` at resolution.
- [ ] Passing an `RTCPeerConnection` constructor option is used instead
      of the global (verified in Node by injecting the polyfill
      explicitly through the main entry).
- [ ] With no `RTCPeerConnection` option and no global, `connect()`
      rejects or throws an `Error` (assert on type, not message text).
- [ ] Non-default `channel` options (a custom `label` and `id`) are
      reflected on both peers' `channel`.
- [ ] Bundling the main entry for the browser does not pull in
      `node-datachannel` (checked by building the main entry with
      esbuild and confirming the module is absent from its metafile
      inputs).
