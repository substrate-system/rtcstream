/**
 * Relay tests, run by `run.mjs` against the relay Worker in Miniflare.
 * Each test picks its own room, so tests never see each other's
 * traffic.
 */
import { test } from '@substrate-system/tapzero'
import { connect, finish } from '#rtc'
import { fromWebSocket } from '../../src/signaling.js'
import { loopback } from '../helpers.js'

declare const RELAY_URL:string

/** A local dev origin from the relay's allowlist. */
const ALLOWED = 'http://localhost:5173'

let rooms = 0

/**
 * A room name no other test uses.
 */
function room (name:string):string {
    return `${name}-${rooms++}-${Date.now()}`
}

/**
 * Node's global `WebSocket` (undici) takes headers as a second
 * argument, so a test can send any `Origin`, as a browser would.
 */
const NodeWebSocket = WebSocket as unknown as new (
    url:string,
    opts:{ headers:Record<string, string> }
) => WebSocket

function socket (name:string, origin = ALLOWED):WebSocket {
    return new NodeWebSocket(RELAY_URL + '/' + name, {
        headers: { Origin: origin }
    })
}

test('two peers connect through a relay room', async t => {
    const name = room('peers')
    const wsA = socket(name)
    const wsB = socket(name)
    const [a, b] = await Promise.all([
        connect({ signaling: loopback(fromWebSocket(wsA)) }),
        connect({ signaling: loopback(fromWebSocket(wsB)) })
    ])

    const writer = a.writable.getWriter()
    const reader = b.readable.getReader()
    await writer.write('hello through the relay')
    const { value } = await reader.read()
    t.equal(value, 'hello through the relay', 'b reads what a wrote')

    reader.releaseLock()
    writer.releaseLock()
    a.close()
    b.close()
    wsA.close()
    wsB.close()
})

test('all done', () => {
    finish()
})
