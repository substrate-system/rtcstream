/**
 * The relay protocol: the parts that do not depend on a platform, so
 * a relay and its clients share one definition, plus the client side.
 * Nothing here opens a socket.
 */
import {
    fromWebSocket,
    type AdapterOptions,
    type Signaling,
    type SignalMessage,
    type WebSocketLike
} from '../signaling.js'
import {
    connect,
    type ConnectOptions,
    type Connection
} from '../index.js'

export type { WebSocketLike }

/**
 * Application close codes a relay sends. A browser cannot read the
 * HTTP status of a refused upgrade, so a relay accepts the socket and
 * then closes it with one of these.
 */
export const CLOSE = {
    /** The room is at capacity. */
    ROOM_FULL: 4000,
    /** A message was over the size cap. */
    TOO_LARGE: 4001,
    /** The socket sent faster than the rate cap. */
    RATE_LIMITED: 4002,
    /** The room name is too long or uses a disallowed character. */
    BAD_ROOM: 4003,
    /**
     * The socket sent nothing, not even a keepalive ping, for too
     * long, and a new socket needed its slot.
     */
    STALE: 4004
} as const

/** The keepalive a peer sends to keep its slot in a room. */
export const PING = JSON.stringify({ type: 'ping' })

/** The relay's answer to `PING`. */
export const PONG = JSON.stringify({ type: 'pong' })

/** The default limits of a relay. */
export const LIMITS = {
    /** Sockets per room. */
    capacity: 2,
    /** Largest message, in UTF-8 bytes. */
    maxMessageBytes: 16 * 1024,
    /** Most messages one socket may send in one fixed window. */
    rate: { limit: 100, windowMs: 10_000 },
    /** Silence after which a socket may lose its slot. */
    staleMs: 60_000
} as const

/** The shape of a browser's `RTCIceServer`. */
export interface IceServer {
    urls:string|string[];
    username?:string;
    credential?:string;
}

/**
 * One socket's rate window: when it started, and how many messages it
 * has counted. A socket that has sent nothing has a `count` of 0.
 */
export interface RateWindow {
    start:number;
    count:number;
}

/**
 * Whether a request's `Origin` is one of `allowed`, compared exactly.
 * A request with no origin is not allowed.
 */
export function isAllowedOrigin (
    origin:string|null|undefined,
    allowed:readonly string[]
):boolean {
    return !!origin && allowed.includes(origin)
}

const ROOM_NAME = /^[A-Za-z0-9_-]{1,64}$/

/**
 * Whether `name` is a valid room name: 1 to 64 ASCII letters, digits,
 * `-` or `_`. Pass the name as it appears in the request path. A
 * percent-escape is not allowed.
 */
export function isRoomName (name:string):boolean {
    return ROOM_NAME.test(name)
}

/**
 * Count one message, sent at `now`, against a socket's rate window.
 * The window is fixed: it starts with a message and ends `windowMs`
 * later. Store the returned `window` for the next call. `allowed` is
 * false when the message is over the limit.
 */
export function rateStep (
    window:RateWindow,
    now:number,
    rate:{ limit:number; windowMs:number } = LIMITS.rate
):{ window:RateWindow; allowed:boolean } {
    const fresh = window.count === 0 || now - window.start >= rate.windowMs
    const next = fresh ?
        { start: now, count: 1 } :
        { start: window.start, count: window.count + 1 }
    return { window: next, allowed: next.count <= rate.limit }
}

/**
 * Whether a socket has been silent for `staleMs` or longer at `now`.
 * `lastSeen` is when it joined or last sent a message, and `lastPing`
 * is when its keepalive was last answered, if ever. Either one being
 * recent keeps the socket.
 */
export function isStale (
    { lastSeen, lastPing }:{ lastSeen:number; lastPing?:number|null },
    now:number,
    staleMs:number = LIMITS.staleMs
):boolean {
    return now - Math.max(lastSeen, lastPing ?? lastSeen) >= staleMs
}

const OPEN = 1
const CLOSED = 3
const DEFAULT_PING_MS = 20_000

export interface RelaySignalingOptions<T = unknown> extends AdapterOptions<T> {
    /** Milliseconds between keepalive pings. Default 20 000. */
    pingMs?:number;
    /**
     * Aborting ends the session: the keepalive stops, and the readable
     * and `admitted` fail with the abort reason. The socket stays open.
     */
    signal?:AbortSignal;
}

export interface RelaySignaling extends Signaling {
    /** Resolves when the relay answers the first ping. */
    admitted:Promise<void>;
}

/**
 * Signaling over a socket to a relay room: `fromWebSocket`, plus the
 * relay's keepalive, admission and close codes. One call covers one
 * socket session. The first `close` (or an aborted `signal`) fails the
 * signaling, and nothing the socket does afterwards is seen. The
 * socket is never opened or closed here.
 */
export function relaySignaling<T = unknown> (
    ws:WebSocketLike,
    opts:RelaySignalingOptions<T> = {}
):RelaySignaling {
    return relaySession(ws, opts).signaling
}

/**
 * `relaySignaling`, plus `end(err)`, which ends the session early.
 */
