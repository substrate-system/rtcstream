/**
 * Signaling over a `BroadcastChannel`, for tests and same-profile
 * experiments.
 *
 * A `BroadcastChannel` only reaches pages on the same origin that share
 * browser storage: the same browser and the same profile. It does not
 * reach another profile, an incognito window next to a normal one,
 * another browser, or another machine. Production code should signal
 * through a server, for example with `fromWebSocket` from `/signaling`.
 *
 * No other module in this package imports this one, so the main entry
 * and `/signaling` never pull it into a bundle.
 */
import {
    type AdapterOptions,
    type Signaling,
    type SignalMessage,
    fromCallbacks
} from './signaling.js'

/**
 * Options for `fromBroadcastChannel`: the shared adapter options, plus
 * `loopback`. A `BroadcastChannel` peer is always on the same machine,
 * so by default each incoming `.local` host candidate is followed by a
 * copy with the host replaced by `127.0.0.1`, for machines that cannot
 * resolve their own mDNS names. Set `loopback` to false to turn the
 * copy off, for example when the app rewrites candidates itself.
 */
export interface BroadcastChannelOptions<T = unknown>
    extends AdapterOptions<T> {
    loopback?:boolean;
}

/**
 * Signaling over a `BroadcastChannel` (structured clone). Every other
 * instance with the same name receives what this one posts, so use one
 * name per pair of peers, or a `filter`.
 */
export function fromBroadcastChannel<T = unknown> (
    bc:BroadcastChannel,
    opts:BroadcastChannelOptions<T> = {}
):Signaling {
    const signaling = fromCallbacks<T>({
        send: data => bc.postMessage(data),
        onMessage: onData => {
            const listener = (ev:MessageEvent) => onData(ev.data)
            bc.addEventListener('message', listener)
            return () => bc.removeEventListener('message', listener)
        }
    }, opts)
    if (opts.loopback === false) return signaling

    // after decode and filter, so a dropped message gets no copy
    const readable = signaling.readable.pipeThrough(
        new TransformStream<SignalMessage, SignalMessage>({
            transform (msg, controller) {
                controller.enqueue(msg)
                const copy = loopbackCopy(msg)
                if (copy) controller.enqueue(copy)
            }
        })
    )
    return { readable, writable: signaling.writable }
}

/**
 * A copy of a `.local` host candidate message with the host replaced
 * by `127.0.0.1`, or null for any other message.
 */
function loopbackCopy (msg:SignalMessage):SignalMessage|null {
    if (msg?.type !== 'candidate' || !msg.candidate) return null
    const line = msg.candidate.candidate
    const host = line?.match(/\S+\.local\b/)
    if (!line || !host) return null
    return {
        type: 'candidate',
        candidate: {
            ...msg.candidate,
            candidate: line.replace(host[0], '127.0.0.1')
        }
    }
}
