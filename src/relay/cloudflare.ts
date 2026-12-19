/**
 * A relay for Cloudflare Workers. `createRelay` returns a Durable
 * Object room class and the Worker routes that go with it.
 *
 * A WebSocket upgrade on `/<room>` joins that room. Every text message
 * from one socket is forwarded unchanged to the other sockets in the
 * room. Each room is one Durable Object, addressed by name. It uses the
 * WebSocket Hibernation API, so an idle room costs nothing.
 *
 * `GET /ice-servers` returns the ICE servers a page should use:
 * Cloudflare STUN, plus short-lived Cloudflare TURN credentials when
 * the relay has a TURN key. The key and token stay in the Worker.
 *
 * Nothing is imported from the Workers runtime. The parts of it the
 * relay uses are typed here, so the declarations need no Workers types.
 */
import {
    CLOSE,
    LIMITS,
    PING,
    PONG,
    isAllowedOrigin,
    isRoomName,
    isStale,
    rateStep,
    type IceServer
} from './index.js'

/** A server-side WebSocket in a Worker. */
export interface RelaySocket {
    accept():void;
    send(data:string):void;
    close(code?:number, reason?:string):void;
    serializeAttachment(value:unknown):void;
    deserializeAttachment():unknown;
}

/** The parts of `DurableObjectState` a room uses. */
export interface RoomState {
    acceptWebSocket(ws:RelaySocket):void;
    getWebSockets():RelaySocket[];
    setWebSocketAutoResponse(pair:object):void;
    getWebSocketAutoResponseTimestamp(ws:RelaySocket):Date|null;
}

/** The parts of a `DurableObjectNamespace` the relay uses. */
interface RoomNamespace {
    idFromName(name:string):unknown;
    get(id:unknown):{ fetch(req:Request):Promise<Response> };
}

/** Globals that exist only in the Workers runtime. */
interface WorkersGlobals {
    WebSocketPair:new () => { 0:RelaySocket; 1:RelaySocket };
    WebSocketRequestResponsePair:new (
        request:string,
        response:string
    ) => object;
}

/** A Cloudflare TURN key. */
export interface TurnKey {
    keyId:string;
    token:string;
}

export interface RelayOptions<E extends object> {
    /**
     * The origins that may connect: a list, compared exactly, or a
     * function. A request with no `Origin` is always refused.
     */
    allowedOrigins:readonly string[]|((origin:string, env:E) => boolean);
    /** Sockets per room. */
    capacity?:number;
    /** Largest message, in UTF-8 bytes. */
    maxMessageBytes?:number;
    /** Most messages one socket may send in one fixed window. */
    rate?:{ limit:number; windowMs:number };
    /** Silence after which a socket may lose its slot. */
    staleMs?:number;
    /**
     * The TURN key, or null for STUN only. Defaults to the
     * `TURN_KEY_ID` and `TURN_API_TOKEN` values in `env`.
     */
    turn?:(env:E) => TurnKey|null;
    /** Base URL of Cloudflare's TURN credentials API. */
    turnApi?:string|((env:E) => string);
    /** Name of the Durable Object binding for `Room`. */
    binding?:string;
}

/** One room, as a Durable Object. */
export interface RelayRoom {
    fetch(req:Request):Promise<Response>;
    webSocketMessage(
        ws:RelaySocket,
        message:string|ArrayBuffer
    ):Promise<void>;
    webSocketClose(
        ws:RelaySocket,
        code:number,
        reason:string
    ):Promise<void>;
}

export interface Relay<E extends object> {
    /** The Durable Object class. Export it from the Worker. */
    Room:new (ctx:RoomState, env:E) => RelayRoom;
    /** The default routes: `/<room>` and `/ice-servers`. */
    fetch(req:Request, env:E):Promise<Response>;
    /** Join a socket upgrade to a room. */
    join(req:Request, env:E, room:string):Promise<Response>;
    /** Answer a request for the ICE servers. */
    iceServers(req:Request, env:E):Promise<Response>;
}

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

