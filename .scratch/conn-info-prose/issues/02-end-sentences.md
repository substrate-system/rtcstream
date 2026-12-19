# 02: One sentence per end of the connection

**What to build:** After the path sentence, the description gives one
plain-words sentence for the local end and one for the remote end,
saying what kind of address each page uses, without the raw type name.

- When an end's address is `null`, its sentence adds that the browser
  hides this address.
- A `relay` end says whose TURN server it is: this page's (local end) or
  the other page's (remote end).
- An end whose type is `null` gets no sentence.
- `relayProtocol` is not mentioned in the prose.

The sentences render in the same paragraph as the path sentence, so
they share its `connected`-only visibility from ticket 01. Vocabulary
follows the Demo section of `docs/GLOSSARY.md`.

Spec: `.scratch/conn-info-prose/spec.md`

**Blocked by:** 01

**Touches:** `example/client/conn-info.ts` (the describe function added
in 01), `example/client/components.ts` (`ConnInfoView`)

**Status:** done

- [x] Two pages on one machine where the local end is `prflx` with a
      `null` address and the remote end is `host` at `127.0.0.1` show a
      local sentence saying the browser hides the address, and a remote
      sentence describing a host address, with no raw type names.
- [x] A temporary relay-only `iceTransportPolicy` (local experiment,
      reverted afterwards) shows each `relay` end as this page's or the
      other page's TURN server, and no transport protocol.
- [x] An end with a `null` type produces no sentence, and the rest of
      the description still renders.
- [x] The end sentences hide with the path sentence when the peer
      connection leaves `connected`.
- [x] `npm run lint` and `npm run test:types` pass.
