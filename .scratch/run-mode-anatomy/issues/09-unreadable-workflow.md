# 09: Workflow can't be read back

**What to build:** Spec "When the Workflow can't be read back". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 01, 03

**Status:** resolved

- [x] No graph; the panel says why
- [x] The Run's own sections still work from its events; approval is refused

## Comments

- `RunWorkflow` now carries `reason` when `workflow` is null. `ui/run-mode.tsx` shows it as a note in the panel, in place of the old canvas note.
- With no graph there is no empty canvas to click, so the panel has **Back to the Run** while a Step is selected.
- The pinned approval block stays: a decision there is refused with the reason, and Cancel Run still works.
- The changed-since notice is not shown when there is no graph for it to describe.
- 06: `RunStep` must cope with a Run that has no Workflow (no anatomy).
