import { test } from '@substrate-system/tapzero'
import {
    isAllowedOrigin,
    isRoomName,
    rateStep,
    isStale,
    LIMITS,
    PING,
    PONG,
    type RateWindow
} from '../src/relay/index.js'

const RUNS = 200

test('relay: only an origin in the allowlist is allowed', t => {
    const allowed = ['https://example.com', 'http://localhost:8888']
    const cases:[string|null|undefined, boolean][] = [
        ['https://example.com', true],
        ['http://localhost:8888', true],
        ['http://example.com', false],
        ['https://example.com:8443', false],
        ['https://example.com/', false],
        ['https://sub.example.com', false],
        ['https://example.co', false],
        ['null', false],
        ['', false],
        [null, false],
        [undefined, false],
    ]
    for (const [origin, want] of cases) {
        t.equal(isAllowedOrigin(origin, allowed), want,
            `origin ${JSON.stringify(origin)}`)
    }
    t.equal(isAllowedOrigin('https://example.com', []), false,
        'an empty allowlist allows nothing')
})

const NAME_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' +
    'abcdefghijklmnopqrstuvwxyz0123456789-_'
const OTHER_CHARS = ' !"#$%&\'()*+,./:;<=>?@[\\]^`{|}~\t\n\r\0é中\u{1F600}'

test('relay: room names that are valid and not', t => {
    const cases:[string, boolean][] = [
        ['a', true],
        ['My_room-42', true],
        ['ice-servers', true],
        ['a'.repeat(64), true],
        ['', false],
        ['a'.repeat(65), false],
        ['a%20b', false],
        ['%41', false],
        ['a b', false],
        ['a/b', false],
        ['a.b', false],
        ['room\n', false],
        ['café', false],
    ]
    for (const [name, want] of cases) {
        t.equal(isRoomName(name), want, `name ${JSON.stringify(name)}`)
    }
})

test('relay: random room names', t => {
    const rand = prng(1)
    const others = Array.from(OTHER_CHARS)
    const pick = <T>(from:ArrayLike<T>):T => {
        return from[Math.floor(rand() * from.length)]
    }
    for (let i = 0; i < RUNS; i++) {
        const length = 1 + Math.floor(rand() * 64)
        const chars = Array.from({ length }, () => pick(NAME_CHARS))
        const good = chars.join('')
        chars[Math.floor(rand() * length)] = pick(others)
        const bad = chars.join('')
        const long = good.padEnd(65 + Math.floor(rand() * 64), 'a')
        if (!isRoomName(good) || isRoomName(bad) || isRoomName(long)) {
            t.fail(`run ${i}: ${JSON.stringify([good, bad, long])}`)
            return
        }
    }
    t.ok(true, `${RUNS} random runs should agree`)
})

test('relay: a rate window allows `limit` messages, then resets', t => {
    const rand = prng(2)
    const int = (max:number) => 1 + Math.floor(rand() * max)
    for (let i = 0; i < RUNS; i++) {
        const rate = { limit: int(20), windowMs: int(10_000) }
        // a window is timed from its first message, whenever that is
        const start = Math.floor(rand() * 20_000)
        let win:RateWindow = { start: 0, count: 0 }
        const send = (now:number):boolean => {
            const step = rateStep(win, now, rate)
            win = step.window
            return step.allowed
        }
        const inside = Array.from({ length: rate.limit - 1 }, () => {
            return start + Math.floor(rand() * rate.windowMs)
        }).sort((a, b) => a - b)

        const first = [start, ...inside].map(send)
        const over = send(start + rate.windowMs - 1)
        const next = start + rate.windowMs + Math.floor(rand() * 100)
        const second = Array.from({ length: rate.limit }, () => send(next))
        const overAgain = send(next)

        if (!first.every(Boolean) || over ||
            !second.every(Boolean) || overAgain) {
            t.fail(`run ${i}: ${JSON.stringify({ ...rate, start, next })}`)
            return
        }
    }
    t.ok(true, `${RUNS} random runs should agree`)
})

test('relay: the default rate is 100 messages per 10 s', t => {
    let win:RateWindow = { start: 0, count: 0 }
    const send = (now:number):boolean => {
        const step = rateStep(win, now)
        win = step.window
        return step.allowed
    }
    const sent = Array.from({ length: 100 }, () => send(50_000))
    t.ok(sent.every(Boolean), 'should allow 100')
    t.equal(send(59_999), false, 'should refuse the 101st')
    t.equal(send(60_000), true, 'should allow one 10 s after the first')
})

test('relay: the keepalive texts', t => {
    t.equal(PING, '{"type":"ping"}', 'ping')
    t.equal(PONG, '{"type":"pong"}', 'pong')
})

test('relay: the default limits', t => {
    t.deepEqual(LIMITS, {
        capacity: 2,
        maxMessageBytes: 16384,
        rate: { limit: 100, windowMs: 10000 },
        staleMs: 60000
    }, 'should match the relay protocol')
})

test('relay: stale only when both last-seen times are old', t => {
    const now = 100_000
    const old = now - 5000
    const recent = now - 4999
    const cases:[string, number, number|null|undefined, boolean][] = [
        ['both old', old, old, true],
        ['both older', 0, 1, true],
        ['recent message', recent, old, false],
        ['recent ping', old, recent, false],
        ['both recent', recent, recent, false],
        ['old, never pinged', old, null, true],
        ['old, no ping time', old, undefined, true],
        ['recent, never pinged', recent, null, false],
    ]
    for (const [name, lastSeen, lastPing, want] of cases) {
        t.equal(isStale({ lastSeen, lastPing }, now, 5000), want, name)
    }
})

test('relay: the default stale limit is 60 s', t => {
    t.equal(isStale({ lastSeen: 1000 }, 60_999), false, 'under 60 s')
    t.equal(isStale({ lastSeen: 1000 }, 61_000), true, 'at 60 s')
})

/**
 * A small seeded PRNG (mulberry32), so failures can be replayed.
 */
function prng (seed:number):() => number {
    let a = seed >>> 0
    return function () {
        a = (a + 0x6d2b79f5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}
