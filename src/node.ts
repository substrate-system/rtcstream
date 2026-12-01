/**
 * The Node entry: `connect()` pre-wired with node-datachannel's W3C
 * polyfill. Requires the optional peer dependency `node-datachannel`.
 */
import { RTCPeerConnection as Polyfill } from 'node-datachannel/polyfill'
import {
    connect as connectWith,
    type ConnectOptions,
    type Connection
} from './index.js'

export * from './index.js'

const NodeRTCPeerConnection =
    Polyfill as unknown as typeof globalThis.RTCPeerConnection

/**
 * Like the main `connect()`, but the default `RTCPeerConnection` is
 * node-datachannel's polyfill.
 */
export function connect (opts:ConnectOptions):Promise<Connection> {
    return connectWith({
        ...opts,
        RTCPeerConnection:opts.RTCPeerConnection ?? NodeRTCPeerConnection
    })
}
