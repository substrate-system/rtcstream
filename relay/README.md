# Relay

A Cloudflare Worker that introduces two demo pages to each other. A
WebSocket upgrade on `/<room>` joins that room. Each text message from
one socket goes unchanged to the other socket in the room, never back
to the sender. Each room is one Durable Object, using the WebSocket
Hibernation API.

The relay serves the demo only. It is not part of the published
package.

## Limits

The origin allowlist stops browsers on other sites, but a script can
send any `Origin` header. These caps bound what a scripted client can
do.

| Limit | Value | When exceeded |
| --- | --- | --- |
| Origins | `ALLOWED_ORIGINS` in `wrangler.jsonc` | upgrade refused (403) |
| Sockets per room | 2 | the new socket is closed with 4000 |
| Message size | 16 KiB (UTF-8 bytes) | the sender is closed with 4001 |
| Message rate | 100 messages per 10 s window, per socket | the sender is closed with 4002 |
| Room name | 1 to 64 of `A-Z a-z 0-9 - _` | the socket is closed with 4003 |
| Silence | 60 s with no message and no ping (`STALE_MS`) | if a new socket finds the room full, the silent socket is closed with 4004 and the new one joins |

The rate window is fixed: it starts with a socket's first message and
resets 10 s later. Binary frames count toward the size and rate caps,
but are never forwarded.

## Keepalive

A socket that sends the text `{"type":"ping"}` gets `{"type":"pong"}`
back. The runtime answers it without waking the room, and it is never
forwarded or counted against the rate cap. A client should ping well
inside the stale limit (every 20 s, say) for as long as it wants to
keep its slot.

Without a keepalive, a half-open socket (a laptop that slept or lost
its network without sending a close frame) would hold its slot until
the edge noticed the dead connection, and a peer that reconnects would
keep getting 4000. With it, a socket silent for longer than the stale
limit gives up its slot to the next socket that finds the room full. A
quiet socket in a room with a free slot is never closed.

`STALE_MS` in the Worker's vars overrides the 60 s limit. The relay
tests set it to 1 s.

## Close codes

A browser cannot read the HTTP status of a refused upgrade, so the
relay accepts the socket and then closes it with an application close
code. The codes are exported as `CLOSE` from `src/close-codes.ts`,
which has no Workers types, so the demo can import the same values.

| Code | Name | Meaning |
| --- | --- | --- |
| 4000 | `ROOM_FULL` | The room already holds two sockets. Try another room, or retry once a socket leaves. |
| 4001 | `TOO_LARGE` | A message was over 16 KiB. |
| 4002 | `RATE_LIMITED` | The socket sent more than 100 messages in 10 s. |
| 4003 | `BAD_ROOM` | The room name is too long or uses a disallowed character. |
| 4004 | `STALE` | The socket sent nothing, not even a ping, for longer than the stale limit, and a new socket needed its slot. |

A missing room (`/`) gets a plain 404, and a request that is not a
WebSocket upgrade gets 426.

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
npx tsc -p relay       # type check
npm run test:relay     # run the relay tests in Miniflare
npm run deploy:relay   # wrangler deploy
```
