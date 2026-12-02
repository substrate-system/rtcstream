import { test } from '@substrate-system/tapzero'
import { fromDataChannel, type Outgoing } from '../src/index.js'
import { connect } from '#rtc'
import { channelPair, signalingPair } from './helpers.js'

const KiB = 1024
const MiB = 1024 * KiB

/**
 * The bytes of burst message `i`: a pattern that differs per message, so
 * a dropped or reordered message shows up as a byte mismatch.
 */
function burstMessage (i:number, size:number):Uint8Array {
    const msg = new Uint8Array(size)
    for (let j = 0; j < size; j++) msg[j] = (i * 7 + j) % 251
    return msg
}

/**
 * Read `count` messages and check each against `burstMessage`. Resolves
 * with the index of the first bad message, or -1.
 */
async function readBurst (
    reader:ReadableStreamDefaultReader<string|Uint8Array>,
    count:number,
    size:number
):Promise<number> {
    for (let i = 0; i < count; i++) {
        const { value, done } = await reader.read()
        if (done || !(value instanceof Uint8Array)) return i
        if (value.byteLength !== size) return i
        for (let j = 0; j < size; j++) {
            if (value[j] !== (i * 7 + j) % 251) return i
        }
    }
    return -1
}

test('a burst of 8 MiB in 16 KiB writes arrives intact', async t => {
    const pair = channelPair()
    await pair.open
    const a = fromDataChannel(pair.a)
    const b = fromDataChannel(pair.b)
    const writer = a.writable.getWriter()
    const reader = b.readable.getReader()

    const size = 16 * KiB
    const count = (8 * MiB) / size
    const received = readBurst(reader, count, size)

    const writes:Promise<void>[] = []
    for (let i = 0; i < count; i++) {
        await writer.ready
        writes.push(writer.write(burstMessage(i, size)))
    }
    await Promise.all(writes)
    t.ok(true, 'every write should resolve')

    t.equal(await received, -1, 'should read every byte in order')
    pair.destroy()
})

test('writes wait for buffered data to drain', async t => {
    const pair = channelPair()
    await pair.open
    const a = fromDataChannel(pair.a)
    const b = fromDataChannel(pair.b)
    const writer = a.writable.getWriter()
    const reader = b.readable.getReader()

    const highWaterMark = 1 * MiB
    const size = 16 * KiB
    const count = (8 * MiB) / size
    const received = readBurst(reader, count, size)

    t.equal(writer.desiredSize, highWaterMark,
        'the queue should hold 1 MiB by default')

    // Write everything without waiting. After each write settles, the
    // channel should hold no more than the high-water mark.
    let maxBuffered = 0
    let pending:Promise<void>|null = null
    let pendingSettled = false
    const writes:Promise<void>[] = []
    for (let i = 0; i < count; i++) {
        const write = writer.write(burstMessage(i, size)).then(() => {
            maxBuffered = Math.max(maxBuffered, pair.a.bufferedAmount)
        })
        writes.push(write)
        if (!pending && (writer.desiredSize ?? 1) <= 0) {
            pending = write
            write.then(() => { pendingSettled = true })
        }
    }

    t.ok(pending, 'desiredSize should go non-positive during the burst')
    t.equal(pendingSettled, false,
        'the write that filled the queue should still be pending')
    await pending
    t.equal(pendingSettled, true, 'the pending write should settle later')

    await Promise.all(writes)
    t.ok(maxBuffered <= highWaterMark,
        'the channel should buffer at most the high-water mark')
    t.equal(await received, -1, 'should read every byte in order')
    pair.destroy()
})

