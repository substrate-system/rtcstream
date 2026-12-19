/**
 * The Worker the relay tests run against, built on `createRelay`.
 * `run.mjs` starts it with Wrangler's test harness.
 */
import { createRelay } from '../../../src/relay/cloudflare.js'

interface Env {
    /** Overrides the TURN credentials API: the runner's local stub. */
    TURN_API?:string;
    /** The custom relay allows any origin that ends with this. */
    ORIGIN_SUFFIX:string;
}

// Every relay here must use this, or a run with TURN secrets would
// call Cloudflare's real API.
function turnApi (env:Env):string {
    return env.TURN_API || 'https://rtc.live.cloudflare.com/v1'
}

const relay = createRelay<Env>({
    allowedOrigins: ['http://localhost:5173'],
    // Short, so a test can see a silent socket evicted without a long
    // wait.
    staleMs: 1000,
    turnApi
})

// A second relay with its own room class and binding, for the option
// tests. It is mounted under `/custom/`.
const custom = createRelay<Env>({
    allowedOrigins: (origin, env) => {
        return origin === 'http://localhost:5173' ||
            origin.endsWith(env.ORIGIN_SUFFIX)
    },
    binding: 'CUSTOM_ROOMS',
    capacity: 3,
    maxMessageBytes: 64,
    rate: { limit: 5, windowMs: 10_000 },
    turn: () => null,
    turnApi
})

function route (req:Request, env:Env):Promise<Response> {
    const [, mount, kind, name] = new URL(req.url).pathname.split('/')
    if (mount !== 'custom') return relay.fetch(req, env)
    if (kind === 'signal') return custom.join(req, env, name ?? '')
    if (kind === 'ice') return custom.iceServers(req, env)
    return Promise.resolve(new Response('Not found', { status: 404 }))
}

// Only the default handler and Durable Object classes may be exported:
// workerd treats every named export as an entrypoint.
export const Room = relay.Room
export const CustomRoom = custom.Room
export default { fetch: route }
