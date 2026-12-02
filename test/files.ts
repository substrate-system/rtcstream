import { test } from '@substrate-system/tapzero'
import {
    sendFile,
    receiveFiles,
    type FileEvent,
    type ReceiveFilesOptions
} from '../src/files.js'
import type { Incoming } from '../src/index.js'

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

/**
 * An in-memory connection: what is written to `writer` comes out of
 * `receiveFiles()`. `out` resolves with everything that came out, once
 * the writer is closed.
 */
function link (opts?:ReceiveFilesOptions):{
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

function isEvent (item:Incoming|FileEvent):item is FileEvent {
    return typeof item !== 'string' && !(item instanceof Uint8Array)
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
