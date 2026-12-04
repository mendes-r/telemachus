# 04: Add Step from a button or an output dot

**What to build:** Spec section "Adding a Step" (the Resource drag removal is ticket 01). Read [docs/specs/0002-builder-step-anatomy.md](../../../docs/specs/0002-builder-step-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 01

**Status:** resolved

- [x] An Add Step button on the canvas and in the panel
- [x] Dragging from a Step output dot into empty space creates a Step and the Transition to it
- [x] Everything stays reachable by keyboard
- [x] Playwright: add a Step from an output dot, and set a Guard

## Comments

- All three routes go through `add` in `WorkflowEditor.tsx`, which selects the new Step, opens the panel and focuses a wrapper around `StepPanel`, so the next Tab reaches its first field. The Step form itself is unchanged. `doc.addStep` is gone.
- The canvas button is a React Flow `Panel`, top right, only where the canvas is editable.
- A drag counts only when it starts at an output dot and ends on empty canvas. `addStepAfter` (`form-state.ts`) saves the drawn position of every Step into the file's `layout`, so the new Transition doesn't move Steps that had none.
- A new Step outside the visible canvas (for example under the opening panel) is brought into view by refitting the graph.
- In e2e, "Add Step" now matches two buttons: scope it to the panel or the canvas.
- The empty instruction is ticket 02 and the empty-slot hints are ticket 03.
- Not handled: a button-added Step is placed by `autoLayout`, which ignores saved positions, so it can overlap a Step that was dragged or added by drag.
