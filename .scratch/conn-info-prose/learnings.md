<!-- redeye:entry ticket=conn-info-prose:1 attempt=1 outcome=done -->
## 2026-12-08 18:04 -- conn-info-prose/01 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $0.68. Checked items: "The JSON's `path` is `'turn'` when either end's type is `relay`, and `'direct'` otherwise. No code in the demo still expects `'relay'` as a `path` value.", "A temporary relay-only `iceTransportPolicy` (local experiment, reverted afterwards) shows the TURN sentence, even when the pages share a machine.", "When the peer connection leaves `connected`, the sentence hides and the JSON still shows.", "The describe function is pure: it reads only its `ConnInfo` argument, with no DOM or signal access.", "`npm run lint` and `npm run test:types` pass.".

### Agent notes
# 01-path-sentence notes

## Implemented
- `example/client/conn-info.ts`: `ConnInfo.path` is `'direct'|'turn'`;
  new pure `describeConnInfo(info):ConnDescription` (`{ path }` only,
  ready for the end sentences and key in a later ticket).
- `example/client/components.ts`: `ConnInfoView` renders the sentence
  in a `<p>` under the JSON only while `connectionState` is
  `connected`. No CSS change.
- `AGENTS.md`: demo learnings.

## Testing
- No committed tests (the spec says none; no test-first at a code
  seam). Used a throwaway two-context Playwright script, run before the
  change (no sentence, TURN path `'relay'`) and after. Deleted after.
- TURN: real relay-only connection through a throwaway loopback TURN
  server; policy edit in `state.ts` reverted. Both pages showed the
  TURN sentence with a `127.0.0.1` remote (precedence holds).
- Leaving `connected`: simulated by shadowing `pc.connectionState`.
  Sentence hid, JSON stayed.
- The direct (non-same-machine) case was seen only through the
  one-machine run below, not across two devices.

## Item 1 left unchecked
"Two pages ... each show the same-machine sentence" does not hold
reliably with unmodified headless Chromium on this machine. After a few
stats polls, in 8 of 8 rooms, one page had remote `host 127.0.0.1`
(same-machine sentence) and the other had `host`/`host` with both
addresses `null` (the mDNS `.local` pair), so it said only "connected
directly". At first read, both often showed same-machine.

With `.local` candidates ignored (a machine that cannot resolve mDNS,
the spec's example), both pages showed it in 8 of 8 rooms after
settling.

The code follows the specified rule. A `null` host remote also fits
another device on the LAN, so it cannot be read as same machine.
Needs a human decision: accept the item for mDNS-less machines, or
change the spec (for example, look at other candidate pairs for a
`127.0.0.1` remote that succeeded; not tried). Not checked in headed
desktop Chrome.

---
<!-- redeye:entry ticket=conn-info-prose:2 attempt=1 outcome=done -->
## 2026-12-08 18:07 -- conn-info-prose/02 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $0.47. Checked items: "Two pages on one machine where the local end is `prflx` with a `null` address and the remote end is `host` at `127.0.0.1` show a local sentence saying the browser hides the address, and a remote sentence describing a host address, with no raw type names.", "A temporary relay-only `iceTransportPolicy` (local experiment, reverted afterwards) shows each `relay` end as this page's or the other page's TURN server, and no transport protocol.", "An end with a `null` type produces no sentence, and the rest of the description still renders.", "The end sentences hide with the path sentence when the peer connection leaves `connected`.", "`npm run lint` and `npm run test:types` pass.".

### Agent notes
# 02-end-sentences notes

## Implemented
- `example/client/conn-info.ts`: `ConnDescription.ends:string[]`
  (local first), built by `endSentence` / `addressKind`. A missing
  candidate, a `null` type or an unknown type gives no sentence.
- `example/client/components.ts`: `ConnInfoView` joins the path and end
  sentences into the one `<p>`. No CSS change.
- `AGENTS.md`: how to fake stats for the connection view.

## How vague points were read
- "describing a host address, with no raw type names": the sentence
  says "an address of its device's own network interface", taken from
  the spec's key meaning for `host`.

## Testing
- No committed tests: the spec says none for the demo, so there was no
  test-first at a code seam. A throwaway two-context Playwright script
  was run before the change (path sentence only) and after, then
  deleted.
- Spec example: `.local` candidates ignored in `addIceCandidate`. Both
  pages got local `prflx`/null, remote `host` 127.0.0.1.
- TURN: relay-only through a throwaway loopback TURN server; the
  `state.ts` policy edit was reverted.
- Null type: faked by changing the `getStats` report, for each end.
- Leaving `connected`: faked by shadowing `pc.connectionState`.
- `npm run lint`, `npm run test:types`, a client `tsc` check and
  `npm test` pass.

## For the next ticket
- The key of candidate types is not done (not in this ticket).
- Ticket 01's open point (mDNS-capable machines may show `host`/`host`
  with null addresses on one page) is unchanged.

---
<!-- redeye:entry ticket=conn-info-prose:3 attempt=1 outcome=done -->
## 2026-12-08 18:09 -- conn-info-prose/03 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $0.47. Checked items: "Two pages on one machine with ends `prflx` and `host` show a key with exactly those two types, each once.", "When both ends share a type, the key lists it once.", "A temporary relay-only `iceTransportPolicy` (local experiment, reverted afterwards) shows a `relay` entry in the key.", "The key hides when the peer connection leaves `connected`, and the JSON still shows.", "`npm run lint` and `npm run test:types` pass.".

### Agent notes
# 03-type-key notes

## Implemented
- `example/client/conn-info.ts`: `ConnDescription.key` (`{ type,
  meaning }[]`), built by `typeKey()` from the local then remote type,
  each once. A `null` type, or one outside the four, adds no entry.
- `example/client/components.ts`: `ConnInfoView` renders the key as a
  `<ul>` under the paragraph, in the same `connected` condition. No
  CSS change (the chat list styles are scoped to `.messages`).
- `AGENTS.md`: two demo-check gotchas.

## For the merge with 02
Both add to `ConnDescription`, `describeConnInfo` and `ConnInfoView`.
Keep the key `<ul>` after 02's sentences.

## Testing
- No committed tests (the spec says none). A throwaway two-context
  Playwright script was run before the change (no key, red) and after
  (green), then deleted.
- One machine: ends `prflx`/`host` gave exactly those two entries;
  `host`/`host` gave one `host` entry.
- TURN: real relay-only connection through a throwaway TURN server on
  the LAN address; one `relay` entry on both pages. The `state.ts`
  policy edit was reverted.
- Leaving `connected`: simulated by shadowing `pc.connectionState`.
  Key hid, JSON stayed.
- `srflx` was not seen in a live connection.
- `npm run lint`, `npm run test:types`, the client `tsc` check and
  `npm test` pass.

---
