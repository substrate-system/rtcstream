/**
 * Node side of the cross-runtime run (see `run.mjs`). Uses the `/node`
 * entry and `fromWebSocket` over Node's global `WebSocket`. Sends one
 * message, reads one, echoes what it read so the browser can check
 * this direction too, then closes. Prints its verdict and exits 0 only
 * on success.
 */
import { connect, finish } from '#rtc'
import { fromWebSocket } from '../../src/signaling.js'
import { loopback } from '../helpers.js'

declare const RELAY_URL:string
declare const process:{ exit(code:number):never }

let ok = false
const ws = new WebSocket(RELAY_URL + '/peer')
try {
    const conn = await connect({ signaling: loopback(fromWebSocket(ws)) })
    const reader = conn.readable.getReader()
    const writer = conn.writable.getWriter()
    await writer.write('from node')
    const { value } = await reader.read()
    await writer.write('node read: ' + value)
    ok = value === 'from browser'
    console.log(ok ?
        'read "from browser"' :
        'expected "from browser", read ' + JSON.stringify(value))
    // flushes the echo, then closes the channel
    await writer.close()
    await conn.closed
} catch (err) {
    console.log('error: ' + err)
}
ws.close()
finish()
process.exit(ok ? 0 : 1)
