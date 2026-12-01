# Build and test

Sources: [`package.json`](../../package.json),
[`vite.config.js`](../../vite.config.js),
[`.github/workflows/nodejs.yml`](../../.github/workflows/nodejs.yml),
[`test/index.ts`](../../test/index.ts),
[ADR-008](../adr/ADR-008-real-peer-testing.md).

## npm scripts

| Script | Does | Status |
|--------|------|--------|
| `build` | Empties `dist/`, runs the four esbuild passes and `tsc` declarations. See [modules.md](modules.md#build-outputs). | present |
| `lint` | ESLint over `**/*.{ts,js}` with `newneostandard` | present |
| `test` | `build`, then bundles `test/index.ts` with esbuild and pipes it into tapout (headless browser) | present |
| `start` | Vite dev server for `example/` on port 8888 | present |
| `build-example` | Vite build of `example/` into `public/` with `--base="/repo-name"` | present. The base path is a template placeholder (fixed by ticket 09). |
| `toc` | Regenerates the README table of contents | present |

## Test harness

Today `test/index.ts` holds one placeholder tapzero test that runs in
the browser through tapout.

The planned harness ([ADR-008](../adr/ADR-008-real-peer-testing.md)):

| Runner | Runtime | Peer implementation | Status |
|--------|---------|---------------------|--------|
| Shared suite through tapout | Chromium, Firefox (CI), WebKit (local) | Browser `RTCPeerConnection` | planned (ticket 01) |
| Shared suite bundled for Node | Node | `node-datachannel` through `/node` | planned (tickets 01, 02) |
| Cross-runtime runner with a `ws` relay | Node and browser | Both | planned (ticket 08) |

## Demo

[`example/`](../../example/) is a Preact + htm app built by Vite, as
configured in `vite.config.js`. Static files come from `_public/`, and
the output goes to `public/` (gitignored). Today it renders the template
placeholder. The two-tab chat and file-transfer demo is planned
(ticket 09).

## CI workflows

| Workflow | Trigger | Does |
|----------|---------|------|
| `nodejs.yml` | Every push | Node 22 on Ubuntu 22.04: install, build, lint, then `npm test` under `xvfb-run`. 5 minute timeout. |
| `check-workflows.yaml` | Push to `main`, every PR | Lints workflows with zizmor |
| `gh-pages.yml` | Push to `main`, manual | `build-example` and deploys `public/` to GitHub Pages |
| `auto-dependabot.yml` | Dependabot PRs to `main` | Runs tests and merges on success |

The repository builds no API reference site. GitHub Pages serves only
the demo.

## Release

`npm version` runs lint (`preversion`), regenerates the README TOC and
`CHANGELOG.md` (`version`), and then pushes tags and publishes
(`postversion`). `prepublishOnly` runs `build`.
