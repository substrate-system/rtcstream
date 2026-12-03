# Architecture

`@substrate-system/rtcstream` turns a WebRTC data channel into a pair of
web streams. `fromDataChannel` wraps an existing channel. `connect`
negotiates a peer connection over a caller-supplied signaling stream
pair, then wraps its channel.

- Current inventory (modules, runtime state, build and test):
  [`docs/architecture/INDEX.md`](architecture/INDEX.md)
- Decisions and rationale: [`docs/adr/INDEX.md`](adr/INDEX.md)
- Vocabulary: [`docs/GLOSSARY.md`](GLOSSARY.md)
