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
    // Resolves when the channel closes cleanly, rejects on error.
    closed:Promise<void>;
    close():void;
    channel:RTCDataChannel;
}

/**
 * Flow control for the streams made by `fromDataChannel`.
 */
export interface StreamOptions {
    /**
     * Bytes the writable queues before it reports backpressure. A send
     * also waits while the channel's `bufferedAmount` plus the message
     * would exceed this. Default 1 MiB.
     */
    highWaterMark?:number;
    /**
     * The channel's `bufferedAmountLowThreshold`. A waiting send resumes
     * when the buffered amount falls to this. Default 256 KiB.
     */
    bufferedAmountLowThreshold?:number;
    /**
     * The largest message, in bytes, a write may carry. A larger write
     * rejects and the channel stays open. When unset, nothing is
     * checked and errors from `send()` propagate.
     */
    maxMessageSize?:number;
    /**
     * The most unread messages the readable holds. One more errors the
     * readable and closes the channel. Default: no limit.
     */
    maxQueued?:number;
}

const DEFAULT_HIGH_WATER_MARK = 1024 * 1024
const DEFAULT_LOW_THRESHOLD = 256 * 1024
const DEFAULT_MAX_PEER_CONNECTIONS = 100

// Peer connections made by connect(), counted from creation until they
// are garbage collected. Chromium counts closed ones the same way, and
// refuses to make more than 500 in one page.
let peerConnections = 0
// Made on first use, so importing this module (as the relay subpaths
// do) needs no FinalizationRegistry.
let collected:FinalizationRegistry<null>|undefined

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
    const signal = opts.signal
    signal?.throwIfAborted()
    const max = opts.maxPeerConnections ?? DEFAULT_MAX_PEER_CONNECTIONS
    checkLimit(max)

    const reader = opts.signaling.readable.getReader()
    const writer = opts.signaling.writable.getWriter()

    // What an abort does depends on how far the connection has got
    let onAbort = () => {}
    const abort = () => onAbort()
    signal?.addEventListener('abort', abort, { once: true })
    // releasing the reader also rejects a pending read
    let unlocked = false
    const unlock = () => {
        unlocked = true
        signal?.removeEventListener('abort', abort)
        try { reader.releaseLock() } catch {}
        try { writer.releaseLock() } catch {}
    }

    const send = (msg:SignalMessage) => {
        writer.write(msg).catch(() => {})
    }

    // Messages read during the role tie-break, handled once negotiation
    // starts
    const early:SignalMessage[] = []
    let polite:boolean
    // The nonce the remote peer settled roles with. Undefined when the
    // caller chose roles, so no restart is detected.
    let remoteNonce:number|undefined
    try {
        if (opts.polite !== undefined) {
            polite = opts.polite
        } else {
            const role = await new Promise<Role>((resolve, reject) => {
                onAbort = () => reject(signal!.reason)
                chooseRole(reader, send, early).then(resolve, reject)
            })
            polite = role.polite
            remoteNonce = role.remoteNonce
        }
    } catch (err) {
        // releasing the reader also ends a pending read in chooseRole
        unlock()
        throw err
    }

    // The peer connection is made only once roles are settled, so no
    // description or candidate is written before the tie-break ends.
    let pc:RTCPeerConnection
    try {
        // another connect() may have made one during the tie-break
        checkLimit(max)
        pc = new PC(opts.rtcConfig)
    } catch (err) {
        unlock()
        throw err
    }
    peerConnections++
    collected ??= new FinalizationRegistry<null>(() => {
        peerConnections--
    })
    collected.register(pc, null)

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
            send({ type: 'description', description: plain(pc, offer) })
        } catch {
            // a later negotiation recovers
        } finally {
            makingOffer = false
        }
    }
    pc.addEventListener('negotiationneeded', () => negotiate(false))

    pc.addEventListener('icecandidate', ev => {
        send({
            type: 'candidate',
            candidate: ev.candidate ? ev.candidate.toJSON() : null
        })
    })

    const dc = pc.createDataChannel(label, {
        ...channelOpts,
        negotiated: true,
        id
    })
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
            send({ type: 'description', description: plain(pc, answer) })
        }
    }

    // A hello with a new nonce before open means the remote peer
    // restarted (ADR-009). Replaced once the channel opens.
    let onRestart = () => {}
    // Signaling that errors before open ends the attempt. Replaced once
    // the channel opens, when signaling is no longer needed.
    let onSignalError = (_err:unknown) => {}

    ;(async () => {
        while (true) {
            const { done, value } = early.length ?
                { done: false as const, value: early.shift()! } :
                await reader.read()
            if (done) return
            if (value.type === 'hello') {
                if (remoteNonce !== undefined && value.nonce !== remoteNonce) {
                    onRestart()
                }
                continue
            }
            try {
                await onSignal(value)
            } catch {
                // a bad message does not end negotiation
            }
        }
    })().catch(err => {
        if (!unlocked) onSignalError(err)
    })

    const release = () => {
        pc.close()
        unlock()
    }
    dc.addEventListener('close', release, { once: true })

    let failedBeforeOpen = () => {}
    try {
        await new Promise<void>((resolve, reject) => {
            const stop = (err:unknown) => {
                reject(err)
                dc.close()
                release()
            }
            onAbort = () => stop(signal!.reason)
            onRestart = () => stop(peerRestartError())
            onSignalError = stop
            failedBeforeOpen = () => {
                if (pc.connectionState !== 'failed') return
                stop(new Error('The peer connection failed'))
            }
            pc.addEventListener('connectionstatechange', failedBeforeOpen)
            if (dc.readyState === 'open') return resolve()
            dc.addEventListener('open', () => resolve(), { once: true })
            dc.addEventListener('close', () => {
                reject(new Error('The data channel closed before it opened'))
            }, { once: true })
        })
    } finally {
        pc.removeEventListener('connectionstatechange', failedBeforeOpen)
    }
    onAbort = () => dc.close()
    onRestart = () => {}
    onSignalError = () => {}

    // Made after open, because `pc.sctp` is null until the transport is
    // up. Messages arrive in later tasks, so none are missed.
    const { stream, fail } = wrap(dc, {
        highWaterMark: opts.highWaterMark,
        bufferedAmountLowThreshold: opts.bufferedAmountLowThreshold,
        maxQueued: opts.maxQueued,
        maxMessageSize: pc.sctp?.maxMessageSize
    })
    pc.addEventListener('connectionstatechange', () => {
        if (pc.connectionState !== 'failed') return
        // fail first, so `closed` rejects before the close event
        fail(new Error('The peer connection failed'))
        dc.close()
        release()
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
 * Wrap an existing `RTCDataChannel` as a readable and a writable stream.
 * Returns right away. If the channel is still connecting, the streams
 * wait for it to open.
 */
export function fromDataChannel (
    dc:RTCDataChannel,
    opts:StreamOptions = {}
):DataChannelStream {
    return wrap(dc, opts).stream
}

/**
 * `fromDataChannel`, plus `fail(err)`, which errors both streams and
 * rejects `closed`. `connect()` calls it when the peer connection
 * fails.
 */
function wrap (
    dc:RTCDataChannel,
    opts:StreamOptions
):{ stream:DataChannelStream, fail:(err:Error) => void } {
    const {
        highWaterMark = DEFAULT_HIGH_WATER_MARK,
        bufferedAmountLowThreshold = DEFAULT_LOW_THRESHOLD,
        maxMessageSize,
        maxQueued
    } = opts
    dc.binaryType = 'arraybuffer'
    // node-datachannel throws when this is set on a closed channel
    if (dc.readyState !== 'closed') {
        dc.bufferedAmountLowThreshold = bufferedAmountLowThreshold
    }

    let settle!:(err?:Error) => void
    const closed = new Promise<void>((resolve, reject) => {
        settle = err => err ? reject(err) : resolve()
    })
    // callers that never look at `closed` should not see an unhandled
    // rejection
    closed.catch(() => {})

    let writeController:WritableStreamDefaultController|null = null
    // The readable errors through the rejection of `closed`. A promise
    // settles once, so a failure after a clean close changes nothing.
    const fail = (err:Error) => {
        settle(err)
        writeController?.error(err)
    }
    dc.addEventListener('close', () => settle(), { once: true })
    dc.addEventListener('error', ev => {
        fail((ev as RTCErrorEvent).error ??
            new Error('The data channel errored'))
    }, { once: true })
    // a closed channel fires no more events
    if (dc.readyState === 'closed') settle()

    // true once the readable has ended, errored or been cancelled
    let done = false
    const readable = new ReadableStream<Incoming>({
        start (controller) {
            dc.addEventListener('message', ev => {
                if (done) return
                const data = ev.data
                controller.enqueue(typeof data === 'string' ?
                    data :
                    new Uint8Array(data as ArrayBuffer))
                // desiredSize is maxQueued minus the unread messages
                if (maxQueued !== undefined && controller.desiredSize! < 0) {
                    done = true
                    controller.error(new RangeError('More than ' +
                        `${maxQueued} messages are waiting to be read`))
                    dc.close()
                }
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
            done = true
            dc.close()
        }
    }, maxQueued === undefined ?
        undefined :
        new CountQueuingStrategy({ highWaterMark: maxQueued }))

    const writable = new WritableStream<Outgoing>({
        start (controller) {
            writeController = controller
        },

        async write (chunk) {
            await opened(dc)
            // pipeTo() skips the writer check below, so check here too
            const tooBig = oversized(chunk, maxMessageSize)
            if (tooBig) throw tooBig
            const data = await toSendable(chunk)
            await drained(dc, byteLength(data), highWaterMark)
            send(dc, data)
        },

        async close () {
            await opened(dc)
            await flushed(dc)
            dc.close()
        },

        abort () {
            dc.close()
        }
    }, { highWaterMark, size: byteLength })

    if (maxMessageSize !== undefined) {
        rejectOversized(writable, maxMessageSize)
    }

    return {
        stream: {
            readable,
            writable,
            closed,
            channel: dc,
            close () {
                dc.close()
            }
        },
        fail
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
        dc.addEventListener('open', onOpen, { once: true })
        dc.addEventListener('close', onClose, { once: true })
    })
}

/**
 * Make writers from `writable` reject an oversized chunk before it is
 * queued. A rejection from the sink would error the whole stream, and
 * an oversized write should fail on its own.
 */
function rejectOversized (
    writable:WritableStream<Outgoing>,
    limit:number
):void {
    const getWriter = writable.getWriter.bind(writable)
    writable.getWriter = () => {
        const writer = getWriter()
        const write = writer.write.bind(writer)
        writer.write = (chunk?:Outgoing) => {
            const err = chunk === undefined ?
                null :
                oversized(chunk, limit)
            return err ? Promise.reject(err) : write(chunk)
        }
        return writer
    }
}

/**
 * An error if `chunk` is larger than `limit` bytes, otherwise null.
 */
function oversized (chunk:Outgoing, limit?:number):RangeError|null {
    if (limit === undefined) return null
    const size = byteLength(chunk)
    if (size <= limit) return null
    return new RangeError(`The message is ${size} bytes, ` +
        `more than the maximum message size of ${limit} bytes`)
}

/**
 * Resolve once the channel has room for `size` more bytes without its
 * buffered amount going over `highWaterMark`. Waits for
 * `bufferedamountlow`, and rejects if the channel closes or errors
 * first. A message larger than the high-water mark goes out once the
 * buffer is low, so it cannot wait forever.
 */
function drained (
    dc:RTCDataChannel,
    size:number,
    highWaterMark:number
):Promise<void> {
    const hasRoom = () => {
        const buffered = dc.bufferedAmount
        return buffered <= dc.bufferedAmountLowThreshold ||
            buffered + size <= highWaterMark
    }
    if (hasRoom()) return Promise.resolve()

    return new Promise((resolve, reject) => {
        const done = () => {
            dc.removeEventListener('bufferedamountlow', onLow)
            dc.removeEventListener('close', onClose)
            dc.removeEventListener('error', onClose)
        }
        const onLow = () => {
            // Some implementations deliver the event late, after the
            // buffer has filled again, so check before sending.
            if (!hasRoom()) return
            done()
            resolve()
        }
        const onClose = () => {
            done()
            reject(new DOMException(
                'The data channel closed while a send was waiting',
                'InvalidStateError'
            ))
        }
        dc.addEventListener('bufferedamountlow', onLow)
        dc.addEventListener('close', onClose)
        dc.addEventListener('error', onClose)
    })
}

/**
 * Resolve once the channel's buffered amount is 0. Rejects if the
 * channel closes or errors first.
 */
function flushed (dc:RTCDataChannel):Promise<void> {
    if (dc.bufferedAmount === 0) return Promise.resolve()

    // `bufferedamountlow` fires on crossing down to the threshold, so a
    // threshold of 0 fires once the buffer is empty.
    dc.bufferedAmountLowThreshold = 0
    return new Promise((resolve, reject) => {
        const done = () => {
            dc.removeEventListener('bufferedamountlow', onLow)
            dc.removeEventListener('close', onClose)
            dc.removeEventListener('error', onClose)
        }
        const onLow = () => {
            // the event can arrive late, so check the amount
            if (dc.bufferedAmount !== 0) return
            done()
            resolve()
        }
        const onClose = () => {
            done()
            reject(new DOMException(
                'The data channel closed before its buffer drained',
                'InvalidStateError'
            ))
        }
        dc.addEventListener('bufferedamountlow', onLow)
        dc.addEventListener('close', onClose)
        dc.addEventListener('error', onClose)
    })
}

/**
 * The number of bytes a chunk takes on the wire. Strings count as
 * UTF-8.
 */
function byteLength (chunk:Outgoing):number {
    if (typeof chunk === 'string') return utf8Length(chunk)
    if (chunk instanceof Blob) return chunk.size
    return chunk.byteLength
}

function utf8Length (str:string):number {
    let n = 0
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i)
        if (code < 0x80) n += 1
        else if (code < 0x800) n += 2
        else if (code >= 0xd800 && code < 0xdc00 &&
            (str.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
            // a surrogate pair is one 4-byte code point
            n += 4
            i++
        } else n += 3
    }
    return n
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

export interface ConnectOptions extends Omit<StreamOptions, 'maxMessageSize'> {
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
    /**
     * Aborting before open rejects `connect()` with the abort reason
     * and closes the peer connection. Aborting after open closes the
     * connection. Use `AbortSignal.timeout(ms)` for a timeout.
     */
    signal?:AbortSignal;
    /**
     * The most peer connections that `connect()` may hold in this page
     * (or process), across every call. A peer connection counts from
     * creation until it is garbage collected, as in Chromium, which
     * refuses to make more than 500. At the limit, `connect()` rejects
     * with a `PeerConnectionLimitError` before it signals. Default 100.
     */
    maxPeerConnections?:number;
}

/**
 * A connection made by `connect()`.
 */
export interface Connection extends DataChannelStream {
    pc:RTCPeerConnection;
}

interface Role {
    polite:boolean;
    /** The nonce the remote peer settled roles with. */
    remoteNonce:number;
}

/**
 * Pick this peer's role with the acknowledged nonce tie-break
 * (ADR-004). Messages other than `hello` that arrive first are pushed
 * to `early`.
 */
async function chooseRole (
    reader:ReadableStreamDefaultReader<SignalMessage>,
    send:(msg:SignalMessage) => void,
    early:SignalMessage[]
):Promise<Role> {
    let nonce = randomNonce()
    send({ type: 'hello', nonce })

    while (true) {
        const { done, value: msg } = await reader.read()
        if (done) {
            throw new Error('Signaling ended before roles were chosen')
        }
        if (msg.type !== 'hello') {
            early.push(msg)
            continue
        }
        if (msg.nonce === nonce) {
            nonce = randomNonce()
            send({ type: 'hello', nonce })
            continue
        }
        if (msg.ack !== nonce) {
            send({ type: 'hello', nonce, ack: msg.nonce })
        }
        return { polite: nonce < msg.nonce, remoteNonce: msg.nonce }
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
        return { type: local.type, sdp: local.sdp }
    }
    return { type: fallback.type, sdp: fallback.sdp }
}

function peerRestartError ():Error {
    const err = new Error('The remote peer restarted before the ' +
        'connection opened. Call connect() again.')
    err.name = 'PeerRestartError'
    return err
}

function checkLimit (max:number):void {
    if (peerConnections < max) return
    const err = new Error(`There are ${peerConnections} peer connections ` +
        `that are not yet garbage collected, and the limit is ${max}. ` +
        'Raise it with the maxPeerConnections option.')
    err.name = 'PeerConnectionLimitError'
    throw err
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
