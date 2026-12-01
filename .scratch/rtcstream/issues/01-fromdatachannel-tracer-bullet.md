# 01: `fromDataChannel` round-trips messages between two in-process peers

**What to build:** The first tracer bullet through the library and the
test harness. A caller who already has an `RTCDataChannel` can call
`fromDataChannel(dc)` and immediately get back `{readable, writable,
closed, close(), channel}`. If the channel is still `connecting`, the
streams wait for `open` internally. Each write is one `send()`, and each
received message is one chunk on the readable: strings pass through as
`string`, binary arrives as `Uint8Array` (`binaryType` is always set to
`'arraybuffer'` explicitly). `close()` closes the channel and `closed`
resolves on a clean close.

This ticket also replaces the template: delete the placeholder
`example()` source, test and example usage, and set the `package.json`
name to `@substrate-system/rtcstream` with a real description.

Test harness (spec "Testing Decisions"): one shared tapzero test entry
runs in two places.

- Browser: bundled with esbuild and piped into tapout. CI runs it in
  Chromium and Firefox. Add a separate local-only npm script for
  WebKit (do not add it to CI).
- Node: bundle the same entry with esbuild for the Node platform and
  run it with `node`. Test code that needs an `RTCPeerConnection`
  constructor gets it from a small per-platform shim chosen at bundle
  time (the global in browsers, `node-datachannel`'s W3C polyfill in
  Node). Keep `node-datachannel` external in the Node bundle.
- `npm test` runs both suites.

In this ticket the test code builds the connection by hand: two peer
connections in one process, a negotiated channel on each, and
offer/answer/candidates passed directly between them. Then it wraps
both ends with `fromDataChannel`.

**Blocked by:** None (can start immediately)
**Touches:** `src/index.ts` (exports `fromDataChannel` and the public
result/option types); `test/index.ts` plus a per-platform
`RTCPeerConnection` shim; `package.json` (name, description, test
scripts, `node-datachannel` as a devDependency and optional
peerDependency, `@substrate-system/stream` moved to devDependencies);
`.github/workflows/nodejs.yml` (Chromium and Firefox runs); remove the
template's `@substrate-system/debug` usage. Note: the build compiles only
top-level `src/*.ts` files without bundling, and each one becomes a
package subpath, so internal modules must also live at the top level of
`src/`.

**Status:** ready-for-agent

- [x] A string written on one end is read as an identical `string` on
      the other end, in both browser and Node suites.
- [ ] Binary written as `ArrayBuffer`, `Uint8Array` (or another
      `ArrayBufferView`) and `Blob` is read as a `Uint8Array` with the
      same bytes on the other end.
- [ ] N separate writes arrive as exactly N reads with the same
      boundaries and order.
- [ ] Wrapping a channel that is still `connecting` returns the result
      object synchronously, and writes made before `open` are delivered
      after it opens.
- [ ] The result's `channel` is the `RTCDataChannel` that was passed in.
- [ ] Calling `close()` on one end resolves `closed` on that end and
      ends the remote readable normally.
- [x] `npm test` runs the suite in a browser through tapout and in Node,
      and fails if either fails.
