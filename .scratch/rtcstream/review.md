<!-- redeye:review from=4d26609d514ad57efa6a946c5dea4d6058eddb60 to=2bd2b207052b3ff4f9f514995e7a1180d2cfc72a status=fixed -->
## 2026-11-30 23:21 -- review 4d26609..2bd2b20 -- 0 of 5 fixed
- [ ] The CJS build of the `/node` entry requires the ESM `index.js`, not `index.cjs`
    package.json:41 (`build-cjs` runs esbuild on src/*.ts with no bundling) produces dist/node.cjs with `require("./index.js")` (lines 27-28). In this `"type":"module"` package, `./index.js` is the ESM build. Node 18.20 through 20.18 is the range node-datachannel supports (`engines >=18.20.0`), and there `require('@substrate-system/rtcstream/node')` throws ERR_REQUIRE_ESM. On newer Node it works through require(esm), but it loads a second copy of the main entry, separate from `index.cjs`. Nothing tests the CJS entries.
- [ ] `fromDataChannel` on a channel that is already closed never settles `closed` and never ends the readable
    src/index.ts:106 settles `closed` only from a future `close` event, and the readable ends only through `closed` (src/index.ts:130). If `fromDataChannel(dc)` is called after `dc.readyState === 'closed'`, for example on a channel the remote closed before the caller wrapped it, `await conn.closed` and `reader.read()` hang forever. Writes reject only because `opened()` checks `readyState`.
- [ ] Demo: a tab reloaded during negotiation leaves the other tab stuck, then permanently in the error state
    example/index.ts:76-93. `conn` is set only after `connect()` resolves, so `pagehide` (line 279) cannot close a peer connection that is still negotiating. The surviving tab keeps waiting in `connect()`, and the reloaded tab's new `hello` is ignored because roles are already settled. When ICE finally fails (about 30 s), `connect()` rejects and `run()` returns for good (line 87), so the two tabs never reconnect until both are reloaded. Passing an AbortSignal that `pagehide` aborts, and retrying on a failure before open, would fix this.
- [ ] Demo: sends after the peer leaves cause unhandled promise rejections
    example/index.ts:168 and :183-215. `sendChat` and `sendFile` are called without `.catch`, and `w.write(...)` rejects once the channel closes, for example when the peer tab closes during a file transfer. Each rejection becomes an unhandled rejection, and `sendFile` stops without telling the user.
- [ ] `/node` `connect({RTCPeerConnection: undefined, ...})` silently loses the node-datachannel default
    src/node.ts:22-25 spreads `...opts` after the default, so an explicit `RTCPeerConnection: undefined` (for example a forwarded optional option) overwrites the polyfill. `connect()` then falls back to `globalThis.RTCPeerConnection`, which Node does not have, and throws the "No RTCPeerConnection is available ... import from /node" error, even though the caller did import from `/node`. Use `opts.RTCPeerConnection ?? NodeRTCPeerConnection`.

### Fix
- attempts: 1 of 4
- effort: medium
- agent exit code: 0
- result: merged

# Review-fix notes

## Finding 2: fromDataChannel on an already-closed channel -- DONE
- src/index.ts `wrap()`: settle `closed` right away when
  `dc.readyState === 'closed'`; skip setting
  `bufferedAmountLowThreshold` on a closed channel (node-datachannel
  throws "called on destroyed channel").
- Test: test/lifecycle.ts "fromDataChannel on a closed channel ends
  right away". Passes in Node and Chromium.

## Finding 5: /node RTCPeerConnection undefined -- DONE
- src/node.ts: `RTCPeerConnection:opts.RTCPeerConnection ??
  NodeRTCPeerConnection`, after `...opts`.
- Test: test/index.ts "an explicit undefined RTCPeerConnection keeps the
  default" (uses `#rtc` connect, which is /node under Node).

## Finding 1: CJS /node requires ESM index.js -- DONE
- New scripts/build-cjs.mjs (esbuild API, bundle with packages external,
  plugin rewrites relative `./x.js` to `./x.cjs` / `./x.min.cjs` and
  keeps it external). `build-cjs` and `build-cjs:min` call it.
- New test/cjs.cjs + `test:cjs` script (in `npm test` after build). Runs
  under `--no-experimental-require-module` to mimic Node 18-20.18, and
  checks /node's `fromDataChannel` is the same object as the main CJS
  entry's (no second copy).

## Finding 3: demo reload mid-negotiation -- DONE
## Finding 4: demo unhandled rejections on send -- DONE
(one commit, same file: example/index.ts)
- Per-attempt AbortController passed to connect() as `signal`; pagehide
  sets `leaving` and aborts it (also closes an open connection). A
  failure before open shows the error, waits 2 s, then retries.
- Read "stuck" as: the surviving tab can wait forever (no answer ever
  comes) or ~30 s for ICE failure. So the demo also passes a `filter`
  to fromBroadcastChannel (`watchRestart`) that aborts the attempt when
  the peer's `hello` nonce changes (a reloaded tab picks a new 32-bit
  nonce). The only false positive is the equal-nonce re-roll, which just
  costs one reconnect.
- sendChat/sendFile catch write failures; UI marks the chat entry
  "(not sent)" or the file "stopped after X of Y", and the file frame
  reader is cancelled.
- No automated test (demo is not a test seam per AGENTS.md). Verified
  red -> green with an ad hoc Playwright script,
  .redeye/demo-check.mjs (not committed): `reload` stalls
  setRemoteDescription on the first load of tab B, then reloads it and
  expects both tabs open within 15 s; `leave` starts a 40 MB send, then
  navigates B away and asserts no pageerror on A.
- Note: page.close() in Playwright fires no pagehide, so the peer only
  notices via ICE timeout; navigate to about:blank instead.
---
