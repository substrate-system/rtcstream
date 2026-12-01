import { test } from '@substrate-system/tapzero'
import { finish } from '#rtc'
import { fromDataChannel } from '../src/index.js'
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

test('all done', () => {
    finish()
})
