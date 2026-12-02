import { test } from '@substrate-system/tapzero'
import { connect, RTCPeerConnection } from '#rtc'
import type { SignalMessage } from '../src/signaling.js'
import {
    signalingPair,
    tap,
    hellos,
    roundTrip,
    closeBoth,
    type Tapped
} from './helpers.js'

test('connect() with polite omitted on both sides', async t => {
    const [sa, sb] = signalingPair()
    const [a, b] = await Promise.all([
        connect({ signaling: sa }),
        connect({ signaling: sb })
    ])
    t.equal(a.channel.readyState, 'open', 'channel a is open')
    t.equal(b.channel.readyState, 'open', 'channel b is open')
    t.ok(await roundTrip(a, b), 'data round-trips both ways')
    await closeBoth(a, b)
})

test('an equal-nonce tie is re-rolled and the peers connect', async t => {
    // Each side's first hello is rewritten to carry the other side's
    // nonce, so each peer receives a hello with its own nonce.
    const firstA = deferred<number>()
    const firstB = deferred<number>()
    const swap = (
        mine:ReturnType<typeof deferred<number>>,
        theirs:ReturnType<typeof deferred<number>>
    ) => {
        let seen = false
        return async (msg:SignalMessage) => {
            if (msg.type !== 'hello' || seen) return msg
            seen = true
            mine.resolve(msg.nonce)
            return { ...msg, nonce: await theirs.promise }
        }
    }
    const [pa, pb] = signalingPair()
    const sa = tap(pa, swap(firstA, firstB))
    const sb = tap(pb, swap(firstB, firstA))

    const [a, b] = await Promise.all([
        connect({ signaling: sa }),
        connect({ signaling: sb })
    ])
    t.ok(await roundTrip(a, b), 'data round-trips both ways')

    const rerolled = (written:SignalMessage[]) => {
        const [, second] = hellos(written)
        return !!second && second.type === 'hello' &&
            second.ack === undefined
    }
    t.ok(rerolled(sa.written), 'a sends a fresh plain hello')
    t.ok(rerolled(sb.written), 'b sends a fresh plain hello')
    await closeBoth(a, b)
})

test('glare: both peers start connect() in the same tick', async t => {
    const cases:[string, boolean|undefined, boolean|undefined][] = [
        ['polite omitted', undefined, undefined],
        ['explicit opposite roles', false, true]
    ]
    for (const [name, politeA, politeB] of cases) {
        const [sa, sb] = signalingPair()
        // both calls start before either awaits anything
        const pa = connect({ signaling: sa, polite: politeA })
        const pb = connect({ signaling: sb, polite: politeB })
        const [a, b] = await Promise.all([pa, pb])
        t.ok(await roundTrip(a, b), `${name}: both resolve and carry data`)
        await closeBoth(a, b)
    }
})

test('explicit polite on both sides writes no hello', async t => {
    const [pa, pb] = signalingPair()
    const sa = tap(pa)
    const sb = tap(pb)
    const [a, b] = await Promise.all([
        connect({ signaling: sa, polite: true }),
        connect({ signaling: sb, polite: false })
    ])
    t.equal(hellos(sa.written).length, 0, 'a writes no hello')
    t.equal(hellos(sb.written).length, 0, 'b writes no hello')
    await closeBoth(a, b)
})

test('simultaneous start: each peer writes at most two hellos', async t => {
    const [pa, pb] = signalingPair()
    const sa = tap(pa)
    const sb = tap(pb)
    const [a, b] = await Promise.all([
        connect({ signaling: sa }),
        connect({ signaling: sb })
    ])
    t.ok(hellos(sa.written).length <= 2, 'a writes at most two hellos')
    t.ok(hellos(sb.written).length <= 2, 'b writes at most two hellos')
    await closeBoth(a, b)
})

for (const late of ['a', 'b']) {
    test(`late join: the first hello from ${late} is lost`, async t => {
        // Drop the first hello one peer writes, as if the other peer
        // was not listening yet.
        let dropped = false
        const dropFirst = (msg:SignalMessage) => {
            if (msg.type !== 'hello' || dropped) return msg
            dropped = true
            return null
        }
        const [pa, pb] = signalingPair()
        const sa = tap(pa, late === 'a' ? dropFirst : undefined)
        const sb = tap(pb, late === 'b' ? dropFirst : undefined)
        const [a, b] = await Promise.all([
            connect({ signaling: sa }),
            connect({ signaling: sb })
        ])
        t.ok(dropped, 'a hello was dropped')
        t.ok(await roundTrip(a, b), 'data round-trips both ways')
        t.ok(hellos(sa.written).length <= 2, 'a writes at most two hellos')
        t.ok(hellos(sb.written).length <= 2, 'b writes at most two hellos')
        await closeBoth(a, b)
    })
}

