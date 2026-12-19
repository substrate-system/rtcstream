/**
 * The demo's relay: a Cloudflare Worker built on `createRelay`. See
 * README.md. An app would import from the
 * `@substrate-system/rtcstream/relay` subpaths instead of `src/`.
 */
import { createRelay } from '../../src/relay/cloudflare.js'
import { isAllowedOrigin } from '../../src/relay/index.js'

const relay = createRelay<{ ALLOWED_ORIGINS?:string }>({
    allowedOrigins: (origin, env) => isAllowedOrigin(
        origin,
        (env.ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim())
    )
})

// No other named exports: workerd treats each one as an entrypoint.
export const Room = relay.Room
export default { fetch: relay.fetch }
