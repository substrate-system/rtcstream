import { test } from '@substrate-system/tapzero'
import { connect } from '#rtc'
import type { Connection } from '../src/index.js'
import { signalingPair } from './helpers.js'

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
