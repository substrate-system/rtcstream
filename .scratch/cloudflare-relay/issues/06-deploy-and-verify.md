# 06: Deploy the relay and verify the demo in production

**What to build:** the relay runs on Cloudflare with TURN configured,
the GitHub Pages demo points at it, and two machines on different
networks connect through the public demo.

**Blocked by:** 05
**Touches:** Cloudflare account (Worker deploy, TURN key, Worker
secrets), GitHub repository variable for the relay URL, Pages workflow
run

**Status:** ready-for-human

Needs the maintainer's Cloudflare account and two machines, so it is
not agent work. Deploying from CI is out of scope.

- [ ] A Cloudflare TURN key exists, and its key id and API token are
      set as Worker secrets with Wrangler
- [ ] `npm run deploy:relay` (from ticket 02) deploys the relay
- [ ] The repository variable holds the deployed relay URL, and a Pages
      build uses it
- [ ] The production ICE server endpoint, called from the Pages origin,
      returns STUN plus TURN entries
- [ ] Two machines on different networks open the same room on the
      public demo, connect, and exchange a chat message
- [ ] The production relay's allowed origins include the Pages origin