test('a write over maxMessageSize rejects and the writable lives on',
    async t => {
        const pair = channelPair()
        await pair.open
        const a = fromDataChannel(pair.a, { maxMessageSize: 1024 })
        const b = fromDataChannel(pair.b)
        const writer = a.writable.getWriter()
        const reader = b.readable.getReader()

        const cases:[string, Outgoing][] = [
            ['bytes', new Uint8Array(1025)],
            ['string', 'x'.repeat(1025)],
            // 342 three-byte characters are 1026 bytes
            ['multi-byte string', '€'.repeat(342)],
            ['Blob', new Blob([new Uint8Array(2048)])],
        ]
        for (const [name, chunk] of cases) {
            try {
                await writer.write(chunk)
                t.fail(`an oversized ${name} should reject`)
            } catch (err) {
                t.ok(err instanceof Error,
                    `an oversized ${name} should reject with an Error`)
            }
        }

        await writer.write(new Uint8Array(1024))
        await writer.write('small')
        const first = await reader.read()
        t.equal((first.value as Uint8Array).byteLength, 1024,
            'a write at the limit should arrive')
        t.equal((await reader.read()).value, 'small',
            'a later small write should arrive')
        t.equal(pair.a.readyState, 'open', 'the channel should stay open')
        pair.destroy()
    })

test('connect(): a write over sctp.maxMessageSize rejects', async t => {
    const [sa, sb] = signalingPair()
    const [a, b] = await Promise.all([
        connect({ signaling: sa, polite: true }),
        connect({ signaling: sb, polite: false })
    ])
    const limit = a.pc.sctp?.maxMessageSize
    t.ok(limit && limit > 0 && Number.isFinite(limit),
        'the peer connection should report a finite max message size')

    const writer = a.writable.getWriter()
    const reader = b.readable.getReader()
    try {
        await writer.write(new Uint8Array(limit! + 1))
        t.fail('should reject')
    } catch (err) {
        t.ok(err instanceof Error, 'should reject with an Error')
    }

    await writer.write('still open')
    t.equal((await reader.read()).value, 'still open',
        'a later write should arrive')
    t.equal(a.channel.readyState, 'open', 'the channel should stay open')
    a.close()
    b.close()
    await Promise.all([a.closed, b.closed])
})

test('maxQueued: a peer that never reads errors and closes', async t => {
    const [sa, sb] = signalingPair()
    const [a, b] = await Promise.all([
        connect({ signaling: sa, polite: true }),
        connect({ signaling: sb, polite: false, maxQueued: 3 })
    ])

    // b never reads, so its queue overflows on the fourth message.
    const writer = a.writable.getWriter()
    for (let i = 0; i < 10; i++) {
        writer.write('msg ' + i).catch(() => {})
    }

    await b.closed.catch(() => {})
    t.ok(true, "the overflowing peer's channel should close")
    await a.closed.catch(() => {})
    t.ok(true, "the sender's channel should close too")

    try {
        await b.readable.getReader().read()
        t.fail('reading should not succeed')
    } catch (err) {
        t.ok(err instanceof Error, 'the readable should be errored')
    }
})

test('a send waiting on backpressure rejects when the channel closes',
    async t => {
        const pair = channelPair()
        await pair.open
        const size = 16 * KiB
        const a = fromDataChannel(pair.a, {
            highWaterMark: 64 * KiB,
            bufferedAmountLowThreshold: 16 * KiB
        })
        const writer = a.writable.getWriter()

        // Queue far more than the channel may buffer. Once a write
        // leaves more than the threshold buffered, the next send has to
        // wait, and the remote peer goes away so the buffer never drains.
        let full:() => void
        const filled = new Promise<void>(resolve => { full = resolve })
        const writes:Promise<void>[] = []
        for (let i = 0; i < 512; i++) {
            writes.push(writer.write(new Uint8Array(size)).then(() => {
                if (pair.a.bufferedAmount > 16 * KiB) full()
            }))
        }
        writes.forEach(w => w.catch(() => {}))

        await filled
        pair.pcB.close()

        try {
            await writes[writes.length - 1]
            t.fail('the last write should not resolve')
        } catch (err) {
            t.ok(err instanceof Error, 'the waiting write should reject')
        }
        await a.closed.catch(() => {})
        t.ok(true, 'closed should settle')
        pair.destroy()
    })
