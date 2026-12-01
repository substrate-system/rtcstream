import { test } from '@substrate-system/tapzero'
import { connect } from '#rtc'
import type { Connection } from '../src/index.js'
import type { SignalMessage } from '../src/signaling.js'
import { signalingPair, tap, hellos } from './helpers.js'

test('connect() with polite omitted on both sides', async t => {
    const [sa, sb] = signalingPair()
    const [a, b] = await Promise.all([
        connect({ signaling:sa }),
        connect({ signaling:sb })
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
            return { ...msg, nonce:await theirs.promise }
        }
    }
    const [pa, pb] = signalingPair()
    const sa = tap(pa, swap(firstA, firstB))
    const sb = tap(pb, swap(firstB, firstA))

    const [a, b] = await Promise.all([
        connect({ signaling:sa }),
        connect({ signaling:sb })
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

function deferred<T> () {
    let resolve!:(value:T) => void
    const promise = new Promise<T>(r => { resolve = r })
    return { promise, resolve }
}

/**
 * Send one message each way. Resolves true when both arrive intact.
 */
export async function roundTrip (
    a:Connection,
    b:Connection
):Promise<boolean> {
    const wa = a.writable.getWriter()
    const wb = b.writable.getWriter()
    const ra = a.readable.getReader()
    const rb = b.readable.getReader()
    try {
        await wa.write('ping')
        const got = (await rb.read()).value
        await wb.write(new Uint8Array([7, 8]))
        const back = (await ra.read()).value as Uint8Array
        return got === 'ping' &&
            back instanceof Uint8Array &&
            back.length === 2 && back[0] === 7 && back[1] === 8
    } finally {
        wa.releaseLock()
        wb.releaseLock()
        ra.releaseLock()
        rb.releaseLock()
    }
}

async function closeBoth (a:Connection, b:Connection):Promise<void> {
    a.close()
    b.close()
    await Promise.all([a.closed, b.closed])
}
