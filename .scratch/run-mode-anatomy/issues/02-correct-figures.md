# 02: Correct figures

**What to build:** Spec "Engine: Figures" and "Rejected Outputs". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] A Step's figures are the sum over its Visits, counting each Attempt once; the Run total is the sum of its Steps
- [x] Worked out from recorded events, so older records read correctly
- [x] Run view and Performance agree; no double counting after a rejection
- [x] Rejected Outputs are recoverable per Attempt from recorded events
- [x] Eval means unchanged
- [x] Engine tests for a looped Step, a rejected then approved Step, and a record written before this change

## Comments

- Figures come from `measurementsOf(events)` (`src/engine/measurements.ts`), used while a Run records, when a Run is read back, and by the Run view. Rejected Outputs come from `rejectedOutputs(events)` (`src/engine/attempts.ts`) for ticket 06 to show.
- Also fixed: a Step with an approval Guard on one Transition that left by an ungated one carried its Attempt count and spend into its next Visit.
- Not recoverable, so not counted: usage of an Attempt that threw (model error, Turn limit, cancel), together with earlier failed Attempts of that Visit, since `step-measured` is only recorded at the end. Eval judge usage was never measured.
- Older records affected by the ungated-Transition bug: figures are right, but the missing `step-started` means `reduceRun` still shows fewer Visits (`rejectedOutputs` infers them).
