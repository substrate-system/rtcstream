// `npm start`: run the relay (`wrangler dev`) and the demo (Vite)
// together. When either exits, or this process gets SIGINT or SIGTERM,
// stop both.
import { spawn } from 'node:child_process'

const RELAY_PORT = process.env.RELAY_PORT || '8787'
// the binaries themselves, not `npx`, so a signal reaches them directly
const bin = name => new URL(`../node_modules/.bin/${name}`, import.meta.url)
    .pathname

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
}
process.on('SIGINT', () => stop(130))
process.on('SIGTERM', () => stop(143))