const STUN:IceServer = { urls: 'stun:stun.cloudflare.com:3478' }
const DEFAULT_TURN_API = 'https://rtc.live.cloudflare.com/v1'

/**
 * How long a TURN credential is valid, in seconds. Long enough for a
 * session, short enough that a leaked one is of little use.
 */
const TURN_TTL = 2 * 60 * 60

/**
 * Build a relay for Cloudflare Workers.
 */
export function createRelay<E extends object = Record<string, unknown>> (
    opts:RelayOptions<E>
):Relay<E> {
    const {
        allowedOrigins,
        capacity = LIMITS.capacity,
        maxMessageBytes = LIMITS.maxMessageBytes,
        rate = LIMITS.rate,
        staleMs = LIMITS.staleMs,
        turn = envTurnKey,
        turnApi = DEFAULT_TURN_API,
        binding = 'ROOMS'
    } = opts

    function allows (origin:string, env:E):boolean {
        return typeof allowedOrigins === 'function' ?
            allowedOrigins(origin, env) :
            isAllowedOrigin(origin, allowedOrigins)
    }

    /**
     * One room. Holds the room's sockets through the Hibernation API,
     * so the object can be evicted between messages without dropping
     * them.
     */
    class Room implements RelayRoom {
        private ctx:RoomState

        constructor (ctx:RoomState, _env:E) {
            this.ctx = ctx
            const { WebSocketRequestResponsePair } = workers()
            // The runtime answers a ping without waking the room, and
            // records when it last did.
            ctx.setWebSocketAutoResponse(
                new WebSocketRequestResponsePair(PING, PONG)
            )
        }

        /** The room's sockets, without those evicted for being stale. */
        private members ():RelaySocket[] {
            return this.ctx.getWebSockets()
                .filter(ws => !state(ws).evicted)
        }

        /**
         * Close the sockets that have been silent too long. A half-open
         * socket never finishes the closing handshake, so it is marked
         * evicted and no longer counts as a member.
         */
        private evictStale ():void {
            const now = Date.now()
            for (const ws of this.members()) {
                const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws)
                const heard = {
                    lastSeen: state(ws).seen,
                    lastPing: pinged?.getTime()
                }
                if (!isStale(heard, now, staleMs)) continue
                ws.serializeAttachment({ ...state(ws), evicted: true })
                close(ws, CLOSE.STALE, 'stale')
            }
        }

        async fetch (_req:Request):Promise<Response> {
            if (this.members().length >= capacity) this.evictStale()
            if (this.members().length >= capacity) {
                return refuse(CLOSE.ROOM_FULL, 'room full')
            }
            const [client, server] = socketPair()
            this.ctx.acceptWebSocket(server)
            // The rate window starts with the first message.
            const fresh:SocketState = {
                start: 0,
                count: 0,
                seen: Date.now()
            }
            server.serializeAttachment(fresh)
            return upgrade(client)
        }

        async webSocketMessage (
            ws:RelaySocket,
            message:string|ArrayBuffer
        ):Promise<void> {
            const prev = state(ws)
            // An evicted socket has been closed. Drop what it still sends.
            if (prev.evicted) return
            if (byteLength(message) > maxMessageBytes) {
                return close(ws, CLOSE.TOO_LARGE, 'message too large')
            }
            const now = Date.now()
            const step = rateStep(prev, now, rate)
            ws.serializeAttachment({ ...step.window, seen: now })
            if (!step.allowed) {
                return close(ws, CLOSE.RATE_LIMITED, 'too many messages')
            }

            // Signal messages are JSON text. Binary frames are not part
            // of the protocol, so they are not forwarded.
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
            ws:RelaySocket,
            code:number,
            reason:string
        ):Promise<void> {
            // Complete the closing handshake. Once closed, the socket is
            // no longer in `getWebSockets()`, so its slot is free.
            // 1005 and 1006 mean "no code" and may not be sent.
            const reply = code === 1005 || code === 1006 ? 1000 : code
            close(ws, reply, reason)
        }
    }

    async function join (
        req:Request,
        env:E,
        room:string
    ):Promise<Response> {
        if (!isUpgrade(req)) return upgradeRequired()
        const origin = req.headers.get('Origin')
        if (!origin || !allows(origin, env)) {
            return new Response('Origin not allowed', { status: 403 })
        }
        if (!room) return new Response('Missing room', { status: 404 })
        if (!isRoomName(room)) return refuse(CLOSE.BAD_ROOM, 'bad room')

        const rooms = (env as Record<string, unknown>)[binding] as
            RoomNamespace
        return rooms.get(rooms.idFromName(room)).fetch(req)
    }

    /**
     * Only allowed origins get an answer, with a CORS header for that
     * origin. Others are refused before any TURN credentials are made.
     */
    async function iceServers (req:Request, env:E):Promise<Response> {
        const origin = req.headers.get('Origin')
        if (!origin || !allows(origin, env)) {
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

        const key = turn(env)
        const servers = [STUN]
        if (key) {
            const api = typeof turnApi === 'function' ?
                turnApi(env) :
                turnApi
            servers.push(...await turnServers(api, key))
        }
        return Response.json(servers, { headers })
    }

    async function route (req:Request, env:E):Promise<Response> {
        const path = new URL(req.url).pathname
        // Route on the upgrade first, so a room may be named
        // `ice-servers` too.
        if (isUpgrade(req)) return join(req, env, path.slice(1))
        if (path === '/ice-servers') return iceServers(req, env)
        return upgradeRequired()
    }

    return { Room, fetch: route, join, iceServers }
}

