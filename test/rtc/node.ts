/**
 * Node shim: node-datachannel's W3C polyfill.
 */
import nodeDataChannel from 'node-datachannel'
import {
    RTCPeerConnection as Polyfill
} from 'node-datachannel/polyfill'

export const RTCPeerConnection =
    Polyfill as unknown as typeof globalThis.RTCPeerConnection

/**
 * Release native resources so the process can exit.
 */
export function finish ():void {
    nodeDataChannel.cleanup()
}
