# 08: `fromWebSocket` and the cross-runtime test

**What to build:** A Node process and a browser connect to each other.
`fromWebSocket(ws, opts?)` works with the browser `WebSocket`, Node's
global `WebSocket` client and `ws` sockets, using only the shared
`addEventListener`/`send` surface. It uses JSON encoding by default,
waits for `open` before writing, and supports the shared `encode`,
`decode` and `filter` options from ticket 07.

Cross-runtime test, as its own npm script that is part of `npm test`: a
Node runner starts a `ws` relay on a random port and a Node peer (the
`/node` entry with `fromWebSocket` over Node's global `WebSocket`). It
then builds the browser side with esbuild, injecting the relay URL, and
pipes it into tapout. The runner shuts down the relay and the Node peer
when it finishes, pass or fail.

**Blocked by:** 07
**Touches:** `src/signaling.ts` (`fromWebSocket`); new cross-runtime
runner and browser test entry under `test/`; `package.json` (`ws`
devDependency, new script wired into `npm test`).

**Status:** ready-for-agent

- [ ] The Node peer and the browser peer both resolve `connect()`
      through the relay.
- [ ] A message sent from Node is read in the browser and a message
      sent from the browser is read in Node; the run fails unless both
      directions succeed.
- [ ] Writing to a `fromWebSocket` writable before the socket is open
      delivers the message once it opens.
- [ ] Custom `encode`/`decode` and `filter` options are honored by
      `fromWebSocket`.
- [ ] The relay process and the Node peer exit when the run ends; no
      process is left running.
