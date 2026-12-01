import { test } from '@substrate-system/tapzero'
import { fromDataChannel } from '../src/index.js'
import { channelPair } from './helpers.js'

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
