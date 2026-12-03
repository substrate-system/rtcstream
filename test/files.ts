import { test } from '@substrate-system/tapzero'
import {
    sendFile,
    receiveFiles,
    type FileEvent,
    type FileStreamEvent,
    type FileStreamStartEvent,
    type ReceiveFilesOptions
} from '../src/files.js'
import type { Incoming } from '../src/index.js'
import { connect } from '#rtc'
import { signalingPair, closeBoth } from './helpers.js'

// A frame is at most 16 KiB in total, so a frame's payload is a little
// less. These sizes cover both sides of the boundary without knowing
// the exact header size.
const FRAME = 16 * 1024

test('files: sizes around the frame boundary arrive intact', async t => {
    const rand = prng(3)
    const sizes = [0, 1, FRAME - 16, FRAME, FRAME + 1, FRAME * 5 + 7]
    for (const size of sizes) {
        const bytes = randomBytes(rand, size)
        const file = new File([bytes], `f${size}.bin`, {
            type: 'application/x-test'
        })
        const { writer, out } = link()
        await sendFile(writer, file)
        await writer.close()
        const events = (await out).filter(isEvent)

        const start = events.find(e => e.type === 'file')
        const done = events.find(e => e.type === 'complete')
        t.equal(start?.name, `f${size}.bin`, `${size}: name`)
        t.equal(start?.size, size, `${size}: declared size`)
        t.equal(start?.mime, 'application/x-test', `${size}: MIME type`)
        t.ok(done, `${size}: should complete`)
        t.equal(done?.blob.type, 'application/x-test', `${size}: Blob type`)
        const got = new Uint8Array(await done!.blob.arrayBuffer())
        t.ok(sameBytes(got, bytes), `${size}: same bytes`)
    }
})

test('files: a plain Blob takes its name from the name option', async t => {
    const { writer, out } = link()
    await sendFile(writer, new Blob(['hi'], { type: 'text/plain' }), {
        name: 'note.txt'
    })
    await writer.close()
    const start = (await out).filter(isEvent).find(e => e.type === 'file')
    t.equal(start?.name, 'note.txt', 'should use the name option')
    t.equal(start?.mime, 'text/plain', 'should use the Blob type')
})

test('files: the last progress and onProgress equal the size', async t => {
    const size = FRAME * 3 + 11
    const bytes = randomBytes(prng(4), size)
    const { writer, out } = link()
    const sent:number[] = []
    await sendFile(writer, new Blob([bytes]), {
        name: 'p.bin',
        onProgress: n => sent.push(n)
    })
    await writer.close()
    const progress = (await out).filter(isEvent)
        .flatMap(e => e.type === 'progress' ? [e.received] : [])

    t.ok(progress.length > 1, 'should report progress more than once')
    t.equal(progress[progress.length - 1], size, 'last progress is size')
    t.ok(sent.length > 1, 'should call onProgress more than once')
    t.equal(sent[sent.length - 1], size, 'last onProgress is size')
    t.ok(increasing(progress), 'progress only goes up')
    t.ok(increasing(sent), 'onProgress only goes up')
})

test('files: two files sent at once through one writer', async t => {
    const rand = prng(5)
    const one = randomBytes(rand, FRAME * 4 + 3)
    const two = randomBytes(rand, FRAME * 3 + 9)
    const { writer, out } = link()
    await Promise.all([
        sendFile(writer, new File([one], 'one.bin')),
        sendFile(writer, new File([two], 'two.bin'))
    ])
    await writer.close()
    const events = (await out).filter(isEvent)

    const names = new Map<number, string>()
    const blobs = new Map<string, Blob>()
    for (const e of events) {
        if (e.type === 'file') names.set(e.id, e.name)
        if (e.type === 'complete') blobs.set(names.get(e.id)!, e.blob)
    }
    t.equal(names.size, 2, 'should start two files with distinct ids')
    t.ok(interleaved(events), 'frames of the two files should interleave')
    const got1 = new Uint8Array(await blobs.get('one.bin')!.arrayBuffer())
    const got2 = new Uint8Array(await blobs.get('two.bin')!.arrayBuffer())
    t.ok(sameBytes(got1, one), 'first file is intact')
    t.ok(sameBytes(got2, two), 'second file is intact')
})

