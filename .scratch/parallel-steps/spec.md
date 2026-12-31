# Parallel Steps: fan-out and waiting Transitions

Status: needs-triage

Design for [ticket 01](issues/01-parallel-steps.md). Decision: [ADR 0024](../../docs/adr/0024-steps-run-in-parallel-in-rounds.md).

## Problem Statement

A Designer whose Workflow has two independent pieces of work, such as code and documentation, can only run them one after the other. A Step with several Transitions always picks one.

## Solution

A Designer sets a Step to fan out, so that all its Transitions are taken, and sets Transitions to wait, so that the Step where the branches meet runs once, after all of them.

    to Tickets -> Orchestrator -> TypeScript implementer ----(waits)----> external code reviewer -> PR
                        |         Documentation implementer --(waits)--------^      |
                        +----------------------------------------------------- revise

The orchestrator is an ordinary Step. It hands each implementer its brief and chooses nothing.

## User Stories

1. As a Designer, I want to set a Step to start all its next Steps, so that independent work runs at the same time.
2. As a Designer, I want each branch to get only its own Output Fields, so that each Step reads only its brief.
3. As a Designer, I want to say on a Transition that its target waits, so that a reviewer runs once, on all the work.
4. As a Designer, I want a Transition that doesn't wait, so that a Step can react to whichever branch ends first.
5. As a Designer, I want a loop to send work back through the fan-out, so that rework runs in parallel too.
6. As a Designer, I want to be told when a Step would probably run twice by mistake, so that I can set its Transitions to wait.
7. As a Designer, I want to be told when a fan-out can't work, before a Run starts.
8. As a Designer, I want the canvas to show which Steps fan out and which Transitions wait.
9. As an Operator, I want to see every Step in progress, so that I know what the Run is doing.
10. As an Operator, I want to answer approvals and Operator Questions from parallel Steps one at a time, each naming its Step.
11. As an Operator, I want a paused Run with parallel Steps to resume after a restart without running finished Steps again.
12. As an Operator, I want cancelling a Run to stop every Step in progress.
13. As a Designer, I want each parallel Step measured on its own, and the Run's wall time shown correctly.

## Implementation Decisions

### Workflow file

- A Step gains `fansOut` (default false). A Transition gains `waits` (default false). Existing Workflows behave as before.

        steps:
          - { id: orchestrate, fansOut: true }
        transitions:
          - { from: orchestrate, to: code, handsOn: [code_brief] }
          - { from: orchestrate, to: docs, handsOn: [docs_brief] }
          - { from: code, to: review, waits: true }
          - { from: docs, to: review, waits: true }

- A Step either decides (one Transition) or fans out (all of them). It can't do both.
- A fan-out Step needs no `decidedBy`, and its Transitions have no `when`.
- `handsOn` applies to a fan-out as to a branch. Every field a Transition names must be filled in.

### Rounds

- A round is the set of Steps that run at the same time. A Step is in a round at most once.
- A retry after a rejected Output, or a resume, puts that Step alone back into the next round. Its finished siblings don't run again.
- At the end of a round, the due Steps are the targets of the Transitions taken, plus the Steps being retried, plus the Steps held earlier.
- A due Step reached over a waiting Transition is held if another due Step, held or not, can lead to it by a path that doesn't pass through it first.
- If every due Step would be held, all of them start. This happens only when waiting Steps sit in one loop.
- The Run ends when no Step is due. A branch that reaches a Step with no Transitions just ends.
- A held Step counts one Visit, however many Transitions reached it.
- LangGraph runs the rounds. A scheduling node between rounds applies the rules above, so one checkpoint covers the held Steps.

### Validation

Problems, which stop a Run:

- a fan-out Step with fewer than two Transitions, or with `when` on one;
- two Steps of one Context Bound that can be in the same round, since they would share one context.

Warnings:

- a Step reached from two branches of one fan-out with a Transition that doesn't wait: it may run twice;
- two Steps that can be in the same round and may both write files or use the shell.

"Can be in the same round" means reachable from different Transitions of one fan-out, neither of them only through the other. This overestimates, which is safe.

### Pauses, failure, cancel

- A Run can wait on several pauses. The Run record and Run state hold a list, and each approval or resume names its Step.
- The other Steps of the round finish before the Run shows as paused. Nothing further starts until the pause is answered.
- A Guard on a Transition out of a fan-out Step is asked before any target starts. A rejection retries the source and starts none of them.
- When a Step fails the Run, the other Steps are aborted. The engine waits for them to stop and measures them before it records the failure.

### State that assumes one Step

- The interpreter's "previous Step", "next Step", limit and exhausted values become values per Step.
- Run state must match events to a Visit by Step, not take the latest Visit.
- The Run timeline must show Visits that overlap. Check the Run's time breakdown, which adds up Visit times.

### One worktree

- Steps in a round share the worktree. Telemachus doesn't lock files, and path limits don't bind the shell tool.
- Instructions of parallel Steps must give each its own files, say to commit only those paths, and allow only one of them to install dependencies or build.
- A commit that fails because the other Step holds git's index lock is the Step's to try again.

### Documentation

Change in the same pull request: the Glossary (Step, Transition, and new terms **Fan-out**, **Round**, **waiting Transition**), the Guide's know-how, the README's description, and the line in the v1 spec that leaves parallel Steps out.

### Matt Flow afterwards

The reviewer's verdict becomes `revise` or `approved`. `revise` goes back to the orchestrator, which briefs both implementers. One with nothing to do says so. This costs a Visit of an idle implementer, and keeps a deciding Step from having to start two Steps.

## Testing Decisions

Test what a Run does, through the seams that exist:

- engine Runs with a scripted model: which Steps ran, in which round, with which upstream Outputs, including uneven branches, a loop back to the fan-out, a pause in one branch and then a restart, two pauses at once, a failure and a cancel;
- validation: each new problem and warning;
- Run state: the same state from interleaved events;
- one browser test: a fan-out drawn in Builder mode, then run.

The scripted model must be able to delay one Step, so that tests don't depend on timing luck.

## Out of Scope

- A deciding Step that takes more than one Transition.
- A worktree per branch.
- Starting a Step before its round.
- Fan-out over a list, with one Step per item.
- A limit on Visits ([visit-limit](../visit-limit/issues/01-visit-limit.md)).

## Further Notes

Seen with LangGraph 1.7.8 in a throwaway test: two interrupts in one round are reported together and can be resumed one at a time by id; a node that throws rejects the whole call and aborts its sibling's signal; plain edges run a join once per arrival.

Not tried: resuming those interrupts from the SQLite checkpointer after a restart, and two Claude Code or Copilot sessions running at once. Try both first.
