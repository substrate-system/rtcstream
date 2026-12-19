/**
 * Relay tests, run by `run.mjs` against the fixture Worker (`fixture/`) in
 * Miniflare.
 * Each test picks its own room, so tests never see each other's
 * traffic.
 */
import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { test } from '@substrate-system/tapzero'
import PartySocket from 'partysocket'
import NodeWs from 'ws'
import { connect, finish, RTCPeerConnection } from '#rtc'
import { fromWebSocket } from '../../src/signaling.js'
import { closeBoth, loopback, roundTrip } from '../helpers.js'
import {
    CLOSE,
    connectRelay,
    fetchIceServers,
    relaySignaling
} from '../../src/relay/index.js'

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

test('an allowed origin joins a room and gets a pong', async t => {
    const result = await join(room('admitted'))
    t.ok(typeof result !== 'number', 'the ping is answered with a pong')
    if (typeof result !== 'number') result.close()
})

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
    // the request path: a room name, on the default routes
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
function join (
    name:string,
    origin = ALLOWED
):Promise<WebSocket|number> {
    const ws = socket(name, origin)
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

/**
 * The fixture's second relay, with its own options, is mounted under
 * `custom/`: rooms at `custom/signal/<room>`.
 */
function customRoom (name:string):string {
    return 'custom/signal/' + room(name)
}

test('a custom capacity sets how many sockets a room admits',
    async t => {
        const name = customRoom('capacity')
        const admitted:WebSocket[] = []
        for (let i = 0; i < 3; i++) {
            const result = await join(name)
            if (typeof result !== 'number') admitted.push(result)
        }
        t.equal(admitted.length, 3, 'three sockets are admitted')
        t.equal(await join(name), CLOSE.ROOM_FULL,
            'the fourth is refused with the room-full code')
        for (const ws of admitted) ws.close()
    })

/** Accepted only by the custom relay's `allowedOrigins` function. */
const BY_FUNCTION = 'https://app.preview.example'

test('an allowedOrigins function decides which origins may join',
    async t => {
        const result = await join(customRoom('by-function'), BY_FUNCTION)
        t.ok(typeof result !== 'number', 'an accepted origin is admitted')
        if (typeof result !== 'number') result.close()

        t.equal(
            await upgradeStatus(customRoom('by-function'), {
                Origin: 'https://preview.example.elsewhere'
            }),
            403,
            'a rejected origin gets 403'
        )
        t.equal(await upgradeStatus(customRoom('by-function'), {}), 403,
            'a request with no Origin gets 403')
    })

test('join and iceServers work under custom paths', async t => {
    const name = customRoom('mounted')
    const a = await open(socket(name))
    const b = await open(socket(name))
    const apart = await open(socket(customRoom('apart')))
    const inB = inbox(b)
    const inApart = inbox(apart)

    a.send('over the custom path')
    t.equal(await inB.next(), 'over the custom path',
        'two sockets in the named room reach each other')
    // A leaked message would arrive before the pong.
    apart.send(PING)
    t.equal(await inApart.next(), PONG,
        'a socket in another room reads none of it')
    for (const ws of [a, b, apart]) ws.close()

    const res = await fetch(HTTP_URL + '/custom/ice', {
        headers: { Origin: ALLOWED }
    })
    t.equal(res.status, 200, 'the ICE server route answers')
    t.deepEqual(await res.json(), [STUN], 'with the ICE servers')
})

test('the default paths do not work on the custom mount', async t => {
    t.equal(
        await upgradeStatus('custom/' + room('unmounted'), {
            Origin: ALLOWED
        }),
        404,
        'an upgrade on /<room> is not routed'
    )
    const res = await fetch(HTTP_URL + '/custom/ice-servers', {
        headers: { Origin: ALLOWED }
    })
    t.equal(res.status, 404, '/ice-servers is not routed')
    await res.body?.cancel()
})

test('custom size and rate caps close the sender', async t => {
    const big = await open(socket(customRoom('small-cap')))
    const bigClosed = closed(big)
    big.send('x'.repeat(65))
    t.equal(await bigClosed, CLOSE.TOO_LARGE,
        'a message over the custom size cap closes the sender')

    const fast = await open(socket(customRoom('low-rate')))
    const fastClosed = closed(fast)
    for (let i = 0; i < 6; i++) fast.send('candidate ' + i)
    t.equal(await fastClosed, CLOSE.RATE_LIMITED,
        'a burst over the custom rate cap closes the sender')
})

test('a turn option that returns null gives STUN only', async t => {
    // This relay has TURN secrets, which the default `turn` would use.
    const res = await fetch(TURN_HTTP_URL + '/custom/ice', {
        headers: { Origin: ALLOWED }
    })
    t.deepEqual(await res.json(), [STUN], 'only Cloudflare STUN')
})

test('connectRelay connects two peers through a room', async t => {
    const name = room('connect-relay')
    const wsA = socket(name)
    const wsB = socket(name)
    const [a, b] = await Promise.all([
        connectRelay(wsA, { RTCPeerConnection }),
        connectRelay(wsB, { RTCPeerConnection })
    ])
    t.ok(await roundTrip(a, b), 'a message goes each way')

    await closeBoth(a, b)
    wsA.close()
    wsB.close()
})

const HELLO = { type: 'hello', nonce: 1 } as const

test('admitted resolves on a pong, which is never read', async t => {
    const name = room('admission')
    const wsA = socket(name)
    const wsB = socket(name)
    const pongs = inbox(wsB)
    const a = relaySignaling(wsA)
    const b = relaySignaling(wsB, { pingMs: 10 })
    await Promise.all([a.admitted, b.admitted])
    t.ok(true, 'both sockets are admitted')

    // b has read two pongs off the socket before a writes anything
    t.equal(await pongs.next(), PONG, 'the relay answered the first ping')
    t.equal(await pongs.next(), PONG, 'the ping repeats')

    const writer = a.writable.getWriter()
    const reader = b.readable.getReader()
    await writer.write(HELLO)
    t.deepEqual((await reader.read()).value, HELLO,
        'the first thing b reads is what a wrote')

    wsA.close()
    wsB.close()
})

/**
 * The error a promise rejects with, or null if it resolves.
 */
function failure (
    promise:Promise<unknown>
):Promise<(Error&{ code?:number })|null> {
    return promise.then(() => null, err => err)
}

test('a full room refuses connectRelay and admitted', async t => {
    const name = room('refused-full')
    const first = [await join(name), await join(name)]

    const third = socket(name)
    const err = await failure(connectRelay(third, { RTCPeerConnection }))
    t.equal(err?.name, 'RelayRefusedError', 'connectRelay rejects')
    t.equal(err?.code, CLOSE.ROOM_FULL, 'with the room-full code')

    const refused = await failure(relaySignaling(socket(name)).admitted)
    t.equal(refused?.name, 'RelayRefusedError', 'admitted rejects')
    t.equal(refused?.code, CLOSE.ROOM_FULL, 'with the room-full code')

    for (const ws of first) if (typeof ws !== 'number') ws.close()
})

test('a bad room name refuses connectRelay and admitted', async t => {
    const err = await failure(
        connectRelay(socket('bad.room'), { RTCPeerConnection }))
    t.equal(err?.name, 'RelayRefusedError', 'connectRelay rejects')
    t.equal(err?.code, CLOSE.BAD_ROOM, 'with the bad-room code')

    const refused = await failure(
        relaySignaling(socket('bad.room')).admitted)
    t.equal(refused?.code, CLOSE.BAD_ROOM, 'admitted rejects with it')
})

test('a socket that closes before open rejects connect()', async t => {
    for (const polite of [undefined, false]) {
        const ws = socket(room('early-close'))
        const signaling = relaySignaling(ws)
        // no other peer, so the channel never opens
        const connecting = failure(
            connect({ signaling, polite, RTCPeerConnection }))
        await signaling.admitted
        ws.close(1000)
        const err = await connecting
        t.equal(err?.code, 1000, `connect() rejects (polite: ${polite})`)
        t.equal(err?.name, 'Error', 'a code under 4000 is not a refusal')
    }
})

/**
 * A socket the test drives by hand. Like a reconnecting socket, it can
 * open again after it closes.
 */
class FakeSocket extends EventTarget {
    readyState = 0
    sent:string[] = []
    send (data:string):void {
        this.sent.push(data)
    }

    open ():void {
        this.readyState = 1
        this.dispatchEvent(new Event('open'))
    }

    message (data:string):void {
        this.dispatchEvent(new MessageEvent('message', { data }))
    }

    drop (code:number):void {
        this.readyState = 3
        this.dispatchEvent(Object.assign(new Event('close'), { code }))
    }
}

/**
 * Resolve once a fresh session has sent `count` pings at `pingMs` 1, so
 * any other such timer has had the time to fire too.
 */
function pings (count:number):Promise<void> {
    return new Promise(resolve => {
        const ws = new FakeSocket()
        ws.send = data => {
            ws.sent.push(data)
            if (ws.sent.length !== count) return
            ws.drop(1000)
            resolve()
        }
        relaySignaling(ws, { pingMs: 1 })
        ws.open()
    })
}

test('a session ignores its socket after the first close', async t => {
    const ws = new FakeSocket()
    const signaling = relaySignaling(ws, { pingMs: 1 })
    const reader = signaling.readable.getReader()
    const writer = signaling.writable.getWriter()
    ws.open()
    ws.drop(1006)
    const sent = ws.sent.length

    ws.open()
    ws.message(PONG)
    ws.message(JSON.stringify(HELLO))
    t.equal((await failure(reader.read()))?.code, 1006,
        'the readable is errored')
    t.equal((await failure(signaling.admitted))?.code, 1006,
        'a late pong does not admit')
    t.ok(await failure(writer.write(HELLO)), 'a write rejects')
    await pings(3)
    t.equal(ws.sent.length, sent, 'nothing more is sent')
})

test('aborting the signal stops the keepalive', async t => {
    const ws = new FakeSocket()
    const abort = new AbortController()
    const signaling = relaySignaling(ws, { pingMs: 1, signal: abort.signal })
    ws.open()
    const reason = new Error('given up')
    abort.abort(reason)
    const sent = ws.sent.length

    t.equal(await failure(signaling.admitted), reason, 'admitted rejects')
    t.equal(await failure(signaling.readable.getReader().read()), reason,
        'the readable is errored')
    await pings(3)
    t.equal(ws.sent.length, sent, 'no more pings')

    const late = new FakeSocket()
    const aborted = relaySignaling(late, { signal: abort.signal })
    late.open()
    t.equal(await failure(aborted.admitted), reason,
        'an aborted signal ends the session at once')
    t.equal(late.sent.length, 0, 'and nothing is sent')
})

test('a socket that is already closed fails at once', async t => {
    const ws = new FakeSocket()
    ws.drop(1000)
    const signaling = relaySignaling(ws)
    t.ok(await failure(signaling.admitted), 'admitted rejects')
    t.ok(await failure(signaling.readable.getReader().read()),
        'the readable is errored')
})

test('closing the sockets after open leaves the connection', async t => {
    const name = room('after-open')
    const wsA = socket(name)
    const wsB = socket(name)
    const [a, b] = await Promise.all([
        connectRelay(wsA, { RTCPeerConnection }),
        connectRelay(wsB, { RTCPeerConnection })
    ])

    const gone = Promise.all([closed(wsA), closed(wsB)])
    wsA.close()
    wsB.close()
    await gone
    t.ok(await roundTrip(a, b), 'a message still goes each way')
    await closeBoth(a, b)
})

test('a failed connectRelay stops the keepalive', async t => {
    const ws = new FakeSocket()
    ws.open()
    const err = await failure(connectRelay(ws, {
        pingMs: 1,
        maxPeerConnections: 0,
        RTCPeerConnection
    }))
    t.ok(err, 'connectRelay rejects')
    const sent = ws.sent.length
    await pings(3)
    t.equal(ws.sent.length, sent, 'no more pings')
})

test('a caller filter and decode run, and never see a pong', async t => {
    const name = room('filter')
    const wsA = socket(name)
    const wsB = socket(name)
    const decoded:string[] = []
    const a = relaySignaling(wsA)
    const b = relaySignaling<string>(wsB, {
        decode: data => {
            decoded.push(data)
            return JSON.parse(data)
        },
        filter: msg => (msg as { type:string }).type !== 'chat'
    })
    await Promise.all([a.admitted, b.admitted])

    const chat = JSON.stringify({ type: 'chat' })
    wsA.send(chat)
    const writer = a.writable.getWriter()
    await writer.write(HELLO)
    const reader = b.readable.getReader()
    t.deepEqual((await reader.read()).value, HELLO,
        'the filtered message is dropped')
    t.deepEqual(decoded, [chat, JSON.stringify(HELLO)],
        'decode saw only what the other peer sent')

    wsA.close()
    wsB.close()
})

test('fetchIceServers returns STUN and the TURN entries', async t => {
    const servers = await fetchIceServers(
        TURN_RELAY_URL + '/ice-servers',
        { headers: { Origin: ALLOWED } }
    )
    t.deepEqual(servers, [STUN, ...STUB_TURN],
        'Cloudflare STUN, then the stubbed TURN entries')
})

test('fetchIceServers returns STUN only without TURN secrets',
    async t => {
        const servers = await fetchIceServers(HTTP_URL + '/ice-servers', {
            headers: { Origin: ALLOWED }
        })
        t.deepEqual(servers, [STUN], 'only Cloudflare STUN')
    })

/**
 * Whether a promise rejects.
 */
function rejects (promise:Promise<unknown>):Promise<boolean> {
    return promise.then(() => false, () => true)
}

/**
 * Run `fn` against a local server that answers every request with this
 * status and body, for replies the relay never sends.
 */
async function answering (
    status:number,
    body:string,
    fn:(url:string) => Promise<void>
):Promise<void> {
    const server = http.createServer((_req, res) => {
        res.writeHead(status, { 'Content-Type': 'application/json' })
        res.end(body)
    })
    await new Promise<void>(resolve => {
        server.listen(0, '127.0.0.1', resolve)
    })
    const { port } = server.address() as { port:number }
    try {
        await fn(`http://127.0.0.1:${port}/ice-servers`)
    } finally {
        server.closeAllConnections()
        server.close()
    }
}

test('fetchIceServers rejects a disallowed origin', async t => {
    const request = fetchIceServers(HTTP_URL + '/ice-servers', {
        headers: { Origin: 'https://elsewhere.example' }
    })
    t.ok(await rejects(request), 'the 403 from the relay rejects')
})

test('fetchIceServers rejects a non-OK status', async t => {
    // The body alone would pass, so only the status can reject it.
    await answering(503, JSON.stringify([STUN]), async url => {
        t.ok(await rejects(fetchIceServers(url)), 'a 503 rejects')
    })
})

test('fetchIceServers rejects a body that is not ICE servers',
    async t => {
        const bodies:[string, unknown][] = [
            ['an object', { iceServers: [STUN] }],
            ['null', null],
            ['a list of strings', ['stun:stun.example.com']],
            ['a null entry', [STUN, null]],
            ['an entry with no urls', [{ username: 'a' }]],
            ['a numeric urls', [{ urls: 1 }]],
            ['an empty urls list', [{ urls: [] }]],
            ['a non-string url', [{ urls: ['stun:a.example', 1] }]],
            ['a numeric username', [{ ...STUN, username: 1 }]],
            ['a numeric credential', [{ ...STUN, credential: 1 }]]
        ]
        for (const [label, body] of bodies) {
            await answering(200, JSON.stringify(body), async url => {
                t.ok(await rejects(fetchIceServers(url)),
                    label + ' rejects')
            })
        }
        await answering(200, 'not json', async url => {
            t.ok(await rejects(fetchIceServers(url)),
                'a body that is not JSON rejects')
        })
    })

test('fetchIceServers rejects when its signal is already aborted',
    async t => {
        const err = await fetchIceServers(HTTP_URL + '/ice-servers', {
            headers: { Origin: ALLOWED },
            signal: AbortSignal.abort()
        }).then(() => null, (reason:Error) => reason)
        t.equal(err?.name, 'AbortError', 'it rejects with an AbortError')
    })

/**
 * A `partysocket` to a room, with `ws` as its `WebSocket`. It retries
 * at once, so a test need not wait out a back-off. Close it at the end
 * of the test, or it keeps reconnecting.
 */
function partySocket (name:string) {
    /** The `ws` sockets it has made, oldest first. */
    const sockets:NodeWs[] = []
    let made!:() => void
    /** Resolves when the first of them is made, still connecting. */
    const connecting = new Promise<void>(resolve => { made = resolve })

    class Underlying extends NodeWs {
        constructor (url:string, protocols?:string[]) {
            super(url, protocols, { origin: ALLOWED })
            sockets.push(this)
            made()
        }
    }

    const ws = new PartySocket({
        host: new URL(RELAY_URL).host,
        protocol: 'ws',
        basePath: name,
        WebSocket: Underlying,
        minReconnectionDelay: 10,
        maxReconnectionDelay: 10
    })
    return { ws, sockets, connecting }
}

/**
 * Resolve once the relay answers a ping, on the socket's current
 * session or a later one. Call it after `reconnect()`, not before.
 */
function readmitted (ws:PartySocket):Promise<void> {
    return new Promise(resolve => {
        const ping = () => { ws.send(PING) }
        const onMessage = (ev:MessageEvent) => {
            if (ev.data !== PONG) return
            ws.removeEventListener('open', ping)
            ws.removeEventListener('message', onMessage)
            resolve()
        }
        ws.addEventListener('open', ping)
        ws.addEventListener('message', onMessage)
        if (ws.readyState === ws.OPEN) ping()
    })
}

test('connectRelay connects two partysocket peers', async t => {
    const name = room('party-peers')
    const one = partySocket(name)
    const two = partySocket(name)
    const [a, b] = await Promise.all([
        connectRelay(one.ws, { RTCPeerConnection }),
        connectRelay(two.ws, { RTCPeerConnection })
    ])
    t.ok(await roundTrip(a, b), 'a message goes each way')

    await closeBoth(a, b)
    one.ws.close()
    two.ws.close()
})

test('a full room refuses a partysocket', async t => {
    const name = room('party-full')
    const first = [await join(name), await join(name)]

    const { ws } = partySocket(name)
    const err = await failure(connectRelay(ws, { RTCPeerConnection }))
    t.equal(err?.name, 'RelayRefusedError', 'connectRelay rejects')
    t.equal(err?.code, CLOSE.ROOM_FULL, 'with the room-full code')

    ws.close()
    for (const peer of first) if (typeof peer !== 'number') peer.close()
})

test('a partysocket dropped before it opens replays nothing', async t => {
    const name = room('party-early')
    const peer = await join(name) as WebSocket
    const received = inbox(peer)

    const { ws, connecting } = partySocket(name)
    // its `hello` now waits for the socket to open
    const attempt = failure(connectRelay(ws, { RTCPeerConnection }))
    await connecting
    ws.reconnect()

    t.ok(await attempt, 'the attempt rejects')
    await readmitted(ws)
    ws.send('marker')
    t.equal(await received.next(), 'marker',
        'the other peer reads nothing from the failed attempt')

    ws.close()
    peer.close()
})

test('a partysocket dropped while signaling replays nothing', async t => {
    const name = room('party-signaling')
    const peer = await join(name) as WebSocket
    const received = inbox(peer)

    const { ws } = partySocket(name)
    const signaling = relaySignaling(ws)
    const writer = signaling.writable.getWriter()
    await signaling.admitted
    await writer.write(HELLO)
    t.equal(await received.next(), JSON.stringify(HELLO),
        'the peer reads what is written before the drop')

    ws.reconnect()
    t.ok(await failure(signaling.readable.getReader().read()),
        'the readable is errored')
    t.ok(await failure(writer.write(HELLO)), 'a write while down rejects')
    await readmitted(ws)
    ws.send('marker')
    t.equal(await received.next(), 'marker',
        'the other peer reads nothing written after the drop')

    ws.close()
    peer.close()
})

test('a partysocket that is closing is not pinged', async t => {
    const { ws, sockets } = partySocket(room('party-closing'))
    const signaling = relaySignaling(ws, { pingMs: 1 })
    await signaling.admitted

    // Stop reading, so the close is never answered and the socket stays
    // `CLOSING`, with no `close` event yet.
    sockets[0].pause()
    sockets[0].close()
    await pings(3)
    t.deepEqual(ws.drainQueuedMessages(), [], 'no ping is queued')

    sockets[0].resume()
    ws.close()
})

test('a partysocket reconnect after open keeps the connection', async t => {
    const name = room('party-after-open')
    const one = partySocket(name)
    const two = partySocket(name)
    const [a, b] = await Promise.all([
        connectRelay(one.ws, { RTCPeerConnection }),
        connectRelay(two.ws, { RTCPeerConnection })
    ])

    one.ws.reconnect()
    two.ws.reconnect()
    await Promise.all([readmitted(one.ws), readmitted(two.ws)])
    t.ok(await roundTrip(a, b), 'a message still goes each way')

    await closeBoth(a, b)
    one.ws.close()
    two.ws.close()
})

test('partysocket fires open again after it reconnects', async t => {
    const { ws, sockets } = partySocket(room('party-reopen'))
    let opens = 0
    ws.addEventListener('open', () => opens++)
    await readmitted(ws)

    ws.reconnect()
    await readmitted(ws)
    t.equal(sockets.length, 2, 'a new socket underneath')
    t.equal(opens, 2, 'the same object fires open a second time')

    ws.close()
})

test('all done', () => {
    finish()
})
