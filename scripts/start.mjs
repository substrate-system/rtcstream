// `npm start`: run the relay (`wrangler dev`) and the demo (Vite)
// together. When either exits, or this process gets SIGINT or SIGTERM,
// stop both.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const RELAY_PORT = process.env.RELAY_PORT || '8787'
// the binaries themselves, not `npx`, so a signal reaches them directly.
// `fileURLToPath`, not `.pathname`, which keeps percent-escapes (a space
// in the checkout path would become `%20`).
const bin = name => fileURLToPath(
    new URL(`../node_modules/.bin/${name}`, import.meta.url)
)

const children = [
    spawn(bin('wrangler'), [
        'dev',
        '--config', './relay/wrangler.jsonc',
        '--port', RELAY_PORT,
        '--show-interactive-dev-session=false'
    ], { stdio: 'inherit' }),
    spawn(bin('vite'), [], {
        stdio: 'inherit',
        env: {
            ...process.env,
            VITE_RELAY_URL: process.env.VITE_RELAY_URL ||
                `http://localhost:${RELAY_PORT}`
        }
    })
]

let stopping = false

function stop (code) {
    if (stopping) return
    stopping = true
    process.exitCode = code
    for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGTERM')
        }
    }
}

for (const child of children) {
    child.on('exit', code => stop(code ?? 0))
    // a child that could not start: stop the other one too
    child.on('error', err => {
        console.error(err.message)
        stop(1)
    })
}
process.on('SIGINT', () => stop(130))
process.on('SIGTERM', () => stop(143))
