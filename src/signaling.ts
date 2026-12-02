/**
 * Role tie-break. `ack` is the remote nonce this peer has seen.
 */
export interface HelloMessage {
    type:'hello';
    nonce:number;
    ack?:number;
}

export interface DescriptionMessage {
    type:'description';
    description:RTCSessionDescriptionInit;
}

export interface CandidateMessage {
    type:'candidate';
    candidate:RTCIceCandidateInit|null;
}

/**
 * A signal message. Plain and JSON-serializable.
 */
export type SignalMessage = HelloMessage|DescriptionMessage|CandidateMessage

/**
 * A signaling transport for one remote peer, as a stream pair.
 */
export interface Signaling {
    readable:ReadableStream<SignalMessage>;
    writable:WritableStream<SignalMessage>;
}

/**
 * Two linked in-memory signaling pairs. What one writes, the other
 * reads.
 */
export function pair ():[Signaling, Signaling] {
    const ab = new TransformStream<SignalMessage, SignalMessage>()
    const ba = new TransformStream<SignalMessage, SignalMessage>()
    return [
        { readable: ba.readable, writable: ab.writable },
        { readable: ab.readable, writable: ba.writable }
    ]
}

/**
 * Options shared by every signaling adapter.
 *
 * `encode` turns a signal message into what the transport sends, and
 * `decode` turns what the transport delivers back into a value. The
 * default for both is identity. `filter` sees each decoded value and
 * returns false to drop it, so a shared transport can carry unrelated
 * traffic. A `decode` that throws errors the readable.
 */
export interface AdapterOptions<T = unknown> {
    encode?:(msg:SignalMessage) => T;
    decode?:(data:T) => unknown;
    filter?:(msg:unknown) => boolean;
}

/**
 * A generic transport, as two callbacks. `onMessage(cb)` registers a
 * listener and returns a function that removes it. The transport must
 * keep one peer's messages in order and must not drop them once both
 * ends are listening.
 */
export interface Callbacks<T = unknown> {
    send(data:T):void|Promise<void>;
    onMessage(cb:(data:T) => void):() => void;
}

/**
 * Signaling over a pair of callbacks. This is the core the other
 * adapters build on. `onMessage` is called now, not on the first read,
 * so messages that arrive before anyone reads are queued. Cancelling
 * the readable calls the unsubscribe function `onMessage` returned.
 */
export function fromCallbacks<T = unknown> (
    callbacks:Callbacks<T>,
    opts:AdapterOptions<T> = {}
):Signaling {
    const encode = opts.encode ?? ((msg:SignalMessage) => msg as T)
    const decode = opts.decode ?? ((data:T) => data as unknown)
    const filter = opts.filter

    let unsubscribe:(() => void)|null = null
    let stopped = false
    const stop = () => {
        if (stopped) return
        stopped = true
        unsubscribe?.()
    }

    const readable = new ReadableStream<SignalMessage>({
        start (controller) {
            unsubscribe = callbacks.onMessage(data => {
                if (stopped) return
                let msg:unknown
                try {
                    msg = decode(data)
                } catch (err) {
                    stop()
                    controller.error(err)
                    return
                }
                if (filter && !filter(msg)) return
                controller.enqueue(msg as SignalMessage)
            })
            // a decode error during registration stopped us early
            if (stopped) unsubscribe()
        },
        cancel () {
            stop()
        }
    })

    const writable = new WritableStream<SignalMessage>({
        async write (msg) {
            await callbacks.send(encode(msg))
        }
    })

    return { readable, writable }
}

/**
 * Signaling over a `MessagePort` (structured clone). Starts the port.
 */
export function fromMessagePort<T = unknown> (
    port:MessagePort,
    opts?:AdapterOptions<T>
):Signaling {
    const signaling = fromCallbacks<T>(cloneCallbacks(port), opts)
    port.start()
    return signaling
}

/**
 * Signaling over a `BroadcastChannel` (structured clone). Every other
 * instance with the same name receives what this one posts, so use one
 * name per pair of peers, or a `filter`.
 */
export function fromBroadcastChannel<T = unknown> (
    bc:BroadcastChannel,
    opts?:AdapterOptions<T>
):Signaling {
    return fromCallbacks<T>(cloneCallbacks(bc), opts)
}

/**
 * Callbacks over anything that posts and receives structured clones.
 */
function cloneCallbacks<T> (target:MessagePort|BroadcastChannel):Callbacks<T> {
    return {
        send: data => target.postMessage(data),
        onMessage: onData => {
            const listener = (ev:Event) => onData((ev as MessageEvent).data)
            target.addEventListener('message', listener)
            return () => target.removeEventListener('message', listener)
        }
    }
}

/**
 * The part of a WebSocket that `fromWebSocket` uses. Browser
 * `WebSocket`, Node's global `WebSocket` and `ws` sockets all have it.
 */
export interface WebSocketLike {
    readonly readyState:number;
    send(data:any):void;
    addEventListener(type:string, listener:(ev:any) => void):void;
    removeEventListener(type:string, listener:(ev:any) => void):void;
}

const CONNECTING = 0
const OPEN = 1

/**
 * Signaling over a WebSocket. JSON encoding by default: `encode` is
 * `JSON.stringify`, and `decode` parses strings and passes other data
 * through. A write made while the socket is still connecting is sent
 * once it opens. A write rejects if the socket is closing or closed.
 */
export function fromWebSocket<T = unknown> (
    ws:WebSocketLike,
    opts:AdapterOptions<T> = {}
):Signaling {
    const json:AdapterOptions<T> = {
        encode: msg => JSON.stringify(msg) as T,
        decode: data => typeof data === 'string' ? JSON.parse(data) : data
    }
    return fromCallbacks<T>({
        async send (data) {
            if (ws.readyState === CONNECTING) await whenOpen(ws)
            if (ws.readyState !== OPEN) {
                throw new Error('The WebSocket is not open')
            }
            ws.send(data)
        },
        onMessage (onData) {
            const listener = (ev:{ data:T }) => onData(ev.data)
            ws.addEventListener('message', listener)
            return () => ws.removeEventListener('message', listener)
        }
    }, { ...json, ...opts })
}

/**
 * Resolve when a connecting socket opens. Reject if it closes first.
 */
function whenOpen (ws:WebSocketLike):Promise<void> {
    return new Promise((resolve, reject) => {
        const done = () => {
            ws.removeEventListener('open', onOpen)
            ws.removeEventListener('close', onClose)
        }
        const onOpen = () => {
            done()
            resolve()
        }
        const onClose = () => {
            done()
            reject(new Error('The WebSocket closed before it opened'))
        }
        ws.addEventListener('open', onOpen)
        ws.addEventListener('close', onClose)
    })
}