test('files: app messages pass through unchanged and in order', async t => {
    const json = JSON.stringify({ type: 'chat', text: 'hi' })
    const binary = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])
    const { writer, out } = link()
    await writer.write('before')
    const sending = sendFile(writer, new Blob([randomBytes(prng(6),
        FRAME * 2)]), { name: 'x' })
    await writer.write(json)
    await writer.write(binary)
    await writer.write('{not json')
    await sending
    await writer.write('after')
    await writer.close()
    const app = (await out).filter(item => !isEvent(item))

    t.equal(app.length, 5, 'should pass five app messages through')
    t.equal(app[0], 'before', 'a chat string')
    t.equal(app[1], json, 'app JSON')
    t.ok(app[2] instanceof Uint8Array, 'binary stays binary')
    t.deepEqual(Array.from(app[2] as Uint8Array), Array.from(binary),
        'binary keeps its bytes')
    t.equal(app[3], '{not json', 'a string that is not JSON')
    t.equal(app[4], 'after', 'a string after the file')
})

test('files: a declared size over maxFileSize gives error', async t => {
    const { writer, out } = link({ maxFileSize: FRAME })
    await sendFile(writer, new Blob([randomBytes(prng(7), FRAME * 2)]), {
        name: 'big'
    })
    await writer.write('after')
    await writer.close()
    const items = await out
    const events = items.filter(isEvent)

    t.ok(events.some(e => e.type === 'error'), 'should emit error')
    t.ok(!events.some(e => e.type === 'complete'), 'should not complete')
    t.deepEqual(items.filter(i => !isEvent(i)), ['after'],
        'its frames should not pass through')
})

test('files: bytes over the declared size give error', async t => {
    const { writer, out } = link()
    await sendFile(writer, new ShortBlob(randomBytes(prng(8), FRAME * 3),
        FRAME), { name: 'liar' })
    await writer.write('after')
    await writer.close()
    const items = await out
    const events = items.filter(isEvent)

    t.ok(events.some(e => e.type === 'error'), 'should emit error')
    t.ok(!events.some(e => e.type === 'complete'), 'should not complete')
    t.deepEqual(items.filter(i => !isEvent(i)), ['after'],
        'the extra frames should not pass through')
    t.ok(events.every(e => e.type !== 'progress' || e.received <= FRAME),
        'progress should never pass the declared size')
})

test('files: aborting through signal stops the transfer', async t => {
    const { writer, out } = link()
    const ac = new AbortController()
    const reason = new Error('stop')
    let rejected:unknown = null
    await sendFile(writer, new Blob([randomBytes(prng(10), FRAME * 6)]), {
        name: 'cancelled',
        signal: ac.signal,
        onProgress: n => { if (n > FRAME) ac.abort(reason) }
    }).catch(err => { rejected = err })
    await writer.write('after')
    await writer.close()
    const items = await out
    const events = items.filter(isEvent)

    t.equal(rejected, reason, "should reject with the signal's reason")
    t.ok(events.some(e => e.type === 'error'), 'receiver emits error')
    t.ok(!events.some(e => e.type === 'complete'), 'should not complete')
    t.deepEqual(items.filter(i => !isEvent(i)), ['after'],
        'only the app message passes through')
    t.ok(items.findIndex(i => isEvent(i) && i.type === 'error') <
        items.indexOf('after'), 'the error comes before the next message')
})

test('files: aborting during the start write gives error', async t => {
    // Nothing reads the output yet, so the start write waits on
    // backpressure when the signal aborts.
    const ts = new TransformStream<Incoming, Incoming>()
    const writer = ts.writable.getWriter()
    const ac = new AbortController()
    const reason = new Error('stop')
    const sending = sendFile(writer, new Blob([randomBytes(prng(12),
        FRAME * 2)]), { name: 'early', signal: ac.signal })
    ac.abort(reason)
    const rejected = await sending.then(() => null, err => err)

    const out = collect(ts.readable.pipeThrough(receiveFiles()))
    await writer.write('after')
    await writer.close()
    const items = await out

    t.equal(rejected, reason, "should reject with the signal's reason")
    t.ok(items.findIndex(i => isEvent(i) && i.type === 'error') !== -1,
        'receiver emits error')
    t.ok(items.findIndex(i => isEvent(i) && i.type === 'error') <
        items.indexOf('after'), 'the error comes before the next message')
})

