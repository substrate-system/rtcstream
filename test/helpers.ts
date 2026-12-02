import { RTCPeerConnection } from '#rtc'
import {
    pair,
    type Signaling,
    type SignalMessage
} from '../src/signaling.js'
import type { Connection } from '../src/index.js'

export interface ChannelPair {
    a:RTCDataChannel;
    b:RTCDataChannel;
    pcA:RTCPeerConnection;
    pcB:RTCPeerConnection;
    open:Promise<void>;
    destroy():void;
}

/**
 * Two peer connections in one process, joined by hand. Each side has a
 * negotiated data channel with id 0. Returns while the channels are
 * still connecting. `open` resolves when both channels are open.
 */
export function channelPair ():ChannelPair {
    const pcA = new RTCPeerConnection()
    const pcB = new RTCPeerConnection()
    const a = pcA.createDataChannel('test', { negotiated: true, id: 0 })
    const b = pcB.createDataChannel('test', { negotiated: true, id: 0 })

    const negotiated = (async () => {
        await pcA.setLocalDescription(await pcA.createOffer())
        await pcB.setRemoteDescription(pcA.localDescription!)
        await pcB.setLocalDescription(await pcB.createAnswer())
        await pcA.setRemoteDescription(pcB.localDescription!)
    })()

    // Candidates can be gathered before the remote side has a remote
    // description, so hold them until negotiation is done.
    trickle(pcA, pcB, negotiated)
    trickle(pcB, pcA, negotiated)

    const open = negotiated.then(() => Promise.all([
        opened(a),
        opened(b)
    ])).then(() => undefined)

    return {
        a,
        b,
        pcA,
        pcB,
        open,
        destroy () {
            pcA.close()
            pcB.close()
        }
    }
}

function trickle (
    from:RTCPeerConnection,
    to:RTCPeerConnection,
    ready:Promise<void>
):void {
    from.addEventListener('icecandidate', ev => {
        if (!ev.candidate) return
        const init = ev.candidate.toJSON()
        ready.then(async () => {
            await to.addIceCandidate(init)
            // Headless Chromium on macOS cannot resolve its own mDNS
            // host candidates, so also offer a loopback copy. Engines
            // that do not listen on loopback just fail that pair.
            const host = init.candidate?.match(/\S+\.local/)
            if (host) {
                await to.addIceCandidate({
                    ...init,
                    candidate: init.candidate!.replace(host[0], '127.0.0.1')
                })
            }
        }).catch(() => {
            // a pair torn down mid-negotiation rejects; nothing to do
        })
    })
}

function opened (dc:RTCDataChannel):Promise<void> {
    if (dc.readyState === 'open') return Promise.resolve()
    return new Promise(resolve => {
        dc.addEventListener('open', () => resolve(), { once: true })
    })
}

/**
 * Two linked in-memory signaling pairs, like `pair()`, except that each
 * mDNS `.local` host candidate is also delivered as a `127.0.0.1` copy.
 * Headless Chromium on macOS cannot resolve its own mDNS names.
 */
export function signalingPair ():[Signaling, Signaling] {
    const [a, b] = pair()
    return [loopback(a), loopback(b)]
}

/**
 * Wrap a signaling pair so each mDNS `.local` host candidate it reads
 * is also delivered as a `127.0.0.1` copy.
 */
export function loopback (s:Signaling):Signaling {
    const readable = s.readable.pipeThrough(
        new TransformStream<SignalMessage, SignalMessage>({
            transform (msg, controller) {
                controller.enqueue(msg)
                if (msg.type !== 'candidate' || !msg.candidate) return
                const line = msg.candidate.candidate
                const host = line?.match(/\S+\.local/)
                if (!line || !host) return
                controller.enqueue({
                    type: 'candidate',
                    candidate: {
                        ...msg.candidate,
                        candidate: line.replace(host[0], '127.0.0.1')
                    }
                })
            }
        })
    )
    return { readable, writable: s.writable }
}

/**
 * Decide what happens to a message written to signaling: return it
 * (possibly changed) to forward it, or `null` to drop it.
 */
export type Rewrite = (msg:SignalMessage) =>
    SignalMessage|null|Promise<SignalMessage|null>

export interface Tapped extends Signaling {
    /** Every message written, before any rewrite. */
    written:SignalMessage[];
    /** Put a message into the readable, as if the remote sent it. */
    inject(msg:SignalMessage):void;
}

/**
 * Wrap a signaling pair so a test can watch, rewrite or drop what is
 * written, and inject messages into what is read.
 */
export function tap (s:Signaling, rewrite?:Rewrite):Tapped {
    const written:SignalMessage[] = []
    const inner = s.writable.getWriter()
    const writable = new WritableStream<SignalMessage>({
        async write (msg) {
            written.push(msg)
            const out = rewrite ? await rewrite(msg) : msg
            if (out) await inner.write(out)
        }
    })

    let ctrl:ReadableStreamDefaultController<SignalMessage>
    const source = s.readable.getReader()
    const readable = new ReadableStream<SignalMessage>({
        start (controller) {
            ctrl = controller
        },
        async pull (controller) {
            const { done, value } = await source.read()
            if (done) controller.close()
            else controller.enqueue(value)
        }
    }, { highWaterMark: 0 })

    return {
        readable,
        writable,
        written,
        inject (msg) {
            ctrl.enqueue(msg)
        }
    }
}

/**
 * The `hello` messages in a list of signal messages.
 */
export function hellos (msgs:SignalMessage[]):SignalMessage[] {
    return msgs.filter(m => m.type === 'hello')
}

/**
 * Send one message each way. Resolves true when both arrive intact.
 */
export async function roundTrip (
    a:Connection,
    b:Connection
):Promise<boolean> {
    const wa = a.writable.getWriter()
    const wb = b.writable.getWriter()
    const ra = a.readable.getReader()
    const rb = b.readable.getReader()
    try {
        await wa.write('ping')
        const got = (await rb.read()).value
        await wb.write(new Uint8Array([7, 8]))
        const back = (await ra.read()).value as Uint8Array
        return got === 'ping' &&
            back instanceof Uint8Array &&
            back.length === 2 && back[0] === 7 && back[1] === 8
    } finally {
        wa.releaseLock()
        wb.releaseLock()
        ra.releaseLock()
        rb.releaseLock()
    }
}

/**
 * Close both connections and wait until both are closed.
 */
export async function closeBoth (a:Connection, b:Connection):Promise<void> {
    a.close()
    b.close()
    await Promise.all([a.closed, b.closed])
}
