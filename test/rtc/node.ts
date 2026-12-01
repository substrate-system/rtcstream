/**
 * Node shim: node-datachannel's W3C polyfill.
 */
import nodeDataChannel from 'node-datachannel'
import {
    RTCPeerConnection as Polyfill
} from 'node-datachannel/polyfill'

export const RTCPeerConnection =
    Polyfill as unknown as typeof globalThis.RTCPeerConnection

// Open native peer connections keep the process alive, so a stalled
// test would hang forever. Fail the run instead. `unref` lets a clean
// run exit without waiting for this timer.
const watchdog = setTimeout(() => {
    console.log('not ok - the Node suite timed out')
    process.exit(1)
}, 60_000)
watchdog.unref()

/**
 * Release native resources so the process can exit.
 */
export function finish ():void {
    clearTimeout(watchdog)
    nodeDataChannel.cleanup()
}

/**
 * `connect()` as Node code gets it: the `/node` entry, pre-wired with
 * node-datachannel.
 */
export { connect } from '../../src/node.js'
