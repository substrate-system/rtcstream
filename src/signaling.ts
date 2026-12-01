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
        { readable:ba.readable, writable:ab.writable },
        { readable:ab.readable, writable:ba.writable }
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
 * The transport surface an adapter needs. `subscribe` is called once,
 * when the adapter is created, and returns an unsubscribe function.
 */
export interface Transport<T> {
    send(data:T):void|Promise<void>;
    subscribe(onData:(data:T) => void):() => void;
}

/**
 * Build a signaling pair over any transport, applying the shared
 * adapter options. Listening starts now, not on the first read, so
 * messages that arrive before anyone reads are queued.
 */
export function fromTransport<T> (
    transport:Transport<T>,
    opts:AdapterOptions<T> = {}
):Signaling {
    const encode = opts.encode ?? ((msg:SignalMessage) => msg as T)
    const decode = opts.decode ?? ((data:T) => data as unknown)
    const filter = opts.filter

    let unsubscribe:(() => void)|null = null
    const stop = () => {
        const fn = unsubscribe
        unsubscribe = null
        fn?.()
    }

    const readable = new ReadableStream<SignalMessage>({
        start (controller) {
            unsubscribe = transport.subscribe(data => {
                if (!unsubscribe) return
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
        },
        cancel () {
            stop()
        }
    })

    const writable = new WritableStream<SignalMessage>({
        async write (msg) {
            await transport.send(encode(msg))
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
    const signaling = fromTransport<T>({
        send: data => port.postMessage(data),
        subscribe: onData => {
            const listener = (ev:MessageEvent) => onData(ev.data)
            port.addEventListener('message', listener)
            return () => port.removeEventListener('message', listener)
        }
    }, opts)
    port.start()
    return signaling
}
