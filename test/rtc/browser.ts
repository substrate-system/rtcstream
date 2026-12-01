/**
 * Browser shim: the global RTCPeerConnection.
 */
export const RTCPeerConnection = globalThis.RTCPeerConnection

/**
 * Tell tapout the run is over.
 */
export function finish ():void {
    // @ts-expect-error tapout reads this flag
    window.testsFinished = true
}
