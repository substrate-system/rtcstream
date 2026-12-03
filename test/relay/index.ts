/**
 * Relay tests, run by `run.mjs` against the relay Worker in Miniflare.
 * Each test picks its own room, so tests never see each other's
 * traffic.
 */
import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { test } from '@substrate-system/tapzero'
import { connect, finish } from '#rtc'
import { fromWebSocket } from '../../src/signaling.js'
import { loopback } from '../helpers.js'
import { CLOSE } from '../../relay/src/close-codes.js'

declare const RELAY_URL:string
declare const TURN_RELAY_URL:string
/** A relay with TURN secrets whose credentials API answers 500. */
declare const BAD_TURN_RELAY_URL:string
/** The fake secrets the TURN relay runs with. */
declare const TURN_KEY_ID:string
declare const TURN_API_TOKEN:string
/** The TURN entries the stubbed credentials API returns. */
declare const STUB_TURN:RTCIceServer[]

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

/**
 * Resolve with the socket once it opens. Reject if it closes first.
 */
function open (ws:WebSocket):Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        ws.addEventListener('open', () => resolve(ws), { once: true })
        ws.addEventListener('close', ev => {
            reject(new Error('closed before open: ' + ev.code))
        }, { once: true })
    })
}

interface Inbox {
    /** The next text message, in arrival order. */
    next():Promise<string>;
}

/**
 * Queue a socket's messages from now on, so a test can read them in
 * order without missing one that arrives early.
 */
