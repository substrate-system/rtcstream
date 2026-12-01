# 09: Two-tab chat and file-transfer demo

**What to build:** Someone evaluating the library opens the demo in two
tabs and chats and sends files between them without running a server.

- Signaling over `BroadcastChannel`. The channel name, taken from the
  URL hash or a default, is the room. A room holds two tabs, and the UI
  copy says so.
- `polite` is omitted, so the nonce tie-break is used.
- Chat: text messages are encoded as JSON.
- File transfer: `file.stream()` -> `chunk(...)` -> framed binary
  messages -> writable. On receive, `S(readable).map(decode).filter(...)`
  (from `@substrate-system/stream`) reassembles the chunks and offers a
  download link.
- Built with the existing Preact + htm + Vite setup, with state in
  `@preact/signals` (use `batch` for sequential signal writes).
- Fix the template's placeholder `--base="/repo-name"` in the
  `build-example` script to the repo name for GitHub Pages.

**Blocked by:** 03, 04, 06, 07
**Touches:** `example/index.ts`, `example/index.html`, example CSS;
`package.json` (`build-example` base path, `@preact/signals` if not
present).

**Status:** ready-for-agent

- [x] Opening the demo in two tabs with the same hash connects them,
      with no `polite` configured.
- [x] A chat message typed in one tab appears in the other.
- [x] A file picked in one tab arrives in the other as a download link
      whose bytes match the original (verify with a multi-megabyte
      file).
- [x] Tabs with different hashes do not connect to each other.
- [x] `npm run build-example` produces a build whose asset URLs are
      rooted at the repo-name base path.
