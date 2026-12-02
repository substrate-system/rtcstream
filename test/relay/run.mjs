// Relay run: start the relay Worker (`relay/`) in Miniflare through
// Wrangler's test harness, then run the relay tests (`index.ts`, bundled
// for Node) in a child process against it.
//
// 1. Start the relay on a random local port.
// 2. Bundle `index.ts` with the relay's `ws://` URL injected as
//    `RELAY_URL`, and run it in Node. Its TAP goes to stdout.
// 3. Shut down the child and the relay, pass or fail.
//
// Usage: node test/relay/run.mjs
import { spawn } from 'node:child_process'
import { build } from 'esbuild'
import { createTestHarness } from 'wrangler'

const server = createTestHarness({
    workers: [{
        configPath: './relay/wrangler.jsonc',
        // A short stale limit, so a test can see a silent socket
        // evicted without a long wait.
        vars: { STALE_MS: '1000' }
    }]
})

let child = null
let code = 1

try {
    const { url } = await server.listen()
    const relay = 'ws://' + url.host
    const bundle = await build({
        entryPoints: ['test/relay/index.ts'],
        bundle: true,
        platform: 'node',
        format: 'esm',
        packages: 'external',
        write: false,
        define: { RELAY_URL: JSON.stringify(relay) },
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
    process.exit(code === 0 ? 0 : 1)
}
