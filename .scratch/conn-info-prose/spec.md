# Spec: plain-language description of the demo connection

**Status:** ready-for-agent

## Problem Statement

The demo's Connection section shows the open connection as raw JSON:
the path, the connection state, and the two ICE candidates in use. A
reader who does not know WebRTC cannot tell what it means. Words such
as `prflx` or `srflx` are unexplained, a `null` address looks like a
bug, and nothing says in words whether the two pages talk directly or
through a server.

The JSON's `path` field also blurs the project's vocabulary: it reports
the TURN case as `'relay'`, but in this project the relay is the
signaling server, which never carries the pages' data.

## Solution

Below the JSON, show a paragraph that says in plain words how the two
pages are connected, followed by a short key that defines each ICE
candidate type the connection uses. The paragraph shows only while the
peer connection's state is `connected`, and it updates as the stats
poll does. The JSON stays as it is, except that `path` reports the TURN
case as `'turn'`.

## User Stories

1. As a demo user, I want a sentence that says whether the other page
   is reached directly or through a TURN server, so that I understand
   the connection without reading JSON.
2. As a demo user with both pages on one machine, I want the sentence
   to say the other page is on this machine, so that a loopback address
   makes sense.
3. As a demo user whose connection fell back to TURN, I want the
   sentence to say that no direct path worked, so that I know why a
   server is in the path.
4. As a demo user, I want one sentence per end of the connection in
   plain words, so that I know what kind of address each page uses.
5. As a demo user, I want to be told when my browser hides an address,
   so that a `null` address does not look like a bug.
6. As a demo user on a TURN path, I want each TURN end to say whose
   TURN server it is (my page's or the other page's), so that I know
   which side could not get through directly.
7. As a demo user, I want a key that defines each candidate type shown
   in the JSON (such as `prflx`), so that I can read the raw JSON too.
8. As a demo user, I want the description hidden while the connection
   is not `connected`, so that it never describes a path that may not
   be carrying packets.

## Implementation Decisions

- Vocabulary follows the Demo section of the glossary: **Page**
  ("the other page", never "the other browser"), **Direct path**, and
  **TURN path**. The prose never says the data goes "through the
  relay".
- The connection info's `path` field changes from `'direct'|'relay'`
  to `'direct'|'turn'`. A candidate's `type` keeps WebRTC's raw values
  (`host`, `srflx`, `prflx`, `relay`). The key explains them.
- A new pure function in the demo's connection-info module takes the
  connection info and returns the description: the path sentence, one
  sentence for each end, and the key entries for the types in use.
  The Connection view renders it as a paragraph and a list under the
  JSON.
- The path sentence is one of three cases, decided only from candidate
  types and the remote address:
  1. Same machine: the remote address is `127.0.0.1` or `::1`. The
     pages are connected directly, and the other page is on this
     machine.
  2. TURN: either end's type is `relay`. No direct path between the
     pages worked, so packets go through a TURN server. This is stated
     plainly, without a hedge, because the demo never sets a
     relay-only ICE policy.
  3. Direct: every other case. The pages are connected directly.
  TURN takes precedence over same machine.
- The sentence for each end describes the end's address in plain words,
  without the raw type name:
  - When the address is `null`, it adds that the browser hides this
    address.
  - A `relay` end says whose TURN server it is: this page's (local
    end) or the other page's (remote end).
  - An end whose type is `null` gets no sentence.
  - `relayProtocol` is not mentioned in the prose.
- The key lists only the candidate types present in the current
  connection, each once, with the raw word and its meaning:
  - `host`: an address of this device's own network interface
  - `srflx`: this device's public address as a STUN server saw it,
    outside its NAT
  - `prflx`: an address the other side discovered from connectivity
    checks, never announced in signaling
  - `relay`: an address on a TURN server that forwards the packets
- The paragraph and the key render only when `connectionState` is
  `connected`. In any other state they are hidden, and the JSON still
  shows, as it does today.
- No sentence about round-trip time or byte counts. Those stay in the
  JSON only.

## Testing Decisions

- No automated tests. The demo has no automated tests (the package
  surface is the test seam), and tests must not assert specific text.
- Check by hand with two pages in separate browser contexts, as
  AGENTS.md describes for the demo:
  - Two pages on one machine show the same-machine sentence, and a key
    for the types in use (typically `host` and `prflx`).
  - Forcing a TURN path (for example a temporary relay-only
    `iceTransportPolicy` in a local experiment, reverted afterwards)
    shows the TURN sentence and says whose TURN server each `relay`
    end is.
  - Making the peer connection leave `connected` hides the paragraph
    while the JSON stays.
- Run `npm run lint` and `npm run test:types`, since the `path` type
  changes.

## Out of Scope

- Changes to the library (`src/`); this is a demo-only change.
- Distinguishing "same local network" from "across the internet" by
  parsing private IP ranges.
- Describing round-trip time, byte counts, or the TURN transport
  protocol (`relayProtocol`) in prose.
- Explaining why ICE chose a pair beyond the TURN sentence.
- Any change to the connection dot or the status line.
- Showing the paragraph when the state is not `connected`.

## Further Notes

- The glossary's Demo section already has the **Direct path**,
  **TURN path** and **Page** entries this spec uses.
- Example: in the case that prompted this spec (two incognito windows
  on one machine), the local end is `prflx` with a `null` address, and
  the remote end is `host` at `127.0.0.1`. That is the loopback copy of
  an mDNS `.local` candidate, which the demo adds because the machine
  cannot resolve its own mDNS name. The description should read as
  same machine, with a hidden local address, and a key for `prflx` and
  `host`.