test('files: an abort after the file completes does not reject',
    async t => {
        // Each write is held until the receiver emits its event. An empty
        // file gives one event per control message: `file`, then
        // `complete`. Abort when `complete` arrives, before the last
        // write settles.
        const inner = new TransformStream<Incoming, Incoming>()
        const innerWriter = inner.writable.getWriter()
        const events = inner.readable.pipeThrough(receiveFiles())
            .getReader()
        const ac = new AbortController()
        const seen:FileEvent[] = []
        const sink = new WritableStream<string|Uint8Array>({
            async write (msg) {
                innerWriter.write(msg).catch(() => {})
                const { value } = await events.read()
                seen.push(value as FileEvent)
                if ((value as FileEvent).type === 'complete') {
                    ac.abort(new Error('too late'))
                }
            }
        })

        const writer = sink.getWriter()
        const result = await sendFile(writer, new Blob([]), {
            name: 'empty',
            signal: ac.signal
        }).then(() => 'resolved', () => 'rejected')

        t.ok(seen.some(e => e.type === 'complete'),
            'the receiver completed the file')
        t.equal(result, 'resolved',
            'sendFile should resolve, since the file completed')
        await writer.close()
        await innerWriter.close()
        events.releaseLock()
    })

test('files: an input that ends mid-file gives error', async t => {
    const ts = new TransformStream<Incoming, Incoming>()
    const writer = ts.writable.getWriter()
    const out = collect(ts.readable.pipeThrough(receiveFiles()))

    // Cut the connection after the first frame: everything written so
    // far is delivered, then the input ends.
    const sending = sendFile(writer, new Blob([randomBytes(prng(11),
        FRAME * 4)]), {
        name: 'cut',
        onProgress: () => { writer.close().catch(() => {}) }
    }).catch(() => {})
    await sending
    const events = (await out).filter(isEvent)

    t.ok(events.some(e => e.type === 'file'), 'the file started')
    t.ok(events.some(e => e.type === 'error'), 'should emit error')
    t.ok(!events.some(e => e.type === 'complete'), 'should not complete')
})

test('files: a file and a chat string over a real connection', async t => {
    const [sa, sb] = signalingPair()
    const [a, b] = await Promise.all([
        connect({ signaling: sa }),
        connect({ signaling: sb })
    ])
    const bytes = randomBytes(prng(12), FRAME * 3 + 5)
    const writer = a.writable.getWriter()
    const reader = b.readable.pipeThrough(receiveFiles()).getReader()

    const sending = (async () => {
        await writer.write('hello')
        await sendFile(writer, new File([bytes], 'real.bin', {
            type: 'application/octet-stream'
        }))
    })()

    let chat:string|null = null
    let blob:Blob|null = null
    while (!chat || !blob) {
        const { done, value } = await reader.read()
        if (done) break
        if (typeof value === 'string') chat = value
        else if (!(value instanceof Uint8Array) && value.type === 'complete') {
            blob = value.blob
        }
    }
    await sending

    t.equal(chat, 'hello', 'the chat string arrives')
    t.ok(blob, 'the file completes')
    t.equal(blob?.type, 'application/octet-stream', 'with its MIME type')
    const got = new Uint8Array(await blob!.arrayBuffer())
    t.ok(sameBytes(got, bytes), 'with the same bytes')
    reader.releaseLock()
    writer.releaseLock()
    await closeBoth(a, b)
})

test('files: stream mode yields the bytes, then complete', async t => {
    const size = FRAME * 5 + 7
    const bytes = randomBytes(prng(13), size)
    const { writer, readable } = streamLink()
    const reader = readable.getReader()
    const sending = sendFile(writer, new File([bytes], 's.bin', {
        type: 'application/x-test'
    })).then(() => writer.close())

    const log:string[] = []
    let start:FileStreamStartEvent|null = null
    let got:Promise<Uint8Array>|null = null
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!isEvent(value)) continue
        if (value.type === 'file') {
            start = value
            got = readAll(value.stream).then(b => {
                log.push('stream closed')
                return b
            })
        }
        if (value.type === 'complete') {
            await got
            log.push('complete')
            t.ok(!('blob' in value), 'complete carries no Blob')
        }
    }
    await sending

    t.equal(start?.name, 's.bin', 'the file event has the name')
    t.equal(start?.mime, 'application/x-test', 'and the MIME type')
    t.ok(sameBytes(await got!, bytes), 'the stream yields the same bytes')
    t.deepEqual(log, ['stream closed', 'complete'],
        'the stream closes, and complete follows')
})

