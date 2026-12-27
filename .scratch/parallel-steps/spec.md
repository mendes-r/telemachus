# Parallel Paths

**Status:** ready-for-agent

Decisions and why: [ADR 0024](../../docs/adr/0024-parallel-paths-start-at-one-step-and-meet-at-one-step.md) (starting and joining) and [ADR 0025](../../docs/adr/0025-a-parallel-path-works-in-its-own-worktree.md) (worktrees and merging). Words: **Parallel Path** and **Joining Step** in the [glossary](../../GLOSSARY.md). Below, the *starting Step* is the one whose Transitions start the paths.

## Problem

A Run works on one Step at a time. Independent work, such as a security review and a style review of the same change, takes as long as its parts added up.

## Solution

A Step can start several Parallel Paths, all of them or those its Output picks. They run at the same time, each at its own pace, and meet at one Joining Step.

## The Workflow file

```yaml
steps:
  - id: triage
    output:
      fields:
        - { name: reviews, type: choices, options: [security, style] }
        - { name: security_brief, type: text, required: false }
        - { name: style_brief, type: text, required: false }
    decidedBy: reviews
transitions:
  - { from: triage, to: security, when: [security], handsOn: [security_brief] }
  - { from: triage, to: style, when: [style], handsOn: [style_brief] }
  - { from: security, to: report }
  - { from: style, to: report }
```

- `choices` is a new Output Field type: a list of one or more of its `options`, none twice. It can decide when it is required. It is not offered for the fields of a list's items.
- `decidedBy` absent on a Step with several Transitions means that all are taken. `when` is then kept and ignored.
- A value of a `choice` or `yes-no` field may take several Transitions. Every value still takes at least one.
- `handsOn` works on every Transition of a Step that has several, whether or not a field decides.

## Validation

*Taken together* means: all Transitions of a Step with no deciding field; those of one value of a `choice` or `yes-no` field; all Transitions of a Step decided by a `choices` field. When two or more can be taken together, each begins a Parallel Path, and:

1. Every way out of every path leads to the same Joining Step. No path ends the Run.
2. No Step is in two paths, and a path is entered only through its first Step, from the starting Step.
3. The starting Step has no Transition to the Joining Step.
4. No Step in a path starts paths of its own.
5. A Context Bound lies wholly in one path or wholly outside them all.
6. When two or more paths could change files (file writing, shell or MCP tools), the Joining Step may write files.

A loop around the whole parallel part is allowed. So is a loop from a later Step back to the Joining Step: that is an ordinary Visit, which waits for nothing and receives the same paths' Outputs.

A `decidedBy` that names a missing or unsuitable field stays an error; it never falls back to "all".

## Running

- The paths progress independently.
- The Joining Step waits for the paths started this time, and receives Outputs from those only.
- If any Transition being taken from the starting Step carries an approval Guard, one approval covers the whole Output and names every Step it leads to. Nothing starts before it.
- An approval inside a path, or on its way into the Joining Step, holds only that path.
- A path that waits (approval, limit, out of attempts) leaves the others running. The Operator may decide at once; the decision takes effect when no other path is running. The Run's status is paused only when every path has arrived or waits.
- A Step waiting on an Operator Question still counts as running, so it also holds back a decision made for another path. The panel shows both.
- When a Step fails the Run, Steps in other paths are stopped at once. They are shown as stopped, not failed, and measured for their time.

## Files

- A path that could change files gets the worktree `.telemachus/worktrees/run-<id>-path-<n>` on the branch `telemachus/run-<id>-path-<n>`. Git can't hold `telemachus/run-<id>/...` beside `telemachus/run-<id>`.
- When paths start: commit the Run's work, make the worktrees, copy the files git ignores (as clones where the file system can), start each path's MCP servers.
- When all have arrived: commit each path's work, then merge them one by one in the order of their Transitions. A merge that conflicts is committed with its markers, labelled with the paths' first Steps, so the next one can follow.
- The Joining Step is told the conflicting files. A marker left in one of them is a failed attempt, like an Output that doesn't match its fields.
- Merged branches and worktrees are removed. When the Run ends before that, their work is committed and they are kept, listed in the Run's record, and removed when the Run is discarded.

## Measuring

- Each Step keeps its own working time. Tokens, cost, Turns and Visits are summed as before.
- A Run also measures **elapsed time**: the time in which at least one Step was working, waits left out. "Duration per Run" and the duration Guardrail use it. A Run recorded without it uses the sum of its Steps' times, which is nearly the same when nothing overlapped.

## Builder mode

- **Next Step** offers: start all, one value decides, or several choices decide.
- Transitions that start together carry a mark on the canvas, and the Joining Step says that it waits for all. A second Transition drawn from a Step starts as "start all", with the mark at once.

## Run mode

- The graph shows every active Step as running.
- The timeline puts Visits that overlap side by side.
- The Run panel keeps one section per Visit, and every working one is open.
- What waits on the Operator is pinned one at a time, oldest first, with "1 of 3" and a way to move between them.
- A Run that ended before joining shows each path's kept changes beside its own.

## Out of scope

Repeating a Step over a list found during a Run; paths inside paths; "the first to arrive wins"; a limit on how many run at once; preparing the Run's own worktree (`.scratch/run-environment`).

## Rollout

Until ticket 07 is done, validation refuses a Workflow that starts Parallel Paths, unless the engine is created with an option that only tests use. Ticket 07 removes the option. Until ticket 08 is done, a Measurement of such a Workflow is refused.
