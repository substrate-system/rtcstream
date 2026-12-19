# 03: Key for the candidate types in use

**What to build:** Under the paragraph, the Connection section shows a
short key: a list that defines each ICE candidate type the current
connection uses, so the raw JSON can be read too. Each type appears
once, with the raw word and its meaning:

- `host`: an address of this device's own network interface
- `srflx`: this device's public address as a STUN server saw it,
  outside its NAT
- `prflx`: an address the other side discovered from connectivity
  checks, never announced in signaling
- `relay`: an address on a TURN server that forwards the packets

Types not in use are left out. A `null` type adds no entry. The key
shows only while the peer connection's state is `connected`, like the
paragraph from ticket 01.

Spec: `.scratch/conn-info-prose/spec.md`

**Blocked by:** 01 (runs alongside 02; both add to the describe
function's return value and to `ConnInfoView`, so whichever lands
second may need a small merge)

**Touches:** `example/client/conn-info.ts` (the describe function added
in 01), `example/client/components.ts` (`ConnInfoView`)

**Status:** done

- [x] Two pages on one machine with ends `prflx` and `host` show a key
      with exactly those two types, each once.
- [x] When both ends share a type, the key lists it once.
- [x] A temporary relay-only `iceTransportPolicy` (local experiment,
      reverted afterwards) shows a `relay` entry in the key.
- [x] The key hides when the peer connection leaves `connected`, and
      the JSON still shows.
- [x] `npm run lint` and `npm run test:types` pass.