test('files: stream mode errors the stream on abort', async t => {
    const { writer, readable } = streamLink()
    const ac = new AbortController()
    const sending = sendFile(writer, new Blob([randomBytes(prng(14),
        FRAME * 6)]), {
        name: 'cancelled',
        signal: ac.signal,
        onProgress: n => { if (n > FRAME) ac.abort(new Error('stop')) }
    }).catch(() => {}).then(async () => {
        await writer.write('after')
        await writer.close()
    })

    const { streamError, items } = await drainStreams(readable)
    await sending
    const events = items.filter(isEvent)

    t.ok(streamError instanceof Error, "the file's stream errors")
    t.ok(events.some(e => e.type === 'error'), 'receiver emits error')
    t.ok(!events.some(e => e.type === 'complete'), 'should not complete')
    t.ok(items.findIndex(i => isEvent(i) && i.type === 'error') <
        items.indexOf('after'), 'the error comes before the next message')
})

test('files: stream mode errors the stream when input ends', async t => {
    const { writer, readable } = streamLink()
    const sending = sendFile(writer, new Blob([randomBytes(prng(15),
        FRAME * 4)]), {
        name: 'cut',
        onProgress: () => { writer.close().catch(() => {}) }
    }).catch(() => {})

    const { streamError, items } = await drainStreams(readable)
    await sending
    const events = items.filter(isEvent)

    t.ok(streamError instanceof Error, "the file's stream errors")
    t.ok(events.some(e => e.type === 'error'), 'should emit error')
    t.ok(!events.some(e => e.type === 'complete'), 'should not complete')
})

test('files: stream mode errors the stream when input errors', async t => {
    const ts = new TransformStream<Incoming, Incoming>()
    const writer = ts.writable.getWriter()
    const reader = ts.readable.pipeThrough(receiveFiles({ mode: 'stream' }))
        .getReader()
    const broken = new Error('connection lost')
    const sending = sendFile(writer, new Blob([randomBytes(prng(16),
        FRAME * 4)]), {
        name: 'broken',
        onProgress: () => { writer.abort(broken).catch(() => {}) }
    }).catch(() => {})

    let fileRead:Promise<unknown>|null = null
    let outputError:unknown = null
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            if (isEvent(value) && value.type === 'file') {
                fileRead = readAll(value.stream).then(() => null, e => e)
            }
        }
    } catch (err) {
        outputError = err
    }
    await sending

    t.equal(outputError, broken, 'the output errors with the input error')
    t.ok(fileRead, 'the file started')
    t.equal(await fileRead, broken, "the file's stream errors too")
})

test('files: an unread file stream holds back later messages', async t => {
    const size = FRAME * 32
    const bytes = randomBytes(prng(17), size)
    const { writer, readable } = streamLink()
    const reader = readable.getReader()

    // Proving that the chat is held back needs a point where nothing
    // moves: the sender has made no progress for a while.
    let sent = 0
    let quiet:ReturnType<typeof setTimeout>|undefined
    let onQuiet = () => {}
    const stalled = new Promise<void>(resolve => { onQuiet = resolve })
    const arm = () => {
        clearTimeout(quiet)
        quiet = setTimeout(onQuiet, 300)
    }
    arm()
    const sending = sendFile(writer, new Blob([bytes]), {
        name: 'big',
        onProgress: n => {
            sent = n
            arm()
        }
    }).then(() => writer.write('chat'))

    let stream:ReadableStream<Uint8Array>|null = null
    let chat = false
    let onChat = () => {}
    const chatArrived = new Promise<void>(resolve => { onChat = resolve })
    const reading = (async () => {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) return
            if (value === 'chat') {
                chat = true
                onChat()
            }
            if (isEvent(value) && value.type === 'file') stream = value.stream
        }
    })()

    try {
        await stalled
        t.ok(stream, 'the file started')
        t.ok(!chat, 'the chat is not delivered while the stream is unread')
        t.ok(sent < size, 'the sender is held back too')

        const got = await readAll(stream!)
        await chatArrived
        t.ok(chat, 'the chat arrives once the stream is read')
        t.ok(sameBytes(got, bytes), 'the file is intact')
        await sending
        await writer.close()
        await reading
    } finally {
        clearTimeout(quiet)
    }
})

test('files: cancelling a file stream drops the file', async t => {
    const { writer, readable } = streamLink()
    const reader = readable.getReader()
    const sending = sendFile(writer, new Blob([randomBytes(prng(18),
        FRAME * 32)]), { name: 'unwanted' })
        .then(() => writer.write('chat'))
        .then(() => writer.close())

    let chat = false
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value === 'chat') chat = true
        if (isEvent(value) && value.type === 'file') {
            await value.stream.cancel()
        }
    }
    await sending

    t.ok(chat, 'later messages still arrive')
})

