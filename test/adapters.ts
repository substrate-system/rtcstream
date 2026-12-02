import { test } from '@substrate-system/tapzero'
import { connect } from '#rtc'
import { fromMessagePort, fromCallbacks } from '../src/signaling.js'
import { fromBroadcastChannel } from '../src/broadcast-channel.js'
import type { Signaling, SignalMessage } from '../src/signaling.js'
import { loopback, roundTrip, closeBoth } from './helpers.js'

test('connect() over the two ports of a MessageChannel', async t => {
    const mc = new MessageChannel()
    const [a, b] = await Promise.all([
        connect({ signaling: loopback(fromMessagePort(mc.port1)) }),
        connect({ signaling: loopback(fromMessagePort(mc.port2)) })
    ])
    t.ok(await roundTrip(a, b), 'data round-trips both ways')
    await closeBoth(a, b)
    mc.port1.close()
    mc.port2.close()
})

/**
 * A tiny in-memory emitter: one side's `send` is delivered,
 * asynchronously and in order, to the other side's listeners.
 */
export function emitterPair ():[Emitter, Emitter] {
    const a = new Emitter()
    const b = new Emitter()
    a.remote = b
    b.remote = a
    return [a, b]
}

export class Emitter {
    remote:Emitter|null = null
    listeners = new Set<(data:unknown) => void>()
    unsubscribed = 0

    send = (data:unknown):void => {
        this.remote!.deliver(data)
    }

    /** Deliver to this side's listeners, as if the remote sent it. */
    deliver (data:unknown):void {
        queueMicrotask(() => {
            for (const fn of this.listeners) fn(data)
        })
    }

    onMessage = (cb:(data:unknown) => void):() => void => {
        this.listeners.add(cb)
        return () => {
            this.unsubscribed++
            this.listeners.delete(cb)
        }
    }
}

test('connect() over an in-memory emitter with fromCallbacks', async t => {
    const [ea, eb] = emitterPair()
    const [a, b] = await Promise.all([
        connect({ signaling: loopback(fromCallbacks(ea)) }),
        connect({ signaling: loopback(fromCallbacks(eb)) })
    ])
    t.ok(await roundTrip(a, b), 'data round-trips both ways')
    await closeBoth(a, b)
})

test('connect() over two BroadcastChannels with one name', async t => {
    const name = 'rtcstream-test-' + Math.random()
    const bcA = new BroadcastChannel(name)
    const bcB = new BroadcastChannel(name)
    const [a, b] = await Promise.all([
        connect({ signaling: loopback(fromBroadcastChannel(bcA)) }),
        connect({ signaling: loopback(fromBroadcastChannel(bcB)) })
    ])
    t.ok(await roundTrip(a, b), 'data round-trips both ways')
    await closeBoth(a, b)
    bcA.close()
    bcB.close()
})

test('filter drops unrelated messages on a shared transport', async t => {
    // Another app shares the transport. Its hellos would otherwise
    // settle roles against a peer that does not exist.
    const [ea, eb] = emitterPair()
    const filter = (msg:unknown) => !(msg as { app?:string }).app
    const junk = () => {
        ea.deliver({ type: 'hello', nonce: 1, app: 'other' })
        eb.deliver({ type: 'hello', nonce: 2 ** 32, app: 'other' })
    }
    const read:unknown[] = []
    const watch = (s:Signaling):Signaling => ({
        readable: s.readable.pipeThrough(
            new TransformStream<SignalMessage, SignalMessage>({
                transform (msg, controller) {
                    read.push(msg)
                    junk()
                    controller.enqueue(msg)
                }
            })
        ),
        writable: s.writable
    })

    const sa = watch(fromCallbacks(ea, { filter }))
    const sb = watch(fromCallbacks(eb, { filter }))
    junk()
    const [a, b] = await Promise.all([
        connect({ signaling: loopback(sa) }),
        connect({ signaling: loopback(sb) })
    ])
    t.ok(await roundTrip(a, b), 'data round-trips both ways')
    t.ok(read.length > 0, 'connect() read signal messages')
    t.ok(read.every(filter), 'no unrelated message reached connect()')
    await closeBoth(a, b)
})

test('custom encode and decode are applied', async t => {
    const mc = new MessageChannel()
    const raw:unknown[] = []
    // record what reaches each raw port
    for (const port of [mc.port1, mc.port2]) {
        port.addEventListener('message', ev => raw.push(ev.data))
    }
    let decoded = 0
    const opts = {
        encode: (msg:SignalMessage) => JSON.stringify(msg),
        decode: (data:string) => {
            decoded++
            return JSON.parse(data)
        }
    }
    const [a, b] = await Promise.all([
        connect({ signaling: loopback(fromMessagePort(mc.port1, opts)) }),
        connect({ signaling: loopback(fromMessagePort(mc.port2, opts)) })
    ])
    t.ok(await roundTrip(a, b), 'data round-trips both ways')
    t.ok(raw.length > 0, 'the transport carried messages')
    t.ok(
        raw.every(data => typeof data === 'string'),
        'the transport sees only the encoded form'
    )
    t.equal(decoded, raw.length, 'every received message is decoded')
    await closeBoth(a, b)
    mc.port1.close()
    mc.port2.close()
})

test('cancelling a fromCallbacks readable unsubscribes', async t => {
    const [ea] = emitterPair()
    const s = fromCallbacks(ea)
    t.equal(ea.unsubscribed, 0, 'still subscribed before cancel')
    await s.readable.cancel()
    t.equal(ea.unsubscribed, 1, 'unsubscribe is called once')
    t.equal(ea.listeners.size, 0, 'no listener is left')
})

