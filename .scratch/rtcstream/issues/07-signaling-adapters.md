# 07: Signaling adapters: `fromMessagePort`, `fromCallbacks`, `fromBroadcastChannel`

**What to build:** A caller turns a common transport into a signaling
stream pair with one call and passes it to `connect()`.

- `fromMessagePort(port, opts?)`: structured clone (identity encoding by
  default). Starts the port.
- `fromCallbacks({send, onMessage}, opts?)`: generic bridge.
  `onMessage(cb)` returns an unsubscribe function, which the adapter
  calls when its readable is cancelled.
- `fromBroadcastChannel(bc, opts?)`: structured clone, identity encoding
  by default.

Shared options: `encode`, `decode` and `filter(msg)`. `filter` lets a
caller ignore unrelated traffic on a shared transport. Build the shared
option handling so ticket 08's `fromWebSocket` can reuse it.

**Blocked by:** 02
**Touches:** `src/signaling.ts` (three adapters, shared adapter option
type); `test/index.ts`.

**Status:** ready-for-agent

- [ ] Two `connect()` calls over the two ports of a `MessageChannel`
      (via `fromMessagePort`) resolve and round-trip data (browser and
      Node suites).
- [ ] Two `connect()` calls over an in-memory emitter (via
      `fromCallbacks`) resolve and round-trip data.
- [ ] Two `connect()` calls over two `BroadcastChannel` instances with
      the same name (via `fromBroadcastChannel`) resolve and round-trip
      data (browser suite).
- [ ] With a `filter`, unrelated messages injected on the shared
      transport do not reach `connect()`, and the connection still
      succeeds.
- [ ] Custom `encode`/`decode` are applied: the raw transport sees the
      encoded form, and the connection still succeeds.
- [ ] Cancelling a `fromCallbacks` readable calls the unsubscribe
      function returned by `onMessage`.
