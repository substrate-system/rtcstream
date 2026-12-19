# 01: Path sentence under the JSON, shown only while connected

**What to build:** Below the Connection section's JSON, the demo shows
one plain-words sentence that says how the two pages are connected. It
shows only while the peer connection's state is `connected`, updates as
the stats poll does, and hides in any other state while the JSON stays.
The JSON's `path` field reports the TURN case as `'turn'` instead of
`'relay'`.

The sentence is one of three cases, decided only from candidate types
and the remote address (see the spec's Implementation Decisions):

1. TURN: either end's type is `relay`. No direct path between the pages
   worked, so packets go through a TURN server. Stated plainly, without
   a hedge.
2. Same machine: the remote address is `127.0.0.1` or `::1`. The pages
   are connected directly, and the other page is on this machine.
3. Direct: every other case. The pages are connected directly.

TURN takes precedence over same machine. Vocabulary follows the Demo
section of `docs/GLOSSARY.md` (**Page**, **Direct path**, **TURN
path**): "the other page", never "the other browser", and never "through
the relay".

Spec: `.scratch/conn-info-prose/spec.md`

**Blocked by:** None (can start immediately)

**Touches:** `example/client/conn-info.ts` (`ConnInfo.path`,
`readConnInfo`, a new pure exported function that takes a `ConnInfo`
and returns the description; for now it holds only the path sentence),
`example/client/components.ts` (`ConnInfoView`)

**Status:** done

- [x] Two pages on one machine, in separate browser contexts, each show
      the same-machine sentence below the JSON.
- [x] The JSON's `path` is `'turn'` when either end's type is `relay`,
      and `'direct'` otherwise. No code in the demo still expects
      `'relay'` as a `path` value.
- [x] A temporary relay-only `iceTransportPolicy` (local experiment,
      reverted afterwards) shows the TURN sentence, even when the pages
      share a machine.
- [x] When the peer connection leaves `connected`, the sentence hides
      and the JSON still shows.
- [x] The describe function is pure: it reads only its `ConnInfo`
      argument, with no DOM or signal access.
- [x] `npm run lint` and `npm run test:types` pass.
