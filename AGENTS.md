# Telemachus

Enforced Workflows for AI Workspaces. Start with [README.md](README.md), then [GLOSSARY.md](GLOSSARY.md): use its terms in code, comments, UI text and docs, and avoid the words it says to avoid.

## Keep the README current

README.md is the first thing a new user reads: a short summary, how to try the demo, and how to use Telemachus on a real Workspace. Update it in the same change whenever you alter something it describes:

- how to build or start Telemachus, or a command, script, `Makefile` target, port or environment variable (`PORT`, `TELEMACHUS_NO_OPEN`, the `LANGFUSE_*` keys);
- the Providers a Step can use, the keys or logins each needs, or whether a Provider is optional;
- where Workflows, worktrees or Run branches are stored, or what a Workspace needs before a Run;
- the demo: its Workflow, its requirements, or how it starts (and `demo/README.md` with it);
- the Node version, or other requirements.

Keep it short. Detail belongs in `docs/` or the ADRs, linked from the README. Check each command and path you write by running it or reading the code, and say plainly what is not verified.

## Keep the Guide's know-how current

[`guide-know-how.md`](src/engine/shipped/guide-know-how.md) is all the Guide knows about the editor. Update it in the same change whenever you add, rename, move or remove anything in Builder mode, or change a Workflow setting or what it does.

- Bold marks an on-screen label, exactly as shown, and nothing else. `test/ui/guide-know-how.test.ts` renders Builder mode and fails on a bold name that isn't in its section's part of the screen. A new `##` section is added to the test's `SECTIONS`.
- The test checks names only, and says nothing about a control you added or about behaviour: read the prose against your change.

## Working here

- `npm run check` (lint, typecheck, tests, build) must pass. `npm run test:e2e` for UI changes. Run them once, when the change is finished, not after each edit or commit.
- While working, run only the test files for what you changed: `npx vitest run <file>`. Don't rerun a suite that passed if nothing has changed since.
- The commit hook runs no tests; the push hook runs `npm run test:fast`, everything but the slow Benchmark tests (`npm run test:benchmarks`). A new test file that runs Measurements belongs in the `benchmarks` project of `vitest.config.ts`.
- Work is tracked as tickets in `.scratch/<feature>/issues/`, each with a `Status:`. Close a ticket by setting it to `resolved` and ticking its criteria. When every ticket of a feature is resolved, delete the whole `.scratch/<feature>/` folder, spec included, in the same change that resolves the last one; git history keeps it. Lasting decisions belong in an ADR or `docs/`, not `.scratch`.
- Record decisions that are hard to reverse as an ADR in `docs/adr/`.
- The opt-in smoke tests (`TELEMACHUS_CLAUDE_SMOKE`, `TELEMACHUS_COPILOT_SMOKE`) use the user's own subscriptions. Don't run them without being asked.
- Telemachus never merges or pushes the user's branches. Keep it that way. It merges only branches of its own, in two places. It merges a Run's `telemachus/run-<id>-path-<n>` branches into that Run's `telemachus/run-<id>` ([ADR 0025](docs/adr/0025-a-parallel-path-works-in-its-own-worktree.md)). And there is its `telemachus/benchmarks` branch: it merges diverged copies of it, and pushes it only when the Designer clicks Share ([ADR 0019](docs/adr/0019-benchmark-cases-are-frozen-reference-runs.md)). Don't widen either.
