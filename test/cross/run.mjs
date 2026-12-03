// Cross-runtime run: a Node peer and a browser peer connect through a
// `ws` relay.
//
// 1. Start a relay on a random port. Each URL path is a room: a message
//    from one socket goes to every other socket on the same path.
// 2. Start the Node peer (`node-peer.ts`, bundled for Node) as a child
//    process.
// 3. Bundle `browser.ts` with the relay URL injected and pipe it into
//    tapout. tapout's TAP goes to stdout.
// 4. Report the Node peer's result as a TAP line, then shut down the
//    relay and the Node peer, pass or fail.
//
// Usage: node test/cross/run.mjs [browser]
import { spawn } from 'node:child_process'
import { build } from 'esbuild'
import { WebSocketServer } from 'ws'

const browser = process.argv[2] ?? 'chromium'
const PEER_TIMEOUT = 60_000

const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
await new Promise((resolve, reject) => {
    wss.once('listening', resolve)
    wss.once('error', reject)
})

/** @type {Map<string, Set<import('ws').WebSocket>>} */
const rooms = new Map()
wss.on('connection', (socket, req) => {
    const name = req.url ?? '/'
    const room = rooms.get(name) ?? new Set()
    rooms.set(name, room)
    room.add(socket)
    socket.on('message', (data, isBinary) => {
        for (const other of room) {
            if (other !== socket && other.readyState === other.OPEN) {
                other.send(data, { binary: isBinary })
            }
        }
    })
    socket.on('close', () => room.delete(socket))
})

const url = `ws://127.0.0.1:${wss.address().port}`
const define = { RELAY_URL: JSON.stringify(url) }

let peer = null
let tapout = null
let code = 1

try {
    const nodeBundle = await build({
        entryPoints: ['test/cross/node-peer.ts'],
        bundle: true,
        platform: 'node',
        format: 'esm',
        packages: 'external',
        write: false,
        define,
        logLevel: 'silent'
    })
    const browserBundle = await build({
        entryPoints: ['test/cross/browser.ts'],
        bundle: true,
        write: false,
        define,
        logLevel: 'silent'
    })

    // The Node peer: stdout is its verdict, stderr passes through.
    peer = spawn(process.execPath, ['--input-type=module'], {
        stdio: ['pipe', 'pipe', 'inherit']
    })
    let peerOut = ''
    peer.stdout.on('data', chunk => { peerOut += chunk })
    const peerExit = new Promise(resolve => {
        peer.once('exit', status => resolve(status))
    })
    peer.stdin.end(nodeBundle.outputFiles[0].text)

    tapout = spawn('npx', ['tapout', '-b', browser, '-t', '60000'], {
        stdio: ['pipe', 'inherit', 'inherit']
    })
    const tapoutExit = new Promise(resolve => {
        tapout.once('exit', status => resolve(status))
    })
    tapout.stdin.end(browserBundle.outputFiles[0].text)
    const tapoutStatus = await tapoutExit
    tapout = null

    const peerStatus = await Promise.race([
        peerExit,
        new Promise(resolve => setTimeout(resolve, PEER_TIMEOUT, 'timeout'))
    ])
    if (peerStatus === 0) {
        console.log('# node peer: ' + peerOut.trim().replace(/\n/g, ' '))
    } else {
        console.log('not ok - the Node peer failed (' + peerStatus + '): ' +
            peerOut.trim().replace(/\n/g, ' '))
    }
    code = tapoutStatus === 0 && peerStatus === 0 ? 0 : 1
} catch (err) {
    console.log('not ok - cross-runtime runner: ' + err)
} finally {
    if (peer && peer.exitCode === null) peer.kill('SIGKILL')
    if (tapout && tapout.exitCode === null) tapout.kill('SIGKILL')
    for (const client of wss.clients) client.terminate()
    await new Promise(resolve => wss.close(resolve))
    process.exit(code)
}
