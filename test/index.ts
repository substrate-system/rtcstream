import { test } from '@substrate-system/tapzero'
import { finish } from '#rtc'
import { fromDataChannel, type Outgoing } from '../src/index.js'
import { channelPair } from './helpers.js'

test('a string round-trips as an identical string', async t => {
    const pair = channelPair()
    await pair.open
    const a = fromDataChannel(pair.a)
    const b = fromDataChannel(pair.b)

    const writer = a.writable.getWriter()
    const reader = b.readable.getReader()
    await writer.write('hello there')
    const { value } = await reader.read()

    t.equal(typeof value, 'string', 'should read a string')
    t.equal(value, 'hello there', 'should be the same string')
    pair.destroy()
})

test('binary arrives as a Uint8Array with the same bytes', async t => {
    const pair = channelPair()
    await pair.open
    const a = fromDataChannel(pair.a)
    const b = fromDataChannel(pair.b)
    const writer = a.writable.getWriter()
    const reader = b.readable.getReader()

    // A view into the middle of a larger buffer, so offsets matter.
    const backing = new Uint8Array([9, 9, 1, 2, 3, 4, 9, 9])
    const cases:[string, Outgoing, number[]][] = [
        ['ArrayBuffer', new Uint8Array([1, 2, 3]).buffer, [1, 2, 3]],
        ['Uint8Array', new Uint8Array([4, 5, 6]), [4, 5, 6]],
        ['Uint8Array slice view', backing.subarray(2, 6), [1, 2, 3, 4]],
        ['Uint16Array', new Uint16Array([0x0102]), le16(0x0102)],
        ['DataView', new DataView(backing.buffer, 3, 2), [2, 3]],
        ['Blob', new Blob([new Uint8Array([7, 8])]), [7, 8]],
    ]

    for (const [name, chunk, expected] of cases) {
        await writer.write(chunk)
        const { value } = await reader.read()
        t.ok(value instanceof Uint8Array, `${name} should be a Uint8Array`)
        t.deepEqual(
            Array.from(value as Uint8Array),
            expected,
            `${name} should have the same bytes`
        )
    }

    pair.destroy()
})

test('all done', () => {
    finish()
})

/**
 * The bytes of a 16-bit integer in platform byte order.
 */
function le16 (n:number):number[] {
    return Array.from(new Uint8Array(new Uint16Array([n]).buffer))
}
