// Relay run: start the relay Worker (`relay/`) in Miniflare through
// Wrangler's test harness, then run the relay tests (`index.ts`, bundled
// for Node) in a child process against it.
//
// 1. Start a stub of Cloudflare's TURN credentials API on a random
//    local port. Tests never call the real API.
// 2. Start three relays on random local ports: one with no TURN
//    secrets, one with fake TURN secrets whose `TURN_API` is the stub,
//    and one whose token the stub rejects (a failing credentials API).
// 3. Bundle `index.ts` with the relays' `ws://` URLs injected as
//    `RELAY_URL`, `TURN_RELAY_URL` and `BAD_TURN_RELAY_URL` (plus the
//    fake secrets and the stub's TURN entries), and run it in Node. Its
//    TAP goes to stdout.
// 4. Shut down the child, the relays and the stub, pass or fail.
//
// Usage: node test/relay/run.mjs
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { build } from 'esbuild'
import { createTestHarness } from 'wrangler'

const TURN_KEY_ID = 'test-turn-key-id-0123456789'
const TURN_API_TOKEN = 'test-turn-api-token-9876543210'
const STUB_TURN = [{
    urls: [
        'turn:turn.cloudflare.com:3478?transport=udp',
        'turns:turn.cloudflare.com:443?transport=tcp'
    ],
    username: 'stub-username',
    credential: 'stub-credential'
}]

// Answers only a well-formed request for this key with this token. Any
// other request gets a 500, as a failing credentials API would.
const stub = createServer((req, res) => {
    const path = `/v1/turn/keys/${TURN_KEY_ID}` +
        '/credentials/generate-ice-servers'
    const ok = req.method === 'POST' && req.url === path &&
        req.headers.authorization === 'Bearer ' + TURN_API_TOKEN
    req.resume()
    if (!ok) {
        res.writeHead(500).end()
        return
    }
    res.writeHead(201, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
        iceServers: [
            {
                urls: [
                    'stun:stun.cloudflare.com:3478',
                    'stun:stun.cloudflare.com:53'
                ]
            },
            ...STUB_TURN
        ]
    }))
})

const server = createTestHarness({
    workers: [{
        configPath: './relay/wrangler.jsonc',
        // A short stale limit, so a test can see a silent socket
        // evicted without a long wait.
        vars: { STALE_MS: '1000' }
    }]
})

let turnServer = null
let badTurnServer = null
let child = null
let code = 1

try {
    await new Promise(resolve => stub.listen(0, '127.0.0.1', resolve))
    const turnApi = `http://127.0.0.1:${stub.address().port}/v1`
    turnServer = createTestHarness({
        workers: [{
            configPath: './relay/wrangler.jsonc',
            vars: { TURN_API: turnApi },
            secrets: { TURN_KEY_ID, TURN_API_TOKEN }
        }]
    })
    badTurnServer = createTestHarness({
        workers: [{
            configPath: './relay/wrangler.jsonc',
            vars: { TURN_API: turnApi },
            secrets: { TURN_KEY_ID, TURN_API_TOKEN: 'wrong-token' }
        }]
    })

    const { url } = await server.listen()
    const relay = 'ws://' + url.host
    const turnRelay = 'ws://' + (await turnServer.listen()).url.host
    const badTurnRelay = 'ws://' +
        (await badTurnServer.listen()).url.host
    const bundle = await build({
        entryPoints: ['test/relay/index.ts'],
        bundle: true,
        platform: 'node',
        format: 'esm',
        packages: 'external',
        write: false,
        define: {
            RELAY_URL: JSON.stringify(relay),
            TURN_RELAY_URL: JSON.stringify(turnRelay),
            BAD_TURN_RELAY_URL: JSON.stringify(badTurnRelay),
            TURN_KEY_ID: JSON.stringify(TURN_KEY_ID),
            TURN_API_TOKEN: JSON.stringify(TURN_API_TOKEN),
            STUB_TURN: JSON.stringify(STUB_TURN)
        },
        logLevel: 'silent'
    })

    child = spawn(process.execPath, ['--input-type=module'], {
        stdio: ['pipe', 'inherit', 'inherit']
    })
    const exit = new Promise(resolve => {
        child.once('exit', status => resolve(status))
    })
    child.stdin.end(bundle.outputFiles[0].text)
    code = await exit
    child = null
} catch (err) {
    console.log('not ok - relay runner: ' + err)
} finally {
    if (child && child.exitCode === null) child.kill('SIGKILL')
    await server.close()
    if (turnServer) await turnServer.close()
    if (badTurnServer) await badTurnServer.close()
    stub.close()
    process.exit(code === 0 ? 0 : 1)
}
