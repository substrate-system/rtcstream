/**
 * Browser side of the cross-runtime run (see `run.mjs`). `RELAY_URL` is
 * injected at build time. Each path on the relay is its own room.
 */
import { test } from '@substrate-system/tapzero'
import { connect } from '../../src/index.js'
import { fromWebSocket } from '../../src/signaling.js'
import type { SignalMessage } from '../../src/signaling.js'
import { loopback } from '../helpers.js'

declare const RELAY_URL:string

function room (name:string):string {
    return RELAY_URL + '/' + name + '-' + Math.random()
}

function opened (ws:WebSocket):Promise<void> {
    if (ws.readyState === WebSocket.OPEN) return Promise.resolve()
    return new Promise((resolve, reject) => {
        ws.addEventListener('open', () => resolve(), { once: true })
        ws.addEventListener('error', () => reject(new Error('ws error')), {
            once: true
        })
    })
}

test('a write before the socket opens is sent once it opens', async t => {
    const name = room('early')
    const receiver = new WebSocket(name)
    await opened(receiver)
    const incoming = fromWebSocket(receiver).readable.getReader()

    const sender = new WebSocket(name)
    t.equal(sender.readyState, WebSocket.CONNECTING, 'still connecting')
    const msg:SignalMessage = { type: 'hello', nonce: 7 }
    const writer = fromWebSocket(sender).writable.getWriter()
    const written = writer.write(msg)

    t.deepEqual((await incoming.read()).value, msg, 'the message arrives')
    await written
    sender.close()
    receiver.close()
})

test('custom encode, decode and filter are honored', async t => {
    const name = room('codec')
    const receiver = new WebSocket(name)
    const sender = new WebSocket(name)
    const other = new WebSocket(name)
    await Promise.all([opened(receiver), opened(sender), opened(other)])

    // what reaches the receiving socket, before decode
    const raw:unknown[] = []
    receiver.addEventListener('message', ev => raw.push(ev.data))
    const opts = {
        encode: (msg:SignalMessage) => 'rtc:' + JSON.stringify(msg),
        decode: (data:string) => data.startsWith('rtc:') ?
            JSON.parse(data.slice(4)) :
            { unrelated: data },
        filter: (msg:unknown) => !(msg as { unrelated?:string }).unrelated
    }
    const incoming = fromWebSocket(receiver, opts).readable.getReader()
    const writer = fromWebSocket(sender, opts).writable.getWriter()

    // unrelated traffic on the shared socket arrives first
    other.send('chatter')
    await new Promise<void>(resolve => {
        receiver.addEventListener('message', () => resolve(), { once: true })
    })
    const msg:SignalMessage = { type: 'hello', nonce: 9 }
    await writer.write(msg)

    t.deepEqual((await incoming.read()).value, msg, 'decoded message')
    t.deepEqual(
        raw,
        ['chatter', 'rtc:' + JSON.stringify(msg)],
        'the transport carried the custom encoding'
    )
    for (const ws of [receiver, sender, other]) ws.close()
})

test('the Node peer and this browser exchange messages', async t => {
    const ws = new WebSocket(RELAY_URL + '/peer')
    const conn = await connect({ signaling: loopback(fromWebSocket(ws)) })
    t.ok(conn.channel.readyState === 'open', 'connect() resolves')

    const reader = conn.readable.getReader()
    const writer = conn.writable.getWriter()
    t.equal((await reader.read()).value, 'from node', 'read from Node')
    await writer.write('from browser')
    t.equal(
        (await reader.read()).value,
        'node read: from browser',
        'Node read what the browser sent'
    )
    // Node closes after its echo. Chromium reports the end of a
    // connection to node-datachannel as an error ("User-Initiated
    // Abort") rather than a clean close, so only wait for it to settle.
    await reader.read().catch(() => {})
    await conn.closed.catch(() => {})
    ws.close()
})

test('all done', () => {
    // @ts-expect-error tapout reads this flag
    window.testsFinished = true
})
