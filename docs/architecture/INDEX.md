# Architecture Inventory

Current facts about what exists in this repository, where it lives, who
owns it, and its operational contract. Rationale lives in
[ADRs](../adr/INDEX.md). Canonical terms live in the
[glossary](../GLOSSARY.md). Public API detail lives in TSDoc comments on
the exported types and in the README.

## Implementation status

As of 2026-11-30, `src/` still holds the package template's placeholder.
The library is specified in
[`.scratch/rtcstream/spec.md`](../../.scratch/rtcstream/spec.md) and
split into tickets under
[`.scratch/rtcstream/issues/`](../../.scratch/rtcstream/issues/).

Inventory rows mark each item as **present** or **planned (ticket NN)**.
When a ticket lands, change its rows to present and remove facts that
no longer hold.

## Categories

| Category | File | Covers |
|----------|------|--------|
| Modules | [modules.md](modules.md) | Package subpaths, source files, exports, dependency boundaries, build outputs |
| Runtime state | [runtime-state.md](runtime-state.md) | Per-connection resources, ownership, buffers and their defaults, persistence and security |
| Build and test | [build-and-test.md](build-and-test.md) | npm scripts, test harness, demo build, CI workflows, release |

## Where other facts go

- Decisions and their rationale: [`docs/adr/`](../adr/INDEX.md).
- Definitions: [`docs/GLOSSARY.md`](../GLOSSARY.md).
- Agent workflow (issue tracker, triage labels, domain docs):
  [`docs/agents/`](../agents/).
- Usage and install instructions: [`README.md`](../../README.md).
