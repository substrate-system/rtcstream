# Example relay

A Cloudflare Worker that introduces two demo pages to each other. It is
built on `createRelay`, and [`index.ts`](./index.ts) is the whole
Worker. The main README documents the
[routes and options](../../README.md#relay-on-cloudflare), and the
[limits and close codes](../../README.md#relay).

[`wrangler.jsonc`](./wrangler.jsonc) binds the room class and sets
`ALLOWED_ORIGINS`, the comma-separated origins that may connect. To
deploy your own copy, change `name`, `ALLOWED_ORIGINS` and
`TURN_KEY_ID`.

Run the commands below from the repository root.

## Develop

```sh
npm start                      # this Worker and the demo client
npx tsc -p example/server      # type check
```

## Deploy

```sh
npm run deploy:example-server  # wrangler deploy
```

## TURN secrets

Without a TURN key and token, `/ice-servers` returns STUN only. Create
a TURN key in the Cloudflare dashboard (Realtime -> TURN). Put its id
in `TURN_KEY_ID` in `wrangler.jsonc`, then store its API token as a
Worker secret:

```sh
npx wrangler secret put TURN_API_TOKEN \
    --config ./example/server/wrangler.jsonc
```

To keep the key id out of the config too, remove `TURN_KEY_ID` from
`vars` and set it as a secret:

```sh
npx wrangler secret put TURN_KEY_ID \
    --config ./example/server/wrangler.jsonc
```

For local dev with TURN, put the same names in
`example/server/.dev.vars` (never commit it).
