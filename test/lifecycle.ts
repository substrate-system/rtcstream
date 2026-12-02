import { test } from '@substrate-system/tapzero'
import { connect, RTCPeerConnection } from '#rtc'
import { fromDataChannel } from '../src/index.js'
import { channelPair, signalingPair, tap } from './helpers.js'

const KiB = 1024
const MiB = 1024 * KiB

test('writable.close() delivers a final burst before the remote ends',
    async t => {
        const pair = channelPair()
        await pair.open
        // A high-water mark this large lets the whole burst sit in the
        // channel's buffer when close() is called.
        const a = fromDataChannel(pair.a, { highWaterMark: 8 * MiB })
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
        connect({ signaling: sa, polite: true }),
        connect({ signaling: sb, polite: false })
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
            connect({ signaling: sa, polite: true }),
            connect({ signaling: sb, polite: false })
        ])
        const reader = a.readable.getReader()
        const writer = a.writable.getWriter()

        // Make the peer connection report a failure, as it would after
        // ICE gives up.
        Object.defineProperty(a.pc, 'connectionState', {
            configurable: true,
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

class Stop extends Error {}

/**
 * An RTCPeerConnection class that keeps every instance it makes.
 */
function recording ():{
    PC:typeof globalThis.RTCPeerConnection,
    made:RTCPeerConnection[]
} {
    const made:RTCPeerConnection[] = []
    class Recording extends RTCPeerConnection {
        constructor (config?:RTCConfiguration) {
            super(config)
            made.push(this)
        }
    }
    return { PC: Recording, made }
}

test('aborting before the remote answers rejects and closes the pc',
    async t => {
        const controller = new AbortController()
        const [sa] = signalingPair()
        // Abort once the offer is written, so a peer connection exists.
        // Nobody listens on the other end, so no answer ever comes.
        const signaling = tap(sa, msg => {
            if (msg.type === 'description') {
                queueMicrotask(() => controller.abort(new Stop()))
            }
            return msg
        })
        const { PC, made } = recording()

        try {
            await connect({
                signaling,
                polite: false,
                signal: controller.signal,
                RTCPeerConnection: PC
            })
            t.fail('connect() should reject')
        } catch (err) {
            t.ok(err instanceof Stop, 'should reject with the abort reason')
        }
        t.equal(made.length, 1, 'a peer connection should have been made')
        t.equal(made[0].connectionState, 'closed',
            'the peer connection should be closed')
    })

test('aborting during the role tie-break rejects with the reason',
    async t => {
        const controller = new AbortController()
        const [sa] = signalingPair()
        const signaling = tap(sa, msg => {
            if (msg.type === 'hello') {
                queueMicrotask(() => controller.abort(new Stop()))
            }
            return msg
        })
        const { PC, made } = recording()

        try {
            await connect({
                signaling,
                signal: controller.signal,
                RTCPeerConnection: PC
            })
            t.fail('connect() should reject')
        } catch (err) {
            t.ok(err instanceof Stop, 'should reject with the abort reason')
        }
        t.ok(made.every(pc => pc.connectionState === 'closed'),
            'no peer connection should be left open')
    })

test('an AbortSignal.timeout() rejects with a TimeoutError', async t => {
    const [sa] = signalingPair()
    // Node unrefs the timer behind AbortSignal.timeout(), and nothing
    // else holds the event loop here (no peer connection yet), so Node
    // could exit before the timeout fires. Hold the loop open.
    const keepAlive = setInterval(() => {}, 1000)
    try {
        await connect({ signaling: sa, signal: AbortSignal.timeout(10) })
        t.fail('connect() should reject')
    } catch (err) {
        t.equal((err as Error).name, 'TimeoutError',
            'should reject with the timeout reason')
    } finally {
        clearInterval(keepAlive)
    }
})

test('an already aborted signal rejects at once', async t => {
    const [sa] = signalingPair()
    const { PC, made } = recording()
    try {
        await connect({
            signaling: sa,
            signal: AbortSignal.abort(new Stop()),
            RTCPeerConnection: PC
        })
        t.fail('connect() should reject')
    } catch (err) {
        t.ok(err instanceof Stop, 'should reject with the abort reason')
    }
    t.equal(made.length, 0, 'no peer connection should be made')
})

test('aborting after open closes the connection', async t => {
    const controller = new AbortController()
    const [sa, sb] = signalingPair()
    const [a, b] = await Promise.all([
        connect({ signaling: sa, polite: true, signal: controller.signal }),
        connect({ signaling: sb, polite: false })
    ])
    const reader = b.readable.getReader()

    controller.abort(new Stop())
    await a.closed
    t.ok(true, 'closed should settle')
    t.equal(a.pc.connectionState, 'closed',
        'the peer connection should be closed')
    t.equal((await reader.read()).done, true,
        'the remote readable should end')
    await b.closed
})

test('after close, the signaling streams are unlocked and open',
    async t => {
        const [sa, sb] = signalingPair()
        const [a, b] = await Promise.all([
            connect({ signaling: sa, polite: true }),
            connect({ signaling: sb, polite: false })
        ])
        a.close()
        await Promise.all([a.closed, b.closed])

        t.equal(sa.readable.locked, false, 'readable a should be unlocked')
        t.equal(sa.writable.locked, false, 'writable a should be unlocked')
        t.equal(sb.readable.locked, false, 'readable b should be unlocked')
        t.equal(sb.writable.locked, false, 'writable b should be unlocked')

        // Fresh locks still carry messages, so nothing was closed.
        const writer = sa.writable.getWriter()
        const reader = sb.readable.getReader()
        const msg = { type: 'hello' as const, nonce: 42 }
        await writer.write(msg)
        let got = await reader.read()
        // skip anything left over from the connection
        while (!got.done && got.value.type !== 'hello') {
            got = await reader.read()
        }
        t.deepEqual(got.value, msg, 'a message should still get through')
        writer.releaseLock()
        reader.releaseLock()
    })

test('after an abort, the signaling streams are unlocked', async t => {
    const [sa] = signalingPair()
    const controller = new AbortController()
    const connecting = connect({
        signaling: sa,
        polite: false,
        signal: controller.signal
    })
    controller.abort(new Stop())
    await connecting.catch(() => {})

    t.equal(sa.readable.locked, false, 'the readable should be unlocked')
    t.equal(sa.writable.locked, false, 'the writable should be unlocked')
    const writer = sa.writable.getWriter()
    await writer.write({ type: 'candidate', candidate: null })
    t.ok(true, 'a fresh writer should still write')
    writer.releaseLock()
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

test('fromDataChannel on a closed channel ends right away', async t => {
    const pair = channelPair()
    await pair.open
    const ended = new Promise(resolve => {
        pair.a.addEventListener('close', resolve, { once: true })
    })
    pair.b.close()
    await ended
    t.equal(pair.a.readyState, 'closed', 'the channel should be closed')

    const a = fromDataChannel(pair.a)
    await a.closed
    t.ok(true, 'closed should resolve')
    const end = await a.readable.getReader().read()
    t.equal(end.done, true, 'the readable should end')
    pair.destroy()
})
