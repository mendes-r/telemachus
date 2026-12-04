# Run mode: read a Run by its Steps

## Problem Statement

Run mode shows a Run as one long stack: pending approval, approvals, failed attempts, Steps, model activity, Tool calls, measurements, Eval scores, skills loaded, Outputs and changes. Starting Runs, history and Performance sit in three dock bands. An Operator can't easily tell what is happening, and what happened in one Step is scattered down the page. Builder mode now presents a Step by its anatomy in one panel ([spec 0002](0002-builder-step-anatomy.md)); Run mode doesn't.

Some of what Run mode shows is also wrong:

- A Run resumed after an approval Guard continues with the Workflow file as it is now.
- The stored figures keep only a Step's last Visit, so looped Steps are under-counted in Performance.
- The Run view adds up cumulative figures twice after a rejection.
- A Step being redone after a rejection still reads as succeeded, and its rejected Output is overwritten.
- The "has scripts" marker on a past Run comes from today's Inventory.

## Solution

One panel that follows the selection, as in Builder mode. A Step is shown by its anatomy alongside what happened to it in the Run. Everything else is folded into closed sections with a one-line summary.

The primary reader is an Operator who didn't design the Workflow. Without a click they see the Run's status, which Step it is on, any approval waiting for them, and why it failed or paused. A Designer debugging a Step reaches everything by selecting it.

## Scope

- Reverses the "Run mode panels are unchanged" line of spec 0002.
- UI, plus the engine and Run record changes listed under [Engine](#engine), only so that what Run mode shows is true. Existing Run records must still open.
- Uses **Visit**, **Attempt** and **Turn** as the [glossary](../../GLOSSARY.md) defines them.

## Design

### Layout

The three dock bands are replaced by one panel, about 360px wide, with the same collapse behaviour as Builder mode. Top left, beside the name:

- **Workflow switcher:** the Workflows that can be run. One that isn't valid is listed with the reason and can't be started.
- **Runs:** the chosen Workflow's Run history, newest first, with status, start time, Workflow Version or Draft, and Run Inputs. Runs waiting for approval, from any Workflow, are pinned at the top. The control carries a badge when any are waiting. The badge on the Run mode switch stays.
- **Performance:** swaps the canvas for a full-width page.

Entering Run mode shows the Workflow open in Builder mode with no Run. A Run that was open stays open across a switch to Builder mode and back.

### The panel

| State | The panel shows |
| --- | --- |
| No Run, nothing selected | Run Inputs and **Start Run** |
| No Run, Step selected | The Step's anatomy, read-only |
| Run, nothing selected | The Run |
| Run, Step selected | The Step in this Run |
| Run, Transition selected | The Guard and what happened at it |

With a Run open, **New Run** returns to the no-Run state with that Run's Inputs filled in.

The selection never moves while a Run is live. A selected Step updates in place. The one automatic selection: opening a Run that is waiting for approval opens the panel and selects the waiting Step.

Transitions are selectable in Run mode. Every Step and Transition is reachable by keyboard.

### Pinned approval

While the open Run waits at an approval Guard, a block at the top of the panel, above whatever is selected, holds the Output, the comment field and **Approve** / **Reject** (a rejection needs a comment). It can't be folded away. If the panel is collapsed, its edge shows a badge. If the Run starts waiting while it is already open, the block appears and the selection stays put.

The approval controls leave the bottom bar, which keeps **Cancel Run** and **Discard branch**.

### Run, nothing selected

Visible: Workflow name, status, Workflow Version or Draft, start time, and the failure or pause reason. While the Run is live, a "Now: *Step name*" line that selects that Step when activated. Once finished, the last Step's Output.

Closed sections:

- **Run Inputs**
- **Steps taken:** the Visits in order; each selects that Step and Visit.
- **Cost and time:** the Run total and each Step.
- **Evals**
- **Changes:** the diff.

### Run, Step selected

In this order:

1. Step name, status, and a **Visit 1 · 2 · 3** chooser when there is more than one. The latest Visit is shown first.
2. **Output**, or the error. While the Step is running, the live model text takes this place.
3. The anatomy: model and instruction; **Skills**, each marked loaded, not loaded or refused; **Tools**, each with a call count and refusals marked.
4. Closed sections: **Attempts**, **Tool calls**, **Model text**, **Cost and time**, **Evals**.

Everything below the chooser belongs to the chosen Visit. **Attempts** holds the earlier Attempts, each with its rejected Output and the reason (schema errors, or the Operator's comment).

A Step the Run never visited shows its anatomy and "Not visited".

### Run, Transition selected

Its Guard, or none, and from this Run: approvals, rejections with their comments, and schema failures.

### Step box and graph

- The box shows the Step's status and, when more than one, a count such as "3 Visits".
- A Step being redone after a rejection reads as running.
- A Transition's label is shortened to "approval" or "schema", with the full wording on hover and for screen readers. This applies in both modes.

### When the Workflow can't be read back

The graph is not shown, and the panel says why. The Run's own sections, pinned approval aside, still work from its events. Approval is refused (see [Engine](#engine)).

### Performance

The current tables, unchanged apart from the corrected figures.

### Builder mode

With nothing selected, Run Inputs fold into one closed section summarised by their names. It opens itself when it has a validation problem.

The 36px sideways shift between modes goes away because both modes now have a one-band panel.

### Words

Glossary nouns, plain field labels, no explanatory paragraphs.

## Engine

- **Resume keeps the Run's Workflow** ([ADR 0007](../adr/0007-resumed-runs-keep-their-workflow.md)). Approve and reject use the Workflow Version or Draft snapshot. If it can't be read back, the decision is refused with the reason; the Run stays paused and can be cancelled.
- **Figures.** A Step's figures are the sum over its Visits, counting each Attempt once; the Run total is the sum of its Steps. They are worked out from the recorded events, so older Runs read correctly too. The Run view and Performance agree.
- **Rejected Outputs** stay visible per Attempt, from the recorded events.
- **Skill details.** A new Run records, for each skill its Steps declare, the description and the Skill Script names as they were at start. Skill contents and AGENTS.md are not recorded. Run mode takes the "has scripts" marker from this record. An older Run shows no marker and says "skill details not recorded". With no Run open, and in Builder mode, the marker comes from the Inventory as before.

Eval means in Performance still average every scored Output, including ones later rejected.

## Testing

Engine tests, through the engine's public surface:

- Editing the Workflow file during an approval pause doesn't change the resumed Run, for a committed Version and for a Draft Run.
- A decision is refused when the Workflow can't be read back.
- Figures for a looped Step and for a rejected then approved Step, including from a record written before this change.
- Recorded skill details don't change when the skill later does.

Playwright smoke tests are updated for the new controls and extended to cover: starting a Run from the panel, approving and rejecting from the pinned block, choosing a past Run from **Runs**, selecting a Step and a Visit, selecting a Transition, and opening Performance. Everything stays reachable by keyboard.

## Out of Scope

- Redesigning the Performance tables.
- Recording skill contents, Tool descriptions, AGENTS.md or the assembled model input.
- Timestamps per event, and grouping what happened by Turn.
- Resuming a Run that paused because a Step ran out of Attempts.
- Changing how Eval scores are averaged.
