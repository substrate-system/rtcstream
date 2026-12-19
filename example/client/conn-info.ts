/**
 * How the data channel's packets travel, read from the peer
 * connection's stats: the ICE candidate pair in use and its two ends.
 */
export interface ConnInfo {
    // `turn` when either end is a TURN relay candidate, else `direct`
    path:'direct'|'turn';
    connectionState:RTCPeerConnectionState;
    local:Candidate|null;
    remote:Candidate|null;
    roundTripMs:number|null;
    bytesSent:number|null;
    bytesReceived:number|null;
}

export interface Candidate {
    // `host` (a local address), `srflx` or `prflx` (an address seen
    // through NAT), or `relay` (a TURN server)
    type:string|null;
    protocol:string|null;
    address:string|null;
    port:number|null;
    // for a relay candidate, how the page reaches its TURN server
    relayProtocol?:string;
}

type Stat = { id:string; type:string; [key:string]:unknown }

/**
 * Read the connection info from a peer connection's stats. `null`
 * when no candidate pair is in use yet.
 */
export async function readConnInfo (
    pc:RTCPeerConnection
):Promise<ConnInfo|null> {
    const report = await pc.getStats()
    const stats = new Map<string, Stat>()
    report.forEach((s:Stat) => stats.set(s.id, s))

    const pair = selectedPair(stats)
    if (!pair) return null
    const local = candidate(stats.get(str(pair.localCandidateId) ?? ''))
    const remote = candidate(stats.get(str(pair.remoteCandidateId) ?? ''))
    const rtt = num(pair.currentRoundTripTime)

    return {
        path: (local?.type === 'relay' || remote?.type === 'relay') ?
            'turn' :
            'direct',
        connectionState: pc.connectionState,
        local,
        remote,
        roundTripMs: rtt === null ? null : Math.round(rtt * 1000),
        bytesSent: num(pair.bytesSent),
        bytesReceived: num(pair.bytesReceived)
    }
}

/**
 * The connection info in plain words.
 */
export interface ConnDescription {
    // how the two pages are connected
    path:string;
    // what kind of address each end uses, local end first
    ends:string[];
    // the candidate types in use, each once
    key:{ type:string; meaning:string }[];
}

const TYPE_MEANINGS:Record<string, string> = {
    host: 'an address of this device\'s own network interface',
    srflx: 'this device\'s public address as a STUN server saw it, ' +
        'outside its NAT',
    prflx: '(peer-reflexive) an ICE candidate type discovered on the fly during ' +
        'connectivity checks rather than gathered upfront.',
    relay: 'an address on a TURN server that forwards the packets'
}

export function describeConnInfo (info:ConnInfo):ConnDescription {
    const ends = [
        endSentence(info.local, 'This page', 'this page'),
        endSentence(info.remote, 'The other page', 'the other page')
    ].filter(sentence => sentence !== null)
    return { path: pathSentence(info), ends, key: typeKey(info) }
}

function typeKey ({ local, remote }:ConnInfo):ConnDescription['key'] {
    const types = new Set([local?.type, remote?.type])
    return [...types].flatMap(type => {
        const meaning = type && TYPE_MEANINGS[type]
        return meaning ? [{ type, meaning }] : []
    })
}

function pathSentence ({ path, remote }:ConnInfo):string {
    // Checked first: a TURN server can be on this machine too.
    if (path === 'turn') {
        return 'No direct path between the two pages worked, so ' +
            'packets go through a TURN server.'
    }
    if (remote?.address === '127.0.0.1' || remote?.address === '::1') {
        return 'The pages are connected directly, and the other page ' +
            'is on this machine.'
    }
    return 'The pages are connected directly.'
}

/**
 * One end of the connection, without WebRTC's raw type names. `null`
 * when the end's type is unknown. `owner` names whose TURN server a
 * `relay` end is on.
 */
function endSentence (
    end:Candidate|null,
    subject:string,
    owner:string
):string|null {
    const kind = addressKind(end?.type, owner)
    if (!end || !kind) return null
    const hidden = end.address === null ?
        ', and the browser hides this address' :
        ''
    return `${subject} uses ${kind}${hidden}.`
}

function addressKind (
    type:string|null|undefined,
    owner:string
):string|null {
    switch (type) {
        case 'host':
            return "an address of its device's own network interface"
        case 'srflx':
            return 'its public address, as a STUN server saw it'
        case 'prflx':
            return 'an address discovered by connectivity checks'
        case 'relay':
            return `an address on ${owner}'s TURN server`
        default:
            return null
    }
}

/**
 * The candidate pair in use. Chromium and Safari name it on the
 * `transport` stat. Firefox has no `transport` stat, and marks the
 * pair `selected` instead.
 */
function selectedPair (stats:Map<string, Stat>):Stat|null {
    for (const s of stats.values()) {
        if (s.type !== 'transport') continue
        const pair = stats.get(str(s.selectedCandidatePairId) ?? '')
        if (pair) return pair
    }
    const pairs = [...stats.values()].filter(s => {
        return s.type === 'candidate-pair'
    })
    return (
        pairs.find(s => s.selected === true) ??
        pairs.find(s => s.nominated === true && s.state === 'succeeded') ??
        null
    )
}

function candidate (s:Stat|undefined):Candidate|null {
    if (!s) return null
    const info:Candidate = {
        type: str(s.candidateType),
        protocol: str(s.protocol),
        // `ip` is the older name of `address`. Browsers may hide their
        // own address, and report an empty string.
        address: str(s.address) || str(s.ip) || null,
        port: num(s.port)
    }
    const relayProtocol = str(s.relayProtocol)
    if (relayProtocol) info.relayProtocol = relayProtocol
    return info
}

function str (v:unknown):string|null {
    return typeof v === 'string' ? v : null
}

function num (v:unknown):number|null {
    return typeof v === 'number' ? v : null
}
