// Bundle the production entries for the browser and fail if a module
// they must not import is among the metafile inputs. Only the `/node`
// entry may import node-datachannel, and no production entry may
// import the test-only `BroadcastChannel` adapter.
import { builtinModules } from 'node:module'
import { build } from 'esbuild'

const entries = [
    'src/index.ts',
    'src/signaling.ts',
    'src/relay/index.ts',
    'src/relay/cloudflare.ts'
]
const forbidden = [
    ['node-datachannel', path => path.includes('node-datachannel')],
    ['the BroadcastChannel module', path => {
        return path.endsWith('src/broadcast-channel.ts')
    }]
]
// The generic relay runs in any page, so it must not carry the
// platform relay with it.
const forbiddenIn = {
    'src/relay/index.ts': [
        ['the Cloudflare relay', path => {
            return path.endsWith('src/relay/cloudflare.ts')
        }]
    ]
}

async function inputs (entry) {
    const result = await build({
        entryPoints: [entry],
        bundle: true,
        platform: 'browser',
        format: 'esm',
        write: false,
        metafile: true,
        // so a leak shows up in the metafile, not as a build error
        external: builtinModules.flatMap(m => [m, 'node:' + m]),
        logLevel: 'silent'
    })
    return Object.keys(result.metafile.inputs)
}

console.log('TAP version 13')
let n = 0
for (const entry of entries) {
    const paths = await inputs(entry)
    const checks = [...forbidden, ...forbiddenIn[entry] ?? []]
    for (const [name, matches] of checks) {
        const leaked = paths.filter(matches)
        n++
        console.log(leaked.length ?
            `not ok ${n} ${entry} bundle pulls in ${name}: ` +
                leaked.join(', ') :
            `ok ${n} ${entry} bundle does not pull in ${name}`)
    }
}
console.log(`\n1..${n}\n`)
console.log('# ok')