function isUpgrade (req:Request):boolean {
    return req.headers.get('Upgrade')?.toLowerCase() === 'websocket'
}

function upgradeRequired ():Response {
    return new Response('Expected a WebSocket upgrade', { status: 426 })
}

function envTurnKey (env:object):TurnKey|null {
    const { TURN_KEY_ID: keyId, TURN_API_TOKEN: token } =
        env as { TURN_KEY_ID?:string; TURN_API_TOKEN?:string }
    return keyId && token ? { keyId, token } : null
}

/**
 * Ask Cloudflare for short-lived TURN credentials. Returns only the
 * entries that carry credentials (the API's STUN entries duplicate
 * `STUN`). Returns none when the API fails, so the page still gets
 * STUN.
 */
async function turnServers (
    api:string,
    { keyId, token }:TurnKey
):Promise<IceServer[]> {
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
        const body = await res.json() as { iceServers?:unknown }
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

function workers ():WorkersGlobals {
    return globalThis as unknown as WorkersGlobals
}

/** The client end and the server end of a new WebSocket. */
function socketPair ():[RelaySocket, RelaySocket] {
    const { WebSocketPair } = workers()
    const pair = new WebSocketPair()
    return [pair[0], pair[1]]
}

function upgrade (client:RelaySocket):Response {
    // `webSocket` is a Workers addition to `ResponseInit`.
    return new Response(null, {
        status: 101,
        webSocket: client
    } as ResponseInit)
}

/**
 * Accept a socket and close it at once with an application close code.
 * A browser cannot read the HTTP status of a refused upgrade, but it
 * can read a close code. The socket never joins a room.
 */
function refuse (code:number, reason:string):Response {
    const [client, server] = socketPair()
    server.accept()
    server.close(code, reason)
    return upgrade(client)
}

function byteLength (message:string|ArrayBuffer):number {
    return typeof message === 'string' ?
        new TextEncoder().encode(message).byteLength :
        message.byteLength
}

function state (ws:RelaySocket):SocketState {
    return ws.deserializeAttachment() as SocketState
}

/**
 * Close a socket, ignoring a socket that is already closing.
 */
function close (ws:RelaySocket, code:number, reason:string):void {
    try {
        ws.close(code, reason)
    } catch (_err) {
        // already closed
    }
}
