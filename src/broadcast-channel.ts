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
    fromCallbacks
} from './signaling.js'

/**
 * Signaling over a `BroadcastChannel` (structured clone). Every other
 * instance with the same name receives what this one posts, so use one
 * name per pair of peers, or a `filter`.
 */
export function fromBroadcastChannel<T = unknown> (
    bc:BroadcastChannel,
    opts?:AdapterOptions<T>
):Signaling {
    return fromCallbacks<T>({
        send: data => bc.postMessage(data),
        onMessage: onData => {
            const listener = (ev:MessageEvent) => onData(ev.data)
            bc.addEventListener('message', listener)
            return () => bc.removeEventListener('message', listener)
        }
    }, opts)
}
