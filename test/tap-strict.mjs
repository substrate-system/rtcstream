// Read TAP output on stdin, echo it, and exit non-zero unless the run
// reached tapzero's final `# ok` with no failures. tapout treats a run
// that stalls and auto-finishes as a pass, and Node exits 0 when a
// stalled test leaves nothing on the event loop, so check the output.
import { createInterface } from 'node:readline'

let failed = false
let ok = false
const lines = createInterface({ input: process.stdin })

lines.on('line', line => {
    console.log(line)
    if (line.startsWith('not ok')) failed = true
    if (line.trim() === '# ok') ok = true
})

lines.on('close', () => {
    if (failed || !ok) {
        console.error('# tap-strict: the run did not finish cleanly')
        process.exit(1)
    }
})
