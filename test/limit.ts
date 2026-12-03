import { test } from '@substrate-system/tapzero'
import { connect, RTCPeerConnection } from '#rtc'
import { pair } from '../src/signaling.js'
import { tap } from './helpers.js'

/**
 * An `RTCPeerConnection` class that counts its instances.
 */
function counting ():{
    PC:typeof globalThis.RTCPeerConnection;
    made:() => number;
} {
    let n = 0
    const Base = RTCPeerConnection as typeof globalThis.RTCPeerConnection
    class PC extends Base {
        constructor (config?:RTCConfiguration) {
            super(config)
            n++
        }
    }
    return { PC, made: () => n }
}

test('connect() rejects at the limit before signaling', async t => {
    const [s, other] = pair()
    const tapped = tap(s)
    const { PC, made } = counting()

    let err:unknown
    try {
        await connect({
            signaling: tapped,
            RTCPeerConnection: PC,
            maxPeerConnections: 0
        })
    } catch (e) {
        err = e
    }

    t.equal((err as Error)?.name, 'PeerConnectionLimitError',
        'should reject with a limit error')
    t.equal(tapped.written.length, 0, 'should write no signal message')
    t.equal(made(), 0, 'should create no peer connection')
    t.ok(!tapped.writable.locked && !tapped.readable.locked,
        'should leave the signaling streams unlocked')
    other.readable.cancel().catch(() => {})
})

test('referenced connections count toward the limit', async t => {
    const limit = 3
    const { PC, made } = counting()
    // keeps every pending connect(), and its peer connection, reachable
    const controller = new AbortController()
    const pending:Promise<unknown>[] = []

    for (let i = 0; i <= limit; i++) {
        // polite, so the peer connection is made at once. Nobody
        // answers, so connect() stays pending until the abort.
        const [s] = pair()
        pending.push(connect({
            signaling: s,
            polite: true,
            RTCPeerConnection: PC,
            maxPeerConnections: limit,
            signal: controller.signal
        }))
    }
    t.ok(made() <= limit, 'should create at most `limit` connections')

    controller.abort()
    const results = await Promise.allSettled(pending)
    const limited = results.filter(r => {
        return r.status === 'rejected' &&
            r.reason?.name === 'PeerConnectionLimitError'
    })
    t.ok(limited.length >= 1, 'a call past the limit should reject')
})
