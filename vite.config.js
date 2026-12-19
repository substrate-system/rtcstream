import { defineConfig, loadEnv } from 'vite'
import preact from '@preact/preset-vite'
import browserslist from 'browserslist'
import { browserslistToTargets } from 'lightningcss'

// https://vitejs.dev/config/
export default defineConfig(({ command, mode }) => {
    // A staging or production build is the public demo. Without the
    // deployed relay's URL it would fall back to the local Wrangler
    // address, which no visitor can reach, so refuse to build.
    const env = loadEnv(mode, process.cwd(), 'VITE_')
    if (command === 'build' && mode !== 'development' &&
        !env.VITE_RELAY_URL) {
        throw new Error('VITE_RELAY_URL must be set for a ' + mode +
            ' build (the deployed relay, `npm run deploy:example-server`)')
    }

    return config
})

const config = {
    define: {
        global: 'globalThis'
    },
    root: 'example/client',
    plugins: [
        preact({
            devtoolsInProd: false,
            prefreshEnabled: true,
            babel: {
                sourceMaps: 'both'
            }
        })
    ],
    // https://github.com/vitejs/vite/issues/8644#issuecomment-1159308803
    esbuild: {
        logOverride: { 'this-is-undefined-in-esm': 'silent' }
    },
    publicDir: '_public',
    css: {
        transformer: 'lightningcss',
        lightningcss: {
            targets: browserslistToTargets(browserslist('>= 0.25%')),
        },
    },
    server: {
        port: 8888,
        host: true,
        open: true,
    },
    build: {
        minify: false,
        cssMinify: 'lightningcss',
        outDir: '../../public',
        emptyOutDir: true,
        sourcemap: 'inline'
    }
}
