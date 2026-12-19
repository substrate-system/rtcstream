import { test } from '@substrate-system/tapzero'
import { finish, connect, RTCPeerConnection } from '#rtc'
import {
    fromDataChannel,
    connect as mainConnect,
    type Outgoing
} from '../src/index.js'
import {
    channelPair,
    signalingPair,
    roundTrip,
    closeBoth
} from './helpers.js'
import './chunk.js'
import './flow.js'
import './roles.js'
import './adapters.js'
import './lifecycle.js'
import './limit.js'
import './files.js'
import './relay-checks.js'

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

test('N writes arrive as N reads, in order', async t => {
    const pair = channelPair()
    await pair.open
    const a = fromDataChannel(pair.a)
    const b = fromDataChannel(pair.b)
    const writer = a.writable.getWriter()
    const reader = b.readable.getReader()

    const sent:(string|number[])[] = []
    for (let i = 0; i < 20; i++) {
        // alternate strings and binary of varying length
        sent.push(i % 2 ?
            'msg ' + i :
            Array.from({ length: i + 1 }, (_, j) => (i + j) % 256))
    }
    for (const msg of sent) {
        writer.write(typeof msg === 'string' ? msg : new Uint8Array(msg))
    }
    await writer.ready

    const got:(string|number[])[] = []
    for (let i = 0; i < sent.length; i++) {
        const { value } = await reader.read()
        got.push(typeof value === 'string' ?
            value :
            Array.from(value as Uint8Array))
    }

    t.deepEqual(got, sent, 'should get the same messages in order')
    pair.destroy()
})

test('wrapping a connecting channel', async t => {
    const pair = channelPair()
    t.equal(pair.a.readyState, 'connecting', 'channel starts connecting')

    const a = fromDataChannel(pair.a)
    const b = fromDataChannel(pair.b)
    t.ok(a.readable instanceof ReadableStream, 'returns a readable now')
    t.ok(a.writable instanceof WritableStream, 'returns a writable now')
    t.equal(a.channel, pair.a, 'channel is the one passed in')

    const writer = a.writable.getWriter()
    const writes = Promise.all([
        writer.write('early'),
        writer.write(new Uint8Array([1, 2]))
    ])

    const reader = b.readable.getReader()
    const first = await reader.read()
    const second = await reader.read()
    await writes

    t.equal(first.value, 'early', 'first early write arrives')
    t.deepEqual(
        Array.from(second.value as Uint8Array),
        [1, 2],
        'second early write arrives'
    )
    pair.destroy()
})

test('close() resolves closed and ends the remote readable', async t => {
    const pair = channelPair()
    await pair.open
    const a = fromDataChannel(pair.a)
    const b = fromDataChannel(pair.b)
    const reader = b.readable.getReader()

    await a.writable.getWriter().write('last')
    t.equal((await reader.read()).value, 'last', 'message before close')

    a.close()
    await a.closed
    t.ok(true, 'closed resolves on the closing end')

    const end = await reader.read()
    t.equal(end.done, true, 'remote readable ends normally')
    await b.closed
    t.ok(true, 'closed resolves on the remote end')
    pair.destroy()
})

test('connect() over pair() signaling with explicit polite', async t => {
    const [sa, sb] = signalingPair()
    const [a, b] = await Promise.all([
        connect({ signaling: sa, polite: true }),
        connect({ signaling: sb, polite: false })
    ])

    t.equal(a.channel.readyState, 'open', 'channel a is open')
    t.equal(b.channel.readyState, 'open', 'channel b is open')
    t.ok(a.pc && b.pc, 'exposes the peer connections')

    const wa = a.writable.getWriter()
    const wb = b.writable.getWriter()
    const ra = a.readable.getReader()
    const rb = b.readable.getReader()

    await wa.write('from a')
    t.equal((await rb.read()).value, 'from a', 'string a -> b')
    await wb.write('from b')
    t.equal((await ra.read()).value, 'from b', 'string b -> a')

    await wa.write(new Uint8Array([1, 2, 3]))
    t.deepEqual(
        Array.from((await rb.read()).value as Uint8Array),
        [1, 2, 3],
        'binary a -> b'
    )
    await wb.write(new Uint8Array([4, 5]))
    t.deepEqual(
        Array.from((await ra.read()).value as Uint8Array),
        [4, 5],
        'binary b -> a'
    )

    a.close()
    b.close()
    await Promise.all([a.closed, b.closed])
})

test('connect() uses an injected RTCPeerConnection', async t => {
    let made = 0
    class Counted extends RTCPeerConnection {
        constructor (config?:RTCConfiguration) {
            super(config)
            made++
        }
    }

    const [sa, sb] = signalingPair()
    const [a, b] = await Promise.all([
        mainConnect({
            signaling: sa,
            polite: true,
            RTCPeerConnection: Counted
        }),
        mainConnect({
            signaling: sb,
            polite: false,
            RTCPeerConnection: Counted
        })
    ])

    t.equal(made, 2, 'should construct both peers with the injected class')
    t.ok(a.pc instanceof Counted, 'pc a is from the injected class')
    t.ok(b.pc instanceof Counted, 'pc b is from the injected class')

    await a.writable.getWriter().write('injected')
    t.equal(
        (await b.readable.getReader().read()).value,
        'injected',
        'should carry data'
    )
    a.close()
    b.close()
})

test('connect() without any RTCPeerConnection throws an Error', async t => {
    const g = globalThis as { RTCPeerConnection?:unknown }
    const saved = g.RTCPeerConnection
    g.RTCPeerConnection = undefined
    const [sa] = signalingPair()
    try {
        await mainConnect({ signaling: sa, polite: true })
        t.fail('should not resolve')
    } catch (err) {
        t.ok(err instanceof Error, 'should reject with an Error')
    } finally {
        g.RTCPeerConnection = saved
    }
})

test('an explicit undefined RTCPeerConnection keeps the default',
    async t => {
        const [sa, sb] = signalingPair()
        const [a, b] = await Promise.all([
            connect({
                signaling: sa,
                polite: true,
                RTCPeerConnection: undefined
            }),
            connect({
                signaling: sb,
                polite: false,
                RTCPeerConnection: undefined
            })
        ])
        t.ok(await roundTrip(a, b), 'should carry data both ways')
        await closeBoth(a, b)
    })

test('custom channel label and id are used on both peers', async t => {
    const [sa, sb] = signalingPair()
    const channel = { label: 'custom-label', id: 7 }
    const [a, b] = await Promise.all([
        connect({ signaling: sa, polite: true, channel }),
        connect({ signaling: sb, polite: false, channel })
    ])

    t.equal(a.channel.label, 'custom-label', 'label on a')
    t.equal(b.channel.label, 'custom-label', 'label on b')
    t.equal(a.channel.id, 7, 'id on a')
    t.equal(b.channel.id, 7, 'id on b')
    a.close()
    b.close()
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
