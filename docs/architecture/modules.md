# Modules

Sources: [`package.json`](../../package.json) (`exports`, `scripts`,
dependencies), [`src/index.ts`](../../src/index.ts),
[`tsconfig.build.json`](../../tsconfig.build.json),
[spec](../../.scratch/rtcstream/spec.md).

## Subpath mapping

The `exports` map turns each top-level `src/*.ts` file into a package
subpath. `src/foo.ts` builds to `dist/foo.js` (ESM) and `dist/foo.cjs`
(CJS), and is imported as `<package>/foo`. The build globs `src/*.ts`, so
files in nested directories under `src/` are not entry points.

`package.json` has no `name` field yet. The planned name is
`@substrate-system/rtcstream` (ticket 01).

## Entry points

| Subpath | Source | Exports | Runtime imports | Status |
|---------|--------|---------|-----------------|--------|
| `.` | `src/index.ts` | Template placeholder `example()` | `@substrate-system/debug` | present (removed by ticket 01) |
| `.` | `src/index.ts` | `fromDataChannel`, `connect`, public result and option types | none | planned (tickets 01, 02) |
| `/signaling` | `src/signaling.ts` | Signal message types, `pair` | none | planned (ticket 02) |
| `/signaling` | `src/signaling.ts` | `fromMessagePort`, `fromCallbacks` | none | planned (ticket 07) |
| `/signaling` | `src/signaling.ts` | `fromWebSocket` | none | planned (ticket 08) |
| `/broadcast-channel` | `src/broadcast-channel.ts` | `fromBroadcastChannel`, for tests and same-profile experiments | none | present (moved out of `/signaling`) |
| `/util` | `src/util.ts` | `chunk` | none | planned (ticket 06) |
| `/node` | `src/node.ts` | `connect` pre-wired with `node-datachannel`, re-exported `fromDataChannel` | `node-datachannel` | planned (ticket 02) |

## Dependency boundaries

These boundaries come from
[ADR-002](../adr/ADR-002-zero-deps-injected-peer-connection.md):

- `.`, `/signaling`, and `/util` import no runtime dependency.
- Only `/node` imports `node-datachannel`, declared as an optional
  peerDependency.
- No other `src` module imports `/broadcast-channel`, so `.` and
  `/signaling` never pull it into a bundle. `test/bundle.mjs` checks
  this.
- Demo and test packages are devDependencies.

The current `package.json` differs in two places:

- `@substrate-system/stream` is listed under `dependencies`. It is
  demo-only and should move to devDependencies.
- `src/index.ts` imports `@substrate-system/debug`, which is a
  devDependency. The ESM and CJS builds do not bundle it, so `dist`
  would import a package that consumers do not install. Ticket 01
  removes this import.

## Build outputs

`npm run build` empties `dist/` and writes, for each `src/*.ts`:

| Output | Script | Bundled | Notes |
|--------|--------|---------|-------|
| `*.cjs` | `build-cjs` | no | Source map |
| `*.js` | `build-esm` | no | Source map, `meta.json` metafile |
| `*.d.ts` | `build-esm` (`tsc --emitDeclarationOnly`) | n/a | Declaration maps |
| `*.min.js` | `build-esm:min` | yes | Minified ESM |
| `*.min.cjs` | `build-cjs:min` | no | Minified CJS |

`build-esm:min` passes `--bundle`. A bundled `node.min.js` would try to
inline `node-datachannel` unless it is marked external.

Only `dist/` is published (`files` in `package.json`).
