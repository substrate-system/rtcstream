/**
 * The relay: a Cloudflare Worker that introduces two WebRTC peers. A
 * WebSocket upgrade on `/<room>` joins that room. Every text message
 * from one socket is forwarded unchanged to the other sockets in the
 * room, never back to the sender. The relay does not parse or rewrite
 * messages, so peers use the stock `fromWebSocket` adapter.
 *
 * Each room is one Durable Object, addressed by name. It uses the
 * WebSocket Hibernation API, so an idle room costs nothing.
 *
 * `GET /ice-servers` returns the `IceServer[]` a page should use:
 * Cloudflare STUN, plus short-lived Cloudflare TURN credentials when
 * the TURN secrets are set. The TURN key and token stay in the Worker.
 */
import { DurableObject } from 'cloudflare:workers'
import { CLOSE } from './close-codes.js'

// Module-level constants stay unexported: workerd treats every named
// export of the main module as an entrypoint.

/** Sockets per room. */
const ROOM_CAPACITY = 2

/**
 * A room name, as it appears in the request path: 1 to 64 ASCII
 * letters, digits, `-` or `_`. A percent-escape is not allowed.
 */
const ROOM_NAME = /^[A-Za-z0-9_-]{1,64}$/

/**
 * Largest message, in bytes. An SDP description is a few KB, so this
 * leaves plenty of room.
 */
const MAX_MESSAGE_BYTES = 16 * 1024

/**
 * Most messages one socket may send in one rate window. Setting up a
 * connection takes a hello, a description and a few dozen candidates.
 */
const RATE_LIMIT = 100
const RATE_WINDOW_MS = 10_000

/**
 * A socket's rate window, kept in its attachment so it survives
 * hibernation.
 */
interface RateWindow {
    start:number;
    count:number;
}

export interface Env {
    ROOMS:DurableObjectNamespace<Room>;
    /** Comma-separated origins that may connect. */
    ALLOWED_ORIGINS:string;
    /** Secret: the Cloudflare TURN key id. */
    TURN_KEY_ID?:string;
    /** Secret: the Cloudflare TURN key's API token. */
    TURN_API_TOKEN?:string;
    /**
     * Base URL of Cloudflare's TURN credentials API. Tests point it at
     * a local stub. Defaults to `DEFAULT_TURN_API`.
     */
    TURN_API?:string;
}

/** The shape of a browser's `RTCIceServer`. */
interface IceServer {
    urls:string|string[];
    username?:string;
    credential?:string;
}

const STUN:IceServer = { urls: 'stun:stun.cloudflare.com:3478' }
const DEFAULT_TURN_API = 'https://rtc.live.cloudflare.com/v1'

/**
 * How long a TURN credential is valid, in seconds. Long enough for a
 * demo session, short enough that a leaked one is of little use.
 */
const TURN_TTL = 2 * 60 * 60

export default {
    async fetch (req:Request, env:Env):Promise<Response> {
        if (new URL(req.url).pathname === '/ice-servers') {
            return iceServersRoute(req, env)
        }

        if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
            return new Response('Expected a WebSocket upgrade', {
                status: 426
            })
        }

        const origin = req.headers.get('Origin')
        if (!origin || !allowedOrigins(env).has(origin)) {
            return new Response('Origin not allowed', { status: 403 })
        }

        const name = new URL(req.url).pathname.slice(1)
        if (!name) return new Response('Missing room', { status: 404 })
        if (!ROOM_NAME.test(name)) return refuse(CLOSE.BAD_ROOM, 'bad room')

        return env.ROOMS.get(env.ROOMS.idFromName(name)).fetch(req)
    }
} satisfies ExportedHandler<Env>

/**
 * `GET /ice-servers`. Only allowed origins get an answer, with a CORS
 * header for that origin. Others are refused before any TURN
 * credentials are made.
 */
async function iceServersRoute (req:Request, env:Env):Promise<Response> {
    const origin = req.headers.get('Origin')
    if (!origin || !allowedOrigins(env).has(origin)) {
        return new Response('Origin not allowed', {
            status: 403,
            headers: { Vary: 'Origin' }
        })
    }

    const headers = {
        'Access-Control-Allow-Origin': origin,
        'Cache-Control': 'no-store',
        Vary: 'Origin'
    }
    if (req.method !== 'GET') {
        return new Response('Method not allowed', {
            status: 405,
            headers: { ...headers, Allow: 'GET' }
        })
    }

    return Response.json([STUN, ...await turnServers(env)], { headers })
}

