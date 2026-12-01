// Bundle the main entry for the browser and fail if node-datachannel
// is among the metafile inputs. Only the `/node` entry may import it.
import { builtinModules } from 'node:module'
import { build } from 'esbuild'

const result = await build({
    entryPoints: ['src/index.ts'],
    bundle: true,
    platform: 'browser',
    format: 'esm',
    write: false,
    metafile: true,
    // so a leak shows up in the metafile, not as a build error
    external: builtinModules.flatMap(m => [m, 'node:' + m]),
    logLevel: 'silent'
})

const inputs = Object.keys(result.metafile.inputs)
const leaked = inputs.filter(path => path.includes('node-datachannel'))

console.log('TAP version 13')
console.log(leaked.length ?
    'not ok 1 main entry bundle pulls in node-datachannel: ' +
        leaked.join(', ') :
    'ok 1 main entry bundle does not pull in node-datachannel')
console.log('\n1..1\n\n# ok')