test('a hello after open gets no reply', async t => {
    const [pa, pb] = signalingPair()
    const sa = tap(pa)
    const sb = tap(pb)
    const [a, b] = await Promise.all([
        connect({ signaling: sa }),
        connect({ signaling: sb })
    ])
    const before = hellos(sa.written).length
    sa.inject({ type: 'hello', nonce: 12345 })
    sa.inject({ type: 'hello', nonce: 54321, ack: 1 })

    // The injected hellos are already queued in the signaling
    // readable, and connect() reads it continuously, so they are
    // handled long before two network round trips finish.
    t.ok(await roundTrip(a, b), 'data round-trips after the hello')
    t.ok(await roundTrip(a, b), 'and again')
    t.equal(hellos(sa.written).length, before, 'no hello written in reply')
    t.equal(a.channel.readyState, 'open', 'channel a stays open')
    t.equal(b.channel.readyState, 'open', 'channel b stays open')
    await closeBoth(a, b)
})

/**
 * Two taps that forward only `hello` messages, so neither side can
 * open. When either side writes its first description (its roles are
 * settled), `onSettled` gets that side's tap and the other one's.
 */
function settledPair (
    onSettled:(settled:Tapped, other:Tapped) => void
):[Tapped, Tapped] {
    let seen = false
    const helloOnly = (mine:() => Tapped, other:() => Tapped) => {
        return (msg:SignalMessage) => {
            if (msg.type === 'hello') return msg
            if (msg.type === 'description' && !seen) {
                seen = true
                onSettled(mine(), other())
            }
            return null
        }
    }
    const [pa, pb] = signalingPair()
    const sa:Tapped = tap(pa, helloOnly(() => sa, () => sb))
    const sb:Tapped = tap(pb, helloOnly(() => sb, () => sa))
    return [sa, sb]
}

/**
 * An RTCPeerConnection class that records every instance it makes.
 */
function recording () {
    const made:RTCPeerConnection[] = []
    class Recorder extends RTCPeerConnection {
        constructor (config?:RTCConfiguration) {
            super(config)
            made.push(this)
        }
    }
    return { made, PC: Recorder as typeof RTCPeerConnection }
}

test('a hello with a new nonce before open rejects', async t => {
    const settled = deferred<Tapped>()
    const [sa, sb] = settledPair(side => {
        side.inject({ type: 'hello', nonce: 0xfffffff0 })
        settled.resolve(side)
    })
    const abort = new AbortController()
    const sides = [sa, sb].map(s => {
        const rec = recording()
        const result = connect({
            signaling: s,
            signal: abort.signal,
            RTCPeerConnection: rec.PC
        }).then(() => null, (err:unknown) => err as Error)
        return { s, rec, result }
    })

    const side = await settled.promise
    const restarted = sides.find(x => x.s === side)!
    const other = sides.find(x => x.s !== side)!
    const err = await restarted.result
    t.equal(err?.name, 'PeerRestartError',
        'connect() rejects with PeerRestartError')
    t.equal(restarted.rec.made.length, 1, 'it made one peer connection')
    t.equal(restarted.rec.made[0]?.connectionState, 'closed',
        'and that peer connection is closed')

    abort.abort()
    t.equal((await other.result)?.name, 'AbortError',
        'the other side waits until aborted')
})

/**
 * Two taps that forward everything. When either side writes its first
 * description (its roles are settled, and it has not opened), `inject`
 * runs with that side's tap and the other one's.
 */
function injectOnSettle (
    inject:(settled:Tapped, other:Tapped) => void
):[Tapped, Tapped] {
    let seen = false
    const watch = (mine:() => Tapped, other:() => Tapped) => {
        return (msg:SignalMessage) => {
            if (msg.type === 'description' && !seen) {
                seen = true
                inject(mine(), other())
            }
            return msg
        }
    }
    const [pa, pb] = signalingPair()
    const sa:Tapped = tap(pa, watch(() => sa, () => sb))
    const sb:Tapped = tap(pb, watch(() => sb, () => sa))
    return [sa, sb]
}

test('a hello repeating the settled nonce before open is ignored',
    async t => {
        const [sa, sb] = injectOnSettle((side, other) => {
            const theirs = hellos(other.written).at(-1)!
            const mine = hellos(side.written).at(-1)!
            if (theirs.type !== 'hello' || mine.type !== 'hello') return
            side.inject({ type: 'hello', nonce: theirs.nonce, ack: mine.nonce })
        })
        const [a, b] = await Promise.all([
            connect({ signaling: sa }),
            connect({ signaling: sb })
        ])
        t.ok(await roundTrip(a, b), 'both sides open and carry data')
        await closeBoth(a, b)
    })

test('explicit polite: a hello before open does not reject', async t => {
    const [sa, sb] = injectOnSettle(side => {
        side.inject({ type: 'hello', nonce: 0xfffffff0 })
    })
    const [a, b] = await Promise.all([
        connect({ signaling: sa, polite: true }),
        connect({ signaling: sb, polite: false })
    ])
    t.ok(await roundTrip(a, b), 'both sides open and carry data')
    await closeBoth(a, b)
})

function deferred<T> () {
    let resolve!:(value:T) => void
    const promise = new Promise<T>(_resolve => { resolve = _resolve })
    return { promise, resolve }
}