/**
 * Ask Cloudflare for short-lived TURN credentials. Returns only the
 * entries that carry credentials (the API's STUN entries duplicate
 * `STUN`). Returns none when the secrets are not set, or when the API
 * fails, so the page still gets STUN.
 */
async function turnServers (env:Env):Promise<IceServer[]> {
    const keyId = env.TURN_KEY_ID
    const token = env.TURN_API_TOKEN
    if (!keyId || !token) return []

    const api = env.TURN_API || DEFAULT_TURN_API
    try {
        const res = await fetch(
            `${api}/turn/keys/${encodeURIComponent(keyId)}` +
                '/credentials/generate-ice-servers',
            {
                method: 'POST',
                headers: {
                    Authorization: 'Bearer ' + token,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ ttl: TURN_TTL })
            }
        )
        if (!res.ok) {
            // The status only; the request carries the token.
            console.error('TURN credentials request failed: ' + res.status)
            return []
        }
        const body = await res.json<{ iceServers?:unknown }>()
        const list = Array.isArray(body.iceServers) ?
            body.iceServers :
            [body.iceServers]
        return list.filter(isTurnServer)
    } catch (err) {
        console.error('TURN credentials request failed: ' +
            (err instanceof Error ? err.name : 'unknown error'))
        return []
    }
}

function isTurnServer (s:unknown):s is IceServer {
    if (!s || typeof s !== 'object') return false
    const { urls, username, credential } = s as Record<string, unknown>
    return (typeof urls === 'string' || Array.isArray(urls)) &&
        typeof username === 'string' &&
        typeof credential === 'string'
}

function allowedOrigins (env:Env):Set<string> {
    return new Set(
        (env.ALLOWED_ORIGINS ?? '')
            .split(',')
            .map(s => s.trim())
            .filter(Boolean)
    )
}

/**
 * Accept a socket and close it at once with an application close code.
 * A browser cannot read the HTTP status of a refused upgrade, but it
 * can read a close code. The socket never joins a room.
 */
function refuse (code:number, reason:string):Response {
    const [client, server] = Object.values(new WebSocketPair())
    server.accept()
    server.close(code, reason)
    return new Response(null, { status: 101, webSocket: client })
}

function byteLength (message:string|ArrayBuffer):number {
    return typeof message === 'string' ?
        new TextEncoder().encode(message).byteLength :
        message.byteLength
}

/**
 * Count one message against the socket's rate window. False when the
 * socket is over the cap.
 */
function withinRate (ws:WebSocket):boolean {
    const now = Date.now()
    const prev = ws.deserializeAttachment() as RateWindow|null
    const win:RateWindow = (!prev || now - prev.start >= RATE_WINDOW_MS) ?
        { start: now, count: 0 } :
        prev
    win.count++
    ws.serializeAttachment(win)
    return win.count <= RATE_LIMIT
}

/**
 * Close a socket, ignoring a socket that is already closing.
 */
function close (ws:WebSocket, code:number, reason:string):void {
    try {
        ws.close(code, reason)
    } catch (_err) {
        // already closed
    }
}

/**
 * One room. Holds the room's sockets through the Hibernation API, so
 * the object can be evicted between messages without dropping them.
 */
export class Room extends DurableObject<Env> {
    async fetch (_req:Request):Promise<Response> {
        if (this.ctx.getWebSockets().length >= ROOM_CAPACITY) {
            return refuse(CLOSE.ROOM_FULL, 'room full')
        }
        const [client, server] = Object.values(new WebSocketPair())
        this.ctx.acceptWebSocket(server)
        return new Response(null, { status: 101, webSocket: client })
    }

    async webSocketMessage (
        ws:WebSocket,
        message:string|ArrayBuffer
    ):Promise<void> {
        if (byteLength(message) > MAX_MESSAGE_BYTES) {
            return close(ws, CLOSE.TOO_LARGE, 'message too large')
        }
        if (!withinRate(ws)) {
            return close(ws, CLOSE.RATE_LIMITED, 'too many messages')
        }

        // Signal messages are JSON text. Binary frames are not part of
        // the protocol, so they are not forwarded.
        if (typeof message !== 'string') return
        for (const other of this.ctx.getWebSockets()) {
            if (other === ws) continue
            try {
                other.send(message)
            } catch (_err) {
                // the other socket is closing; it leaves the room
            }
        }
    }

    async webSocketClose (
        ws:WebSocket,
        code:number,
        reason:string
    ):Promise<void> {
        // Complete the closing handshake. Once closed, the socket is no
        // longer in `getWebSockets()`, so its slot is free.
        // 1005 and 1006 mean "no code" and may not be sent.
        const reply = code === 1005 || code === 1006 ? 1000 : code
        close(ws, reply, reason)
    }
}
