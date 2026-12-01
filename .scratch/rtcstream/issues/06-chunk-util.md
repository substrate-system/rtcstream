# 06: `chunk(size)` in `/util`

**What to build:** A `TransformStream` helper so a caller can pipe
`file.stream()` straight into the writable. `chunk(size)` splits each
binary chunk into pieces of at most `size` bytes. Strings and chunks no
larger than `size` pass through unchanged. Reassembly is the caller's
job.

**Blocked by:** 01
**Touches:** new `src/util.ts` (`chunk`); `test/index.ts` (or a test
module it imports).

**Status:** ready-for-agent

- [ ] Property check over many random inputs and sizes: concatenating
      all output bytes equals concatenating all input bytes.
- [ ] Property check: no output piece is larger than `size` bytes.
- [ ] A string chunk passes through as the same string.
- [ ] A binary chunk of at most `size` bytes passes through as one
      piece with the same bytes.
- [ ] Runs in both the browser and Node suites.
