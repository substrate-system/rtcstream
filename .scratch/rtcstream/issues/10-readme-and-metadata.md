# 10: README and package metadata rewrite

**What to build:** A reader of the README can install the library,
connect two peers, choose a signaling adapter, run it in Node, and find
the demo. Replace the template README with sections for install, API
(`fromDataChannel`, `connect`, result shape, options, message and
lifecycle semantics), signaling adapters, `/util` `chunk`, Node usage
(the `/node` entry and injecting another implementation such as
`werift`), and a link to the demo with the two-tabs-per-room note.
Remove any remaining template-only placeholders in the repo.

Follow the docs conventions: no em dashes (use `--`), no arrow glyphs
(use `->`). Do not write tests for this ticket; the criteria are checked
by review.

**Blocked by:** 05, 08, 09
**Touches:** `README.md`; `package.json` (description, keywords,
repository fields); any leftover template files.

**Status:** ready-for-agent

- [ ] Every public export (`fromDataChannel`, `connect`, the
      `/signaling` adapters and `pair`, `chunk`, the `/node` entry) is
      documented with a working usage example.
- [ ] Code examples in the README match the shipped signatures
      (checked by review against `src/`).
- [ ] The README states that a demo room holds two tabs and links to
      the GitHub Pages demo.
- [ ] No template placeholder text or names remain in the README or
      `package.json`.
