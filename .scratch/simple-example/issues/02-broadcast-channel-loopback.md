# 02: `fromBroadcastChannel` adds a loopback candidate by default

**What to build:** two tabs in one browser that signal with
`fromBroadcastChannel` connect even on a machine that cannot resolve
its own mDNS `.local` names, with no candidate rewriter in the app. A
developer who rewrites candidates themselves can turn the copy off.

**Blocked by:** None (can start immediately)
**Touches:** `src/broadcast-channel.ts` (`fromBroadcastChannel`, a new
option on its own options type), `test/adapters.ts`, `README.md`
(`fromBroadcastChannel` section), `docs/GLOSSARY.md` ("Loopback
candidate")

**Status:** ready-for-agent

Notes:

- Spec: `.scratch/simple-example/spec.md`, "`fromBroadcastChannel`:
  loopback candidates".
- The readable delivers each incoming `candidate` message and, when its
  candidate line contains a `.local` host, a second `candidate` message
  with that host replaced by `127.0.0.1`. The copy follows the
  original.
- The copy is made after `decode` and `filter`, so a filtered-out
  message produces no copy.
- The opt-out option belongs to this adapter only, not to the shared
  `AdapterOptions`: only a `BroadcastChannel` guarantees that the peer
  is on the same machine.
- `src/broadcast-channel.ts` stays a module that no other `src` module
  imports (`test/bundle.mjs` checks this). Do not move the rewrite into
  `src/signaling.ts` as a shared export.
- The `loopback()` test helper in `test/helpers.ts` stays for the other
  adapters. Drop it from the existing `fromBroadcastChannel` connect
  tests in `test/adapters.ts`, so they prove the default works.
- Reconciliation with the spec: the demo now signals through the relay
  with `fromWebSocket`, so this change does not reach the demo. The
  demo keeps its own `loopback()` (see ticket 05). Loopback copies for
  other adapters stay out of scope.
- Close every `BroadcastChannel` at the end of each test, or Node will
  not exit.

- [ ] A `candidate` message with a `.local` host, posted into one
      `BroadcastChannel`, is read from `fromBroadcastChannel` on
      another channel with the same name as the original followed by a
      `127.0.0.1` copy
- [x] With the opt-out, only the original arrives
- [ ] A candidate without a `.local` host, and a `null` candidate, get
      no copy
- [ ] A candidate that `filter` drops produces no copy
- [x] The existing `fromBroadcastChannel` connect tests pass without
      the `loopback()` helper
- [x] The README documents the default and the opt-out with an example
      that type-checks, and the glossary has "Loopback candidate"
