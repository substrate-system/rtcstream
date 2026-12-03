# 06: Deploy the relay and verify the demo in production

**What to build:** the relay runs on Cloudflare with TURN configured,
the GitHub Pages demo points at it, and two machines on different
networks connect through the public demo.

**Blocked by:** 05
**Touches:** Cloudflare account (Worker deploy, TURN key, Worker
secrets), GitHub repository variable for the relay URL, Pages workflow
run

**Status:** ready-for-human

The relay is deployed at `https://rtcstream-relay.nichoth.workers.dev`.
The remaining checks need TURN configuration and a production demo
test on two networks. Deploying from CI is out of scope.

- [ ] A Cloudflare TURN key exists, and its key id and API token are
      set as Worker secrets with Wrangler
- [x] The relay is deployed to Cloudflare and responds to HTTP requests
- [ ] The repository variable holds the deployed relay URL, and a Pages
      build uses it
- [ ] The production ICE server endpoint, called from the Pages origin,
      returns STUN plus TURN entries
- [ ] Two machines on different networks open the same room on the
      public demo, connect, and exchange a chat message
- [ ] The production relay's allowed origins include the Pages origin

On 2026-12-03, `GET /ice-servers` with the Pages origin returned 200
and the matching CORS header, but its body contained only the
Cloudflare STUN entry. TURN secrets may be absent or the credentials
API may have failed; the response does not distinguish those cases.
The screenshot shows the deployed relay responding with `Expected a
WebSocket upgrade`. The deployment command itself was not observed.

`gh variable list` returned no repository variables on 2026-12-03.
The Pages workflow reads `vars.RELAY_URL`; set it to the deployed URL
and run the workflow before checking the public demo. The successful
ICE endpoint CORS response does not by itself verify WebSocket joins.
