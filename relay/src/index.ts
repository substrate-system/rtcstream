/**
 * The relay: a Cloudflare Worker that introduces two WebRTC peers. A
 * WebSocket upgrade on `/<room>` joins that room. Every text message
 * from one socket is forwarded unchanged to the other sockets in the
 * room, never back to the sender. The relay does not parse or rewrite
 * messages, so peers use the stock `fromWebSocket` adapter.
 *
 * Each room is one Durable Object, addressed by name. It uses the
 * WebSocket Hibernation API, so an idle room costs nothing.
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
 * A socket that sends nothing for this long, not even a keepalive
 * ping, loses its slot when a new socket finds the room full. A
 * half-open socket (a laptop that slept without sending a close frame)
 * would otherwise hold its slot until the edge noticed the dead TCP
 * connection. `STALE_MS` in the Worker's vars overrides it.
 */
const STALE_MS = 60_000

/**
 * The keepalive. The runtime answers this exact text with `PONG`
 * without waking the room, and records when it last did.
 */
const PING = JSON.stringify({ type: 'ping' })
const PONG = JSON.stringify({ type: 'pong' })

/**
 * Per-socket state, kept in the attachment so it survives hibernation:
 * the rate window, and when the socket was last heard from.
 */
interface SocketState {
    start:number;
    count:number;
    seen:number;
    /** Closed for being stale. It may linger until the TCP side ends. */
    evicted?:boolean;
}

export interface Env {
    ROOMS:DurableObjectNamespace<Room>;
    /** Comma-separated origins that may connect. */
    ALLOWED_ORIGINS:string;
    /** Milliseconds of silence before a socket is stale. */
    STALE_MS?:string;
}

export default {
    async fetch (req:Request, env:Env):Promise<Response> {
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
    const prev = state(ws)
    const win:SocketState = now - prev.start >= RATE_WINDOW_MS ?
        { start: now, count: 0, seen: now } :
        { ...prev, seen: now }
    win.count++
    ws.serializeAttachment(win)
    return win.count <= RATE_LIMIT
}

function state (ws:WebSocket):SocketState {
    return ws.deserializeAttachment() as SocketState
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
    constructor (ctx:DurableObjectState, env:Env) {
        super(ctx, env)
        ctx.setWebSocketAutoResponse(
            new WebSocketRequestResponsePair(PING, PONG)
        )
    }

    /** The room's sockets, without those evicted for being stale. */
    private members ():WebSocket[] {
        return this.ctx.getWebSockets().filter(ws => !state(ws).evicted)
    }

    /**
     * Close the sockets that have been silent too long. A half-open
     * socket never finishes the closing handshake, so it is marked
     * evicted and no longer counts as a member.
     */
    private evictStale ():void {
        const limit = Number(this.env.STALE_MS) || STALE_MS
        const now = Date.now()
        for (const ws of this.members()) {
            const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws)
            const seen = Math.max(state(ws).seen, pinged?.getTime() ?? 0)
            if (now - seen < limit) continue
            ws.serializeAttachment({ ...state(ws), evicted: true })
            close(ws, CLOSE.STALE, 'stale')
        }
    }

    async fetch (_req:Request):Promise<Response> {
        if (this.members().length >= ROOM_CAPACITY) this.evictStale()
        if (this.members().length >= ROOM_CAPACITY) {
            return refuse(CLOSE.ROOM_FULL, 'room full')
        }
        const [client, server] = Object.values(new WebSocketPair())
        this.ctx.acceptWebSocket(server)
        // The rate window starts with the first message, so `start` is 0.
        const fresh:SocketState = { start: 0, count: 0, seen: Date.now() }
        server.serializeAttachment(fresh)
        return new Response(null, { status: 101, webSocket: client })
    }

    async webSocketMessage (
        ws:WebSocket,
        message:string|ArrayBuffer
    ):Promise<void> {
        // An evicted socket has been closed. Drop what it still sends.
        if (state(ws).evicted) return
        if (byteLength(message) > MAX_MESSAGE_BYTES) {
            return close(ws, CLOSE.TOO_LARGE, 'message too large')
        }
        if (!withinRate(ws)) {
            return close(ws, CLOSE.RATE_LIMITED, 'too many messages')
        }

        // Signal messages are JSON text. Binary frames are not part of
        // the protocol, so they are not forwarded.
        if (typeof message !== 'string') return
        for (const other of this.members()) {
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
