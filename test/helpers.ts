import { RTCPeerConnection } from '#rtc'
import {
    pair,
    type Signaling,
    type SignalMessage
} from '../src/signaling.js'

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
    const a = pcA.createDataChannel('test', { negotiated:true, id:0 })
    const b = pcB.createDataChannel('test', { negotiated:true, id:0 })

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
                    candidate:init.candidate!.replace(host[0], '127.0.0.1')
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
        dc.addEventListener('open', () => resolve(), { once:true })
    })
}

/**
 * Two linked in-memory signaling pairs, like `pair()`, except that each
 * mDNS `.local` host candidate is also delivered as a `127.0.0.1` copy.
 * Headless Chromium on macOS cannot resolve its own mDNS names.
 */
export function signalingPair ():[Signaling, Signaling] {
    const [a, b] = pair()
    return [withLoopback(a), withLoopback(b)]
}

function withLoopback (s:Signaling):Signaling {
    const readable = s.readable.pipeThrough(
        new TransformStream<SignalMessage, SignalMessage>({
            transform (msg, controller) {
                controller.enqueue(msg)
                if (msg.type !== 'candidate' || !msg.candidate) return
                const line = msg.candidate.candidate
                const host = line?.match(/\S+\.local/)
                if (!line || !host) return
                controller.enqueue({
                    type:'candidate',
                    candidate:{
                        ...msg.candidate,
                        candidate:line.replace(host[0], '127.0.0.1')
                    }
                })
            }
        })
    )
    return { readable, writable:s.writable }
}
