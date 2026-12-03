import { test } from '@substrate-system/tapzero'
import { chunk } from '../src/util.js'

const RUNS = 200

test('chunk: output bytes concatenate to the input bytes', async t => {
    const rand = prng(1)
    let ok = true
    for (let i = 0; i < RUNS; i++) {
        const size = 1 + Math.floor(rand() * 64)
        const input = randomChunks(rand)
        const output = await run(chunk(size), input)
        const want = concat(await Promise.all(input.map(bytesOf)))
        const got = concat(await Promise.all(output.map(bytesOf)))
        if (!sameBytes(got, want)) {
            ok = false
            t.fail(`run ${i} (size ${size}) should keep every byte`)
            break
        }
    }
    t.ok(ok, `${RUNS} random runs should keep every byte in order`)
})

test('chunk: no output piece is larger than size', async t => {
    const rand = prng(2)
    let ok = true
    for (let i = 0; i < RUNS; i++) {
        const size = 1 + Math.floor(rand() * 64)
        const output = await run(chunk(size), randomChunks(rand))
        const lengths = await Promise.all(
            output.map(async piece => (await bytesOf(piece)).byteLength)
        )
        if (lengths.some(n => n > size)) {
            ok = false
            t.fail(`run ${i} emitted a piece larger than ${size} bytes`)
            break
        }
    }
    t.ok(ok, `${RUNS} random runs should emit no piece larger than size`)
})

test('chunk: a string passes through as the same string', async t => {
    const text = 'a string much longer than the chunk size'
    const output = await run(chunk(4), [text])
    t.deepEqual(output, [text], 'should emit the one string unchanged')
})

test('chunk: a small binary chunk passes through as one piece', async t => {
    const cases:[string, Binary][] = [
        ['Uint8Array', new Uint8Array([1, 2, 3, 4])],
        ['ArrayBuffer', new Uint8Array([1, 2, 3, 4]).buffer],
        ['Blob', new Blob([new Uint8Array([1, 2, 3, 4])])],
    ]
    for (const [name, input] of cases) {
        for (const size of [4, 5]) {
            const output = await run(chunk(size), [input])
            t.equal(output.length, 1, `${name}, size ${size}: one piece`)
            t.deepEqual(
                Array.from(await bytesOf(output[0])),
                [1, 2, 3, 4],
                `${name}, size ${size}: same bytes`
            )
        }
    }
})

/**
 * Pipe `input` through `ts` and collect what comes out.
 */
async function run<I, O> (
    ts:TransformStream<I, O>,
    input:I[]
):Promise<O[]> {
    const out:O[] = []
    const source = new ReadableStream<I>({
        start (controller) {
            for (const item of input) controller.enqueue(item)
            controller.close()
        }
    })
    await source.pipeThrough(ts).pipeTo(new WritableStream<O>({
        write (item) { out.push(item) }
    }))
    return out
}

/**
 * Random binary chunks of mixed types: `Uint8Array`, a view into the
 * middle of a bigger buffer, a bare `ArrayBuffer`, and a `Blob`.
 */
function randomChunks (rand:() => number):Binary[] {
    const count = Math.floor(rand() * 6)
    const chunks:Binary[] = []
    for (let i = 0; i < count; i++) {
        const len = Math.floor(rand() * 300)
        const pad = Math.floor(rand() * 4)
        const backing = new Uint8Array(len + 2 * pad)
        for (let j = 0; j < backing.length; j++) {
            backing[j] = Math.floor(rand() * 256)
        }
        const kind = Math.floor(rand() * 4)
        chunks.push(
            kind === 0 ?
                backing.slice(pad, pad + len) :
                kind === 1 ?
                    backing.subarray(pad, pad + len) :
                    kind === 2 ?
                        backing.slice(pad, pad + len).buffer :
                        new Blob([backing.subarray(pad, pad + len)])
        )
    }
    return chunks
}

type Binary = ArrayBuffer|Uint8Array|Blob

async function bytesOf (piece:unknown):Promise<Uint8Array> {
    if (piece instanceof Blob) {
        return new Uint8Array(await piece.arrayBuffer())
    }
    if (piece instanceof ArrayBuffer) return new Uint8Array(piece)
    if (ArrayBuffer.isView(piece)) {
        return new Uint8Array(
            piece.buffer,
            piece.byteOffset,
            piece.byteLength
        )
    }
    throw new TypeError('expected binary output')
}

function concat (parts:Uint8Array[]):Uint8Array {
    const total = parts.reduce((n, p) => n + p.byteLength, 0)
    const out = new Uint8Array(total)
    let at = 0
    for (const p of parts) {
        out.set(p, at)
        at += p.byteLength
    }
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
