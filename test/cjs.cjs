// Check the CommonJS build through the package's own `exports` map.
// Run with `--no-experimental-require-module`, as on Node versions
// without require(esm), so a CJS file that requires an ESM file fails.
const results = []

function check (name, fn) {
    try {
        results.push([fn(), name, null])
    } catch (err) {
        results.push([false, name, err])
    }
}

check('the /node CJS entry loads without require(esm)', () => {
    return typeof require('@substrate-system/rtcstream/node').connect ===
        'function'
})

check('the /node CJS entry shares the main CJS entry', () => {
    const node = require('@substrate-system/rtcstream/node')
    const main = require('@substrate-system/rtcstream')
    return node.fromDataChannel === main.fromDataChannel
})

check('the /broadcast-channel CJS entry loads without require(esm)', () => {
    const bc = require('@substrate-system/rtcstream/broadcast-channel')
    return typeof bc.fromBroadcastChannel === 'function'
})

check('the /signaling CJS entry has no fromBroadcastChannel', () => {
    const signaling = require('@substrate-system/rtcstream/signaling')
    return typeof signaling.fromCallbacks === 'function' &&
        !('fromBroadcastChannel' in signaling)
})

check('the /files CJS entry loads without require(esm)', () => {
    const files = require('@substrate-system/rtcstream/files')
    return typeof files.sendFile === 'function' &&
        typeof files.receiveFiles === 'function'
})

console.log('TAP version 13')
results.forEach(([ok, name, err], i) => {
    console.log(`${ok ? 'ok' : 'not ok'} ${i + 1} ${name}`)
    if (err) console.log(`  # ${err.code ?? err.message}`)
})
console.log(`\n1..${results.length}\n`)
if (results.every(([ok]) => ok)) console.log('# ok')
