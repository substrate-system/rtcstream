// Build each top-level src/*.ts file as CommonJS, one output per input.
// A relative import such as `./index.js` names the ESM build, so it is
// rewritten to the CJS file built next to it (`./index.cjs`) and kept
// external, which leaves one copy of each module.
//
// Usage: node scripts/build-cjs.mjs [--minify]
import { build } from 'esbuild'
import { readdirSync } from 'node:fs'

const minify = process.argv.includes('--minify')
const ext = minify ? '.min.cjs' : '.cjs'

const entryPoints = readdirSync('src')
    .filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))
    .map(f => 'src/' + f)

/** @type {import('esbuild').Plugin} */
const siblingCjs = {
    name: 'sibling-cjs',
    setup (b) {
        b.onResolve({ filter: /^\.\/[^/]+\.js$/ }, args => ({
            path: args.path.replace(/\.js$/, ext),
            external: true
        }))
    }
}

await build({
    entryPoints,
    bundle: true,
    packages: 'external',
    platform: 'neutral',
    format: 'cjs',
    minify,
    keepNames: true,
    tsconfig: 'tsconfig.build.json',
    outdir: 'dist',
    outExtension: { '.js': ext },
    sourcemap: true,
    plugins: [siblingCjs]
})
