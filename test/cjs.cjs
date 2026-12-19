// Check the CommonJS build through the package's own `exports` map.
// Run with `--no-experimental-require-module`, as on Node versions
// without require(esm), so a CJS file that requires an ESM file fails.
const { readFileSync } = require('node:fs')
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

check('the /relay CJS entry loads with the five close codes', () => {
    const { CLOSE } = require('@substrate-system/rtcstream/relay')
    const codes = Object.values(CLOSE).sort()
    return codes.join() === '4000,4001,4002,4003,4004'
})

check('the /relay CJS entry shares the main CJS entry', () => {
    const entry = require.resolve('@substrate-system/rtcstream/relay')
    require(entry)
    const main = require.resolve('@substrate-system/rtcstream')
    return require.cache[entry].children.some(m => m.filename === main)
})

check('the /relay CJS entry has the client functions', () => {
    const relay = require('@substrate-system/rtcstream/relay')
    return typeof relay.relaySignaling === 'function' &&
        typeof relay.connectRelay === 'function'
})

check('the /relay/cloudflare CJS entry loads', () => {
    const cf = require('@substrate-system/rtcstream/relay/cloudflare')
    return typeof cf.createRelay === 'function'
})

check('the /relay/cloudflare CJS entry shares the /relay entry', () => {
    const entry = require.resolve(
        '@substrate-system/rtcstream/relay/cloudflare')
    const shared = require.resolve('@substrate-system/rtcstream/relay')
    return require.cache[entry].children.some(m => m.filename === shared)
})

check('the relay/cloudflare declarations need no Workers types', () => {
    const entry = require.resolve(
        '@substrate-system/rtcstream/relay/cloudflare')
    const dts = readFileSync(entry.replace(/\.cjs$/, '.d.ts'), 'utf8')
    return !dts.includes('@cloudflare/workers-types')
})

console.log('TAP version 13')
results.forEach(([ok, name, err], i) => {
    console.log(`${ok ? 'ok' : 'not ok'} ${i + 1} ${name}`)
    if (err) console.log(`  # ${err.code ?? err.message}`)
})
console.log(`\n1..${results.length}\n`)
if (results.every(([ok]) => ok)) console.log('# ok')
