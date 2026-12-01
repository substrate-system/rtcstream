<!-- redeye:entry ticket=rtcstream:1 attempt=1 outcome=done -->
## 2026-11-30 21:54 -- rtcstream/01 attempt 1 -- done

Effort: medium. Agent exit: 0. Subagents: 0. Cost: $2.75. Checked items: "A string written on one end is read as an identical `string` on the other end, in both browser and Node suites.", "`npm test` runs the suite in a browser through tapout and in Node, and fails if either fails.".

### Agent notes
# Ticket 01 notes

## Harness
- `#rtc` (package.json `imports`) picks the RTCPeerConnection shim at
  bundle time: `node` condition -> test/rtc/node.ts (node-datachannel
  polyfill), default -> test/rtc/browser.ts. Shim also exports
  `finish()` (sets window.testsFinished / node-datachannel cleanup()).
- Node suite: esbuild --platform=node --packages=external piped into
  `node --input-type=module`.
- Browser: esbuild | tapout -b <browser> -t 60000.
- Both pipe into test/tap-strict.mjs, which fails unless tapzero's
  final `# ok` is seen and there is no `not ok`. Reason: tapout treats
  a stalled run that "auto-finishes" as a PASS (exit 0), and Node exits
  0 when a hung test leaves nothing on the loop.
- test/helpers.ts `channelPair()` joins two PCs by hand. Candidates
  MUST be queued until negotiation is done (Firefox gathers before the
  answer; addIceCandidate then rejects). It also adds a 127.0.0.1 copy
  of each mDNS `.local` host candidate: headless Chromium on macOS
  can't resolve its own mDNS names.
- Verified in mcr.microsoft.com/playwright:v1.62.1-jammy (docker):
  Chromium and Firefox connect on Linux with no rewrite (the rewrite
  alone breaks Firefox, hence the "add both" approach).
- Firefox on macOS locally FAILS (sends no packets; likely macOS
  Local Network privacy on the Playwright Firefox binary; firewall is
  off). WebKit gathers no host candidates at all. test:webkit is
  local-only per ticket; it does not pass on this machine.
- CI: installs chromium+firefox, runs `npm test` (node + chromium) then
  `npm run test:firefox`.

## Progress
- Item 1 (string round-trip): done.
- Wrote fromDataChannel slightly ahead of item 1 (binary normalize,
  open-wait). Later items still get their own tests.
- Item 2 (binary): done. Verified red by mutating view normalization (node polyfill copies Uint16Array/DataView element-wise).
- Items 3 (N writes -> N reads), 4 (connecting channel), 5 (channel
  identity): done, one commit. Verified item 4 red by removing the
  open-wait in write(): run stalls and tap-strict fails it.
- Item 6 (close): done. Verified red by making close() a no-op: Node
  hung forever (open native PCs keep the process alive), so added an
  unref'd 60 s watchdog in test/rtc/node.ts that prints `not ok` and
  exits 1; finish() clears it.
- Item 7 (npm test runs both, fails if either fails): done. npm test =
  build && test:node && test:browser. Verified exit 1 with a src
  mutation. Had to add `rootDir: ./src` to tsconfig.build.json: the
  build failed with TS5011 under TypeScript 6 before this ticket.
- Not done here (out of ticket scope): README rewrite (spec repository
  cleanup), build-example --base fix (ticket 09).
- Final: npm test exit 0 (Node 25 pass, Chromium 25 pass), lint clean.

---