/**
 * An in-memory connection: what is written to `writer` comes out of
 * `receiveFiles()`. `out` resolves with everything that came out, once
 * the writer is closed.
 */
function link (opts?:ReceiveFilesOptions&{ mode?:'blob' }):{
    writer:WritableStreamDefaultWriter<Incoming>;
    out:Promise<(Incoming|FileEvent)[]>;
} {
    const ts = new TransformStream<Incoming, Incoming>()
    const writer = ts.writable.getWriter()
    const out = collect(ts.readable.pipeThrough(receiveFiles(opts)))
    return { writer, out }
}

async function collect<T> (rs:ReadableStream<T>):Promise<T[]> {
    const items:T[] = []
    const reader = rs.getReader()
    for (;;) {
        const { done, value } = await reader.read()
        if (done) return items
        items.push(value)
    }
}

/**
 * Like `link`, in stream mode. The caller reads `readable`.
 */
function streamLink (opts?:ReceiveFilesOptions):{
    writer:WritableStreamDefaultWriter<Incoming>;
    readable:ReadableStream<Incoming|FileStreamEvent>;
} {
    const ts = new TransformStream<Incoming, Incoming>()
    const writer = ts.writable.getWriter()
    const readable = ts.readable.pipeThrough(receiveFiles({
        ...opts,
        mode: 'stream'
    }))
    return { writer, readable }
}

/**
 * Read `readable` to its end, and read every file stream it carries.
 * `streamError` is the first error a file stream gave, if any.
 */
async function drainStreams (
    readable:ReadableStream<Incoming|FileStreamEvent>
):Promise<{
    items:(Incoming|FileStreamEvent)[];
    streamError:unknown;
}> {
    let streamError:unknown = null
    const reads:Promise<unknown>[] = []
    const items = await collect(readable.pipeThrough(
        new TransformStream<Incoming|FileStreamEvent,
            Incoming|FileStreamEvent>({
            transform (item, controller) {
                if (isEvent(item) && item.type === 'file') {
                    reads.push(readAll(item.stream).catch(err => {
                        streamError ??= err
                    }))
                }
                controller.enqueue(item)
            }
        })
    ))
    await Promise.all(reads)
    return { items, streamError }
}

async function readAll (
    rs:ReadableStream<Uint8Array>
):Promise<Uint8Array> {
    const parts = await collect(rs)
    const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0))
    let at = 0
    for (const p of parts) {
        out.set(p, at)
        at += p.byteLength
    }
    return out
}

function isEvent<E extends FileEvent|FileStreamEvent> (
    item:Incoming|E
):item is E {
    return typeof item !== 'string' && !(item instanceof Uint8Array)
}

/**
 * A `Blob` that reports a smaller `size` than its bytes, while
 * `slice()` still returns its real bytes. It stands in for a sender
 * that declares one size and sends more.
 */
class ShortBlob extends Blob {
    #size:number

    constructor (bytes:Uint8Array<ArrayBuffer>, size:number) {
        super([bytes])
        this.#size = size
    }

    get size ():number {
        return this.#size
    }

    slice (start?:number, end?:number):Blob {
        return new Blob([super.slice(start, end)])
    }
}

function increasing (ns:number[]):boolean {
    return ns.every((n, i) => i === 0 || n > ns[i - 1])
}

/**
 * True when progress for one file comes between progress events of
 * another, so neither file was sent whole before the other started.
 */
function interleaved (events:FileEvent[]):boolean {
    const order = events.flatMap(e => e.type === 'progress' ? [e.id] : [])
    let switches = 0
    for (let i = 1; i < order.length; i++) {
        if (order[i] !== order[i - 1]) switches++
    }
    return switches > 1
}

function randomBytes (
    rand:() => number,
    size:number
):Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(size)
    for (let i = 0; i < size; i++) out[i] = Math.floor(rand() * 256)
    return out
}

function sameBytes (a:Uint8Array, b:Uint8Array):boolean {
    if (a.byteLength !== b.byteLength) return false
    for (let i = 0; i < a.byteLength; i++) {
        if (a[i] !== b[i]) return false
    }
    return true
}

/**
 * A small seeded PRNG (mulberry32), so a failing run can be replayed.
 */
function prng (seed:number):() => number {
    let s = seed >>> 0
    return () => {
        s = (s + 0x6D2B79F5) >>> 0
        let x = s
        x = Math.imul(x ^ (x >>> 15), x | 1)
        x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296
    }
}
