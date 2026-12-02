# Relay

A Cloudflare Worker that introduces two demo pages to each other. A
WebSocket upgrade on `/<room>` joins that room. Each text message from
one socket goes unchanged to the other socket in the room, never back
to the sender. Each room is one Durable Object, using the WebSocket
Hibernation API.

The relay serves the demo only. It is not part of the published
package.

```sh
npm run test:relay     # run the relay tests in Miniflare
npm run deploy:relay   # wrangler deploy
```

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

The rate window is fixed: it starts with a socket's first message and
resets 10 s later. Binary frames count toward the size and rate caps,
but are never forwarded.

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

A missing room (`/`) gets a plain 404, and a request that is not a
WebSocket upgrade gets 426.