function relaySession<T> (
    ws:WebSocketLike,
    opts:RelaySignalingOptions<T>
):{ signaling:RelaySignaling; end:(err:unknown) => void } {
    const { pingMs = DEFAULT_PING_MS, signal } = opts
    let over = false

    let admit!:() => void
    let refuse!:(err:unknown) => void
    const admitted = new Promise<void>((resolve, reject) => {
        admit = resolve
        refuse = reject
    })
    // callers that only read the signaling see the same error there
    admitted.catch(() => {})

    // `pong` is taken off the socket here, so the caller's `decode` and
    // `filter` never see it
    const listeners = new Set<(ev:any) => void>()
    const onMessage = (ev:{ data:unknown }) => {
        if (ev.data === PONG) admit()
        else listeners.forEach(listener => listener(ev))
    }

    const inner = fromWebSocket<T>({
        // closed once the session is over, even if the socket reconnects
        get readyState () { return over ? CLOSED : ws.readyState },
        send: data => ws.send(data),
        addEventListener (type, listener) {
            if (type === 'message') listeners.add(listener)
            else ws.addEventListener(type, listener)
        },
        removeEventListener (type, listener) {
            if (type === 'message') listeners.delete(listener)
            else ws.removeEventListener(type, listener)
        }
    }, opts)

    let fail!:(err:unknown) => void
    const readable = inner.readable.pipeThrough(
        new TransformStream<SignalMessage, SignalMessage>({
            start (controller) {
                fail = err => controller.error(err)
            }
        })
    )

    let timer:ReturnType<typeof setInterval>|undefined
    // only an open socket: a reconnecting socket queues anything else,
    // and replays it into its next session
    const ping = () => {
        if (ws.readyState === OPEN) ws.send(PING)
    }
    const keepalive = () => {
        ping()
        timer = setInterval(ping, pingMs)
    }
    const end = (err:unknown) => {
        if (over) return
        over = true
        clearInterval(timer)
        ws.removeEventListener('open', keepalive)
        ws.removeEventListener('message', onMessage)
        ws.removeEventListener('close', onClose)
        signal?.removeEventListener('abort', onAbort)
        refuse(err)
        fail(err)
    }
    const onClose = (ev:{ code:number }) => end(closeError(ev.code))
    const onAbort = () => end(signal!.reason)

    if (signal?.aborted) {
        onAbort()
    } else if (ws.readyState === CLOSED) {
        // a closed socket fires no more events
        end(new Error('The relay socket is closed'))
    } else {
        ws.addEventListener('message', onMessage)
        ws.addEventListener('close', onClose)
        signal?.addEventListener('abort', onAbort)
        if (ws.readyState === OPEN) keepalive()
        else ws.addEventListener('open', keepalive)
    }

    return {
        signaling: { readable, writable: inner.writable, admitted },
        end
    }
}

/**
 * The error for a closed relay socket. A 4000-range code means the
 * relay refused or dropped the socket.
 */
function closeError (code:number):Error {
    const err = new Error(`The relay socket closed with code ${code}`)
    if (code >= 4000 && code <= 4999) err.name = 'RelayRefusedError'
    return Object.assign(err, { code })
}

export type ConnectRelayOptions<T = unknown> =
    Omit<ConnectOptions, 'signaling'>&RelaySignalingOptions<T>

/**
 * `connect()` over a socket to a relay room. It rejects as `connect()`
 * does, and with a `RelayRefusedError` when the relay refuses the
 * socket. After the channel opens, the socket may close without
 * touching the connection.
 */
export async function connectRelay<T = unknown> (
    ws:WebSocketLike,
    opts:ConnectRelayOptions<T> = {}
):Promise<Connection> {
    const { signaling, end } = relaySession(ws, opts)
    try {
        return await connect({ ...opts, signaling })
    } catch (err) {
        // stop the keepalive of a failed attempt
        end(err)
        throw err
    }
}

/**
 * Get the ICE servers a relay issues, to pass to `connect()` as
 * `rtcConfig.iceServers`.
 *
 * `url` is the full URL of the relay's ICE server route, such as
 * `https://relay.example.com/ice-servers`. A `ws:` or `wss:` URL is
 * fetched over `http:` or `https:`. `init` goes to `fetch`.
 */
export async function fetchIceServers (
    url:string|URL,
    init?:RequestInit
):Promise<IceServer[]> {
    const res = await fetch(String(url).replace(/^ws(?=s?:)/i, 'http'), init)
    if (!res.ok) {
        throw new Error('ICE server request failed: ' + res.status)
    }
    const body:unknown = await res.json()
    if (!Array.isArray(body) || !body.every(isIceServer)) {
        throw new Error('The reply is not a list of ICE servers')
    }
    return body
}

function isIceServer (value:unknown):value is IceServer {
    if (!value || typeof value !== 'object') return false
    const { urls, username, credential } = value as Record<string, unknown>
    const list = Array.isArray(urls) ? urls : [urls]
    return list.length > 0 &&
        list.every(url => typeof url === 'string') &&
        (username === undefined || typeof username === 'string') &&
        (credential === undefined || typeof credential === 'string')
}
