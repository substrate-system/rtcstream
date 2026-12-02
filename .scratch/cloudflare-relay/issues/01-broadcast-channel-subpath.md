# 01: Move `fromBroadcastChannel` to the `/broadcast-channel` subpath

**What to build:** a library user imports `fromBroadcastChannel` from
`@substrate-system/rtcstream/broadcast-channel`, with the same
signature, options (`encode`, `decode`, `filter`) and behavior as
before. Production imports (`.` and `/signaling`) no longer export it
and never pull it into a bundle. The module is documented as meant for
tests and same-profile experiments.

**Blocked by:** None (can start immediately)
**Touches:** `src/broadcast-channel.ts` (new), `src/signaling.ts`
(drop the `fromBroadcastChannel` export; `cloneCallbacks` stays
private, used only by `fromMessagePort`), `test/adapters.ts`,
`test/bundle.mjs`, `test/cjs.cjs`, `example/index.ts` (import only),
`README.md`, `docs/architecture/modules.md`, `docs/GLOSSARY.md`
("Signaling adapter"), `docs/adr/ADR-005-signaling-as-stream-pair.md`,
`docs/adr/INDEX.md` (only if the note becomes a new ADR)

**Status:** ready-for-agent

Notes:

- The new module builds its own structured-clone callbacks on the
  public `fromCallbacks`, so `/signaling` gains no export. No other
  `src` module may import it.
- The `./*` export map and the one-file-per-subpath build already
  cover the new subpath. `package.json` exports do not change; the CJS
  build emits the sibling `.cjs` on its own.
- The module's doc comment names the reach limits: same origin, same
  browser storage (not two profiles, not incognito next to a normal
  window, not two browsers or machines).
- README: the opening example switches to `fromWebSocket` with a relay
  URL. The `fromBroadcastChannel` section moves out of "Adapters" under
  its own subpath heading that states the test-only purpose and the
  reach limits.
- ADR-005 gets a dated note that the adapter moved to its own subpath,
  and why.
- The demo stops using `BroadcastChannel` in ticket 05. Until then it
  only changes its import to the new module.
- Package is `0.0.0` and unpublished, so no major bump.

- [ ] The existing `BroadcastChannel` adapter tests import
      `fromBroadcastChannel` from the new subpath and pass in every
      suite (Node, Chromium)
- [ ] `/signaling` has no `fromBroadcastChannel` export
- [ ] `npm run test:bundle` fails if bundling `src/index.ts` or
      `src/signaling.ts` pulls in the `BroadcastChannel` module, and
      passes on this branch
- [ ] `npm run test:cjs` loads
      `@substrate-system/rtcstream/broadcast-channel` without
      require(esm) and gets a `fromBroadcastChannel` function
- [ ] README examples for the moved section type-check against `src`
      (per the README rule in `AGENTS.md`)