test('late join over BroadcastChannel', async t => {
    const name = 'rtcstream-late-' + Math.random()
    // A spy on the channel sees A's hello only after it was posted
    const spy = new BroadcastChannel(name)
    const helloPosted = new Promise<void>(resolve => {
        spy.addEventListener('message', ev => {
            if (ev.data?.type === 'hello') resolve()
        })
    })
    const bcA = new BroadcastChannel(name)
    const pa = connect({ signaling: loopback(fromBroadcastChannel(bcA)) })
    await helloPosted
    spy.close()

    // B joins only after A has posted its hello, which B never sees
    const bcB = new BroadcastChannel(name)
    const pb = connect({ signaling: loopback(fromBroadcastChannel(bcB)) })
    const [a, b] = await Promise.all([pa, pb])
    t.ok(await roundTrip(a, b), 'data round-trips both ways')
    await closeBoth(a, b)
    bcA.close()
    bcB.close()
})

test('a message that arrives before the first read is queued', async t => {
    const msg:SignalMessage = { type: 'hello', nonce: 42 }

    // MessagePort
    const mc = new MessageChannel()
    const fromPort = fromMessagePort(mc.port2)
    mc.port1.postMessage(msg)
    await arrived(mc.port2)
    t.deepEqual(
        (await fromPort.readable.getReader().read()).value,
        msg,
        'MessagePort'
    )
    mc.port1.close()
    mc.port2.close()

    // BroadcastChannel
    const name = 'rtcstream-early-' + Math.random()
    const sender = new BroadcastChannel(name)
    const bc = new BroadcastChannel(name)
    const fromBc = fromBroadcastChannel(bc)
    sender.postMessage(msg)
    await arrived(bc)
    t.deepEqual(
        (await fromBc.readable.getReader().read()).value,
        msg,
        'BroadcastChannel'
    )
    sender.close()
    bc.close()

    // callbacks
    const [ea, eb] = emitterPair()
    const fromCb = fromCallbacks(eb)
    ea.send(msg)
    await new Promise<void>(resolve => queueMicrotask(resolve))
    t.deepEqual(
        (await fromCb.readable.getReader().read()).value,
        msg,
        'callbacks'
    )
})

/**
 * Resolve once a message has been dispatched on `target`.
 */
function arrived (target:MessagePort|BroadcastChannel):Promise<void> {
    return new Promise(resolve => {
        target.addEventListener('message', () => resolve(), { once: true })
    })
}

const LOCAL_LINE = 'candidate:1 1 udp 2122260223 ' +
    '9b36eaac-bb2e-49bb-bb78-21c41c499900.local 54321 typ host'

function candidate (line:string):SignalMessage {
    return {
        type: 'candidate',
        candidate: { candidate: line, sdpMid: '0', sdpMLineIndex: 0 }
    }
}

test('fromBroadcastChannel adds a loopback copy of a .local candidate',
    async t => {
        const name = 'rtcstream-loopback-' + Math.random()
        const sender = new BroadcastChannel(name)
        const bc = new BroadcastChannel(name)
        const reader = fromBroadcastChannel(bc).readable.getReader()
        sender.postMessage(candidate(LOCAL_LINE))
        t.deepEqual((await reader.read()).value, candidate(LOCAL_LINE),
            'the original arrives first')
        t.deepEqual(
            (await reader.read()).value,
            candidate('candidate:1 1 udp 2122260223 ' +
                '127.0.0.1 54321 typ host'),
            'then a 127.0.0.1 copy'
        )
        await reader.cancel()
        sender.close()
        bc.close()
    })

/**
 * Post each message into a sender channel, then post a marker, and
 * return everything `fromBroadcastChannel` read before the marker.
 */
async function readAll (
    msgs:SignalMessage[],
    opts?:Parameters<typeof fromBroadcastChannel>[1]
):Promise<SignalMessage[]> {
    const name = 'rtcstream-loopback-' + Math.random()
    const sender = new BroadcastChannel(name)
    const bc = new BroadcastChannel(name)
    const reader = fromBroadcastChannel(bc, opts).readable.getReader()
    const end:SignalMessage = { type: 'hello', nonce: -1 }
    for (const msg of [...msgs, end]) sender.postMessage(msg)
    const out:SignalMessage[] = []
    for (;;) {
        const { value } = await reader.read()
        if (!value || value.type === 'hello') break
        out.push(value)
    }
    await reader.cancel()
    sender.close()
    bc.close()
    return out
}

test('fromBroadcastChannel with loopback: false adds no copy', async t => {
    const got = await readAll([candidate(LOCAL_LINE)], { loopback: false })
    t.deepEqual(got, [candidate(LOCAL_LINE)], 'only the original arrives')
})

test('fromBroadcastChannel copies only .local candidates', async t => {
    const ipLine = 'candidate:2 1 udp 2122260223 ' +
        '192.168.1.20 54321 typ host'
    const end:SignalMessage = { type: 'candidate', candidate: null }
    const got = await readAll([candidate(ipLine), end])
    t.deepEqual(got, [candidate(ipLine), end],
        'a non-.local candidate and a null candidate get no copy')
})

test('fromBroadcastChannel makes no copy of a filtered message',
    async t => {
        // drops .local candidates, so a copy made before the filter
        // (with a 127.0.0.1 host) would get through
        const got = await readAll([candidate(LOCAL_LINE)], {
            filter: msg => {
                const m = msg as SignalMessage
                return !(m.type === 'candidate' &&
                    m.candidate?.candidate?.includes('.local'))
            }
        })
        t.deepEqual(got, [], 'neither the original nor a copy arrives')
    })
