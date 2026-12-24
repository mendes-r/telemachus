# Kept Context

**Status:** ready-for-agent

Decision: [ADR 0023](../../docs/adr/0023-a-kept-context-outlives-the-visit.md). Terms: **Kept Context**, **Context Bound**, **Visit** in the [glossary](../../GLOSSARY.md).

## Problem Statement

In a review loop, the Step that drafts starts from nothing each time the reviewer sends its work back. It gets its instruction, the Outputs handed to it and the latest feedback, but not why it wrote what it wrote, what it read, or which feedback it already dealt with. The reviewer has to copy the whole draft back for it to have anything to change.

A Context Bound around both Steps is no answer: the reviewer would then read everything the drafter thought and did, and its review would no longer be independent. The Designer has no way to say "this Step remembers its own earlier Visits", and nothing on the canvas says what a Step remembers across a loop.

## Solution

The Designer can give a Step, or a whole Context Bound, a **Kept Context**. Each new Visit then continues from the earlier ones. No other Step sees it. It is off unless turned on, and the canvas shows it as a second border around the Step or the bound.

## User Stories

1. As a Designer, I want a Step to continue from its own earlier Visits, so that it improves its work instead of starting again.
2. As a Designer, I want the reviewer to see only the drafter's Output, so that its review stays independent.
3. As a Designer, I want a Kept Context to be off by default, so that my existing Workflows run, and measure, as before.
4. As a Designer, I want a Context Bound to have a Kept Context, so that Steps that plan and draft together still know the plan when a reviewer outside the bound sends work back.
5. As a Designer, I want one setting for a whole bound, so that no Step has a private context that disagrees with the shared one.
6. As a Designer, I want to see on the canvas which Steps and bounds have a Kept Context, so that I can read a Workflow without opening its settings.
7. As a Designer, I want that sign to stay apart from selection, problems, a Run's status and a Comparison's changes, so that I never mistake one for another.
8. As a Designer using a screen reader or a pointer, I want the border explained in words, so that I don't have to know what it means.
9. As a Designer, I want a warning when a Kept Context can have no effect because no loop leads back, so that I notice, and can still save and run.
10. As a Designer, I want to be told when a Step loses its Kept Context by joining a bound, or by being left alone when a bound splits, so that nothing changes silently.
11. As a Designer, I want each piece of a split bound to keep the setting, so that a split changes no more than it must.
12. As a Designer, I want to compare a Workflow with and without a Kept Context, so that I can see whether it is worth its tokens.
13. As a Designer, I want the Review loop template and the demo to use it, so that I can see what it is for.
14. As a Designer, I want the Guide to know about it, so that it can tell me when and how to use it.
15. As an Operator, I want the Run panel to say that a Visit continues an earlier context, so that I understand what the Step knows.
16. As an Operator, I want a paused or restarted Run to go on with the Kept Context, so that waiting costs nothing.
17. As an Operator, I want a Step not to ask me again what I answered on an earlier Visit, so that I am not asked twice.

## Implementation Decisions

- A Step and a Context Bound each take an optional yes/no setting, `keepsContext`, in the Workflow file. Absent means off, and it is written only when on.
- A Step in a Context Bound may not have it: validation reports it, because only the bound decides what its Steps remember.
- The engine treats a Step that has it as the owner of a context of its own, under the same rules as a bound's (ADR 0010): Telemachus stores the transcript, a rejected attempt never enters it, a Provider's session is resumed only as an optimisation, inherited tokens are measured apart, and an API Provider whose context overflows fails the Run.
- Entering a bound from outside continues its context when it has the setting, at whichever Step the Run enters.
- A return Visit gets its instruction again, and an Output from outside the context only if it was produced since that same Step last read it. This is decided by counting Outputs, not by comparing their text: identical feedback given twice is delivered twice. Skills already loaded and unchanged, and Run Inputs, are not sent again.
- Bounds without the setting behave exactly as before, repeated Outputs included.
- The event that starts a Visit already names the Step whose context it continues; for a Step's own Kept Context that is the Step itself.
- Builder mode: one switch, "Keep context between Visits", in the settings of a Step and of a bound. For a Step in a bound, the Step's settings point to the bound instead.
- The canvas draws a second, solid, neutral line outside the Step's border, and a second line around a bound's outline, with the text "Keeps its context between Visits". It shows in Run mode too. "Starts a fresh context" is not shown on Transitions into a bound that has the setting.
- Joining a bound removes the Step's own setting and leaves the bound's alone. When a bound splits, each remaining bound keeps the setting, and a Step left alone has it off. The message about the edit says so.
- The Review loop template and the demo turn it on for `draft`, and `revise` hands back only `feedback`.

## Testing Decisions

- Tests observe what a user or a model would: what a scripted model was sent, the Run's events and measurements, the Workflow an edit returns, what a rendered screen says. None looks at graph state.
- No new seam. The engine is tested through the opened engine with scripted models and fake hosts, as the Context Bound tests are. Builder mode is tested through its pure Workflow edits and its render tests, as the Context Bound edits and the Guide's know-how are. The template and the demo have tests already.

## Out of Scope

- Setting it on a Transition, so that one way back continues and another starts fresh.
- A limit on Visits (`.scratch/visit-limit`), although a Kept Context makes an endless loop dearer.
- Trimming or summarising a Kept Context, or keeping one from Run to Run.

## Further Notes

The demo's model follows rules, so it shows the border and the Run panel's line, not better writing.
