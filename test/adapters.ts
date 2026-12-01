import { test } from '@substrate-system/tapzero'
import { connect } from '#rtc'
import { fromMessagePort } from '../src/signaling.js'
import { loopback } from './helpers.js'
import { roundTrip, closeBoth } from './roles.js'

test('connect() over the two ports of a MessageChannel', async t => {
    const mc = new MessageChannel()
    const [a, b] = await Promise.all([
        connect({ signaling:loopback(fromMessagePort(mc.port1)) }),
        connect({ signaling:loopback(fromMessagePort(mc.port2)) })
    ])
    t.ok(await roundTrip(a, b), 'data round-trips both ways')
    await closeBoth(a, b)
    mc.port1.close()
    mc.port2.close()
})
