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
