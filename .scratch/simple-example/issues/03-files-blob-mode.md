# 03: `rtcstream/files`: send a file and receive it as a `Blob`

**What to build:** a developer sends a `Blob` or `File` over a
connection with one call that takes the connection's writer, and gets
send progress and cancellation. On the other side, one pass over
`conn.readable.pipeThrough(receiveFiles())` yields the app's own
messages unchanged plus file events: a new file, its progress, the
finished `Blob`, or an error when the file will not finish. A size
limit protects the receiver.

**Blocked by:** None (can start immediately)
**Touches:** new `src/files.ts` (exports `sendFile`, `receiveFiles`,
and their option and event types), `src/util.ts` (`chunk()`, read
only), new `test/files.ts`, `test/index.ts` (import above `all done`),
`test/cjs.cjs` (a line for the `/files` subpath), `README.md` (new
`rtcstream/files` section), `docs/GLOSSARY.md` ("File transfer", "File
event")

**Status:** ready-for-agent

Notes:

- Spec: `.scratch/simple-example/spec.md`, "`rtcstream/files`" and its
  "Wire format", with the "Files" bullets in Testing Decisions. This
  ticket is blob mode only. Stream mode is ticket 04, but shape the
  event and option types so `mode: 'stream'` can be added without
  breaking them.
- No runtime dependencies (ADR-002), no import of `node-datachannel`,
  and no import of `src/broadcast-channel.ts`. The `./*` export in
  `package.json` already publishes `src/files.ts` as `/files`.
- `sendFile(writer, blob, {name, onProgress, signal})`: start control
  message, binary frames, end control message. Await each write, so
  the connection's backpressure paces it. On abort, stop reading the
  file, write an abort control message on a best-effort basis, and
  reject with `signal.reason`. Transfer ids are unique per writer.
- `receiveFiles({mode: 'blob', maxFileSize})` returns a
  `TransformStream`. Messages that are not file traffic pass through
  in order. Events carry the transfer id: `file` (name, size, MIME
  type), `progress` (bytes so far), `complete` (the `Blob`, typed from
  the start message), and `error` (a reason).
- `error` cases: a declared size over `maxFileSize`; received bytes
  over the declared size or `maxFileSize` (later frames are dropped and
  do not pass through); an abort control message; the input ending with
  the file unfinished. Frames for an unknown id are dropped.
- Frames are at most 16 KiB in total: marker, 4-byte big-endian id,
  chunk bytes. Control messages are namespaced JSON strings. The
  README documents that app binary starting with the marker and an
  in-flight id would be read as a frame.
- Most tests run without WebRTC: `sendFile` writes into an in-memory
  `TransformStream` whose readable is piped through `receiveFiles()`.
  Use a seeded PRNG for file contents (prior art: `test/chunk.ts`).
  Test the public surface only. The one exception is building an app
  message by hand to check that it passes through.

- [ ] Files of 0 bytes, 1 byte, exactly one frame, one frame plus one
      byte, and many frames arrive byte-for-byte as a `Blob` with the
      sent MIME type and name
- [ ] The last `progress` event and the last `onProgress` call both
      equal the file size
- [ ] Two files sent at once through one writer both arrive intact
- [ ] Chat strings, app JSON and unmarked binary written between file
      traffic come out unchanged and in order
- [ ] A start message declaring a size over `maxFileSize` gives
      `error` for that file and no `complete`
- [ ] A file whose bytes go over the declared size gives `error`, and
      its extra frames do not pass through
- [ ] Aborting through `signal` makes `sendFile` reject with the
      signal's reason, and the receiver emits `error` for that file
- [ ] An input that ends mid-file emits `error` for the unfinished file
- [ ] A file and a chat string sent over a real `connect()` pair both
      arrive intact
- [ ] `test/cjs.cjs` loads the `/files` CJS entry, and the README
      documents every export with an example that type-checks
