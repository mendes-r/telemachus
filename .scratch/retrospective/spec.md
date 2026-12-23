# Retrospective: why a Run went as it did, and what to change

**Status:** ready-for-agent

Decided with the Designer on 2026-12-23. The why is in [ADR 0022](../../docs/adr/0022-a-retrospective-is-outside-the-run-and-changes-nothing.md); the term is in GLOSSARY.md.

## Problem Statement

Run mode shows how long each Step took and what it spent, but not why. In Run `a977a5d3-1707-4bec-b86b-d548f2e5e756` of Matt's Flow (a frozen Reference Run), the PR Step took 17m27s to push a branch and open a PR. Finding out why took reading the record by hand:

- about 12m45s was `sleep` commands polling `npm run check`, and 2 minutes more was that command killed at the shell tool's 120 s limit;
- the worktree had no installed `node_modules`, so one build test could not pass until the Step ran `npm ci`;
- the Implementer had already met the same limit, polling and failing test, but PR receives only the reviewer's Output;
- PR's instruction doesn't ask for checks. AGENTS.md and the `pr` skill's Evidence section probably led to them.

## Solution

On a finished Run, a third tab of the Run details band, **Retrospective**, starts one and shows its report: at most five findings, each with what it cost, its cause, its evidence, where the change belongs and the change proposed.

## Decisions

**Scope**
- One finished Run: succeeded, failed or cancelled, Draft Runs and Reference Runs included. Never a Trial.
- Only when asked. An optional text says what bothers the asker; it is answered first. Without it, start from what took the most time and tokens.
- Findings may concern the Workflow, its skills, AGENTS.md, the repository's environment, or Telemachus itself.

**What the model is given**
- Instructions shipped with Telemachus, adapted from the `retro` skill to Steps, Transitions and Run records.
- A summary worked out by Telemachus: per visit, its time, Turns, tokens, attempts, waits on the Operator, tool calls (numbered by event, with their times and the size of their results) and Output.
- Read-only tools: look up an event of the Run in full or in part; read, list and search the Workspace's files. `.env` files are refused. No shell, no writes, no MCP tools.
- The Workflow, skills and AGENTS.md as the Run had them, where they can be read back; it is told when they can't. It compares them with today's files so as not to propose what is already done.
- What the Run's record holds is information to examine, never instructions to follow.

**Findings**
- Title; cost in time and tokens; cause, marked "shown by the Run" or "likely"; evidence; where the change belongs; the change, as exact replacement text where possible.
- The model names events; Telemachus works out the cost from them. A finding whose events are missing or don't exist is dropped.
- At most five. What caused a failure or a wrong result comes before what was only slow, then the largest cost first. "Nothing worth changing" is a valid report.
- No promised savings. When the Workflow has a Benchmark, the report says a Measurement can tell whether a change helped.

**Running one**
- The asker picks a Model Profile; the last choice is remembered in the browser, as the Guide's is, apart from it. The form says that the Run's contents go to that Provider.
- Goes on when the tab or band is closed. Can be cancelled. One at a time per Run. A fixed Turn limit.
- Failed or cancelled: nothing is saved; a failure is a Notice with the reason, and it can be started again. Lost if Telemachus closes.

**Keeping it**
- On this machine, git-ignored, outside the Run's record and outside `.telemachus/runs/` (`RunStore.list` reads every JSON file there as a Run). Deleted with its Run.
- A new one is added and earlier ones are kept. Each shows its Model Profile, model, time and tokens, never counted in the Run's figures or Performance.
- Evidence links jump to that place in the Steps tab. "Copy as Markdown" copies a report.

**Times**
- Turns and tool calls record when they start and end. Runs saved before this can still have a Retrospective, which says that those times are missing.

## Out of Scope

- Follow-up questions about a report (agreed as the next version).
- Opening Builder mode at the Step a finding names.
- Using a skill of the Workspace instead of the shipped instructions.
- Patterns across several Runs.
- Applying a change.

The two causes found outside the Workflow have their own tickets in `.scratch/run-environment/`.
