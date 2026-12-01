import { test } from '@substrate-system/tapzero'
import { connect } from '#rtc'
import { fromDataChannel } from '../src/index.js'
import { channelPair, signalingPair } from './helpers.js'

const KiB = 1024
const MiB = 1024 * KiB

test('writable.close() delivers a final burst before the remote ends',
    async t => {
        const pair = channelPair()
        await pair.open
        // A high-water mark this large lets the whole burst sit in the
        // channel's buffer when close() is called.
        const a = fromDataChannel(pair.a, { highWaterMark:8 * MiB })
        const b = fromDataChannel(pair.b)
        const writer = a.writable.getWriter()
        const reader = b.readable.getReader()

        const size = 16 * KiB
        const count = 256
        for (let i = 0; i < count; i++) {
            const msg = new Uint8Array(size)
            msg.fill(i % 256)
            writer.write(msg).catch(() => {})
        }
        const closing = writer.close()

        let got = 0
        let intact = true
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            const bytes = value as Uint8Array
            if (bytes.byteLength !== size || bytes[0] !== got % 256 ||
                bytes[size - 1] !== got % 256) intact = false
            got++
        }

        t.equal(got, count, 'should read every message before the end')
        t.ok(intact, 'messages should arrive intact and in order')
        await closing
        t.ok(true, 'writer.close() should resolve')
        await a.closed
        t.equal(pair.a.readyState, 'closed', 'the channel should be closed')
        pair.destroy()
    })

test('writable.abort() closes the channel on both ends', async t => {
    const pair = channelPair()
    await pair.open
    const a = fromDataChannel(pair.a)
    const b = fromDataChannel(pair.b)
    const reader = b.readable.getReader()

    await a.writable.abort(new Error('stop'))
    const end = await reader.read()
    t.equal(end.done, true, 'the remote readable should end')
    await a.closed
    t.ok(true, 'local closed should settle')
    pair.destroy()
})

test('readable.cancel() closes the channel', async t => {
    const pair = channelPair()
    await pair.open
    const a = fromDataChannel(pair.a)
    const b = fromDataChannel(pair.b)
    const reader = b.readable.getReader()

    await a.readable.cancel(new Error('not interested'))
    const end = await reader.read()
    t.equal(end.done, true, 'the remote readable should end')
    await a.closed
    t.equal(pair.a.readyState, 'closed', 'the local channel should close')
    pair.destroy()
})

test('after a remote close the readable ends and writes reject',
    async t => {
        const pair = channelPair()
        await pair.open
        const a = fromDataChannel(pair.a)
        const b = fromDataChannel(pair.b)
        const reader = a.readable.getReader()
        const writer = a.writable.getWriter()

        b.close()
        const end = await reader.read()
        t.equal(end.done, true, 'the local readable should end normally')
        await a.closed
        t.ok(true, 'local closed should resolve')

        try {
            await writer.write('too late')
            t.fail('the write should reject')
        } catch (err) {
            t.ok(err instanceof Error, 'the write should reject')
        }
        pair.destroy()
    })

test('closing a connect() channel closes its peer connection', async t => {
    const [sa, sb] = signalingPair()
    const [a, b] = await Promise.all([
        connect({ signaling:sa, polite:true }),
        connect({ signaling:sb, polite:false })
    ])

    a.close()
    await Promise.all([a.closed, b.closed])
    t.equal(a.pc.connectionState, 'closed',
        'the closing peer connection should be closed')
    t.equal(b.pc.connectionState, 'closed',
        'the remote peer connection should be closed')
})

test('fromDataChannel leaves its peer connection open', async t => {
    const pair = channelPair()
    await pair.open
    const a = fromDataChannel(pair.a)
    fromDataChannel(pair.b)

    a.close()
    await a.closed
    t.notEqual(pair.pcA.connectionState, 'closed',
        'the peer connection should not be closed')
    t.notEqual(pair.pcB.connectionState, 'closed',
        'the remote peer connection should not be closed')
    pair.destroy()
})

test('an error on the channel errors both streams and rejects closed',
    async t => {
        const pair = channelPair()
        await pair.open
        const a = fromDataChannel(pair.a)
        const reader = a.readable.getReader()
        const writer = a.writable.getWriter()

        pair.a.dispatchEvent(new Event('error'))

        await rejects(t, a.closed, 'closed should reject with an Error')
        await rejects(t, reader.read(),
            'the readable should be errored')
        await rejects(t, writer.write('after the error'),
            'the writable should be errored')
        pair.destroy()
    })

test('a failed connect() peer connection errors both streams',
    async t => {
        const [sa, sb] = signalingPair()
        const [a, b] = await Promise.all([
            connect({ signaling:sa, polite:true }),
            connect({ signaling:sb, polite:false })
        ])
        const reader = a.readable.getReader()
        const writer = a.writable.getWriter()

        // Make the peer connection report a failure, as it would after
        // ICE gives up.
        Object.defineProperty(a.pc, 'connectionState', {
            configurable:true,
            get: () => 'failed'
        })
        a.pc.dispatchEvent(new Event('connectionstatechange'))

        await rejects(t, a.closed, 'closed should reject with an Error')
        await rejects(t, reader.read(), 'the readable should be errored')
        await rejects(t, writer.write('after the failure'),
            'the writable should be errored')

        delete (a.pc as { connectionState?:unknown }).connectionState
        t.equal(a.pc.connectionState, 'closed',
            'the peer connection should be closed')
        b.close()
        await b.closed.catch(() => {})
    })

async function rejects (
    t:{ ok:(value:unknown, msg?:string) => void },
    promise:Promise<unknown>,
    msg:string
):Promise<void> {
    try {
        await promise
        t.ok(false, msg)
    } catch (err) {
        t.ok(err instanceof Error, msg)
    }
}