function inbox (ws:WebSocket):Inbox {
    const queued:string[] = []
    const waiting:((msg:string) => void)[] = []
    ws.addEventListener('message', ev => {
        const msg = String(ev.data)
        const resolve = waiting.shift()
        if (resolve) resolve(msg)
        else queued.push(msg)
    })
    return {
        next () {
            const msg = queued.shift()
            if (msg !== undefined) return Promise.resolve(msg)
            return new Promise(resolve => waiting.push(resolve))
        }
    }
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

test('a message in one room never reaches another room', async t => {
    const one = room('isolated-one')
    const two = room('isolated-two')
    const a1 = await open(socket(one))
    const a2 = await open(socket(one))
    const b1 = await open(socket(two))
    const b2 = await open(socket(two))
    const inA2 = inbox(a2)
    const inB1 = inbox(b1)

    a1.send('in room one')
    t.equal(await inA2.next(), 'in room one', 'room one gets it')
    // If room one's message leaked, b1 would read it before this one.
    b2.send('in room two')
    t.equal(await inB1.next(), 'in room two',
        'room two reads only its own message')

    for (const ws of [a1, a2, b1, b2]) ws.close()
})

test('a sender does not get its own message back', async t => {
    const name = room('echo')
    const a = await open(socket(name))
    const b = await open(socket(name))
    const inA = inbox(a)
    const inB = inbox(b)

    a.send('from a')
    t.equal(await inB.next(), 'from a', 'b gets it')
    // The room handles a's message before b's reply, so an echo of
    // a's message would reach a first.
    b.send('from b')
    t.equal(await inA.next(), 'from b', 'a reads only the reply')

    a.close()
    b.close()
})

/**
 * Send a raw WebSocket upgrade for a room with exactly these headers,
 * and resolve with the HTTP status. Unlike `WebSocket`, this tells a
 * refused origin (403) apart from any other failed upgrade.
 */
function upgradeStatus (
    name:string,
    headers:Record<string, string>
):Promise<number> {
    const url = new URL(RELAY_URL.replace(/^ws/, 'http') + '/' + name)
    return new Promise((resolve, reject) => {
        const req = http.get(url, {
            headers: {
                Connection: 'Upgrade',
                Upgrade: 'websocket',
                'Sec-WebSocket-Version': '13',
                'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
                ...headers
            }
        })
        req.on('upgrade', (res, sock) => {
            sock.destroy()
            resolve(res.statusCode ?? 0)
        })
        req.on('response', res => {
            res.resume()
            resolve(res.statusCode ?? 0)
        })
        req.on('error', reject)
    })
}

test('an upgrade from a disallowed origin is refused', async t => {
    const name = room('origin')
    t.equal(await upgradeStatus(name, { Origin: ALLOWED }), 101,
        'the same room accepts an allowed origin')
    t.equal(
        await upgradeStatus(name, { Origin: 'https://elsewhere.example' }),
        403,
        'a disallowed origin gets 403'
    )
})

test('an upgrade with no Origin header is refused', async t => {
    const name = room('no-origin')
    t.equal(await upgradeStatus(name, {}), 403,
        'a request with no Origin gets 403')
})

test('after a socket leaves, a new one joins the one that stayed',
    async t => {
        const name = room('rejoin')
        const stays = await open(socket(name))
        const leaves = await open(socket(name))
        const inStays = inbox(stays)

        const left = new Promise(resolve => {
            leaves.addEventListener('close', resolve, { once: true })
        })
        leaves.close()
        await left

        const joins = await open(socket(name))
        const inJoins = inbox(joins)
        stays.send('to the new one')
        t.equal(await inJoins.next(), 'to the new one',
            'the new socket reads the one that stayed')
        joins.send('back to the one that stayed')
        t.equal(await inStays.next(), 'back to the one that stayed',
            'the one that stayed reads the new socket')

        stays.close()
        joins.close()
    })

/**
 * The relay's HTTP base URL. `TURN_RELAY_URL` is a second relay with
 * TURN secrets set, whose credentials API is the runner's local stub.
 */
const HTTP_URL = RELAY_URL.replace(/^ws/, 'http')
const TURN_HTTP_URL = TURN_RELAY_URL.replace(/^ws/, 'http')

const STUN = { urls: 'stun:stun.cloudflare.com:3478' }

function iceServers (base:string, origin = ALLOWED):Promise<Response> {
    return fetch(base + '/ice-servers', { headers: { Origin: origin } })
}

test('with no TURN secrets the ICE servers are STUN only', async t => {
    const res = await iceServers(HTTP_URL)
    t.equal(res.status, 200, 'the request succeeds')
    t.deepEqual(await res.json(), [STUN], 'only Cloudflare STUN')
})

test('with TURN secrets the ICE servers add the TURN entries',
    async t => {
        const res = await iceServers(TURN_HTTP_URL)
        t.equal(res.status, 200, 'the request succeeds')
        t.deepEqual(await res.json(), [STUN, ...STUB_TURN],
            'Cloudflare STUN, then the stubbed TURN entries')
    })

test('when the TURN credentials API fails the ICE servers are STUN only',
    async t => {
        const res = await iceServers(
            BAD_TURN_RELAY_URL.replace(/^ws/, 'http'))
        t.equal(res.status, 200, 'the request still succeeds')
        t.deepEqual(await res.json(), [STUN], 'only Cloudflare STUN')
    })

test('the ICE server response has CORS only for allowed origins',
    async t => {
        const ok = await iceServers(TURN_HTTP_URL)
        t.equal(ok.headers.get('Access-Control-Allow-Origin'), ALLOWED,
            'an allowed origin gets a CORS header for itself')
        await ok.body?.cancel()

        const bad = await iceServers(TURN_HTTP_URL,
            'https://elsewhere.example')
        t.equal(bad.headers.get('Access-Control-Allow-Origin'), null,
            'a disallowed origin gets no CORS header')
        await bad.body?.cancel()
    })

test('the TURN key id and API token never leave the relay', async t => {
    for (const origin of [ALLOWED, 'https://elsewhere.example']) {
        const res = await iceServers(TURN_HTTP_URL, origin)
        const text = [
            ...res.headers.entries()
        ].flat().join('\n') + '\n' + await res.text()
        t.ok(!text.includes(TURN_KEY_ID),
            `the key id is not in the response (${origin})`)
        t.ok(!text.includes(TURN_API_TOKEN),
            `the API token is not in the response (${origin})`)
    }
})

/**
 * Resolve with the close code once the socket closes.
 */
function closed (ws:WebSocket):Promise<number> {
    return new Promise(resolve => {
        ws.addEventListener('close', ev => resolve(ev.code), {
            once: true
        })
    })
}

test('a third socket is told the room is full', async t => {
    const name = room('full')
    const a = await open(socket(name))
    const b = await open(socket(name))
    const inA = inbox(a)
    const inB = inbox(b)

    const third = socket(name)
    t.equal(await closed(third), CLOSE.ROOM_FULL,
        'the third socket closes with the room-full code')

    a.send('still here')
    t.equal(await inB.next(), 'still here', 'b still reads a')
    b.send('me too')
    t.equal(await inA.next(), 'me too', 'a still reads b')

    a.close()
    b.close()
})

const PING = JSON.stringify({ type: 'ping' })
const PONG = JSON.stringify({ type: 'pong' })

/**
 * Join a room. Resolve with the socket once the relay has admitted it,
 * or with the close code if the relay closes it instead. A refused
 * socket opens before it closes, so `open` alone does not mean
 * admitted: an admitted socket answers a ping, a refused one does not.
 */
function join (name:string):Promise<WebSocket|number> {
    const ws = socket(name)
    return new Promise(resolve => {
        ws.addEventListener('open', () => ws.send(PING), { once: true })
        ws.addEventListener('message', ev => {
            if (ev.data === PONG) resolve(ws)
        })
        ws.addEventListener('close', ev => resolve(ev.code), {
            once: true
        })
    })
}

test('a socket that stops pinging gives its slot to a newcomer',
    async t => {
        const name = room('stale')
        // The ghost never sends anything, like a peer whose laptop
        // slept without sending a close frame.
        const ghost = await open(socket(name))
        const ghostClosed = closed(ghost)
        const live = await open(socket(name))
        const inLive = inbox(live)

        // The run sets a short stale limit. Keep `live` pinging and
        // retry the newcomer, as the demo retries on a full room,
        // until the ghost has been silent long enough to evict.
        let newcomer:WebSocket|null = null
        for (let i = 0; i < 5000 && !newcomer; i++) {
            live.send(PING)
            const reply = await inLive.next()
            if (reply !== PONG) {
                t.fail('live should only get pongs, got ' + reply)
                break
            }
            const result = await join(name)
            if (typeof result === 'number') {
                if (result !== CLOSE.ROOM_FULL) {
                    t.fail('unexpected close code ' + result)
                    break
                }
            } else {
                newcomer = result
            }
        }

        t.ok(newcomer, 'the newcomer joins')
        t.equal(await ghostClosed, CLOSE.STALE,
            'the ghost is closed with the stale code')
        if (newcomer) {
            const inNew = inbox(newcomer)
            live.send('to the newcomer')
            t.equal(await inNew.next(), 'to the newcomer',
                'the newcomer reads the live socket')
            newcomer.send('to live')
            t.equal(await inLive.next(), 'to live',
                'the live socket reads the newcomer')
            newcomer.close()
        }
        live.close()
    })

test('a message over the size cap closes the sender', async t => {
    const name = room('size')
    const a = await open(socket(name))
    const b = await open(socket(name))
    const inB = inbox(b)

    // A message at the cap still goes through.
    const atCap = 'x'.repeat(16 * 1024)
    a.send(atCap)
    t.equal((await inB.next()).length, atCap.length,
        'a message at the cap is forwarded')

    const aClosed = closed(a)
    a.send(atCap + 'x')
    t.equal(await aClosed, CLOSE.TOO_LARGE,
        'the sender closes with the size code')

    b.close()
})

test('sending faster than the rate cap closes the sender', async t => {
    const name = room('rate')
    const a = await open(socket(name))
    const b = await open(socket(name))

    // The cap is 100 messages in 10 seconds. A burst of 101 is over.
    const aClosed = closed(a)
    for (let i = 0; i < 101; i++) a.send('candidate ' + i)
    t.equal(await aClosed, CLOSE.RATE_LIMITED,
        'the sender closes with the rate code')

    b.close()
})

test('a bad room name cannot join', async t => {
    const tooLong = 'r'.repeat(65)
    t.equal(await closed(socket(tooLong)), CLOSE.BAD_ROOM,
        'a name over 64 characters is closed with the bad-room code')

    t.equal(await closed(socket('bad.room')), CLOSE.BAD_ROOM,
        'a name with a disallowed character is closed')

    // The longest allowed name still joins.
    const longest = room('long')
    const ok = await open(socket(longest + 'r'.repeat(64 - longest.length)))
    t.ok(ok, 'a 64-character name joins')
    ok.close()
})

test('a room named like the ICE server route still joins', async t => {
    const result = await join('ice-servers')
    t.ok(typeof result !== 'number',
        'a socket to the "ice-servers" room is admitted')
    if (typeof result !== 'number') result.close()

    const res = await iceServers(HTTP_URL)
    t.equal(res.status, 200, 'GET /ice-servers still answers')
    await res.body?.cancel()
})

test('all done', () => {
    finish()
})
