# 04: ICE server endpoint on the relay

**What to build:** an HTTP endpoint on the relay Worker returns the ICE
servers a page should use, as an `RTCIceServer[]`-shaped JSON body. It
always includes Cloudflare STUN. When TURN secrets are configured it
adds short-lived Cloudflare TURN credentials. The TURN key and token
never leave the Worker.

**Blocked by:** 02
**Touches:** `relay/` (Worker route, Wrangler config for secret names),
the relay test runner and test file from ticket 02 (Miniflare outbound
fetch stub), the relay README section

**Status:** ready-for-agent

Notes:

- Always includes `stun:stun.cloudflare.com:3478`.
- When the TURN key id and API token are set as Worker secrets, call
  Cloudflare's TURN credentials API and include the TURN entries it
  returns. When they are not set (local dev, tests), return STUN only.
- Credential lifetime is the builder's call: long enough for a demo
  session, short enough that a leaked credential is of little use.
  Record it in the relay README section, with the `wrangler secret put`
  commands.
- CORS is limited to the origin allowlist from ticket 02.
- In tests, stub Cloudflare's credentials API through Miniflare's
  outbound fetch hook. Never call the real API from tests.
- Ticket 03 also edits the Worker. If both run in parallel, expect a
  small merge.

- [ ] With no TURN secrets set, the endpoint returns only the
      Cloudflare STUN entry
- [ ] With TURN secrets set and the credentials API stubbed, the
      endpoint returns the STUN entry plus the stubbed TURN entries
- [ ] The response carries a CORS header for an allowed origin, and
      none for a disallowed origin
- [ ] Neither the TURN key id nor the API token appears in any
      response body or header
