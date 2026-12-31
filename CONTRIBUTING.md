# Contributing

Start with the [README](README.md), then the [glossary](GLOSSARY.md). Use its terms in code, UI text and docs. [AGENTS.md](AGENTS.md) holds the rules for working here, and they apply to people too.

- `npm install`, then `npm run check` (lint, typecheck, tests, build) must pass once your change is finished. A commit runs only formatting, lint and typecheck; a push runs `npm run test:fast`, which leaves out the slow Benchmark tests (`npm run test:benchmarks`); CI runs everything. Run `npm run test:e2e` for UI changes, and `npm run smoke:packed` if you change what is packaged or how the CLI starts.
- `npm run dev` starts Telemachus from source on the current folder.
- Open work is tracked as tickets in [`.scratch`](.scratch). Decisions that are hard to reverse are recorded in [`docs/adr`](docs/adr).
- Add a line under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) for anything a user would notice.
- Telemachus never merges or pushes the user's branches. Keep it that way. Of a Run's branches it merges only `telemachus/run-<id>-path-<n>` into `telemachus/run-<id>`.

Report security problems privately, as [SECURITY.md](SECURITY.md) says.
