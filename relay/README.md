# Relay

A Cloudflare Worker that does signaling for the demo. It is not part
of the published package.

## Rooms

A WebSocket upgrade on `/<room>` joins that room. Every text message
from one socket goes unchanged to the other socket in the room, never
back to the sender. Requests from an origin outside `ALLOWED_ORIGINS`
(in `wrangler.jsonc`) are refused.

## ICE servers

`GET /ice-servers` returns the ICE servers a page should use, as an
`RTCIceServer[]` JSON body:

```js
const res = await fetch('https://<relay>/ice-servers')
const iceServers = await res.json()
const pc = new RTCPeerConnection({ iceServers })
```

- The list always starts with Cloudflare STUN,
  `stun:stun.cloudflare.com:3478`.
- When the TURN secrets are set, the relay asks Cloudflare's TURN
  credentials API for short-lived credentials and adds the TURN
  entries it returns. The key id and token never leave the Worker.
- When the secrets are not set (local dev, tests), or the credentials
  API fails, the list is STUN only.
- TURN credentials last 2 hours. That covers a demo session, and a
  leaked credential stops working soon after.
- Only allowed origins get an answer, with an
  `Access-Control-Allow-Origin` header for that origin. Others get a
  403 with no CORS header, and no credentials are made for them.

### TURN secrets

Create a TURN key in the Cloudflare dashboard (Realtime -> TURN), then
set its id and API token as Worker secrets:

```sh
npx wrangler secret put TURN_KEY_ID --config ./relay/wrangler.jsonc
npx wrangler secret put TURN_API_TOKEN --config ./relay/wrangler.jsonc
```

For local dev with TURN, put the same names in `relay/.dev.vars`
(never commit it).

## Develop

```sh
npx tsc -p relay     # type check
npm run test:relay   # tests, in Miniflare
npm run deploy:relay # deploy
```
