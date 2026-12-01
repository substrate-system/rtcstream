import type { Signaling, SignalMessage } from './signaling.js'

/**
 * A message read from a data channel. Strings pass through, and binary
 * messages arrive as `Uint8Array`.
 */
export type Incoming = string|Uint8Array

/**
 * A message that can be written to a data channel. Each write is one
 * `send()`.
 */
export type Outgoing = string|ArrayBuffer|ArrayBufferView|Blob

/**
 * A data channel as a pair of web streams, shaped like
 * `WebSocketStream`.
 */
export interface DataChannelStream {
    readable:ReadableStream<Incoming>;
    writable:WritableStream<Outgoing>;
    /**
     * Resolves when the channel closes cleanly, rejects on error.
     */
    closed:Promise<void>;
    close():void;
    channel:RTCDataChannel;
}

/**
 * Wrap an existing `RTCDataChannel` as a readable and a writable stream.
 * Returns right away. If the channel is still connecting, the streams
 * wait for it to open.
 */
export function fromDataChannel (dc:RTCDataChannel):DataChannelStream {
    dc.binaryType = 'arraybuffer'

    const closed = new Promise<void>((resolve, reject) => {
        dc.addEventListener('close', () => resolve(), { once:true })
        dc.addEventListener('error', ev => {
            reject((ev as RTCErrorEvent).error ?? ev)
        }, { once:true })
    })
    // callers that never look at `closed` should not see an unhandled
    // rejection
    closed.catch(() => {})

    const readable = new ReadableStream<Incoming>({
        start (controller) {
            let done = false
            dc.addEventListener('message', ev => {
                if (done) return
                const data = ev.data
                controller.enqueue(typeof data === 'string' ?
                    data :
                    new Uint8Array(data as ArrayBuffer))
            })
            closed.then(() => {
                if (done) return
                done = true
                controller.close()
            }, err => {
                if (done) return
                done = true
                controller.error(err)
            })
        },

        cancel () {
            dc.close()
        }
    })

    const writable = new WritableStream<Outgoing>({
        async write (chunk) {
            await opened(dc)
            send(dc, await toSendable(chunk))
        },

        abort () {
            dc.close()
        }
    })

    return {
        readable,
        writable,
        closed,
        channel:dc,
        close () {
            dc.close()
        }
    }
}

/**
 * Resolve once the channel is open. Reject if it closes first.
 */
function opened (dc:RTCDataChannel):Promise<void> {
    if (dc.readyState === 'open') return Promise.resolve()
    if (dc.readyState !== 'connecting') {
        return Promise.reject(new DOMException(
            'The data channel is closed',
            'InvalidStateError'
        ))
    }

    return new Promise((resolve, reject) => {
        const onOpen = () => {
            dc.removeEventListener('close', onClose)
            resolve()
        }
        const onClose = () => {
            dc.removeEventListener('open', onOpen)
            reject(new DOMException(
                'The data channel closed before it opened',
                'InvalidStateError'
            ))
        }
        dc.addEventListener('open', onOpen, { once:true })
        dc.addEventListener('close', onClose, { once:true })
    })
}

/**
 * Normalize a chunk to a string or a byte view. Blobs are read into
 * memory, and every other view is reinterpreted as its bytes, because
 * some implementations copy typed arrays element by element.
 */
async function toSendable (chunk:Outgoing):Promise<string|Uint8Array> {
    if (typeof chunk === 'string') return chunk
    if (chunk instanceof Blob) return new Uint8Array(await chunk.arrayBuffer())
    if (ArrayBuffer.isView(chunk)) {
        return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    }
    return new Uint8Array(chunk)
}

function send (dc:RTCDataChannel, data:string|Uint8Array):void {
    if (typeof data === 'string') dc.send(data)
    else dc.send(data as Uint8Array<ArrayBuffer>)
}

/**
 * Data channel options. Both peers must pass compatible values.
 */
export interface ChannelOptions {
    label?:string;
    /** Default 0. */
    id?:number;
    ordered?:boolean;
    maxRetransmits?:number;
    maxPacketLifeTime?:number;
    protocol?:string;
}

export interface ConnectOptions {
    /**
     * The signaling transport for one remote peer.
     */
    signaling:Signaling;
    /**
     * This peer's role in perfect negotiation. One peer must be polite
     * and the other impolite. When omitted, the peers pick roles with
     * a `hello` exchange over signaling.
     */
    polite?:boolean;
    rtcConfig?:RTCConfiguration;
    channel?:ChannelOptions;
    /**
     * Default `globalThis.RTCPeerConnection`.
     */
    RTCPeerConnection?:typeof globalThis.RTCPeerConnection;
}

/**
 * A connection made by `connect()`.
 */
export interface Connection extends DataChannelStream {
    pc:RTCPeerConnection;
}

/**
 * Create a peer connection, negotiate it over `signaling`, and resolve
 * with the data channel as a stream pair once it is open.
 */
