import { RTCPeerConnection } from '#rtc'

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
