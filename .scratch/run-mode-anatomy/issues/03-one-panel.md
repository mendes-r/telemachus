# 03: One panel in Run mode

**What to build:** Spec "Layout", "The panel", "Run, nothing selected" and "Words". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] The three dock bands are one panel, about 360px wide, collapsing as in Builder mode
- [x] Workflow switcher top left lists runnable Workflows; invalid ones show the reason and can't be started
- [x] Runs control: history newest first with status, start time, Version or Draft, Run Inputs; waiting Runs from any Workflow pinned with a badge
- [x] No Run: Run Inputs and Start Run; New Run returns there with the Run's Inputs filled in
- [x] Entering Run mode shows the Workflow open in Builder mode with no Run; an open Run survives a mode switch and back
- [x] Run summary: visible fields, Now line, last Output, and closed sections Run Inputs, Steps taken, Cost and time, Evals, Changes
- [x] The selection never moves while a Run is live; Steps are keyboard reachable
- [x] What the old bands showed about Steps and Transitions stays reachable until tickets 06 to 08 reshape it
- [x] Smoke tests updated: start a Run from the panel, choose a past Run

## Comments

- `ui/run-view.tsx` is gone. `ui/run-mode.tsx` composes; each panel state has its own file in `ui/run/`: `start-run`, `step-preview` (no Run, Step: 06), `run-summary`, `run-step` (06, 07), `pending-approval` and `approval-controls` (04). There is no Transition component yet (08).
- State that must survive a mode switch is in `ui/run/run-mode-state.ts` (pure reducer, held by `main.tsx`). `RunSelection` is `{ step, visit? }`; 08 adds Transitions to it. "Steps taken" sets `visit`, which `RunStep` only marks with `aria-current` until 06.
- 04: the approval controls are still in the bottom bar; the pending Output already sits above any selection. The automatic selection of the waiting Step and the panel edge badge are not done (`Dock` bands take `badge`).
- 05: Performance is a toggle button top left (local state in `run-mode.tsx`) that renders `PerformanceScreen` in place of the canvas; the panel stays beside it. The Dock's "wide" width is removed.
- 08: the read-only canvas takes Step selection by mouse and keyboard; Transitions are still not selectable (`edgesFocusable={!readOnly}`, no `onEdgeClick`, `onEdgesChange` returns early).
- A reopened event stream keeps the known events until the replay catches up (`replayStream`), so nothing empties after approve or reject.
- Reusable: `ui/menu.tsx` (drop-down, now under the Builder switcher too), `Section` exported from `editor/panels.tsx`, `STATUS` from `editor/canvas.tsx`.
- The mode switch is already centred for one band in both modes, so 10's 36px item is done.
- e2e: `E2E_PORT=4373 npm run test:e2e` runs beside another checkout. Helpers `startRun`, `summary`, `runStatus`, `runsControl` are in `smoke.spec.ts`. The fixture model has only two replies, shared by all specs.