export async function connect (opts:ConnectOptions):Promise<Connection> {
    const PC = opts.RTCPeerConnection ?? globalThis.RTCPeerConnection
    if (!PC) {
        throw new Error('No RTCPeerConnection is available. ' +
            'In Node, import connect from ' +
            '"@substrate-system/rtcstream/node", ' +
            'or pass the RTCPeerConnection option.')
    }

    const { label = 'rtcstream', id = 0, ...channelOpts } = opts.channel ?? {}
    const reader = opts.signaling.readable.getReader()
    const writer = opts.signaling.writable.getWriter()

    const send = (msg:SignalMessage) => {
        writer.write(msg).catch(() => {})
    }

    // Messages read during the role tie-break, handled once negotiation
    // starts
    const early:SignalMessage[] = []
    let polite:boolean
    try {
        polite = opts.polite ?? await chooseRole(reader, send, early)
    } catch (err) {
        try { reader.releaseLock() } catch {}
        try { writer.releaseLock() } catch {}
        throw err
    }

    // The peer connection is made only once roles are settled, so no
    // description or candidate is written before the tie-break ends.
    const pc = new PC(opts.rtcConfig)

    let makingOffer = false
    let ignoreOffer = false
    // Candidates that arrive before a remote description is set
    let pending:RTCIceCandidateInit[]|null = []

    /**
     * Make and send an offer.
     *
     * Only the impolite peer makes the first offer. Starting with glare
     * makes the polite peer roll back mid-gathering, and Chromium then
     * sometimes never gathers candidates for its answer. Perfect
     * negotiation still handles every later offer.
     *
     * The first negotiation is started here, not from the event,
     * because the node-datachannel polyfill never fires
     * `negotiationneeded` and has already set a local offer by the time
     * the channel exists.
     */
    const negotiate = async (initial:boolean) => {
        if (makingOffer) return
        // no remote description yet
        if (polite && pending) return
        if (!initial && pc.signalingState !== 'stable') return
        try {
            makingOffer = true
            const offer = await pc.createOffer()
            // a remote offer was accepted while this one was made
            if (pc.signalingState === 'have-remote-offer') return
            await pc.setLocalDescription(offer)
            send({ type:'description', description:plain(pc, offer) })
        } catch {
            // a later negotiation recovers
        } finally {
            makingOffer = false
        }
    }
    pc.addEventListener('negotiationneeded', () => negotiate(false))

    pc.addEventListener('icecandidate', ev => {
        send({
            type:'candidate',
            candidate:ev.candidate ? ev.candidate.toJSON() : null
        })
    })

    const dc = pc.createDataChannel(label, {
        ...channelOpts,
        negotiated:true,
        id
    })
    const stream = fromDataChannel(dc)
    if (!polite) negotiate(true)

    const addCandidate = (init:RTCIceCandidateInit) => {
        pc.addIceCandidate(init).catch(() => {
            // candidates for an ignored or rolled back offer
        })
    }

    const onSignal = async (msg:SignalMessage) => {
        if (msg.type === 'candidate') {
            if (!msg.candidate) return
            if (pending) pending.push(msg.candidate)
            else addCandidate(msg.candidate)
            return
        }
        if (msg.type !== 'description') return

        const description = msg.description
        const collision = description.type === 'offer' &&
            (makingOffer || pc.signalingState !== 'stable')
        ignoreOffer = !polite && collision
        if (ignoreOffer) return

        await pc.setRemoteDescription(description)
        if (pending) {
            const queued = pending
            pending = null
            queued.forEach(addCandidate)
        }
        if (description.type === 'offer') {
            const answer = await pc.createAnswer()
            await pc.setLocalDescription(answer)
            send({ type:'description', description:plain(pc, answer) })
        }
    }

    ;(async () => {
        while (true) {
            const { done, value } = early.length ?
                { done:false as const, value:early.shift()! } :
                await reader.read()
            if (done) return
            try {
                await onSignal(value)
            } catch {
                // a bad message does not end negotiation
            }
        }
    })().catch(() => {
        // the lock was released
    })

    const release = () => {
        pc.close()
        try { reader.releaseLock() } catch {}
        try { writer.releaseLock() } catch {}
    }
    dc.addEventListener('close', release, { once:true })

    await new Promise<void>((resolve, reject) => {
        if (dc.readyState === 'open') return resolve()
        dc.addEventListener('open', () => resolve(), { once:true })
        dc.addEventListener('close', () => {
            reject(new Error('The data channel closed before it opened'))
        }, { once:true })
        pc.addEventListener('connectionstatechange', () => {
            if (pc.connectionState !== 'failed') return
            reject(new Error('The peer connection failed'))
            dc.close()
            release()
        })
    })

    return {
        ...stream,
        pc,
        // The channel's close event closes the peer connection. Closing
        // the peer connection first can drop that event, and `closed`
        // would never settle.
        close () {
            dc.close()
        }
    }
}

/**
 * Pick this peer's role with the acknowledged nonce tie-break
 * (ADR-004). Resolves `true` if this peer is polite. Messages other
 * than `hello` that arrive first are pushed to `early`.
 */
async function chooseRole (
    reader:ReadableStreamDefaultReader<SignalMessage>,
    send:(msg:SignalMessage) => void,
    early:SignalMessage[]
):Promise<boolean> {
    let nonce = randomNonce()
    send({ type:'hello', nonce })

    while (true) {
        const { done, value:msg } = await reader.read()
        if (done) {
            throw new Error('Signaling ended before roles were chosen')
        }
        if (msg.type !== 'hello') {
            early.push(msg)
            continue
        }
        if (msg.nonce === nonce) {
            nonce = randomNonce()
            send({ type:'hello', nonce })
            continue
        }
        if (msg.ack !== nonce) {
            send({ type:'hello', nonce, ack:msg.nonce })
        }
        return nonce < msg.nonce
    }
}

function randomNonce ():number {
    return globalThis.crypto.getRandomValues(new Uint32Array(1))[0]
}

/**
 * The local description as a plain object. Falls back to `fallback`
 * for implementations that do not expose it.
 */
function plain (
    pc:RTCPeerConnection,
    fallback:RTCSessionDescriptionInit
):RTCSessionDescriptionInit {
    const local = pc.localDescription
    if (local?.sdp && local.type === fallback.type) {
        return { type:local.type, sdp:local.sdp }
    }
    return { type:fallback.type, sdp:fallback.sdp }
}
