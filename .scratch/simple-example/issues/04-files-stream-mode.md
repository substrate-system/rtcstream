# 04: `rtcstream/files`: stream mode

**What to build:** a developer handling large files passes
`mode: 'stream'` to `receiveFiles()` and gets each incoming file as a
`ReadableStream<Uint8Array>` of its bytes instead of a `Blob`, so the
file never has to fit in memory.

**Blocked by:** 03
**Touches:** `src/files.ts` (`receiveFiles`, its option and event
types), `test/files.ts`, `README.md` (`rtcstream/files` section)

**Status:** ready-for-agent

Notes:

- Spec: `.scratch/simple-example/spec.md`, "Receiving".
- In stream mode the `file` event also carries the file's
  `ReadableStream<Uint8Array>`. At the end message the stream closes,
  and `complete` carries no `Blob`. On `error` the stream errors too.
- When the input errors, the error propagates as with any
  `pipeThrough`, and every unfinished file's stream errors as well.
- The transform honours each file stream's backpressure: if the app
  does not read a file's stream, the connection's whole readable
  stalls, chat included. Document this head-of-line blocking in the
  README.
- Blob mode stays the default, and its behaviour does not change.

- [ ] In stream mode, a multi-frame file's stream yields the sent bytes
      byte-for-byte and then closes, and `complete` follows
- [ ] When the transfer fails (abort through `signal`, or the input
      ending mid-file), the file's stream errors and `error` is emitted
- [ ] When the input errors mid-file, the output errors and the file's
      stream errors
- [ ] Until the app reads the file's stream, a chat string sent after
      the file's bytes is not delivered; once the stream is read, it
      is
- [ ] The README documents stream mode and the head-of-line blocking,
      with an example that type-checks
